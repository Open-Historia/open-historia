/*! Open Historia — ground that fell for being surrounded, closing in on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so if you surround an area and there are no enemy troops in it it
// just fills it in with a nice animation in conqour mode" (the owner,
// 2026-11-15). The engine says what fell so in a turn (runtime/forces/taking.js
// fillSurrounded; world.forces.filled): a region, or the part of one, who lost
// it and who took it. The map has it in its new holder's colour already. Over
// it, for a moment, the colour it had is drawn shrinking to nothing toward its
// middle, with a bright edge going in with it: the ring closing, and the
// conqueror's colour flooding in from it. Each is shown so once.
//
// Pure, and loads in plain Node: ForcesLayers.jsx runs the frames.

import { cornersRing } from "./forcesGroundShapes.js";

// How long it takes to close in, in milliseconds.
export const CLOSE_IN_MS = 1600;

const list = (value) => (Array.isArray(value) ? value : []);

// What is told of one fill, to know it again: when, where, and who took it from whom.
export const fillingKey = (entry) => `${entry?.at ?? ""}|${entry?.region ?? ""}|${entry?.from ?? ""}|${entry?.to ?? ""}|${list(entry?.corners).length}`;

// The shapes of the fills not yet shown: [{ key, from, to, polygons: [[ring...]...], middle: [lng, lat] }].
//   regionOf     (id) => { polygons: [[ring, ...], ...], kx, ky } of a region, or null
//   shown        the keys shown already (a Set): they are left out
export const fillingShapes = (filled, { regionOf, shown = new Set() } = {}) => {
  const out = [];
  for (const entry of list(filled)) {
    const key = fillingKey(entry);
    if (shown.has(key)) continue;
    const region = regionOf(entry.region);
    if (!region) continue;
    let polygons;
    if (entry.whole) polygons = list(region.polygons);
    else {
      const corners = list(entry.corners).filter((corner) => Number.isFinite(corner?.[0]) && Number.isFinite(corner?.[1]));
      if (corners.length === 0) continue;
      // (As the map draws such a shape: its corners, and as far beyond them as the band reached.)
      const km = Number(entry.km) > 0 ? Number(entry.km) : 5;
      polygons = [[corners.length >= 3 ? cornersRing(corners, km, region.kx, region.ky) : ringRound(corners[0], corners[corners.length - 1], km, region.kx, region.ky)]];
    }
    const middle = middleOf(polygons);
    if (!middle) continue;
    out.push({ key, from: String(entry.from ?? ""), to: String(entry.to ?? ""), polygons, middle });
  }
  return out;
};

// A band with no more than two corners, drawn round: a ring of 24 points about the stretch between them.
const ringRound = (a, b, km, kx, ky) => {
  const ring = [];
  for (let step = 0; step <= 24; step += 1) {
    const angle = (step / 24) * 2 * Math.PI;
    const end = step <= 12 ? b : a;
    ring.push([end[0] + (km * Math.cos(angle)) / kx, end[1] + (km * Math.sin(angle)) / ky]);
  }
  ring.push([ring[0][0], ring[0][1]]);
  return ring;
};

// The middle of some shapes: the mean of the points of their outer rings, or null.
export const middleOf = (polygons) => {
  let x = 0;
  let y = 0;
  let count = 0;
  for (const polygon of list(polygons)) {
    for (const [lng, lat] of list(polygon?.[0])) {
      x += lng;
      y += lat;
      count += 1;
    }
  }
  return count > 0 ? [x / count, y / count] : null;
};

// How far in it has closed at a moment of the animation (0 at its start, 1 at its end): slow, quick, slow.
export const closedAt = (elapsed, duration = CLOSE_IN_MS) => {
  const share = Math.max(0, Math.min(1, elapsed / Math.max(1, duration)));
  return share * share * (3 - 2 * share);
};

// The features of a moment: each fill's shapes drawn toward their middle by `closed` (0 as they were, 1 nothing),
// in the colour it had, with its edge.
//   colourOf   (name) => the colour a holder's land is drawn in; rimOf, the colour of the edge going in
export const fillingFeatures = (shapes, closed, { colourOf, rimOf }) => {
  const features = [];
  const keep = 1 - closed;
  if (!(keep > 0.002)) return { type: "FeatureCollection", features };
  for (const shape of shapes) {
    const [mx, my] = shape.middle;
    const polygons = shape.polygons.map((polygon) => polygon.map((ring) => ring.map(([lng, lat]) => [mx + (lng - mx) * keep, my + (lat - my) * keep])));
    for (const coordinates of polygons) {
      features.push({ type: "Feature", geometry: { type: "Polygon", coordinates }, properties: { key: shape.key, rgb: colourOf(shape.from), rim: rimOf(shape.to), fade: Math.min(1, keep * 1.4) } });
    }
  }
  return { type: "FeatureCollection", features };
};
