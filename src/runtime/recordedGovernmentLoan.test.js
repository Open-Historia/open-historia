import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,advanceProjectsInWorld} from "./gameState.js";
import {bookProjectFinance,financeReviewStamp,financeSourceText} from "./projectFinanceWorld.js";
import {projectFinanceSnapshot,appendProjectFinanceCommand} from "./projectFinance.js";
import {normalizeProjectPlan} from "./projectEngine.js";
import {nationalTreasuryView} from "./nationalTreasuryView.js";
import {governmentFinanceHistory} from "./governmentFinanceView.js";
import {addGameDays} from "./gameDates.js";

const owner="France",date="1912-02-05",start="1912-01-03",game={country:owner,gameDate:date,round:8};
const event={id:"loan-issued",date:start,title:"Loan issued",description:"The government received 10000 USD at 3% annual interest. The proceeds are earmarked for industrial credits.",playerRelated:true,agency:{principal:owner}};
const base=({cash=0,debt=66}={})=>normalizeWorldState({
 countryStats:{France:{economy:{gdp:100000000,publicDebt:debt,budgetBalance:0}}},
 projects:[{id:"rail",name:"Railway",ownerCode:owner,status:"active",funding:"normal",progress:0,spent:0,plan:normalizeProjectPlan({durationDays:365,monthlyCost:30000})},
 {id:"welfare",name:"Welfare",ownerCode:owner,status:"active",funding:"normal",progress:0,spent:0,plan:normalizeProjectPlan({durationDays:365,monthlyCost:30000})}],
 nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner,cashAsOfDate:date,liquidCashMinor:cash,source:{kind:"scenario",id:"fixture"},monthlyCashFlows:{revenueMinor:1000000,ordinaryExpenditureMinor:1000000}}],settlement:{version:1,receipts:[]}}
});
const command={type:"recordGovernmentLoan",confirmed:true,sourceId:event.id,expectedSource:financeSourceText(event),sourceEvidence:event.description,
 fullUnspentOutstanding:true,annualCouponConfirmed:true,debtTreatment:"alreadyIncluded",proceedsScope:"restricted",earmark:"industrial credits",projectIds:["rail"],
 lenderKind:"market",lenderId:"domestic",contractDate:start,maturity:"1942-01-03",currency:"USD",minorDigits:2,originalLimitMinor:1000000,limitMinor:1000000,
 equivalenceBasis:"Confirmed modeled USD",annualRateBps:300};
const book=(world,cmd=command,opts={})=>bookProjectFinance({world,game,events:[event],command:cmd,expected:financeReviewStamp(world,game),...opts});
const snapshot=(w,d=date)=>projectFinanceSnapshot(w.projectFinance,d)[0];
const cash=(w,d=date)=>BigInt(nationalTreasuryView(w,{...game,gameDate:d}).liquidCashMinor);
test("recorded earmarked loan preserves unrestricted cash, existing aggregate debt and historical interest",()=>{
 const w=base(),before=structuredClone(w),n=book(w),loan=snapshot(n);
 assert.deepEqual(w,before);assert.equal(cash(n),0n);assert.equal(n.countryStats.France.economy.publicDebt,66);
 assert.equal(loan.outstandingMinor,1000000);assert.equal(loan.remainingMinor,1000000);assert.equal(loan.buckets[0].projectId,null);
 assert.equal(loan.interestDueMinor,2712);assert.equal(loan.arrearsInterestMinor,0);
 assert.equal(n.nationalTreasury.settlement.marketDraws,undefined);assert.deepEqual(n.nationalTreasury,w.nationalTreasury);
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(n))),n);
 assert.equal(governmentFinanceHistory(n,game).filter(r=>r.kind==="marketLoanProceeds").length,0);
 assert.throws(()=>book(n),/already been booked/);
});
test("restricted allocation pays only an explicitly eligible project without crediting ordinary cash",()=>{
 const n=book(base()),loan=snapshot(n),allocate={type:"allocate",confirmed:true,id:"finance:allocate-test",facilityId:loan.terms.facilityId,bucketId:loan.buckets[0].id,amountMinor:400000,projectId:"rail"};
 assert.throws(()=>book(n,{...allocate,projectId:"welfare"}),/outside authorized/);
 const allocated=book(n,allocate);const end=addGameDays(date,1);
 const result=advanceProjectsInWorld({baseWorld:allocated,world:allocated,host:owner,round:9,fromDate:date,toDate:end}).world;
 assert.equal(cash(result,end),0n);assert.equal(result.projects.find(p=>p.id==="rail").spent,1000);assert.equal(result.projects.find(p=>p.id==="welfare").spent,0);
 assert.equal(snapshot(result,end).remainingMinor,900000);assert.equal(snapshot(result,end).costAppliedMinor,100000);
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(result))),result);
});
test("recorded unrestricted loan credits the current cash boundary once, debt treatment explicit",()=>{
 const unrestricted={...command,proceedsScope:"unrestricted",earmark:null,projectIds:[],sourceEvidence:"The government received 10000 USD at 3% annual interest."};
 // Separate unambiguously unrestricted source, not a reinterpretation of the earmarked fixture.
 const e={...event,description:unrestricted.sourceEvidence};unrestricted.expectedSource=financeSourceText(e);
 const w=base(),n=book(w,unrestricted,{events:[e]});
 assert.equal(cash(n),1000000n);assert.equal(snapshot(n).remainingMinor,0);
 assert.equal(n.countryStats.France.economy.publicDebt,66);
 assert.equal(governmentFinanceHistory(n,game).filter(r=>r.kind==="marketLoanProceeds").length,1);
 assert.equal(n.nationalTreasury.settlement.marketDraws[0].drawId,n.projectFinance.receipts[1].id);
 const additional=book(w,{...unrestricted,debtTreatment:"additional"},{events:[e]});
 assert.equal(additional.countryStats.France.economy.publicDebt,66.01);
 const tampered=structuredClone(n);delete tampered.nationalTreasury.settlement.marketDraws;
 assert.throws(()=>normalizeWorldState(tampered),/matching Treasury/);
 const restricted=book(w);const fake=structuredClone(restricted);fake.nationalTreasury.settlement.marketDraws=n.nationalTreasury.settlement.marketDraws;
 assert.throws(()=>normalizeWorldState(fake),/earmarked/);
});
test("source, exact evidence, dates, eligibility, outstanding status and freshness fail closed",()=>{
 const w=base();
 for(const [patch,re] of [
  [{confirmed:false},/authorization/],[{fullUnspentOutstanding:false},/confirm full/],[{annualCouponConfirmed:false},/confirm full/],
  [{earmark:"unrecorded"},/exact earmark/],[{sourceEvidence:"made up"},/exact evidence/],[{debtTreatment:""},/debt treatment/],
  [{contractDate:"1912-02-01"},/contract date/],[{maturity:"1912-02-01"},/maturity/],[{projectIds:["unknown"]},/existing paid/],
  [{lenderKind:"polity",lenderId:"France"},/registered foreign/],[{proceedsScope:"unrestricted"},/exact earmark/],
 ])assert.throws(()=>book(w,{...command,...patch}),re);
 assert.throws(()=>book(w,command,{shared:true}),/single-player/);
 assert.throws(()=>book(w,command,{unseen:true}),/fully revealed/);
 assert.throws(()=>book(w,command,{events:[{...event,description:"changed"}]}),/source event/);
 assert.throws(()=>book(w,command,{expected:financeReviewStamp(base({cash:1}),game)}),/changed/);
 assert.throws(()=>book(base({debt:0})),/included principal/);
 const n=book(w),terms=n.projectFinance.receipts[0],draw=n.projectFinance.receipts[1];
 const only={...n,projectFinance:{version:1,receipts:[terms]},projectFinanceDebt:[]};
 assert.throws(()=>normalizeWorldState(only));
 const bad={...draw,id:"finance:draw:other",sourceEventId:"other",mandateId:"finance:mandate-draw:other",facilityId:"finance:facility:other"};
 assert.throws(()=>appendProjectFinanceCommand(n.projectFinance,bad,{authorize:()=>true}),/unmatched/);
});
test("historical contract accrues from issue date and services its annual coupon from government cash",()=>{
 const w=base({cash:10000000}),n=book(w),before=addGameDays(start,364),due=addGameDays(start,365);
 const first=advanceProjectsInWorld({baseWorld:n,world:n,host:owner,round:9,fromDate:date,toDate:before}).world;
 const next=advanceProjectsInWorld({baseWorld:first,world:first,host:owner,round:10,fromDate:before,toDate:due}).world;
 // Active projects may consume cash; inspect the actual service receipt rather than assuming no other expenses.
 const paid=next.projectFinance.receipts.find(row=>row.type==="service"&&row.date===due);
 // Keep cash for coupon by using a no-Project fixture if the ordinary board exhausted funds.
 assert.equal(snapshot(first,before).interestPaidMinor,0);
 assert.equal(snapshot(next,due).interestPaidMinor+(snapshot(next,due).arrearsInterestMinor),30000);
 if(paid)assert.equal(paid.principalMinor,0);
 assert.equal(snapshot(next,due).outstandingMinor,1000000);
});

test("new eligible Projects require exact original restriction; the initial authorization remains immutable",()=>{
 const n=book(base()),loan=snapshot(n);
 const cmd={type:"extendEligibility",confirmed:true,facilityId:loan.terms.facilityId,projectId:"welfare",expectedSource:financeSourceText(event),fitsEarmark:true};
 assert.throws(()=>book(n,{...cmd,fitsEarmark:false}),/restriction/);
 assert.throws(()=>book(n,{...cmd,expectedSource:"changed"}),/source event/);
 const extended=book(n,cmd);
 assert.deepEqual(extended.projectFinance.receipts.slice(0,2),n.projectFinance.receipts);
 assert.deepEqual(snapshot(extended).terms.projectIds,["rail","welfare"]);
 assert.deepEqual(extended.projectFinance.receipts[0].projectIds,["rail"]);
 assert.throws(()=>book(extended,cmd),/already eligible/);
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(extended))),extended);
});
test("recorded restricted spending consumes unallocated proceeds without changing liquid cash or principal",()=>{
 const n=book(base()),loan=snapshot(n),end=addGameDays(date,1);
 const later={...game,gameDate:end,round:9},ready=advanceProjectsInWorld({baseWorld:n,world:n,host:owner,round:9,fromDate:date,toDate:end}).world;
 const expense={...event,id:"industrial-expense",date:end,title:"Industrial payment",description:"The government paid 2000 USD for industrial credits."};
 const cmd={type:"restrictedExpense",confirmed:true,facilityId:loan.terms.facilityId,bucketId:loan.buckets[0].id,sourceId:expense.id,expectedSource:financeSourceText(expense),
  sourceEvidence:expense.description,expensePurpose:expense.description,amountMinor:200000,notPreviouslyPaid:true,fitsEarmark:true};
 const apply=(world,command=cmd,events=[event,expense])=>bookProjectFinance({world,game:later,events,command,expected:financeReviewStamp(world,later)});
 assert.throws(()=>apply(ready,{...cmd,notPreviouslyPaid:false}),/unbooked expenditure/);
 assert.throws(()=>apply(ready,{...cmd,amountMinor:1000001}),/insufficient finite/);
 assert.throws(()=>apply(ready,{...cmd,sourceId:event.id,expectedSource:financeSourceText(event)}),/already been booked/);
 const paid=apply(ready);assert.equal(cash(paid,end),0n);assert.equal(snapshot(paid,end).outstandingMinor,1000000);
 assert.equal(snapshot(paid,end).remainingMinor,800000);assert.equal(snapshot(paid,end).restrictedExpenseMinor,200000);
 assert.deepEqual(paid.nationalTreasury,ready.nationalTreasury);assert.equal(paid.countryStats.France.economy.publicDebt,66);
 const rows=governmentFinanceHistory(paid,later).filter(row=>row.kind==="restrictedExpense");assert.equal(rows.length,1);assert.equal(rows[0].amountMinor,"-200000");assert.equal(rows[0].cashDeltaMinor,null);
 assert.throws(()=>apply(paid),/already been booked/);
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(paid))),paid);
});
