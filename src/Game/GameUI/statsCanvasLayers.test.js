import test from "node:test";
import assert from "node:assert/strict";
import {defaultStatsLayout,addStatsWidget,validateStatsLayout} from "../../runtime/statIndexDefinitions.js";
import {moveCanvasLayer,moveCanvasSection} from "./statsCanvasLayers.js";
const sections=[{key:"a",stats:[{key:"gdp",kind:"currency"},{key:"growth",kind:"percentage"},{key:"cash",kind:"currency"}]},{key:"b",stats:[{key:"pop",kind:"number"}]},{key:"c",stats:[{key:"other",kind:"number"}]}];
const order=(l,g)=>l.widgets.filter(w=>w.sectionKey===g).sort((a,b)=>a.y-b.y||a.x-b.x).map(w=>w.id);
test("layer reorder preserves size and identity and compacts only affected groups",()=>{
 const base=defaultStatsLayout(sections),next=moveCanvasLayer(base,sections,"widget3","a","widget1");
 assert.deepEqual(order(next,"a"),["widget3","widget1","widget2"]);
 assert.deepEqual(next.widgets.find(w=>w.id==="widget4"),base.widgets.find(w=>w.id==="widget4"));
 for(const w of base.widgets){const n=next.widgets.find(x=>x.id===w.id);assert.deepEqual([n.w,n.h,n.metricKey,n.appearance],[w.w,w.h,w.metricKey,w.appearance]);}
 assert.deepEqual(order(base,"a"),["widget1","widget2","widget3"]);
 assert.equal(moveCanvasLayer(base,sections,"widget1","a","widget2",false),base);
});
test("cross-category moves and duplicate readings never alter metric definitions",()=>{
 const base=addStatsWidget(defaultStatsLayout(sections),sections,"gdp","b").layout;
 const next=moveCanvasLayer(base,sections,"widget1","b","widget4",false);
 assert.deepEqual(order(next,"b"),["widget1","widget4","widget6"]);
 assert.equal(next.widgets.filter(w=>w.metricKey==="gdp").length,2);
 assert.equal(sections[0].stats[0].key,"gdp");
 assert.deepEqual(next.widgets.find(w=>w.id==="widget5"),base.widgets.find(w=>w.id==="widget5"));
 assert.doesNotThrow(()=>validateStatsLayout(next,sections));
 assert.equal(moveCanvasLayer(base,sections,"widget1","b","missing"),base);
});
test("section ordering keeps stable category objects and geometry",()=>{
 const next=moveCanvasSection(sections,"c","a");
 assert.deepEqual(next.map(s=>s.key),["c","a","b"]);
 assert.equal(next[0],sections[2]);
 assert.deepEqual(validateStatsLayout(defaultStatsLayout(sections),next),defaultStatsLayout(sections));
 assert.equal(moveCanvasSection(sections,"a","b"),sections);
});
