/*! Open Historia — regions held in parts, in whole percentages: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/dividedRegions.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { divisionOf, divisionText, divisionsOf, landAmount, landIn, landShares, markHandedParts, partOf, sharesHeld, wholePercents } from "./dividedRegions.js";

const world = (shares, { bases = {}, spots = {} } = {}) => ({ forces: { shares, bases, spots } });

// "Ohio 64% United States 36% Canada" (the owner, 2026-11-16): whole numbers, adding up to 100.
test("shares are told in whole percentages that add up to 100, the largest first", () => {
  assert.deepEqual(wholePercents({ Canada: 0.3567, "United States": 0.6433 }).map((part) => [part.name, part.percent]), [["United States", 64], ["Canada", 36]]);
  const thirds = wholePercents({ A: 1 / 3, B: 1 / 3, C: 1 / 3 });
  assert.equal(thirds.reduce((sum, part) => sum + part.percent, 0), 100);
  assert.deepEqual(thirds.map((part) => part.percent), [34, 33, 33]);
  // Largest remainder: 49.6 and 49.6 and 0.8 come to 50, 49 and 1, never 101.
  assert.deepEqual(wholePercents({ A: 0.496, B: 0.496, C: 0.008 }).map((part) => part.percent), [50, 49, 1]);
  assert.deepEqual(wholePercents({ A: 0.998, B: 0.002 }).map((part) => part.name), ["A"], "a sliver that comes to 0% is left out");
  assert.deepEqual(wholePercents(null), []);
});

test("a region is held in parts while it is held over the holder its ground was laid over", () => {
  const split = { "United States": 0.64, Canada: 0.36 };
  const held = world({ "USA.36_1": split }, { bases: { "USA.36_1": "United States" }, spots: { "USA.36_1": { Canada: [[-83.5, 41.6], [-84.1, 41.2]], "United States": [[-82.9, 40.0]] } } });
  const division = divisionOf(held, "USA.36_1", "United States");
  assert.deepEqual(division.parts.map((part) => `${part.name} ${part.percent}%`), ["United States 64%", "Canada 36%"]);
  assert.deepEqual(partOf(division, "canada").spots, [[-83.5, 41.6], [-84.1, 41.2]], "each part with the places deep inside it");
  assert.equal(divisionText("Ohio", division), "Ohio: United States 64%, Canada 36%");
  // Handed over whole in the records since (a treaty, the editor): whole.
  assert.equal(divisionOf(held, "USA.36_1", "Canada"), null);
  assert.equal(sharesHeld(held, "USA.36_1", "Canada"), null);
  // Its holder now not known to the caller: the one its ground was laid over.
  assert.ok(divisionOf(held, "USA.36_1", ""));
  // One holder with all but a sliver of it is not held in parts.
  assert.equal(divisionOf(world({ X: { A: 0.999, B: 0.001 } }), "X", "A"), null);
  assert.equal(divisionOf({}, "X", "A"), null);
  assert.deepEqual([...divisionsOf(held, () => "United States").keys()], ["USA.36_1"]);
  assert.equal(partOf(division, "USA", (one, other) => [one, other].every((name) => ["usa", "united states"].includes(name.toLowerCase()))).name, "United States", "a name is one polity as the caller says");
});

// A hand-over of a region held in parts moves one holder's part: the one the country said after the region names,
// else the side it is from.
test("a hand-over of a region held in parts names the part it moves", () => {
  const held = world({ OH: { "United States": 0.64, Canada: 0.36 } }, { bases: { OH: "United States" } });
  const holderOf = () => "United States";
  const entries = [
    { op: "control", regionId: "OH", fromCode: "Canada", toCode: "United States" },
    { op: "control", regionId: "OH", fromCode: "Mexico", toCode: "United States", __partHolder: "Canada" },
    { op: "control", regionId: "OH", fromCode: "United States", toCode: "Canada" },
    { op: "control", regionId: "OH", fromCode: "Mexico", toCode: "Canada" },
    { op: "contest", regionId: "OH", fromCode: "Canada", actorCode: "Mexico" },
    { regionId: "OH", fromCode: "Canada", toCode: "Mexico" },
    { op: "control", regionId: "OTHER", fromCode: "Canada", toCode: "Mexico" },
  ];
  markHandedParts(entries, held, { holderOf });
  assert.deepEqual(entries.map((entry) => entry.heldBy ?? ""), ["Canada", "Canada", "United States", "", "", "Canada", ""]);
  assert.ok(entries.every((entry) => !("__partHolder" in entry)));
  // Run again on what it made (a previewed entry applied): the same.
  markHandedParts(entries, held, { holderOf });
  assert.deepEqual(entries.map((entry) => entry.heldBy ?? ""), ["Canada", "Canada", "United States", "", "", "Canada", ""]);
  // Once the region is whole again, nothing is a part.
  markHandedParts(entries, held, { holderOf: () => "Canada" });
  assert.ok(entries.every((entry) => !entry.heldBy));
});

// A country holding 40% of Ohio holds four tenths of a region, and the record holder six: read once a pass.
test("land is counted as the engine owns it: each holder of a region held in parts by its share", () => {
  const held = world({ OH: { "United States": 0.6, Canada: 0.39 }, ON: { Canada: 0.8, "United States": 0.2 } }, { bases: { OH: "United States", ON: "Canada" } });
  const land = landShares(held, (id) => ({ OH: "United States", ON: "United States" })[id]);
  // Ontario was handed over whole in the records since: whole again, not here.
  assert.deepEqual([...land.keys()], ["OH"]);
  const ohio = landIn(land, "OH", "United States");
  assert.deepEqual(ohio.map((part) => [part.name, Math.round(part.share * 1000) / 1000, part.percent]), [["United States", 0.606, 61], ["Canada", 0.394, 39]], "shares add up to the whole region");
  assert.deepEqual(landIn(land, "ON", "United States"), [{ name: "United States", share: 1, percent: 100 }], "a region not held in parts counts whole for its holder");
  assert.deepEqual(landIn(land, "XX", ""), [], "nobody's region counts for nobody");
  // The common case: no region held in parts, nothing read.
  assert.equal(landShares({ regionOwnershipOverrides: { OH: "United States" } }).size, 0);
  assert.equal(landShares(null).size, 0);
  assert.equal(landAmount(12.4 + 0.35), 12.8);
  assert.equal(landAmount(3), 3);
});
