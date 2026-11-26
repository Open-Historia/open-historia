/*! Designer briefing presentation; all text belongs to the shared scenario draft. */
import React,{useEffect,useMemo,useRef,useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {formatGameDateReadable} from "../../runtime/gameDates.js";
import {downloadScenarioJsonAsset} from "../../runtime/library.js";
import {buildPolityIdentityIndex} from "../../runtime/polityIdentity.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import {briefingMetrics,historicalContextCounts} from "./historicalContextProjection.js";

export default function HistoricalContextWorkspace({form,details,pendingContext,busy,focused,onFocusChange,editorHistory,onChange,onOpenHistory,onOpenScripted}){
 const text=String(form.startingTimelineText??"");
 const [reading,setReading]=useState(false);
 const [flagAsset,setFlagAsset]=useState({id:null,flags:{}});
 const scenarioId=details?.scenario?.id;
 const world=details?.data?.world;
 const editor=useRef(null);
 const selection=useRef(null);
 const identity=useMemo(()=>buildPolityIdentityIndex(world??{}),[world]);
 useEffect(()=>{
  if(!scenarioId)return;
  let live=true;
  downloadScenarioJsonAsset(scenarioId,"flags").then(flags=>{if(live)setFlagAsset({id:scenarioId,flags:flags??{}});}).catch(()=>{if(live)setFlagAsset({id:scenarioId,flags:{}});});
  return()=>{live=false;};
 },[scenarioId]);
 const flag=resolvePolityFlag({polity:form.country,world,flags:flagAsset.id===scenarioId?flagAsset.flags:{},identityIndex:identity}).imageUrl;
 const counts=useMemo(()=>historicalContextCounts(world,form.features),[world,form.features]);
 const metrics=useMemo(()=>briefingMetrics(text),[text]);
 const date=formatGameDateReadable(form.gameDate)||form.gameDate||uiString("Not set");
 const switchReading=next=>{
  if(next===reading)return;
  const field=editor.current;
  if(next&&field)selection.current={start:field.selectionStart,end:field.selectionEnd,direction:field.selectionDirection,scroll:field.scrollTop};
  setReading(next);
 };
 useEffect(()=>{
  if(reading||!selection.current||!editor.current)return;
  const field=editor.current,{start,end,direction,scroll}=selection.current;
  field.setSelectionRange(start,end,direction);field.scrollTop=scroll;
  selection.current=null;
 },[reading]);
 const countText=n=>n===null?uiString("Not set"):n.toLocaleString();
 return <div className="oh-context-workbench">
  <section className="oh-context-writer">
   <header><h1>World Before Round One</h1><p>Describe the world as it stands immediately before the start date.</p></header>
   <div className="oh-context-toolbar">
    <div className="oh-context-modes"><button type="button" aria-pressed={!reading} onClick={()=>switchReading(false)}>Edit briefing</button><button type="button" aria-pressed={reading} onClick={()=>switchReading(true)}>Reading view</button></div>
    <div className="oh-context-history"><button type="button" disabled={busy||!editorHistory.canUndo} onClick={()=>editorHistory.replay(true)}><span aria-hidden="true">&#8630;</span> Undo</button><button type="button" disabled={busy||!editorHistory.canRedo} onClick={()=>editorHistory.replay(false)}><span aria-hidden="true">&#8631;</span> Redo</button></div>
    <button type="button" className="oh-context-focus" aria-pressed={focused} onClick={()=>onFocusChange(!focused)}>{focused?uiString("Exit focus mode"):uiString("Focus mode")}</button>
   </div>
   <div className="oh-context-paper">
    <textarea ref={editor} hidden={reading} aria-label={uiString("World Before Round One")} data-no-translate value={text} readOnly={busy} onChange={e=>onChange(e.target.value)}/>
    {reading&&<article className="oh-context-reading" tabIndex={0} aria-label={uiString("Reading view")} data-no-translate>{text||uiString("Not set")}</article>}
   </div>
   <footer><span>Plain text</span><span><span data-no-translate>{metrics.words.toLocaleString()}</span> <span>Words</span></span><span><span data-no-translate>{metrics.characters.toLocaleString()}</span> <span>Characters</span></span>{focused&&<span className="oh-context-escape">Esc to exit focus mode</span>}</footer>
  </section>
  <aside className="oh-context-inspector">
   <header><strong>Scenario context</strong></header>
   <div className="oh-world-chance-summary"><small>Start date</small><strong data-no-translate>{date}</strong><small>Current scenario draft</small></div>
   <section className="oh-context-section"><strong>Player Country</strong><div className="oh-context-polity">{flag&&<img key={flag} src={bundledFlagUrl(flag)} alt="" onError={e=>{e.currentTarget.hidden=true;}}/>}<span data-no-translate>{form.country||uiString("Not set")}</span></div></section>
   <section className="oh-world-tools"><strong>Starting history</strong><small>Saved scenario context</small><dl className="oh-context-counts"><div><dt>Historical events</dt><dd>{countText(counts.events)}</dd></div><div><dt>Day-one facts</dt><dd>{countText(counts.facts)}</dd></div></dl><small>Current scenario draft</small><dl className="oh-context-counts"><div><dt>Scripted events</dt><dd>{countText(counts.scripted)}</dd></div></dl>
    {pendingContext.length>0&&<p className="oh-context-warning" role="status">Save changes to starting conditions, historical context or simulation rules before editing starting history.</p>}
    <button type="button" disabled={busy} onClick={onOpenHistory}>Open pre-history <span aria-hidden="true">&#8594;</span></button><button type="button" disabled={busy} onClick={onOpenScripted}>Scripted events <span aria-hidden="true">&#8594;</span></button>
   </section>
   <section className="oh-world-tools"><strong>Writing guidance</strong><p>Write from the perspective of this date, not the present day.</p><p>Use Day-one facts for structured relationships and agreements.</p></section>
  </aside>
 </div>;
}
