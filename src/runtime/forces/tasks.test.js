// Run: node --test src/runtime/forces/tasks.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { CONTACT_KM, FRONTAGE, TAKE_KM } from "./constants.js";
import { kmBetween } from "./globe.js";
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
  assert.ok(closest(run, mine) > 8, `nobody stands on another (${closest(run, mine).toFixed(1)} km)`);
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
    for (const troop of of(run, "Aland")) back = Math.min(back, troop.lng - west.get(troop.id));
    west = new Map(of(run, "Aland").map((troop) => [troop.id, troop.lng]));
  };
  for (let count = 0; count < 3; count += 1) day();
  // Three days in: three go abreast in front, and the others are behind them.
  const byLng = of(run, "Aland").sort((one, other) => other.lng - one.lng);
  const front = byLng.slice(0, 3);
  assert.ok(front[0].lng - front[2].lng < 0.1, `the three in front are abreast (${front.map((troop) => troop.lng.toFixed(2))})`);
  assert.ok(byLng.slice(3).every((troop) => troop.lng < front[2].lng - 0.25), "the rest are behind the line, not in it");
  for (let count = 0; count < 9; count += 1) day();
  assert.equal(run.orders.find((entry) => entry.id === order.id).state, "done");
  assert.deepEqual([1, 2, 3].map((col) => run.holders.holder(kit.region(0, col))), ["Aland", "Aland", "Aland"]);
  assert.ok(back > -0.01, `nobody was marched back to be behind another (${back.toFixed(3)})`);
  assert.ok(closest(run, of(run, "Aland")) > TAKE_KM[ERA], `they end spread out, not in a heap (${closest(run, of(run, "Aland")).toFixed(1)} km)`);
});
