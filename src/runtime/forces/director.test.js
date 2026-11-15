// Run: node --test src/runtime/forces/director.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { DRIVE_LEAST, DRIVE_TILT } from "./director.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria", N: "Neutralia" };
const atWar = [war("Aland", "Borduria")];
const steps = (run, days) => {
  for (let day = 0; day < days; day += 1) run.step();
};
const share = (run, region, name) => run.ground.sharesOf(region).get(name.toLowerCase())?.share ?? 0;

test("what the story says of the ground is so on its day and not before: the country's troops fight their way there", () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  // Aland's army is at home, at ease, and nobody has ordered it anywhere. Borduria holds the region, dug in.
  const troops = [0.2, 0, -0.2].map((north) => kit.stand("Aland", 0, 0, { north }));
  const defender = kit.stand("Borduria", 0, 1, { mode: "defend" });
  const region = kit.region(0, 1);
  const run = kit.begin({ script: [{ day: 14, regionId: kit.id(0, 1), land: "Aland" }] });
  steps(run, 13);
  // The days before lead up to it: the story sent them, they are conquering, and the border has moved.
  const order = run.orders.find((entry) => entry.by === "story");
  assert.deepEqual([order.kind, order.owner, order.regions], ["take", "Aland", [kit.id(0, 1)]]);
  assert.ok(order.troops.length >= DRIVE_LEAST);
  assert.ok(troops.some((troop) => run.troops.find((other) => other.id === troop.id).mode === "conquer"));
  assert.ok(share(run, region, "Aland") > 0.3, `most of the way there the day before (${share(run, region, "Aland")})`);
  assert.equal(run.holders.holder(region), "Borduria", "but it is not handed over before its day, however much of it is taken");
  // On the day it is so, whatever was left to do.
  steps(run, 2);
  assert.equal(run.holders.holder(region), "Aland");
  assert.equal(run.ground.has(region), false, "all of it");
  assert.deepEqual(run.flips, [], "the story's own event tells it: the engine reports no change of hands of its own");
  const there = run.troops.find((troop) => troop.id === defender.id);
  assert.ok(there.gone || there.out || there.region !== region, "and the other side's formation has given way");
  assert.ok(DRIVE_TILT > 1);
  // The same again is the same.
  const again = kit.begin({ script: [{ day: 14, regionId: kit.id(0, 1), land: "Aland" }] });
  steps(again, 15);
  assert.deepEqual(again.result().forces.formations, run.result().forces.formations);
});

test("a region the story keeps is not lost before its day, and what was taken of it is given up", () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  const takers = [0.2, -0.2].map((north) => kit.stand("Aland", 0, 0, { north }));
  kit.order({ owner: "Aland", kind: "take", units: takers.map((troop) => troop.id), regions: [kit.id(0, 1)] });
  const region = kit.region(0, 1);
  // Left to itself the region falls in days (ground.test.js). The story says it is Borduria's on the tenth day.
  const run = kit.begin({ script: [{ day: 10, regionId: kit.id(0, 1), land: "Borduria" }] });
  steps(run, 9);
  assert.ok(share(run, region, "Aland") > 0.8, "Aland's troops have overrun it");
  assert.equal(run.holders.holder(region), "Borduria", "and still it has not changed hands");
  steps(run, 2);
  assert.equal(run.holders.holder(region), "Borduria");
  assert.equal(run.ground.has(region), false, "what was taken of it is given up");
  assert.equal(run.flips.length, 0);
  // And it stays so for the rest of the period: the order to take it is stopped, and says why; those sent
  // are out of it and take nothing more of it.
  steps(run, 6);
  assert.equal(run.holders.holder(region), "Borduria");
  assert.equal(run.ground.has(region), false, "nothing of it is taken again");
  const order = run.orders.find((entry) => entry.kind === "take");
  assert.equal(order.state, "stopped");
  assert.match(order.reason, /is Borduria's by what has just happened there/);
  for (const taker of takers) assert.notEqual(run.troops.find((troop) => troop.id === taker.id).region, region, "they have fallen back out of it");
  assert.equal(run.flips.length, 0);
});

test("what the story has settled stands for the rest of the period: nobody at war with its holder takes ground of it or marches into it", () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  [0.2, 0, -0.2].forEach((north) => kit.stand("Aland", 0, 0, { north }));
  const guard = kit.stand("Borduria", 0, 2, { mode: "defend" });
  const region = kit.region(0, 1);
  const run = kit.begin({ script: [{ day: 6, regionId: kit.id(0, 1), land: "Aland" }] });
  steps(run, 8);
  assert.equal(run.holders.holder(region), "Aland");
  assert.deepEqual(run.driven.get(region), { to: "Aland", settled: true });
  // Borduria sends its formation to take the region back, and then only to march into it: neither is done.
  const take = run.give({ owner: "Borduria", by: "player", kind: "take", units: [guard.id], regions: [kit.id(0, 1)] });
  steps(run, 2);
  assert.equal(run.orders.find((entry) => entry.id === take.id).state, "stopped");
  assert.match(run.orders.find((entry) => entry.id === take.id).reason, /is Aland's by what has just happened there/);
  run.give({ owner: "Borduria", by: "player", kind: "move", units: [guard.id], to: kit.place(0, 1) });
  steps(run, 12);
  const there = run.troops.find((troop) => troop.id === guard.id);
  assert.notEqual(there.region, region, "it has not gone into the region");
  assert.equal(run.ground.has(region), false);
  assert.equal(run.holders.holder(region), "Aland");
  // A region the story has not spoken of is as open as ever to the same formation.
  assert.equal(run.driven.has(kit.region(0, 0)), false);
});

test("all the land of a country in one line of the script, and its army lays down its arms where it has nowhere left to go", () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  [0.2, 0, -0.2].forEach((north) => kit.stand("Aland", 0, 0, { north }));
  const last = kit.stand("Borduria", 0, 2, { mode: "defend" });
  const run = kit.begin({ script: [{ day: 12, from: "Borduria", land: "Aland" }] });
  steps(run, 14);
  assert.deepEqual([run.holders.holder(kit.region(0, 1)), run.holders.holder(kit.region(0, 2))], ["Aland", "Aland"]);
  assert.equal(run.troops.find((troop) => troop.id === last.id).fate, "surrendered");
});

test("a country somebody plays is not ordered about by the script, and a region handed over in peace waits for its day", () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  const mine = kit.stand("Aland", 0, 0);
  const run = kit.begin({ players: ["Aland"], script: [{ day: 8, regionId: kit.id(0, 1), land: "Aland" }] });
  steps(run, 7);
  assert.equal(run.orders.length, 0, "the player commands his own");
  assert.equal(run.troops.find((troop) => troop.id === mine.id).lng, mine.lng);
  assert.equal(run.holders.holder(kit.region(0, 1)), "Borduria");
  steps(run, 2);
  assert.equal(run.holders.holder(kit.region(0, 1)), "Aland", "the region is his on the date all the same");
  // A cession between countries not at war: nothing marches, and it is so on its day.
  const peace = worldOf({ layout: ["ANN"], legend });
  peace.stand("Aland", 0, 0);
  const quiet = peace.begin({ script: [{ day: 5, regionId: peace.id(0, 1), land: "Aland" }] });
  steps(quiet, 4);
  assert.equal(quiet.orders.length, 0);
  assert.equal(quiet.holders.holder(peace.region(0, 1)), "Neutralia");
  steps(quiet, 2);
  assert.equal(quiet.holders.holder(peace.region(0, 1)), "Aland");
});
