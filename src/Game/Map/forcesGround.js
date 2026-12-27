/*! Open Historia — the ground troops have taken: the shapes the map is drawing of it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The regions with ground taken inside them, each as the shapes its layers
// draw (forcesTreeShapes.js). What is to be drawn is told here as pieces of
// work (forcesGroundJobs.js), each with a key: a region whose key has not
// changed keeps the shapes it has, one whose key has changed is worked out
// again in the worker (forcesGroundWorker.js), and one no longer told is let
// go. A region goes on being drawn as it was until its new shapes are in, so
// the map never shows a region with no ground at all. Each region's shapes
// carry the day of the run they are the ground of (forcesPlay.js groundDayOf),
// so that what was taken since is drawn over them as the troops go
// (useGroundTaking.js) until its newer shapes are in.
//
// "captured ground does not show in the replay until the game is reloaded" (a tester, 2026-12). All of it was asked
// for in one request at a time, every changed region at once, of a worker that was trusted to answer: a request it
// never answered (a clipping that ran away, a worker the browser let go) stopped all drawing of the ground until the
// page was reloaded, and a large one held every evening after it. Now:
//
//   - a region with no ground taken in it yet (one the run's troops are about to enter) is drawn here at once, whole,
//     in its holder's colour (forcesTreeShapes.js plainRegionShapes): what the worker would have drawn of it;
//   - the rest is asked for a few regions at a time (CHUNK_MOST), those on the screen first, and always for the
//     evening wanted now: an evening the clock has passed is not worked out;
//   - the worker says it is at work on a request, then sends each region as it is drawn, then says it is done, each
//     within a deadline (MAP_MS_MOST, JOB_MS_MOST). A worker that misses one, fails, or cannot be sent the request is
//     let go and another made, and what it had not answered is asked again. A region it was at work on when it
//     failed is asked again by itself, and one that fails ATTEMPTS_MOST times keeps what it was drawn as before; a
//     worker that keeps failing before it is at work (WORKER_FAILS_MOST) gives way to the page itself;
//   - an answer that comes after the ground has changed again is drawn only where nothing asked for later is held.
//
// Nothing here is saved, and nothing here writes the game.

import { createWorkerRest } from "../../runtime/workerRest.js";
import { plainRegionShapes } from "./forcesTreeShapes.js";

const NONE = Object.freeze([]);

// The most regions asked for in one request.
export const CHUNK_MOST = 6;
// How long the worker is given to say it is at work on a request (the map, where it is sent with it, built first),
// and then for each region.
export const MAP_MS_MOST = 30000;
export const JOB_MS_MOST = 8000;
// How many times a region's piece of work is asked for before it is left as it was drawn.
export const ATTEMPTS_MOST = 3;
// How many failures of the worker itself (not of a region's work) in a row before the page does the work.
export const WORKER_FAILS_MOST = 3;
let limits = { mapMs: MAP_MS_MOST, jobMs: JOB_MS_MOST };

let wanted = NONE;
// The key wanted of each region, by its id.
let wantedKeys = new Map();
let wantedDay = Infinity;
let wantedRun = "";
// How many times what is wanted has changed: an answer is as new as the change it was last wanted at.
let generation = 0;
// The map the work is of: { key, atlas } (the engine's map, atlas.madeFrom what it was built from), and whether the
// worker has been sent it.
let mapOf = null;
let mapSent = "";
// The shapes held, by region id: { key, shapes, day, generation }, `day` the evening of the run they are the ground of
// and `generation` when that was last wanted.
const held = new Map();
// The pieces of work asked for and not yet answered, by their keys: { day, generation } when each was last wanted.
const askedOf = new Map();
// How many times each piece of work has been asked for in a request that failed, by its key.
const attempts = new Map();
// The pieces of work that could not be done, by their keys: not asked for again as they are.
const failed = new Set();
// The part of the map on the screen: [west, south, east, north], or null.
let focus = null;
let shown = NONE;
let shownKeys = new Map();
const listeners = new Set();

let worker = null;
let workerFailed = false;
let workerFails = 0;
let request = 0;
// The request under way: { id, jobs, answered, worker, timer, started }.
let inFlight = null;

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
  for (const id of [...held.keys()]) if (!wantedKeys.has(id)) held.delete(id);
  const next = [...held.entries()].map(([id, entry]) => ({ id, key: entry.key, shapes: entry.shapes, day: entry.day })).sort((one, other) => (one.id < other.id ? -1 : 1));
  if (next.length === shown.length && next.every((entry, at) => entry.key === shown[at].key && entry.id === shown[at].id && entry.day === shown[at].day)) return;
  shown = next.length > 0 ? Object.freeze(next) : NONE;
  shownKeys = new Map(shown.map((entry) => [entry.id, entry.key]));
  emit();
};

// The regions being drawn now: [{ id, key, shapes, day }], shapes as forcesTreeShapes.js treeRegionShapes gives them,
// the ground as it stood on the evening of `day` of the run (Infinity, as it stands).
export const getForcesGround = () => shown;
// Whether every region asked for is drawn as it now is (or could not be cut, and keeps the map's own fill): what is
// on the map (what getForcesGround gives) is the ground as the world has it, not as it was.
export const forcesGroundSettled = () => wanted.every((entry) => shownKeys.get(entry.id) === entry.key || failed.has(entry.key));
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

// An answer for one region, taken in (published by whoever took it).
const accept = (result) => {
  const asked = askedOf.get(result.key) ?? { day: wantedDay, generation: 0 };
  askedOf.delete(result.key);
  // A region that could not be drawn keeps what it was drawn as before (it never loses the ground taken in it for a
  // newer answer that failed), or, drawn for the first time, the map's own fill. Its drawing fails the same way each
  // time it is asked: not asked again. Said once a region.
  if (result.error || !result.shapes) {
    tellOnce(result.id, `The ground taken in a region could not be drawn (${result.error ?? "no shapes"}); it keeps what it was drawn as before.`);
    failed.add(result.key);
    return;
  }
  attempts.delete(result.key);
  const key = wantedKeys.get(result.id);
  if (key === undefined) return;
  if (key === result.key) {
    held.set(result.id, { key, shapes: result.shapes, day: wantedDay, generation });
    return;
  }
  // An answer for a region whose ground has changed again since is drawn all the same where nothing wanted later is
  // held: it is the ground as of its own day, and what was taken after that day is drawn over it as the troops go
  // (useGroundTaking.js) until the newer one is in. ("border shift updates a few seconds after the territory is
  // painted", the owner: while a run was played, the worker was slower than one evening of it, so every answer was
  // out of date by the time it came, every one was thrown away, and no region taken was drawn again until the clock
  // stopped.) An answer older than what the region has is let go.
  const now = held.get(result.id);
  if (!now || (now.key !== key && now.generation < asked.generation)) held.set(result.id, { key: result.key, shapes: result.shapes, day: asked.day, generation: asked.generation });
};

// A region with no ground taken in it is drawn here at once (it is all its holder's): never asked of the worker.
const drawPlain = () => {
  for (const entry of wanted) {
    if (held.get(entry.id)?.key === entry.key) continue;
    const shapes = plainRegionShapes(entry.job);
    if (shapes) held.set(entry.id, { key: entry.key, shapes, day: wantedDay, generation });
  }
};

// ---- the worker -------------------------------------------------------------------------------------------------

const dropWorker = (given) => {
  if (!given) return;
  try {
    given.terminate();
  } catch { /* gone already */ }
  if (worker === given) {
    worker = null;
    mapSent = "";
  }
};
// (It holds the engine's map, some hundreds of megabytes: ended once no ground has changed for a while, and made again
// with the next that does. runtime/workerRest.js)
const REST_MS = 2 * 60 * 1000;
const workerRest = createWorkerRest({ letGo: () => dropWorker(worker) });
const armDeadline = (record, ms, onMiss) => {
  if (record.timer) clearTimeout(record.timer);
  record.timer = setTimeout(() => {
    record.timer = 0;
    onMiss();
  }, ms);
};
const endRequest = (record) => {
  if (record.timer) clearTimeout(record.timer);
  record.timer = 0;
  if (inFlight !== record) return;
  inFlight = null;
  workerRest.end(REST_MS);
};
let pump = () => {};
const finish = (record) => {
  if (inFlight !== record) return;
  endRequest(record);
  workerFails = 0;
  publish();
  pump();
};
// A request that failed: the worker that had it (if any) is let go and the regions it had not answered are asked
// again. Failed before the worker was at work on it (it would not start, could not be sent the request, or could not
// read the map), it is the worker that failed, and WORKER_FAILS_MOST of those in a row give the work to the page.
// Failed once it was, the regions not yet answered are at fault: each is asked again by itself, next, and one asked
// ATTEMPTS_MOST times keeps what it was drawn as before.
const fail = (record, why = "") => {
  if (inFlight !== record) return;
  endRequest(record);
  dropWorker(record.worker);
  if (!record.started) {
    workerFails += 1;
    if (workerFails >= WORKER_FAILS_MOST) workerFailed = true;
    for (const entry of record.jobs) askedOf.delete(entry.key);
    publish();
    pump();
    return;
  }
  for (const entry of record.jobs) {
    if (record.answered.has(entry.key)) continue;
    askedOf.delete(entry.key);
    const tries = (attempts.get(entry.key) ?? 0) + 1;
    attempts.set(entry.key, tries);
    if (tries >= ATTEMPTS_MOST) {
      failed.add(entry.key);
      tellOnce(entry.id, `The ground taken in a region could not be drawn (${why || "no answer"}); it keeps what it was drawn as before.`);
    }
  }
  publish();
  pump();
};

const workerOf = () => {
  if (workerFailed || typeof Worker !== "function") return null;
  if (worker) return worker;
  let made;
  try {
    made = new Worker(new URL("./forcesGroundWorker.js", import.meta.url), { type: "module", name: "openhistoria-forces-ground" });
  } catch {
    workerFails += 1;
    if (workerFails >= WORKER_FAILS_MOST) workerFailed = true;
    return null;
  }
  worker = made;
  mapSent = "";
  made.onmessage = ({ data }) => {
    const record = inFlight;
    if (!record || record.worker !== made || data?.requestId !== record.id) return;
    if (data.error) {
      fail(record, String(data.error));
      return;
    }
    // (It is at work on the request: from now on a deadline a region.)
    if (data.started) record.started = true;
    for (const result of Array.isArray(data.results) ? data.results : []) {
      if (!result?.key) continue;
      record.answered.add(result.key);
      accept(result);
    }
    if (data.done) finish(record);
    else armDeadline(record, limits.jobMs, () => fail(record, "the worker did not answer in time"));
  };
  // (A worker that fails, or whose message cannot be read, is let go: with a request under way it is asked again.)
  const broken = (why) => () => {
    if (inFlight?.worker === made) fail(inFlight, why);
    else {
      dropWorker(made);
      workerFails += 1;
      if (workerFails >= WORKER_FAILS_MOST) workerFailed = true;
    }
  };
  made.onerror = broken("the worker failed");
  made.onmessageerror = broken("the worker's answer could not be read");
  return made;
};

// Worked out on the page itself, where there is no worker to do it (a test, a browser without module workers, a
// worker that kept failing): on the page's own map, its tree made here, a region at a time with the page let go
// between them.
const workHere = async (record, atlas) => {
  const [{ drawRegion }, module, { readyForcesCore }] = await Promise.all([import("./forcesGroundTree.js"), import("polygon-clipping"), import("../../runtime/forces/core/forcesCoreReady.js")]);
  // (The leaves are found in the engine's core, WebAssembly: loaded once.)
  await readyForcesCore();
  const clip = module.default ?? module;
  for (const entry of record.jobs) {
    if (inFlight !== record) return;
    let result;
    try {
      result = { id: entry.id, key: entry.key, shapes: drawRegion(clip, atlas, entry.job) };
    } catch (error) {
      result = { id: entry.id, key: entry.key, error: error instanceof Error ? error.message : String(error) };
    }
    record.answered.add(entry.key);
    accept(result);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

// The regions due, those on the screen first, then the nearest to it.
const boxesKept = new WeakMap();
const boxOf = (atlas, id) => {
  let kept = boxesKept.get(atlas);
  if (!kept) {
    kept = new Map();
    boxesKept.set(atlas, kept);
  }
  if (!kept.has(id)) {
    const shapes = atlas.regions?.[atlas.indexOf?.get(id)]?.shapes ?? [];
    let box = null;
    for (const shape of shapes) {
      box = box
        ? [Math.min(box[0], shape.west), Math.min(box[1], shape.south), Math.max(box[2], shape.east), Math.max(box[3], shape.north)]
        : [shape.west, shape.south, shape.east, shape.north];
    }
    kept.set(id, box);
  }
  return kept.get(id);
};
const byFocus = (due) => {
  const atlas = mapOf?.atlas;
  if (!focus || !atlas) return due;
  const [west, south, east, north] = focus;
  const middleX = (west + east) / 2;
  const middleY = (south + north) / 2;
  const across = Math.max(1e-6, east - west);
  const rank = new Map();
  for (const entry of due) {
    const box = boxOf(atlas, entry.id);
    if (!box) {
      rank.set(entry.id, [2, 0]);
      continue;
    }
    // (Across the 180th meridian, the copy of the region nearest the screen.)
    const dx = ((((box[0] + box[2]) / 2 - middleX) % 360) + 540) % 360 - 180;
    const halfX = (box[2] - box[0]) / 2;
    const dy = (box[1] + box[3]) / 2 - middleY;
    const seen = Math.abs(dx) <= across / 2 + halfX && box[1] <= north && box[3] >= south;
    rank.set(entry.id, [seen ? 0 : 1, dx * dx + dy * dy]);
  }
  return [...due].sort((one, other) => {
    const a = rank.get(one.id);
    const b = rank.get(other.id);
    return a[0] - b[0] || a[1] - b[1] || (one.id < other.id ? -1 : one.id > other.id ? 1 : 0);
  });
};

pump = () => {
  if (inFlight || !mapOf?.atlas) return;
  const due = byFocus(wanted.filter((entry) => held.get(entry.id)?.key !== entry.key && !failed.has(entry.key)));
  if (due.length === 0) return;
  // (A piece of work asked for before in a request that failed is asked for by itself, so that one that cannot be
  // done costs no other region its tries.)
  const jobs = attempts.has(due[0].key) ? [due[0]] : due.filter((entry) => !attempts.has(entry.key)).slice(0, CHUNK_MOST);
  request += 1;
  const record = { id: `forces-ground-${request}`, jobs, answered: new Set(), worker: null, timer: 0, started: false };
  inFlight = record;
  workerRest.begin();
  for (const entry of jobs) askedOf.set(entry.key, { day: wantedDay, generation });
  const off = mapOf.atlas.madeFrom ? workerOf() : null;
  if (off) {
    record.worker = off;
    let mapToo = false;
    try {
      // (The map first, where the worker has not had it: what the engine's map was built from.)
      if (mapSent !== mapOf.key) {
        const made = mapOf.atlas.madeFrom;
        off.postMessage({ kind: "map", key: mapOf.key, regions: made.regions, options: made.options });
        mapSent = mapOf.key;
        mapToo = true;
      }
      off.postMessage({ requestId: record.id, map: mapOf.key, jobs });
    } catch (error) {
      fail(record, error instanceof Error ? error.message : String(error));
      return;
    }
    // (Until it says it is at work on the request, the map built first where it was sent with it.)
    armDeadline(record, mapToo ? limits.mapMs : limits.jobMs, () => fail(record, "the worker did not begin on the request"));
    return;
  }
  // (On the page the work is under way from the first.)
  record.started = true;
  const atlas = mapOf.atlas;
  workHere(record, atlas)
    .then(() => finish(record))
    .catch((error) => fail(record, error instanceof Error ? error.message : String(error)));
};

// What is to be drawn: the pieces of work forcesGroundJobs.js groundJobs gives, a region each, the ground as it
// stood on the evening of `day` of the run (`run`, forcesPlay.js runKeyOf), on a map ({ key, atlas }: the engine's
// map, its key the map's own). The same pieces again ask for nothing: the shapes held of them are the ground of the
// day now wanted, and carry it.
export const setForcesGroundJobs = (jobs, day = Infinity, map = null, run = "") => {
  const next = (Array.isArray(jobs) ? jobs : []).filter((entry) => entry?.id && entry.key && entry.job);
  if (map?.atlas && (!mapOf || mapOf.atlas !== map.atlas)) mapOf = { key: String(map.key ?? map.atlas.madeFrom?.key ?? ""), atlas: map.atlas };
  const nextDay = Number.isNaN(Number(day)) ? Infinity : Number(day);
  const nextRun = String(run ?? "");
  if (nextDay === wantedDay && nextRun === wantedRun && next.length === wanted.length && next.every((entry, at) => entry.key === wanted[at].key)) return;
  generation += 1;
  // (A run come in: the shapes held are the ground it began on, whatever day of the run before they were of, and the
  // days its troops take ground on are drawn over them from its first, not from the day of another run's.)
  const newRun = nextRun !== wantedRun;
  wantedRun = nextRun;
  wantedDay = nextDay;
  wanted = next.length > 0 ? next : NONE;
  wantedKeys = new Map(wanted.map((entry) => [entry.id, entry.key]));
  if (newRun) {
    for (const now of held.values()) {
      now.day = wantedDay;
      now.generation = generation;
    }
    for (const asked of askedOf.values()) asked.day = wantedDay;
  }
  // (A region whose ground is the same as the shapes held of it: they are its ground on this day too. A piece of work
  // under way still wanted is wanted as of this day.)
  for (const entry of wanted) {
    const now = held.get(entry.id);
    if (now?.key === entry.key) {
      now.day = wantedDay;
      now.generation = generation;
    }
    const asked = askedOf.get(entry.key);
    if (asked) {
      asked.day = wantedDay;
      asked.generation = generation;
    }
  }
  drawPlain();
  publish();
  pump();
};

// The part of the map on the screen ([west, south, east, north], degrees; null: none known): the regions on it are
// asked for first.
export const setForcesGroundFocus = (box) => {
  focus = Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) ? box.map(Number) : null;
};

export const resetForcesGroundForTest = ({ mapMs = MAP_MS_MOST, jobMs = JOB_MS_MOST } = {}) => {
  if (inFlight) endRequest(inFlight);
  inFlight = null;
  dropWorker(worker);
  worker = null;
  workerFailed = false;
  workerFails = 0;
  limits = { mapMs, jobMs };
  wanted = NONE;
  wantedKeys = new Map();
  generation = 0;
  held.clear();
  failed.clear();
  attempts.clear();
  askedOf.clear();
  told.clear();
  wantedDay = Infinity;
  wantedRun = "";
  mapOf = null;
  mapSent = "";
  focus = null;
  shown = NONE;
  shownKeys = new Map();
  listeners.clear();
};
