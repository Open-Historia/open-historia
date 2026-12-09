/*! Open Historia — forces: the map's waters, read from the coasts themselves © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "the Black Sea and the Persian Gulf are sealed off from the ocean" (the review of the sea and air redesign,
// 2026-12-08). Which water joins which was told from lanes of sight between a few harbours of each region: where the
// harbours were too few to see round a cape (Musandam) or along a strait inside one region (the Dardanelles, all of it
// in Çanakkale), the water was cut in two; where a lane was let through "whatever lies between" (narrows, the first
// and last 8 km of every lane), it crossed land, and a lake leaked into the ocean. And a water was named from
// whichever harbour was asked first, so two fleets on one sea could be told they were on two.
//
// Here the waters are read from the water itself, once for a map, and nothing else decides them:
//
//   the shoreline   every free edge of the map's regions (atlas.js `shoreline`) is coast, but for a border drawn
//                   twice (two regions' edges lying on each other, a map drawn by hand), which is land. Each is
//                   turned so that the water is on its left, and joined to the one the water follows it along at its
//                   end: at a corner where more than two meet (two waters touching at a point), the next one round
//                   the water's side. The ends left where a border drawn twice meets the coast are closed across the
//                   mouth of the gap (SEAL_KM), so that the gap is no water.
//   the skeleton    a place a few tens of metres off every corner of the shoreline, on the water's side, and each
//                   joined to the next along the shore: every channel the map draws, the Bosporus and the
//                   Dardanelles among them, is followed however narrow it is drawn.
//   the rays        each shore that is an island in its water (the water lies west of its westmost corner) is joined
//                   to the first shore met due west of that corner, over open water. Every shore of one water is so
//                   joined to the rest (the shores of a water are its outer shore and its islands), and no two
//                   waters are.
//   open water      whether the straight course between two places is over water all the way: whether it crosses
//                   the shoreline anywhere along its length (exactly, not by looks at places along it), and is out
//                   of the ice.
//
// sealanes.js lays the harbours and the open sea's own places on this, joins each to the skeleton places it has open
// water to, and takes a water to be what that whole net joins (waterOf): undirected, worked out at once for the whole
// map, the same whoever asks and in whatever order. Every way by sea is found on the same net, so a way is found
// exactly between places the same water joins, and every leg of it is open water or follows the shore.
//
// Pure, the same on every machine (globe.js), and runs in bare node.

import { KM_PER_DEGREE, arcTan2, cosineOfDegrees, homeLng, kmBetween, offsetBy, pointBetween, unwrapLng } from "./globe.js";

// The ice: on a globe nobody sails nearer the poles than this, drawn or not (a world map seldom draws Antarctica).
export const ICE_SOUTH = -62;
export const ICE_NORTH = 80;
export const iced = (atlas, lat) => !atlas.measure.flat && (lat < ICE_SOUTH || lat > ICE_NORTH);

// How far off the shore the skeleton keeps: under half the narrowest channel a world map draws (the Bosporus is
// drawn some 500 m across at its narrowest), and so little that a leg along the shore crosses land only where the
// drawing itself leaves less water than twice this.
export const SHORE_OFF_KM = 0.05;
// The mouth of a gap between two regions whose borders are drawn twice is closed across, this wide at most
// (twice atlas.js TOUCH_KM: the borders lie within it of each other).
const SEAL_KM = 3;
// A border drawn twice has its neighbour's land within this beyond it (atlas.js TOUCH_KM).
const GAP_PROBE_KM = 1.5;
// A shape cut at the date line: its edges along the line, within this of it, are a seam and no coast.
const DATE_LINE_DEGREES = 0.2;
// The longest piece an edge of the shore is laid in: a fleet sailing the great circle between the places off its two
// ends strays from the straight edge by its length squared times the tangent of the latitude over eight times the
// earth's radius, under 45 m even at the edge of the ice.
const PIECE_KM = 20;
// A stretch laid where no shore is drawn is looked along this often for land.
const LOOK_KM = 10;
// A long course is looked along as the great circle a fleet sails, in straight pieces no longer than this (off the
// great circle by some 20 m at most).
const CHORD_KM = 25;
// The edge of the ice is laid in pieces this long (so that a fleet sailing along it keeps off the ice), and a flat
// map's frame in so many a side.
const ICE_PIECE_DEGREES = 1;
const FRAME_PIECES = 16;
const PI = 3.141592653589793;
const TURN = 2 * PI;

// ---- the designer's marks ---------------------------------------------------------------------

// What the designer's nearest mark says of a place: true (water), false (none), or null where no mark reaches it
// (the atlas's `seaMarks`, [{ lng, lat, km, water }]).
export const MARK_KM = 40;
export const markAt = (atlas, lng, lat) => {
  let said = null;
  let least = Infinity;
  for (const mark of Array.isArray(atlas.seaMarks) ? atlas.seaMarks : []) {
    const km = kmBetween(lng, lat, Number(mark?.lng), Number(mark?.lat), atlas.measure);
    if (!(km <= (Number(mark?.km) > 0 ? Number(mark.km) : MARK_KM)) || km >= least) continue;
    least = km;
    said = mark.water !== false;
  }
  return said;
};

// ---- small sums ---------------------------------------------------------------------------------

// An angle brought into (0, TURN].
const turnOf = (angle) => {
  let value = angle - Math.floor(angle / TURN) * TURN;
  if (value <= 1e-12) value += TURN;
  return value;
};
// Which side of the line from a to b a place lies (positive: left).
const sideOf = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
// Whether two stretches meet (touching counts).
const meet = (px, py, qx, qy, sx, sy, tx, ty) => {
  if ((px > qx ? px : qx) < (sx < tx ? sx : tx) || (px < qx ? px : qx) > (sx > tx ? sx : tx)) return false;
  if ((py > qy ? py : qy) < (sy < ty ? sy : ty) || (py < qy ? py : qy) > (sy > ty ? sy : ty)) return false;
  const one = sideOf(px, py, qx, qy, sx, sy);
  const two = sideOf(px, py, qx, qy, tx, ty);
  if ((one > 0 && two > 0) || (one < 0 && two < 0)) return false;
  const three = sideOf(sx, sy, tx, ty, px, py);
  const four = sideOf(sx, sy, tx, ty, qx, qy);
  return !((three > 0 && four > 0) || (three < 0 && four < 0));
};

// ---- the shoreline --------------------------------------------------------------------------------

// The shoreline of a map, kept with its atlas: {
//   count, x0, y0, x1, y1        each stretch, the water on its left (x0 within the map's turn of the world, x1 near it)
//   next, prev                   the stretch the water follows on to at its end, and from at its start (-1: none)
//   chain                        the stretches of one shore share a number
//   corners: { x, y, count }     the skeleton's places: the first `count` one at the end of each stretch, then one at
//                                the start of each stretch nothing comes before
//   legs: [[a, b, km]...]        the skeleton's joins, corner to corner (along the shore and along the rays)
//   startOf(stretch)             the corner at a stretch's start
//   cross(a, b)                  whether a straight piece crosses the shoreline (b within half a turn of a)
// }
export const shorelineOf = (atlas) => {
  if (atlas.shore) return atlas.shore;
  const { measure } = atlas;
  const flat = measure.flat;
  const line = atlas.shoreline ?? { ax: [], ay: [], bx: [], by: [], region: [], landLeft: [] };
  const x0 = [];
  const y0 = [];
  const x1 = [];
  const y1 = [];
  const add = (fromX, fromY, toX, toY) => {
    const home = flat ? fromX : homeLng(fromX);
    x0.push(home);
    y0.push(fromY);
    x1.push(home + (toX - fromX));
    y1.push(toY);
    return x0.length - 1;
  };
  // (A long edge is laid in pieces no longer than PIECE_KM, so that the great circle a fleet sails between two places
  // off it keeps off the land: the first and the last of them.)
  const addEdge = (fromX, fromY, toX, toY) => {
    const pieces = Math.max(1, Math.ceil(kmBetween(fromX, fromY, toX, toY, measure) / PIECE_KM));
    const first = add(fromX, fromY, pieces === 1 ? toX : fromX + (toX - fromX) / pieces, pieces === 1 ? toY : fromY + (toY - fromY) / pieces);
    for (let piece = 1; piece < pieces; piece += 1) add(fromX + ((toX - fromX) * piece) / pieces, fromY + ((toY - fromY) * piece) / pieces, piece + 1 === pieces ? toX : fromX + ((toX - fromX) * (piece + 1)) / pieces, piece + 1 === pieces ? toY : fromY + ((toY - fromY) * (piece + 1)) / pieces);
    return [first, x0.length - 1];
  };
  // (On a globe the water is cut at the ice: what lies beyond it is no water, and where a shore runs into the ice the
  // edge of the ice is the shore. Each place a shore leaves the water for the ice, or comes out of it.)
  const inside = (y) => flat || (y >= ICE_SOUTH && y <= ICE_NORTH);
  const crossings = [];
  // Whether a free edge of a region is coast: there is water beyond it. Not where another region's land lies right
  // beyond it (a border the two regions draw with different points, or over each other), nor, for an edge the atlas
  // found lying along another region's (a map drawn by hand), where that region's land lies within TOUCH_KM beyond
  // it, nor along the date line where a shape is cut in two there; unless the designer marks it water (a canal drawn
  // as a hairline). An edge of a small region lies near its neighbour's coast all round it, and is coast where water
  // lies beyond it.
  const coastAt = (at) => {
    const midX = (line.ax[at] + line.bx[at]) / 2;
    const midY = (line.ay[at] + line.by[at]) / 2;
    const east = (line.bx[at] - line.ax[at]) * (flat ? 1 : Math.max(0.05, cosineOfDegrees(midY)));
    const north = line.by[at] - line.ay[at];
    const long = Math.sqrt(east * east + north * north);
    if (!(long > 0)) return false;
    if (Array.isArray(atlas.seaMarks) && markAt(atlas, midX, midY) === true) return true;
    if (!flat && Math.abs(homeLng(line.ax[at])) >= 180 - DATE_LINE_DEGREES && Math.abs(homeLng(line.bx[at])) >= 180 - DATE_LINE_DEGREES && Math.abs(east) < Math.abs(north)) return false;
    const side = line.landLeft[at] ? -1 : 1;
    const beyond = (km) => {
      const probe = offsetBy(midX, midY, (side * -north * km) / long, (side * east * km) / long, measure);
      return atlas.regionAt(probe[0], probe[1]);
    };
    if (beyond(SHORE_OFF_KM) >= 0) return false;
    // (Within TOUCH_KM beyond it, the land of a region its own shares a border with: a sliver between two borders,
    // or a border drawn twice. The other shore of its own region, the Bosporus's, is a strait and water.)
    const far = beyond(GAP_PROBE_KM);
    if (far < 0 || far === line.region[at]) return true;
    const link = atlas.linkOf(line.region[at], far);
    return !(link && link.kind === "land");
  };
  for (let at = 0; at < line.ax.length; at += 1) {
    if (!coastAt(at)) continue;
    const back = line.landLeft[at];
    const fromX = back ? line.bx[at] : line.ax[at];
    const fromY = back ? line.by[at] : line.ay[at];
    const toX = back ? line.ax[at] : line.bx[at];
    const toY = back ? line.ay[at] : line.by[at];
    if (fromX === toX && fromY === toY) continue;
    const fromIn = inside(fromY);
    const toIn = inside(toY);
    if (fromIn && toIn) addEdge(fromX, fromY, toX, toY);
    else if (fromIn !== toIn) {
      const edge = (fromIn ? toY : fromY) > ICE_NORTH ? ICE_NORTH : ICE_SOUTH;
      const share = (edge - fromY) / (toY - fromY);
      const cutX = fromX + (toX - fromX) * share;
      if (fromIn && share > 1e-12) crossings.push({ out: true, edge, x: homeLng(cutX), at: addEdge(fromX, fromY, cutX, edge)[1] });
      else if (!fromIn && share < 1 - 1e-12) crossings.push({ out: false, edge, x: homeLng(cutX), at: addEdge(cutX, edge, toX, toY)[0] });
    }
  }
  // (A flat map's sheet ends: round it, a little out from all it draws, is a frame, as if of land.)
  if (flat && x0.length > 0) {
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (let at = 0; at < x0.length; at += 1) {
      west = Math.min(west, x0[at], x1[at]);
      east = Math.max(east, x0[at], x1[at]);
      south = Math.min(south, y0[at], y1[at]);
      north = Math.max(north, y0[at], y1[at]);
    }
    const margin = Math.max(east - west, north - south) / 8;
    const corners = [[west - margin, south - margin], [east + margin, south - margin], [east + margin, north + margin], [west - margin, north + margin]];
    for (let side = 0; side < 4; side += 1) {
      const [ax, ay] = corners[side];
      const [bx, by] = corners[(side + 1) % 4];
      for (let piece = 0; piece < FRAME_PIECES; piece += 1) add(ax + ((bx - ax) * piece) / FRAME_PIECES, ay + ((by - ay) * piece) / FRAME_PIECES, ax + ((bx - ax) * (piece + 1)) / FRAME_PIECES, ay + ((by - ay) * (piece + 1)) / FRAME_PIECES);
    }
  }
  let count = x0.length;
  const keyOf = (x, y) => `${Math.round((flat ? x : homeLng(x)) * 1e6)}|${Math.round(y * 1e6)}`;
  const vertices = new Map();
  const vertex = (key) => {
    let found = vertices.get(key);
    if (!found) {
      found = { ins: [], outs: [] };
      vertices.set(key, found);
    }
    return found;
  };
  for (let at = 0; at < count; at += 1) {
    vertex(keyOf(x1[at], y1[at])).ins.push(at);
    vertex(keyOf(x0[at], y0[at])).outs.push(at);
  }
  // The way from one place to another, as an angle (east 0, north a quarter turn), measured across at the first's
  // latitude.
  const across = (lat) => (flat ? 1 : Math.max(0.05, cosineOfDegrees(lat)));
  const angleTo = (fx, fy, tx, ty) => arcTan2(ty - fy, (flat ? tx - fx : unwrapLng(tx, fx) - fx) * across(fy));
  const next = [];
  const prev = [];
  for (let at = 0; at < count; at += 1) {
    next.push(-1);
    prev.push(-1);
  }
  // At each corner, each stretch coming in goes on along the one going out that is first round from it on the
  // water's side (clockwise from the way back along it): at a plain corner the only one.
  for (const { ins, outs } of vertices.values()) {
    if (ins.length === 0 || outs.length === 0) continue;
    if (ins.length === 1 && outs.length === 1) {
      next[ins[0]] = outs[0];
      prev[outs[0]] = ins[0];
      continue;
    }
    const used = new Set();
    for (const inward of [...ins].sort((a, b) => a - b)) {
      const vx = x1[inward];
      const vy = y1[inward];
      const back = angleTo(vx, vy, x0[inward], y0[inward]);
      let best = -1;
      let least = Infinity;
      for (const out of outs) {
        if (used.has(out)) continue;
        const turn = turnOf(back - angleTo(vx, vy, x1[out], y1[out]));
        if (turn < least || (turn === least && out < best)) {
          least = turn;
          best = out;
        }
      }
      if (best < 0) continue;
      used.add(best);
      next[inward] = best;
      prev[best] = inward;
    }
  }
  const link = (from, to) => {
    next[from] = to;
    prev[to] = from;
  };
  // The edge of the ice, along the water: from where a shore goes into the ice to where the next comes out of it, with
  // the water on its left (westward along the northern edge, eastward along the southern), in pieces of a degree.
  // An edge no shore crosses that lies on the water is all water: a ring round the world.
  if (!flat) {
    for (const edge of [ICE_NORTH, ICE_SOUTH]) {
      const along = crossings.filter((crossing) => crossing.edge === edge).sort((one, other) => one.x - other.x || one.at - other.at);
      const westward = edge === ICE_NORTH;
      const overWaterAlong = (fromX, toX, lat) => {
        const looks = Math.max(2, Math.ceil(Math.abs(toX - fromX) / ICE_PIECE_DEGREES) * 4);
        for (let look = 1; look < looks; look += 1) if (atlas.regionAt(homeLng(fromX + ((toX - fromX) * look) / looks), lat) >= 0) return false;
        return true;
      };
      const lay = (fromX, toX) => {
        const pieces = Math.max(1, Math.ceil(Math.abs(toX - fromX) / ICE_PIECE_DEGREES));
        const laid = [];
        for (let piece = 0; piece < pieces; piece += 1) {
          laid.push(add(fromX + ((toX - fromX) * piece) / pieces, edge, fromX + ((toX - fromX) * (piece + 1)) / pieces, edge));
          next.push(-1);
          prev.push(-1);
        }
        for (let piece = 0; piece + 1 < laid.length; piece += 1) link(laid[piece], laid[piece + 1]);
        return laid;
      };
      if (along.length === 0) {
        if (atlas.regionAt(0, edge) >= 0) continue;
        const ring = lay(westward ? 180 : -180, westward ? -180 : 180);
        link(ring[ring.length - 1], ring[0]);
        continue;
      }
      for (let at = 0; at < along.length; at += 1) {
        const crossing = along[at];
        if (!crossing.out || next[crossing.at] >= 0) continue;
        const then = along[(at + (westward ? -1 : 1) + along.length) % along.length];
        if (then.out || prev[then.at] >= 0) continue;
        let toX = then.x;
        if (westward && !(toX < crossing.x)) toX -= 360;
        if (!westward && !(toX > crossing.x)) toX += 360;
        // (Only along water: where the shore between was not read as coast, the edge is not laid across the land.)
        const inner = edge + (westward ? -1 : 1) * 1e-6;
        if (!overWaterAlong(crossing.x, toX, inner)) continue;
        const laid = lay(crossing.x, toX);
        link(crossing.at, laid[0]);
        link(laid[laid.length - 1], then.at);
      }
    }
  }
  count = x0.length;
  // The mouths of gaps closed across: each loose end to the nearest loose start within SEAL_KM, nearest pairs first.
  const starts = [];
  for (let at = 0; at < count; at += 1) if (prev[at] < 0) starts.push(at);
  if (starts.length > 0) {
    const cell = flat ? Math.max(1e-9, SEAL_KM / (measure.scale > 0 ? measure.scale : KM_PER_DEGREE)) : SEAL_KM / KM_PER_DEGREE;
    const filed = new Map();
    const cellKey = (col, row) => col * 4194304 + row;
    for (const at of starts) {
      const key = cellKey(Math.floor((flat ? x0[at] : homeLng(x0[at])) / cell), Math.floor(y0[at] / cell));
      (filed.get(key) ?? filed.set(key, []).get(key)).push(at);
    }
    const pairs = [];
    for (let at = 0; at < count; at += 1) {
      if (next[at] >= 0) continue;
      const ex = flat ? x1[at] : homeLng(x1[at]);
      const col = Math.floor(ex / cell);
      const row = Math.floor(y1[at] / cell);
      for (let dc = -1; dc <= 1; dc += 1) {
        for (let dr = -1; dr <= 1; dr += 1) {
          for (const start of filed.get(cellKey(col + dc, row + dr)) ?? []) {
            const km = kmBetween(x1[at], y1[at], x0[start], y0[start], measure);
            if (km <= SEAL_KM) pairs.push([km, at, start]);
          }
        }
      }
    }
    pairs.sort((one, other) => one[0] - other[0] || one[1] - other[1] || one[2] - other[2]);
    for (const [km, end, start] of pairs) {
      if (next[end] >= 0 || prev[start] >= 0) continue;
      if (km <= 1e-9) {
        link(end, start);
        continue;
      }
      // (A stretch across the mouth.)
      const seal = add(x1[end], y1[end], flat ? x0[start] : unwrapLng(x0[start], x1[end]), y0[start]);
      next.push(-1);
      prev.push(-1);
      link(end, seal);
      link(seal, start);
    }
  }
  count = x0.length;

  // Each shore: the stretches the water follows one after another (a ring, or a run with two loose ends).
  const chain = new Int32Array(count).fill(-1);
  const shores = [];
  const walk = (first) => {
    const id = shores.length;
    const members = [];
    for (let at = first; at >= 0 && chain[at] < 0; at = next[at]) {
      chain[at] = id;
      members.push(at);
    }
    shores.push(members);
  };
  for (let at = 0; at < count; at += 1) if (prev[at] < 0 && chain[at] < 0) walk(at);
  for (let at = 0; at < count; at += 1) if (chain[at] < 0) walk(at);

  // The skeleton's places: off the end of each stretch, between it and the next, on the water's side.
  const normalOf = (at) => {
    const c = across(y0[at]);
    const east = (x1[at] - x0[at]) * c;
    const north = y1[at] - y0[at];
    const long = Math.sqrt(east * east + north * north);
    return long > 0 ? [-north / long, east / long, east / long, north / long] : [0, 0, 0, 0];
  };
  const cx = [];
  const cy = [];
  const place = (x, y, east, north) => {
    const [lng, lat] = offsetBy(x, y, east, north, measure);
    cx.push(lng);
    cy.push(lat);
  };
  for (let at = 0; at < count; at += 1) {
    const [nx, ny, fx, fy] = normalOf(at);
    const after = next[at];
    if (after < 0) {
      place(x1[at], y1[at], nx * SHORE_OFF_KM, ny * SHORE_OFF_KM);
      continue;
    }
    const [mx, my] = normalOf(after);
    const sx = nx + mx;
    const sy = ny + my;
    const long = Math.sqrt(sx * sx + sy * sy);
    // (Off the corner along the line halving it, as far as keeps it SHORE_OFF_KM off both stretches, four times that
    // at most; off the tip, at a point the shore turns right back from.)
    if (long > 1e-9) {
      const far = Math.min(4 * SHORE_OFF_KM, (2 * SHORE_OFF_KM) / long);
      place(x1[at], y1[at], (sx / long) * far, (sy / long) * far);
    } else place(x1[at], y1[at], fx * SHORE_OFF_KM, fy * SHORE_OFF_KM);
  }
  const startCorner = new Map();
  for (let at = 0; at < count; at += 1) {
    if (prev[at] >= 0) continue;
    const [nx, ny] = normalOf(at);
    startCorner.set(at, cx.length);
    place(x0[at], y0[at], nx * SHORE_OFF_KM, ny * SHORE_OFF_KM);
  }
  const startOf = (at) => (prev[at] >= 0 ? prev[at] : startCorner.get(at));
  const legs = [];
  const join = (a, b) => {
    if (a === b) return;
    legs.push([a, b, kmBetween(cx[a], cy[a], cx[b], cy[b], measure)]);
  };
  for (let at = 0; at < count; at += 1) join(startOf(at), at);

  // The shoreline filed by squares (for crossing it) and by columns of longitude (for the rays).
  let west = -180;
  let south = -90;
  let size = 0.25;
  let width = 0.1;
  if (flat) {
    west = Infinity;
    south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    for (let at = 0; at < count; at += 1) {
      west = Math.min(west, x0[at], x1[at]);
      east = Math.max(east, x0[at], x1[at]);
      south = Math.min(south, y0[at], y1[at]);
      north = Math.max(north, y0[at], y1[at]);
    }
    if (!(east > west)) east = west + 1;
    if (!(north > south)) north = south + 1;
    size = Math.max(east - west, north - south) / 256;
    width = (east - west) / 1024;
  }
  const cols = flat ? Infinity : Math.round(360 / size);
  const columns = flat ? Infinity : Math.round(360 / width);
  const wrap = (col, of) => (flat ? col : ((col % of) + of) % of);
  const rowOf = (y) => Math.floor((y - south) / size);
  const squareKey = (col, row) => (col + 1048576) * 2097152 + (row + 1048576);
  const squares = new Map();
  const columnOf = (x) => Math.floor((x - west) / width);
  const byColumn = new Map();
  for (let at = 0; at < count; at += 1) {
    const lowX = Math.min(x0[at], x1[at]);
    const highX = Math.max(x0[at], x1[at]);
    const lowY = Math.min(y0[at], y1[at]);
    const highY = Math.max(y0[at], y1[at]);
    for (let col = Math.floor((lowX - west) / size), last = Math.floor((highX - west) / size); col <= last; col += 1) {
      for (let row = rowOf(lowY), lastRow = rowOf(highY); row <= lastRow; row += 1) {
        const key = squareKey(wrap(col, cols), row);
        (squares.get(key) ?? squares.set(key, []).get(key)).push(at);
      }
    }
    for (let column = columnOf(lowX), last = columnOf(highX); column <= last; column += 1) {
      const key = wrap(column, columns);
      (byColumn.get(key) ?? byColumn.set(key, []).get(key)).push(at);
    }
  }
  const stamps = new Int32Array(count);
  let stamp = 0;
  // Whether the straight piece from a to b crosses the shoreline (b's longitude within half a turn of a's).
  const cross = (ax, ay, bx, by) => {
    stamp += 1;
    if (stamp >= 2147483647) {
      stamps.fill(0);
      stamp = 1;
    }
    // (Looked at piece by piece, each no longer than a square, so that only the squares along it are looked in.)
    const pieces = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / size));
    for (let piece = 0; piece < pieces; piece += 1) {
      const px = ax + ((bx - ax) * piece) / pieces;
      const py = ay + ((by - ay) * piece) / pieces;
      const qx = ax + ((bx - ax) * (piece + 1)) / pieces;
      const qy = ay + ((by - ay) * (piece + 1)) / pieces;
      for (let col = Math.floor((Math.min(px, qx) - west) / size), lastCol = Math.floor((Math.max(px, qx) - west) / size); col <= lastCol; col += 1) {
        for (let row = rowOf(Math.min(py, qy)), lastRow = rowOf(Math.max(py, qy)); row <= lastRow; row += 1) {
          const filed = squares.get(squareKey(wrap(col, cols), row));
          if (!filed) continue;
          for (const at of filed) {
            if (stamps[at] === stamp) continue;
            stamps[at] = stamp;
            const shift = flat ? 0 : unwrapLng(x0[at], ax) - x0[at];
            if (meet(ax, ay, bx, by, x0[at] + shift, y0[at], x1[at] + shift, y1[at])) return true;
          }
        }
      }
    }
    return false;
  };
  // The first stretch met due north of a place, and how far north (in degrees), or null.
  const northOf = (x, y) => {
    let best = -1;
    let least = Infinity;
    for (const at of byColumn.get(wrap(columnOf(x), columns)) ?? []) {
      const shift = flat ? 0 : unwrapLng(x0[at], x) - x0[at];
      const xa = x0[at] + shift;
      const xb = x1[at] + shift;
      if ((xa > x) === (xb > x)) continue;
      const gone = y0[at] + ((x - xa) * (y1[at] - y0[at])) / (xb - xa) - y;
      if (!(gone > 1e-9) || gone > least || (gone === least && at > best)) continue;
      least = gone;
      best = at;
    }
    return best < 0 ? null : { at: best, gone: least };
  };

  // Whether the way between two places is water at both ends and every LOOK_KM between (a stretch laid where no shore
  // is drawn: a ray, the edge of the ice).
  const overWater = (a, b) => {
    const looks = Math.max(1, Math.ceil(kmBetween(a[0], a[1], b[0], b[1], measure) / LOOK_KM));
    for (let look = 0; look <= looks; look += 1) {
      const share = look / looks;
      const lng = a[0] + ((flat ? b[0] : unwrapLng(b[0], a[0])) - a[0]) * share;
      if (atlas.regionAt(flat ? lng : homeLng(lng), a[1] + (b[1] - a[1]) * share) >= 0) return false;
    }
    return true;
  };

  // THE RAYS. Each shore that is an island in its water (the water's side of its northmost corner takes in due north)
  // is joined, from that corner, to the first shore met due north of it over the water: a place a hair south of where
  // the ray meets it, joined to the corner and to the corners at both ends of the stretch it meets. (Due north: every
  // shore it meets lies farther north than the one it left, so the joins lead on from island to island until they
  // come to the water's outer shore, or the edge of the ice; nor do they go round the world and back.)
  let rays = 0;
  for (const members of shores) {
    if (members.length === 0) continue;
    let northmost = members[0];
    for (const at of members) if (y1[at] > y1[northmost] || (y1[at] === y1[northmost] && at < northmost)) northmost = at;
    const vx = flat ? x1[northmost] : homeLng(x1[northmost]);
    const vy = y1[northmost];
    const after = next[northmost];
    let island;
    if (after >= 0) {
      const back = angleTo(vx, vy, x0[northmost], y0[northmost]);
      island = turnOf(back - PI / 2) < turnOf(back - angleTo(vx, vy, x1[after], y1[after]));
    } else {
      const off = offsetBy(vx, vy, 0, SHORE_OFF_KM, measure);
      island = atlas.regionAt(off[0], off[1]) < 0 && inside(off[1]);
    }
    if (!island) continue;
    const met = northOf(vx, vy);
    if (!met || chain[met.at] === chain[northmost]) continue;
    const hit = offsetBy(vx, vy + met.gone, 0, -SHORE_OFF_KM, measure);
    // (Over water at both ends and between: a shore drawn in a way that leaves no water beside it, where two regions'
    // borders lie apart inland, is joined to nothing.)
    if (!overWater([cx[northmost], cy[northmost]], hit)) continue;
    const ray = cx.length;
    cx.push(hit[0]);
    cy.push(hit[1]);
    join(northmost, ray);
    join(ray, startOf(met.at));
    join(ray, met.at);
    rays += 1;
  }

  atlas.shore = { count, x0, y0, x1, y1, next, prev, chain, shores: shores.length, rays, corners: { x: cx, y: cy, count: cx.length }, legs, startOf, cross, northOf };
  return atlas.shore;
};

// Whether the course between two places is over water all the way: both places off the land, out of the ice, and the
// course (the great circle a fleet sails, on a globe; the straight line on a flat map) crossing no shore.
export const clearWater = (atlas, a, b) => {
  if (iced(atlas, a[1]) || iced(atlas, b[1])) return false;
  if (atlas.regionAt(a[0], a[1]) >= 0 || atlas.regionAt(b[0], b[1]) >= 0) return false;
  const shore = shorelineOf(atlas);
  const { measure } = atlas;
  const km = kmBetween(a[0], a[1], b[0], b[1], measure);
  const chords = measure.flat ? 1 : Math.max(1, Math.ceil(km / CHORD_KM));
  let px = a[0];
  let py = a[1];
  for (let chord = 1; chord <= chords; chord += 1) {
    const q = chord === chords ? b : pointBetween(a[0], a[1], b[0], b[1], chord / chords, measure);
    const qx = measure.flat ? q[0] : unwrapLng(q[0], px);
    if (iced(atlas, q[1])) return false;
    if (shore.cross(px, py, qx, q[1])) return false;
    px = measure.flat ? qx : homeLng(qx);
    py = q[1];
  }
  return true;
};

// ---- places filed for finding those near ----------------------------------------------------------

// A filing of places ([lng, lat] by index) by squares of `degrees`: `nearest(lng, lat, count, km)` gives the `count`
// places nearest a place within km of it, nearest first (ties by index): [[index, km]...]. Looked for ring by ring of
// squares out from the place, until no square farther out can hold a nearer one: first among small squares, and
// where those find too few near, among squares FILING_COARSE times as large.
const FILING_COARSE = 10;
const FILING_RINGS = 8;
export const filingOf = (atlas, xs, ys, degrees) => {
  const { measure } = atlas;
  const flat = measure.flat;
  const perDegree = flat ? (measure.scale > 0 ? measure.scale : KM_PER_DEGREE) : KM_PER_DEGREE * (measure.factor > 0 ? measure.factor : 1);
  const levelOf = (size) => {
    const cols = flat ? Infinity : Math.max(1, Math.round(360 / size));
    const key = (col, row) => (col + 1048576) * 2097152 + (row + 1048576);
    const colOf = (x) => Math.floor(((flat ? x : homeLng(x)) + (flat ? 0 : 180)) / size);
    const rowOf = (y) => Math.floor((y + (flat ? 0 : 90)) / size);
    const wrap = (col) => (flat ? col : ((col % cols) + cols) % cols);
    const filed = new Map();
    for (let at = 0; at < xs.length; at += 1) {
      const k = key(wrap(colOf(xs[at])), rowOf(ys[at]));
      (filed.get(k) ?? filed.set(k, []).get(k)).push(at);
    }
    const rowsMost = flat ? Infinity : Math.ceil(180 / size) + 1;
    // The places within km found ring by ring out to `rings` rings (or the ring that settles the `count` nearest).
    // Returns [found, settled].
    const search = (lng, lat, count, km, rings) => {
      const col = colOf(lng);
      const row = rowOf(lat);
      const found = [];
      const seen = new Set();
      const look = (c, r) => {
        const k = key(wrap(c), r);
        if (seen.has(k)) return;
        seen.add(k);
        const list = filed.get(k);
        if (!list) return;
        for (const at of list) {
          const far = kmBetween(lng, lat, xs[at], ys[at], measure);
          if (far <= km) found.push([at, far]);
        }
      };
      let wide = -1;
      for (let ring = 0; ring <= rings; ring += 1) {
        // (Across, as many squares as make up a ring's height where the squares are narrowest, nearer the pole; all
        // round the world at most.)
        const edge = Math.min(89.9, Math.abs(lat) + (ring + 1) * size);
        const next = flat ? ring : Math.min(Math.ceil(cols / 2), Math.ceil(ring / Math.max(0.02, cosineOfDegrees(edge))));
        for (let r = row - ring; r <= row + ring; r += 1) {
          if (!flat && (r < -1 || r > rowsMost)) continue;
          if (r === row - ring || r === row + ring || wide < 0) for (let c = col - next; c <= col + next; c += 1) look(c, r);
          else {
            for (let c = col - next; c < col - wide; c += 1) look(c, r);
            for (let c = col + wide + 1; c <= col + next; c += 1) look(c, r);
          }
        }
        wide = next;
        // (No square farther out lies nearer than this ring's height.)
        const beyond = ring * size * perDegree;
        if (beyond > km || (!flat && ring * size > 180)) return [found, true];
        if (found.length >= count) {
          found.sort((one, other) => one[1] - other[1] || one[0] - other[0]);
          if (found[count - 1][1] <= beyond) return [found, true];
        }
      }
      return [found, false];
    };
    return search;
  };
  const fine = levelOf(degrees);
  const coarse = levelOf(degrees * FILING_COARSE);
  const nearest = (lng, lat, count, km = Infinity) => {
    let [found, settled] = fine(lng, lat, count, km, FILING_RINGS);
    if (!settled) [found] = coarse(lng, lat, count, km, Infinity);
    found.sort((one, other) => one[1] - other[1] || one[0] - other[0]);
    return found.slice(0, count);
  };
  return { nearest };
};
