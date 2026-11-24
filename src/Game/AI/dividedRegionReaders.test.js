/*! Open Historia — the readers of regions held in parts: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/dividedRegionReaders.test.js
//
// "fix the region-level readers" (the owner, 2026-11-24): a region the forces engine left held in parts
// (runtime/dividedRegions.js) is ground each of its holders owns. What the model looks up, and the war it is told
// of, count those parts, not only the regions the records give a country whole.

import test from "node:test";
import assert from "node:assert/strict";

import { buildLookupContext, executeLookup } from "./lookupTools.js";
import { describeWarStats } from "./warStatsPrompt.js";

const square = (west, south, size = 1) => ({
  type: "Polygon",
  coordinates: [[[west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south]]],
});

const world = () => ({
  regionOwnershipOverrides: { r1: "Borduria", r2: "Borduria", r3: "Aland" },
  regionSovereigntyOverrides: {},
  polityOverrides: { Cisland: { code: "Cisland", name: "Cisland", status: "active" } },
  forces: { shares: { r1: { Borduria: 0.6, Cisland: 0.4 }, r2: { Borduria: 0.75, Aland: 0.25 } }, bases: { r1: "Borduria", r2: "Borduria" } },
  wars: [{ id: "w1", title: "The war", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }],
});

test("a power that holds only parts of regions is listed with them, and is not landless", () => {
  const context = buildLookupContext({
    regions: [
      { id: "r1", name: "Klow", owner: "Borduria", geometry: square(10, 50) },
      { id: "r2", name: "Wesk", owner: "Borduria", geometry: square(11, 50) },
      { id: "r3", name: "Dospad", owner: "Aland", geometry: square(12, 50) },
    ],
    world: world(),
  });
  const powers = executeLookup(context, "list_powers", {}).powers;
  const cisland = powers.find((power) => power.name === "Cisland");
  assert.deepEqual([cisland.regions, cisland.partsOfRegions, cisland.landless], [0, 1, undefined]);
  assert.equal(powers.find((power) => power.name === "Aland").partsOfRegions, 1);
  assert.deepEqual(executeLookup(context, "list_regions", { owner: "Cisland" }).partsOf, [{ name: "Klow", holder: "Borduria", percent: 40 }]);
  assert.equal(executeLookup(context, "power_info", { name: "Aland" }).partsOf, "Wesk 25%");
});

test("a war's ground counts the parts each side holds of the other's regions", () => {
  const aland = describeWarStats(world(), "Aland").join("\n");
  assert.match(aland, /it holds 0\.3 of the enemy's regions and the enemy holds 0 of its own/);
});
