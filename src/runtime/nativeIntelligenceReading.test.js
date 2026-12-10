import test from "node:test";
import assert from "node:assert/strict";
import { normalizeStatSheetDefinition, serializeStatSheet, assertCustomStatsAsset, CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS, nativeStatOwnerMetric } from "./statIndexDefinitions.js";
import { resolveNationalStatReading, resolveNationalStatHistoryReading } from "./statsMetricBindings.js";
import { ratedIntelligenceOf, intelligenceOf, isIntelligenceRated } from "./spycraft.js";
import { normalizeWorldState } from "./gameState.js";
import { normalizeCountryStatSheet, describeCountryStatsForAdvisor } from "./countryStats.js";
import { previewNationalStatsSourceReconciliation, applyNationalStatsSourceReviewToWorld } from "./statsSourceReconciliation.js";
import { KEEP_NATIVE_DECISION } from "./statsSourceReconciliationRecord.js";
import { rankingValue } from "../Game/GameUI/countryRanking.js";
import { projectStatTargetIssue, describeProjectStatTargets } from "./projectEngine.js";
import { buildCustomStatsAssessment } from "../Game/AI/customStatsAssessment.js";
import { countryCustomStatEditFromForm, countryCustomStatFormFromSheet } from "../Game/GameUI/countryEditorStats.js";
const stat={key:"service",label:"Service",kind:"index",nativeMetric:"intelligenceService"};
const definition=normalizeStatSheetDefinition({version:2,sections:[{key:"national",label:"National",stats:[stat]}]});
const sheet=normalizeCountryStatSheet({population:{total:1000},economy:{gdp:1e6},customStats:{service:23}});
const world={intelligence:{A:22,B:0},countryStats:{A:sheet}};
const preview=(w=world,def=definition)=>previewNationalStatsSourceReconciliation({definition:def,country:"A",sheet:w.countryStats.A,date:"2026-01-15",round:2,projectWorld:w});
test("explicit intelligence is a read-only external-owner binding with no assessment or historical authority",()=>{
 assert.doesNotThrow(()=>assertCustomStatsAsset(serializeStatSheet(definition)));
 assert.equal(nativeStatOwnerMetric("intelligenceService"),null);
 assert.ok(!CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS.includes("intelligenceService"));
 const plan=buildCustomStatsAssessment({previous:sheet,definition,decision:{reason:"changed-canonical-evidence"}});
 assert.ok(!plan.customKeys.includes("service")&&!plan.nativeReadingKeys.includes("intelligenceService"));
 assert.equal(resolveNationalStatHistoryReading(stat,{customStats:{service:23},intelligenceService:22}).value,null);
 const changeRule={mode:"change",thresholds:[-1,1],colors:["#ff0000","#888888","#00ff00"]};
 assert.throws(()=>normalizeStatSheetDefinition({version:2,sections:[{key:"n",label:"National",stats:[{...stat,colorBands:changeRule}]}]}),/colour bands/);
});
test("recorded zero is real; absent or malformed ratings are unknown, not operational defaults",()=>{
 assert.equal(intelligenceOf({}, "A"),40);
 assert.equal(resolveNationalStatReading(stat,{}, {intelligence:ratedIntelligenceOf({}, "A")}).status,"unavailable");
 assert.equal(resolveNationalStatReading(stat,{}, {intelligence:ratedIntelligenceOf(world,"B")}).value,0);
 assert.equal(resolveNationalStatReading(stat,{}).status,"context-required");
 for(const value of [null,"",false,[],{}]){
  const w={intelligence:{A:value}};
  assert.equal(isIntelligenceRated(w,"A"),false);
  assert.equal(ratedIntelligenceOf(normalizeWorldState(w),"A"),null);
 }
 assert.equal(ratedIntelligenceOf(normalizeWorldState(world),"B"),0);
});
test("source review preserves exact old custom values and rechecks live intelligence in the native write transaction",()=>{
 const original=structuredClone(world);
 const review=preview();
 assert.equal(review.canApply,true);
 assert.equal(review.entries[0].legacyValue,23);
 assert.equal(review.entries[0].nativeValueAtReview,22);
 assert.equal(preview({...world,intelligence:{}}).canApply,false);
 assert.equal(preview({...world,intelligence:{A:23}}).canApply,true);
 assert.throws(()=>applyNationalStatsSourceReviewToWorld({...world,intelligence:{A:24}},review,definition,KEEP_NATIVE_DECISION),/no longer valid/);
 assert.throws(()=>applyNationalStatsSourceReviewToWorld(world,review,definition,"adopt-custom"),/explicit/);
 const next=applyNationalStatsSourceReviewToWorld(world,review,definition,KEEP_NATIVE_DECISION);
 assert.deepEqual(next.intelligence,world.intelligence);
 assert.equal(next.countryStats.A.customStats?.service,undefined);
 assert.equal(next.countryStats.A.statSourceReconciliations[0].legacyValue,23);
 assert.deepEqual(normalizeCountryStatSheet(JSON.parse(JSON.stringify(next.countryStats.A))),next.countryStats.A);
 assert.deepEqual(world,original);
 assert.equal(resolveNationalStatReading(stat,next.countryStats.A,{intelligence:22}).value,22);
});
test("ranking, adviser and country editor cannot use a conflicting independent copy for an explicit binding",()=>{
 const metric={key:"custom:service",stat};
 assert.equal(rankingValue(metric,world,"A"),null);
 assert.equal(rankingValue(metric,world,"B"),0);
 assert.equal(rankingValue(metric,world,"C"),null);
 assert.match(describeCountryStatsForAdvisor(sheet,{definition,intelligence:22}),/source review required/);
 const next=applyNationalStatsSourceReviewToWorld(world,preview(),definition,KEEP_NATIVE_DECISION);
 assert.equal(rankingValue(metric,next,"A"),22);
 const desc=describeCountryStatsForAdvisor(next.countryStats.A,{definition,intelligence:22});
 assert.match(desc,/Service 22\/100/);
 assert.doesNotMatch(desc,/Intelligence service: 22\/100/);
 for(const key of ["service","intelligenceService"]){
  const def=normalizeStatSheetDefinition({version:2,sections:[{key:"n",label:"National",stats:[{...stat,key}]}]});
  assert.deepEqual(countryCustomStatFormFromSheet({sheet,definition:def,liveIntelligence:22}),{});
  assert.deepEqual(countryCustomStatEditFromForm({form:{[key]:"70"},loaded:{},definition:def,liveIntelligence:22}),{patch:null,intelligenceRating:null});
 }
});

test("Projects reject direct custom effects on the native intelligence binding without implying a fiscal operation",()=>{
 const reason=projectStatTargetIssue({effects:[{type:"stat",stat:"customStats.service",change:1}]},definition);
 assert.match(reason,/read-only.*existing capability system/);
 assert.doesNotMatch(reason,/Treasury|fiscal/);
 assert.match(describeProjectStatTargets(definition),/Service: read-only; no direct Project effect/);
});
