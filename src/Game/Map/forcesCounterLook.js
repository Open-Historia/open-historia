/*! Open Historia — how the forces' counters look on a map, wherever they are drawn © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run the tests: node --test src/Game/Map/forcesCounterLook.test.js
//
// One look for the forces engine's counters: the game's map draws them with MapLibre (ForcesLayers.jsx, SeaAirMarks.jsx)
// and the Workshop's War workspace draws the forces a game begins with on its OpenLayers map (Editor/warPreviewLayers.js).
// Both read their sizes, colours and the distances they are shown from here, so the preview is what the game shows.
//
// Sizes are in px by the MapLibre zoom (512 px tiles): the Workshop's map counts its zoom by 256 px tiles, one more.
// Pure, and loads in plain Node.

export const COUNTER_ACCENT = "#2bc1f3";
export const COUNTER_EDGE = "#ffffff";
export const COUNTER_FIGHTING = "#ffd24a";
export const COUNTER_DRY = "#ff6b6b";
export const SEA_AIR_EDGE = "rgba(5, 8, 13, 0.92)";
export const WING_EDGE = "#d4d4d8";

// [zoom, px, px for one with a name of its own] — a formation's counter, a fleet's, the rampart round one dug in, and
// the ring one of the player's own wears for its mode.
export const TROOP_RADII = Object.freeze([[2.5, 2, 2.6], [4.75, 3.1, 4.2], [7, 5.6, 7.2], [10, 9, 11]]);
export const FLEET_RADII = Object.freeze([[2.5, 3.4, 4], [4.75, 4.7, 5.8], [7, 7.2, 8.8], [10, 10.6, 12.6]]);
export const RING_RADII = Object.freeze([[2.5, 3.6, 4.4], [4.75, 5.2, 6.4], [7, 8.6, 10.4], [10, 12.8, 15]]);
export const MODE_RADII = Object.freeze([[2.5, 2.9, 3.5], [4.75, 4.3, 5.4], [7, 7.2, 8.8], [10, 11, 13]]);
// [zoom, px] — a base's mark (the formations of one country stationed together, as one).
export const BASE_RADII = Object.freeze([[2.5, 3.5], [5.5, 8]]);
// [zoom, px, px for each root of its count, px at most] — an army's mark in the field, larger the more it holds.
export const ARMY_RADII = Object.freeze([[0, 3, 0.6, 7], [5.5, 6, 0.9, 13]]);
// [zoom, px] — the wings' counter at their field or carrier.
export const WING_RADII = Object.freeze([[3, 4], [7, 8]]);

// From how close in each is shown, on the map at large (MapLibre zoom).
export const COUNTER_ZOOMS = Object.freeze({
  troop: 5.5,
  kind: 8,
  base: 2.6,
  baseCount: 4,
  armyCount: 2,
  seaAir: 2.6,
  wingCount: 3.5,
});

// A size by zoom, as a MapLibre expression: `named` reads the feature's own `named`.
export const zoomRadius = (stops) => ["interpolate", ["linear"], ["zoom"], ...stops.flatMap(([zoom, plain, named]) => [zoom, named === undefined ? plain : ["case", ["get", "named"], named, plain]])];

// The same size at a zoom, for a map that draws it itself (Workshop): straight between the stops, held at the ends.
export const radiusAt = (stops, zoom, named = false) => {
  const pick = (stop) => (named && stop[2] !== undefined ? stop[2] : stop[1]);
  if (!(zoom > stops[0][0])) return pick(stops[0]);
  for (let at = 1; at < stops.length; at += 1) {
    if (zoom <= stops[at][0]) {
      const [low, high] = [stops[at - 1], stops[at]];
      const share = (zoom - low[0]) / (high[0] - low[0]);
      return pick(low) + (pick(high) - pick(low)) * share;
    }
  }
  return pick(stops[stops.length - 1]);
};

// An army's mark: as a MapLibre expression, and at a zoom for a count.
const armyAt = ([zoom, base, perRoot, most]) => [zoom, ["min", most, ["+", base, ["*", perRoot, ["sqrt", ["get", "count"]]]]]];
export const armyRadius = (stops = ARMY_RADII) => ["interpolate", ["linear"], ["zoom"], ...stops.flatMap(armyAt)];
export const armyRadiusAt = (zoom, count, stops = ARMY_RADII) => radiusAt(stops.map(([at, base, perRoot, most]) => [at, Math.min(most, base + perRoot * Math.sqrt(Math.max(0, Number(count) || 0)))]), zoom);

// A counter worn down fades (strength 0 to 60: half to nearly whole).
export const strengthOpacity = (strength) => {
  const value = Number(strength);
  if (!(value > 0)) return 0.5;
  return value >= 60 ? 0.95 : 0.5 + (0.45 * value) / 60;
};
