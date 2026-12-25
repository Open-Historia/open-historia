/*! Open Historia — the ground troops have taken, drawn from the ground tree © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A region's ground as shapes, from the leaves of the ground tree that cover it
// (forcesGroundTree.js regionLeaves): { fills, borders, borderOwners,
// outlines }, as the layers draw them (forcesFeatures.js groundFeatures).
//
//   1. the leaves' triangles, each with who holds the region's ground in it
//      (the leaves of the regions beside it its border runs through too, each
//      with who holds this region's ground in it: exact, never a guess)
//   2. the lines where the holder changes: the edges between leaves of two
//      holders, joined into lines from one meeting of three or more holders to
//      the next, and made smooth (straightened, then corners cut) so that
//      nobody sees a triangle. A line is smoothed once and the same line bounds
//      the ground on both sides of it: the parts meet exactly, with no sliver
//      and no overlap
//   3. each holder's ground cut by the region's own outline: where it runs to
//      the region's border or the coast, the border drawn is the map's own
//
// And the outline of some leaves of one holder, made smooth the same way
// (smoothOutline): a day's taking played as the troops pass it
// (forcesTaking.js), a pocket closing in (forcesFillShapes.js).
//
// A region across the 180th meridian is drawn in its own turn of the world: its
// leaves on the far side of the meridian are laid a turn on, where they meet the
// rest of it.
//
// Pure, and runs in bare node; polygon-clipping is handed in (the worker loads it).

import { forcesCore } from "../../runtime/forces/core/forcesCoreReady.js";
import { X_MOST, toLat, toLng, toX } from "../../runtime/forces/tree/project.js";
import { nameKey } from "../../runtime/forces/parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
// How many times a line's corners are cut.
const SMOOTH_TIMES = 3;
// Before that, a line's stair of leaf edges is straightened to within this many units of the flat world (about 0.9 km,
// a front leaf's short side): the steps and one-leaf notches go, the bends of the front stay.
const STRAIGHT_UNITS = 2048;

// A line made simpler (Douglas and Peucker) to within so many units, its ends kept. Worked one way round only (the
// way its ends sort), so that the same line told backwards by the holder across it comes out the same.
const straighten = (points, units = STRAIGHT_UNITS) => {
  const first = points[0];
  const last = points[points.length - 1];
  const backwards = first[0] > last[0] || (first[0] === last[0] && first[1] > last[1]);
  const line = backwards ? [...points].reverse() : points;
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop();
    const [ax, ay] = line[from];
    const [bx, by] = line[to];
    const ex = bx - ax;
    const ey = by - ay;
    const length = Math.sqrt(ex * ex + ey * ey) || 1;
    let worst = -1;
    let far = units;
    for (let at = from + 1; at < to; at += 1) {
      const off = Math.abs((line[at][0] - ax) * ey - (line[at][1] - ay) * ex) / length;
      if (off > far) {
        far = off;
        worst = at;
      }
    }
    if (worst < 0) continue;
    keep[worst] = 1;
    stack.push([from, worst], [worst, to]);
  }
  const out = line.filter((_, at) => keep[at]);
  return backwards ? out.reverse() : out;
};

// A line's corners cut (Chaikin): a quarter of the way along each stretch from either end. `closed` for a ring with
// no end; otherwise its two ends stay where they are. The same line backwards gives the same points backwards.
const smooth = (points, closed, times = SMOOTH_TIMES) => {
  let line = points;
  for (let time = 0; time < times; time += 1) {
    const out = [];
    const count = line.length;
    if (closed) {
      for (let at = 0; at < count; at += 1) {
        const [ax, ay] = line[at];
        const [bx, by] = line[(at + 1) % count];
        out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
      }
    } else {
      out.push(line[0]);
      for (let at = 0; at + 1 < count; at += 1) {
        const [ax, ay] = line[at];
        const [bx, by] = line[at + 1];
        if (at > 0) out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25]);
        if (at + 2 < count) out.push([ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
      }
      out.push(line[count - 1]);
    }
    line = out;
  }
  return line;
};

const insideRings = (polygons, lng, lat) => {
  let inside = false;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) {
        const [ax, ay] = ring[before];
        const [bx, by] = ring[at];
        if ((ay > lat) !== (by > lat) && lng < ((bx - ax) * (lat - ay)) / (by - ay) + ax) inside = !inside;
      }
    }
  }
  return inside;
};

// Leaves (codes and depths, [code, depth, ...] with a holder each where `holders`) as triangles with their corners
// against the clock, laid in the turn of the world nearest `anchor` (an x of the flat world), and their edges by their
// two corners (the triangles either side of each).
const trianglesOf = (cells, per, anchor) => {
  const count = Math.floor(cells.length / per);
  const corners = new Array(count);
  // (Each leaf's triangle from its code, all at once: the engine's core.)
  const pairs = new Float64Array(count * 2);
  for (let at = 0; at < count; at += 1) {
    pairs[at * 2] = Number(cells[at * per]);
    pairs[at * 2 + 1] = Number(cells[at * per + 1]);
  }
  const all = forcesCore().cornersOfCodeBatch(pairs);
  for (let at = 0; at < count; at += 1) {
    const v = Array.from(all.subarray(at * 6, at * 6 + 6));
    if (anchor !== null) {
      const middle = (v[0] + v[2] + v[4]) / 3;
      const shift = middle - anchor > X_MOST / 2 ? -X_MOST : anchor - middle > X_MOST / 2 ? X_MOST : 0;
      if (shift) for (let at2 = 0; at2 < 6; at2 += 2) v[at2] += shift;
    }
    const turn = (v[2] - v[0]) * (v[5] - v[1]) - (v[3] - v[1]) * (v[4] - v[0]);
    corners[at] = turn >= 0 ? v : [v[0], v[1], v[4], v[5], v[2], v[3]];
  }
  const key = (x, y) => `${x},${y}`;
  const edges = new Map();
  for (let at = 0; at < count; at += 1) {
    const v = corners[at];
    for (let side = 0; side < 3; side += 1) {
      const a = key(v[side * 2], v[side * 2 + 1]);
      const b = key(v[((side + 1) % 3) * 2], v[((side + 1) % 3) * 2 + 1]);
      const pair = a < b ? `${a}|${b}` : `${b}|${a}`;
      const entry = edges.get(pair);
      if (entry) entry.push(at);
      else edges.set(pair, [at]);
    }
  }
  return { count, corners, edges, key };
};
const pointOf = (text) => text.split(",").map(Number);
const lngLat = ([x, y]) => [toLng(x), toLat(y)];

// The rings of each holder's ground among some triangles, smoothed a line at a time between the corners where three
// or more holders meet (or the edge of what was told is): { parts: [{ name, rings }], lines: [{ owner, points }] },
// `lines` the stretches between holders (not along the edge of what was told).
const ringsOf = ({ corners, edges, key }, holderOf) => {
  const meets = new Map();
  const outOf = new Map();
  const meet = (point) => meets.set(point, (meets.get(point) ?? 0) + 1);
  for (const [pair, sides] of edges) {
    if (sides.length >= 2 && nameKey(holderOf(sides[0])) === nameKey(holderOf(sides[1]))) continue;
    const [a, b] = pair.split("|");
    meet(a);
    meet(b);
    // (The edge of what was told: its corners are ends of lines, and it is drawn as it is, never smoothed into it.)
    if (sides.length < 2) {
      meets.set(a, 99);
      meets.set(b, 99);
    }
    for (const at of sides) {
      const v = corners[at];
      for (let side = 0; side < 3; side += 1) {
        const from = key(v[side * 2], v[side * 2 + 1]);
        const to = key(v[((side + 1) % 3) * 2], v[((side + 1) % 3) * 2 + 1]);
        if ((from === a && to === b) || (from === b && to === a)) {
          const owner = nameKey(holderOf(at));
          const byOwner = outOf.get(owner) ?? outOf.set(owner, { name: holderOf(at), from: new Map() }).get(owner);
          const out = byOwner.from.get(from) ?? byOwner.from.set(from, []).get(from);
          out.push(to);
        }
      }
    }
  }
  // (Whether the edge between two corners has a triangle either side: not the edge of what was told.)
  const twoSided = (a, b) => (edges.get(a < b ? `${a}|${b}` : `${b}|${a}`)?.length ?? 0) >= 2;
  const lines = [];
  const parts = [];
  for (const { name, from } of outOf.values()) {
    const rings = [];
    for (const start of [...from.keys()].sort()) {
      while ((from.get(start) ?? []).length > 0) {
        const ring = [start];
        let at = start;
        for (let guard = 0; guard < 1e7; guard += 1) {
          const out = from.get(at);
          if (!out || out.length === 0) break;
          const next = out.shift();
          if (next === start) break;
          ring.push(next);
          at = next;
        }
        if (ring.length < 3) continue;
        const ends = [];
        ring.forEach((point, index) => {
          if ((meets.get(point) ?? 0) !== 2) ends.push(index);
        });
        let smoothed;
        if (ends.length === 0) {
          // (A ring with no meeting on it: straightened as the two lines between its least corner and its greatest,
          // which both sides of it find alike.)
          let least = 0;
          for (let index = 1; index < ring.length; index += 1) if (ring[index] < ring[least]) least = index;
          const turned = [...ring.slice(least), ...ring.slice(0, least)];
          let most = 0;
          for (let index = 1; index < turned.length; index += 1) if (turned[index] > turned[most]) most = index;
          const points = turned.map(pointOf);
          const one = straighten(points.slice(0, most + 1));
          const other = straighten([...points.slice(most), points[0]]);
          smoothed = smooth([...one.slice(0, -1), ...other.slice(0, -1)], true);
          if (twoSided(ring[0], ring[1])) lines.push({ owner: name, points: [...smoothed, smoothed[0]] });
        } else {
          smoothed = [];
          for (let piece = 0; piece < ends.length; piece += 1) {
            const begin = ends[piece];
            const end = ends[(piece + 1) % ends.length];
            const points = [];
            for (let index = begin; ; index = (index + 1) % ring.length) {
              points.push(pointOf(ring[index]));
              if (index === end && points.length > 1) break;
              if (points.length > ring.length + 1) break;
            }
            const inner = twoSided(ring[begin], ring[(begin + 1) % ring.length]);
            const line = inner ? smooth(straighten(points), false) : points;
            smoothed.push(...line.slice(0, -1));
            if (inner) lines.push({ owner: name, points: line });
          }
        }
        const closed = smoothed.map(lngLat);
        closed.push(closed[0]);
        rings.push(closed);
      }
    }
    if (rings.length > 0) parts.push({ name, rings });
  }
  return { parts, lines };
};

// Closed rings traced round some leaves (ringsOf's, one holder's) as a MultiPolygon's coordinates, with no clipper:
// a ring round ground goes one way round, a ring round a hole in it the other, and each hole is put in the smallest
// ring round ground it lies in.
const nestRings = (traced) => {
  const rings = list(traced).map((ring) => {
    let twice = 0;
    for (let at = 1; at < ring.length; at += 1) twice += ring[at - 1][0] * ring[at][1] - ring[at][0] * ring[at - 1][1];
    return { ring, outer: twice > 0, area: Math.abs(twice) };
  });
  const polygons = rings.filter((entry) => entry.outer).sort((one, other) => one.area - other.area).map((entry) => [entry.ring]);
  for (const hole of rings.filter((entry) => !entry.outer)) {
    const home = polygons.find((polygon) => insideRings([[polygon[0]]], hole.ring[0][0], hole.ring[0][1]));
    if (home) home.push(hole.ring);
  }
  return polygons;
};

// The part of some ground inside a region's outline (polygon-clipping's intersection), asked again with every point
// snapped to a grid of about a tenth of a metre, a metre, then ten where the clipper fails: null where it still does.
const SNAP_DEGREES = [0, 1e-6, 1e-5, 1e-4];
const snapped = (polygons, step) => polygons.map((polygon) => polygon.map((ring) => ring.map(([x, y]) => [Math.round(x / step) * step, Math.round(y / step) * step])));
const clipped = (clip, whole, ground) => {
  for (const step of SNAP_DEGREES) {
    try {
      return step === 0 ? clip.intersection(whole, ground) : clip.intersection(snapped(whole, step), snapped(ground, step));
    } catch { /* asked again, coarser */ }
  }
  return null;
};

// A region's ground where nothing is painted in it (`job.painted` with no leaves): all of it its holder's in the
// records, as treeRegionShapes draws it (one part, cut to the region's own outline: the outline itself), with no
// tree and no clipper, so that the page draws it at once. Null where anything is painted in it.
export const plainRegionShapes = (job) => {
  const codes = job?.painted?.codes;
  if (!Array.isArray(codes) || codes.length > 0) return null;
  const whole = list(job.polygons);
  const name = clean(job.group) || clean(job.land);
  const groups = new Set(list(job.groups).map(nameKey));
  const group = groups.has(nameKey(name)) ? name : "";
  const land = group ? clean(job.land) : name;
  return { id: job.id, fills: whole.length > 0 ? [{ land, group, polygons: whole }] : [], borders: [], borderOwners: [], outlines: [] };
};

// One region's ground as shapes, from the tree.
//   clip   polygon-clipping ({ union, intersection, xor })
//   job    { id, polygons, land, group, groups, anchor, cells: [code, depth, holder, ...] }: the region's outline, its
//          holders in the records, the groups among the holders, an x of the flat world in the region's own turn of
//          it, and every leaf that holds ground of it with who holds that ground (forcesGroundTree.js regionLeaves)
export const treeRegionShapes = (clip, job) => {
  const id = job?.id;
  const whole = list(job?.polygons);
  const base = clean(job?.group) || clean(job?.land);
  const groups = new Set(list(job?.groups).map(nameKey));
  const cells = list(job?.cells);
  const anchor = Number.isFinite(Number(job?.anchor)) ? Number(job.anchor) : null;
  const triangles = trianglesOf(cells, 3, anchor);
  const holderOf = (at) => clean(cells[at * 3 + 2]) || base;
  const { parts, lines } = ringsOf(triangles, holderOf);
  // Each holder's ground (its rings, the inside of each told by how many of them it lies in) cut by the region's outline.
  const fills = new Map();
  for (const { name, rings } of parts) {
    // (polygon-clipping can fail where edges nearly meet, "Unable to complete output ring". Its rings are then
    // nested without it, and the cut by the region's outline asked again on a grid (clipped). A part that still
    // cannot be cut fails the region's drawing, which keeps what it was drawn as before (forcesGround.js): it was
    // left out, and the region, counted as drawn, showed the bare map or its other holders where it lay, the same
    // each time it was drawn.)
    let held;
    try {
      held = rings.length === 1 ? [[rings[0]]] : clip.xor(...rings.map((ring) => [ring]));
    } catch {
      held = nestRings(rings);
    }
    const shape = clipped(clip, whole, held);
    if (!shape) throw new Error("a holder's ground in the region could not be cut by its outline");
    if (shape.length === 0) continue;
    const group = groups.has(nameKey(name)) ? name : "";
    const land = group ? clean(job?.land) : name;
    const fillKey = `${nameKey(land)}|${nameKey(group)}`;
    const entry = fills.get(fillKey) ?? fills.set(fillKey, { land, group, polygons: [] }).get(fillKey);
    entry.polygons.push(...shape);
  }
  // The lines where the country changes inside the region: each line between two holders once, the stretches of it
  // inside the region's own outline.
  const borders = [];
  const borderOwners = [];
  const told = new Set();
  for (const { owner, points } of lines) {
    const ends = `${points[0]}|${points[points.length - 1]}|${points.length}`;
    const back = `${points[points.length - 1]}|${points[0]}|${points.length}`;
    if (told.has(back)) continue;
    told.add(ends);
    let run = [];
    const flush = () => {
      if (run.length > 1) {
        borders.push(run);
        borderOwners.push([owner, ""]);
      }
      run = [];
    };
    for (const point of points) {
      const [lng, lat] = lngLat(point);
      if (insideRings(whole, lng, lat)) run.push([lng, lat]);
      else flush();
    }
    flush();
  }
  return { id, fills: [...fills.values()], borders, borderOwners, outlines: [] };
};

// The outline of some leaves ([code, depth, ...]), made smooth as the ground is drawn: a MultiPolygon's coordinates,
// each hole within the ring round it. `anchor`: an x of the flat world, the turn of the world they are laid in.
export const smoothOutline = (cells, anchor = null) => {
  const triangles = trianglesOf(list(cells), 2, anchor ?? (cells.length >= 2 ? (() => {
    const v = forcesCore().cornersOfCode(Number(cells[0]), Number(cells[1]));
    return (v[0] + v[2] + v[4]) / 3;
  })() : null));
  const { parts } = ringsOf(triangles, () => "in");
  return nestRings(parts[0]?.rings ?? []);
};

// An x of the flat world in a region's own turn of it (the middle of its box), for its leaves to be laid by.
export const anchorOf = (record) => {
  let west = Infinity;
  let east = -Infinity;
  for (const shape of record.shapes) {
    west = Math.min(west, shape.west);
    east = Math.max(east, shape.east);
  }
  return toX((west + east) / 2);
};
