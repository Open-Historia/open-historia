import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { reviewPoliticalFoundationCore } from "./foundationReviewCore.js";
import { POLITICAL_WORLD_HISTORICAL_VERIFICATION_TOOL, POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL } from "../politicalWorldGeneratorCore.js";

const fixture=JSON.parse(fs.readFileSync(new URL("./fixtures/poland-acquisition-live.json",import.meta.url),"utf8"));
const create=()=>structuredClone(fixture.options);
const fixedNow="2026-11-28T00:00:00Z";
const modelMetric=percent=>({percent,basis:"generated-estimate"});
const confirmed=key=>({toolInput:{verifications:[{polityKey:key,verdict:"confirmed",confidence:"high",issue:"",correctionScopes:[],replaceRepresentationEntities:false,correctedIdentityJson:""}]}});
const corrected=(key,patch,scopes=["representation_roster"],replace=false,issueKind="temporal")=>({toolInput:{verifications:[{
  polityKey:key,verdict:"corrected",confidence:"high",issue:"Synthetic regression correction; not a historical finding.",issueKind,
  correctionScopes:scopes,replaceRepresentationEntities:replace,correctedIdentityJson:JSON.stringify(patch),
}]}});
const facts=h=>[...h[0].parts[0].text.matchAll(/^(F\d+) \[(.+?)\] (.*)$/gm)].map(m=>({id:m[1],path:m[2],display:m[3]}));
const sentinel=(key,h,{partial=false,challenge=false}={})=>{
  const rows=facts(h);assert.ok(rows.length);
  return {toolInput:{checksJson:JSON.stringify([{polityKey:key,verdict:challenge?"challenge":"clear",confidence:"high",issue:challenge?"Synthetic temporal contradiction.":"",
    checkedFactIds:rows.slice(0,partial?-1:undefined).map(r=>r.id),challengedFactIds:challenge?[rows[0].id]:[],...(challenge?{issueKind:"temporal"}:{})}])}};
};
const isSentinel=o=>o.tool.name===POLITICAL_WORLD_TEMPORAL_SENTINEL_TOOL.name;
const mock=key=>async(_s,h,o)=>isSentinel(o)?sentinel(key,h):confirmed(key);
const run=(o,callModel,maxCalls=2,extra={})=>reviewPoliticalFoundationCore({...o,generatedAt:fixedNow,maxCalls,callModel,...extra});
// Synthetic arithmetic exercise, deliberately not asserted as a correct Polish seat ledger.
function replacement(o){
  const p=structuredClone(o.proposal.actorPatch.parties);
  const old=p.find(e=>e.id==="party-trzecia-droga");
  const rows=p.filter(e=>e.id!==old.id);
  rows.push({id:"party-qa-rural",name:"Synthetic QA Rural Party",role:"governing",seats:30,support:modelMetric(4)},
    {id:"party-qa-civic",name:"Synthetic QA Civic Movement",role:"governing",seats:35,support:modelMetric(5)});
  rows.find(e=>e.id==="party-prawo-i-sprawiedliwosc").seats-=2;
  const refs=o.proposal.actorPatch.government.rulingPartyIds.flatMap(id=>id===old.id?["party-qa-rural","party-qa-civic"]:[id]);
  return {government:{legislature:"Sejm",legislatureVacancies:1,legislatureIndependentSeats:1,rulingPartyIds:refs,coalitionPartyIds:refs},parties:rows};
}
test("actual archived Polish candidate is exposed with generated metrics and individually attested by existing verifier/sentinel",async()=>{
  const o=create(),before=structuredClone(o),reservations=[];
  const r=await run(o,async(s,h,opts)=>{
    const prompt=h[0].parts[0].text;
    if(isSentinel(opts)){
      const f=facts(h);
      assert.ok(f.some(x=>x.path==="politicalSystem.regimeCharacter"));
      assert.ok(f.some(x=>x.path.startsWith("parties[")&&x.display.includes('"support"')));
      return sentinel(o.polityKey,h);
    }
    assert.equal(opts.tool.name,POLITICAL_WORLD_HISTORICAL_VERIFICATION_TOOL.name);
    assert.match(s,/FOUNDATION REVIEW/);assert.match(prompt,/"support":\{"percent":30,"basis":"generated-estimate"\}/);
    return confirmed(o.polityKey);
  },2,{onCall:async c=>reservations.push(c.index)});
  assert.equal(r.enrichmentEligible,true,JSON.stringify(r.errors));assert.equal(r.status,"model-reviewed");
  assert.equal(r.canonicalApplyReady,false);assert.equal(r.independentHistoricalEvidence,false);
  assert.deepEqual(reservations,[1,2]);assert.equal(r.calls,2);
  assert.deepEqual(r.reviewedProposal,o.proposal);assert.deepEqual(o,before);
});
test("atomic generated roster replacement, explicit metrics, seat extras and governing IDs survive native validation",async()=>{
  const o=create(),patch=replacement(o),before=structuredClone(o);
  const r=await run(o,async(_s,h,opts)=>{
    if(isSentinel(opts)){
      const f=facts(h);assert.ok(f.some(x=>x.display.includes("party-qa-rural")));
      assert.ok(!f.some(x=>x.display.includes("party-trzecia-droga")));
      assert.ok(f.some(x=>x.path==="government.legislatureVacancies"&&x.display==="1"));
      return sentinel(o.polityKey,h);
    }
    return corrected(o.polityKey,patch,["representation_roster","government_structure"],true);
  });
  assert.equal(r.enrichmentEligible,true,JSON.stringify({errors:r.errors,diagnostics:r.review?.historicalVerification?.diagnostics}));
  assert.deepEqual(r.reviewedProposal.actorPatch.parties,patch.parties);
  assert.deepEqual(r.reviewedProposal.actorPatch.government,{...o.proposal.actorPatch.government,...patch.government});
  assert.equal(r.review.historicalVerification.consensus.agreedCorrected,1);
  assert.deepEqual(o,before);
});
test("missing metrics, invalid ranges, missing seats, overcapacity, undercapacity and dangling references cannot be repaired by fallback",async()=>{
  const edits=[
    p=>delete p.parties.at(-1).support,p=>p.parties.at(-1).support.percent=101,
    p=>p.parties.at(-1).support.basis="native-fallback-estimate",
    p=>delete p.parties.at(-1).seats,p=>p.parties.at(-1).seats++,
    p=>p.parties.at(-1).seats--,p=>p.government.rulingPartyIds.push("party-trzecia-droga"),
    p=>p.parties.at(-1).support.basis="authored",
  ];
  for(const edit of edits){
    const o=create(),p=replacement(o);edit(p);
    const r=await run(o,async(_s,h,opts)=>isSentinel(opts)?sentinel(o.polityKey,h):corrected(o.polityKey,p,["representation_roster","government_structure"],true),4);
    assert.equal(r.enrichmentEligible,false,JSON.stringify({p,r}));assert.equal(r.reviewedProposal,null);
  }
});
test("original authored roster and office cannot be changed through corrections",async()=>{
  const o=create(),src=structuredClone(o.proposal.actorPatch);
  // Only one newly generated metric is available for correction.
  delete src.parties[0].support;
  o.sourceActor=src;
  o.proposal.actorPatch={parties:[{id:src.parties[0].id,support:modelMetric(30)}]};
  const ok=await run(o,async(_s,h,opts)=>isSentinel(opts)?sentinel(o.polityKey,h):corrected(o.polityKey,{parties:[{id:src.parties[0].id,support:modelMetric(31)}]}));
  assert.equal(ok.enrichmentEligible,true,JSON.stringify(ok.errors));
  assert.equal(ok.validation.actor.parties[0].seats,src.parties[0].seats);
  for(const [p,scopes,replace] of [
    [{government:{headOfGovernment:{name:"Invented PM"}}},["officeholders"],false],
    [{parties:[{id:src.parties[0].id,seats:158}]},["representation_roster"],false],
    [{parties:[{id:src.parties[0].id,name:src.parties[0].name,support:modelMetric(31),seats:157}]},["representation_roster"],true],
  ]){
    const r=await run(o,async(_s,h,opts)=>isSentinel(opts)?sentinel(o.polityKey,h):corrected(o.polityKey,p,scopes,replace),4);
    assert.equal(r.enrichmentEligible,false);assert.equal(r.reviewedProposal,null);
  }
});
test("a replacement cannot reassign a continuing entity ID or inject enrichment or undeclared correction scopes",async()=>{
  const edits=[p=>p.parties[0].id="invented-id",p=>{p.parties[0].name="Unrelated identity";delete p.parties[0].aliases;delete p.parties[0].nameNative;},p=>p.parties[0].publicDescription="Unrequested prose",p=>p.government.nextElection="autumn 2027",p=>p.government.legislature=99];
  for(const edit of edits){
    const o=create(),p=replacement(o);edit(p);
    const r=await run(o,async(_s,h,opts)=>isSentinel(opts)?sentinel(o.polityKey,h):corrected(o.polityKey,p,["representation_roster","government_structure"],true),4);
    assert.equal(r.enrichmentEligible,false);assert.equal(r.reviewedProposal,null);
  }
  const o=create(),r=await run(o,async(_s,h,opts)=>isSentinel(opts)?sentinel(o.polityKey,h):corrected(o.polityKey,replacement(o),["representation_roster"],true),4);
  assert.equal(r.enrichmentEligible,false);
});
test("no historical authority skips external review but future reference dates fail before calls",async()=>{
  const o=create();o.historyAuthority={...o.historyAuthority,referenceAllowed:false,referenceAuthority:"none",cutoffDate:"",referenceHorizonDate:""};
  o.proposal.referenceDates=[];
  const r=await run(o,async()=>{throw Error("unexpected model call");});
  assert.equal(r.enrichmentEligible,true);assert.equal(r.calls,0);assert.equal(r.status,"external-reference-not-authorized");assert.equal(r.canonicalApplyReady,false);
  o.proposal.referenceDates=["2026-01-01"];
  await assert.rejects(run(o,async()=>{throw Error("unexpected call");}),/not permitted/);
  const next=create();next.proposal.referenceDates.push("2026-01-02");
  await assert.rejects(run(next,async()=>{throw Error("unexpected call");}),/crosses/);
});
test("sentinel partial or legacy-shaped response, dispute, budget exhaustion and cancellation block promotion",async()=>{
  for(const kind of ["partial","legacy","challenge","budget"]){
    const o=create(),r=await run(o,async(_s,h,opts)=>{
      if(!isSentinel(opts)||kind==="legacy")return confirmed(o.polityKey);
      return sentinel(o.polityKey,h,{partial:kind==="partial",challenge:kind==="challenge"});
    },kind==="budget"?1:2);
    assert.equal(r.enrichmentEligible,false,kind);assert.equal(r.reviewedProposal,null);assert.ok(r.calls<=2);
  }
  const ac=new AbortController();ac.abort();
  const o=create();await assert.rejects(run(o,mock(o.polityKey),2,{signal:ac.signal}),{name:"AbortError"});
});

test("party-state and court-faction foundation corrections use the proper independent metric channel",async()=>{
  for(const kind of ["party-state","court"]){
    const o=create(),party=kind==="party-state";
    o.proposal.actorPatch=party?{
      politicalSystem:{type:"one_party_state",representation:"party_state",regimeCharacter:"authoritarian"},
      government:{form:"Synthetic party state",headOfState:{name:"Synthetic Chair"},rulingPartyIds:["party-qa"],coalitionPartyIds:[]},
      leader:{name:"Synthetic Chair"},parties:[{id:"party-qa",name:"Synthetic Governing Party",role:"governing",influence:modelMetric(85)}],
    }:{
      politicalSystem:{type:"absolute_monarchy",representation:"court_factions",regimeCharacter:"authoritarian"},
      government:{form:"Synthetic monarchy",headOfState:{name:"Synthetic Monarch"}},leader:{name:"Synthetic Monarch"},
      powerBlocs:[{id:"bloc-a",name:"Synthetic Court A",kind:"court",influence:modelMetric(80)},{id:"bloc-b",name:"Synthetic Court B",kind:"court",influence:modelMetric(75)}],
    };
    const collection=party?"parties":"powerBlocs",row=o.proposal.actorPatch[collection][0];
    const patch={[collection]:[{id:row.id,influence:modelMetric(82)}]};
    const r=await run(o,async(_s,h,opts)=>{
      if(isSentinel(opts)){
        assert.ok(facts(h).some(x=>x.display.includes('"influence":{"percent":82')));
        return sentinel(o.polityKey,h);
      }
      return corrected(o.polityKey,patch);
    });
    assert.equal(r.enrichmentEligible,true,JSON.stringify({kind,errors:r.errors}));
    assert.equal(r.validation.actor[collection][0].influence.percent,82);
    assert.equal(r.validation.actor[collection][0].support,undefined);
    if(!party)assert.equal(r.validation.actor.powerBlocs[1].influence.percent,75);
  }
});
test("exclusive pre-divergence authority remains exclusive and is carried into both review prompts",async()=>{
  const o=create();
  o.historyAuthority={...o.historyAuthority,referenceAuthority:"pre-divergence-only",cutoffDate:"2020-01-01",cutoffInclusive:false,referenceHorizonDate:"2019-12-31",divergenceDate:"2020-01-01"};
  o.proposal.referenceDates=["2019-12-31"];
  const r=await run(o,async(s,h,opts)=>{
    assert.match(s,/2020-01-01/);assert.match(s,/BEFORE|before/);
    return isSentinel(opts)?sentinel(o.polityKey,h):confirmed(o.polityKey);
  });
  assert.equal(r.enrichmentEligible,true);
  o.proposal.referenceDates.push("2020-01-01");
  await assert.rejects(run(o,async()=>{throw Error("unexpected call");}),/crosses/);
});
