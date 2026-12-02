/*! Military scenario dossier; one native profile draft, no separate simulation state. */
import React,{useEffect,useMemo,useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {loadScenarioDetails,saveScenario} from "../../runtime/library.js";
import {militaryDefaultsFor,unitMixEra} from "../../Editor/militaryForm.js";
import {DesignerMusterCurve} from "./DesignerMusterCurve.jsx";
import {warSettingsOf} from "../../runtime/warSettings.js";
import {MILITARY_RATED_FIELDS,wantsRating,readinessBindingEnabled} from "../AI/militaryRating.js";
import {scenarioMilitaryRoster} from "./scenarioMilitary.js";
import {militaryEntryId,militaryProfileBaseline,militaryProfileDraft,militaryProfilePatch,militaryFieldLimits,readMilitaryProfileDraft} from "./designerMilitaryDraft.js";
import {PoliticsFlag,PoliticsMeter,PoliticsFacts,useDesignerScenarioFlags,usePoliticsDomain} from "./DesignerPoliticsPrimitives.jsx";
import {DesignerDraftNavigationDialog,useDesignerDraftNavigation} from "./useDesignerDraftNavigation.jsx";
import "./designerMilitaryForces.css";

const emptyWorld={};
const fmt=n=>Number(n).toLocaleString("en-US",{maximumFractionDigits:1});
const ratedCount=military=>MILITARY_RATED_FIELDS.filter(key=>military?.[key]!==undefined&&military?.[key]!==null).length;
function Glyph({kind}){
 return <svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{kind==="land"?<path d="M12 2 21 6v6c0 5-5 8-9 10-4-2-9-5-9-10V6z"/>:kind==="sea"?<><circle cx="12" cy="5" r="3"/><path d="M12 8v14M6 11h12M3 15v2a9 5 0 0 0 18 0v-2M1 17l2-2 2 2M19 17l2-2 2 2"/></>:<path d="M12 2c1 0 2 2 2 5v4l8 5v2l-8-2v4l3 2-5-1-5 1 3-2v-4l-8 2v-2l8-5V7c0-3 1-5 2-5Z"/>}</svg>;
}
function Card({title,editing,onEdit,children,blocked}){
 return <section className="oh-military-card"><header><h2>{title}</h2>{onEdit&&<button type="button" disabled={blocked} aria-label={uiString(editing?"Done":"Edit")+" "+uiString(title)} onClick={onEdit}>{editing?"Done":"Edit"}</button>}</header>{children}</section>;
}
function Field({field,label,description,value,fallback,editing,change,capability=false}){
 const [min,max,step]=militaryFieldLimits(field);
 const raw=value===""?null:Number(value),valid=raw!==null&&Number.isFinite(raw)&&raw>=min&&raw<=max;
 const shown=value===""?fallback:valid?raw:null;
 const score=field!=="menPerCounter",unit=field==="manpowerShare"||field==="cavalryShare"||field==="siegeShare"?"%":"";
 return <div className={capability?"oh-military-capability":"oh-military-figure"} data-field={field} data-editing={editing||undefined}>
   <div className="oh-military-figure-head">{capability&&<Glyph kind={field}/>}<div><strong>{label}</strong>{description&&<small>{description}</small>}</div>
     {editing?<input type="number" aria-label={uiString(label)} min={min} max={max} step={step} value={value} placeholder={fallback==null?"":String(fallback)} onChange={e=>change(field,e.target.value)}/>:null}</div>
   {!editing&&<div className="oh-military-number" data-no-translate>{shown==null?uiString("Unassessed"):fmt(shown)+unit}{score&&!unit&&shown!=null&&<small> / 100</small>}</div>}
   {score&&(editing&&valid?<input className="oh-military-range" aria-label={uiString("{{label}} slider",{label:uiString(label)})} type="range" min={min} max={max} step={step} value={raw} onChange={e=>change(field,e.target.value)}/>:<div className="oh-military-track" data-inherited={value===""||undefined}>{shown!=null&&<i style={{width:Math.min(100,Math.max(0,shown))+"%"}}/>}</div>)}
   <div className="oh-military-figure-foot"><small>{value===""?(fallback==null?"Unassessed":"Default / inherited"):"Authored"}</small>{editing&&value!==""&&<button type="button" aria-label={uiString("Clear")+" "+uiString(label)} onClick={()=>change(field,"")}>Clear</button>}{editing&&value===""&&<button type="button" onClick={e=>e.currentTarget.closest("[data-field]").querySelector("input[type=number]")?.focus()}>Set value</button>}</div>
 </div>;
}
function Profile({entry,draft,change,defaults,flag,blocked}){
 const [editing,setEditing]=useState({});
 const edit=key=>()=>setEditing(old=>({...old,[key]:!old[key]}));
 const field=(key,label,fallback,section,description,capability=false)=><Field key={key} field={key} label={label} description={description} value={draft[key]} fallback={fallback} editing={Boolean(editing[section])&&!blocked} change={change} capability={capability}/>;
 const modern=unitMixEra(defaults)==="modern";
 const armour=modern?"Armour (%)":"Cavalry (%)",artillery=modern?"Artillery (%)":"Siege (%)";
 const a=draft.cavalryShare===""?defaults.cavalryShare*100:Number(draft.cavalryShare),s=draft.siegeShare===""?defaults.siegeShare*100:Number(draft.siegeShare);
 return <>
  <section className="oh-military-profile-head"><PoliticsFlag url={flag} large/><div><small>Military profile</small><h1 data-no-translate>{entry.name}</h1><p>{uiString("Population")}: <span data-no-translate>{entry.population>0?fmt(entry.population):uiString("Not set")}</span></p></div><span className="oh-military-profile-state">{entry.group?"Group":"Country"}</span></section>
  <Card title="Force capabilities" editing={editing.capabilities} onEdit={edit("capabilities")} blocked={blocked}><div className="oh-military-capabilities">{field("land","Land forces",50,"capabilities",null,true)}{field("sea","Naval forces",50,"capabilities",null,true)}{field("air","Air forces",50,"capabilities",null,true)}</div><p>Comparative capability. A rating of zero means this arm is unavailable.</p></Card>
  <div className="oh-military-pair">
    <Card title="Military effectiveness" editing={editing.effectiveness} onEdit={edit("effectiveness")} blocked={blocked}>{field("quality","Troop quality",50,"effectiveness")}{field("technology","Technology",50,"effectiveness")}{field("spending","Relative spending",50,"effectiveness","Comparative rating, not a monetary budget.")}{field("readiness","Military readiness",null,"effectiveness")}{field("weariness","War weariness",0,"effectiveness")}</Card>
    <Card title="Manpower and composition" editing={editing.manpower} onEdit={edit("manpower")} blocked={blocked}>{field("manpowerShare","Manpower (%)",defaults.manpowerShare,"manpower","Share of population available for military service.")}{field("menPerCounter","Men per counter",defaults.menPerCounter,"manpower")}{field("cavalryShare",armour,defaults.cavalryShare*100,"manpower")}{field("siegeShare",artillery,defaults.siegeShare*100,"manpower")}
      {a>=0&&s>=0&&a+s<=100&&<div className="oh-military-composition" aria-label="Unit composition"><div><i style={{width:(100-a-s)+"%"}}/><i style={{width:a+"%"}}/><i style={{width:s+"%"}}/></div><small>Infantry <span data-no-translate>{fmt(100-a-s)}%</span> · {modern?"Armour":"Cavalry"} <span data-no-translate>{fmt(a)}%</span> · {modern?"Artillery":"Siege"} <span data-no-translate>{fmt(s)}%</span></small></div>}
    </Card>
  </div>
  <Card title="Mobilisation" editing={editing.muster} onEdit={edit("muster")} blocked={blocked}><DesignerMusterCurve draft={draft} defaults={defaults} change={change} editing={Boolean(editing.muster)&&!blocked}/></Card>
 </>;
}
export default function DesignerMilitaryForces({details,form,definition,onDetailsChange,parentBusy,onDomainState,navigationRef,onTab,onMap,onStatistics}){
 const world=details?.data?.world??emptyWorld;
 const rows=useMemo(()=>scenarioMilitaryRoster(world).sort((a,b)=>a.name.localeCompare(b.name)),[world]);
 const [selected,setSelected]=useState(()=>rows[0]?militaryEntryId(rows[0]):"");
 const entry=rows.find(row=>militaryEntryId(row)===selected);
 const [baseline,setBaseline]=useState(()=>entry?militaryProfileBaseline(world,entry):null);
 const [draft,setDraft]=useState(()=>militaryProfileDraft(baseline));
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[query,setQuery]=useState(""),[kind,setKind]=useState("all"),[rating,setRating]=useState("all");
 const dirty=JSON.stringify(draft)!==JSON.stringify(militaryProfileDraft(baseline));
 const parsed=readMilitaryProfileDraft(draft);
 const blocked=busy||parentBusy;
 usePoliticsDomain(onDomainState,busy,dirty);
 const flags=useDesignerScenarioFlags(details,true);
 const effectiveRules=Object.hasOwn(form,"warSettings")?form.warSettings:world.warSettings;
 const defaults=militaryDefaultsFor(effectiveRules,form.gameDate);
 const reset=(row,source=world)=>{const base=row?militaryProfileBaseline(source,row):null;setBaseline(base);setDraft(militaryProfileDraft(base));setMessage("");};
 useEffect(()=>{if(!entry&&!dirty&&rows.length){setSelected(militaryEntryId(rows[0]));}},[entry,dirty,rows]);
 useEffect(()=>{if(!dirty&&!busy){const base=entry?militaryProfileBaseline(world,entry):null;setBaseline(base);setDraft(militaryProfileDraft(base));}},[world,entry,dirty,busy]);
 const discard=()=>reset(entry);
 const save=async()=>{
  if(blocked||!dirty||!entry)return false;
  if(parsed.error){setMessage(parsed.error);return false;}
  setBusy(true);setMessage("");
  try{
   const fresh=await loadScenarioDetails(details.scenario.id);
   const patch=militaryProfilePatch(fresh.data.world,entry,baseline,draft);
   if(patch.error)throw Error(patch.error);
   const next=await saveScenario(details.scenario.id,{worldPatch:patch.worldPatch});
   onDetailsChange(next);reset(entry,next.data.world);return true;
  }catch(error){setMessage(String(error?.message??error));return false;}
  finally{setBusy(false);}
 };
 const navigation=useDesignerDraftNavigation({designer:true,dirty,blocked,navigationRef,save,discard});
 const select=row=>navigation.requestNavigation(()=>{setSelected(militaryEntryId(row));reset(row);});
 const change=(key,value)=>{if(!blocked){setDraft(old=>({...old,[key]:value}));setMessage("");}};
 const needsRating=row=>wantsRating(row.military,{includeReadiness:readinessBindingEnabled(definition)&&!row.group});
 const filtered=rows.filter(row=>(kind==="all"||(kind==="groups")===row.group)&&(rating==="all"||(rating==="missing")===needsRating(row))&&row.name.toLowerCase().includes(query.trim().toLowerCase()));
 const count=rows.filter(row=>!needsRating(row)).length;
 const flag=entry&&!entry.group?flags(entry.key):null;
 return <div className="oh-politics-workbench oh-military-forces">
  <aside className="oh-politics-roster"><header className="oh-politics-pane-header"><strong>Military roster</strong><small data-no-translate>{count} / {rows.length}</small></header>
   <input type="search" aria-label="Search country or group" placeholder="Search..." value={query} onChange={e=>setQuery(e.target.value)}/>
   <div className="oh-politics-sections">{[["all","All"],["countries","Countries"],["groups","Groups"]].map(([key,label])=><button type="button" key={key} aria-pressed={kind===key} onClick={()=>setKind(key)}>{label}</button>)}</div>
   <select aria-label="Rating status" value={rating} onChange={e=>setRating(e.target.value)}><option value="all">All rating states</option><option value="rated">Rated</option><option value="missing">Missing ratings</option></select>
   <div className="oh-politics-roster-scroll">{filtered.map(row=><button type="button" className="oh-politics-roster-row" key={militaryEntryId(row)} aria-pressed={selected===militaryEntryId(row)} disabled={blocked} onClick={()=>select(row)}><PoliticsFlag url={row.group?null:flags(row.key)}/><span><strong data-no-translate>{row.name}</strong><small>{row.group?"Group":"Country"}</small></span><i className="oh-military-rating-dot" data-rated={!needsRating(row)||undefined} title={uiString(needsRating(row)?"Missing ratings":"Rated")}/></button>)}{!filtered.length&&<p>No results.</p>}</div>
   <div className="oh-military-roster-footer"><small>{readinessBindingEnabled(definition)?"Required field coverage":"Comparative rating coverage"}</small><div className="oh-military-track"><i style={{width:100*count/Math.max(1,rows.length)+"%"}}/></div></div>
  </aside>
  <div className="oh-politics-main oh-military-main">{entry?<Profile key={selected} {...{entry,draft,change,defaults,flag,blocked}}/>:<p>No military profiles available.</p>}</div>
  <aside className="oh-politics-inspector"><header className="oh-politics-pane-header"><strong>Military inspector</strong></header>
   <div className="oh-politics-inspector-scroll">{entry&&<><div className="oh-politics-identity"><PoliticsFlag url={flag} large/><strong data-no-translate>{entry.name}</strong><small>Military profile</small></div>
     <PoliticsMeter label="Comparative rating coverage" value={ratedCount(parsed.error?entry.military:parsed.military)} max={MILITARY_RATED_FIELDS.length}/>
     {(parsed.error?entry.military?.readiness:parsed.military?.readiness)==null?<div className="oh-politics-meter"><small>Military readiness</small><strong>Unassessed</strong></div>:<PoliticsMeter label="Military readiness" value={parsed.error?entry.military?.readiness:parsed.military?.readiness}/>}
     <section className="oh-politics-block"><strong>Population dependency</strong><PoliticsFacts items={[["Population",entry.population>0?fmt(entry.population):uiString("Not set")],["Source",uiString(({statistics:"Statistics baseline",legacy:"Legacy population",group:"Group population",invalid:"Invalid population baseline",missing:"Missing population"})[entry.populationSource])]]}/>{entry.populationConflict&&<p role="status">Statistics takes precedence. Legacy fallback: <span data-no-translate>{fmt(entry.legacyPopulation)}</span>.</p>}{!entry.group&&<button type="button" disabled={blocked} onClick={onStatistics}>Manage starting statistics →</button>}</section>
     {warSettingsOf({warSettings:effectiveRules}).mechanics.military===false&&<p>Military figures are disabled by the scenario's warfare rules.</p>}
     <section className="oh-politics-block"><strong>Scenario defaults</strong><PoliticsFacts items={[["Men per counter",fmt(defaults.menPerCounter)],["Manpower (%)",fmt(defaults.manpowerShare)+"%"],["Mobilisation",defaults.muster.map(p=>fmt(p[1])).join(" / ")+" d"]]}/></section>
     <section className="oh-politics-block">{[["rules","Warfare rules"],["deployment","Deployment"],["generation","Generation"]].map(([key,label])=><button key={key} type="button" disabled={blocked} onClick={()=>onTab(key)}>{label} →</button>)}<button type="button" disabled={blocked} onClick={onMap}>Open Map Editor →</button></section>
   </>}</div>
   <div className="oh-politics-save oh-military-save">{(message||parsed.error)&&<p role="alert">{message||parsed.error}</p>}<strong className={dirty?"oh-military-dirty":""}>{dirty?"Unsaved changes":"No unsaved changes"}</strong><button className="oh-military-primary" type="button" disabled={blocked||!dirty||Boolean(parsed.error)} onClick={save}>{busy?"Saving...":"Save military profile"}</button><button type="button" disabled={blocked||!dirty} onClick={discard}>Discard</button></div>
  </aside>
  <DesignerDraftNavigationDialog navigation={navigation} blocked={blocked} name={entry?.name} message={message||parsed.error} description="Save your changes before leaving this military profile?"/>
 </div>;
}
