/*! Open Historia — local names stay attached to their regions. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import regions from "./generated/regionIndex.js";
import { getUiLanguageOptions, hasShippedPack } from "./i18n.js";
import { buildCustomCityIndex, buildLocalPlaceEntries, searchLocalPlaces } from "./placeSearch.js";
import english from "./generated/cityAliases.js";
import { addLocalCitySpellings, cityAliases, localCitySpelling, localCountrySpelling, loadRegionLabels, regionNames, regionAliases, regionKey } from "./regionLabels.js";
import { resolveRegionName } from "./regionNameFixes.js";

test("the English index has unique keys and follows the original 2016 map", () => {
  const geo = JSON.parse(readFileSync(new URL("../../server/seed/default/regions.geojson", import.meta.url)));
  const seed = new Map(geo.features.map(({ properties: { id, name } }) => [id, resolveRegionName(id, name)]));
  const links = readFileSync(new URL("../../scripts/region-subdivisions.txt", import.meta.url), "utf8")
    .trimEnd().split(/\r?\n/u).map(line => line.split("\t"));
  assert.equal(links.length, regions.length);
  assert.ok(regions.length > 3200);
  assert.equal(new Set(regions.map(([id]) => id)).size, regions.length);
  for (const [i, [id, name, english]] of regions.entries()) {
    assert.equal(seed.get(id), name);
    assert.deepEqual([links[i][0], links[i][2]], [id, name]);
    assert.ok(english && english.trim() === english);
  }
});

test("every supported interface has a table in the same order and the map name always remains searchable", async () => {
  for (const { code: language } of getUiLanguageOptions()) {
    assert.ok(await loadRegionLabels(language), language);
    for (const [id, name, english] of regions) {
      const row = regionNames(id, name, { language });
      const aliases = regionAliases(row);
      assert.ok(aliases.includes(name) && aliases.includes(english) && aliases.includes(row.label));
      assert.ok(row.label && row.label.trim() === row.label && !/[↑∅]/u.test(row.label), language + " " + id);
    }
  }
});

test("the capital and the surrounding region have separate IDs, including on a language change", async () => {
  await Promise.all(["ru", "da", "ru", "zh", "uk"].map(loadRegionLabels));
  const pair = (a, b, language) => [a, b].map(id => regionNames(id, regions.find(row => row[0] === id)[1], { language }).label);
  assert.deepEqual(pair("BLR.5_1", "BLR.7_1", "ru"), ["Минская область", "Минск"]);
  assert.deepEqual(pair("UKR.11_1", "UKR.12_1", "uk"), ["Київ", "Київська область"]);
  assert.deepEqual(pair("UKR.11_1", "UKR.12_1", "da"), ["Kyiv", "Kyiv oblast"]);
  assert.deepEqual(pair("RUS.43_1", "RUS.44_1", "zh"), ["莫斯科", "莫斯科州"]);
  assert.deepEqual(pair("USA.9_1", "USA.48_1", "ru"), ["Округ Колумбия", "Штат Вашингтон"]);
  assert.deepEqual(pair("BLR.7_1", "BLR.5_1", "en"), ["Minsk", "Minsk Region"]);
  assert.equal(await loadRegionLabels("../en"), false);
});

test("scenario names and deliberate renames win, and a partial translation never invents a district", async () => {
  await loadRegionLabels("ru");
  const language = "ru";
  const id = "ESP.8_1", name = "Comunidad de Madrid";
  const row = regionNames(id, name, { language, renames: { [id]: "New City" } });
  assert.equal(row.label, "New City");
  for (const alias of [name, "New City", "Мадридское сообщество", "Community of Madrid"]) {
    assert.ok(regionAliases(row).includes(alias));
  }
  assert.equal(regionNames(id, "North Shore", { language }).label, "North Shore");
  assert.equal(regionNames("custom", name, { language }).label, name);
  assert.equal(regionNames("ESP.7_1", "Ceuta y Melilla", { language }).label, "Сеута и Мелилья");
  assert.equal(regionKey("ΜΆΛΑΓΑ"), regionKey("Μαλαγα"));
  assert.notEqual(regionKey("द"), regionKey("दी"));
  assert.equal(regionKey("Львів"), regionKey("ЛЬВІВ"));
});

test("simplified, traditional and alternate spellings lead to the same Chinese district", async () => {
  await loadRegionLabels("zh");
  const district = regionNames("ESP.1_1", "Andalucía", { language: "zh" });
  assert.equal(district.label, "安达卢西亚");
  for (const variant of ["安達魯西亞", "安达鲁西亚", "安达卢西亚", "Andalucía", "Andalusia"]) {
    assert.ok(regionAliases(district).includes(variant));
  }
});

test("stock corrections are only applied to unnamed areas", () => {
  const language = "en";
  assert.equal(resolveRegionName("GBR.1_1", "NA"), "England");
  assert.equal(resolveRegionName("GBR.1_1", "South Coast", { england: "Wessex" }), "South Coast");
  assert.equal(resolveRegionName("IRL.4_1", "Connacht"), "Connacht");
  assert.equal(regionNames("GBR.1_1", "South Coast", { language, renames: {} }).label, "South Coast");
  assert.equal(regionNames("GBR.1_1", "South Coast", { language, renames: { "gbr.1_1": "East" } }).label, "East");
});

const cityData = JSON.parse(readFileSync(new URL("../../server/seed/default/cities.geojson", import.meta.url)));
const cities = buildCustomCityIndex(cityData);

test("each additional spelling points to a single original city and stays off other maps", async () => {
  const rows = new Map(cities.map(row => [row.name, row]));
  for (const { code } of getUiLanguageOptions()) {
    if (hasShippedPack(code)) {
      const pack = JSON.parse(readFileSync(new URL("../../public/lang/" + code + ".json", import.meta.url)));
      assert.ok(cities.every(city => !!pack[city.name]?.trim()), code);
      continue;
    }
    await loadRegionLabels(code);
    const words = code === "en" ? english : (await import("./generated/cityLabels/" + code + ".js")).default;
    assert.ok(Object.keys(words).length > 0);
    for (const [name, [, , ...aliases]] of Object.entries(words)) {
      const row = rows.get(name);
      assert.ok(row);
      assert.ok(!["Gao", "Charleston"].includes(name));
      const extra = cityAliases(row, code);
      assert.ok(aliases.every(word => word && extra.includes(word)), code + " " + name);
      assert.deepEqual(cityAliases({ ...row, lng: row.lng + .001 }, code), []);
      assert.deepEqual(cityAliases({ ...row, name: "Custom" }, code), []);
    }
  }
});

test("current, translated and alternate city spellings share a point, including after a rename", async () => {
  const targets = cities.filter(row => ["Áth Cliath", "Moskva", "Kyyiv", "Minsk"].includes(row.name));
  for (const [code, name, alias] of [["en", "Áth Cliath", "Dublin"], ["el", "Moskva", "Μόσχα"],
    ["he", "Minsk", "מינסק"], ["fi", "Kyyiv", "Kiova"], ["lt", "Kyyiv", "Kijevas"]]) {
    await loadRegionLabels(code);
    const entries = buildLocalPlaceEntries({ cities: targets, extraNames: row => cityAliases(row, code),
      cityRenames: { [name]: "New Town" } });
    const first = query => searchLocalPlaces(entries, query, 1)[0];
    assert.equal(first(alias).name, "New Town");
    assert.equal(first(alias), first(name));
    assert.equal(first(alias), first("New Town"));
  }
});

test("city labels agree with search without overwriting scenario text or an unrelated town", async () => {
  await loadRegionLabels("he");
  const minsk = cities.find(row => row.name === "Minsk");
  const point = { geometry: { coordinates: [minsk.lng, minsk.lat] } };
  const names = new Map();
  assert.equal(localCitySpelling(minsk, "he"), "מינסק");
  assert.equal(localCitySpelling(minsk, "en"), "");
  addLocalCitySpellings(names, [point], ["Minsk"], "he");
  assert.equal(names.get("Minsk"), "מינסק");
  const custom = new Map([["Minsk", "New City"]]);
  addLocalCitySpellings(custom, [point], ["Minsk"], "he");
  assert.equal(custom.get("Minsk"), "New City");
  const duplicates = new Map();
  addLocalCitySpellings(duplicates, [point, { geometry: { coordinates: [17, 25] } }], ["Minsk", "Minsk"], "he");
  assert.equal(duplicates.size, 0);
  assert.equal(localCountrySpelling("Ukraine", "he"), "אוקראינה");
  assert.equal(localCountrySpelling("Northern Cyprus", "he"), "");
  assert.equal(localCountrySpelling("My capital", "he"), "");
});
