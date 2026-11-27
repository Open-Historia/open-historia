/*! Simulation controls use the existing shared scenario draft and native feature catalogue. */
import React,{useState} from "react";
import {FEATURE_DEFINITIONS,normalizeFeatureSettings} from "../../runtime/gameFeatures.js";
import {uiString} from "../../runtime/translator.js";
import {patchScenarioFeatureDraft} from "./scriptedEventAuthoring.js";
import {NumericControl} from "./DesignerMilitaryControls.jsx";
import {simulationGroups,simulationTransportAvailability} from "./designerSimulation.js";
import "./designerSimulation.css";

const definitions=new Map(FEATURE_DEFINITIONS.map(def=>[def.key,def]));
const onOff=value=>uiString(value?"On":"Off");
function Toggle({label,description,value,onChange,busy,note}){
 return <div className="oh-sim-toggle"><div><strong>{label}</strong>{description&&<p>{description}</p>}{note&&<small className="oh-sim-note">{note}</small>}</div><button type="button" className="oh-sim-switch" role="switch" aria-label={uiString(label)} aria-checked={value} disabled={busy} onClick={()=>onChange(!value)}><i/></button></div>;
}
function GroupGlyph({kind}){
 return <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
 {kind==="world"?<><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M5 7h14M5 17h14"/></>:kind==="politics"?<><path d="M3 9l9-6 9 6H3ZM5 20h14M7 10v7m5-7v7m5-7v7"/></>:kind==="military"?<><path d="M12 3l8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6l8-3Z"/><path d="M8 12l3 3 5-6"/></>:kind==="economy"?<><path d="M3 20h18M5 17v-6h4v6m2 0V7h4v10m2 0V4h3v13"/></>:kind==="campaign"?<><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4m8-4v4M4 10h16m-12 5h4"/></>:<><path d="M4 4h16v13H9l-5 4V4Z"/><path d="M8 8h8m-8 4h6"/></>}
 </svg>;
}
function groupSummary(group,features,form){
 if(group.id==="world")return features.worldDirection.enabled?[["Pace",features.worldDirection.eventPace+"%"],["The world's share",features.worldDirection.worldShare+"%"]]:[["World direction",uiString("Off")]];
 if(group.id==="military")return [["Fronts",onOff(features.fronts.battlefields)],["Air units",onOff(features.fronts.air)],["Navies",onOff(features.fronts.navies)]];
 if(group.id==="economy")return [["Projects funding basis",uiString(form.projectFundingMode==="nonmonetary"?"Non-monetary time and effort":"Estimated national GDP allowance")]];
 return group.keys.map(key=>{const def=definitions.get(key),choice=def.settings.find(s=>s.type==="choice");return [def.label,def.toggleable!==false&&!features[key].enabled?onOff(false):choice?uiString(choice.options.find(o=>o.value===features[key][choice.key])?.label??"Not set"):onOff(features[key].enabled)];});
}
function Feature({definition,features,raw,patch,busy,onWorld,onPrompts}){
 const value=features[definition.key],set=(key,next)=>patch(definition.key,{[key]:next});
 const transport=simulationTransportAvailability(features);
 return <section className="oh-ad-card oh-sim-feature">
  <header><div><h2>{definition.label}</h2><p>{definition.description}</p></div></header>
  {definition.toggleable!==false&&<Toggle label={definition.label} value={value.enabled} busy={busy} onChange={next=>set("enabled",next)}/>}
  {definition.toggleable!==false&&!value.enabled&&definition.settings.length>0&&<p className="oh-sim-note">These settings are retained while the feature is off.</p>}
  {definition.settings.map(setting=>{
   const label=setting.label,v=value[setting.key];
   if(setting.type==="scripted-events")return <div key={setting.key} className="oh-sim-related"><div><strong>{label}</strong><p>{setting.description}</p></div><button className="oh-ad-link" type="button" disabled={busy} onClick={onWorld}>Open scripted events <span aria-hidden="true">&#8594;</span></button></div>;
   if(setting.type==="text"){
    const text=typeof raw?.[definition.key]?.[setting.key]==="string"?raw[definition.key][setting.key]:v;
    return <label key={setting.key} className="oh-ad-field oh-sim-text"><strong>{label}</strong><small>{setting.description}</small><textarea data-no-translate aria-label={uiString(label)} value={text} rows={setting.rows||4} maxLength={setting.maxLength||2000} disabled={busy} onChange={e=>set(setting.key,e.target.value)}/><small className="oh-sim-counter" data-no-translate>{text.length} / {setting.maxLength||2000}</small></label>;
   }
   if(setting.type==="toggle"){
    const note=definition.key==="fronts"&&v?(setting.key==="seaTransport"&&!transport.sea?"Unavailable while navies are off.":setting.key==="airTransport"&&!transport.air?"Unavailable while air units are off.":""):"";
    return <Toggle key={setting.key} label={label} description={setting.description} value={v} note={note} busy={busy} onChange={next=>set(setting.key,next)}/>;
   }
   if(setting.type==="choice")return <div key={setting.key} className="oh-sim-choice"><strong>{label}</strong><p>{setting.description}</p><div className="oh-sim-options">{setting.options.map(option=><button type="button" key={option.value} aria-pressed={v===option.value} disabled={busy} onClick={()=>set(setting.key,option.value)}><strong>{option.label}</strong><small>{option.description}</small></button>)}</div></div>;
   return <div className="oh-sim-number" key={setting.key}><NumericControl label={label} description={setting.description} value={v} min={setting.min} max={setting.max} step={1} unit={setting.unit} disabled={busy} onChange={next=>set(setting.key,next)}/></div>;
  })}
  {definition.key==="worldDirection"&&<button type="button" className="oh-ad-link" disabled={busy} onClick={onPrompts}>Open Rules &amp; AI <span aria-hidden="true">&#8594;</span></button>}
 </section>;
}
export default function DesignerSimulationWorkspace({form,onChange,busy,onWorld,onWarfare,onStatistics,onPrompts,onStartingConditions,onHistory}){
 const [selected,setSelected]=useState(null);
 const features=normalizeFeatureSettings(form.features),groups=simulationGroups(),group=groups.find(g=>g.id===selected);
 const patch=(key,fields)=>onChange("features",patchScenarioFeatureDraft(form.features,key,fields));
 return <div className="oh-ad-overview oh-sim">
  <section className="oh-ad-intro"><div className="oh-ad-kicker">Configuration</div><h1>Simulation</h1><p>Define which systems govern the world and how they operate.</p></section>
  <div className="oh-sim-layout">
   <div className="oh-sim-centre">
    {!group?<div className="oh-sim-grid">{groups.map(item=><section className="oh-ad-card oh-sim-card" key={item.id}><header><div className="oh-sim-glyph"><GroupGlyph kind={item.id}/></div><div><h2>{item.title}</h2><p>{item.description}</p></div></header><dl>{groupSummary(item,features,form).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><button className="oh-ad-link" type="button" disabled={busy} aria-label={uiString("Configure {{name}}",{name:uiString(item.title)})} onClick={()=>setSelected(item.id)}>Configure <span aria-hidden="true">&#8594;</span></button></section>)}</div>:<>
     <button type="button" className="oh-ad-link oh-sim-back" disabled={busy} onClick={()=>setSelected(null)}><span aria-hidden="true">&#8592;</span> Simulation overview</button>
     <div className="oh-sim-detail-heading"><GroupGlyph kind={group.id}/><div><h2>{group.title}</h2><p>{group.description}</p></div></div>
     {group.keys.map(key=><Feature key={key} definition={definitions.get(key)} features={features} raw={form.features} patch={patch} busy={busy} onWorld={onWorld} onPrompts={onPrompts}/>)}
     {group.id==="economy"&&<section className="oh-ad-card oh-sim-feature"><header><div><h2>Projects funding basis</h2><p>GDP allowance is an estimate, not treasury cash. Non-monetary scenarios advance projects by time and capacity without recording financial payments; no GDP is required.</p></div></header><div className="oh-sim-options">{[["gdp-proxy","Estimated national GDP allowance"],["nonmonetary","Non-monetary time and effort"]].map(([value,label])=><button key={value} type="button" aria-pressed={(form.projectFundingMode||"gdp-proxy")===value} disabled={busy} onClick={()=>onChange("projectFundingMode",value)}>{label}</button>)}</div><button className="oh-ad-link" type="button" disabled={busy} onClick={onStatistics}>Open Statistics <span aria-hidden="true">&#8594;</span></button></section>}
     {group.id==="military"&&<section className="oh-ad-card oh-sim-related"><div><strong>Warfare rules</strong><p>Configure combat, logistics and mobilisation in Military.</p></div><button className="oh-ad-link" type="button" disabled={busy} onClick={onWarfare}>Open warfare rules <span aria-hidden="true">&#8594;</span></button></section>}
     {group.id==="campaign"&&<section className="oh-ad-card oh-sim-related"><div><strong>Starting history</strong><p>Author the opening chronology and canonical facts in World.</p></div><button className="oh-ad-link" type="button" disabled={busy} onClick={onHistory}>Open pre-history <span aria-hidden="true">&#8594;</span></button></section>}
    </>}
   </div>
   <aside className="oh-ad-stack oh-sim-inspector">
    <section className="oh-ad-card"><header><div><h2>Configuration overview</h2><p>These defaults also apply to existing campaigns for features they have not overridden.</p></div></header><dl><div><dt>World direction</dt><dd>{onOff(features.worldDirection.enabled)}</dd></div><div><dt>Pre-game history</dt><dd>{onOff(features.pregameHistory.enabled)}</dd></div><div><dt>Idle diplomacy</dt><dd>{onOff(features.idleDiplomacy.enabled)}</dd></div></dl><p>Idle diplomacy uses AI requests between turns. World direction and native warfare shape existing time-skip requests.</p></section>
    <section className="oh-ad-card"><header><div><h2>{group?"Configuration areas":"Related workspaces"}</h2><p>One shared scenario draft.</p></div></header>{group?groups.map(item=><button type="button" key={item.id} className="oh-sim-nav" aria-pressed={selected===item.id} disabled={busy} onClick={()=>setSelected(item.id)}>{item.title}<span aria-hidden="true">&#8594;</span></button>):<>{[["Warfare rules",onWarfare],["Statistics",onStatistics],["Starting conditions",onStartingConditions],["Scripted events",onWorld],["Rules & AI",onPrompts]].map(([label,action])=><button key={label} type="button" disabled={busy} className="oh-sim-nav" onClick={action}>{label}<span aria-hidden="true">&#8594;</span></button>)}</>}</section>
   </aside>
  </div>
 </div>;
}
