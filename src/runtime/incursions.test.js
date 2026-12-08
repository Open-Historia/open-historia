/*! Open Historia — ground taken in peace: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/incursions.test.js
//
// "annexing a region or taking territory shouldnt by default start war, that should be something the ai is asked if
// they declare war because of it" (the owner, 2026-11-26).

import test from "node:test";
import assert from "node:assert/strict";
import { INCURSIONS_KEPT, annexationsOf, atWarIn, incursionsFromForces, incursionsToTell, normalizeIncursions, peacefulHandOvers, withIncursions } from "./incursions.js";

const WAR = { id: "war-1", status: "active", sideA: ["Aland"], sideB: ["Borduria"] };

test("an incursion the forces engine made is kept as the turn's record: who, on whom, how, what, from when", () => {
  const made = [{ by: "Aland", on: "Neutralia", date: "1914-04-02", regions: ["Ontario"], taken: ["Ontario"] }, { by: "", on: "Nobody" }];
  assert.deepEqual(incursionsFromForces(made, { round: 3 }), [{ by: "Aland", on: "Neutralia", how: "troops", regions: ["Ontario"], taken: ["Ontario"], date: "1914-04-02", round: 3 }]);
  assert.deepEqual(normalizeIncursions([{ by: "Aland", on: "aland" }, null, "x"]), [], "nobody makes an incursion on itself");
  assert.equal(normalizeIncursions(Array.from({ length: INCURSIONS_KEPT + 5 }, (_, index) => ({ by: "Aland", on: "Neutralia", round: index + 1 }))).length, INCURSIONS_KEPT);
});

test("a region a turn's events handed from a country to another it is at peace with is an annexation; a war's, a new country's and the engine's are not", () => {
  const regions = [
    { id: "n1", name: "Ontario" },
    { id: "n2", name: "Quebec" },
    { id: "b1", name: "Bordurian March" },
    { id: "n3", name: "Yukon" },
    { id: "n4", name: "Nunavut" },
    { id: "n5", name: "" },
  ];
  const before = { n1: "Neutralia", n2: "Neutralia", b1: "Borduria", n3: "Neutralia", n4: "Neutralia", n5: "Neutralia", a1: "Aland" };
  const after = { n1: "Aland", n2: "Aland", b1: "Aland", n3: "Free Yukon", n4: "Aland", n5: "Aland" };
  const found = annexationsOf({
    regions: [...regions, { id: "a1", name: "Alandia" }],
    before: (region) => before[region.id] ?? "",
    after: (region) => after[region.id] ?? before[region.id] ?? "",
    wars: [WAR],
    skip: new Set(["n4"]),
    date: "1914-05-01",
    round: 4,
  });
  assert.deepEqual(found, [{ by: "Aland", on: "Neutralia", how: "annexed", regions: ["Ontario", "Quebec"], taken: ["Ontario", "Quebec"], date: "1914-05-01", round: 4 }]);
});

test("a region handed over by consent (a treaty, a sale, a cession, a union, independence) is no annexation; one taken by force is", () => {
  const events = [
    { id: "e1", impacts: { regionTransfers: [{ regionId: "n1", fromCode: "Neutralia", toCode: "Aland", basis: "treaty" }] } },
    { id: "e2", impacts: { regionControlOps: [{ op: "control", regionId: "n2", fromCode: "Neutralia", toCode: "Aland", basis: "annexation" }] } },
    { id: "e3", impacts: { regionTransfers: [{ wholeCountry: true, fromCode: "Smallia", toCode: "Aland", basis: "unification" }] } },
  ];
  const peaceful = peacefulHandOvers(events);
  assert.deepEqual([...peaceful.regions], ["n1"]);
  assert.deepEqual([...peaceful.pairs], ["aland|smallia"]);
  const regions = [{ id: "n1", name: "Ontario" }, { id: "n2", name: "Quebec" }, { id: "s1", name: "Smallshire" }, { id: "a1", name: "Alandia" }];
  const before = { n1: "Neutralia", n2: "Neutralia", s1: "Smallia", a1: "Aland" };
  const found = annexationsOf({ regions, before: (region) => before[region.id] ?? "", after: (region) => (region.id === "a1" ? "Aland" : "Aland"), wars: [], peaceful, date: "1914-05-01", round: 4 });
  assert.deepEqual(found.map((entry) => [entry.by, entry.on, entry.regions]), [["Aland", "Neutralia", ["Quebec"]]]);
});

test("the skip after a turn is told what that turn recorded, between two still at peace, and nothing touches the wars", () => {
  const world = { wars: [WAR], incursions: [] };
  const kept = withIncursions(world, [
    { by: "Aland", on: "Neutralia", how: "troops", regions: ["Ontario"], date: "1914-04-02", round: 3 },
    { by: "Aland", on: "Borduria", how: "troops", regions: ["Bordurian March"], date: "1914-04-02", round: 3 },
  ]);
  assert.equal(kept.wars, world.wars, "no war begins of it");
  assert.equal(withIncursions(world, []), world);
  assert.deepEqual(incursionsToTell(kept, { round: 3 }).map((entry) => entry.on), ["Neutralia"], "one at war already is the war's");
  assert.deepEqual(incursionsToTell(kept, { round: 4 }), [], "told once, by the skip after it");
  // Gone to war over it since: nothing left to ask.
  const fought = { ...kept, wars: [...kept.wars, { id: "war-2", status: "active", sideA: ["Aland"], sideB: ["Neutralia"] }] };
  assert.deepEqual(incursionsToTell(fought, { round: 3 }), []);
  assert.equal(atWarIn([{ ...WAR, status: "ended" }], "Aland", "Borduria"), false);
});
