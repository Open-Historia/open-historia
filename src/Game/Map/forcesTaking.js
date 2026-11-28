/*! Open Historia — the ground taken as the troops go: each band of a day drawn as far as its formation has got © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "it shouldnt just update to show the land moving, like with the old war engine it should show the land being
// taken as the troops advance and take it" (the owner, 2026-11-28). The old engine kept every cell a troop took
// with the moment it took it, and played them on the troops' own clock (frontPaint.js seek): the colour spread
// round each troop as it went, a cell at a time, and its border moved with it. The forces engine keeps its ground
// as bands, a day each (runtime/forces/ground.js): the way a formation went that day, so many kilometres to each
// side of it. Played the same way, a band of the day under way is drawn from where it begins up to where its
// formation's counter is at that moment, and no further:
//
//   - a band is its formation's when it lies along the way that formation went that day (the counters' ways:
//     forcesMarchReplay.js), of the same country, near enough for its breadth. It is drawn as far as the counter
//     has got along that way: cut square across the way at the counter, with its round end there. A formation's
//     band is laid as several, abreast and one after another along the day's way (taking.js), so each begins to
//     show as the counter reaches its start and is whole once the counter has passed its end;
//   - ground swept by a line of formations (a band with more corners than two: the shape between neighbours of the
//     line, where they began the day and where they ended it) is cut the same way, square across the way they went
//     at where they now are;
//   - a band nobody can be found for grows from its start with the day;
//   - a region's ground settled into parts is drawn whole once its day is over; ground a ring closed round (a
//     fill) is not drawn here at all: it closes in from its edge on the day it fell (forcesFilling.js), over the
//     whole shapes of that evening.
//
//   takingOf     the rows of the ground taken in a run, by region, each with the day of the run it was laid and its
//                formation's way that day, read once for a run
//   shownOf      a row as far as it is drawn at a moment of the run (a day with its fraction), or null
//   takingDue    of a region's rows, those to draw over whole shapes drawn as of one day, at a moment: { whole, going }
//   ringOf       a row as drawn, as a closed ring of [lng, lat] (or a part's shape as polygons)
//
// Pure, and runs in bare node.

import { nameKey } from "../../runtime/forces/parties.js";
import { placeOnWay, waysOf } from "./forcesMarchReplay.js";
import { dayOfRow } from "./forcesReveal.js";
import { bandRing, cornersRing } from "./forcesGroundShapes.js";

const KM_PER_DEGREE = 111.32;
// A band is taken for a formation's when it lies no further from the way it went that day than so many of its own
// breadths, and so many kilometres besides (its parts go abreast of it, a little ahead or behind: taking.js).
const MATCH_BREADTHS = 3;
const MATCH_KM = 10;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clamp01 = (value) => Math.max(0, Math.min(1, value));

// Kilometres to a degree across and up at a latitude.
const scaleAt = (lat) => ({ kx: Math.max(0.05, Math.cos((lat * Math.PI) / 180)) * KM_PER_DEGREE, ky: KM_PER_DEGREE });

// How far a place lies from a way (a stretch from one place to another), in kilometres.
const offWay = (lng, lat, way, kx, ky) => {
  const ex = (way.p1[0] - way.p0[0]) * kx;
  const ey = (way.p1[1] - way.p0[1]) * ky;
  const px = (lng - way.p0[0]) * kx;
  const py = (lat - way.p0[1]) * ky;
  const length = ex * ex + ey * ey;
  const share = length > 0 ? clamp01((px * ex + py * ey) / length) : 0;
  const dx = px - ex * share;
  const dy = py - ey * share;
  return Math.sqrt(dx * dx + dy * dy);
};

// The rows of the ground taken in a run, by region: Map regionId -> [entry], each region's in the order of the days
// they were laid. Only rows laid during the run (those before it are in every drawing of it).
//   claims      world.forces.claims
//   clock       world.forces.clock: the engine's day as the run ended
//   tracks      world.forces.tracks: the run's ways (its days, n)
//   formations  world.forces.formations: whose each way is
//   skip        (regionId) => whether a region's rows are not drawn (handed over whole since: forcesGroundJobs.js)
// An entry: { r, kind ("band" or "part"), owner, ax, ay, bx, by, km, corners, cut, shape }
//   r        the day of the run it was laid on (0 the run's first)
//   corners  of a band with more than two: [[lng, lat], ...] going round, the band's two ends first; else null
//   cut      the way its formation went that day, which it is drawn along: { ox, oy, ux, uy, kx, ky, length }, the
//            way's start, its direction in kilometres east and north (a unit), the kilometres to a degree there,
//            and how long it is in kilometres; null where no formation's way is near enough
//   shape    of a part, its shape (MultiPolygon coordinates)
export const takingOf = ({ claims = null, clock = 0, tracks = null, formations = [], skip = () => false } = {}) => {
  const days = Math.max(0, Math.round(Number(tracks?.n) || 0));
  const regions = new Map();
  if (!claims || typeof claims !== "object" || days === 0) return { days, regions };
  const start = Number(clock) - days;
  const ways = waysOf(tracks);
  const ownerOf = new Map();
  for (const formation of list(formations)) {
    const id = clean(formation?.id);
    if (id) ownerOf.set(id, nameKey(formation?.owner));
  }
  // The ways gone on each day, by whose they are: Map day -> Map ownerKey -> [{ p0, p1 }].
  const gone = new Map();
  const goneOn = (day) => {
    let byOwner = gone.get(day);
    if (byOwner) return byOwner;
    byOwner = new Map();
    for (const [id, points] of ways) {
      const key = ownerOf.get(id);
      if (!key || points[0].day > day || points[points.length - 1].day < day + 1) continue;
      const p0 = placeOnWay(points, day);
      const p1 = placeOnWay(points, day + 1);
      if (!p0 || !p1 || (p0[0] === p1[0] && p0[1] === p1[1])) continue;
      const mine = byOwner.get(key) ?? byOwner.set(key, []).get(key);
      mine.push({ p0, p1 });
    }
    gone.set(day, byOwner);
    return byOwner;
  };
  // The way a band was laid along: that of the formation of its country that went nearest it that day.
  const cutOf = (ownerKey, day, points, km) => {
    const candidates = goneOn(day).get(ownerKey);
    if (!candidates?.length) return null;
    const { kx, ky } = scaleAt(points[0][1]);
    // (A band of two ends: as far as the farther of them lies off the way. One of more corners: its middle, as the
    // line it was swept by lay round its formations.)
    let measured = points;
    let slack = 0;
    if (points.length > 2) {
      const middle = [points.reduce((sum, point) => sum + point[0], 0) / points.length, points.reduce((sum, point) => sum + point[1], 0) / points.length];
      for (const [lng, lat] of points) slack = Math.max(slack, Math.sqrt(((lng - middle[0]) * kx) ** 2 + ((lat - middle[1]) * ky) ** 2));
      measured = [middle];
    }
    let best = null;
    let bestOff = Infinity;
    for (const way of candidates) {
      let off = 0;
      for (const [lng, lat] of measured) off = Math.max(off, offWay(lng, lat, way, kx, ky));
      if (off < bestOff) {
        bestOff = off;
        best = way;
      }
    }
    if (!best || !(bestOff <= km * MATCH_BREADTHS + MATCH_KM + slack)) return null;
    const ex = (best.p1[0] - best.p0[0]) * kx;
    const ey = (best.p1[1] - best.p0[1]) * ky;
    const length = Math.sqrt(ex * ex + ey * ey);
    if (!(length > 0)) return null;
    return { ox: best.p0[0], oy: best.p0[1], ux: ex / length, uy: ey / length, kx, ky, length };
  };
  for (const [id, rows] of Object.entries(claims)) {
    if (skip(id)) continue;
    const entries = [];
    for (const row of list(rows)) {
      const r = dayOfRow(row) - start;
      if (!(r >= 0) || !(r < days)) continue;
      const owner = clean(row?.[0]);
      if (!owner) continue;
      if (row?.[1] === "fill") continue;
      if (row?.[1] === "part") {
        if (list(row?.[3]).length > 0) entries.push({ r, kind: "part", owner, shape: row[3] });
        continue;
      }
      const numbers = list(row).slice(1, 6).map(Number);
      if (numbers.length < 5 || !numbers.every(Number.isFinite) || !(numbers[4] > 0)) continue;
      const [ax, ay, bx, by, km] = numbers;
      const further = list(row).slice(7).map(Number);
      let corners = null;
      if (further.length >= 2 && further.length % 2 === 0 && further.every(Number.isFinite)) {
        corners = [[ax, ay], [bx, by]];
        for (let at = 0; at < further.length; at += 2) corners.push([further[at], further[at + 1]]);
      }
      const cut = cutOf(nameKey(owner), r, corners ?? [[ax, ay], [bx, by]], km);
      entries.push({ r, kind: "band", owner, ax, ay, bx, by, km, corners, cut });
    }
    if (entries.length === 0) continue;
    entries.sort((one, other) => one.r - other.r);
    regions.set(id, entries);
  }
  return { days, regions };
};

// A shape that bulges nowhere inward (corners going round), cut by a straight line: the part where `along` is no more
// than `limit`. [] where none of it is.
const cutShape = (corners, along, limit) => {
  const out = [];
  for (let at = 0; at < corners.length; at += 1) {
    const one = corners[at];
    const other = corners[(at + 1) % corners.length];
    const a = along(one) - limit;
    const b = along(other) - limit;
    if (a <= 0) out.push(one);
    if ((a < 0 && b > 0) || (a > 0 && b < 0)) {
      const share = a / (a - b);
      out.push([one[0] + (other[0] - one[0]) * share, one[1] + (other[1] - one[1]) * share]);
    }
  }
  return out;
};

// A row as it is drawn `at` a moment of the run (a day, with its fraction: forcesPlay.js frameOf): null before its
// day has begun; whole once its day is over; on its day, a band as far as its formation's counter has got along the
// way it went (its `cut`), or, where it has none, grown from its start by the share of the day gone. A part shows
// once its day is over.
export const shownOf = (entry, at) => {
  if (!entry || !(at > entry.r)) return null;
  const share = Math.min(1, at - entry.r);
  if (share >= 1) return entry;
  if (entry.kind !== "band") return null;
  const { cut } = entry;
  if (entry.corners) {
    // The shape cut square across the way at where the line has got to.
    let along;
    let limit;
    if (cut) {
      along = ([lng, lat]) => (lng - cut.ox) * cut.kx * cut.ux + (lat - cut.oy) * cut.ky * cut.uy;
      limit = share * cut.length;
    } else {
      // (Nobody's: across the way from its first two corners to the rest, by the share of the day gone.)
      const [first, second, ...rest] = entry.corners;
      const { kx, ky } = scaleAt(first[1]);
      const from = [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2];
      const to = [rest.reduce((sum, point) => sum + point[0], 0) / rest.length, rest.reduce((sum, point) => sum + point[1], 0) / rest.length];
      const ex = (to[0] - from[0]) * kx;
      const ey = (to[1] - from[1]) * ky;
      const length = Math.sqrt(ex * ex + ey * ey) || 1;
      along = ([lng, lat]) => ((lng - from[0]) * kx * ex + (lat - from[1]) * ky * ey) / length;
      const reach = entry.corners.map(along);
      const least = Math.min(...reach);
      limit = least + share * (Math.max(...reach) - least);
    }
    const corners = cutShape(entry.corners, along, limit);
    return corners.length >= 3 ? { ...entry, corners } : null;
  }
  if (!cut) return { ...entry, bx: entry.ax + (entry.bx - entry.ax) * share, by: entry.ay + (entry.by - entry.ay) * share };
  // As far along the way as the counter is: from the end the counter reaches first, to the counter.
  const along = (lng, lat) => (lng - cut.ox) * cut.kx * cut.ux + (lat - cut.oy) * cut.ky * cut.uy;
  const reached = share * cut.length;
  const fromA = along(entry.ax, entry.ay);
  const fromB = along(entry.bx, entry.by);
  const forward = fromB >= fromA;
  const [sx, sy, ex, ey] = forward ? [entry.ax, entry.ay, entry.bx, entry.by] : [entry.bx, entry.by, entry.ax, entry.ay];
  const first = Math.min(fromA, fromB);
  const span = Math.abs(fromB - fromA);
  if (reached < first) return null;
  // (A band square across the way, or of no length: whole once the counter has come up to it.)
  if (!(span > 1e-6)) return entry;
  const t = clamp01((reached - first) / span);
  return { ...entry, ax: sx, ay: sy, bx: sx + (ex - sx) * t, by: sy + (ey - sy) * t, corners: null };
};

// Of a region's rows (takingOf's, in the order of their days), those drawn over its whole shapes as they stood on
// the evening of day `from` (the rows laid before then are in them), `at` a moment of the run: { whole, going },
// those of days over and those of the day under way.
export const takingDue = (entries, { from = 0, at = 0 } = {}) => {
  const whole = [];
  const going = [];
  for (const entry of list(entries)) {
    if (entry.r < from) continue;
    if (!(entry.r < at)) break;
    if (entry.r + 1 <= at) whole.push(entry);
    else going.push(entry);
  }
  return { whole, going };
};

// A row as it is drawn, in a region whose kilometres to a degree are `kx` across and `ky` up: a band as a closed
// ring of [lng, lat] (its line made as thick as it is, round at its ends; one of more corners, the shape they make
// and so far beyond it), a part as its polygons. { ring } or { polygons }, or null.
export const ringOf = (piece, kx, ky) => {
  if (!piece) return null;
  if (piece.kind === "part") return { polygons: piece.shape };
  if (piece.corners && piece.corners.length >= 3) return { ring: cornersRing(piece.corners, piece.km, kx, ky) };
  return { ring: bandRing(piece.ax, piece.ay, piece.bx, piece.by, piece.km, kx, ky) };
};
