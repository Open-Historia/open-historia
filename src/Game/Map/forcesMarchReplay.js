/*! Open Historia — the forces engine's counters, played along the ways a skip's run kept © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "I sent my troops to invade mexico in conquer mode ... It didnt show the
// troops move it just had them teleport" (the owner, 2026-11-26). The engine
// works a skip out whole before any of it is shown, and the map drew each
// formation where the run left it: nothing of the way it went was kept. The
// world keeps it now (runtime/forces/tracks.js, world.forces.tracks: the last
// run's ways, a few points each), and when a skip lands the map plays it: the
// arrows grow behind the formations (ForcesArrows.jsx) and each counter goes
// along its way, on the one clock of forcesPlay.js, so a counter stands at the
// head of its arrow. With Reduce motion on (the game's switch or the system's)
// nothing is played: the arrows are drawn whole and the counters stand where
// they now are.
//
//   waysOf        each formation's way of the run, read once for a record of them
//   placeOnWay    where a way has its formation on a day of the run (a fraction of one too)
//   counterPlace  where its counter is drawn that day: there, or drawn apart from others (forcesFan.js)
//   replayFrame   the counters as they stand on a day of the run
//
// Pure, and runs in bare node. The playing itself is useMarchReplay.js.

import { decodeTrack } from "../../runtime/forces/tracks.js";

const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
const NO_WAYS = new Map();

// The ways of a run (world.forces.tracks): Map formationId -> [{ day, lng, lat }], each of two places or more.
const read = new WeakMap();
export const waysOf = (tracks) => {
  if (!tracks || typeof tracks !== "object" || !tracks.t || typeof tracks.t !== "object") return NO_WAYS;
  if (read.has(tracks)) return read.get(tracks);
  const ways = new Map();
  for (const [id, packed] of Object.entries(tracks.t)) {
    const points = decodeTrack(packed);
    if (points.length >= 2) ways.set(id, points);
  }
  read.set(tracks, ways);
  return ways;
};

// Where a way has its formation on a day: between two of its places it goes evenly; before its first, at its first;
// after its last, at its last.
export const placeOnWay = (points, day) => {
  if (!Array.isArray(points) || points.length === 0) return null;
  if (!(day > points[0].day)) return [points[0].lng, points[0].lat];
  for (let at = 1; at < points.length; at += 1) {
    const next = points[at];
    if (day > next.day) continue;
    const last = points[at - 1];
    const share = next.day > last.day ? (day - last.day) / (next.day - last.day) : 1;
    return [last.lng + (next.lng - last.lng) * share, last.lat + (next.lat - last.lat) * share];
  }
  const end = points[points.length - 1];
  return [end.lng, end.lat];
};

// Where a formation's counter is drawn on a day of the run: on its way (placeOnWay), and, where its counter is drawn
// somewhere other than where it stands (`drawn`, forcesFan.js fanPlaces), that much off its way as it has gone of it,
// so that it comes to where it is drawn at the end of its way and no jump is seen as the playing ends. The arrows
// (forcesArrows.js) put their heads here too, so that each stands on its counter.
export const counterPlace = (points, day, drawn = null) => {
  const at = placeOnWay(points, day);
  if (!at || !drawn) return at;
  const first = points[0];
  const end = points[points.length - 1];
  const span = end.day - first.day;
  const gone = span > 0 ? Math.max(0, Math.min(1, (day - first.day) / span)) : 1;
  at[0] += (drawn[0] - end.lng) * gone;
  at[1] += (drawn[1] - end.lat) * gone;
  return at;
};

// The counters (formationFeatures, forcesFeatures.js) as they stand on a day of the run: each that went somewhere
// where its way has it that day, one raised during the run not yet there before the day it was raised, and once its
// way is done, as it now stands; the rest as they are.
//   ways     waysOf's
//   within   (lng, lat) => whether a counter there is drawn (the map's view while it plays: those far off it are
//            left out, so that what is drawn each moment is what can be seen); none, every one
//   fan      where the counters that would cover others are drawn as they now stand (forcesFan.js fanPlaces): one
//            on its way is drawn that much off it as it has gone of it, so that it comes to where it is drawn
//            at the end of its way, and no jump is seen as the playing ends
export const replayFrame = (troops, ways, day, { within = null, fan = null } = {}) => {
  const features = Array.isArray(troops?.features) ? troops.features : null;
  if (!features) return troops ?? EMPTY;
  const out = [];
  for (const feature of features) {
    const id = feature?.properties?.id;
    const way = ways.get(id);
    let shown = feature;
    if (way && day < way[way.length - 1].day) {
      if (day < way[0].day) continue;
      const at = counterPlace(way, day, fan?.get(id) ?? null);
      if (at) shown = { ...feature, geometry: { type: "Point", coordinates: at } };
    }
    if (within && !within(shown.geometry.coordinates[0], shown.geometry.coordinates[1])) continue;
    out.push(shown);
  }
  return { type: "FeatureCollection", features: out };
};
