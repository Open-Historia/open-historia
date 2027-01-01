/*! Open Historia — reviewed investments and government replies. AGPL-3.0-or-later. */
import { addGameDays, isCanonicalGameDate } from "./gameDates.js";
import { changeBook, invested, investmentName, investmentRows, negotiating, validInvestment } from "./investmentBook.js";
import { exitPrice, investmentBarrier, investmentPreview } from "./investmentTerms.js";
import { modernDayFinanceView, movePublicFunds, writeModernDayCash } from "./modernDayFinance.js";
import { formatEconomicDisplayMinor } from "./economicDisplayCurrency.js";

function deposit(world, country, date, amount) {
  const account = world.nationalTreasury?.accounts?.find(a => a.owner === country);
  const last = world.modernDayFinance?.byPolity?.[country]?.date;
  if (last > date || account?.cashAsOfDate > date) return null;
  const book = modernDayFinanceView(world, country, date);
  if (!book?.canEditCash || !Number.isSafeInteger(amount) || amount <= 0) return null;
  const next = BigInt(book.cashMinor) + BigInt(amount);
  if (next >= 10n ** 30n) return null;
  const changed = { ...world };
  writeModernDayCash(changed, country, next > BigInt(Number.MAX_SAFE_INTEGER) ? next.toString() : Number(next), date);
  return changed;
}

// Only the party reviewing a new offer needs a Treasury check. Contract
// pricing is also used to preview receipts before the next cash posting.
function fundedOffer(world, actor, date, terms, options) {
  const quote = investmentPreview(world, actor, date, terms, options);
  if (!quote) return null;
  const ministry = modernDayFinanceView(world, actor, date);
  if (!ministry?.canEditCash || ministry.defaulted) return null;
  const { row, answer, barrier, estimate } = quote;
  const revision = world.modernDayTrade?.investments?.revision ?? 0;
  const funded = BigInt(ministry.cashMinor) >= BigInt(row.principal);
  const review = JSON.stringify([revision, row, answer, barrier, estimate, ministry.cashMinor, options.replacing]);
  return { ...quote, funded, review };
}

export function investmentReview(world, actor, date, order, options = {}) {
  if (!order || !isCanonicalGameDate(date)) return null;
  const rows = investmentRows(world);
  const old = rows.find(row => row.id === order.id && row.investor === actor);
  const revision = world.modernDayTrade?.investments?.revision ?? 0;
  if (order.op === "send") {
    const quote = fundedOffer(world, actor, date, order.terms, options);
    if (!quote || rows.some(r => negotiating(r) && r.investor === actor && r.host === quote.row.host && r.kind === quote.row.kind)) return null;
    return quote;
  }
  if (!old || date < old.created) return null;
  if (negotiating(old)) {
    if (order.op === "withdraw") return { row: old, review: JSON.stringify([revision, date, old, order.op]) };
    if (order.op !== "sign" || old.expires <= date || old.host === actor) return null;
    return fundedOffer(world, actor, date, old, { ...options, replacing: old.id, lock: old });
  }
  if (order.op !== "sell" || !invested(old) || !old.opened || old.opened > date || !exitPrice(old)) return null;
  const proceeds = exitPrice(old);
  const barrier = investmentBarrier(world, old);
  return { row: old, proceeds, barrier, review: JSON.stringify([revision, date, old, order.op, proceeds, barrier]) };
}

export function describeInvestment(row, t, nameOf, currency) {
  return [nameOf(row.investor) + " → " + nameOf(row.host), t(investmentName[row.kind]),
    ...(row.kind === "partner" ? [t(investmentName[row.sector])] : []), formatEconomicDisplayMinor(row.principal, currency),
    t("Investor ownership") + " " + row.stake + "%", t("Local profit tax") + " " + row.tax + "%",
    t("Term in years") + " " + row.years].join(" · ");
}

export function investmentDecision(world, actor, date, { sector: order, review }, t, nameOf, currency) {
  const quote = investmentReview(world, actor, date, order);
  if (!quote || quote.barrier || quote.review !== review) return null;
  const { row, answer } = quote;
  const old = investmentRows(world);
  const last = Math.max(world.modernDayTrade?.investments?.last ?? 0, ...old.map(r => r.id));
  const id = order.op === "send" ? last + 1 : order.id;
  const foreign = actor !== row.host;
  let next = world, record, title, response;
  if (order.op === "withdraw") {
    record = { ...row, closed: date, status: "withdrawn" };
    title = "Offer withdrawn";
  } else if (order.op === "sell") {
    next = deposit(world, actor, date, quote.proceeds);
    record = { ...row, status: "sold", closed: date, recovered: quote.proceeds };
    title = "Investment sold";
  } else if (foreign && order.op === "send") {
    const { status, tax = row.tax, reason } = answer;
    record = { ...row, id, status, tax, requestedTax: row.tax, reason, expires: addGameDays(date, 30),
      ...(status === "declined" && { closed: date }) };
    title = status === "offer" ? "Terms accepted" : status === "counter" ? "Counteroffer" : "Offer declined";
    const line = status === "offer" ? "We accept these terms. You can now sign and fund the investment." :
      status === "counter" ? "We can accept a higher local profit tax of {{value}}%." :
        "Our current relations rule out this investment.";
    response = t(line, { value: tax });
  } else {
    if (!quote.funded || (foreign && answer.status !== "offer")) return null;
    next = movePublicFunds(world, actor, date, -BigInt(row.principal));
    // Only the co-financing option transfers liquid funds to a government.
    // Other investments buy a productive asset at the site's location.
    if (next && row.kind === "partner") next = deposit(next, row.host, date, row.principal);
    record = { ...row, id, status: "building", signed: date, equity: row.principal,
      next: row.due, maturity: quote.maturity, paidPeriods: 0, earned: 0, partnerPaid: 0, taxPaid: 0 };
    title = "Investment funded";
    if (foreign) response = t("Funding received. We will apply the agreed ownership and tax terms.");
  }
  if (!next || !validInvestment(record)) return null;
  const rows = [...old.filter(r => r.id !== id), record];
  const description = describeInvestment(record, t, nameOf, currency) +
    (response ? "\n" + response : "") + (quote.proceeds ? "\n" + formatEconomicDisplayMinor(quote.proceeds, currency) : "");
  return { world: changeBook(next, { rows, last: Math.max(last, id) }), title: t(title), description,
    record, ...(response && { letter: { sender: row.host, text: description } }) };
}
