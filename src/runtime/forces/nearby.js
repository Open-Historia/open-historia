/*! Open Historia — forces: the formations near a place, found by a sheet of squares © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so there are 4 times the troops again" (the owner, 2026-11-26). Every
// day the engine asks, for each formation, who stands near it: whom it links to
// in a line (lines.js), which enemy is nearest a place (lines.js enemyNearShape),
// who it is in contact with (march.js), how crowded its own side is (taking.js).
// It asked region by region: every formation of every region whose box came
// near the place, and a region of a base holds hundreds, most of them far from
// the place asked of. With armies sixteen times what they first were, that was
// most of what a commander's look at a war cost.
//
// Here the map is a sheet of squares, SQUARE_DEGREES a side, and each formation
// is kept in the square it stands in when the day's formations are filed (run.js
// index, with run.byRegion). Asked of a place and a distance, it gives every
// formation filed in a square that comes within that distance of the place:
// all that are, and few that are not. In the order of the run's own list, as
// the regions gave them, so that what is decided of them is decided the same.
//
// Only a globe drawn as it is (or a flat sheet) is filed so: a world projection
// measures its kilometres its own way (globe.js metric), and is asked of region
// by region as before (null here).
//
// Pure, and runs in bare node.

import { KM_PER_DEGREE, cosineOfDegrees, homeLng } from "./globe.js";

export const SQUARE_DEGREES = 0.25;
const COLUMNS = Math.round(360 / SQUARE_DEGREES);

// The formations filed by square: { near(lng, lat, km) => [troop...] }, or null where the map is measured its own way.
//   troops    the run's formations, each with lng, lat and `at`, its place in the run's list
//   keep      (troop) => whether it is filed (one gone, or at sea, is not)
export const fileNearby = (troops, measure, keep = () => true) => {
  if (measure?.metric) return null;
  const flat = Boolean(measure?.flat);
  const perDegree = flat ? (measure.scale > 0 ? measure.scale : KM_PER_DEGREE) : KM_PER_DEGREE * (measure?.factor > 0 ? measure.factor : 1);
  const rowOf = (lat) => Math.floor(lat / SQUARE_DEGREES);
  const columnOf = (lng) => Math.floor((flat ? lng : homeLng(lng)) / SQUARE_DEGREES);
  const squares = new Map();
  for (const troop of troops) {
    if (!keep(troop) || !Number.isFinite(troop.lng) || !Number.isFinite(troop.lat)) continue;
    const key = rowOf(troop.lat) * 4 * COLUMNS + columnOf(troop.lng);
    const here = squares.get(key);
    if (here) here.push(troop);
    else squares.set(key, [troop]);
  }
  const near = (lng, lat, km) => {
    const padY = km / perDegree;
    // (East and west as far as the distance goes at the box's edge nearest a pole, where a degree is shortest.)
    const poleward = Math.min(89.9, Math.abs(lat) + padY);
    const padX = flat ? padY : km / (Math.max(0.05, cosineOfDegrees(poleward)) * perDegree);
    const found = [];
    const firstRow = rowOf(lat - padY);
    const lastRow = rowOf(lat + padY);
    const whole = !flat && 2 * padX >= 360;
    const firstColumn = whole ? 0 : columnOf(lng - padX);
    const span = whole ? COLUMNS - 1 : Math.min(COLUMNS - 1, Math.floor((flat ? lng + padX : lng + padX) / SQUARE_DEGREES) - Math.floor((lng - padX) / SQUARE_DEGREES));
    for (let row = firstRow; row <= lastRow; row += 1) {
      for (let step = 0; step <= span; step += 1) {
        let column = firstColumn + step;
        if (!flat) column = ((column + COLUMNS / 2) % COLUMNS + COLUMNS) % COLUMNS - COLUMNS / 2;
        const here = squares.get(row * 4 * COLUMNS + column);
        if (here) for (const troop of here) found.push(troop);
      }
    }
    // (In the run's own order, whatever square each came from.)
    return found.length > 1 ? found.sort((one, other) => one.at - other.at) : found;
  };
  return { near };
};
