/*! Open Historia - scoped standard manual assessment contract. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getStandardStatsAssessmentTool, getGameplayTool, withIntelligenceRating } from "./gameplaySchemas.js";
import { readStandardManualAssessment, readStandardStatsRefresh } from "./statsRefresh.js";
import { mergeCountryStatPatch } from "../../runtime/countryStats.js";

const rows=[{key:"industrialResilience",label:"Industrial resilience",description:"Native scenario index"}];
const makePrior=()=>mergeCountryStatPatch(null,{
  capital:"Berlin",continent:"Europe",government:"Republic",leader:"A",stability:70,
  indexKeys:["industrialResilience"],indices:{industrialResilience:55},
  territorialComponents:[
    {geography:"Brandenburg",group:"core",population:1000000,gdpPerCapita:10000},
    {geography:"Pomerania",group:"core",population:500000,gdpPerCapita:8000},
  ],population:{annualGrowthRate:1},
  economy:{currency:"Mark",gdpGrowth:2,inflation:2,unemployment:5,publicDebt:40,budgetBalance:0},
  gdpBreakdown:{agriculture:30,industry:30,services:40},
},{continuity:{assessedDate:"1912-01-01",assessedRound:1,lastProgressedDate:"1912-07-01",populationRemainder:0.4,gdpRemainder:0.7,progressionBlocked:false,stateFingerprint:"s",territorialFingerprint:"t",accountedEventIds:["old"],semanticSplitComponents:[{geography:"Brandenburg",regions:2}]}});
const evidence=[{id:"new",date:"1912-06-15",title:"Industrial recession",description:"The national economy contracted; unemployment rose. A new cabinet and currency were established."}];
const options={evidence,continuity:{assessedDate:"1912-07-01",assessedRound:2,accountedEventIds:["new"]}};
const prior=()=>{const p=makePrior();p.continuity.populationRemainder=0.4;p.continuity.gdpRemainder=0.7;return p;};

test("G5C: scoped tool has explicit patch envelope, exact creator index keys, no ledger or calibration authority",()=>{
  const p=prior(), original=JSON.stringify(getGameplayTool("countryStatSheet"));
  const tool=getStandardStatsAssessmentTool(rows,p);
  assert.equal(tool.name,getGameplayTool("countryStatSheet").name);
  assert.deepEqual(tool.schema.required,["patch"]);
  assert.equal(tool.schema.additionalProperties,false);
  const patch=tool.schema.properties.patch;
  assert.equal(patch.additionalProperties,false);
  assert.equal(patch.required,undefined);
  assert.deepEqual(Object.keys(patch.properties.indices.properties),["industrialResilience"]);
  assert.equal(patch.properties.indices.additionalProperties,false);
  assert.equal(patch.properties.population.properties.annualGrowthRate.minimum,-20);
  assert.equal(patch.properties.population.properties.annualGrowthRate.maximum,20);
  for(const key of ["territorialComponents","territorialMacroComponentsText","continuity","populationCalibration","economicCalibration","customStats","indexKeys","capitalMap","backend"])assert.equal(Object.hasOwn(patch.properties,key),false,key);
  assert.equal(Object.hasOwn(patch.properties.economy.properties,"gdpPerCapita"),false);
  assert.equal(Object.hasOwn(patch.properties.economy.properties,"gdp"),true);
  assert.equal(Object.hasOwn(patch.properties,"capital"),true);
  const landless=getStandardStatsAssessmentTool(rows,{capitalMap:{current:{baseName:"Berlin"}},population:{},economy:{}});
  assert.equal(Object.hasOwn(landless.schema.properties.patch.properties,"capital"),false);
  assert.equal(Object.hasOwn(landless.schema.properties.patch.properties.economy.properties,"gdp"),false);
  assert.equal(Object.hasOwn(landless.schema.properties.patch.properties.population.properties,"total"),false);
  const rated=withIntelligenceRating(tool);
  assert.deepEqual(rated.schema.required,["patch","intelligenceService"]);
  assert.equal(JSON.stringify(getGameplayTool("countryStatSheet")),original);
});

test("G5C: same-map manual assessment writes only changed fields, retaining regional estimates, rates, native carry and prior evidence",()=>{
  const p=prior(), frozen=structuredClone(p);
  const response={patch:{leader:" B ",economy:{gdp:p.economy.gdp,inflation:4,currency:"New Mark"},population:{total:p.population.total,annualGrowthRate:1},indices:{industrialResilience:52}}};
  const result=readStandardManualAssessment(response,p,rows,options);
  assert.equal(result.error,"");
  assert.deepEqual(result.patch,{leader:"B",economy:{inflation:4,currency:"New Mark"},indices:{industrialResilience:52}});
  const next=result.sheet;
  assert.deepEqual(next.territorialComponents,p.territorialComponents);
  assert.equal(next.population.total,p.population.total);
  assert.equal(next.economy.gdp,p.economy.gdp);
  assert.equal(next.economy.gdpPerCapita,p.economy.gdpPerCapita);
  assert.equal(next.economy.publicDebt,40);
  assert.equal(next.economy.budgetBalance,0);
  assert.equal(next.population.annualGrowthRate,1);
  assert.equal(next.continuity.populationRemainder,0.4);
  assert.equal(next.continuity.gdpRemainder,0.7);
  assert.equal(next.continuity.lastProgressedDate,"1912-07-01");
  assert.deepEqual(next.continuity.semanticSplitComponents,p.continuity.semanticSplitComponents);
  assert.deepEqual(next.continuity.accountedEventIds,["old","new"]);
  assert.deepEqual(p,frozen);
  assert.equal(readStandardStatsRefresh({leader:"B"},p,rows,options).patch,null,"background cannot gain manual metadata authority");
});
test("G5C: explicit no change is valid but malformed, unauthorized and impossible assessment patches are atomic failures",()=>{
  const p=prior();
  assert.deepEqual(readStandardManualAssessment({patch:{}},p,rows,options).patch,{});
  assert.deepEqual(readStandardManualAssessment({patch:{economy:{gdpGrowth:2,publicDebt:40,budgetBalance:0}}},p,rows,options).patch,{});
  for(const value of [null,{},[],{patch:null},{patch:[]},{patch:{country:"Germany"}},{patch:{name:"Germany"}},{patch:{economy:{gdpPerCapita:10}}},{patch:{economy:{currency:4}}},{patch:{capital:" "}}, {patch:{indices:{unknown:8}}},{patch:{continuity:{progressionBlocked:false}}},{patch:{territorialComponents:[]}},{patch:{economy:{gdp:4,inflation:9}}},{patch:{},economicCalibration:{}},{patch:{},intelligenceService:{intelligence:70,rationale:"reason"}}]){
    const result=readStandardManualAssessment(value,p,rows,options);
    assert.ok(result.error,JSON.stringify(value));assert.equal(result.patch,null);
  }
  const rated=readStandardManualAssessment({patch:{},intelligenceService:{intelligence:70,rationale:"Established professional service"}},p,rows,{...options,allowIntelligence:true});
  assert.equal(rated.error,"");assert.deepEqual(rated.patch,{});
  assert.ok(readStandardManualAssessment({patch:{},intelligenceService:{intelligence:"bad"}},p,rows,{...options,allowIntelligence:true}).error);
  const linked={...p,capitalMap:{current:{baseName:"Berlin"}}};
  assert.ok(readStandardManualAssessment({patch:{capital:"Paris"}},linked,rows,options).error);
  assert.ok(readStandardManualAssessment({patch:{}},{...p,continuity:{...p.continuity,progressionBlocked:true}},rows,options).error);
  assert.ok(readStandardManualAssessment({patch:{}},p,rows,{}).error);
});
test("G5C: live standard manual path selects patch authority, validates before normalization and fences actual map/evidence before commit",()=>{
  const src=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
  assert.match(src,/const selectedTool = scoped \? getStandardStatsAssessmentTool\(statIndexRows, scoped\.previous\) : tool/);
  assert.match(src,/else if \(scopedAssessment\) \{[\s\S]*?prepareScopedCountryAssessment\(parsed, scopedWireOptions\)[\s\S]*?parsed = prepared\.payload;[\s\S]*?else parsed = normalizeGameplayPayload\(taskKey, parsed\)/);
  assert.match(src,/!customFullStatSheet && !scopedStandard && parsed/);
  assert.match(src,/return readStandardManualAssessment\(parsed, standardAssessment\.previous, statIndexRows, standardAssessment\)\.error/);
  const manual=src.slice(src.indexOf("if (statCode && mayScopeStandardStatsAssessment("),src.indexOf("const componentSplitOutcome = new WeakMap()"));
  assert.match(manual,/needsComponentSplit: componentSplitBuckets\.length > 0/);
  assert.match(manual,/sharedGuestCommit: Boolean\(commit\)/);
  assert.equal((manual.match(/runJsonTask\("countryStatSheet"/g)||[]).length,1);
  assert.match(manual,/const currentBasis = await buildTargetStatsTerritorialBasis\(live, statCode, latestWorld/);
  assert.match(manual,/JSON\.stringify\(selectStatsRefreshEvidence\(liveEvidence\.freshEvents\)\) !== JSON\.stringify\(shown\)/);
  assert.match(manual,/assessmentPatch: reading\.patch,\s*expectedPrevious: previous/);
  assert.match(src,/console\.warn\("\[ai\] failed to persist native country stats:", error\);\s*throw error;/);
});
