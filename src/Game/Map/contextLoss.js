/*! Open Historia — the map's ground after a lost graphics context © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// With 3D Terrain on, MapLibre draws the ground of each terrain tile into a
// texture and keeps it with the tile. A lost graphics context takes those
// textures with it, but the terrain keeps them: when the context comes back it
// is made anew, and the old one's textures go into the NEW painter's pool of
// textures to use again. The ground was then drawn into, and from, textures
// that are not there: black, or pieces of one place on another, until the map
// was made again.
//
// So the terrain gives them up as the context is lost, while the painter they
// were made with is still the map's own; it takes them with it when it goes.
// (MapLibre's own _contextLost would be the place. Should an upgrade do it
// there, this does nothing: contextLoss.test.js says so.)
export const dropGroundWithContext = (map) => {
  const drop = () => map.terrain?.tileManager?.releaseAllRTT?.();
  map.on("webglcontextlost", drop);
  return () => map.off("webglcontextlost", drop);
};
