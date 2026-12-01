/*! Open Historia — forces: the ground, and who holds each place of it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "it should be fully dynamic with how troops take territory with dynamic
// country borders" (the owner, 2026-11-14). The old engine kept who held what
// in square cells, a private sheet of them for each war: coarse blocks, two
// sides to a sheet, and eight different answers to "who holds this". My first
// cut of this engine went the other way and moved ground a whole region at a
// time, so a border could only ever lie along the map's own region borders.
// Neither is how ground is taken.
//
// Here the ground follows the troops, and it is kept as what it is: shapes on
// the map.
//
//   the base    every region of the map has a holder in the world's records
//               (the group in whose area it lies, else the country whose land
//               it is: parties.js). That is the ground before anybody fights
//               over it
//   bands       a formation that is conquering makes its own what it
//               covers: a band along the way it went that day (of no length
//               where it stood), so many
//               kilometres to each side of it, and with the next formation
//               of its line the whole ground the line between them passed
//               over (taking.js). A band is kept as the corners of what was
//               covered (the two ends of a day's way; the four corners of
//               what a line swept), how far beyond them it reaches, whose it
//               is and the day it was made. Nothing else. There are no cells
//   fills       ground a ring closed round, with nobody of its side on it,
//               falls to the side round it (taking.js fillSurrounded). That
//               ground has no shape of its own to keep: it is what the
//               strokes round it enclose. So a fill is kept as what it is:
//               the places of the region it took, who it took them from and
//               the day, and where the run is drawn its outline: their ground
//               as it was just before, joined to those places, traced
//               (traceFill, outline.js). It holds the places it took, and
//               between them what lies within that outline: the ground the
//               ring enclosed, never past it. (Narrow ground may hold none of
//               the places: then it is its outline alone, always traced.)
//               No circle or other shape is
//               made up for it, and the map draws that outline, so the two
//               agree. (Not traced, in a copy trying a plan or the arena, it
//               holds what lies nearer the places it took than any other
//               place its side held)
//   parts       ground is owned, not only held while a war lasts: "a war can
//               end or territory can be taken without having full ownership
//               of all the land in a region ... the drawn territory is
//               ACTUALLY owned by that country" (the owner, 2026-11-16). A
//               region no longer fought over is settled (taking.js
//               settleRegion): each holder's ground in it is traced into one
//               outline (`trace`), and kept as a part, [owner, "part", day,
//               shape], in place of the strokes it was painted with, so its
//               border stays where the war left it however long the game
//               goes on, and never wears away as old strokes are let go. A
//               part holds what lies within its outline
//   days        a war's run lays a band for every stretch of every part of
//               every formation, and the lines, necks and webs between them:
//               a front of formations abreast laid eight hundred and more a
//               day in a region of the owner's Mexico (2026-11-28). They are
//               the day's strokes, and the ground is what they come to. So
//               each evening of a run (layDown) a region's strokes of that day
//               are laid down as what they came to: for each holder, the
//               ground they left it, traced into one outline (outline.js), a
//               "day" row, [holder, "day", day, shape, odd, ways]. It holds
//               the places of the region (atlas.js samplesOf) the day's
//               strokes left that holder exactly, whatever the outline (`odd`:
//               the few the outline has the other way about), what lies
//               within its outline between them, and the ways its strokes
//               were laid along (`ways`, a few places of them: supply.js). So
//               a region keeps a row or two a day however many strokes made
//               it, and every day of the run is there to be played again on
//               the map just as it was. Nothing of a run is folded away while
//               it runs ("the land-taken replay must be exact", the owner,
//               2026-11-28). What a region was handed from the runs before is
//               laid down the same way as the next run first lays it down
//               (foldHanded): the map plays only the last run's days, and what
//               a region keeps does not grow from run to run
//   gone        what a run let go of a region's ground while it ran (the
//               region handed over whole, settled, or handed from one holder
//               to another), with the day it went and the holder it had been
//               laid over (`gone`): what the map plays the days before that
//               from
//   the base    the holder in the records each region's ground was laid over
//               is kept with it (`bases`): a region handed over whole in the
//               records since (a treaty, the story, the editor) is all its new
//               holder's, and its ground is let go when the world is read
//   spots       of a region held in parts, a few places deep inside each
//               holder's ground (`spots`): where a thing put in one holder's
//               part of it stands (AI/placement.js, runtime/dividedRegions.js)
//   handing over  the story may hand one holder's ground in a region to
//               another (`handOver`, director.js): its bands, fills and parts
//               are the other's from then, the rest of the region as it was
//   the newest  a place is held by the newest band or fill that holds it,
//               and where none does by the region's holder in the records.
//               So ground is retaken by covering it again, and a border
//               between two countries is wherever their troops last pushed
//               it, inside a region as readily as between two
//
// Everything that asks who holds a place asks here: the map, an event, a
// general, supply, a fortified line, a rule. How much of a region each holder
// has is measured by asking at places spread through it (atlas.js samplesOf):
// places to ask at, in which nothing is kept.
//
// A region is a unit of the world's records, not of the fighting. When its
// taker has all but the last of it the rest falls and the records hand it
// over, and its bands are let go (taking.js); when the enemy has been driven
// off it, they are let go too.
//
// Pure, the same on every machine, and runs in bare node.

import { inRegion, samplesOf } from "./atlas.js";
import { CLAIMS_PER_REGION_MOST, GONE_ROOM_SHARE, GROUND_ROOM_LEAST, GROUND_ROOM_MOST, GROUND_ROOM_PER_DAY, SHAPE_MOST } from "./constants.js";
import { unwrapLng } from "./globe.js";
import { insideOutline, outlineWithin, packOutline, simplifyOutline, traceOutline, unpackOutline } from "./outline.js";
import { nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const round = (value, places) => Math.round(value * places) / places;

// A fill as a world keeps it: [taker, "fill", day, [those it was taken from], [lng, lat, ...the places it took],
// shape?]. The shape is its outline as the map draws it (traceFill), kept with it and handed on: it is never read
// here.
export const FILL = "fill";
// A part as a world keeps it: [owner, "part", day, shape], the shape a MultiPolygon's coordinates.
export const PART = "part";
// A day's taking as a world keeps it: [owner, "day", day, shape, odd, ways]: the shape a MultiPolygon's coordinates
// made small (outline.js packOutline); `odd` the region's places (their indices in samplesOf) it holds outside its
// outline or does not hold inside it; `ways` places of the ways its strokes were laid along, made small the same way
// ([lng, lat, dLng, dLat, ...] in hundred-thousandths of a degree, packWays).
export const DAY = "day";
const WAY_PER_DEGREE = 1e5;
const packWays = (ways) => {
  const out = [];
  let lastX = 0;
  let lastY = 0;
  for (let at = 0; at + 1 < ways.length; at += 2) {
    const x = Math.round(ways[at] * WAY_PER_DEGREE);
    const y = Math.round(ways[at + 1] * WAY_PER_DEGREE);
    out.push(x - lastX, y - lastY);
    lastX = x;
    lastY = y;
  }
  return out;
};
const unpackWays = (numbers) => {
  const out = [];
  let x = 0;
  let y = 0;
  for (let at = 0; at + 1 < numbers.length; at += 2) {
    const dx = Number(numbers[at]);
    const dy = Number(numbers[at + 1]);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) break;
    x += dx;
    y += dy;
    out.push(x / WAY_PER_DEGREE, y / WAY_PER_DEGREE);
  }
  return out;
};
// A day's taking is traced from its edge to within this many halvings of a step of the net (outline.js): two or three
// metres, where the net's step is the least.
const DAY_HALVINGS = 8;
// ...and made simpler to within this many kilometres (outline.js simplifyOutline): ten metres.
const DAY_SIMPLER_KM = 0.01;
// ...and where it runs on past its region's border, asked along a straight way every so many kilometres whether the way
// lies beyond the border all along (outline.js simplifyOutline), as a part is made simpler.
const PART_STEP_KM = 0.25;
// Of the ways a day's strokes were laid along, a place is kept for every square this share of the region's places'
// spacing across (supply.js joins what lies within nearly twice that spacing).
const DAY_WAY_OF_SPACING = 0.5;
// Of the rows a region is handed from the days before a run, so many are kept as they are; more are laid down as what
// they came to as the run first lays the region down (foldHanded).
const HANDED_ROWS_MOST = 12;
// What is read of a day's taking from its row (its outline, what lies inside it, the places of its region it holds,
// the squares it is filed under), by the outline as the row keeps it: the same row handed to a copy of the war, or
// read again, is not read again. Nothing kept here is changed once made.
const DAYS_READ = new WeakMap();
// How many spacings of a region's places out a place is looked for round a point.
const PLACE_NEAR_STEPS = 8;
// A fill's outline is traced over a net of about this many points (outline.js), no closer together than this
// (where its edge crosses a step of the net is found to a few metres however far apart they are).
const TRACE_POINTS = 20000;
const TRACE_KM_LEAST = 0.6;
// Ground laid by a band narrower than that step (a troop type that takes a strip of ground a few hundred metres
// broad: troopTypes.js `ground`) is traced over a net no coarser than the band's breadth to each side, and no finer
// than this: a coarser net passes between its points and leaves most of it out (2026-11-30, a band 0.1 km to each
// side laid down across the net's steps kept 5 of 41 places along it). Where the finer net runs out of points before
// the ground does (the band is part of much more ground of its holder's), it is traced over the usual one.
const TRACE_KM_THINNEST = 0.05;
// A record's own places (seedsOf): just inside its outline, this many kilometres in from a corner, at so many of its
// corners at most (the ways round a corner tried in this order); along a band's way, a place at least every so many
// times that, and so many to a stretch of it at most.
const SEED_KM = 0.05;
const SEED_CORNERS_MOST = 24;
const SEED_AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.71, 0.71], [0.71, -0.71], [-0.71, 0.71], [-0.71, -0.71]];
const SEED_PIECES_MOST = 64;
// The narrowest band among some records (its breadth to each side, in kilometres), or Infinity where none is a band.
const thinnestOf = (records) => {
  let thin = Infinity;
  for (const made of records) if (!made.fill && !made.part && !made.day && made.r < thin) thin = made.r;
  return thin;
};
// Ground traced (`trace(km, most, report)`: outline.js traceOutline over a net `km` apart, `most` points at most,
// `report.full` set where it ran out of them) over the usual net for its area, or, where the narrowest band of it
// (`thin`) is narrower than that net's step, over one no coarser than that band: { traced, step }.
const traceThin = (area, thin, trace) => {
  const usual = Math.max(TRACE_KM_LEAST, Math.sqrt(area / TRACE_POINTS));
  if (!(thin < usual)) return { traced: trace(usual, 4 * TRACE_POINTS, null), step: usual };
  const step = Math.max(TRACE_KM_THINNEST, thin);
  const report = {};
  const traced = trace(step, 4 * TRACE_POINTS, report);
  if (!report.full) return { traced, step };
  return { traced: trace(usual, 4 * TRACE_POINTS, null), step: usual };
};
// A region's bands are filed by squares this many kilometres across (filedFor).
const FILE_KM = 5;
// How much more than a band's box another's may reach and still be asked whether it lies wholly under it (the two
// boxes are measured from different corners), in kilometres.
const BOX_SLACK_KM = 1e-6;
// (Each look among the filed bands for those under a new one marks those it has asked: claim.)
let looks = 0;
// How much farther than its breadth a band's box is taken to reach, in degrees, asked whether it reaches a region.
const BOX_SLACK_DEGREES = 1e-7;
// The box of some shapes as the atlas keeps them: [west, south, east, north].
const boxOfShapes = (shapes) => {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const shape of shapes) {
    if (shape.west < west) west = shape.west;
    if (shape.east > east) east = shape.east;
    if (shape.south < south) south = shape.south;
    if (shape.north > north) north = shape.north;
  }
  return [west, south, east, north];
};
// Of a region held in parts, so many places deep inside each holder's ground are written (`spots`).
export const SPOTS_MOST = 4;

// The ground of a world: its base (who holds each region in the records) with
// the bands and fills taken on it.
//   holders   who holds each region in the records (parties.js holdersOf)
//   stored    { clock, claims } as a world keeps them (state.js): the day the
//             engine has reached in all, and each region's bands and fills,
//             oldest first: a band as [owner, lngA, latA, lngB, latB, km, day],
//             a fill as FILL above, a part as PART, a day's taking as DAY
//             `daily`: the ground of a war's run (run.js), laid down each
//             evening (layDown) and keeping what it lets go (`gone`); a copy
//             of it trying a plan is not
//             `resume`: the ground as a checkpoint of it left it (`checkpoint`, copied for this ground alone): it
//             goes on from there, its claims not read again
export const createGround = (atlas, holders, stored = {}) => {
  const { flat } = atlas.measure;
  const daily = stored?.daily === true;
  const resume = stored?.resume ?? null;
  const lists = new Map();
  const versions = new Map();
  const measured = new Map();
  // (`stored.marks`: what a ground this one is a copy of had measured already, and the holder in the records each
  // region had then: what was measured holds while that holder does.)
  const marked = new Map();
  const markedBase = new Map();
  if (stored?.marks instanceof Map) {
    for (const [region, mark] of stored.marks) {
      if (!Array.isArray(mark?.names)) continue;
      marked.set(region, [...mark.names]);
      markedBase.set(region, mark.base);
    }
  }
  const touched = new Set();
  let clock = Math.max(0, Math.round(Number(resume ? resume.clock : stored?.clock) || 0));
  // (The day this ground was read on: what was laid before it is what the run was handed.)
  const begun = resume ? resume.begun : clock;
  // The regions with strokes laid since they were last laid down (layDown), and of a war's run, what it let go of
  // each region's ground: [{ to, base, rows: [[since, row], ...] }], each the region's rows as they stood when they
  // went, each with the day it had stood as it was since.
  const freshIn = new Set();
  // Of each region, who laid strokes on it each day they were laid down: [{ t, names }] (laidSince). Kept while its
  // ground is, as the strokes were before they were laid down.
  const laidBy = new Map();
  const gone = new Map();

  const touch = (region) => {
    versions.set(region, (versions.get(region) ?? 0) + 1);
    touched.add(region);
  };
  // A difference of longitudes the short way round.
  const across = (degrees) => (flat ? degrees : degrees > 180 ? degrees - 360 : degrees < -180 ? degrees + 360 : degrees);
  // A longitude in a region's own turn of the world. A region drawn across the date line has shapes that go on past
  // 180 (or -180: atlas.js), and its places are kept in the map's own turn, -180 up to 180, some on each side of the
  // line: its ground is traced in one turn, about the middle of its box, and every place asked of an outline is asked
  // in that turn. (Traced from places on both sides of the line, its ground was traced twice over, once in each turn,
  // and read so it held nothing between its places: lost the evening it was laid down.) Any other region's turn is the
  // map's own, as its places are, and nothing is changed.
  const turnOf = (region) => {
    const record = atlas.regions[region];
    if (record.turnAt === undefined) {
      if (!record.box) record.box = boxOfShapes(record.shapes);
      record.turnAt = flat || (record.box[0] >= -180 && record.box[2] <= 180) ? null : (record.box[0] + record.box[2]) / 2;
    }
    return record.turnAt;
  };
  const inTurn = (region, lng) => {
    const at = turnOf(region);
    return at === null ? lng : unwrapLng(lng, at);
  };
  // Places [[lng, lat], ...] in a region's own turn of the world.
  const allInTurn = (region, places) => (turnOf(region) === null ? places : places.map(([lng, lat]) => [inTurn(region, lng), lat]));
  // How far a place is from the stretch between two others, all in kilometres from one corner.
  const offStretch = (px, py, ax, ay, bx, by) => {
    const ex = bx - ax;
    const ey = by - ay;
    const length = ex * ex + ey * ey;
    let share = length > 0 ? ((px - ax) * ex + (py - ay) * ey) / length : 0;
    if (share < 0) share = 0;
    else if (share > 1) share = 1;
    const dx = px - (ax + ex * share);
    const dy = py - (ay + ey * share);
    return Math.sqrt(dx * dx + dy * dy);
  };
  // A band's corners in kilometres from its first, on the region's own scale: [x, y, x, y...]. With them, the
  // box it lies in (in kilometres from its first corner, its breadth added): a place outside the box is not
  // under the band, and most places asked about are outside most bands.
  const cornersOf = (band, region) => {
    if (band.corners) return band.corners;
    const { kx, ky } = atlas.regions[region];
    const corners = [0, 0, across(band.bx - band.ax) * kx, (band.by - band.ay) * ky];
    for (let at = 0; band.more && at < band.more.length; at += 2) corners.push(across(band.more[at] - band.ax) * kx, (band.more[at + 1] - band.ay) * ky);
    let west = 0;
    let east = 0;
    let south = 0;
    let north = 0;
    for (let at = 2; at < corners.length; at += 2) {
      if (corners[at] < west) west = corners[at];
      if (corners[at] > east) east = corners[at];
      if (corners[at + 1] < south) south = corners[at + 1];
      if (corners[at + 1] > north) north = corners[at + 1];
    }
    band.west = west - band.r;
    band.east = east + band.r;
    band.south = south - band.r;
    band.north = north + band.r;
    band.corners = corners;
    return corners;
  };
  // Whether a place is under a band: within its breadth of what it covers.
  const under = (band, region, lng, lat) => {
    const corners = cornersOf(band, region);
    const { kx, ky } = atlas.regions[region];
    const px = across(lng - band.ax) * kx;
    const py = (lat - band.ay) * ky;
    if (px < band.west || px > band.east || py < band.south || py > band.north) return false;
    return (corners.length === 4 ? offStretch(px, py, 0, 0, corners[2], corners[3]) : offBand(band, region, lng, lat)) <= band.r;
  };
  // How far a place is from what a band covers before its breadth is added (0 inside it), in kilometres, on
  // the region's own scale: from the way between its two ends, or from the shape its corners make (which
  // bulges nowhere inward: taking.js lays them so).
  const offBand = (band, region, lng, lat) => {
    const { kx, ky } = atlas.regions[region];
    const px = across(lng - band.ax) * kx;
    const py = (lat - band.ay) * ky;
    const corners = cornersOf(band, region);
    if (corners.length === 4) return offStretch(px, py, 0, 0, corners[2], corners[3]);
    let least = Infinity;
    let left = 0;
    let right = 0;
    for (let at = 0; at < corners.length; at += 2) {
      const ax = corners[at];
      const ay = corners[at + 1];
      const bx = corners[(at + 2) % corners.length];
      const by = corners[(at + 3) % corners.length];
      const turn = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      if (turn > 0) left += 1;
      else if (turn < 0) right += 1;
      const km = offStretch(px, py, ax, ay, bx, by);
      if (km < least) least = km;
    }
    // (Inside it: to one side of every edge of it. Corners that have fallen into one line make no inside.)
    return left * 2 === corners.length || right * 2 === corners.length ? 0 : least;
  };

  // The places a region is measured at, filed by squares a spacing across (kept with the region, as it never
  // changes): the one nearest a point is looked for only round it.
  const placesFiled = (region) => {
    const record = atlas.regions[region];
    if (record.placesFiled) return record.placesFiled;
    const places = samplesOf(atlas, region);
    const count = places.length / 2;
    const spacing = Math.sqrt(record.areaKm2 / Math.max(1, count)) || 1;
    const ox = places[0];
    const oy = places[1];
    const filed = new Map();
    for (let at = 0; at < count; at += 1) {
      const key = `${Math.floor((across(places[at * 2] - ox) * record.kx) / spacing)}|${Math.floor(((places[at * 2 + 1] - oy) * record.ky) / spacing)}`;
      const bucket = filed.get(key);
      if (bucket) bucket.push(at);
      else filed.set(key, [at]);
    }
    record.placesFiled = { places, spacing, ox, oy, filed };
    return record.placesFiled;
  };
  // The place of a region nearest a point, of those a test says yes to (any, with none given): its index in
  // samplesOf, or -1 where there is none within PLACE_NEAR_STEPS spacings of it.
  const placeNear = (region, lng, lat, wanted = null) => {
    const { places, spacing, ox, oy, filed } = placesFiled(region);
    const { kx, ky } = atlas.regions[region];
    const px = across(lng - ox) * kx;
    const py = (lat - oy) * ky;
    const cx = Math.floor(px / spacing);
    const cy = Math.floor(py / spacing);
    let best = -1;
    let least = Infinity;
    for (let ring = 0; ring <= PLACE_NEAR_STEPS; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (let dy = -ring; dy <= ring; dy += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          for (const at of filed.get(`${cx + dx}|${cy + dy}`) ?? []) {
            if (wanted && !wanted(at)) continue;
            const x = across(places[at * 2] - ox) * kx - px;
            const y = (places[at * 2 + 1] - oy) * ky - py;
            const far = x * x + y * y;
            if (far < least || (far === least && at < best)) {
              least = far;
              best = at;
            }
          }
        }
      }
      // (Whatever lies in the next ring of squares out is at least this ring's breadth away.)
      if (best >= 0 && ring * spacing >= Math.sqrt(least)) break;
    }
    return best;
  };

  // A fill read from a world's row (FILL): its places found again among the region's own.
  const readFill = (region, row) => {
    const owner = clean(row?.[0]);
    const fromNames = list(row?.[3]).map(clean).filter(Boolean);
    const at = list(row?.[4]).map(Number);
    const places = new Set();
    for (let index = 0; index + 1 < at.length; index += 2) {
      if (!Number.isFinite(at[index]) || !Number.isFinite(at[index + 1])) continue;
      const place = placeNear(region, at[index], at[index + 1]);
      if (place >= 0) places.add(place);
    }
    const shape = Array.isArray(row?.[5]) && row[5].length > 0 ? row[5] : null;
    // (Narrow ground may hold none of the region's places: its outline holds it.)
    if (!owner || fromNames.length === 0 || (places.size === 0 && !shape)) return null;
    return { fill: true, o: owner, key: nameKey(owner), t: Math.max(0, Math.round(Number(row?.[2]) || 0)), from: new Set(fromNames.map(nameKey)), fromNames, places, at, shape, inside: null, rivals: null };
  };

  // A part read from a world's row (PART).
  const readPart = (row) => {
    const owner = clean(row?.[0]);
    if (!owner || !Array.isArray(row?.[3]) || row[3].length === 0) return null;
    return { part: true, o: owner, key: nameKey(owner), t: Math.max(0, Math.round(Number(row?.[2]) || 0)), shape: row[3], inside: null };
  };

  // A day's taking read from a world's row (DAY): the places of the region it holds are those inside its outline,
  // but for those it names (`odd`), the other way about.
  // (What is read of one is read once for every ground made from the same rows: a commander's copies of the war are
  // made from the war's every morning, DAYS_READ.)
  const readDay = (region, row) => {
    const owner = clean(row?.[0]);
    const packed = Array.isArray(row?.[3]) ? row[3] : [];
    const record = atlas.regions[region];
    const read = DAYS_READ.get(packed);
    const kept = read?.region === record && read.oddText === list(row?.[4]).join(",") ? read : null;
    const shape = kept ? kept.shape : unpackOutline(packed);
    const places = samplesOf(atlas, region);
    const odd = kept ? kept.odd : [...new Set(list(row?.[4]).map(Number).filter((place) => Number.isInteger(place) && place >= 0 && place < places.length / 2))].sort((one, other) => one - other);
    if (!owner || (shape.length === 0 && odd.length === 0)) return null;
    let made = kept;
    if (!made) {
      const inside = shape.length > 0 ? insideOutline(shape) : () => false;
      const held = new Set();
      for (let place = 0; place < places.length / 2; place += 1) if (inside(inTurn(region, places[place * 2]), places[place * 2 + 1])) held.add(place);
      for (const place of odd) {
        if (held.has(place)) held.delete(place);
        else held.add(place);
      }
      made = { region: record, oddText: odd.join(","), shape, inside, held, odd, cells: null };
      if (packed.length > 0) DAYS_READ.set(packed, made);
    }
    const ways = unpackWays(list(row?.[5]));
    return { day: true, o: owner, key: nameKey(owner), t: Math.max(0, Math.round(Number(row?.[2]) || 0)), shape: made.shape, inside: made.inside, held: made.held, odd: made.odd, ways, cells: made.cells, read: made, packed };
  };

  const bases = stored?.bases && typeof stored.bases === "object" ? stored.bases : null;
  for (const [id, rows] of Object.entries(!resume && stored?.claims && typeof stored.claims === "object" ? stored.claims : {})) {
    const region = atlas.indexOf.get(id);
    if (region === undefined) continue;
    // (Handed over whole in the records since its ground was laid: all of it is its new holder's.)
    if (bases && typeof bases[id] === "string" && nameKey(bases[id]) !== nameKey(holders.holder(region))) continue;
    const bands = [];
    for (const row of list(rows)) {
      if (row?.[1] === PART) {
        const made = readPart(row);
        if (made) bands.push(made);
        continue;
      }
      if (row?.[1] === DAY) {
        const made = readDay(region, row);
        if (made) bands.push(made);
        continue;
      }
      if (row?.[1] === FILL) {
        const made = readFill(region, row);
        if (made) bands.push(made);
        continue;
      }
      const owner = clean(row?.[0]);
      const numbers = list(row).slice(1, 7).map(Number);
      if (!owner || numbers.length < 6 || !numbers.every(Number.isFinite) || !(numbers[4] > 0)) continue;
      // (A band with more than two corners: those after the first two follow its day.)
      const more = list(row).slice(7).map(Number);
      bands.push({ o: owner, key: nameKey(owner), ax: numbers[0], ay: numbers[1], bx: numbers[2], by: numbers[3], r: numbers[4], t: numbers[5], more: more.length >= 2 && more.length % 2 === 0 && more.every(Number.isFinite) ? more : null });
    }
    // (Each as it was laid: it has stood as it is since its day.)
    for (const made of bands) made.since = made.t;
    if (bands.length > 0) lists.set(region, bands);
  }

  // A region's records filed by squares FILE_KM across, so that a place is asked only of what may lie on it (asked of
  // every record, newest first, a war fought hard was most of its time asking, 2026-11-18): { records, region, plain,
  // at(lng, lat) => the bands that may lie on a place, oldest first, wide: its fills and parts, oldest first,
  // add(record), remove(bands), within(band) }. A band is filed under every square its box meets; a fill or part may
  // hold any place of the region. Each record carries its turn in the region's list (`seq`), oldest first, and what
  // lay on a place before a record is what is filed of an earlier turn.
  // Kept with the region's list as long as it is that list, and kept so as bands are laid and let go and fills fall
  // (claim, fill): filed again from nothing whenever a band had been laid since, a day in a region of thousands of
  // bands was mostly filing them again, and a commander's copies of the war, four days each, did so all the more
  // (the owner's month in Mexico, 2026-11-28).
  // (`was`: the filing as a checkpoint kept it, { squares, wide, turn }: the same squares in the same order, not filed
  // again.)
  const fileRecords = (records, region, was = null) => {
    const record = atlas.regions[region];
    const { kx, ky } = record;
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const shape of record.shapes) {
      if (shape.west < west) west = shape.west;
      if (shape.east > east) east = shape.east;
      if (shape.south < south) south = shape.south;
      if (shape.north > north) north = shape.north;
    }
    const cols = Math.max(1, Math.ceil(((east - west) * kx) / FILE_KM));
    const rows = Math.max(1, Math.ceil(((north - south) * ky) / FILE_KM));
    const colAt = (km) => Math.max(0, Math.min(cols - 1, Math.floor(km / FILE_KM)));
    const rowAt = (km) => Math.max(0, Math.min(rows - 1, Math.floor(km / FILE_KM)));
    const squares = was ? was.squares : Array.from({ length: cols * rows }, () => []);
    const wide = was ? was.wide : [];
    let turn = was ? was.turn : 0;
    // (The squares a band's box meets.)
    const boxOf = (band) => {
      cornersOf(band, region);
      const x = across(band.ax - west) * kx;
      const y = (band.ay - south) * ky;
      return [colAt(x + band.west), colAt(x + band.east), rowAt(y + band.south), rowAt(y + band.north)];
    };
    // (The squares a day's taking may hold a place of: those its outline's edges go through, those whose middle lies
    // inside it, and those of the region's places it holds. Kept with it, the region's squares being the same for
    // every list of its records.)
    const cellsOf = (made) => {
      if (made.cells) return made.cells;
      const found = new Set();
      const cellAt = (lng, lat) => rowAt((lat - south) * ky) * cols + colAt(across(lng - west) * kx);
      let low = Infinity;
      let high = -Infinity;
      for (const polygon of made.shape) {
        for (const ring of polygon) {
          for (let at = 1; at < ring.length; at += 1) {
            // (Along each edge, every half a square: an edge from one square to one beside it across a corner goes
            // through one of the two others.)
            const ax = across(ring[at - 1][0] - west) * kx;
            const ay = (ring[at - 1][1] - south) * ky;
            const bx = ax + across(ring[at][0] - ring[at - 1][0]) * kx;
            const by = (ring[at][1] - south) * ky;
            const pieces = Math.max(1, Math.ceil(Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay)) / (FILE_KM / 2)));
            let pcol = colAt(ax);
            let prow = rowAt(ay);
            for (let piece = 0; piece <= pieces; piece += 1) {
              const col = colAt(ax + ((bx - ax) * piece) / pieces);
              const row = rowAt(ay + ((by - ay) * piece) / pieces);
              found.add(row * cols + col);
              if (pcol !== col && prow !== row) {
                found.add(prow * cols + col);
                found.add(row * cols + pcol);
              }
              if (row < low) low = row;
              if (row > high) high = row;
              pcol = col;
              prow = row;
            }
          }
        }
      }
      // (And those wholly inside it: along the middle of each row of squares, between each two edges it crosses.)
      for (let row = low; row <= high; row += 1) {
        const y = (row + 0.5) * FILE_KM;
        const xs = [];
        for (const polygon of made.shape) {
          for (const ring of polygon) {
            for (let at = 1; at < ring.length; at += 1) {
              const ay = (ring[at - 1][1] - south) * ky;
              const by = (ring[at][1] - south) * ky;
              if ((ay > y) === (by > y)) continue;
              const ax = across(ring[at - 1][0] - west) * kx;
              const bx = ax + across(ring[at][0] - ring[at - 1][0]) * kx;
              xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
            }
          }
        }
        xs.sort((one, other) => one - other);
        for (let at = 0; at + 1 < xs.length; at += 2) for (let col = colAt(xs[at]); col <= colAt(xs[at + 1]); col += 1) found.add(row * cols + col);
      }
      const places = samplesOf(atlas, region);
      for (const place of made.held) found.add(cellAt(places[place * 2], places[place * 2 + 1]));
      made.cells = [...found].sort((one, other) => one - other);
      if (made.read) made.read.cells = made.cells;
      return made.cells;
    };
    const add = (made) => {
      made.seq = turn;
      turn += 1;
      if (made.fill || made.part) {
        wide.push(made);
        return;
      }
      if (made.day) {
        for (const square of cellsOf(made)) squares[square].push(made);
        return;
      }
      const [c0, c1, r0, r1] = boxOf(made);
      for (let row = r0; row <= r1; row += 1) for (let col = c0; col <= c1; col += 1) squares[row * cols + col].push(made);
    };
    if (!was) for (const made of records) add(made);
    return {
      records,
      region,
      wide,
      // (What a checkpoint keeps of the filing.)
      kept: () => ({ squares, wide, turn }),
      // (Whether the region lies within one turn of the world, where boxes measured from different corners agree.)
      plain: flat || (west >= -180 && east <= 180),
      at: (lng, lat) => squares[rowAt((lat - south) * ky) * cols + colAt(across(lng - west) * kx)],
      add,
      // Bands let go (a Set of them), out of every square they were filed under.
      remove: (gone) => {
        for (const band of gone) {
          const [c0, c1, r0, r1] = boxOf(band);
          for (let row = r0; row <= r1; row += 1) {
            for (let col = c0; col <= c1; col += 1) {
              const square = squares[row * cols + col];
              const at = square.indexOf(band);
              if (at >= 0) square.splice(at, 1);
            }
          }
        }
      },
      // The bands filed under the squares a band's box meets whose own boxes lie inside its box, each once (no day's
      // taking: its strokes are laid down already): every band
      // it may lie over wholly (claim), as each corner of one is no farther from it than its breadth less the other's.
      within: (band) => {
        const [c0, c1, r0, r1] = boxOf(band);
        const x = across(band.ax - west) * kx;
        const y = (band.ay - south) * ky;
        const [bw, be, bs, bn] = [x + band.west - BOX_SLACK_KM, x + band.east + BOX_SLACK_KM, y + band.south - BOX_SLACK_KM, y + band.north + BOX_SLACK_KM];
        looks += 1;
        const found = [];
        for (let row = r0; row <= r1; row += 1) {
          for (let col = c0; col <= c1; col += 1) {
            for (const other of squares[row * cols + col]) {
              if (other.looked === looks || other.day) continue;
              other.looked = looks;
              const ox = across(other.ax - west) * kx;
              const oy = (other.ay - south) * ky;
              if (ox + other.west >= bw && ox + other.east <= be && oy + other.south >= bs && oy + other.north <= bn) found.push(other);
            }
          }
        }
        return found;
      },
    };
  };
  // A region's records filed (fileRecords), for as long as its list is the same list.
  const filedNow = new Map();
  const filedFor = (region, records = lists.get(region)) => {
    const kept = filedNow.get(region);
    if (kept && kept.records === records) return kept;
    const filed = fileRecords(records, region);
    filedNow.set(region, filed);
    return filed;
  };
  // (A region's filing, where one is kept for its list now: what is laid on it is filed as it is laid.)
  const filedIfKept = (region, records) => {
    const kept = filedNow.get(region);
    return kept && kept.records === records ? kept : null;
  };
  // The places a fill's side held just before it that it did not take (outside the ring): kept with it once known.
  const rivalsOf = (filed, made) => {
    if (made.rivals) return made.rivals;
    const { region } = filed;
    const places = samplesOf(atlas, region);
    const rivals = new Set();
    for (let place = 0; place < places.length / 2; place += 1) {
      if (made.places.has(place)) continue;
      if (made.from.has(nameKey(holderAmong(filed, made.seq - 1, places[place * 2], places[place * 2 + 1], place)))) rivals.add(place);
    }
    made.rivals = rivals;
    return rivals;
  };
  // The holder in the records a region's filed records lie over: its holder now, or, of records kept as a region was
  // let go (keepGone), the one they were laid over (`base`).
  const baseOf = (filed) => filed.base ?? holders.holder(filed.region);
  // What holds a place, of what lies on a region up to a turn of its list (`upTo`, a record's `seq`): the newest band
  // over it, fill or day's taking that holds it, or part it lies in; null where none does (the region's holder in the
  // records holds it). `near` is the place's index where it is one of the region's own places (-1 where it is not).
  // Only what may lie on the place is asked (filedFor), newest first: the bands and days' takings filed under its
  // square and the region's fills and parts, in their turns.
  const deciderAmong = (filed, upTo, lng, lat, near) => {
    const { region, wide } = filed;
    const some = filed.at(lng, lat);
    // (Its outlines are asked in the region's own turn of the world.)
    const x = inTurn(region, lng);
    let one = some.length - 1;
    let other = wide.length - 1;
    while (one >= 0 && some[one].seq > upTo) one -= 1;
    while (other >= 0 && wide[other].seq > upTo) other -= 1;
    while (one >= 0 || other >= 0) {
      let record;
      if (other < 0 || (one >= 0 && some[one].seq > wide[other].seq)) {
        record = some[one];
        one -= 1;
        // A day's taking holds the region's places it was laid down holding, and between them what lies within its
        // outline.
        if (record.day) {
          if (near >= 0 ? record.held.has(near) : record.inside(x, lat)) return record;
          continue;
        }
        if (!under(record, region, lng, lat)) continue;
        // A band holds what it covers; one laid knowing whose it takes (`from`: claim), only what was theirs just
        // before it. What lies under it of anybody else's is theirs still.
        if (!record.from) return record;
        const before = deciderAmong(filed, record.seq - 1, lng, lat, near);
        return record.from.has(before ? before.key : nameKey(baseOf(filed))) ? record : before;
      }
      record = wide[other];
      other -= 1;
      if (record.part) {
        if (!record.inside) record.inside = insideOutline(record.shape);
        if (record.inside(x, lat)) return record;
        continue;
      }
      // A fill holds one of the places it took, where that was its side's just before it, and no other place of
      // the region's own...
      if (near >= 0) {
        if (!record.places.has(near)) continue;
        const before = deciderAmong(filed, record.seq - 1, lng, lat, near);
        return record.from.has(nameKey(before ? before.o : baseOf(filed))) ? record : before;
      }
      // ...and between them, a place that was its side's just before it and lies within its outline, where it was
      // traced (traceFill: the ground its places were joined to, which the ring enclosed); where it never was (a
      // copy trying a plan, the arena), one that lies nearer the places it took than any other its side held.
      // (Outside its outline it holds nothing, and what holds the place is what held it before: asked on.)
      if (Array.isArray(record.shape)) {
        if (!record.inside) record.inside = insideOutline(record.shape);
        if (!record.inside(x, lat)) continue;
        const before = deciderAmong(filed, record.seq - 1, lng, lat, near);
        return record.from.has(nameKey(before ? before.o : baseOf(filed))) ? record : before;
      }
      const before = deciderAmong(filed, record.seq - 1, lng, lat, near);
      if (!record.from.has(nameKey(before ? before.o : baseOf(filed)))) return before;
      const rivals = rivalsOf(filed, record);
      const nearest = placeNear(region, lng, lat, (place) => record.places.has(place) || rivals.has(place));
      return nearest >= 0 && record.places.has(nearest) ? record : before;
    }
    return null;
  };
  // Who holds a place, of what lies on a region up to a turn of its list: what holds it (deciderAmong), else the
  // region's holder in the records.
  const holderAmong = (filed, upTo, lng, lat, near) => {
    const record = deciderAmong(filed, upTo, lng, lat, near);
    return record ? record.o : baseOf(filed);
  };
  // Who holds a place: the newest band over it or fill that holds it, else the region's holder in the records.
  // "" in the sea. `region` is the place's region where the caller already knows it.
  const holderAt = (lng, lat, region = atlas.regionAt(lng, lat)) => {
    if (region < 0) return "";
    const records = lists.get(region);
    return records ? holderAmong(filedFor(region, records), Infinity, lng, lat, -1) : holders.holder(region);
  };
  // Who holds one of the places a region is measured at (its index in samplesOf).
  const holderOfPlace = (region, place, places = samplesOf(atlas, region)) => {
    const records = lists.get(region);
    return records ? holderAmong(filedFor(region, records), Infinity, places[place * 2], places[place * 2 + 1], place) : holders.holder(region);
  };

  // How much of a region each holder has: Map of a holder's name as it is
  // compared -> { owner, share }, the shares adding up to 1. Measured again only when its ground has changed.
  const measure = (region) => {
    const version = versions.get(region) ?? 0;
    const base = holders.holder(region);
    const kept = measured.get(region);
    if (kept && kept.version === version && kept.base === base) return kept;
    const shares = new Map();
    const bands = lists.get(region);
    // Who holds each of its places, in the order of samplesOf (null where no band lies on it: all its holder's).
    // They are kept as bands are laid (`claim` marks the places a new band covers: the newest holds them), so
    // that a region is asked place by place of all its bands only the first time, and after bands were let go.
    let names = null;
    if (!bands) shares.set(nameKey(base), { owner: base, share: 1 });
    else {
      const places = samplesOf(atlas, region);
      const each = 2 / places.length;
      names = marked.get(region);
      if (!names || markedBase.get(region) !== base) {
        names = new Array(places.length / 2);
        for (let at = 0; at < places.length / 2; at += 1) names[at] = holderOfPlace(region, at, places);
        marked.set(region, names);
        markedBase.set(region, base);
      }
      for (const holder of names) {
        const key = nameKey(holder);
        const entry = shares.get(key);
        if (entry) entry.share += each;
        else shares.set(key, { owner: holder, share: each });
      }
    }
    const made = { version, base, shares, names };
    measured.set(region, made);
    return made;
  };
  const sharesOf = (region) => measure(region).shares;
  // The share of a region held by those a test says yes to.
  const shareOf = (region, wanted) => {
    let total = 0;
    for (const entry of sharesOf(region).values()) if (wanted(entry.owner)) total += entry.share;
    return total;
  };
  // The places of a region (as samplesOf gives them, two numbers each) that those a test says yes to do NOT hold.
  const openPlaces = (region, wanted) => {
    const places = samplesOf(atlas, region);
    const open = [];
    for (let at = 0; at < places.length; at += 2) if (!wanted(holderOfPlace(region, at / 2, places))) open.push(places[at], places[at + 1]);
    return open;
  };

  // The nearest place of a region, of those it is measured at, held by those a test says yes to and no
  // farther from a place than `within` kilometres: { at: [lng, lat], km }, or null.
  const nearestHeld = (region, lng, lat, wanted, within) => {
    const { kx, ky } = atlas.regions[region];
    const places = samplesOf(atlas, region);
    let best = null;
    let least = within;
    for (let at = 0; at < places.length; at += 2) {
      const dx = across(places[at] - lng) * kx;
      const dy = (places[at + 1] - lat) * ky;
      const km = Math.sqrt(dx * dx + dy * dy);
      if (km > least || !wanted(holderOfPlace(region, at / 2, places))) continue;
      least = km;
      best = { at: [places[at], places[at + 1]], km };
    }
    return best;
  };

  // Whether a region's outline comes within a band's breadth of what it covers: the band's brush lies over the
  // border into the region. Asked along the outline every half of the breadth (a kilometre at most), of the
  // stretches of it that lie near the band.
  const outlineNear = (region, band, km) => {
    const record = atlas.regions[region];
    const { kx, ky } = record;
    const xs = [band.ax, band.bx];
    const ys = [band.ay, band.by];
    for (let at = 0; band.more && at < band.more.length; at += 2) {
      xs.push(band.ax + across(band.more[at] - band.ax));
      ys.push(band.more[at + 1]);
    }
    const west = Math.min(...xs) - km / kx;
    const east = Math.max(...xs) + km / kx;
    const south = Math.min(...ys) - km / ky;
    const north = Math.max(...ys) + km / ky;
    const step = Math.min(1, km / 2);
    for (const shape of record.shapes) {
      for (const { xs: lngs, ys: lats } of shape.rings) {
        for (let at = 0; at < lngs.length; at += 1) {
          const ax = band.ax + across(lngs[at] - band.ax);
          const ay = lats[at];
          const bx = ax + across(lngs[(at + 1) % lngs.length] - lngs[at]);
          const by = lats[(at + 1) % lats.length];
          if ((ax < west && bx < west) || (ax > east && bx > east) || (ay < south && by < south) || (ay > north && by > north)) continue;
          const ex = (bx - ax) * kx;
          const ey = (by - ay) * ky;
          const pieces = Math.max(1, Math.ceil(Math.sqrt(ex * ex + ey * ey) / step));
          for (let piece = 0; piece <= pieces; piece += 1) if (offBand(band, region, ax + ((bx - ax) * piece) / pieces, ay + ((by - ay) * piece) / pieces) <= km) return true;
        }
      }
    }
    return false;
  };
  // Whether a band from one place to another (or, with `more`, over the shape those corners make with them),
  // so many kilometres to each side, would cover any of a region: its own way goes through the region, it
  // reaches one of the places the region is measured at, or its brush lies over the region's border. (A narrow
  // band, as a part of a formation paints, may lie between those places: its way says where it is. And a band
  // laid along a border paints both sides of it, never the one and not the other.)
  const reaches = (region, from, to, km, more = null) => {
    const record = atlas.regions[region];
    const { kx, ky } = record;
    const dx = across(to[0] - from[0]);
    const dy = to[1] - from[1];
    // (A band whose box, its breadth round its corners, does not meet the region's box covers none of it: its way does
    // not go through it, no place of it is within its breadth, nor is its outline. Asked only where the two lie within
    // one turn of the world, where both boxes are measured alike.)
    if (!record.box) record.box = boxOfShapes(record.shapes);
    const lngs = [from[0], from[0] + dx];
    const lats = [from[1], to[1]];
    for (let at = 0; more && at < more.length; at += 2) {
      lngs.push(more[at], from[0] + across(more[at] - from[0]));
      lats.push(more[at + 1]);
    }
    const [west, south, east, north] = record.box;
    if (flat || (west >= -180 && east <= 180 && lngs.every((lng) => lng >= -180 && lng <= 180))) {
      const padX = km / kx + BOX_SLACK_DEGREES;
      const padY = km / ky + BOX_SLACK_DEGREES;
      if (Math.max(...lngs) + padX < west || Math.min(...lngs) - padX > east || Math.max(...lats) + padY < south || Math.min(...lats) - padY > north) return false;
    }
    const length = Math.sqrt(dx * kx * dx * kx + dy * ky * dy * ky);
    const pieces = Math.min(64, Math.max(1, Math.ceil(length / Math.max(1, km))));
    for (let piece = 0; piece <= pieces; piece += 1) if (inRegion(atlas, region, from[0] + (dx * piece) / pieces, from[1] + (dy * piece) / pieces)) return true;
    for (let at = 0; more && at < more.length; at += 2) if (inRegion(atlas, region, more[at], more[at + 1])) return true;
    const band = { ax: from[0], ay: from[1], bx: to[0], by: to[1], more };
    const places = samplesOf(atlas, region);
    for (let at = 0; at < places.length; at += 2) if (offBand(band, region, places[at], places[at + 1]) <= km) return true;
    return outlineNear(region, band, km);
  };

  // A region's records past CLAIMS_PER_REGION_MOST folded into what they come to: the ground each holder but its
  // holder in the records has of it now, as a part traced at its edge (as a settled region keeps it: trace), with
  // the newest record laid over them. Armies four times the size lay four times the bands, and the oldest were let
  // go past the most kept, with the ground they held: here nothing taken is forgotten for there being much of it,
  // and a place of the region is asked of a few records again, not of thousands. (A copy of the war trying a plan:
  // the war's own run lays its strokes down each evening instead, and folds nothing of its own, `crowded`.)
  const fold = (region) => {
    const records = lists.get(region);
    if (!records || records.length === 0) return;
    const holder = nameKey(holders.holder(region));
    // (Everyone holding any of it: ground between its places too, presentIn.)
    const owners = presentIn(region).filter((entry) => nameKey(entry.owner) !== holder).map((entry) => entry.owner);
    const parts = owners.map((owner) => ({ owner, shape: trace(region, owner) }))
      .filter((part) => part.shape.length > 0)
      .map((part) => ({ part: true, o: part.owner, key: nameKey(part.owner), t: clock, since: clock, shape: part.shape, inside: null }));
    lists.set(region, [...parts, records[records.length - 1]]);
    marked.delete(region);
    touch(region);
  };
  // Of a war's run, a region past CLAIMS_PER_REGION_MOST: its strokes laid since it was last laid down are laid down
  // now (layDownRegion), once a day, or again the same day where they alone are past half the most. Where it is still
  // past the most (rows of days, not strokes), its oldest days of the run are laid down together as what they came to
  // (foldRange), down to half the most: the map plays them as one. Laid down at every band past the most, a region
  // with more than the most rows of days laid each band down by itself, a trace a band, and never came under it.
  const laidOn = new Map();
  const crowded = (region) => {
    if (!daily) {
      fold(region);
      return;
    }
    const records = lists.get(region);
    let fresh = 0;
    for (let at = records.length - 1; at >= 0 && records[at].fresh; at -= 1) fresh += 1;
    if (laidOn.get(region) !== clock || fresh > CLAIMS_PER_REGION_MOST / 2) layDownRegion(region);
    if ((lists.get(region)?.length ?? 0) > CLAIMS_PER_REGION_MOST) thin(region, CLAIMS_PER_REGION_MOST / 2);
  };

  // How many numbers a world writes of a record (a day's taking's outline, odd places and ways; a part's corners; a
  // fill's places, names and outline; a band's ends and corners): what it costs to keep (keepWithin). Kept with it.
  const pointsOf = (shape) => {
    let count = 0;
    for (const polygon of Array.isArray(shape) ? shape : []) for (const ring of Array.isArray(polygon) ? polygon : []) count += Array.isArray(ring) ? ring.length : 0;
    return count;
  };
  const costOf = (made) => {
    if (made.cost === undefined) {
      if (made.day) {
        let numbers = 0;
        for (const polygon of made.packed ?? []) for (const ring of polygon) numbers += ring.length;
        made.cost = numbers + made.odd.length + made.ways.length;
      } else if (made.part) made.cost = 2 * pointsOf(made.shape);
      else if (made.fill) made.cost = made.at.length + made.fromNames.length + 2 * pointsOf(made.shape);
      else made.cost = 7 + (made.more?.length ?? 0);
    }
    return made.cost;
  };
  const costOfList = (records) => {
    let total = 0;
    for (const made of records ?? []) total += costOf(made);
    return total;
  };
  // Of a region's records (filed: `filed.records`), those from `from` up to `to` laid down together as what they came
  // to: for each of their owners, a day's taking of its ground within the box its records there lie in (dayTakingOf,
  // as a day's strokes are laid down), dated as the newest of them, over the records under them; of the records from
  // the first, none for the holder in the records (nothing lies under them). What each place is held by is as it was.
  // Returns the region's records with them in their place.
  const foldRange = (region, filed, from, to, base = baseOf(filed)) => {
    const { records } = filed;
    const range = records.slice(from, to);
    const baseKey = nameKey(base);
    const upTo = records[to - 1].seq;
    let t = 0;
    for (const made of range) if (made.t > t) t = made.t;
    const named = new Map();
    for (const made of range) if (!named.has(made.key) && !(from === 0 && made.key === baseKey)) named.set(made.key, made.o);
    const laid = [];
    for (const [key, name] of named) {
      const made = dayTakingOf(region, filed, { upTo, base, key, name, members: range.filter((one) => one.key === key), boxed: true, t });
      if (made) laid.push(made);
    }
    return [...records.slice(0, from), ...laid, ...records.slice(to)];
  };
  // Where a region's records of the run begin and its strokes not yet laid down begin: { handed, first }.
  const runRowsOf = (records) => {
    let handed = 0;
    while (handed < records.length && records[handed].since < begun) handed += 1;
    let first = records.length;
    while (first > handed && records[first - 1].fresh) first -= 1;
    return { handed, first };
  };
  // A region's oldest days of the run laid down together (foldRange), so that it keeps no more than `keep` records,
  // or the oldest half of them; the newest days, the strokes not laid down and what it was handed stay as they are.
  // Whether anything was laid down.
  // (Days of a few holders each laid together may come to as many rows as they were: then all its days of the run are,
  // and where even that is no fewer, nothing is.)
  const thin = (region, keep) => {
    const records = lists.get(region);
    if (!records) return false;
    const { handed, first } = runRowsOf(records);
    const count = first - handed;
    if (count < 2) return false;
    const filed = filedFor(region, records);
    let to = handed + Math.min(count, Math.max(2, records.length > keep ? records.length - keep + 1 : Math.ceil(count / 2)));
    let thinner = foldRange(region, filed, handed, to);
    if (thinner.length >= records.length && to < first) {
      to = first;
      thinner = foldRange(region, filed, handed, to);
    }
    if (thinner.length >= records.length) return false;
    lists.set(region, thinner);
    marked.delete(region);
    return true;
  };
  // What a war's run keeps of the ground within its room (constants.js GROUND_ROOM_*: so much to begin with, so much
  // more each day it has run, and never more than the most), each evening once its strokes are laid down: past it, the
  // regions that keep the most lay their oldest days of the run down together (thin), half of them at a time, the
  // costliest region first, until it is within its room or no region has two days of the run left to lay together.
  // (And what each was handed, past a row a holder, where that is still not enough.) Nothing taken is forgotten; the
  // map plays the days laid together as one.
  const roomOf = (share = 1) => {
    const own = stored?.room;
    const least = Number(own?.least ?? GROUND_ROOM_LEAST);
    const perDay = Number(own?.perDay ?? GROUND_ROOM_PER_DAY);
    const most = Number(own?.most ?? GROUND_ROOM_MOST);
    return share * Math.min(most, least + perDay * Math.max(0, clock - begun + 1));
  };
  const keepWithin = () => {
    const room = roomOf();
    const costs = new Map();
    let total = 0;
    for (const [region, records] of lists) {
      const cost = costOfList(records);
      costs.set(region, cost);
      total += cost;
    }
    if (total <= room) return;
    const done = new Set();
    while (total > room && done.size < costs.size) {
      let costliest = -1;
      for (const [region, cost] of costs) if (!done.has(region) && (costliest < 0 || cost > costs.get(costliest) || (cost === costs.get(costliest) && region < costliest))) costliest = region;
      const region = costliest;
      const records = lists.get(region);
      if (!records || !(thin(region, Infinity) || foldHanded(region, new Set(records.slice(0, runRowsOf(records).handed).map((made) => made.key)).size))) {
        done.add(region);
        continue;
      }
      const cost = costOfList(lists.get(region));
      total += cost - costs.get(region);
      costs.set(region, cost);
    }
  };

  // Of each region, everyone a record laid on it is (a band, fill, part or day's taking): Map of a name as it is
  // compared -> the name, by the list they are in. Kept as records are laid on the list (claim, fill), made again for
  // a new list, and for one whose records were handed to another (handOver). (One let go of the list may be left in
  // it: who may lie under a new band is asked of it, and one more is only asked about.)
  const ownersKept = new Map();
  const ownersOf = (region, records) => {
    let kept = ownersKept.get(region);
    if (!kept || kept.records !== records) {
      const keys = new Map();
      for (const made of records) if (!keys.has(made.key)) keys.set(made.key, made.o);
      kept = { records, keys };
      ownersKept.set(region, kept);
    }
    return kept.keys;
  };
  const ownerLaid = (region, records, made) => {
    const kept = ownersKept.get(region);
    if (kept && kept.records === records && !kept.keys.has(made.key)) kept.keys.set(made.key, made.o);
  };

  // A band taken: from one place to another, so many kilometres to each side
  // (with `more`, a flat list of further corners [lng, lat...] going round: the
  // whole shape those corners make, and so many kilometres beyond it), in each
  // of the regions given (those its taker may take ground in). A band an older
  // one of the same strokes (laid since they were last laid down) lies wholly
  // under takes that one's place.
  // With `takes` ((name) => whether its taker takes ground of that holder's: those it is at war with, taking.js), it
  // takes only theirs. Where a region holds ground of anybody else under it (an ally's, a country's outside the war:
  // owned ground, which nobody takes who is not at war with its owner), it is laid knowing whose it takes (`from`), and
  // what lies under it of anybody else's is theirs still (deciderAmong), as under a fill. Where everyone under it is
  // its taker's enemy or its taker itself, it takes all it covers, and nothing more is asked of it.
  const claim = (owner, from, to, km, regions, more = null, takes = null) => {
    const name = clean(owner);
    if (!name || !(km > 0)) return;
    const band = { o: name, key: nameKey(name), ax: from[0], ay: from[1], bx: to[0], by: to[1], r: km, t: clock, since: clock, fresh: true, more: more && more.length >= 2 ? [...more] : null };
    // (A region nobody holds is anybody's to take.)
    const mayTake = (other) => !other || takes(other);
    for (const region of regions) {
      let bands = lists.get(region);
      if (!bands) {
        // Its own holder's band on ground nobody has taken of it changes nothing.
        if (nameKey(holders.holder(region)) === band.key) continue;
        bands = [];
        lists.set(region, bands);
      }
      // (Wholly under the new one: every corner of it lies inside the new band by more than its own breadth.)
      const fresh = { ...band, corners: null, from: null };
      if (takes) {
        const base = holders.holder(region);
        const beneath = [[nameKey(base), base], ...ownersOf(region, bands)];
        if (beneath.some(([key, other]) => key !== band.key && !mayTake(other))) fresh.from = new Set(beneath.filter(([key, other]) => key !== band.key && mayTake(other)).map(([key]) => key));
      }
      const covered = (older) => {
        if (!(offBand(fresh, region, older.ax, older.ay) + older.r <= band.r && offBand(fresh, region, older.bx, older.by) + older.r <= band.r)) return false;
        for (let at = 0; older.more && at < older.more.length; at += 2) if (!(offBand(fresh, region, older.more[at], older.more[at + 1]) + older.r <= band.r)) return false;
        return true;
      };
      // (A fill is never let go for a band over it: it holds places between the band's edges and the ring's. A band
      // wholly under the new one has its own box inside the new one's, and is filed under a square of it: only those
      // are asked, where the region's bands are filed. Asked of every band of the region, each band laid was as many
      // looks as the region had bands. Only a band of the strokes not yet laid down is let go: one the run was handed
      // is the ground of the days before, which the map plays the run over.)
      const filed = filedIfKept(region, bands);
      const hidden = new Set();
      // (Nor one whose ground the new one does not take.)
      const replaces = (older) => !fresh.from || older.key === fresh.key || fresh.from.has(older.key);
      for (const older of filed?.plain ? filed.within(fresh) : bands) if (older.fresh && !older.fill && replaces(older) && covered(older)) hidden.add(older);
      if (hidden.size > 0) {
        let keep = 0;
        for (const older of bands) if (!hidden.has(older)) bands[keep++] = older;
        bands.length = keep;
        filed?.remove(hidden);
      }
      bands.push(fresh);
      filed?.add(fresh);
      ownerLaid(region, bands, fresh);
      freshIn.add(region);
      // The places of the region it is measured at that the new band covers are its taker's now (those it takes).
      const names = marked.get(region);
      if (names) {
        const places = samplesOf(atlas, region);
        for (let at = 0; at < places.length; at += 2) if (under(fresh, region, places[at], places[at + 1]) && (!fresh.from || fresh.from.has(nameKey(names[at / 2])))) names[at / 2] = fresh.o;
      }
      touch(region);
      if (bands.length > CLAIMS_PER_REGION_MOST) crowded(region);
    }
  };

  // The outline of what a fill holds (outline.js): its side's ground, as it was just before it, joined to the
  // places it took, inside its region. That is the ground the ring enclosed: the strokes round it stop it, and so
  // does ground nearer another place its side held, so that where the ring has a gap too narrow for a place to
  // lie in it, it does not run out through it. Kept with the fill, it is then what the fill holds between its
  // places, and what the map draws.
  // With `starts`, `within` and `areaKm2` (narrow ground: taking.js closeNarrow), it is traced from those places
  // through its side's ground that lies within what was found closed round, and no farther; with `step`, over a
  // net no coarser than that where the ground is small enough (narrow ground narrows to tips, and a sliver may be
  // narrower than the usual net's step, which a coarser net passes between, and leaves: closeNarrow).
  const traceFill = (region, made, { starts = null, within = null, areaKm2 = 0, step = 0 } = {}) => {
    const record = atlas.regions[region];
    const { places, spacing } = placesFiled(region);
    const area = Math.min(record.areaKm2, areaKm2 > 0 ? areaKm2 : 1.5 * (made.places.size + 1) * spacing * spacing);
    const filed = filedFor(region);
    return traceOutline({
      starts: allInTurn(region, starts ?? [...made.places].sort((one, other) => one - other).map((place) => [places[place * 2], places[place * 2 + 1]])),
      holds: (lng, lat) => inRegion(atlas, region, lng, lat)
        && (within ? within(lng, lat) : !made.rivals.has(placeNear(region, lng, lat)))
        && made.from.has(nameKey(holderAmong(filed, made.seq - 1, lng, lat, -1))),
      km: Math.max(step > 0 ? step : TRACE_KM_LEAST, Math.sqrt(area / TRACE_POINTS)),
      kx: record.kx,
      ky: record.ky,
      most: 4 * TRACE_POINTS,
      beyond: (lng, lat) => !inRegion(atlas, region, lng, lat),
    });
  };
  // Ground a ring closed round falls (taking.js fillSurrounded): in a region, the places it took (indices into
  // samplesOf), from those named, to `owner`. What else it holds follows from those places (holderAmong): no
  // shape is made for it. With `outline`, its outline is traced for the map (traceFill) and kept with it. Narrow
  // ground (taking.js closeNarrow) is traced from `starts` within what `within` says was closed round, and may
  // take none of the region's places: its outline is then all it holds.
  // Returns the fill as kept, or null where there is nothing to take.
  const fill = (owner, region, places, fromNames, { outline = false, starts = null, within = null, areaKm2 = 0, step = 0 } = {}) => {
    const name = clean(owner);
    const fromList = [...new Set(list(fromNames).map(clean).filter(Boolean))];
    const all = samplesOf(atlas, region);
    const taken = new Set(list(places).filter((place) => Number.isInteger(place) && place >= 0 && place < all.length / 2));
    const narrow = Boolean(within) && Array.isArray(starts) && starts.length > 0;
    if (!name || fromList.length === 0 || (taken.size === 0 && !narrow)) return null;
    const from = new Set(fromList.map(nameKey));
    // (What its side held of the region just before it, that it did not take: the places beyond the ring.)
    const before = lists.has(region) ? measure(region).names : null;
    const rivals = new Set();
    for (let place = 0; place < all.length / 2; place += 1) {
      if (taken.has(place)) continue;
      if (from.has(nameKey(before ? before[place] : holders.holder(region)))) rivals.add(place);
    }
    const at = [];
    for (const place of [...taken].sort((one, other) => one - other)) at.push(round(all[place * 2], 1e5), round(all[place * 2 + 1], 1e5));
    const made = { fill: true, o: name, key: nameKey(name), t: clock, since: clock, fresh: true, from, fromNames: fromList, places: taken, at, shape: null, inside: null, rivals };
    let records = lists.get(region);
    if (!records) {
      records = [];
      lists.set(region, records);
    }
    // (Filed as the newest of its region's records: what lay there before it is what is filed of earlier turns.)
    filedFor(region, records);
    records.push(made);
    filedFor(region, records).add(made);
    ownerLaid(region, records, made);
    // (Within what a world keeps of an outline: outlineWithin.)
    if (outline || narrow) made.shape = keptOutline(region, traceFill(region, made, narrow ? { starts, within, areaKm2, step } : {}));
    if (taken.size === 0 && !(made.shape?.length > 0)) {
      // (Narrow ground with no outline to hold it by: nothing taken.)
      records.pop();
      filedFor(region, records).wide.pop();
      if (records.length === 0) lists.delete(region);
      return null;
    }
    const names = marked.get(region);
    if (names) for (const place of taken) if (from.has(nameKey(names[place]))) names[place] = name;
    touch(region);
    freshIn.add(region);
    if (records.length > CLAIMS_PER_REGION_MOST) crowded(region);
    return made;
  };

  // One holder's ground in a region as a day's taking (DAY), of what lies on the region up to a turn of its list
  // (`upTo`) over the holder in the records `base`, kept from the rows `members` (that holder's: what is traced from
  // them, and the ways they went), dated `t`. What it holds is that holder's ground: of the region's places, exactly
  // those it holds (`held`, read again from its outline and its `odd`), and between them what lies within its
  // outline, traced from those places and the rows' own through the ground the holder holds, to its edge (outline.js,
  // DAY_HALVINGS); with `boxed`, only within the box its rows lie in (so far beyond them as they reach), the rest of
  // the region asked of the records under it. null where it holds nothing.
  const dayTakingOf = (region, filed, { upTo = Infinity, base, key, name, members, boxed, t }) => {
    const record = atlas.regions[region];
    const { places, spacing } = placesFiled(region);
    const count = places.length / 2;
    const baseKey = nameKey(base);
    const keyAt = (lng, lat, near) => {
      const by = deciderAmong(filed, upTo, lng, lat, near);
      return by ? by.key : baseKey;
    };
    const [ox, oy] = record.at;
    const xOf = (lng) => across(lng - ox) * record.kx;
    const yOf = (lat) => (lat - oy) * record.ky;
    // (Asked of the same place twice over as the net is spread, whether it is held and whether it lies beyond the
    // region: outline.js.)
    let lastLng = Number.NaN;
    let lastLat = Number.NaN;
    let lastOutside = false;
    const outside = (lng, lat) => {
      if (lng !== lastLng || lat !== lastLat) {
        lastLng = lng;
        lastLat = lat;
        lastOutside = !inRegion(atlas, region, lng, lat);
      }
      return lastOutside;
    };
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    const reach = (lng, lat, km) => {
      const x = xOf(lng);
      const y = yOf(lat);
      if (x - km < west) west = x - km;
      if (x + km > east) east = x + km;
      if (y - km < south) south = y - km;
      if (y + km > north) north = y + km;
    };
    if (!boxed) {
      if (!record.box) record.box = boxOfShapes(record.shapes);
      reach(record.box[0], record.box[1], 0);
      reach(record.box[2], record.box[3], 0);
    }
    const starts = [];
    const square = DAY_WAY_OF_SPACING * spacing;
    const seen = new Set();
    const ways = [];
    const way = (lng, lat) => {
      const cell = `${Math.floor(xOf(lng) / square)}|${Math.floor(yOf(lat) / square)}`;
      if (seen.has(cell)) return;
      seen.add(cell);
      ways.push(Math.round(lng * WAY_PER_DEGREE) / WAY_PER_DEGREE, Math.round(lat * WAY_PER_DEGREE) / WAY_PER_DEGREE);
    };
    // (Ground of its rows too narrow for a place of the region to lie in is found from the rows themselves: along
    // each band's way and to each side of it, a fill's places and outline, a day's taking's or a part's outline and
    // a day's taking's ways.)
    const outlineStarts = (shape) => {
      for (const polygon of shape) {
        for (const ring of polygon) {
          for (let at = 0; at < ring.length; at += 1) {
            reach(ring[at][0], ring[at][1], 0);
            if (at % Math.max(1, Math.floor(ring.length / 8)) === 0) starts.push(ring[at]);
          }
        }
      }
    };
    for (const made of members) {
      if (made.fill) {
        for (let at = 0; at + 1 < made.at.length; at += 2) {
          starts.push([made.at[at], made.at[at + 1]]);
          reach(made.at[at], made.at[at + 1], spacing);
        }
        if (Array.isArray(made.shape)) outlineStarts(made.shape);
        continue;
      }
      if (made.part || made.day) {
        outlineStarts(made.shape);
        for (let at = 0; made.day && at + 1 < made.ways.length; at += 2) {
          starts.push([made.ways[at], made.ways[at + 1]]);
          way(made.ways[at], made.ways[at + 1]);
        }
        continue;
      }
      reach(made.ax, made.ay, made.r);
      reach(made.bx, made.by, made.r);
      for (let at = 0; made.more && at < made.more.length; at += 2) reach(made.more[at], made.more[at + 1], made.r);
      // (Along its way, about a step of the net apart, on it and to each side of it: a band laid across the region's
      // border may lie in it only along a stretch far from both its ends.)
      const corners = [[made.ax, made.ay], [made.bx, made.by]];
      for (let at = 0; made.more && at < made.more.length; at += 2) corners.push([made.more[at], made.more[at + 1]]);
      for (let at = 0; at < corners.length; at += 1) {
        const [ax, ay] = corners[at];
        const [bx, by] = corners[(at + 1) % corners.length];
        if (corners.length === 2 && at === 1) break;
        const ex = across(bx - ax) * record.kx;
        const ey = (by - ay) * record.ky;
        const length = Math.sqrt(ex * ex + ey * ey);
        const [sx, sy] = length > 0 ? [((-ey / length) * 0.6 * made.r) / record.kx, ((ex / length) * 0.6 * made.r) / record.ky] : [0, 0];
        const pieces = Math.min(256, Math.max(1, Math.ceil(length / Math.max(TRACE_KM_LEAST, made.r / 2))));
        for (let piece = 0; piece <= pieces; piece += 1) {
          const lng = ax + (across(bx - ax) * piece) / pieces;
          const lat = ay + ((by - ay) * piece) / pieces;
          starts.push([lng, lat], [lng + sx, lat + sy], [lng - sx, lat - sy]);
        }
      }
      // The ways its strokes were laid along, a place a square of them.
      way(made.ax, made.ay);
      way(made.ax + across(made.bx - made.ax) / 2, (made.ay + made.by) / 2);
      way(made.bx, made.by);
    }
    const inBox = (lng, lat) => {
      const x = xOf(lng);
      const y = yOf(lat);
      return x >= west && x <= east && y >= south && y <= north;
    };
    const held = new Set();
    for (let place = 0; place < count; place += 1) {
      if (!inBox(places[place * 2], places[place * 2 + 1]) || keyAt(places[place * 2], places[place * 2 + 1], place) !== key) continue;
      held.add(place);
      starts.push([places[place * 2], places[place * 2 + 1]]);
    }
    if (starts.length === 0) return null;
    const area = Math.min(record.areaKm2, (east - west) * (north - south), 1.5 * (held.size + 1) * spacing * spacing);
    // (All in the region's own turn of the world, the net and its box with them.)
    const from = allInTurn(region, starts);
    const tx = inTurn(region, ox);
    const box = Math.abs(from[0][0] - tx) < 180 ? [tx + west / record.kx, oy + south / record.ky, tx + east / record.kx, oy + north / record.ky] : null;
    const { traced, step } = traceThin(area, thinnestOf(members), (km, most, report) => traceOutline({
      report,
      starts: from,
      holds: (lng, lat) => inBox(lng, lat) && !outside(lng, lat) && keyAt(lng, lat, -1) === key,
      km,
      kx: record.kx,
      ky: record.ky,
      most,
      past: 0,
      halvings: DAY_HALVINGS,
      beyond: outside,
      box,
    }));
    // (As a world keeps it, made small to a metre, and so as the run goes on asking it: read again, it is the same to
    // the last place.)
    // (Within what a world keeps of an outline, before the places it holds the other way about are found: outlineWithin.)
    const simpler = { km: DAY_SIMPLER_KM, kx: record.kx, ky: record.ky, beyond: outside, step: step / 2 };
    const packed = packOutline(outlineWithin(simplifyOutline(traced, simpler), SHAPE_MOST, { ...simpler, km: 2 * DAY_SIMPLER_KM }));
    const shape = unpackOutline(packed);
    if (held.size === 0 && shape.length === 0) return null;
    const inside = shape.length > 0 ? insideOutline(shape) : () => false;
    const odd = [];
    for (let place = 0; place < count; place += 1) if (held.has(place) !== inside(inTurn(region, places[place * 2]), places[place * 2 + 1])) odd.push(place);
    const read = { region: record, oddText: odd.join(","), shape, inside, held, odd, cells: null };
    DAYS_READ.set(packed, read);
    return { day: true, o: name, key, t, since: t, shape, inside, held, odd, ways, cells: null, read, packed };
  };

  // A region's strokes laid since it was last laid down (bands and fills), laid down as what they came to: for each
  // holder they left ground to, a day's taking (DAY, dayTakingOf) in their place, dated today, of its ground within
  // the box its strokes lie in: the ground the strokes left it and what it held there before. So its outline is the
  // border its strokes pushed, and where it is not, the box's side (a straight line, kept as two corners); not also
  // the ragged seam of its strokes with its own ground of the days before. Nothing of the region is asked again for
  // it: who holds each of its places is as it was. (`base`: the holder in the records the strokes were laid over, as a
  // region handed over whole is laid down as it stood just before, to be kept as it went.)
  const layDownRegion = (region, base = holders.holder(region), folding = true) => {
    freshIn.delete(region);
    if (folding) foldHanded(region);
    const records = lists.get(region);
    if (!records) return;
    let first = records.length;
    while (first > 0 && records[first - 1].fresh) first -= 1;
    if (first === records.length) return;
    laidOn.set(region, clock);
    const fresh = records.slice(first);
    const filed = filedFor(region, records);
    const named = new Map();
    for (const made of fresh) if (!named.has(made.key)) named.set(made.key, made.o);
    const laid = [];
    for (const [key, name] of named) {
      const made = dayTakingOf(region, filed, { base, key, name, members: fresh.filter((one) => one.key === key), boxed: true, t: clock });
      if (made) laid.push(made);
    }
    const by = laidBy.get(region) ?? laidBy.set(region, []).get(region);
    by.push({ t: clock, names: [...named.values()] });
    const kept = [...records.slice(0, first), ...laid];
    if (kept.length > 0) lists.set(region, kept);
    else lists.delete(region);
  };
  // Of a war's run, the rows a region was handed from the days before it (of the runs before: the map plays the last
  // run's days, and every one of them over what the region was handed), where there are more than HANDED_ROWS_MOST, as
  // the run first lays the region down (or it is past the most kept: `crowded`): laid down too, as what they came to,
  // a day's taking a holder other than its holder in the records (dayTakingOf), dated as the newest of them, under the
  // run's own rows. Its places are held as they were, its borders to within metres; and a region not yet settled is
  // not made so (all parts). So what a region keeps does not grow from run to run. Once a run (and again past the
  // room a run keeps: keepWithin). Whether it laid anything down.
  const foldedHanded = new Set();
  const foldHanded = (region, most = HANDED_ROWS_MOST) => {
    if (!daily || (foldedHanded.has(region) && most === HANDED_ROWS_MOST)) return false;
    foldedHanded.add(region);
    const records = lists.get(region);
    if (!records) return false;
    let handed = 0;
    while (handed < records.length && records[handed].since < begun) handed += 1;
    if (handed <= most) return false;
    const prefix = records.slice(0, handed);
    const filed = filedFor(region, records);
    const upTo = records[handed - 1].seq;
    const base = holders.holder(region);
    const baseKey = nameKey(base);
    const newest = Math.max(...prefix.map((made) => made.t));
    // Those it was handed holding ground in it: of its places, and of the rows.
    const named = new Map();
    const places = samplesOf(atlas, region);
    for (let place = 0; place < places.length / 2; place += 1) {
      const by = deciderAmong(filed, upTo, places[place * 2], places[place * 2 + 1], place);
      if (by && by.key !== baseKey && !named.has(by.key)) named.set(by.key, by.o);
    }
    for (const made of prefix) if (made.key !== baseKey && !named.has(made.key)) named.set(made.key, made.o);
    const laid = [];
    for (const [key, name] of named) {
      const made = dayTakingOf(region, filed, { upTo, base, key, name, members: prefix.filter((one) => one.key === key), boxed: false, t: newest });
      if (made) laid.push(made);
    }
    lists.set(region, [...laid, ...records.slice(handed)]);
    return true;
  };
  // Every region's strokes laid since it was last laid down, laid down (layDownRegion): each evening of a war's run;
  // and what the run keeps kept within its room (keepWithin).
  const layDown = () => {
    for (const region of [...freshIn].sort((one, other) => one - other)) layDownRegion(region);
    if (daily) keepWithin();
  };
  // What a war's run lets go of a region's ground (handed over whole, settled, handed from one holder to another): its
  // strokes of the day laid down first, so that the day is kept too, and its rows as they then stood kept (`gone`)
  // with the day they went, the holder in the records they were laid over (the one its places were last measured
  // over: a region handed over whole is let go once the records name its new holder), and the day each had stood as
  // it was since. Past the room what a run lets go of is kept within (GONE_ROOM_SHARE of what it keeps: roomOf), its
  // days of the run are kept laid down together as what they came to (foldRange, over the holder they were laid over),
  // what it was handed as it was: the map plays them as one.
  let goneCost = 0;
  const keepGone = (region) => {
    if (!daily) return;
    const base = markedBase.has(region) ? markedBase.get(region) : holders.holder(region);
    layDownRegion(region, base, false);
    const records = lists.get(region);
    if (!records || records.length === 0) return;
    let rows = records;
    if (goneCost + costOfList(records) > roomOf(GONE_ROOM_SHARE)) {
      const { handed, first } = runRowsOf(records);
      if (first - handed >= 2) {
        const filed = fileRecords(records, region);
        filed.base = base;
        const folded = foldRange(region, filed, handed, first, base);
        if (folded.length < records.length) rows = folded;
      }
    }
    goneCost += costOfList(rows);
    const kept = gone.get(region) ?? gone.set(region, []).get(region);
    kept.push({ to: clock, base, rows: rows.map((made) => [made.since ?? made.t, rowOf(made)]) });
  };
  // How far each of a region's places (samplesOf) lies from the region's own edge, in kilometres: measured once a
  // map is played, and kept with the region as its places are.
  const edgeKm = (region) => {
    const record = atlas.regions[region];
    if (record.edgeKm) return record.edgeKm;
    const places = samplesOf(atlas, region);
    const out = new Float64Array(places.length / 2);
    for (let place = 0; place < out.length; place += 1) {
      const px = places[place * 2];
      const py = places[place * 2 + 1];
      let least = Infinity;
      for (const shape of record.shapes) {
        for (const { xs, ys } of shape.rings) {
          for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) {
            const km = offStretch(across(px - xs[before]) * record.kx, (py - ys[before]) * record.ky, 0, 0, across(xs[at] - xs[before]) * record.kx, (ys[at] - ys[before]) * record.ky);
            if (km < least) least = km;
          }
        }
      }
      out[place] = least;
    }
    record.edgeKm = out;
    return out;
  };
  // Of a region held in parts, a few of its places deep inside each holder's ground: Map of a holder as it is
  // compared -> { owner, spots: [[lng, lat], ...] }, or null for a region one holder has all of. The first is the
  // deepest: the furthest from the region's edge and from the places the others hold (the border between lies
  // half way to those). Then, of its places at least half as deep, each the furthest from those already chosen.
  // Measured again only when its ground has changed.
  const spotsMade = new Map();
  const spotsOf = (region) => {
    if (!lists.has(region)) return null;
    const { version, base, names } = measure(region);
    const kept = spotsMade.get(region);
    if (kept && kept.version === version && kept.base === base) return kept.made;
    const places = samplesOf(atlas, region);
    const record = atlas.regions[region];
    const edge = edgeKm(region);
    const held = new Map();
    for (let place = 0; place < names.length; place += 1) {
      const key = nameKey(names[place]);
      const entry = held.get(key) ?? held.set(key, { owner: names[place], places: [] }).get(key);
      entry.places.push(place);
    }
    let made = null;
    if (held.size > 1) {
      made = new Map();
      const apart = (one, other) => {
        const dx = across(places[one * 2] - places[other * 2]) * record.kx;
        const dy = (places[one * 2 + 1] - places[other * 2 + 1]) * record.ky;
        return dx * dx + dy * dy;
      };
      for (const [key, { owner, places: mine }] of held) {
        // How deep each of its places lies, squared.
        const deep = mine.map((place) => {
          let least = edge[place] * edge[place];
          for (let other = 0; other < names.length; other += 1) {
            if (nameKey(names[other]) === key) continue;
            const half = apart(place, other) / 4;
            if (half < least) least = half;
          }
          return least;
        });
        let first = 0;
        for (let at = 1; at < mine.length; at += 1) if (deep[at] > deep[first]) first = at;
        const chosen = [mine[first]];
        const deepEnough = mine.filter((place, at) => deep[at] * 4 >= deep[first]);
        while (chosen.length < SPOTS_MOST) {
          let best = -1;
          let bestKm = 0;
          for (const place of deepEnough) {
            let least = Infinity;
            for (const already of chosen) least = Math.min(least, apart(place, already));
            if (least > bestKm) {
              bestKm = least;
              best = place;
            }
          }
          if (best < 0) break;
          chosen.push(best);
        }
        made.set(key, { owner, spots: chosen.map((place) => [round(places[place * 2], 1e4), round(places[place * 2 + 1], 1e4)]) });
      }
    }
    spotsMade.set(region, { version, base, made });
    return made;
  };
  // One holder's ground in a region handed to another (the story: director.js): its bands, fills and parts are the
  // other's from now on, and what a fill was taken from it was taken from the other. The rest of the region is as
  // it was. (Handed to the region's holder in the records, it is that holder's as the rest of the region is.)
  const handOver = (region, from, to) => {
    const records = lists.get(region);
    const fromKey = nameKey(from);
    const name = clean(to);
    if (!records || !fromKey || !name) return;
    // (The rows as they stood before are kept for the days before today: `gone`.)
    keepGone(region);
    const toKey = nameKey(name);
    for (const record of lists.get(region) ?? []) {
      record.since = clock;
      if (record.key === fromKey) {
        record.o = name;
        record.key = toKey;
      }
      if (record.fill && record.from.has(fromKey)) {
        record.from.delete(fromKey);
        record.from.add(toKey);
        record.fromNames = [...new Set(record.fromNames.map((other) => (nameKey(other) === fromKey ? name : other)))];
      }
      // (And what a band was laid taking from it, from the other.)
      if (!record.fill && record.from?.has(fromKey)) record.from = new Set([...record.from].map((other) => (other === fromKey ? toKey : other)));
    }
    for (const entry of laidBy.get(region) ?? []) entry.names = [...new Set(entry.names.map((other) => (nameKey(other) === fromKey ? name : other)))];
    ownersKept.delete(region);
    marked.delete(region);
    touch(region);
  };
  // An outline within what a world keeps of one (constants.js SHAPE_MOST, outline.js outlineWithin): past it, made
  // simpler and its smallest pieces let go, never the whole of it, as a world would have let it go.
  const outsideOf = (region) => (lng, lat) => !inRegion(atlas, region, lng, lat);
  const keptOutline = (region, shape) => {
    const { kx, ky } = atlas.regions[region];
    return outlineWithin(shape, SHAPE_MOST, { km: 2 * DAY_SIMPLER_KM, kx, ky, beyond: outsideOf(region), step: PART_STEP_KM });
  };
  // A part's outline as a world keeps it: traced to its edge (trace) and made simpler as a day's taking is, to within
  // DAY_SIMPLER_KM, its corners where it runs on past the region's own border (beyond it, where nothing is asked) let
  // go; and within what a world keeps of one. Traced at the edge of a large holding with every corner of the region's
  // border it runs along, a part was past what a world keeps, and let go whole when the world was read.
  const partOutline = (region, shape) => {
    const { kx, ky } = atlas.regions[region];
    return keptOutline(region, simplifyOutline(shape, { km: DAY_SIMPLER_KM, kx, ky, beyond: outsideOf(region), step: PART_STEP_KM }));
  };
  // A band, fill, part or day's taking as a world keeps it.
  const rowOf = (record) => (record.part
    ? [record.o, PART, record.t, record.shape]
    : record.day
      ? [record.o, DAY, record.t, record.packed ?? (record.packed = packOutline(record.shape)), [...record.odd], packWays(record.ways)]
      : record.fill
        ? [record.o, FILL, record.t, [...record.fromNames], [...record.at], ...(record.shape ? [record.shape] : [])]
        : [record.o, round(record.ax, 1e5), round(record.ay, 1e5), round(record.bx, 1e5), round(record.by, 1e5), round(record.r, 100), record.t, ...(record.more ? record.more.map((value) => round(value, 1e5)) : [])]);
  // Places inside a record's own ground: along a band's way (its middle, which it covers however narrow it is), a
  // fill's places, a day's taking's ways and the places it held, and just inside the outline of a fill, part or day's
  // taking at a few of its corners. Ground narrower than the places its region is measured at lie apart may hold none
  // of them: these say whether a record holds anything still (presentIn) and are where its holder's ground is traced
  // from (trace), as a day's taking is traced from its strokes' own (dayTakingOf). [[lng, lat], ...], in the region's
  // own turn of the world.
  const seedsOf = (region, made) => {
    const { kx, ky } = atlas.regions[region];
    const out = [];
    if (made.fill) for (let at = 0; at + 1 < made.at.length; at += 2) out.push([made.at[at], made.at[at + 1]]);
    if (made.day) {
      for (let at = 0; at + 1 < made.ways.length; at += 2) out.push([made.ways[at], made.ways[at + 1]]);
      const places = samplesOf(atlas, region);
      for (const place of made.held) out.push([places[place * 2], places[place * 2 + 1]]);
    }
    if (made.fill || made.part || made.day) {
      const shape = Array.isArray(made.shape) ? made.shape : [];
      if (shape.length === 0) return allInTurn(region, out);
      if (!made.inside) made.inside = insideOutline(shape);
      for (const polygon of shape) {
        const ring = polygon[0] ?? [];
        const every = Math.max(1, Math.floor((ring.length - 1) / SEED_CORNERS_MOST));
        for (let at = 0; at + 1 < ring.length; at += every) {
          for (const [dx, dy] of SEED_AROUND) {
            const lng = ring[at][0] + (dx * SEED_KM) / kx;
            const lat = ring[at][1] + (dy * SEED_KM) / ky;
            if (!made.inside(lng, lat)) continue;
            out.push([lng, lat]);
            break;
          }
        }
      }
      return allInTurn(region, out);
    }
    const corners = [[made.ax, made.ay], [made.bx, made.by]];
    for (let at = 0; made.more && at < made.more.length; at += 2) corners.push([made.more[at], made.more[at + 1]]);
    for (let at = 0; at < corners.length; at += 1) {
      if (corners.length === 2 && at === 1) break;
      const [ax, ay] = corners[at];
      const [bx, by] = corners[(at + 1) % corners.length];
      const ex = across(bx - ax) * kx;
      const ey = (by - ay) * ky;
      const pieces = Math.min(SEED_PIECES_MOST, Math.max(1, Math.ceil(Math.sqrt(ex * ex + ey * ey) / Math.max(SEED_KM * 5, made.r))));
      for (let piece = 0; piece <= pieces; piece += 1) out.push([ax + (across(bx - ax) * piece) / pieces, ay + ((by - ay) * piece) / pieces]);
    }
    return allInTurn(region, out);
  };
  // Everyone who holds any of a region's ground: [{ owner, share }], those who hold any of the places it is measured at
  // with their shares (sharesOf), and then, by name, any other a record of which holds ground still (seedsOf: a strip
  // between the places, its share 0). Ground that holds none of the places is ground all the same: read by the places
  // alone, a strip a conquering formation stood on, or one a war left, was nobody's, and let go every evening.
  const presentIn = (region) => {
    const shares = [...sharesOf(region).values()].filter((entry) => entry.owner && entry.share > 0);
    const records = lists.get(region);
    if (!records) return shares;
    const known = new Set(shares.map((entry) => nameKey(entry.owner)));
    const base = nameKey(holders.holder(region));
    const filed = filedFor(region, records);
    const more = new Map();
    // (The newest first: the likelier to hold what it was laid over.)
    for (let at = records.length - 1; at >= 0; at -= 1) {
      const made = records[at];
      if (made.key === base || known.has(made.key) || more.has(made.key)) continue;
      for (const [lng, lat] of seedsOf(region, made)) {
        if (!inRegion(atlas, region, lng, lat)) continue;
        if (deciderAmong(filed, Infinity, lng, lat, -1)?.key !== made.key) continue;
        more.set(made.key, made.o);
        break;
      }
    }
    return [...shares, ...[...more].sort((one, other) => (one[0] < other[0] ? -1 : 1)).map(([, owner]) => ({ owner, share: 0 }))];
  };
  // The outline of what one holder holds of a region now, traced from the places it holds and from its records' own
  // places (seedsOf) through its ground as the region's bands, fills, parts and days' takings give it (outline.js),
  // exactly at its edge: a region settled again and again keeps its borders where they were, and ground of it that
  // holds none of the region's places is traced too.
  const trace = (region, name) => {
    const records = lists.get(region) ?? [];
    const record = atlas.regions[region];
    const { places, spacing } = placesFiled(region);
    const key = nameKey(name);
    const names = records.length > 0 ? measure(region).names : null;
    const starts = [];
    for (let place = 0; place < places.length / 2; place += 1) {
      if (nameKey(names ? names[place] : holders.holder(region)) === key) starts.push([places[place * 2], places[place * 2 + 1]]);
    }
    const area = Math.min(record.areaKm2, 1.5 * (starts.length + 1) * spacing * spacing);
    const mine = records.filter((made) => made.key === key);
    for (const made of mine) starts.push(...seedsOf(region, made));
    if (starts.length === 0) return [];
    const filed = records.length > 0 ? filedFor(region, records) : null;
    return traceThin(area, thinnestOf(mine), (km, most, report) => traceOutline({
      report,
      starts: allInTurn(region, starts),
      holds: (lng, lat) => inRegion(atlas, region, lng, lat)
        && nameKey(records.length > 0 ? holderAmong(filed, Infinity, lng, lat, -1) : holders.holder(region)) === key,
      km,
      kx: record.kx,
      ky: record.ky,
      most,
      past: 0,
      beyond: (lng, lat) => !inRegion(atlas, region, lng, lat),
    })).traced;
  };

  // Going on from a checkpoint: everything the ground holds, as it held it then.
  if (resume) {
    for (const [region, records] of resume.lists) lists.set(region, records);
    for (const [region, version] of resume.versions) versions.set(region, version);
    for (const [region, made] of resume.measured) measured.set(region, made);
    for (const [region, names] of resume.marked) marked.set(region, names);
    for (const [region, base] of resume.markedBase) markedBase.set(region, base);
    for (const region of resume.touched) touched.add(region);
    for (const region of resume.freshIn) freshIn.add(region);
    for (const [region, by] of resume.laidBy) laidBy.set(region, by);
    for (const [region, entries] of resume.gone) gone.set(region, entries);
    for (const region of resume.foldedHanded) foldedHanded.add(region);
    for (const [region, made] of resume.spotsMade) spotsMade.set(region, made);
    for (const entry of resume.filed) filedNow.set(entry.region, fileRecords(entry.records, entry.region, entry));
    for (const [region, day] of resume.laidOn ?? []) laidOn.set(region, day);
    goneCost = Number(resume.goneCost) || 0;
  }

  return {
    // What a checkpoint keeps of this ground (run.js checkpoint): all it holds, through the run's copy (copy.js
    // copier), for a ground made from it (`resume`) to go on as this one would. What is read of a day's taking once
    // and never changed (its outline, the places it holds, its squares), and every record's outline, are pointed at,
    // not copied: `shared`, for the copy that resumes it to point at the same.
    checkpoint: (copy) => {
      const shared = [];
      const share = (thing) => {
        if (thing && typeof thing === "object") {
          copy.keep(thing);
          shared.push(thing);
        }
      };
      for (const records of lists.values()) {
        for (const record of records) {
          share(record.shape);
          if (record.day) {
            share(record.read);
            share(record.held);
            share(record.odd);
            share(record.cells);
            share(record.ways);
            share(record.packed);
          }
        }
      }
      const filed = [];
      for (const [region, kept] of filedNow) filed.push({ region, records: kept.records, ...kept.kept() });
      return {
        shared,
        state: copy({ lists, versions, measured, marked, markedBase, touched, clock, begun, freshIn, laidBy, gone, foldedHanded, spotsMade, filed, laidOn, goneCost }),
      };
    },
    holderAt,
    sharesOf,
    shareOf,
    openPlaces,
    nearestHeld,
    reaches,
    claim,
    fill,
    trace,
    presentIn,
    handOver,
    // Of each region held in parts, a few places deep inside each holder's ground (spotsOf), as a world keeps them:
    // { regionId: { holder: [[lng, lat], ...] } }.
    spots: () => {
      const out = {};
      for (const region of [...lists.keys()].sort((a, b) => a - b)) {
        const made = spotsOf(region);
        if (!made) continue;
        const each = {};
        for (const { owner, spots } of made.values()) if (owner) each[owner] = spots;
        if (Object.keys(each).length > 1) out[atlas.regions[region].id] = each;
      }
      return out;
    },
    // A region settled (taking.js settleRegion): its bands and fills let go, and in their place what each holder but
    // its holder in the records holds of it, a part each ([{ owner, shape }], shapes as `trace` gives them). With
    // none, all of it is its holder's.
    settle: (region, parts) => {
      const kept = list(parts)
        .filter((part) => clean(part?.owner) && Array.isArray(part?.shape) && part.shape.length > 0)
        .map((part) => ({ part: true, o: clean(part.owner), key: nameKey(part.owner), t: clock, since: clock, shape: partOutline(region, part.shape), inside: null }))
        .filter((part) => part.shape.length > 0);
      keepGone(region);
      freshIn.delete(region);
      laidBy.delete(region);
      marked.delete(region);
      if (kept.length === 0) {
        if (lists.delete(region)) touch(region);
        return;
      }
      lists.set(region, kept);
      touch(region);
    },
    // Whether a region's ground is all parts: settled, with nothing on it of a war since.
    settled: (region) => (lists.get(region) ?? []).every((record) => record.part),
    // Who holds each of the places a region is measured at (atlas.js samplesOf), in their order; null where no
    // band lies on it. Measured with its shares, once a change of its ground.
    namesOf: (region) => measure(region).names,
    // What has been measured of the regions with bands, to hand to a copy of this ground made from what
    // `write` gives (planner.js): the copy then asks nothing again that is known here.
    marks: () => new Map([...marked].map(([region, names]) => [region, { names: [...names], base: markedBase.get(region) }])),
    // How many times a region's ground has changed.
    version: (region) => versions.get(region) ?? 0,
    // Whether any band lies on a region, and the regions that have any.
    has: (region) => lists.has(region),
    // Whether a band or fill of one a test says yes to was laid on a region on a day or since (newest are last).
    // (Of the days laid down, those who laid any strokes in it that day, whether or not they hold anything of them
    // now: `laidBy`.)
    laidSince: (region, day, wanted) => {
      const records = lists.get(region);
      for (let at = (records?.length ?? 0) - 1; at >= 0 && records[at].t >= day; at -= 1) if (!records[at].part && !records[at].day && wanted(records[at].o)) return true;
      for (const { t, names } of laidBy.get(region) ?? []) if (t >= day && names.some(wanted)) return true;
      return false;
    },
    regions: () => [...lists.keys()].sort((a, b) => a - b),
    // The ways the bands of a region were laid along, of those a test says yes to: [lng, lat...], each band's
    // two ends and its middle, and those a day's taking keeps of its strokes. Where troops went (supply.js: carts go
    // the way they came).
    waysOf: (region, wanted) => {
      const found = [];
      for (const band of lists.get(region) ?? []) {
        if (band.fill || band.part || !wanted(band.o)) continue;
        if (band.day) {
          for (const value of band.ways) found.push(value);
          continue;
        }
        found.push(band.ax, band.ay, (band.ax + band.bx) / 2, (band.ay + band.by) / 2, band.bx, band.by);
      }
      return found;
    },
    // A region's bands let go: its ground is its holder's in the records again, all of it. With `keep` ((owner) =>
    // whether its ground stays: taking.js bystanderTo), all but those of the owners it says stay, which hold what they
    // held, laid over its holder: owned ground of a country outside what was done with the region.
    drop: (region, keep = null) => {
      keepGone(region);
      laidBy.delete(region);
      marked.delete(region);
      const kept = keep ? (lists.get(region) ?? []).filter((made) => keep(made.o)) : [];
      if (kept.length > 0) {
        lists.set(region, kept);
        if (!kept.some((made) => made.fresh)) freshIn.delete(region);
        touch(region);
        return;
      }
      freshIn.delete(region);
      if (lists.delete(region)) touch(region);
    },
    // The day's strokes of every region laid down as what they came to (layDownRegion): each evening of a war's run.
    layDown,
    // Its holder in the records changed (taking.js, a treaty): what was measured of it is measured again.
    touch,
    // The regions whose ground changed since this was last asked.
    changed: () => {
      const regions = [...touched].sort((a, b) => a - b);
      touched.clear();
      return regions;
    },
    // The day the engine has reached: every band carries the day it was made.
    clock: () => clock,
    tick: () => {
      clock += 1;
    },
    // The ground as a world keeps it: each region's bands, fills and parts; the holder in the records they were
    // laid over (`bases`); and how much of it each holds (`shares`: { regionId: { holder: share } }), what every
    // other part of the game reads who owns how much of a region from.
    write: () => {
      const claims = {};
      const based = {};
      const shares = {};
      for (const region of [...lists.keys()].sort((a, b) => a - b)) {
        const id = atlas.regions[region].id;
        claims[id] = lists.get(region).map(rowOf);
        based[id] = holders.holder(region);
        const each = {};
        for (const entry of sharesOf(region).values()) if (entry.owner && entry.share > 0) each[entry.owner] = round(entry.share, 1e4);
        shares[id] = each;
      }
      return { clock, claims, bases: based, shares };
    },
    // What the run let go of each region's ground while it ran (keepGone), as a world keeps it: { regionId: [[to,
    // base, [[since, row], ...]], ...] }, each region's in the order it went.
    gone: () => {
      const out = {};
      for (const region of [...gone.keys()].sort((a, b) => a - b)) out[atlas.regions[region].id] = gone.get(region).map((entry) => [entry.to, entry.base, entry.rows]);
      return out;
    },
  };
};
