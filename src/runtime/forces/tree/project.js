/*! Open Historia — forces: the ground tree's flat world, every square of it its true size © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The ground tree (bintree.rs) lays its triangles over a flat world in which
// every piece has its true area: a cylindrical equal-area projection. So a
// triangle's area, counted in the finest triangles of the tree, is its area on
// the globe, and the shares of a region each holder has are true shares of it.
//
//   x   east from the 180th meridian, R cos φ0 times the longitude
//   y   north from the south pole, R sin(latitude) / cos φ0, the equator half way
//
// in whole units of UNIT_KM (about 0.43 m), so that the corners of the tree's
// triangles are whole numbers, the same on every machine. The world is five
// squares across and two up, each SIDE units on a side, and it fills them
// exactly: true to shape along the parallels φ0 north and south whose cosine
// squared is 5 / 2π (26.8°), a turn of the world is five squares and pole to
// pole is two. So the 180th meridian is the squares' own edge on both sides,
// the tree's triangles meet across it as they meet anywhere (bintree.rs), and
// a region across it is one piece of ground.
//
// The sine is the globe's own series (globe.js): + - * / and the square root only.
//
// Pure, the same on every machine, and runs in bare node.

import { KM_PER_DEGREE, arcTan2, cosineOfDegrees, sineOfDegrees } from "../globe.js";

export const EARTH_KM = 6371.0088;
const PI = 3.141592653589793;
const RAD = PI / 180;
// The cosine of the parallel the flat world is true to shape along (26.8°): that whose square is 5 / 2π.
export const COS_TRUE = Math.sqrt(5 / (2 * PI));
// The squares of the flat world: so many across and up, each SIDE units on a side (2 to the 24th).
export const COLS = 5;
export const ROWS = 2;
export const SIDE = 16777216;
// A square's side in kilometres (half the world's height), and a unit's.
export const SIDE_KM = EARTH_KM / COS_TRUE;
export const UNIT_KM = SIDE_KM / SIDE;
// The world's width (a whole turn) and height in units, and units to a degree of longitude.
export const X_MOST = COLS * SIDE;
export const Y_MOST = ROWS * SIDE;
export const X_TURN = X_MOST;
const X_PER_DEGREE = X_MOST / 360;

// A place on the flat world, in units: [x, y]. The longitude as given (one past 180 lies past X_TURN, a turn on).
export const toX = (lng) => (lng + 180) * X_PER_DEGREE;
export const toY = (lat) => ((EARTH_KM * sineOfDegrees(lat)) / COS_TRUE + SIDE_KM) / UNIT_KM;
// ...and back.
export const toLng = (x) => x / X_PER_DEGREE - 180;
export const toLat = (y) => {
  const s = ((y * UNIT_KM - SIDE_KM) * COS_TRUE) / EARTH_KM;
  const sine = s > 1 ? 1 : s < -1 ? -1 : s;
  return arcTan2(sine, Math.sqrt(1 - sine * sine)) / RAD;
};
// Kilometres on the ground to a unit east and to a unit north, at a latitude: [across, up]. Their product is the
// unit's area, UNIT_KM squared, everywhere.
export const kmPerUnitAt = (lat) => {
  const cosine = Math.max(1e-3, cosineOfDegrees(lat));
  return [(UNIT_KM * cosine) / COS_TRUE, (UNIT_KM * COS_TRUE) / cosine];
};
// The same as the map measures kilometres (globe.js measureOf, kmBetween): on a world projection with a scale line,
// the globe's times its factor; on a flat sheet, `scale` kilometres a degree across it and a degree up its own height
// (globe.js planeY, whose rise is the secant of the latitude). What the engine paints and measures on the tree is
// sized by: a brush so many kilometres broad is as broad as every other distance the engine takes on that map.
export const kmPerUnitOn = (measure, lat) => {
  if (measure?.flat) {
    const scale = Number(measure.scale) > 0 ? Number(measure.scale) : KM_PER_DEGREE;
    const cosine = Math.max(1e-3, cosineOfDegrees(lat));
    return [scale / X_PER_DEGREE, (scale * COS_TRUE * UNIT_KM) / (EARTH_KM * RAD * cosine * cosine)];
  }
  const [across, up] = kmPerUnitAt(lat);
  const factor = Number(measure?.factor) > 0 ? Number(measure.factor) : 1;
  return factor === 1 ? [across, up] : [across * factor, up * factor];
};
