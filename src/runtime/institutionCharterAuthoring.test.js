import test from "node:test";
import assert from "node:assert/strict";
import {institutionAuthoringDraft,institutionAuthoringRows,upsertScenarioInstitution} from "./institutionAuthoring.js";
import {normalizeInstitutionVotingRule,normalizeInstitutions} from "./institutions.js";
import {institutionVotingRuleForProposal,institutionEligibleVoters,tallyInstitutionBallot} from "./institutionalGovernance.js";
import {applyInstitutionLifecycleCommandCore} from "./institutionLifecycleCore.js";

const base=()=>({ownerCodes:["Republic A","Republic B","Republic C","Republic D"],polityOverrides:{},institutions:{byId:{}}});
const authored=()=>{
 const draft=institutionAuthoringDraft();
 draft.name="Authoring Council";
 draft.membersText="Republic A\nRepublic B\nRepublic C";
 draft.memberEdits=[{polity:"Republic A",role:"leader",note:"Original chair"},{polity:"Republic C",status:"observer"}];
 draft.charter.votingRule=normalizeInstitutionVotingRule({type:"weighted",threshold:.6,quorum:1,vetoPolities:["Republic B"],negativeVoteIsVeto:true,weightsByPolity:{"Republic A":3,"Republic B":1}});
 draft.charter.proposalRules.accession=normalizeInstitutionVotingRule({type:"unanimity",quorum:1});
 draft.charter.lifecycle.purpose=["Regional coordination","","Conflict mediation"];
 draft.charter.lifecycle.identity={politicalCharacter:"Intergovernmental",geographicScope:["Region A"],primaryThreatModel:["External coercion"]};
 draft.charter.lifecycle.accession.mode="approval";
 draft.charter.lifecycle.withdrawal={...draft.charter.lifecycle.withdrawal,mode:"notice",noticeDays:30};
 draft.charter.lifecycle.expulsion.mode="not-permitted";
 draft.charter.note="Founding agreement";
 return draft;
};
const create=()=>{const result=upsertScenarioInstitution(base(),authored());assert.equal(result.error,"");return result;};

test("authored charter persists in native ledger, reloads and drives deterministic voting and accession",()=>{
 const {world,institution}=create();
 const reloaded=JSON.parse(JSON.stringify(world));
 const row=normalizeInstitutions(reloaded.institutions,reloaded).byId[institution.id];
 assert.deepEqual(row.charter,institution.charter);
 assert.deepEqual(row.charter.lifecycle.purpose,["Regional coordination","Conflict mediation"]);
 assert.equal(row.members.find(m=>m.polity==="Republic C").status,"observer");
 assert.deepEqual(row.leaders,["Republic A"]);
 const rule=institutionVotingRuleForProposal(row,{type:"resolution"});
 assert.equal(rule.type,"weighted");
 const voters=institutionEligibleVoters(row,rule);
 assert.deepEqual(voters,["Republic A","Republic B"]);
 const ballot=(choice)=>tallyInstitutionBallot({institution:row,proposal:{id:"p",voting:{rule,eligibleVoters:voters,ballots:{"Republic A":{polity:"Republic A",choice:"yes"},"Republic B":{polity:"Republic B",choice}}}}});
 assert.equal(ballot("abstain").status,"passed");
 assert.equal(ballot("no").status,"vetoed");
 const applied=applyInstitutionLifecycleCommandCore({world:reloaded,playerCountry:"Republic D",date:"2026-01-01",command:{type:"apply",institutionId:row.id,requestedStatus:"member"}});
 assert.equal(applied.action,"applied");
 assert.equal(applied.proposal.voting.rule.type,"unanimity");
 assert.equal(applied.institution.members.some(m=>m.polity==="Republic D"),false);
 assert.throws(()=>applyInstitutionLifecycleCommandCore({world:reloaded,playerCountry:"Republic A",date:"2026-01-01",command:{type:"expel",institutionId:row.id,polity:"Republic B"}}),/does not permit expulsion/i);
 const withdrawn=applyInstitutionLifecycleCommandCore({world:reloaded,playerCountry:"Republic B",date:"2026-01-01",command:{type:"withdraw",institutionId:row.id}});
 assert.equal(withdrawn.action,"withdrawal-notice");
 assert.equal(withdrawn.lifecycleCase.effectiveDate,"2026-01-31");
});

test("existing metadata and laws remain intact on ordinary authoring, leader role changes are explicit",()=>{
 const {world,institution}=create();
 const row=world.institutions.byId[institution.id];
 row.members.find(m=>m.polity==="Republic A").sourceEventIds=["founding-event"];
 row.charter.sourceEventIds=["charter-event"];
 row.membershipHistory=[{id:"history",type:"join",polity:"Republic A",date:"2020-01-01"}];
 const before=institutionAuthoringRows(world)[0];
 const draft=institutionAuthoringDraft(before);
 draft.shortName="AC";
 const unchanged=upsertScenarioInstitution(world,draft);
 assert.equal(unchanged.error,"");
 assert.deepEqual(unchanged.institution.charter,before.charter);
 assert.deepEqual(unchanged.institution.members,before.members);
 assert.deepEqual(unchanged.institution.membershipHistory,before.membershipHistory);
 const edited=institutionAuthoringDraft(unchanged.institution);
 edited.memberEdits=[{polity:"Republic A",role:"member"},{polity:"Republic B",role:"leading-member"}];
 const saved=upsertScenarioInstitution(unchanged.world,edited);
 assert.equal(saved.error,"");
 assert.deepEqual(saved.institution.leaders,["Republic B"]);
 assert.deepEqual(saved.institution.members.find(m=>m.polity==="Republic A").sourceEventIds,["founding-event"]);
 assert.equal(saved.institution.members.find(m=>m.polity==="Republic A").note,"Original chair");
});

test("invalid authored rules fail closed instead of being normalized to unintended law",()=>{
 for(const mutate of [
  d=>d.charter.votingRule.quorum=1.1,
  d=>d.charter.votingRule.threshold=null,
  d=>d.charter.votingRule.eligibleStatuses=[],
  d=>d.charter.votingRule.weightsByPolity["Republic A"]=0,
  d=>d.charter.lifecycle.expulsion.mode="direct",
  d=>d.charter.lifecycle.minimumFoundingMembers=65,
  d=>d.memberEdits[0].role="officeholder",
 ]){const source=base(),draft=authored();mutate(draft);const result=upsertScenarioInstitution(source,draft);assert.ok(result.error);assert.equal(result.world,source);assert.equal(result.institution,null);}
});

test("unspecified rules and missing purpose remain unspecified, provisional founding uses native activation",()=>{
 const draft=institutionAuthoringDraft();draft.name="Future Forum";draft.status="provisional";draft.membersText="Republic A";draft.charter.lifecycle.minimumFoundingMembers=2;
 const result=upsertScenarioInstitution(base(),draft);
 assert.equal(result.error,"");assert.equal(result.institution.status,"provisional");assert.equal(result.institution.charter.votingRule.type,"unspecified");assert.deepEqual(result.institution.charter.lifecycle.purpose,[]);
 draft.membersText+="\nRepublic B";
 const activated=upsertScenarioInstitution(base(),draft);
 assert.equal(activated.error,"");assert.equal(activated.institution.status,"active");
});
