/*! Open Historia - shared authored national widget renderer. */
import React from "react";
import { readCustomStatNumber } from "../../runtime/statIndexDefinitions.js";
import { formatCustomStatValue, formatTreasuryWidgetValue } from "./customStatFormatting.js";
import "./statsWidgetGrid.css";

export const statsWidgetGridStyle = widget => ({
  "--sw-x":widget.x+1, "--sw-y":widget.y+1,
  "--sw-w":widget.w, "--sw-h":widget.h,
  "--sw-narrow":Math.max(1,Math.min(2,Math.ceil(widget.w/6))),
});
export function StatsWidgetReading({stat,value,appearance,displayCurrency,treasuryMinor,children}) {
  const n=readCustomStatNumber(value);
  const formatted=stat.nativeMetric==="treasuryCash"?formatTreasuryWidgetValue(stat,treasuryMinor)
    :stat.kind==="index"?(n===null?"\u2014":Math.round(Math.max(0,Math.min(100,n)))+" / 100")
    :formatCustomStatValue(stat,value,{economicDisplayCurrency:displayCurrency});
  return <div className="oh-swg-reading">
    <div className="oh-swg-label" dir="auto">{stat.icon} {stat.label}</div>
    <div className="oh-swg-value" data-no-translate style={{color:stat.kind==="index"?undefined:stat.color||undefined}}>{formatted}</div>
    {appearance==="meter"&&n!==null&&<div className="oh-swg-meter"><span style={{width:Math.max(0,Math.min(100,n))+"%",background:stat.color||"var(--oh-ui-accent)"}}/></div>}
    {children}
  </div>;
}
export function StatsWidgetGrid({section,widgets,renderWidget,editor=false,extraRows=0,children}) {
  const items=widgets.filter(w=>w.sectionKey===section.key).sort((a,b)=>a.y-b.y||a.x-b.x||a.id.localeCompare(b.id));
  const end=items.reduce((n,w)=>Math.max(n,w.y+w.h),0);
  return <div className="oh-swg-container">
    <div className="oh-swg-grid" data-swg-section={section.key} data-editor={editor||undefined} style={editor?{"--sw-rows":Math.max(1,end+extraRows)}:undefined}>
      {items.map(widget=><div key={widget.id} className="oh-swg-cell" data-widget-id={widget.id} style={statsWidgetGridStyle(widget)}>{renderWidget(widget)}</div>)}
      {children}
    </div>
  </div>;
}
