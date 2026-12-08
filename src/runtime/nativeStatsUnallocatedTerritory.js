/*! Native unresolved territorial stocks. Never included in national aggregates. */
import { normalizeTerritorialComponents } from "./countryStats.js";
import { compareGameDates, isGameDate } from "./gameDates.js";
import { sha256HexPure } from "./sha256.js";
import { initialStatsBackendCalibrationError } from "./statsBackendCalibration.js";
import { buildOwnerAliasMap, createOwnerResolver } from "./ownerNames.js";

const record=v=>v&&typeof v==="object"&&!Array.isArray(v);
const keys=(v,expected)=>record(v)&&Object.keys(v).length===expected.length&&expected.every(k=>Object.hasOwn(v,k));
const text=v=>typeof v==="string"&&v.length>0&&v===v.trim();
const bad=()=>{throw new Error("Malformed or overlapping native unallocated territorial stock.");};

export const normalizeNativeUnallocatedTerritory = value => {
  if(!Array.isArray(value))bad();
  const ids=new Set(),rows=[];
  for(const row of value){
    if(!keys(row,["regionIds","component","heldAt","sourceOwner"])||!text(row.sourceOwner)||!isGameDate(row.heldAt)
      ||!Array.isArray(row.regionIds)||row.regionIds.length<2)bad();
    for(const id of row.regionIds){
      if(!text(id)||ids.has(id))bad();
      ids.add(id);
    }
    const c=row.component;
    if(!keys(c,["geography","group","population","gdpPerCapita"])||!Number.isSafeInteger(c.population)
      ||c.population<0||typeof c.gdpPerCapita!=="number"||!Number.isFinite(c.gdpPerCapita)||c.gdpPerCapita<=0
      ||!Number.isFinite(c.population*c.gdpPerCapita))bad();
    const [normalized]=normalizeTerritorialComponents([c]);
    if(!normalized||Object.keys(c).some(k=>c[k]!==normalized[k]))bad();
    rows.push({regionIds:[...row.regionIds].sort(),component:normalized,heldAt:row.heldAt,sourceOwner:row.sourceOwner});
  }
  return rows.sort((a,b)=>a.regionIds[0]<b.regionIds[0]?-1:a.regionIds[0]>b.regionIds[0]?1:0);
};

export const unallocatedNativeRegionIds = world => new Set(
  (world?.nativeStatsUnallocatedComponents??[]).flatMap(row=>row.regionIds)
);

// A held aggregate remains exactly once, even when an unsupported later
// lifecycle/transfer leaves old pending membership stale. Never grant a new
// aggregate or component valuation over any part of the reserved stock.
export const reservedNativeRegionsOf = (world,country) => {
  const rows=world?.nativeStatsUnallocatedComponents;
  if(!rows?.length)return [];
  const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  const owner=resolve(country);
  return rows.flatMap(row=>row.regionIds.filter(id=>resolve(
    world.regionSovereigntyOverrides?.[id]||world.regionOwnershipOverrides?.[id]||row.sourceOwner
  )===owner)).sort();
};

export const assertUnallocatedTerritoryDisjoint = (world,countryStats=world?.countryStats) => {
  const reserved=unallocatedNativeRegionIds(world);
  if(!reserved.size)return;
  for(const sheet of Object.values(countryStats??{})){
    if(sheet?.continuity?.territorialMembership?.some(row=>row.regionIds.some(id=>reserved.has(id))))bad();
  }
};

export const nativeUnallocatedWriteOptions = (world,country,patch,options={}) => {
  if(!world?.nativeStatsUnallocatedComponents?.length)return options;
  const reserved=unallocatedNativeRegionIds(world);
  for(const continuity of [patch?.continuity,options.continuity]){
    if(Array.isArray(continuity?.territorialMembership)&&continuity.territorialMembership.some(row=>
      Array.isArray(row?.regionIds)&&row.regionIds.some(id=>reserved.has(id))))bad();
  }
  const own=reservedNativeRegionsOf(world,country);
  if(!own.length)return options;
  if(options.nativeTerritorialCompletion||options.replaceComponents)
    throw new Error("Native unallocated territorial stock must be resolved before geographic replacement.");
  const prior=world.countryStats?.[country];
  const proven=prior?.continuity?.progressionBlocked!==true&&own.every(id=>prior?.continuity?.territorialPendingRegionIds?.includes(id));
  return {...options,protectUnallocatedTerritory:true,
    allowAssessedTerritorialStockChange:proven&&options.allowAssessedTerritorialStockChange===true};
};

// Bounded model opportunity, not a limit on the native geographic ledger.
export const MAX_NATIVE_ALLOCATION_REGIONS=12;
const MAX_ALLOCATION_RECEIPTS=64;
const cents=value=>{
  if(typeof value!=="number"||!Number.isFinite(value)||value<=0)return null;
  const n=Math.round(value*100);
  return Number.isSafeInteger(n)&&value===n/100?BigInt(n):null;
};
const exactStockTotals=component=>{
  const pc=cents(component.gdpPerCapita);
  if(pc===null||!Number.isSafeInteger(component.population)||component.population<0)return null;
  const population=BigInt(component.population);
  return {population,gdp:population*pc};
};

// The source stock and the proposed rows must be exactly representable at
// canonical component precision. Do not repair missing shares by scaling.
export const readConservedStockParts=(stock,parts,{owners=false}={})=>{
  const total=exactStockTotals(stock.component);
  if(!total||!Array.isArray(parts)||parts.length!==stock.regionIds.length||parts.length>MAX_NATIVE_ALLOCATION_REGIONS)return null;
  const expected=new Set(stock.regionIds),out=[];
  let population=0n,gdp=0n;
  for(const part of parts){
    if(!keys(part,["regionId","population","gdpPerCapita","source",...(owners?["owner"]:[])])
      ||!expected.delete(part.regionId)||!text(part.source)||part.source.length>300||(owners&&!text(part.owner)))return null;
    const amounts=exactStockTotals(part);
    if(!amounts||(amounts.population===0n&&part.gdpPerCapita!==stock.component.gdpPerCapita))return null;
    population+=amounts.population;gdp+=amounts.gdp;
    out.push({regionId:part.regionId,population:part.population,gdpPerCapita:part.gdpPerCapita,source:part.source,
      ...(owners?{owner:part.owner}:{})});
  }
  if(expected.size||population!==total.population||gdp!==total.gdp)return null;
  return out.sort((a,b)=>a.regionId<b.regionId?-1:a.regionId>b.regionId?1:0);
};

const receiptBody=(stock,parts,date,round)=>({kind:"estimated-conserved-allocation",date,round,stock,parts});
export const nativeStockAllocationReceipt=({stock,parts,date,round})=>{
  const [canonical]=normalizeNativeUnallocatedTerritory([stock]);
  const allocated=readConservedStockParts(canonical,parts,{owners:true});
  if(!allocated||!isGameDate(date)||compareGameDates(canonical.heldAt,date)>0||!Number.isSafeInteger(round)||round<0)bad();
  const body=receiptBody(canonical,allocated,date,round);
  return {...body,digest:sha256HexPure(JSON.stringify(body))};
};

// Historical audit receipts have no current valuation authority. Retain the
// bounded complete batches, never an incomplete or silently truncated row.
export const normalizeNativeStatsAllocationHistory=value=>{
  if(!Array.isArray(value)||value.length>MAX_ALLOCATION_RECEIPTS)bad();
  const seen=new Set();
  return value.map(row=>{
    const conserved=row?.kind==="estimated-conserved-allocation";
    if(conserved?!keys(row,["kind","date","round","stock","parts","digest"]):
      row?.kind!=="estimated-new-territorial-reading"||!keys(row,["kind","date","round","country","parts","digest"]))bad();
    const canonical=conserved?nativeStockAllocationReceipt(row):nativePendingValuationReceipt(row);
    if(row.digest!==canonical.digest||seen.has(row.digest))bad();
    seen.add(row.digest);
    return canonical;
  });
};
export const appendNativeStockAllocationReceipt=(history,receipt)=>{
  const prior=normalizeNativeStatsAllocationHistory(history??[]);
  if(prior.some(row=>row.digest===receipt.digest))bad();
  return [...prior,receipt].slice(-MAX_ALLOCATION_RECEIPTS);
};

// Genuine new readings have no conserved source stock. Apply the same
// initial-backend scale guard used by authored/reviewed additions; require
// exact component precision and explicit group, rather than a whole GDP.
export const readNewNativeTerritorialParts=(parts,regionIds)=>{
  if(!Array.isArray(parts)||!parts.length||parts.length>MAX_NATIVE_ALLOCATION_REGIONS||
    !Array.isArray(regionIds)||parts.length!==regionIds.length)return null;
  const expected=new Set(regionIds),out=[];
  for(const part of parts){
    if(!keys(part,["regionId","group","population","gdpPerCapita","source"])||!text(part.regionId)
      ||!expected.delete(part.regionId)||!text(part.source)||part.source.length>300||
      !Number.isSafeInteger(part.population)||part.population<0||part.population>2e10||cents(part.gdpPerCapita)===null)return null;
    const c={geography:"new",group:part.group,population:part.population,gdpPerCapita:part.gdpPerCapita};
    const [normalized]=normalizeTerritorialComponents([c]);
    if(!normalized||Object.keys(c).some(k=>c[k]!==normalized[k])||
      (c.population===0?c.gdpPerCapita!==1:Boolean(initialStatsBackendCalibrationError({population:c.population,gdp:c.population*c.gdpPerCapita}))))return null;
    out.push({regionId:part.regionId,group:c.group,population:c.population,gdpPerCapita:c.gdpPerCapita,source:part.source});
  }
  return expected.size?null:out.sort((a,b)=>a.regionId<b.regionId?-1:a.regionId>b.regionId?1:0);
};

export const nativePendingValuationReceipt=({country,parts,date,round})=>{
  const canonical=readNewNativeTerritorialParts(parts,Array.isArray(parts)?parts.map(p=>p?.regionId):null);
  if(!canonical||!text(country)||!isGameDate(date)||!Number.isSafeInteger(round)||round<0)bad();
  const body={kind:"estimated-new-territorial-reading",date,round,country,parts:canonical};
  return {...body,digest:sha256HexPure(JSON.stringify(body))};
};
