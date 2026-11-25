/*! Open Historia - accepted Agreement boundary journal contract. AGPL-3.0-or-later. */
import { sha256 } from "@noble/hashes/sha2.js";
import { treasuryReparationAccountId } from "./treasuryReparationPeriod.js";
import { normalizeAgreementPaymentOccurrence } from "./agreementPaymentSource.js";
import { settleAgreementCashBoundary } from "./agreementCashBoundary.js";
import { compareGameDates } from "./gameDates.js";

export const AGREEMENT_BOUNDARY_LIMIT=4096;
export const AGREEMENT_BOUNDARY_OCCURRENCE_LIMIT=32;
export const AGREEMENT_BOUNDARY_ROW_LIMIT=65536;
const fail=message=>{throw new Error("Treasury: "+message);};
const exact=(row,keys)=>row&&typeof row==="object"&&!Array.isArray(row)
  &&Object.keys(row).length===keys.length&&keys.every(k=>Object.hasOwn(row,k));
const compare=(a,b)=>compareGameDates(a.source.dueDate,b.source.dueDate)
  ||(a.source.id<b.source.id?-1:a.source.id>b.source.id?1:0);
const equalRow=(a,b)=>exact(a,Object.keys(b))&&Object.keys(b).every(k=>a[k]===b[k]);
const idOf=(accounts,entry)=>"agreement-boundary-v1:"+Array.from(sha256(new TextEncoder().encode(JSON.stringify([
  "agreement-boundary-v1",accounts.map(treasuryReparationAccountId),entry.date,entry.afterReceiptCount,
  entry.afterReceiptId,entry.previousBoundaryId,entry.occurrences,
]))),b=>b.toString(16).padStart(2,"0")).join("");
export const emptyAgreementBoundaryState=()=>({seriesHistory:new Map(),outstanding:new Map(),
  reservedIncomeByOwner:new Map(),date:null,rowCount:0});
const anchor=(date,receipts,previous)=>({date,afterReceiptCount:receipts.length,
  afterReceiptId:receipts.at(-1)?.id??null,previousBoundaryId:previous?.id??null});
const normalizeOccurrences=raw=>{
  if(!Array.isArray(raw)||!raw.length||raw.length>AGREEMENT_BOUNDARY_OCCURRENCE_LIMIT)
    fail("invalid Agreement boundary occurrence capacity");
  return raw.map(entry=>{
    if(!exact(entry,["source","payer","receiver"]))fail("invalid Agreement occurrence binding");
    return {source:normalizeAgreementPaymentOccurrence(entry.source),payer:entry.payer,receiver:entry.receiver};
  }).sort(compare);
};

// Recompute all payment rows from accepted source occurrences and earlier
// replay state. A boundary does not run ordinary flows or move the date.
// Daily arrears collection is a separate clock phase, not enabled here.
export function computeAgreementBoundary({accounts,states,receipts,previous,progress,date,occurrences,
  reparationRows=[]}){
  if(states.some(s=>s.asOfDate!==date))fail("Agreement boundary clock mismatch");
  const normalized=normalizeOccurrences(occurrences);
  const keys=accounts.map(treasuryReparationAccountId);
  const cashByOwner=new Map(keys.map((key,i)=>[key,states[i].cash]));
  const reserved=progress.date===date?new Map(progress.reservedIncomeByOwner):new Map();
  if(progress.date!==date){
    for(const row of reparationRows)if(row.date===date&&cashByOwner.has(row.receiver))
      reserved.set(row.receiver,(reserved.get(row.receiver)??0n)+BigInt(row.paidMinor));
  }
  const result=settleAgreementCashBoundary({date,occurrences:normalized,cashByOwner,
    reservedIncomeByOwner:reserved,seriesHistory:progress.seriesHistory,outstanding:progress.outstanding});
  const rowCount=progress.rowCount+result.rows.length;
  if(rowCount>AGREEMENT_BOUNDARY_ROW_LIMIT||result.seriesHistory.size>AGREEMENT_BOUNDARY_ROW_LIMIT
    ||result.outstanding.size>AGREEMENT_BOUNDARY_ROW_LIMIT)fail("Agreement boundary journal capacity exceeded");
  const entry={...anchor(date,receipts,previous),occurrences:normalized};
  return {entry:{id:idOf(accounts,entry),...entry,rows:result.rows},
    states:states.map((s,i)=>({...s,cash:result.cashByOwner.get(keys[i])})),
    progress:{seriesHistory:result.seriesHistory,outstanding:result.outstanding,
      reservedIncomeByOwner:result.reservedIncomeByOwner,date,rowCount}};
}

export function replayAgreementBoundary(raw,options){
  if(!exact(raw,["id","date","afterReceiptCount","afterReceiptId","previousBoundaryId","occurrences","rows"])
    ||!Array.isArray(raw.rows)||raw.rows.length>AGREEMENT_BOUNDARY_ROW_LIMIT)
    fail("invalid Agreement boundary journal fields");
  const expected=computeAgreementBoundary({...options,occurrences:raw.occurrences,date:raw.date});
  const entry=expected.entry;
  if(raw.id!==entry.id||raw.afterReceiptCount!==entry.afterReceiptCount
    ||raw.afterReceiptId!==entry.afterReceiptId||raw.previousBoundaryId!==entry.previousBoundaryId
    ||raw.rows.length!==entry.rows.length||raw.rows.some((row,i)=>!equalRow(row,entry.rows[i])))
    fail("Agreement boundary differs from accepted cash replay");
  return expected;
}

// Bind historical labels to the current account sources at the trusted
// writer. Later legal renames preserve the accepted original labels and
// immutable endpoint IDs, as in the daily reparation journal.
export function bindAgreementBoundarySources(accounts,occurrences){
  if(!Array.isArray(occurrences)||!occurrences.length||occurrences.length>AGREEMENT_BOUNDARY_OCCURRENCE_LIMIT)
    fail("invalid Agreement boundary occurrence capacity");
  const byOwner=new Map(accounts.map(account=>[account.owner,treasuryReparationAccountId(account)]));
  return occurrences.map(raw=>{
    const source=normalizeAgreementPaymentOccurrence(raw);
    const payer=byOwner.get(source.payer),receiver=byOwner.get(source.receiver);
    if(!payer||!receiver||payer===receiver)fail("Agreement boundary requires two sourced account owners");
    return {source,payer,receiver};
  }).sort(compare);
}
