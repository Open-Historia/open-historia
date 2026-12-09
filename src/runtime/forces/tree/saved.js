/*! Open Historia — forces: the ground as a world keeps it, asked without a tree © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Who holds a place, and how much of a region each holder has, read straight
// from what a world keeps of the ground (world.forces: its tree's painted
// leaves, tree/painted.js; its shares and bases), with no ground tree made:
// a place's own code is found among its region's leaves by a halving search.
// The same answers the engine's ground (ground.js) gives, for the map, the war
// room, the reports, the generals and the rules, which read a world and never
// fight in it. A world written before the ground tree (its `claims`, not yet
// read into the tree) is read as it was (oldGround.js).
//
// Pure, and runs in bare node.

import { samplesOf } from "../atlas.js";
import { homeLng } from "../globe.js";
import { readOldGround } from "../oldGround.js";
import { nameKey } from "../parties.js";
import { worldOf } from "../core/worlds.js";
import { cellAt, codeOfPlace, handedOver, readCells, rowsInForce } from "./painted.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// The ground of a world, read.
//   holders   who holds each region in the records (parties.js holdersOf)
//   forces    the world's forces (state.js): { tree, bases, shares } (or, written before the tree, { claims, bases });
//             or { cells, bases }: each region's painted leaves already read ({ regionId: { codes, depths, names } }:
//             the map's, as the ground stood on a day of a run, forcesGroundJobs.js groundAt)
// Returns { holderAt(lng, lat, region?), sharesOf(region), shareOf(region, wanted), has(region), presentIn(region),
// regions(), cellsOf(region), namesOf(region), nearestHeld(...), version(region), waysOf(region) }: what a morning of
// the engine's asks of its ground (supply.js networkOf, for the war room's shading), the ways painted along aside (a
// world keeps none: the region's own places are joined).
export const savedGround = (atlas, holders, forces = null) => {
  const given = isRecord(forces?.cells) ? forces.cells : null;
  const tree = given ? null : isRecord(forces?.tree) && isRecord(forces.tree.regions) ? forces.tree : null;
  const old = !tree && !given && isRecord(forces?.claims) && Object.keys(forces.claims).length > 0 ? readOldGround(atlas, holders, forces) : null;
  const bases = isRecord(forces?.bases) ? forces.bases : {};
  const saved = isRecord(forces?.shares) ? forces.shares : {};
  const names = Array.isArray(tree?.names) ? tree.names.map(clean) : [];
  // (A region handed over whole in the records since its ground was laid is all its new holder's: its rows are not in
  // force, as the engine reads them too, tree/painted.js rowsInForce.)
  const stale = (region) => handedOver(bases, atlas.regions[region].id, holders.holder(region));
  let inForce = null;
  const rowsOf = () => {
    inForce ??= new Map(rowsInForce(atlas, holders, given ?? tree?.regions, bases));
    return inForce;
  };
  const read = new Map();
  // A region's painted leaves: { own, side } (tree/painted.js readCells), or null for none.
  const none = { codes: [], depths: [], names: [] };
  const cellsOf = (region) => {
    if ((!tree && !given) || region < 0) return null;
    if (read.has(region)) return read.get(region);
    const row = rowsOf().get(region);
    const made = !row ? null : given ? { own: row, side: none } : { own: readCells(row, names), side: readCells(row.s, names) };
    read.set(region, made);
    return made;
  };
  const holderAt = (lng, lat, region = atlas.regionAt(lng, lat)) => {
    if (region < 0) return "";
    if (old) return old.holderAt(lng, lat, region);
    const cells = cellsOf(region);
    if (!cells) return holders.holder(region);
    const code = codeOfPlace(lng, lat);
    for (const list of [cells.own, cells.side]) {
      const at = cellAt(list, code);
      if (at >= 0) return list.names[at];
    }
    return holders.holder(region);
  };
  const measured = new Map();
  const sharesOf = (region) => {
    const known = measured.get(region);
    if (known) return known;
    const holder = holders.holder(region);
    const shares = new Map();
    const add = (owner, share) => {
      const key = nameKey(owner);
      const entry = shares.get(key);
      if (entry) entry.share += share;
      else shares.set(key, { owner, share });
    };
    const id = atlas.regions[region].id;
    const cells = cellsOf(region);
    if (isRecord(saved[id]) && (cells || old) && !stale(region)) {
      // (As the engine measured it, on the tree.)
      for (const [owner, share] of Object.entries(saved[id])) if (Number(share) > 0) add(clean(owner), Number(share));
    } else if (old && old.regions().includes(region)) {
      // (A world written before the tree: measured at the region's places, as it was then.)
      const places = samplesOf(atlas, region);
      for (let at = 0; at < places.length; at += 2) add(old.holderAt(places[at], places[at + 1], region), 2 / places.length);
    } else if (cells) {
      // (Kept without its shares: measured as the engine measures it, each leaf's ground of the region, its own and its
      // side across the border alike, against all of it, both on the tree's flat world: the engine's core,
      // bintree.rs part_of_code.)
      const world = worldOf(atlas);
      let painted = 0;
      for (const each of [cells.own, cells.side]) {
        for (let at = 0; at < each.codes.length; at += 1) {
          const part = world.partOfCode(each.codes[at], each.depths[at], region);
          painted += part;
          add(each.names[at], part);
        }
      }
      const whole = Math.max(world.regionCellsOf(region), painted);
      for (const entry of shares.values()) entry.share /= whole || 1;
      if (whole > painted) add(holder, (whole - painted) / whole);
    }
    if (shares.size === 0) shares.set(nameKey(holder), { owner: holder, share: 1 });
    measured.set(region, shares);
    return shares;
  };
  const shareOf = (region, wanted) => {
    let total = 0;
    for (const entry of sharesOf(region).values()) if (wanted(entry.owner)) total += entry.share;
    return total;
  };
  const has = (region) => {
    const base = nameKey(holders.holder(region));
    for (const entry of sharesOf(region).values()) if (entry.share > 0 && nameKey(entry.owner) !== base) return true;
    return false;
  };
  const regions = () => {
    const ids = old ? old.regions() : [...rowsOf().keys()];
    return [...new Set(ids)].sort((one, other) => one - other);
  };
  // Who holds each of the places a region is measured at (atlas.js samplesOf), in their order.
  const named = new Map();
  const namesOf = (region) => {
    let names = named.get(region);
    if (!names) {
      const places = samplesOf(atlas, region);
      names = new Array(places.length / 2);
      for (let at = 0; at < names.length; at += 1) names[at] = holderAt(places[at * 2], places[at * 2 + 1], region);
      named.set(region, names);
    }
    return names;
  };
  const nearestHeld = (region, lng, lat, wanted, within) => {
    const { kx, ky } = atlas.regions[region];
    const places = samplesOf(atlas, region);
    const names = namesOf(region);
    let best = null;
    let least = within;
    for (let at = 0; at < places.length; at += 2) {
      const dx = homeLng(places[at] - lng) * kx;
      const dy = (places[at + 1] - lat) * ky;
      const far = Math.sqrt(dx * dx + dy * dy);
      if (far > least || !wanted(names[at / 2])) continue;
      least = far;
      best = { at: [places[at], places[at + 1]], km: far };
    }
    return best;
  };
  return {
    holderAt,
    namesOf,
    nearestHeld,
    version: () => 0,
    waysOf: () => [],
    sharesOf,
    shareOf,
    has,
    presentIn: (region) => [...sharesOf(region).values()].filter((entry) => entry.owner && entry.share > 0),
    regions,
    cellsOf,
  };
};
