/*! Open Historia — operational areas on the campaign map. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import seas from "../../data/seaAreas.json" with { type: "json" };
import { buildAtlas } from "../../runtime/forces/atlas.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { decodeCoast, operationalMap, seaAt } from "./theaterAreas.js";
import { coverage } from "./theaterData.js";

const path = new URL("../../../server/seed/default/regions.geojson", import.meta.url);
const regions = JSON.parse(readFileSync(path)).features.map(r => ({ ...r.properties, geometry: r.geometry }));
const owner = new Map(regions.map(r => [r.id, r.owner]));
const atlas = buildAtlas(regions);
const world = { atlas, landOf: id => owner.get(id) };
const chart = operationalMap(world);
const player = "Ukraine", enemy = "Russia";
const date = "2016-03-01";
const estimate = (domain, forces = {}, battles = [], enemies = [enemy]) =>
  coverage({ domain, chart, player, enemies, forces, battles, gameDate: date, measure: atlas.measure,
    types: [{ id: "interceptor", base: "air", role: "fighter", range: 450, sees: { aircraft: 70 },
      weapons: [{ hits: "aircraft", power: 3 }] }] });
const sea = [33, 43];
const fleet = { id: "s1", kind: "escort", owner: player, state: "at-sea", lng: 33, lat: 43, strength: 88 };
const black = report => report.zones.find(zone => zone.name === "Black Sea");

test("the named basins cover the campaign shore and every coast is a closed ring", () => {
  assert.equal(new Set(seas.map(s => seaAt(s.at)?.key)).size, seas.length);
  for (const zone of seas) {
    const found = seaAt(zone.at);
    assert.equal(found.name, zone.name);
    assert.ok(found.size > 0);
    for (const polygon of found.polygons) for (const ring of polygon) {
      assert.ok(ring.length >= 4);
      assert.deepEqual(ring[0], ring.at(-1));
    }
  }
  assert.equal(seaAt([393,43]).name, "Black Sea");
  assert.equal(seaAt([30.52,50.45]), null);
  assert.throws(() => decodeCoast("_"));
  assert.throws(() => decodeCoast("!"));
  assert.deepEqual(chart.facing(player, "sea").map(s => s.name).sort(), ["Black Sea", "Sea of Azov"]);
  assert.deepEqual(chart.facing("Switzerland", "sea"), []);
});

test("airspace uses sovereign territory, respects regional grouping and national overrides", () => {
  const regionsOf = (map, country) => map.facing(country, "air");
  assert.ok(regionsOf(chart, "United States").length >= 50);
  assert.ok(regionsOf(chart, enemy).length > 65);
  assert.equal(regionsOf(chart, player).length, 1);
  const united = operationalMap(world, true);
  assert.equal(regionsOf(united, enemy).length, 1);
  const air = chart.locate([30.52,50.45], "air");
  assert.equal(air.country, player);
  assert.equal(air, chart.locate([24.03,49.84], "air"));
  assert.ok(air.regions.length > 10);
  assert.equal(operationalMap(world), chart);
  const region = atlas.regions[atlas.regionAt(30.52,50.45)];
  const changed = operationalMap({ ...world, sovereignOf: id => id === region.id ? "Republic" : "" });
  assert.equal(changed.locate([30.52,50.45], "air").country, "Republic");
  assert.equal(chart.locate([30.52,50.45], "air").country, player);
});

test("whole basins show missing patrols and known opposition without revealing hidden fleets", () => {
  assert.equal(black(estimate("sea", {}, [], [])).band, "quiet");
  assert.equal(black(estimate("sea")).band, "uncovered");
  const sub = { ...fleet, id: "s2", owner: enemy, hidden: true, lng: 37 };
  const safe = estimate("sea", { fleets: [fleet] });
  assert.deepEqual(estimate("sea", { fleets: [sub, fleet] }), safe);
  const seen = estimate("sea", { fleets: [sub, fleet], sightings: { [player]: ["s2"] } });
  assert.equal(black(seen).opposition, 1);
  assert.deepEqual(black(seen).ids, ["s1"]);
  assert.equal(seen.zones.filter(zone => zone.fighting).length, 0);
  assert.equal(seen.sectors.filter(s => s.key === "sea-Black Sea").length, 1);
  assert.ok(black(seen).shape[1][0] - black(seen).shape[0][0] > 10);
  const patrol = Array.from({ length: 10 }, (_, n) => ({ ...fleet, id: "s" + n }));
  assert.equal(black(estimate("sea", { fleets: patrol })).band, "strong");
  assert.equal(black(estimate("sea", { fleets: [{ ...fleet, state: "port" }] })).band, "uncovered");
});

test("only engagements reported in the last day of the current conflict highlight their zone", () => {
  const battle = { lng: 33, lat: 43, sides: [[player], [enemy]], date: "2016-02-29" };
  const reported = estimate("sea", {}, [battle, battle]);
  assert.equal(reported.zones.filter(zone => zone.fighting).length, 1);
  assert.equal(black(reported).fighting, true);
  assert.equal(estimate("sea", {}, [{ ...battle, date: "2016-02-28" }]).zones.filter(zone => zone.fighting).length, 0);
  assert.equal(estimate("sea", {}, [{ ...battle, sides: [["France"], [enemy]] }]).zones.filter(zone => zone.fighting).length, 0);
  assert.equal(estimate("sea", {}, [battle], []).zones.filter(zone => zone.fighting).length, 0);
  const flight = { o: player, v: enemy, t: [30.5,50.4], f: [31,50], k: "patrol", d: 1, date };
  const trial = data => estimate("air", normalizeForces({ v: 1, formations: [], paths: [{ ...flight, ...data }] })).zones.filter(zone => zone.fighting).length;
  assert.equal(trial({}), 1);
  assert.equal(trial({ v: "France" }), 0);
  assert.equal(trial({ date: "2016-02-22" }), 0);
  assert.equal(trial({ o: "France" }), 0);
});

test("air patrols require actual reach and never read the opponent's standing order", () => {
  const wing = { id: "w1", owner: player, base: [30.4,50.6], strength: 99, ready: 95,
    kind: "fighter", unitType: "interceptor", mission: { kind: "patrol", state: "standing", to: [30.5,50.4] } };
  const foreign = { ...wing, id: "w2", owner: enemy, base: [35.4,51.9] };
  const air = wings => estimate("air", { wings }).zones.find(z => z.country === player);
  assert.deepEqual(air([wing,foreign]), air([wing,{ ...foreign, mission: null, ready: 0 }]));
  assert.equal(air([wing]).own, true);
  assert.equal(air([{ ...wing, base: [-80,12] }]).own, false);
  assert.equal(air([{ ...wing, ready: 0 }]).own, false);
  assert.equal(air([{ ...wing, mission: null }]).own, false);
});

test("authored seas on custom maps have no Earth overlays or index appended to their names", () => {
  const block = x => ({ type: "Polygon", coordinates: [[[x,0],[x+2,0],[x+2,2],[x,2],[x,0]]] });
  const regions = [{ id: "coast", name: "Port", geometry: block(0), typeId: "land" },
    { id: "water", name: "Inlet", geometry: block(2), typeId: "water" }];
  const options = { water: new Set(["water"]) };
  const atlas = buildAtlas(regions, options);
  atlas.madeFrom = { regions, options };
  const custom = operationalMap({ atlas, landOf: () => player });
  assert.equal(custom.locate([3,1], "sea").name, "Inlet");
  assert.equal(custom.locate([3,1], "sea").side, "");
  assert.equal(custom.locate(sea, "sea"), null);
});

test("the region under the pointer stays distinct inside a national overlay, including its outlying islands", () => {
  const box = (x, y) => [[[x,y],[x+2,y],[x+2,y+2],[x,y+2],[x,y]]];
  const atlas = buildAtlas([
    { id: "north", name: "Northern Plains", geometry: { type: "MultiPolygon", coordinates: [box(0, 2), box(4, 3)] } },
    { id: "south", name: "South", geometry: { type: "Polygon", coordinates: box(0, 0) } },
  ]);
  const chart = operationalMap({ atlas, landOf: () => "Island" });
  const first = chart.regionAt(1, 3), second = chart.regionAt(1, 1);
  assert.equal(first.area, second.area);
  assert.equal(first.name, "Northern Plains");
  assert.equal(chart.regionAt(5, 4).id, first.id);
  assert.equal(second.id, "south");
  assert.equal(chart.regionAt(3, 3), null);
  const corners = first.outlines().flat();
  assert.equal(Math.max(...corners.map(([x]) => x)), 6);
  assert.equal(Math.min(...corners.map(([, y]) => y)), 2);
});
