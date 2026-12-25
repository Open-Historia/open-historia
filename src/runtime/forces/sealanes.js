/*! Open Historia — forces: the way by sea, from coast to coast, with no sheet of cells under it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Playing as the UK Argentina have invaded the falklands but the war room
// isn't showing up" (a player's report, 2026-11-10). A war across the sea had
// no battlefield in the old engine, so it had no war room and no way for
// troops to be sent to it. Here troops go anywhere on the world map, and where
// there is no way overland they go by sea.
//
// The old engine found a ship's way over a sheet of quarter-degree cells laid
// on the whole world. There is no such sheet here ("dont use the old grid
// system", the owner). The sea's ways are found between the coasts themselves:
//
//   harbours   every region with a coast has a few places along it (atlas.js
//              `coast`); those are where troops embark and come ashore. A fleet
//              lies a little off one (offshoreOf), never on the shore itself
//   the shore  the map's shoreline and a skeleton of places just off it, joined
//              along the shore and across each water (waters.js): every channel
//              the map draws, however narrow, is followed
//   the net    each harbour, and each of the open sea's own places, joined to the
//              places of the skeleton and of the net it has open water to; a
//              WATER is what this net joins, worked out once for the whole map
//              (waterOf): a lake, a closed sea and the ocean each its own
//   a lane     from each harbour and place of the open sea, to the nearest few it
//              has open water to: the long legs across the open sea, kept with the
//              map as they are first asked for
//   a way      from place to place along the net and the lanes, the shortest:
//              found only between places one water joins, and then always found;
//              then straightened wherever the course between two of its places is
//              open water
//
// "Open water" is exact (waters.js clearWater): a course crosses no shore along
// its whole length, from the very place a fleet lies. So no lane, net or way
// crosses land, but for a leg along the shore that keeps SHORE_OFF_KM off it
// (crossing land only where the drawing leaves less water than that), and the
// short way between a harbour's quay and the place off it.
//
// Worked out in the engine's core (crates/forces-core sea.rs: the twin of what was here sum for sum), once for a map and
// kept with it; this file is its door. What a caller wants of the harbours (`wanted`, by region) crosses as a table.
//
// Pure, the same on every machine, and runs in bare node.

import { ICE_NORTH, ICE_SOUTH, MARK_KM, clearWater, seaOf } from "./waters.js";

export { ICE_NORTH, ICE_SOUTH, MARK_KM };

// How far off a coast a fleet lies when it is sent to one (its station, its port, a beach).
export const OFFSHORE_KM = 12;
// The least clear water round a place off a coast for the coast to be a harbour: a circle this far across.
export const SEA_ROOM_KM = 4;

// The harbours of a map: [{ lng, lat, region, at, shore, off }], and those of each region (by region, in order), then
// the open sea's own places (region -1: nobody embarks or lands at one, but a way may pass them). Only a coast that
// opens on real water is a harbour; `shore` is which of its region's shores it is on (atlas.js coastRuns), and `off`
// the place a little out to sea from it where its fleets lie and its ways begin (offshoreOf). `lanes`: those worked out
// so far, from each harbour or place of the open sea, Map from -> [{ to, km }].
//
// "Poland's fleets stood inland" (the owner, 2026-12-07); "allow it on all water" (2026-12-08): a harbour is one where
// it opens on REAL WATER, which a gap in the drawing is not: somewhere within OFFSHORE_KM off it a place with clear
// water all round it, SEA_ROOM_KM across at the least, unless the designer's nearest mark says otherwise either way.
// Each water is a sea of its own: a way is found only between harbours that water joins.
export const harboursOf = (atlas) => {
  if (atlas.sea) return atlas.sea;
  const { world, taking } = seaOf(atlas);
  const numbers = world.sea.harbours(taking);
  const nodes = [];
  const byRegion = new Map();
  for (let at = 0; at < numbers.length / 6; at += 1) {
    const k = at * 6;
    const node = { lng: numbers[k], lat: numbers[k + 1], region: numbers[k + 2], shore: numbers[k + 3], at, off: [numbers[k + 4], numbers[k + 5]] };
    nodes.push(node);
    if (node.region >= 0) (byRegion.get(node.region) ?? byRegion.set(node.region, []).get(node.region)).push(at);
  }
  atlas.sea = {
    nodes,
    byRegion,
    get lanes() {
      return new Map(world.sea.lanes());
    },
  };
  return atlas.sea;
};

// Whether the course between two places is over water all the way (and out of the ice): waters.js, exactly.
export const openWater = (atlas, a, b) => clearWater(atlas, a, b);

// THE WATER a harbour, or a place of the open sea, lies on (an index of harboursOf): the same number for every place
// one water joins, and a different one for each water (a lake, a closed sea, the ocean). Worked out once for the
// whole map, so the same whoever asks and in whatever order. For whether two harbours' fleets may ever meet
// (theatres.js).
export const waterOf = (atlas, at) => {
  const { world, taking } = seaOf(atlas);
  return Number.isInteger(at) && at >= 0 ? world.sea.waterOf(taking, at) : -1;
};

// The water a place at sea lies on (as waterOf), or -1 where it lies on none (ashore, in the ice, in a gap of the map).
export const waterAt = (atlas, lng, lat) => {
  const { world, taking } = seaOf(atlas);
  return world.sea.waterAt(taking, Number(lng), Number(lat));
};

// The place of a water nearest a place (one ashore, a fleet's goal clicked on the coast): of the harbours on that
// water within `km`, the place off the nearest; else the nearest place of the net on it. null where none is so near.
export const waterNear = (atlas, place, water, km = 100) => {
  const { world, taking } = seaOf(atlas);
  return world.sea.waterNear(taking, Number(place[0]), Number(place[1]), water, km);
};

// The most voyages a map keeps worked out: past it, they are worked out again as they are asked for. (Kept here as well
// as in the core: the same voyage is given as the very same object, as it always was.)
const SEA_WAYS_KEPT_MOST = 20000;
const keptWays = new WeakMap();
const waysOf = (atlas) => {
  let ways = keptWays.get(atlas);
  if (!ways) {
    ways = new Map();
    keptWays.set(atlas, ways);
  }
  return ways;
};
const remember = (ways, key, way) => {
  if (ways.size >= SEA_WAYS_KEPT_MOST) ways.clear();
  ways.set(key, way);
  return way;
};

// The course from one place at sea to another: straight where the water between is open, else along the net, then
// straightened; null where no water joins them (a lake, another ocean the map closes off). [[lng, lat]...].
export const seaCourse = (atlas, from, to) => {
  if (clearWater(atlas, from, to)) return [from, to];
  const ways = waysOf(atlas);
  const key = `course|${from[0]},${from[1]}|${to[0]},${to[1]}`;
  const kept = ways.get(key);
  if (kept !== undefined) return kept;
  const { world, taking } = seaOf(atlas);
  const course = world.sea.course(taking, from, to);
  if (course) {
    // (Its ends are the places asked from and to, as they were given.)
    course[0] = from;
    course[course.length - 1] = to;
  }
  return remember(ways, key, course);
};

// The way by sea from one region's coast to another's: { points: [[lng, lat]...], km, from, to }
// (`from` and `to` the regions it sails from and lands in), or null where no water joins them. It begins on the quay
// of the harbour it sails from, goes out to the place off it, and ends on the quay of the one it lands at.
//   near     a place: of the harbours of `fromRegion`, the search begins from all, and the way's
//            length counts the march to each from there (so the nearer harbour is preferred)
//   toward   a place the landing should be near, of the harbours of `toRegion`
//   fromWater, toWater   only the harbours of those regions on these waters (waterOf: a fleet's way is on the water it
//                        is on, and lands nothing on another)
// (Kept: the same voyage is asked for every day it lasts, by everybody making it. Which harbours it sails from and
// lands at depends on `near` and `toward`, so a way is kept by them as well as by the two regions.)
export const seaWay = (atlas, fromRegion, toRegion, { near = null, toward = null, fromWater = null, toWater = null } = {}) => {
  const sea = harboursOf(atlas);
  const onWater = (nodes, water) => (water === null || !nodes ? nodes : nodes.filter((at) => waterOf(atlas, at) === water));
  const starts = onWater(sea.byRegion.get(fromRegion), fromWater);
  const goals = onWater(sea.byRegion.get(toRegion), toWater);
  if (!starts || !goals || starts.length === 0 || goals.length === 0) return null;
  const ways = waysOf(atlas);
  const key = `${fromRegion}>${toRegion}|${near ? `${near[0]},${near[1]}` : ""}|${toward ? `${toward[0]},${toward[1]}` : ""}|${fromWater ?? ""}>${toWater ?? ""}`;
  const kept = ways.get(key);
  if (kept !== undefined) return kept;
  const { world, taking } = seaOf(atlas);
  const way = world.sea.way(taking, fromRegion, toRegion, near ? [Number(near[0]), Number(near[1])] : null, toward ? [Number(toward[0]), Number(toward[1])] : null, fromWater, toWater);
  return remember(ways, key, way ? { points: way.points, km: way.km, from: fromRegion, to: toRegion } : null);
};

// A place a little out to sea from a harbour (its region's inside behind it): where a fleet lies off that coast. The
// harbour's own place where no water lies off it.
export const offshoreOf = (atlas, node, km = OFFSHORE_KM) => {
  const { world, taking } = seaOf(atlas);
  const region = Number.isInteger(node.region) && node.region >= 0 && node.region < atlas.regions.length ? node.region : -1;
  return world.sea.offshore(taking, node.lng, node.lat, region, km);
};

// Whether a place of the map's list of harbours is one a fleet may lie in (every one is: harboursOf keeps no other).
export const joinsSea = (atlas, at) => Boolean(harboursOf(atlas).nodes[at]);

// Whether a place lies on water a fleet may lie on: in no region, with sea room about it (no sliver between two
// regions), unless a mark of the designer's says otherwise.
export const atOpenSea = (atlas, lng, lat) => {
  const { world, taking } = seaOf(atlas);
  return world.sea.openAt(taking, Number(lng), Number(lat));
};

// What a caller wants of the harbours, as a table by region (null: every one).
const tableOf = (atlas, wanted) => {
  if (!wanted) return null;
  const table = new Uint8Array(atlas.regions.length);
  for (const region of harboursOf(atlas).byRegion.keys()) table[region] = wanted(region) ? 1 : 0;
  return table;
};

// The harbour nearest a place as the crow flies, whatever lies between (for a place ashore, which has open water to
// none): { lng, lat, region, at }, or null.
export const harbourNearest = (atlas, lng, lat, wanted = null) => {
  const sea = harboursOf(atlas);
  const { world, taking } = seaOf(atlas);
  const at = world.sea.harbour(taking, false, Number(lng), Number(lat), tableOf(atlas, wanted));
  return at >= 0 ? sea.nodes[at] : null;
};

// Whether a harbour sees the open sea: the course from the place off it to one of the open sea's own places nearest
// it is over water (kept with the map).
export const seesOpenSea = (atlas, at) => {
  const { world, taking } = seaOf(atlas);
  return world.sea.sees(taking, at);
};

// The harbours of a country grouped by the water they lie on (waterOf: a country's coasts on two waters are two,
// Russia's on the Baltic and on the Caspian). Returns [[harbour index, ...], ...], each list in order, the lists by
// their first.
export const coastsOf = (atlas, harbours) => {
  const lists = new Map();
  for (const at of [...harbours].sort((one, other) => one - other)) {
    const water = waterOf(atlas, at);
    (lists.get(water) ?? lists.set(water, []).get(water)).push(at);
  }
  return [...lists.values()].sort((one, other) => one[0] - other[0]);
};

// The harbour a place at sea makes for when it has nowhere else to go: the nearest it has open water to (to the place
// off it), of those that are harbours (joinsSea) and `wanted` (by region). No farther than a quarter of the way round
// the world.
export const nearestHarbour = (atlas, lng, lat, wanted = null) => {
  const sea = harboursOf(atlas);
  const { world, taking } = seaOf(atlas);
  const at = world.sea.harbour(taking, true, Number(lng), Number(lat), tableOf(atlas, wanted));
  return at >= 0 ? sea.nodes[at] : null;
};
