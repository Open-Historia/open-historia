/*! Open Historia — ground that fell for being surrounded: its border closing in on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so if you surround an area and there are no enemy troops in it it
// just fills it in with a nice animation in conqour mode", and "just have it
// fill it in by making the borders move inward until the area is under full
// control" (the owner, 2026-11-15). The engine says what fell so in a turn, a
// pocket each (runtime/forces/taking.js fillSurrounded; world.forces.filled),
// and the turn has cut each pocket's shape exactly from the strokes round it
// (forcesFillShapes.js). The map has it in its new holder's colour already.
// Over it, for a moment, the colour it had is drawn as it was, and the border
// round it moves in: from wherever the side that took it holds the ground
// beyond (not from the coast, nor from a country outside the war), at an even
// pace, round its bends and into its corners, drawn as the map draws a border,
// until nothing of the old colour is left. Each is shown so once.
//
// How far each place of a pocket is from where the border comes in is worked
// out once, over a net of points laid across it (the drawing's own: ground is
// never kept so), going round inside the pocket and never across what lies
// outside it. At each moment the border is where that distance is the distance
// gone (marching squares), and the pocket's own edges stay exactly where they
// lie. Pure, and loads in plain Node: ForcesLayers.jsx runs the frames.

import { nameKey } from "../../runtime/forces/parties.js";

// How long it takes to close in, in milliseconds.
export const CLOSE_IN_MS = 2200;
// The net laid over a pocket: this many points at most, no closer together than this many kilometres.
export const NET_POINTS_MOST = 90000;
const NET_KM_LEAST = 0.15;
const KM_PER_DEGREE = 111.32;
// Points of the net this many of its steps from a pocket's edge know how far from it they are exactly.
const EDGE_STEPS = 2;
const FAR = 1e9;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// What is told of one pocket, to know it again: when, who took it from whom, and where.
export const fillingKey = (entry) => `${entry?.at ?? ""}|${entry?.from ?? ""}|${entry?.to ?? ""}|${list(entry?.regions).join(",")}`;

// The pockets not yet shown that have a shape to close in: [{ key, from, to, shape }].
//   shown   the keys shown already (a Set): they are left out
export const fillingPockets = (filled, { shown = new Set() } = {}) => {
  const out = [];
  for (const entry of list(filled)) {
    const key = fillingKey(entry);
    if (shown.has(key) || list(entry?.shape).length === 0) continue;
    out.push({ key, from: clean(entry.from), to: clean(entry.to), shape: entry.shape });
  }
  return out;
};

// How many points of the net each of some pockets may have, of `total` for all of them: shared out by how big they
// are, and no fewer than `least` each.
export const netsFor = (pockets, total, { least = 1500, most = NET_POINTS_MOST } = {}) => {
  const sizes = list(pockets).map((pocket) => {
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const polygon of list(pocket?.shape)) {
      for (const [lng, lat] of list(polygon?.[0])) {
        if (lng < west) west = lng;
        if (lng > east) east = lng;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
    }
    return west < east && south < north ? (east - west) * Math.cos((((south + north) / 2) * Math.PI) / 180) * (north - south) : 0;
  });
  const all = sizes.reduce((sum, size) => sum + size, 0) || 1;
  return sizes.map((size) => Math.max(least, Math.min(most, Math.floor((total * size) / all))));
};

// How far in it has closed at a moment of the animation (0 at its start, 1 at its end): slow, quick, slow.
export const closedAt = (elapsed, duration = CLOSE_IN_MS) => {
  const share = Math.max(0, Math.min(1, elapsed / Math.max(1, duration)));
  return share * share * (3 - 2 * share);
};

// A heap of points of the net by their distance, nearest on top.
const heapOf = () => {
  let nodes = new Int32Array(1024);
  let keys = new Float64Array(1024);
  let size = 0;
  return {
    get size() {
      return size;
    },
    push(node, key) {
      if (size === nodes.length) {
        const more = new Int32Array(size * 2);
        more.set(nodes);
        nodes = more;
        const moreKeys = new Float64Array(size * 2);
        moreKeys.set(keys);
        keys = moreKeys;
      }
      let at = size;
      size += 1;
      while (at > 0) {
        const up = (at - 1) >> 1;
        if (keys[up] <= key) break;
        nodes[at] = nodes[up];
        keys[at] = keys[up];
        at = up;
      }
      nodes[at] = node;
      keys[at] = key;
    },
    pop() {
      const top = nodes[0];
      size -= 1;
      const node = nodes[size];
      const key = keys[size];
      let at = 0;
      for (;;) {
        let child = 2 * at + 1;
        if (child >= size) break;
        if (child + 1 < size && keys[child + 1] < keys[child]) child += 1;
        if (keys[child] >= key) break;
        nodes[at] = nodes[child];
        keys[at] = keys[child];
        at = child;
      }
      nodes[at] = node;
      keys[at] = key;
      return top;
    },
  };
};

// The steps from a point of the net to those round it: [across, up, length]. A step past the next point goes only
// where the points it passes are inside the pocket too.
const STEPS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
  [1, 2, Math.sqrt(5)], [2, 1, Math.sqrt(5)], [-1, 2, Math.sqrt(5)], [-2, 1, Math.sqrt(5)],
  [1, -2, Math.sqrt(5)], [2, -1, Math.sqrt(5)], [-1, -2, Math.sqrt(5)], [-2, -1, Math.sqrt(5)],
];

// A pocket made ready to close in: the net laid over it, which of its points lie inside it, how far each is from the
// pocket's edge (exactly, near it) and how far, going round inside it, from where the border comes in. Null where
// it is too small to lay a net over.
//   pocket    { from, to, shape } (fillingPockets)
//   holderAt  (lng, lat) => who holds a place now ("" in the sea): the border comes in from the taker's ground
//   netMost   how many points the net may have
export const closingOf = (pocket, { holderAt = () => "", netMost = NET_POINTS_MOST } = {}) => {
  const shape = list(pocket?.shape);
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const polygon of shape) {
    for (const [lng, lat] of list(polygon?.[0])) {
      if (lng < west) west = lng;
      if (lng > east) east = lng;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
  }
  if (!(west < east) || !(south < north)) return null;
  // (In kilometres from the middle of its box.)
  const lng0 = (west + east) / 2;
  const lat0 = (south + north) / 2;
  const ky = KM_PER_DEGREE;
  const kx = KM_PER_DEGREE * Math.cos((lat0 * Math.PI) / 180);
  const width = (east - west) * kx;
  const height = (north - south) * ky;
  const cell = Math.max(NET_KM_LEAST, Math.sqrt((width * height) / Math.max(1000, netMost)), Math.max(width, height) / 900);
  const pad = EDGE_STEPS + 1;
  const nx = Math.ceil(width / cell) + 2 * pad + 1;
  const ny = Math.ceil(height / cell) + 2 * pad + 1;
  const x0 = -width / 2 - pad * cell;
  const y0 = -height / 2 - pad * cell;
  const count = nx * ny;

  // Its edges, every ring of it, in kilometres: [x1, y1, x2, y2, ...].
  const edges = [];
  for (const polygon of shape) {
    for (const ring of list(polygon)) {
      for (let at = 1; at < ring.length; at += 1) edges.push((ring[at - 1][0] - lng0) * kx, (ring[at - 1][1] - lat0) * ky, (ring[at][0] - lng0) * kx, (ring[at][1] - lat0) * ky);
    }
  }
  const edgeCount = edges.length / 4;

  // Which points of the net are inside it: along each row, between its edges taken in pairs.
  const rows = Array.from({ length: ny }, () => []);
  for (let edge = 0; edge < edgeCount; edge += 1) {
    const ya = edges[edge * 4 + 1];
    const yb = edges[edge * 4 + 3];
    if (ya === yb) continue;
    const from = Math.max(0, Math.ceil((Math.min(ya, yb) - y0) / cell));
    const to = Math.min(ny - 1, Math.floor((Math.max(ya, yb) - y0) / cell));
    for (let row = from; row <= to; row += 1) rows[row].push(edge);
  }
  const inside = new Uint8Array(count);
  let any = false;
  for (let row = 0; row < ny; row += 1) {
    const y = y0 + row * cell;
    const xs = [];
    for (const edge of rows[row]) {
      const xa = edges[edge * 4];
      const ya = edges[edge * 4 + 1];
      const xb = edges[edge * 4 + 2];
      const yb = edges[edge * 4 + 3];
      if ((ya > y) === (yb > y)) continue;
      xs.push(xa + ((y - ya) * (xb - xa)) / (yb - ya));
    }
    xs.sort((one, other) => one - other);
    for (let at = 0; at + 1 < xs.length; at += 2) {
      const first = Math.max(0, Math.ceil((xs[at] - x0) / cell));
      const last = Math.min(nx - 1, Math.floor((xs[at + 1] - x0) / cell));
      for (let col = first; col <= last; col += 1) {
        inside[row * nx + col] = 1;
        any = true;
      }
    }
  }
  if (!any) return null;

  // How far each point near the edge is from it, exactly; the rest are far in, or far out.
  const edgeKm = new Float64Array(count).fill(FAR);
  const reach = EDGE_STEPS * cell;
  for (let edge = 0; edge < edgeCount; edge += 1) {
    const xa = edges[edge * 4];
    const ya = edges[edge * 4 + 1];
    const xb = edges[edge * 4 + 2];
    const yb = edges[edge * 4 + 3];
    const ex = xb - xa;
    const ey = yb - ya;
    const length = ex * ex + ey * ey;
    const c0 = Math.max(0, Math.floor((Math.min(xa, xb) - reach - x0) / cell));
    const c1 = Math.min(nx - 1, Math.ceil((Math.max(xa, xb) + reach - x0) / cell));
    const r0 = Math.max(0, Math.floor((Math.min(ya, yb) - reach - y0) / cell));
    const r1 = Math.min(ny - 1, Math.ceil((Math.max(ya, yb) + reach - y0) / cell));
    for (let row = r0; row <= r1; row += 1) {
      const py = y0 + row * cell;
      for (let col = c0; col <= c1; col += 1) {
        const px = x0 + col * cell;
        let share = length > 0 ? ((px - xa) * ex + (py - ya) * ey) / length : 0;
        share = share < 0 ? 0 : share > 1 ? 1 : share;
        const dx = px - (xa + ex * share);
        const dy = py - (ya + ey * share);
        const km = Math.sqrt(dx * dx + dy * dy);
        const node = row * nx + col;
        if (km < edgeKm[node]) edgeKm[node] = km;
      }
    }
  }
  const edgeSide = new Float32Array(count);
  for (let node = 0; node < count; node += 1) edgeSide[node] = inside[node] ? Math.min(edgeKm[node], FAR) : -Math.min(edgeKm[node], FAR);

  // Where the border comes in: the points inside it next to ground beyond its edge that the side that took it holds
  // now. (Where none is, from beyond any edge on land; where none is either, from every edge.) What lies beyond is
  // asked a step and a half out, clear of the edge itself, where who holds it is not to be told.
  const taker = nameKey(pocket?.to);
  const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const across = new Int8Array(count * SIDES.length);
  const kindOf = (node, side) => {
    const at = node * SIDES.length + side;
    if (!across[at]) {
      const [dx, dy] = SIDES[side];
      const lng = lng0 + (x0 + ((node % nx) + 1.5 * dx) * cell) / kx;
      const lat = lat0 + (y0 + (Math.floor(node / nx) + 1.5 * dy) * cell) / ky;
      const holder = clean(holderAt(lng, lat));
      across[at] = !holder ? 3 : nameKey(holder) === taker ? 1 : 2;
    }
    return across[at];
  };
  const dist = new Float64Array(count).fill(Infinity);
  const heap = heapOf();
  const seed = (wanted, only = null) => {
    let found = false;
    for (let node = 0; node < count; node += 1) {
      if (!inside[node] || (only && !only(node))) continue;
      const col = node % nx;
      const row = Math.floor(node / nx);
      for (let side = 0; side < SIDES.length; side += 1) {
        const [dx, dy] = SIDES[side];
        const next = (row + dy) * nx + col + dx;
        if (inside[next] || !wanted(kindOf(node, side))) continue;
        const start = Math.min(edgeSide[node], cell);
        if (start < dist[node]) {
          dist[node] = start;
          heap.push(node, start);
        }
        found = true;
        break;
      }
    }
    return found;
  };
  const spread = () => {
    while (heap.size > 0) {
      const node = heap.pop();
      const here = dist[node];
      const col = node % nx;
      const row = Math.floor(node / nx);
      for (const [dx, dy, length] of STEPS) {
        const c = col + dx;
        const r = row + dy;
        if (c < 0 || r < 0 || c >= nx || r >= ny) continue;
        const next = r * nx + c;
        if (!inside[next]) continue;
        // (A step goes round what lies outside the pocket, never across it.)
        if (Math.abs(dx) + Math.abs(dy) === 2 && !inside[row * nx + c] && !inside[r * nx + col]) continue;
        if (Math.abs(dx) + Math.abs(dy) === 3) {
          // (The two points it passes between, half way.)
          const one = Math.abs(dx) === 2 ? row * nx + col + Math.sign(dx) : (row + Math.sign(dy)) * nx + col;
          const other = Math.abs(dx) === 2 ? r * nx + col + Math.sign(dx) : (row + Math.sign(dy)) * nx + c;
          if (!inside[one] || !inside[other]) continue;
        }
        const far = here + length * cell;
        if (far < dist[next]) {
          dist[next] = far;
          heap.push(next, far);
        }
      }
    }
  };
  if (!seed((kind) => kind === 1) && !seed((kind) => kind !== 3)) seed(() => true);
  spread();
  // (A part of it no border reaches into closes from its own edges.)
  if (seed(() => true, (node) => dist[node] === Infinity)) spread();
  let deepest = 0;
  for (let node = 0; node < count; node += 1) if (inside[node] && dist[node] < Infinity && dist[node] > deepest) deepest = dist[node];
  return { from: clean(pocket?.from), to: clean(pocket?.to), box: [west, south, east, north], lng0, lat0, kx, ky, x0, y0, cell, nx, ny, inside, edgeSide, dist, deepest, level: new Float32Array(count) };
};

// The segments of each case of marching squares, a pair of a square's sides each, from one to the next, with what is
// still the old colour on their left. Sides: 0 below, 1 right, 2 above, 3 left. Cases 5 and 10 are told by the
// square's middle: [joined through it, apart].
const CASES = [
  [], [[0, 3]], [[1, 0]], [[1, 3]], [[2, 1]], null, [[2, 0]], [[2, 3]],
  [[3, 2]], [[0, 2]], null, [[1, 2]], [[3, 1]], [[0, 1]], [[3, 0]], [],
];
const SADDLES = { 5: [[[0, 1], [2, 3]], [[0, 3], [2, 1]]], 10: [[[3, 0], [1, 2]], [[1, 0], [3, 2]]] };

// A pocket at a moment of its closing (`share` of the way, 0 to 1): what is still the old colour, as polygons
// ([outer ring, holes...] in [lng, lat]), and where its border is moving in, as lines.
export const closingAt = (closing, share) => {
  const { nx, ny, inside, edgeSide, dist, cell, x0, y0, kx, ky, lng0, lat0, level } = closing;
  const gone = Math.max(0, Math.min(1, share)) * (closing.deepest + cell);
  const count = nx * ny;
  for (let node = 0; node < count; node += 1) level[node] = inside[node] ? Math.min(edgeSide[node], dist[node] - gone) : edgeSide[node];
  // A side of a square by its first point: [the point, along (0) or up (1)], as a number.
  const sideId = (col, row, up) => 2 * (row * nx + col) + up;
  const sideOf = (col, row, which) => (which === 0 ? sideId(col, row, 0) : which === 1 ? sideId(col + 1, row, 1) : which === 2 ? sideId(col, row + 1, 0) : sideId(col, row, 1));
  const ends = (side) => {
    const node = side >> 1;
    return [node, side & 1 ? node + nx : node + 1];
  };
  const pointOf = (side) => {
    const [one, other] = ends(side);
    const a = level[one];
    const b = level[other];
    const t = a === b ? 0.5 : a / (a - b);
    const col = one % nx;
    const row = Math.floor(one / nx);
    const x = x0 + (col + (side & 1 ? 0 : t)) * cell;
    const y = y0 + (row + (side & 1 ? t : 0)) * cell;
    return [lng0 + x / kx, lat0 + y / ky];
  };
  const moving = (side) => {
    const [one, other] = ends(side);
    return inside[one] === 1 && inside[other] === 1;
  };
  const next = new Map();
  const frontNext = new Map();
  const frontInto = new Set();
  for (let row = 0; row < ny - 1; row += 1) {
    for (let col = 0; col < nx - 1; col += 1) {
      const at = row * nx + col;
      const v0 = level[at];
      const v1 = level[at + 1];
      const v2 = level[at + nx + 1];
      const v3 = level[at + nx];
      const kind = (v0 > 0 ? 1 : 0) | (v1 > 0 ? 2 : 0) | (v2 > 0 ? 4 : 0) | (v3 > 0 ? 8 : 0);
      if (kind === 0 || kind === 15) continue;
      const pairs = CASES[kind] ?? SADDLES[kind][(v0 + v1 + v2 + v3) / 4 > 0 ? 0 : 1];
      for (const [from, to] of pairs) {
        const start = sideOf(col, row, from);
        const end = sideOf(col, row, to);
        next.set(start, end);
        if (moving(start) && moving(end)) {
          frontNext.set(start, end);
          frontInto.add(end);
        }
      }
    }
  }
  // The rings of what is left, outer ones going round against the clock and holes with it.
  const outers = [];
  const holes = [];
  const seen = new Set();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const ring = [];
    let side = start;
    while (side !== undefined && !seen.has(side)) {
      seen.add(side);
      ring.push(pointOf(side));
      side = next.get(side);
    }
    if (side !== start || ring.length < 3) continue;
    ring.push(ring[0]);
    let twice = 0;
    for (let at = 1; at < ring.length; at += 1) twice += (ring[at - 1][0] - lng0) * (ring[at][1] - lat0) - (ring[at][0] - lng0) * (ring[at - 1][1] - lat0);
    (twice > 0 ? outers : holes).push({ ring, area: Math.abs(twice) });
  }
  const within = (ring, [px, py]) => {
    let odd = false;
    for (let at = 1; at < ring.length; at += 1) {
      const [xa, ya] = ring[at - 1];
      const [xb, yb] = ring[at];
      if ((ya > py) !== (yb > py) && px < xa + ((py - ya) * (xb - xa)) / (yb - ya)) odd = !odd;
    }
    return odd;
  };
  const fills = outers.sort((one, other) => one.area - other.area).map((outer) => [outer.ring]);
  for (const hole of holes) {
    const home = fills.findIndex((polygon) => within(polygon[0], hole.ring[0]));
    if (home >= 0) fills[home].push(hole.ring);
  }
  // Where the border is moving in: the stretches of those rings that run across the pocket, not along its edge.
  const fronts = [];
  const walked = new Set();
  const walk = (start) => {
    const line = [];
    let side = start;
    while (side !== undefined && !walked.has(side)) {
      walked.add(side);
      line.push(pointOf(side));
      side = frontNext.get(side);
    }
    if (side !== undefined && side === start) line.push(line[0]);
    else if (side !== undefined) line.push(pointOf(side));
    if (line.length >= 2) fronts.push(line);
  };
  for (const start of frontNext.keys()) if (!frontInto.has(start)) walk(start);
  for (const start of frontNext.keys()) if (!walked.has(start)) walk(start);
  return { fills, fronts };
};

// What is drawn of some pockets at a moment of their closing: the old colour that is left (kind "fill", its rgb) and
// the border moving in (kind "front").
//   colourOf   (name) => the colour its land is drawn in
//   seen       [west, south, east, north] of what is on the screen: a pocket wholly off it is not worked out
export const fillingFeatures = (closings, share, { colourOf = () => "rgb(120, 120, 120)", seen = null } = {}) => {
  const features = [];
  // (What is on the screen may lie past 180 east or west: a pocket is on it where any copy of it round the world is.)
  const across = (box) => [-360, 0, 360].some((turn) => !(box[2] + turn < seen[0] || box[0] + turn > seen[2]));
  for (const closing of list(closings)) {
    if (seen && (!across(closing.box) || closing.box[3] < seen[1] || closing.box[1] > seen[3])) continue;
    const { fills, fronts } = closingAt(closing, share);
    const rgb = colourOf(closing.from);
    for (const polygon of fills) features.push({ type: "Feature", properties: { kind: "fill", rgb }, geometry: { type: "Polygon", coordinates: polygon } });
    for (const line of fronts) features.push({ type: "Feature", properties: { kind: "front" }, geometry: { type: "LineString", coordinates: line } });
  }
  return { type: "FeatureCollection", features };
};
