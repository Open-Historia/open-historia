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
