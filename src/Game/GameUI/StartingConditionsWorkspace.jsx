/*! Starting conditions workbench. The parent scenario form owns every field. */
import React,{useEffect,useMemo,useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {formatGameDateReadable} from "../../runtime/gameDates.js";
import {buildPolityIdentityIndex} from "../../runtime/polityIdentity.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import {downloadScenarioJsonAsset} from "../../runtime/library.js";
import {ECONOMIC_DISPLAY_CURRENCIES} from "../../runtime/economicDisplayCurrency.js";
import ScenarioStartingConditions from "./ScenarioStartingConditions.jsx";
import {historicalContextCounts} from "./historicalContextProjection.js";
import {selectedStartingPolity,filterStartingPolities} from "./startingConditionsProjection.js";

function Flag({url}){
 const [failed,setFailed]=useState(false);
 return url&&!failed?<img src={bundledFlagUrl(url)} alt="" loading="lazy" onError={()=>setFailed(true)}/>:<span className="oh-start-no-flag" aria-hidden="true">&#9873;</span>;
}
export default function StartingConditionsWorkspace({form,details,countryOptions,onChange,styles,busy,pendingContext,onOpenContext,onOpenHistory}){
 const [search,setSearch]=useState("");
 const [flagAsset,setFlagAsset]=useState({id:null,flags:{}});
 const scenarioId=details?.scenario?.id,world=details?.data?.world;
 useEffect(()=>{
  if(!scenarioId)return;
  let live=true;
  downloadScenarioJsonAsset(scenarioId,"flags").then(flags=>{if(live)setFlagAsset({id:scenarioId,flags:flags??{}});}).catch(()=>{if(live)setFlagAsset({id:scenarioId,flags:{}});});
  return()=>{live=false;};
 },[scenarioId]);
 const flags=flagAsset.id===scenarioId?flagAsset.flags:null;
 const identity=useMemo(()=>buildPolityIdentityIndex(world??{}),[world]);
 const options=useMemo(()=>(countryOptions??[]).map(option=>({...option,url:resolvePolityFlag({polity:{polityKey:option.code,name:option.name,code:world?.polityOverrides?.[option.code]?.code??option.code},world,flags,identityIndex:identity}).imageUrl})),[countryOptions,world,flags,identity]);
 const selected=selectedStartingPolity(options,form.country);
 const visible=filterStartingPolities(options,search);
 const name=selected?.name||form.country||uiString("Not set");
 const formattedDate=formatGameDateReadable(form.gameDate);
 const date=formattedDate||form.gameDate||uiString("Not set");
 const currency=ECONOMIC_DISPLAY_CURRENCIES.find(c=>c.code===(form.economicDisplayCurrency||"USD"));
 const counts=useMemo(()=>historicalContextCounts(world,form.features),[world,form.features]);
 const count=n=>n===null?uiString("Not set"):n.toLocaleString();
 const flag=option=><Flag key={option?.url??"none"} url={option?.url}/>;
 const choose=option=>{if(!busy&&selected?.code!==option.code)onChange("country",option.code);};
 return <div className="oh-start-workbench">
  <aside className="oh-start-roster">
   <header><strong>Available polities</strong><small>{options.length}</small></header>
   <input aria-label={uiString("Search polities")} placeholder={uiString("Search polities")} value={search} onChange={e=>setSearch(e.target.value)}/>
   <div className="oh-start-roster-label">Default player polity</div>
   <div className="oh-start-pinned">{flag(selected)}<strong data-no-translate>{name}</strong>{selected&&<span aria-hidden="true">&#10003;</span>}</div>
   <div className="oh-start-roster-label">All polities</div>
   <div className="oh-start-roster-list">{visible.map(option=><button key={option.code} type="button" disabled={busy} aria-pressed={selected?.code===option.code} onClick={()=>choose(option)}>{flag(option)}<span data-no-translate>{option.name}</span>{selected?.code===option.code&&<span aria-hidden="true">&#10003;</span>}</button>)}
   {!visible.length&&<p>Nothing matches those filters.</p>}</div>
   <footer><small data-no-translate>{visible.length}/{options.length}</small></footer>
  </aside>
  <section className="oh-start-centre">
   <header><h1>Starting conditions</h1><p>Default settings for new campaigns.</p></header>
   <fieldset disabled={busy}>
    <ScenarioStartingConditions formState={form} onChange={onChange} countryOptions={countryOptions??[]} kind="scenario" formColumns="1fr" styles={styles} includeProjectFunding={false} designer countryPresentation={<div className="oh-start-selected"><small>Player Country</small><div>{flag(selected)}<strong data-no-translate>{name}</strong></div>{selected&&<small>Selected default for new campaigns</small>}</div>}/>
   </fieldset>
  </section>
  <aside className="oh-context-inspector oh-start-inspector">
   <header><strong>Campaign preview</strong></header>
   <div className="oh-start-preview">{flag(selected)}<strong data-no-translate>{name}</strong><small data-no-translate>{form.name}</small><div data-valid={Boolean(formattedDate)} data-no-translate>{date}</div></div>
   <dl className="oh-context-counts"><div><dt>Language</dt><dd data-no-translate>{form.language||uiString("Not set")}</dd></div><div><dt>Default GDP display currency</dt><dd data-no-translate>{currency?currency.code+" ("+currency.symbol+")":form.economicDisplayCurrency}</dd></div><div><dt>Available polities</dt><dd>{options.length}</dd></div></dl>
   <section className="oh-world-tools"><strong>Starting history</strong><small>Saved scenario context</small><dl className="oh-context-counts"><div><dt>Historical events</dt><dd>{count(counts.events)}</dd></div><div><dt>Day-one facts</dt><dd>{count(counts.facts)}</dd></div></dl><small>Current scenario draft</small><dl className="oh-context-counts"><div><dt>Scripted events</dt><dd>{count(counts.scripted)}</dd></div></dl>
    {pendingContext.length>0&&<p className="oh-context-warning" role="status">Save changes to starting conditions, historical context or simulation rules before editing starting history.</p>}
    <button type="button" disabled={busy} onClick={onOpenContext}>Historical context <span aria-hidden="true">&#8594;</span></button><button type="button" disabled={busy} onClick={onOpenHistory}>Open pre-history <span aria-hidden="true">&#8594;</span></button>
   </section>
   <section className="oh-world-tools"><strong>Default settings for new campaigns.</strong><p>Existing campaign saves are unaffected.</p></section>
  </aside>
 </div>;
}
