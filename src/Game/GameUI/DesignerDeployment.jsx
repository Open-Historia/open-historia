/*! Starting unit ledger, with read-only mini-map position picking. */
import React,{lazy,Suspense,useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {formDiffers} from "../../runtime/editorForm.js";
import {findUnitType,normalizeUnitTypes,mayFieldUnitType,UNIT_TYPES} from "../../runtime/unitTypes.js";
import {BASE_LABELS,BASE_GLYPHS} from "./ScenarioUnitTypes.jsx";
import {filterUnitsForWorkspace,pageOf,WORKSPACE_PAGE_SIZE} from "../../Editor/editorWorkspaceFilters.js";
import {PoliticsFlag,useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import {CountryPicker,NumericControl} from "./DesignerMilitaryControls.jsx";
import {DesignerDraftNavigationDialog} from "./useDesignerDraftNavigation.jsx";
import {useDesignerStartingMilitary} from "./useDesignerStartingMilitary.js";
import {StartingMilitarySave} from "./DesignerStartingFronts.jsx";
import {startingMilitaryCountries,deploymentDraft,planDeploymentDraftSave,applyDeploymentPlacement,startingUnitTypeValue,startingUnitTypePatch,startingUnitEdit} from "./designerStartingMilitary.js";
import "./designerStartingMilitary.css";

const emptyWorld={};
const DeploymentPointPicker=lazy(()=>import("./DeploymentPointPicker.jsx"));
const titleOf=unit=>unit.name||uiString("Unnamed unit");
function TypeSymbol({unit,types,large=false}){
 const custom=findUnitType(types,unit.unitType);
 return <span className="oh-unit-symbol" data-large={large||undefined} aria-hidden="true" data-no-translate>{custom?.icon||BASE_GLYPHS[unit.type]||"◇"}</span>;
}
const classOf=(unit,types)=>findUnitType(types,unit.unitType)?.name||BASE_LABELS[unit.type]||unit.type||uiString("Unspecified type");
// An air unit of a type that flies from a deck may be put on one of its owner's ships (deck: that naval unit's id), and
// goes aboard the carrier nearest it at the game's start; otherwise it is at the airfield nearest it (as the map
// editor's unit popup, Editor/UnitPopup.jsx). Its owner's ships, carriers first.
const deckShipsOf=(unit,units,types)=>{
 const carries=ship=>findUnitType(types,ship.unitType)?.carries?.what==="aircraft";
 return units.filter(other=>other?.id!==unit.id&&other?.type==="naval"&&String(other.ownerCode||"")===String(unit.ownerCode||"")).sort((a,b)=>Number(carries(b))-Number(carries(a)));
};
function FormationInspector({unit,types,units=[],countries,flags,blocked,editing,onEdit,update,onMap,onDelete}){
 const owner=unit.ownerCode,ownerName=countries.find(c=>c.code===owner)?.name||owner;
 const custom=findUnitType(types,unit.unitType),typeValue=startingUnitTypeValue(unit,types);
 const available=types.filter(t=>t.id===custom?.id||mayFieldUnitType(t,owner));
 const strength=unit.strength??100;
 const deck=String(unit.deck||""),onDeck=unit.type==="air"&&custom?.basing==="deck";
 const ships=onDeck?deckShipsOf(unit,units,types):[],shipOn=units.find(u=>u?.id===deck)??null;
 // (A type or an owner changed leaves the deck behind.)
 const chooseType=value=>{
  const patch=startingUnitTypePatch(value,types,owner);
  if(patch)update(deck?{...patch,deck:""}:patch);
 };
 return <>
  <section className="oh-military-profile-head oh-deploy-profile"><TypeSymbol unit={unit} types={types} large/><div><small>Starting unit</small><h1 data-no-translate>{titleOf(unit)}</h1><p data-no-translate>{classOf(unit,types)} · {ownerName}</p></div></section>
  <section className="oh-military-card"><header><h2>Identity and strength</h2><button type="button" disabled={blocked} onClick={onEdit}>{editing?"Done":"Edit"}</button></header>
   <div className="oh-deploy-facts">
    {editing?<label>Formation name<input aria-label="Formation name" value={unit.name??""} disabled={blocked} onChange={e=>update({name:e.target.value})}/></label>:<div><span>Formation name</span><strong data-no-translate>{titleOf(unit)}</strong></div>}
    {editing?<label>Owner<CountryPicker label="Unit owner" value={owner} onChange={ownerCode=>update(deck?{ownerCode,deck:""}:{ownerCode})} countries={countries} flags={flags} allowCustom={false} disabled={blocked}/></label>:<div><span>Owner</span><strong data-no-translate><PoliticsFlag url={flags(owner)}/> {ownerName||uiString("Unassigned")}</strong></div>}
    {editing?<label>Unit type<select aria-label="Unit type" value={typeValue} disabled={blocked} onChange={e=>chooseType(e.target.value)}>
      {!UNIT_TYPES.includes(typeValue)&&!available.some(t=>"own:"+t.id===typeValue)&&<option value={typeValue} disabled data-no-translate>{classOf(unit,types)} · {uiString("Unavailable")}</option>}
      {UNIT_TYPES.map(type=><option key={type} value={type}>{BASE_LABELS[type]}</option>)}
      {available.length>0&&<optgroup label={uiString("Custom unit types")}>{available.map(t=><option key={t.id} value={"own:"+t.id} data-no-translate disabled={!mayFieldUnitType(t,owner)}>{t.name}</option>)}</optgroup>}
    </select></label>:<div><span>Unit type</span><strong data-no-translate>{classOf(unit,types)}</strong></div>}
    {onDeck&&(editing?<label title={uiString("Put on a ship's deck, it goes aboard its owner's carrier nearest that ship at the start")}>Based<select aria-label="Where the unit is based" value={deck} disabled={blocked} onChange={e=>update({deck:e.target.value})}>
      <option value="">At an airfield</option>
      {(ships.length>0||deck)&&<optgroup label={uiString("On a ship's deck")}>
       {deck&&!ships.some(ship=>ship.id===deck)&&<option value={deck}>A ship not on this map</option>}
       {ships.map(ship=><option key={ship.id} value={ship.id} data-no-translate>{titleOf(ship)}</option>)}
      </optgroup>}
    </select></label>:<div><span>Based</span><strong data-no-translate={Boolean(shipOn)||undefined}>{deck?(shipOn?titleOf(shipOn):uiString("A ship not on this map")):uiString("At an airfield")}</strong></div>)}
   </div>
   {custom&&!mayFieldUnitType(custom,owner)&&<p className="oh-starting-error">This existing formation uses a type restricted to other owners. Select an allowed type before changing its owner.</p>}
   <div className="oh-deploy-strength">{editing?<NumericControl label="Initial strength" description="Relative strength of this individual formation at scenario start." value={strength} min={1} max={100} step={1} unit="%" disabled={blocked} onChange={value=>update({strength:value})}/>:<><div><strong>Initial strength</strong><strong data-no-translate>{strength}%</strong></div><div className="oh-military-track"><i style={{width:Math.min(100,Math.max(0,strength))+"%"}}/></div><small>Relative strength of this individual formation.</small></>}</div>
  </section>
  <section className="oh-military-card oh-deploy-text"><header><h2>Composition</h2></header>{editing?<textarea aria-label="Composition" rows={3} value={unit.composition??""} disabled={blocked} onChange={e=>update({composition:e.target.value})}/>:<p data-no-translate>{unit.composition||uiString("Not set")}</p>}</section>
  <section className="oh-military-card oh-deploy-text"><header><h2>Starting orders</h2></header>{editing?<textarea aria-label="Starting orders" rows={3} value={unit.note??""} disabled={blocked} onChange={e=>update({note:e.target.value})}/>:<p data-no-translate>{unit.note||uiString("Not set")}</p>}<small>Descriptive starting intent, not an executable movement order.</small></section>
  <section className="oh-military-card"><header><h2>Map placement</h2></header><p>Inspect or change the formation position without editing map geometry.</p><div className="oh-deploy-position" data-no-translate>{Number.isFinite(unit.lng)&&Number.isFinite(unit.lat)?unit.lng.toFixed(3)+"°, "+unit.lat.toFixed(3)+"°":uiString("Position not specified")}</div>
   <button type="button" disabled={blocked} onClick={()=>onMap({mode:"locate",id:unit.id})}>Locate on map →</button><button type="button" disabled={blocked} onClick={()=>onMap({mode:"move",id:unit.id})}>Reposition on map →</button>
  </section>
  <button type="button" className="oh-unit-delete" disabled={blocked} onClick={onDelete}>Remove formation</button>
 </>;
}
export default function DesignerDeployment({details,form,onDetailsChange,parentBusy,onDomainState,navigationRef,onTab}){
 const world=details?.data?.world??emptyWorld;
 const state=useDesignerStartingMilitary({details,field:"units",read:deploymentDraft,plan:planDeploymentDraftSave,onDetailsChange,parentBusy,onDomainState,navigationRef});
 const {draft:deployment,blocked}=state;
 const draft=deployment.rows;
 const change=rows=>state.change({rows,placements:deployment.placements.filter(op=>rows.some(u=>u.id===op.id))});
 const [picker,setPicker]=useState(null);
 const types=normalizeUnitTypes(world.unitTypes),typeDraftChanged=formDiffers(form.unitTypes??[],types);
 const locked=blocked||typeDraftChanged;
 const countries=startingMilitaryCountries(world),flags=useDesignerScenarioFlags(details,true);
 const polityName=code=>countries.find(c=>c.code===code)?.name||code||uiString("Unassigned");
 const [selected,setSelected]=useState(()=>draft[0]?.id??""),[owner,setOwner]=useState("*"),[kind,setKind]=useState("*"),[query,setQuery]=useState(""),[shown,setShown]=useState(WORKSPACE_PAGE_SIZE),[editing,setEditing]=useState(false);
 const chosen=draft.find(u=>u.id===selected)??draft[0]??null;
 const selectedId=chosen?.id??"";
 const owners=[...new Set(draft.map(u=>u.ownerCode||""))].sort((a,b)=>polityName(a).localeCompare(polityName(b)));
 const customCount=new Set(draft.map(u=>findUnitType(types,u.unitType)?.id).filter(Boolean)).size;
 const counts=UNIT_TYPES.map(type=>[type,draft.filter(u=>u.type===type).length]);
 const matching=filterUnitsForWorkspace(draft,{query,owner,kind,unitTypes:types,polityName});
 const visible=pageOf(matching,shown);
 const filterOwner=value=>{setOwner(value);setShown(WORKSPACE_PAGE_SIZE);};
 const filterKind=value=>{setKind(value);setShown(WORKSPACE_PAGE_SIZE);};
 const pick=id=>{setSelected(id);setEditing(false);};
 const update=patch=>{
  if(locked||!selectedId)return;
  const unit=draft.find(u=>u.id===selectedId);
  const next=startingUnitEdit(unit,patch,types,countries);
  if(next.error){state.setMessage(next.error);return;}
  change(draft.map(u=>u.id===selectedId?next.unit:u));
 };
 const finishPlacement=({point,fields})=>{
  if(locked||!picker)return;
  const id=picker.mode==="place"?"unit_"+crypto.randomUUID():picker.id;
  const next=applyDeploymentPlacement(deployment,{...picker,id,point,fields},world);
  if(next.error){state.setMessage(next.error);setPicker(null);return;}
  state.change(next.draft);pick(id);setOwner("*");setKind("*");setQuery("");setShown(WORKSPACE_PAGE_SIZE);setPicker(null);
 };
 const remove=()=>{
  if(locked||!selectedId||!window.confirm(uiString("Remove this starting formation?")))return;
  const next=draft.filter(u=>u.id!==selectedId);change(next);pick(next[0]?.id??"");
 };
 return <div className="oh-military-config oh-deployment-designer">
  <div className="oh-deploy-scroll">
   <div className="oh-deploy-page">
    <header className="oh-war-heading"><div><small>Order of battle</small><h1>Starting deployment</h1><p>Manage the formations physically present when a new campaign begins.</p></div><button type="button" className="oh-ad-primary" disabled={locked} onClick={()=>setPicker({mode:"place"})}>+ Place unit on map →</button></header>
    {typeDraftChanged&&<div className="oh-military-card oh-deploy-warning"><strong>Unsaved custom unit types</strong><p>Save the scenario or discard changes to its unit types before editing deployment or opening its map. Placed formations must reference saved types.</p><button type="button" disabled={blocked} onClick={()=>onTab("types")}>Unit types →</button></div>}
    <div className="oh-war-summary">
     <div><small>Starting units</small><strong data-no-translate>{draft.length}</strong><span>Explicitly positioned</span></div>
     <div><small>Deploying polities</small><strong data-no-translate>{owners.filter(Boolean).length}</strong><span>With placed formations</span></div>
     <div><small>Unit composition</small><strong className="oh-deploy-composition">{counts.filter(([,n])=>n).length?counts.filter(([,n])=>n).map(([type,n])=>n+" "+uiString(BASE_LABELS[type])).join(" · "):uiString("No units")}</strong><span>Native base classes</span></div>
     <div><small>Custom unit types in use</small><strong data-no-translate>{customCount}</strong><span>{customCount?"Distinct custom types":"Standard classes only"}</span></div>
    </div>
    <div className="oh-deploy-grid">
     <aside className="oh-military-card oh-deploy-directory"><header><h2>Deployment directory</h2></header>
      <small className="oh-deploy-kicker">By owner</small>
      <div className="oh-deploy-owner-list"><button type="button" aria-pressed={owner==="*"} onClick={()=>filterOwner("*")}><strong>All polities</strong><span data-no-translate>{draft.length}</span></button>{owners.map(code=><button type="button" key={code} aria-pressed={owner===code} onClick={()=>filterOwner(code)}><PoliticsFlag url={flags(code)}/><span data-no-translate>{polityName(code)}</span><strong data-no-translate>{draft.filter(u=>(u.ownerCode||"")===code).length}</strong></button>)}</div>
      <small className="oh-deploy-kicker">By unit class</small>
      <div className="oh-deploy-owner-list"><button type="button" aria-pressed={kind==="*"} onClick={()=>filterKind("*")}><strong>All classes</strong><span data-no-translate>{draft.length}</span></button>{counts.map(([type,n])=><button type="button" key={type} aria-pressed={kind===type} onClick={()=>filterKind(type)}><span className="oh-deploy-class-symbol" aria-hidden="true" data-no-translate>{BASE_GLYPHS[type]}</span><span>{BASE_LABELS[type]}</span><strong data-no-translate>{n}</strong></button>)}</div>
      <div className="oh-deploy-directory-note"><strong>Showing placed formations only</strong><p>National military capability is configured separately under Forces.</p></div>
     </aside>
     <div className="oh-deploy-centre">
      <section className="oh-military-card oh-deploy-roster"><header><h2>Formation roster</h2><small data-no-translate>{matching.length} / {draft.length}</small></header>
       <input type="search" aria-label="Search formations" placeholder={uiString("Find formation, owner, type or composition.")} value={query} onChange={e=>{setQuery(e.target.value);setShown(WORKSPACE_PAGE_SIZE);}}/>
       <div className="oh-deploy-table-head"><span>Formation</span><span>Owner</span><span>Class</span><span>Strength</span></div>
       <div className="oh-deploy-rows">{visible.map(unit=><button type="button" key={unit.id} className="oh-deploy-row" aria-pressed={selectedId===unit.id} disabled={blocked} onClick={()=>pick(unit.id)}><div className="oh-deploy-row-title"><TypeSymbol unit={unit} types={types}/><div><strong data-no-translate>{titleOf(unit)}</strong><small data-no-translate>{classOf(unit,types)}</small></div></div><span className="oh-deploy-owner" data-no-translate><PoliticsFlag url={flags(unit.ownerCode)}/>{polityName(unit.ownerCode)}</span><span data-no-translate>{BASE_LABELS[unit.type]||unit.type}</span><div className="oh-deploy-row-strength"><strong data-no-translate>{unit.strength??100}%</strong><div className="oh-military-track"><i style={{width:Math.min(100,Math.max(0,unit.strength??100))+"%"}}/></div></div></button>)}</div>
       {!matching.length&&<div className="oh-deploy-empty"><strong>{draft.length?"No matching deployments":"No units placed yet"}</strong><p>{draft.length?"Change the filters to find another formation.":"This scenario has no explicitly positioned units. It does not mean that its polities have no military forces."}</p>{!draft.length&&<button type="button" className="oh-ad-primary" disabled={locked} onClick={()=>setPicker({mode:"place"})}>+ Place unit on map →</button>}</div>}
       <div className="oh-deploy-roster-footer"><small data-no-translate>{visible.length} / {matching.length}</small>{visible.length<matching.length&&<button type="button" onClick={()=>setShown(n=>n+WORKSPACE_PAGE_SIZE)}>Show more</button>}</div>
      </section>
      <section className="oh-military-card"><header><h2>Other sources of military forces</h2></header><div className="oh-deploy-links"><button type="button" disabled={blocked} onClick={()=>onTab("fronts")}><strong>Starting fronts →</strong><small>Forces assembled at campaign start.</small></button><button type="button" disabled={blocked} onClick={()=>onTab("forces")}><strong>National military capabilities →</strong><small>Underlying strength and manpower.</small></button></div></section>
     </div>
     <aside className="oh-deploy-inspector"><header className="oh-politics-pane-header"><strong>Formation inspector</strong></header>{chosen?<FormationInspector key={selectedId} unit={chosen} units={draft} {...{types,countries,flags}} blocked={locked} editing={editing&&!locked} onEdit={()=>setEditing(v=>!v)} update={update} onMap={setPicker} onDelete={remove}/>:<section className="oh-military-card"><p>Select a starting formation to inspect it.</p></section>}</aside>
    </div>
   </div>
  </div>
  {picker&&<Suspense fallback={<div className="oh-deployment-point-loading" role="status">Loading the map.</div>}><DeploymentPointPicker details={details} mode={picker.mode} unit={draft.find(u=>u.id===picker.id)} {...{types,countries,flags}} onDone={finishPlacement} onClose={()=>setPicker(null)}/></Suspense>}
  <StartingMilitarySave state={state} label="Save deployment" description="Existing campaigns remain unaffected."/>
  <DesignerDraftNavigationDialog navigation={state.navigation} blocked={blocked} name={uiString("Starting deployment")} message={state.message||state.error} description="Save your changes before leaving Deployment?"/>
 </div>;
}
