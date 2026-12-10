// Run: node --test src/runtime/startingForcesMigration.test.js
// A scenario's old list of starting units moved into its starting forces begins a game with the very same forces: the
// war engine's own opening (forces/begin.js beginForces), before and after, compared whole.
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "./gameState.js";
import { normalizeUnitTypes } from "./unitTypes.js";
import { startingForcesFromUnits, withUnitsMigrated } from "./startingForcesMigration.js";
import { beginForces } from "./forces/begin.js";
import { worldOf } from "./forces/testKit.js";

const legend = { A: "Aland", I: "Isla", B: "Borduria" };
const strait = () => ["AAB~~~~~~~II", "AAB~~~~~~~II", "AAA~~~~~~~II"];
const hit = (hits, power, reach = 0) => ({ hits, power, reach });
const unitTypes = normalizeUnitTypes([
  { name: "Guards", base: "infantry", attack: 1.4 },
  { name: "Cruiser", base: "naval", role: "capital", pace: 500, share: 1, weapons: [hit("ships", 1, 150)], sees: { ships: 300 } },
  { name: "Carrier", base: "naval", role: "carrier", pace: 500, weapons: [hit("aircraft", 0.5, 20)], carries: { what: "aircraft", count: 2 } },
  { name: "Fighter", base: "air", role: "fighter", range: 600, weapons: [hit("aircraft", 1.2)] },
  { name: "Deck strike", base: "air", role: "strike", range: 500, basing: "deck", weapons: [hit("ships", 1.6)] },
]);
const id = (name) => unitTypes.find((type) => type.name === name).id;

// A scenario's units of every kind, as the Workshop and the designer wrote them before.
const unitsOf = (map) => {
  const at = (row, col) => ({ lng: map.place(row, col)[0], lat: map.place(row, col)[1] });
  return [
    { id: "u1", name: "1st Army", type: "infantry", ownerCode: "Aland", strength: 80, ...at(0, 0), composition: "three corps", note: "kept nowhere" },
    { id: "u2", name: "Guards Corps", type: "infantry", unitType: id("Guards"), ownerCode: "Aland", strength: 100, ...at(1, 1) },
    { id: "u3", name: "Border Guns", type: "artillery", ownerCode: "Borduria", strength: 65, ...at(0, 2) },
    { id: "u4", name: "Home Fleet", type: "naval", unitType: id("Cruiser"), ownerCode: "Aland", strength: 70, ...at(1, 4), posture: "patrol" },
    { id: "u5", name: "Ark Royal", type: "naval", unitType: id("Carrier"), ownerCode: "Aland", strength: 100, ...at(2, 5) },
    { id: "u6", name: "Isla Squadron", type: "naval", ownerCode: "Isla", strength: 90, ...at(0, 8) },
    { id: "u7", name: "Deck group", type: "air", unitType: id("Deck strike"), ownerCode: "Aland", strength: 80, ...at(1, 0), deck: "u5" },
    { id: "u8", name: "1st Fighter Wing", type: "air", unitType: id("Fighter"), ownerCode: "Aland", strength: 90, ...at(0, 1), mission: "grounded" },
    { id: "u9", name: "Isla Air Arm", type: "air", ownerCode: "Isla", strength: 100, ...at(1, 10) },
    { id: "u10", name: "The Egg Cog", type: "naval", ownerCode: "Isla", strength: 100, ...at(2, 9), storyVessel: true },
  ];
};

const opening = (map, world, { navies = true, air = true } = {}) => {
  const holderOf = (region) => map.map.owners.get(map.atlas.regions[region].id) ?? "";
  return beginForces({ world: normalizeWorldState(world), atlas: map.atlas, holderOf, weightOf: () => 3, era: 2, navies, air, unitTypes });
};

test("a scenario's old units moved into its starting forces begin a game with exactly the same forces", () => {
  const map = worldOf({ layout: strait(), legend, step: 1 });
  const before = { units: unitsOf(map), unitTypes };
  const { world: after, moved } = withUnitsMigrated(before);
  assert.equal(moved, 9, "every land unit, ship and air unit moved; the story's ship stays the world's");
  assert.deepEqual(after.units.map((unit) => unit.id), ["u10"]);
  for (const arms of [{ navies: true, air: true }, { navies: false, air: true }, { navies: true, air: false }, { navies: false, air: false }]) {
    const old = opening(map, before, arms);
    const now = opening(map, after, arms);
    assert.deepEqual(now.forces, old.forces, `the same forces with navies ${arms.navies} and aircraft ${arms.air}`);
    assert.deepEqual(now.carried, old.carried);
    assert.equal(now.raised, old.raised);
  }
  // The carrier's air group is aboard it, and the fleet that was patrolling patrols.
  const { forces } = opening(map, after);
  const group = forces.wings.find((wing) => wing.name === "Deck group");
  assert.equal(forces.fleets.find((fleet) => fleet.id === group.deck)?.name, "Ark Royal");
  assert.equal(forces.fleets.find((fleet) => fleet.name === "Home Fleet").order?.kind, "patrol");
  assert.equal(forces.wings.find((wing) => wing.name === "1st Fighter Wing").mission?.kind, "grounded");
});

test("a moved unit keeps what the engine read of it, in the author's terms, and what nothing reads kept hidden as it was", () => {
  const map = worldOf({ layout: strait(), legend, step: 1 });
  const { startingForces, units } = startingForcesFromUnits(unitsOf(map), { unitTypes });
  assert.deepEqual(units.map((unit) => unit.id), ["u10"]);
  assert.deepEqual(startingForces.formations.map((row) => [row.id, row.owner, row.kind, row.unitType, row.name, row.strength, row.mode, row.works, row.army]), [
    ["u1", "Aland", "infantry", "", "1st Army", 80, "ease", 0, ""],
    ["u2", "Aland", "infantry", id("Guards"), "Guards Corps", 100, "ease", 0, ""],
    ["u3", "Borduria", "artillery", "", "Border Guns", 65, "ease", 0, ""],
  ]);
  assert.deepEqual(startingForces.fleets.map((row) => [row.id, row.at, row.patrol]), [["u4", "sea", true], ["u5", "sea", false], ["u6", "sea", false]]);
  assert.deepEqual(startingForces.wings.map((row) => [row.id, row.carrier, row.grounded]), [["u7", "u5", false], ["u8", "", true], ["u9", "", false]]);
  assert.deepEqual([startingForces.formations[0].composition, startingForces.formations[0].note], ["three corps", "kept nowhere"], "read by nothing, kept as written");
});

test("a scenario that already places starting forces keeps them, with the old units added after", () => {
  const map = worldOf({ layout: strait(), legend, step: 1 });
  const placed = { formations: [{ id: "f1", owner: "Borduria", kind: "armor", name: "Panzer Corps", strength: 100, lng: map.place(1, 2)[0], lat: map.place(1, 2)[1], mode: "defend", works: 2 }] };
  const { world } = withUnitsMigrated({ units: unitsOf(map).slice(0, 1), startingForces: placed, unitTypes });
  assert.deepEqual(world.startingForces.formations.map((row) => row.id), ["f1", "u1"]);
  assert.equal(world.startingForces.formations[0].mode, "defend");
  // And a world with no old units is the same world.
  const none = { units: [], startingForces: placed };
  assert.equal(withUnitsMigrated(none).world, none);
});
