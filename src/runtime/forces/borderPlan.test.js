/*! Open Historia — War Room border orders. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { borderSections, confirmBorder, planBorder } from "../../Game/GameUI/borderPlanOps.js";
import { worldOf, war } from "./testKit.js";
import { applyForcesOp } from "./ops.js";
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
