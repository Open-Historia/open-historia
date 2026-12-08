/*! Open Historia - native Agreement payment occurrence and exact quote. AGPL-3.0-or-later. */
// Pure source/evidence contract. The legacy engine still executes its existing
// monetary effect. Neither an occurrence nor its quote authorizes Treasury
// cash, borrowing, or a retroactive receipt.
import { sha256 } from "@noble/hashes/sha2.js";
import { compareGameDates, diffGameDays, gameDateDayNumber, isCanonicalGameDate } from "./gameDates.js";
import { EFFECT_CAPS, EFFECTS_MOST, MONTHS_A_YEAR, PAYMENT_MOST } from "./agreementEffectLimits.js";

const RATE_DENOMINATOR = 10000n;
const DENOMINATOR = BigInt(MONTHS_A_YEAR)*RATE_DENOMINATOR;
const phases = new Set(["onSign","perYear","onEnd","onBreak"]);
const exactDate = value=>typeof value==="string"&&value===value.trim()&&isCanonicalGameDate(value);
const digest = value=>Array.from(sha256(new TextEncoder().encode(JSON.stringify(value))),
  byte=>byte.toString(16).padStart(2,"0")).join("");
const min = (a,b)=>a<b?a:b;
const MAX_MINOR=10n**30n-1n;
const MAX_CONTRACT_MINOR=BigInt(PAYMENT_MOST)*100n;
const fail=message=>{throw new Error("Agreement payment: "+message);};
const exact=(row,keys)=>row&&typeof row==="object"&&!Array.isArray(row)
  &&Object.keys(row).length===keys.length&&keys.every(key=>Object.hasOwn(row,key));
const identity=value=>typeof value==="string"&&value.length>0&&value===value.trim()
  &&![...value].some(ch=>ch.charCodeAt(0)<32);
const fiscalDate=value=>exactDate(value)&&Number.isSafeInteger(gameDateDayNumber(value));
const minor=value=>{
  if(typeof value!=="string"||!/^(?:0|[1-9][0-9]{0,29})$/.test(value))fail("invalid exact monetary source");
  return BigInt(value);
};
const sourceKeys=["id","agreementId","signedDate","createdRound","phase","effectIndex","payer","receiver",
  "dueDate","appliedDate","contractAmountMinor","capBasis","capGdpMinor","dueNumeratorMinor","denominator"];
const identityParts=row=>[row.agreementId,row.signedDate,row.createdRound,row.phase,row.effectIndex];
const occurrenceId=row=>"agreement-payment-v1:"+digest(["agreement-payment-v1",...identityParts(row),
  row.phase==="perYear"?row.dueDate:null,...(row.phase==="onBreak"?[row.breaker]:[])]);
const seriesId=row=>"agreement-payment-series-v1:"+digest(["agreement-payment-series-v1",...identityParts(row),
  ...(row.phase==="onBreak"?[row.breaker]:[])]);
const dueNumerator=(requestedMinor,basisMinor,monthly)=>{
  const requested=requestedMinor*(monthly?RATE_DENOMINATOR:DENOMINATOR);
  const cap=basisMinor===null?MAX_CONTRACT_MINOR*DENOMINATOR:
    basisMinor*BigInt(Math.round(EFFECT_CAPS.payment[monthly?"year":"once"]*Number(RATE_DENOMINATOR)))*
      (monthly?1n:BigInt(MONTHS_A_YEAR));
  return min(requested,cap);
};
const gdpMinor = value=>{
  if(typeof value!=="number"||!Number.isFinite(value)||value<=0)return null;
  if(Number.isInteger(value))return BigInt(value)*100n;
  const cents=Math.round(value*100);
  return Number.isSafeInteger(cents)&&cents>0?BigInt(cents):null;
};

// Preserve the actual legacy cap and basis choice, including receiver GDP
// fallback for a group/unassessed payer. The exact quote below is evidence
// for a future native writer, not a new implicit funding policy.
export function agreementPaymentQuote({amount,payerGdp,receiverGdp,scale}){
  const share=scale==="month"?EFFECT_CAPS.payment.year/MONTHS_A_YEAR:EFFECT_CAPS.payment[scale];
  const baseGdp=payerGdp>0?payerGdp:receiverGdp;
  const maximum=baseGdp>0?baseGdp*share:PAYMENT_MOST;
  return {amount:Math.min(amount,maximum),payerGdp,receiverGdp,
    capBasis:payerGdp>0?"payerGDP":receiverGdp>0?"receiverGDP":"absoluteLimit"};
}

// Identity is the actual full Agreement ID, its signing identity, normalized
// clause ordinal, and lifecycle phase. A monthly threshold date is stable
// under ordinary period splitting (and does not rely on the capped monthsRun
// counter alone). The actual application date is separately retained.
export function agreementPaymentOccurrence({agreement,phase,effectIndex,contractAmount,payer,receiver,
  appliedDate,dueDate,quote,breaker}={}){
  if(!agreement||typeof agreement.id!=="string"||!agreement.id||!exactDate(agreement.startedDate)
    ||!Number.isSafeInteger(agreement.createdRound)||agreement.createdRound<0
    ||!phases.has(phase)||!Number.isSafeInteger(effectIndex)||effectIndex<0
    ||(phase==="onBreak"&&(typeof breaker!=="string"||!breaker))
    ||!Number.isSafeInteger(contractAmount)||contractAmount<=0||contractAmount>PAYMENT_MOST
    ||typeof payer!=="string"||!payer||typeof receiver!=="string"||!receiver||payer===receiver
    ||!exactDate(appliedDate)||!exactDate(dueDate)
    ||compareGameDates(dueDate,agreement.startedDate)<0||compareGameDates(dueDate,appliedDate)>0)return null;
  const monthly=phase==="perYear";
  const requestedMinor=BigInt(contractAmount)*100n;
  const basis=quote.capBasis==="payerGDP"?quote.payerGdp:quote.capBasis==="receiverGDP"?quote.receiverGdp:null;
  const basisMinor=basis===null?null:gdpMinor(basis);
  if(basis!==null&&basisMinor===null)return null;
  const row={agreementId:agreement.id,signedDate:agreement.startedDate,createdRound:agreement.createdRound,
    phase,effectIndex,payer,receiver,dueDate,appliedDate,contractAmountMinor:requestedMinor.toString(),
    ...(phase==="onBreak"?{breaker}:{}),
    capBasis:quote.capBasis,capGdpMinor:basisMinor?.toString()??null,
    dueNumeratorMinor:dueNumerator(requestedMinor,basisMinor,monthly).toString(),denominator:Number(DENOMINATOR)};
  return {id:occurrenceId(row),...row};
}

// Strict native replay boundary. Recompute the occurrence identity and the
// exact capped quote; never trust a supplied monetary total. This validates
// internal evidence, not authority: the caller must bind the source to the
// accepted Agreement lifecycle execution and immutable account endpoints.
export function normalizeAgreementPaymentOccurrence(raw){
  const breach=raw?.phase==="onBreak",monthly=raw?.phase==="perYear";
  if(!exact(raw,[...sourceKeys,...(breach?["breaker"]:[])])
    ||!identity(raw.agreementId)||!identity(raw.payer)||!identity(raw.receiver)
    ||raw.payer.toLowerCase()===raw.receiver.toLowerCase()
    ||(breach&&!identity(raw.breaker))||!phases.has(raw.phase)
    ||!Number.isSafeInteger(raw.createdRound)||raw.createdRound<0
    ||!Number.isInteger(raw.effectIndex)||raw.effectIndex<0||raw.effectIndex>=EFFECTS_MOST
    ||!fiscalDate(raw.signedDate)||!fiscalDate(raw.dueDate)||!fiscalDate(raw.appliedDate)
    ||compareGameDates(raw.signedDate,raw.dueDate)>0||compareGameDates(raw.dueDate,raw.appliedDate)>0
    ||(monthly?diffGameDays(raw.signedDate,raw.dueDate)<30:raw.dueDate!==raw.appliedDate)
    ||raw.denominator!==Number(DENOMINATOR))fail("invalid occurrence source");
  const requested=minor(raw.contractAmountMinor);
  if(requested===0n||requested>MAX_CONTRACT_MINOR||requested%100n!==0n)fail("invalid canonical contract amount");
  let basis=null;
  if(raw.capBasis==="absoluteLimit"){
    if(raw.capGdpMinor!==null)fail("invalid absolute cap basis");
  }else if(["payerGDP","receiverGDP"].includes(raw.capBasis)){
    basis=minor(raw.capGdpMinor);
    if(basis===0n||basis>MAX_MINOR)fail("invalid GDP cap basis");
  }else fail("invalid cap basis");
  if(raw.id!==occurrenceId(raw))fail("occurrence identity mismatch");
  if(minor(raw.dueNumeratorMinor)!==dueNumerator(requested,basis,monthly))fail("occurrence quote mismatch");
  // Canonical order, independent of input JSON key order.
  return {id:raw.id,agreementId:raw.agreementId,signedDate:raw.signedDate,createdRound:raw.createdRound,
    phase:raw.phase,effectIndex:raw.effectIndex,payer:raw.payer,receiver:raw.receiver,
    dueDate:raw.dueDate,appliedDate:raw.appliedDate,contractAmountMinor:raw.contractAmountMinor,
    ...(breach?{breaker:raw.breaker}:{}),capBasis:raw.capBasis,capGdpMinor:raw.capGdpMinor,
    dueNumeratorMinor:raw.dueNumeratorMinor,denominator:raw.denominator};
}

export const agreementPaymentSeriesId=raw=>seriesId(normalizeAgreementPaymentOccurrence(raw));

// Accrual is distinct from payment. A monthly series banks sub-cent carry
// across accepted installments and cap/GDP changes; a one-off clause floors
// its single due amount. Prior series progress must come from accepted replay,
// never from AI or caller-provided prose. No cash mutation or funding here.
export function accrueAgreementPaymentOccurrence(raw,prior=null){
  const source=normalizeAgreementPaymentOccurrence(raw),id=seriesId(source);
  const monthly=source.phase==="perYear";
  let openingCarry=0;
  if(prior!==null){
    if(!exact(prior,["id","contractAmountMinor","lastDueDate","carry"])
      ||prior.id!==id||prior.contractAmountMinor!==source.contractAmountMinor
      ||!fiscalDate(prior.lastDueDate)||compareGameDates(prior.lastDueDate,source.signedDate)<0
      ||!Number.isInteger(prior.carry)||prior.carry<0||prior.carry>=Number(DENOMINATOR))
      fail("invalid carried clause progress");
    if(!monthly||diffGameDays(prior.lastDueDate,source.dueDate)<30)fail("duplicate or premature occurrence");
    openingCarry=prior.carry;
  }
  const numerator=BigInt(source.dueNumeratorMinor)+BigInt(openingCarry);
  const dueMinor=numerator/DENOMINATOR,remainder=Number(numerator%DENOMINATOR);
  return {source,dueMinor:dueMinor.toString(),openingCarry,
    series:{id,contractAmountMinor:source.contractAmountMinor,lastDueDate:source.dueDate,carry:monthly?remainder:0},
    discardedFractionNumerator:monthly?0:remainder};
}
