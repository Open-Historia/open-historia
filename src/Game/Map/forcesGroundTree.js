/*! Open Historia — the map's own ground tree, which a region's ground is drawn on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// To draw a region's ground (forcesTreeShapes.js) every leaf of the ground tree
// that holds ground of it is wanted, each with who holds that ground: the
// region's painted leaves as the world keeps them (runtime/forces/tree/painted.js)
// and the leaves round them the region's holder in the records holds. The
// leaves come from the map's own tree (the engine's core, crates/forces-core:
// made once a map, in the ground worker): a region
// drawn is cut as the map's borders ask (cutRegion) and its painted leaves are
// halved into it where it is coarser (as the engine's tree was), so its leaves
// meet theirs edge to edge, and nothing is painted on it. It is the engine's
// core's (a ground of it nobody paints), let go and made afresh once it has
// grown past GROWN_MOST nodes.
//
// Pure, and runs in bare node (and in the ground worker, forcesGroundWorker.js).

import { forcesCore } from "../../runtime/forces/core/forcesCoreReady.js";
import { worldOf } from "../../runtime/forces/core/worlds.js";
import { cellAt } from "../../runtime/forces/tree/painted.js";
import { plainRegionShapes, treeRegionShapes } from "./forcesTreeShapes.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
// (Made afresh once it has grown past this many nodes.)
const GROWN_MOST = 1 << 22;

// The map's drawing ground: a ground of the engine's core nobody paints, made once a map.
const drawing = new WeakMap();
const drawingOf = (atlas) => {
  let made = drawing.get(atlas);
  if (!made || made.tree.size() > GROWN_MOST) {
    made?.free();
    forcesCore();
    made = worldOf(atlas).ground(new Uint32Array(atlas.regions.length));
    drawing.set(atlas, made);
  }
  return made;
};

// Every leaf that holds ground of a region, with who holds it: [code, depth, holder, ...] in the tree's order.
//   painted   the region's painted leaves ({ codes, depths, names }, in order: its own and those across its border)
//   base      who holds the rest of it (the region's holder in the records)
export const regionLeaves = (atlas, region, painted, base) => {
  const ground = drawingOf(atlas);
  const asked = new Float64Array(painted.codes.length * 2);
  for (let at = 0; at < painted.codes.length; at += 1) {
    asked[at * 2] = painted.codes[at];
    asked[at * 2 + 1] = painted.depths[at];
  }
  // (In the core: the region cut as the map's borders ask, its painted leaves made where it is coarser.)
  const leaves = ground.regionLeaves(region, asked);
  const cells = [];
  const holder = clean(base);
  for (let at = 0; at < leaves.length; at += 2) {
    const code = leaves[at];
    const found = cellAt(painted, code);
    cells.push(code, leaves[at + 1], found >= 0 ? painted.names[found] : holder);
  }
  return cells;
};

// A region's ground drawn (forcesTreeShapes.js treeRegionShapes), from its job (forcesGroundJobs.js groundJobs); one
// with nothing painted in it, whole (plainRegionShapes).
//   clip   polygon-clipping
export const drawRegion = (clip, atlas, job) => plainRegionShapes(job) ?? treeRegionShapes(clip, { ...job, cells: regionLeaves(atlas, job.region, job.painted, job.base) });
