/*! Open Historia — forces: what the map is told to draw of the ground tree © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The map draws a region's ground (Game/Map/forcesTreeShapes.js) from the
// leaves that cover it, each told by its code (bintree.js codeOf: its corners
// follow from the code alone) and who holds it:
//
//   the region's own leaves            painted, its painter; else its holder in the records
//   leaves its border runs through     the same, where painted; where not, "?":
//                                      whoever holds the leaf of the region beside it
//
// so that the leaves told cover all of the region, and the map cuts their
// holders' ground by the region's own outline: where ground runs to the
// region's border, the border drawn is the map's own, exactly.
//
// Pure, and runs in bare node.

import { MIXED, codeOf, forEachLeafIn, regionBox } from "./bintree.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
// Who holds a leaf of another region whose ground there nobody painted: the holder of the leaf beside it (the map).
export const BESIDE = "?";

const polygonsKept = new WeakMap();
// A region's shapes as GeoJSON MultiPolygon coordinates (rings closed), in the map's own turn of the world.
export const regionRings = (atlas, region) => {
  let kept = polygonsKept.get(atlas);
  if (!kept) {
    kept = new Map();
    polygonsKept.set(atlas, kept);
  }
  let rings = kept.get(region);
  if (!rings) {
    rings = atlas.regions[region].shapes.map((shape) => shape.rings.map(({ xs, ys }) => {
      const ring = [];
      for (let at = 0; at < xs.length; at += 1) ring.push([xs[at], ys[at]]);
      ring.push([xs[0], ys[0]]);
      return ring;
    }));
    kept.set(region, rings);
  }
  return rings;
};

// One region's ground as the map is told it: { id, tree: true, polygons, land, group, cells: [code, depth, holder,
// ...] }, the leaves in the tree's order. `names` the ground's holders (treeGround.js names), `holderOf(region)` its
// holder in the records, `landOf` and `groupOf` the region's country and group by the records.
export const treeRegionJob = ({ atlas, t, map, names, holderOf, landOf = () => "", groupOf = () => "" }, region) => {
  const [west, south, east, north] = regionBox(map, region);
  const cells = [];
  forEachLeafIn(t, west, south, east, north, (n) => {
    const own = t.reg[n] === region;
    if (!own && !(t.flag[n] & MIXED)) return;
    const holder = t.hold[n] ? names[t.hold[n]] : own ? clean(holderOf(region)) : BESIDE;
    cells.push(codeOf(t, n), t.depth[n], holder);
  });
  const id = atlas.regions[region].id;
  return { id, tree: true, polygons: regionRings(atlas, region), land: clean(landOf(id)), group: clean(groupOf(id)), cells };
};

const hashOf = (text) => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};
// The work for every region with painted ground (and those of `also`): [{ id, key, job }], a region whose leaves are
// the same keeping its key, so that only regions whose ground changed are drawn again.
export const treeJobs = (context, { also = null, isGroup = () => false } = {}) => {
  const regions = new Set(context.t.held.keys());
  for (const id of also ?? []) {
    const region = context.atlas.indexOf.get(String(id));
    if (region !== undefined) regions.add(region);
  }
  const jobs = [];
  for (const region of [...regions].sort((one, other) => one - other)) {
    const job = treeRegionJob(context, region);
    const holders = new Set();
    for (let at = 2; at < job.cells.length; at += 3) holders.add(job.cells[at]);
    job.groups = [...holders].filter((name) => name !== BESIDE && isGroup(name)).sort();
    jobs.push({ id: job.id, key: `${job.id}|tree|${hashOf(JSON.stringify([job.land, job.group, job.cells]))}`, job });
  }
  return jobs;
};
