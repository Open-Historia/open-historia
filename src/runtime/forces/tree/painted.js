/*! Open Historia — forces: the ground tree's painted leaves as a world keeps them, read without a tree © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A region's painted ground is a list of triangles of the ground tree, each
// named by its code and depth (bintree.rs codeOf: a leaf of depth d covers the
// codes [code, code + CELLS[d]) of the finest triangles), in the tree's order,
// each with who holds it. Where no triangle lies, the region's holder in the
// records holds it. Since the triangles of a list never overlap and lie in the
// order of their codes, who holds a place is found by its own code (bintree.rs
// codeAt) and a halving search, with no tree at all: the map, the reports and
// the readers of a world ask so (savedGround).
//
//   the world's tree    world.forces.tree: { v, names, regions: { regionId: { c, h, s } } }
//                       `c` the triangles made small (packCells): each triangle's code as how far it lies past the end
//                       of the one before (0 where they touch), and its depth, as one whole number, (gap x 32 + depth),
//                       written seven bits a byte and the bytes as letters (a URL's Base64); `h` [name, count, ...]: who
//                       holds them, run by run (an index into `names`); `s` the same of the triangles of another
//                       region's leaves the region's border runs through, holding the region's ground in them
//                       (bintree.rs side). (`c` may also be told as the numbers themselves, [gap, depth, ...].)
//   the run's days      world.forces.days: the ground of each region the last run changed, as it stood on the morning
//                       of its first day kept (`from`, with the region's holder in the records then, `b`), and each day
//                       after what that day changed (`d`, a day each: the triangles whose holder changed, a holder's
//                       name each, and `f` [flag, count, ...] run by run, 1 where a pocket closed round it fell),
//                       with `b` where the region's holder in the records changed that day
//
// Pure, the same on every machine, and runs in bare node.

import { forcesCore } from "../core/forcesCoreReady.js";
import { toLat, toLng, toX, toY } from "./project.js";
import { homeLng } from "../globe.js";
import { nameKey } from "../parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// How many of the finest triangles a leaf of each depth is (a leaf of the ground tree, crates/forces-core bintree.rs: the
// finest at depth 30), and the hold of no region (the sea).
export const CELLS = new Float64Array(32);
for (let depth = 30, count = 1; depth >= 0; depth -= 1, count *= 2) CELLS[depth] = count;
export const SEA = 0xffff;
const TOP = CELLS[0];

// ---- what of it is in force ----------------------------------------------------------------------------------------

// Whether a region's kept ground was laid under another holder in the records than it has now: `bases`, the world's
// { regionId: the region's holder in the records when its ground was written }. A region handed over whole in the
// records since is all its new holder's, and what was painted of it is let go.
export const handedOver = (bases, id, holderNow) => isRecord(bases) && typeof bases[id] === "string" && nameKey(bases[id]) !== nameKey(holderNow);
// Of the rows a world keeps of the ground ({ regionId: row }), those still in force: [region, row] in the map's order,
// a region handed over whole since its row was written left out (handedOver). The one door every reader of kept ground
// goes through, the engine's (ground.js readTree) and the map's and the reports' (tree/saved.js), so that none of them
// tells another story of it.
export const rowsInForce = (atlas, holders, rows, bases) => {
  const out = [];
  for (const [id, row] of Object.entries(isRecord(rows) ? rows : {})) {
    const region = atlas.indexOf.get(id);
    if (region === undefined || handedOver(bases, id, holders.holder(region))) continue;
    out.push([region, row]);
  }
  return out.sort((one, other) => one[0] - other[0]);
};

// The letters a list of triangles is written in (a URL's Base64), and each letter's worth.
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const WORTH = new Map([...LETTERS].map((letter, at) => [letter, at]));
// Triangles (their codes and depths, in order) made small: (gap x 32 + depth) each, seven bits to a byte with the
// eighth set where more follow, the bytes three to four letters. Whole numbers and no more: the same on every machine.
export const packCells = (codes, depths) => {
  const bytes = [];
  let end = 0;
  for (let at = 0; at < codes.length; at += 1) {
    let value = (codes[at] - end) * 32 + depths[at];
    end = codes[at] + CELLS[depths[at]];
    while (value >= 128) {
      const low = value % 128;
      bytes.push(low + 128);
      value = (value - low) / 128;
    }
    bytes.push(value);
  }
  let out = "";
  for (let at = 0; at < bytes.length; at += 3) {
    const one = bytes[at];
    const two = at + 1 < bytes.length ? bytes[at + 1] : 0;
    const three = at + 2 < bytes.length ? bytes[at + 2] : 0;
    out += LETTERS[one >> 2] + LETTERS[((one & 3) << 4) | (two >> 4)];
    if (at + 1 < bytes.length) out += LETTERS[((two & 15) << 2) | (three >> 6)];
    if (at + 2 < bytes.length) out += LETTERS[three & 63];
  }
  return out;
};
// ...and read again: [gap, depth, gap, depth, ...]. A letter that is not one of them ends it.
const unpackCells = (text) => {
  const bytes = [];
  let bits = 0;
  let held = 0;
  for (const letter of text) {
    const worth = WORTH.get(letter);
    if (worth === undefined) break;
    held = (held << 6) | worth;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((held >> bits) & 255);
      held &= (1 << bits) - 1;
    }
  }
  const out = [];
  let value = 0;
  let scale = 1;
  for (const byte of bytes) {
    value += (byte % 128) * scale;
    if (byte >= 128) {
      scale *= 128;
      continue;
    }
    const depth = value % 32;
    out.push((value - depth) / 32, depth);
    value = 0;
    scale = 1;
  }
  return out;
};

// A list of triangles read from a world's { c, h } and its names: { codes: [], depths: [], names: [] } in order. A
// triangle out of order, or past what can be, ends it.
export const readCells = (row, names) => {
  const out = { codes: [], depths: [], names: [] };
  const c = typeof row?.c === "string" ? unpackCells(row.c) : list(row?.c);
  const h = list(row?.h);
  let end = 0;
  let run = 0;
  let left = 0;
  for (let at = 0; at + 1 < c.length; at += 2) {
    const gap = Number(c[at]);
    const depth = Number(c[at + 1]);
    if (!(gap >= 0) || !Number.isInteger(depth) || depth < 0 || depth > 30) break;
    const code = end + gap;
    end = code + CELLS[depth];
    while (left <= 0 && run + 1 < h.length) {
      left = Number(h[run + 1]);
      run += 2;
    }
    left -= 1;
    const name = clean(names[Number(h[run - 2])]);
    if (!name) continue;
    out.codes.push(code);
    out.depths.push(depth);
    out.names.push(name);
  }
  return out;
};
// A list of triangles written as a world keeps it ({ c, h }), its names added to `table` (a Map name -> index, and the
// array `names`); null where it is empty.
export const writeCells = (cells, table, names) => {
  if (!cells || cells.codes.length === 0) return null;
  const h = [];
  let last = -1;
  for (let at = 0; at < cells.codes.length; at += 1) {
    const name = cells.names[at];
    let index = table.get(name);
    if (index === undefined) {
      index = names.length;
      names.push(name);
      table.set(name, index);
    }
    if (index === last) h[h.length - 1] += 1;
    else {
      h.push(index, 1);
      last = index;
    }
  }
  return { c: packCells(cells.codes, cells.depths), h };
};
// Run-length flags, one a triangle: [flag, count, ...] read into an array of 0 and 1 as long as `count`.
export const readFlags = (runs, count) => {
  const out = new Uint8Array(count);
  let at = 0;
  const numbers = list(runs);
  for (let run = 0; run + 1 < numbers.length && at < count; run += 2) {
    const flag = Number(numbers[run]) === 1 ? 1 : 0;
    for (let left = Math.max(0, Math.round(Number(numbers[run + 1]) || 0)); left > 0 && at < count; left -= 1) out[at++] = flag;
  }
  return out;
};
export const writeFlags = (flags) => {
  const out = [];
  for (const flag of flags) {
    if (out.length > 0 && out[out.length - 2] === flag) out[out.length - 1] += 1;
    else out.push(flag, 1);
  }
  return out.length === 2 && out[0] === 0 ? null : out;
};

// The triangle of a list holding a code: its index, or -1.
export const cellAt = (cells, code) => {
  let low = 0;
  let high = cells.codes.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const start = cells.codes[middle];
    if (code < start) high = middle - 1;
    else if (code >= start + CELLS[cells.depths[middle]]) low = middle + 1;
    else return middle;
  }
  return -1;
};

// A stretch of codes [from, to) as the fewest whole triangles: [[code, depth], ...] in order. (A triangle of depth d
// starts at a whole number of CELLS[d] within its root.)
export const triangles = (from, to) => {
  const out = [];
  let at = from;
  while (at < to) {
    const root = Math.floor(at / TOP);
    const pos = at - root * TOP;
    let depth = 0;
    while (depth < 30 && (pos % CELLS[depth] !== 0 || at + CELLS[depth] > to || Math.floor((at + CELLS[depth] - 1) / TOP) !== root)) depth += 1;
    out.push([at, depth]);
    at += CELLS[depth];
  }
  return out;
};

// A list with some triangles laid over it ([code, depth, name] each; `base` the holder in the records, whose ground is
// none of the list's): what lay under each is let go, and the triangle is laid where its name is not `base`.
export const laidOver = (cells, over, base = "") => {
  const intervals = [];
  for (let at = 0; at < cells.codes.length; at += 1) intervals.push([cells.codes[at], cells.codes[at] + CELLS[cells.depths[at]], cells.names[at]]);
  const laid = [...over].sort((one, other) => one[0] - other[0]);
  const out = [];
  let index = 0;
  const push = (from, to, name) => {
    for (const [code, depth] of triangles(from, to)) out.push([code, depth, name]);
  };
  let cut = -Infinity;
  for (const [code, depth, name] of laid) {
    const end = code + CELLS[depth];
    // (What lies before it, and the part of one it falls in that lies before it.)
    while (index < intervals.length && intervals[index][1] <= code) {
      const [from, to, held] = intervals[index];
      if (from >= cut) out.push([from, depthOf(from, to), held]);
      else if (to > cut) push(cut, to, held);
      index += 1;
    }
    if (index < intervals.length && intervals[index][0] < code) {
      const [from, , held] = intervals[index];
      push(Math.max(from, cut), code, held);
    }
    if (clean(name) && clean(name).toLowerCase() !== clean(base).toLowerCase()) out.push([code, depth, clean(name)]);
    cut = end;
    while (index < intervals.length && intervals[index][1] <= end) index += 1;
  }
  for (; index < intervals.length; index += 1) {
    const [from, to, held] = intervals[index];
    if (from >= cut) out.push([from, depthOf(from, to), held]);
    else if (to > cut) push(cut, to, held);
  }
  out.sort((one, other) => one[0] - other[0]);
  return { codes: out.map((cell) => cell[0]), depths: out.map((cell) => cell[1]), names: out.map((cell) => cell[2]) };
};
const depthOf = (from, to) => {
  let depth = 0;
  while (CELLS[depth] > to - from) depth += 1;
  return depth;
};

// The code of the place at a longitude and latitude (the engine's core: bintree.rs code_at).
export const codeOfPlace = (lng, lat) => forcesCore().codeAt(toX(homeLng(Number(lng))), toY(Number(lat)));

// What a world keeps of a run's days (ground.js writeDays), read: { first, from: Map regionId -> { base, cells }, each:
// [Map regionId -> { base, cells: [[code, depth, name], ...], fill: Uint8Array }] } (`base` null where the region's
// holder in the records did not change that day), or null.
export const readDays = (days) => {
  if (!days || typeof days !== "object" || !Array.isArray(days.d)) return null;
  const names = list(days.names).map(clean);
  const from = new Map();
  for (const [id, row] of Object.entries(days.from && typeof days.from === "object" ? days.from : {})) from.set(id, { base: clean(names[Number(row?.b)]), cells: readCells(row, names) });
  const each = days.d.map((day) => {
    const out = new Map();
    for (const [id, row] of Object.entries(day && typeof day === "object" ? day : {})) {
      const cells = readCells(row, names);
      out.set(id, {
        base: row?.b === undefined ? null : clean(names[Number(row.b)]),
        cells: cells.codes.map((code, at) => [code, cells.depths[at], cells.names[at]]),
        fill: readFlags(row?.f, cells.codes.length),
      });
    }
    return out;
  });
  return { first: Math.max(0, Math.round(Number(days.first) || 0)), from, each };
};
// Of the regions a run's days changed (readDays), each one's ground as it stood on an evening of the run (`day`: its
// days counted from the run's first, the evening that day ends; -1 the morning it began): Map regionId -> { base,
// cells }. Days before the first kept are the ground the days kept begin from. Each evening worked out is kept with the
// days read (`read.evenings`), and a later one goes on from the latest kept before it: a run played day by day lays
// each day once.
export const groundOfDay = (read, day) => {
  if (!read) return new Map();
  const last = Math.min(read.each.length - 1, Math.floor(day) - read.first);
  read.evenings ??= new Map();
  if (read.evenings.has(last)) return new Map(read.evenings.get(last));
  let start = -1;
  for (const kept of read.evenings.keys()) if (kept < last && kept > start) start = kept;
  const out = new Map(start >= 0 ? read.evenings.get(start) : read.from);
  for (let at = start + 1; at <= last; at += 1) {
    for (const [id, entry] of read.each[at]) {
      const was = out.get(id) ?? { base: entry.base ?? "", cells: { codes: [], depths: [], names: [] } };
      const base = entry.base ?? was.base;
      out.set(id, { base, cells: laidOver(was.cells, entry.cells, base) });
    }
  }
  read.evenings.set(last, new Map(out));
  return out;
};

// The outline of some leaves (codes and depths: [code, depth, ...]) as a MultiPolygon's coordinates in [lng, lat]:
// the edges no two of them share, joined into rings, each hole within the ring round it.
export const outlineOfCells = (cells) => {
  const key = (x, y) => `${x},${y}`;
  const edges = new Map();
  // (Each leaf's triangle, from its code: the engine's core, all at once.)
  const all = forcesCore().cornersOfCodeBatch(cells);
  for (let at = 0; at + 1 < cells.length; at += 2) {
    const c = all.subarray(at * 3, at * 3 + 6);
    const turn = (c[2] - c[0]) * (c[5] - c[1]) - (c[3] - c[1]) * (c[4] - c[0]);
    const corners = turn >= 0 ? c : [c[0], c[1], c[4], c[5], c[2], c[3]];
    for (let side = 0; side < 3; side += 1) {
      const a = key(corners[side * 2], corners[side * 2 + 1]);
      const b = key(corners[((side + 1) % 3) * 2], corners[((side + 1) % 3) * 2 + 1]);
      const back = `${b}|${a}`;
      if (edges.has(back)) edges.delete(back);
      else edges.set(`${a}|${b}`, [a, b]);
    }
  }
  const next = new Map();
  for (const [a, b] of edges.values()) (next.get(a) ?? next.set(a, []).get(a)).push(b);
  const rings = [];
  for (const start of [...next.keys()].sort()) {
    while ((next.get(start) ?? []).length > 0) {
      const ring = [start];
      let at = start;
      for (let guard = 0; guard < 1e7; guard += 1) {
        const out = next.get(at);
        if (!out || out.length === 0) break;
        const to = out.shift();
        if (to === start) break;
        ring.push(to);
        at = to;
      }
      if (ring.length < 3) continue;
      const points = ring.map((text) => text.split(",").map(Number));
      let twice = 0;
      for (let one = 0; one < points.length; one += 1) {
        const [ax, ay] = points[one];
        const [bx, by] = points[(one + 1) % points.length];
        twice += ax * by - bx * ay;
      }
      const lngLat = points.map(([x, y]) => [toLng(x), toLat(y)]);
      lngLat.push(lngLat[0]);
      rings.push({ outer: twice > 0, ring: lngLat, area: Math.abs(twice) });
    }
  }
  const inside = (ring, [px, py]) => {
    let odd = false;
    for (let at = 1; at < ring.length; at += 1) {
      const [xa, ya] = ring[at - 1];
      const [xb, yb] = ring[at];
      if ((ya > py) !== (yb > py) && px < xa + ((py - ya) * (xb - xa)) / (yb - ya)) odd = !odd;
    }
    return odd;
  };
  const polygons = rings.filter((entry) => entry.outer).sort((one, other) => one.area - other.area).map((entry) => [entry.ring]);
  for (const hole of rings.filter((entry) => !entry.outer)) {
    const home = polygons.find((polygon) => inside(polygon[0], hole.ring[0]));
    if (home) home.push(hole.ring);
  }
  return polygons;
};
