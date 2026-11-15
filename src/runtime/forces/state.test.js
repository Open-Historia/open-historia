// Run: node --test src/runtime/forces/state.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "../gameState.js";
import { emptyForces, forcesForViewer, normalizeForces, renameInForces, withArmy, withFormation, withFormations, withOrder } from "./state.js";

const build = () => {
  let forces = emptyForces();
  let first;
  let second;
  let theirs;
  [forces, first] = withFormation(forces, { owner: "Aland", kind: "armor", lng: 20.5, lat: 51.5, stock: 8 });
  [forces, second] = withFormation(forces, { owner: "Aland", lng: 20.6, lat: 51.5 });
  [forces, theirs] = withFormation(forces, { owner: "Borduria", lng: 22, lat: 51.5 });
  let army;
  [forces, army] = withArmy(forces, { owner: "Aland", name: "1st Army", general: "General Orlov", units: [first.id, second.id] });
  let order;
  [forces, order] = withOrder(forces, { owner: "Aland", kind: "take", army: army.id, regions: ["B0-1"] }, { date: "1941-06-22" });
  let hold;
  [forces, hold] = withOrder(forces, { owner: "Borduria", kind: "hold", units: [theirs.id] }, { date: "1941-06-22" });
  return { forces, first, second, theirs, army, order, hold };
};

test("what a world keeps of its forces is read through its bounds, and read once", () => {
  const { forces, first, order } = build();
  const kept = JSON.parse(JSON.stringify(forces));
  const read = normalizeForces(kept);
  assert.deepEqual(read, forces);
  assert.equal(normalizeForces(read), read, "a record already read is handed back as it is");
  // Rubbish in a save is dropped, not kept: a formation with no owner, one off the map, an order of no kind.
  const dirty = normalizeForces({ ...kept, formations: [...kept.formations, { id: "f99", lng: 1, lat: 1 }, { id: "f98", owner: "Aland", lng: 1, lat: 200 }], orders: [...kept.orders, { id: "o99", owner: "Aland", kind: "conquer" }] });
  assert.equal(dirty.formations.length, 3);
  assert.equal(dirty.orders.length, 2);
  // A formation under an order that is gone is under none; ids go on from the highest ever used.
  const orphan = normalizeForces({ ...kept, orders: [] });
  assert.equal(orphan.formations.find((formation) => formation.id === first.id).order, "");
  assert.ok(orphan.next > Number(order.id.slice(1)));
  assert.deepEqual(normalizeForces(null), emptyForces());
});

test("many formations are added at once for a new game's armies", () => {
  const [forces, added] = withFormations(emptyForces(), Array.from({ length: 500 }, (_, index) => ({ owner: "Aland", lng: 20 + index / 1000, lat: 51 })));
  assert.equal(added.length, 500);
  assert.equal(new Set(forces.formations.map((formation) => formation.id)).size, 500);
  assert.equal(forces.next, 501);
});

test("the world's state keeps its forces, and a world that has none has an empty record", () => {
  const { forces } = build();
  const world = normalizeWorldState({ forces: JSON.parse(JSON.stringify(forces)) });
  assert.deepEqual(world.forces, forces);
  assert.deepEqual(normalizeWorldState({}).forces, emptyForces());
});

test("in a shared game everybody sees every formation, and only its owner its orders, armies and call-ups", () => {
  const { forces, first, theirs, army, order } = build();
  const seen = forcesForViewer({ ...forces, callups: [{ owner: "Aland", since: "1941-06-22", want: 5, raised: 1 }] }, "Borduria");
  assert.equal(seen.formations.length, 3);
  assert.equal(seen.formations.find((formation) => formation.id === first.id).order, "");
  assert.equal(seen.formations.find((formation) => formation.id === first.id).army, "");
  assert.equal(seen.formations.find((formation) => formation.id === theirs.id).order !== "", true);
  assert.deepEqual(seen.orders.map((entry) => entry.owner), ["Borduria"]);
  assert.deepEqual(seen.armies, []);
  assert.deepEqual(seen.callups, []);
  const own = forcesForViewer(forces, "Aland");
  assert.deepEqual(own.orders.map((entry) => entry.id), [order.id]);
  assert.deepEqual(own.armies.map((entry) => entry.id), [army.id]);
});

test("a country renamed keeps its army", () => {
  const { forces } = build();
  const renamed = renameInForces({ ...forces, taking: { "B0-1": { by: "Aland", share: 0.4 } } }, "Aland", "Greater Aland");
  assert.ok(renamed.formations.filter((formation) => formation.owner === "Greater Aland").length === 2);
  assert.ok(renamed.formations.every((formation) => formation.owner !== "Aland"));
  assert.equal(renamed.armies[0].owner, "Greater Aland");
  assert.equal(renamed.orders.find((order) => order.kind === "take").owner, "Greater Aland");
  assert.equal(renamed.taking["B0-1"].by, "Greater Aland");
  assert.equal(renamed.orders.find((order) => order.kind === "hold").owner, "Borduria");
});
