/*! Open Historia — manufacturing value added within the existing GDP. AGPL-3.0-or-later. */
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { withDerivedWholeGdpPerCapita } from "../../server/nationalStatNumbers.js";
import { nameKey } from "./forces/parties.js";
import { isCanonicalGameDate } from "./gameDates.js";
import { manufacturingShare, plantKinds, plantProduct } from "./factoryAtlas.js";
import { equipmentOf, fitted, plantGain, readEquipment, upgradeKind, upgrades, upgradeShare, upgradeValue } from "./factoryUpgrades.js";
import { factoryRegions } from "./factoryRegions.js";
import { openingName, priorEconomies } from "./modernDayNames.js";
import { outputFactor, employment } from "./workforce.js";
import { payrollPool } from "./factoryPayroll.js";
import { factoryStaffing, staffedValue, staffingBasis, staffingFor } from "./factoryEmployment.js";
import { tradeEnabled } from "./modernDayTrade.js";
import { supportedSheet } from "./projectAllowance.js";

// Never book the same transfer against both territorial components and
// the aggregate manufacturing series. A custom valuation stays authoritative.
const aggregate = sheet => supportedSheet(sheet) && !sheet.territorialScope && sheet.territorialComponents === undefined &&
  sheet.population?.coreIntegrated === undefined && sheet.population?.otherTerritories === undefined &&
  !Object.keys(sheet.continuity ?? {}).some(k => k.startsWith("territorial") || k === "semanticSplitComponents");
const valid = amount => Number.isSafeInteger(amount) && amount >= 0;
const rateOf = (world, country, market) => {
  const interruption = world.modernDayTrade?.effects?.[country]?.industrialLoss;
  const available = Number.isFinite(interruption) ? Math.min(1, Math.max(0, 1 - interruption)) : 1;
  return outputFactor(market, "industry") * available;
};

function originalBasis(home) {
  const share = manufacturingShare(home);
  if (!share) return null;
  const opening = openingFigures[home].native.gdp;
  const base = Math.round(opening * share.value);
  return { base, other: opening - base, estimated: share.estimated };
}

// All member factories are already in the combined GDP. Carry their
// non-manufacturing base too, even if an occupier holds some of the plants.
export function basisOf(world, country) {
  const basis = originalBasis(openingName(world, country));
  if (!basis) return null;
  for (const home of priorEconomies(world, country)) {
    const member = originalBasis(home);
    if (!member) return null;
    basis.base += member.base;
    basis.other += member.other;
    basis.estimated ||= member.estimated;
  }
  return basis;
}

// A volume index over the existing national sheet. Only the ratio of
// two consecutive readings affects GDP. Growth, edits, project benefits
// and earlier shocks outside manufacturing all survive the next reading.
// Use whole dollars in the ledger and round just once at the final write.
function scale(gdp, before, now) {
  if (before === now) return gdp;
  const divisor = BigInt(before);
  const value = Number((BigInt(gdp) * BigInt(now) + divisor / 2n) / divisor);
  return Number.isSafeInteger(value) ? Math.max(1, value) : gdp;
}

export function industrialJobs(world, country, sheet) {
  if (!aggregate(sheet)) return null;
  const nation = factoryRegions(world)?.nations.get(nameKey(country));
  const basis = nation && staffingBasis(world, country);
  if (!basis) return null;
  const { civil, military, docks, product, payroll } = nation;
  return { basis, capacity: payroll ?? { civil, military, docks }, product: Math.round(product), priority: staffingFor(world, country) };
}

// Use the most productive tools first. An empty new workshop must not
// take workers off modernised lines or erase part of a paid upgrade.
function staffedUpgrades(basis, available, priority, product, bonus, stock, rates) {
  if (!bonus) return 0;
  const ceiling = staffedValue(basis, available, product) * upgradeShare;
  const assignments = stock?.gains && factoryStaffing({ basis, available, priority }, product, stock.payroll ?? stock.capacity);
  if (!assignments) return Math.min(ceiling, bonus);
  let earned = 0;
  for (const k of plantKinds) {
    const active = stock.capacity[k] * assignments.lines[k].ratio;
    const share = stock.upgraded[k] ? Math.min(1, active / stock.upgraded[k]) : 0;
    earned += stock.gains[k] * share;
    if (rates) rates[k] = share;
  }
  // With very different local wage levels even the active tools cannot
  // earn more than 20% of the country's staffed production. Keep the
  // same scale on the regional map as in the national accounts.
  const actual = Math.min(ceiling, bonus, earned);
  if (rates && actual < earned) for (const k of plantKinds) rates[k] *= actual / earned;
  return actual;
}

export function productionCalendar(world, before, game, from, until) {
  if (game?.humanCountries?.length > 1 || !tradeEnabled(world, { game, scenarioId: game?.scenarioId ?? "default" })) return null;
  const final = factoryRegions(world);
  if (!final) return null;
  const opening = before && factoryRegions(before);
  const plans = new Map();
  return (country, sheet) => {
    if (!aggregate(sheet)) return null;
    if (plans.has(country)) return plans.get(country);
    const basis = basisOf(world, country);
    if (!basis) return null;
    const key = nameKey(country);
    const close = Math.round(final.nations.get(key)?.product ?? 0);
    const start = opening ? Math.round(opening.nations.get(key)?.product ?? 0) : close;
    const finalBonus = Math.round(final.nations.get(key)?.bonus ?? 0);
    const startBonus = opening ? Math.round(opening.nations.get(key)?.bonus ?? 0) : finalBonus;
    // The worker posts one reading per changed morning, never the number
    // of idle days. Closing borders and the ratified treaty always win.
    const record = world.modernDayTrade?.industry?.[country];
    const dated = record?.productionDates;
    const through = isCanonicalGameDate(record?.productionThrough) ? record.productionThrough : "";
    const entries = Array.isArray(dated) && through > from
      ? dated.filter(row => Array.isArray(row) && isCanonicalGameDate(row[0]) && row[0] <= through && valid(row[1]))
        .sort((a, b) => a[0].localeCompare(b[0])) : [];
    const at = date => entries.findLast(([d]) => d <= date) ?? entries[0];
    const closing = date => date === until && through <= date;
    const finalStock = finalBonus && equipmentOf(final.nations.get(key));
    const startStock = startBonus && (opening ? equipmentOf(opening.nations.get(key)) : finalStock);
    const priority = staffingFor(world, country);
    const plan = {
      ...basis, workforce: staffingBasis(world, country),
      boundary(a, b, next, frame, last, openingSheet) {
        // Even a two-day embargo can reprice debt after its first day.
        // Settle that opening day separately, then batch unchanged days.
        if (next < b) {
          const pool = payrollPool(frame, country, openingSheet);
          const available = employment(pool, openingSheet.economy, last?.market)?.industry;
          const active = this.output(next, available);
          if (Math.round(active * rateOf(frame, country, last?.market)) !==
              (valid(last?.manufacturing) ? last.manufacturing : basis.base)) return next;
        }
        return entries.find(([date]) => date > a && date < b)?.[0] ?? b;
      },
      value: date => closing(date) ? close : at(date)?.[1] ?? start,
      bonus(date) {
        if (closing(date)) return finalBonus;
        const row = at(date);
        return !row ? startBonus : valid(row[2]) ? row[2] : 0;
      },
      output(date, workers) {
        const amount = this.value(date), bonus = this.bonus(date);
        const active = staffedValue(this.workforce, workers, amount);
        if (!bonus) return active;
        const stock = closing(date) ? finalStock : entries.length ? readEquipment(at(date)?.[3]) : startStock;
        return active + staffedUpgrades(this.workforce, workers, priority, amount, bonus, stock);
      },
    };
    plans.set(country, plan);
    return plan;
  };
}

export function postProduction(plan, world, country, sheet, last, market, date, available) {
  if (!plan) return { sheet };
  const active = plan.output(date, available);
  const output = Math.round(active * rateOf(world, country, market));
  if (!valid(output) || !valid(plan.other + output)) return { sheet };
  const prior = valid(last?.manufacturing) && valid(plan.other + last.manufacturing) ? last.manufacturing : plan.base;
  const current = sheet.economy.gdp;
  const gdp = scale(current, plan.other + prior, plan.other + output);
  const next = gdp === current ? sheet : withDerivedWholeGdpPerCapita({ ...sheet, economy: { ...sheet.economy, gdp } });
  // Today's interruption must not shrink the trading network used to
  // measure the same interruption tomorrow. Keep the productive base,
  // including new sites, for the duration of a shortage only.
  const potential = Math.round(active * outputFactor(market, "industry"));
  const tradeGdp = potential > output && valid(plan.other + potential)
    ? scale(current, plan.other + prior, plan.other + potential) : undefined;
  return { sheet: next, manufacturing: output, tradeGdp };
}

// The overview, map and a proposed building use the same local productivity
// and national price scale. The displayed value is annual output, not cash.
export function industryProduct(world, country) {
  const sheet = world.countryStats?.[country];
  if (!aggregate(sheet)) return null;
  const book = factoryRegions(world);
  const nation = book?.nations.get(nameKey(country));
  const basis = basisOf(world, country);
  if (!basis || !nation) return null;
  const last = world.modernDayFinance?.byPolity?.[country];
  const rate = rateOf(world, country, last?.market);
  const index = basis.other + (valid(last?.manufacturing) ? last.manufacturing : basis.base);
  const factor = sheet.economy.gdp / index * rate;
  const workers = employment(payrollPool(world, country, sheet), sheet.economy, last?.market)?.industry;
  const jobs = staffingBasis(world, country);
  const bonus = nation.bonus ?? 0;
  const stock = equipmentOf(nation);
  const priority = staffingFor(world, country);
  const rates = {};
  const staffed = staffedValue(jobs, workers, nation.product);
  const improved = staffedUpgrades(jobs, workers, priority, nation.product, bonus, stock, rates);
  const active = staffed + improved;
  const standard = Math.max(0, nation.product - improved / upgradeShare);
  const regularRate = standard ? Math.min(1, Math.max(0, staffed - improved / upgradeShare) / standard) : 0;
  const value = Math.round(active * factor);
  function placement(row, kind, count = 1) {
    const gain = plantGain(row, kind) * count;
    const refit = upgradeKind(kind);
    const amount = refit ? nation.product : nation.product + gain;
    const after = fitted(stock, kind, gain, count);
    const next = staffedValue(jobs, workers, amount) + staffedUpgrades(jobs, workers, priority, amount,
      refit ? bonus + gain : bonus, after);
    const change = Math.round((next - active) * factor);
    if (refit || !jobs) return { change };
    // These are transfers between lines, not new employment. New applicants
    // and changes of sector are posted separately at the quarterly review.
    const payroll = { basis:jobs, available:workers, priority };
    const before = factoryStaffing(payroll, nation.product, stock.payroll ?? stock.capacity);
    const open = factoryStaffing(payroll, amount, after.payroll ?? after.capacity);
    if (!before || !open) return { change };
    const transferred = plantKinds.reduce((sum,k) => sum + Math.max(0, before.lines[k].filled - open.lines[k].filled), 0);
    return { change, jobs: open.required - before.required, vacancies: open.vacant - before.vacant, transferred };
  }
  return {
    value, booked: Math.round((index - basis.other) * sheet.economy.gdp / index),
    rate, estimated: basis.estimated, lost: Math.round(nation.lost * factor), occupied: Math.round(nation.occupied * factor),
    idle: Math.max(0, Math.round((nation.product + bonus) * factor) - value),
    modernisation: Math.round(improved * factor),
    area(row) {
      const extra = !row.upgrades ? 0 : rates.civil === undefined ? upgradeValue(row) :
        plantKinds.reduce((sum,k) => sum + plantGain(row, upgrades[k]) * (row.upgrades[k] ?? 0) * rates[k], 0);
      const modern = extra / upgradeShare;
      const base = Math.max(0, plantProduct(row) - modern);
      return Math.round((base * regularRate + modern + extra) * factor);
    },
    upgradedValue(weights) {
      return Math.round(staffedUpgrades(jobs, workers, weights, nation.product, bonus, stock) * factor);
    },
    placement,
    expansion: (row, kind, count) => placement(row, kind, count).change,
    share: value / (value + basis.other * sheet.economy.gdp / index),
  };
}
