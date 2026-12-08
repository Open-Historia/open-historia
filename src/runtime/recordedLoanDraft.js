/*! Open Historia - conservative, non-authoritative recorded-loan form suggestions. */
import { parseGameDate, shiftGameYear, gameDateDaysInMonth, formatGameDate, isCanonicalGameDate, compareGameDates } from "./gameDates.js";
import { canonicalMinorFromModeledMoney, validEconomicDisplayCurrency } from "./economicDisplayCurrency.js";

export function parseFinanceMillions(text, minorDigits=2){
  if(typeof text!=="string"||!Number.isInteger(minorDigits)||minorDigits<0||minorDigits>6||text.length>40||!/^\d+(?:\.\d+)?$/.test(text.trim()))return null;
  const [whole,fraction=""]=text.trim().split(".");
  const scale=6+minorDigits;
  if(fraction.length>scale)return null;
  const value=BigInt(whole)*10n**BigInt(scale)+BigInt(fraction.padEnd(scale,"0")||"0");
  return value>0n&&value<=BigInt(Number.MAX_SAFE_INTEGER)?Number(value):null;
}

const shiftDecimalPlaces = (raw, shift) => {
  const [whole, fraction = ""] = String(raw).split(".");
  if (!shift) return fraction ? `${whole}.${fraction}` : whole;
  const padded = fraction.padEnd(shift, "0");
  const intPart = (whole + padded.slice(0, shift)).replace(/^0+(?=\d)/, "");
  const fracPart = padded.slice(shift).replace(/0+$/, "");
  return fracPart ? `${intPart}.${fracPart}` : intPart;
};

// A unique, explicit token can help fill a form. Nothing here establishes
// consent, receipt, outstanding principal, repayment schedule or restriction.
// Multiple values are deliberately left blank, and no model call is made.
export function draftRecordedLoan(event){
  const text=typeof event?.description==="string"?event.description:"";
  const evidence=text.split(/\r?\n\s*\r?\n/)[0].trim();
  const money=[...text.matchAll(/(?:\b(EUR|USD|GBP|RUB|INR|CNY)\s+|(\u20ac)\s*)(\d+(?:\.\d+)?)\s*(million|billion)\b/gi)];
  const rates=[...text.matchAll(/\b(\d+(?:\.\d+)?)\s*%/g)];
  const terms=[...text.matchAll(/\b(\d{1,2})[- ]year\b/gi)];
  const restrictions=[...text.matchAll(/\bearmarked for\s+([^.!?;\r\n]+)/gi)];
  const start=parseGameDate(event?.date);
  let maturity="";
  if(start&&terms.length===1&&Number(terms[0][1])>0){
    const year=shiftGameYear(start.year,Number(terms[0][1]));
    maturity=formatGameDate({...start,year,day:Math.min(start.day,gameDateDaysInMonth(year,start.month))});
  }
  return {
    sourceEvidence:evidence.length<=1000?evidence:"",
    currency:money.length===1?(money[0][1]?.toUpperCase()||"EUR"):"",
    amount:money.length===1?shiftDecimalPlaces(money[0][3],money[0][4].toLowerCase()==="billion"?3:0):"",
    rate:rates.length===1?rates[0][1]:"",
    contractDate:start?formatGameDate(start):"",maturity,
    proceedsScope:restrictions.length===1?"restricted":"",
    earmark:restrictions.length===1?restrictions[0][1].trim():"",
  };
}

export const reviewedLoanEquivalenceBasis=(valuation,currency,displayCurrency)=>valuation==="modeled"?"Explicitly reviewed modeled 2026 "+currency+" equivalent; not historical FX.":"Explicitly reviewed modeled 2026 "+displayCurrency+" equivalent for original contract denomination; not historical FX.";

// Form readiness only. Native bookProjectFinance remains authoritative.
const rateBps=value=>{
  if(typeof value!=="string"||!/^\d{1,3}(?:\.\d{1,2})?$/.test(value.trim()))return null;
  const [whole,fraction=""]=value.trim().split(".");
  const n=Number(whole)*100+Number(fraction.padEnd(2,"0"));
  return n<=10000?n:null;
};
export function inspectRecordedLoanForm(form,{source,gameDate,displayCurrency,lenderKeys=[]}={}){
  const errors={};
  const text=(key,valid=()=>true)=>{
    const value=form[key];
    if(typeof value!=="string"||!value.trim())errors[key]="Required";
    else if(!valid(value))errors[key]="Invalid value";
  };
  if(!source||source.id!==form.sourceId){errors.sourceId="Required";return {errors};}
  const excerpt=value=>value.length<=1000&&typeof source.description==="string"&&source.description.includes(value);
  text("sourceEvidence",excerpt);
  text("lenderKey",value=>lenderKeys.includes(value));
  text("currency",value=>value.trim().length<=48);
  const currency=String(form.currency??"").trim().toUpperCase(),digits=Number(form.minorDigits);
  text("minorDigits",()=>Number.isInteger(digits)&&digits>=0&&digits<=6);
  const originalLimitMinor=errors.minorDigits?null:parseFinanceMillions(form.amount,digits);
  text("amount",()=>Boolean(originalLimitMinor)||Boolean(errors.minorDigits));
  const annualRateBps=rateBps(form.rate);
  text("rate",()=>annualRateBps!==null);
  text("contractDate",value=>isCanonicalGameDate(value)&&compareGameDates(value,source.date)<=0);
  text("maturity",value=>isCanonicalGameDate(value)&&compareGameDates(value,gameDate)>0&&(!isCanonicalGameDate(form.contractDate)||compareGameDates(value,form.contractDate)>0));
  text("valuation",value=>value==="reviewed"||value==="modeled"&&validEconomicDisplayCurrency(currency));
  const limitMinor=form.valuation==="modeled"&&validEconomicDisplayCurrency(currency)?canonicalMinorFromModeledMoney(originalLimitMinor,digits,currency):
    form.valuation==="reviewed"?canonicalMinorFromModeledMoney(parseFinanceMillions(form.equivalent),2,displayCurrency):null;
  if(form.valuation==="reviewed")text("equivalent",()=>Boolean(limitMinor));
  else if(form.valuation==="modeled"&&!errors.valuation&&!errors.amount&&!errors.minorDigits&&!limitMinor)errors.amount="Invalid value";
  text("proceedsScope",value=>["restricted","unrestricted"].includes(value));
  if(form.proceedsScope==="restricted")text("earmark",excerpt);
  text("debtTreatment",value=>["alreadyIncluded","additional"].includes(value));
  for(const key of ["fullUnspentOutstanding","annualCouponConfirmed"])if(form[key]!==true)errors[key]="Required";
  return {errors,currency,digits,originalLimitMinor,limitMinor,annualRateBps};
}
