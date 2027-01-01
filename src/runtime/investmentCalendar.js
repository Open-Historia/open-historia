/*! Open Historia — construction, earnings and losses on public capital. AGPL-3.0-or-later. */
import { addGameDays, addGameMonths, isCanonicalGameDate } from "./gameDates.js";
import { changeBook, invested, investedCapacity, investmentHistory, investmentIncome, investmentName, investmentRows, negotiating } from "./investmentBook.js";
import { investmentBarrier, investmentSite, investmentYield } from "./investmentTerms.js";
import { factoryRegions } from "./factoryRegions.js";
import { externalPlant } from "./factoryReceipts.js";
import { tradeMarkets } from "./modernDayTrade.js";
import { formatEconomicDisplayMinor } from "./economicDisplayCurrency.js";
import { intervalWorld } from "./supplyCalendar.js";

// Commissioning is paid for by the initial investment. Add a real plant
// without inserting a second construction bill into the operating budget.
function openPlant(world, row, date, through) {
  const { host, region } = row;
  const site = investmentSite(world, host, region);
  const book = site && factoryRegions(world);
  if (!book) return null;
  const trade = world.modernDayTrade;
  const entry = externalPlant(book, trade.industry ?? {}, { host, region, kind: "civil" }, date, through);
  if (!entry) return null;
  return { ...world, modernDayTrade: { ...trade, industry: { ...trade.industry, [host]: entry } } };
}

function commission(world, row, date, through) {
  if (row.kind === "civil") return openPlant(world, row, date, through);
  const trade = world.modernDayTrade;
  if (row.kind === "partner") {
    const history = trade.completed?.[row.host];
    return Array.isArray(history) && history.some(r => r.serial === row.serial && r.due === row.due &&
      r.key === row.sector) ? world : null;
  }
  const points = investedCapacity(trade, row.host, row.sector) + row.lots * 2;
  if (points > 50) return null;
  const ledgers = trade.ventures;
  return { ...world, modernDayTrade: { ...trade, ventures: { ...ledgers,
    [row.host]: { ...ledgers?.[row.host], [row.sector]: points },
  } } };
}

const impair = (row, reason) => {
  const percent = reason === "At war" ? 4 : reason === "Sovereign default" || reason === "Site unavailable" ? 3 : 1;
  return Math.max(0, row.equity - Math.ceil(row.principal * percent / 100));
};

function settleIncome(row, world, market, date, payments) {
  const { dividend, levy, partner, loss } = investmentYield(world, row, market);
  const equity = row.equity - loss;
  const due = row.paidPeriods + 1 >= row.years * 12;
  const recovered = due ? equity : 0;
  if (dividend || levy || partner || recovered) payments.push({
    date, id: row.id, investor: row.investor, host: row.host, dividend, levy, partner, recovered,
  });
  return { ...row, equity, earned: row.earned + dividend, taxPaid: row.taxPaid + levy,
    partnerPaid: row.partnerPaid + partner, ...(due && { recovered }), lastPayment: date, lastDividend: dividend };
}

function investmentEvent(row, game, date, title, t, nameOf) {
  const concerns = [...new Set([row.investor, row.host])];
  const foreign = row.investor !== row.host;
  const lines = [t(investmentName[row.kind]), foreign ? nameOf(row.investor) + " → " + nameOf(row.host) : nameOf(row.host)];
  if (row.reason) lines.push(t(row.reason));
  if (row.closed && row.signed) lines.push(t("Capital recovered") + " " + formatEconomicDisplayMinor(row.recovered ?? 0, game.economicDisplayCurrency));
  return { id: "investment-" + row.id + "-" + row.status + "-" + date, title: t(title), description: lines.join(" · "),
    date, round: game.round, source: "clock", kind: "world", audience: concerns, concerns, playerRelated: concerns.includes(game.country) };
}

// Contracts pay on monthly anniversaries, on the same dates for a long skip,
// the continuous clock and a reloaded campaign. Publish only lifecycle
// changes. Ordinary dividends remain in the private portfolio.
export function settleInvestments(world, opening, from, date, game, t, nameOf, scheduled, responseDays) {
  const reports = [];
  const book = world.modernDayTrade?.investments;
  if (!book || !isCanonicalGameDate(from) || !isCanonicalGameDate(date) || from >= date || book.through >= date) return { world, reports };
  const rows = investmentRows(world);
  if (!rows.some(row => invested(row) || (negotiating(row) && row.expires <= date))) return { world, reports };
  let current = world, changed = false;
  const openings = [], payments = [], postingDays = [];
  const report = (row, day, title) => {
    if (game) reports.push(investmentEvent(row, game, day, title, t, nameOf));
  };
  const dates = new Set([date]);
  for (const [i, row] of rows.entries()) {
    if (negotiating(row) && row.expires <= date) {
      rows[i] = { ...row, status: "expired", closed: row.expires };
      changed = true;
      report(rows[i], row.expires, "Investment offer expired");
    }
    if (invested(row) && row.next > from && row.next <= date) dates.add(row.next);
  }
  while (dates.size) {
    const day = [...dates].sort()[0];
    dates.delete(day);
    const closing = openings.length ? changeBook(current, { rows, from, through: date, openings }) : current;
    const frame = day === date ? current : intervalWorld(opening ?? world, closing, day, responseDays);
    let markets;
    for (const [i, before] of rows.entries()) {
      if (!invested(before) || before.signed > day || (before.next > day && day !== date)) continue;
      const reason = investmentBarrier(frame, before);
      const status = reason ? "suspended" : before.opened ? "operating" : "building";
      if (before.next > day && status === before.status && reason === (before.reason || "")) continue;
      let row = { ...before, status, reason };
      const due = before.next <= day;
      if (due) {
        if (postingDays.at(-1) !== day) postingDays.push(day);
        if (reason) row.equity = impair(row, reason);
        else if (!before.opened) {
          // Fiscal posting revisits this date with the actual market and
          // wages. Physical assets are already in the construction ledger.
          const updated = scheduled ? scheduled.has(row.id) && current : commission(current, row, day, date);
          if (!updated) row.equity = 0;
          else {
            current = updated;
            row = { ...row, status: "operating", opened: day,
              maturity: addGameMonths(day, row.years * 12) };
            if (row.kind !== "partner") openings.push({ date: day, host: row.host, kind: row.kind,
              region: row.region, points: row.kind === "civil" ? 0 : row.lots * 2 });
          }
        } else if (row.paidPeriods >= row.years * 12) {
          // A frozen remittance at maturity is released only after the
          // route opens. No extra dividend accrues while it is blocked.
          row.recovered = row.equity;
          payments.push({ id: row.id, investor: row.investor, host: row.host, date: day,
            dividend: 0, levy: 0, partner: 0, recovered: row.recovered });
        } else {
          markets ??= tradeMarkets(frame);
          row = settleIncome(row, frame, markets.get(row.host), day, payments);
        }
        if (before.opened && row.paidPeriods < row.years * 12) row.paidPeriods++;
        row.next = !row.opened || row.paidPeriods >= row.years * 12 ? addGameMonths(day, 1)
          : addGameMonths(row.opened, row.paidPeriods + 1);
        if (!row.opened) row.maturity = addGameMonths(row.next, row.years * 12);
        if (!row.equity || row.recovered) {
          row.status = row.recovered ? "matured" : "lost";
          row.closed = day;
        }
      }
      if (invested(row) && row.next > day && row.next <= date) dates.add(row.next);
      if (row.status !== before.status) {
        const label = { operating: before.opened ? "Investment resumed" : "Investment in operation",
          suspended: "Investment suspended", building: "Investment resumed", lost: "Investment lost", matured: "Investment matured" };
        report(row, day, label[row.status]);
      }
      rows[i] = row;
      changed = true;
    }
  }
  if (!changed) return { world, reports };
  reports.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const ledger = { rows, from, through: date, openings, payments, postingDays };
  return { world: changeBook(current, ledger, { repricing: Boolean(scheduled) }), reports };
}

// All countries looking at the same snapshot use the same dated market
// assumptions. Never store the quote or its hypothetical events in a save.
const forecasts = new WeakMap();
export function investmentForecast(world, country, from, to) {
  const book = world.modernDayTrade?.investments;
  if (!book || !to || book.through > from) return;
  let cache = forecasts.get(world);
  if (cache?.book !== book || cache.from !== from || cache.to !== to) {
    // A contract still under construction can commission and pay its
    // first dividend inside one 30-day window, including February.
    const due = investmentRows(world).filter(row => invested(row) && row.next <= to &&
      (row.opened || addGameMonths(row.next, 1) <= to));
    cache = { book, from, to, parties: new Set(due.flatMap(r => [r.investor, r.host])) };
    forecasts.set(world, cache);
  }
  if (!cache.parties.has(country)) return;
  if (cache.income === undefined) {
    const closing = intervalWorld(world, world, to);
    const quote = settleInvestments(closing, world, from, to, null);
    cache.income = investmentIncome(quote.world, from, to);
  }
  return cache.income?.get(country);
}

// A long skip needs the physical construction dates up front, while the
// prices, jobs and sovereign accounts for June exist only after closing
// March. Price each remittance against the fiscal snapshot on its own
// payment date. Keep the approved assets, bills and sites untouched.
export function investmentPostings(opening, closing, from, to, game, responseDays) {
  const planned = closing.modernDayTrade?.investments;
  let book = opening.modernDayTrade?.investments;
  if (!book || planned?.through !== to || planned.from !== from ||
      !Array.isArray(planned.postingDays) || !planned.postingDays.length) return null;
  const scheduled = new Set(investmentRows(closing).filter(r => r.opened).map(r => r.id));
  const payments = [];
  const plain = k => k;
  return {
    post(financial, start, end) {
      const current = intervalWorld(opening, closing, end, responseDays);
      const snapshot = { ...current, modernDayFinance: financial.modernDayFinance,
        countryStats: financial.countryStats, modernDayTrade: { ...current.modernDayTrade,
          reserves: financial.modernDayTrade?.reserves, investments: book } };
      const { world } = settleInvestments(snapshot, snapshot, start, end, game, plain, plain, scheduled);
      const next = world.modernDayTrade.investments;
      if (next === book) return null;
      book = next;
      payments.push(...book.payments);
      return investmentIncome(world, start, end);
    },
    close(world) {
      const investments = { ...planned, rows: investmentHistory(book.rows, payments), payments };
      return { ...world, modernDayTrade: { ...world.modernDayTrade, investments } };
    },
  };
}
