import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildCustomStatsAssessment, planBoundNativeBaselineRepair, readCustomStatsAssessment, customNativeAssessmentContinuity } from "./customStatsAssessment.js";
import { getGameplayToolForCustomStatSheet } from "./gameplaySchemas.js";
import { normalizeStatSheetDefinition, flattenStatSheetRows } from "../../runtime/statIndexDefinitions.js";
import { mergeCountryStatPatch, normalizeCountryStatSheet } from "../../runtime/countryStats.js";
import { acceptedCustomStatContinuity } from "./customStatContinuity.js";
import { resolveNationalStatReading } from "../../runtime/statsMetricBindings.js";
const fixture=JSON.parse(fs.readFileSync(new URL("./fixtures/latviaBoundNativeBaselineRepro.json",import.meta.url),"utf8"));
const definition=normalizeStatSheetDefinition(fixture.definition);
const missing=["nationalStability","sovereignty","foodAutonomy","energyAutonomy","economicIndependence","internalSecurity"];
const options=(previous=fixture.sheet,d=definition,extra={})=>({previous,definition:d,requireBoundNativeReadings:true,...extra});
const row=(nativeMetric,kind,key=nativeMetric+"Card")=>({key,label:key,nativeMetric,kind});
const def=(...stats)=>normalizeStatSheetDefinition({version:2,sections:[{key:"national",label:"National",stats}]});
const answer=Object.fromEntries(missing.map((key,i)=>[key,60+i]));

test("actual Latvia Jan 31 save: attempted but unset bindings get a targeted, mandatory repair",()=>{
  const before=structuredClone(fixture.sheet);
  assert.ok(missing.every(key=>before.continuity.customNativeAssessmentKeys.includes(key)));
  const plan=planBoundNativeBaselineRepair(options());
  assert.ok(plan);
  assert.deepEqual(plan.requiredNativeReadingKeys,missing);
  assert.deepEqual(plan.nativeReadingKeys,missing);
  assert.deepEqual(plan.customKeys,[]);
  assert.deepEqual(plan.backendKeys,[]);
  assert.deepEqual(plan.requiredBackendKeys,[]);
  const tool=getGameplayToolForCustomStatSheet("countryStatSheet",flattenStatSheetRows(definition),{custom:true,assessment:plan});
  assert.deepEqual(tool.schema.required,["nativeReadings"]);
  assert.deepEqual(tool.schema.properties.nativeReadings.required,missing);
  assert.match(readCustomStatsAssessment({},plan,definition).error,/missing required field/);
  assert.match(readCustomStatsAssessment({nativeReadings:{...answer,foodAutonomy:null}},plan,definition).error,/numeric range/);
  assert.match(readCustomStatsAssessment({nativeReadings:{...answer,energyAutonomy:101}},plan,definition).error,/numeric range/);
  assert.match(readCustomStatsAssessment({nativeReadings:{...answer,gdpGrowth:99}},plan,definition).error,/unauthorized/);
  assert.match(readCustomStatsAssessment({nativeReadings:answer,customStats:{intelligenceService:99}},plan,definition).error,/not authorized/);
  const read=readCustomStatsAssessment({nativeReadings:answer},plan,definition);
  assert.equal(read.error,"");
  const next=mergeCountryStatPatch(fixture.sheet,read.patch,{continuity:customNativeAssessmentContinuity(plan,fixture.sheet)});
  for(const metric of missing){
    const stat=flattenStatSheetRows(definition).find(r=>r.nativeMetric===metric);
    assert.equal(resolveNationalStatReading(stat,next).value,answer[metric]);
  }
  for(const key of ["economy","population","customStats","statAssessmentReceipts"])assert.deepEqual(next[key],before[key]);
  assert.deepEqual(fixture.sheet,before);
  assert.equal(planBoundNativeBaselineRepair(options(normalizeCountryStatSheet(JSON.parse(JSON.stringify(next))))),null);
});

test("new baseline requires all applicable bound assessment readings, but never separate native system fields",()=>{
  const plan=buildCustomStatsAssessment(options(null));
  assert.ok(missing.every(key=>plan.requiredNativeReadingKeys.includes(key)));
  assert.ok(["gdpGrowth","inflation","unemployment","annualPopulationGrowth"].every(key=>plan.requiredNativeReadingKeys.includes(key)));
  assert.ok(["population","gdp","budgetBalance","publicDebt"].every(key=>plan.requiredBackendKeys.includes(key)));
  for(const key of ["gdpGrowthMonthly","treasuryCash","intelligenceService","militaryReadiness","militaryPower","gdpPerCapita"])assert.ok(!plan.nativeReadingKeys.includes(key));
  const d=def(row("treasuryCash","currency"),row("intelligenceService","index"),row("militaryReadiness","index"),row("militaryPower","number"));
  assert.equal(planBoundNativeBaselineRepair(options(fixture.sheet,d)),null);
});

test("review-required legacy copies, explicit zero, capacity and nonmonetary applicability retain their boundaries",()=>{
  const base={population:{total:100000},economy:{gdp:100000000},indices:{foodAutonomy:0},customStats:{energyAutonomyCard:45},continuity:{customNativeAssessmentKeys:["foodAutonomy","energyAutonomy","nationalStability"]}};
  const d=def(row("foodAutonomy","index"),row("energyAutonomy","index"),row("nationalStability","index"));
  const p=planBoundNativeBaselineRepair(options(base,d));
  assert.deepEqual(p.requiredNativeReadingKeys,["nationalStability"]);
  assert.equal(planBoundNativeBaselineRepair(options(base,d,{requireBoundNativeReadings:false})),null);
  const keys=Array.from({length:12},(_,i)=>"index"+i);
  const full={...base,indexKeys:keys,indices:Object.fromEntries(keys.map(k=>[k,50]))};
  assert.equal(planBoundNativeBaselineRepair(options(full,def(row("sovereignty","index")))),null);
  const n=buildCustomStatsAssessment(options(null,def(row("nationalStability","index"),row("inflation","percentage")),{fundingMode:"nonmonetary"}));
  assert.deepEqual(n.requiredNativeReadingKeys,["nationalStability"]);
  assert.deepEqual(n.requiredBackendKeys,["population"]);
  const fiscal=planBoundNativeBaselineRepair(options({population:{total:100000},economy:{gdp:100000000}},def(row("publicDebt","percentage"),row("budgetBalance","percentage"))));
  assert.deepEqual(fiscal.requiredBackendKeys,["publicDebt","budgetBalance"]);
  assert.deepEqual(fiscal.backendKeys,fiscal.requiredBackendKeys);
  assert.match(readCustomStatsAssessment({},fiscal,def(row("publicDebt","percentage"),row("budgetBalance","percentage"))).error,/missing required/);
});

test("missing-only repair leaves pending evidence and established values for later reassessment",()=>{
  const p=planBoundNativeBaselineRepair(options(fixture.sheet,definition,{decision:{reason:"changed-canonical-evidence"}}));
  assert.deepEqual(p.nativeReadingKeys,missing);
  const prior=fixture.sheet.continuity;
  const continuity=acceptedCustomStatContinuity({fingerprint:"changed",evidenceIds:["new"],freshEvents:[{id:"new"}]},[{id:"new"}],{prior,reason:"incomplete-baseline"});
  assert.equal(continuity.customStatFingerprint,prior.customStatFingerprint);
  assert.deepEqual(continuity.customStatEvidenceIds,prior.customStatEvidenceIds);
  const gameplay=fs.readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
  assert.match(gameplay,/const baselineRepair = !forceReassess \? planBoundNativeBaselineRepair\(assessmentInputs\) : null;/);
  assert.match(gameplay,/const decision = baselineRepair \? \{ regenerate: true, reason: "incomplete-baseline" \}/);
  const ui=fs.readFileSync(new URL("../GameUI/stats.jsx",import.meta.url),"utf8");
  assert.match(ui,/persistedNeedsNativeAudit = persistedNeedsCapAudit \|\| persistedNeedsCoverageCheck \|\| needsBoundRepair/);
  assert.match(ui,/cached && !needsBoundRepair/);
  assert.match(ui,/!boundRepairNeeded\(pending, assessmentWorld \|\| worldSnapshotRef.current\)/);
  assert.match(ui,/generate && sheet && world && statSheetDefinition.custom/);
  assert.match(ui,/!sharedGame && !inSharedGame\(\) && !hostingSharedGame\(\)/);
});
