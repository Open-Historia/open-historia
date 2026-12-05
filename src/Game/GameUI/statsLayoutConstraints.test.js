import test from "node:test";
import assert from "node:assert/strict";
import { defaultStatsLayout,validateStatsLayout,updateStatsWidget,editStatsWidget,setStatsSectionLimit,statsSectionLimit,addStatsWidget,addStatsSystemWidget,swapStatsWidgets,reconcileStatsLayout,projectStatsWidgets,widgetsOverlap,normalizeStatSheetDefinition,serializeStatSheet,statSheetKeys,assertCustomStatsAsset } from "../../runtime/statIndexDefinitions.js";
import {moveCanvasLayer} from "./statsCanvasLayers.js";
import {copyStatsDefinition,pasteStatsDefinition} from "./advancedStatsDraft.js";

const sections=[{key:"e",label:"Economy",stats:["a","b","c","d","e","f"].map(key=>({key,label:key.toUpperCase(),kind:"number"}))},{key:"n",label:"National",stats:[{key:"pop",label:"Population",kind:"number"}]}];
const original=()=>defaultStatsLayout(sections);
const find=(layout,id)=>layout.widgets.find(w=>w.id===id);
const order=(items)=>[...items].sort((a,b)=>a.y-b.y||a.x-b.x).map(w=>w.id);
function assertRows(items,max){
 for(const w of items)assert.ok(!items.some(other=>other!==w&&widgetsOverlap(w,other)),w.id);
 for(const group of new Set(items.map(w=>w.sectionKey))){
   const rows=items.filter(w=>w.sectionKey===group);
   for(let y=0;y<Math.max(0,...rows.map(w=>w.y+w.h));y++)assert.ok(rows.filter(w=>w.y<=y&&y<w.y+w.h).length<=max);
 }
}
test("resize displaces following widgets, leaves previous and unrelated geometry untouched, and remains atomic",()=>{
 const base=original(),snapshot=structuredClone(base);
 assert.throws(()=>updateStatsWidget(base,sections,"widget2",{w:8}),/overlap/);
 const next=editStatsWidget(base,sections,"widget2",{w:8});
 assert.deepEqual(find(next,"widget1"),find(base,"widget1"));
 assert.deepEqual(find(next,"widget7"),find(base,"widget7"));
 assert.deepEqual([find(next,"widget2").x,find(next,"widget2").y,find(next,"widget2").w],[4,0,8]);
 assert.deepEqual([find(next,"widget3").x,find(next,"widget3").y],[0,1]);
 assert.equal(find(next,"widget3").w,4);
 assert.deepEqual(order(next.widgets.filter(w=>w.sectionKey==="e")),order(base.widgets.filter(w=>w.sectionKey==="e")));
 assertRows(next.widgets,4);
 assert.deepEqual(base,snapshot);
 const tall=editStatsWidget(base,sections,"widget1",{h:2});assertRows(tall.widgets,4);
 assert.equal(find(tall,"widget1").h,2);
 assert.throws(()=>editStatsWidget(base,sections,"widget1",{w:13}),/grid/);
});
test("section cap preserves dimensions, survives serialization and constrains additions, copying and layer moves",()=>{
 const base=original(),limited=setStatsSectionLimit(base,sections,"e",2);
 assert.equal(statsSectionLimit(limited,"e"),2);assert.equal(statsSectionLimit(limited,"n"),4);
 assertRows(limited.widgets.filter(w=>w.sectionKey==="e"),2);
 assert.deepEqual(order(limited.widgets.filter(w=>w.sectionKey==="e")),order(base.widgets.filter(w=>w.sectionKey==="e")));
 for(const w of base.widgets)assert.deepEqual([find(limited,w.id).w,find(limited,w.id).h],[w.w,w.h]);
 const added=addStatsWidget(limited,sections,"a","e");
 assert.equal(find(added.layout,added.id).w,6);assertRows(added.layout.widgets.filter(w=>w.sectionKey==="e"),2);
 const system=addStatsSystemWidget(added.layout,sections,"e","finances").layout;
 assertRows(system.widgets.filter(w=>w.sectionKey==="e"),2);
 const moved=moveCanvasLayer(system,sections,"widget7","e","widget1");
 assertRows(moved.widgets.filter(w=>w.sectionKey==="e"),2);assert.equal(statsSectionLimit(moved,"e"),2);
 const copied=pasteStatsDefinition(sections,limited,copyStatsDefinition(sections,find(limited,"widget1")),"widget1");
 assertRows(copied.layout.widgets.filter(w=>w.sectionKey==="e"),2);assert.equal(statsSectionLimit(copied.layout,"e"),2);
 const serialized=serializeStatSheet({sections,layout:system});
 assert.deepEqual(normalizeStatSheetDefinition(serialized).layout,system);
 assert.doesNotThrow(()=>assertCustomStatsAsset(serialized));
 assert.deepEqual(statSheetKeys(serialized),statSheetKeys({sections}));
 assert.equal(statsSectionLimit(reconcileStatsLayout(system,sections.filter(s=>s.key!=="e")),"e"),4);
 assert.throws(()=>validateStatsLayout({...base,sectionRules:[{sectionKey:"e",maxPerRow:2}]},sections),/row limit/);
 for(const sectionRules of [null,{},[{sectionKey:"bad",maxPerRow:2}],[{sectionKey:"e",maxPerRow:0}],[{sectionKey:"e",maxPerRow:2},{sectionKey:"e",maxPerRow:3}]])assert.throws(()=>validateStatsLayout({...base,sectionRules},sections));
});
test("locks apply to direct edits, resizing another widget, swaps, layer moves, and cap changes",()=>{
 const base=original();
 const locked=editStatsWidget(base,sections,"widget3",{constraints:{lockPosition:true,lockSize:true}});
 assert.throws(()=>editStatsWidget(locked,sections,"widget2",{w:8}),/locked/);
 assert.throws(()=>editStatsWidget(locked,sections,"widget3",{x:7}),/locked/);
 assert.throws(()=>editStatsWidget(locked,sections,"widget3",{w:3}),/locked/);
 assert.throws(()=>swapStatsWidgets(locked,sections,"widget1","widget3"),/locked/);
 assert.throws(()=>moveCanvasLayer(locked,sections,"widget3","n"),/locked/);
 assert.throws(()=>setStatsSectionLimit(locked,sections,"e",2),/locked/);
 const copy=pasteStatsDefinition(sections,locked,copyStatsDefinition(sections,find(locked,"widget3")),"widget3");
 assert.equal(find(copy.layout,copy.id).constraints,undefined);
 const unlocked=editStatsWidget(locked,sections,"widget3",{constraints:{lockPosition:false,lockSize:false}});
 assert.equal(find(unlocked,"widget3").constraints,undefined);
 assert.doesNotThrow(()=>editStatsWidget(unlocked,sections,"widget2",{w:8}));
 assert.throws(()=>editStatsWidget(base,sections,"widget2",{constraints:{lockSize:"true"}}),/constraints/);
});
test("row breaks and responsive projections retain reading order, respect limits and never mutate authored locks",()=>{
 const base=original();
 const broken=editStatsWidget(base,sections,"widget2",{constraints:{newRow:true}});
 assert.equal(find(broken,"widget2").x,0);assert.equal(find(broken,"widget2").y,1);
 assert.deepEqual(order(broken.widgets.filter(w=>w.sectionKey==="e")),order(base.widgets.filter(w=>w.sectionKey==="e")));
 assert.throws(()=>updateStatsWidget(broken,sections,"widget2",{x:1}),/row/);
 const limited=setStatsSectionLimit(broken,sections,"e",2);
 const locked=editStatsWidget(limited,sections,"widget2",{constraints:{newRow:true,lockPosition:true,lockSize:true}});
 const items=locked.widgets.filter(w=>w.sectionKey==="e"),snapshot=structuredClone(items);
 for(const columns of [1,2]){
   const projected=projectStatsWidgets(items,columns,2);assert.deepEqual(order(projected),order(items));
   assertRows(projected,columns);
   assert.ok(projected.every(w=>w.x+w.w<=columns));
   assert.equal(projected.find(w=>w.id==="widget2").x,0);
 }
 const one=projectStatsWidgets(items,2,1);assert.ok(one.every(w=>w.w===2));assertRows(one,1);
 assert.deepEqual(items,snapshot);
 const many=Array.from({length:120},(_,i)=>({id:"widget"+i,sectionKey:"e",x:(i%4)*3,y:Math.floor(i/4)*4,w:3,h:4}));
 assert.equal(projectStatsWidgets(many,1).at(-1).y,476);
});
