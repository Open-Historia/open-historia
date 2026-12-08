// Run: node scripts/forces-core/build.mjs --wasm && node --test src/runtime/forces/core/forcesCore.test.js
// (FORCES_CORE_RECORDINGS=<folder>: also every recorded run in it, scripts/forces-core/record.mjs.)
//
// The engine's core in Rust (crates/forces-core) held bit for bit to the JavaScript it is the twin of: every sum the
// same number to its last bit (Object.is: -0 is not 0), every tree the same array for array, on the same run. Where
// the module has not been built (no Rust toolchain), it is said so and nothing is held.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildAtlas } from "../atlas.js";
import { createGround } from "../ground.js";
import { arcTan2, bearingOf, cosine, homeLng, kmBetween, measureOf, offsetBy, planeY, seededDraw, sine } from "../globe.js";
import { toLat, toLng, toX, toY } from "../tree/project.js";
import { codeAt, codeOf, cornersOfCode, flood, forEachLeafIn, locate, nodeHolding, regionsIn } from "../tree/bintree.js";
import { loadForcesCoreFromFile, FORCES_CORE_FILE } from "./forcesCoreNode.js";
import { atlasOfWorld, eachOp, packWorld, readRecording, replayReference, treeDifference, treeHash, writeClaim, writeRecording, OP_TICK } from "./recording.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const core = await loadForcesCoreFromFile();
const built = core !== null;
const skip = built ? false : `the forces core is not built (${path.relative(root, FORCES_CORE_FILE)}): node scripts/forces-core/build.mjs --wasm`;

const same = (ours, theirs, what) => {
  if (!Object.is(ours, theirs)) assert.fail(`${what}: the JavaScript has ${ours}, the core ${theirs}`);
};

// Places to sum over: drawn from a seed, with the awkward ones a map has (the poles, the 180th meridian, -0, far turns).
const placesOf = (count, seed) => {
  const draw = seededDraw(seed);
  const out = [];
  const awkward = [0, -0, 180, -180, 179.999999, -179.999999, 90, -90, 85.0511287798066, -85.0511287798066, 45, -45, 360, -540, 1e-12, -1e-12];
  for (let at = 0; at < count; at += 1) {
    if (at < awkward.length * 4) {
      out.push(awkward[at % awkward.length], awkward[Math.floor(at / 4) % awkward.length] / 2, awkward[(at * 7) % awkward.length], awkward[(at * 3) % awkward.length] / 2);
      continue;
    }
    const far = at % 50 === 0 ? 4 : 1;
    out.push((draw.next() * 360 - 180) * far, draw.next() * 170 - 85, (draw.next() * 360 - 180) * far, draw.next() * 170 - 85);
  }
  return Float64Array.from(out);
};

test("the globe's sums are the JavaScript's to the last bit, one at a time and many at once", { skip }, () => {
  const places = placesOf(20000, "globe");
  const count = places.length / 4;
  // (offsetBy: [lng, lat, eastKm, northKm].)
  const steps = places.map((value, at) => (at % 4 >= 2 ? value / 10 : value));
  for (const map of [null, { flat: true, scale: 37.5 }, { factor: 0.8 }]) {
    const measure = measureOf(map);
    const km = core.kmBetweenBatch(places, measure);
    const bearing = core.bearingOfBatch(places, measure);
    const offset = core.offsetByBatch(steps, measure);
    for (let at = 0; at < count; at += 1) {
      const [a, b, c, d] = places.subarray(at * 4, at * 4 + 4);
      same(kmBetween(a, b, c, d, measure), km[at], `kmBetween(${a}, ${b}, ${c}, ${d}) ${JSON.stringify(map)}`);
      same(bearingOf(a, b, c, d, measure), bearing[at], `bearingOf(${a}, ${b}, ${c}, ${d}) ${JSON.stringify(map)}`);
      const [east, north] = [steps[at * 4 + 2], steps[at * 4 + 3]];
      const [lng, lat] = offsetBy(a, b, east, north, measure);
      same(lng, offset[at * 2], `offsetBy(${a}, ${b}, ${east}, ${north}) lng ${JSON.stringify(map)}`);
      same(lat, offset[at * 2 + 1], `offsetBy(${a}, ${b}, ${east}, ${north}) lat ${JSON.stringify(map)}`);
      if (at % 97 === 0) same(lat, core.offsetBy(a, b, east, north, measure)[1], "offsetBy, one call");
      if (at % 97 === 0) same(kmBetween(a, b, c, d, measure), core.kmBetween(a, b, c, d, measure), "kmBetween, one call");
    }
  }
  const pairs = new Float64Array(count * 2);
  for (let at = 0; at < count; at += 1) {
    pairs[at * 2] = places[at * 4 + 1] - places[at * 4 + 3];
    pairs[at * 2 + 1] = places[at * 4] - places[at * 4 + 2];
  }
  const angles = core.arcTan2Batch(pairs);
  for (let at = 0; at < count; at += 1) {
    const [y, x] = [pairs[at * 2], pairs[at * 2 + 1]];
    same(arcTan2(y, x), angles[at], `arcTan2(${y}, ${x})`);
    const angle = places[at * 4] / 20;
    same(sine(angle), core.sine(angle), `sine(${angle})`);
    same(cosine(angle), core.cosine(angle), `cosine(${angle})`);
    same(planeY(places[at * 4 + 1]), core.planeY(places[at * 4 + 1]), `planeY(${places[at * 4 + 1]})`);
  }
  for (const [y, x] of [[0, 0], [-0, 0], [0, -0], [-0, -0], [1, 0], [-1, 0], [0, -1], [1e-300, -1], [Infinity, 1], [1, Infinity]]) same(arcTan2(y, x), core.arcTan2(y, x), `arcTan2(${y}, ${x})`);
});

test("the tree's flat world and its codes are the JavaScript's to the last bit", { skip }, () => {
  const places = placesOf(20000, "flat");
  const lngLat = new Float64Array((places.length / 4) * 2);
  for (let at = 0; at < places.length / 4; at += 1) {
    lngLat[at * 2] = places[at * 4];
    lngLat[at * 2 + 1] = places[at * 4 + 1];
  }
  const codes = core.codeOfPlaceBatch(lngLat);
  for (let at = 0; at < lngLat.length / 2; at += 1) {
    const lng = lngLat[at * 2];
    const lat = lngLat[at * 2 + 1];
    const x = toX(homeLng(lng));
    const y = toY(lat);
    same(x, core.toX(homeLng(lng)), `toX(${lng})`);
    same(y, core.toY(lat), `toY(${lat})`);
    same(toLng(x), core.toLng(x), `toLng(${x})`);
    same(toLat(y), core.toLat(y), `toLat(${y})`);
    same(codeAt(x, y), codes[at], `codeAt of ${lng}, ${lat}`);
    if (at % 13 === 0) {
      const depth = at % 31;
      const ours = cornersOfCode(codes[at], depth);
      const theirs = core.cornersOfCode(codes[at], depth);
      for (let corner = 0; corner < 6; corner += 1) same(ours[corner], theirs[corner], `cornersOfCode(${codes[at]}, ${depth})[${corner}]`);
    }
  }
});

// ---- the ground ----------------------------------------------------------------------------------------------------

// The default map's regions in two boxes: eastern Europe, and both sides of the 180th meridian (the world is a whole
// turn: ground across it is one ground).
const seedRegions = () => {
  const geo = JSON.parse(fs.readFileSync(path.join(root, "server/seed/default/regions.geojson"), "utf8"));
  const whole = buildAtlas(geo.features.map((feature) => ({ id: feature.properties.id, name: feature.properties.name, geometry: feature.geometry })));
  const owners = new Map(geo.features.map((feature) => [feature.properties.id, String(feature.properties.owner ?? "")]));
  const boxes = [[18, 44, 34, 54], [168, 58, 180, 70], [-180, 58, -166, 70]];
  const kept = whole.regions.filter((region) => region.shapes.some((shape) => boxes.some(([w, s, e, n]) => shape.east >= w && shape.west <= e && shape.north >= s && shape.south <= n)));
  const ids = new Map(kept.map((region) => [region.id, region]));
  const features = geo.features.filter((feature) => ids.has(feature.properties.id));
  const atlas = buildAtlas(features.map((feature) => ({ id: feature.properties.id, name: feature.properties.name, geometry: feature.geometry })));
  return { atlas, ownerOf: (region) => owners.get(atlas.regions[region].id) ?? "", boxes };
};

// A run made up from a seed: bands of every kind the engine lays (a way, a standing round, a shape of more corners;
// narrow and broad; where the painter may take anyone's ground and where only some), an evening every so many.
const madeUpRun = (atlas, ownerOf, boxes, seed, claims) => {
  const draw = seededDraw(seed);
  const names = [""];
  const idOf = new Map();
  const id = (name) => {
    if (!name) return 0;
    if (!idOf.has(name)) {
      idOf.set(name, names.length);
      names.push(name);
    }
    return idOf.get(name);
  };
  const base = Uint32Array.from(atlas.regions.map((record, region) => id(ownerOf(region))));
  id("Outsiders");
  id("Rebels");
  const owners = names.length - 1;
  const takes = [];
  for (let list = 0; list < 4; list += 1) takes.push(Uint8Array.from({ length: owners + 1 }, (_, other) => (other > 0 && draw.next() < 0.6 ? 1 : 0)));
  const ops = [];
  const points = [];
  for (let made = 0; made < claims; made += 1) {
    const [w, s, e, n] = boxes[made % 7 === 0 ? 1 + (made % 2) : 0];
    const from = [w + draw.next() * (e - w), s + draw.next() * (n - s)];
    const kind = draw.next();
    const reach = kind < 0.15 ? 0 : 0.05 + draw.next() * 0.6;
    const turn = draw.next() * 2 * Math.PI;
    const to = [homeLng(from[0] + reach * sine(turn + Math.PI / 2) * 1.6), from[1] + reach * sine(turn)];
    const more = kind > 0.9 ? [homeLng(to[0] + 0.2), to[1] - 0.15, homeLng(from[0] + 0.25), from[1] - 0.2] : null;
    const breadth = draw.next() < 0.2 ? 20 + draw.next() * 30 : 1 + draw.next() * 9;
    const regions = atlas.regionsNear(from[0], from[1], breadth + kmBetween(from[0], from[1], to[0], to[1]) + 40);
    const owner = 1 + Math.floor(draw.next() * owners);
    const list = draw.next() < 0.3 ? -1 : Math.floor(draw.next() * takes.length);
    writeClaim(ops, owner, from, to, breadth, regions, more, list);
    points.push(from[0], from[1]);
    if (made % 40 === 39) ops.push(OP_TICK);
  }
  ops.push(OP_TICK);
  return { world: packWorld(atlas), base, takes, ops: Float64Array.from(ops), points: Float64Array.from(points) };
};

test("a made-up run paints the same ground in the core as in the JavaScript, claim for claim and evening for evening", { skip }, () => {
  const { atlas, ownerOf, boxes } = seedRegions();
  const recording = readRecording(writeRecording(madeUpRun(atlas, ownerOf, boxes, "ground", 900)));
  const replayed = atlasOfWorld(recording.world, buildAtlas);
  // (The map made again from its numbers is the map: the same rings, so the same answers.)
  same(replayed.regions.length, atlas.regions.length, "regions");
  const ground = createGround(replayed, { holder: (region) => (recording.base[region] ? `o${recording.base[region]}` : "") }, {});
  const world = core.world(recording.world);
  const theirs = world.ground(recording.base);
  const lists = recording.takes.map((may) => theirs.takes(may));
  const mays = recording.takes.map((may) => (name) => may[Number(String(name).slice(1))] === 1);
  let claims = 0;
  let evenings = 0;
  let painted = 0;
  eachOp(recording.ops, (op) => {
    if (op.tick) {
      ground.tick();
      theirs.tick();
      const differs = treeDifference(ground.tree(), theirs.tree);
      if (differs) assert.fail(`after evening ${evenings}: ${differs}`);
      evenings += 1;
      return;
    }
    ground.claim(op.owner ? `o${op.owner}` : "", op.from, op.to, op.breadth, op.regions, op.more, op.takes >= 0 ? mays[op.takes] : null);
    const made = theirs.claim(op.owner, op.from, op.to, op.breadth, op.regions, op.more, op.takes >= 0 ? lists[op.takes] : -1);
    painted += made.painted.length;
    claims += 1;
    // (Claim for claim the first, then every so many: a tree's whole is read for its two numbers.)
    if (claims > 60 && claims % 20 !== 0) return;
    const [a, b] = treeHash(ground.tree());
    const [ca, cb] = theirs.tree.hash();
    if (a !== ca || b !== cb) assert.fail(`after claim ${claims - 1}: ${treeDifference(ground.tree(), theirs.tree)}`);
  });
  assert.ok(painted > 1000, `the run painted ground (${painted} leaves)`);
  assert.ok(theirs.tree.size() > 5000, `the tree grew (${theirs.tree.size()} nodes)`);

  // What is asked of the ground and the map at the places the run went by.
  const t = ground.tree();
  const { points } = recording;
  const holders = theirs.holderAtBatch(points);
  const leaves = theirs.leafAtBatch(points);
  const regionsAt = world.regionAtBatch(points);
  const near = [];
  for (let at = 0; at < points.length / 2; at += 1) near.push(points[at * 2], points[at * 2 + 1], 10 + (at % 9) * 15);
  const nearBatch = world.regionsNearBatch(Float64Array.from(near));
  for (let at = 0; at < points.length / 2; at += 1) {
    const lng = points[at * 2];
    const lat = points[at * 2 + 1];
    same(replayed.regionAt(lng, lat), regionsAt[at], `regionAt(${lng}, ${lat})`);
    same(replayed.squareAt(lng, lat), world.squareAt(lng, lat), `squareAt(${lng}, ${lat})`);
    same(ground.leafAt(lng, lat), leaves[at], `leafAt(${lng}, ${lat})`);
    const holder = ground.holderAt(lng, lat);
    same(holder, holders[at] ? `o${holders[at]}` : "", `holderAt(${lng}, ${lat})`);
    const ours = replayed.regionsNear(lng, lat, near[at * 3 + 2]);
    const found = Array.from(nearBatch.regions.subarray(nearBatch.offsets[at], nearBatch.offsets[at + 1]));
    assert.deepEqual(found, ours, `regionsNear(${lng}, ${lat}, ${near[at * 3 + 2]})`);
    const x = toX(homeLng(lng));
    const y = toY(lat);
    same(locate(t, x, y), theirs.tree.locate(x, y), `locate(${x}, ${y})`);
    const span = 2000 + (at % 7) * 30000;
    same(nodeHolding(t, x - span, y - span, x + span, y + span), theirs.tree.nodeHolding(x - span, y - span, x + span, y + span), `nodeHolding round ${x}, ${y}`);
    const n = leaves[at];
    if (n < 0) continue;
    same(codeOf(t, n), theirs.tree.codeOf(n), `codeOf(${n})`);
    assert.deepEqual(theirs.tree.regionsIn(n), [...regionsIn(t, ground.map, n)], `regionsIn(${n})`);
    if (at % 25 === 0) {
      const region = t.reg[n];
      const hold = t.hold[n];
      assert.deepEqual(Array.from(theirs.tree.flood([n], region, hold)), flood(t, [n], (k) => t.reg[k] === region && t.hold[k] === hold), `flood from ${n}`);
      const box = [];
      forEachLeafIn(t, x - 300000, y - 300000, x + 300000, y + 300000, (k) => box.push(k));
      assert.deepEqual(Array.from(theirs.tree.leavesIn(x - 300000, y - 300000, x + 300000, y + 300000)), box, `leaves in a box round ${x}, ${y}`);
    }
  }
  // (A trial's ground, painted coarser and joined never, and one run through in a single call, come out the same.)
  const trial = replayReference(recording, replayed, createGround, { trial: true });
  const trialCore = world.ground(recording.base, { trial: true });
  for (const may of recording.takes) trialCore.takes(may);
  trialCore.runOps(recording.ops);
  same(treeDifference(trial.tree(), trialCore.tree), "", "a trial's tree");
  const once = world.ground(recording.base);
  for (const may of recording.takes) once.takes(may);
  same(once.runOps(recording.ops), claims, "claims run in one call");
  same(treeDifference(t, once.tree), "", "the tree of a run made in one call");
  theirs.free();
  trialCore.free();
  once.free();
  world.free();
});

// ---- recorded runs -------------------------------------------------------------------------------------------------

const folder = process.env.FORCES_CORE_RECORDINGS;
const recordings = folder && fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith(".rec")).map((name) => path.join(folder, name)) : [];
for (const file of recordings) {
  test(`a recorded run (${path.basename(file)}) comes out the same in the core as the JavaScript made it, evening for evening`, { skip }, () => {
    const recording = readRecording(fs.readFileSync(file));
    const world = core.world(recording.world);
    const ground = world.ground(recording.base);
    const lists = recording.takes.map((may) => ground.takes(may));
    let evening = 0;
    eachOp(recording.ops, (op) => {
      if (op.tick) {
        ground.tick();
        const [a, b] = ground.tree.hash();
        if (a !== recording.hashes[evening * 2] || b !== recording.hashes[evening * 2 + 1]) assert.fail(`${path.basename(file)}: the trees part after evening ${evening}`);
        evening += 1;
        return;
      }
      ground.claim(op.owner, op.from, op.to, op.breadth, op.regions, op.more, op.takes >= 0 ? lists[op.takes] : -1);
    });
    same(evening, recording.hashes.length / 2, "evenings");
    ground.free();
    world.free();
  });
}
