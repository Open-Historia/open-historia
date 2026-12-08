import test from "node:test";
import assert from "node:assert/strict";
import { normalizePoliticalActors } from "./politicalActors.js";
import { applyPoliticalActorOperation } from "./politicalActorOps.js";
import { advancePoliticalResponseForActor } from "./politicalResponse.js";
import { advancePoliticalBackgroundSimulation } from "./politicalBackground.js";
import { advancePoliticalBackgroundKernel } from "./politicalBackgroundKernel.js";

const world = () => ({
  politicalActors: normalizePoliticalActors({byPolity:{A:{
    polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    government:{form:"Republic",headOfState:"President",headOfGovernment:"Premier",rulingPartyIds:["a"],approval:60,stability:70,legislatureSeats:100},
    parties:[
      {id:"a",name:"A Party",seats:55,support:{percent:42},politicalResponse:{issues:{reform:{position:100,sensitivity:100}}}},
      {id:"b",name:"B Party",seats:45,support:{percent:50},politicalResponse:{issues:{reform:{position:-100,sensitivity:100}}}},
    ],
    politicalPressures:{issues:{reform:{salience:80,lean:100,strain:30,persistence:0.9}}},
  }}}),
  polityOverrides:{A:{name:"A",status:"active"}},
  countryStats:{},relations:[],wars:[],
});
const actor=w=>w.politicalActors.byPolity.A;
const approval=w=>actor(w).government.approval;
const op=(w,operation)=>assert.equal(applyPoliticalActorOperation(w,{polityKey:"A",...operation}).applied,true);
const run=(w,previousWorld=w,extra={})=>advancePoliticalBackgroundSimulation({
  world:w,previousWorld,fromDate:"2026-01-01",toDate:"2026-07-01",round:3,
  backgroundAdvance:async payload=>advancePoliticalBackgroundKernel(payload),...extra,
});

test("B3 approval evolves independently of party support, seats, stability and coalition",async()=>{
  const w=world();
  const result=await run(w);
  assert.equal(result.skipped,false);
  assert.ok(approval(result.world)>60);
  assert.ok(approval(result.world)<=60+1.5*result.plan.responseTicks);
  assert.equal(approval(w),60);
  const before=actor(w),after=actor(result.world);
  assert.deepEqual(after.government.rulingPartyIds,before.government.rulingPartyIds);
  assert.equal(after.government.stability,70);
  assert.deepEqual(after.parties.map(p=>p.seats),[55,45]);
});

test("B3 domestic distress hurts existing approval even without issue profiles; no unknown approval invented",()=>{
  const w=world();
  const a=actor(w);
  a.politicalPressures={issues:{cost_of_living:{salience:90,lean:100,strain:80}}};
  a.parties.forEach(p=>delete p.politicalResponse);
  const result=advancePoliticalResponseForActor(a);
  assert.ok(result.operations.find(op=>op.op==="set-government")?.patch.approval<60);
  delete a.government.approval;
  assert.ok(!advancePoliticalResponseForActor(a).operations.some(op=>op.op==="set-government"));
  a.government.approval=0;
  a.politicalPressures={issues:{cost_of_living:{salience:100,lean:-100,strain:0}}};
  assert.ok(advancePoliticalResponseForActor(a).operations.find(op=>op.op==="set-government").patch.approval>0);
});

test("B3 government change clears inherited approval but ceremonial succession and coalition addition preserve it",()=>{
  const w=world();
  op(w,{op:"replace-leader",office:"headOfState",leader:"New President"});
  assert.equal(approval(w),60);
  op(w,{op:"form-coalition",rulingPartyIds:["a"],coalitionPartyIds:["b"]});
  assert.equal(approval(w),60);
  op(w,{op:"replace-leader",office:"headOfGovernment",leader:"New Premier"});
  assert.equal(approval(w),undefined);
  op(w,{op:"set-government",patch:{headOfGovernment:"Another Premier",approval:72}});
  assert.equal(approval(w),72);
  op(w,{op:"form-coalition",rulingPartyIds:["b"]});
  assert.equal(approval(w),undefined);
});

test("B3 fresh closing assessment is not retroactively moved by the preceding skip",async()=>{
  const before=world(), after=structuredClone(before);
  op(after,{op:"set-government",patch:{approval:72}});
  assert.equal(approval((await run(after,before)).world),72);
  const sameValueEvent={id:"event-ai-r0003-20260701-001",date:"2026-07-01",
    impacts:{politicalActorOps:[{op:"set-government",polityKey:"A",argsJson:'{"patch":{"approval":60}}'}]}};
  assert.equal(approval((await run(before,before,{events:[sameValueEvent]})).world),60);
  const fresh=structuredClone(before);
  op(fresh,{op:"set-government",patch:{headOfGovernment:"New Premier",approval:72}});
  assert.equal(approval((await run(fresh,before)).world),72);
  const next=await run(fresh,fresh,{fromDate:"2026-07-01",toDate:"2026-08-01",round:4});
  assert.ok(approval(next.world)>72);
});

test("B3 worker catch-up never backdates approval across unobserved governments",async()=>{
  const w=world();
  w.politicalSimulation={lastProcessedDate:"2026-01-01",lastProcessedRound:1};
  const result=await run(w,w,{fromDate:"2026-06-01",toDate:"2026-07-01"});
  assert.ok(result.plan.responseTicks>1);
  assert.ok(approval(result.world)>60 && approval(result.world)<=61.5);
});

test("B3 no approval movement before a dated pulse or on same-day advance",()=>{
  const a=actor(world());
  delete a.politicalPressures;
  const payload={actorsByPolity:{A:a},eventPulsesByPolity:{A:[{issue:"reform",salience:14,strain:12,lean:100,persistence:.85,ageMonths:0,source:{kind:"event",id:"e"}}]},months:6.5,responseTicks:6,responseRemainderMonths:.5};
  const late=advancePoliticalBackgroundKernel(payload);
  assert.ok(!late.responseOperations.some(op=>op.op==="set-government"));
  payload.eventPulsesByPolity.A[0].ageMonths=5;
  assert.ok(advancePoliticalBackgroundKernel(payload).responseOperations.some(op=>op.op==="set-government"));
  assert.ok(!advancePoliticalBackgroundKernel({...payload,months:0,responseTicks:0}).responseOperations.some(op=>op.op==="set-government"));
});

test("B3 malformed approval is not converted into zero",()=>{
  const w=world();
  assert.equal(applyPoliticalActorOperation(w,{op:"set-government",polityKey:"A",patch:{approval:false}}).applied,false);
  assert.equal(approval(w),60);
  op(w,{op:"set-government",patch:{approval:null}});
  assert.equal(approval(w),undefined);
});

test("B3 background commit refuses approval beyond its narrow scope without losing accepted state",async()=>{
  for(const operation of [
    {op:"set-government",polityKey:"A",patch:{approval:61,stability:1}},
    {op:"set-government",polityKey:"A",patch:{approval:99}},
    {op:"set-government",polityKey:"Unknown",patch:{approval:1}},
  ]){
    const w=world();
    const result=await run(w,w,{backgroundAdvance:async payload=>({...advancePoliticalBackgroundKernel(payload),responseOperations:[operation]})});
    assert.equal(result.skipped,true);
    assert.equal(result.reason,"response-commit-failed");
    assert.equal(result.world,w);
  }
  const w=world();
  delete actor(w).government.approval;
  const result=await run(w,w,{backgroundAdvance:async payload=>({...advancePoliticalBackgroundKernel(payload),responseOperations:[{op:"set-government",polityKey:"A",patch:{approval:1}}]})});
  assert.equal(result.skipped,true);
  assert.equal(approval(result.world),undefined);
});

test("B3 explicit governing bloc positions can affect approval but mere coercive strength cannot",()=>{
  const a=actor(world());
  a.politicalSystem={type:"military_regime",representation:"military_factions"};
  a.government.rulingPartyIds=[];
  a.parties=[];
  a.powerBlocs=[{id:"army",name:"Army",status:"dominant",influence:{percent:99},politicalResponse:{issues:{reform:{position:100,sensitivity:100}}}}];
  assert.ok(!advancePoliticalResponseForActor(a).operations.some(op=>op.op==="set-government"));
  a.powerBlocs[0].status="governing";
  assert.ok(advancePoliticalResponseForActor(a).operations.find(op=>op.op==="set-government").patch.approval>60);
});

test("B3 political leader identity follows stable IDs rather than changed display spelling",()=>{
  const w=world();
  actor(w).government.headOfGovernment={id:"pm",name:"Premier"};
  op(w,{op:"replace-leader",office:"headOfGovernment",leader:{id:"pm",name:"Premier Revised"}});
  assert.equal(approval(w),60);
  op(w,{op:"replace-leader",office:"headOfGovernment",leader:{id:"other",name:"Premier Revised"}});
  assert.equal(approval(w),undefined);
});
