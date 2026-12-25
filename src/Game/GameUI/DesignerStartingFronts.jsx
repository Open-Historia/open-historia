/*! Scenario starting conflict authoring: the fronts a scenario begins with (world.scenarioFronts). */
// The forces engine stands each side's formations on the border where the two sides' ground meets, from the first day
// (runtime/forces/scenarioFronts.js). A side's members are countries or groups; each may be given a count of formations
// of its own (the rest share the side's). Its generals command armies, each named as its author named it (else for the
// front), taken along the front from its northern or western end. A side's deployment form (fronts or swarms) belonged
// to the old battlefields and is not offered; what a scenario saved for it is kept (designerStartingMilitary.js reads
// and writes `forms`). The Workshop's War workspace edits the same fronts on its map (Editor/FrontsTab.jsx).
import React,{useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {blankScenarioFront,MAX_SCENARIO_FRONTS} from "../../runtime/fronts/scenarioFronts.js";
import {MAX_SIDE_MEMBERS,MAX_TROOPS_PER_SIDE,MAX_COMMANDS,BATTLEFIELD_NAME_MAX,GENERAL_NAME_MAX} from "../../runtime/fronts/constants.js";
import {PoliticsFlag,useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import {CountryPicker,AcceptedNumber} from "./DesignerMilitaryControls.jsx";
import {DesignerDraftNavigationDialog} from "./useDesignerDraftNavigation.jsx";
import {useDesignerStartingMilitary} from "./useDesignerStartingMilitary.js";
import {frontMemberChoices,startingFrontsDraft,planStartingFrontSave,peaceTransition} from "./designerStartingMilitary.js";
import {commandsOf,memberCountOf,withCommands,withMemberCount,withoutMember} from "../../Editor/frontsDoc.js";
import "./designerStartingMilitary.css";

const emptyWorld={},emptyFront=blankScenarioFront();
const titleOf=front=>front.name||uiString("Unnamed front");
const countOf=n=>n===0?uiString("Automatic"):String(n);
const stanceLabel=s=>s==="advance"?"Attack":s==="dig in"?"Dig in":"Hold";
const conflictLabel=war=>war?"At war":"Fortified border";
function Card({title,children}){
 return <section className="oh-military-card"><header><h2>{title}</h2></header>{children}</section>;
}
export function StartingMilitarySave({state,label,description}){
 return <footer className="oh-war-command oh-starting-save"><div><strong className={state.dirty?"oh-war-dirty":""}>{state.dirty?"Unsaved changes":"No unsaved changes"}</strong><small>{description}</small>{(state.message||state.dirty&&state.error)&&<small role="alert" className="oh-starting-error">{uiString(state.message||state.error)}</small>}</div><div className="oh-starting-save-actions"><button type="button" disabled={state.blocked||!state.dirty} onClick={state.discard}>Discard</button><button type="button" className="oh-ad-primary" disabled={state.blocked||!state.dirty||Boolean(state.error)} onClick={state.save}>{state.busy?"Saving...":label}</button></div></footer>;
}
function Choices({choices,value,change,disabled,label}){
 return <div className="oh-starting-choices" role="group" aria-label={uiString(label)}>{choices.map(([key,name])=><button type="button" key={key} aria-pressed={key===value} disabled={disabled} onClick={()=>change(key)}>{name}</button>)}</div>;
}
function Side({front,index,update,countries,flags,blocked}){
 const members=front.sides[index],commands=commandsOf(front,index);
 const sideLabel=index===0?"Side A":"Side B",limit=front.war?MAX_SIDE_MEMBERS:1;
 const setAt=(key,value)=>update({[key]:front[key].map((v,i)=>i===index?value:v)});
 const setCommands=rows=>{const next=withCommands(front,index,rows);update({generals:next.generals,armies:next.armies});};
 const changeCommand=(i,patch)=>setCommands(commands.map((row,j)=>j===i?{...row,...patch}:row));
 const moveCommand=(i,delta)=>{
  const next=commands.slice();[next[i],next[i+delta]]=[next[i+delta],next[i]];setCommands(next);
 };
 const nameOf=name=>countries.find(c=>c.code===name)?.name||name;
 return <section className="oh-military-card oh-front-side" data-side={index===0?"a":"b"}>
  <header><h2>{sideLabel}</h2><small data-no-translate>{members.length} / {limit}</small></header>
  <div className="oh-front-members">{members.map(name=><div className="oh-front-member" key={name}><PoliticsFlag url={flags(name)}/><strong data-no-translate>{nameOf(name)}</strong><AcceptedNumber aria-label={uiString("Formations of {{name}}",{name:nameOf(name)})} min={1} max={MAX_TROOPS_PER_SIDE} step={1} value={memberCountOf(front,index,name)||""} placeholder={uiString("Shared")} disabled={blocked} onAccept={raw=>{
    const text=raw.trim();if(text===""){update({counts:withMemberCount(front,index,name,0).counts});return true;}
    const n=Number(text);if(!Number.isInteger(n)||n<1||n>MAX_TROOPS_PER_SIDE)return false;update({counts:withMemberCount(front,index,name,n).counts});return true;
   }}/><button type="button" aria-label={uiString("Remove")+" "+nameOf(name)} disabled={blocked} onClick={()=>{const next=withoutMember(front,index,name);update({sides:next.sides,counts:next.counts});}}>×</button></div>)}</div>
  {members.length<limit&&<CountryPicker label={members.length?"Add allied polity":"Choose a polity"} value="" onChange={name=>setAt("sides",[...members,name])} countries={countries} flags={flags} exclude={front.sides.flat()} allowCustom={false} disabled={blocked}/>}
  <div className="oh-front-side-section"><strong>Initial formations</strong><div className="oh-front-count-edit"><AcceptedNumber aria-label={uiString(sideLabel)+" "+uiString("Initial formations")} min={1} max={MAX_TROOPS_PER_SIDE} step={1} value={front.troops[index]||""} placeholder={uiString("Automatic")} disabled={blocked} onAccept={raw=>{
   if(raw.trim()==="")return false;const n=Number(raw);if(!Number.isInteger(n)||n<1||n>MAX_TROOPS_PER_SIDE)return false;setAt("troops",n);return true;
  }}/><button type="button" aria-pressed={front.troops[index]===0} disabled={blocked} onClick={()=>setAt("troops",0)}>Automatic allocation</button></div><small>{front.troops[index]===0?"As many as it takes to hold its stretch of the border.":"Its own formations nearest the border go first; the rest are raised there."}</small></div>
  <div className="oh-front-side-section"><strong>Initial stance</strong><Choices label="Initial stance" choices={front.war?[["hold","Hold"],["dig in","Dig in"],["advance","Attack"]]:[["hold","Hold"],["dig in","Dig in"]]} value={front.stance[index]} change={value=>setAt("stance",value)} disabled={blocked}/></div>
  <div className="oh-front-side-section"><div className="oh-front-roster-head"><strong>Armies</strong><small data-no-translate>{commands.length} / {MAX_COMMANDS}</small></div>
   <div className="oh-front-generals">{commands.map((command,i)=><div key={i} className="oh-front-general oh-front-army"><small data-no-translate>{i+1}.</small><input aria-label={uiString(sideLabel)+" "+uiString("General")+" "+(i+1)} value={command.general} placeholder={uiString("General")} maxLength={GENERAL_NAME_MAX} disabled={blocked} onChange={e=>changeCommand(i,{general:e.target.value})}/><input aria-label={uiString(sideLabel)+" "+uiString("Army name")+" "+(i+1)} value={command.army} placeholder={front.name||uiString("Army name")} maxLength={BATTLEFIELD_NAME_MAX} disabled={blocked} onChange={e=>changeCommand(i,{army:e.target.value})}/><button type="button" disabled={blocked||i===0} aria-label={uiString("Move up")+" "+(i+1)} onClick={()=>moveCommand(i,-1)}>↑</button><button type="button" disabled={blocked||i===commands.length-1} aria-label={uiString("Move down")+" "+(i+1)} onClick={()=>moveCommand(i,1)}>↓</button><button type="button" disabled={blocked} aria-label={uiString("Remove")+" "+(i+1)} onClick={()=>setCommands(commands.filter((_,j)=>j!==i))}>×</button></div>)}</div>
   <button type="button" title={uiString("The side's formations on the front, taken from its northern or western end, are shared out among its armies in this order")} disabled={blocked||commands.length>=MAX_COMMANDS} onClick={()=>setCommands([...commands,{general:"",army:""}])}>+ Add an army</button>
  </div>
 </section>;
}
function Allocation({front}){
 const [a,b]=front.troops,total=a+b,explicit=a>0&&b>0;
 return <Card title="Opening force allocation"><div className="oh-front-allocation"><div><strong data-side="a" data-no-translate>{countOf(a)}</strong><small>Side A</small></div><small>Formation counts, not military power</small><div><strong data-side="b" data-no-translate>{countOf(b)}</strong><small>Side B</small></div></div>
 {explicit?<div className="oh-front-allocation-bar" aria-label={uiString("Formation comparison")}><i data-side="a" style={{width:100*a/total+"%"}}/><i data-side="b" style={{width:100*b/total+"%"}}/></div>:<div className="oh-front-allocation-bar" data-auto><i data-side="a"/><i data-side="b"/></div>}
 <p>{explicit?<><span data-no-translate>{total}</span> authored formations in total.</>:"At least one side is automatic: as many as it takes to hold its stretch of the border."}</p></Card>;
}
export default function DesignerStartingFronts({details,onDetailsChange,parentBusy,onDomainState,navigationRef,onTab,onMap,onDiplomacy}){
 const world=details?.data?.world??emptyWorld;
 const state=useDesignerStartingMilitary({details,field:"scenarioFronts",read:startingFrontsDraft,plan:planStartingFrontSave,onDetailsChange,parentBusy,onDomainState,navigationRef});
 const {draft,change,blocked}=state;
 const flags=useDesignerScenarioFlags(details,true),countries=frontMemberChoices(world);
 const [selected,setSelected]=useState(0),[filter,setFilter]=useState("all"),[query,setQuery]=useState(""),[editName,setEditName]=useState(false);
 const index=Math.max(0,Math.min(selected,draft.length-1)),hasFront=Boolean(draft[index]),front=draft[index]??emptyFront;
 const update=patch=>{if(hasFront&&!blocked)change(draft.map((row,i)=>i===index?{...row,...patch}:row));};
 const chooseWar=war=>{
  if(!hasFront||war===front.war)return;
  if(war){update({war:true});return;}
  const plan=peaceTransition(front);
  if(plan.error){state.setMessage(plan.error);return;}
  if(plan.confirmation&&!window.confirm(uiString("Changing to a fortified border changes Attack orders to Hold. Continue?")))return;
  const accepted=peaceTransition(front,true);update(accepted.front);
 };
 const create=()=>{if(blocked||draft.length>=MAX_SCENARIO_FRONTS)return;change([...draft,blankScenarioFront()]);setSelected(draft.length);setFilter("all");setQuery("");setEditName(true);};
 const remove=()=>{if(!hasFront||blocked||!window.confirm(uiString("Delete this starting front?")))return;change(draft.filter((_,i)=>i!==index));setSelected(Math.max(0,index-1));setEditName(false);};
 const countWar=draft.filter(f=>f.war).length;
 const rows=draft.map((f,i)=>({f,i})).filter(({f})=>(filter==="all"||f.war===(filter==="war"))&&[f.name,...f.sides.flat()].some(s=>s.toLowerCase().includes(query.trim().toLowerCase())));
 return <div className="oh-military-config oh-starting-fronts">
  <div className="oh-politics-workbench oh-front-workbench">
   <aside className="oh-politics-roster"><header className="oh-politics-pane-header"><strong>Starting fronts</strong><small data-no-translate>{draft.length} / {MAX_SCENARIO_FRONTS}</small></header>
    <button className="oh-ad-primary" type="button" disabled={blocked||draft.length>=MAX_SCENARIO_FRONTS} onClick={create}>+ Create front</button>
    {draft.length>=MAX_SCENARIO_FRONTS&&<small className="oh-war-muted">Scenario front limit reached</small>}
    <input type="search" aria-label="Search fronts" placeholder={uiString("Search...")} value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="oh-starting-filters">{[["all","All",draft.length],["war","At war",countWar],["peace","Border",draft.length-countWar]].map(([key,label,n])=><button type="button" key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label} <span data-no-translate>{n}</span></button>)}</div>
    <div className="oh-politics-roster-scroll">{rows.map(({f,i})=><button key={i} className="oh-politics-roster-row oh-front-directory-row" type="button" aria-pressed={i===index} disabled={blocked} onClick={()=>{setSelected(i);setEditName(false);}}><span><strong data-no-translate>{titleOf(f)}</strong><small data-no-translate>{countOf(f.troops[0])} · {countOf(f.troops[1])}</small></span><i data-peace={!f.war||undefined}>{f.war?"At war":"Border"}</i></button>)}{!rows.length&&<p>{draft.length?"No results.":"No starting fronts yet."}</p>}</div>
   </aside>
   <div className="oh-politics-main oh-front-main">
    {hasFront?<><section className="oh-military-profile-head"><div><small>Starting conflict</small>{editName?<input aria-label="Front name" maxLength={BATTLEFIELD_NAME_MAX} value={front.name} onChange={e=>update({name:e.target.value})} disabled={blocked}/>:<h1 data-no-translate>{titleOf(front)}</h1>}</div><button type="button" disabled={blocked} onClick={()=>setEditName(v=>!v)}>{editName?"Done":"Edit"}</button></section>
    <Card title="Conflict status"><div className="oh-front-status-options">{[[true,"At war","Active hostilities from day one"],[false,"Fortified border","Opposing forces positioned at peace"]].map(([war,label,description])=><button type="button" key={String(war)} aria-pressed={war===front.war} disabled={blocked} onClick={()=>chooseWar(war)}><strong>{label}</strong><small>{description}</small></button>)}</div></Card>
    <Allocation front={front}/>
    <div className="oh-front-sides">{[0,1].map(i=><Side key={index+":"+i} front={front} index={i} {...{update,countries,flags,blocked}}/>)}</div></>:<Card title="No starting fronts yet"><button className="oh-ad-primary" type="button" disabled={blocked} onClick={create}>+ Create front</button></Card>}
   </div>
   <aside className="oh-politics-inspector"><header className="oh-politics-pane-header"><strong>Front inspector</strong></header><div className="oh-politics-inspector-scroll">
    {hasFront&&<Card title="Scenario start"><dl className="oh-unit-facts">{[["Conflict",conflictLabel(front.war)],["Side A stance",stanceLabel(front.stance[0])],["Side B stance",stanceLabel(front.stance[1])]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{uiString(value)}</dd></div>)}</dl></Card>}
    <button type="button" disabled={blocked} onClick={onMap}>Inspect territory in Map Editor →</button><button type="button" disabled={blocked} onClick={()=>onTab("rules")}>Rules →</button><button type="button" disabled={blocked} onClick={onDiplomacy}>Diplomacy →</button>
   </div>{hasFront&&<div className="oh-politics-save"><button className="oh-unit-delete" type="button" disabled={blocked} onClick={remove}>Delete front</button></div>}</aside>
  </div>
  <StartingMilitarySave state={state} label="Save fronts" description="Starting fronts affect new campaigns only."/>
  <DesignerDraftNavigationDialog navigation={state.navigation} blocked={blocked} name={uiString("Starting fronts")} message={state.message||state.error} description="Save your changes before leaving Starting fronts?"/>
 </div>;
}
