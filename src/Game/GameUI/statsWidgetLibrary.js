/*! Open Historia - presentation catalog and atomic additions to the shared draft. */
import { STATS_SYSTEM_WIDGET,STATS_FINANCE_WIDGET,statsSystemWidgetSpec,addStatsSystemWidget,addStatsWidget,MAX_CUSTOM_STATS,MAX_STATS_PER_SECTION,MAX_STATS_WIDGETS,illustrativeComposition,compositionDenominatorStat } from "../../runtime/statIndexDefinitions.js";
import { builtInStatsReadings,nativeReadingName } from "./builtInStatsReadings.js";
import { addBuiltInStatsMetric } from "./advancedStatsDraft.js";

const systemInfo=Object.freeze({
  [STATS_SYSTEM_WIDGET]:Object.freeze({label:"What changed?",description:"Shows recent accepted assessments and event effects for your own country."}),
  [STATS_FINANCE_WIDGET]:Object.freeze({label:"Finances",description:"Private Treasury balance, recurring fiscal rates and the latest modeled fiscal result."}),
});
export const systemWidgetInfo=id=>typeof id==="string"&&Object.hasOwn(systemInfo,id)?systemInfo[id]:null;
export function widgetLibraryEntries(sections,layout){
  const rows=sections.flatMap(section=>section.stats);
  const bindings=new Set(rows.map(row=>row.nativeMetric).filter(Boolean));
  return [
    ...Object.entries(systemInfo).map(([id,info])=>({type:"system",id,...info,used:layout.widgets.some(w=>w.system===id)})),
    ...rows.map(row=>({type:"metric",id:row.key,label:row.label,description:row.nativeMetric?nativeReadingName(row.nativeMetric):row.description||"Custom statistic",row,count:layout.widgets.filter(w=>w.metricKey===row.key).length})),
    ...builtInStatsReadings().filter(reading=>!bindings.has(reading.id)).map(reading=>({type:"native",id:reading.id,label:nativeReadingName(reading.id),description:reading.description,reading})),
  ];
}
export function libraryEntryBlocked(entry,sections,layout,sectionKey){
  const section=sections.find(s=>s.key===sectionKey);
  if(!section||!entry||typeof entry.id!=="string"||layout.widgets.length>=MAX_STATS_WIDGETS)return true;
  if(entry.type==="system")return !statsSystemWidgetSpec(entry.id)||layout.widgets.some(w=>w.system===entry.id);
  if(entry.type==="metric")return !sections.some(s=>s.stats.some(row=>row.key===entry.id));
  if(entry.type==="native")return !builtInStatsReadings().some(reading=>reading.id===entry.id)||sections.some(s=>s.stats.some(row=>row.nativeMetric===entry.id))||sections.reduce((n,s)=>n+s.stats.length,0)>=MAX_CUSTOM_STATS||section.stats.length>=MAX_STATS_PER_SECTION;
  return true;
}
export function addLibraryWidget(layout,sections,entry,sectionKey){
  if(libraryEntryBlocked(entry,sections,layout,sectionKey))throw new Error("Cannot add widget");
  if(entry.type==="system")return {sections,...addStatsSystemWidget(layout,sections,sectionKey,entry.id)};
  if(entry.type==="metric")return {sections,...addStatsWidget(layout,sections,entry.id,sectionKey)};
  // A missing native reading creates exactly one typed definition and widget.
  // Nothing commits unless the complete pair passes existing native validators.
  const added=addBuiltInStatsMetric(sections,sectionKey,entry.id,nativeReadingName(entry.id));
  return {sections:added.sections,...addStatsWidget(layout,added.sections,added.key,sectionKey)};
}

export const sampleValue = stat => {
  if(stat.kind==="composition")return illustrativeComposition(stat.composition);
  const n=stat.nativeMetric==="militaryPower"?35.4:stat.kind==="index"?67:stat.kind==="currency"?(stat.key==="gdp"||stat.nativeMetric==="gdp"?45000000000:stat.key==="gdpPerCapita"||stat.nativeMetric==="gdpPerCapita"?24500:4200):stat.kind==="percentage"?3.2:1845000;
  return Math.max(stat.minimum??-Infinity,Math.min(stat.maximum??Infinity,n));
};

export const sampleCompositionDenominator=(stat,rows)=>{
  if(stat.kind!=="composition")return null;
  const source=compositionDenominatorStat(stat.composition,rows);
  return source?{stat:source,status:"ready",value:Math.max(0,sampleValue(source))}:null;
};
