/*! Open Historia — the search bar's own places: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/placeSearch.test.js
//
// The map's place search (placeSearch.js): the places this world invented or
// renamed, how a typed query ranks them, how one place found twice is shown
// once, and how geocoder results are ordered and framed.

import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCityPlaceEntries,
  cityPlaceDetail,
  buildCustomCityIndex,
  buildGroupIndex,
  buildLocalPlaceEntries,
  buildPolityIndex,
  buildPolityPlaceEntries,
  buildRenamePlaceEntries,
  dedupeGeocodedPlaces,
  formatGeocodedPlace,
  geocodedPlaceFraming,
  getWorldPlaceIndex,
  normalizePlaceText,
  publishGroupIndex,
  rankGeocodedPlaces,
  searchLocalPlaces,
} from "./placeSearch.js";

const city = (name, lng, lat, extra = {}) => ({ name, lng, lat, tier: 2, capital: false, population: 100000, ...extra });
const names = (entries) => entries.map((entry) => entry.name);

const cityFeature = (name, lng, lat, properties = {}) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lng, lat] },
  properties: { city: name, ...properties },
});

const labelSite = (owner, lng, lat, properties = {}) => ({
  geometry: { coordinates: [lng, lat] },
  properties: { owner, labelSiteRole: "sovereign", ...properties },
});

const photon = (name, osmValue, properties = {}) => ({
  geometry: { coordinates: [0, 0] },
  properties: { name, osm_value: osmValue, ...properties },
});

const site = (owner, lng, lat, priorityScale, properties = {}) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lng, lat] },
  properties: { owner, priorityScale, ...properties },
});

test("a whole-name match outranks a prefix, which outranks a word inside the name", () => {
  const entries = buildLocalPlaceEntries({
    cities: [city("Port Vale", 0, 0), city("Valencia", 10, 10), city("Vale", 20, 20), city("Evaleen", 30, 30)],
  });
  assert.deepEqual(names(searchLocalPlaces(entries, "vale", 4)), ["Vale", "Valencia", "Port Vale", "Evaleen"]);
});

test("between equally good matches the more prominent place comes first", () => {
  const entries = buildLocalPlaceEntries({
    cities: [city("Springfield", 0, 0, { tier: 1, population: 900 }), city("Springfield", 40, 40, { capital: true, population: 2000000 })],
  });
  const [first] = searchLocalPlaces(entries, "springfield", 2);
  assert.equal(first.lng, 40, "the capital");
});

test("a place listed twice close together is shown once, and far apart twice", () => {
  const entries = buildLocalPlaceEntries({
    cities: [city("Brest", -4.49, 48.39), city("Brest", 23.7, 52.1)],
    // Its family as the skip gave it (runtime/markerFamily.js): what makes it prominent.
    markers: [{ id: "m1", name: "Brest", kind: "naval base", family: "military", lng: -4.5, lat: 48.4 }],
  });
  const brests = searchLocalPlaces(entries, "brest", 5);
  assert.equal(brests.length, 2, "the structure in Brittany folds into the city, the one in Belarus stays");
  assert.equal(brests[0].source, "marker", "the structure is the one kept");
});

test("a renamed city is found by its new name and its old one", () => {
  const entries = buildLocalPlaceEntries({
    cities: [city("Leningrad", 30.3, 59.9)],
    cityRenames: { leningrad: "Saint Petersburg", stalingrad: "Volgograd" },
  });
  const [renamed] = searchLocalPlaces(entries, "leningrad", 1);
  assert.equal(renamed.name, "Saint Petersburg");
  assert.match(renamed.detail, /formerly Leningrad/);
  // A stock city with no row of its own: the new name, and the old one to geocode.
  const [elsewhere] = searchLocalPlaces(entries, "volgograd", 1);
  assert.equal(elsewhere.source, "rename");
  assert.equal(elsewhere.lookup, "stalingrad");
});

test("a group is found by its name or a former one, at its label", () => {
  const groups = buildGroupIndex([
    { type: "Feature", properties: { group: "Northern Militia", regions: 3 }, geometry: { type: "Point", coordinates: [36.2, 49.9] } },
  ]);
  const entries = buildLocalPlaceEntries({
    groups,
    groupRecords: { "Northern Militia": { name: "Northern Militia", formerNames: ["People's Guard"] } },
  });
  const [byName] = searchLocalPlaces(entries, "northern mil", 1);
  assert.deepEqual([byName.source, byName.lng, byName.lat, byName.detail], ["group", 36.2, 49.9, "Group"]);
  assert.equal(searchLocalPlaces(entries, "people s guard", 1)[0]?.name, "Northern Militia");
});

test("a group named for the town it holds is listed beside the town", () => {
  const entries = buildLocalPlaceEntries({
    cities: [city("Donetsk", 37.8, 48.0)],
    groups: [{ group: "Donetsk", lng: 37.9, lat: 48.1, regions: 1 }],
  });
  assert.deepEqual(searchLocalPlaces(entries, "donetsk", 3).map((entry) => entry.source).sort(), ["city", "group"]);
});

test("a unit is found by name and opens its card", () => {
  const entries = buildLocalPlaceEntries({
    units: [
      { id: "u1", name: "3rd Army", type: "armor", ownerCode: "France", lng: 4.8, lat: 45.7 },
      { id: "u2", name: "Nameless", type: "infantry", ownerCode: "France" },
    ],
  });
  const [army] = searchLocalPlaces(entries, "3rd army", 1);
  assert.equal(army.detail, "Armor · France");
  assert.deepEqual(army.payload, { source: "unit", id: "u1", lngLat: { lng: 4.8, lat: 45.7 } });
  assert.equal(searchLocalPlaces(entries, "nameless", 1).length, 0, "a unit with no position is not offered");
});

test("the group index is published and cleared like the others", () => {
  publishGroupIndex([{ type: "Feature", properties: { group: "Cartel", regions: 2 }, geometry: { type: "Point", coordinates: [-99, 19] } }]);
  assert.deepEqual(getWorldPlaceIndex().groups, [{ group: "Cartel", lng: -99, lat: 19, regions: 2 }]);
  publishGroupIndex(null);
  assert.deepEqual(getWorldPlaceIndex().groups, []);
});

test("place text is folded for matching: accents, case and punctuation", () => {
  assert.equal(normalizePlaceText("São Paulo"), "sao paulo");
  assert.equal(normalizePlaceText("  Saint-Denis!  "), "saint denis");
  assert.equal(normalizePlaceText(null), "");
});

test("the city index keeps named points only, with tiers clamped", () => {
  const rows = buildCustomCityIndex({
    features: [
      cityFeature("Rome", 12.5, 41.9, { tier: 9, capital: "primary", population: 2_800_000 }),
      cityFeature("", 0, 0),
      { geometry: { coordinates: ["x", 1] }, properties: { city: "Nowhere" } },
      { properties: { city: "No geometry" } },
      cityFeature("Ostia", 12.3, 41.7, { name: "ignored", tier: 0 }),
    ],
  });
  assert.deepEqual(rows.map((row) => [row.name, row.tier, row.capital]), [["Rome", 4, true], ["Ostia", 1, false]]);
  assert.deepEqual(buildCustomCityIndex(null), []);
});

test("a renamed city is found by both names and says what it was", () => {
  const [entry] = buildCityPlaceEntries(
    [{ name: "Constantinople", lng: 28.97, lat: 41.01, tier: 3, capital: false, population: 500_000 }],
    { constantinople: "Istanbul" },
  );
  assert.equal(entry.name, "Istanbul");
  assert.deepEqual(entry.aliases, ["istanbul", "constantinople"]);
  assert.equal(entry.detail, "Major city · 500k people · formerly Constantinople");
});

test("a rename of a city with no local point geocodes the old name", () => {
  const entries = buildRenamePlaceEntries(
    { "saint petersburg": "Leningrad", rome: "Roma" },
    [{ name: "Rome" }],
  );
  assert.equal(entries.length, 1, "a city the map already holds needs no rename entry");
  assert.equal(entries[0].name, "Leningrad");
  assert.equal(entries[0].lookup, "saint petersburg");
  assert.equal(entries[0].detail, "formerly Saint Petersburg");
  assert.deepEqual(entries[0].aliases, ["leningrad", "saint petersburg"]);
});

test("each polity is placed at its most prominent sovereign label site", () => {
  const rows = buildPolityIndex([
    labelSite("Avalon", 1, 1, { priorityScale: 2 }),
    labelSite("Avalon", 5, 5, { priorityScale: 9 }),
    labelSite("Avalon", 7, 7, { labelSiteRole: "exclave", priorityScale: 99 }),
    labelSite("", 3, 3),
    { geometry: {}, properties: { owner: "Lyonesse", labelKind: "polity", anchorLng: 2, anchorLat: 3 } },
    { geometry: { coordinates: [0, 0] }, properties: { owner: "Water", labelKind: "sea" } },
  ]);
  assert.deepEqual(rows, [
    { owner: "Avalon", lng: 5, lat: 5, weight: 9 },
    { owner: "Lyonesse", lng: 2, lat: 3, weight: 0 },
  ]);
});

test("a polity's search home is its primary label site even when a dependency is larger", () => {
  const rows = buildPolityIndex([
    site("__part_denmark_0__", -40, 72, 900, { sourceOwner: "Kingdom of Denmark", labelSiteRole: "sovereign-secondary" }),
    site("Kingdom of Denmark", 10, 56, 120, { labelSiteRole: "sovereign-primary" }),
  ]);
  assert.deepEqual(rows, [{ owner: "Kingdom of Denmark", lng: 10, lat: 56, weight: 120 }]);
});

test("without a primary site the most prominent label site is the home", () => {
  const rows = buildPolityIndex([
    site("__part_a__", 1, 1, 10, { sourceOwner: "Atlantis", labelSiteRole: "sovereign-secondary" }),
    site("__part_b__", 2, 2, 30, { sourceOwner: "Atlantis", labelSiteRole: "sovereign-secondary" }),
  ]);
  assert.deepEqual(rows, [{ owner: "Atlantis", lng: 2, lat: 2, weight: 30 }]);
});

test("the polity index skips non-sovereign label sites", () => {
  const rows = buildPolityIndex([
    site("__territory_x__", 5, 5, 99, { sourceOwner: "Atlantis", labelKind: "territory", labelSiteRole: "geographic-territory" }),
    site("Atlantis", 0, 0, 1, { labelKind: "polity" }),
  ]);
  assert.deepEqual(rows, [{ owner: "Atlantis", lng: 0, lat: 0, weight: 1 }]);
});

test("a polity is found by its current name, its key and its former names", () => {
  const [entry] = buildPolityPlaceEntries(
    [{ owner: "Avalon", lng: 5, lat: 5 }],
    { Avalon: { name: "Kingdom of Avalon", aliases: ["The Isle"], formerNames: ["Old Avalon"] } },
  );
  assert.equal(entry.name, "Kingdom of Avalon");
  assert.deepEqual(entry.aliases, ["kingdom of avalon", "avalon", "the isle", "old avalon"]);
  assert.equal(entry.key, "polity:Avalon");
});

test("a renamed real country with no label site is geocoded by its key; others are not added", () => {
  const entries = buildPolityPlaceEntries([], {
    France: { name: "Gaul" },
    Germany: { name: "Germany" },
    "Invented Land": { name: "Somewhere Else" },
  });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, "Gaul");
  assert.equal(entries[0].lookup, "France");
  assert.equal(entries[0].lng, undefined);
});

test("one place found twice nearby is shown once; the same name far away is kept", () => {
  const entries = buildLocalPlaceEntries({
    markers: [{ id: "m1", name: "Kyiv", kind: "fortress", lng: 30.5, lat: 50.45 }],
    cities: [
      { name: "Kyiv", lng: 30.52, lat: 50.45, tier: 4, capital: true, population: 0 },
      { name: "Springfield", lng: -89.6, lat: 39.8, tier: 2, capital: false, population: 0 },
      { name: "Springfield", lng: -72.6, lat: 42.1, tier: 2, capital: false, population: 0 },
    ],
  });
  const kyiv = entries.filter((entry) => entry.name === "Kyiv");
  assert.equal(kyiv.length, 1);
  assert.equal(kyiv[0].source, "marker", "the first one found is kept");
  assert.equal(entries.filter((entry) => entry.name === "Springfield").length, 2);
});

test("search ranks exact, then prefix, then word, then any match", () => {
  const entries = [
    { name: "Newport", aliases: ["newport"], weight: 0 },
    { name: "Old Port", aliases: ["old port"], weight: 0 },
    { name: "Port", aliases: ["port"], weight: 0 },
    { name: "Airport", aliases: ["airport"], weight: 0 },
    { name: "Porto", aliases: ["porto"], weight: 0 },
  ];
  assert.deepEqual(
    searchLocalPlaces(entries, "Port", 10).map((entry) => entry.name),
    ["Port", "Porto", "Old Port", "Airport", "Newport"],
  );
  assert.deepEqual(searchLocalPlaces(entries, "port", 2).map((entry) => entry.name), ["Port", "Porto"]);
  assert.deepEqual(searchLocalPlaces(entries, "  ", 4), []);
  assert.deepEqual(searchLocalPlaces(entries, "port", 0), []);
  assert.deepEqual(searchLocalPlaces(entries, "zzz", 4), []);
});

test("prominence breaks a tie between equally good matches, never a better match", () => {
  const entries = [
    { name: "Paris Village", aliases: ["paris village"], weight: 0 },
    { name: "Paris Hub", aliases: ["paris hub"], weight: 100 },
    { name: "Paris", aliases: ["paris"], weight: 0 },
  ];
  assert.deepEqual(searchLocalPlaces(entries, "paris", 3).map((entry) => entry.name), ["Paris", "Paris Hub", "Paris Village"]);
  // scorePlaceName was removed as unused (c21); the same rule is checked through the search.
  assert.deepEqual(names(searchLocalPlaces(buildLocalPlaceEntries({ cities: [city("Kyōto", 0, 0)] }), "kyo", 1)), ["Kyōto"]);
  assert.deepEqual(names(searchLocalPlaces(buildLocalPlaceEntries({ cities: [city("Kyoto Prefecture", 0, 0)] }), "prefecture", 1)), ["Kyoto Prefecture"]);
});

test("geocoder results keep their order among places and sink what is not a place", () => {
  const ranked = rankGeocodedPlaces([
    photon("Kyoto Station", "station"),
    photon("Kyoto", "city"),
    photon("Kyoto Prefecture", "state"),
    photon("Kyoto Hospital", "hospital"),
  ]);
  assert.deepEqual(ranked.map((feature) => feature.properties.name), ["Kyoto", "Kyoto Prefecture", "Kyoto Station", "Kyoto Hospital"]);
});

test("a geocoded place names at most two parts above it, and the same place once", () => {
  assert.deepEqual(
    formatGeocodedPlace(photon("Springfield", "city", { state: "Illinois", country: "United States" })),
    { primary: "Springfield", region: "Illinois, United States" },
  );
  assert.deepEqual(formatGeocodedPlace(photon("France", "country", { country: "France" })), { primary: "France", region: "Country" });
  const deduped = dedupeGeocodedPlaces([
    photon("Lyon", "city", { country: "France" }),
    photon("Lyon", "city", { country: "France" }),
    photon("", "city"),
    photon("Lyon", "city", { state: "Iowa", country: "United States" }),
  ]);
  assert.equal(deduped.length, 2);
});

test("a geocoded extent is fitted unless it wraps most of the globe", () => {
  const city = photon("Lyon", "city", { extent: [4.7, 45.8, 4.9, 45.7] });
  assert.deepEqual(geocodedPlaceFraming(city).bounds, [[4.7, 45.7], [4.9, 45.8]]);
  assert.equal(geocodedPlaceFraming(city).zoom, 7);
  const wrapped = photon("France", "country", { extent: [-178, 51, 170, -50] });
  assert.equal(geocodedPlaceFraming(wrapped).bounds, null);
  assert.equal(geocodedPlaceFraming(wrapped).zoom, 4);
  assert.equal(geocodedPlaceFraming(photon("Somewhere", "cafe")).zoom, 9);
});

// --- a world that named its places in another script ---
//
// The search box finds the places a world made for itself: the structures the
// AI built, the cities it renamed, a scenario's own countries, its groups and
// units. A game played in Russian names them in Russian, and its player types
// in Russian. A name and a query were both folded to a-z0-9, so both were
// empty: the query searched for nothing, and nothing so named could have been
// found.
const otherScripts = buildLocalPlaceEntries({
  markers: [
    { id: "m1", name: "Береговая батарея «Утёс»", kind: "fortification", ownerCode: "Russian Federation", lng: 33.4, lat: 44.6 },
    { id: "m2", name: "Верфь Левиафан", kind: "shipyard", ownerCode: "Russian Federation", lng: 33.5, lat: 44.62 },
    { id: "m3", name: "Fort Ross", kind: "fortification", ownerCode: "United States", lng: -123.2, lat: 38.5 },
    { id: "m4", name: "旅顺口要塞", kind: "fortification", ownerCode: "China", lng: 121.2, lat: 38.8 },
  ],
  cities: [
    { name: "Saint Petersburg", lng: 30.3, lat: 59.9, tier: 3, capital: false, population: 5_000_000 },
    { name: "Volgograd", lng: 44.5, lat: 48.7, tier: 2, capital: false, population: 1_000_000 },
  ],
  polities: [{ owner: "Новороссия", lng: 37.8, lat: 48 }],
  cityRenames: { "saint petersburg": "Петроград", volgograd: "Сталинград" },
  groups: [{ group: "Донецкое ополчение", lng: 37.9, lat: 48.1, regions: 2 }],
  units: [{ id: "u1", name: "Отряд кораблей Черноморского флота", type: "naval", ownerCode: "Russian Federation", lng: 33.2, lat: 44.8 }],
});
const found = (query, limit = 4) => names(searchLocalPlaces(otherScripts, query, limit));

test("a query in Cyrillic finds the structures, cities, countries, groups and units named in Cyrillic", () => {
  assert.deepEqual(found("батарея"), ["Береговая батарея «Утёс»"]);
  assert.deepEqual(found("ВЕРФЬ"), ["Верфь Левиафан"], "case folds in any script");
  assert.deepEqual(found("утес"), ["Береговая батарея «Утёс»"], "and so do accents: ё is е to a search");
  assert.deepEqual(found("Петроград"), ["Петроград"], "a city by the name it was given");
  assert.deepEqual(found("Сталин"), ["Сталинград"], "from the start of its name");
  assert.deepEqual(found("Новороссия"), ["Новороссия"]);
  assert.deepEqual(found("ополчение"), ["Донецкое ополчение"]);
  assert.deepEqual(found("Черноморского"), ["Отряд кораблей Черноморского флота"]);
  assert.deepEqual(found("крепость"), [], "what nothing is called is not found");
});

test("and in Chinese", () => {
  assert.deepEqual(found("旅顺"), ["旅顺口要塞"]);
  assert.deepEqual(found("要塞"), ["旅顺口要塞"]);
  assert.deepEqual(found("东京"), []);
});

test("a query in Latin letters finds what it always found", () => {
  assert.deepEqual(found("fort"), ["Fort Ross"]);
  assert.deepEqual(found("saint pet"), ["Петроград"], "a renamed city still answers to the name the map knew");
  assert.deepEqual(found(""), []);
  assert.deepEqual(found("   "), []);
  assert.deepEqual(found("!!!"), [], "punctuation alone is still no query");
  assert.equal(normalizePlaceText("  Санкт-Петербург! "), "санкт петербург");
});

// The geocoder answers a query typed in Cyrillic or Japanese in that script.
// Folded to a-z0-9 every such name was the same empty name: a place's region
// was taken for a repeat of its own name and left off, and every city in the
// answer was "the same place" as the first, so one result was shown.
test("geocoded places named in another script keep their region and are each shown", () => {
  const results = [
    photon("Москва", "city", { state: "Москва", country: "Россия" }),
    photon("Тула", "city", { state: "Тульская область", country: "Россия" }),
    photon("Казань", "city", { state: "Татарстан", country: "Россия" }),
    photon("Казань", "city", { state: "Татарстан", country: "Россия" }),
    photon("東京", "city", { country: "日本" }),
    photon("大阪", "city", { country: "日本" }),
  ];
  assert.deepEqual(formatGeocodedPlace(results[0]), { primary: "Москва", region: "Россия" }, "its own name is not repeated above it");
  assert.deepEqual(formatGeocodedPlace(results[1]), { primary: "Тула", region: "Тульская область, Россия" });
  assert.deepEqual(formatGeocodedPlace(results[4]), { primary: "東京", region: "日本" });
  assert.deepEqual(dedupeGeocodedPlaces(results).map((feature) => feature.properties.name), ["Москва", "Тула", "Казань", "東京", "大阪"]);
});

test("translated city and marker labels find the original map object offline", () => {
  const local = {
    cities: [city("Minsk", 27.5, 53.9), city("Constantinople", 28.97, 41.01)],
    markers: [{ name: "Kremlin", kind: "landmark", id: "m", lng: 37.6, lat: 55.8 }],
    cityRenames: { constantinople: "Istanbul", london: "Londinium" },
  };
  const labels = { Minsk: "Минск", Constantinople: "Константинополь", Istanbul: "Стамбул", Kremlin: "Кремль", London: "Лондон" };
  const places = buildLocalPlaceEntries({ ...local, translate: word => labels[word] });
  const first = query => searchLocalPlaces(places, query)[0];
  assert.equal(first("МИНСК"), first("Minsk"));
  assert.equal(first("минс").payload.name, "Minsk");
  assert.equal(first("Констант"), first("Стамбул"));
  assert.equal(first("Стамб").name, "Istanbul");
  assert.equal(first("кремль").payload.id, "m");
  assert.equal(first("Лонд").lookup, "london");
  assert.deepEqual(searchLocalPlaces(buildLocalPlaceEntries(local), "Минск"), []);
  const chinese = buildLocalPlaceEntries({ ...local, translate: word => word === "Minsk" ? "明斯克" : null });
  assert.equal(searchLocalPlaces(chinese, "明")[0].key, first("Минск").key);
});

test("city results format the population and former name in the language of the search", () => {
  const [place] = buildCityPlaceEntries([city("Minsk", 27, 53, { capital: true, population: 1814800 })], { minsk: "New Minsk" });
  const digits = new Intl.NumberFormat("ru", { notation: "compact", maximumSignificantDigits: 3 });
  const labels = { Minsk: "Минск", Capital: "Столица" };
  const words = (key, vars) => labels[key] ?? (key === "{{population}} people" ? vars.population + " человек" : "ранее " + vars.name);
  const description = cityPlaceDetail(place.payload, place.former, words, digits);
  assert.equal(description, "Столица · " + digits.format(1814800) + " человек · ранее Минск");
});
