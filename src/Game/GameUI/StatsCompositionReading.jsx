/*! Open Historia - read-only rendering of one accepted distribution. */
import React from "react";
import { readCompositionValue, compositionAmounts, compositionCategories, compositionHasDenominator } from "../../runtime/statIndexDefinitions.js";
import { formatCustomStatValue } from "./customStatFormatting.js";
import { uiString } from "../../runtime/translator.js";

const pct=n=>(n/100).toLocaleString(undefined,{maximumFractionDigits:2})+"%";
export default function StatsCompositionReading({stat,value,appearance="donut",options={},denominator,displayCurrency,illustrative=false}){
  const reading=readCompositionValue(value,stat.composition),config=stat.composition;
  const total=denominator?.value, source=denominator?.stat;
  const counts=reading&&source&&denominator.status==="ready"?compositionAmounts(reading,total,source.decimals):null;
  const format=n=>formatCustomStatValue(source,n,{economicDisplayCurrency:displayCurrency});
  // Hide only a genuinely empty residual category in the read-only UI.
  // The accepted reading, category registry and exact counts are unchanged.
  const rows=reading?compositionCategories(reading,config).map(category=>({...category,bps:reading.shares[category.key]}))
    .filter(row=>!(row.bps===0&&[row.identity,row.key,row.label].some(name=>typeof name==="string"&&name.trim().toLowerCase()==="other"))):[];
  const starts=rows.map((_,i)=>rows.slice(0,i).reduce((sum,r)=>sum+r.bps,0));
  return <div data-oh-part="stats.composition" className="oh-swg-reading oh-swg-composition" data-presentation={appearance} data-text-size={options.textSize??"normal"} style={{textAlign:options.align||undefined}}>
    <div className="oh-swg-label" dir="auto">{stat.icon} {stat.label}</div>
    {!reading?<div className="oh-swg-note">{uiString(value!=null?"Composition requires review":"Not assessed")}</div>:<>
      {counts&&options.showValue!==false&&<div className="oh-swg-note" data-no-translate>{format(total)}</div>}
      <div className="oh-swg-composition-body">
      {appearance==="stacked"?<div className="oh-swg-composition-bar" role="img" aria-label={stat.label}>{rows.filter(r=>r.bps>0).map(r=><span key={r.key} style={{width:r.bps/100+"%",background:r.color}} title={r.label+": "+pct(r.bps)}/>)}</div>:
        appearance!=="table"&&<div className="oh-swg-composition-chart"><svg viewBox="0 0 100 100" role="img" aria-label={stat.label}>
          {rows.map((row,i)=>{const start=starts[i];return row.bps>0?<circle key={row.key} cx="50" cy="50" r={appearance==="pie"?24:35} fill="none" stroke={row.color} strokeWidth={appearance==="pie"?48:24} pathLength="10000" strokeDasharray={row.bps+" "+(10000-row.bps)} strokeDashoffset={-start} transform="rotate(-90 50 50)"><title>{row.label}: {pct(row.bps)}</title></circle>:null;})}
        </svg></div>}
      <div data-oh-part="stats.compositionLegend" className="oh-swg-composition-legend" role="list" aria-label={uiString("Composition categories")}>{rows.map(row=><div data-oh-part="stats.compositionEntry" className="oh-swg-composition-entry" key={row.identity??row.key} role="listitem" title={row.label+": "+pct(row.bps)+(counts?" ("+format(counts[row.key])+")":"")}>
        <span className="oh-swg-composition-swatch" style={{background:row.color}} aria-hidden="true"/><span dir="auto">{row.label}</span><strong data-no-translate>{pct(row.bps)}</strong>{counts&&<small data-no-translate>{format(counts[row.key])}</small>}
      </div>)}</div>
      </div>
      {compositionHasDenominator(config)&&!counts&&!illustrative&&<div className="oh-swg-note">{uiString("Denominator")+": "+uiString("Not assessed")}</div>}
    </>}
  </div>;
}
