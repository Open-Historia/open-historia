/*! Open Historia — custom fronts. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { borderSections, confirmBorder, drawFront, planBorder } from "../../Game/GameUI/borderPlanOps.js";
import { readGround } from "./report.js";
import { ARROW_POINTS_MOST, PATH_POINTS_MOST } from "./state.js";
import { war, worldOf } from "./testKit.js";

const player = "Aland", rival = "Borduria", other = "Cisland";
const legend = { A: player, B: rival, C: other };
const game = { country: player, gameDate: "2016-01-01" };
const setup = (layout = Array(5).fill("AAABBB"), wars = [war(player, rival)]) => {
  const kit = worldOf({ layout, wars, legend });
  const units = layout.map((_, row) => kit.stand(player, row, 0));
  const read = () => ({ ground: readGround(kit.input()), world: { forces: kit.forces, wars: kit.wars }, game, player });
  return { kit, units, read, p: kit.place };
};

test("a freehand line follows a bend far from the border, even at peace, and the hold keeps both ends", () => {
  const { read, p } = setup(Array(5).fill("AAAAA"), []);
  const args = read();
  const points = [p(0, 1), p(2, 2), p(4, 1)];
  assert.deepEqual(borderSections(args), []);
  const section = drawFront({ ...args, points });
  assert.equal(section.manual, true);
  assert.equal(section.enemy, false);
  assert.equal(section.country, "");
  const plan = planBorder({ ...args, section });
  assert.equal(plan.ok, true);
  assert.equal(new Set(Object.values(plan.stations).map(point => point.join(","))).size, 5);
  const { order } = confirmBorder(plan, args.world, game);
  assert.equal(order.kind, "hold");
  assert.equal(order.shape, "line");
  assert.ok(order.path.length <= PATH_POINTS_MOST);
  assert.deepEqual(order.path[0], points[0]);
  assert.ok(order.path.some(point => point[0] === points[1][0] && point[1] === points[1][1]));
  assert.deepEqual(order.path.at(-1), points[2]);
  assert.deepEqual(order.slots, plan.stations);
});

test("drawing against a shared edge snaps to our side without accepting foreign land, a gap at sea or a click", () => {
  const { read, p } = setup();
  const args = read();
  const edge = drawFront({ ...args, points: [p(0, 3, -0.46), p(4, 3, -0.46)] });
  assert.ok(edge.lines[0].every(point => args.ground.ground.holderAt(...point) === player));
  for (const points of [[p(0, 3), p(4, 3)], [p(0, 1), p(0, 1)], [p(0, 1)], [p(0, 1), null]]) {
    assert.equal(drawFront({ ...args, points }), null);
  }
  for (const gap of ["~", "C"]) {
    const inland = setup(["AA" + gap + "AA", "AAAAA"]);
    assert.equal(drawFront({ ...inland.read(), points: [inland.p(0, 0), inland.p(0, 4)] }), null);
  }
});

test("two arrows split the front by their starts, keeping the route via the line and each sector's turns", () => {
  const { read, kit, p, units } = setup();
  const args = read();
  const points = [p(0, 1), p(4, 1)];
  const advances = [[p(0, 1), p(1, 2), p(0, 4)], [p(4, 1), p(4, 3)]];
  const section = drawFront({ ...args, points });
  const hold = confirmBorder(planBorder({ ...args, section }), args.world, game);
  kit.forces = hold.forces;
  const next = read();
  const plan = planBorder({ ...next, section, picked: hold.order.units, advances });
  assert.equal(plan.ok, true);
  assert.equal(plan.section.country, rival);
  const { order, forces } = confirmBorder(plan, next.world, game);
  assert.equal(order.kind, "move");
  assert.equal(order.shapeAt, rival);
  assert.equal(order.shape, "border");
  assert.equal(forces.orders.find(row => row.id === hold.order.id).state, "stopped");
  for (const unit of units) {
    const path = order.arrows[unit.id];
    assert.deepEqual(path[0], [unit.lng, unit.lat]);
    assert.deepEqual(path[1], plan.stations[unit.id]);
    assert.deepEqual(path.at(-1), order.slots[unit.id]);
    assert.equal(args.ground.ground.holderAt(...path.at(-1)), rival);
  }
  assert.equal(order.arrows[units[0].id].length, 4);
  assert.equal(order.arrows[units.at(-1).id].length, 3);
  assert.ok(order.slots[units[0].id][0] > order.slots[units.at(-1).id][0]);
  kit.forces = forces;
  kit.wars = [];
  const after = kit.run(2);
  assert.deepEqual(after.incursions, []);
  assert.equal(after.order(order.id).state, "stopped");
});

test("a curved stroke's turns fit the saved arrow without dropping its target, on both kinds of front", () => {
  const { read, p } = setup();
  const args = read();
  const path = [p(0, 2), p(0, 2, 0.1, 0.1), p(0, 2, 0.3), p(0, 3, -0.2, 0.1), p(0, 3), p(0, 3, 0.2, -0.2), p(0, 4)];
  for (const section of [drawFront({ ...args, points: [p(0, 2), p(4, 2)] }), borderSections(args)[0]]) {
    const plan = planBorder({ ...args, section, advances: [path, [p(4, 2), p(4, 4)]] });
    assert.equal(plan.ok, true);
    const { order } = confirmBorder(plan, args.world, game);
    assert.ok(Object.values(order.arrows).some(arrow => arrow.length > 3));
    for (const [id, arrow] of Object.entries(order.arrows)) {
      assert.ok(arrow.length <= ARROW_POINTS_MOST);
      assert.deepEqual(arrow.at(-1), order.slots[id]);
    }
  }
});

test("an arrow crossing neutral ground or water, mixing two enemies, or lacking a sector cannot slip through", () => {
  for (const gap of ["~", "C"]) {
    const { read, p } = setup(["AA" + gap + "BBB", "AAABBB"]);
    const args = read();
    const section = drawFront({ ...args, points: [p(0, 1), p(1, 1)] });
    assert.equal(planBorder({ ...args, section, advances: [[p(0, 1), p(0, 4)]] }).reason, "route");
    assert.equal(planBorder({ ...args, section, advances: [[p(1, 1), p(1, 4)]] }).ok, true);
  }
  const { read, p, kit } = setup(["AAB", "AAC"]);
  const a = [p(0, 1), p(0, 2)], b = [p(1, 1), p(1, 2)];
  const section = drawFront({ ...read(), points: [a[0], b[0]] });
  assert.equal(planBorder({ ...read(), section, advances: [b] }).reason, "neutral");
  kit.wars.push(war(player, other));
  assert.equal(planBorder({ ...read(), section, advances: [a, b] }).reason, "route");
  assert.equal(planBorder({ ...read(), section, advances: [a, a] }).reason, "route");
  assert.equal(kit.forces.orders.length, 0);
});

test("slow and fast parts of one gesture receive the same number of troops per kilometre", () => {
  const { read, p } = setup();
  const args = read();
  const start = p(0, 1), end = p(4, 1);
  const points = [...Array.from({ length: 96 }, (_, i) => [start[0], start[1] - i / 1000]), end];
  const section = drawFront({ ...args, points });
  const plan = planBorder({ ...args, section });
  const latitudes = Object.values(plan.stations).map(point => point[1]).sort((a, b) => b - a);
  assert.equal(latitudes.length, 5);
  for (let i = 1; i < latitudes.length; i++) assert.ok(Math.abs(latitudes[i - 1] - latitudes[i] - 0.4) < 0.0001);
});
