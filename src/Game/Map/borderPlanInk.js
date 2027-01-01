/*! Open Historia — the War Room's border preview, AGPL-3.0-or-later (see LICENSE). */
import { placeOnWay } from "./forcesMarchReplay.js";
import { nearLng } from "./mapScreen.js";

const point = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const round = n => Math.round(n * 10) / 10;
const xy = ([x, y]) => round(x) + "," + round(y);

// Only a deliberate right drag lays a custom mouse front. Touch and pen
// can tap to choose a neighbour or drag to lay the line in a single tool.
export const borderPointerMode = (mode, button, type) => {
  if (button !== 0 && button !== 2) return "";
  if (mode === "objective" && button === 0) return type === "touch" || type === "pen" ? "touchObjective" : "pick";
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
  if (mode === "pick" || mode === "touchFront" || mode === "touchObjective") {
    if (moved < 5 && span < 5) return [home(to)];
    if (mode === "pick") return [];
    mode = mode === "touchObjective" ? "objective" : "front";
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

const same = (a, b) => a?.[0] === b?.[0] && a?.[1] === b?.[1];

// Only bends reached by this hour count. A future endpoint in a forecast
// is never an instruction to skip a station or take a shortcut past a bend.
const passedAt = (count, way, fraction) => {
  for (const p of way ?? []) {
    if (p.day > fraction) break;
    if (p.passed > count) count = p.passed;
  }
  return count;
};

// Match a hand-drawn arrow to the ordered lane whose endpoint is closest
// to its tip. Its remaining route follows actual bends, not a straight line
// through the intervening terrain. Unissued arrows keep the original ink.
const strokeOf = (stroke, routes) => {
  const end = stroke.at(-1);
  let nearest = Infinity, chosen;
  for (const row of routes) {
    const at = row.line.at(-1);
    const d = (nearLng(at[0], end[0]) - end[0]) ** 2 + (at[1] - end[1]) ** 2;
    if (d < nearest) {
      nearest = d;
      chosen = row;
    }
  }
  return chosen?.advancing ? chosen.line : stroke;
};

// Positions and movements are drawn from the actual assignments. The unit
// list supplied to this function is already restricted to the player's side.
export const borderInk = (plan, own, screen, centre, day = null, fraction = 0) => {
  const edge = (plan.section?.lines ?? []).map(line => pathOf(line, screen, centre)).join("");
  const pins = [];
  const destinations = [];
  const routes = [];
  const advancingAt = new Map();
  const forecast = plan.issued && day?.clock === plan.clock ? day?.routes : null;
  let approaches = "";
  let advances = "";
  for (const formation of own) {
    const id = formation.id;
    const at = plan.stations?.[id];
    if (!point(at) || (plan.issued && formation.order !== plan.issued)) continue;
    const way = day?.orders && day.orders.get(id) !== plan.issued ? null : forecast?.get(id);
    const here = placeOnWay(way, fraction) ?? [formation.lng, formation.lat];
    const route = plan.arrows?.[id];
    const passed = passedAt(plan.passed?.[id] ?? 0, way, fraction);
    const advancing = !!(plan.issued && route && (passed || same(at, route[0])));
    const pin = screen(advancing ? here : at);
    if (!point(pin)) continue;
    pins.push({ id, x: pin[0], y: pin[1], ...(advancing ? { advancing: true } : {}) });
    if (advancing) advancingAt.set(id, here);
    else if (!same(here, at)) approaches += pathOf([here, at], screen, centre);
    if (route?.length > 1) {
      const line = advancing ? [here, ...route.slice(1 + passed)]
        : same(route[1], at) ? route.slice(1) : [at, ...route.slice(1)];
      const path = pathOf(line, screen, centre);
      advances += path;
      if (path && plan.objective?.length > 1 && line.length > 1) {
        const from = line.at(-2), to = line.at(-1);
        if (point(from) && point(to) && !gap(from, to, centre)) {
          const a = screen(from), b = screen(to);
          if (point(a) && point(b)) {
            const dx = b[0] - a[0], dy = b[1] - a[1];
            const angle = Math.hypot(dx, dy) >= 24 ? Math.atan2(dy, dx) * 180 / Math.PI : null;
            destinations.push({ id, x: b[0], y: b[1], angle });
          }
        }
      }
      routes.push({ line, advancing });
    }
  }

  // Draw only between neighbours in the original assignment. A reassigned,
  // waiting or lost division makes a gap, as does a disconnected stretch.
  let liveEdge = "";
  if (advancingAt.size > 1) {
    const breaks = new Set(plan.breaks);
    const front = [];
    for (const [i, id] of (plan.ids ?? []).entries()) {
      if (breaks.has(i)) front.push(null);
      front.push(advancingAt.get(id));
    }
    liveEdge = pathOf(front, screen, centre);
  }
  const paths = plan.advances ?? (plan.arrow ? [plan.arrow] : []);
  const arrows = paths.map(way => borderArrow(advancingAt.size ? strokeOf(way, routes) : way, screen, centre)).filter(Boolean);
  if (plan.countrywide && routes.length) {
    // Limit the number of large markers on fronts with hundreds of units.
    // Individual lanes remain visible, including those still assembling.
    const tips = [];
    for (const route of routes) {
      const tip = screen(route.line.at(-1));
      if (!point(tip) || tips.some(p => Math.hypot(p[0] - tip[0], p[1] - tip[1]) < 72)) continue;
      const arrow = borderArrow(route.line, screen, centre);
      if (arrow) { tips.push(tip); arrows.push(arrow); }
      if (tips.length === 5) break;
    }
  } else if (!paths.length && plan.objective?.length > 1 && routes.length) {
    const main = borderArrow(routes[Math.floor(routes.length / 2)].line, screen, centre);
    if (main) arrows.push(main);
  }
  return { edge, liveEdge, pins, approaches, advances, arrows, destinations };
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
