// Run: node --test src/runtime/forces/advance.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ADVANCE_LEAST_KM, advanceFor, advanceOrder, advanceReach, compassOf, planAdvance, roughKm } from "./advance.js";
import { ARRIVED_KM, TAKE_KM } from "./constants.js";
import { kmBetween, localKm, seededDraw, wayKm } from "./globe.js";
import { applyForcesOp, cleanForcesOp } from "./ops.js";
import { arrowsAhead } from "./tasks.js";
import { emptyForces, normalizeForces, withFormations } from "./state.js";
import { war, worldOf } from "./testKit.js";

// Whether two stretches cross (and do not only touch). Two arrows drawn the same way from places one behind the other
// lie along one line, one over the other, as near alike as the globe lets them: that is not crossing, and only
// stretches at an angle of more than a degree to each other are taken to.
const crossing = ([ax, ay], [bx, by], [cx, cy], [dx, dy]) => {
  const side = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const sine = Math.abs((bx - ax) * (dy - cy) - (by - ay) * (dx - cx)) / (Math.hypot(bx - ax, by - ay) * Math.hypot(dx - cx, dy - cy));
  return sine > Math.sin(Math.PI / 180) && side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0;
};
// Whether any two of some arrows cross, laid flat round a place.
const anyCrossing = (arrows, around) => {
  const flat = arrows.map(({ way }) => way.map(([lng, lat]) => localKm(lng, lat, around[0], around[1])));
  for (let one = 0; one < flat.length; one += 1) {
    for (let other = one + 1; other < flat.length; other += 1) {
      for (let a = 0; a + 1 < flat[one].length; a += 1) {
        for (let b = 0; b + 1 < flat[other].length; b += 1) if (crossing(flat[one][a], flat[one][a + 1], flat[other][b], flat[other][b + 1])) return `${arrows[one].unit} and ${arrows[other].unit}`;
      }
    }
  }
  return "";
};

test("each formation picked out gets its own arrow: the one drawn, the same way and as long, from where it stands", () => {
  const formations = [{ id: "f1", lng: 20, lat: 50 }, { id: "f3", lng: 21.5, lat: 50.4 }, { id: "f2", lng: 20.6, lat: 49.7 }];
  const plan = planAdvance({ drawn: [[20.2, 50.1], [20.9, 50.5]], formations });
  assert.deepEqual(plan.arrows.map((entry) => entry.unit), ["f1", "f2", "f3"], "in the order of their ids");
  assert.deepEqual(plan.left, []);
  assert.equal(compassOf(plan.bearing), "north-east");
  for (const { unit, way } of plan.arrows) {
    const formation = formations.find((entry) => entry.id === unit);
    assert.equal(way.length, 2, "straight, with nothing in the way");
    assert.deepEqual(way[0], [formation.lng, formation.lat], "from where it stands");
    const [east, north] = localKm(way[1][0], way[1][1], way[0][0], way[0][1]);
    assert.ok(Math.abs(Math.sqrt(east * east + north * north) - plan.km) < 0.5, `${unit} goes as far as was drawn`);
    const bearing = (Math.atan2(east, north) * 180) / Math.PI;
    assert.ok(Math.abs(bearing - plan.bearing) < 0.5, `${unit} goes the way drawn (${bearing.toFixed(1)}, ${plan.bearing.toFixed(1)})`);
  }
  // A click is no arrow; nobody picked out, nothing to order.
  assert.equal(planAdvance({ drawn: [[20, 50], [20.01, 50]], formations }), null);
  assert.ok(ADVANCE_LEAST_KM > 1);
  assert.equal(advanceOrder(planAdvance({ drawn: [[20, 50], [21, 50]], formations: [] })), null);
  // The same drawing, the same arrows.
  assert.deepEqual(planAdvance({ drawn: [[20.2, 50.1], [20.9, 50.5]], formations: [...formations].reverse() }), plan);
});

test("an arrow that would run into the sea is turned along the coast as little as takes it on over land, or ends at the coast", () => {
  // A coast that runs north-north-east from (20.5, 51), the sea west of it: an arrow pushing north from below it meets
  // the coast, and goes on along it turned a little to the east.
  const land = (lng, lat) => lat - 51 <= lng - 20.5;
  const formations = [{ id: "a", lng: 20.5, lat: 50.6 }, { id: "b", lng: 22, lat: 50.6 }];
  const plan = planAdvance({ drawn: [[20.5, 50.6], [20.5, 51.3]], formations, land });
  const [a, b] = plan.arrows;
  assert.equal(b.way.length, 2, "one with land all the way goes straight");
  assert.equal(a.way.length, 3, "one that meets the sea is turned where it meets it");
  for (let at = 0; at <= 20; at += 1) {
    for (let leg = 0; leg + 1 < a.way.length; leg += 1) {
      const lng = a.way[leg][0] + ((a.way[leg + 1][0] - a.way[leg][0]) * at) / 20;
      const lat = a.way[leg][1] + ((a.way[leg + 1][1] - a.way[leg][1]) * at) / 20;
      assert.ok(land(lng, lat) || lat - 51 - (lng - 20.5) < 0.02, `over land (${lng.toFixed(3)}, ${lat.toFixed(3)})`);
    }
  }
  assert.ok(a.way[2][0] > a.way[1][0], "turned the way the land goes on");
  assert.ok(Math.abs(wayKm(a.way) - plan.km) < 1, "and as far as was drawn in all");
  // (Turned as little as takes it on: the least turn tried that clears the coast, which runs 33 degrees east of north.)
  const [east, north] = localKm(a.way[2][0], a.way[2][1], a.way[1][0], a.way[1][1]);
  assert.ok(Math.abs((Math.atan2(east, north) * 180) / Math.PI - 36) < 1, `turned ${(Math.atan2(east, north) * 180 / Math.PI).toFixed(1)} degrees`);
  // Facing open sea, with no turn that goes on over land, it ends at the coast; with no land ahead at all, it stays.
  const shore = planAdvance({ drawn: [[20.5, 50.9], [20.5, 51.5]], formations: [{ id: "c", lng: 20.5, lat: 50.9 }, { id: "d", lng: 20.5, lat: 51.2 }], land: (lng, lat) => lat < 51 || (lng > 20.4 && lng < 20.6 && lat < 51.25 && lat > 51.15) });
  assert.equal(shore.arrows.length, 1);
  assert.equal(shore.arrows[0].unit, "c");
  assert.ok(shore.arrows[0].way[shore.arrows[0].way.length - 1][1] <= 51.01, "it ends at the coast");
  assert.deepEqual(shore.left, ["d"], "the one with the sea right ahead of it stays where it is");
});

test("no two arrows cross, however the coast runs and however many advance, and the same drawing gives the same arrows", () => {
  const draw = seededDraw("advance");
  let bent = 0;
  for (let round = 0; round < 24; round += 1) {
    // Lakes here and there: circles of sea.
    const lakes = [...Array(3 + Math.floor(draw.next() * 4))].map(() => [20 + draw.next() * 3, 50 + draw.next() * 2, 0.1 + draw.next() * 0.35]);
    const land = (lng, lat) => lakes.every(([x, y, r]) => (lng - x) * (lng - x) + (lat - y) * (lat - y) > r * r);
    const formations = [...Array(20 + Math.floor(draw.next() * 40))].map((_, at) => ({ id: `f${String(at).padStart(3, "0")}`, lng: 20 + draw.next() * 3, lat: 50 + draw.next() * 2 }))
      .filter((formation) => land(formation.lng, formation.lat));
    const angle = draw.next() * 2 * Math.PI;
    const drawn = [[21, 51], [21 + 0.8 * Math.sin(angle), 51 + 0.5 * Math.cos(angle)]];
    const plan = planAdvance({ drawn, formations, land });
    assert.equal(anyCrossing(plan.arrows, [21, 51]), "", `round ${round}`);
    assert.equal(plan.arrows.length + plan.left.length, formations.length, "every one is told of");
    assert.ok(plan.arrows.every(({ way }) => wayKm(way) <= plan.km + 1), "none goes farther than was drawn");
    assert.deepEqual(planAdvance({ drawn, formations, land }), plan);
    bent += plan.arrows.filter(({ way }) => way.length > 2).length;
  }
  assert.ok(bent >= 20, `${bent} arrows were turned at a coast`);
});

test("hundreds of formations are worked out quickly enough to draw while the arrow is dragged", () => {
  const formations = [...Array(900)].map((_, at) => ({ id: `f${at}`, lng: 20 + (at % 30) * 0.1, lat: 50 + Math.floor(at / 30) * 0.08 }));
  const land = (lng, lat) => !(lat > 52.2 && lng < 21.6);
  const began = performance.now();
  const plan = planAdvance({ drawn: [[20, 50], [20.3, 50.7]], formations, land });
  const ms = performance.now() - began;
  assert.equal(plan.arrows.length + plan.left.length, 900);
  assert.ok(ms < 1500, `${ms.toFixed(0)} ms`);
});

test("the order is the engine's own: a move with each formation's own place and its own arrow there, which the wire and the record keep", () => {
  let [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", lng: 20, lat: 50 },
    { owner: "Aland", lng: 20.4, lat: 50.2 },
    { owner: "Borduria", lng: 20.2, lat: 50.1 },
  ]);
  // Only the player's own picked out advance.
  const plan = advanceFor({ drawn: [[20, 50], [20.5, 50]], forces, player: "Aland", picked: made.map((formation) => formation.id) });
  assert.deepEqual(plan.arrows.map((entry) => entry.unit), [made[0].id, made[1].id]);
  assert.equal(advanceFor({ drawn: [[20, 50], [20.5, 50]], forces, player: "Aland", picked: [] }), null, "nobody picked out");
  const order = advanceOrder(plan);
  assert.equal(order.kind, "move");
  assert.deepEqual(order.units, [made[0].id, made[1].id]);
  for (const unit of order.units) assert.deepEqual(order.slots[unit], order.arrows[unit][order.arrows[unit].length - 1], "its place is its arrow's end");
  // Over the wire: an arrow for a formation the op does not name is dropped, and one that is no arrow.
  const sent = cleanForcesOp({ op: "order", ...order, arrows: { ...order.arrows, f999: [[1, 1], [2, 2]], [made[1].id]: [[20, 50]] } });
  assert.equal(sent.arrows.f999, undefined);
  assert.equal(sent.arrows[made[1].id], undefined, "one point is no arrow");
  assert.deepEqual(sent.arrows[made[0].id], order.arrows[made[0].id]);
  // Given: one order, needing no `to`, with each formation's place and arrow kept, through a save as well.
  const given = applyForcesOp(forces, { op: "order", ...order }, { player: "Aland", date: "d1" });
  assert.equal(given.error, undefined);
  assert.deepEqual(given.order.slots, order.slots);
  assert.deepEqual(given.order.arrows, order.arrows);
  const saved = normalizeForces(JSON.parse(JSON.stringify(given.forces))).orders.find((entry) => entry.id === given.order.id);
  assert.deepEqual([saved.slots, saved.arrows], [order.slots, order.arrows]);
  // How far along its arrow each has got: none past the places it turns at.
  const bent = applyForcesOp(forces, { op: "order", kind: "move", units: order.units, slots: order.slots, arrows: { [made[0].id]: [[20, 50], [20.2, 50.1], [20.5, 50]] } }, { player: "Aland", date: "d1" });
  const kept = normalizeForces({ ...bent.forces, orders: bent.forces.orders.map((entry) => ({ ...entry, passed: { [made[0].id]: 5, [made[1].id]: 1 } })) }).orders.find((entry) => entry.id === bent.order.id);
  assert.deepEqual(kept.passed, { [made[0].id]: 1 });
  // What the room says of it: which way, and about how far.
  const reach = advanceReach(given.order);
  assert.equal(compassOf(reach.bearing), "east");
  assert.ok(Math.abs(reach.km - kmBetween(20, 50, 20.5, 50)) < 1);
  assert.equal(roughKm(reach.km), 35);
  assert.equal(advanceReach({ kind: "move", to: [1, 1] }), null);
  assert.deepEqual(["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west", "north"].map((_, at) => compassOf(at * 45)), ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west", "north"]);
  assert.equal(compassOf(-30), "north-west");
});

test("the way each still has to go: the places its arrow turns at that it has not passed, then its own place", () => {
  const order = { arrows: { a: [[0, 0], [1, 0], [2, 1], [3, 1]], b: [[0, 1], [3, 1]] }, passed: { a: 1 }, troops: [{ id: "a" }, { id: "b" }, { id: "c" }] };
  assert.deepEqual(arrowsAhead(order, [[3.01, 1], [3, 1.01], [9, 9]]), [[[2, 1], [3.01, 1]], [[3, 1.01]], [[9, 9]]]);
});

const legend = { A: "Aland", B: "Borduria" };

test("formations advance each along its own arrow, by itself, to its end: in conquer mode taking the ground they go over, at ease taking none", () => {
  for (const mode of ["conquer", "ease"]) {
    const kit = worldOf({ layout: ["AABBBB", "AABBBB", "AABBBB"], legend, step: 0.5, wars: [war("Aland", "Borduria")], stock: 30 });
    const troops = [0, 1, 2].map((row) => kit.stand("Aland", row, 0, { mode }));
    const from = kit.place(1, 0);
    const plan = planAdvance({ drawn: [from, kit.place(1, 3)], formations: troops, land: (lng, lat) => kit.atlas.regionAt(lng, lat) >= 0, measure: kit.atlas.measure });
    assert.equal(plan.arrows.length, 3);
    const order = kit.order({ owner: "Aland", ...advanceOrder(plan) });
    assert.ok(order.arrows && order.slots, "the record keeps each one's arrow and place");
    const result = kit.run(60);
    assert.equal(result.order(order.id).state, "done");
    assert.equal(result.order(order.id).reason, "arrived");
    for (const { unit, way } of plan.arrows) {
      const now = result.at(unit);
      assert.equal(now.mode ?? "ease", mode, "in the mode it was in");
      const end = way[way.length - 1];
      assert.ok(kmBetween(now.lng, now.lat, end[0], end[1], kit.atlas.measure) < 0.3 * TAKE_KM[2] + 2 * ARRIVED_KM, `${unit} ended at its own arrow's end`);
    }
    const taken = Object.keys(result.forces.claims ?? {}).length;
    if (mode === "conquer") assert.ok(taken > 0, "conquering, they took the ground they went over");
    else assert.equal(taken, 0, "at ease, moving is not taking");
  }
});

test("a formation whose arrow is bent goes by the place it turns at, and that it has is kept with the order", () => {
  const kit = worldOf({ layout: ["AAAA", "AAAA", "AAAA"], legend, step: 0.5, era: 1 });
  const troop = kit.stand("Aland", 0, 0);
  const turn = kit.place(2, 1);
  const end = kit.place(0, 3);
  const order = kit.order({ owner: "Aland", kind: "move", units: [troop.id], slots: { [troop.id]: end }, arrows: { [troop.id]: [kit.place(0, 0), turn, end] } });
  const run = kit.begin();
  const track = [];
  for (let day = 0; day < 60; day += 1) {
    run.step();
    track.push([run.troops[0].lng, run.troops[0].lat]);
  }
  const result = run.result();
  const ended = result.forces.orders.find((entry) => entry.id === order.id);
  assert.equal(ended.state, "done");
  assert.deepEqual(ended.passed, { [troop.id]: 1 });
  const km = (one, other) => kmBetween(one[0], one[1], other[0], other[1]);
  assert.ok(Math.min(...track.map((at) => km(at, turn))) < 2 * TAKE_KM[1] + 10, "it went by the turn");
  assert.ok(track.every((at) => km(at, kit.place(0, 1)) > 15), "not straight along the top row");
});

test("on a front that bends each formation's arrow goes straight out from its own stretch of it, where that is near the way drawn", () => {
  // Borduria's corner: Aland above it and to the west of it; an advance dragged south-east.
  const kit = worldOf({ layout: ["AAAA", "ABBB", "ABBB"], legend: { A: "Aland", B: "Borduria" }, step: 0.5 });
  const above = kit.stand("Aland", 0, 2, { north: -0.3 });
  const beside = kit.stand("Aland", 2, 0, { east: 0.3 });
  const from = kit.place(1, 1);
  const drawn = [from, [from[0] + 0.5, from[1] - 0.35]];
  const landOf = (id) => kit.map.owners.get(id) ?? "";
  const plan = advanceFor({ drawn, forces: kit.forces, player: "Aland", picked: [above.id, beside.id], atlas: kit.atlas, landOf });
  const wayOf = (formation) => {
    const way = plan.arrows.find((entry) => entry.unit === formation.id).way;
    return localKm(way[1][0], way[1][1], way[0][0], way[0][1], kit.atlas.measure);
  };
  const [ax, ay] = wayOf(above);
  const [bx, by] = wayOf(beside);
  assert.ok(ay < 0 && Math.abs(ax) < Math.abs(ay) / 2, `the one above goes south, straight out of its stretch (${ax.toFixed(1)}, ${ay.toFixed(1)})`);
  assert.ok(bx > 0 && Math.abs(by) < Math.abs(bx) / 2, `the one to the west goes east (${bx.toFixed(1)}, ${by.toFixed(1)})`);
  // Without the map's holders, every arrow is the one drawn.
  const plain = advanceFor({ drawn, forces: kit.forces, player: "Aland", picked: [above.id, beside.id], atlas: kit.atlas });
  const ways = plain.arrows.map((entry) => localKm(entry.way[1][0], entry.way[1][1], entry.way[0][0], entry.way[0][1], kit.atlas.measure));
  const turnOf = ([x, y]) => Math.atan2(x, y);
  assert.ok(Math.abs(turnOf(ways[0]) - turnOf(ways[1])) < 0.01, "each sets off the way drawn");
});
