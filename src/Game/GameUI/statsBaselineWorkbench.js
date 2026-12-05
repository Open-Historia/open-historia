/*! Pure UI projection of the existing scenario baseline authority. */
import {baselineNativeRows,baselineNativeOwnerMetric,normalizeBaselineDefinition} from "../../runtime/scenarioStatBaselines.js";
import {readCompositionValue} from "../../runtime/statIndexDefinitions.js";
const rowId=(family,key)=>family+":"+key;
export function baselineWorkbenchGroups(definition){
 const d=normalizeBaselineDefinition(definition);
 const native=new Map(baselineNativeRows(d).map(r=>[r.id,r]));
 const seen=new Set();
 const groups=(d.custom?d.sections:[]).map(s=>({...s,stats:s.stats.flatMap(r=>{
  if(!r.nativeMetric)return [{...r,family:"customStats",id:rowId("customStats",r.key),...(r.key==="intelligenceService"?{legacyIntelligence:true}:{})}];
  const owner=baselineNativeOwnerMetric(r.nativeMetric),n=native.get(owner);
  if(!n||seen.has(owner))return [];
  seen.add(owner);
  return [{...r,...n,label:r.nativeMetric===owner?r.label:n.label,key:owner,nativeMetric:owner,family:"native",id:rowId("native",owner)}];
 })})).filter(s=>s.stats.length);
 const rest=[...native.values()].filter(r=>!seen.has(r.id)).map(r=>({...r,key:r.id,family:"native",id:rowId("native",r.id)}));
 if(rest.length)groups.push({key:"__native_baselines",label:"Native readings",stats:rest});
 return groups;
}
export const baselineCompositionEntries=(row,value)=>{
 const recorded=readCompositionValue(value,row.composition);
 return row.composition.mode==="dynamic"?(recorded?Object.entries(recorded.shares).sort(([a],[b])=>a==="Other"?1:b==="Other"?-1:0).map(([name,bps])=>({name,percent:String(bps/100)})):[{name:"",percent:""},{name:"Other",percent:""}]):row.composition.categories.map(c=>({name:c.key,label:c.label,percent:recorded?String(recorded.shares[c.key]/100):""}));
};
export const parseBaselineComposition=(row,entries)=>{
 const pairs=entries.map(e=>{
  if(!e.name.trim()||!/^\d+(?:\.\d{1,2})?$/.test(e.percent.trim()))throw Error("Enter every category and a percentage with at most two decimal places.");
  return [e.name.trim(),Math.round(Number(e.percent)*100)];
 });
 if(new Set(pairs.map(([k])=>k.toLowerCase())).size!==pairs.length)throw Error("Duplicate composition category.");
 const result=readCompositionValue({kind:"composition",...(row.composition.mode==="dynamic"?{mode:"dynamic"}:{}),shares:Object.fromEntries(pairs)},row.composition);
 if(!result)throw Error("Shares must total exactly 100% and match the category definition.");
 return result;
};

// Group long numbers only in the resting presentation; editing and storage
// continue to use the exact canonical numeric value and decimal precision.
export function baselineInputText(value){
 if(value===undefined)return "";
 const text=String(value),match=/^([+-]?\d+)(\.\d+)?$/.exec(text);
 return match?match[1].replace(/\B(?=(\d{3})+(?!\d))/g,",")+(match[2]??""):text;
}
export function parseBaselineNumber(raw){
 const text=raw.trim();
 if(!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/.test(text))throw Error("Enter a valid number.");
 return Number(text.replaceAll(",",""));
}
