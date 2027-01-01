/*! Open Historia — construction calendar and daily charges. AGPL-3.0-or-later. */
import { addGameDays, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { rebuilding, sectors } from "./modernDayTrade.js";

export const SUPPLY_PROJECT_DAYS = 90;
export const PROGRAM_SIZE = 4;
const priced = row => Number.isSafeInteger(row?.cost) && row.cost > 0;
const scheduled = row => priced(row) && row.billing === "daily" && Object.hasOwn(sectors, row.key)
  && Number.isSafeInteger(row.serial) && row.serial > 0;
export const validSupplyProject = row => row && Object.hasOwn(sectors, row.key) && isCanonicalGameDate(row.due)
  && (row.billing == null || scheduled(row));

export function productionQueue(world, country) {
  const ledger = world?.modernDayTrade;
  const rows = ledger?.queues?.[country];
  if (!validSupplyProject(ledger?.projects?.[country]) || !Array.isArray(rows)) return [];
  const seen = new Set([ledger.projects[country].serial]);
  return rows.filter(row => {
    if (!scheduled(row) || seen.has(row.serial)) return false;
    seen.add(row.serial);
    return true;
  }).slice(0, PROGRAM_SIZE - 1);
}

export const phaseStart = due => addGameDays(due, -SUPPLY_PROJECT_DAYS);
const elapsed = (row, date) => Math.max(0, Math.min(SUPPLY_PROJECT_DAYS, diffGameDays(phaseStart(row.due), date)));
export function phaseProgress(due, date) {
  return Math.min(99, Math.floor(100 * elapsed({ due }, date) / SUPPLY_PROJECT_DAYS));
}

export function productionSchedule(world, country) {
  const current = world?.modernDayTrade?.projects?.[country];
  if (!validSupplyProject(current)) return [];
  return [current, ...productionQueue(world, country).map((row, i) => ({
    ...row, due: addGameDays(current.due, (i + 1) * SUPPLY_PROJECT_DAYS),
  }))];
}

// Resolve the work at each position from today's damage. Reordering or
// losing more capacity can change which projects restore existing industry.
// Only the receipt records the work permanently, on completion.
export function productionTasks(world, country) {
  let damage = rebuilding(world.modernDayTrade, country);
  return productionSchedule(world, country).map(row => {
    if (row.key !== "industry" || !damage) return row;
    damage -= 10;
    return { ...row, repair: true };
  });
}

// Price is locked in cents on confirmation. Difference of cumulative
// amounts puts every rounding cent back, even across a save or a time skip.
// Legacy orders without a billing mode were paid in full at placement.
const accrued = (row, days) => BigInt(row.cost) * BigInt(days) / BigInt(SUPPLY_PROJECT_DAYS);
export function constructionCharge(schedule, from, to) {
  let total = 0n;
  for (const row of schedule) {
    if (row.billing !== "daily") continue;
    total += accrued(row, elapsed(row, to)) - accrued(row, elapsed(row, from));
  }
  return total;
}

export function constructionForecast(schedule, date, days = 30) {
  if (!schedule.length || !isCanonicalGameDate(date)) return 0n;
  const end = addGameDays(date, days);
  return end ? constructionCharge(schedule, date, end) : 0n;
}

export function constructionReceipt(row, date) {
  if (!priced(row)) return {};
  if (row.billing !== "daily") return { paidMinor: row.cost };
  const days = elapsed(row, date);
  const paidMinor = Number(accrued(row, days));
  const next = Math.min(days + 1, SUPPLY_PROJECT_DAYS);
  return {
    costMinor: row.cost, paidMinor, remainingMinor: row.cost - paidMinor,
    dailyMinor: Number(accrued(row, next)) - paidMinor,
  };
}
