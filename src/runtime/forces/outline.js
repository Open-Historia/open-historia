/*! Open Historia — forces: the outline of some ground, traced for the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Ground a ring closed round falls as a fill (ground.js): the engine knows
// which places it holds, and nothing of its shape. The map needs that shape
// (Game/Map/forcesFillShapes.js), and only the engine can say where the fill
// holds and where it does not. So the outline is traced here, by asking the
// engine: over a net of points, from the fill's own places, through all the
// ground it holds and no farther (a flood: nothing is kept on the net, which
// is the tracing's and let go), its edge is found between the points it holds
// and those it does not (marching squares), each point of the edge placed
// where that changes along the net's step, halved down, and a little past it,
// so that nothing is left between it and the strokes round it as the map draws
// them. The outline is then the fill's own: what it holds between its places
// (ground.js), and what the map draws. The two cannot disagree.
//
// Pure, the same on every machine, and runs in bare node.

// The net's points are kept apart by their place across and up, so many to a number.
const SPAN = 1 << 20;
const HALF = SPAN / 2;
// How many times a step of the net is halved to find where the edge crosses it.
const HALVINGS = 6;
// How far past the edge the outline is drawn, in kilometres, and never past this share of a step.
const PAST_KM = 0.25;
const PAST_SHARE_MOST = 0.9;

// The segments of each case of marching squares, a pair of a square's sides each, going round what is in with it
// on their left (sides: 0 below, 1 right, 2 above, 3 left; two corners held across a square are joined).
const CASES = [[], [[0, 3]], [[1, 0]], [[1, 3]], [[2, 1]], [[0, 1], [2, 3]], [[2, 0]], [[2, 3]], [[3, 2]], [[0, 2]], [[3, 0], [1, 2]], [[1, 2]], [[3, 1]], [[0, 1]], [[3, 0]], []];

// The outline of the ground a test says yes to that is joined to some places, as a MultiPolygon's coordinates in
// [lng, lat], or [] where there is none.
//   starts   [[lng, lat], ...]: places it holds, the net is spread out from (through what it holds, and no farther)
//   holds    (lng, lat) => whether it holds a place
//   km       the net's spacing; kx, ky: kilometres to a degree across and up where it lies
//   most     how many points the net may have: past them it is spread no farther
//   past     how far past the edge the outline is drawn, in kilometres (PAST_KM: a fill's, over the strokes round
//            it); 0 for ground kept as it lies, which may be traced again and again
//   beyond   (lng, lat) => whether a place lies beyond where the ground may be at all (outside its region), or null:
//            a point of the net there, next to one held, is held too and spread no farther from, and the edge
//            between the two is not drawn. So the outline runs on past the region's own border by a step, and what
//            it holds is cut by that border exactly, where it is asked (ground.js holderAt asks a region's own
//            records only). Drawn along the border instead, its corners were cut between the points of the net,
//            and a sliver of the region's holder was left between the outline and the ground across the border
//            ("why did it leave 2 single cell slivers", the owner, 2026-11-28)
export const traceOutline = ({ starts = [], holds, km, kx, ky, most = 20000, past = PAST_KM, beyond = null } = {}) => {
  if (starts.length === 0 || !(km > 0) || !(kx > 0) || !(ky > 0)) return [];
  const [ox, oy] = starts[0];
  const stepX = km / kx;
  const stepY = km / ky;
  const keyOf = (col, row) => (col + HALF) * SPAN + (row + HALF);
  const colOf = (key) => Math.floor(key / SPAN) - HALF;
  const rowOf = (key) => (key % SPAN) - HALF;
  const inside = typeof beyond === "function" ? (lng, lat) => holds(lng, lat) === true || beyond(lng, lat) === true : holds;
  // Spread out from its places through what it holds: each point of the net it reaches, held or not.
  const held = new Map();
  const queue = [];
  const reach = (col, row) => {
    const key = keyOf(col, row);
    if (held.has(key) || held.size >= most) return false;
    const lng = ox + col * stepX;
    const lat = oy + row * stepY;
    const yes = holds(lng, lat) === true;
    held.set(key, yes || (typeof beyond === "function" && beyond(lng, lat) === true));
    if (yes) queue.push(col, row);
    return yes;
  };
  // (A place whose nearest point of the net it does not hold starts from the points round that one.)
  for (const [lng, lat] of starts) {
    const col = Math.round((lng - ox) / stepX);
    const row = Math.round((lat - oy) / stepY);
    if (reach(col, row)) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) reach(col + dx, row + dy);
  }
  for (let at = 0; at < queue.length; at += 2) {
    const col = queue[at];
    const row = queue[at + 1];
    reach(col + 1, row);
    reach(col - 1, row);
    reach(col, row + 1);
    reach(col, row - 1);
  }
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [key, yes] of held) {
    if (!yes) continue;
    const col = colOf(key);
    const row = rowOf(key);
    if (col < west) west = col;
    if (col > east) east = col;
    if (row < south) south = row;
    if (row > north) north = row;
  }
  if (west > east) return [];
  const isIn = (col, row) => held.get(keyOf(col, row)) === true;

  // Where the edge crosses a side between two points of the net: halved down from the point held toward the one
  // not, and a little past it. A side by the point it starts at and which way it goes (0 across, 1 up).
  const sideKey = (col, row, up) => keyOf(col, row) * 2 + up;
  const sideOf = (col, row, which) => (which === 0 ? sideKey(col, row, 0) : which === 1 ? sideKey(col + 1, row, 1) : which === 2 ? sideKey(col, row + 1, 0) : sideKey(col, row, 1));
  const crossed = new Map();
  const crossingOf = (side) => {
    const kept = crossed.get(side);
    if (kept) return kept;
    const up = side % 2;
    const key = (side - up) / 2;
    const col = colOf(key);
    const row = rowOf(key);
    // (From the point held, toward the other: t of the way.)
    const fromHere = isIn(col, row);
    const [ax, ay] = [ox + col * stepX, oy + row * stepY];
    const [bx, by] = up ? [ax, ay + stepY] : [ax + stepX, ay];
    const [hx, hy, nx, ny] = fromHere ? [ax, ay, bx, by] : [bx, by, ax, ay];
    let low = 0;
    let high = 1;
    for (let turn = 0; turn < HALVINGS; turn += 1) {
      const middle = (low + high) / 2;
      if (inside(hx + (nx - hx) * middle, hy + (ny - hy) * middle)) low = middle;
      else high = middle;
    }
    const share = Math.min(PAST_SHARE_MOST, (low + high) / 2 + past / km);
    const point = [Math.round((hx + (nx - hx) * share) * 1e5) / 1e5, Math.round((hy + (ny - hy) * share) * 1e5) / 1e5];
    crossed.set(side, point);
    return point;
  };
  const next = new Map();
  const order = [];
  for (let row = south - 1; row <= north; row += 1) {
    for (let col = west - 1; col <= east; col += 1) {
      const kind = (isIn(col, row) ? 1 : 0) | (isIn(col + 1, row) ? 2 : 0) | (isIn(col + 1, row + 1) ? 4 : 0) | (isIn(col, row + 1) ? 8 : 0);
      for (const [from, to] of CASES[kind]) {
        const start = sideOf(col, row, from);
        next.set(start, sideOf(col, row, to));
        order.push(start);
      }
    }
  }
  // The rings, outer ones going round against the clock, holes with it.
  const outers = [];
  const holes = [];
  const done = new Set();
  for (const start of order) {
    if (done.has(start)) continue;
    const ring = [];
    let side = start;
    while (side !== undefined && !done.has(side)) {
      done.add(side);
      ring.push(crossingOf(side));
      side = next.get(side);
    }
    if (side !== start || ring.length < 3) continue;
    let twice = 0;
    for (let at = 0; at < ring.length; at += 1) {
      const [ax, ay] = ring[at];
      const [bx, by] = ring[(at + 1) % ring.length];
      twice += (ax - ox) * kx * (by - oy) * ky - (bx - ox) * kx * (ay - oy) * ky;
    }
    ring.push([ring[0][0], ring[0][1]]);
    (twice > 0 ? outers : holes).push({ ring, area: twice > 0 ? twice : -twice });
  }
  // Each hole in the smallest outer ring round it.
  const within = (ring, [px, py]) => {
    let odd = false;
    for (let at = 1; at < ring.length; at += 1) {
      const [xa, ya] = ring[at - 1];
      const [xb, yb] = ring[at];
      if ((ya > py) !== (yb > py) && px < xa + ((py - ya) * (xb - xa)) / (yb - ya)) odd = !odd;
    }
    return odd;
  };
  outers.sort((one, other) => one.area - other.area);
  const shape = outers.map((outer) => [outer.ring]);
  for (const hole of holes) {
    const home = outers.findIndex((outer) => within(outer.ring, hole.ring[0]));
    if (home >= 0) shape[home].push(hole.ring);
  }
  return shape;
};

// Whether a place lies inside an outline (a MultiPolygon's coordinates, holes and all), asked of the edges that
// cross its latitude only: (lng, lat) => boolean.
export const insideOutline = (shape) => {
  const edges = [];
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const polygon of Array.isArray(shape) ? shape : []) {
    for (const ring of Array.isArray(polygon) ? polygon : []) {
      for (let at = 1; at < ring.length; at += 1) {
        const [xa, ya] = ring[at - 1];
        const [xb, yb] = ring[at];
        if (xa < west) west = xa;
        if (xa > east) east = xa;
        if (ya < south) south = ya;
        if (ya > north) north = ya;
        if (ya !== yb) edges.push(xa, ya, xb, yb);
      }
    }
  }
  const count = edges.length / 4;
  if (count === 0) return () => false;
  const strips = Math.max(1, Math.min(512, Math.round(Math.sqrt(count) * 2)));
  const height = (north - south) / strips || 1;
  const filed = Array.from({ length: strips }, () => []);
  for (let edge = 0; edge < count; edge += 1) {
    const low = Math.min(edges[edge * 4 + 1], edges[edge * 4 + 3]);
    const high = Math.max(edges[edge * 4 + 1], edges[edge * 4 + 3]);
    const from = Math.max(0, Math.min(strips - 1, Math.floor((low - south) / height)));
    const to = Math.max(0, Math.min(strips - 1, Math.floor((high - south) / height)));
    for (let strip = from; strip <= to; strip += 1) filed[strip].push(edge);
  }
  return (lng, lat) => {
    if (lng < west || lng > east || lat < south || lat > north) return false;
    let odd = false;
    for (const edge of filed[Math.max(0, Math.min(strips - 1, Math.floor((lat - south) / height)))]) {
      const ya = edges[edge * 4 + 1];
      const yb = edges[edge * 4 + 3];
      if ((ya > lat) === (yb > lat)) continue;
      const xa = edges[edge * 4];
      if (lng < xa + ((lat - ya) * (edges[edge * 4 + 2] - xa)) / (yb - ya)) odd = !odd;
    }
    return odd;
  };
};
