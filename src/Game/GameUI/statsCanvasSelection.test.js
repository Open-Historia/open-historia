import test from "node:test";
import assert from "node:assert/strict";
import { defaultStatsLayout, editStatsWidget, setStatsSectionLimit } from "../../runtime/statIndexDefinitions.js";
import { singleWidgetSelection, selectCanvasWidget, groupWidgetCandidates, moveCanvasWidgets } from "./statsCanvasSelection.js";
import { initialDesignerHistory, recordDesignerEdit, replayDesignerEdit } from "./designerEditHistory.js";

const sections=[{key:"e",label:"Economy",stats:["a","b","c","d","e","f"].map(key=>({key,label:key,kind:"number"}))},{key:"n",label:"National",stats:[{key:"pop",label:"Population",kind:"number"}]}];
const base=()=>defaultStatsLayout(sections);
const at=(layout,id)=>layout.widgets.find(w=>w.id===id);

test("Ctrl/Command toggles individual display instances, Shift follows visual reading order",()=>{
  const l=base();
  let s=singleWidgetSelection("widget2");
  s=selectCanvasWidget(l,s,"widget4",{ctrlKey:true});
  assert.deepEqual(s.ids,["widget2","widget4"]);
  s=selectCanvasWidget(l,s,"widget6",{shiftKey:true});
  assert.deepEqual(s.ids,["widget4","widget5","widget6"]);
  s=selectCanvasWidget(l,s,"widget5",{metaKey:true});
  assert.deepEqual(s.ids,["widget4","widget6"]);
  s=selectCanvasWidget(l,s,"widget7",{ctrlKey:true});
  assert.deepEqual(s.ids,["widget7"],"selection is scoped to one section");
  assert.deepEqual(selectCanvasWidget(l,s,"widget2",{}),singleWidgetSelection("widget2"));
});

test("group move is one atomic translation, preserving dimensions, metadata and unrelated widgets",()=>{
  const l=base(),snapshot=structuredClone(l),ids=["widget4","widget5","widget6"];
  const n=moveCanvasWidgets(l,sections,ids,"widget5",{sectionKey:"e",x:4,y:2});
  for(const id of ids)assert.deepEqual(at(n,id),{...at(l,id),y:at(l,id).y+1});
  for(const w of l.widgets.filter(w=>!ids.includes(w.id)))assert.deepEqual(at(n,w.id),w);
  assert.deepEqual(l,snapshot);
  const history=recordDesignerEdit(initialDesignerHistory(),{kind:"stats",before:l,after:n});
  assert.equal(history.past.length,1);
  assert.deepEqual(replayDesignerEdit(history,true,()=>n).value,l);
});

test("translation can occupy vacated selection cells, and move to another section as a group",()=>{
  const l=base(),ids=["widget1","widget4"];
  const n=moveCanvasWidgets(l,sections,ids,"widget1",{sectionKey:"e",x:0,y:1});
  assert.deepEqual([at(n,"widget1").y,at(n,"widget4").y],[1,2]);
  const cross=moveCanvasWidgets(l,sections,ids,"widget4",{sectionKey:"n",x:0,y:2});
  assert.deepEqual([at(cross,"widget1").sectionKey,at(cross,"widget1").y,at(cross,"widget4").y],["n",1,2]);
});

test("invalid drop rejects the entire group: overlap, edge, locked member, row break and row cap",()=>{
  const l=base(),snapshot=structuredClone(l),ids=["widget1","widget2"];
  assert.throws(()=>moveCanvasWidgets(l,sections,ids,"widget1",{sectionKey:"e",x:0,y:1}),/overlap/);
  assert.throws(()=>moveCanvasWidgets(l,sections,ids,"widget1",{sectionKey:"e",x:8,y:3}),/grid/);
  const locked=editStatsWidget(l,sections,"widget2",{constraints:{lockPosition:true}});
  assert.throws(()=>moveCanvasWidgets(locked,sections,ids,"widget1",{sectionKey:"e",x:0,y:3}),/locked/);
  const broken=editStatsWidget(l,sections,"widget1",{constraints:{newRow:true}});
  assert.throws(()=>moveCanvasWidgets(broken,sections,ids,"widget1",{sectionKey:"e",x:1,y:3}),/row/);
  const capped=setStatsSectionLimit(l,sections,"n",1);
  assert.throws(()=>moveCanvasWidgets(capped,sections,ids,"widget1",{sectionKey:"n",x:0,y:1}),/row limit/);
  assert.throws(()=>groupWidgetCandidates(l,["widget1","widget7"],"widget1",{sectionKey:"n",x:0,y:1}),/selection/);
  assert.throws(()=>groupWidgetCandidates(l,["widget1","missing"],"widget1",{sectionKey:"n",x:0,y:1}),/selection/);
  assert.deepEqual(l,snapshot);
});
