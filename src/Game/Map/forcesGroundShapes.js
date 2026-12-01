/*! Open Historia — the ground troops have taken, as shapes the map can draw © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The forces engine keeps taken ground as bands (runtime/forces/ground.js): the
// way a formation went on a day, so many kilometres to each side of it, whose
// it is and the day. A place is held by whoever made the newest band over it,
// and where no band lies by the region's holder in the world's records. That
// is asked a place at a time. The map needs it as shapes: which part of a
// region each holder has, and the line where two of them meet.
//
// This turns one region's bands into exactly that, with the same rule:
//
//   fills     the region cut into the part each holder has. The region's own
//             fill is hidden while these are drawn in its place, so every part
//             is here, the part nobody has taken too
//   borders   the lines where the country changes: inside the region, where
//             the troops have pushed the border to, and along the region's own
//             edge wherever the country across it is another
//   outlines  the lines where a group's ground ends, group by group (a group
//             holds ground on a country's land: the land keeps the country's
//             colour, tinted, with the group's outline round it)
//
// A holder is a country or a group. What is drawn for it is a pair: the
// country whose land the ground is (its colour) and the group holding it, if
// one does (its tint and outline). A country that takes ground makes it its
// own land; a group that takes ground holds it on the land of the region's
// country.
//
// The shapes are worked out with polygon-clipping, handed in by the caller
// (the worker loads it; a test hands in the real one). Nothing here is a grid:
// a band is drawn as what it is, a line made thick, and the parts are those
// shapes cut against one another and against the region's own outline. Ground
// a ring closed round (a fill) is drawn as the outline the engine traced for it
// when it fell, by its own rule of what the fill holds (runtime/forces/ground.js
// traceFill), and a day's strokes the engine laid down as what they came to (a
// day's taking, ground.js layDown) as the outline it traced of them.

import { unpackOutline } from "../../runtime/forces/outline.js";
import { nameKey } from "../../runtime/forces/parties.js";

// How far off an edge a place is asked about, to learn what lies to that side of it, in kilometres.
const ASIDE_KM = 0.03;
// The round end of a band is drawn with this many straight pieces to the half circle (more for a wide one).
const END_PIECES = 12;
const END_PIECES_WIDE = 16;
const WIDE_KM = 25;
// What lies across an edge is asked a stretch of it at a time: every so many kilometres, and no more often than this on one edge.
const STRETCH_KM = 1.5;
const STRETCHES_MOST = 256;
// Shapes are joined this many at a time.
const JOIN_AT_ONCE = 24;

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const circles = new Map();
const circleOf = (pieces) => {
  let made = circles.get(pieces);
  if (!made) {
    made = [];
    for (let at = 0; at <= pieces; at += 1) {
      const angle = -Math.PI / 2 + (Math.PI * at) / pieces;
      made.push([Math.cos(angle), Math.sin(angle)]);
    }
    circles.set(pieces, made);
  }
  return made;
};

// A band as a closed ring of [lng, lat]: its middle line made as thick as it is, with round ends. `kx` and `ky`
// are the kilometres to a degree across and up where the region is: the band is as wide on the map as
// ground.js measures it.
export const bandRing = (ax, ay, bx, by, km, kx, ky) => {
  const ex = (bx - ax) * kx;
  const ey = (by - ay) * ky;
  const length = Math.sqrt(ex * ex + ey * ey);
  const turn = circleOf(km >= WIDE_KM ? END_PIECES_WIDE : END_PIECES);
  const ring = [];
  // (A band with no length is a round patch.)
  const ux = length > 1e-6 ? ex / length : 1;
  const uy = length > 1e-6 ? ey / length : 0;
  for (const [along, aside] of turn) ring.push([bx + (km * (along * ux - aside * uy)) / kx, by + (km * (along * uy + aside * ux)) / ky]);
  for (const [along, aside] of turn) ring.push([ax - (km * (along * ux - aside * uy)) / kx, ay - (km * (along * uy + aside * ux)) / ky]);
  ring.push([ring[0][0], ring[0][1]]);
  return ring;
};

// A band with more than two corners (the ground a line of formations passed over in a day: runtime/forces/taking.js)
// as a closed ring of [lng, lat]: the shape its corners make, reaching `km` beyond it all round, with round corners.
//   corners   [[lng, lat], ...] going round a shape that bulges nowhere inward, three or more
export const cornersRing = (corners, km, kx, ky) => {
  const [ox, oy] = corners[0];
  let points = corners.map(([lng, lat]) => [(lng - ox) * kx, (lat - oy) * ky]);
  let twice = 0;
  for (let at = 0, before = points.length - 1; at < points.length; before = at, at += 1) twice += points[before][0] * points[at][1] - points[at][0] * points[before][1];
  // (Against the clock: what lies outside is then to the right of every edge.)
  if (twice < 0) points = points.reverse();
  const count = points.length;
  const normals = points.map(([x, y], at) => {
    const [nx, ny] = points[(at + 1) % count];
    const length = Math.sqrt((nx - x) * (nx - x) + (ny - y) * (ny - y)) || 1;
    return Math.atan2(-(nx - x) / length, (ny - y) / length);
  });
  const pieces = km >= WIDE_KM ? END_PIECES_WIDE : END_PIECES;
  const ring = [];
  for (let at = 0; at < count; at += 1) {
    const from = normals[(at + count - 1) % count];
    let turn = normals[at] - from;
    while (turn < 0) turn += 2 * Math.PI;
    while (turn >= 2 * Math.PI) turn -= 2 * Math.PI;
    const steps = Math.max(1, Math.ceil((turn / Math.PI) * pieces));
    for (let step = 0; step <= steps; step += 1) {
      const angle = from + (turn * step) / steps;
      ring.push([ox + (points[at][0] + km * Math.cos(angle)) / kx, oy + (points[at][1] + km * Math.sin(angle)) / ky]);
    }
  }
  ring.push([ring[0][0], ring[0][1]]);
  return ring;
};

// What one side painted, drawn as paint (the troops of the old engine were drawn so, and "that looked much
// better", the owner, 2026-11-15): a hole in it smaller than FILL_HOLES_KM2 that nobody walked over is filled
// (small empty patches enclosed by one side's ground fill by themselves), and its edge is softened once, a
// corner cut off each bend (Chaikin), so that where the parts' strokes overlap it runs round and not to a point.
const FILL_HOLES_KM2 = 40;
const areaKm2Of = (ring, kx, ky) => {
  let twice = 0;
  for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) twice += ring[before][0] * kx * ring[at][1] * ky - ring[at][0] * kx * ring[before][1] * ky;
  return Math.abs(twice) / 2;
};
const softened = (ring) => {
  // (A ring as polygon-clipping gives it is closed: its last point is its first.)
  const open = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  if (open.length < 4) return ring;
  const cut = [];
  for (let at = 0; at < open.length; at += 1) {
    const [ax, ay] = open[at];
    const [bx, by] = open[(at + 1) % open.length];
    cut.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
  }
  cut.push([cut[0][0], cut[0][1]]);
  return cut;
};
const paintLike = (shape, kx, ky) => shape.map((polygon) => polygon.filter((ring, at) => at === 0 || areaKm2Of(ring, kx, ky) >= FILL_HOLES_KM2).map(softened));

// polygon-clipping, made to hold. It works in plain floating point and can fail where edges nearly meet ("Unable
// to complete output ring", seen on a region with a hundred strokes in it). Where it fails, the same is asked again
// with every point snapped to a grid (a tenth of a metre, then a metre, then ten: nothing the map can show), which
// makes points that should be one exactly one. What still fails is told to the caller: never answered with
// something else, as a cut that failed once answered with the whole region, drawn in its holder's colour over the
// ground taken in it while the border was drawn round that ground.
const SNAP_DEGREES = [1e-6, 1e-5, 1e-4];
const snapped = (shape, step) => {
  const out = [];
  for (const polygon of shape) {
    const rings = [];
    for (const ring of polygon) {
      const kept = [];
      for (const point of ring) {
        const next = [Math.round(point[0] / step) * step, Math.round(point[1] / step) * step];
        const last = kept[kept.length - 1];
        if (!last || last[0] !== next[0] || last[1] !== next[1]) kept.push(next);
      }
      if (kept.length > 1 && (kept[0][0] !== kept[kept.length - 1][0] || kept[0][1] !== kept[kept.length - 1][1])) kept.push([kept[0][0], kept[0][1]]);
      // (A ring too small to be one at that grid is let go; with its outer ring, its polygon.)
      if (kept.length >= 4) rings.push(kept);
      else if (rings.length === 0) break;
    }
    if (rings.length > 0) out.push(rings);
  }
  return out;
};
export const clipped = (clip, operation, shapes) => {
  try {
    return clip[operation](...shapes);
  } catch (error) {
    for (const step of SNAP_DEGREES) {
      try {
        return clip[operation](...shapes.map((shape) => snapped(shape, step)));
      } catch {
        // (Asked again on a coarser grid.)
      }
    }
    throw error;
  }
};

// Shapes joined into one, a few at a time (polygon-clipping is at its best on a few shapes with few crossings). A
// shape that cannot be joined even so is left out: a stroke missing, its border drawn round what is there.
const joinAll = (clip, shapes) => {
  let level = shapes.filter((shape) => shape.length > 0);
  while (level.length > 1) {
    const next = [];
    for (let at = 0; at < level.length; at += JOIN_AT_ONCE) {
      const some = level.slice(at, at + JOIN_AT_ONCE);
      try {
        next.push(clipped(clip, "union", some));
      } catch {
        let joined = some[0];
        for (const shape of some.slice(1)) {
          try {
            joined = clipped(clip, "union", [joined, shape]);
          } catch { /* left out */ }
        }
        next.push(joined);
      }
    }
    level = next;
  }
  return level[0] ?? [];
};
const cut = (clip, shape, away) => (shape.length === 0 || away.length === 0 ? shape : clipped(clip, "difference", [shape, away]));
const common = (clip, shape, other) => (shape.length === 0 || other.length === 0 ? [] : clipped(clip, "intersection", [shape, other]));

// The edges of some polygons filed by latitude, so that whether a place is inside them is asked of a few edges
// and not of all of them. (Strips of latitude an edge lies in: a way to look an edge up, in which nothing is kept.)
const fileEdges = (polygons) => {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  const edges = [];
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) {
        const [x1, y1] = ring[before];
        const [x2, y2] = ring[at];
        if (x1 < west) west = x1;
        if (x1 > east) east = x1;
        if (y1 < south) south = y1;
        if (y1 > north) north = y1;
        // (An edge along a parallel is never crossed by one.)
        if (y1 === y2) continue;
        edges.push(x1, y1, x2, y2);
      }
    }
  }
  const count = edges.length / 4;
  const strips = Math.max(1, Math.min(512, Math.round(Math.sqrt(count) * 2)));
  const height = (north - south) / strips || 1;
  const filed = Array.from({ length: strips }, () => []);
  for (let edge = 0; edge < count; edge += 1) {
    const y1 = edges[edge * 4 + 1];
    const y2 = edges[edge * 4 + 3];
    const from = Math.max(0, Math.min(strips - 1, Math.floor((Math.min(y1, y2) - south) / height)));
    const to = Math.max(0, Math.min(strips - 1, Math.floor((Math.max(y1, y2) - south) / height)));
    for (let strip = from; strip <= to; strip += 1) filed[strip].push(edge);
  }
  return {
    west, east, south, north,
    inside: (x, y) => {
      if (!(count > 0) || x < west || x > east || y < south || y > north) return false;
      const strip = filed[Math.max(0, Math.min(strips - 1, Math.floor((y - south) / height)))];
      let odd = false;
      for (const edge of strip) {
        const y1 = edges[edge * 4 + 1];
        const y2 = edges[edge * 4 + 3];
        if ((y1 > y) === (y2 > y)) continue;
        const x1 = edges[edge * 4];
        if (x < x1 + ((y - y1) * (edges[edge * 4 + 2] - x1)) / (y2 - y1)) odd = !odd;
      }
      return odd;
    },
  };
};

// A region as the shapes are worked out from it: its bands read, and who its ground is by the records.
//   told   { id, kx, ky, polygons, land, group, bands }
const readRegion = (told, { flat, anchor, groups }) => {
  const across = (degrees) => (flat ? degrees : degrees > 180 ? degrees - 360 : degrees < -180 ? degrees + 360 : degrees);
  const land = clean(told.land);
  const group = clean(told.group);
  const base = { land, group, key: `${nameKey(land)}\u001f${nameKey(group)}` };
  // A group holds ground on the land of the region's country; a country makes the ground its own land.
  const sideOf = (owner) => {
    const key = nameKey(owner);
    return groups.has(key) ? { land, group: owner, key: `${nameKey(land)}\u001f${key}` } : { land: owner, group: "", key: `${key}\u001f` };
  };
  const bands = [];
  for (const row of list(told.bands)) {
    const owner = clean(row?.[0]);
    // A fill is drawn as its shape (a fill whose shape the turn has not worked out is not drawn), a part of a
    // settled region as its own, and a day's taking as its outline.
    const shaped = row?.[1] === "fill" ? row?.[5] : row?.[1] === "part" ? row?.[3] : row?.[1] === "day" ? unpackOutline(row?.[3]) : null;
    if (row?.[1] === "fill" || row?.[1] === "part" || row?.[1] === "day") {
      if (!owner || !Array.isArray(shaped) || shaped.length === 0) continue;
      const shape = shaped.map((polygon) => list(polygon).map((ring) => list(ring).map((point) => [anchor + across(Number(point?.[0]) - anchor), Number(point?.[1])])));
      bands.push({ fill: true, side: sideOf(owner), shape, filed: fileEdges(shape) });
      continue;
    }
    const numbers = list(row).slice(1, 7).map(Number);
    if (!owner || numbers.length < 6 || !numbers.every(Number.isFinite) || !(numbers[4] > 0)) continue;
    // (In the frame the shapes are told in: the copy of the world nearest the region.)
    const ax = anchor + across(numbers[0] - anchor);
    const bx = ax + across(numbers[2] - numbers[0]);
    const side = sideOf(owner);
    // (A band with more than two corners: those after the first two follow its day.)
    const further = list(row).slice(7).map(Number);
    let corners = null;
    if (further.length >= 2 && further.length % 2 === 0 && further.every(Number.isFinite)) {
      corners = [[ax, numbers[1]], [bx, numbers[3]]];
      for (let at = 0; at < further.length; at += 2) corners.push([ax + across(further[at] - numbers[0]), further[at + 1]]);
    }
    bands.push({ ax, ay: numbers[1], bx, by: numbers[3], r: numbers[4], side, corners });
  }
  const kx = Number(told.kx) || 1;
  const ky = Number(told.ky) || 1;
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
  // How far a place is from what a band covers before its breadth is added (0 inside it), in kilometres (as
  // ground.js measures it): from its middle line, or from the shape its corners make.
  const offBand = (band, lng, lat) => {
    const px = (lng - band.ax) * kx;
    const py = (lat - band.ay) * ky;
    if (!band.corners) return offStretch(px, py, 0, 0, (band.bx - band.ax) * kx, (band.by - band.ay) * ky);
    let least = Infinity;
    let left = 0;
    let right = 0;
    for (let at = 0; at < band.corners.length; at += 1) {
      const one = band.corners[at];
      const other = band.corners[(at + 1) % band.corners.length];
      const ax = (one[0] - band.ax) * kx;
      const ay = (one[1] - band.ay) * ky;
      const bx = (other[0] - band.ax) * kx;
      const by = (other[1] - band.ay) * ky;
      const turn = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      if (turn > 0) left += 1;
      else if (turn < 0) right += 1;
      const km = offStretch(px, py, ax, ay, bx, by);
      if (km < least) least = km;
    }
    return left === band.corners.length || right === band.corners.length ? 0 : least;
  };
  return {
    id: clean(told.id),
    kx,
    ky,
    polygons: list(told.polygons),
    base,
    bands,
    // Whose a place of it is: the newest band over it or fill round it, else the records.
    sideAt: (lng, lat) => {
      for (let at = bands.length - 1; at >= 0; at -= 1) {
        const band = bands[at];
        if (band.fill ? band.filed.inside(lng, lat) : offBand(band, lng, lat) <= band.r) return band.side;
      }
      return base;
    },
  };
};

// A region cut into the part each holder has: the newest band or fill holds what no newer one of another's covers,
// and the rest of it is whoever's it is by the records. [{ side, polygons }].
const partsOf = (clip, region) => {
  const whole = region.polygons;
  const seen = new Map();
  let covered = [];
  let run = [];
  let runSide = null;
  const close = () => {
    if (!runSide || run.length === 0) return;
    const joined = paintLike(joinAll(clip, run), region.kx, region.ky);
    const shown = cut(clip, joined, covered);
    if (shown.length > 0) {
      const entry = seen.get(runSide.key) ?? { side: runSide, shapes: [] };
      entry.shapes.push(shown);
      seen.set(runSide.key, entry);
    }
    covered = covered.length > 0 ? joinAll(clip, [covered, joined]) : joined;
    run = [];
  };
  for (let at = region.bands.length - 1; at >= 0; at -= 1) {
    const band = region.bands[at];
    if (runSide && band.side.key !== runSide.key) close();
    runSide = band.side;
    if (band.fill) run.push(band.shape);
    else run.push([[band.corners ? cornersRing(band.corners, band.r, region.kx, region.ky) : bandRing(band.ax, band.ay, band.bx, band.by, band.r, region.kx, region.ky)]]);
  }
  close();
  const parts = [];
  const taken = [];
  for (const [key, entry] of seen) {
    if (key === region.base.key) continue;
    const mine = common(clip, joinAll(clip, entry.shapes), whole);
    if (mine.length === 0) continue;
    parts.push({ side: entry.side, polygons: mine });
    taken.push(mine);
  }
  const rest = taken.length > 0 ? cut(clip, whole, joinAll(clip, taken)) : whole;
  if (rest.length > 0) parts.push({ side: region.base, polygons: rest });
  return parts;
};

// A piece of a part smaller than this, in square kilometres, is too small to be seen apart from what lies round it
// (a sliver left between strokes that met at an angle, or along a region's edge): it is drawn as the part it lies
// against most, as paint closes over such a gap, and no border is drawn round a speck.
const PIECE_SEEN_KM2 = 1;
// How far off a piece's edge it is asked what lies there, in kilometres.
const PIECE_ASIDE_KM = 0.03;
const pieceKm2 = (polygon, kx, ky) => polygon.reduce((sum, ring, at) => sum + (at === 0 ? 1 : -1) * areaKm2Of(ring, kx, ky), 0);
const unseenGoOver = (clip, parts, region) => {
  const tests = parts.map((part) => fileEdges(part.polygons));
  for (let from = 0; from < parts.length; from += 1) {
    const kept = [];
    for (const polygon of parts[from].polygons) {
      if (pieceKm2(polygon, region.kx, region.ky) >= PIECE_SEEN_KM2) {
        kept.push(polygon);
        continue;
      }
      // What lies just off its edge, all round it: the part it lies against most takes it.
      const own = fileEdges([polygon]);
      const against = new Map();
      const ring = polygon[0];
      for (let at = 1; at < ring.length; at += 1) {
        const mx = (ring[at - 1][0] + ring[at][0]) / 2;
        const my = (ring[at - 1][1] + ring[at][1]) / 2;
        const dx = (ring[at][0] - ring[at - 1][0]) * region.kx;
        const dy = (ring[at][1] - ring[at - 1][1]) * region.ky;
        const length = Math.sqrt(dx * dx + dy * dy);
        if (!(length > 0)) continue;
        for (const side of [1, -1]) {
          const px = mx + ((side * dy) / length) * (PIECE_ASIDE_KM / region.kx);
          const py = my - ((side * dx) / length) * (PIECE_ASIDE_KM / region.ky);
          if (own.inside(px, py)) continue;
          const other = tests.findIndex((test, index) => index !== from && test.inside(px, py));
          if (other >= 0) against.set(other, (against.get(other) ?? 0) + length);
        }
      }
      const to = [...against].sort((one, two) => two[1] - one[1] || one[0] - two[0])[0]?.[0];
      if (to === undefined) {
        kept.push(polygon);
        continue;
      }
      try {
        parts[to].polygons = clipped(clip, "union", [parts[to].polygons, [polygon]]);
      } catch {
        kept.push(polygon);
      }
    }
    parts[from].polygons = kept;
  }
  return parts.filter((part) => part.polygons.length > 0);
};

// Whether a place lies inside some polygons (a MultiPolygon's coordinates), holes and all.
export const insideOf = (polygons) => fileEdges(polygons).inside;

// One region's ground as shapes.
//   clip   polygon-clipping ({ union, difference, intersection })
//   job    { id, flat, anchor, kx, ky, polygons, land, group, bands, groups, neighbours }
//            polygons    the region's own shapes as [[ring, ...], ...], each ring closed, in the copy of the world
//                        nearest `anchor` (a longitude inside the region)
//            land        the country whose land it is in the records; group, the group in whose area it lies, or ""
//            bands       its bands as the world keeps them, oldest first: [owner, lngA, latA, lngB, latB, km, day]
//                        (and, for the ground a line of formations passed over, its further corners after the day)
//            groups      the names that are groups, of everybody who holds ground here or beside it
//            neighbours  the regions it shares a border with, each told the same way ({ id, kx, ky, polygons, land,
//                        group, bands }): what lies across its edge is read from them
// Returns { id, fills: [{ land, group, polygons }], borders: [line, ...], borderOwners: [[land, land], ...] (the two
// countries either side of each border, as the map's own borders carry them: the diplomatic map lights them by the
// pair, ForcesLayers.jsx), outlines: [{ group, lines }] }, lines as
// [[lng, lat], ...].
export const regionGroundShapes = (clip, job) => {
  const flat = job?.flat === true;
  const anchor = Number(job?.anchor) || 0;
  const groups = new Set(list(job?.groups).map((name) => nameKey(name)));
  const frame = { flat, anchor, groups };
  const region = readRegion(job ?? {}, frame);
  const whole = region.polygons;
  if (whole.length === 0) return { id: region.id, fills: [], borders: [], borderOwners: [], outlines: [] };

  // The parts: each taker's inside the region, and the rest of it for whoever has it by the records; a speck of
  // one drawn as the part round it. Where the clipper cannot cut them even on a coarser grid, the region does not
  // lose its taken ground: it is drawn as rows traced across it (roughParts), the whole region under them for whoever
  // has it by the records, and the answer says it is rough.
  let parts;
  let rough = false;
  try {
    parts = unseenGoOver(clip, partsOf(clip, region), region);
  } catch {
    parts = roughParts(region);
    rough = true;
  }

  // What lies across each edge of each part: another part of the region, a neighbour, or nothing (the coast).
  // Inside the region that is read from the parts themselves, as they are drawn: a band's round end is drawn
  // with straight pieces, and the place just across one of them is still inside the band as it is measured.
  const own = fileEdges(whole);
  const filedParts = parts.map((part) => fileEdges(part.polygons));
  const near = list(job?.neighbours).map((told) => {
    const read = readRegion(told, frame);
    return { ...read, filed: fileEdges(read.polygons), moving: read.bands.length > 0 };
  });
  const borders = [];
  const borderOwners = [];
  const outlines = new Map();
  const outline = (group, line) => {
    const key = nameKey(group);
    const entry = outlines.get(key) ?? { group, lines: [] };
    entry.lines.push(line);
    outlines.set(key, entry);
  };
  // What is drawn along an edge of a part is read a stretch at a time (a long straight edge may have one holder
  // across it for a way and another beyond), as a word: the same word along a run of stretches is one line.
  for (const part of parts) {
    for (const polygon of part.polygons) {
      for (let ringAt = 0; ringAt < polygon.length; ringAt += 1) {
        const ring = polygon[ringAt];
        // What lies across an edge is to the right of a ring drawn against the clock and to the left of one
        // drawn with it; for a hole, which the part lies round, the other way about.
        let twice = 0;
        for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) twice += ring[before][0] * ring[at][1] - ring[at][0] * ring[before][1];
        const outward = (twice >= 0) === (ringAt === 0) ? 1 : -1;
        let line = null;
        let word = "";
        const flush = () => {
          if (line && line.points.length > 1) {
            if (line.border) {
              borders.push(line.points);
              borderOwners.push(line.lands);
            }
            for (const group of line.groups) outline(group, line.points);
          }
          line = null;
          word = "";
        };
        for (let at = 1; at < ring.length; at += 1) {
          const [x1, y1] = ring[at - 1];
          const [x2, y2] = ring[at];
          const dx = (x2 - x1) * region.kx;
          const dy = (y2 - y1) * region.ky;
          const length = Math.sqrt(dx * dx + dy * dy);
          if (!(length > 0)) continue;
          // A little way off the edge, to the side that is not the part's.
          const ox = (((dy / length) * ASIDE_KM) / region.kx) * outward;
          const oy = (((-dx / length) * ASIDE_KM) / region.ky) * outward;
          const stretches = Math.max(1, Math.min(STRETCHES_MOST, Math.ceil(length / STRETCH_KM)));
          // (Whether the line's last point is a stretch's end on this same edge: it is moved along, not added to.)
          let along = false;
          for (let stretch = 0; stretch < stretches; stretch += 1) {
            const ax = x1 + ((x2 - x1) * stretch) / stretches;
            const ay = y1 + ((y2 - y1) * stretch) / stretches;
            const bx = stretch + 1 === stretches ? x2 : x1 + ((x2 - x1) * (stretch + 1)) / stretches;
            const by = stretch + 1 === stretches ? y2 : y1 + ((y2 - y1) * (stretch + 1)) / stretches;
            const px = (ax + bx) / 2 + ox;
            const py = (ay + by) / 2 + oy;
            let other = null;
            let moving = false;
            let otherId = "";
            let inside = false;
            if (own.inside(px, py)) {
              inside = true;
              // (Where no other part is across it, or the part itself is (two of its rows traced, where it is rough),
              // it is a seam of the part's own: nothing is drawn along it.)
              other = part.side;
              for (let index = 0; index < parts.length; index += 1) {
                if (parts[index] === part) {
                  if (rough && filedParts[index].inside(px, py)) break;
                  continue;
                }
                if (!filedParts[index].inside(px, py)) continue;
                other = parts[index].side;
                break;
              }
            } else {
              for (const neighbour of near) {
                if (!neighbour.filed.inside(px, py)) continue;
                other = neighbour.sideAt(px, py);
                moving = neighbour.moving;
                otherId = neighbour.id;
                break;
              }
            }
            // The country's border: where the land across is another country's. Drawn once: by the part whose
            // country comes first by name inside the region, and by the region whose id comes first where the
            // region across has ground taken in it too (it is told the same edge).
            const landDiffers = Boolean(other) && nameKey(other.land) !== nameKey(part.side.land);
            const mine = landDiffers && (inside ? nameKey(part.side.land) < nameKey(other.land) : !moving || region.id < otherId);
            // A group's outline: where its ground ends, at another's ground or at the coast. Each part draws its
            // own group's; and where the region across has no ground taken in it, the outline of the group across
            // too, which nobody else draws along this edge.
            const groupDiffers = !other || nameKey(other.group) !== nameKey(part.side.group);
            const drawn = [];
            if (groupDiffers && part.side.group) drawn.push(part.side.group);
            if (groupDiffers && other?.group && !inside && !moving) drawn.push(other.group);
            // (A border is one line while the country across it stays the same.)
            const next = `${mine ? `1|${nameKey(other.land)}` : 0}|${drawn.map((name) => nameKey(name)).join("\u001f")}`;
            if (next !== word || !line) {
              flush();
              along = false;
              if (!mine && drawn.length === 0) continue;
              word = next;
              line = { border: mine, lands: mine ? [part.side.land, other.land] : null, groups: drawn, points: [[ax, ay]] };
            }
            if (along) line.points[line.points.length - 1] = [bx, by];
            else line.points.push([bx, by]);
            along = true;
          }
        }
        flush();
      }
    }
  }

  // One fill a pair of country and group. (Rough, the whole region is drawn first and the rows taken over it.)
  const fills = new Map();
  for (const part of rough ? [...parts].reverse() : parts) {
    const entry = fills.get(part.side.key) ?? { land: part.side.land, group: part.side.group, polygons: [] };
    entry.polygons.push(...part.polygons);
    fills.set(part.side.key, entry);
  }
  return { id: region.id, fills: [...fills.values()], borders, borderOwners, outlines: [...outlines.values()], ...(rough ? { rough: true } : {}) };
};

// A region's ground with no clipper: what the clipper could not cut is still drawn. The region is read across in rows
// (ROUGH_ROWS of them over its longer side, as many places to a row), each place asked who holds it by the same rule
// as everything here (the newest band or fill over it, else the records: readRegion sideAt), and each run of places of
// one taker along a row is a strip of it. The takers' strips first, the whole region for its holder by the records
// last: nothing is cut, so its strips lie over it, never over one another.
const ROUGH_ROWS = 96;
const roughParts = (region) => {
  const whole = region.polygons;
  const filed = fileEdges(whole);
  const { west, east, south, north } = filed;
  const wide = (east - west) * region.kx;
  const tall = (north - south) * region.ky;
  const step = Math.max(wide, tall) / ROUGH_ROWS;
  if (!(step > 0)) return [{ side: region.base, polygons: whole }];
  const dx = step / region.kx;
  const dy = step / region.ky;
  const takers = new Map();
  for (let y = south; y < north; y += dy) {
    const cy = y + dy / 2;
    let run = null;
    const close = () => {
      if (!run) return;
      const entry = takers.get(run.side.key) ?? takers.set(run.side.key, { side: run.side, polygons: [] }).get(run.side.key);
      entry.polygons.push([[[run.from, y], [run.to, y], [run.to, y + dy], [run.from, y + dy], [run.from, y]]]);
      run = null;
    };
    for (let x = west; x < east; x += dx) {
      const cx = x + dx / 2;
      const side = filed.inside(cx, cy) ? region.sideAt(cx, cy) : null;
      if (!side || side.key === region.base.key) {
        close();
        continue;
      }
      if (run && run.side.key === side.key) run.to = x + dx;
      else {
        close();
        run = { side, from: x, to: x + dx };
      }
    }
    close();
  }
  return [...takers.values(), { side: region.base, polygons: whole }];
};

// A region's ground drawn without the clipper at all (roughParts): what is asked of a region the clipper failed on
// outside the cutting itself.
const NO_CLIP = Object.freeze({
  union: () => { throw new Error("no clipper"); },
  difference: () => { throw new Error("no clipper"); },
  intersection: () => { throw new Error("no clipper"); },
});
export const roughGroundShapes = (job) => regionGroundShapes(NO_CLIP, job);
