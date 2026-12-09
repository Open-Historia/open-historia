/*! Open Historia — forces: the world map as the engine knows it, read from the regions' own shapes © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make the world map itself house troops without grid areas" (the owner,
// 2026-11-14). The old engine laid a sheet of square cells over a battlefield
// and kept troops, ground, supply and fortified lines in those cells. Here
// there are no cells of any kind. A formation is a free point on the map; a
// piece of ground is one of the map's own regions; and everything the engine
// has to know about the map is read from the regions' shapes, once:
//
//   which region a place lies in     regionAt(lng, lat)
//   which regions touch, and where   links: a border two regions share has
//                                    places all along it where it may be
//                                    crossed (a way crosses at the one on its
//                                    own line, so a broad advance stays broad);
//                                    water narrow enough to cross without
//                                    ships is a strait link
//   how big a region is              areaKm2, spanKm, and a place inside it
//   where its coast is               coastKm, coast places
//   the way overland from A to B     findRoute: from crossing to crossing, each
//                                    leg inside one region
//
// A map drawn so that neighbours share the very same border points (the real
// world's, any map cleaned by the Workshop) is read by those points. One drawn
// by hand, whose borders only lie close together, is read by closeness: free
// borders within TOUCH_KM of each other are one border.
//
// Built once for a map and kept while it is played. Pure, the same on every
// machine (globe.js), and runs in bare node.

import { SAMPLES_LEAST, SAMPLES_MOST, SAMPLE_KM2 } from "./constants.js";
import { KM_PER_DEGREE, cosineOfDegrees, homeLng, kmBetween, measureOf, planeY, sineOfDegrees, unwrapLng } from "./globe.js";

// Free borders this close together are the same border (a map drawn by hand).
export const TOUCH_KM = 1.5;
// Water this narrow is crossed without ships: the Bosphorus, Messina, the Sound.
export const STRAIT_KM = 12;
// What crossing a strait costs a route, as kilometres of road: the wait for the ferry.
export const STRAIT_COST_KM = 40;
// How many places along a shared border a link keeps for crossing it at.
const CROSSINGS_MOST = 9;
// A long straight stretch of border has a place to cross it every so many kilometres (a map drawn with few points).
const CROSSING_EVERY_KM = 25;
// How many coast places a region keeps (where troops embark and come ashore).
const COAST_PLACES_MOST = 8;
const RAD = 3.141592653589793 / 180;
const EARTH_KM = 6371.0088;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const polygonsOf = (geometry) => {
  if (!geometry) return [];
  if (geometry.type === "Polygon") return [geometry.coordinates];
  if (geometry.type === "MultiPolygon") return Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
  return [];
};

// A polygon's rings, each point's longitude followed from the one before it
// (so that a shape drawn across the date line is one shape), without the
// closing point a file repeats, and its bounds.
const shapeOf = (polygon, flat) => {
  if (!Array.isArray(polygon) || !Array.isArray(polygon[0]) || polygon[0].length < 3) return null;
  let around = Number(polygon[0][0]?.[0]) || 0;
  if (!flat) around = homeLng(around);
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  const rings = [];
  for (const ring of polygon) {
    if (!Array.isArray(ring) || ring.length < 3) continue;
    const xs = [];
    const ys = [];
    let last = around;
    for (const point of ring) {
      const rawLng = Number(point?.[0]);
      const lat = Number(point?.[1]);
      if (!Number.isFinite(rawLng) || !Number.isFinite(lat)) continue;
      const lng = flat ? rawLng : unwrapLng(rawLng, last);
      last = lng;
      if (xs.length > 0 && xs[xs.length - 1] === lng && ys[ys.length - 1] === lat) continue;
      xs.push(lng);
      ys.push(lat);
    }
    if (xs.length > 1 && xs[0] === xs[xs.length - 1] && ys[0] === ys[ys.length - 1]) {
      xs.pop();
      ys.pop();
    }
    if (xs.length < 3) continue;
    for (let at = 0; at < xs.length; at += 1) {
      if (xs[at] < west) west = xs[at];
      if (xs[at] > east) east = xs[at];
      if (ys[at] < south) south = ys[at];
      if (ys[at] > north) north = ys[at];
    }
    rings.push({ xs, ys });
  }
  return rings.length > 0 ? { rings, west, east, south, north } : null;
};

// A shape of more edges than this has them filed by strips of latitude (stripsOf).
const STRIP_EDGES_LEAST = 48;
// A shape's edges filed by strips of latitude, worked out the first time a place is tried against it and kept with
// it, as the map's shapes never change: { strips, height, offsets, list, edges }, each edge filed under every strip
// its two ends span, as [x, y at one end, x, y at the one before it]. An edge that crosses a parallel spans it, and
// so lies in the strip the parallel is in: a place tried against that strip's edges alone is tried against every
// edge that may cross its parallel, by the same sum, and comes out the same. (A coast or a river border is
// thousands of points: every place tried against every one of them was most of what asking which region a place
// lies in cost, and the engine asks it of hundreds of thousands of places a day.)
const stripsOf = (shape) => {
  let count = 0;
  for (const { xs } of shape.rings) count += xs.length;
  if (count < STRIP_EDGES_LEAST) {
    shape.strips = false;
    return false;
  }
  const strips = Math.max(1, Math.min(4096, Math.round(Math.sqrt(count) * 4)));
  const height = (shape.north - shape.south) / strips || 1;
  const stripOf = (y) => Math.max(0, Math.min(strips - 1, Math.floor((y - shape.south) / height)));
  const edges = new Float64Array(count * 4);
  const spans = new Int32Array(count * 2);
  const sizes = new Int32Array(strips + 1);
  let edge = 0;
  for (const { xs, ys } of shape.rings) {
    for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) {
      edges[edge * 4] = xs[at];
      edges[edge * 4 + 1] = ys[at];
      edges[edge * 4 + 2] = xs[before];
      edges[edge * 4 + 3] = ys[before];
      const from = stripOf(Math.min(ys[at], ys[before]));
      const to = stripOf(Math.max(ys[at], ys[before]));
      spans[edge * 2] = from;
      spans[edge * 2 + 1] = to;
      for (let strip = from; strip <= to; strip += 1) sizes[strip + 1] += 1;
      edge += 1;
    }
  }
  const offsets = new Int32Array(strips + 1);
  for (let strip = 0; strip < strips; strip += 1) offsets[strip + 1] = offsets[strip] + sizes[strip + 1];
  const list = new Int32Array(offsets[strips]);
  const filled = offsets.slice(0, strips);
  for (let at = 0; at < count; at += 1) for (let strip = spans[at * 2]; strip <= spans[at * 2 + 1]; strip += 1) list[filled[strip]++] = at;
  shape.strips = { strips, height, offsets, list, edges };
  return shape.strips;
};

// The squares the map is looked at in to know the region a place lies in (atlas regionAt), in degrees, each split
// into so many a side where a border passes through it; how far round a square a border is looked for, in degrees
// (far more than the sum that says whether a place is inside a shape is ever out by); and what a square a border
// passes through, and one not looked at yet, are marked.
const SQUARE_DEGREES = 0.05;
const SQUARE_SPLIT = 8;
const SQUARE_MARGIN = 1e-9;
// The squares are kept by blocks of BLOCK_SQUARES a side (each a sheet of numbers), so many blocks and split squares
// at most (some 30 MB: past them all are let go and looked at again); a square is looked for only within so many
// squares of the map's middle either way.
const BLOCK_SQUARES = 32;
const BLOCKS_KEPT_MOST = 8192;
const SPLITS_KEPT_MOST = 65536;
const SQUARES_FROM_MIDDLE_MOST = 1 << 19;
const MIXED = -3;
const UNKNOWN = -2;

// Whether an edge of a shape meets a box (west, south, east, north): its own box meets it, and the box's corners
// are not all to one side of it.
const edgeIn = (shape, west, south, east, north) => {
  const meets = (ax, ay, bx, by) => {
    if ((ax > bx ? ax : bx) < west || (ax < bx ? ax : bx) > east || (ay > by ? ay : by) < south || (ay < by ? ay : by) > north) return false;
    const dx = bx - ax;
    const dy = by - ay;
    const one = dx * (south - ay) - dy * (west - ax);
    const two = dx * (south - ay) - dy * (east - ax);
    const three = dx * (north - ay) - dy * (east - ax);
    const four = dx * (north - ay) - dy * (west - ax);
    return !((one > 0 && two > 0 && three > 0 && four > 0) || (one < 0 && two < 0 && three < 0 && four < 0));
  };
  const filed = shape.strips ?? stripsOf(shape);
  if (filed) {
    const { strips, height, offsets, list, edges } = filed;
    const stripOf = (y) => Math.max(0, Math.min(strips - 1, Math.floor((y - shape.south) / height)));
    for (let strip = stripOf(south), last = stripOf(north); strip <= last; strip += 1) {
      for (let at = offsets[strip], end = offsets[strip + 1]; at < end; at += 1) {
        const edge = list[at] * 4;
        if (meets(edges[edge], edges[edge + 1], edges[edge + 2], edges[edge + 3])) return true;
      }
    }
    return false;
  }
  for (const { xs, ys } of shape.rings) {
    for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) if (meets(xs[at], ys[at], xs[before], ys[before])) return true;
  }
  return false;
};

// Whether a place is inside a shape: an odd number of its rings' edges lie to
// the east of it along its parallel. A hole in a shape is no part of it.
const insideShape = (shape, lng, lat) => {
  const filed = shape.strips ?? stripsOf(shape);
  if (filed) {
    // (No edge crosses a parallel beyond the shape's own box, nor one that is no number.)
    if (!(lat >= shape.south && lat <= shape.north)) return false;
    const { strips, height, offsets, list, edges } = filed;
    const strip = Math.max(0, Math.min(strips - 1, Math.floor((lat - shape.south) / height)));
    let odd = false;
    for (let at = offsets[strip], end = offsets[strip + 1]; at < end; at += 1) {
      const edge = list[at] * 4;
      const yAt = edges[edge + 1];
      const yBefore = edges[edge + 3];
      if ((yAt > lat) === (yBefore > lat)) continue;
      const x = edges[edge] + ((lat - yAt) * (edges[edge + 2] - edges[edge])) / (yBefore - yAt);
      if (lng < x) odd = !odd;
    }
    return odd;
  }
  let odd = false;
  for (const { xs, ys } of shape.rings) {
    for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) {
      const yAt = ys[at];
      const yBefore = ys[before];
      if ((yAt > lat) === (yBefore > lat)) continue;
      const x = xs[at] + ((lat - yAt) * (xs[before] - xs[at])) / (yBefore - yAt);
      if (lng < x) odd = !odd;
    }
  }
  return odd;
};

// A ring's area in square kilometres, signed by the way it is drawn.
const ringArea = (ring, measure) => {
  const { xs, ys } = ring;
  let sum = 0;
  if (measure.flat) {
    for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) sum += xs[before] * planeY(ys[at]) - xs[at] * planeY(ys[before]);
    return (sum / 2) * measure.scale * measure.scale;
  }
  for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) sum += (xs[at] - xs[before]) * RAD * (sineOfDegrees(ys[at]) + sineOfDegrees(ys[before]));
  return (sum / 2) * EARTH_KM * EARTH_KM * measure.factor * measure.factor;
};
const shapeArea = (shape, measure) => {
  let area = 0;
  shape.rings.forEach((ring, at) => {
    const own = ringArea(ring, measure);
    const size = own < 0 ? -own : own;
    area += at === 0 ? size : -size;
  });
  return area > 0 ? area : 0;
};

// A place inside a shape: the middle of the widest stretch of it along a few
// parallels through it. (None of them at a round share of its height: a map
// drawn on whole degrees has edges along those.)
const INSIDE_SHARES = [0.4871, 0.2713, 0.7129, 0.1367, 0.8633];
const placeInside = (shape) => {
  let found = null;
  let widestYet = 0;
  for (const share of INSIDE_SHARES) {
    const lat = shape.south + (shape.north - shape.south) * share;
    const hits = [];
    for (const { xs, ys } of shape.rings) {
      for (let at = 0, before = xs.length - 1; at < xs.length; before = at, at += 1) {
        const yAt = ys[at];
        const yBefore = ys[before];
        if ((yAt > lat) === (yBefore > lat)) continue;
        hits.push(xs[at] + ((lat - yAt) * (xs[before] - xs[at])) / (yBefore - yAt));
      }
    }
    if (hits.length < 2) continue;
    hits.sort((a, b) => a - b);
    let best = -1;
    let widest = 0;
    for (let pair = 0; pair + 1 < hits.length; pair += 2) {
      if (hits[pair + 1] - hits[pair] > widest) {
        widest = hits[pair + 1] - hits[pair];
        best = pair;
      }
    }
    if (best >= 0 && widest > widestYet) {
      widestYet = widest;
      found = [(hits[best] + hits[best + 1]) / 2, lat];
    }
  }
  return found ?? [(shape.west + shape.east) / 2, (shape.south + shape.north) / 2];
};

// How far a point is from a stretch between two others, all in kilometres on a flat patch.
const kmFromStretch = (px, py, ax, ay, bx, by) => {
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

// ---- the shapes filed for looking up ----------------------------------------------------
// Every shape of the map in the order of its west edge, and over them a tree of
// the boxes round each half, quarter and so on: a place is tried only against
// the shapes whose box holds it. (A list of boxes, not a sheet of cells.)
const fileShapes = (entries) => {
  const order = entries.map((_, at) => at).sort((a, b) => entries[a].west - entries[b].west || a - b);
  const count = order.length;
  let size = 1;
  while (size < count) size *= 2;
  const east = new Float64Array(2 * size).fill(-Infinity);
  const south = new Float64Array(2 * size).fill(Infinity);
  const north = new Float64Array(2 * size).fill(-Infinity);
  for (let at = 0; at < count; at += 1) {
    const entry = entries[order[at]];
    east[size + at] = entry.east;
    south[size + at] = entry.south;
    north[size + at] = entry.north;
  }
  for (let node = size - 1; node >= 1; node -= 1) {
    east[node] = Math.max(east[2 * node], east[2 * node + 1]);
    south[node] = Math.min(south[2 * node], south[2 * node + 1]);
    north[node] = Math.max(north[2 * node], north[2 * node + 1]);
  }
  const wests = Float64Array.from(order, (at) => entries[at].west);
  // Calls `visit(entry)` for every shape whose box meets the box given; stops when it returns true.
  const within = (west, southMost, eastMost, northMost, visit) => {
    // The shapes that begin at or before the box's east edge are a run from the first.
    let low = 0;
    let high = count;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (wests[middle] <= eastMost) low = middle + 1;
      else high = middle;
    }
    const last = low - 1;
    if (last < 0) return false;
    const stack = [1, 0, size - 1];
    while (stack.length > 0) {
      const to = stack.pop();
      const from = stack.pop();
      const node = stack.pop();
      if (from > last || east[node] < west || south[node] > northMost || north[node] < southMost) continue;
      if (node >= size) {
        if (visit(entries[order[from]])) return true;
        continue;
      }
      const middle = (from + to) >> 1;
      stack.push(2 * node + 1, middle + 1, to, 2 * node, from, middle);
    }
    return false;
  };
  return { within };
};

// ---- the atlas ---------------------------------------------------------------------------

// The map's regions ([{ id, name?, geometry, typeId? }], as Game/AI/frontTurn.js
// engineRegionsOf reads them from the file the game draws) as an atlas.
//   water   the ids of the region types that are water (regionTypes.js
//           waterTypeIds): a region of one is sea, and no land of the atlas
//   map     the map's measure (globe.js measureOf): a flat sheet, a projection's scale
//   seaMarks   the designer's word on what is water ([{ lng, lat, km, water }]: sealanes.js harboursOf)
export const buildAtlas = (regionList, { water = null, map = null, seaMarks = null } = {}) => {
  const measure = measureOf(map);
  const { flat } = measure;
  const wet = water && typeof water.has === "function" && water.size > 0 ? water : null;
  const regions = [];
  const indexOf = new Map();
  for (const source of Array.isArray(regionList) ? regionList : []) {
    const id = clean(source?.id);
    if (!id || indexOf.has(id)) continue;
    if (wet && wet.has(clean(source?.typeId))) continue;
    const shapes = polygonsOf(source.geometry).map((polygon) => shapeOf(polygon, flat)).filter(Boolean);
    if (shapes.length === 0) continue;
    const index = regions.length;
    indexOf.set(id, index);
    let areaKm2 = 0;
    let largest = shapes[0];
    let largestArea = -1;
    for (const shape of shapes) {
      shape.region = index;
      shape.areaKm2 = shapeArea(shape, measure);
      areaKm2 += shape.areaKm2;
      if (shape.areaKm2 > largestArea) {
        largestArea = shape.areaKm2;
        largest = shape;
      }
      const middle = (shape.south + shape.north) / 2;
      // A degree of the map across and up, in kilometres, where this shape is.
      shape.kx = flat ? measure.scale : Math.max(0.05, cosineOfDegrees(middle)) * KM_PER_DEGREE * measure.factor;
      shape.ky = flat ? measure.scale : KM_PER_DEGREE * measure.factor;
    }
    const inside = placeInside(largest);
    regions.push({
      index,
      id,
      // (Its own name only: one the map gives none of has none here, and is never told by its id: regionNamer.)
      name: clean(source?.name),
      typeId: clean(source?.typeId),
      shapes,
      areaKm2,
      spanKm: Math.sqrt(areaKm2),
      at: [flat ? inside[0] : homeLng(inside[0]), inside[1]],
      // A degree of the map across and up, in kilometres, where this region is (its largest shape's).
      kx: largest.kx,
      ky: largest.ky,
      coastKm: 0,
      coast: [],
      links: [],
    });
  }

  // Every edge of every ring, by the two points it joins. One met in two
  // regions is a border they share; one met once is free: coast, or the edge
  // of a map drawn by hand whose neighbour only lies close.
  const pointIds = new Map();
  const pointOf = (x, y) => {
    const key = `${Math.round((flat ? x : homeLng(x)) * 1e6)},${Math.round(y * 1e6)}`;
    let id = pointIds.get(key);
    if (id === undefined) {
      id = pointIds.size;
      pointIds.set(key, id);
    }
    return id;
  };
  const edges = [];
  const firstSeen = new Map();
  for (const region of regions) {
    for (const shape of region.shapes) {
      shape.free = [];
      for (const { xs, ys } of shape.rings) {
        let before = pointOf(xs[xs.length - 1], ys[ys.length - 1]);
        for (let at = 0, prior = xs.length - 1; at < xs.length; prior = at, at += 1) {
          const here = pointOf(xs[at], ys[at]);
          if (here !== before) {
            const key = here < before ? here * 4294967296 + before : before * 4294967296 + here;
            const edge = { region: region.index, shape, ax: xs[prior], ay: ys[prior], bx: xs[at], by: ys[at], other: -1, twice: false };
            const seen = firstSeen.get(key);
            if (seen === undefined) firstSeen.set(key, edge);
            else if (seen.region === region.index) {
              // (Met twice in one region: a seam between two of its own shapes.)
              seen.twice = true;
              edge.twice = true;
            } else if (seen.other < 0) {
              seen.other = region.index;
              edge.other = seen.region;
            }
            edges.push(edge);
          }
          before = here;
        }
      }
    }
  }
  pointIds.clear();
  firstSeen.clear();

  const links = [];
  const linkOf = new Map();
  const pairKey = (a, b) => (a < b ? a * 1048576 + b : b * 1048576 + a);
  const addLink = (a, b, link) => {
    const key = pairKey(a, b);
    if (linkOf.has(key)) return;
    const record = { index: links.length, a: Math.min(a, b), b: Math.max(a, b), ...link };
    linkOf.set(key, record);
    links.push(record);
    regions[record.a].links.push(record.index);
    regions[record.b].links.push(record.index);
  };

  // The borders shared point for point: how long each is, and the edges of it.
  const shared = new Map();
  for (const edge of edges) {
    const mx = (edge.ax + edge.bx) / 2;
    const my = (edge.ay + edge.by) / 2;
    const km = kmBetween(edge.ax, edge.ay, edge.bx, edge.by, measure);
    edge.km = km;
    if (edge.other < 0) {
      if (!edge.twice) edge.shape.free.push(edge);
      continue;
    }
    if (edge.region > edge.other) continue;
    const key = pairKey(edge.region, edge.other);
    let border = shared.get(key);
    if (!border) {
      border = { a: edge.region, b: edge.other, km: 0, sx: 0, sy: 0, around: mx, parts: [] };
      shared.set(key, border);
    }
    const x = flat ? mx : unwrapLng(mx, border.around);
    border.km += km;
    border.sx += x * km;
    border.sy += my * km;
    const pieces = Math.max(1, Math.ceil(km / CROSSING_EVERY_KM));
    for (let piece = 0; piece < pieces; piece += 1) {
      const along = (piece + 0.5) / pieces;
      const px = edge.ax + (edge.bx - edge.ax) * along;
      border.parts.push(flat ? px : unwrapLng(px, border.around), edge.ay + (edge.by - edge.ay) * along);
    }
  }
  // The crossing place of a border: the middle of the edge of it nearest the middle of them all.
  const crossingOf = (parts, sx, sy, weight) => {
    const cx = sx / weight;
    const cy = sy / weight;
    let best = 0;
    let least = Infinity;
    for (let at = 0; at < parts.length; at += 2) {
      const far = (parts[at] - cx) * (parts[at] - cx) + (parts[at + 1] - cy) * (parts[at + 1] - cy);
      if (far < least) {
        least = far;
        best = at;
      }
    }
    return [flat ? parts[best] : homeLng(parts[best]), parts[best + 1]];
  };
  // A few places along a border, from one end of it to the other: where it may be crossed.
  const placesAlong = (parts) => {
    const count = parts.length / 2;
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (let at = 0; at < parts.length; at += 2) {
      if (parts[at] < west) west = parts[at];
      if (parts[at] > east) east = parts[at];
      if (parts[at + 1] < south) south = parts[at + 1];
      if (parts[at + 1] > north) north = parts[at + 1];
    }
    // (Along whichever way it runs the longer.)
    const wide = (east - west) * (flat ? 1 : Math.max(0.05, cosineOfDegrees((south + north) / 2))) >= north - south;
    const order = Array.from({ length: count }, (_, index) => index)
      .sort((one, other) => (wide ? parts[2 * one] - parts[2 * other] || parts[2 * one + 1] - parts[2 * other + 1] : parts[2 * one + 1] - parts[2 * other + 1] || parts[2 * one] - parts[2 * other]));
    const keep = Math.min(CROSSINGS_MOST, count);
    const places = [];
    for (let pick = 0; pick < keep; pick += 1) {
      const at = order[Math.floor(((pick + 0.5) * count) / keep)];
      places.push([flat ? parts[2 * at] : homeLng(parts[2 * at]), parts[2 * at + 1]]);
    }
    return places;
  };
  for (const border of [...shared.values()].sort((one, other) => one.a - other.a || one.b - other.b)) {
    if (!(border.km > 0)) continue;
    const at = crossingOf(border.parts, border.sx, border.sy, border.km);
    addLink(border.a, border.b, { kind: "land", at, from: at, to: at, places: placesAlong(border.parts), km: border.km, gapKm: 0 });
  }

  // The free borders that lie close to another region's: the same border on a
  // map drawn by hand (TOUCH_KM), a strait where there is water between
  // (STRAIT_KM). Shapes are compared only where their boxes come that close.
  const entries = [];
  for (const region of regions) {
    for (const shape of region.shapes) {
      if (shape.free.length === 0) continue;
      const padX = STRAIT_KM / shape.kx;
      const padY = STRAIT_KM / shape.ky;
      entries.push({ shape, shift: 0, west: shape.west - padX, east: shape.east + padX, south: shape.south - padY, north: shape.north + padY });
      // (A shape at the western edge of the world is also a neighbour of those at its eastern edge.)
      if (!flat && shape.west < -165) entries.push({ shape, shift: 360, west: shape.west + 360 - padX, east: shape.east + 360 + padX, south: shape.south - padY, north: shape.north + padY });
    }
  }
  entries.sort((one, other) => one.west - other.west || one.shape.region - other.shape.region);
  const near = new Map();
  const compare = (one, other) => {
    const S = one.shape;
    const T = other.shape;
    const west = Math.max(one.west, other.west);
    const east = Math.min(one.east, other.east);
    const south = Math.max(one.south, other.south);
    const north = Math.min(one.north, other.north);
    const kx = (S.kx + T.kx) / 2;
    const ky = (S.ky + T.ky) / 2;
    const pick = (entry) => entry.shape.free.filter((edge) => {
      const x1 = edge.ax + entry.shift;
      const x2 = edge.bx + entry.shift;
      return Math.max(x1, x2) >= west && Math.min(x1, x2) <= east && Math.max(edge.ay, edge.by) >= south && Math.min(edge.ay, edge.by) <= north;
    });
    const mine = pick(one);
    if (mine.length === 0) return;
    const theirs = pick(other);
    if (theirs.length === 0) return;
    const key = pairKey(S.region, T.region);
    let found = near.get(key);
    if (!found) {
      found = { a: Math.min(S.region, T.region), b: Math.max(S.region, T.region), gap: Infinity, from: null, to: null, touchKm: 0, sx: 0, sy: 0, around: null, parts: [] };
      near.set(key, found);
    }
    const sample = (edges, shift, others, otherShift, forward) => {
      for (const edge of edges) {
        const mx = (edge.ax + edge.bx) / 2 + shift;
        const my = (edge.ay + edge.by) / 2;
        let least = Infinity;
        let nearest = null;
        for (const far of others) {
          const km = kmFromStretch(0, 0, (far.ax + otherShift - mx) * kx, (far.ay - my) * ky, (far.bx + otherShift - mx) * kx, (far.by - my) * ky);
          if (km < least) {
            least = km;
            nearest = far;
          }
        }
        if (!nearest) continue;
        if (least <= TOUCH_KM) {
          if (found.around === null) found.around = mx;
          const x = flat ? mx : unwrapLng(mx, found.around);
          found.touchKm += edge.km;
          found.sx += x * edge.km;
          found.sy += my * edge.km;
          found.parts.push(x, my);
        }
        if (least < found.gap) {
          found.gap = least;
          const there = [(nearest.ax + nearest.bx) / 2 + otherShift, (nearest.ay + nearest.by) / 2];
          const here = [mx, my];
          // (`from` is always on the side of the region with the lower place in the list.)
          const lowFirst = forward ? S.region < T.region : T.region < S.region;
          found.from = lowFirst ? here : there;
          found.to = lowFirst ? there : here;
        }
      }
    };
    sample(mine, one.shift, theirs, other.shift, true);
    sample(theirs, other.shift, mine, one.shift, false);
  };
  for (let at = 0; at < entries.length; at += 1) {
    const one = entries[at];
    for (let next = at + 1; next < entries.length && entries[next].west <= one.east; next += 1) {
      const other = entries[next];
      if (other.shape.region === one.shape.region || other.south > one.north || other.north < one.south) continue;
      if (linkOf.has(pairKey(one.shape.region, other.shape.region))) continue;
      compare(one, other);
    }
  }
  const home = (point) => [flat ? point[0] : homeLng(point[0]), point[1]];
  for (const found of [...near.values()].sort((one, other) => one.a - other.a || one.b - other.b)) {
    // (Touching for a stretch, not at a corner: both sides' edges were counted, so twice TOUCH_KM.)
    if (found.touchKm >= 2 * TOUCH_KM) {
      const at = crossingOf(found.parts, found.sx, found.sy, found.touchKm);
      addLink(found.a, found.b, { kind: "land", at, from: at, to: at, places: placesAlong(found.parts), km: found.touchKm / 2, gapKm: 0 });
    } else if (found.gap <= STRAIT_KM && found.from) {
      const from = home(found.from);
      const to = home(found.to);
      addLink(found.a, found.b, { kind: "strait", at: [(found.from[0] + found.to[0]) / 2, (found.from[1] + found.to[1]) / 2], from, to, km: 0, gapKm: found.gap });
      links[links.length - 1].at = home(links[links.length - 1].at);
    }
  }

  // What is left free is coast (or the edge of the map): how much of it a
  // region has, and a few places along it. Each place with the SHORE it is on
  // (`coastRuns`, a number of the region's own): the free edges of a ring that
  // follow one another without a border between them are one shore.
  // Every free edge is also kept for the map (`shoreline`), in the way its ring is drawn, with whether its region lies
  // to the left of it: the waters are worked out from them (waters.js).
  const shoreline = { ax: [], ay: [], bx: [], by: [], region: [], landLeft: [] };
  const keepEdge = (edge) => {
    const ax = flat ? edge.ax : homeLng(edge.ax);
    const bx = ax + (edge.bx - edge.ax);
    // (Its region's side of it: a place a hair to its left asked of the shape.)
    const dx = edge.bx - edge.ax;
    const dy = edge.by - edge.ay;
    const long = Math.sqrt(dx * dx + dy * dy);
    const hair = long > 0 ? Math.min(1e-6, long * 1e-3) / long : 0;
    const left = long > 0 && insideShape(edge.shape, (edge.ax + edge.bx) / 2 - dy * hair, (edge.ay + edge.by) / 2 + dx * hair);
    shoreline.ax.push(ax);
    shoreline.ay.push(edge.ay);
    shoreline.bx.push(bx);
    shoreline.by.push(edge.by);
    shoreline.region.push(edge.region);
    shoreline.landLeft.push(left);
  };
  for (const region of regions) {
    const places = [];
    let run = -1;
    for (const shape of region.shapes) {
      let last = null;
      const firstOfRun = new Map();
      const from = places.length;
      for (const edge of shape.free) {
        region.coastKm += edge.km;
        if (!last || last.bx !== edge.ax || last.by !== edge.ay) {
          run += 1;
          firstOfRun.set(run, edge);
        }
        edge.run = run;
        last = edge;
        places.push(edge);
        keepEdge(edge);
      }
      // (A ring's last free edges and its first are one shore where the ring closes between them.)
      for (const [id, first] of firstOfRun) {
        for (let at = places.length - 1; at >= from; at -= 1) {
          const edge = places[at];
          if (edge.run === id || edge.bx !== first.ax || edge.by !== first.ay) continue;
          const other = edge.run;
          for (let each = from; each < places.length; each += 1) if (places[each].run === id) places[each].run = other;
          break;
        }
      }
      delete shape.free;
    }
    region.coastRuns = [];
    if (places.length > 0) {
      const keep = Math.min(COAST_PLACES_MOST, places.length);
      for (let pick = 0; pick < keep; pick += 1) {
        const edge = places[Math.floor(((pick + 0.5) * places.length) / keep)];
        region.coast.push(home([(edge.ax + edge.bx) / 2, (edge.ay + edge.by) / 2]));
        region.coastRuns.push(edge.run);
      }
    }
  }

  const filed = fileShapes(regions.flatMap((region) => region.shapes));
  // Squares of the map no border passes through, and the region each lies in (squareAt): kept as they are asked, by
  // blocks of them, each with the split squares of those of its squares a border passes through.
  const blocks = new Map();
  let splits = 0;
  const Sheet = regions.length < 32000 ? Int16Array : Int32Array;
  // The region the whole of a square lies in, or -1 where it lies in none, or MIXED where a border passes through it
  // (or two regions' shapes lie over it both, which a map may have where it was drawn by hand).
  const squareRegion = (x0, y0, size) => {
    const west = x0 - SQUARE_MARGIN;
    const east = x0 + size + SQUARE_MARGIN;
    const south = y0 - SQUARE_MARGIN;
    const north = y0 + size + SQUARE_MARGIN;
    const cx = x0 + size / 2;
    const cy = y0 + size / 2;
    let found = -1;
    let mixed = false;
    filed.within(west, south, east, north, (shape) => {
      if (edgeIn(shape, west, south, east, north)) {
        mixed = true;
        return true;
      }
      if (cx < shape.west || cx > shape.east || cy < shape.south || cy > shape.north || !insideShape(shape, cx, cy)) return false;
      if (found >= 0 && shape.region !== found) {
        mixed = true;
        return true;
      }
      found = shape.region;
      return false;
    });
    return mixed ? MIXED : found;
  };
  // The region a place lies in: its place in `regions`, or -1 where it lies in none (the sea, a lake).
  // (A place in a square no border passes through lies in the region the square does, as every place of the square
  // is inside the same shapes; the square is looked at once, the first time a place in it is asked about, and a square
  // a border passes through is looked at as SQUARE_SPLIT squares a side. Only a place in a square a border passes
  // through even so is asked of the shapes themselves. Away from the date line: there the world's other turn is tried.)
  // The region the square a place lies in lies in wholly (or -1 where none), or MIXED where it is not known so: a
  // border passes through it, or the place is near the date line (or no number).
  const squareAt = (x, y) => {
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y) || !(flat || (x >= -150 && x <= 150))) return MIXED;
    const col = Math.floor(x / SQUARE_DEGREES);
    const row = Math.floor(y / SQUARE_DEGREES);
    if (col <= -SQUARES_FROM_MIDDLE_MOST || col >= SQUARES_FROM_MIDDLE_MOST || row <= -SQUARES_FROM_MIDDLE_MOST || row >= SQUARES_FROM_MIDDLE_MOST) return MIXED;
    const key = (Math.floor(col / BLOCK_SQUARES) + 8192) * 16384 + (Math.floor(row / BLOCK_SQUARES) + 8192);
    let block = blocks.get(key);
    if (!block) {
      if (blocks.size >= BLOCKS_KEPT_MOST || splits >= SPLITS_KEPT_MOST) {
        blocks.clear();
        splits = 0;
      }
      block = { squares: new Sheet(BLOCK_SQUARES * BLOCK_SQUARES).fill(UNKNOWN), split: new Map() };
      blocks.set(key, block);
    }
    const at = (col - Math.floor(col / BLOCK_SQUARES) * BLOCK_SQUARES) + (row - Math.floor(row / BLOCK_SQUARES) * BLOCK_SQUARES) * BLOCK_SQUARES;
    let whole = block.squares[at];
    if (whole === UNKNOWN) {
      whole = squareRegion(col * SQUARE_DEGREES, row * SQUARE_DEGREES, SQUARE_DEGREES);
      block.squares[at] = whole;
    }
    if (whole !== MIXED) return whole;
    // (Split: the smaller square the place lies in, of those of this one; one a sum's last digit puts beyond them is
    // asked of the shapes.)
    const size = SQUARE_DEGREES / SQUARE_SPLIT;
    const fineCol = Math.floor(x / size);
    const fineRow = Math.floor(y / size);
    const across = fineCol - col * SQUARE_SPLIT;
    const up = fineRow - row * SQUARE_SPLIT;
    if (across < 0 || across >= SQUARE_SPLIT || up < 0 || up >= SQUARE_SPLIT) return MIXED;
    let split = block.split.get(at);
    if (!split) {
      split = new Sheet(SQUARE_SPLIT * SQUARE_SPLIT).fill(UNKNOWN);
      block.split.set(at, split);
      splits += 1;
    }
    let part = split[across + up * SQUARE_SPLIT];
    if (part === UNKNOWN) {
      part = squareRegion(fineCol * size, fineRow * size, size);
      split[across + up * SQUARE_SPLIT] = part;
    }
    return part;
  };
  const regionAt = (lng, lat) => {
    const x = Number(lng);
    const y = Number(lat);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
    const known = squareAt(x, y);
    if (known !== MIXED) return known;
    let found = -1;
    const tryAt = (px) => filed.within(px, y, px, y, (shape) => {
      if (px < shape.west || px > shape.east || y < shape.south || y > shape.north || !insideShape(shape, px, y)) return false;
      if (found < 0 || shape.region < found) found = shape.region;
      return false;
    });
    tryAt(x);
    // (A shape drawn across the date line reaches past 180: only near that line is the other turn of the world tried.)
    if (!flat && found < 0 && (x > 150 || x < -150)) {
      tryAt(x + 360);
      if (found < 0) tryAt(x - 360);
    }
    return found;
  };
  // The regions whose box comes within `km` of a place (their places in `regions`, each once, in order).
  // (Each region met marked with the look's number, not gathered in a set: the engine asks this of every band it lays.)
  const met = new Float64Array(regions.length);
  let looks = 0;
  const regionsNear = (lng, lat, km) => {
    const padY = km / (KM_PER_DEGREE * measure.factor);
    const padX = flat ? km / measure.scale : km / (Math.max(0.05, cosineOfDegrees(lat)) * KM_PER_DEGREE * measure.factor);
    looks += 1;
    const seen = [];
    const tryAt = (px) => filed.within(px - padX, lat - (flat ? km / measure.scale : padY), px + padX, lat + (flat ? km / measure.scale : padY), (shape) => {
      if (met[shape.region] !== looks) {
        met[shape.region] = looks;
        seen.push(shape.region);
      }
      return false;
    });
    tryAt(Number(lng));
    if (!flat && (Number(lng) + padX > 150 || Number(lng) - padX < -150)) {
      tryAt(Number(lng) + 360);
      tryAt(Number(lng) - 360);
    }
    return seen.length > 1 ? seen.sort((a, b) => a - b) : seen;
  };

  return { regions, indexOf, links, linkOf: (a, b) => linkOf.get(pairKey(a, b)) ?? null, measure, regionAt, regionsNear, squareAt, spans: new Map(), shoreline, ...(Array.isArray(seaMarks) && seaMarks.length > 0 ? { seaMarks } : {}) };
};

// A number from 0 up to 1 that fills its range evenly as the index grows: the index written in a base, mirrored.
const evenly = (index, base) => {
  let share = 1;
  let value = 0;
  for (let rest = index; rest > 0; rest = Math.floor(rest / base)) {
    share /= base;
    value += share * (rest % base);
  }
  return value;
};

// The places of a region at which who holds how much of it is measured: spread
// evenly through its shapes, more of them the larger it is, as a flat list
// [lng, lat, lng, lat...]. They are places to ask at, and nothing is kept in
// them: the ground itself is free shapes (ground.js). Worked out once a region.
export const samplesOf = (atlas, region) => {
  const record = atlas.regions[region];
  if (!record) return new Float64Array(0);
  if (record.samples) return record.samples;
  const { flat } = atlas.measure;
  const wanted = Math.max(SAMPLES_LEAST, Math.min(SAMPLES_MOST, Math.round(record.areaKm2 / SAMPLE_KM2)));
  const places = [];
  for (const shape of record.shapes) {
    const count = Math.round(wanted * (record.areaKm2 > 0 ? shape.areaKm2 / record.areaKm2 : 1 / record.shapes.length));
    let found = 0;
    for (let turn = 1; turn <= count * 40 && found < count; turn += 1) {
      const x = shape.west + (shape.east - shape.west) * evenly(turn, 2);
      const y = shape.south + (shape.north - shape.south) * evenly(turn, 3);
      if (!insideShape(shape, x, y)) continue;
      places.push(flat ? x : homeLng(x), y);
      found += 1;
    }
  }
  if (places.length === 0) places.push(record.at[0], record.at[1]);
  record.samples = Float64Array.from(places);
  return record.samples;
};

// What a region is called wherever anybody is told of it (the model and the player see names, never ids), as
// (region) => name: its own name; where the map gives it none (a hand-drawn map), the largest town in it
// (`townIn(region)`: its name, or ""); else the name of the country whose land it is (`landOf(region)`), with its
// place among that country's regions that have neither ("Borduria 2"). Counted once, as it is made: the lands as
// they stand then. "" for a region of nobody's land with no name and no town.
export const regionNamer = (atlas, { townIn = () => "", landOf = () => "" } = {}) => {
  const unnamed = new Map();
  const counted = new Map();
  for (const record of atlas.regions) {
    if (record.name || clean(townIn(record.index))) continue;
    const land = clean(landOf(record.index));
    const number = (counted.get(land) ?? 0) + 1;
    counted.set(land, number);
    unnamed.set(record.index, land ? `${land} ${number}` : "");
  }
  return (region) => {
    const record = region >= 0 ? atlas.regions[region] : null;
    if (!record) return "";
    return record.name || clean(townIn(region)) || unnamed.get(region) || "";
  };
};

// The region across a link from one of its two.
export const acrossLink = (link, region) => (link.a === region ? link.b : link.a);
// A link's place on the side of one of its two regions.
export const linkPlace = (link, region) => (link.a === region ? link.from : link.to);

// The neighbours of a region: [{ region, link }], in the order of the links.
export const neighboursOf = (atlas, region) => (atlas.regions[region]?.links ?? []).map((at) => ({ region: acrossLink(atlas.links[at], region), link: atlas.links[at] }));

// Whether a place lies in one given region.
export const inRegion = (atlas, region, lng, lat) => {
  const record = atlas.regions[region];
  if (!record) return false;
  const { flat } = atlas.measure;
  // (In a square of the map that lies wholly in one region, or in none (atlas squareAt), a place is in that region
  // alone: of a region drawn within one turn of the world, as nearly every region is, that is the answer.)
  if (record.oneTurn === undefined) record.oneTurn = flat || record.shapes.every((shape) => shape.west >= -180 && shape.east <= 180);
  if (record.oneTurn && atlas.squareAt) {
    const known = atlas.squareAt(lng, lat);
    if (known !== MIXED) return known === region;
  }
  for (const shape of record.shapes) {
    const x = flat ? lng : unwrapLng(lng, (shape.west + shape.east) / 2);
    if (x < shape.west || x > shape.east || lat < shape.south || lat > shape.north) continue;
    if (insideShape(shape, x, lat)) return true;
  }
  return false;
};

// Whether the straight way between two places of a region keeps to it. A
// border follows rivers and ridges and a straight way beside one crosses it
// and comes back many times, which is no leaving: the way is tried at places
// along it, and keeps to the region where all but one of them lie in it.
const WAY_SAMPLES = 7;
const SHORT_LEG_KM = 15;
const placesOutside = (atlas, region, a, b) => {
  if (!atlas.regions[region]) return WAY_SAMPLES;
  if (kmBetween(a[0], a[1], b[0], b[1], atlas.measure) <= SHORT_LEG_KM) return 0;
  const { flat } = atlas.measure;
  const bx = flat ? b[0] : unwrapLng(b[0], a[0]);
  let outside = 0;
  for (let sample = 1; sample <= WAY_SAMPLES; sample += 1) {
    const share = sample / (WAY_SAMPLES + 1);
    if (!inRegion(atlas, region, a[0] + (bx - a[0]) * share, a[1] + (b[1] - a[1]) * share)) outside += 1;
  }
  return outside;
};
export const staysInside = (atlas, region, a, b) => placesOutside(atlas, region, a, b) <= 1;

// The way across one region from one place of it to another, as { km, via }:
// straight where that keeps to it; else by one place inside it (round a bay,
// round a neighbour's corner: `via`, that place), the one of the region's own
// places (samplesOf) that lengthens the way least with both its legs keeping
// to the region, of the ROUND_TRIES that lengthen it least; and where none of
// those does, by the region's middle place where that leaves it less. The
// kilometres are those of the way as it will be walked, so a search that
// weighs ways by them finds the one that is really shortest.
//
// (It went by the middle place alone, and a large region's middle is far from
// its edges: a formation in Texas sent along the Rio Grande, whose straight
// way along the river dips into Mexico at its bends, was sent up to the middle
// of Texas and back, 450 km north and a thousand kilometres in all for a way of
// a hundred, and every one sent across the river went the same way round.)
const ROUND_TRIES = 24;
export const wayAcross = (atlas, region, from, to) => {
  const { measure } = atlas;
  const straight = kmBetween(from[0], from[1], to[0], to[1], measure);
  const left = placesOutside(atlas, region, from, to);
  if (left <= 1) return { km: straight, via: false };
  const places = samplesOf(atlas, region);
  const round = [];
  for (let at = 0; at + 1 < places.length; at += 2) {
    const place = [places[at], places[at + 1]];
    round.push({ place, km: kmBetween(from[0], from[1], place[0], place[1], measure) + kmBetween(place[0], place[1], to[0], to[1], measure), at });
  }
  round.sort((one, other) => one.km - other.km || one.at - other.at);
  for (const { place, km } of round.slice(0, ROUND_TRIES)) {
    if (placesOutside(atlas, region, from, place) <= 1 && placesOutside(atlas, region, place, to) <= 1) return { km, via: place };
  }
  const inside = atlas.regions[region].at;
  if (placesOutside(atlas, region, from, inside) + placesOutside(atlas, region, inside, to) < left) {
    return { km: kmBetween(from[0], from[1], inside[0], inside[1], measure) + kmBetween(inside[0], inside[1], to[0], to[1], measure), via: inside };
  }
  return { km: straight, via: false };
};

// The place of a border a way crosses it at: of the places along it, the one that lengthens the way least
// from where it comes to where it goes next. (A strait is crossed where it is narrowest: its one place.)
export const crossingPlace = (atlas, link, region, from, toward) => {
  if (link.kind !== "land" || !Array.isArray(link.places) || link.places.length < 2) return linkPlace(link, region);
  let best = link.places[0];
  let least = Infinity;
  for (const place of link.places) {
    const km = kmBetween(from[0], from[1], place[0], place[1], atlas.measure) + kmBetween(place[0], place[1], toward[0], toward[1], atlas.measure);
    if (km < least) {
      least = km;
      best = place;
    }
  }
  return best;
};

// The way across a region between two of its crossings: worked out once and kept with the atlas.
const spanOf = (atlas, region, one, other) => {
  const key = one.index < other.index ? (region * 65536 + one.index) * 65536 + other.index : (region * 65536 + other.index) * 65536 + one.index;
  let span = atlas.spans.get(key);
  if (span === undefined) {
    span = wayAcross(atlas, region, linkPlace(one, region), linkPlace(other, region));
    atlas.spans.set(key, span);
  }
  return span;
};

// The way across a region between two places of it (wayAcross), kept with the atlas by the very places: a route's
// way is walked from crossing to crossing, and the places of the borders it crosses are the same for every route
// that crosses them so. (Kept as WAYS_KEPT_MOST at most, and the older half of them let go past it.)
const WAYS_KEPT_MOST = 65536;
const keptWayAcross = (atlas, region, from, to) => {
  if (!atlas.ways) atlas.ways = new Map();
  const key = `${region}|${from[0]}|${from[1]}|${to[0]}|${to[1]}`;
  let way = atlas.ways.get(key);
  if (way === undefined && atlas.waysOld) {
    way = atlas.waysOld.get(key);
    if (way !== undefined) atlas.ways.set(key, way);
  }
  if (way === undefined) {
    way = wayAcross(atlas, region, from, to);
    if (atlas.ways.size >= WAYS_KEPT_MOST) {
      atlas.waysOld = atlas.ways;
      atlas.ways = new Map();
    }
    atlas.ways.set(key, way);
  }
  return { km: way.km, via: way.via ? [way.via[0], way.via[1]] : false };
};

// A heap of [cost, node], the least cost first and the lower node first of equals.
export const heapPush = (heap, cost, node) => {
  let at = heap.length;
  heap.push(cost, node);
  while (at > 0) {
    const parent = (((at >> 1) - 1) >> 1) << 1;
    if (heap[parent] < cost || (heap[parent] === cost && heap[parent + 1] <= node)) break;
    heap[at] = heap[parent];
    heap[at + 1] = heap[parent + 1];
    at = parent;
  }
  heap[at] = cost;
  heap[at + 1] = node;
};
export const heapPop = (heap) => {
  const cost = heap[0];
  const node = heap[1];
  const lastNode = heap.pop();
  const lastCost = heap.pop();
  const size = heap.length;
  if (size > 0) {
    let at = 0;
    for (;;) {
      let child = 2 * at + 2;
      if (child >= size) break;
      if (child + 2 < size && (heap[child + 2] < heap[child] || (heap[child + 2] === heap[child] && heap[child + 3] < heap[child + 1]))) child += 2;
      if (lastCost < heap[child] || (lastCost === heap[child] && lastNode <= heap[child + 1])) break;
      heap[at] = heap[child];
      heap[at + 1] = heap[child + 1];
      at = child;
    }
    heap[at] = lastCost;
    heap[at + 1] = lastNode;
  }
  return [cost, node];
};

// The way overland from one place to another: from crossing to crossing, each
// leg inside one region.
//   from, to   { lng, lat, region? }: `region` its place in atlas.regions where the caller knows it
//   enter      (region, link, from) => false for a region the mover may not go into
//              (what bars it: a border closed to it, a fortified line across the crossing)
//   cost       (region) => how many times as long a kilometre of that region counts (its terrain; 1)
//   straits    false for a mover that cannot cross water at all
// Returns { points: [[lng, lat]...], regions: [...], km } (leg k runs from
// points[k] to points[k + 1] inside regions[k]; a strait's crossing is -1; `km`
// is the length of the way, whatever its regions were weighed at), or null
// where there is no way.
export const findRoute = (atlas, from, to, { enter = null, cost = null, straits = true } = {}) => {
  const { measure } = atlas;
  const start = Number.isInteger(from?.region) && from.region >= 0 ? from.region : atlas.regionAt(from?.lng, from?.lat);
  const goal = Number.isInteger(to?.region) && to.region >= 0 ? to.region : atlas.regionAt(to?.lng, to?.lat);
  if (start < 0 || goal < 0) return null;
  const a = [Number(from.lng), Number(from.lat)];
  const b = [Number(to.lng), Number(to.lat)];
  const weigh = (region) => {
    const own = typeof cost === "function" ? Number(cost(region)) : 1;
    return own > 0 ? own : 1;
  };
  const finish = (points, regionsOf) => {
    let km = 0;
    for (let leg = 0; leg + 1 < points.length; leg += 1) km += kmBetween(points[leg][0], points[leg][1], points[leg + 1][0], points[leg + 1][1], measure);
    return { points, regions: regionsOf, km };
  };
  if (start === goal) {
    const across = wayAcross(atlas, start, a, b);
    return across.via ? finish([a, across.via, b], [start, start]) : finish([a, b], [start]);
  }
  // A node is a link taken one way: 2 * link for coming into its `b`, + 1 for coming into its `a`. Each is
  // weighed as crossed at one place of it (`entered`): the border's middle place, as every way across a region
  // between two borders is weighed (spanOf); but the first border, the one out of the region it starts in, at
  // the place of it on the way from where it starts toward where it goes, and the last, the one into the region
  // it goes to, at the place of it on the way from the border before toward where it goes (crossingPlace), as
  // the way itself will cross them. (A long border weighed by its middle alone sent a formation on the river
  // bank across another, shorter one far up the river: every formation in Texas sent just across the Rio
  // Grande into Nuevo León went up to the one crossing between them, and through it one after another.)
  const best = new Map();
  const cameBy = new Map();
  const entered = new Map();
  const heap = [];
  const GOAL = -1;
  const relax = (node, total, by, place = null) => {
    const known = best.get(node);
    if (known !== undefined && known <= total) return;
    best.set(node, total);
    cameBy.set(node, by);
    if (place) entered.set(node, place);
    else entered.delete(node);
    heapPush(heap, total, node);
  };
  const leave = (region, link, soFar, by, place = null) => {
    const into = acrossLink(link, region);
    if (link.kind === "strait" && !straits) return;
    if (typeof enter === "function" && enter(into, link, region) === false) return;
    relax(2 * link.index + (link.a === into ? 1 : 0), soFar + (link.kind === "strait" ? STRAIT_COST_KM + link.gapKm : 0), by, place);
  };
  // (From where it starts to the first border, and from the last border to where it ends, the search counts the
  // straight way: whether that one keeps to the region is asked only of the way taken, below. A route is asked
  // for by thousands of formations a day, and that asking is most of what one costs.)
  const startWeight = weigh(start);
  for (const at of atlas.regions[start].links) {
    const link = atlas.links[at];
    const place = crossingPlace(atlas, link, start, a, b);
    leave(start, link, kmBetween(a[0], a[1], place[0], place[1], measure) * startWeight, -2, place);
  }
  while (heap.length > 0) {
    const [total, node] = heapPop(heap);
    if (node === GOAL) break;
    if (best.get(node) !== total) continue;
    const link = atlas.links[node >> 1];
    const region = node & 1 ? link.a : link.b;
    const at = entered.get(node) ?? null;
    if (region === goal) {
      const place = at ?? linkPlace(link, goal);
      relax(GOAL, total + kmBetween(place[0], place[1], b[0], b[1], measure) * weigh(goal), node);
      continue;
    }
    const weight = weigh(region);
    for (const index of atlas.regions[region].links) {
      if (index === link.index) continue;
      const next = atlas.links[index];
      // Into the region it goes to: at the place of that border on its way there.
      if (acrossLink(next, region) === goal) {
        const from = at ?? linkPlace(link, region);
        const place = crossingPlace(atlas, next, region, from, b);
        leave(region, next, total + kmBetween(from[0], from[1], place[0], place[1], measure) * weight, node, place);
        continue;
      }
      // From a border crossed elsewhere than its middle, the straight way on.
      if (at) {
        const place = linkPlace(next, region);
        leave(region, next, total + kmBetween(at[0], at[1], place[0], place[1], measure) * weight, node);
        continue;
      }
      leave(region, next, total + spanOf(atlas, region, link, next).km * weight, node);
    }
  }
  if (!best.has(GOAL)) return null;
  // Back along the links taken, then forward as places.
  const taken = [];
  for (let node = cameBy.get(GOAL); node !== -2 && node !== undefined; node = cameBy.get(node)) taken.push(node);
  taken.reverse();
  const points = [a];
  const regionsOf = [];
  const walk = (region, across, place) => {
    if (across.via) {
      points.push(across.via);
      regionsOf.push(region);
    }
    points.push(place);
    regionsOf.push(region);
  };
  // (The search weighed each border by the one place in the middle of it. The way itself crosses each at
  // whichever of its places lies most nearly on its own line: from where it is, toward the border after.)
  let region = start;
  let here = a;
  taken.forEach((node, at) => {
    const link = atlas.links[node >> 1];
    const into = node & 1 ? link.a : link.b;
    const toward = at + 1 < taken.length ? linkPlace(atlas.links[taken[at + 1] >> 1], into) : b;
    const out = crossingPlace(atlas, link, region, here, toward);
    // (From a border to a border, the way across is the same for every route that crosses them at those places.)
    walk(region, at > 0 ? keptWayAcross(atlas, region, here, out) : wayAcross(atlas, region, here, out), out);
    here = out;
    if (link.kind === "strait") {
      here = linkPlace(link, into);
      points.push(here);
      regionsOf.push(-1);
    }
    region = into;
  });
  walk(region, wayAcross(atlas, region, here, b), b);
  return finish(points, regionsOf);
};

// The regions within so many links of one, nearest first: [{ region, steps }].
export const regionsAround = (atlas, region, steps) => {
  const seen = new Map([[region, 0]]);
  let edge = [region];
  for (let step = 1; step <= steps && edge.length > 0; step += 1) {
    const next = [];
    for (const from of edge) {
      for (const at of atlas.regions[from]?.links ?? []) {
        const other = acrossLink(atlas.links[at], from);
        if (seen.has(other)) continue;
        seen.set(other, step);
        next.push(other);
      }
    }
    edge = next;
  }
  return [...seen].map(([found, far]) => ({ region: found, steps: far }));
};
