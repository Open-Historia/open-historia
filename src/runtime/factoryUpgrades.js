/*! Open Historia — equipment fitted to operating factories. AGPL-3.0-or-later. */
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { emptyPlants, factoryArea, newUnitLimit, plantCount, plantKinds, plantWeights, readLocations, recordPlant, startingPlants } from "./factoryAtlas.js";

// Each physical factory can be refitted once. A refit changes output
// per shift, never the number of sites, workers, slots or ship berths.
export const upgrades = { civil:"refitCivil", military:"refitMilitary", docks:"refitDocks" };
export const upgradeTitles = {
  refitCivil:"Civilian factory modernisation",
  refitMilitary:"Military factory modernisation",
  refitDocks:"Dockyard modernisation",
};
export const upgradeShare = .20;
export const upgradeKind = kind => kind === "refitCivil" ? "civil"
  : kind === "refitMilitary" ? "military" : kind === "refitDocks" ? "docks" : null;

export const refitDays = { refitCivil:72, refitMilitary:96, refitDocks:120 };
const scales = new Map();

// A complete refit of a 2016 estate costs at most 4% of opening GDP.
// Scale the work, materials and price together. Even a very small state
// has one starting workshop, often much smaller than a standard factory.
// A capture, budget edit or economic downturn never reprices a paid job.
export function refitScale(region) {
  const area = factoryArea(region);
  if (!area) return 1;
  if (scales.has(area.home)) return scales.get(area.home);
  const base = startingPlants(area.home);
  const days = plantKinds.reduce((sum,k) => sum + base[k] * refitDays[upgrades[k]], 0);
  const limit = openingFigures[area.home].native.gdp * .04 / (days * 1_000_000);
  const scale = Math.min(1, area.unit / newUnitLimit, limit);
  scales.set(area.home, scale);
  return scale;
}

export const refitsLeft = (area, kind) => area && plantKinds.includes(kind)
  ? Math.max(0, area[kind] - (area.upgrades?.[kind] ?? 0) - (area.refitting?.[kind] ?? 0)) : 0;

export function readUpgrades(raw) {
  // A transfer can separate the commissioning authority from the original
  // builder. Final counts are capped at the physical stock in each region.
  return readLocations(raw, { civil:10000, military:10000, docks:10000 });
}

export function assignUpgrades(areas, locations) {
  for (const [id, values] of Object.entries(locations ?? {})) {
    const row = areas.get(id);
    if (!row || !plantCount(row)) continue;
    const next = row.upgrades ??= emptyPlants();
    for (const kind of plantKinds) next[kind] = Math.min(row[kind], next[kind] + values[kind]);
  }
}

// The district's other businesses keep their own value. Only a paid
// factory line earns the extra output, at its own local unit price.
export function upgradeValue(area, values = area.upgrades) {
  if (!values) return 0;
  let amount = 0;
  for (const kind of plantKinds) amount += (values[kind] ?? 0) * plantWeights[kind];
  return amount * area.unit * upgradeShare;
}

export function plantGain(area, kind) {
  const base = upgradeKind(kind);
  return area.unit * plantWeights[base || kind] * (base ? upgradeShare : 1);
}

export function upgradeRate(active, count) {
  return active > 0 && count > 0 ? 1 + upgradeShare * Math.min(1, count / active) : 1;
}

// These are campaign receipts. Store them with the operator's other
// territorial records even when another government paid for the work.
export function commissionPlant(state, region, work) {
  const kind = upgradeKind(work);
  if (!kind) {
    state[work] = (state[work] || 0) + 1;
    if (region) recordPlant(state, region, work);
  } else if (factoryArea(region)) {
    const row = { ...emptyPlants(), ...state.upgrades?.[region] };
    row[kind]++;
    state.upgrades = { ...state.upgrades, [region]:row };
  }
}

// A completion can happen during a forecast. Never mutate the shared
// morning ledger when applying a result to the next shift.
export function activateUpgrade(site, kind) {
  if (!site.access) return;
  const upgraded = { ...emptyPlants(), ...site.access.upgraded };
  upgraded[kind]++;
  site.access = { ...site.access, upgraded };
}

// A 2016 counter can stand for a whole industrial district. Keep those
// existing jobs in their original branch. A new plant adds only its own
// payroll weight, even when it opens in an entirely different branch.
export function addPayroll(total, row, access) {
  const values = total.payroll ??= emptyPlants();
  const base = row.district && factoryArea(row.id);
  const district = base ? row.district / plantKinds.reduce((sum,k) => sum + base[k] * plantWeights[k], 0) : 0;
  for (const k of plantKinds) {
    values[k] += ((row[k] ?? 0) * row.unit + (base?.[k] ?? 0) * district) * plantWeights[k] * access;
  }
}

// Preserve the value and the physical count of refits separately. A
// dockyard's output cannot be unlocked by staffing the civilian branch.
// Both reads of territorial control use the same local productivity.
export function addEquipment(total, row, access) {
  const count = total.upgraded ??= emptyPlants();
  const values = total.gains ??= emptyPlants();
  for (const kind of plantKinds) {
    const units = (row.upgrades[kind] ?? 0) * access;
    count[kind] += units;
    values[kind] += units * plantGain(row, upgrades[kind]);
  }
  total.bonus = (total.bonus ?? 0) + upgradeValue(row) * access;
}

// Compact, immutable snapshots only on the dates when a site changes.
// The operating counts may be fractional in a divided region.
export function equipmentOf(total) {
  if (!total) return null;
  const { civil, military, docks, payroll, upgraded, gains } = total;
  return { capacity: { civil, military, docks }, ...(payroll && { payroll }), ...(gains && { upgraded, gains }) };
}

export function fitted(stock, work, value, count = 1) {
  if (!stock) return null;
  const kind = upgradeKind(work);
  const increase = (key, k, amount) => ({ ...(stock[key] ?? emptyPlants()), [k]: (stock[key]?.[k] ?? 0) + amount });
  if (!kind) return { ...stock, capacity: increase("capacity", work, count),
    ...(stock.payroll && { payroll: increase("payroll", work, value) }) };
  return { ...stock, upgraded: increase("upgraded", kind, count), gains: increase("gains", kind, value) };
}

export function readEquipment(row) {
  if (!row?.capacity || (row.upgraded && !row.gains) || (!row.upgraded && row.gains)) return null;
  const amount = n => Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
  for (const k of plantKinds) {
    if (!amount(row.capacity[k]) || (row.payroll && !amount(row.payroll[k]))) return null;
    if (row.gains && (!amount(row.gains[k]) || !amount(row.upgraded[k]) ||
        row.upgraded[k] > row.capacity[k] + 1e-6 || (row.gains[k] && !row.upgraded[k]))) return null;
  }
  return row;
}
