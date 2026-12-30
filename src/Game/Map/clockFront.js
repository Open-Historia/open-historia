/*! Open Historia — hourly front positions in continuous time. AGPL-3.0-or-later (see LICENSE). */
import { forcesCore } from "../../runtime/forces/core/forcesCoreReady.js";
import { laidOver, readDays } from "../../runtime/forces/tree/painted.js";
import { toLat, toLng } from "../../runtime/forces/tree/project.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { passedAt } from "./forcesTaking.js";
import { passageWays } from "./clockMarch.js";
import { placeOnWay } from "./forcesMarchReplay.js";

const empty = { codes: [], depths: [], names: [] };

// The map updates its two sources independently. Moving a counter between
// them when the worker wakes or the day rolls over can leave a blank frame.
// Keep the player's land counters in one source throughout continuous time,
// including while paused, waiting for a route or between forecasts.
export function clockCounters(troops) {
  const still = [], moving = [];
  for (const feature of troops.features) {
    const { mine, fleet } = feature.properties;
    (mine && !fleet ? moving : still).push(feature);
  }
  return {
    still: { type: "FeatureCollection", features: still },
    moving: { type: "FeatureCollection", features: moving },
  };
}

// The worker keeps up to a month of routes for a regular skip. A clock
// commit is already on screen. Feeding it to the skip player sends the
// entire front back to day one at midnight.
export const mapRecord = (forces, last) => {
  if (!forces || last?.mode !== "clock") return forces;
  return { ...forces, tracks: null, days: null, filled: [] };
};

export const hourPositions = (formations, frame) => {
  if (!frame?.day.routes.size) return formations;
  const { day, at } = frame;
  return formations.map(unit => {
    const route = day.routes.get(unit.id);
    if (!route) return unit;
    const [lng, lat] = placeOnWay(route, at);
    return { ...unit, lng, lat };
  });
};

// The commands and their endpoints remain in the save. Trim the visible
// tail of each advance as its division passes bends on the way.
export const hourOrders = (forces, frame) => {
  if (!frame || forces?.clock !== frame.day.clock) return forces;
  const { day, at } = frame;
  const orders = forces.orders.map(saved => {
    const column = day.columns?.get(saved.id);
    const order = column?.target && column.target === saved.target
      ? { ...saved, arrows: column.arrows, slots: column.slots, passed: {} } : saved;
    if (!order.arrows && !order.via?.length) return order;
    let passed;
    for (const id of order.units ?? []) {
      if (day.orders.get(id) !== order.id) continue;
      for (const p of day.routes.get(id) ?? []) {
        if (p.day > at) break;
        if (p.passed) (passed ??= { ...order.passed })[id] = p.passed;
      }
    }
    if (!passed) return order;
    if (order.arrows) return { ...order, passed };
    const through = Math.min(...order.units.map(id => passed[id] ?? 0));
    return { ...order, via: order.via.slice(through) };
  });
  return { ...forces, orders, formations: hourPositions(forces.formations, frame) };
};

// A front is the set of occupied triangles, not a straight interpolation
// between two national borders. Assign only the engine's changed leaves to
// hours, using the same reach and route timing as a normal battle replay.
// Whole-region transfers and surrounded pockets settle with the daily ledger.
export function occupationHours(day, formations, era) {
  if (!day?.ground) return null;
  const changes = readDays(day.ground)?.each[0];
  if (!changes?.size) return null;
  const ways = passageWays(day);
  const owners = new Map();
  for (const unit of formations) {
    if (ways.has(unit.id)) owners.set(unit.id, nameKey(unit.owner));
  }
  const times = new Map();
  const result = new Map();
  for (const [region, { cells, fill }] of changes) {
    if (!cells.length) continue;
    const pairs = new Float64Array(cells.length * 2);
    cells.forEach(([code, depth], index) => {
      pairs[index * 2] = code;
      pairs[index * 2 + 1] = depth;
    });
    const corners = forcesCore().cornersOfCodeBatch(pairs);
    const hours = [];
    cells.forEach((cell, index) => {
      if (fill[index] || !cell[2]) return;
      const owner = nameKey(cell[2]);
      let passage = times.get(owner);
      if (!passage) {
        passage = passedAt({ owner, ways, ownerOf: owners, from: 0, until: 1, none: 1, era });
        times.set(owner, passage);
      }
      const i = index * 6;
      const lng = toLng((corners[i] + corners[i + 2] + corners[i + 4]) / 3);
      const lat = toLat((corners[i + 1] + corners[i + 3] + corners[i + 5]) / 3);
      let when = passage(lng, lat);
      if (when === 1 && Math.abs(lng) > 170) when = passage(lng - Math.sign(lng) * 360, lat);
      const hour = Math.max(1, Math.ceil(when * 24));
      if (hour < 24) (hours[hour] ??= []).push(cell);
    });
    if (hours.length) result.set(region, hours);
  }
  return result.size ? result : null;
}

// Keep the morning immutable. Batches can be skipped while backgrounded or
// revisited after a pause. A new owner never paints outside a changed cell.
export const groundForHour = (morning, changes, hour, holder) => {
  if (!changes || !hour) return morning;
  const out = new Map(morning);
  for (const [id, batches] of changes) {
    const cells = batches.slice(0, hour + 1).flat();
    if (!cells.length) continue;
    const row = morning.get(id);
    const base = row?.base || holder(id);
    const next = laidOver(row?.cells ?? empty, cells, base);
    if (next.codes.length) out.set(id, { base, cells: next });
    else out.delete(id);
  }
  return out;
};
