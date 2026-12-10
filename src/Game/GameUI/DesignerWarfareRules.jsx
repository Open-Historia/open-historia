/*! Scenario-wide warfare rules; all edits belong to the shared scenario form. */
// The Military page's Rules tab: the era, the scenario's manpower share and the importance of technology, the default
// mobilisation curve, the war engine's switches, the scripted outcomes and the merchant shipping (runtime/warSettings.js,
// world.warSettings). What the forces engine does not read is not offered, but kept in the form as it was saved
// (scenarioWarSettings.js keeps every field): the warfare model (fronts or swarms), the men a counter stands for, and
// the "air in battles" and "marching" switches.
import React,{useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {eraOf} from "../../runtime/unitMotion.js";
import {DEFAULT_MUSTER} from "../../runtime/mustering.js";
import {ERA_LABELS,TECHNOLOGY_WEIGHT_MODERN,TECHNOLOGY_WEIGHT_MOST,warSettingsOf} from "../../runtime/warSettings.js";
import {WAR_OUTCOMES_MOST} from "../../runtime/warOutcomes.js";
import {withWarSettings,withWarMechanic,withWarNumber,withoutWarOutcome,withShipping,withoutShipping,scenarioShippingOf,SHIPPING_FIELDS} from "./scenarioWarSettings.js";
import {militaryProfileDraft,readMilitaryProfileDraft} from "./designerMilitaryDraft.js";
import {appendDesignerWarOutcome} from "./designerMilitaryConfiguration.js";
import {DesignerMusterCurve} from "./DesignerMusterCurve.jsx";
import {useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import {CountryPicker,NumericControl,ConfigurationSave} from "./DesignerMilitaryControls.jsx";
import "./designerMilitaryConfiguration.css";

// The war engine's switches this tab offers (runtime/warSettings.js WAR_MECHANICS), each on unless the scenario turned
// it off. "air" (air in battles) and "marching" (troops marching from home) belonged to the old battlefields and are not
// offered; what a scenario saved for them is kept.
export const MECHANIC_LABELS = Object.freeze({
  fatigue: "Troop fatigue",
  weather: "Seasons and weather",
  terrain: "Terrain",
  walls: "Fortified lines",
  muster: "Mustering",
  military: "Countries' military figures",
  supply: "Supplies",
  attrition: "Attrition",
});
// What each does, and what it is off: a switch's tooltip.
export const MECHANIC_HINTS = Object.freeze({
  fatigue: "Troops tire as they march and fight, and recover at rest. Off: troops never tire.",
  weather: "The season and the day's weather slow, blunt and wear troops, on land and at sea.",
  terrain: "The terrain areas drawn on the map slow the armies that cross them. A region type's own pace counts either way.",
  walls: "Fortified lines drawn on the map must be broken through. Off: drawn lines don't count.",
  muster: "A war's call-ups come in over weeks, along the mobilisation curve. Off: call-ups arrive at once.",
  military: "Each country's own quality, technology, arms, unit mix and manpower, from its Countries entry. Off: every country fights with the ordinary figures.",
  supply: "Building fortified lines uses up a country's war resources, which its funding refills; an army low on them fights worse.",
  attrition: "Harsh weather and hard winters cost the armies out in them men, the more so tired, short of supply or cut off, and weigh on a country's will to fight. Off: the weather costs no men.",
});
const groups=[
 ["Ground",["terrain","walls"]],
 ["Armies",["fatigue","muster","military","supply"]],
 ["Weather",["weather","attrition"]],
];
const SHOWN_MECHANICS=groups.flatMap(([,keys])=>keys);
const compactHints={
  terrain:"Drawn terrain slows armies.",
  walls:"Drawn fortified lines must be breached.",
  fatigue:"Marching and fighting tire troops; rest restores them.",
  muster:"Call-ups arrive along the mobilisation curve.",
  military:"Use each country's own military figures.",
  supply:"Low war resources reduce combat effectiveness.",
  weather:"Weather and seasons affect movement, combat and fatigue.",
  attrition:"Harsh weather costs men, the more so tired or cut off.",
};
const shippingLabels={km:["Sailing speed (km a day)",""],lift:["Formations carried at once",""],feeds:["Formations fed per port",""]};
function RuleCard({title,children}){
 return <section className="oh-military-card"><header><h2>{title}</h2></header>{children}</section>;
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
// Merchant shipping (runtime/unitTypeSets.js `shipping`): what carries troops where no transport of a fleet's does, and
// feeds the formations supplied through a port. The scenario's own, or, where it says none, what it is fought with.
function Shipping({value,unitTypes,gameDate,onChange,busy}){
 const {own,shipping}=scenarioShippingOf(value,unitTypes,gameDate);
 return <RuleCard title="Merchant shipping">
  <div className="oh-war-metrics">{SHIPPING_FIELDS.map(([key,most])=><div className="oh-war-metric" key={key}><NumericControl label={shippingLabels[key][0]} value={shipping[key]} min={1} max={most} step={1} unit={shippingLabels[key][1]} slider={false} disabled={busy} onChange={n=>onChange(withShipping(value,key,n,shipping))}/></div>)}</div>
  <div className="oh-war-metric-footer"><small>{own?"Authored":"Default / inherited"}</small><button type="button" disabled={busy||!own} aria-label={uiString("Reset")+" "+uiString("Merchant shipping")} onClick={()=>onChange(withoutShipping(value))}>Reset</button></div>
 </RuleCard>;
}
export default function DesignerWarfareRules({value,gameDate,unitTypes=[],onChange,countries=[],details,busy,dirty,saveDisabled,onSave}){
 const flags=useDesignerScenarioFlags(details,true);
 const settings=warSettingsOf({warSettings:value}),dateEra=eraOf(gameDate,null),era=settings.era??dateEra;
 const enabled=SHOWN_MECHANICS.filter(key=>settings.mechanics[key]).length;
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
  <header className="oh-war-heading"><div><h1>Warfare rules</h1></div><span className="oh-war-scope">Scenario-wide settings</span></header>
  <div className="oh-war-summary">
   <div><small>Era</small><strong>{ERA_LABELS[era]}</strong><span>{settings.era===null?"Automatic":"Explicit override"}</span></div>
   <div><small>Simulation mechanics</small><strong data-no-translate>{enabled} / {SHOWN_MECHANICS.length}</strong><span>Enabled</span></div>
   <div><small>Default mobilisation</small><strong data-no-translate>{muster[1][1]} d</strong><span>{uiString("Second point")}: <span data-no-translate>{Math.round(muster[1][0]*1000)/10}%</span></span></div>
   <div><small>Scripted outcomes</small><strong data-no-translate>{(settings.outcomes??[]).length}</strong><span>{uiString("of {{count}}",{count:WAR_OUTCOMES_MOST})}</span></div>
  </div>
  <div className="oh-war-dashboard">
   <div className="oh-war-column">
    <RuleCard title="Era">
     <div className="oh-war-era-label"><strong className="oh-war-label">Era</strong><small className="oh-war-muted">{uiString("Read off the game date:")} {uiString(ERA_LABELS[dateEra])}</small></div><div className="oh-war-era" role="group" aria-label="Era">{[["","Automatic"],...ERA_LABELS.map((label,i)=>[String(i),label])].map(([key,label])=><button type="button" key={key} disabled={busy} aria-pressed={(settings.era===null?"":String(settings.era))===key} onClick={()=>patch({era:key===""?null:Number(key)})}>{label}</button>)}</div>
    </RuleCard>
    <RuleCard title="Manpower and military power">
     <div className="oh-war-metrics">{metric("manpowerShare","Manpower (%)","Share of a country's people who can serve, for every country without its own.",12,1,100,.1,"%")}{metric("technologyWeight","Importance of technology","How far arms, training and funding outweigh numbers in a country's military power.",TECHNOLOGY_WEIGHT_MODERN,0,TECHNOLOGY_WEIGHT_MOST,.1,"")}</div>
    </RuleCard>
    <RuleCard title="Default mobilisation curve">
     {!settings.mechanics.muster&&<p className="oh-war-warning">Mustering is off: call-ups arrive at once. This curve is kept for when it is on.</p>}
     <DesignerMusterCurve draft={draft} defaults={{muster:DEFAULT_MUSTER,scenarioMuster:false}} change={curveChange} editing={!busy} validOnly ownLabel="The scenario's curve" overrideLabel="Override game default"/>
     <Toggle label="Readiness affects mobilization" description="New call-ups may take up to 25% less or more time. Existing call-ups retain their pace." on={settings.readinessMuster===true} disabled={busy} onChange={on=>patch({readinessMuster:on})}>{!activeMuster&&<small className="oh-war-warning">Requires Mustering and Countries' military figures.</small>}</Toggle>
    </RuleCard>
    <Shipping {...{value,unitTypes,gameDate,onChange,busy}}/>
   </div>
   <div className="oh-war-column">
    <RuleCard title="Simulation mechanics">
     {groups.map(([label,keys])=><div key={label} className="oh-war-mechanic-group"><h3>{label}</h3>{keys.map(key=><Toggle key={key} label={MECHANIC_LABELS[key]} description={uiString(compactHints[key])} hint={MECHANIC_HINTS[key]} on={settings.mechanics[key]} disabled={busy} onChange={on=>onChange(withWarMechanic(value,key,on))}/>)}</div>)}
    </RuleCard>
    <Outcomes {...{value,settings,onChange,countries,flags,busy}}/>
   </div>
  </div>
 </div></div>
 <ConfigurationSave {...{dirty,saveDisabled,onSave,busy}}/>
 </div>;
}
