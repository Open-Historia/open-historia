/*! Open Historia — what a program reads of a government's finances © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "integrate everything new into the modding fully" (the owner, 2026-12-08): a
// scripted event, a mod and its sprites read the government finances the game
// keeps (its Treasury, the rates and budget lines it is assessed at, its loans),
// as the player's Government Finances page and Treasury card show them.
//
// Only the books the game shows the player: those of the player's own country.
// The game shows no other government's (the Treasury card calls them
// classified), and none in a shared game (nationalTreasuryView.js, `shared`),
// so neither does a program: another country's is none, as a figure a sheet
// lacks is none. The same for a game without money, and for a Treasury not
// opened yet. And, as the Treasury card and the Projects panel hide every
// figure while the newest time skip's events are still being shown (its money
// settles all at once, before the reveal), `hidden` says none meanwhile: the
// sprites' reads (on the screen beside the card) pass it; a game side's
// programs run once the turn lands, as the rest of the world they read.
//
// Money is in millions of 2026 US dollars, the game's own accounting unit,
// whatever currency the player has the figures shown in; rates and budget lines
// are per 30 days, as the game assesses them. Interest is a percentage a year.
//
// Pure, and loads in plain Node. One reader per reading of the world: what it
// works out is kept for the reading, never past it.

import { nationalTreasuryView } from "../nationalTreasuryView.js";
import { projectFinanceSnapshot } from "../projectFinance.js";
import { nameKey, sameName } from "../../../server/nameKey.js";

// A game's money in cents of 2026 US dollars (a whole number, or its digits as text): millions of
// dollars, to the hundredth (ten thousand dollars).
const CENTS_PER_HUNDREDTH_OF_A_MILLION = 1_000_000n;
export const millionsOf = (minor) => {
  if (minor === null || minor === undefined || minor === "") return null;
  try {
    const cents = typeof minor === "bigint" ? minor : BigInt(typeof minor === "number" ? Math.trunc(minor) : String(minor));
    const hundredths = (cents + (cents < 0n ? -CENTS_PER_HUNDREDTH_OF_A_MILLION / 2n : CENTS_PER_HUNDREDTH_OF_A_MILLION / 2n)) / CENTS_PER_HUNDREDTH_OF_A_MILLION;
    return Number(hundredths) / 100;
  } catch {
    return null;
  }
};
const sum = (rows, select) => rows.reduce((total, row) => {
  try {
    return total + BigInt(select(row) ?? 0);
  } catch {
    return total;
  }
}, 0n);

// The reads, over one reading: `world` the world as it stands, `game` the game document (the
// player's country and the date).
// `shared`: a shared game (no books at all); `hidden`: the newest time skip's events are not all
// shown yet (no books until they are).
export const createFinanceReader = ({ world = {}, game = null, shared = false, hidden = false } = {}) => {
  const memo = new Map();
  // The books of `country` as the player sees them, or null where the game shows none.
  const booksOf = (country) => {
    const key = nameKey(country);
    if (memo.has(key)) return memo.get(key);
    let books = null;
    try {
      const view = game && key && !hidden ? nationalTreasuryView(world, game, { target: country, shared: Boolean(shared) }) : null;
      if (view?.owner && view.status !== "nonmonetary") {
        const facilities = projectFinanceSnapshot(world?.projectFinance, game.gameDate).filter((row) => row?.terms?.borrower === view.owner);
        books = { view, facilities };
      }
    } catch {
      books = null;
    }
    memo.set(key, books);
    return books;
  };
  const owed = (facilities) => facilities.filter((row) => {
    try {
      return BigInt(row.outstandingMinor ?? 0) > 0n;
    } catch {
      return false;
    }
  });
  // A budget line of one side ("revenue" or "expenditure") by its name, as the game lists it.
  const lineOf = (country, side, line) => {
    const part = booksOf(country)?.view?.budgetComposition?.[side];
    if (!part || part.status !== "current") return null;
    const found = (Array.isArray(part.categories) ? part.categories : []).find((row) => sameName(row?.label, line));
    return found ? millionsOf(found.amountMinor) : null;
  };
  return {
    treasury: ({ country }) => millionsOf(booksOf(country)?.view?.liquidCashMinor),
    revenue: ({ country }) => millionsOf(booksOf(country)?.view?.monthlyCashFlows?.revenueMinor),
    spending: ({ country }) => millionsOf(booksOf(country)?.view?.monthlyCashFlows?.ordinaryExpenditureMinor),
    // Unpaid: the ordinary bills left unpaid, and the loans' payments overdue.
    arrears: ({ country }) => {
      const books = booksOf(country);
      if (!books) return null;
      return millionsOf(sum([books.view], (view) => view.ordinaryArrearsMinor ?? 0)
        + sum(books.facilities, (row) => BigInt(row.arrearsPrincipalMinor ?? 0) + BigInt(row.arrearsInterestMinor ?? 0)));
    },
    // What it still owes on its loans: the principal outstanding.
    debt: ({ country }) => {
      const books = booksOf(country);
      return books ? millionsOf(sum(books.facilities, (row) => row.outstandingMinor)) : null;
    },
    loanCount: ({ country }) => {
      const books = booksOf(country);
      return books ? owed(books.facilities).length : null;
    },
    // The interest its loans cost a year, in percent: the rates of the loans it owes on, each by what it owes.
    loanInterest: ({ country }) => {
      const books = booksOf(country);
      if (!books) return null;
      const loans = owed(books.facilities);
      const total = sum(loans, (row) => row.outstandingMinor);
      if (total <= 0n) return 0;
      const weighted = sum(loans, (row) => BigInt(row.outstandingMinor) * BigInt(Math.round(Number(row.terms?.annualRateBps) || 0)));
      return Math.round(Number((weighted * 100n) / total) / 100) / 100;
    },
    revenueLine: ({ country, line }) => lineOf(country, "revenue", line),
    spendingLine: ({ country, line }) => lineOf(country, "expenditure", line),
  };
};

export const FINANCE_READ_OPS = Object.freeze(["treasury", "revenue", "spending", "arrears", "debt", "loanCount", "loanInterest", "revenueLine", "spendingLine"]);
