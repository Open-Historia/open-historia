/*! Open Historia — the provinces a player can select. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chartLayout, chartWidth, chartHeight, conferenceMap, mapView } from "./conferenceMap.js";
import { regionChoices, regionField } from "./peaceRegions.js";
import { changeProvince, conferenceTerms, invertClaims, previewClaims } from "./conferenceTerms.js";
import { cessionMap } from "../AI/cessionMap.js";

const box = x => [[x, 0], [x, 1], [x + 1, 1], [x + 1, 0], [x, 0]];
const feature = (id, rings) => ({ properties: { id }, geometry: { type: "Polygon", coordinates: rings } });

test("one continuous chart across the date line, including holes and a remote island", () => {
  const shape = { properties: { GID_1: "west" }, geometry: { type: "MultiPolygon",
    coordinates: [[box(-180)], [box(-179)]] } };
  const features = [shape, feature("east", [box(179), [[179.2, .2], [179.7, .3], [179.6, .6]]]),
    feature("neutral", [box(2)]), feature("bad", [[[0, 0], null, [1, 3]]])];
  const rows = conferenceMap({ features }, new Set(["east", "west", "bad"]));
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.size > 20000 && r.path.split("Z").length === 3));
  assert.ok(rows.find(r => r.id === "east").focus[0] < rows.find(r => r.id === "west").focus[0]);
  assert.deepEqual(conferenceMap({}, new Set()), []);
  assert.deepEqual(conferenceMap({ features: [feature("x", [[[1, 2], [1, 2], [1, 2]]])] }, new Set(["x"])), []);
});

test("zoom limits and pan cannot lose the map", () => {
  const start = mapView(-3, [-200, 9999]);
  assert.equal(start.box, "0 0 " + chartWidth + " " + chartHeight);
  const close = mapView(100, [chartWidth * 10, -400]);
  assert.equal(close.scale, 12);
  assert.equal(close.left + close.width, chartWidth);
  assert.equal(close.top, 0);
  assert.equal(mapView(1, close.focus).box, start.box);
});

test("the 2016 table uses actual scenario polygons for the defeated country alone", () => {
  const seed = JSON.parse(readFileSync(new URL("../../../server/seed/default/regions.geojson", import.meta.url), "utf8"));
  const countries = new Map();
  for (const { properties: { owner, id } } of seed.features) {
    if (!countries.has(owner)) countries.set(owner, new Set());
    countries.get(owner).add(id);
  }
  assert.ok(countries.size > 190);
  for (const [country, ids] of countries) {
    const rows = conferenceMap(seed, ids);
    const shapes = chartLayout(rows);
    if (["Spain", "Portugal", "France", "United States"].includes(country)) {
      assert.ok(shapes.every(s => s.transform), "remote islands must not shrink the mainland in " + country);
      assert.ok(shapes.filter(s => s.frame).length >= (country === "Spain" ? 1 : 2), country);
    }
    const frames = shapes.filter(s => s.frame).map(s => s.frame);
    for (const f of frames) {
      assert.ok(f.width >= 30 && f.height >= 30 && f.x + f.width <= chartWidth && f.y + f.height <= chartHeight);
      assert.ok(frames.every(g => g === f || g.x + g.width < f.x || f.x + f.width < g.x ||
        g.y + g.height < f.y || f.y + f.height < g.y));
    }
    if (country === "Germany") assert.equal(shapes, rows);
    assert.ok(ids.size);
    assert.deepEqual(new Set(shapes.map(s => s.id)), ids, country);
    assert.ok(shapes.every(s => s.path.length > 10 && !/NaN|Infinity/.test(s.path)));
    assert.ok(shapes.every(s => s.focus[0] > 0 && s.focus[0] < chartWidth && s.focus[1] > 0 && s.focus[1] < chartHeight));
  }
});

test("map and text resolve duplicate names to the same legal claims in either direction", () => {
  const rows = ["a", "b", "c"].map((id, i) => ({ id, name: i === 2 ? "Río" : "Victoria", country: "South" }));
  const regions = { a: "North", b: "Central", c: "North" };
  const review = { count: 3, ranked: ["North", "Central"], occupiers: new Map(Object.entries(regions)),
    delegates: new Map([["North", "North"], ["Central", "Central"]]), annexable: false };
  const choices = regionChoices(cessionMap({ regionSovereigntyOverrides: { a: "South", b: "South", c: "South" } },
    rows, ["South"])("South"), {}, s => s === "Río" ? "Рио" : s, "ru");
  const field = value => regionField(choices, value);
  const article = sel => conferenceTerms(review, choices, { cessions: sel.refs.map(region => ({ region, to: "North" })) });
  const a = changeProvince(field(""), choices.known("a"));
  assert.deepEqual(a.picked, ["a"]);
  assert.deepEqual(changeProvince(field("Ри"), choices.known("b")), { query: "Ри", picked: ["b"] });
  assert.deepEqual(changeProvince(field("Рио"), choices.known("b")), { query: "", picked: ["Río", "b"] });
  const both = field(invertClaims(field(a), choices));
  const terms = article(both);
  const preview = previewClaims(review, choices, terms);
  assert.equal(preview.error, "");
  assert.equal(preview.claims.get("c"), "North");
  assert.equal(preview.claims.get("b"), "Central");
  assert.ok(!preview.claims.has("a"));
  assert.deepEqual(invertClaims(both, choices), a);
  const all = field(invertClaims(field(""), choices));
  assert.equal(previewClaims(review, choices, article(all)).error, "no-territory");
  assert.equal(previewClaims(review, choices, { annexed: { by: "North" } }).error, "settlement-unavailable");
});
