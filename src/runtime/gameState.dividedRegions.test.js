/*! Open Historia — a hand-over of one holder's part of a region held in parts © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/gameState.dividedRegions.test.js
//
// Needs node_modules: gameState.js reaches assets.js, which imports maplibre-gl.
//
// A region the forces engine left held in parts (runtime/dividedRegions.js): "region: Ohio, country: Canada" is
// Canada's part of it. A hand-over of that part (heldBy, the holder whose part it is) moves the part on the ground,
// which the forces engine does (forces/director.js); the records, which say one holder for the whole region, move
// only where it is the part of the region's holder in them.

import test from "node:test";
import assert from "node:assert/strict";
import { applyEventImpactsToWorld, normalizeEvents } from "./gameState.js";

const event = (impacts) => ({ date: "1914-03-01", title: "Hand-over", description: "test", impacts });
const divided = () => ({
  polityOverrides: {},
  regionOwnershipOverrides: { OHIO: "United States" },
  forces: { claims: { OHIO: [["Canada", "part", 3, [[[[-84, 41], [-83, 41], [-83, 42], [-84, 42], [-84, 41]]]]]] }, bases: { OHIO: "United States" }, shares: { OHIO: { "United States": 0.64, Canada: 0.36 } } },
});

test("a part that is not the region's holder's in the records moves on the ground, not in the records", () => {
  for (const impacts of [
    { regionControlOps: [{ op: "control", regionId: "OHIO", fromCode: "Canada", toCode: "Mexico", heldBy: "Canada", basis: "occupation" }] },
    { regionTransfers: [{ regionId: "OHIO", fromCode: "Canada", toCode: "Mexico", heldBy: "Canada", basis: "treaty" }] },
  ]) {
    const { world: next } = applyEventImpactsToWorld({ colors: {}, world: divided(), events: [event(impacts)] });
    assert.equal(next.regionOwnershipOverrides.OHIO, "United States", JSON.stringify(impacts));
    assert.equal(next.regionSovereigntyOverrides?.OHIO ?? "United States", "United States");
  }
});

test("the part of the region's holder in the records moves the records with it", () => {
  const { world: next } = applyEventImpactsToWorld({
    colors: {},
    world: divided(),
    events: [event({ regionControlOps: [{ op: "control", regionId: "OHIO", fromCode: "United States", toCode: "Mexico", heldBy: "United States", basis: "occupation" }] })],
  });
  assert.equal(next.regionOwnershipOverrides.OHIO, "Mexico");
});

test("a hand-over keeps the part it names when its event is read", () => {
  const [read] = normalizeEvents([event({
    regionControlOps: [{ op: "control", regionId: "OHIO", fromCode: "Canada", toCode: "Mexico", heldBy: "Canada", basis: "occupation" }],
    regionTransfers: [{ regionId: "OHIO", fromCode: "Canada", toCode: "Mexico", heldBy: "Canada", basis: "treaty" }],
  })]);
  assert.equal(read.impacts.regionControlOps[0].heldBy, "Canada");
  assert.equal(read.impacts.regionTransfers[0].heldBy, "Canada");
  const [plain] = normalizeEvents([event({ regionControlOps: [{ op: "control", regionId: "OHIO", fromCode: "Canada", toCode: "Mexico" }] })]);
  assert.equal("heldBy" in plain.impacts.regionControlOps[0], false, "an entry that names no part reads as it always did");
});

// A state dissolved (an event's dissolve, or in defeat: runtime/warEndings.js) leaves by one door, dissolvePolity. On
// the forces engine its formations go with it, and its ground goes as its land went: in a region of its that went to
// an heir, to that heir, the others keeping their parts; in another's region, back to that region's holder.
test("a dissolved state's armies and ground leave the forces map with it", async () => {
  const { dissolvePolity } = await import("./gameState.js");
  const part = (owner) => [owner, "part", 3, [[[[10, 50], [11, 50], [11, 51], [10, 50]]]]];
  const world = {
    polityOverrides: { Ruritania: { code: "Ruritania", name: "Ruritania", aliases: [], color: "", note: "" } },
    regionOwnershipOverrides: { R1: "Ruritania", R2: "Borduria" },
    regionSovereigntyOverrides: {},
    regionClaimants: {},
    forces: {
      formations: [{ id: "f1", owner: "Ruritania", lng: 10.5, lat: 50.5 }, { id: "f2", owner: "Borduria", lng: 12, lat: 50.5 }],
      claims: { R1: [part("Borduria")], R2: [part("Ruritania")] },
      bases: { R1: "Ruritania", R2: "Borduria" },
      shares: { R1: { Ruritania: 0.7, Borduria: 0.3 }, R2: { Borduria: 0.6, Ruritania: 0.4 } },
      spots: { R1: { Ruritania: [[10.2, 50.2]], Borduria: [[10.8, 50.8]] }, R2: { Borduria: [[12.2, 50.2]], Ruritania: [[11.8, 50.8]] } },
    },
  };
  assert.equal(dissolvePolity(world, "Ruritania", { heirOf: (id) => (id === "R1" ? "Aland" : "") }), true);
  assert.equal(world.regionOwnershipOverrides.R1, "Aland");
  assert.deepEqual(world.forces.formations.map((formation) => formation.id), ["f2"], "its armies leave with it");
  assert.deepEqual(world.forces.claims.R1.map((row) => row[0]), ["Borduria"], "Borduria keeps its part of the region that went to Aland");
  assert.equal(world.forces.bases.R1, "Aland", "laid over its heir now, not let go as a region handed over whole");
  assert.deepEqual(world.forces.shares.R1, { Aland: 0.7, Borduria: 0.3 });
  assert.deepEqual(Object.keys(world.forces.spots.R1).sort(), ["Aland", "Borduria"]);
  assert.equal(world.forces.claims.R2, undefined, "its part of Borduria's region is Borduria's again: the region whole");
  assert.equal(world.forces.shares.R2, undefined);
});
