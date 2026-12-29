/*! Open Historia — offensive lines. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { borderSections, confirmBorder, drawFront, planBorder } from "../../Game/GameUI/borderPlanOps.js";
import { draftBorder } from "./borderPlan.js";
import { readGround } from "./report.js";
import { war, worldOf } from "./testKit.js";

const player = "Aland", rival = "Borduria", other = "Cisland";
const legend = { A: player, B: rival, C: other };
const game = { country: player, gameDate: "2016-01-01" };
const setup = (layout = Array(5).fill("AAABBB"), wars = [war(player, rival)]) => {
  const kit = worldOf({ layout, wars, legend });
  const units = layout.map((_, row) => kit.stand(player, row, 0));
  const p = kit.place;
  const args = { ground: readGround(kit.input()), world: { forces: kit.forces, wars }, game, player };
  const section = drawFront({ ...args, points: [p(0, 2), p(layout.length - 1, 2)] });
  const objective = [p(0, 5), p(layout.length - 1, 5)];
  return { kit, units, p, args, section, objective };
};

test("a line drawn entirely in enemy territory distributes destinations from either kind of front, in either direction", () => {
  const { kit, units, args, section, objective } = setup();
  const before = structuredClone(kit.forces);
  for (const front of [section, borderSections(args)[0]]) {
    const plan = planBorder({ ...args, section: front, objective });
    assert.ok(plan.ok);
    assert.equal(plan.section.country, rival);
    assert.deepEqual(plan.objective, objective);
    assert.equal(Object.keys(plan.arrows).length, units.length);
    const reverse = planBorder({ ...args, section: front, objective: [...objective].reverse(), picked: [...plan.units].reverse() });
    assert.deepEqual(reverse.arrows, plan.arrows);
    const byLatitude = [...plan.units].sort((a, b) => plan.stations[a][1] - plan.stations[b][1]);
    let latitude = -90;
    for (const id of byLatitude) {
      const [x, y] = plan.slots[id];
      assert.equal(x, objective[0][0]);
      assert.ok(y > latitude);
      latitude = y;
    }
    assert.deepEqual(kit.forces, before);
    const { order, forces } = confirmBorder(plan, args.world, game);
    assert.equal(order.kind, "move");
    assert.equal(order.shapeAt, rival);
    for (const { id, lng, lat } of units) {
      assert.deepEqual(order.arrows[id], [[lng, lat], plan.stations[id], plan.slots[id]]);
      const unit = forces.formations.find(row => row.id === id);
      assert.equal(unit.mode, "conquer");
      assert.deepEqual([unit.lng, unit.lat], [lng, lat]);
    }
  }
});

test("after confirmation the saved order advances over game days, then defends separate positions", () => {
  const { kit, units, args, section, objective } = setup();
  const plan = planBorder({ ...args, section, objective });
  const { order, forces } = confirmBorder(plan, args.world, game);
  kit.forces = JSON.parse(JSON.stringify(forces));
  const moving = kit.run(1);
  assert.equal(moving.order(order.id).state, "under-way");
  const arrived = kit.run(10);
  assert.equal(arrived.order(order.id).state, "done");
  assert.deepEqual(arrived.incursions, []);
  for (const { id, lng } of units) {
    assert.ok(moving.at(id).lng > lng && moving.at(id).lng < plan.slots[id][0]);
    const unit = arrived.at(id);
    assert.equal(unit.mode, "defend");
    assert.equal(kit.atlas.regionAt(unit.lng, unit.lat), kit.atlas.regionAt(...plan.slots[id]));
  }
});

test("the bend in an objective sets the middle division's destination, regardless of pointer speed", () => {
  const { p, args, section, units } = setup();
  const objective = [p(0, 4), p(2, 5), p(4, 4)];
  const plan = planBorder({ ...args, section, objective });
  const extra = planBorder({ ...args, section, objective: [objective[0], ...Array(25).fill(objective[1]), objective[2]] });
  assert.ok(plan.ok);
  assert.deepEqual(extra.arrows, plan.arrows);
  assert.ok(plan.slots[units[2].id][0] > plan.slots[units[0].id][0]);
  assert.ok(plan.slots[units[2].id][0] > plan.slots[units[4].id][0]);
});

test("a click, an arrow mixed with an objective, a friendly start and a second enemy cannot set an objective", () => {
  const { p, args, section, objective } = setup(Array(5).fill("AAABBBCC"), [war(player, [rival, other])]);
  for (const points of [null, [p(0, 4)], [p(0, 4), p(0, 4)], [p(0, 2), p(4, 4)], [p(0, 4), p(4, 6)]]) {
    assert.equal(planBorder({ ...args, section, objective: points }).ok, false);
  }
  const arrow = [p(0, 2), p(0, 4)];
  for (const input of [{ arrow }, { advances: [arrow] }]) {
    assert.equal(planBorder({ ...args, section, objective, ...input }).ok, false);
  }
  const front = borderSections(args).find(row => row.country === rival);
  assert.equal(planBorder({ ...args, section: front, objective: [p(0, 6), p(4, 6)] }).ok, false);
});

test("the objective and its approaches cannot cross water or neutral ground between pointer events", () => {
  for (const gap of ["~", "C"]) {
    for (const layout of [Array(5).fill("AAAB" + gap + "B"), ["AAABBB", "AAABB" + gap, "AAABBB"]]) {
      const { args, section, objective } = setup(layout);
      assert.equal(planBorder({ ...args, section, objective }).reason, "route");
    }
    const { args, section, objective, units } = setup(["AAABBB", "AAAB" + gap + "B", "AAABBB"]);
    const plan = planBorder({ ...args, section, objective });
    assert.ok(plan.ok);
    assert.equal(Object.keys(plan.arrows).length, 2);
    assert.deepEqual(plan.slots[units[1].id], plan.stations[units[1].id]);
    const { forces } = confirmBorder(plan, args.world, game);
    assert.equal(forces.formations.find(row => row.id === units[1].id).mode, "defend");
  }
});

test("a reviewed subset stays within its selection and peace cancels both a preview and an issued advance", () => {
  const { args, section, objective, kit, units } = setup();
  const garrison = kit.stand(player, 0, 0, { kind: "garrison" });
  args.world.forces = kit.forces;
  const picked = [units[2].id, garrison.id];
  const input = { ...args, section, objective, picked };
  assert.equal(draftBorder(input).reason, "selected");
  const plan = planBorder(input);
  assert.deepEqual(plan.units, [units[2].id]);
  const peace = { ...args.world, wars: [] };
  assert.equal(planBorder({ ...input, world: peace }).reason, "neutral");
  assert.throws(() => confirmBorder(plan, peace, game), /stale/);
  const { forces, order } = confirmBorder(planBorder(input), args.world, game);
  kit.forces = forces;
  kit.wars = [];
  const result = kit.run(2);
  assert.equal(result.order(order.id).state, "stopped");
  assert.deepEqual(result.incursions, []);
});
