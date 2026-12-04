/*! Open Historia — the countries the block pickers offer: the tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Editor/achievements/pickerCountries.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { countryPickerNames, pickerOptions, setPickerData } from "./blockDefinitions.js";

// Review 2026-12-03, M6: the facts compare owners by name, so the picker
// offers (and stores) the name, never the polity's key.
test("M6: a scenario's countries are offered by the names the game compares", () => {
  const options = [{ code: "FRA", name: "French Republic" }, { code: "ESP", name: "Spain" }, { code: "NOV", name: "" }, { code: "ESP", name: "Spain" }];
  assert.deepEqual(countryPickerNames(options), ["French Republic", "Spain", "NOV"]);
  setPickerData({ countries: countryPickerNames(options) });
  const menu = pickerOptions("country", { current: "FRA" });
  assert.ok(menu.some(([label, value]) => label === "French Republic" && value === "French Republic"));
  // A program written before keeps its value in the menu.
  assert.ok(menu.some(([, value]) => value === "FRA"));
  setPickerData({});
});

test("M6: the Workshop's achievements tab fills the picker by name", () => {
  const text = fs.readFileSync(new URL("../../Game/GameUI/ScenarioAchievementsPanel.jsx", import.meta.url), "utf8");
  assert.match(text, /countries: countryPickerNames\(countryOptions\)/);
});
