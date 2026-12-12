// Where today's buildings were not standing yet on a date (BuildingLayers.jsx), from a map of when
// each patch of ground was first seen built up, read straight from where it is published, a block at
// a time: GISA (Huang et al. 2021, CC BY 4.0), 30 m, 1972, 1978 and each year from 1985 to 2019.
// Each square of a tile's mask takes the earliest date of the pixels in it, and its buildings are
// left out while the date is before it. Ground never seen built up keeps its buildings, and so does
// ground built up by 1972: it does not tell how long it stood before. Global Urban Extents, by whole
// 1 km squares, is builtMask.js.
import { MASK_SIZE, createPause } from "./builtMask.js";

// Tiles' first dates kept, 4 KB each.
const TILES_KEPT = 512;
// The finest pixels sampled across a square of the mask, each way.
const MAX_SAMPLES = 8;

// A cache of blocks read at most `atOnce` at a time: get(key, read) is the block, or undefined while
// it is read (`ready` is called once some came in). A read that fails calls `fail` and is forgotten,
// to be tried again when next asked.
const createBlocks = ({ kept, atOnce, ready, fail }) => {
  const blocks = new Map();
  const waiting = [];
  let reading = 0;
  let gone = false;
  const next = () => {
    while (!gone && reading < atOnce && waiting.length) {
      const { key, read } = waiting.shift();
      reading += 1;
      Promise.resolve()
        .then(read)
        .then((block) => {
          if (!gone) blocks.set(key, block);
        }, (error) => {
          blocks.delete(key);
          fail(error);
        })
        .finally(() => {
          reading -= 1;
          for (const [old, block] of blocks) {
            if (blocks.size <= kept) break;
            if (block !== undefined) blocks.delete(old);
          }
          if (!gone) ready();
          next();
        });
    }
  };
  return {
    get: (key, read) => {
      if (!blocks.has(key)) {
        blocks.set(key, undefined);
        waiting.push({ key, read });
        next();
        return undefined;
      }
      const block = blocks.get(key);
      if (block !== undefined) {
        blocks.delete(key);
        blocks.set(key, block);
      }
      return block;
    },
    dispose: () => {
      gone = true;
      waiting.length = 0;
      blocks.clear();
    },
  };
};

// The mask (Map#setFillExtrusionMask) from a dataset made by open({ ready, fail }) (openGisa):
// - codeOn(date): the last code standing on a decimal year, or null when every one does;
// - pixel: its pixels' size in degrees;
// - sampler(west, south, east, north): (lng, lat) -> code (0: never built up), or undefined while
//   the blocks under the box are read (it calls ready when some come in).
// `changed` is called when blocks came in, so the map bakes again.
export const createDatedMask = (changed, open) => {
  const tiles = new Map();
  let limit = null;
  let gone = false;
  let told = 0;
  const tell = () => {
    if (told || gone) return;
    told = setTimeout(() => {
      told = 0;
      if (!gone) changed();
    }, 120);
  };
  const pause = createPause(tell, "When places were built up");
  const ready = () => {
    pause.ready();
    tell();
  };
  const dataset = open({ ready, fail: pause.fail });

  // Each square's earliest code, or null when none of the tile was ever built up; undefined while read.
  const firstCodes = (z, x, y) => {
    const scale = 2 ** z;
    const lngOf = (u) => (u / scale) * 360 - 180;
    const latOf = (v) => Math.atan(Math.sinh(Math.PI - (2 * Math.PI * v) / scale)) * (180 / Math.PI);
    const sample = dataset.sampler(lngOf(x), latOf(y + 1), lngOf(x + 1), latOf(y));
    if (sample === undefined) return undefined;
    // The points sampled in each column and row of squares: about one a pixel.
    const across = (from, to) => {
      const count = Math.min(MAX_SAMPLES, Math.max(1, Math.ceil(Math.abs(to - from) / dataset.pixel)));
      return Array.from({ length: count }, (_, k) => from + ((to - from) * (k + 0.5)) / count);
    };
    const lngs = Array.from({ length: MASK_SIZE }, (_, i) => across(lngOf(x + i / MASK_SIZE), lngOf(x + (i + 1) / MASK_SIZE)));
    const lats = Array.from({ length: MASK_SIZE }, (_, j) => across(latOf(y + j / MASK_SIZE), latOf(y + (j + 1) / MASK_SIZE)));
    const codes = new Uint8Array(MASK_SIZE * MASK_SIZE);
    let any = false;
    for (let j = 0; j < MASK_SIZE; j += 1) {
      for (let i = 0; i < MASK_SIZE; i += 1) {
        let first = 0;
        for (const lat of lats[j]) {
          for (const lng of lngs[i]) {
            const code = sample(lng, lat);
            if (code > 0 && (first === 0 || code < first)) first = code;
          }
        }
        codes[j * MASK_SIZE + i] = first;
        if (first) any = true;
      }
    }
    return any ? codes : null;
  };

  return {
    bake: ({ z, x, y }) => {
      if (limit === null || pause.paused()) return null;
      const key = `${z}/${x}/${y}`;
      let codes = tiles.get(key);
      if (codes === undefined) {
        codes = firstCodes(z, x, y);
        if (codes === undefined) return undefined;
        tiles.set(key, codes);
        while (tiles.size > TILES_KEPT) tiles.delete(tiles.keys().next().value);
      } else {
        tiles.delete(key);
        tiles.set(key, codes);
      }
      if (codes === null) return null;
      const mask = new Uint8Array(MASK_SIZE * MASK_SIZE);
      let any = false;
      for (let k = 0; k < mask.length; k += 1) {
        if (codes[k] <= limit) continue;
        mask[k] = 255;
        any = true;
      }
      return any ? mask : null;
    },
    // Says whether what is shown changes.
    setYear: (value) => {
      const date = typeof value === "number" ? value : Number.parseFloat(value);
      const was = limit;
      limit = Number.isFinite(date) ? dataset.codeOn(date) : null;
      return limit !== was;
    },
    dispose: () => {
      gone = true;
      clearTimeout(told);
      pause.dispose();
      dataset.dispose?.();
    },
  };
};

// ---- GISA: a GeoTIFF for each 5° square with land, on Zenodo.

const GISA_FILES = "https://zenodo.org/api/records/5136330/files/";
// The years of codes 1 to 37.
export const GISA_YEARS = Object.freeze([1972, 1978, ...Array.from({ length: 35 }, (_, k) => 1985 + k)]);
// Which 5° squares have a file: a row for each northern edge from 75°N to 55°S, a bit for each
// western edge from 180°W (bit 0) eastward, in hexadecimal.
const GISA_SQUARES = [
  "ffffffff80007ffff9", "ffffffffc000ffffff", "fffffffff801ffffff", "7ffffffffe01fffffe", "fdfffffffe01fffe1e",
  "0ffffffffc03fffc00", "03fffffffc01fff800", "01fffffffce03ff800", "01fffffffd001ff800", "017fffffff001ff000",
  "057fffffff003ff018", "001ffcffff00ffe030", "003bdc7fff01fe0000", "003fdc7ffe03fc0000", "007f803fec07fe0000",
  "01ff801fe03ffe0000", "01ff001fc03ff80000", "03f800ffc01ff00000", "07f801ffc01ff00000", "0ffc00bfc04fe00000",
  "07fc0037c007f84000", "4ffc00078003f80000", "c78800000003e00000", "e30000000000f00000", "e00000000000700000",
  "280000000000f00000", "080000000000e00000",
];
// Read at most these at once: Zenodo answers a guest some dozens a minute.
const GISA_READS = 3;
// Blocks kept, 64 KB each unpacked.
const GISA_BLOCKS_KEPT = 64;
// Files kept open, and how each is read: in pieces of 256 KB, 16 kept (some 300 of its blocks in a
// piece, a few pieces to a city). Smaller pieces had a view ask Zenodo some 70 times, past its limit.
const GISA_FILES_KEPT = 4;
const GISA_PIECE = 256 * 1024;
const GISA_PIECES_KEPT = 16;

// The file of the 5° square whose north-west corner is at north, west; null where there is none.
export const gisaFile = (north, west) => {
  const row = GISA_SQUARES[(75 - north) / 5];
  const bit = (west + 180) / 5;
  if (!row || !Number.isInteger(bit) || bit < 0 || bit > 71) return null;
  if (!((Number.parseInt(row[17 - (bit >> 2)], 16) >> (bit & 3)) & 1)) return null;
  return `GISA_v01_1972_2019_${Math.abs(north)}${north > 0 ? "N" : "S"}_${Math.abs(west)}${west > 0 ? "E" : "W"}.tif`;
};

// Code k is first seen in GISA_YEARS[k - 1]; 1, by 1972, always stands.
export const gisaCodeOn = (date) => {
  if (date >= GISA_YEARS.at(-1)) return null;
  let code = 1;
  while (code < GISA_YEARS.length && GISA_YEARS[code] <= date) code += 1;
  return code;
};

export const openGisa = ({ ready, fail }, { open } = {}) => {
  const files = new Map();
  const blocks = createBlocks({ kept: GISA_BLOCKS_KEPT, atOnce: GISA_READS, ready, fail });
  let gone = false;
  const openFile = open ?? (async (name) => {
    const { fromUrl } = await import("geotiff");
    const tiff = await fromUrl(`${GISA_FILES}${name}/content`, { allowFullFile: false, blockSize: GISA_PIECE, cacheSize: GISA_PIECES_KEPT });
    const image = await tiff.getImage();
    if (!image.isTiled || image.getBitsPerSample() !== 8 || image.getSamplesPerPixel() !== 1) throw new Error(`GISA ${name} is not as published`);
    // Where each block is, read whole now (in the first piece) rather than looked up a block at a time.
    await Promise.all([image.fileDirectory.loadValue("TileOffsets"), image.fileDirectory.loadValue("TileByteCounts")]);
    const [west, north] = image.getOrigin();
    const [lngStep, latStep] = image.getResolution();
    const tileWidth = image.getTileWidth();
    const tileHeight = image.getTileHeight();
    const width = image.getWidth();
    const height = image.getHeight();
    return {
      west, north, lngStep, latStep: -latStep, width, height, tileWidth, tileHeight,
      // A block, its full size even at the file's edge.
      block: async (col, row) => {
        const window = [col * tileWidth, row * tileHeight, Math.min(width, (col + 1) * tileWidth), Math.min(height, (row + 1) * tileHeight)];
        const [values] = await image.readRasters({ window, samples: [0] });
        const across = window[2] - window[0];
        if (across === tileWidth) return new Uint8Array(values.buffer, values.byteOffset, values.length);
        const padded = new Uint8Array(tileWidth * tileHeight);
        for (let line = 0; line < window[3] - window[1]; line += 1) padded.set(values.subarray(line * across, (line + 1) * across), line * tileWidth);
        return padded;
      },
    };
  });
  // A file's grid, or undefined while its header is read; a failed one is tried again when next asked.
  const fileOf = (name) => {
    if (!files.has(name)) {
      files.set(name, undefined);
      openFile(name).then((grid) => {
        if (gone || !files.has(name)) return;
        files.set(name, grid);
        for (const [old, open] of files) {
          if (files.size <= GISA_FILES_KEPT) break;
          if (open !== undefined && old !== name) files.delete(old);
        }
        ready();
      }, (error) => {
        files.delete(name);
        fail(error);
      });
      return undefined;
    }
    const grid = files.get(name);
    if (grid !== undefined) {
      files.delete(name);
      files.set(name, grid);
    }
    return grid;
  };

  return {
    pixel: 0.000269,
    codeOn: gisaCodeOn,
    sampler: (west, south, east, north) => {
      const parts = [];
      let known = true;
      // The squares under the box: each holds (top - 5, top] by [left, left + 5).
      for (let top = Math.ceil(north / 5) * 5; top >= south; top -= 5) {
        for (let left = Math.floor(west / 5) * 5; left <= east; left += 5) {
          const name = gisaFile(top, left);
          if (!name) continue;
          const grid = fileOf(name);
          if (!grid) {
            known = false;
            continue;
          }
          // The blocks of the file under the box.
          const colOf = (lng) => Math.floor((lng - grid.west) / grid.lngStep);
          const rowOf = (lat) => Math.floor((grid.north - lat) / grid.latStep);
          const fromCol = Math.max(0, colOf(Math.max(west, left)));
          const toCol = Math.min(grid.width - 1, colOf(Math.min(east, left + 5)));
          const fromRow = Math.max(0, rowOf(Math.min(north, top)));
          const toRow = Math.min(grid.height - 1, rowOf(Math.max(south, top - 5)));
          if (fromCol > toCol || fromRow > toRow) continue;
          const part = { top, left, grid, colOf, rowOf, blocks: new Map() };
          for (let row = Math.floor(fromRow / grid.tileHeight); row <= Math.floor(toRow / grid.tileHeight); row += 1) {
            for (let col = Math.floor(fromCol / grid.tileWidth); col <= Math.floor(toCol / grid.tileWidth); col += 1) {
              const values = blocks.get(`${name}/${col}/${row}`, () => grid.block(col, row));
              if (values === undefined) known = false;
              part.blocks.set(`${col}/${row}`, values);
            }
          }
          parts.push(part);
        }
      }
      if (!known) return undefined;
      return (lng, lat) => {
        for (const { top, left, grid, colOf, rowOf, blocks: under } of parts) {
          if (lng < left || lng >= left + 5 || lat > top || lat <= top - 5) continue;
          const col = colOf(lng);
          const row = rowOf(lat);
          const values = under.get(`${Math.floor(col / grid.tileWidth)}/${Math.floor(row / grid.tileHeight)}`);
          return values ? values[(row % grid.tileHeight) * grid.tileWidth + (col % grid.tileWidth)] : 0;
        }
        return 0;
      };
    },
    dispose: () => {
      gone = true;
      blocks.dispose();
    },
  };
};

// ---- Auto: the finest that knows the date.

// The source the "auto" choice uses on a decimal year: Global Urban Extents before GISA's first year,
// then GISA; past its last (and for no date), today's buildings, all standing, with nothing to read.
export const bestSourceOn = (date) => {
  if (date === null || !Number.isFinite(date)) return "modern";
  if (date < GISA_YEARS[0]) return "urban-extents";
  if (date < GISA_YEARS.at(-1)) return "gisa";
  return "modern";
};

