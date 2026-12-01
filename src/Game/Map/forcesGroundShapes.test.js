/*! Open Historia — the ground troops have taken, as shapes the map can draw: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/forcesGroundShapes.test.js
import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import clip from "polygon-clipping";
import { samplesOf } from "../../runtime/forces/atlas.js";
import { createGround } from "../../runtime/forces/ground.js";
import { holdersOf, nameKey } from "../../runtime/forces/parties.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import { groundJobs, regionPolygons } from "./forcesGroundJobs.js";
import { bandRing, regionGroundShapes, roughGroundShapes } from "./forcesGroundShapes.js";

const legend = { A: "Aland", B: "Borduria", N: "Neutralia" };

const inside = (polygons, x, y) => {
  let odd = false;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) {
        const [x1, y1] = ring[before];
        const [x2, y2] = ring[at];
        if ((y1 > y) === (y2 > y)) continue;
        if (x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) odd = !odd;
      }
    }
  }
  return odd;
};
// Whether any line passes within `near` degrees of a place.
const passes = (lines, x, y, near = 0.02) => lines.some((line) => line.some((point, at) => {
  if (at === 0) return false;
  const [x1, y1] = line[at - 1];
  const [x2, y2] = point;
  const length = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
  const share = length > 0 ? Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / length)) : 0;
  return Math.hypot(x - (x1 + (x2 - x1) * share), y - (y1 + (y2 - y1) * share)) <= near;
}));

// A world's taken ground as the map is told it, and each region's shapes.
const drawn = (kit, claims, { groupOf = () => "", isGroup = () => false } = {}) => {
  const landOf = (id) => kit.map.owners.get(id) ?? "";
  const jobs = groundJobs({ atlas: kit.atlas, claims, landOf, groupOf, isGroup });
  const shapes = new Map(jobs.map(({ id, job }) => [id, regionGroundShapes(clip, job)]));
  const holders = holdersOf(kit.atlas, { controllerOf: landOf, sovereignOf: landOf, groupOf, isGroup });
  const ground = createGround(kit.atlas, holders, { clock: 9, claims });
  return { jobs, shapes, ground };
};
// At the places the engine measures a region at, the part drawn there is the holder the engine names. (All but
// the few that lie on the very edge of a band's round end, which is drawn with straight pieces: within a
// hundredth of the band's breadth of it.)
const agrees = (kit, id, shapes, ground) => {
  const region = kit.atlas.indexOf.get(id);
  const places = samplesOf(kit.atlas, region);
  // (The shapes are told in the copy of the world nearest the region's own place.)
  const anchor = kit.atlas.regions[region].at[0];
  const near = (lng) => anchor + ((((lng - anchor + 180) % 360) + 360) % 360) - 180;
  let wrong = 0;
  for (let at = 0; at < places.length; at += 2) {
    const want = nameKey(ground.holderAt(places[at], places[at + 1], region));
    const got = shapes.fills.filter((fill) => inside(fill.polygons, near(places[at]), places[at + 1])).map((fill) => nameKey(fill.group || fill.land));
    if (got.length !== 1 || got[0] !== want) wrong += 1;
  }
  return { wrong: wrong > 1 ? wrong : 0, all: places.length / 2 };
};

test("a band is a line made as thick as it is, with round ends, and as wide on the map as the engine measures it", () => {
  const ring = bandRing(20, 50, 21, 50, 10, 70, 111);
  assert.deepEqual(ring[0], ring[ring.length - 1], "closed");
  // Ten kilometres to each side: a seventh of a degree across at 70 km to the degree, and 0.09 of one up at 111.
  const ys = ring.map((point) => point[1]);
  const xs = ring.map((point) => point[0]);
  assert.ok(Math.abs(Math.max(...ys) - (50 + 10 / 111)) < 1e-9 && Math.abs(Math.min(...ys) - (50 - 10 / 111)) < 1e-9);
  assert.ok(Math.abs(Math.max(...xs) - (21 + 10 / 70)) < 1e-9 && Math.abs(Math.min(...xs) - (20 - 10 / 70)) < 1e-9);
  // A band with no length is a round patch.
  const patch = bandRing(20, 50, 20, 50, 10, 70, 111);
  assert.ok(patch.every(([x, y]) => Math.abs(Math.hypot((x - 20) * 70, (y - 50) * 111) - 10) < 1e-6));
});

test("a region with ground taken inside it is cut into the part each holder has, as the engine itself answers place by place", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const claims = { [id]: [["Aland", lng - 0.5, lat, lng + 0.5, lat, 20, 3]] };
  const { jobs, shapes, ground } = drawn(kit, claims);
  assert.deepEqual(jobs.map((entry) => entry.id), [id], "only a region with ground taken in it is drawn here");
  const region = shapes.get(id);
  assert.deepEqual(region.fills.map((fill) => fill.land).sort(), ["Aland", "Borduria"]);
  assert.ok(region.fills.every((fill) => fill.group === ""));
  const { wrong, all } = agrees(kit, id, region, ground);
  assert.equal(wrong, 0, `${wrong} of ${all} places drawn as another's`);
  // The parts are the whole region and nothing twice: where Aland's is, Borduria's is not.
  const aland = region.fills.find((fill) => fill.land === "Aland");
  const borduria = region.fills.find((fill) => fill.land === "Borduria");
  assert.ok(inside(aland.polygons, lng, lat) && !inside(borduria.polygons, lng, lat));
  assert.ok(inside(borduria.polygons, lng, lat + 0.6) && !inside(aland.polygons, lng, lat + 0.6));
  // The border runs where the troops pushed it, inside the region: round the band.
  assert.ok(passes(region.borders, lng, lat + 20 / 111), "along the band's side");
  assert.ok(passes(region.borders, lng + 0.5 + 20 / kit.atlas.regions[kit.region(0, 1)].kx, lat), "round its end");
  // And along the region's own edge where the country across it is another: Aland's own land lies to the west.
  const [west] = kit.place(0, 1, -0.5, 0);
  assert.ok(passes(region.borders, west, lat + 0.7), "Borduria's part still meets Aland's land there");
  assert.equal(region.outlines.length, 0, "no group holds ground here");
  // Each border says the two countries either side of it, as the map's own borders do (the diplomatic map lights
  // the ones where countries at war meet by the pair).
  assert.equal(region.borderOwners.length, region.borders.length);
  assert.ok(region.borderOwners.every((owners) => [...owners].sort().join() === "Aland,Borduria"), JSON.stringify(region.borderOwners));
});

test("where troops have pushed across a region's edge, the border has gone with them: none is drawn behind them", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const [west] = kit.place(0, 1, -0.5, 0);
  // Aland comes in from its own land across the edge, thirty kilometres deep and twenty to each side.
  const claims = { [id]: [["Aland", west - 0.2, lat, west + 0.4, lat, 20, 3]] };
  const { shapes, ground } = drawn(kit, claims);
  const region = shapes.get(id);
  assert.equal(agrees(kit, id, region, ground).wrong, 0);
  assert.equal(passes(region.borders, west, lat), false, "Aland's ground on both sides of the old edge");
  assert.ok(passes(region.borders, west, lat + 0.6), "further along the edge it is still the border");
  assert.ok(passes(region.borders, west + 0.4 + 20 / kit.atlas.regions[kit.region(0, 1)].kx, lat), "and the front is where they stand");
  assert.ok(inside(region.fills.find((fill) => fill.land === "Aland").polygons, west + 0.1, lat));
  assert.equal(inside(region.fills.find((fill) => fill.land === "Aland").polygons, west - 0.1, lat), false, "a part is never drawn outside its region");
  assert.ok(lng > west);
});

test("a region the clipper fails on keeps its taken ground: drawn rough, traced across in rows, by the same rule, and said to be rough", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  // Aland's band, and Borduria's newer one over the east end of it: the newest holds.
  const claims = { [id]: [["Aland", lng - 0.5, lat, lng + 0.5, lat, 20, 3], ["Borduria", lng + 0.4, lat, lng + 0.5, lat, 8, 4]] };
  const landOf = (id2) => kit.map.owners.get(id2) ?? "";
  const [{ job }] = groundJobs({ atlas: kit.atlas, claims, landOf, groupOf: () => "", isGroup: () => false });
  const failing = { union: () => { throw new Error("Unable to complete output ring"); }, difference: () => { throw new Error("Unable to complete output ring"); }, intersection: () => { throw new Error("Unable to complete output ring"); } };
  const region = regionGroundShapes(failing, job);
  assert.equal(region.rough, true);
  assert.deepEqual(roughGroundShapes(job).fills.map((fill) => fill.land), region.fills.map((fill) => fill.land));
  // The whole region for its holder by the records first, Aland's strips over it.
  assert.deepEqual(region.fills.map((fill) => fill.land), ["Borduria", "Aland"]);
  const aland = region.fills[1];
  assert.ok(inside(aland.polygons, lng, lat), "the ground taken is drawn");
  assert.equal(inside(aland.polygons, lng, lat + 0.6), false, "and only that");
  assert.equal(inside(aland.polygons, lng + 0.48, lat), false, "the newest band over a place holds it");
  // The border is drawn round the ground taken, and no line between two of its own strips.
  assert.ok(passes(region.borders, lng, lat + 20 / 111, 0.08), "along the band's side");
  assert.equal(passes(region.borders, lng - 0.2, lat, 0.01), false, "no seam inside it");
  // Exact where the clipper holds.
  assert.equal(regionGroundShapes(clip, job).rough, undefined);
});

test("ground is retaken by covering it again: the newest band over a place holds it", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const claims = { [id]: [
    ["Aland", lng - 0.6, lat, lng + 0.6, lat, 25, 2],
    ["Borduria", lng + 0.2, lat, lng + 0.6, lat, 30, 5],
    ["Aland", lng + 0.5, lat, lng + 0.5, lat, 8, 7],
  ] };
  const { shapes, ground } = drawn(kit, claims);
  const region = shapes.get(id);
  assert.equal(agrees(kit, id, region, ground).wrong, 0);
  const aland = region.fills.find((fill) => fill.land === "Aland");
  const borduria = region.fills.find((fill) => fill.land === "Borduria");
  assert.ok(inside(aland.polygons, lng - 0.4, lat), "what Borduria did not cover again is still Aland's");
  assert.ok(inside(borduria.polygons, lng + 0.3, lat), "what it covered is its own again");
  assert.ok(inside(aland.polygons, lng + 0.5, lat), "and the patch Aland took last is Aland's");
  assert.equal(region.fills.length, 2, "one fill a holder, whatever it is made of");
});

test("a group holds ground on the land of the region's country: tinted and outlined, with no border of a country round it", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const claims = { [id]: [["The Rising", lng - 0.4, lat, lng + 0.4, lat, 20, 3]] };
  const { shapes, ground } = drawn(kit, claims, { isGroup: (name) => name === "The Rising" });
  const region = shapes.get(id);
  assert.equal(agrees(kit, id, region, ground).wrong, 0);
  const rising = region.fills.find((fill) => fill.group === "The Rising");
  assert.equal(rising.land, "Borduria", "the land keeps its country's colour");
  assert.equal(passes(region.borders, lng, lat + 20 / 111), false, "it is all Borduria's land: no country's border runs round the group");
  assert.deepEqual(region.outlines.map((entry) => entry.group), ["The Rising"]);
  assert.ok(passes(region.outlines[0].lines, lng, lat + 20 / 111), "the group's own outline does");
  // And a country that takes ground in a group's area makes it its own land, with no tint.
  const held = drawn(kit, { [id]: [["Aland", lng - 0.4, lat, lng + 0.4, lat, 20, 3]] }, { groupOf: (region) => (region === id ? "The Rising" : ""), isGroup: (name) => name === "The Rising" });
  const cut = held.shapes.get(id);
  assert.equal(agrees(kit, id, cut, held.ground).wrong, 0);
  assert.deepEqual(cut.fills.map((fill) => [fill.land, fill.group]).sort(), [["Aland", ""], ["Borduria", "The Rising"]]);
  assert.ok(passes(cut.borders, lng, lat + 20 / 111), "a country's border, where Aland's ground meets Borduria's land");
  assert.ok(passes(cut.outlines.find((entry) => entry.group === "The Rising").lines, lng, lat + 20 / 111), "and the group's outline, where its ground ends");
});

test("two regions with ground taken in both draw the border between them once", () => {
  const kit = worldOf({ layout: ["BB"], legend, step: 2 });
  const left = kit.id(0, 0);
  const right = kit.id(0, 1);
  const [edge] = kit.place(0, 1, -0.5, 0);
  const [, lat] = kit.place(0, 1);
  // Aland holds a band astride the edge in the right region only at one height, and one in the left at another.
  const claims = {
    [left]: [["Aland", edge - 0.4, lat + 0.5, edge - 0.01, lat + 0.5, 15, 3]],
    [right]: [["Aland", edge + 0.01, lat - 0.5, edge + 0.4, lat - 0.5, 15, 3]],
  };
  const { shapes } = drawn(kit, claims);
  const count = (id, y) => (passes(shapes.get(id).borders, edge, y, 0.005) ? 1 : 0);
  // At the height of the left region's band the edge is a border (Aland's ground to the west, Borduria's to the east) ...
  assert.equal(count(left, lat + 0.5) + count(right, lat + 0.5), 1, "drawn by one of the two regions and not by both");
  assert.equal(count(left, lat - 0.5) + count(right, lat - 0.5), 1);
  // ... and between the bands, where it is Borduria's on both sides, it is none.
  assert.equal(count(left, lat) + count(right, lat), 0);
});

test("a region across the date line is told whole, and its bands are read the short way round", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2, west: 177 });
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  assert.ok(lng === 180, "the region's middle is on the date line");
  // (As a formation's place is kept: between -180 and 180.)
  const claims = { [id]: [["Aland", 179.6, lat, -179.6, lat, 20, 3]] };
  const { jobs, shapes, ground } = drawn(kit, claims);
  const region = shapes.get(id);
  assert.equal(agrees(kit, id, region, ground).wrong, 0);
  const aland = region.fills.find((fill) => fill.land === "Aland");
  // (The shapes are told in one copy of the world, the one nearest the region's own place: the map draws every copy.)
  const { anchor } = jobs[0].job;
  assert.ok(Math.abs(anchor) === 180);
  assert.ok(inside(aland.polygons, anchor + 0.2, lat) && inside(aland.polygons, anchor - 0.2, lat), "one band, not two ends a world apart");
  assert.equal(inside(aland.polygons, anchor + 0.8, lat), false, "and no wider than it is");
});

test("a region is worked out again only when its ground, or a neighbour's, has changed", () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2 });
  const middle = kit.id(0, 1);
  const right = kit.id(0, 2);
  const [lng, lat] = kit.place(0, 1);
  const landOf = (id) => kit.map.owners.get(id) ?? "";
  const first = groundJobs({ atlas: kit.atlas, claims: { [middle]: [["Aland", lng, lat, lng + 0.3, lat, 10, 1]] }, landOf });
  const again = groundJobs({ atlas: kit.atlas, claims: { [middle]: [["Aland", lng, lat, lng + 0.3, lat, 10, 1]] }, landOf });
  assert.equal(first.length, 1);
  assert.equal(first[0].key, again[0].key, "the same ground is the same key");
  assert.deepEqual(first[0].job.neighbours.map((entry) => entry.id).sort(), [kit.id(0, 0), right].sort(), "what lies across its edges is told with it");
  const more = groundJobs({ atlas: kit.atlas, claims: { [middle]: [["Aland", lng, lat, lng + 0.3, lat, 10, 1], ["Aland", lng, lat, lng, lat + 0.2, 10, 2]] }, landOf });
  assert.notEqual(more[0].key, first[0].key);
  const beside = groundJobs({ atlas: kit.atlas, claims: { [middle]: [["Aland", lng, lat, lng + 0.3, lat, 10, 1]], [right]: [["Aland", lng + 2, lat, lng + 2.1, lat, 10, 2]] }, landOf });
  assert.equal(beside.length, 2);
  assert.notEqual(beside.find((entry) => entry.id === middle).key, first[0].key, "a neighbour's ground changes what is drawn along the edge");
  const handed = groundJobs({ atlas: kit.atlas, claims: { [middle]: [["Aland", lng, lat, lng + 0.3, lat, 10, 1]] }, landOf: (id) => (id === right ? "Aland" : landOf(id)) });
  assert.notEqual(handed[0].key, first[0].key, "and so does a neighbour changing hands");
  assert.deepEqual(groundJobs({ atlas: kit.atlas, claims: { nowhere: [["Aland", 0, 0, 1, 1, 5, 1]], [middle]: [] }, landOf }), [], "a region the map has not, or with no band, is no work");
  assert.equal(regionPolygons(kit.atlas, middle).length, 1);
  assert.equal(regionPolygons(kit.atlas, "nowhere"), null);
});

test("where polygon-clipping fails on a region it is asked again on a grid, and the region is never drawn in one colour with another's borders on it", () => {
  // "whats up here, the color and the borders are not synced" (the owner, 2026-11-15): a Polish region with
  // Belarus's strokes across it, from a staged war. Cutting Poland's part out of it threw, and the cut answered
  // with the whole region: drawn in Poland's colour over Belarus's ground, with the border round that ground.
  const job = JSON.parse(fs.readFileSync(new URL("./fixtures/forcesGroundThrowingCut.json", import.meta.url), "utf8"));
  const area = (polygons) => polygons.reduce((sum, polygon) => sum + polygon.reduce((inner, ring, at) => {
    let twice = 0;
    for (let one = 1; one < ring.length; one += 1) twice += ring[one - 1][0] * ring[one][1] - ring[one][0] * ring[one - 1][1];
    return inner + (at === 0 ? 1 : -1) * Math.abs(twice / 2);
  }, 0), 0);
  const shapes = regionGroundShapes(clip, job);
  const parts = shapes.fills.reduce((sum, fill) => sum + area(fill.polygons), 0);
  assert.ok(Math.abs(parts / area(job.polygons) - 1) < 0.002, `every part of it once: ${(100 * parts) / area(job.polygons)}%`);
  const strip = [21.852, 49.872];
  const belarus = shapes.fills.find((fill) => fill.land === "Belarus");
  const poland = shapes.fills.find((fill) => fill.land === "Poland");
  assert.ok(inside(belarus.polygons, ...strip), "a strip Belarus's troops took is drawn in Belarus's colour");
  assert.ok(!inside(poland.polygons, ...strip), "and not in Poland's");
  assert.ok(shapes.borders.length > 0);
  // What cannot be cut on any grid is never answered with the whole region in one colour: it is drawn rough, the
  // ground taken traced across in rows over the region, and said to be rough (forcesGround.js says so once).
  const failing = { ...clip, difference: () => { throw new Error("Unable to complete output ring"); } };
  const rough = regionGroundShapes(failing, job);
  assert.equal(rough.rough, true);
  assert.equal(rough.fills[0].land, "Poland", "the region under, for its holder by the records");
  assert.ok(inside(rough.fills.find((fill) => fill.land === "Belarus").polygons, ...strip), "the strip Belarus's troops took is still Belarus's, drawn over it");
});

test("a piece too small to be seen apart is drawn as the part it lies against, with no border round it", () => {
  // A Polish region painted over by Germany's troops in a staged war: where strokes met at an angle by the
  // region's edge, slivers of a few hundred square metres were left, each drawn with a border round it, specks
  // all along the region's edge.
  const job = JSON.parse(fs.readFileSync(new URL("./fixtures/forcesGroundSpecks.json", import.meta.url), "utf8"));
  const km2 = (polygon) => polygon.reduce((sum, ring, at) => {
    let twice = 0;
    for (let one = 1; one < ring.length; one += 1) twice += ring[one - 1][0] * job.kx * ring[one][1] * job.ky - ring[one][0] * job.kx * ring[one - 1][1] * job.ky;
    return sum + (at === 0 ? 1 : -1) * Math.abs(twice / 2);
  }, 0);
  const shapes = regionGroundShapes(clip, job);
  const pieces = shapes.fills.flatMap((fill) => fill.polygons.map((polygon) => ({ land: fill.land, km2: km2(polygon) })));
  assert.deepEqual(pieces.filter((piece) => piece.km2 < 1), [], "no speck is drawn apart");
  const whole = job.polygons.reduce((sum, polygon) => sum + km2(polygon), 0);
  const drawn = pieces.reduce((sum, piece) => sum + piece.km2, 0);
  assert.ok(Math.abs(drawn / whole - 1) < 0.002, `and every part of the region is drawn once: ${(100 * drawn) / whole}%`);
});

test("a settled region's parts are drawn as their own shapes, each its holder's", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const id = kit.id(0, 1);
  const [cx, cy] = kit.place(0, 1);
  const part = [[[cx + 0.2, cy - 0.5], [cx + 0.9, cy - 0.5], [cx + 0.9, cy + 0.5], [cx + 0.2, cy + 0.5], [cx + 0.2, cy - 0.5]]];
  const claims = { [id]: [["Aland", "part", 3, [part]]] };
  const job = groundJobs({ atlas: kit.atlas, claims, landOf: (regionId) => (regionId === id ? "Borduria" : "Aland") }).find((entry) => entry.id === id).job;
  const shapes = regionGroundShapes(clip, job);
  const aland = shapes.fills.find((fill) => fill.land === "Aland");
  assert.ok(inside(aland.polygons, cx + 0.5, cy), "the part is Aland's");
  assert.ok(!inside(aland.polygons, cx - 0.5, cy));
  // A region handed over whole in the records since its parts were laid is drawn whole.
  const handed = groundJobs({ atlas: kit.atlas, claims, bases: { [id]: "Aland" }, landOf: (regionId) => (regionId === id ? "Borduria" : "Aland") });
  assert.equal(handed.length, 0);
});
