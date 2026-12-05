/*! Scenario-owned opening readings. No ongoing campaign ledger or AI authority. */
import {collectActiveScenarioPolityKeys} from "./scenarioPolities.js";
import {flattenStatSheetRows,normalizeStatSheetDefinition,normalizeCustomStatValues,readCompositionValue,NATIONAL_NATIVE_METRICS,nativeStatOwnerMetric,STAT_INDEX_KEY_PATTERN,assertCompositionPatch} from "./statIndexDefinitions.js";
import {STATS_BACKEND_BOUNDS} from "./statsBackendBounds.js";
import {normalizeCustomCountryStats,normalizeCountryStatIndices,normalizeIndexKeys,withDerivedWholeGdpPerCapita} from "./nationalStatNumbers.js";

const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const fail=message=>{throw new Error("Starting statistics: "+message);};
const safeKey=k=>!Object.hasOwn(Object.prototype,k)&&k!=="prototype";
// An explicit built-in editor value contains presentation defaults, not custom
// definitions. The persisted standard sheet is null.
export const normalizeBaselineDefinition=input=>normalizeStatSheetDefinition(input?.custom===false?null:input);
const nativeLabels={gdp:"GDP (annual, 2026 USD)",totalPopulation:"Total population",budgetBalance:"Budget balance (% of GDP)",publicDebt:"Public debt (% of GDP)",nationalStability:"National stability",foodAutonomy:"Food autonomy",energyAutonomy:"Energy autonomy",economicIndependence:"Economic independence",internalSecurity:"Internal security",sovereignty:"Sovereignty",inflation:"Inflation",unemployment:"Unemployment"};
const backendKey=id=>id==="totalPopulation"?"population":id;
// Scenario authoring has its own opening-state authority. Intelligence is
// presentation-only in the assessment schema, but a scenario can seed its
// canonical espionage ledger without adding a countryStats reading.
export const baselineNativeOwnerMetric=id=>id==="intelligenceService"?id:nativeStatOwnerMetric(id);
export const baselineNativeRows=()=>{
 return Object.entries(NATIONAL_NATIVE_METRICS).filter(([id,m])=>baselineNativeOwnerMetric(id)===id&&(m.path||id==="intelligenceService")&&id!=="gdpPerCapita").map(([id,m])=>{
  const bounds=STATS_BACKEND_BOUNDS[backendKey(id)];
  return {id,label:m.label??nativeLabels[id]??id,kind:m.kind,path:m.path,...(id==="intelligenceService"?{ledger:"intelligence"}:{}),minimum:bounds?.[0]??m.minimum,maximum:bounds?.[1]??m.maximum,integer:id==="totalPopulation"||m.kind==="index"};
 });
};
const validateNative=(row,value)=>{
 if(typeof value!=="number"||!Number.isFinite(value)||value<(row.minimum??-1e18)||value>(row.maximum??1e18)||(row.integer&&!Number.isInteger(value))||(row.id==="annualPopulationGrowth"&&Number(value.toFixed(4))!==value))fail("Invalid native reading "+row.id+".");
 return value;
};
export function validateStartingStatBaselines(value,world,definitionInput){
 if(value===undefined)return {};
 if(!object(value))fail("Expected a polity map.");
 const roster=new Set(collectActiveScenarioPolityKeys(world));
 const definition=normalizeBaselineDefinition(definitionInput??null);
 const metrics=new Map((definition.custom?flattenStatSheetRows(definition):[]).filter(r=>!r.nativeMetric).map(r=>[r.key,r]));
 const nativeRows=new Map(baselineNativeRows(definition).map(r=>[r.id,r]));
 const entries=[];
 for(const [polity,entry] of Object.entries(value)){
  if(!safeKey(polity)||!roster.has(polity))fail("Unknown or inactive polity: "+polity+".");
  if(!object(entry)||Object.keys(entry).some(k=>k!=="customStats"&&k!=="native"))fail("Invalid entry for "+polity+".");
  const custom=Object.hasOwn(entry,"customStats")?entry.customStats:{},native=Object.hasOwn(entry,"native")?entry.native:{};
  if(!object(custom)||!object(native)||Object.keys(custom).length>60)fail("Invalid reading map for "+polity+".");
  if(!definition.custom&&Object.keys(custom).length)fail("Custom opening readings require a custom statistics sheet.");
  const checked=[];
  const normalized=normalizeCustomStatValues(custom,definition,{partial:true});
  assertCompositionPatch({},custom);
  for(const [key,v] of Object.entries(custom)){
   if(!safeKey(key)||!STAT_INDEX_KEY_PATTERN.test(key))fail("Invalid statistic key "+key+".");
   const metric=metrics.get(key);
   if(!metric)fail("Unknown or connected statistic "+key+" for "+polity+".");
   if(metric.kind==="composition"){
    const reading=readCompositionValue(v,metric?.composition);
    if(!reading)fail("Invalid composition "+key+" for "+polity+".");
    checked.push([key,reading]);
   }else{
    if(typeof v!=="number"||!Number.isFinite(v)||Math.abs(v)>1e18)fail("Invalid numeric reading "+key+".");
    if(normalized[key]!==v)fail("Reading violates bounds or precision: "+key+" for "+polity+".");
    checked.push([key,v]);
   }
  }
  const nativeEntries=Object.entries(native).map(([id,v])=>{
   const row=nativeRows.get(id);
   if(!row)fail("Unsupported or derived native reading "+id+".");
   return [id,validateNative(row,v)];
  });
  if(checked.length||nativeEntries.length)entries.push([polity,{...(checked.length?{customStats:Object.fromEntries(checked)}:{}),...(nativeEntries.length?{native:Object.fromEntries(nativeEntries)}:{})}]);
 }
 return Object.fromEntries(entries);
}
export function startingStatBaselineIssue(value,world,definition){
 try{seedScenarioStatBaselines(world,{...world,startingStatBaselines:value},definition);return "";}catch(e){return e.message;}
}
export function seedScenarioStatBaselines(freshWorld,sourceWorld,definition){
 const world={...freshWorld};delete world.startingStatBaselines;
 const baselines=validateStartingStatBaselines(sourceWorld?.startingStatBaselines,sourceWorld,definition??null);
 if(!Object.keys(baselines).length)return Object.hasOwn(freshWorld,"startingStatBaselines")?world:freshWorld;
 const stats={...world.countryStats};
 let intelligence=world.intelligence;
 let changedStats=false;
 const nativeRows=new Map(baselineNativeRows(definition).map(r=>[r.id,r]));
 for(const [polity,entry] of Object.entries(baselines)){
  const previous=object(stats[polity])?stats[polity]:{};
  let next={...previous};
  // The source author supplies initial readings, not an economic event.
  // Existing territorial components remain the sole aggregate authority.
  const native=entry.native??{};
  const changesAggregate=Object.hasOwn(native,"gdp")||Object.hasOwn(native,"totalPopulation");
  if(changesAggregate&&previous.territorialComponents?.length)fail("Reconcile existing territorial components before setting aggregate readings for "+polity+".");
  if(entry.customStats){
   assertCompositionPatch(previous.customStats,entry.customStats);
   const values={...previous.customStats,...entry.customStats};
   const normalized=normalizeCustomCountryStats(values);
   for(const [key,v] of Object.entries(entry.customStats))if(JSON.stringify(normalized?.[key])!==JSON.stringify(v))fail("Custom reading could not be preserved: "+key+" for "+polity+".");
   next.customStats=values;
  }
  for(const [id,v] of Object.entries(native)){
   const {path,ledger}=nativeRows.get(id);
   if(ledger==="intelligence"){
    intelligence={...intelligence,[polity]:v};
    continue;
   }
   if(path.length===1)next[path[0]]=v;
   else next[path[0]]={...next[path[0]],[path[1]]:v};
   if(path[0]==="indices"){
    const allowed=normalizeIndexKeys(next.indexKeys);
    const normalized=normalizeCountryStatIndices(next.indices,allowed?{allowedKeys:allowed}:{});
    if(normalized?.[path[1]]!==v)fail("Native index not available on the existing sheet: "+id+" for "+polity+".");
   }
  }
  if(changesAggregate){
   // No independent per-capita reading survives changed opening totals.
   if(next.economy){next.economy={...next.economy};delete next.economy.gdpPerCapita;}
   next=withDerivedWholeGdpPerCapita(next);
  }
  if(entry.customStats||Object.keys(native).some(id=>nativeRows.get(id).ledger!=="intelligence")){
   stats[polity]=next;
   changedStats=true;
  }
 }
 return {...world,...(changedStats?{countryStats:stats}:{}),...(intelligence!==world.intelligence?{intelligence}:{})};
}
export function assertScenarioBaselineDefinition(world,definition){
 if(world?.startingStatBaselines!==undefined)seedScenarioStatBaselines(world,world,definition);
}
export function assertScenarioBundleBaselines(bundle){
 const world=bundle?.data?.world;
 if(world?.startingStatBaselines!==undefined)assertScenarioBaselineDefinition(world,bundleStatsDefinition(bundle));
}
export function bundleStatsDefinition(bundle){
 return bundle?.assets?.stats?.mode==="embedded"?bundle.assets.stats.data:null;
}
