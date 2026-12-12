// Where today's buildings were not standing yet on a date (BuildingLayers.jsx), from Li et al. 2021's
// global urban extents: for each 1 km square, whether it was urban, each decade from 1870 to 1990 and
// each year from 1992 to 2013 (and modelled from 2020 to 2100, not read). Read straight from where
// they are published (figshare), a region of the file at a time; nothing of them is hosted with the game.
// A building is left out when its square is urban in 2013, the last year seen from space, but was not
// yet on the date: squares never urban (villages, farms) keep theirs. The model's 2020 is not the
// measure: it leaves out whole districts 2013 has (Dubai Marina). The fork leaves out each building
// whose centre is on such a square (Map#setFillExtrusionMask).
// Texels a side of a tile's mask: the fork's MASK_MAP_SIZE.
export const MASK_SIZE = 64;
// After a failed read all stand this long, and after this many in a row for good.
export const PAUSE_MS = 60_000;
export const GIVE_UP_AFTER = 3;

// A read that fails (offline, or too much asked of the host at once) leaves every building standing
// for a while rather than none, then reads are tried again (`tell` has the map bake again); after a
// few failures in a row, for good. `what` names the data in the warning.
export const createPause = (tell, what) => {
  let failures = 0;
  let pausedUntil = 0;
  let resume = 0;
  return {
    fail: (error) => {
      if (Date.now() < pausedUntil || failures >= GIVE_UP_AFTER) return;
      failures += 1;
      console.warn(`${what} could not be read; all buildings stand${failures < GIVE_UP_AFTER ? " for now" : ""}.`, error);
      pausedUntil = Date.now() + PAUSE_MS;
      clearTimeout(resume);
      if (failures < GIVE_UP_AFTER) resume = setTimeout(tell, PAUSE_MS);
      tell();
    },
    // A read that worked, past a pause: the count starts again.
    ready: () => {
      if (Date.now() >= pausedUntil) failures = 0;
    },
    paused: () => failures >= GIVE_UP_AFTER || Date.now() < pausedUntil,
    dispose: () => clearTimeout(resume),
  };
};
// Regions kept, some 0.9 MB each (a bit a square).
const REGIONS_KEPT = 12;
// Masks kept to show while a new period's regions come in, 4 KB each.
const MASKS_KEPT = 256;
// Regions read at once.
const READS_AT_ONCE = 4;
// How geotiff.js reads a file: in pieces of 64 KB, this many kept (the regions are kept unpacked
// here), enough to keep the pieces of its block index. Without a piece size it caches nothing, and
// each block's place in the file was asked for on its own.
const PIECE = 64 * 1024;
const PIECES_KEPT = 64;

// The files, by period (figshare article 9696218, version 1).
export const URBAN_FILES = Object.freeze({
  1870: 17372108, 1880: 17372111, 1890: 17372114, 1900: 17372117, 1910: 17372120, 1920: 17372123,
  1930: 17372126, 1940: 17372129, 1950: 17372132, 1960: 17372135, 1970: 17372138, 1980: 17372141,
  1990: 17372144, 1992: 17372201, 1993: 17372204, 1994: 17372207, 1995: 17372210, 1996: 17372147,
  1997: 17372150, 1998: 17372153, 1999: 17372156, 2000: 17372159, 2001: 17372162, 2002: 17372165,
  2003: 17372168, 2004: 17372171, 2005: 17372174, 2006: 17372177, 2007: 17372180, 2008: 17372183,
  2009: 17372186, 2010: 17372189, 2011: 17372192, 2012: 17372195, 2013: 17372198,
});
export const URBAN_LAST = 2013;
const PERIODS = Object.keys(URBAN_FILES).map(Number).filter((year) => year < URBAN_LAST).sort((a, b) => a - b);
export const urbanFileUrl = (file) => `https://ndownloader.figshare.com/files/${file}`;

// The period a date is shown by: the last before it (the first for any date before it), or null from
// 2013 on, when every building stands.
export const periodOn = (year) => {
  const date = typeof year === "number" ? year : Number.parseFloat(year);
  if (!Number.isFinite(date) || date >= URBAN_LAST) return null;
  let period = PERIODS[0];
  for (const each of PERIODS) if (each <= date) period = each;
  return period;
};

// A region's squares (a block of the file, PackBits as published) as a bit each, set where urban
// (1); null when none are. Runs of 0 are skipped, so it costs about the bytes read.
export const urbanBits = (packed, squares) => {
  const bits = new Uint8Array(Math.ceil(squares / 8));
  let any = false;
  let at = 0;
  let square = 0;
  while (at < packed.length && square < squares) {
    const head = packed[at++];
    if (head < 128) {
      // The next head + 1 bytes as they are.
      for (let k = 0; k <= head && square < squares; k += 1, square += 1) {
        if (packed[at + k] === 1) {
          bits[square >> 3] |= 1 << (square & 7);
          any = true;
        }
      }
      at += head + 1;
    } else if (head > 128) {
      // The next byte, 257 - head times.
      const run = 257 - head;
      if (packed[at] === 1) {
        for (let k = 0; k < run && square + k < squares; k += 1) bits[(square + k) >> 3] |= 1 << ((square + k) & 7);
        any = true;
      }
      at += 1;
      square += run;
    }
  }
  return any ? bits : null;
};

const isSet = (bits, square) => bits !== null && (bits[square >> 3] & (1 << (square & 7))) !== 0;

const RAD = Math.PI / 180;
// For each texel of a web map tile (row 0 its top), the region of the grid its centre is on and its
// square there; -1 off the grid (it ends at 75°N and 65°S).
const texelSquares = (grid, z, x, y) => {
  const [ox, oy] = grid.origin;
  const [rx, ry] = grid.resolution;
  const across = Math.ceil(grid.width / grid.tileWidth);
  const scale = 2 ** z;
  const regions = new Int32Array(MASK_SIZE * MASK_SIZE).fill(-1);
  const squares = new Int32Array(MASK_SIZE * MASK_SIZE);
  for (let j = 0; j < MASK_SIZE; j += 1) {
    const n = Math.PI - (2 * Math.PI * (y + (j + 0.5) / MASK_SIZE)) / scale;
    const row = Math.floor((Math.atan(Math.sinh(n)) / RAD - oy) / ry);
    if (row < 0 || row >= grid.height) continue;
    for (let i = 0; i < MASK_SIZE; i += 1) {
      const col = Math.floor((((x + (i + 0.5) / MASK_SIZE) / scale) * 360 - 180 - ox) / rx);
      if (col < 0 || col >= grid.width) continue;
      const tx = Math.floor(col / grid.tileWidth);
      const ty = Math.floor(row / grid.tileHeight);
      regions[j * MASK_SIZE + i] = ty * across + tx;
      squares[j * MASK_SIZE + i] = (row - ty * grid.tileHeight) * grid.tileWidth + (col - tx * grid.tileWidth);
    }
  }
  return { regions, squares, across };
};

// geotiff.js hands a block over as it was read; urbanBits unpacks it.
const AS_READ = { decode: async (...args) => args[args.length - 1] };
const PACKBITS = 32773;
// A file's grid: { origin, resolution, width, height, tileWidth, tileHeight, region(tx, ty) -> bits }.
const openFile = async (file) => {
  // (Loaded only for a scenario that asks for building dates.)
  const { fromUrl } = await import("geotiff");
  const tiff = await fromUrl(urbanFileUrl(file), { allowFullFile: false, blockSize: PIECE, cacheSize: PIECES_KEPT });
  const image = await tiff.getImage();
  const directory = image.fileDirectory;
  const compression = typeof directory.getValue === "function" ? directory.getValue("Compression") : directory.Compression;
  if (compression !== PACKBITS || !image.isTiled) throw new Error(`Urban extents file ${file} is not as published`);
  const [ox, oy] = image.getOrigin();
  const [rx, ry] = image.getResolution();
  const tileWidth = image.getTileWidth();
  const tileHeight = image.getTileHeight();
  return {
    origin: [ox, oy],
    resolution: [rx, ry],
    width: image.getWidth(),
    height: image.getHeight(),
    tileWidth,
    tileHeight,
    region: async (tx, ty) => {
      const { data } = await image.getTileOrStrip(tx, ty, 0, AS_READ);
      return urbanBits(new Uint8Array(data), tileWidth * tileHeight);
    },
  };
};

// The fork's mask (Map#setFillExtrusionMask): bake answers for a tile once the regions it is on are
// read (until then, the last answer it gave there, or all left out); `changed` is called when some
// came in, so the map bakes again. setYear sets the date, and says whether what is shown changes.
export const createBuiltMask = (changed, { open = openFile } = {}) => {
  const files = new Map();
  const regions = new Map();
  const masks = new Map();
  const waiting = [];
  let reading = 0;
  let period = null;
  let gone = false;
  let told = 0;
  const tell = () => {
    if (told || gone) return;
    told = setTimeout(() => {
      told = 0;
      if (!gone) changed();
    }, 120);
  };
  const pause = createPause(tell, "The urban extents");
  const gridOf = (file) => {
    if (!files.has(file)) {
      files.set(file, undefined);
      open(file).then((grid) => {
        // (Unless let go while it opened.)
        if (files.has(file)) files.set(file, grid);
        pause.ready();
        tell();
      }, (error) => {
        // Opened again when next asked.
        if (files.get(file) === undefined) files.delete(file);
        pause.fail(error);
      });
    }
    return files.get(file);
  };
  const next = () => {
    while (reading < READS_AT_ONCE && waiting.length) {
      const { key, grid, tx, ty } = waiting.shift();
      reading += 1;
      grid.region(tx, ty)
        .then((bits) => {
          regions.set(key, bits);
          pause.ready();
        }, (error) => {
          // Read again when next asked.
          regions.delete(key);
          pause.fail(error);
        })
        .finally(() => {
          reading -= 1;
          for (const [old, bits] of regions) {
            if (regions.size <= REGIONS_KEPT) break;
            if (bits !== undefined) regions.delete(old);
          }
          tell();
          next();
        });
    }
  };
  // A region's bits: undefined until read.
  const regionOf = (file, grid, index, across) => {
    const key = `${file}/${index}`;
    if (!regions.has(key)) {
      regions.set(key, undefined);
      waiting.push({ key, file, grid, tx: index % across, ty: Math.floor(index / across) });
      next();
      return undefined;
    }
    const bits = regions.get(key);
    if (bits !== undefined) {
      regions.delete(key);
      regions.set(key, bits);
    }
    return bits;
  };
  // A tile's mask, or undefined until its regions are read.
  const maskOf = (z, x, y) => {
    const today = gridOf(URBAN_FILES[URBAN_LAST]);
    const then = gridOf(URBAN_FILES[period]);
    if (!today || !then) return undefined;
    // Every period is published on one grid, in the same blocks.
    if (then.width !== today.width || then.height !== today.height || then.tileWidth !== today.tileWidth || then.tileHeight !== today.tileHeight) {
      pause.fail(new Error(`Urban extents of ${period} are on another grid than ${URBAN_LAST}'s`));
      return null;
    }
    const { regions: on, squares, across } = texelSquares(today, z, x, y);
    const now = new Map();
    const before = new Map();
    let ready = true;
    for (const index of on) {
      if (index < 0 || now.has(index)) continue;
      now.set(index, regionOf(URBAN_FILES[URBAN_LAST], today, index, across));
      before.set(index, regionOf(URBAN_FILES[period], then, index, across));
      if (now.get(index) === undefined || before.get(index) === undefined) ready = false;
    }
    if (!ready) return undefined;
    const mask = new Uint8Array(MASK_SIZE * MASK_SIZE);
    let any = false;
    for (let k = 0; k < mask.length; k += 1) {
      const index = on[k];
      if (index < 0 || !isSet(now.get(index), squares[k]) || isSet(before.get(index), squares[k])) continue;
      mask[k] = 255;
      any = true;
    }
    return any ? mask : null;
  };
  return {
    bake: ({ z, x, y }) => {
      if (period === null || pause.paused()) return null;
      const key = `${z}/${x}/${y}`;
      const mask = maskOf(z, x, y);
      if (mask === undefined) return masks.get(key);
      masks.delete(key);
      masks.set(key, mask);
      while (masks.size > MASKS_KEPT) masks.delete(masks.keys().next().value);
      return mask;
    },
    setYear: (value) => {
      const was = period;
      period = periodOn(value);
      if (period === was) return false;
      // Other periods' files and the reads queued from them let go: a long game passes through many.
      const kept = new Set([URBAN_FILES[URBAN_LAST], URBAN_FILES[period]]);
      for (const file of [...files.keys()]) if (!kept.has(file)) files.delete(file);
      for (let k = waiting.length - 1; k >= 0; k -= 1) {
        if (kept.has(waiting[k].file)) continue;
        regions.delete(waiting[k].key);
        waiting.splice(k, 1);
      }
      // Opened now, not when next drawn.
      if (period !== null && !gone) {
        gridOf(URBAN_FILES[URBAN_LAST]);
        gridOf(URBAN_FILES[period]);
      }
      return true;
    },
    dispose: () => {
      gone = true;
      clearTimeout(told);
      pause.dispose();
    },
  };
};
