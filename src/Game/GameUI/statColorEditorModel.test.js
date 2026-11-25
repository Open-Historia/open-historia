import test from "node:test";
import assert from "node:assert/strict";
import {colorEditorDomain,colorEditorStep,colorEditorSnap,colorEditorNumber,colorEditorBandLabels,colorEditorExample,initialColorEditorRule,colorEditorPreviewValue,reverseColorEditorBands,copyStatColorStyle,statColorStylePatch} from "./statColorEditorModel.js";
const colors=["#ef4444","#94a3b8","#34d399"];
const rule={mode:"change",thresholds:[-.1,.1],colors};
test("pointer and keyboard edits snap to human-friendly increments without changing imported rules",()=>{
 const domain=colorEditorDomain(rule.thresholds);
 assert.equal(colorEditorStep(domain),.01);
 assert.equal(colorEditorSnap(-.1444444444,domain),-.14);
 assert.equal(colorEditorSnap(.1444444444,domain),.14);
 assert.deepEqual(rule.thresholds,[-.1,.1]);
 const large=colorEditorDomain([1e9,2e9]);
 assert.equal(colorEditorSnap(1.23456789e9,large),1.25e9);
 assert.ok(colorEditorSnap(1e19,large)<=large[1]);
});
test("labels expose boundary direction and preserve exact imported values",()=>{
 const labels=colorEditorBandLabels([-.1444444444,.1],"en-US");
 assert.equal(labels[0].exact,"< -0.1444444444");
 assert.equal(labels[1].exact,"-0.1444444444 <= x < 0.1");
 assert.equal(labels[2].exact,">= 0.1");
 assert.match(labels[0].text,/\u2248-0.14444/);
 assert.equal(colorEditorNumber(0,"en-US").text,"0");
 assert.equal(colorEditorBandLabels([1.000001,1.000002],"en-US")[1].text,"1.000001 \u2264 x < 1.000002");
});
test("preview uses native magnitude and colour semantics; swap only reverses swatches",()=>{
 const pct={kind:"percentage"};
 const sample=colorEditorExample(pct,rule,.4);
 assert.equal(sample.previous,3.2);
 assert.equal(sample.current,3.6);
 assert.equal(sample.color,colors[2]);
 const relative=colorEditorExample({kind:"currency"},rule,-2);
 assert.equal(relative.previous,100);
 assert.equal(relative.current,98);
 assert.equal(relative.magnitude,-2);
 assert.equal(relative.color,colors[0]);
 const reversed=reverseColorEditorBands(rule);
 assert.deepEqual(reversed.thresholds,rule.thresholds);
 assert.deepEqual(reversed.colors,[colors[2],colors[1],colors[0]]);
 assert.equal(colorEditorExample(pct,reversed,.4).color,colors[0]);
 assert.deepEqual(rule.colors,colors);
 const valueRule={...rule,mode:"value",thresholds:[3,8]};
 assert.deepEqual(colorEditorExample(pct,valueRule,6.5),{previous:null,current:6.5,magnitude:6.5,color:colors[1]});
});

test("native inflation starts with useful editable examples, not the validation range",()=>{
 const inflation={kind:"percentage",nativeMetric:"inflation",minimum:-100,maximum:1000};
 const r=initialColorEditorRule(inflation,"value");
 assert.deepEqual(r.thresholds,[3,8]);
 assert.deepEqual(initialColorEditorRule(inflation,"change").thresholds,[-.1,.1]);
 const domain=colorEditorDomain(r.thresholds,{minimum:-100,maximum:1000});
 assert.deepEqual(domain,[-2,13]);
 assert.equal(colorEditorSnap(3,domain),3);
 assert.equal(colorEditorSnap(8,domain),8);
 assert.deepEqual(colorEditorDomain(r.thresholds,{zoom:64,minimum:-100,maximum:1000}),[-100,328]);
 assert.deepEqual(r.thresholds,[3,8]);
 // A custom stat merely named Inflation must not acquire native defaults.
 assert.notDeepEqual(initialColorEditorRule({kind:"percentage",label:"Inflation",minimum:-100,maximum:1000},"value").thresholds,[3,8]);
});
test("scale expansion and zoom preserve thresholds, including imported out-of-range definitions",()=>{
 const thresholds=[20,140],opts={minimum:-100,maximum:1000};
 assert.deepEqual(colorEditorDomain(thresholds,opts),[-100,260]);
 assert.deepEqual(colorEditorDomain(thresholds,{...opts,zoom:.0625}),[12.5,147.5]);
 assert.deepEqual(colorEditorDomain(thresholds,{...opts,zoom:64}),[-100,1000]);
 assert.deepEqual(thresholds,[20,140]);
 assert.deepEqual(colorEditorDomain([-120,140],opts),[-120,400]);
 assert.equal(colorEditorPreviewValue(opts,{mode:"value"},-420),-100);
 assert.equal(colorEditorPreviewValue(opts,{mode:"value"},1200),1000);
 assert.equal(colorEditorPreviewValue(opts,{mode:"change"},-420),-420);
});

test("colour style snapshots copy only display metadata and preserve exact thresholds independently",()=>{
 const source={kind:"percentage",key:"inflation",nativeMetric:"inflation",label:"Inflation",color:"#34d399",colorBands:{mode:"value",thresholds:[10,20.123456789],colors:["#34d399","#eab308","#ef4444"]}};
 const target={kind:"percentage",key:"growth",label:"Growth",minimum:-90,maximum:100,nativeMetric:"gdpGrowthMonthly",icon:"G",description:"growth guidance",color:"#ffffff"};
 const style=copyStatColorStyle(source);
 const patch=statColorStylePatch(target,style);
 assert.deepEqual(Object.keys(patch).sort(),["color","colorBands"]);
 assert.deepEqual(patch,{color:source.color,colorBands:source.colorBands});
 patch.colorBands.thresholds[0]=5;
 source.colorBands.colors[0]="#000000";
 assert.deepEqual(statColorStylePatch(target,style).colorBands,{mode:"value",thresholds:[10,20.123456789],colors:["#34d399","#eab308","#ef4444"]});
 assert.deepEqual({...target,...statColorStylePatch(target,style)},{...target,color:"#34d399",colorBands:style.colorBands});
 assert.equal(statColorStylePatch({...target,kind:"number"},style),null);
 assert.equal(statColorStylePatch({...target,kind:"currency",nativeMetric:"treasuryCash"},style),null);
});
test("fixed style clears conditional bands; unsupported or malformed styles cannot paste",()=>{
 const fixed=copyStatColorStyle({kind:"index",label:"Fixed",color:"#112233"});
 const target={kind:"index",key:"readiness",nativeMetric:"militaryReadiness",colorBands:{mode:"value",thresholds:[30,60],colors}};
 assert.deepEqual(statColorStylePatch(target,fixed),{color:"#112233",colorBands:undefined});
 const change=copyStatColorStyle({kind:"index",label:"Other",color:"#123456",colorBands:rule});
 assert.equal(statColorStylePatch(target,change),null);
 assert.equal(statColorStylePatch(target,{...fixed,color:"invalid"}),null);
 assert.equal(copyStatColorStyle({kind:"composition"}),null);
 assert.equal(copyStatColorStyle({kind:"currency",nativeMetric:"treasuryCash"}),null);
});
