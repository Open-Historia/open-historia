import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { MASK_SIZE, URBAN_FILES, URBAN_LAST, createBuiltMask, periodOn, urbanBits } from "./builtMask.js";

const N = MASK_SIZE;
// Paris's zoom 14 tile (2.3511 to 2.3730°E): three of the grid's squares across, split at 2.3583 and 2.3667.
const PARIS = { z: 14, x: 8299, y: 5636, wrap: 0 };
const STEP = 1 / 120;

// A grid as the files are (1/120 degree from 180°W and 75°N), in blocks of 2 by 1 degrees, urban
// where urban(lng, lat) at a square's centre; `reads` counts the blocks read.
const gridOf = (urban, reads = { count: 0 }) => ({
  origin: [-180, 75],
  resolution: [STEP, -STEP],
  width: 43200,
  height: 16800,
  tileWidth: 240,
  tileHeight: 120,
  region: async (tx, ty) => {
    reads.count += 1;
    const bits = new Uint8Array((240 * 120) / 8);
    let any = false;
    for (let row = 0; row < 120; row += 1) {
      for (let col = 0; col < 240; col += 1) {
        if (!urban(-180 + (tx * 240 + col + 0.5) * STEP, 75 - (ty * 120 + row + 0.5) * STEP)) continue;
        const square = row * 240 + col;
        bits[square >> 3] |= 1 << (square & 7);
        any = true;
      }
    }
    return any ? bits : null;
  },
});

// Bakes, as the map does each time it is told, until `done` (by default: until the tile is known).
const settled = async (mask, tile, done = (baked) => baked !== undefined) => {
  for (let tries = 0; tries < 10; tries += 1) {
    const baked = mask.bake(tile);
    if (done(baked)) return baked;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return undefined;
};
const row32 = (mask) => (mask ? [mask[N * 32 + 2], mask[N * 32 + 32], mask[N * 32 + 61]] : mask);

test("a date is shown by the period before it, and from 2013 by today's buildings", () => {
  assert.deepEqual([1200, 1875.5, 1950, 1991, 1995.9, 2012.9].map(periodOn), [1870, 1870, 1950, 1990, 1995, 2012]);
  assert.deepEqual([2013, 2026, null, undefined, "", "soon"].map(periodOn), [null, null, null, null, null, null]);
  assert.equal(periodOn("1912.4"), 1910);
  // A file for each period to 2013, none twice.
  const files = Object.values(URBAN_FILES);
  assert.equal(files.length, 35);
  assert.equal(new Set(files).size, 35);
  assert.ok(URBAN_FILES[URBAN_LAST]);
});

test("a block of the file as published (PackBits) is unpacked a bit a square", () => {
  // 3 of 0, then 0 1 1 as they are, a no-op, then 4 of 1.
  const bits = urbanBits(Uint8Array.of(254, 0, 2, 0, 1, 1, 128, 253, 1), 10);
  const set = Array.from({ length: 10 }, (_, square) => (bits[square >> 3] >> (square & 7)) & 1);
  assert.deepEqual(set, [0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
  // None urban: nothing kept. A run past the block's end stops at it.
  assert.equal(urbanBits(Uint8Array.of(129, 0, 129, 0), 256), null);
  assert.equal(urbanBits(Uint8Array.of(129, 1), 5).length, 1);
});

test("buildings are left out where their square is urban in 2013 but was not yet on the date", async () => {
  const reads = { count: 0 };
  const urbanIn = {
    [URBAN_FILES[2013]]: (lng) => lng > 2.355,
    [URBAN_FILES[1940]]: (lng) => lng > 2.37,
    [URBAN_FILES[1970]]: (lng) => lng > 2.36,
  };
  let changed = 0;
  const mask = createBuiltMask(() => { changed += 1; }, { open: async (file) => gridOf(urbanIn[file], reads) });
  assert.equal(mask.setYear(1940.5), true);
  // Not known yet: all of the tile's left out.
  assert.equal(mask.bake(PARIS), undefined);
  // West, never urban: a village, standing. Middle, urban by 2013 and not in 1940: left out. East, urban in 1940.
  assert.deepEqual(row32(await settled(mask, PARIS)), [0, 255, 0]);
  assert.equal(reads.count, 2);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.ok(changed >= 1);
  // Another year of the same period: nothing to bake again.
  assert.equal(mask.setYear(1945), false);
  // Another period: the last mask is shown while its block is read.
  assert.equal(mask.setYear(1975), true);
  assert.deepEqual(row32(mask.bake(PARIS)), [0, 255, 0]);
  assert.equal(await settled(mask, PARIS, (baked) => baked === null), null);
  assert.equal(reads.count, 3);
  // From 2013 every building stands, nothing read.
  assert.equal(mask.setYear(2026), true);
  assert.equal(mask.bake(PARIS), null);
  // North of 75°N, off the grid: all stand, nothing read.
  mask.setYear(1940);
  assert.equal(await settled(mask, { z: 14, x: 8299, y: 1000, wrap: 0 }), null);
  assert.equal(reads.count, 3);
  // Back to 1940: its file opened again, its region still kept.
  assert.deepEqual(row32(await settled(mask, PARIS, (baked) => baked?.[N * 32 + 32] === 255)), [0, 255, 0]);
  assert.equal(reads.count, 3);
  mask.dispose();
});

test("a failed read leaves all standing for a minute, then the urban extents are read again", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const warn = console.warn;
  console.warn = () => {};
  const flush = async () => {
    for (let k = 0; k < 8; k += 1) await Promise.resolve();
  };
  try {
    let failing = true;
    // Urban in 2013 east of 2.3583°E, nowhere in 1900.
    const today = gridOf((lng) => lng > 2.3583);
    const then = gridOf(() => false);
    const open = async (file) => {
      if (failing) throw new Error("timeout");
      return file === URBAN_FILES[URBAN_LAST] ? today : then;
    };
    const mask = createBuiltMask(() => {}, { open });
    mask.setYear(1900);
    await flush();
    assert.equal(mask.bake(PARIS), null);
    failing = false;
    mock.timers.tick(59_000);
    assert.equal(mask.bake(PARIS), null);
    mock.timers.tick(1_200);
    let baked;
    for (let tries = 0; tries < 10 && !baked; tries += 1) {
      baked = mask.bake(PARIS);
      await flush();
    }
    assert.deepEqual(row32(baked), [0, 255, 255]);
    mask.dispose();
  } finally {
    console.warn = warn;
    mock.timers.reset();
  }
});

test("urban extents that cannot be read leave every building standing", async () => {
  const mask = createBuiltMask(() => {}, { open: async () => { throw new Error("404"); } });
  mask.setYear(1900);
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(mask.bake(PARIS), undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(mask.bake(PARIS), null);
    assert.equal(mask.bake({ z: 14, x: 1, y: 1, wrap: 0 }), null);
  } finally {
    console.warn = warn;
    mask.dispose();
  }
});
