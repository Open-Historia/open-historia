/*! Open Historia — forces: the ground, and who holds each place of it, kept in the ground tree © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "it should be fully dynamic with how troops take territory with dynamic
// country borders" (the owner, 2026-11-14). The ground follows the troops, and
// it is kept as one map: the ground tree (tree/bintree.js), the whole world in
// right triangles, small only where there is detail (along the regions'
// borders and the coasts, and where troops have painted), big where the
// ground is all one. Who holds a place is the leaf it lies in.
//
//   the base    every region of the map has a holder in the world's records
//               (the group in whose area it lies, else the country whose land
//               it is: parties.js). Ground nobody has painted is its holder's
//               (a leaf's hold 0), so a region handed over whole in the
//               records is its new holder's at once, its border the map's own
//   painting    troops paint ground from their own ways, as taking.js lays
//               them: a band along the way a part went, so many kilometres to
//               each side. Every leaf it covers becomes its painter's where its
//               painter may take it (`takes`); a leaf its edge crosses is
//               halved down to FRONT_DEPTH (under a kilometre) and the halves
//               under its middle taken. No stamp, no circle, no shape that was
//               not walked. A leaf a region's border runs through holds each
//               region's ground in it apart (bintree.js side): painting one
//               region's never takes the other's
//   specks      ground its painter may take that a day's bands left shut in
//               by his own ground on every side, every leaf of it partly
//               under the edge of one of them, is his: the bands' own edge,
//               not a pocket (nothing of it lay beyond their reach)
//   pockets     ground a ring closed round (taking.js fillSurrounded) falls by
//               flood: from the places it took, leaf to leaf across their
//               edges, through the old holder's ground in the region and no
//               further (nor nearer another place of the old holder's the ring
//               left out), its border the region's own exactly
//   shares      of each region, the area each holder holds, kept as leaves
//               change (bintree.js held), against the region's own ground in
//               the tree (bintree.js regionCells): a leaf a border runs through
//               counted to each region by what of it lies in that region, both
//               sides of the sum in the tree's own measure. Exact, not counted
//               at sample places, and the same on any map's projection
//   owned       a region no longer fought over is settled (taking.js
//               settleRegion): its ground stays as the war left it, owned,
//               however long the game goes on
//   the days    each evening of a war's run, what each region's ground came to
//               is laid beside what it was that morning, and the leaves whose
//               holder changed are kept, a day each (`days`): the map plays
//               them back day by day as the troops passed them, and a pocket's
//               closing in from the leaves it fell by
//   joined      each evening the halves alike are joined again (bintree.js
//               mergeAll): a front that moved on leaves big triangles behind it
//
// Everything that asks who holds a place asks here, or of what a world keeps of
// it (tree/painted.js, tree/saved.js): the map, an event, a general, supply, a
// fortified line, a rule.
//
// Pure, the same on every machine, and runs in bare node.

import { samplesOf } from "./atlas.js";
import { DAYS_NUMBERS_MOST } from "./constants.js";
import { homeLng } from "./globe.js";
import { readOldGround } from "./oldGround.js";
import { nameKey } from "./parties.js";
import { CELLS, FRONT_DEPTH, MIXED, ROOTS, SEA, anyPainted, baseTree, bordersIn, cloneTree, mapOf, codeOf, cornersOf, countOf, cutRegion, ensure, forEachLeafIn, forEachLeafOf, forEachSideOf, holdIn, locate, mergeAll, nodeHolding, regionBox as regionBoxOf, regionsIn, setHoldIn, split, stampOf, uncut } from "./tree/bintree.js";
import { laidOver, outlineOfCells, readCells, rowsInForce, writeCells, writeFlags } from "./tree/painted.js";
import { SIDE, UNIT_KM, X_TURN, kmPerUnitOn, toLat, toLng, toX, toY } from "./tree/project.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const round = (value, places) => Math.round(value * places) / places;
// Of a region held in parts, so many places deep inside each holder's ground are written (`spots`).
export const SPOTS_MOST = 4;
// How many spacings of a region's places out a place is looked for round a point.
const PLACE_NEAR_STEPS = 8;
// The finest triangle's area, in square units of the flat world.
const CELL_UNITS2 = (SIDE * SIDE) / 2 / CELLS[0];
// Of the ways painted along, a place is kept for every square this many kilometres across (supply.js: carts go the way
// troops went).
const WAY_KM = 5;
// Small ground shut in (speckFrom: closeSpecks, shutToday): no more leaves than this, and none coarser than this many
// halvings above the depth fronts are painted to (four: a leaf a quarter as broad again as a front's finest, some 3.5 km).
const SPECK_LEAVES_MOST = 64;
const SPECK_DEPTH_UNDER = 4;
// A set of leaves' ground of regions, (leaf, region) pairs, kept by leaf in typed arrays as long as the tree's, each
// marked with the round it was kept in (`begin` starts a round, empty): a leaf's first region there, any more by it.
// Made once and used round after round, while the tree is not halved within a round: nothing is made to ask or keep a
// pair. (`size()`: the tree's room, which it is made for.)
const pairMarks = (size) => {
  let marked = new Int32Array(0);
  let first = new Int32Array(0);
  const more = new Map();
  let round = 0;
  return {
    begin: () => {
      if (marked.length < size()) {
        marked = new Int32Array(size());
        first = new Int32Array(size());
      }
      round += 1;
      if (more.size > 0) more.clear();
    },
    has: (n, region) => {
      if (marked[n] !== round) return false;
      if (first[n] === region) return true;
      const others = more.get(n);
      return others !== undefined && others.includes(region);
    },
    add: (n, region) => {
      if (marked[n] !== round) {
        marked[n] = round;
        first[n] = region;
        return;
      }
      if (first[n] === region) return;
      const others = more.get(n);
      if (!others) more.set(n, [region]);
      else if (!others.includes(region)) others.push(region);
    },
  };
};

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
// A band: the way it covers and its breadth, in kilometres east and north of its first end as the map measures them
// (`measure`: globe.js measureOf) where it lies; its box in units. `shift` moves it a turn of the world (a band over the
// 180th meridian is painted on both sides of it).
const bandOf = (from, to, km, measure, shift = 0) => {
  const lng0 = Number(from[0]);
  const lat0 = Number(from[1]);
  const lng1 = lng0 + homeLng(Number(to[0]) - lng0);
  const lat1 = Number(to[1]);
  const [sx, sy] = kmPerUnitOn(measure, (lat0 + lat1) / 2);
  const x0 = toX(homeLng(lng0)) + shift;
  const y0 = toY(lat0);
  // (A way of no length is the place it stood.)
  // (Its way from its first end, at 0, to its other, at ex, ey; `point` where it has no length.)
  const ex = (toX(lng1) - toX(lng0)) * sx;
  const ey = (toY(lat1) - y0) * sy;
  return { x0, y0, sx, sy, ex, ey, length: ex * ex + ey * ey, point: ex === 0 && ey === 0, r: km, west: x0 + (Math.min(0, ex) - km) / sx, east: x0 + (Math.max(0, ex) + km) / sx, south: y0 + (Math.min(0, ey) - km) / sy, north: y0 + (Math.max(0, ey) + km) / sy };
};
// How far a place (kilometres from the band's first end) is from the way a band covers. (offStretch from its first end
// to its other, its length found once: asked of every corner of every leaf a band is laid over.)
const offCore = (band, px, py) => {
  if (band.point) return Math.sqrt(px * px + py * py);
  const { ex, ey, length } = band;
  let share = length > 0 ? (px * ex + py * ey) / length : 0;
  if (share < 0) share = 0;
  else if (share > 1) share = 1;
  const dx = px - ex * share;
  const dy = py - ey * share;
  return Math.sqrt(dx * dx + dy * dy);
};
// How a triangle (its corners in units) lies to a band: 0 apart, 1 partly under it, 2 wholly under it.
const km = new Float64Array(6);
const lieOf = (band, v) => {
  const { x0, y0, sx, sy, r } = band;
  for (let at = 0; at < 6; at += 2) {
    km[at] = (v[at] - x0) * sx;
    km[at + 1] = (v[at + 1] - y0) * sy;
  }
  const d0 = offCore(band, km[0], km[1]);
  const d1 = offCore(band, km[2], km[3]);
  const d2 = offCore(band, km[4], km[5]);
  if (d0 <= r && d1 <= r && d2 <= r) return 2;
  if (d0 <= r || d1 <= r || d2 <= r) return 1;
  // (Nearer than its breadth somewhere along an edge, or its way within the triangle or across it.)
  const ends = band.point ? 1 : 2;
  for (let at = 0; at < ends; at += 1) {
    const px = at === 0 ? 0 : band.ex;
    const py = at === 0 ? 0 : band.ey;
    const one = turnOf(km[0], km[1], km[2], km[3], px, py);
    const two = turnOf(km[2], km[3], km[4], km[5], px, py);
    const three = turnOf(km[4], km[5], km[0], km[1], px, py);
    if ((one >= 0 && two >= 0 && three >= 0) || (one <= 0 && two <= 0 && three <= 0)) return 1;
    for (let edge = 0; edge < 6; edge += 2) {
      if (offStretch(px, py, km[edge], km[edge + 1], km[(edge + 2) % 6], km[(edge + 3) % 6]) <= r) return 1;
    }
  }
  if (ends === 2) {
    for (let edge = 0; edge < 6; edge += 2) if (crosses(0, 0, band.ex, band.ey, km[edge], km[edge + 1], km[(edge + 2) % 6], km[(edge + 3) % 6])) return 1;
  }
  return 0;
};
const middleUnder = (band, v) => offCore(band, (((v[0] + v[2] + v[4]) / 3) - band.x0) * band.sx, (((v[1] + v[3] + v[5]) / 3) - band.y0) * band.sy) <= band.r;

// ---- the ground ----------------------------------------------------------------------------------------------------

// The ground of a world.
//   holders   who holds each region in the records (parties.js holdersOf)
//   stored    { clock, tree, bases } as a world keeps them (write): of its tree, only what is in force (tree/painted.js
//             rowsInForce: a region handed over whole in the records since its ground was written is all its new
//             holder's, as the map and the reports read it); a world's ground from before the tree ({ claims, bases }:
//             oldGround.js) is read into the tree once (convertRecords). `daily`: the ground of a war's run, whose days
//             are kept for the map (`days`); a copy of the war trying a plan (`daily` false) paints four halvings
//             coarser and joins nothing. `resume`: the ground as a checkpoint of it left it. `state`: the tree of the
//             war a copy is made of (snapshot), copied, not read again
export const createGround = (atlas, holders, stored = {}) => {
  const resume = stored?.resume ?? null;
  const given = stored?.state?.t ? stored.state : null;
  // (The map's own tree is made once a map; a copy of a war, or a war gone on with, is made on a tree of its own.)
  const map = mapOf(atlas);
  const daily = stored?.daily === true;
  const s = resume ?? {
    t: cloneTree(given ? given.t : baseTree(atlas).t),
    names: given ? [...given.names] : [""],
    clock: Math.max(0, Math.round(Number(stored?.clock) || 0)),
    versions: new Map(),
    touched: new Set(),
    laid: new Map(),
    ways: new Map(),
    settled: new Set(),
    pending: new Set(),
    // (The leaves each painter's bands lay partly under today and did not take: specks.)
    edges: new Map(),
    // (The days: each region's painted ground as the evening before left it, the holder each region had in the records
    // then, the regions changed today, what fell in pockets today, and what the run's days changed.)
    evening: new Map(),
    baseAt: null,
    today: new Set(),
    fallen: new Map(),
    days: daily ? { start: new Map(), each: [] } : null,
    // (The leaves painted today, each with its painter: what rings they all but closed are looked for beside them,
    // roomsClosed.)
    todayLaid: [],
  };
  s.todayLaid ??= [];
  // (Gone on with from a checkpoint, as much of the days as there was then: checkpoint.)
  if (resume?.days?.kept) {
    const [length, size] = resume.days.kept;
    const start = new Map();
    for (const [region, entry] of resume.days.start) {
      if (start.size >= size) break;
      start.set(region, entry);
    }
    s.days = { start, each: resume.days.each.slice(0, length) };
  }
  // How deep a front is painted: FRONT_DEPTH; in a copy of the war trying a plan (`daily` false: constants.js
  // TRIAL_FIDELITY, where today's ground is worked out coarsely too), four halvings coarser (3.6 km), and its halves are
  // not joined again in the evening (it lives four days).
  const trial = stored?.daily === false;
  // (What the days may come to, in numbers: constants.js DAYS_NUMBERS_MOST, unless said.)
  const daysMost = Number(stored?.daysMost) > 0 ? Number(stored.daysMost) : DAYS_NUMBERS_MOST;
  const paintDepth = trial ? FRONT_DEPTH - 4 : FRONT_DEPTH;
  const codes = new Map(s.names.map((name, code) => [nameKey(name), code]));
  codes.delete("");
  const v = new Float64Array(6);
  // Kilometres a unit of the flat world east and north at a latitude, and a leaf's area in square kilometres, as the
  // map measures them (tree/project.js kmPerUnitOn): what every breadth and size the engine gives the ground is in.
  const { measure } = atlas;
  const kmPerUnit = (lat) => kmPerUnitOn(measure, lat);
  const leafKm2 = (n) => {
    cornersOf(s.t, n, v);
    const [sx, sy] = kmPerUnit(toLat((v[1] + v[3] + v[5]) / 3));
    return CELLS[s.t.depth[n]] * CELL_UNITS2 * sx * sy;
  };

  const codeFor = (name) => {
    const key = nameKey(name);
    let code = codes.get(key);
    if (code === undefined) {
      code = s.names.length;
      if (code >= SEA) throw new Error("The ground keeps no more holders.");
      s.names.push(clean(name));
      codes.set(key, code);
    }
    return code;
  };
  // A region's base: who holds it in the records ("" for none).
  const baseName = (region) => (region === SEA || region < 0 ? "" : holders.holder(region));
  // Who holds a leaf's ground of a region, by name.
  const nameIn = (n, region) => {
    const hold = holdIn(s.t, n, region);
    return hold ? s.names[hold] : baseName(region);
  };
  // Whether a leaf's ground of a region is held by the holder of a name as it is compared (`key`), `code` its code in
  // the ground's list (-1 where it has none): a leaf's hold is its code (each name is in the list once), else the
  // region's holder in the records holds it, by name. (Asked of every leaf round a speck: no name read where a code
  // tells it.)
  const heldBy = (n, region, key, code) => {
    if (region === SEA) return false;
    const hold = holdIn(s.t, n, region);
    return hold ? hold === code : nameKey(baseName(region)) === key;
  };
  // The hold a leaf's ground of a region is given for a holder: 0 where that is the region's holder in the records.
  const holdFor = (region, code) => (code && nameKey(s.names[code]) === nameKey(baseName(region)) ? 0 : code);
  // Of a leaf the regions it holds ground of: its own, and where a border runs through it, those across the border.
  // (Kept by the map: the list is not to be changed.)
  const regionsOf = (n) => regionsIn(s.t, map, n);
  // Whether a leaf holds ground of a region.
  // (A leaf coarser than the borders through it meets no region the tree is cut for: bintree.js uncut.)
  const reachesInto = (n, region) => s.t.reg[n] === region || ((s.t.flag[n] & MIXED) !== 0 && !(uncut(s.t, n) && s.t.cut.has(region)) && regionsIn(s.t, map, n).includes(region));
  // A region's leaves cut as the map's borders ask, before its ground is first painted or written (bintree.js cutRegion).
  // (Cut, its leaves tell what a leaf coarser than its borders did not: the squares over it are read again, heldIn.)
  const ready = (region) => {
    if (region >= 0 && region !== SEA && !s.t.cut.has(region)) {
      const [west, south, east, north] = regionBoxOf(map, region);
      moves += 1;
      markBox(west, south, east, north);
    }
    return cutRegion(s.t, map, region);
  };

  // What is asked of a region's ground is kept while its version is what it was: changed whenever its ground is touched
  // (touch), and whenever the tree counts its painted ground otherwise (bintree.js stampOf: a leaf its border runs
  // through halved or joined, its halves' ground of the region each rounded to whole cells, a stroke of paint in the
  // region beside it reaches over the border). Kept by touch alone, a share or a holder asked of a region beside the
  // fighting was the one first asked, where a run gone on with from a checkpoint (which keeps none of it) asked again.
  const versionOf = (region) => (s.versions.get(region) ?? 0) + stampOf(s.t, region);
  const touch = (region) => {
    s.versions.set(region, (s.versions.get(region) ?? 0) + 1);
    s.touched.add(region);
    s.today.add(region);
  };
  const onSplit = (n) => s.pending.add(n);
  // A leaf's ground of a region given a hold, and the evening told.
  const give = (n, region, hold) => {
    if (holdIn(s.t, n, region) === hold) return false;
    setHoldIn(s.t, map, n, region, hold);
    copied = null;
    s.pending.add(s.t.up[n]);
    markMoved(n);
    return true;
  };

  // ---- quiet ground ------------------------------------------------------------------------------------------------
  // "make it so it stops doing it everytime for places where nothing changed", and "make it only simulate inside the
  // triangles that troops actually travel" (the owner, 2026-12-07). The flat world is read by squares QUIET_UNITS on
  // a side (14 km where it is true to shape): of each, who holds any ground in it, as the pairs of a region and a hold
  // its leaves have (heldIn), read from the tree's leaves the first time it is asked and kept until a leaf of it is
  // given another holder (give: markMoved). So a square nobody's troops painted in today is not read again, however
  // often it is asked of, and what is asked of it is answered without going down the tree:
  //   a band that would paint nothing   every pair under it is its painter's already, or not his to take: the tree is
  //                                     not gone down for it (claim: nothingWanted)
  //   a place nobody hostile holds near the looks out from a band for narrow ground shut in find none of the enemy's
  //                                     ground to begin at, and are not made (noneHeld: taking.js closeNarrow). (The
  //                                     looks out for a gap to bridge reach so far that hardly a band of twenty has
  //                                     none of his within reach: asking cost more than it spared, and they are made.)
  // What it answers is what going down the tree would: a square is a set of leaves, and it says no more than that
  // every one of them is so. It is kept out of what a checkpoint keeps: made again from the tree, as it is asked.
  // (A square that changes after it was read is not read again in the same look, `quietLook`, a step of the day that
  // asks: it is not known, and whoever asks does the work. The squares under a front change with every band laid.)
  const QUIET_UNITS = 32768;
  const QUIET_COLS = X_TURN / QUIET_UNITS;
  // A box over more squares than this is marked by blocks of QUIET_BLOCK squares a side (a region cut, a great leaf
  // of a region let go whole), and one over more blocks than that marks every square.
  const QUIET_MARKS_MOST = 64;
  const QUIET_BLOCK = 16;
  const QUIET_BLOCK_COLS = QUIET_COLS / QUIET_BLOCK;
  let moves = 1;
  let allMoved = 0;
  const blockMovedAt = new Map();
  let quietLooks = 1;
  // (Counted, for what is told of it: how often it was asked, how often the answer was that nothing is there, and the
  // leaves read to answer. quietStats)
  let quietAsked = 0;
  let quietFound = 0;
  let quietRead = 0;
  const movedAt = new Map();
  const heldKept = new Map();
  const q = new Float64Array(6);
  // The squares a box of the flat world meets marked as changed now (`moves`).
  const markBox = (west, south, east, north) => {
    // (A box past an edge of the world, a region's across the 180th meridian, is its two pieces either side of it.)
    if (east - west < X_TURN && west < 0 && east >= 0) {
      markBox(west + X_TURN, south, X_TURN, north);
      markBox(0, south, east, north);
      return;
    }
    if (east - west < X_TURN && east > X_TURN && west <= X_TURN) {
      markBox(west, south, X_TURN, north);
      markBox(0, south, east - X_TURN, north);
      return;
    }
    if (!(west >= 0) || !(east <= X_TURN) || !(south >= 0)) {
      allMoved = moves;
      return;
    }
    const col0 = Math.floor(west / QUIET_UNITS);
    const col1 = Math.min(QUIET_COLS - 1, Math.floor(east / QUIET_UNITS));
    const row0 = Math.floor(south / QUIET_UNITS);
    const row1 = Math.floor(north / QUIET_UNITS);
    if ((col1 - col0 + 1) * (row1 - row0 + 1) <= QUIET_MARKS_MOST) {
      for (let row = row0; row <= row1; row += 1) for (let col = col0; col <= col1; col += 1) movedAt.set(row * QUIET_COLS + col, moves);
      return;
    }
    const bc0 = Math.floor(col0 / QUIET_BLOCK);
    const bc1 = Math.floor(col1 / QUIET_BLOCK);
    const br0 = Math.floor(row0 / QUIET_BLOCK);
    const br1 = Math.floor(row1 / QUIET_BLOCK);
    if ((bc1 - bc0 + 1) * (br1 - br0 + 1) > QUIET_MARKS_MOST) {
      allMoved = moves;
      return;
    }
    for (let row = br0; row <= br1; row += 1) for (let col = bc0; col <= bc1; col += 1) blockMovedAt.set(row * QUIET_BLOCK_COLS + col, moves);
  };
  const markMoved = (n) => {
    cornersOf(s.t, n, q);
    moves += 1;
    markBox(Math.min(q[0], q[2], q[4]), Math.min(q[1], q[3], q[5]), Math.max(q[0], q[2], q[4]), Math.max(q[1], q[3], q[5]));
  };
  // Who holds ground in a square: { pairs: [region * 65536 + hold, ...], open } (open: a leaf of it is coarser than
  // the borders through it, and holds ground of regions it does not tell), or null where it changed since it was read
  // in this look.
  const quietStack = [];
  const heldIn = (key) => {
    const col = key % QUIET_COLS;
    const row = (key - col) / QUIET_COLS;
    const moved = Math.max(allMoved, movedAt.get(key) ?? 0, blockMovedAt.size > 0 ? blockMovedAt.get(Math.floor(row / QUIET_BLOCK) * QUIET_BLOCK_COLS + Math.floor(col / QUIET_BLOCK)) ?? 0 : 0);
    let kept = heldKept.get(key);
    if (kept && kept.at >= moved) return kept;
    if (kept && kept.look === quietLooks) return null;
    const pairs = [];
    let open = false;
    // (Every leaf that meets the square, those that only touch it too, from the deepest node that holds all of it and
    // a unit more to every side.)
    const west = col * QUIET_UNITS;
    const south = row * QUIET_UNITS;
    const east = west + QUIET_UNITS;
    const north = south + QUIET_UNITS;
    const tree = s.t;
    const stack = quietStack;
    stack.length = 0;
    const top = nodeHolding(tree, west - 1, south - 1, east + 1, north + 1);
    if (top >= 0) stack.push(top);
    else for (let n = ROOTS - 1; n >= 0; n -= 1) stack.push(n);
    while (stack.length > 0) {
      const n = stack.pop();
      cornersOf(tree, n, q);
      if (Math.max(q[0], q[2], q[4]) < west || Math.min(q[0], q[2], q[4]) > east || Math.max(q[1], q[3], q[5]) < south || Math.min(q[1], q[3], q[5]) > north) continue;
      const kid = tree.kid[n];
      if (kid >= 0) {
        stack.push(kid + 1, kid);
        continue;
      }
      quietRead += 1;
      if (tree.reg[n] === SEA && !(tree.flag[n] & MIXED)) continue;
      if (uncut(tree, n)) {
        open = true;
        continue;
      }
      if (!(tree.flag[n] & MIXED)) {
        const pair = tree.reg[n] * 65536 + tree.hold[n];
        if (!pairs.includes(pair)) pairs.push(pair);
        continue;
      }
      for (const region of regionsOf(n)) {
        const pair = region * 65536 + holdIn(tree, n, region);
        if (!pairs.includes(pair)) pairs.push(pair);
      }
    }
    kept = { at: moves, look: quietLooks, pairs, open };
    heldKept.set(key, kept);
    return kept;
  };
  // Whether every square a box of the flat world meets (in units) is known, and none of its pairs is one `found(region,
  // hold)` says yes to. `whole`: only where no square of it is open.
  const noPair = (west, south, east, north, found, whole) => {
    quietAsked += 1;
    if (!(west >= 0) || !(east < X_TURN) || !(south >= 0) || !(north >= south) || !(east >= west)) return false;
    const col0 = Math.floor(west / QUIET_UNITS);
    const col1 = Math.floor(east / QUIET_UNITS);
    const row0 = Math.floor(south / QUIET_UNITS);
    const row1 = Math.floor(north / QUIET_UNITS);
    for (let row = row0; row <= row1; row += 1) {
      for (let col = col0; col <= col1; col += 1) {
        const kept = heldIn(row * QUIET_COLS + col);
        if (!kept || (whole && kept.open)) return false;
        const { pairs } = kept;
        for (let at = 0; at < pairs.length; at += 1) if (found(Math.floor(pairs[at] / 65536), pairs[at] % 65536)) return false;
      }
    }
    quietFound += 1;
    return true;
  };
  // Whether nobody `wanted(name)` says yes to holds any ground in a box of the map ([west, south, east, north] in
  // degrees, not across the 180th meridian): false where it is not known.
  const noneHeld = (west, south, east, north, wanted) => {
    if (!(west >= -180) || !(east <= 180) || !(south >= -90) || !(north <= 90)) return false;
    return noPair(toX(west), toY(south), toX(east), toY(north), (region, hold) => {
      const name = hold ? s.names[hold] : baseName(region);
      return Boolean(name) && wanted(name);
    }, true);
  };
  // (The tree as it stands, copied, while nothing changes: snapshot.)
  let copied = null;
  // (Asked very often, of places near the one asked before: the leaf found last is looked at first, while it is a leaf
  // of the tree still and holds the place inside it.)
  let lastLeaf = -1;
  const near = new Float64Array(6);
  const leafAt = (lng, lat) => {
    const x = toX(homeLng(Number(lng)));
    const y = toY(Number(lat));
    const t = s.t;
    const n = lastLeaf;
    if (n >= 0 && n < t.size && t.kid[n] < 0) {
      const up = t.up[n];
      if (up < 0 || t.kid[up] === n || t.kid[up] === n - 1) {
        cornersOf(t, n, near);
        const one = turnOf(near[0], near[1], near[2], near[3], x, y);
        const two = turnOf(near[2], near[3], near[4], near[5], x, y);
        const three = turnOf(near[4], near[5], near[0], near[1], x, y);
        // (Strictly inside: a place on an edge is found from the root, as it always is.)
        if ((one > 0 && two > 0 && three > 0) || (one < 0 && two < 0 && three < 0)) return n;
      }
    }
    lastLeaf = locate(t, x, y);
    return lastLeaf;
  };

  // Who holds a place: its region's ground in the leaf it lies in, painted, else the region's holder in the records.
  // "" in the sea. Exact at a region's border: the ground of the region the place lies in, whichever region the
  // leaf's middle is in.
  const holderAt = (lng, lat, region = atlas.regionAt(lng, lat)) => {
    if (region < 0) return "";
    if (!anyPainted(s.t, region)) return holders.holder(region);
    const n = leafAt(lng, lat);
    if (n < 0) return holders.holder(region);
    const hold = holdIn(s.t, n, region);
    return hold ? s.names[hold] : holders.holder(region);
  };

  // How much of a region each holder has: Map of a holder's name as it is compared -> { owner, share }, the shares
  // adding up to 1: the ground each holds of it, against the region's ground in all, both as the tree measures them
  // (bintree.js held and regionCells: each leaf's ground of the region, its own and its side across the border alike,
  // clipped by the region's outline). Never against the atlas's area, which a world projection's scale line or a flat
  // sheet measures otherwise.
  const measured = new Map();
  const sharesOf = (region) => {
    const version = versionOf(region);
    const holder = holders.holder(region);
    const kept = measured.get(region);
    if (kept && kept.version === version && kept.base === holder) return kept.shares;
    const shares = new Map();
    const each = s.t.held.get(region);
    // (Ground is painted only in a region cut as the map's borders ask: its ground in the tree is all told.)
    const whole = anyPainted(s.t, region) ? s.t.regionCells[region] : 0;
    let painted = 0;
    const entries = [];
    for (const [code, cells] of each ?? []) {
      painted += cells;
      entries.push([s.names[code], cells]);
    }
    const all = Math.max(whole, painted);
    const add = (owner, share) => {
      const key = nameKey(owner);
      const entry = shares.get(key);
      if (entry) entry.share += share;
      else shares.set(key, { owner, share });
    };
    if (all > painted) add(holder, (all - painted) / all);
    for (const [owner, cells] of entries) add(owner, all > 0 ? cells / all : 0);
    if (shares.size === 0) shares.set(nameKey(holder), { owner: holder, share: 1 });
    measured.set(region, { version, base: holder, shares });
    return shares;
  };
  const shareOf = (region, wanted) => {
    let total = 0;
    for (const entry of sharesOf(region).values()) if (wanted(entry.owner)) total += entry.share;
    return total;
  };
  // Every leaf of a region whose ground of it is painted, told to `visit(n)`: its own and those across its border.
  const eachPainted = (region, visit) => {
    if (s.t.held.has(region)) {
      forEachLeafOf(s.t, map, region, (n) => {
        if (s.t.hold[n]) visit(n);
      });
    }
    forEachSideOf(s.t, map, region, visit);
  };
  // Whether anybody but its holder in the records holds any of a region.
  const hasKept = new Map();
  // (Asked very often: kept while the region's ground and its holder in the records are as they were.)
  const has = (region) => {
    if (!anyPainted(s.t, region)) return false;
    const holder = holders.holder(region);
    const version = versionOf(region);
    const kept = hasKept.get(region);
    if (kept && kept.version === version && kept.holder === holder) return kept.any;
    const base = nameKey(holder);
    let any = false;
    for (const code of s.t.held.get(region)?.keys() ?? []) if (nameKey(s.names[code]) !== base) any = true;
    if (!any && s.t.sides.has(region)) {
      forEachSideOf(s.t, map, region, (n) => {
        if (!any && nameKey(nameIn(n, region)) !== base) any = true;
      });
    }
    hasKept.set(region, { version, holder, any });
    return any;
  };

  // Who holds each of the places a region is measured at (atlas.js samplesOf), in their order.
  const named = new Map();
  const namesOf = (region) => {
    const version = versionOf(region);
    const holder = holders.holder(region);
    const kept = named.get(region);
    if (kept && kept.version === version && kept.base === holder) return kept.names;
    const places = samplesOf(atlas, region);
    const names = new Array(places.length / 2);
    for (let at = 0; at < names.length; at += 1) names[at] = holderAt(places[at * 2], places[at * 2 + 1], region);
    named.set(region, { version, base: holder, names });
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
  const reaches = (region, from, to, breadth) => {
    const record = atlas.regions[region];
    const band = bandOf(from, to, breadth, measure);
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

  // A band painted: each region's ground of every leaf under it that `want(n, region)` gives a new hold (else -1) takes
  // it. Leaves its edge crosses are halved down to the depth painted to, and those whose middle it covers there are
  // taken; those it does not are noted as its edge (`edge`). The regions it changed are told to `changed`, and each
  // leaf it took to `painted`.
  const paint = (band, want, changed, painted, edge) => {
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
      if (tree.reg[n] === SEA && !(tree.flag[n] & MIXED)) continue;
      // (Coarser than the borders through it: of no region it may paint, which are all cut.)
      if (uncut(tree, n)) continue;
      const regions = regionsOf(n);
      if (lie === 1 && tree.depth[n] < paintDepth) {
        // (Halved only where it would change: ground under it already its painter's, or not his to take, is left whole.)
        if (!regions.some((region) => want(n, region) >= 0)) continue;
        split(s.t, map, n, onSplit);
        stack.push(s.t.kid[n] + 1, s.t.kid[n]);
        continue;
      }
      if (lie === 1 && !middleUnder(band, v)) {
        if (regions.some((region) => want(n, region) >= 0)) edge.add(n);
        continue;
      }
      let any = false;
      for (const region of regions) {
        const hold = want(n, region);
        if (hold < 0 || !give(n, region, hold)) continue;
        changed.add(region);
        any = true;
      }
      if (any) painted.push(n);
    }
  };
  // (`wantOf(region, hold)`: where no leaf of any square under the band has ground it would take, it paints nothing,
  // halves nothing and notes no edge, and the tree is not gone down: quiet ground.)
  const paintBand = (from, to, breadth, want, changed, painted, edge, wantOf = null) => {
    const band = bandOf(from, to, breadth, measure);
    if (wantOf && noPair(band.west, band.south, band.east, band.north, (region, hold) => wantOf(region, hold) >= 0, true)) return;
    paint(band, want, changed, painted, edge);
    if (band.west < 0) paint(bandOf(from, to, breadth, measure, X_TURN), want, changed, painted, edge);
    if (band.east > X_TURN) paint(bandOf(from, to, breadth, measure, -X_TURN), want, changed, painted, edge);
  };
  // (What a speck search has seen, and what the evening's look for ground shut in has tried: speckFrom, shutToday.)
  const speckSeen = pairMarks(() => s.t.cap);
  const shutTried = pairMarks(() => s.t.cap);
  // Whether a leaf, or a node it was halved from today, lay partly under the edge of a painter's band today (`edge`), as
  // a test kept while neither the tree's halving nor the edge changes (a look for specks after a band): each node's
  // answer once, and its parents' with it, as the leaves round a speck ask of the same few nodes above them. (Kept by
  // node, marked with the look it was found in: nothing made a look.)
  let edgeLooked = new Int32Array(0);
  let edgeFound = new Uint8Array(0);
  let edgeLooks = 0;
  const edgeTest = (edge) => {
    if (edgeLooked.length < s.t.size) {
      edgeLooked = new Int32Array(s.t.cap);
      edgeFound = new Uint8Array(s.t.cap);
    }
    edgeLooks += 1;
    const look = edgeLooks;
    const up = s.t.up;
    return (n) => {
      let found = false;
      let k = n;
      for (; k >= 0; k = up[k]) {
        if (edgeLooked[k] === look) {
          found = edgeFound[k] === 1;
          break;
        }
        if (edge.has(k)) {
          found = true;
          break;
        }
      }
      const mark = found ? 1 : 0;
      for (let j = n; j >= 0 && j !== k; j = up[j]) {
        edgeLooked[j] = look;
        edgeFound[j] = mark;
      }
      if (k >= 0) {
        edgeLooked[k] = look;
        edgeFound[k] = mark;
      }
      return found;
    };
  };
  // Specks: ground a painter may take that the day's bands left shut in by his own ground on every side, every leaf of it
  // partly under the edge of one of them (`edge`), is his. Looked for beside the leaves just painted.
  // (The small ground shut in round a leaf's ground of a region, by `mine`: { shut, edged, speck }, the speck its leaves'
  // ground, each { n, region }: it runs on over a region's border into ground of the next region that is as much his to
  // take. `takes(n, region)`: whether the leaf's ground of the region is his to take. `edge(n)`: whether it lay under a
  // band's edge today, or null.)
  const speckFrom = (first, region, takes, mine, edge) => {
    const least = paintDepth - SPECK_DEPTH_UNDER;
    const speck = [{ n: first, region }];
    const seen = speckSeen;
    seen.begin();
    seen.add(first, region);
    let shut = true;
    // (Every leaf of it under a band's edge today.)
    let edged = Boolean(edge) && edge(first);
    const small = (n) => s.t.kid[n] < 0 && s.t.depth[n] >= least && speck.length < SPECK_LEAVES_MOST;
    const join = (next, at) => {
      if (seen.has(next, at) || mine(next, at)) return;
      if (!takes(next, at) || !small(next)) {
        shut = false;
        return;
      }
      seen.add(next, at);
      speck.push({ n: next, region: at });
      if (!edge || !edge(next)) edged = false;
    };
    for (let at = 0; at < speck.length && shut; at += 1) {
      const { n, region: here } = speck[at];
      for (let across = 0; across < 3 && shut; across += 1) {
        const next = s.t.nb[n * 3 + across];
        if (next < 0) shut = false;
        else if (reachesInto(next, here)) join(next, here);
        else {
          // (The sea beside it: it is the coast, open.)
          const others = regionsOf(next);
          if (others.length === 0) shut = false;
          for (const other of others) if (shut) join(next, other);
        }
      }
    }
    return { shut, edged, speck };
  };
  const closeSpecks = (painted, want, isMine, edge, changed) => {
    const tried = new Set();
    const edged = edgeTest(edge);
    for (const n of painted) {
      if (s.t.kid[n] >= 0) continue;
      for (let side = 0; side < 3; side += 1) {
        const first = s.t.nb[n * 3 + side];
        if (first < 0 || tried.has(first) || !edged(first)) continue;
        for (const region of regionsOf(first)) {
          if (want(first, region) < 0) continue;
          const found = speckFrom(first, region, (leaf, at) => want(leaf, at) >= 0, isMine, edged);
          for (const entry of found.speck) tried.add(entry.n);
          if (!found.shut || !found.edged) continue;
          const { speck } = found;
          for (const entry of speck) {
            const hold = want(entry.n, entry.region);
            if (hold >= 0 && give(entry.n, entry.region, hold)) changed.add(entry.region);
          }
        }
      }
    }
  };
  // The small ground of anybody's that is shut in on every side by the ground of one hostile to him (`hostile(a, b)`),
  // in the regions changed today and those beside them, as the tree now stands: small as a speck is (no more than
  // SPECK_LEAVES_MOST leaves, none coarser than SPECK_DEPTH_UNDER halvings above the depth fronts are painted to), and
  // no band's edge. A gap between two bands that neither's edge crossed (the leaf between them halved down, its middle
  // under neither), a corner of a region in a leaf across its border, left at the meeting of three regions when one of
  // them changed hands: whether it falls, and to whom, is the pocket rule's
  // (taking.js closeNarrow, by shutAt). [{ owner, region, lng, lat }]: who shut it in, and the middle of a leaf of it.
  // (Looked for at points along the bands' sides a step of the net apart, a gap shorter than that between two of them
  // was never read, and stood: an islet of the enemy's within the front. "no sliver of the enemy's, however small")
  const shutToday = (hostile) => {
    const least = paintDepth - SPECK_DEPTH_UNDER;
    const near = new Set();
    for (const region of s.today) {
      if (region < 0 || region >= atlas.regions.length) continue;
      near.add(region);
      for (const at of atlas.regions[region].links) {
        const link = atlas.links[at];
        near.add(link.a === region ? link.b : link.a);
      }
    }
    const found = [];
    const tried = shutTried;
    tried.begin();
    // (Who is hostile to whom, asked of the same few names over and over: each pair once.)
    const foes = new Map();
    const foe = (one, other) => {
      let each = foes.get(one);
      if (!each) {
        each = new Map();
        foes.set(one, each);
      }
      let known = each.get(other);
      if (known === undefined) {
        known = Boolean(hostile(one, other));
        each.set(other, known);
      }
      return known;
    };
    const tree = s.t;
    // (Who holds a leaf's ground of a region as a number: its hold, or for its region's holder in the records the region
    // told apart, -1 less it. And whether the one is hostile to the other, by those numbers: each pair once, the names
    // read only then.)
    const whoIn = (n, region) => holdIn(tree, n, region) || -1 - region;
    const nameOfWho = (who) => (who > 0 ? s.names[who] : baseName(-1 - who));
    const foesByWho = new Map();
    const foeByWho = (one, other) => {
      let each = foesByWho.get(one);
      if (!each) {
        each = new Map();
        foesByWho.set(one, each);
      }
      let known = each.get(other);
      if (known === undefined) {
        const name = nameOfWho(other);
        known = Boolean(name) && foe(nameOfWho(one), name);
        each.set(other, known);
      }
      return known;
    };
    const maysOf = new Map();
    for (const region of [...near].sort((one, other) => one - other)) {
      if (!has(region)) continue;
      // (Its leaves as small as a speck's, and those of others its border runs through: a leaf's ground of a region is
      // the part of it that lies in the region, whichever region its middle lies in. As forEachLeafOf finds them, the
      // depth asked first.)
      const leaves = [];
      const [west, south, east, north] = regionBoxOf(map, region);
      forEachLeafIn(tree, west, south, east, north, (n) => {
        if (tree.depth[n] < least) return;
        if (tree.reg[n] === region || (tree.flag[n] & MIXED && !(uncut(tree, n) && tree.cut.has(region)) && regionsIn(tree, map, n).includes(region))) leaves.push(n);
      });
      for (const n of leaves) {
        // (A leaf of the region's own no border runs through, each leaf beside it of the region too and held as it is,
        // as nearly every leaf inside painted ground is: nobody beside it but its own holder, and nothing is asked of
        // it unless one may be hostile to himself.)
        if (!(tree.flag[n] & MIXED)) {
          const hold = tree.hold[n];
          let alike = true;
          for (let across = 0; across < 3 && alike; across += 1) {
            const next = tree.nb[n * 3 + across];
            alike = next >= 0 && !(tree.flag[next] & MIXED) && tree.reg[next] === region && tree.hold[next] === hold;
          }
          if (alike) {
            const who = hold || -1 - region;
            if (!foeByWho(who, who)) continue;
          }
        }
        if (tried.has(n, region)) continue;
        const side = whoIn(n, region);
        if (!nameOfWho(side)) continue;
        // (Shut in by whom: one hostile to it beside it. Ground beside it held as it is, as nearly all is, is asked of
        // once.)
        let by = "";
        let selfFoe = -1;
        for (let across = 0; across < 3 && !by; across += 1) {
          const next = tree.nb[n * 3 + across];
          if (next < 0) continue;
          for (const other of regionsOf(next)) {
            const who = whoIn(next, other);
            if (who === side) {
              if (selfFoe < 0) selfFoe = foeByWho(side, side) ? 1 : 0;
              if (selfFoe === 0) continue;
            } else if (!foeByWho(side, who)) continue;
            by = nameOfWho(who);
            break;
          }
        }
        if (!by) continue;
        const key = nameKey(by);
        const code = codes.get(key) ?? -1;
        // (What of a leaf he may take, by who holds it: each holder asked once a look.)
        const takes = maysOf.get(by) ?? maysOf.set(by, new Map()).get(by);
        const may = (leaf, at) => {
          const who = whoIn(leaf, at);
          let known = takes.get(who);
          if (known === undefined) {
            const name = nameOfWho(who);
            known = Boolean(name) && nameKey(name) !== key && foe(by, name);
            takes.set(who, known);
          }
          return known;
        };
        const mine = (leaf, at) => heldBy(leaf, at, key, code);
        const { shut, speck } = speckFrom(n, region, may, mine, null);
        for (const entry of speck) tried.add(entry.n, entry.region);
        if (!shut) continue;
        cornersOf(s.t, n, v);
        found.push({ owner: by, region, lng: toLng((v[0] + v[2] + v[4]) / 3), lat: toLat((v[1] + v[3] + v[5]) / 3) });
      }
    }
    return found;
  };
  // The small ground a place lies in, as the tree now stands, shut in on every side by `owner`'s ground (by the rule
  // closeSpecks reads it by), where it is ground `takes(name)` says he may take: { sides, regions: Map region -> places,
  // took, inside }, the names it is held in, the middles of its leaves in each region, whether ground he took shuts it in
  // (not his own land alone), and whether a place lies in it; null where it is not.
  const shutAt = (owner, region, lng, lat, takes) => {
    const key = nameKey(owner);
    const first = leafAt(lng, lat);
    if (first < 0 || !reachesInto(first, region)) return null;
    const may = (n, at) => {
      const name = nameIn(n, at);
      return Boolean(name) && nameKey(name) !== key && takes(name);
    };
    if (!may(first, region)) return null;
    const code = codes.get(key) ?? -1;
    const mine = (n, at) => heldBy(n, at, key, code);
    const { shut, speck } = speckFrom(first, region, may, mine, null);
    if (!shut) return null;
    const tris = [];
    const regions = new Map();
    const sides = new Set();
    // (Whether what shut it in is ground he took, beside it: not his own land in the records.)
    let took = false;
    for (const { n } of speck) {
      for (let across = 0; across < 3 && !took; across += 1) {
        const next = s.t.nb[n * 3 + across];
        if (next >= 0) for (const at of regionsOf(next)) if (mine(next, at) && nameKey(baseName(at)) !== key) took = true;
      }
    }
    for (const { n, region: at } of speck) {
      cornersOf(s.t, n, v);
      const tri = [toLng(v[0]), toLat(v[1]), toLng(v[2]), toLat(v[3]), toLng(v[4]), toLat(v[5])];
      tris.push(tri);
      (regions.get(at) ?? regions.set(at, []).get(at)).push([(tri[0] + tri[2] + tri[4]) / 3, (tri[1] + tri[3] + tri[5]) / 3]);
      sides.add(nameIn(n, at));
    }
    // (A place in one of its leaves: on the same side of each of a leaf's edges, as they run round it, or on them.)
    const inTri = (tri, x, y) => {
      let sign = 0;
      for (let at = 0; at < 6; at += 2) {
        const [ax, ay, bx, by] = [tri[at], tri[at + 1], tri[(at + 2) % 6], tri[(at + 3) % 6]];
        const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
        if (cross === 0) continue;
        if (sign === 0) sign = Math.sign(cross);
        else if (Math.sign(cross) !== sign) return false;
      }
      return true;
    };
    return { sides: [...sides], regions, took, inside: (x, y) => tris.some((tri) => inTri(tri, homeLng(x), y)) };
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

  // A band taken: from one place to another, so many kilometres to each side, in the regions given; with `takes`, only
  // of those it takes ground of.
  // (Returns how many leaves it painted: 0 where it changed nothing.)
  const claim = (owner, from, to, breadth, regions, takes = null) => {
    const name = clean(owner);
    if (!name || !(breadth > 0)) return 0;
    const code = codeFor(name);
    const key = nameKey(name);
    const allowed = new Set(list(regions));
    if (allowed.size === 0) return 0;
    for (const region of allowed) ready(region);
    // (What a leaf's ground of a region takes under the band, by the hold it has: its new hold, or -1 for none. The same
    // all through the band, for a region and a hold: each worked out once.)
    const wanted = new Map();
    const wantOf = (region, held) => {
      if (region === SEA || !allowed.has(region)) return -1;
      let row = wanted.get(region);
      if (!row) {
        row = [];
        wanted.set(region, row);
      }
      let known = row[held];
      if (known === undefined) {
        known = wantFresh(region, held);
        row[held] = known;
      }
      return known;
    };
    const wantFresh = (region, held) => {
      const hold = holdFor(region, code);
      if (hold === held) return -1;
      const now = held ? s.names[held] : baseName(region);
      if (nameKey(now) === key) return hold;
      if (takes && now && !takes(now)) return -1;
      return hold;
    };
    const want = (n, region) => (region === SEA || !allowed.has(region) ? -1 : wantOf(region, holdIn(s.t, n, region)));
    const isMine = (n, region) => heldBy(n, region, key, code);
    const changed = new Set();
    const painted = [];
    const edge = s.edges.get(code) ?? s.edges.set(code, new Set()).get(code);
    paintBand(from, to, breadth, want, changed, painted, edge, wantOf);
    for (const n of painted) s.todayLaid.push(n, code);
    if (painted.length > 0) closeSpecks(painted, want, isMine, edge, changed);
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
    return painted.length;
  };

  // The places of a region filed by squares, for the place nearest a point.
  const placesFiled = (region) => {
    const record = atlas.regions[region];
    if (record.groundPlaces) return record.groundPlaces;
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
    record.groundPlaces = { places, spacing, filed };
    return record.groundPlaces;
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

  // Ground a ring closed round falls: in a region, from the places it took (indices into samplesOf; and `starts`,
  // narrow ground: taking.js), flooding leaf to leaf through what those named held of the region, never past what
  // `within` says was closed round, nor to ground nearer a place of theirs the ring left out. A leaf larger than the edge
  // of what was closed round, partly in it, is halved until it is not, down to the depth painted to.
  // Returns { fill, o, places, cells: [code, depth, ...] (the leaves it took), shape } (shape: their outline, where
  // `outline`), or null for nothing taken.
  const fill = (owner, region, places, fromNames, { starts = null, within = null, outline = false } = {}) => {
    const name = clean(owner);
    const fromList = [...new Set(list(fromNames).map(clean).filter(Boolean))];
    ready(region);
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
    // (Where the leaves of their ground joined to the places taken reach none of theirs the ring left out, the ring is
    // closed round all of them, leaf by leaf: all of it falls, with no line drawn between the places. Only where it is
    // not, nor narrow ground, is it bounded by its places.)
    let bounded = narrow || rivals.size > 0;
    // Whether a place lies in what was closed round: within it (narrow ground), or nearer a place taken than a place
    // of theirs the ring left out.
    const closed = (lng, lat) => (narrow ? within(lng, lat) : !rivals.has(placeNear(region, lng, lat, (place) => taken.has(place) || rivals.has(place))));
    const middleIn = (n) => {
      cornersOf(s.t, n, v);
      return closed(toLng((v[0] + v[2] + v[4]) / 3), toLat((v[1] + v[3] + v[5]) / 3));
    };
    // (Partly in what was closed round: its corners told apart.)
    const doubtful = (n) => {
      if (!bounded || s.t.depth[n] >= paintDepth) return false;
      cornersOf(s.t, n, v);
      const corners = [v[0], v[1], v[2], v[3], v[4], v[5]];
      const first = closed(toLng((corners[0] + corners[2] + corners[4]) / 3), toLat((corners[1] + corners[3] + corners[5]) / 3));
      for (let at = 0; at < 6; at += 2) if (closed(toLng(corners[at]), toLat(corners[at + 1])) !== first) return true;
      return false;
    };
    const reaches = new Map();
    const into = (n) => {
      let known = reaches.get(n);
      if (known === undefined) {
        known = reachesInto(n, region);
        reaches.set(n, known);
      }
      return known;
    };
    const ofTheirs = (n) => into(n) && from.has(nameKey(nameIn(n, region)));
    const floodFrom = () => {
      const seen = new Set();
      const out = [];
      const consider = (n) => {
        if (n < 0 || seen.has(n)) return;
        seen.add(n);
        if (ofTheirs(n) && (!bounded || doubtful(n) || middleIn(n))) out.push(n);
      };
      for (const [lng, lat] of seeds) consider(leafAt(lng, lat));
      for (let at = 0; at < out.length; at += 1) for (let edge = 0; edge < 3; edge += 1) consider(s.t.nb[out[at] * 3 + edge]);
      return out;
    };
    if (bounded && !narrow) {
      bounded = false;
      const reached = new Set(floodFrom());
      bounded = [...rivals].some((place) => reached.has(leafAt(all[place * 2], all[place * 2 + 1])));
    }
    // The leaves partly in what was closed round halved where the flood meets them (over and over, as halving them
    // reaches new ground), then the flood made through what lies in it.
    for (let pass = 0; pass < 16; pass += 1) {
      const coarse = floodFrom().filter((n) => s.t.kid[n] < 0 && doubtful(n));
      if (coarse.length === 0) break;
      for (const n of coarse) if (s.t.kid[n] < 0) split(s.t, map, n, onSplit);
      reaches.clear();
    }
    const leaves = floodFrom().filter((n) => !bounded || middleIn(n));
    if (leaves.length === 0) return null;
    const hold = holdFor(region, codeFor(name));
    const cells = [];
    for (const n of leaves) {
      give(n, region, hold);
      cells.push(codeOf(s.t, n), s.t.depth[n]);
    }
    if (s.days) {
      const each = s.fallen.get(region) ?? s.fallen.set(region, []).get(region);
      for (let at = 0; at < cells.length; at += 2) each.push(cells[at], cells[at] + CELLS[cells[at + 1]]);
    }
    noteLaid(region, name);
    s.settled.delete(region);
    touch(region);
    return { fill: true, o: name, places: taken, cells, shape: outline ? outlineOfCells(cells) : [] };
  };

  // ---- rings nearly closed ----------------------------------------------------------------------------------------

  // How far a place is from a triangle (its corners in units), in kilometres at the scale where the place lies.
  const kmToTriangle = (px, py, w, sx, sy) => {
    const ax = (w[0] - px) * sx;
    const ay = (w[1] - py) * sy;
    const bx = (w[2] - px) * sx;
    const by = (w[3] - py) * sy;
    const cx = (w[4] - px) * sx;
    const cy = (w[5] - py) * sy;
    const one = turnOf(ax, ay, bx, by, 0, 0);
    const two = turnOf(bx, by, cx, cy, 0, 0);
    const three = turnOf(cx, cy, ax, ay, 0, 0);
    if ((one >= 0 && two >= 0 && three >= 0) || (one <= 0 && two <= 0 && three <= 0)) return 0;
    return Math.min(offStretch(0, 0, ax, ay, bx, by), offStretch(0, 0, bx, by, cx, cy), offStretch(0, 0, cx, cy, ax, ay));
  };
  const middleOf = (n, out) => {
    cornersOf(s.t, n, v);
    out[0] = (v[0] + v[2] + v[4]) / 3;
    out[1] = (v[1] + v[3] + v[5]) / 3;
    return out;
  };
  // A leaf's short side, in kilometres at the scale where it lies.
  const legKm = (n) => {
    cornersOf(s.t, n, v);
    const [sx, sy] = kmPerUnit(toLat((v[1] + v[3] + v[5]) / 3));
    const ex = (v[2] - v[0]) * sx;
    const ey = (v[3] - v[1]) * sy;
    return Math.sqrt(ex * ex + ey * ey);
  };
  // Who holds a leaf's own ground ("" in the sea).
  const holderOfLeaf = (n) => (s.t.reg[n] === SEA ? "" : nameIn(n, s.t.reg[n]));

  // Ground a ring has all but closed round today (taking.js closeRings): of a holder's ground beside what was painted
  // today, the rooms it is cut into where the ways out of them are narrower than `widthKm` (the breadth a formation's
  // brush takes, alone: constants.js TAKE_KM). A room is what lies deeper than half that from the ground of the holder's
  // enemies, joined leaf to leaf through the holder's side's ground (not over the sea, nor a country outside the war
  // that lets nobody through), and
  // the ground round it as far as half that again (what such a brush going through the room would have taken: the
  // room's own shape, never one made up). A room is closed where none of it reaches ground of its side's that nobody
  // has painted (the country behind it) nor runs on past `mostKm2` (more than a ring all but closed: what is surrounded
  // whole is taking.js fillSurrounded's) or `most` leaves.
  //   sides   { together(one, other), hostile(one, other), lets(holder, other) (other lets the holder's side through) }
  // Returns [{ holder, to, leaves, km2, box }] in the order found: `to` the painter whose ground today closed it, `box`
  // [west, south, east, north] what it covers (in the world's one turn, its west maybe past the 180th meridian's east).
  const SHUT_MOST = 64;
  const WALL_SQUARE = 16384;
  // (How far a right triangle's middle lies from its nearest side, as a share of a short side: 1 / (3 x the square root
  // of 2).)
  const LEG_TO_MIDDLE = 0.2357;
  const roomsClosed = (sides, widthKm, mostKm2, most = 800) => {
    const half = widthKm / 2;
    const found = [];
    const laid = s.todayLaid ?? [];
    if (laid.length === 0 || !(half > 0)) return found;
    const point = [0, 0];
    const at = [0, 0];
    const w = new Float64Array(6);
    // (What each leaf is to a holder's side: its own ground where painted ground is kept (1), the way out to the country
    // behind it (2), or a wall (0).)
    const kindOf = (n, holder) => {
      const region = s.t.reg[n];
      // (A leaf coarser than the borders through it lies in no region painted: the way out, where any of it is the
      // holder's side's or lets them through.)
      if (uncut(s.t, n)) return regionsOf(n).some((each) => sides.together(baseName(each), holder) || sides.lets(holder, baseName(each))) ? 2 : 0;
      if (region === SEA) return 0;
      const other = holderOfLeaf(n);
      if (!other) return 0;
      if (sides.together(other, holder)) return anyPainted(s.t, region) && !uncut(s.t, n) ? 1 : 2;
      return sides.lets(holder, other) ? 2 : 0;
    };
    // Whether a place lies deeper than half the breadth from the enemy's ground: none of it within that of it.
    // Whether a leaf is the ground of the holder's enemies: what narrows a way out (the sea, or a country outside the
    // war, bounds the holder's ground but takes nothing of it: a strip along a coast is as open as the coast is long).
    const enemyOf = (n, holder) => {
      if (uncut(s.t, n)) return regionsOf(n).some((each) => sides.hostile(baseName(each), holder));
      if (s.t.reg[n] === SEA) return false;
      const other = holderOfLeaf(n);
      return Boolean(other) && sides.hostile(other, holder);
    };
    // (Of a leaf a border runs through that holds ground of the holder's side too, only what lies across the border is a
    // wall: how near the place the border runs, its edges.)
    const wallNear = (k, holder, px, py, sx, sy) => {
      if (!(s.t.flag[k] & MIXED) || !regionsOf(k).some((region) => sides.together(nameIn(k, region), holder))) return true;
      const { edges } = map;
      for (const edge of bordersIn(s.t, map, k)) {
        if (offStretch(0, 0, (edges.x0[edge] - px) * sx, (edges.y0[edge] - py) * sy, (edges.x1[edge] - px) * sx, (edges.y1[edge] - py) * sy) <= half) return true;
      }
      return false;
    };
    // (Asked of a great many places: the enemy's leaves are filed once an evening, a holder's, by squares of WALL_SQUARE
    // units (some 7 km), each square the first time a place near it is asked about; and a place asks only the squares
    // its circle meets.)
    const walls = new Map();
    // (Of the enemy's ground only its edge is filed: the nearest of it to a place of the holder's lies on its edge, a leaf
    // of it beside one that is not his enemy's, or one a border runs through.)
    const frontier = (k, holder) => {
      if (s.t.flag[k] & MIXED) return true;
      for (let edge = 0; edge < 3; edge += 1) {
        const next = s.t.nb[k * 3 + edge];
        if (next < 0 || !enemyOf(next, holder)) return true;
      }
      return false;
    };
    const wallSquare = (bx, by, holder) => {
      const key = bx * 1e6 + by;
      let filed = walls.get(key);
      if (filed) return filed;
      const west = bx * WALL_SQUARE;
      const south = by * WALL_SQUARE;
      const east = west + WALL_SQUARE;
      const north = south + WALL_SQUARE;
      filed = [];
      const top = nodeHolding(s.t, west, south, east, north);
      const stack = top >= 0 ? [top] : Array.from({ length: ROOTS }, (_, k) => ROOTS - 1 - k);
      while (stack.length > 0) {
        const k = stack.pop();
        cornersOf(s.t, k, w);
        if (Math.max(w[0], w[2], w[4]) < west || Math.min(w[0], w[2], w[4]) > east || Math.max(w[1], w[3], w[5]) < south || Math.min(w[1], w[3], w[5]) > north) continue;
        // (A leaf coarser than the borders through it is cut where they run first: which of it is a wall is known.)
        if (s.t.kid[k] < 0 && uncut(s.t, k)) for (const region of regionsOf(k)) ready(region);
        if (s.t.kid[k] >= 0) stack.push(s.t.kid[k] + 1, s.t.kid[k]);
        else if (enemyOf(k, holder) && frontier(k, holder)) filed.push(k);
      }
      walls.set(key, filed);
      return filed;
    };
    const below = [];
    const clearIn = (cx, py, sx, sy, holder) => {
      const rx = half / sx;
      const ry = half / sy;
      const x0 = Math.floor((cx - rx) / WALL_SQUARE);
      const x1 = Math.floor((cx + rx) / WALL_SQUARE);
      const y0 = Math.floor((py - ry) / WALL_SQUARE);
      const y1 = Math.floor((py + ry) / WALL_SQUARE);
      for (let bx = x0; bx <= x1; bx += 1) {
        for (let by = y0; by <= y1; by += 1) {
          for (const first of wallSquare(bx, by, holder)) {
            // (Halved since it was filed, by a region cut for another square: its leaves.)
            below.length = 0;
            below.push(first);
            while (below.length > 0) {
              const k = below.pop();
              cornersOf(s.t, k, w);
              if (Math.max(w[0], w[2], w[4]) < cx - rx || Math.min(w[0], w[2], w[4]) > cx + rx || Math.max(w[1], w[3], w[5]) < py - ry || Math.min(w[1], w[3], w[5]) > py + ry) continue;
              if (s.t.kid[k] >= 0) {
                below.push(s.t.kid[k] + 1, s.t.kid[k]);
                continue;
              }
              if (kmToTriangle(cx, py, w, sx, sy) <= half && enemyOf(k, holder) && wallNear(k, holder, cx, py, sx, sy)) return false;
            }
          }
        }
      }
      return true;
    };
    const clear = (px, py, holder) => {
      const [sx, sy] = kmPerUnit(toLat(py));
      const rx = half / sx;
      if (!clearIn(px, py, sx, sy, holder)) return false;
      // (Near the 180th meridian, its other side too.)
      if (px - rx < 0 && !clearIn(px + X_TURN, py, sx, sy, holder)) return false;
      if (px + rx > X_TURN && !clearIn(px - X_TURN, py, sx, sy, holder)) return false;
      return true;
    };
    // Whether any of a leaf lies so deep: its middle, or, of a leaf broader than an eighth of the breadth, any of a net of
    // places over it an eighth of the breadth apart. (A leaf part of which lies deep is read as deep: a room is closed
    // only where none of the ground leading out of it does.)
    const deepKept = new Map();
    const corner = new Float64Array(6);
    const deep = (n, holder) => {
      const kept = deepKept.get(n);
      if (kept !== undefined) return kept;
      cornersOf(s.t, n, corner);
      const mx = (corner[0] + corner[2] + corner[4]) / 3;
      const my = (corner[1] + corner[3] + corner[5]) / 3;
      const [sx, sy] = kmPerUnit(toLat(my));
      const ex = (corner[2] - corner[0]) * sx;
      const ey = (corner[3] - corner[1]) * sy;
      const leg = Math.sqrt(ex * ex + ey * ey);
      // (Small enough that every place of it lies within half the breadth of the enemy's ground beside it, with no border
      // through that: a place of it lies no farther than 1.12 of a short side from any half of one of its edges.)
      if (1.2 * leg <= half) {
        for (let edge = 0; edge < 3; edge += 1) {
          const next = s.t.nb[n * 3 + edge];
          if (next >= 0 && !(s.t.flag[next] & MIXED) && enemyOf(next, holder)) {
            deepKept.set(n, false);
            return false;
          }
        }
      }
      // (Of the holder's side's alone and so broad that half the breadth round its middle lies within it: deep.)
      if (!(s.t.flag[n] & MIXED) && LEG_TO_MIDDLE * leg >= half) {
        deepKept.set(n, true);
        return true;
      }
      let open = clear(mx, my, holder);
      if (!open) {
        const steps = Math.min(16, Math.ceil((4 * leg) / half));
        for (let i = 0; i < steps && !open; i += 1) {
          for (let j = 0; i + j < steps && !open; j += 1) {
            const u = (i + 1 / 3) / steps;
            const r = (j + 1 / 3) / steps;
            open = clear(corner[0] + u * (corner[2] - corner[0]) + r * (corner[4] - corner[0]), corner[1] + u * (corner[3] - corner[1]) + r * (corner[5] - corner[1]), holder);
          }
        }
      }
      deepKept.set(n, open);
      return open;
    };
    // Each deep leaf's room once known: -1 open, else the room's number.
    const roomOf = new Map();
    const taken = new Set();
    const leavesOf = (n, out) => {
      if (s.t.kid[n] >= 0) {
        leavesOf(s.t.kid[n], out);
        leavesOf(s.t.kid[n] + 1, out);
      } else out.push(n);
      return out;
    };
    // The seeds: the holder's ground beside what each painter painted today, a holder's together, in the order found.
    const seeded = new Set();
    const groups = new Map();
    for (let index = 0; index < laid.length; index += 2) {
      const painter = s.names[laid[index + 1]];
      for (const p of leavesOf(laid[index], [])) {
        if (!painter || !sides.together(holderOfLeaf(p), painter)) continue;
        for (let edge = 0; edge < 3; edge += 1) {
          const seed = s.t.nb[p * 3 + edge];
          if (seed < 0 || seeded.has(seed)) continue;
          const holder = holderOfLeaf(seed);
          if (!holder || !sides.hostile(painter, holder) || kindOf(seed, holder) !== 1) continue;
          seeded.add(seed);
          const key = nameKey(holder);
          const group = groups.get(key) ?? groups.set(key, { holder, seeds: [] }).get(key);
          group.seeds.push(seed, painter);
        }
      }
    }
    for (const { holder, seeds } of groups.values()) {
      // (The walls are this holder's enemies' ground.)
      walls.clear();
      deepKept.clear();
      // The holder's ground within half the breadth and a half again of the seeds (the nearest a room's deep ground
      // beside them lies is half the breadth off), searched from all of them at once, each leaf once, from the seed it
      // was first reached from: the deep leaves there, the rooms to look at, each with its painter. (A leaf so near its
      // seed that all of it lies within half the breadth of the painted ground the seed touches is not asked.)
      const near = [];
      const origin = new Map();
      for (let index = 0; index < seeds.length; index += 2) {
        middleOf(seeds[index], at);
        near.push(seeds[index]);
        origin.set(seeds[index], [at[0], at[1], seeds[index + 1], legKm(seeds[index])]);
      }
      const reach = 1.5 * half;
      const cores = [];
      for (let step = 0; step < near.length; step += 1) {
        const n = near[step];
        const [ox, oy, painter, seedLeg] = origin.get(n);
        const [sx, sy] = kmPerUnit(toLat(oy));
        middleOf(n, point);
        const fx = (point[0] - ox) * sx;
        const fy = (point[1] - oy) * sy;
        const fromSeed = Math.sqrt(fx * fx + fy * fy);
        if (fromSeed + 0.75 * legKm(n) + 1.12 * seedLeg > half && deep(n, holder)) {
          cores.push(n, painter);
          continue;
        }
        for (let across = 0; across < 3; across += 1) {
          const next = s.t.nb[n * 3 + across];
          if (next < 0 || origin.has(next) || kindOf(next, holder) !== 1) continue;
          middleOf(next, point);
          const dx = (point[0] - ox) * sx;
          const dy = (point[1] - oy) * sy;
          if (dx * dx + dy * dy > reach * reach) continue;
          origin.set(next, [ox, oy, painter, seedLeg]);
          near.push(next);
        }
      }
      for (let index = 0; index < cores.length; index += 2) {
        const core = cores[index];
        const painter = cores[index + 1];
        if (roomOf.has(core) || taken.has(core)) continue;
        // The room: deep leaves joined to it, till the way out is reached, or ground known open.
        const room = [core];
        const inRoom = new Set([core]);
        let roomKm2 = leafKm2(core);
        let open = false;
        for (let step = 0; step < room.length && !open; step += 1) {
          const n = room[step];
          for (let across = 0; across < 3 && !open; across += 1) {
            const next = s.t.nb[n * 3 + across];
            if (next < 0 || inRoom.has(next)) continue;
            const kind = kindOf(next, holder);
            if (kind === 2 || roomOf.get(next) === -1) open = true;
            else if (kind === 1 && deep(next, holder)) {
              inRoom.add(next);
              room.push(next);
              roomKm2 += leafKm2(next);
              if (room.length > most || roomKm2 > mostKm2) open = true;
            }
          }
        }
        const number = open ? -1 : found.length;
        for (const n of room) roomOf.set(n, number);
        if (open) continue;
        // The ground round it, as far as half the breadth from it: each leaf of the holder's reached from the room,
        // nearer than that to the leaf of it it was reached from.
        const source = new Map(room.map((n) => [n, n]));
        const leaves = [...room];
        for (let step = 0; step < leaves.length; step += 1) {
          const n = leaves[step];
          for (let across = 0; across < 3; across += 1) {
            const next = s.t.nb[n * 3 + across];
            if (next < 0 || source.has(next) || roomOf.has(next) || taken.has(next) || deepKept.get(next) === true || kindOf(next, holder) !== 1) continue;
            const from = source.get(n);
            middleOf(next, point);
            const [nx, ny] = kmPerUnit(toLat(point[1]));
            if (kmToTriangle(point[0], point[1], cornersOf(s.t, from, w), nx, ny) > half) continue;
            source.set(next, from);
            leaves.push(next);
          }
        }
        // (And what of the holder's ground that leaves shut in, between it and the enemy's, too small to lead anywhere:
        // a strip along its wall a leaf too far from the room, not a sliver left behind.)
        const inFill = new Set(leaves);
        for (let step = 0, count = leaves.length; step < count; step += 1) {
          for (let across = 0; across < 3; across += 1) {
            const first = s.t.nb[leaves[step] * 3 + across];
            if (first < 0 || inFill.has(first) || taken.has(first) || kindOf(first, holder) !== 1) continue;
            const shut = [first];
            const seen = new Set([first]);
            let closed = true;
            for (let at2 = 0; at2 < shut.length && closed; at2 += 1) {
              for (let side = 0; side < 3 && closed; side += 1) {
                const next = s.t.nb[shut[at2] * 3 + side];
                if (next < 0 || seen.has(next) || inFill.has(next)) continue;
                seen.add(next);
                const kind = kindOf(next, holder);
                if (kind === 2 || taken.has(next)) closed = false;
                else if (kind === 1) {
                  shut.push(next);
                  if (shut.length > SHUT_MOST) closed = false;
                }
              }
            }
            if (!closed) continue;
            for (const n of shut) {
              inFill.add(n);
              leaves.push(n);
            }
          }
        }
        let km2 = 0;
        let west = Infinity;
        let east = -Infinity;
        let south = Infinity;
        let north = -Infinity;
        for (const n of leaves) {
          taken.add(n);
          km2 += leafKm2(n);
          cornersOf(s.t, n, w);
          west = Math.min(west, w[0], w[2], w[4]);
          east = Math.max(east, w[0], w[2], w[4]);
          south = Math.min(south, w[1], w[3], w[5]);
          north = Math.max(north, w[1], w[3], w[5]);
        }
        found.push({ holder, to: painter, leaves, km2, box: [toLng(west), toLat(south), toLng(east), toLat(north)] });
      }
    }
    return found;
  };
  // A room's leaves given to the one who closed it (taking.js closeRings), in the regions `may(region)` lets him take:
  // each leaf's own region's ground, and of a leaf a border runs through, its ground of the regions across it that was
  // the room's holder's side's (`fromSide(name)`); and of the leaves beside them a border runs through, their ground of
  // those regions that was the room's holder's side's: no sliver of it left along a border, inside the room or round it. { regions: [region, ...], cells: Map region -> [code, depth,
  // ...] }, or null for nothing taken.
  const fillRoom = (to, leaves, may, fromSide) => {
    const name = clean(to);
    if (!name) return null;
    const code = codeFor(name);
    const cells = new Map();
    const giveTo = (n, region) => {
      if (!give(n, region, holdFor(region, code))) return;
      const each = cells.get(region) ?? cells.set(region, []).get(region);
      each.push(codeOf(s.t, n), s.t.depth[n]);
    };
    // (Each leaf of the room gives every region's ground it holds: its own region's, and of a leaf a border runs through,
    // the region's across it that was the room's holder's side's. The regions it reaches cut first, as every region
    // given ground is: what of them is whose is measured on their own leaves.)
    const reached = new Set();
    for (const n of leaves) for (const region of regionsOf(n)) if (may(region)) reached.add(region);
    for (const region of [...reached].sort((one, other) => one - other)) ready(region);
    const leavesUnder = (n, out) => {
      if (s.t.kid[n] < 0) out.push(n);
      else {
        leavesUnder(s.t.kid[n], out);
        leavesUnder(s.t.kid[n] + 1, out);
      }
      return out;
    };
    for (const first of leaves) {
      for (const n of leavesUnder(first, [])) {
        for (const region of regionsOf(n)) {
          if (!may(region) || (region !== s.t.reg[n] && !fromSide(nameIn(n, region)))) continue;
          giveTo(n, region);
        }
      }
    }
    const inRoom = new Set(leaves);
    for (const n of leaves) {
      for (let edge = 0; edge < 3; edge += 1) {
        const next = s.t.nb[n * 3 + edge];
        if (next < 0 || inRoom.has(next) || !(s.t.flag[next] & MIXED) || uncut(s.t, next)) continue;
        for (const region of regionsOf(next)) {
          if (region === s.t.reg[next] || !cells.has(region) || !fromSide(nameIn(next, region))) continue;
          giveTo(next, region);
        }
      }
    }
    if (cells.size === 0) return null;
    for (const [region, each] of cells) {
      if (s.days) {
        const fallen = s.fallen.get(region) ?? s.fallen.set(region, []).get(region);
        for (let k = 0; k < each.length; k += 2) fallen.push(each[k], each[k] + CELLS[each[k + 1]]);
      }
      noteLaid(region, name);
      s.settled.delete(region);
      touch(region);
    }
    return { regions: [...cells.keys()].sort((one, other) => one - other), cells };
  };

  // Everyone who holds any of a region: [{ owner, share }].
  const presentIn = (region) => [...sharesOf(region).values()].filter((entry) => entry.owner && entry.share > 0);
  // One holder's ground of a region handed to another (director.js): only what it painted; the rest is as it was.
  const handOver = (region, fromName, to) => {
    const fromKey = nameKey(fromName);
    const name = clean(to);
    if (!fromKey || !name) return;
    const hold = holdFor(region, codeFor(name));
    let any = false;
    const handed = [];
    eachPainted(region, (n) => {
      if (nameKey(nameIn(n, region)) === fromKey) handed.push(n);
    });
    for (const n of handed) any = give(n, region, hold) || any;
    for (const entry of s.laid.get(region) ?? []) entry.names = [...new Set(entry.names.map((other) => (nameKey(other) === fromKey ? name : other)))];
    if (any) touch(region);
  };
  // Of a region's painted ground, what a test does not keep is its holder's in the records again.
  const drop = (region, keep = null) => {
    const dropped = [];
    eachPainted(region, (n) => {
      if (!(keep && keep(nameIn(n, region)))) dropped.push(n);
    });
    for (const n of dropped) give(n, region, 0);
    s.laid.delete(region);
    s.ways.delete(region);
    touch(region);
  };
  // A region's ground its holder in the records holds by being so (a leaf's hold 0) painted as that holder's, by name:
  // before the records change while the ground is to stay as it is (taking.js settleRegion).
  const pin = (region) => {
    const holder = holders.holder(region);
    if (!holder) return;
    const hold = codeFor(holder);
    ready(region);
    const base = [];
    const [west, south, east, north] = regionBoxOf(map, region);
    forEachLeafIn(s.t, west, south, east, north, (n) => {
      if (reachesInto(n, region) && !holdIn(s.t, n, region)) base.push(n);
    });
    for (const n of base) give(n, region, hold);
    touch(region);
  };
  // A region settled (taking.js settleRegion): its ground stays as the war left it, owned. Ground of its holder in the
  // records is its own again (0), the rest is kept as it is.
  const settle = (region) => {
    const base = nameKey(holders.holder(region));
    const mine = [];
    eachPainted(region, (n) => {
      if (nameKey(nameIn(n, region)) === base) mine.push(n);
    });
    for (const n of mine) give(n, region, 0);
    s.settled.add(region);
    s.laid.delete(region);
    touch(region);
  };

  // Of a region held in parts, a few places deep inside each holder's ground (the places it is measured at).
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

  const regions = () => [...new Set([...s.t.held.keys(), ...s.t.sides.keys()])].sort((one, other) => one - other);

  // ---- the days --------------------------------------------------------------------------------------------------

  // A region's painted ground as it stands: { codes, depths, names } in the tree's order, its own leaves' and its
  // side of those across its border.
  const paintedOf = (region) => {
    const out = { codes: [], depths: [], names: [] };
    if (!anyPainted(s.t, region)) return out;
    const [west, south, east, north] = regionBoxOf(map, region);
    forEachLeafIn(s.t, west, south, east, north, (n) => {
      const hold = holdIn(s.t, n, region);
      if (!hold) return;
      out.codes.push(codeOf(s.t, n));
      out.depths.push(s.t.depth[n]);
      out.names.push(s.names[hold]);
    });
    return out;
  };
  // Each region's holder in the records as the day begins.
  const basesNow = () => atlas.regions.map((record, region) => holders.holder(region));
  // The evening: of each region changed today, or handed over whole in the records, the leaves whose holder changed
  // since the morning (each whole, with the name it now has), and the region's holder in the records where that
  // changed. Leaves that were and are the region's holder in the records are told by `b` alone. Ground that fell in a
  // pocket today is marked so (`fill`): the map closes it in rather than painting it as the troops pass.
  const evening = () => {
    const now = basesNow();
    s.baseAt ??= now;
    const day = new Map();
    const regionsDue = new Set(s.today);
    for (let region = 0; region < now.length; region += 1) if (nameKey(now[region]) !== nameKey(s.baseAt[region])) regionsDue.add(region);
    for (const region of [...regionsDue].sort((one, other) => one - other)) {
      const was = s.evening.get(region) ?? { codes: [], depths: [], names: [] };
      const wasBase = s.baseAt[region];
      const base = now[region];
      const after = paintedOf(region);
      const changed = [];
      // (What a stretch of codes held this morning: every name it held, the morning's holder in the records where
      // nothing lay. Where that holder is not the evening's, nothing laid is nothing: a leaf laid this evening is told
      // whatever its name, as the evening's holder in the records now holds where nothing lies.)
      const gap = nameKey(base) === nameKey(wasBase) ? nameKey(wasBase) : "\u0000";
      let pointer = 0;
      const heldOver = (from, to) => {
        while (pointer > 0 && was.codes[pointer - 1] + CELLS[was.depths[pointer - 1]] > from) pointer -= 1;
        while (pointer < was.codes.length && was.codes[pointer] + CELLS[was.depths[pointer]] <= from) pointer += 1;
        const out = new Set();
        let at = from;
        for (let index = pointer; index < was.codes.length && was.codes[index] < to; index += 1) {
          if (was.codes[index] > at) out.add(gap);
          out.add(nameKey(was.names[index]));
          at = was.codes[index] + CELLS[was.depths[index]];
        }
        if (at < to) out.add(gap);
        return out;
      };
      for (let at = 0; at < after.codes.length; at += 1) {
        const held = heldOver(after.codes[at], after.codes[at] + CELLS[after.depths[at]]);
        if (held.size !== 1 || !held.has(nameKey(after.names[at]))) changed.push([after.codes[at], after.depths[at], after.names[at]]);
      }
      // (Ground painted this morning that is its holder's in the records again: each leaf of it now, by that name.)
      if (was.codes.length > 0) {
        const seen = new Set();
        pointer = 0;
        for (let at = 0; at < was.codes.length; at += 1) {
          if (nameKey(was.names[at]) === nameKey(base)) continue;
          const node = nodeOf(was.codes[at], was.depths[at]);
          const visit = (n) => {
            if (s.t.kid[n] >= 0) {
              visit(s.t.kid[n]);
              visit(s.t.kid[n] + 1);
              return;
            }
            if (seen.has(n) || holdIn(s.t, n, region)) return;
            seen.add(n);
            changed.push([codeOf(s.t, n), s.t.depth[n], base]);
          };
          visit(node);
        }
      }
      changed.sort((one, other) => one[0] - other[0]);
      const fallen = s.fallen.get(region) ?? [];
      const inFall = (code) => {
        for (let at = 0; at < fallen.length; at += 2) if (code >= fallen[at] && code < fallen[at + 1]) return true;
        return false;
      };
      if (changed.length > 0 || nameKey(base) !== nameKey(wasBase)) {
        if (s.days && !s.days.start.has(region)) s.days.start.set(region, { base: wasBase, cells: was });
        day.set(region, { base: nameKey(base) !== nameKey(wasBase) ? base : null, cells: changed, fill: changed.map(([code]) => (inFall(code) ? 1 : 0)) });
      }
      s.evening.set(region, after);
    }
    s.baseAt = now;
    s.today.clear();
    s.fallen.clear();
    if (s.days) s.days.each.push(day);
  };
  // The node a code names, as deep as the tree is there (no deeper than asked).
  const nodeOf = (code, depth) => {
    const top = CELLS[0];
    let n = Math.floor(code / top);
    let pos = code - n * top;
    for (let at = 0; at < depth && s.t.kid[n] >= 0; at += 1) {
      const half = CELLS[at] / 2;
      if (pos >= half) {
        pos -= half;
        n = s.t.kid[n] + 1;
      } else n = s.t.kid[n];
    }
    return n;
  };
  // The days of the run as a world keeps them (painted.js): null where none changed anything. Past DAYS_NUMBERS_MOST
  // numbers, the run's first days are laid together into the ground it began from (the map plays it from the first
  // day kept).
  const writeDays = () => (s.days ? writeGroundDays(s.days, { atlas, holderOf: holders.holder, daysMost }) : null);
  // (The days as they were kept, every one: a war fought in theatres has each theatre's laid together before they are
  // written, writeGroundDays. Not copied: read before the run goes on.)
  const daysRaw = () => (s.days ? { start: s.days.start, each: s.days.each } : null);

  // The ground as a world keeps it, with each region's holder in the records and shares.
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
    const days = writeDays();
    return { clock: s.clock, tree: writeTree(s.t, map, s.names), bases, shares, ...(days ? { days } : {}) };
  };

  if (!resume) {
    const kept = stored?.tree;
    // (A copy of a war is made on the tree copied whole.)
    if (given) s.pending.clear();
    else if (kept && typeof kept === "object") readTree(s.t, map, kept, stored?.bases, codeFor, holders, onSplit);
    else if (stored?.claims && typeof stored.claims === "object" && Object.keys(stored.claims).length > 0) convertRecords(s.t, map, readOldGround(atlas, holders, stored), codeFor, holders, onSplit);
    mergeAll(s.t, map, s.pending);
    s.pending.clear();
    if (s.days) {
      s.baseAt = basesNow();
      for (const region of regions()) s.evening.set(region, paintedOf(region));
    }
  }

  return {
    tree: () => s.t,
    map,
    names: () => s.names,
    // (The days are history that only grows, each day's record and each region's first evening made once and never
    // changed: pointed at with how far they had come, as the run's log is, and not copied. Copied, a checkpoint on day k
    // held k days of them, and a skip's checkpoints days² of them.)
    checkpoint: (copy) => {
      if (!s.days) return { shared: [], state: copy(s) };
      const { days, ...rest } = s;
      return { shared: [days.each, days.start], state: { ...copy(rest), days: { each: days.each, start: days.start, kept: [days.each.length, days.start.size] } } };
    },
    // The tree as it stands, copied, for a copy of the war to be made on (planner.js trialPacketOf): { t, names }.
    // (One a morning: every copy made before the ground changes is made on the same.)
    snapshot: () => {
      if (!copied || copied.clock !== s.clock) copied = { clock: s.clock, state: { t: cloneTree(s.t), names: [...s.names] } };
      return copied.state;
    },
    holderAt,
    noneHeld,
    // (A step of the day that asks of quiet ground begins: a square that changes after it is read in it is not read again.)
    quietLook: () => {
      quietLooks += 1;
    },
    // (How much of the ground the day's work went into: the squares a leaf was given another holder in since `since`
    // (a count the caller keeps: `now`), of those ever asked of (`known`), each `squareKm` on a side where the flat
    // world is true to shape; whether everything was marked since (`all`); and, since the ground was made, how often
    // quiet ground was asked after, how often nothing was there, and the leaves read to answer.)
    quietStats: (since = 0) => {
      let moved = 0;
      for (const at of movedAt.values()) if (at > since) moved += 1;
      return { moved, known: heldKept.size, now: moves, all: allMoved > since, squareKm: QUIET_UNITS * UNIT_KM, asked: quietAsked, quiet: quietFound, read: quietRead };
    },
    sharesOf,
    shareOf,
    openPlaces,
    nearestHeld,
    reaches,
    claim,
    fill,
    roomsClosed,
    fillRoom,
    leafAt,
    shutToday,
    shutAt,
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
    pin,
    settle,
    settled: (region) => !has(region) || s.settled.has(region),
    namesOf,
    version: versionOf,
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
    touch,
    changed: () => {
      const out = [...s.touched].sort((one, other) => one - other);
      s.touched.clear();
      return out;
    },
    clock: () => s.clock,
    // The evening: halves alike joined again (a front that moved on leaves big triangles behind it), the day's changes
    // kept (a war's run: in as few leaves as hold them, joined), and the day turns.
    tick: () => {
      if (!trial) mergeAll(s.t, map, s.pending);
      s.pending.clear();
      if (s.days) evening();
      else s.today.clear();
      s.edges.clear();
      s.todayLaid = [];
      s.clock += 1;
    },
    write,
    daysRaw,
    // (Every region whose ground was touched in the run, ever, in order: what a war fought in theatres asks of whose
    // ground each changed: theatres.js.)
    touchedEver: () => [...s.versions.keys()].sort((one, other) => one - other),
    // (And how many times each was touched: the run's watch over a theatre reads what was touched each day.)
    touches: () => s.versions,
    // What the tree is: its leaves and nodes, and the room its arrays take.
    stats: () => ({ ...countOf(s.t), bytes: s.t.cap * 35, holders: s.names.length - 1 }),
  };
};

// The days of a run as a world keeps them (painted.js), from what its ground kept of them ({ start, each }: each region's
// ground as it was the first evening it changed, and what each evening changed): null where none changed anything. Past
// `daysMost` numbers, the run's first days are laid together into the ground it began from (the map plays it from the
// first day kept). `holderOf(region)`: who holds it in the records as the run ends.
export const writeGroundDays = (days, { atlas, holderOf, daysMost = DAYS_NUMBERS_MOST }) => {
  if (!days || days.each.length === 0) return null;
  const regionsTold = new Set(days.start.keys());
  const start = new Map();
  for (const region of regionsTold) start.set(region, { base: days.start.get(region).base, cells: days.start.get(region).cells });
  const each = days.each.map((day) => day);
  let first = 0;
  const cost = () => {
    let numbers = 0;
    for (const { cells } of start.values()) numbers += cells.codes.length * 3;
    for (const day of each) for (const entry of day.values()) numbers += entry.cells.length * 4;
    return numbers;
  };
  while (each.length > 1 && cost() > daysMost) {
    const day = each.shift();
    first += 1;
    for (const [region, entry] of day) {
      const was = start.get(region) ?? { base: entry.base ?? holderOf(region), cells: { codes: [], depths: [], names: [] } };
      const base = entry.base ?? was.base;
      start.set(region, { base, cells: laidOver(was.cells, entry.cells, base) });
    }
  }
  const table = new Map();
  const names = [];
  const indexOf = (name) => {
    let index = table.get(name);
    if (index === undefined) {
      index = names.length;
      names.push(name);
      table.set(name, index);
    }
    return index;
  };
  const ids = [...regionsTold].sort((one, other) => one - other);
  const from = {};
  for (const region of ids) {
    const entry = start.get(region);
    from[atlas.regions[region].id] = { b: indexOf(clean(entry.base)), ...(writeCells(entry.cells, table, names) ?? {}) };
  }
  const d = each.map((day) => {
    const out = {};
    for (const region of [...day.keys()].sort((one, other) => one - other)) {
      const entry = day.get(region);
      const cells = { codes: entry.cells.map((cell) => cell[0]), depths: entry.cells.map((cell) => cell[1]), names: entry.cells.map((cell) => clean(cell[2])) };
      const flags = writeFlags(entry.fill);
      out[atlas.regions[region].id] = { ...(entry.base !== null ? { b: indexOf(clean(entry.base)) } : {}), ...(writeCells(cells, table, names) ?? {}), ...(flags ? { f: flags } : {}) };
    }
    return out;
  });
  return { v: 1, first, names, from, d };
};

// ---- the tree as a world keeps it ----------------------------------------------------------------------------------

// The painted leaves of each region, in the tree's order: { v: 1, names: [...], regions: { regionId: { c, h, s } } }
// (tree/painted.js), `s` those of other regions' leaves holding its ground across its border.
export const writeTree = (t, map, names) => {
  const out = { v: 1, names: [], regions: {} };
  const table = new Map();
  const ids = [...new Set([...t.held.keys(), ...t.sides.keys()])].sort((one, other) => one - other);
  for (const region of ids) {
    const own = { codes: [], depths: [], names: [] };
    const side = { codes: [], depths: [], names: [] };
    const [west, south, east, north] = regionBoxOf(map, region);
    forEachLeafIn(t, west, south, east, north, (n) => {
      const hold = holdIn(t, n, region);
      if (!hold) return;
      const into = t.reg[n] === region ? own : side;
      into.codes.push(codeOf(t, n));
      into.depths.push(t.depth[n]);
      into.names.push(names[hold]);
    });
    const ownRow = writeCells(own, table, out.names);
    const sideRow = writeCells(side, table, out.names);
    if (ownRow || sideRow) out.regions[map.atlas.regions[region].id] = { ...(ownRow ?? {}), ...(sideRow ? { s: sideRow } : {}) };
  }
  return out;
};
// A world's tree read into one made from the map: each leaf made where the tree is coarser and given its holder. Only
// its rows in force (`bases`, the holders in the records it was written under: tree/painted.js rowsInForce).
export const readTree = (t, map, kept, bases, codeFor, holders, onSplit = null) => {
  const names = list(kept?.names).map(clean);
  for (const [region, row] of rowsInForce(map.atlas, holders, kept?.regions, bases)) {
    cutRegion(t, map, region);
    const base = nameKey(holders.holder(region));
    for (const cells of [readCells(row, names), readCells(row?.s, names)]) {
      for (let at = 0; at < cells.codes.length; at += 1) {
        const n = ensure(t, map, cells.codes[at], cells.depths[at], onSplit);
        const hold = nameKey(cells.names[at]) === base ? 0 : codeFor(cells.names[at]);
        const mark = (k) => {
          if (t.kid[k] >= 0) {
            mark(t.kid[k]);
            mark(t.kid[k] + 1);
          } else if (t.reg[k] === region || (t.flag[k] & MIXED)) setHoldIn(t, map, k, region, hold);
        };
        mark(n);
      }
    }
  }
};
// A world's ground from before the tree (oldGround.js) read into it, once, from the records' own geometry: in each region
// with records, a leaf the edge of anything they hold runs through (a band's, an outline's, the line a fill with no
// outline drew between its places and its old holders': oldGround.js edgeIn) is halved down to FRONT_DEPTH; a leaf no
// such edge runs through is all one, its ground of the region held as any place of it there is. Then each of the
// region's own places the old engine held otherwise than the ground round it (a day's `odd` places, a fill's places
// taken: oldGround.js holderOfPlace) is held so, in a leaf of FRONT_DEPTH round it. (A leaf is asked of a little more
// than itself, GROWN: its edges are straight on the flat world, the records' in degrees.)
const GROWN = 1.5;
export const convertRecords = (t, map, old, codeFor, holders, onSplit = null) => {
  const v = new Float64Array(6);
  const tri = new Float64Array(6);
  for (const region of old.regions()) {
    cutRegion(t, map, region);
    const base = nameKey(holders.holder(region));
    const ask = (x, y) => {
      const lng = toLng(x);
      const lat = toLat(y);
      return map.atlas.regionAt(lng, lat) === region ? old.holderAt(lng, lat, region) : null;
    };
    const holdOf = (name) => (nameKey(name) === base ? 0 : codeFor(name));
    const visit = (n) => {
      if (t.kid[n] >= 0) {
        visit(t.kid[n]);
        visit(t.kid[n] + 1);
        return;
      }
      const mixed = t.flag[n] & MIXED;
      if (!mixed && t.reg[n] !== region) return;
      if (mixed && t.reg[n] !== region && !regionsIn(t, map, n).includes(region)) return;
      cornersOf(t, n, v);
      const mx = (v[0] + v[2] + v[4]) / 3;
      const my = (v[1] + v[3] + v[5]) / 3;
      for (let at = 0; at < 6; at += 2) {
        tri[at] = toLng(mx + (v[at] - mx) * GROWN);
        tri[at + 1] = toLat(my + (v[at + 1] - my) * GROWN);
      }
      if (t.depth[n] < FRONT_DEPTH && old.edgeIn(region, tri)) {
        split(t, map, n, onSplit);
        visit(n);
        return;
      }
      // (Its ground of the region: as the most of its places that lie in the region say; where none does, as its
      // middle would be held were it in the region.)
      const answers = [ask(mx, my)];
      for (let at = 0; at < 6; at += 2) answers.push(ask(v[at] + (mx - v[at]) * 0.05, v[at + 1] + (my - v[at + 1]) * 0.05));
      const counts = new Map();
      for (const answer of answers) if (answer !== null) counts.set(nameKey(answer), [answer, (counts.get(nameKey(answer))?.[1] ?? 0) + 1]);
      let name = counts.size === 0 ? old.holderAt(toLng(mx), toLat(my), region) : "";
      let most = 0;
      for (const [, [answer, count]] of [...counts].sort((one, other) => (one[0] < other[0] ? -1 : 1))) {
        if (count > most) {
          most = count;
          name = answer;
        }
      }
      setHoldIn(t, map, n, region, holdOf(name));
    };
    const [west, south, east, north] = regionBoxOf(map, region);
    const roots = [];
    forEachLeafIn(t, west, south, east, north, (n) => roots.push(n));
    for (const n of roots) visit(n);
    // The region's own places held otherwise than the ground round them.
    const places = samplesOf(map.atlas, region);
    for (let place = 0; place < places.length / 2; place += 1) {
      const lng = places[place * 2];
      const lat = places[place * 2 + 1];
      const held = old.holderOfPlace(region, place);
      if (nameKey(held) === nameKey(old.holderAt(lng, lat, region))) continue;
      const x = toX(homeLng(lng));
      const y = toY(lat);
      let n = locate(t, x, y);
      while (n >= 0 && t.depth[n] < FRONT_DEPTH) {
        split(t, map, n, onSplit);
        n = locate(t, x, y);
      }
      if (n >= 0) setHoldIn(t, map, n, region, holdOf(held));
    }
  }
};

