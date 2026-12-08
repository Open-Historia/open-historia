/*! Read-only scenario mini-map for authoring starting unit positions. */
import React,{useEffect,useRef,useState} from "react";
import CountryPickerMap from "./CountryPickerMap.jsx";
import "ol/ol.css";
import {downloadScenarioJsonAsset} from "../../runtime/library.js";
import {loadRegionLabelGeometry} from "../../runtime/countryLabels.js";
import {uiString} from "../../runtime/translator.js";
import {UNIT_TYPES,mayFieldUnitType} from "../../runtime/unitTypes.js";
import {startingUnitTypePatch,startingUnitTypeValue,startingUnitPoint} from "../../runtime/startingUnitAuthoring.js";
import {BASE_LABELS} from "./ScenarioUnitTypes.jsx";
import {CountryPicker,NumericControl} from "./DesignerMilitaryControls.jsx";

const noCountries=[];
const loadDeploymentMap=async(id,world)=>{
 const descriptor=world.background;
 const kind=descriptor?.kind;
 const [regions,colors,backgroundData]=await Promise.all([
  world.customRegions?downloadScenarioJsonAsset(id,"regionsGeojson",{coarse:true}):loadRegionLabelGeometry(),
  downloadScenarioJsonAsset(id,"colors").catch(()=>null),
  kind==="image"||kind==="vector"?downloadScenarioJsonAsset(id,"backgroundData"):null,
 ]);
 if(!Array.isArray(regions?.features)||(!regions.features.length&&!world.customRegions))throw Error("Map unavailable");
 let background=null;
 if(kind==="plain")background={kind};
 if(kind==="image"){
  if(!backgroundData?.dataUrl)throw Error("Map background unavailable");
  background={kind,imageUrl:backgroundData.dataUrl,bounds:descriptor.bounds??null};
 }
 if(kind==="vector"){
  if(!backgroundData?.geojson)throw Error("Map background unavailable");
  background={kind,geojson:backgroundData.geojson};
 }
 return {regions,colors,background};
};

export default function DeploymentPointPicker({details,mode,unit,types,countries,flags,onDone,onClose}){
 const dialog=useRef(null);
 const [loaded,setLoaded]=useState(null),[failed,setFailed]=useState(false);
 const [point,setPoint]=useState(()=>unit?startingUnitPoint(unit.lng,unit.lat):null);
 const [fields,setFields]=useState(()=>({name:"",ownerCode:"",type:"infantry",strength:100,composition:"",note:""}));
 const place=mode==="place",locate=mode==="locate";
 const title=place?"Place starting formation":locate?"Formation location":"Reposition formation";
 const world=details.data.world,id=details.scenario.id;
 useEffect(()=>{
  let alive=true;
  loadDeploymentMap(id,world).then(value=>{if(alive)setLoaded(value);}).catch(()=>{if(alive)setFailed(true);});
  return()=>{alive=false;};
 },[id,world]);
 useEffect(()=>{
  const el=dialog.current;
  el.showModal();
  return()=>{if(el.open)el.close();};
 },[]);
 const change=patch=>setFields(old=>({...old,...patch}));
 const chooseOwner=ownerCode=>{
  const custom=types.find(t=>t.id===fields.unitType);
  change(custom&&!mayFieldUnitType(custom,ownerCode)?{ownerCode,unitType:"",type:custom.base}:{ownerCode});
 };
 const ready=Boolean(loaded&&point&&(!place||fields.name.trim()&&fields.ownerCode));
 const usePoint=coord=>{const next=startingUnitPoint(coord[0],coord[1]);if(next)setPoint(next);};
 return <dialog ref={dialog} className="oh-deployment-point-dialog oh-military-config" aria-label={uiString(title)} onCancel={e=>{e.preventDefault();onClose();}} onKeyDown={e=>e.stopPropagation()}>
  <header className="oh-deployment-point-header"><div><h2>{title}</h2><p>{place?"Choose a map location and configure the new formation.":locate?"Inspect the formation's current draft location.":"Choose a new location for this formation."}</p></div><button type="button" onClick={onClose} aria-label={uiString("Close")}>x</button></header>
  <div className="oh-deployment-point-body">
   <div className="oh-deployment-point-map">
    {failed?<p role="alert">This scenario's map could not be loaded. Close the picker and try again.</p>:loaded?<CountryPickerMap countryOptions={noCountries} onPickCountry={()=>{}} regionsGeojson={loaded.regions} ownerOverrides={world.regionOwnershipOverrides??null} colors={loaded.colors} customBackground={loaded.background} selectionMode="point" selectedPoint={point?[point.lng,point.lat]:null} onPickPoint={locate?null:usePoint} regionHint={null} regionBorders regionMapHeight="auto"/>:<p>Loading the map.</p>}
    <small>{locate?"Drag to pan and scroll to zoom.":"Drag to pan, scroll to zoom, and click to select a position."}</small>
   </div>
   <aside className="oh-deployment-point-fields">
    {place?<><label>Formation name<input aria-label="Formation name" value={fields.name} onChange={e=>change({name:e.target.value})}/></label>
    <div><strong>Owner</strong><CountryPicker label="Unit owner" value={fields.ownerCode} onChange={chooseOwner} countries={countries} flags={flags} allowCustom={false}/></div>
    <label>Unit type<select aria-label="Unit type" value={startingUnitTypeValue(fields,types)} onChange={e=>{const patch=startingUnitTypePatch(e.target.value,types,fields.ownerCode);if(patch)change(patch);}}>{UNIT_TYPES.map(type=><option key={type} value={type}>{BASE_LABELS[type]}</option>)}{types.some(t=>mayFieldUnitType(t,fields.ownerCode))&&<optgroup label={uiString("Custom unit types")}>{types.filter(t=>mayFieldUnitType(t,fields.ownerCode)).map(t=><option key={t.id} value={"own:"+t.id} data-no-translate>{t.name}</option>)}</optgroup>}</select></label>
    <NumericControl label="Initial strength" value={fields.strength} min={1} max={100} step={1} unit="%" onChange={strength=>change({strength})}/>
    <label>Composition<textarea rows={2} aria-label="Composition" value={fields.composition} onChange={e=>change({composition:e.target.value})}/></label>
    <label>Starting orders<textarea rows={2} aria-label="Starting orders" value={fields.note} onChange={e=>change({note:e.target.value})}/></label></>:<strong data-no-translate>{unit?.name}</strong>}
    <section className="oh-military-card"><header><h2>Selected position</h2></header>{point?<strong data-no-translate>{point.lng.toFixed(5)} / {point.lat.toFixed(5)}</strong>:<p>Click a location on the map.</p>}<small>Longitude / Latitude</small></section>
   </aside>
  </div>
  <footer className="oh-deployment-point-footer"><small>{locate?"No changes will be made.":"Changes stay in the Deployment draft until you save deployment."}</small><div><button type="button" onClick={onClose}>{locate?"Close":"Cancel"}</button>{!locate&&<button type="button" className="oh-ad-primary" disabled={!ready} onClick={()=>onDone({point,fields:place?fields:null})}>{place?"Add formation":"Use this position"}</button>}</div></footer>
 </dialog>;
}
