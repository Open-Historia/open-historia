/*! Open Historia — manufacturing value added within the existing GDP. AGPL-3.0-or-later. */
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { withDerivedWholeGdpPerCapita } from "../../server/nationalStatNumbers.js";
import { nameKey } from "./forces/parties.js";
import { isCanonicalGameDate } from "./gameDates.js";
import { manufacturingShare, plantProduct, plantWeights } from "./factoryAtlas.js";
import { factoryRegions } from "./factoryRegions.js";
import { openingName, priorEconomies } from "./modernDayNames.js";
import { outputFactor } from "./workforce.js";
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
    // The worker posts one reading per changed morning, never the number
    // of idle days. Closing borders and the ratified treaty always win.
    const record = world.modernDayTrade?.industry?.[country];
    const dated = record?.productionDates;
    const through = isCanonicalGameDate(record?.productionThrough) ? record.productionThrough : "";
    const entries = Array.isArray(dated) && through > from
      ? dated.filter(row => Array.isArray(row) && isCanonicalGameDate(row[0]) && row[0] <= through && valid(row[1]))
        .sort((a, b) => a[0].localeCompare(b[0])) : [];
    const plan = {
      ...basis,
      boundary(a, b, next, frame, last) {
        // Even a two-day embargo can reprice debt after its first day.
        // Settle that opening day separately, then batch unchanged days.
        if (next < b && Math.round(this.value(next) * rateOf(frame, country, last?.market)) !==
          (valid(last?.manufacturing) ? last.manufacturing : basis.base)) return next;
        return entries.find(([date]) => date > a && date < b)?.[0] ?? b;
      },
      value: date => date === until && through <= date ? close :
        entries.findLast(([d]) => d <= date)?.[1] ?? entries[0]?.[1] ?? start,
    };
    plans.set(country, plan);
    return plan;
  };
}

export function postProduction(plan, world, country, sheet, last, market, date) {
  if (!plan) return { sheet };
  const output = Math.round(plan.value(date) * rateOf(world, country, market));
  if (!valid(output) || !valid(plan.other + output)) return { sheet };
  const prior = valid(last?.manufacturing) && valid(plan.other + last.manufacturing) ? last.manufacturing : plan.base;
  const current = sheet.economy.gdp;
  const gdp = scale(current, plan.other + prior, plan.other + output);
  const next = gdp === current ? sheet : withDerivedWholeGdpPerCapita({ ...sheet, economy: { ...sheet.economy, gdp } });
  // Today's interruption must not shrink the trading network used to
  // measure the same interruption tomorrow. Keep the productive base,
  // including new sites, for the duration of a shortage only.
  const potential = Math.round(plan.value(date) * outputFactor(market, "industry"));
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
  const value = Math.round(nation.product * factor);
  return {
    value, booked: Math.round((index - basis.other) * sheet.economy.gdp / index),
    rate, estimated: basis.estimated, lost: Math.round(nation.lost * factor), occupied: Math.round(nation.occupied * factor),
    area: row => Math.round(plantProduct(row) * factor),
    expansion: (row, kind, count = 1) => Math.round(row.unit * plantWeights[kind] * count * factor),
    share: value / (value + basis.other * sheet.economy.gdp / index),
  };
}
