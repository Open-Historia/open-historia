/*! Open Historia - accepted Agreement boundary journal integration regressions. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeNationalTreasury } from "./nationalTreasury.js";
import { appendNationalTreasuryAgreementBoundary,appendNationalTreasuryRateAmendment,
  fiscalCashBalances,openTreasuryPaymentClock,settleNationalTreasuryPeriod } from "./nationalTreasurySettlement.js";
import { agreementPaymentOccurrence,agreementPaymentQuote } from "./agreementPaymentSource.js";
import { treasuryReparationAccountId } from "./treasuryReparationPeriod.js";
import { nationalTreasuryView } from "./nationalTreasuryView.js";
import { assertFreshScenarioTreasurySeed } from "../../server/scenarioTreasurySeed.js";

const start="1912-01-01",first="1912-01-02",last="1912-01-03";
const account=(owner,cash,rates={revenueMinor:0,ordinaryExpenditureMinor:0})=>({owner,cashAsOfDate:start,
  liquidCashMinor:cash,source:{kind:"scenario",id:"fixture-"+owner},monthlyCashFlows:rates});
const treasury=(accounts=[account("France",150),account("Germany",0),account("Italy",0)])=>normalizeNationalTreasury({
  version:1,accountingUnit:"USD_2026_CENTS",accounts,settlement:{version:1,receipts:[]}});
const occurrence=(id,payer="France",receiver="Germany",date=start,amount=1)=>agreementPaymentOccurrence({
  agreement:{id,startedDate:start,createdRound:1},phase:"onSign",effectIndex:0,contractAmount:amount,payer,receiver,
  appliedDate:date,dueDate:date,quote:agreementPaymentQuote({amount,payerGdp:1000000,receiverGdp:1000000,scale:"once"})});
const append=(t,occurrences,date=start,authorize=()=>true)=>appendNationalTreasuryAgreementBoundary(t,occurrences,{gameDate:date,authorize});
const advance=(t,fromDate=start,toDate=first,reparationClaims=[])=>settleNationalTreasuryPeriod(t,{fromDate,toDate,reparationClaims,
  dailyPayments:[],projectSpending:{fromDate,toDate,accountingUnit:t.accountingUnit,projectCosts:[],debtService:[]}});
const balances=t=>Object.fromEntries(fiscalCashBalances(t).map(a=>[a.owner,a.liquidCashMinor]));

test("opening-date Agreement boundary changes cash without time advance, ordinary flows or rewriting a receipt",()=>{
  const t=treasury(),before=structuredClone(t);
  let authorized;
  const a=append(t,[occurrence("aid")],start,entry=>{authorized=entry;return true;});
  assert.deepEqual(t,before);assert.deepEqual(a.settlement.receipts,[]);
  assert.equal(a.settlement.version,1);
  assert.deepEqual(balances(a),{France:50,Germany:100,Italy:0});
  assert.equal(a.settlement.agreementBoundaries[0].afterReceiptCount,0);
  assert.deepEqual(a.settlement.agreementBoundaries[0],authorized);
  assert.deepEqual(normalizeNationalTreasury(JSON.parse(JSON.stringify(a))),a);
  assert.equal(nationalTreasuryView({nationalTreasury:a},{country:"France",gameDate:start}).liquidCashMinor,50);
  assert.equal(nationalTreasuryView({nationalTreasury:a},{country:"France",gameDate:start},{target:"Germany"}).status,"unavailable");
});
test("boundary batches chain at a date, reserve incoming funds and interleave with existing fiscal receipts",()=>{
  const t=treasury(),a=append(t,[occurrence("aid")]);
  const b=append(a,[occurrence("second","Germany","Italy")]);
  const [one,two]=b.settlement.agreementBoundaries;
  assert.equal(two.previousBoundaryId,one.id);assert.equal(two.rows[0].paidMinor,"0");
  assert.deepEqual(balances(b),{France:50,Germany:100,Italy:0});
  const c=advance(b),history=structuredClone(c.settlement.receipts);
  assert.deepEqual(balances(c),{France:50,Germany:0,Italy:100});
  assert.equal(c.settlement.agreementPeriods[0].rows[0].paidMinor,"100");
  const d=append(c,[occurrence("new","France","Italy",first)],first);
  assert.deepEqual(d.settlement.receipts,history);
  assert.equal(d.settlement.agreementBoundaries[2].afterReceiptCount,3);
  assert.equal(d.settlement.agreementBoundaries[2].afterReceiptId,history.at(-1).id);
  assert.deepEqual(balances(d),{France:0,Germany:0,Italy:150});
  assert.equal(d.settlement.agreementBoundaries[2].rows[0].dueMinor,"100");
  assert.deepEqual(normalizeNationalTreasury(JSON.parse(JSON.stringify(d))),d);
  const e=advance(d,first,last);
  assert.deepEqual(balances(e),balances(d));
  assert.equal(e.settlement.agreementPeriods.at(-1).rows[0].closingArrearsMinor,"50");
  assert.deepEqual(e.settlement.receipts.slice(0,3),history);
});
test("same-day reparation receipts cannot fund a subsequent Agreement boundary",()=>{
  const t=treasury(),claim={id:"peace",payer:treasuryReparationAccountId(t.accounts[0]),receiver:treasuryReparationAccountId(t.accounts[1]),
    since:start,days:1,elapsedDays:0,shareBps:100,gdpMinor:"3650000",arrearsMinor:"0",carry:0};
  const a=advance(t,start,first,[claim]);
  const b=append(a,[occurrence("aid","Germany","Italy",first)],first);
  assert.deepEqual(balances(b),{France:50,Germany:100,Italy:0});
  assert.equal(b.settlement.agreementBoundaries[0].rows[0].paidMinor,"0");
  assert.deepEqual(normalizeNationalTreasury(JSON.parse(JSON.stringify(b))),b);
});
test("writer rejects unapproved, duplicate, unsourced or wrong-date occurrences atomically",()=>{
  const t=treasury(),before=structuredClone(t),source=occurrence("aid");
  assert.throws(()=>appendNationalTreasuryAgreementBoundary(t,[source],{gameDate:start}),/no authorized/);
  assert.throws(()=>append(t,[source],start,()=>false),/mandate refused/);
  assert.throws(()=>append(t,[occurrence("x","France","Unknown")]),/two sourced/);
  assert.throws(()=>append(t,[source],first),/clock mismatch/);
  assert.throws(()=>append(t,[source,source]),/duplicate occurrence/);
  assert.deepEqual(t,before);
  const a=append(t,[source]);
  assert.throws(()=>append(a,[source]),/duplicate or premature/);
});
test("boundary replay rejects changed source, row, chain, anchor and omission from an already accepted fiscal period",()=>{
  const a=append(treasury(),[occurrence("aid")]),b=advance(a);
  for(const mutate of [
    t=>t.settlement.agreementBoundaries[0].rows[0].paidMinor="99",
    t=>t.settlement.agreementBoundaries[0].occurrences[0].source.dueNumeratorMinor="1",
    t=>t.settlement.agreementBoundaries[0].previousBoundaryId="forged",
    t=>t.settlement.agreementBoundaries[0].afterReceiptCount=1,
    t=>t.settlement.agreementBoundaries[0].afterReceiptId="forged",
    t=>delete t.settlement.agreementBoundaries,
  ]){const copy=structuredClone(b);mutate(copy);assert.throws(()=>normalizeNationalTreasury(copy),/Treasury:|Agreement payment:/);}
  for(const value of [[],null,{}])assert.throws(()=>normalizeNationalTreasury({...a,settlement:{...a.settlement,agreementBoundaries:value}}),/Treasury:/);
});
test("boundary settlement coexists with rate amendments and immutable account identities after rename",()=>{
  const t=treasury([account("France",150),account("Germany",0)]);
  const a=append(t,[occurrence("aid")]);
  const amended=appendNationalTreasuryRateAmendment(a,{owner:"France",effectiveDate:first,sourceEventId:"policy",
    monthlyCashFlows:{revenueMinor:300,ordinaryExpenditureMinor:0}},{gameDate:start,authorize:()=>true});
  const b=advance(amended);
  assert.deepEqual(balances(b),{France:60,Germany:100});
  const renamed=normalizeNationalTreasury(b,{resolveOwner:owner=>owner==="France"?"French Republic":owner});
  assert.deepEqual(balances(renamed),{"French Republic":60,Germany:100});
  assert.deepEqual(renamed.settlement.agreementBoundaries,a.settlement.agreementBoundaries);
  const clock=openTreasuryPaymentClock(renamed,{fromDate:first,toDate:last});
  clock.advanceDay(last);assert.equal(clock.available("French Republic"),70n);clock.finish();
});
test("fresh scenario cannot seed runtime Agreement boundary history",()=>{
  const t=treasury();
  for(const agreementBoundaries of [[],null,[{}]])assert.throws(()=>assertFreshScenarioTreasurySeed({
    nationalTreasury:{...t,settlement:{...t.settlement,agreementBoundaries}}},start),/Agreement payment history/);
});

test("daily Agreement arrears precede Projects, ordinary obligations precede arrears, and incoming is reserved",()=>{
  const t=treasury([account("France",0,{revenueMinor:3000,ordinaryExpenditureMinor:1500}),account("Germany",0),account("Italy",0)]);
  const a=append(t,[occurrence("aid"),occurrence("chain","Germany","Italy")]);
  const clock=openTreasuryPaymentClock(a,{fromDate:start,toDate:last});
  clock.advanceDay(first);assert.throws(()=>clock.spend("France",1),/precedes reparation/);
  clock.settleReparations();assert.equal(clock.available("France"),0n);assert.equal(clock.available("Germany"),0n);
  clock.advanceDay(last);clock.settleReparations();clock.finish();
  const b=advance(a,start,last);
  assert.deepEqual(balances(b),{France:0,Germany:50,Italy:50});
  assert.deepEqual(b.settlement.agreementPeriods[0].rows,clock.agreementResult().rows);
  assert.equal(b.settlement.receipts[0].agreementExpenditureMinor,100);
  assert.equal(b.settlement.receipts[1].agreementIncomeMinor,100);
  assert.equal(b.settlement.receipts[1].agreementExpenditureMinor,50);
  const bad=structuredClone(b);delete bad.settlement.agreementPeriods;
  assert.throws(()=>normalizeNationalTreasury(bad),/Agreement daily settlement/);
  const tamper=structuredClone(b);tamper.settlement.agreementPeriods[0].rows[0].paidMinor="1";
  assert.throws(()=>normalizeNationalTreasury(tamper),/Agreement daily rows/);
  assert.deepEqual(normalizeNationalTreasury(JSON.parse(JSON.stringify(b))),b);
});
