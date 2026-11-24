/*! Open Historia - creator-bound native Stats assessment drivers. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import * as assessmentModule from "./customStatsAssessment.js";
const {buildCustomStatsAssessment,readCustomStatsAssessment,customNativeAssessmentContinuity}=assessmentModule;
import {getGameplayToolForCustomStatSheet,COUNTRY_STAT_GENERATION_SCHEMA} from "./gameplaySchemas.js";
import {normalizeStatSheetDefinition,flattenStatSheetRows} from "../../runtime/statIndexDefinitions.js";
import {mergeCountryStatPatch,normalizeCountryStatSheet} from "../../runtime/countryStats.js";
import {advanceCountryStatsInterval} from "../../runtime/countryStatsProgression.js";
import {resolveNationalStatReading} from "../../runtime/statsMetricBindings.js";
import {STATS_BACKEND_KEYS} from "../../runtime/statsBackend.js";

const row=(nativeMetric,kind,key=nativeMetric+"Card")=>({key,label:key,kind,nativeMetric});
const def=(...stats)=>normalizeStatSheetDefinition({version:2,sections:[{key:"national",label:"National",stats}]});
const definition=def(row("annualPopulationGrowth","percentage"),row("gdpGrowth","percentage"),row("nationalStability","index"),row("foodAutonomy","index"),row("inflation","percentage"),row("publicDebt","percentage"),row("budgetBalance","percentage"),row("gdpPerCapita","currency"));
const prior=()=>mergeCountryStatPatch(null,{population:{total:1000000},economy:{gdp:10000000000,budgetBalance:0}});
const plan=(previous,definitionInput=definition,reason="legacy-baseline",fundingMode="gdp-proxy")=>buildCustomStatsAssessment({previous,definition:definitionInput,decision:{reason},fundingMode});
const read=(payload,p,d=definition)=>readCustomStatsAssessment(payload,p,d);
const accepted=(payload,p,d=definition)=>{const r=read(payload,p,d);assert.equal(r.error,"");return r.patch;};
const apply=(payload,previous,p,d=definition)=>mergeCountryStatPatch(previous,accepted(payload,p,d),{continuity:customNativeAssessmentContinuity(p,previous)});

test("G5D: full standard tool supports an optional annual demographic rate, not a second population total",()=>{
  const schema=COUNTRY_STAT_GENERATION_SCHEMA;
  assert.deepEqual(Object.keys(schema.properties.population.properties),["annualGrowthRate"]);
  assert.equal(schema.properties.population.properties.annualGrowthRate.minimum,-20);
  assert.equal(schema.properties.population.properties.annualGrowthRate.maximum,20);
  assert.equal(schema.required.includes("population"),false);
});
test("G5D: known core baseline authorizes only missing explicitly bound native readings; no duplicate field owners",()=>{
  const p=plan(prior());
  assert.equal(p.needsStats,true);
  assert.deepEqual(p.backendKeys,["publicDebt"]);
  assert.deepEqual(p.requiredBackendKeys,[]);
  assert.deepEqual(p.nativeReadingKeys,["annualPopulationGrowth","gdpGrowth","nationalStability","foodAutonomy","inflation"]);
  const tool=getGameplayToolForCustomStatSheet("countryStatSheet",flattenStatSheetRows(definition),{custom:true,assessment:p});
  assert.deepEqual(Object.keys(tool.schema.properties),["backend","nativeReadings"]);
  assert.deepEqual(new Set(Object.keys(tool.schema.properties.nativeReadings.properties)),new Set(p.nativeReadingKeys));
  assert.equal(tool.schema.properties.nativeReadings.additionalProperties,false);
  assert.deepEqual(tool.schema.required,[]);
  assert.deepEqual(STATS_BACKEND_KEYS,["population","gdp","budgetBalance","publicDebt"]);
  assert.match(read({nativeReadings:{gdpPerCapita:5000}},p).error,/unauthorized/);
  assert.match(read({nativeReadings:{annualPopulationGrowthCard:1}},p).error,/unauthorized/);
  assert.match(read({backend:{budgetBalance:7}},p).error,/unauthorized/);
  for(const bad of [true,null,"",[],21,-21])assert.ok(read({nativeReadings:{annualPopulationGrowth:bad}},p).error);
});
test("G5D: zero survives and accepted growth drives native progression, omitted readings remain unknown without retry loop",()=>{
  const before=prior(),p=plan(before);
  const sheet=apply({nativeReadings:{annualPopulationGrowth:1.25,gdpGrowth:2,nationalStability:0,foodAutonomy:62},backend:{publicDebt:0}},before,p);
  assert.equal(sheet.population.annualGrowthRate,1.25);
  assert.equal(sheet.economy.gdpGrowth,2);
  assert.equal(sheet.stability,0);
  assert.equal(sheet.indices.foodAutonomy,62);
  assert.equal(sheet.economy.publicDebt,0);
  assert.equal(sheet.economy.inflation,undefined);
  assert.equal(sheet.customStats,undefined);
  const saved=normalizeCountryStatSheet(JSON.parse(JSON.stringify(sheet)));
  assert.equal(plan(saved,definition,"unchanged-canonical-evidence").needsStats,false);
  const refreshed=plan(saved,definition,"changed-canonical-evidence");
  assert.ok(refreshed.nativeReadingKeys.includes("inflation"));
  assert.ok(refreshed.nativeReadingKeys.includes("annualPopulationGrowth"));
  const advanced=advanceCountryStatsInterval({Example:saved},{fromDate:"2026-01-01",toDate:"2027-01-01"}).countryStats.Example;
  assert.ok(advanced.population.total>saved.population.total);
  assert.ok(advanced.economy.gdp>saved.economy.gdp);
  const card=flattenStatSheetRows(definition).find(r=>r.nativeMetric==="nationalStability");
  assert.equal(resolveNationalStatReading(card,advanced).value,0);
});
test("G5D: optional omission is an assessment attempt, not zero or a permanent prohibition on future evidence",()=>{
  const before=prior(),p=plan(before);
  const after=apply({},before,p);
  assert.equal(after.population.annualGrowthRate,undefined);
  assert.equal(after.economy.publicDebt,undefined);
  assert.ok(after.continuity.customNativeAssessmentKeys.includes("annualPopulationGrowth"));
  assert.equal(plan(after).needsStats,false);
  assert.ok(plan(after,definition,"changed-canonical-evidence").nativeReadingKeys.includes("annualPopulationGrowth"));
});
test("G5D: do not invent monetary backend unless explicitly bound, or overwrite review-required aliases",()=>{
  const nonmonetary=def(row("annualPopulationGrowth","percentage"),row("nationalStability","index"));
  const n=plan(null,nonmonetary,"incomplete-baseline","nonmonetary");
  assert.deepEqual(n.requiredBackendKeys,["population"]);
  assert.deepEqual(n.backendKeys,["population"]);
  const g=plan(null,def(row("gdpGrowth","percentage")),"incomplete-baseline","nonmonetary");
  assert.deepEqual(g.requiredBackendKeys,["population","gdp"]);
  const conflict={...prior(),customStats:{annualPopulationGrowthCard:7}};
  const p=plan(conflict);
  assert.equal(p.nativeReadingKeys.includes("annualPopulationGrowth"),false);
  assert.ok(read({nativeReadings:{annualPopulationGrowth:2}},p).error);
});
test("G5D: explicitly bound native indices extend a compatible index contract without replacing existing keys",()=>{
  const previous=mergeCountryStatPatch(prior(),{indexKeys:["industrialResilience"],indices:{industrialResilience:77}});
  const d=def(row("foodAutonomy","index"));
  const p=plan(previous,d),next=apply({nativeReadings:{foodAutonomy:30}},previous,p,d);
  assert.deepEqual(next.indexKeys,["industrialResilience","foodAutonomy"]);
  assert.deepEqual(next.indices,{industrialResilience:77,foodAutonomy:30});
  const keys=Array.from({length:12},(_,i)=>"index"+i);
  const full=mergeCountryStatPatch(prior(),{indexKeys:keys,indices:Object.fromEntries(keys.map(k=>[k,50]))});
  assert.equal(plan(full,d).nativeReadingKeys.includes("foodAutonomy"),false);
});
