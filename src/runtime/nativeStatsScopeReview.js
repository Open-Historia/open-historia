/*! Open Historia - source-reviewed territorial scope, not a second economic ledger. */
import { hasPendingNativeTerritory, normalizeStatsTerritorialMembership, normalizeTerritorialComponents } from "./countryStats.js";
import { initialStatsBackendCalibrationError } from "./statsBackendCalibration.js";

const fold = value => String(value ?? "").trim().toLowerCase();
const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const exactNames = (a,b) => same(a.map(row=>fold(row.geography)).sort(),b.map(row=>fold(row.geography)).sort());
const record = value => value && typeof value==="object" && !Array.isArray(value);
const keysOnly = (value,keys) => record(value) && Object.keys(value).every(key=>keys.includes(key));
const sourceOf = value => {
  if(typeof value!=="string" || !value.trim() || value.length>1200) throw new Error("Territorial scope review requires a nonempty source note of at most 1200 characters.");
  return value.trim();
};
export const nativeStatsMembershipOf = sheet => {
  const membership=normalizeStatsTerritorialMembership(sheet?.continuity?.territorialMembership);
  return sheet?.continuity?.territorialFingerprint && membership?.length
    && exactNames(membership,sheet.territorialComponents??[]) ? membership : null;
};

// Full legal plan includes the explicit unvalued remainder, not fictitious
// zero-valued components. This proof is deliberately separate from mere
// matching names and from the worker's bounded AI plan.
export const nativePendingTerritoryMatches = (sheet,territory) => {
  if(!hasPendingNativeTerritory(sheet)||sheet.continuity?.progressionBlocked||
    territory?.mode!=="legal"||sheet.continuity.territorialFingerprint!==territory.fingerprint)return false;
  const known=nativeStatsMembershipOf(sheet),current=normalizeStatsTerritorialMembership(territory.membership);
  if(!known?.length||!current?.length)return false;
  const ids=rows=>rows.flatMap(row=>row.regionIds).sort();
  const covered=[...ids(known),...sheet.continuity.territorialPendingRegionIds].sort();
  return new Set(covered).size===covered.length&&same(covered,ids(current))&&
    known.every(row=>same(row.regionIds,current.find(m=>fold(m.geography)===fold(row.geography))?.regionIds));
};

// Player-reviewed mappings assert identity, not economic values. They are
// admitted only on a held mapped ledger, never in a model transport.
export const normalizeNativeScopeReview = (prior,input) => {
  if(input===undefined) return undefined;
  if((!prior?.continuity?.progressionBlocked&&!hasPendingNativeTerritory(prior)) || !prior?.territorialComponents?.length ||
      !keysOnly(input,["source","membership","additions"])) throw new Error("Invalid territorial scope review.");
  const source=sourceOf(input.source);
  const known=nativeStatsMembershipOf(prior);
  let membership;
  if(input.membership!==undefined){
    if(known) throw new Error("Established territorial membership cannot be replaced by a source review.");
    membership=normalizeStatsTerritorialMembership(input.membership);
    if(!membership?.length || !exactNames(membership,prior.territorialComponents)
      || input.membership.some(row=>!keysOnly(row,["geography","regionIds"]))) throw new Error("Legacy scope review must map every existing component exactly once.");
  }else if(!known) throw new Error("Legacy scope review needs a complete previous component mapping.");
  if(membership){
    const byName=new Map(membership.map(row=>[fold(row.geography),row.regionIds]));
    membership=prior.territorialComponents.map(row=>({geography:row.geography,regionIds:byName.get(fold(row.geography))}));
  }
  if(!Array.isArray(input.additions)) throw new Error("Territorial additions must be an explicit list.");
  const existing=new Set((membership??known).flatMap(row=>row.regionIds));
  const addedIds=new Set(), additions=[];
  for(const entry of input.additions){
    if(!keysOnly(entry,["regionIds","group","population","gdpPerCapita","source"])
      || !Array.isArray(entry.regionIds) || !entry.regionIds.length
      || entry.regionIds.some(id=>typeof id!=="string" || !id || id.trim()!==id || existing.has(id) || addedIds.has(id))) {
      throw new Error("Territorial additions must identify new, nonoverlapping region IDs.");
    }
    for(const id of entry.regionIds){
      if(addedIds.has(id)) throw new Error("Territorial additions contain duplicate region IDs.");
      addedIds.add(id);
    }
    const {group,population,gdpPerCapita}=entry;
    const component={geography:"new",group,population,gdpPerCapita};
    const [normalized]=normalizeTerritorialComponents([component]);
    if(!same(component,normalized) || typeof population!=="number" || !Number.isSafeInteger(population)
      || population<0 || population>2e10 || typeof gdpPerCapita!=="number" || !Number.isFinite(gdpPerCapita)
      || gdpPerCapita<=0 || gdpPerCapita>1e18
      || (population===0 ? gdpPerCapita!==1 : Boolean(initialStatsBackendCalibrationError({population,gdp:population*gdpPerCapita})))) {
      throw new Error("Invalid new territorial component values. Use explicit population and nominal 2026 USD per capita.");
    }
    additions.push({regionIds:[...entry.regionIds].sort(),group,population,gdpPerCapita,source:sourceOf(entry.source)});
  }
  return {source,...(membership?{membership}:{}),additions};
};

// Native partition refinement: old row identity is independent of the current
// display name/owner-level grouping. A newly acquired slice must never be
// absorbed into an established row merely because it shares a base label.
// A partial old row remains partial; the reconciliation authority will refuse
// to allocate its numbers without a defensible source.
export const partitionNativeStatsRows = (rows,membership) => {
  if(!membership?.length) return rows;
  const occupied=new Set(membership.map(row=>fold(row.geography)));
  const byId=new Map(),claimed=new Set(),result=[];
  for(const base of rows)for(const region of base.regions){
    if(byId.has(region.id))throw new Error("Duplicate region identity in native territorial partition.");
    byId.set(region.id,{base,region});
  }
  const totalOf=(name,entries,fallback)=>{
    const base=entries[0]?.base;
    return base && entries.every(e=>e.base===base) && fold(name)===fold(base.baseGeography)
      ? base.total : fallback;
  };
  for(const old of membership){
    const entries=old.regionIds.map(id=>byId.get(id)).filter(Boolean);
    if(!entries.length)continue;
    for(const {region} of entries)claimed.add(region.id);
    result.push({baseGeography:old.geography,regions:entries.map(e=>e.region),
      total:totalOf(old.geography,entries,old.regionIds.length)});
  }
  for(const base of rows){
    const remaining=base.regions.filter(region=>!claimed.has(region.id));
    if(!remaining.length)continue;
    // Keep an untouched default bucket unchanged. Only a genuinely new slice
    // needs a separate stable label.
    let geography=remaining.length===1?remaining[0].name:base.baseGeography;
    if(occupied.has(fold(geography))){
      const prefix=geography;
      geography=prefix+" ["+remaining.map(r=>r.id).sort()[0]+"]";
      let n=2;while(occupied.has(fold(geography)))geography=prefix+" ["+remaining.map(r=>r.id).sort()[0]+":"+(n++)+"]";
    }
    occupied.add(fold(geography));
    result.push({baseGeography:geography,regions:remaining,total:totalOf(geography,remaining.map(region=>({base,region})),remaining.length)});
  }
  return result.sort((a,b)=>b.regions.length-a.regions.length || a.baseGeography.localeCompare(b.baseGeography));
};

// A current unheld donor may already have settled the loss. Its exact saved
// fingerprint and component coverage must match the current legal plan before
// its ledger can be excluded from a newly valued region.
export const nativeCurrentDonorScope = (sheet,territory) => {
  const membership=normalizeStatsTerritorialMembership(territory?.membership);
  if(!sheet?.territorialComponents?.length || sheet.continuity?.progressionBlocked===true
    || territory?.mode!=="legal" || !territory.fingerprint
    || sheet.continuity?.territorialFingerprint!==territory.fingerprint
    || !membership?.length || !exactNames(membership,sheet.territorialComponents)
    || !Array.isArray(territory.plan) || !exactNames(membership,territory.plan))return null;
  const known=nativeStatsMembershipOf(sheet);
  const scope=rows=>rows.map(row=>[fold(row.geography),row.regionIds]).sort((a,b)=>a[0].localeCompare(b[0]));
  if(known&&!same(scope(known),scope(membership)))return null;
  return {mode:"legal",fingerprint:territory.fingerprint,membership,
    plan:membership.map((row,index)=>({index:index+1,geography:row.geography}))};
};

export class NativeScopeReviewRequired extends Error {
  constructor(message,draft){super(message);this.name="NativeScopeReviewRequired";this.draft=draft;}
}

// Exact-name suggestions are only suggestions; the player reviews the source
// before they can become scope evidence. No fuzzy matching or economic values.
export const legacyScopeDraft = (prior,territory) => {
  const regions=territory.scopeRegions;
  if(!Array.isArray(regions)||!regions.length)throw new Error("Current rendered map is required for legacy scope review.");
  const byName=new Map();
  for(const region of regions){
    const key=fold(region.name),list=byName.get(key)??[];
    list.push(region.id);byName.set(key,list);
  }
  return {kind:"legacy",regions,membership:prior.territorialComponents.map(row=>{
    const ids=byName.get(fold(row.geography));
    return {geography:row.geography,regionIds:ids?.length===1?[...ids]:[]};
  })};
};
