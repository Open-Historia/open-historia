/*! Open Historia — the War Room's border preview, AGPL-3.0-or-later (see LICENSE). */
import { nearLng } from "./mapScreen.js";

const point = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const round = n => Math.round(n * 10) / 10;
const xy = ([x, y]) => round(x) + "," + round(y);

// A short drag, or a stroke dragged back to where it started, should leave
// the previous plan alone. A tap names one place. A drag gives a direction.
export const borderGesture = (mode, moved, span, from, to) => {
  if (!point(to) || !point(from) || (mode !== "pick" && mode !== "draw")) return [];
  const home = ([lng, lat]) => [((lng % 360 + 540) % 360) - 180, lat];
  if (moved < 5 && span < 5) return [home(to)];
  return mode === "draw" && span >= 22 ? [home(from), home(to)] : [];
};

// Keep each section separate, including where a border passes behind the
// current copy of the map. A gap must not connect opposite sides of the world.
const gap = (a, b, centre) => Math.abs(nearLng(a[0], centre) - nearLng(b[0], centre)) > 180;
const pathOf = (places, screen, centre) => {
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
    if (route?.length > 1) advances += pathOf([at, ...route.slice(1)], screen, centre);
  }
  return { edge, pins, approaches, advances };
};

// A broad command arrow, with a head that stays legible when zoomed out.
// The tip ends exactly on the place the player chose.
export const borderArrow = (way, screen, centre) => {
  const a = way?.[0];
  const b = way?.[way.length - 1];
  if (!point(a) || !point(b) || gap(a, b, centre)) return "";
  const from = screen(a);
  const to = screen(b);
  if (!point(from) || !point(to)) return "";
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy);
  if (length < 3) return "";
  const head = Math.min(24, length * 0.42);
  const corner = (back, side) => xy([
    to[0] - (back * dx + side * dy) / length,
    to[1] - (back * dy - side * dx) / length,
  ]);
  return "M" + [
    xy(to), corner(head, head * 0.65), corner(head * 0.82, head * 0.28),
    corner(length, head * 0.16), corner(length, -head * 0.16),
    corner(head * 0.82, -head * 0.28), corner(head, -head * 0.65),
  ].join("L") + "Z";
};
