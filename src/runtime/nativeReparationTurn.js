/*! Open Historia - native accepted peace obligation/Treasury routing. AGPL-3.0-or-later. */
import { buildOwnerAliasMap,createOwnerResolver,ownerIdentityKey } from "./ownerNames.js";
import { isCanonicalGameDate,compareGameDates } from "./gameDates.js";
import { normalizeReparations } from "./peaceTerms.js";
import { recordedReparationClaims,treasuryReparationAccountId } from "./treasuryReparationPeriod.js";
import { externalReparationReceiverId,externalReparationPayerId,nativeReparationSourceFingerprint } from "./reparationCash.js";

const fail=message=>{throw new Error("Treasury reparations: "+message);};
const outstanding=c=>c.elapsedDays<c.days||c.arrearsMinor!=="0";
const resolver=world=>createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
const key=(resolve,name)=>ownerIdentityKey(resolve(name));
const sheetKey=(world,resolve,name)=>{
  const keys=Object.keys(world.countryStats??{}).filter(k=>key(resolve,k)===key(resolve,name));
  if(keys.length>1)fail("ambiguous GDP/debt owner");
  return keys[0];
};
const gdpCents=(world,resolve,owner)=>{
  const gdp=world.countryStats?.[sheetKey(world,resolve,owner)]?.economy?.gdp;
  if(typeof gdp!=="number"||!Number.isFinite(gdp)||gdp<=0)fail("known positive opening payer GDP is required");
  // Whole-dollar macro estimates can be converted exactly from the stored
  // number. A fractional estimate must have a safe rounded cent equivalent.
  if(Number.isInteger(gdp))return (BigInt(gdp)*100n).toString();
  const cents=Math.round(gdp*100);
  if(!Number.isSafeInteger(cents)||cents<=0)fail("opening GDP is outside exact cent conversion");
  return String(cents);
};
const accountIndex=(treasury,resolve)=>{
  const accounts=new Map();
  for(const account of treasury.accounts){
    const k=key(resolve,account.owner);
    if(!k||accounts.has(k))fail("ambiguous sourced account owner");
    accounts.set(k,account);
  }
  return accounts;
};
const sourceOf=(entry,accounts,resolve,prior,externalNames=new Map())=>{
  const payer=accounts.get(key(resolve,entry.payer)),receiver=accounts.get(key(resolve,entry.receiver));
  if(!payer&&!receiver)return null;
  if(key(resolve,entry.payer)===key(resolve,entry.receiver))fail("canonical reparation counterparties coincide");
  const externalPayer=payer?undefined:prior?.externalPayer??externalNames.get(key(resolve,entry.payer))??resolve(entry.payer);
  if(externalPayer!==undefined&&key(resolve,externalPayer)!==key(resolve,entry.payer))fail("external payer identity changed");
  const payerId=payer?treasuryReparationAccountId(payer):externalReparationPayerId(externalPayer),receiverId=receiver?treasuryReparationAccountId(receiver):externalReparationReceiverId(entry.id);
  const externalReceiver=receiver?undefined:prior?.externalReceiver??resolve(entry.receiver);
  if(externalReceiver!==undefined&&key(resolve,externalReceiver)!==key(resolve,entry.receiver))fail("external recipient identity changed");
  const source={id:entry.id,payer:payerId,receiver:receiverId,since:entry.since,days:entry.days,
    shareBps:Math.round(entry.share*10000),...(externalReceiver!==undefined?{externalReceiver}:{}),...(externalPayer!==undefined?{externalPayer}:{}),sourceWarId:entry.warId};
  return {...source,sourceFingerprint:nativeReparationSourceFingerprint(source)};
};

// World normalization has already validated the private cash journal. Bind
// its active source terms back to the canonical public peace ledger without
// exposing cash amounts or asking for GDP during an ordinary World read.
export function assertNativeReparationWorld(world){
  const treasury=world?.nationalTreasury;
  if(!treasury?.settlement)return; // public shared projection has no private ledger
  if(!treasury.settlement.reparationPeriods?.length&&!world.reparations?.some(e=>e.cashOutstanding===true))return;
  const entries=normalizeReparations(world.reparations);
  const history=recordedReparationClaims(treasury).filter(c=>c.sourceFingerprint!==undefined);
  if(!history.length&&!entries.some(e=>e.cashOutstanding===true))return;
  const resolve=resolver(world),accounts=accountIndex(treasury,resolve);
  const byId=new Map(entries.map(e=>[e.id,e])),nativeIds=new Set(history.map(c=>c.id));
  for(const claim of history){
    const entry=byId.get(claim.id);
    if(!outstanding(claim)){
      if(entry)fail("retired native obligation reintroduced");
      continue;
    }
    if(!entry)fail("outstanding canonical peace source omitted");
    const source=sourceOf(entry,accounts,resolve,claim);
    if(!source||source.sourceFingerprint!==claim.sourceFingerprint||entry.paidDays!==claim.elapsedDays
      ||(entry.cashOutstanding===true)!==(claim.elapsedDays===claim.days&&claim.arrearsMinor!=="0"))
      fail("canonical peace source or elapsed term changed");
  }
  for(const entry of entries)if(entry.cashOutstanding===true&&!nativeIds.has(entry.id))fail("outstanding source has no accepted arrears");
}

// Canonical prior peace terms authorize prospective native settlement. An
// unassessed payer with known macro GDP and debt uses the legacy modeled
// debt funding assumption, never a fabricated foreign Treasury account.
export function prepareNativeReparationClaims(world,fromDate){
  const treasury=world?.nationalTreasury;
  if(!treasury?.settlement)return [];
  const entries=normalizeReparations(world.reparations);
  if(!entries.length&&!treasury.settlement.reparationPeriods?.length)return [];
  if(!isCanonicalGameDate(fromDate))fail("invalid accepted opening date");
  assertNativeReparationWorld(world);
  const resolve=resolver(world),accounts=accountIndex(treasury,resolve);
  const history=new Map(recordedReparationClaims(treasury).map(c=>[c.id,c]));
  const claims=[],externalNames=new Map();
  const agreementSources=(treasury.settlement.agreementBoundaries??[]).flatMap(b=>b.occurrences);
  for(const c of [...history.values(),...agreementSources])if(c.externalPayer!==undefined){
    const k=key(resolve,c.externalPayer),old=externalNames.get(k);
    if(old&&old!==c.externalPayer)fail("ambiguous modeled payer identity");
    externalNames.set(k,c.externalPayer);
  }
  for(const entry of entries){
    const prior=history.get(entry.id),payer=accounts.get(key(resolve,entry.payer)),receiver=accounts.get(key(resolve,entry.receiver));
    if(!payer&&!receiver){
      if(prior||entry.cashOutstanding)fail("native obligation lost its sourced account");
      continue;
    }
    const payerSheet=world.countryStats?.[sheetKey(world,resolve,entry.payer)]?.economy;
    const modeled=!payer;
    const known=typeof payerSheet?.gdp==="number"&&Number.isFinite(payerSheet.gdp)&&payerSheet.gdp>0
      &&typeof payerSheet.publicDebt==="number"&&Number.isFinite(payerSheet.publicDebt)&&payerSheet.publicDebt>=0&&payerSheet.publicDebt<=1000;
    if(modeled&&!known){
      if(prior)fail("modeled payer requires known opening GDP and debt");
      continue; // preserve prior legacy path for an unassessed macro sheet
    }
    if(modeled&&!externalNames.has(key(resolve,entry.payer)))externalNames.set(key(resolve,entry.payer),resolve(entry.payer));
    if(!entry.warId||!isCanonicalGameDate(entry.since)||compareGameDates(entry.since,fromDate)>0)fail("invalid canonical peace source");
    if(prior&&!outstanding(prior))fail("retired native obligation reintroduced");
    if(entry.cashOutstanding!==true&&entry.paidDays>=entry.days)fail("expired source without outstanding balance");
    if(entry.cashOutstanding===true&&(!prior||prior.elapsedDays!==prior.days||prior.arrearsMinor==="0"))fail("outstanding source has no accepted arrears");
    const source=sourceOf(entry,accounts,resolve,prior,externalNames);
    if(prior&&(prior.sourceFingerprint!==source.sourceFingerprint||prior.elapsedDays!==entry.paidDays))fail("canonical peace source or elapsed term changed");
    const gdpMinor=modeled||entry.paidDays<entry.days?gdpCents(world,resolve,entry.payer):null;
    const debt=modeled?BigInt(Math.round(payerSheet.gdp*payerSheet.publicDebt)):null;
    // Rounding of the assessed macro ratio must not exceed the supported
    // range even at the exact 1000% boundary.
    const max=modeled?BigInt(gdpMinor)*10n:null;
    claims.push({...source,elapsedDays:entry.paidDays,gdpMinor,
      arrearsMinor:prior?.arrearsMinor??"0",carry:prior?.carry??0,
      ...(modeled?{externalDebtMinor:(debt>max?max:debt).toString()}: {})});
  }
  const ids=new Set(claims.map(c=>c.id));
  for(const prior of history.values())if(outstanding(prior)&&!ids.has(prior.id))fail("outstanding canonical peace source omitted");
  return claims;
}

// Closing source verification belongs to the same unwritten transaction as
// the independent receipt replay. New peace records are left untouched;
// only opening claims advance. An expired term remains public as outstanding
// without revealing private cash or the exact amount of arrears.
export function settleNativeReparationWorld(base,after,claims,result,applyStatPatch){
  if(!claims.length)return after;
  if(!result||result.claims.length!==claims.length)fail("missing native payment result");
  const resolve=resolver(after),opening=new Map(normalizeReparations(base.reparations).map(e=>[e.id,e]));
  const current=normalizeReparations(after.reparations);
  const currentById=new Map(current.map(e=>[e.id,e]));
  const closing=new Map(result.claims.map(c=>[c.id,c]));
  const changes=new Map(),externalPaid=new Map(),externalBorrowed=new Map();
  for(const claim of claims){
    const source=opening.get(claim.id),actual=currentById.get(claim.id),next=closing.get(claim.id);
    if(!source||!actual||!next||["warId","since","days","share","paidDays","cashOutstanding"].some(k=>source[k]!==actual[k])
      ||key(resolve,source.payer)!==key(resolve,actual.payer)||key(resolve,source.receiver)!==key(resolve,actual.receiver))
      fail("canonical peace source changed during accepted time");
    if(next.sourceFingerprint!==claim.sourceFingerprint||next.elapsedDays<source.paidDays||next.elapsedDays>source.days)fail("native term progress disagrees");
    const terms={...actual};delete terms.cashOutstanding;
    // Do not keep a completed debt-free term; keep an expired unpaid one.
    changes.set(claim.id,outstanding(next)?{...terms,paidDays:next.elapsedDays,
      ...(next.elapsedDays===next.days?{cashOutstanding:true}:{})}:null);
    const amount=result.rows.filter(row=>row.id===claim.id).reduce((sum,row)=>sum+BigInt(row.paidMinor),0n);
    if(claim.externalPayer!==undefined&&amount>0n){
      const payer=sheetKey(after,resolve,actual.payer);
      if(!payer)fail("modeled payer lost its fiscal sheet");
      externalBorrowed.set(payer,(externalBorrowed.get(payer)??0n)+amount);
    }
    if(claim.externalReceiver!==undefined){
      const recipient=sheetKey(after,resolve,actual.receiver);
      if(recipient&&amount>0n)externalPaid.set(recipient,(externalPaid.get(recipient)??0n)+amount);
    }
  }
  const next={...after,reparations:current.flatMap(e=>changes.has(e.id)?(changes.get(e.id)?[changes.get(e.id)]:[]):[e]),
    countryStats:{...after.countryStats}};
  // Retain the legacy assessed-debt consequence ONLY for an untracked
  // recipient, and only from cash actually paid. Unknown GDP/debt is not
  // an invented baseline. Both sourced sides have no automatic debt effect.
  for(const [recipient,paid] of externalPaid){
    const {gdp,publicDebt}=next.countryStats[recipient]?.economy??{};
    if(typeof gdp!=="number"||!Number.isFinite(gdp)||gdp<=0||typeof publicDebt!=="number"||!Number.isFinite(publicDebt))continue;
    const ratio=Math.max(0,Math.round((publicDebt-Number(paid)/gdp)*100)/100);
    applyStatPatch(next,recipient,{economy:{publicDebt:ratio}});
  }
  for(const [payer,paid] of externalBorrowed){
    const {gdp,publicDebt}=next.countryStats[payer]?.economy??{};
    if(typeof gdp!=="number"||!Number.isFinite(gdp)||gdp<=0||typeof publicDebt!=="number"||!Number.isFinite(publicDebt))fail("modeled payer lost known GDP or debt");
    const ratio=publicDebt+Number(paid)/gdp;
    if(!Number.isFinite(ratio)||ratio>1000+1e-9)fail("modeled payer debt exceeds supported range at accepted close");
    applyStatPatch(next,payer,{economy:{publicDebt:Math.min(1000,ratio)}});
  }
  assertNativeReparationWorld(next);
  return next;
}
