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
//   which         the formations picked out, where any are; else the player's
//                 own nearest the shape, leaving out garrisons, those at sea and
//                 those under an order of the story's (as the story's own send
//                 leaves them out: storyOrders.js)
//   their places  spread along the shape, each a little off its even share of it
//                 (a line of men is never ruled straight), and each formation
//                 given the place that keeps the ways they take from crossing: first in the order
//                 they already stand along the shape, then any two whose ways
//                 cross swap places (that always shortens the two ways together,
//                 so it comes to an end), until none cross
//   facing        each place's outward side: away from the middle of a ring, and
//                 on an open line away from the side the troops come from
//
// The order it makes is the engine's own: one `hold` order along the line drawn
// (`path`), with each formation's place in it (`slots`), so that it is one order
// in the room's list and is called off like any other. Nothing moves until time
// passes, and each formation then goes its own way to its own place (tasks.js).
//
// Pure, the same on every machine, and runs in bare node.

import { LINE_GAP, TAKE_KM } from "./constants.js";
import { arcTan2, drawFrom, kmBetween, localKm, offsetBy, placeAlong, wayKm } from "./globe.js";
import { nameKey } from "./parties.js";
import { ORDER_UNITS_MOST, PATH_POINTS_MOST, pointOf } from "./state.js";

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
export const uncrossedPlaces = (from, to, { along, closed = false } = {}) => {
  const count = Math.min(from.length, to.length);
  if (count === 0) return [];
  const km = (troop, place) => {
    const dx = from[troop][0] - to[place][0];
    const dy = from[troop][1] - to[place][1];
    return Math.sqrt(dx * dx + dy * dy);
  };
  // First, in the order they stand along the shape (who stands first along it goes to its first place).
  const order = [...Array(count).keys()].sort((one, other) => along(from[one]) - along(from[other]) || one - other);
  const placeOf = new Array(count).fill(0);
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

// The bearing (degrees clockwise from north) of a flat direction.
const bearingOfFlat = (east, north) => ((arcTan2(east, north) * 180) / PI + 360) % 360;

// A formation drawn, worked out: which formations stand in it, where each, facing which way.
//   shape     formationWay's
//   forces    the world's forces
//   player    the country commanding
//   picked    the formations picked out, by their ids: these are the ones sent where there are any
//   count     how many are wanted; left out, as many as fill the shape (formationFit), and never more than there are
//   era, measure   the engine's
// Returns { fit, count, most, places: [{ unit, from: [lng, lat], at: [lng, lat], facing }] }: `most` is how many
// could be sent, `places` in the order of the formations' ids.
export const planFormation = ({ shape, forces, player, picked = [], count = null, era = 2, measure } = {}) => {
  const fit = formationFit(shape, era);
  const key = nameKey(player);
  const chosen = new Set(list(picked));
  const pool = chosen.size > 0
    ? list(forces?.formations).filter((formation) => chosen.has(formation.id) && nameKey(formation.owner) === key && Number.isFinite(formation.lng) && Number.isFinite(formation.lat))
    : formationCandidates(forces, player);
  const most = Math.min(pool.length, ORDER_UNITS_MOST);
  if (!shape || most === 0) return { fit, count: 0, most, places: [] };
  const wanted = Number.isFinite(Number(count)) && count !== null ? Math.round(Number(count)) : chosen.size > 0 ? most : fit;
  const many = Math.max(1, Math.min(most, wanted));
  const laid = flatten(shape, measure);
  // Those nearest the shape (by id where two are as near).
  const near = pool
    .map((formation) => ({ formation, flat: laid.flat([formation.lng, formation.lat]) }))
    .map((entry) => ({ ...entry, on: nearestOn(laid, entry.flat) }))
    .sort((one, other) => one.on.off - other.on.off || (one.formation.id < other.formation.id ? -1 : one.formation.id > other.formation.id ? 1 : 0))
    .slice(0, many);
  // (A little off their even shares, by chance from those who stand in it: the same formations, the same places.)
  const spots = formationPlaces(shape, many, { measure, era, seed: near.map((entry) => entry.formation.id).sort().join(",") });
  const flatSpots = spots.map((spot) => laid.flat(spot));
  const given = uncrossedPlaces(near.map((entry) => entry.flat), flatSpots, { along: (point) => nearestOn(laid, point).along, closed: shape.closed });
  // Which way is out: from a ring's middle; on an open line, away from where the troops come from.
  const middleOf = (points) => points.reduce((sum, [x, y]) => [sum[0] + x / points.length, sum[1] + y / points.length], [0, 0]);
  const centre = middleOf(shape.closed ? laid.corners.slice(0, -1) : near.map((entry) => entry.flat));
  let lean = 1;
  if (!shape.closed) {
    let sum = 0;
    for (const spot of flatSpots) {
      const { tx, ty } = nearestOn(laid, spot);
      sum += (ty * (spot[0] - centre[0]) - tx * (spot[1] - centre[1]));
    }
    lean = sum < 0 ? -1 : 1;
  }
  const places = near.map((entry, troop) => {
    const spot = flatSpots[given[troop]];
    const { tx, ty } = nearestOn(laid, spot);
    // (The shape's right hand where it runs east is south: [ty, -tx]. A ring's out is the side away from its middle.)
    let east = ty * lean;
    let north = -tx * lean;
    if (shape.closed && east * (spot[0] - centre[0]) + north * (spot[1] - centre[1]) < 0) {
      east = -east;
      north = -north;
    }
    return { unit: entry.formation.id, from: [entry.formation.lng, entry.formation.lat], at: spots[given[troop]], facing: Math.round(bearingOfFlat(east, north) * 10) / 10 };
  }).sort((one, other) => (one.unit < other.unit ? -1 : one.unit > other.unit ? 1 : 0));
  return { fit, count: many, most, places };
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
