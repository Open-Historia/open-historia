/*! Open Historia — the map's own ground tree, which a region's ground is drawn on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// To draw a region's ground (forcesTreeShapes.js) every leaf of the ground tree
// that holds ground of it is wanted, each with who holds that ground: the
// region's painted leaves as the world keeps them (runtime/forces/tree/painted.js)
// and the leaves round them the region's holder in the records holds. The
// leaves come from the map's own tree (runtime/forces/tree/bintree.js baseTree:
// made once a map, in the ground worker), copied once to draw on: a region
// drawn is cut as the map's borders ask (cutRegion) and its painted leaves are
// halved into it where it is coarser (as the engine's tree was), so its leaves
// meet theirs edge to edge, and nothing is painted on it. It is let go and
// copied afresh once it has grown past GROWN_MOST nodes.
//
// Pure, and runs in bare node (and in the ground worker, forcesGroundWorker.js).

import { baseTree, cloneTree, codeOf, cutRegion, ensure, forEachLeafOf } from "../../runtime/forces/tree/bintree.js";
import { cellAt } from "../../runtime/forces/tree/painted.js";
import { plainRegionShapes, treeRegionShapes } from "./forcesTreeShapes.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
// (Copied afresh once it has grown past this many nodes.)
const GROWN_MOST = 1 << 22;

const drawing = new WeakMap();
const drawingOf = (atlas) => {
  let made = drawing.get(atlas);
  if (!made || made.t.size > GROWN_MOST) {
    const { t, map } = baseTree(atlas);
    made = { t: cloneTree(t), map };
    drawing.set(atlas, made);
  }
  return made;
};

// Every leaf that holds ground of a region, with who holds it: [code, depth, holder, ...] in the tree's order.
//   painted   the region's painted leaves ({ codes, depths, names }, in order: its own and those across its border)
//   base      who holds the rest of it (the region's holder in the records)
export const regionLeaves = (atlas, region, painted, base) => {
  const { t, map } = drawingOf(atlas);
  cutRegion(t, map, region);
  for (let at = 0; at < painted.codes.length; at += 1) ensure(t, map, painted.codes[at], painted.depths[at]);
  const cells = [];
  const holder = clean(base);
  forEachLeafOf(t, map, region, (n) => {
    const code = codeOf(t, n);
    const at = cellAt(painted, code);
    cells.push(code, t.depth[n], at >= 0 ? painted.names[at] : holder);
  }, true);
  return cells;
};

// A region's ground drawn (forcesTreeShapes.js treeRegionShapes), from its job (forcesGroundJobs.js groundJobs); one
// with nothing painted in it, whole (plainRegionShapes).
//   clip   polygon-clipping
export const drawRegion = (clip, atlas, job) => plainRegionShapes(job) ?? treeRegionShapes(clip, { ...job, cells: regionLeaves(atlas, job.region, job.painted, job.base) });
