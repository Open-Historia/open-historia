/*! Designer briefing presentation; all text belongs to the shared scenario draft. */
import React,{useEffect,useMemo,useState} from "react";
import DesignerDocumentEditor from "./DesignerDocumentEditor.jsx";
import {uiString} from "../../runtime/translator.js";
import {formatGameDateReadable} from "../../runtime/gameDates.js";
import {downloadScenarioJsonAsset} from "../../runtime/library.js";
import {buildPolityIdentityIndex} from "../../runtime/polityIdentity.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import {historicalContextCounts} from "./historicalContextProjection.js";

export default function HistoricalContextWorkspace({form,details,pendingContext,busy,focused,onFocusChange,editorHistory,onChange,onOpenHistory,onOpenScripted}){
 const text=String(form.startingTimelineText??"");
 const [flagAsset,setFlagAsset]=useState({id:null,flags:{}});
 const scenarioId=details?.scenario?.id;
 const world=details?.data?.world;
 const identity=useMemo(()=>buildPolityIdentityIndex(world??{}),[world]);
 useEffect(()=>{
  if(!scenarioId)return;
  let live=true;
  downloadScenarioJsonAsset(scenarioId,"flags").then(flags=>{if(live)setFlagAsset({id:scenarioId,flags:flags??{}});}).catch(()=>{if(live)setFlagAsset({id:scenarioId,flags:{}});});
  return()=>{live=false;};
 },[scenarioId]);
 const flag=resolvePolityFlag({polity:form.country,world,flags:flagAsset.id===scenarioId?flagAsset.flags:{},identityIndex:identity}).imageUrl;
 const counts=useMemo(()=>historicalContextCounts(world,form.features),[world,form.features]);
 const date=formatGameDateReadable(form.gameDate)||form.gameDate||uiString("Not set");
 const countText=n=>n===null?uiString("Not set"):n.toLocaleString();
 return <div className="oh-context-workbench">
  <DesignerDocumentEditor title="World Before Round One" description="Describe the world as it stands immediately before the start date." label="World Before Round One" text={text} busy={busy} focused={focused} onFocusChange={onFocusChange} editorHistory={editorHistory} onChange={onChange}/>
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
