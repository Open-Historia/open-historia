/*! Advanced Designer Political World presentation. The parent owns the draft and all writes. */
import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import {reviewAttention} from "./politicalReviewNavigation.js";
import { PoliticsFlag, PoliticsSections } from "./DesignerPoliticsPrimitives.jsx";
import { POLITICAL_REGIME_CHARACTERS, POLITICAL_REPRESENTATIONS, POLITICAL_SYSTEM_TYPES } from "../../runtime/politicalActors.js";
import { POLITICAL_TRAIT_REGISTRY } from "../../runtime/politicalTraitRegistry.js";
import { IDEOLOGIES, PARTY_ROLE_LABELS } from "../../runtime/politics.js";
import { DossierField, InlineValue, ListEntries, PartyColour, PercentControl, known, show } from "./DesignerPoliticalControls.jsx";
import DesignerPoliticalPerceptions from "./DesignerPoliticalPerceptions.jsx";
import PoliticalElectionAuthoring from "./PoliticalElectionAuthoring.jsx";
import { politicalSeatDiagram, politicalPartyDisplayColour as colour } from "./designerPoliticalSeatDiagram.js";
import {POLITICAL_PRESSURE_AXES} from "../../runtime/politicalIssueRegistry.js";
import "./designerPoliticalProfile.css";
import "./designerPoliticalDraftReview.css";

const ReviewContext=React.createContext(null);
const attention=(review,anchor=null,field=null)=>Boolean(review&&reviewAttention(review.groups,review.section,anchor,review.entityId??null,field));
const reviewAttrs=(review,anchor,field=null)=>({
  "data-review-anchor":anchor||undefined,
  "data-review-field":field||undefined,
  "data-review-needed":attention(review,anchor,field)||undefined
});
const sections = [["government","Government"],["parties","Political parties"],["blocs","Power blocs"],["strategy","Strategic outlook"],["traits","Political traits"],["perceptions","Perceptions"],["advanced","Advanced details"]];
const human = v => String(v ?? "").replace(/_/g," ").replace(/\b\w/g,c=>c.toUpperCase());
const partyRole = p => p.ruling ? "governing" : p.coalition ? "coalition" : p.role || "opposition";
const pct = v => known(v) && Number.isFinite(Number(v)) && Number(v)>=0 && Number(v)<=100 ? Number(v) : null;
const leadership = [["Head of state","headOfState"],["Head of government","headOfGovernment"],["Operative political leader","politicalLeader"]];
const system = [["Government form","governmentForm","prose"],["Government ideology","governmentIdeology","prose"],["Political system type","politicalSystemType","suggest"],["Public system label","politicalSystemLabel","prose"],["Government status","governmentStatus"]];
const legislative = [["Legislature","legislature"],["Legislature seats","legislatureSeats","integer"],["Coalition / cabinet name","coalitionName"],["Vacant seats","legislatureVacancies","integer"],["Independent seats not represented by parties","legislatureIndependentSeats","integer"]];
const identityFields = [["Name","name"],["Short name","shortName"],["Native name","nameNative"],["Native abbreviation","shortNameNative"],["Founded","founded","date"]];
const outlook = [["Goals","goalsText","Immediate objectives","◎"],["Fears","fearsText","Perceived threats","◇"],["Ambitions","ambitionsText","Long-term aspirations","↗"],["Domestic pressure notes","domesticPressuresText","Internal constraints","≋"]];
const asOptions=values=>values.map(v=>[v,human(v)]);
function valueProps(spec,record,change,editing){
  const [label,key,kind,options]=spec;
  return {label,value:record[key],onChange:v=>change(key,v),editing:editing&&!record._reviewLocked?.includes(key),kind,options};
}
function DossierFacts({specs,record,change,editing}){
  const review=useContext(ReviewContext);
  return <dl className="oh-pwp-facts oh-pwp-inline-facts">{specs.map(spec=><div key={spec[1]} {...reviewAttrs(review,null,spec[1])}><dt>{spec[0]}</dt><dd><InlineValue {...valueProps(spec,record,change,editing)} display={spec[2]==="select"||spec[2]==="suggest"?human(record[spec[1]])||undefined:undefined}/></dd></div>)}</dl>;
}
function Card({title,action,children,className="",reviewAnchor=null}) {
  const review=useContext(ReviewContext);
  return <section className={"oh-pwp-card "+className} {...(reviewAnchor?reviewAttrs(review,reviewAnchor):{})} tabIndex={review&&reviewAnchor?-1:undefined}><header><h3>{title}{reviewAnchor&&attention(review,reviewAnchor)&&<span className="oh-pwp-review-marker">Needs review</span>}</h3>{action&&<div className="oh-pwp-card-actions">{action}</div>}</header>{children}</section>;
}
function EditCard({title,children,className="",reviewAnchor=null}) {
  const [open,setOpen]=useState(false);
  return <Card title={title} className={className} reviewAnchor={reviewAnchor} action={<button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?"Done":"Edit"}</button>}>{children(open)}</Card>;
}
function Facts({items}) {
  return <dl className="oh-pwp-facts">{items.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{show(v)}</dd></div>)}</dl>;
}
function ProfileHeader({draft,label,flag,configured,review}){
  const systemLabel=draft.governmentForm||(review?human(draft.politicalSystemType):"");
  const status=String(draft.governmentStatus??"").trim();
  const facts=[...(review&&status.length>48?[]:[["Government",human(status)]]),["Representation",human(draft.politicalRepresentation)]];
  return <header className="oh-pwp-hero"><div className="oh-pwp-hero-main"><PoliticsFlag url={flag} large/><div><small>{review?"Detached political review":"Political profile"}</small><h1>{label}</h1><p>{[systemLabel,human(draft.regimeCharacter)].filter(Boolean).join(" \u00b7 ")||"Starting political facts"}</p></div><span className="oh-pwp-state">{review?.label||(configured?"Configured":"New profile")}</span></div><Facts items={facts}/></header>;
}
function SeatSummary({draft,composition,diagram=false,editing=false,edit}) {
  const total=composition.totalSeats;
  const rows=draft.parties??[];
  const review=useContext(ReviewContext);
  const valid=!composition.error&&total>0&&composition.unlistedSeats>=0;
  const excess=review&&!composition.error&&total>0?Math.max(0,-composition.unlistedSeats):0;
  const assigned=composition.assignedSeats;
  const governingRows=rows.filter(p=>["governing","coalition"].includes(partyRole(p)));
  const governing=governingRows.length&&governingRows.every(p=>known(p.seats))?governingRows.reduce((sum,p)=>sum+Number(p.seats),0):null;
  const dots=diagram?politicalSeatDiagram(rows,composition):null;
  return <div className="oh-pwp-seats" data-diagram={Boolean(dots)}>
    {dots&&<svg className="oh-pwp-parliament" viewBox="0 0 320 166" role="img" aria-label={assigned+" recorded assigned seats of "+total}><g>{dots.map((dot,i)=><circle key={i} cx={dot.x} cy={dot.y} r={Math.min(5,160/Math.sqrt(total)/3)} fill={dot.partyIndex===null?(dot.seatKind==="vacant"?"var(--oh-grey-raised)":dot.seatKind==="independent"?"var(--oh-grey-muted)":"var(--oh-grey-border-strong)"):colour(rows[dot.partyIndex])}/>)}</g><text x="160" y="148" textAnchor="middle" fill="var(--oh-grey-text)" fontSize="19" fontWeight="800">{total}</text><text x="160" y="160" textAnchor="middle" fill="var(--oh-grey-muted)" fontSize="9">Seats</text></svg>}
    <div className="oh-pwp-seat-title"><div><small>{editing?<InlineValue {...valueProps(legislative[0],draft,edit,true)}/>:show(draft.legislature)}</small><strong>{editing?<InlineValue {...valueProps(legislative[1],draft,edit,true)}/>:known(total)?total:"—"} <span>seats</span></strong></div><div><small>Assigned seats</small><strong>{known(assigned)&&rows.some(p=>known(p.seats))?assigned:"—"}</strong></div><div><small>{excess>0?"Proposed governing / coalition seats":"Governing / coalition seats"}</small><strong>{(valid||excess>0)&&governing!==null&&Number.isFinite(governing)?governing:"—"}</strong></div></div>
    {composition.error?<p role="alert">{composition.error}</p>:valid?<><div className="oh-pwp-seat-strip" aria-label={assigned+" assigned seats of "+total}>{rows.filter(p=>known(p.seats)&&Number(p.seats)>0).map(p=><span key={p._editorKey} title={p.name+": "+p.seats} style={{flex:Number(p.seats),background:colour(p)}}/>)}{composition.independentSeats>0&&<span title="Independent seats not represented by parties" style={{flex:composition.independentSeats,background:"var(--oh-grey-muted)"}}/>}{composition.vacantSeats>0&&<span title="Vacant seats" style={{flex:composition.vacantSeats,background:"var(--oh-grey-raised)"}}/>}{composition.unlistedSeats>0&&<span title="Unlisted or unassigned" style={{flex:composition.unlistedSeats,background:"var(--oh-grey-border-strong)"}}/>}</div><small>{composition.unlistedSeats} unaccounted · {rows.length} political entities</small></>:excess>0?<><div className="oh-pwp-seat-strip" role="img" aria-label={`${total} capacity, ${excess} excess seats`}><span style={{flex:total,background:"var(--oh-grey-border-strong)"}}/><span style={{flex:excess,minWidth:4,background:"var(--oh-danger,#b85a64)"}}/></div><p className="oh-pwp-review-errors" role="alert">Proposed allocations exceed capacity by {excess} seats. Correct the allocations before saving.</p></>:<p>Legislature composition is not available.</p>}
    {rows.some(p=>p._reviewDisplayColour)&&<small className="oh-pwp-preview-colours">Preview colours for parties without a set colour.</small>}
    {rows.some(p=>known(p.supportPercent))&&!composition.error&&(!draft.politicalRepresentation||draft.politicalRepresentation==="electoral")&&composition.mappedSupport<=100&&<small>Named party support: {composition.mappedSupport}% · remaining not individually mapped: {composition.otherSupport}%</small>}
  </div>;
}
function ReviewReferences({draft,edit}){
  const [query,setQuery]=useState("");
  const parties=draft.parties??[];
  const matches=parties.filter(p=>[p.name,p.shortName].some(v=>String(v??"").toLowerCase().includes(query.trim().toLowerCase())));
  return <EditCard title="Governing references" reviewAnchor="references">{editing=><>
    <dl className="oh-pwp-facts oh-pwp-reference-summary">{[["_reviewRulingIds","rulingPartyIds","Ruling parties"],["_reviewCoalitionIds","coalitionPartyIds","Coalition parties"]].map(([field,canonical,label])=>{
      const ids=draft[field]||[],pending=draft._reviewPending?.[canonical]||[];
      return <div key={field}><dt>{label}</dt><dd>
        <div className="oh-pwp-reference-chips">{ids.length?ids.map(id=>{
          const p=parties.find(e=>e.id===id);
          return <span key={id} title={p?.name||id} data-no-translate><i style={{background:p?colour(p):"var(--oh-grey-muted)"}}/>{p?.shortName||p?.name||id}</span>;
        }):<span className="oh-pwp-reference-unset">Not set</span>}</div>
        {pending.length>0&&<small className="oh-pwp-reference-pending" data-no-translate>{pending.join(", ")}</small>}
      </dd></div>;
    })}</dl>
    {editing&&<div className="oh-pwp-reference-edit">
      <input type="search" aria-label="Search parties" placeholder="Search..." value={query} onChange={e=>setQuery(e.target.value)}/>
      <div className="oh-pwp-pair">{[["_reviewRulingIds","rulingPartyIds","Ruling parties"],["_reviewCoalitionIds","coalitionPartyIds","Coalition parties"]].map(([field,canonical,label])=>{
        const ids=draft[field]||[],locked=draft._reviewLocked?.includes(field);
        return <div key={field} className="oh-pwp-reference-picker">
          <div className="oh-pwp-reference-title"><strong>{label}</strong><small data-no-translate>{ids.length}</small></div>
          <div className="oh-pwp-reference-options">{matches.map(p=><label key={p._editorKey} data-selected={ids.includes(p.id)||undefined}>
            <span className="oh-pwp-entity-mark" style={{borderColor:colour(p)}} data-no-translate>{p.shortName||String(p.name||"?").slice(0,3)}</span>
            <span data-no-translate>{p.name||p.id}</span>
            <input type="checkbox" checked={ids.includes(p.id)} disabled={locked||!p.id} onChange={e=>edit(field,e.target.checked?[...ids,p.id]:ids.filter(k=>k!==p.id))}/>
          </label>)}{!matches.length&&<small>No matching political entities.</small>}</div>
          {!locked&&draft._reviewPending?.[canonical]?.length>0&&<button type="button" disabled={Boolean(draft[field+"Confirmed"])} onClick={()=>edit(field+"Confirmed",true)}>Confirm governing references</button>}
        </div>;
      })}</div>
    </div>}
  </>}</EditCard>;
}
function Government({draft,edit,composition,onSection}) {
  const systemSpecs=[...system.slice(1).map(spec=>spec[1]==="politicalSystemType"?[...spec,asOptions(POLITICAL_SYSTEM_TYPES)]:spec),
    ["Representation model","politicalRepresentation","select",asOptions(Object.values(POLITICAL_REPRESENTATIONS))],
    ["Regime character","regimeCharacter","select",asOptions(POLITICAL_REGIME_CHARACTERS)]];
  return <div className="oh-pwp-stack">
    <EditCard title="Executive leadership" reviewAnchor="leadership">{editing=><div className="oh-pwp-leadership">{leadership.map(spec=><div key={spec[1]}><small>{spec[0]}</small><strong><InlineValue {...valueProps(spec,draft,edit,editing)}/></strong></div>)}</div>}</EditCard>
    <div className="oh-pwp-pair">
      <EditCard title="Political system" reviewAnchor="system">{editing=><><div className="oh-pwp-emphasis"><InlineValue {...valueProps(system[0],draft,edit,editing)}/></div><DossierFacts specs={systemSpecs} record={draft} change={edit} editing={editing}/></>}</EditCard>
      <EditCard title="Legislative authority" reviewAnchor="legislature">{editing=><><SeatSummary {...{draft,composition,editing,edit}}/><DossierFacts specs={legislative.slice(2)} record={draft} change={edit} editing={editing}/><PoliticalElectionAuthoring {...{draft,edit}} editing={editing&&!draft._reviewLocked?.includes("nextElectionSchedule")}/><button type="button" onClick={()=>onSection("parties")}>Manage political parties →</button></>}</EditCard>
    </div>
    <Card title="Political conditions"><div className="oh-pwp-pair"><PercentControl label="Government approval / 100" editing={!draft._reviewLocked?.includes("approval")} value={draft.approval} onChange={v=>edit("approval",v)}/><PercentControl label="Political stability / 100" editing={!draft._reviewLocked?.includes("politicalStability")} value={draft.politicalStability} onChange={v=>edit("politicalStability",v)}/></div></Card>
    {draft._reviewPending&&<ReviewReferences {...{draft,edit}}/>}
    <EditCard title="Political-system notes">{editing=>editing&&!draft._reviewLocked?.includes("politicalSystemNotes")?<InlineValue label="Political-system notes" kind="prose" value={draft.politicalSystemNotes} onChange={v=>edit("politicalSystemNotes",v)}/>:<p className="oh-pwp-prose" data-no-translate={known(draft.politicalSystemNotes)?true:undefined}>{show(draft.politicalSystemNotes)}</p>}</EditCard>
  </div>;
}
function ReviewIssueFields({record,update}){
  const [newIssue,setNewIssue]=useState("");
  const issues=record._reviewIssues||{};
  const keys=[...new Set([...Object.keys(issues),...(newIssue?[newIssue]:[])])];
  return <Card title="Issue positions" reviewAnchor="issues"><div className="oh-pw-review-issue-grid">
    <strong>Issue</strong><small>Position</small><small>Sensitivity</small><small>Strain response</small>
    {keys.map(key=><React.Fragment key={key}><span data-no-translate>{human(key)}</span>{["position","sensitivity","strainResponse"].map(field=><input key={field} type="number" aria-label={human(key)+" "+human(field)} min={field==="sensitivity"?0:-100} max="100" step=".1" value={issues[key]?.[field]??""} disabled={Object.hasOwn(record._reviewIssueLocks?.[key]||{},field)} onChange={e=>{const next=structuredClone(issues);const row=next[key]||={};if(e.target.value==="")delete row[field];else row[field]=Number(e.target.value);if(!Object.keys(row).length)delete next[key];update("_reviewIssues",next);}}/>)}</React.Fragment>)}
  </div><select aria-label="Add issue" value={newIssue} onChange={e=>setNewIssue(e.target.value)}><option value="">Select issue</option>{Object.keys(POLITICAL_PRESSURE_AXES).filter(k=>!keys.includes(k)||k===newIssue).map(k=><option key={k} value={k}>{human(k)}</option>)}</select></Card>;
}
function EntityEditor({record,index,party,change,remove,close}) {
  const update=(k,v)=>change(index,k,v);
  const editorRef=useRef(null);
  const parentReview=useContext(ReviewContext);
  const review=parentReview?{...parentReview,entityId:record._sourceId||record.id}:null;
  const jumped=Boolean(review?.jump?.entityId&&(record._sourceId||record.id)===review.jump.entityId);
  useEffect(()=>{if(!jumped)editorRef.current?.scrollIntoView({block:"start"});},[record._editorKey,jumped]);
  const field=(spec)=>attention(review,null,spec[1])?<div key={spec[1]} tabIndex={-1} {...reviewAttrs(review,null,spec[1])}><DossierField {...valueProps(spec,record,update,true)}/></div>:<DossierField key={spec[1]} {...valueProps(spec,record,update,true)}/>;
  return <ReviewContext.Provider value={review}><div ref={editorRef} className="oh-pwp-entity-dossier">
    <Card title={record.name||"Political entity"} className="oh-pwp-entity-dossier-head" action={<button type="button" onClick={close}>Done</button>}>
      <div className="oh-pwp-entity-identity">
        <div className="oh-pwp-entity-logo" style={party?{borderColor:colour(record)}:undefined} data-no-translate>{record.shortName||String(record.name||"?").slice(0,3)}</div>
        <div className="oh-pwp-entity-name">{field(["Name","name"])}{field(["Short name","shortName"])}</div>
        {party?record._reviewLocked?.includes("color")?field(["Party colour (hex)","color"]):<PartyColour value={record.color} onChange={v=>update("color",v)}/>:field(["Kind","kind"])}
      </div>
      <div className="oh-pwp-entity-minor">{party?identityFields.slice(2).map(field):field(["Status","status"])}</div>
    </Card>
    <div className="oh-pwp-pair">
      <Card title="Political identity" reviewAnchor="identity"><div className="oh-pwp-stack">{field(["Leader","leader"])}{field(["Ideology","ideology","prose"])}{party&&<>{field(["Ideology family","ideologyFamily","select",IDEOLOGIES.map(({id,name})=>[id,name])])}{field(["Political position","politicalPosition"])}<DossierField label="Party role" editing={!record._reviewLocked?.includes("role")} kind="select" value={partyRole(record)} onChange={v=>update("role",v)} options={Object.entries(PARTY_ROLE_LABELS)} allowEmpty={false}/></>}</div></Card>
      <Card title="Representation and influence" reviewAnchor="influence">{party&&<><div className="oh-pwp-seat-editor">{field(["Seats held","seats","integer"])}</div><div {...reviewAttrs(review,null,"supportPercent")} tabIndex={attention(review,null,"supportPercent")?-1:undefined}><PercentControl label="Support (%)" editing={!record._reviewLocked?.includes("supportPercent")} unit="%" value={record.supportPercent} onChange={v=>update("supportPercent",v)}/></div></>}<div {...reviewAttrs(review,null,"influencePercent")} tabIndex={attention(review,null,"influencePercent")?-1:undefined}><PercentControl label="Influence (%)" editing={!record._reviewLocked?.includes("influencePercent")} unit="%" value={record.influencePercent} onChange={v=>update("influencePercent",v)}/></div><div className="oh-pwp-stack">{field(["Influence label","influenceLabel"])}<small>Optional qualitative assessment when numeric influence is unknown. Examples: Strong, Moderate, Weak.</small></div></Card>
    </div>
    <Card title="Public description" reviewAnchor="public-description"><InlineValue label="Public description" editing={!record._reviewLocked?.includes("publicDescription")} kind="prose" value={record.publicDescription} onChange={v=>update("publicDescription",v)}/></Card>
    <div className="oh-pwp-pair"><Card title="Public priorities" reviewAnchor="priorities"><ListEntries label="Public priorities" value={record.publicPrioritiesText} onChange={v=>update("publicPrioritiesText",v)} editing={!record._reviewLocked?.includes("publicPrioritiesText")} limit={16} icon="◎"/></Card><Card title="Foreign-policy outlook" reviewAnchor="foreign-policy"><ListEntries label="Foreign-policy outlook" value={record.publicForeignPolicyText} onChange={v=>update("publicForeignPolicyText",v)} editing={!record._reviewLocked?.includes("publicForeignPolicyText")} limit={16} icon="↗"/></Card></div>
    {record._reviewIssues&&<><ReviewIssueFields {...{record,update}}/><EditCard title="Additional political context" reviewAnchor="additional-context">{editing=><div className="oh-pwp-stack">{[["Aliases","_reviewAliases"],["Goals","_reviewGoals"],["Internal strategy","_reviewInternalStrategy"],["Internal pressure","_reviewInternalPressure"],["Private goal","_reviewPrivateGoal"]].map(([label,key])=><DossierField key={key} label={label} kind="prose" value={record[key]} editing={editing&&!record._reviewLocked?.includes(key)} onChange={v=>update(key,v)}/>)}</div>}</EditCard></>}
    <div className="oh-pwp-entity-footer"><details className="oh-pwp-identity"><summary>Advanced identity</summary>{field([party?"Stable party ID":"Stable bloc ID","id"])}</details><button type="button" className="oh-pwp-danger" disabled={record._reviewCanRemove===false} onClick={()=>{remove(index);close();}}>{party?"Remove political entity":"Remove power bloc"}</button></div>
  </div></ReviewContext.Provider>;
}
function Entities({party,draft,composition,change,add,remove}) {
  const rows=party?draft.parties??[]:draft.powerBlocs??[];
  const [query,setQuery]=useState("");
  const review=useContext(ReviewContext);
  const [selected,setSelected]=useState(()=>rows.find(r=>(r._sourceId||r.id)===review?.jump?.entityId)?._editorKey??null);
  const index=rows.findIndex(r=>r._editorKey===selected);
  const filtered=rows.map((r,i)=>({r,i})).filter(({r})=>[r.name,r.shortName,r.leader,r.ideology].some(v=>String(v??"").toLowerCase().includes(query.toLowerCase())));
  return <div className="oh-pwp-stack">
    <div className="oh-pwp-heading"><h2>{party?"Political parties":"Power blocs & non-party actors"}</h2><button type="button" disabled={draft._reviewCanAdd===false} onClick={()=>{setQuery("");setSelected(add());}}>{party?"+ Add political entity":"+ Add power bloc"}</button></div>
    {party?<Card title={composition.totalSeats>0?"Parliamentary composition":"Legislative representation"} reviewAnchor="landscape"><SeatSummary {...{draft,composition}} diagram/></Card>:<Card title="Influence landscape" reviewAnchor="landscape"><p>Influence is recorded independently for each bloc, not as shares of a single total.</p><div className="oh-pwp-influence">{rows.map((r,i)=><div key={r._editorKey}><button type="button" onClick={()=>setSelected(old=>old===r._editorKey?null:r._editorKey)}>{r.name||"Power bloc "+(i+1)}</button><small>{show(r.influencePercent)}{known(r.influencePercent)?"%":""}</small><span>{pct(r.influencePercent)!==null&&<i style={{width:pct(r.influencePercent)+"%"}}/>}</span></div>)}</div></Card>}
    <Card title={party?"Political entities":"Bloc directory"} reviewAnchor="directory" action={<input aria-label={party?"Search parties":"Search power blocs"} placeholder="Search..." value={query} onChange={e=>setQuery(e.target.value)}/>}>
      <div className="oh-pwp-directory">{filtered.map(({r,i})=><button type="button" key={r._editorKey} aria-pressed={selected===r._editorKey} aria-expanded={selected===r._editorKey} data-review-needed={Boolean(review&&reviewAttention(review.groups,review.section,null,r._sourceId||r.id))||undefined} onClick={()=>setSelected(old=>old===r._editorKey?null:r._editorKey)}><span className="oh-pwp-entity-mark" style={party?{borderColor:colour(r)}:undefined}>{r.shortName||String(r.name||"?").slice(0,2)}</span><span><strong>{r.name||"Political entity "+(i+1)}{review&&reviewAttention(review.groups,review.section,null,r._sourceId||r.id)&&<span className="oh-pwp-review-marker">Needs review</span>}</strong><small>{[r.ideology,r.leader].filter(Boolean).join(" · ")||"Not set"}</small></span><span className="oh-pwp-entity-role">{party?PARTY_ROLE_LABELS[partyRole(r)]||partyRole(r):show(r.kind)}</span><span className="oh-pwp-entity-value">{party?show(r.seats):show(r.influencePercent)} <small>{party&&known(r.seats)?"seats":!party&&known(r.influencePercent)?"%":""}</small>{party&&known(r.seats)&&!composition.error&&composition.totalSeats>0&&composition.unlistedSeats>=0&&<span className="oh-pwp-share"><i style={{width:100*Number(r.seats)/composition.totalSeats+"%",background:colour(r)}}/><small>{(100*Number(r.seats)/composition.totalSeats).toFixed(1)}%</small></span>}</span><span aria-hidden="true">{selected===r._editorKey?"⌄":"›"}</span></button>)}</div>
      {!filtered.length&&<p>No matching political entities.</p>}
    </Card>
    {index>=0&&<EntityEditor key={rows[index]._editorKey} record={rows[index]} {...{index,party,change,remove}} close={()=>setSelected(null)}/>}
  </div>;
}
function Strategy({draft,edit}) {
  const review=useContext(ReviewContext);
  const [expanded,setExpanded]=useState(null);
  const [editing,setEditing]=useState({});
  const board=useRef(null), scrollPositions=useRef(null);
  const toggleExpanded=key=>{
    if(!expanded)scrollPositions.current=Array.from(board.current.querySelectorAll(".oh-pwp-list-body"),el=>el.scrollTop);
    setExpanded(v=>v===key?null:key);
  };
  useLayoutEffect(()=>{
    if(expanded||!scrollPositions.current)return;
    board.current.querySelectorAll(".oh-pwp-list-body").forEach((el,i)=>{el.scrollTop=scrollPositions.current[i]??0;});
    scrollPositions.current=null;
  },[expanded]);
  return <div className="oh-pwp-stack" data-review-anchor="strategy" tabIndex={review?-1:undefined}><div className="oh-pwp-heading"><h2>Strategic outlook</h2><small>Starting priorities and pressures</small></div>
    <div ref={board} className="oh-pwp-pair oh-pwp-strategy" data-expanded={Boolean(expanded)}>
      {outlook.map(([title,key,subtitle,icon])=><section key={key} {...reviewAttrs(review,key)} tabIndex={review?-1:undefined} data-review-needed={Boolean(attention(review,key)||attention(review,"strategy")&&key!=="domesticPressuresText"&&!String(draft[key]??"").trim())||undefined} hidden={Boolean(expanded&&expanded!==key)} className={["oh-pwp-card","oh-pwp-outlook-card",["oh-pwp-outlook",key].join("-")].join(" ")}>
        <header><div><h3>{title}</h3><small>{subtitle} · <span data-no-translate>{String(draft[key]??"").split(/\r?\n/).filter(v=>v.trim()).length}</span></small></div><div className="oh-pwp-card-actions">
          <button type="button" aria-expanded={Boolean(editing[key])} onClick={()=>setEditing(v=>({...v,[key]:!v[key]}))}>{editing[key]?"Done":"Edit"}</button>
          <button type="button" aria-pressed={expanded===key} onClick={()=>toggleExpanded(key)}>{expanded===key?"Collapse":"Expand"}</button>
        </div></header>
        <ListEntries label={title} value={draft[key]} onChange={v=>edit(key,v)} editing={Boolean(editing[key])&&!draft._reviewLocked?.includes(key)} icon={icon} bounded/>
      </section>)}
    </div></div>;
}
const decisionTraits=new Set(["riskTolerance","recklessness","caution","opportunism","pragmatism"]);
function TraitCard({trait:t,value,editTrait}) {
  const set=known(value);
  return <section className="oh-pwp-card oh-pwp-trait"><div className="oh-pwp-trait-head"><h3>{t.label}</h3><input aria-label={t.label+" value"} type="number" min={t.min} max={t.max} step=".1" value={value} placeholder="Unset" onChange={e=>editTrait(t.key,e.target.value)}/></div><p>{t.description}</p><div className="oh-pwp-trait-controls">{set?<><input aria-label={t.label+" slider"} type="range" min={t.min} max={t.max} step=".1" value={value} onChange={e=>editTrait(t.key,e.target.value)}/><button type="button" onClick={()=>editTrait(t.key,"")}>Clear</button></>:<><span className="oh-pwp-unset-track"/><button type="button" onClick={e=>e.currentTarget.closest(".oh-pwp-trait").querySelector("input[type=number]").focus()}>Set value</button></>}</div></section>;
}
function Traits({draft,editTrait}) {
  const count=POLITICAL_TRAIT_REGISTRY.filter(t=>known(draft.traitValues?.[t.key])).length;
  return <div className="oh-pwp-stack" data-political-trait-catalog="true"><div className="oh-pwp-heading"><h2>Political behavioral profile</h2><small>{count} / {POLITICAL_TRAIT_REGISTRY.length} authored</small></div><Card title="Profile completeness" reviewAnchor="traits"><div className="oh-pwp-completeness">{POLITICAL_TRAIT_REGISTRY.map(t=><span key={t.key} data-set={known(draft.traitValues?.[t.key])}/>)}</div><p>Each dimension is independent. Higher is not inherently better. Unset is not zero.</p></Card><div className="oh-pwp-pair">{[["Decision posture",true],["Political conduct",false]].map(([label,decision])=><div className="oh-pwp-trait-column" key={label}><h3>{label}</h3>{POLITICAL_TRAIT_REGISTRY.filter(t=>decisionTraits.has(t.key)===decision).map(t=><TraitCard key={t.key} trait={t} value={draft.traitValues?.[t.key]??""} editTrait={editTrait}/>)}</div>)}</div></div>;
}
function JsonPreview({value}) {
  const lines=String(value??"{}").split("\n");
  const tokenize=line=>line.split(/("(?:\\.|[^"\\])*"\s*:|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g).map((part,i)=>{
    const kind=/^".*:\s*$/.test(part)?"key":part.startsWith('"')?"string":/^(true|false|null)$/.test(part)?"literal":/^-?\d/.test(part)?"number":"plain";
    return <span key={i} data-json-token={kind}>{part}</span>;
  });
  return <pre className="oh-pwp-json oh-pwp-json-preview" data-no-translate="" dir="ltr">{lines.map((line,i)=><span className="oh-pwp-json-line" key={i}><span className="oh-pwp-json-number" aria-hidden="true">{i+1}</span><code>{tokenize(line)||" "}</code></span>)}</pre>;
}
function JsonEditor({label,value,change}) {
  const [copyStatus,setCopyStatus]=useState("");
  const [editing,setEditing]=useState(false);
  let parsed,error="";
  try { parsed=JSON.parse(String(value??"{}").trim()||"{}");if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))error="Expected a JSON object."; } catch(e){error=e.message;}
  return <Card title={label} action={<><button type="button" disabled={!!error} onClick={()=>setEditing(!editing)}>{editing?"Preview JSON":"Edit JSON"}</button><button type="button" disabled={!!error} onClick={()=>change(JSON.stringify(parsed,null,2))}>Format</button><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(value??"{}");setCopyStatus("Copied");}catch{setCopyStatus("Copy unavailable");}}}>Copy JSON</button></>}>
    {editing||error?<textarea className="oh-pwp-json" aria-label={label} rows={16} spellCheck={false} value={value??"{}"} onChange={e=>change(e.target.value)}/>:<JsonPreview value={value}/>}
    <p role={error?"alert":"status"}>{error||"JSON object syntax valid · checked by the existing save validator on save."} {copyStatus}</p>
  </Card>;
}
function Advanced({draft,edit,editTraitsJson,debugSnapshot,onSection}) {
  const [mode,setMode]=useState("traits");
  const [rawOpen,setRawOpen]=useState(false);
  return <div className="oh-pwp-stack" data-political-structured-json="true"><div className="oh-pwp-heading"><h2>Advanced political data</h2><small>Expert workspace</small></div><div className="oh-pwp-pair"><Card title="Political traits"><p>Use Political traits to edit the supported behavioral dimensions.</p><button type="button" onClick={()=>onSection("traits")}>Political traits →</button></Card><Card title="Perceptions"><p>Use Perceptions to configure subjective beliefs.</p><button type="button" onClick={()=>onSection("perceptions")}>Perceptions →</button></Card></div><details className="oh-pwp-raw-disclosure" open={rawOpen} onToggle={e=>setRawOpen(e.currentTarget.open)}><summary>Developer &amp; raw data</summary>{rawOpen&&<div className="oh-pwp-stack"><PoliticsSections sections={[["traits","Structured traits"],["perceptions","Perceptions"],["saved","Saved state"]]} value={mode} onChange={setMode}/>{mode==="traits"?<JsonEditor key="traits" label="Traits JSON" value={draft.traitsJson} change={editTraitsJson}/>:mode==="perceptions"?<JsonEditor key="perceptions" label="Perceptions JSON" value={draft.perceptionsJson} change={v=>edit("perceptionsJson",v)}/>:<div className="oh-pwp-stack" data-political-debug="true"><p>Saved state is read-only; derived values reflect the saved profile, not unsaved edits.</p>{[["Decision authority · derived","decisionAuthority"],["Behavioral disposition · derived now","derivedDisposition"],["Full saved Political World JSON","actor"]].map(([label,k])=><Card key={k} title={label}><JsonPreview value={JSON.stringify(debugSnapshot?.[k]??null,null,2)}/></Card>)}</div>}</div>}</details></div>;
}
export default function DesignerPoliticalProfile({draft,selectedKey,label,flag,configured,section,onSection,blocked,composition,debugSnapshot,edit,editTrait,editTraitsJson,editParty,editBloc,addParty,removeParty,addBloc,removeBloc,world,rows,flagFor,scenarioId,review=null}) {
  const bodyRef=useRef(null);
  const jump=review?.jump;
  const reviewContext=review?{...review,section}:null;
  useEffect(()=>{
    if(!jump||jump.section!==section||!bodyRef.current)return;
    const body=bodyRef.current;
    const scope=jump.entityId?body.querySelector(".oh-pwp-entity-dossier"):body;
    if(!scope)return;
    const anchor=[...scope.querySelectorAll("[data-review-anchor]")].find(el=>el.dataset.reviewAnchor===jump.anchor);
    const target=jump.field&&anchor?[...anchor.querySelectorAll("[data-review-field]")].find(el=>el.dataset.reviewField===jump.field)||anchor:anchor||body;
    target.scrollIntoView({block:"start",inline:"nearest"});
    (target.hasAttribute("tabindex")?target:anchor||body).focus({preventScroll:true});
  },[jump,section,selectedKey]);
  return <ReviewContext.Provider value={reviewContext}><div className="oh-pwp"><ProfileHeader {...{draft,label,flag,configured,review}}/><PoliticsSections sections={sections} attention={review?sections.filter(([key])=>reviewAttention(review.groups,key)).map(([key])=>key):undefined} value={section} onChange={onSection} disabled={blocked}/><fieldset ref={bodyRef} disabled={blocked} className="oh-pwp-body" data-politics-section={section} data-review-anchor={section==="perceptions"?"perceptions":undefined} tabIndex={review?-1:undefined} key={selectedKey+":"+section+":"+(jump?.sequence??0)}>
    {section==="government"?<Government {...{draft,edit,composition,onSection}}/>:section==="parties"?<Entities party {...{draft,composition}} change={editParty} add={addParty} remove={removeParty}/>:section==="blocs"?<Entities {...{draft,composition}} change={editBloc} add={addBloc} remove={removeBloc}/>:section==="strategy"?<Strategy {...{draft,edit}}/>:section==="traits"?<Traits {...{draft,editTrait}}/>:section==="perceptions"?<DesignerPoliticalPerceptions {...{draft,edit,world,rows,flagFor,scenarioId,selectedKey,onSection}}/>:<Advanced {...{draft,edit,editTraitsJson,debugSnapshot,onSection}}/>}
  </fieldset></div></ReviewContext.Provider>;
}
