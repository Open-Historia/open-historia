/*! Open Historia — operational areas on the campaign map. AGPL-3.0-or-later. */
import areaOf from "@turf/area";
import inside from "@turf/boolean-point-in-polygon";
import clip from "polygon-clipping";
import { homeLng, kmBetween } from "../../runtime/forces/globe.js";
import { nameKey } from "../../runtime/forces/parties.js";
import seas from "../../data/seaAreas.json" with { type: "json" };

// Physical labels from Natural Earth v5.1.0, public domain
// https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-physical-labels/
// Generalised sea and ocean basins fitted to the 2016 scenario shoreline.
// Each polygon has its bounds followed by closed rings, signed deltas in
// thousandths of a degree. Decode only the waters relevant to this view.
const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function decodeCoast(line) {
  let index = 0, x = 0, y = 0;
  const delta = () => {
    let n = 0, shift = 0;
    while (index < line.length) {
      const d = digits.indexOf(line[index++]);
      if (d < 0 || shift > 25) throw new Error("Invalid coastline");
      n |= (d & 31) << shift;
      if (d < 32) return (n & 1) ? -(n + 1) / 2 : n / 2;
      shift += 5;
    }
    throw new Error("Incomplete coastline");
  };
  const path = [];
  while (index < line.length) {
    x += delta();
    y += delta();
    path.push([x / 1000, y / 1000]);
  }
  return path;
}

const decoded = new WeakMap();
const polygonOf = area => {
  if (!decoded.has(area)) decoded.set(area, area[4].map(decodeCoast));
  return decoded.get(area);
};
const bounds = polygon => {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of polygon[0]) {
    w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y);
  }
  return [w, s, e, n];
};
const feature = coordinates => ({ type: "Polygon", coordinates });
const squareKm = polygon => areaOf(feature(polygon)) / 1e6;
const inBox = (x, y, [w, s, e, n], pad) => x >= w - pad && x <= e + pad && y >= s - pad && y <= n + pad;
function waterIndex(chart) {
  // A point on a simplified shore may fall just outside the detailed
  // polygon. Snap it to the nearest actual edge, never to a label point.
  const entries = chart.flatMap(sea => sea.areas.map(area => ({ sea, area })));
  const cached = new WeakMap();
  const water = sea => {
    if (!cached.has(sea)) {
      const polygons = sea.areas.map(polygonOf);
      cached.set(sea, { key: sea.custom ?? "sea-" + sea.name + sea.side, name: sea.name, side: sea.side, water: true,
        at: sea.at, polygons, size: polygons.reduce((sum, poly) => sum + squareKm(poly), 0) });
    }
    return cached.get(sea);
  };
  return (at, shore = false) => {
    const [x, y] = at;
    const matches = [];
    for (const { sea, area } of entries) {
      if (!inBox(x, y, area, shore ? .25 : .08)) continue;
      const polygon = polygonOf(area);
      if (inside(at, feature(polygon))) return water(sea);
      matches.push({ sea, polygon });
    }
    let distance = (shore ? .25 : .08) ** 2, best;
    const scale = Math.max(.15, Math.cos(y * Math.PI / 180));
    for (const { sea, polygon } of matches) for (const line of polygon) {
      for (let i = 1; i < line.length; i++) {
        const [u, v] = line[i - 1], [a, b] = line[i];
        const dx = (a - u) * scale, dy = b - v;
        const px = (x - u) * scale, py = y - v;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
        const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
        if (d < distance) { distance = d; best = sea; }
      }
    }
    return best ? water(best) : null;
  };
}

const mainSeas = waterIndex(seas);
export const seaAt = at => mainSeas([homeLng(at[0]), at[1]]);
const seaMaps = new WeakMap();
const land = region => region.shapes.map(shape => shape.rings.map(({ xs, ys }) => {
  const ring = xs.map((x, i) => [x, ys[i]]);
  ring.push(ring[0]);
  return ring;
}));
const customSea = (name, polygons, index) => {
  const [w, s, e, n] = bounds(polygons[0]);
  const areas = polygons.map(poly => {
    const row = bounds(poly);
    decoded.set(row, poly);
    return row;
  });
  const center = [(w + e) / 2, (s + n) / 2];
  return { name, at: inside(center, feature(polygons[0])) ? center : polygons[0][0][0],
    custom: "sea-local-" + index, side: name ? "" : String(index + 1), areas };
};
function waterFor(atlas) {
  if (seaMaps.has(atlas)) return seaMaps.get(atlas);
  const fields = atlas.madeFrom?.options?.water;
  const water = (atlas.madeFrom?.regions ?? []).filter(r => fields?.has?.(r.typeId));
  let lookup;
  if (water.length) {
    const entries = [];
    for (const r of water) {
      const geo = r.geometry;
      const parts = geo?.type === "MultiPolygon" ? geo.coordinates : geo?.type === "Polygon" ? [geo.coordinates] : [];
      if (parts[0]?.[0]?.length) entries.push(customSea(r.name || "", parts, entries.length));
    }
    lookup = waterIndex(entries);
  } else if (!atlas.measure.flat && atlas.regions.some(r => /^(?:USA|UKR|RUS|CHN|BRA|FRA)\.\d+_\d+$/.test(r.id))) {
    lookup = mainSeas;
  } else {
    // A fictional map without marked seas has its own connected waters.
    // Do not draw the geography of Earth across a custom scenario.
    const regions = atlas.regions.flatMap(land);
    const entries = [];
    try {
      const frame = [[[-180,-85],[180,-85],[180,85],[-180,85],[-180,-85]]];
      const parts = regions.length ? clip.difference(frame, regions) : [frame];
      for (const part of parts) entries.push(customSea("", [part], entries.length));
    } catch { /* malformed scenario geometry: keep air and land available */ }
    lookup = waterIndex(entries);
  }
  seaMaps.set(atlas, lookup);
  return lookup;
}

// One air area per country, with the largest state-based maps split at
// their main administrative level. Overseas dependencies stay grouped.
// A national overview remains available even on a large federal map.
const divided = new Set(["RUS", "USA", "CAN", "CHN", "IND", "AUS", "BRA", "ARG", "MEX"]);
const charts = new WeakMap();
const edgeId = (a, b) => {
  const key = ([x, y]) => Math.round(x * 1e5) * 2e7 + Math.round(y * 1e5);
  const left = key(a), right = key(b);
  return left < right ? left + "/" + right : right + "/" + left;
};

// Cancel internal boundaries. Unlike a full polygon union this remains
// linear even on a detailed coastline and keeps islands and lakes intact.
function boundary(polygons) {
  if (polygons.length === 1) return polygons[0];
  const edges = new Set();
  for (const polygon of polygons) for (const ring of polygon) {
    for (let i = 1; i < ring.length; i++) {
      const key = edgeId(ring[i - 1], ring[i]);
      if (edges.has(key)) edges.delete(key); else edges.add(key);
    }
  }
  const lines = [];
  for (const polygon of polygons) for (const ring of polygon) {
    let line;
    for (let i = 1; i < ring.length; i++) {
      if (!edges.has(edgeId(ring[i - 1], ring[i]))) { line = null; continue; }
      if (!line) { line = [ring[i - 1]]; lines.push(line); }
      line.push(ring[i]);
    }
  }
  return lines;
}

function prepareLand(area, measure) {
  if (area.polygons) return area;
  area.polygons = area.regions.flatMap(land);
  area.outline = boundary(area.polygons);
  const largest = area.regions.reduce((a, b) => a.areaKm2 > b.areaKm2 ? a : b);
  const middle = [0, 0];
  for (const r of area.regions) {
    const share = r.areaKm2 / (area.size || 1);
    middle[0] += share * r.at[0]; middle[1] += share * r.at[1];
  }
  // Place the badge on actual land, including for concave countries.
  let nearest = Infinity;
  for (const r of area.regions) {
    const distance = kmBetween(...middle, ...r.at, measure);
    if ((r.areaKm2 >= largest.areaKm2 / 8 || r === largest) && distance < nearest) {
      area.at = r.at;
      nearest = distance;
    }
  }
  return area;
}

export function operationalMap({ atlas, sovereignOf, landOf }, countries = false) {
  const owners = atlas.regions.map(r => sovereignOf?.(r.id) || landOf?.(r.id) || "");
  const old = charts.get(atlas)?.[Number(countries)];
  if (old && owners.every((name, i) => name === old.owners[i])) return old;
  const groups = new Map(), aggregate = new Map();
  const water = waterFor(atlas);
  const byIndex = atlas.regions.map((r, i) => {
    const country = owners[i];
    if (!country) return null;
    const iso = /^([A-Z]{3})\.\d+_\d+$/.exec(r.id)?.[1];
    const state = !countries && divided.has(iso) && r.name ? r.name : "";
    const key = "air-" + JSON.stringify([country, state]);
    if (!groups.has(key)) {
      const area = { key, country, name: state, regions: [], size: 0 };
      groups.set(key, area);
      const owner = nameKey(country);
      if (!aggregate.has(owner)) aggregate.set(owner, []);
      aggregate.get(owner).push(area);
    }
    const area = groups.get(key);
    area.regions.push(r);
    area.size += r.areaKm2;
    return area;
  });
  const near = new Map();
  const chart = {
    owners,
    // Preserve the actual region even for a country represented by one
    // overall air zone. A click is never snapped to adjacent land.
    regionAt(lng, lat) {
      const record = atlas.regions[atlas.regionAt(lng, lat)];
      return record ? chart.region(record.id) : null;
    },
    region(id) {
      const index = atlas.indexOf.get(id);
      const area = byIndex[index], record = atlas.regions[index];
      if (!area || !record) return null;
      return { id, index, area: area.key, country: area.country, at: record.at, name: record.name,
        outlines: () => land(record).flat() };
    },
    locate(point, domain) {
      if (domain === "air") {
        const group = byIndex[atlas.regionAt(...point)];
        if (group) return prepareLand(group, atlas.measure);
      }
      return water(point);
    },
    facing(country, domain) {
      const key = nameKey(country), areas = aggregate.get(key) ?? [];
      if (domain === "air") return areas.map(a => prepareLand(a, atlas.measure));
      if (!near.has(key)) {
        const local = new Set();
        for (const a of areas) for (const region of a.regions) {
          if (!(region.coastKm > 0)) continue;
          for (const point of region.coast) {
            const sea = water(point, true);
            if (sea) local.add(sea);
          }
        }
        near.set(key, [...local]);
      }
      return near.get(key);
    },
  };
  if (!charts.has(atlas)) charts.set(atlas, []);
  charts.get(atlas)[Number(countries)] = chart;
  return chart;
}
