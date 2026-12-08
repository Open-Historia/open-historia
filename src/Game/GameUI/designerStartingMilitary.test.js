import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {blankScenarioFront,normalizeScenarioFronts,scenarioFrontWars,scenarioFrontOrders} from "../../runtime/fronts/scenarioFronts.js";
import {normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {deploymentMapIntent,startingUnitStrength,startingUnitMovePatch,startingUnitTypePatch,startingUnitEdit} from "../../runtime/startingUnitAuthoring.js";
import {renamePolityInWorld,reconcileMapPolityAuthoringOps} from "../../../server/polityRename.js";
import {patchRowStep} from "../../Editor/documentUndo.js";
import {startingMilitaryCountries,startingFrontsDraft,planStartingFrontSave,peaceTransition,planDeploymentSave,deploymentDraft,applyDeploymentPlacement,planDeploymentDraftSave} from "./designerStartingMilitary.js";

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
test("deployment patch preserves position, stable identity, untouched fields and other units",()=>{
 const edited={...unit,name:"Guard renamed",strength:67,note:"Training"};
 const result=planDeploymentSave(world,world.units,[edited,other]);
 assert.deepEqual(result.worldPatch,{units:[edited,other]});
 assert.equal(result.worldPatch.units[1],other);
 assert.deepEqual(world.units[0],unit);
 assert.ok(planDeploymentSave(world,world.units,[{...edited,lng:99},other]).error);
 assert.ok(planDeploymentSave(world,world.units,[{...edited,id:"new"},other]).error);
 assert.ok(planDeploymentSave({...world,units:[other]},world.units,[edited]).error);
 assert.ok(planDeploymentSave(world,world.units,[{...unit,strength:0},other]).error);
 assert.ok(planDeploymentSave(world,world.units,[{...unit,name:" "},other]).error);
 assert.deepEqual(planDeploymentSave(world,world.units,[other]).worldPatch,{units:[other]});
 assert.deepEqual(planDeploymentSave({},[],[]).worldPatch,{units:[]});
});
test("shared unit authoring enforces custom-type owner and base integrity",()=>{
 const countries=startingMilitaryCountries(world);
 assert.deepEqual(startingUnitTypePatch("own:guards",types,"A"),{type:"infantry",unitType:"guards"});
 assert.equal(startingUnitTypePatch("own:guards",types,"B"),null);
 assert.ok(startingUnitEdit(unit,{ownerCode:"B"},types,countries).error);
 assert.ok(startingUnitEdit(unit,{type:"naval"},types,countries).error);
 assert.ok(startingUnitEdit(unit,{ownerCode:"Missing"},types,countries).error);
 const patch=startingUnitTypePatch("naval",types,"A");
 const converted=startingUnitEdit(unit,patch,types,countries).unit;
 assert.equal(converted.type,"naval");assert.equal("unitType" in converted,false);
 assert.equal(startingUnitEdit(converted,{ownerCode:"B"},types,countries).unit.ownerCode,"B");
 assert.deepEqual(planDeploymentSave(world,world.units,[converted,other]).worldPatch.units[0],converted);
 for(const raw of ["",0,101,"not a number"])assert.equal(startingUnitStrength(raw),null);
 assert.equal(startingUnitStrength("75"),75);
});
test("one-shot map intent and relocation preserve the selected formation and undo",()=>{
 assert.deepEqual(deploymentMapIntent({mode:"place"},world.units),{mode:"place"});
 assert.deepEqual(deploymentMapIntent({mode:"locate",id:unit.id},world.units),{mode:"locate",id:unit.id});
 assert.deepEqual(deploymentMapIntent({mode:"move",id:unit.id},world.units),{mode:"move",id:unit.id});
 assert.equal(deploymentMapIntent({mode:"move",id:"missing"},world.units),null);
 assert.equal(startingUnitMovePatch(0,0),null);
 assert.equal(startingUnitMovePatch(.000001,0),null);
 let list=world.units;
 const setList=fn=>{list=fn(list);};
 const step=patchRowStep(list,setList,unit.id,startingUnitMovePatch(12.123456,49));
 assert.deepEqual(list[0],{...unit,lng:12.12346,lat:49});
 assert.equal(list[1],other);
 step.undo();assert.deepEqual(list,world.units);
 step.redo();assert.equal(list[0].lng,12.12346);
});

test("mini-map creation and relocation are explicit scoped draft operations",()=>{
 const initial=deploymentDraft(world.units);
 const fields={name:" New guards ",ownerCode:"A",type:"infantry",unitType:"guards",strength:76,composition:"Company",note:"Hold"};
 const made=applyDeploymentPlacement(initial,{mode:"place",id:"new-formation",fields,point:{lng:24.123456,lat:56}},world);
 assert.ok(made.draft,made.error);
 assert.equal(made.draft.rows.length,3);
 assert.deepEqual(initial.rows,world.units);
 const plan=planDeploymentDraftSave(world,world.units,made.draft);
 assert.deepEqual(plan.worldPatch.units.slice(0,2),world.units);
 assert.deepEqual(plan.worldPatch.units[2],{id:"new-formation",...fields,name:"New guards",lng:24.12346,lat:56,status:"idle",source:"scenario"});
 assert.ok(planDeploymentSave(world,world.units,made.draft.rows).error);
 assert.ok(planDeploymentSave(world,world.units,made.draft.rows,[null]).error);
 const moved=applyDeploymentPlacement(made.draft,{mode:"move",id:unit.id,point:{lng:25,lat:57}},world);
 assert.deepEqual(planDeploymentDraftSave(world,world.units,moved.draft).worldPatch.units[0],{...unit,lng:25,lat:57});
 assert.ok(planDeploymentDraftSave(world,world.units,{...moved.draft,rows:moved.draft.rows.map(u=>u.id===unit.id?{...u,lng:26}:u)}).error);
 assert.ok(planDeploymentDraftSave({...world,units:[other]},world.units,moved.draft).error);
 const reMove=applyDeploymentPlacement(moved.draft,{mode:"move",id:"new-formation",point:{lng:26,lat:58}},world);
 assert.equal(planDeploymentDraftSave(world,world.units,reMove.draft).worldPatch.units[2].lng,26);
 for(const point of [{lng:0,lat:0},{lng:181,lat:45},{lng:10,lat:91},{lng:NaN,lat:20}])assert.ok(applyDeploymentPlacement(initial,{mode:"place",id:"invalid",fields,point},world).error);
 assert.ok(applyDeploymentPlacement(initial,{mode:"place",id:"invalid",fields:{...fields,ownerCode:"B"},point:{lng:24,lat:56}},world).error);
 assert.ok(applyDeploymentPlacement(initial,{mode:"place",id:unit.id,fields,point:{lng:24,lat:56}},world).error);
 const prior={...world,units:[{...unit,regionId:"old-region"},other]};
 const relocated=applyDeploymentPlacement(deploymentDraft(prior.units),{mode:"move",id:unit.id,point:{lng:24,lat:56}},prior);
 assert.deepEqual(planDeploymentDraftSave(prior,prior.units,relocated.draft).worldPatch.units[0],{...unit,regionId:"",lng:24,lat:56});

});

test("an air unit of a deck-based type is put on one of its owner's ships in the deployment, as in the map editor's popup",()=>{
 const decked=normalizeUnitTypes([{id:"air-group",name:"Air group",base:"air",basing:"deck"},{id:"carrier",name:"Carrier",base:"naval",carries:{what:"aircraft",count:2}}]);
 const ship={id:"ship-1",name:"Lexington",ownerCode:"A",type:"naval",unitType:"carrier",strength:100,lng:10,lat:40,source:"scenario"};
 const wing={id:"wing-1",name:"Air group 1",ownerCode:"A",type:"air",unitType:"air-group",strength:100,lng:10,lat:41,source:"scenario"};
 const countries=[{code:"A"},{code:"B"}];
 const on=startingUnitEdit(wing,{deck:"ship-1"},decked,countries);
 assert.equal(on.unit.deck,"ship-1");
 assert.equal(Object.hasOwn(startingUnitEdit(on.unit,{deck:""},decked,countries).unit,"deck"),false,"taken off, it keeps no deck");
 const moved=startingUnitEdit(on.unit,{ownerCode:"B",deck:""},decked,countries);
 assert.ok(!moved.error&&!moved.unit.deck,"an owner changed leaves the deck behind");
 // Saved with the rest of the deployment.
 const at={ownerCodes:["A","B"],polityOverrides:{A:{name:"A"},B:{name:"B"}},unitTypes:decked,units:[ship,wing]};
 assert.equal(planDeploymentSave(at,at.units,[ship,on.unit]).worldPatch.units[1].deck,"ship-1");
 const page=readFileSync(new URL("./DesignerDeployment.jsx",import.meta.url),"utf8");
 assert.match(page,/const deck=String\(unit\.deck\|\|""\),onDeck=unit\.type==="air"&&custom\?\.basing==="deck";/);
 assert.match(page,/<select aria-label="Where the unit is based" value=\{deck\} disabled=\{blocked\} onChange=\{e=>update\(\{deck:e\.target\.value\}\)\}>/);
 assert.match(page,/<FormationInspector key=\{selectedId\} unit=\{chosen\} units=\{draft\}/);
});
