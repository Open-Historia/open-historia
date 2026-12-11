/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */
// Run: node --test src/Editor/seaAirMarks.test.js
//
// The designer's sea and air marks (warGeographyDoc.js): harbours and areas of
// water (world.warSettings.seaMarks) and airfields (world.warSettings.airfields),
// placed with the War panel's Sea and air tab. They live in the scenario's
// war settings, so the Workshop opens with the world's settings whole, changes
// only their marks, and hands them back whole; and an air unit put on a ship's
// deck keeps the ship's id to the game.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildGameSeed } from "./exportPreset.js";
import { createDocument } from "./useMapDocument.js";
import { addRowStep, removeRowStep } from "./documentUndo.js";
import { airfieldsOf, normalizeWarSettings, seaMarksOf } from "../runtime/warSettings.js";
import {
  HARBOUR_MARK_KM,
  SEA_AIR_KINDS,
  WATER_MARK_KM,
  newSeaAirMark,
  patchSeaAirRow,
  seaAirKindOf,
  seaAirListOf,
  warGeographyForGame,
  warGeographyOf,
  warGeographyWorldPatch,
  warSettingsForDocument,
  warSettingsForGame,
  withSeaAirList,
  seasForDocument,
  seasForGame,
} from "./warGeographyDoc.js";
import { declaredSeas } from "../Game/AI/placement.js";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const noRegions = { type: "FeatureCollection", features: [] };

// The document's war settings behind a functional setter, as useMapDocument.js keeps them.
const holder = (warSettings) => {
  const state = { warSettings };
  const setter = (list) => (update) => { state.warSettings = withSeaAirList(state.warSettings, list, update); };
  return { state, setSeaMarks: setter("seaMarks"), setAirfields: setter("airfields") };
};

const scenarioWorld = () => ({
  warSettings: {
    mechanics: { weather: false },
    era: 2,
    arms: "carrier-age",
    seaMarks: [{ lng: 4.9, lat: 52.37, km: 15, water: true }, { lng: 10, lat: 60, km: 400, water: false }],
    airfields: [{ lng: 5, lat: 50, name: "Field 7" }, { lng: 6, lat: 51, off: true }],
  },
});

test("each kind the tool places is the mark the game reads", () => {
  const at = { lng: 12.345678, lat: -45.678912 };
  assert.deepEqual(newSeaAirMark("a", "harbour", at), { id: "a", lng: 12.3457, lat: -45.6789, km: HARBOUR_MARK_KM, water: true });
  assert.deepEqual(newSeaAirMark("b", "no-harbour", at), { id: "b", lng: 12.3457, lat: -45.6789, km: HARBOUR_MARK_KM, water: false });
  assert.deepEqual(newSeaAirMark("c", "water", at, 320), { id: "c", lng: 12.3457, lat: -45.6789, km: 320, water: true });
  assert.deepEqual(newSeaAirMark("d", "not-water", at), { id: "d", lng: 12.3457, lat: -45.6789, km: WATER_MARK_KM, water: false });
  assert.deepEqual(newSeaAirMark("e", "airfield", at), { id: "e", lng: 12.3457, lat: -45.6789 });
  assert.deepEqual(newSeaAirMark("f", "no-airfield", at), { id: "f", lng: 12.3457, lat: -45.6789, off: true });
  // Each is read back as the kind it was placed as.
  for (const [id, kind] of [["a", "harbour"], ["b", "no-harbour"], ["c", "water"], ["d", "not-water"], ["e", "airfield"], ["f", "no-airfield"]]) {
    const row = newSeaAirMark(id, kind, at, 320);
    assert.equal(seaAirKindOf(SEA_AIR_KINDS[kind].list, row), kind, kind);
  }
  // A size past the world's bounds is held to them; none is the default area's.
  assert.equal(newSeaAirMark("g", "water", at, 99999).km, 3000);
  assert.equal(newSeaAirMark("h", "water", at, "").km, WATER_MARK_KM);
});

test("the panel's edits: a size, water or not, a name, an airfield taken away and given back", () => {
  const mark = newSeaAirMark("a", "harbour", { lng: 1, lat: 2 });
  assert.equal(patchSeaAirRow(mark, { km: 250 }).km, 250);
  assert.equal(patchSeaAirRow(mark, { water: false }).water, false);
  const field = newSeaAirMark("b", "airfield", { lng: 1, lat: 2 });
  assert.equal(patchSeaAirRow(field, { name: "North Field" }).name, "North Field");
  assert.ok(!("name" in patchSeaAirRow({ ...field, name: "x" }, { name: "" })), "an emptied name is taken out");
  const off = patchSeaAirRow(field, { off: true });
  assert.equal(off.off, true);
  assert.ok(!("off" in patchSeaAirRow(off, { off: undefined })), "given back, it adds an airfield again");
});

test("placing and removing a mark are undo steps on the war settings, which keep everything else", () => {
  const doc = holder(warGeographyOf(scenarioWorld()).warSettings);
  const before = doc.state.warSettings;
  assert.equal(seaAirListOf(before, "seaMarks").length, 2);
  assert.ok(seaAirListOf(before, "seaMarks").every((row) => typeof row.id === "string" && row.id), "the document gives each mark an id");

  const placed = addRowStep(doc.setAirfields, newSeaAirMark("airfield_new", "airfield", { lng: 7, lat: 52 }));
  assert.equal(seaAirListOf(doc.state.warSettings, "airfields").length, 3);
  assert.equal(doc.state.warSettings.era, 2, "the settings' other fields are left alone");
  placed.undo();
  assert.deepEqual(seaAirListOf(doc.state.warSettings, "airfields"), seaAirListOf(before, "airfields"));
  placed.redo();
  assert.equal(seaAirListOf(doc.state.warSettings, "airfields").length, 3);

  const id = seaAirListOf(doc.state.warSettings, "seaMarks")[0].id;
  const removed = removeRowStep(seaAirListOf(doc.state.warSettings, "seaMarks"), doc.setSeaMarks, id);
  assert.equal(seaAirListOf(doc.state.warSettings, "seaMarks").length, 1);
  removed.undo();
  assert.deepEqual(seaAirListOf(doc.state.warSettings, "seaMarks"), seaAirListOf(before, "seaMarks"), "undo puts it back where it was");

  // The last mark of a list taken out takes the list out.
  const one = holder(null);
  const step = addRowStep(one.setSeaMarks, newSeaAirMark("s", "harbour", { lng: 0, lat: 0 }));
  assert.deepEqual(Object.keys(one.state.warSettings), ["seaMarks"]);
  step.undo();
  assert.deepEqual(one.state.warSettings, {});
});

test("scenario to Workshop to scenario: the marks come back as the world keeps them, and the settings whole", () => {
  const world = scenarioWorld();
  // libraryBar.jsx openMapEditorFor hands the Workshop warGeographyOf(world); MapEditor.jsx puts it in the document.
  const initialMap = { name: "The Sea", ...warGeographyOf(world) };
  const doc = Object.assign(createDocument({ name: "The Sea" }), warGeographyOf(initialMap));
  const { state, setSeaMarks } = holder(doc.warSettings);
  addRowStep(setSeaMarks, newSeaAirMark("sea_x", "water", { lng: 20, lat: 40 }, 600));

  const seed = buildGameSeed({ ...doc, warSettings: state.warSettings }, noRegions, {});
  assert.ok(seed.world.warSettings, "the save writes the settings");
  assert.equal(seed.world.warSettings.era, 2);
  assert.equal(seed.world.warSettings.arms, "carrier-age");
  assert.deepEqual(seed.world.warSettings.mechanics, { weather: false });
  assert.ok(seed.world.warSettings.seaMarks.every((row) => !("id" in row)), "without the document's ids");
  assert.deepEqual(seed.world.warSettings.seaMarks.at(-1), { lng: 20, lat: 40, km: 600, water: true });
  assert.deepEqual(seed.world.warSettings.airfields, world.warSettings.airfields);

  // libraryBar.jsx writeMapToScenario: the settings the save carries replace the world's.
  const saved = { ...world, era: "kept", ...warGeographyWorldPatch(seed.world) };
  assert.equal(seaMarksOf(saved).length, 3);
  assert.deepEqual(airfieldsOf(saved), world.warSettings.airfields);
  assert.equal(normalizeWarSettings(saved.warSettings).era, 2);

  // Opened again, it is the same document.
  const again = warGeographyOf(saved).warSettings;
  assert.deepEqual(warSettingsForGame(again), seed.world.warSettings);
});

test("a map that never had war settings or marks writes none, and leaves the world's alone", () => {
  const seed = buildGameSeed(createDocument(), noRegions, {});
  assert.ok(!("warSettings" in seed.world));
  assert.deepEqual(warGeographyWorldPatch(seed.world).warSettings, undefined);
  assert.equal(warSettingsForDocument(undefined), null);
  assert.equal(warSettingsForGame(null), null);
  // Settings with no marks come back with none.
  assert.deepEqual(warSettingsForDocument({ era: 1 }), { era: 1 });
  assert.deepEqual(warGeographyForGame({ warSettings: { era: 1 } }, noRegions).warSettings, { era: 1 });
});

test("ids the document gave are kept, and two the same are told apart", () => {
  const kept = warSettingsForDocument({ seaMarks: [{ id: "x", lng: 1, lat: 1, km: 15 }, { id: "x", lng: 2, lat: 2, km: 15 }, { lng: "no", lat: 2 }] });
  assert.equal(kept.seaMarks.length, 2, "a mark with no place is dropped, as the game drops it");
  assert.equal(kept.seaMarks[0].id, "x");
  assert.notEqual(kept.seaMarks[1].id, "x");
});

test("an air unit put on a ship's deck keeps the ship's id to the game, and only an air unit", () => {
  const doc = createDocument();
  doc.units = [
    { id: "u_ship", name: "Fleet", type: "naval", ownerCode: "Aland", lng: 1, lat: 1, strength: 100 },
    { id: "u_wing", name: "Air group", type: "air", unitType: "carrier-air-group", deck: "u_ship", ownerCode: "Aland", lng: 1, lat: 1, strength: 100 },
    { id: "u_army", name: "Army", type: "infantry", deck: "u_ship", ownerCode: "Aland", lng: 1, lat: 1, strength: 100 },
  ];
  const units = buildGameSeed(doc, noRegions, {}).world.units;
  assert.equal(units.find((unit) => unit.id === "u_wing").deck, "u_ship");
  assert.ok(!("deck" in units.find((unit) => unit.id === "u_army")));
  assert.ok(!("deck" in units.find((unit) => unit.id === "u_ship")));
});

test("every step is wired: the document saves its war settings, the Workshop keeps a unit's deck, the map draws the marks", () => {
  const mapEditor = read("./MapEditor.jsx");
  assert.match(mapEditor, /warSettings: d\.warSettings,/, "buildDocumentFields saves the war settings");
  assert.match(mapEditor, /Object\.assign\(base, startingForcesForWorkshop\(\{/, "a scenario's starting forces open with it, a wing's carrier with them (startingForcesDoc.test.js)");
  assert.match(read("./useMapDocument.js"), /warSettings: null,/, "a new document has none");
  const olMap = read("./OlMap.jsx");
  assert.match(olMap, /seaAir\.layer/, "the marks' layer is on the map");
  // No circle or radius is drawn for a mark's size.
  assert.doesNotMatch(read("./seaAirLayer.js"), /ol\/geom\/Circle|circular|new Circle/);
});

test("named seas: placed with the Sea and air tool, named, and saved as the world declares them", () => {
  // The tool places one numbered after those there, at the point clicked.
  const sea = newSeaAirMark("s1", "sea", { lng: 3.123456, lat: 56.654321 }, 150, [{ id: "s0" }]);
  assert.deepEqual(sea, { id: "s1", name: "Sea 2", lng: 3.1235, lat: 56.6543 });
  assert.equal(SEA_AIR_KINDS.sea.list, "seas");
  assert.equal(seaAirKindOf("seas", sea), "sea");
  const named = patchSeaAirRow(sea, { name: "Narrow Sea" });
  // The save writes the world's own form: a name and a point, without the document's id; the game reads it back.
  const world = buildGameSeed({ ...createDocument(), seas: [named, { id: "s2", name: "", lng: 1, lat: 1 }] }, noRegions, {}).world;
  assert.deepEqual(world.seas, [{ name: "Narrow Sea", point: [3.1235, 56.6543] }], "a sea left without a name is not saved");
  assert.deepEqual(declaredSeas(world.seas), [{ name: "Narrow Sea", aliases: [], point: [3.1235, 56.6543] }]);
  // A scenario's seas, written either way, open in the Workshop with ids, their other names kept; and go back the same.
  const opened = warGeographyOf({ seas: [{ name: "Narrow Sea", aliases: ["the Narrows"], point: [3, 56] }, { name: "Summer Sea", lng: 10, lat: -5 }, { name: "", point: [0, 0] }] }).seas;
  assert.deepEqual(opened.map(({ id: _id, ...rest }) => rest), [{ name: "Narrow Sea", lng: 3, lat: 56, aliases: ["the Narrows"] }, { name: "Summer Sea", lng: 10, lat: -5 }]);
  assert.ok(opened.every((row) => typeof row.id === "string" && row.id));
  assert.deepEqual(seasForGame(opened), [{ name: "Narrow Sea", point: [3, 56], aliases: ["the Narrows"] }, { name: "Summer Sea", point: [10, -5] }]);
  assert.deepEqual(seasForDocument(seasForGame(opened)).map((row) => row.name), ["Narrow Sea", "Summer Sea"]);
  // The save hands them to the scenario as the other lists are handed.
  assert.deepEqual(warGeographyWorldPatch(world).seas, world.seas);
  // And the Workshop keeps and draws them.
  assert.match(read("./MapEditor.jsx"), /seas: d\.seas,/, "buildDocumentFields saves the seas");
  assert.match(read("./OlMap.jsx"), /sync\(seaMarks, airfields, seas\)/);
});
