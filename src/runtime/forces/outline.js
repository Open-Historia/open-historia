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
// Of a net kept in an array over a box (traceOutline `box`): so many steps round the box, and no more points in all.
const BOX_STEPS = 3;
const BOX_CELLS_MOST = 8000000;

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
//   halvings how many times a step of the net is halved to find where the edge crosses it (HALVINGS; a day's
//            taking, which the run goes on asking, to a few metres: ground.js)
//   box      [west, south, east, north]: where `holds` may say yes at all, where it is known (a day's taking holds
//            nothing beyond the box its strokes lie in: ground.js). The net is then kept in an array over it, a step
//            or two round it, and nothing beyond is asked: the same outline, found many times quicker
//   report   an object, or null: `full` is set on it where the net ran out of points (`most`) before the ground did,
//            and the outline holds only what was reached (ground.js then traces it again over a coarser net)
export const traceOutline = ({ starts = [], holds, km, kx, ky, most = 20000, past = PAST_KM, beyond = null, halvings = HALVINGS, box = null, report = null } = {}) => {
  if (starts.length === 0 || !(km > 0) || !(kx > 0) || !(ky > 0)) return [];
  const [ox, oy] = starts[0];
  const stepX = km / kx;
  const stepY = km / ky;
  const keyOf = (col, row) => (col + HALF) * SPAN + (row + HALF);
  const inside = typeof beyond === "function" ? (lng, lat) => holds(lng, lat) === true || beyond(lng, lat) === true : holds;
  // Spread out from its places through what it holds: each point of the net it reaches, held (1) or not (2), with
  // the box of those held.
  const c0 = box ? Math.floor((box[0] - ox) / stepX) - BOX_STEPS : 0;
  const r0 = box ? Math.floor((box[1] - oy) / stepY) - BOX_STEPS : 0;
  const cols = box ? Math.ceil((box[2] - ox) / stepX) + BOX_STEPS - c0 + 1 : 0;
  const rows = box ? Math.ceil((box[3] - oy) / stepY) + BOX_STEPS - r0 + 1 : 0;
  const cells = box && cols > 0 && rows > 0 && cols * rows <= BOX_CELLS_MOST ? new Uint8Array(cols * rows) : null;
  const map = cells ? null : new Map();
  const c1 = c0 + cols;
  const r1 = r0 + rows;
  let reached = 0;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  const queue = [];
  const reach = (col, row) => {
    if (reached >= most) {
      if (report) report.full = true;
      return false;
    }
    let at = -1;
    if (cells) {
      if (col < c0 || row < r0 || col >= c1 || row >= r1) return false;
      at = (col - c0) * rows + (row - r0);
      if (cells[at] !== 0) return false;
    } else if (map.has(keyOf(col, row))) return false;
    const lng = ox + col * stepX;
    const lat = oy + row * stepY;
    const yes = holds(lng, lat) === true;
    const isHeld = yes || (typeof beyond === "function" && beyond(lng, lat) === true);
    reached += 1;
    if (cells) cells[at] = isHeld ? 1 : 2;
    else map.set(keyOf(col, row), isHeld ? 1 : 2);
    if (isHeld) {
      if (col < west) west = col;
      if (col > east) east = col;
      if (row < south) south = row;
      if (row > north) north = row;
    }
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
  if (west > east) return [];
  const isIn = cells
    ? (col, row) => col >= c0 && row >= r0 && col < c1 && row < r1 && cells[(col - c0) * rows + (row - r0)] === 1
    : (col, row) => map.get(keyOf(col, row)) === 1;
  const colOf = (key) => Math.floor(key / SPAN) - HALF;
  const rowOf = (key) => (key % SPAN) - HALF;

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
    for (let turn = 0; turn < halvings; turn += 1) {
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
    // (Each square's right-hand corners are the next one's left-hand corners.)
    let below = isIn(west - 1, row);
    let above = isIn(west - 1, row + 1);
    for (let col = west - 1; col <= east; col += 1) {
      const belowRight = isIn(col + 1, row);
      const aboveRight = isIn(col + 1, row + 1);
      const kind = (below ? 1 : 0) | (belowRight ? 2 : 0) | (aboveRight ? 4 : 0) | (above ? 8 : 0);
      below = belowRight;
      above = aboveRight;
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
    let left = Infinity;
    let right = -Infinity;
    let low = Infinity;
    let high = -Infinity;
    for (const [x, y] of ring) {
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < low) low = y;
      if (y > high) high = y;
    }
    (twice > 0 ? outers : holes).push({ ring, area: twice > 0 ? twice : -twice, box: [left, low, right, high] });
  }
  // Each hole in the smallest outer ring round it. (Not round it where its box is not.)
  const within = ({ ring, box }, [px, py]) => {
    if (px < box[0] || px > box[2] || py < box[1] || py > box[3]) return false;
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
    const home = outers.findIndex((outer) => within(outer, hole.ring[0]));
    if (home >= 0) shape[home].push(hole.ring);
  }
  return shape;
};

// An outline made simpler, as traceOutline gives it (Douglas-Peucker, in kilometres at `kx` and `ky` to a degree): a
// corner is left out where it lies within `km` of the straight way between the corners kept round it, or where it and
// the straight way lie wholly where the ground may not be at all (`beyond`, the way asked every `step` kilometres):
// the outline runs on a step past a region's border along it, corner by corner of the net, and what lies there is
// never asked. A hole left with fewer than three corners is let go. An outer ring so left lay wholly where the ground
// may not be, round all it held up to the region's border: it is kept as the box round it, which holds the same of
// the region. (Let go, a holder that held a region whole up to its border held none of it between its places.)
export const simplifyOutline = (shape, { km, kx, ky, beyond = null, step = 1 } = {}) => {
  const out = [];
  for (const polygon of Array.isArray(shape) ? shape : []) {
    const rings = [];
    for (let index = 0; index < polygon.length; index += 1) {
      let kept = simplerRing(polygon[index], km, kx, ky, beyond, step);
      // (Only a ring that lay wholly beyond the border round ground the region may hold: a speck smaller than the
      // simplification, and one that lay wholly beyond round nothing of it, are let go as ever. Kept as boxes, such
      // specks swelled what a run keeps tenfold.)
      if (kept.length < 4 && index === 0 && typeof beyond === "function" && polygon[0].length >= 4 && polygon[0].every(([lng, lat]) => beyond(lng, lat) === true)) {
        const box = boxRing(polygon[0]);
        if (box.length > 0 && holdsGround(box, beyond)) kept = box;
      }
      if (kept.length < 4) {
        if (index === 0) break;
        continue;
      }
      rings.push(kept);
    }
    if (rings.length > 0) out.push(rings);
  }
  return out;
};
// Whether a box takes in any ground that is not `beyond`: asked on a few rows across it.
const BOX_ASKED = 5;
const holdsGround = (box, beyond) => {
  const [[west, south], , [east, north]] = box;
  for (let row = 0; row < BOX_ASKED; row += 1) {
    for (let col = 0; col < BOX_ASKED; col += 1) {
      if (beyond(west + ((east - west) * (col + 0.5)) / BOX_ASKED, south + ((north - south) * (row + 0.5)) / BOX_ASKED) !== true) return true;
    }
  }
  return false;
};
// The box round a ring, as a ring of its four corners, going round against the clock as an outer ring does.
const boxRing = (ring) => {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [x, y] of ring) {
    if (x < west) west = x;
    if (x > east) east = x;
    if (y < south) south = y;
    if (y > north) north = y;
  }
  return west < east && south < north ? [[west, south], [east, south], [east, north], [west, north], [west, south]] : [];
};
const simplerRing = (ring, km, kx, ky, beyond, step) => {
  const count = ring.length - 1;
  if (count < 4) return ring;
  const at = (index) => ring[index % count];
  const far = (one, other) => {
    const dx = (one[0] - other[0]) * kx;
    const dy = (one[1] - other[1]) * ky;
    return dx * dx + dy * dy;
  };
  let middle = 1;
  for (let index = 2; index < count; index += 1) if (far(ring[index], ring[0]) > far(ring[middle], ring[0])) middle = index;
  const keep = new Uint8Array(count + 1);
  keep[0] = 1;
  keep[middle] = 1;
  keep[count] = 1;
  const outside = (lng, lat) => beyond(lng, lat) === true;
  const stack = [0, middle, middle, count];
  while (stack.length > 0) {
    const last = stack.pop();
    const first = stack.pop();
    if (last - first < 2) continue;
    const [ax, ay] = at(first);
    const [bx, by] = at(last);
    const ex = (bx - ax) * kx;
    const ey = (by - ay) * ky;
    const length = ex * ex + ey * ey;
    let worst = -1;
    let worstKm = -1;
    let free = typeof beyond === "function";
    for (let index = first + 1; index < last; index += 1) {
      const [px, py] = at(index);
      const qx = (px - ax) * kx;
      const qy = (py - ay) * ky;
      const share = length > 0 ? Math.max(0, Math.min(1, (qx * ex + qy * ey) / length)) : 0;
      const dx = qx - ex * share;
      const dy = qy - ey * share;
      const off = Math.sqrt(dx * dx + dy * dy);
      if (off > worstKm) {
        worstKm = off;
        worst = index;
      }
      if (free && !outside(px, py)) free = false;
    }
    if (worstKm <= km) continue;
    if (free) {
      const pieces = Math.max(1, Math.ceil(Math.sqrt(length) / step));
      for (let piece = 1; free && piece < pieces; piece += 1) if (!outside(ax + ((bx - ax) * piece) / pieces, ay + ((by - ay) * piece) / pieces)) free = false;
      if (free) continue;
    }
    keep[worst] = 1;
    stack.push(first, worst, worst, last);
  }
  const out = [];
  for (let index = 0; index < count; index += 1) if (keep[index]) out.push(ring[index]);
  out.push([out[0][0], out[0][1]]);
  return out;
};

// An outline kept within what a world keeps of one (state.js: so many corners in all, polygons, and rings to a
// polygon), made no smaller than it must be: as it is where it is within it; else made simpler (simplifyOutline), to
// within `km` and then twice that again and again, until its corners are few enough; and then, where it still has too
// many polygons or holes, or too many corners in them, its smallest polygons and holes let go, the largest kept. Over
// the most, a world let the whole outline go: a part of a region, a day's taking, all of it.
const FIT_TURNS_MOST = 16;
const ringArea = (ring, kx, ky) => {
  let twice = 0;
  for (let at = 1; at < ring.length; at += 1) twice += (ring[at - 1][0] * ring[at][1] - ring[at][0] * ring[at - 1][1]) * kx * ky;
  return Math.abs(twice) / 2;
};
const cornersIn = (shape) => shape.reduce((sum, polygon) => sum + polygon.reduce((count, ring) => count + ring.length, 0), 0);
export const outlineWithin = (shape, { points, polygons, rings }, { km = 0.01, kx, ky, beyond = null, step = 1 } = {}) => {
  let out = Array.isArray(shape) ? shape : [];
  const within = () => out.length <= polygons && out.every((polygon) => polygon.length <= rings) && cornersIn(out) <= points;
  if (within()) return out;
  for (let turn = 0, tolerance = km; turn < FIT_TURNS_MOST && cornersIn(out) > points; turn += 1, tolerance *= 2) out = simplifyOutline(out, { km: tolerance, kx, ky, beyond, step });
  if (within()) return out;
  // (The largest first: a polygon's own area, its holes' left out of it.)
  const sized = out.map((polygon, at) => ({ at, area: ringArea(polygon[0], kx, ky), rings: [polygon[0], ...polygon.slice(1).map((ring) => ({ ring, area: ringArea(ring, kx, ky) })).sort((one, other) => other.area - one.area).slice(0, rings - 1).map((entry) => entry.ring)] }));
  sized.sort((one, other) => other.area - one.area || one.at - other.at);
  const kept = [];
  let count = 0;
  for (const entry of sized) {
    if (kept.length >= polygons) break;
    const corners = entry.rings.reduce((sum, ring) => sum + ring.length, 0);
    if (count + corners > points) {
      if (count + entry.rings[0].length > points) continue;
      kept.push({ at: entry.at, rings: [entry.rings[0]] });
      count += entry.rings[0].length;
      continue;
    }
    kept.push(entry);
    count += corners;
  }
  return kept.sort((one, other) => one.at - other.at).map((entry) => entry.rings);
};

// An outline made small, as a world keeps a day's taking (ground.js DAY): each ring of each polygon as whole numbers,
// [lng, lat, dLng, dLat, ...] in hundred-thousandths of a degree (about a metre), the first corner as it is and each
// after it as the change from the one before, the ring's closing corner left off. A third of the outline written out.
// (A ring across the date line goes on past 180, so it is one ring: its corners are as the outline has them.)
const PACK_PER_DEGREE = 1e5;
export const packOutline = (shape) => {
  const out = [];
  for (const polygon of Array.isArray(shape) ? shape : []) {
    const rings = [];
    for (const ring of Array.isArray(polygon) ? polygon : []) {
      const count = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.length - 1 : ring.length;
      if (count < 3) continue;
      const numbers = [];
      let lastX = 0;
      let lastY = 0;
      for (let at = 0; at < count; at += 1) {
        const x = Math.round(ring[at][0] * PACK_PER_DEGREE);
        const y = Math.round(ring[at][1] * PACK_PER_DEGREE);
        numbers.push(x - lastX, y - lastY);
        lastX = x;
        lastY = y;
      }
      rings.push(numbers);
    }
    if (rings.length > 0) out.push(rings);
  }
  return out;
};
// An outline as packOutline makes it small, written out again: a MultiPolygon's coordinates, each ring closed. What
// cannot be a ring (fewer than three corners, a corner not a number) is left out, and a polygon whose outer ring is.
export const unpackOutline = (packed) => {
  const out = [];
  for (const polygon of Array.isArray(packed) ? packed : []) {
    const rings = [];
    for (const numbers of Array.isArray(polygon) ? polygon : []) {
      const ring = [];
      let x = 0;
      let y = 0;
      let whole = Array.isArray(numbers) && numbers.length >= 6 && numbers.length % 2 === 0;
      for (let at = 0; whole && at < numbers.length; at += 2) {
        const dx = Number(numbers[at]);
        const dy = Number(numbers[at + 1]);
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) whole = false;
        x += dx;
        y += dy;
        ring.push([x / PACK_PER_DEGREE, y / PACK_PER_DEGREE]);
      }
      if (!whole || Math.abs(ring[0][1]) > 90) {
        if (rings.length === 0) break;
        continue;
      }
      ring.push([ring[0][0], ring[0][1]]);
      rings.push(ring);
    }
    if (rings.length > 0) out.push(rings);
  }
  return out;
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
