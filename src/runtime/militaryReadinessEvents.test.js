import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMilitaryShift, shiftedMilitary, militaryReadinessOf, readinessEventShiftIssue } from "./militaryStats.js";
import { militaryPower } from "./militaryPower.js";
import { applyEventImpactsToWorld, normalizeWorldState } from "./gameState.js";
import { describeMilitaryStanding, MILITARY_CHANGE_RULE } from "./militaryStanding.js";
import { validateGameplayPayload } from "../Game/AI/gameplaySchemas.js";
const world={polityOverrides:{Aland:{name:"Aland",aliases:["Aland Republic"],military:{readiness:70},status:"active"},Borduria:{name:"Borduria",status:"active"},Dormant:{name:"Dormant",status:"dissolved",military:{readiness:60}}},countryStats:{Aland:{population:{total:1e6},military:{spending:50,quality:60}}}};
const change=(delta,code="Aland",operation="update")=>({code,operation,military:{readiness:delta}});
const event=(polityChanges,date="2026-01-15")=>({date,title:"Completed reserve training",description:"Existing forces completed reserve training.",impacts:{polityChanges}});
test("readiness delta has a strict integer contract and cannot create a baseline",()=>{
 for(const raw of [null,"10",true,2.5,41,-41,Infinity,NaN]){
  assert.equal(normalizeMilitaryShift({readiness:raw}),null);
  assert.match(readinessEventShiftIssue(world,change(raw)),/integer/);
 }
 assert.equal(normalizeMilitaryShift({readiness:0}),null);
 assert.equal(readinessEventShiftIssue(world,change(0)),"");
 assert.deepEqual(normalizeMilitaryShift({quality:4,readiness:8}),{quality:4,readiness:8});
 assert.equal(readinessEventShiftIssue(world,change(8,"Aland Republic")),"");
 assert.match(readinessEventShiftIssue(world,change(8,"Borduria")),/baseline/);
 assert.match(readinessEventShiftIssue(world,change(8,"Unknown")),/identity/);
 assert.match(readinessEventShiftIssue(world,change(8,"Dormant")),/active/);
 assert.match(readinessEventShiftIssue(world,change(8,"Aland","restore")),/founding/);
 assert.equal(shiftedMilitary(world,"Borduria",{readiness:8}),null);
 assert.deepEqual(shiftedMilitary(world,"Borduria",{quality:5,readiness:8}),{quality:55});
 assert.deepEqual(shiftedMilitary(world,"Aland",{readiness:40}),{readiness:100});
 assert.deepEqual(shiftedMilitary({...world,countryStats:{Aland:{military:{readiness:0}}}},"Aland",{readiness:5}),{readiness:5});
});
test("accepted events move inherited readiness sequentially, persist zero and leave military power unchanged",()=>{
 const before=structuredClone(world),power=militaryPower(world,"Aland");
 const events=[event([change(10,"Aland Republic")]),event([change(-40)],"2026-01-16"),event([change(-40)],"2026-01-17")];
 const applied=applyEventImpactsToWorld({world,events}).world;
 assert.equal(militaryReadinessOf(applied,"Aland"),0);
 assert.equal(applied.countryStats.Aland.military.readiness,0);
 assert.equal(applied.polityOverrides.Aland.military.readiness,70);
 assert.equal(militaryPower(applied,"Aland"),power);
 assert.equal(militaryReadinessOf(normalizeWorldState(JSON.parse(JSON.stringify(applied))),"Aland"),0);
 assert.deepEqual(world,before);
 assert.throws(()=>applyEventImpactsToWorld({world,events:[event([change(10,"Borduria")])]}),/recorded native readiness baseline/);
});
test("transport validates bounded readiness and prompt exposes only recorded readings",()=>{
 const payload=delta=>({events:[event([change(delta)])],stopDate:"2026-01-31",summary:"Training completed.",clearActions:true});
 assert.equal(validateGameplayPayload("jumpForward",payload(8)).valid,true);
 for(const delta of [41,-41,1.5,"8",null])assert.equal(validateGameplayPayload("jumpForward",payload(delta)).valid,false);
 assert.match(describeMilitaryStanding(world,"Aland"),/readiness 70\/100/);
 assert.doesNotMatch(describeMilitaryStanding(world,"Borduria"),/readiness/);
 assert.match(MILITARY_CHANGE_RULE,/completed preparedness reforms or deterioration/);
});
