/*! Open Historia — which projection the map is on, asked at any moment © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The only place the game asks MapLibre for its projection.
//
// A map has no style while its graphics context is lost (the browser takes it
// back when memory runs short, a driver restarts, or a phone sleeps, and gives
// it again a moment later) and after it is removed, and MapLibre's own
// getProjection() throws then. The game asks as it draws, where a throw takes
// the whole world view down for good, over something that mends itself. So
// while the map cannot say, it is on the projection it was last seen on.

const lastSeen = new WeakMap();

// "mercator", "globe", …; "" for a map that has never said.
export const projectionOf = (map) => {
  const key = map?.getMap?.() ?? map;
  if (!key) return "";
  try {
    const type = map.getProjection?.()?.type;
    if (type) lastSeen.set(key, type);
  } catch { /* no style: what it was last seen on */ }
  return lastSeen.get(key) ?? "";
};
