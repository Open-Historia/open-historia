/*! Open Historia — War Room border orders. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { borderSections, confirmBorder, planBorder } from "../../Game/GameUI/borderPlanOps.js";
import { worldOf, war } from "./testKit.js";
import { applyForcesOp } from "./ops.js";
import { borderRelations } from "./activeFighting.js";
import { incursionsOf } from "./parties.js";
import { readGround } from "./report.js";
import { formationRow } from "./state.js";

const player = "Aland";
const legend = { A: player, B: "Borduria", N: "Neutralia" };
const game = { country: player, gameDate: "2016-01-01", round: 1 };
const start = ({ layout = ["AABB", "AABB"], fighting = false } = {}) => {
  const kit = worldOf({ layout, legend, wars: fighting ? [war(player, legend.B)] : [] });
  const read = () => {
    const ground = readGround(kit.input());
    const world = { forces: kit.forces, wars: kit.wars };
    const sections = borderSections({ ground, player, world });
    const section = sections.find(row => row.country === legend.B);
    return { world, player, ground, sections, section, game };
  };
  return { kit, read };
};
const east = kit => [kit.place(0, 1), kit.place(0, 2)];

test("real shared land, not sea, and only the nearest free marching formation", () => {
  const { kit, read } = start({ layout: ["A~AAB~N"] });
  kit.stand(player, 0, 0);
  kit.stand(player, 0, 2);
  kit.stand(player, 0, 3, { kind: "garrison" });
  const unit = kit.stand(player, 0, 3);
  const busy = kit.stand(player, 0, 3);
  const theirs = kit.stand(legend.B, 0, 4);
  kit.order({ owner: player, kind: "dig", units: [busy.id] });
  const args = read();
  assert.deepEqual(args.sections.map(row => row.country), [legend.B]);
  assert.equal(args.section.enemy, false);
  assert.equal(planBorder({ ...args, picked: [theirs.id] }).reason, "selected");
  const plan = planBorder({ ...args, count: 1 });
  assert.equal(plan.available, 2);
  assert.deepEqual(plan.units, [unit.id]);
  assert.equal(kit.atlas.regionAt(...plan.slots[unit.id]), kit.region(0, 3));
  assert.equal(planBorder({ ...args, arrow: east(kit) }).reason, "neutral");
  const { order } = confirmBorder(plan, args.world, game);
  assert.equal(order.kind, "hold");
  assert.equal(order.shape, "border");
  assert.equal(order.by, "player");
  assert.equal(order.shapeAt, legend.B);
  assert.throws(() => confirmBorder(plan, args.world, game), /stale/);
});

test("hold along the home side, continue along individual arrows, cross only on real game days", () => {
  const { kit, read } = start({ fighting: true });
  const a = kit.stand(player, 0, 0);
  const b = kit.stand(player, 1, 0);
  const args = read();
  const old = JSON.stringify(kit.forces);
  const hold = planBorder(args);
  assert.equal(JSON.stringify(kit.forces), old);
  assert.equal(new Set(Object.values(hold.slots).map(point => kit.atlas.regionAt(...point))).size, 2);
  const first = confirmBorder(hold, args.world, game);
  kit.forces = first.forces;
  assert.equal(planBorder(read()).reason, "empty");
  const advance = planBorder({ ...read(), picked: [a.id, b.id], arrow: east(kit) });
  const next = confirmBorder(advance, read().world, game);
  assert.equal(next.forces.orders.find(item => item.id === first.order.id).state, "stopped");
  assert.equal(next.order.kind, "move");
  assert.equal(next.order.trespass, false);
  for (const unit of [a, b]) {
    const path = next.order.arrows[unit.id];
    assert.deepEqual(path[0], [unit.lng, unit.lat]);
    assert.deepEqual(path[1], advance.stations[unit.id]);
    assert.deepEqual(path.at(-1), advance.slots[unit.id]);
    assert.equal(next.forces.formations.find(row => row.id === unit.id).lng, unit.lng);
  }
  kit.forces = JSON.parse(JSON.stringify({ ...next.forces, formations: next.forces.formations.map(formationRow) }));
  const advanced = kit.run(8);
  assert.equal(advanced.order(next.order.id).state, "done");
  for (const id of [a.id, b.id]) {
    assert.ok(advanced.at(id).lng > 21);
    assert.equal(advanced.at(id).mode, "defend");
  }
  assert.deepEqual(advanced.incursions, []);
});

test("stopping an advance releases only that order and does not leave troops conquering", () => {
  const { kit, read } = start({ fighting: true });
  const unit = kit.stand(player, 0, 0);
  const other = kit.stand(player, 1, 0);
  const otherOrder = kit.order({ owner: player, kind: "dig", units: [other.id] });
  const args = read();
  const { order, forces } = confirmBorder(planBorder({ ...args, arrow: east(kit) }), args.world, game);
  const cancel = applyForcesOp(forces, { op: "cancel", order: order.id }, { player });
  const at = id => cancel.forces.formations.find(row => row.id === id);
  assert.equal(at(unit.id).order, "");
  assert.equal(at(unit.id).mode, "defend");
  assert.equal(at(other.id).order, otherOrder.id);
});

test("peace before the next morning stands an advance down without a new incursion", () => {
  const { kit, read } = start({ fighting: true });
  const unit = kit.stand(player, 0, 0);
  const args = read();
  const { order, forces } = confirmBorder(planBorder({ ...args, arrow: east(kit) }), args.world, game);
  kit.forces = forces;
  kit.wars = [];
  const landed = kit.run(2);
  assert.deepEqual(landed.incursions, []);
  assert.equal(landed.order(order.id).state, "stopped");
  assert.equal(landed.at(unit.id).mode, "defend");
});

test("an advance stops when a neutral takes over the planned route between turns", () => {
  const { kit, read } = start({ fighting: true });
  const unit = kit.stand(player, 0, 0);
  const args = read();
  const { order, forces } = confirmBorder(planBorder({ ...args, arrow: east(kit) }), args.world, game);
  kit.forces = forces;
  const before = kit.input();
  const station = order.arrows[unit.id][1];
  const changed = kit.atlas.regions[kit.atlas.regionAt(...station)].id;
  const landed = kit.run(2, { controllerOf: id => id === changed ? legend.N : before.controllerOf(id) });
  assert.equal(landed.order(order.id).state, "stopped");
  assert.equal(landed.at(unit.id).mode, "defend");
  assert.deepEqual(landed.incursions, []);
});

test("a stale date, player, earlier order, changed border or shared session rejects the whole plan", () => {
  const { kit, read } = start({ fighting: true });
  const unit = kit.stand(player, 0, 0);
  const args = read();
  const plan = () => planBorder({ ...args, picked: [unit.id], arrow: east(kit) });
  for (const patch of [{ round: 2 }, { gameDate: "2016-01-02" }, { country: legend.B }, { humanCountries: [player] }]) {
    assert.throws(() => confirmBorder(plan(), args.world, { ...game, ...patch }), /stale/);
  }
  for (const patch of [{ wars: [] }, { regionOwnershipOverrides: { north: legend.N } }]) {
    assert.throws(() => confirmBorder(plan(), { ...args.world, ...patch }, game), /stale/);
  }
  kit.order({ owner: player, units: [unit.id], kind: "dig" });
  assert.throws(() => confirmBorder(plan(), read().world, game), /stale/);
});

test("a short gesture or a wrong-way arrow does not fall back to a silent hold", () => {
  const { kit, read } = start({ fighting: true });
  kit.stand(player, 0, 0);
  const args = read();
  assert.equal(planBorder({ ...args, arrow: [kit.place(0, 1)] }).reason, "arrow");
  assert.equal(planBorder({ ...args, arrow: east(kit).reverse() }).reason, "route");
  assert.equal(kit.forces.orders.length, 0);
});

test("ongoing fighting unlocks the correct front without a declaration, including replacement of the original order", () => {
  const { kit, read } = start({ layout: ["NAABB", "NAABB"] });
  const a = kit.stand(player, 0, 1);
  kit.order({ owner: player, by: "general", kind: "take", units: [a.id], regions: [kit.id(0, 3)] });
  const args = read();
  assert.equal(args.section.enemy, true);
  assert.equal(args.sections.find(section => section.country === legend.N).enemy, false);
  const plan = planBorder({ ...args, picked: [a.id], arrow: [kit.place(0, 2), kit.place(0, 3)] });
  assert.equal(plan.ok, true);
  const issued = confirmBorder(plan, args.world, game);
  assert.deepEqual(issued.order.against, [legend.B]);
  assert.deepEqual(kit.wars, []);
  kit.forces = JSON.parse(JSON.stringify(issued.forces));
  assert.equal(read().section.enemy, true);
  const result = kit.run(1);
  assert.notEqual(result.order(issued.order.id).state, "stopped");
  assert.ok(result.incursions.some(entry => entry.by === player && entry.on === legend.B));
  assert.deepEqual(kit.wars, []);
});

test("a counterattack answers a live incursion and cannot sustain itself when the attacker withdraws", () => {
  const { kit, read } = start();
  const a = kit.stand(player, 0, 0);
  const b = kit.stand(legend.B, 1, 3);
  const attack = kit.order({ owner: legend.B, by: "player", kind: "take", units: [b.id], regions: [kit.id(1, 0)] });
  const args = read();
  assert.equal(args.section.enemy, true);
  const objective = [kit.place(0, 2), kit.place(1, 2)];
  const plan = planBorder({ ...args, picked: [a.id], objective });
  assert.equal(plan.ok, true);
  const issued = confirmBorder(plan, args.world, game);
  assert.equal(issued.order.against, undefined);
  kit.forces = issued.forces;
  const responded = kit.run(1);
  assert.notEqual(responded.order(issued.order.id).state, "stopped");
  assert.ok(responded.incursions.some(entry => entry.by === legend.B && entry.on === player));
  assert.ok(!responded.incursions.some(entry => entry.by === player));
  const end = applyForcesOp(responded.forces, { op: "cancel", order: attack.id }, { player: legend.B });
  // Cancelling leaves the invader on foreign ground, still in conquer mode.
  kit.forces = end.forces;
  assert.equal(read().section.enemy, true);
  kit.forces = applyForcesOp(end.forces, { op: "mode", units: [b.id], mode: "defend" }, { player: legend.B }).forces;
  assert.equal(read().section.enemy, false);
  const stopped = kit.run(1);
  assert.equal(stopped.order(issued.order.id).state, "stopped");
  assert.equal(stopped.at(a.id).mode, "defend");
  assert.deepEqual(stopped.incursions, []);
});

test("history, staff pursuit, allied transit and expired orders cannot start fighting", () => {
  const { kit, read } = start();
  const a = kit.stand(player, 0, 0);
  const b = kit.stand(legend.B, 0, 3);
  const order = kit.order({ owner: legend.B, by: "staff", kind: "attack", target: player, units: [b.id] });
  const args = read();
  const world = { ...args.world, incursions: [{ by: legend.B, on: player, how: "troops", date: game.gameDate }] };
  assert.equal(borderSections({ ...args, world })[0].enemy, false);
  assert.equal(planBorder({ ...args, world, picked: [a.id], arrow: east(kit) }).reason, "neutral");
  kit.forces = applyForcesOp(kit.forces, { op: "cancel", order: order.id }, { player: legend.B }).forces;
  assert.equal(read().section.enemy, false);
  kit.stand(legend.B, 1, 0, { mode: "conquer" });
  const crossed = read();
  assert.equal(crossed.section.enemy, true);
  const ground = { ...crossed.ground, access: (visitor, host) => visitor === legend.B && host === player };
  assert.equal(borderSections({ ...crossed, ground })[0].enemy, false);
});

test("a settlement blocks old incursions and a changed threat invalidates a preview", () => {
  const { kit, read } = start();
  const a = kit.stand(player, 0, 0);
  const b = kit.stand(legend.B, 1, 3);
  const attack = kit.order({ owner: legend.B, by: "player", kind: "take", units: [b.id], regions: [kit.id(1, 0)] });
  const args = read();
  const plan = planBorder({ ...args, picked: [a.id], arrow: east(kit) });
  assert.equal(plan.ok, true);
  for (const patch of [
    { wars: [war(player, legend.B, { status: "ceasefire" })] },
    { wars: [war(player, legend.B, { status: "ended" })] },
    { peaceTreaties: [{ sides: [[player], [legend.B]], date: game.gameDate }] },
  ]) {
    const world = { ...args.world, ...patch };
    assert.equal(borderSections({ ...args, world })[0].enemy, false);
    assert.equal(planBorder({ ...args, world, picked: [a.id], arrow: east(kit) }).reason, "neutral");
  }
  kit.forces = applyForcesOp(kit.forces, { op: "cancel", order: attack.id }, { player: legend.B }).forces;
  assert.throws(() => confirmBorder(plan, read().world, game), /stale/);
});

test("only a confirmed opponent stops prompting for a new incursion, in either direction", () => {
  const { kit, read } = start({ layout: ["NAABB"] });
  const a = kit.stand(player, 0, 1);
  const b = kit.stand(legend.B, 0, 4);
  const { world, ground } = read();
  const proposed = { kind: "take", regions: [kit.id(0, 3)] };
  const neutral = { kind: "take", regions: [kit.id(0, 0)] };
  const warnings = (state, order) => {
    const relations = borderRelations(state, ground);
    return incursionsOf(order, { ...ground, owner: player, relations, modes: ["conquer"] }).map(row => row.name);
  };
  assert.deepEqual(warnings(world, proposed), [legend.B]);
  assert.deepEqual(warnings({ ...world, wars: [war(legend.B, player)] }, proposed), []);
  const incoming = kit.order({ owner: legend.B, by: "player", kind: "attack", target: player, units: [b.id] });
  assert.deepEqual(warnings(read().world, proposed), []);
  assert.deepEqual(warnings(read().world, neutral), [legend.N]);
  kit.forces = applyForcesOp(kit.forces, { op: "cancel", order: incoming.id }, { player: legend.B }).forces;
  assert.deepEqual(warnings(read().world, proposed), [legend.B]);
  kit.order({ owner: player, by: "player", units: [a.id], ...proposed });
  assert.deepEqual(warnings(read().world, proposed), []);
  assert.deepEqual(warnings(read().world, neutral), [legend.N]);
  assert.deepEqual(kit.wars, []);
});

test("a new border after peace brings the selected divisions home, including one deep on the far side", () => {
  const { kit, read } = start({ layout: ["AABBBB", "AABBBB"] });
  const a = kit.stand(player, 0, 0);
  const b = kit.stand(player, 1, 5, { mode: "defend" });
  kit.wars = [{ ...war(player, legend.B), status: "ended", endedDate: game.gameDate }];
  const args = read();
  const hold = planBorder({ ...args, picked: [a.id, b.id] });
  assert.equal(hold.ok, true);
  assert.deepEqual(new Set(hold.units), new Set([a.id, b.id]));
  const result = confirmBorder(hold, args.world, game);
  assert.equal(result.order.kind, "hold");
  assert.equal(result.order.trespass, false);
  assert.equal(result.forces.formations.find(u => u.id === b.id).lng, b.lng);
  kit.forces = result.forces;
  const landed = kit.run(10);
  assert.equal(landed.at(b.id).mode, "defend");
  assert.ok(landed.at(b.id).lng < 21, "the division came back across the border");
  assert.equal(landed.order(result.order.id).state, "standing");
  assert.deepEqual(landed.incursions, []);
  assert.deepEqual(landed.incidents, []);
});

test("a returning division cannot use a neutral shortcut, a sea crossing or an isolated enclave", () => {
  for (const gap of ["N", "~"]) {
    const { kit, read } = start({ layout: ["AAB" + gap + "BB"] });
    const abroad = kit.stand(player, 0, 5, { mode: "defend" });
    assert.equal(planBorder({ ...read(), picked: [abroad.id] }).ok, false);
  }
  const { kit, read } = start({ layout: ["AABNBB", "AABBBB"] });
  const abroad = kit.stand(player, 0, 5, { mode: "defend" });
  const args = read();
  const plan = planBorder({ ...args, picked: [abroad.id] });
  kit.forces = confirmBorder(plan, args.world, game).forces;
  const run = kit.begin();
  const troop = run.troops.find(t => t.id === abroad.id);
  for (let i = 0; i < 14; i++) {
    run.step();
    assert.notEqual(troop.region, kit.region(0, 3));
    assert.ok(!troop.route?.regions.includes(kit.region(0, 3)));
  }
  assert.ok(troop.lng < 21);
  assert.deepEqual(run.incidents, []);
  assert.equal(run.incursionLog.size, 0);
});

test("an offensive line ahead of a division already across the border does not send it back to the old front", () => {
  const { kit, read } = start({ layout: ["AABBB", "AABBB"], fighting: true });
  const unit = kit.stand(player, 0, 3, { mode: "conquer" });
  const args = read();
  const objective = [kit.place(0, 4), kit.place(1, 4)];
  const plan = planBorder({ ...args, picked: [unit.id], objective });
  assert.ok(plan.ok);
  const { order } = confirmBorder(plan, args.world, game);
  assert.equal(order.kind, "move");
  assert.ok(order.arrows[unit.id].every(point => point[0] >= unit.lng));
});

test("country click orders the selected land force through successive regions and survives a save", () => {
  const { kit, read } = start({ layout: ["AABBBB~B", "AABBBBNB"], fighting: true });
  const units = Array.from({ length: 10 }, (_, n) => kit.stand(player, n % 2, 1, { north: n / 30 - .15 }));
  const idle = kit.stand(player, 0, 0);
  const old = kit.stand(player, 0, 1, { kind: "garrison" });
  const args = read();
  const picked = [...units.map(f => f.id), old.id];
  const plan = planBorder({ ...args, picked, countrywide: true });
  assert.equal(plan.ok, true, plan.reason);
  assert.equal(plan.regions.length, 8);
  assert.equal(plan.units.length, 10);
  assert.equal(Object.keys(plan.arrows).length, 10);
  const { order, forces } = confirmBorder(plan, args.world, game);
  assert.equal(order.kind, "take");
  assert.equal(order.target, legend.B);
  assert.equal(order.units.includes(idle.id), false);
  assert.equal(order.units.includes(old.id), false);
  kit.forces = forces;
  const first = kit.run(1);
  assert.equal(first.order(order.id).state, "under-way");
  assert.equal(first.at(idle.id).order, "");
  assert.equal(first.at(units[0].id).mode, "conquer");
  assert.ok(Object.keys(first.order(order.id).arrows).length > 0);
  kit.forces = JSON.parse(JSON.stringify(first.forces));
  const result = kit.run(75);
  assert.equal(result.order(order.id).state, "done", result.order(order.id).reason);
  for (let row = 0; row < 2; row++) {
    for (let col = 2; col < 6; col++) assert.equal(result.holder(row, col), player);
    assert.equal(result.holder(row, 7), legend.B);
  }
  assert.equal(result.holder(1, 6), legend.N);
  for (const unit of units) assert.equal(result.at(unit.id).mode, "defend");
});

test("a partner's strip of land allows passage during a shared war, without becoming a target", () => {
  const { kit, read } = start({ layout: ["AABNBB"] });
  kit.wars = [war([player, legend.N], legend.B)];
  const picked = [kit.stand(player, 0, 1).id, kit.stand(player, 0, 0).id];
  const args = read();
  const plan = planBorder({ ...args, picked, countrywide: true });
  assert.equal(plan.ok, true, plan.reason);
  assert.deepEqual(new Set(plan.regions), new Set([2,4,5].map(i => kit.id(0, i))));
  const { order, forces } = confirmBorder(plan, args.world, game);
  kit.forces = forces;
  const result = kit.run(80);
  assert.equal(result.holder(0, 3), legend.N);
  assert.equal(result.holder(0, 5), player);
  assert.equal(result.order(order.id).state, "done");
  kit.wars = [war(player, legend.B)];
  const stopped = kit.run(80);
  assert.equal(stopped.holder(0, 3), legend.N);
  assert.equal(stopped.holder(0, 5), legend.B, "a former ally cannot be used for transit");
});

test("a country order needs an explicit selection and existing hostilities, and ends at peace", () => {
  const { kit, read } = start();
  const unit = kit.stand(player, 1, 1);
  const picked = [unit.id];
  assert.equal(planBorder({ ...read(), picked, countrywide: true }).reason, "neutral");
  kit.wars = [war(player, legend.B)];
  const args = read();
  assert.equal(planBorder({ ...args, countrywide: true }).reason, "selected");
  const plan = planBorder({ ...args, picked, countrywide: true });
  const { order, forces } = confirmBorder(plan, args.world, game);
  kit.forces = forces;
  kit.wars = [];
  const peace = kit.run(1);
  assert.equal(peace.order(order.id).state, "stopped");
  assert.equal(peace.at(unit.id).order, "");
  assert.equal(peace.at(unit.id).mode, "defend");
  assert.equal(peace.holder(1, 2), legend.B);
});

test("country defence follows shifting ground without changing the saved order or a drawn fallback line", () => {
  const { kit,read } = start({ layout:["AABBB","AABBB"], fighting:true });
  const a = kit.stand(player,0,1);
  const b = kit.stand(player,1,1);
  const manual = kit.stand(player,0,0);
  const args = read();
  const issued = confirmBorder(planBorder({ ...args,picked:[a.id,b.id] }),args.world,game);
  kit.forces = issued.forces;
  const fixed = kit.order({ owner:player, by:"player", shape:"line", kind:"hold", shapeAt:legend.B,
    units:[manual.id], slots:{[manual.id]:kit.place(0,0)},path:[kit.place(0,0),kit.place(1,0)] });
  const prior = kit.input();
  const taken = [kit.id(0,2),kit.id(1,2)];
  const line = kit.run(1,{controllerOf:id=>taken.includes(id) ? player : prior.controllerOf(id)});
  const defence = line.order(issued.order.id);
  for (const id of [a.id,b.id]) {
    assert.ok([kit.region(0,2),kit.region(1,2)].includes(kit.atlas.regionAt(...defence.slots[id])));
    assert.equal(line.at(id).order,issued.order.id);
    assert.equal(line.at(id).mode,"defend");
  }
  assert.deepEqual(line.order(fixed.id).slots,fixed.slots);
  assert.deepEqual(line.incursions,[]);
  assert.equal(defence.kind,"hold");
});

test("a country front stays on its island and never borrows a neutral shore", () => {
  const { kit,read } = start({ layout:["AABBN~AABB"], fighting:true });
  const a = kit.stand(player,0,1);
  const b = kit.stand(player,0,7);
  const args = read();
  const {order,forces} = confirmBorder(planBorder({...args,picked:[a.id,b.id]}),args.world,game);
  kit.forces = forces;
  const prior = kit.input();
  const result = kit.run(2,{controllerOf:id=>id===kit.id(0,2) ? player : prior.controllerOf(id)});
  assert.equal(kit.atlas.regionAt(...result.order(order.id).slots[a.id]),kit.region(0,2));
  assert.equal(kit.atlas.regionAt(...result.order(order.id).slots[b.id]),kit.region(0,7));
  assert.deepEqual(result.incursions,[]);
});

test("returning a province under a peace moves existing country stations back to home ground", () => {
  const { kit,read } = start({ layout:["AAABB"], fighting:true });
  const a = kit.stand(player,0,2);
  const args = read();
  const issued = confirmBorder(planBorder({ ...args,picked:[a.id] }),args.world,game);
  kit.forces = issued.forces;
  kit.wars = [{ ...war(player,legend.B), status:"ended", endedDate:game.gameDate }];
  const prior = kit.input();
  const handBack = id=>id===kit.id(0,2) ? legend.B : prior.controllerOf(id);
  const result = kit.run(10,{ controllerOf:handBack, sovereignOf:handBack });
  const current = result.at(a.id);
  assert.equal(kit.atlas.regionAt(...result.order(issued.order.id).slots[a.id]),kit.region(0,1));
  assert.equal(kit.atlas.regionAt(current.lng,current.lat),kit.region(0,1));
  assert.equal(current.mode,"defend");
  assert.deepEqual(result.incursions,[]);
});
