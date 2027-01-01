/*! Open Historia — units for the Modern Day commodity exchanges. AGPL-3.0-or-later. */
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { energyBalances } from "../../server/modernDayEnergyData.js";
import { resourceFigures } from "../../server/modernDayResourcesData.js";
import { emptyPlants, plantCount, plantKinds, readLocations, startingPlants } from "./factoryAtlas.js";
import { openingName, priorEconomies } from "./modernDayNames.js";
import { stockUnits, storeBalances } from "./stockBalances.js";
import { landShares } from "./dividedRegions.js";

// Energy is annual TWh of primary energy equivalent. The other baskets
// have no common physical unit. Count volumes at constant 2016 game prices
// in billions. Never multiply one country's percentage by another's demand.
export const commodityKeys = ["energy", "food", "metals", "industry"];
const shares = { food: .05, metals: .02, industry: .06 };
const original = new Map();
const ordered = Object.keys(openingFigures).sort();
let worldGdp = 0;
for (const name of ordered) {
  const opening = openingFigures[name];
  const gdp = opening.native.gdp;
  const people = opening.native.totalPopulation || opening.mapPopulation;
  const measured = energyBalances[name];
  const estimate = 11.63 * Math.max(200, Math.min(6000, 16 * Math.sqrt(gdp / people)));
  worldGdp += gdp;
  const volume = { energy: people * (measured?.[0] ?? estimate) / 1e9 };
  // Preserve existing whole-point balances in saves and reserve schedules.
  // Only restore measured surpluses that the old 300% display cap cut off.
  const coverage = { ...resourceFigures[name] };
  if (measured?.[1] > 300) coverage.energy = measured[1];
  original.set(name, { volume, coverage, size: Math.sqrt(gdp * people), estimated: !measured });
}

// An index such as 120 means the country has 20% of its own demand left
// to sell. Calibrate the three proxy baskets once across the opening map.
// Never rescale production to meet demand in a smaller or later world.
for (const [sector, share] of Object.entries(shares)) {
  let short = 0, spare = 0, total = 0;
  for (const { coverage, size } of original.values()) {
    const diff = (coverage[sector] - 100) * size;
    short += Math.max(0, -diff);
    spare += Math.max(0, diff);
  }
  for (const { coverage, volume, size } of original.values()) {
    volume[sector] = size * (coverage[sector] > 100 ? 1.15 * short / spare : 1);
    total += volume[sector];
  }
  for (const { volume } of original.values()) volume[sector] *= worldGdp / 1e9 * share / total;
}

export const openingCoverage = (name, sector) => original.get(name)?.coverage[sector];
export const openingVolume = (name, sector) => original.get(name)?.volume[sector] ?? 0;
export const estimatedEnergy = name => original.get(name)?.estimated === true;
export const memberVolume = (world, country, sector) => priorEconomies(world, country).reduce(
  (sum, name) => sum + openingVolume(name, sector), openingVolume(openingName(world, country), sector));

// Commissioned factories increase the demand for energy and inputs at
// their actual location. An unfinished order consumes only its build bill.
// Do not rebuild the whole regional factory book on every market preview.
export function newConsumers(world) {
  const counts = new Map();
  const records = world.modernDayTrade?.industry;
  if (!records) return counts;
  const ownerOf = region => world.groupAreas?.[region] || world.regionOwnershipOverrides?.[region];
  const parts = landShares(world, ownerOf);
  const add = (name, amount) => {
    if (name && amount > 0) counts.set(name, (counts.get(name) || 0) + amount);
  };
  for (const [name, raw] of Object.entries(records)) {
    const plants = emptyPlants();
    for (const kind of plantKinds) {
      const n = raw?.[kind];
      if (Number.isSafeInteger(n) && n > 0 && n <= 10000) plants[kind] = n;
    }
    let left = plantCount(plants);
    if (!left) continue;
    for (const [id, row] of Object.entries(readLocations(raw.locations, plants) ?? {})) {
      const n = plantCount(row);
      left -= n;
      if (parts.has(id)) {
        for (const part of parts.get(id)) add(part.name, n * part.share);
      } else add(ownerOf(id) || name, n);
    }
    // Older builds have no location. They remain with the opening economy.
    add(name, left);
  }
  return counts;
}

const factoryShare = { energy: .26, food: 0, metals: .58, industry: .45 };
export function demandFor(world, country, additions) {
  const home = openingName(world, country);
  const growth = additions.get(country) || 0;
  const members = priorEconomies(world, country);
  const scale = members.reduce((sum, name) => sum + (startingPlants(name)?.scale ?? 0), startingPlants(home).scale);
  const increase = growth / scale;
  const ratios = {}, volumes = {};
  for (const key of commodityKeys) {
    const demand = members.reduce((sum, n) => sum + openingVolume(n, key), openingVolume(home, key));
    ratios[key] = 1 + increase * factoryShare[key];
    volumes[key] = demand * ratios[key];
  }
  return { home, members, ratios, volumes };
}

// On an older save the only known demand is the one at load time.
// Establish it before a purchase, territory change or factory opening.
// Leave other scenarios and already converted accounts untouched.
export function restoreStockDemand(world) {
  const trade = world.modernDayTrade;
  const stocks = trade?.reserves;
  if (!stocks || trade.version !== 1) return world;
  let reserves, consumers;
  for (const [owner, book] of Object.entries(stocks)) {
    if (!commodityKeys.some(k => !book?.basis?.[k] && stockUnits(book, k))) continue;
    if (!original.has(openingName(world, owner))) continue;
    consumers ??= newConsumers(world);
    const { volumes } = demandFor(world, owner, consumers);
    const rows = Object.fromEntries(commodityKeys.map(k => [k, { demand: volumes[k] }]));
    reserves ??= { ...stocks };
    reserves[owner] = storeBalances(book, rows);
  }
  return reserves ? { ...world, modernDayTrade: { ...trade, reserves } } : world;
}
