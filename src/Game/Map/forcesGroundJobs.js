/*! Open Historia — the ground troops have taken: what the map is asked to draw of it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The regions with ground taken inside them (world.forces.tree: the ground
// tree's painted leaves, runtime/forces/ground.js), each told as one piece of
// work for the ground worker (forcesGroundWorker.js): its painted leaves, whose
// it is by the records, and its outline. A piece of work carries a key: the
// same key is the same shapes, so a region is worked out again only when its
// ground has changed.
//
// While a run is played on the map, the ground is told as it stood on an
// evening of it: the run's days (world.forces.days) played over the ground the
// run began on (groundAt).
//
// Pure, and runs in bare node: the map (runtime/forces/atlas.js) is handed in.

import { groundOfDay, readCells, readDays } from "../../runtime/forces/tree/painted.js";
import { anchorOf } from "./forcesTreeShapes.js";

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
    polygons = atlas.regions[index].shapes.map((shape) => shape.rings.map(({ xs, ys }) => {
      const ring = [];
      for (let at = 0; at < xs.length; at += 1) ring.push([xs[at], ys[at]]);
      ring.push([xs[0], ys[0]]);
      return ring;
    }));
    kept.set(index, polygons);
  }
  return polygons;
};

// A region's shape as the coordinates of a GeoJSON MultiPolygon, by its id: null where the map has no such region.
export const regionPolygons = (atlas, id) => {
  const index = atlas?.indexOf?.get(String(id));
  return index === undefined ? null : polygonsOf(atlas, index);
};

// Two lists of leaves (painted.js readCells) as one, in the tree's order.
const together = (one, other) => {
  if (other.codes.length === 0) return one;
  if (one.codes.length === 0) return other;
  const out = { codes: [], depths: [], names: [] };
  let a = 0;
  let b = 0;
  while (a < one.codes.length || b < other.codes.length) {
    const fromOne = b >= other.codes.length || (a < one.codes.length && one.codes[a] < other.codes[b]);
    const from = fromOne ? one : other;
    const at = fromOne ? a++ : b++;
    out.codes.push(from.codes[at]);
    out.depths.push(from.depths[at]);
    out.names.push(from.names[at]);
  }
  return out;
};

const daysRead = new WeakMap();
const treesRead = new WeakMap();
// The ground of each region with ground taken in it, as it stood `day` whole days into the run whose days are kept
// (`days`: world.forces.days, `tracks.n` days in all; Infinity, as the world has it now): Map regionId -> { cells, base },
// `cells` its painted leaves, `base` the holder in the records it was laid over then (null: as the records have it
// now). A region the run's days say nothing of is as the world has it.
export const groundAt = ({ tree = null, days = null, tracks = null, day = Infinity } = {}) => {
  const out = new Map();
  if (tree && typeof tree === "object") {
    let read = treesRead.get(tree);
    if (!read) {
      read = new Map();
      for (const [id, row] of Object.entries(tree.regions ?? {})) read.set(id, together(readCells(row, list(tree.names)), readCells(row?.s, list(tree.names))));
      treesRead.set(tree, read);
    }
    for (const [id, cells] of read) out.set(id, { cells, base: null });
  }
  const length = Math.max(0, Math.round(Number(tracks?.n) || 0));
  if (!days || !(day < length)) return out;
  let read = daysRead.get(days);
  if (read === undefined) {
    read = readDays(days);
    daysRead.set(days, read);
  }
  for (const [id, entry] of groundOfDay(read, Math.max(0, day) - 1)) out.set(id, entry);
  return out;
};

const hashOf = (text) => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};
const cellsKey = new WeakMap();
const keyOfCells = (cells) => {
  let key = cellsKey.get(cells);
  if (key === undefined) {
    key = hashOf(`${cells.codes.join(",")}|${cells.depths.join(",")}|${cells.names.join("\u001f")}`);
    cellsKey.set(cells, key);
  }
  return key;
};

// The work to be done for a world's taken ground: [{ id, key, job }], a region each, the job as the ground worker draws
// it ({ id, region, painted, base, land, group, groups, polygons, anchor }).
//   atlas     the map (runtime/forces/atlas.js buildAtlas)
//   ground    groundAt's: each region's painted leaves, and the holder in the records they were laid over then
//   landOf    (regionId) => the country whose land it is in the records
//   groupOf   (regionId) => the group in whose area it lies, or ""
//   isGroup   (name) => whether a holder is a group
//   also      regions drawn here whether or not they have ground taken in them yet: those the troops take ground in
//             later in the run being played, whose ground is drawn as they go (useGroundTaking.js) over shapes of
//             these (the map's own fill and borders left out of them for the whole of the playing)
export const groundJobs = ({ atlas, ground = new Map(), landOf = () => "", groupOf = () => "", isGroup = () => false, also = null } = {}) => {
  if (!atlas?.regions?.length) return [];
  const ids = new Set(ground.keys());
  for (const id of also ?? []) ids.add(String(id));
  const jobs = [];
  const none = { codes: [], depths: [], names: [] };
  for (const id of [...ids].sort()) {
    const index = atlas.indexOf.get(id);
    if (index === undefined) continue;
    const entry = ground.get(id);
    const cells = entry?.cells ?? none;
    if (cells.codes.length === 0 && !also?.has?.(id)) continue;
    // (Over the holder in the records it was laid over then: a group's area, else a country's land.)
    const then = clean(entry?.base);
    const land = then && !isGroup(then) ? then : clean(landOf(id));
    const group = then ? (isGroup(then) ? then : "") : clean(groupOf(id));
    const groups = [...new Set([group, ...cells.names].filter((name) => name && isGroup(name)))].sort();
    const key = `${id}|${hashOf(JSON.stringify([land, group, groups]))}|${keyOfCells(cells)}`;
    jobs.push({ id, key, job: { id, region: index, painted: cells, base: group || land, land, group, groups, polygons: polygonsOf(atlas, index), anchor: anchorOf(atlas.regions[index]) } });
  }
  return jobs;
};
