// Run: node --test src/Game/AI/forcesTroopTypes.test.js
//
// A scenario's own troop types in a time skip on the forces engine (runtime/forces/troopTypes.js): the model is told
// them and the formations of them by their names, never the ids they are kept by, and a land unit it spawns of one is
// raised as a formation of it.
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { forcesLiveBlock } from "./forcesApply.js";
import { landSpawnsAsOrders, runTurnForces } from "./forcesTurn.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria", { startedDate: "1941-06-01" })];
const UNIT_TYPES = [
  { id: "storm-troops", name: "Storm Troops", base: "infantry", attack: 2, ground: 1.5, owners: ["Aland"] },
  { id: "field-guns", name: "Field Guns", base: "artillery", ground: 0 },
  { id: "dragon", name: "Dragon", base: "air" },
];

test("a land unit the model spawns of one of the scenario's types is raised as a formation of that type", () => {
  const [event] = landSpawnsAsOrders([{ id: "e1", impacts: { unitOps: [
    { op: "spawn", unit: { ownerCode: "Aland", type: "infantry", unitType: "Storm Troops", lng: 21.5, lat: 51.5 } },
    { op: "spawn", unit: { ownerCode: "Aland", type: "infantry" } },
    { op: "spawn", unit: { ownerCode: "Aland", type: "air", unitType: "Dragon" } },
  ] } }]);
  assert.deepEqual(event.impacts.forces, ["raise~Aland~1~[21.5, 51.5]~Storm Troops", "raise~Aland~1"]);
  assert.equal(event.impacts.unitOps.length, 1, "the air unit stays the world's");
});

test("the [Forces] block tells the scenario's troop types, and the formations of them, by their names", async () => {
  const kit = worldOf({ layout: ["ABB", "ABB"], legend, wars: atWar });
  const troops = [kit.stand("Aland", 0, 0, { north: 0.1, unitType: "storm-troops" }), kit.stand("Aland", 0, 0, { north: -0.1, unitType: "storm-troops" }), kit.stand("Aland", 1, 0, { unitType: "field-guns" })];
  kit.stand("Borduria", 1, 2);
  kit.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 1)] });
  const cities = [{ name: "Brod", lng: kit.place(0, 1)[0], lat: kit.place(0, 1)[1], population: 400000, capital: true }];
  const readers = { controllerOf: (id) => kit.map.owners.get(id) ?? "", sovereignOf: (id) => kit.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 0, militaryOf: () => null };
  const world = { forces: kit.forces, wars: atWar, fortifications: [], unitTypes: UNIT_TYPES };
  const result = await runTurnForces({ world, atlas: kit.atlas, cities, readers, fromDate: "1941-06-22", toDate: "1941-07-22", seed: "s", era: 2, players: ["Aland", "Borduria"] });
  assert.equal(result.forces.formations.filter((formation) => formation.unitType === "storm-troops").length, 2, "they keep their type through the period");
  const block = forcesLiveBlock({ fromDate: "1941-06-22", toDate: "1941-07-22", days: 30, result }, { world, atlas: kit.atlas, cities, readers, player: "Aland" });
  assert.match(block, /This scenario's own troop types: a raise may be all of one, its name after the place \(raise~Germany~4~city: Berlin~Storm Troops; with no place: raise~Germany~4~~Storm Troops\)/);
  assert.match(block, /- Storm Troops: infantry; attacks twice as hard, is as tough and moves as fast as an ordinary infantry unit; it takes ground 1\.5 times as broad; fielded only by Aland/);
  assert.match(block, /- Field Guns: artillery; .*; it takes no ground; any country may field it/);
  assert.doesNotMatch(block, /Dragon/, "an air type is no troop type");
  assert.match(block, /Of them, of this scenario's troop types: Aland 2 Storm Troops, 1 Field Guns\./);
  assert.doesNotMatch(block, /storm-troops|field-guns/, "never an id");
  // Without any, nothing is said of them.
  const plain = forcesLiveBlock({ fromDate: "1941-06-22", toDate: "1941-07-22", days: 30, result }, { world: { ...world, unitTypes: [] }, atlas: kit.atlas, cities, readers, player: "Aland" });
  assert.doesNotMatch(plain, /troop types/);
});
