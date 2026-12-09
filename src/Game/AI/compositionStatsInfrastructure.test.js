import test from "node:test";
import assert from "node:assert/strict";
import {normalizeStatSheetDefinition,flattenStatSheetRows,readCompositionValue,compositionCounts,illustrativeComposition,statsWidgetAppearances} from "../../runtime/statIndexDefinitions.js";
import {mergeCountryStatPatch,normalizeCountryStatSheet,buildCountryStatHistorySample,isCompleteCustomCountryStatSheet} from "../../runtime/countryStats.js";
import {normalizeWorldState,applyCountryStatPatchToWorld} from "../../runtime/gameState.js";
import {resolveNationalStatReading} from "../../runtime/statsMetricBindings.js";
import {statAssessmentContext} from "../../runtime/statAssessmentReceipts.js";
import {buildCustomStatsAssessment,readCustomStatsAssessment,decodeFixedCompositionTransport,decodeTaskFixedCompositions} from "./customStatsAssessment.js";
import {getGameplayToolForCustomStatSheet} from "./gameplaySchemas.js";
import {countryCustomStatFormFromSheet,countryCustomStatEditFromForm,compositionEditorKey} from "../GameUI/countryEditorStats.js";
import {designerShortcut} from "../GameUI/designerEditHistory.js";
const categories=Array.from({length:40},(_,i)=>({key:"species"+i,label:"Species "+i,color:"#60a5fa"}));
const row={key:"speciesMix",label:"Species",kind:"composition",composition:{categories,totalMetric:"totalPopulation"}};
const definition=normalizeStatSheetDefinition({version:2,sections:[{key:"national",label:"National",stats:[row,{key:"grain",label:"Grain",kind:"number"}]}]},{fallbackStandard:false});
const metric=flattenStatSheetRows(definition)[0],value=illustrativeComposition(metric.composition);
const prior=()=>mergeCountryStatPatch(null,{population:{total:100003},economy:{gdp:2e9},customStats:{grain:5}});
test("forty stable categories survive authored normalization and generate exact bounded schema",()=>{
 assert.equal(metric.composition.categories.length,40);
 assert.deepEqual(normalizeStatSheetDefinition(JSON.parse(JSON.stringify(definition))),definition);
 assert.deepEqual(statsWidgetAppearances(metric),["donut","pie","stacked","table"]);
 const plan=buildCustomStatsAssessment({previous:prior(),definition,decision:{reason:"legacy-baseline"}});
 assert.deepEqual(plan.requiredCustomKeys,["speciesMix"]);
 const schema=getGameplayToolForCustomStatSheet("countryStatSheet",flattenStatSheetRows(definition),{custom:true,assessment:plan}).schema.properties.customStats.properties.speciesMix;
 assert.equal(schema.properties.shares.required.length,40);
 assert.equal(schema.properties.shares.additionalProperties,false);
});
test("native assessment rejects partial, unknown, fractional and wrong-sum distributions without touching prior state",()=>{
 const previous=prior(),plan=buildCustomStatsAssessment({previous,definition,decision:{reason:"legacy-baseline"}});
 const bads=[{...value,shares:{...value.shares,species0:249}},{...value,shares:{...value.shares,species0:250.5}},{...value,shares:{...value.shares,alien:0}}, {kind:"composition",shares:{species0:10000}}];
 for(const bad of bads){
  assert.equal(readCompositionValue(bad,metric.composition),null);
  assert.notEqual(readCustomStatsAssessment({customStats:{speciesMix:bad}},plan,definition).error,"");
  // A generic world ledger has no scenario schema. It rejects malformed
  // distributions, while the assessment validator above rejects foreign IDs.
  if(!readCompositionValue(bad))assert.throws(()=>mergeCountryStatPatch(previous,{customStats:{speciesMix:bad,grain:999}}),/composition/i);
 }
 assert.equal(previous.customStats.grain,5);
 assert.equal(previous.customStats.speciesMix,undefined);
});
test("accepted composition travels through world write, receipt, save roundtrip, history and native total",()=>{
 const previous=prior(),plan=buildCustomStatsAssessment({previous,definition,decision:{reason:"legacy-baseline"}});
 const accepted=readCustomStatsAssessment({customStats:{speciesMix:value}},plan,definition);
 assert.equal(accepted.error,"");
 const world=normalizeWorldState({countryStats:{Germany:previous}});
 const next=applyCountryStatPatchToWorld(world,"Germany",accepted.patch,{assessmentContext:statAssessmentContext("manual-custom",[],[]),date:"2026-01-08",round:2});
 assert.deepEqual(next.customStats.speciesMix,value);
 assert.deepEqual(next.statAssessmentReceipts.at(-1).changes.find(c=>c.metric==="customStats.speciesMix").after,value);
 const restored=normalizeCountryStatSheet(JSON.parse(JSON.stringify(next)));
 assert.deepEqual(restored.customStats.speciesMix,value);
 assert.equal(isCompleteCustomCountryStatSheet(restored,definition),true);
 assert.equal(resolveNationalStatReading(metric,restored).status,"ready");
 const sample=buildCountryStatHistorySample(restored,{date:"2026-01-08",round:2});
 assert.deepEqual(sample.customStats.speciesMix,value);
 const counts=compositionCounts(value,restored.population.total);
 assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),restored.population.total);
 const refresh=buildCustomStatsAssessment({previous:restored,definition,decision:{reason:"changed-canonical-evidence"}});
 assert.deepEqual(readCustomStatsAssessment({customStats:{speciesMix:JSON.parse(JSON.stringify(value))}},refresh,definition).patch,{});
});
test("changing category identity cannot silently replace a recorded reading",()=>{
 const previous=mergeCountryStatPatch(prior(),{customStats:{speciesMix:value}});
 const changed=normalizeStatSheetDefinition({version:2,sections:[{key:"national",label:"National",stats:[{...row,composition:{...row.composition,categories:categories.map((c,i)=>i===0?{...c,key:"newSpecies"}:c)}},{key:"grain",label:"Grain",kind:"number"}]}]},{fallbackStandard:false});
 const plan=buildCustomStatsAssessment({previous,definition:changed,decision:{reason:"changed-canonical-evidence"}});
 assert.deepEqual(plan.compositionConflicts,["speciesMix"]);
 assert.ok(!plan.customKeys.includes("speciesMix"));
 assert.equal(isCompleteCustomCountryStatSheet(previous,changed),false);
 assert.throws(()=>mergeCountryStatPatch(previous,{customStats:{speciesMix:illustrativeComposition(flattenStatSheetRows(changed)[0].composition)}}),/explicit review/);
});
test("country editor accepts complete shares and rejects incomplete or non-summing edits",()=>{
 const loaded=countryCustomStatFormFromSheet({sheet:prior(),definition});
 const form={...loaded,...Object.fromEntries(categories.map(c=>[compositionEditorKey(row.key,c.key),"2.5"]))};
 const patch=countryCustomStatEditFromForm({form,loaded,definition}).patch;
 assert.deepEqual(patch.customStats.speciesMix,value);
 assert.throws(()=>countryCustomStatEditFromForm({form:{...form,[compositionEditorKey(row.key,categories[0].key)]:"2.49"},loaded,definition}),/100%/);
});
test("shortcut scope preserves text editing and allows native save",()=>{
 const event=(key,extra={})=>({key,target:{closest:()=>null},...extra});
 assert.equal(designerShortcut(event("x",{ctrlKey:true})),"cut");
 assert.equal(designerShortcut(event("d",{ctrlKey:true})),"duplicate");
 assert.equal(designerShortcut(event("Delete")),"delete");
 assert.equal(designerShortcut(event("l")),"lock");
 assert.equal(designerShortcut(event("?")),"help");
 assert.equal(designerShortcut(event("x",{ctrlKey:true,target:{closest:()=>({})}})),null);
 assert.equal(designerShortcut(event("s",{ctrlKey:true,target:{closest:()=>({})}})),"save");
});

test("live USA fixed composition transport: exact bare ID map is losslessly decoded, not persisted untagged",()=>{
 const shares={cat133ce8ba283d45789234b:1500,cat18629aed505e48adaaa06:1100,cat6aafe2ae497148dd9d74f:600,cat7ccdf5390dc24ae4ad6bf:4300,cat7ecf9b4d0dee431a85235:1800,cat841b9e469c3648adb2b9b:200,cateef70feb3d3e496ca49f3:500};
 const config={categories:Object.keys(shares).map((key,i)=>({key,label:"Category "+i,color:"#60a5fa"}))};
 const def=normalizeStatSheetDefinition({version:2,sections:[{key:"energy",label:"Energy",stats:[{key:"electricityGenerationMix",label:"Electricity generation mix",kind:"composition",composition:config}]}]},{fallbackStandard:false});
 const previous=prior(),plan=buildCustomStatsAssessment({previous,definition:def,decision:{reason:"legacy-baseline"}});
 const raw={electricityGenerationMix:shares},canonical=readCompositionValue({kind:"composition",shares},config);
 assert.equal(readCompositionValue(shares,config),null,"native ledger shape stays strict");
 assert.deepEqual(decodeFixedCompositionTransport(raw,def),{electricityGenerationMix:canonical});
 assert.equal(raw.electricityGenerationMix,shares);
 const accepted=readCustomStatsAssessment({customStats:raw},plan,def);
 assert.equal(accepted.error,"");assert.deepEqual(accepted.patch.customStats.electricityGenerationMix,canonical);
 assert.deepEqual(mergeCountryStatPatch(previous,accepted.patch).customStats.electricityGenerationMix,canonical);
 const gm={countryStatPatches:[{patch:{customStats:raw}}],events:[{impacts:{polityChanges:[{stats:{customStats:raw}}]}}]};
 decodeTaskFixedCompositions("gameMaster",gm,def);
 assert.deepEqual(gm.countryStatPatches[0].patch.customStats.electricityGenerationMix,canonical);
 assert.deepEqual(gm.events[0].impacts.polityChanges[0].stats.customStats.electricityGenerationMix,canonical);
 const first=Object.keys(shares)[0],missing={...shares};delete missing[first];
 for(const bad of [missing,{...shares,[first]:1501},{...shares,[first]:1500.5},{...shares,[first]:"1500"},{...shares,alien:0},{...shares,kind:"composition"},{kind:"composition",shares,extra:true}]){
  const attempt={electricityGenerationMix:bad};
  assert.equal(decodeFixedCompositionTransport(attempt,def),attempt);
  const invalid=readCustomStatsAssessment({customStats:attempt},plan,def);
  assert.notEqual(invalid.error,"");assert.equal(invalid.patch,null);
 }
 assert.match(readCustomStatsAssessment({customStats:{electricityGenerationMix:{...shares,[first]:1501}}},plan,def).error,/10001 instead of 10000/);
 const dynamicDef=normalizeStatSheetDefinition({version:2,sections:[{key:"energy",label:"Energy",stats:[{key:"electricityGenerationMix",label:"Mix",kind:"composition",composition:{mode:"dynamic",maxCategories:5}}]}]},{fallbackStandard:false});
 const ambiguous={electricityGenerationMix:{Hydro:9000,Other:1000}};
 assert.equal(decodeFixedCompositionTransport(ambiguous,dynamicDef),ambiguous);
});
