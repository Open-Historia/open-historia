/*! Open Historia — harbours, airfields, wings and the paths of the day's fire, for the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run the tests: node --test src/Game/Map/seaAirFeatures.test.js
//
// "ships attacking land should show visual paths" / "make it so they dont have those circles or radius stuff" (the
// owner, 2026-12-07). What the war at sea and in the air puts on the map (SeaAirMarks.jsx), and nothing more:
//
//   bases     a harbour a fleet is based at, and an airfield a wing is based at: a small square in its holder's colour
//   wings     a counter at their field (or on their carrier), with how many: never over a target
//   paths     every bombardment, strike, patrol, missile and shore battery's fire of a run: a line from the ship or
//             the base to the target, with an arrowhead and a small mark of what came of it, on the day it happened;
//             played in the turn's replay on its day, and fading after it
//
// No range is drawn, ever. Pure, and loads in plain Node.

import { nameKey } from "../../runtime/forces/parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const collection = (features) => ({ type: "FeatureCollection", features });
const finite = (point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]);
const keyOf = (point) => `${Math.round(point[0] * 100) / 100}|${Math.round(point[1] * 100) / 100}`;

// The days a path is still shown after its own, fading.
export const PATH_FADE_DAYS = 4;
// An arrowhead's length, as a share of its path's, and at most so many degrees.
const HEAD_SHARE = 0.06;
const HEAD_MOST = 0.16;

// The squares of the harbours and airfields in use: [{ kind: "harbour" | "airfield", owner, rgb }], one a place. A
// harbour with a fleet lying in it has no square: the fleets' counter stands there alone ("Ship is showing a square
// around it", the owner, 2026-12-08), and the harbour is marked by its square only while its fleets are at sea.
//   colorOf   (owner) => its colour
export const baseMarkFeatures = (forces, { colorOf = () => "rgb(120, 120, 120)" } = {}) => {
  const seen = new Map();
  const add = (kind, point, owner) => {
    if (!finite(point)) return;
    const key = `${kind}|${keyOf(point)}`;
    if (seen.has(key)) return;
    seen.set(key, { type: "Feature", geometry: { type: "Point", coordinates: [point[0], point[1]] }, properties: { kind, owner, rgb: colorOf(owner) } });
  };
  const occupied = new Set(portStacks(forces?.fleets).map((stack) => keyOf(stack.port)));
  for (const fleet of list(forces?.fleets)) if (fleet?.port && !occupied.has(keyOf(fleet.port))) add("harbour", fleet.port, fleet.owner);
  for (const wing of list(forces?.wings)) if (wing?.base && !wing.deck) add("airfield", wing.base, wing.owner);
  return collection([...seen.values()]);
};

// The wings, as a counter a base: at their airfield, or at the carrier they are on, with how many. A carrier's wings
// are where the carrier is.
export const wingFeatures = (forces, { colorOf = () => "rgb(120, 120, 120)", player = "" } = {}) => {
  const own = nameKey(player);
  const fleets = new Map(list(forces?.fleets).map((fleet) => [fleet.id, fleet]));
  const at = new Map();
  for (const wing of list(forces?.wings)) {
    const carrier = wing?.deck ? fleets.get(wing.deck) : null;
    const point = carrier ? [carrier.lng, carrier.lat] : wing?.base;
    if (!finite(point)) continue;
    const key = `${nameKey(wing.owner)}|${keyOf(point)}`;
    const entry = at.get(key) ?? at.set(key, { owner: wing.owner, point, count: 0, strength: 0, ids: [], deck: Boolean(carrier) }).get(key);
    entry.count += 1;
    entry.strength += Number(wing.strength) || 0;
    entry.ids.push(wing.id);
  }
  return collection([...at.values()].map((entry) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [entry.point[0], entry.point[1]] },
    properties: { owner: entry.owner, mine: Boolean(own) && nameKey(entry.owner) === own, rgb: colorOf(entry.owner), count: entry.count, label: `${entry.count}`, strength: Math.round(entry.strength / entry.count), deck: entry.deck, ids: entry.ids.join(",") },
  })));
};

// The paths of a run's fire, as shown on a day of its replay (`day`: Infinity where the run is not being played, when
// every path of it is shown, faded): lines, arrowheads and the marks of what came of each.
//   tone   (owner, victim) => "own" | "enemy" | "other": whose the path is, to the player
export const pathFeatures = (paths, { day = Infinity, tone = () => "other" } = {}) => {
  const lines = [];
  const heads = [];
  const marks = [];
  for (const path of list(paths)) {
    if (!finite(path?.f) || !finite(path?.t)) continue;
    const when = Number(path.d) || 0;
    if (Number.isFinite(day) && (when > day || day - when > PATH_FADE_DAYS)) continue;
    const age = Number.isFinite(day) ? day - when : PATH_FADE_DAYS;
    const shown = Math.max(0.25, 1 - age / (PATH_FADE_DAYS + 1));
    const properties = { kind: String(path.k ?? ""), tone: tone(path.o, path.v), result: String(path.r ?? ""), shown, count: Number(path.n) || 1 };
    // (Drawn the short way round the world.)
    let toLng = path.t[0];
    while (toLng - path.f[0] > 180) toLng -= 360;
    while (toLng - path.f[0] < -180) toLng += 360;
    const from = path.f;
    const to = [toLng, path.t[1]];
    lines.push({ type: "Feature", geometry: { type: "LineString", coordinates: [from, to] }, properties });
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    if (length > 0) {
      const head = Math.min(HEAD_MOST, length * HEAD_SHARE) / length;
      const back = [to[0] - dx * head, to[1] - dy * head];
      const side = [-dy * head * 0.5, dx * head * 0.5];
      heads.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [[to, [back[0] + side[0], back[1] + side[1]], [back[0] - side[0], back[1] - side[1]], to]] }, properties });
    }
    marks.push({ type: "Feature", geometry: { type: "Point", coordinates: to }, properties });
  }
  return { lines: collection(lines), heads: collection(heads), marks: collection(marks) };
};

// The minefields the viewer may see (its own: state.js forcesForViewer), as their stretches of water, drawn in short
// dashes: [{ owner, strength }].
export const mineFeatures = (forces, { colorOf = () => "rgb(120, 120, 120)" } = {}) => collection(list(forces?.mines)
  .filter((field) => finite(field?.a) && finite(field?.b))
  .map((field) => ({ type: "Feature", geometry: { type: "LineString", coordinates: [field.a, field.b] }, properties: { owner: field.owner, rgb: colorOf(field.owner), strength: field.strength } })));

// The in-port fleets of the forces as one counter a harbour: { stacks: [{ port, ids, owner }], alone: Set of the ids
// of fleets drawn alone }. A fleet in port lies on its harbour's mark, its fellows stacked on it.
export const portStacks = (fleets) => {
  const stacks = new Map();
  for (const fleet of list(fleets)) {
    if (fleet?.state !== "in-port" || !finite(fleet?.port)) continue;
    const key = `${nameKey(fleet.owner)}|${keyOf(fleet.port)}`;
    const entry = stacks.get(key) ?? stacks.set(key, { port: fleet.port, owner: fleet.owner, ids: [] }).get(key);
    entry.ids.push(fleet.id);
  }
  return [...stacks.values()];
};
