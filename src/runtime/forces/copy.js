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
    const out = {};
    made.set(value, out);
    for (const key of Object.keys(value)) out[key] = copy(value[key]);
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
