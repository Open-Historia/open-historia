/*! Open Historia — forces: a recorded run of the ground as numbers, for the engine's core to be held to © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The engine's core in Rust (crates/forces-core) is held bit for bit to the
// JavaScript it is the twin of. To be laid side by side, both are handed the
// very same run, written down as numbers and no more: a recording
// (crates/forces-core/src/record.rs says what its parts are). This file writes
// and reads one, makes the run again through the JavaScript (the reference),
// and makes of a JavaScript tree the same two numbers the core makes of its own.
//
// Owners are whole numbers in a recording (0 nobody): `createOwners` gives each
// name as the engine compares it (parties.js nameKey) its number.
//
// Pure, and runs in bare node.

import { nameKey } from "../parties.js";

export const MARK = 1178817073;
export const PART = { WORLD: 1, BASE: 2, TAKES: 3, OPS: 4, POINTS: 5, HASHES: 6 };
export const OP_CLAIM = 1;
export const OP_TICK = 2;

// Names given numbers, the first 1: { idOf(name), nameOf(id), count() }. "" is 0.
export const createOwners = () => {
  const ids = new Map();
  const names = [""];
  return {
    idOf: (name) => {
      const key = nameKey(name);
      if (!key) return 0;
      let id = ids.get(key);
      if (id === undefined) {
        id = names.length;
        names.push(String(name));
        ids.set(key, id);
      }
      return id;
    },
    nameOf: (id) => names[id] ?? "",
    count: () => names.length,
  };
};

// An atlas (atlas.js buildAtlas) as the core is told a map: [flat, scale, factor, regions, then of each region its
// shapes, of each shape its rings, of each ring how many points, their longitudes, their latitudes].
export const packWorld = (atlas) => {
  const out = [atlas.measure.flat ? 1 : 0, atlas.measure.scale, atlas.measure.factor, atlas.regions.length];
  for (const region of atlas.regions) {
    out.push(region.shapes.length);
    for (const shape of region.shapes) {
      out.push(shape.rings.length);
      for (const { xs, ys } of shape.rings) {
        out.push(xs.length);
        for (const x of xs) out.push(x);
        for (const y of ys) out.push(y);
      }
    }
  }
  return Float64Array.from(out);
};

// ...and an atlas made again from those numbers (`buildAtlas`: atlas.js's), its regions named r0, r1, ... in their
// order: the same shapes, so the same answers to everything the core is asked.
export const atlasOfWorld = (numbers, buildAtlas) => {
  const flat = numbers[0] !== 0;
  let at = 4;
  const regions = [];
  for (let region = 0; region < numbers[3]; region += 1) {
    const shapes = [];
    const shapeCount = numbers[at++];
    for (let shape = 0; shape < shapeCount; shape += 1) {
      const rings = [];
      const ringCount = numbers[at++];
      for (let ring = 0; ring < ringCount; ring += 1) {
        const points = numbers[at++];
        const made = [];
        for (let point = 0; point < points; point += 1) made.push([numbers[at + point], numbers[at + points + point]]);
        made.push(made[0]);
        at += points * 2;
        rings.push(made);
      }
      shapes.push(rings);
    }
    regions.push({ id: `r${region}`, name: `r${region}`, geometry: { type: "MultiPolygon", coordinates: shapes } });
  }
  return buildAtlas(regions, { map: flat || numbers[2] !== 1 ? { flat, scale: numbers[1], factor: numbers[2] } : null });
};

// A recording as a file's bytes, and read again: { world, base, takes: [Uint8Array...], ops, points, hashes }.
export const writeRecording = ({ world, base, takes = [], ops, points = [], hashes = [] }) => {
  const takesFlat = [takes.length];
  for (const may of takes) {
    takesFlat.push(may.length);
    for (const yes of may) takesFlat.push(yes ? 1 : 0);
  }
  const parts = [[PART.WORLD, world], [PART.BASE, base], [PART.TAKES, takesFlat], [PART.OPS, ops], [PART.POINTS, points], [PART.HASHES, hashes]];
  let length = 2;
  for (const [, numbers] of parts) length += 2 + numbers.length;
  const out = new Float64Array(length);
  out[0] = MARK;
  out[1] = parts.length;
  let at = 2;
  for (const [name, numbers] of parts) {
    out[at] = name;
    out[at + 1] = numbers.length;
    out.set(numbers, at + 2);
    at += 2 + numbers.length;
  }
  return new Uint8Array(out.buffer);
};
export const readRecording = (bytes) => {
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const numbers = new Float64Array(copy);
  if (numbers[0] !== MARK) throw new Error("Not a recording of the forces core.");
  const made = { world: new Float64Array(0), base: new Uint32Array(0), takes: [], ops: new Float64Array(0), points: new Float64Array(0), hashes: new Float64Array(0) };
  let at = 2;
  for (let part = 0; part < numbers[1]; part += 1) {
    const name = numbers[at];
    const length = numbers[at + 1];
    const own = numbers.subarray(at + 2, at + 2 + length);
    at += 2 + length;
    if (name === PART.WORLD) made.world = own;
    else if (name === PART.BASE) made.base = Uint32Array.from(own);
    else if (name === PART.OPS) made.ops = own;
    else if (name === PART.POINTS) made.points = own;
    else if (name === PART.HASHES) made.hashes = own;
    else if (name === PART.TAKES) {
      let from = 1;
      for (let each = 0; each < own[0]; each += 1) {
        const size = own[from];
        made.takes.push(Uint8Array.from(own.subarray(from + 1, from + 1 + size)));
        from += 1 + size;
      }
    }
  }
  return made;
};

// A claim written among a recording's ops (`out` an array of numbers). (Its last number, 0, was once how many further
// corners of a shape it had: bands have none now.)
export const writeClaim = (out, owner, from, to, breadth, regions, takes) => {
  out.push(OP_CLAIM, owner, Number(from[0]), Number(from[1]), Number(to[0]), Number(to[1]), breadth, takes, regions.length);
  for (const region of regions) out.push(region);
  out.push(0);
};
// A recording's ops, one at a time: visit({ claim: true, owner, from, to, breadth, takes, regions }) or
// visit({ tick: true }).
export const eachOp = (ops, visit) => {
  let at = 0;
  while (at < ops.length) {
    const op = ops[at++];
    if (op === OP_TICK) {
      visit({ tick: true });
      continue;
    }
    if (op !== OP_CLAIM) break;
    const count = ops[at + 7];
    const regions = Array.from(ops.subarray(at + 8, at + 8 + count));
    const moreCount = ops[at + 8 + count];
    visit({ claim: true, owner: ops[at], from: [ops[at + 1], ops[at + 2]], to: [ops[at + 3], ops[at + 4]], breadth: ops[at + 5], takes: ops[at + 6], regions });
    at += 9 + count + moreCount;
  }
};

// The two numbers of a JavaScript tree (bintree.js), the same the core makes of its own (bintree.rs hash): whole
// numbers of 32 bits taken in one order, summed two ways.
export const treeHash = (t) => {
  let a = 2166136261;
  let b = 0x9e3779b9;
  const word = (value) => {
    a = Math.imul(a ^ value, 16777619);
    b = Math.imul(b ^ value, 0x9e3779b1);
    b ^= b >>> 15;
  };
  const wide = (value) => {
    word(((value % 4294967296) + 4294967296) % 4294967296 | 0);
    word(Math.floor(value / 4294967296) | 0);
  };
  word(t.size);
  const { kid, up, nb, ax, ay, dir, depth, reg, hold, flag } = t;
  for (let n = 0; n < t.size; n += 1) {
    word(kid[n]);
    word(up[n]);
    word(nb[n * 3]);
    word(nb[n * 3 + 1]);
    word(nb[n * 3 + 2]);
    word(ax[n]);
    word(ay[n]);
    word((dir[n] << 8) | depth[n]);
    word((reg[n] << 16) | hold[n]);
    word(flag[n]);
  }
  // (Each read once: a tree in the engine's core hands them over whole, core/coreTree.js.)
  const { free, regionCells, side } = t;
  word(free.length);
  for (const c of free) word(c);
  for (let region = 0; region < regionCells.length; region += 1) {
    if (regionCells[region] === 0) continue;
    word(region);
    wide(regionCells[region]);
  }
  for (const region of [...t.held.keys()].sort((one, other) => one - other)) {
    for (const [code, cells] of t.held.get(region)) {
      word(region);
      word(code);
      wide(cells);
    }
  }
  for (const n of [...side.keys()].sort((one, other) => one - other)) {
    for (const [region, code] of side.get(n)) {
      word(n);
      word(region);
      word(code);
    }
  }
  for (const region of [...t.cut].sort((one, other) => one - other)) word(region);
  return [a >>> 0, b >>> 0];
};

// A recording's run made again through the JavaScript: the reference. `createGround` ground.js's, on `atlas`
// (atlasOfWorld, or the atlas the recording was made of). `evening(ground, day)` is told of each evening, after it.
// Returns the ground.
const ownerName = (id) => (id ? `o${id}` : "");
export const replayReference = (recording, atlas, createGround, { evening = null, trial = false } = {}) => {
  const { base, takes } = recording;
  const holders = { holder: (region) => ownerName(base[region] ?? 0) };
  const ground = createGround(atlas, holders, trial ? { daily: false } : {});
  const mays = takes.map((may) => (name) => may[Number(String(name).slice(1))] === 1);
  let day = 0;
  eachOp(recording.ops, (op) => {
    if (op.tick) {
      ground.tick();
      if (evening) evening(ground, day);
      day += 1;
      return;
    }
    ground.claim(ownerName(op.owner), op.from, op.to, op.breadth, op.regions, op.takes >= 0 ? mays[op.takes] : null);
  });
  return ground;
};

// The same run made through the core, a call a claim (`evening(ground, day)` as above). Returns the core's ground.
export const replayCore = (recording, world, { evening = null, trial = false } = {}) => {
  const ground = world.ground(recording.base, { trial });
  for (const may of recording.takes) ground.takes(may);
  let day = 0;
  eachOp(recording.ops, (op) => {
    if (op.tick) {
      ground.tick();
      if (evening) evening(ground, day);
      day += 1;
      return;
    }
    ground.claim(op.owner, op.from, op.to, op.breadth, op.regions, op.takes);
  });
  return ground;
};

// Where a JavaScript tree and the core's differ, in words, or "" where they are the same array for array.
export const treeDifference = (t, tree) => {
  if (t.size !== tree.size()) return `size ${t.size} and ${tree.size()}`;
  for (const [name, per] of [["kid", 1], ["up", 1], ["nb", 3], ["ax", 1], ["ay", 1], ["dir", 1], ["depth", 1], ["reg", 1], ["hold", 1], ["flag", 1]]) {
    const theirs = tree.field(name);
    const ours = t[name];
    for (let at = 0; at < t.size * per; at += 1) if (ours[at] !== theirs[at]) return `${name}[${at}] ${ours[at]} and ${theirs[at]}`;
  }
  const free = tree.free();
  const { free: ourFree, regionCells, side } = t;
  if (free.length !== ourFree.length) return `free ${ourFree.length} and ${free.length}`;
  for (let at = 0; at < free.length; at += 1) if (free[at] !== ourFree[at]) return `free[${at}] ${ourFree[at]} and ${free[at]}`;
  for (let region = 0; region < regionCells.length; region += 1) {
    if (regionCells[region] !== tree.regionCells(region)) return `regionCells[${region}] ${regionCells[region]} and ${tree.regionCells(region)}`;
    const ours = JSON.stringify([...(t.held.get(region) ?? [])]);
    const theirs = JSON.stringify(tree.held(region));
    if (ours !== theirs) return `held[${region}] ${ours} and ${theirs}`;
  }
  const ours = [];
  for (const n of [...side.keys()].sort((one, other) => one - other)) for (const [region, code] of side.get(n)) ours.push([n, region, code]);
  const theirs = tree.sides();
  if (JSON.stringify(ours) !== JSON.stringify(theirs)) return `sides ${JSON.stringify(ours).slice(0, 200)} and ${JSON.stringify(theirs).slice(0, 200)}`;
  const [a, b] = treeHash(t);
  const [ca, cb] = tree.hash();
  if (a !== ca || b !== cb) return `hash ${a},${b} and ${ca},${cb}`;
  return "";
};
