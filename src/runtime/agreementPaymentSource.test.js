/*! Open Historia - replayable Agreement payment quotes and exact clause carry. */
import test from "node:test";
import assert from "node:assert/strict";
import {addGameDays} from "./gameDates.js";
import {agreementPaymentQuote,agreementPaymentOccurrence,normalizeAgreementPaymentOccurrence,
  accrueAgreementPaymentOccurrence} from "./agreementPaymentSource.js";

const start="1912-01-01";
const pact={id:"agreement-"+"x".repeat(260),startedDate:start,createdRound:1};
const occurrence=(month,{phase="perYear",amount=1,payerGdp=1000000,receiverGdp=1000000,effectIndex=0,
  agreement=pact,payer="France",receiver="Germany",breaker="France"}={})=>{
  const date=addGameDays(start,month*30);
  const scale=phase==="perYear"?"month":"once";
  const quote=agreementPaymentQuote({amount:amount/(scale==="month"?12:1),payerGdp,receiverGdp,scale});
  return agreementPaymentOccurrence({agreement,phase,effectIndex,contractAmount:amount,payer,receiver,
    dueDate:date,appliedDate:date,quote,breaker});
};
test("twelve monthly installments of one dollar accrue exactly one hundred cents without rounding loss",()=>{
  let prior=null,paid=0n;
  const ids=new Set();
  for(let month=1;month<=12;month++){
    const row=occurrence(month);
    const result=accrueAgreementPaymentOccurrence(JSON.parse(JSON.stringify(row)),prior);
    ids.add(result.source.id);paid+=BigInt(result.dueMinor);
    if(prior)assert.equal(result.series.id,prior.id);
    prior=JSON.parse(JSON.stringify(result.series));
  }
  assert.equal(ids.size,12);assert.equal(paid,100n);assert.equal(prior.carry,0);
});
test("GDP cap rebasing preserves exact fractional carry and immutable clause identity",()=>{
  const a=accrueAgreementPaymentOccurrence(occurrence(1,{amount:1000,payerGdp:1.01}));
  const b=accrueAgreementPaymentOccurrence(occurrence(2,{amount:1000,payerGdp:3.02}),a.series);
  assert.equal(a.dueMinor,"0");
  assert.equal(b.dueMinor,"2");
  assert.equal(b.series.carry,1800);
  assert.equal(a.series.id,b.series.id);
  assert.equal(a.series.contractAmountMinor,"100000");
});
test("native replay rejects tampered quotes, malformed identity and noncanonical source fields",()=>{
  const row=occurrence(1,{amount:100000,payerGdp:10000});
  assert.deepEqual(normalizeAgreementPaymentOccurrence(Object.fromEntries(Object.entries(row).reverse())),row);
  for(const patch of [
    {id:"forged"},{dueNumeratorMinor:"1"},{capGdpMinor:"1000001"},{capBasis:"invented"},
    {denominator:12000},{contractAmountMinor:"10000001"},{createdRound:2},{effectIndex:8},
    {dueDate:start},{appliedDate:start},{payer:"Germany"},{capGdpMinor:"001"},
    {agreementId:pact.id+"-other"},{extra:true},
  ])assert.throws(()=>normalizeAgreementPaymentOccurrence({...row,...patch}),/Agreement payment:/);
  const missing={...row};delete missing.capBasis;
  assert.throws(()=>normalizeAgreementPaymentOccurrence(missing),/Agreement payment:/);
});
test("a one-off has no future carry; source cannot accrue twice or pass carry to a different clause",()=>{
  const sign=occurrence(0,{phase:"onSign",amount:1000,payerGdp:1.01});
  const a=accrueAgreementPaymentOccurrence(sign);
  assert.equal(a.dueMinor,"5");
  assert.equal(a.series.carry,0);
  assert.equal(a.discardedFractionNumerator,6000);
  assert.throws(()=>accrueAgreementPaymentOccurrence(sign,a.series),/duplicate or premature/);
  const monthly=accrueAgreementPaymentOccurrence(occurrence(1));
  assert.throws(()=>accrueAgreementPaymentOccurrence(occurrence(1),monthly.series),/duplicate or premature/);
  assert.throws(()=>accrueAgreementPaymentOccurrence(occurrence(2,{amount:2}),monthly.series),/carried clause progress/);
  assert.throws(()=>accrueAgreementPaymentOccurrence(occurrence(2,{effectIndex:1}),monthly.series),/carried clause progress/);
  assert.throws(()=>accrueAgreementPaymentOccurrence(occurrence(2),{...monthly.series,carry:120000}),/carried clause progress/);
});
test("monthly carry remains tied to the source slot across legal name changes; account binding belongs to the caller",()=>{
  const a=accrueAgreementPaymentOccurrence(occurrence(1));
  const b=accrueAgreementPaymentOccurrence(occurrence(2,{payer:"French Republic"}),a.series);
  assert.equal(a.series.id,b.series.id);
  assert.equal(b.source.payer,"French Republic");
  const c=accrueAgreementPaymentOccurrence(occurrence(2,{effectIndex:1}));
  assert.notEqual(c.series.id,b.series.id);
  const first=accrueAgreementPaymentOccurrence(occurrence(1,{phase:"onBreak",breaker:"France"}));
  const second=accrueAgreementPaymentOccurrence(occurrence(1,{phase:"onBreak",breaker:"Italy"}));
  assert.notEqual(first.series.id,second.series.id);
});
test("bounded absolute fallback and receiver GDP fallback replay the same exact legacy quote",()=>{
  const a=accrueAgreementPaymentOccurrence(occurrence(0,{phase:"onSign",amount:100000,payerGdp:0,receiverGdp:10000}));
  const b=accrueAgreementPaymentOccurrence(occurrence(0,{phase:"onSign",amount:100000,payerGdp:0,receiverGdp:0}));
  assert.equal(a.source.capBasis,"receiverGDP");assert.equal(a.dueMinor,"50000");
  assert.equal(b.source.capBasis,"absoluteLimit");assert.equal(b.dueMinor,"10000000");
});
