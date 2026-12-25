// Run: node --test src/runtime/forces/waters.test.js
// "the Black Sea and the Persian Gulf are sealed off from the ocean", "sea lanes cross land", and "waterOf gives
// different answers depending on the order harbours are asked about" (the review of the sea and air redesign,
// 2026-12-08). Which water joins which is read once for a map from the water itself (waters.js), and every lane, way
// and water agrees with it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildAtlas } from "./atlas.js";
import { kmBetween, pointBetween } from "./globe.js";
import { fleetCourse } from "./naval.js";
import { harboursOf, openWater, seaWay, waterOf } from "./sealanes.js";
import { squareMap } from "./testMap.js";

const square = (west, south, east, north) => [[[west, south], [east, south], [east, north], [west, north], [west, south]]];
// The kilometres of a course that lie on land, looked at every `step` km.
const landOn = (atlas, course, step = 0.2) => {
  let land = 0;
  for (let leg = 0; leg + 1 < course.length; leg += 1) {
    const [a, b] = [course[leg], course[leg + 1]];
    const km = kmBetween(a[0], a[1], b[0], b[1], atlas.measure);
    const looks = Math.max(2, Math.ceil(km / step));
    for (let look = 1; look < looks; look += 1) {
      const place = pointBetween(a[0], a[1], b[0], b[1], look / looks, atlas.measure);
      if (atlas.regionAt(place[0], place[1]) >= 0) land += km / looks;
    }
  }
  return land;
};

let world = null;
const modernDay = () => {
  if (world) return world;
  const read = (name) => JSON.parse(fs.readFileSync(new URL(`../../../server/seed/default/${name}`, import.meta.url), "utf8"));
  const regions = read("regions.geojson").features.map((feature) => ({ id: feature.properties.id, name: feature.properties.name, geometry: feature.geometry }));
  world = buildAtlas(regions);
  return world;
};

test("on the world's own map the Persian Gulf opens on the ocean by Hormuz and the Black Sea by the Bosporus and the Dardanelles; the Caspian is closed", () => {
  const atlas = modernDay();
  const sail = (from, to) => fleetCourse(atlas, from, to);
  const gulf = [51.5, 27.0];
  const arabian = [62, 20];
  const blackSea = [33, 43];
  const marmara = [28, 40.75];
  const aegean = [25, 39];
  const caspian = [51, 42];
  const out = sail(gulf, arabian);
  assert.ok(out, "out of the Gulf to the Arabian Sea");
  assert.ok(out.some(([lng, lat]) => lng > 55.5 && lng < 57.5 && lat > 25.5 && lat < 27), "by Hormuz");
  const dubaiMuscat = sail([55.2, 25.35], [58.7, 23.75]);
  assert.ok(dubaiMuscat && kmBetween(...dubaiMuscat[0], ...dubaiMuscat[1], atlas.measure) > 0, "Dubai to Muscat, round Musandam");
  const west = sail(blackSea, aegean);
  assert.ok(west, "the Black Sea to the Aegean");
  assert.ok(west.some(([lng, lat]) => lng > 28.9 && lng < 29.2 && lat > 41 && lat < 41.25), "by the Bosporus");
  assert.ok(west.some(([lng, lat]) => lng > 26.2 && lng < 26.8 && lat > 40 && lat < 40.45), "by the Dardanelles");
  assert.ok(sail(marmara, aegean), "the Dardanelles lie inside one region, Çanakkale: its two shores are joined");
  assert.equal(sail(caspian, blackSea), null, "the Caspian is closed");
  assert.equal(sail(caspian, gulf), null);
  // The way across the Black Sea goes straight across it, not round by Kerch.
  const across = sail([33.3, 44.6], [41.5, 41.7]);
  const km = (course) => course.reduce((sum, place, at) => (at === 0 ? 0 : sum + kmBetween(...course[at - 1], ...place, atlas.measure)), 0);
  assert.ok(km(across) < 800, `Sevastopol to Batumi: ${Math.round(km(across))} km`);
  // No leg of these crosses land, but where it follows a strait's shore a few tens of metres off it.
  for (const course of [out, dubaiMuscat, west, across]) assert.ok(landOn(atlas, course) < 1, `${Math.round(landOn(atlas, course) * 1000)} m of land`);
  // One water for the Gulf, the Black Sea and the ocean; another for the Caspian.
  const sea = harboursOf(atlas);
  const waterNear = (lng, lat) => {
    let best = null;
    let least = Infinity;
    for (const node of sea.nodes) {
      if (node.region < 0) continue;
      const far = kmBetween(node.off[0], node.off[1], lng, lat, atlas.measure);
      if (far < least) {
        least = far;
        best = node;
      }
    }
    return waterOf(atlas, best.at);
  };
  const ocean = waterNear(-40, 35);
  assert.equal(waterNear(49.5, 29.2), ocean, "Kuwait's coast");
  assert.equal(waterNear(41.6, 41.6), ocean, "Batumi's");
  assert.equal(waterNear(39.3, 47.1), ocean, "the Sea of Azov's");
  assert.notEqual(waterNear(52, 37), ocean, "the Caspian's");
});

test("a lake behind a strip of land stays a lake: no lane, corner or narrows leads out of it, and its water is its own", () => {
  // The ocean in the west; Aland a strip one square wide; a closed lake; Borduria east.
  const layout = ["~~~~~~~~~", "~CCCCCC~~", "~A~~~BB~~", "~A~~~BB~~", "~A~~~BB~~", "~DDDDDD~~", "~~~~~~~~~"];
  for (const step of [0.1, 0.2, 0.3]) {
    const map = squareMap({ layout, legend: { A: "Aland", B: "Borduria", C: "Cland", D: "Dland" }, step });
    const atlas = buildAtlas(map.regions);
    assert.equal(fleetCourse(atlas, map.centreOf(3, 3), map.centreOf(3, 0)), null, `the lake to the ocean, squares of ${step} degrees`);
    assert.equal(fleetCourse(atlas, map.centreOf(3, 3), map.centreOf(6, 8)), null);
    const sea = harboursOf(atlas);
    const lake = sea.nodes.filter((node) => node.region >= 0 && atlas.regionAt(node.off[0], node.off[1]) < 0 && node.off[0] > map.centreOf(3, 1)[0] + step / 2 && node.off[0] < map.centreOf(3, 5)[0] - step / 2 && node.off[1] < map.centreOf(1, 0)[1] - step / 2 && node.off[1] > map.centreOf(5, 0)[1] + step / 2);
    const ocean = sea.nodes.filter((node) => node.region >= 0 && node.off[0] < map.centreOf(3, 1)[0] - step / 2);
    assert.ok(lake.length > 0 && ocean.length > 0);
    for (const one of lake) for (const other of ocean) assert.notEqual(waterOf(atlas, one.at), waterOf(atlas, other.at));
    // Every voyage between harbours on one water crosses no land.
    for (const one of lake) {
      for (const other of lake) {
        if (one.region === other.region) continue;
        const way = seaWay(atlas, one.region, other.region);
        assert.ok(way, "the lake is sailed");
        assert.ok(landOn(atlas, way.points.slice(1, -1)) < 0.2, "over water");
      }
    }
  }
  // Two waters that touch only at a corner are not one.
  const corner = squareMap({ layout: ["AAAA", "AA~B", "A~BB", "BBBB"], legend: { A: "Aland", B: "Borduria" }, step: 0.5 });
  const atlas = buildAtlas(corner.regions);
  assert.equal(fleetCourse(atlas, corner.centreOf(1, 2), corner.centreOf(2, 1)), null);
});

test("a strait drawn inside one region joins its two shores, however narrow; a gap between two regions' borders is no water", () => {
  // Two seas, north and south, divided by a land of three regions; the middle one is cut through by a channel 1 km
  // across (a region of two shapes, as Çanakkale is of the Dardanelles).
  const gap = 0.009;
  const regions = [
    { id: "west", name: "West", geometry: { type: "Polygon", coordinates: square(20, 49, 21, 50) } },
    { id: "middle", name: "Middle", geometry: { type: "MultiPolygon", coordinates: [square(21, 49, 21.5 - gap / 2, 50), square(21.5 + gap / 2, 49, 22, 50)] } },
    { id: "east", name: "East", geometry: { type: "Polygon", coordinates: square(22, 49, 23, 50) } },
  ];
  const atlas = buildAtlas(regions);
  const through = fleetCourse(atlas, [21.5, 50.3], [21.5, 48.7]);
  assert.ok(through, "through the channel");
  assert.ok(through.every(([lng]) => lng > 21.4 && lng < 21.6), "straight through it, not round the land");
  // The same land, the channel being a gap between two regions drawn a hair apart: no water.
  const drawn = [
    { id: "west", name: "West", geometry: { type: "Polygon", coordinates: square(20, 49, 21.5 - gap / 2, 50) } },
    { id: "east", name: "East", geometry: { type: "Polygon", coordinates: square(21.5 + gap / 2, 49, 23, 50) } },
  ];
  const apart = buildAtlas(drawn);
  const round = fleetCourse(apart, [21.5, 50.3], [21.5, 48.7]);
  assert.ok(!round || round.some(([lng]) => lng < 20 || lng > 23), "round the land, never through the gap");
});

test("a harbour's water is the same whoever asks and in whatever order, and every lane joins harbours of one water", () => {
  const layout = ["~~~~~~~~~~~~", "~AAAA~~BBBB~", "~A~~A~~B~~B~", "~A~~A~~B~~B~", "~AAAA~~BBBB~", "~~~~~~~~~~~~", "~~CC~~~~DD~~", "~~CC~~~~DD~~", "~~~~~~~~~~~~"];
  const make = () => buildAtlas(squareMap({ layout, legend: { A: "Aland", B: "Borduria", C: "Cland", D: "Dland" }, step: 0.5 }).regions);
  const one = make();
  const other = make();
  const harbours = harboursOf(one).nodes.filter((node) => node.region >= 0).map((node) => node.at);
  const up = new Map(harbours.map((at) => [at, waterOf(one, at)]));
  // (The other atlas asked first for some voyages, then in the other order.)
  seaWay(other, harbours.length > 0 ? harboursOf(other).nodes[harbours[harbours.length - 1]].region : 0, harboursOf(other).nodes[harbours[0]].region);
  const down = new Map([...harbours].reverse().map((at) => [at, waterOf(other, at)]));
  for (const at of harbours) assert.equal(down.get(at), up.get(at), `harbour ${at}`);
  for (const at of harbours) assert.equal(waterOf(one, at), up.get(at), "and asked again");
  // Three waters: the two lakes and the sea.
  assert.equal(new Set(up.values()).size, 3);
  // Every lane any voyage laid joins two places on one water, over open water.
  const sea = harboursOf(other);
  for (const from of harbours) for (const to of harbours) if (sea.nodes[from].region !== sea.nodes[to].region) seaWay(other, sea.nodes[from].region, sea.nodes[to].region);
  assert.ok(sea.lanes.size > 0);
  for (const [from, lanes] of sea.lanes) {
    for (const lane of lanes) {
      if (sea.nodes[from].region >= 0 && sea.nodes[lane.to].region >= 0) assert.equal(waterOf(other, from), waterOf(other, lane.to));
      const off = (node) => node.off ?? [node.lng, node.lat];
      assert.ok(openWater(other, off(sea.nodes[from]), off(sea.nodes[lane.to])));
    }
  }
  // On the world's own map, asked from the last harbour to the first on an atlas nobody has asked before: the Black
  // Sea is one water, the ocean's.
  const read = (name) => JSON.parse(fs.readFileSync(new URL(`../../../server/seed/default/${name}`, import.meta.url), "utf8"));
  const fresh = buildAtlas(read("regions.geojson").features.map((feature) => ({ id: feature.properties.id, name: feature.properties.name, geometry: feature.geometry })));
  const nodes = harboursOf(fresh).nodes.filter((node) => node.region >= 0);
  const backwards = new Map([...nodes].reverse().map((node) => [node.at, waterOf(fresh, node.at)]));
  const blackSea = nodes.filter((node) => node.lng > 27.5 && node.lng < 41.8 && node.lat > 40.9 && node.lat < 46.7 && !(node.lng < 30 && node.lat < 41.3));
  assert.ok(blackSea.length > 40);
  assert.deepEqual([...new Set(blackSea.map((node) => backwards.get(node.at)))], [backwards.get(nodes.find((node) => node.lng < -60 && node.lng > -70 && node.lat > 40 && node.lat < 45).at)]);
});
