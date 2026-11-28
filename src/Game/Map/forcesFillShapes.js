/*! Open Historia — ground a ring closed round: each pocket as one shape, for its border to close in on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "why is it using circles like that at all, just have it fill it in by making
// the borders move inward until the area is under full control" (the owner,
// 2026-11-15). What fell for being surrounded in a turn is a pocket each
// (runtime/forces/taking.js fillSurrounded): the regions that fell whole, and
// in the regions it was a part of, a fill each, whose outline the engine has
// traced by its own rule of what the fill holds (runtime/forces/ground.js
// traceFill; nothing is made up for it, and the map draws it there). Here,
// when the turn is brought back (Game/AI/forcesApply.js), each pocket is made
// one shape, all of it together: its fills' outlines and the regions it took
// whole, joined, so that the map closes it in as one, with one border going
// in (forcesFilling.js) and nothing laid twice.
//
// Pure, and runs in bare node: polygon-clipping is handed in.

import { inRegion } from "../../runtime/forces/atlas.js";
import { shapeOf } from "../../runtime/forces/state.js";
import { regionPolygons } from "./forcesGroundJobs.js";
import { clipped } from "./forcesGroundShapes.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// A pocket's shape is kept to this many points at most: made simpler till it is (Douglas-Peucker), by this many
// kilometres first and twice as many each time after.
const POCKET_POINTS_MOST = 8000;
const SIMPLER_KM = 0.05;
const SIMPLER_KM_MOST = 20;
// A pocket smaller than this the map never showed apart from the strokes round it (forcesGroundShapes.js paintLike
// fills such a hole in a side's paint): it is not closed in.
export const POCKET_SHOWN_KM2 = 40;

const pointsOf = (shape) => shape.reduce((sum, polygon) => sum + polygon.reduce((count, ring) => count + ring.length, 0), 0);
const areaKm2Of = (shape, kx, ky) => shape.reduce((sum, polygon) => sum + polygon.reduce((inner, ring, at) => {
  let twice = 0;
  for (let one = 1; one < ring.length; one += 1) twice += ring[one - 1][0] * kx * ring[one][1] * ky - ring[one][0] * kx * ring[one - 1][1] * ky;
  return inner + (at === 0 ? 1 : -1) * (Math.abs(twice) / 2);
}, 0), 0);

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

// A fill's outline cut by its region's border, as the ground layer cuts every holder's ground in a region
// (forcesGroundShapes.js): it is traced a step of the engine's net past that border (runtime/forces/outline.js
// `beyond`), and what it holds is cut by the border there; drawn uncut, it stood out over the region next door while
// its border closed in. One that lies wholly in its region is drawn as traced; one that cannot be cut, likewise.
const withinRegion = (clip, shape, atlas, id) => {
  const index = atlas.indexOf.get(id);
  if (index === undefined || shape.every((polygon) => polygon.every((ring) => ring.every(([lng, lat]) => inRegion(atlas, index, lng, lat))))) return shape;
  const region = regionPolygons(atlas, id);
  if (!region || region.length === 0) return shape;
  try {
    return clipped(clip, "intersection", [shape, region]);
  } catch {
    return shape;
  }
};

// A turn's run with each pocket made one shape (runTurnForces with drawFills; forcesApply.js): its fills' outlines
// (fillsMade, each cut by its region's border) and the regions it took whole, joined, in forces.filled. Changes
// `result` and gives it back; the outlines handed out with it are let go.
//   atlas   the map (runtime/forces/atlas.js)
export const drawPockets = (clip, { result, atlas } = {}) => {
  const forces = result?.forces;
  if (!forces || !atlas?.regions) return result;
  const byPocket = new Map();
  for (const made of list(result?.fillsMade)) {
    if (list(made?.shape).length === 0) continue;
    const shapes = byPocket.get(made.pocket) ?? [];
    shapes.push(withinRegion(clip, made.shape, atlas, clean(made.region)));
    byPocket.set(made.pocket, shapes);
  }
  forces.filled = list(forces.filled).map((pocket, at) => {
    const first = atlas.indexOf.get(clean(pocket?.regions?.[0]));
    const scale = first === undefined ? { kx: 70, ky: 111 } : atlas.regions[first];
    const shapes = [...(byPocket.get(at) ?? [])];
    for (const id of list(pocket?.whole)) shapes.push(regionPolygons(atlas, clean(id)) ?? []);
    const shape = joinedShape(clip, shapes, scale);
    return shape.length > 0 && areaKm2Of(shape, scale.kx, scale.ky) >= POCKET_SHOWN_KM2 ? { ...pocket, shape } : pocket;
  });
  result.fillsMade = [];
  return result;
};
