/*! Open Historia - accepted Agreement boundary journal contract. AGPL-3.0-or-later. */
import { sha256 } from "@noble/hashes/sha2.js";
import { treasuryReparationAccountId } from "./treasuryReparationPeriod.js";
import { normalizeAgreementPaymentOccurrence,agreementPaymentSeriesId } from "./agreementPaymentSource.js";
import { settleAgreementCashBoundary } from "./agreementCashBoundary.js";
import { compareGameDates } from "./gameDates.js";
import { externalReparationPayerId,externalReparationReceiverId } from "./reparationCash.js";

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
  entry.afterReceiptId,entry.previousBoundaryId,entry.occurrences,...(entry.funding?[entry.funding]:[]),
]))),b=>b.toString(16).padStart(2,"0")).join("");
export const emptyAgreementBoundaryState=()=>({seriesHistory:new Map(),outstanding:new Map(),
  reservedIncomeByOwner:new Map(),date:null,rowCount:0});
const anchor=(date,receipts,previous)=>({date,afterReceiptCount:receipts.length,
  afterReceiptId:receipts.at(-1)?.id??null,previousBoundaryId:previous?.id??null});
const normalizeOccurrences=raw=>{
  if(!Array.isArray(raw)||!raw.length||raw.length>AGREEMENT_BOUNDARY_OCCURRENCE_LIMIT)
    fail("invalid Agreement boundary occurrence capacity");
  return raw.map(entry=>{
    const fields=["externalPayer","externalReceiver"].filter(k=>Object.hasOwn(entry,k));
    if(!exact(entry,["source","payer","receiver",...fields]))fail("invalid Agreement occurrence binding");
    return {source:normalizeAgreementPaymentOccurrence(entry.source),payer:entry.payer,receiver:entry.receiver,
      ...Object.fromEntries(fields.map(k=>[k,entry[k]]))};
  }).sort(compare);
};

// Recompute all payment rows from accepted source occurrences and earlier
// replay state. A boundary does not run ordinary flows or move the date.
// Previously accepted arrears are also collected by the daily clock below.
export function computeAgreementBoundary({accounts,states,receipts,previous,progress,date,occurrences,
  reparationRows=[],funding=[]}){
  if(states.some(s=>s.asOfDate!==date))fail("Agreement boundary clock mismatch");
  const normalized=normalizeOccurrences(occurrences);
  const keys=accounts.map(treasuryReparationAccountId);
  const cashByOwner=new Map(keys.map((key,i)=>[key,states[i].cash]));
  const reserved=progress.date===date?new Map(progress.reservedIncomeByOwner):new Map();
  if(progress.date!==date){
    for(const row of reparationRows)if(row.date===date&&cashByOwner.has(row.receiver))
      reserved.set(row.receiver,(reserved.get(row.receiver)??0n)+BigInt(row.paidMinor));
  }
  const modeled=normalizeAgreementFunding(funding,[...progress.outstanding.values(),...normalized]);
  const result=settleAgreementCashBoundary({date,occurrences:normalized,cashByOwner,
    reservedIncomeByOwner:reserved,seriesHistory:progress.seriesHistory,outstanding:progress.outstanding,
    externalDebtByPayer:modeled.map});
  const rowCount=progress.rowCount+result.rows.length;
  if(rowCount>AGREEMENT_BOUNDARY_ROW_LIMIT||result.seriesHistory.size>AGREEMENT_BOUNDARY_ROW_LIMIT
    ||result.outstanding.size>AGREEMENT_BOUNDARY_ROW_LIMIT)fail("Agreement boundary journal capacity exceeded");
  const entry={...anchor(date,receipts,previous),occurrences:normalized,...(modeled.rows.length?{funding:modeled.rows}:{})};
  return {entry:{id:idOf(accounts,entry),...entry,rows:result.rows},
    states:states.map((s,i)=>({...s,cash:result.cashByOwner.get(keys[i])})),
    progress:{seriesHistory:result.seriesHistory,outstanding:result.outstanding,
      reservedIncomeByOwner:result.reservedIncomeByOwner,date,rowCount}};
}

export function replayAgreementBoundary(raw,options){
  if(!exact(raw,["id","date","afterReceiptCount","afterReceiptId","previousBoundaryId","occurrences","rows",...(Object.hasOwn(raw??{},"funding")?["funding"]:[])])
    ||!Array.isArray(raw.rows)||raw.rows.length>AGREEMENT_BOUNDARY_ROW_LIMIT)
    fail("invalid Agreement boundary journal fields");
  const expected=computeAgreementBoundary({...options,occurrences:raw.occurrences,date:raw.date,funding:raw.funding??[]});
  const entry=expected.entry;
  if(Object.hasOwn(raw,"funding")!==Object.hasOwn(entry,"funding")||raw.id!==entry.id||raw.afterReceiptCount!==entry.afterReceiptCount
    ||raw.afterReceiptId!==entry.afterReceiptId||raw.previousBoundaryId!==entry.previousBoundaryId
    ||raw.rows.length!==entry.rows.length||raw.rows.some((row,i)=>!equalRow(row,entry.rows[i])))
    fail("Agreement boundary differs from accepted cash replay");
  return expected;
}

// Bind historical labels to the current account sources at the trusted
// writer. Later legal renames preserve the accepted original labels and
// immutable endpoint IDs, as in the daily reparation journal.
export function bindAgreementBoundarySources(accounts,occurrences,{externalNames=new Map(),resolveOwner=owner=>owner}={}){
  if(!Array.isArray(occurrences)||!occurrences.length||occurrences.length>AGREEMENT_BOUNDARY_OCCURRENCE_LIMIT)
    fail("invalid Agreement boundary occurrence capacity");
  const byOwner=new Map(accounts.map(account=>[account.owner,treasuryReparationAccountId(account)]));
  return occurrences.map(raw=>{
    const source=normalizeAgreementPaymentOccurrence(raw);
    const payer=byOwner.get(resolveOwner(source.payer)),receiver=byOwner.get(resolveOwner(source.receiver));
    if((!payer&&!receiver)||payer===receiver)fail("Agreement boundary requires two sourced account owners or one explicit external endpoint");
    const externalPayer=payer?undefined:externalNames.get(source.id+"|payer")??externalNames.get(source.payer);
    const externalReceiver=receiver?undefined:externalNames.get(source.id+"|receiver")??externalNames.get(source.receiver);
    if((!payer&&!externalPayer)||(!receiver&&!externalReceiver))fail("Agreement boundary requires two sourced account owners or one explicit external endpoint");
    return {source,payer:payer??externalReparationPayerId(externalPayer),
      receiver:receiver??externalReparationReceiverId(agreementPaymentSeriesId(source)),
      ...(externalPayer?{externalPayer}:{}),...(externalReceiver?{externalReceiver}:{})};
  }).sort(compare);
}

// Daily recovery reuses accepted clause progress, never creates a new source.
// Reserve today's reparation receipts before collecting Agreement arrears.
export function collectAgreementDay(accounts,states,progress,date,reservedByAccount,externalDebtByPayer=new Map()){
  const keys=accounts.map(treasuryReparationAccountId);
  const reserved=new Map(keys.map((key,i)=>[key,reservedByAccount[i]??0n]).filter(([,amount])=>amount>0n));
  if(!progress.outstanding.size)return {states,progress:{...progress,date,reservedIncomeByOwner:reserved},rows:[],reservedByAccount,externalDebtByPayer};
  const result=settleAgreementCashBoundary({date,cashByOwner:new Map(keys.map((key,i)=>[key,states[i].cash])),
    reservedIncomeByOwner:reserved,seriesHistory:progress.seriesHistory,outstanding:progress.outstanding,externalDebtByPayer});
  const rowCount=progress.rowCount+result.rows.length;
  if(rowCount>AGREEMENT_BOUNDARY_ROW_LIMIT)fail("Agreement payment journal capacity exceeded");
  return {states:states.map((s,i)=>({...s,cash:result.cashByOwner.get(keys[i])})),
    progress:{seriesHistory:result.seriesHistory,outstanding:result.outstanding,
      reservedIncomeByOwner:result.reservedIncomeByOwner,date,rowCount},rows:result.rows,
    reservedByAccount:keys.map(key=>result.reservedIncomeByOwner.get(key)??0n),externalDebtByPayer:result.externalDebtByPayer};
}
export function verifyAgreementPeriod(raw,fromDate,toDate,rows){
  if(!exact(raw,["fromDate","toDate","rows",...(Object.hasOwn(raw??{},"funding")?["funding"]:[])])||raw.fromDate!==fromDate||raw.toDate!==toDate
    ||!Array.isArray(raw.rows)||raw.rows.length!==rows.length||raw.rows.some((row,i)=>!equalRow(row,rows[i])))
    fail("Agreement daily rows differ from accepted cash replay");
}

// Opening debt snapshots are accepted once per period/boundary. No synthetic
// foreign cash account is introduced; a modeled payer shares the same headroom
// with any reparation claims on that payer.
export function normalizeAgreementFunding(raw,claims){
  const expected=new Set(claims.filter(c=>c.externalPayer!==undefined).map(c=>c.payer));
  if(!Array.isArray(raw)||raw.length!==expected.size||raw.length>AGREEMENT_BOUNDARY_ROW_LIMIT)
    fail("incomplete modeled Agreement funding basis");
  const map=new Map(),rows=[];
  for(const entry of raw){
    if(!exact(entry,["payer","gdpMinor","debtMinor"])||!expected.has(entry.payer)||map.has(entry.payer)
      ||typeof entry.gdpMinor!=="string"||!/^[1-9][0-9]{0,29}$/.test(entry.gdpMinor)
      ||typeof entry.debtMinor!=="string"||!/^(?:0|[1-9][0-9]{0,29})$/.test(entry.debtMinor))fail("invalid modeled Agreement funding basis");
    const gdp=BigInt(entry.gdpMinor),debt=BigInt(entry.debtMinor);
    if(debt>gdp*10n)fail("invalid modeled Agreement debt basis");
    map.set(entry.payer,{gdp,debt});rows.push({...entry});
  }
  rows.sort((a,b)=>a.payer<b.payer?-1:a.payer>b.payer?1:0);
  return {map,rows};
}
export function reconcileAgreementFunding(funding,claims,opening=false){
  const result=new Map(funding);
  for(const claim of claims)if(claim.externalPayer!==undefined&&result.has(claim.payer)){
    const prior=result.get(claim.payer),gdp=BigInt(claim.gdpMinor),debt=BigInt(claim.externalDebtMinor);
    if(prior.gdp!==gdp||(opening?prior.debt!==debt:prior.debt>debt))fail("inconsistent shared modeled foreign funding");
    result.set(claim.payer,{gdp,debt});
  }
  return result;
}
export function carrySharedAgreementFunding(claims,funding){
  return claims.map(c=>c.externalPayer!==undefined&&funding.has(c.payer)?
    {...c,externalDebtMinor:funding.get(c.payer).debt.toString()}:c);
}
