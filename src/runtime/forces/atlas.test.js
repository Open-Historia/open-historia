// Run: node --test src/runtime/forces/atlas.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { STRAIT_KM, acrossLink, buildAtlas, findRoute, inRegion, neighboursOf, regionsAround, staysInside } from "./atlas.js";
import { arcTan2, bearingOf, cosine, kmBetween, placeAlong, pointBetween, seededDraw, sine, wayKm } from "./globe.js";
import { squareMap } from "./testMap.js";

const legend = { A: "Aland", B: "Borduria", N: "Neutralia" };
const atlasOf = (layout, options = {}) => {
  const map = squareMap({ layout, legend, ...options });
  const atlas = buildAtlas(map.regions, options.atlas);
  const at = (row, col) => atlas.indexOf.get(map.idAt(row, col));
  return { map, atlas, at };
};
const names = (atlas, region) => neighboursOf(atlas, region).map((entry) => atlas.regions[entry.region].id).sort();

test("the globe's arithmetic agrees with the machine's own to the last digits", () => {
  for (const angle of [0, 0.1, 0.7, 1.5, 3, -2.2, 6.1, 12.5]) {
    assert.ok(Math.abs(sine(angle) - Math.sin(angle)) < 1e-12, `sine ${angle}`);
    assert.ok(Math.abs(cosine(angle) - Math.cos(angle)) < 1e-12, `cosine ${angle}`);
  }
  for (const [y, x] of [[1, 1], [0.3, -2], [-5, 0.1], [-1, -1], [0, 4]]) assert.ok(Math.abs(arcTan2(y, x) - Math.atan2(y, x)) < 1e-12, `arcTan2 ${y} ${x}`);
});

test("distances, the place part of the way, and the way one place lies from another", () => {
  const berlinMoscow = kmBetween(13.405, 52.52, 37.62, 55.75);
  assert.ok(Math.abs(berlinMoscow - 1609) < 5, `${berlinMoscow}`);
  const [lng, lat] = pointBetween(0, 0, 10, 0, 0.5);
  assert.ok(Math.abs(lng - 5) < 1e-9 && Math.abs(lat) < 1e-9);
  assert.ok(Math.abs(bearingOf(0, 0, 0, 1)) < 1e-6);
  assert.ok(Math.abs(bearingOf(0, 0, 1, 0) - 90) < 1e-6);
  const way = [[0, 0], [1, 0], [1, 1]];
  const total = wayKm(way);
  const most = placeAlong(way, total * 0.75);
  assert.equal(most.leg, 1);
  assert.ok(Math.abs(most.lng - 1) < 1e-6 && most.lat > 0.4 && most.lat < 0.6);
  assert.ok(Math.abs(most.left - total / 4) < 1e-6);
  assert.equal(placeAlong(way, total / 4).leg, 0);
  assert.equal(placeAlong(way, total * 2).left, 0);
  // A flat sheet is measured straight across at its own scale.
  assert.ok(Math.abs(kmBetween(0, 0, 3, 0, { flat: true, scale: 10, factor: 1, metric: null }) - 30) < 1e-9);
});

test("a run's numbers come from its seed alone", () => {
  const one = seededDraw("campaign|4|1941-06-22");
  const other = seededDraw("campaign|4|1941-06-22");
  const first = [one.next(), one.next(), one.next()];
  assert.deepEqual(first, [other.next(), other.next(), other.next()]);
  assert.ok(first.every((value) => value >= 0 && value < 1));
  assert.notDeepEqual(first, [seededDraw("campaign|5|1941-06-22").next(), 0, 0]);
});

test("regions that share a border are linked, and those that meet only at a corner are not", () => {
  const { atlas, at, map } = atlasOf(["AB", "BA"]);
  assert.equal(atlas.regions.length, 4);
  assert.deepEqual(names(atlas, at(0, 0)), [map.idAt(0, 1), map.idAt(1, 0)]);
  assert.equal(atlas.linkOf(at(0, 0), at(1, 1)), null);
  const link = atlas.linkOf(at(0, 0), at(0, 1));
  assert.equal(link.kind, "land");
  // The crossing lies on the border, and the border is one side of a square long.
  assert.ok(Math.abs(link.at[0] - 20.5) < 1e-9);
  assert.ok(link.at[1] <= 52 && link.at[1] >= 51.5);
  assert.ok(Math.abs(link.km - kmBetween(20.5, 52, 20.5, 51.5)) < 0.01);
  assert.equal(acrossLink(link, at(0, 0)), at(0, 1));
});

test("which region a place lies in, how big a region is, and where its coast is", () => {
  const { atlas, at, map } = atlasOf(["AB~", "~~~"]);
  assert.equal(atlas.regionAt(...map.centreOf(0, 0)), at(0, 0));
  assert.equal(atlas.regionAt(...map.centreOf(0, 1)), at(0, 1));
  assert.equal(atlas.regionAt(...map.centreOf(0, 2)), -1);
  assert.equal(atlas.regionAt(...map.centreOf(1, 0)), -1);
  const region = atlas.regions[at(0, 0)];
  const side = kmBetween(20, 51.75, 20.5, 51.75);
  const tall = kmBetween(20, 52, 20, 51.5);
  assert.ok(Math.abs(region.areaKm2 - side * tall) / (side * tall) < 0.01, `${region.areaKm2} against ${side * tall}`);
  assert.ok(inRegion(atlas, at(0, 0), region.at[0], region.at[1]));
  // Three of its four sides are free: coast.
  assert.ok(region.coastKm > 2 * side && region.coastKm < 2 * side + tall + 1);
  assert.ok(region.coast.length > 0);
  assert.deepEqual(atlas.regionsNear(20.25, 51.75, 5), [at(0, 0)]);
  assert.deepEqual(atlas.regionsNear(20.45, 51.75, 30), [at(0, 0), at(0, 1)]);
});

test("a region of a water type is sea", () => {
  const map = squareMap({ layout: ["AB"], legend });
  map.regions[1].typeId = "lake";
  const atlas = buildAtlas(map.regions, { water: new Set(["lake"]) });
  assert.equal(atlas.regions.length, 1);
  assert.equal(atlas.regionAt(...map.centreOf(0, 1)), -1);
});

test("a map drawn by hand, whose borders only lie close, is linked by closeness", () => {
  // Every square is drawn a little small: about 350 m of nothing between neighbours.
  const { atlas, at } = atlasOf(["AB", "AB"], { gap: 0.005 });
  const link = atlas.linkOf(at(0, 0), at(0, 1));
  assert.equal(link?.kind, "land");
  assert.ok(link.km > 40, `${link.km}`);
  assert.equal(atlas.linkOf(at(0, 0), at(1, 1)), null);
  assert.equal(atlas.linkOf(at(0, 0), at(1, 0))?.kind, "land");
});

test("narrow water is a strait, wide water is no link at all", () => {
  // Two squares 0.08 of a degree of longitude apart at 52 north: about five and a half kilometres.
  const narrow = atlasOf(["AB"], { gap: 0.08 });
  const strait = narrow.atlas.linkOf(narrow.at(0, 0), narrow.at(0, 1));
  assert.equal(strait?.kind, "strait");
  assert.ok(strait.gapKm > 4 && strait.gapKm < STRAIT_KM, `${strait.gapKm}`);
  // Its two ends are on the two shores.
  assert.ok(strait.from[0] < strait.to[0]);
  const wide = atlasOf(["AB"], { gap: 0.4 });
  assert.equal(wide.atlas.linkOf(wide.at(0, 0), wide.at(0, 1)), null);
});

test("a border across the date line is a border like any other", () => {
  const { atlas, at } = atlasOf(["AB"], { west: 179.5 });
  assert.equal(atlas.linkOf(at(0, 0), at(0, 1))?.kind, "land");
  assert.equal(atlas.regionAt(-179.75, 51.75), at(0, 1));
  assert.equal(atlas.regionAt(179.75, 51.75), at(0, 0));
});

test("the way overland goes from crossing to crossing, each leg inside one region", () => {
  const { atlas, at, map } = atlasOf(["AAAB"]);
  const [fromLng, fromLat] = map.centreOf(0, 0);
  const [toLng, toLat] = map.centreOf(0, 3);
  const route = findRoute(atlas, { lng: fromLng, lat: fromLat }, { lng: toLng, lat: toLat });
  assert.deepEqual([...new Set(route.regions)], [at(0, 0), at(0, 1), at(0, 2), at(0, 3)]);
  assert.equal(route.points.length, route.regions.length + 1);
  assert.ok(Math.abs(route.km - wayKm(route.points)) < 1e-9);
  assert.ok(route.km >= kmBetween(fromLng, fromLat, toLng, toLat) - 1e-6);
  // Inside one region the way is the straight line.
  const short = findRoute(atlas, { lng: 20.1, lat: 51.9 }, { lng: 20.4, lat: 51.6 });
  assert.deepEqual(short.regions, [at(0, 0)]);
  assert.equal(short.points.length, 2);
  // There is no way overland to a place across the sea, and none from the sea.
  const island = atlasOf(["A~B"]);
  assert.equal(findRoute(island.atlas, { lng: 20.25, lat: 51.75 }, { lng: 21.25, lat: 51.75 }), null);
  assert.equal(findRoute(island.atlas, { lng: 20.75, lat: 51.75 }, { lng: 21.25, lat: 51.75 }), null);
});

test("a way goes round a region the mover may not enter, and prefers easy ground", () => {
  const { atlas, at, map } = atlasOf(["ANB", "AAB"]);
  const from = { lng: map.centreOf(0, 0)[0], lat: map.centreOf(0, 0)[1] };
  const to = { lng: map.centreOf(0, 2)[0], lat: map.centreOf(0, 2)[1] };
  const straight = findRoute(atlas, from, to);
  assert.ok(straight.regions.includes(at(0, 1)));
  const neutral = at(0, 1);
  const round = findRoute(atlas, from, to, { enter: (region) => region !== neutral });
  assert.ok(!round.regions.includes(neutral));
  assert.ok(round.km > straight.km);
  // Barred from every way round as well, there is no way.
  assert.equal(findRoute(atlas, from, to, { enter: (region) => region !== neutral && region !== at(1, 1) }), null);
  // Ground that counts ten times as long is gone round, though the way round is longer.
  const hard = findRoute(atlas, from, to, { cost: (region) => (region === neutral ? 10 : 1) });
  assert.ok(!hard.regions.includes(neutral));
});

test("a strait is crossed where the mover can cross water, and not where it cannot", () => {
  const { atlas, map } = atlasOf(["AB"], { gap: 0.08 });
  const from = { lng: map.centreOf(0, 0)[0], lat: map.centreOf(0, 0)[1] };
  const to = { lng: map.centreOf(0, 1)[0], lat: map.centreOf(0, 1)[1] };
  const route = findRoute(atlas, from, to);
  assert.ok(route.regions.includes(-1), "the crossing itself is a leg over water");
  assert.equal(findRoute(atlas, from, to, { straits: false }), null);
});

test("a straight way that leaves a region is taken by the region's inside place", () => {
  // A region shaped like a horseshoe round a neighbour: from one tip to the other the straight way crosses the neighbour.
  const horseshoe = { id: "U", geometry: { type: "Polygon", coordinates: [[[20, 52], [23, 52], [23, 50], [22, 50], [22, 51], [21, 51], [21, 50], [20, 50], [20, 52]]] } };
  const inner = { id: "I", geometry: { type: "Polygon", coordinates: [[[21, 51], [22, 51], [22, 50], [21, 50], [21, 51]]] } };
  const atlas = buildAtlas([horseshoe, inner]);
  const region = atlas.indexOf.get("U");
  assert.equal(staysInside(atlas, region, [20.5, 50.2], [22.5, 50.2]), false);
  assert.equal(staysInside(atlas, region, [20.5, 51.5], [22.5, 51.5]), true);
  const route = findRoute(atlas, { lng: 20.5, lat: 50.2 }, { lng: 22.5, lat: 50.2 }, { enter: () => false });
  assert.deepEqual([...new Set(route.regions)], [region]);
  assert.equal(route.points.length, 3);
  assert.ok(route.km > kmBetween(20.5, 50.2, 22.5, 50.2));
});

test("the regions round one, by how many borders away they are", () => {
  const { atlas, at } = atlasOf(["AAAA"]);
  const around = regionsAround(atlas, at(0, 0), 2);
  assert.deepEqual(around.map((entry) => [entry.region, entry.steps]), [[at(0, 0), 0], [at(0, 1), 1], [at(0, 2), 2]]);
});

test("the same map gives the same atlas and the same ways, whatever order it is asked in", () => {
  const build = () => atlasOf(["AAB", "ANB", "AAB"]);
  const one = build();
  const other = build();
  const ask = ({ atlas, map }, rows) => rows.map(([a, b]) => findRoute(atlas, { lng: map.centreOf(...a)[0], lat: map.centreOf(...a)[1] }, { lng: map.centreOf(...b)[0], lat: map.centreOf(...b)[1] }));
  const pairs = [[[0, 0], [2, 2]], [[1, 0], [1, 2]], [[2, 0], [0, 2]]];
  assert.deepEqual(ask(one, pairs), ask(other, [...pairs].reverse()).reverse());
  assert.deepEqual(one.atlas.links, other.atlas.links);
});

test("the engine's files use only the arithmetic every machine works out alike", () => {
  const folder = fileURLToPath(new URL(".", import.meta.url));
  const banned = /Math\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|exp|expm1|log|log2|log10|log1p|pow|cbrt|hypot|random)\b|\*\*|Date\.now|new Date\b|performance\.now/;
  for (const name of readdirSync(folder)) {
    if (!name.endsWith(".js") || name.endsWith(".test.js")) continue;
    const lines = readFileSync(`${folder}/${name}`, "utf8").replace(/\r\n/g, "\n").split("\n");
    lines.forEach((line, at) => {
      const code = line.replace(/\/\/.*$/, "");
      assert.ok(!banned.test(code), `${name}:${at + 1} uses ${banned.exec(code)?.[0]}`);
    });
  }
});
