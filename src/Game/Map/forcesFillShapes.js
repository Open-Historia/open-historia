/*! Open Historia — ground a ring closed round: each pocket as one shape, for its border to close in on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "why is it using circles like that at all, just have it fill it in by making
// the borders move inward until the area is under full control" (the owner,
// 2026-11-15). What fell for being surrounded in a turn is a pocket each
// (runtime/forces/taking.js fillSurrounded): the regions that fell whole, and
// in the regions it was a part of, the leaves of the ground tree it took
// (runtime/forces/ground.js fill: nothing is made up for it, and the map draws
// those leaves). Here, when the turn is brought back (Game/AI/forcesApply.js),
// each pocket is made one shape, all of it together: its leaves' outline made
// smooth as the ground is drawn (forcesTreeShapes.js smoothOutline), cut by each
// region's border, and the regions it took whole, joined, so that the map closes
// it in as one, with one border going in (forcesFilling.js) and nothing laid
// twice.
//
// Pure, and runs in bare node: polygon-clipping is handed in.

import { shapeOf } from "../../runtime/forces/state.js";
import { regionPolygons } from "./forcesGroundJobs.js";
import { anchorOf, smoothOutline } from "./forcesTreeShapes.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// A pocket's shape is kept to this many points at most: made simpler till it is (Douglas-Peucker), by this many
// kilometres first and twice as many each time after.
const POCKET_POINTS_MOST = 8000;
const SIMPLER_KM = 0.05;
const SIMPLER_KM_MOST = 20;
const pointsOf = (shape) => shape.reduce((sum, polygon) => sum + polygon.reduce((count, ring) => count + ring.length, 0), 0);

// Douglas-Peucker on a closed ring, in kilometres: null where too little of it is left to be a ring.
const simplerRing = (ring, tolerance, kx, ky) => {
  const open = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring;
  if (open.length < 3) return null;
  if (open.length <= 8) return [...open, open[0]];
  const xs = open.map(([lng]) => lng * kx);
  const ys = open.map(([, lat]) => lat * ky);
  // (Cut where it is farthest from its first point: two halves, each kept to its ends.)
  let far = 0;
  let farthest = -1;
  for (let at = 1; at < open.length; at += 1) {
    const dd = (xs[at] - xs[0]) ** 2 + (ys[at] - ys[0]) ** 2;
    if (dd > farthest) {
      farthest = dd;
      far = at;
    }
  }
  const keep = new Uint8Array(open.length + 1);
  keep[0] = 1;
  keep[far] = 1;
  keep[open.length] = 1;
  const xAt = (at) => xs[at % open.length];
  const yAt = (at) => ys[at % open.length];
  const stack = [[0, far], [far, open.length]];
  while (stack.length > 0) {
    const [from, to] = stack.pop();
    if (to - from < 2) continue;
    const ex = xAt(to) - xAt(from);
    const ey = yAt(to) - yAt(from);
    const length = Math.sqrt(ex * ex + ey * ey);
    let worst = -1;
    let most = -1;
    for (let at = from + 1; at < to; at += 1) {
      const off = length > 0
        ? Math.abs(ex * (yAt(from) - yAt(at)) - ey * (xAt(from) - xAt(at))) / length
        : Math.sqrt((xAt(at) - xAt(from)) ** 2 + (yAt(at) - yAt(from)) ** 2);
      if (off > most) {
        most = off;
        worst = at;
      }
    }
    if (most > tolerance) {
      keep[worst] = 1;
      stack.push([from, worst], [worst, to]);
    }
  }
  const kept = [];
  for (let at = 0; at < open.length; at += 1) if (keep[at]) kept.push(open[at]);
  if (kept.length < 3) return null;
  kept.push(kept[0]);
  return kept;
};
const simpler = (shape, tolerance, kx, ky) => {
  const out = [];
  for (const polygon of shape) {
    const outer = simplerRing(polygon[0], tolerance, kx, ky);
    if (!outer) continue;
    out.push([outer, ...polygon.slice(1).map((ring) => simplerRing(ring, tolerance, kx, ky)).filter(Boolean)]);
  }
  return out;
};

// Some shapes as one (a MultiPolygon's coordinates), kept to POCKET_POINTS_MOST points.
export const joinedShape = (clip, shapes, { kx = 70, ky = 111 } = {}) => {
  const some = shapes.filter((shape) => Array.isArray(shape) && shape.length > 0);
  if (some.length === 0) return [];
  let joined = some[0];
  for (const shape of some.slice(1)) {
    try {
      joined = clip.union(joined, shape);
    } catch {
      // (Where two cannot be joined they are kept side by side.)
      joined = [...joined, ...shape];
    }
  }
  let shape = joined;
  for (let tolerance = SIMPLER_KM; pointsOf(shape) > POCKET_POINTS_MOST && tolerance <= SIMPLER_KM_MOST; tolerance *= 2) shape = simpler(joined, tolerance, kx, ky);
  return shapeOf(shape) ?? [];
};

// A region's leaves of a pocket as drawn: their outline made smooth, cut by the region's border (a leaf the border runs
// through reaches over it), as the ground layer cuts every holder's ground in a region.
const fallenIn = (clip, atlas, id, cells) => {
  const index = atlas.indexOf.get(id);
  if (index === undefined) return [];
  const shape = smoothOutline(cells, anchorOf(atlas.regions[index]));
  const region = regionPolygons(atlas, id);
  if (shape.length === 0 || !region?.length) return shape;
  try {
    return clip.intersection(shape, region);
  } catch {
    return shape;
  }
};

// A turn's run with each pocket made one shape (runTurnForces with drawFills; forcesApply.js): the leaves it took
// (fillsMade, a region each), and the regions it took whole, joined, in forces.filled. Changes `result` and gives it
// back; the leaves handed out with it are let go.
//   atlas   the map (runtime/forces/atlas.js)
export const drawPockets = (clip, { result, atlas } = {}) => {
  const forces = result?.forces;
  if (!forces || !atlas?.regions) return result;
  const byPocket = new Map();
  for (const made of list(result?.fillsMade)) {
    if (list(made?.cells).length === 0) continue;
    const regions = byPocket.get(made.pocket) ?? byPocket.set(made.pocket, new Map()).get(made.pocket);
    const id = clean(made.region);
    regions.set(id, [...(regions.get(id) ?? []), ...made.cells]);
  }
  forces.filled = list(forces.filled).map((pocket, at) => {
    const first = atlas.indexOf.get(clean(pocket?.regions?.[0]));
    const scale = first === undefined ? { kx: 70, ky: 111 } : atlas.regions[first];
    const shapes = [...(byPocket.get(at) ?? new Map())].map(([id, cells]) => fallenIn(clip, atlas, id, cells));
    for (const id of list(pocket?.whole)) shapes.push(regionPolygons(atlas, clean(id)) ?? []);
    const shape = joinedShape(clip, shapes, scale);
    return shape.length > 0 ? { ...pocket, shape } : pocket;
  });
  result.fillsMade = [];
  return result;
};
