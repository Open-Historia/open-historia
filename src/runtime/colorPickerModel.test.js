import test from "node:test";
import assert from "node:assert/strict";
import { normalizePickerHex,pickerHexToRgb,pickerRgbToHex,pickerRgbToHsv,pickerHsvToRgb,pickerDraftFromHex,pickerDraftFromHsv,editPickerHex,editPickerRgb,normalizeRecentColors,readRecentColors,rememberRecentColor,RECENT_COLOR_KEY,RECENT_COLOR_LIMIT } from "./colorPickerModel.js";
test("hex parsing preserves valid RGB and refuses malformed input",()=>{
 assert.equal(normalizePickerHex("#ABC"),"#aabbcc");
 assert.equal(normalizePickerHex("32D399"),"#32d399");
 for(const input of ["","#","abcd","rgba(1,2,3,1)","#12g456","#abcdef00",null])assert.equal(normalizePickerHex(input),null);
 assert.deepEqual(pickerHexToRgb("#32d399"),[50,211,153]);
 assert.equal(pickerRgbToHex([50,211,153]),"#32d399");
 for(const rgb of [[256,0,0],[-1,0,0],[1.2,0,0],[1,2]])assert.equal(pickerRgbToHex(rgb),null);
});
test("HSV round trips colors including grayscale and hue endpoints",()=>{
 for(let r=0;r<=255;r+=17)for(let g=0;g<=255;g+=17)for(let b=0;b<=255;b+=17){
  const rgb=[r,g,b];assert.deepEqual(pickerHsvToRgb(pickerRgbToHsv(rgb)),rgb);
 }
 assert.deepEqual(pickerHsvToRgb({h:360,s:1,v:1}),[255,0,0]);
 assert.equal(pickerRgbToHsv([0,0,0],240).h,240);
 assert.equal(pickerDraftFromHsv({h:120,s:1,v:1}).value,"#00ff00");
});
test("partial or out-of-range text does not become an applied color",()=>{
 const initial=pickerDraftFromHex("#32d399");
 let draft=editPickerHex(initial,"#12");
 assert.equal(draft.valid,false);assert.equal(draft.value,initial.value);
 draft=editPickerHex(draft,"#123456");
 assert.equal(draft.valid,true);assert.deepEqual(draft.rgb,["18","52","86"]);
 draft=editPickerRgb(draft,0,"999");
 assert.equal(draft.valid,false);assert.equal(draft.value,"#123456");
 draft=editPickerRgb(draft,1,"");assert.equal(draft.valid,false);
 draft=editPickerRgb(draft,0,"255");assert.equal(draft.valid,false);
 draft=editPickerRgb(draft,1,"0");assert.equal(draft.valid,true);assert.equal(draft.value,"#ff0056");
});

test("last-used colors persist, deduplicate, and stay bounded",()=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
 const entries=new Map();
 Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
  getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v)
 }});
 try{
  assert.deepEqual(readRecentColors(),[]);
  assert.deepEqual(rememberRecentColor("#ABC"),["#aabbcc"]);
  assert.deepEqual(rememberRecentColor("#123456"),["#123456","#aabbcc"]);
  assert.deepEqual(rememberRecentColor("#AABBCC"),["#aabbcc","#123456"]);
  assert.deepEqual(rememberRecentColor("invalid"),["#aabbcc","#123456"]);
  for(let i=0;i<12;i++)rememberRecentColor("#"+i.toString(16).padStart(6,"0"));
  assert.equal(readRecentColors().length,RECENT_COLOR_LIMIT);
  assert.equal(readRecentColors()[0],"#00000b");
  assert.deepEqual(JSON.parse(entries.get(RECENT_COLOR_KEY)),readRecentColors());
  entries.set(RECENT_COLOR_KEY,JSON.stringify(["#ABC",null,"#aabbcc","invalid","#000000"]));
  assert.deepEqual(readRecentColors(),["#aabbcc","#000000"]);
  entries.set(RECENT_COLOR_KEY,"{}");assert.deepEqual(readRecentColors(),[]);
  assert.deepEqual(normalizeRecentColors("bad"),[]);
  Object.defineProperty(globalThis,"localStorage",{configurable:true,get(){throw new Error("blocked");}});
  assert.doesNotThrow(()=>rememberRecentColor("#fedcba"));
  assert.equal(readRecentColors()[0],"#fedcba");
 }finally{if(old)Object.defineProperty(globalThis,"localStorage",old);else delete globalThis.localStorage;}
});
