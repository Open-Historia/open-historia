import test from "node:test";
import assert from "node:assert/strict";
import {toGeminiSchema} from "../geminiSchema.js";
import {normalizePoliticalActorEnvelope,collectPoliticalActorToolCalls,stagedActorTool,validateStagedActorWire,isPoliticalActorTool} from "./stagedActorContract.js";
import {actorStageAttemptKey,stagedActorWorklist,updateStagedActorAttempts,stagedActorState} from "./stagedActorWork.js";
import {generatePoliticalWorldProposalsCore} from "../politicalWorldGeneratorCore.js";
import {assessPoliticalGenerationNeeds} from "../../../runtime/politicalWorldGeneration.js";
const envelope=(key,patch)=>({polityKey:key,confidence:"high",sourceAsOf:"",referenceDates:[],actorPatch:patch});
const work={stage:"behavior",entityTargets:[{collection:"parties",id:"a",fields:["politicalResponse"]}]};
const existing={parties:[{id:"a"}]};
const behavior={parties:[{id:"a",politicalResponse:{issues:[{issue:"reform",position:35,sensitivity:60,strainResponse:-10}]}}]};
test("G9 typed schemas convert through real Gemini adapter; no embedded JSON strings",()=>{
 for(const stage of ["foundations","substance","behavior"]){
  const tool=stagedActorTool(stage), schema=toGeminiSchema(tool.schema);
  const props=schema.properties.proposals.items.properties;
  assert.equal(props.actorPatch.type,"object");
  assert.equal(props.actorPatchJson,undefined);
  assert.equal(schema.properties.proposals.maxItems,undefined);
  if(stage==="behavior"){
   const issue=props.actorPatch.properties.parties.items.properties.politicalResponse.properties.issues.items;
   assert.deepEqual(issue.required,["issue","position","sensitivity","strainResponse"]);
   assert.equal(issue.properties.position.minimum,-100);
  }
 }
 assert.equal(isPoliticalActorTool({name:"submit_turn_result"}),false);
});
test("G8 envelope recovery is unambiguous and never repairs invalid JSON",()=>{
 const patch=JSON.stringify({politicalSystem:{type:"parliamentary_republic"}});
 const germany=normalizePoliticalActorEnvelope({polityKey:"Germany",confidence:"high",sourceAsOf:"",referenceDates:"[]",proposals:[{actorPatchJson:patch}]});
 assert.equal(germany.proposals[0].polityKey,"Germany");
 assert.deepEqual(germany.proposals[0].referenceDates,[]);
 const china=normalizePoliticalActorEnvelope({polityKey:"China",confidence:"high",sourceAsOf:"",referenceDates:"[]",actorPatchJson:patch});
 assert.equal(china.proposals[0].actorPatchJson,patch);
 assert.equal(normalizePoliticalActorEnvelope({proposals:'[{"polityKey":"A"}] garbage'}).proposals.length,0);
 const conflict=normalizePoliticalActorEnvelope({polityKey:"A",proposals:[{polityKey:"B",actorPatchJson:patch}]});
 assert.deepEqual(conflict.rejectedPolityKeys,["B","A"]);
 assert.equal(conflict.proposals.length,0);
 assert.equal(normalizePoliticalActorEnvelope({proposals:[{polityKey:"A",actorPatch:{},referenceDates:"not JSON"}]}).proposals.length,0);
});
test("multiple matching tool calls retain independent exact rows and explicit malformed-call evidence",()=>{
 const tool=stagedActorTool("behavior");
 const call=(value,name=tool.name)=>({function:{name,arguments:typeof value==="string"?value:JSON.stringify(value)}});
 const merged=collectPoliticalActorToolCalls([call({proposals:[envelope("A",behavior)]}),call("broken"),call(envelope("B",behavior)),call(envelope("C",behavior),"unrelated")],tool);
 assert.deepEqual(merged.proposals.map(r=>r.polityKey),["A","B"]);
 assert.equal(merged._pwMatchingToolCalls,3);
 assert.equal(merged._pwTransportErrors.length,1);
 const conflict=collectPoliticalActorToolCalls([call(envelope("A",behavior)),call({polityKey:"B",proposals:[envelope("A",behavior)]})],tool);
 assert.deepEqual(conflict._pwRejectedPolityKeys,["A","B"]);
});
test("native staged wire rejects invalid ranges, numeric shorthand, unknown/duplicate identities and out-of-scope fields",()=>{
 assert.deepEqual(validateStagedActorWire(envelope("A",behavior),work,existing),[]);
 const bad=structuredClone(behavior);bad.parties[0].politicalResponse.issues[0].position=101;
 assert.match(validateStagedActorWire(envelope("A",bad),work,existing).join(" "),/numeric/);
 bad.parties[0].politicalResponse.issues={reform:90};
 assert.match(validateStagedActorWire(envelope("A",bad),work,existing).join(" "),/array/);
 bad.parties[0].id="unknown";
 assert.ok(validateStagedActorWire(envelope("A",bad),work,existing).length);
 const dup=structuredClone(behavior);dup.parties.push(dup.parties[0]);
 assert.match(validateStagedActorWire(envelope("A",dup),work,existing).join(" "),/Duplicate/);
 const extras=structuredClone(behavior);extras.parties[0].name="Different name";
 assert.match(validateStagedActorWire(envelope("A",extras),work,existing).join(" "),/stage contract/);
 const issues=structuredClone(behavior);issues.parties[0].politicalResponse.issues.push(issues.parties[0].politicalResponse.issues[0]);
 assert.match(validateStagedActorWire(envelope("A",issues),work,existing).join(" "),/duplicate issue/);
});
test("foundation wire preserves known chamber and rejects closed-roster expansion and invalid representation",()=>{
 const w={stage:"foundations",entityTargets:[]};
 const old={government:{legislature:"Assembly",legislatureSeats:100},politicalSystem:{representation:"electoral"},parties:[{id:"a"}]};
 assert.match(validateStagedActorWire(envelope("A",{government:{legislature:"Congress",legislatureSeats:150}}),w,old).join(" "),/Legislature scope/);
 assert.match(validateStagedActorWire(envelope("A",{parties:[{id:"b",name:"B"}]}),w,old).join(" "),/expansion/);
 assert.match(validateStagedActorWire(envelope("A",{parties:[{id:"a",supportEstimate:50}]}),w,{...old,politicalSystem:{representation:"party_state"}}).join(" "),/Non-electoral/);
});
test("duplicate or conflicting identified proposal cannot pass native generator through collector",async()=>{
 const options={scenarioDate:"2026-01-01",polities:["A"],politicalActors:{byPolity:{}},relevanceByPolity:{A:{depth:"full"}},allowEntityExpansionByPolity:{A:true},maxAttempts:1,retainIncomplete:true,behaviorallyCompleteStandard:true,requireRepresentationCoverage:true,reviewLegislativeCoverage:true};
 const p=envelope("A",{politicalSystem:{type:"parliamentary_republic",representation:"electoral",regimeCharacter:"democratic"}});
 const tool={name:"submit_political_world_generation"};
 const call=value=>({function:{name:tool.name,arguments:JSON.stringify(value)}});
 for(const rows of [[call(p),call(p)],[call(p),call({polityKey:"B",proposals:[p]})]]){
  const answer=collectPoliticalActorToolCalls(rows,tool);
  const r=await generatePoliticalWorldProposalsCore({...options,callModel:async()=>({toolInput:answer})});
  assert.equal(r.proposals.length+r.partialProposals.length,0);
  assert.match(r.failures[0].errors.join(" "),/duplicate|conflicting/);
 }
});
test("fresh work goes ahead of failed foundations and repeated no-op is bounded",()=>{
 const checkpoint={actorGenerationContract:"staged-v1",stagedWorld:{politicalActors:{byPolity:{}}},attempts:{}};
 const needs=assessPoliticalGenerationNeeds(null,"full",{behaviorallyCompleteStandard:true,requireRepresentationCoverage:true});
 const items=new Map(["A","B","C"].map(k=>[k,{depth:"full",needs}]));
 const akey=actorStageAttemptKey("A","foundations","actor");
 checkpoint.attempts[akey]=1;
 const plan=stagedActorWorklist(["A","B","C"],checkpoint,items);
 assert.deepEqual(plan.batch.map(w=>w.polity),["B","C"]);
 const w=stagedActorState({actor:null,depth:"full",checkpoint});
 const task={payload:{actorWorkByPolity:{A:{...w,depth:"full"}}}};
 updateStagedActorAttempts(checkpoint,task,"A",{actor:null,rejected:true});
 assert.equal(checkpoint.attempts[akey],2);
 const exhausted=stagedActorWorklist(["A"],checkpoint,items);
 assert.deepEqual(exhausted.batch,[]);
 assert.equal(exhausted.deferred[0].target,"A");
});

test("small same-stage polities share one bounded batch without exceeding four entity targets",()=>{
 const names=["A","B","C","D","E","F"];
 const checkpoint={actorGenerationContract:"staged-v1",stagedWorld:{politicalActors:{byPolity:Object.fromEntries(names.map(k=>[k,{politicalSystem:{type:"parliamentary_republic",representation:"electoral"},parties:[{id:"p",name:"Party "+k}]}]))}},attempts:{}};
 const items=new Map(names.map(k=>[k,{depth:"full",needs:["entity_response_profiles"]}]));
 const plan=stagedActorWorklist(names,checkpoint,items);
 assert.deepEqual(plan.batch.map(w=>w.polity),["A","B","C","D"]);
 assert.equal(plan.batch.flatMap(w=>w.entityTargets).length,4);
 assert.equal(plan.pendingCalls,2);
 checkpoint.attempts[actorStageAttemptKey("A","behavior",JSON.stringify(["parties","p"]))]=1;
 const retryPlan=stagedActorWorklist(names,checkpoint,items);
 assert.deepEqual(retryPlan.batch.map(w=>w.polity),["B","C","D","E"]);
 assert.equal(retryPlan.pendingCalls,3);
});

test("G9.1 exact scenario identities recover aliases and transport spelling only when globally unique",async()=>{
 const {buildStagedPolityResolver}=await import("./stagedActorContract.js");
 const world={polityOverrides:{"Argentine Republic":{name:"Argentine Republic",aliases:["Argentina"]},"Federal Republic of Germany":{aliases:["Germany"]},"Kingdom of Saudi Arabia":{},"People's Republic of China":{aliases:["PRC","China"]},"Republic of China":{aliases:["China"]}}};
 const keys=Object.keys(world.polityOverrides).filter(k=>k!=="Republic of China");
 const resolve=buildStagedPolityResolver(world,keys);
 assert.equal(resolve("argentina"),"Argentine Republic");
 assert.equal(resolve("germany"),"Federal Republic of Germany");
 assert.equal(resolve("kingdom_of_saudi_arabia"),"Kingdom of Saudi Arabia");
 assert.equal(resolve("peoples_republic_of_china"),"People's Republic of China");
 assert.equal(resolve("PRC"),"People's Republic of China");
 assert.equal(resolve("China"),null);
 assert.equal(resolve("Republic of China"),null);
 assert.equal(resolve("German"),null);
 assert.equal(buildStagedPolityResolver(null,keys)("germany"),null);
});
test("G9.1 conditional election wire, authority and singleton schema survive real Gemini adapter",()=>{
 const tool=stagedActorTool("foundations",{polityKeys:["Republic of Latvia"],historyAuthority:{referenceAllowed:false}});
 const row=tool.schema.properties.proposals.items;
 assert.deepEqual(row.required,["actorPatch"]);
 assert.deepEqual(row.properties.polityKey.enum,["Republic of Latvia"]);
 assert.equal(row.properties.sourceAsOf,undefined);
 assert.equal(row.properties.referenceDates,undefined);
 const converted=toGeminiSchema(tool.schema).properties.proposals.items;
 const branches=converted.properties.actorPatch.properties.government.properties.nextElection.anyOf;
 assert.deepEqual(branches[0].required,["status","kind","date"]);
 assert.deepEqual(branches[1].required,["status","kind","reason"]);
 assert.deepEqual(converted.properties.polityKey.enum,["Republic of Latvia"]);
 const batch=stagedActorTool("foundations",{polityKeys:["A","B"],historyAuthority:{referenceAllowed:true,cutoffDate:"2025-01-01"}});
 assert.deepEqual(batch.schema.properties.proposals.items.required,["polityKey","actorPatch"]);
 assert.ok(batch.schema.properties.proposals.items.properties.referenceDates);
 assert.deepEqual(batch.schema.properties.proposals.items.properties.polityKey.enum,["A","B"]);
 const payload={proposals:[{actorPatch:{}}]};
 const call=value=>({function:{name:tool.name,arguments:JSON.stringify(value)}});
 assert.equal(collectPoliticalActorToolCalls([call(payload)],tool).proposals[0].polityKey,"Republic of Latvia");
 assert.equal(collectPoliticalActorToolCalls([call(payload),call(payload)],tool).proposals.length,2);
});
test("G9.1 native compilation preserves precision and authored chamber, rejects invalid dates and explicit reference claims",async()=>{
 const {compileStagedActorProposal}=await import("./stagedActorContract.js");
 const w={stage:"foundations",entityTargets:[]};
 const authority={referenceAllowed:false};
 const scope={legislature:"Assembly",legislatureSeats:100};
 const make=s=>({polityKey:"A",actorPatch:{government:{nextElection:s}}});
 for(const [date,lo,hi] of [["2026-11-03","2026-11-03","2026-11-03"],["2028-02","2028-02-01","2028-02-29"],["2029","2029-01-01","2029-12-31"],["2027-01-01..2027-06-30","2027-01-01","2027-06-30"]]){
  const raw=make({status:"scheduled",kind:"legislative",date});
  const result=compileStagedActorProposal(raw,w,null,scope,authority);
  assert.deepEqual(result.errors,[]);
  assert.deepEqual(validateStagedActorWire(result.row,w,null,scope,true),[]);
  assert.deepEqual(result.row.actorPatch.government.nextElection,{status:"scheduled",kind:"legislative",earliestDate:lo,latestDate:hi});
  assert.equal(result.row.actorPatch.government.legislatureSeats,100);
  assert.equal(raw.actorPatch.government.legislatureSeats,undefined);
 }
 for(const s of [{status:"scheduled",kind:"legislative",earliestDate:"2026-11-03"},{status:"scheduled",kind:"legislative"},{status:"scheduled",kind:"legislative",date:"2026-02-30"},{status:"none",kind:"legislative",date:"2029",reason:"No elections"},{status:"unknown",kind:"legislative"},{status:"scheduled",kind:"legislative",date:"2029",latestDate:"2029-12-31"}]){
  const result=compileStagedActorProposal(make(s),w,null,scope,authority);
  assert.ok(result.errors.length||validateStagedActorWire(result.row,w,null,scope,true).length,JSON.stringify(s));
 }
 const raw=make({status:"unknown",kind:"legislative",reason:"No date established"});
 raw.sourceAsOf="2026-01-01";raw.referenceDates=["2025-10-26"];
 const invalid=compileStagedActorProposal(raw,w,null,scope,authority);
 assert.equal(invalid.errors.length,2);
 assert.equal(invalid.row.sourceAsOf,raw.sourceAsOf);
 assert.deepEqual(invalid.row.referenceDates,raw.referenceDates);
 const bad=make({status:"unknown",kind:"legislative",reason:"No date established"});
 bad.actorPatch.government.legislatureSeats=101;
 const conflict=compileStagedActorProposal(bad,w,null,scope,authority);
 assert.match(validateStagedActorWire(conflict.row,w,null,scope,true).join(" "),/Legislature capacity/);
});
test("G9.1 task identity recovery never hides duplicates, ambiguity or forbidden provenance",async()=>{
 const key="Republic of Latvia",world={polityOverrides:{[key]:{aliases:["Latvia"]},"Republic of Lithuania":{aliases:["Lithuania"]}}};
 const opts={scenarioDate:"2026-01-01",historyAuthority:{referenceAllowed:false},scenarioWorld:world,polities:[key],politicalActors:{byPolity:{}},relevanceByPolity:{[key]:{depth:"full"}},allowEntityExpansionByPolity:{[key]:true},maxAttempts:1,retainIncomplete:true,behaviorallyCompleteStandard:true,requireRepresentationCoverage:true,reviewLegislativeCoverage:true,stagedWorkByPolity:{[key]:{stage:"foundations",depth:"full",needs:["political_system","governing_structure","representation_entities","quantitative_landscape"],entityTargets:[]}}};
 const patch={politicalSystem:{type:"parliamentary_republic",representation:"electoral",regimeCharacter:"democratic"},government:{form:"Parliamentary republic",rulingPartyIds:["gov"],legislature:"Assembly",legislatureSeats:100},parties:[{id:"gov",name:"Government Party",supportEstimate:80,seats:100}]};
 const run=proposals=>generatePoliticalWorldProposalsCore({...opts,callModel:async()=>({toolInput:{proposals}})});
 for(const row of [{actorPatch:patch},{polityKey:"latvia",actorPatch:patch}]){
  const r=await run([row]);
  assert.equal(r.proposals.length+r.partialProposals.length,1,JSON.stringify(r.failures));
 }
 for(const rows of [[{polityKey:"Lithuania",actorPatch:patch}],[{polityKey:key,actorPatch:patch},{polityKey:"latvia",actorPatch:patch}],[{polityKey:key,actorPatch:patch},{polityKey:"Lithuania",actorPatch:patch}],[{actorPatch:patch,referenceDates:["2026-01-01"]}],[{actorPatch:{...patch,parties:[{...patch.parties[0],seats:101}]}}]]){
  const r=await run(rows);
  assert.equal(r.proposals.length+r.partialProposals.length,0,JSON.stringify(rows));
  assert.ok(r.failures[0].errors.length);
 }
});
