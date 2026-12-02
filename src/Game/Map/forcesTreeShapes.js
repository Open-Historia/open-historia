/*! Open Historia — the ground troops have taken, drawn from the ground tree © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A region's ground as shapes, from the leaves of the ground tree that cover it
// (runtime/forces/tree/treeDraw.js treeRegionJob): the same shapes as
// forcesGroundShapes.js regionGroundShapes gives ({ fills, borders,
// borderOwners, outlines }), so the layers draw either alike.
//
//   1. the leaves' triangles, each with its holder; a leaf of the region beside
//      whose ground nobody painted takes the holder of the leaf next to it
//   2. the lines where the holder changes: the edges between leaves of two
//      holders, joined into lines from one meeting of three or more holders to
//      the next, and made smooth (Chaikin's corners cut twice, the ends kept
//      where they are) so that nobody sees a triangle. A line is smoothed once
//      and the same line bounds the ground on both sides of it: the parts meet
//      exactly, with no sliver and no overlap
//   3. each holder's ground cut by the region's own outline: where it runs to
//      the region's border or the coast, the border drawn is the map's own
//
// Pure, and runs in bare node; polygon-clipping is handed in (the worker loads it).

import { cornersOfCode } from "../../runtime/forces/tree/bintree.js";
import { toLat, toLng } from "../../runtime/forces/tree/project.js";
import { BESIDE } from "../../runtime/forces/tree/treeDraw.js";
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

// One region's ground as shapes, from the tree.
//   clip   polygon-clipping ({ union, intersection, xor })
//   job    treeDraw.js treeRegionJob: { id, polygons, land, group, groups, cells: [code, depth, holder, ...] }
export const treeRegionShapes = (clip, job) => {
  const id = job?.id;
  const whole = list(job?.polygons);
  const base = clean(job?.group) || clean(job?.land);
  const groups = new Set(list(job?.groups).map(nameKey));
  const cells = list(job?.cells);
  // 1. The triangles, each with its corners against the clock, and who holds it.
  const count = cells.length / 3;
  const corners = new Array(count);
  const holder = new Array(count);
  for (let at = 0; at < count; at += 1) {
    const v = cornersOfCode(Number(cells[at * 3]), Number(cells[at * 3 + 1]));
    const turn = (v[2] - v[0]) * (v[5] - v[1]) - (v[3] - v[1]) * (v[4] - v[0]);
    corners[at] = turn >= 0 ? v : [v[0], v[1], v[4], v[5], v[2], v[3]];
    holder[at] = clean(cells[at * 3 + 2]);
  }
  // Each edge by its two corners: the triangles either side of it (one where it is the edge of what was told).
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
  // A leaf beside whose ground nobody painted: the holder of the leaf next to it, over and over outward.
  for (let changed = true; changed;) {
    changed = false;
    for (const sides of edges.values()) {
      if (sides.length < 2) continue;
      const [one, other] = sides;
      if (holder[one] === BESIDE && holder[other] !== BESIDE) {
        holder[one] = holder[other];
        changed = true;
      } else if (holder[other] === BESIDE && holder[one] !== BESIDE) {
        holder[other] = holder[one];
        changed = true;
      }
    }
  }
  for (let at = 0; at < count; at += 1) if (holder[at] === BESIDE || !holder[at]) holder[at] = base;
  // 2. The edges where the holder changes (or what was told ends), each the way round that has its triangle's holder on
  // its left; and how many such edges meet at each corner.
  const meets = new Map();
  const outOf = new Map();
  const meet = (point) => meets.set(point, (meets.get(point) ?? 0) + 1);
  for (const [pair, sides] of edges) {
    if (sides.length >= 2 && nameKey(holder[sides[0]]) === nameKey(holder[sides[1]])) continue;
    const [a, b] = pair.split("|");
    meet(a);
    meet(b);
    // (The edge of what was told, outside the region or on its border: its corners are ends of lines, and it is
    // drawn as it is, never smoothed into the region.)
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
          const owner = nameKey(holder[at]);
          const byOwner = outOf.get(owner) ?? outOf.set(owner, { name: holder[at], from: new Map() }).get(owner);
          const out = byOwner.from.get(from) ?? byOwner.from.set(from, []).get(from);
          out.push(to);
        }
      }
    }
  }
  const pointOf = (text) => text.split(",").map(Number);
  // (Whether the edge between two corners has a triangle either side: not the edge of what was told.)
  const twoSided = (a, b) => (edges.get(a < b ? `${a}|${b}` : `${b}|${a}`)?.length ?? 0) >= 2;
  const lngLat = ([x, y]) => [toLng(x), toLat(y)];
  // Each holder's rings, smoothed a line at a time between the corners where three or more holders meet.
  const lines = [];
  const parts = [];
  for (const { name, from } of outOf.values()) {
    const rings = [];
    for (const start of [...from.keys()].sort()) {
      while ((from.get(start) ?? []).length > 0) {
        const ring = [start];
        let at = start;
        for (let guard = 0; guard < 1e6; guard += 1) {
          const out = from.get(at);
          if (!out || out.length === 0) break;
          const next = out.shift();
          if (next === start) break;
          ring.push(next);
          at = next;
        }
        if (ring.length < 3) continue;
        // Cut at the corners where more than two edges of change meet: each piece between two of them is a line
        // the holders either side of it smooth alike.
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
        }
        else {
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
        if (ends.length === 0 && twoSided(ring[0], ring[1])) lines.push({ owner: name, points: [...smoothed, smoothed[0]] });
        const closed = smoothed.map(lngLat);
        closed.push(closed[0]);
        rings.push(closed);
      }
    }
    if (rings.length > 0) parts.push({ name, rings });
  }
  // 3. Each holder's ground (its rings, the inside of each told by how many of them it lies in) cut by the region's outline.
  const fills = new Map();
  for (const { name, rings } of parts) {
    let shape;
    try {
      shape = rings.length === 1 ? [[rings[0]]] : clip.xor(...rings.map((ring) => [ring]));
      shape = clip.intersection(whole, shape);
    } catch {
      continue;
    }
    if (shape.length === 0) continue;
    const group = groups.has(nameKey(name)) ? name : "";
    const land = group ? clean(job?.land) : name;
    const fillKey = `${nameKey(land)}|${nameKey(group)}`;
    const entry = fills.get(fillKey) ?? fills.set(fillKey, { land, group, polygons: [] }).get(fillKey);
    entry.polygons.push(...shape);
  }
  // The lines where the country changes inside the region: each line between two holders once (by the holder whose
  // name comes first), the stretches of it inside the region's own outline.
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
