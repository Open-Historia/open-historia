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
//               covers: a band along the way it went that day, so many
//               kilometres to each side of it, and with the next formation
//               of its line the whole ground the line between them passed
//               over (taking.js). A band is kept as the corners of what was
//               covered (the two ends of a day's way; the four corners of
//               what a line swept), how far beyond them it reaches, whose it
//               is and the day it was made. Nothing else. There are no cells
//   the newest  a place is held by whoever made the newest band that covers
//               it, and where no band covers it by the region's holder in the
//               records. So ground is retaken by covering it again, and a
//               border between two countries is wherever their troops last
//               pushed it, inside a region as readily as between two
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
import { nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const round = (value, places) => Math.round(value * places) / places;

// The ground of a world: its base (who holds each region in the records) with
// the bands taken on it.
//   holders   who holds each region in the records (parties.js holdersOf)
//   stored    { clock, claims } as a world keeps them (state.js): the day the
//             engine has reached in all, and each region's bands, oldest first,
//             as [owner, lngA, latA, lngB, latB, km, day]
export const createGround = (atlas, holders, stored = {}) => {
  const { flat } = atlas.measure;
  const lists = new Map();
  const versions = new Map();
  const measured = new Map();
  // (`stored.marks`: what a ground this one is a copy of had measured already.)
  const marked = stored?.marks instanceof Map ? new Map([...stored.marks].map(([region, names]) => [region, [...names]])) : new Map();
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

  for (const [id, rows] of Object.entries(stored?.claims && typeof stored.claims === "object" ? stored.claims : {})) {
    const region = atlas.indexOf.get(id);
    if (region === undefined) continue;
    const bands = [];
    for (const row of list(rows)) {
      const owner = clean(row?.[0]);
      const numbers = list(row).slice(1, 7).map(Number);
      if (!owner || numbers.length < 6 || !numbers.every(Number.isFinite) || !(numbers[4] > 0)) continue;
      // (A band with more than two corners: those after the first two follow its day.)
      const more = list(row).slice(7).map(Number);
      bands.push({ o: owner, key: nameKey(owner), ax: numbers[0], ay: numbers[1], bx: numbers[2], by: numbers[3], r: numbers[4], t: numbers[5], more: more.length >= 2 && more.length % 2 === 0 && more.every(Number.isFinite) ? more : null });
    }
    if (bands.length > 0) lists.set(region, bands);
  }

  // Who holds a place: the maker of the newest band over it, else the region's holder in the records.
  // "" in the sea. `region` is the place's region where the caller already knows it.
  const holderAt = (lng, lat, region = atlas.regionAt(lng, lat)) => {
    if (region < 0) return "";
    const bands = lists.get(region);
    if (bands) {
      for (let at = bands.length - 1; at >= 0; at -= 1) if (under(bands[at], region, lng, lat)) return bands[at].o;
    }
    return holders.holder(region);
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
      if (!names || kept?.base !== base) {
        names = new Array(places.length / 2);
        for (let at = 0; at < places.length; at += 2) names[at / 2] = holderAt(places[at], places[at + 1], region);
        marked.set(region, names);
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
    for (let at = 0; at < places.length; at += 2) if (!wanted(holderAt(places[at], places[at + 1], region))) open.push(places[at], places[at + 1]);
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
      if (km > least || !wanted(holderAt(places[at], places[at + 1], region))) continue;
      least = km;
      best = { at: [places[at], places[at + 1]], km };
    }
    return best;
  };

  // Whether a band from one place to another (or, with `more`, over the shape those corners make with them),
  // so many kilometres to each side, would cover any of a region: its own way goes through the region, or it
  // reaches one of the places the region is measured at. (A narrow band, as a part of a formation paints, may
  // lie between those places: its way says where it is.)
  const reaches = (region, from, to, km, more = null) => {
    const { kx, ky } = atlas.regions[region];
    const dx = across(to[0] - from[0]);
    const dy = to[1] - from[1];
    const length = Math.sqrt(dx * kx * dx * kx + dy * ky * dy * ky);
    const pieces = Math.min(64, Math.max(1, Math.ceil(length / Math.max(1, km))));
    for (let piece = 0; piece <= pieces; piece += 1) if (inRegion(atlas, region, from[0] + (dx * piece) / pieces, from[1] + (dy * piece) / pieces)) return true;
    for (let at = 0; more && at < more.length; at += 2) if (inRegion(atlas, region, more[at], more[at + 1])) return true;
    const band = { ax: from[0], ay: from[1], bx: to[0], by: to[1], more };
    const places = samplesOf(atlas, region);
    for (let at = 0; at < places.length; at += 2) if (offBand(band, region, places[at], places[at + 1]) <= km) return true;
    return false;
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
      const kept = bands.filter((older) => !covered(older));
      kept.push(fresh);
      // The places of the region it is measured at that the new band covers are its taker's now. (Bands let go
      // for being too many may have held places nothing newer covers: those are asked again.)
      const names = marked.get(region);
      if (kept.length > CLAIMS_PER_REGION_MOST) {
        kept.splice(0, kept.length - CLAIMS_PER_REGION_MOST);
        marked.delete(region);
      } else if (names) {
        const places = samplesOf(atlas, region);
        for (let at = 0; at < places.length; at += 2) if (under(fresh, region, places[at], places[at + 1])) names[at / 2] = fresh.o;
      }
      lists.set(region, kept);
      touch(region);
    }
  };

  return {
    holderAt,
    sharesOf,
    shareOf,
    openPlaces,
    nearestHeld,
    reaches,
    claim,
    // How far a place of a region is from a shape (as `claim` is given one), in kilometres: 0 inside it.
    offShape: (region, from, to, more, lng, lat) => offBand({ ax: from[0], ay: from[1], bx: to[0], by: to[1], more }, region, lng, lat),
    // Who holds each of the places a region is measured at (atlas.js samplesOf), in their order; null where no
    // band lies on it. Measured with its shares, once a change of its ground.
    namesOf: (region) => measure(region).names,
    // What has been measured of the regions with bands, to hand to a copy of this ground made from what
    // `write` gives (planner.js): the copy then asks nothing again that is known here.
    marks: () => new Map([...marked].map(([region, names]) => [region, [...names]])),
    // How many times a region's ground has changed.
    version: (region) => versions.get(region) ?? 0,
    // Whether any band lies on a region, and the regions that have any.
    has: (region) => lists.has(region),
    regions: () => [...lists.keys()].sort((a, b) => a - b),
    // The ways the bands of a region were laid along, of those a test says yes to: [lng, lat...], each band's
    // two ends and its middle. Where troops went (supply.js: carts go the way they came).
    waysOf: (region, wanted) => {
      const found = [];
      for (const band of lists.get(region) ?? []) {
        if (!wanted(band.o)) continue;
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
    // The ground as a world keeps it.
    write: () => {
      const claims = {};
      for (const region of [...lists.keys()].sort((a, b) => a - b)) {
        claims[atlas.regions[region].id] = lists.get(region).map((band) => [band.o, round(band.ax, 1e5), round(band.ay, 1e5), round(band.bx, 1e5), round(band.by, 1e5), round(band.r, 100), band.t, ...(band.more ? band.more.map((value) => round(value, 1e5)) : [])]);
      }
      return { clock, claims };
    },
  };
};
