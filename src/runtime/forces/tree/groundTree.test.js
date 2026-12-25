// Run: node --test src/runtime/forces/tree/groundTree.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildAtlas, inRegion, samplesOf } from "../atlas.js";
import { createGround } from "../ground.js";
import { readOldGround } from "../oldGround.js";
import { holdersOf } from "../parties.js";
import { createForcesRun } from "../run.js";
import { war, worldOf } from "../testKit.js";
import { worldOf as coreWorldOf } from "../core/worlds.js";
import { CELLS } from "./painted.js";
import { COS_TRUE, SIDE_KM, X_MOST, Y_MOST, kmPerUnitAt, toLat, toLng, toX, toY, UNIT_KM } from "./project.js";

const legend = { A: "Aland", B: "Borduria", N: "Neutralia" };

// The finest triangle's area in square kilometres, and the flag of a leaf a border runs through.
const CELL_KM2 = (SIDE_KM * SIDE_KM) / 2 / CELLS[0];
const MIXED = 1;
// The engine's core tree (a ground's: ground.core().tree, or one made of the map) read as arrays, for a look at it.
const viewOf = (tree) => {
  const out = { size: tree.size() };
  for (const name of ["kid", "up", "nb", "depth", "reg", "hold", "flag"]) out[name] = tree.field(name).slice();
  return out;
};
// Every leaf of a tree, in its order.
const leavesOf = (tree) => Array.from(tree.leavesIn(0, -1, X_MOST, Y_MOST + 1));
// A tree's leaves as one text: each one's code, depth, region, holder and flag.
const leavesKey = (tree) => {
  const t = viewOf(tree);
  const leaves = leavesOf(tree);
  const codes = tree.codeOfBatch(leaves);
  return leaves.map((n, at) => `${codes[at]}/${t.depth[n]}/${t.reg[n]}/${t.hold[n]}/${t.flag[n]}`).join(",");
};
// A few real regions of the default map, by a box.
const realAtlas = (west, south, east, north) => {
  const geo = JSON.parse(readFileSync(fileURLToPath(new URL("../../../../server/seed/default/regions.geojson", import.meta.url)), "utf8"));
  const inside = (feature) => {
    const ring = feature.geometry.type === "Polygon" ? feature.geometry.coordinates[0] : feature.geometry.coordinates[0][0];
    const [lng, lat] = ring[0];
    return lng >= west && lng <= east && lat >= south && lat <= north;
  };
  return buildAtlas(geo.features.filter(inside).map((feature) => ({ id: feature.properties.id, name: feature.properties.name, geometry: feature.geometry })));
};

test("the flat world: a place there and back, and a unit's area the same everywhere", () => {
  for (const [lng, lat] of [[0, 0], [-179.9, -89.9], [179.9, 89.9], [37.6, 55.75], [-99.1, 19.4]]) {
    assert.ok(Math.abs(toLng(toX(lng)) - lng) < 1e-9);
    assert.ok(Math.abs(toLat(toY(lat)) - lat) < 1e-9);
  }
  for (const lat of [0, 30, 50, 70]) {
    const [across, up] = kmPerUnitAt(lat);
    assert.ok(Math.abs(across * up - UNIT_KM * UNIT_KM) < 1e-15, `${lat}`);
  }
  // True to shape where the cosine of the latitude is COS_TRUE (26.8°), and a turn of the world five squares across:
  // the 180th meridian is the edge of a square on both sides.
  const [across, up] = kmPerUnitAt((Math.acos(COS_TRUE) * 180) / Math.PI);
  assert.ok(Math.abs(across / up - 1) < 1e-9);
  assert.ok(Math.abs(toX(180) - X_MOST) < 1e-6 && toX(-180) === 0);
});

test("the ground on the tree: a place is held by its leaf, painted, else by its region's holder in the records", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const holders = holdersOf(kit.atlas, kit.input());
  const ground = createGround(kit.atlas, holders);
  const region = kit.region(0, 1);
  const [lng, lat] = kit.place(0, 1);
  assert.equal(ground.holderAt(lng, lat), "Borduria");
  assert.equal(ground.holderAt(10, 10), "", "the sea is nobody's");
  assert.equal(ground.has(region), false);
  ground.claim("Aland", [lng - 0.5, lat], [lng + 0.5, lat], 20, [region]);
  assert.equal(ground.holderAt(lng, lat), "Aland");
  assert.equal(ground.holderAt(lng, lat + 0.1), "Aland", "eleven kilometres off its middle line is inside it");
  assert.equal(ground.holderAt(lng, lat + 0.3), "Borduria", "thirty-three is not");
  assert.equal(ground.holderAt(lng + 0.7, lat), "Aland", "round its end as far as it is broad");
  assert.equal(ground.holderAt(lng + 0.9, lat), "Borduria");
  // Its share is the area it covers: a degree of longitude long and 40 km broad with round ends, of a square 2 degrees across.
  const aland = ground.sharesOf(region).get("aland").share;
  const band = (2 * 20 * 111.32 * Math.cos((lat * Math.PI) / 180) + Math.PI * 20 * 20) / kit.atlas.regions[region].areaKm2;
  assert.ok(Math.abs(aland - band) / band < 0.03, `${aland} against ${band}`);
  assert.ok(Math.abs(aland + ground.sharesOf(region).get("borduria").share - 1) < 1e-9);
  assert.equal(ground.has(region), true);
  // Borduria takes part back; Aland takes only what is its enemies' (`takes`): Neutralia's ground under it stays.
  ground.tick();
  ground.claim("Borduria", [lng, lat - 0.3], [lng, lat + 0.3], 10, [region]);
  assert.equal(ground.holderAt(lng, lat), "Borduria");
  assert.equal(ground.holderAt(lng - 0.4, lat), "Aland");
  // The story hands Aland's ground there to Neutralia; Aland, taking only its enemy's, takes Borduria's back and leaves
  // Neutralia's as it is.
  ground.handOver(region, "Aland", "Neutralia");
  assert.equal(ground.holderAt(lng - 0.4, lat), "Neutralia");
  assert.equal(ground.holderAt(lng, lat), "Borduria");
  ground.claim("Aland", [lng - 0.5, lat], [lng + 0.5, lat], 30, [region], (name) => name === "Borduria");
  assert.equal(ground.holderAt(lng, lat), "Aland");
  assert.equal(ground.holderAt(lng - 0.4, lat), "Neutralia");
  assert.equal(ground.holderAt(lng, lat + 0.35), "Borduria", "past its breadth");
  // Kept by a world and read again, it is the same ground.
  const kept = ground.write();
  const again = createGround(kit.atlas, holders, JSON.parse(JSON.stringify(kept)));
  for (let dx = -1; dx <= 1; dx += 0.05) for (const dy of [-0.3, -0.1, 0, 0.12, 0.25]) assert.equal(again.holderAt(lng + dx, lat + dy), ground.holderAt(lng + dx, lat + dy), `${dx} ${dy}`);
  // (Read again, the halves alike are joined: the same ground in as few leaves as hold it, read so again and again.)
  assert.deepEqual(again.write().shares, kept.shares);
  assert.deepEqual(createGround(kit.atlas, holders, JSON.parse(JSON.stringify(again.write()))).write(), again.write());
  // Let go, the region is its holder's in the records again, all of it, and the tree as it was made, the region's border
  // cut as the map's borders ask.
  ground.drop(region);
  ground.tick();
  assert.equal(ground.holderAt(lng, lat), "Borduria");
  assert.equal(ground.has(region), false);
  const fresh = coreWorldOf(kit.atlas).ground(new Uint32Array(kit.atlas.regions.length));
  for (let each = 0; each < kit.atlas.regions.length; each += 1) if (ground.core().isCut(each)) fresh.tree.cutRegion(each);
  assert.equal(leavesKey(ground.core().tree), leavesKey(fresh.tree));
  fresh.free();
});

test("a pocket falls by flood through its old holder's ground, stopped by the ring round it", () => {
  const kit = worldOf({ layout: ["B"], legend, step: 2 });
  const holders = holdersOf(kit.atlas, kit.input());
  const ground = createGround(kit.atlas, holders);
  const region = kit.region(0, 0);
  const [lng, lat] = kit.place(0, 0);
  // A ring of Aland's ground round the middle, painted as four bands; Borduria's ground inside it falls.
  const r = 0.3;
  const corners = [[lng - r, lat - r], [lng + r, lat - r], [lng + r, lat + r], [lng - r, lat + r]];
  for (let at = 0; at < 4; at += 1) ground.claim("Aland", corners[at], corners[(at + 1) % 4], 4, [region]);
  const before = ground.shareOf(region, (name) => name === "Aland");
  // The place it takes: the region's own place nearest the middle.
  let nearest = -1;
  let least = Infinity;
  const samples = samplesOf(kit.atlas, region);
  for (let at = 0; at < samples.length; at += 2) {
    const far = (samples[at] - lng) ** 2 + (samples[at + 1] - lat) ** 2;
    if (far < least) {
      least = far;
      nearest = at / 2;
    }
  }
  assert.ok(nearest >= 0);
  // (Every place of the region inside the ring falls with it, as taking.js finds them.)
  const inside = [];
  for (let at = 0; at < samples.length; at += 2) if (Math.abs(samples[at] - lng) < r - 0.06 && Math.abs(samples[at + 1] - lat) < r - 0.04) inside.push(at / 2);
  assert.ok(inside.includes(nearest));
  const made = ground.fill("Aland", region, inside, ["Borduria"]);
  assert.ok(made && made.cells.length > 0);
  assert.equal(ground.holderAt(lng, lat), "Aland");
  assert.equal(ground.holderAt(lng + 0.2, lat - 0.2), "Aland");
  assert.equal(ground.holderAt(lng + 0.6, lat), "Borduria", "outside the ring");
  const after = ground.shareOf(region, (name) => name === "Aland");
  // The ring's inside: (0.6 degrees less the bands' breadth) squared, more or less.
  assert.ok(after > before * 1.5, `${before} -> ${after}`);
});

test("a world's ground from before the tree is read into it once: who holds what is the same nearly everywhere", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const holders = holdersOf(kit.atlas, kit.input());
  const region = kit.region(0, 1);
  const [lng, lat] = kit.place(0, 1);
  // Bands as a world kept them then ([owner, lngA, latA, lngB, latB, km, day]), the newest over a place holding it.
  const stored = {
    clock: 2,
    claims: {
      [kit.id(0, 1)]: [
        ["Aland", lng - 0.8, lat - 0.2, lng + 0.3, lat + 0.4, 15, 0],
        ["Aland", lng - 0.6, lat + 0.5, lng - 0.1, lat - 0.6, 9, 0],
        ["Borduria", lng, lat, lng, lat, 12, 1],
      ],
    },
    bases: { [kit.id(0, 1)]: "Borduria" },
  };
  const old = readOldGround(kit.atlas, holders, stored);
  const tree = createGround(kit.atlas, holders, stored);
  let same = 0;
  let all = 0;
  for (let dx = -0.95; dx < 1; dx += 0.05) {
    for (let dy = -0.95; dy < 1; dy += 0.05) {
      if (!inRegion(kit.atlas, region, lng + dx, lat + dy)) continue;
      all += 1;
      if (tree.holderAt(lng + dx, lat + dy) === old.holderAt(lng + dx, lat + dy)) same += 1;
    }
  }
  assert.ok(same / all > 0.99, `${same} of ${all}`);
  assert.equal(tree.holderAt(lng, lat), "Borduria");
  assert.equal(tree.holderAt(lng - 0.6, lat - 0.15), "Aland");
  // Written, it is a tree: the records are read once.
  const kept = tree.write();
  assert.ok(kept.tree.regions[kit.id(0, 1)] && kept.claims === undefined);
});

test("a war fought on the tree: deterministic, and gone on with from a checkpoint it comes to the same war", () => {
  const make = () => {
    const world = worldOf({ layout: ["AAABBBB", "AAABBBB", "AAABBBB"], legend, wars: [war("Aland", "Borduria")], step: 0.5 });
    const troops = [world.stand("Aland", 0, 2), world.stand("Aland", 1, 2), world.stand("Aland", 2, 2)];
    world.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [world.id(0, 4), world.id(1, 4), world.id(2, 4), world.id(1, 5)] });
    return world;
  };
  const days = 12;
  const world = make();
  const whole = world.begin();
  let checkpoint = null;
  for (let day = 0; day < days; day += 1) {
    if (day === 5) checkpoint = whole.checkpoint();
    whole.step();
  }
  const result = JSON.stringify(whole.result());
  assert.ok(JSON.parse(result).forces.tree, "the ground is kept as a tree");
  assert.ok(Object.keys(JSON.parse(result).forces.tree.regions).length > 0, "ground was taken");
  const again = make().begin();
  for (let day = 0; day < days; day += 1) again.step();
  assert.equal(JSON.stringify(again.result()), result, "the same war twice");
  for (const time of [1, 2]) {
    const goneOn = createForcesRun(make().input(), checkpoint);
    for (let day = 5; day < days; day += 1) goneOn.step();
    assert.equal(JSON.stringify(goneOn.result()), result, `time ${time}`);
  }
});

test("whenever what is painted of a region is counted otherwise, by a stroke of paint or a leaf its border runs through halved or joined, the region's count of changes moves", () => {
  // (What is asked of a region's ground is kept by it, ground.js versionOf: a split leaf on a border rounds its halves'
  // ground of each region to whole cells, the region's ground in all with it, and a region beside the fighting had its
  // share kept from before.)
  const kit = worldOf({ layout: ["AB", "NB"], legend, step: 1.37, west: 20.29, north: 51.83 });
  const holders = holdersOf(kit.atlas, kit.input());
  const ground = createGround(kit.atlas, holders);
  const regions = [kit.region(0, 0), kit.region(0, 1), kit.region(1, 0), kit.region(1, 1)];
  const [lng, lat] = kit.place(0, 1);
  const border = lng - 0.685;
  const painted = (region) => {
    const g = ground.core();
    const side = g.tree.sides().filter(([, at]) => at === region).map(([n, , hold]) => [n, hold]);
    return JSON.stringify([g.tree.held(region), side, g.tree.regionCells(region)]);
  };
  const look = () => regions.map((region) => [painted(region), ground.core().stampOf(region)]);
  let moved = 0;
  const check = (before, what) => {
    look().forEach(([now, stamp], at) => {
      if (now === before[at][0]) return;
      moved += 1;
      assert.notEqual(stamp, before[at][1], `${what}: region ${regions[at]} counted otherwise, its count unmoved`);
    });
  };
  for (let step = 0; step < 12; step += 1) {
    const y = lat - 0.8 + step * 0.13;
    let before = look();
    ground.claim("Aland", [border - 0.05, y], [border + 0.3, y + 0.05], 3 + step, regions);
    check(before, `Aland's stroke ${step}`);
    before = look();
    ground.claim("Neutralia", [border - 0.3, y + 0.02], [border + 0.05, y - 0.04], 2 + (step % 3), regions);
    check(before, `Neutralia's stroke ${step}`);
    before = look();
    ground.tick();
    check(before, `evening ${step}`);
  }
  assert.ok(moved > 10, `${moved} changes looked at`);
});

// "a 4°x2° region in two polygons at 176-180 and -180 to -176 gets a box from 0.000 to 1.000 of the world's width ... one
// walk of that region's leaves visits 40,881 leaves to find its own 4,500" (review, 2026-12-08).
test("a region a file cuts in two at the 180th meridian has one box across it, not one round the whole world", () => {
  const square = (x1, x2, y1, y2) => [[[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]];
  const atlas = buildAtlas([
    { id: "C", geometry: { type: "MultiPolygon", coordinates: [square(176, 180, 64, 66), square(-180, -176, 64, 66)] } },
    { id: "R", geometry: { type: "Polygon", coordinates: square(30, 40, 60, 70) } },
  ]);
  const holders = holdersOf(atlas, { controllerOf: (id) => (id === "C" ? "Rusland" : "Esland") });
  const ground = createGround(atlas, holders);
  const [C, R] = [atlas.indexOf.get("C"), atlas.indexOf.get("R")];
  // Ground painted far off in the same band of latitude, and over the meridian in C.
  for (let k = 0; k < 40; k += 1) ground.claim("Esland", [30.5 + k * 0.2, 61 + (k % 8)], [30.7 + k * 0.2, 61.4 + (k % 8)], 4, [R]);
  ground.claim("Esland", [178, 65], [-178, 65], 5, [C]);
  const box = coreWorldOf(atlas).regionBox(C);
  const [west, , east] = box;
  assert.ok((east - west) / X_MOST < 0.03, `C's box is ${(((east - west) / X_MOST) * 100).toFixed(1)}% of the world across`);
  const { tree } = ground.core();
  const t = viewOf(tree);
  let own = 0;
  for (const n of leavesOf(tree)) if (t.reg[n] === C) own += 1;
  // (Every leaf of C, and every leaf another region's that reaches into it: the leaves of its box.)
  let walked = 0;
  let found = 0;
  for (const n of tree.leavesIn(...box)) {
    if (t.reg[n] === C) {
      walked += 1;
      found += 1;
    } else if (t.flag[n] & MIXED && !(t.depth[n] < 18 && ground.core().isCut(C)) && tree.regionsIn(n).includes(C)) walked += 1;
  }
  assert.equal(found, own, "every leaf of C is walked, both sides of the meridian");
  assert.ok(walked < own * 1.2, `${walked} leaves walked for C's ${own}`);
  assert.equal(ground.holderAt(179.5, 65), "Esland");
  assert.equal(ground.holderAt(-179.5, 65), "Esland");
  assert.equal(ground.holderAt(177, 65.9), "Rusland");
});

// "Region shares compare the wrong areas: ground held in neighbouring leaves is never counted, border leaves count whole
// to the region their middle lies in, and the total comes from the atlas" (review, 2026-12-08): each leaf's ground of
// each region it reaches is the region's outline clipped by it, so a region's ground in the tree, cut only as its
// borders ask (not to the front's depth), is its area.
test("a region's ground in the tree, leaf by leaf through its border, is its area on the map, small regions too", () => {
  const atlas = realAtlas(-104, 17, -96, 23);
  const world = coreWorldOf(atlas);
  const ground = world.ground(new Uint32Array(atlas.regions.length));
  const { tree } = ground;
  for (let region = 0; region < atlas.regions.length; region += 1) tree.cutRegion(region);
  assert.ok(atlas.regions.length > 5);
  const cellsNow = () => atlas.regions.map((record, region) => tree.regionCells(region));
  for (let region = 0; region < atlas.regions.length; region += 1) {
    const { areaKm2 } = atlas.regions[region];
    const off = Math.abs(tree.regionCells(region) * CELL_KM2 - areaKm2) / areaKm2;
    assert.ok(off < 1e-4, `${atlas.regions[region].name}: ${(off * 100).toFixed(4)}% off its ${areaKm2.toFixed(0)} km2`);
    assert.ok(Math.abs(world.regionCellsOf(region) * CELL_KM2 - areaKm2) / areaKm2 < 1e-6);
  }
  // Halved down to the front's depth and joined again, the totals come back to the cell.
  const before = cellsNow();
  const box = world.regionBox(0);
  for (let pass = 0; pass < 6; pass += 1) {
    const t = viewOf(tree);
    const coarse = Array.from(tree.leavesIn(...box)).filter((n) => t.flag[n] & MIXED && t.depth[n] < 24);
    for (const n of coarse) if (tree.field("kid")[n] < 0) ground.splitPending(n);
  }
  const after = cellsNow();
  for (let region = 0; region < atlas.regions.length; region += 1) assert.ok(Math.abs(after[region] - before[region]) / before[region] < 1e-4);
  ground.joinPending();
  assert.deepEqual(cellsNow(), before);
  ground.free();
});

// "inside a large region the leaves are coarse (hundreds of km). A typical old band (a 5-12 km brush) that crosses such a
// leaf without touching any of its four sample points converts to the region's holder" (review, 2026-12-08): converted
// from the records' geometry, narrow ground comes through whole.
test("a world's ground from before the tree keeps its narrow bands and outlines when read into it", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 4 });
  const holders = holdersOf(kit.atlas, kit.input());
  const region = kit.region(0, 1);
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  // An 8 km band off the middle of a 4-degree region, and a strip of a settled part 0.05 degrees broad.
  const pack = (ring) => [[ring.flatMap(([x, y], at) => (at === 0 ? [Math.round(x * 1e5), Math.round(y * 1e5)] : [Math.round((x - ring[at - 1][0]) * 1e5), Math.round((y - ring[at - 1][1]) * 1e5)]))]];
  const strip = [[lng - 1, lat - 0.8], [lng + 1, lat - 0.8], [lng + 1, lat - 0.75], [lng - 1, lat - 0.75], [lng - 1, lat - 0.8]];
  const stored = {
    claims: {
      [id]: [
        ["Aland", lng - 0.6, lat + 0.37, lng + 0.6, lat + 0.37, 8, 3],
        ["Neutralia", "part", 4, [[strip]]],
        ["Aland", "day", 5, pack([[lng + 1.2, lat + 1.2], [lng + 1.6, lat + 1.2], [lng + 1.6, lat + 1.23], [lng + 1.2, lat + 1.23]]), []],
      ],
    },
    bases: { [id]: "Borduria" },
  };
  const old = readOldGround(kit.atlas, holders, stored);
  const tree = createGround(kit.atlas, holders, stored);
  const across = (from, to, at, step = 0.005) => {
    let same = 0;
    let all = 0;
    for (let x = from; x <= to; x += step) {
      const [px, py] = at(x);
      all += 1;
      if (tree.holderAt(px, py, region) === old.holderAt(px, py, region)) same += 1;
    }
    return same / all;
  };
  assert.equal(across(-0.6, 0.6, (x) => [lng + x, lat + 0.37]), 1, "along the band");
  assert.ok(across(-0.2, 0.2, (y) => [lng + 0.1, lat + 0.37 + y], 0.002) > 0.97, "across the band");
  assert.equal(across(-0.95, 0.95, (x) => [lng + x, lat - 0.775]), 1, "along the strip");
  assert.equal(across(1.22, 1.58, (x) => [lng + x, lat + 1.215]), 1, "along the day's outline");
  assert.equal(tree.holderAt(lng, lat + 0.37, region), "Aland");
  assert.equal(tree.holderAt(lng, lat - 0.775, region), "Neutralia");
  assert.equal(tree.holderAt(lng, lat, region), "Borduria");
  const aland = tree.shareOf(region, (name) => name === "Aland");
  assert.ok(aland > 0.008 && aland < 0.02, `${aland}`);
});

// "in an old world the region's own places named in `odd` were held against the outline. Converted, those places follow
// the outline" (review, 2026-12-08).
test("a day's odd places of a world from before the tree are held as they were, read into it", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const holders = holdersOf(kit.atlas, kit.input());
  const region = kit.region(0, 1);
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const places = samplesOf(kit.atlas, region);
  // A day's outline over the western half of the region; of its places, one inside it named odd (not held) and one
  // outside it named odd (held).
  const west = [];
  const east = [];
  for (let at = 0; at < places.length; at += 2) (places[at] < lng ? west : east).push(at / 2);
  const ring = [[lng - 1.1, lat - 1.1], [lng, lat - 1.1], [lng, lat + 1.1], [lng - 1.1, lat + 1.1]];
  const packed = [[ring.flatMap(([x, y], at) => (at === 0 ? [Math.round(x * 1e5), Math.round(y * 1e5)] : [Math.round((x - ring[at - 1][0]) * 1e5), Math.round((y - ring[at - 1][1]) * 1e5)]))]];
  const odd = [west[0], east[0]];
  const stored = { claims: { [id]: [["Aland", "day", 2, packed, odd]] }, bases: { [id]: "Borduria" } };
  const old = readOldGround(kit.atlas, holders, stored);
  const tree = createGround(kit.atlas, holders, stored);
  for (const place of odd) {
    const at = [places[place * 2], places[place * 2 + 1]];
    assert.notEqual(old.holderOfPlace(region, place), old.holderAt(...at, region), "(held against the outline)");
    assert.equal(tree.holderAt(...at, region), old.holderOfPlace(region, place), `place ${place}`);
  }
  // Every place of the region as the old engine measured it.
  for (let place = 0; place < places.length / 2; place += 1) assert.equal(tree.namesOf(region)[place], old.holderOfPlace(region, place));
});
