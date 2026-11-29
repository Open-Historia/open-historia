/*! Open Historia — the ground taken as the troops go: each band of a day drawn as far as its formation has got © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "it shouldnt just update to show the land moving, like with the old war engine it should show the land being
// taken as the troops advance and take it" (the owner, 2026-11-28). The old engine kept every cell a troop took
// with the moment it took it, and played them on the troops' own clock (frontPaint.js seek): the colour spread
// round each troop as it went, a cell at a time, and its border moved with it. The forces engine keeps its ground
// as bands, a day each (runtime/forces/ground.js): the way a formation went that day, so many kilometres to each
// side of it. Played the same way, each band of the day under way is drawn from the moment the troops reach it:
//
//   - each end of a band is given the moment of its day the troops come up to it. A band is its formation's when it
//     lies along the way that formation went that day (the counters' ways: forcesMarchReplay.js), of the same
//     country, near enough for its breadth: an end is reached as the counter comes square across from it. Its far
//     end is reached as the day ends where it lies ahead of where the counter ends the day (a formation's parts end
//     their day a little ahead of it or behind, by chance: taking.js);
//   - a band lying between two formations of a country going forward abreast (the line between them, taking.js
//     sweepLines) is the line's: an end is reached as the line between the two counters passes over it, so the
//     band grows with both of them, the faster one and the slower;
//   - a band along the way is drawn from the end reached first to where the troops have got between the two ends;
//     a band across it (a neck run across a gap to more of its side's ground, taking.js bridgeGaps, or a web
//     between two necks) grows from both its ends towards its middle, as two drops running together, over the
//     stretch of the day before the troops come level with its middle. No band takes less than MIN_WINDOW of its
//     day to grow, so a short one, or one behind where the troops began the day, grows too and does not pop in;
//   - a band nobody can be found for grows from its start with the day;
//   - ground a ring closed round (a fill) is not drawn here at all: it closes in from its edge on the day it fell
//     (forcesFilling.js), over the whole shapes of that evening.
//
// "the land-taken replay must be exact" (the owner, 2026-11-28). The engine no longer folds anything of a run away
// while it runs: each evening it lays the day's strokes of a region down as what they came to, a day's taking a
// holder (runtime/forces/ground.js layDown: [holder, "day", day, shape, ...]), and what it lets go of a region while
// it runs (handed over whole, settled, handed from one holder to another) it keeps with the day it went
// (world.forces.gone: forcesReveal.js claimsAsOf). So every evening of the run is there as the engine had it, and
// a day's taking is played over its own day: each place of it from the moment the troops of its holder passed it
// that day (passedAt, from the morning to the evening), and one none of them came near that day as the day ends (by
// then its ground is all of the day's taking; until then, the ground under it is as it stood the evening before).
//
// For a world written before the engine kept its days (no `gone`), as it was played until then:
//
// "territory drawing is STILL NOT LIVE" (the owner, 2026-11-28, after the above was first played). In a real browser,
// stepping through a month of the United States in Mexico, the ground taken stood still for twenty-five days while
// the counters went two hundred kilometres into Mexico, the January before gone with it, and then came in whole in
// one step. The engine folds a region's records into a part a holder (ground.js fold) once it has more than
// CLAIMS_PER_REGION_MOST of them, and a front of formations abreast (lines, necks and webs, each a band) lays more
// than a thousand a day in a region: a region fought over folds every day or two, and every band laid before the
// fold, this turn's and the ones before, is gone. What is left of the run before then is the part. So a part laid
// during the run is played as the bands were: each place of it from the moment the troops of its holder came to it
// (passedAt: the first of them to pass within a brush of it, or between two of them, the moment the nearer passed
// it), and a place none of them came near was held before the run and is there from its first morning.
//
//   takingOf     the rows of the ground taken in a run, by region, each with the day of the run it was laid and when
//                its ends are reached that day (a day's taking: when the troops passed each place of it), read once
//                for a run
//   shownOf      a row as far as it is drawn at a moment of the run (a day with its fraction), or null
//   takingDue    of a region's rows, those to draw over whole shapes drawn as of one day, at a moment: { whole, going }
//   ringOf       a row as drawn, as a closed ring of [lng, lat] (or a part's shape as polygons)
//   passedAt     when the troops of a country passed each place in a run, for a part laid in it
//
// Pure, and runs in bare node.

import { nameKey } from "../../runtime/forces/parties.js";
import { LINK_KM, TAKE_KM } from "../../runtime/forces/constants.js";
import { placeOnWay, waysOf } from "./forcesMarchReplay.js";
import { unpackOutline } from "../../runtime/forces/outline.js";
import { dayOfRow } from "./forcesReveal.js";
import { bandRing, cornersRing } from "./forcesGroundShapes.js";

const KM_PER_DEGREE = 111.32;
// A band is taken for a formation's when it lies no further from the way it went that day than so many of its own
// breadths, and so many kilometres besides (its parts go abreast of it, a little ahead or behind: taking.js).
const MATCH_BREADTHS = 3;
const MATCH_KM = 10;
// Two formations going forward are a line when they go the same way (the cosine between their ways at least this)
// and end the day no farther apart than this many of the line's reach (LINK_KM) and so many kilometres besides.
const PAIR_SAME_WAY = 0.5;
const PAIR_REACH = 1.5;
const PAIR_KM = 10;
// No band takes less of its day than this to grow; one across the way grows over this much of its day.
export const MIN_WINDOW = 0.15;
export const ACROSS_WINDOW = 0.3;
// A place of a part is passed by a formation that went within this many of its era's brush (TAKE_KM) of it; failing
// that, it lies between formations within half the line's reach and two brushes of them; past that, none passed it.
const PASS_BRUSHES = 1.5;
const BETWEEN_BRUSHES = 2;
// The moment a line passes a place is found to within this share of the day.
const PASS_STEPS = 24;
const PASS_HALVINGS = 16;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clamp01 = (value) => Math.max(0, Math.min(1, value));
const eraIndex = (era) => Math.max(0, Math.min(TAKE_KM.length - 1, Math.round(Number.isFinite(Number(era)) ? Number(era) : TAKE_KM.length - 1)));

// Kilometres to a degree across and up at a latitude.
const scaleAt = (lat) => ({ kx: Math.max(0.05, Math.cos((lat * Math.PI) / 180)) * KM_PER_DEGREE, ky: KM_PER_DEGREE });

// How far a place lies from a way (a stretch from one place to another), in kilometres, and which side of it (the
// left of the way it goes positive).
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
const sideOf = (lng, lat, way, kx, ky) => (way.p1[0] - way.p0[0]) * kx * (lat - way.p0[1]) * ky - (way.p1[1] - way.p0[1]) * ky * (lng - way.p0[0]) * kx;

// ---- when the troops reach a place on a day ----------------------------------------------------------------------

// A cut along one formation's way: the share of the day at which its counter comes square across from a place, the
// way's whole length reached as the day ends at `reach` kilometres along it.
const alongOf = (cut, [lng, lat]) => (lng - cut.ox) * cut.kx * cut.ux + (lat - cut.oy) * cut.ky * cut.uy;
const acrossOf = (cut, [lng, lat]) => -(lng - cut.ox) * cut.kx * cut.uy + (lat - cut.oy) * cut.ky * cut.ux;

// A line between two formations: where its two counters are at a share of the day, and on which side of the line
// between them a place lies, ahead of it (as they go) positive.
const lineAt = (cut, share) => ({
  a: [cut.a.p0[0] + (cut.a.p1[0] - cut.a.p0[0]) * share, cut.a.p0[1] + (cut.a.p1[1] - cut.a.p0[1]) * share],
  b: [cut.b.p0[0] + (cut.b.p1[0] - cut.b.p0[0]) * share, cut.b.p0[1] + (cut.b.p1[1] - cut.b.p0[1]) * share],
});
const aheadOfLine = (cut, share, [lng, lat]) => {
  const { a, b } = lineAt(cut, share);
  const lx = (b[0] - a[0]) * cut.kx;
  const ly = (b[1] - a[1]) * cut.ky;
  const length = Math.sqrt(lx * lx + ly * ly);
  if (!(length > 1e-9)) return ((lng - a[0]) * cut.kx * cut.fx + (lat - a[1]) * cut.ky * cut.fy);
  // (Square to the line, turned to the way they go.)
  let nx = -ly / length;
  let ny = lx / length;
  if (nx * cut.fx + ny * cut.fy < 0) {
    nx = -nx;
    ny = -ny;
  }
  return (lng - a[0]) * cut.kx * nx + (lat - a[1]) * cut.ky * ny;
};
// The share of the day at which the line between the two counters passes a place: 0 where it is behind the line as
// the day begins, 1 where it is still ahead of it as the day ends.
export const linePassOf = (cut, place) => {
  if (!(aheadOfLine(cut, 0, place) > 0)) return 0;
  if (aheadOfLine(cut, 1, place) > 0) return 1;
  let low = 0;
  let high = 1;
  for (let step = 1; step <= PASS_STEPS; step += 1) {
    const share = step / PASS_STEPS;
    if (!(aheadOfLine(cut, share, place) > 0)) {
      high = share;
      low = (step - 1) / PASS_STEPS;
      break;
    }
  }
  for (let halving = 0; halving < PASS_HALVINGS; halving += 1) {
    const middle = (low + high) / 2;
    if (aheadOfLine(cut, middle, place) > 0) low = middle;
    else high = middle;
  }
  return high;
};

// When each end of a band is reached, as shares of its day: { a, b, across }, `across` where it lies across the way
// the troops went rather than along it.
const reachOfBand = (cut, ends, km) => {
  if (!cut) return { a: 0, b: 1, across: false };
  if (cut.kind === "line") {
    const [one, other] = ends;
    const ex = (other[0] - one[0]) * cut.kx;
    const ey = (other[1] - one[1]) * cut.ky;
    const along = Math.abs(ex * cut.fx + ey * cut.fy);
    const across = Math.abs(ex * cut.fy - ey * cut.fx);
    return { a: linePassOf(cut, one), b: linePassOf(cut, other), across: across > along };
  }
  const alongs = ends.map((end) => alongOf(cut, end));
  const span = Math.abs(alongs[1] - alongs[0]);
  const wide = Math.abs(acrossOf(cut, ends[1]) - acrossOf(cut, ends[0]));
  // (The far end of a band ahead of where the counter ends the day is reached as the day ends.)
  const reach = Math.max(cut.length, ...alongs);
  const shareOf = (along) => (reach > 0 ? clamp01(along / reach) : 1);
  return { a: shareOf(alongs[0]), b: shareOf(alongs[1]), across: wide > span && wide > km * 0.5 };
};

// ---- when the troops passed each place of a run, for a part laid in it --------------------------------------------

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

// ---- the rows of a run ---------------------------------------------------------------------------------------------

// The rows of the ground taken in a run, by region: Map regionId -> [entry], each region's in the order of the days
// they were laid. Only rows laid during the run (those before it are in every drawing of it).
//   claims      world.forces.claims
//   gone        world.forces.gone: what the run let go of a region's ground while it ran, and the rows laid in it
//               before then (forcesReveal.js claimsAsOf). Where it is there at all (the engine kept its days), a day's
//               taking is played over its own day and a part laid in the run (a region settled) is there from the
//               evening of its day; where it is not (a world written before), a part laid in the run was the
//               engine's fold of the run's rows and is played from the run's first morning
//   clock       world.forces.clock: the engine's day as the run ended
//   tracks      world.forces.tracks: the run's ways (its days, n)
//   formations  world.forces.formations: whose each way is
//   era         0 to 3 (runtime/unitMotion.js eraOf): how far the troops' brushes reach, for the parts
//   skip        (regionId) => whether a region's rows are not drawn (handed over whole since: forcesGroundJobs.js)
// An entry: { r, n, kind ("band" or "part"), owner, ax, ay, bx, by, km, corners, cut, reach, shape, reveal }
//   n        its place among its region's entries
//   r        the day of the run it was laid on (0 the run's first)
//   corners  of a band with more than two: [[lng, lat], ...] going round, the band's two ends first; else null
//   cut      the way its formation went that day, which it is drawn along: { kind: "one", ox, oy, ux, uy, kx, ky,
//            length }, the way's start, its direction in kilometres east and north (a unit), the kilometres to a
//            degree there, and how long it is in kilometres; or the line of two formations it lies between: { kind:
//            "line", a: { p0, p1 }, b: { p0, p1 }, fx, fy, kx, ky }, each one's place as the day began and as it
//            ended, and the way they went (a unit); null where no formation's way is near enough
//   reach    of a band of two ends, when each is reached on its day: { a, b, across } (reachOfBand)
//   shape    of a part or a day's taking, its shape (MultiPolygon coordinates)
//   reveal   of a day's taking, and of a part laid during a run that kept no days (the engine folded the region's
//            rows into it: ground.js fold), how it is played: { begins, until, timeAt }, from the morning of its day
//            (the run's first, for the part) to the evening of its day, each place from timeAt(lng, lat) (passedAt)
export const takingOf = ({ claims = null, gone = null, clock = 0, tracks = null, formations = [], era = 3, skip = () => false } = {}) => {
  const days = Math.max(0, Math.round(Number(tracks?.n) || 0));
  const regions = new Map();
  const letGo = gone && typeof gone === "object" ? gone : null;
  if (((!claims || typeof claims !== "object") && !letGo) || days === 0) return { days, regions };
  const start = Number(clock) - days;
  const ways = waysOf(tracks);
  const ownerOf = new Map();
  for (const formation of list(formations)) {
    const id = clean(formation?.id);
    if (id) ownerOf.set(id, nameKey(formation?.owner));
  }
  const index = eraIndex(era);
  // The ways gone on each day, by whose they are: Map day -> Map ownerKey -> [{ p0, p1 }].
  const wentOn = new Map();
  const goneOn = (day) => {
    let byOwner = wentOn.get(day);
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
    wentOn.set(day, byOwner);
    return byOwner;
  };
  // The way a band was laid along: that of the formation of its country that went nearest it that day; or, where
  // it lies between two of them going forward abreast, farther from the nearer than its breadth, their line.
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
    if (points.length === 2 && best) {
      // (Between two: the nearest way on the other side of the band's middle from the nearest, going the same way.)
      const middle = [(points[0][0] + points[1][0]) / 2, (points[0][1] + points[1][1]) / 2];
      const nearest = offWay(middle[0], middle[1], best, kx, ky);
      const side = sideOf(middle[0], middle[1], best, kx, ky);
      const unit = (way) => {
        const ex = (way.p1[0] - way.p0[0]) * kx;
        const ey = (way.p1[1] - way.p0[1]) * ky;
        const length = Math.sqrt(ex * ex + ey * ey) || 1;
        return [ex / length, ey / length];
      };
      const [bx, by] = unit(best);
      let partner = null;
      let partnerOff = Infinity;
      if (nearest > km) {
        for (const way of candidates) {
          if (way === best) continue;
          const [ux, uy] = unit(way);
          if (ux * bx + uy * by < PAIR_SAME_WAY) continue;
          if (side * sideOf(middle[0], middle[1], way, kx, ky) >= 0) continue;
          const apart = Math.sqrt(((way.p1[0] - best.p1[0]) * kx) ** 2 + ((way.p1[1] - best.p1[1]) * ky) ** 2);
          if (apart > PAIR_REACH * LINK_KM[index] + PAIR_KM) continue;
          const off = offWay(middle[0], middle[1], way, kx, ky);
          if (off < partnerOff) {
            partnerOff = off;
            partner = way;
          }
        }
      }
      if (partner) {
        const [px, py] = unit(partner);
        const fx = bx + px;
        const fy = by + py;
        const length = Math.sqrt(fx * fx + fy * fy) || 1;
        return { kind: "line", a: { p0: best.p0, p1: best.p1 }, b: { p0: partner.p0, p1: partner.p1 }, fx: fx / length, fy: fy / length, kx, ky };
      }
    }
    if (!best || !(bestOff <= km * MATCH_BREADTHS + MATCH_KM + slack)) return null;
    const ex = (best.p1[0] - best.p0[0]) * kx;
    const ey = (best.p1[1] - best.p0[1]) * ky;
    const length = Math.sqrt(ex * ex + ey * ey);
    if (!(length > 0)) return null;
    return { kind: "one", ox: best.p0[0], oy: best.p0[1], ux: ex / length, uy: ey / length, kx, ky, length };
  };
  // When the troops of a country passed each place of the run, from a morning (the run's first unless said) up to an
  // evening: read once each.
  const passes = new Map();
  const passesOf = (ownerKey, until, from = -Infinity) => {
    const key = `${ownerKey}|${until}|${from}`;
    // (Of a day's taking, a place none of them came near that day is all of it as the day ends.)
    if (!passes.has(key)) passes.set(key, passedAt({ ways, ownerOf, owner: ownerKey, until, from, none: from > -Infinity ? until : -Infinity, era: index }));
    return passes.get(key);
  };
  // Each region's rows: those it has now laid since the run last let its ground go, and those it let go that were
  // laid in the run (each as it stood when laid).
  const rowsBy = new Map();
  for (const [id, rows] of Object.entries(claims && typeof claims === "object" ? claims : {})) {
    let last = -Infinity;
    for (const era of list(letGo?.[id])) last = Math.max(last, Number(era?.[0]));
    rowsBy.set(id, list(rows).filter((row) => !(dayOfRow(row) < last)));
  }
  for (const [id, eras] of Object.entries(letGo ?? {})) {
    const laid = [];
    for (const era of list(eras)) for (const [since, row] of list(era?.[2])) if (Number(since) === dayOfRow(row)) laid.push(row);
    rowsBy.set(id, [...laid, ...(rowsBy.get(id) ?? [])]);
  }
  for (const [id, rows] of rowsBy) {
    if (skip(id)) continue;
    const entries = [];
    for (const row of list(rows)) {
      const r = dayOfRow(row) - start;
      if (!(r >= 0) || !(r < days)) continue;
      const owner = clean(row?.[0]);
      if (!owner) continue;
      if (row?.[1] === "fill") continue;
      if (row?.[1] === "day") {
        const shape = unpackOutline(row?.[3]);
        if (shape.length > 0) entries.push({ r, kind: "part", owner, shape, reveal: { begins: r, until: r + 1, timeAt: passesOf(nameKey(owner), r + 1, r) } });
        continue;
      }
      if (row?.[1] === "part") {
        if (list(row?.[3]).length === 0) continue;
        entries.push(letGo ? { r, kind: "part", owner, shape: row[3] } : { r, kind: "part", owner, shape: row[3], reveal: { begins: 0, until: r + 1, timeAt: passesOf(nameKey(owner), r + 1) } });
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
      // (A band of more corners is cut square across the way its formation went: one of the old engine's, kept.)
      const kept = corners && cut?.kind === "line" ? null : cut;
      entries.push({ r, kind: "band", owner, ax, ay, bx, by, km, corners, cut: kept, reach: corners ? null : reachOfBand(kept, [[ax, ay], [bx, by]], km) });
    }
    if (entries.length === 0) continue;
    entries.sort((one, other) => one.r - other.r);
    entries.forEach((entry, at) => {
      entry.n = at;
    });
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

// A band of more corners (the shape a line of the old engine swept) as drawn at a share of its day.
const cornersShown = (entry, share) => {
  const { cut } = entry;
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
};

// The stretch of its day over which a band grows, from when its ends are reached: [from, to], no shorter than
// MIN_WINDOW (lengthened forward, and back where it would run past the day's end).
const windowOf = (first, last) => {
  if (last - first >= MIN_WINDOW) return [first, last];
  const to = Math.min(1, first + MIN_WINDOW);
  return [to - MIN_WINDOW, to];
};

// A row as it is drawn `at` a moment of the run (a day, with its fraction: forcesPlay.js frameOf): null before its
// day has begun (a part laid during the run: before the run); whole once its day is over; on its day, a band as far
// as the troops have got (its `reach`), a part as the troops of its holder have passed its places (`revealAt`, the
// moment: drawn by useGroundTaking.js through its `reveal`).
export const shownOf = (entry, at) => {
  if (!entry) return null;
  if (entry.kind === "part" && entry.reveal) {
    if (!(at >= entry.reveal.begins)) return null;
    return at >= entry.reveal.until ? entry : { ...entry, revealAt: at };
  }
  if (!(at > entry.r)) return null;
  const share = Math.min(1, at - entry.r);
  if (share >= 1) return entry;
  if (entry.kind !== "band") return null;
  if (entry.corners) return cornersShown(entry, share);
  const { a, b, across } = entry.reach ?? { a: 0, b: 1, across: false };
  if (across) {
    // From both ends towards the middle, over ACROSS_WINDOW of the day ending as the troops come level with it.
    const level = Math.max(ACROSS_WINDOW, (a + b) / 2);
    const grown = clamp01((share - (level - ACROSS_WINDOW)) / ACROSS_WINDOW);
    if (!(grown > 0)) return null;
    if (grown >= 1) return entry;
    return { ...entry, halves: grown / 2 };
  }
  // From the end reached first, as far as the troops have got between the two.
  const forward = b >= a;
  const [from, to] = windowOf(Math.min(a, b), Math.max(a, b));
  if (share < from) return null;
  const t = clamp01((share - from) / (to - from));
  if (t >= 1) return entry;
  const [sx, sy, ex, ey] = forward ? [entry.ax, entry.ay, entry.bx, entry.by] : [entry.bx, entry.by, entry.ax, entry.ay];
  return { ...entry, ax: sx, ay: sy, bx: sx + (ex - sx) * t, by: sy + (ey - sy) * t, corners: null };
};

// Of a region's rows (takingOf's, in the order of their days), those drawn over its whole shapes as they stood on
// the evening of day `from` (the rows laid before then are in them), `at` a moment of the run: { whole, going },
// those of days over and those under way (a part laid during the run is under way from the run's first morning).
export const takingDue = (entries, { from = 0, at = 0 } = {}) => {
  const whole = [];
  const going = [];
  for (const entry of list(entries)) {
    if (entry.r < from) continue;
    if (!(entry.reveal ? entry.reveal.begins <= at : entry.r < at)) continue;
    if (entry.r + 1 <= at) whole.push(entry);
    else going.push(entry);
  }
  return { whole, going };
};

// A row as it is drawn, in a region whose kilometres to a degree are `kx` across and `ky` up: a band as a closed
// ring of [lng, lat] (its line made as thick as it is, round at its ends; one growing from both ends, two such; one of
// more corners, the shape they make and so far beyond it), a part as its polygons (and, while its places are being
// passed, its `reveal` and the moment). { ring }, { rings }, { polygons } or { polygons, reveal, at }, or null.
export const ringOf = (piece, kx, ky) => {
  if (!piece) return null;
  if (piece.kind === "part") return piece.revealAt === undefined ? { polygons: piece.shape } : { polygons: piece.shape, reveal: piece.reveal, at: piece.revealAt };
  if (piece.corners && piece.corners.length >= 3) return { ring: cornersRing(piece.corners, piece.km, kx, ky) };
  if (piece.halves !== undefined) {
    const { ax, ay, bx, by, halves } = piece;
    return {
      rings: [
        bandRing(ax, ay, ax + (bx - ax) * halves, ay + (by - ay) * halves, piece.km, kx, ky),
        bandRing(bx, by, bx - (bx - ax) * halves, by - (by - ay) * halves, piece.km, kx, ky),
      ],
    };
  }
  return { ring: bandRing(piece.ax, piece.ay, piece.bx, piece.by, piece.km, kx, ky) };
};
