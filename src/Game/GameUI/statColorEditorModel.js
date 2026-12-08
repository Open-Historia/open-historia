/*! Authoring-only helpers; do not quantize stored rules or game readings. */
import { STAT_COLOR_THRESHOLD_LIMIT, statColorChangeRelative, statColorBandMagnitude, statColorBandColor } from "../../runtime/statIndexDefinitions.js";
import { normalizeStatColorBands,supportsStatColorBands } from "../../../server/statColorBands.js";
const limit=STAT_COLOR_THRESHOLD_LIMIT;
export const clampColorEditorNumber=(n,a,b)=>Math.min(b,Math.max(a,n));
export function colorEditorDomain([a,b],{zoom=1,minimum,maximum}={}){
 const pad=Math.max(b-a,Math.abs(a)*.05,Math.abs(b)*.05,.01)*zoom;
 // The viewport may be zoomed without altering a threshold. Keep imported
 // thresholds visible even if they lie outside the statistic's value bounds.
 const lo=Number.isFinite(minimum)?Math.max(-limit,Math.min(minimum,a)):-limit;
 const hi=Number.isFinite(maximum)?Math.min(limit,Math.max(maximum,b)):limit;
 return [Math.max(lo,a-pad),Math.min(hi,b+pad)];
}
export function initialColorEditorRule(stat,mode){
 if(mode==="change")return {mode,thresholds:[-.1,.1],colors:["#ef4444","#94a3b8","#34d399"]};
 // A native metric's validation range is not a recommendation for warning
 // levels. This is only an editable starting example, never a migration.
 if(stat.nativeMetric==="inflation")return {mode,thresholds:[3,8],colors:["#34d399","#eab308","#ef4444"]};
 const min=Number.isFinite(stat.minimum)?stat.minimum:0,max=Number.isFinite(stat.maximum)&&stat.maximum>min?stat.maximum:min+100;
 const span=max-min;
 const a=Number((min+span/3).toPrecision(8)),b=Number((min+2*span/3).toPrecision(8));
 return {mode,thresholds:a<b&&Math.abs(a)<=limit&&Math.abs(b)<=limit?[a,b]:[0,100],colors:["#34d399","#eab308","#ef4444"]};
}
export function colorEditorPreviewValue(stat,rule,magnitude){
 if(rule.mode!=="value")return magnitude;
 const lo=Number.isFinite(stat.minimum)?stat.minimum:-Infinity;
 const hi=Number.isFinite(stat.maximum)?stat.maximum:Infinity;
 return clampColorEditorNumber(magnitude,lo,hi);
}
export function colorEditorStep([a,b]){
 const raw=(b-a)/100;
 const decade=10**Math.floor(Math.log10(raw));
 if(!Number.isFinite(decade)||decade===0)return raw;
 return ([1,2,5,10].find(n=>n*decade>=raw)||10)*decade;
}
export function colorEditorSnap(n,domain){
 const step=colorEditorStep(domain);
 const snapped=Number((Math.round(n/step)*step).toPrecision(12));
 return clampColorEditorNumber(snapped,...domain);
}
// An imported exact threshold is never changed by displaying it. Use a
// compact readable label, mark an approximation, and retain the exact title.
export function colorEditorNumber(n,locale){
 if(!Number.isFinite(n))return {text:"\u2014",exact:""};
 const rounded=Number(n.toPrecision(5));
 const text=rounded.toLocaleString(locale,{maximumSignificantDigits:5});
 return {text:(rounded===n?"":"\u2248")+text,exact:String(n)};
}
export function colorEditorBandLabels([lower,upper],locale){
 const a=colorEditorNumber(lower,locale),b=colorEditorNumber(upper,locale);
 // If compact display collapses the interval, show exact values instead.
 const x=a.text===b.text?a.exact:a.text,y=a.text===b.text?b.exact:b.text;
 return [
  {text:"< "+x,exact:"< "+a.exact},
  {text:x+" \u2264 x < "+y,exact:a.exact+" <= x < "+b.exact},
  {text:"\u2265 "+y,exact:">= "+b.exact},
 ];
}
export function colorEditorExample(stat,rule,magnitude){
 const previous=rule.mode==="change"?(stat.kind==="percentage"?3.2:stat.kind==="index"?50:100):null;
 const current=previous===null?magnitude:statColorChangeRelative(stat)?previous+previous*magnitude/100:previous+magnitude;
 const effective={...stat,colorBands:rule};
 return {previous,current,magnitude:statColorBandMagnitude(effective,current,previous),color:statColorBandColor(effective,current,previous)};
}
export function reverseColorEditorBands(rule){
 return {...rule,colors:[...rule.colors].reverse()};
}

// A session clipboard is display metadata only, independent of metric copies.
export function copyStatColorStyle(stat){
 if(!supportsStatColorBands(stat))return null;
 const color=stat.color||"#94a3b8";
 if(typeof color!=="string"||!/^#[0-9a-f]{6}$/i.test(color))return null;
 try{return {kind:stat.kind,label:stat.label,color,colorBands:normalizeStatColorBands(stat.colorBands,stat)};}
 catch{return null;}
}
export function statColorStylePatch(stat,style){
 if(!style||!supportsStatColorBands(stat)||stat.kind!==style.kind||typeof style.color!=="string"||!/^#[0-9a-f]{6}$/i.test(style.color))return null;
 try{return {color:style.color,colorBands:normalizeStatColorBands(style.colorBands,stat)};}
 catch{return null;}
}
