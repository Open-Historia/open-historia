/*! Open Historia — region lookup on the live map. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { loadRegionLabels } from "../../runtime/regionLabels.js";
import { searchLocalPlaces } from "../../runtime/placeSearch.js";
import { matchesPlace } from "./industryPlaces.js";
import { regionPlaces } from "./regionPlaces.js";

const rows = [
  { id: "ESP.8_1", name: "Comunidad de Madrid", country: "Spain", bounds: [[-5, 39], [-2, 42]] },
  { id: "BLR.5_1", name: "Minsk", country: "Belarus", lng: 27, lat: 54 },
  { id: "BLR.7_1", name: "Minsk", country: "Belarus", lng: 28, lat: 54 },
  { id: "Missing", name: "Unknown", lng: null, lat: null },
  { id: "Island", name: "Island", lng: 0, lat: 0 },
];
const build = (language, overrides) => regionPlaces(rows, {
  language, translate: name => ({ Portugal: "Португалия" }[name]), kind: "Region", ...overrides,
});

test("region results use the shown country, original coordinates and unmodified map ID", async () => {
  await loadRegionLabels("ru");
  const places = build("ru", { owners: { "ESP.8_1": "PT" }, polities: { PT: { name: "Portugal" } } });
  assert.equal(places.length, 3);
  assert.equal(searchLocalPlaces(places, "Минск")[0].payload.GID_1, "BLR.7_1");
  assert.equal(searchLocalPlaces(places, "Минская")[0].payload.GID_1, "BLR.5_1");
  const [madrid] = searchLocalPlaces(places, "Мадрид");
  assert.equal(madrid.detail, "Region · Португалия");
  assert.equal(madrid.payload.NAME_1, rows[0].name);
  assert.equal(madrid.payload.GID_0, "PT");
  assert.deepEqual(madrid.payload.lngLat, { lng: -3.5, lat: 40.5 });
  assert.deepEqual(madrid.bounds, rows[0].bounds);
  assert.equal(madrid.payload.source, "region");
});

test("the world search and the factory search both accept renamed, local, English and original spellings", async () => {
  await loadRegionLabels("ru");
  const places = build("ru", { renames: { "ESP.8_1": "New Harbour" } });
  for (const q of ["New Harb", "МАДРИД", "Community of Mad", "Comúnidad de Madrid"]) {
    const [place] = searchLocalPlaces(places, q);
    assert.equal(place.name, "New Harbour");
    assert.ok(matchesPlace(place, q));
  }
  assert.equal(searchLocalPlaces(build("en"), "Мадрид").length, 0);
});

test("search respects an author's non-interactive regions", () => {
  const regions = regionPlaces([{ ...rows[0], typeId: "sealed" }, rows[1]], {
    regionTypes: [{ id: "sealed", interactable: false }], kind: "Region", language: "en", translate: v => v,
  });
  assert.deepEqual(regions.map(r => r.payload.GID_1), ["BLR.5_1"]);
});

test("a region can identify the local country without changing an author's country name", () => {
  const local = { language: "he", translate: () => null, kind: "אזור" };
  assert.equal(regionPlaces([rows[1]], local)[0].detail, "אזור · בלארוס");
  const custom = { ...local, polities: { Belarus: { name: "Northern Coast" } } };
  assert.equal(regionPlaces([rows[1]], custom)[0].detail, "אזור · Northern Coast");
  assert.equal(regionPlaces([rows[1]], { ...local, fictionalWorld: true })[0].detail, "אזור · Belarus");
});
