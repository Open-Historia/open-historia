/*! Open Historia — daily domestic construction. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { modernDayFinanceView, movePublicFunds } from "./modernDayFinance.js";
import { formatEconomicDisplayMinor } from "../../server/economicDisplayCurrency.js";
import { rebuilding, sectors, tradeMarkets } from "./modernDayTrade.js";

import { PROGRAM_SIZE, SUPPLY_PROJECT_DAYS, constructionReceipt, phaseStart, productionQueue,
  productionSchedule, productionTasks, validSupplyProject } from "./constructionBilling.js";
export { PROGRAM_SIZE, SUPPLY_PROJECT_DAYS, phaseProgress, phaseStart, productionQueue,
  productionSchedule } from "./constructionBilling.js";

const keys = Object.keys(sectors);
const min = (a, b) => a < b ? a : b;

// Preview capacity after existing orders. Actual deliveries depend on
// conditions when each of the projects finishes.
function build(ledger, country, key) {
  const damage = key === "industry" ? rebuilding(ledger, country) : 0;
  if (damage) {
    const reconstruction = { ...ledger.reconstruction };
    if (damage === 10) delete reconstruction[country];
    else reconstruction[country] = damage - 10;
    return { ...ledger, reconstruction };
  }
  const previous = ledger?.capacity?.[country];
  return { ...ledger, version: 1, capacity: { ...ledger?.capacity, [country]: {
    ...previous, [key]: Math.min(100, (Number(previous?.[key]) || 0) + 10),
  } } };
}

const stamp = (world, country) => {
  const trade = world.modernDayTrade;
  return [trade?.revision?.[country] || 0, trade?.projects?.[country] ?? null, productionQueue(world, country), rebuilding(trade, country)];
};
function amend(world, country, queue, current) {
  const trade = world.modernDayTrade;
  const queues = { ...trade?.queues };
  if (queue.length) queues[country] = queue;
  else delete queues[country];
  return { ...world, modernDayTrade: {
    ...trade, version: 1, queues, projects: { ...trade?.projects, [country]: current },
    revision: { ...trade?.revision, [country]: (trade?.revision?.[country] || 0) + 1 },
  } };
}

export function productionPlan(world, country, date, currentMarket, host = country) {
  if (!isCanonicalGameDate(date)) return null;
  const current = currentMarket ?? tradeMarkets(world).get(country);
  const book = current && modernDayFinanceView(world, country, date, undefined, host);
  if (!book?.canEditCash) return null;
  const last = world.modernDayFinance?.byPolity?.[country]?.date;
  const cashDate = world.nationalTreasury?.accounts?.find(a => a.owner === country)?.cashAsOfDate;
  if ((last && compareGameDates(last, date) > 0) || (cashDate && compareGameDates(cashDate, date) > 0)) return null;
  const steps = productionTasks(world, country);
  if (world.modernDayTrade?.projects?.[country] && !steps.length) return null;
  const finish = steps.at(-1)?.due || date;
  if (compareGameDates(finish, date) < 0) return null;
  const due = addGameDays(finish, SUPPLY_PROJECT_DAYS);
  const cost = Math.max(1, Math.round(world.countryStats[country].economy.gdp * .25));
  const committed = steps.reduce((ledger, row) => build(ledger, country, row.key), world.modernDayTrade);
  const planned = steps.length ? tradeMarkets({ ...world, modernDayTrade: committed }).get(country) : current;
  const available = steps.length >= PROGRAM_SIZE ? [] :
    keys.filter(key => planned.rows[key].reconstruction ||
      (planned.rows[key].imports >= .01 && !(committed?.capacity?.[country]?.[key] >= 100)));
  const score = key => {
    const row = planned.rows[key];
    return 3 * row.shortage + row.imports + (row.reconstruction || 0);
  };
  const recommended = [...available].sort((a, b) => score(b) - score(a))[0];
  return { book, steps, cost, planned, committed, available, recommended, due };
}

// All governments use the same pricing and one ordered construction line.
// The treasury is touched only at settlement, never by placing an order.
export function orderExpansion(world, country, key, plan) {
  if (!plan?.available.includes(key)) return null;
  const queue = productionQueue(world, country);
  const serial = (world.modernDayTrade?.revision?.[country] || 0) + 1;
  if (!Number.isSafeInteger(serial) || serial < 1) return null;
  const row = { key, cost: plan.cost, serial, billing: "daily" };
  if (plan.steps.length) queue.push(row);
  const current = plan.steps.length ? world.modernDayTrade.projects[country] : { ...row, due: plan.due };
  return amend(world, country, queue, current);
}

export function quoteExpansion(world, country, date, key, plan = productionPlan(world, country, date)) {
  const draft = orderExpansion(world, country, key, plan);
  if (!draft) return null;
  const { book, cost, planned, committed, due, steps } = plan;
  const start = phaseStart(due);
  const { dailyMinor } = constructionReceipt({ cost, due, billing: "daily" }, start);
  const after = modernDayFinanceView(draft, country, date);
  const preview = tradeMarkets({ ...world, modernDayTrade: build(committed, country, key) }).get(country);
  const review = JSON.stringify([country, date, key, due, cost, stamp(world, country),
    book.debtMinor, book.cashMinor, after.balanceMinor, after.dailyBorrowingMinor,
    ...[planned, preview].map(m => [m.rows[key].domestic, m.rows[key].shortage, m.competitiveness])]);
  return { book, cost, dailyMinor, start, preview, planned, after, due, review, world: draft, queued: !!steps.length };
}

// Separate project loans belong to the contract, not the general debt.
export function repaymentRoom(book) {
  const available = min(BigInt(book.sovereignMinor), BigInt(book.cashMinor));
  return available > 0n ? available : 0n;
}
// Denominated in canonical USD cents. Never confuse the larger shortcut with
// the existing 100% option, even when the display currency changes.
export const fixedRepayments = Object.freeze({ billion: 100_000_000_000n, hundredBillion: 10_000_000_000_000n });
export function quoteRepayment(world, country, date, share) {
  const fixed = typeof share === "string" && Object.hasOwn(fixedRepayments, share);
  if (!fixed && ![10, 25, 50, 100].includes(share)) return null;
  const book = modernDayFinanceView(world, country, date);
  if (!book) return null;
  const room = repaymentRoom(book);
  const amount = fixed ? min(room, fixedRepayments[share]) : room * BigInt(share) / 100n;
  if (amount <= 0n) return null;
  const draft = movePublicFunds(world, country, date, -amount, -amount);
  if (!draft) return null;
  const after = modernDayFinanceView(draft, country, date);
  const review = JSON.stringify([country, date, share, String(amount), book.cashMinor, book.debtMinor,
    book.annualRate, after.interestMinor, stamp(world, country)]);
  return { book, amount: String(amount), after, review, world: draft };
}

export function quoteQueueChange(world, country, date, serial, type) {
  const rows = productionQueue(world, country);
  const index = rows.findIndex(row => row.serial === serial);
  const current = world.modernDayTrade?.projects?.[country];
  if (index < 0 || !isCanonicalGameDate(date) || compareGameDates(current.due, date) <= 0) return null;
  const book = modernDayFinanceView(world, country, date);
  if (!book) return null;
  const [row] = rows.splice(index, 1);
  if (type === "up" && index > 0) rows.splice(index - 1, 0, row);
  else if (type === "down" && index < rows.length) rows.splice(index + 1, 0, row);
  else if (type !== "cancel") return null;
  const review = JSON.stringify([country, date, serial, type, stamp(world, country)]);
  return { row, review, world: amend(world, country, rows, current) };
}

export function productionDecision(world, country, date, request, t) {
  const { type, sector, review } = request;
  if (type === "expand") {
    const offer = quoteExpansion(world, country, date, sector);
    if (!offer || offer.review !== review) return null;
    return { world: offer.world, title: t(offer.planned.rows[sector].reconstruction ? "Rebuild industry" : "Expand domestic production"),
      description: t(sectors[sector]) + " · " + t("Expected finish") + " · " + offer.due };
  }
  if (type === "repay") {
    const result = quoteRepayment(world, country, date, sector);
    if (!result || result.review !== review) return null;
    return { world: result.world, title: t("Debt repayment"), description: formatEconomicDisplayMinor(result.amount) +
      " · " + t("Public debt (% of GDP)") + " · " +
      result.world.countryStats[country].economy.publicDebt.toFixed(2) + "%" };
  }
  const quote = quoteQueueChange(world, country, date, sector, type);
  if (!quote || quote.review !== review) return null;
  return { world: quote.world, title: t("Construction queue"),
    description: t(sectors[quote.row.key]) + " · " + t(type === "cancel" ? "Cancelled" : "Priority") };
}

// The line is continuous, including over a long skip. Dates belong to the
// job, not to the day a report is opened. Billing uses the opening schedule.
export function finishSupplyProjects(world, date, game, t, nameOf) {
  const trade = world.modernDayTrade;
  const reports = [];
  if (!trade?.projects || !isCanonicalGameDate(date)) return { world, reports };
  const projects = { ...trade.projects }, completed = { ...trade.completed }, queues = { ...trade.queues };
  let ledger = trade;
  let changed = false;
  for (const [country, project] of Object.entries(projects)) {
    if (!validSupplyProject(project) || compareGameDates(project.due, date) > 0) continue;
    changed = true;
    const schedule = productionSchedule(world, country);
    delete projects[country];
    delete queues[country];
    if (!world.countryStats[country] || (world.polityOverrides?.[country]?.status ?? "active") !== "active") continue;
    const history = Array.isArray(completed[country]) ? [...completed[country]] : [];
    for (const row of schedule) {
      if (compareGameDates(row.due, date) > 0) {
        if (!projects[country]) projects[country] = row;
        else (queues[country] ??= []).push(row);
        continue;
      }
      const repair = row.key === "industry" && rebuilding(ledger, country) > 0;
      ledger = build(ledger, country, row.key);
      history.push(repair ? { ...row, repair: true } : row);
      reports.push({ id: "supply-" + row.due + "-" + country, date: row.due, round: game.round, kind: "world", notable: true,
        title: nameOf(country) + " · " + t(repair ? "Industrial capacity restored" : "Domestic production expanded"), concerns: [country], playerRelated: game.country === country,
        description: t(sectors[row.key]) + " +10 " + t("percentage points") });
    }
    completed[country] = history.slice(-40);
  }
  if (!changed) return { world, reports };
  reports.sort((a, b) => compareGameDates(a.date, b.date));
  return { world: { ...world, modernDayTrade: { ...ledger, projects, completed, queues } }, reports };
}
