/*! Autonomous, exact whole-component legal transfers. No estimates or state writes. */
import { aggregateTerritorialEconomy, appendCountryStatHistorySample, normalizeCountryStatSheet } from "./countryStats.js";
import { nativeStatsMembershipOf, partitionNativeStatsRows } from "./nativeStatsScopeReview.js";
import { nativeStatsRegionIdentity, nativeStatsTerritorialFingerprint, nativeStatsTerritorialFingerprintMatches } from "./nativeStatsTerritoryIdentity.js";
import { buildOwnerAliasMap, createOwnerResolver, isDissolvedPolity } from "./ownerNames.js";
import { compareGameDates, isGameDate } from "./gameDates.js";
import { appendNativeStockAllocationReceipt, assertUnallocatedTerritoryDisjoint, MAX_NATIVE_ALLOCATION_REGIONS, nativeStockAllocationReceipt, normalizeNativeUnallocatedTerritory, readConservedStockParts, nativePendingValuationReceipt, readNewNativeTerritorialParts, unallocatedNativeRegionIds } from "./nativeStatsUnallocatedTerritory.js";
import { refreshFinanceDebtRatios } from "./projectFinanceWorld.js";
import { sha256HexPure } from "./sha256.js";

const fold=value=>String(value??"").trim().toLowerCase();
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const names=rows=>rows.map(row=>fold(row.geography)).sort();
const ids=rows=>rows.flatMap(row=>row.regionIds).sort();
const asArray=v=>Array.isArray(v)?v:[];
const membershipOf=rows=>rows.map(row=>({geography:row.baseGeography,regionIds:row.regions.map(r=>r.id).sort()}));

// Same map partition as the assessment kernel, without its AI context or
// de-facto qualification. Only a proven LEGAL baseline enters this path.
const mapScope=(catalog,before,after,resolveOwner)=>{
  const byId=new Map(),totals=new Map(),beforeByOwner=new Map(),afterByOwner=new Map();
  const add=(byOwner,owner,region)=>{
    if(!owner)return;
    if(!byOwner.has(owner))byOwner.set(owner,new Map());
    const rows=byOwner.get(owner),key=region.baseGeography;
    if(!rows.has(key))rows.set(key,[]);
    rows.get(key).push(region);
  };
  const title=(world,r)=>resolveOwner(world.regionSovereigntyOverrides?.[r.id]||world.regionOwnershipOverrides?.[r.id]||r.baseOwner);
  for(const raw of catalog){
    const r=nativeStatsRegionIdentity(raw);
    if(!r||byId.has(r.id))return null;
    const from=title(before,r),to=title(after,r);
    byId.set(r.id,{...r,baseOwner:resolveOwner(r.baseOwner),from,to});
    totals.set(r.baseGeography,(totals.get(r.baseGeography)??0)+1);
    add(beforeByOwner,from,r);add(afterByOwner,to,r);
  }
  const plan=(byOwner,code,membership)=>{
    const rows=[...(byOwner.get(code)??[])].map(([baseGeography,regions])=>({baseGeography,regions,total:totals.get(baseGeography)}))
      .sort((a,b)=>b.regions.length-a.regions.length||a.baseGeography.localeCompare(b.baseGeography));
    return partitionNativeStatsRows(rows,membership);
  };
  return {byId,prior:(code,m)=>plan(beforeByOwner,code,m),current:(code,m)=>plan(afterByOwner,code,m)};
};

const prove=(sheet,scope,code,{allowHeld=false}={})=>{
  if(!sheet||sheet.territorialScope==="nonterritorial"||(!allowHeld&&sheet.continuity?.progressionBlocked===true)||
    !aggregateTerritorialEconomy(sheet.territorialComponents))return null;
  const known=nativeStatsMembershipOf(sheet);
  // A malformed explicit scope is not legacy missing evidence.
  if(!known&&Object.hasOwn(sheet.continuity??{},"territorialMembership"))return null;
  const rows=scope.prior(code,known),membership=membershipOf(rows);
  if(!rows.length||!nativeStatsTerritorialFingerprintMatches(rows,sheet.continuity?.territorialFingerprint))return null;
  const pending=sheet.continuity?.territorialPendingRegionIds??[];
  const assessed=known??membership;
  const represented=[...ids(assessed),...pending].sort();
  if(!same(names(assessed),names(sheet.territorialComponents))||
    !same(represented,ids(membership))||new Set(represented).size!==represented.length)return null;
  // Verify exact per-component membership, not merely the union.
  if(known&&known.some(row=>!same(row.regionIds,membership.find(m=>fold(m.geography)===fold(row.geography))?.regionIds)))return null;
  return {membership:assessed,pending};
};

const connectedGroups=transfers=>{
  const edges=new Map();
  for(const {from,to} of transfers){
    if(!edges.has(from))edges.set(from,new Set());
    if(!edges.has(to))edges.set(to,new Set());
    edges.get(from).add(to);edges.get(to).add(from);
  }
  const seen=new Set(),groups=[];
  for(const code of edges.keys()){
    if(seen.has(code))continue;
    const group=new Set([code]);seen.add(code);
    for(const member of group)for(const peer of edges.get(member))if(!seen.has(peer)){seen.add(peer);group.add(peer);}
    groups.push(group);
  }
  return groups;
};

// Include even held and third-party mapped claims. A conflicting identity
// cannot become current simply because one of the ledgers is paused.
const scopeClaims=world=>{
  const claims=new Map();
  for(const [code,sheet] of Object.entries(world.countryStats??{})){
    const covered=[...ids(asArray(nativeStatsMembershipOf(sheet))),...asArray(sheet?.continuity?.territorialPendingRegionIds)];
    for(const id of covered){
      if(!claims.has(id))claims.set(id,new Set());
      claims.get(id).add(code);
    }
  }
  return claims;
};

export const planAutomaticHeldTerritoryRecovery=({world,regionCatalog,date,resolveOwner}={})=>{
  const candidates=Object.entries(world?.countryStats??{}).filter(([,sheet])=>
    sheet?.continuity?.progressionBlocked===true&&sheet.continuity.territorialFingerprint);
  if(!candidates.length||!asArray(regionCatalog).length||!isGameDate(date))return {};
  const scope=mapScope(regionCatalog,world,world,resolveOwner);
  if(!scope)return {};
  const claims=scopeClaims(world),reserved=unallocatedNativeRegionIds(world),updates={};
  for(const [code,sheet] of candidates){
    if(isDissolvedPolity(world,code)||[sheet.continuity.lastProgressedDate,sheet.continuity.assessedDate]
      .some(cursor=>cursor&&(!isGameDate(cursor)||compareGameDates(cursor,date)>0)))continue;
    const proof=prove(sheet,scope,code,{allowHeld:true});
    if(!proof||ids(proof.membership).some(id=>reserved.has(id))||[...ids(proof.membership),...proof.pending].some(id=>
      [...(claims.get(id)??[])].some(claim=>claim!==code)))continue;
    // Do not catch up intervals whose historical geography and rates cannot
    // be reconstructed. Resume on the accepted turn's actual opening date.
    const next=normalizeCountryStatSheet({...sheet,continuity:{...sheet.continuity,
      territorialMembership:proof.membership,progressionBlocked:false,lastProgressedDate:date}});
    if(next&&!next.continuity?.progressionBlocked)updates[code]=next;
  }
  return updates;
};

const unvalued=sheet=>!sheet?.territorialComponents?.length
  && sheet?.population?.total===undefined && sheet?.economy?.gdp===undefined
  && sheet?.population?.coreIntegrated===undefined && sheet?.population?.otherTerritories===undefined
  && sheet?.territorialScope!=="nonterritorial" && sheet?.continuity?.progressionBlocked!==true;

// Whole known components move once. A genuinely unvalued acquisition has
// identity only. A partial cut of a valued component still requires evidence
// to divide its numbers; do not silently allocate an arbitrary share.
export const planAutomaticTerritorialTransfers=({before,after,transfers,regionCatalog,date,resolveOwner}={})=>{
  if(!asArray(regionCatalog).length||!asArray(transfers).length)return [];
  const scope=mapScope(regionCatalog,before,after,resolveOwner);
  if(!scope)return [];
  const result=[];
  const observed=new Map();
  for(const transfer of transfers){
    if(!transfer.from||!transfer.to||observed.has(transfer.regionId))return [];
    observed.set(transfer.regionId,transfer);
  }
  const claims=scopeClaims(before);
  let unallocated=normalizeNativeUnallocatedTerritory(before.nativeStatsUnallocatedComponents??[]);
  for(const group of connectedGroups(transfers)){
    const partitions=new Map(),entries=[],pendingEntries=[],unknown=new Set(),newlyUnallocated=[];
    const reservedIds=new Set(unallocated.flatMap(row=>row.regionIds));
    const moves=transfers.filter(t=>group.has(t.from));
    const validMove=(id,code,owner)=>{
      const region=scope.byId.get(id),change=observed.get(id);
      return region&&region.from===code&&group.has(owner)&&
        ![...(claims.get(id)??[])].some(claim=>claim!==code)&&
        (owner===code||change?.from===code&&change.to===owner);
    };
    let valid=true;
    for(const code of group){
      const prior=before.countryStats?.[code],live=after.countryStats?.[code];
      if(isDissolvedPolity(after,code)){valid=false;break;}
      // For a donor without any quantitative baseline, only a region whose
      // baked title is still its prior legal owner is provably a new gap.
      // Do not assume that a missing current owner ledger cancels a previous
      // donor's potentially still-accounted economy. A native unallocated
      // reservation is independent proof that its full stock is still held
      // exactly once, even if an intermediate owner has no national sheet.
      if(unvalued(prior)&&unvalued(live?{...live,continuity:prior?.continuity}:live)){
        unknown.add(code);
        for(const t of moves.filter(t=>t.from===code)){
          const region=scope.byId.get(t.regionId);
          if(!validMove(t.regionId,code,t.to)||(region.baseOwner!==code&&!reservedIds.has(t.regionId))){valid=false;break;}
          pendingEntries.push({id:t.regionId,code,owner:t.to});
        }
        if(!valid)break;
        continue;
      }
      if(!live||!same(prior?.territorialComponents,live.territorialComponents)){valid=false;break;}
      const proof=prove(prior,scope,code);
      if(!proof){valid=false;break;}
      partitions.set(code,[]);
      for(const id of proof.pending){
        const owner=scope.byId.get(id)?.to;
        if(!validMove(id,code,owner)){valid=false;break;}
        pendingEntries.push({id,code,owner});
      }
      if(!valid)break;
      for(const m of proof.membership){
        const component=prior.territorialComponents.find(r=>fold(r.geography)===fold(m.geography));
        const owners=new Set(m.regionIds.map(id=>scope.byId.get(id)?.to));
        if(m.regionIds.some(id=>!validMove(id,code,scope.byId.get(id)?.to))){valid=false;break;}
        if(owners.size!==1){
          // This is a known aggregate but its individual geographic shares
          // are not known. Preserve the whole reading once, outside BOTH
          // national totals. Pending identities remain legal, not numeric.
          newlyUnallocated.push({regionIds:m.regionIds,component,heldAt:date,sourceOwner:code});
          for(const id of m.regionIds)pendingEntries.push({id,code,owner:scope.byId.get(id).to});
          continue;
        }
        const [owner]=owners;
        if(unknown.has(owner)){valid=false;break;}
        entries.push({code,owner,m,component,semantic:prior.continuity?.semanticSplitComponents?.find(r=>fold(r.geography)===fold(m.geography))});
      }
      if(!valid)break;
    }
    if(!valid)continue;
    if(entries.some(e=>!partitions.has(e.owner))||newlyUnallocated.some(row=>
      row.regionIds.some(id=>!partitions.has(scope.byId.get(id)?.to))))continue;
    // A previously unresolved component can rejoin without dividing it.
    // Every region must be represented by an admitted pending identity
    // in this transaction. Never restore only a fraction of a held stock.
    const rejoined=new Set();
    for(const held of unallocated){
      const owners=new Set(held.regionIds.map(id=>scope.byId.get(id)?.to));
      if(owners.size!==1)continue;
      const [owner]=owners;
      if(!partitions.has(owner)||!held.regionIds.every(id=>pendingEntries.some(e=>e.id===id&&e.owner===owner)))continue;
      const sourceCode=pendingEntries.find(e=>e.id===held.regionIds[0]).code;
      // Preserve source row and stable identity, subject to normal collision
      // handling. Dates of held growth are deliberately not backfilled.
      entries.push({code:sourceCode,owner,m:{geography:held.component.geography,regionIds:held.regionIds},component:held.component});
      rejoined.add(held);
    }
    if(moves.some(t=>!entries.some(e=>e.code===t.from&&e.owner===t.to&&e.m.regionIds.includes(t.regionId))
      &&!pendingEntries.some(e=>e.id===t.regionId&&e.code===t.from&&e.owner===t.to)))continue;
    const restoredIds=new Set([...rejoined].flatMap(row=>row.regionIds));
    // Keep existing labels before moved ones. A collision is a distinct
    // accounting row, never an instruction to merge unlike components.
    entries.sort((a,b)=>Number(a.code!==a.owner)-Number(b.code!==b.owner));
    for(const entry of entries){
      const bucket=partitions.get(entry.owner),taken=new Set(bucket.map(e=>fold(e.component.geography)));
      let geography=entry.component.geography;
      if(taken.has(fold(geography))){
        const prefix=geography+" ["+entry.m.regionIds[0]+"]";
        geography=prefix;let i=2;
        while(taken.has(fold(geography)))geography=prefix+" "+i++;
      }
      bucket.push({...entry,component:{...entry.component,geography},m:{geography,regionIds:entry.m.regionIds}});
    }
    const updates={};
    for(const [code,bucket] of partitions){
      const live=after.countryStats[code],membership=bucket.map(e=>e.m),components=bucket.map(e=>e.component);
      const planned=scope.current(code,membership),plannedMembership=membershipOf(planned);
      const pending=pendingEntries.filter(e=>e.owner===code&&!restoredIds.has(e.id)).map(e=>e.id).sort();
      const accounted=[...ids(membership),...pending].sort();
      if(!aggregateTerritorialEconomy(components)||!same(accounted,ids(plannedMembership))||
        new Set(accounted).size!==accounted.length||
        membership.some(m=>!same(m.regionIds,plannedMembership.find(row=>fold(row.geography)===fold(m.geography))?.regionIds))){
        valid=false;break;
      }
      const byName=new Map(components.map(r=>[fold(r.geography),r]));
      const assessedMembership=plannedMembership.filter(row=>byName.has(fold(row.geography)));
      const economy={...live.economy};
      for(const key of ["gdp","gdpPerCapita","coreGdpPerCapita","otherGdpPerCapita"])delete economy[key];
      const { populationRemainder: _pRem, gdpRemainder: _gRem, ...liveContinuity } = live.continuity ?? {};
      const next=normalizeCountryStatSheet({...live,economy,territorialComponents:assessedMembership.map(row=>byName.get(fold(row.geography))),
        continuity:{...liveContinuity,territorialMembership:assessedMembership,
          ...(pending.length||live.continuity?.territorialPendingRegionIds!==undefined?{territorialPendingRegionIds:pending}:{}),
          territorialFingerprint:nativeStatsTerritorialFingerprint(planned),
          progressionBlocked:false,lastProgressedDate:date,
          semanticSplitComponents:bucket.filter(e=>e.semantic).map(e=>({...e.semantic,geography:e.component.geography}))}});
      if(!next||next.continuity?.progressionBlocked||!same(next.continuity?.territorialMembership,assessedMembership)){
        valid=false;break;
      }
      updates[code]=next;
    }
    if(valid){
      for(const code of unknown){
        const prior=before.countryStats?.[code],live=after.countryStats?.[code];
        if(!live||!prior||!live.continuity?.progressionBlocked)continue;
        const next={...live};
        if(prior.continuity)next.continuity={...live.continuity,progressionBlocked:prior.continuity.progressionBlocked};
        else {
          next.continuity={...live.continuity};
          delete next.continuity.progressionBlocked;
        }
        updates[code]=normalizeCountryStatSheet(next);
      }
      unallocated=normalizeNativeUnallocatedTerritory([...unallocated.filter(row=>!rejoined.has(row)),...newlyUnallocated]);
      result.push({updates,...(unallocated.length||before.nativeStatsUnallocatedComponents!==undefined||newlyUnallocated.length||rejoined.size
        ?{unallocatedComponents:unallocated}:{})});
    }
  }
  return result;
};

// This basis is native and immutable across the existing assessment request.
// Include the quantitative stock and current coverage, but not unrelated
// ordinary assessment metadata that can legitimately change in that response.
export const buildNativeStockAllocationBasis=({world,regionCatalog,date,round,countries,stockKey,afterStockKey}={})=>{
  if(!world?.nativeStatsUnallocatedComponents?.length||!asArray(regionCatalog).length||!asArray(countries).length
    ||!isGameDate(date)||!Number.isSafeInteger(round)||round<0)return null;
  assertUnallocatedTerritoryDisjoint(world);
  const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const scope=mapScope(regionCatalog,world,world,resolve);
  if(!scope)return null;
  const claims=scopeClaims(world),stocks=normalizeNativeUnallocatedTerritory(world.nativeStatsUnallocatedComponents);
  const last=stockKey===undefined?stocks.findIndex(stock=>stock.regionIds[0]===afterStockKey):-1;
  const ordered=last<0?stocks:[...stocks.slice(last+1),...stocks.slice(0,last+1)];
  for(const stock of ordered){
    if(stockKey!==undefined&&stock.regionIds[0]!==stockKey)continue;
    if(stock.regionIds.length>MAX_NATIVE_ALLOCATION_REGIONS||compareGameDates(stock.heldAt,date)>0)continue;
    const regions=stock.regionIds.map(regionId=>{
      const r=scope.byId.get(regionId);
      return r?{regionId,name:r.name,owner:r.from}:null;
    });
    if(regions.some(r=>!r?.owner)||!regions.some(r=>countries.includes(r.owner)))continue;
    const owners=[];
    for(const code of [...new Set(regions.map(r=>r.owner))].sort()){
      const sheet=world.countryStats?.[code],proof=prove(sheet,scope,code);
      if(!proof||isDissolvedPolity(world,code)||!regions.filter(r=>r.owner===code).every(r=>
        proof.pending.includes(r.regionId)&&claims.get(r.regionId)?.size===1&&claims.get(r.regionId).has(code)))break;
      const cursor=sheet.continuity?.lastProgressedDate,assessed=sheet.continuity?.assessedDate;
      if(!isGameDate(cursor)||compareGameDates(cursor,date)>0||(assessed&&(!isGameDate(assessed)||compareGameDates(assessed,date)>0))
        ||(cursor!==date&&(sheet.economy?.gdpGrowth!==undefined||sheet.population?.annualGrowthRate!==undefined)))break;
      owners.push({code,membership:proof.membership,pending:proof.pending,components:sheet.territorialComponents,
        fingerprint:sheet.continuity.territorialFingerprint,cursor,
        populationRemainder:sheet.continuity.populationRemainder??null,gdpRemainder:sheet.continuity.gdpRemainder??null});
    }
    if(owners.length!==new Set(regions.map(r=>r.owner)).size)continue;
    // At most one stock per already authorized batch. Larger stocks keep
    // their existing hold until a bounded allocation route supports them.
    return structuredClone({stockKey:stock.regionIds[0],stock,regions,owners,date,round});
  }
  return null;
};

const installNativeTerritorialReadings=({world,scope,owner,own,regionById,date})=>{
  const {code,membership:priorMembership,pending:priorPending,components:priorComponents}=owner;
    const sheet=world.countryStats[code],membership=[...priorMembership],components=[...priorComponents];
    const taken=new Set(names(components));
    for(const part of own){
      const base=regionById.get(part.regionId).name;
      let geography=base;
      if(taken.has(fold(geography))){
        const prefix=base+" ["+part.regionId+"]";
        geography=prefix;let i=2;
        while(taken.has(fold(geography)))geography=prefix+" "+i++;
      }
      taken.add(fold(geography));
      membership.push({geography,regionIds:[part.regionId]});
      components.push({geography,group:part.group,population:part.population,gdpPerCapita:part.gdpPerCapita});
    }
    const resolved=new Set(own.map(p=>p.regionId)),pending=priorPending.filter(id=>!resolved.has(id));
    const planned=scope.current(code,membership),plannedMembership=membershipOf(planned);
    const accounted=[...ids(membership),...pending].sort();
    if(new Set(accounted).size!==accounted.length||!same(accounted,ids(plannedMembership))||
      membership.some(m=>!same(m.regionIds,plannedMembership.find(row=>fold(row.geography)===fold(m.geography))?.regionIds)))return null;
    const byName=new Map(components.map(r=>[fold(r.geography),r]));
    const assessedMembership=plannedMembership.filter(row=>byName.has(fold(row.geography)));
    const economy={...sheet.economy};
    for(const key of ["gdp","gdpPerCapita","coreGdpPerCapita","otherGdpPerCapita"])delete economy[key];
    const { populationRemainder: _pRem, gdpRemainder: _gRem, ...sheetContinuity } = sheet.continuity ?? {};
    const next=normalizeCountryStatSheet({...sheet,economy,territorialComponents:assessedMembership.map(row=>byName.get(fold(row.geography))),
      continuity:{...sheetContinuity,territorialMembership:assessedMembership,territorialPendingRegionIds:pending,
        territorialFingerprint:nativeStatsTerritorialFingerprint(planned),progressionBlocked:false,lastProgressedDate:date}});
    if(!next||next.continuity?.progressionBlocked||!same(next.continuity?.territorialMembership,assessedMembership)
      ||!same(next.territorialComponents,assessedMembership.map(row=>byName.get(fold(row.geography)))))return null;
  return next;
};

export const applyNativeStockAllocation=({world,regionCatalog,date,round,countries,basis,proposal}={})=>{
  if(!basis||!proposal||typeof proposal!=="object"||Array.isArray(proposal)
    ||Object.keys(proposal).length!==2||proposal.stockKey!==basis.stockKey||!Object.hasOwn(proposal,"parts"))return null;
  const current=buildNativeStockAllocationBasis({world,regionCatalog,date,round,countries,stockKey:basis.stockKey});
  if(!current||!same(current,basis))return null;
  const parts=readConservedStockParts(current.stock,proposal.parts);
  if(!parts)return null;
  const regionById=new Map(current.regions.map(r=>[r.regionId,r]));
  const assigned=parts.map(part=>({...part,owner:regionById.get(part.regionId).owner}));
  const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const scope=mapScope(regionCatalog,world,world,resolve);
  if(!scope)return null;
  const countryStats={...world.countryStats};
  for(const owner of current.owners){
    const own=assigned.filter(part=>part.owner===owner.code).map(part=>({...part,group:current.stock.component.group}));
    const next=installNativeTerritorialReadings({world,scope,owner,own,regionById,date});
    if(!next)return null;
    countryStats[owner.code]=next;
  }
  const receipt=nativeStockAllocationReceipt({stock:current.stock,parts:assigned,date,round});
  const next={...world,countryStats,
    nativeStatsUnallocatedComponents:world.nativeStatsUnallocatedComponents.filter(row=>row.regionIds[0]!==current.stockKey),
    nativeStatsAllocationHistory:appendNativeStockAllocationReceipt(world.nativeStatsAllocationHistory,receipt)};
  assertUnallocatedTerritoryDisjoint(next);
  refreshFinanceDebtRatios(next);
  for(const {code} of current.owners)next.countryStatsHistory=appendCountryStatHistorySample(next.countryStatsHistory,code,next.countryStats[code],{date,round});
  return next;
};

// Pending IDs are issued by the native transfer planner, not by the model.
// A current exact legal proof and the absence of ANY competing mapped claim
// are required. Reserved identities are never new readings.
export const buildNativePendingValuationBasis=({world,regionCatalog,date,round,countries,country}={})=>{
  if(!asArray(regionCatalog).length||!asArray(countries).length||!isGameDate(date)||!Number.isSafeInteger(round)||round<0)return null;
  if(!countries.some(code=>world?.countryStats?.[code]?.continuity?.territorialPendingRegionIds?.length))return null;
  assertUnallocatedTerritoryDisjoint(world);
  const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const scope=mapScope(regionCatalog,world,world,resolve);
  if(!scope)return null;
  const reserved=unallocatedNativeRegionIds(world),claims=scopeClaims(world);
  const mappedClaims=new Set(Object.entries(world.countryStats??{}).flatMap(([code,sheet])=>
    asArray(sheet?.continuity?.territorialMembership).flatMap(row=>asArray(row?.regionIds).map(id=>JSON.stringify([code,id])))));
  for(const code of countries){
    if(country!==undefined&&code!==country)continue;
    const sheet=world.countryStats?.[code],proof=prove(sheet,scope,code);
    if(!proof||!proof.pending.length||isDissolvedPolity(world,code))continue;
    const cursor=sheet.continuity?.lastProgressedDate,assessed=sheet.continuity?.assessedDate;
    if(!isGameDate(cursor)||compareGameDates(cursor,date)>0||(assessed&&(!isGameDate(assessed)||compareGameDates(assessed,date)>0))
      ||(cursor!==date&&(sheet.economy?.gdpGrowth!==undefined||sheet.population?.annualGrowthRate!==undefined)))continue;
    const regions=proof.pending.filter(id=>{
      const r=scope.byId.get(id);
      if(!r||r.from!==code||reserved.has(id)||claims.get(id)?.size!==1||!claims.get(id).has(code))return false;
      if(Object.keys(world.countryStats??{}).some(other=>other!==code&&mappedClaims.has(JSON.stringify([other,id]))))return false;
      // A baked donor that later acquired a whole-country estimate without
      // exact exclusion proof cannot safely be assumed to exclude this ID.
      const donor=r.baseOwner,prior=world.countryStats?.[donor];
      if(donor&&donor!==code&&!unvalued(prior)){
        const donorProof=prove(prior,scope,donor);
        if(!donorProof||ids(donorProof.membership).includes(id)||donorProof.pending.includes(id))return false;
      }
      return true;
    }).slice(0,MAX_NATIVE_ALLOCATION_REGIONS).map(regionId=>{
      const r=scope.byId.get(regionId);
      return {regionId,name:r.name,owner:code,baseOwner:r.baseOwner};
    });
    if(!regions.length)continue;
    const owner={code,membership:proof.membership,pending:proof.pending,components:sheet.territorialComponents,
      fingerprint:sheet.continuity.territorialFingerprint,cursor,
      populationRemainder:sheet.continuity.populationRemainder??null,gdpRemainder:sheet.continuity.gdpRemainder??null};
    return structuredClone({country:code,regions,owners:[owner],date,round});
  }
  return null;
};

export const applyNativePendingValuation=({world,regionCatalog,date,round,countries,basis,proposal}={})=>{
  if(!basis||!proposal||typeof proposal!=="object"||Array.isArray(proposal)||Object.keys(proposal).length!==2
    ||proposal.country!==basis.country||!Object.hasOwn(proposal,"parts"))return null;
  const current=buildNativePendingValuationBasis({world,regionCatalog,date,round,countries,country:basis.country});
  if(!current||!same(current,basis))return null;
  const parts=readNewNativeTerritorialParts(proposal.parts,current.regions.map(r=>r.regionId));
  if(!parts)return null;
  const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const scope=mapScope(regionCatalog,world,world,resolve);
  if(!scope)return null;
  const code=current.country;
  const sheet=installNativeTerritorialReadings({world,scope,owner:current.owners[0],own:parts,
    regionById:new Map(current.regions.map(r=>[r.regionId,r])),date});
  if(!sheet)return null;
  const receipt=nativePendingValuationReceipt({country:code,parts,date,round});
  const next={...world,countryStats:{...world.countryStats,[code]:sheet},
    nativeStatsAllocationHistory:appendNativeStockAllocationReceipt(world.nativeStatsAllocationHistory,receipt)};
  assertUnallocatedTerritoryDisjoint(next);
  refreshFinanceDebtRatios(next);
  next.countryStatsHistory=appendCountryStatHistorySample(next.countryStatsHistory,code,next.countryStats[code],{date,round});
  return next;
};

// Trusted scenario-source migration, NOT a model/name-fuzzy recovery. Caller
// must establish that both archives are revisions of the campaign's attached
// scenario. The two exact authored seeds and their full stable legal ID sets
// then establish identity. This is intentionally not an automatic fallback
// from arbitrary local files or a current-world name match.
export const recoverLegacyScenarioTerritory=({world,sourceWorld,attachedWorld,sourceCatalog,regionCatalog,country,date,round}={})=>{
  const prior=world?.countryStats?.[country],seed=sourceWorld?.countryStats?.[country],attached=attachedWorld?.countryStats?.[country];
  if(!prior?.continuity?.progressionBlocked||prior.continuity.territorialFingerprint||
    Object.hasOwn(prior.continuity,"territorialMembership")||prior.continuity.territorialPendingRegionIds?.length||
    prior.territorialScope==="nonterritorial"||!seed||!attached||!same(seed,attached)||
    !aggregateTerritorialEconomy(prior.territorialComponents)||!aggregateTerritorialEconomy(seed.territorialComponents)||
    !isGameDate(date)||!Number.isSafeInteger(round)||round<0||isDissolvedPolity(world,country)||
    !asArray(sourceCatalog).length||!asArray(regionCatalog).length)return null;
  const seedDate=seed.continuity?.assessedDate,cursor=prior.continuity.lastProgressedDate;
  if(!isGameDate(seedDate)||!isGameDate(cursor)||compareGameDates(seedDate,cursor)>0||compareGameDates(cursor,date)>0||
    (prior.continuity.assessedDate&&(!isGameDate(prior.continuity.assessedDate)||compareGameDates(prior.continuity.assessedDate,date)>0)))return null;
  const resolve=w=>createOwnerResolver(buildOwnerAliasMap(w.polityOverrides));
  const oldScope=mapScope(sourceCatalog,sourceWorld,sourceWorld,resolve(sourceWorld));
  const attachedScope=mapScope(regionCatalog,attachedWorld,attachedWorld,resolve(attachedWorld));
  const scope=mapScope(regionCatalog,world,world,resolve(world));
  if(!oldScope||!attachedScope||!scope)return null;
  const oldRegions=[...oldScope.byId.values()].filter(r=>r.from===country);
  const oldIds=oldRegions.map(r=>r.id).sort(),seedIds=[...attachedScope.byId.values()].filter(r=>r.from===country).map(r=>r.id).sort();
  if(!oldIds.length||!same(oldIds,seedIds))return null;
  const byName=new Map();
  for(const r of oldRegions){
    if(byName.has(fold(r.name)))return null;
    byName.set(fold(r.name),r.id);
  }
  const seedRows=seed.territorialComponents,rows=prior.territorialComponents;
  const signature=components=>components.map(r=>[fold(r.geography),r.group]).sort((a,b)=>a[0].localeCompare(b[0]));
  if(!same(signature(seedRows),signature(rows))||seedRows.length!==oldIds.length||
    seedRows.some(r=>!byName.has(fold(r.geography))))return null;
  const membership=rows.map(r=>({geography:r.geography,regionIds:[byName.get(fold(r.geography))]}));
  if(!same(ids(membership),oldIds)||new Set(ids(membership)).size!==oldIds.length)return null;
  // No legacy lost or divided component is inferred from a changed map.
  if(oldIds.some(id=>scope.byId.get(id)?.from!==country))return null;
  const reserved=unallocatedNativeRegionIds(world);
  const otherClaims=new Set(Object.entries(world.countryStats??{}).filter(([code])=>code!==country).flatMap(([,sheet])=>[
    ...asArray(sheet?.continuity?.territorialMembership).flatMap(r=>asArray(r?.regionIds)),
    ...asArray(sheet?.continuity?.territorialPendingRegionIds)
  ]));
  const planned=scope.current(country,membership),plannedMembership=membershipOf(planned),currentIds=ids(plannedMembership);
  if(currentIds.some(id=>reserved.has(id)||otherClaims.has(id)))return null;
  if(!membership.every(m=>same(m.regionIds,plannedMembership.find(row=>fold(row.geography)===fold(m.geography))?.regionIds)))return null;
  const known=new Set(oldIds),pending=currentIds.filter(id=>!known.has(id));
  for(const id of pending){
    const from=attachedScope.byId.get(id)?.from,old=oldScope.byId.get(id)?.from;
    const donor=resolve(world)(from);
    const explicit=resolve(world)(world.regionSovereigntyOverrides?.[id]||world.regionOwnershipOverrides?.[id]);
    if(!from||!old||resolve(world)(old)!==donor||!donor||donor===country||explicit!==country)return null;
    // A donor with an established source or current quantitative ledger
    // needs exact current exclusion proof. Missing donor totals are not
    // permission to duplicate a pre-existing source economy.
    const sheet=world.countryStats?.[donor];
    if(!unvalued(sheet)||!unvalued(attachedWorld.countryStats?.[from])||!unvalued(sourceWorld.countryStats?.[old])){
      const proof=prove(sheet,scope,donor);
      if(!proof||ids(proof.membership).includes(id)||proof.pending.includes(id))return null;
    }
  }
  const fingerprint=nativeStatsTerritorialFingerprint(planned);
  const digest=sha256HexPure(JSON.stringify({country,date,round,seed,sourceMembership:membership,attachedSeedIds:seedIds,
    currentFingerprint:fingerprint,pending}));
  const next=normalizeCountryStatSheet({...prior,continuity:{...prior.continuity,
    territorialMembership:plannedMembership.filter(m=>known.has(m.regionIds[0])),
    territorialPendingRegionIds:pending,territorialFingerprint:fingerprint,progressionBlocked:false,lastProgressedDate:date,
    territorialScopeReview:{date,round,source:"Exact authored scenario seed lineage and stable legal region identities; prospective recovery, no revaluation.",digest,additionSources:[]}}});
  if(!next||next.continuity?.progressionBlocked||!same(next.territorialComponents,prior.territorialComponents)||
    next.economy?.gdp!==prior.economy?.gdp||next.population?.total!==prior.population?.total)return null;
  const revised={...world,countryStats:{...world.countryStats,[country]:next}};
  assertUnallocatedTerritoryDisjoint(revised);
  revised.countryStatsHistory=appendCountryStatHistorySample(world.countryStatsHistory,country,next,{date,round});
  return revised;
};
