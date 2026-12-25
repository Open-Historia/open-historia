/*! The order of battle: the scenario's starting forces as a table by country, linked to the Workshop's map. */
// The same data the Workshop's War workspace places on its Forces tab (world.startingForces: runtime/startingForces.js):
// formations with what they are doing, how deep they are dug in and their army; armies under their generals; fleets at
// sea or in port, on patrol; wings at an airfield or aboard a named carrier. An old list of starting units is moved into
// them as they are opened (designerStartingMilitary.js orderOfBattleOf). Placing and moving are done on the map: a row
// links to it. Exactly as placed: a country with any placed unit of an arm begins with only what was placed for that arm.
import React,{useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {formDiffers} from "../../runtime/editorForm.js";
import {findUnitType,normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {ownerKey} from "../../runtime/startingForces.js";
import {BASE_LABELS,BASE_GLYPHS} from "./ScenarioUnitTypes.jsx";
import {PoliticsFlag,useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import {DesignerDraftNavigationDialog} from "./useDesignerDraftNavigation.jsx";
import {useDesignerStartingMilitary} from "./useDesignerStartingMilitary.js";
import {StartingMilitarySave} from "./DesignerStartingFronts.jsx";
import {startingMilitaryCountries,orderOfBattleSource,orderOfBattleDraft,planOrderOfBattleSave} from "./designerStartingMilitary.js";
import StartingForceFields,{DIG_LABELS,MODE_LABELS} from "../../Editor/StartingForceFields.jsx";
import {placedByCountry,withArmyPatch,withNewArmy,withPlacedPatch,withoutPlaced} from "../../Editor/startingForcesDoc.js";
import "./designerStartingMilitary.css";

const emptyWorld={};
const TABS=[["formations","Formations"],["fleets","Fleets"],["wings","Wings"],["armies","Armies"]];
const ARM_OF={formations:"formation",fleets:"fleet",wings:"wing"};
const GLYPH_OF={fleets:BASE_GLYPHS.naval,wings:BASE_GLYPHS.air};
const titleOf=row=>row.name||uiString("Unnamed");
export default function DesignerDeployment({details,form,onDetailsChange,parentBusy,onDomainState,navigationRef,onTab,onMap}){
 const world=details?.data?.world??emptyWorld;
 const state=useDesignerStartingMilitary({details,field:"startingForces",sourceOf:orderOfBattleSource,read:orderOfBattleDraft,plan:planOrderOfBattleSave,onDetailsChange,parentBusy,onDomainState,navigationRef});
 const {draft:forces,blocked}=state;
 const types=normalizeUnitTypes(world.unitTypes),typeDraftChanged=formDiffers(form.unitTypes??[],types);
 const locked=blocked||typeDraftChanged;
 const countries=startingMilitaryCountries(world),flags=useDesignerScenarioFlags(details,true);
 const polities=countries.map(c=>({key:c.code,name:c.name}));
 const polityName=code=>countries.find(c=>ownerKey(c.code)===ownerKey(code))?.name||code||uiString("No owner yet");
 const [tab,setTab]=useState("formations"),[owner,setOwner]=useState("*"),[query,setQuery]=useState(""),[selected,setSelected]=useState("");
 const byCountry=placedByCountry(forces);
 const typeName=row=>findUnitType(types,row.unitType)?.name||"";
 const armyName=id=>forces.armies.find(a=>a.id===id)?.name||uiString("Unnamed army");
 const fleetName=id=>forces.fleets.find(f=>f.id===id)?.name||uiString("Unnamed fleet");
 const kindOf=row=>typeName(row)||(tab==="formations"?uiString(BASE_LABELS[row.kind]||"Infantry"):tab==="fleets"?uiString(BASE_LABELS.naval):uiString(BASE_LABELS.air));
 const doing=row=>tab==="formations"?[row.mode&&row.mode!=="ease"?uiString(MODE_LABELS[row.mode]):"",Number(row.works)>0?uiString(DIG_LABELS[Math.round(Number(row.works))]):"",row.army?armyName(row.army):""].filter(Boolean).join(" · ")
  :tab==="fleets"?uiString(row.at==="port"?"In port":row.patrol?"On patrol":"At sea"):row.carrier?fleetName(row.carrier):uiString("At the nearest airfield");
 const mine=row=>owner==="*"||ownerKey(row.owner)===ownerKey(owner);
 const words=query.trim().toLowerCase();
 const rows=(forces[tab]??[]).filter(row=>mine(row)&&(!words||[row.name,row.general,typeName(row),polityName(row.owner)].some(t=>String(t||"").toLowerCase().includes(words))));
 const chosen=tab!=="armies"?forces[tab].find(r=>r.id===selected)??null:null;
 const change=next=>state.change(next);
 const remove=id=>{if(!locked&&window.confirm(uiString("Remove this from the order of battle?"))){change(withoutPlaced(forces,id));setSelected("");}};
 const newArmy=(ownerCode,formationId="")=>{
  if(locked||!ownerCode||ownerCode==="*")return;
  const taken=new Set([...forces.armies,...forces.formations,...forces.fleets,...forces.wings].map(r=>r.id));
  let id="army_"+crypto.randomUUID();while(taken.has(id))id="army_"+crypto.randomUUID();
  const [next]=withNewArmy(forces,{id,owner:ownerCode,name:uiString("{{country}} Army",{country:polityName(ownerCode)})});
  change(formationId?withPlacedPatch(next,formationId,{army:id}):next);
 };
 const inArmy=id=>forces.formations.filter(f=>f.army===id).length;
 return <div className="oh-military-config oh-deployment-designer">
  <div className="oh-deploy-scroll">
   <div className="oh-deploy-page">
    <header className="oh-war-heading"><div><h1>Order of battle</h1></div><button type="button" className="oh-ad-primary" title={uiString("Exactly as placed: a country with any placed unit of an arm begins with only what was placed for that arm.")} disabled={locked} onClick={()=>onMap({mode:"place"})}>Place on the map →</button></header>
    {typeDraftChanged&&<div className="oh-military-card oh-deploy-warning"><strong>Unsaved custom unit types</strong><p>Save the scenario or discard changes to its unit types before editing the order of battle or opening its map.</p><button type="button" disabled={blocked} onClick={()=>onTab("types")}>Unit types →</button></div>}
    <div className="oh-war-summary">
     <div><small>Formations</small><strong data-no-translate>{forces.formations.length}</strong></div>
     <div><small>Armies</small><strong data-no-translate>{forces.armies.length}</strong></div>
     <div><small>Fleets</small><strong data-no-translate>{forces.fleets.length}</strong></div>
     <div><small>Wings</small><strong data-no-translate>{forces.wings.length}</strong></div>
    </div>
    <div className="oh-deploy-grid">
     <aside className="oh-military-card oh-deploy-directory"><header><h2>By country</h2></header>
      <div className="oh-deploy-owner-list"><button type="button" aria-pressed={owner==="*"} onClick={()=>setOwner("*")}><strong>All countries</strong></button>{byCountry.map(row=><button type="button" key={row.owner} aria-pressed={ownerKey(owner)===ownerKey(row.owner)} onClick={()=>setOwner(row.owner)}><PoliticsFlag url={flags(row.owner)}/><span data-no-translate>{polityName(row.owner)}</span><strong data-no-translate>{row.formations+row.fleets+row.wings}</strong></button>)}</div>
     </aside>
     <div className="oh-deploy-centre">
      <section className="oh-military-card oh-deploy-roster">
       <div className="oh-starting-filters" role="tablist" aria-label={uiString("Order of battle")}>{TABS.map(([key,label])=><button type="button" role="tab" key={key} aria-selected={tab===key} aria-pressed={tab===key} onClick={()=>{setTab(key);setSelected("");}}>{label} <span data-no-translate>{forces[key].length}</span></button>)}</div>
       <input type="search" aria-label="Search the order of battle" placeholder={uiString("Find by name, country or type…")} value={query} onChange={e=>setQuery(e.target.value)}/>
       {tab==="armies"?<>
        <div className="oh-deploy-table-head"><span>Army</span><span>Country</span><span>General</span><span>Formations</span></div>
        <div className="oh-deploy-rows">{rows.map(army=><div key={army.id} className="oh-deploy-row">
         <input aria-label="Army name" value={army.name} placeholder={uiString("Army name")} disabled={locked} onChange={e=>change(withArmyPatch(forces,army.id,{name:e.target.value}))}/>
         <span className="oh-deploy-owner" data-no-translate><PoliticsFlag url={flags(army.owner)}/>{polityName(army.owner)}</span>
         <input aria-label="General" value={army.general} placeholder={uiString("General")} disabled={locked} onChange={e=>change(withArmyPatch(forces,army.id,{general:e.target.value}))}/>
         <span data-no-translate>{inArmy(army.id)} <button type="button" aria-label={uiString("Remove")} disabled={locked} onClick={()=>remove(army.id)}>×</button></span>
        </div>)}</div>
        <button type="button" disabled={locked||owner==="*"} title={owner==="*"?uiString("Pick a country first"):undefined} onClick={()=>newArmy(owner)}>+ New army</button>
       </>:<>
        <div className="oh-deploy-table-head"><span>Name</span><span>Country</span><span>Type</span><span>Strength</span></div>
        <div className="oh-deploy-rows">{rows.map(row=><button type="button" key={row.id} className="oh-deploy-row" aria-pressed={selected===row.id} disabled={blocked} onClick={()=>setSelected(row.id)}>
         <div className="oh-deploy-row-title"><span className="oh-unit-symbol" aria-hidden="true" data-no-translate>{findUnitType(types,row.unitType)?.icon||GLYPH_OF[tab]||BASE_GLYPHS[row.kind]||"◇"}</span><div><strong data-no-translate>{titleOf(row)}</strong><small data-no-translate>{doing(row)}</small></div></div>
         <span className="oh-deploy-owner" data-no-translate><PoliticsFlag url={flags(row.owner)}/>{polityName(row.owner)}</span>
         <span data-no-translate>{kindOf(row)}</span>
         <div className="oh-deploy-row-strength"><strong data-no-translate>{row.strength??100}%</strong><div className="oh-military-track"><i style={{width:Math.min(100,Math.max(0,row.strength??100))+"%"}}/></div></div>
        </button>)}</div>
       </>}
       {!rows.length&&<div className="oh-deploy-empty"><strong>{(forces[tab]??[]).length?"Nothing matches.":"Nothing placed yet"}</strong>{!(forces[tab]??[]).length&&tab!=="armies"&&<button type="button" className="oh-ad-primary" disabled={locked} onClick={()=>onMap({mode:"place"})}>Place on the map →</button>}</div>}
      </section>
      <section className="oh-military-card"><header><h2>Other sources of military forces</h2></header><div className="oh-deploy-links"><button type="button" disabled={blocked} onClick={()=>onTab("fronts")}><strong>Fronts →</strong><small>Formations stood on a border on day one.</small></button><button type="button" disabled={blocked} onClick={()=>onTab("forces")}><strong>Countries →</strong><small>The figures each country's own forces are raised by.</small></button></div></section>
     </div>
     <aside className="oh-deploy-inspector"><header className="oh-politics-pane-header"><strong>Inspector</strong></header>{chosen?<section className="oh-military-card">
      <StartingForceFields key={chosen.id} arm={ARM_OF[tab]} row={chosen} forces={forces} polities={polities} unitTypes={types} onPatch={patch=>!locked&&change(withPlacedPatch(forces,chosen.id,patch))} onNewArmy={row=>newArmy(row.owner,row.id)}/>
      <button type="button" disabled={locked} onClick={()=>onMap({mode:"locate",id:chosen.id})}>Locate on the map →</button>
      <button type="button" disabled={locked} onClick={()=>onMap({mode:"move",id:chosen.id})}>Move on the map →</button>
      <button type="button" className="oh-unit-delete" disabled={locked} onClick={()=>remove(chosen.id)}>Remove</button>
     </section>:<section className="oh-military-card"><p>Pick a row to edit it.</p></section>}</aside>
    </div>
   </div>
  </div>
  <StartingMilitarySave state={state} label="Save order of battle" description="Existing campaigns remain unaffected."/>
  <DesignerDraftNavigationDialog navigation={state.navigation} blocked={blocked} name={uiString("Order of battle")} message={state.message||state.error} description="Save your changes before leaving the order of battle?"/>
 </div>;
}
