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
import { readCells } from "./forces/tree/painted.js";

const event = (impacts) => ({ date: "1914-03-01", title: "Hand-over", description: "test", impacts });
// (Its ground as the ground tree's painted leaves, runtime/forces/tree/painted.js: Canada's part, a leaf.)
const divided = () => ({
  polityOverrides: {},
  regionOwnershipOverrides: { OHIO: "United States" },
  forces: { tree: { v: 1, names: ["Canada"], regions: { OHIO: { c: [0, 20], h: [0, 1] } } }, bases: { OHIO: "United States" }, shares: { OHIO: { "United States": 0.64, Canada: 0.36 } } },
});
// Who holds a region's painted leaves.
const holdersIn = (forces, id) => (forces.tree?.regions?.[id] ? readCells(forces.tree.regions[id], forces.tree.names).names : undefined);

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
  const world = {
    polityOverrides: { Ruritania: { code: "Ruritania", name: "Ruritania", aliases: [], color: "", note: "" } },
    regionOwnershipOverrides: { R1: "Ruritania", R2: "Borduria" },
    regionSovereigntyOverrides: {},
    regionClaimants: {},
    forces: {
      formations: [{ id: "f1", owner: "Ruritania", lng: 10.5, lat: 50.5 }, { id: "f2", owner: "Borduria", lng: 12, lat: 50.5 }],
      tree: { v: 1, names: ["Borduria", "Ruritania"], regions: { R1: { c: [0, 20], h: [0, 1] }, R2: { c: [4096, 20], h: [1, 1] } } },
      bases: { R1: "Ruritania", R2: "Borduria" },
      shares: { R1: { Ruritania: 0.7, Borduria: 0.3 }, R2: { Borduria: 0.6, Ruritania: 0.4 } },
      spots: { R1: { Ruritania: [[10.2, 50.2]], Borduria: [[10.8, 50.8]] }, R2: { Borduria: [[12.2, 50.2]], Ruritania: [[11.8, 50.8]] } },
    },
  };
  assert.equal(dissolvePolity(world, "Ruritania", { heirOf: (id) => (id === "R1" ? "Aland" : "") }), true);
  assert.equal(world.regionOwnershipOverrides.R1, "Aland");
  assert.deepEqual(world.forces.formations.map((formation) => formation.id), ["f2"], "its armies leave with it");
  assert.deepEqual(holdersIn(world.forces, "R1"), ["Borduria"], "Borduria keeps its part of the region that went to Aland");
  assert.equal(world.forces.bases.R1, "Aland", "laid over its heir now, not let go as a region handed over whole");
  assert.deepEqual(world.forces.shares.R1, { Aland: 0.7, Borduria: 0.3 });
  assert.deepEqual(Object.keys(world.forces.spots.R1).sort(), ["Aland", "Borduria"]);
  assert.equal(holdersIn(world.forces, "R2"), undefined, "its part of Borduria's region is Borduria's again: the region whole");
  assert.equal(world.forces.shares.R2, undefined);
});

// "fix the region-level readers" (the owner, 2026-11-24): a part handed over by anything but the forces engine's own
// run (a peace, a treaty's cession, an annexation) moves on the ground too, through the same door.
test("a part handed over outside the forces engine's run moves its ground, and a region all its holder's is whole again", () => {
  const moved = applyEventImpactsToWorld({ colors: {}, world: divided(), events: [event({ regionTransfers: [{ regionId: "OHIO", fromCode: "Canada", toCode: "Mexico", heldBy: "Canada", basis: "treaty" }] })] }).world;
  assert.deepEqual(holdersIn(moved.forces, "OHIO"), ["Mexico"]);
  assert.deepEqual(moved.forces.shares.OHIO, { "United States": 0.64, Mexico: 0.36 });
  assert.equal(moved.forces.bases.OHIO, "United States");
  // Given back to the region's holder: the region is whole.
  const back = applyEventImpactsToWorld({ colors: {}, world: divided(), events: [event({ regionControlOps: [{ op: "control", regionId: "OHIO", fromCode: "Canada", toCode: "United States", heldBy: "Canada", basis: "treaty" }] })] }).world;
  assert.equal(holdersIn(back.forces, "OHIO"), undefined);
  assert.equal(back.forces.shares?.OHIO, undefined);
  // The holder's own part, with the records: the ground is laid over the new holder, and the other part stands.
  const records = applyEventImpactsToWorld({ colors: {}, world: divided(), events: [event({ regionControlOps: [{ op: "control", regionId: "OHIO", fromCode: "United States", toCode: "Mexico", heldBy: "United States", basis: "occupation" }] })] }).world;
  assert.equal(records.forces.bases.OHIO, "Mexico");
  assert.deepEqual(records.forces.shares.OHIO, { Mexico: 0.64, Canada: 0.36 });
  // A part its giver no longer holds (the engine's run already moved it): nothing more moves.
  const already = divided();
  already.forces.tree.names = ["Mexico"];
  already.forces.shares.OHIO = { "United States": 0.64, Mexico: 0.36 };
  const again = applyEventImpactsToWorld({ colors: {}, world: already, events: [event({ regionTransfers: [{ regionId: "OHIO", fromCode: "Canada", toCode: "Mexico", heldBy: "Canada", basis: "treaty" }] })] }).world;
  assert.deepEqual(again.forces.shares.OHIO, { "United States": 0.64, Mexico: 0.36 });
});

test("a country that holds only parts of regions is not landless", async () => {
  const { isPolityLandless } = await import("./gameState.js");
  const world = { ...divided(), polityOverrides: { Canada: { code: "Canada", name: "Canada" } } };
  assert.equal(isPolityLandless(world, "Canada"), false);
  // Once the region is handed over whole in the records, the parts no longer stand.
  assert.equal(isPolityLandless({ ...world, regionOwnershipOverrides: { OHIO: "Mexico" } }, "Canada"), true);
});
