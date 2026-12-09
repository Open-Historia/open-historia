/*! Custom unit library; author native unitTypes in the shared scenario draft. */
import React,{useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {UNIT_TYPES,UNIT_TYPES_MOST,FIGURE_LEAST,FIGURE_MOST,SPEED_MOST,NAME_MOST,NOTE_MOST,OWNERS_MOST,ICON_MOST,ORDINARY,domainOf,unitTypeIcon} from "../../runtime/unitTypes.js";
import {BASE_LABELS,BASE_GLYPHS,UnitTypeArms,UnitTypeSetPicker} from "./ScenarioUnitTypes.jsx";
import {newUnitType,withUnitType,withUnitTypeDomain,withUnitTypeOwner,withoutUnitTypeOwner} from "./scenarioUnitTypes.js";
import {unitTypeUsage,unitTypeExcludedPlacements,removeDesignerUnitType,duplicateDesignerUnitType,allowedDeployableClasses,toggleDeployableClass} from "./designerMilitaryConfiguration.js";
import {CountryPicker,NumericControl,ConfigurationSave} from "./DesignerMilitaryControls.jsx";
import {PoliticsFlag,useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import "./designerMilitaryConfiguration.css";

const empty=[];
const baseKey=kind=>"base:"+kind;
const glyph=type=>type.icon||BASE_GLYPHS[type.base];
const fixed=n=>Number(n).toFixed(2);
const pct=n=>Number(n.toFixed(1))+"%";
const symbolChoices=["⚔️","🛡️","✈️","⚓","🐉","🎯","⭐","🚁"];
function UnitSymbol({type,large=false}){
 return <span className="oh-unit-symbol" data-large={large||undefined} aria-hidden="true" data-no-translate>{glyph(type)}</span>;
}
function UnitCard({title,description,children}){
 return <section className="oh-military-card"><header><h2>{title}</h2></header>{description&&<p>{description}</p>}{children}</section>;
}
function UnitName({value,onChange,disabled}){
 const [scratch,setScratch]=useState(null);
 const invalid=scratch!==null&&!scratch.trim();
 return <label className="oh-unit-label">Name<input aria-label={uiString("Name")} value={scratch??value} maxLength={NAME_MOST} disabled={disabled} aria-invalid={invalid||undefined} onChange={event=>{
  const raw=event.target.value;
  setScratch(raw.trim()?null:raw);
  if(raw.trim())onChange(raw);
 }} onBlur={()=>setScratch(null)}/>{invalid&&<small className="oh-war-input-warning">A name is required. Last valid name kept.</small>}</label>;
}
function SymbolPicker({type,onChange,busy}){
 return <details className="oh-unit-symbol-picker"><summary><UnitSymbol type={type}/><span>Change symbol</span><span aria-hidden="true">⌄</span></summary>
 <div className="oh-unit-symbol-options">{symbolChoices.map(icon=><button type="button" disabled={busy} key={icon} data-no-translate aria-label={icon} aria-pressed={type.icon===icon} onClick={()=>onChange(icon)}>{icon}</button>)}</div>
 <label className="oh-unit-label">Custom symbol<input aria-label={uiString("Custom symbol")} maxLength={ICON_MOST*8} value={type.icon??""} disabled={busy} placeholder={BASE_GLYPHS[type.base]} onChange={e=>onChange(unitTypeIcon(e.target.value))}/></label>
 <small>Up to four visible characters or emoji.</small><button type="button" disabled={busy||!type.icon} onClick={()=>onChange("")}>Use default symbol</button>
 </details>;
}
function effectText(key,value){
 if(value===1)return "Standard performance";
 const difference=key==="toughness"?1/value-1:value-1;
 const relation=key==="attack"?(difference>0?"Stronger attacks":"Weaker attacks"):key==="toughness"?(difference>0?"Greater losses":"Fewer losses"):(difference>0?"Faster movement":"Slower movement");
 return <><span data-no-translate>{pct(Math.abs(difference)*100)}</span> {uiString(relation)}</>;
}
function Performance({type,change,busy,standard}){
 return <UnitCard title="Performance characteristics" description="Multipliers relative to an ordinary unit of the same class. ×1.00 is standard.">
 <div className="oh-unit-performance">{[["attack","Attack","Damage multiplier",FIGURE_MOST],["toughness","Toughness","Loss resistance multiplier",FIGURE_MOST],["speed","Movement speed","Map movement multiplier",SPEED_MOST]].map(([key,label,description,max])=>{
  const v=type[key]??1,scale=Math.max(2,v);
  return <div key={key} className="oh-unit-performance-tile"><NumericControl {...{label,description,max}} multiplier value={v} min={FIGURE_LEAST} step={.01} disabled={busy||standard} onChange={n=>change({[key]:n})}/>
  <div className="oh-unit-comparison"><strong>{effectText(key,v)}</strong><small>Standard</small><span className="oh-unit-comparison-track"><i style={{width:100/scale+"%"}}/></span><small>Custom</small><span className="oh-unit-comparison-track" data-custom><i style={{width:100*v/scale+"%"}}/></span></div>
  {!standard&&<button type="button" disabled={busy||v===1} aria-label={uiString("Reset")+" "+uiString(label)} onClick={()=>change({[key]:1})}>Reset to 1</button>}
  </div>;
 })}</div>
 <p>Toughness divides relative losses: ×2 toughness means half the losses, all else equal.</p>
 </UnitCard>;
}
function Availability({type,types,onChange,countries,flags,busy,excluded}){
 const owners=type.owners??[];
 const remove=owner=>{
  if(owners.length===1&&!window.confirm(uiString("Removing the last country makes this type available to any country. Continue?")))return;
  onChange(withoutUnitTypeOwner(types,type.id,owner));
 };
 return <UnitCard title="Availability" description="Choose which countries may field this custom type. An empty list means any country.">
 <div className="oh-unit-availability"><span className="oh-unit-availability-state" data-restricted={owners.length>0||undefined}>{owners.length?"Selected countries":"Any country"}</span>
 {owners.length>0&&<button type="button" disabled={busy} onClick={()=>{if(window.confirm(uiString("Make this unit type available to any country?")))onChange(withUnitType(types,type.id,{owners:[]}));}}>Allow any country</button>}</div>
 <div className="oh-unit-owner-list">{owners.map(owner=><span className="oh-unit-owner" key={owner}><PoliticsFlag url={flags(owner)}/><span data-no-translate>{countries.find(c=>c.code===owner)?.name||owner}</span><button type="button" disabled={busy} aria-label={uiString("Remove")+" "+owner} onClick={()=>remove(owner)}>×</button></span>)}</div>
 <div className="oh-unit-owner-add"><CountryPicker label="Add a country" value="" onChange={owner=>onChange(withUnitTypeOwner(types,type.id,owner))} countries={countries} flags={flags} exclude={owners} disabled={busy||owners.length>=OWNERS_MOST}/><small data-no-translate>{owners.length} / {OWNERS_MOST}</small></div>
 {excluded.length>0&&<p className="oh-war-warning">Some existing starting units belong to countries outside this list. Changing availability does not remove those units.</p>}
 </UnitCard>;
}
// onSet(setId, set): a set of ships and aircraft (runtime/unitTypeSets.js) was added, for the scenario to record it and its shipping.
export default function DesignerUnitTypes({value,onChange,onSet,allowedUnitTypes,onAllowedUnitTypesChange,world,countries=[],details,busy,dirty,saveDisabled,onSave,onDeployment}){
 const flags=useDesignerScenarioFlags(details,true);
 const types=Array.isArray(value)?value:empty;
 const allowed=allowedDeployableClasses(allowedUnitTypes);
 const toggleClass=kind=>{const next=toggleDeployableClass(allowedUnitTypes,kind);if(next!==allowedUnitTypes)onAllowedUnitTypesChange?.(next);};
 const [selected,setSelected]=useState(()=>types[0]?.id??"base:infantry"),[query,setQuery]=useState("");
 const permissions=selected==="permissions";
 const custom=types.find(type=>type.id===selected),base=selected.startsWith("base:")&&UNIT_TYPES.includes(selected.slice(5))?selected.slice(5):"infantry";
 const type=custom??{name:BASE_LABELS[base],base,...ORDINARY,icon:"",note:"",owners:[]};
 // A standard class has no custom identity. Resolve the nullable ID before
 // creating callbacks and rows; the React compiler memoizes their dependencies.
 const customId=custom?.id??null;
 const standard=!custom,usage=customId!==null?unitTypeUsage(world,types,customId):empty;
 const excluded=custom?unitTypeExcludedPlacements(world,types,custom):empty;
 const full=types.length>=UNIT_TYPES_MOST;
 const change=patch=>{if(customId!==null&&!busy)onChange(withUnitType(types,customId,patch));};
 // A base of another arm (land, sea, air) leaves behind what the old arm said of the type (scenarioUnitTypes.js unitTypeInDomain).
 const changeBase=kind=>{if(customId!==null&&!busy)onChange(withUnitType(withUnitTypeDomain(types,customId,domainOf({base:kind})),customId,{base:kind}));};
 const create=(kind="infantry")=>{
  if(busy||full)return;
  const made=newUnitType(types,uiString("New unit type"));
  if(!made)return;
  onChange([...types,{...made,base:kind}]);setSelected(made.id);setQuery("");
 };
 const duplicate=()=>{
  if(customId===null||busy||full)return;
  const next=duplicateDesignerUnitType(types,customId);
  if(next!==types){onChange(next);setSelected(next.at(-1).id);setQuery("");}
 };
 const remove=()=>{
  if(customId===null||busy||usage.length||!window.confirm(uiString("Delete this custom unit type?")))return;
  const next=removeDesignerUnitType(world,types,customId);
  if(next===types)return;
  onChange(next);setSelected(next[0]?.id??"base:infantry");
 };
 const filtered=types.filter(t=>[t.name,BASE_LABELS[t.base]].some(s=>String(s??"").toLowerCase().includes(query.trim().toLowerCase())));
 return <div className="oh-military-config oh-unit-designer">
 <div className="oh-politics-workbench oh-unit-workbench">
  <aside className="oh-politics-roster">
   <header className="oh-politics-pane-header"><strong>Unit library</strong><small data-no-translate>{types.length} / {UNIT_TYPES_MOST}</small></header>
   <button className="oh-ad-primary oh-unit-create" type="button" disabled={busy||full} onClick={()=>create()}>+ Create unit type</button>
   <UnitTypeSetPicker types={types} onChange={onChange} onSet={onSet} disabled={busy}/>
   <input type="search" aria-label="Search unit types" placeholder={uiString("Search...")} value={query} onChange={e=>setQuery(e.target.value)}/>
   <div className="oh-politics-roster-scroll">
    {onAllowedUnitTypesChange&&<button type="button" className="oh-politics-roster-row" aria-pressed={permissions} disabled={busy} onClick={()=>setSelected("permissions")}><strong>Deployable troop types</strong><small data-no-translate>{allowed.length} / {UNIT_TYPES.length}</small></button>}
    <h3 className="oh-unit-directory-label">Custom unit types</h3>
    {filtered.map(t=><button type="button" key={t.id} className="oh-politics-roster-row" aria-pressed={customId===t.id} disabled={busy} onClick={()=>setSelected(t.id)}><UnitSymbol type={t}/><span><strong data-no-translate>{t.name}</strong><small>{BASE_LABELS[t.base]} · <span data-no-translate>×{fixed(t.attack??1)}</span></small></span><i aria-hidden="true">›</i></button>)}
    {!filtered.length&&<p className="oh-unit-empty">{types.length?"No results.":"No custom unit types yet."}</p>}
    <h3 className="oh-unit-directory-label">Standard unit classes</h3>
    {UNIT_TYPES.map(kind=><button type="button" key={kind} className="oh-politics-roster-row" aria-pressed={!permissions&&standard&&base===kind} disabled={busy} onClick={()=>setSelected(baseKey(kind))}><UnitSymbol type={{base:kind}}/><strong>{BASE_LABELS[kind]}</strong><small>Base</small></button>)}
   </div>
   <small className="oh-unit-directory-note">Custom types inherit their base class behaviour.</small>
  </aside>
  <div className="oh-politics-main oh-unit-main">
   {permissions?<><section className="oh-military-profile-head"><div><small>Scenario-wide availability</small><h1>Deployable troop types</h1></div></section><UnitCard title="Deployable troop types" description="Restrict the native unit categories players can deploy in this scenario. Custom types inherit these categories."><div className="oh-unit-classes" role="group" aria-label="Deployable troop types">{UNIT_TYPES.map(kind=><button type="button" key={kind} aria-pressed={allowed.includes(kind)} disabled={busy||(allowed.length===1&&allowed.includes(kind))} onClick={()=>toggleClass(kind)}><UnitSymbol type={{base:kind}}/><strong>{BASE_LABELS[kind]}</strong><small>{allowed.includes(kind)?"Allowed":"Restricted"}</small></button>)}</div><p>At least one category must remain allowed. Existing starting units are not removed.</p><button type="button" disabled={busy||allowed.length===UNIT_TYPES.length} onClick={()=>onAllowedUnitTypesChange([...UNIT_TYPES])}>Allow all unit classes</button></UnitCard></>:<>
   <section className="oh-military-profile-head"><UnitSymbol type={type} large/><div><small>{standard?"Standard unit class":"Custom unit type"}</small><h1 data-no-translate={!standard||undefined}>{type.name}</h1><p><span>{BASE_LABELS[type.base]}</span> <span aria-hidden="true">·</span> <span>{standard?"Read-only base class":type.owners?.length?"Restricted availability":"Any country"}</span></p></div>
   {standard?<button type="button" className="oh-ad-primary" disabled={busy||full} onClick={()=>create(type.base)}>Create custom type</button>:<button type="button" disabled={busy||full} onClick={duplicate}>Duplicate type</button>}</section>

   {standard?<UnitCard title="Base unit class"><p>This is a native unit class. Create a custom type to change its name, symbol, multipliers or availability. Standard classes cannot be edited.</p></UnitCard>:<UnitCard title="Identity and base class">
    <div className="oh-unit-identity-fields"><UnitName key={type.id} value={type.name} onChange={name=>change({name})} disabled={busy}/><SymbolPicker key={type.id} type={type} onChange={icon=>change({icon})} busy={busy}/></div>
    <strong className="oh-war-label">Base unit class</strong><div className="oh-unit-classes" role="group" aria-label="Base unit class">{UNIT_TYPES.map(kind=><button type="button" key={kind} aria-pressed={type.base===kind} disabled={busy||usage.length>0} onClick={()=>changeBase(kind)}><UnitSymbol type={{base:kind}}/><strong>{BASE_LABELS[kind]}</strong></button>)}</div>
    {usage.length>0&&<p className="oh-war-warning">Starting units use this type. Move them to another type before changing its base class.</p>}
   </UnitCard>}
   <Performance key={type.id??base} type={type} change={change} busy={busy} standard={standard}/>
   {!standard&&<UnitCard title={domainOf(type)==="land"?"Weapons":"At sea and in the air"} description={domainOf(type)==="land"?"Guns a land type fires at ships or aircraft, such as a coastal battery or flak.":"How it moves, what it fights with, what it finds, where it is based and what it carries."}><UnitTypeArms key={type.id} type={type} onPatch={change}/></UnitCard>}
   {!standard&&<><Availability key={type.id} {...{type,types,onChange,countries,flags,busy,excluded}}/><UnitCard title="Unit description"><label className="oh-unit-label"><textarea aria-label="Unit description" maxLength={NOTE_MOST} rows={3} value={type.note??""} disabled={busy} onChange={e=>change({note:e.target.value})}/><small className="oh-unit-note-count" data-no-translate>{(type.note??"").length} / {NOTE_MOST}</small></label></UnitCard></>}
   </>}
  </div>
  <aside className="oh-politics-inspector"><header className="oh-politics-pane-header"><strong>Unit inspector</strong></header>
   <div className="oh-politics-inspector-scroll">
    {permissions?<UnitCard title="Availability"><strong data-no-translate>{allowed.length} / {UNIT_TYPES.length}</strong><p>Allowed native categories. Custom unit types may also have country restrictions.</p><p>Air and naval deployment also depends on the enabled military systems.</p></UnitCard>:<>
    <section className="oh-unit-preview oh-military-card"><small>Map counter preview</small><div className="oh-unit-counter"><UnitSymbol type={type} large/></div><strong data-no-translate={!standard||undefined}>{type.name}</strong><small>Example appearance</small></section>
    <UnitCard title="Effective modifiers"><dl className="oh-unit-facts">{[["Attack","×"+fixed(type.attack??1)],["Toughness","×"+fixed(type.toughness??1)],["Movement speed","×"+fixed(type.speed??1)],["Relative loss multiplier",pct(100/(type.toughness??1))]].map(([name,n])=><div key={name}><dt>{name}</dt><dd data-no-translate>{n}</dd></div>)}</dl></UnitCard>
    <UnitCard title="Availability"><p>{allowed.includes(type.base)?"Base class allowed":"Base class restricted"}</p><strong>{standard||!type.owners?.length?"Any country":uiString("{{count}} countries",{count:type.owners.length})}</strong><p>{standard?"Standard class":type.owners?.length?"Restricted to selected owners":"Available to all countries."}</p></UnitCard>
    <UnitCard title="Inherited behaviour"><strong>{BASE_LABELS[type.base]}</strong><p>{domainOf(type)==="land"?"Uses the normal mechanics of its base class. Only the three performance multipliers modify combat and movement.":"Moves, fights and finds by what is set under At sea and in the air. The multipliers count too."}</p></UnitCard>
    {!standard&&<UnitCard title="Starting deployment"><strong data-no-translate>{usage.length}</strong><p>Starting units referencing this type.</p><button type="button" disabled={busy} onClick={onDeployment}>Deployment →</button></UnitCard>}
    </>}
   </div>
   {!permissions&&!standard&&<div className="oh-politics-save"><button type="button" className="oh-unit-delete" disabled={busy||usage.length>0} onClick={remove}>Delete unit type</button>{usage.length>0&&<small className="oh-war-muted">Referenced by starting units.</small>}</div>}
  </aside>
 </div>
 <ConfigurationSave {...{dirty,saveDisabled,onSave,busy}}/>
 </div>;
}
