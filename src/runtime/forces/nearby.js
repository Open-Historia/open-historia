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
// all that are, and few that are not: square by square, from the south-west,
// and in each in the order of the run's own list, the same on every machine.
//
// Only a globe drawn as it is (or a flat sheet) is filed so: a world projection
// measures its kilometres its own way (globe.js metric), and is asked of region
// by region as before (null here).
//
// Pure, and runs in bare node.

import { KM_PER_DEGREE, cosineOfDegrees, homeLng, unwrapLng } from "./globe.js";
import { nameKey } from "./parties.js";

export const SQUARE_DEGREES = 0.25;

// The formations filed by square: { near(lng, lat, km) => [troop...] }, or null where the map is measured its own way.
//   troops    the run's formations, each with lng, lat and `at`, its place in the run's list
//   keep      (troop) => whether it is filed (one gone, or at sea, is not)
//   was       what a checkpoint of a run kept of a filing (`kept`): the same squares, not filed again
export const fileNearby = (troops, measure, keep = () => true, was = null) => {
  if (measure?.metric) return null;
  const sheet = sheetOf(measure, was);
  if (!was) for (const troop of troops) if (keep(troop)) sheet.add(troop);
  return { near: sheet.near, nearWhere: sheet.nearWhere, anyWhere: sheet.anyWhere, kept: sheet.kept };
};

// A country's enemies on the ground as the run stands now: a name for the view of them (nearWhere), the same while
// the run's relations and incursions are (run.incursionStamp), and changed when either is.
const relationsSeen = new WeakMap();
let relationsCounted = 0;
export const foeViewOf = (run, owner) => {
  let id = relationsSeen.get(run.relations);
  if (id === undefined) {
    relationsCounted += 1;
    id = relationsCounted;
    relationsSeen.set(run.relations, id);
  }
  return `${nameKey(owner)}\u0000${id}\u0000${typeof run.incursionStamp === "function" ? run.incursionStamp() : 0}`;
};
// The formations the run files (run.nearby) that are near a place and of a country hostile to `owner` (as near
// gives them, the rest left out: those gone or broken since they were filed are the caller's to pass over). A front
// asks of its every formation who of the enemy is near it, and most of those near are its own side's.
// (Whether each country is the enemy, asked once a view: a square of a base holds hundreds of one country's.)
const foeKeys = new Map();
const foeTest = (run, owner, view) => {
  const { relations } = run;
  let known = foeKeys.get(view);
  if (!known) {
    if (foeKeys.size >= 4096) foeKeys.clear();
    known = new Map();
    foeKeys.set(view, known);
  }
  return (other) => {
    let foe = known.get(other.key);
    if (foe === undefined) {
      foe = relations.hostile(owner, other.owner);
      known.set(other.key, foe);
    }
    return foe;
  };
};
export const foesNear = (run, owner, lng, lat, km) => {
  const view = foeViewOf(run, owner);
  return run.nearby.nearWhere(lng, lat, km, view, foeTest(run, owner, view));
};
// Whether any of foesNear passes `test`, asked no further than the first that does.
export const anyFoeNear = (run, owner, lng, lat, km, test) => {
  const view = foeViewOf(run, owner);
  return run.nearby.anyWhere(lng, lat, km, view, foeTest(run, owner, view), test);
};

// Every formation of the run of a country hostile to `owner`, in the order of the run's list (those gone or at sea
// with them: the caller's to pass over), kept while the run's list, relations and incursions are as they were. An
// attack's every order asked it of the whole list.
const foeLists = new WeakMap();
export const foeTroopsOf = (run, owner) => {
  let kept = foeLists.get(run.troops);
  if (!kept || kept.count !== run.troops.length) {
    kept = { count: run.troops.length, views: new Map() };
    foeLists.set(run.troops, kept);
  }
  const view = foeViewOf(run, owner);
  let found = kept.views.get(view);
  if (!found) {
    found = run.troops.filter((other) => run.relations.hostile(owner, other.owner));
    kept.views.set(view, found);
  }
  return found;
};

// The fewest kilometres a degree of a world projection measured its own way (globe.js metric) is anywhere on it:
// across (its table of kilometres a degree east), and up (its table of kilometres up the map's height, which a degree
// of latitude never climbs less of). null where its tables say nothing that can be gone by.
const leastOfMetric = (metric) => {
  let across = Infinity;
  for (const km of metric.kx) if (km > 0 && km < across) across = km;
  let up = Infinity;
  for (let row = 0; row + 1 < metric.m.length; row += 1) {
    const km = (metric.m[row + 1] - metric.m[row]) / metric.step;
    if (km > 0 && km < up) up = km;
  }
  return Number.isFinite(across) && Number.isFinite(up) ? { across, up } : null;
};

// A sheet of squares that things standing on the map (each with lng and lat) are filed on one at a time:
// { add(thing), near(lng, lat, km) => [thing...] }, the things filed in every square that comes within that distance
// of the place, in the order they were filed square by square. It files on any map: a world projection measured its
// own way by the fewest kilometres a degree of it is anywhere (and where even that cannot be told, everything filed
// is near everything).
// (`was`: what a checkpoint kept of one, `kept`, to go on from. `degrees`: the side of its squares, SQUARE_DEGREES but
// for a sheet asked only of a few hundred metres round a place: what it gives of a place is everything within the
// distance asked, whatever the squares.)
export const sheetOf = (measure, was = null, degrees = SQUARE_DEGREES) => {
  const COLUMNS = Math.round(360 / degrees);
  const flat = Boolean(measure?.flat);
  const metric = measure?.metric ? leastOfMetric(measure.metric) : null;
  const all = was?.all ?? [];
  if (measure?.metric && !metric) {
    return {
      add: (thing) => {
        if (Number.isFinite(thing?.lng) && Number.isFinite(thing?.lat)) all.push(thing);
      },
      near: () => all,
      nearWhere: (lng, lat, km, view, keep) => all.filter(keep),
      addSpan: null,
      anyWhere: (lng, lat, km, view, keep, test) => all.some((thing) => keep(thing) && test(thing)),
      kept: () => ({ all, squares: null }),
    };
  }
  const perDegree = flat ? (measure.scale > 0 ? measure.scale : KM_PER_DEGREE) : KM_PER_DEGREE * (measure?.factor > 0 ? measure.factor : 1);
  const rowOf = (lat) => Math.floor(lat / degrees);
  const columnOf = (lng) => Math.floor((flat ? lng : homeLng(lng)) / degrees);
  const squares = was?.squares ?? new Map();
  // (Views of the squares: each square's things that `keep` keeps, by the name of the view, found the first time a
  // square is asked of in it and let go when anything more is filed. nearWhere)
  const views = new Map();
  const add = (thing) => {
    if (!Number.isFinite(thing?.lng) || !Number.isFinite(thing?.lat)) return;
    const key = rowOf(thing.lat) * 4 * COLUMNS + columnOf(thing.lng);
    const here = squares.get(key);
    if (here) here.push(thing);
    else squares.set(key, [thing]);
    if (views.size > 0) views.clear();
  };
  // The squares that come within `km` of a place, each as `visit(key)` (nearWhere, near), until one returns true.
  const eachSquare = (lng, lat, km, visit) => {
    const padY = metric ? km / metric.up : km / perDegree;
    // (East and west as far as the distance goes at the box's edge nearest a pole, where a degree is shortest.)
    const poleward = Math.min(89.9, Math.abs(lat) + padY);
    const padX = flat ? padY : metric ? km / metric.across : km / (Math.max(0.05, cosineOfDegrees(poleward)) * perDegree);
    const firstRow = rowOf(lat - padY);
    const lastRow = rowOf(lat + padY);
    const whole = !flat && 2 * padX >= 360;
    const firstColumn = whole ? 0 : columnOf(lng - padX);
    const span = whole ? COLUMNS - 1 : Math.min(COLUMNS - 1, Math.floor((flat ? lng + padX : lng + padX) / degrees) - Math.floor((lng - padX) / degrees));
    for (let row = firstRow; row <= lastRow; row += 1) {
      for (let step = 0; step <= span; step += 1) {
        let column = firstColumn + step;
        if (!flat) column = ((column + COLUMNS / 2) % COLUMNS + COLUMNS) % COLUMNS - COLUMNS / 2;
        if (visit(row * 4 * COLUMNS + column) === true) return true;
      }
    }
    return false;
  };
  const near = (lng, lat, km) => {
    const found = [];
    eachSquare(lng, lat, km, (key) => {
      const here = squares.get(key);
      if (here) for (const thing of here) found.push(thing);
    });
    return found;
  };
  // Of those near gives, only those `keep` keeps (in the same order): `view` names what it keeps, and each square's
  // are kept under that name until anything more is filed. For asking again and again after the few of a crowd that
  // matter (a country's enemies among a base's hundreds of its own: lines.js foesNear), with `keep` the same for the
  // same view.
  const viewOf = (view) => {
    let kept = views.get(view);
    if (!kept) {
      kept = new Map();
      views.set(view, kept);
    }
    return kept;
  };
  const keptIn = (kept, key, keep) => {
    let here = kept.get(key);
    if (here === undefined) {
      const all = squares.get(key);
      here = all ? all.filter(keep) : null;
      if (here && here.length === 0) here = null;
      kept.set(key, here);
    }
    return here;
  };
  const nearWhere = (lng, lat, km, view, keep) => {
    const kept = viewOf(view);
    const found = [];
    eachSquare(lng, lat, km, (key) => {
      const here = keptIn(kept, key, keep);
      if (here) for (const thing of here) found.push(thing);
    });
    return found;
  };
  // Whether any of those nearWhere gives passes `test`: asked of them square by square, and no further once one does.
  const anyWhere = (lng, lat, km, view, keep, test) => {
    const kept = viewOf(view);
    return eachSquare(lng, lat, km, (key) => {
      const here = keptIn(kept, key, keep);
      if (here) for (const thing of here) if (test(thing)) return true;
      return false;
    });
  };
  // A thing that lies along the way between two places (a line between two formations: no longer than a few hundred
  // kilometres), filed in every square of the box round both: near gives it of any place within the distance of any
  // point of that way.
  const addSpan = (thing, lngA, latA, lngB, latB) => {
    if (![lngA, latA, lngB, latB].every(Number.isFinite)) return;
    const west = flat ? lngA : homeLng(lngA);
    const east = flat ? lngB : unwrapLng(lngB, west);
    const firstColumn = Math.floor(Math.min(west, east) / degrees);
    const lastColumn = Math.floor(Math.max(west, east) / degrees);
    for (let row = rowOf(Math.min(latA, latB)); row <= rowOf(Math.max(latA, latB)); row += 1) {
      for (let at = firstColumn; at <= lastColumn; at += 1) {
        const column = flat ? at : ((at + COLUMNS / 2) % COLUMNS + COLUMNS) % COLUMNS - COLUMNS / 2;
        const key = row * 4 * COLUMNS + column;
        const here = squares.get(key);
        if (here) here.push(thing);
        else squares.set(key, [thing]);
      }
    }
    if (views.size > 0) views.clear();
  };
  return { add, addSpan, near, nearWhere, anyWhere, kept: () => ({ all, squares }) };
};
