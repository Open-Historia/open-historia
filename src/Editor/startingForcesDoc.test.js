// Run: node --test src/Editor/startingForcesDoc.test.js
// The Workshop's starting forces and fronts (startingForcesDoc.js, frontsDoc.js): what it opens, edits and saves.
import test from "node:test";
import assert from "node:assert/strict";
import {
  findPlaced, freshPlacedId, newPlacedRow, placedByCountry, startingForcesForWorkshop, startingForcesOnMap, startingForcesStep,
  withArmyPatch, withNewArmy, withPlacedPatch, withPlacedRow, withPlacesMoved, withoutPlaced,
} from "./startingForcesDoc.js";
import {
  commandsOf, memberCountOf, memberRefusal, readingIndexes, withCommands, withFront, withMember, withMemberCount, withNewFront, withWar, withoutMember,
} from "./frontsDoc.js";
import { buildGameSeed } from "./exportPreset.js";
import { createDocument, openStoredDocument } from "./useMapDocument.js";
import { normalizeScenarioFronts } from "../runtime/fronts/scenarioFronts.js";
import { normalizeUnitTypes } from "../runtime/unitTypes.js";

const noRegions = { type: "FeatureCollection", features: [] };
const types = normalizeUnitTypes([
  { name: "Carrier", base: "naval", role: "carrier", carries: { what: "aircraft", count: 2 } },
  { name: "Deck strike", base: "air", role: "strike", basing: "deck" },
]);
const oldUnits = [
  { id: "u1", name: "1st Army", type: "infantry", ownerCode: "Aland", strength: 80, lng: 10, lat: 50 },
  { id: "ship", name: "Ark Royal", type: "naval", unitType: types[0].id, ownerCode: "Aland", strength: 100, lng: 12, lat: 50 },
  { id: "group", name: "Deck group", type: "air", unitType: types[1].id, ownerCode: "Aland", strength: 90, lng: 12, lat: 50, deck: "ship" },
];

test("a scenario opens in the Workshop with its old starting units as starting forces, a wing aboard the carrier it was put on", () => {
  const { startingForces, units } = startingForcesForWorkshop({ units: oldUnits, unitTypes: types });
  assert.deepEqual(units, []);
  assert.deepEqual(startingForces.formations.map((row) => row.name), ["1st Army"]);
  assert.deepEqual(startingForces.fleets.map((row) => [row.name, row.unitType]), [["Ark Royal", types[0].id]]);
  assert.deepEqual(startingForces.wings.map((row) => [row.name, row.carrier]), [["Deck group", "ship"]]);
  // A document of its own, which holds no unit types, keeps the types its units named.
  const stored = openStoredDocument({ ...createDocument(), units: oldUnits });
  assert.equal(stored.doc.startingForces.fleets[0].unitType, types[0].id);
  assert.deepEqual(stored.doc.units, []);
  // On the map, each as a unit of its arm's kind.
  assert.deepEqual(startingForcesOnMap(startingForces).map((row) => [row.id, row.type, row.list]), [["u1", "infantry", "formations"], ["ship", "naval", "fleets"], ["group", "air", "wings"]]);
});

test("placing, editing and deleting keep every reference whole, and each is one step on the map's undo stack", () => {
  let forces = startingForcesForWorkshop({ units: oldUnits, unitTypes: types }).startingForces;
  const set = (next) => { forces = next; };
  const id = freshPlacedId(forces, "formation");
  assert.ok(!findPlaced(forces, id));
  const row = newPlacedRow("formation", { id, lng: 11, lat: 50, owner: "Borduria" });
  const step = startingForcesStep(forces, set, (current) => withPlacedRow(current, "formation", row));
  assert.equal(forces.formations.length, 2);
  step.undo();
  assert.equal(forces.formations.length, 1);
  step.redo();
  // An army of Aland's: a Borduran formation is never put in it; the Aland formation is, and leaves it changing hands.
  const [withArmy, army] = withNewArmy(forces, { id: "a1", owner: "Aland", name: "First Army" });
  forces = withArmyPatch(withArmy, "a1", { general: "Haig" });
  assert.equal(withPlacedPatch(forces, id, { army: army.id }).formations[1].army, "");
  forces = withPlacedPatch(forces, "u1", { army: army.id, mode: "defend", works: 2 });
  assert.equal(forces.formations[0].army, "a1");
  assert.equal(withPlacedPatch(forces, "u1", { owner: "Borduria" }).formations[0].army, "");
  // A fleet put in port patrols nowhere; a carrier that changes hands takes no other owner's wings.
  assert.equal(withPlacedPatch(withPlacedPatch(forces, "ship", { patrol: true }), "ship", { at: "port" }).fleets[0].patrol, false);
  assert.equal(withPlacedPatch(forces, "ship", { owner: "Borduria" }).wings[0].carrier, "");
  // Deleted, nothing refers to it.
  assert.equal(withoutPlaced(forces, "ship").wings[0].carrier, "");
  assert.equal(withoutPlaced(forces, "a1").formations[0].army, "");
  assert.deepEqual(placedByCountry(forces).map((entry) => [entry.owner, entry.formations, entry.fleets, entry.wings, entry.armies]), [["Aland", 1, 1, 1, 1], ["Borduria", 1, 0, 0, 0]]);
  // Moved with the map's projection, every placed row.
  const moved = withPlacesMoved(forces, (rows) => rows.map((entry) => ({ ...entry, lng: entry.lng + 1 })));
  assert.deepEqual(moved.formations.map((entry) => entry.lng), [11, 12]);
  assert.equal(moved.armies, forces.armies);
});

test("the Workshop hands the game its starting forces and fronts: rows of a chosen owner, fronts with both sides named", () => {
  const forces = startingForcesForWorkshop({ units: oldUnits, unitTypes: types }).startingForces;
  const unowned = withPlacedRow(forces, "fleet", newPlacedRow("fleet", { id: "s9", lng: 5, lat: 5, owner: "" }));
  const fronts = [
    { name: "East", sides: [["Aland"], ["Borduria"]], war: true, troops: [0, 0], stance: ["hold", "hold"], generals: [["Foch"], []], armies: [["Army of the North"], []], counts: [{ Aland: 4 }, {}] },
    { name: "", sides: [["Aland"], []], war: true, troops: [0, 0], stance: ["hold", "hold"], generals: [[], []] },
  ];
  const { world } = buildGameSeed({ ...createDocument(), startingForces: unowned, scenarioFronts: fronts }, noRegions, {});
  assert.deepEqual(world.startingForces.fleets.map((row) => row.id), ["ship"], "a fleet with no owner yet is none of the game's");
  assert.deepEqual(world.units, []);
  assert.deepEqual(world.scenarioFronts.map((front) => front.name), ["East"]);
  assert.deepEqual(world.scenarioFronts[0].counts, [{ Aland: 4 }, {}]);
  assert.deepEqual(world.scenarioFronts[0].armies, [["Army of the North"], []]);
  // A document that places nothing hands none.
  assert.equal(buildGameSeed(createDocument(), noRegions, {}).world.startingForces, null);
});

test("fronts are edited where they stand: members on one side only, counts of their own, armies in order", () => {
  let fronts = withNewFront([]);
  fronts = withFront(fronts, 0, (front) => withMember(withMember(withMember(front, 0, "Aland"), 0, "Free Corps"), 1, "Borduria"));
  assert.equal(memberRefusal(fronts[0], 1, "aland"), "Already on this front.");
  assert.equal(withMember(fronts[0], 1, "Aland"), fronts[0]);
  fronts = withFront(fronts, 0, (front) => withMemberCount(front, 0, "Free Corps", 6));
  assert.equal(memberCountOf(fronts[0], 0, "free corps"), 6);
  // A fortified border has one country a side: refused while allies stand on one.
  assert.equal(withWar(fronts[0], false), null);
  const lone = withoutMember(fronts[0], 0, "Free Corps");
  assert.deepEqual(lone.counts[0], {}, "its count goes with it");
  assert.deepEqual(withWar({ ...lone, stance: ["advance", "hold"] }, false).stance, ["hold", "hold"]);
  fronts = withFront(fronts, 0, (front) => withCommands(front, 0, [{ general: "Foch", army: "" }, { general: "Haig", army: "Army of the North" }]));
  assert.deepEqual(commandsOf(fronts[0], 0), [{ general: "Foch", army: "" }, { general: "Haig", army: "Army of the North" }]);
  const read = normalizeScenarioFronts(fronts);
  assert.deepEqual(read[0].generals[0], ["Foch", "Haig"]);
  assert.deepEqual(read[0].armies[0], ["", "Army of the North"]);
  assert.deepEqual(read[0].counts, [{ "Free Corps": 6 }, {}]);
  // The game's reading leaves out a front with a side still empty: the tab finds each of its own in it.
  assert.deepEqual(readingIndexes([{ sides: [["A"], []] }, fronts[0]]), [-1, 0]);
});
