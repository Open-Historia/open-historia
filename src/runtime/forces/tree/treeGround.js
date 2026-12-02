/*! Open Historia — forces: the ground kept in the ground tree, as the engine asks it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The ground (ground.js's createGround, asked the same way: run.js, taking.js
// and the rest ask nothing different) kept in the ground tree (bintree.js), a
// prototype behind input.groundTree. Who holds a place is the leaf it lies in;
// nothing is traced, nothing is laid down in the evening, nothing is folded:
//
//   painting   troops paint ground from their own ways, as taking.js lays
//              them: a band along the way a part went, so many kilometres to
//              each side (or the shape a line swept, and its breadth round it).
//              Every leaf it covers becomes its painter's where its painter may
//              take it (`takes`); a leaf its edge crosses is halved down to
//              FRONT_DEPTH (under a kilometre) and the halves under its middle
//              taken. No stamp, no circle, no shape that was not walked
//   pockets    ground a ring closed round (taking.js fillSurrounded) falls by
//              flood: from the places it took, leaf to leaf across their
//              edges, through the old holder's ground in the region and no
//              further (nor nearer another place of the old holder's the ring
//              left out: `rivals`, as ground.js traceFill stops)
//   shares     of each region, the area each holder holds, kept as leaves
//              change (bintree.js held): exact, not counted at sample places
//   joined     each evening the halves alike are joined again (bintree.js
//              mergeAll): a front that moved on leaves big triangles behind it
//
// Ground nobody has painted is the region's holder in the records (hold 0), so
// a region handed over in the records is its new holder's at once, its border
// the map's own, exactly.
//
// Pure, the same on every machine, and runs in bare node.

import { inRegion, samplesOf } from "../atlas.js";
import { homeLng } from "../globe.js";
import { createGround as createRecordsGround } from "../ground.js";
import { nameKey } from "../parties.js";
import { CELLS, CELL_KM2, FRONT_DEPTH, MIXED, ROOTS, SEA, across as acrossOf, baseTree, cloneTree, codeOf, cornersOf, countOf, ensure, forEachLeaf, forEachLeafOf, locate, mergeAll, nodeHolding, regionBox as regionBoxOf, setHold, split } from "./bintree.js";
import { X_TURN, kmPerUnitAt, toLat, toLng, toX, toY } from "./project.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const round = (value, places) => Math.round(value * places) / places;
// Of a region held in parts, so many places deep inside each holder's ground are written (ground.js SPOTS_MOST).
const SPOTS_MOST = 4;
// How many spacings of a region's places out a place is looked for round a point (ground.js PLACE_NEAR_STEPS).
const PLACE_NEAR_STEPS = 8;
// Of the ways painted along, a place is kept for every square this many kilometres across (supply.js: carts go the way
// troops went).
const WAY_KM = 5;
// A speck shut in by a painter's ground is his: so many leaves of it at most, and so many square kilometres.
const HOLE_LEAVES_MOST = 12;
const HOLE_KM2_MOST = 4;

// ---- a band as the flat world has it -------------------------------------------------------------------------------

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
const turnOf = (ax, ay, bx, by, px, py) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
const crosses = (ax, ay, bx, by, cx, cy, dx, dy) => {
  const d1 = turnOf(cx, cy, dx, dy, ax, ay);
  const d2 = turnOf(cx, cy, dx, dy, bx, by);
  const d3 = turnOf(ax, ay, bx, by, cx, cy);
  const d4 = turnOf(ax, ay, bx, by, dx, dy);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
};
// A band: what it covers (its way, or the shape of corners going round) and its breadth, in kilometres east and north
// of its first corner, at the scale of the flat world where it lies; its box in units. `shift` moves it a turn of the
// world (a band over the 180th meridian is painted on both sides of it).
const bandOf = (from, to, km, more, shift = 0) => {
  const lng0 = Number(from[0]);
  const lat0 = Number(from[1]);
  const lngs = [lng0, lng0 + homeLng(Number(to[0]) - lng0)];
  const lats = [lat0, Number(to[1])];
  for (let at = 0; more && at + 1 < more.length; at += 2) {
    lngs.push(lng0 + homeLng(Number(more[at]) - lng0));
    lats.push(Number(more[at + 1]));
  }
  let middle = 0;
  for (const lat of lats) middle += lat;
  const [sx, sy] = kmPerUnitAt(middle / lats.length);
  const x0 = toX(homeLng(lng0)) + shift;
  const y0 = toY(lat0);
  const core = [];
  for (let at = 0; at < lngs.length; at += 1) core.push((toX(lngs[at]) - toX(lng0)) * sx, (toY(lats[at]) - y0) * sy);
  // (A way of no length is the place it stood.)
  if (core.length === 4 && core[2] === 0 && core[3] === 0) core.length = 2;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (let at = 0; at < core.length; at += 2) {
    west = Math.min(west, core[at]);
    east = Math.max(east, core[at]);
    south = Math.min(south, core[at + 1]);
    north = Math.max(north, core[at + 1]);
  }
  return { x0, y0, sx, sy, core, r: km, west: x0 + (west - km) / sx, east: x0 + (east + km) / sx, south: y0 + (south - km) / sy, north: y0 + (north + km) / sy };
};
// How far a place (kilometres from the band's first corner) is from what a band covers: 0 inside its shape.
const offCore = (band, px, py) => {
  const { core } = band;
  if (core.length === 2) {
    const dx = px - core[0];
    const dy = py - core[1];
    return Math.sqrt(dx * dx + dy * dy);
  }
  if (core.length === 4) return offStretch(px, py, core[0], core[1], core[2], core[3]);
  let least = Infinity;
  let left = 0;
  let right = 0;
  const corners = core.length / 2;
  for (let at = 0; at < corners; at += 1) {
    const ax = core[at * 2];
    const ay = core[at * 2 + 1];
    const bx = core[((at + 1) % corners) * 2];
    const by = core[((at + 1) % corners) * 2 + 1];
    const turn = turnOf(ax, ay, bx, by, px, py);
    if (turn > 0) left += 1;
    else if (turn < 0) right += 1;
    least = Math.min(least, offStretch(px, py, ax, ay, bx, by));
  }
  return left === corners || right === corners ? 0 : least;
};
// How a triangle (its corners in units) lies to a band: 0 apart, 1 partly under it, 2 wholly under it.
const km = new Float64Array(6);
const lieOf = (band, v) => {
  const { x0, y0, sx, sy, core, r } = band;
  for (let at = 0; at < 6; at += 2) {
    km[at] = (v[at] - x0) * sx;
    km[at + 1] = (v[at + 1] - y0) * sy;
  }
  const d0 = offCore(band, km[0], km[1]);
  const d1 = offCore(band, km[2], km[3]);
  const d2 = offCore(band, km[4], km[5]);
  if (d0 <= r && d1 <= r && d2 <= r) return 2;
  if (d0 <= r || d1 <= r || d2 <= r) return 1;
  // (Nearer than its breadth somewhere along an edge, or what it covers within the triangle.)
  const corners = core.length / 2;
  for (let at = 0; at < corners; at += 1) {
    const px = core[at * 2];
    const py = core[at * 2 + 1];
    const one = turnOf(km[0], km[1], km[2], km[3], px, py);
    const two = turnOf(km[2], km[3], km[4], km[5], px, py);
    const three = turnOf(km[4], km[5], km[0], km[1], px, py);
    if ((one >= 0 && two >= 0 && three >= 0) || (one <= 0 && two <= 0 && three <= 0)) return 1;
    for (let edge = 0; edge < 6; edge += 2) {
      if (offStretch(px, py, km[edge], km[edge + 1], km[(edge + 2) % 6], km[(edge + 3) % 6]) <= r) return 1;
    }
  }
  if (corners >= 2) {
    const sides = corners === 2 ? 1 : corners;
    for (let at = 0; at < sides; at += 1) {
      const ax = core[at * 2];
      const ay = core[at * 2 + 1];
      const bx = core[((at + 1) % corners) * 2];
      const by = core[((at + 1) % corners) * 2 + 1];
      for (let edge = 0; edge < 6; edge += 2) if (crosses(ax, ay, bx, by, km[edge], km[edge + 1], km[(edge + 2) % 6], km[(edge + 3) % 6])) return 1;
    }
  }
  return 0;
};
const middleUnder = (band, v) => offCore(band, (((v[0] + v[2] + v[4]) / 3) - band.x0) * band.sx, (((v[1] + v[3] + v[5]) / 3) - band.y0) * band.sy) <= band.r;

// ---- the ground ----------------------------------------------------------------------------------------------------

// The ground of a world, kept in the ground tree.
//   holders   who holds each region in the records (parties.js holdersOf)
//   stored    { clock, tree } as a world keeps them (write); { claims } of today's ground (ground.js) are read into the tree
//             once (convertRecords); `resume`: the ground as a checkpoint of it left it
export const createTreeGround = (atlas, holders, stored = {}) => {
  const { t: base, map } = baseTree(atlas);
  const resume = stored?.resume ?? null;
  // (`stored.state`: the tree of the war a copy is made of, as snapshot gave it: copied, not read again from its codes.)
  const given = stored?.state?.t ? stored.state : null;
  const s = resume ?? {
    t: cloneTree(given ? given.t : base),
    names: given ? [...given.names] : [""],
    clock: Math.max(0, Math.round(Number(stored?.clock) || 0)),
    versions: new Map(),
    touched: new Set(),
    laid: new Map(),
    ways: new Map(),
    settled: new Set(),
    pending: new Set(),
  };
  // How deep a front is painted: FRONT_DEPTH; in a copy of the war trying a plan (`daily` false: constants.js
  // TRIAL_FIDELITY, where today's ground is worked out coarsely too), four halvings coarser (3.6 km), and its halves are
  // not joined again in the evening (it lives four days).
  const trial = stored?.daily === false;
  const paintDepth = trial ? FRONT_DEPTH - 4 : FRONT_DEPTH;
  const codes = new Map(s.names.map((name, code) => [nameKey(name), code]));
  codes.delete("");
  const v = new Float64Array(6);
  const t = () => s.t;

  const codeFor = (name) => {
    const key = nameKey(name);
    let code = codes.get(key);
    if (code === undefined) {
      code = s.names.length;
      if (code >= SEA) throw new Error("The ground tree keeps no more holders.");
      s.names.push(clean(name));
      codes.set(key, code);
    }
    return code;
  };
  // A region's base: who holds it in the records ("" for none).
  const baseName = (region) => (region === SEA || region < 0 ? "" : holders.holder(region));
  const holderOfLeaf = (n, region = s.t.reg[n]) => (s.t.hold[n] ? s.names[s.t.hold[n]] : baseName(region));
  // The hold a leaf of a region is given for a holder: 0 where that is its holder in the records.
  const holdFor = (region, code) => (code && nameKey(s.names[code]) === nameKey(baseName(region)) ? 0 : code);

  const touch = (region) => {
    s.versions.set(region, (s.versions.get(region) ?? 0) + 1);
    s.touched.add(region);
  };
  const onSplit = (n) => s.pending.add(n);
  const leafAt = (lng, lat) => {
    const x = toX(homeLng(Number(lng)));
    return x >= X_TURN ? -1 : locate(s.t, x, toY(Number(lat)));
  };

  // Who holds a place: the leaf it lies in, painted, else the holder of its region in the records. "" in the sea.
  // (A place in a small leaf a border runs through, the leaf another region's by its middle: the place is of its own
  // region, held as that region's leaf beside it is. Painting cuts such leaves down to FRONT_DEPTH; read by the leaf, the
  // place's own region's painter left a sliver along every border the front reached.)
  const holderAt = (lng, lat, region = atlas.regionAt(lng, lat)) => {
    if (region < 0) return "";
    const t = s.t;
    // (A region nobody has painted is its holder's in the records, all of it: nothing to look for.)
    if (!t.held.has(region)) return holders.holder(region);
    let n = leafAt(lng, lat);
    if (n >= 0 && t.reg[n] !== region && (t.flag[n] & MIXED) && t.depth[n] >= FRONT_DEPTH - 2) {
      for (let edge = 0; edge < 3; edge += 1) {
        const m = acrossLeaf(n, edge);
        if (m >= 0 && t.reg[m] === region) {
          n = m;
          break;
        }
      }
    }
    if (n < 0 || !t.hold[n]) return holders.holder(region);
    return s.names[t.hold[n]];
  };

  // How much of a region each holder has: Map of a holder's name as it is compared -> { owner, share }, the shares
  // adding up to 1: the area of its leaves, against the region's.
  const measured = new Map();
  const sharesOf = (region) => {
    const version = s.versions.get(region) ?? 0;
    const base = holders.holder(region);
    const kept = measured.get(region);
    if (kept && kept.version === version && kept.base === base) return kept.shares;
    const shares = new Map();
    const each = s.t.held.get(region);
    const area = atlas.regions[region].areaKm2;
    let painted = 0;
    const entries = [];
    for (const [code, cells] of each ?? []) {
      const km2 = cells * CELL_KM2;
      painted += km2;
      entries.push([s.names[code], km2]);
    }
    const whole = Math.max(area, painted);
    const add = (owner, share) => {
      const key = nameKey(owner);
      const entry = shares.get(key);
      if (entry) entry.share += share;
      else shares.set(key, { owner, share });
    };
    if (whole > painted) add(base, (whole - painted) / whole);
    for (const [owner, km2] of entries) add(owner, whole > 0 ? km2 / whole : 0);
    if (shares.size === 0) shares.set(nameKey(base), { owner: base, share: 1 });
    measured.set(region, { version, base, shares });
    return shares;
  };
  const shareOf = (region, wanted) => {
    let total = 0;
    for (const entry of sharesOf(region).values()) if (wanted(entry.owner)) total += entry.share;
    return total;
  };
  // Whether anybody but its holder in the records holds any of a region.
  const has = (region) => {
    const each = s.t.held.get(region);
    if (!each) return false;
    const base = nameKey(holders.holder(region));
    for (const code of each.keys()) if (nameKey(s.names[code]) !== base) return true;
    return false;
  };

  // Who holds each of the places a region is measured at (atlas.js samplesOf), in their order.
  const named = new Map();
  const namesOf = (region) => {
    const version = s.versions.get(region) ?? 0;
    const base = holders.holder(region);
    const kept = named.get(region);
    if (kept && kept.version === version && kept.base === base) return kept.names;
    const places = samplesOf(atlas, region);
    const names = new Array(places.length / 2);
    for (let at = 0; at < names.length; at += 1) names[at] = holderAt(places[at * 2], places[at * 2 + 1], region);
    named.set(region, { version, base, names });
    return names;
  };
  const openPlaces = (region, wanted) => {
    const places = samplesOf(atlas, region);
    const names = namesOf(region);
    const open = [];
    for (let at = 0; at < names.length; at += 1) if (!wanted(names[at])) open.push(places[at * 2], places[at * 2 + 1]);
    return open;
  };
  const nearestHeld = (region, lng, lat, wanted, within) => {
    const { kx, ky } = atlas.regions[region];
    const places = samplesOf(atlas, region);
    const names = namesOf(region);
    let best = null;
    let least = within;
    for (let at = 0; at < places.length; at += 2) {
      const dx = homeLng(places[at] - lng) * kx;
      const dy = (places[at + 1] - lat) * ky;
      const far = Math.sqrt(dx * dx + dy * dy);
      if (far > least || !wanted(names[at / 2])) continue;
      least = far;
      best = { at: [places[at], places[at + 1]], km: far };
    }
    return best;
  };

  // Whether a band may cover any of a region: their boxes meet (what it covers of it is found leaf by leaf: claim).
  const reaches = (region, from, to, breadth, more = null) => {
    const record = atlas.regions[region];
    const band = bandOf(from, to, breadth, more);
    for (const shape of record.shapes) {
      for (const turn of [0, -360, 360]) {
        const west = toX(shape.west + turn);
        const east = toX(shape.east + turn);
        if (band.east < west || band.west > east || band.north < toY(shape.south) || band.south > toY(shape.north)) continue;
        return true;
      }
    }
    return false;
  };

  // A band painted: every leaf under it that `want(n)` gives a new hold (else -1) takes it. Leaves its edge crosses are
  // halved down to FRONT_DEPTH, and those whose middle it covers there are taken. The regions it changed are touched.
  const paint = (band, want, changed, painted = null) => {
    const stack = [];
    // (From the deepest node that holds all of the band's box.)
    const top = nodeHolding(s.t, band.west, band.south, band.east, band.north);
    if (top >= 0) stack.push(top);
    else for (let n = ROOTS - 1; n >= 0; n -= 1) stack.push(n);
    while (stack.length > 0) {
      const n = stack.pop();
      const tree = s.t;
      cornersOf(tree, n, v);
      if (Math.max(v[0], v[2], v[4]) < band.west || Math.min(v[0], v[2], v[4]) > band.east || Math.max(v[1], v[3], v[5]) < band.south || Math.min(v[1], v[3], v[5]) > band.north) continue;
      const lie = lieOf(band, v);
      if (lie === 0) continue;
      if (tree.kid[n] >= 0) {
        stack.push(tree.kid[n] + 1, tree.kid[n]);
        continue;
      }
      const mixed = tree.flag[n] & MIXED;
      if (tree.depth[n] < paintDepth && (mixed || lie === 1)) {
        // (Halved only where it would change: ground under it already its painter's, or not his to take, is left whole.)
        if (!mixed && want(n) < 0) continue;
        split(s.t, map, n, onSplit);
        stack.push(s.t.kid[n] + 1, s.t.kid[n]);
        continue;
      }
      if (lie === 1 && !middleUnder(band, v)) continue;
      const hold = want(n);
      if (hold < 0 || hold === tree.hold[n]) continue;
      setHold(tree, n, hold);
      s.pending.add(tree.up[n]);
      changed.add(tree.reg[n]);
      if (painted) painted.push(n);
    }
  };
  const paintBand = (from, to, breadth, more, want, changed, painted = null) => {
    const band = bandOf(from, to, breadth, more);
    paint(band, want, changed, painted);
    if (band.west < 0) paint(bandOf(from, to, breadth, more, X_TURN), want, changed, painted);
    if (band.east > X_TURN) paint(bandOf(from, to, breadth, more, -X_TURN), want, changed, painted);
  };
  // Specks left between a band's leaves and the painter's ground round them: where ground the painter may take lies
  // shut in by his own on every side, no more than a few leaves of it (HOLE_LEAVES_MOST, HOLE_KM2_MOST: a leaf's middle
  // a band's edge missed), it is his, as ground a ring closes round falls (by flood, through what he may take).
  const closeSpecks = (painted, want, owned, changed) => {
    const tried = new Set();
    for (const n of painted) {
      if (s.t.kid[n] >= 0) continue;
      for (let edge = 0; edge < 3; edge += 1) {
        const first = acrossLeaf(n, edge);
        if (first < 0 || tried.has(first) || want(first) < 0) continue;
        const speck = [first];
        const seen = new Set([first]);
        tried.add(first);
        let shut = true;
        let cells = 0;
        for (let at = 0; at < speck.length && shut; at += 1) {
          cells += CELLS[s.t.depth[speck[at]]];
          if (speck.length > HOLE_LEAVES_MOST || cells * CELL_KM2 > HOLE_KM2_MOST) shut = false;
          for (let side = 0; side < 3 && shut; side += 1) {
            const next = acrossLeaf(speck[at], side);
            if (next < 0) shut = false;
            else if (seen.has(next) || owned(next)) continue;
            else if (want(next) < 0) shut = false;
            else {
              seen.add(next);
              tried.add(next);
              speck.push(next);
            }
          }
        }
        if (!shut) continue;
        for (const leaf of speck) {
          setHold(s.t, leaf, want(leaf));
          s.pending.add(s.t.up[leaf]);
          changed.add(s.t.reg[leaf]);
        }
      }
    }
  };
  // What was painted where, for laidSince and waysOf.
  const noteLaid = (region, name) => {
    const each = s.laid.get(region) ?? s.laid.set(region, []).get(region);
    const last = each[each.length - 1];
    if (last && last.t === s.clock) {
      if (!last.names.includes(name)) last.names.push(name);
    } else each.push({ t: s.clock, names: [name] });
  };
  const noteWay = (region, name, lng, lat) => {
    const record = atlas.regions[region];
    const cell = `${Math.floor((homeLng(lng) * record.kx) / WAY_KM)}|${Math.floor((lat * record.ky) / WAY_KM)}|${nameKey(name)}`;
    const each = s.ways.get(region) ?? s.ways.set(region, new Map()).get(region);
    if (!each.has(cell)) each.set(cell, [lng, lat, name]);
  };

  // A band taken (ground.js claim): from one place to another (with `more`, the shape those corners make), so many
  // kilometres to each side, in the regions given; with `takes`, only of those it takes ground of.
  const claim = (owner, from, to, breadth, regions, more = null, takes = null) => {
    const name = clean(owner);
    if (!name || !(breadth > 0)) return;
    const code = codeFor(name);
    const key = nameKey(name);
    const allowed = new Set(list(regions));
    if (allowed.size === 0) return;
    const want = (n) => {
      const tree = s.t;
      const region = tree.reg[n];
      if (region === SEA || !allowed.has(region)) return -1;
      const hold = holdFor(region, code);
      if (hold === tree.hold[n]) return -1;
      const now = holderOfLeaf(n, region);
      if (nameKey(now) === key) return hold;
      if (takes && now && !takes(now)) return -1;
      return hold;
    };
    const changed = new Set();
    const painted = [];
    paintBand(from, to, breadth, more, want, changed, painted);
    if (painted.length > 0) closeSpecks(painted, want, (n) => nameKey(holderOfLeaf(n)) === key, changed);
    // (The way it was laid along, a place every WAY_KM, in each region of it painted: where carts can go.)
    const { kx, ky } = atlas.regions[[...allowed][0]];
    const ex = homeLng(to[0] - from[0]) * kx;
    const ey = (to[1] - from[1]) * ky;
    const length = Math.sqrt(ex * ex + ey * ey);
    const steps = Math.min(64, Math.max(1, Math.ceil(length / WAY_KM)));
    for (let step = 0; step <= steps; step += 1) {
      const lng = from[0] + (homeLng(to[0] - from[0]) * step) / steps;
      const lat = from[1] + ((to[1] - from[1]) * step) / steps;
      const region = atlas.regionAt(lng, lat);
      if (allowed.has(region)) noteWay(region, name, lng, lat);
    }
    for (const region of allowed) {
      noteLaid(region, name);
      if (changed.has(region)) {
        s.settled.delete(region);
        touch(region);
      }
    }
  };

  // The places of a region filed by squares (ground.js placesFiled), for the place nearest a point.
  const placesFiled = (region) => {
    const record = atlas.regions[region];
    if (record.treePlaces) return record.treePlaces;
    const places = samplesOf(atlas, region);
    const count = places.length / 2;
    const spacing = Math.sqrt(record.areaKm2 / Math.max(1, count)) || 1;
    const filed = new Map();
    for (let at = 0; at < count; at += 1) {
      const key = `${Math.floor((homeLng(places[at * 2] - places[0]) * record.kx) / spacing)}|${Math.floor(((places[at * 2 + 1] - places[1]) * record.ky) / spacing)}`;
      const bucket = filed.get(key);
      if (bucket) bucket.push(at);
      else filed.set(key, [at]);
    }
    record.treePlaces = { places, spacing, filed };
    return record.treePlaces;
  };
  const placeNear = (region, lng, lat, wanted) => {
    const { places, spacing, filed } = placesFiled(region);
    const { kx, ky } = atlas.regions[region];
    const px = homeLng(lng - places[0]) * kx;
    const py = (lat - places[1]) * ky;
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
            const x = homeLng(places[at * 2] - places[0]) * kx - px;
            const y = (places[at * 2 + 1] - places[1]) * ky - py;
            const far = x * x + y * y;
            if (far < least || (far === least && at < best)) {
              least = far;
              best = at;
            }
          }
        }
      }
      if (best >= 0 && ring * spacing >= Math.sqrt(least)) break;
    }
    return best;
  };
  // A leaf halved and halved again where a test says it is rough (the map's borders run through it, ...), down to
  // FRONT_DEPTH.
  const refine = (n, rough) => {
    if (s.t.kid[n] < 0) {
      if (s.t.depth[n] >= paintDepth || !rough(n)) return;
      split(s.t, map, n, onSplit);
    }
    const c = s.t.kid[n];
    refine(c, rough);
    refine(c + 1, rough);
  };

  // Ground a ring closed round falls (ground.js fill): in a region, from the places it took (indices into samplesOf;
  // and `starts`, narrow ground: taking.js closeNarrow), flooding leaf to leaf through what those named held of the
  // region, never past what `within` says was closed round, nor to ground nearer a place of theirs the ring left out.
  // Returns { fill, o, places, leaves, shape: [] } (the map draws the tree, not an outline), or null for nothing taken.
  const fill = (owner, region, places, fromNames, { starts = null, within = null } = {}) => {
    const name = clean(owner);
    const fromList = [...new Set(list(fromNames).map(clean).filter(Boolean))];
    const all = samplesOf(atlas, region);
    const taken = new Set(list(places).filter((place) => Number.isInteger(place) && place >= 0 && place < all.length / 2));
    const narrow = typeof within === "function" && Array.isArray(starts) && starts.length > 0;
    if (!name || fromList.length === 0 || (taken.size === 0 && !narrow)) return null;
    const from = new Set(fromList.map(nameKey));
    const names = namesOf(region);
    const rivals = new Set();
    for (let place = 0; place < names.length; place += 1) if (!taken.has(place) && from.has(nameKey(names[place]))) rivals.add(place);
    const seeds = [];
    for (const place of [...taken].sort((one, other) => one - other)) seeds.push([all[place * 2], all[place * 2 + 1]]);
    for (const start of narrow ? starts : []) seeds.push([Number(start[0]), Number(start[1])]);
    const middleOf = (n) => {
      cornersOf(s.t, n, v);
      return [toLng((v[0] + v[2] + v[4]) / 3), toLat((v[1] + v[3] + v[5]) / 3)];
    };
    // Whether a place lies in what was closed round: within it (narrow ground), or nearer a place taken than a place
    // of theirs the ring left out.
    const closed = (lng, lat) => (narrow ? within(lng, lat) : !rivals.has(placeNear(region, lng, lat, (place) => taken.has(place) || rivals.has(place))));
    // (A leaf larger than the edge of what was closed round, partly in it: halved until it is not, down to FRONT_DEPTH.)
    const doubtful = (n) => {
      if (s.t.depth[n] >= paintDepth || (!narrow && rivals.size === 0)) return false;
      cornersOf(s.t, n, v);
      const corners = [v[0], v[1], v[2], v[3], v[4], v[5]];
      const first = closed(toLng((corners[0] + corners[2] + corners[4]) / 3), toLat((corners[1] + corners[3] + corners[5]) / 3));
      for (let at = 0; at < 6; at += 2) if (closed(toLng(corners[at]), toLat(corners[at + 1])) !== first) return true;
      return false;
    };
    // (Through the old holder's ground: a leaf of the region, or one the region's border runs through.)
    // (A small leaf the region's border runs through, another region's by its middle, is passed through, not taken:
    // the sliver of the region in it is read as the region's leaf beside it (holderAt).)
    const passage = (n) => s.t.reg[n] !== region && (s.t.flag[n] & MIXED) && s.t.depth[n] >= FRONT_DEPTH - 2;
    const through = (n, strict) => {
      const tree = s.t;
      const own = tree.reg[n] === region;
      if (!own && !(tree.flag[n] & MIXED)) return false;
      if (!own && strict && !passage(n)) return false;
      if (!from.has(nameKey(tree.hold[n] ? s.names[tree.hold[n]] : (strict ? baseName(region) : baseName(own ? region : tree.reg[n]) || baseName(region))))) return false;
      if (!narrow && rivals.size === 0) return true;
      if (!strict && doubtful(n)) return true;
      const [lng, lat] = middleOf(n);
      return closed(lng, lat);
    };
    const floodFrom = (strict) => {
      const seen = new Set();
      const out = [];
      const consider = (n) => {
        if (n < 0 || seen.has(n)) return;
        seen.add(n);
        if (through(n, strict)) out.push(n);
      };
      for (const [lng, lat] of seeds) consider(leafAt(lng, lat));
      for (let at = 0; at < out.length; at += 1) {
        const n = out[at];
        for (let edge = 0; edge < 3; edge += 1) consider(acrossLeaf(n, edge));
      }
      return out;
    };
    // First the region's border is cut fine where the flood meets it (over and over, as cutting it reaches new ground),
    // then the flood is made through the region's own leaves alone.
    const rough = (n) => s.t.kid[n] < 0 && s.t.depth[n] < paintDepth && ((s.t.flag[n] & MIXED) || doubtful(n));
    for (let pass = 0; pass < 12; pass += 1) {
      const coarse = floodFrom(false).filter(rough);
      if (coarse.length === 0) break;
      for (const n of coarse) refine(n, rough);
    }
    const leaves = floodFrom(true).filter((n) => s.t.reg[n] === region);
    if (leaves.length === 0) return null;
    const code = codeFor(name);
    const hold = holdFor(region, code);
    for (const n of leaves) {
      if (s.t.hold[n] === hold) continue;
      setHold(s.t, n, hold);
      s.pending.add(s.t.up[n]);
    }
    noteLaid(region, name);
    s.settled.delete(region);
    touch(region);
    return { fill: true, o: name, places: taken, leaves: leaves.length, shape: [] };
  };
  const acrossLeaf = (n, edge) => acrossOf(s.t, n, edge);

  // Everyone who holds any of a region: [{ owner, share }].
  const presentIn = (region) => [...sharesOf(region).values()].filter((entry) => entry.owner && entry.share > 0);
  // Each leaf of a region painted, told to `visit(n)`.
  const eachPainted = (region, visit) => {
    if (!s.t.held.has(region)) return;
    forEachLeafOf(s.t, map, region, (n) => {
      if (s.t.hold[n]) visit(n);
    });
  };
  const handOver = (region, fromName, to) => {
    const fromKey = nameKey(fromName);
    const name = clean(to);
    if (!fromKey || !name) return;
    const hold = holdFor(region, codeFor(name));
    let any = false;
    eachPainted(region, (n) => {
      if (nameKey(s.names[s.t.hold[n]]) !== fromKey) return;
      setHold(s.t, n, hold);
      s.pending.add(s.t.up[n]);
      any = true;
    });
    // (Ground of the region it held by the records is handed over only where it was painted: as ground.js hands over
    // its records alone.)
    for (const entry of s.laid.get(region) ?? []) entry.names = [...new Set(entry.names.map((other) => (nameKey(other) === fromKey ? name : other)))];
    if (any) touch(region);
  };
  // Of the leaves of a region painted, those a test does not keep are its holder's in the records again.
  const drop = (region, keep = null) => {
    eachPainted(region, (n) => {
      if (keep && keep(s.names[s.t.hold[n]])) return;
      setHold(s.t, n, 0);
      s.pending.add(s.t.up[n]);
    });
    s.laid.delete(region);
    s.ways.delete(region);
    touch(region);
  };
  // A region settled (taking.js settleRegion): its ground stays as the war left it, owned. Ground of its holder in
  // the records is 0 again (and joins), the rest is kept as it is: there is nothing to trace.
  // (Its ground as it stood when it was traced (trace, before the records were changed and its war's ground let go:
  // taking.js settleRegion) is laid again, each holder's as it was, its new holder's in the records as 0.)
  const traced = new Map();
  const traceRegion = (region) => {
    if (traced.get(region)?.clock === s.clock && traced.get(region).version === (s.versions.get(region) ?? 0)) return;
    const leaves = [];
    forEachLeafOf(s.t, map, region, (n) => leaves.push(codeOf(s.t, n), s.t.depth[n], holderOfLeaf(n, region)));
    traced.set(region, { clock: s.clock, version: s.versions.get(region) ?? 0, leaves });
  };
  const settle = (region) => {
    const was = traced.get(region);
    traced.delete(region);
    if (was) {
      for (let at = 0; at < was.leaves.length; at += 3) {
        const hold = holdFor(region, codeFor(was.leaves[at + 2]));
        const mark = (k) => {
          if (s.t.kid[k] >= 0) {
            mark(s.t.kid[k]);
            mark(s.t.kid[k] + 1);
          } else if (s.t.reg[k] === region && s.t.hold[k] !== hold) {
            setHold(s.t, k, hold);
            s.pending.add(s.t.up[k]);
          }
        };
        mark(ensure(s.t, map, was.leaves[at], was.leaves[at + 1]));
      }
    }
    const base = nameKey(holders.holder(region));
    eachPainted(region, (n) => {
      if (nameKey(s.names[s.t.hold[n]]) !== base) return;
      setHold(s.t, n, 0);
      s.pending.add(s.t.up[n]);
    });
    s.settled.add(region);
    s.laid.delete(region);
    touch(region);
  };

  // Of a region held in parts, a few places deep inside each holder's ground (ground.js spotsOf, from the same places).
  const edgeKm = (region) => {
    const record = atlas.regions[region];
    if (record.edgeKm) return record.edgeKm;
    const places = samplesOf(atlas, region);
    const out = new Float64Array(places.length / 2);
    for (let place = 0; place < out.length; place += 1) {
      let least = Infinity;
      for (const shape of record.shapes) {
        for (const { xs, ys } of shape.rings) {
          for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) {
            const far = offStretch(homeLng(places[place * 2] - xs[before]) * record.kx, (places[place * 2 + 1] - ys[before]) * record.ky, 0, 0, homeLng(xs[at] - xs[before]) * record.kx, (ys[at] - ys[before]) * record.ky);
            if (far < least) least = far;
          }
        }
      }
      out[place] = least;
    }
    record.edgeKm = out;
    return out;
  };
  const spotsOf = (region) => {
    const names = namesOf(region);
    const places = samplesOf(atlas, region);
    const record = atlas.regions[region];
    const edge = edgeKm(region);
    const held = new Map();
    for (let place = 0; place < names.length; place += 1) {
      const key = nameKey(names[place]);
      const entry = held.get(key) ?? held.set(key, { owner: names[place], places: [] }).get(key);
      entry.places.push(place);
    }
    if (held.size < 2) return null;
    const apart = (one, other) => {
      const dx = homeLng(places[one * 2] - places[other * 2]) * record.kx;
      const dy = (places[one * 2 + 1] - places[other * 2 + 1]) * record.ky;
      return dx * dx + dy * dy;
    };
    const made = new Map();
    for (const [key, { owner, places: mine }] of held) {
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
    return made;
  };

  const regions = () => [...s.t.held.keys()].sort((one, other) => one - other);

  // The ground as a world keeps it (writeTree), with each region's holder in the records and shares.
  const write = () => {
    const bases = {};
    const shares = {};
    for (const region of regions()) {
      const id = atlas.regions[region].id;
      bases[id] = holders.holder(region);
      const each = {};
      for (const entry of sharesOf(region).values()) if (entry.owner && entry.share > 0) each[entry.owner] = round(entry.share, 1e4);
      shares[id] = each;
    }
    return { clock: s.clock, claims: {}, bases, shares, tree: writeTree(s.t, map, s.names, holders) };
  };

  if (!resume) {
    const kept = stored?.tree;
    // (A copy of a war is made on the tree copied whole.)
    if (given) s.pending.clear();
    else if (kept && typeof kept === "object") readTree(s.t, map, kept, codeFor, holders);
    else if (stored?.claims && typeof stored.claims === "object" && Object.keys(stored.claims).length > 0) convertRecords(s.t, map, createRecordsGround(atlas, holders, stored), codeFor, holders, onSplit);
    mergeAll(s.t, map, s.pending);
    s.pending.clear();
  }

  return {
    tree: t,
    map,
    names: () => s.names,
    checkpoint: (copy) => ({ shared: [], state: copy(s) }),
    // The tree as it stands, copied, for a copy of the war to be made on (planner.js trialPacketOf): { t, names }.
    snapshot: () => ({ t: cloneTree(s.t), names: [...s.names] }),
    holderAt,
    sharesOf,
    shareOf,
    openPlaces,
    nearestHeld,
    reaches,
    claim,
    fill,
    // (Nothing is traced: a region settled keeps its leaves, as they stood when it was asked to trace them (settle).
    // Told as an outline of nothing but its name.)
    trace: (region, name) => {
      traceRegion(region);
      return [[[["tree", clean(name)]]]];
    },
    presentIn,
    handOver,
    spots: () => {
      const out = {};
      for (const region of regions()) {
        const made = spotsOf(region);
        if (!made) continue;
        const each = {};
        for (const { owner, spots } of made.values()) if (owner) each[owner] = spots;
        if (Object.keys(each).length > 1) out[atlas.regions[region].id] = each;
      }
      return out;
    },
    settle,
    settled: (region) => !has(region) || s.settled.has(region),
    namesOf,
    marks: () => new Map(),
    version: (region) => s.versions.get(region) ?? 0,
    has,
    laidSince: (region, day, wanted) => {
      for (const { t: on, names } of s.laid.get(region) ?? []) if (on >= day && names.some(wanted)) return true;
      return false;
    },
    regions,
    waysOf: (region, wanted) => {
      const found = [];
      for (const [lng, lat, name] of s.ways.get(region)?.values() ?? []) if (wanted(name)) found.push(lng, lat);
      return found;
    },
    drop,
    // (Nothing is laid down: the leaves are the ground.)
    layDown: () => {},
    touch,
    changed: () => {
      const out = [...s.touched].sort((one, other) => one - other);
      s.touched.clear();
      return out;
    },
    clock: () => s.clock,
    // The evening: halves alike joined again (a front that moved on leaves big triangles behind it), and the day turns.
    tick: () => {
      if (!trial) mergeAll(s.t, map, s.pending);
      s.pending.clear();
      s.clock += 1;
    },
    write,
    gone: () => ({}),
    // What the tree is: its leaves and nodes, and the room its arrays take.
    stats: () => ({ ...countOf(s.t), bytes: s.t.cap * 23, holders: s.names.length - 1 }),
  };
};

// ---- the tree as a world keeps it ----------------------------------------------------------------------------------

// The painted leaves of each region, in the tree's order: { v: 1, names: [...], regions: { regionId: { c: [gap, depth,
// gap, depth, ...], h: [name, count, name, count, ...] } } }. A leaf is named by its code (bintree.js codeOf); `gap` is
// how far its code lies past the end of the leaf before it (0 where they touch), so a run of leaves is a run of 0s.
// `h` is who holds them, run by run: an index into `names`.
export const writeTree = (t, map, names, holders = null) => {
  const out = { v: 1, names: [], regions: {} };
  const index = new Map();
  for (const region of [...t.held.keys()].sort((one, other) => one - other)) {
    const c = [];
    const h = [];
    let end = 0;
    let last = -1;
    forEachLeafOf(t, map, region, (n) => {
      const hold = t.hold[n];
      if (!hold) return;
      const code = codeOf(t, n);
      c.push(code - end, t.depth[n]);
      end = code + CELLS[t.depth[n]];
      const name = names[hold];
      let at = index.get(name);
      if (at === undefined) {
        at = out.names.length;
        out.names.push(name);
        index.set(name, at);
      }
      if (at === last) h[h.length - 1] += 1;
      else {
        h.push(at, 1);
        last = at;
      }
    });
    if (c.length > 0) out.regions[map.atlas.regions[region].id] = { c, h };
  }
  return out;
};
// A world's tree read into one made from the map: each leaf made where the tree is coarser and given its holder.
export const readTree = (t, map, kept, codeFor, holders) => {
  const names = list(kept?.names).map(clean);
  for (const [id, row] of Object.entries(kept?.regions && typeof kept.regions === "object" ? kept.regions : {})) {
    const region = map.atlas.indexOf.get(id);
    if (region === undefined) continue;
    const c = list(row?.c).map(Number);
    const h = list(row?.h).map(Number);
    let end = 0;
    let run = 0;
    let left = 0;
    for (let at = 0; at + 1 < c.length; at += 2) {
      const code = end + c[at];
      const depth = c[at + 1];
      if (!Number.isFinite(code) || !(depth >= 0 && depth <= 40)) break;
      end = code + CELLS[depth];
      while (left <= 0 && run + 1 < h.length) {
        left = h[run + 1];
        run += 2;
      }
      left -= 1;
      const name = names[h[run - 2]] ?? "";
      if (!name) continue;
      const n = ensure(t, map, code, depth);
      const hold = nameKey(name) === nameKey(holders.holder(region)) ? 0 : codeFor(name);
      const mark = (k) => {
        if (t.kid[k] >= 0) {
          mark(t.kid[k]);
          mark(t.kid[k] + 1);
        } else setHold(t, k, hold);
      };
      mark(n);
    }
  }
};
// Today's ground (ground.js: bands, fills, parts, days' takings) read into the tree, once: in each region with ground
// taken in it, a leaf is asked who holds its middle and its corners (just inside them), and halved down to FRONT_DEPTH
// where they differ; a leaf whose places all agree is given that holder.
export const convertRecords = (t, map, old, codeFor, holders, onSplit = null) => {
  const { atlas } = map;
  const v = new Float64Array(6);
  for (const region of old.regions()) {
    const base = nameKey(holders.holder(region));
    const ask = (x, y) => {
      const lng = toLng(x);
      const lat = toLat(y);
      return inRegion(atlas, region, lng, lat) ? old.holderAt(lng, lat, region) : null;
    };
    const visit = (n) => {
      if (t.kid[n] >= 0) {
        const c = t.kid[n];
        visit(c);
        visit(c + 1);
        return;
      }
      const mixed = t.flag[n] & MIXED;
      if (!mixed && t.reg[n] !== region) return;
      cornersOf(t, n, v);
      const mx = (v[0] + v[2] + v[4]) / 3;
      const my = (v[1] + v[3] + v[5]) / 3;
      const answers = [ask(mx, my)];
      for (let at = 0; at < 6; at += 2) answers.push(ask(v[at] + (mx - v[at]) * 0.05, v[at + 1] + (my - v[at + 1]) * 0.05));
      const known = answers.filter((answer) => answer !== null).map(nameKey);
      if (known.length === 0) return;
      const alike = known.every((answer) => answer === known[0]);
      if ((!alike || (mixed && known[0] !== base)) && t.depth[n] < FRONT_DEPTH) {
        split(t, map, n, onSplit);
        visit(n);
        return;
      }
      if (t.reg[n] !== region || answers[0] === null) return;
      const name = old.holderAt(toLng(mx), toLat(my), region);
      setHold(t, n, nameKey(name) === base ? 0 : codeFor(name));
    };
    const [west, south, east, north] = regionBoxOf(map, region);
    const stack = [];
    for (let n = 0; n < ROOTS; n += 1) stack.push(n);
    // (Only the nodes whose triangles meet the region's box.)
    const within = (n) => {
      cornersOf(t, n, v);
      return !(Math.max(v[0], v[2], v[4]) < west || Math.min(v[0], v[2], v[4]) > east || Math.max(v[1], v[3], v[5]) < south || Math.min(v[1], v[3], v[5]) > north);
    };
    const walk = (n) => {
      if (!within(n)) return;
      if (t.kid[n] >= 0) {
        const c = t.kid[n];
        walk(c);
        walk(c + 1);
        return;
      }
      visit(n);
    };
    for (const root of stack) walk(root);
  }
};

// Every leaf of a tree with its holder's name (painted) or "" (its region's in the records): for tests and the map.
export const leavesOf = (t, names) => {
  const out = [];
  forEachLeaf(t, (n) => out.push([n, t.reg[n], t.hold[n] ? names[t.hold[n]] : ""]));
  return out;
};
