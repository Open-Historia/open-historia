/*! Open Historia — forces: a formation drawn on the map, and the troops that stand in it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make a tool in the war room called formation where you draw a formation and
// the troops nearest organize themselves into that formation" (the owner,
// 2026-11-26).
//
// The player draws a shape on the map with the war room's Formation tool: an
// open line (a front, an arc, a wedge) or a closed ring round something. This
// works out what that comes to, before anything is ordered:
//
//   the shape     the line as drawn, cleaned, and cut to the points an order
//                 keeps (state.js PATH_POINTS_MOST) without losing its corners
//   how many      as many formations as fill it at the spacing formations of one
//                 line stand at (LINE_GAP breadths: constants.js), the ends of an
//                 open line included; the player may ask for more or fewer
//   which         of the formations picked out, where any are, else of the
//                 player's own (leaving out garrisons, those at sea and those
//                 under an order of the story's, as the story's own send leaves
//                 them out: storyOrders.js), those whose marches to the places
//                 come shortest in all, by the engine's own pace (MARCH_KM)
//   their places  spread along the shape, each a little off its even share of it
//                 (a line of men is never ruled straight), and each formation
//                 given the place that keeps the ways they take from crossing:
//                 any two whose ways cross swap places (that always shortens the
//                 two ways together, so it comes to an end), until none cross
//
// "you should be able to draw multiple formations and it should recheck where
// troops come from for the other formations for max efficiency" (the owner,
// 2026-11-27). Several shapes may wait at once, and which formation goes to which
// place is chosen for all of them together (planFormations): every place of every
// shape against every formation that may go, each formation to one place at most,
// the marches the fewest days in all (jointAssignment). Drawn one after the other,
// a second shape takes the troops it is nearest from the first where the first has
// others nearly as near, as no shape planned by itself could.
//   facing        each place's outward side: away from the middle of a ring, and
//                 on an open line away from the side the troops come from
//
// The order it makes is the engine's own: one `hold` order along the line drawn
// (`path`), with each formation's place in it (`slots`), so that it is one order
// in the room's list and is called off like any other. Nothing moves until time
// passes, and each formation then goes its own way to its own place (tasks.js).
//
// Pure, the same on every machine, and runs in bare node.

import { LINE_GAP, MARCH_KM, TAKE_KM } from "./constants.js";
import { arcTan2, drawFrom, kmBetween, localKm, offsetBy, placeAlong, wayKm } from "./globe.js";
import { nameKey } from "./parties.js";
import { ORDER_UNITS_MOST, PATH_POINTS_MOST, marches, pointOf } from "./state.js";
import { troopFigures, troopTypeOf, troopTypesOf } from "./troopTypes.js";

const PI = 3.141592653589793;
const list = (value) => (Array.isArray(value) ? value : []);
const LIVE = new Set(["standing", "under-way"]);

// How far apart the formations of one line stand, in km, in an era.
export const formationGap = (era = 2) => LINE_GAP * TAKE_KM[Math.max(0, Math.min(TAKE_KM.length - 1, Math.round(Number(era) || 0)))];

// The points of a way that keep its shape within `tolerance` km of it (the way taken apart at its farthest point
// from the straight line between its ends, again and again). `flat` holds each point as east and north km.
const keptPoints = (flat, tolerance) => {
  const keep = new Array(flat.length).fill(false);
  keep[0] = true;
  keep[flat.length - 1] = true;
  const stack = [[0, flat.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop();
    const [ax, ay] = flat[from];
    const [bx, by] = flat[to];
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    let far = -1;
    let farKm = tolerance;
    for (let at = from + 1; at < to; at += 1) {
      const [px, py] = flat[at];
      let share = length > 0 ? ((px - ax) * dx + (py - ay) * dy) / length : 0;
      share = share < 0 ? 0 : share > 1 ? 1 : share;
      const ex = px - ax - dx * share;
      const ey = py - ay - dy * share;
      const km = Math.sqrt(ex * ex + ey * ey);
      if (km > farKm) {
        farKm = km;
        far = at;
      }
    }
    if (far < 0) continue;
    keep[far] = true;
    stack.push([from, far], [far, to]);
  }
  return keep;
};

// A shape drawn on the map, as an order keeps it: { way, closed, km }, the way as [lng, lat] points (a ring's last
// point its first again), or null where what was drawn is no shape. Of a way drawn with more points than an order
// keeps, the points that hold its shape best are kept.
//   closed   it was drawn round, ending where it began
export const formationWay = (points, { closed = false, measure } = {}) => {
  const clean = [];
  for (const entry of list(points)) {
    const point = pointOf(entry);
    const last = clean[clean.length - 1];
    if (!point || (last && last[0] === point[0] && last[1] === point[1])) continue;
    clean.push(point);
  }
  // (A ring's last point is its first: it is taken off here and put back once the way is cut down.)
  if (closed && clean.length > 1 && clean[0][0] === clean[clean.length - 1][0] && clean[0][1] === clean[clean.length - 1][1]) clean.pop();
  const ring = closed && clean.length >= 3;
  const open = ring ? [...clean, clean[0]] : clean;
  if (open.length < 2) return null;
  let way = open;
  if (way.length > PATH_POINTS_MOST) {
    const [aroundLng, aroundLat] = open[0];
    const flat = open.map(([lng, lat]) => localKm(lng, lat, aroundLng, aroundLat, measure));
    let tolerance = Math.max(0.05, wayKm(open, measure) / 2000);
    let keep = keptPoints(flat, tolerance);
    while (keep.filter(Boolean).length > PATH_POINTS_MOST) {
      tolerance *= 1.5;
      keep = keptPoints(flat, tolerance);
    }
    way = open.filter((_, at) => keep[at]);
  }
  const km = wayKm(way, measure);
  if (!(km > 0)) return null;
  return { way, closed: ring, km };
};

// How many formations fill a shape at the spacing formations of one line stand at: an open line has one at each
// end and none farther from the next than that; a ring, none farther from the next than that all the way round.
export const formationFit = (shape, era = 2) => {
  if (!shape || !(shape.km > 0)) return 0;
  const gap = formationGap(era);
  const between = Math.ceil(shape.km / gap - 1e-9);
  return Math.max(1, Math.min(ORDER_UNITS_MOST, shape.closed ? Math.max(3, between) : between + 1));
};

// "make it so the formations tool doesnt line them up perfectly, they are a little unorganized" (the owner,
// 2026-11-26). Given a seed, each place is a little off its even share of the shape, by chance from the seed: up or
// down the shape by up to this share of the room between two places (less than half of it, so that no two places
// change their order along the shape, and the ways to them still do not cross), and to one side of it or the other
// by up to this share of a formation's breadth (TAKE_KM), never more than the room between two places.
export const LOOSE_ALONG = 1 / 3;
export const LOOSE_ACROSS = 0.5;

// The places of `count` formations on a shape, as [lng, lat]: an open line's from one end to the other, evenly (one
// alone at its middle), a ring's evenly round it from where it was begun.
//   seed   where given, each place a little off its even share (LOOSE_ALONG, LOOSE_ACROSS): the same seed, the same
//          places, on every machine. An open line's places stay between its ends
//   era    the engine's, for a formation's breadth
export const formationPlaces = (shape, count, { measure, seed = "", era = 2 } = {}) => {
  const many = Math.max(0, Math.min(ORDER_UNITS_MOST, Math.floor(Number(count) || 0)));
  if (!shape || many === 0) return [];
  const { way, closed, km } = shape;
  // The room between two places (for one alone on an open line, between it and either end).
  const room = closed ? km / many : many === 1 ? km / 2 : km / (many - 1);
  const loose = String(seed ?? "") !== "";
  const breadth = TAKE_KM[Math.max(0, Math.min(TAKE_KM.length - 1, Math.round(Number(era) || 0)))];
  const aside = Math.min(LOOSE_ACROSS * breadth, room);
  const chance = (slot, what) => 2 * drawFrom(`${seed}|${slot}|${what}`) - 1;
  const places = [];
  for (let slot = 0; slot < many; slot += 1) {
    let along = closed ? (slot * km) / many : many === 1 ? km / 2 : (slot * km) / (many - 1);
    if (loose) {
      along += LOOSE_ALONG * room * chance(slot, "along");
      along = closed ? ((along % km) + km) % km : Math.max(0, Math.min(km, along));
    }
    const place = placeAlong(way, along, measure);
    if (!place) continue;
    let spot = [place.lng, place.lat];
    if (loose && aside > 0) {
      // (Across the shape as it runs there: its right hand where it runs east is south.)
      const leg = Math.max(0, Math.min(way.length - 2, place.leg));
      const [tx, ty] = localKm(way[leg + 1][0], way[leg + 1][1], way[leg][0], way[leg][1], measure);
      const length = Math.sqrt(tx * tx + ty * ty);
      const off = aside * chance(slot, "across");
      if (length > 0) spot = offsetBy(place.lng, place.lat, (ty / length) * off, (-tx / length) * off, measure);
    }
    // (Rounded as the order keeps them, so that what is shown is what is ordered.)
    const point = pointOf(spot);
    if (point) places.push(point);
  }
  return places;
};

// A shape laid flat round its first point: its corners as east and north km, and how far along it each is.
const flatten = (shape, measure) => {
  const [aroundLng, aroundLat] = shape.way[0];
  const flat = (point) => localKm(point[0], point[1], aroundLng, aroundLat, measure);
  const corners = shape.way.map(flat);
  const from = [0];
  for (let at = 1; at < corners.length; at += 1) {
    const dx = corners[at][0] - corners[at - 1][0];
    const dy = corners[at][1] - corners[at - 1][1];
    from.push(from[at - 1] + Math.sqrt(dx * dx + dy * dy));
  }
  return { flat, corners, from, total: from[from.length - 1] };
};

// Where a point lies along a flattened shape (the km to the place on it nearest the point), how far off it, and the
// way the shape runs there (a unit east and north).
const nearestOn = (laid, [px, py]) => {
  let best = { along: 0, off: Infinity, tx: 1, ty: 0 };
  for (let leg = 0; leg + 1 < laid.corners.length; leg += 1) {
    const [ax, ay] = laid.corners[leg];
    const [bx, by] = laid.corners[leg + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    let share = length > 0 ? ((px - ax) * dx + (py - ay) * dy) / length : 0;
    share = share < 0 ? 0 : share > 1 ? 1 : share;
    const ex = px - ax - dx * share;
    const ey = py - ay - dy * share;
    const off = Math.sqrt(ex * ex + ey * ey);
    if (off < best.off) {
      const legKm = Math.sqrt(length);
      best = { along: laid.from[leg] + legKm * share, off, tx: legKm > 0 ? dx / legKm : 1, ty: legKm > 0 ? dy / legKm : 0 };
    }
  }
  return best;
};

// Which of the player's formations may be sent into a formation drawn, with none picked out: its own, not
// garrisons, not at sea, and not under an order of the story's (the story's orders are its own: storyOrders.js).
export const formationCandidates = (forces, player) => {
  const key = nameKey(player);
  if (!key) return [];
  const story = new Set(list(forces?.orders).filter((order) => order?.by === "story" && LIVE.has(order.state)).map((order) => order.id));
  return list(forces?.formations).filter((formation) => nameKey(formation?.owner) === key
    && formation.kind !== "garrison"
    && formation.state !== "at-sea"
    && !(formation.order && story.has(formation.order))
    && Number.isFinite(formation.lng) && Number.isFinite(formation.lat));
};

// Whether two stretches cross each other (and do not only touch).
const crosses = ([ax, ay], [bx, by], [cx, cy], [dx, dy]) => {
  const side = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const one = side(ax, ay, bx, by, cx, cy);
  const two = side(ax, ay, bx, by, dx, dy);
  const three = side(cx, cy, dx, dy, ax, ay);
  const four = side(cx, cy, dx, dy, bx, by);
  return ((one > 0 && two < 0) || (one < 0 && two > 0)) && ((three > 0 && four < 0) || (three < 0 && four > 0));
};

// Each formation given a place so that no two of the ways they take cross: `from` and `to` as flat points, the
// same number of each. Returns, for each formation in turn, the place it is given (by its number in `to`).
//   along(point)   how far along the shape a point lies, for the first guess
//   closed         the places go round a ring: the first guess is turned round it to where it is shortest
//   first          where given (each formation's place, by its number in `to`, one each), the first guess instead
export const uncrossedPlaces = (from, to, { along, closed = false, first = null } = {}) => {
  const count = Math.min(from.length, to.length);
  if (count === 0) return [];
  // (A first guess given that is no assignment of one place each is not taken.)
  const given = Array.isArray(first) && first.length === count && new Set(first).size === count && first.every((place) => Number.isInteger(place) && place >= 0 && place < count);
  const placeOf = given ? [...first] : new Array(count).fill(0);
  if (!given) firstGuess(from, to, placeOf, { along, closed });
  // Then any two whose ways cross change places. Each change shortens the two ways together, so it comes to an end;
  // the passes are bounded besides, so that no drawing can hold the room up.
  for (let pass = 0, changed = true; changed && pass < count + 8; pass += 1) {
    changed = false;
    for (let one = 0; one < count; one += 1) {
      for (let other = one + 1; other < count; other += 1) {
        if (!crosses(from[one], to[placeOf[one]], from[other], to[placeOf[other]])) continue;
        const swap = placeOf[one];
        placeOf[one] = placeOf[other];
        placeOf[other] = swap;
        changed = true;
      }
    }
  }
  return placeOf;
};

// The first guess at who goes where, written into `placeOf`: in the order they stand along the shape (who stands
// first along it goes to its first place), and round a ring turned to where that is shortest in all.
const firstGuess = (from, to, placeOf, { along, closed }) => {
  const count = placeOf.length;
  const km = (troop, place) => {
    const dx = from[troop][0] - to[place][0];
    const dy = from[troop][1] - to[place][1];
    return Math.sqrt(dx * dx + dy * dy);
  };
  const order = [...Array(count).keys()].sort((one, other) => along(from[one]) - along(from[other]) || one - other);
  let turn = 0;
  if (closed && count > 1) {
    // (Round a ring there is no first place: the turn of it that is shortest in all.)
    let least = Infinity;
    for (let shift = 0; shift < count; shift += 1) {
      let total = 0;
      for (let at = 0; at < count; at += 1) total += km(order[at], (at + shift) % count);
      if (total < least - 1e-9) {
        least = total;
        turn = shift;
      }
    }
  }
  order.forEach((troop, at) => {
    placeOf[troop] = (at + turn) % count;
  });
};

// The bearing (degrees clockwise from north) of a flat direction.
const bearingOfFlat = (east, north) => ((arcTan2(east, north) * 180) / PI + 360) % 360;

// ---- several shapes at once, and who goes where in all of them -----------------------------

const eraAt = (era) => Math.max(0, Math.min(TAKE_KM.length - 1, Math.round(Number(era) || 0)));
const byId = (one, other) => (one.id < other.id ? -1 : one.id > other.id ? 1 : 0);

// A formation's pace on the march, in km a day, as the engine has it (march.js paceIn): its kind's figure (MARCH_KM)
// times its troop type's speed (`types`: the scenario's troop types, troopTypes.js). One that does not march is never
// in the pool (poolOf).
const paceOf = (formation, era, types) => (MARCH_KM[formation?.kind] ?? MARCH_KM.infantry)[eraAt(era)] * troopFigures(troopTypeOf(types, formation?.unitType)).speed;

// The days a formation's march to a place comes to, as the room reckons it before anything moves: the way there
// straight, at its pace on the march.
export const marchDays = (formation, place, { era = 2, measure, unitTypes = [] } = {}) => kmBetween(formation.lng, formation.lat, place[0], place[1], measure) / paceOf(formation, era, troopTypesOf(unitTypes));

// Who may be sent, by their ids: of the formations picked out, the player's own that march (a garrison picked out is
// given no order that sends it anywhere: state.js marches); with none picked out, those formationCandidates names.
const poolOf = (forces, player, picked) => {
  const key = nameKey(player);
  const chosen = new Set(list(picked));
  const pool = chosen.size > 0
    ? list(forces?.formations).filter((formation) => chosen.has(formation.id) && nameKey(formation.owner) === key && marches(formation) && Number.isFinite(formation.lng) && Number.isFinite(formation.lat))
    : formationCandidates(forces, player);
  return [...pool].sort(byId);
};

// `total` shared among several in proportion to their `weights`, none given more than its `most`: one each first, in
// their order, while there are enough, then the rest to those furthest short of their share, by the largest
// remainders (the first of two as short).
export const shareOut = (total, weights, most) => {
  const count = weights.length;
  const out = new Array(count).fill(0);
  let left = Math.max(0, Math.floor(Number(total) || 0));
  for (let at = 0; at < count && left > 0; at += 1) {
    if (most[at] > 0) {
      out[at] = 1;
      left -= 1;
    }
  }
  const weightOf = (at) => Math.max(Number(weights[at]) || 0, 1e-9);
  let whole = 0;
  for (let at = 0; at < count; at += 1) whole += weightOf(at);
  const target = (at) => (Math.max(0, Math.floor(Number(total) || 0)) * weightOf(at)) / whole;
  while (left > 0) {
    const open = [];
    for (let at = 0; at < count; at += 1) if (out[at] < most[at]) open.push(at);
    if (open.length === 0) break;
    // (How far short each is of its share; a little of its weight besides, so that once all have their shares the
    // rest still goes by weight.)
    const short = open.map((at) => Math.max(0, target(at) - out[at]) + (1e-6 * weightOf(at)) / whole);
    const sum = short.reduce((all, value) => all + value, 0);
    const shares = open.map((at, index) => ({ at, exact: (left * short[index]) / sum }));
    let given = 0;
    for (const share of shares) {
      const take = Math.min(Math.floor(share.exact), most[share.at] - out[share.at]);
      out[share.at] += take;
      given += take;
    }
    if (given === 0) {
      shares.sort((one, other) => (other.exact - Math.floor(other.exact)) - (one.exact - Math.floor(one.exact)) || one.at - other.at);
      for (const share of shares) {
        if (given >= left) break;
        out[share.at] += 1;
        given += 1;
      }
    }
    left -= given;
  }
  return out;
};

// How many stand in each of several shapes, of `pool` formations that may go.
//   fits     how many fill each (formationFit)
//   asked    how many the player asked for in each, or null: as many as fill it, or, with formations picked out,
//            its share of all of them by how many fill it
// Those asked for are given first (one is kept back for each of the others while there are enough), and the others
// share what is left. Returns { counts, most }: for each, how many stand in it, and how many it could be given, the
// others asked for as they are and the rest down to one each.
export const formationCounts = (fits, asked, pool, { picked = false } = {}) => {
  const count = fits.length;
  const wish = fits.map((_, at) => {
    const value = list(asked)[at];
    return value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Math.max(1, Math.min(ORDER_UNITS_MOST, Math.round(Number(value))));
  });
  const named = [];
  const rest = [];
  wish.forEach((value, at) => (value === null ? rest : named).push(at));
  const counts = new Array(count).fill(0);
  const namedWish = named.map((at) => wish[at]);
  const namedSum = namedWish.reduce((all, value) => all + value, 0);
  const forNamed = Math.min(namedSum, Math.max(0, pool - rest.length));
  const namedCounts = namedSum <= forNamed ? namedWish : shareOut(forNamed, namedWish, namedWish);
  named.forEach((at, index) => {
    counts[at] = namedCounts[index];
  });
  const left = Math.max(0, pool - namedCounts.reduce((all, value) => all + value, 0));
  const restFits = rest.map((at) => Math.max(1, Math.min(ORDER_UNITS_MOST, fits[at])));
  const restCounts = picked
    ? shareOut(left, restFits, rest.map(() => ORDER_UNITS_MOST))
    : shareOut(Math.min(left, restFits.reduce((all, value) => all + value, 0)), restFits, restFits);
  rest.forEach((at, index) => {
    counts[at] = restCounts[index];
  });
  const most = counts.map((given, at) => {
    let others = 0;
    for (let other = 0; other < count; other += 1) {
      if (other !== at) others += wish[other] === null ? Math.min(1, counts[other]) : counts[other];
    }
    return Math.max(given, Math.min(ORDER_UNITS_MOST, pool - others));
  });
  return { counts, most };
};

// Past this many steps (rows by rows by the columns looked at) the exact way is not taken, and jointAssignment
// settles for its quick one: a few hundred places among a few thousand formations.
export const JOINT_EXACT_MOST = 60_000_000;
// How many times over the quick way looks for two rows that would do better changed.
const IMPROVE_PASSES = 40;

// Which column each row is given, one column to a row and each column to one row at most, the cost in all the least:
// `cost(row, column)`, `rows` no more than `columns`. Returns for each row its column.
//
// Exactly, by the Hungarian method (shortest augmenting paths, with potentials), on the columns that can matter: a
// row's column in some cheapest assignment is always among its `rows` cheapest, since the other rows cannot have taken
// all of those and a free one of them would do as well. Where even that is more than JOINT_EXACT_MOST steps, the
// cheapest pairs first, then any row that would do better with a column nobody has moves to it and any two rows that
// would do better changed change, until none would (bounded). The same costs, the same answer on every machine: of
// two as cheap, the lower row and column.
export const jointAssignment = (rows, columns, cost, { exactMost = JOINT_EXACT_MOST } = {}) => {
  if (rows <= 0) return [];
  const width = columns;
  const matrix = new Float64Array(rows * width);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const value = Number(cost(row, column));
      matrix[row * width + column] = Number.isFinite(value) ? value : 1e12;
    }
  }
  const at = (row, column) => matrix[row * width + column];
  // Each row's cheapest columns, as many as there are rows (all of them where that is as many).
  const cheapest = [];
  const kept = new Uint8Array(width);
  const every = [...Array(width).keys()];
  for (let row = 0; row < rows; row += 1) {
    const ranked = rows >= width ? every : [...every].sort((one, other) => at(row, one) - at(row, other) || one - other).slice(0, rows);
    cheapest.push(ranked);
    for (const column of ranked) kept[column] = 1;
  }
  const looked = every.filter((column) => kept[column] === 1);
  if (rows > looked.length) return new Array(rows).fill(-1);
  if (rows * rows * looked.length <= exactMost) return hungarian(rows, looked, at);
  return quickAssignment(rows, width, cheapest, at);
};

// The Hungarian method on the columns `looked`, rows numbered from 1 within it (row 0 and column 0 stand for none).
const hungarian = (rows, looked, at) => {
  const m = looked.length;
  const u = new Float64Array(rows + 1);
  const v = new Float64Array(m + 1);
  const owner = new Int32Array(m + 1);
  const back = new Int32Array(m + 1);
  const least = new Float64Array(m + 1);
  const used = new Uint8Array(m + 1);
  for (let row = 1; row <= rows; row += 1) {
    owner[0] = row;
    let j0 = 0;
    least.fill(Infinity);
    used.fill(0);
    do {
      used[j0] = 1;
      const i0 = owner[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= m; j += 1) {
        if (used[j]) continue;
        const reduced = at(i0 - 1, looked[j - 1]) - u[i0] - v[j];
        if (reduced < least[j]) {
          least[j] = reduced;
          back[j] = j0;
        }
        if (least[j] < delta) {
          delta = least[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j += 1) {
        if (used[j]) {
          u[owner[j]] += delta;
          v[j] -= delta;
        } else least[j] -= delta;
      }
      j0 = j1;
    } while (owner[j0] !== 0);
    do {
      const j1 = back[j0];
      owner[j0] = owner[j1];
      j0 = j1;
    } while (j0 !== 0);
  }
  const given = new Array(rows).fill(-1);
  for (let j = 1; j <= m; j += 1) if (owner[j] > 0) given[owner[j] - 1] = looked[j - 1];
  return given;
};

// The quick way, for very many: the cheapest pairs first, then better moves and changes until there are none.
const quickAssignment = (rows, width, cheapest, at) => {
  const pairs = [];
  for (let row = 0; row < rows; row += 1) for (const column of cheapest[row]) pairs.push([row, column]);
  pairs.sort((one, other) => at(one[0], one[1]) - at(other[0], other[1]) || one[0] - other[0] || one[1] - other[1]);
  const given = new Array(rows).fill(-1);
  const holder = new Int32Array(width).fill(-1);
  let placed = 0;
  for (const [row, column] of pairs) {
    if (placed === rows) break;
    if (given[row] >= 0 || holder[column] >= 0) continue;
    given[row] = column;
    holder[column] = row;
    placed += 1;
  }
  const EPS = 1e-9;
  for (let pass = 0, changed = true; changed && pass < IMPROVE_PASSES; pass += 1) {
    changed = false;
    for (let row = 0; row < rows; row += 1) {
      // A column nobody has that would do better (the first such of its cheapest, which are in order of cost).
      for (const column of cheapest[row]) {
        if (column === given[row]) break;
        if (holder[column] >= 0) continue;
        if (at(row, column) < at(row, given[row]) - EPS) {
          holder[given[row]] = -1;
          given[row] = column;
          holder[column] = row;
          changed = true;
        }
        break;
      }
    }
    for (let one = 0; one < rows; one += 1) {
      for (let other = one + 1; other < rows; other += 1) {
        const a = given[one];
        const b = given[other];
        if (at(one, b) + at(other, a) < at(one, a) + at(other, b) - EPS) {
          given[one] = b;
          given[other] = a;
          holder[a] = other;
          holder[b] = one;
          changed = true;
        }
      }
    }
  }
  return given;
};

// The chance a shape's places are a little off their even shares by (formationPlaces' seed): from the shape as drawn,
// so that the places stay where they are while who goes to them is chosen and chosen again.
const shapeSeed = (shape) => `${shape.closed ? "ring" : "line"}|${shape.way.map((point) => point.join(" ")).join(";")}`;

// Several formations drawn, worked out together: which formations stand in each, where each, facing which way.
//   shapes    [{ shape, count }]: each formationWay's, and how many are wanted in it (null: formationCounts')
//   forces    the world's forces
//   player    the country commanding
//   picked    the formations picked out, by their ids: these are the ones sent where there are any
//   era, measure   the engine's
//   unitTypes the scenario's unit types: a formation of a troop type marches at its type's speed
// Each formation goes to one place at most, of one shape, and those that go are the ones whose marches come to the
// fewest days in all (marchDays, jointAssignment); then, within each shape, any two whose ways cross change places.
// Returns { plans: [{ fit, count, most, places: [{ unit, from: [lng, lat], at: [lng, lat], facing }] }], pool, days }:
// a plan for each shape in turn (`most` how many it could be given, `places` in the order of the formations' ids),
// how many formations could go in all, and the days their marches come to in all.
export const planFormations = ({ shapes = [], forces, player, picked = [], era = 2, measure, unitTypes = [] } = {}) => {
  const types = troopTypesOf(unitTypes);
  const days = (formation, place) => kmBetween(formation.lng, formation.lat, place[0], place[1], measure) / paceOf(formation, era, types);
  const entries = list(shapes).map((entry) => ({ shape: entry?.shape && entry.shape.km > 0 ? entry.shape : null, count: entry?.count ?? null }));
  const pool = poolOf(forces, player, picked);
  const fits = entries.map((entry) => formationFit(entry.shape, era));
  // (Only a shape that is one is given anybody.)
  const real = entries.map((entry, at) => (entry.shape ? at : -1)).filter((at) => at >= 0);
  const shared = formationCounts(real.map((at) => fits[at]), real.map((at) => entries[at].count), pool.length, { picked: list(picked).length > 0 });
  const counts = new Array(entries.length).fill(0);
  const most = new Array(entries.length).fill(Math.min(pool.length, ORDER_UNITS_MOST));
  real.forEach((at, index) => {
    counts[at] = shared.counts[index];
    most[at] = shared.most[index];
  });
  // Every place of every shape: one row each.
  const spotsOf = entries.map((entry, at) => (counts[at] > 0 ? formationPlaces(entry.shape, counts[at], { measure, era, seed: shapeSeed(entry.shape) }) : []));
  const slots = [];
  spotsOf.forEach((spots, shape) => spots.forEach((spot) => slots.push({ shape, spot })));
  const given = jointAssignment(slots.length, pool.length, (row, column) => days(pool[column], slots[row].spot));
  let total = 0;
  slots.forEach((slot, row) => {
    if (given[row] >= 0) total += days(pool[given[row]], slot.spot);
  });
  const plans = entries.map((entry, at) => {
    const fit = fits[at];
    const spots = spotsOf[at];
    const troops = [];
    const mine = [];
    slots.forEach((slot, row) => {
      if (slot.shape === at && given[row] >= 0) {
        troops.push(pool[given[row]]);
        mine.push(slot.spot);
      }
    });
    if (!entry.shape || troops.length === 0) return { fit, count: 0, most: most[at], places: [] };
    return { fit, count: troops.length, most: most[at], places: standIn(entry.shape, troops, mine, measure) };
  });
  return { plans, pool: pool.length, days: total };
};

// The formations chosen for a shape at its places (troop k at spot k, as chosen), with no two ways crossing, and the
// way each faces: away from a ring's middle; on an open line, away from where the troops come from.
const standIn = (shape, troops, spots, measure) => {
  const laid = flatten(shape, measure);
  const from = troops.map((formation) => laid.flat([formation.lng, formation.lat]));
  const flatSpots = spots.map((spot) => laid.flat(spot));
  const given = uncrossedPlaces(from, flatSpots, { along: (point) => nearestOn(laid, point).along, closed: shape.closed, first: troops.map((_, at) => at) });
  const middleOf = (points) => points.reduce((sum, [x, y]) => [sum[0] + x / points.length, sum[1] + y / points.length], [0, 0]);
  const centre = middleOf(shape.closed ? laid.corners.slice(0, -1) : from);
  let lean = 1;
  if (!shape.closed) {
    let sum = 0;
    for (const spot of flatSpots) {
      const { tx, ty } = nearestOn(laid, spot);
      sum += (ty * (spot[0] - centre[0]) - tx * (spot[1] - centre[1]));
    }
    lean = sum < 0 ? -1 : 1;
  }
  return troops.map((formation, troop) => {
    const spot = flatSpots[given[troop]];
    const { tx, ty } = nearestOn(laid, spot);
    // (The shape's right hand where it runs east is south: [ty, -tx]. A ring's out is the side away from its middle.)
    let east = ty * lean;
    let north = -tx * lean;
    if (shape.closed && east * (spot[0] - centre[0]) + north * (spot[1] - centre[1]) < 0) {
      east = -east;
      north = -north;
    }
    return { unit: formation.id, from: [formation.lng, formation.lat], at: spots[given[troop]], facing: Math.round(bearingOfFlat(east, north) * 10) / 10 };
  }).sort((one, other) => (one.unit < other.unit ? -1 : one.unit > other.unit ? 1 : 0));
};

// A formation drawn, worked out by itself (planFormations, with the one shape).
//   shape     formationWay's
//   count     how many are wanted; left out, as many as fill the shape (formationFit), or all those picked out, and
//             never more than there are
// Returns { fit, count, most, places }: `most` is how many could be sent.
export const planFormation = ({ shape, forces, player, picked = [], count = null, era = 2, measure, unitTypes = [] } = {}) => {
  const [plan] = planFormations({ shapes: [{ shape, count }], forces, player, picked, era, measure, unitTypes }).plans;
  return plan;
};

// The order a formation worked out gives (the room's act({ op: "order", ... }) takes it as it is): its formations
// hold along the shape drawn, each at its own place. null where nobody stands in it.
export const formationOrder = (shape, plan) => {
  if (!shape || !plan || plan.places.length === 0) return null;
  const slots = {};
  for (const place of plan.places) slots[place.unit] = place.at;
  return { kind: "hold", units: plan.places.map((place) => place.unit), path: shape.way, slots };
};

// How far a formation drawn would send its formations in all, and the farthest any one of them goes, in km.
export const formationReach = (plan, measure) => {
  let total = 0;
  let far = 0;
  for (const place of list(plan?.places)) {
    const km = kmBetween(place.from[0], place.from[1], place.at[0], place.at[1], measure);
    total += km;
    if (km > far) far = km;
  }
  return { total, far };
};
