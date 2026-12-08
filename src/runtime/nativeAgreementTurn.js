/*! Open Historia - native accepted Agreement payment authority. AGPL-3.0-or-later. */
import { buildOwnerAliasMap,createOwnerResolver,ownerIdentityKey } from "./ownerNames.js";
import { agreementPaymentSeriesId,normalizeAgreementPaymentOccurrence } from "./agreementPaymentSource.js";
import { fiscalAgreementProgress,appendNationalTreasuryAgreementBoundary } from "./nationalTreasurySettlement.js";
import { recordedReparationClaims,treasuryReparationAccountId } from "./treasuryReparationPeriod.js";
import { externalReparationPayerId } from "./reparationCash.js";

const fail=message=>{throw new Error("Treasury Agreements: "+message);};
const explicitGroup=name=>/^\s*group\s*:/i.test(name);
const resolver=world=>createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
const key=(resolve,name)=>ownerIdentityKey(resolve(name));
const sheetKey=(world,resolve,name)=>{
  if(explicitGroup(name))return undefined;
  const keys=Object.keys(world.countryStats??{}).filter(k=>key(resolve,k)===key(resolve,name));
  if(keys.length>1)fail("ambiguous macro owner");
  return keys[0];
};
const accountsOf=(world,resolve)=>new Map((world.nationalTreasury?.accounts??[]).map(a=>[key(resolve,a.owner),a]));
const accountFor=(accounts,resolve,name)=>explicitGroup(name)?undefined:accounts.get(key(resolve,name));
const knownBasis=(world,resolve,name)=>{
  const {gdp,publicDebt}=world.countryStats?.[sheetKey(world,resolve,name)]?.economy??{};
  if(typeof gdp!=="number"||!Number.isFinite(gdp)||gdp<=0||typeof publicDebt!=="number"
    ||!Number.isFinite(publicDebt)||publicDebt<0||publicDebt>1000)return null;
  const cents=Number.isInteger(gdp)?BigInt(gdp)*100n:
    Number.isSafeInteger(Math.round(gdp*100))?BigInt(Math.round(gdp*100)):0n;
  if(cents<=0n||cents>=10n**30n||!Number.isFinite(gdp*publicDebt))fail("modeled payer GDP/debt outside exact capacity");
  const debt=BigInt(Math.round(gdp*publicDebt));
  return {gdpMinor:cents.toString(),debtMinor:(debt>cents*10n?cents*10n:debt).toString()};
};
const namesFor=(world,resolve,progress)=>{
  const names=new Map();
  for(const claim of [...recordedReparationClaims(world.nationalTreasury),...progress.seriesHistory.values()]){
    if(claim.externalPayer===undefined)continue;
    const k=key(resolve,claim.externalPayer),prior=names.get(k);
    if(prior&&prior!==claim.externalPayer)fail("ambiguous shared modeled payer identity");
    names.set(k,claim.externalPayer);
  }
  return names;
};
const fundingFor=(world,resolve,claims)=>{
  const result=new Map();
  for(const c of claims)if(c.externalPayer!==undefined){
    const payer=externalReparationPayerId(c.externalPayer);
    if(c.payer!==payer)fail("modeled payer identity mismatch");
    if(!result.has(payer)){
      const basis=knownBasis(world,resolve,c.externalPayer);
      if(!basis)fail("existing native Agreement requires known modeled payer GDP/debt");
      result.set(payer,{payer,...basis});
    }
  }
  return [...result.values()];
};

export function prepareNativeAgreementFunding(world){
  if(!world?.nationalTreasury?.settlement?.agreementBoundaries?.length)return [];
  const progress=fiscalAgreementProgress(world.nationalTreasury);
  return fundingFor(world,resolver(world),[...progress.outstanding.values()]);
}

// Existing native lifecycle invokes the observer with its exact normalized
// occurrence. Only an affirmative native route suppresses the old proxy.
// The collector is local to a single unwritten accepted transaction.
export function createNativeAgreementCollector(base){
  const enabled=Boolean(base?.nationalTreasury?.settlement);
  const progress=enabled?fiscalAgreementProgress(base.nationalTreasury):null;
  const sources=[];
  const acceptedSources=(base?.nationalTreasury?.settlement?.agreementBoundaries??[]).flatMap(b=>b.occurrences.map(e=>e.source));
  const onPayment=(raw,world,context)=>{
    if(!enabled)return false;
    const historical=context&&acceptedSources.some(s=>s.agreementId===context.agreementId&&s.phase===context.phase&&s.effectIndex===context.effectIndex);
    if(!raw){
      if(historical)fail("native Agreement source became invalid");
      return false;
    }
    const resolve=resolver(world),accounts=accountsOf(world,resolve);
    const payer=accountFor(accounts,resolve,raw.payer),receiver=accountFor(accounts,resolve,raw.receiver);
    // Legacy effects outside the settled book must remain on their existing
    // path. An already native series may not lose its sourced endpoints.
    if(!payer&&!receiver&&!historical)return false;
    const source=normalizeAgreementPaymentOccurrence(raw);
    const prior=progress.seriesHistory.get(agreementPaymentSeriesId(source));
    if(!payer&&!receiver){
      if(prior)fail("native Agreement lost sourced endpoints");
      return false;
    }
    if(payer&&receiver&&payer===receiver)fail("Agreement counterparties coincide");
    if(!payer&&!knownBasis(world,resolve,source.payer)){
      if(prior)fail("native Agreement lost modeled payer basis");
      return false; // no unsupported cash for an unassessed foreign/group payer
    }
    sources.push(source);
    return true;
  };
  return {onPayment,sources};
}

// Paid amounts, not contractual dues, change only external macro debt
// proxies. Assessed accounts exchange actual cash without automatic debt.
export function applyNativeAgreementDebt(world,rows,applyStatPatch){
  if(!rows?.some(row=>BigInt(row.paidMinor)>0n&&(row.externalPayer||row.externalReceiver)))return world;
  const resolve=resolver(world),deltas=new Map();
  for(const row of rows){
    const amount=BigInt(row.paidMinor);
    if(!amount)continue;
    for(const [name,sign] of [[row.externalPayer,1n],[row.externalReceiver,-1n]]){
      if(!name)continue;
      const owner=sheetKey(world,resolve,name),economy=world.countryStats?.[owner]?.economy;
      if(!economy||typeof economy.gdp!=="number"||!Number.isFinite(economy.gdp)||economy.gdp<=0
        ||typeof economy.publicDebt!=="number"||!Number.isFinite(economy.publicDebt)){
        if(sign>0n)fail("modeled payer lost known closing GDP/debt");
        continue;
      }
      deltas.set(owner,(deltas.get(owner)??0n)+sign*amount);
    }
  }
  const next={...world,countryStats:{...world.countryStats}};
  for(const [owner,delta] of deltas){
    const {gdp,publicDebt}=next.countryStats[owner].economy;
    const ratio=Math.max(0,publicDebt+Number(delta)/gdp);
    if(!Number.isFinite(ratio)||ratio>1000+1e-9)fail("modeled debt exceeds supported range at accepted close");
    applyStatPatch(next,owner,{economy:{publicDebt:Math.min(1000,ratio)}});
  }
  return next;
}

export function settleNativeAgreementPayments(world,sources,date,applyStatPatch){
  if(!sources.length)return world;
  const treasury=world.nationalTreasury;
  if(!treasury?.settlement)fail("Agreement lost its accepted cash authority");
  const progress=fiscalAgreementProgress(treasury),resolve=resolver(world),accounts=accountsOf(world,resolve);
  const externalNames=new Map(),names=namesFor(world,resolve,progress),claims=[...progress.outstanding.values()];
  for(const source of sources){
    const prior=progress.seriesHistory.get(agreementPaymentSeriesId(source));
    const payer=accountFor(accounts,resolve,source.payer),receiver=accountFor(accounts,resolve,source.receiver);
    if(!payer&&!receiver)fail("Agreement lost sourced endpoints");
    if(!payer){
      const name=prior?.externalPayer??names.get(key(resolve,source.payer))??resolve(source.payer);
      if(key(resolve,name)!==key(resolve,source.payer))fail("external payer identity changed");
      names.set(key(resolve,source.payer),name);externalNames.set(source.id+"|payer",name);
      claims.push({payer:externalReparationPayerId(name),externalPayer:name});
    }
    if(!receiver){
      const name=prior?.externalReceiver??resolve(source.receiver);
      if(key(resolve,name)!==key(resolve,source.receiver))fail("external recipient identity changed");
      externalNames.set(source.id+"|receiver",name);
    }
    if(prior&&((payer?treasuryReparationAccountId(payer):externalReparationPayerId(externalNames.get(source.id+"|payer")))!==prior.payer
      ||(receiver?treasuryReparationAccountId(receiver)!==prior.receiver:prior.externalReceiver===undefined)))
      fail("native Agreement endpoint coverage changed");
  }
  const funding=fundingFor(world,resolve,claims);
  const expected=new Set(sources.map(s=>s.id));
  const settled=appendNationalTreasuryAgreementBoundary(treasury,sources,{gameDate:date,
    projectFinance:world.projectFinance,externalNames,funding,
    resolveOwner:name=>accountFor(accounts,resolve,name)?.owner??resolve(name),
    authorize:entry=>entry.occurrences.length===expected.size&&entry.occurrences.every(e=>expected.has(e.source.id))});
  return applyNativeAgreementDebt({...world,nationalTreasury:settled},settled.settlement.agreementBoundaries.at(-1).rows,applyStatPatch);
}
export function executeNativeAgreementBoundary(world,date,run,applyStatPatch){
  const collector=createNativeAgreementCollector(world);
  const next=run(collector.onPayment);
  return next?settleNativeAgreementPayments(next,collector.sources,date,applyStatPatch):next;
}
