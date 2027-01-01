/*! Open Historia — formation editor checks. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { applyArmyChange, armyFields, armyTypes, reviewArmyChange, personnel,
  applyArmyRoster, armyRosterDraft, reviewArmyRoster } from "./armyCheat.js";
import { normalizeForces, withArmy, withFormation, withOrder } from "./state.js";
import { ARMIES_MOST, FORMATIONS_PER_OWNER_MOST } from "./constants.js";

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

const roster = (world, id = "") => armyRosterDraft(world.forces, "South", id);
const persisted = world => normalizeForces(JSON.parse(JSON.stringify(world.forces)));
const groups = () => {
  const world = fixture();
  for (const [owner, units] of [["South", ["f1"]], ["South", ["f2"]], ["North", ["f3"]]]) {
    const request = armyRosterDraft(world.forces, owner);
    world.forces = applyArmyRoster(world, game, { ...request, units, name: owner + " " + units[0],
      general: "Captain", reinforce: units[0] !== "f2" }).forces;
  }
  return world;
};

test("the army editor uses the real divisions and IDs, saves commanders, and sends new units to one army per country", () => {
  const world = groups();
  const [south, second, north] = world.forces.armies;
  const request = { ...roster(world, second.id), name: "  Coast  Guard  ", general: "Иван", reinforce: true };
  const cache = JSON.stringify(world);
  const preview = reviewArmyRoster(world, game, request);
  assert.equal(preview.previous.id, south.id);
  const saved = persisted(applyArmyRoster(world, game, request));
  assert.equal(JSON.stringify(world),cache);
  assert.deepEqual(saved.formations, world.forces.formations);
  assert.equal(saved.armies[0].reinforce, undefined);
  assert.deepEqual(saved.armies[1], { ...second, name: "Coast Guard", general: "Иван", reinforce: true });
  assert.deepEqual(saved.armies[2], north);
  for (const [owner, expected] of [["North", north.id], ["South", second.id]]) {
    const [, newUnit] = withFormation(saved, { owner, kind:"infantry", lng:11, lat:22 });
    assert.equal(newUnit.army, expected);
  }
  const cleared = applyArmyRoster({ forces:saved },game,{ ...armyRosterDraft(saved, "South", second.id), general:"", reinforce:false });
  assert.equal(cleared.forces.armies[1].general, "");
  assert.equal(cleared.forces.armies[1].reinforce, undefined);
});

test("a transfer that empties another army is confirmed, and detach or disband never erases troops or their orders", () => {
  const world = groups();
  const [first, second, north] = world.forces.armies;
  [world.forces] = withOrder(world.forces, { owner:"South", army:second.id, kind:"move", to:[10,11] }, { date:game.gameDate });
  const move = { ...roster(world,first.id), units:["f1","f2"] };
  const preview = reviewArmyRoster(world,game,move);
  assert.deepEqual(preview.closing,[second]);
  assert.equal(preview.joining,1);
  assert.throws(()=>applyArmyRoster(world,game,move),/changed/);
  const joined = applyArmyRoster(world,game,move,true);
  assert.deepEqual(joined.forces.armies,[first,north]);
  const detach = { ...roster(joined,first.id), units:["f1"] };
  assert.equal(reviewArmyRoster(joined,game,detach).leaving,1);
  const fewer = applyArmyRoster(joined,game,detach);
  assert.deepEqual(fewer.forces.formations.map(f=>f.army), [first.id,"",north.id]);
  const disband = { ...roster(joined,first.id), disband:true };
  assert.throws(()=>applyArmyRoster(joined,game,disband),/changed/);
  const end = applyArmyRoster(joined,game,disband,true);
  assert.deepEqual(persisted(end).armies, [north]);
  assert.deepEqual(end.forces.formations,world.forces.formations.map(f=>f.owner==="North" ? f : {...f,army:""}));
  for (const next of [joined,fewer,end]) {
    assert.deepEqual(next.forces.orders,world.forces.orders);
    assert.deepEqual(next.forces.returned,[]);
    assert.equal(next.treasury,55);
  }
});

test("a clock update can move or resupply divisions during the edit without being rolled back", () => {
  const world = fixture();
  const draft = { ...roster(world), name:"Reserve", units:["f1","f2"] };
  const [latest] = withOrder(world.forces, { owner:"South", kind:"hold", units:["f1"] }, { date:game.gameDate });
  const live = { ...world, forces:normalizeForces({ ...latest, formations:latest.formations.map(f=>({ ...f, stock:5, lng:50 })) }) };
  const created = persisted(applyArmyRoster(live,game,draft));
  assert.deepEqual(created.orders,live.forces.orders);
  assert.deepEqual(created.formations,live.forces.formations.map(f=>f.owner==="South" ? { ...f,army:created.armies[0].id } : f));
  const [moved] = withArmy(live.forces, { owner:"South", units:["f1"] });
  assert.throws(()=>applyArmyRoster({ ...live, forces:moved },game,draft,true),/changed/);
});

test("stale, invalid, foreign, shared and unresolved edits are rejected, including a stale disband", () => {
  const world = groups();
  const [first,, other] = world.forces.armies;
  const draft = roster(world,first.id);
  for (const change of [{}, { units:["f1","f3"] }, { units:["f1","f1"] }, { units:["lost"] },
    { units:[] }, { army:other.id }, { army:other.id,disband:true }, { owner:"North" }, { reinforce:1 },
    { name:"x".repeat(81) }, { general:{} }, { disband:1 }]) {
    assert.throws(()=>applyArmyRoster(world,game,{...draft,...change},true));
  }
  const edit = { ...draft, general:"General" };
  assert.throws(()=>applyArmyRoster(world,{...game,humanCountries:["South"]},edit),/single player/);
  assert.throws(()=>applyArmyRoster({ ...world,activeInteractive:{} },game,edit),/current turn/);
  const changed = applyArmyRoster(world,game,edit);
  assert.throws(()=>applyArmyRoster(changed,game,{ ...draft,disband:true },true),/changed/);
  assert.throws(()=>applyArmyRoster(world,game,{ ...roster(world), units:[] }),/at least one/);
});

test("creating a group at the army limit cannot erase another one", () => {
  const armies = Array.from({length:ARMIES_MOST},(_,i)=>({id:"a"+(i+1), owner:"South"}));
  const formations = armies.map((a,i)=>({...fixture().forces.formations[0],id:"f"+(i+1),army:a.id}));
  const world = { forces:normalizeForces({ armies, formations }) };
  assert.throws(()=>applyArmyRoster(world,game,{ ...roster(world),units:["f1"] },true),/limit/);
  assert.equal(world.forces.armies.length,ARMIES_MOST);
});

test("the roster can change condition without moving a division, detaching it or replacing its order", async () => {
  const world = fixture();
  [world.forces] = withArmy(world.forces, { owner:"South", units:["f1","f2"] });
  const army = world.forces.armies[0].id;
  [world.forces] = withOrder(world.forces, { owner:"South", army, kind:"move", to:[10,11] }, { date:game.gameDate });
  const draft = { ...roster(world, army), condition:{ strength:"91,25", stock:"60", fatigue:"0", works:"" } };
  world.forces.formations[0].stock = 0;
  world.forces.formations[0].dry = 4;
  world.forces.formations[1].works = 2.45;
  world.forces.formations[1].lng = 12;
  const state = JSON.stringify(world);
  assert.equal(reviewArmyRoster(world, game, draft).adjusted, 2);
  const updated = persisted(applyArmyRoster(world, game, draft));
  assert.equal(JSON.stringify(world), state);
  assert.deepEqual(updated.orders,world.forces.orders);
  assert.deepEqual(updated.formations,world.forces.formations.map(f=>f.owner==="North" ? f :
    { ...f, strength:91.25, stock:60, dry:0, tired:0 }));
  const { consume } = await import("./supply.js");
  const troop = { ...updated.formations[0], feed:1, moved:0 };
  consume({ era:3, troops:[troop] });
  assert.ok(troop.stock > 58 && troop.stock < 60, "carried extra supplies are used, not discarded at midnight");
});

test("a condition change applies to the final checked roster and validates the whole patch together", () => {
  const world = groups();
  const army = world.forces.armies[0].id;
  const draft = { ...roster(world, army), units:["f2"], condition:{ works:"3", stock:"0", fatigue:"82.5" } };
  const adjusted = persisted(applyArmyRoster(world,game,draft,true)).formations;
  assert.deepEqual(adjusted[0], { ...world.forces.formations[0], army:"" });
  assert.deepEqual(adjusted[1], { ...world.forces.formations[1], army, stock:0, works:3, tired:.825 });
  assert.deepEqual(adjusted[2],world.forces.formations[2]);
  for (const condition of [{stock:61},{strength:0},{works:"4"},{fatigue:100.1},{army:"a2"},{order:""},{stock:null},[]]) {
    assert.throws(()=>applyArmyRoster(world,game,{...draft,condition},true),/ranges/);
  }
  for (const condition of [{strength:85},{works:""},{},undefined]) {
    assert.throws(()=>applyArmyRoster(world,game,{...roster(world,army),condition}),/No changes/);
  }
});
