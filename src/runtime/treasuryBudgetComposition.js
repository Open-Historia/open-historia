/*! Open Historia - optional composition of assessed recurring fiscal rates. AGPL-3.0-or-later. */
import { sha256 } from "@noble/hashes/sha2.js";
import { nameKey } from "../../server/nameKey.js";
import { compareGameDates,isCanonicalGameDate } from "./gameDates.js";
import { normalizeFiscalEvidence } from "./nationalTreasuryOpeningProvenance.js";

export const BUDGET_CATEGORY_LIMIT=16;
const fail=message=>{throw new Error("Treasury: "+message);};
const record=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const exact=(value,keys,optional=[])=>record(value)&&keys.every(k=>Object.hasOwn(value,k))
  &&Object.keys(value).every(k=>keys.includes(k)||optional.includes(k));
const text=(value,limit)=>{
  if(typeof value!=="string"||!value.trim()||value.length>limit)fail("invalid budget composition text");
  return value.trim();
};
const minor=value=>{
  if(typeof value!=="string"||!/^(?:0|[1-9][0-9]{0,29})$/.test(value))fail("invalid exact budget category amount");
  return BigInt(value);
};
export const BUDGET_SIDES=[["revenue","revenueMinor"],["expenditure","ordinaryExpenditureMinor"]];
export const normalizeBudgetCategories=(rows,total)=>{
  if(!Array.isArray(rows)||rows.length>BUDGET_CATEGORY_LIMIT)fail("budget category capacity exceeded");
  const seen=new Set();
  let sum=0n;
  const categories=rows.map(row=>{
    if(!exact(row,["label","amountMinor"]))fail("invalid budget category fields");
    const label=text(row.label,80),key=nameKey(label);
    if(!key||seen.has(key)||[...label].some(ch=>ch.charCodeAt(0)<32||ch.charCodeAt(0)===127))fail("duplicate or invalid budget category label");
    seen.add(key);const amount=minor(row.amountMinor);sum+=amount;
    return {label,amountMinor:amount.toString()};
  });
  if(sum>BigInt(total))fail("budget categories exceed assessed rate");
  return {categories,unclassifiedMinor:(BigInt(total)-sum).toString()};
};
const scheduleOf=(account,settlement)=>(settlement?.rateAmendments??[]).filter(r=>r.owner===account.owner);
export const budgetRateAt=(account,settlement,date)=>{
  const rate=scheduleOf(account,settlement).filter(r=>compareGameDates(r.effectiveDate,date)<=0).at(-1);
  return {rateId:rate?.id??null,monthlyCashFlows:rate?.monthlyCashFlows??account.monthlyCashFlows};
};
const idOf=(account,body,rates)=>"budget-composition-v1:"+Array.from(sha256(new TextEncoder().encode(JSON.stringify([
  "budget-composition-v1",account.source.kind,account.source.id,
  String(rates.revenueMinor),String(rates.ordinaryExpenditureMinor),body
]))),b=>b.toString(16).padStart(2,"0")).join("");

// An optional estimate, not another ledger or a cash authority. The exact
// active rate identity and accepted observation date survive later policy
// changes and lawful renames. The opening account's identity is unchanged.
export function normalizeBudgetComposition(account,settlement,raw){
  if(!exact(raw,["kind","asOfDate","rateId","revenue","expenditure","basis","uncertainty","evidence"],["id"])
    ||!["scenario","reviewed-estimate"].includes(raw.kind)||!isCanonicalGameDate(raw.asOfDate)
    ||compareGameDates(raw.asOfDate,account.cashAsOfDate)<0)fail("invalid budget composition fields or date");
  if(raw.kind==="scenario"){
    if(account.source.kind!=="scenario"||raw.asOfDate!==account.cashAsOfDate||raw.rateId!==null
      ||!Array.isArray(raw.evidence)||raw.evidence.length)fail("invalid authored budget composition");
  }else{
    if(!settlement||!Object.hasOwn(raw,"id")
      ||(raw.asOfDate!==account.cashAsOfDate&&!(settlement.receipts??[]).some(r=>r.owner===account.owner&&r.toDate===raw.asOfDate)))
      fail("reviewed budget composition requires an accepted fiscal boundary");
  }
  const {rateId,monthlyCashFlows}=budgetRateAt(account,settlement,raw.asOfDate);
  if(!monthlyCashFlows||raw.rateId!==rateId)fail("budget composition does not bind assessed fiscal rates");
  const body={kind:raw.kind,asOfDate:raw.asOfDate,rateId,
    revenue:normalizeBudgetCategories(raw.revenue,monthlyCashFlows.revenueMinor).categories,
    expenditure:normalizeBudgetCategories(raw.expenditure,monthlyCashFlows.ordinaryExpenditureMinor).categories,
    basis:text(raw.basis,2000),uncertainty:text(raw.uncertainty,1000),
    evidence:normalizeFiscalEvidence(raw.evidence,raw.asOfDate)};
  const id=idOf(account,body,monthlyCashFlows);
  if(Object.hasOwn(raw,"id")&&raw.id!==id)fail("budget composition identity conflicts with accepted content");
  return {id,...body};
}
export function createReviewedBudgetComposition(account,settlement,date,command){
  const {rateId,monthlyCashFlows}=budgetRateAt(account,settlement,date);
  if(!monthlyCashFlows)fail("budget composition requires assessed recurring monthly cash flows");
  const body={kind:"reviewed-estimate",asOfDate:date,rateId,
    revenue:command.revenue,expenditure:command.expenditure,basis:command.basis,uncertainty:command.uncertainty,
    evidence:command.evidence};
  // Normalize prior to calculating the content ID so accepted inputs have
  // exactly the same representation at preview, confirmation and reload.
  body.revenue=normalizeBudgetCategories(body.revenue,monthlyCashFlows.revenueMinor).categories;
  body.expenditure=normalizeBudgetCategories(body.expenditure,monthlyCashFlows.ordinaryExpenditureMinor).categories;
  body.basis=text(body.basis,2000);body.uncertainty=text(body.uncertainty,1000);
  body.evidence=normalizeFiscalEvidence(body.evidence,date);
  return normalizeBudgetComposition(account,settlement,{id:idOf(account,body,monthlyCashFlows),...body});
}

// Keep an unchanged side current even when the other rate changes. Once
// changed, a side stays stale until reassessed, even if the total returns
// to its former value. Never allocate paid cash or arrears by these shares.
export function budgetCompositionView(account,settlement,date){
  const saved=account.budgetComposition;
  const current=budgetRateAt(account,settlement,date);
  if(!current.monthlyCashFlows)return null;
  if(saved&&compareGameDates(saved.asOfDate,date)>0)fail("budget composition predates its view");
  const prior=saved?budgetRateAt(account,settlement,saved.asOfDate):null;
  const result={asOfDate:date,assessment:saved?{id:saved.id,kind:saved.kind,asOfDate:saved.asOfDate,
    basis:saved.basis,uncertainty:saved.uncertainty,evidence:saved.evidence}:null};
  for(const [side,metric] of BUDGET_SIDES){
    const total=String(current.monthlyCashFlows[metric]);
    let status=saved?.[side].length?"current":"unassessed";
    if(status==="current"&&scheduleOf(account,settlement).some(r=>compareGameDates(r.effectiveDate,saved.asOfDate)>0
      &&compareGameDates(r.effectiveDate,date)<=0&&BigInt(r.monthlyCashFlows[metric])!==BigInt(prior.monthlyCashFlows[metric])))status="stale";
    const historical=saved?normalizeBudgetCategories(saved[side],prior.monthlyCashFlows[metric]):null;
    result[side]={status,totalMinor:total,...(status==="current"?historical:{categories:[],unclassifiedMinor:total}),
      ...(status==="stale"?{previous:{totalMinor:String(prior.monthlyCashFlows[metric]),...historical}}:{})};
  }
  return result;
}
