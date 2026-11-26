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
//   arrowColoursOf(colorOf)                each country's arrow colours, from the colour its counters are drawn in
//
// Pure, and loads in plain Node.

import { latToY, unwrapLng, yToLat } from "../../runtime/fronts/frame.js";
import { decodeTrack } from "../../runtime/forces/tracks.js";
import { arrowDetailAt, frontArrowFeatures, frontArrowRgb, readyTroop, troopAt } from "./frontGeometry.js";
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
        return readyTroop(track, { owner, named: Boolean(formation.name), label: String(formation.name ?? "") });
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

// The run's formations as they stood on a day of it (a fraction of a day is
// fine), as the old engine's geometry reads a battlefield's troops: those that
// went somewhere, each where it was (those whose way lies nowhere near the
// part of the map seen are left out, null), and how many each country fields
// in all, those that stood still with them: an arrow from far off is drawn
// only for a fair part of them.
const drawingAt = (stage, day, seen) => ({
  name: "",
  stage,
  toLngLat: stage.toLngLat,
  fielded: stage.fielded,
  troops: stage.troops.map((ways, side) => ways.map((troop, index) => (inSight(stage.boxes[side][index], seen) ? troopAt(stage, troop, day) : null))),
});

// The arrows on a day of the run, seen from a zoom, as frontGeometry.js
// frontArrowFeatures writes a battlefield's: polygons (an arrow each, `past`
// false) and lines (`past` true), each with `rgb`, `dark`, `alpha` and
// `troops`. `colorsOf(owner)` gives { top, side }: arrowColoursOf below.
// `bounds` ({ west, south, east, north }, the map's) is the part of the map
// seen: what lies nowhere near it is not worked out (left out, everything is).
export const forcesArrowFeatures = (stage, day, { zoom = 5, colorsOf = () => ({ top: "rgb(160, 160, 160)", side: "rgb(80, 80, 80)" }), bounds = null } = {}) => {
  if (!stage) return EMPTY;
  const when = Math.max(stage.start, Math.min(stage.end, Number.isFinite(day) ? day : stage.end));
  const detail = arrowDetailAt(zoom);
  // So many px on the screen as units of the sheet at this zoom.
  const unitsOf = (px) => () => (px * 360) / (FORCES_ARROW_CELL * WORLD_PX * 2 ** zoom);
  return frontArrowFeatures([drawingAt(stage, when, seenOf(bounds))], colorsOf, {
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
