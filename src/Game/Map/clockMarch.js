/*! Open Historia — display-only day movement, AGPL-3.0-or-later (see LICENSE). */
import { kmBetween, unwrapLng } from "../../runtime/forces/globe.js";
import { formationRecord } from "../../runtime/forces/state.js";
import { nameKey } from "../../runtime/forces/parties.js";

// Only bends the run actually passed belong in the day's animation. A
// replacement order or a skipped waypoint must never send a counter back.
const pathFor = (start, end, order, next) => {
  const first = order?.passed?.[start.id] ?? 0;
  const last = next?.passed?.[start.id] ?? first;
  const turns = order?.arrows?.[start.id]?.slice(1, -1) ?? order?.via ?? [];
  const path = [{ day: 0, lng: start.lng, lat: start.lat }];
  let length = 0;
  for (const [x, lat] of [...turns.slice(first, last), [end.lng, end.lat]]) {
    const prev = path.at(-1);
    const lng = unwrapLng(x, prev.lng);
    length += kmBetween(prev.lng, prev.lat, lng, lat);
    path.push({ day: length, lng, lat });
  }
  for (const p of path) p.day = length > 0 ? p.day / length : 0;
  path.at(-1).day = 1;
  return path;
};

// Keep only coordinates for counters already belonging to the player. A
// forecast must not reveal a new contact, capture, loss or tomorrow's order.
export const dayWays = (before, after, country) => {
  const routes = new Map();
  if (!country || !before || !after || after.clock !== (before.clock ?? 0) + 1) return routes;
  const own = nameKey(country);
  const ownRows = forces => {
    const rows = new Map();
    for (const raw of forces.formations ?? []) {
      if (nameKey(Array.isArray(raw) ? raw[1] : raw.owner) !== own) continue;
      const unit = Array.isArray(raw) ? formationRecord(raw) : raw;
      if (unit && unit.state !== "at-sea" && unit.state !== "flying") rows.set(unit.id, unit);
    }
    return rows;
  };
  const existing = ownRows(before);
  const oldOrders = new Map((before.orders ?? []).map(o => [o.id, o]));
  const newOrders = new Map((after.orders ?? []).map(o => [o.id, o]));
  for (const [id, end] of ownRows(after)) {
    const start = existing.get(id);
    if (!start || (start.lng === end.lng && start.lat === end.lat)) continue;
    routes.set(id, pathFor(start, end, oldOrders.get(start.order), newOrders.get(start.order)));
  }
  return routes;
};

let current = null;
let fraction = 0;
const changed = new Set();
const frames = new Set();
const listen = set => fn => { set.add(fn); return () => set.delete(fn); };
export const subscribeMarch = listen(changed);
export const onMarchFrame = listen(frames);
export const readMarch = () => current;
export const readFraction = () => fraction;

export const setMarch = day => {
  const routes = day && dayWays(day.base.world.forces, day.world.forces, day.base.game.country);
  const next = routes?.size ? { routes, clock: day.base.world.forces.clock ?? 0 } : null;
  if (next === current) return;
  current = next;
  for (const fn of changed) fn();
};
export const marchTime = ({ hour, minute }) => {
  const next = (hour * 60 + minute) / 1440;
  if (fraction === next) return;
  fraction = next;
  if (current) for (const fn of frames) fn();
};
