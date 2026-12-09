import test from "node:test";
import assert from "node:assert/strict";
import * as fiscal from "./nationalTreasuryFiscalView.js";
import { normalizeWorldState, advanceProjectsInWorld } from "./gameState.js";

test("modeled result includes restricted Project costs and interest but not principal", () => {
  const receipt = { id: "r", owner: "France", fromDate: "1912-01-01", toDate: "1912-01-31",
    revenueMinor: 1000, ordinaryExpenditureMinor: 400, ordinaryProjectMinor: 100,
    debtServiceMinor: 250, closingCashMinor: 1250,
    projectCharges: [{ paidMinor: 300, loanFundedMinor: 200 }],
    serviceCharges: [{ interestMinor: 50, principalMinor: 200 }] };
  const before = structuredClone(receipt);
  const result = fiscal.modeledFiscalResult(receipt);
  assert.equal(result.modeledNetMinor, "250");
  assert.equal(result.cashDeltaMinor, "250");
  assert.equal(result.projectExpenseMinor, "300");
  assert.equal(result.restrictedProjectFundingMinor, "200");
  assert.equal(result.interestMinor, "50");
  assert.equal(result.principalMinor, "200");
  assert.deepEqual(receipt, before);
  receipt.serviceCharges[0].principalMinor = 100;
  receipt.debtServiceMinor = 150;
  assert.equal(fiscal.modeledFiscalResult(receipt).cashDeltaMinor, "350");
  assert.equal(fiscal.modeledFiscalResult(receipt).modeledNetMinor, "250");
});

test("unknown is not zero, signed amounts remain exact", () => {
  assert.equal(fiscal.modeledFiscalResult(undefined), null);
  const receipt = { id: "r", owner: "France", fromDate: "1912-01-01", toDate: "1912-01-02",
    revenueMinor: 0, ordinaryExpenditureMinor: 0, ordinaryProjectMinor: 0,
    debtServiceMinor: 0, closingCashMinor: 0, projectCharges: [], serviceCharges: [] };
  assert.equal(fiscal.modeledFiscalResult(receipt).modeledNetMinor, "0");
  receipt.ordinaryExpenditureMinor = "999999999999999999999999999999";
  assert.equal(fiscal.modeledFiscalResult(receipt).modeledNetMinor, "-999999999999999999999999999999");
  assert.equal(fiscal.formatFiscalMinor("-999999999999999999999999999999"), "-$9,999,999,999,999,999,999,999,999,999.99");
  assert.equal(fiscal.formatFiscalMinor("0"), "$0.00");
});

test("canonical settled receipts supply bounded own-government context only", () => {
  const date = "1912-01-01";
  const game = { country: "France", gameDate: date };
  const base = normalizeWorldState({ projects: [], nationalTreasury: {
    version: 1, accountingUnit: "USD_2026_CENTS", settlement: { version: 1, receipts: [] },
    accounts: ["France", "Germany"].map(owner => ({ owner, cashAsOfDate: date,
      liquidCashMinor: 1000, source: { kind: "scenario", id: "fixture:" + owner },
      monthlyCashFlows: { revenueMinor: 100, ordinaryExpenditureMinor: 40 } })) } });
  assert.equal(fiscal.treasuryFiscalContext(base, game), "");
  const advanced = advanceProjectsInWorld({ baseWorld: base, world: base, fromDate: date, toDate: "1912-01-31", host: "France" }).world;
  const current = { ...game, gameDate: "1912-01-31" };
  const before = structuredClone(advanced);
  const context = fiscal.treasuryFiscalContext(advanced, current);
  assert.match(context, /modeledNetMinor.*"60"/);
  assert.match(context, /not.*annual budget balance/i);
  assert.match(context, /1912-01-31/);
  assert.ok(context.length < 2000);
  assert.equal(fiscal.treasuryFiscalContext(advanced, current, { target: "Germany" }), "");
  assert.equal(fiscal.treasuryFiscalContext(advanced, current, { shared: true }), "");
  assert.equal(fiscal.treasuryFiscalContext(advanced, game), "");
  assert.deepEqual(advanced, before);
});

test("context reads the latest accepted interval only, including canonical owner aliases", () => {
  const date = "1912-01-01", middle = "1912-01-31", end = "1912-02-01";
  const base = normalizeWorldState({ projects: [],
    countryStats: { France: { economy: { gdp: 12000000, budgetBalance: -2, publicDebt: 1 } } },
    nationalTreasury: { version: 1, accountingUnit: "USD_2026_CENTS",
      accounts: [{ owner: "France", cashAsOfDate: date, liquidCashMinor: 1000,
        source: { kind: "scenario", id: "fixture:France" },
        monthlyCashFlows: { revenueMinor: 100, ordinaryExpenditureMinor: 40 } }],
      settlement: { version: 1, receipts: [] } } });
  const first = advanceProjectsInWorld({ baseWorld: base, world: base, fromDate: date, toDate: middle, host: "France" }).world;
  const last = advanceProjectsInWorld({ baseWorld: first, world: first, fromDate: middle, toDate: end, host: "France" }).world;
  const receipts = last.nationalTreasury.settlement.receipts;
  assert.equal(receipts.length, 2);
  const before = structuredClone(last);
  const context = fiscal.treasuryFiscalContext(last, { country: "FRA", gameDate: end }, { target: "France" });
  const projected = JSON.parse(context.split("\n").at(-1));
  assert.equal(projected.receiptId, receipts[1].id);
  assert.notEqual(projected.receiptId, receipts[0].id);
  assert.equal(projected.modeledNetMinor, "2");
  assert.equal(last.countryStats.France.economy.budgetBalance, -2);
  assert.deepEqual(last, before);
});

test("G4B2: own current fiscal context differentiates paid result from newly incurred obligations and arrears", () => {
  const base = normalizeWorldState({ projects: [], nationalTreasury: {
    version: 1, accountingUnit: "USD_2026_CENTS", settlement: { version: 1, receipts: [] },
    accounts: [{ owner: "France", cashAsOfDate: "1912-01-01", liquidCashMinor: 0,
      source: { kind: "scenario", id: "fixture:shortfall" },
      monthlyCashFlows: { revenueMinor: 30, ordinaryExpenditureMinor: 90 } }] } });
  const next = advanceProjectsInWorld({ baseWorld: base, world: base, fromDate: "1912-01-01", toDate: "1912-01-03", host: "France" }).world;
  const game = { country: "France", gameDate: "1912-01-03" };
  const context = fiscal.treasuryFiscalContext(next, game);
  const r = JSON.parse(context.split("\n").at(-1));
  assert.equal(r.ordinaryDueMinor, "6");
  assert.equal(r.ordinaryExpenditureMinor, "2");
  assert.equal(r.openingOrdinaryArrearsMinor, "0");
  assert.equal(r.closingOrdinaryArrearsMinor, "4");
  assert.equal(r.modeledNetMinor, "0");
  assert.equal(r.cashDeltaMinor, "0");
  assert.match(context, /unpaid obligations are not savings/i);
  assert.match(context, /since 1912-01-01/);
  assert.ok(context.length < 2000);
  assert.equal(fiscal.treasuryFiscalContext(next, game, { shared: true }), "");
  assert.equal(fiscal.treasuryFiscalContext(next, game, { target: "Germany" }), "");
});

test("fiscal context distinguishes current and scheduled rates from latest paid interval",async()=>{
 const {appendNationalTreasuryRateAmendment}=await import("./nationalTreasurySettlement.js");
 const date="1912-01-01",end="1912-01-02",effectiveDate="1912-01-03",game={country:"France",gameDate:end};
 const base=normalizeWorldState({nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner:"France",cashAsOfDate:date,liquidCashMinor:1000,source:{kind:"scenario",id:"rates"},monthlyCashFlows:{revenueMinor:100,ordinaryExpenditureMinor:40}}],settlement:{version:1,receipts:[]}}});
 const world=advanceProjectsInWorld({baseWorld:base,world:base,fromDate:date,toDate:end,host:"France"}).world;
 world.nationalTreasury=appendNationalTreasuryRateAmendment(world.nationalTreasury,{owner:"France",effectiveDate,sourceEventId:"pending",monthlyCashFlows:{revenueMinor:120,ordinaryExpenditureMinor:50}},{gameDate:end,authorize:()=>true});
 const projected=JSON.parse(fiscal.treasuryFiscalContext(world,game).split("\n").at(-1));
 assert.equal(projected.receiptId,world.nationalTreasury.settlement.receipts[0].id);
 assert.deepEqual(projected.currentMonthlyCashFlows,{revenueMinor:100,ordinaryExpenditureMinor:40});
 assert.deepEqual(projected.pendingRates,[{effectiveDate,monthlyCashFlows:{revenueMinor:120,ordinaryExpenditureMinor:50}}]);
 assert.equal(fiscal.treasuryFiscalContext(world,game,{unseen:true}),"");
});
