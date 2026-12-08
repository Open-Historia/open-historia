import test from "node:test";
import assert from "node:assert/strict";
import {defaultStatsLayout,validateStatsLayout,addStatsWidget,updateStatsWidget,reconcileStatsLayout} from "./statWidgetLayout.js";
import {normalizeStatSheetDefinition,serializeStatSheet,assertCustomStatsAsset,statSheetKeys} from "./statIndexDefinitions.js";
const sections=[{key:"economy",label:"Economy",stats:[{key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"},{key:"industry",label:"Industry",kind:"index"}]},{key:"population",label:"Population",stats:[{key:"people",label:"Population",kind:"number"}]}];
test("geometry is optional and survives normalization, serialization and import without adding assessment keys",()=>{
 const old=normalizeStatSheetDefinition({sections});
 assert.equal(old.layout,undefined);
 const layout=defaultStatsLayout(old.sections);
 const raw={sections:old.sections,layout};
 const serialized=serializeStatSheet(raw);
 assert.deepEqual(serialized.layout,layout);
 assert.deepEqual(normalizeStatSheetDefinition(serialized).layout,layout);
 assert.deepEqual(statSheetKeys(raw),statSheetKeys(old));
 assert.doesNotThrow(()=>assertCustomStatsAsset(serialized));
});
test("widgets can repeat a reading, move, resize and disappear independently of metric keys",()=>{
 const initial=defaultStatsLayout(sections);
 const extra=addStatsWidget(initial,sections,"gdp","population");
 assert.equal(extra.layout.widgets.filter(w=>w.metricKey==="gdp").length,2);
 const moved=updateStatsWidget(extra.layout,sections,extra.id,{x:4,y:2,w:8,h:2});
 assert.equal(moved.widgets.find(w=>w.id===extra.id).w,8);
 const removed={version:1,widgets:moved.widgets.filter(w=>w.id!==extra.id)};
 assert.deepEqual(validateStatsLayout(removed,sections).widgets,initial.widgets);
 assert.equal(sections[0].stats.length,2);
});
test("layout rejects collisions, invalid geometry, references and identities",()=>{
 const layout=defaultStatsLayout(sections),first=layout.widgets[0];
 for(const patch of [{x:-1},{x:8,w:6},{w:2},{h:5},{y:120},{metricKey:"missing"},{sectionKey:"missing"},{appearance:"meter"},{x:0.5},{x:4,w:6}]){
   assert.throws(()=>updateStatsWidget(layout,sections,first.id,patch),/Stats layout/);
 }
 assert.throws(()=>validateStatsLayout({version:1,widgets:[first,{...first,id:first.id.toUpperCase()}]},sections),/unique/);
 assert.throws(()=>assertCustomStatsAsset({sections,layout:{version:1,widgets:[{...first,metricKey:"missing"}]}}),/unknown/);
 assert.throws(()=>normalizeStatSheetDefinition({sections:[],layout:{version:1,widgets:[]}}),/custom/);
});
test("reconciliation only removes explicit deleted sources and keeps independent placement",()=>{
 const initial=addStatsWidget(defaultStatsLayout(sections),sections,"gdp","population").layout;
 const next=sections.map(s=>({...s,stats:s.stats.filter(r=>r.key!=="industry")}));
 assert.deepEqual(reconcileStatsLayout(initial,next).widgets,initial.widgets.filter(w=>w.metricKey!=="industry"));
 const moved=[{...sections[0],stats:[sections[0].stats[1]]},{...sections[1],stats:[...sections[1].stats,sections[0].stats[0]]}];
 assert.deepEqual(reconcileStatsLayout(initial,moved),initial);
});
