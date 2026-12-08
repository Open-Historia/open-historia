/*! Open Historia — forces: a save made before the forces engine loads and is moved over once: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/oldSave.test.js
//
// A save as the builds before the forces engine wrote one, made here from the repo's own built-in scenario
// (server/seed/default: its world and its real regions): armies and fleets in the world's list of units beside the
// air wings, their standing orders, and a war being fought on a battlefield. It must read as it was written, stay on
// its battlefields until its player moves it, be carried over once when he does, and never be carried over again.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { onOldBattlefields } from "../../Game/AI/frontsGate.js";
import { withTurnForces } from "../../Game/AI/forcesApply.js";
import { encodeTroops } from "../fronts/codec.js";
import { projectorOf } from "../fronts/frame.js";
import { normalizeWorldState } from "../gameState.js";
import { buildAtlas } from "./atlas.js";
import { beginForces } from "./begin.js";
import { normalizeForces } from "./state.js";

const seed = (file) => JSON.parse(fs.readFileSync(new URL(`../../../server/seed/default/${file}`, import.meta.url), "utf8"));

const LOW_COUNTRIES = ["Belgium", "Netherlands", "Luxembourg"];
const regions = seed("regions.geojson").features
  .filter((feature) => LOW_COUNTRIES.includes(feature.properties.owner))
  .map((feature) => ({ id: feature.properties.id, name: feature.properties.name, typeId: feature.properties.typeId, geometry: feature.geometry }));
const ownerOf = new Map(seed("regions.geojson").features.map((feature) => [feature.properties.id, feature.properties.owner]));
const atlas = buildAtlas(regions);
const middleOf = (owner, at = 0) => {
  const mine = atlas.regions.filter((region) => ownerOf.get(region.id) === owner);
  const region = mine[at % mine.length];
  return [region.lng ?? region.centre?.[0] ?? region.at?.[0], region.lat ?? region.centre?.[1] ?? region.at?.[1]];
};

// The save: the built-in scenario's own world, a few months in, as the old builds kept a war.
const oldSave = () => {
  const [bLng, bLat] = middleOf("Belgium");
  const [nLng, nLat] = middleOf("Netherlands");
  const frame = { lng0: 2.4, lat0: 53.6, cell: 0.05, cols: 110, rows: 90, km: 4 };
  const place = projectorOf(frame);
  const troop = (lng, lat, extra = {}) => {
    const [x, y] = place.toCell(lng, lat);
    return { x, y, strength: 100, kind: "infantry", owner: 0, named: false, dig: 0, state: "holding", ...extra };
  };
  return {
    ...seed("world.json"),
    wars: [{ id: "war-low", title: "The Low Countries War", status: "active", sideA: ["Belgium"], sideB: ["Netherlands"], startedDate: "2026-02-01" }],
    units: [
      { id: "u-be-1", name: "1st Belgian Division", type: "infantry", ownerCode: "Belgium", strength: 90, lng: bLng, lat: bLat, status: "engaged", committedTo: "Belgium - Netherlands front" },
      { id: "u-be-2", name: "Belgian Armoured Brigade", type: "armor", ownerCode: "Belgium", strength: 70, lng: bLng + 0.05, lat: bLat, status: "idle" },
      { id: "u-nl-1", name: "Royal Netherlands Corps", type: "infantry", ownerCode: "Netherlands", strength: 100, lng: nLng, lat: nLat, status: "idle" },
      { id: "u-nl-sea", name: "Netherlands Home Fleet", type: "naval", ownerCode: "Netherlands", strength: 80, lng: 4.2, lat: 53.1, status: "idle", posture: "patrol" },
      { id: "u-nl-air", name: "Netherlands Air Wing", type: "air", ownerCode: "Netherlands", strength: 60, lng: nLng, lat: nLat, status: "idle" },
    ],
    pendingUnitOrders: [
      { unitId: "u-nl-1", kind: "move", toLng: nLng + 0.1, toLat: nLat, issuedRound: 3 },
      { unitId: "u-nl-air", kind: "patrol", toLng: nLng, toLat: nLat, issuedRound: 3 },
    ],
    battlefields: [{
      v: 1,
      name: "Belgium - Netherlands front",
      status: "active",
      warId: "war-low",
      sides: [["Belgium"], ["Netherlands"]],
      frame,
      troops: [
        encodeTroops([troop(bLng, bLat, { named: true }), troop(bLng - 0.1, bLat + 0.05, { strength: 60, dig: 1 })]),
        encodeTroops([troop(nLng, nLat - 0.05, { strength: 85 })]),
      ],
    }],
  };
};

test("an old save reads as it was written: its war on its battlefield, its armies and fleets kept for the engine, its air wings on the map", () => {
  const world = normalizeWorldState(oldSave());
  assert.equal(world.battlefields.length, 1, "the battlefield is kept");
  assert.equal(onOldBattlefields(world), true, "and the game goes on being fought on it until its player moves it");
  assert.deepEqual(world.units.map((unit) => unit.id), ["u-nl-air"], "the world's own units are its air wings");
  assert.deepEqual(world.formerUnits.map((unit) => unit.id).sort(), ["u-be-1", "u-be-2", "u-nl-1", "u-nl-sea"], "armies and fleets are kept apart, none lost");
  assert.deepEqual(world.formerUnits.find((unit) => unit.id === "u-be-2"), { id: "u-be-2", name: "Belgian Armoured Brigade", type: "armor", ownerCode: "Belgium", strength: 70, lng: world.formerUnits.find((unit) => unit.id === "u-be-2").lng, lat: world.formerUnits.find((unit) => unit.id === "u-be-2").lat });
  assert.equal(normalizeForces(world.forces).formations.length, 0, "nothing is moved behind the player's back");
  // Read again (saved and loaded), it is the same world: nothing is carried over or lost by reading.
  const again = normalizeWorldState(JSON.parse(JSON.stringify(world)));
  assert.deepEqual(again.formerUnits, world.formerUnits);
  assert.deepEqual(again.units, world.units);
  assert.deepEqual(again.battlefields, world.battlefields);
});

test("moved over, an old save's armies become formations where they stood, once; its battlefields and old list are let go and never carried again", () => {
  const world = normalizeWorldState(oldSave());
  const holderOf = (region) => ownerOf.get(atlas.regions[region].id);
  const began = beginForces({ world, atlas, holderOf, weightOf: () => 1, era: 3, navies: true });
  // Every army of the old list and every troop of the battlefield that is not one of them, each where it stood.
  const named = (name) => began.forces.formations.find((formation) => formation.name === name);
  assert.ok(named("1st Belgian Division"), "a unit standing on the battlefield comes once, from the list");
  assert.equal(named("1st Belgian Division").strength, 90);
  assert.equal(named("Belgian Armoured Brigade").kind, "armor");
  assert.ok(named("Royal Netherlands Corps"));
  assert.equal(began.forces.formations.filter((formation) => formation.name === "1st Belgian Division").length, 1, "never twice");
  assert.ok(began.carried.taken >= 5, `the three units and the two unnamed troops of the battlefield (${began.carried.taken})`);
  assert.ok(began.forces.formations.every((formation) => atlas.regionAt(formation.lng, formation.lat) >= 0), "all on land of the map");
  assert.ok(began.forces.formations.every((formation) => LOW_COUNTRIES.includes(formation.owner)));
  // Its fleet is a fleet of the engine's, at sea or in a port of its own.
  assert.equal(began.forces.fleets.some((fleet) => fleet.owner === "Netherlands"), true);
  // The move lets the old engine's record go (gameplay.js maybeBeginForces `move`), and the save is the engine's.
  const moved = normalizeWorldState(withTurnForces(world, { forces: began.forces }));
  assert.deepEqual(moved.battlefields, []);
  assert.deepEqual(moved.formerUnits ?? [], [], "the old list is let go");
  assert.equal(onOldBattlefields(moved), false);
  assert.deepEqual(moved.units.map((unit) => unit.id), ["u-nl-air"], "the air wing is still the world's");
  assert.equal(moved.wars.find((war) => war.id === "war-low").status, "active", "the war goes on");
  assert.equal(normalizeForces(moved.forces).formations.length, began.forces.formations.length);
  // Saved and loaded, and the engine asked again: nothing more is carried over, nobody given a second army.
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(moved)));
  const again = beginForces({ world: loaded, atlas, holderOf, weightOf: () => 1, era: 3, navies: true });
  assert.deepEqual(again.carried, { taken: 0, left: 0 });
  assert.equal(again.raised, 0);
  assert.equal(again.forces.formations.length, began.forces.formations.length);
  assert.equal(again.forces.fleets.length, began.forces.fleets.length);
});
