// Run: node --test src/runtime/forces/harbours.test.js
// "Poland's fleets stood inland" (the owner, 2026-12-07) and "allow it on all water" (2026-12-08): a harbour is one
// where it opens on real water, a lake as much as the ocean, and never a gap in the drawing of a map.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildAtlas } from "./atlas.js";
import { berthFleets, navalBasesOf, raiseStandingNavies } from "./begin.js";
import { fleetCourse, harboursHeldBy, opensOnSea } from "./naval.js";
import { atOpenSea, harboursOf } from "./sealanes.js";
import { emptyForces, normalizeForces } from "./state.js";
import { armsOfEra, war, worldOf } from "./testKit.js";

const square = (id, west, south, east, north) => ({ id, name: id, geometry: { type: "Polygon", coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] } });
const harboursOfRegion = (atlas, id) => {
  const sea = harboursOf(atlas);
  return (sea.byRegion.get(atlas.indexOf.get(id)) ?? []).map((at) => ({ at, ...sea.nodes[at], open: opensOnSea(atlas, at) }));
};

test("a gap in the drawing of a map is no water: a harbour opens on water with room for a ship, and a mark of the designer's overrules either way", () => {
  // Two regions a couple of kilometres apart (a border drawn twice, not quite alike), the sea all round them.
  const regions = [square("west", 10, 40, 11, 41), square("east", 11.02, 40, 12, 41)];
  const atlas = buildAtlas(regions);
  const west = harboursOfRegion(atlas, "west");
  assert.ok(west.length >= 3);
  const onGap = west.filter((harbour) => harbour.lng > 10.99);
  const onSea = west.filter((harbour) => harbour.lng < 10.01);
  assert.equal(onGap.length, 0, "the gap is no harbour");
  assert.ok(onSea.length > 0 && onSea.every((harbour) => harbour.open), "the sea is");
  assert.ok(atlas.regions[atlas.indexOf.get("west")].coast.some((place) => place[0] > 10.99), "though the region's edge on it is free");
  assert.equal(atOpenSea(atlas, 11.01, 40.5), false, "nor may a fleet lie in the gap");
  assert.equal(atOpenSea(atlas, 9.5, 40.5), true);
  assert.equal(atOpenSea(atlas, 10.5, 40.5), false, "nor ashore");
  // The designer says the gap is a canal, and that the western shore is none.
  const marked = buildAtlas(regions, { seaMarks: [{ lng: 11.01, lat: 40.5, km: 30, water: true }, { lng: 10, lat: 40.5, km: 30, water: false }] });
  const again = harboursOfRegion(marked, "west");
  assert.ok(again.some((harbour) => harbour.lng > 10.99), "a harbour by the mark");
  assert.ok(!again.some((harbour) => harbour.lng < 10.01 && harbour.lat > 40.3 && harbour.lat < 40.7), "none where it says none");
  assert.equal(atOpenSea(marked, 11.01, 40.5), true);
});

// A lake between two countries, the ocean all round them both.
const lake = () => [
  "~~~~~~~~~~~~",
  "~AAAAABBBBB~",
  "~AA~~~~~~BB~",
  "~AA~~~~~~BB~",
  "~AAAAABBBBB~",
  "~~~~~~~~~~~~",
];
const legend = { A: "Aland", B: "Borduria" };

test("a lake is water: a navy is based on it, two countries' fleets fight on it, and no fleet leaves it", () => {
  const world = worldOf({ layout: lake(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  const held = harboursHeldBy(world.begin(), "Aland");
  const onLake = held.filter((harbour) => harbour.lng > world.place(2, 2)[0] && harbour.lng < world.place(2, 9)[0] && harbour.lat < world.place(1, 0)[1] && harbour.lat > world.place(4, 0)[1]);
  assert.ok(onLake.length > 0, "Aland has harbours on the lake");
  // No water joins the lake and the ocean.
  assert.equal(fleetCourse(world.atlas, world.place(2, 4), world.place(0, 4)), null);
  assert.ok(fleetCourse(world.atlas, world.place(2, 3), world.place(3, 8)), "and the lake is sailed from end to end");
  const mine = world.fleet("Aland", 2, 4);
  world.fleet("Borduria", 3, 7, { strength: 70 });
  world.forces.fleets.find((entry) => entry.id === mine.id).order = { kind: "attack", by: "player", state: "standing" };
  const result = world.run(12);
  assert.ok(result.seas.battles.length >= 1, "they fought on the lake");
  for (const fleet of result.forces.fleets) assert.equal(world.atlas.regionAt(fleet.lng, fleet.lat), -1, `${fleet.id} is on water`);
  // A fleet on the lake sent to the ocean goes nowhere: no water leads there.
  const quiet = worldOf({ layout: lake(), legend, step: 1 });
  const leaver = quiet.fleet("Aland", 3, 4, { kind: "escorts" });
  quiet.forces.fleets.find((entry) => entry.id === leaver.id).order = { kind: "sail", to: quiet.place(0, 4), by: "player", state: "standing" };
  const stayed = quiet.run(6).fleet(leaver.id);
  assert.equal(stayed.order?.state, "stopped");
  assert.match(stayed.order.reason, /no sea leads there/);
  assert.deepEqual([stayed.lng, stayed.lat], quiet.place(3, 4), "it lies where it lay, on the lake");
});

test("a navy is based on the water its country has its ports and the most of its coast on, never simply nearest its capital", () => {
  // Aland's capital lies by the lake, in the east of it; its long coast and its port are on the ocean in the west.
  const world = worldOf({ layout: lake(), legend, step: 1, cities: [] });
  const capital = { name: "Seat", lng: world.place(2, 2)[0] + 0.4, lat: world.place(2, 2)[1], population: 90000, capital: true };
  const port = { name: "Port", lng: world.place(2, 1)[0] - 0.45, lat: world.place(2, 1)[1], population: 900000, capital: false };
  const holderOf = (region) => world.map.owners.get(world.atlas.regions[region].id) ?? "";
  const bases = navalBasesOf(world.atlas, "Aland", { cities: [capital, port], holderOf, seat: capital });
  assert.ok(bases.length > 0);
  assert.ok(bases[0].lng < world.place(2, 1)[0], `based on the ocean, by its port (${bases[0].lng})`);
  const forces = raiseStandingNavies(emptyForces(), { atlas: world.atlas, cities: [capital, port], holderOf, weightOf: () => 8, unitTypes: armsOfEra(2).types });
  const fleets = forces.fleets.filter((fleet) => fleet.owner === "Aland");
  assert.ok(fleets.length >= 2);
  for (const fleet of fleets) {
    assert.ok(atOpenSea(world.atlas, fleet.lng, fleet.lat), "afloat");
    assert.ok(fleet.lng < world.place(2, 1)[0], "on the ocean");
  }
});

test("on the world's own map Poland's navy lies on the Baltic, and nobody's fleet begins ashore", () => {
  const read = (name) => JSON.parse(fs.readFileSync(new URL(`../../../server/seed/default/${name}`, import.meta.url), "utf8"));
  const owners = new Map();
  const regions = read("regions.geojson").features.map((feature) => {
    owners.set(feature.properties.id, feature.properties.owner);
    return { id: feature.properties.id, name: feature.properties.name, geometry: feature.geometry };
  });
  const cities = read("cities.geojson").features.map((feature) => ({ name: feature.properties.city ?? feature.properties.name, lng: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1], population: feature.properties.population ?? 0, capital: Boolean(feature.properties.capital) }));
  const atlas = buildAtlas(regions);
  const holderOf = (region) => owners.get(atlas.regions[region].id) ?? "";
  const forces = raiseStandingNavies(emptyForces(), { atlas, cities, holderOf, weightOf: () => 6, unitTypes: armsOfEra(3).types });
  const polish = forces.fleets.filter((fleet) => fleet.owner === "Poland");
  assert.ok(polish.length > 0);
  for (const fleet of polish) {
    assert.ok(fleet.lat > 54 && fleet.lng > 14 && fleet.lng < 20, `on the Baltic (${fleet.lng}, ${fleet.lat})`);
    assert.ok(atOpenSea(atlas, fleet.lng, fleet.lat));
  }
  assert.deepEqual(forces.fleets.filter((fleet) => !atOpenSea(atlas, fleet.lng, fleet.lat)).map((fleet) => fleet.owner), []);
  // None of its inland borders is a harbour.
  const sea = harboursOf(atlas);
  for (const [region, nodes] of sea.byRegion) {
    if (holderOf(region) !== "Poland") continue;
    for (const at of nodes) if (opensOnSea(atlas, at)) assert.ok(sea.nodes[at].lat > 53.5, `${atlas.regions[region].name} ${sea.nodes[at].lng}, ${sea.nodes[at].lat}`);
  }
  // An old save's fleet standing east of Warsaw is moved once to Poland's harbour nearest it; a landlocked country's is struck off.
  const old = normalizeForces({
    ...forces,
    berthed: 0,
    next: 9100,
    fleets: [...forces.fleets, { id: "f9001", owner: "Poland", kind: "escorts", lng: 22.5, lat: 52.2, strength: 100, port: [22.5, 52.2], state: "in-port" }, { id: "f9002", owner: "Mongolia", kind: "escorts", lng: 105, lat: 47, strength: 100, state: "in-port" }],
  });
  assert.equal(old.berthed, 0);
  const [fixed, told] = berthFleets(old, { atlas, holderOf });
  assert.deepEqual(told.moved.map((entry) => entry.owner), ["Poland"]);
  assert.deepEqual(told.lost.map((entry) => entry.owner), ["Mongolia"]);
  const moved = fixed.fleets.find((fleet) => fleet.id === "f9001");
  assert.ok(moved.lat > 54 && atOpenSea(atlas, moved.lng, moved.lat) && atOpenSea(atlas, moved.port[0], moved.port[1]));
  assert.equal(fixed.fleets.some((fleet) => fleet.id === "f9002"), false);
  assert.equal(fixed.berthed, 1);
  assert.deepEqual(berthFleets(fixed, { atlas, holderOf })[1], { moved: [], lost: [] }, "once");
});
