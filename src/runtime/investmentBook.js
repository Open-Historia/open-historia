/*! Open Historia — public investment contracts and ownership. AGPL-3.0-or-later. */
import { isCanonicalGameDate } from "./gameDates.js";

export const investmentKinds = ["energy", "food", "metals", "industry", "civil", "partner"];
export const investmentTerms = [1, 3, 5, 10];
export const investmentSizes = [1, 2, 5, 10];
export const investmentLimit = 24;
export const investmentName = {
  energy: "Energy", food: "Food", metals: "Metals", industry: "Industrial inputs",
  civil: "Civilian factory", partner: "Co-finance a project",
};
const activeStates = new Set(["building", "operating", "suspended"]);
const closedStates = new Set(["sold", "matured", "lost", "declined", "withdrawn", "expired"]);
export const invested = row => activeStates.has(row?.status);
export const negotiating = row => row?.status === "offer" || row?.status === "counter";
export const investmentAmount = value => Number.isSafeInteger(value) && value >= 0 && value <= 1e15;
const country = name => typeof name === "string" && name.length && !["__proto__", "constructor", "prototype"].includes(name);
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export function investmentTermsValid(row) {
  return row && country(row.host) && investmentKinds.includes(row.kind) &&
    investmentTerms.includes(row.years) && investmentSizes.includes(row.lots) &&
    integer(row.stake, 20, 100) && row.stake % 5 === 0 && integer(row.tax, 0, 40) &&
    (row.kind === "civil" ? typeof row.region === "string" && row.region.length > 0 : row.region === "");
}

export function validInvestment(row) {
  if (!investmentTermsValid(row) || !country(row.investor) || !Number.isSafeInteger(row.id) || row.id <= 0 ||
      !investmentAmount(row.principal) || !row.principal || !isCanonicalGameDate(row.created) ||
      !(row.kind === "partner" ? investmentKinds.slice(0, 4).includes(row.sector) && Number.isSafeInteger(row.serial)
        : row.sector === row.kind)) return false;
  if (closedStates.has(row.status)) return isCanonicalGameDate(row.closed);
  if (negotiating(row)) return isCanonicalGameDate(row.expires) && row.expires >= row.created;
  return invested(row) && isCanonicalGameDate(row.signed) && isCanonicalGameDate(row.due) &&
    row.due >= row.signed && isCanonicalGameDate(row.next) && row.next >= row.signed &&
    investmentAmount(row.equity) && row.equity <= row.principal &&
    integer(row.paidPeriods, 0, row.years * 12) && [row.earned, row.taxPaid, row.partnerPaid].every(investmentAmount);
}

export function investmentRows(world) {
  const book = world?.modernDayTrade?.investments;
  if (book?.version !== 1 || !Array.isArray(book.rows)) return [];
  const used = new Set();
  return book.rows.filter(row => {
    if (!validInvestment(row) || used.has(row.id)) return false;
    used.add(row.id);
    return true;
  });
}

// Every remittance must match a signed contract before either treasury can
// accept it. Keep the records for the whole posting interval, including the
// first month of a long skip. Older inactive records can leave the journal.
export function investmentHistory(rows, payments) {
  const history = new Set(rows.filter(row => closedStates.has(row.status)).slice(-40));
  const paid = new Set(Array.isArray(payments) ? payments.map(row => row?.id) : []);
  return rows.filter(row => invested(row) || negotiating(row) || history.has(row) || paid.has(row.id));
}

export function changeBook(world, changes, { repricing = false } = {}) {
  const ledger = world.modernDayTrade;
  const previous = ledger?.investments;
  const book = { version: 1, ...previous, ...changes, revision: (previous?.revision || 0) + 1 };
  if (changes.rows && !repricing) book.rows = investmentHistory(changes.rows, book.payments);
  return { ...world, modernDayTrade: { ...ledger, version: 1, investments: book } };
}

export function investedCapacity(trade, host, sector) {
  const points = trade?.ventures?.[host]?.[sector];
  return Number.isFinite(points) && points > 0 && points <= 50 ? points : 0;
}

// A changed country name or a complete union transfers legal ownership.
// Preserve the original financing and all settled payments. No contract
// between an absorbed country and its successor should pay twice.
export function inheritInvestments(trade, from, to) {
  const book = trade?.investments;
  if (!Array.isArray(book?.rows)) return trade;
  let changed = false;
  const rows = book.rows.map(row => {
    if (!validInvestment(row) || (!invested(row) && !negotiating(row)) ||
        (row.investor !== from && row.host !== from)) return row;
    changed = true;
    const investor = row.investor === from ? to : row.investor;
    const host = row.host === from ? to : row.host;
    return { ...row, investor, host, ...(investor === host && { stake: 100, tax: 0 }) };
  });
  return changed ? { ...trade, investments: { ...book, rows, revision: book.revision + 1 } } : trade;
}

// Short, dated remittance journal for the period currently being posted.
// Settle the day of a payment separately so a June dividend cannot fund a
// May deficit. A recovery of principal is not profit for auto-repayment.
export function investmentIncome(world, from, to) {
  const ledger = world.modernDayTrade?.investments;
  if (ledger?.from !== from || ledger.through !== to || !Array.isArray(ledger.payments) || !ledger.payments.length) return null;
  const rows = new Map(investmentRows(world).map(row => [row.id, row]));
  const receipts = new Map(), seen = new Set();
  const credit = (country, date, revenue, principal = 0n) => {
    if (!revenue && !principal) return;
    if (!receipts.has(country)) receipts.set(country, new Map());
    const account = receipts.get(country);
    const previous = account.get(date);
    account.set(date, { revenue: (previous?.revenue ?? 0n) + revenue, principal: (previous?.principal ?? 0n) + principal });
  };
  for (const payment of ledger.payments) {
    const row = rows.get(payment?.id);
    if (!row?.signed || row.investor !== payment.investor || row.host !== payment.host ||
        !isCanonicalGameDate(payment.date) || payment.date <= from || payment.date > to ||
        ![payment.dividend, payment.partner, payment.levy, payment.recovered].every(investmentAmount) ||
        payment.recovered > (row.recovered ?? 0) || payment.dividend > row.earned ||
        payment.partner > row.partnerPaid || payment.levy > row.taxPaid) continue;
    const id = row.id + "|" + payment.date;
    if (seen.has(id)) continue;
    seen.add(id);
    credit(row.investor, payment.date, BigInt(payment.dividend), BigInt(payment.recovered));
    credit(row.host, payment.date, BigInt(payment.levy) + BigInt(payment.partner));
  }
  return receipts;
}
