/*! Open Historia — forces: a day's marching, tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/march.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { war, worldOf } from "./testKit.js";

const worn = (line) => line.worn.reduce((sum, value) => sum + value, 0);

test("one barred by a fortified line and then called off stops assaulting it: what stopped a march is that day's", () => {
  const world = worldOf({ layout: ["ABB"], legend: { A: "Aland", B: "Borduria" }, wars: [war("Aland", "Borduria")] });
  const x = world.place(0, 1)[0] - 0.05;
  world.fortifications = [{ id: "wall-1", name: "the Line", owner: "Borduria", level: 5, points: [[x, 52.2], [x, 51.3]], breaches: [], wear: [] }];
  const stood = world.stand("Aland", 0, 0, { east: 0.3, mode: "attack" });
  const order = world.order({ owner: "Aland", kind: "move", units: [stood.id], to: world.place(0, 2) });
  const run = world.begin();
  const troop = run.troops.find((entry) => entry.id === stood.id);
  for (let day = 0; day < 40 && !troop.wall; day += 1) run.step();
  assert.ok(troop.wall, "it is barred by the line");
  // (Its order called off, as a player's cancel is: it has nowhere to go.)
  run.orders.find((entry) => entry.id === order.id).state = "stopped";
  troop.orderId = "";
  const before = { strength: troop.strength, worn: worn(run.lines[0]) };
  for (let day = 0; day < 20; day += 1) run.step();
  assert.equal(troop.wall, null);
  assert.equal(worn(run.lines[0]), before.worn, "the line is worn no more");
  assert.ok(troop.strength >= before.strength, `it pays for no assault: ${before.strength} -> ${troop.strength}`);
});

test("the chances a formation takes in its order (its own place, when it sets off) are drawn from the war's seed", () => {
  const set = (seed) => {
    const world = worldOf({ layout: ["AAAA"], legend: { A: "Aland" }, seed });
    const troops = [0, 1, 2].map((at) => world.stand("Aland", 0, 0, { north: (at - 1) * 0.1 }));
    world.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: world.place(0, 3) });
    const run = world.begin();
    run.step();
    return run.troops.map((troop) => [troop.wait, troop.task.goal]);
  };
  assert.deepEqual(set("one"), set("one"), "the same war, the same chances");
  assert.notDeepEqual(set("one"), set("two"), "another war's seed, other chances");
});

test("a way kept from an earlier day is found again where it has closed: peace made mid-march, it walks no further through the other's land", () => {
  const world = worldOf({ layout: ["ABBBBBA"], legend: { A: "Aland", B: "Borduria" }, wars: [war("Aland", "Borduria")] });
  const stood = world.stand("Aland", 0, 0, { east: 0.3, mode: "defend" });
  world.order({ owner: "Aland", kind: "move", units: [stood.id], to: world.place(0, 6) });
  const run = world.begin();
  const troop = run.troops.find((entry) => entry.id === stood.id);
  for (let day = 0; day < 3; day += 1) run.step();
  assert.ok(troop.route && troop.region === world.region(0, 2), "it is on its way through Borduria");
  run.setWars([]);
  const ahead = new Set([world.region(0, 3), world.region(0, 4), world.region(0, 5)]);
  for (let day = 0; day < 12; day += 1) {
    run.step();
    assert.ok(!ahead.has(troop.region), `day ${run.day}: it went on into ${run.atlas.regions[troop.region]?.name}`);
  }
  assert.deepEqual(run.incidents, [], "it trespassed on nobody");
});

test("what does not march is given no order that sends it anywhere, in a run as by a player, and one under such an order from before leaves it", () => {
  const types = [{ id: "fast-guard", name: "Fast guard", base: "garrison", speed: 5 }];
  const world = worldOf({ layout: ["AAAA"], legend: { A: "Aland" } });
  const guard = world.stand("Aland", 0, 0, { kind: "garrison", unitType: "fast-guard" });
  const foot = world.stand("Aland", 0, 0, { north: 0.1 });
  // (An order from an old save: the garrison sent across the map.)
  world.forces = { ...world.forces, formations: world.forces.formations.map((formation) => (formation.id === guard.id ? { ...formation, order: "o-old" } : formation)), orders: [...world.forces.orders, { id: "o-old", owner: "Aland", by: "player", kind: "move", units: [guard.id], to: world.place(0, 3), issued: "d0", state: "under-way", reason: "", closed: "" }] };
  const run = world.begin({ unitTypes: types });
  assert.equal(run.give({ owner: "Aland", by: "staff", kind: "move", units: [guard.id], to: world.place(0, 3) }), null, "a garrison alone is not sent");
  const both = run.give({ owner: "Aland", by: "staff", kind: "move", units: [guard.id, foot.id], to: world.place(0, 3) });
  assert.deepEqual(both.units, [foot.id], "among others it is left out");
  run.step();
  const old = run.orders.find((order) => order.id === "o-old");
  assert.equal(old.state, "stopped", "the old order with nobody left under it is closed");
});
