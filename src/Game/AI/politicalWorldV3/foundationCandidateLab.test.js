import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {installFakeIndexedDb} from "../../../runtime/web/fakeIndexedDb.js";
installFakeIndexedDb();
registerHooks({resolve(s,c,n){if(s.endsWith("/main.jsx")||s==="./main.jsx")return {url:"data:text/javascript,export const callAI=async()=>{throw Error('unexpected provider')}",shortCircuit:true};return n(s,c);}});
const {preparePoliticalActorReview}=await import("../politicalWorldV2/actorReview.js");
const {prepareFactActorTask}=await import("./factActorTask.js");
const {createDraft,applyFacts}=await import("./factCompiler.js");
const {buildFoundationCandidateRequest,compileFoundationCandidate,assessFoundationEligibility,createFoundationLab,submitFoundationCandidate}=await import("./foundationCandidateLab.js");

function fixture(policy="historical-authoring",actor=null){
  const details={scenario:{id:"f1",name:"Foundation fixture"},data:{game:{country:"A",startDate:"2026-01-01",gameDate:"2026-01-01"},world:{canonModelVersion:2,canonContext:{universe:{type:policy==="simulation"?"fictional":"custom"},referenceAuthority:"none"},ownerCodes:["A","B"],polityOverrides:{A:{name:"A",status:"active"},B:{name:"B",status:"active"}},politicalActors:{schemaVersion:1,byPolity:actor?{A:actor}:{}},institutions:{schemaVersion:1,byId:{}},agreements:[]}}};
  const prepared=preparePoliticalActorReview({details,targets:["A"],fresh:!actor,evidencePolicy:policy});
  const inputs=prepared.inputs;
  return prepareFactActorTask({inputs,checkpoint:{actorReviewOnly:true,actorEvidencePolicy:policy,stagedWorld:inputs.world},polityKey:"A",allowEntityExpansion:!actor}).input;
}
const row=(name,role,support,seats)=>({name,entityKind:"distinct",role,support,seats});
const electoral=()=>({government:{system:"parliamentary_republic",representation:"electoral",regime:"democratic",form:"Republic",headOfGovernment:{name:"PM"},legislature:"Assembly",capacity:100},electoralParties:[row("Civic","governing",52,60),row("Rural","opposition",35,40)],accounting:{vacancies:0,independentSeats:0}});
const compile=(wire,input=fixture())=>compileFoundationCandidate(input,wire);
test("F1 compact acquisition is representation-typed and independent of requested enrichment depth",()=>{
  const input=fixture(), before=structuredClone(input);
  const a=buildFoundationCandidateRequest(input), b=buildFoundationCandidateRequest({...input,depth:"full"});
  assert.deepEqual(a,b);
  const p=a.tool.schema.properties;
  assert.ok(p.electoralParties.items.properties.support);
  assert.equal(p.electoralParties.items.properties.influence,undefined);
  assert.ok(p.stateParties.items.properties.influence);
  assert.equal(p.stateParties.items.properties.support,undefined);
  assert.equal(p.electoralParties.items.properties.issues,undefined);
  assert.deepEqual(input,before);
});
test("F1 compiles a coherent electoral foundation, derives native governing IDs, preserves zero",()=>{
  const input=fixture(), wire=electoral(), before=structuredClone(input);
  const result=compile(wire,input);
  assert.equal(result.assessment.eligible,true,JSON.stringify(result.assessment));
  assert.equal(result.assessment.nativeReady,true);
  assert.equal(result.draft.patch.government.rulingPartyIds[0],result.draft.patch.parties[0].id);
  assert.equal(result.draft.patch.government.legislatureVacancies,0);
  assert.deepEqual(input,before);
});
test("F1 permits a disclosed seat remainder without changing native readiness or inventing a vacancy",()=>{
  const w=electoral();w.electoralParties[1].seats=30;delete w.accounting;
  const r=compile(w);
  assert.equal(r.assessment.eligible,true,JSON.stringify(r.assessment));
  assert.equal(r.assessment.nativeReady,false);
  assert.equal(r.assessment.chamber.unaccounted,10);
  assert.equal(r.draft.patch.government.legislatureVacancies,undefined);
});
test("F1 rejects wrong metric, aggregate rows, over-allocation, duplicate aliases and extra-parliamentary seats",()=>{
  const cases=[
    w=>{w.electoralParties[0].influence=52;delete w.electoralParties[0].support;},
    w=>{w.electoralParties[1].entityKind="aggregate";},
    w=>{w.electoralParties[1].seats=41;},
    w=>{w.electoralParties[0].aliases=["Shared"];w.electoralParties[1].aliases=["Shared"];},
    w=>{w.electoralParties[1].role="extraParliamentary";},
    w=>{w.government.election={status:"scheduled",kind:"legislative",date:"next year"};}
  ];
  for(const change of cases){const w=electoral();change(w);const r=compile(w);assert.equal(r.assessment.eligible,false,JSON.stringify(w));}
});
test("F1 requires explicit applicable metrics and named coverage, not native fallback",()=>{
  for(const change of [w=>w.electoralParties.forEach(p=>delete p.support),w=>w.electoralParties[1].support=10,w=>delete w.electoralParties[1].seats]){
    const w=electoral();change(w);const r=compile(w);assert.equal(r.assessment.eligible,false,JSON.stringify(r.assessment));
  }
});
test("F1 party-state, faction and none use their actual native channels",()=>{
  const state={government:{system:"one_party_state",representation:"party_state",regime:"authoritarian",form:"Party state",headOfGovernment:{name:"Premier"}},stateParties:[{name:"Party",entityKind:"distinct",role:"governing",influence:100}]};
  const faction={government:{system:"absolute_monarchy",representation:"court_factions",regime:"authoritarian",form:"Monarchy",headOfState:{name:"Monarch"}},blocs:[{name:"Royal Court",entityKind:"distinct",influence:80,kind:"Court"}]};
  const none={government:{system:"other",representation:"none",regime:"other",form:"Nonpartisan",headOfState:{name:"Administrator"}}};
  for(const w of [state,faction,none]){const r=compile(w);assert.equal(r.assessment.eligible,true,JSON.stringify(r));}
  assert.equal(compile({...none,electoralParties:electoral().electoralParties}).assessment.eligible,false);
});
test("F1 replacement is independent, bounded and source-fenced",()=>{
  const input=fixture(), bad=electoral();bad.electoralParties[1].name="Unselected identity";delete bad.electoralParties[1].support;
  const lab=createFoundationLab(input), first=submitFoundationCandidate(input,lab,bad);
  assert.equal(first.selected,null);assert.equal(lab.candidates.length,0);
  const second=submitFoundationCandidate(input,first,electoral());
  assert.equal(second.selected,1);
  assert.equal(second.candidates[1].draft.patch.parties.some(p=>p.name==="Unselected identity"),false);
  assert.deepEqual(second.candidates[0],first.candidates[0]);
  assert.throws(()=>submitFoundationCandidate(input,second,electoral()),/budget/);
  assert.throws(()=>submitFoundationCandidate({...input,localContext:"changed"},first,electoral()),/source changed/);
  const failed=submitFoundationCandidate(input,first,bad);assert.equal(failed.selected,null);
  assert.throws(()=>submitFoundationCandidate(input,failed,electoral()),/budget/);
});
test("F1 uses scenario authority in fictional simulation and cannot accept injected reference metadata",()=>{
  const input=fixture("simulation"), w=electoral();
  assert.equal(compile(w,input).assessment.eligible,true);
  assert.match(buildFoundationCandidateRequest(input).system,/fictional simulation/);
  assert.equal(compile({...w,referenceDates:["2027-01-01"]},input).assessment.eligible,false);
});
test("F1 eligibility catches legacy A3 acquisition failures without treating them as new-wire samples",()=>{
  const input=fixture();
  const base={...input,depth:"minimal",acquisitionOnly:true};
  const old=electoral(), clean=({entityKind:_kind,...r})=>r;
  const legacy={government:{...old.government,ruling:["Unknown governing entity"],coalition:[]},entities:{parties:old.electoralParties.map(clean),...old.accounting}};
  const draft=createDraft(base);draft.calls=1;applyFacts(base,draft,legacy);
  assert.equal(assessFoundationEligibility(base,draft).eligible,false);
  assert.ok(assessFoundationEligibility(base,draft).blockers.includes("unresolved governing references"));
});


test("F1 protects authored readings, existing IDs and explicit source governing lists",()=>{
  const actor={polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral",regimeCharacter:"democratic"},government:{form:"Republic",headOfGovernment:{name:"Authored PM"},legislature:"Assembly",legislatureSeats:100,rulingPartyIds:["civic"],coalitionPartyIds:[],legislatureVacancies:0},parties:[{id:"civic",name:"Civic",shortName:"CP",role:"governing",seats:100,support:{percent:100,basis:"authored"}}]};
  const input=fixture("strict",actor), before=structuredClone(input);
  const known={government:{},electoralParties:[{name:"CP",entityKind:"distinct",role:"governing"}]};
  const valid=compile(known,input);
  assert.equal(valid.assessment.eligible,true,JSON.stringify(valid));
  assert.equal(buildFoundationCandidateRequest(input).tool.schema.properties.stateParties,undefined);
  for(const w of [
    {...known,government:{capacity:101}},
    {...known,electoralParties:[{...known.electoralParties[0],support:90}]},
    {...known,electoralParties:[{...known.electoralParties[0],role:"opposition"}]},
    {...known,electoralParties:[{name:"New party",entityKind:"distinct",role:"governing",support:5,seats:0}]}
  ])assert.equal(compile(w,input).assessment.eligible,false,JSON.stringify(w));
  assert.deepEqual(input,before);
  assert.equal(input.baseline.parties[0].id,"civic");
  assert.equal(input.baseline.parties[0].support.percent,100);
});
test("F1 requires a known governing affiliation or explicitly nonpartisan executive",()=>{
  const w=electoral();w.electoralParties[0].role="opposition";
  assert.equal(compile(w).assessment.eligible,false);
  w.governmentAffiliation="nonpartisan";
  assert.equal(compile(w).assessment.eligible,true);
  w.electoralParties[0].role="governing";
  assert.equal(compile(w).assessment.eligible,false);
});
test("F1 comparison invokes each arm once through the same provider task and never enriches",async()=>{
  const {runFoundationComparisonSample}=await import("./foundationComparisonSample.js");
  const source={scenario:{id:"f1-sample",name:"Comparison"},data:{game:{country:"A",startDate:"2026-01-01",gameDate:"2026-01-01"},world:{canonModelVersion:2,canonContext:{universe:{type:"custom"},referenceAuthority:"none"},ownerCodes:["A","B"],polityOverrides:{A:{name:"A",status:"active"},B:{name:"B",status:"active"}},politicalActors:{schemaVersion:1,byPolity:{}},institutions:{schemaVersion:1,byId:{}},agreements:[]}}};
  const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-authoring"});
  const before=structuredClone(prepared), w=electoral(), old={government:{...w.government,ruling:["Civic"],coalition:[]},entities:{parties:w.electoralParties.map(({entityKind:_kind,...r})=>r),...w.accounting}};
  let calls=0;
  for(const arm of ["a3","f1"]){
    const sample=await runFoundationComparisonSample({prepared,polityKey:"A",arm,callModel:async(_s,_h,o)=>{
      calls++;assert.equal(o.taskKey,"politicalWorldGeneration");assert.equal(o.tool.name,"submit_political_facts");assert.equal(o.maxTokens,16384);
      return arm==="a3"?{toolInput:old}:{rawText:JSON.stringify(w)};
    },getCallMetrics:()=>({elapsedMs:10})});
    assert.equal(sample.calls,1);assert.equal(sample.metrics.elapsedMs,10);assert.equal(sample.assessment.eligible,true,JSON.stringify(sample.assessment));
  }
  assert.equal(calls,2);assert.deepEqual(prepared,before);
  const controller=new AbortController();controller.abort();
  await assert.rejects(runFoundationComparisonSample({prepared,polityKey:"A",arm:"f1",signal:controller.signal,callModel:async()=>{calls++;return w;}}),{name:"AbortError"});
  assert.equal(calls,2);
});


test("F1 accepts a broad roster without an arbitrary small-party cap",()=>{
  const w=electoral();
  w.electoralParties=Array.from({length:32},(_,i)=>row("Distinct party "+(i+1),i===0?"governing":"opposition",3,3));
  const result=compile(w);
  assert.equal(result.assessment.eligible,true,JSON.stringify(result.assessment));
  assert.equal(result.draft.patch.parties.length,32);
  assert.equal(result.assessment.chamber.unaccounted,4);
  assert.equal(result.assessment.representation.reliableNamedCoverage,96);
});
test("F1 rejects an explicit party-led claim without a leading party, and an exact cross-collection duplicate",()=>{
  const w=electoral();w.electoralParties[0].role="opposition";w.governmentAffiliation="party_led";
  assert.equal(compile(w).assessment.eligible,false);
  const x=electoral();x.blocs=[{name:"Civic",entityKind:"distinct",influence:25}];
  assert.equal(compile(x).assessment.eligible,false);
});

