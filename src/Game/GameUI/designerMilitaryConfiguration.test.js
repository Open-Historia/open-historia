import test from "node:test";
import assert from "node:assert/strict";
import {unitTypeUsage,removeDesignerUnitType,duplicateDesignerUnitType,unitTypeExcludedPlacements,appendDesignerWarOutcome,allowedDeployableClasses,playersPlaceAirWings,withAirWingsPlaced,carriedArmsOf} from "./designerMilitaryConfiguration.js";
import {armsOf,carriedOverSet,CARRIED_OVER} from "../../runtime/unitTypeSets.js";
import {normalizeUnitTypes,UNIT_TYPES,UNIT_TYPES_MOST} from "../../runtime/unitTypes.js";
const types=normalizeUnitTypes([{id:"guards",name:"Guards",base:"infantry",attack:1.8,toughness:1.5,speed:.9,owners:["Latvia"]},{id:"ships",name:"Ships",base:"naval"}]);
test("custom types referenced by id or name cannot be deleted in the designer",()=>{
 const world={units:[{id:"a",unitType:"guards",ownerCode:"Latvia"},{id:"b",unitType:"Guards",ownerCode:"Estonia"},{id:"c",type:"infantry"}]};
 assert.equal(unitTypeUsage(world,types,"guards").length,2);
 assert.equal(removeDesignerUnitType(world,types,"guards"),types);
 assert.equal(unitTypeExcludedPlacements(world,types,types[0]).length,1);
 assert.deepEqual(removeDesignerUnitType(world,types,"ships"),[types[0]]);
 // Placed as starting forces, the same.
 const placed={startingForces:{formations:[{id:"f",owner:"Estonia",unitType:"guards",lng:1,lat:1}],fleets:[{id:"s",owner:"Latvia",unitType:"ships",lng:1,lat:1}]}};
 assert.equal(unitTypeUsage(placed,types,"guards").length,1);
 assert.equal(unitTypeExcludedPlacements(placed,types,types[0]).length,1,"Estonia may not field the guards");
 assert.equal(removeDesignerUnitType(placed,types,"ships"),types);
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

// Players place air wings only, so the scenario's list of deployable classes says one thing: whether "air" is in it.
test("the air wings switch reads and writes air in the deployable list, never turning it into the unrestricted empty list",()=>{
 assert.deepEqual(allowedDeployableClasses(undefined),UNIT_TYPES);
 assert.deepEqual(allowedDeployableClasses([]),UNIT_TYPES);
 assert.deepEqual(allowedDeployableClasses(["legacy-unknown"]),[]);
 assert.equal(playersPlaceAirWings(undefined),true);
 assert.equal(playersPlaceAirWings([]),true);
 assert.equal(playersPlaceAirWings(["infantry"]),false);
 // Off: air left out, the other classes kept; a list of air alone becomes every other class, not [] (which is all).
 assert.deepEqual(withAirWingsPlaced(undefined,false),UNIT_TYPES.filter(kind=>kind!=="air"));
 assert.deepEqual(withAirWingsPlaced(["infantry","air"],false),["infantry"]);
 const onlyAir=withAirWingsPlaced(["air"],false);
 assert.ok(onlyAir.length>0&&!onlyAir.includes("air"));
 assert.equal(playersPlaceAirWings(onlyAir),false);
 // On: air added to what was there; a list that has it already is left as it is.
 assert.deepEqual(withAirWingsPlaced(["infantry"],true),UNIT_TYPES.filter(kind=>kind==="infantry"||kind==="air"));
 const kept=["air","armor"];
 assert.equal(withAirWingsPlaced(kept,true),kept);
 assert.equal(withAirWingsPlaced(["infantry"],false).length,1);
});

test("a scenario with no sea or air types and no mark is told the carried-over set it fights with, and can write it in",()=>{
 const land=[{id:"guards",name:"Guards",base:"infantry",attack:1,toughness:1,speed:1,icon:"",note:"",owners:[]}];
 const carried=carriedArmsOf(land,null,"1940-05-10");
 assert.equal(carried.era,2);
 assert.equal(carried.arms,CARRIED_OVER);
 assert.deepEqual(carried.shipping,carriedOverSet(2,1940).shipping);
 assert.equal(carried.unitTypes[0].id,"guards","the scenario's own types are kept first");
 assert.ok(carried.unitTypes.some(type=>type.base==="naval"));
 // Written in, the engine reads the same types and no longer carries anything over.
 const written={unitTypes:carried.unitTypes,warSettings:{arms:carried.arms,shipping:carried.shipping}};
 const arms=armsOf(written,{era:2,date:"1940-05-10"});
 assert.equal(arms.carried,false);
 assert.deepEqual(arms.unitTypes.map(type=>type.name),armsOf({unitTypes:land},{era:2,date:"1940-05-10"}).unitTypes.map(type=>type.name));
 // A scenario that said it has none, or has a ship type, is told nothing.
 assert.equal(carriedArmsOf([],{arms:"none"},"1940-05-10"),null);
 assert.equal(carriedArmsOf([{id:"frigate",name:"Frigate",base:"naval"}],null,"1940-05-10"),null);
 // The era the scenario sets wins over the date's.
 assert.equal(carriedArmsOf([],{era:0},"1940-05-10").era,0);
});
