/*! Open Historia — country search in Cheats, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SHIPPED_PACK_LANGUAGES } from "../../runtime/i18n.js";
import { cheatCountryChoices, cheatCountryRows, findCheatCountries } from "./cheatCountrySearch.js";

const read = file => JSON.parse(readFileSync(new URL("../../../" + file, import.meta.url), "utf8"));
const world = read("server/seed/default/world.json");
const choices = cheatCountryChoices(
  Object.entries(world.polityOverrides).map(([code, { name }]) => ({ code, name })), world, {},
);
const english = cheatCountryRows(choices, () => null, "en");
const translated = (language, pack) => cheatCountryRows(choices, name => pack[name], language);

test("the visible prefix wins, preserves the scenario key and uses a local flag", () => {
  const russian = translated("ru", read("public/lang/ru.json"));
  const [first] = findCheatCountries(russian, "  бЕЛ  ");
  assert.equal(first.label, "Беларусь");
  assert.equal(first.code, "Belarus");
  assert.equal(first.flagUrl, "/flags/by.svg");
  for (const query of ["Белоруссия", "Belarus", "白俄罗斯"]) {
    assert.equal(findCheatCountries(russian, query)[0].code, first.code);
  }
  assert.equal(findCheatCountries(russian, "   "), russian);
  assert.deepEqual(findCheatCountries(russian, "nothing named 52525"), []);
});

test("every Modern Day country can be found by its shipped name even outside that language", () => {
  const englishByCode = new Map(english.map(row => [row.code, row]));
  for (const language of SHIPPED_PACK_LANGUAGES) {
    const pack = read("public/lang/" + language + ".json");
    const rows = translated(language, pack);
    assert.equal(rows.length, choices.length);
    for (const row of rows) {
      const term = pack[row.name];
      assert.ok(term, language + " is missing " + row.name);
      assert.equal(row.label, term);
      // Check each membership in isolation instead of scanning the entire
      // list for each country and language. Ordering is tested separately.
      for (const entry of [row, englishByCode.get(row.code)]) {
        assert.equal(findCheatCountries([entry], term)[0]?.code, row.code, language + " " + term);
      }
    }
  }
});

test("other scripts, historical names, accents and punctuation work without changing languages", () => {
  for (const term of ["  Қазақстан", "Казахстан", "哈萨克斯坦", "哈薩克斯坦", "Kazakhstan"]) {
    assert.equal(findCheatCountries(english, term)[0]?.code, "Kazakhstan");
  }
  for (const [term, code] of [
    ["Абхазия", "Abkhazia"], ["кабо верде", "Cape Verde"], ["Кот-д’Ивуар", "Ivory Coast"],
    ["Viet Nam", "Vietnam"], ["Việt Nam", "Vietnam"], ["В’єтнам", "Vietnam"],
  ]) assert.equal(findCheatCountries(english, term)[0]?.code, code, term);
});

test("identical names remain separate and scenario flags and aliases follow their exact IDs", () => {
  const countries = [{ code: "demo.2", name: "Nova" }, { code: "demo.1", name: "Nova" }];
  const custom = { polityOverrides: {
    "demo.1": { name: "Nova", aliases: ["Nóva Prime"], formerNames: ["Alba"] },
    "demo.2": { name: "Nova", aliases: ["Nova East"] },
  } };
  const flags = { "demo.1": "https://flagcdn.com/gb.svg", "demo.2": "javascript:alert(1)" };
  const rows = cheatCountryRows(cheatCountryChoices(countries, custom, flags),
    key => ({ Nova: "Нова", Alba: "Альба" })[key], "ru");
  assert.deepEqual(findCheatCountries(rows, "Нова").map(row => row.code), ["demo.1", "demo.2"]);
  assert.ok(rows.every(row => row.duplicate));
  for (const term of ["demo.1", "nova prime", "Alba", "альба"]) {
    assert.equal(findCheatCountries(rows, term)[0]?.code, "demo.1");
  }
  assert.equal(findCheatCountries(rows, "East")[0]?.code, "demo.2");
  assert.equal(rows[0].flagUrl, "/flags/gb.svg");
  assert.equal(rows[1].flagUrl, null);
  assert.deepEqual(countries.map(row => row.code), ["demo.2", "demo.1"]);
});

test("the exact country sorts ahead of prefixes and infixes even with a missing locale", () => {
  const rows = cheatCountryRows([
    { code: "c", name: "Old North" }, { code: "b", name: "North Islands" }, { code: "a", name: "North" },
  ], () => null, "unknown_locale");
  assert.deepEqual(findCheatCountries(rows, "north").map(row => row.code), ["a", "b", "c"]);
});
