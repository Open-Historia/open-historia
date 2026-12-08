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
//   steer         the clock sent to a day of the run: the reveal's, as the player goes through the turn's events
//   arrive        a playing that has got where it was going: ended at the run's end, else standing at its day
//
// What is in a save as it is opened is shown as it stands, as the old engine's battlefields were.
//
// "why arent things advancing smoothly as I go through events" (the owner, 2026-11-27): the run was played once,
// as it landed, whatever the player was reading. The clock now goes where the reveal is (forcesReveal.js): to the
// day of each event as the player comes to it, from the day it was at, in a short move (stepLength: as long as
// the troops have far to go between the two, from STEP_MS_LEAST to STEP_MS_MOST, easing in and out), and stands
// there until the next. Going back to an earlier event goes back the same way; going on to an event dated earlier
// than the day shown holds the war where it is (forcesReveal.js revealTarget). Where the player is not going
// through the events (the panel shut, the reveal skipped, or read whole before the run came in) the rest of the
// run is played out to its end at the pace above. With Reduce motion on, the clock jumps: nothing is moved.

import { kmBetween } from "../../runtime/forces/globe.js";
import { motionReduced, subscribeMotion } from "../../runtime/motion.js";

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
// A move from one event's day to another's: this long for each km of marching between them (paceOf's measure, the
// quiet days' share with it), or each day where nobody marched, and no shorter or longer than these.
export const STEP_MS_PER_KM = 7;
export const STEP_MS_PER_DAY = 150;
export const STEP_MS_LEAST = 350;
export const STEP_MS_MOST = 2000;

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

// How far into a run a day of it is, in the measure its playing goes by: the km of marching (paceOf's, the quiet
// share with it) up to that day, a fraction of one too; where there is no pace, the days themselves.
export const measureAt = (pace, day) => {
  if (!pace) return day;
  const { start, upTo } = pace;
  const days = upTo.length - 1;
  const at = Math.max(0, Math.min(days, day - start));
  const whole = Math.min(days - 1, Math.floor(at));
  return upTo[whole] + (upTo[whole + 1] - upTo[whole]) * (at - whole);
};
// The day of a run so far into it, in that measure (measureAt turned round).
export const dayAtMeasure = (pace, measure) => {
  if (!pace) return measure;
  const { upTo } = pace;
  const days = upTo.length - 1;
  // (The last day whose beginning the measure has reached.)
  let low = 0;
  let high = days - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (upTo[middle] <= measure) low = middle;
    else high = middle - 1;
  }
  const length = upTo[low + 1] - upTo[low];
  return pace.start + low + (length > 0 ? Math.max(0, Math.min(1, (measure - upTo[low]) / length)) : 1);
};

// How long a move between two days of a run takes as the player goes through its events: as far as the troops
// march between them, held between STEP_MS_LEAST and STEP_MS_MOST.
export const stepLength = (pace, from, to) => {
  const apart = Math.abs(measureAt(pace, to) - measureAt(pace, from));
  return Math.max(STEP_MS_LEAST, Math.min(STEP_MS_MOST, apart * (pace ? STEP_MS_PER_KM : STEP_MS_PER_DAY)));
};
// How long the rest of a run takes to play out, from one of its days to another: its share of the whole run's
// playing (playLength) by the marching in it.
export const playOutLength = (pace, start, end, from, to) => {
  const whole = measureAt(pace, end) - measureAt(pace, start);
  const part = Math.abs(measureAt(pace, to) - measureAt(pace, from));
  return whole > 0 ? Math.max(STEP_MS_LEAST, (playLength(end - start) * part) / whole) : playLength(Math.abs(to - from));
};
// Eased in and out: a move starts and stops gently.
const eased = (share) => share * share * (3 - 2 * share);

// The run the map shows as it stands ("" for none), and whether it has shown any of this game's forces: the first it
// is shown are those of the save as it was opened.
let shown = null;
// The playing under way: { key, start, end, pace, from, to, length, ease, asked, started, last, spent, resting }
// (from and to the days it goes between, length its ms; started -1 while it waits for the map to be in view;
// spent, the ms of playing gone by; resting once it has got to a day short of the run's end and stands there).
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

// A turn undone: the world comes back with the run of the turn before it, which was played when that turn landed. It
// is shown as it stands, not played again; the next run to come in after it is. (AI/gameplay.js announces a rollback.)
// (The world restored may be read before the rollback is announced or after it: a playing it began already is ended
// and its run is the one shown; else the first run read in the moments after it is shown as it stands.)
const ROLLED_BACK = "\u0000rolled back";
const ROLLED_BACK_MS = 5000;
let rolledAt = -Infinity;
export const noteRolledBack = (now = Date.now()) => {
  if (playing) {
    const key = playing.key;
    endPlaying(playing);
    shown = key;
    return;
  }
  shown = ROLLED_BACK;
  rolledAt = now;
};
if (typeof window !== "undefined" && typeof window.addEventListener === "function") window.addEventListener("oh:rolled-back", () => noteRolledBack());

export const isFresh = (key, now = Date.now()) => Boolean(key) && shown !== null && !(shown === ROLLED_BACK && now - rolledAt < ROLLED_BACK_MS) && key !== shown && !motionReduced("troops");
// The map shows a run as it stands ("" none): it is played no more, and the next to come in is.
export const noteShown = (key) => {
  shown = key || "";
};

//   pace     paceOf's, for the run (none: its days at one pace)
//   from/to  the days it goes between (the run's first and last where not given)
//   length   how long it takes, in ms (playLength of the days between where not given)
//   ease     whether it eases in and out (a step of the reveal) or goes at the run's pace throughout
export const beginPlaying = (key, start, end, { pace = null, now = performance.now(), from = start, to = end, length = playLength(Math.abs(to - from)), ease = false } = {}) => {
  shown = key;
  playing = { key, start, end, pace, from, to, length, ease, asked: now, started: -1, last: now, spent: 0, resting: false };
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

// A playing has got where it was going: at the run's end it is over (the map shows the run as it stands), short of it
// the clock stands at its day until it is sent on.
export const arrive = (given) => {
  if (!given || playing !== given) return;
  if (given.to >= given.end) endPlaying(given);
  else given.resting = true;
};

// The clock sent to a day of a run (`target`, held within its first and last). From the day it is at now; where
// there is no playing of this run, from the run's first day if it has just come in (isFresh), else from its end,
// which is where the map shows it. Going one step of the reveal (`stepping`), it takes stepLength and eases; else
// (and for a run that has just come in sent straight to its end) the rest of the run is played out. With Reduce
// motion on (`reduce`), it jumps. Sending it where it is going already changes nothing. Returns the playing, or
// null where the run is shown as it stands.
export const steer = (key, { start = 0, end = 0, pace = null, target = end, stepping = false, now = performance.now(), reduce = motionReduced("troops") } = {}) => {
  if (!key) {
    noteShown("");
    return null;
  }
  const to = Math.max(start, Math.min(end, Number.isFinite(target) ? target : end));
  const current = playingOf(key);
  if (current && current.to === to) return current;
  const atEnd = to >= end;
  const fresh = !current && isFresh(key);
  const from = reduce ? to : current ? dayOf(current, now).day : fresh ? start : end;
  if (Math.abs(to - from) < 1e-9) {
    if (atEnd) {
      if (current) endPlaying(current);
      noteShown(key);
      return null;
    }
    const standing = beginPlaying(key, start, end, { pace, now, from: to, to, length: 0 });
    standing.started = now;
    standing.resting = true;
    return standing;
  }
  const playOut = !stepping || (fresh && atEnd);
  const length = playOut ? playOutLength(pace, start, end, from, to) : stepLength(pace, from, to);
  return beginPlaying(key, start, end, { pace, now, from, to, length, ease: !playOut });
};

// The day a playing has reached at a moment: { day, done }. While it waits for the map to be in view it is at its
// first day, and it begins the first time it is asked of with the map uncovered. It goes on by the moments it is
// asked at (the arrows and the counters ask at each frame's, and both are then told the same day), no more than
// FRAME_MS_MOST from one to the next.
export const dayOf = (given, now = performance.now(), covered = mapCovered) => {
  if (!given) return { day: 0, done: true };
  if (given.started < 0) {
    if (covered() && now - given.asked < WAIT_MOST_MS) return { day: given.from, done: false };
    given.started = now;
    given.last = now;
  }
  if (now > given.last) {
    given.spent += Math.min(FRAME_MS_MOST, now - given.last);
    given.last = now;
  }
  const share = given.length > 0 ? Math.min(1, given.spent / given.length) : 1;
  if (share >= 1) return { day: given.to, done: true };
  const from = measureAt(given.pace, given.from);
  const to = measureAt(given.pace, given.to);
  const day = dayAtMeasure(given.pace, from + (to - from) * (given.ease ? eased(share) : share));
  return { day: Math.max(Math.min(given.from, given.to), Math.min(Math.max(given.from, given.to), day)), done: false };
};

// "have it do the thing where the troops draw the path they take as they smoothly march" (the owner, 2026-11-27).
// The arrows and the counters each drew on a clock of their own, at most 24 times a second (the arrows half that on a
// phone, and less again where they took long to work out), each from its own last frame: in most frames one of them
// was drawn for a moment the other was not, and an arrow's head stood behind its counter or ahead of it. As the old
// engine drew both from the one place each troop was at (FrontLayers.jsx), they are now drawn in the same frames,
// for the same moment: the first of them to ask in a frame decides whether it is drawn (frameOf), the other is told
// the same, and both say what drawing took them (noteFrameCost). Every frame is drawn, unless drawing them takes long:
// then no more often than twice what the last one took, and the two still together.
//
//   frameOf        the day a playing has reached in a frame, and whether the frame is drawn: the same for all who ask
//                  at that moment (a frame's requestAnimationFrame time)
//   noteFrameCost  what drawing a frame of it took one of them, in ms
//
// A frame that takes longer than this to draw slows the drawing of the next ones; on a phone, no more frames are drawn
// than so many a second (a short playing, but it warms one up all the same).
export const FRAME_SLOW_MS = 12;
export const FRAMES_PER_SECOND_TOUCH = 30;
export const frameOf = (given, now = performance.now(), { least = 0 } = {}) => {
  if (!given) return { day: 0, done: true, draw: true };
  if (given.frame && given.frame.at === now) return given.frame;
  const { day, done } = dayOf(given, now);
  const cost = given.cost ?? 0;
  const gap = Math.max(least, cost > FRAME_SLOW_MS ? cost * 2 : 0);
  const draw = done || !(given.drawnAt >= 0) || now - given.drawnAt >= gap;
  if (draw) {
    given.drawnAt = now;
    given.cost = 0;
  }
  given.frame = { at: now, day, done, draw };
  if (draw) noteWholeDay(given, day);
  return given.frame;
};
export const noteFrameCost = (given, ms) => {
  if (given && ms > 0) given.cost = (given.cost ?? 0) + ms;
};

// "also troops still not taking land", "but then suddenly it updates to show the land they took", "like with the old
// war engine it should show the land being taken as the troops advance and take it" (the owner, 2026-11-28). The
// ground taken was drawn as it stood on the day the clock was going to, worked out off the page while the troops
// marched, and so came in all at once, mostly after they had got there. The old engine's ground was played on the
// clock its troops were (FrontLayers.jsx, frontPaint.js seek: every cell taken at the moment a troop came over it).
// Now the ground's whole shapes are drawn as they stood at the last evening the frames have passed (the whole day
// reached, told as the frames reach it), and the day under way is drawn over them as far as each formation has got
// (forcesTaking.js, useGroundTaking.js). With "Troops marching" reduced (the land taken is the troops' own motion:
// runtime/motion.js), the ground goes straight to the day the clock is going to, as the counters do.
//
//   groundDayOf    the day the ground's whole shapes are drawn at for a run (forcesGroundJobs.js groundAt): the whole
//                  day the frames have reached, or where the clock is going with the troops' motion reduced; the
//                  run's end where it is shown as it stands
//   onGroundDay    told each time that changes
const groundListeners = new Set();
const tellGround = () => {
  for (const listener of [...groundListeners]) listener();
};
const wholeDayOf = (day) => Math.floor(day + 1e-9);
export const groundDayOf = (key, reduce = motionReduced("troops")) => {
  if (!playing || playing.key !== key) return Infinity;
  if (reduce) return playing.to;
  return playing.whole ?? wholeDayOf(playing.from);
};
export const onGroundDay = (listener) => {
  groundListeners.add(listener);
  const unlisten = onPlaying(listener);
  return () => {
    groundListeners.delete(listener);
    unlisten();
  };
};

// "Troops marching" switched while a run plays (Settings → Accessibility: runtime/motion.js). Switched to reduced, the
// playing under way goes straight to where it was going, as steer would have sent it had it been reduced when the
// clock was sent, and the ground is told (groundDayOf reads the switch as it now stands): the counters, the arrows
// and the ground had read the switch once, as the clock was sent, and went on playing, or the ground jumped to the
// end while the counters still marched. Switched back on, what is under way goes on as it is.
export const motionSwitched = (now = performance.now(), reduce = motionReduced("troops")) => {
  const given = playing;
  if (!given) return;
  if (reduce && !given.resting && given.length > 0) {
    if (given.started < 0) {
      given.started = now;
      given.last = now;
    }
    given.spent = given.length;
    given.last = now;
    given.frame = null;
  }
  tellGround();
  tell();
};
if (typeof window !== "undefined" && typeof window.addEventListener === "function") subscribeMotion(() => motionSwitched());
// (A frame has reached a day: the ground is told when it has passed another evening.)
const noteWholeDay = (given, day) => {
  const whole = wholeDayOf(day);
  if (given.whole === whole) return;
  given.whole = whole;
  if (playing === given) tellGround();
};
