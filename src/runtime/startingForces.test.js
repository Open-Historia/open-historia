// Run: node --test src/runtime/startingForces.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { armsPlacedBy, normalizeStartingForces, startingForcesDraft, startingForcesRenamed } from "./startingForces.js";
import { normalizeUnitTypes } from "./unitTypes.js";
import { renamePolityInDocument, renamePolityInWorld } from "../../server/polityRename.js";

const types = normalizeUnitTypes([
  { name: "Guards", base: "infantry" },
  { name: "Cruiser", base: "naval", role: "capital" },
  { name: "Fighter", base: "air", role: "fighter" },
]);
const id = (name) => types.find((type) => type.name === name).id;

test("starting forces are read through their bounds, in the author's terms", () => {
  const read = normalizeStartingForces({
    formations: [
      { id: "f1", owner: " Aland ", unitType: id("Guards"), kind: "armor", name: "Guards", strength: 140, lng: 20, lat: 50, mode: "Defend", works: 9, army: "a1" },
      { id: "f1", owner: "Aland", kind: "cavalry", lng: 380, lat: 10, mode: "attack", army: "b1" },
      { id: "f3", owner: "", lng: 1, lat: 1 },
      { id: "f4", owner: "Aland", lng: 1, lat: 1, strength: 0 },
      { id: "f5", owner: "Aland", unitType: id("Cruiser"), lng: 1, lat: 1 },
    ],
    armies: [{ id: "a1", owner: "aland", name: "First Army", general: "Joffre" }, { id: "b1", owner: "Borduria" }],
    fleets: [{ id: "s1", owner: "Aland", unitType: id("Cruiser"), lng: 5, lat: 5, at: "port", patrol: true }, { id: "s2", owner: "Borduria", lng: 5, lat: 5, patrol: true }],
    wings: [{ id: "w1", owner: "Aland", unitType: id("Fighter"), lng: 1, lat: 1, carrier: "s1", grounded: true }, { id: "w2", owner: "Aland", lng: 1, lat: 1, carrier: "s2" }],
  }, { types });
  const [guards, other, plain] = read.formations;
  assert.deepEqual([guards.owner, guards.kind, guards.unitType, guards.strength, guards.mode, guards.works, guards.army], ["Aland", "infantry", id("Guards"), 100, "defend", 3, "a1"], "its kind is its type's base");
  assert.notEqual(other.id, "f1", "an id taken is given one of its own");
  assert.deepEqual([other.kind, other.lng, other.mode, other.army], ["infantry", 20, "ease", ""], "an army of another owner is let go");
  assert.equal(read.formations.length, 3, "nobody's and one of no strength are none");
  assert.deepEqual([plain.kind, plain.unitType], ["infantry", ""], "a sea type is no land formation's");
  assert.deepEqual(read.fleets.map((fleet) => [fleet.at, fleet.patrol]), [["port", false], ["sea", true]], "a fleet in port is on no patrol");
  assert.deepEqual(read.wings.map((wing) => [wing.carrier, wing.grounded]), [["s1", true], ["", false]], "a carrier of another owner's is none");
  assert.equal(normalizeStartingForces({ formations: [] }), null);
  assert.deepEqual(startingForcesDraft(null), { formations: [], armies: [], fleets: [], wings: [] });
  // The Workshop, which may not hold the types, keeps the one a row names.
  assert.equal(normalizeStartingForces({ formations: [{ owner: "Aland", unitType: "dragons", lng: 1, lat: 1 }] }, { keepTypes: true }).formations[0].unitType, "dragons");
  assert.deepEqual(Object.fromEntries(Object.entries(armsPlacedBy(read)).map(([arm, set]) => [arm, [...set]])), { land: ["aland"], sea: ["aland", "borduria"], air: ["aland"] });
});

test("a polity renamed takes its starting forces and its fronts' counts with it, in the world and in the Workshop's document", () => {
  const startingForces = { formations: [{ id: "f1", owner: "Aland", lng: 1, lat: 1 }, { id: "f2", owner: "Borduria", lng: 1, lat: 1 }], armies: [{ id: "a1", owner: "Aland" }], fleets: [], wings: [] };
  const scenarioFronts = [{ name: "East", sides: [["Aland"], ["Borduria"]], counts: [{ Aland: 4 }, {}] }];
  const world = renamePolityInWorld({ polityOverrides: { Aland: { name: "Aland" } }, startingForces, scenarioFronts }, "Aland", "New Aland").world;
  assert.deepEqual(world.startingForces.formations.map((row) => row.owner), ["New Aland", "Borduria"]);
  assert.equal(world.startingForces.armies[0].owner, "New Aland");
  assert.deepEqual(world.scenarioFronts[0].counts, [{ "New Aland": 4 }, {}]);
  const doc = renamePolityInDocument({ polities: { Aland: {} }, startingForces, scenarioFronts }, "Aland", "New Aland");
  assert.deepEqual(doc.startingForces.formations.map((row) => row.owner), ["New Aland", "Borduria"]);
  assert.deepEqual(doc.scenarioFronts[0].sides, [["New Aland"], ["Borduria"]]);
  // Removed: its rows go.
  assert.deepEqual(startingForcesRenamed(startingForces, "aland", "").formations.map((row) => row.id), ["f2"]);
});
