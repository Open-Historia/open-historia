/*! Open Historia - shared bilateral Treasury clock/replay regression. */
import test from "node:test";
import assert from "node:assert/strict";
import {normalizeNationalTreasury} from "./nationalTreasury.js";
import {openTreasuryPaymentClock,settleNationalTreasuryPeriod,fiscalCashBalances,fiscalReparationHistory} from "./nationalTreasurySettlement.js";
import {treasuryReparationAccountId} from "./treasuryReparationPeriod.js";
import {tickProjects} from "./projectEngine.js";
import {modeledFiscalResult} from "./nationalTreasuryFiscalView.js";
import {governmentFinanceHistory,governmentFinanceAdvisorContext} from "./governmentFinanceView.js";
import {normalizeWorldState} from "./gameState.js";
import {appendProjectFinanceCommand} from "./projectFinance.js";
const start="1912-01-01",first="1912-01-02",last="1912-01-03";
const account=(owner,cash,rates={revenueMinor:0,ordinaryExpenditureMinor:0})=>({owner,cashAsOfDate:start,liquidCashMinor:cash,source:{kind:"scenario",id:"fixture-"+owner},monthlyCashFlows:rates});
const treasury=(accounts=[account("France",150),account("Germany",0)])=>normalizeNationalTreasury({version:1,accountingUnit:"USD_2026_CENTS",accounts,settlement:{version:1,receipts:[]}});
const claim=(t,patch={})=>({id:"peace-1",payer:treasuryReparationAccountId(t.accounts[0]),receiver:treasuryReparationAccountId(t.accounts[1]),
  since:start,days:365,elapsedDays:0,shareBps:100,gdpMinor:"3650000",arrearsMinor:"0",carry:0,...patch});
const balances=t=>Object.fromEntries(fiscalCashBalances(t).map(a=>[a.owner,a.liquidCashMinor]));
const settle=(t,claims=[],fromDate=start,toDate=last,more={})=>settleNationalTreasuryPeriod(t,{
  fromDate,toDate,reparationClaims:claims,dailyPayments:[],projectSpending:{fromDate,toDate,accountingUnit:t.accountingUnit,projectCosts:[],debtService:[]},...more});
const clock=(t,claims,fromDate=start,toDate=last,more={})=>openTreasuryPaymentClock(t,{fromDate,toDate,reparationClaims:claims,...more});
const openingWorld=t=>({countryStats:Object.fromEntries(t.accounts.map(a=>[a.owner,{economy:{gdp:12000000,budgetBalance:0,publicDebt:0}}]))});
const project=(owner,id="roads",cost=3)=>({id,name:id,ownerCode:owner,status:"active",funding:"normal",spent:0,progress:0,
  plan:{durationDays:365,monthlyCost:cost,milestones:[],effects:[]}});
const projectOptions=(t,claims,projects=[],more={})=>({projects,world:openingWorld(t),treasury:t,host:"France",round:2,
  fromDate:start,toDate:last,auditPayments:true,reparationClaims:claims,...more});
const settleTick=(t,claims,tick,fromDate=start,toDate=last,more={})=>{
  const costs=new Map();
  for(const p of tick.payments){
    const key=p.owner+"/"+p.projectId,sum=costs.get(key)??{owner:p.owner,projectId:p.projectId,paidMinor:0,loanFundedMinor:0,ordinaryMinor:0};
    sum.paidMinor+=p.paidMinor;sum.loanFundedMinor+=p.loanFundedMinor;sum.ordinaryMinor+=p.paidMinor-p.loanFundedMinor;costs.set(key,sum);
  }
  return settle(t,claims,fromDate,toDate,{dailyPayments:tick.payments,projectSpending:{fromDate,toDate,accountingUnit:t.accountingUnit,
    projectCosts:[...costs.values()],debtService:[]},...more});
};
test("shared clock and independent writer conserve bilateral cash; summary reconciles both sides",()=>{
  const t=treasury(),before=structuredClone(t),claims=[claim(t)],c=clock(t,claims);
  c.advanceDay(first);c.settleReparations();assert.equal(c.available("France"),50n);assert.equal(c.available("Germany"),0n);
  c.advanceDay(last);c.settleReparations();c.finish();
  const settled=settle(t,claims),period=settled.settlement.reparationPeriods[0],rows=period.rows;
  assert.deepEqual(rows,c.reparationResult().rows);
  assert.deepEqual(balances(settled),{France:0,Germany:150});
  assert.equal(rows[1].closingArrearsMinor,"50");
  assert.equal(modeledFiscalResult(settled.settlement.receipts[0]).cashDeltaMinor,"-150");
  assert.equal(modeledFiscalResult(settled.settlement.receipts[1]).cashDeltaMinor,"150");
  assert.deepEqual(normalizeNationalTreasury(JSON.parse(JSON.stringify(settled))),settled);
  assert.deepEqual(t,before);
});
test("clock cannot spend Projects before reparations, service afterwards, or skip/repeat a phase",()=>{
  const t=treasury(),c=clock(t,[claim(t)]);
  c.advanceDay(first);
  assert.throws(()=>c.spend("France",1),/precedes reparation/);
  assert.throws(()=>c.advanceDay(last),/phase was skipped/);
  c.spendService("France",40);c.settleReparations();
  assert.equal(c.available("France"),10n);
  assert.throws(()=>c.spendService("France",1),/follows reparation/);
  assert.throws(()=>c.settleReparations(),/invalid daily/);
  c.spend("France",10);c.advanceDay(last);
  assert.throws(()=>c.finish(),/phase was skipped/);
  c.settleReparations();c.finish();
});
test("ordinary obligations precede transfers; incoming payment does not fund same-day outgoing claims",()=>{
  const t=treasury([account("France",100,{revenueMinor:0,ordinaryExpenditureMinor:1500}),account("Germany",0),account("Italy",0)]);
  const a=claim(t),b=claim(t,{id:"peace-2",payer:a.receiver,receiver:treasuryReparationAccountId(t.accounts[2])});
  const done=settle(t,[b,a],start,first);
  assert.deepEqual(balances(done),{France:0,Germany:50,Italy:0});
  assert.deepEqual(done.settlement.reparationPeriods[0].rows.map(r=>r.paidMinor),["50","0"]);
  assert.equal(done.settlement.receipts[0].ordinaryExpenditureMinor,50);
});
test("native Project tick sees prior-day transferred cash, not same-day reserved income, and matches writer",()=>{
  const t=treasury([account("France",110),account("Germany",0)]),claims=[claim(t)];
  const tick=tickProjects(projectOptions(t,claims,[project("France"),project("Germany","factory")]));
  assert.equal(tick.payments.find(p=>p.owner==="France").paidMinor,10);
  assert.equal(tick.payments.find(p=>p.owner==="Germany").paidMinor,10);
  assert.equal(tick.payments.find(p=>p.owner==="France").date,first);
  assert.equal(tick.payments.find(p=>p.owner==="Germany").date,last);
  const next=settleTick(t,claims,tick);
  assert.deepEqual(balances(next),{France:0,Germany:90});
  assert.deepEqual(next.settlement.reparationPeriods[0].rows,tick.reparationResult.rows);
});
test("Project receipt cannot overdraw cash even when it would have fit before reparations",()=>{
  const t=treasury(),claims=[claim(t)];
  const payment={owner:"France",projectId:"roads",date:first,paidMinor:60,loanFundedMinor:0};
  assert.throws(()=>settle(t,claims,start,first,{dailyPayments:[payment],projectSpending:{fromDate:start,toDate:first,
    accountingUnit:t.accountingUnit,projectCosts:[{owner:"France",projectId:"roads",paidMinor:60,loanFundedMinor:0,ordinaryMinor:60}],debtService:[]}}),/after reparations/);
});
test("split periods preserve arrears and carry; omission and resurrection fail closed",()=>{
  const t=treasury(),claims=[claim(t,{days:1})],c=clock(t,claims,start,first);
  c.advanceDay(first);c.settleReparations();c.finish();
  const a=settle(t,claims,start,first);
  const nextClaims=c.reparationResult().claims;
  assert.throws(()=>settle(a,claims,first,last),/source or carried progress changed|completed/);
  assert.throws(()=>settle(a,nextClaims,first,last),/source or carried progress changed/);
  const b=settle(a,[],first,last);
  assert.deepEqual(balances(b),{France:50,Germany:100});
  const low=treasury([account("France",20),account("Germany",0)]),owed=[claim(low,{days:1})];
  const lowClock=clock(low,owed,start,first);lowClock.advanceDay(first);lowClock.settleReparations();lowClock.finish();
  const lowA=settle(low,owed,start,first),remaining=lowClock.reparationResult().claims;
  assert.throws(()=>settle(lowA,[],first,last),/outstanding reparation claim omitted/);
  const lowB=settle(lowA,remaining,first,last,{exceptionalTransactions:[{owner:"France",date:last,actionId:"a",sourceEventId:"e",deltaMinor:"80"}]});
  assert.deepEqual(balances(lowB),{France:0,Germany:100});
  assert.equal(lowB.settlement.reparationPeriods[1].rows[0].closingArrearsMinor,"0");
});
test("split exact fractional carry equals a single accepted period with unchanged GDP",()=>{
  const t=treasury(),claims=[claim(t,{gdpMinor:"18250"})];
  const c=clock(t,claims,start,first);c.advanceDay(first);c.settleReparations();c.finish();
  const a=settle(t,claims,start,first),b=settle(a,c.reparationResult().claims,first,last),whole=settle(t,claims);
  assert.deepEqual(balances(b),balances(whole));
  assert.deepEqual(b.settlement.reparationPeriods.flatMap(p=>p.rows),whole.settlement.reparationPeriods[0].rows);
});
test("receipt replay rejects tampered evidence, unmatched period, missing totals and altered carried claims",()=>{
  const t=treasury(),done=settle(t,[claim(t)]);
  for(const alter of [
    s=>s.reparationPeriods[0].rows[0].paidMinor="99",
    s=>s.reparationPeriods[0].openingClaims[0].arrearsMinor="1",
    s=>s.reparationPeriods[0].toDate="1912-01-04",
    s=>delete s.receipts[0].reparationIncomeMinor,
    s=>s.receipts[1].reparationIncomeMinor=149,
    s=>delete s.reparationPeriods,
    s=>s.reparationPeriods=null,
  ]){
    const bad=structuredClone(done);alter(bad.settlement);
    assert.throws(()=>normalizeNationalTreasury(bad),/Treasury:|Reparation cash:/);
  }
});
test("immutable account identities survive legal owner rename; no transfer fields on old intervals",()=>{
  const t=treasury(),old=settle(t,[],start,first);
  const claims=[claim(old,{since:start,elapsedDays:1})],done=settle(old,claims,first,last);
  assert.deepEqual(done.settlement.receipts.slice(0,2),old.settlement.receipts);
  const renamed=normalizeNationalTreasury(done,{resolveOwner:o=>o==="France"?"French Republic":o});
  assert.deepEqual(renamed.settlement.reparationPeriods,done.settlement.reparationPeriods);
  assert.deepEqual(balances(renamed),{"French Republic":50,Germany:100});
});
test("actual N010 service precedes reparation; writer independently reconciles service ledger",()=>{
  const t=treasury([account("France",150),account("Germany",0)]),claims=[claim(t)];
  const add=(ledger,row)=>appendProjectFinanceCommand(ledger,row,{authorize:()=>true});
  const signed=add(undefined,{id:"signed",type:"authorize",facilityId:"facility",date:start,mandateId:"signed",sourceEventId:"signed",
    borrower:"France",lenderKind:"polity",lenderId:"Germany",currency:"Synthetic franc",minorDigits:2,originalLimitMinor:100,limitMinor:100,
    equivalenceBasis:"Synthetic",annualRateBps:0,maturity:first,repaymentSource:"projectAllowance",projectIds:["roads"]});
  const finance=add(signed,{id:"draw",type:"draw",facilityId:"facility",date:start,mandateId:"draw",sourceEventId:"draw",
    originalMinor:100,amountMinor:100,eligibleFrom:first,supplierId:"SyntheticSupplier",projectId:"roads"});
  const tick=tickProjects(projectOptions(t,claims,[],{finance,toDate:first}));
  const service=tick.finance.ledger.receipts.find(r=>r.type==="service");
  assert.equal(service.principalMinor,100);
  const done=settle(t,claims,start,first,{financeBefore:finance,financeAfter:tick.finance.ledger,
    projectSpending:{fromDate:start,toDate:first,accountingUnit:t.accountingUnit,projectCosts:[],
      debtService:[{owner:"France",interestMinor:0,principalMinor:100}]}});
  assert.deepEqual(balances(done),{France:0,Germany:50});
  assert.equal(done.settlement.reparationPeriods[0].rows[0].closingArrearsMinor,"50");
  assert.deepEqual(normalizeNationalTreasury(done,{projectFinance:tick.finance.ledger}),done);
});


test("own-government history contains only actual paid dated transfers with counterparties and source IDs",()=>{
  const t=treasury([account("France",150),account("Germany",0),account("Italy",100)]);
  const claims=[claim(t),claim(t,{id:"foreign-only",payer:treasuryReparationAccountId(t.accounts[2]),receiver:treasuryReparationAccountId(t.accounts[1])})];
  const done=settle(t,claims);
  const world=normalizeWorldState({...openingWorld(t),nationalTreasury:done});
  const own={country:"France",gameDate:last},history=governmentFinanceHistory(world,own);
  const transfers=history.filter(row=>row.kind==="reparationExpenditure");
  assert.equal(transfers.length,2);
  assert.deepEqual(transfers.map(row=>[row.date,row.reparationId,row.counterparty,row.amountMinor]),
    [[last,"peace-1","Germany","-50"],[first,"peace-1","Germany","-100"]]);
  assert.equal(history.reduce((sum,row)=>sum+BigInt(row.cashDeltaMinor),150n),0n);
  assert.ok(!JSON.stringify(history).includes("foreign-only"));
  assert.deepEqual(governmentFinanceHistory(world,own,{shared:true}),[]);
  assert.deepEqual(governmentFinanceHistory(world,own,{target:"Germany"}),[]);
  const context=governmentFinanceAdvisorContext(world,own);
  assert.ok(context.includes('"reparationExpenditureMinor":"150"'));
  assert.ok(!context.includes("foreign-only"));
});
test("current native claim history includes retired source IDs and excludes unrelated cash state",()=>{
  const t=treasury(),done=settle(t,[claim(t,{days:1})],start,first);
  const history=fiscalReparationHistory(done);
  assert.equal(history.length,1);
  assert.equal(history[0].elapsedDays,1);
  assert.equal(history[0].arrearsMinor,"0");
  history[0].elapsedDays=0;
  assert.equal(fiscalReparationHistory(done)[0].elapsedDays,1);
  assert.deepEqual(fiscalReparationHistory(t),[]);
});
test("unknown account identity, future peace, fabricated arrears and excess claim count refuse before settlement",()=>{
  const t=treasury(),before=structuredClone(t);
  for(const rows of [[claim(t,{payer:"France"})],[claim(t,{since:first})],
    [claim(t,{arrearsMinor:"1"})],[claim(t,{carry:1})],[claim(t,{elapsedDays:1})],
    Array.from({length:25},(_,i)=>claim(t,{id:"r-"+i})),[claim(t),claim(t)]]){
    assert.throws(()=>clock(t,rows),/Treasury:|Reparation cash:/);
    assert.throws(()=>settle(t,rows),/Treasury:|Reparation cash:/);
  }
  assert.deepEqual(t,before);
});
test("V1 receipt history is retained byte-for-byte before prospective reparation activation",()=>{
  const t=treasury(),legacy=t.accounts.map(account=>({id:JSON.stringify(["national-cash-v1",account.source.kind,account.source.id,start,first]),
    owner:account.owner,fromDate:start,toDate:first,projectCharges:[],serviceCharges:[],revenueMinor:0,ordinaryExpenditureMinor:0,
    ordinaryProjectMinor:0,debtServiceMinor:0,closingCashMinor:account.liquidCashMinor,revenueCarry:0,expenditureCarry:0}));
  const old=normalizeNationalTreasury({...t,settlement:{version:1,receipts:legacy}});
  const done=settle(old,[claim(old,{elapsedDays:1})],first,last);
  assert.equal(done.settlement.ordinaryArrearsSince,first);
  assert.deepEqual(done.settlement.receipts.slice(0,2),legacy);
  assert.deepEqual(balances(done),{France:50,Germany:100});
  assert.deepEqual(normalizeNationalTreasury(done),done);
});
test("incoming reparations do not retroactively clear earlier ordinary arrears until the following day",()=>{
  const t=treasury([account("France",200),account("Germany",0,{revenueMinor:0,ordinaryExpenditureMinor:1500})]);
  const done=settle(t,[claim(t)]);
  assert.deepEqual(balances(done),{France:0,Germany:100});
  assert.equal(done.settlement.receipts[1].ordinaryExpenditureMinor,100);
  assert.equal(done.settlement.receipts[1].closingOrdinaryArrearsMinor,0);
  const c=clock(t,[claim(t)],start,first);c.advanceDay(first);c.settleReparations();c.finish();
  const a=settle(t,[claim(t)],start,first);
  assert.equal(a.settlement.receipts[1].closingOrdinaryArrearsMinor,50);
  assert.deepEqual(balances(settle(a,c.reparationResult().claims,first,last)),balances(done));
});

test("newly received treaty cash cannot fund Projects while earlier ordinary arrears remain unpaid",()=>{
  const t=treasury([account("France",100),account("Germany",0,{revenueMinor:0,ordinaryExpenditureMinor:1500})]),claims=[claim(t)];
  const tick=tickProjects(projectOptions(t,claims,[project("Germany","factory")],{toDate:first}));
  assert.deepEqual(tick.payments,[]);
  const a=settleTick(t,claims,tick,start,first),recipient=a.settlement.receipts[1];
  assert.equal(recipient.closingOrdinaryArrearsMinor,50);
  assert.equal(recipient.reparationIncomeMinor,100);
  assert.equal(recipient.closingCashMinor,100);
  const next=tickProjects(projectOptions(a,tick.reparationResult.claims,tick.projects,{fromDate:first,toDate:last}));
  assert.deepEqual(next.payments,[]);
  const b=settleTick(a,tick.reparationResult.claims,next,first,last);
  assert.equal(b.settlement.receipts[3].ordinaryExpenditureMinor,100);
  assert.equal(b.settlement.receipts[3].closingOrdinaryArrearsMinor,0);
  assert.equal(b.settlement.receipts[3].closingCashMinor,0);
  const forced={owner:"Germany",projectId:"factory",date:first,paidMinor:10,loanFundedMinor:0};
  assert.throws(()=>settle(t,claims,start,first,{dailyPayments:[forced],projectSpending:{fromDate:start,toDate:first,
    accountingUnit:t.accountingUnit,projectCosts:[{owner:"Germany",projectId:"factory",paidMinor:10,loanFundedMinor:0,ordinaryMinor:10}],debtService:[]}}),/after reparations/);
});
test("discretionary exceptional expense cannot spend same-day reparation receipts",()=>{
  const t=treasury([account("France",100),account("Germany",0)]),claims=[claim(t)];
  const exceptionalTransactions=[{owner:"Germany",date:first,actionId:"expense",sourceEventId:"event",deltaMinor:"-1"}];
  const c=clock(t,claims,start,first,{exceptionalTransactions});
  c.advanceDay(first);c.settleReparations();
  assert.equal(c.available("Germany"),0n);
  assert.throws(()=>c.spend("Germany",1),/exceeds available/);
  assert.throws(()=>c.finish(),/insufficient cash for accepted exceptional/);
  assert.throws(()=>settle(t,claims,start,first,{exceptionalTransactions}),/insufficient cash for accepted exceptional/);
  const a=settle(t,claims,start,first);
  assert.deepEqual(balances(a),{France:0,Germany:100});
  const nextClaims=fiscalReparationHistory(a);
  const b=settle(a,nextClaims,first,last,{exceptionalTransactions:[{...exceptionalTransactions[0],date:last}]});
  assert.deepEqual(balances(b),{France:0,Germany:99});
});

test("sourced payer can pay an explicitly external recipient without creating a foreign Treasury",async()=>{
  const {externalReparationReceiverId}=await import("./reparationCash.js");
  const t=treasury([account("France",150)]),before=structuredClone(t);
  const c={id:"external-peace",payer:treasuryReparationAccountId(t.accounts[0]),receiver:externalReparationReceiverId("external-peace"),
    externalReceiver:"Germany",since:start,days:365,elapsedDays:0,shareBps:100,gdpMinor:"3650000",arrearsMinor:"0",carry:0};
  const forecast=clock(t,[c]);
  forecast.advanceDay(first);forecast.settleReparations();assert.equal(forecast.available("France"),50n);
  forecast.advanceDay(last);forecast.settleReparations();forecast.finish();
  const done=settle(t,[c]);
  assert.deepEqual(balances(done),{France:0});
  assert.equal(done.accounts.length,1);
  assert.equal(done.settlement.receipts.length,1);
  assert.equal(done.settlement.receipts[0].reparationExpenditureMinor,150);
  assert.equal(done.settlement.receipts[0].reparationIncomeMinor,0);
  assert.deepEqual(done.settlement.reparationPeriods[0].rows,forecast.reparationResult().rows);
  assert.equal(fiscalReparationHistory(done)[0].arrearsMinor,"50");
  assert.deepEqual(normalizeNationalTreasury(JSON.parse(JSON.stringify(done))),done);
  const world=normalizeWorldState({...openingWorld(t),nationalTreasury:done});
  const history=governmentFinanceHistory(world,{country:"France",gameDate:last}).filter(r=>r.kind==="reparationExpenditure");
  assert.deepEqual(history.map(r=>[r.counterparty,r.externalRecipient,r.amountMinor]),[["Germany",true,"-50"],["Germany",true,"-100"]]);
  assert.deepEqual(t,before);
  const next=fiscalReparationHistory(done);
  for(const patch of [{externalReceiver:"Italy"},{receiver:externalReparationReceiverId("other")},{payer:externalReparationReceiverId("payer")}]){
    assert.throws(()=>settle(done,[{...next[0],...patch}],last,"1912-01-04"),/Treasury:|Reparation cash:/);
  }
});
test("unknown foreign payer cannot mint incoming cash and an ordinary missing account cannot masquerade as external",async()=>{
  const {externalReparationReceiverId}=await import("./reparationCash.js");
  const t=treasury(),c=claim(t),external=externalReparationReceiverId(c.id);
  for(const bad of [{...c,payer:external,externalReceiver:"Germany"},{...c,receiver:external},
    {...c,externalReceiver:"Germany"},{...c,receiver:external,externalReceiver:null}]){
    assert.throws(()=>settle(t,[bad]),/Treasury:|Reparation cash:/);
  }
});
