import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState, advanceProjectsInWorld } from "./gameState.js";
import { appendNationalTreasuryRateAmendment } from "./nationalTreasurySettlement.js";
import * as view from "./nationalTreasuryView.js";
const date = "1912-01-01";
const game = (country = "France", gameDate = date) => ({ country, gameDate, round: 1 });
const account = (owner, cash = 1000, monthlyCashFlows = { revenueMinor: 101, ordinaryExpenditureMinor: 33 }) => ({
  owner, cashAsOfDate: date, liquidCashMinor: cash, source: { kind: "scenario", id: "fixture:"+owner }, monthlyCashFlows,
});
const world = (live = true) => normalizeWorldState({
  projects: [], nationalTreasury: { version: 1, accountingUnit: "USD_2026_CENTS",
    accounts: [account("France"), account("Germany", 9999)], ...(live ? { settlement: { version: 1, receipts: [] } } : {}) },
});
test("the Treasury view distinguishes missing, explicit zero, authored opening, and settled cash, without exposing foreign accounts", () => {
  assert.equal(view.nationalTreasuryView({}, game()).status, "unavailable");
  assert.deepEqual(view.nationalTreasuryView(world(), game(), { target: "Germany" }), { status: "unavailable" });
  assert.deepEqual(view.nationalTreasuryView(world(), game(), { target: "Unknown" }), { status: "unavailable" });
  assert.equal(view.nationalTreasuryView(world(), game("Germany"), { target: "Germany" }).liquidCashMinor, 9999);
  assert.deepEqual(view.nationalTreasuryView(world(), game("Germany"), { target: "France" }), { status: "unavailable" });
  assert.equal(view.nationalTreasuryView(world(), game(), { shared: true }).status, "unavailable");
  assert.equal(view.nationalTreasuryView({ projectFundingMode: "nonmonetary" }, game()).status, "nonmonetary");
  const initial = view.nationalTreasuryView(world(false), game("France", "1912-03-01"));
  assert.equal(initial.status, "opening");
  assert.equal(initial.asOfDate, date);
  assert.equal(initial.liquidCashMinor, 1000);
  assert.equal(view.nationalTreasuryView(world(), game()).status, "settled");
  assert.equal(view.nationalTreasuryView(world(), game("France","1912-01-02")).status, "clock-mismatch");
  const zero = world(false); zero.nationalTreasury.accounts[0].liquidCashMinor = 0;
  assert.equal(view.nationalTreasuryView(zero, game()).liquidCashMinor, 0);
});
test("dated policy and actual receipts are presented at the settled clock, not projected from an opening balance", () => {
  const base = world();
  base.nationalTreasury = appendNationalTreasuryRateAmendment(base.nationalTreasury, {
    owner: "France", effectiveDate: "1912-01-12", sourceEventId: "fixture:policy",
    monthlyCashFlows: { revenueMinor: 203, ordinaryExpenditureMinor: 61 },
  }, { gameDate: date, projectFinance: base.projectFinance, authorize: () => true });
  const initial = view.nationalTreasuryView(base, game());
  assert.equal(initial.pendingRates.length, 1);
  assert.equal(initial.monthlyCashFlows.revenueMinor, 101);
  const advanced = advanceProjectsInWorld({ baseWorld: base, world: base, fromDate: date, toDate: "1912-01-31", host: "France" }).world;
  const actual = view.nationalTreasuryView(advanced, game("France", "1912-01-31"));
  assert.equal(actual.liquidCashMinor, 1118);
  assert.equal(actual.monthlyCashFlows.revenueMinor, 203);
  assert.equal(actual.pendingRates.length, 0);
  assert.equal(actual.receipts.length, 1);
  assert.equal(actual.receipts[0].revenueMinor, 169);
  assert.equal(actual.receipts[0].owner, "France");
  assert.equal(actual.receipts[0].ordinaryProjectMinor, 0);
});
test("exact fiscal amount display and input never pass through an unsafe Number", () => {
  assert.equal(view.formatTreasuryMinor("999999999999999999999999999999"), "$9,999,999,999,999,999,999,999,999,999.99");
  assert.equal(view.formatTreasuryMinor(0), "$0.00");
  assert.equal(view.formatTreasuryMinor(undefined), "—");
  assert.equal(view.parseTreasuryMajorInput("90071992547409.93"), "9007199254740993");
  assert.equal(view.parseTreasuryMajorInput("0.00"), 0);
  assert.equal(view.parseTreasuryMajorInput("12.3"), 1230);
  for(const invalid of ["","-1","1.001","1e9","1,000","12345678901234567890123456789"]) assert.throws(()=>view.parseTreasuryMajorInput(invalid), /Treasury:/);
});

test("opening assessment launch is restricted to an assessed own monetary government without an existing ledger",()=>{
 const w=normalizeWorldState({countryStats:{France:{population:{total:1000000},economy:{gdp:500000000}}}});
 const reading=view.nationalTreasuryView(w,game());
 assert.equal(reading.status,"unavailable");
 assert.equal(reading.openingAvailable,true);
 assert.equal(reading.openingOwner,"France");
 assert.notEqual(view.nationalTreasuryView(w,game(),{target:"Germany"}).openingAvailable,true);
 assert.notEqual(view.nationalTreasuryView(w,game(),{shared:true}).openingAvailable,true);
 assert.notEqual(view.nationalTreasuryView({...w,activeInteractive:{id:"scene"}},game()).openingAvailable,true);
 assert.notEqual(view.nationalTreasuryView({...w,groups:{France:{name:"France"}}},game()).openingAvailable,true);
 assert.notEqual(view.nationalTreasuryView({...w,nationalTreasury:world(false).nationalTreasury},game()).openingAvailable,true);
 assert.notEqual(view.nationalTreasuryView({},game()).openingAvailable,true);
});

test("G4B2: ordinary arrears are unset before activation and explicit after accepted settlement", () => {
  const base = world();
  assert.equal(view.nationalTreasuryView(base, game()).ordinaryArrearsMinor, undefined);
  const next = advanceProjectsInWorld({ baseWorld: base, world: base, fromDate: date, toDate: "1912-01-02", host: "France" }).world;
  const actual = view.nationalTreasuryView(next, game("France", "1912-01-02"));
  assert.equal(actual.ordinaryArrearsMinor, 0);
  assert.equal(actual.ordinaryArrearsSince, date);
  assert.equal(view.nationalTreasuryView(next, game("France", "1912-01-02"), { target: "Germany" }).ordinaryArrearsMinor, undefined);
});

test("opening review shows the actual annual fiscal shares, including anomalous estimates",()=>{
 const account={openingAssessment:{macroContext:{gdp:1050000000000}},monthlyCashFlows:{revenueMinor:"17500000000000",ordinaryExpenditureMinor:"16187500000000"}};
 assert.deepEqual(view.treasuryOpeningFiscalShares(account),{revenue:200,expenditure:185});
 account.monthlyCashFlows={revenueMinor:"1750000000000",ordinaryExpenditureMinor:"1618750000000"};
 assert.deepEqual(view.treasuryOpeningFiscalShares(account),{revenue:20,expenditure:18.5});
 assert.equal(view.treasuryOpeningFiscalShares({...account,openingAssessment:null}),null);
});
