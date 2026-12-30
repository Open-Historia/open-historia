/*! Open Historia — the next quarterly review on the player's budget desk. AGPL-3.0-or-later. */
import { industryDesk, forecastProduction } from "./industryForecast.js";
import { postedIndustry } from "./industry.js";
import { diffGameDays } from "./gameDates.js";
import { expireCrisisControls, rebuilding, tradeMarkets, tradingCountry } from "./modernDayTrade.js";
import { finishSupplyProjects } from "./productionProgram.js";
import { modernDayFinanceView } from "./modernDayFinance.js";
import { settleSupplyPeriod } from "./strategicReserves.js";

const plain = key => key;
const snapshot = (market, book) => ({
  coverage: (100 - market.shortage) / 100, competitiveness: market.competitiveness / 100,
  readiness: book.allocation.forces.readiness,
  bySector: Object.fromEntries(Object.entries(market.rows).map(([key,row]) => [key, (100-row.shortage)/100])),
});

// Ranks, cash bookings and order checks only need the current ledger. The
// detailed forecast is for the player's open budget and their own advisor.
// Assume no new orders or treaties. Follow known supply dates, including
// the last partial day of stocks. Never commit the projected accounts.
export function budgetOutlook(world, country, date, book) {
  if (!book?.workforce || !tradingCountry(world, country) || world.startingStatBaselines ||
      world.customStatGrowthRules?.length || world.projectFundingMode === "nonmonetary") return book;
  const trade = world.modernDayTrade;
  if (!trade?.effects?.[country] && !trade?.sanctions?.length && !world.wars?.length &&
      !world.blockades?.length && !rebuilding(trade, country)) return book;
  const until = book.nextReviewDate;
  const days = diffGameDays(date, until);
  if (!(days > 0 && days <= 92)) return book;
  const market = tradeMarkets(world).get(country);
  if (!market || (!market.shortage && !market.undelivered && !market.exportLoss &&
      !market.issuers.length && !market.enemies.length && !market.blockade && !rebuilding(trade, country))) return book;
  const game = { country, gameDate: until };
  const finished = finishSupplyProjects(world, until, game, plain, plain);
  const factory = forecastProduction(industryDesk(world, country, date, { market, activeOnly: true }), days);
  const projected = factory ? postedIndustry(finished.world, [factory.site]) : finished.world;
  const closing = expireCrisisControls(projected, until).world;
  const { world: future, reports } = settleSupplyPeriod({
    world:closing, before:world, fromDate:date, toDate:until, game,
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
      nextCapacity:later.market.capacity, nextImpactMinor:later.market.monthlyImpactMinor },
    workforce: { ...book.workforce, projection:later.workforce.current },
    supplies: { current:snapshot(market, book), projection:snapshot(nextMarket, later),
      ...(depleted && { runsOut:depleted.date, goods:depleted.description.split(", ") }) },
  };
}
