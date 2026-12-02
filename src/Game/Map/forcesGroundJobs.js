/*! Open Historia — the ground troops have taken: what the map is asked to draw of it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The regions with ground taken inside them (world.forces.claims, as
// runtime/forces/ground.js keeps it), each told as one piece of work for
// forcesGroundShapes.js: its own shape, its bands, whose it is by the records,
// and the same of every region it shares a border with (what lies across its
// edge is read from them). A piece of work carries a key: the same key is the
// same shapes, so a region is worked out again only when its ground, or a
// neighbour's, has changed.
//
// Pure, and runs in bare node: the map (runtime/forces/atlas.js) is handed in.

import { createTreeGround } from "../../runtime/forces/tree/treeGround.js";
import { treeJobs } from "../../runtime/forces/tree/treeDraw.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// A region's shapes as closed rings of [lng, lat], kept by the map they are read from.
const shapesKept = new WeakMap();
const polygonsOf = (atlas, index) => {
  let kept = shapesKept.get(atlas);
  if (!kept) {
    kept = new Map();
    shapesKept.set(atlas, kept);
  }
  let polygons = kept.get(index);
  if (!polygons) {
    polygons = atlas.regions[index].shapes.map((shape) => ({
      middle: (shape.west + shape.east) / 2,
      rings: shape.rings.map(({ xs, ys }) => {
        const ring = [];
        for (let at = 0; at < xs.length; at += 1) ring.push([xs[at], ys[at]]);
        ring.push([xs[0], ys[0]]);
        return ring;
      }),
    }));
    kept.set(index, polygons);
  }
  return polygons;
};
// ...in the copy of the world nearest a longitude (a region across the date line is told whole).
const polygonsNear = (atlas, index, anchor) => polygonsOf(atlas, index).map(({ middle, rings }) => {
  const turns = atlas.measure.flat ? 0 : Math.round((anchor - middle) / 360);
  return turns === 0 ? rings : rings.map((ring) => ring.map(([lng, lat]) => [lng + turns * 360, lat]));
});

// A region's shape as the coordinates of a GeoJSON MultiPolygon, by its id: null where the map has no such region.
export const regionPolygons = (atlas, id) => {
  const index = atlas?.indexOf?.get(String(id));
  return index === undefined ? null : polygonsOf(atlas, index).map(({ rings }) => rings);
};

// A region as forcesGroundShapes.js is told it, in the copy of the world nearest a longitude: { id, kx, ky,
// polygons, land, group, bands }.
const regionTold = (atlas, index, anchor, { landOf = () => "", groupOf = () => "", bands = [] } = {}) => {
  const region = atlas.regions[index];
  return {
    id: region.id,
    kx: region.kx,
    ky: region.ky,
    polygons: polygonsNear(atlas, index, anchor),
    land: clean(landOf(region.id)),
    group: clean(groupOf(region.id)),
    bands: list(bands),
  };
};

const hashOf = (text) => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};

// A region's rows told by a number: each row's own, worked out once a row (a row is a record the world keeps whole,
// and the rows of a region as of an evening of a run are the same rows, fewer of them), folded together in their
// order. Every region and each of its neighbours was written out whole and hashed again at every evening of a run
// being played, hundreds of rows of shapes each time.
const rowHashes = new WeakMap();
const rowHash = (row) => {
  if (!row || typeof row !== "object") return hashOf(String(row));
  let hash = rowHashes.get(row);
  if (hash === undefined) {
    hash = hashOf(JSON.stringify(row));
    rowHashes.set(row, hash);
  }
  return hash;
};
const rowsHash = (rows) => {
  let hash = 2166136261;
  for (const row of rows) {
    const one = rowHash(row);
    for (let index = 0; index < one.length; index += 1) {
      hash ^= one.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 124;
    hash = Math.imul(hash, 16777619);
  }
  return `${rows.length}:${(hash >>> 0).toString(36)}`;
};

// The work to be done for a world's taken ground: [{ id, key, job }], a region each.
//   atlas     the map (runtime/forces/atlas.js buildAtlas)
//   claims    world.forces.claims: { regionId: [[owner, lngA, latA, lngB, latB, km, day], ...] }
//   bases     world.forces.bases: { regionId: the holder in the records its claims were laid over }. A region handed
//             over whole in the records since is all its new holder's: its claims are not drawn (ground.js)
//   landOf    (regionId) => the country whose land it is in the records
//   groupOf   (regionId) => the group in whose area it lies, or ""
//   isGroup   (name) => whether a holder is a group
//   also      regions drawn here whether or not they have ground taken in them yet: those the troops take ground in
//             later in the run being played, whose ground is drawn as they go (useGroundTaking.js) over shapes of
//             these (the map's own fill and borders left out of them for the whole of the playing)
export const groundJobs = ({ atlas, claims = {}, bases = null, landOf = () => "", groupOf = () => "", isGroup = () => false, also = null } = {}) => {
  if (!atlas?.regions?.length) return [];
  const fold = (name) => clean(name).toLowerCase();
  const stale = (id) => Boolean(bases) && typeof bases[id] === "string" && fold(bases[id]) !== fold(clean(groupOf(id)) || clean(landOf(id)));
  const bandsOf = (id) => (stale(id) ? [] : list(claims?.[id]));
  const told = (index, anchor) => regionTold(atlas, index, anchor, { landOf, groupOf, bands: bandsOf(atlas.regions[index].id) });
  const jobs = [];
  const ids = new Set(Object.keys(claims && typeof claims === "object" ? claims : {}));
  for (const id of also ?? []) ids.add(String(id));
  for (const id of [...ids].sort()) {
    const index = atlas.indexOf.get(id);
    if (index === undefined || (bandsOf(id).length === 0 && !also?.has?.(id))) continue;
    const region = atlas.regions[index];
    const anchor = region.at[0];
    const own = told(index, anchor);
    const neighbours = [];
    for (const at of region.links) {
      const link = atlas.links[at];
      if (link.kind !== "land") continue;
      neighbours.push(told(link.a === index ? link.b : link.a, anchor));
    }
    const names = new Set();
    for (const entry of [own, ...neighbours]) {
      if (entry.group) names.add(entry.group);
      for (const band of entry.bands) names.add(clean(band?.[0]));
    }
    const groups = [...names].filter((name) => name && isGroup(name)).sort();
    const key = hashOf(JSON.stringify([own.land, own.group, rowsHash(own.bands), groups, neighbours.map((entry) => [entry.id, entry.land, entry.group, rowsHash(entry.bands)])]));
    jobs.push({ id, key: `${id}|${key}`, job: { ...own, flat: atlas.measure.flat === true, anchor, groups, neighbours } });
  }
  return jobs;
};

// ---- the ground kept as a tree (runtime/forces/tree: a prototype) ------------------------------------------------

// A world's tree (world.forces.tree) read onto the map once, by the tree as the world keeps it.
const treesRead = new WeakMap();
// The work to be done for ground kept as a tree: [{ id, key, job }], a region each, as groundJobs gives it; the job is
// drawn by forcesTreeShapes.js (the worker tells them apart by `job.tree`). The map's own tree is made once a map
// (tree/bintree.js baseTree, a few seconds for the whole world) and each world's leaves read into a copy of it.
export const treeGroundJobs = ({ atlas, tree, clock = 0, landOf = () => "", groupOf = () => "", isGroup = () => false, also = null } = {}) => {
  if (!atlas?.regions?.length || !tree || typeof tree !== "object") return [];
  const holderOf = (region) => clean(groupOf(atlas.regions[region].id)) || clean(landOf(atlas.regions[region].id));
  let read = treesRead.get(tree);
  if (!read || read.atlas !== atlas) {
    read = { atlas, ground: createTreeGround(atlas, { holder: holderOf }, { tree, clock }) };
    treesRead.set(tree, read);
  }
  const { ground } = read;
  return treeJobs({ atlas, t: ground.tree(), map: ground.map, names: ground.names(), holderOf, landOf, groupOf }, { also, isGroup });
};
