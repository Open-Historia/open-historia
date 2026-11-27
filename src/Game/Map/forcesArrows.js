/*! Open Historia — the forces engine's formations on the map: the ways they came, as arrows © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so the arrows from the old war engine that show the path that
// troops have taken are put into the new war engine" (the owner, 2026-11-26).
// These are those arrows, drawn the old engine's way by the old engine's own
// geometry (frontGeometry.js): behind each formation an arrow in its
// country's colour, raised off the map, along the way it came over the last
// few days, thin where it walked longest ago and widening to a head where it
// stands, with a faint line along what it walked before. Formations of a
// country going one way together share one broader arrow, and the further off
// the map is seen from, the more of them share it, so an army of hundreds is a
// handful of broad arrows from far off and each column's own from close in. A
// formation falling back has no way drawn while it falls back.
//
// What it is drawn from is the way each formation went in the last run, as
// the world keeps it (runtime/forces/tracks.js). The old engine measured in a
// battlefield's cells; this lays the world out on a sheet of the same kind, a
// unit FORCES_ARROW_CELL degrees of longitude wide and as high as the map draws
// it (Web Mercator), so a width or a reach in px on the screen is so many units
// at a zoom as it was so many cells. A way that crosses the date line goes on
// past it, and a country's ways are laid out on one copy of the world round
// where its formations are, so those marching together over the line still
// share an arrow.
//
//   forcesArrowStage(forces)               the ways readied to be drawn, once a run (null for none)
//   forcesArrowFeatures(stage, day, ...)   the arrows as they stand on a day of the run, at a zoom
//   formationAt(stage, troop, day, fan)    a formation then: where its counter is, and the way it came to it
//   arrowColoursOf(colorOf)                each country's arrow colours, from the colour its counters are drawn in
//
// Pure, and loads in plain Node.

import { latToY, unwrapLng, yToLat } from "../../runtime/fronts/frame.js";
import { decodeTrack } from "../../runtime/forces/tracks.js";
import { arrowDetailAt, curveOf, cutWay, frontArrowFeatures, frontArrowRgb, readyTroop } from "./frontGeometry.js";
import { counterPlace } from "./forcesMarchReplay.js";
import { parseColorToRgb } from "./ownerColors.js";

const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });
const list = (value) => (Array.isArray(value) ? value : []);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// A unit of the sheet the arrows are worked out on, in degrees: about what a
// cell of one of the old engine's battlefields measured, so that a corner is
// rounded and a way left out as short as it was there.
export const FORCES_ARROW_CELL = 0.1;
// How many px wide the map draws the whole world at zoom 0 (as FrontLayers.jsx).
const WORLD_PX = 512;
// Who shares an arrow is worked out on where every formation was at every half
// day of the run (frontGeometry.js); a long run is looked at less often, no more
// than this many times in all, so a year's skip of thousands of formations is no
// heavier than a month's.
const STEPS_MOST = 240;
// The state a point of a way is told to the old engine's geometry with: an
// attacker's, which is drawn, or one that holds, which is not (TROOP_STATES).
const MARCHING = 1;
const NOT_MARCHING = 0;

const toUnits = (lng, lat) => [lng / FORCES_ARROW_CELL, latToY(lat) / FORCES_ARROW_CELL];
export const forcesArrowLngLat = (x, y) => [x * FORCES_ARROW_CELL, yToLat(y * FORCES_ARROW_CELL)];

// The longitude a country's ways are laid out round: the middle of where they
// begin, taken round the circle, so one that has formations either side of the
// date line is laid out on one copy of the world.
const middleLngOf = (starts) => {
  let east = 0;
  let north = 0;
  for (const lng of starts) {
    east += Math.cos((lng * Math.PI) / 180);
    north += Math.sin((lng * Math.PI) / 180);
  }
  return east === 0 && north === 0 ? 0 : (Math.atan2(north, east) * 180) / Math.PI;
};

// The ways of the last run, readied: a side a country, a troop a formation of
// it that went somewhere, in the order of the world's list. null where there is
// nothing to draw. Made once for a run (and kept for the same forces).
const stages = new WeakMap();
export const forcesArrowStage = (forces) => {
  if (!isRecord(forces)) return null;
  const known = stages.get(forces);
  if (known !== undefined) return known;
  const tracks = forces.tracks;
  const days = Number(tracks?.n);
  let stage = null;
  if (isRecord(tracks?.t) && days > 0) {
    const owners = new Map();
    // How many formations each country fields in all: an arrow from far off is drawn only for a fair part of them.
    const fielded = new Map();
    for (const formation of list(forces.formations)) {
      const owner = String(formation?.owner ?? "");
      fielded.set(owner, (fielded.get(owner) ?? 0) + 1);
      const points = tracks.t[formation?.id] ? decodeTrack(tracks.t[formation.id]) : [];
      if (points.length < 2) continue;
      if (!owners.has(owner)) owners.set(owner, []);
      owners.get(owner).push({ formation, points });
    }
    const troops = [];
    const sides = [];
    const counts = [];
    // The box each way lies in, on the sheet: [west, south, east, north].
    const boxes = [];
    for (const [owner, ways] of owners) {
      const middle = middleLngOf(ways.map((way) => way.points[0].lng));
      troops.push(ways.map(({ formation, points }) => {
        // The whole way moved by whole turns of the world onto the copy round the country's middle.
        const shift = unwrapLng(points[0].lng, middle) - points[0].lng;
        const track = points.map((point) => {
          const [x, y] = toUnits(point.lng + shift, point.lat);
          return { day: point.day, x, y, strength: 1, state: point.back ? NOT_MARCHING : MARCHING };
        });
        const troop = readyTroop(track, { owner, named: Boolean(formation.name), label: String(formation.name ?? "") });
        // (What its counter is drawn by, for the arrow to end on it: formationAt below.)
        troop.id = String(formation.id);
        troop.points = points;
        troop.shift = shift;
        return troop;
      }));
      boxes.push(troops[troops.length - 1].map(({ curve }) => {
        const box = [Infinity, Infinity, -Infinity, -Infinity];
        for (let index = 0; index < curve.xs.length; index += 1) {
          box[0] = Math.min(box[0], curve.xs[index]);
          box[1] = Math.min(box[1], curve.ys[index]);
          box[2] = Math.max(box[2], curve.xs[index]);
          box[3] = Math.max(box[3], curve.ys[index]);
        }
        return box;
      }));
      sides.push(owner);
      counts.push(fielded.get(owner));
    }
    if (troops.length > 0) {
      stage = { troops, sides, fielded: counts, boxes, toLngLat: forcesArrowLngLat, start: 0, end: days, perDay: Math.min(2, STEPS_MOST / days) };
    }
  }
  stages.set(forces, stage);
  return stage;
};

// The part of the sheet a view of the map shows, with as much again round it:
// [west, south, east, north], or null for one too wide to leave anything out.
// `bounds` is the map's own, in degrees.
export const SEEN_MARGIN = 0.5;
const UNITS_ROUND = 360 / FORCES_ARROW_CELL;
const seenOf = (bounds) => {
  const west = Number(bounds?.west);
  const east = Number(bounds?.east);
  const south = Number(bounds?.south);
  const north = Number(bounds?.north);
  if (![west, east, south, north].every(Number.isFinite) || !(east > west) || east - west >= 180) return null;
  const [x0, y0] = toUnits(west, south);
  const [x1, y1] = toUnits(east, north);
  const padX = (x1 - x0) * SEEN_MARGIN;
  const padY = (y1 - y0) * SEEN_MARGIN;
  return [x0 - padX, y0 - padY, x1 + padX, y1 + padY];
};
// Whether a way's box lies on the part seen, on any copy of the world.
const inSight = (box, seen) => {
  if (!seen) return true;
  if (box[1] > seen[3] || box[3] < seen[1]) return false;
  for (const turn of [-UNITS_ROUND, 0, UNITS_ROUND]) if (box[0] + turn <= seen[2] && box[2] + turn >= seen[0]) return true;
  return false;
};

// ---- the arrow's head on the counter ---------------------------------------------------
//
// "have it do the thing where the troops draw the path they take as they smoothly march" (the owner, 2026-11-27).
// The old engine drew a battlefield's counters and arrows from the one place each troop was at, frame by frame
// (FrontLayers.jsx): its arrow grew behind it, its head riding with it. Here the counters are drawn by a function of
// their own (forcesMarchReplay.js counterPlace: along the points of the way, and drawn apart from one another where
// they would cover each other, forcesFan.js), and the arrows were drawn along a rounded curve of the bare way, so the
// head of one stood off its counter, at a corner and by as far as the counter was drawn apart. Now an arrow is drawn
// along the way its counter is seen to go, to where the counter is drawn at that very moment: the points of its way
// as its counter passed them, and then the counter itself. The corners are rounded as the old engine rounded them,
// the one it has just turned no more than a part of the way it has gone since, so the rounding grows as it goes on
// and its head never leaves the counter.

// The fan where no counter is drawn apart.
const NO_FAN = new Map();

// A formation's way as its counter goes along it, on the sheet: each point of it as the counter passed it, and that
// way readied as the old engine readied a troop's (its rounded curve, and where it fell back). Made again only when
// the counters are drawn apart anew (another zoom).
const drawnOf = (troop, fan) => {
  const known = troop.drawn;
  if (known && known.fan === fan) return known;
  const { points, shift } = troop;
  const placed = fan.get(troop.id) ?? null;
  const xs = new Float64Array(points.length);
  const ys = new Float64Array(points.length);
  const track = [];
  for (let index = 0; index < points.length; index += 1) {
    const [lng, lat] = counterPlace(points, points[index].day, placed);
    [xs[index], ys[index]] = toUnits(lng + shift, lat);
    track.push({ day: points[index].day, x: xs[index], y: ys[index], strength: 1, state: points[index].back ? NOT_MARCHING : MARCHING });
  }
  troop.drawn = { fan, placed, xs, ys, whole: readyTroop(track) };
  return troop.drawn;
};

// Where a formation's counter is on the sheet on a day of the run (a fraction of one too).
const headOf = (troop, drawn, day) => {
  const [lng, lat] = counterPlace(troop.points, day, drawn.placed);
  return toUnits(lng + troop.shift, lat);
};

// A formation as it stood on a day of the run, as frontGeometry.js troopAt has a battlefield's troop: where its
// counter is, and the way it has come to it (null before it was raised). Its way is the rounded curve of the whole
// way (drawnOf) as far as the leg before the one it is on, then the corner it last turned, rounded no more than a
// part of the way it has gone since, and then its counter.
export const formationAt = (stage, troop, day, fan = NO_FAN) => {
  const { points } = troop;
  if (!(day >= points[0].day)) return null;
  const drawn = drawnOf(troop, fan ?? NO_FAN);
  const last = points.length - 1;
  // The point of the way it is going toward (its last once it is done).
  let next = 0;
  while (next <= last && points[next].day < day) next += 1;
  const going = next <= last;
  const [x, y] = going ? headOf(troop, drawn, day) : [drawn.xs[last], drawn.ys[last]];
  const before = points[Math.max(0, next - 1)];
  let made = false;
  let way = null;
  return {
    x, y, strength: 1, state: going && points[next].back ? "holding" : "advancing",
    kind: troop.kind, owner: troop.owner, named: troop.named, label: troop.label, command: troop.command,
    moving: going && next > 0 && (before.lng !== points[next].lng || before.lat !== points[next].lat),
    // (Worked out only when asked for: one drawn in its group's arrow is not.)
    get way() {
      if (!made) {
        made = true;
        way = wayOf(drawn, points, next, day, x, y);
      }
      return way;
    },
  };
};

// The way a formation has come to where its counter is on a day (formationAt): `next` the point of its way it is
// going toward (past its last once it is done), x and y its counter.
const wayOf = (drawn, points, next, day, x, y) => {
  const { whole } = drawn;
  let way = null;
  if (next >= points.length) way = whole.curve;
  else if (next > 0) {
    const turned = next - 1;
    const { curve } = whole;
    // The whole way's curve up to the middle of the leg before the corner last turned: no corner of it is rounded
    // further than a part of either leg, so what lies before is the whole way's own.
    let kept = 0;
    if (turned > 0) {
      const upTo = (points[turned - 1].day + points[turned].day) / 2;
      while (kept < curve.days.length && curve.days[kept] < upTo) kept += 1;
    }
    // The corner last turned, rounded as far as the way gone since allows, and the counter.
    const near = curveOf([
      ...(turned > 0 ? [{ day: points[turned - 1].day, x: drawn.xs[turned - 1], y: drawn.ys[turned - 1] }] : []),
      { day: points[turned].day, x: drawn.xs[turned], y: drawn.ys[turned] },
      { day, x, y },
    ]);
    const skip = turned > 0 ? 1 : 0;
    const joined = (whole, part) => {
      const out = new Float64Array(kept + part.length - skip);
      out.set(whole.subarray(0, kept));
      out.set(part.subarray(skip), kept);
      return out;
    };
    way = { xs: joined(curve.xs, near.xs), ys: joined(curve.ys, near.ys), days: joined(curve.days, near.days) };
  }
  // A formation falling back has no way drawn at all, and one that has fallen back and gone forward again has only
  // the way it has come since (as troopAt).
  if (way) {
    let since = -Infinity;
    for (const leg of whole.breaks) {
      if (leg.from >= day) break;
      if (day <= leg.to) {
        way = null;
        break;
      }
      since = leg.to;
    }
    if (way && since > way.days[0]) [, way] = cutWay(way, since);
  }
  return way;
};

// The middle of a group's members' counters on a day of the run, on the sheet.
const middleAt = (stage, group, fan, day) => {
  let x = 0;
  let y = 0;
  for (const member of group.members) {
    const troop = stage.troops[group.side][member];
    const [mx, my] = headOf(troop, drawnOf(troop, fan), day);
    x += mx;
    y += my;
  }
  return [x / group.members.length, y / group.members.length];
};

// The middle of a group's members' counters at every step of the run (so many a day as its sharing is worked out
// on), and the step before the first of them set off; made once a group and a drawing apart of the counters.
const middleOf = (stage, group, fan) => {
  const known = group.drawn;
  if (known && known.fan === fan) return known;
  const perDay = stage.perDay;
  const steps = Math.max(0, Math.round((stage.end - stage.start) * perDay));
  const xs = new Float64Array(steps + 1);
  const ys = new Float64Array(steps + 1);
  let first = steps;
  for (const member of group.members) {
    const troop = stage.troops[group.side][member];
    const { points } = troop;
    const drawn = drawnOf(troop, fan);
    const last = points.length - 1;
    let at = 1;
    for (let step = 0; step <= steps; step += 1) {
      const day = stage.start + step / perDay;
      if (!(day > points[0].day)) {
        xs[step] += drawn.xs[0];
        ys[step] += drawn.ys[0];
      } else if (day >= points[last].day) {
        xs[step] += drawn.xs[last];
        ys[step] += drawn.ys[last];
      } else {
        while (points[at].day < day) at += 1;
        const span = points[at].day - points[at - 1].day;
        const part = span > 0 ? (day - points[at - 1].day) / span : 1;
        xs[step] += drawn.xs[at - 1] + (drawn.xs[at] - drawn.xs[at - 1]) * part;
        ys[step] += drawn.ys[at - 1] + (drawn.ys[at] - drawn.ys[at - 1]) * part;
      }
    }
    // (The last point at which it still stood where it began.)
    let still = 0;
    while (still < last && points[still + 1].lng === points[0].lng && points[still + 1].lat === points[0].lat) still += 1;
    first = Math.min(first, Math.max(0, Math.floor((points[still].day - stage.start) * perDay)));
  }
  for (let step = 0; step <= steps; step += 1) {
    xs[step] /= group.members.length;
    ys[step] /= group.members.length;
  }
  group.drawn = { fan, steps, xs, ys, first };
  return group.drawn;
};

// The way a group came between two days of the run (frontGeometry.js frontArrowFeatures asks it of a drawing): the
// middle of its members' counters, from the one day to the other, each end where the middle of them is that very
// moment; null when they had not set off by the second, or the two are the same.
const groupWayOf = (stage, fan) => {
  // (A group is asked of the same moment twice a drawing, where its arrow begins and where the line before it ends.)
  const known = new Map();
  return (group, since, until) => {
    const middle = middleOf(stage, group, fan);
    const perDay = stage.perDay;
    const upTo = Math.min(middle.steps, (until - stage.start) * perDay);
    const begin = Math.max(middle.first, (since - stage.start) * perDay);
    if (!(upTo > begin)) return null;
    const xs = [];
    const ys = [];
    const days = [];
    const put = (x, y, day) => {
      xs.push(x);
      ys.push(y);
      days.push(day);
    };
    // Each end where the middle of the counters is at that moment (where the first of them set off, as kept).
    const putAt = (at) => {
      const day = stage.start + at / perDay;
      if (at === middle.first) {
        put(middle.xs[at], middle.ys[at], day);
        return;
      }
      const key = `${group.key}@${at}`;
      let place = known.get(key);
      if (!place) {
        place = middleAt(stage, group, fan, day);
        known.set(key, place);
      }
      put(place[0], place[1], day);
    };
    putAt(begin);
    for (let step = Math.floor(begin) + 1; step < upTo; step += 1) put(middle.xs[step], middle.ys[step], stage.start + step / perDay);
    putAt(upTo);
    return { xs: Float64Array.from(xs), ys: Float64Array.from(ys), days: Float64Array.from(days) };
  };
};

// The run's formations as they stood on a day of it (a fraction of a day is
// fine), as the old engine's geometry reads a battlefield's troops: those that
// went somewhere, each where its counter was (those whose way lies nowhere near
// the part of the map seen are left out, null), and how many each country
// fields in all, those that stood still with them: an arrow from far off is
// drawn only for a fair part of them.
const drawingAt = (stage, day, seen, fan) => ({
  name: "",
  stage,
  toLngLat: stage.toLngLat,
  fielded: stage.fielded,
  groupWay: groupWayOf(stage, fan),
  troops: stage.troops.map((ways, side) => ways.map((troop, index) => (inSight(stage.boxes[side][index], seen) ? formationAt(stage, troop, day, fan) : null))),
});

// The arrows on a day of the run (a fraction of one too), seen from a zoom, as
// frontGeometry.js frontArrowFeatures writes a battlefield's: polygons (an arrow
// each, `past` false) and lines (`past` true), each with `rgb`, `dark`, `alpha`
// and `troops`, each arrow widening over the days before that moment and its
// head on its counter as it is drawn then. `colorsOf(owner)` gives { top,
// side }: arrowColoursOf below. `bounds` ({ west, south, east, north }, the
// map's) is the part of the map seen: what lies nowhere near it is not worked
// out (left out, everything is). `fan` is where the counters are drawn apart
// (forcesFan.js fanPlaces: id -> [lng, lat]).
export const forcesArrowFeatures = (stage, day, { zoom = 5, colorsOf = () => ({ top: "rgb(160, 160, 160)", side: "rgb(80, 80, 80)" }), bounds = null, fan = null } = {}) => {
  if (!stage) return EMPTY;
  const when = Math.max(stage.start, Math.min(stage.end, Number.isFinite(day) ? day : stage.end));
  const detail = arrowDetailAt(zoom);
  // So many px on the screen as units of the sheet at this zoom.
  const unitsOf = (px) => () => (px * 360) / (FORCES_ARROW_CELL * WORLD_PX * 2 ** zoom);
  return frontArrowFeatures([drawingAt(stage, when, seenOf(bounds), fan instanceof Map ? fan : NO_FAN)], colorsOf, {
    day: [when],
    halfWidthOf: unitsOf(detail.halfWidth),
    reachOf: unitsOf(detail.reach),
    leastOf: unitsOf(detail.least),
    still: detail.still,
    share: detail.share,
    days: detail.days,
  });
};

// The edge of an arrow is its face's colour brought this far toward black (as FrontLayers.jsx).
const EDGE_DARKEN = 0.5;
const UNKNOWN_RGB = [120, 120, 120];
// Each country's arrow colours, made once a country: its face the hue of the
// colour its counters are drawn in, made strong (frontGeometry.js frontArrowRgb),
// and the darker edge that gives it depth.
export const arrowColoursOf = (colorOf) => {
  const made = new Map();
  return (owner) => {
    let colours = made.get(owner);
    if (!colours) {
      const face = frontArrowRgb(parseColorToRgb(typeof colorOf === "function" ? colorOf(owner) : "") ?? UNKNOWN_RGB);
      colours = {
        top: `rgb(${face.join(", ")})`,
        side: `rgb(${face.map((part) => Math.round(part * (1 - EDGE_DARKEN))).join(", ")})`,
      };
      made.set(owner, colours);
    }
    return colours;
  };
};
