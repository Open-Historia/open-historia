import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {editorShortcutKey,editorShortcutBlocked,isEditorTextInput} from "./editorShortcutKey.js";
import {toolForHotkey} from "../Editor/editorToolHotkeys.js";
import {TOOLS} from "../Editor/editorToolCatalog.js";
import {designerShortcut} from "../Game/GameUI/designerEditHistory.js";
const russian="\u0444\u0438\u0441\u0432\u0443\u0430\u043f\u0440\u0448\u043e\u043b\u0434\u044c\u0442\u0449\u0437\u0439\u043a\u044b\u0435\u0433\u043c\u0446\u0447\u043d\u044f";
const ru=(letter,extra={})=>({key:russian[letter.toUpperCase().charCodeAt(0)-65],code:"Key"+letter.toUpperCase(),...extra});
test("N048: all 19 map tools retain their bindings under Cyrillic input",()=>{
 for(const tool of TOOLS){
  assert.equal(toolForHotkey(ru(tool.hotkey)),tool.id);
  assert.equal(toolForHotkey({key:tool.hotkey.toLowerCase(),code:"Key"+tool.hotkey}),tool.id);
 }
 assert.equal(toolForHotkey({key:"\u03b2",code:"KeyB"}),"move");
 assert.equal(toolForHotkey({key:"\u05de",code:"KeyM"}),"region-box");
});
test("N048: existing scenario editor bindings and redo preference work with Cyrillic",()=>{
 for(const [letter,action] of [["z","undo"],["y","redo"],["c","copy"],["v","paste"],["x","cut"],["d","duplicate"],["s","save"],["l","lock"]]){
  for(const modifier of ["ctrlKey","metaKey"])assert.equal(designerShortcut(ru(letter,{[modifier]:true})),action);
 }
 assert.equal(designerShortcut(ru("z",{ctrlKey:true,shiftKey:true})),"redo");
 assert.equal(designerShortcut(ru("z",{ctrlKey:true,shiftKey:true}),"y"),null);
 assert.equal(designerShortcut(ru("y",{ctrlKey:true}),"shiftZ"),null);
 assert.equal(designerShortcut(ru("f")),"fit");
 assert.equal(designerShortcut(ru("l")),"lock");
 for(const [key,action] of [["?","help"],["+","zoomIn"],["-","zoomOut"],["Escape","escape"],["Delete","delete"]])assert.equal(designerShortcut({key}),action);
 // Retain established Latin-layout semantics instead of forcing QWERTY.
 assert.equal(editorShortcutKey({key:"z",code:"KeyY"}),"z");
 assert.equal(designerShortcut({key:"z",code:"KeyY",ctrlKey:true}),"undo");
});
test("N048: no interception of text, IME, AltGraph, dead keys, consumed events or map sketches",()=>{
 for(const target of [{tagName:"INPUT"},{tagName:"TEXTAREA"},{tagName:"SELECT"},{isContentEditable:true},{closest:()=>({})}]){
  assert.equal(isEditorTextInput(target),true);
  assert.equal(toolForHotkey(ru("v",{target})),null);
  assert.equal(designerShortcut(ru("v",{ctrlKey:true,target})),null);
  // Preserve deliberate designer save-from-field behavior.
  assert.equal(designerShortcut(ru("s",{ctrlKey:true,target})),"save");
 }
 for(const extra of [{isComposing:true},{defaultPrevented:true},{key:"Dead"},{key:"Process"},{keyCode:229},{getModifierState:k=>k==="AltGraph"}]){
  assert.ok(editorShortcutBlocked(ru("v",extra)));
  assert.equal(toolForHotkey(ru("v",extra)),null);
  assert.equal(designerShortcut(ru("v",{ctrlKey:true,...extra})),null);
 }
 for(const extra of [{ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true},{repeat:true}])assert.equal(toolForHotkey(ru("v",extra)),null);
 assert.equal(toolForHotkey(ru("v"),{sketching:true}),null);
 assert.equal(toolForHotkey(ru("v"),{modalOpen:true}),null);
 assert.equal(editorShortcutKey({key:"ArrowLeft",code:"ArrowLeft"}),"arrowleft");
});
test("N048: real map history and clipboard dispatchers share the tested layout resolver",()=>{
 const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
 assert.match(read("../Editor/OlMap.jsx"),/const k = editorShortcutKey\(e\);/);
 assert.match(read("../Editor/MapEditor.jsx"),/const key = editorShortcutKey\(e\);/);
 assert.match(read("../Game/GameUI/AdvancedStatsCanvas.jsx"),/editorShortcutBlocked\(e\)/);
});
