/*! Open Historia — the ground troops have taken: the shapes the map is drawing of it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The regions with ground taken inside them, each as the shapes its layers
// draw (forcesTreeShapes.js). What is to be drawn is told here as pieces of
// work (forcesGroundJobs.js), each with a key: a region whose key has not
// changed keeps the shapes it has, one whose key has changed is worked out
// again in the worker (forcesGroundWorker.js), and one no longer told is let
// go. A region goes on being drawn as it was until its new shapes are in, so
// the map never shows a region with no ground at all. Each region's shapes
// carry the day of the run they were drawn as of (forcesPlay.js groundDayOf),
// so that what was taken since is drawn over them as the troops go
// (useGroundTaking.js) until its newer shapes are in.
//
// Nothing here is saved, and nothing here writes the game.

const NONE = Object.freeze([]);

let wanted = NONE;
// The map the work is of: { key, atlas } (the engine's map, atlas.madeFrom what it was built from), and whether the
// worker has been sent it.
let mapOf = null;
let mapSent = "";
// The shapes held, by region id: { key, shapes, day, asked }, `asked` the number of the request they were asked in.
const held = new Map();
// The day each piece of work asked for was drawn as of, by its key, and the number of the request it was asked in.
const dayOfKey = new Map();
const askedOfKey = new Map();
let wantedDay = Infinity;
// The pieces of work that could not be done, by their keys: not asked for again as they are.
const failed = new Set();
let shown = NONE;
const listeners = new Set();

let worker = null;
let workerFailed = false;
let request = 0;
let inFlight = "";

const emit = () => {
  for (const listener of [...listeners]) {
    try {
      listener(shown);
    } catch (error) {
      console.error("A listener for the taken ground failed:", error);
    }
  }
};
const publish = () => {
  const wantedIds = new Set(wanted.map((entry) => entry.id));
  for (const id of [...held.keys()]) if (!wantedIds.has(id)) held.delete(id);
  const next = [...held.entries()].map(([id, entry]) => ({ id, key: entry.key, shapes: entry.shapes, day: entry.day })).sort((one, other) => (one.id < other.id ? -1 : 1));
  if (next.length === shown.length && next.every((entry, at) => entry.key === shown[at].key && entry.id === shown[at].id)) return;
  shown = next.length > 0 ? Object.freeze(next) : NONE;
  emit();
};

// The regions being drawn now: [{ id, key, shapes, day }], shapes as forcesTreeShapes.js treeRegionShapes gives them,
// drawn as the ground stood on the evening of `day` of the run (Infinity, as it stands).
export const getForcesGround = () => shown;
// Whether every region asked for is drawn as it now is (or could not be cut, and keeps the map's own fill): what is
// on the map is the ground as the world has it, not as it was.
export const forcesGroundSettled = () => wanted.every((entry) => held.get(entry.id)?.key === entry.key || failed.has(entry.key));
export const subscribeForcesGround = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// What could not be drawn as it is is said once a region, not at every evening of a run.
const told = new Set();
const tellOnce = (id, words) => {
  if (told.has(id)) return;
  told.add(id);
  console.warn(words);
};

const take = (results) => {
  const keys = new Map(wanted.map((entry) => [entry.id, entry.key]));
  for (const result of Array.isArray(results) ? results : []) {
    // A region that could not be drawn even without the clipper keeps what it was drawn as before (it never loses the
    // ground taken in it for a newer answer that failed), or, drawn for the first time, the map's own fill. Said once
    // a region.
    if (result.error || !result.shapes) {
      tellOnce(result.id, `The ground taken in a region could not be drawn (${result.error ?? "no shapes"}); it keeps what it was drawn as before.`);
      failed.add(result.key);
      continue;
    }
    // An answer for a region whose ground has changed again since is drawn all the same where it is newer than what
    // the region has: it is the ground as of its own day (its `day`), and what was taken after that day is drawn over
    // it as the troops go (useGroundTaking.js) until the newer one is in. ("border shift updates a few seconds after
    // the territory is painted", the owner: while a run was played, the worker was slower than one evening of it, so
    // every answer was out of date by the time it came, every one was thrown away, and no region taken was drawn
    // again until the clock stopped.) An answer older than what the region has is let go.
    const asked = askedOfKey.get(result.key) ?? 0;
    const now = held.get(result.id);
    if (keys.has(result.id) && (!now || now.key === result.key || (now.asked ?? 0) < asked)) {
      held.set(result.id, { key: result.key, shapes: result.shapes, day: dayOfKey.get(result.key) ?? wantedDay, asked });
    }
  }
  for (const result of Array.isArray(results) ? results : []) {
    dayOfKey.delete(result.key);
    askedOfKey.delete(result.key);
  }
  publish();
};

// Worked out on the page itself, where there is no worker to do it (a test, a browser without module workers): on the
// page's own map, its tree made here.
const workHere = async (jobs, atlas) => {
  const [{ drawRegion }, module] = await Promise.all([import("./forcesGroundTree.js"), import("polygon-clipping")]);
  const clip = module.default ?? module;
  return jobs.map((entry) => {
    try {
      return { id: entry.id, key: entry.key, shapes: drawRegion(clip, atlas, entry.job) };
    } catch (error) {
      return { id: entry.id, key: entry.key, error: error instanceof Error ? error.message : String(error) };
    }
  });
};

let pump = () => {};
const settle = (requestId, results) => {
  if (inFlight !== requestId) return;
  inFlight = "";
  take(results);
  pump();
};
// The worker cannot do it (it would not start, or could not load its tools): the page does it itself from here on.
const abandonWorker = () => {
  workerFailed = true;
  try {
    worker?.terminate();
  } catch { /* gone already */ }
  worker = null;
  inFlight = "";
  pump();
};
const workerOf = () => {
  if (workerFailed || typeof Worker !== "function") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./forcesGroundWorker.js", import.meta.url), { type: "module", name: "openhistoria-forces-ground" });
  } catch {
    workerFailed = true;
    worker = null;
    return null;
  }
  mapSent = "";
  worker.onmessage = ({ data }) => {
    if (!data?.requestId || data.requestId !== inFlight) return;
    if (data.error) abandonWorker();
    else settle(data.requestId, data.results);
  };
  worker.onerror = abandonWorker;
  return worker;
};

pump = () => {
  if (inFlight) return;
  const due = wanted.filter((entry) => held.get(entry.id)?.key !== entry.key && !failed.has(entry.key));
  if (due.length === 0) return;
  request += 1;
  for (const entry of due) {
    dayOfKey.set(entry.key, wantedDay);
    askedOfKey.set(entry.key, request);
  }
  const requestId = `forces-ground-${request}`;
  inFlight = requestId;
  const off = mapOf?.atlas?.madeFrom ? workerOf() : null;
  if (off) {
    // (The map first, where the worker has not had it: what the engine's map was built from.)
    if (mapSent !== mapOf.key) {
      const made = mapOf.atlas.madeFrom;
      off.postMessage({ kind: "map", key: mapOf.key, regions: made.regions, options: made.options });
      mapSent = mapOf.key;
    }
    off.postMessage({ requestId, map: mapOf.key, jobs: due });
    return;
  }
  if (!mapOf?.atlas) {
    if (inFlight === requestId) inFlight = "";
    return;
  }
  workHere(due, mapOf.atlas).then((results) => settle(requestId, results)).catch((error) => {
    console.warn("The ground troops have taken could not be drawn:", error);
    for (const entry of due) failed.add(entry.key);
    if (inFlight === requestId) inFlight = "";
  });
};

// What is to be drawn: the pieces of work forcesGroundJobs.js groundJobs gives, a region each, the ground as it
// stood on the evening of `day` of the run, on a map ({ key, atlas }: the engine's map, its key the map's own). The
// same again asks for nothing (the same shapes, whatever the day).
export const setForcesGroundJobs = (jobs, day = Infinity, map = null) => {
  const next = (Array.isArray(jobs) ? jobs : []).filter((entry) => entry?.id && entry.key && entry.job);
  if (map?.atlas && (!mapOf || mapOf.atlas !== map.atlas)) mapOf = { key: String(map.key ?? map.atlas.madeFrom?.key ?? ""), atlas: map.atlas };
  if (next.length === wanted.length && next.every((entry, at) => entry.key === wanted[at].key)) return;
  wantedDay = Number.isNaN(Number(day)) ? Infinity : Number(day);
  wanted = next.length > 0 ? next : NONE;
  publish();
  pump();
};

export const resetForcesGroundForTest = () => {
  wanted = NONE;
  held.clear();
  failed.clear();
  dayOfKey.clear();
  askedOfKey.clear();
  told.clear();
  wantedDay = Infinity;
  mapOf = null;
  mapSent = "";
  shown = NONE;
  listeners.clear();
  inFlight = "";
};
