/*! Open Historia — forces: the ground tree's flat world, every square of it its true size © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The ground tree (bintree.js) lays its triangles over a flat world in which
// every piece has its true area: a cylindrical equal-area projection, true to
// shape along the 30th parallels north and south (Behrmann's). So a triangle's
// area, counted in the finest triangles of the tree, is its area on the
// globe, and the shares of a region each holder has are true shares of it.
//
//   x   east from the 180th meridian, R cos 30° times the longitude
//   y   north from the south pole, R sin(latitude) / cos 30°, the equator half way
//
// in whole units of UNIT_KM (about 0.44 m), so that the corners of the tree's
// triangles are whole numbers, the same on every machine. The world is five
// squares across and two up, each SIDE units on a side: the strip past the
// 180th meridian on the east (a fifth of a turn) is nobody's (bintree.js VOID).
//
// The sine is the globe's own series (globe.js): + - * / and the square root only.
//
// Pure, the same on every machine, and runs in bare node.

import { arcTan2, cosineOfDegrees, sineOfDegrees } from "../globe.js";

export const EARTH_KM = 6371.0088;
const PI = 3.141592653589793;
const RAD = PI / 180;
// The cosine of the parallel the flat world is true to shape along (30°): the square root of three, halved.
export const COS_TRUE = Math.sqrt(3) / 2;
// The squares of the flat world: so many across and up, each SIDE units on a side (2 to the 24th).
export const COLS = 5;
export const ROWS = 2;
export const SIDE = 16777216;
// A square's side in kilometres (half the world's height), and a unit's.
export const SIDE_KM = EARTH_KM / COS_TRUE;
export const UNIT_KM = SIDE_KM / SIDE;
// Units to a degree of longitude, and in a whole turn of the world.
const X_PER_DEGREE = (EARTH_KM * COS_TRUE * RAD) / UNIT_KM;
export const X_TURN = 360 * X_PER_DEGREE;
export const X_MOST = COLS * SIDE;
export const Y_MOST = ROWS * SIDE;

// A place on the flat world, in units: [x, y]. The longitude as given (one past 180 lies past X_TURN).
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
