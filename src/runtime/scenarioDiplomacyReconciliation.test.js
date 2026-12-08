import test from "node:test";
import assert from "node:assert/strict";
import { planScenarioDiplomacyReconciliation as plan } from "./scenarioDiplomacyReconciliation.js";
import { emptyScenarioPrehistory } from "./scenarioPrehistory.js";
import { normalizeWorldState } from "./gameState.js";
const date="2026-01-01";
const relation={ref:"r",kind:"relation",a:"Alpha",b:"Beta",score:-85,summary:"Existing historical hostility.",sourceEventRefs:["e"]};
const agreement={ref:"a",kind:"agreement",type:"trade_economic",title:"Trade agreement",parties:["Alpha","Gamma"],terms:"Trade cooperation.",startedDate:"2020-01-01"};
const storyline={ref:"s",kind:"storyline",title:"Ongoing crisis",processKind:"political_crisis",participants:["Alpha"],status:"active",pressure:25,momentum:15,state:"Ongoing."};
function fixture(facts=[relation,agreement,storyline]){
 const prehistory=emptyScenarioPrehistory();
 prehistory.events=[{id:"event-1",ref:"e",date:"2020-01-01",title:"Earlier event",description:"Context",kind:"world",importance:"minor",tags:[]}];
 prehistory.updates.canonicalUpdates=structuredClone(facts);
 return {polityOverrides:Object.fromEntries(["Alpha","Beta","Gamma"].map(n=>[n,{name:n,status:"active"}])),relations:[{a:"Gamma",b:"Beta",score:5,summary:"Keep unchanged",extra:"preserve"}],agreements:[],prehistory};
}
test("reconcile reviewed semantic facts to native ledgers with no input mutation or unrelated changes",()=>{
 const world=fixture(), before=structuredClone(world);
 const result=plan({world,startDate:date});
 assert.equal(result.ok,true,result.reason);
 assert.deepEqual(world,before);
 assert.deepEqual(result.patch.relations[0],world.relations[0]);
 assert.equal(result.patch.relations.length,2);
 assert.equal(result.patch.agreements.length,1);
 assert.deepEqual(result.patch.prehistory.events,world.prehistory.events);
 assert.equal(result.patch.prehistory.materializedDiplomacy,"semantic");
 assert.deepEqual(result.patch.prehistory.updates.canonicalUpdates,[storyline]);
 const migrated={...world,...result.patch};
 const norm=normalizeWorldState(migrated);
 assert.equal(norm.relations.find(r=>r.score===-85).summary,relation.summary);
 assert.deepEqual(norm.relations.find(r=>r.score===-85).sourceEventIds,["event-1"]);
 assert.equal(norm.agreements[0].terms,agreement.terms);
 assert.deepEqual(plan({world:migrated,startDate:date}),{ok:true,patch:null,receipt:[]});
});
test("compatible fact merges with a stable existing record and preserves custom fields",()=>{
 const world=fixture([relation]);
 world.relations.push({id:"known",a:"Beta",b:"Alpha",score:-85,summary:relation.summary,extra:"keep"});
 const result=plan({world,startDate:date});
 assert.equal(result.ok,true,result.reason);
 assert.equal(result.patch.relations.length,2);
 assert.equal(result.patch.relations[1].id,"known");
 assert.equal(result.patch.relations[1].extra,"keep");
 assert.deepEqual(result.patch.relations[1].sourceEventIds,["event-1"]);
});
test("conflicting score, wording, missing provenance and lifecycle records fail closed",()=>{
 for(const row of [
  {id:"known",a:"Alpha",b:"Beta",score:0,summary:relation.summary},
  {id:"known",a:"Alpha",b:"Beta",score:-85,summary:"Different authored explanation."},
 ]){
  const world=fixture([relation]);world.relations.push(row);
  const result=plan({world,startDate:date});
  assert.equal(result.ok,false);
  assert.equal(result.patch,null);
 }
 const stale=fixture([{...relation,sourceEventRefs:["missing"]}]);
 assert.match(plan({world:stale,startDate:date}).reason,/reference/);
 const legacy=fixture();legacy.prehistory.updates.warUpdates=[{id:"legacy-war",op:"start"}];
 assert.match(plan({world:legacy,startDate:date}).reason,/Legacy lifecycle/);
});
test("duplicate native relationships and duplicate event refs are not silently repaired",()=>{
 const world=fixture();world.relations.push({...world.relations[0]});
 assert.equal(plan({world,startDate:date}).ok,false);
 const history=fixture();history.prehistory.events.push({...history.prehistory.events[0],id:"event-2"});
 assert.match(plan({world:history,startDate:date}).reason,/duplicate event references/);
});

test("existing treaty with incompatible authored terms is not silently rewritten",()=>{
 const world=fixture([agreement]);
 world.agreements=[{id:"treaty",type:"trade_economic",title:agreement.title,parties:agreement.parties,terms:"Different native terms.",startedDate:agreement.startedDate,status:"active"}];
 const result=plan({world,startDate:date});
 assert.equal(result.ok,false);
 assert.equal(result.patch,null);
});
test("missing and invalid start dates do not produce a migration patch",()=>{
 for(const startDate of ["","2026-02-30"]){
  const result=plan({world:fixture(),startDate});
  assert.equal(result.ok,false);
  assert.equal(result.patch,null);
 }
});
