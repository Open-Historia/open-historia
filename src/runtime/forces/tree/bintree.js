/*! Open Historia — forces: the ground tree, the whole map in right triangles halved where there is detail © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The ground as one map: the world laid flat with every piece its true size
// (project.js), cut into right triangles, each halved along its long edge
// where there is detail to keep (a binary triangle tree, as terrain meshes are
// cut: RTIN, ROAM) and two halves joined again where there is none. A
// triangle that is not cut further is a leaf, and a leaf is one thing all
// through:
//
//   reg     the region of the map it lies in (that of its middle), or SEA
//   hold    who holds its ground of that region: 0 for the region's holder in
//           the records, else a holder of the ground's own list (ground.js)
//   flag    MIXED where a region's border or a coast runs through it
//   side    of a leaf a region's border runs through, who holds its ground of
//           each OTHER region it reaches into (`t.side`, only where that is
//           not the region's holder in the records): a place is held as its
//           own region's ground in the leaf it lies in is, never as the
//           ground of the region beside it, however small the leaf's piece of
//           its region is
//   held    of each region, the ground each holder other than its holder in
//           the records has (`t.held`), and the ground of the region in all
//           (`t.regionCells`): each leaf's ground of each region it reaches
//           counted as the region's outline clipped by the leaf (partsOf), its
//           own region's and its side's alike, in the finest triangles. So a
//           region's shares are the tree's own measure of it, both sides of
//           the sum, on every map whatever its projection
//
// Small triangles lie only where there is detail: along the regions' borders
// and the coasts (BORDER_DEPTH, 14 km), and where troops have painted ground
// (FRONT_DEPTH, under a kilometre): a border is cut finer where ground on it is
// painted, and only there, so the tree grows with the war, not with the map.
// Everywhere else a triangle is as big as the ground under it is all one: one
// region, one holder.
//
// The tree is kept CONFORMING: no corner of one leaf lies part way along the
// edge of another (split forces the neighbour across a long edge to be halved
// first, as ROAM does), so each edge of a leaf is the whole of one edge of the
// leaf across it, and every leaf has three neighbours at most. Each leaf keeps
// them (`nb`, three a node: across its long edge, the side from its right
// angle to L, the side from R to its right angle), kept as leaves are halved
// and joined, so a neighbour is found without looking from the root. The world
// is a whole turn: the leaves along the 180th meridian are neighbours of those
// across it (project.js), and a region across it is one piece of ground. (A
// flat map, a sheet with edges, is not joined round.)
//
// Corners are whole numbers of units, and a leaf's area (and its ground of
// each region, rounded once, the same every time it is asked) is a whole number
// of the finest triangles (CELLS), so totals add and take away exactly: the
// same on every machine, whatever order the sums come in.
//
// A tree is plain data (typed arrays, a list, Maps): a checkpoint copies it
// (copy.js), a worker is handed it, and a tree made from the copy goes on as
// the one copied would. What never changes (the map's borders filed by place)
// is kept per map (mapOf), not in the tree.
//
// Pure, the same on every machine, and runs in bare node.

import { inRegion } from "../atlas.js";
import { COLS, ROWS, SIDE, SIDE_KM, X_MOST, Y_MOST, toLat, toLng, toX, toY } from "./project.js";

export const SEA = 0xffff;
export const MIXED = 1;
// The deepest a leaf may go (0.22 km on a short side), the depth a front is painted to (0.9 km), and the depth the
// map's borders and coasts are cut to where nobody has painted (14 km).
export const MAX_DEPTH = 30;
export const FRONT_DEPTH = 26;
export const BORDER_DEPTH = 18;
// The map's borders are filed by squares of 2 to the 16th units (28 km).
const GRID = 65536;
const GRID_COLS = X_MOST / GRID;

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

// The arrays a node is kept in, `nb` three to a node.
const FIELDS = [["kid", Int32Array, 1], ["up", Int32Array, 1], ["nb", Int32Array, 3], ["ax", Int32Array, 1], ["ay", Int32Array, 1], ["dir", Uint8Array, 1], ["depth", Uint8Array, 1], ["reg", Uint16Array, 1], ["hold", Uint16Array, 1], ["flag", Uint8Array, 1]];

const grow = (t, need) => {
  if (need <= t.cap) return;
  let cap = t.cap;
  while (cap < need) cap *= 2;
  for (const [name, Type, per] of FIELDS) {
    const made = new Type(cap * per);
    made.set(t[name]);
    t[name] = made;
  }
  t.cap = cap;
};

// A place's x brought into the world's one turn.
const wrapX = (x) => (x < 0 ? x + X_MOST : x >= X_MOST ? x - X_MOST : x);

// ---- the map's borders, filed by place, once a map ----------------------------------------------------------------

const maps = new WeakMap();
// The map as the tree reads it: its borders and coasts as straight edges on the flat world (x0, y0, x1, y1, the two
// regions either side, a and b, SEA for the coast), filed by squares; and the region at a place. A border across the
// 180th meridian is filed on both sides of it. Of each edge, which side of it each region lies (leftA, leftB: 1 where
// the region lies to the left going from its first end to its other, as its ring has it), and whether it lies inside
// its region (`inner`: two shapes of one region meet along it).
export const mapOf = (atlas) => {
  let made = maps.get(atlas);
  if (made) return made;
  const count = atlas.regions.length;
  const flat = atlas.measure?.flat === true;
  const seen = new Map();
  const xs0 = [];
  const ys0 = [];
  const xs1 = [];
  const ys1 = [];
  const sideA = [];
  const sideB = [];
  const leftA = [];
  const leftB = [];
  const inner = [];
  for (const record of atlas.regions) {
    for (const shape of record.shapes) {
      shape.rings.forEach(({ xs, ys }, ring) => {
        // (Which way the ring goes round: its region lies to the left of an outline drawn anticlockwise, and of a hole
        // drawn clockwise.)
        let turned = 0;
        for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) turned += xs[before] * ys[at] - xs[at] * ys[before];
        const left = ring === 0 ? turned > 0 : turned < 0;
        for (let at = 0; at < xs.length; at += 1) {
          const next = (at + 1) % xs.length;
          const a = `${Math.round(xs[at] * 1e6)},${Math.round(ys[at] * 1e6)}`;
          const b = `${Math.round(xs[next] * 1e6)},${Math.round(ys[next] * 1e6)}`;
          if (a === b) continue;
          const key = a < b ? `${a}|${b}` : `${b}|${a}`;
          const known = seen.get(key);
          if (known !== undefined) {
            // (Met again: the region across it, going the way its own ring goes.)
            const along = known.start === a;
            for (const edge of known.edges) {
              if (sideA[edge] !== record.index && sideB[edge] === SEA) {
                sideB[edge] = record.index;
                leftB[edge] = (along ? left : !left) ? 1 : 0;
              } else if (sideA[edge] === record.index && sideB[edge] === SEA) inner[edge] = 1;
            }
            continue;
          }
          const madeEdges = [];
          const turns = [0];
          if (!flat && (xs[at] > 180 || xs[next] > 180)) turns.push(-360);
          if (!flat && (xs[at] < -180 || xs[next] < -180)) turns.push(360);
          for (const turn of turns) {
            madeEdges.push(sideA.length);
            xs0.push(toX(xs[at] + turn));
            ys0.push(toY(ys[at]));
            xs1.push(toX(xs[next] + turn));
            ys1.push(toY(ys[next]));
            sideA.push(record.index);
            sideB.push(SEA);
            leftA.push(left ? 1 : 0);
            leftB.push(0);
            inner.push(0);
          }
          seen.set(key, { edges: madeEdges, start: a });
        }
      });
    }
  }
  seen.clear();
  const edgeCount = sideA.length;
  const edges = { x0: Float64Array.from(xs0), y0: Float64Array.from(ys0), x1: Float64Array.from(xs1), y1: Float64Array.from(ys1), a: Uint16Array.from(sideA), b: Uint16Array.from(sideB), leftA: Uint8Array.from(leftA), leftB: Uint8Array.from(leftB), inner: Uint8Array.from(inner) };
  // Filed by every square an edge's box meets.
  const lists = new Map();
  for (let edge = 0; edge < edgeCount; edge += 1) {
    const gx0 = Math.floor(Math.min(edges.x0[edge], edges.x1[edge]) / GRID);
    const gx1 = Math.floor(Math.max(edges.x0[edge], edges.x1[edge]) / GRID);
    const gy0 = Math.floor(Math.min(edges.y0[edge], edges.y1[edge]) / GRID);
    const gy1 = Math.floor(Math.max(edges.y0[edge], edges.y1[edge]) / GRID);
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
    const region = atlas.regionAt(toLng(wrapX(x)), toLat(y));
    return region < 0 ? SEA : region;
  };
  made = { atlas, count, flat, edges, edgeCount, grid, regionOf, box: new Map(), parts: triangleStore() };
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
const onStretch = (px, py, qx, qy, rx, ry) => Math.min(px, qx) <= rx && rx <= Math.max(px, qx) && Math.min(py, qy) <= ry && ry <= Math.max(py, qy);
const segmentsMeet = (ax, ay, bx, by, cx, cy, dx, dy) => {
  const d1 = orient(cx, cy, dx, dy, ax, ay);
  const d2 = orient(cx, cy, dx, dy, bx, by);
  const d3 = orient(ax, ay, bx, by, cx, cy);
  const d4 = orient(ax, ay, bx, by, dx, dy);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (d1 === 0 && onStretch(cx, cy, dx, dy, ax, ay)) || (d2 === 0 && onStretch(cx, cy, dx, dy, bx, by)) || (d3 === 0 && onStretch(ax, ay, bx, by, cx, cy)) || (d4 === 0 && onStretch(ax, ay, bx, by, dx, dy));
};
// Whether an edge of the map runs through a triangle (or lies in it).
const edgeIn = (v, px, py, qx, qy) => {
  if (inTriangle(v, px, py) || inTriangle(v, qx, qy)) return true;
  return segmentsMeet(px, py, qx, qy, v[0], v[1], v[2], v[3]) || segmentsMeet(px, py, qx, qy, v[2], v[3], v[4], v[5]) || segmentsMeet(px, py, qx, qy, v[4], v[5], v[0], v[1]);
};

// Whether the map's borders run through a triangle: { mixed, list } (`list` the edges that do, where asked). `from`
// the edges to look among (its parent's, while the tree is first made), else those filed round it.
const mixOf = (map, v, from = null, keepList = false) => {
  const west = Math.min(v[0], v[2], v[4]);
  const east = Math.max(v[0], v[2], v[4]);
  const south = Math.min(v[1], v[3], v[5]);
  const north = Math.max(v[1], v[3], v[5]);
  let mixed = false;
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
          if (!keepList && mixed) return { mixed, list };
          look(bucket[at]);
        }
      }
    }
  }
  return { mixed, list };
};
const regionOfCorners = (map, v) => map.regionOf((v[0] + v[2] + v[4]) / 3, (v[1] + v[3] + v[5]) / 3);

// What a map keeps of a triangle's own (its regions, its ground of each): by its direction and depth, then by its right
// angle's x, a Map by its y. (Whole numbers each, not one number made of them: such a number past a small integer is
// made anew on every asking.) Past `most` triangles kept, all are let go and asked again.
const keptOf = (store, t, n, most) => {
  if (store.count >= most) {
    store.by.fill(undefined);
    store.count = 0;
  }
  const slot = t.dir[n] * 32 + t.depth[n];
  let byX = store.by[slot];
  if (!byX) {
    byX = new Map();
    store.by[slot] = byX;
  }
  let byY = byX.get(t.ax[n]);
  if (!byY) {
    byY = new Map();
    byX.set(t.ax[n], byY);
  }
  return byY;
};
const triangleStore = () => ({ by: new Array(8 * 32), count: 0 });

// The regions a leaf reaches into: its own and those either side of each border through it (a coast's sea left out), in
// their order. Kept by the map, as what never changes is: the same list for every leaf of the same triangle, asked
// again and again of the leaves along the borders (painting, specks, rooms), and never to be changed by who asks.
const NO_REGIONS = Object.freeze([]);
const REGIONS_KEPT_MOST = 1 << 19;
export const regionsIn = (t, map, n) => {
  const own = t.reg[n];
  if (!(t.flag[n] & MIXED)) {
    if (own === SEA) return NO_REGIONS;
    map.alone ??= [];
    return map.alone[own] ??= Object.freeze([own]);
  }
  const store = map.reach ??= triangleStore();
  const kept = keptOf(store, t, n, REGIONS_KEPT_MOST);
  let found = kept.get(t.ay[n]);
  if (found) return found;
  const { list } = mixOf(map, cornersOf(t, n, scratchRegions), null, true);
  found = own === SEA ? [] : [own];
  for (const edge of list) {
    for (const region of [map.edges.a[edge], map.edges.b[edge]]) if (region !== SEA && !found.includes(region)) found.push(region);
  }
  found.sort((one, other) => one - other);
  Object.freeze(found);
  store.count += 1;
  kept.set(t.ay[n], found);
  return found;
};
const scratchRegions = new Float64Array(6);
// The map's borders and coasts that run through a leaf: their edges' numbers (map.edges).
export const bordersIn = (t, map, n) => (t.flag[n] & MIXED ? mixOf(map, cornersOf(t, n, scratchRegions), null, true).list : []);

// ---- the tree ------------------------------------------------------------------------------------------------------

const emptyTree = (count, cap) => {
  const t = { cap, size: 0, free: [], regions: count, regionCells: new Float64Array(count), held: new Map(), side: new Map(), sides: new Map(), cut: new Set(), stamps: new Map() };
  for (const [name, Type, per] of FIELDS) t[name] = new Type(cap * per);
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

// The leaf a place lies in (x, y in units; x of any turn of the world), or -1 off the world.
export const locate = (t, x, y) => {
  let n = rootOf(wrapX(x), y);
  if (n < 0) return -1;
  const px = wrapX(x);
  const { kid, ax, ay, dir } = t;
  const nodeDepth = t.depth;
  while (kid[n] >= 0) {
    const m = MAG[nodeDepth[n]];
    const d = dir[n];
    const side = DX[d] * m * (y - ay[n]) - DY[d] * m * (px - ax[n]);
    n = side >= 0 ? kid[n] : kid[n] + 1;
  }
  return n;
};

// Whether a node's triangle holds a place (on its edges too).
const holds = (t, n, x, y) => inTriangle(cornersOf(t, n, scratchHold), x, y);
const scratchHold = new Float64Array(6);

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

// The leaf across one edge of a leaf (0 its long edge, 1 the side from A to L, 2 from R to A), or -1 off the world.
export const across = (t, n, edge) => t.nb[n * 3 + edge];

// The leaf across an edge found by place: a quarter of a unit past the middle of the edge (while the tree is first
// made, before its leaves know their neighbours). -1 off the world, or past its edge on a flat map.
const acrossByPlace = (t, map, n, edge) => {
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
  const px = x + DX[out] * 0.25;
  if (map.flat && (px < 0 || px >= X_MOST)) return -1;
  return locate(t, px, y + DY[out] * 0.25);
};

// (Each region's ground counted as changed: whenever what is painted of it, or all of it, is counted otherwise, its own
// leaves' holds or its side of a leaf beside it, by a stroke of paint or by a leaf its border runs through being halved
// or joined, whose halves' ground of each region is rounded to whole cells each. What is asked of a region's ground is
// kept by it: ground.js versionOf.)
const stamp = (t, region) => {
  if (!t.stamps) t.stamps = new Map();
  t.stamps.set(region, (t.stamps.get(region) ?? 0) + 1);
};
// How often a region's painted ground has been counted otherwise.
export const stampOf = (t, region) => t.stamps?.get(region) ?? 0;

const addHeld = (t, region, hold, cells) => {
  if (hold === 0 || region === SEA) return;
  if (cells !== 0) stamp(t, region);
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
// A node's ground of every region it reaches counted in (sign 1) or out (-1) of the regions' totals. (A node a border
// runs through, halved or joined, may count a region's ground in all otherwise by the cells its parts are rounded to:
// the region's ground is counted as changed, stamp.)
const countRegions = (t, map, n, sign, list = null) => {
  if (!(t.flag[n] & MIXED) || t.depth[n] < BORDER_DEPTH) {
    if (t.reg[n] === SEA) return;
    t.regionCells[t.reg[n]] += sign * CELLS[t.depth[n]];
    if (t.flag[n] & MIXED) stamp(t, t.reg[n]);
    return;
  }
  const parts = partsOf(t, map, n, list);
  for (let at = 0; at < parts.length; at += 2) {
    t.regionCells[parts[at]] += sign * parts[at + 1];
    stamp(t, parts[at]);
  }
};

// Who holds a leaf's ground of a region: its hold where it is that region's leaf, else its side's (0 none).
export const holdIn = (t, n, region) => (t.reg[n] === region ? t.hold[n] : t.side.get(n)?.get(region) ?? 0);
// A leaf's ground of another region than its own given a holder (0: that region's holder in the records again).
export const setSide = (t, map, n, region, hold) => {
  let each = t.side.get(n);
  const was = each?.get(region) ?? 0;
  if (was === hold) return;
  stamp(t, region);
  const cells = partIn(t, map, n, region);
  addHeld(t, region, was, -cells);
  addHeld(t, region, hold, cells);
  if (hold === 0) {
    each.delete(region);
    if (each.size === 0) t.side.delete(n);
  } else {
    if (!each) {
      each = new Map();
      t.side.set(n, each);
    }
    each.set(region, hold);
  }
  const count = (t.sides.get(region) ?? 0) + (hold === 0 ? -1 : was === 0 ? 1 : 0);
  if (count > 0) t.sides.set(region, count);
  else t.sides.delete(region);
};
// Whether any of a region's ground is painted (held by another than its holder in the records): its own leaves'
// or its side of a leaf of the region beside it.
export const anyPainted = (t, region) => t.held.has(region) || t.sides.has(region);

// A node's two halves made (no more): the half on L's side first. Their region, holder and flag are their parent's.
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

// A leaf halved, its halves told what lies in them, and the totals kept. A half of a leaf a border runs through
// keeps who held each region's ground of the leaf: its own region's as its hold, the others' as its side.
const divide = (t, map, n) => {
  const c = halve(t, n);
  if (!(t.flag[n] & MIXED)) return c;
  const parentReg = t.reg[n];
  const parentHold = t.hold[n];
  // (Copied: the parent's own is let go below.)
  const parentSide = t.side.has(n) ? new Map(t.side.get(n)) : null;
  countRegions(t, map, n, -1);
  addHeld(t, parentReg, parentHold, -partIn(t, map, n, parentReg));
  if (parentSide) for (const region of [...parentSide.keys()]) setSide(t, map, n, region, 0);
  const heldOf = (region) => (region === parentReg ? parentHold : parentSide?.get(region) ?? 0);
  for (let half = 0; half < 2; half += 1) {
    const k = c + half;
    const v = cornersOf(t, k, scratch);
    const { mixed, list } = mixOf(map, v, null, t.depth[k] >= BORDER_DEPTH);
    t.flag[k] = mixed ? MIXED : 0;
    t.reg[k] = regionOfCorners(map, v);
    t.hold[k] = t.reg[k] === SEA ? 0 : heldOf(t.reg[k]);
    countRegions(t, map, k, 1, list);
    addHeld(t, t.reg[k], t.hold[k], partIn(t, map, k, t.reg[k]));
    if (mixed && (parentSide || (parentHold && t.reg[k] !== parentReg))) {
      for (const region of regionsIn(t, map, k)) if (region !== t.reg[k] && heldOf(region)) setSide(t, map, k, region, heldOf(region));
    }
  }
  return c;
};

// Of a leaf X beside a node, its neighbour `from` made `to`.
const relink = (t, x, from, to) => {
  if (x < 0) return;
  for (let edge = 0; edge < 3; edge += 1) {
    if (t.nb[x * 3 + edge] === from) {
      t.nb[x * 3 + edge] = to;
      return;
    }
  }
};
// A leaf's halves told their neighbours (and its neighbours told them): its long edge's partner `b` (as deep, halved
// with it, its halves `d`) or -1. The half on L's side has A to L as its long edge and lies, across its side from R to
// its right angle, beside the partner's half on R's side; the other the other way about.
const linkHalves = (t, n, c, b, d) => {
  const left = t.nb[n * 3 + 1];
  const right = t.nb[n * 3 + 2];
  t.nb[c * 3] = left;
  t.nb[c * 3 + 1] = c + 1;
  t.nb[c * 3 + 2] = b >= 0 ? d + 1 : -1;
  t.nb[(c + 1) * 3] = right;
  t.nb[(c + 1) * 3 + 1] = b >= 0 ? d : -1;
  t.nb[(c + 1) * 3 + 2] = c;
  relink(t, left, n, c);
  relink(t, right, n, c + 1);
};

// A leaf halved keeping the tree conforming: the leaf across its long edge, where it is larger, is halved first (and
// so on outward), and the one across it as large is halved with it. `onSplit(n)` is told of every node halved.
export const split = (t, map, n, onSplit = null) => {
  if (t.kid[n] >= 0) return;
  let b = t.nb[n * 3];
  if (b >= 0 && t.depth[b] < t.depth[n]) {
    split(t, map, b, onSplit);
    b = t.nb[n * 3];
  }
  const c = divide(t, map, n);
  let d = -1;
  if (b >= 0) d = divide(t, map, b);
  linkHalves(t, n, c, b, d);
  if (b >= 0) linkHalves(t, b, d, n, c);
  if (onSplit) onSplit(n);
  if (b >= 0 && onSplit) onSplit(b);
};

// Whether a node's two halves may be one leaf again: both leaves, alike, and the whole no finer than the map's borders
// through it ask. Ground of a leaf a border runs through, painted, is kept as finely as it was painted (joined, a leaf of
// it would reach over the border into ground nobody painted). The flag the whole would have; else WAIT (not yet: its
// halves are not leaves, or not alike) or NEVER (the map's borders through it are to be cut as finely as it is).
const WAIT = -1;
const NEVER = -2;
// (The region the whole is of, where its halves' differ: that of its middle.)
let joinedRegion = -1;
const joinable = (t, map, n) => {
  const c = t.kid[n];
  if (c < 0 || t.kid[c] >= 0 || t.kid[c + 1] >= 0) return WAIT;
  if (t.hold[c] !== t.hold[c + 1] || t.side.has(c) || t.side.has(c + 1)) return WAIT;
  joinedRegion = t.reg[c];
  if (!((t.flag[c] | t.flag[c + 1]) & MIXED) && t.reg[c] === t.reg[c + 1]) return 0;
  if (t.hold[c] !== 0) return WAIT;
  const v = cornersOf(t, n, scratch);
  const { mixed } = mixOf(map, v);
  if (mixed && t.depth[n] < BORDER_DEPTH) return NEVER;
  joinedRegion = regionOfCorners(map, cornersOf(t, n, scratch));
  return mixed ? MIXED : 0;
};
const join = (t, map, n, flag, region) => {
  const c = t.kid[n];
  for (let half = 0; half < 2; half += 1) {
    countRegions(t, map, c + half, -1);
    addHeld(t, t.reg[c + half], t.hold[c + half], -partIn(t, map, c + half, t.reg[c + half]));
  }
  const left = t.nb[c * 3];
  const right = t.nb[(c + 1) * 3];
  t.nb[n * 3 + 1] = left;
  t.nb[n * 3 + 2] = right;
  relink(t, left, c, n);
  relink(t, right, c + 1, n);
  t.reg[n] = region;
  t.hold[n] = t.hold[c];
  t.flag[n] = flag;
  countRegions(t, map, n, 1);
  addHeld(t, t.reg[n], t.hold[n], partIn(t, map, n, t.reg[n]));
  t.kid[n] = -1;
  t.free.push(c);
};
// The node across a node's long edge, as deep as it is (its halves beside the node's), or -1 at the world's edge.
const partnerOf = (t, n) => {
  let x = t.nb[t.kid[n] * 3 + 2];
  if (x < 0) return -1;
  while (t.depth[x] > t.depth[n] + 1) x = t.up[x];
  return t.depth[x] === t.depth[n] + 1 ? t.up[x] : -1;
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
  const b = partnerOf(t, n);
  partner = b;
  let other = -1;
  if (b >= 0) {
    other = joinable(t, map, b);
    if (other < 0) {
      if (other === WAIT && stuck && t.kid[b] >= 0) stuck(t.kid[b], t.kid[b] + 1);
      return other;
    }
  }
  const otherRegion = joinedRegion;
  join(t, map, n, flag, region);
  if (b >= 0) join(t, map, b, other, otherRegion);
  t.nb[n * 3] = b;
  if (b >= 0) t.nb[b * 3] = n;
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
export const setHold = (t, map, n, hold) => {
  const was = t.hold[n];
  if (was === hold) return;
  const cells = partIn(t, map, n, t.reg[n]);
  addHeld(t, t.reg[n], was, -cells);
  addHeld(t, t.reg[n], hold, cells);
  t.hold[n] = hold;
};
// A leaf's ground of a region given a holder: its hold where it is that region's leaf, else its side.
export const setHoldIn = (t, map, n, region, hold) => {
  if (t.reg[n] === region) setHold(t, map, n, hold);
  else setSide(t, map, n, region, hold);
};

// ---- how much of each region a leaf holds --------------------------------------------------------------------------

// The finest triangle's area in square units, and how far a place on a leaf's edge is moved into it to be asked which
// regions it lies in (a share of the way to its middle).
const CELL_UNITS2 = (SIDE * SIDE) / 2 / CELLS[0];
const INTO = 1e-7;
// Parts kept per map, past which they are let go and worked out again as asked.
const PARTS_KEPT_MOST = 1 << 19;
const corner = new Float64Array(6);
const pieces = [];
// A node's ground of each region it reaches: [region, cells, ...] in the order of regionsIn, whole numbers of the
// finest triangles, the same every time it is asked. A node no border runs through is all its region's; one coarser
// than the borders through it (uncut) all its middle's region's, as it meets no region the tree is cut for; any other
// one its borders run through holds of each region the region's outline clipped by the triangle, measured on the flat
// world (where every piece is its true size): along each of the region's edges inside it, and along each stretch of
// the triangle's own edges that lies in the region (Green's theorem), rounded once to whole cells. Kept by the map: it
// is the map's alone.
export const partsOf = (t, map, n, list = null) => {
  const depth = t.depth[n];
  const reg = t.reg[n];
  if (!(t.flag[n] & MIXED) || depth < BORDER_DEPTH) return reg === SEA ? [] : [reg, CELLS[depth]];
  const store = map.parts;
  const kept = keptOf(store, t, n, PARTS_KEPT_MOST);
  let parts = kept.get(t.ay[n]);
  if (parts) return parts;
  parts = measureParts(map, cornersOf(t, n, corner), depth, reg, list);
  store.count += 1;
  kept.set(t.ay[n], parts);
  return parts;
};
// A node's ground of one region, in the finest triangles (0 where it reaches none of it).
export const partIn = (t, map, n, region) => {
  if (region === SEA) return 0;
  if (!(t.flag[n] & MIXED) || t.depth[n] < BORDER_DEPTH) return t.reg[n] === region ? CELLS[t.depth[n]] : 0;
  const parts = partsOf(t, map, n);
  for (let at = 0; at < parts.length; at += 2) if (parts[at] === region) return parts[at + 1];
  return 0;
};
// The same of a triangle named by its code (painted.js), with no tree: what a world's kept ground holds of a region.
export const partOfCode = (map, code, depth, region) => {
  const v = cornersOfCode(code, depth);
  const reg = regionOfCorners(map, v);
  if (!mixOf(map, v).mixed || depth < BORDER_DEPTH) return reg === region && region !== SEA ? CELLS[depth] : 0;
  const parts = measureParts(map, v, depth, reg);
  for (let at = 0; at < parts.length; at += 2) if (parts[at] === region) return parts[at + 1];
  return 0;
};
// A region's whole area on the flat world in the finest triangles, from its outline (not rounded leaf by leaf): what a
// world's kept ground is measured against where its shares were not kept (saved.js).
export const regionCellsOf = (map, region) => {
  map.areas ??= new Map();
  let area = map.areas.get(region);
  if (area !== undefined) return area;
  area = 0;
  for (const shape of map.atlas.regions[region].shapes) {
    shape.rings.forEach(({ xs, ys }, ring) => {
      let twice = 0;
      for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) twice += toX(xs[before]) * toY(ys[at]) - toX(xs[at]) * toY(ys[before]);
      area += (ring === 0 ? 1 : -1) * Math.abs(twice / 2);
    });
  }
  area = Math.max(0, area) / CELL_UNITS2;
  map.areas.set(region, area);
  return area;
};
// Whether a corner of the tree (x, y in units) lies in a region, kept by the map: a corner is shared by the leaves round
// it and by a leaf's halves, and is asked once.
const CORNERS_KEPT_MOST = 1 << 20;
const cornerIn = (map, region, x, y) => {
  map.corners ??= new Map();
  let kept = map.corners.get(region);
  if (!kept) {
    kept = new Map();
    map.corners.set(region, kept);
  }
  const wrapped = x < 0 ? x + X_MOST : x >= X_MOST ? x - X_MOST : x;
  const key = wrapped * 67108864 + y;
  let inside = kept.get(key);
  if (inside === undefined) {
    inside = inRegion(map.atlas, region, toLng(wrapped), toLat(y));
    if ((map.cornersKept = (map.cornersKept ?? 0) + 1) > CORNERS_KEPT_MOST) {
      map.corners.clear();
      map.cornersKept = 1;
      kept = new Map();
      map.corners.set(region, kept);
    }
    kept.set(key, inside);
  }
  return inside;
};
const onCorner = [false, false, false];
const inCorner = [false, false, false];
// (Worked out: a triangle's corners `v`, its depth and its middle's region; `given`, the map's edges through it where
// they are known.)
const measureParts = (map, v, depth, reg, given = null) => {
  const { edges, atlas } = map;
  const list = given ?? mixOf(map, v, null, true).list;
  const regions = reg === SEA ? [] : [reg];
  for (const edge of list) for (const region of [edges.a[edge], edges.b[edge]]) if (region !== SEA && !regions.includes(region)) regions.push(region);
  regions.sort((one, other) => one - other);
  // The triangle's corners anticlockwise, from its right angle, which is the origin the sums are taken round.
  const ox = v[0];
  const oy = v[1];
  const ccw = orient(v[0], v[1], v[2], v[3], v[4], v[5]) > 0;
  const px = [0, (ccw ? v[2] : v[4]) - ox, (ccw ? v[4] : v[2]) - ox];
  const py = [0, (ccw ? v[3] : v[5]) - oy, (ccw ? v[5] : v[3]) - oy];
  const mx = (px[1] + px[2]) / 3;
  const my = (py[1] + py[2]) / 3;
  const most = CELLS[depth];
  const out = [];
  // (Where every edge through it is a border between the same two regions, the two share the triangle between them:
  // the second has what the first has not.)
  let shared = regions.length === 2;
  for (let at = 0; at < list.length && shared; at += 1) {
    const edge = list[at];
    shared = edges.inner[edge] === 0 && edges.a[edge] !== edges.b[edge] && regions.includes(edges.a[edge]) && regions.includes(edges.b[edge]);
  }
  for (const region of regions) {
    if (shared && out.length === 2) {
      out.push(region, most - out[1]);
      break;
    }
    let twice = 0;
    // Along the region's own edges inside the triangle, the region to their left: each clipped by the triangle's three
    // sides. (An edge along a side of the triangle is left to the side's own stretches; one inside its region is no
    // border of it.)
    pieces.length = 0;
    for (const edge of list) {
      let left;
      if (edges.a[edge] === region && !edges.inner[edge]) left = edges.leftA[edge] === 1;
      else if (edges.b[edge] === region && edges.b[edge] !== edges.a[edge]) left = edges.leftB[edge] === 1;
      else continue;
      const sx = edges.x0[edge] - ox;
      const sy = edges.y0[edge] - oy;
      const dx = edges.x1[edge] - ox - sx;
      const dy = edges.y1[edge] - oy - sy;
      pieces.push(sx, sy, dx, dy);
      let from = 0;
      let to = 1;
      for (let side = 0; side < 3 && from < to; side += 1) {
        const ax = px[side];
        const ay = py[side];
        const ex = px[(side + 1) % 3] - ax;
        const ey = py[(side + 1) % 3] - ay;
        const at = ex * (sy - ay) - ey * (sx - ax);
        const rate = ex * dy - ey * dx;
        if (rate === 0) {
          if (at <= 0) to = -1;
        } else if (rate > 0) from = Math.max(from, -at / rate);
        else to = Math.min(to, -at / rate);
      }
      if (!(from < to)) continue;
      let ax = sx + from * dx;
      let ay = sy + from * dy;
      let bx = sx + to * dx;
      let by = sy + to * dy;
      if (!left) [ax, ay, bx, by] = [bx, by, ax, ay];
      twice += ax * by - bx * ay;
    }
    // Along the triangle's sides, anticlockwise, each stretch between where the region's edges cross them that lies in
    // the region: one that reaches a corner no edge of the region runs through as that corner does, any other asked a
    // hair inside the triangle.
    for (let at = 0; at < 3; at += 1) {
      const cx = px[at];
      const cy = py[at];
      onCorner[at] = false;
      for (let k = 0; k < pieces.length && !onCorner[at]; k += 4) {
        const sx = pieces[k];
        const sy = pieces[k + 1];
        const dx = pieces[k + 2];
        const dy = pieces[k + 3];
        if (dx * (cy - sy) - dy * (cx - sx) !== 0) continue;
        if (cx >= Math.min(sx, sx + dx) && cx <= Math.max(sx, sx + dx) && cy >= Math.min(sy, sy + dy) && cy <= Math.max(sy, sy + dy)) onCorner[at] = true;
      }
      inCorner[at] = !onCorner[at] && cornerIn(map, region, cx + ox, cy + oy);
    }
    for (let side = 0; side < 3; side += 1) {
      const ax = px[side];
      const ay = py[side];
      const ex = px[(side + 1) % 3] - ax;
      const ey = py[(side + 1) % 3] - ay;
      const cuts = [0, 1];
      for (let at = 0; at < pieces.length; at += 4) {
        const sx = pieces[at];
        const sy = pieces[at + 1];
        const dx = pieces[at + 2];
        const dy = pieces[at + 3];
        const across = ex * dy - ey * dx;
        if (across === 0) continue;
        const u = ((sx - ax) * dy - (sy - ay) * dx) / across;
        const w = ((sx - ax) * ey - (sy - ay) * ex) / across;
        if (u > 0 && u < 1 && w >= 0 && w <= 1) cuts.push(u);
      }
      cuts.sort((one, other) => one - other);
      const next = (side + 1) % 3;
      for (let at = 0; at + 1 < cuts.length; at += 1) {
        const u0 = cuts[at];
        const u1 = cuts[at + 1];
        if (!(u1 > u0)) continue;
        let inside;
        if (at === 0 && !onCorner[side]) inside = inCorner[side];
        else if (at + 2 === cuts.length && !onCorner[next]) inside = inCorner[next];
        else {
          const half = (u0 + u1) / 2;
          const qx = ax + ex * half;
          const qy = ay + ey * half;
          const x = qx + (mx - qx) * INTO + ox;
          const y = qy + (my - qy) * INTO + oy;
          const wrapped = x < 0 ? x + X_MOST : x >= X_MOST ? x - X_MOST : x;
          inside = inRegion(atlas, region, toLng(wrapped), toLat(y));
        }
        if (!inside) continue;
        const x0 = ax + ex * u0;
        const y0 = ay + ey * u0;
        const x1 = ax + ex * u1;
        const y1 = ay + ey * u1;
        twice += x0 * y1 - x1 * y0;
      }
    }
    const cells = Math.round(twice / 2 / CELL_UNITS2);
    out.push(region, cells < 0 ? 0 : cells > most ? most : cells);
  }
  return out;
};

// ---- made from the map ---------------------------------------------------------------------------------------------

// Whether a leaf is coarser than the map's borders through it ask: a border or a coast runs through it and it is not
// cut to BORDER_DEPTH. Such a leaf meets no region the tree has been cut for (cutRegion).
export const uncut = (t, n) => (t.flag[n] & MIXED) !== 0 && t.depth[n] < BORDER_DEPTH;

const bases = new WeakMap();
// The tree of a map as nobody has painted it: its first triangles (two to each of the world's squares), each told the
// region its middle lies in, whether a border runs through it, and its neighbours. Its regions are cut as the map's
// borders ask only where the war goes (cutRegion): the tree grows with the war, not with the map. Made once a map
// (cached by the map) and copied for each ground (cloneTree).
export const baseTree = (atlas) => {
  let made = bases.get(atlas);
  if (made) return made;
  const map = mapOf(atlas);
  const t = emptyTree(map.count, 1024);
  t.size = ROOTS;
  const v = new Float64Array(6);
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
        cornersOf(t, n, v);
        t.flag[n] = mixOf(map, v).mixed ? MIXED : 0;
        t.reg[n] = regionOfCorners(map, v);
        countRegions(t, map, n, 1);
      }
    }
  }
  for (let n = 0; n < ROOTS; n += 1) {
    for (let edge = 0; edge < 3; edge += 1) t.nb[n * 3 + edge] = acrossByPlace(t, map, n, edge);
  }
  made = { t, map };
  bases.set(atlas, made);
  return made;
};

// The map's borders and coasts that bound each region (edges with it on one side), once a map.
const edgesOfRegion = (map, region) => {
  if (!map.byRegion) {
    const counts = new Int32Array(map.count + 1);
    const { a, b } = map.edges;
    for (let edge = 0; edge < map.edgeCount; edge += 1) {
      if (a[edge] !== SEA) counts[a[edge]] += 1;
      if (b[edge] !== SEA && b[edge] !== a[edge]) counts[b[edge]] += 1;
    }
    const lists = Array.from({ length: map.count }, (_, at) => new Int32Array(counts[at]));
    const filled = new Int32Array(map.count);
    for (let edge = 0; edge < map.edgeCount; edge += 1) {
      if (a[edge] !== SEA) lists[a[edge]][filled[a[edge]]++] = edge;
      if (b[edge] !== SEA && b[edge] !== a[edge]) lists[b[edge]][filled[b[edge]]++] = edge;
    }
    map.byRegion = lists;
  }
  return map.byRegion[region] ?? new Int32Array(0);
};

// A region's leaves cut as the map's borders ask (every leaf its border or a coast of it runs through halved down to
// BORDER_DEPTH), the first time its ground is painted or read; conforming, as every halving is (split). Each leaf is
// asked only about the region's own edges, and its halves about those of its edges that run through it. Whatever order
// regions are cut in, the tree comes out the same: the coarsest conforming one with all their borders cut.
export const cutRegion = (t, map, region) => {
  if (region === SEA || !(region >= 0) || t.cut.has(region)) return;
  t.cut.add(region);
  const mine = edgesOfRegion(map, region);
  if (mine.length === 0) return;
  const [west, south, east, north] = regionBox(map, region);
  const todo = [];
  forEachLeafIn(t, west, south, east, north, (n) => {
    if (uncut(t, n)) todo.push(n, mine);
  });
  const v = new Float64Array(6);
  while (todo.length > 0) {
    const from = todo.pop();
    const n = todo.pop();
    // (Halved meanwhile, to keep a neighbour conforming: its halves looked at in its stead.)
    if (t.kid[n] >= 0) {
      todo.push(t.kid[n], from, t.kid[n] + 1, from);
      continue;
    }
    if (!uncut(t, n)) continue;
    const { list } = mixOf(map, cornersOf(t, n, v), from, true);
    if (list.length === 0) continue;
    split(t, map, n);
    const edges = Int32Array.from(list);
    todo.push(t.kid[n], edges, t.kid[n] + 1, edges);
  }
};

// A tree copied (its arrays cut to what is used, with room to grow).
export const cloneTree = (t) => {
  const cap = Math.max(1024, Math.ceil(t.size * 1.25));
  const out = { cap, size: t.size, free: [...t.free], regions: t.regions, regionCells: t.regionCells.slice(), held: new Map(), side: new Map(), sides: new Map(t.sides), cut: new Set(t.cut), stamps: new Map(t.stamps ?? []) };
  for (const [name, Type, per] of FIELDS) {
    const made = new Type(cap * per);
    made.set(t[name].subarray(0, t.size * per));
    out[name] = made;
  }
  for (const [region, each] of t.held) out.held.set(region, new Map(each));
  for (const [n, each] of t.side) out.side.set(n, new Map(each));
  return out;
};

// A map's tree as nobody has painted it, as plain arrays to hand to another thread (or keep): its typed arrays cut to
// what is used. And the tree again from them, as baseTree would make it for that map (kept for it: baseTree then
// gives it at once).
export const bareTree = (t) => {
  const out = { size: t.size, regions: t.regions, regionCells: t.regionCells.slice(), cut: [...t.cut] };
  for (const [name, , per] of FIELDS) out[name] = t[name].slice(0, t.size * per);
  return out;
};
export const treeOfBare = (atlas, bare) => {
  const known = bases.get(atlas);
  if (known) return known;
  const map = mapOf(atlas);
  const t = emptyTree(map.count, Math.max(1024, bare.size));
  t.size = bare.size;
  for (const [name, , per] of FIELDS) t[name].set(bare[name].subarray(0, bare.size * per));
  t.regionCells.set(bare.regionCells);
  for (const region of bare.cut ?? []) t.cut.add(region);
  const made = { t, map };
  bases.set(atlas, made);
  return made;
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
// Every leaf whose triangle meets a box (in units; the box may reach past the 180th meridian, round the world), in the
// tree's order, each once.
// (The box is one or two stretches of x in the world's one turn, the second where it reaches past an edge of it; the
// walk goes down the tree once, so each leaf is told once.)
export const forEachLeafIn = (t, west, south, east, north, visit) => {
  const v = forEachScratch;
  let from0 = west;
  let to0 = east;
  let from1 = 1;
  let to1 = 0;
  if (east - west >= X_MOST) {
    from0 = 0;
    to0 = X_MOST;
  } else if (west < 0) {
    from0 = 0;
    from1 = west + X_MOST;
    to1 = X_MOST;
  } else if (east > X_MOST) {
    to0 = east - X_MOST;
    from1 = west;
    to1 = X_MOST;
    from0 = 0;
  }
  const stack = [];
  for (let n = ROOTS - 1; n >= 0; n -= 1) stack.push(n);
  while (stack.length > 0) {
    const n = stack.pop();
    cornersOf(t, n, v);
    const left = Math.min(v[0], v[2], v[4]);
    const right = Math.max(v[0], v[2], v[4]);
    if (Math.max(v[1], v[3], v[5]) < south || Math.min(v[1], v[3], v[5]) > north) continue;
    if ((right < from0 || left > to0) && (from1 > to1 || right < from1 || left > to1)) continue;
    const c = t.kid[n];
    if (c < 0) visit(n);
    else {
      stack.push(c + 1);
      stack.push(c);
    }
  }
};
const forEachScratch = new Float64Array(6);
// How many leaves, and nodes in use.
export const countOf = (t) => {
  let leaves = 0;
  forEachLeaf(t, () => {
    leaves += 1;
  });
  return { leaves, nodes: t.size - 2 * t.free.length };
};

// A region's box on the flat world, in units, kept with the map: [west, south, east, north], in the region's own turn
// of the world (a region across the 180th meridian reaches past one edge of it). Its shapes are taken in one turn round
// its largest, as atlas.js regionAt takes them near that meridian: a region a file cuts in two at it (Chukotka, the
// Aleutians, Fiji: a shape each side) is one box across it, not one round the whole world.
export const regionBox = (map, region) => {
  let box = map.box.get(region);
  if (box) return box;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  const { shapes } = map.atlas.regions[region];
  let largest = shapes[0];
  for (const shape of shapes) if ((shape.areaKm2 ?? 0) > (largest.areaKm2 ?? 0)) largest = shape;
  const around = (largest.west + largest.east) / 2;
  for (const shape of shapes) {
    const turn = map.flat ? 0 : 360 * Math.round(((shape.west + shape.east) / 2 - around) / 360);
    west = Math.min(west, toX(shape.west - turn));
    east = Math.max(east, toX(shape.east - turn));
    south = Math.min(south, toY(shape.south));
    north = Math.max(north, toY(shape.north));
  }
  box = [west - 2, south - 2, east + 2, north + 2];
  map.box.set(region, box);
  return box;
};
// Every leaf of a region, and every leaf another region's that reaches into it (`also`: its border runs through it),
// in the tree's order: visit(n, own).
export const forEachLeafOf = (t, map, region, visit, also = false) => {
  const [west, south, east, north] = regionBox(map, region);
  forEachLeafIn(t, west, south, east, north, (n) => {
    if (t.reg[n] === region) visit(n, true);
    else if (also && (t.flag[n] & MIXED) && !(uncut(t, n) && t.cut.has(region)) && regionsIn(t, map, n).includes(region)) visit(n, false);
  });
};
// Every leaf another region's that reaches into a region and has ground of it painted (its side), in the tree's order.
export const forEachSideOf = (t, map, region, visit) => {
  if (!t.sides.has(region)) return;
  const [west, south, east, north] = regionBox(map, region);
  forEachLeafIn(t, west, south, east, north, (n) => {
    if (t.reg[n] !== region && t.side.get(n)?.has(region)) visit(n);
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
      const next = t.nb[n * 3 + edge];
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
// that the tree's order is the order of the numbers).
export const codeOf = (t, n) => {
  let pos = 0;
  let k = n;
  while (t.up[k] >= 0) {
    const parent = t.up[k];
    if (k !== t.kid[parent]) pos += CELLS[t.depth[k] - 1] / 2;
    k = parent;
  }
  return k * TOP + pos;
};
// The node a code names, made where the tree is coarser there (halved down to it, conforming): the leaf of that code,
// or a node of it with finer leaves under it.
export const ensure = (t, map, code, depth, onSplit = null) => {
  let n = Math.floor(code / TOP);
  let pos = code - n * TOP;
  for (let at = 0; at < depth; at += 1) {
    if (t.kid[n] < 0) split(t, map, n, onSplit);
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
// The code of the finest triangle a place lies in, without a tree (x, y in units): the place's own number in the
// tree's order, which lies within the code range of every leaf holding it ([code, code + CELLS[depth])).
export const codeAt = (x, y) => {
  const px = wrapX(x);
  const root = rootOf(px, y);
  if (root < 0) return -1;
  const square = root >> 1;
  const col = square % COLS;
  const row = (square - col) / COLS;
  let ax = col * SIDE + (root & 1) * SIDE;
  let ay = row * SIDE + (root & 1) * SIDE;
  let dir = root & 1 ? 5 : 1;
  let pos = 0;
  for (let at = 0; at < MAX_DEPTH; at += 1) {
    const m = MAG[at];
    const side = DX[dir] * m * (y - ay) - DY[dir] * m * (px - ax);
    ax += DX[dir] * m;
    ay += DY[dir] * m;
    if (side >= 0) dir = (dir + 3) & 7;
    else {
      pos += CELLS[at] / 2;
      dir = (dir + 5) & 7;
    }
  }
  return root * TOP + pos;
};
