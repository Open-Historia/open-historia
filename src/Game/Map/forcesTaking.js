/*! Open Historia — the ground taken as the troops go: each day's taking drawn as the troops passed it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "it shouldnt just update to show the land moving, like with the old war engine it should show the land being
// taken as the troops advance and take it" (the owner, 2026-11-28), and "the land-taken replay must be exact" (the
// same day). The engine keeps each day of a run as the leaves of the ground tree whose holder changed that evening
// (runtime/forces/ground.js days, world.forces.days). Played on the map, a day's taking is painted over its own day:
// each place of it from the moment the troops of its holder passed it that day (passedAt, from the morning to the
// evening), and one none of them came near that day as the day ends (by then its ground is all of the day's taking;
// until then the ground under it is as it stood the evening before). Its shape is its leaves' outline made smooth as
// the ground is drawn (forcesTreeShapes.js smoothOutline): nobody sees a triangle. Ground that fell in a pocket that
// day is not drawn here at all: it closes in from its edge (forcesFilling.js).
//
//   takingOf     each region's days' takings in a run, a holder a day, each with when its places were passed
//   takingKept   takingOf's, kept by what it is made of: the same run read again is the same takings
//   shownOf      a taking as far as it is drawn at a moment of the run (a day with its fraction), or null
//   takingDue    of a region's takings, those to draw over whole shapes drawn as of one day, at a moment: { whole, going }
//   ringOf       a taking as drawn: its polygons (and, while its places are being passed, when each was)
//   passedAt     when the troops of a country passed each place in a run
//
// Pure, and runs in bare node.

import { nameKey } from "../../runtime/forces/parties.js";
import { LINK_KM, TAKE_KM } from "../../runtime/forces/constants.js";
import { readDays } from "../../runtime/forces/tree/painted.js";
import { placeOnWay, waysOf } from "./forcesMarchReplay.js";
import { anchorOf, smoothOutline } from "./forcesTreeShapes.js";

const KM_PER_DEGREE = 111.32;
// A place is passed by a formation that went within this many of its era's brush (TAKE_KM) of it; failing that, it
// lies between formations within half the line's reach and two brushes of them; past that, none passed it.
const PASS_BRUSHES = 1.5;
const BETWEEN_BRUSHES = 2;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clamp01 = (value) => Math.max(0, Math.min(1, value));
const eraIndex = (era) => Math.max(0, Math.min(TAKE_KM.length - 1, Math.round(Number.isFinite(Number(era)) ? Number(era) : TAKE_KM.length - 1)));

// Kilometres to a degree across and up at a latitude.
const scaleAt = (lat) => ({ kx: Math.max(0.05, Math.cos((lat * Math.PI) / 180)) * KM_PER_DEGREE, ky: KM_PER_DEGREE });

// ---- when the troops passed each place of a run --------------------------------------------

// When the troops of a country passed each place in a run (0 its first morning, in days), from the ways its formations
// went (forcesMarchReplay.js waysOf), from the morning of day `from` (the run's first, unless said) up to the evening
// of day `until`: (lng, lat) => the moment, `none` for a place none of them came near then (-Infinity unless said:
// held before the run, or taken by nobody of this run), and never earlier than `from` nor later than `until`.
//   ways     waysOf's
//   ownerOf  Map formationId -> its country (nameKey)
//   owner    the country (nameKey)
//   era      0 to 3, for how far a formation's brush reaches (runtime/forces/constants.js TAKE_KM, LINK_KM)
// A place within PASS_BRUSHES of a brush of the way of one or more of its formations was passed when the first of them
// passed it; one between formations, farther than that from each but within half the line's reach of them, when the
// line between the two nearest passed it (the two moments, the nearer counting the more). A place ahead of where a
// formation still going at `until` had got was not passed by it: it was taken as the formation came within a brush of
// it, if it did, and held before the run if none did (seen in the owner's Mexico: ground along the coast held since
// the month before came in as the run ended, for a column's way ended beside it).
export const passedAt = ({ ways, ownerOf, owner, until, from = -Infinity, none = -Infinity, era = 3 } = {}) => {
  const index = eraIndex(era);
  const near = PASS_BRUSHES * TAKE_KM[index];
  const far = LINK_KM[index] / 2 + BETWEEN_BRUSHES * TAKE_KM[index];
  const lines = [];
  for (const [id, points] of ways ?? []) {
    if (ownerOf?.get?.(id) !== owner || !(points.length >= 2) || !(points[0].day < until)) continue;
    const pieces = [];
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (let at = 1; at < points.length; at += 1) {
      let begun = points[at - 1];
      if (!(begun.day < until)) break;
      let to = points[at];
      // (Only the stretch of its way from the morning of `from` on.)
      if (!(to.day > from)) continue;
      if (begun.day < from) {
        const [lng, lat] = placeOnWay(points, from);
        begun = { day: from, lng, lat };
      }
      if (to.day > until) {
        const [lng, lat] = placeOnWay(points, until);
        to = { day: until, lng, lat };
      }
      pieces.push([begun.lng, begun.lat, begun.day, to.lng, to.lat, to.day]);
      west = Math.min(west, begun.lng, to.lng);
      east = Math.max(east, begun.lng, to.lng);
      south = Math.min(south, begun.lat, to.lat);
      north = Math.max(north, begun.lat, to.lat);
    }
    // (Still going at `until`: a place ahead of where it then was it had not passed.)
    if (pieces.length > 0) lines.push({ pieces, west, east, south, north, going: points[points.length - 1].day >= until });
  }
  // The first moment a way came within `reach` kilometres of a place (Infinity for never), the way at `kx`, `ky`.
  const firstWithin = (line, lng, lat, kx, ky, reach) => {
    for (const [x0, y0, d0, x1, y1, d1] of line.pieces) {
      const ex = (x1 - x0) * kx;
      const ey = (y1 - y0) * ky;
      const qx = (lng - x0) * kx;
      const qy = (lat - y0) * ky;
      const far2 = qx * qx + qy * qy - reach * reach;
      if (far2 <= 0) return d0;
      const length = ex * ex + ey * ey;
      const dot = qx * ex + qy * ey;
      const lean = dot * dot - length * far2;
      if (!(length > 0) || lean < 0) continue;
      const share = (dot - Math.sqrt(lean)) / length;
      if (share >= 0 && share <= 1) return d0 + (d1 - d0) * share;
    }
    return Infinity;
  };
  return (lng, lat) => {
    const { kx, ky } = scaleAt(lat);
    const padX = far / kx;
    const padY = far / ky;
    let first = Infinity;
    let one = null;
    let other = null;
    for (const line of lines) {
      if (lng < line.west - padX || lng > line.east + padX || lat < line.south - padY || lat > line.north + padY) continue;
      let least = Infinity;
      let moment = 0;
      let ahead = false;
      line.pieces.forEach(([x0, y0, d0, x1, y1, d1], at) => {
        const ex = (x1 - x0) * kx;
        const ey = (y1 - y0) * ky;
        const px = (lng - x0) * kx;
        const py = (lat - y0) * ky;
        const length = ex * ex + ey * ey;
        const raw = length > 0 ? (px * ex + py * ey) / length : 0;
        const share = clamp01(raw);
        const km = Math.sqrt((px - ex * share) ** 2 + (py - ey * share) ** 2);
        const when = d0 + (d1 - d0) * share;
        if (km < least - 1e-9 || (Math.abs(km - least) <= 1e-9 && when < moment)) {
          least = km;
          moment = when;
          ahead = line.going && at === line.pieces.length - 1 && raw > 1;
        }
      });
      // A place ahead of where a formation still going had got: taken as it came within a brush of it, if it did;
      // else this formation passed it not at all.
      if (ahead) {
        moment = firstWithin(line, lng, lat, kx, ky, near);
        if (moment === Infinity) continue;
      }
      if (least <= near) first = Math.min(first, moment);
      if (!one || least < one.km) {
        other = one;
        one = { km: least, moment };
      } else if (!other || least < other.km) other = { km: least, moment };
    }
    const within = (moment) => Math.max(from, Math.min(until, moment));
    if (first < Infinity) return within(first);
    if (!one || one.km > far) return none;
    if (!other || other.km > far) return within(one.moment);
    const wOne = 1 / Math.max(one.km, 1e-3);
    const wOther = 1 / Math.max(other.km, 1e-3);
    return within((one.moment * wOne + other.moment * wOther) / (wOne + wOther));
  };
};

// ---- the days of a run --------------------------------------------------------------------------------------------

const daysRead = new WeakMap();
// Each region's days' takings in a run: { days, regions: Map regionId -> [entry] }, a region's in the order of their
// days. Only the days of the run (those before it are in every drawing of it).
//   days        world.forces.days (runtime/forces/ground.js writeDays)
//   tracks      world.forces.tracks: the run's ways (its days, n)
//   formations  world.forces.formations: whose each way is
//   era         0 to 3 (runtime/unitMotion.js eraOf): how far the troops' brushes reach
//   skip        (regionId) => whether a region's takings are not drawn (handed over whole since: ForcesLayers.jsx)
//   atlas       the engine's map: the turn of the world a region's leaves are laid in (one across the 180th meridian)
// An entry: { r, n, kind: "part", owner, cells, shape, reveal }
//   r        the day of the run it was taken on (0 the run's first); n its place among its region's entries
//   cells    its leaves, [code, depth, ...]; `shape` their outline made smooth (worked out when first drawn)
//   reveal   how it is played: { begins, until, timeAt }, from the morning of its day to the evening, each place from
//            timeAt(lng, lat) (passedAt)
export const takingOf = ({ days = null, tracks = null, formations = [], era = 3, skip = () => false, atlas = null } = {}) => {
  const length = Math.max(0, Math.round(Number(tracks?.n) || 0));
  const regions = new Map();
  if (!days || typeof days !== "object" || length === 0) return { days: length, regions };
  let read = daysRead.get(days);
  if (read === undefined) {
    read = readDays(days);
    daysRead.set(days, read);
  }
  if (!read) return { days: length, regions };
  const ways = waysOf(tracks);
  const ownerOf = new Map();
  for (const formation of list(formations)) {
    const id = clean(formation?.id);
    if (id) ownerOf.set(id, nameKey(formation?.owner));
  }
  const index = eraIndex(era);
  // When the troops of a country passed each place of a day: read once each.
  const passes = new Map();
  const passesOf = (ownerKey, day) => {
    const key = `${ownerKey}|${day}`;
    if (!passes.has(key)) passes.set(key, passedAt({ ways, ownerOf, owner: ownerKey, until: day + 1, from: day, none: day + 1, era: index }));
    return passes.get(key);
  };
  for (let at = 0; at < read.each.length; at += 1) {
    const r = read.first + at;
    if (r >= length) break;
    for (const [id, entry] of read.each[at]) {
      if (skip(id)) continue;
      const region = atlas?.indexOf?.get(id);
      const anchor = region === undefined ? null : anchorOf(atlas.regions[region]);
      const byHolder = new Map();
      entry.cells.forEach(([code, depth, name], cell) => {
        if (entry.fill[cell] || !clean(name)) return;
        (byHolder.get(name) ?? byHolder.set(name, []).get(name)).push(code, depth);
      });
      const entries = regions.get(id) ?? regions.set(id, []).get(id);
      for (const [owner, cells] of byHolder) {
        let shape = null;
        entries.push({
          r,
          kind: "part",
          owner,
          cells,
          get shape() {
            shape ??= smoothOutline(cells, anchor);
            return shape;
          },
          reveal: { begins: r, until: r + 1, timeAt: passesOf(nameKey(owner), r) },
        });
      }
    }
  }
  for (const entries of regions.values()) {
    entries.sort((one, other) => one.r - other.r);
    entries.forEach((entry, at) => {
      entry.n = at;
    });
  }
  return { days: length, regions };
};

// takingOf's, kept by what it is made of, not by the objects it is read from: the world written again (an order
// given in the war room while a run is played, the turn's notes) brings the forces back as new objects with the same
// run in them, and a new takings each time had the picture of the ground being taken (useGroundTaking.js) torn down
// and laid out again in the middle of the playing. The same run's days, ways, formations' holders, era, regions left
// out (`skipKey`, what `skip` is made of) and map give the same takings back; the last one is kept a map.
const contentKeys = new WeakMap();
const contentKeyOf = (value) => {
  if (!value || typeof value !== "object") return "";
  let key = contentKeys.get(value);
  if (key === undefined) {
    const text = JSON.stringify(value);
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    key = `${(hash >>> 0).toString(36)}:${text.length}`;
    contentKeys.set(value, key);
  }
  return key;
};
const NO_MAP = {};
const takingsKept = new WeakMap();
export const takingKept = ({ days = null, tracks = null, formations = [], era = 3, skip = () => false, skipKey = "", atlas = null } = {}) => {
  const holders = list(formations).map((formation) => `${clean(formation?.id)}\u001e${nameKey(formation?.owner)}`).join("\u001f");
  const key = [contentKeyOf(days), contentKeyOf(tracks), holders, eraIndex(era), String(skipKey ?? "")].join("|");
  const kept = takingsKept.get(atlas ?? NO_MAP);
  if (kept?.key === key) return kept.taking;
  const taking = takingOf({ days, tracks, formations, era, skip, atlas });
  takingsKept.set(atlas ?? NO_MAP, { key, taking });
  return taking;
};

// A taking as it is drawn `at` a moment of the run (a day, with its fraction: forcesPlay.js frameOf): null before its
// day has begun; whole once its day is over; on its day, as the troops of its holder have passed its places
// (`revealAt`, the moment: drawn by useGroundTaking.js through its `reveal`).
export const shownOf = (entry, at) => {
  if (!entry?.reveal || !(at >= entry.reveal.begins)) return null;
  return at >= entry.reveal.until ? entry : { ...entry, revealAt: at };
};

// Of a region's takings (takingOf's, in the order of their days), those drawn over its whole shapes as they stood on
// the evening of day `from` (the takings before then are in them), `at` a moment of the run: { whole, going }, those
// of days over and those under way.
export const takingDue = (entries, { from = 0, at = 0 } = {}) => {
  const whole = [];
  const going = [];
  for (const entry of list(entries)) {
    if (entry.r < from) continue;
    if (!(entry.reveal.begins < at)) continue;
    if (entry.r + 1 <= at) whole.push(entry);
    else going.push(entry);
  }
  return { whole, going };
};

// A taking as it is drawn: { polygons } (its shape), or { polygons, reveal, at } while its places are being passed, or
// null.
export const ringOf = (piece) => {
  if (!piece) return null;
  return piece.revealAt === undefined ? { polygons: piece.shape } : { polygons: piece.shape, reveal: piece.reveal, at: piece.revealAt };
};
