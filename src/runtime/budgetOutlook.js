/*! Open Historia — the next quarterly review on the player's budget desk. AGPL-3.0-or-later. */
import { factoryStaffing, staffingFor } from "./factoryEmployment.js";
import { payrollPool } from "./factoryPayroll.js";
import { industrialJobs } from "./industryProduct.js";
import { employment, hiringFor } from "./workforce.js";
import { bankFor } from "./monetaryPolicy.js";
import { dailyProjection } from "./dailyEconomy.js";
import { projectIndustry } from "./industryForecast.js";
import { diffGameDays } from "./gameDates.js";
import { expireCrisisControls, priceTrade, rebuilding, tradeMarkets, tradingCountry } from "./modernDayTrade.js";
import { invested, investmentRows } from "./investmentBook.js";
import { settleInvestments } from "./investmentCalendar.js";
import { finishSupplyProjects } from "./productionProgram.js";
import { modernDayFinanceView } from "./modernDayFinance.js";
import { settleSupplyPeriod } from "./strategicReserves.js";

const plain = key => key;
const snapshot = (market, book) => ({
  coverage: (100 - market.shortage) / 100, competitiveness: market.competitiveness / 100,
  readiness: book.allocation.forces.readiness,
  bySector: Object.fromEntries(Object.entries(market.rows).map(([key,row]) => [key, (100-row.shortage)/100])),
});

// Keep local controls and the allocation of existing jobs responsive
// while an edited budget is being quoted. Use the same opening register
// for every draft. No time, payments or markets advance on a slider move.
export function budgetInputs(world, draft, country, book) {
  const view = { ...book, bank: { ...book.bank, ...bankFor(draft,country) } };
  if (!book.workforce) return view;
  const sheet = draft.countryStats[country];
  const pool = payrollPool(world,country,sheet);
  if (!pool) return view;
  const current = employment({ ...pool, hiring:hiringFor(draft,country) },sheet.economy,
    world.modernDayFinance?.byPolity?.[country]?.market);
  const jobs = industrialJobs(world,country,sheet);
  view.workforce = { ...book.workforce, current };
  if (jobs) view.workforce.staffing = factoryStaffing({ ...jobs, priority:staffingFor(draft,country),
    available:current.industry },jobs.product,jobs.capacity);
  return view;
}

// Ranks, cash bookings and order checks only need the current ledger. The
// detailed forecast is for the player's open budget and their own advisor.
// Assume no new orders or treaties. Follow known supply dates, including
// the last partial day of stocks. Never commit the projected accounts.
export function forecastScope(world, country, date, book, { continuous } = {}) {
  if (!book?.workforce || !tradingCountry(world, country) || world.startingStatBaselines ||
      world.customStatGrowthRules?.length || world.projectFundingMode === "nonmonetary") return null;
  const trade = world.modernDayTrade;
  const building = Object.entries(trade?.industry ?? {}).some(([owner, row]) => Array.isArray(row?.builds) &&
    row.builds.some(job => (job?.host || owner) === country || owner === country));
  const investing = investmentRows(world).some(row => invested(row) && row.next <= book.nextReviewDate &&
    (row.host === country || row.investor === country));
  if (!continuous && !building && !investing && !trade?.effects?.[country] && !trade?.sanctions?.length && !world.wars?.length &&
      !world.blockades?.length && !rebuilding(trade, country)) return null;
  const until = book.nextReviewDate;
  const days = diffGameDays(date, until);
  if (!(days > 0 && days <= 92)) return null;
  return { until, building, investing };
}

export function budgetOutlook(world, country, date, book, options) {
  const scope = forecastScope(world, country, date, book, options);
  if (!scope) return book;
  const { building, investing, until } = scope;
  if (options?.continuous) world = priceTrade(world);
  const projection = options?.continuous && dailyProjection(world, country);
  const trade = world.modernDayTrade;
  const markets = tradeMarkets(world);
  const market = markets.get(country);
  if (!market || (!projection && !building && !investing && !market.shortage && !market.undelivered && !market.exportLoss &&
      !market.issuers.length && !market.enemies.length && !market.blockade && !rebuilding(trade, country))) return book;
  const game = { country, gameDate: date, startDate: "2016-01-01" };
  const finished = finishSupplyProjects(world, until, game, plain, plain);
  const projected = projectIndustry(world, finished.world, date, until, { markets });
  const open = expireCrisisControls(projected, until).world;
  const { world: closing } = settleInvestments(open, world, date, until, null);
  const { world: future, reports } = settleSupplyPeriod({
    world:closing, before:world, fromDate:date, toDate:until, game, projection,
  }, plain, plain);
  const later = modernDayFinanceView(future, country, until);
  const nextMarket = tradeMarkets(future).get(country);
  const sheet = future.countryStats[country];
  const entry = future.modernDayFinance?.byPolity?.[country];
  if (!later?.workforce || !nextMarket || entry?.date !== until) return book;
  const depleted = reports[0];
  return { ...book,
    bank: { ...book.bank, projection:sheet.economy, automaticRate:later.bank.rate },
    market: { ...book.market, projection:later.market.current, stability:sheet.stability,
      projectedCycle:later.market.cycle,
      nextCapacity:later.market.capacity, nextImpactMinor:later.market.monthlyImpactMinor },
    workforce: { ...book.workforce, projection:later.workforce.current,
      ...(later.workforce.staffing && { projectedStaffing:later.workforce.staffing }) },
    supplies: { current:snapshot(market, book), projection:snapshot(nextMarket, later),
      ...(depleted && { runsOut:depleted.date, goods:depleted.description.split(", ") }) },
  };
}
