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
export const copier = (keep = []) => {
  const made = new Map();
  for (const thing of keep) if (thing && typeof thing === "object") made.set(thing, thing);
  const copy = (value) => {
    if (value === null || typeof value !== "object") return value;
    const known = made.get(value);
    if (known !== undefined) return known;
    if (ArrayBuffer.isView(value)) {
      const out = value.slice();
      made.set(value, out);
      return out;
    }
    if (Array.isArray(value)) {
      const out = new Array(value.length);
      made.set(value, out);
      for (let at = 0; at < value.length; at += 1) out[at] = copy(value[at]);
      return out;
    }
    if (value instanceof Map) {
      const out = new Map();
      made.set(value, out);
      for (const [key, entry] of value) out.set(copy(key), copy(entry));
      return out;
    }
    if (value instanceof Set) {
      const out = new Set();
      made.set(value, out);
      for (const entry of value) out.add(copy(entry));
      return out;
    }
    // (A typed array a sharing copy kept in pages (sharer) is made whole again.)
    if (value[PAGED] !== undefined) {
      const out = unpaged(value);
      made.set(value, out);
      return out;
    }
    // (A record is copied whole at once, and only what it points at is copied field by field: a formation has some
    // seventy fields, nearly all of them numbers, names and flags. The same fields in the same order: Object.keys.)
    const out = { ...value };
    made.set(value, out);
    for (const key in out) {
      const field = out[key];
      if (field !== null && typeof field === "object") out[key] = copy(field);
    }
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

// ---- copies that share with the last one -------------------------------------------------------------------------
// "Don't fight the war twice" (the owner's list, 2026-12-08): a run is checkpointed every morning, so that the run
// that applies the story goes on from the very morning the story first changes anything. A whole copy each morning
// would be some forty megabytes of a world at war; most of it is the same as the morning before's. A sharer makes
// copies that SHARE with the one it made last: whatever has not changed since (a record whose every field is as it
// was, pointing at the same, a list, Map or Set holding the same in the same order, a typed array holding the same
// numbers) is the very copy made then, and a large typed array (the ground tree's) is kept in pages, each page that
// is the same the page kept then. A copy is never changed once made: a run made from one copies it again (copier,
// which makes a paged array whole again).
//
// What "not changed" is, where things point at one another round and round (a formation at the enemy it goes for, he
// at it): a ring of things that all point at each other is the same only where every one of them is, and everything
// they point at outside it is the same copy as before. Each ring is found as the things are walked (Tarjan's strongly
// connected components), and settled once everything it points at is.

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
// Two numbers the same: NaN as NaN, and 0 told from -0.
const sameValue = (one, other) => (one === other ? one !== 0 || 1 / one === 1 / other : one !== one && other !== other);
const sameNumbers = (one, other, from, length) => {
  for (let at = 0; at < length; at += 1) if (!sameValue(one[from + at], other[at])) return false;
  return true;
};
const typeName = (value) => (value[PAGED] !== undefined ? value[PAGED] : value.constructor.name);

// A sharing copy function: (value, more) => its copy, sharing with the copy the last call made. `keep`, and `more`
// for this call alone: things pointed at rather than copied. `share.size()`: what the last call made new, in bytes
// as it is guessed (records and lists by their fields, typed arrays by their bytes), and in all.
export const sharer = (keep = []) => {
  const kept = new Set();
  for (const thing of keep) if (thing && typeof thing === "object") kept.add(thing);
  let last = new Map();
  let made = 0;
  let whole = 0;
  const share = (root, more = []) => {
    if (root === null || typeof root !== "object") return root;
    const keptNow = new Set(more);
    const pointed = (value) => kept.has(value) || keptNow.has(value);
    const now = new Map();
    const index = new Map();
    const low = [];
    const ring = [];
    const stack = [];
    let rings = 0;
    made = 0;
    whole = 0;
    // (Each thing it points at, as `visit(thing)`.)
    const each = (value, visit) => {
      if (ArrayBuffer.isView(value)) return;
      if (Array.isArray(value)) {
        for (let at = 0; at < value.length; at += 1) {
          const item = value[at];
          if (item !== null && typeof item === "object") visit(item);
        }
      } else if (value instanceof Map) {
        for (const [key, item] of value) {
          if (key !== null && typeof key === "object") visit(key);
          if (item !== null && typeof item === "object") visit(item);
        }
      } else if (value instanceof Set) {
        for (const item of value) if (item !== null && typeof item === "object") visit(item);
      } else {
        for (const key in value) {
          const item = value[key];
          if (item !== null && typeof item === "object") visit(item);
        }
      }
    };
    // The copy something points at is to point at: itself where it is kept, the last copy of it where it is of the
    // ring being settled (if that ring is the same as before), else its copy now.
    let settling = -1;
    const expected = (item) => {
      if (pointed(item)) return item;
      const at = index.get(item);
      return ring[at] === settling ? last.get(item) : now.get(item);
    };
    const target = (item) => (item !== null && typeof item === "object" && !pointed(item) ? now.get(item) : item);
    const fits = (item, was) => (item !== null && typeof item === "object" ? expected(item) === was : sameValue(item, was));
    const same = (value) => {
      const was = last.get(value);
      if (was === undefined) return false;
      if (ArrayBuffer.isView(value)) {
        if (was === null || typeof was !== "object" || typeName(was) !== value.constructor.name || was.length !== value.length) return false;
        if (was[PAGED] === undefined) return sameNumbers(value, was, 0, value.length);
        for (let page = 0; page < was.pages.length; page += 1) if (!sameNumbers(value, was.pages[page], page * PAGE, was.pages[page].length)) return false;
        return true;
      }
      if (Array.isArray(value)) {
        if (!Array.isArray(was) || was.length !== value.length) return false;
        for (let at = 0; at < value.length; at += 1) if (!fits(value[at], was[at])) return false;
        return true;
      }
      if (value instanceof Map) {
        if (!(was instanceof Map) || was.size !== value.size) return false;
        const them = was.entries();
        for (const [key, item] of value) {
          const [wasKey, wasItem] = them.next().value;
          if (!fits(key, wasKey) || !fits(item, wasItem)) return false;
        }
        return true;
      }
      if (value instanceof Set) {
        if (!(was instanceof Set) || was.size !== value.size) return false;
        const them = was.values();
        for (const item of value) if (!fits(item, them.next().value)) return false;
        return true;
      }
      if (Array.isArray(was) || was instanceof Map || was instanceof Set || ArrayBuffer.isView(was) || was[PAGED] !== undefined) return false;
      const keys = Object.keys(value);
      const wasKeys = Object.keys(was);
      if (keys.length !== wasKeys.length) return false;
      for (let at = 0; at < keys.length; at += 1) if (keys[at] !== wasKeys[at] || !fits(value[keys[at]], was[keys[at]])) return false;
      return true;
    };
    // A new copy, before what it points at is put in it (fill).
    const shell = (value) => {
      if (ArrayBuffer.isView(value)) {
        whole += value.byteLength;
        if (value.length < PAGED_FROM) {
          made += value.byteLength;
          return value.slice();
        }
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
        return { [PAGED]: value.constructor.name, length: value.length, pages };
      }
      if (Array.isArray(value)) return new Array(value.length);
      if (value instanceof Map) return new Map();
      if (value instanceof Set) return new Set();
      return { ...value };
    };
    const fill = (value, out) => {
      if (ArrayBuffer.isView(value)) return;
      let size = 0;
      if (Array.isArray(value)) {
        for (let at = 0; at < value.length; at += 1) out[at] = target(value[at]);
        size = value.length;
      } else if (value instanceof Map) {
        for (const [key, item] of value) out.set(target(key), target(item));
        size = value.size * 2;
      } else if (value instanceof Set) {
        for (const item of value) out.add(target(item));
        size = value.size;
      } else {
        for (const key in out) {
          const item = out[key];
          if (item !== null && typeof item === "object") out[key] = target(item);
          size += 1;
        }
      }
      made += 16 + 8 * size;
      whole += 16 + 8 * size;
    };
    const visit = (value) => {
      const at = low.length;
      index.set(value, at);
      low.push(at);
      ring.push(-1);
      stack.push(value);
      each(value, (item) => {
        if (pointed(item)) return;
        const seen = index.get(item);
        if (seen === undefined) {
          visit(item);
          const below = low[index.get(item)];
          if (below < low[at]) low[at] = below;
        } else if (ring[seen] === -1 && seen < low[at]) low[at] = seen;
      });
      if (low[at] !== at) return;
      // A ring is closed: everything it points at outside it is settled.
      const members = [];
      const id = rings;
      rings += 1;
      let member;
      do {
        member = stack.pop();
        ring[index.get(member)] = id;
        members.push(member);
      } while (member !== value);
      settling = id;
      let alike = true;
      for (const one of members) {
        if (!same(one)) {
          alike = false;
          break;
        }
      }
      settling = -1;
      if (alike) {
        for (const one of members) {
          const was = last.get(one);
          now.set(one, was);
          if (ArrayBuffer.isView(one)) whole += one.byteLength;
        }
        return;
      }
      for (const one of members) now.set(one, shell(one));
      for (const one of members) fill(one, now.get(one));
    };
    if (!pointed(root)) visit(root);
    last = now;
    return pointed(root) ? root : now.get(root);
  };
  share.size = () => ({ made, whole });
  // (What the next call shares with is let go: it copies everything again.)
  share.forget = () => {
    last = new Map();
  };
  return share;
};

// What things take, as a sharer guesses it (records and lists by their fields, typed arrays by their bytes), each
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
