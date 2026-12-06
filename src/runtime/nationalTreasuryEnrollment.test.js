/*! Open Historia - prospective multi-government Treasury enrollment. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,advanceProjectsInWorld,applyCountryStatPatchToWorld} from "./gameState.js";
import {normalizeNationalTreasury} from "./nationalTreasury.js";
import {previewTreasuryOpening,applyReviewedTreasuryOpening,CONFIRM_TREASURY_OPENING} from "./nationalTreasuryOpening.js";
import {appendNationalTreasuryRateAmendment,fiscalCashBalances,appendNationalTreasuryAccount} from "./nationalTreasurySettlement.js";
import {nationalTreasuryView} from "./nationalTreasuryView.js";
import {executeNativeAgreementBoundary} from "./nativeAgreementTurn.js";
import {settleAgreementStarts} from "../Game/AI/agreementEngine.js";
import {assertFreshScenarioTreasurySeed} from "../../server/scenarioTreasurySeed.js";

const start="2026-01-01",mid="2026-01-11",end="2026-01-31",next="2026-02-01";
const A="France",B="Germany",C="Italy";
const rates={revenueMinor:300,ordinaryExpenditureMinor:30};
const account=owner=>({owner,cashAsOfDate:start,liquidCashMinor:1000,source:{kind:"scenario",id:"seed:"+owner},monthlyCashFlows:rates});
const fixture=()=>normalizeWorldState({
  projects:[],countryStats:Object.fromEntries([A,B,C].map(owner=>[owner,{population:{total:1000000},economy:{gdp:500000000,publicDebt:30}}])),
  nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[account(A)],settlement:{version:1,receipts:[]}}
});
const game=(country,gameDate,revision=1)=>({country,gameDate,round:4,playerControl:{version:1,revision,formerCountries:country===A?[B]:[A]}});
const command={liquidCashMinor:500,monthlyCashFlows:{revenueMinor:90,ordinaryExpenditureMinor:30},basis:"Reviewed prospective cash opening.",uncertainty:"Estimated from available government context.",sources:[]};
const args=(world,country,date,revision=1)=>({world,game:game(country,date,revision),events:[]});
const review=(world,country,date)=>previewTreasuryOpening({...args(world,country,date),command});
const enroll=(world,country,date)=>applyReviewedTreasuryOpening({...args(world,country,date),review:review(world,country,date),approval:CONFIRM_TREASURY_OPENING});
const jump=(world,fromDate,toDate,host=A)=>advanceProjectsInWorld({baseWorld:world,world,host,round:5,fromDate,toDate}).world;
const journal=world=>world.nationalTreasury.settlement;
const balances=world=>Object.fromEntries(fiscalCashBalances(world.nationalTreasury).map(a=>[a.owner,a.liquidCashMinor]));
const reload=world=>normalizeWorldState(JSON.parse(JSON.stringify(world)));
const amend=(world,owner,date,effectiveDate,sourceEventId,monthlyCashFlows)=>({...world,nationalTreasury:appendNationalTreasuryRateAmendment(world.nationalTreasury,{owner,effectiveDate,sourceEventId,monthlyCashFlows},{gameDate:date,projectFinance:world.projectFinance,authorize:()=>true})});
test("PAC02: a second government enrolls only prospectively; original receipts, cash and rates remain exact",()=>{
  const base=amend(fixture(),A,start,"2026-01-06","tax-a",{revenueMinor:600,ordinaryExpenditureMinor:30});
  const first=jump(base,start,mid);
  const old=structuredClone(first),ticket=review(first,B,mid);
  assert.deepEqual(first,old);
  const enrolled=enroll(first,B,mid);
  assert.deepEqual(journal(enrolled).receipts,journal(first).receipts);
  assert.deepEqual(journal(enrolled).rateAmendments,journal(first).rateAmendments);
  assert.deepEqual(enrolled.nationalTreasury.accounts[0],first.nationalTreasury.accounts[0]);
  assert.equal(ticket.account.owner,B);
  assert.equal(ticket.account.cashAsOfDate,mid);
  assert.deepEqual(balances(enrolled),{[A]:1150,[B]:500});
  assert.equal(nationalTreasuryView(first,game(B,mid)).openingAvailable,true);
  assert.equal(nationalTreasuryView(enrolled,game(B,mid)).liquidCashMinor,500);
  assert.equal(nationalTreasuryView(enrolled,game(B,mid),{target:A}).status,"unavailable");
  const amended=amend(enrolled,B,mid,"2026-01-12","tax-b",{revenueMinor:120,ordinaryExpenditureMinor:30});
  assert.equal(journal(amended).rateAmendments.at(-1).afterReceiptId,null);
  const after=jump(amended,mid,end,B);
  assert.deepEqual(journal(after).receipts.map(r=>[r.owner,r.fromDate,r.toDate]),[[A,start,mid],[A,mid,end],[B,mid,end]]);
  assert.deepEqual(balances(after),{[A]:1530,[B]:560});
  assert.deepEqual(reload(after).nationalTreasury,after.nationalTreasury);
  const baselineOnly=jump(first,mid,end,A);
  assert.deepEqual(journal(after).receipts.filter(r=>r.owner===A),journal(baselineOnly).receipts);
  assert.deepEqual(balances(first),{[A]:1150});
  assert.throws(()=>applyReviewedTreasuryOpening({...args(first,B,mid,3),review:ticket,approval:CONFIRM_TREASURY_OPENING}),/opening assessment.*changed/);
});
test("PAC02: multiple enrollments on the same and later boundaries preserve earlier account counts",()=>{
  const first=enroll(fixture(),B,start),second=enroll(first,C,start);
  assert.equal(journal(second).accountEnrollments.length,2);
  assert.deepEqual(balances(second),{[A]:1000,[B]:500,[C]:500});
  const endWorld=jump(second,start,mid);
  assert.equal(journal(endWorld).receipts.length,3);
  assert.deepEqual(reload(endWorld).nationalTreasury,endWorld.nationalTreasury);
  const after=jump(enroll(jump(first,start,mid),C,mid),mid,end);
  assert.deepEqual(journal(after).receipts.map(r=>r.owner),[A,B,A,B,C]);
  assert.deepEqual(reload(after).nationalTreasury,after.nationalTreasury);
});
test("PAC02: no replacement, backdating, unreviewed enrollment or missing source/anchor",()=>{
  const first=jump(fixture(),start,mid),enrolled=enroll(first,B,mid),after=jump(enrolled,mid,end);
  assert.throws(()=>review(first,A,mid),/existing Treasury account/);
  assert.throws(()=>review(first,B,start),/enrollment clock/);
  const before=structuredClone(first),ticket=review(first,B,mid);
  assert.throws(()=>appendNationalTreasuryAccount(first.nationalTreasury,ticket.account,{gameDate:mid,authorize:()=>false}),/mandate refused/);
  assert.deepEqual(first,before);
  for(const mutate of [
    t=>delete t.settlement.accountEnrollments,
    t=>t.settlement.accountEnrollments=null,
    t=>t.settlement.accountEnrollments[0].afterReceiptCount=0,
    t=>t.settlement.accountEnrollments[0].afterReceiptId="forged",
    t=>t.settlement.accountEnrollments[0].afterBoundaryId="forged",
    t=>t.settlement.accountEnrollments[0].accountId="forged",
    t=>t.settlement.accountEnrollments[0].date=start,
    t=>t.settlement.accountEnrollments[0].afterBoundaryCount=1,
    t=>t.settlement.accountEnrollments.push(t.settlement.accountEnrollments[0]),
    t=>t.settlement.receipts.splice(1,1),
    t=>t.accounts.reverse(),
  ]){
    const changed=structuredClone(after.nationalTreasury);mutate(changed);
    assert.throws(()=>normalizeNationalTreasury(changed),/Treasury:/);
  }
  assert.throws(()=>assertFreshScenarioTreasurySeed(enrolled,mid),/Treasury:.*opening assessment/);
});
test("PAC02: historical Agreement hashes survive unrelated account enrollment at same receipt boundary",()=>{
  const base=normalizeWorldState({...fixture(),agreements:[{id:"aid",title:"Aid",type:"trade_economic",status:"active",parties:[A,B],startedDate:start,createdRound:1,effects:{onSign:[{type:"payment",from:A,to:B,amount:2}]}}]});
  const signed=executeNativeAgreementBoundary(base,start,onPayment=>settleAgreementStarts(base,{date:start,round:1,onPayment}).world,applyCountryStatPatchToWorld);
  const old=structuredClone(journal(signed).agreementBoundaries);
  assert.equal(old.length,1);
  assert.equal(balances(signed)[A],800);
  assert.throws(()=>review(signed,B,start),/reconciliation of existing external payment endpoints/);
  const enrolled=enroll(signed,C,start);
  assert.deepEqual(journal(enrolled).agreementBoundaries,old);
  assert.equal(journal(enrolled).accountEnrollments[0].afterBoundaryCount,1);
  assert.deepEqual(balances(enrolled),{[A]:800,[C]:500});
  const after=jump(enrolled,start,next);
  assert.deepEqual(journal(after).agreementBoundaries,old);
  assert.deepEqual(reload(after).nationalTreasury,after.nationalTreasury);
});
