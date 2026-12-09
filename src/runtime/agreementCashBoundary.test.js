/*! Open Historia - fixed Agreement cash boundary regressions. */
import test from "node:test";
import assert from "node:assert/strict";
import { addGameDays } from "./gameDates.js";
import { agreementPaymentOccurrence,agreementPaymentQuote } from "./agreementPaymentSource.js";
import { settleAgreementCashBoundary } from "./agreementCashBoundary.js";
import { openBilateralCashPhase,MAX_BILATERAL_CASH_MINOR } from "./bilateralCashPhase.js";

const start="1912-01-01",first="1912-01-31",next="1912-02-01";
const cash=(a=0n,b=0n,c=0n)=>new Map([["A",a],["B",b],["C",c]]);
const occurrence=(id,payer,receiver,{phase="onSign",amount=1,dueDate=start,appliedDate=dueDate,effectIndex=0}={})=>{
  const scale=phase==="perYear"?"month":"once";
  const source=agreementPaymentOccurrence({agreement:{id,startedDate:start,createdRound:1},phase,effectIndex,
    contractAmount:amount,payer,receiver,appliedDate,dueDate,
    quote:agreementPaymentQuote({amount:amount/(phase==="perYear"?12:1),payerGdp:1000000,receiverGdp:1000000,scale})});
  return {source,payer,receiver};
};
const settle=(date,occurrences,cashByOwner,extra={})=>settleAgreementCashBoundary({date,occurrences,cashByOwner,...extra});
const total=book=>[...book.values()].reduce((a,b)=>a+b,0n);

test("an accepted fixed obligation debits only available cash, retains arrears, and can clear later",()=>{
  const input=cash(50n,0n,0n),terms=[occurrence("aid","A","B")],copy=structuredClone(terms);
  const a=settle(start,terms,input);
  assert.deepEqual(a.cashByOwner,cash(0n,50n,0n));
  assert.equal(a.rows[0].dueMinor,"100");assert.equal(a.rows[0].paidMinor,"50");
  assert.equal(a.rows[0].closingArrearsMinor,"50");assert.equal(a.outstanding.size,1);
  assert.deepEqual(input,cash(50n,0n,0n));assert.deepEqual(terms,copy);
  const b=settle(next,[],cash(80n,50n,0n),{seriesHistory:a.seriesHistory,outstanding:a.outstanding});
  assert.deepEqual(b.cashByOwner,cash(30n,100n,0n));
  assert.equal(b.rows[0].dueMinor,"0");assert.equal(b.rows[0].paidMinor,"50");
  assert.equal(b.outstanding.size,0);
  assert.deepEqual(settle(addGameDays(next,1),[],b.cashByOwner,{seriesHistory:b.seriesHistory,outstanding:b.outstanding}).rows,[]);
  assert.throws(()=>settle(start,terms,a.cashByOwner,{seriesHistory:a.seriesHistory,outstanding:a.outstanding}),/duplicate occurrence/);
});
test("same-day received funds stay reserved across multiple separately accepted boundary batches",()=>{
  const a=settle(start,[occurrence("a","A","B")],cash(100n,0n,0n));
  const b=settle(start,[occurrence("b","B","C")],a.cashByOwner,{seriesHistory:a.seriesHistory,
    outstanding:a.outstanding,reservedIncomeByOwner:a.reservedIncomeByOwner});
  assert.deepEqual(b.cashByOwner,cash(0n,100n,0n));assert.equal(b.rows[0].paidMinor,"0");
  const c=settle(next,[],b.cashByOwner,{seriesHistory:b.seriesHistory,outstanding:b.outstanding});
  assert.deepEqual(c.cashByOwner,cash(0n,0n,100n));assert.equal(c.outstanding.size,0);
  assert.equal(total(c.cashByOwner),100n);
});
test("old arrears precede newer payments and input order cannot change within-boundary allocations",()=>{
  const a=settle(start,[occurrence("old","A","B")],cash());
  const term=[occurrence("new","A","C",{dueDate:next})];
  const b=settle(next,term,cash(150n),{seriesHistory:a.seriesHistory,outstanding:a.outstanding});
  assert.deepEqual(b.rows.map(r=>[r.id,r.paidMinor]),[[a.rows[0].id,"100"],[term[0].source.id,"50"]]);
  const terms=[occurrence("x","A","B"),occurrence("y","A","C")];
  assert.deepEqual(settle(start,terms,cash(150n)),settle(start,[...terms].reverse(),cash(150n)));
});
test("monthly fixed installments share exact carry across accepted boundaries and do not recur implicitly",()=>{
  let book=cash(100n),seriesHistory=new Map(),outstanding=new Map(),paid=0n;
  for(let i=1;i<=12;i++){
    const date=addGameDays(start,i*30);
    const result=settle(date,[occurrence("monthly","A","B",{phase:"perYear",dueDate:date})],book,{seriesHistory,outstanding});
    paid+=BigInt(result.rows[0].paidMinor);book=result.cashByOwner;seriesHistory=result.seriesHistory;outstanding=result.outstanding;
  }
  assert.equal(paid,100n);assert.deepEqual(book,cash(0n,100n,0n));assert.equal(outstanding.size,0);
  assert.equal([...seriesHistory.values()][0].carry,0);
});
test("boundary source and endpoints must be exact; invalid or overflowing transfers leave caller input untouched",()=>{
  const book=cash(100n,MAX_BILATERAL_CASH_MINOR,0n),terms=[occurrence("a","A","B")];
  assert.throws(()=>settle(start,terms,book),/outside exact cash bounds/);
  assert.deepEqual(book,cash(100n,MAX_BILATERAL_CASH_MINOR,0n));
  assert.throws(()=>settle(first,terms,cash(100n)),/accepted boundary date/);
  assert.throws(()=>settle(start,[{...terms[0],receiver:"missing"}],cash(100n)),/two sourced/);
  const a=settle(first,[occurrence("a","A","B",{phase:"perYear",dueDate:first})],cash(100n));
  const later=addGameDays(first,30);
  const changed=occurrence("a","A","B",{phase:"perYear",dueDate:later});
  assert.throws(()=>settle(later,[{...changed,receiver:"C"}],a.cashByOwner,{seriesHistory:a.seriesHistory}),/endpoints changed/);
});
test("shared cash phase reserves prior receipts, shares modeled debt headroom and never creates an external cash stock",()=>{
  const opening=cash(100n,40n,0n),funding=new Map([["external",{gdp:100n,debt:950n}]]);
  const phase=openBilateralCashPhase({cashByOwner:opening,externalDebtByPayer:funding,reservedIncomeByOwner:new Map([["B",40n]])});
  assert.equal(phase.pay({payer:"A",receiver:"B",obligationMinor:80n}),80n);
  assert.equal(phase.pay({payer:"B",receiver:"C",obligationMinor:100n}),0n);
  assert.equal(phase.pay({payer:"external",receiver:"B",obligationMinor:40n}),40n);
  assert.equal(phase.pay({payer:"external",receiver:"C",obligationMinor:40n}),10n);
  assert.equal(phase.pay({payer:"A",receiver:"sink",obligationMinor:40n,externalRecipient:true}),20n);
  const out=phase.finish();
  assert.deepEqual(out.cashByOwner,cash(0n,160n,10n));
  assert.deepEqual(out.reservedIncomeByOwner,new Map([["B",160n],["C",10n]]));
  assert.equal(out.externalDebtByPayer.get("external").debt,1000n);
  assert.equal(out.cashByOwner.has("external"),false);assert.equal(out.cashByOwner.has("sink"),false);
  assert.equal(funding.get("external").debt,950n);assert.deepEqual(opening,cash(100n,40n,0n));
  assert.throws(()=>phase.finish(),/already closed/);
});
