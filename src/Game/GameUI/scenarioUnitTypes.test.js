/*! Open Historia — the Scenario Editor's unit types: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/scenarioUnitTypes.test.js
//
// The scenario's own unit types are written in the Scenario Editor (Features, under Wars), saved with its form, and
// handed to the Workshop, where a unit placed can be of one.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { formDiffers } from "../../runtime/editorForm.js";
import { GROUND_MOST, UNIT_TYPES_MOST } from "../../runtime/unitTypes.js";
import { compileImpactRows, normalizeImpactRow } from "../../../server/scriptedImpacts.js";
import { readForceOrder } from "../../runtime/forceOrders.js";
import {
  formUnitTypes,
  newUnitType,
  GROUND_CHOICES,
  savedUnitTypes,
  shareShown,
  typedUnitTypeFigure,
  typedUnitTypeGround,
  typedUnitTypeShare,
  withNewUnitType,
  withRenamedUnitTypeOwners,
  withUnitType,
  withUnitTypeOwner,
  withoutUnitType,
  withoutUnitTypeOwner,
} from "./scenarioUnitTypes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => fs.readFileSync(path.join(here, file), "utf8").replace(/\r\n/g, "\n");

test("a type is added by its name, an ordinary infantry unit until the author says otherwise, its id kept when renamed", () => {
  assert.equal(newUnitType([], "   "), null, "no name, no type");
  const one = withNewUnitType([], " Red Dragon ");
  assert.deepEqual(one, [{ id: "red-dragon", name: "Red Dragon", base: "infantry", attack: 1, toughness: 1, speed: 1, icon: "", note: "", owners: [] }]);
  const two = withNewUnitType(one, "Red dragon");
  assert.deepEqual(two.map((type) => type.id), ["red-dragon", "red-dragon-2"], "two of one name are two types");
  const renamed = withUnitType(two, "red-dragon", { name: "Wyrm", base: "air", attack: 5 });
  assert.deepEqual([renamed[0].id, renamed[0].name, renamed[0].base, renamed[0].attack], ["red-dragon", "Wyrm", "air", 5]);
  assert.deepEqual(withoutUnitType(renamed, "red-dragon").map((type) => type.id), ["red-dragon-2"]);
  // At most UNIT_TYPES_MOST.
  const full = Array.from({ length: UNIT_TYPES_MOST }, (_, index) => ({ id: `t${index}`, name: `T${index}` }));
  assert.equal(withNewUnitType(full, "One more"), full);
});

test("a figure is typed as a figure, held to its bounds; an empty field is an ordinary unit's", () => {
  assert.deepEqual(typedUnitTypeFigure("5", 10), { value: 5, ok: true });
  assert.deepEqual(typedUnitTypeFigure("×2,5", 10), { value: 2.5, ok: true });
  assert.deepEqual(typedUnitTypeFigure("40", 10), { value: 10, ok: true });
  assert.deepEqual(typedUnitTypeFigure("9", 5), { value: 5, ok: true });
  assert.deepEqual(typedUnitTypeFigure("0.01", 10), { value: 0.1, ok: true });
  assert.deepEqual(typedUnitTypeFigure("", 10), { value: 1, ok: true });
  assert.equal(typedUnitTypeFigure("strong", 10).ok, false);
  assert.equal(typedUnitTypeFigure("-3", 10).ok, false);
});

test("the countries that may field a type: added once, taken off, and following the Workshop's renames", () => {
  let types = withNewUnitType([], "Dragon");
  types = withUnitTypeOwner(types, "dragon", "Wessex");
  types = withUnitTypeOwner(types, "dragon", " wessex ");
  types = withUnitTypeOwner(types, "dragon", "Mercia");
  assert.deepEqual(types[0].owners, ["Wessex", "Mercia"]);
  assert.deepEqual(withoutUnitTypeOwner(types, "dragon", "WESSEX")[0].owners, ["Mercia"]);
  assert.deepEqual(withRenamedUnitTypeOwners(types, [{ from: "Wessex", to: "England" }, { from: "England", to: "Britain" }])[0].owners, ["Britain", "Mercia"]);
  assert.equal(withRenamedUnitTypeOwners(types, []), types);
});

test("the form opens as the world keeps them, and a form saved and opened again is no change", () => {
  const world = { unitTypes: [{ id: "dragon", name: "Dragon", base: "air", attack: 5, toughness: 4, speed: 2, icon: "🐉", note: "Breathes fire.", owners: ["Wessex"] }] };
  const form = formUnitTypes(world);
  assert.deepEqual(form, world.unitTypes);
  assert.deepEqual(formUnitTypes({}), []);
  // What the author typed is saved through the world's own reading of it, and opens again as it was saved.
  const typed = withUnitType(form, "dragon", { name: "  Dragon  ", attack: 12 });
  const saved = savedUnitTypes(typed);
  assert.deepEqual([saved[0].name, saved[0].attack], ["Dragon", 10]);
  assert.equal(formDiffers({ unitTypes: formUnitTypes({ unitTypes: saved }) }, { unitTypes: saved }), false);
});

test("the editor writes them with the scenario, offers them under Wars, and hands them to the Workshop", () => {
  const bar = read("libraryBar.jsx");
  assert.match(bar, /unitTypes: formUnitTypes\(world\),/, "the form opens with the world's");
  assert.match(bar, /\{ unitTypes: savedUnitTypes\(editorState\.unitTypes\) \}/, "Save writes them");
  assert.match(bar, /<ScenarioUnitTypes\n\s*value=\{formState\.unitTypes \?\? \[\]\}/, "under Wars, after how its wars are fought");
  assert.ok(bar.indexOf("<ScenarioUnitTypes") > bar.indexOf("<ScenarioWarSettings") && bar.indexOf("<ScenarioUnitTypes") < bar.indexOf("<ScenarioMilitaryPanel"));
  assert.match(bar, /unitTypes: savedUnitTypes\(unitTypes === undefined \? world\.unitTypes : unitTypes\),/, "the Workshop is seeded with them");
  assert.match(bar, /unitTypes: editorState\?\.unitTypes,/, "as the form holds them, saved or not");
  const editor = fs.readFileSync(path.join(here, "..", "..", "Editor", "MapEditor.jsx"), "utf8");
  assert.match(editor, /unitTypes=\{initialMap\?\.unitTypes \?\? \[\]\}/);
  assert.match(editor, /\{ unitType: String\(u\.unitType\)\.trim\(\) \}/, "a unit placed of one keeps it when the Workshop opens again");
});

// "make it so they have customizable area of land they can take" (the owner, 2026-11-29).
test("the ground a land type takes and the share of armies it is raised as are written in the editor, saved, and opened as saved", () => {
  // The ground, in plain words or as a figure: 0 takes none, held to GROUND_MOST.
  assert.deepEqual(GROUND_CHOICES.map((choice) => [choice.word, choice.value]), [["none", 0], ["narrow", 0.5], ["normal", 1], ["wide", 1.5], ["very wide", 2]]);
  assert.deepEqual(typedUnitTypeGround("0"), { value: 0, ok: true });
  assert.deepEqual(typedUnitTypeGround("×2,5"), { value: 2.5, ok: true });
  assert.deepEqual(typedUnitTypeGround("40"), { value: GROUND_MOST, ok: true });
  assert.deepEqual(typedUnitTypeGround(""), { value: 1, ok: true });
  assert.equal(typedUnitTypeGround("-1").ok, false);
  assert.equal(typedUnitTypeGround("broad").ok, false);
  // The share, as a percentage.
  assert.deepEqual(typedUnitTypeShare("25"), { value: 0.25, ok: true });
  assert.deepEqual(typedUnitTypeShare("30 %"), { value: 0.3, ok: true });
  assert.deepEqual(typedUnitTypeShare("250"), { value: 1, ok: true });
  assert.deepEqual(typedUnitTypeShare(""), { value: 0, ok: true });
  assert.equal(typedUnitTypeShare("some").ok, false);
  assert.equal(shareShown(0.25), "25");
  // Set on a type, saved, and opened again as it was saved; an ordinary breadth and no share are not written.
  let types = withNewUnitType([], "Sappers");
  types = withUnitType(types, "sappers", { ground: 0, share: 0.2 });
  const saved = savedUnitTypes(types);
  assert.deepEqual([saved[0].ground, saved[0].share], [0, 0.2]);
  assert.deepEqual(formUnitTypes({ unitTypes: JSON.parse(JSON.stringify(saved)) }), saved);
  assert.equal(formDiffers({ unitTypes: formUnitTypes({ unitTypes: saved }) }, { unitTypes: saved }), false);
  const ordinary = savedUnitTypes(withUnitType(types, "sappers", { ground: 1, share: 0 }));
  assert.equal("ground" in ordinary[0], false);
  assert.equal("share" in ordinary[0], false);
  // The card offers them for a type of a land kind, in plain words.
  const card = read("ScenarioUnitTypes.jsx");
  assert.match(card, /LAND_UNIT_TYPES\.includes\(base\) \? \(/);
  assert.match(card, /<label style=\{labelStyle\}>Ground it takes<\/label>/);
  assert.match(card, /GROUND_LABELS = Object\.freeze\(\{ none: "None", narrow: "Narrow", normal: "Normal", wide: "Wide", "very wide": "Very wide" \}\)/);
  assert.match(card, /label="Share of its armies \(%\)"/);
});

test("a scripted raise may be of one of the scenario's troop types, by its name", () => {
  const row = normalizeImpactRow({ type: "raise", polity: "Germany", count: "4", regions: [], unitType: "Panzer Grenadiers" });
  assert.equal(row.unitType, "Panzer Grenadiers");
  assert.deepEqual(compileImpactRows([row]).forces, ["raise~Germany~4~~Panzer Grenadiers"]);
  const near = compileImpactRows([{ ...row, regions: [{ id: "DEU.3_1", name: "Berlin" }] }]).forces[0];
  assert.equal(near, "raise~Germany~4~region: Berlin #DEU.3_1~Panzer Grenadiers");
  assert.deepEqual(readForceOrder(near), { op: "raise", country: "Germany", count: 4, place: "region: Berlin #DEU.3_1", unitType: "Panzer Grenadiers" });
  assert.deepEqual(compileImpactRows([{ ...row, unitType: "" }]).forces, ["raise~Germany~4"], "of none, as it was");
  const editor = read("ScriptedImpactsEditor.jsx");
  assert.match(editor, /if \(field === "unitType"\) return "Of unit type";/);
  assert.match(read("ScriptedEventsEditor.jsx"), /unitTypeOptions=\{unitTypeOptions\}/);
});

test("the war room counts the player's formations of a troop type by the type's name, and a call-up may be of one", async () => {
  const { kindCounts } = await import("./forcesRoomData.js");
  const { troopTypesOf } = await import("../../runtime/forces/troopTypes.js");
  const types = troopTypesOf([{ id: "storm-troops", name: "Storm Troops", base: "infantry" }]);
  const counted = kindCounts([
    { kind: "infantry", unitType: "storm-troops" },
    { kind: "infantry", unitType: "storm-troops" },
    { kind: "infantry" },
    { kind: "armor", unitType: "gone" },
  ], types);
  assert.deepEqual(counted, [{ kind: "infantry", count: 2, name: "Storm Troops" }, { kind: "armor", count: 1 }, { kind: "infantry", count: 1 }]);
  const room = read("forcesRoom.jsx");
  assert.match(room, /kindCounts\(pickedBody, troopTypes\)/);
  assert.match(room, /<KindWord kind=\{entry\.kind\} name=\{entry\.name\} \/>/);
  assert.match(room, /\.\.\.\(unitType \? \{ unitType \} : \{\}\)/, "the call-up names the type picked");
  const plates = read("forcesPlates.jsx");
  assert.match(plates, /onClick=\{\(\) => onCall\(count, unitType\)\}/);
  assert.match(plates, /<option value="">As your army is raised<\/option>/);
});
