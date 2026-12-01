// Run: node --test src/runtime/forces/state.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "../gameState.js";
import { emptyForces, forcesForViewer, normalizeForces, renameInForces, viaOf, withArmy, withFormation, withFormations, withOrder, withoutPolityInForces } from "./state.js";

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
  // The ground taken is kept as bands, a region's oldest first, with the day the engine has reached; what cannot be a band is dropped.
  const ground = normalizeForces({ ...kept, clock: 41.2, claims: { "B0-1": [["Aland", 20.61234567, 51.5, 20.8, 51.5, 12.345, 3], ["", 1, 1, 1, 1, 5, 2], ["Aland", 1, 95, 1, 1, 5, 2], ["Aland", 1, 1, 1, 1, 0, 2], "junk"], "": [["Aland", 1, 1, 1, 1, 5, 2]] } });
  assert.equal(ground.clock, 41);
  assert.deepEqual(ground.claims, { "B0-1": [["Aland", 20.61235, 51.5, 20.8, 51.5, 12.35, 3]] });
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
  const renamed = renameInForces({ ...forces, claims: { "B0-1": [["Aland", 20.6, 51.5, 20.8, 51.5, 12, 3], ["Borduria", 20.9, 51.5, 20.9, 51.6, 8, 4]] } }, "Aland", "Greater Aland");
  assert.ok(renamed.formations.filter((formation) => formation.owner === "Greater Aland").length === 2);
  assert.ok(renamed.formations.every((formation) => formation.owner !== "Aland"));
  assert.equal(renamed.armies[0].owner, "Greater Aland");
  assert.equal(renamed.orders.find((order) => order.kind === "take").owner, "Greater Aland");
  assert.deepEqual(renamed.claims["B0-1"].map((band) => band[0]), ["Greater Aland", "Borduria"], "and the ground its troops have taken");
  assert.equal(renamed.orders.find((order) => order.kind === "hold").owner, "Borduria");
});

test("an order sent along a way drawn keeps the places on the way, and how far along it each of its formations has got", () => {
  const { forces, first, second, theirs } = build();
  const [kept, order] = withOrder(forces, { owner: "Aland", kind: "move", units: [first.id, second.id], to: [22, 50], via: [[20, 50], [20, 50], [21, 50.123456789], [21, 95], [22, 50]], passed: { [first.id]: 1, [second.id]: 9, [theirs.id]: 1 } }, { date: "d1" });
  assert.deepEqual(order.via, [[20, 50], [21, 50.12346]], "each place once running, rounded as places are; a place that is none and the end itself are dropped");
  assert.deepEqual(order.passed, { [first.id]: 1, [second.id]: 2 }, "its own formations only, none past the last place");
  const saved = normalizeForces(JSON.parse(JSON.stringify(kept))).orders.find((entry) => entry.id === order.id);
  assert.deepEqual([saved.via, saved.passed], [order.via, order.passed], "and kept through a save");
  const [, nowhere] = withOrder(forces, { owner: "Aland", kind: "move", units: [first.id], via: [[20, 50]] }, { date: "d1" });
  assert.equal("via" in nowhere, false, "a way that goes nowhere is none");
  assert.deepEqual(viaOf([[20, 50]], [20, 50]), null, "a way that is only its end has no places on it");
});

test("an order keeps each formation's own place in a formation drawn, for its own formations and no others", () => {
  const { forces, first, second, theirs } = build();
  const [kept, order] = withOrder(forces, { owner: "Aland", kind: "hold", units: [first.id, second.id], path: [[20, 50], [21, 50]], slots: { [first.id]: [20.123456789, 50], [second.id]: [21, 95], [theirs.id]: [21, 50] } }, { date: "d1" });
  assert.deepEqual(order.slots, { [first.id]: [20.12346, 50] }, "rounded as places are; a place that is none and another's formation are dropped");
  assert.deepEqual(normalizeForces(JSON.parse(JSON.stringify(kept))).orders.find((entry) => entry.id === order.id).slots, order.slots, "and kept through a save");
  const [, plain] = withOrder(forces, { owner: "Aland", kind: "hold", units: [first.id], slots: { [first.id]: "here" } }, { date: "d1" });
  assert.equal("slots" in plain, false, "an order with no place for anybody has none");
});

test("written down, each formation is a row, and a world read back has every formation as it was", () => {
  const [forces] = withFormations(emptyForces(), [
    { owner: "Aland", kind: "armor", lng: 20.5, lat: 51.5, stock: 8, mode: "station", works: 3 },
    { owner: "Borduria", kind: "infantry", lng: 21.25, lat: 50.75, strength: 61.5, tired: 0.25, name: "First Guards", unitType: "Guards", state: "fighting", dry: 2 },
    { owner: "Aland", lng: 20.75, lat: 51.25 },
  ]);
  const text = JSON.stringify({ world: { forces } });
  const written = JSON.parse(text).world.forces;
  assert.ok(written.formations.every(Array.isArray), "rows, not records");
  // What says nothing (at ease, ready, no name) is left off the end of a row.
  assert.deepEqual(written.formations[2], ["f3", "Aland", "infantry", 20.75, 51.25, 100, 0, 0, 0]);
  // (The formations, as rows against as records: what else the forces keep is written the same either way.)
  assert.ok(JSON.stringify(written.formations).length < JSON.stringify(forces.formations.map((formation) => ({ ...formation }))).length * 0.6);
  // Read back, by the world's own reading too: the same formations.
  assert.deepEqual(normalizeForces(written).formations, forces.formations);
  assert.deepEqual(normalizeWorldState({ forces: written }).forces.formations, forces.formations);
  // A save from before, its formations records, reads as it always did; and a shared game's view is rows too.
  assert.deepEqual(normalizeForces({ ...written, formations: forces.formations.map((formation) => ({ ...formation })) }).formations, forces.formations);
  assert.ok(JSON.parse(JSON.stringify(forcesForViewer(forces, "Aland"))).formations.every(Array.isArray));
  // A record handed in is read once: the map reads the world at every change of it.
  assert.equal(normalizeForces(written), normalizeForces(written));
});

// A world's ground is read whole: cut at a count of rows, the newest rows of a long war's ground were let go, and
// every region after them. (A run keeps within a room of its own: ground.js keepWithin.)
test("a world's ground is read whole, its newest rows and later regions with it", () => {
  const claims = {};
  for (let region = 0; region < 50; region += 1) {
    claims[`R${region}`] = Array.from({ length: 2700 }, (_, at) => ["Aland", 20 + at * 1e-4, 50, 20.001 + at * 1e-4, 50, 1, at]);
  }
  const read = normalizeForces({ claims, bases: Object.fromEntries(Object.keys(claims).map((id) => [id, "Borduria"])) });
  assert.equal(Object.keys(read.claims).length, 50);
  assert.ok(Object.values(read.claims).every((rows) => rows.length === 2700 && rows.at(-1)[6] === 2699), "the newest row of every region kept");
});

// An outline past what a world keeps of one (constants.js SHAPE_MOST) was let go whole as the world was read: a
// settled part of a region, a day's taking, all of it. It is made simpler, and its smallest pieces let go.
test("an outline past what a world keeps of one is made simpler and kept, never let go whole", () => {
  // A part 20 km across drawn with 30,000 corners, and a day's taking of 300 little squares and one large one.
  const ring = [];
  for (let at = 0; at < 30000; at += 1) {
    const turn = (at / 30000) * 2 * Math.PI;
    ring.push([20.5 + 0.14 * Math.cos(turn) + 1e-5 * (at % 3), 50.5 + 0.09 * Math.sin(turn)]);
  }
  ring.push(ring[0]);
  const square = (west, south, size) => [[[west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south]]];
  const many = [...Array.from({ length: 300 }, (_, at) => square(21 + at * 0.002, 50, 0.001)), square(22, 50, 0.3)];
  const packed = many.map((polygon) => polygon.map((one) => {
    const numbers = [];
    let x = 0;
    let y = 0;
    for (const [lng, lat] of one.slice(0, -1)) {
      numbers.push(Math.round(lng * 1e5) - x, Math.round(lat * 1e5) - y);
      x = Math.round(lng * 1e5);
      y = Math.round(lat * 1e5);
    }
    return numbers;
  }));
  const read = normalizeForces({
    claims: { R1: [["Cisland", "part", 3, [[ring]]], ["Aland", "day", 4, packed, [], []]] },
    bases: { R1: "Borduria" },
  });
  const [part, day] = read.claims.R1;
  assert.equal(part?.[1], "part", "the part is kept");
  const corners = part[3].flat(1).reduce((sum, one) => sum + one.length, 0);
  assert.ok(corners <= 12000 && corners > 50, `made simpler: ${corners} corners`);
  assert.equal(day?.[1], "day", "the day's taking is kept");
  assert.ok(day[3].length <= 200, `${day[3].length} polygons`);
  assert.ok(day[3].some((polygon) => polygon[0].length === 8 && Math.abs(polygon[0][2]) === 30000), "the largest of them among those kept");
});

// A country dissolved with no heir in a region: its ground there is the region's holder's. A row lies over the older
// rows of its region, so it is kept as the holder's, not let go: let go, ground it had taken from a third country would
// show through it as that country's again.
test("a dissolved country's ground in another's region is that region's holder's, over what it had taken from a third", () => {
  const part = (owner, west) => [owner, "part", 3, [[[[west, 50], [11, 50], [11, 51], [west, 51], [west, 50]]]]];
  const forces = normalizeForces({
    claims: { R2: [part("Cisland", 10), part("Ruritania", 10.5)] },
    bases: { R2: "Borduria" },
    shares: { R2: { Borduria: 0.5, Cisland: 0.25, Ruritania: 0.25 } },
  });
  const after = withoutPolityInForces(forces, "Ruritania", { holderOf: () => "Borduria" });
  assert.deepEqual(after.claims.R2.map((row) => row[0]), ["Cisland", "Borduria"], "its row is the holder's, laid over Cisland's as it was");
  assert.deepEqual(after.claims.R2[1][3], forces.claims.R2[1][3]);
  assert.deepEqual(after.shares.R2, { Borduria: 0.75, Cisland: 0.25 });
  // With nothing but its own ground there, the region is all its holder's: nothing is kept of it.
  const alone = withoutPolityInForces(normalizeForces({ claims: { R3: [part("Ruritania", 10)] }, bases: { R3: "Borduria" }, shares: { R3: { Borduria: 0.5, Ruritania: 0.5 } } }), "Ruritania", { holderOf: () => "Borduria" });
  assert.equal(alone.claims.R3, undefined);
});
