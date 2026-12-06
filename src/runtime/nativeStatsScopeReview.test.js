import test from "node:test";
import assert from "node:assert/strict";
import {normalizeNativeScopeReview, partitionNativeStatsRows, legacyScopeDraft} from "./nativeStatsScopeReview.js";
const prior={continuity:{progressionBlocked:true},territorialComponents:[
 {geography:"Home",group:"core",population:100,gdpPerCapita:1000},
 {geography:"Colony",group:"overseas/dependent",population:50,gdpPerCapita:500},
]};
const membership=[{geography:"Home",regionIds:["1"]},{geography:"Colony",regionIds:["2"]}];
const draft={source:"Reviewed source map",membership,additions:[]};
test("legacy scope admission demands full, nonoverlapping identity, never values for retained rows",()=>{
 assert.deepEqual(normalizeNativeScopeReview(prior,draft),draft);
 for(const bad of [
  {...draft,membership:membership.slice(1)},
  {...draft,membership:[membership[0],{...membership[1],regionIds:["1"]}]},
  {...draft,membership:[{...membership[0],population:100},membership[1]]},
  {...draft,source:" "},
  {...draft,additions:[{regionIds:["1"],population:100,gdpPerCapita:100,group:"core",source:"fixture"}]},
 ])assert.throws(()=>normalizeNativeScopeReview(prior,bad));
 const accepted={...prior,continuity:{...prior.continuity,territorialFingerprint:"old",territorialMembership:membership}};
 assert.throws(()=>normalizeNativeScopeReview(accepted,draft),/cannot be replaced/);
});
test("new slice stays separate from retained group even if current owner grouping is coarse",()=>{
 const rows=[{baseGeography:"France",regions:[{id:"1",name:"Home"},{id:"2",name:"Renamed Colony"},{id:"3",name:"New"}],total:3}];
 const next=partitionNativeStatsRows(rows,membership);
 assert.deepEqual(next.map(r=>[r.baseGeography,r.regions.map(x=>x.id)]),[["Colony",["2"]],["Home",["1"]],["New",["3"]]]);
 const nextScope=next.map(r=>({geography:r.baseGeography,regionIds:r.regions.map(x=>x.id)}));
 assert.deepEqual(partitionNativeStatsRows(rows,nextScope),next);
});
test("legacy suggestions fail closed on ambiguous names and never guess a renamed row",()=>{
 const draft=legacyScopeDraft(prior,{scopeRegions:[{id:"1",name:"Home"},{id:"4",name:"Home"},{id:"2",name:"Renamed Colony"}]});
 assert.deepEqual(draft.membership,[{geography:"Home",regionIds:[]},{geography:"Colony",regionIds:[]}]);
});
test("new values require exact positive nominal scale or explicit uninhabited sentinel",()=>{
 const addition={regionIds:["3"],population:10,gdpPerCapita:500,group:"overseas/dependent",source:"Reviewed local estimate"};
 assert.deepEqual(normalizeNativeScopeReview(prior,{...draft,additions:[addition]}).additions,[addition]);
 for(const bad of [{...addition,regionIds:["3","3"]},{...addition,population:0},{...addition,gdpPerCapita:0},{...addition,population:100000,gdpPerCapita:0.001},{...addition,source:""}])
  assert.throws(()=>normalizeNativeScopeReview(prior,{...draft,additions:[bad]}));
 assert.equal(normalizeNativeScopeReview(prior,{...draft,additions:[{...addition,population:0,gdpPerCapita:1}]}).additions[0].population,0);
});

import { buildTargetStatsTerritorialBasisKernel, projectCountryStatsScenarioCatalog } from "../Game/AI/countryStatsWorkerKernel.js";
import { normalizeCountryStatSheet } from "./countryStats.js";
import { normalizeStatSheetDefinition } from "./statIndexDefinitions.js";
import { nativeCurrentDonorScope, NativeScopeReviewRequired } from "./nativeStatsScopeReview.js";
import { previewNativeStatsCalibration, applyReviewedNativeStatsCalibration } from "./nativeStatsCalibrationReview.js";
import { advanceCountryStatsInterval } from "./countryStatsProgression.js";

test("N059 legacy scope workflow preserves mixed groups, isolates addition and survives native replanning",async()=>{
 const country="France",donor="Neighbour",date="1912-03-04",round=13;
 const geojson={features:[
  {properties:{id:"1",name:"Home",owner:country}},
  {properties:{id:"2",name:"Renamed Colony",owner:country}},
  {properties:{id:"3",name:"New",owner:donor}},
  {properties:{id:"4",name:"Donor retained",owner:donor}},
 ]};
 const world={countryStats:{[country]:normalizeCountryStatSheet({...prior,territorialScope:"mapped",population:{annualGrowthRate:1},economy:{gdpGrowth:2,publicDebt:40,budgetBalance:-1}}),
  [donor]:normalizeCountryStatSheet({territorialScope:"mapped",territorialComponents:[{geography:donor,group:"core",population:12000,gdpPerCapita:900}]})},
  polityOverrides:{[country]:{name:country,status:"active"},[donor]:{name:donor,status:"active"}},
  regionOwnershipOverrides:{"3":country},projects:[]};
 const scenarioCatalog=projectCountryStatsScenarioCatalog(geojson);
 const planFor=(world,code=country,reviewedMembership)=>buildTargetStatsTerritorialBasisKernel({bundle:{world},code,scenarioCatalog,reviewedMembership,includeScopeReview:true});
 const donorPlan=await planFor(world,donor);
 world.countryStats[donor].continuity={territorialFingerprint:donorPlan.fingerprint,progressionBlocked:false};
 const proof=nativeCurrentDonorScope(world.countryStats[donor],donorPlan);
 assert.ok(proof);
 const basisOf=(territory,scopeReview)=>({country,date,round,definition:normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[{key:"gdp",label:"GDP",kind:"currency"}]}]}),
   territory,sourceDigest:"a".repeat(64),economicEvidenceIds:[],intent:"reconcile",allowReviewedAdditions:true,donorScopes:[{country:donor,territory:proof}],...(scopeReview?{scopeReview}:{})});
 const original=structuredClone(world),initial=basisOf(await planFor(world));
 assert.throws(()=>previewNativeStatsCalibration({world,basis:initial}),err=>err instanceof NativeScopeReviewRequired&&err.draft.kind==="legacy"&&err.draft.membership[1].regionIds.length===0);
 const reviewed={source:"Reviewed source map",membership,additions:[]};
 const refined=await planFor(world,country,membership),draftBasis=basisOf(refined,reviewed);
 assert.deepEqual(refined.membership.map(r=>r.geography).sort(),["Colony","Home","New"]);
 assert.throws(()=>previewNativeStatsCalibration({world,basis:draftBasis}),err=>err instanceof NativeScopeReviewRequired&&err.draft.kind==="additions"&&err.draft.rows.length===1&&err.draft.rows[0].regionIds[0]==="3");
 const input={...reviewed,additions:[{regionIds:["3"],population:10,gdpPerCapita:600,group:"overseas/dependent",source:"Controlled source fixture"}]};
 const basis=basisOf(refined,input),review=previewNativeStatsCalibration({world,basis});
 assert.equal(review.after.gdp-review.before.gdp,6000);
 assert.equal(review.after.population-review.before.population,10);
 assert.deepEqual(review.accounting.retained,prior.territorialComponents);
 assert.equal(review.expectedNext.population.coreIntegrated,100);
 assert.equal(review.expectedNext.population.otherTerritories,60);
 assert.throws(()=>applyReviewedNativeStatsCalibration({world,basis,review,approved:false}),/approval/i);
 assert.throws(()=>previewNativeStatsCalibration({world,basis:{...basis,allowReviewedAdditions:false}}),/cannot replace existing or unresolved donor/i);
 assert.throws(()=>previewNativeStatsCalibration({world,basis:{...basis,donorScopes:[]}}),/cannot replace existing or unresolved donor/i);
 const stale=structuredClone(world);stale.countryStats[donor].continuity.territorialFingerprint="changed";
 assert.throws(()=>applyReviewedNativeStatsCalibration({world:stale,basis,review,approved:true}),/cannot replace existing or unresolved donor/i);
 const next=applyReviewedNativeStatsCalibration({world,basis,review,approved:true});
 assert.deepEqual(world,original);
 assert.deepEqual(next.countryStats[donor],original.countryStats[donor]);
 assert.equal(next.countryStats[country].continuity.progressionBlocked,false);
 assert.equal(next.countryStats[country].continuity.territorialScopeReview.source,input.source);
 assert.deepEqual(next.countryStats[country].continuity.territorialScopeReview.additionSources,[{regionIds:["3"],source:input.additions[0].source}]);
 const reloaded=JSON.parse(JSON.stringify(next)),replanned=await planFor(reloaded);
 assert.equal(replanned.fingerprint,refined.fingerprint);
 assert.deepEqual(replanned.membership,refined.membership);
 const progressed=advanceCountryStatsInterval(reloaded.countryStats,{fromDate:date,toDate:"1912-04-04"});
 assert.ok(progressed.advanced.includes(country));
 assert.equal(progressed.countryStats[country].continuity.lastProgressedDate,"1912-04-04");
});
