import test from "node:test";
import assert from "node:assert/strict";
import {planScenarioDiplomacyReconciliation as plan} from "./scenarioDiplomacyReconciliation.js";
import {reviewScenarioDiplomacyDraft,applyReviewedScenarioDiplomacy,assertScenarioDiplomaticHistoryPatch as guard} from "./scenarioDiplomacyReview.js";
import {emptyScenarioPrehistory,prehistoryPayload,normalizeScenarioPrehistory} from "./scenarioPrehistory.js";
import {normalizeEvents} from "./gameState.js";
import {applyDiplomaticUpdates} from "../Game/AI/nativeDiplomaticDirector.js";
const startDate="2026-01-01",game={startDate};
const effects={months:24,perYear:[{type:"relation",party:"Alpha",with:"Beta",change:5}],onBreak:[{type:"reputation",party:"breaker",change:-5}]};
function fixture(){
 const prehistory=emptyScenarioPrehistory();
 prehistory.events=[{id:"e2",date:"2024-01-01",title:"Later"},{id:"e1",date:"2020-01-01",title:"Signing"}];
 prehistory.updates.relationUpdates=[{a:"Alpha",b:"Beta",score:-25,eventIndexes:[0],summary:"Earlier"},{a:"Alpha",b:"Beta",score:35,eventIds:["e2"],summary:"Later"}];
 prehistory.updates.agreementUpdates=[
   {id:"trade",op:"start",type:"trade_economic",parties:["Alpha","Beta"],title:"Original treaty",terms:"Trade",eventIndexes:[0],effects},
   {id:"trade",op:"suspend",eventIds:["e2"]},
   {id:"trade",op:"resume",eventIds:["e2"]},
   {id:"trade",op:"update",title:"Not a new treaty title",terms:"Amended",eventIds:["e2"]},
 ];
 return {ownerCodes:["Alpha","Beta","Gamma"],polityOverrides:{Alpha:{name:"Alpha"},Beta:{name:"Beta"},Gamma:{name:"Gamma"}},relations:[{id:"unrelated",a:"Alpha",b:"Gamma",score:2,summary:"Unrelated",extension:{keep:true}}],agreements:[],prehistory};
}
const native=world=>{
 const payload=prehistoryPayload(world.prehistory,{startDate});
 const events=normalizeEvents(payload.events.map(({ref:_ref,...row})=>({...row,source:"pregame",impacts:undefined})));
 return applyDiplomaticUpdates({world,events,relationUpdates:payload.relationUpdates,agreementUpdates:payload.agreementUpdates,puppetUpdates:[],stopDate:startDate,round:1,allowUnboundBaseline:true}).world;
};
test("ordered legacy migration preserves final treaty, effects, stable IDs, causal events, unrelated raw rows and actual native replay",()=>{
 const world=fixture(),original=structuredClone(world);
 const result=plan({world,startDate});
 assert.ok(result.ok,result.reason);
 assert.deepEqual(world,original);
 const migrated={...world,...result.patch},replay=native(migrated),before=native(world);
 assert.deepEqual(replay.relations,before.relations);
 assert.deepEqual(replay.agreements,before.agreements);
 assert.deepEqual(result.patch.relations[0],world.relations[0]);
 assert.equal(result.patch.relations.find(row=>row.id!=="unrelated").score,35);
 assert.deepEqual(result.patch.relations.find(row=>row.id!=="unrelated").sourceEventIds,["e1","e2"]);
 const agreement=result.patch.agreements[0];
 assert.equal(agreement.id,"trade");assert.equal(agreement.title,"Original treaty");
 assert.equal(agreement.status,"active");assert.equal(agreement.startedDate,"2020-01-01");
 assert.equal(agreement.terms,"Amended");assert.deepEqual(agreement.effects,effects);
 assert.notEqual(agreement.effectsApplied,true);
 assert.deepEqual(result.receipt.map(row=>row.operation),["score","score","start","suspend","resume","update"]);
 assert.deepEqual(result.patch.prehistory.events,world.prehistory.events);
 assert.equal(result.patch.prehistory.updates.relationUpdates.length,0);
 assert.equal(result.patch.prehistory.updates.agreementUpdates.length,0);
 assert.deepEqual(plan({world:migrated,startDate}),{ok:true,patch:null,receipt:[]});
 assert.equal(result.patch.prehistory.materializedDiplomacy,"legacy");
});
test("break/expiry and unbound historical start stay native, not reconstructed from prose",()=>{
 const world=fixture();
 world.prehistory.updates.agreementUpdates.push({id:"trade",op:"break",parties:["Beta"],eventIds:["e2"]},
 {id:"unbound",op:"start",type:"non_aggression",parties:["Alpha","Gamma"],title:"Unknown signing date",terms:"Peace"});
 const result=plan({world,startDate});assert.ok(result.ok,result.reason);
 const ended=result.patch.agreements.find(row=>row.id==="trade"),unbound=result.patch.agreements.find(row=>row.id==="unbound");
 assert.equal(ended.status,"ended");assert.equal(ended.brokenBy,"Beta");assert.equal(ended.endedDate,"2024-01-01");
 assert.deepEqual(ended.effects,effects);assert.equal(unbound.startedDate,"");
 assert.deepEqual(native({...world,...result.patch}).agreements,native(world).agreements);
});
test("mixed independent semantic facts reconcile on top of the ordered legacy state",()=>{
 const world=fixture();
 world.prehistory.updates.canonicalUpdates=[{ref:"r",kind:"relation",a:"Beta",b:"Gamma",score:7,summary:"Another relation"},{ref:"s",kind:"storyline",title:"Crisis",processKind:"political_crisis",participants:["Alpha"],status:"active",pressure:25,momentum:15,state:"Ongoing."}];
 const result=plan({world,startDate});assert.ok(result.ok,result.reason);
 assert.equal(result.patch.relations.length,3);assert.deepEqual(result.patch.prehistory.updates.canonicalUpdates,[world.prehistory.updates.canonicalUpdates[1]]);
 assert.equal(result.receipt.length,7);
});
test("legacy invalid operations, dropped decoder rows, lost effects, bad links and coupled legacy families fail closed",()=>{
 const cases=[
   w=>{w.prehistory.updates.agreementUpdates=[{id:"missing",op:"end"}];},
   w=>{w.prehistory.updates.agreementUpdates.push({id:"trade",op:"bogus"});},
   w=>{w.prehistory.updates.relationUpdates=Array.from({length:21},()=>({a:"Alpha",b:"Beta",score:1}));},
   w=>{w.prehistory.updates.relationUpdates[0].score=1000;},
   w=>{w.prehistory.updates.relationUpdates[0].eventIds=["missing"];},
   w=>{w.prehistory.updates.relationUpdates[0].eventIds=["e2"];},
   w=>{w.prehistory.updates.agreementUpdates[0].effects={onSign:[{type:"relation",party:"Alpha",with:"Gamma",change:5}]};},
   w=>{w.prehistory.updates.puppetUpdates=[{op:"install",overlord:"Alpha",puppet:"Beta"}];},
 ];
 for(const change of cases){
  const world=fixture();change(world);const before=structuredClone(world);
  const result=plan({world,startDate});assert.equal(result.ok,false,change.toString());
  assert.equal(result.patch,null);assert.deepEqual(world,before);
 }
});
test("generic edits cannot introduce, reorder or accidentally rebind legacy operations; staged review migrates a permitted draft",()=>{
 const world=fixture(),empty={...world,prehistory:emptyScenarioPrehistory()};
 assert.throws(()=>guard(empty,game,{worldPatch:{prehistory:world.prehistory}}),/Review reconciliation/);
 const reverse=structuredClone(world.prehistory);reverse.updates.agreementUpdates.reverse();
 assert.throws(()=>guard(world,game,{worldPatch:{prehistory:reverse}}),/Review reconciliation/);
 assert.throws(()=>guard(world,game,{gamePatch:{startDate:"2021-01-01"}}),/linked to a pending diplomatic lifecycle/);
 const changed=structuredClone(world.prehistory);changed.events.unshift({id:"earlier",date:"1910-01-01",title:"Earlier"});
 assert.throws(()=>guard(world,game,{worldPatch:{prehistory:changed}}),/linked to a pending diplomatic lifecycle/);
 const edits={prehistory:normalizeScenarioPrehistory({...world.prehistory,summary:"Edited briefing"})};
 const result=reviewScenarioDiplomacyDraft("fixture",world,game,edits);
 assert.ok(result.token,result.reason);
 const applied=applyReviewedScenarioDiplomacy("fixture",world,game,{reconcileStartingDiplomacy:{token:result.token,edits}});
 assert.equal(applied.prehistory.summary,"Edited briefing");
 assert.equal(applied.prehistory.updates.agreementUpdates.length,0);
});
