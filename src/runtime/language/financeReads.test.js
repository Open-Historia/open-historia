/*! Open Historia — tests: what a program reads of a government's finances © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/financeReads.test.js
//
// The books as the player's Government Finances page shows them: the Treasury's
// cash, its rates and budget lines, its loans and what is left unpaid; the
// player's own country only, in millions of 2026 US dollars; none where the game
// keeps none. The world is made through the game's own doors (a market loan, a
// reviewed budget), as the page makes it.

import test from "node:test";
import assert from "node:assert/strict";

import { normalizeWorldState } from "../gameState.js";
import { ACCEPT_MARKET_OFFER, acceptMarketLoan, previewMarketLoan } from "../projectFinanceWorld.js";
import { CONFIRM_BUDGET_COMPOSITION, applyReviewedTreasuryBudgetComposition, previewTreasuryBudgetComposition } from "../nationalTreasuryBudgetReview.js";
import { governmentSourceText } from "../recordedGovernmentSource.js";
import { createFinanceReader, millionsOf } from "./financeReads.js";
import { createProgramReader } from "./programReader.js";
import { buildFacts } from "../achievements/worldFacts.js";
import { checkProgram } from "./check.js";
import { parseProgramText } from "./text.js";

const date = "1912-01-01";
const game = { country: "France", gameDate: date, startDate: date, round: 1 };
// Cash 1,250 million, revenue 300 million and spending 280 million per 30 days (cents of 2026 dollars).
const world = () => normalizeWorldState({
  countryStats: { France: { economy: { gdp: 900_000_000_000, publicDebt: 0, budgetBalance: 0 } }, Spain: { economy: { gdp: 1_000_000 } } },
  projects: [],
  nationalTreasury: {
    version: 1, accountingUnit: "USD_2026_CENTS", settlement: { version: 1, receipts: [] },
    accounts: [
      { owner: "France", cashAsOfDate: date, liquidCashMinor: 125_000_000_000, source: { kind: "scenario", id: "fixture" }, monthlyCashFlows: { revenueMinor: 30_000_000_000, ordinaryExpenditureMinor: 28_000_000_000 } },
      { owner: "Spain", cashAsOfDate: date, liquidCashMinor: 999_900_000_000, source: { kind: "scenario", id: "fixture-es" }, monthlyCashFlows: { revenueMinor: 1, ordinaryExpenditureMinor: 1 } },
    ],
  },
});
const borrowed = (base, amountMinor = 50_000_000_000) => {
  const review = previewMarketLoan({ world: base, game, request: { market: "domestic", amountMinor, years: 10 } });
  return acceptMarketLoan({ world: base, game, review, approval: ACCEPT_MARKET_OFFER });
};
const budgetEvent = { id: "budget", date, title: "Budget", description: "Taxes and the army were reviewed.", playerRelated: true, agency: { principal: "France" } };
const budgeted = (base) => {
  const review = previewTreasuryBudgetComposition({
    world: base, game, events: [budgetEvent],
    command: {
      revenue: [{ label: "Land taxes", amountMinor: "20000000000" }, { label: "Customs", amountMinor: "6000000000" }],
      expenditure: [{ label: "Army", amountMinor: "12000000000" }],
      basis: "Estimated.", uncertainty: "The rest is not assessed.", sources: [{ sourceId: budgetEvent.id, expectedSource: governmentSourceText(budgetEvent) }],
    },
  });
  return applyReviewedTreasuryBudgetComposition({ world: base, game, events: [budgetEvent], review, approval: CONFIRM_BUDGET_COMPOSITION });
};

test("money is millions of 2026 dollars, to the hundredth, from the ledger's exact cents", () => {
  assert.equal(millionsOf(125_000_000_000), 1250);
  assert.equal(millionsOf("999999999999999999999"), 10_000_000_000_000);
  assert.equal(millionsOf(1_234_567), 0.01);
  assert.equal(millionsOf(0), 0);
  assert.equal(millionsOf(null), null);
  assert.equal(millionsOf("not money"), null);
});

test("the Treasury, its rates and budget lines, as the player's page shows them", () => {
  const read = createFinanceReader({ world: budgeted(world()), game });
  assert.equal(read.treasury({ country: "France" }), 1250);
  assert.equal(read.revenue({ country: "France" }), 300);
  assert.equal(read.spending({ country: "France" }), 280);
  assert.equal(read.revenueLine({ country: "France", line: "land taxes" }), 200);
  assert.equal(read.spendingLine({ country: "France", line: "Army" }), 120);
  // A line the budget does not list, or one of the other side, is not known.
  assert.equal(read.revenueLine({ country: "France", line: "Army" }), null);
  assert.equal(read.spendingLine({ country: "France", line: "Navy" }), null);
  // No loans: nothing owed, nothing unpaid.
  assert.equal(read.debt({ country: "France" }), 0);
  assert.equal(read.loanCount({ country: "France" }), 0);
  assert.equal(read.loanInterest({ country: "France" }), 0);
  assert.equal(read.arrears({ country: "France" }), 0);
});

test("a loan taken: what is owed, how many, and the interest they cost", () => {
  const next = borrowed(world());
  const read = createFinanceReader({ world: next, game });
  assert.equal(read.debt({ country: "France" }), 500);
  assert.equal(read.loanCount({ country: "France" }), 1);
  assert.equal(read.loanInterest({ country: "France" }), 3);
  assert.equal(read.treasury({ country: "France" }), 1750);
});

test("only the player's own books: another country's, a game without money, a game with none, are none", () => {
  const read = createFinanceReader({ world: world(), game });
  for (const op of ["treasury", "revenue", "spending", "debt", "loanCount", "loanInterest", "arrears"]) {
    assert.equal(read[op]({ country: "Spain" }), null, op);
  }
  assert.equal(read.revenueLine({ country: "Spain", line: "Customs" }), null);
  assert.equal(createFinanceReader({ world: { projectFundingMode: "nonmonetary" }, game }).treasury({ country: "France" }), null);
  assert.equal(createFinanceReader({ world: {}, game }).treasury({ country: "France" }), null);
  assert.equal(createFinanceReader({ world: world(), game: null }).treasury({ country: "France" }), null);
});

test("a mod's program reads them by name, and the public statements made", () => {
  const next = borrowed(world());
  const events = [{ id: "pub", date, title: "Words", source: "player-publication", publicStatement: { polity: "France", audience: { kind: "worldwide", target: "" } } }];
  const facts = buildFacts({ world: next, game, events });
  const reader = createProgramReader({ facts, world: next, game });
  assert.equal(reader.read("debt", { country: "France" }), 500);
  assert.equal(reader.read("statementCount", { country: "france" }), 1);
  assert.equal(reader.read("statementCount", { country: "Spain" }), 0);
  for (const op of ["treasury", "revenue", "spending", "revenueLine", "spendingLine", "debt", "loanCount", "loanInterest", "arrears", "statementCount"]) assert.ok(reader.has(op), op);
});

test("the words check for a mod, an event and a stage, and an achievement has none of them", () => {
  const text = `when turn {
  if treasury(player) < 100 and debt(player) > 50 and loanInterest(player) > 4 and statementCount(player) >= 1 and revenueLine(player, "Customs") > 0 {
    message("Money is short")
  }
}`;
  for (const kind of ["mod", "event"]) {
    const parsed = parseProgramText(text, { kind });
    assert.equal(parsed.ok, true, `${kind}: ${JSON.stringify(parsed.error)}`);
    const checked = checkProgram(parsed.program, { kind });
    assert.equal(checked.ok, true, `${kind}: ${JSON.stringify(checked.problems)}`);
  }
  const achievement = parseProgramText("when turn {\n  if treasury(player) > 100 {\n    unlock()\n  }\n}", { kind: "achievement" });
  const refused = achievement.program ? checkProgram(achievement.program, { kind: "achievement" }) : { ok: false };
  assert.equal(refused.ok, false);
});

// Review of 2026-12-08: in a shared game the reads showed the Treasury the game
// hides there ("unavailable"), and the sprites read the money of a skip whose
// events were still being shown, though the Treasury card hides it meanwhile.
test("in a shared game, and while the newest skip's events are being shown, every finance read is none", async () => {
  const { FINANCE_READ_OPS } = await import("./financeReads.js");
  const base = borrowed(budgeted(world()));
  const argsOf = (op) => ({ country: "France", line: op === "spendingLine" ? "Army" : "Land taxes" });
  const open = createFinanceReader({ world: base, game });
  for (const op of FINANCE_READ_OPS) assert.notEqual(open[op](argsOf(op)), null, `${op}: read in a game of one player`);
  for (const options of [{ shared: true }, { hidden: true }]) {
    const reader = createFinanceReader({ world: base, game, ...options });
    for (const op of FINANCE_READ_OPS) assert.equal(reader[op](argsOf(op)), null, `${op} ${JSON.stringify(options)}`);
  }
  // Through a program's reader, as the game side and the sprites read.
  const facts = buildFacts({ world: base, game: { country: "France", gameDate: date, startDate: date, round: 1 }, catalog: [] });
  assert.equal(createProgramReader({ facts, world: base, game }).read("treasury", { country: "France" }), 1250 + 500);
  assert.equal(createProgramReader({ facts, world: base, game, shared: true }).read("treasury", { country: "France" }), null);
  assert.equal(createProgramReader({ facts, world: base, game, financeHidden: true }).read("debt", { country: "France" }), null);
});
