/*! Open Historia — merge neighbouring patrol samples into regional fills. AGPL-3.0-or-later (see LICENSE). */
import { homeLng, kmBetween, planeY } from "../../runtime/forces/globe.js";

const latitude = y => Math.atan(Math.sinh(y * Math.PI / 180)) * 180 / Math.PI;

// Invert the scenario's own distance scale along one row or column. This
// also works on flat sheets and maps with a custom projection metric.
const extent = (contact, measure, end, position) => {
  let lo = 0, hi = end;
  for (let i = 0; i < 17; i++) {
    const mid = (lo + hi) / 2;
    if (kmBetween(...contact.at, ...position(mid), measure) <= contact.radius) lo = mid;
    else hi = mid;
  }
  return hi;
};
const dimensions = (contact, measure) => {
  const x = measure?.flat ? contact.at[0] : homeLng(contact.at[0]);
  const y = planeY(contact.at[1]);
  const north = y + extent(contact, measure, 180 - y, dy => [x, latitude(y + dy)]);
  const south = y - extent(contact, measure, 180 + y, dy => [x, latitude(y - dy)]);
  const widthAt = lat => extent(contact, measure, measure?.flat ? 360 : 180, dx => [x + dx, lat]);
  return { contact, x, south, north, widthAt, radius: widthAt(contact.at[1]) };
};

export const focusBounds = (zone, measure) => {
  const { x, south, north, radius } = dimensions(zone, measure);
  return [[x - radius, latitude(south)], [x + radius, latitude(north)]];
};

// Walk the outside edges only, retaining inner holes where the colour
// changes. A turn left at a corner keeps diagonally touching cells apart.
function outlines(edges, stride, project) {
  const jump = [1, stride, -1, -stride];
  const rings = [];
  while (edges.size) {
    const start = edges.keys().next().value;
    let key = start, dir = 0, area = 0;
    const ring = [];
    do {
      const mask = edges.get(key);
      const next = [(dir + 1) % 4, dir, (dir + 3) % 4, (dir + 2) % 4].find(d => mask & (1 << d));
      const remaining = mask ^ (1 << next);
      if (remaining) edges.set(key, remaining);
      else edges.delete(key);
      if (!ring.length || dir !== next) ring.push(project(key));
      dir = next;
      if (dir === 1) area += key % stride;
      if (dir === 3) area -= key % stride;
      key += jump[dir];
    } while (key !== start);
    ring.push(ring[0]);
    if (area > 0) rings.unshift(ring);
    else rings.push(ring);
  }
  return rings;
}

function polygons(cells, stride, step) {
  const move = [-stride, 1, stride, -1];
  const vertices = [0, 1, stride + 1, stride];
  const project = key => [(key % stride) * step - 180, latitude(Math.floor(key / stride) * step - 180)];
  const sectors = [];
  for (const [seed, band] of cells) {
    const queue = [seed];
    const edges = new Map();
    cells.delete(seed);
    for (let at = 0; at < queue.length; at++) {
      const cell = queue[at];
      for (let dir = 0; dir < 4; dir++) {
        const adjacent = cell + move[dir];
        if (cells.get(adjacent) === band) {
          cells.delete(adjacent);
          queue.push(adjacent);
        }
        // Cancel the reverse edge when the adjacent cell joins this region.
        const end = cell + vertices[(dir + 1) % 4];
        const reverse = 1 << ((dir + 2) % 4);
        const mask = edges.get(end) ?? 0;
        if (mask & reverse) {
          if (mask === reverse) edges.delete(end);
          else edges.set(end, mask ^ reverse);
        } else {
          const start = cell + vertices[dir];
          edges.set(start, (edges.get(start) ?? 0) | (1 << dir));
        }
      }
    }
    sectors.push({ band, coordinates: outlines(edges, stride, project) });
  }
  return sectors;
}

// A sparse, map-aligned grid. Budget the sum of patrol extents, so a long
// range or many distant forces cannot trigger a world-sized raster scan.
// World columns wrap during sampling and split at ±180 for GeoJSON output.
export function coverageGrid(contacts, measure, contribute, classify, places) {
  if (!contacts.length) return [];
  const areas = contacts.map(contact => dimensions(contact, measure));
  let area = 0, smallest = Infinity;
  for (const { north, south, radius } of areas) {
    area += (north - south) * radius * 2;
    smallest = Math.min(smallest, radius);
  }
  const spacing = Math.max(0.025, smallest / 26, Math.sqrt(area / 32000));
  const size = Math.max(90, Math.ceil(360 / spacing));
  const step = 360 / size, stride = size + 1;
  const samples = new Map();
  const index = value => Math.floor((value + 180) / step);
  // Sample the exact marker positions in the same pass. Only contacts
  // spanning the marker's row need a distance check at that point.
  const markers = new Map();
  for (const zone of places.values()) {
    const row = Math.min(size - 1, index(planeY(zone.at[1])));
    if (!markers.has(row)) markers.set(row, []);
    zone.sample = {};
    markers.get(row).push(zone);
  }
  for (const { contact, x, south, north, widthAt } of areas) {
    const last = Math.min(size - 1, index(north));
    for (let row = Math.max(0, index(south)); row <= last; row++) {
      for (const zone of markers.get(row) ?? []) contribute(zone.sample, contact, zone.at, measure);
      const lat = latitude((row + 0.5) * step - 180);
      const across = widthAt(lat);
      const first = index(x - across);
      const end = Math.min(index(x + across), first + (measure?.flat ? size * 2 : size) - 1);
      for (let col = first; col <= end; col++) {
        if (measure?.flat && (col < 0 || col >= size)) continue;
        const column = (col + size) % size;
        const key = row * stride + column;
        const sample = samples.get(key) ?? {};
        contribute(sample, contact, [(column + 0.5) * step - 180, lat], measure);
        samples.set(key, sample);
      }
    }
  }
  const cells = new Map();
  for (const [key, sample] of samples) {
    const band = classify(sample);
    if (band) cells.set(key, band);
  }
  return polygons(cells, stride, step);
}
