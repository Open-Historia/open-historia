/*! Open Historia — forces: the ground as worlds kept it before the ground tree, read once to be converted © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Before the ground tree (ground.js), a world kept the ground troops had taken
// as records laid over each region's holder in the records (world.forces.claims,
// { regionId: [row, ...] }, oldest first):
//
//   a band       [owner, lngA, latA, lngB, latB, km, day, ...more corners]: what
//                it covers (the way between its two ends, or the shape its
//                corners make) and so many kilometres round it
//   a fill       [taker, "fill", day, [from...], [lng, lat, ...places], shape?]:
//                ground a ring closed round, holding the region's places it
//                took and, between them, what lies within its outline (or,
//                with none, what lies nearer them than any other place its old
//                holders held)
//   a part       [owner, "part", day, shape]: a settled holder's ground
//   a day        [holder, "day", day, packed shape, odd, ways]: a day's strokes
//                laid down, holding the region's places within its outline but
//                for those it names (`odd`), and between them what lies within it
//
// A place was held by the newest record that held it, else by the region's holder
// in the records; a region handed over whole in the records since its records were
// laid (`bases`) was all its new holder's. Here such a world is read once, just as
// it was, so its ground can be laid into the tree (ground.js convertRecords): who
// holds a place (holderAt), and each of a region's own places as the old engine
// measured it (holderOfPlace: a day's `odd` places, a fill's places taken), where
// the records' edges run (edgeIn), and the regions with records (regions).
// Nothing here is written or changed.
//
// Pure, the same on every machine, and runs in bare node.

import { samplesOf } from "./atlas.js";
import { forcesCore } from "./core/forcesCoreReady.js";
import { worldOf } from "./core/worlds.js";
import { nameKey } from "./parties.js";
import { handedOver } from "./tree/painted.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// An outline as a world made it small (a day's taking): each ring of each polygon as whole numbers, [lng, lat, dLng,
// dLat, ...] in hundred-thousandths of a degree, the first corner as it is and each after it as the change from the
// one before, the ring's closing corner left off. Written out again: a MultiPolygon's coordinates, each ring closed.
const PACK_PER_DEGREE = 1e5;
const unpackOutline = (packed) => {
  const out = [];
  for (const polygon of list(packed)) {
    const rings = [];
    for (const numbers of list(polygon)) {
      const ring = [];
      let x = 0;
      let y = 0;
      let whole = Array.isArray(numbers) && numbers.length >= 6 && numbers.length % 2 === 0;
      for (let at = 0; whole && at < numbers.length; at += 2) {
        const dx = Number(numbers[at]);
        const dy = Number(numbers[at + 1]);
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) whole = false;
        x += dx;
        y += dy;
        ring.push([x / PACK_PER_DEGREE, y / PACK_PER_DEGREE]);
      }
      if (!whole || Math.abs(ring[0][1]) > 90) {
        if (rings.length === 0) break;
        continue;
      }
      ring.push([ring[0][0], ring[0][1]]);
      rings.push(ring);
    }
    if (rings.length > 0) out.push(rings);
  }
  return out;
};

// An outline's rings as the core reads them: [rings, then of each: how many numbers, lng, lat, ...].
const pushRings = (out, shape) => {
  const rings = [];
  for (const polygon of list(shape)) for (const ring of list(polygon)) rings.push(list(ring));
  out.push(rings.length);
  for (const ring of rings) {
    out.push(ring.length * 2);
    for (const point of ring) out.push(Number(point?.[0]), Number(point?.[1]));
  }
};

// A world's old records as the core reads them (crates/forces-core/src/old.rs OldGround::read), owners as numbers
// (`ownerOf(name)`): each region's that counts (on the map, and not handed over whole in the records since its records
// were laid), with its places (atlas.js samplesOf), its measure and its rows, oldest first, those of nothing left out.
export const packOldGround = (atlas, holders, stored, ownerOf) => {
  const bases = stored?.bases && typeof stored.bases === "object" ? stored.bases : null;
  const regions = [];
  for (const [id, rows] of Object.entries(stored?.claims && typeof stored.claims === "object" ? stored.claims : {})) {
    const region = atlas.indexOf.get(id);
    if (region === undefined) continue;
    // (Handed over whole in the records since its ground was laid: all of it is its new holder's.)
    if (handedOver(bases, id, holders.holder(region))) continue;
    const record = atlas.regions[region];
    const places = samplesOf(atlas, region);
    const out = [region, record.kx, record.ky, record.areaKm2, places.length, ...places];
    const counted = [];
    let rowCount = 0;
    for (const row of list(rows)) {
      const owner = clean(row?.[0]);
      if (!owner) continue;
      const o = ownerOf(owner);
      if (row?.[1] === "part") {
        if (Array.isArray(row?.[3]) && row[3].length > 0) {
          counted.push(1, o);
          pushRings(counted, row[3]);
          rowCount += 1;
        }
        continue;
      }
      if (row?.[1] === "day") {
        const shape = unpackOutline(row?.[3]);
        const odd = [...new Set(list(row?.[4]).map(Number).filter((place) => Number.isInteger(place) && place >= 0 && place < places.length / 2))];
        if (shape.length === 0 && odd.length === 0) continue;
        counted.push(2, o);
        pushRings(counted, shape);
        counted.push(odd.length, ...odd);
        rowCount += 1;
        continue;
      }
      if (row?.[1] === "fill") {
        const from = [...new Set(list(row?.[3]).map(clean).filter(Boolean).map(ownerOf))];
        const at = list(row?.[4]).map(Number);
        const pairs = [];
        for (let index = 0; index + 1 < at.length; index += 2) if (Number.isFinite(at[index]) && Number.isFinite(at[index + 1])) pairs.push(at[index], at[index + 1]);
        const shape = Array.isArray(row?.[5]) && row[5].length > 0 ? row[5] : null;
        counted.push(3, o, from.length, ...from, pairs.length, ...pairs, shape ? 1 : 0);
        if (shape) pushRings(counted, shape);
        rowCount += 1;
        continue;
      }
      const numbers = list(row).slice(1, 7).map(Number);
      if (numbers.length < 6 || !numbers.every(Number.isFinite) || !(numbers[4] > 0)) continue;
      const more = list(row).slice(7).map(Number);
      const shaped = more.length >= 2 && more.length % 2 === 0 && more.every(Number.isFinite);
      counted.push(0, o, numbers[0], numbers[1], numbers[2], numbers[3], numbers[4], shaped ? more.length : 0, ...(shaped ? more : []));
      rowCount += 1;
    }
    regions.push(out, rowCount, counted);
  }
  const numbers = [regions.length / 3];
  for (let at = 0; at < regions.length; at += 3) numbers.push(...regions[at], regions[at + 1], ...regions[at + 2]);
  return Float64Array.from(numbers);
};
// A world's old ground, read by the core. { holderAt(lng, lat, region?), holderOfPlace(region, place), regions(), core }: who holds
// a place ("" in the sea), and the regions with records, in the map's order.
export const readOldGround = (atlas, holders, stored = {}) => {
  const names = [""];
  const keys = new Map();
  const ownerOf = (name) => {
    const key = nameKey(name);
    if (!key) return 0;
    let owner = keys.get(key);
    if (owner === undefined) {
      owner = names.length;
      names.push(clean(name));
      keys.set(key, owner);
    }
    return owner;
  };
  forcesCore();
  const core = worldOf(atlas).oldGround(packOldGround(atlas, holders, stored, ownerOf));
  const reader = {
    holderAt: (lng, lat, region = atlas.regionAt(lng, lat)) => {
      if (region < 0) return "";
      const base = holders.holder(region);
      const owner = core.holderAt(Number(lng), Number(lat), region, ownerOf(base));
      return owner === ownerOf(base) ? base : names[owner];
    },
    // Who held one of a region's own places (atlas.js samplesOf: its index), as the old engine measured it there.
    holderOfPlace: (region, place) => {
      const base = holders.holder(region);
      const owner = core.holderOfPlace(region, place, ownerOf(base));
      return owner === ownerOf(base) ? base : names[owner];
    },
    regions: () => core.regions(),
    core,
  };
  // (The core's reading let go when nothing points at it any more.)
  letGo?.register(reader, core.free);
  return reader;
};
const letGo = typeof FinalizationRegistry === "function" ? new FinalizationRegistry((free) => free()) : null;
