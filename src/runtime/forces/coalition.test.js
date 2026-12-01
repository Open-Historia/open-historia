// Run: node --test src/runtime/forces/coalition.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { alliesRule, followersOf } from "./coalition.js";
import { readWar } from "./staff.js";
import { war, worldOf } from "./testKit.js";
import { runTurnForces } from "../../Game/AI/forcesTurn.js";

const legend = { A: "Aland", B: "Borduria", C: "Cisland", I: "Isla", N: "Neutralia" };
const readersOf = (kit) => ({ controllerOf: (id) => kit.map.owners.get(id) ?? "", sovereignOf: (id) => kit.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 0, militaryOf: () => null });

test("the members a lead member's word directs: its side's, nobody plays, told nothing of their own", () => {
  const wars = [war(["Aland", "Cisland", "Dacia", "Erebia"], "Borduria"), war("Borduria", ["Fennia", "Aland"]), { ...war(["Aland", "Gotland"], "Isla"), status: "ended" }];
  assert.deepEqual(followersOf(wars, "Aland", { played: new Set(["dacia"]), own: new Set(["erebia"]) }), ["Cisland"]);
  // Only the first named leads; and a war that has ended leads nobody.
  assert.deepEqual(followersOf(wars, "Cisland"), []);
  assert.deepEqual(followersOf(wars, "Borduria"), []);
  assert.deepEqual(followersOf(wars, "Fennia"), ["Aland"]);
});

test("a coalition's lead member's story order is carried out by its members nobody plays with none of their own", async () => {
  // Cisland stands behind Aland: it shares no border with Borduria.
  const kit = worldOf({ layout: ["CAAB"], legend, step: 1, wars: [war(["Aland", "Cisland"], "Borduria", { startedDate: "1941-06-01" })] });
  for (let at = 0; at < 3; at += 1) {
    kit.stand("Aland", 0, 1, { north: (at - 1) * 0.1 });
    kit.stand("Cisland", 0, 0, { north: (at - 1) * 0.1 });
  }
  kit.stand("Borduria", 0, 3);
  const turn = (lines) => runTurnForces({
    command: () => {},
    world: { forces: kit.forces, wars: kit.wars, fortifications: [], unitTypes: [] },
    atlas: kit.atlas,
    readers: readersOf(kit),
    fromDate: "1941-06-22",
    toDate: "1941-06-24",
    seed: "c|3|1941-06-22",
    events: [{ id: "e1", date: "1941-06-22", title: "The offensive", impacts: { forces: lines } }],
  });
  const sentBy = async (lines) => (await turn(lines)).forces.orders.filter((order) => order.kind === "take" && order.regions.includes(kit.id(0, 3))).map((order) => order.owner);
  const followed = await sentBy([`send~Aland~2~${kit.id(0, 3)}~take`]);
  assert.ok(followed.includes("Aland") && followed.includes("Cisland"), followed.join());
  // A member told something of its own goes by that.
  const own = await sentBy([`send~Aland~2~${kit.id(0, 3)}~take`, `send~Cisland~1~${kit.id(0, 0)}~hold`]);
  assert.deepEqual([...new Set(own)], ["Aland"]);
  // A member's word directs nobody.
  assert.deepEqual([...new Set(await sentBy([`send~Cisland~2~${kit.id(0, 3)}~take`]))], ["Cisland"]);
});

test("an ally with no border of its own with the enemy goes for him through its allies' ground, or across the sea", () => {
  // Cisland behind Aland: Borduria's region next to Aland's is a target to it.
  const behind = worldOf({ layout: ["CAAB"], legend, step: 1, wars: [war(["Aland", "Cisland"], "Borduria")] });
  behind.stand("Cisland", 0, 0);
  behind.stand("Borduria", 0, 3);
  const run = behind.begin();
  const targets = readWar(run, "Cisland").targets.map((target) => target.region);
  assert.deepEqual(targets, [behind.region(0, 3)]);
  // Alone at war with Borduria, Aland neutral and giving no leave: nothing of his reached overland.
  const alone = worldOf({ layout: ["CAAB"], legend: { ...legend, A: "Neutralia" }, step: 1, wars: [war("Cisland", "Borduria")] });
  alone.stand("Cisland", 0, 0);
  alone.stand("Borduria", 0, 3);
  assert.equal(readWar(alone.begin(), "Cisland").targets.some((target) => target.region === alone.region(0, 2)), false);
  // Overseas: Isla, Aland's ally, across the water from Borduria's coast.
  const overseas = worldOf({ layout: ["II~~BB", "II~~BB"], legend, step: 1, wars: [war(["Aland", "Isla"], "Borduria")] });
  overseas.stand("Isla", 0, 0);
  overseas.stand("Borduria", 0, 5);
  const shores = readWar(overseas.begin(), "Isla").targets.map((target) => target.region).sort((one, other) => one - other);
  assert.ok(shores.length > 0, "the enemy's coast is a target");
  assert.ok(shores.includes(overseas.region(0, 4)) && shores.includes(overseas.region(1, 4)), "nearest its army first");
});

test("the story is told of the player's allies nobody plays, and of what a lead member's line does", () => {
  const wars = [war(["Aland", "Cisland", "Dacia"], "Borduria")];
  const rule = alliesRule({ wars, player: "Aland", played: ["Aland", "Dacia"] });
  assert.ok(rule.startsWith("Allies of Aland nobody plays: Cisland."), rule);
  assert.ok(rule.includes("lead member"));
  assert.equal(alliesRule({ wars, player: "Borduria", played: ["Borduria"] }), "");
  assert.equal(alliesRule({ wars: [], player: "Aland" }), "");
});
