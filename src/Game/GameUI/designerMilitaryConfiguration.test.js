import test from "node:test";
import assert from "node:assert/strict";
import {unitTypeUsage,removeDesignerUnitType,duplicateDesignerUnitType,unitTypeExcludedPlacements,appendDesignerWarOutcome,allowedDeployableClasses,toggleDeployableClass} from "./designerMilitaryConfiguration.js";
import {normalizeUnitTypes,UNIT_TYPES,UNIT_TYPES_MOST} from "../../runtime/unitTypes.js";
const types=normalizeUnitTypes([{id:"guards",name:"Guards",base:"infantry",attack:1.8,toughness:1.5,speed:.9,owners:["Latvia"]},{id:"ships",name:"Ships",base:"naval"}]);
test("custom types referenced by id or name cannot be deleted in the designer",()=>{
 const world={units:[{id:"a",unitType:"guards",ownerCode:"Latvia"},{id:"b",unitType:"Guards",ownerCode:"Estonia"},{id:"c",type:"infantry"}]};
 assert.equal(unitTypeUsage(world,types,"guards").length,2);
 assert.equal(removeDesignerUnitType(world,types,"guards"),types);
 assert.equal(unitTypeExcludedPlacements(world,types,types[0]).length,1);
 assert.deepEqual(removeDesignerUnitType(world,types,"ships"),[types[0]]);
});
test("duplicate keeps the original stable id and copies modifiers and independent owners",()=>{
 const result=duplicateDesignerUnitType(types,"guards");
 assert.equal(result.length,3);assert.equal(result[0],types[0]);
 assert.notEqual(result[2].id,types[0].id);assert.deepEqual(result[2].owners,types[0].owners);
 assert.notEqual(result[2].owners,types[0].owners);
 assert.equal(result[2].attack,1.8);assert.equal(result[2].toughness,1.5);assert.equal(result[2].speed,.9);
 assert.deepEqual(normalizeUnitTypes(result),result);
 const full=normalizeUnitTypes(Array.from({length:UNIT_TYPES_MOST},(_,i)=>({id:"type-"+i,name:"Type "+i})));
 assert.equal(duplicateDesignerUnitType(full,full[0].id),full);
});
test("outcome authoring retains other warfare settings and rejects duplicate and same-side rules",()=>{
 const base={era:3,technologyWeight:4.8,mechanics:{air:false}};
 const next=appendDesignerWarOutcome(base,"Latvia","Estonia");
 assert.deepEqual(next.outcomes,[{winner:"Latvia",loser:"Estonia"}]);
 assert.equal(next.technologyWeight,4.8);assert.equal(next.mechanics.air,false);
 assert.equal(appendDesignerWarOutcome(next,"latvia","Estonia"),next);
 assert.equal(appendDesignerWarOutcome(next,"Latvia","LATVIA"),next);
});

test("deployment whitelist reflects native empty-list semantics and never accidentally enables all classes",()=>{
 assert.deepEqual(allowedDeployableClasses(undefined),UNIT_TYPES);
 assert.deepEqual(allowedDeployableClasses([]),UNIT_TYPES);
 assert.deepEqual(toggleDeployableClass([],UNIT_TYPES[0]),UNIT_TYPES.slice(1));
 const single=[UNIT_TYPES[0]];
 assert.equal(toggleDeployableClass(single,UNIT_TYPES[0]),single);
 assert.equal(toggleDeployableClass(single,"invalid"),single);
 assert.deepEqual(toggleDeployableClass(single,UNIT_TYPES[1]),UNIT_TYPES.slice(0,2));
 assert.deepEqual(allowedDeployableClasses(["legacy-unknown"]),[]);
});
