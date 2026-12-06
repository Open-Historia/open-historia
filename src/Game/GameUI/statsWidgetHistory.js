/*! Read-only chart geometry for the shared Statistics widget renderer. */
import { gameDateDayNumber } from "../../runtime/gameDates.js";
import { resolveNationalStatHistoryReading } from "../../runtime/statsMetricBindings.js";
import { historySamplesInRange } from "./statsHistoricalTracking.js";

export function widgetHistoryPoints(stat,samples,{date,round,range="all"}={}) {
  const cutoff=date?gameDateDayNumber(date):Infinity;
  if(date&&!Number.isFinite(cutoff))return [];
  const byDay=new Map();
  for(const sample of Array.isArray(samples)?samples:[]){
    const day=gameDateDayNumber(sample?.date);
    if(!Number.isFinite(day)||day>cutoff||(day===cutoff&&Number.isFinite(round)&&Number.isFinite(sample.round)&&sample.round>round))continue;
    const previous=byDay.get(day);
    if(!previous||(sample.round??0)>=(previous.round??0))byDay.set(day,sample);
  }
  const ordered=[...byDay.values()].sort((a,b)=>gameDateDayNumber(a.date)-gameDateDayNumber(b.date));
  return historySamplesInRange(ordered,range).map(sample=>({
    date:sample.date,day:gameDateDayNumber(sample.date),value:resolveNationalStatHistoryReading(stat,sample).value,
  }));
}
// Preview samples are never placed in campaign history.
export function illustrativeWidgetPoints(stat,value,range="all"){
  if(!Number.isFinite(value))return [];
  const dates=Array.from({length:11},(_,i)=>(2016+i)+"-01-01");
  const weights=[.61,.66,.72,.75,.68,.77,.84,.79,.91,.95,1];
  const points=dates.map((date,i)=>({date,day:gameDateDayNumber(date),value:Math.max(stat.minimum??-Infinity,Math.min(stat.maximum??Infinity,value*weights[i]))}));
  const years={"1y":1,"5y":5,"10y":10}[range];
  return years?points.filter(p=>p.day>=points.at(-1).day-years*365.2425):points;
}
export function widgetHistoryGeometry(points,{bars=false,width=200,height=64}={}) {
  const valid=points.filter(p=>typeof p.value==="number"&&Number.isFinite(p.value)&&Number.isFinite(p.day));
  if(valid.length<2||valid[0].day===valid.at(-1).day)return null;
  const first=valid[0],last=valid.at(-1),values=valid.map(p=>p.value);
  let lo=Math.min(...values),hi=Math.max(...values);
  if(bars){lo=Math.min(lo,0);hi=Math.max(hi,0);}
  if(hi===lo){const pad=Math.max(Math.abs(hi)*.05,1);lo=Math.max(-Number.MAX_VALUE,lo-pad);hi=Math.min(Number.MAX_VALUE,hi+pad);}
  // Reserve half a bar on both ends before projecting dates. Never clamp
  // individual bars: doing so changes their chronological centre spacing.
  const duration=last.day-first.day;
  const gapFraction=Math.min(...valid.slice(1).map((p,i)=>(p.day-valid[i].day)/duration));
  const barWidth=bars?Math.min(72,width*.72*gapFraction/(1+.72*gapFraction)):0;
  const x=p=>barWidth/2+(p.day-first.day)/duration*(width-barWidth);
  const span=hi-lo,scale=Math.max(Math.abs(lo),Math.abs(hi),1);
  const y=v=>height*(1-(Number.isFinite(span)?(v-lo)/span:(v/scale-lo/scale)/(hi/scale-lo/scale)));
  const segments=[];let segment=[];
  for(const p of points){
    if(p.day<first.day||p.day>last.day||!Number.isFinite(p.value)){
      if(segment.length){segments.push(segment);segment=[];}
      continue;
    }
    segment.push([x(p),y(p.value)]);
  }
  if(segment.length)segments.push(segment);
  const paths=segments.map(s=>s.map(([a,b],i)=>(i?"L":"M")+a.toFixed(2)+","+b.toFixed(2)).join(" "));
  const dots=segments.filter(s=>s.length===1).flat();
  const fills=segments.filter(s=>s.length>1).map(s=>"M"+s[0][0].toFixed(2)+","+height+" "+s.map(([a,b])=>"L"+a.toFixed(2)+","+b.toFixed(2)).join(" ")+" L"+s.at(-1)[0].toFixed(2)+","+height+" Z");
  const rects=bars?valid.map(p=>({x:x(p)-barWidth/2,y:Math.min(y(0),y(p.value)),w:barWidth,h:Math.abs(y(p.value)-y(0)),date:p.date,value:p.value})):[];
  const dates=valid.map(p=>({date:p.date,x:x(p)}));
  return {first,last,lo,hi,paths,dots,fills,rects,dates,zero:y(0),delta:last.value-first.value,
    relative:first.value===0?null:(last.value-first.value)/Math.abs(first.value)*100};
}
// Layout pixels, not transformed editor zoom pixels. Suppress axes only
// when there is insufficient room for a readable plot and labels.
export function widgetChartFrame(width,height,wantsAxes,axisLabelWidth=0){
  const axisLeft=Math.max(60,Math.ceil(axisLabelWidth)+8);
  const axes=Boolean(wantsAxes&&width>=Math.max(155,axisLeft+95)&&height>=56);
  const left=axes?axisLeft:4,right=6,top=5,bottom=axes?18:4;
  return {axes,left,top,plotWidth:Math.max(1,width-left-right),plotHeight:Math.max(1,height-top-bottom)};
}
export function widgetChartDateTicks(dates,width){
  if(dates.length<2)return dates;
  const first=dates[0],last=dates.at(-1),ticks=[first];
  for(const date of dates.slice(1,-1)){
    if(date.x-ticks.at(-1).x>=90&&last.x-date.x>=90)ticks.push(date);
  }
  if(width>=90)ticks.push(last);
  return ticks;
}
export function widgetBoundedFraction(stat,value){
  if(!Number.isFinite(value))return null;
  const lo=stat.kind==="index"?0:stat.minimum,hi=stat.kind==="index"?100:stat.maximum;
  if(!Number.isFinite(lo)||!Number.isFinite(hi)||hi<=lo)return null;
  return Math.max(0,Math.min(1,(value-lo)/(hi-lo)));
}
