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
