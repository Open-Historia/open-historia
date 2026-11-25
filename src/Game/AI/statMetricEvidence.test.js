import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getStandardStatsAssessmentTool, getGameplayToolForCustomStatSheet, withStatMetricEvidence, withIntelligenceRating } from "./gameplaySchemas.js";
import { statAssessmentContext, appendStatAssessmentReceipt, normalizeStatAssessmentReceipts, visibleStatAssessmentReceipts, resolveStatAssessmentEvidence } from "../../runtime/statAssessmentReceipts.js";
import { mergeCountryStatPatch } from "../../runtime/countryStats.js";
import { buildCustomStatsAssessment, readCustomStatsAssessment, describeCustomMetricEvidence } from "./customStatsAssessment.js";
import { readStandardManualAssessment, readStandardStatsRefresh, describeStatsRefreshEvidence } from "./statsRefresh.js";
import { describeFreshCustomStatEvidence, selectFreshCustomStatEvidence } from "./customStatContinuity.js";
const evidence=[{id:"one",date:"2026-01-08",title:"Industrial shock",description:"Inflation rose."},{id:"two",date:"2026-01-09",title:"Public response",description:"Confidence weakened."}];
const previous=()=>mergeCountryStatPatch(null,{
 capital:"Berlin",continent:"Europe",government:"Republic",leader:"A",stability:70,indexKeys:["industrialResilience"],indices:{industrialResilience:55},
 territorialComponents:[{geography:"Germany",group:"core",population:1000000,gdpPerCapita:10000}],
 economy:{currency:"Euro",gdpGrowth:2,inflation:2,unemployment:5,publicDebt:40,budgetBalance:0},
 population:{annualGrowthRate:1},gdpBreakdown:{agriculture:30,industry:30,services:40},customStats:{cohesion:70,grain:50}
});
const date="2026-01-09",round=2;
const cites=[{metric:"economy.inflation",events:[1]},{metric:"stability",events:[2]}];
test("G5I: standard manual and background readers accept optional metric citations on actual changed authorized readings",()=>{
 const p=previous(),patch={economy:{inflation:4},stability:69};
 for(const result of [readStandardManualAssessment({patch,metricEvidence:cites},p,[],{evidence}),readStandardStatsRefresh({...patch,metricEvidence:cites},p,[],{evidence})]){
   assert.equal(result.error,"");assert.deepEqual(result.patch,patch);
   const context=statAssessmentContext("manual-standard",evidence,evidence,result.metricEvidence);
   const next=appendStatAssessmentReceipt(p,result.sheet,context,{date,round});
   const changes=next.statAssessmentReceipts[0].changes;
   assert.deepEqual(changes,[{metric:"stability",before:70,after:69,evidenceIndexes:[1]},{metric:"economy.inflation",before:2,after:4,evidenceIndexes:[0]}]);
   assert.deepEqual(normalizeStatAssessmentReceipts(JSON.parse(JSON.stringify(next.statAssessmentReceipts))),next.statAssessmentReceipts);
 }
 const omitted=readStandardManualAssessment({patch},p,[],{evidence});
 assert.equal(omitted.error,"");assert.deepEqual(omitted.patch,patch);
});
test("G5I: malformed, duplicate, absent, unchanged and derived citations cannot authorize numeric writes",()=>{
 const p=previous(),patch={economy:{inflation:4},stability:70};
 for(const metricEvidence of [null,{},[{metric:"economy.inflation",events:[0]}],[{metric:"economy.inflation",events:[3]}],[{metric:"economy.inflation",events:[1,1]}],[cites[0],cites[0]],[{metric:"economy.gdpPerCapita",events:[1]}],[{metric:"stability",events:[1]}],[{metric:"economy.unemployment",events:[1]}],[{...cites[0],extra:true}]]){
   const result=readStandardManualAssessment({patch,metricEvidence},p,[],{evidence});
   assert.ok(result.error,JSON.stringify(metricEvidence));assert.equal(result.patch,null);
 }
 const accepted=readStandardManualAssessment({patch,metricEvidence:[cites[0]]},p,[],{evidence});
 assert.equal(accepted.error,"");
 assert.throws(()=>statAssessmentContext("manual-standard",evidence,[...evidence,evidence[0]],accepted.metricEvidence),/assessment receipt/i);
 assert.throws(()=>statAssessmentContext("manual-standard",evidence,[{...evidence[0],description:"Edited"},evidence[1]],accepted.metricEvidence),/assessment receipt/i);
});
const definition={version:2,custom:true,sections:[{key:"national",label:"National",stats:[{key:"cohesion",kind:"index",label:"Cohesion"},{key:"grain",kind:"index",label:"Grain"},{key:"prices",kind:"percentage",nativeMetric:"inflation",label:"Inflation"}]}]};
test("G5I: custom reader uses canonical paths, not display aliases, and only cites established changed readings",()=>{
 const p=previous(),plan=buildCustomStatsAssessment({previous:p,definition,decision:{reason:"changed-canonical-evidence"}});
 const payload={customStats:{cohesion:71},nativeReadings:{inflation:4},metricEvidence:[{metric:"customStats.cohesion",events:[2]},cites[0]]};
 const result=readCustomStatsAssessment(payload,plan,definition,{evidence});
 assert.equal(result.error,"");assert.deepEqual(result.patch,{customStats:{cohesion:71},economy:{inflation:4}});
 const context=statAssessmentContext("manual-custom",evidence,evidence,result.metricEvidence);
 const after=appendStatAssessmentReceipt(p,mergeCountryStatPatch(p,result.patch),context,{date,round});
 const receipt=visibleStatAssessmentReceipts(after,definition,["cohesion"])[0];
 assert.deepEqual(receipt.changes,[{metric:"economy.inflation",before:2,after:4,evidenceIndexes:[0]}]);
 assert.equal(resolveStatAssessmentEvidence(receipt,evidence).length,2);
 assert.ok(readCustomStatsAssessment({...payload,metricEvidence:[{metric:"customStats.prices",events:[1]}]},plan,definition,{evidence}).error);
 assert.ok(readCustomStatsAssessment(payload,plan,definition).error);
});
test("G5I: native adjustments not matching the proposed reading never inherit its citation; old receipts remain valid",()=>{
 const p=previous(),result=readStandardManualAssessment({patch:{economy:{inflation:4}},metricEvidence:[cites[0]]},p,[],{evidence});
 assert.equal(result.error,"");
 const context=statAssessmentContext("manual-standard",evidence,evidence,result.metricEvidence);
 const next=appendStatAssessmentReceipt(p,mergeCountryStatPatch(p,{economy:{inflation:5}}),context,{date,round});
 assert.deepEqual(next.statAssessmentReceipts[0].changes,[{metric:"economy.inflation",before:2,after:5}]);
 const good=appendStatAssessmentReceipt(p,result.sheet,context,{date,round}).statAssessmentReceipts[0];
 for(const indexes of [[],[2],[0,0],["0"]])assert.throws(()=>normalizeStatAssessmentReceipts([{...good,changes:[{...good.changes[0],evidenceIndexes:indexes}]}]),/assessment receipt/i);
});
test("G5I: both renderers number the exact selected evidence in order and retain the character bound",()=>{
 assert.match(describeStatsRefreshEvidence(evidence),/\[1\].*Industrial shock.*\n- \[2\].*Public response/);
 assert.match(describeFreshCustomStatEvidence(evidence),/\[1\].*Industrial shock.*\n- \[2\].*Public response/);
 const many=evidence.map(e=>({...e,description:"x".repeat(1000)}));
 const selected=selectFreshCustomStatEvidence(many,{maxChars:500});
 assert.equal(selected.length,1);assert.ok(describeFreshCustomStatEvidence(many,{maxChars:500}).length<=500);
});

test("G5I: transport adds an optional bounded citation field only to the scoped tool, without changing numeric schema or required fields",()=>{
 const p=previous(),plan=buildCustomStatsAssessment({previous:p,definition,decision:{reason:"changed-canonical-evidence"}});
 const standard=getStandardStatsAssessmentTool([],p);
 const custom=getGameplayToolForCustomStatSheet("countryStatSheet",definition.sections[0].stats,{custom:true,assessment:plan});
 for(const base of [standard,custom]){
   const frozen=JSON.stringify(base);
   assert.equal(withStatMetricEvidence(base,[]),base);
   const tool=withStatMetricEvidence(base,evidence),property=tool.schema.properties.metricEvidence;
   assert.equal(property.type,"array");
   assert.equal(property.items.properties.events.items.maximum,2);
   assert.deepEqual(property.items.required,["metric","events"]);
   assert.equal(property.items.additionalProperties,false);
   assert.deepEqual(tool.schema.required,base.schema.required);
   assert.equal(tool.schema.additionalProperties,false);
   assert.deepEqual(withIntelligenceRating(tool).schema.required,[...base.schema.required,"intelligenceService"]);
   assert.equal(JSON.stringify(base),frozen);
 }
 const result=readStandardManualAssessment({patch:{economy:{inflation:4}},metricEvidence:[cites[0]]},p,[],{evidence,allowMetricEvidence:false});
 assert.match(result.error,/not authorized/);
 assert.ok(readStandardManualAssessment({patch:{economy:{inflation:4},metricEvidence:[cites[0]]}},p,[],{evidence}).error);
});

test("G5I: unique canonical event mapping preserves indexes even when other shown IDs are unavailable",()=>{
 const p=previous(),shown=[{id:"missing",title:"Unavailable"},...evidence];
 const result=readStandardManualAssessment({patch:{economy:{inflation:4}},metricEvidence:[{metric:"economy.inflation",events:[3,2]}]},p,[],{evidence:shown});
 assert.equal(result.error,"");
 const context=statAssessmentContext("manual-standard",shown,evidence,result.metricEvidence);
 const row=appendStatAssessmentReceipt(p,result.sheet,context,{date,round}).statAssessmentReceipts[0];
 assert.deepEqual(row.evidenceRefs.map(ref=>ref.id),["one","two"]);
 assert.deepEqual(row.changes[0].evidenceIndexes,[0,1]);
 assert.equal(row.shownCount,3);
 assert.deepEqual(resolveStatAssessmentEvidence(row,evidence,new Set(["one"])).map(e=>e.id),["two"]);
});

test("G5I: all live scoped readers and persistence routes carry native citations without exposing receipts to shared sessions",()=>{
 const src=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
 assert.ok(src.includes('withStatMetricEvidence(selectedTool, scoped ? scoped.evidence : variables?.statsCustomAssessmentOptions?.evidence)'));
 assert.ok(src.includes('statAssessmentContext("manual-custom", shown, live.events, reading.metricEvidence)'));
 assert.ok(src.includes('statAssessmentContext("manual-standard", shown, live.events, reading.metricEvidence)'));
 assert.ok(src.includes('statAssessmentContext(definition.custom ? "background-custom" : "background-standard", shown, latest.events, metricEvidence)'));
 assert.equal(src.split("metricEvidence = reading.metricEvidence;").length-1,2);
 assert.ok(src.includes('const receiptContext = scoped && !inSharedGame() && !hostingSharedGame() ? assessmentContext : undefined;'));
 const ui=readFileSync(new URL("../GameUI/StatAssessmentHistory.jsx",import.meta.url),"utf8");
 assert.ok(ui.includes('change.evidenceIndexes.map(index =>'));
 assert.ok(ui.includes('if (!own || shared || unseen.size) return null;'));
 assert.ok(ui.includes('if(!receipts?.length)return layoutWidget?'));
 assert.ok(ui.includes('No recorded changes yet'));
 assert.ok(ui.indexOf('if (!own || shared || unseen.size) return null;') < ui.indexOf('if(!receipts?.length)return layoutWidget?'));
});

const latvia=JSON.parse(readFileSync(new URL("./fixtures/latviaMetricEvidenceRepro.json",import.meta.url),"utf8"));
const latviaDefinition={version:2,custom:true,sections:[{key:"national",label:"National",stats:[
 {key:"population",label:"Population",nativeMetric:"totalPopulation",kind:"number"},
 {key:"growth",label:"Annual population growth",nativeMetric:"annualPopulationGrowth",kind:"percentage"},
 {key:"gdpGrowth",label:"GDP growth",nativeMetric:"gdpGrowth",kind:"percentage"},
 {key:"unemployment",label:"Unemployment",nativeMetric:"unemployment",kind:"percentage"},
]}]};
test("Latvia GM migration: all six captured identifier failures resolve to canonical receipt paths",()=>{
 const p=latvia.baseline,plan=buildCustomStatsAssessment({previous:p,definition:latviaDefinition,decision:{reason:"changed-canonical-evidence"}});
 const prompt=describeCustomMetricEvidence(plan);
 assert.match(prompt,/backend.population/);assert.match(prompt,/nativeReadings.annualPopulationGrowth/);
 for(const {seq,payload} of latvia.responses){
  const result=readCustomStatsAssessment(payload,plan,latviaDefinition,{evidence:latvia.evidence});
  assert.equal(result.error,"",String(seq)+": "+result.error);
  assert.equal(result.patch.population.total,payload.backend.population);
  assert.equal(result.patch.population.annualGrowthRate,payload.nativeReadings.annualPopulationGrowth);
  assert.equal(result.metricEvidence.length,payload.metricEvidence.length);
  assert.equal(result.metricEvidence[0].metric,"population.total");
  assert.equal(result.metricEvidence[1].metric,"population.annualGrowthRate");
  const context=statAssessmentContext("manual-custom",latvia.evidence,latvia.evidence,result.metricEvidence);
  const after=appendStatAssessmentReceipt(p,mergeCountryStatPatch(p,result.patch),context,{date:"2026-01-01",round:1});
  assert.ok(after.statAssessmentReceipts[0].changes.some(change=>change.metric==="population.annualGrowthRate"&&change.evidenceIndexes[0]===0));
 }
});
test("custom evidence aliases cannot bypass write authority, baseline, duplicates or shown events",()=>{
 const p=latvia.baseline,plan=buildCustomStatsAssessment({previous:p,definition:latviaDefinition,decision:{reason:"changed-canonical-evidence"}});
 const read=metricEvidence=>readCustomStatsAssessment({backend:{population:1630000},nativeReadings:{annualPopulationGrowth:6.5},metricEvidence},plan,latviaDefinition,{evidence:latvia.evidence});
 const cite=(metric,events=[1])=>({metric,events});
 for(const rows of [[cite("backend.population"),cite("population.total")],[cite("nativeReadings.annualPopulationGrowth"),cite("annualPopulationGrowth")],[cite("nativeReadings.gdpGrowthMonthly")],[cite("growth")],[cite("nativeReadings.unemployment")],[cite("backend.population",[2])],[cite("backend.population",[1,1])],[cite("economy.gdpPerCapita")]]){
  const result=read(rows);assert.ok(result.error,JSON.stringify(rows));assert.equal(result.patch,null);
 }
 assert.match(read([cite("backend.population"),cite("population.total")]).error,/repeats population.total/);
 const missing={...p,population:{total:p.population.total}};
 const repair=buildCustomStatsAssessment({previous:missing,definition:latviaDefinition,decision:{reason:"changed-canonical-evidence"}});
 assert.doesNotMatch(describeCustomMetricEvidence(repair),/nativeReadings.annualPopulationGrowth/);
 assert.match(readCustomStatsAssessment({nativeReadings:{annualPopulationGrowth:1},metricEvidence:[cite("annualPopulationGrowth")]},repair,latviaDefinition,{evidence:latvia.evidence}).error,/no established reading/);
 const ambiguous={...latviaDefinition,sections:[{key:"national",label:"National",stats:[...latviaDefinition.sections[0].stats.map(row=>row.key==="population"?{...row,key:"headcount"}:row),{key:"population",label:"Independent stock",kind:"number"}]}]};
 const prior={...p,customStats:{population:2}},ambiguousPlan=buildCustomStatsAssessment({previous:prior,definition:ambiguous,decision:{reason:"changed-canonical-evidence"}});
 const payload={backend:{population:1630000},customStats:{population:3}};
 assert.match(readCustomStatsAssessment({...payload,metricEvidence:[cite("population")]},ambiguousPlan,ambiguous,{evidence:latvia.evidence}).error,/ambiguous metric/);
 assert.equal(readCustomStatsAssessment({...payload,metricEvidence:[cite("backend.population"),cite("customStats.population")]},ambiguousPlan,ambiguous,{evidence:latvia.evidence}).error,"");
});
