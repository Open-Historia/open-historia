/*! Small controls shared by the designer's warfare and unit-type workspaces. */
import { matchesCountrySearch } from "../../runtime/countrySearch.js";
import React,{useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {PoliticsFlag} from "./DesignerPoliticsPrimitives.jsx";

// Keep an incomplete keystroke local. Only a valid figure enters the shared
// form; blur restores the last accepted figure, rather than silently clamping.
export function AcceptedNumber({value,onAccept,...props}){
 const [scratch,setScratch]=useState(null),[invalid,setInvalid]=useState(false);
 const shown=props.disabled?value:scratch??value;
 return <span className="oh-war-number-input"><input {...props} type="number" value={shown} aria-invalid={invalid||undefined} onChange={event=>{
  const raw=event.target.value,ok=onAccept(raw);setScratch(ok?null:raw);setInvalid(!ok);
 }} onBlur={()=>{setScratch(null);setInvalid(false);}}/><small className="oh-war-input-warning" hidden={!invalid}>Invalid value. Last valid figure kept.</small></span>;
}
export function NumericControl({label,description,value,min,max,step,unit="",slider=true,disabled,onChange,multiplier=false}){
 const accept=raw=>{
  if(raw.trim()==="")return false;
  const n=Number(raw);
  if(!Number.isFinite(n)||n<min||n>max||Math.abs(n/step-Math.round(n/step))>1e-6)return false;
  onChange(n);return true;
 };
 return <div className="oh-war-numeric">
  <strong>{label}</strong>{description&&<small>{description}</small>}
  <div className="oh-war-numeric-row">{multiplier&&<span aria-hidden="true">×</span>}<AcceptedNumber aria-label={uiString(label)} value={value} min={min} max={max} step={step} disabled={disabled} onAccept={accept}/>{unit&&<span data-no-translate>{unit}</span>}</div>
  {slider&&<><input className="oh-military-range" type="range" aria-label={uiString("{{label}} slider",{label:uiString(label)})} min={min} max={max} step={step} value={value} disabled={disabled} onChange={event=>onChange(Number(event.target.value))}/><div className="oh-war-range-labels" data-no-translate><span>{multiplier?"×":""}{min}</span><span>{multiplier?"×":""}{max}</span></div></>}
 </div>;
}
export function CountryPicker({label,value,onChange,countries,flags,disabled,exclude=[],allowCustom=true}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState("");
 const selected=countries.find(c=>c.code===value);
 const exact=query.replace(/\s+/g," ").trim(),lower=exact.toLowerCase(),excluded=new Set(exclude.map(name=>String(name).toLowerCase()));
 const matches=countries.filter(c=>!excluded.has(c.code.toLowerCase())&&matchesCountrySearch(lower,c.name,c.code));
 const custom=allowCustom&&exact&&!excluded.has(lower)&&!countries.some(c=>[c.name,c.code].some(s=>String(s).toLowerCase()===lower));
 const choose=code=>{onChange(code);setOpen(false);setQuery("");};
 return <div className="oh-war-country-picker">
  <button type="button" className="oh-war-country-launch" aria-label={uiString(label)} aria-expanded={open} disabled={disabled} onClick={()=>{setOpen(v=>!v);setQuery("");}}>{value&&<PoliticsFlag url={flags(value)}/>}<span data-no-translate={value?true:undefined}>{selected?.name||value||uiString(label)}</span><span aria-hidden="true">⌄</span></button>
  {open&&<div className="oh-war-country-menu">
   <input type="search" aria-label={uiString("Search country")} placeholder={uiString("Search...")} maxLength={120} value={query} onChange={e=>setQuery(e.target.value)}/>
   <div className="oh-war-country-options">{matches.map(c=><button key={c.code} type="button" disabled={disabled} onClick={()=>choose(c.code)}><PoliticsFlag url={flags(c.code)}/><span data-no-translate>{c.name||c.code}</span></button>)}{!matches.length&&!custom&&<p>No results.</p>}</div>
   {custom&&<div className="oh-war-custom-country"><small>For a country not yet present, use its exact name.</small><button type="button" disabled={disabled} onClick={()=>choose(exact)}>{uiString("Use exact name:")} <span data-no-translate>{exact}</span></button></div>}
  </div>}
 </div>;
}
export function ConfigurationSave({dirty,saveDisabled,onSave,busy}){
 return <footer className="oh-war-command"><div><strong className={dirty?"oh-war-dirty":""}>{dirty?"Unsaved changes":"No unsaved changes"}</strong><small>These settings use the shared scenario draft.</small></div><button className="oh-ad-primary" type="button" disabled={saveDisabled} onClick={onSave}>{busy?"Saving...":"Save scenario"}</button></footer>;
}
