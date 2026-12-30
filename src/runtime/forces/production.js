/*! Open Historia — the morning's deliveries to the armed forces. AGPL-3.0-or-later. */
import { refreshFactoryControl } from "./factoryControl.js";
import { reportedStrength } from "./state.js";
import { nameKey } from "./parties.js";
import { FULL_STRENGTH } from "./constants.js";
import { harboursOf } from "./sealanes.js";
import { factoryDay, materialBalance, materials, openShift, productionTargets } from "../factoryLine.js";
import { copySite, callupNeeds, demandFor, emptyDemand, recordOutput, startWork } from "../industry.js";

// Counts only survivors. A paid delivery must still be there after
// normalization, including in an old campaign with a full roster.
export const rosterRoom = (rows, limit) => limit - rows.reduce((n, row) => n + (row.gone ? 0 : 1), 0);

// The same input can be rehearsed, forecast, split by theatre or replayed
// after an edit. No run is allowed to borrow a previous run's materials.
export function openFactories(sites, day = 0) {
  if (!sites?.length) return null;
  const result = new Map();
  for (const site of sites) {
    result.set(nameKey(site.owner), { ...copySite(site), navies: site.port, day });
  }
  return result;
}

export function productionResult(sites, through) {
  if (!sites) return {};
  const rows = [];
  for (const { changed, owner, state, bills, deliveries, productionDates, port, air } of sites.values()) {
    // A caller may retain this day's result, then continue the same run.
    if (changed) rows.push({ owner, port, air, state: { ...state, builds: state.builds.map(line => ({ ...line })) },
      ...(productionDates?.length && { productionDates: productionDates.slice(), productionThrough: through }),
      bills: bills?.map(bill => ({ ...bill })), deliveries: deliveries?.map(entry => ({ ...entry })) });
  }
  return rows.length ? { production: rows } : {};
}

export function deliverStores(run) {
  const sites = run.factories;
  if (!sites) return;
  const active = new Map();
  function line(key) {
    if (!sites.has(key)) return null;
    if (!active.has(key)) active.set(key, { site: sites.get(key), demand: emptyDemand(), ships: [], wings: [] });
    return active.get(key);
  }
  for (const [key, { state }] of sites) {
    if (state.builds.length || state.spareGear || state.spareVehicles) line(key);
  }
  for (const troop of run.troops) {
    if (troop.gone || troop.strength >= FULL_STRENGTH) continue;
    const job = line(troop.key);
    if (job) demandFor(job.demand, troop.kind, 1 - reportedStrength(troop.strength) / FULL_STRENGTH);
  }
  for (const batch of run.callups) {
    const job = line(nameKey(batch.owner));
    if (job) callupNeeds(job.demand, batch, run.era, run.input.mixOf?.(batch.owner), run.unitTypes);
  }
  const today = run.dateOf(run.day);
  for (const [rows, service] of [[run.hangars, "wings"], [run.yards, "ships"]]) {
    for (const order of rows) {
      const job = line(nameKey(order.owner));
      if (!job) continue;
      startWork(order, today);
      job[service].push(order);
    }
  }
  // Read today's controllers once for all active countries, even if a
  // country builds only equipment today. A landlocked army has no yards.
  refreshFactoryControl(run, active);
  let coastal;
  for (const { site, demand, ships, wings } of active.values()) {
    if (!ships.length && !wings.length && !site.state.builds.length && !demand.divisions) {
      const need = productionTargets(site.state, demand);
      if (!need.gear && !need.vehicles && !demand.gear && !demand.vehicles) continue;
    }
    if (site.navies) {
      if (!coastal) {
        coastal = new Set();
        for (const region of harboursOf(run.atlas).byRegion.keys()) coastal.add(nameKey(run.holders.holder(region)));
      }
      site.port = coastal.has(nameKey(site.owner));
    }
    // A country may place its first order partway through a skip.
    for (let day = site.day; day < run.day; day++) {
      openShift(site, run.dateOf(day));
      for (const key of materials) {
        const flow = site.supplies[key];
        flow.stored += materialBalance(key, flow, flow.stored, site.hold).change;
      }
    }
    openShift(site, today);
    const receipt = factoryDay(site, demand, wings, ships);
    recordOutput(site, run.dateOf(run.day + 1), receipt);
    site.day = run.day + 1;
  }
}
