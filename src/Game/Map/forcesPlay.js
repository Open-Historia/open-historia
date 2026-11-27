/*! Open Historia — the playing of a skip's run on the map: one clock for the arrows and the counters © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "It didnt show the troops move it just had them teleport" (the owner, 2026-11-26). When a skip lands, the map
// plays its run: the arrows of the way each formation went grow behind it (ForcesArrows.jsx), and each counter
// goes along that way (useMarchReplay.js). Both are played by the one clock kept here, so a counter is always at
// the head of its arrow: one playing at a time, for the run whose ways the world keeps (runtime/forces/tracks.js),
// begun once the map is in view.
//
// "when I did a formation the troops STILL did not march across to their positions and instead just teleported"
// (the owner, 2026-11-26, after the clock above was first played). Seen in a browser, frame by frame, after a real
// skip: the formations of a Formation drawn three hundred km off went the whole way on the run's first day (by rail,
// on their own ground: runtime/forces/constants.js RAIL_KM), and each of the run's thirty days was given the same
// 320 ms, so the whole march was a third of a second of a ten-second playing, and that the third of a second just
// after the skip landed, while the page was still busy writing it down (frames of half a second and more). Two
// frames saw it: a jump. Now:
//
//   - the days are given the playing's time as far as the formations went on them (paceOf): a day the march was
//     made on is most of it, a day nobody moved on passes quickly. A run whose marching goes evenly over its days
//     is played evenly, as before;
//   - the clock goes by the frames drawn, and no frame takes it on more than FRAME_MS_MOST: a page busy for longer
//     holds the playing where it was, and nothing of it is left out unseen;
//   - a run is played when it comes in, as one the map was not showing: a turn undone and played again, which comes
//     out the same and so has the same ways, is played again too. (It was kept as played for the whole session.)
//
//   runKeyOf      what a run's ways are known by, however often the world is read
//   playLength    how long a run of so many days takes to play
//   paceOf        how much of the playing each day of a run is given
//   isFresh       whether a run is to be played: the map has shown this game's forces, it was showing another run,
//                 and Reduce motion is off (the game's switch or the system's)
//   noteShown     the run the map shows as it stands; noteGameOpened, another game opened (its run shown as it stands)
//   beginPlaying  a playing begun for a run; playingOf, the one under way for a run; dayOf, its day now
//
// What is in a save as it is opened is shown as it stands, as the old engine's battlefields were.

import { kmBetween } from "../../runtime/forces/globe.js";
import { reduceMotionEnabled } from "../../runtime/mapSettings.js";

// As a battlefield's run was played (FrontLayers.jsx): how long a day takes, and the least and most a playing lasts.
export const PLAY_MS_PER_DAY = 320;
export const PLAY_MS_LEAST = 1400;
export const PLAY_MS_MOST = 10000;
// A playing waits while the map is covered (the loading cover, the vault door, the notice of an update) or the page
// is hidden, and begins as the map comes into view; past this it lets it go.
export const WAIT_MOST_MS = 600000;
// The most one frame takes the playing on: a frame that comes later than this after the one before (the page busy)
// takes it on this far and no farther.
export const FRAME_MS_MOST = 100;
// Each day of a run is given this share of the run's mean marching besides its own, so that days nobody marched on
// pass too: with all the marching on one day of thirty, the other twenty-nine take a fifth of the playing between them.
export const QUIET_SHARE = 0.25;

export const playLength = (days) => Math.max(PLAY_MS_LEAST, Math.min(PLAY_MS_MOST, (Number(days) || 0) * PLAY_MS_PER_DAY));

// Whether the map is covered now, or the page hidden: a playing waits.
export const mapCovered = () => typeof document === "undefined"
  || document.hidden
  || Boolean(document.querySelector(".oh-loading-screen, [data-oh-vault], .ohr-root, .oh-upd-anim"));

// A run's ways (world.forces.tracks) are known by all they hold: "" for none.
const keys = new WeakMap();
export const runKeyOf = (tracks) => {
  if (!tracks || typeof tracks !== "object" || !tracks.t || Object.keys(tracks.t).length === 0) return "";
  if (keys.has(tracks)) return keys.get(tracks);
  const text = JSON.stringify(tracks);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const key = `${(hash >>> 0).toString(36)}:${text.length}`;
  keys.set(tracks, key);
  return key;
};

// How much of the playing each day of a run from `start` to `end` is given, from its ways (forcesMarchReplay.js
// waysOf: formationId -> [{ day, lng, lat }]): a day as far as the farthest marching formation went on it, in km,
// and QUIET_SHARE of the run's mean besides. { start, end, upTo }, upTo[d] the playing given the days before
// start + d, in km of marching; null where nobody went anywhere (every day alike).
export const paceOf = (ways, start = 0, end = 0) => {
  const days = Math.max(0, Math.round(end - start));
  if (days === 0 || !ways || typeof ways.values !== "function") return null;
  const went = new Float64Array(days);
  for (const points of ways.values()) {
    for (let at = 1; at < points.length; at += 1) {
      const from = points[at - 1];
      const to = points[at];
      const span = to.day - from.day;
      if (!(span > 0)) continue;
      const perDay = kmBetween(from.lng, from.lat, to.lng, to.lat) / span;
      for (let day = Math.max(start, from.day); day < Math.min(end, to.day); day += 1) {
        if (perDay > went[day - start]) went[day - start] = perDay;
      }
    }
  }
  let marched = 0;
  for (const km of went) marched += km;
  if (!(marched > 0)) return null;
  const quiet = (QUIET_SHARE * marched) / days;
  const upTo = new Float64Array(days + 1);
  for (let day = 0; day < days; day += 1) upTo[day + 1] = upTo[day] + went[day] + quiet;
  return { start, end: start + days, upTo };
};

// The day of a run a share of its playing has reached (0 its beginning, 1 its end).
const dayAtShare = (given, share) => {
  const { start, end, pace } = given;
  if (!pace) return start + (end - start) * share;
  const { upTo } = pace;
  const days = upTo.length - 1;
  const wanted = upTo[days] * share;
  // (The last day whose beginning the playing has reached.)
  let low = 0;
  let high = days - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (upTo[middle] <= wanted) low = middle;
    else high = middle - 1;
  }
  const length = upTo[low + 1] - upTo[low];
  const day = pace.start + low + (length > 0 ? Math.min(1, (wanted - upTo[low]) / length) : 1);
  return Math.max(start, Math.min(end, day));
};

// The run the map shows as it stands ("" for none), and whether it has shown any of this game's forces: the first it
// is shown are those of the save as it was opened.
let shown = null;
// The playing under way: { key, start, end, pace, asked, started, last, spent } (started -1 while it waits for the
// map to be in view; spent, the ms of playing gone by).
let playing = null;
const listeners = new Set();
const tell = () => {
  for (const listener of listeners) listener(playing);
};
// Another game opened: what it is opened with is shown as it stands.
export const noteGameOpened = () => {
  shown = null;
};
if (typeof window !== "undefined" && typeof window.addEventListener === "function") window.addEventListener("oh:active-game-changed", noteGameOpened);

export const isFresh = (key) => Boolean(key) && shown !== null && key !== shown && !reduceMotionEnabled();
// The map shows a run as it stands ("" none): it is played no more, and the next to come in is.
export const noteShown = (key) => {
  shown = key || "";
};

//   pace   paceOf's, for the run (none: its days at one pace)
export const beginPlaying = (key, start, end, { pace = null, now = performance.now() } = {}) => {
  shown = key;
  playing = { key, start, end, pace, asked: now, started: -1, last: now, spent: 0 };
  tell();
  return playing;
};
export const playingOf = (key) => (playing && playing.key === key ? playing : null);
export const endPlaying = (given) => {
  if (playing !== given) return;
  playing = null;
  tell();
};
// Told each time a playing begins or ends: (playing or null) => void. Returns the way to stop being told.
export const onPlaying = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// The day a playing has reached at a moment: { day, done }. While it waits for the map to be in view it is at its
// first day, and it begins the first time it is asked of with the map uncovered. It goes on by the moments it is
// asked at (the arrows and the counters ask at each frame's, and both are then told the same day), no more than
// FRAME_MS_MOST from one to the next.
export const dayOf = (given, now = performance.now(), covered = mapCovered) => {
  if (!given) return { day: 0, done: true };
  if (given.started < 0) {
    if (covered() && now - given.asked < WAIT_MOST_MS) return { day: given.start, done: false };
    given.started = now;
    given.last = now;
  }
  if (now > given.last) {
    given.spent += Math.min(FRAME_MS_MOST, now - given.last);
    given.last = now;
  }
  const share = Math.min(1, given.spent / playLength(given.end - given.start));
  return { day: dayAtShare(given, share), done: share >= 1 };
};
