/*! Open Historia — the forces engine's counters drawn apart where they would cover one another © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so troops cant be stacked on top of each other and they do the golden spiral thing that the other things
// do" (the owner, 2026-11-26). The engine keeps formations off one another's places (runtime/forces/tasks.js
// standApart, muster.js stationPlace), but they stand a few kilometres apart, and from any distance a base of a
// hundred formations, or a line of them, is still one heap of counters on the screen. So the map draws them apart:
// a counter that would cover one drawn already is drawn instead at the first place free of the golden spiral round
// where it stands (runtime/forces/globe.js spiralStep: the one spiral the engine spreads formations on, and the
// story's units and markers too), a counter's breadth a step. It is worked out for the zoom the map is seen at, so
// as the map is zoomed in, and the formations' own places draw apart on the screen, the spirals close in until each
// counter stands where its formation does.
//
//   counterSpacingAt(zoom)          how far apart two counters' middles are drawn at least, in px
//   fanPlaces(features, zoom)       Map id -> [lng, lat] of the counters drawn somewhere other than where they stand
//   fannedTroops(collection, ...)   the counters, each where it is drawn
//   setDrawnPlaces / drawnPlaceOf   where each counter is drawn now, for the war room to pick it out where it is seen
//
// Pure (but for the last two), and runs in bare node.

import { spiralStep } from "../../runtime/forces/globe.js";

const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
const NONE = new Map();
// How many px wide the map draws the whole world at zoom 0 (MapLibre's tiles).
const WORLD_PX = 512;
const RAD = Math.PI / 180;
const MOST_LAT = 85.0511287798066;
// The ring round a counter (ForcesLayers.jsx TROOP_RING_RADIUS, of one with no name of its own), in px, by zoom: two
// counters are drawn no nearer than its breadth and a px.
const RING_STOPS = [[2.5, 3.6], [4.75, 5.2], [7, 8.6], [10, 12.8]];
const GAP_PX = 1;
// Two counters closer than this share of the spacing cover one another.
const COVER_SHARE = 0.9;
// The most places of the spiral a counter is looked for a free one at.
const STEPS_MOST = 4096;

export const counterSpacingAt = (zoom) => {
  const z = Number(zoom) || 0;
  let ring = RING_STOPS[0][1];
  if (z >= RING_STOPS[RING_STOPS.length - 1][0]) ring = RING_STOPS[RING_STOPS.length - 1][1];
  else {
    for (let at = 1; at < RING_STOPS.length; at += 1) {
      const [z0, r0] = RING_STOPS[at - 1];
      const [z1, r1] = RING_STOPS[at];
      if (z <= z1) {
        ring = z <= z0 ? r0 : r0 + ((r1 - r0) * (z - z0)) / (z1 - z0);
        break;
      }
    }
  }
  return 2 * ring + GAP_PX;
};

// A place on the map as px of the whole world drawn at a zoom (Web Mercator, as MapLibre draws it), and back.
const xOf = (lng, size) => ((lng + 180) / 360) * size;
const yOf = (lat, size) => {
  const clamped = Math.max(-MOST_LAT, Math.min(MOST_LAT, lat));
  return (0.5 - Math.log(Math.tan(Math.PI / 4 + (clamped * RAD) / 2)) / (2 * Math.PI)) * size;
};
const lngOf = (x, size) => (x / size) * 360 - 180;
const latOf = (y, size) => (2 * Math.atan(Math.exp((0.5 - y / size) * 2 * Math.PI)) - Math.PI / 2) / RAD;

// Where each counter that would cover another is drawn instead, at a zoom: the counters are laid down in the order
// given, each where its formation stands where that covers none laid down before it, else at the first place of
// the golden spiral round there that covers none, a spacing a step. (Those that stand together share where the
// spiral has got to, so a base of hundreds on one place is laid down in one turn of it, not each from its start.)
//   features   the counters (formationFeatures): each with properties.id and a Point
//   spacing    px between two counters' middles (counterSpacingAt's, left out)
export const fanPlaces = (features, zoom, { spacing = counterSpacingAt(zoom) } = {}) => {
  const list = Array.isArray(features) ? features : [];
  if (list.length < 2 || !(spacing > 0)) return NONE;
  const size = WORLD_PX * 2 ** (Number(zoom) || 0);
  const cover = spacing * COVER_SHARE;
  const coverSquared = cover * cover;
  const laid = new Map();
  const keyOf = (column, row) => column * 1048576 + row;
  const lay = (x, y) => {
    const key = keyOf(Math.floor(x / spacing), Math.floor(y / spacing));
    const here = laid.get(key);
    if (here) here.push(x, y);
    else laid.set(key, [x, y]);
  };
  const free = (x, y) => {
    const column = Math.floor(x / spacing);
    const row = Math.floor(y / spacing);
    for (let across = -1; across <= 1; across += 1) {
      for (let up = -1; up <= 1; up += 1) {
        const here = laid.get(keyOf(column + across, row + up));
        if (!here) continue;
        for (let at = 0; at < here.length; at += 2) {
          const dx = here[at] - x;
          const dy = here[at + 1] - y;
          if (dx * dx + dy * dy < coverSquared) return false;
        }
      }
    }
    return true;
  };
  // Where the spiral round each place has got to: by the square of a spacing the place lies in.
  const reached = new Map();
  const places = new Map();
  for (const feature of list) {
    const id = feature?.properties?.id;
    const coordinates = feature?.geometry?.coordinates;
    if (id === undefined || !Array.isArray(coordinates) || !Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])) continue;
    const x = xOf(coordinates[0], size);
    const y = yOf(coordinates[1], size);
    if (free(x, y)) {
      lay(x, y);
      continue;
    }
    const near = keyOf(Math.floor(x / spacing), Math.floor(y / spacing));
    let step = reached.get(near) ?? 1;
    let px = x;
    let py = y;
    for (let tries = 0; tries < STEPS_MOST; tries += 1, step += 1) {
      const [east, north] = spiralStep(step);
      px = x + east * spacing;
      py = y - north * spacing;
      if (free(px, py)) break;
    }
    reached.set(near, step + 1);
    lay(px, py);
    places.set(id, [lngOf(px, size), latOf(py, size)]);
  }
  return places;
};

// The counters, each where it is drawn: those fanPlaces moves, at their places, and the rest as they are.
export const fannedTroops = (collection, places) => {
  const features = Array.isArray(collection?.features) ? collection.features : null;
  if (!features) return collection ?? EMPTY;
  if (!places || places.size === 0) return collection;
  return {
    type: "FeatureCollection",
    features: features.map((feature) => {
      const place = places.get(feature?.properties?.id);
      return place ? { ...feature, geometry: { type: "Point", coordinates: place } } : feature;
    }),
  };
};

// Where each counter is drawn now (fanPlaces's, for the troops the map shows), so that the war room picks out the
// counter the player sees: Map/ForcesTools.jsx.
let drawn = NONE;
export const setDrawnPlaces = (places) => {
  drawn = places instanceof Map ? places : NONE;
};
export const drawnPlaceOf = (id) => drawn.get(id) ?? null;
