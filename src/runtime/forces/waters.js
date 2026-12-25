/*! Open Historia — forces: the map's waters, read from the coasts themselves © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "the Black Sea and the Persian Gulf are sealed off from the ocean" (the review of the sea and air redesign,
// 2026-12-08). Which water joins which was told from lanes of sight between a few harbours of each region: where the
// harbours were too few to see round a cape (Musandam) or along a strait inside one region (the Dardanelles, all of it
// in Çanakkale), the water was cut in two; where a lane was let through "whatever lies between" (narrows, the first
// and last 8 km of every lane), it crossed land, and a lake leaked into the ocean. And a water was named from
// whichever harbour was asked first, so two fleets on one sea could be told they were on two.
//
// Here the waters are read from the water itself, once for a map, and nothing else decides them:
//
//   the shoreline   every free edge of the map's regions (atlas.js `shoreline`) is coast, but for a border drawn
//                   twice (two regions' edges lying on each other, a map drawn by hand), which is land. Each is
//                   turned so that the water is on its left, and joined to the one the water follows it along at its
//                   end: at a corner where more than two meet (two waters touching at a point), the next one round
//                   the water's side. The ends left where a border drawn twice meets the coast are closed across the
//                   mouth of the gap (SEAL_KM), so that the gap is no water.
//   the skeleton    a place a few tens of metres off every corner of the shoreline, on the water's side, and each
//                   joined to the next along the shore: every channel the map draws, the Bosporus and the
//                   Dardanelles among them, is followed however narrow it is drawn.
//   the rays        each shore that is an island in its water (the water lies west of its westmost corner) is joined
//                   to the first shore met due west of that corner, over open water. Every shore of one water is so
//                   joined to the rest (the shores of a water are its outer shore and its islands), and no two
//                   waters are.
//   open water      whether the straight course between two places is over water all the way: whether it crosses
//                   the shoreline anywhere along its length (exactly, not by looks at places along it), and is out
//                   of the ice.
//
// sealanes.js lays the harbours and the open sea's own places on this, joins each to the skeleton places it has open
// water to, and takes a water to be what that whole net joins (waterOf): undirected, worked out at once for the whole
// map, the same whoever asks and in whatever order. Every way by sea is found on the same net, so a way is found
// exactly between places the same water joins, and every leg of it is open water or follows the shore.
//
// Worked out in the engine's core (crates/forces-core sea.rs: the twin of what was here sum for sum), once for a map and
// kept with it: this file tells the core what the map says of its sea (seaFacts), and asks it.
//
// Pure, the same on every machine (globe.js), and runs in bare node.

import { takingFor, worldOf } from "./core/worlds.js";

// The ice: on a globe nobody sails nearer the poles than this, drawn or not (a world map seldom draws Antarctica).
export const ICE_SOUTH = -62;
export const ICE_NORTH = 80;
// How far off the shore the skeleton keeps: under half the narrowest channel a world map draws (the Bosporus is
// drawn some 500 m across at its narrowest), and so little that a leg along the shore crosses land only where the
// drawing itself leaves less water than twice this.
export const SHORE_OFF_KM = 0.05;
// A designer's mark (the atlas's `seaMarks`, [{ lng, lat, km, water }]) reaches this far where it says no farther.
export const MARK_KM = 40;

// What the map says of its sea, as numbers (sea.rs Told::read): its shoreline (every free edge of its regions, the way
// its ring is drawn, and whether its region lies to its left: atlas.js `shoreline`), the designer's marks, and each
// region's coast places with the shore each is on (atlas.js `coast`, `coastRuns`).
export const seaFacts = (atlas) => {
  const line = atlas.shoreline ?? { ax: [], ay: [], bx: [], by: [], region: [], landLeft: [] };
  const out = [line.ax.length];
  for (let at = 0; at < line.ax.length; at += 1) out.push(line.ax[at], line.ay[at], line.bx[at], line.by[at], line.region[at], line.landLeft[at] ? 1 : 0);
  const marks = Array.isArray(atlas.seaMarks) ? atlas.seaMarks : [];
  out.push(marks.length);
  for (const mark of marks) out.push(Number(mark?.lng), Number(mark?.lat), Number(mark?.km), mark && mark.water !== false ? 1 : 0);
  out.push(atlas.regions.length);
  for (const region of atlas.regions) {
    const coast = region.coast ?? [];
    out.push(coast.length);
    for (let at = 0; at < coast.length; at += 1) out.push(coast[at][0], coast[at][1], region.coastRuns?.[at] ?? 0);
  }
  return out;
};

// The core's map with its sea told, and a taking of the map's measure to ask it on: { world, taking }, kept with the atlas.
const seas = new WeakMap();
export const seaOf = (atlas) => {
  let kept = seas.get(atlas);
  if (!kept) {
    const world = worldOf(atlas);
    world.tellSea(seaFacts(atlas));
    kept = { world, taking: takingFor(atlas.measure) };
    seas.set(atlas, kept);
  }
  return kept;
};

// Whether the course between two places is over water all the way: both places off the land, out of the ice, and the
// course (the great circle a fleet sails, on a globe; the straight line on a flat map) crossing no shore.
export const clearWater = (atlas, a, b) => {
  const { world, taking } = seaOf(atlas);
  return world.sea.clear(taking, [Number(a[0]), Number(a[1])], [Number(b[0]), Number(b[1])]);
};

// The shoreline's sizes: { stretches, shores, rays, corners, legs }.
export const shorelineOf = (atlas) => {
  const { world, taking } = seaOf(atlas);
  const [stretches, shores, rays, corners, legs] = world.sea.shore(taking);
  return { stretches, shores, rays, corners, legs };
};
