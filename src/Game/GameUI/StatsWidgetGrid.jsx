/*! Open Historia - shared authored national widget renderer. */
import React, { useLayoutEffect, useRef, useState } from "react";
import { readCustomStatNumber,STATS_HISTORY_APPEARANCES,STATS_FINANCE_WIDGET,projectStatsWidgets } from "../../runtime/statIndexDefinitions.js";
import { formatCustomStatValue, formatTreasuryWidgetValue } from "./customStatFormatting.js";
import { uiString } from "../../runtime/translator.js";
import {widgetHistoryPoints,widgetHistoryGeometry,widgetBoundedFraction,illustrativeWidgetPoints,widgetChartFrame,widgetChartDateTicks} from "./statsWidgetHistory.js";
import "./statsWidgetGrid.css";
import { conditionalStatColor } from "./statColorPresentation.js";
import StatsFinanceSummary from "./StatsFinanceSummary.jsx";
import StatsCompositionReading from "./StatsCompositionReading.jsx";

export const statsWidgetGridStyle = widget => ({
  "--sw-x":widget.x+1, "--sw-y":widget.y+1,
  "--sw-w":widget.w, "--sw-h":widget.h,
  "--sw-narrow":Math.max(1,Math.min(2,Math.ceil(widget.w/6))),
});
const historyPresentations=new Set(STATS_HISTORY_APPEARANCES);
export const statsWidgetAppearanceLabel=appearance=>{
  switch(appearance){
    case "donut":return uiString("Donut chart");
    case "pie":return uiString("Pie chart");
    case "stacked":return uiString("Stacked bar");
    case "table":return uiString("Table");
    case "meter":return uiString("Progress bar");
    case "gauge":return uiString("Gauge");
    case "delta":return uiString("Number with change");
    case "sparkline":return uiString("Sparkline");
    case "bars":return uiString("Historical bars");
    case "line":return uiString("Historical chart");
    default:return uiString("Number");
  }
};
export const StatsSystemWidgetPreview=({system}={})=>system===STATS_FINANCE_WIDGET?<StatsFinanceSummary illustrative/>:<div className="oh-swg-reading oh-swg-system"><strong>{uiString("What changed?")}</strong><div className="oh-swg-note">{uiString("Recent accepted changes appear here.")}</div></div>;
const deltaLabel=(stat,graph,options,displayCurrency)=>{
  const relative=options.changeMode==="relative",delta=relative?graph.relative:graph.delta;
  if(!Number.isFinite(delta))return null;
  const magnitude=Math.abs(delta),sign=delta>0?"+":delta<0?"-":"";
  const value=relative?magnitude.toLocaleString(undefined,{maximumFractionDigits:2})+"%":
    stat.kind==="percentage"?magnitude.toLocaleString(undefined,{maximumFractionDigits:4})+" "+uiString("percentage points"):
      stat.kind==="index"?magnitude.toLocaleString(undefined,{maximumFractionDigits:2})+" "+uiString("points"):
        formatCustomStatValue(stat,magnitude,{economicDisplayCurrency:displayCurrency});
  return sign+value;
};
function WidgetChart({points,appearance,options,stat,color,displayCurrency}){
  const frameRef=useRef(null);
  const [size,setSize]=useState({width:0,height:0,labelWidth:0});
  const bar=appearance==="bars";
  const wantsAxes=options.showAxes??(appearance==="line"||bar);
  const axisValue=n=>stat.kind==="index"?n.toLocaleString(undefined,{maximumFractionDigits:1}):formatCustomStatValue({...stat,compact:true},n,{economicDisplayCurrency:displayCurrency});
  const domain=wantsAxes?widgetHistoryGeometry(points,{bars:bar}):null;
  const labelKey=JSON.stringify(domain?[0,.5,1].map(p=>axisValue(domain.hi*(1-p)+domain.lo*p)):[]);
  useLayoutEffect(()=>{
    const frame=frameRef.current;
    if(!frame)return;
    const labels=JSON.parse(labelKey),context=labels.length?document.createElement("canvas").getContext("2d"):null;
    const observer=new ResizeObserver(([entry])=>{
      const width=Math.floor(entry.contentRect.width),height=Math.floor(entry.contentRect.height);
      let labelWidth=0;
      if(context){
        const font=getComputedStyle(frame);
        context.font=font.fontStyle+" "+font.fontWeight+" 10px "+font.fontFamily;
        labelWidth=Math.ceil(Math.max(0,...labels.map(label=>context.measureText(label).width)));
      }
      setSize(old=>old.width===width&&old.height===height&&old.labelWidth===labelWidth?old:{width,height,labelWidth});
    });
    observer.observe(frame);
    return ()=>observer.disconnect();
  },[labelKey]);
  const {width,height,labelWidth}=size;
  const {axes,left,top,plotWidth,plotHeight}=widgetChartFrame(width,height,wantsAxes,labelWidth);
  const graph=width>0&&height>0?widgetHistoryGeometry(points,{bars:bar,width:plotWidth,height:plotHeight}):null;
  const ticks=graph&&axes?widgetChartDateTicks(graph.dates,plotWidth):[];
  return <div data-oh-part="stats.chart" ref={frameRef} className="oh-swg-chart-frame">
    {graph&&<svg className="oh-swg-chart" viewBox={"0 0 "+width+" "+height} role="img" aria-label={stat.label}>
      <g transform={"translate("+left+","+top+")"}>
        {axes&&(plotHeight>=56?[0,.5,1]:[0,1]).map(p=><g key={p}><line x1="0" y1={p*plotHeight} x2={plotWidth} y2={p*plotHeight} stroke="var(--oh-grey-border-strong)" strokeDasharray="2 3"/><text x="-5" y={p*plotHeight+3} textAnchor="end" fill="var(--oh-grey-muted)" fontSize="10">{axisValue(graph.hi*(1-p)+graph.lo*p)}</text></g>)}
        {bar?<><line x1="0" x2={plotWidth} y1={graph.zero} y2={graph.zero} stroke="var(--oh-grey-border-strong)"/>
          {graph.rects.map(r=><rect key={r.date} x={r.x} y={r.y} width={r.w} height={r.h} fill={color} opacity={options.opacity??.85}><title>{r.date}: {axisValue(r.value)}</title></rect>)}</>:
          <>{graph.fills.map((d,i)=><path key={i} d={d} fill={color} opacity={options.opacity??.15}/>)}{graph.paths.map((d,i)=><path key={i} d={d} stroke={color} strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round"/>)}{graph.dots.map((p,i)=><circle key={i} cx={p[0]} cy={p[1]} r="2" fill={color}/>)}</>}
        {axes&&<g fill="var(--oh-grey-muted)" fontSize="10">{ticks.map((tick,i)=><text key={tick.date} x={i===0?0:i===ticks.length-1?plotWidth:tick.x} y={plotHeight+13} textAnchor={i===0?"start":i===ticks.length-1?"end":"middle"}>{tick.date}</text>)}</g>}
      </g>
    </svg>}
  </div>;
}
export function StatsWidgetReading({stat,value,appearance,options={},history=[],illustrative=false,historyScope,displayCurrency,treasuryMinor,denominator,children}) {
  if(stat.kind==="composition")return <StatsCompositionReading stat={stat} value={value} appearance={appearance} options={options} denominator={denominator} displayCurrency={displayCurrency} illustrative={illustrative}/>;
  const n=readCustomStatNumber(value);
  const displayStat=options.compact===undefined?stat:{...stat,compact:options.compact};
  const formatted=stat.nativeMetric==="treasuryCash"?formatTreasuryWidgetValue(displayStat,treasuryMinor,displayCurrency)
    :stat.kind==="index"?(n===null?"\u2014":Math.round(Math.max(0,Math.min(100,n)))+" / 100")
    :formatCustomStatValue(displayStat,value,{economicDisplayCurrency:displayCurrency});
  const historical=historyPresentations.has(appearance),fraction=widgetBoundedFraction(stat,n);
  const points=historical&&n!==null?(illustrative?illustrativeWidgetPoints(stat,n,options.range):widgetHistoryPoints(stat,history,{...historyScope,range:options.range})):[];
  const graph=historical?widgetHistoryGeometry(points,{bars:appearance==="bars"}):null;
  const delta=graph?deltaLabel(displayStat,graph,options,displayCurrency):null;
  const bandColor=options.color?undefined:conditionalStatColor(stat,n,{history,historyScope,illustrative});
  const color=options.color||stat.color||"var(--oh-ui-accent)";
  const showChange=options.showChange??(appearance==="delta"||appearance==="line");
  return <div data-oh-part="stats.reading" className="oh-swg-reading" data-presentation={appearance} data-chart={historical&&appearance!=="delta"||undefined} data-text-size={options.textSize??"normal"} style={{textAlign:options.align||undefined}}>
    <div className="oh-swg-label" dir="auto">{stat.icon} {stat.label}</div>
    {(options.showValue!==false||n===null&&stat.nativeMetric!=="treasuryCash")&&<div className="oh-swg-value" data-no-translate style={{color:options.color||bandColor||(stat.kind==="index"?undefined:stat.color||undefined)}}>{formatted}</div>}
    {appearance==="meter"&&fraction!==null&&<div className="oh-swg-meter"><span style={{width:fraction*100+"%",background:bandColor||color}}/></div>}
    {appearance==="gauge"&&fraction!==null&&<svg className="oh-swg-gauge" viewBox="0 0 120 62" role="img" aria-label={formatted}>
      <path d="M9 56 A51 51 0 0 1 111 56" stroke="var(--oh-grey-border-strong)" strokeWidth="9" fill="none" strokeLinecap="round"/>
      {fraction>0&&<path d="M9 56 A51 51 0 0 1 111 56" stroke={bandColor||color} strokeWidth="9" fill="none" strokeLinecap="round" pathLength="100" strokeDasharray={(fraction*100)+" 100"}/>}
    </svg>}
    {historical&&(graph?<>{appearance!=="delta"&&<WidgetChart points={points} appearance={appearance} options={options} stat={displayStat} color={color} displayCurrency={displayCurrency}/>}
      {showChange&&<div className="oh-swg-change"><strong data-no-translate>{delta??"\u2014"}</strong><small data-no-translate>{graph.first.date} – {graph.last.date}</small></div>}</>:<div className="oh-swg-note">{uiString("Not enough history yet")}</div>)}
    {children}
  </div>;
}
export function StatsWidgetGrid({section,widgets,renderWidget,editor=false,extraRows=0,children,maxPerRow=4}) {
  const items=widgets.filter(w=>w.sectionKey===section.key).sort((a,b)=>a.y-b.y||a.x-b.x||a.id.localeCompare(b.id));
  const narrow=new Map(projectStatsWidgets(items,2,maxPerRow).map(w=>[w.id,w]));
  const single=new Map(projectStatsWidgets(items,1,maxPerRow).map(w=>[w.id,w]));
  const end=items.reduce((n,w)=>Math.max(n,w.y+w.h),0);
  return <div data-oh-part="stats.sheet" className="oh-swg-container">
    <div data-oh-part="stats.grid" className="oh-swg-grid" data-swg-section={section.key} data-editor={editor||undefined} style={editor?{"--sw-rows":Math.max(1,end+extraRows)}:undefined}>
      {items.map(widget=><div data-oh-part="stats.cell" key={widget.id} className="oh-swg-cell" data-widget-id={widget.id} data-rows={widget.h} style={{...statsWidgetGridStyle(widget),"--sw-narrow-x":narrow.get(widget.id).x+1,"--sw-narrow-y":narrow.get(widget.id).y+1,"--sw-narrow":narrow.get(widget.id).w,"--sw-single-y":single.get(widget.id).y+1}}>{renderWidget(widget)}</div>)}
      {children}
    </div>
  </div>;
}
