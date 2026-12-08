import test from "node:test";
import assert from "node:assert/strict";

import { normalizeNationalTreasury, NATIONAL_TREASURY_VERSION } from "./nationalTreasury.js";
import { advanceProjectsInWorld, normalizeWorldState } from "./gameState.js";

const account = (overrides = {}) => ({
  owner: "France",
  cashAsOfDate: "2026-01-01",
  liquidCashMinor: "12000000000",
  source: { kind: "scenario", id: "scenario:france:fiscal-opening" },
  monthlyCashFlows: { revenueMinor: "230000000", ordinaryExpenditureMinor: "220000000" },
  ...overrides,
});

const ledger = (accounts = [account()], overrides = {}) => ({
  version: NATIONAL_TREASURY_VERSION,
  accountingUnit: "USD_2026_CENTS",
  accounts,
  ...overrides,
});

test("legacy and nonmonetary worlds do not gain invented treasury cash or flows", () => {
  const legacy = normalizeWorldState({ countryStats: { France: { economy: { gdp: 1_200_000 } } } });
  assert.equal(Object.hasOwn(legacy, "nationalTreasury"), false);
  assert.equal(normalizeNationalTreasury(undefined), undefined);
  assert.throws(() => normalizeWorldState({ nationalTreasury: undefined }), /Treasury:.*baseline/);
  const nonmonetary = normalizeWorldState({ projectFundingMode: "nonmonetary" });
  assert.equal(Object.hasOwn(nonmonetary, "nationalTreasury"), false);
  assert.throws(() => normalizeWorldState({ projectFundingMode: "nonmonetary", nationalTreasury: ledger() }), /Treasury.*non-monetary/i);
});

test("source-attributed cash and the complete optional monthly flow pair survive canonical world reload", () => {
  const original = { nationalTreasury: ledger() };
  const initial = normalizeWorldState(original);
  const repeated = normalizeWorldState(JSON.parse(JSON.stringify(initial)));
  assert.deepEqual(repeated.nationalTreasury, initial.nationalTreasury);
  assert.equal(repeated.nationalTreasury.accounts[0].liquidCashMinor, 12_000_000_000);
  assert.deepEqual(repeated.nationalTreasury.accounts[0].monthlyCashFlows,
    { revenueMinor: 230_000_000, ordinaryExpenditureMinor: 220_000_000 });
  assert.equal(repeated.nationalTreasury.accounts[0].source.id, "scenario:france:fiscal-opening");
  assert.equal(Object.hasOwn(normalizeWorldState({ nationalTreasury: ledger([account({ monthlyCashFlows: undefined })]) }).nationalTreasury.accounts[0], "monthlyCashFlows"), false);
});

test("explicit treasury zero is not missing, and large exact minor amounts are not converted through float", () => {
  const normalized = normalizeNationalTreasury(ledger([account({
    liquidCashMinor: 0,
    monthlyCashFlows: { revenueMinor: 0, ordinaryExpenditureMinor: "9007199254740993" },
  })]));
  assert.equal(normalized.accounts[0].liquidCashMinor, 0);
  assert.equal(normalized.accounts[0].monthlyCashFlows.revenueMinor, 0);
  assert.equal(normalized.accounts[0].monthlyCashFlows.ordinaryExpenditureMinor, "9007199254740993");
});

test("malformed amounts, unsupported currencies, invented provenance, and incomplete flow rates fail closed", () => {
  const invalid = [
    ledger([], { version: 999 }),
    ledger([], { accountingUnit: "EUR" }),
    ledger([account({ liquidCashMinor: -1 })]),
    ledger([account({ liquidCashMinor: 1.25 })]),
    ledger([account({ liquidCashMinor: "001" })]),
    ledger([account({ liquidCashMinor: "1e9" })]),
    ledger([account({ liquidCashMinor: null })]),
    ledger([account({ cashAsOfDate: "2026-02-30" })]),
    ledger([account({ cashAsOfDate: "2026-01-01 " })]),
    ledger([account({ cashAsOfDate: " 2026-01-01" })]),
    ledger([account({ cashAsOfDate: "2026-01-01T00:00:00Z" })]),
    ledger([account({ source: { kind: "guess", id: "story" } })]),
    ledger([account({ source: { kind: "scenario", id: " " } })]),
    ledger([account({ monthlyCashFlows: { revenueMinor: 100 } })]),
    ledger([account({ monthlyCashFlows: { revenueMinor: 100, ordinaryExpenditureMinor: -1 } })]),
    ledger([account({ injectedBudget: 9000000 })]),
    ledger([account({ source: { kind: "reviewed", id: "reviewed:france", silent: true } })]),
  ];
  for (const entry of invalid) {
    assert.throws(() => normalizeNationalTreasury(entry), /Treasury:/, JSON.stringify(entry));
  }
});

test("owners cannot be duplicated through aliases and overcapacity cannot be silently trimmed", () => {
  assert.throws(() => normalizeWorldState({ nationalTreasury: ledger([
    account(), account({ owner: "FRANCE", source: { kind: "reviewed", id: "other" } }),
  ]) }), /Treasury:.*duplicate/i);
  assert.throws(() => normalizeNationalTreasury(ledger(Array.from({ length: 257 }, (_, index) =>
    account({ owner: `Polity ${index}`, source: { kind: "scenario", id: `scenario:${index}` } })
  ))), /Treasury:.*capacity/i);
});

test("an authored cash baseline is not silently spent by legacy Projects before the treasury settlement gate exists", () => {
  const world = normalizeWorldState({
    nationalTreasury: ledger([account({ liquidCashMinor: 2_000_000 })]),
    countryStats: { France: { economy: { gdp: 1_200_000_000, budgetBalance: 0, publicDebt: 0 } } },
    projects: [{
      id: "roads", name: "Roads", ownerCode: "France", status: "active", funding: "normal",
      plan: { durationDays: 60, monthlyCost: 1000, milestones: [], effects: [] },
    }],
  });
  const result = advanceProjectsInWorld({
    baseWorld: world, world, host: "France", round: 2, fromDate: "2026-01-01", toDate: "2026-01-08",
  });
  assert.ok(result.world.projects[0].spent > 0);
  assert.deepEqual(result.world.nationalTreasury, world.nationalTreasury);
});
