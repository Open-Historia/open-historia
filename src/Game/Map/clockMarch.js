/*! Open Historia — display-only day movement, AGPL-3.0-or-later (see LICENSE). */
import { placeOnWay } from "./forcesMarchReplay.js";
import { kmBetween, unwrapLng } from "../../runtime/forces/globe.js";
import { formationRecord } from "../../runtime/forces/state.js";
import { isCountryOffensive } from "../../runtime/forces/armyCommand.js";
import { nameKey } from "../../runtime/forces/parties.js";

// Only bends the run actually passed belong in the day's animation. A
// replacement order or a skipped waypoint must never send a counter back.
const pathFor = (start, end, order, next) => {
  // A country offensive plans its next stretch from the new day's
  // ground. Yesterday's arrow and count refer to a different stretch.
  const daily = isCountryOffensive(order) && isCountryOffensive(next) && next.target === order.target;
  const first = daily ? 0 : order?.passed?.[start.id] ?? 0;
  const last = next?.passed?.[start.id] ?? first;
  const route = daily ? next : order;
  const turns = route?.arrows?.[start.id]?.slice(1, -1) ?? route?.via ?? [];
  const path = [{ day: 0, lng: start.lng, lat: start.lat }];
  let length = 0;
  let passed = first;
  for (const [x, lat] of [...turns.slice(first, last), [end.lng, end.lat]]) {
    const prev = path.at(-1);
    const lng = unwrapLng(x, prev.lng);
    length += kmBetween(prev.lng, prev.lat, lng, lat);
    path.push({ day: length, lng, lat, passed: ++passed });
  }
  for (const p of path) p.day = length > 0 ? p.day / length : 0;
  delete path.at(-1).passed;
  path.at(-1).day = 1;
  return path;
};

const pathsFor = (before, after, accepts) => {
  const routes = new Map();
  if (!before || !after || after.clock !== (before.clock ?? 0) + 1) return routes;
  const rowsFor = forces => {
    const rows = new Map();
    for (const raw of forces.formations ?? []) {
      if (!accepts(nameKey(Array.isArray(raw) ? raw[1] : raw.owner))) continue;
      const unit = Array.isArray(raw) ? formationRecord(raw) : raw;
      if (unit && unit.state !== "at-sea" && unit.state !== "flying") rows.set(unit.id, unit);
    }
    return rows;
  };
  const existing = rowsFor(before);
  const oldOrders = new Map((before.orders ?? []).map(o => [o.id, o]));
  const newOrders = new Map((after.orders ?? []).map(o => [o.id, o]));
  for (const [id, end] of rowsFor(after)) {
    const start = existing.get(id);
    if (!start || nameKey(start.owner) !== nameKey(end.owner) || (start.lng === end.lng && start.lat === end.lat)) continue;
    routes.set(id, pathFor(start, end, oldOrders.get(start.order), newOrders.get(start.order)));
  }
  return routes;
};

// Counter animation only knows about existing friendly formations. Captures
// by other armies can change the border without exposing their route on it.
export const dayWays = (before, after, country) => {
  const own = nameKey(country);
  return own ? pathsFor(before, after, owner => owner === own) : new Map();
};
const groundPaths = new WeakMap();
export const passageWays = day => groundPaths.get(day) ?? day.routes;

let current = null;
let fraction = 0;
let snapshot = null;
const changed = new Set();
const frames = new Set();
const hours = new Set();
const listen = set => fn => { set.add(fn); return () => set.delete(fn); };
export const subscribeMarch = listen(changed);
export const onMarchFrame = listen(frames);
export const onHourFrame = listen(hours);
export const readHourFrame = () => snapshot;
export const readMarch = () => current;
export const readFraction = () => current?.heldAt ?? fraction;

const publishHour = () => {
  const hour = Math.min(23, Math.floor(fraction * 24 + 1e-8));
  if (current === (snapshot?.day ?? null) && (!current || hour === snapshot.hour)) return;
  snapshot = current ? { day: current, hour, at: Math.max(current.start, hour / 24) } : null;
  for (const fn of hours) fn();
};

// A cold worker or a changed order must not snap the pieces through the
// hours already on the clock. Continue exactly where the old march stopped.
const continueAt = (routes, previous, start, orders) => {
  if (!start) return;
  for (const [id, path] of routes) {
    const old = previous?.routes.get(id);
    if (old) {
      const [x, y] = placeOnWay(old, previous.heldAt ?? start);
      path[0].lng = unwrapLng(x, path[0].lng);
      path[0].lat = y;
      const passed = old.filter(p => p.passed && p.day <= (previous.heldAt ?? start)).at(-1)?.passed;
      if (passed && previous.orders.get(id) === orders.get(id)) {
        path[0].passed = passed;
        while (path[1]?.passed && path[1].passed <= passed) path.splice(1, 1);
      }
    }
    for (const p of path) p.day = start + p.day * (1 - start);
  }
};

export const holdMarch = () => {
  if (current) current.heldAt ??= fraction;
};
export const setMarch = day => {
  const before = day?.base.world.forces;
  const after = day?.world.forces;
  let next = null;
  if (before && after && after.clock === (before.clock ?? 0) + 1) {
    const routes = dayWays(before, after, day.base.game.country);
    const clock = before.clock ?? 0;
    const previous = current?.clock === clock && current.campaignId === day.campaignId ? current : null;
    const orders = new Map();
    for (const row of before.formations ?? []) {
      const id = Array.isArray(row) ? row[0] : row.id;
      if (!routes.has(id)) continue;
      orders.set(id, Array.isArray(row) ? row[11] : row.order);
    }
    continueAt(routes, previous, fraction, orders);
    const last = after.days?.d?.at(-1);
    const ground = last && Object.keys(last).length ? { names: after.days.names, d: [last] } : null;
    if (routes.size || ground) {
      const columns = new Map();
      for (const order of after.orders ?? []) {
        if (!isCountryOffensive(order) || !order.arrows || nameKey(order.owner) !== nameKey(day.base.game.country) ||
            !order.units?.some(id => orders.get(id) === order.id)) continue;
        columns.set(order.id, { arrows: order.arrows, slots: order.slots, target: order.target });
      }
      next = { routes, orders, columns, clock, start: fraction, ground, campaignId: day.campaignId };
    }
    if (ground) {
      const owners = new Set((ground.names ?? []).map(nameKey));
      owners.delete(nameKey(day.base.game.country));
      const ways = owners.size ? pathsFor(before, after, owner => owners.has(owner)) : new Map();
      for (const path of ways.values()) for (const p of path) p.day = fraction + p.day * (1 - fraction);
      // A replacement forecast may arrive hours after the original one.
      // Keep the part already crossed for timing the same captured cells.
      // The new day's changed cells still decide what can be painted.
      const prior = previous && passageWays(previous);
      for (const [id, path] of routes) {
        const old = prior?.get(id);
        const held = previous?.heldAt ?? fraction;
        if (!old || !held) ways.set(id, path);
        else ways.set(id, [...old.filter(p => p.day < held), { ...path[0], day: held }, ...path.slice(1)]);
      }
      groundPaths.set(next, ways);
    }
  }
  if (next === current) return;
  current = next;
  publishHour();
  for (const fn of changed) fn();
};
export const marchTime = ({ hour, minute }) => {
  const next = (hour * 60 + minute) / 1440;
  if (fraction === next) return;
  fraction = next;
  if (!current || current.heldAt !== undefined) return;
  publishHour();
  for (const fn of frames) fn();
};
