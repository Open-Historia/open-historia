import test from "node:test";
import assert from "node:assert/strict";
import {normalizeStatSheetDefinition,serializeStatSheet,statSheetKeys,defaultStatsLayout,updateStatsWidget,addStatsSystemWidget,validateStatsLayout,reconcileStatsLayout,statsWidgetAppearances,STATS_SYSTEM_WIDGET} from "./statIndexDefinitions.js";
const sections=normalizeStatSheetDefinition({sections:[{key:"e",label:"Economy",stats:[{key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"},{key:"cash",label:"Cash",kind:"currency",nativeMetric:"treasuryCash"},{key:"index",label:"Index",kind:"index"}]}]}).sections;
test("presentation variants and options round trip without altering metric keys or owning readings",()=>{
 const old=defaultStatsLayout(sections),layout=updateStatsWidget(old,sections,old.widgets[0].id,{appearance:"line",options:{range:"5y",color:"#123456",opacity:.3,showValue:false,showChange:true,showAxes:true,align:"center",textSize:"large",compact:true}});
 const definition={sections,layout};assert.deepEqual(serializeStatSheet(definition).layout,layout);
 assert.deepEqual(statSheetKeys(definition),statSheetKeys({sections}));
 assert.deepEqual(reconcileStatsLayout(layout,sections),layout);
 for(const options of [{opacity:2},{range:"forever"},{color:"red"},{showValue:1},{unknown:true},null])assert.throws(()=>updateStatsWidget(old,sections,old.widgets[0].id,{options}),/widget option/);
 assert.throws(()=>updateStatsWidget(old,sections,old.widgets[1].id,{appearance:"sparkline"}),/unsupported/);
 assert.ok(statsWidgetAppearances(sections[0].stats[2]).includes("gauge"));
 assert.ok(!statsWidgetAppearances(sections[0].stats[0]).includes("gauge"));
});
test("system history is an optional singleton, never a numeric metric or assessment key",()=>{
 const old=defaultStatsLayout(sections),result=addStatsSystemWidget(old,sections,"e");
 assert.equal(result.layout.widgets.at(-1).system,STATS_SYSTEM_WIDGET);
 assert.equal(Object.hasOwn(result.layout.widgets.at(-1),"metricKey"),false);
 assert.deepEqual(serializeStatSheet({sections,layout:result.layout}).layout,result.layout);
 assert.deepEqual(statSheetKeys({sections,layout:result.layout}),statSheetKeys({sections}));
 assert.deepEqual(reconcileStatsLayout(result.layout,sections),result.layout);
 assert.throws(()=>addStatsSystemWidget(result.layout,sections,"e"),/system widget/);
 const w=result.layout.widgets.at(-1);
 for(const patch of [{system:"unknown"},{metricKey:"gdp"},{appearance:"line"},{w:3},{options:{showValue:false}}])assert.throws(()=>updateStatsWidget(result.layout,sections,w.id,patch),/Stats layout/);
 assert.throws(()=>validateStatsLayout({version:1,widgets:[{...w,system:undefined}]},sections));
});
