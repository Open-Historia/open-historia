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
//   counterPlace  where its counter is drawn that day: where its formation was then, at every zoom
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

// Where a formation's counter is drawn on a day of the run: on its way (placeOnWay), where the formation itself was
// then. A counter is drawn where its formation stands and nowhere else, at every zoom: the engine keeps formations
// apart (runtime/forces/separation.js), so the map never moves one off its place for it not to cover another. The
// arrows (forcesArrows.js) put their heads here too, so that each stands on its counter.
export const counterPlace = (points, day) => placeOnWay(points, day);

// The counters split, for a run played from day `from`, into those that stand still all through it (no way, or one
// done by then) and those that go somewhere in it: { still, moving }, each a FeatureCollection. Only the moving are
// worked out and handed to the map frame by frame (their own source: ForcesLayers.jsx); the still are set once a run.
// Every frame was a new collection of every counter of every country.
export const splitMoving = (troops, ways, from = 0) => {
  const features = Array.isArray(troops?.features) ? troops.features : [];
  const still = [];
  const moving = [];
  for (const feature of features) {
    const way = ways.get(feature?.properties?.id);
    (way && from < way[way.length - 1].day ? moving : still).push(feature);
  }
  return {
    still: still.length > 0 ? { type: "FeatureCollection", features: still } : EMPTY,
    moving: moving.length > 0 ? { type: "FeatureCollection", features: moving } : EMPTY,
  };
};

// The counters (formationFeatures, forcesFeatures.js) as they stand on a day of the run: each that went somewhere
// where its way has it that day, one raised during the run not yet there before the day it was raised, and once its
// way is done, as it now stands; the rest as they are.
//   ways     waysOf's
//   within   (lng, lat) => whether a counter there is drawn (the map's view while it plays: those far off it are
//            left out, so that what is drawn each moment is what can be seen); none, every one
export const replayFrame = (troops, ways, day, { within = null } = {}) => {
  const features = Array.isArray(troops?.features) ? troops.features : null;
  if (!features) return troops ?? EMPTY;
  const out = [];
  for (const feature of features) {
    const id = feature?.properties?.id;
    const way = ways.get(id);
    let shown = feature;
    if (way && day < way[way.length - 1].day) {
      if (day < way[0].day) continue;
      const at = counterPlace(way, day);
      if (at) shown = { ...feature, geometry: { type: "Point", coordinates: at } };
    }
    if (within && !within(shown.geometry.coordinates[0], shown.geometry.coordinates[1])) continue;
    out.push(shown);
  }
  return { type: "FeatureCollection", features: out };
};
