/*! Scenario-wide warfare rules; all edits belong to the shared scenario form. */
import React,{useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {eraOf} from "../../runtime/unitMotion.js";
import {MEN_PER_FORMATION_BY_ERA} from "../../runtime/fronts/constants.js";
import {DEFAULT_MUSTER} from "../../runtime/mustering.js";
import {ERA_LABELS,FRONTS_FROM_YEAR,WAR_MECHANICS,TECHNOLOGY_WEIGHT_MODERN,TECHNOLOGY_WEIGHT_MOST,MEN_PER_COUNTER_MOST,warSettingsOf,warfareOf} from "../../runtime/warSettings.js";
import {WAR_OUTCOMES_MOST} from "../../runtime/warOutcomes.js";
import {withWarSettings,withWarMechanic,withWarNumber,withoutWarOutcome} from "./scenarioWarSettings.js";
import {MECHANIC_LABELS,MECHANIC_HINTS} from "./ScenarioWarSettings.jsx";
import {militaryProfileDraft,readMilitaryProfileDraft} from "./designerMilitaryDraft.js";
import {appendDesignerWarOutcome} from "./designerMilitaryConfiguration.js";
import {DesignerMusterCurve} from "./DesignerMusterCurve.jsx";
import {useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import {CountryPicker,NumericControl,ConfigurationSave} from "./DesignerMilitaryControls.jsx";
import "./designerMilitaryConfiguration.css";

const groups=[
 ["Battlefield",["terrain","walls","air"]],
 ["Army and logistics",["fatigue","muster","military","marching","supply"]],
 ["Environment",["weather","attrition"]],
];
const compactHints={
  terrain:"Difficult ground slows advances.",
  walls:"Fortified lines must be breached.",
  air:"Air wings participate in battles below them.",
  fatigue:"Marching and fighting tire troops; rest restores them.",
  muster:"New levies arrive over time along the mobilisation curve.",
  military:"Use each country's own military figures and unit mix.",
  marching:"New troops march from within their own country.",
  supply:"Low war resources reduce combat effectiveness.",
  weather:"Weather and seasons affect movement, combat and fatigue.",
  attrition:"Harsh weather causes losses, especially when tired or cut off.",
};
const warfareModes=[
 ["","Automatic","Use the scenario date"],
 ["front","Fronts","Continuous lines of contact"],
 ["swarm","Swarms","Independent army groups"],
];
function WarfareGlyph({kind}){
 return <svg viewBox="0 0 42 36" width="38" height="32" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
 {kind==="front"?<><path d="M22 1l-5 9 8 9-5 9 5 7" strokeWidth="2"/>{[3,14,25].map(y=><g key={y}><rect x="3" y={y} width="10" height="6" rx="1"/><rect x="29" y={y+2} width="10" height="6" rx="1"/></g>)}</>:kind==="swarm"?<>{[[3,3],[16,8],[6,15],[26,18],[17,28]].map(([x,y])=><rect key={x+":"+y} x={x} y={y} width="10" height="6" rx="1"/>)}</>:<><circle cx="21" cy="18" r="13"/><path d="M21 7v11l8 5"/></>}
 </svg>;
}
function RuleCard({title,description,children}){
 return <section className="oh-military-card"><header><h2>{title}</h2></header>{description&&<p>{description}</p>}{children}</section>;
}
function Toggle({label,description,on,disabled,onChange,children,hint}){
 return <div className="oh-war-toggle" title={hint?uiString(hint):undefined}><div><strong>{label}</strong><small>{description}</small>{children}</div><button type="button" className="oh-war-switch" role="switch" aria-label={uiString(label)} aria-checked={on} disabled={disabled} onClick={()=>onChange(!on)}><i/></button></div>;
}
function Outcomes({value,settings,onChange,countries,flags,busy}){
 const [winner,setWinner]=useState(""),[loser,setLoser]=useState("");
 const rules=settings.outcomes??[],next=appendDesignerWarOutcome(value,winner,loser);
 return <details className="oh-military-card oh-war-outcomes"><summary><span><strong>Scripted outcomes</strong><small>{rules.length===0?"No configured outcome preferences.":uiString("{{count}} configured outcomes",{count:rules.length})}</small></span><span className="oh-war-disclosure" aria-hidden="true">⌄</span></summary>
 <p>These preferences affect AI commanders, not the result of a war. The intended losing side uses a weaker commander only when no player controls it. Either side can still win.</p>
 <div className="oh-war-outcome-list">{rules.map((rule,i)=><div className="oh-war-outcome-row" key={rule.winner+"|"+rule.loser}><strong data-no-translate>{rule.winner}</strong><small>is meant to beat</small><strong data-no-translate>{rule.loser}</strong><button type="button" disabled={busy} onClick={()=>onChange(withoutWarOutcome(value,i))}>Remove</button></div>)}</div>
 <div className="oh-war-outcome-add"><CountryPicker label="Country meant to win" value={winner} onChange={setWinner} countries={countries} flags={flags} disabled={busy}/><span>is meant to beat</span><CountryPicker label="Country meant to lose" value={loser} onChange={setLoser} countries={countries} flags={flags} disabled={busy}/><button type="button" disabled={busy||next===value||rules.length>=WAR_OUTCOMES_MOST} onClick={()=>{onChange(next);setWinner("");setLoser("");}}>Add</button></div>
 <small data-no-translate>{rules.length} / {WAR_OUTCOMES_MOST}</small>
 </details>;
}
export default function DesignerWarfareRules({value,gameDate,onChange,countries=[],details,busy,dirty,saveDisabled,onSave}){
 const flags=useDesignerScenarioFlags(details,true);
 const settings=warSettingsOf({warSettings:value}),dateEra=eraOf(gameDate,null),era=settings.era??dateEra;
 const autoWarfare=warfareOf({warSettings:{...settings,warfare:null}},gameDate),warfare=warfareOf({warSettings:value},gameDate);
 const enabled=Object.values(settings.mechanics).filter(Boolean).length;
 const activeMuster=settings.mechanics.muster&&settings.mechanics.military;
 const muster=settings.muster??DEFAULT_MUSTER;
 const draft=militaryProfileDraft({muster:settings.muster});
 const patch=fields=>onChange(withWarSettings(value,fields));
 const curveChange=(_key,next)=>{
  const result=readMilitaryProfileDraft({...militaryProfileDraft(null),muster:next});
  if(result.error)return false;
  patch({muster:result.military?.muster??null});return true;
 };
 const metric=(key,label,description,fallback,min,max,step,unit,slider=true)=><div className="oh-war-metric"><NumericControl label={label} description={description} value={settings[key]??fallback} min={min} max={max} step={step} unit={unit} slider={slider} disabled={busy} onChange={n=>{const result=withWarNumber(value,key,String(n));if(result.ok)onChange(result.settings);}}/><div className="oh-war-metric-footer"><small>{settings[key]===null?"Default / inherited":"Authored"}</small><button type="button" disabled={busy||settings[key]===null} aria-label={uiString("Reset")+" "+uiString(label)} onClick={()=>patch({[key]:null})}>Reset</button></div></div>;
 return <div className="oh-military-config oh-warfare-rules">
 <div className="oh-war-scroll"><div className="oh-war-page">
  <header className="oh-war-heading"><div><small>Simulation configuration</small><h1>Warfare rules</h1><p>Define how wars are fought and how military forces behave across this scenario.</p></div><span className="oh-war-scope">Scenario-wide settings</span></header>
  <div className="oh-war-summary">
   <div><small>Era</small><strong>{ERA_LABELS[era]}</strong><span>{settings.era===null?"Automatic":"Explicit override"}</span></div>
   <div><small>Warfare</small><strong>{warfare==="front"?"Fronts":"Swarms"}</strong><span>{settings.warfare?"Explicit override":"Automatic"}</span></div>
   <div><small>Simulation mechanics</small><strong data-no-translate>{enabled} / {WAR_MECHANICS.length}</strong><span>Enabled</span></div>
   <div><small>Default mobilisation</small><strong data-no-translate>{muster[1][1]} d</strong><span>{uiString("Second point")}: <span data-no-translate>{Math.round(muster[1][0]*1000)/10}%</span></span></div>
  </div>
  <div className="oh-war-dashboard">
   <div className="oh-war-column">
    <RuleCard title="Warfare model">
     <div className="oh-war-era-label"><strong className="oh-war-label">Era</strong><small className="oh-war-muted">{uiString("Read off the game date:")} {uiString(ERA_LABELS[dateEra])}</small></div><div className="oh-war-era" role="group" aria-label="Era">{[["","Automatic"],...ERA_LABELS.map((label,i)=>[String(i),label])].map(([key,label])=><button type="button" key={key} disabled={busy} aria-pressed={(settings.era===null?"":String(settings.era))===key} onClick={()=>patch({era:key===""?null:Number(key)})}>{label}</button>)}</div>
     <div className="oh-war-forms" role="group" aria-label="Warfare">{warfareModes.map(([key,label,description])=><button type="button" key={key} disabled={busy} aria-pressed={(settings.warfare??"")===key} onClick={()=>patch({warfare:key||null})}><WarfareGlyph kind={key}/><div><strong>{label}</strong><small>{description}{key===""?" · "+uiString(autoWarfare==="front"?"Fronts":"Swarms"):""}</small></div></button>)}</div>
     <small className="oh-war-muted">{uiString("Automatic warfare uses swarms before {{year}} and fronts thereafter. Players can still deploy either way in the war room.",{year:FRONTS_FROM_YEAR})}</small>
    </RuleCard>
    <RuleCard title="Force scale and military power">
     <div className="oh-war-metrics">{metric("menPerCounter","Men per counter","Personnel represented by a counter.",MEN_PER_FORMATION_BY_ERA[era],1,MEN_PER_COUNTER_MOST,1,"",false)}{metric("manpowerShare","Manpower (%)","Share of population available to fight.",12,1,100,.1,"%")}{metric("technologyWeight","Importance of technology","Weight of training, arms and funding relative to manpower.",TECHNOLOGY_WEIGHT_MODERN,0,TECHNOLOGY_WEIGHT_MOST,.1,"")}</div>
     <p>At a technology weight of 0, only manpower counts. At 1, manpower and equipment count alike. Individual military profiles may override formation size and manpower.</p>
    </RuleCard>
    <RuleCard title="Default mobilisation curve" description="Applies to countries without an individual mobilisation override.">
     {!settings.mechanics.muster&&<p className="oh-war-warning">Mustering is disabled. This curve is retained for when mustering is enabled.</p>}
     <DesignerMusterCurve draft={draft} defaults={{muster:DEFAULT_MUSTER,scenarioMuster:false}} change={curveChange} editing={!busy} validOnly ownLabel="The scenario's curve" overrideLabel="Override game default"/>
     <Toggle label="Readiness affects mobilization" description="New call-ups may take up to 25% less or more time. Existing call-ups retain their pace." on={settings.readinessMuster===true} disabled={busy} onChange={on=>patch({readinessMuster:on})}>{!activeMuster&&<small className="oh-war-warning">Requires Mustering and Countries' military figures.</small>}</Toggle>
    </RuleCard>
   </div>
   <div className="oh-war-column">
    <RuleCard title="Simulation mechanics" description="All ten native systems are on by default. Choose which apply to this scenario.">
     {groups.map(([label,keys])=><div key={label} className="oh-war-mechanic-group"><h3>{label}</h3>{keys.map(key=><Toggle key={key} label={MECHANIC_LABELS[key]} description={uiString(compactHints[key])} hint={MECHANIC_HINTS[key]} on={settings.mechanics[key]} disabled={busy} onChange={on=>onChange(withWarMechanic(value,key,on))}/>)}</div>)}
    </RuleCard>
    <Outcomes {...{value,settings,onChange,countries,flags,busy}}/>
   </div>
  </div>
 </div></div>
 <ConfigurationSave {...{dirty,saveDisabled,onSave,busy}}/>
 </div>;
}
