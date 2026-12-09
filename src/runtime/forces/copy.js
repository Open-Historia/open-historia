/*! Open Historia — forces: a copy of what a run holds, as it holds it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A run's state is data: records, lists, Maps, Sets and typed arrays, many of
// them pointing at one another (an order at its formations, a region's list of
// those standing in it, a formation at the enemy it is going for). A copy of it
// has to point at its own the same way, or the copied war is not the war.
//
// copier() gives one copy function for one copy: everything copied through it
// shares one record of what has been copied already, so a thing reached twice is
// copied once and every copy of a pointer points at that one copy, cycles and
// all. What is never changed by a run (the map, its regions and ways, the
// readings of the ground kept once made) is not copied: `keep` names it, and the
// copy points at the same.
//
// A function is never copied: one that is part of the state of something (the
// ground's, the holders', a staff's) is that thing's to copy (each has its own
// `checkpoint`), and every other function found in the data is a plain one,
// pointed at as it is.
//
// Pure, and runs in bare node.

// A copy function: (value) => its copy, through one shared record.
//   keep   things to point at rather than copy (an iterable of objects), more of them added by copy.keep(thing)
//   typed  (a typed array) => its copy, or null for a plain one (a pager's: copies kept in pages)
//   counted (bytes) => told the bytes of each copy made (as sizeOf guesses them)
export const copier = (keep = [], { typed = null, counted = null } = {}) => {
  const made = new Map();
  for (const thing of keep) if (thing && typeof thing === "object") made.set(thing, thing);
  const copy = (value) => {
    if (value === null || typeof value !== "object") return value;
    const known = made.get(value);
    if (known !== undefined) return known;
    if (ArrayBuffer.isView(value)) {
      let out = typed ? typed(value) : null;
      if (out === null) {
        out = value.slice();
        if (counted) counted(value.byteLength);
      }
      made.set(value, out);
      return out;
    }
    if (Array.isArray(value)) {
      const out = new Array(value.length);
      made.set(value, out);
      if (counted) counted(16 + 8 * value.length);
      for (let at = 0; at < value.length; at += 1) out[at] = copy(value[at]);
      return out;
    }
    if (value instanceof Map) {
      const out = new Map();
      made.set(value, out);
      if (counted) counted(16 + 16 * value.size);
      for (const [key, entry] of value) out.set(copy(key), copy(entry));
      return out;
    }
    if (value instanceof Set) {
      const out = new Set();
      made.set(value, out);
      if (counted) counted(16 + 8 * value.size);
      for (const entry of value) out.add(copy(entry));
      return out;
    }
    // (A typed array a pager's copy kept in pages is made whole again.)
    if (value[PAGED] !== undefined) {
      const out = unpaged(value);
      made.set(value, out);
      return out;
    }
    // (A record is copied whole at once, and only what it points at is copied field by field: a formation has some
    // seventy fields, nearly all of them numbers, names and flags. The same fields in the same order: Object.keys.)
    const out = { ...value };
    made.set(value, out);
    let fields = 0;
    for (const key in out) {
      fields += 1;
      const field = out[key];
      if (field !== null && typeof field === "object") out[key] = copy(field);
    }
    if (counted) counted(16 + 8 * fields);
    return out;
  };
  // (Pointed at rather than copied from now on.)
  copy.keep = (thing) => {
    if (thing && typeof thing === "object" && !made.has(thing)) made.set(thing, thing);
  };
  // (What a thing was copied as, where it was.)
  copy.of = (thing) => made.get(thing);
  return copy;
};

// The parts of the map a run never changes, for a copier to point at: the atlas, its regions and their shapes, its
// ways between them, and how it measures.
export const mapParts = (atlas) => {
  const parts = [atlas];
  if (Array.isArray(atlas?.regions)) parts.push(atlas.regions, ...atlas.regions);
  if (Array.isArray(atlas?.links)) parts.push(atlas.links, ...atlas.links);
  if (atlas?.measure) parts.push(atlas.measure);
  if (atlas?.indexOf) parts.push(atlas.indexOf);
  return parts;
};

// ---- copies that share pages with the last one -------------------------------------------------------------------
// "Don't fight the war twice" (the owner's list, 2026-12-08): a run is checkpointed often, so that the run that
// applies the story goes on from (nearly) the very morning the story first changes anything. Most of a checkpoint's
// bytes are the ground tree's typed arrays, and most of their pages are the same from one morning to the next: a
// pager's copies keep each large typed array in pages, and each page that holds the same numbers as the page its last
// copy of that array kept IS that page (shared, never changed). A copy is never changed once made; a run made from one
// copies it again (copier, which makes a paged array whole).
//
// Records, lists, Maps and Sets are copied whole, as copier copies them. (Sharing them too, a record that is as it was
// the very record copied then, was tried: told apart field by field and ring by ring, every morning cost twice and a
// half what copying them did, and saved little: nearly every formation's numbers change every day.)

// (The key a paged typed array is marked with, its type's name: { [PAGED]: "Int32Array", length, pages }.)
const PAGED = "\u0000paged";
// Elements in a page, and the fewest a typed array must have to be kept in pages.
const PAGE = 8192;
const PAGED_FROM = PAGE * 4;
const TYPES = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array };

const unpaged = (value) => {
  const out = new TYPES[value[PAGED]](value.length);
  for (let at = 0; at < value.pages.length; at += 1) out.set(value.pages[at], at * PAGE);
  return out;
};
// Whether a stretch of a typed array holds the very numbers a page does (NaN as NaN, 0 told from -0: bit for bit).
const sameNumbers = (one, other, from, length) => {
  for (let at = 0; at < length; at += 1) {
    const a = one[from + at];
    const b = other[at];
    if (a === b ? a === 0 && 1 / a !== 1 / b : a === a || b === b) return false;
  }
  return true;
};

// A pager: (keep) => a copy function as copier's, whose large typed arrays are kept in pages shared with the pages its
// last copy of each kept (the last call's). `copy.made()`: the bytes that copy made new, as sizeOf guesses them.
export const pager = () => {
  let last = new Map();
  let now = new Map();
  let made = 0;
  const paged = (value) => {
    const was = last.get(value);
    const old = was && was[PAGED] === value.constructor.name ? was.pages : [];
    const pages = [];
    for (let from = 0, page = 0; from < value.length; from += PAGE, page += 1) {
      const length = Math.min(PAGE, value.length - from);
      const before = old[page];
      if (before && before.length === length && sameNumbers(value, before, from, length)) pages.push(before);
      else {
        pages.push(value.slice(from, from + length));
        made += length * value.BYTES_PER_ELEMENT;
      }
    }
    const out = { [PAGED]: value.constructor.name, length: value.length, pages };
    now.set(value, out);
    return out;
  };
  return (keep = []) => {
    last = now;
    now = new Map();
    made = 0;
    const copy = copier(keep, { typed: (value) => (value.length >= PAGED_FROM ? paged(value) : null), counted: (bytes) => { made += bytes; } });
    copy.made = () => made;
    return copy;
  };
};

// What things take, as a pager guesses it (records and lists by their fields, typed arrays by their bytes), each
// counted once however much points at it: what a set of checkpoints that share with one another holds in all.
// `keep`: things not counted (what they point at rather than copy).
export const sizeOf = (roots, keep = []) => {
  const seen = new Set();
  for (const thing of keep) if (thing && typeof thing === "object") seen.add(thing);
  let bytes = 0;
  const walk = (value) => {
    if (value === null || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (ArrayBuffer.isView(value)) {
      bytes += value.byteLength;
      return;
    }
    if (Array.isArray(value)) {
      bytes += 16 + 8 * value.length;
      for (const item of value) walk(item);
    } else if (value instanceof Map) {
      bytes += 16 + 16 * value.size;
      for (const [key, item] of value) {
        walk(key);
        walk(item);
      }
    } else if (value instanceof Set) {
      bytes += 16 + 8 * value.size;
      for (const item of value) walk(item);
    } else {
      let fields = 0;
      for (const key in value) {
        fields += 1;
        walk(value[key]);
      }
      // (A paged typed array is its pages, counted above.)
      if (value[PAGED] === undefined) bytes += 16 + 8 * fields;
    }
  };
  for (const root of roots) walk(root);
  return bytes;
};
