/*! Open Historia — forces: a day's marching, tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/march.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { war, worldOf } from "./testKit.js";
import { paceIn } from "./march.js";
import { kmBetween } from "./globe.js";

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

const openRoad = ({ kind = "armor", era = 3, defender = -1, take = false, country = false, seed = "adv0" } = {}) => {
  const world = worldOf({ layout: ["ABBBBBBBBB"], legend: { A: "Aland", B: "Borduria" },
    wars: [war("Aland", "Borduria")], players: ["Aland", "Borduria"], step: 0.6, era, seed });
  const unit = world.stand("Aland", 0, 0, { east: 0.37, mode: "attack", kind });
  if (defender > 0) world.stand("Borduria", 0, defender, { mode: "guard" });
  const regions = Array.from({ length: 9 }, (_, i) => world.id(0, i + 1));
  const front = country ? { shape: "border", shapeAt: "Borduria", target: "Borduria", by: "player" } : {};
  world.order({ owner: "Aland", units: [unit.id], ...front, ...(take ? { kind: "take", regions } : { kind: "move", to: world.place(0, 9) }) });
  const run = world.begin();
  const troop = run.troops.find(t => t.id === unit.id);
  run.step();
  return { world, run, troop };
};

test("a modern column uses road pace across empty ground, still needs supply and cannot charge through defenders", () => {
  for (const kind of ["infantry", "armor", "artillery"]) {
    const { world, run, troop } = openRoad({ kind });
    assert.ok(troop.moved > (kind === "armor" ? 70 : 36));
    assert.equal(troop.task.kind, "go");
    const ahead = world.region(0, 8);
    assert.ok(paceIn(run, troop, ahead) > 0);
    troop.stock = 0;
    assert.equal(paceIn(run, troop, ahead), 0);
    assert.equal(run.holders.holder(ahead), "Borduria");
    const stopped = openRoad({ kind, defender: 1 }).troop;
    assert.ok(stopped.wary && stopped.moved < 15);
  }
  assert.ok(openRoad({ era: 2 }).troop.moved < 44);
  const { troop } = openRoad({ defender: 3 });
  assert.ok(troop.wary && troop.region < 3, "slows on the approach, within the same day");
});

test("an empty lane can continue through its entry on the same day, within the assigned region", () => {
  const { run, troop } = openRoad({ take: true, country: true, seed: "adv3" });
  run.step();
  const { goal, then, regions } = troop.task;
  assert.equal(then?.length, 1);
  assert.ok(regions.has(goal[2]));
  assert.equal(then[0][2], goal[2]);
  assert.ok(kmBetween(troop.lng, troop.lat, goal[0], goal[1], run.atlas.measure) > 8);
  assert.ok(troop.moved < 100);
  assert.equal(run.orders[0].passed[troop.id], 1);
  assert.deepEqual(run.orders[0].slots[troop.id], then[0].slice(0, 2));
  run.step();
  assert.equal(run.orders[0].passed?.[troop.id], undefined, "a new day has its own bends");
  const blocked = openRoad({ take: true, seed: "adv3", defender: 1 });
  assert.equal(blocked.troop.task.then, undefined);
  assert.ok(blocked.troop.wary);
});

test("reloading a crossing over a mapped headland is not a landing or an incursion", async () => {
  const { borderRelations } = await import("./activeFighting.js");
  const { readGround, bodyReport } = await import("./report.js");
  const { normalizeForces } = await import("./state.js");
  const owner = "Aland", host = "Borduria";
  const kit = worldOf({ layout: ["AA~~~~~", "AA~~~BB", "AA~~~~~"], legend: { A: owner, B: host }, players: [owner] });
  const soldier = kit.stand(owner, 1, 5, { east: -0.49, mode: "conquer", state: "at-sea" });
  kit.forces = normalizeForces(JSON.parse(JSON.stringify(kit.forces)));
  assert.equal(kit.forces.formations[0].state, "at-sea");
  const ground = readGround(kit.input());
  const world = { forces: kit.forces, wars: [] };
  assert.equal(borderRelations(world, ground).hostile(owner, host), false);
  assert.deepEqual(bodyReport(ground, [soldier], world).regions, []);
  const run = kit.begin();
  assert.equal(run.troops[0].region, -1, "the route may graze the coast but the formation is still at sea");
  run.step();
  run.step();
  assert.deepEqual(run.result().incursions, []);
  assert.equal(run.holders.holder(kit.region(1, 5)), host);
  assert.equal(run.ground.shareOf(kit.region(1, 5), name => name === owner), 0);
});
