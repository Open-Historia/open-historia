/*! Open Historia - Country Editor custom Stats V2 regression. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  countryCustomStatEditFromForm,
  countryCustomStatFormFromSheet,
  countryNativeStatEditBlocker,
  countryEditorTreasuryText,
} from "./countryEditorStats.js";
import { mergeCountryStatPatch } from "../../runtime/countryStats.js";

const definition = {
  custom: true,
  sections: [
    {key:"population",label:"Population",stats:[
      {key:"totalPopulation",label:"Total population",kind:"number",decimals:0,minimum:0},
    ]},
    {key:"national",label:"National",stats:[
      {key:"nationalStability",label:"National stability",kind:"index"},
      {key:"intelligenceService",label:"Intelligence service",kind:"index"},
      {key:"customMetric",label:"Author-owned metric",kind:"number",decimals:2,minimum:-10,maximum:1000},
    ]},
    {key:"economy",label:"Economy",stats:[
      {key:"gdp",label:"GDP",kind:"currency",decimals:1,minimum:0},
      {key:"budgetBalance",label:"Budget balance",kind:"percentage",decimals:1,minimum:-1000,maximum:1000},
    ]},
  ],
};
const sheet = {
  population:{total:142985311}, economy:{gdp:1793750000000,publicDebt:32,budgetBalance:7},
  customStats:{totalPopulation:142985311,nationalStability:62,intelligenceService:98,gdp:1793750000000,
    budgetBalance:7,customMetric:0,obsoleteMetric:401},
  continuity:{assessedRound:324,customStatFingerprint:"recorded-source"},
  statsSchemaVersion:5,
};

test("custom sheet with no territorialComponents exposes its exact authored values, including true zero and unset",()=>{
  const form=countryCustomStatFormFromSheet({sheet,definition,liveIntelligence:75});
  assert.equal(form.totalPopulation,"142985311");
  assert.equal(form.gdp,"1793750000000");
  assert.equal(form.customMetric,"0");
  assert.equal(form.intelligenceService,"75","National panel uses the native live intelligence rating");
  assert.equal(Object.hasOwn(form,"obsoleteMetric"),false);
  assert.deepEqual(countryCustomStatEditFromForm({form,loaded:form,definition,liveIntelligence:75}),
    {patch:null,intelligenceRating:null});
});

test("editing one custom metric preserves hidden backend, unknown custom metrics and continuity",()=>{
  const loaded=countryCustomStatFormFromSheet({sheet,definition,liveIntelligence:75});
  const form={...loaded,nationalStability:"80"};
  const {patch,intelligenceRating}=countryCustomStatEditFromForm({form,loaded,definition,liveIntelligence:75});
  assert.deepEqual(patch,{customStats:{nationalStability:80}});
  assert.equal(intelligenceRating,null);
  const next=mergeCountryStatPatch(sheet,patch);
  assert.equal(next.customStats.nationalStability,80);
  assert.equal(next.customStats.customMetric,0);
  assert.equal(next.customStats.obsoleteMetric,401);
  assert.deepEqual(next.population,sheet.population);
  assert.equal(next.economy.gdp,sheet.economy.gdp);
  assert.equal(next.continuity.customStatFingerprint,sheet.continuity.customStatFingerprint);
  assert.equal(next.territorialComponents,undefined);
});

test("GDP visibly changes only the explicitly chosen custom metric, never silently changes hidden native backend",()=>{
  const loaded=countryCustomStatFormFromSheet({sheet,definition,liveIntelligence:75});
  const {patch}=countryCustomStatEditFromForm({loaded,form:{...loaded,gdp:"1850000000000"},definition,liveIntelligence:75});
  assert.deepEqual(patch,{customStats:{gdp:1850000000000}});
  const next=mergeCountryStatPatch(sheet,patch);
  assert.equal(next.customStats.gdp,1850000000000);
  assert.equal(next.economy.gdp,1793750000000);
});

test("native Intelligence Service editing targets live rating instead of misleading obsolete custom copy",()=>{
  const loaded=countryCustomStatFormFromSheet({sheet,definition,liveIntelligence:75});
  const result=countryCustomStatEditFromForm({loaded,form:{...loaded,intelligenceService:"83"},definition,liveIntelligence:75});
  assert.deepEqual(result,{patch:null,intelligenceRating:83});
  const noRatingLoaded=countryCustomStatFormFromSheet({sheet,definition,liveIntelligence:null});
  assert.equal(noRatingLoaded.intelligenceService,"98");
  assert.deepEqual(countryCustomStatEditFromForm({
    loaded:noRatingLoaded,form:{...noRatingLoaded,intelligenceService:"85"},definition,liveIntelligence:null,
  }),{patch:{customStats:{intelligenceService:85}},intelligenceRating:null});
});

test("custom metric validation is fail-closed for blank, range, nonfinite, and unsupported precision",()=>{
  const loaded=countryCustomStatFormFromSheet({sheet,definition});
  const changed=(key,value)=>countryCustomStatEditFromForm({
    loaded,form:{...loaded,[key]:value},definition,
  });
  assert.throws(()=>changed("nationalStability",""),/cannot be cleared/);
  assert.throws(()=>changed("nationalStability","140"),/between 0 and 100/);
  assert.throws(()=>changed("customMetric","1.234"),/at most 2 decimal/);
  assert.throws(()=>changed("customMetric","Infinity"),/must be a number/);
  assert.deepEqual(changed("customMetric","-4.75").patch,{customStats:{customMetric:-4.75}});
  assert.deepEqual(changed("customMetric","0").patch,null,"unchanged explicit zero must not generate a patch");
});

test("blank custom-era metrics are not automatically filled; only explicitly entered ones are written",()=>{
  const minimal={customStats:{nationalStability:20}};
  const loaded=countryCustomStatFormFromSheet({sheet:minimal,definition});
  assert.equal(loaded.gdp,"");
  assert.equal(loaded.customMetric,"");
  const edited=countryCustomStatEditFromForm({loaded,form:{...loaded,customMetric:"0"},definition});
  assert.deepEqual(edited.patch,{customStats:{customMetric:0}});
  assert.equal(Object.hasOwn(edited.patch.customStats,"gdp"),false);
});

test("the old standard Stats editor is not replaced by custom mode",()=>{
  const standard={custom:false,sections:[]};
  assert.deepEqual(countryCustomStatFormFromSheet({sheet,definition:standard}),{});
  assert.deepEqual(countryCustomStatEditFromForm({form:{gdp:"10"},definition:standard}),
    {patch:null,intelligenceRating:null});
});

// Exact failure shape from the January 8 French campaign: presentation keys
// belong to existing native fields, not independent customStats readings.
const boundDefinition = {custom:true,version:2,sections:[{key:"native",label:"Native",stats:[
 {key:"nationalStability",label:"National stability",kind:"index",nativeMetric:"nationalStability"},
 {key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp",decimals:1},
 {key:"gdpGrowth",label:"GDP growth",kind:"percentage",nativeMetric:"gdpGrowth",decimals:1},
 {key:"gdpPerCapita",label:"GDP per capita",kind:"currency",nativeMetric:"gdpPerCapita"},
 {key:"nationalTreasury",label:"Treasury",kind:"currency",nativeMetric:"treasuryCash"},
 {key:"populationChange",label:"Population change",kind:"percentage",nativeMetric:"annualPopulationGrowth",decimals:1},
 {key:"railwayNetwork",label:"Railway network",kind:"number",decimals:0},
]} ]};
const nativeSheet = {stability:70,economy:{gdp:94074767042,gdpGrowth:2,gdpPerCapita:1515.2},population:{total:62087477,annualGrowthRate:0.2},territorialScope:"mapped",territorialComponents:[{geography:"Paris",group:"core",population:62087477,gdpPerCapita:1515.2}],customStats:{railwayNetwork:41000}};
const boundForm=(sheet=nativeSheet)=>countryCustomStatFormFromSheet({sheet,definition:boundDefinition,treasuryCash:"197161666.67"});
test("P0: bound editor reads native values, independent values and exact ledger cash without duplicate writes",()=>{
 const loaded=boundForm();
 assert.deepEqual(loaded,{nationalStability:"70",gdp:"94074767042",gdpGrowth:"2",gdpPerCapita:"1515.2",nationalTreasury:"197161666.67",populationChange:"0.2",railwayNetwork:"41000"});
 const edit=countryCustomStatEditFromForm({sheet:nativeSheet,form:{...loaded,nationalStability:"74",gdpGrowth:"3.5",populationChange:"0",railwayNetwork:"42000"},loaded,definition:boundDefinition});
 assert.deepEqual(edit.patch,{stability:74,economy:{gdpGrowth:3.5},population:{annualGrowthRate:0},customStats:{railwayNetwork:42000}});
 const next=mergeCountryStatPatch(nativeSheet,edit.patch);
 assert.equal(next.stability,74);assert.equal(next.economy.gdpGrowth,3.5);assert.equal(next.population.annualGrowthRate,0);
 assert.deepEqual(next.customStats,{railwayNetwork:42000});
 assert.deepEqual(countryCustomStatEditFromForm({sheet:nativeSheet,form:loaded,loaded,definition:boundDefinition}),{patch:null,intelligenceRating:null});
});
test("P0: changing native Treasury or derived GDP per capita cannot create a custom copy",()=>{
 const loaded=boundForm();
 for(const key of ["nationalTreasury","gdpPerCapita"])assert.throws(()=>countryCustomStatEditFromForm({sheet:nativeSheet,loaded,form:{...loaded,[key]:"169034350"},definition:boundDefinition}),/owned|ledger|Calculated/);
 const bad={...nativeSheet,customStats:{...nativeSheet.customStats,nationalTreasury:169034350,nationalStability:80}};
 const badForm=boundForm(bad);
 assert.equal(badForm.nationalTreasury,"197161666.67");assert.equal(badForm.nationalStability,"");
 assert.throws(()=>countryCustomStatEditFromForm({sheet:bad,loaded:badForm,form:{...badForm,nationalStability:"75"},definition:boundDefinition}),/conflicting statistic source/);
 assert.throws(()=>countryCustomStatEditFromForm({sheet:bad,loaded:badForm,form:{...badForm,nationalTreasury:"2"},definition:boundDefinition}),/conflicting statistic source/);
 assert.equal(bad.customStats.nationalTreasury,169034350);
 assert.equal(countryEditorTreasuryText({status:"settled",asOfDate:"1912-01-08",liquidCashMinor:"999999999999999999999999999999"},"1912-01-08"),"9999999999999999999999999999.99");
 assert.equal(countryEditorTreasuryText({status:"unavailable",liquidCashMinor:19716166667},"1912-01-08"),"");
 assert.equal(countryEditorTreasuryText({status:"settled",asOfDate:"1912-01-07",liquidCashMinor:19716166667},"1912-01-08"),"");
});
test("P0: native edits respect fresh canonical values, baseline ownership and bounds",()=>{
 const loaded=boundForm();
 const save=(sheet,fields)=>countryCustomStatEditFromForm({sheet,loaded,form:{...loaded,...fields},definition:boundDefinition});
 assert.throws(()=>save({...nativeSheet,stability:69},{nationalStability:"80"}),/changed while/);
 assert.throws(()=>save({...nativeSheet,territorialComponents:undefined},{gdp:"120000000000"}),/territorial baseline/);
 assert.throws(()=>save(nativeSheet,{gdp:"0"}),/whole-unit aggregate/);
 assert.throws(()=>save(nativeSheet,{nationalStability:"120"}),/between 0 and 100/);
 assert.throws(()=>save(nativeSheet,{populationChange:""}),/cannot be cleared/);
 assert.deepEqual(save(nativeSheet,{gdp:"100000000000"}).patch,{economy:{gdp:100000000000}});
});
