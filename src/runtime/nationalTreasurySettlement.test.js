/*! Open Historia - Stats v1.5 opt-in fiscal cash settlement regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";

import { normalizeWorldState, advanceProjectsInWorld } from "./gameState.js";
import { appendProjectFinanceCommand, projectFinanceSnapshot } from "./projectFinance.js";
import { normalizeNationalTreasury } from "./nationalTreasury.js";
import { fiscalCashBalances, appendNationalTreasuryRateAmendment, settleNationalTreasuryPeriod } from "./nationalTreasurySettlement.js";
import { tickProjects, estimateProjectFinish } from "./projectEngine.js";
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

test("P2B2c: independent receipt writer and reload reject a daily overdraft even with positive closing cash", () => {
  const fromDate = "1912-01-01", toDate = "1912-01-31", date = "1912-01-02";
  const start = normalizeWorldState({
    ...economic(), projects: [],
    nationalTreasury: treasury([account("France", {
      liquidCashMinor: 0, monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 0 },
    })]),
  });
  // A payment of two cents on day one cannot be financed by the one cent
  // received that day, even though 28 cents would be left at period close.
  const payment = { owner: "France", projectId: "roads", date, paidMinor: 2, loanFundedMinor: 0 };
  const projectSpending = { fromDate, toDate, accountingUnit: "USD_2026_CENTS",
    projectCosts: [{ owner: "France", projectId: "roads", paidMinor: 2, loanFundedMinor: 0, ordinaryMinor: 2 }],
    debtService: [] };
  assert.throws(() => settleNationalTreasuryPeriod(start.nationalTreasury, {
    fromDate, toDate, projectSpending, dailyPayments: [payment],
  }), /Treasury:.*insufficient.*1912-01-02/i);
  assert.equal(start.nationalTreasury.settlement.receipts.length, 0);
  const poisoned = run(start, fromDate, toDate);
  const receipt = poisoned.nationalTreasury.settlement.receipts[0];
  assert.equal(receipt.closingCashMinor, 30);
  receipt.projectCharges.push({ date, projectId: "roads", paidMinor: 2, loanFundedMinor: 0 });
  receipt.ordinaryProjectMinor = 2;
  receipt.closingCashMinor = 28;
  assert.throws(() => normalizeWorldState(poisoned), /Treasury:.*insufficient.*1912-01-02/i);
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

test("G4B1: cash-constrained Projects pay and advance only from available daily cash", () => {
  const start = normalizeWorldState({ ...economic(), projects: [project("roads", "France", 30)],
    nationalTreasury: treasury([account("France", {
      liquidCashMinor: 0, monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 0 },
    })]) });
  const before = structuredClone(start);
  const next = run(start, "1912-01-01", "1912-01-31");
  const receipt = next.nationalTreasury.settlement.receipts[0];
  assert.equal(receipt.ordinaryProjectMinor, 30);
  assert.equal(receipt.closingCashMinor, 0);
  assert.equal(next.projects[0].spent, 0.30);
  assert.equal(receipt.projectCharges.length, 30);
  assert.ok(receipt.projectCharges.every(row => row.paidMinor === 1));
  assert.ok(next.projects[0].progress > 0 && next.projects[0].progress < 1);
  assert.deepEqual(start, before);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury, next.nationalTreasury);
});

test("G4B1: restricted proceeds remain usable without unrestricted cash", () => {
  const original = normalizeWorldState({ ...economic(), projects: [project("roads", "France", 60)],
    nationalTreasury: treasury([account("France", { cashAsOfDate: "1912-02-15",
      liquidCashMinor: 0, monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 } })]),
    projectFinance: funded(), projectFinanceDebt: [{ owner: "France", otherMinor: 0 }] });
  const next = run(original, "1912-02-15", "1912-02-17");
  const r = next.nationalTreasury.settlement.receipts[0];
  assert.equal(r.ordinaryProjectMinor, 0);
  assert.equal(r.closingCashMinor, 0);
  assert.equal(next.projects[0].spent, 1);
  assert.equal(r.projectCharges.reduce((n, row) => n + row.loanFundedMinor, 0), 100);
  assert.equal(r.projectCharges.reduce((n, row) => n + row.paidMinor, 0), 100);
});

test("G4B2: ordinary expenditure is reserved first; unmet ordinary obligations become arrears", () => {
  const start = normalizeWorldState({ ...economic(), projects: [project("roads", "France", 30)],
    nationalTreasury: treasury([account("France", { liquidCashMinor: 0,
      monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 60 } })]) });
  const before = structuredClone(start);
  const next = run(start, "1912-01-01", "1912-01-02");
  const r = next.nationalTreasury.settlement.receipts[0];
  assert.equal(r.ordinaryDueMinor, 2);
  assert.equal(r.ordinaryExpenditureMinor, 1);
  assert.equal(r.closingOrdinaryArrearsMinor, 1);
  assert.equal(r.closingCashMinor, 0);
  assert.equal(next.projects[0].spent, 0);
  assert.deepEqual(start, before);
});

test("G4B1: one cent cannot be booked twice by fractional competing Projects", () => {
  const start = normalizeWorldState({ ...economic(), projects: [
    project("one", "France", 0.30), project("two", "France", 0.30)],
    nationalTreasury: treasury([account("France", { liquidCashMinor: 1,
      monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 } })]) });
  const next = run(start, "1912-01-01", "1912-01-02");
  const r = next.nationalTreasury.settlement.receipts[0];
  assert.equal(r.ordinaryProjectMinor, 1);
  assert.equal(r.closingCashMinor, 0);
  assert.equal(next.projects.reduce((n, p) => n + Math.round(p.spent * 100), 0), 1);
  assert.equal(run(start, "1912-01-01", "1912-01-02").nationalTreasury.settlement.receipts[0].id, r.id);
});

test("G4B1: cash limits preserve funding priority and untracked owners retain legacy allowance", () => {
  const start = normalizeWorldState({ ...economic(["France", "Germany"]), projects: [
    project("low", "France", 30, { funding: "low" }),
    project("high", "France", 30, { funding: "high" }),
    project("foreign", "Germany", 30)],
    nationalTreasury: treasury([account("France", { liquidCashMinor: 100,
      monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 } })]) });
  const next = run(start, "1912-01-01", "1912-01-02");
  assert.equal(next.projects.find(p => p.id === "high").spent, 1);
  assert.equal(next.projects.find(p => p.id === "low").spent, 0);
  assert.equal(next.projects.find(p => p.id === "foreign").spent, 1);
  assert.equal(next.nationalTreasury.settlement.receipts[0].closingCashMinor, 0);
});

test("G4B1: debt service receives exact cash cents after ordinary expenses, leaving unpaid interest and principal in N010 arrears", () => {
  const contract = apply(undefined, {
    id: "s", type: "authorize", facilityId: "facility", date: "1912-01-01",
    mandateId: "signed", sourceEventId: "source-signed", borrower: "France",
    lenderKind: "polity", lenderId: "Germany", currency: "Synthetic franc",
    minorDigits: 2, originalLimitMinor: 100000, limitMinor: 100000,
    equivalenceBasis: "Synthetic independently reviewed fixture",
    annualRateBps: 3650, maturity: "1912-02-01", repaymentSource: "projectAllowance",
    projectIds: ["roads"],
  });
  const financed = apply(contract, {
    id: "d", type: "draw", facilityId: "facility", date: "1912-01-01",
    mandateId: "drawn", sourceEventId: "source-drawn", originalMinor: 100000, amountMinor: 100000,
    eligibleFrom: "1912-01-02", supplierId: "SyntheticSupplier", projectId: "roads",
  });
  const start = normalizeWorldState({ ...economic(), projects: [project("schools", "France", 30)],
    projectFinance: financed, projectFinanceDebt: [{ owner: "France", otherMinor: 0 }],
    nationalTreasury: treasury([account("France", { cashAsOfDate: "1912-01-31", liquidCashMinor: 30,
      monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 30 } })]) });
  const next = run(start, "1912-01-31", "1912-02-01");
  const r = next.nationalTreasury.settlement.receipts[0];
  assert.equal(r.ordinaryExpenditureMinor, 1);
  assert.equal(r.debtServiceMinor, 29, "29 cents must not be rounded down to 28");
  assert.equal(r.ordinaryProjectMinor, 0);
  assert.equal(r.closingCashMinor, 0);
  assert.equal(next.projects[0].spent, 0);
  assert.deepEqual(r.serviceCharges, [{ date: "1912-02-01", interestMinor: 29, principalMinor: 0 }]);
  const [loan] = projectFinanceSnapshot(next.projectFinance, "1912-02-01");
  assert.equal(loan.arrearsInterestMinor, 3071);
  assert.equal(loan.arrearsPrincipalMinor, 100000);
  assert.equal(loan.remainingMinor, 100000);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury, next.nationalTreasury);
  const short = run(next, "1912-02-01", "1912-02-02");
  const s = short.nationalTreasury.settlement.receipts[1];
  assert.equal(s.ordinaryDueMinor, 1);
  assert.equal(s.ordinaryExpenditureMinor, 0);
  assert.equal(s.closingOrdinaryArrearsMinor, 1);
  assert.equal(s.debtServiceMinor, 0);
  assert.equal(s.ordinaryProjectMinor, 0);
  assert.equal(short.projectFinance.receipts.filter(row => row.type === "service").length, 1);
  const [unpaid] = projectFinanceSnapshot(short.projectFinance, "1912-02-02");
  assert.equal(unpaid.arrearsPrincipalMinor, 100000);
  assert.ok(unpaid.arrearsInterestMinor >= loan.arrearsInterestMinor);
});

test("G4B1: loan-only payments preserve fractional ordinary carry without minting a cash debit", () => {
  const original = normalizeWorldState({ ...economic(),
    projects: [project("roads", "France", 60, { spentRemainder: 0.005 })],
    nationalTreasury: treasury([account("France", { cashAsOfDate: "1912-02-15",
      liquidCashMinor: 0, monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 } })]),
    projectFinance: funded(), projectFinanceDebt: [{ owner: "France", otherMinor: 0 }] });
  const next = run(original, "1912-02-15", "1912-02-16");
  const r = next.nationalTreasury.settlement.receipts[0];
  assert.equal(next.projects[0].spent, 1);
  assert.equal(next.projects[0].spentRemainder, 0.005);
  assert.equal(r.ordinaryProjectMinor, 0);
  assert.equal(r.projectCharges[0].loanFundedMinor, 100);
  assert.equal(r.projectCharges[0].paidMinor, 100);
});

test("G4B1: cash and dated payments are invariant under partition, rate changes and reload", () => {
  const start = normalizeWorldState({ ...economic(), projects: [project("roads", "France", 30)],
    nationalTreasury: treasury([account("France", { liquidCashMinor: 0,
      monthlyCashFlows: { revenueMinor: 31, ordinaryExpenditureMinor: 1 } })]) });
  start.nationalTreasury = appendNationalTreasuryRateAmendment(start.nationalTreasury, {
    owner: "France", effectiveDate: "1912-01-10", sourceEventId: "fixture:g4b1-rate",
    monthlyCashFlows: { revenueMinor: 92, ordinaryExpenditureMinor: 30 },
  }, { gameDate: "1912-01-01", authorize: () => true });
  const full = run(start, "1912-01-01", "1912-01-31");
  const first = run(start, "1912-01-01", "1912-01-15");
  const split = run(normalizeWorldState(JSON.parse(JSON.stringify(first))), "1912-01-15", "1912-01-31");
  const a = full.nationalTreasury.settlement.receipts, b = split.nationalTreasury.settlement.receipts;
  assert.deepEqual(a.flatMap(r => r.projectCharges), b.flatMap(r => r.projectCharges));
  assert.equal(a[0].closingCashMinor, b.at(-1).closingCashMinor);
  assert.equal(a[0].revenueCarry, b.at(-1).revenueCarry);
  assert.equal(a[0].expenditureCarry, b.at(-1).expenditureCarry);
  assert.equal(full.projects[0].spent, split.projects[0].spent);
  assert.equal(full.projects[0].spentRemainder, split.projects[0].spentRemainder);
  assert.ok(a[0].ordinaryProjectMinor > 30);
});

test("G4B1: forecast and accepted tick agree under cash starvation, with no cash-stock ETA", () => {
  const start = normalizeWorldState({ ...economic(),
    projects: [project("roads", "France", 30, { targetDate: "1912-12-31" })],
    nationalTreasury: treasury([account("France", { liquidCashMinor: 0,
      monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 0 } })]) });
  const period = { fromDate: "1912-01-01", toDate: "1912-01-31", host: "France", round: 3 };
  const before = structuredClone(start);
  const forecast = tickProjects({ projects: start.projects, world: start, finance: start.projectFinance,
    treasury: start.nationalTreasury, ...period });
  const actual = advanceProjectsInWorld({ baseWorld: start, world: start, ...period });
  assert.deepEqual(forecast.outcomes, actual.outcomes);
  assert.ok(actual.outcomes.some(row => row.type === "stall" && row.projectId === "roads"));
  assert.equal(forecast.projects[0].spent, actual.world.projects[0].spent);
  assert.equal(forecast.projects[0].progress, actual.world.projects[0].progress);
  assert.equal(actual.world.projects[0].targetDate, "");
  assert.equal(estimateProjectFinish(start.projects[0], { world: start, projects: start.projects,
    host: "France", date: period.fromDate }), "");
  assert.deepEqual(start, before);
});

test("G4B2: ordinary shortfall advances without imaginary payment, then revenue clears arrears before Projects", () => {
  const start = normalizeWorldState({ ...economic(), projects: [project("roads", "France", 30)],
    nationalTreasury: treasury([account("France", { liquidCashMinor: 0,
      monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 90 } })]) });
  start.nationalTreasury = appendNationalTreasuryRateAmendment(start.nationalTreasury, {
    owner: "France", effectiveDate: "1912-01-04", sourceEventId: "fixture:recovery",
    monthlyCashFlows: { revenueMinor: 120, ordinaryExpenditureMinor: 30 },
  }, { gameDate: "1912-01-01", authorize: () => true });
  const before = structuredClone(start);
  const first = run(start, "1912-01-01", "1912-01-03");
  const r = first.nationalTreasury.settlement.receipts[0];
  assert.equal(r.ordinaryDueMinor, 6);
  assert.equal(r.ordinaryExpenditureMinor, 2);
  assert.equal(r.openingOrdinaryArrearsMinor, 0);
  assert.equal(r.closingOrdinaryArrearsMinor, 4);
  assert.equal(r.closingCashMinor, 0);
  assert.equal(r.ordinaryProjectMinor, 0);
  assert.equal(first.projects[0].spent, 0);
  const second = run(normalizeWorldState(JSON.parse(JSON.stringify(first))), "1912-01-03", "1912-01-05");
  const s = second.nationalTreasury.settlement.receipts[1];
  assert.equal(s.openingOrdinaryArrearsMinor, 4);
  assert.equal(s.ordinaryDueMinor, 2);
  assert.equal(s.ordinaryExpenditureMinor, 6);
  assert.equal(s.closingOrdinaryArrearsMinor, 0);
  assert.equal(s.ordinaryProjectMinor, 2);
  assert.equal(s.closingCashMinor, 0);
  const full = run(start, "1912-01-01", "1912-01-05");
  assert.deepEqual(full.nationalTreasury.settlement.receipts[0].projectCharges,
    second.nationalTreasury.settlement.receipts.flatMap(row => row.projectCharges));
  assert.deepEqual(start, before);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(second))).nationalTreasury, second.nationalTreasury);
});

test("G4B2: preserve a real V1-shaped receipt and activate V2 only at the accepted next boundary", () => {
  const legacy = treasury();
  const old = {
    id: JSON.stringify(["national-cash-v1", "scenario", "synthetic:France", "1912-01-01", "1912-01-02"]),
    owner: "France", fromDate: "1912-01-01", toDate: "1912-01-02",
    projectCharges: [], serviceCharges: [], revenueMinor: 3, ordinaryExpenditureMinor: 1,
    ordinaryProjectMinor: 0, debtServiceMinor: 0, closingCashMinor: 302,
    revenueCarry: 11, expenditureCarry: 3,
  };
  legacy.settlement.receipts.push(old);
  const base = normalizeWorldState({ ...economic(), projects: [], nationalTreasury: legacy });
  assert.deepEqual(base.nationalTreasury, legacy);
  const before = structuredClone(base);
  const next = run(base, "1912-01-02", "1912-01-03");
  const journal = next.nationalTreasury.settlement;
  assert.equal(journal.version, 2);
  assert.equal(journal.ordinaryArrearsSince, "1912-01-02");
  assert.deepEqual(journal.receipts[0], old);
  assert.equal(JSON.stringify(journal.receipts[0]), JSON.stringify(old));
  assert.equal(JSON.parse(journal.receipts[1].id)[0], "national-cash-v2");
  assert.equal(journal.receipts[1].openingOrdinaryArrearsMinor, 0);
  assert.equal(journal.receipts[1].ordinaryDueMinor, 1);
  assert.equal(journal.receipts[1].closingOrdinaryArrearsMinor, 0);
  assert.deepEqual(base, before);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury, next.nationalTreasury);
  for (const mutate of [
    j => {j.ordinaryArrearsSince = "1912-01-01";},
    j => {j.ordinaryArrearsSince = "1912-01-03";},
    j => {j.receipts[0].ordinaryDueMinor = 1;},
    j => {j.receipts[1].id = old.id;},
    j => {delete j.receipts[1].closingOrdinaryArrearsMinor;},
    j => {j.receipts[1].ordinaryDueMinor += 1;},
    j => {j.receipts[1].closingOrdinaryArrearsMinor += 1;},
    j => {j.receipts[1].openingOrdinaryArrearsMinor += 1;},
  ]) {
    const bad = structuredClone(next);
    mutate(bad.nationalTreasury.settlement);
    assert.throws(() => normalizeWorldState(bad), /Treasury:/);
  }
  const badLegacy = structuredClone(base);
  badLegacy.nationalTreasury.accounts[0].liquidCashMinor = 0;
  badLegacy.nationalTreasury.accounts[0].monthlyCashFlows = { revenueMinor: 0, ordinaryExpenditureMinor: 30 };
  assert.throws(() => normalizeWorldState(badLegacy), /Treasury:.*insufficient/);
});

test("G4B2: ordinary arrears do not consume earmarked credit or create a second loan liability", () => {
  const start = normalizeWorldState({ ...economic(), projects: [project("roads", "France", 60)],
    nationalTreasury: treasury([account("France", { cashAsOfDate: "1912-02-15",
      liquidCashMinor: 0, monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 300 } })]),
    projectFinance: funded(), projectFinanceDebt: [{ owner: "France", otherMinor: 0 }] });
  const next = run(start, "1912-02-15", "1912-02-17");
  const r = next.nationalTreasury.settlement.receipts[0];
  assert.equal(r.ordinaryDueMinor, 20);
  assert.equal(r.ordinaryExpenditureMinor, 0);
  assert.equal(r.closingOrdinaryArrearsMinor, 20);
  assert.equal(r.ordinaryProjectMinor, 0);
  assert.equal(r.debtServiceMinor, 0);
  assert.equal(r.closingCashMinor, 0);
  assert.equal(next.projects[0].spent, 1);
  assert.equal(r.projectCharges.reduce((n, row) => n + row.loanFundedMinor, 0), 100);
  const [loan] = projectFinanceSnapshot(next.projectFinance, "1912-02-17");
  assert.equal(loan.remainingMinor, 0, "earmarked proceeds were used");
  assert.equal(loan.outstandingMinor, 100, "the actual loan liability is unchanged");
  assert.equal(loan.costAppliedMinor, 100);
  assert.deepEqual(next.projectFinanceDebt, start.projectFinanceDebt);
  assert.equal(next.countryStats.France.economy.budgetBalance, start.countryStats.France.economy.budgetBalance);
});

test("G4B2: exact large arrears remain independently scoped by owner and forecast is pure", () => {
  const huge = "9007199254740993";
  const start = normalizeWorldState({ ...economic(["France", "Germany"]), projects: [
    project("roads", "France", 30), project("rail", "Germany", 30)],
    nationalTreasury: treasury([
      account("France", { liquidCashMinor: 0, monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: huge } }),
      account("Germany", { liquidCashMinor: 3000, monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 30 } }),
    ]) });
  const before = structuredClone(start);
  const period = { fromDate: "1912-01-01", toDate: "1912-01-31", host: "France", round: 3 };
  const forecast = tickProjects({ projects: start.projects, world: start, treasury: start.nationalTreasury, ...period });
  const result = advanceProjectsInWorld({ baseWorld: start, world: start, ...period });
  const [f, g] = result.world.nationalTreasury.settlement.receipts;
  assert.equal(f.closingOrdinaryArrearsMinor, huge);
  assert.equal(f.ordinaryDueMinor, huge);
  assert.equal(f.ordinaryExpenditureMinor, 0);
  assert.equal(f.closingCashMinor, 0);
  assert.equal(g.closingOrdinaryArrearsMinor, 0);
  assert.equal(g.ordinaryProjectMinor, 3000);
  assert.equal(g.closingCashMinor, 0);
  assert.deepEqual(forecast.outcomes, result.outcomes);
  assert.deepEqual(start, before);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(result.world))).nationalTreasury, result.world.nationalTreasury);
  const poisoned = structuredClone(result.world);
  poisoned.nationalTreasury.settlement.receipts[1].id = JSON.stringify(["national-cash-v1", "scenario", "synthetic:Germany", period.fromDate, period.toDate]);
  assert.throws(() => normalizeWorldState(poisoned), /Treasury:/);
});

test("G4B2: arrears are bounded and cannot be laundered into a zero-cash receipt with discretionary debit", () => {
  const start = normalizeWorldState({ ...economic(), projects: [],
    nationalTreasury: treasury([account("France", { liquidCashMinor: 0,
      monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 60 } })]) });
  const next = run(start, "1912-01-01", "1912-01-02");
  const poisoned = structuredClone(next);
  const r = poisoned.nationalTreasury.settlement.receipts[0];
  r.ordinaryExpenditureMinor = 0;
  r.closingOrdinaryArrearsMinor = 2;
  r.projectCharges.push({ date: "1912-01-02", projectId: "roads", paidMinor: 1, loanFundedMinor: 0 });
  r.ordinaryProjectMinor = 1;
  assert.throws(() => normalizeWorldState(poisoned), /Treasury:/);
  const max = normalizeWorldState({ ...economic(), projects: [],
    nationalTreasury: treasury([account("France", { liquidCashMinor: 0,
      monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: "999999999999999999999999999999" } })]) });
  const before = structuredClone(max);
  assert.throws(() => run(max, "1912-01-01", "1912-03-01"), /Treasury:.*arrears.*bounds/);
  assert.deepEqual(max, before);
});

test("large canonical Project cents survive accepted daily settlement, reload and split periods with all projects active", () => {
  const start = normalizeWorldState({ ...economic(), projects: [
    project("roads", "France", 0.30, { spent: 150000000.01 }),
    project("schools", "France", 0.60, { spent: 150000000.02 }),
    project("bridges", "France", 0.90, { spent: 10000000000.03 }),
  ], nationalTreasury: treasury([account("France", {
    liquidCashMinor: 1000, monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 0 },
  })]) });
  const frozen = structuredClone(start);
  const one = run(start, "1912-01-01", "1912-01-02");
  assert.deepEqual(one.projects.map(p => p.spent), [150000000.02, 150000000.04, 10000000000.06]);
  const receipt = one.nationalTreasury.settlement.receipts[0];
  assert.equal(receipt.ordinaryProjectMinor, 6);
  assert.equal(receipt.closingCashMinor, 994);
  assert.deepEqual(receipt.projectCharges.map(r => [r.projectId,r.paidMinor]).sort(), [["bridges",3],["roads",1],["schools",2]]);
  const reloaded = normalizeWorldState(JSON.parse(JSON.stringify(one)));
  const split = run(reloaded, "1912-01-02", "1912-01-08");
  const full = run(start, "1912-01-01", "1912-01-08");
  assert.deepEqual(split.projects.map(p => p.spent), full.projects.map(p => p.spent));
  assert.deepEqual(split.nationalTreasury.settlement.receipts.flatMap(r => r.projectCharges), full.nationalTreasury.settlement.receipts.flatMap(r => r.projectCharges));
  assert.equal(full.nationalTreasury.settlement.receipts[0].closingCashMinor, 958);
  assert.equal(split.nationalTreasury.settlement.receipts.at(-1).closingCashMinor, 958);
  assert.deepEqual(split.nationalTreasury.settlement.receipts[0], receipt);
  assert.ok(full.projects.every(p => p.status === "active"));
  assert.deepEqual(start, frozen);
});
