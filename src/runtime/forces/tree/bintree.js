/*! Open Historia — forces: the ground tree, the whole map in right triangles halved where there is detail © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The ground as one map (a prototype beside ground.js, behind input.groundTree):
// the world laid flat with every piece its true size (project.js), cut into
// right triangles, each halved along its long edge where there is detail to
// keep (a binary triangle tree, as terrain meshes are cut: RTIN, ROAM) and two
// halves joined again where there is none. A triangle that is not cut further
// is a leaf, and a leaf is one thing all through:
//
//   reg     the region of the map it lies in (that of its middle), or SEA
//   hold    who holds it: 0 for the region's holder in the records, else a
//           holder of the ground's own list (treeGround.js)
//   flag    MIXED where a region's border or a coast runs through it
//
// Small triangles lie only where there is detail: along the regions' borders
// and the coasts (BORDER_DEPTH, 14 km), and where troops have painted ground
// (FRONT_DEPTH, under a kilometre): a border is cut finer where ground on it is
// painted, and only there, so the tree grows with the war, not with the map.
// Everywhere else a triangle is as big as the ground under it is all one: one
// region, one holder. Where ground nobody has painted (hold 0) lies across a
// border, the region at a place is the map's own (atlas.js regionAt): the
// tree's region of a leaf is that of its middle, and asked only where it was
// painted (treeGround.js holderAt).
//
// The tree is kept CONFORMING: no corner of one leaf lies part way along the
// edge of another (split forces the neighbour across a long edge to be halved
// first, as ROAM does), so each edge of a leaf is the whole of one edge of the
// leaf across it, and every leaf has three neighbours at most (across).
//
// Corners are whole numbers of units, and a leaf's area is a whole number of
// the finest triangles (CELLS), so totals add and take away exactly: the same
// on every machine, whatever order the sums come in.
//
// A tree is plain data (typed arrays, a list, Maps): a checkpoint copies it
// (copy.js), a worker is handed it, and a tree made from the copy goes on as
// the one copied would. What never changes (the map's borders filed by place)
// is kept per map (mapOf), not in the tree.
//
// Pure, the same on every machine, and runs in bare node.

import { COLS, ROWS, SIDE, SIDE_KM, X_MOST, X_TURN, Y_MOST, toLat, toLng, toX, toY } from "./project.js";

export const SEA = 0xffff;
export const MIXED = 1;
// The deepest a leaf may go (0.22 km on a short side), the depth a front is painted to (0.9 km), and the depth the
// map's borders and coasts are cut to where nobody has painted (14 km).
export const MAX_DEPTH = 30;
export const FRONT_DEPTH = 26;
export const BORDER_DEPTH = 18;
// The map's borders are filed by squares of 2 to the 16th units (29 km).
const GRID_SHIFT = 16;
const GRID = 65536;
const GRID_COLS = (COLS * SIDE) / GRID;

// The eight ways a triangle's right angle may face, by steps of 45° from east.
const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DY = [0, 1, 1, 1, 0, -1, -1, -1];
// How far from its right angle to the middle of its long edge a triangle of a depth reaches along each axis.
const MAG = new Float64Array(MAX_DEPTH + 2);
// How many of the finest triangles one of a depth is.
export const CELLS = new Float64Array(MAX_DEPTH + 2);
{
  let half = SIDE / 2;
  for (let depth = 0; depth <= MAX_DEPTH + 1; depth += 1) {
    MAG[depth] = half;
    if (depth % 2 === 1) half /= 2;
  }
  let count = 1;
  for (let depth = MAX_DEPTH; depth >= 0; depth -= 1) {
    CELLS[depth] = count;
    count *= 2;
  }
  CELLS[MAX_DEPTH + 1] = 0.5;
}
// The finest triangle's area, in square kilometres.
export const CELL_KM2 = (SIDE_KM * SIDE_KM) / 2 / CELLS[0];
export const ROOTS = COLS * ROWS * 2;

const FIELDS = [["kid", Int32Array], ["up", Int32Array], ["ax", Int32Array], ["ay", Int32Array], ["dir", Uint8Array], ["depth", Uint8Array], ["reg", Uint16Array], ["hold", Uint16Array], ["flag", Uint8Array]];

const grow = (t, need) => {
  if (need <= t.cap) return;
  let cap = t.cap;
  while (cap < need) cap *= 2;
  for (const [name, Type] of FIELDS) {
    const made = new Type(cap);
    made.set(t[name]);
    t[name] = made;
  }
  t.cap = cap;
};

// ---- the map's borders, filed by place, once a map ----------------------------------------------------------------

const maps = new WeakMap();
// The map as the tree reads it: its borders and coasts as straight edges on the flat world (x0, y0, x1, y1, the two
// regions either side, the depth they are cut to), filed by squares; how deep each region's border is cut; and the
// region at a place.
export const mapOf = (atlas) => {
  let made = maps.get(atlas);
  if (made) return made;
  const count = atlas.regions.length;
  const seen = new Map();
  const xs0 = [];
  const ys0 = [];
  const xs1 = [];
  const ys1 = [];
  const sides = [];
  const add = (lngA, latA, lngB, latB, region, turn) => {
    xs0.push(toX(lngA + turn));
    ys0.push(toY(latA));
    xs1.push(toX(lngB + turn));
    ys1.push(toY(latB));
    sides.push([region, SEA]);
  };
  for (const record of atlas.regions) {
    for (const shape of record.shapes) {
      for (const { xs, ys } of shape.rings) {
        for (let at = 0; at < xs.length; at += 1) {
          const next = (at + 1) % xs.length;
          const a = `${Math.round(xs[at] * 1e6)},${Math.round(ys[at] * 1e6)}`;
          const b = `${Math.round(xs[next] * 1e6)},${Math.round(ys[next] * 1e6)}`;
          if (a === b) continue;
          const key = a < b ? `${a}|${b}` : `${b}|${a}`;
          const known = seen.get(key);
          if (known !== undefined) {
            for (const edge of known) if (sides[edge][0] !== record.index && sides[edge][1] === SEA) sides[edge][1] = record.index;
            continue;
          }
          const made = [];
          const turns = [0];
          if (xs[at] > 180 || xs[next] > 180) turns.push(-360);
          if (xs[at] < -180 || xs[next] < -180) turns.push(360);
          for (const turn of turns) {
            made.push(sides.length);
            add(xs[at], ys[at], xs[next], ys[next], record.index, turn);
          }
          seen.set(key, made);
        }
      }
    }
  }
  seen.clear();
  const edges = sides.length;
  const e = { x0: Float64Array.from(xs0), y0: Float64Array.from(ys0), x1: Float64Array.from(xs1), y1: Float64Array.from(ys1), depth: new Uint8Array(edges).fill(BORDER_DEPTH) };
  // Filed by every square an edge's box meets.
  const lists = new Map();
  for (let edge = 0; edge < edges; edge += 1) {
    const gx0 = Math.floor(Math.min(e.x0[edge], e.x1[edge]) / GRID);
    const gx1 = Math.floor(Math.max(e.x0[edge], e.x1[edge]) / GRID);
    const gy0 = Math.floor(Math.min(e.y0[edge], e.y1[edge]) / GRID);
    const gy1 = Math.floor(Math.max(e.y0[edge], e.y1[edge]) / GRID);
    for (let gy = gy0; gy <= gy1; gy += 1) {
      for (let gx = gx0; gx <= gx1; gx += 1) {
        if (gx < 0 || gx >= GRID_COLS || gy < 0) continue;
        const key = gy * GRID_COLS + gx;
        const bucket = lists.get(key);
        if (bucket) bucket.push(edge);
        else lists.set(key, [edge]);
      }
    }
  }
  const grid = new Map();
  for (const [key, bucket] of lists) grid.set(key, Int32Array.from(bucket));
  const regionOf = (x, y) => {
    if (x >= X_TURN || x < 0) return SEA;
    const region = atlas.regionAt(toLng(x), toLat(y));
    return region < 0 ? SEA : region;
  };
  made = { atlas, count, edges: e, edgeCount: edges, grid, regionOf, box: new Map() };
  maps.set(atlas, made);
  return made;
};

// ---- geometry ------------------------------------------------------------------------------------------------------

// A node's corners into `out`: [ax, ay, lx, ly, rx, ry], its right angle A and its long edge from L to R.
export const cornersOf = (t, n, out) => {
  const m = MAG[t.depth[n]];
  const dir = t.dir[n];
  const hx = DX[dir] * m;
  const hy = DY[dir] * m;
  const ax = t.ax[n];
  const ay = t.ay[n];
  out[0] = ax;
  out[1] = ay;
  out[2] = ax + hx - hy;
  out[3] = ay + hy + hx;
  out[4] = ax + hx + hy;
  out[5] = ay + hy - hx;
  return out;
};
const scratch = new Float64Array(6);

const orient = (ax, ay, bx, by, px, py) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
const inTriangle = (v, px, py) => {
  const one = orient(v[0], v[1], v[2], v[3], px, py);
  const two = orient(v[2], v[3], v[4], v[5], px, py);
  const three = orient(v[4], v[5], v[0], v[1], px, py);
  return (one >= 0 && two >= 0 && three >= 0) || (one <= 0 && two <= 0 && three <= 0);
};
const segmentsMeet = (ax, ay, bx, by, cx, cy, dx, dy) => {
  const d1 = orient(cx, cy, dx, dy, ax, ay);
  const d2 = orient(cx, cy, dx, dy, bx, by);
  const d3 = orient(ax, ay, bx, by, cx, cy);
  const d4 = orient(ax, ay, bx, by, dx, dy);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (px, py, qx, qy, rx, ry) => Math.min(px, qx) <= rx && rx <= Math.max(px, qx) && Math.min(py, qy) <= ry && ry <= Math.max(py, qy);
  return (d1 === 0 && on(cx, cy, dx, dy, ax, ay)) || (d2 === 0 && on(cx, cy, dx, dy, bx, by)) || (d3 === 0 && on(ax, ay, bx, by, cx, cy)) || (d4 === 0 && on(ax, ay, bx, by, dx, dy));
};
// Whether an edge of the map runs through a triangle (or lies in it).
const edgeIn = (v, px, py, qx, qy) => {
  if (inTriangle(v, px, py) || inTriangle(v, qx, qy)) return true;
  return segmentsMeet(px, py, qx, qy, v[0], v[1], v[2], v[3]) || segmentsMeet(px, py, qx, qy, v[2], v[3], v[4], v[5]) || segmentsMeet(px, py, qx, qy, v[4], v[5], v[0], v[1]);
};

// Whether the map's borders run through a triangle, and if so how deep they are to be cut there: { mixed, target,
// list }. `from` the edges to look among (its parent's, while the tree is first made), else those filed round it.
const mixOf = (map, v, from = null, keepList = false) => {
  const west = Math.min(v[0], v[2], v[4]);
  const east = Math.max(v[0], v[2], v[4]);
  const south = Math.min(v[1], v[3], v[5]);
  const north = Math.max(v[1], v[3], v[5]);
  let mixed = false;
  let target = 0;
  // (The edge of the world's one turn, past which is nobody's: a border like any other.)
  if (west < X_TURN && east > X_TURN) {
    mixed = true;
    target = BORDER_DEPTH;
  }
  const list = keepList ? [] : null;
  const { edges } = map;
  const look = (edge) => {
    const x0 = edges.x0[edge];
    const x1 = edges.x1[edge];
    if ((x0 < west && x1 < west) || (x0 > east && x1 > east)) return;
    const y0 = edges.y0[edge];
    const y1 = edges.y1[edge];
    if ((y0 < south && y1 < south) || (y0 > north && y1 > north)) return;
    if (!edgeIn(v, x0, y0, x1, y1)) return;
    mixed = true;
    if (edges.depth[edge] > target) target = edges.depth[edge];
    if (list) list.push(edge);
  };
  if (from) for (let at = 0; at < from.length; at += 1) look(from[at]);
  else {
    const gx0 = Math.max(0, Math.floor(west / GRID));
    const gx1 = Math.min(GRID_COLS - 1, Math.floor(east / GRID));
    const gy0 = Math.max(0, Math.floor(south / GRID));
    const gy1 = Math.floor(north / GRID);
    const met = gx0 === gx1 && gy0 === gy1 ? null : new Set();
    for (let gy = gy0; gy <= gy1; gy += 1) {
      for (let gx = gx0; gx <= gx1; gx += 1) {
        const bucket = map.grid.get(gy * GRID_COLS + gx);
        if (!bucket) continue;
        for (let at = 0; at < bucket.length; at += 1) {
          if (met) {
            if (met.has(bucket[at])) continue;
            met.add(bucket[at]);
          }
          look(bucket[at]);
        }
      }
    }
  }
  return { mixed, target, list };
};
const regionOfCorners = (map, v) => map.regionOf((v[0] + v[2] + v[4]) / 3, (v[1] + v[3] + v[5]) / 3);

// ---- the tree ------------------------------------------------------------------------------------------------------

const emptyTree = (count, cap) => {
  const t = { cap, size: 0, free: [], regions: count, regionCells: new Float64Array(count), held: new Map() };
  for (const [name, Type] of FIELDS) t[name] = new Type(cap);
  return t;
};
const rootOf = (x, y) => {
  if (!(x >= 0 && x < X_MOST && y >= 0 && y <= Y_MOST)) return -1;
  const col = Math.floor(x / SIDE);
  const row = Math.min(ROWS - 1, Math.floor(y / SIDE));
  const u = x - col * SIDE;
  const w = y - row * SIDE;
  return (row * COLS + col) * 2 + (u + w <= SIDE ? 0 : 1);
};

// The leaf a place lies in (x, y in units), or -1 off the world. `depth`: stop at a node that deep.
export const locate = (t, x, y, depth = 255) => {
  let n = rootOf(x, y);
  if (n < 0) return -1;
  const { kid, ax, ay, dir } = t;
  const nodeDepth = t.depth;
  while (kid[n] >= 0 && nodeDepth[n] < depth) {
    const m = MAG[nodeDepth[n]];
    const d = dir[n];
    const side = DX[d] * m * (y - ay[n]) - DY[d] * m * (x - ax[n]);
    n = side >= 0 ? kid[n] : kid[n] + 1;
  }
  return n;
};

// Whether a node is a node of the tree now (not one let go when its parent's halves were joined).
const current = (t, n) => {
  if (n < 0 || n >= t.size) return false;
  const parent = t.up[n];
  return parent < 0 ? n < ROOTS : t.kid[parent] === n || t.kid[parent] + 1 === n;
};
// Whether a node's triangle holds a place (on its edges too).
const holds = (t, n, x, y) => inTriangle(cornersOf(t, n, scratchHold), x, y);
const scratchHold = new Float64Array(6);
// The leaf a place lies in, looked for from a node near it (`hint`, a leaf found before): up from it to the first
// node that holds the place, then down. The same leaf locate finds, sooner where the place is near the hint.
export const locateFrom = (t, hint, x, y, depth = 255) => {
  if (!current(t, hint)) return locate(t, x, y, depth);
  let k = hint;
  while (k >= 0 && !holds(t, k, x, y)) k = t.up[k];
  if (k < 0) return locate(t, x, y, depth);
  // (A place on an edge is in the half locate would go to: asked again from the top of the edge's two sides.)
  if (t.up[k] >= 0) k = t.up[k];
  const { kid, ax, ay, dir } = t;
  const nodeDepth = t.depth;
  let n = k;
  while (kid[n] >= 0 && nodeDepth[n] < depth) {
    const m = MAG[nodeDepth[n]];
    const d = dir[n];
    const side = DX[d] * m * (y - ay[n]) - DY[d] * m * (x - ax[n]);
    n = side >= 0 ? kid[n] : kid[n] + 1;
  }
  return n;
};

// The deepest node whose triangle holds the whole of a box (in units), or -1 where no root does.
export const nodeHolding = (t, west, south, east, north) => {
  let n = rootOf((west + east) / 2, (south + north) / 2);
  const all = (k) => holds(t, k, west, south) && holds(t, k, east, south) && holds(t, k, west, north) && holds(t, k, east, north);
  if (n < 0 || !all(n)) return -1;
  for (;;) {
    const c = t.kid[n];
    if (c < 0) return n;
    if (all(c)) n = c;
    else if (all(c + 1)) n = c + 1;
    else return n;
  }
};

// The leaf across one edge of a node (0 its long edge, 1 the side from A to L, 2 from R to A), or -1 off the world:
// found at a place a quarter of a unit past the middle of the edge. `depth`: the node that deep, where there is one.
export const across = (t, n, edge, depth = 255) => {
  const v = cornersOf(t, n, scratch);
  const dir = t.dir[n];
  let x;
  let y;
  let out;
  if (edge === 0) {
    x = (v[2] + v[4]) / 2;
    y = (v[3] + v[5]) / 2;
    out = dir;
  } else if (edge === 1) {
    x = (v[0] + v[2]) / 2;
    y = (v[1] + v[3]) / 2;
    out = (dir + 3) & 7;
  } else {
    x = (v[0] + v[4]) / 2;
    y = (v[1] + v[5]) / 2;
    out = (dir + 5) & 7;
  }
  return locateFrom(t, n, x + DX[out] * 0.25, y + DY[out] * 0.25, depth);
};

const addHeld = (t, region, hold, cells) => {
  if (hold === 0 || region === SEA) return;
  let each = t.held.get(region);
  if (!each) {
    each = new Map();
    t.held.set(region, each);
  }
  const now = (each.get(hold) ?? 0) + cells;
  if (now > 0) each.set(hold, now);
  else {
    each.delete(hold);
    if (each.size === 0) t.held.delete(region);
  }
};
const addRegion = (t, region, cells) => {
  if (region !== SEA) t.regionCells[region] += cells;
};

// A node's two halves made (no more): the half on L's side first. Their region and flag are their parent's.
const halve = (t, n) => {
  let c;
  if (t.free.length > 0) c = t.free.pop();
  else {
    c = t.size;
    grow(t, c + 2);
    t.size = c + 2;
  }
  const depth = t.depth[n] + 1;
  const m = MAG[t.depth[n]];
  const dir = t.dir[n];
  const mx = t.ax[n] + DX[dir] * m;
  const my = t.ay[n] + DY[dir] * m;
  for (let half = 0; half < 2; half += 1) {
    const k = c + half;
    t.kid[k] = -1;
    t.up[k] = n;
    t.ax[k] = mx;
    t.ay[k] = my;
    t.dir[k] = (dir + (half === 0 ? 3 : 5)) & 7;
    t.depth[k] = depth;
    t.reg[k] = t.reg[n];
    t.hold[k] = t.hold[n];
    t.flag[k] = t.flag[n];
  }
  t.kid[n] = c;
  return c;
};

// A leaf halved, its halves told what lies in them, and the totals kept.
const divide = (t, map, n) => {
  const c = halve(t, n);
  if (!(t.flag[n] & MIXED)) return c;
  const cells = CELLS[t.depth[c]];
  addRegion(t, t.reg[n], -2 * cells);
  addHeld(t, t.reg[n], t.hold[n], -2 * cells);
  for (let half = 0; half < 2; half += 1) {
    const k = c + half;
    const v = cornersOf(t, k, scratch);
    const { mixed } = mixOf(map, v);
    t.flag[k] = mixed ? MIXED : 0;
    t.reg[k] = regionOfCorners(map, cornersOf(t, k, scratch));
    addRegion(t, t.reg[k], cells);
    addHeld(t, t.reg[k], t.hold[k], cells);
  }
  return c;
};

// A leaf halved keeping the tree conforming: the leaf across its long edge, where it is larger, is halved first (and
// so on outward), and the one across it as large is halved with it. `onSplit(n)` is told of every node halved.
export const split = (t, map, n, onSplit = null) => {
  if (t.kid[n] >= 0) return;
  let b = across(t, n, 0);
  if (b >= 0 && t.depth[b] < t.depth[n]) {
    split(t, map, b, onSplit);
    b = across(t, n, 0);
  }
  divide(t, map, n);
  if (onSplit) onSplit(n);
  if (b >= 0 && t.kid[b] < 0 && t.depth[b] === t.depth[n]) {
    divide(t, map, b);
    if (onSplit) onSplit(b);
  }
};

// Whether a node's two halves may be one leaf again: both leaves, alike, and the whole no finer than the map's borders
// through it ask. Painted ground on a border is kept as finely as it was painted (joined, a leaf of it would reach
// over the border into ground nobody painted). The flag the whole would have; else WAIT (not yet: its halves are not
// leaves, or not alike) or NEVER (the map's borders through it are to be cut as finely as it is).
const WAIT = -1;
const NEVER = -2;
// (The region the whole is of, where its halves' differ: that of its middle.)
let joinedRegion = -1;
const joinable = (t, map, n) => {
  const c = t.kid[n];
  if (c < 0 || t.kid[c] >= 0 || t.kid[c + 1] >= 0) return WAIT;
  if (t.hold[c] !== t.hold[c + 1]) return WAIT;
  joinedRegion = t.reg[c];
  if (!((t.flag[c] | t.flag[c + 1]) & MIXED) && t.reg[c] === t.reg[c + 1]) return 0;
  if (t.hold[c] !== 0) return WAIT;
  const v = cornersOf(t, n, scratch);
  const { mixed, target } = mixOf(map, v);
  if (mixed && t.depth[n] < target) return NEVER;
  joinedRegion = regionOfCorners(map, cornersOf(t, n, scratch));
  return mixed ? MIXED : 0;
};
const join = (t, n, flag, region) => {
  const c = t.kid[n];
  const cells = CELLS[t.depth[c]];
  for (let half = 0; half < 2; half += 1) {
    addRegion(t, t.reg[c + half], -cells);
    addHeld(t, t.reg[c + half], t.hold[c + half], -cells);
  }
  t.reg[n] = region;
  t.hold[n] = t.hold[c];
  t.flag[n] = flag;
  addRegion(t, t.reg[n], 2 * cells);
  addHeld(t, t.reg[n], t.hold[n], 2 * cells);
  t.kid[n] = -1;
  t.free.push(c);
};
// A node's halves joined again, with those of the node across its long edge (its diamond: the corner they share goes
// with them), where both may be: true, else WAIT or NEVER (joinable), and `stuck` told the nodes whose halves are to
// be joined first.
let partner = -1;
export const merge = (t, map, n, stuck = null) => {
  partner = -1;
  const flag = joinable(t, map, n);
  if (flag < 0) {
    if (flag === WAIT && stuck && t.kid[n] >= 0) stuck(t.kid[n], t.kid[n] + 1);
    return flag;
  }
  const region = joinedRegion;
  const b = across(t, n, 0, t.depth[n]);
  partner = b;
  let other = -1;
  if (b >= 0) {
    if (t.depth[b] !== t.depth[n] || t.kid[b] < 0) return NEVER;
    other = joinable(t, map, b);
    if (other < 0) {
      if (other === WAIT && stuck) stuck(t.kid[b], t.kid[b] + 1);
      return other;
    }
  }
  const otherRegion = joinedRegion;
  join(t, n, flag, region);
  if (b >= 0) join(t, b, other, otherRegion);
  return true;
};
// Nodes joined where they may be, the deepest first, and their parents after them; where a node waits on the halves
// of its diamond (or its own) being joined first, those are tried, and it again. Returns how many were joined.
export const mergeAll = (t, map, nodes) => {
  let next = [...nodes];
  let joined = 0;
  const tried = new Set();
  for (let round = 0; round < 8 && next.length > 0; round += 1) {
    const byDepth = [];
    const queued = new Set();
    const queue = (n) => {
      if (n < 0 || queued.has(n) || t.kid[n] < 0) return;
      queued.add(n);
      (byDepth[t.depth[n]] ??= []).push(n);
    };
    for (const n of next) queue(n);
    const waiting = [];
    const later = [];
    const stuck = (...kids) => {
      for (const kid of kids) if (t.kid[kid] >= 0 && !tried.has(kid)) later.push(kid);
    };
    let now = 0;
    for (let depth = byDepth.length - 1; depth >= 0; depth -= 1) {
      const bucket = byDepth[depth];
      if (!bucket) continue;
      for (let at = 0; at < bucket.length; at += 1) {
        const n = bucket[at];
        // (Its diamond may have joined it already.)
        if (t.kid[n] < 0) {
          queue(t.up[n]);
          continue;
        }
        tried.add(n);
        const done = merge(t, map, n, stuck);
        if (done === true) {
          now += 1;
          queue(t.up[n]);
          if (partner >= 0) queue(t.up[partner]);
        } else if (done === WAIT) waiting.push(n);
      }
    }
    joined += now;
    // (Halves of halves not tried yet are tried next round, and those that waited on them after them.)
    next = later.length > 0 ? [...later, ...waiting] : [];
  }
  return joined;
};

// A leaf's holder changed, its totals kept.
export const setHold = (t, n, hold) => {
  const was = t.hold[n];
  if (was === hold) return;
  const cells = CELLS[t.depth[n]];
  addHeld(t, t.reg[n], was, -cells);
  addHeld(t, t.reg[n], hold, cells);
  t.hold[n] = hold;
};

// ---- made from the map ---------------------------------------------------------------------------------------------

const bases = new WeakMap();
// The tree of a map as nobody has painted it: every region's border and coast cut to its depth, conforming. Made
// once a map and copied for each ground (cloneTree).
export const baseTree = (atlas) => {
  let made = bases.get(atlas);
  if (made) return made;
  const map = mapOf(atlas);
  const t = emptyTree(map.count, 1 << 20);
  t.size = ROOTS;
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      const root = (row * COLS + col) * 2;
      for (let half = 0; half < 2; half += 1) {
        const n = root + half;
        t.kid[n] = -1;
        t.up[n] = -1;
        t.ax[n] = col * SIDE + half * SIDE;
        t.ay[n] = row * SIDE + half * SIDE;
        t.dir[n] = half === 0 ? 1 : 5;
        t.depth[n] = 0;
      }
    }
  }
  const all = new Int32Array(map.edgeCount);
  for (let edge = 0; edge < all.length; edge += 1) all[edge] = edge;
  const v = new Float64Array(6);
  // (Cut as the borders ask, not yet conforming: each half told the edges of its parent's that run through it.)
  const cut = (n, from) => {
    cornersOf(t, n, v);
    const { mixed, target, list } = mixOf(map, v, from, true);
    t.flag[n] = mixed ? MIXED : 0;
    if (!mixed || t.depth[n] >= target) {
      t.reg[n] = regionOfCorners(map, v);
      return;
    }
    const c = halve(t, n);
    const edges = Int32Array.from(list);
    cut(c, edges);
    cut(c + 1, edges);
  };
  for (let n = 0; n < ROOTS; n += 1) cut(n, all);
  // Made conforming. Across its long edge a leaf meets one as deep or one shallower (whose short side its long edge
  // is); across a short side, one as deep or one deeper. Where the leaf across is shallower than that, it is halved
  // (conforming: split); where it is deeper, the leaf itself is. Over and over until nothing more is.
  for (let changed = true; changed;) {
    changed = false;
    forEachLeaf(t, (n) => {
      for (let edge = 0; edge < 3 && t.kid[n] < 0; edge += 1) {
        const b = across(t, n, edge);
        if (b < 0) continue;
        const least = edge === 0 ? t.depth[n] - 1 : t.depth[n];
        if (t.depth[b] < least) {
          changed = true;
          split(t, map, b);
        } else if (t.depth[b] > least + 1) {
          changed = true;
          split(t, map, n);
        }
      }
    });
  }
  // (The totals, from the leaves.)
  forEachLeaf(t, (n) => addRegion(t, t.reg[n], CELLS[t.depth[n]]));
  made = { t, map };
  bases.set(atlas, made);
  return made;
};

// A tree copied (its arrays cut to what is used, with room to grow).
export const cloneTree = (t) => {
  const cap = Math.max(1024, Math.ceil(t.size * 1.25));
  const out = { cap, size: t.size, free: [...t.free], regions: t.regions, regionCells: t.regionCells.slice(), held: new Map() };
  for (const [name, Type] of FIELDS) {
    const made = new Type(cap);
    made.set(t[name].subarray(0, t.size));
    out[name] = made;
  }
  for (const [region, each] of t.held) out.held.set(region, new Map(each));
  return out;
};

// ---- walking it ----------------------------------------------------------------------------------------------------

// Every leaf, in the tree's order (root by root, the half on L's side first).
export const forEachLeaf = (t, visit) => {
  const stack = [];
  for (let n = ROOTS - 1; n >= 0; n -= 1) stack.push(n);
  while (stack.length > 0) {
    const n = stack.pop();
    const c = t.kid[n];
    if (c < 0) visit(n);
    else {
      stack.push(c + 1);
      stack.push(c);
    }
  }
};
// Every leaf whose triangle meets a box (in units), in the tree's order.
export const forEachLeafIn = (t, west, south, east, north, visit) => {
  const v = new Float64Array(6);
  const stack = [];
  for (let n = ROOTS - 1; n >= 0; n -= 1) stack.push(n);
  while (stack.length > 0) {
    const n = stack.pop();
    cornersOf(t, n, v);
    if (Math.max(v[0], v[2], v[4]) < west || Math.min(v[0], v[2], v[4]) > east || Math.max(v[1], v[3], v[5]) < south || Math.min(v[1], v[3], v[5]) > north) continue;
    const c = t.kid[n];
    if (c < 0) visit(n);
    else {
      stack.push(c + 1);
      stack.push(c);
    }
  }
};
// How many leaves, and nodes in use.
export const countOf = (t) => {
  let leaves = 0;
  forEachLeaf(t, () => {
    leaves += 1;
  });
  return { leaves, nodes: t.size - 2 * t.free.length };
};

// A region's box on the flat world, in units, kept with the map: [west, south, east, north] (a region across the
// 180th meridian: the whole width of the world).
export const regionBox = (map, region) => {
  let box = map.box.get(region);
  if (box) return box;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const shape of map.atlas.regions[region].shapes) {
    west = Math.min(west, toX(shape.west));
    east = Math.max(east, toX(shape.east));
    south = Math.min(south, toY(shape.south));
    north = Math.max(north, toY(shape.north));
  }
  if (west < 0 || east > X_TURN) {
    west = 0;
    east = X_TURN;
  }
  box = [west - 2, south - 2, east + 2, north + 2];
  map.box.set(region, box);
  return box;
};
// Every leaf of a region.
export const forEachLeafOf = (t, map, region, visit) => {
  const [west, south, east, north] = regionBox(map, region);
  forEachLeafIn(t, west, south, east, north, (n) => {
    if (t.reg[n] === region) visit(n);
  });
};

// The leaves joined to some first ones across their edges, through those a test says yes to (`ok(n)`), the first
// ones too only where it does: in the order they were reached.
export const flood = (t, starts, ok) => {
  const seen = new Set();
  const out = [];
  for (const n of starts) {
    if (n < 0 || seen.has(n)) continue;
    seen.add(n);
    if (ok(n)) out.push(n);
  }
  for (let at = 0; at < out.length; at += 1) {
    const n = out[at];
    for (let edge = 0; edge < 3; edge += 1) {
      const next = across(t, n, edge);
      if (next < 0 || seen.has(next)) continue;
      seen.add(next);
      if (ok(next)) out.push(next);
    }
  }
  return out;
};

// ---- a leaf's name -------------------------------------------------------------------------------------------------

const TOP = CELLS[0];
// A node as a number: its root, and the halves taken from it written as a fraction of 2 to the 30th, left-aligned (so
// that the tree's order is the order of the numbers), with its depth: [code, depth].
export const codeOf = (t, n) => {
  let pos = 0;
  let k = n;
  const depth = t.depth[n];
  while (t.up[k] >= 0) {
    const parent = t.up[k];
    if (k !== t.kid[parent]) pos += CELLS[t.depth[k] - 1] / 2;
    k = parent;
  }
  return k * TOP + pos;
};
// The node a code names, made where the tree is coarser there (halved down to it, conforming): the leaf of that code,
// or a node of it with finer leaves under it.
export const ensure = (t, map, code, depth) => {
  let n = Math.floor(code / TOP);
  let pos = code - n * TOP;
  for (let at = 0; at < depth; at += 1) {
    if (t.kid[n] < 0) split(t, map, n);
    const half = CELLS[at] / 2;
    if (pos >= half) {
      pos -= half;
      n = t.kid[n] + 1;
    } else n = t.kid[n];
  }
  return n;
};
// A code's triangle without a tree: [ax, ay, lx, ly, rx, ry] (for the map, which draws from codes alone).
export const cornersOfCode = (code, depth) => {
  const root = Math.floor(code / TOP);
  let pos = code - root * TOP;
  const square = root >> 1;
  const col = square % COLS;
  const row = (square - col) / COLS;
  let ax = col * SIDE + (root & 1) * SIDE;
  let ay = row * SIDE + (root & 1) * SIDE;
  let dir = root & 1 ? 5 : 1;
  for (let at = 0; at < depth; at += 1) {
    const m = MAG[at];
    const mx = ax + DX[dir] * m;
    const my = ay + DY[dir] * m;
    const half = CELLS[at] / 2;
    ax = mx;
    ay = my;
    if (pos >= half) {
      pos -= half;
      dir = (dir + 5) & 7;
    } else dir = (dir + 3) & 7;
  }
  const m = MAG[depth];
  const hx = DX[dir] * m;
  const hy = DY[dir] * m;
  return [ax, ay, ax + hx - hy, ay + hy + hx, ax + hx + hy, ay + hy - hx];
};
