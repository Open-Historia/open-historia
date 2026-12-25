// Run: node --test src/runtime/forces/operations.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { OPERATION_SHARE, carryOutOperations, readOperations } from "./operations.js";
import { normalizeForces } from "./state.js";
import { war, worldOf } from "./testKit.js";
import { runTurnForces } from "../../Game/AI/forcesTurn.js";
import { plainStaff } from "./staff.js";

const legend = { A: "Aland", B: "Borduria" };
const entry = (id, ownerCode, focus, extra = {}) => ({ id, name: `Operation ${id}`, kind: "operation", status: "active", ownerCode, focus: { lng: focus[0], lat: focus[1] }, ...extra });

// Aland (two columns) against Borduria (two columns), each with six formations at home.
const scene = () => {
  const world = worldOf({ layout: ["AABB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const aland = Array.from({ length: 6 }, (_, at) => world.stand("Aland", 0, 0, { north: (at - 2.5) * 0.08 }));
  const borduria = Array.from({ length: 6 }, (_, at) => world.stand("Borduria", 0, 3, { north: (at - 2.5) * 0.08 }));
  return { world, aland, borduria };
};

test("the Boards' operations that move troops: under way, at a place, run by no agent, believed by nobody", () => {
  const read = readOperations([
    entry("op-1", "Borduria", [21, 51.5], { approach: "encircle" }),
    entry("op-2", "Borduria", [21, 51.5], { status: "planning" }),
    entry("op-3", "Borduria", [21, 51.5], { kind: "project" }),
    entry("op-4", "Borduria", [21, 51.5], { linkedSpyIds: ["spy-1"] }),
    entry("op-5", "Borduria", [21, 51.5], { belief: true }),
    { ...entry("op-6", "Borduria", [0, 0]), focus: null },
    entry("op-7", "", [21, 51.5]),
    entry("op-8", "Aland", [22, 51.5], { approach: "nonsense" }),
  ]);
  assert.deepEqual(read.map((operation) => [operation.id, operation.owner, operation.approach]), [["op-1", "Borduria", "encircle"], ["op-8", "Aland", "advance"]]);
  assert.deepEqual(read[0].focus, [21, 51.5]);
});

test("an operation on the enemy's ground sends a country's nearest formations to take it, once, and is called off when it ends", () => {
  const { world, borduria } = scene();
  const run = world.begin({ players: ["Aland"] });
  const focus = world.place(0, 1);
  const operations = readOperations([entry("op-1", "Borduria", focus, { approach: "spearhead" })]);
  const sent = carryOutOperations(run, operations, { played: new Set(["aland"]) });
  assert.deepEqual(sent, ["op-1"]);
  const given = run.orders.filter((order) => order.operation === "op-1");
  assert.ok(given.length > 0);
  // The story's door: its staff does not take them back for its own plans; and to take Aland's region.
  assert.ok(given.every((order) => order.by === "story" && order.owner === "Borduria"));
  assert.ok(given.some((order) => order.kind === "take" && order.regions.includes(world.id(0, 1))));
  const troops = new Set(given.flatMap((order) => order.troops.map((troop) => troop.id)));
  assert.ok(troops.size >= 2 && troops.size <= Math.ceil(borduria.length * OPERATION_SHARE), `${troops.size} sent`);
  // Sent once: the next turn sends nobody more for it.
  const before = run.orders.length;
  assert.deepEqual(carryOutOperations(run, operations, { sent, played: new Set(["aland"]) }), ["op-1"]);
  assert.equal(run.orders.length, before);
  // Over: what it gave is called off, and it is no longer kept as sent.
  assert.deepEqual(carryOutOperations(run, [], { sent }), []);
  assert.ok(given.every((order) => order.state === "stopped" && order.reason === "the operation was called off"));
  assert.ok(given.every((order) => order.troops.every((troop) => troop.orderId !== order.id)));
});

test("a player's operation is carried out by his own orders, with formations he has given none", () => {
  const { world, aland } = scene();
  // Two of Aland's already under his own order.
  world.order({ owner: "Aland", by: "player", kind: "hold", units: [aland[0].id, aland[1].id] });
  const run = world.begin({ players: ["Aland"] });
  carryOutOperations(run, readOperations([entry("op-a", "Aland", world.place(0, 2))]), { played: new Set(["aland"]) });
  const given = run.orders.filter((order) => order.operation === "op-a");
  assert.ok(given.length > 0 && given.every((order) => order.by === "player"));
  const moved = new Set(given.flatMap((order) => order.troops.map((troop) => troop.id)));
  assert.equal(moved.has(aland[0].id) || moved.has(aland[1].id), false, "what he ordered by hand is left to his order");
});

test("an operation on a country's own ground holds the border there", () => {
  const { world } = scene();
  const run = world.begin({ players: [] });
  carryOutOperations(run, readOperations([entry("op-d", "Borduria", world.place(0, 2))]), {});
  const given = run.orders.filter((order) => order.operation === "op-d");
  assert.ok(given.length > 0);
  assert.ok(given.every((order) => ["hold", "dig", "move"].includes(order.kind)), given.map((order) => order.kind).join());
});

test("a turn's run carries the Boards' operations out on its first day and keeps which were sent", async () => {
  const { world } = scene();
  const operations = readOperations([entry("op-1", "Borduria", world.place(0, 1))]);
  const result = await runTurnForces({
    command: plainStaff,
    world: { forces: world.forces, wars: world.wars, fortifications: [], unitTypes: [] },
    atlas: world.atlas,
    readers: { controllerOf: (id) => world.map.owners.get(id) ?? "", sovereignOf: (id) => world.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 0, militaryOf: () => null },
    fromDate: "1941-06-22",
    toDate: "1941-06-25",
    seed: "c|2|1941-06-22",
    players: ["Aland"],
    operations,
  });
  assert.deepEqual(result.forces.sent, ["op-1"]);
  assert.ok(result.forces.orders.some((order) => order.operation === "op-1"));
  // Kept as the world keeps forces.
  assert.deepEqual(normalizeForces(JSON.parse(JSON.stringify(result.forces))).sent, ["op-1"]);
  // A shared game's governments are not sent which of the Boards' operations were.
  const { forcesForViewer } = await import("./state.js");
  assert.equal(forcesForViewer(result.forces, "Aland").sent, undefined);
});
