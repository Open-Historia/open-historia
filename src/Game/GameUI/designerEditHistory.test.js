import test from "node:test";
import assert from "node:assert/strict";
import {initialDesignerHistory,recordDesignerEdit,replayDesignerEdit,designerShortcut} from "./designerEditHistory.js";
test("shared history follows form and Stats changes across workspaces, coalesces typing and rejects stale replay",()=>{
 let h=initialDesignerHistory();
 h=recordDesignerEdit(h,{kind:"field",key:"name",before:"A",after:"AB"});
 h=recordDesignerEdit(h,{kind:"field",key:"name",before:"AB",after:"ABC"},true);
 h=recordDesignerEdit(h,{kind:"stats",before:{a:1},after:{a:2}});
 assert.equal(h.past.length,2);
 assert.equal(replayDesignerEdit(h,true,()=>({a:3})),null);
 let r=replayDesignerEdit(h,true,()=>({a:2}));assert.deepEqual(r.value,{a:1});
 r=replayDesignerEdit(r.history,true,()=>"ABC");assert.equal(r.value,"A");
 r=replayDesignerEdit(r.history,false,()=>"A");assert.equal(r.value,"ABC");
 assert.equal(recordDesignerEdit(r.history,{kind:"field",key:"name",before:"ABC",after:"D"}).future.length,0);
});
test("both redo keys work, preferences and normal text editing respected",()=>{
 const e=(key,shiftKey=false,extra={})=>({key,shiftKey,ctrlKey:true,...extra});
 assert.equal(designerShortcut(e("z")),"undo");assert.equal(designerShortcut(e("Z",true)),"redo");assert.equal(designerShortcut(e("y")),"redo");
 assert.equal(designerShortcut(e("y"),"shiftZ"),null);assert.equal(designerShortcut(e("Z",true),"y"),null);
 assert.equal(designerShortcut(e("v")),"paste");assert.equal(designerShortcut(e("c")),"copy");
 assert.equal(designerShortcut(e("z",false,{target:{closest:()=>true}})),null);
 assert.equal(designerShortcut(e("z",false,{defaultPrevented:true})),null);
});
