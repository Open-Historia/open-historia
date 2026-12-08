/*! Open Historia - dated fiscal rate amendment regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import * as settlement from "./nationalTreasurySettlement.js";
import { normalizeWorldState, advanceProjectsInWorld } from "./gameState.js";
import { normalizeNationalTreasury } from "./nationalTreasury.js";
import { assertFreshScenarioTreasurySeed } from "../../server/scenarioTreasurySeed.js";

const opening = (owner = "France", date = "1912-01-01") => ({
  owner, cashAsOfDate: date, liquidCashMinor: 1000,
  source: { kind: "scenario", id: `fixture:${owner}` },
  monthlyCashFlows: { revenueMinor: 101, ordinaryExpenditureMinor: 33 },
});
const world = (accounts = [opening()]) => normalizeWorldState({
  projects: [], nationalTreasury: { version: 1, accountingUnit: "USD_2026_CENTS", accounts,
    settlement: { version: 1, receipts: [] } },
});
const jump = (base, fromDate, toDate, after = base) =>
  advanceProjectsInWorld({ baseWorld: base, world: after, fromDate, toDate, host: "France" }).world;
const command = (overrides = {}) => ({
  owner: "France", effectiveDate: "1912-01-12", sourceEventId: "fixture:tax-act",
  monthlyCashFlows: { revenueMinor: 203, ordinaryExpenditureMinor: 61 }, ...overrides,
});
const amend = (base, raw = command(), opts = {}) => ({
  ...base, nationalTreasury: settlement.appendNationalTreasuryRateAmendment(
    base.nationalTreasury, raw, {
      gameDate: "1912-01-01", projectFinance: base.projectFinance,
      authorize: () => true, ...opts,
    }),
});
const balance = (w) => settlement.fiscalCashBalances(w.nationalTreasury);
const journal = (w) => w.nationalTreasury.settlement;
const reload = (w) => normalizeWorldState(JSON.parse(JSON.stringify(w)));

test("dated rates apply on their effective day with exact fractional carry across split turns", () => {
  const base = world();
  const scheduled = amend(base);
  const bulk = jump(scheduled, "1912-01-01", "1912-01-31");
  const early = jump(scheduled, "1912-01-01", "1912-01-11");
  const split = jump(early, "1912-01-11", "1912-01-31");
  // Ten old-rate days and twenty new-rate days.
  const row = journal(bulk).receipts[0];
  assert.equal(row.revenueMinor, 169);
  assert.equal(row.ordinaryExpenditureMinor, 51);
  assert.equal(row.revenueCarry, 0);
  assert.equal(row.expenditureCarry, 20);
  assert.equal(row.closingCashMinor, 1118);
  assert.deepEqual(balance(split), balance(bulk));
  assert.deepEqual(reload(split).nationalTreasury, split.nationalTreasury);
  assert.deepEqual(scheduled.nationalTreasury.accounts, base.nationalTreasury.accounts);
  assert.deepEqual(journal(base), { version: 1, receipts: [] });
});

test("explicit authority, current clock and complete rates are required; no retroactive changes", () => {
  const first = jump(world(), "1912-01-01", "1912-01-11");
  const frozen = JSON.stringify(first);
  for (const [raw, opts] of [
    [command(), { authorize: undefined, gameDate: "1912-01-11" }],
    [command(), { authorize: () => false, gameDate: "1912-01-11" }],
    [command(), { gameDate: "1912-01-10" }],
    [command({ effectiveDate: "1912-01-11" }), { gameDate: "1912-01-11" }],
    [command({ owner: "Unknown" }), { gameDate: "1912-01-11" }],
    [command({ monthlyCashFlows: { revenueMinor: 1 } }), { gameDate: "1912-01-11" }],
    [command({ monthlyCashFlows: { revenueMinor: 0.1, ordinaryExpenditureMinor: 0 } }), { gameDate: "1912-01-11" }],
    [command({ effectiveDate: "1912-02-30" }), { gameDate: "1912-01-11" }],
    [command({ approved: true }), { gameDate: "1912-01-11" }],
  ]) assert.throws(() => amend(first, raw, opts), /Treasury:/);
  const approved = amend(first, command(), { gameDate: "1912-01-11" });
  assert.deepEqual(journal(approved).receipts, journal(first).receipts);
  assert.equal(journal(approved).rateAmendments[0].acceptedAt, "1912-01-11");
  assert.equal(journal(approved).rateAmendments[0].afterReceiptId, journal(first).receipts[0].id);
  assert.equal(JSON.stringify(first), frozen);
  assert.throws(() => amend(approved, command(), { gameDate: "1912-01-11" }), /Treasury:/);
  assert.throws(() => amend(approved, command({ effectiveDate: "1912-01-13" }), { gameDate: "1912-01-11" }), /Treasury:/);
});

test("source-bound amendment and consumed receipt binding reject edits and removal even for equal rates", () => {
  const base = world();
  const approved = amend(base, command({ monthlyCashFlows: opening().monthlyCashFlows }));
  const settled = jump(approved, "1912-01-01", "1912-01-31");
  assert.deepEqual(journal(settled).receipts[0].rateAmendmentIds, [journal(settled).rateAmendments[0].id]);
  for (const mutate of [
    (s) => { s.rateAmendments[0].sourceEventId = "different"; },
    (s) => { s.rateAmendments[0].effectiveDate = "1912-01-13"; },
    (s) => { s.rateAmendments[0].afterReceiptId = "invented"; },
    (s) => { s.rateAmendments[0].monthlyCashFlows.revenueMinor = 102; },
    (s) => { delete s.rateAmendments; },
    (s) => { delete s.receipts[0].rateAmendmentIds; },
  ]) {
    const corrupt = structuredClone(settled);
    mutate(journal(corrupt));
    assert.throws(() => reload(corrupt), /Treasury:/);
  }
});

test("future amendment has no effect on earlier history; native event phase cannot add one", () => {
  const base = world();
  const scheduled = amend(base, command({ effectiveDate: "1912-02-01" }));
  assert.deepEqual(journal(jump(scheduled, "1912-01-01", "1912-01-31")).receipts,
    journal(jump(base, "1912-01-01", "1912-01-31")).receipts);
  assert.throws(() => jump(base, "1912-01-01", "1912-01-02", scheduled), /Treasury:/);
  assert.throws(() => jump(scheduled, "1912-01-01", "1912-01-02", base), /Treasury:/);
});

test("multiple forward changes, owner isolation and legal owner rekeys preserve rate IDs", () => {
  const base = world([opening(), opening("Germany")]);
  const one = amend(base);
  const two = amend(one, command({ effectiveDate: "1912-01-20", sourceEventId: "fixture:second",
    monthlyCashFlows: { revenueMinor: 300, ordinaryExpenditureMinor: 0 } }));
  const settled = jump(two, "1912-01-01", "1912-01-31");
  assert.deepEqual(balance(settled)[1], balance(jump(base, "1912-01-01", "1912-01-31"))[1]);
  assert.equal(journal(settled).receipts[0].rateAmendmentIds.length, 2);
  assert.equal("rateAmendmentIds" in journal(settled).receipts[1], false);
  const renamed = normalizeNationalTreasury(settled.nationalTreasury,
    { resolveOwner: (owner) => owner === "France" ? "French Republic" : owner });
  assert.equal(renamed.settlement.rateAmendments[0].owner, "French Republic");
  assert.deepEqual(renamed.settlement.rateAmendments.map((r) => r.id), journal(settled).rateAmendments.map((r) => r.id));
  assert.equal(settlement.fiscalCashBalances(renamed)[0].liquidCashMinor, balance(settled)[0].liquidCashMinor);
});

test("BCE amendment and actual-day ordinary arrears remain deterministic", () => {
  const base = world([opening("France", "-0218-03-01")]);
  const ancient = amend(base, command({ effectiveDate: "-0218-03-02",
    monthlyCashFlows: { revenueMinor: 60, ordinaryExpenditureMinor: 0 } }), { gameDate: "-0218-03-01" });
  assert.equal(balance(jump(ancient, "-0218-03-01", "-0218-03-03"))[0].liquidCashMinor, 1004);
  const insolvent = amend(world(), command({ effectiveDate: "1912-01-02",
    monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: 60000 } }));
  const short = jump(insolvent, "1912-01-01", "1912-01-02");
  const receipt = journal(short).receipts[0];
  assert.equal(receipt.ordinaryDueMinor, 2000);
  assert.equal(receipt.ordinaryExpenditureMinor, 1000);
  assert.equal(receipt.closingOrdinaryArrearsMinor, 1000);
  assert.equal(receipt.closingCashMinor, 0);
  assert.equal(journal(insolvent).receipts.length, 0);
});

test("fresh scenario cannot launder a pending runtime amendment as authored opening", () => {
  const candidate = world();
  candidate.nationalTreasury.settlement.rateAmendments = [{ id: "runtime-amendment" }];
  assert.throws(() => assertFreshScenarioTreasurySeed(candidate, "1912-01-01"), /Treasury:.*amendment/i);
  candidate.nationalTreasury.settlement.rateAmendments = null;
  assert.throws(() => assertFreshScenarioTreasurySeed(candidate, "1912-01-01"), /Treasury:.*amendment/i);
});

test("dated rates retain amendment IDs across live owner succession and later accepted turns", () => {
  const start = amend(world([opening("Old Polity")]), command({ owner: "Old Polity", effectiveDate: "1912-01-02" }));
  const first = jump(start, "1912-01-01", "1912-01-03");
  const change = { ...first, polityOverrides: { "New Polity": {
    code: "New Polity", name: "New Polity", status: "active", formerNames: ["Old Polity"],
  } } };
  const second = jump(first, "1912-01-03", "1912-01-05", change);
  const id = journal(first).rateAmendments[0].id;
  assert.equal(journal(second).rateAmendments[0].owner, "New Polity");
  assert.equal(journal(second).rateAmendments[0].id, id);
  assert.deepEqual(journal(second).receipts.map((row) => row.rateAmendmentIds), [[id], [id]]);
  assert.equal(balance(second)[0].owner, "New Polity");
  assert.deepEqual(reload(second).nationalTreasury, second.nationalTreasury);
});

test("rate command cannot introduce journal into read-only opening or exceed journal limits", () => {
  const readOnly = world();
  delete readOnly.nationalTreasury.settlement;
  assert.throws(() => amend(readOnly), /Treasury:/);
  const oversized = world();
  journal(oversized).rateAmendments = Array.from({length: 4097}, () => ({}));
  assert.throws(() => normalizeWorldState(oversized), /Treasury:.*oversized/);
  const scheduled = amend(world());
  assert.throws(() => amend(scheduled, command({ effectiveDate: "1912-01-10", sourceEventId: "fixture:earlier" })), /Treasury:.*order/);
  assert.throws(() => amend(scheduled, command({ effectiveDate: "1912-01-13",
    monthlyCashFlows: { revenueMinor: "1000000000000000000000000000000", ordinaryExpenditureMinor: 0 },
  })), /Treasury:/);
});

test("accepted rate authorizer receives detached canonical record and cannot mutate the result", () => {
  let observed;
  const result = amend(world(), command(), { authorize: (entry, account) => {
    observed = structuredClone(entry);
    entry.monthlyCashFlows.revenueMinor = 0;
    account.liquidCashMinor = 0;
    return true;
  } });
  assert.deepEqual(journal(result).rateAmendments[0], observed);
  assert.equal(result.nationalTreasury.accounts[0].liquidCashMinor, 1000);
});

test("G4B2: fresh seeds reject both V2 history and forged activation on V1", () => {
  const base = world();
  const advanced = jump(base, "1912-01-01", "1912-01-02");
  assert.throws(() => assertFreshScenarioTreasurySeed(advanced, "1912-01-01"), /Treasury:/);
  const forged = structuredClone(base);
  forged.nationalTreasury.settlement.ordinaryArrearsSince = "1912-01-01";
  assert.throws(() => assertFreshScenarioTreasurySeed(forged, "1912-01-01"), /Treasury:/);
  assert.throws(() => normalizeWorldState(forged), /Treasury:/);
  forged.nationalTreasury.settlement.version = 2;
  assert.throws(() => normalizeWorldState(forged), /Treasury:.*no accepted period/);
});
