/*! Open Historia — formation editor checks. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { applyArmyChange, armyFields, armyTypes, reviewArmyChange, personnel } from "./armyCheat.js";
import { normalizeForces } from "./state.js";
import { FORMATIONS_PER_OWNER_MOST } from "./constants.js";

const game = { country:"North", gameDate:"2016-01-01" };
const fixture = () => ({
  forces:normalizeForces({ formations: ["South", "South", "North"].map((owner,index) =>
    ({id:"f"+(index+1), owner, lng:8, lat:9, kind:"infantry", strength:85, stock:10, tired:0.257, works:1.75})) }),
  treasury:55, units:[{id:"unrelated"}],
});
const request = (world, fields = {}, op = "edit") => {
  const before = normalizeForces(world.forces).formations[0];
  return { before, fields:{...armyFields(before), ...fields}, op, expectedCount:2 };
};

test("a compact row can be previewed, saved and read without touching ownership, budget or neighbors", () => {
  const world = JSON.parse(JSON.stringify(fixture()));
  const cache = JSON.stringify(world);
  const input = request(world, {name:"Тест", type:"armor", mode:"station", strength:"42,25", stock:"59.25",
    fatigue:"57,1", works:"0", owner:"North", army:"a45", order:"o5", id:"f98", lng:0});
  const preview = reviewArmyChange(world, game, input);
  assert.equal(preview.count,2);
  assert.equal(personnel(world,game,preview.after.strength),4225);
  const next = applyArmyChange(world,game,input);
  assert.equal(JSON.stringify(world),cache);
  assert.deepEqual(next.forces.formations[0],{...input.before,name:"Тест",kind:"armor",mode:"station",strength:42.25,stock:59.25,tired:0.571,works:0});
  assert.deepEqual(next.forces.formations[0],preview.after);
  assert.deepEqual(next.forces.formations.slice(1),normalizeForces(world.forces).formations.slice(1));
  assert.deepEqual({ ...next, forces:null },{ ...world, forces:null });
  assert.deepEqual(normalizeForces(JSON.parse(JSON.stringify(next.forces))).formations,next.forces.formations);
});

test("reject malformed fields, no-ops, shared sessions and unresolved scenes", () => {
  const world = fixture();
  for (const [field, values] of Object.entries({
    name:[true,"x".repeat(81)], strength:[0,"",null,"-1","1e4","0.001",101,Infinity,NaN],
    stock:[61,-5], fatigue:[100.1, "0.01"], works:[-0.1,3.01], type:["air","type:unknown"], mode:["invalid"],
  })) for (const value of values) assert.throws(()=>applyArmyChange(world,game,request(world,{[field]:value})));
  assert.throws(()=>applyArmyChange(world,game,request(world)),/No changes/);
  const edit = request(world,{name:"Test"});
  assert.throws(()=>applyArmyChange(world,{...game,humanCountries:["A","B"]},edit),/single player/);
  assert.throws(()=>applyArmyChange({...world,activeInteractive:{}},game,edit),/current turn/);
});

test("an older preview cannot overwrite a freshly renamed, relocated, transferred or removed division", () => {
  const world = fixture();
  const edit = request(world,{strength:37});
  for (const change of [{name:"Updated"},{owner:"North"},{lng:20},{id:"gone"},{stock:9}]) {
    const current = structuredClone(world);
    Object.assign(current.forces.formations[0],change);
    assert.throws(()=>applyArmyChange(current,game,edit),/changed/);
  }
  const current = structuredClone(world);
  current.forces.formations[2].name = "New";
  assert.equal(applyArmyChange(current,game,edit).forces.formations[2].name,"New");
});

test("copy and deletion require confirmation and the reviewed count, with neither a refund nor a call-up", () => {
  const world = fixture();
  const copy = request(world, { name:"Extra" }, "copy");
  const remove = request(world, {}, "remove");
  for (const action of [copy,remove]) assert.throws(()=>applyArmyChange(world,game,action),/changed/);
  const added = applyArmyChange(world,game,copy,true);
  assert.equal(added.forces.formations.length,4);
  assert.deepEqual(added.forces.formations.at(-1),{...copy.before,name:"Extra",id:"f4"});
  assert.deepEqual(added.forces.callups,[]);
  assert.equal(added.treasury,55);
  for (const action of [copy,remove]) assert.throws(()=>applyArmyChange(added,game,action,true),/changed/);
  const less = applyArmyChange(world,game,remove,true);
  assert.deepEqual(less.forces.formations,world.forces.formations.slice(1));
  assert.throws(()=>reviewArmyChange(less,game,request(less,{},"remove")),/at least one/);
  assert.deepEqual(less.forces.returned,[]);
  const full = { forces:{ formations:Array.from({length:FORMATIONS_PER_OWNER_MOST},(_,i)=>({...copy.before,id:"f"+(i+1)})) } };
  assert.throws(()=>reviewArmyChange(full,game,copy),/limit/);
});

test("formation links and pending operations survive numeric edits, and prevent copy and removal", () => {
  const world = structuredClone(fixture());
  world.forces.formations[0].army="a1";
  world.forces.armies=[{id:"a1",owner:"South"}];
  for (const op of ["copy","remove"]) assert.throws(()=>reviewArmyChange(world,game,request(world,{},op)),/unassigned/);
  const linked = structuredClone(fixture());
  linked.forces.parts = [{owner:"South",units:["f2"],order:{kind:"hold"},when:{kind:"drawn",units:["f1"]}}];
  assert.throws(()=>reviewArmyChange(linked,game,request(linked,{},"remove")),/unassigned/);
  const fresh = structuredClone(fixture());
  fresh.forces.drops=[{owner:"South",units:["f1"],region:"x",at:[8,9]}];
  for (const op of ["copy","remove"]) assert.throws(()=>reviewArmyChange(fresh,game,request(fresh,{},op)),/unassigned/);
  assert.throws(()=>reviewArmyChange(fresh,game,request(fresh,{type:"armor"})),/busy/);
  const next = applyArmyChange(fresh,game,request(fresh,{strength:75}));
  assert.deepEqual(next.forces.drops,fresh.forces.drops);
});

test("only permitted scenario land types can be selected", () => {
  const world = {...fixture(), allowedUnitTypes:["infantry"],unitTypes:[
    {id:"test",name:"Test",base:"infantry",owners:["South"]},
    {id:"hidden",name:"Hidden",base:"infantry",owners:["North"]},
  ]};
  assert.deepEqual(armyTypes(world,game,"South").map(row=>row.id),["infantry","type:test"]);
  const changed = applyArmyChange(world,game,request(world,{type:"type:test"}));
  assert.equal(changed.forces.formations[0].unitType,"test");
  assert.throws(()=>applyArmyChange(world,game,request(world,{type:"armor"})),/unavailable/);
});
