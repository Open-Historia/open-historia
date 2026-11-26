// Run: node --test src/runtime/forces/formationShape.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ARRIVED_KM, LINE_GAP, TAKE_KM } from "./constants.js";
import { LOOSE_ACROSS, LOOSE_ALONG, formationCandidates, formationFit, formationGap, formationOrder, formationPlaces, formationWay, planFormation, uncrossedPlaces } from "./formationShape.js";
import { kmBetween, localKm, seededDraw } from "./globe.js";
import { applyForcesOp, cleanForcesOp } from "./ops.js";
import { PATH_POINTS_MOST, emptyForces, withFormations, withOrder } from "./state.js";
import { worldOf } from "./testKit.js";

// Whether two stretches cross (and do not only touch), as the module tells it.
const crossing = ([ax, ay], [bx, by], [cx, cy], [dx, dy]) => {
  const side = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const one = side(ax, ay, bx, by, cx, cy);
  const two = side(ax, ay, bx, by, dx, dy);
  const three = side(cx, cy, dx, dy, ax, ay);
  const four = side(cx, cy, dx, dy, bx, by);
  return one * two < 0 && three * four < 0;
};
const anyCrossing = (from, to, given) => {
  for (let one = 0; one < from.length; one += 1) {
    for (let other = one + 1; other < from.length; other += 1) if (crossing(from[one], to[given[one]], from[other], to[given[other]])) return true;
  }
  return false;
};

test("a shape drawn is cleaned, closed where it was drawn round, and cut to the points an order keeps without losing its corners", () => {
  assert.equal(formationWay([[20, 50]]), null, "one point is no shape");
  assert.equal(formationWay([[20, 50], [20, 50]]), null, "nor one point twice");
  const line = formationWay([[20, 50], [20, 50], [21, 50], [22, 50]]);
  assert.deepEqual(line.way, [[20, 50], [21, 50], [22, 50]]);
  assert.equal(line.closed, false);
  // A ring ends where it began, once.
  const ring = formationWay([[20, 50], [21, 50], [21, 51], [20, 51], [20, 50]], { closed: true });
  assert.equal(ring.closed, true);
  assert.deepEqual(ring.way[0], ring.way[ring.way.length - 1]);
  assert.equal(ring.way.length, 5);
  // Two points cannot be drawn round.
  assert.equal(formationWay([[20, 50], [21, 50]], { closed: true }).closed, false);
  // A wedge drawn by hand, with many points: cut down, its tip kept.
  const hand = [];
  for (let at = 0; at <= 100; at += 1) hand.push([20 + at * 0.01, 50 + at * 0.01]);
  for (let at = 1; at <= 100; at += 1) hand.push([21 + at * 0.01, 51 - at * 0.01]);
  const wedge = formationWay(hand);
  assert.ok(wedge.way.length <= PATH_POINTS_MOST, `${wedge.way.length} points`);
  assert.ok(wedge.way.some(([lng, lat]) => lng === 21 && lat === 51), "the wedge's tip is kept");
  assert.deepEqual(wedge.way[0], [20, 50]);
  assert.deepEqual(wedge.way[wedge.way.length - 1], [22, 50]);
});

test("as many formations fill a shape as stand at the spacing of one line: an open line's ends included, a ring all round", () => {
  for (let era = 0; era < 4; era += 1) assert.equal(formationGap(era), LINE_GAP * TAKE_KM[era]);
  const gap = formationGap(2);
  assert.equal(formationFit({ km: 10 * gap, closed: false }, 2), 11);
  assert.equal(formationFit({ km: 10.2 * gap, closed: false }, 2), 12, "no two farther apart than the spacing");
  assert.equal(formationFit({ km: 10 * gap, closed: true }, 2), 10);
  assert.equal(formationFit({ km: 0.4 * gap, closed: false }, 2), 2);
  assert.equal(formationFit({ km: 0.4 * gap, closed: true }, 2), 3, "a ring is never fewer than three");
  assert.equal(formationFit(null, 2), 0);
  // An earlier era's formations stand closer.
  assert.ok(formationFit({ km: 200, closed: false }, 0) > formationFit({ km: 200, closed: false }, 3));
});

test("the places are spread evenly along the shape: an open line from end to end, a ring round from where it began", () => {
  const line = formationWay([[20, 50], [22, 50]]);
  const places = formationPlaces(line, 5);
  assert.equal(places.length, 5);
  assert.deepEqual(places[0], [20, 50]);
  assert.deepEqual(places[4], [22, 50]);
  const steps = places.slice(1).map((place, at) => kmBetween(places[at][0], places[at][1], place[0], place[1]));
  assert.ok(Math.max(...steps) - Math.min(...steps) < 0.01, "evenly");
  // One alone at the middle (of the great circle, a little north of the parallel).
  const [alone] = formationPlaces(line, 1);
  assert.ok(Math.abs(kmBetween(alone[0], alone[1], 20, 50) - kmBetween(alone[0], alone[1], 22, 50)) < 0.01, "one alone at the middle");
  const ring = formationWay([[20, 50], [21, 50], [21, 51], [20, 51], [20, 50]], { closed: true });
  const round = formationPlaces(ring, 4);
  assert.equal(round.length, 4);
  assert.deepEqual(round[0], [20, 50]);
  assert.ok(round.every((place, at) => at === 0 || kmBetween(place[0], place[1], 20, 50) > 10), "none of the others on the first");
  assert.deepEqual(formationPlaces(line, 0), []);
});

test("with a seed, each place is a little off its even share: up or down the line by under a third of the room between two, a little to one side, never out of its order, and the same seed gives the same", () => {
  // "make it so the formations tool doesnt line them up perfectly, they are a little unorganized" (the owner, 2026-11-26).
  const line = formationWay([[20, 50], [22, 50]]);
  const count = 9;
  const even = formationPlaces(line, count);
  const room = line.km / (count - 1);
  for (let era = 0; era < 4; era += 1) {
    const loose = formationPlaces(line, count, { seed: "f1,f2,f3", era });
    assert.equal(loose.length, count);
    assert.deepEqual(formationPlaces(line, count, { seed: "f1,f2,f3", era }), loose, "the same seed, the same places");
    let before = -Infinity;
    let moved = 0;
    loose.forEach((place, slot) => {
      // How far it is off its even share, up and down the line (east) and across it (north).
      const [along, across] = localKm(place[0], place[1], even[slot][0], even[slot][1]);
      assert.ok(Math.abs(along) <= LOOSE_ALONG * room + 0.05, `slot ${slot} is ${along.toFixed(2)} km up or down the line`);
      assert.ok(Math.abs(across) <= LOOSE_ACROSS * TAKE_KM[era] + 0.05, `slot ${slot} is ${across.toFixed(2)} km to one side`);
      if (Math.abs(along) + Math.abs(across) > 0.2) moved += 1;
      // In its order along the line, between its ends.
      const [east] = localKm(place[0], place[1], 20, 50);
      assert.ok(east > before + room / 3 - 0.05, `slot ${slot} keeps its order, a third of the room clear of the one before`);
      assert.ok(east >= -0.01 && east <= line.km + 0.05);
      before = east;
    });
    assert.ok(moved >= count - 2, "they are not lined up as ruled");
  }
  assert.notDeepEqual(formationPlaces(line, count, { seed: "f4,f5" }), formationPlaces(line, count, { seed: "f1,f2,f3" }), "another seed, other places");
  // Round a ring, each still near its even share and in its turn round it.
  const ring = formationWay([[20, 50], [21, 50], [21, 51], [20, 51], [20, 50]], { closed: true });
  const round = formationPlaces(ring, 8, { seed: "ring" });
  const evenRound = formationPlaces(ring, 8);
  round.forEach((place, slot) => assert.ok(kmBetween(place[0], place[1], evenRound[slot][0], evenRound[slot][1]) < ring.km / 8 / 3 + LOOSE_ACROSS * TAKE_KM[2] + 0.1));
  // Crowded closer than a formation's breadth, the line is still a line: none further aside than the room between two.
  const crowded = formationPlaces(formationWay([[20, 50], [20.1, 50]]), 6, { seed: "x", era: 3 });
  const evenCrowded = formationPlaces(formationWay([[20, 50], [20.1, 50]]), 6);
  const tight = formationWay([[20, 50], [20.1, 50]]).km / 5;
  crowded.forEach((place, slot) => assert.ok(Math.abs(localKm(place[0], place[1], evenCrowded[slot][0], evenCrowded[slot][1])[1]) <= tight + 0.05));
});

const army = () => {
  let [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", lng: 20.1, lat: 50.5 },
    { owner: "Aland", lng: 20.5, lat: 50.6 },
    { owner: "Aland", lng: 21.0, lat: 50.4 },
    { owner: "Aland", lng: 21.6, lat: 50.5 },
    { owner: "Aland", lng: 25.0, lat: 50.5 },
    { owner: "Aland", kind: "garrison", lng: 20.6, lat: 50.2 },
    { owner: "Aland", lng: 20.8, lat: 50.2, state: "at-sea" },
    { owner: "Aland", lng: 20.9, lat: 50.3 },
    { owner: "Borduria", lng: 20.5, lat: 50.1 },
  ]);
  let story;
  [forces, story] = withOrder(forces, { owner: "Aland", by: "story", kind: "dig", units: [made[7].id], to: [21, 51] }, { date: "d0" });
  return { forces, made, story };
};

test("with none picked out, the player's own nearest the shape go: no garrison, none at sea, none the story has ordered, nobody else's", () => {
  const { forces, made } = army();
  const free = formationCandidates(forces, "Aland").map((formation) => formation.id);
  assert.deepEqual(free, made.slice(0, 5).map((formation) => formation.id));
  assert.deepEqual(formationCandidates(forces, ""), []);
  // A short line just south of them: as many as fit it, the nearest of them, the one far off left out.
  const shape = formationWay([[20, 50], [20.5, 50]]);
  const plan = planFormation({ shape, forces, player: "Aland", era: 2 });
  assert.equal(plan.fit, formationFit(shape, 2));
  assert.equal(plan.most, 5);
  assert.ok(plan.fit < 5);
  assert.equal(plan.count, plan.fit);
  assert.ok(!plan.places.some((place) => place.unit === made[4].id), "the one far off stays where it is");
  // Fewer asked for: the nearest of them.
  const two = planFormation({ shape, forces, player: "Aland", count: 2 });
  assert.equal(two.places.length, 2);
  assert.ok(two.places.every((place) => [made[0].id, made[1].id, made[2].id].includes(place.unit)));
  // More asked for than there are: all there are.
  assert.equal(planFormation({ shape, forces, player: "Aland", count: 50 }).count, 5);
  // Picked out: those, whatever they are, and as many as are picked by default.
  const picked = planFormation({ shape, forces, player: "Aland", picked: [made[4].id, made[5].id, made[8].id] });
  assert.deepEqual(picked.places.map((place) => place.unit).sort(), [made[4].id, made[5].id].sort(), "the player's own of those picked");
  assert.equal(picked.count, 2);
});

test("no two formations' ways to their places cross, on a line or round a ring, and the same drawing gives the same places", () => {
  const draw = seededDraw("formation");
  for (let round = 0; round < 40; round += 1) {
    const closed = round % 2 === 1;
    const count = 3 + Math.floor(draw.next() * 14);
    const from = [...Array(count)].map(() => [draw.next() * 200 - 100, draw.next() * 200 - 100]);
    const to = closed
      ? [...Array(count)].map((_, at) => [60 * Math.cos((2 * Math.PI * at) / count), 60 * Math.sin((2 * Math.PI * at) / count)])
      : [...Array(count)].map((_, at) => [-80 + (160 * at) / (count - 1), 20 * Math.sin(at)]);
    const along = (point) => point[0];
    const given = uncrossedPlaces(from, to, { along, closed });
    assert.deepEqual([...given].sort((a, b) => a - b), [...Array(count).keys()], "each place to one formation");
    assert.equal(anyCrossing(from, to, given), false, `round ${round}`);
    assert.deepEqual(uncrossedPlaces(from, to, { along, closed }), given);
  }
  // Troops all on one side of a line, far off: who stands west goes west.
  const given = uncrossedPlaces([[-50, -100], [0, -100], [50, -100]], [[-50, 0], [0, 0], [50, 0]], { along: (point) => point[0] });
  assert.deepEqual(given, [0, 1, 2]);
});

test("a formation worked out stands a little out of line, as its order will have it, and still nobody's way crosses another's", () => {
  const formations = [...Array(14)].map((_, at) => ({ owner: "Aland", lng: 20 + (at % 7) * 0.3, lat: 50.6 + Math.floor(at / 7) * 0.4 }));
  const [forces, made] = withFormations(emptyForces(), formations);
  const shape = formationWay([[20, 50], [22, 50.2]]);
  const plan = planFormation({ shape, forces, player: "Aland", picked: made.map((formation) => formation.id) });
  assert.equal(plan.places.length, 14);
  // Not as ruled: the places are not evenly spaced, nor all on the line.
  const even = new Set(formationPlaces(shape, 14).map((place) => place.join(",")));
  assert.ok(plan.places.filter((place) => even.has(place.at.join(","))).length <= 1, "a little off their even shares");
  const around = shape.way[0];
  const flat = (place) => localKm(place[0], place[1], around[0], around[1]);
  const from = plan.places.map((place) => flat(place.from));
  const to = plan.places.map((place) => flat(place.at));
  assert.equal(anyCrossing(from, to, to.map((_, at) => at)), false, "no two ways cross");
  // What the map shows is what is ordered, and the same picking gives the same places.
  const order = formationOrder(shape, plan);
  for (const place of plan.places) assert.deepEqual(order.slots[place.unit], place.at);
  assert.deepEqual(planFormation({ shape, forces, player: "Aland", picked: made.map((formation) => formation.id).reverse() }), plan);
});

test("each place on an open line faces away from the troops, and round a ring away from its middle", () => {
  const { forces } = army();
  // The troops stand north of the line: they face south.
  const plan = planFormation({ shape: formationWay([[20, 50], [21.5, 50]]), forces, player: "Aland" });
  assert.ok(plan.places.every((place) => Math.abs(place.facing - 180) < 1), plan.places.map((place) => place.facing).join(", "));
  // Drawn the other way round, the same.
  const back = planFormation({ shape: formationWay([[21.5, 50], [20, 50]]), forces, player: "Aland" });
  assert.ok(back.places.every((place) => Math.abs(place.facing - 180) < 1));
  // A ring round them: each faces out.
  const ring = formationWay([[19.5, 49.8], [22, 49.8], [22, 51], [19.5, 51], [19.5, 49.8]], { closed: true });
  const round = planFormation({ shape: ring, forces, player: "Aland", count: 4 });
  const middle = [20.75, 50.4];
  for (const place of round.places) {
    const [east, north] = localKm(place.at[0], place.at[1], middle[0], middle[1]);
    const out = Math.atan2(east, north) * 180 / Math.PI;
    const turn = Math.abs(((place.facing - out) % 360 + 540) % 360 - 180);
    assert.ok(turn < 90, `facing ${place.facing}, out ${out}`);
  }
});

test("the order is the engine's own: one hold along the shape, each formation at its own place, which the wire and the record keep", () => {
  const { forces } = army();
  const shape = formationWay([[20, 50], [21.5, 50]]);
  const plan = planFormation({ shape, forces, player: "Aland" });
  const order = formationOrder(shape, plan);
  assert.equal(order.kind, "hold");
  assert.deepEqual(order.path, shape.way);
  assert.deepEqual(Object.keys(order.slots).sort(), order.units.slice().sort());
  assert.equal(formationOrder(shape, { places: [] }), null);
  // Over the wire: a place for a formation the op does not name is dropped.
  const sent = cleanForcesOp({ op: "order", ...order, slots: { ...order.slots, f999: [1, 1], [order.units[0]]: "nowhere" } });
  assert.equal(sent.slots.f999, undefined);
  assert.equal(sent.slots[order.units[0]], undefined, "a place that is none is dropped");
  assert.deepEqual(sent.slots[order.units[1]], order.slots[order.units[1]]);
  // Given: one order in the record, with each formation's place kept.
  const given = applyForcesOp(forces, { op: "order", ...order }, { player: "Aland", date: "d1" });
  assert.equal(given.error, undefined);
  assert.equal(given.order.kind, "hold");
  assert.deepEqual(given.order.slots, order.slots);
  assert.ok(given.forces.formations.filter((formation) => formation.order === given.order.id).length === order.units.length);
});

test("formations given their own places in a formation go each to its own, near it, and hold it", () => {
  const kit = worldOf({ layout: ["AAAA", "AAAA"], legend: { A: "Aland" }, step: 1 });
  const troops = [0, 1, 2].map((col) => kit.stand("Aland", 0, col));
  const shape = formationWay([kit.place(1, 0), kit.place(1, 3)]);
  const plan = planFormation({ shape, forces: kit.forces, player: "Aland", count: 3 });
  const order = kit.order({ owner: "Aland", ...formationOrder(shape, plan) });
  assert.ok(order.slots, "the record keeps the places");
  const result = kit.run(40);
  assert.equal(result.order(order.id).state, "standing", "holding is never over");
  const gap = LINE_GAP * TAKE_KM[2];
  for (const place of plan.places) {
    const now = result.at(place.unit);
    const off = kmBetween(now.lng, now.lat, place.at[0], place.at[1], kit.atlas.measure);
    // (Each takes its own place a little off the one it is given, as anybody sent to a place does.)
    assert.ok(off <= 0.3 * gap + ARRIVED_KM, `${place.unit} stands ${off.toFixed(1)} km off its place`);
  }
  assert.equal(new Set(troops.map((troop) => result.at(troop.id).order)).size, 1, "all under the one order");
});
