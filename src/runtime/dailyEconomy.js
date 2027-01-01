/*! Open Historia — Modern Day on the continuous clock, AGPL-3.0-or-later (see LICENSE). */
import { placementRate } from "./workforce.js";
import { fiscalOpening } from "./operatingBudget.js";
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { captureCountryStatsHistory } from "./countryStats.js";
import { advanceCountryStatsInterval } from "./countryStatsProgression.js";
import { diffGameDays } from "./gameDates.js";
import { isModernDayEconomy, needsOpeningIndicators, rankingEconomy } from "./modernDayEconomy.js";
import { activeTradePact, closedTradeRoutes, priceTrade } from "./modernDayTrade.js";
import { advanceModernDayFinance } from "./modernDayFinance.js";
import { refreshFinanceDebtRatios } from "./projectFinanceWorld.js";
import { occupationShares } from "./occupiedHome.js";
import { countriesAtWar } from "./warWeariness.js";

const fold = name => String(name ?? "").trim().toLowerCase();
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const share = x => Number.isFinite(x) ? clamp(x, 0, 1) : 0;
const rate = (x, min, max) => Number(clamp(x, min, max).toFixed(6));

// Every country reads the same snapshot. A large war can disrupt distant
// economies. A trade partner feels a greater share of a damaged market.
// Trade agreements' explicit payments and effects remain with their engine.
function economicConditions(world, baseWorld) {
  const war = countriesAtWar(world.wars);
  const weary = new Map((world.warWeariness ?? []).map(row => [fold(row.country), share(row.value / 100)]));
  const ports = new Map((world.blockades ?? []).map(row => [fold(row.country), share(row.pressure)]));
  const occupied = occupationShares(world);
  const local = new Map();
  let total = 0, disruption = 0;
  for (const [key, sheet] of Object.entries(world.countryStats ?? {})) {
    const gdp = sheet?.economy?.gdp;
    if (!Number.isFinite(gdp) || gdp <= 0 || (world.polityOverrides?.[key]?.status ?? "active") !== "active") continue;
    const name = fold(key);
    const fighting = war.has(name);
    const blockade = ports.get(name) ?? 0;
    const stress = share((fighting ? 0.22 : 0) + 0.3 * (weary.get(name) ?? 0) + 0.7 * (occupied.get(name) ?? 0));
    // A one-off GDP shock (damage, a territorial loss, a project) affects
    // other markets without changing the amount already booked domestically.
    const prior = baseWorld?.countryStats?.[key]?.economy?.gdp;
    const shock = prior > 0 ? clamp((prior - gdp) / prior, -0.25, 0.25) : 0;
    const risk = clamp(stress + 0.5 * blockade + shock, -0.25, 1);
    local.set(name, { stress, blockade, risk, gdp, partners: new Set() });
    total += gdp;
    disruption += gdp * risk;
  }
  // A treaty can outlive a war. The special commercial link stops for
  // each hostile pair, leaving the ordinary worldwide exposure in place.
  const closed = new Map([...closedTradeRoutes(world)].map(([key, others]) => [fold(key), new Set([...others].map(fold))]));
  for (const agreement of world.agreements ?? []) {
    if (!activeTradePact(agreement)) continue;
    const keys = (agreement.parties ?? []).map(fold).filter(key => local.has(key));
    for (const key of keys) {
      for (const other of keys) if (key !== other && !closed.get(key)?.has(other)) local.get(key).partners.add(other);
    }
  }
  return key => {
    const market = local.get(fold(key));
    if (!market) return null;
    const { stress, blockade, partners, gdp, risk } = market;
    const external = total > gdp ? (disruption - gdp * risk) / (total - gdp) : 0;
    let bilateral = 0;
    for (const other of partners) bilateral += local.get(other).risk;
    const exposure = clamp((fiscalOpening(world, key)?.trade ?? 60) / 100, 0, 2);
    const imported = exposure * (external + bilateral / Math.max(1, partners.size));
    return { stress, blockade, imported };
  };
}

// Game parameters, not historical readings. Annual rates move gradually,
// letting the economy recover after a peace or a reopening of ports. The
// blockade engine already charges lost output and customs revenue directly.
function dailyRates(sheet, { stress, blockade, imported }, drag) {
  const current = sheet.economy;
  const growth = current.gdpGrowth ?? 2;
  if (!Number.isFinite(growth) || growth <= -100 || growth > 100) return null;
  const unstable = Number.isFinite(sheet.stability) ? share((40 - sheet.stability) / 40) : 0;
  const pressure = stress + unstable * 0.25;
  const economy = {
    ...current,
    gdpGrowth: rate(growth + (2 + (drag?.gdpGrowth || 0) - growth) / 730 - (20 * pressure + 5 * imported) / 365, -99.99, 100),
  };
  if (Number.isFinite(current.inflation)) {
    const target = 2 + (drag?.inflation || 0) + 16 * pressure + 12 * blockade + 5 * imported;
    economy.inflation = rate(current.inflation + (target - current.inflation) / 365, -100, 1000);
  }
  if (Number.isFinite(current.unemployment)) {
    const target = 5 + (drag?.unemployment || 0) + 9 * pressure + 3 * blockade + 2 * imported + clamp((2 - growth) / 2, -3, 10);
    economy.unemployment = rate(current.unemployment + (target - current.unemployment) / 730, 0, 100);
  }
  return { ...sheet, economy };
}

function dayFor(source, key, sheet, local, hiring) {
  const supply = source.modernDayTrade?.effects?.[key];
  const policy = source.modernDayFinance?.policyEffects?.[key];
  const market = hiring?.effects;
  const drag = policy || market ? Object.fromEntries(["gdpGrowth", "inflation", "unemployment"].map(k =>
    [k, (policy?.[k] || 0) + (supply?.[k] || 0) + (Number.isFinite(market?.[k]) ? market[k] : 0)])) : supply;
  // The payroll review already posted these hires. While the jobs
  // exist, the daily trend must not quietly erase them before review.
  const filled = placementRate(hiring);
  return dailyRates(sheet, local, filled ? { ...drag, unemployment: (drag?.unemployment ?? 0) - filled } : drag);
}

// Quote the player's next review with the same daily progression as the
// clock. Hold foreign events and diplomacy fixed between known changes
// in supplies. Do not write histories or advance the campaign.
export function dailyProjection(world, country) {
  const opening = world.countryStats?.[country];
  if (!opening?.population?.total || opening.customStats || opening.continuity?.progressionBlocked) return;
  const local = economicConditions(world)(country);
  if (!local) return;
  return { country, advance(source, sheet, market, fromDate, toDate) {
    const next = dayFor(source,country,sheet,local,market);
    if (!next) return sheet;
    const result = advanceCountryStatsInterval({ [country]:next }, { fromDate, toDate });
    return result.advanced.length ? result.countryStats[country] : sheet;
  } };
}

// Only the player and countries already followed on a chart need monthly
// samples. Seeded rows alone must not create hundreds of time series.
function monthlyHistory(world, player, date, round) {
  if (!date.endsWith("-01")) return world;
  const countryStats = Object.fromEntries(Object.entries(world.countryStats).filter(([key, sheet]) =>
    key === player || sheet?.continuity?.assessedDate || world.countryStatsHistory?.[key]?.length));
  const { countryStatsHistory } = captureCountryStatsHistory({
    countryStats, countryStatsHistory: world.countryStatsHistory,
  }, { date, round });
  return { ...world, countryStatsHistory };
}

// Called once inside the clock's unpublished day. Only accepted progress
// carries updated rates. The existing per-sheet cursor, fractional carry,
// territorial accounting and debt journal continue to own their totals.
export function advanceDailyEconomy({ world, baseWorld, game, scenarioId, custom, fromDate, toDate, round, projectSpending }) {
  if (!isModernDayEconomy(world, { game, scenarioId, custom }) || game.gameDate !== fromDate
    || diffGameDays(fromDate, toDate) !== 1 || world.projectFundingMode === "nonmonetary"
    || world.customStatGrowthRules?.length || world.startingStatBaselines) return world;
  // Older saves can have only military ratings for many countries. Start
  // otherwise missing markets at their first accepted day, never on load or
  // through retroactive growth. Only the original roster permits projection.
  const available = Object.keys(openingFigures).some(key => !world.countryStats?.[key]?.economy?.gdp
    || needsOpeningIndicators(world.countryStats?.[key]))
    ? rankingEconomy(world, { game, scenarioId, custom }).world : world;
  const source = priceTrade(available);
  const conditions = economicConditions(source, baseWorld);
  const candidates = {};
  for (const [key, sheet] of Object.entries(source.countryStats ?? {})) {
    const local = conditions(key);
    if (!local || !sheet?.population?.total || sheet.customStats || sheet.continuity?.progressionBlocked) continue;
    const next = dayFor(source,key,sheet,local,source.modernDayFinance?.byPolity?.[key]?.market);
    if (next) candidates[key] = next;
  }
  const { countryStats, advanced } = advanceCountryStatsInterval(candidates, { fromDate, toDate });
  if (!advanced.length) return world;
  const stats = { ...world.countryStats };
  for (const key of advanced) stats[key] = countryStats[key];
  const updated = refreshFinanceDebtRatios(advanceModernDayFinance({
    world: { ...source, countryStats: stats }, before: source, constructionSource: baseWorld, game,
    fromDate, toDate, advanced, projectSpending,
  }));
  return monthlyHistory(updated, game.country, toDate, round ?? game.round);
}
