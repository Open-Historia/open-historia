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
import { GROUND_MOST, UNIT_TYPES_MOST, WEAPONS_MOST } from "../../runtime/unitTypes.js";
import { UNIT_TYPE_SETS } from "../../runtime/unitTypeSets.js";
import { compileImpactRows, normalizeImpactRow } from "../../../server/scriptedImpacts.js";
import { readForceOrder } from "../../runtime/forceOrders.js";
import {
  DOMAINS,
  basingKept,
  domainBasings,
  domainHas,
  domainRoles,
  formUnitTypes,
  freeTargetKinds,
  mayAddWeapon,
  newUnitType,
  GROUND_CHOICES,
  savedUnitTypes,
  shareShown,
  typedAmount,
  typedCount,
  typedUnitTypeFigure,
  typedUnitTypeGround,
  typedUnitTypeShare,
  typedWeaponPower,
  unitTypeInDomain,
  weaponsKept,
  withCarried,
  withNewUnitType,
  withNewWeapon,
  withRenamedUnitTypeOwners,
  withSight,
  withUnitType,
  withUnitTypeDomain,
  withUnitTypeOwner,
  withUnitTypeSet,
  withWeapon,
  withoutUnitType,
  withoutUnitTypeOwner,
  withoutWeapon,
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
  assert.match(read("AdvancedScenarioDesigner.jsx"), /<DesignerUnitTypes[^>]*value=\{form.unitTypes\?\?\[\]\}[^>]*allowedUnitTypes=\{form.allowedUnitTypes\}/);
  assert.doesNotMatch(bar,/<ScenarioUnitTypes/);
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

// "dont do the 'eras' thing, because some scenarios might want f-22's in medival europe or whatever. that stuff should
// be left to the scenario designer" (the owner, 2026-12-07).
test("a type is of the land, the sea or the air, and moved to another arm it drops what that arm has not", () => {
  assert.deepEqual(DOMAINS, ["land", "sea", "air"]);
  // What the editor offers for each arm.
  assert.equal(domainHas("land", "ground"), true);
  assert.equal(domainHas("land", "weapons"), true);
  assert.equal(domainHas("land", "role"), false);
  assert.equal(domainHas("sea", "pace"), true);
  assert.equal(domainHas("sea", "share"), true);
  assert.equal(domainHas("sea", "ground"), false);
  assert.equal(domainHas("air", "pace"), false);
  assert.equal(domainHas("air", "share"), false);
  assert.equal(domainHas("air", "range"), true);
  assert.deepEqual(domainRoles("sea"), ["capital", "escort", "submarine", "carrier", "transport", "minelayer"]);
  assert.deepEqual(domainRoles("air"), ["fighter", "bomber", "strike", "patrol", "transport", "scout"]);
  assert.deepEqual(domainRoles("land"), []);
  assert.deepEqual(domainBasings("sea"), ["harbour", "anywhere"]);
  assert.deepEqual(domainBasings("air"), ["airfield", "deck", "anywhere"]);
  assert.deepEqual(domainBasings("land"), []);
  // An arm's own basing is not written; one the arm has not is not kept.
  assert.equal(basingKept("sea", "harbour"), undefined);
  assert.equal(basingKept("sea", "anywhere"), "anywhere");
  assert.equal(basingKept("sea", "deck"), undefined);
  assert.equal(basingKept("air", "deck"), "deck");
  // Land to sea: a fleet's base, and no ground or army share.
  const guns = { id: "guns", name: "Guns", base: "artillery", attack: 2, toughness: 1, speed: 1, icon: "", note: "", owners: ["Wessex"], ground: 0, share: 0.2, weapons: [{ hits: "ships", power: 1, reach: 20 }] };
  const afloat = unitTypeInDomain(guns, "sea");
  assert.deepEqual(afloat, { id: "guns", name: "Guns", base: "naval", attack: 2, toughness: 1, speed: 1, icon: "", note: "", owners: ["Wessex"], weapons: [{ hits: "ships", power: 1, reach: 20 }] });
  assert.equal(unitTypeInDomain(afloat, "sea"), afloat, "of that arm already: as it was");
  assert.equal(unitTypeInDomain(guns, "land"), guns, "a land type keeps its land kind");
  assert.equal(unitTypeInDomain(guns, "space"), guns);
  // Sea to air: no pace and no navy share; a role and a basing the air has are kept, the others dropped.
  const carrier = { ...afloat, role: "transport", pace: 400, range: 900, basing: "anywhere", share: 0.3, sees: { ships: 100 }, seen: "low", carries: { what: "troops", count: 4 }, days: 90 };
  const aloft = unitTypeInDomain(carrier, "air");
  assert.deepEqual([aloft.base, aloft.role, aloft.range, aloft.basing, aloft.seen, aloft.days], ["air", "transport", 900, "anywhere", "low", 90]);
  assert.equal("pace" in aloft, false);
  assert.equal("share" in aloft, false);
  assert.equal("role" in unitTypeInDomain({ ...carrier, role: "minelayer" }, "air"), false);
  assert.equal("basing" in unitTypeInDomain({ ...aloft, basing: "deck" }, "sea"), false);
  // Air to land: infantry, and only its weapons of all it said.
  const ashore = unitTypeInDomain(aloft, "land");
  assert.deepEqual(ashore, { id: "guns", name: "Guns", base: "infantry", attack: 2, toughness: 1, speed: 1, icon: "", note: "", owners: ["Wessex"], weapons: [{ hits: "ships", power: 1, reach: 20 }] });
  // In the list, by its id; and what is moved is saved as the world reads it.
  const types = withUnitTypeDomain([guns, { ...guns, id: "other" }], "guns", "air");
  assert.deepEqual(types.map((type) => type.base), ["air", "artillery"]);
  assert.deepEqual(savedUnitTypes([aloft]), formUnitTypes({ unitTypes: savedUnitTypes([aloft]) }));
  // A field changed to undefined is taken off the type.
  assert.equal("range" in withUnitType([carrier], "guns", { range: undefined })[0], false);
});

test("a type's weapons: at most three, one a kind of target, each added, changed and taken off", () => {
  assert.deepEqual(freeTargetKinds([]), ["ships", "submarines", "aircraft", "troops", "bases"]);
  let weapons = withNewWeapon(undefined);
  assert.deepEqual(weapons, [{ hits: "ships", power: 1, reach: 0 }]);
  weapons = withNewWeapon(weapons);
  assert.deepEqual(weapons.map((weapon) => weapon.hits), ["ships", "submarines"]);
  assert.deepEqual(freeTargetKinds(weapons), ["aircraft", "troops", "bases"]);
  // Changed: how hard, from how far, and what it hits, but never what another of them hits already.
  weapons = withWeapon(weapons, 1, { hits: "bases", power: 2.5, reach: 300 });
  assert.deepEqual(weapons[1], { hits: "bases", power: 2.5, reach: 300 });
  assert.deepEqual(withWeapon(weapons, 1, { hits: "ships" })[1], weapons[1]);
  assert.deepEqual(withWeapon(weapons, 1, { hits: "the moon" })[1], weapons[1]);
  assert.deepEqual(withWeapon(weapons, 0, { hits: "ships", reach: 40 })[0], { hits: "ships", power: 1, reach: 40 });
  // At most WEAPONS_MOST.
  weapons = withNewWeapon(weapons);
  assert.equal(weapons.length, WEAPONS_MOST);
  assert.equal(mayAddWeapon(weapons), false);
  assert.equal(withNewWeapon(weapons).length, WEAPONS_MOST);
  assert.equal(mayAddWeapon(weapons.slice(0, 2)), true);
  // Taken off; a type of none keeps no such field.
  assert.deepEqual(withoutWeapon(weapons, 0).map((weapon) => weapon.hits), ["bases", "submarines"]);
  assert.equal(weaponsKept([]), undefined);
  assert.equal(weaponsKept(weapons), weapons);
  // How hard, as typed: within its bounds, and never nothing.
  assert.deepEqual(typedWeaponPower("1,6"), { value: 1.6, ok: true });
  assert.deepEqual(typedWeaponPower("400"), { value: 20, ok: true });
  assert.deepEqual(typedWeaponPower("0.001"), { value: 0.05, ok: true });
  assert.equal(typedWeaponPower("").ok, false);
  assert.equal(typedWeaponPower("0").ok, false);
  assert.equal(typedWeaponPower("hard").ok, false);
  // A land type with a weapon that hits ships is a coastal battery, and is saved as one.
  let types = withNewUnitType([], "Coastal battery");
  types = withUnitType(types, "coastal-battery", { base: "garrison", weapons: weaponsKept(withWeapon(withNewWeapon([]), 0, { power: 1.4, reach: 40 })) });
  assert.deepEqual(savedUnitTypes(types)[0].weapons, [{ hits: "ships", power: 1.4, reach: 40 }]);
  assert.equal(formDiffers({ unitTypes: formUnitTypes({ unitTypes: savedUnitTypes(types) }) }, { unitTypes: savedUnitTypes(types) }), false);
});

test("what a sea or an air type finds, carries and takes to build is typed as an amount, and none is not written", () => {
  assert.deepEqual(typedAmount("450", 5000), { value: 450, ok: true });
  assert.deepEqual(typedAmount("99999", 5000), { value: 5000, ok: true });
  assert.deepEqual(typedAmount("130,25", 5000, 1), { value: 130.3, ok: true });
  assert.deepEqual(typedAmount("", 5000), { value: 0, ok: true });
  assert.equal(typedAmount("-5", 5000).ok, false);
  assert.equal(typedAmount("far", 5000).ok, false);
  assert.deepEqual(typedCount("12", 200), { value: 12, ok: true });
  assert.deepEqual(typedCount("900", 200), { value: 200, ok: true });
  assert.equal(typedCount("0", 200).ok, false);
  assert.equal(typedCount("", 200).ok, false);
  // How far it finds each kind: 0 finds none, and a type that finds nothing keeps no such field.
  let sees = withSight(undefined, "ships", 300);
  assert.deepEqual(sees, { ships: 300 });
  sees = withSight(sees, "aircraft", 120.4);
  assert.deepEqual(sees, { ships: 300, aircraft: 120 });
  assert.deepEqual(withSight(sees, "ships", 0), { aircraft: 120 });
  assert.equal(withSight({ ships: 300 }, "ships", 0), undefined);
  assert.deepEqual(withSight(sees, "troops", 50), sees);
  // What it carries: one of it to begin with, and undefined for nothing.
  assert.deepEqual(withCarried(undefined, { what: "troops" }), { what: "troops", count: 1 });
  assert.deepEqual(withCarried({ what: "troops", count: 6 }, { what: "aircraft" }), { what: "aircraft", count: 6 });
  assert.deepEqual(withCarried({ what: "troops", count: 6 }, { count: 10 }), { what: "troops", count: 10 });
  assert.equal(withCarried({ what: "troops", count: 6 }, { what: "" }), undefined);
  assert.equal(withCarried(undefined, { count: 4 }), undefined);
  // Written on a type, saved, and opened again as it was saved.
  let types = withUnitTypeDomain(withNewUnitType([], "Submarine"), "submarine", "sea");
  types = withUnitType(types, "submarine", { role: "submarine", pace: 340, range: 0, sees, seen: "hidden", basing: basingKept("sea", "harbour"), carries: withCarried(null, { what: "" }), days: 200, share: 0.2 });
  const saved = savedUnitTypes(types);
  assert.deepEqual(saved[0], { id: "submarine", name: "Submarine", base: "naval", attack: 1, toughness: 1, speed: 1, icon: "", note: "", owners: [], share: 0.2, role: "submarine", pace: 340, sees: { ships: 300, aircraft: 120 }, seen: "hidden", days: 200 });
  assert.equal(formDiffers({ unitTypes: formUnitTypes({ unitTypes: saved }) }, { unitTypes: saved }), false);
});

test("a set of types to start from is added to the scenario's, which keeps its own of a name, and is reported", () => {
  const own = [{ id: "battleship", name: "Battleship", base: "naval", attack: 9, toughness: 1, speed: 1, icon: "", note: "Ours.", owners: [] }];
  const { types, set } = withUnitTypeSet(own, "steam-and-steel");
  assert.equal(set, UNIT_TYPE_SETS.find((one) => one.id === "steam-and-steel"));
  assert.deepEqual(set.shipping, { km: 400, lift: 24, feeds: 80 });
  assert.equal(types.length, set.types.length, "the scenario's own Battleship stands for the set's");
  assert.deepEqual([types[0].attack, types[0].note], [9, "Ours."]);
  assert.ok(types.some((type) => type.name === "Submarine" && type.seen === "hidden"));
  assert.equal(withUnitTypeSet(types, "steam-and-steel").types.length, types.length, "added twice is added once");
  assert.deepEqual(withUnitTypeSet(own, "no-such-set"), { types: own, set: null });
  // The card offers the sets by name, tells the scenario which was added, and the editor records it with its shipping.
  const card = read("ScenarioUnitTypes.jsx");
  assert.match(card, /\{UNIT_TYPE_SETS\.map\(\(set\) => <option key=\{set\.id\} title=\{set\.note\} value=\{set\.id\}>\{set\.name\}<\/option>\)\}/);
  assert.match(card, /if \(typeof onSet === "function"\) onSet\(set\.id, set\);/);
  // A domain switch, the land kinds for a land type, and weapons for a type of any arm.
  assert.match(card, /<div aria-label="Domain" role="radiogroup"/);
  assert.match(card, /onClick=\{\(\) => onChange\(withUnitTypeDomain\(types, type\.id, arm\)\)\}/);
  assert.match(card, /\{LAND_UNIT_TYPES\.map\(\(kind\) => <option key=\{kind\} value=\{kind\}>\{BASE_LABELS\[kind\]\}<\/option>\)\}/);
  assert.match(card, /<Weapons onChange=\{\(next\) => onPatch\(\{ weapons: weaponsKept\(next\) \}\)\} touch=\{touch\} weapons=\{weapons\} \/>/);
  // The Advanced Designer's unit library offers the sets and shows a type's sea and air fields and weapons, a base of
  // another arm leaving the old arm's fields behind; the designer records the set added with its shipping.
  const library = read("DesignerUnitTypes.jsx");
  assert.match(library, /<UnitTypeSetPicker types=\{types\} onChange=\{onChange\} onSet=\{onSet\} disabled=\{busy\}\/>/);
  assert.match(library, /<UnitTypeArms key=\{type\.id\} type=\{type\} onPatch=\{change\}\/>/);
  assert.match(library, /onClick=\{\(\)=>changeBase\(kind\)\}/);
  assert.match(read("AdvancedScenarioDesigner.jsx"), /onSet=\{\(arms,set\)=>recordField\("warSettings",\{\.\.\.\(latestForm\.current\.warSettings\?\?\{\}\),arms,shipping:set\.shipping\}\)\}/);
  assert.match(card, /label="Share of its navies \(%\)"/);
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
