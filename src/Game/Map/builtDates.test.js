import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { MASK_SIZE } from "./builtMask.js";
import { GISA_YEARS, bestSourceOn, createDatedMask, gisaCodeOn, gisaFile, openGisa } from "./builtDates.js";

const N = MASK_SIZE;
// Paris's zoom 14 tile (2.3511 to 2.3730°E).
const PARIS = { z: 14, x: 8299, y: 5636, wrap: 0 };

// Bakes, as the map does each time it is told, until known.
const settled = async (mask, tile) => {
  for (let tries = 0; tries < 20; tries += 1) {
    const baked = mask.bake(tile);
    if (baked !== undefined) return baked;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return undefined;
};
const row32 = (mask) => (mask ? [mask[N * 32 + 2], mask[N * 32 + 32], mask[N * 32 + 61]] : mask);

test("GISA's files are named by their north-west corner, and only squares with land have one", () => {
  assert.equal(gisaFile(50, 0), "GISA_v01_1972_2019_50N_0W.tif");
  assert.equal(gisaFile(0, 5), "GISA_v01_1972_2019_0S_5E.tif");
  assert.equal(gisaFile(5, -5), "GISA_v01_1972_2019_5N_5W.tif");
  assert.equal(gisaFile(-30, 150), "GISA_v01_1972_2019_30S_150E.tif");
  // The Pacific, north of the files, and not a corner.
  assert.equal(gisaFile(-40, -140), null);
  assert.equal(gisaFile(85, 0), null);
  assert.equal(gisaFile(50, 2), null);
  // Its years: 1972, 1978, then each from 1985 to 2019; by 2019 every one stands.
  assert.equal(GISA_YEARS.length, 37);
  assert.deepEqual([1900, 1972, 1977, 1978, 1990.5, 2018.9].map(gisaCodeOn), [1, 1, 1, 2, 8, 36]);
  assert.equal(gisaCodeOn(2019), null);
});

test("buildings are left out where the earliest built-up date under them is after the date", async () => {
  // West of 2.36°E built up by 1972, east of it first seen in 2002.
  let read = 0;
  const open = ({ ready }) => {
    let known = false;
    return {
      pixel: 0.0001,
      codeOn: gisaCodeOn,
      sampler: () => {
        if (!known) {
          // Asked again while read: read once.
          if (!read) {
            read += 1;
            setTimeout(() => {
              known = true;
              ready();
            }, 0);
          }
          return undefined;
        }
        return (lng, lat) => (lat > 48.86 ? 0 : lng < 2.36 ? 1 : 20);
      },
    };
  };
  let changed = 0;
  const mask = createDatedMask(() => { changed += 1; }, open);
  assert.equal(mask.setYear(1990), true);
  // Not known yet: all of the tile's left out.
  assert.equal(mask.bake(PARIS), undefined);
  assert.deepEqual(row32(await settled(mask, PARIS)), [0, 255, 255]);
  // The same year: nothing to bake again. Read once, whatever the date.
  assert.equal(mask.setYear(1990.5), false);
  assert.equal(mask.setYear(2002), true);
  assert.equal(mask.bake(PARIS), null);
  assert.equal(mask.setYear(1950), true);
  assert.deepEqual(row32(mask.bake(PARIS)), [0, 255, 255]);
  assert.equal(read, 1);
  // North of 48.86°N none built up: nothing left out, whatever the date.
  assert.equal(await settled(mask, { z: 14, x: 8299, y: 5630, wrap: 0 }), null);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.ok(changed >= 1);
  mask.dispose();
});

test("a square takes the earliest date of the pixels in it", async () => {
  // A pixel of 1985 at each square's west edge, the rest 2010.
  const WEST = (PARIS.x / 2 ** PARIS.z) * 360 - 180;
  const SQUARE = 360 / 2 ** PARIS.z / N;
  const open = () => ({
    pixel: 0.0001,
    codeOn: gisaCodeOn,
    sampler: () => (lng) => ((lng - WEST) % SQUARE < 0.0001 ? 3 : 28),
  });
  const mask = createDatedMask(() => {}, open);
  mask.setYear(2000);
  assert.equal(mask.bake(PARIS), null);
  mask.setYear(1980);
  assert.ok(mask.bake(PARIS).every((value) => value === 255));
  mask.dispose();
});

test("GISA reads the blocks of the files under a tile", async () => {
  // One file's grid of 2 by 2 blocks of 4 pixels, each block holding its own code.
  const opened = [];
  const blocks = [];
  const open = async (name) => {
    opened.push(name);
    return {
      west: 0, north: 50, lngStep: 1.25, latStep: 1.25, width: 4, height: 4, tileWidth: 2, tileHeight: 2,
      block: async (col, row) => {
        blocks.push(`${col}/${row}`);
        return new Uint8Array(4).fill(1 + col + 2 * row);
      },
    };
  };
  let ready = 0;
  const gisa = openGisa({ ready: () => { ready += 1; }, fail: assert.fail }, { open });
  // Its header first, then the blocks under the box.
  assert.equal(gisa.sampler(1, 46, 4, 49), undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(gisa.sampler(1, 46, 4, 49), undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const sample = gisa.sampler(1, 46, 4, 49);
  assert.deepEqual(opened, ["GISA_v01_1972_2019_50N_0W.tif"]);
  assert.deepEqual(blocks.sort(), ["0/0", "0/1", "1/0", "1/1"]);
  assert.deepEqual([sample(1, 49), sample(3, 49), sample(1, 46), sample(3, 46), sample(-1, 46)], [1, 2, 3, 4, 0]);
  assert.ok(ready >= 2);
  gisa.dispose();
});

test("auto takes the finest source that knows the date, and today's buildings past them all", () => {
  assert.deepEqual([-500, 1850, 1971.9].map(bestSourceOn), ["urban-extents", "urban-extents", "urban-extents"]);
  assert.deepEqual([1972, 1999, 2018.9].map(bestSourceOn), ["gisa", "gisa", "gisa"]);
  assert.deepEqual([2019, 2100, null, Number.NaN].map(bestSourceOn), ["modern", "modern", "modern", "modern"]);
});

test("a read that fails leaves all standing for a minute, then is tried again; after three, for good", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const warn = console.warn;
  console.warn = () => {};
  try {
    // Fails until told otherwise, a read a bake.
    let works = false;
    let reads = 0;
    const open = ({ ready, fail }) => ({
      pixel: 0.0001,
      codeOn: gisaCodeOn,
      sampler: () => {
        if (works) return () => 20;
        reads += 1;
        setTimeout(() => fail(new Error("429")), 0);
        return undefined;
      },
    });
    let changed = 0;
    const mask = createDatedMask(() => { changed += 1; }, open);
    mask.setYear(1990);
    assert.equal(mask.bake(PARIS), undefined);
    mock.timers.tick(1);
    // A minute of all standing, nothing asked; then the map is told to bake again.
    assert.equal(mask.bake(PARIS), null);
    mock.timers.tick(59_000);
    assert.equal(mask.bake(PARIS), null);
    assert.equal(reads, 1);
    mock.timers.tick(1_200);
    assert.ok(changed >= 1);
    works = true;
    assert.ok(mask.bake(PARIS).every((value) => value === 255));
    mask.dispose();

    // Three failures in a row: all stand from then on.
    works = false;
    const given = createDatedMask(() => {}, open);
    given.setYear(1990);
    for (let tries = 0; tries < 3; tries += 1) {
      given.bake({ ...PARIS, x: PARIS.x + tries });
      mock.timers.tick(61_000);
    }
    works = true;
    assert.equal(given.bake({ ...PARIS, x: PARIS.x + 5 }), null);
    given.dispose();
  } finally {
    console.warn = warn;
    mock.timers.reset();
  }
});

