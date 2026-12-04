/*! Open Historia - exact native territorial accounting, no economic revaluation. */
import { aggregateTerritorialEconomy, normalizeCountryStatSheet, normalizeStatsTerritorialMembership, normalizeTerritorialComponents } from "./countryStats.js";
import { compareGameDates, isGameDate } from "./gameDates.js";
import { reservedNativeRegionsOf, unallocatedNativeRegionIds } from "./nativeStatsUnallocatedTerritory.js";
import { nativeStatsMembershipOf, nativeCurrentDonorScope, normalizeNativeScopeReview, legacyScopeDraft, NativeScopeReviewRequired } from "./nativeStatsScopeReview.js";

const fold = value => String(value ?? "").trim().toLowerCase();
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const byName = rows => new Map(rows.map(row => [fold(row.geography), row]));
const exactNames = (a,b) => same(a.map(row=>fold(row.geography)).sort(), b.map(row=>fold(row.geography)).sort());
const totals = rows => ({ population: rows.reduce((n,r)=>n+r.population,0), gdp: rows.reduce((n,r)=>n+r.population*r.gdpPerCapita,0) });

const provedMembership = nativeStatsMembershipOf;

// A scope-only repair never accepts model-authored amounts. Full unchanged
// source rows can be carried, removed, or merged into a same-group row if
// existing component precision can represent the result without losing GDP.
// Partial old buckets, unknown legacy membership and unvalued additions are
// deliberately unresolved; they require additional scope/source review.
export const reconcileNativeTerritory = (world,basis,prior) => {
  const territory=basis.territory;
  if (!territory || !["legal","de_facto_state"].includes(territory.mode)
    || !territory.fingerprint || !Array.isArray(territory.plan) || !territory.plan.length
    || new Set(territory.plan.map(r=>fold(r.geography))).size!==territory.plan.length) {
    throw new Error("A mapped territorial basis is required for native reconciliation.");
  }
  const old=normalizeTerritorialComponents(prior.territorialComponents);
  if (!aggregateTerritorialEconomy(old)) throw new Error("Native reconciliation requires an existing quantitative ledger.");
  const current=normalizeStatsTerritorialMembership(territory.membership);
  if (territory.membership!==undefined && (!current?.length || !exactNames(current,territory.plan))) {
    throw new Error("Current territorial membership does not match the native plan.");
  }
  const reserved=unallocatedNativeRegionIds(world);
  if(reservedNativeRegionsOf(world,basis.country).length||current?.some(row=>row.regionIds.some(id=>reserved.has(id))))
    throw new Error("Territorial reconciliation cannot replace an indivisible unallocated stock.");
  const scopeReview=normalizeNativeScopeReview(prior,basis.scopeReview);
  const previous=provedMembership(prior) ?? scopeReview?.membership;
  // A matching native fingerprint and exact component keys prove unchanged
  // scope, even for an older ledger predating membership provenance.
  if (!scopeReview && prior.continuity?.territorialFingerprint===territory.fingerprint && exactNames(old,territory.plan)
      && (!previous || !current || same(byScope(previous),byScope(current)))) {
    const names=byName(old);
    const components=territory.plan.map(row=>({...names.get(fold(row.geography)),geography:row.geography}));
    return {components,membership:current ?? previous ?? undefined,retained:old,removed:[],added:[]};
  }
  if (!previous || !current?.length) {
    const message="Territorial reconciliation needs a verified previous component mapping; the existing economic ledger is preserved.";
    if(!previous && current?.length && territory.scopeRegions?.length)throw new NativeScopeReviewRequired(message,legacyScopeDraft(prior,territory));
    throw new Error(message);
  }
  const oldByName=byName(old), liveById=new Map(), buckets=new Map();
  for(const row of current){
    const key=fold(row.geography);buckets.set(key,{row,sources:[],covered:new Set()});
    for(const id of row.regionIds)liveById.set(id,key);
  }
  const retained=[], removed=[], added=[], unresolved=[];
  const idKey=ids=>JSON.stringify([...ids].sort());
  const reviewedAdds=new Map((scopeReview?.additions??[]).map(row=>[idKey(row.regionIds),row]));
  const scopeRegions=new Map((territory.scopeRegions??[]).map(row=>[row.id,row]));
  const usedReviewedAdds=new Set();
  const transfers=new Map();
  for(const row of Array.isArray(basis.transfers)?basis.transfers:[]){
    if(row?.regionId&&row?.from&&row?.to&&row?.eventId&&isGameDate(row.date)&&compareGameDates(row.date,basis.date)<=0) transfers.set(row.regionId,row);
  }
  const afterBaseline=(transfer,sheet)=>{
    const from=sheet.continuity?.lastProgressedDate || sheet.continuity?.assessedDate;
    return transfer && isGameDate(from) && compareGameDates(transfer.date,from)>=0;
  };
  const attach=(bucket,source,ids)=>{
    if(ids.some(id=>bucket.covered.has(id)))throw new Error("Territorial reconciliation has overlapping component mapping.");
    bucket.sources.push(source);for(const id of ids)bucket.covered.add(id);
  };
  for(const row of previous){
    const source=oldByName.get(fold(row.geography));
    const keys=new Set(row.regionIds.map(id=>liveById.get(id)));
    if(keys.size===1&&keys.has(undefined)){
      if(territory.mode!=="legal" || !row.regionIds.every(id=>{
        const transfer=transfers.get(id), owner=territory.priorTitles?.[id];
        return owner && owner!==basis.country && transfer?.from===basis.country && transfer.to===owner && afterBaseline(transfer,prior);
      })) throw new Error("Territorial reconciliation has an unresolved lost component mapping; no exact legal transfer source.");
      removed.push(source);continue;
    }
    if(keys.size!==1||keys.has(undefined))throw new Error("Territorial reconciliation has an unresolved partial component mapping.");
    attach(buckets.get([...keys][0]),source,row.regionIds);retained.push(source);
  }
  // A manual source can value a genuinely unassessed addition, not a held
  // donor's economy. Current legal title comes from the native rendered map.
  const excludedDonors=new Map((basis.donorScopes??[]).map(row=>[row.country,
    nativeCurrentDonorScope(world.countryStats?.[row.country],row.territory)]));
  const otherLedgerIds=new Set(Object.entries(world.countryStats??{}).filter(([country])=>country!==basis.country)
    .flatMap(([,sheet])=>(provedMembership(sheet)??[]).flatMap(row=>row.regionIds)));
  const unassessedAddition = ids => basis.allowReviewedAdditions===true && territory.mode==="legal"
    && ids.every(id=>{
      const region=scopeRegions.get(id), transfer=transfers.get(id);
      if(!region || region.sovereign!==basis.country || (transfer && transfer.to!==basis.country))return false;
      const donors=new Set([region.baseOwner,transfer?.from].filter(name=>name&&name!==basis.country));
      for(const donor of donors){
        const sheet=world.countryStats?.[donor];
        if(sheet?.territorialComponents?.length || sheet?.population?.total>0 || sheet?.economy?.gdp>0){
          const proof=excludedDonors.get(donor);
          if(!proof||proof.membership.some(row=>row.regionIds.includes(id)))return false;
        }
      }
      // A third party's mapped ledger is also a potential double count.
      return !otherLedgerIds.has(id);
    });
  // Existing donor ledgers are still held after the transfer. Reuse an entire
  // donor component only with exact prior membership and the latest explicit
  // legal transfer source for every gained region. No prose or region weights.
  for(const bucket of buckets.values()){
    const missing=bucket.row.regionIds.filter(id=>!bucket.covered.has(id));
    if(!missing.length)continue;
    const key=idKey(missing), manual=reviewedAdds.get(key);
    const canReview=!bucket.sources.length && missing.length===bucket.row.regionIds.length && unassessedAddition(missing);
    if(manual){
      if(!canReview)throw new Error("A reviewed addition cannot replace existing or unresolved donor values.");
      const component={geography:bucket.row.geography,group:manual.group,population:manual.population,gdpPerCapita:manual.gdpPerCapita};
      attach(bucket,component,missing);
      usedReviewedAdds.add(key);
      added.push({component,regionIds:missing,source:manual.source});
      continue;
    }
    if(canReview){
      unresolved.push({geography:bucket.row.geography,regionIds:missing,names:missing.map(id=>scopeRegions.get(id).name)});
      continue;
    }
    const pending=new Set(missing);
    for(const id of missing){
      if(!pending.has(id))continue;
      const transfer=transfers.get(id), donorName=transfer?.from;
      if(territory.mode!=="legal"||!donorName||donorName===basis.country||transfer.to!==basis.country)throw new Error("Territorial reconciliation has an unresolved gained component; no exact donor reading.");
      const donor=normalizeCountryStatSheet(world.countryStats?.[donorName]);
      const donorScope=provedMembership(donor);
      const donorRow=donorScope?.find(row=>row.regionIds.includes(id));
      const source=donor?.territorialComponents?.find(row=>fold(row.geography)===fold(donorRow?.geography));
      if(!donor?.continuity?.progressionBlocked||!donorRow||!source
        || !donorRow.regionIds.every(region=>pending.has(region)&&transfers.get(region)?.from===donorName&&transfers.get(region)?.to===basis.country&&afterBaseline(transfers.get(region),donor))) {
        throw new Error("Territorial reconciliation has an unresolved gained component; no exact donor mapping.");
      }
      attach(bucket,source,donorRow.regionIds);
      for(const region of donorRow.regionIds)pending.delete(region);
      added.push({country:donorName,component:source,regionIds:donorRow.regionIds});
    }
  }
  if(usedReviewedAdds.size!==reviewedAdds.size)throw new Error("Reviewed additions must match exactly the unassessed current components.");
  if(unresolved.length)throw new NativeScopeReviewRequired("Territorial reconciliation has unresolved gained components; review only these new readings.",{
    kind:"additions",rows:unresolved,
  });
  const components=[];
  for(const {row,sources,covered} of buckets.values()){
    if(!sources.length||covered.size!==row.regionIds.length)throw new Error("Territorial reconciliation has unresolved scope.");
    if(new Set(sources.map(s=>s.group)).size!==1)throw new Error("Territorial reconciliation cannot merge different economic groups into one component.");
    const {population,gdp}=totals(sources);
    const gdpPerCapita=population?Math.round(gdp/population*100)/100:sources[0].gdpPerCapita;
    if(Math.round(population*gdpPerCapita)!==Math.round(gdp))throw new Error("Territorial reconciliation cannot conserve GDP at existing component precision.");
    components.push({geography:row.geography,group:sources[0].group,population,gdpPerCapita});
  }
  const result=aggregateTerritorialEconomy(components);
  const expected=totals([...retained,...added.map(r=>r.component)]);
  if(!result||result.population!==expected.population||Math.round(result.gdp)!==Math.round(expected.gdp))throw new Error("Territorial reconciliation cannot conserve the accounted ledger.");
  return {components,membership:current,retained,removed,added};
};
const byScope = rows => rows.map(row=>[fold(row.geography),row.regionIds]).sort((a,b)=>a[0].localeCompare(b[0]));
