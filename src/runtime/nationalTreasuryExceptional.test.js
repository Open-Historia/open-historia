/*! Open Historia - exact one-off native Treasury cash regression. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "./gameState.js";
import { openTreasuryPaymentClock, settleNationalTreasuryPeriod, fiscalCashBalances, appendNationalTreasuryRateAmendment } from "./nationalTreasurySettlement.js";
import { tickProjects } from "./projectEngine.js";
import { normalizeNationalTreasury } from "./nationalTreasury.js";
import { appendProjectFinanceCommand } from "./projectFinance.js";
import { modeledFiscalResult } from "./nationalTreasuryFiscalView.js";
import { governmentFinanceHistory } from "./governmentFinanceView.js";
const start = "1912-01-01", first = "1912-01-02", last = "1912-01-03";
const owner = "France";
const base = (cash=100, rates={revenueMinor:30,ordinaryExpenditureMinor:60}) => normalizeWorldState({
  countryStats:{France:{economy:{gdp:12000000,budgetBalance:0,publicDebt:0}}},
  nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{
    owner,cashAsOfDate:start,liquidCashMinor:cash,source:{kind:"scenario",id:"exceptional-fixture"},monthlyCashFlows:rates,
  }],settlement:{version:1,receipts:[]}},
});
const row = (deltaMinor,date=first,actionId="order-1",sourceEventId="event-1") => ({owner,date,actionId,sourceEventId,deltaMinor});
const settle = (treasury, exceptionalTransactions=[], fromDate=start,toDate=last, charges=[]) =>
  settleNationalTreasuryPeriod(treasury,{fromDate,toDate,exceptionalTransactions,dailyPayments:charges,
    projectSpending:{fromDate,toDate,accountingUnit:"USD_2026_CENTS",projectCosts:charges.length?[{
      owner,projectId:"roads",paidMinor:charges.reduce((sum,r)=>sum+r.paidMinor,0),loanFundedMinor:0,ordinaryMinor:charges.reduce((sum,r)=>sum+r.paidMinor,0)
    }]:[],debtService:[]}});
const balance = treasury => fiscalCashBalances(treasury)[0].liquidCashMinor;
test("exceptional income and expense are dated, exact and visible only once in accepted receipts and history",()=>{
  const world=base(), prior=structuredClone(world), transactions=[row("50"),row("-20",last,"order-2","event-2")];
  const treasury=settle(world.nationalTreasury,transactions);
  const receipt=treasury.settlement.receipts[0];
  assert.equal(balance(treasury),128);
  assert.deepEqual(receipt.exceptionalTransactions.map(r=>r.deltaMinor),["50","-20"]);
  assert.equal(receipt.revenueMinor,2);
  assert.equal(receipt.ordinaryExpenditureMinor,4);
  assert.deepEqual(world,prior);
  const saved=normalizeWorldState(JSON.parse(JSON.stringify({...world,nationalTreasury:treasury})));
  assert.deepEqual(saved.nationalTreasury,treasury);
  const modeled=modeledFiscalResult(receipt);
  assert.equal(modeled.exceptionalIncomeMinor,"50");
  assert.equal(modeled.exceptionalExpenditureMinor,"20");
  assert.equal(modeled.cashDeltaMinor,"28");
  const history=governmentFinanceHistory(saved,{country:owner,gameDate:last});
  assert.equal(history.reduce((sum,r)=>sum+BigInt(r.cashDeltaMinor),100n),128n);
  assert.equal(history.find(r=>r.kind==="exceptionalIncome").sourceEventId,"event-1");
  assert.equal(history.find(r=>r.kind==="exceptionalExpenditure").actionId,"order-2");
  assert.deepEqual(governmentFinanceHistory(saved,{country:"Germany",gameDate:last}),[]);
});
test("native payment clock uses income before ordinary arrears and applies expense after obligations",()=>{
  const world=base(0),transactions=[row("20"),row("-5",first,"order-2","event-2")];
  const clock=openTreasuryPaymentClock(world.nationalTreasury,{fromDate:start,toDate:last,exceptionalTransactions:transactions});
  clock.advanceDay(first); assert.equal(clock.available(owner),19n);
  clock.spend(owner,7); clock.advanceDay(last); assert.equal(clock.available(owner),6n);
  clock.finish(); assert.equal(clock.available(owner),6n);
  const treasury=settle(world.nationalTreasury,transactions,start,last,[{owner,projectId:"roads",date:first,paidMinor:7,loanFundedMinor:0}]);
  assert.equal(balance(treasury),6);
});
test("ordinary arrears have priority over exceptional expense and incoming cash can clear arrears",()=>{
  const world=base(0,{revenueMinor:0,ordinaryExpenditureMinor:60});
  const noCash=settle(world.nationalTreasury,[],start,first);
  assert.equal(noCash.settlement.receipts[0].closingOrdinaryArrearsMinor,2);
  const result=settle(noCash,[row("5",last)],first,last);
  assert.equal(result.settlement.receipts[1].closingOrdinaryArrearsMinor,0);
  assert.equal(balance(result),1);
  assert.throws(()=>settle(noCash,[row("-1",last)],first,last),/insufficient cash for accepted exceptional/);
});
test("splitting the same transactions into two accepted periods preserves cash, carry, and source identity",()=>{
  const world=base(), rows=[row("50"),row("-20",last,"order-2","event-2")];
  const bulk=settle(world.nationalTreasury,rows);
  const split=settle(settle(world.nationalTreasury,[rows[0]],start,first),[rows[1]],first,last);
  assert.equal(balance(split),balance(bulk));
  assert.deepEqual(split.settlement.receipts.flatMap(r=>r.exceptionalTransactions),bulk.settlement.receipts[0].exceptionalTransactions);
  assert.equal(split.settlement.receipts[1].revenueCarry,bulk.settlement.receipts[0].revenueCarry);
});
test("insufficient expense fails on its actual day even if later income would cover it",()=>{
  const world=base(1,{revenueMinor:0,ordinaryExpenditureMinor:0}), prior=structuredClone(world);
  const rows=[row("-2"),row("100",last,"order-2","event-2")];
  assert.throws(()=>settle(world.nationalTreasury,rows),/insufficient cash for accepted exceptional expenditure on 1912-01-02/);
  const clock=openTreasuryPaymentClock(world.nationalTreasury,{fromDate:start,toDate:last,exceptionalTransactions:rows});
  clock.advanceDay(first);
  assert.throws(()=>clock.advanceDay(last),/insufficient cash/);
  assert.deepEqual(world,prior);
});
test("malformed, zero, duplicated, unknown-owner and out-of-period cash inputs fail closed",()=>{
  const world=base(), treasury=world.nationalTreasury;
  for(const rows of [[row("0")],[row("01")],[row(1)],[row("1",start)],[row("1","1912-01-04")],
    [{...row("1"),owner:"Germany"}],[{...row("1"),id:"forged"}],
    [row("1"),row("2",last,"order-1","event-2")],[row("1"),row("2",last,"order-2","event-1")],
    Array.from({length:17},(_,i)=>row("1",first,"o"+i,"e"+i))]){
    assert.throws(()=>settle(treasury,rows),/Treasury:/);
    assert.throws(()=>openTreasuryPaymentClock(treasury,{fromDate:start,toDate:last,exceptionalTransactions:rows}),/Treasury:/);
  }
  const settled=settle(treasury,[row("1")],start,first);
  assert.throws(()=>settle(settled,[row("2",last)],first,last),/duplicate exceptional transaction source/);
  assert.throws(()=>openTreasuryPaymentClock(undefined,{fromDate:start,toDate:last,exceptionalTransactions:[row("1")]}),/requires enabled settlement/);
});
test("receipt replay rejects tampered amount, identity, missing cash and malformed legacy receipt additions",()=>{
  const world=base(), treasury=settle(world.nationalTreasury,[row("50")]);
  for(const mutate of [r=>{r.exceptionalTransactions[0].deltaMinor="51"},r=>{r.exceptionalTransactions[0].id="bad"},r=>{r.closingCashMinor++},r=>{r.exceptionalTransactions=[]}]){
    const copy=structuredClone(treasury);mutate(copy.settlement.receipts[0]);
    assert.throws(()=>normalizeWorldState({...world,nationalTreasury:copy}),/Treasury:/);
  }
  const empty=settle(world.nationalTreasury);
  assert.equal(Object.hasOwn(empty.settlement.receipts[0],"exceptionalTransactions"),false);
});
test("the actual Project clock spends newly received cash but does not defer prior Project payments to fund a one-off",()=>{
  const world=base(0,{revenueMinor:0,ordinaryExpenditureMinor:0});
  const project={id:"roads",name:"Roads",ownerCode:owner,status:"active",funding:"normal",spent:0,progress:0,
    plan:{durationDays:365,monthlyCost:3,milestones:[],effects:[]}};
  const options={world,projects:[project],treasury:world.nationalTreasury,host:owner,round:2,fromDate:start,toDate:first,auditPayments:true};
  const paid=tickProjects({...options,exceptionalTransactions:[row("10")]});
  assert.equal(paid.payments[0].paidMinor,10);
  assert.equal(balance(settle(world.nationalTreasury,[row("10")],start,first,paid.payments)),0);
  assert.throws(()=>tickProjects({...options,exceptionalTransactions:[row("10"),row("-1",first,"order-2","event-2")]}),/insufficient cash/);
});


test("same source event cannot book both a one-off movement and a recurring rate amendment",()=>{
  const treasury=base().nationalTreasury;
  const rate=(sourceEventId,effectiveDate)=>({owner,sourceEventId,effectiveDate,monthlyCashFlows:{revenueMinor:30,ordinaryExpenditureMinor:60}});
  const scheduled=appendNationalTreasuryRateAmendment(treasury,rate("event-1",first),{gameDate:start,authorize:()=>true});
  assert.throws(()=>settle(scheduled,[row("1")]),/duplicate exceptional transaction source/);
  const done=settle(treasury,[row("1")],start,first);
  assert.throws(()=>appendNationalTreasuryRateAmendment(done,rate("event-1",last),{gameDate:first,authorize:()=>true}),/duplicate exceptional transaction source/);
});
test("exact cents beyond Number safe integer survive replay and owner rename without changing source identity",()=>{
  const world=base("9007199254740993",{revenueMinor:0,ordinaryExpenditureMinor:0});
  const result=settle(world.nationalTreasury,[row("2")]);
  assert.equal(balance(result),"9007199254740995");
  const renamed=normalizeNationalTreasury(result,{resolveOwner:name=>name===owner?"French Republic":name});
  assert.equal(renamed.accounts[0].owner,"French Republic");
  assert.equal(renamed.settlement.receipts[0].owner,"French Republic");
  assert.deepEqual(renamed.settlement.receipts[0].exceptionalTransactions,result.settlement.receipts[0].exceptionalTransactions);
  assert.equal(balance(renamed),"9007199254740995");
});
test("one-off settlements leave real V1 history intact and cannot backfill legacy receipts",()=>{
  const world=base(),treasury=structuredClone(world.nationalTreasury);
  const legacy={id:JSON.stringify(["national-cash-v1","scenario","exceptional-fixture",start,first]),owner,fromDate:start,toDate:first,
    projectCharges:[],serviceCharges:[],revenueMinor:1,ordinaryExpenditureMinor:2,ordinaryProjectMinor:0,debtServiceMinor:0,
    closingCashMinor:99,revenueCarry:0,expenditureCarry:0};
  treasury.settlement.receipts.push(legacy);
  const next=settle(normalizeNationalTreasury(treasury),[row("50",last)],first,last);
  assert.equal(next.settlement.version,2);
  assert.equal(next.settlement.ordinaryArrearsSince,first);
  assert.equal(balance(next),148);
  assert.equal(JSON.stringify(next.settlement.receipts[0]),JSON.stringify(legacy));
  const bad=structuredClone(next);
  bad.settlement.receipts[0].exceptionalTransactions=bad.settlement.receipts[1].exceptionalTransactions;
  assert.throws(()=>normalizeNationalTreasury(bad),/Treasury:/);
});
test("multi-account failure cannot apply only the first account's exceptional close",()=>{
  const world=base(100,{revenueMinor:0,ordinaryExpenditureMinor:0});
  const treasury=structuredClone(world.nationalTreasury);
  treasury.accounts.push({...treasury.accounts[0],owner:"Germany",liquidCashMinor:0,source:{kind:"scenario",id:"other-account"}});
  const clock=openTreasuryPaymentClock(normalizeNationalTreasury(treasury),{fromDate:start,toDate:first,
    exceptionalTransactions:[row("-10"),{...row("-1",first,"other-order","other-event"),owner:"Germany"}]});
  clock.advanceDay(first);
  assert.throws(()=>clock.finish(),/insufficient cash/);
  assert.equal(clock.available(owner),100n);
  assert.equal(clock.available("Germany"),0n);
  assert.throws(()=>clock.finish(),/insufficient cash/);
  assert.equal(clock.available(owner),100n);
});
const loanTerms = (sourceEventId="loan-source")=>({id:"signed",type:"authorize",facilityId:"facility",date:start,mandateId:"signed",
  sourceEventId,borrower:owner,lenderKind:"polity",lenderId:"Germany",currency:"Synthetic franc",
  minorDigits:2,originalLimitMinor:100,limitMinor:100,equivalenceBasis:"Synthetic review",annualRateBps:0,
  maturity:last,repaymentSource:"projectAllowance",projectIds:["roads"]});
const appendFinance=(ledger,receipt)=>appendProjectFinanceCommand(ledger,receipt,{authorize:()=>true});
test("N010 source cannot also be used for one-off domestic cash",()=>{
  const result=settle(base().nationalTreasury,[row("1")]);
  const same=appendFinance(undefined,loanTerms("event-1"));
  assert.throws(()=>normalizeNationalTreasury(result,{projectFinance:same}),/shares an N010 finance source/);
  const independent=appendFinance(undefined,loanTerms());
  assert.deepEqual(normalizeNationalTreasury(result,{projectFinance:independent}),result);
});
test("actual N010 service is paid before one-off expenditure; same-day income is available for service",()=>{
  const world=base(100,{revenueMinor:0,ordinaryExpenditureMinor:0});
  const finance=appendFinance(appendFinance(undefined,loanTerms()),{
    id:"draw",type:"draw",facilityId:"facility",date:start,mandateId:"draw",sourceEventId:"draw-source",
    originalMinor:100,amountMinor:100,eligibleFrom:first,supplierId:"SyntheticSupplier",projectId:"roads"
  });
  const options={world,projects:[],finance,treasury:world.nationalTreasury,host:owner,round:2,fromDate:start,toDate:last,auditPayments:true};
  const paid=tickProjects(options);
  assert.equal(paid.finance.ledger.receipts.filter(r=>r.type==="service").reduce((sum,r)=>sum+Number(r.principalMinor),0),100);
  assert.throws(()=>tickProjects({...options,exceptionalTransactions:[row("-1",last)]}),/insufficient cash/);
  const funded=tickProjects({...options,exceptionalTransactions:[row("1",last),row("-1",last,"other-order","other-event")]});
  assert.equal(funded.finance.ledger.receipts.filter(r=>r.type==="service").reduce((sum,r)=>sum+Number(r.principalMinor),0),100);
});

test("event-only exceptional receipts keep real source identity and coexist with legacy Action receipts",()=>{
 const world=base(),event={owner,date:first,sourceKind:"event",sourceEventId:"actual-collection",deltaMinor:"40"};
 const treasury=settle(world.nationalTreasury,[row("10"),event]);
 const rows=treasury.settlement.receipts[0].exceptionalTransactions;
 assert.equal(balance(treasury),148);
 assert.equal(rows.find(r=>r.sourceEventId==="actual-collection").actionId,undefined);
 assert.equal(rows.find(r=>r.sourceEventId==="actual-collection").sourceKind,"event");
 assert.deepEqual(normalizeNationalTreasury(treasury),treasury);
 assert.throws(()=>settle(world.nationalTreasury,[{...event,actionId:"invented"}]),/Treasury:/);
 assert.throws(()=>settle(world.nationalTreasury,[event,{...event,date:last}]),/duplicate exceptional/);
});
