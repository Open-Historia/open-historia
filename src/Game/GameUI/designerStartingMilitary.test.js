import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {blankScenarioFront,normalizeScenarioFronts,scenarioFrontWars,scenarioFrontOrders} from "../../runtime/fronts/scenarioFronts.js";
import {normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {deploymentMapIntent,startingUnitMovePatch} from "../../runtime/startingUnitAuthoring.js";
import {renamePolityInWorld,reconcileMapPolityAuthoringOps} from "../../../server/polityRename.js";
import {startingMilitaryCountries,startingFrontsDraft,planStartingFrontSave,peaceTransition,frontMemberChoices,orderOfBattleOf,orderOfBattleSource,planOrderOfBattleSave} from "./designerStartingMilitary.js";
import {startingForcesOnMap,withNewArmy,withPlacedPatch,withoutPlaced} from "../../Editor/startingForcesDoc.js";

const front={...blankScenarioFront(),name:"Border",sides:[["A"],["B","C"]],troops:[42,0],stance:["advance","hold"],generals:[["First","Second"],["Third"]],forms:["front","swarm"]};
const types=normalizeUnitTypes([{id:"guards",name:"Guards",base:"infantry",owners:["A"]}]);
const unit={id:"placed-1",name:"Guard",ownerCode:"A",type:"infantry",unitType:"guards",strength:100,lng:12,lat:50,composition:"One formation",note:"Hold",source:"scenario",retained:{data:true}};
const other={...unit,id:"placed-2",name:"Other",ownerCode:"B",unitType:undefined};
const world={ownerCodes:["A","B","C"],polityOverrides:{A:{name:"A"},B:{name:"B"},C:{name:"C"},Landless:{name:"Landless"},Inactive:{name:"Inactive",status:"inactive"}},scenarioFronts:[front],unitTypes:types,units:[unit,other],relations:[{a:"A",b:"B",score:5}]};

test("front authoring validates active territorial participants and native allocation",()=>{
 assert.deepEqual(startingMilitaryCountries(world,true).map(p=>p.code),["A","B","C"]);
 const draft=startingFrontsDraft(world.scenarioFronts);
 assert.deepEqual(planStartingFrontSave(world,world.scenarioFronts,draft).worldPatch,{scenarioFronts:[front]});
 const next={...front,troops:[0,400],generals:[["Second","First"],["Third"]]};
 const patch=planStartingFrontSave(world,world.scenarioFronts,[next]).worldPatch;
 assert.deepEqual(patch.scenarioFronts,normalizeScenarioFronts([next]));
 assert.equal(patch.scenarioFronts[0].troops[0],0);
 assert.equal(scenarioFrontWars(patch.scenarioFronts,[],"2026-01-01").length,1);
 assert.equal(scenarioFrontOrders(patch.scenarioFronts).length,2);
 for(const invalid of [{...front,sides:[["A"],[]]},{...front,sides:[["A"],["A"]]},{...front,sides:[["Landless"],["B"]]},{...front,troops:[401,1]},{...front,war:false}]){
  assert.ok(planStartingFrontSave(world,world.scenarioFronts,[invalid]).error);
 }
 assert.ok(planStartingFrontSave(world,world.scenarioFronts,Array(9).fill(front)).error);
 assert.ok(planStartingFrontSave({...world,scenarioFronts:[]},world.scenarioFronts,[front]).error);
 assert.deepEqual(planStartingFrontSave(world,world.scenarioFronts,[]).worldPatch,{scenarioFronts:[]});
 assert.deepEqual(planStartingFrontSave({},[],[]).worldPatch,{scenarioFronts:[]});
});
test("peace transition never silently truncates allies or changes offensive orders",()=>{
 assert.ok(peaceTransition(front).error);
 const single={...front,sides:[["A"],["B"]]};
 assert.deepEqual(peaceTransition(single),{confirmation:true});
 assert.deepEqual(peaceTransition(single,true).front.stance,["hold","hold"]);
 assert.deepEqual(peaceTransition(single,true).front.sides,single.sides);
 assert.equal(peaceTransition(single,true).front.war,false);
});
test("canonical polity rename follows starting-front participants; removal is fail closed",()=>{
 const next=renamePolityInWorld(world,"A","New A").world;
 assert.deepEqual(next.scenarioFronts[0],{...front,sides:[["New A"],["B","C"]]});
 assert.throws(()=>reconcileMapPolityAuthoringOps(world,[{op:"remove",key:"A"}]),/starting fronts/);
 assert.doesNotThrow(()=>reconcileMapPolityAuthoringOps(world,[{op:"remove",key:"Landless"}]));
});
test("a front's side may be a group, its members given counts of their own, its generals' armies named",()=>{
 const grouped={...world,groups:{"Free Corps":{name:"Free Corps"}}};
 assert.ok(frontMemberChoices(grouped).some(c=>c.code==="Free Corps"&&c.group));
 const withGroup={...front,sides:[["A","Free Corps"],["B","C"]],counts:[{"Free Corps":3},{}],armies:[["Army of the North",""],[""]]};
 const draft=startingFrontsDraft([withGroup]);
 const patch=planStartingFrontSave(grouped,grouped.scenarioFronts,draft);
 assert.ok(patch.worldPatch,patch.error);
 assert.deepEqual(patch.worldPatch.scenarioFronts[0].counts,[{"Free Corps":3},{}]);
 assert.deepEqual(patch.worldPatch.scenarioFronts[0].armies,[["Army of the North",""],[""]]);
 // A group the scenario has not got is nobody.
 assert.ok(planStartingFrontSave(world,world.scenarioFronts,draft).error);
 // A count of a member not on the side, or of none, is refused.
 assert.ok(planStartingFrontSave(grouped,grouped.scenarioFronts,[{...draft[0],counts:[{B:3},{}]}]).error);
});
test("the order of battle is the scenario's starting forces, its old starting units moved into them, saved whole",()=>{
 const {forces,units}=orderOfBattleOf(world);
 assert.deepEqual(units,[]);
 assert.deepEqual(forces.formations.map(r=>[r.id,r.owner,r.kind,r.unitType,r.name,r.strength,r.mode,r.works,r.army]),[["placed-1","A","infantry","guards","Guard",100,"ease",0,""],["placed-2","B","infantry","","Other",100,"ease",0,""]]);
 const baseline=orderOfBattleSource(world);
 // Unchanged, saved: the starting forces, and the old list let go.
 const same=planOrderOfBattleSave(world,baseline,baseline);
 assert.deepEqual(same.worldPatch.units,[]);
 assert.deepEqual(same.worldPatch.formerUnits,[]);
 assert.deepEqual(same.worldPatch.startingForces.formations.map(r=>r.id),["placed-1","placed-2"]);
 // An army of A's with its general, a formation put in it and dug in.
 let [next,army]=withNewArmy(baseline,{id:"army-1",owner:"A",name:"First Army",general:"Joffre"});
 next=withPlacedPatch(next,"placed-1",{army:army.id,mode:"defend",works:2});
 const saved=planOrderOfBattleSave(world,baseline,next).worldPatch.startingForces;
 assert.deepEqual(saved.armies,[{id:"army-1",owner:"A",name:"First Army",general:"Joffre"}]);
 assert.deepEqual([saved.formations[0].army,saved.formations[0].mode,saved.formations[0].works],["army-1","defend",2]);
 // B cannot field A's guards, nor be put in A's army; a country not in the scenario places nothing.
 assert.equal(withPlacedPatch(next,"placed-2",{army:"army-1"}).formations[1].army,"");
 assert.ok(planOrderOfBattleSave(world,baseline,withPlacedPatch(next,"placed-2",{unitType:"guards"})).error);
 assert.ok(planOrderOfBattleSave(world,baseline,withPlacedPatch(next,"placed-2",{owner:"Missing"})).error);
 // A formation changing hands leaves its army; the army deleted, its formations are in none.
 assert.equal(withPlacedPatch(next,"placed-1",{owner:"B"}).formations[0].army,"");
 assert.equal(withoutPlaced(next,"army-1").formations[0].army,"");
 // Changed outside this editor: refused.
 assert.ok(planOrderOfBattleSave({...world,units:[unit]},baseline,next).error);
});
test("one-shot map intent names a placed formation, fleet or wing by its row; relocation moves only its place",()=>{
 const placed=startingForcesOnMap(orderOfBattleOf(world).forces);
 assert.deepEqual(deploymentMapIntent({mode:"place"},placed),{mode:"place"});
 assert.deepEqual(deploymentMapIntent({mode:"locate",id:unit.id},placed),{mode:"locate",id:unit.id});
 assert.deepEqual(deploymentMapIntent({mode:"move",id:unit.id},placed),{mode:"move",id:unit.id});
 assert.equal(deploymentMapIntent({mode:"move",id:"missing"},placed),null);
 assert.equal(startingUnitMovePatch(0,0),null);
 assert.equal(startingUnitMovePatch(.000001,0),null);
 assert.deepEqual(startingUnitMovePatch(12.123456,49),{lng:12.12346,lat:49});
});
