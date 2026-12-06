/*! Open Historia - searchable widget library for the authored Statistics dashboard. */
import React,{useEffect,useId,useRef,useState} from "react";
import { createPortal } from "react-dom";
import { uiString } from "../../runtime/translator.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { widgetLibraryEntries,libraryEntryBlocked,sampleValue,sampleCompositionDenominator } from "./statsWidgetLibrary.js";
import { StatsWidgetReading,StatsSystemWidgetPreview } from "./StatsWidgetGrid.jsx";
import "./statsWidgetLibrary.css";

const keyFor=entry=>entry.type+":"+entry.id;
const groupFor=entry=>entry.type==="metric"?(entry.row.nativeMetric?"connected":"custom"):entry.type;
const groups=[["system","System widgets"],["connected","Connected statistics"],["custom","Custom statistics"],["native","Built-in readings"]];
const labelFor=entry=>entry.type==="metric"?entry.label:uiString(entry.label);
const descriptionFor=entry=>entry.type==="metric"&&!entry.row.nativeMetric?entry.row.description||uiString("Custom statistic"):uiString(entry.description);
function EntryPreview({entry,sections}){
  if(entry.type==="system")return <div className="oh-wlib-system-preview"><StatsSystemWidgetPreview system={entry.id}/></div>;
  const row=entry.row??{key:entry.id,nativeMetric:entry.id,label:labelFor(entry),kind:entry.reading.kind,compact:true,decimals:entry.reading.kind==="percentage"?1:0};
  return <StatsWidgetReading stat={row} value={sampleValue(row)} denominator={sampleCompositionDenominator(row,sections.flatMap(s=>s.stats))} treasuryMinor="120000000000" appearance={row.kind==="composition"?"donut":row.kind==="index"?"meter":"number"} illustrative/>;
}

export default function StatsWidgetLibrary({sections,layout,initialGroup,error,onAdd,onClose}){
  const [query,setQuery]=useState(""),[category,setCategory]=useState("all"),[selected,setSelected]=useState(""),[group,setGroup]=useState(initialGroup??sections[0]?.key??"");
  const ref=useRef(null),search=useRef(null),titleId=useId();
  const close=()=>{if(ref.current?.open)ref.current.close();onClose();};
  useBackToClose(true,close);
  useEffect(()=>{const dialog=ref.current;dialog.showModal();search.current?.focus();return()=>{if(dialog.open)dialog.close();};},[]);
  const entries=widgetLibraryEntries(sections,layout),needle=query.trim().toLocaleLowerCase();
  const filtered=entries.filter(entry=>(category==="all"||category===groupFor(entry))&&(!needle||[labelFor(entry),descriptionFor(entry),entry.id].some(text=>text.toLocaleLowerCase().includes(needle))));
  const choice=filtered.find(entry=>keyFor(entry)===selected);
  const blocked=libraryEntryBlocked(choice,sections,layout,group);
  return createPortal(<dialog ref={ref} className="oh-wlib" aria-labelledby={titleId} onCancel={e=>{e.preventDefault();e.stopPropagation();close();}} onKeyDown={e=>{e.stopPropagation();if(e.key==="Escape"){e.preventDefault();close();}}} onClick={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
    <header className="oh-wlib-header"><div><h2 id={titleId}>{uiString("Widget Library")}</h2><p>{uiString("Illustrative values only")}</p></div><button type="button" className="oh-wlib-close" aria-label={uiString("Close")} onClick={close}>&#215;</button></header>
    <div className="oh-wlib-tools">
      <input ref={search} type="search" aria-label={uiString("Search widgets")} placeholder={uiString("Search widgets")} value={query} onChange={e=>setQuery(e.target.value)}/>
      <div className="oh-wlib-tabs" role="group" aria-label={uiString("Widget Library")}>{[["all","All"],...groups].map(([id,label])=><button type="button" key={id} aria-pressed={category===id} onClick={()=>setCategory(id)}>{uiString(label)}</button>)}</div>
    </div>
    <div className="oh-wlib-scroll">
      {groups.map(([id,label])=>{
        const list=filtered.filter(entry=>groupFor(entry)===id);
        if(!list.length)return null;
        return <section key={id} className="oh-wlib-group"><h3>{uiString(label)}</h3><div className="oh-wlib-grid">{list.map(entry=>{
          const unavailable=libraryEntryBlocked(entry,sections,layout,group);
          return <button type="button" key={keyFor(entry)} data-library-entry={keyFor(entry)} className="oh-wlib-entry" aria-label={labelFor(entry)} aria-pressed={selected===keyFor(entry)} disabled={unavailable} onClick={()=>setSelected(keyFor(entry))}>
            <div className="oh-wlib-preview"><EntryPreview entry={entry} sections={sections}/></div>
            <div className="oh-wlib-entry-info"><strong>{labelFor(entry)}</strong><small>{entry.used?uiString("Already added"):descriptionFor(entry)}</small>{entry.count>0&&<small>{entry.count} {uiString("widgets")}</small>}</div>
          </button>;
        })}</div></section>;
      })}
      {!filtered.length&&<p className="oh-wlib-empty">{uiString("No matching widgets")}</p>}
    </div>
    {error&&<div className="oh-wlib-error" role="alert">{error}</div>}
    <footer className="oh-wlib-footer"><label><span>{uiString("Display section")}</span><select value={group} onChange={e=>setGroup(e.target.value)}>{sections.map(section=><option key={section.key} value={section.key}>{section.label}</option>)}</select></label><span className="oh-wlib-selected">{choice?labelFor(choice):""}</span><button type="button" onClick={close}>{uiString("Cancel")}</button><button type="button" data-primary="true" disabled={blocked} onClick={()=>{if(onAdd(choice,group))close();}}>{uiString("Add widget")}</button></footer>
  </dialog>,document.body);
}
