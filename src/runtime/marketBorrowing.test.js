import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,advanceProjectsInWorld} from "./gameState.js";
import {previewMarketLoan,acceptMarketLoan,ACCEPT_MARKET_OFFER} from "./projectFinanceWorld.js";
import {projectFinanceSnapshot} from "./projectFinance.js";
import {nationalTreasuryView} from "./nationalTreasuryView.js";
import {governmentFinanceHistory,treasuryCashRunway} from "./governmentFinanceView.js";
import {addGameDays} from "./gameDates.js";

const date="1912-01-01",game={country:"France",gameDate:date,round:1};
const base=({cash=10000000,revenue=1000000,ordinary=1000000,debt=0}={})=>normalizeWorldState({
 countryStats:{France:{economy:{gdp:100000000,publicDebt:debt,budgetBalance:0}}},
 nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner:"France",cashAsOfDate:date,liquidCashMinor:cash,source:{kind:"scenario",id:"fixture"},monthlyCashFlows:{revenueMinor:revenue,ordinaryExpenditureMinor:ordinary}}],settlement:{version:1,receipts:[]}}
});
const quote=(world,request={market:"domestic",amountMinor:1000000,years:2},g=game)=>previewMarketLoan({world,game:g,request});
const accept=(world,review=quote(world),g=game)=>acceptMarketLoan({world,game:g,review,approval:ACCEPT_MARKET_OFFER});
const cash=(w,d=date)=>BigInt(nationalTreasuryView(w,{...game,gameDate:d}).liquidCashMinor);
const advance=(w,from,to)=>advanceProjectsInWorld({baseWorld:w,world:w,host:"France",round:3,fromDate:from,toDate:to}).world;

test("market loan credits cash and canonical principal exactly once, with no restricted funds",()=>{
 const w=base(),before=structuredClone(w),q=quote(w),next=accept(w,q);
 assert.deepEqual(w,before);assert.equal(cash(next),11000000n);
 assert.equal(next.countryStats.France.economy.publicDebt,0.01);
 const [loan]=projectFinanceSnapshot(next.projectFinance,date);
 assert.equal(loan.outstandingMinor,1000000);assert.equal(loan.remainingMinor,0);
 assert.deepEqual(loan.buckets,[]);
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))),next);
 assert.throws(()=>accept(next,q),/changed/);
 assert.equal(governmentFinanceHistory(next,game).filter(x=>x.kind==="marketLoanProceeds").length,1);
 assert.equal(governmentFinanceHistory(next,game).reduce((n,r)=>n+BigInt(r.cashDeltaMinor??0),10000000n),cash(next));
});
test("credit capacity and explicit current approval are required",()=>{
 const w=base(),q=quote(w,{market:"international",amountMinor:1000000000,years:2});
 assert.ok(q.offer.principalMinor>0&&q.offer.principalMinor<q.offer.requestedMinor);
 assert.equal(quote(base({revenue:0})).offer.principalMinor,0);
 for(const opts of [{shared:true},{unseen:true}])assert.throws(()=>previewMarketLoan({world:w,game,request:q.request,...opts}),/fully revealed/);
 assert.throws(()=>acceptMarketLoan({world:w,game,review:q}),/explicit/);
 assert.throws(()=>accept(w,{...q,offer:{...q.offer,principalMinor:q.offer.principalMinor+1}}),/changed/);
 assert.throws(()=>accept(w,q,{...game,round:2}),/changed/);
 const n=accept(w,q);assert.ok(quote(n,q.request).offer.principalMinor<q.offer.principalMinor);
});
test("unmatched or altered draw and missing settlement fail closed",()=>{
 const n=accept(base());
 for(const mutate of [w=>delete w.nationalTreasury.settlement.marketDraws,w=>delete w.projectFinance,w=>{w.nationalTreasury.settlement.marketDraws[0].amountMinor++},w=>{w.nationalTreasury.settlement.marketDraws[0].afterReceiptCount++}]){
  const copy=structuredClone(n);mutate(copy);assert.throws(()=>normalizeWorldState(copy));
 }
});
test("annual coupon and maturity service consume cash independently of Project allowance",()=>{
 const w=base(),q=quote(w),n=accept(w,q),a=addGameDays(date,364),b=addGameDays(date,365),end=q.offer.maturity;
 const pre=advance(n,date,a);assert.equal(cash(pre,a),cash(n));
 const first=advance(pre,a,b),coupon=BigInt(q.offer.annualInterestMinor);
 assert.equal(cash(first,b),cash(n)-coupon);
 assert.equal(projectFinanceSnapshot(first.projectFinance,b)[0].outstandingMinor,1000000);
 const done=advance(first,b,end);
 assert.equal(cash(done,end),cash(w)-2n*coupon);
 assert.equal(projectFinanceSnapshot(done.projectFinance,end)[0].outstandingMinor,0);
 assert.equal(done.countryStats.France.economy.publicDebt,0);
 assert.equal(governmentFinanceHistory(done,{...game,gameDate:end}).reduce((n,r)=>n+BigInt(r.cashDeltaMinor??0),cash(w)),cash(done,end));
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(done))),done);
});
test("unpaid coupon remains overdue and blocks new modeled credit",()=>{
 const w=base({cash:0,ordinary:2000000}),q=quote(w),n=accept(w,q),end=addGameDays(date,365),after=advance(n,date,end);
 assert.equal(cash(after,end),0n);
 assert.ok(projectFinanceSnapshot(after.projectFinance,end)[0].arrearsInterestMinor>0);
 const next=quote(after,q.request,{...game,gameDate:end,round:2});
 assert.equal(next.offer.principalMinor,0);assert.equal(next.offer.reason,"overdue-loan-service");
 assert.equal(treasuryCashRunway(nationalTreasuryView(after,{...game,gameDate:end}),0).warning,true);
});
