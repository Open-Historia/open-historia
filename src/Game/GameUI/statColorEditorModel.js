/*! Authoring-only helpers; do not quantize stored rules or game readings. */
import { STAT_COLOR_THRESHOLD_LIMIT, statColorChangeRelative, statColorBandMagnitude, statColorBandColor } from "../../runtime/statIndexDefinitions.js";
const limit=STAT_COLOR_THRESHOLD_LIMIT;
export const clampColorEditorNumber=(n,a,b)=>Math.min(b,Math.max(a,n));
export function colorEditorDomain([a,b]){
 const pad=Math.max(b-a,Math.abs(a)*.05,Math.abs(b)*.05,.01);
 return [Math.max(-limit,a-pad),Math.min(limit,b+pad)];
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
