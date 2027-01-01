/*! Open Historia — multilingual country search tests, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import COUNTRIES from "./generated/countryNames.js";
import { getLanguageOptions, SHIPPED_PACK_LANGUAGES } from "./i18n.js";
import { matchesCountrySearch } from "./countrySearch.js";
import { buildLocalPlaceEntries, searchLocalPlaces } from "./placeSearch.js";
import { placeFeedSearch } from "./placeFeed.js";
import { builtInFlagChoices, filterBuiltInFlags } from "../Editor/builtInFlags.js";
import { filterAndSortCountryRelations } from "../Game/GameUI/countryDiplomacyView.js";
import { filterStartingPolities } from "../Game/GameUI/startingConditionsProjection.js";

test("Russian short and formal names find the same row without changing its identity", () => {
  const kz = Object.freeze({ name: "Republic of Kazakhstan", code: "KAZ" });
  const list = [kz, { name: "Kyrgyzstan", code: "KGZ" }, { name: "France", code: "FRA" }];
  for (const q of ["Казахстан", "  каз ", "КаЗаХ", "РЕСПУБЛИКА КАЗАХСТАН", "Kazakhstan", "KAZ"]) {
    assert.deepEqual(list.filter(c => matchesCountrySearch(q, c.name, c.code)), [kz], q);
  }
  assert.equal(matchesCountrySearch("К", "Kazakhstan"), true);
  assert.equal(matchesCountrySearch("K", "Kazakhstan"), true);
  assert.equal(matchesCountrySearch("Казахстан", "Kazakhstan"), true);
  assert.equal(matchesCountrySearch("Казахстан", "The Steppes", "KAZ"), true);
  assert.equal(matchesCountrySearch("Казахстан", "The Steppes", "custom"), false);
  assert.equal(matchesCountrySearch("Казахстан", "Republic of Kazakhstan"), true);
  assert.equal(matchesCountrySearch("земля", "Новая Земля"), true);
  assert.strictEqual(filterStartingPolities(list, "каз KAZ")[0], kz);
  assert.deepEqual(filterStartingPolities(list.slice(1), "Казахстан"), []);
});

test("Every translated stock country label in every shipped language pack finds its country", () => {
  for (const language of SHIPPED_PACK_LANGUAGES) {
    const pack = JSON.parse(readFileSync(new URL(`../../public/lang/${language}.json`, import.meta.url), "utf8"));
    for (const [code, name] of Object.entries(COUNTRIES)) {
      const label = pack[name];
      if (label) assert.ok(matchesCountrySearch(label, name, code), `${language}: ${label} → ${code}`);
    }
  }
});

test("Russian search recognizes common variants and ё/е", () => {
  for (const [q, name] of [["США", "United States"], ["Объединенные Арабские Эмираты", "United Arab Emirates"],
    ["Кыргызстан", "Kyrgyzstan"], ["Киргизия", "Kyrgyzstan"], ["Южная Корея", "South Korea"],
    ["РФ", "Russian Federation"], ["Белоруссия", "Belarus"], ["Китай", "China"]]) {
    assert.ok(matchesCountrySearch(q, name), q);
  }
  assert.ok(!matchesCountrySearch("Турция", "Northern Cyprus"));
  assert.ok(!matchesCountrySearch("Великобритания", "Akrotiri and Dhekelia"));
});

test("Country search works across the game's languages, including those without a shipped pack", () => {
  const languages = getLanguageOptions().map(entry => entry.code);
  for (const locale of Intl.DisplayNames.supportedLocalesOf(languages)) {
    const names = new Intl.DisplayNames(locale, { type: "region", fallback: "none" });
    for (const [region, country] of [["KZ", "Kazakhstan"], ["CN", "China"], ["IN", "India"], ["PK", "Pakistan"]]) {
      const label = names.of(region);
      if (label) assert.ok(matchesCountrySearch(label, country), `${locale}: ${label} → ${country}`);
    }
  }
});

test("Localized queries find the original flags by name or prefix without changing the selection", () => {
  const flags = builtInFlagChoices();
  for (const [code, queries] of [
    ["PAK", ["Пакистан", "パキスタン", "باكستان", "پاکستان"]],
    ["CHN", ["中国", "中國", "Китай", "Chine"]],
    ["IND", ["भारत", "インド", "الهند", "Indien"]],
    ["DEU", ["DEUTSCH", "Alemania", "ドイツ"]],
    ["ESP", ["España", "إسبانيا"]],
  ]) {
    const flag = flags.find(item => item.code === code);
    assert.ok(flag, code);
    for (const query of queries) assert.ok(filterBuiltInFlags(flags, query).includes(flag), `${query} → ${code}`);
  }
});

test("A Russian search keeps the original diplomatic counterpart, Rostra key and map coordinates", () => {
  const row = { counterpartName: "Republic of Kazakhstan", counterpart: "Kazakhstan" };
  assert.strictEqual(filterAndSortCountryRelations([row], { search: "Казахстан" })[0], row);
  const hits = placeFeedSearch({ query: "каз", countries: ["Kazakhstan", "Kazakhstan", "Canada"] });
  assert.deepEqual(hits.map(hit => hit.polityKey), ["Kazakhstan"]);
  const polityOverrides = { Kazakhstan: { name: "Kazakhstan" } };
  const polities = [{ owner: "Kazakhstan", lng: 68, lat: 48 }];
  const entries = buildLocalPlaceEntries({ polities, polityOverrides, includeStockAliases: true });
  const local = searchLocalPlaces(entries, "Казахстан");
  assert.deepEqual(local.map(r => [r.key, r.lng, r.lat]), [["polity:Kazakhstan", 68, 48]]);
  assert.strictEqual(searchLocalPlaces(entries, "Kazakhstan")[0], local[0]);
  const stock = buildLocalPlaceEntries({ polityOverrides, includeStockAliases: true });
  assert.equal(searchLocalPlaces(stock, "каз")[0].lookup, "Kazakhstan");
  assert.equal(searchLocalPlaces(buildLocalPlaceEntries({ polityOverrides }), "каз").length, 0);
});

test("Map and Rostra return the same canonical country across scripts and never add absent countries", () => {
  const countries = ["Kazakhstan", "China", "Japan", "Germany", "Pakistan", "India"];
  const polities = countries.map((owner, index) => ({ owner, lng: index + 10, lat: index + 20 }));
  const entries = buildLocalPlaceEntries({ polities });
  for (const [query, owner] of [
    ["Қазақстан", "Kazakhstan"], ["哈萨克斯坦", "Kazakhstan"], ["哈薩克斯坦", "Kazakhstan"], ["中国", "China"], ["中國", "China"],
    ["日本", "Japan"], ["Deutschland", "Germany"], ["Alemania", "Germany"],
    ["باكستان", "Pakistan"], ["भारत", "India"],
  ]) {
    const place = entries.find(entry => entry.key === "polity:" + owner);
    assert.ok(place, owner);
    assert.strictEqual(searchLocalPlaces(entries, query)[0], place, query);
    assert.equal(placeFeedSearch({ query, countries })[0]?.polityKey, owner, query);
  }
  assert.deepEqual(searchLocalPlaces(entries, "Ελλάδα"), []);
  assert.deepEqual(placeFeedSearch({ query: "Ελλάδα", countries }), []);
});
