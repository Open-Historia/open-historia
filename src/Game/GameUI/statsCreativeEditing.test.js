import test from "node:test";
import assert from "node:assert/strict";
import {defaultStatsLayout,swapStatsWidgets,updateStatsWidget,normalizeStatSheetDefinition,serializeStatSheet} from "../../runtime/statIndexDefinitions.js";
import {copyStatsDefinition,pasteStatsDefinition,addBuiltInStatsMetric,repeatedStatsConnections,advancedStatsValue} from "./advancedStatsDraft.js";
const sections=normalizeStatSheetDefinition({sections:[{key:"e",label:"Economy",stats:[{key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"},{key:"a",label:"A",kind:"number"},{key:"b",label:"B",kind:"number"}]}]}).sections;
test("swap preserves identity and dimensions, rejects third-party overlap",()=>{
 const base=defaultStatsLayout(sections);
 const a=base.widgets[1],b=base.widgets[2],next=swapStatsWidgets(base,sections,a.id,b.id);
 assert.deepEqual(next.widgets[1],{...a,x:b.x,y:b.y,sectionKey:b.sectionKey});
 assert.deepEqual(next.widgets[2],{...b,x:a.x,y:a.y,sectionKey:a.sectionKey});
 assert.deepEqual(swapStatsWidgets(next,sections,a.id,b.id),base);
 assert.throws(()=>updateStatsWidget(base,sections,a.id,{x:b.x,y:b.y}),/overlap/);
 assert.throws(()=>swapStatsWidgets(base,sections,base.widgets[0].id,b.id),/overlap|outside/);
});
test("copy pastes new stable definition and adjacent widget, preserves explicit native owner",()=>{
 const base=defaultStatsLayout(sections),original=base.widgets[0],clipboard=copyStatsDefinition(sections,original);
 const next=pasteStatsDefinition(sections,base,clipboard,original.id);
 const copy=next.sections[0].stats.at(-1);
 assert.notEqual(copy.key,"gdp");assert.equal(copy.nativeMetric,"gdp");
 assert.deepEqual(repeatedStatsConnections(next.sections).map(([id,rows])=>[id,rows.length]),[["gdp",2]]);
 assert.deepEqual(next.layout.widgets.slice(0,-1),base.widgets);
 assert.equal(next.layout.widgets.at(-1).metricKey,copy.key);
 assert.equal(next.layout.widgets.at(-1).w,original.w);
 assert.deepEqual(serializeStatSheet(advancedStatsValue(next.sections,next.layout)).layout,next.layout);
 assert.equal(sections[0].stats.length,3);
});
test("independent copy stays independent; direct Treasury creation has correct currency binding",()=>{
 const layout=defaultStatsLayout(sections),copied=pasteStatsDefinition(sections,layout,copyStatsDefinition(sections,layout.widgets[1]));
 assert.equal(copied.sections[0].stats.at(-1).nativeMetric,undefined);
 const added=addBuiltInStatsMetric(sections,"e","treasuryCash","Treasury");
 assert.equal(added.sections[0].stats.at(-1).kind,"currency");
 assert.equal(added.sections[0].stats.at(-1).nativeMetric,"treasuryCash");
 assert.equal(added.sections[0].stats.at(-1).minimum,0);
});
