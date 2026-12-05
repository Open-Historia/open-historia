import test from "node:test";
import assert from "node:assert/strict";
import { normalizeStatSheetDefinition, serializeStatSheet, defaultStatsLayout, addStatsWidget } from "../../runtime/statIndexDefinitions.js";
import { advancedStatsValue, moveStatsItem, stepStatsItem, addStatsSection, addStatsMetric, patchStatsMetric, patchStatsSection, removeStatsItem, statsRemovalDependencies, statsDraftSaveIssue, suggestStatsBindings, applyStatsBindingSuggestions, addCompositionCategories, rememberCompositionModes, compositionModeDraft } from "./advancedStatsDraft.js";
import {copyStatColorStyle,statColorStylePatch} from "./statColorEditorModel.js";
import {initialDesignerHistory,recordDesignerEdit,replayDesignerEdit} from "./designerEditHistory.js";
const fixture = () => normalizeStatSheetDefinition({sections:[
 {key:"economy",label:"Economy",stats:[
  {key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"},
  {key:"cash",label:"Treasury",kind:"currency",nativeMetric:"treasuryCash"},
  {key:"factories",label:"Factories",kind:"number"},
 ]},
 {key:"population",label:"Population",stats:[{key:"people",label:"Population",kind:"number",nativeMetric:"totalPopulation"}]},
]}).sections;
const order = sections => sections.map(s=>[s.key,s.stats.map(r=>r.key)]);
test("metric moves before and after visible targets, including downward and cross-section",()=>{
 const base=fixture(),moved=moveStatsItem(base,{type:"metric",key:"gdp"},{type:"metric",section:"economy",key:"factories",after:true});
 assert.deepEqual(order(moved),[["economy",["cash","factories","gdp"]],["population",["people"]]]);
 const crossed=moveStatsItem(moved,{type:"metric",key:"gdp"},{type:"metric",section:"population",key:"people",after:false});
 assert.deepEqual(order(crossed),[["economy",["cash","factories"]],["population",["gdp","people"]]]);
 assert.equal(crossed[1].stats[0],base[0].stats[0]);
 assert.deepEqual(order(base),[["economy",["gdp","cash","factories"]],["population",["people"]]]);
 assert.deepEqual(order(normalizeStatSheetDefinition(serializeStatSheet(advancedStatsValue(crossed))).sections),order(crossed));
});
test("section reorder and keyboard movement share the same operation",()=>{
 const base=fixture(),moved=stepStatsItem(base,{type:"section",key:"economy"},1);
 assert.deepEqual(moved.map(s=>s.key),["population","economy"]);
 assert.deepEqual(order(stepStatsItem(base,{type:"metric",key:"factories"},1)),[["economy",["gdp","cash"]],["population",["factories","people"]]]);
 assert.equal(moveStatsItem(base,{type:"metric",key:"cash"},{type:"metric",section:"missing"}),base);
});
test("full sections and self drops do not mutate the draft",()=>{
 const base=fixture();base[1].stats=Array.from({length:20},(_,i)=>({key:"a"+i,label:"A"+i,kind:"number"}));
 assert.equal(moveStatsItem(base,{type:"metric",key:"cash"},{type:"metric",section:"population"}),base);
 assert.equal(moveStatsItem(base,{type:"metric",key:"cash"},{type:"metric",section:"economy",key:"cash"}),base);
});
test("empty groups are visible draft destinations, explicitly blocked at Save",()=>{
 const base=fixture(),added=addStatsSection(base,"Industry");
 assert.match(statsDraftSaveIssue(advancedStatsValue(added.sections)),/at least one statistic/);
 const created=addStatsMetric(added.sections,added.key,"Factories","number");
 assert.equal(created.key,"factories2");
 assert.equal(statsDraftSaveIssue(advancedStatsValue(created.sections)),"");
 assert.equal(patchStatsSection(created.sections,added.key,{label:"Manufacturing",key:"other"}).at(-1).key,added.key);
});
test("identity is stable and native constraints cannot be changed by an inspector",()=>{
 const base=fixture(),renamed=patchStatsMetric(base,"gdp",{label:"Economic output",key:"other"});
 assert.equal(renamed[0].stats[0].key,"gdp");
 assert.equal(renamed[0].stats[0].nativeMetric,"gdp");
 assert.throws(()=>patchStatsMetric(base,"gdp",{minimum:1}),/fixed value bounds/);
 assert.throws(()=>patchStatsMetric(base,"cash",{kind:"number"}),/Disconnect/);
 assert.throws(()=>patchStatsMetric(base,"factories",{nativeMetric:"gdp"}),/matching statistic type/);
 assert.equal(patchStatsMetric(base,"factories",{nativeMetric:"totalPopulation"})[0].stats[2].nativeMetric,"totalPopulation");
 assert.equal(base[0].stats[2].nativeMetric,undefined);
});
test("growth dependencies survive reorder and invalid removal or binding is rejected",()=>{
 const base=normalizeStatSheetDefinition({sections:[{key:"e",label:"Economy",stats:[
  {key:"stock",label:"Stock",kind:"number",compoundGrowth:{rateKey:"rate",period:"year"}},
  {key:"rate",label:"Rate",kind:"percentage",minimum:-10,maximum:20}
 ]}]}).sections;
 const moved=stepStatsItem(base,{type:"metric",key:"stock"},1);
 assert.deepEqual(advancedStatsValue(moved).sections[0].stats[1].compoundGrowth,{rateKey:"rate",period:"year"});
 assert.throws(()=>removeStatsItem(base,{type:"metric",key:"rate"}));
 assert.throws(()=>patchStatsMetric(base,"stock",{nativeMetric:"totalPopulation"}));
 assert.throws(()=>removeStatsItem(base,{type:"section",key:"e"}));
});

test("inspector refuses reversed bounds and fractional decimals",()=>{
 const base=fixture();
 assert.throws(()=>patchStatsMetric(base,"factories",{minimum:10,maximum:2}),/Minimum cannot exceed maximum/);
 assert.throws(()=>patchStatsMetric(base,"factories",{decimals:1.5}),/whole number/);
});

test("reviewed binding suggestions use compatible exact keys and explicit time units, never fuzzy labels",()=>{
 const base=normalizeStatSheetDefinition({sections:[{key:"e",label:"Economy",stats:[
  {key:"gdp",label:"GDP",kind:"currency"},
  {key:"gdpGrowthPerMonth",label:"Monthly",kind:"percentage"},
  {key:"populationGrowthRate",label:"Population growth",description:"Calculated each year.",kind:"percentage"},
  {key:"foo",label:"GDP",kind:"currency"},
  {key:"treasuryCash",label:"Private cash",kind:"currency",nativeMetric:"treasuryCash"},
  {key:"unemployment",label:"Other",kind:"number"},
 ]}]}).sections;
 const suggested=suggestStatsBindings(base);
 assert.deepEqual(suggested.map(x=>[x.key,x.nativeMetric]),[["gdp","gdp"],["gdpGrowthPerMonth","gdpGrowthMonthly"],["populationGrowthRate","annualPopulationGrowth"]]);
 const next=applyStatsBindingSuggestions(base,["gdpGrowthPerMonth","gdp"]);
 assert.equal(next[0].stats[0].nativeMetric,"gdp");
 assert.equal(next[0].stats[1].nativeMetric,"gdpGrowthMonthly");
 assert.equal(next[0].stats[2].nativeMetric,undefined);
 assert.equal(base[0].stats[0].nativeMetric,undefined);
 assert.throws(()=>applyStatsBindingSuggestions(base,["gdp","foo"]),/Review the current/);
 const ambiguous=base.map(s=>({...s,stats:s.stats.map(r=>r.key==="populationGrowthRate"?{...r,description:"Population changes."}:r)}));
 assert.ok(!suggestStatsBindings(ambiguous).some(r=>r.key==="populationGrowthRate"));
});

test("metric edits retain authored layout while explicitly deleting a source removes its widget references",()=>{
 const base=fixture(),layout=addStatsWidget(defaultStatsLayout(base),base,"gdp","population").layout;
 const renamed=patchStatsMetric(base,"gdp",{label:"Economic output"});
 assert.deepEqual(advancedStatsValue(renamed,layout).layout,layout);
 const moved=moveStatsItem(renamed,{type:"metric",key:"gdp"},{type:"metric",section:"population",key:"people",after:true});
 assert.deepEqual(advancedStatsValue(moved,layout).layout,layout);
 const removed=removeStatsItem(base,{type:"metric",key:"gdp"});
 const next=advancedStatsValue(removed,layout);
 assert.ok(next.layout.widgets.every(w=>w.metricKey!=="gdp"));
 assert.deepEqual(serializeStatSheet(next).layout,next.layout);
 assert.match(statsDraftSaveIssue({...next,layout}),/unknown metric/);
});

test("scenario draft statistic types can transition into and out of composition without changing identity or layout geometry",()=>{
 const base=fixture(),layout=defaultStatsLayout(base);
 const prior=layout.widgets.find(w=>w.metricKey==="factories");
 const comp=patchStatsMetric(base,"factories",{kind:"composition"});
 const row=comp[0].stats.find(r=>r.key==="factories");
 assert.equal(row.kind,"composition");assert.equal(row.composition.categories.length,2);
 const next=advancedStatsValue(comp,layout).layout.widgets.find(w=>w.metricKey==="factories");
 assert.deepEqual(next,{...prior,appearance:"donut"});
 const number=patchStatsMetric(comp,"factories",{kind:"number"});
 assert.equal(number[0].stats.find(r=>r.key==="factories").composition,undefined);
 assert.deepEqual(advancedStatsValue(number,{...layout,widgets:layout.widgets.map(w=>w.metricKey==="factories"?next:w)}).layout.widgets.find(w=>w.metricKey==="factories"),{...prior,appearance:"number"});
 assert.throws(()=>patchStatsMetric(base,"cash",{kind:"composition"}),/Disconnect/);
 assert.throws(()=>patchStatsMetric(comp,"factories",{composition:{...row.composition,totalStatKey:"people"}}),/denominator/i);
});

test("composition mode round trips retain authored category IDs, labels, colours, limit and current denominator",()=>{
 const base=fixture(),comp=patchStatsMetric(base,"factories",{kind:"composition"});
 const get=sections=>sections.flatMap(s=>s.stats).find(r=>r.key==="factories").composition;
 const categories=addCompositionCategories({categories:[]},["Coal","Gas","Nuclear","Wind","Solar"]).categories;
 categories[3]={...categories[3],color:"#123abc"};
 const fixed=patchStatsMetric(comp,"factories",{composition:{categories,totalMetric:"gdp"}});
 const memory=new Map(),value=sections=>advancedStatsValue(sections);
 const switchTo=(sections,mode)=>{
   const next=patchStatsMetric(sections,"factories",{composition:compositionModeDraft(get(sections),mode,memory.get("factories"))});
   rememberCompositionModes(memory,value(sections),value(next));
   return next;
 };
 const dynamic=switchTo(fixed,"dynamic");
 assert.deepEqual(get(dynamic),{mode:"dynamic",maxCategories:5,totalMetric:"gdp"});
 const edited=patchStatsMetric(dynamic,"factories",{composition:{mode:"dynamic",maxCategories:11,totalMetric:"totalPopulation"}});
 const restored=switchTo(edited,"fixed");
 assert.deepEqual(get(restored),{categories,totalMetric:"totalPopulation"});
 assert.notEqual(get(restored).categories,categories);
 const again=switchTo(restored,"dynamic");
 assert.deepEqual(get(again),{mode:"dynamic",maxCategories:11,totalMetric:"totalPopulation"});
 const saved=normalizeStatSheetDefinition(serializeStatSheet(value(again)));
 assert.deepEqual(get(saved.sections),get(again));
 assert.ok(!JSON.stringify(saved).includes(categories[0].key));
});
test("composition mode memory is isolated by statistic and cleared on deletion or type replacement",()=>{
 const base=fixture();
 const comp=patchStatsMetric(base,"factories",{kind:"composition"});
 const get=sections=>sections.flatMap(s=>s.stats).find(r=>r.key==="factories").composition;
 const memory=new Map(),value=sections=>advancedStatsValue(sections);
 const dyn=patchStatsMetric(comp,"factories",{composition:compositionModeDraft(get(comp),"dynamic")});
 rememberCompositionModes(memory,value(comp),value(dyn));
 assert.deepEqual(memory.get("factories").categories,get(comp).categories);
 assert.equal(memory.get("gdp"),undefined);
 // Undo/redo traverse the same accepted draft transition.
 rememberCompositionModes(memory,value(dyn),value(comp));
 assert.equal(memory.get("factories").maxCategories,5);
 rememberCompositionModes(memory,value(comp),value(dyn));
 const removed=removeStatsItem(dyn,{type:"metric",key:"factories"});
 rememberCompositionModes(memory,value(dyn),value(removed));
 assert.equal(memory.has("factories"),false);
 const added=addStatsMetric(removed,"economy","Factories","composition");
 assert.equal(added.key,"factories");
 assert.notDeepEqual(get(added.sections).categories,get(comp).categories);
 rememberCompositionModes(memory,value(comp),value(dyn));
 rememberCompositionModes(memory,value(dyn),value(patchStatsMetric(dyn,"factories",{kind:"number"})));
 assert.equal(memory.has("factories"),false);
});

test("edit and bind preserve influence as dormant metadata without changing value ownership",()=>{
 const base=fixture();
 const edited=patchStatsMetric(base,"factories",{description:"Factory count",simulationInfluence:"More factories attract workers"});
 const bound=patchStatsMetric(edited,"factories",{nativeMetric:"totalPopulation"});
 assert.equal(bound[0].stats[2].simulationInfluence,"More factories attract workers");
 const saved=normalizeStatSheetDefinition(serializeStatSheet(advancedStatsValue(bound)));
 assert.equal(saved.sections[0].stats[2].simulationInfluence,"More factories attract workers");
 assert.equal(saved.sections[0].stats[2].nativeMetric,"totalPopulation");
 const disconnected=patchStatsMetric(saved.sections,"factories",{nativeMetric:undefined});
 assert.equal(disconnected[0].stats[2].simulationInfluence,"More factories attract workers");
});

test("dependency review requires explicit per-stat resolution, keeps keys and validates the whole removal",()=>{
 const base=normalizeStatSheetDefinition({sections:[
  {key:"old",label:"Old",stats:[{key:"jewishPopulationIncreasePerMonth",label:"Lynx rate",kind:"percentage",minimum:-10,maximum:20},{key:"total",label:"Lynx total",kind:"number"}]},
  {key:"new",label:"New",stats:[{key:"stock",label:"Lynx stock",kind:"number",compoundGrowth:{rateKey:"jewishPopulationIncreasePerMonth",period:"month"}},{key:"newRate",label:"Alternative rate",kind:"percentage",minimum:-5,maximum:5},{key:"newTotal",label:"Alternative total",kind:"number"},{key:"species",label:"Species",kind:"composition",composition:{totalStatKey:"total",categories:[{key:"a",label:"A",color:"#60a5fa"},{key:"b",label:"B",color:"#f97316"}]}}]}
 ]}).sections;
 const item={type:"section",key:"old"},before=structuredClone(base);
 const deps=statsRemovalDependencies(base,item);
 assert.deepEqual(deps.map(d=>[d.label,d.sourceLabel,d.kind]),[["Lynx stock","Lynx rate","growth"],["Species","Lynx total","denominator"]]);
 assert.throws(()=>removeStatsItem(base,item),/Lynx stock requires Lynx rate/);
 assert.throws(()=>removeStatsItem(base,item,{stock:null}),/Review every/);
 assert.throws(()=>removeStatsItem(base,item,{stock:"jewishPopulationIncreasePerMonth",species:null}),/Review every/);
 const replaced=removeStatsItem(base,item,{stock:"newRate",species:"newTotal"});
 assert.equal(replaced[0].stats[0].compoundGrowth.rateKey,"newRate");
 assert.equal(replaced[0].stats[0].compoundGrowth.period,"month");
 assert.equal(replaced[0].stats[3].composition.totalStatKey,"newTotal");
 const disconnected=removeStatsItem(base,item,{stock:null,species:null});
 assert.equal(disconnected[0].stats[0].compoundGrowth,undefined);
 assert.equal(disconnected[0].stats[3].composition.totalStatKey,undefined);
 assert.deepEqual(base,before);
});

test("pasting a percentage style is one undoable draft edit and preserves source, layout and all non-style fields",()=>{
 const sections=normalizeStatSheetDefinition({sections:[{key:"econ",label:"Economy",stats:[
  {key:"inflation",label:"Inflation",kind:"percentage",nativeMetric:"inflation",color:"#34d399",colorBands:{mode:"value",thresholds:[10,20],colors:["#34d399","#eab308","#ef4444"]}},
  {key:"rate",label:"Custom rate",kind:"percentage",minimum:-20,maximum:80,description:"Keep this description",icon:"R",color:"#ffffff"},
 ]}]}).sections;
 const before=advancedStatsValue(sections,defaultStatsLayout(sections));
 const [source,target]=before.sections[0].stats;
 const patch=statColorStylePatch(target,copyStatColorStyle(source));
 const after=advancedStatsValue(patchStatsMetric(before.sections,target.key,patch),before.layout);
 assert.deepEqual(after.layout,before.layout);
 assert.deepEqual(after.sections[0].stats[0],source);
 assert.deepEqual(after.sections[0].stats[1],{...target,...patch});
 assert.deepEqual(normalizeStatSheetDefinition(serializeStatSheet(after)).sections[0].stats[1].colorBands,source.colorBands);
 const history=recordDesignerEdit(initialDesignerHistory(),{kind:"stats",before,after});
 assert.equal(history.past.length,1);
 assert.deepEqual(replayDesignerEdit(history,true,()=>after).value,before);
});

test("N024: fresh customization preserves native population, GDP, per-capita output and fiscal authority",async()=>{
 const {customizeStats,standardStats}=await import("./advancedStatsDraft.js");
 const {defaultCustomStatSheetDefinition}=await import("../../runtime/statIndexDefinitions.js");
 const {seedScenarioStatBaselines,validateStartingStatBaselines}=await import("../../runtime/scenarioStatBaselines.js");
 const {normalizeCountryStatSheet}=await import("../../runtime/countryStats.js");
 const {buildCustomStatsAssessment}=await import("../AI/customStatsAssessment.js");
 const {resolveNationalStatReading,assertNoLegacyNativeStatCopies}=await import("../../runtime/statsMetricBindings.js");
 const {ownerMeans}=await import("../../runtime/projectEngine.js");
 const ids=["totalPopulation","gdp","gdpPerCapita","budgetBalance","publicDebt"];
 const legacy=serializeStatSheet(defaultCustomStatSheetDefinition());
 const draft=customizeStats(),definition=normalizeStatSheetDefinition(serializeStatSheet(draft));
 const rows=definition.sections.flatMap(s=>s.stats);
 for(const id of ids)assert.equal(rows.find(r=>r.key===id).nativeMetric,id);
 assert.equal(rows.find(r=>r.key==="agricultureShare").nativeMetric,undefined);
 assert.equal(rows.find(r=>r.key==="nationalStability").nativeMetric,undefined);
 assert.equal(standardStats().custom,false);
 for(const id of ids)assert.equal(normalizeStatSheetDefinition(legacy).sections.flatMap(s=>s.stats).find(r=>r.key===id).nativeMetric,undefined);
 const polity="Brazil";
 const source={ownerCodes:[polity],polityOverrides:{[polity]:{name:polity}},startingStatBaselines:{[polity]:{native:{totalPopulation:150000000,gdp:600000000000,budgetBalance:-2.5,publicDebt:45}}}};
 const world=seedScenarioStatBaselines(source,source,definition),sheet=normalizeCountryStatSheet(world.countryStats[polity]);
 assertNoLegacyNativeStatCopies(definition,sheet);
 const plan=buildCustomStatsAssessment({previous:sheet,definition,decision:{reason:"incomplete-baseline"},requireBoundNativeReadings:true});
 for(const id of ids)assert.ok(!plan.customKeys.includes(id),id+" must not become an independently writable duplicate");
 assert.ok(!plan.backendKeys.includes("gdp"));
 assert.equal(resolveNationalStatReading(rows.find(r=>r.key==="gdp"),sheet).value,600000000000);
 assert.equal(resolveNationalStatReading(rows.find(r=>r.key==="gdpPerCapita"),sheet).value,4000);
 assert.equal(resolveNationalStatReading(rows.find(r=>r.key==="budgetBalance"),sheet).value,-2.5);
 assert.equal(ownerMeans(world,polity).budget,950000000);
 assert.throws(()=>validateStartingStatBaselines({[polity]:{customStats:{gdp:580e9}}},source,definition),/Unknown or connected statistic/);
 const independent=patchStatsMetric(draft.sections,"gdp",{nativeMetric:undefined});
 assert.equal(independent.flatMap(s=>s.stats).find(r=>r.key==="gdp").nativeMetric,undefined);
 assert.equal(draft.sections.flatMap(s=>s.stats).find(r=>r.key==="gdp").nativeMetric,"gdp");
});
