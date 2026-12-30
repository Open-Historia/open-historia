/*! Open Historia — campaign setup and display currency. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { DIFFICULTY_LEVELS } from "../../runtime/difficulty.js";
import { ECONOMIC_DISPLAY_CURRENCIES } from "../../runtime/economicDisplayCurrency.js";
import { SHIPPED_PACK_LANGUAGES } from "../../runtime/i18n.js";
import { currencyNames } from "./useCurrencyName.js";

const source = name => fs.readFileSync(new URL(name, import.meta.url), "utf8");

test("choosing a country, opening difficulty and starting are separate actions", () => {
  const menu = source("libraryBar.jsx");
  const map = source("CountryPickerMap.jsx");
  assert.match(menu, /onPickCountry=\{pickCountry\}/);
  assert.match(menu, /const pickCountry = \(countryCode\) => setSelectedCountryCode\(countryCode\);/);
  assert.match(map, /aria-pressed=\{selectedCountryCode === c\.code\}/);
  assert.match(menu, /searchText=\{countryQuery\}/);
  assert.match(menu, /newGame\.chooseDifficulty" disabled=\{!canChooseLevel\}/);
  assert.match(menu, /setDifficultyPick\(\{ countryCode: selectedCountryCode \}\)/);
  assert.match(menu, /DIFFICULTY_LEVELS\.map\(level =>/);
  assert.match(menu, /onClick=\{\(\) => setSelectedLevel\(level\.id\)\}/);
  assert.doesNotMatch(menu, /onClick=\{[^}]*startWithDifficulty\(/);
  assert.match(menu, /onClick=\{startWithDifficulty\} disabled=\{!selectedLevel\}/);
  assert.match(menu, /if \(!draft \|\| launching\.current \|\| !DIFFICULTY_LEVELS\.some/);
  assert.match(menu, /setDifficultyPick\(null\)[^>]+newGame\.back"/s);
  assert.ok(DIFFICULTY_LEVELS.some(({ id }) => id === "medium"));
});

test("currency options preserve the code, use the chosen language and survive an unknown locale", () => {
  const baseline = JSON.stringify(ECONOMIC_DISPLAY_CURRENCIES);
  for (const language of Intl.DisplayNames.supportedLocalesOf(SHIPPED_PACK_LANGUAGES)) {
    const local = currencyNames(language);
    const names = new Intl.DisplayNames(language, { type: "currency", fallback: "none" });
    for (const { code, name } of ECONOMIC_DISPLAY_CURRENCIES) {
      assert.equal(local(code, name), language === "en" ? name : names.of(code) || name);
    }
  }
  assert.equal(currencyNames("invalid locale")("USD", "US dollar"), "US dollar");
  assert.equal(JSON.stringify(ECONOMIC_DISPLAY_CURRENCIES), baseline);
  for (const file of ["libraryBar.jsx", "ScenarioStartingConditions.jsx", "settings.jsx"]) {
    assert.match(source(file), /value=\{code\}[^\n]*\{currencyName\(code, name\)\}/);
  }
});
