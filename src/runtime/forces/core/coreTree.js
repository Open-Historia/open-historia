/*! Open Historia — forces: the core's ground tree as the JavaScript still reads it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// While ground.js moves into the core a part at a time (docs/forces-rust-core.md, stage 2), its parts not yet moved
// read the core's tree through this: the tree's own arrays where they lie in the module's memory (looked at, never
// copied), and what it keeps beside them (who holds each region's painted ground, the leaves holding ground across a
// border, whether a region is cut) asked of the core. The same shape as bintree.js's tree, so that bintree.js's
// readers (cornersOf, locate, nodeHolding, forEachLeafIn, regionsIn, codeOf, uncut) read it as they read their own.
// Nothing changes the tree through it: every change is the core's (ground.js calls it), and is told here (`changed`)
// where it may have moved the arrays. It goes when the last part of ground.js has moved.

const FIELDS = ["kid", "up", "nb", "ax", "ay", "dir", "depth", "reg", "hold", "flag"];

export const coreTreeOf = (core, ground, count) => {
  const { memory } = core;
  let buffer = null;
  let version = 0;
  let seen = -1;
  const views = {};
  const view = (name) => {
    if (memory.buffer !== buffer || seen !== version) {
      buffer = memory.buffer;
      seen = version;
      for (const field of FIELDS) views[field] = ground.tree.field(field);
    }
    return views[name];
  };
  const heldOf = (region) => {
    const each = ground.tree.held(region);
    return each.length > 0 ? new Map(each) : undefined;
  };
  const t = {
    // (The core halved or joined leaves, or read a tree: its arrays may lie elsewhere now.)
    changed: () => {
      version += 1;
    },
    get kid() {
      return view("kid");
    },
    get up() {
      return view("up");
    },
    get nb() {
      return view("nb");
    },
    get ax() {
      return view("ax");
    },
    get ay() {
      return view("ay");
    },
    get dir() {
      return view("dir");
    },
    get depth() {
      return view("depth");
    },
    get reg() {
      return view("reg");
    },
    get hold() {
      return view("hold");
    },
    get flag() {
      return view("flag");
    },
    get size() {
      return ground.tree.size();
    },
    get cap() {
      return ground.room();
    },
    // Of each region, the ground each holder but its holder in the records holds: Map hold -> cells, in the order
    // they came to hold any (bintree.js held).
    held: {
      get: heldOf,
      has: (region) => ground.tree.held(region).length > 0,
      // (Every region some holder but its own holds ground of: what a test or a hash goes through.)
      keys: () => ground.paintedRegions().filter((region) => ground.tree.held(region).length > 0)[Symbol.iterator](),
    },
    sides: {
      has: (region) => ground.sidesOf(region) > 0,
      keys: () => ground.paintedRegions().filter((region) => ground.sidesOf(region) > 0)[Symbol.iterator](),
    },
    cut: {
      has: (region) => ground.isCut(region),
      [Symbol.iterator]: () => {
        const out = [];
        for (let region = 0; region < count; region += 1) if (ground.isCut(region)) out.push(region);
        return out[Symbol.iterator]();
      },
    },
    stamps: { get: (region) => ground.stampOf(region) },
    // (Read whole, for a test or a hash: what the tree keeps beside its arrays, as bintree.js keeps it.)
    get free() {
      return Array.from(ground.tree.free());
    },
    get regionCells() {
      return Float64Array.from({ length: count }, (_, region) => ground.tree.regionCells(region));
    },
    get side() {
      const out = new Map();
      for (const [n, region, hold] of ground.tree.sides()) {
        if (!out.has(n)) out.set(n, new Map());
        out.get(n).set(region, hold);
      }
      return out;
    },
  };
  return t;
};

// Who holds a leaf's ground of a region (bintree.js holdIn): its hold where it is that region's leaf, else its side's.
export const holdIn = (t, ground, n, region) => (t.reg[n] === region ? t.hold[n] : ground.tree.holdIn(n, region));
