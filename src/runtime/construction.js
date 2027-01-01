/*! Open Historia — a construction queue for each region and plant type. AGPL-3.0-or-later. */
import { refitDays, refitScale, upgradeKind } from "./factoryUpgrades.js";
import { hasBuildingPort, openForBuilding, projectSite, waitingForSlot } from "./factoryMandates.js";

export const SHIFT = 1000;
export const buildingDays = { civil: 180, military: 240, docks: 300, ...refitDays };
export const plantWork = (kind, region) => upgradeKind(kind) && region
  ? Math.max(1, Math.floor(buildingDays[kind] * SHIFT * refitScale(region))) : buildingDays[kind] * SHIFT;
export const SITE_LIMIT = 12;

// Business is the same index as in the budget, not a statutory tax rate.
// At the minimum setting every civilian plant can tender for public work.
// At normal rates a fifth is tied up. Leave the last local builder working
// even in a small economy. Do not round a partial occupation up to a plant.
export function constructionPool(civil, business = 100) {
  const index = Number.isInteger(business) && business >= 60 && business <= 150 ? business : 100;
  const withheld = Math.floor(civil * (index - 60) / 200);
  return { business: index, withheld, available: civil - withheld };
}

const keyOf = row => JSON.stringify([row.host ?? "", row.region ?? "", row.kind]);

// Each plant owns its paid work and its reservation. Grouping is a view,
// so existing saves preserve partial payments even for interleaved jobs.
export function constructionLines(rows) {
  const groups = new Map();
  for (const [index, row] of rows.entries()) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, { key, at: index, positions: [] });
    groups.get(key).positions.push(index);
  }
  return [...groups.values()];
}

// A crew may start the next plant on the day it finishes the previous
// one. Hold the capacity at the line level until actual material shortages
// are known. Otherwise several partly paid plants could open out of order.
export function allocateConstruction(site, civil, speed, layout) {
  const pool = constructionPool(civil, site.business);
  const rows = site.state.builds;
  // A forecast may run thousands of shifts with the same queue.
  // Position lists are immutable. Never reuse yesterday's allocations.
  const lines = layout ? layout.map(({ key, at, positions }) => ({ key, at, positions })) : constructionLines(rows);
  const closed = new Set(site.access?.closed);
  let left = Math.floor(pool.available * speed);
  for (const line of lines) {
    const row = rows[line.at];
    const blocked = !openForBuilding(site, row) || (site.access && (!row.region || closed.has(projectSite(row))));
    const port = (upgradeKind(row.kind) || row.kind) === "docks" && !hasBuildingPort(site, row);
    const candidates = line.positions.filter(i => !rows[i].paused);
    const active = candidates.filter(i => !waitingForSlot(site, rows[i], i));
    line.reason = blocked ? "control" : port ? "port" : !candidates.length || !site.state.pace ? "paused"
      : !active.length ? "slots" : !speed ? "output" : left <= 0 ? "waiting" : "";
    line.active = active;
    const required = active.reduce((sum, i) => sum + plantWork(row.kind, row.region) - rows[i].work, 0);
    line.work = line.reason ? 0 : Math.min(left, SITE_LIMIT * speed, required);
    line.assigned = line.work ? line.work / speed : 0;
    line.done = 0;
    left -= line.work;
  }
  return { ...pool, lines };
}

export function creditConstruction(rows, line, steps) {
  line.done = steps;
  for (const index of line.active) {
    const row = rows[index];
    const used = Math.min(steps, plantWork(row.kind, row.region) - row.work);
    row.work += used;
    steps -= used;
    if (steps === 0) return;
  }
}
