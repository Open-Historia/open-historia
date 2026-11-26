/*! Open Historia — the playing of a skip's run on the map: one clock for the arrows and the counters © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "It didnt show the troops move it just had them teleport" (the owner, 2026-11-26). When a skip lands, the map
// plays its run: the arrows of the way each formation went grow behind it (ForcesArrows.jsx), and each counter
// goes along that way (useMarchReplay.js). Both are played by the one clock kept here, so a counter is always at
// the head of its arrow: one playing at a time, for the run whose ways the world keeps (runtime/forces/tracks.js),
// begun once the map is in view, its days going by at one pace.
//
//   runKeyOf      what a run's ways are known by, however often the world is read
//   playLength    how long a run of so many days takes to play
//   isFresh       whether a run is still to be played: one that came while the map was open, not yet played, and
//                 Reduce motion off (the game's switch or the system's)
//   beginPlaying  a playing begun for a run; playingOf, the one under way for a run; dayOf, its day now
//
// What is in a save as it is opened is shown as it stands, as the old engine's battlefields were.

import { reduceMotionEnabled } from "../../runtime/mapSettings.js";

// As a battlefield's run was played (FrontLayers.jsx): how long a day takes, and the least and most a playing lasts.
export const PLAY_MS_PER_DAY = 320;
export const PLAY_MS_LEAST = 1400;
export const PLAY_MS_MOST = 10000;
// A playing waits while the map is covered (the loading cover, the vault door, the notice of an update) or the page
// is hidden, and begins as the map comes into view; past this it lets it go.
export const WAIT_MOST_MS = 600000;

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

// The runs played already this session, each once; and whether the map has been shown any forces yet (the first it
// is shown are those of the save as it was opened, and stand as they are).
const PLAYED = new Set();
let opened = false;
// The playing under way: { key, start, end, asked, started } (started -1 while it waits for the map to be in view).
let playing = null;
const listeners = new Set();
const tell = () => {
  for (const listener of listeners) listener(playing);
};

// The map has been shown forces (ForcesArrows.jsx, as it draws a world's).
export const noteForcesShown = () => {
  opened = true;
};
export const isFresh = (key) => Boolean(key) && opened && !PLAYED.has(key) && !reduceMotionEnabled();
// A run is shown as it stands from now on: it is played no more.
export const notePlayed = (key) => {
  if (key) PLAYED.add(key);
};

export const beginPlaying = (key, start, end, now = performance.now()) => {
  PLAYED.add(key);
  playing = { key, start, end, asked: now, started: -1 };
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

// The day a playing has reached now: { day, done }. While it waits for the map to be in view it is at its first
// day, and it begins the first time it is asked of with the map uncovered (by whichever of the arrows and the
// counters asks first: both then go by the same moment).
export const dayOf = (given, now = performance.now(), covered = mapCovered) => {
  if (!given) return { day: 0, done: true };
  if (given.started < 0) {
    if (covered() && now - given.asked < WAIT_MOST_MS) return { day: given.start, done: false };
    given.started = now;
  }
  const part = Math.min(1, (now - given.started) / playLength(given.end - given.start));
  return { day: given.start + (given.end - given.start) * part, done: part >= 1 };
};
