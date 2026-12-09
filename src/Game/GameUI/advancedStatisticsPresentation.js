/*! Read-only Advanced Statistics presentation helpers. */
import { compositionDenominatorStat, compositionCategories } from "../../runtime/statIndexDefinitions.js";
import { resolveNationalStatHistoryReading } from "../../runtime/statsMetricBindings.js";
import { compositionHistoryRows } from "./statsAssessmentHistoryPresentation.js";

export function advancedHistoryDomain(values,{bounded01=false,nonNegative=false}={}){
 const valid=values.filter(Number.isFinite);
 if(!valid.length)return null;
 let min=Math.min(...valid),max=Math.max(...valid);
 if(bounded01)return {min:Math.min(0,min),max:Math.max(100,max)};
 const span=max-min;
 const padding=span>0?span*.12:Math.max(Math.abs(min)*.1,1);
 min-=padding;max+=padding;
 if(nonNegative&&valid.every(n=>n>=0))min=Math.max(0,min);
 return {min,max};
}

export function advancedCompositionSnapshot(stat,sample,rows){
 const reading=resolveNationalStatHistoryReading(stat,sample);
 const source=compositionDenominatorStat(stat.composition,rows);
 // A native total selected explicitly in a composition definition is not an
 // alias for an independently authored GDP or population card.
 const value=source?.nativeMetric==="gdp"?sample?.gdp:
  source?.nativeMetric==="totalPopulation"?sample?.population:
  source?resolveNationalStatHistoryReading(source,sample).value:null;
 const denominator=source?{stat:source,status:Number.isFinite(value)&&value>=0?"ready":"unavailable",value:Number.isFinite(value)&&value>=0?value:null}:null;
 return {...reading,denominator};
}

export function advancedCompositionHistory(stat,samples,rows){
 return samples.map((sample,index)=>({...advancedCompositionSnapshot(stat,sample,rows),sample,index,id:String(sample.date)+":"+String(sample.round??0)+":"+index}));
}

export function advancedCompositionComparison(stat,previous,current){
 return previous?.value&&current?.value?compositionHistoryRows(previous.value,current.value,stat.composition):null;
}

export function advancedCompositionSummary(stat,value){
 return value?compositionCategories(value,stat.composition).map(category=>({label:category.label,identity:category.identity??category.key,share:value.shares[category.key],color:category.color})):[];
}
