/*! Open Historia — the war on the map as it stood at the event the player is reading © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "why arent things advancing smoothly as I go through events" (the owner, 2026-11-27). A skip's land war was
// played once, on its own clock, as the skip landed: a few seconds, whatever the player was reading. Now the war
// on the map goes with the reveal (GameUI/time.jsx): at each event it stands as it stood on that event's day, and
// the next event takes it on from there to the next one's day (forcesPlay.js steer), the counters, the arrows and
// the ground taken alike. Before the first event it stands as the skip found it, after the last as it left it, and
// where the player is not going through the events at all (the Events panel shut, the reveal skipped, a turn read
// whole) it is played to the end as it was before.
//
//   setForcesReveal / getForcesReveal / onForcesReveal
//                 the reveal as the Events panel stands: { fromDate, toDate, events, shown } (shown the index of the
//                 event being read, -1 before the first), or null where the player is not going through one
//   sameRunStart  whether a run's ways (world.forces.tracks) are of the turn a reveal is of
//   revealTarget  the day of a run the map is to stand at for a reveal: { day, stepping }; never earlier for an event
//                 further on (the latest day of the events read so far)
//   dayOfRow      the day a row of the ground taken was laid on, by the engine's clock
//   claimsAsOf    the ground taken (world.forces.claims) as it stood on a day of the run, with what the run let go
//                 of it while it ran (world.forces.gone) for the days before that went
//   basesAsOf     of the regions drawn on a day from what the run let go, the holder in the records it was laid over
//   pocketsDue    of the pockets that fell for being surrounded (world.forces.filled), those fallen by a day of it
//
// Pure but for the little store, and runs in bare node.

import { diffGameDays } from "../../runtime/gameDates.js";
import { forcesSpan } from "../../runtime/forces/span.js";

const list = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === "string" ? value.trim() : "");

// ---- the reveal, as the Events panel stands ------------------------------------------------

let reveal = null;
const listeners = new Set();
// Told again only when it has changed: the panel re-renders far more often than the player moves through it.
const sameReveal = (one, other) => one === other || (Boolean(one) && Boolean(other)
  && one.fromDate === other.fromDate && one.toDate === other.toDate && one.shown === other.shown && one.events === other.events);
export const setForcesReveal = (next) => {
  const value = next && Array.isArray(next.events) && next.events.length > 0
    ? { fromDate: text(next.fromDate), toDate: text(next.toDate), events: next.events, shown: Math.max(-1, Math.min(next.events.length - 1, Math.round(Number(next.shown)))) }
    : null;
  if (value && !Number.isFinite(value.shown)) return setForcesReveal(null);
  if (sameReveal(value, reveal)) return reveal;
  reveal = value;
  for (const listener of [...listeners]) listener(reveal);
  return reveal;
};
export const getForcesReveal = () => reveal;
export const onForcesReveal = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// ---- the day a reveal stands at ------------------------------------------------------------

// Whether a run (its ways, tracks.js: `d` the date of its first day) is the one of the turn whose reveal begins on
// `fromDate`. A run that kept no date (written before it did) is taken to be: it is the world's last.
export const sameRunStart = (tracks, fromDate) => {
  const kept = text(tracks?.d);
  const asked = text(fromDate);
  if (!kept || !asked) return true;
  const apart = diffGameDays(kept, asked);
  return apart === null ? kept === asked : apart === 0;
};

// The day of a run (0 the morning it began, tracks.n the evening it ended) the map stands at for a reveal, and
// whether the player is going through it a step at a time (each step then a short move: forcesPlay.js steer).
// At an event: the evening of the day the engine had it happen (span.js, the same reckoning the run was laid out
// by), so what the event tells of is seen done. Before the first: the run's first morning. At the last, after it,
// and where there is no reveal of this run: its end.
//
// "out of nowhere all the troops returned to an earlier position for one event and on the next event went back to
// where they were meant to be" (the owner, 2026-11-28). The events of a turn are not told in the order of their
// dates: the engine's own reports of the war, and the story's, may be dated a day or a week before the one read
// just before them, and the map went back to that day and on again at the next. The war on the map now stands at
// the latest day of any event read so far: going on to an event dated earlier holds it where it is, and only going
// back to an earlier event (or opening the panel on one) takes it back, to the latest day of those up to it.
export const revealTarget = (tracks, given = reveal) => {
  const days = Math.max(0, Math.round(Number(tracks?.n) || 0));
  if (!given || !sameRunStart(tracks, given.fromDate)) return { day: days, stepping: false };
  const events = list(given.events);
  if (given.shown >= events.length - 1) return { day: days, stepping: true };
  if (given.shown < 0) return { day: 0, stepping: true };
  const span = forcesSpan({ fromDate: given.fromDate, toDate: given.toDate, requestedDays: days, events });
  let day = 0;
  for (let at = 0; at <= given.shown; at += 1) day = Math.max(day, span.dayOf(events[at]) + 1);
  return { day: Math.max(0, Math.min(days, day)), stepping: true };
};

// ---- the ground as it stood ----------------------------------------------------------------

// The day a row of the ground taken was laid on, by the engine's clock (state.js claims): a band's is its seventh
// number, a fill's, a settled part's and a day's taking's its third.
export const dayOfRow = (row) => Number(row?.[1] === "fill" || row?.[1] === "part" || row?.[1] === "day" ? row?.[2] : row?.[6]);

// Of what a run let go of a region's ground (state.js gone: [[to, base, [[since, row], ...]], ...], in the order it
// went), what stood there as the evening before the engine's day `limit` ended: the first let go on that day or after,
// with its rows that stood as they were by then; null where the region's ground then was as its claims are now (all
// it let go had gone by then).
const eraAt = (eras, limit) => {
  for (const era of list(eras)) if (Number(era?.[0]) >= limit) return era;
  return null;
};

// The ground taken as it stood `day` days into the run whose ways are `tracks`: each region's rows laid before then
// (the engine's clock, `clock`, was tracks.n days on from the run's first morning when it ended). Where the run let
// a region's ground go while it ran (handed over whole, settled, handed from one holder to another: `gone`), the
// days before it went are drawn from what it let go, just as it stood. The same claims where nothing of them is left
// out, so the map works nothing out again; a region with none left is not there.
export const claimsAsOf = (claims, { clock = 0, tracks = null, day = Infinity, gone = null } = {}) => {
  const days = Math.max(0, Math.round(Number(tracks?.n) || 0));
  if (!claims || typeof claims !== "object" || !(day < days)) return claims;
  const limit = Number(clock) - days + Math.max(0, day);
  let changed = false;
  const out = {};
  const eras = gone && typeof gone === "object" ? gone : {};
  for (const [region, rows] of Object.entries(claims)) {
    if (eraAt(eras[region], limit)) continue;
    const kept = list(rows).filter((row) => !(dayOfRow(row) >= limit));
    if (kept.length !== list(rows).length) changed = true;
    if (kept.length > 0) out[region] = kept.length === list(rows).length ? rows : kept;
  }
  for (const [region, entries] of Object.entries(eras)) {
    const era = eraAt(entries, limit);
    if (!era) continue;
    changed = true;
    const kept = list(era[2]).filter(([since]) => Number(since) < limit).map(([, row]) => row);
    if (kept.length > 0) out[region] = kept;
    else delete out[region];
  }
  return changed ? out : claims;
};

// Of the regions drawn `day` days into the run from what it let go (claimsAsOf), the holder in the records their
// ground was laid over then: Map regionId -> holder. Empty where there are none.
export const basesAsOf = (gone, { clock = 0, tracks = null, day = Infinity } = {}) => {
  const out = new Map();
  const days = Math.max(0, Math.round(Number(tracks?.n) || 0));
  if (!gone || typeof gone !== "object" || !(day < days)) return out;
  const limit = Number(clock) - days + Math.max(0, day);
  for (const [region, entries] of Object.entries(gone)) {
    const era = eraAt(entries, limit);
    if (era) out.set(region, text(era[1]));
  }
  return out;
};

// Of the pockets fallen in the run (state.js filled: each with `at`, the date it fell), those fallen before `day`
// days into it. A pocket whose date cannot be counted from the run's first (no dates kept) falls with the end.
export const pocketsDue = (filled, { tracks = null, day = Infinity } = {}) => {
  const days = Math.max(0, Math.round(Number(tracks?.n) || 0));
  if (!Array.isArray(filled) || !(day < days)) return filled;
  const from = text(tracks?.d);
  return filled.filter((entry) => {
    const on = from ? diffGameDays(from, entry?.at) : null;
    return on !== null && on < day;
  });
};
