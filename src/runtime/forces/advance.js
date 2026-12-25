/*! Open Historia — forces: an advance drawn on the map, an arrow for each formation © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "how am I supposed to tell troops just to advance? there should be an advance
// order that draws arrows for each troop individually" (the owner, 2026-11-26).
//
// With formations picked out, the player drags one arrow on the map with the
// war room's Advance tool: which way they are to push, and how far. This works
// out each formation's own arrow from it, before anything is ordered:
//
//   its arrow    the one drawn, the same way and as long, from where the
//                formation stands
//   the sea      an arrow that would run into the sea is bent where it reaches
//                the coast: turned as little as takes it on over land, to the
//                side that keeps it nearer where it was to end; where no turn
//                does, it goes as far as the land does on the turn that goes
//                farthest, or ends at the coast. A formation with no land ahead
//                of it at all stays where it is
//   the others   arrows drawn the same way from different places never cross;
//                a bent one is never turned across another's
//
// The order it makes is the engine's own: a `move` with each formation's own
// place (`slots`, the end of its arrow) and its own arrow (`arrows`, from where
// it stood, by the place it turns at, to its end), so that it is one order in
// the room's list and is called off like any other. Each goes along its own,
// by itself and at its own pace (tasks.js), in the mode it is in: one
// conquering takes the ground it goes over and fights what bars its way, one
// attacking fights the enemy it meets, and the rest only go (taking.js,
// combat.js). Moving is not taking.
//
// Pure, the same on every machine, and runs in bare node.

import { ARRIVED_KM } from "./constants.js";
import { arcTan2, cosine, homeLng, localKm, offsetBy, sine, unwrapLng, wayKm } from "./globe.js";
import { nameKey } from "./parties.js";
import { readGround } from "./report.js";
import { ORDER_UNITS_MOST, pointOf } from "./state.js";

const RAD = 3.141592653589793 / 180;
const list = (value) => (Array.isArray(value) ? value : []);
const byId = (one, other) => (one.id < other.id ? -1 : one.id > other.id ? 1 : 0);

// An arrow drawn shorter than this is none: a click, not a push.
export const ADVANCE_LEAST_KM = 5;
// The turns an arrow that meets the sea is tried at, in degrees, the least first.
export const ADVANCE_TURNS = Object.freeze([18, 36, 54, 72]);
// How far apart, at most, the places an arrow is looked at for the sea are, in km, and how many of them at most.
const LOOK_KM = 6;
const LOOKS_MOST = 24;
// A turn that goes on over land for less than this share of the way left is not taken: the arrow ends at the coast.
const REACH_LEAST = 0.25;

// The arrow drawn: which way and how far, as east and north km from where it was begun. null where it is too short
// to be one.
export const advanceDrawn = (drawn, measure) => {
  const points = list(drawn);
  const from = pointOf(points[0]);
  const to = pointOf(points[points.length - 1]);
  if (!from || !to) return null;
  const [east, north] = localKm(to[0], to[1], from[0], from[1], measure);
  const km = Math.sqrt(east * east + north * north);
  return km >= ADVANCE_LEAST_KM ? { from, east, north, km, bearing: ((arcTan2(east, north) / RAD) + 360) % 360 } : null;
};

// The place a share of the way along a stretch, as it is drawn on the map (straight across the sheet).
const between = (a, b, share) => [a[0] + (unwrapLng(b[0], a[0]) - a[0]) * share, a[1] + (b[1] - a[1]) * share];

// How much of a stretch is land from its start, as a share of it: looked at every LOOK_KM or so, and 1 where all of it
// is. (Where it begins is not looked at: a formation stands where it stands.)
const landShare = (a, b, km, land) => {
  const looks = Math.min(LOOKS_MOST, Math.max(1, Math.ceil(km / LOOK_KM)));
  for (let look = 1; look <= looks; look += 1) {
    const [lng, lat] = between(a, b, look / looks);
    if (!land(homeLng(lng), lat)) return (look - 1) / looks;
  }
  return 1;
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

// The stretches of the arrows laid down so far, filed by squares of the map (flat km) so that a stretch is only
// tried against those near it: hundreds of arrows are worked out while the player drags.
const filing = (cell) => {
  const cells = new Map();
  const each = ([ax, ay], [bx, by], visit) => {
    const x0 = Math.floor(Math.min(ax, bx) / cell);
    const x1 = Math.floor(Math.max(ax, bx) / cell);
    const y0 = Math.floor(Math.min(ay, by) / cell);
    const y1 = Math.floor(Math.max(ay, by) / cell);
    for (let x = x0; x <= x1; x += 1) for (let y = y0; y <= y1; y += 1) if (visit(`${x}|${y}`) === true) return true;
    return false;
  };
  return {
    add: (a, b) => each(a, b, (key) => {
      const found = cells.get(key);
      if (found) found.push([a, b]);
      else cells.set(key, [[a, b]]);
    }),
    crosses: (a, b) => each(a, b, (key) => (cells.get(key) ?? []).some(([c, d]) => crosses(a, b, c, d))),
  };
};

// An advance worked out: each formation's own arrow, from the one drawn.
//   drawn        the arrow drawn, [[lng, lat] where it was begun, ..., [lng, lat] where it ends]
//   formations   those that advance ({ id, lng, lat }), the player's own picked out
//   land(lng, lat)   whether a place is land (the map's: atlas.regionAt(lng, lat) >= 0)
//   measure      the engine's
// Returns { km, bearing, arrows: [{ unit, way: [[lng, lat]...] }], left: [ids] }, the arrows in the order of the
// formations' ids and `left` those that cannot go that way at all; or null where the arrow drawn is none.
//   outwardOf    (formation) => the bearing straight out from the front where it stands (toward the nearest ground
//                not its own side's: outwardBearing), or null; where it is within ADVANCE_OUTWARD_MOST of the way drawn,
//                its arrow goes that way, as long as the one drawn: a curved front advances outward from each stretch
//                of it, as the old engine's general advance did, and does not fan along itself
export const ADVANCE_OUTWARD_MOST = 75;
export const planAdvance = ({ drawn, formations = [], land = () => true, measure, outwardOf = null } = {}) => {
  const arrow = advanceDrawn(drawn, measure);
  if (!arrow) return null;
  const pool = list(formations).filter((formation) => formation && Number.isFinite(formation.lng) && Number.isFinite(formation.lat)).sort(byId).slice(0, ORDER_UNITS_MOST);
  const [aroundLng, aroundLat] = arrow.from;
  const flat = (place) => localKm(place[0], place[1], aroundLng, aroundLat, measure);
  const laid = filing(Math.max(2, arrow.km / 4));
  // Each formation's own way: the one drawn, or straight out from its own stretch of the front where that is near it.
  const wayOf = (formation) => {
    const bearing = typeof outwardOf === "function" ? outwardOf(formation) : null;
    if (!Number.isFinite(bearing)) return [arrow.east, arrow.north];
    const off = Math.abs((((bearing - arrow.bearing) % 360) + 540) % 360 - 180);
    if (off > ADVANCE_OUTWARD_MOST) return [arrow.east, arrow.north];
    return [arrow.km * sine(bearing * RAD), arrow.km * cosine(bearing * RAD)];
  };
  // First each formation's arrow straight on, as far as the land goes. Arrows drawn the same way from different
  // places never cross one another.
  const straightOn = (formation, [wayEast, wayNorth]) => {
    const from = [formation.lng, formation.lat];
    const end = offsetBy(from[0], from[1], wayEast, wayNorth, measure);
    const share = landShare(from, end, arrow.km, land);
    const coast = share >= 1 ? end : between(from, end, share);
    return { formation, from, end, coast, east: wayEast, north: wayNorth, left: arrow.km * (1 - share), way: share > 0 ? [from, coast] : [from] };
  };
  const entries = pool.map((formation) => {
    const own = straightOn(formation, wayOf(formation));
    // (One straight out from its stretch that would cross another's arrow, where a front bends in, goes the way drawn.)
    const entry = own.way.length === 2 && own.east !== arrow.east && laid.crosses(flat(own.from), flat(own.coast)) ? straightOn(formation, [arrow.east, arrow.north]) : own;
    if (entry.way.length === 2) laid.add(flat(entry.from), flat(entry.coast));
    return entry;
  });
  // Then each that met the sea, turned at the coast as little as takes it on over land, to the side that keeps it
  // nearer where it was to end (the right hand first where both are as near), and never across another's arrow.
  for (const entry of entries) {
    if (!(entry.left > 1e-6)) continue;
    const start = entry.coast;
    const lx = (entry.east * entry.left) / arrow.km;
    const ly = (entry.north * entry.left) / arrow.km;
    const [gx, gy] = flat(entry.end);
    const from = flat(start);
    let best = null;
    for (const turn of ADVANCE_TURNS) {
      const sides = [1, -1].map((hand) => {
        // (Turned clockwise by the angle, as a bearing turns.)
        const angle = hand * turn * RAD;
        const tip = offsetBy(start[0], start[1], lx * cosine(angle) + ly * sine(angle), -lx * sine(angle) + ly * cosine(angle), measure);
        const [tx, ty] = flat(tip);
        return { tip, hand, off: (tx - gx) * (tx - gx) + (ty - gy) * (ty - gy) };
      }).sort((one, other) => one.off - other.off || other.hand - one.hand);
      for (const side of sides) {
        const share = landShare(start, side.tip, entry.left, land);
        if (!(share > 0) || (best && share <= best.share)) continue;
        const reach = share >= 1 ? side.tip : between(start, side.tip, share);
        if (laid.crosses(from, flat(reach))) continue;
        best = { reach, share };
        if (share >= 1) break;
      }
      if (best && best.share >= 1) break;
    }
    if (best && best.share >= REACH_LEAST) {
      entry.way = [...entry.way.length === 2 ? entry.way : [entry.from], best.reach];
      laid.add(from, flat(best.reach));
    }
  }
  const arrows = [];
  const left = [];
  for (const entry of entries) {
    // (Rounded as the order keeps them, so that what is shown is what is ordered.)
    const way = [];
    for (const place of entry.way) {
      const point = pointOf([homeLng(place[0]), place[1]]);
      const last = way[way.length - 1];
      if (point && !(last && last[0] === point[0] && last[1] === point[1])) way.push(point);
    }
    if (way.length >= 2 && wayKm(way, measure) > ARRIVED_KM) arrows.push({ unit: entry.formation.id, way });
    else left.push(entry.formation.id);
  }
  return { km: arrow.km, bearing: arrow.bearing, arrows, left };
};

// The bearing straight out from the front where a formation stands: toward the ground about it, within OUTWARD_KM,
// that is not its own country's (the nearer the more), looked along OUTWARD_RAYS ways out a few kilometres at a time.
// null where all about it is its own. `reading` is the ground as the room reads it (report.js readGround).
const OUTWARD_KM = 150;
const OUTWARD_STEP_KM = 5;
const OUTWARD_RAYS = 16;
export const outwardBearing = (reading, owner, lng, lat) => {
  const { atlas, ground } = reading;
  const key = nameKey(owner);
  let east = 0;
  let north = 0;
  for (let ray = 0; ray < OUTWARD_RAYS; ray += 1) {
    const turn = (ray * 360 * RAD) / OUTWARD_RAYS;
    const [ex, ny] = [sine(turn), cosine(turn)];
    for (let km = OUTWARD_STEP_KM; km <= OUTWARD_KM; km += OUTWARD_STEP_KM) {
      const at = offsetBy(lng, lat, ex * km, ny * km, atlas.measure);
      const region = atlas.regionAt(at[0], at[1]);
      if (region < 0) break;
      const holder = nameKey(ground.holderAt(at[0], at[1], region));
      if (!holder || holder === key) continue;
      east += ex / km;
      north += ny / km;
      break;
    }
  }
  if (!(east * east + north * north > 1e-12)) return null;
  return ((arcTan2(east, north) / RAD) + 360) % 360;
};
// (The ground read once for each state of the forces, and each formation's way out once: a drag asks it at every move.)
const READINGS = new WeakMap();

// The player's own formations picked out, and the advance they would make along an arrow drawn, on the engine's map.
//   forces, player, picked (ids), atlas   the world's forces, the country commanding, those picked out, the map
//   landOf    (regionId) => who holds a region in the records (the forces view's): with it, each formation's arrow goes
//             straight out from its own stretch of the front where that is near the way drawn (planAdvance outwardOf)
export const advanceFor = ({ drawn, forces, player, picked = [], atlas = null, landOf = null } = {}) => {
  const key = nameKey(player);
  const chosen = new Set(list(picked));
  if (!key || chosen.size === 0) return null;
  const formations = list(forces?.formations).filter((formation) => chosen.has(formation.id) && nameKey(formation.owner) === key);
  const land = atlas && typeof atlas.regionAt === "function" ? (lng, lat) => atlas.regionAt(lng, lat) >= 0 : () => true;
  let outwardOf = null;
  if (atlas && typeof landOf === "function" && forces && typeof forces === "object") {
    let kept = READINGS.get(forces);
    if (!kept || kept.atlas !== atlas) {
      kept = { atlas, reading: readGround({ atlas, forces, controllerOf: landOf, sovereignOf: landOf }), ways: new Map() };
      READINGS.set(forces, kept);
    }
    outwardOf = (formation) => {
      const at = `${key}|${formation.id}|${formation.lng}|${formation.lat}`;
      if (!kept.ways.has(at)) kept.ways.set(at, outwardBearing(kept.reading, player, formation.lng, formation.lat));
      return kept.ways.get(at);
    };
  }
  return planAdvance({ drawn, formations, land, measure: atlas?.measure, outwardOf });
};

// The order an advance worked out gives (the room's act({ op: "order", ... }) takes it as it is): each formation goes
// along its own arrow to its own place at its end. null where nobody can go.
export const advanceOrder = (plan) => {
  if (!plan || list(plan.arrows).length === 0) return null;
  const slots = {};
  const arrows = {};
  for (const { unit, way } of plan.arrows) {
    slots[unit] = way[way.length - 1];
    arrows[unit] = way;
  }
  return { kind: "move", units: plan.arrows.map((entry) => entry.unit), slots, arrows };
};

// Which way an advance ordered pushes, and how far, read from its arrows: the longest of them (one the sea did not
// cut short), its first stretch the way drawn. { bearing, km }, or null where the order is no advance.
export const advanceReach = (order, measure) => {
  let best = null;
  for (const way of Object.values(order?.arrows ?? {})) {
    if (!Array.isArray(way) || way.length < 2) continue;
    const km = wayKm(way, measure);
    if (!best || km > best.km) best = { way, km };
  }
  if (!best) return null;
  const [[lngA, latA], [lngB, latB]] = best.way;
  const [east, north] = localKm(lngB, latB, lngA, latA, measure);
  return { bearing: ((arcTan2(east, north) / RAD) + 360) % 360, km: best.km };
};

// The point of the compass nearest a bearing: north, north-east, east, south-east, south, south-west, west, north-west.
export const COMPASS = Object.freeze(["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]);
export const compassOf = (bearing) => COMPASS[((Math.round((((Number(bearing) || 0) % 360) + 360) % 360 / 45) % 8) + 8) % 8];

// How far an advance pushes, as it is told: to the nearest 5 km, and to the nearest 10 beyond 100.
export const roughKm = (km) => {
  const value = Number(km) || 0;
  if (value < 10) return Math.max(1, Math.round(value));
  return value < 100 ? Math.round(value / 5) * 5 : Math.round(value / 10) * 10;
};
