// Run: node --test src/runtime/forces/formationShape.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ARRIVED_KM, LINE_GAP, TAKE_KM } from "./constants.js";
import { LOOSE_ACROSS, LOOSE_ALONG, formationCandidates, formationCounts, formationFit, formationGap, formationOrder, formationPlaces, formationWay, jointAssignment, marchDays, planFormation, planFormations, uncrossedPlaces } from "./formationShape.js";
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
  // Picked out: those, and as many as are picked by default; but a garrison picked out does not march, and is given no
  // place (state.js marches).
  const picked = planFormation({ shape, forces, player: "Aland", picked: [made[4].id, made[5].id, made[8].id, made[0].id] });
  assert.deepEqual(picked.places.map((place) => place.unit).sort(), [made[4].id, made[0].id].sort(), "the player's own of those picked that march");
  assert.equal(picked.count, 2);
});

test("the room reckons a march at the formation's troop type's speed, as the engine marches it", () => {
  const [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", lng: 20, lat: 50 },
    { owner: "Aland", lng: 20, lat: 50, unitType: "fast" },
  ]);
  const unitTypes = [{ id: "fast", name: "Fast", base: "infantry", speed: 2 }];
  const plain = marchDays(forces.formations.find((formation) => formation.id === made[0].id), [21, 50], { era: 2, unitTypes });
  const fast = marchDays(forces.formations.find((formation) => formation.id === made[1].id), [21, 50], { era: 2, unitTypes });
  assert.ok(Math.abs(fast - plain / 2) < 1e-9, `${fast} days against ${plain}`);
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

// ---- several formations drawn at once -------------------------------------------------------
// "you should be able to draw multiple formations and it should recheck where troops come from for the other
// formations for max efficiency" (the owner, 2026-11-27).

// The days the marches of plans come to in all, by the module's own reckoning.
const daysOf = (plans, forces, era = 2) => {
  const byId = new Map(forces.formations.map((formation) => [formation.id, formation]));
  let days = 0;
  for (const plan of plans) for (const place of plan.places) days += marchDays(byId.get(place.unit), place.at, { era });
  return days;
};
const unitsOf = (plans) => plans.flatMap((plan) => plan.places.map((place) => place.unit));

// Every way of giving `rows` rows one column each, the cheapest of them (for checking the exact way on small cases).
const cheapestByTrying = (rows, columns, cost) => {
  let best = Infinity;
  const used = new Array(columns).fill(false);
  const walk = (row, sum) => {
    if (sum >= best) return;
    if (row === rows) {
      best = sum;
      return;
    }
    for (let column = 0; column < columns; column += 1) {
      if (used[column]) continue;
      used[column] = true;
      walk(row + 1, sum + cost(row, column));
      used[column] = false;
    }
  };
  walk(0, 0);
  return best;
};
const totalOf = (given, cost) => given.reduce((sum, column, row) => sum + cost(row, column), 0);

test("the joint assignment is the cheapest there is, one column to a row; the quick way for very many comes close", () => {
  const draw = seededDraw("joint");
  for (let round = 0; round < 60; round += 1) {
    const rows = 1 + Math.floor(draw.next() * 6);
    const columns = rows + Math.floor(draw.next() * 4);
    const table = [...Array(rows)].map(() => [...Array(columns)].map(() => Math.round(draw.next() * 50)));
    const cost = (row, column) => table[row][column];
    const given = jointAssignment(rows, columns, cost);
    assert.equal(new Set(given).size, rows, "each column to one row at most");
    assert.ok(given.every((column) => column >= 0 && column < columns));
    assert.equal(totalOf(given, cost), cheapestByTrying(rows, columns, cost), `round ${round}`);
    assert.deepEqual(jointAssignment(rows, columns, cost), given, "the same costs, the same answer");
  }
  // The quick way, made to be taken: one each, and within a little of the cheapest.
  const rows = 60;
  const columns = 400;
  const points = [...Array(columns)].map(() => [draw.next() * 1000, draw.next() * 1000]);
  const places = [...Array(rows)].map(() => [draw.next() * 1000, draw.next() * 1000]);
  const cost = (row, column) => Math.hypot(points[column][0] - places[row][0], points[column][1] - places[row][1]);
  const exact = jointAssignment(rows, columns, cost);
  const quick = jointAssignment(rows, columns, cost, { exactMost: 0 });
  assert.equal(new Set(quick).size, rows);
  assert.ok(totalOf(quick, cost) >= totalOf(exact, cost) - 1e-6, "nothing beats the exact way");
  assert.ok(totalOf(quick, cost) <= totalOf(exact, cost) * 1.1, `the quick way ${totalOf(quick, cost).toFixed(0)} against ${totalOf(exact, cost).toFixed(0)}`);
});

test("how many stand in each of several shapes: those asked for first, the rest shared out, never more than can go", () => {
  // Enough for all: each as many as fill it, or as asked.
  assert.deepEqual(formationCounts([4, 6], [null, null], 20).counts, [4, 6]);
  assert.deepEqual(formationCounts([4, 6], [2, null], 20).counts, [2, 6]);
  // Too few: those asked for keep theirs, one kept back for each of the others; the others share the rest.
  assert.deepEqual(formationCounts([10, 10, 10], [8, null, null], 12).counts, [8, 2, 2]);
  assert.deepEqual(formationCounts([10, 10], [null, null], 10).counts, [5, 5]);
  assert.deepEqual(formationCounts([12, 4], [null, null], 8).counts, [6, 2], "by how many fill each");
  assert.deepEqual(formationCounts([10, 10], [15, 15], 10).counts, [5, 5], "and those asked for shrink only where they must");
  // Fewer than the shapes: the first ones one each.
  assert.deepEqual(formationCounts([3, 3, 3], [null, null, null], 2).counts, [1, 1, 0]);
  // With formations picked out, all of them go, shared by how many fill each shape.
  assert.deepEqual(formationCounts([3, 1], [null, null], 12, { picked: true }).counts, [9, 3]);
  // How many each could be given: the others as asked, the rest down to one.
  const { most } = formationCounts([4, 6, 5], [3, null, null], 20);
  assert.deepEqual(most, [18, 16, 16]);
});

// Troops between two lines, a little nearer the first, and others farther off to the south of it: drawn by itself,
// the first line takes those between (they are nearest it), and the second is left the far ones.
const twoLines = () => {
  const [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", lng: 20.0, lat: 50.3 },
    { owner: "Aland", lng: 20.3, lat: 50.3 },
    { owner: "Aland", lng: 20.6, lat: 50.3 },
    { owner: "Aland", lng: 20.0, lat: 49.55 },
    { owner: "Aland", lng: 20.3, lat: 49.55 },
    { owner: "Aland", lng: 20.6, lat: 49.55 },
  ]);
  const first = formationWay([[20.0, 50.0], [20.6, 50.0]]);
  const second = formationWay([[20.0, 50.7], [20.6, 50.7]]);
  return { forces, made, first, second };
};

test("drawn together, the second shape takes the first's nearest troops where that makes the marches shorter in all", () => {
  const { forces, made, first, second } = twoLines();
  // Shape by shape: the first chooses, then the second from what is left.
  const alone = planFormation({ shape: first, forces, player: "Aland", count: 3 });
  const left = made.map((formation) => formation.id).filter((id) => !alone.places.some((place) => place.unit === id));
  const after = planFormation({ shape: second, forces, player: "Aland", picked: left, count: 3 });
  const between = made.slice(0, 3).map((formation) => formation.id).sort();
  assert.deepEqual(alone.places.map((place) => place.unit).sort(), between, "by itself, the first takes those between");
  const shapeByShape = daysOf([alone, after], forces);
  // Together: those between go to the second, and the far ones to the first.
  const joint = planFormations({ shapes: [{ shape: first, count: 3 }, { shape: second, count: 3 }], forces, player: "Aland" });
  assert.deepEqual(joint.plans[1].places.map((place) => place.unit).sort(), between);
  assert.deepEqual(joint.plans[0].places.map((place) => place.unit).sort(), made.slice(3).map((formation) => formation.id).sort());
  assert.ok(Math.abs(joint.days - daysOf(joint.plans, forces)) < 1e-9, "the days it says are the days of its plans");
  assert.ok(joint.days < 0.8 * shapeByShape, `${joint.days.toFixed(2)} days together against ${shapeByShape.toFixed(2)} shape by shape`);
  // The places are the same either way (only who goes to them is chosen again), and no ways cross within a shape.
  assert.deepEqual(joint.plans[0].places.map((place) => place.at).sort(), alone.places.map((place) => place.at).sort());
  for (const [plan, shape] of [[joint.plans[0], first], [joint.plans[1], second]]) {
    const around = shape.way[0];
    const flat = (place) => localKm(place[0], place[1], around[0], around[1]);
    assert.equal(anyCrossing(plan.places.map((place) => flat(place.from)), plan.places.map((place) => flat(place.at)), plan.places.map((_, at) => at)), false);
  }
  // Each order its own, through the same door.
  const orders = joint.plans.map((plan, at) => formationOrder([first, second][at], plan));
  assert.equal(new Set(orders.flatMap((order) => order.units)).size, 6);
});

test("several shapes: each formation goes to one place at most, each shape gets what was asked, and the same drawing gives the same", () => {
  const draw = seededDraw("many shapes");
  const rows = [...Array(120)].map((_, at) => ({ owner: "Aland", kind: ["infantry", "armor", "artillery"][at % 3], lng: 18 + draw.next() * 6, lat: 48 + draw.next() * 4 }));
  rows.push({ owner: "Aland", kind: "garrison", lng: 20, lat: 50 }, { owner: "Aland", lng: 20.2, lat: 50, state: "at-sea" }, { owner: "Borduria", lng: 20.1, lat: 50.1 });
  const [forces, made] = withFormations(emptyForces(), rows);
  const shapes = [
    { shape: formationWay([[19, 49], [20, 49.5]]), count: null },
    { shape: formationWay([[21, 51], [21.5, 50], [22, 51]]), count: 7 },
    { shape: formationWay([[22, 48.5], [23, 48.5], [23, 49.3], [22, 49.3], [22, 48.5]], { closed: true }), count: null },
  ];
  const joint = planFormations({ shapes, forces, player: "Aland" });
  const units = unitsOf(joint.plans);
  assert.equal(new Set(units).size, units.length, "nobody twice");
  assert.equal(joint.pool, 120, "no garrison, none at sea, nobody else's");
  assert.ok(!units.includes(made[120].id) && !units.includes(made[121].id) && !units.includes(made[122].id));
  assert.equal(joint.plans[0].count, formationFit(shapes[0].shape, 2));
  assert.equal(joint.plans[1].count, 7, "as asked");
  assert.equal(joint.plans[2].count, formationFit(shapes[2].shape, 2));
  joint.plans.forEach((plan) => assert.equal(plan.places.length, plan.count));
  // The same drawing, the same plans, whatever order the formations are listed in.
  assert.deepEqual(planFormations({ shapes, forces, player: "Aland" }), joint);
  const shuffled = { ...forces, formations: [...forces.formations].reverse() };
  assert.deepEqual(planFormations({ shapes, forces: shuffled, player: "Aland" }), joint);
  // A shape taken away: the others choose again, and none goes farther in all.
  const fewer = planFormations({ shapes: [shapes[0], shapes[2]], forces, player: "Aland" });
  assert.ok(fewer.days <= daysOf([joint.plans[0], joint.plans[2]], forces) + 1e-9);
  // Better than shape by shape, on the same places.
  let used = new Set();
  const byItself = [];
  for (const entry of shapes) {
    const free = made.slice(0, 120).map((formation) => formation.id).filter((id) => !used.has(id));
    const plan = planFormation({ shape: entry.shape, forces, player: "Aland", picked: free, count: entry.count ?? formationFit(entry.shape, 2) });
    plan.places.forEach((place) => used.add(place.unit));
    byItself.push(plan);
  }
  assert.ok(joint.days <= daysOf(byItself, forces) + 1e-9, `${joint.days.toFixed(2)} days together against ${daysOf(byItself, forces).toFixed(2)} shape by shape`);
});

test("with formations picked out, only those go, all of them, shared among the shapes", () => {
  const { forces, made, first, second } = twoLines();
  const picked = [made[0].id, made[1].id, made[3].id, made[4].id];
  const joint = planFormations({ shapes: [{ shape: first, count: null }, { shape: second, count: null }], forces, player: "Aland", picked });
  const units = unitsOf(joint.plans);
  assert.deepEqual([...units].sort(), [...picked].sort(), "all of those picked, and none other");
  assert.equal(joint.pool, 4);
  assert.deepEqual(joint.plans.map((plan) => plan.count), [2, 2], "shared by how many fill each");
  // More asked for than are picked: each shape gets what it can.
  const asked = planFormations({ shapes: [{ shape: first, count: 3 }, { shape: second, count: 3 }], forces, player: "Aland", picked });
  assert.deepEqual(asked.plans.map((plan) => plan.count), [2, 2]);
  assert.equal(new Set(unitsOf(asked.plans)).size, 4);
});

test("a thousand formations and five shapes are worked out together in well under a second", () => {
  const draw = seededDraw("a thousand");
  const rows = [...Array(1000)].map((_, at) => ({ owner: "Aland", kind: ["infantry", "armor", "artillery"][at % 3], lng: 10 + draw.next() * 20, lat: 45 + draw.next() * 10 }));
  const [forces] = withFormations(emptyForces(), rows);
  const shapes = [...Array(5)].map((_, at) => ({ shape: formationWay([[12 + at * 3, 47 + at], [13.5 + at * 3, 48 + at], [12.5 + at * 3, 49.5 + at]]), count: null }));
  const started = performance.now();
  const joint = planFormations({ shapes, forces, player: "Aland" });
  const took = performance.now() - started;
  const units = unitsOf(joint.plans);
  assert.ok(units.length >= 5 * 8, `${units.length} sent`);
  assert.equal(new Set(units).size, units.length);
  assert.ok(took < 400, `${took.toFixed(0)} ms`);
});
