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
import { CLAIMS_PER_REGION_MOST } from "./constants.js";
import { insideOutline, traceOutline } from "./outline.js";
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
// How many spacings of a region's places out a place is looked for round a point.
const PLACE_NEAR_STEPS = 8;
// A fill's outline is traced over a net of about this many points (outline.js), no closer together than this
// (where its edge crosses a step of the net is found to a few metres however far apart they are).
const TRACE_POINTS = 20000;
const TRACE_KM_LEAST = 0.6;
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
//             a fill as FILL above
export const createGround = (atlas, holders, stored = {}) => {
  const { flat } = atlas.measure;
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
  let clock = Math.max(0, Math.round(Number(stored?.clock) || 0));

  const touch = (region) => {
    versions.set(region, (versions.get(region) ?? 0) + 1);
    touched.add(region);
  };
  // A difference of longitudes the short way round.
  const across = (degrees) => (flat ? degrees : degrees > 180 ? degrees - 360 : degrees < -180 ? degrees + 360 : degrees);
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

  const bases = stored?.bases && typeof stored.bases === "object" ? stored.bases : null;
  for (const [id, rows] of Object.entries(stored?.claims && typeof stored.claims === "object" ? stored.claims : {})) {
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
  const fileRecords = (records, region) => {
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
    const squares = Array.from({ length: cols * rows }, () => []);
    const wide = [];
    let turn = 0;
    // (The squares a band's box meets.)
    const boxOf = (band) => {
      cornersOf(band, region);
      const x = across(band.ax - west) * kx;
      const y = (band.ay - south) * ky;
      return [colAt(x + band.west), colAt(x + band.east), rowAt(y + band.south), rowAt(y + band.north)];
    };
    const add = (made) => {
      made.seq = turn;
      turn += 1;
      if (made.fill || made.part) {
        wide.push(made);
        return;
      }
      const [c0, c1, r0, r1] = boxOf(made);
      for (let row = r0; row <= r1; row += 1) for (let col = c0; col <= c1; col += 1) squares[row * cols + col].push(made);
    };
    for (const made of records) add(made);
    return {
      records,
      region,
      wide,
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
      // The bands filed under the squares a band's box meets whose own boxes lie inside its box, each once: every band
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
              if (other.looked === looks) continue;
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
  // Who holds a place, of what lies on a region up to a turn of its list (`upTo`, a record's `seq`): the newest band
  // over it or fill that holds it, else the region's holder in the records. `near` is the place's index where it is
  // one of the region's own places (-1 where it is not). Only what may lie on the place is asked (filedFor), newest
  // first: the bands filed under its square and the region's fills and parts, in their turns.
  const holderAmong = (filed, upTo, lng, lat, near) => {
    const { region, wide } = filed;
    const some = filed.at(lng, lat);
    let one = some.length - 1;
    let other = wide.length - 1;
    while (one >= 0 && some[one].seq > upTo) one -= 1;
    while (other >= 0 && wide[other].seq > upTo) other -= 1;
    while (one >= 0 || other >= 0) {
      let record;
      if (other < 0 || (one >= 0 && some[one].seq > wide[other].seq)) {
        record = some[one];
        one -= 1;
        if (under(record, region, lng, lat)) return record.o;
        continue;
      }
      record = wide[other];
      other -= 1;
      if (record.part) {
        if (!record.inside) record.inside = insideOutline(record.shape);
        if (record.inside(lng, lat)) return record.o;
        continue;
      }
      // A fill holds one of the places it took, where that was its side's just before it, and no other place of
      // the region's own...
      if (near >= 0) {
        if (!record.places.has(near)) continue;
        const before = holderAmong(filed, record.seq - 1, lng, lat, near);
        return record.from.has(nameKey(before)) ? record.o : before;
      }
      // ...and between them, a place that was its side's just before it and lies within its outline, where it was
      // traced (traceFill: the ground its places were joined to, which the ring enclosed); where it never was (a
      // copy trying a plan, the arena), one that lies nearer the places it took than any other its side held.
      // (Outside its outline it holds nothing, and what holds the place is what held it before: asked on.)
      if (Array.isArray(record.shape)) {
        if (!record.inside) record.inside = insideOutline(record.shape);
        if (!record.inside(lng, lat)) continue;
        const before = holderAmong(filed, record.seq - 1, lng, lat, near);
        return record.from.has(nameKey(before)) ? record.o : before;
      }
      const before = holderAmong(filed, record.seq - 1, lng, lat, near);
      if (!record.from.has(nameKey(before))) return before;
      const rivals = rivalsOf(filed, record);
      const nearest = placeNear(region, lng, lat, (place) => record.places.has(place) || rivals.has(place));
      return nearest >= 0 && record.places.has(nearest) ? record.o : before;
    }
    return holders.holder(region);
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
  // and a place of the region is asked of a few records again, not of thousands.
  const fold = (region) => {
    const records = lists.get(region);
    if (!records || records.length === 0) return;
    const holder = nameKey(holders.holder(region));
    const owners = [...measure(region).shares.values()].filter((entry) => entry.owner && entry.share > 0 && nameKey(entry.owner) !== holder).map((entry) => entry.owner);
    const parts = owners.map((owner) => ({ owner, shape: trace(region, owner) }))
      .filter((part) => part.shape.length > 0)
      .map((part) => ({ part: true, o: part.owner, key: nameKey(part.owner), t: clock, shape: part.shape, inside: null }));
    lists.set(region, [...parts, records[records.length - 1]]);
    marked.delete(region);
    touch(region);
  };

  // A band taken: from one place to another, so many kilometres to each side
  // (with `more`, a flat list of further corners [lng, lat...] going round: the
  // whole shape those corners make, and so many kilometres beyond it), in each
  // of the regions given (those its taker may take ground in). A band an older
  // one lies wholly under takes that one's place.
  const claim = (owner, from, to, km, regions, more = null) => {
    const name = clean(owner);
    if (!name || !(km > 0)) return;
    const band = { o: name, key: nameKey(name), ax: from[0], ay: from[1], bx: to[0], by: to[1], r: km, t: clock, more: more && more.length >= 2 ? [...more] : null };
    for (const region of regions) {
      let bands = lists.get(region);
      if (!bands) {
        // Its own holder's band on ground nobody has taken of it changes nothing.
        if (nameKey(holders.holder(region)) === band.key) continue;
        bands = [];
        lists.set(region, bands);
      }
      // (Wholly under the new one: every corner of it lies inside the new band by more than its own breadth.)
      const fresh = { ...band, corners: null };
      const covered = (older) => {
        if (!(offBand(fresh, region, older.ax, older.ay) + older.r <= band.r && offBand(fresh, region, older.bx, older.by) + older.r <= band.r)) return false;
        for (let at = 0; older.more && at < older.more.length; at += 2) if (!(offBand(fresh, region, older.more[at], older.more[at + 1]) + older.r <= band.r)) return false;
        return true;
      };
      // (A fill is never let go for a band over it: it holds places between the band's edges and the ring's. A band
      // wholly under the new one has its own box inside the new one's, and is filed under a square of it: only those
      // are asked, where the region's bands are filed. Asked of every band of the region, each band laid was as many
      // looks as the region had bands.)
      const filed = filedIfKept(region, bands);
      const gone = new Set();
      for (const older of filed?.plain ? filed.within(fresh) : bands) if (!older.fill && !older.part && covered(older)) gone.add(older);
      if (gone.size > 0) {
        let keep = 0;
        for (const older of bands) if (!gone.has(older)) bands[keep++] = older;
        bands.length = keep;
        filed?.remove(gone);
      }
      bands.push(fresh);
      filed?.add(fresh);
      // The places of the region it is measured at that the new band covers are its taker's now.
      const names = marked.get(region);
      if (names) {
        const places = samplesOf(atlas, region);
        for (let at = 0; at < places.length; at += 2) if (under(fresh, region, places[at], places[at + 1])) names[at / 2] = fresh.o;
      }
      touch(region);
      if (bands.length > CLAIMS_PER_REGION_MOST) fold(region);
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
      starts: starts ?? [...made.places].sort((one, other) => one - other).map((place) => [places[place * 2], places[place * 2 + 1]]),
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
    const made = { fill: true, o: name, key: nameKey(name), t: clock, from, fromNames: fromList, places: taken, at, shape: null, inside: null, rivals };
    let records = lists.get(region);
    if (!records) {
      records = [];
      lists.set(region, records);
    }
    // (Filed as the newest of its region's records: what lay there before it is what is filed of earlier turns.)
    filedFor(region, records);
    records.push(made);
    filedFor(region, records).add(made);
    if (outline || narrow) made.shape = traceFill(region, made, narrow ? { starts, within, areaKm2, step } : {});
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
    if (records.length > CLAIMS_PER_REGION_MOST) fold(region);
    return made;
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
    const toKey = nameKey(name);
    for (const record of records) {
      if (record.key === fromKey) {
        record.o = name;
        record.key = toKey;
      }
      if (record.fill && record.from.has(fromKey)) {
        record.from.delete(fromKey);
        record.from.add(toKey);
        record.fromNames = [...new Set(record.fromNames.map((other) => (nameKey(other) === fromKey ? name : other)))];
      }
    }
    marked.delete(region);
    touch(region);
  };
  // A band, fill or part as a world keeps it.
  const rowOf = (record) => (record.part
    ? [record.o, PART, record.t, record.shape]
    : record.fill
      ? [record.o, FILL, record.t, [...record.fromNames], [...record.at], ...(record.shape ? [record.shape] : [])]
      : [record.o, round(record.ax, 1e5), round(record.ay, 1e5), round(record.bx, 1e5), round(record.by, 1e5), round(record.r, 100), record.t, ...(record.more ? record.more.map((value) => round(value, 1e5)) : [])]);
  // The outline of what one holder holds of a region now, traced from the places it holds through its ground as
  // the region's bands, fills and parts give it (outline.js), exactly at its edge: a region settled again and
  // again keeps its borders where they were.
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
    if (starts.length === 0) return [];
    const area = Math.min(record.areaKm2, 1.5 * (starts.length + 1) * spacing * spacing);
    const filed = records.length > 0 ? filedFor(region, records) : null;
    return traceOutline({
      starts,
      holds: (lng, lat) => inRegion(atlas, region, lng, lat)
        && nameKey(records.length > 0 ? holderAmong(filed, Infinity, lng, lat, -1) : holders.holder(region)) === key,
      km: Math.max(TRACE_KM_LEAST, Math.sqrt(area / TRACE_POINTS)),
      kx: record.kx,
      ky: record.ky,
      most: 4 * TRACE_POINTS,
      past: 0,
      beyond: (lng, lat) => !inRegion(atlas, region, lng, lat),
    });
  };

  return {
    holderAt,
    sharesOf,
    shareOf,
    openPlaces,
    nearestHeld,
    reaches,
    claim,
    fill,
    trace,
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
        .map((part) => ({ part: true, o: clean(part.owner), key: nameKey(part.owner), t: clock, shape: part.shape, inside: null }));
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
    laidSince: (region, day, wanted) => {
      const records = lists.get(region);
      for (let at = (records?.length ?? 0) - 1; at >= 0 && records[at].t >= day; at -= 1) if (!records[at].part && wanted(records[at].o)) return true;
      return false;
    },
    regions: () => [...lists.keys()].sort((a, b) => a - b),
    // The ways the bands of a region were laid along, of those a test says yes to: [lng, lat...], each band's
    // two ends and its middle. Where troops went (supply.js: carts go the way they came).
    waysOf: (region, wanted) => {
      const found = [];
      for (const band of lists.get(region) ?? []) {
        if (band.fill || band.part || !wanted(band.o)) continue;
        found.push(band.ax, band.ay, (band.ax + band.bx) / 2, (band.ay + band.by) / 2, band.bx, band.by);
      }
      return found;
    },
    // A region's bands let go: its ground is its holder's in the records again, all of it.
    drop: (region) => {
      marked.delete(region);
      if (lists.delete(region)) touch(region);
    },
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
  };
};
