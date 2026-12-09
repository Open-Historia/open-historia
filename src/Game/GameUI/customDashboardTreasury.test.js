import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalizeStatSheetDefinition, assertCustomStatsAsset, serializeStatSheet, statSheetKeys, nativeStatOwnerMetric, CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS, normalizeCustomStatValues } from "../../runtime/statIndexDefinitions.js";
import { resolveNationalStatReading, resolveNationalStatHistoryReading } from "../../runtime/statsMetricBindings.js";
import { buildCustomStatsAssessment } from "../AI/customStatsAssessment.js";
import { projectStatTargetIssue, describeProjectStatTargets } from "../../runtime/projectEngine.js";
import { rankingMetricsFor } from "./countryRanking.js";
import { formatTreasuryWidgetValue } from "./customStatFormatting.js";
import { previewNationalStatsSourceReconciliation } from "../../runtime/statsSourceReconciliation.js";
const definition=normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[
 {key:"factoryCount",label:"Factories",kind:"number",minimum:0},
 {key:"cashWidget",label:"State cash",kind:"currency",nativeMetric:"treasuryCash",minimum:0},
]}]});
const row=definition.sections[0].stats[1];

test("Treasury is an optional private presentation binding, never an assessment or effect target",()=>{
 assert.equal(row.nativeMetric,"treasuryCash");
 assert.deepEqual(statSheetKeys(definition),["factoryCount"]);
 assert.equal(nativeStatOwnerMetric("treasuryCash"),null);
 assert.ok(!CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS.includes("treasuryCash"));
 assert.deepEqual(normalizeCustomStatValues({factoryCount:9,cashWidget:100},definition),{factoryCount:9});
 const assessment=buildCustomStatsAssessment({previous:{economy:{gdp:1e9},population:{total:100000},customStats:{factoryCount:9}},definition});
 assert.ok(!assessment.nativeReadingKeys.includes("treasuryCash"));
 assert.ok(!assessment.customKeys.includes("cashWidget"));
 assert.match(projectStatTargetIssue({effects:[{type:"stat",stat:"customStats.cashWidget",change:1}]},definition),/read-only.*fiscal settlement/);
 assert.match(describeProjectStatTargets(definition),/State cash: read-only; no direct Project effect/);
 assert.deepEqual(resolveNationalStatReading(row,{economy:{gdp:1e9}}),{source:"native",status:"context-required",value:null});
 assert.equal(resolveNationalStatHistoryReading(row,{treasuryCash:123}).value,null);
 assert.ok(!rankingMetricsFor({definition,rows:definition.sections[0].stats}).some(x=>x.stat?.nativeMetric==="treasuryCash"));
 assert.throws(()=>normalizeStatSheetDefinition({version:2,sections:[{key:"e",label:"Economy",stats:[{key:"cash",label:"Cash",kind:"number",nativeMetric:"treasuryCash"}]}]}),/currency display type/);
});

test("legacy cash conflicts remain explicit and never replace the private ledger",()=>{
 const sheet={customStats:{factoryCount:9,cashWidget:100},population:{total:100000},economy:{gdp:1e9}};
 assert.equal(resolveNationalStatReading(row,sheet).status,"review-required");
 const review=previewNationalStatsSourceReconciliation({definition,country:"Latvia",sheet,date:"2026-01-01",round:1});
 assert.equal(review.canApply,false);
 assert.ok(review.blockers.some(x=>x.includes("treasuryCash")));
 assert.equal(sheet.customStats.cashWidget,100);
});

test("custom layout owns widget positions; technical panels are confined to explicit Advanced and Finance",()=>{
 const src=fs.readFileSync(new URL("./stats.jsx",import.meta.url),"utf8");
 const custom=src.slice(src.indexOf("const CustomStatsSheet ="),src.indexOf("const IntelligenceServiceCard ="));
 assert.match(custom,/stat.nativeMetric === "treasuryCash" && reading\?\.status === "context-required"/);
 assert.match(custom,/stat.nativeMetric !== "treasuryCash" \|\| \(!shared && monetary\)/);
 assert.match(custom,/stat.key === "intelligenceService"/);
 const beforeAdvanced=src.slice(src.indexOf("const StatsPaneBody"),src.indexOf("{advancedOpen && ("));
 assert.doesNotMatch(beforeAdvanced,/<NativeStatsCalibrationReview|<StatAssessmentHistory|data-oh-stat-source-review|<NationalTreasuryCard/);
 assert.match(src,/management=\{<div data-oh-stat-management>/);
 assert.match(src,/!statSheetDefinition.custom && worldSnapshot &&/);
 const finance=fs.readFileSync(new URL("./projectFinance.jsx",import.meta.url),"utf8");
 assert.match(finance,/<NationalTreasuryCard target=\{review.actor\} shared=\{false\} own financeOverview \/>/);
});


test("Treasury binding round trips and invalid uploaded types fail closed",()=>{
 const serialized=serializeStatSheet(definition);
 assertCustomStatsAsset(serialized);
 assert.equal(normalizeStatSheetDefinition(serialized).sections[0].stats[1].nativeMetric,"treasuryCash");
 assert.throws(()=>assertCustomStatsAsset({version:2,sections:[{key:"e",label:"Economy",stats:[{key:"cash",label:"Cash",kind:"number",nativeMetric:"treasuryCash"}]}]}),/currency display type/);
});

test("Treasury widget formats actual cents without replacing the exact ledger",()=>{
 assert.equal(formatTreasuryWidgetValue({...row,compact:true},120000000000),"$1.2B");
 assert.equal(formatTreasuryWidgetValue(row,0),"$0.00");
 assert.equal(formatTreasuryWidgetValue({...row,compact:true},"90071992547409931234"),"$900,719,925,474,099,312.34");
 assert.equal(formatTreasuryWidgetValue({...row,compact:true},undefined),"—");
});
