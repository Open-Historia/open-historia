/*! Open Historia — the Scenario Editor's war settings: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/scenarioWarSettings.test.js
//
// "An explicit era setting per scenario", "a scenario default mobilisation
// time", the men a counter stands for, the share of people who can fight, and
// switches for the front engine's newer mechanics: set in the Fronts tab of
// the Scenario Editor and saved with its form as world.warSettings.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { formDiffers } from "../../runtime/editorForm.js";
import { TECHNOLOGY_WEIGHT_MODERN, WAR_MECHANICS, warSettingsOf } from "../../runtime/warSettings.js";
import { PLAIN_SHIPPING, carriedOverSet } from "../../runtime/unitTypeSets.js";
import { compactWarSettings, scenarioShippingOf, warNumberText, withShipping, withWarMechanic, withWarNumber, withWarSettings, withoutShipping } from "./scenarioWarSettings.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name) => fs.readFileSync(path.join(here, name), "utf8").replace(/\r\n/g, "\n");

test("a scenario that sets nothing holds nothing, and a switch turned off and on again is no change", () => {
  for (const nothing of [undefined, null, {}, { mechanics: { fatigue: true, air: true } }, { era: 9, manpowerShare: 0 }]) {
    assert.equal(compactWarSettings(nothing), null, JSON.stringify(nothing));
  }
  const off = withWarMechanic(null, "weather", false);
  assert.deepEqual(off, { mechanics: { weather: false }, era: null, menPerCounter: null, manpowerShare: null, technologyWeight: null, muster: null });
  assert.equal(withWarMechanic(off, "weather", true), null);
  assert.equal(formDiffers({ warSettings: withWarMechanic(off, "weather", true) }, { warSettings: compactWarSettings({}) }), false);
  // The same settings make the same form however they were written.
  const written = { muster: [[1, 90], [0.5, 21]], mechanics: { air: false, fatigue: true, walls: false }, era: 1 };
  assert.equal(JSON.stringify(compactWarSettings(written)), JSON.stringify(withWarMechanic(withWarMechanic(withWarSettings(null, { era: 1, muster: [[0.5, 21], [1, 90]] }), "walls", false), "air", false)));
});

test("the era, the men a counter stands for, the share of people who can fight and the mustering curve", () => {
  const era = withWarSettings(null, { era: 2 });
  assert.equal(era.era, 2);
  assert.equal(withWarSettings(era, { era: null }), null, "automatic again");
  assert.deepEqual(withWarNumber(null, "menPerCounter", "2000"), { settings: { mechanics: {}, era: null, menPerCounter: 2000, manpowerShare: null, technologyWeight: null, muster: null }, ok: true });
  assert.equal(withWarNumber(null, "menPerCounter", "2k").ok, false, "a letter for a thousand is no figure, in any language");
  assert.equal(withWarNumber(null, "menPerCounter", "5,000,000").settings.menPerCounter, 1000000, "held to the most");
  assert.equal(withWarNumber(null, "manpowerShare", "0.5").settings.manpowerShare, 1, "held to the least");
  assert.equal(withWarNumber(null, "manpowerShare", "60%").settings.manpowerShare, 60);
  assert.equal(withWarNumber(withWarNumber(null, "manpowerShare", "60").settings, "manpowerShare", "").settings, null, "an empty field is the default again");
  assert.deepEqual(withWarNumber(era, "menPerCounter", "lots"), { settings: era, ok: false });
  // The importance of technology (militaryPower.js): 0 is the men alone, and it is held to 0..10.
  assert.equal(withWarNumber(null, "technologyWeight", "0").settings.technologyWeight, 0);
  assert.equal(withWarNumber(null, "technologyWeight", "1,5").settings.technologyWeight, 1.5);
  assert.equal(withWarNumber(null, "technologyWeight", "40").settings.technologyWeight, 10, "held to the most");
  assert.equal(withWarNumber(null, "technologyWeight", "-2").ok, false);
  assert.equal(withWarNumber(withWarNumber(null, "technologyWeight", "2").settings, "technologyWeight", "").settings, null, "empty: the modern world's again");
  assert.equal(warNumberText({ technologyWeight: 2.5 }, "technologyWeight"), "2.5");
  assert.deepEqual([warNumberText({ menPerCounter: 12000 }, "menPerCounter"), warNumberText({ manpowerShare: 12.5 }, "manpowerShare"), warNumberText(null, "manpowerShare")], ["12,000", "12.5", ""]);
  const curve = withWarSettings(null, { muster: [[0.4, 10], [1, 120]] });
  assert.deepEqual(curve.muster, [[0.4, 10], [1, 120]]);
  assert.equal(withWarSettings(curve, { muster: null }), null);
});

test("what the form holds is what the game fights by", () => {
  const form = withWarMechanic(withWarNumber(withWarSettings(null, { era: 0, muster: [[0.5, 30], [1, 200]] }), "manpowerShare", "25").settings, "air", false);
  const world = { warSettings: JSON.parse(JSON.stringify(form)) };
  const settings = warSettingsOf(world);
  assert.deepEqual(settings.mechanics, Object.fromEntries(WAR_MECHANICS.map((key) => [key, key !== "air"])));
  assert.deepEqual([settings.era, settings.manpowerShare, settings.muster], [0, 25, [[0.5, 30], [1, 200]]]);
  assert.deepEqual(compactWarSettings(world.warSettings), form, "and the form it builds again");
});

test("the Wars feature carries the settings, and Save writes them with the scenario's world", () => {
  const library = read("libraryBar.jsx");
  assert.ok(library.includes("warSettings: compactWarSettings(world.warSettings),"), "the form is built from the world");
  assert.ok(library.includes("? { warSettings: compactWarSettings(editorState.warSettings) }"), "and saved into it");
  const designer = read("AdvancedScenarioDesigner.jsx");
  assert.match(designer, /<DesignerWarfareRules[^>]*value=\{form.warSettings\?\?null\}/);
  assert.doesNotMatch(library, /<ScenarioWarSettings/);
  assert.equal(fs.existsSync(path.join(here, "ScenarioWarSettings.jsx")), false, "the old drawer panel is gone");
});

// The Rules tab offers only what the forces engine reads; what it no longer offers is kept as the scenario saved it.
test("fields the Rules tab no longer offers are kept through every edit it makes", () => {
  const saved = { warfare: "swarm", menPerCounter: 4000, mechanics: { air: false, marching: false } };
  let form = compactWarSettings(saved);
  form = withWarMechanic(form, "fatigue", false);
  form = withWarNumber(form, "manpowerShare", "20").settings;
  form = withWarSettings(form, { era: 1 });
  form = withShipping(form, "km", 900, PLAIN_SHIPPING);
  form = withoutShipping(form);
  const settings = warSettingsOf({ warSettings: form });
  assert.deepEqual([settings.warfare, settings.menPerCounter, settings.mechanics.air, settings.mechanics.marching, settings.mechanics.fatigue], ["swarm", 4000, false, false, false]);
  assert.deepEqual([settings.manpowerShare, settings.era], [20, 1]);
  assert.equal(TECHNOLOGY_WEIGHT_MODERN > 0, true);
});

// The merchant shipping editor (warSettings.shipping): what the engine fights with where the scenario says none, and
// the whole of it the scenario's own once one field is set.
test("merchant shipping: the default is the set the scenario fights with, and one field set makes all three its own", () => {
  // No sea or air types and no mark: the carried-over set for its era, as the engine reads it (unitTypeSets.js armsOf).
  const old = scenarioShippingOf(null, [], "1916-07-01");
  assert.deepEqual(old, { own: false, shipping: carriedOverSet(2, 1916).shipping });
  // A scenario with a ship type of its own and no shipping: the plain shipping.
  const ships = [{ id: "frigate", name: "Frigate", base: "naval", attack: 1, toughness: 1, speed: 1, icon: "", note: "", owners: [] }];
  assert.deepEqual(scenarioShippingOf(null, ships, "1916-07-01"), { own: false, shipping: PLAIN_SHIPPING });
  // One field typed: the scenario's own, with the others as they were shown.
  const set = withShipping(null, "lift", 40, old.shipping);
  assert.deepEqual(set.shipping, { ...old.shipping, lift: 40 });
  assert.deepEqual(scenarioShippingOf(set, [], "1916-07-01"), { own: true, shipping: { ...old.shipping, lift: 40 } });
  // Held to its bounds; a figure that is no shipping's changes nothing.
  assert.equal(withShipping(set, "km", 99999, set.shipping).shipping.km, 5000);
  assert.deepEqual(withShipping(set, "feeds", 0, set.shipping), set);
  // Reset: the default again, and a scenario that said nothing else holds nothing.
  assert.equal(withoutShipping(set), null);
  assert.deepEqual(withoutShipping({ ...set, era: 2 }), { mechanics: {}, era: 2, menPerCounter: null, manpowerShare: null, technologyWeight: null, muster: null });
});

test("the drawer keeps what it does not edit: the set a scenario's ships and aircraft came from, its shipping, and the designer's marks on its waters and airfields", async () => {
  const { compactWarSettings } = await import("./scenarioWarSettings.js");
  const kept = compactWarSettings({ arms: "carrier-age", shipping: { km: 500, lift: 26, feeds: 120 }, seaMarks: [{ lng: 1, lat: 2, km: 15, water: false }], airfields: [{ lng: 3, lat: 4 }] });
  assert.equal(kept.arms, "carrier-age");
  assert.deepEqual(kept.shipping, { km: 500, lift: 26, feeds: 120 });
  assert.deepEqual(kept.seaMarks, [{ lng: 1, lat: 2, km: 15, water: false }]);
  assert.deepEqual(kept.airfields, [{ lng: 3, lat: 4 }]);
});
