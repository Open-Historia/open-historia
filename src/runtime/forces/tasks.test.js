// Run: node --test src/runtime/forces/tasks.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { CONTACT_KM, FRONTAGE, LINE_GAP, SPREAD_KM, TAKE_KM } from "./constants.js";
import { GOLDEN_ANGLE, kmBetween, spiralStep } from "./globe.js";
import { APART_SHARE } from "./tasks.js";
import { ORDER_NOTE_TEXTS } from "./orderWords.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];
const ERA = 2;
const steps = (run, days) => {
  for (let day = 0; day < days; day += 1) run.step();
};
const between = (run, one, other) => kmBetween(one.lng, one.lat, other.lng, other.lat, run.atlas.measure);
// The least distance between any two of some formations.
const closest = (run, troops) => {
  let least = Infinity;
  for (const one of troops) for (const other of troops) if (one !== other && !one.gone && !other.gone) least = Math.min(least, between(run, one, other));
  return least;
};
const of = (run, owner) => run.troops.filter((troop) => troop.owner === owner && !troop.gone);

// "why does it look so goofy?" (the owner, 2026-11-15). Formations sent against the same enemy all marched to
// the spot he stood on, by the same road, and an advance shared its last pocket of ground out among every
// formation it had: both ended as a heap of counters on one place.

test("those that go for one enemy formation form up round him: as many as can bear on him in contact, the rest a row behind, nobody on another's spot", () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar });
  const defender = kit.stand("Borduria", 0, 1, { mode: "defend" });
  const attackers = [0.2, 0.1, 0, -0.1, -0.2].map((north) => kit.stand("Aland", 0, 0, { north, east: 0.3 }));
  kit.order({ owner: "Aland", kind: "attack", units: attackers.map((troop) => troop.id), regions: [kit.id(0, 1)] });
  const run = kit.begin();
  steps(run, 8);
  const mine = of(run, "Aland");
  const stood = run.troops.find((troop) => troop.id === defender.id);
  const far = mine.map((troop) => between(run, troop, stood)).sort((one, other) => one - other);
  assert.equal(far.filter((km) => km <= CONTACT_KM[ERA]).length, FRONTAGE, `as many are in contact with him as can bear on him (${far.map(Math.round)})`);
  const waiting = far.slice(FRONTAGE);
  assert.ok(waiting.every((km) => km > CONTACT_KM[ERA] + TAKE_KM[ERA] && km < CONTACT_KM[ERA] + 2.5 * TAKE_KM[ERA]), `the rest wait a breadth behind (${waiting.map(Math.round)})`);
  // (Another's place, as the engine holds places apart: within APART_SHARE of its spacing, standApart.)
  assert.ok(closest(run, mine) > APART_SHARE * SPREAD_KM[ERA], `nobody stands on another (${closest(run, mine).toFixed(1)} km)`);
  // Each keeps its place: those waiting are where they were four days on, and the same three are in contact.
  const places = new Map(mine.map((troop) => [troop.id, [troop.lng, troop.lat, between(run, troop, stood) <= CONTACT_KM[ERA]]]));
  steps(run, 4);
  for (const troop of of(run, "Aland")) {
    const [lng, lat, engaged] = places.get(troop.id);
    assert.equal(between(run, troop, stood) <= CONTACT_KM[ERA], engaged, "nobody has changed places with another");
    if (!engaged) assert.ok(kmBetween(lng, lat, troop.lng, troop.lat, run.atlas.measure) < 1, "and those waiting stand still");
  }
});

test("they share themselves out among the enemy: no more go for one than can bear on him while another has fewer, and each keeps to his man", () => {
  const kit = worldOf({ layout: ["ABB", "ABB"], legend, step: 1, wars: atWar });
  const first = kit.stand("Borduria", 0, 1, { mode: "defend" });
  const second = kit.stand("Borduria", 1, 1, { mode: "defend" });
  // All six start nearer the first of them.
  const attackers = [0.4, 0.3, 0.2, 0.1, 0, -0.1].map((north) => kit.stand("Aland", 0, 0, { north, east: 0.3 }));
  kit.order({ owner: "Aland", kind: "attack", units: attackers.map((troop) => troop.id), regions: [kit.id(0, 1), kit.id(1, 1)] });
  const run = kit.begin();
  run.step();
  const quarry = () => of(run, "Aland").map((troop) => troop.task.prey?.id).sort();
  assert.deepEqual(quarry(), [first.id, first.id, first.id, second.id, second.id, second.id]);
  const each = new Map(of(run, "Aland").map((troop) => [troop.id, troop.task.prey.id]));
  steps(run, 5);
  for (const troop of of(run, "Aland")) assert.equal(troop.task.prey.id, each.get(troop.id), "nobody has changed his man");
});

test("formations sent together go each by itself: its own pace, its own moment to set off, its own place at the end", () => {
  // "make sure all troops move independantly and dynamically" (the owner, 2026-11-15).
  const kit = worldOf({ layout: ["AAAA"], legend, step: 1 });
  const troops = [0.2, 0.1, 0, -0.1, -0.2].map((north) => kit.stand("Aland", 0, 0, { north }));
  const order = kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: kit.place(0, 3) });
  const run = kit.begin();
  run.step();
  const gone = troops.map((troop) => run.troops.find((other) => other.id === troop.id).moved);
  assert.equal(new Set(gone.map((km) => km.toFixed(2))).size, troops.length, `none went as far as another on the first day (${gone.map((km) => km.toFixed(1))})`);
  assert.ok(Math.max(...gone) - Math.min(...gone) > 3, "and not by a hair");
  for (let day = 1; day < 20; day += 1) run.step();
  assert.equal(run.orders.find((entry) => entry.id === order.id).state, "done");
  const ends = troops.map((troop) => run.troops.find((other) => other.id === troop.id));
  const far = ends.map((one) => Math.min(...ends.filter((other) => other !== one).map((other) => kmBetween(one.lng, one.lat, other.lng, other.lat))));
  assert.ok(far.every((km) => km > 1), "nobody stands on another at the end");
  // Each on its own place round the one they were sent to, not on a spiral laid out by rule: the same order given
  // again to the same formations puts them in the same places, and another order elsewhere.
  const again = kit.begin();
  for (let day = 0; day < 20; day += 1) again.step();
  assert.deepEqual(again.troops.map((troop) => [troop.lng, troop.lat]), run.troops.map((troop) => [troop.lng, troop.lat]), "the same on every machine");
});

test("a staff advance lets exhausted divisions catch their breath without losing the order", () => {
  const kit = worldOf({ layout: ["AAAABBB"], legend, wars: atWar });
  const weary = kit.stand("Aland", 0, 0, { tired: .96 });
  const fresh = kit.stand("Aland", 0, 0);
  const order = kit.order({ owner: "Aland", by: "staff", kind: "take",
    units: [weary.id, fresh.id], regions: [kit.id(0, 4), kit.id(0, 5), kit.id(0, 6)] });
  const run = kit.begin();
  const unit = id => run.troops.find(t => t.id === id);
  run.step();
  assert.equal(unit(weary.id).orderId, order.id);
  assert.equal(unit(weary.id).task.goal, null);
  assert.ok(unit(weary.id).tired < .96);
  assert.ok(unit(fresh.id).task.goal);
  steps(run, 2);
  assert.ok(unit(weary.id).task.goal);
  assert.equal(unit(weary.id).orderId, order.id);
});

test("a deep reserve closes up instead of treating its original province as the end of a queue", () => {
  const kit = worldOf({ layout: ["AAAAAAABBB"], legend, wars: atWar });
  const lead = [-.15, -.05, .05, .15].map(north => kit.stand("Aland", 0, 6, { north }));
  const reserve = Array.from({ length: 60 }, (_, i) => kit.stand("Aland", 0, 0, { north: (i % 9 - 4) * .04 }));
  kit.order({ owner: "Aland", kind: "take", units: [...lead, ...reserve].map(t => t.id), regions: [kit.id(0, 7), kit.id(0, 8)] });
  const run = kit.begin();
  run.step();
  const starts = new Map(reserve.map(t => [t.id, t.lng]));
  const rear = of(run, "Aland").filter(t => starts.has(t.id));
  assert.equal(rear.length, reserve.length);
  assert.ok(rear.every(t => t.task.goal && t.task.goal[0] > starts.get(t.id)), "all distant rows have a destination towards the front");
  assert.ok(rear.every(t => t.task.kind === "take" && !t.task.trespass));
  assert.ok(rear.every(t => t.region !== run.atlas.indexOf.get(kit.id(0, 7))), "a marching order never teleports the reserve");
});

test("an advance has no more lanes than its ground takes: the rest follow behind and close up, nobody is marched back, and it ends as a line with its reserve behind it", () => {
  // A strip three regions deep and some fifty kilometres across: room for three abreast, with six sent.
  const kit = worldOf({ layout: ["ABBBB"], legend, wars: atWar });
  const takers = [0.2, 0.12, 0.04, -0.04, -0.12, -0.2].map((north) => kit.stand("Aland", 0, 0, { north }));
  const order = kit.order({ owner: "Aland", kind: "take", units: takers.map((troop) => troop.id), regions: [kit.id(0, 1), kit.id(0, 2), kit.id(0, 3)] });
  const run = kit.begin();
  let west = new Map(run.troops.map((troop) => [troop.id, troop.lng]));
  let back = 0;
  const day = () => {
    run.step();
    // (One sent back today to take ground of its regions left behind it, here between its lanes and the map's edge,
    // goes to take it: that is no reserve marched back to stand behind another.)
    for (const troop of of(run, "Aland")) if (!(troop.task?.kind === "take" && Array.isArray(troop.task.goal) && troop.task.goal[0] < west.get(troop.id) - 0.05)) back = Math.min(back, troop.lng - west.get(troop.id));
    west = new Map(of(run, "Aland").map((troop) => [troop.id, troop.lng]));
  };
  for (let count = 0; count < 3; count += 1) day();
  // Three days in: as many go about abreast in front as the strip has lanes (half a degree across, a lane a gap
  // broad), each at its own pace, and the others are behind them. (The lanes take the ground between them as one
  // front, taking.js sweepLines, and so the first region is theirs sooner and all of them press on; it was three in
  // front on the third day only while one of the four waited in a region not yet taken.)
  const gap = LINE_GAP * TAKE_KM[ERA];
  const gapLng = gap / (111.32 * Math.cos((52 * Math.PI) / 180));
  const lanes = Math.ceil((0.5 * 111.2) / gap);
  const byLng = of(run, "Aland").sort((one, other) => other.lng - one.lng);
  const front = byLng.filter((troop) => troop.lng > byLng[0].lng - 1.2 * gapLng);
  assert.ok(front.length >= 3 && front.length <= lanes, `no more abreast in front than there are lanes (${front.map((troop) => troop.lng.toFixed(2))})`);
  const rest = byLng.slice(front.length);
  assert.ok(rest.length >= 2 && rest.every((troop) => troop.lng < front[front.length - 1].lng - 0.4 * gapLng), "the rest are behind the line, not in it");
  for (let count = 0; count < 9; count += 1) day();
  assert.equal(run.orders.find((entry) => entry.id === order.id).state, "done");
  assert.deepEqual([1, 2, 3].map((col) => run.holders.holder(kit.region(0, col))), ["Aland", "Aland", "Aland"]);
  // (A step aside to its own place is no march back: a few kilometres at most.)
  assert.ok(back > -0.05, `nobody was marched back to be behind another (${back.toFixed(3)})`);
  // (A heap is counters on one place. Two of the reserve, each following its own formation of the line and closing up
  // as far forward as their places, may stand a few kilometres apart: with each region's shares measured leaf by leaf
  // through its border, the last region falls a day later than it did and the reserve closes up nearer.)
  assert.ok(closest(run, of(run, "Aland")) > 0.2 * gap, `they end spread out, not in a heap (${closest(run, of(run, "Aland")).toFixed(1)} km)`);
});

test("formations sent along a way drawn go to each place on it in turn, each by itself, and on to its end, across turns", () => {
  // "why does the move tool say form a line instead of allow you to draw a path for your troops to travel??" (the
  // owner, 2026-11-26). A way round three sides of a square: straight to its end would be along the top row. (Before
  // the railway, so that a day's march is shorter than a side.)
  const era = 1;
  const kit = worldOf({ layout: ["AAAA", "AAAA", "AAAA", "AAAA"], legend, step: 0.5, era });
  const troops = [0.1, -0.1].map((north) => kit.stand("Aland", 0, 0, { north }));
  const via = [kit.place(3, 0), kit.place(3, 3)];
  const to = kit.place(0, 3);
  const order = kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to, via });
  // Where each of them has been, day by day: a first turn of days, saved, and the next turn from what was saved.
  const tracks = new Map(troops.map((troop) => [troop.id, []]));
  const fight = (days) => {
    const run = kit.begin();
    for (let day = 0; day < days; day += 1) {
      run.step();
      for (const troop of run.troops) tracks.get(troop.id)?.push([troop.lng, troop.lat]);
    }
    return run.result();
  };
  const first = fight(10);
  const midway = first.forces.orders.find((entry) => entry.id === order.id);
  assert.ok(Object.values(midway.passed ?? {}).some((count) => count > 0), "how far along it they have got is kept with the order");
  kit.forces = first.forces;
  const second = fight(40);
  const ended = second.forces.orders.find((entry) => entry.id === order.id);
  assert.equal(ended.state, "done");
  assert.deepEqual(ended.passed, Object.fromEntries(troops.map((troop) => [troop.id, 2])), "every place on it got to");
  const km = (one, other) => kmBetween(one[0], one[1], other[0], other[1]);
  for (const troop of troops) {
    const track = tracks.get(troop.id);
    // The day each was nearest each place on the way, and the end: in turn.
    const nearest = [...via, to].map((place) => track.reduce((best, at, day) => (km(at, place) < km(track[best], place) ? day : best), 0));
    assert.ok(nearest[0] < nearest[1] && nearest[1] < nearest[2], `${troop.id} went by the places in turn (${nearest})`);
    // (How near its way came to a place, taken as straight from one day's end to the next: a day that turned a
    // corner is cut across it.)
    const nearAs = (place) => Math.min(...track.slice(1).map((at, day) => Math.min(...[...Array(21).keys()].map((step) => km([track[day][0] + ((at[0] - track[day][0]) * step) / 20, track[day][1] + ((at[1] - track[day][1]) * step) / 20], place)))));
    assert.ok(via.every((place) => nearAs(place) < 2 * TAKE_KM[era]), `and by each, near it (${via.map((place) => nearAs(place).toFixed(1))} km)`);
    assert.ok(km(track[track.length - 1], to) < 2 * TAKE_KM[era], "and ended at its end");
    // Never along the top row, as it would have gone straight there.
    assert.ok(track.every((at) => km(at, kit.place(0, 1)) > 20 && km(at, kit.place(0, 2)) > 20), "it kept to the way drawn");
  }
  const [one, other] = troops.map((troop) => tracks.get(troop.id));
  assert.ok(one.some((at, day) => km(at, other[day]) > 0.5), "each by itself, not in step");
});

// "make it so troops cant be stacked on top of each other and they do the golden spiral thing that the other things
// do" (the owner, 2026-11-26). Whatever sends formations to places, no two end their moves on one (standApart).

// Where each of some formations stands as a run has them, and the least distance between any two.
const endsOf = (run, ids) => ids.map((id) => run.troops.find((troop) => troop.id === id));

test("formations sent to one place by orders of their own end each at a place of its own, on the golden spiral round it", () => {
  const kit = worldOf({ layout: ["AAAA"], legend, step: 1 });
  // Four orders, each of one formation, all to the same place: each order alone would put its one on the place itself.
  const troops = [0.3, 0.1, -0.1, -0.3].map((north) => kit.stand("Aland", 0, 0, { north }));
  const to = kit.place(0, 3);
  for (const troop of troops) kit.order({ owner: "Aland", kind: "move", units: [troop.id], to });
  const run = kit.begin();
  steps(run, 20);
  const ends = endsOf(run, troops.map((troop) => troop.id));
  const apart = APART_SHARE * SPREAD_KM[ERA];
  assert.ok(closest(run, ends) >= apart - 1e-6, `none within ${apart} km of another (${closest(run, ends).toFixed(2)} km)`);
  // One on the place itself, and the rest on the spiral round it, a step of the engine's spacing out and more.
  const far = ends.map((troop) => kmBetween(troop.lng, troop.lat, to[0], to[1])).sort((one, other) => one - other);
  assert.ok(far[0] < 0.01, `one on the place (${far.map((km) => km.toFixed(1))})`);
  assert.ok(far.slice(1).every((km) => km >= SPREAD_KM[ERA] * 0.99 && km <= SPREAD_KM[ERA] * Math.sqrt(64) + 0.01), `the rest round it on the spiral (${far.map((km) => km.toFixed(1))})`);
  for (const troop of ends) assert.equal(run.atlas.regionAt(troop.lng, troop.lat) >= 0, true, "none in the sea");
  // Each there is there: the orders are done, those whose places were moved off the one named too.
  assert.deepEqual(run.orders.map((order) => order.state), ["done", "done", "done", "done"]);
});

test("a formation sent to where another stands still ends beside it, never on it; and one already standing on its place keeps it", () => {
  const kit = worldOf({ layout: ["AAA"], legend, step: 1 });
  const standing = kit.stand("Aland", 0, 2);
  const sent = kit.stand("Aland", 0, 0);
  kit.order({ owner: "Aland", kind: "move", units: [sent.id], to: kit.place(0, 2) });
  const run = kit.begin();
  steps(run, 12);
  const [still, came] = endsOf(run, [standing.id, sent.id]);
  assert.deepEqual([still.lng, still.lat], kit.place(0, 2), "the one standing there has not moved");
  const km = between(run, still, came);
  assert.ok(km >= APART_SHARE * SPREAD_KM[ERA] - 1e-6 && km <= SPREAD_KM[ERA] * 1.01, `the one sent stands a step off it (${km.toFixed(2)} km)`);
  // And so it stays, day after day: the place it was given is the same each morning.
  const before = [came.lng, came.lat];
  steps(run, 5);
  assert.deepEqual([came.lng, came.lat], before);
});

test("a place given up for the one aimed at (the sea beyond a coast) does not heap several on that one place", () => {
  // A narrow strip of land with the sea all round: spreadPlace's spiral round its end falls mostly in the sea, and
  // each place there was given up for the place itself.
  const kit = worldOf({ layout: ["~~~~~~", "~AAAA~", "~AAAA~", "~~~~~~"], legend, step: 0.1 });
  const troops = [0, 1, 2, 3, 4, 5].map((at) => kit.stand("Aland", 1, 1, { east: (at - 2.5) * 0.05 }));
  kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: kit.place(1, 4, 0.3, 0.3) });
  const run = kit.begin();
  steps(run, 10);
  const ends = endsOf(run, troops.map((troop) => troop.id));
  const spots = new Set(ends.map((troop) => `${troop.lng.toFixed(4)},${troop.lat.toFixed(4)}`));
  assert.equal(spots.size, troops.length, `each on a place of its own (${[...spots].join(" ")})`);
  assert.ok(ends.every((troop) => run.atlas.regionAt(troop.lng, troop.lat) >= 0), "on the land, not in the sea");
});

test("the places formations are given apart are the same on every run of the same world", () => {
  const once = () => {
    const kit = worldOf({ layout: ["AAAA", "AAAA"], legend, step: 1 });
    const troops = Array.from({ length: 9 }, (_, at) => kit.stand("Aland", at % 2, 0, { north: (at - 4) * 0.05 }));
    const to = kit.place(0, 3);
    kit.order({ owner: "Aland", kind: "move", units: troops.slice(0, 5).map((troop) => troop.id), to });
    kit.order({ owner: "Aland", kind: "hold", units: troops.slice(5).map((troop) => troop.id), to });
    const run = kit.begin();
    steps(run, 15);
    return endsOf(run, troops.map((troop) => troop.id)).map((troop) => [troop.lng, troop.lat]);
  };
  const first = once();
  assert.deepEqual(once(), first);
  let least = Infinity;
  for (let one = 0; one < first.length; one += 1) for (let other = one + 1; other < first.length; other += 1) least = Math.min(least, kmBetween(first[one][0], first[one][1], first[other][0], first[other][1]));
  assert.ok(least >= APART_SHARE * SPREAD_KM[ERA] - 1e-6, `two orders to one place: none on another (${least.toFixed(2)} km)`);
});

test("the golden spiral: the first on the place, each after it the golden angle on and out to the square root of its number", () => {
  assert.deepEqual(spiralStep(0), [0, 0]);
  for (let index = 1; index < 200; index += 1) {
    const [east, north] = spiralStep(index);
    assert.ok(Math.abs(Math.hypot(east, north) - Math.sqrt(index)) < 1e-9, `place ${index} as far out as the square root of ${index}`);
    const [lastEast, lastNorth] = spiralStep(index - 1);
    if (index > 1) {
      let turned = Math.atan2(north, east) - Math.atan2(lastNorth, lastEast);
      turned = ((turned % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      assert.ok(Math.abs(turned - GOLDEN_ANGLE) < 1e-9, `turned the golden angle from the one before (${turned})`);
    }
  }
  // However many there are, no two nearer than a step.
  const places = Array.from({ length: 300 }, (_, index) => spiralStep(index));
  let least = Infinity;
  for (let one = 0; one < places.length; one += 1) for (let other = one + 1; other < places.length; other += 1) least = Math.min(least, Math.hypot(places[one][0] - places[other][0], places[one][1] - places[other][1]));
  assert.ok(least >= 1 - 1e-9, `the nearest two a step apart (${least})`);
  assert.ok(Math.abs(GOLDEN_ANGLE - (137.50776405 * Math.PI) / 180) < 1e-9);
});

test("formations given a way drawn from where the drag began join it where they stand, and never walk back to its start", () => {
  // The war room's Move sends the way from where the drag began (GameUI/forcesRoom.jsx): that place is among the
  // formations picked out. Each had got to none of the way's places, and one well along it walked back to the first.
  // (Before the railway, so that a day takes nobody to the next place on the way.)
  const kit = worldOf({ layout: ["AAAAAA", "AAAAAA", "AAAAAA"], legend, step: 1, era: 1 });
  const ahead = kit.stand("Aland", 1, 1);
  const beside = kit.stand("Aland", 1, 0, { north: 0.15 });
  const behind = kit.stand("Aland", 1, 0, { east: -0.45 });
  const via = [kit.place(1, 0), kit.place(1, 3)];
  const to = kit.place(1, 5);
  const order = kit.order({ owner: "Aland", kind: "move", units: [ahead.id, beside.id, behind.id], to, via });
  const run = kit.begin();
  const at = (troop) => run.troops.find((entry) => entry.id === troop.id);
  const from = new Map([ahead, beside, behind].map((troop) => [troop.id, [troop.lng, troop.lat]]));
  run.step();
  const live = run.orders.find((entry) => entry.id === order.id);
  assert.equal(live.passed[ahead.id], 1, "one past the drag's start is counted past it");
  assert.equal(live.passed[beside.id], 1, "and one beside it");
  assert.equal(live.passed[behind.id] ?? 0, 0, "one behind it still goes by it");
  const km = (one, other) => kmBetween(one[0], one[1], other[0], other[1], run.atlas.measure);
  for (const troop of [ahead, beside]) {
    const now = [at(troop).lng, at(troop).lat];
    assert.ok(km(now, via[1]) < km(from.get(troop.id), via[1]) - 1, `${troop.id} went on toward the next place, not back`);
    assert.ok(now[0] >= from.get(troop.id)[0] - 1e-9, `${troop.id} did not step back west`);
  }
});

test("a place drawn over the water is taken at the nearest land: a way across a bay is gone along, a formation's place past a coast is stood at", () => {
  const water = { A: "Aland" };
  {
    const kit = worldOf({ layout: ["AA~AA", "AA~AA", "AAAAA"], legend: water });
    const troop = kit.stand("Aland", 0, 0);
    kit.order({ owner: "Aland", kind: "move", units: [troop.id], to: kit.place(0, 4), via: [kit.place(0, 1), kit.place(0, 2), kit.place(0, 3)] });
    const out = kit.run(10);
    assert.equal(out.forces.orders[0].state, "done", "the way over the bay is no reason to stop");
  }
  {
    const kit = worldOf({ layout: ["AA~AA", "AA~AA", "AAAAA"], legend: water });
    const troops = [0, 1, 2].map((col) => kit.stand("Aland", 2, col));
    const slots = { [troops[0].id]: kit.place(0, 1), [troops[1].id]: kit.place(0, 2), [troops[2].id]: kit.place(1, 2, 0.1) };
    kit.order({ owner: "Aland", kind: "hold", units: troops.map((troop) => troop.id), slots, path: [kit.place(0, 1), kit.place(0, 3)] });
    const out = kit.run(20);
    assert.equal(out.forces.orders[0].state, "standing", "every formation got to a place of its own on land");
    assert.equal(out.run.troops.filter((troop) => troop.stuck).length, 0, "nobody stuck at the shore");
  }
});

test("a take given to formations that take no ground is what they can do of it: an attack on the enemy there, which ends", () => {
  const unitTypes = [{ id: "raiders", name: "Raiders", base: "infantry", ground: 0 }];
  const kit = worldOf({ layout: ["AAB"], legend, wars: atWar });
  const raiders = [0, 1].map((at) => kit.stand("Aland", 0, 1, { north: (at - 0.5) * 0.1, unitType: "raiders", mode: "conquer" }));
  const enemy = kit.stand("Borduria", 0, 2, { mode: "defend" });
  const order = kit.order({ owner: "Aland", kind: "take", units: raiders.map((troop) => troop.id), regions: [kit.id(0, 2)] });
  const run = kit.begin({ unitTypes });
  run.step();
  const given = run.orders.find((entry) => entry.id === order.id);
  assert.equal(given.kind, "attack");
  assert.deepEqual(given.notes.map((entry) => entry.text), [ORDER_NOTE_TEXTS.takesNoGround], "and its notes say why");
  assert.ok(run.troops.filter((troop) => troop.owner === "Aland").every((troop) => troop.mode === "attack" && troop.task.prey?.id === enemy.id), "they go for the enemy there");
  // With nobody of the enemy's there, it is over.
  const empty = worldOf({ layout: ["AAB"], legend, wars: atWar });
  const alone = [0, 1].map((at) => empty.stand("Aland", 0, 1, { north: (at - 0.5) * 0.1, unitType: "raiders", mode: "conquer" }));
  const sent = empty.order({ owner: "Aland", kind: "take", units: alone.map((troop) => troop.id), regions: [empty.id(0, 2)] });
  const result = empty.run(5, { unitTypes });
  assert.equal(result.order(sent.id).state, "done");
});
