/*! Open Historia — factory time, materials and finished stores. AGPL-3.0-or-later. */
import { factoryArea, readLocations } from "./factoryAtlas.js";
import { activateUpgrade, commissionPlant, plantGain, readUpgrades, upgradeKind, upgradeRate } from "./factoryUpgrades.js";
import { allocateConstruction, creditConstruction, plantWork, SHIFT } from "./construction.js";
export { buildingDays, plantWork, SHIFT } from "./construction.js";
import { factoryStaffing } from "./factoryEmployment.js";
import { compareGameDates } from "./gameDates.js";
import { roomForStock } from "./stockBalances.js";
import { dailySurplus, RESERVE_DAY, suppliedOutput } from "./modernDayTrade.js";

// These are campaign units. A factory-day is 1,000 whole steps. Work in
// progress, contract prices in cents and issues from stores survive a save
// without rounding through a displayed percentage, currency or date.
export const factories = { civil: "Civilian factories", military: "Military factories", docks: "Dockyards" };
export const stores = { gear: "Field equipment", vehicles: "Military vehicles" };
export const lots = { gear: 100, vehicles: 500 };
export const materials = ["energy", "metals", "industry"];
export const maximumBatch = 24;
export const productionShares = [0, 25, 50, 75, 100];
const item = (gear, vehicles) => ({ gear: gear * lots.gear, vehicles: vehicles * lots.vehicles });
const kits = { infantry: item(100, 10), armor: item(100, 80), artillery: item(80, 35), garrison: item(60, 0) };
export const equipmentFor = kind => Object.hasOwn(kits, kind) ? kits[kind] : kits.infantry;
const integer = (n, high, fallback = 0) => Number.isSafeInteger(n) && n >= 0 && n <= high ? n : fallback;
const quantity = n => integer(n, 1e10);
export const queueWork = row => integer(row?.work, 3650 * SHIFT);
export const unitWork = row => SHIFT * Math.max(1, integer(row?.days, 3650, 1));
export const workDone = row => queueWork(row) >= unitWork(row);
export const priceOf = (key, steps) => rates[key].cents * steps;

// Input coefficients in millionths of national daily demand, per step
// divided by the opening scale of this economy. Expansion increases demand
// on the same mines and power grid. It cannot create new inputs.
const rates = {
  civil:    { cents: 100000, energy: 55, metals: 75, industry: 90 },
  gear:     { cents: 140000, energy: 42, metals: 65, industry: 95 },
  vehicles: { cents: 230000, energy: 64, metals: 105, industry: 110 },
  air:      { cents: 280000, energy: 70, metals: 85, industry: 125 },
  sea:      { cents: 320000, energy: 75, metals: 145, industry: 85 },
};

export function plantState(value) {
  const count = key => integer(value?.[key], 10000);
  const builds = [];
  if (Array.isArray(value?.builds)) {
    for (const row of value.builds) {
      const refit = upgradeKind(row?.kind);
      if (refit ? !factoryArea(row.region) : !Object.hasOwn(factories, row?.kind)) continue;
      builds.push({ kind: row.kind, work: integer(row.work, plantWork(row.kind, row.region) - 1),
        ...(typeof row.region === "string" && factoryArea(row.region) && { region: row.region }),
        ...(typeof row.host === "string" && row.host.trim() && { host: row.host }),
        ...(row.paused === true && { paused: true }) });
    }
  }
  const plants = { civil: count("civil"), military: count("military"), docks: count("docks") };
  const locations = readLocations(value?.locations, plants);
  const upgrades = readUpgrades(value?.upgrades);
  return {
    ...plants, ...(locations && { locations }), ...(upgrades && { upgrades }), builds,
    gear: quantity(value?.gear), vehicles: quantity(value?.vehicles),
    spareGear: integer(value?.spareGear, 100000), spareVehicles: integer(value?.spareVehicles, 100000),
    airShare: productionShares.includes(value?.airShare) ? value.airShare : 50,
    pace: productionShares.includes(value?.pace) ? value.pace : 100,
    revision: integer(value?.revision, 1e9),
  };
}

export function productionTargets(state, demand) {
  return {
    gear: Math.max(0, demand.gear + state.spareGear * lots.gear - state.gear),
    vehicles: Math.max(0, demand.vehicles + state.spareVehicles * lots.vehicles - state.vehicles),
  };
}

export function canEquip(state, kind) {
  const kit = equipmentFor(kind);
  return !state || (state.gear >= kit.gear && state.vehicles >= kit.vehicles);
}

// Charge only troops actually enrolled or restored. A fraction of a
// formation consumes the corresponding fraction of its equipment.
export function equip(state, kind, fraction = 1) {
  if (!state) return fraction;
  const kit = equipmentFor(kind);
  const used = Math.min(fraction, state.gear / kit.gear, kit.vehicles ? state.vehicles / kit.vehicles : 1);
  if (!(used > 0)) return 0;
  state.gear -= Math.ceil(kit.gear * used - 1e-8);
  state.vehicles -= Math.ceil(kit.vehicles * used - 1e-8);
  return used;
}

// Use spare output before it enters strategic reserves. Part of ordinary
// demand is already industrial and can also be contracted once. Released
// stocks can cover the rest, after meeting all ordinary shortages.
const normalQuota = { energy: 60000, metals: 115000, industry: 100000 };
export function materialBalance(key, flow, stored, hold, used = 0) {
  const held = hold || flow.protected === true;
  const draw = held ? 0 : Math.min(stored, flow.need);
  const ordinary = Math.max(0, normalQuota[key] - (flow.need - draw));
  const extra = held ? 0 : stored - draw;
  const available = ordinary + flow.surplus + extra;
  const charge = Math.min(used, flow.surplus) + Math.max(0, Math.min(available, used) - flow.surplus - ordinary);
  const change = Math.min(roomForStock(stored), flow.surplus - draw - charge);
  return { available, ordinary, draw, change };
}

export const unused = () => ({ energy: 0, industry: 0, metals: 0 });
const service = (site, key) => Math.max(0, Math.round((site.base[key] + site.state[key] + (site.access?.[key] ?? 0)) * 10000) / 10000);
export const capacityOf = site => ({
  civil: service(site, "civil"), military: service(site, "military"), docks: site.port ? service(site, "docks") : 0,
});

// First in line gets the first slip or assembly hall. A single hull
// cannot absorb an entire country's shipbuilding capacity. Groups of
// factories can work on different orders at once.
function assign(rows, budget, limit, required, take) {
  let left = budget;
  for (const row of rows) {
    if (!left) break;
    if (row.paused) continue;
    const steps = Math.min(left, limit, Math.max(0, required(row) - queueWork(row)));
    if (steps > 0) {
      take(row, steps);
      left -= steps;
    }
  }
  return budget - left;
}

// Call before each working day and each idle day between orders. For
// ordinary supply the mills have first claim on fuel and metals. An
// unlocked reserve used yesterday cannot also cover this morning's gap.
export function openShift(site, date) {
  const { supplies } = site;
  let index = site.checkpoint ?? 0;
  while (site.changes?.[index] && compareGameDates(site.changes[index].date, date) <= 0) {
    const next = site.changes[index++];
    site.speed = next.speed;
    if (site.access && next.labour !== undefined) site.labour = next.labour;
    site.delays = next.delays;
    if (next.business !== undefined) site.business = next.business;
    for (const key of materials) Object.assign(supplies[key], next.rows[key]);
    site.checkpoint = index;
  }
  const { mill } = supplies.industry;
  if (!mill || !Number.isFinite(mill.missing)) return;
  const gap = row => Math.max(0, row.gap - (site.hold || row.protected ? 0 : row.stored * 100 / RESERVE_DAY));
  const output = suppliedOutput(mill.capacity, mill.imports, mill.missing, mill.damage, gap(supplies.energy), gap(supplies.metals));
  supplies.industry.need = output.need;
  supplies.industry.surplus = dailySurplus({ ...output, exported: mill.exported });
}

// Called with private mutable copies only, in the engine and its previews.
// Existing ship and wing orders are the actual production lines.
export function factoryDay(site, demand, wings = [], ships = [], layout, labour = site.labour) {
  const { state, base, supplies } = site;
  const capacity = capacityOf(site);
  const speed = Math.round(site.speed * state.pace / 100);
  // A paused naval service cannot transfer its civilian trades to the
  // other employers. Use dockyard jobs on the same basis as the budget.
  const staffing = factoryStaffing(labour, site.product, site.equipment?.payroll ??
    (site.port ? capacity : { ...capacity, docks: service(site, "docks") }));
  const output = kind => {
    const filled = staffing?.lines[kind].ratio ?? 1;
    return Math.round(speed * filled * upgradeRate(capacity[kind] * filled, site.access?.upgraded?.[kind]));
  };
  const civilSpeed = output("civil"), navalSpeed = output("docks"), militarySpeed = output("military");
  const scale = base.scale;
  const actions = [];
  const needed = productionTargets(state, demand);
  const add = (key, work, row = null) => { if (work > 0) actions.push({ key, work, row }); };
  const make = key => (row, steps) => add(key, steps, row);
  const building = state.builds.length ? allocateConstruction(site, capacity.civil, civilSpeed, layout) : null;
  if (building) for (const line of building.lines) add("civil", line.work, line);
  if (site.port) assign(ships, Math.floor(capacity.docks * navalSpeed), 3 * navalSpeed, unitWork, make("sea"));

  // Aircraft and ground forces share a finite pool. Idle shares are lent
  // to the other line unless the player explicitly set that line to zero.
  const military = Math.floor(capacity.military * militarySpeed);
  const requested = needed.gear + needed.vehicles;
  const air = state.airShare > 0 && site.air
    ? Math.max(Math.floor(military * state.airShare / 100), military - requested) : 0;
  const allocated = assign(wings, air, 3 * militarySpeed, unitWork, make("air"));
  const land = site.air && state.airShare === 100 ? 0 : Math.min(requested, military - allocated);
  if (land > 0) {
    // Fulfil military requisitions first. A large peacetime reserve
    // target must never starve a division waiting for its last vehicles.
    const urgentGear = Math.max(0, demand.gear - state.gear);
    const urgentVehicles = Math.max(0, demand.vehicles - state.vehicles);
    const urgent = urgentGear + urgentVehicles;
    const gear = land <= urgent ? Math.round(land * urgentGear / urgent)
      : urgentGear + Math.round((land - urgent) * (needed.gear - urgentGear) / (requested - urgent));
    add("gear", gear);
    add("vehicles", land - gear);
  }

  const gross = unused(), available = unused();
  const next = { cost: 0, spent: {}, work: {}, used: unused(), available, limited: [], completed: [] };
  if (building) next.building = building;
  if (staffing) next.staffing = staffing;
  // Ration the affected lines first. Idle shifts neither cost the
  // treasury nor consume scarce common inputs needed by other lines.
  for (const action of actions) {
    const delay = site.delays?.[action.key];
    if (delay) {
      // A positive productivity factor must not round the very last
      // fraction of a shift down to zero forever. The physical stock
      // check below still has to pay for every single step.
      action.work = delay.idle >= 100 ? 0 : Math.max(1, Math.floor(action.work * (100 - delay.idle) / 100 + 1e-8));
      (next.delays ??= {})[action.key] = delay;
    }
  }
  for (const { key, work } of actions) {
    for (const k of materials) gross[k] += rates[key][k] * work;
  }
  let fraction = 1;
  for (const k of materials) {
    const flow = supplies[k];
    available[k] = materialBalance(k, flow, flow.stored, site.hold).available;
    const possible = available[k] * scale;
    if (gross[k] > possible) {
      next.limited.push(k);
      fraction = Math.min(fraction, possible / gross[k]);
    }
  }
  // With a shared shortage, a line one step from completion used to
  // receive floor(1 * fraction) every single day. Give sub-step shares
  // one whole step in queue order where all three inputs are in stock.
  // Reserve those inputs before dividing the rest, so this never grants
  // extra work, spends material twice or draws from an empty reserve.
  if (fraction > 0 && fraction < 1) {
    let remaining;
    for (const action of actions) {
      if (!action.work || action.work * fraction + 1e-8 >= 1) continue;
      remaining ??= Object.fromEntries(materials.map(k => [k, available[k] * scale]));
      const rate = rates[action.key];
      action.minimum = materials.every(k => remaining[k] >= rate[k]) ? 1 : 0;
      for (const k of materials) {
        remaining[k] -= rate[k] * action.minimum;
        gross[k] -= rate[k] * action.work;
      }
    }
    if (remaining) {
      fraction = 1;
      for (const k of materials) if (gross[k] > remaining[k]) fraction = Math.min(fraction, remaining[k] / gross[k]);
    }
  }
  for (const { key, work, row, minimum } of actions) {
    const steps = minimum ?? Math.floor(work * fraction + 1e-8);
    if (!steps) continue;
    if (key === "civil") creditConstruction(state.builds, row, steps);
    else if (row) row.work = queueWork(row) + steps;
    else state[key] += steps;
    const price = priceOf(key, steps);
    next.cost += price;
    next.spent[key] = (next.spent[key] || 0) + price;
    next.work[key] = (next.work[key] || 0) + steps;
    for (const k of materials) next.used[k] += rates[key][k] * steps;
  }
  for (const k of materials) {
    next.used[k] = Math.ceil(next.used[k] / scale);
    const flow = supplies[k];
    flow.stored += materialBalance(k, flow, flow.stored, site.hold, next.used[k]).change;
  }
  if (next.work.civil) {
    state.builds = state.builds.filter(row => {
      if (row.work < plantWork(row.kind, row.region)) return true;
      const at = next.completed.length;
      if (row.region) (next.builtAt ??= [])[at] = row.region;
      if (row.host) {
        // The sponsor pays this bill. Only the recipient gains a plant,
        // starting after every country has finished today's work.
        (next.recipients ??= [])[at] = row.host;
      } else {
        commissionPlant(state, row.region, row.kind);
        if (row.region) {
          const refit = upgradeKind(row.kind);
          if (refit) activateUpgrade(site, refit);
          const gain = refit ? "upgraded" : "opened";
          next[gain] = (next[gain] ?? 0) + plantGain(factoryArea(row.region), row.kind);
        }
      }
      next.completed.push(row.kind);
      return false;
    });
  }
  return next;
}
