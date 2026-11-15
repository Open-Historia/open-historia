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
//   bands       a formation ordered to take ground makes its own what it
//               covers: a band along the way it went that day, so many
//               kilometres to each side of it (taking.js). A band is kept as
//               the two ends of that day's way, its breadth, whose it is and
//               the day it was made. Nothing else. There are no cells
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

import { samplesOf } from "./atlas.js";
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
  const touched = new Set();
  let clock = Math.max(0, Math.round(Number(stored?.clock) || 0));

  const touch = (region) => {
    versions.set(region, (versions.get(region) ?? 0) + 1);
    touched.add(region);
  };
  // A difference of longitudes the short way round.
  const across = (degrees) => (flat ? degrees : degrees > 180 ? degrees - 360 : degrees < -180 ? degrees + 360 : degrees);
  // How far a place is from a band's middle line, in kilometres, on the region's own scale.
  const offBand = (band, region, lng, lat) => {
    const { kx, ky } = atlas.regions[region];
    const px = across(lng - band.ax) * kx;
    const py = (lat - band.ay) * ky;
    const ex = across(band.bx - band.ax) * kx;
    const ey = (band.by - band.ay) * ky;
    const length = ex * ex + ey * ey;
    let share = length > 0 ? (px * ex + py * ey) / length : 0;
    if (share < 0) share = 0;
    else if (share > 1) share = 1;
    const dx = px - ex * share;
    const dy = py - ey * share;
    return Math.sqrt(dx * dx + dy * dy);
  };

  for (const [id, rows] of Object.entries(stored?.claims && typeof stored.claims === "object" ? stored.claims : {})) {
    const region = atlas.indexOf.get(id);
    if (region === undefined) continue;
    const bands = [];
    for (const row of list(rows)) {
      const owner = clean(row?.[0]);
      const numbers = list(row).slice(1, 7).map(Number);
      if (!owner || numbers.length < 6 || !numbers.every(Number.isFinite) || !(numbers[4] > 0)) continue;
      bands.push({ o: owner, key: nameKey(owner), ax: numbers[0], ay: numbers[1], bx: numbers[2], by: numbers[3], r: numbers[4], t: numbers[5] });
    }
    if (bands.length > 0) lists.set(region, bands);
  }

  // Who holds a place: the maker of the newest band over it, else the region's holder in the records.
  // "" in the sea. `region` is the place's region where the caller already knows it.
  const holderAt = (lng, lat, region = atlas.regionAt(lng, lat)) => {
    if (region < 0) return "";
    const bands = lists.get(region);
    if (bands) {
      for (let at = bands.length - 1; at >= 0; at -= 1) if (offBand(bands[at], region, lng, lat) <= bands[at].r) return bands[at].o;
    }
    return holders.holder(region);
  };

  // How much of a region each holder has: Map of a holder's name as it is
  // compared -> { owner, share }, the shares adding up to 1. Measured again only when its ground has changed.
  const sharesOf = (region) => {
    const version = `${versions.get(region) ?? 0}|${holders.holder(region)}`;
    const kept = measured.get(region);
    if (kept && kept.version === version) return kept.shares;
    const shares = new Map();
    const bands = lists.get(region);
    if (!bands) {
      const holder = holders.holder(region);
      shares.set(nameKey(holder), { owner: holder, share: 1 });
    } else {
      const places = samplesOf(atlas, region);
      const each = 2 / places.length;
      for (let at = 0; at < places.length; at += 2) {
        const holder = holderAt(places[at], places[at + 1], region);
        const key = nameKey(holder);
        const entry = shares.get(key);
        if (entry) entry.share += each;
        else shares.set(key, { owner: holder, share: each });
      }
    }
    measured.set(region, { version, shares });
    return shares;
  };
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

  // Whether a band from one place to another, so many kilometres to each side, would cover any of a region.
  const reaches = (region, from, to, km) => {
    const band = { ax: from[0], ay: from[1], bx: to[0], by: to[1] };
    const places = samplesOf(atlas, region);
    for (let at = 0; at < places.length; at += 2) if (offBand(band, region, places[at], places[at + 1]) <= km) return true;
    return false;
  };

  // A band taken: from one place to another, so many kilometres to each side,
  // in each of the regions given (those its taker may take ground in). A band
  // an older one lies wholly under takes that one's place.
  const claim = (owner, from, to, km, regions) => {
    const name = clean(owner);
    if (!name || !(km > 0)) return;
    const band = { o: name, key: nameKey(name), ax: from[0], ay: from[1], bx: to[0], by: to[1], r: km, t: clock };
    for (const region of regions) {
      let bands = lists.get(region);
      if (!bands) {
        // Its own holder's band on ground nobody has taken of it changes nothing.
        if (nameKey(holders.holder(region)) === band.key) continue;
        bands = [];
        lists.set(region, bands);
      }
      // (Wholly under the new one: both its ends lie inside the new band by more than its own breadth.)
      const kept = bands.filter((older) => !(offBand(band, region, older.ax, older.ay) + older.r <= band.r && offBand(band, region, older.bx, older.by) + older.r <= band.r));
      kept.push({ ...band });
      if (kept.length > CLAIMS_PER_REGION_MOST) kept.splice(0, kept.length - CLAIMS_PER_REGION_MOST);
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
    // Whether any band lies on a region, and the regions that have any.
    has: (region) => lists.has(region),
    regions: () => [...lists.keys()].sort((a, b) => a - b),
    // A region's bands let go: its ground is its holder's in the records again, all of it.
    drop: (region) => {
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
        claims[atlas.regions[region].id] = lists.get(region).map((band) => [band.o, round(band.ax, 1e5), round(band.ay, 1e5), round(band.bx, 1e5), round(band.by, 1e5), round(band.r, 100), band.t]);
      }
      return { clock, claims };
    },
  };
};
