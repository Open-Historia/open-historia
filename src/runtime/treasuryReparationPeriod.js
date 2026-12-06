/*! Open Historia - accepted Treasury reparation period contract. AGPL-3.0-or-later. */
import { sha256 } from "@noble/hashes/sha2.js";
import { compareGameDates, diffGameDays } from "./gameDates.js";
import { normalizeReparationCashClaims, settleReparationCashDay } from "./reparationCash.js";

export const TREASURY_REPARATION_PERIOD_LIMIT = 24;
const fail = message => { throw new Error("Treasury: " + message); };
const exact = (raw, keys) => raw && typeof raw === "object" && !Array.isArray(raw)
  && Object.keys(raw).length === keys.length && keys.every(key=>Object.hasOwn(raw,key));
const complete = claim => claim.elapsedDays === claim.days && claim.arrearsMinor === "0";
const same = (a,b,keys) => keys.every(key=>a[key]===b[key]);
const sourceFields = ["id","payer","receiver","since","days","shareBps","externalReceiver","sourceWarId","sourceFingerprint","externalPayer"];
const progressFields = ["elapsedDays","carry","arrearsMinor"];
const rowFields = ["id","date","payer","receiver","elapsedDays","carry","openingArrearsMinor","dueMinor","paidMinor","closingArrearsMinor"];

// A legal owner rename does not rewrite a historical payment source.
export const treasuryReparationAccountId = account => {
  const data=JSON.stringify(["treasury-account-v1",account.source.kind,account.source.id]);
  return "account-v1:"+Array.from(sha256(new TextEncoder().encode(data)),b=>b.toString(16).padStart(2,"0")).join("");
};
export const reparationAccountCash = (accounts,states) =>
  new Map(accounts.map((account,i)=>[treasuryReparationAccountId(account),states[i].cash]));

// Opening inputs are supplied by the native controller, not by event prose.
// History binds all later progress, including retired IDs. A new prospective
// claim can inherit elapsed legacy days, but not invent old arrears or carry.
export function prepareReparationClaims(accounts,states,history,raw,fromDate) {
  if (!Array.isArray(raw)||raw.length>TREASURY_REPARATION_PERIOD_LIMIT) fail("invalid reparation claim capacity");
  const supplied=new Set(raw.map(row=>row?.id));
  for(const prior of history.values()) if(!complete(prior)&&!supplied.has(prior.id)) fail("outstanding reparation claim omitted");
  if(!raw.length)return [];
  const claims=normalizeReparationCashClaims(raw,reparationAccountCash(accounts,states));
  for(const claim of claims){
    if(compareGameDates(claim.since,fromDate)>0) fail("reparation source postdates accepted opening");
    const prior=history.get(claim.id);
    if(prior){
      if(complete(prior)||!same(prior,claim,[...sourceFields,...progressFields])) fail("reparation source or carried progress changed");
    }else{
      if(complete(claim)||claim.carry!==0||claim.arrearsMinor!=="0"
        ||claim.elapsedDays>diffGameDays(claim.since,fromDate)) fail("invalid prospective reparation opening");
    }
  }
  return claims;
}
export function applyReparationCashPhase(accounts,states,date,claims) {
  const out=settleReparationCashDay({date,claims,cashByOwner:reparationAccountCash(accounts,states)});
  const incoming=new Map();
  for(const row of out.rows)incoming.set(row.receiver,(incoming.get(row.receiver)??0n)+BigInt(row.paidMinor));
  const keys=accounts.map(treasuryReparationAccountId);
  return {...out,states:keys.map((key,i)=>({...states[i],cash:out.cashByOwner.get(key)})),
    incomeByAccount:keys.map(key=>incoming.get(key)??0n)};
}
// Read only from an already normalized/validated journal. Latest closing
// progress can be projected without replaying the entire daily cash book again.
export function recordedReparationClaims(treasury){
  const history=new Map();
  for(const period of treasury?.settlement?.reparationPeriods??[]){
    const finalRows=new Map(period.rows.map(row=>[row.id,row]));
    for(const claim of period.openingClaims){
      const last=finalRows.get(claim.id);
      history.set(claim.id,last?{...claim,elapsedDays:last.elapsedDays,carry:last.carry,arrearsMinor:last.closingArrearsMinor}:claim);
    }
  }
  return [...history.values()];
}
export function rememberReparationClaims(history,claims) {
  for(const claim of claims)history.set(claim.id,claim);
}
export function assertReparationPeriod(raw,fromDate,toDate) {
  if(!exact(raw,["fromDate","toDate","openingClaims","rows"])
    ||raw.fromDate!==fromDate||raw.toDate!==toDate
    ||!Array.isArray(raw.openingClaims)||!raw.openingClaims.length
    ||raw.openingClaims.length>TREASURY_REPARATION_PERIOD_LIMIT
    ||!Array.isArray(raw.rows)||raw.rows.length>TREASURY_REPARATION_PERIOD_LIMIT*366) fail("invalid reparation period journal");
}
export function verifyReparationRows(raw,computed) {
  if(raw.length!==computed.length||raw.some((row,i)=>!exact(row,rowFields)||!same(row,computed[i],rowFields))) fail("stored reparation rows disagree with native cash replay");
}
