/*! Open Historia - fixed Agreement cash obligation arithmetic. AGPL-3.0-or-later. */
// Pure internal kernel. Only both explicitly sourced accounts are covered
// in this slice. The caller must derive each occurrence/endpoint binding
// from an accepted lifecycle execution and prior progress from journal
// replay, not arbitrary World patches. No native journal/route is enabled.
import { compareGameDates, gameDateDayNumber, isCanonicalGameDate } from "./gameDates.js";
import { accrueAgreementPaymentOccurrence, agreementPaymentSeriesId } from "./agreementPaymentSource.js";
import { MAX_BILATERAL_CASH_MINOR, openBilateralCashPhase } from "./bilateralCashPhase.js";

const fail=message=>{throw new Error("Agreement cash: "+message);};
const exact=(row,keys)=>row&&typeof row==="object"&&!Array.isArray(row)
  &&Object.keys(row).length===keys.length&&keys.every(key=>Object.hasOwn(row,key));
const dateOf=value=>typeof value==="string"&&value===value.trim()&&isCanonicalGameDate(value)&&Number.isSafeInteger(gameDateDayNumber(value));
const minor=value=>{
  if(typeof value!=="string"||!/^(?:0|[1-9][0-9]{0,29})$/.test(value))fail("invalid outstanding minor units");
  return BigInt(value);
};
const occurrenceId=id=>typeof id==="string"&&/^agreement-payment-v1:[0-9a-f]{64}$/.test(id);
const seriesId=id=>typeof id==="string"&&/^agreement-payment-series-v1:[0-9a-f]{64}$/.test(id);
const byDue=(a,b)=>compareGameDates(a.dueDate,b.dueDate)||(a.id<b.id?-1:a.id>b.id?1:0);
const seriesFields=["id","contractAmountMinor","lastDueDate","carry","payer","receiver"];
const claimFields=["id","seriesId","dueDate","payer","receiver","arrearsMinor"];

export function settleAgreementCashBoundary({date,occurrences=[],cashByOwner,
  reservedIncomeByOwner=new Map(),seriesHistory=new Map(),outstanding=new Map()}={}){
  if(!dateOf(date)||!Array.isArray(occurrences)||!(cashByOwner instanceof Map)
    ||!(seriesHistory instanceof Map)||!(outstanding instanceof Map))fail("invalid boundary inputs");
  const phase=openBilateralCashPhase({cashByOwner,reservedIncomeByOwner,fail});
  const series=new Map(),claims=new Map(),jobs=[];
  const endpoints=(payer,receiver)=>payer!==receiver&&cashByOwner.has(payer)&&cashByOwner.has(receiver);
  for(const [id,row] of seriesHistory){
    if(!exact(row,seriesFields)||id!==row.id||!seriesId(id)||!dateOf(row.lastDueDate)
      ||compareGameDates(row.lastDueDate,date)>0||!endpoints(row.payer,row.receiver)
      ||!Number.isInteger(row.carry)||row.carry<0||row.carry>=120000
      ||minor(row.contractAmountMinor)<=0n||minor(row.contractAmountMinor)%100n!==0n)
      fail("invalid accepted clause history");
    series.set(id,{...row});
  }
  for(const [id,row] of outstanding){
    if(!exact(row,claimFields)||id!==row.id||!occurrenceId(id)||!dateOf(row.dueDate)
      ||compareGameDates(row.dueDate,date)>0||!endpoints(row.payer,row.receiver)
      ||minor(row.arrearsMinor)<=0n)fail("invalid accepted outstanding obligation");
    const prior=series.get(row.seriesId);
    if(!prior||prior.payer!==row.payer||prior.receiver!==row.receiver
      ||compareGameDates(row.dueDate,prior.lastDueDate)>0)fail("outstanding source does not bind clause history");
    jobs.push({...row,openingArrearsMinor:row.arrearsMinor,dueMinor:"0"});
  }
  const fresh=occurrences.map(entry=>{
    if(!exact(entry,["source","payer","receiver"])||!endpoints(entry.payer,entry.receiver))
      fail("occurrence requires two sourced account endpoints");
    const sid=agreementPaymentSeriesId(entry.source);
    if(entry.source.appliedDate!==date)fail("occurrence is not at accepted boundary date");
    return {...entry,sid};
  }).sort((a,b)=>byDue(a.source,b.source));
  const seen=new Set(outstanding.keys());
  for(const entry of fresh){
    const {source,payer,receiver,sid}=entry;
    if(seen.has(source.id))fail("duplicate occurrence source");
    seen.add(source.id);
    const prior=series.get(sid);
    if(prior&&(prior.payer!==payer||prior.receiver!==receiver))fail("carried clause endpoints changed");
    const progress=prior?{id:prior.id,contractAmountMinor:prior.contractAmountMinor,lastDueDate:prior.lastDueDate,carry:prior.carry}:null;
    const accrued=accrueAgreementPaymentOccurrence(source,progress);
    series.set(sid,{...accrued.series,payer,receiver});
    jobs.push({id:source.id,seriesId:sid,dueDate:source.dueDate,payer,receiver,
      openingArrearsMinor:"0",dueMinor:accrued.dueMinor,openingCarry:accrued.openingCarry,
      closingCarry:accrued.series.carry,discardedFractionNumerator:accrued.discardedFractionNumerator});
  }
  const rows=[];
  for(const job of jobs.sort(byDue)){
    const obligation=minor(job.openingArrearsMinor)+minor(job.dueMinor);
    if(obligation>MAX_BILATERAL_CASH_MINOR)fail("outstanding obligation exceeds exact cash capacity");
    const paid=phase.pay({payer:job.payer,receiver:job.receiver,obligationMinor:obligation});
    const remaining=obligation-paid;
    if(remaining)claims.set(job.id,{id:job.id,seriesId:job.seriesId,dueDate:job.dueDate,
      payer:job.payer,receiver:job.receiver,arrearsMinor:remaining.toString()});
    rows.push({id:job.id,seriesId:job.seriesId,dueDate:job.dueDate,date,payer:job.payer,receiver:job.receiver,
      openingArrearsMinor:job.openingArrearsMinor,dueMinor:job.dueMinor,paidMinor:paid.toString(),
      closingArrearsMinor:remaining.toString(),
      ...(Object.hasOwn(job,"openingCarry")?{openingCarry:job.openingCarry,closingCarry:job.closingCarry,
        discardedFractionNumerator:job.discardedFractionNumerator}:{})});
  }
  const settled=phase.finish();
  return {cashByOwner:settled.cashByOwner,reservedIncomeByOwner:settled.reservedIncomeByOwner,
    seriesHistory:series,outstanding:claims,rows};
}
