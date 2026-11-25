/*! Open Historia - native Agreement payment occurrence and exact quote. AGPL-3.0-or-later. */
// Pure source/evidence contract. The legacy engine still executes its existing
// monetary effect. Neither an occurrence nor its quote authorizes Treasury
// cash, borrowing, or a retroactive receipt.
import { sha256 } from "@noble/hashes/sha2.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { EFFECT_CAPS, MONTHS_A_YEAR, PAYMENT_MOST } from "./agreementEffects.js";

const RATE_DENOMINATOR = 10000n;
const DENOMINATOR = BigInt(MONTHS_A_YEAR)*RATE_DENOMINATOR;
const phases = new Set(["onSign","perYear","onEnd","onBreak"]);
const exactDate = value=>typeof value==="string"&&value===value.trim()&&isCanonicalGameDate(value);
const digest = value=>Array.from(sha256(new TextEncoder().encode(JSON.stringify(value))),
  byte=>byte.toString(16).padStart(2,"0")).join("");
const min = (a,b)=>a<b?a:b;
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
  const requestedNumerator=requestedMinor*(monthly?RATE_DENOMINATOR:DENOMINATOR);
  const basis=quote.capBasis==="payerGDP"?quote.payerGdp:quote.capBasis==="receiverGDP"?quote.receiverGdp:null;
  const basisMinor=basis===null?null:gdpMinor(basis);
  if(basis!==null&&basisMinor===null)return null;
  const capNumerator=basisMinor===null?BigInt(PAYMENT_MOST)*100n*DENOMINATOR:
    basisMinor*BigInt(Math.round(EFFECT_CAPS.payment[monthly?"year":"once"]*Number(RATE_DENOMINATOR)))*
      (monthly?1n:BigInt(MONTHS_A_YEAR));
  const id="agreement-payment-v1:"+digest(["agreement-payment-v1",agreement.id,agreement.startedDate,
    agreement.createdRound,phase,effectIndex,monthly?dueDate:null,...(phase==="onBreak"?[breaker]:[])]);
  return {id,agreementId:agreement.id,signedDate:agreement.startedDate,createdRound:agreement.createdRound,
    phase,effectIndex,payer,receiver,dueDate,appliedDate,contractAmountMinor:requestedMinor.toString(),
    ...(phase==="onBreak"?{breaker}:{}),
    capBasis:quote.capBasis,capGdpMinor:basisMinor?.toString()??null,
    dueNumeratorMinor:min(requestedNumerator,capNumerator).toString(),denominator:Number(DENOMINATOR)};
}
