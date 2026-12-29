/*! Open Historia — the War Room's border preview, AGPL-3.0-or-later (see LICENSE). */
import { nearLng } from "./mapScreen.js";

const point = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const round = n => Math.round(n * 10) / 10;
const xy = ([x, y]) => round(x) + "," + round(y);

// Only a deliberate right drag lays a custom mouse front. Touch and pen
// can tap to choose a neighbour or drag to lay the line in a single tool.
export const borderPointerMode = (mode, button, type) => {
  if (button !== 0 && button !== 2) return "";
  if (mode !== "front") return mode;
  if (button === 2) return "front";
  return type === "touch" || type === "pen" ? "touchFront" : "pick";
};

// A short drag, or a stroke dragged back to where it started, should leave
// the previous plan alone. Keep both ends even on a very long freehand line.
const MOST_POINTS = 128;
export const borderGesture = (mode, moved, span, from, to, way = []) => {
  if (!point(to) || !point(from)) return [];
  const home = ([lng, lat]) => [((lng % 360 + 540) % 360) - 180, lat];
  if (mode === "pick" || mode === "touchFront") {
    if (moved < 5 && span < 5) return [home(to)];
    if (mode === "pick") return [];
    mode = "front";
  }
  if ((mode !== "front" && mode !== "draw" && mode !== "objective") || span < 22) return [];
  const points = [home(from)];
  for (const place of [...way, to]) {
    if (!point(place)) return [];
    const next = home(place);
    const last = points[points.length - 1];
    if (last[0] !== next[0] || last[1] !== next[1]) points.push(next);
  }
  if (points.length < 2) return [];
  if (points.length <= MOST_POINTS) return points;
  return Array.from({ length: MOST_POINTS }, (_, i) => points[Math.round(i * (points.length - 1) / (MOST_POINTS - 1))]);
};

// Keep each section separate, including where a border passes behind the
// current copy of the map. A gap must not connect opposite sides of the world.
const gap = (a, b, centre) => Math.abs(nearLng(a[0], centre) - nearLng(b[0], centre)) > 180;
export const pathOf = (places, screen, centre) => {
  let prev = null;
  let start = null;
  let path = "";
  for (const p of places ?? []) {
    const at = point(p) ? screen(p) : null;
    if (!point(at)) { prev = null; continue; }
    if (!prev || gap(prev, p, centre)) start = at;
    else {
      if (start) path += "M" + xy(start);
      start = null;
      path += "L" + xy(at);
    }
    prev = p;
  }
  return path;
};

// Positions and movements are drawn from the actual assignments. The unit
// list supplied to this function is already restricted to the player's side.
export const borderInk = (plan, own, screen, centre) => {
  const edge = (plan.section?.lines ?? []).map(line => pathOf(line, screen, centre)).join("");
  const pins = [];
  const routes = [];
  let approaches = "";
  let advances = "";
  for (const formation of own) {
    const id = formation.id;
    const at = plan.stations?.[id];
    if (!point(at)) continue;
    const pin = screen(at);
    if (!point(pin)) continue;
    pins.push({ id, x: pin[0], y: pin[1] });
    approaches += pathOf([[formation.lng, formation.lat], at], screen, centre);
    const route = plan.arrows?.[id];
    // An arrow includes the march to the station. Only its legs past
    // that point are the advance; keep the approach in the line colour.
    if (route?.length > 1) {
      const line = route[1]?.[0] === at[0] && route[1]?.[1] === at[1] ? route.slice(1) : [at, ...route.slice(1)];
      const path = pathOf(line, screen, centre);
      advances += path;
      if (path && plan.objective?.length > 1) routes.push(line);
    }
  }
  const paths = plan.advances ?? (plan.arrow ? [plan.arrow] : []);
  const arrows = paths.map(way => borderArrow(way, screen, centre)).filter(Boolean);
  // Show the direction on a real march, never a shortcut between the
  // centres of two curves that might run across impassable terrain.
  if (!arrows.length && routes.length) {
    const main = borderArrow(routes[Math.floor(routes.length / 2)], screen, centre);
    if (main) arrows.push(main);
  }
  return { edge, pins, approaches, advances, arrows };
};

// Each side of the shaft follows the stroke, with rounded bends between
// samples. Its width is in screen pixels and its tip stays on the objective.
const sideOf = (points) => {
  let d = "L" + xy(points[0]);
  for (let i = 1; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    d += "Q" + xy(a) + " " + xy([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  return d + "L" + xy(points[points.length - 1]);
};

export const borderArrow = (way, screen, centre) => {
  if (!Array.isArray(way) || way.length < 2) return "";
  const shaft = [];
  for (const [i, place] of way.entries()) {
    if (!point(place) || (i > 0 && gap(way[i - 1], place, centre))) return "";
    const at = screen(place);
    if (!point(at)) return "";
    shaft.push(at);
  }
  const to = shaft.pop();
  const distance = ([x, y]) => Math.hypot(to[0] - x, to[1] - y);
  const span = distance(shaft[0]);
  if (span < 3) return "";
  const head = Math.min(24, span * 0.42);
  // Follow the last head-length, not the last few pixels of pointer jitter.
  while (shaft.length > 1 && distance(shaft.at(-1)) < head) shaft.pop();
  const base = shaft.at(-1);
  const dx = to[0] - base[0];
  const dy = to[1] - base[1];
  const length = distance(base);
  const corner = (back, side) => [
    to[0] - (back * dx + side * dy) / length,
    to[1] - (back * dy - side * dx) / length,
  ];
  const flank = sign => {
    const points = shaft.map(([x, y], i) => {
      const prev = shaft[i - 1] ?? shaft[i];
      const next = shaft[i + 1] ?? to;
      const vx = next[0] - prev[0];
      const vy = next[1] - prev[1];
      const width = head * (0.17 + 0.11 * i / shaft.length) * sign / Math.max(0.1, Math.hypot(vx, vy));
      return [x - vy * width, y + vx * width];
    });
    points.push(corner(head * 0.82, sign * head * 0.28));
    return points;
  };
  return "M" + xy(to) + "L" + xy(corner(head, head * 0.65)) + sideOf(flank(1).reverse())
    + sideOf(flank(-1)) + "L" + xy(corner(head, -head * 0.65)) + "Z";
};
