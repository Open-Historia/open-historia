/*! Open Historia - exact P2B2b Project/N010 spending split regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { reconcileProjectSpending } from "./projectSpendReconciliation.js";
import { tickProjects } from "./projectEngine.js";
import { appendProjectFinanceCommand } from "./projectFinance.js";
import { advanceProjectsInWorld, normalizeWorldState } from "./gameState.js";

const project = (id, owner = "France", monthlyCost = 60, more = {}) => ({
  id, name: id, ownerCode: owner, status: "active", funding: "normal", spent: 0, progress: 0,
  plan: { durationDays: 365, monthlyCost, milestones: [], effects: [] }, ...more,
});
const world = { countryStats: { France: { economy: { gdp: 12_000_000, budgetBalance: 0, publicDebt: 0 } } } };
const period = { fromDate: "1912-02-15", toDate: "1912-02-17", host: "France" };
const authorized = (ledger, receipt) =>
  appendProjectFinanceCommand(ledger, receipt, { authorize: () => true });
const authorize = (more = {}) => ({
  id: "signed", type: "authorize", facilityId: "facility", date: "1912-02-09",
  mandateId: "mandate-sign", sourceEventId: "source-signed", borrower: "France",
  lenderKind: "polity", lenderId: "Germany", currency: "Synthetic franc",
  minorDigits: 2, originalLimitMinor: 100, limitMinor: 100,
  equivalenceBasis: "Synthetic, separately reviewed constant-2026 USD equivalence",
  annualRateBps: 0, maturity: "1913-02-09", repaymentSource: "projectAllowance",
  projectIds: ["roads"], ...more,
});
const draw = (more = {}) => ({
  id: "funded", type: "draw", facilityId: "facility", date: "1912-02-09",
  mandateId: "mandate-draw", sourceEventId: "source-drawn",
  originalMinor: 100, amountMinor: 100, eligibleFrom: "1912-02-16",
  supplierId: "Supplier Ltd.", projectId: "roads", ...more,
});
const funded = () => authorized(authorized(undefined, authorize()), draw());
const reconcile = (before, tick, extra = {}) => reconcileProjectSpending({
  projectsBefore: before, projectsAfter: tick.projects,
  financeAfter: tick.finance?.ledger, ...period, ...extra,
});

test("P2B2b: actual booked cents form period-identified proposals, not debits or GDP estimates", () => {
  const before = [project("roads", "France", 1)];
  const tick = tickProjects({ projects: before, world, fromDate: "1912-01-01", toDate: "1912-01-31", host: "France" });
  const args = { fromDate: "1912-01-01", toDate: "1912-01-31" };
  const first = reconcile(before, tick, args);
  assert.equal(tick.projects[0].spent, 1);
  assert.deepEqual(first.projectCosts.map(({ paidMinor, loanFundedMinor, ordinaryMinor }) =>
    [paidMinor, loanFundedMinor, ordinaryMinor]), [[100, 0, 100]]);
  assert.deepEqual(first.debtService, []);
  assert.equal(first.accountingUnit, "USD_2026_CENTS");
  assert.deepEqual(reconcile(before, tick, args), first, "pure replay does not charge twice");
  assert.equal(before[0].spent, 0);
  const second = tickProjects({ projects: tick.projects, world, fromDate: "1912-01-31", toDate: "1912-03-01", host: "France" });
  const continuing = reconcile(tick.projects, second, { fromDate: "1912-01-31", toDate: "1912-03-01" });
  assert.equal(continuing.projectCosts[0].paidMinor, 100);
  assert.notEqual(continuing.projectCosts[0].id, first.projectCosts[0].id);
});

test("P2B2b: N010 restricted direct supplier credit is separated from actual ordinary Project spending", () => {
  const before = [project("roads"), project("schools", "France", 30)];
  const finance = funded();
  const tick = tickProjects({ projects: before, world, finance, ...period });
  const proposal = reconcile(before, tick, { financeBefore: finance });
  assert.deepEqual(proposal.projectCosts.map((row) =>
    [row.projectId, row.paidMinor, row.loanFundedMinor, row.ordinaryMinor]),
  [["roads", 400, 100, 300], ["schools", 200, 0, 200]]);
  assert.deepEqual(proposal.debtService, []);
  assert.equal(tick.finance.ledger.receipts.filter((receipt) => receipt.type === "cost").length, 1);
  assert.deepEqual(reconcile(before, tick, { financeBefore: finance }), proposal);
  assert.equal(finance.receipts.length, 2, "base ledger remains unchanged");
});

test("P2B2b: a borrower service payment is separate from both Project spending and loan principal draws", () => {
  const prior = authorized(
    authorized(undefined, authorize({ date: "1912-01-01", maturity: "1912-02-16" })),
    draw({ date: "1912-01-01", eligibleFrom: "1912-01-02" }),
  );
  const before = [project("roads", "France", 0)];
  const tick = tickProjects({ projects: before, world, finance: prior, ...period });
  const proposal = reconcile(before, tick, { financeBefore: prior });
  assert.deepEqual(proposal.projectCosts, []);
  assert.equal(proposal.debtService.length, 1);
  assert.equal(proposal.debtService[0].owner, "France");
  assert.equal(proposal.debtService[0].principalMinor, 100);
  assert.equal(proposal.debtService[0].interestMinor, 0);
});

test("P2B2b: unassessed GDP never turns into paid cash; historical and nonmonetary work remain separate", () => {
  const before = [project("roads")];
  const tick = tickProjects({ projects: before, world: {}, ...period });
  assert.deepEqual(reconcile(before, tick).projectCosts, []);
  const nonmonetary = tickProjects({ projects: before, world: { projectFundingMode: "nonmonetary" }, ...period });
  assert.deepEqual(reconcile(before, nonmonetary).projectCosts, []);
});

test("P2B2b: unknown, altered, negative and overflowing Project/finance deltas refuse reconciliation", () => {
  const before = [project("roads")];
  const tick = tickProjects({ projects: before, world, ...period });
  assert.throws(() => reconcile(before, tick, { toDate: "1912-02-14" }), /period/);
  assert.throws(() => reconcile(before, tick, { fromDate: "1912-02-15 " }), /period/);
  assert.throws(() => reconcile(before, { projects: [{ ...tick.projects[0], id: "other" }] }), /board changed|identity changed/);
  assert.throws(() => reconcile(before, { projects: [{ ...tick.projects[0], spent: -1 }] }), /cumulative payment/);
  assert.throws(() => reconcile(before, { projects: [{ ...tick.projects[0], spent: 1.005 }] }), /fractional Project/);
  assert.throws(() => reconcile(before, { projects: [{ ...tick.projects[0], spent: 1e15 }] }), /unsafe|overflowing/);
  const credit = funded();
  const financed = tickProjects({ projects: before, world, finance: credit, ...period });
  const corrupted = structuredClone(financed.finance.ledger);
  corrupted.receipts[0].mandateId = "counterfeit";
  assert.throws(() => reconcile(before, financed, { financeBefore: credit, financeAfter: corrupted }), /receipt changed|committed/);
  assert.throws(() => reconcile(before, financed, { financeBefore: credit,
    projectsAfter: [{ ...financed.projects[0], spent: 0 }] }), /does not cover N010/);
});

test("P2B2b: accepted World returns proposals only when a treasury baseline exists; cash stays unchanged", () => {
  const bare = normalizeWorldState({ ...world, projects: [project("roads")] });
  const legacy = advanceProjectsInWorld({ baseWorld: bare, world: bare, ...period });
  assert.equal(Object.hasOwn(legacy, "projectSpending"), false);
  const treasury = {
    version: 1, accountingUnit: "USD_2026_CENTS", accounts: [
      { owner: "France", cashAsOfDate: "1912-02-15", liquidCashMinor: 10000,
        source: { kind: "scenario", id: "scenario:france:opening" } },
    ],
  };
  const start = normalizeWorldState({ ...bare, nationalTreasury: treasury });
  const accepted = advanceProjectsInWorld({ baseWorld: start, world: start, ...period });
  assert.deepEqual(accepted.world.nationalTreasury, start.nationalTreasury);
  assert.equal(accepted.projectSpending.projectCosts[0].ordinaryMinor, 400);
  assert.throws(() => advanceProjectsInWorld({ baseWorld: start, world: {
    ...start, nationalTreasury: { ...treasury, accounts: [{ ...treasury.accounts[0], liquidCashMinor: 20000 }] },
  }, ...period }), /Treasury: baseline changed/);
  assert.throws(() => advanceProjectsInWorld({ baseWorld: bare, world: start, ...period }), /Treasury: baseline introduced/);
});

test("large canonical Project dollars decode to unique exact cents without a fixed multiply tolerance", () => {
  const opening = [project("roads", "France", 30, { spent: 150000000.02 })];
  const closing = [{ ...opening[0], spent: 150000001.03 }];
  const proposal = reconcile(opening, { projects: closing });
  assert.equal(proposal.projectCosts[0].paidMinor, 101);
  assert.equal(proposal.projectCosts[0].ordinaryMinor, 101);
  for (const spent of [150000000.021, 1.005, 70368744177664.02, 1e15, -1, NaN, Infinity, "150000000.02"]) {
    assert.throws(() => reconcile(opening, { projects: [{ ...closing[0], spent }] }), /cumulative|fractional/);
  }
  const large = [project("roads", "France", 30, { spent: 10000000000.03 })];
  assert.equal(reconcile(large, { projects: [{ ...large[0], spent: 10000000000.04 }] }).projectCosts[0].paidMinor, 1);
  // These cents are uniquely representable even when multiplication lands
  // exactly on a half-cent at the edge of binary64 precision.
  const boundary = [project("roads", "France", 30, { spent: 35184372088832.02 })];
  assert.equal(reconcile(boundary, { projects: [{ ...boundary[0], spent: 35184372088832.03 }] }).projectCosts[0].paidMinor, 1);
});
