/*! Open Historia - Stats v1.5 opt-in fiscal cash settlement regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";

import { normalizeWorldState, advanceProjectsInWorld } from "./gameState.js";
import { appendProjectFinanceCommand } from "./projectFinance.js";
import { normalizeNationalTreasury } from "./nationalTreasury.js";
import { fiscalCashBalances, appendNationalTreasuryRateAmendment } from "./nationalTreasurySettlement.js";
import { modeledFiscalResult } from "./nationalTreasuryFiscalView.js";

const project = (id, owner = "France", monthlyCost = 1, overrides = {}) => ({
  id, name: id, ownerCode: owner, status: "active", funding: "normal",
  spent: 0, progress: 0,
  plan: { durationDays: 365, monthlyCost, milestones: [], effects: [] },
  ...overrides,
});
const account = (owner = "France", overrides = {}) => ({
  owner, cashAsOfDate: "1912-01-01", liquidCashMinor: 300,
  source: { kind: "scenario", id: `synthetic:${owner}` },
  monthlyCashFlows: { revenueMinor: 101, ordinaryExpenditureMinor: 33 },
  ...overrides,
});
const treasury = (accounts = [account()], options = {}) => ({
  version: 1, accountingUnit: "USD_2026_CENTS", accounts,
  settlement: { version: 1, receipts: [] },
  ...options,
});
const economic = (names = ["France"]) => ({
  countryStats: Object.fromEntries(names.map((owner) => [
    owner, { economy: { gdp: 12_000_000, budgetBalance: 0, publicDebt: 0 } },
  ])),
});
const run = (original, fromDate, toDate) => advanceProjectsInWorld({
  baseWorld: original, world: original, host: "France",
  round: 3, fromDate, toDate,
}).world;
const apply = (ledger, receipt) => appendProjectFinanceCommand(ledger, receipt, { authorize: () => true });
const signed = () => apply(undefined, {
  id: "s", type: "authorize", facilityId: "facility", date: "1912-02-09",
  mandateId: "signed", sourceEventId: "source-signed", borrower: "France",
  lenderKind: "polity", lenderId: "Germany", currency: "Synthetic franc",
  minorDigits: 2, originalLimitMinor: 100, limitMinor: 100,
  equivalenceBasis: "Synthetic, independently reviewed fixture",
  annualRateBps: 0, maturity: "1913-02-09", repaymentSource: "projectAllowance",
  projectIds: ["roads"],
});
const funded = () => apply(signed(), {
  id: "d", type: "draw", facilityId: "facility", date: "1912-02-09",
  mandateId: "drawn", sourceEventId: "source-drawn",
  originalMinor: 100, amountMinor: 100, eligibleFrom: "1912-02-16",
  supplierId: "SyntheticSupplier", projectId: "roads",
});

test("P2B2c: explicit v1 settlement opt-in advances sourced daily flows and actual Project cash, without changing opening baseline", () => {
  const start = normalizeWorldState({ ...economic(), projects: [project("roads")],
    nationalTreasury: treasury() });
  const next = run(start, "1912-01-01", "1912-01-31");
  assert.equal(start.nationalTreasury.accounts[0].liquidCashMinor, 300);
  assert.equal(next.projects[0].spent, 1);
  assert.equal(next.nationalTreasury.accounts[0].liquidCashMinor, 300, "opening source remains immutable");
  const entry = next.nationalTreasury.settlement.receipts[0];
  assert.equal(entry.revenueMinor, 101);
  assert.equal(entry.ordinaryExpenditureMinor, 33);
  assert.equal(entry.ordinaryProjectMinor, 100);
  assert.equal(entry.debtServiceMinor, 0);
  assert.equal(entry.closingCashMinor, 268);
  assert.equal(entry.revenueCarry, 0);
  assert.equal(entry.expenditureCarry, 0);
  assert.equal(entry.projectCharges.reduce((n, row) => n + row.paidMinor - row.loanFundedMinor, 0), 100);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury, next.nationalTreasury);
  assert.deepEqual(run(start, "1912-01-01", "1912-01-31"), next, "forecast/retry has no double debit");
});

test("P2B2c: a split turn preserves subcent cash flow carry, exact final balance and distinct receipt IDs", () => {
  const start = normalizeWorldState({ ...economic(), projects: [project("roads")], nationalTreasury: treasury() });
  const one = run(start, "1912-01-01", "1912-01-10");
  const two = run(one, "1912-01-10", "1912-01-31");
  const bulk = run(start, "1912-01-01", "1912-01-31");
  const receipts = two.nationalTreasury.settlement.receipts;
  assert.equal(receipts.length, 2);
  assert.notEqual(receipts[0].id, receipts[1].id);
  assert.equal(receipts[0].closingCashMinor, 300 + 30 - 9 - 30);
  assert.equal(receipts[1].closingCashMinor, bulk.nationalTreasury.settlement.receipts[0].closingCashMinor);
  assert.equal(two.projects[0].spent, bulk.projects[0].spent);
  assert.deepEqual(normalizeWorldState(two).nationalTreasury, two.nationalTreasury);
  assert.throws(() => run(two, "1912-01-01", "1912-01-31"), /Treasury:.*clock|Treasury:.*period/);
});

test("P2B2c: N010 restricted supplier money does not become national cash or get charged twice", () => {
  const world = normalizeWorldState({
    ...economic(), projects: [project("roads", "France", 60), project("schools", "France", 30)],
    nationalTreasury: treasury([account("France", {
      cashAsOfDate: "1912-02-15", liquidCashMinor: 10000,
      monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 },
    })]),
    projectFinance: funded(),
    projectFinanceDebt: [{ owner: "France", otherMinor: 0 }],
  });
  const next = run(world, "1912-02-15", "1912-02-17");
  const record = next.nationalTreasury.settlement.receipts[0];
  assert.equal(record.ordinaryProjectMinor, 500);
  assert.equal(record.debtServiceMinor, 0);
  assert.equal(record.closingCashMinor, 9500);
  assert.equal(next.projectFinance.receipts.filter((entry) => entry.type === "cost").length, 1);
  assert.equal(record.projectCharges.reduce((sum, entry) => sum + entry.loanFundedMinor, 0), 100);
  const modeled = modeledFiscalResult(record);
  assert.equal(modeled.projectExpenseMinor, "600");
  assert.equal(modeled.restrictedProjectFundingMinor, "100");
  assert.equal(modeled.modeledNetMinor, "-600");
  assert.equal(modeled.cashDeltaMinor, "-500");
  assert.equal(modeled.closingCashMinor, "9500");
});

test("P2B2c: missing flows, claimed receipts, forged closes, and duplicate source identities fail closed", () => {
  assert.throws(() => normalizeWorldState({
    nationalTreasury: treasury([account("France", { monthlyCashFlows: undefined })]),
  }), /Treasury:/);
  assert.throws(() => normalizeWorldState({
    nationalTreasury: treasury([account("France"), account("Germany", {
      source: { kind: "scenario", id: "synthetic:France" },
    })]),
  }), /Treasury:/);
  const start = normalizeWorldState({ ...economic(), projects: [], nationalTreasury: treasury() });
  const next = run(start, "1912-01-01", "1912-01-02");
  for (const mutation of [
    (receipt) => { receipt.closingCashMinor += 1; },
    (receipt) => { receipt.revenueMinor += 1; },
    (receipt) => { receipt.id = "not-native"; },
    (receipt) => { receipt.fromDate = "1912-01-01 "; },
    (receipt) => { receipt.projectCharges.push({ date: "1912-01-02", projectId: "fake", paidMinor: 1, loanFundedMinor: 0 }); },
  ]) {
    const poisoned = structuredClone(next);
    mutation(poisoned.nationalTreasury.settlement.receipts[0]);
    assert.throws(() => normalizeWorldState(poisoned), /Treasury:/);
  }
});

test("P2B2c: overdraft fails on the actual day, even if subsequent income would yield a positive final total", () => {
  const start = normalizeWorldState({
    ...economic(), projects: [project("roads", "France", 60, {
      plan: { durationDays: 7, monthlyCost: 60, milestones: [], effects: [] },
    })],
    nationalTreasury: treasury([account("France", {
      liquidCashMinor: 0, monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 0 },
    })]),
  });
  assert.throws(() => run(start, "1912-01-01", "1912-01-31"), /Treasury:.*insufficient/i);
  assert.equal(start.nationalTreasury.settlement.receipts.length, 0);
});

test("P2B2c: an opted-in day with no Projects still advances exact ordinary government flows", () => {
  const start = normalizeWorldState({ ...economic(), projects: [], nationalTreasury: treasury() });
  const next = run(start, "1912-01-01", "1912-01-02");
  assert.equal(next.nationalTreasury.settlement.receipts[0].closingCashMinor, 302);
  assert.equal(next.nationalTreasury.settlement.receipts[0].revenueCarry, 11);
  assert.equal(next.nationalTreasury.settlement.receipts[0].expenditureCarry, 3);
});

test("P2B2c: a baseline without explicit settlement keeps P2B2b non-debit semantics", () => {
  const start = normalizeWorldState({ ...economic(), projects: [project("roads")],
    nationalTreasury: { ...treasury(), settlement: undefined } });
  const next = run(start, "1912-01-01", "1912-01-31");
  assert.deepEqual(next.nationalTreasury, start.nationalTreasury);
});

test("P2B2c: two polities have separate exact cash journals even when one has no projects", () => {
  const original = normalizeWorldState({
    ...economic(["France", "Germany"]),
    projects: [project("franceRoads", "France"), project("germanRail", "Germany")],
    nationalTreasury: treasury([
      account("France", { liquidCashMinor: 200, monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 } }),
      account("Germany", { liquidCashMinor: 400, monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 } }),
    ]),
  });
  const next = run(original, "1912-01-01", "1912-01-31");
  assert.deepEqual(next.nationalTreasury.settlement.receipts.map((receipt) =>
    [receipt.owner, receipt.ordinaryProjectMinor, receipt.closingCashMinor]),
  [["France", 100, 100], ["Germany", 100, 300]]);
  assert.deepEqual(fiscalCashBalances(next.nationalTreasury).map((entry) => entry.liquidCashMinor), [100, 300]);
});

test("P2B2c: paid N010 principal is cash outflow, while signed or drawn credit is not government revenue", () => {
  const signedEarly = apply(undefined, {
    id: "s", type: "authorize", facilityId: "facility", date: "1912-01-01",
    mandateId: "signed", sourceEventId: "source-signed", borrower: "France",
    lenderKind: "polity", lenderId: "Germany", currency: "Synthetic franc",
    minorDigits: 2, originalLimitMinor: 100, limitMinor: 100,
    equivalenceBasis: "Synthetic, independently reviewed fixture",
    annualRateBps: 0, maturity: "1912-02-16", repaymentSource: "projectAllowance",
    projectIds: ["roads"],
  });
  const financed = apply(signedEarly, {
    id: "d", type: "draw", facilityId: "facility", date: "1912-01-01",
    mandateId: "drawn", sourceEventId: "source-drawn",
    originalMinor: 100, amountMinor: 100, eligibleFrom: "1912-01-02",
    supplierId: "SyntheticSupplier", projectId: "roads",
  });
  const original = normalizeWorldState({
    ...economic(), projects: [],
    nationalTreasury: treasury([account("France", {
      cashAsOfDate: "1912-02-15", liquidCashMinor: 1000,
      monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 },
    })]),
    projectFinance: financed,
    projectFinanceDebt: [{ owner: "France", otherMinor: 0 }],
  });
  const next = run(original, "1912-02-15", "1912-02-17");
  const r = next.nationalTreasury.settlement.receipts[0];
  assert.equal(r.revenueMinor, 0);
  assert.equal(r.ordinaryProjectMinor, 0);
  assert.equal(r.debtServiceMinor, 100);
  assert.equal(r.closingCashMinor, 900);
  const modeled = modeledFiscalResult(r);
  assert.equal(modeled.principalMinor, "100");
  assert.equal(modeled.interestMinor, "0");
  assert.equal(modeled.modeledNetMinor, "0");
  assert.equal(modeled.cashDeltaMinor, "-100");
  assert.equal(next.projectFinance.receipts.filter((row) => row.type === "service").length, 1);
});

test("P2B2c: polymorphic owner renames preserve immutable fiscal receipt IDs and rekey account and receipts", () => {
  const original = normalizeWorldState({ ...economic(), projects: [], nationalTreasury: treasury() });
  const next = run(original, "1912-01-01", "1912-01-31");
  const oldId = next.nationalTreasury.settlement.receipts[0].id;
  const renamed = normalizeNationalTreasury(next.nationalTreasury, {
    resolveOwner: (owner) => owner === "France" ? "French Republic" : owner,
  });
  assert.equal(renamed.accounts[0].owner, "French Republic");
  assert.equal(renamed.settlement.receipts[0].owner, "French Republic");
  assert.equal(renamed.settlement.receipts[0].id, oldId);
  assert.deepEqual(modeledFiscalResult(renamed.settlement.receipts[0]), modeledFiscalResult(next.nationalTreasury.settlement.receipts[0]));
  assert.equal(fiscalCashBalances(renamed)[0].liquidCashMinor, fiscalCashBalances(next.nationalTreasury)[0].liquidCashMinor);
});

test("P2B2c: nonmonetary campaigns cannot activate fiscal cash, and malformed historical dates refuse receipts", () => {
  assert.throws(() => normalizeWorldState({
    projectFundingMode: "nonmonetary", nationalTreasury: treasury(),
  }), /Treasury:.*non-monetary/i);
  const ancient = normalizeWorldState({
    projects: [],
    nationalTreasury: treasury([account("Kingdom", {
      cashAsOfDate: "-0218-03-01",
      monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 0 },
    })]),
  });
  const settled = run(ancient, "-0218-03-01", "-0218-03-03");
  assert.equal(fiscalCashBalances(settled.nationalTreasury)[0].liquidCashMinor, 302);
  const corrupt = structuredClone(settled);
  corrupt.nationalTreasury.settlement.receipts[0].toDate = "0000-03-03";
  assert.throws(() => normalizeWorldState(corrupt), /Treasury:/);
});

test("P2B2c: live world polity succession rekeys receipts during a later accepted turn", () => {
  const opening = normalizeWorldState({
    projects: [], nationalTreasury: treasury([account("Old Polity")]),
  });
  const first = run(opening, "1912-01-01", "1912-01-31");
  const oldId = first.nationalTreasury.settlement.receipts[0].id;
  const changed = {
    ...first, polityOverrides: {
      "New Polity": {
        code: "New Polity", name: "New Polity", status: "active",
        formerNames: ["Old Polity"],
      },
    },
  };
  const second = advanceProjectsInWorld({
    baseWorld: first, world: changed,
    host: "Old Polity", fromDate: "1912-01-31", toDate: "1912-02-01", round: 4,
  }).world;
  assert.equal(second.nationalTreasury.accounts[0].owner, "New Polity");
  assert.deepEqual(second.nationalTreasury.settlement.receipts.map((row) => row.owner),
    ["New Polity", "New Polity"]);
  assert.equal(second.nationalTreasury.settlement.receipts[0].id, oldId);
  assert.equal(fiscalCashBalances(second.nationalTreasury)[0].liquidCashMinor, 370);
  assert.deepEqual(normalizeWorldState(second).nationalTreasury, second.nationalTreasury);
});

test("P2B2c: exact cash above JS safe integer survives accepted receipt, JSON reload and future-day carry", () => {
  const opening = normalizeWorldState({
    projects: [],
    nationalTreasury: treasury([account("France", {
      liquidCashMinor: "9007199254740993",
      monthlyCashFlows: { revenueMinor: "9007199254740993", ordinaryExpenditureMinor: 0 },
    })]),
  });
  const next = run(opening, "1912-01-01", "1912-01-02");
  const expected = 9007199254740993n + 9007199254740993n / 30n;
  assert.equal(next.nationalTreasury.settlement.receipts[0].closingCashMinor, expected.toString());
  assert.equal(fiscalCashBalances(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury)[0].liquidCashMinor, expected.toString());
});

test("P2B2c: AI/event phase cannot activate or deactivate the accepted treasury settlement policy", () => {
  const old = normalizeWorldState({ ...economic(), projects: [], nationalTreasury: {
    ...treasury(), settlement: undefined,
  } });
  const activated = { ...old, nationalTreasury: treasury() };
  assert.throws(() => advanceProjectsInWorld({
    baseWorld: old, world: activated, fromDate: "1912-01-01", toDate: "1912-01-02",
  }), /Treasury: baseline changed/);
  assert.throws(() => advanceProjectsInWorld({
    baseWorld: activated, world: old, fromDate: "1912-01-01", toDate: "1912-01-02",
  }), /Treasury: baseline changed/);
});

test("P2B2c: cash period cannot silently skip days or backfill an opening balance", () => {
  const start = normalizeWorldState({ ...economic(), projects: [], nationalTreasury: treasury() });
  assert.throws(() => run(start, "1912-01-02", "1912-01-03"), /Treasury:.*clock/i);
  assert.throws(() => run(start, "1912-01-01", "1913-01-03"), /Treasury:.*period/i);
  const next = run(start, "1912-01-01", "1912-01-02");
  assert.throws(() => run(next, "1912-01-01", "1912-01-02"), /Treasury:.*clock/i);
});

test("P2B2c: save reload refuses self-consistent treasury loan allocations contradicted by N010 cost receipts", () => {
  const original = normalizeWorldState({
    ...economic(), projects: [project("roads", "France", 60)],
    nationalTreasury: treasury([account("France", {
      cashAsOfDate: "1912-02-15", liquidCashMinor: 10000,
      monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 },
    })]),
    projectFinance: funded(),
    projectFinanceDebt: [{ owner: "France", otherMinor: 0 }],
  });
  const accepted = run(original, "1912-02-15", "1912-02-17");
  assert.deepEqual(normalizeWorldState(accepted).nationalTreasury, accepted.nationalTreasury);
  const altered = structuredClone(accepted);
  const fiscal = altered.nationalTreasury.settlement.receipts[0];
  assert.equal(fiscal.projectCharges.reduce((n, charge) => n + charge.loanFundedMinor, 0), 100);
  const loanCharge = fiscal.projectCharges.find((charge) => charge.loanFundedMinor > 0);
  loanCharge.loanFundedMinor = 0;
  fiscal.ordinaryProjectMinor += 100;
  fiscal.closingCashMinor -= 100;
  assert.throws(() => normalizeWorldState(altered), /Treasury:.*N010|Treasury:.*financ/i);
  const deletedFinance = structuredClone(accepted);
  delete deletedFinance.projectFinance;
  delete deletedFinance.projectFinanceDebt;
  assert.throws(() => normalizeWorldState(deletedFinance), /Treasury:.*N010|Treasury:.*financ/i);
});

test("P2B2c: save reload refuses omission of N010 debt service even when altered cash arithmetic agrees", () => {
  const start = apply(undefined, {
    id: "s", type: "authorize", facilityId: "facility", date: "1912-01-01",
    mandateId: "signed", sourceEventId: "source-signed", borrower: "France",
    lenderKind: "polity", lenderId: "Germany", currency: "Synthetic franc",
    minorDigits: 2, originalLimitMinor: 100, limitMinor: 100,
    equivalenceBasis: "Synthetic, independently reviewed fixture",
    annualRateBps: 0, maturity: "1912-02-16", repaymentSource: "projectAllowance",
    projectIds: ["roads"],
  });
  const finance = apply(start, {
    id: "d", type: "draw", facilityId: "facility", date: "1912-01-01",
    mandateId: "drawn", sourceEventId: "source-drawn",
    originalMinor: 100, amountMinor: 100, eligibleFrom: "1912-01-02",
    supplierId: "SyntheticSupplier", projectId: "roads",
  });
  const world = normalizeWorldState({
    ...economic(), projects: [],
    nationalTreasury: treasury([account("France", {
      cashAsOfDate: "1912-02-15", liquidCashMinor: 1000,
      monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 },
    })]),
    projectFinance: finance, projectFinanceDebt: [{ owner: "France", otherMinor: 0 }],
  });
  const accepted = run(world, "1912-02-15", "1912-02-17");
  const changed = structuredClone(accepted);
  const fiscal = changed.nationalTreasury.settlement.receipts[0];
  assert.equal(fiscal.debtServiceMinor, 100);
  fiscal.serviceCharges = [];
  fiscal.debtServiceMinor = 0;
  fiscal.closingCashMinor += 100;
  assert.throws(() => normalizeWorldState(changed), /Treasury:.*N010|Treasury:.*financ/i);
});

test("P2B2d3a: a rate amendment after native loan-funded project receipts preserves both books on the next jump", () => {
  const original = normalizeWorldState({
    ...economic(), projects: [project("roads", "France", 60)],
    nationalTreasury: treasury([account("France", {
      cashAsOfDate: "1912-02-15", liquidCashMinor: 10000,
      monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 },
    })]),
    projectFinance: funded(),
    projectFinanceDebt: [{ owner: "France", otherMinor: 0 }],
  });
  const first = run(original, "1912-02-15", "1912-02-17");
  const approved = { ...first, nationalTreasury: appendNationalTreasuryRateAmendment(first.nationalTreasury, {
    owner: "France", effectiveDate: "1912-02-18", sourceEventId: "fixture:rate-after-loan",
    monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 0 },
  }, { gameDate: "1912-02-17", projectFinance: first.projectFinance, authorize: () => true }) };
  const next = run(approved, "1912-02-17", "1912-02-18");
  const fiscal = next.nationalTreasury.settlement.receipts;
  assert.deepEqual(fiscal[0], first.nationalTreasury.settlement.receipts[0]);
  assert.deepEqual(next.projectFinance.receipts.slice(0, first.projectFinance.receipts.length), first.projectFinance.receipts);
  assert.equal(fiscal[1].revenueMinor, 1);
  assert.equal(fiscal[1].ordinaryProjectMinor, 200);
  assert.equal(fiscal[1].closingCashMinor, fiscal[0].closingCashMinor + 1 - 200);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury, next.nationalTreasury);
});

test("G4A: native interest and principal service are classified from actual accepted receipts", () => {
  const contract = apply(undefined, {
    id: "s", type: "authorize", facilityId: "facility", date: "1912-01-01",
    mandateId: "signed", sourceEventId: "source-signed", borrower: "France",
    lenderKind: "polity", lenderId: "Germany", currency: "Synthetic franc",
    minorDigits: 2, originalLimitMinor: 100000, limitMinor: 100000,
    equivalenceBasis: "Synthetic, independently reviewed fixture",
    annualRateBps: 3650, maturity: "1912-02-01", repaymentSource: "projectAllowance",
    projectIds: ["roads"],
  });
  const financed = apply(contract, {
    id: "d", type: "draw", facilityId: "facility", date: "1912-01-01",
    mandateId: "drawn", sourceEventId: "source-drawn",
    originalMinor: 100000, amountMinor: 100000, eligibleFrom: "1912-01-02",
    supplierId: "SyntheticSupplier", projectId: "roads",
  });
  const original = normalizeWorldState({
    countryStats: { France: { economy: { gdp: 1200000000, budgetBalance: -2, publicDebt: 1 } } },
    projects: [], projectFinance: financed,
    projectFinanceDebt: [{ owner: "France", otherMinor: 0 }],
    nationalTreasury: treasury([account("France", {
      cashAsOfDate: "1912-01-31", liquidCashMinor: 200000,
      monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 },
    })]),
  });
  const next = run(original, "1912-01-31", "1912-02-02");
  const receipt = next.nationalTreasury.settlement.receipts[0];
  const result = modeledFiscalResult(receipt);
  assert.equal(result.interestMinor, "3100");
  assert.equal(result.principalMinor, "100000");
  assert.equal(result.modeledNetMinor, "-3100");
  assert.equal(result.cashDeltaMinor, "-103100");
  assert.equal(result.closingCashMinor, "96900");
  assert.equal(next.countryStats.France.economy.budgetBalance, -2);
  const reloaded = normalizeWorldState(JSON.parse(JSON.stringify(next)));
  assert.deepEqual(modeledFiscalResult(reloaded.nationalTreasury.settlement.receipts[0]), result);
});
