/*! Open Historia — forces: the way each formation went in the last run © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so the arrows from the old war engine that show the path that
// troops have taken are put into the new war engine" (the owner, 2026-11-26).
// The engine works a whole skip out before any of it is shown; for the map to
// draw the way a formation went (Game/Map/forcesArrows.js), the run keeps
// where each one was at the end of every day, and the world keeps that of the
// last run only, made small:
//
//   tracks = { n, t, d }
//     n   how many days the run was (day 0 the morning it began, n the evening it ended)
//     d   the date of day 0, as the game writes it (left out where the run was given none): what the map knows
//         the run by as the player goes through the turn's events (Game/Map/forcesReveal.js)
//     t   { formationId: [first, lng, lat, step, dLng, dLat, step, dLng, dLat, ...] }:
//         a few points of the way it went, whole numbers. `first` is the day of
//         the first point, twice over, plus 1 where it was falling back as it
//         got there; each `step` the days since the point before, twice over,
//         plus 1 the same way. lng and lat are in thousandths of a degree, the
//         first point's as they are and each after it as the change from the one
//         before. A way across the date line goes on past 180 (or before -180),
//         so it is one line
//
// Only formations that went somewhere have one, only those still under arms
// as the run ended, and only the points the way needs: the first and the last,
// each day it began or stopped falling back, and as many more as it takes for
// the points kept to put it near where it was on every day (thinTrack, as the
// old engine's replay kept a troop's path: runtime/fronts/replay.js). A world
// may field thousands of formations; what is kept of them is held to
// TRACKS_CHARS_MOST, the ways that went least far given up first.
//
// Pure, and runs in bare node. (Only + - * / and the square root: the same on every machine.)

import { planeY, unwrapLng } from "./globe.js";

// Thousandths of a degree: about a hundred metres, finer than any arrow is drawn.
const PER_DEGREE = 1000;
// How far, in degrees of the map's own height (Web Mercator, as it is drawn), a
// point left out may put a formation to the SIDE of where it was that day.
// Being ahead of or behind that place counts for less (ALONG): its pace
// changes with the fighting, and what is seen is the way it went, and roughly
// when.
export const TRACK_SLACK = 0.02;
const ALONG = 0.3;
// The most points a way keeps, as the old engine's replay (MAX_TRACK_POINTS).
export const TRACK_POINTS_MOST = 32;
// A formation that never got further than this from where it began (degrees,
// as above: two kilometres or so) went nowhere: it has no way.
export const TRACK_LEAST = 0.02;
// The most a world keeps of the ways, in characters as written: four times what
// one battlefield of the old engine kept at most (fronts/replay.js MAX_REPLAY_CHARS),
// with armies four times the size they were when that was set (muster.js
// FORMATIONS_PER_POINT): the whole built-in world at war keeps every way that went
// any distance in a ten-day skip.
export const TRACKS_CHARS_MOST = 640000;
const DAYS_MOST = 3660;

const list = (value) => (Array.isArray(value) ? value : []);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const abs = (value) => (value < 0 ? -value : value);

export const emptyTracks = () => ({ n: 0, t: {} });
// The date of the run's first day, where there is one to keep.
const DATE_CHARS_MOST = 40;
const withDate = (tracks, date) => {
  const text = typeof date === "string" ? date.trim() : "";
  return text && text.length <= DATE_CHARS_MOST ? { ...tracks, d: text } : tracks;
};

// ---- keeping them as the run goes -------------------------------------------------------

// Keeps a run's ways a day at a time. `day(run)` is told each day once
// everybody has marched (run.js step): it takes where each formation is now,
// as the day's evening, and where it began the day for one it has not seen
// before (one raised today began where it was raised). (`ways`: those a checkpoint of a run kept, to go on from.)
export const createTrackRecorder = (ways = new Map()) => {
  return {
    ways,
    day: (run) => {
      const today = run.day;
      // (The fleets' ways are kept with the formations': naval.js.)
      for (const troop of run.fleets ? [...run.troops, ...run.fleets] : run.troops) {
        if (troop.gone || !Number.isFinite(troop.lng) || !Number.isFinite(troop.lat)) continue;
        let way = ways.get(troop.id);
        if (!way) {
          way = { days: [today], lngs: [troop.fromLng], lats: [troop.fromLat], back: [0] };
          ways.set(troop.id, way);
        }
        const last = way.lngs.length - 1;
        way.days.push(today + 1);
        // (Each longitude the copy of it nearest the one before: a way over the date line is not a jump round the world.)
        way.lngs.push(unwrapLng(troop.lng, way.lngs[last]));
        way.lats.push(troop.lat);
        // (Falling back today: it marched as one broken. run.js keeps it as `out` until it rallies.)
        way.back.push(troop.out ? 1 : 0);
      }
    },
  };
};

// ---- made small -------------------------------------------------------------------------

// Which points of a way to keep (as the old engine's replay.js thinTrack): the
// first and the last, each on either side of a change between marching and
// falling back, and as many more as it takes for the points kept to put the
// formation within `slack` of where it was on every day.
const thinWay = (points, slack) => {
  const count = points.length;
  if (count <= 2) return points.slice();
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  for (let index = 0; index < count - 1; index += 1) if (points[index].back !== points[index + 1].back) keep[index] = 1;
  const spans = [];
  let from = 0;
  for (let index = 1; index < count; index += 1) {
    if (!keep[index]) continue;
    spans.push(from, index);
    from = index;
  }
  while (spans.length > 0) {
    const b = spans.pop();
    const a = spans.pop();
    if (b - a < 2) continue;
    const first = points[a];
    const last = points[b];
    const span = last.day - first.day;
    const reach = Math.sqrt((last.x - first.x) * (last.x - first.x) + (last.y - first.y) * (last.y - first.y));
    const wayX = reach > 0 ? (last.x - first.x) / reach : 0;
    const wayY = reach > 0 ? (last.y - first.y) / reach : 0;
    let worst = 0;
    let at = -1;
    for (let index = a + 1; index < b; index += 1) {
      const point = points[index];
      const part = span > 0 ? (point.day - first.day) / span : 0;
      const dx = point.x - (first.x + (last.x - first.x) * part);
      const dy = point.y - (first.y + (last.y - first.y) * part);
      const ahead = (dx * wayX + dy * wayY) * ALONG;
      const aside = reach > 0 ? dx * -wayY + dy * wayX : Math.sqrt(dx * dx + dy * dy);
      const off = Math.sqrt(ahead * ahead + aside * aside);
      if (off > worst) {
        worst = off;
        at = index;
      }
    }
    if (worst > slack) {
      keep[at] = 1;
      spans.push(a, at, at, b);
    }
  }
  const kept = [];
  for (let index = 0; index < count; index += 1) if (keep[index]) kept.push(points[index]);
  return kept;
};

// One way's points as whole numbers, thinned at `slack` (and more, until it has no more than TRACK_POINTS_MOST).
const packWay = (points, slack) => {
  let loose = slack;
  let kept = thinWay(points, loose);
  for (let pass = 0; pass < 8 && kept.length > TRACK_POINTS_MOST; pass += 1) {
    loose *= 1.6;
    kept = thinWay(points, loose);
  }
  if (kept.length > TRACK_POINTS_MOST) kept = [...kept.slice(0, TRACK_POINTS_MOST - 1), kept[kept.length - 1]];
  // It stays where its way ends: an end that says nothing new is not kept.
  while (kept.length >= 2) {
    const end = kept[kept.length - 1];
    const before = kept[kept.length - 2];
    if (abs(end.x - before.x) > 1e-4 || abs(end.y - before.y) > 1e-4 || end.back !== before.back) break;
    kept.pop();
  }
  const packed = [];
  let day = 0;
  let lng = 0;
  let lat = 0;
  for (const point of kept) {
    const atLng = Math.round(point.lng * PER_DEGREE);
    const atLat = Math.round(point.lat * PER_DEGREE);
    if (packed.length === 0) packed.push(point.day * 2 + point.back, atLng, atLat);
    else packed.push((point.day - day) * 2 + point.back, atLng - lng, atLat - lat);
    day = point.day;
    lng = atLng;
    lat = atLat;
  }
  return packed;
};

// The characters a way is written in, near enough: its numbers and the commas between them, and its id's.
const sizeOf = (id, packed) => {
  let size = id.length + 4;
  for (const number of packed) size += String(number).length + 1;
  return size;
};

// The ways of a run as the world keeps them: those of the formations still
// under arms (`ids`, a Set, or every way where left out) that went somewhere.
// `days` is how many days the run was, `from` the date of its first. Held to `most` characters: ways
// thinned further first, then the ways that went least far left out.
export const writeTracks = (recorder, { days = 0, from = "", ids = null, most = TRACKS_CHARS_MOST } = {}) => {
  const n = Math.max(0, Math.min(DAYS_MOST, Math.round(Number(days) || 0)));
  if (!recorder || n === 0) return emptyTracks();
  const moved = [];
  for (const [id, way] of recorder.ways) {
    if (ids && !ids.has(id)) continue;
    const points = way.days.map((day, index) => ({ day, lng: way.lngs[index], lat: way.lats[index], x: way.lngs[index], y: planeY(way.lats[index]), back: way.back[index] }));
    // How far it got from where it began, at the furthest.
    let far = 0;
    for (const point of points) {
      const off = Math.sqrt((point.x - points[0].x) * (point.x - points[0].x) + (point.y - points[0].y) * (point.y - points[0].y));
      if (off > far) far = off;
    }
    if (far < TRACK_LEAST) continue;
    moved.push({ id, points, far });
  }
  // The furthest gone first: those are kept when there is no room for every way.
  moved.sort((one, other) => other.far - one.far || (one.id < other.id ? -1 : one.id > other.id ? 1 : 0));
  let slack = TRACK_SLACK;
  let packed = [];
  let total = 0;
  for (let pass = 0; pass < 4; pass += 1) {
    packed = moved.map((way) => [way.id, packWay(way.points, slack)]);
    total = packed.reduce((sum, [id, way]) => sum + sizeOf(id, way), 0);
    if (total <= most) break;
    slack *= 2;
  }
  const t = {};
  let size = 0;
  for (const [id, way] of packed) {
    const cost = sizeOf(id, way);
    if (size + cost > most) break;
    if (way.length < 6) continue;
    t[id] = way;
    size += cost;
  }
  return withDate({ n, t }, from);
};

// ---- read back --------------------------------------------------------------------------

// A way as it was kept: [{ day, lng, lat, back }], back true where it was falling back as it got there. [] for one
// that cannot be read.
export const decodeTrack = (packed) => {
  const numbers = list(packed);
  const points = [];
  if (numbers.length < 6 || numbers.length % 3 !== 0) return points;
  let day = 0;
  let lng = 0;
  let lat = 0;
  for (let at = 0; at < numbers.length; at += 3) {
    const step = numbers[at];
    const dLng = numbers[at + 1];
    const dLat = numbers[at + 2];
    if (![step, dLng, dLat].every(Number.isInteger) || step < 0) return [];
    day = at === 0 ? Math.floor(step / 2) : day + Math.floor(step / 2);
    lng = at === 0 ? dLng : lng + dLng;
    lat = at === 0 ? dLat : lat + dLat;
    if (at > 0 && step < 2) return [];
    points.push({ day, lng: lng / PER_DEGREE, lat: lat / PER_DEGREE, back: step % 2 === 1 });
  }
  return points;
};

// The ways as a world keeps them, read through their bounds: only the ways of formations it fields (`ids`, a Set,
// where given), each of them readable, and no more than TRACKS_CHARS_MOST in all.
export const tracksOf = (value, ids = null) => {
  if (!isRecord(value) || !isRecord(value.t)) return emptyTracks();
  const n = Math.max(0, Math.min(DAYS_MOST, Math.round(Number(value.n) || 0)));
  if (n === 0) return emptyTracks();
  const t = {};
  let size = 0;
  for (const [id, way] of Object.entries(value.t)) {
    if (ids && !ids.has(id)) continue;
    const points = decodeTrack(way);
    if (points.length < 2 || points[points.length - 1].day > n || !points.every((point) => point.lat >= -90 && point.lat <= 90)) continue;
    const cost = sizeOf(id, way);
    if (size + cost > TRACKS_CHARS_MOST) break;
    t[id] = way.slice();
    size += cost;
  }
  return withDate({ n, t }, value.d);
};
