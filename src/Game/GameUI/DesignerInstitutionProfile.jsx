/*! Designer-only institution dossier. Native authoring draft and writes belong to InstitutionAuthoringPanel. */
import React,{useState} from "react";
import {PoliticsFlag,PoliticsSections} from "./DesignerPoliticsPrimitives.jsx";
import {DossierField,show} from "./DesignerPoliticalControls.jsx";
import {INSTITUTION_KINDS,INSTITUTION_STATUSES,INSTITUTION_MEMBER_STATUSES,INSTITUTION_MEMBER_ROLES} from "../../runtime/institutions.js";
import DesignerInstitutionGovernance from "./DesignerInstitutionGovernance.jsx";
import {BUILTIN_INSTITUTION_LOGOS} from "../../runtime/institutionLogos.js";
import {PolityMultiPicker} from "./InstitutionsWorkspace.jsx";
import "./designerPoliticalProfile.css";
import "./designerInstitutionProfile.css";

const human=value=>String(value??"").replace(/_/g," ").replace(/\b\w/g,c=>c.toUpperCase());
const sections=[["identity","Identity & lifecycle"],["charter","Charter"],["voting","Voting"],["membership","Membership policy"],["members","Members"],["visual","Visual identity"],["advanced","Advanced details"]];
function Card({title,action,children}){
  return <section className="oh-pwp-card"><header><h3>{title}</h3>{action}</header>{children}</section>;
}
function Editable({title,initial=false,children}){
  const [editing,setEditing]=useState(initial);
  return <Card title={title} action={<button type="button" aria-expanded={editing} onClick={()=>setEditing(v=>!v)}>{editing?"Done":"Edit"}</button>}>{children(editing)}</Card>;
}
function Identity({draft,edit}){
  return <Editable title="Identity & lifecycle" initial={!draft.id}>{editing=><>
    <div className="oh-institution-name"><DossierField label="Name" value={draft.name} onChange={v=>edit("name",v)} editing={editing}/><DossierField label="Short name" value={draft.shortName} onChange={v=>edit("shortName",v)} editing={editing}/></div>
    <DossierField label="Type" value={draft.kind} display={human(draft.kind)} kind="select" options={INSTITUTION_KINDS.map(k=>[k,human(k)])} allowEmpty={false} onChange={v=>edit("kind",v)} editing={editing}/>
    <DossierField label="Institution status" kind="select" value={draft.status} options={INSTITUTION_STATUSES.map(k=>[k,human(k)])} allowEmpty={false} onChange={v=>edit("status",v)} editing={editing}/>
    {draft.status==="provisional"&&<small>Provisional institutions activate when their founding membership requirement is met.</small>}
    <div className="oh-pwp-pair"><DossierField label="Founded" value={draft.foundedDate} kind="date" onChange={v=>edit("foundedDate",v)} editing={editing}/><DossierField label="Dissolved" value={draft.dissolvedDate} kind="date" onChange={v=>edit("dissolvedDate",v)} editing={editing}/></div>
    {editing&&<small>Leave blank if active</small>}
  </>}</Editable>;
}
function Members({draft,edit,memberNames,pickable,unmatched,resolvePolityOption,flagFor,addMember,removeMember,selectedInstitution}){
  const [query,setQuery]=useState("");
  const [editing,setEditing]=useState(!draft.id);
  const [selected,setSelected]=useState("");
  const keyOf=name=>String(resolvePolityOption(name)?.polityKey||name).toLocaleLowerCase();
  const knownMembers=new Map((selectedInstitution?.members??[]).map(member=>[keyOf(member.polity),member]));
  const edits=new Map((draft.memberEdits??[]).map(member=>[keyOf(member.polity),member]));
  const rows=memberNames.map(name=>({name,option:unmatched.has(name)?null:resolvePolityOption(name),member:{status:"member",role:"member",sinceDate:"",note:"",...knownMembers.get(keyOf(name)),...edits.get(keyOf(name))},flagged:unmatched.has(name)}));
  const active=rows.find(row=>keyOf(row.name)===selected);
  const editMember=(name,patch)=>{const key=keyOf(name);edit("memberEdits",[...(draft.memberEdits??[]).filter(row=>keyOf(row.polity)!==key),{...edits.get(key),...patch,polity:resolvePolityOption(name)?.polityKey||name}]);};
  const shown=rows.filter(({name,option})=>[name,option?.label].some(value=>String(value??"").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  return <Card title="Members" action={<div className="oh-institution-actions"><strong data-no-translate>{memberNames.length}</strong><button type="button" aria-expanded={editing} onClick={()=>setEditing(v=>!v)}>{editing?"Done":"Edit"}</button></div>}>
    <p>Add the polities represented when the scenario begins. Select a member to inspect or edit its role, status and starting membership details.</p>
    {editing&&<PolityMultiPicker allowUnlisted label="Type a polity name" multiple={false} onChange={addMember} polities={pickable} value=""/>}
    <input aria-label="Search members" placeholder="Search members" value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="oh-institution-members" data-institution-member-directory="true">{shown.map(({name,option,member,flagged})=>{const label=option?.label||name;return <div key={name.toLocaleLowerCase()} data-institution-member={name} data-unmatched={flagged||undefined}>
      {flagged?<span aria-hidden="true">&#9888;</span>:<PoliticsFlag url={option?flagFor(option.polityKey):null}/>}
      <button type="button" className="oh-institution-member-select" aria-expanded={selected===keyOf(name)} onClick={()=>setSelected(v=>v===keyOf(name)?"":keyOf(name))}><strong data-no-translate>{option?.label||name}</strong>{flagged&&<small>Not a polity in this scenario</small>}<small data-no-translate>{[...new Set([member.role,member.status].filter(Boolean).map(human))].join(" / ")}</small></button>
      {editing&&<button type="button" aria-label={`Remove ${label}`} onClick={()=>removeMember(name)}>Remove</button>}
    </div>;})}</div>
    {active&&<section className="oh-institution-law-nested" data-institution-member-editor="true"><div className="oh-institution-actions"><strong data-no-translate>{active.option?.label||active.name}</strong><button type="button" onClick={()=>setSelected("")}>Done</button></div><div className="oh-pwp-pair"><DossierField label="Membership status" kind="select" value={active.member.status} options={INSTITUTION_MEMBER_STATUSES.map(k=>[k,human(k)])} onChange={v=>editMember(active.name,{status:v})} editing={editing} allowEmpty={false}/><DossierField label="Member role" kind="select" value={active.member.role} options={INSTITUTION_MEMBER_ROLES.map(k=>[k,human(k)])} onChange={v=>editMember(active.name,{role:v})} editing={editing} allowEmpty={false}/></div><small>Leading members are governments, not institutional officeholders. Voting rights are set separately in the charter.</small><DossierField label="Member since" kind="date" value={active.member.sinceDate} onChange={v=>editMember(active.name,{sinceDate:v})} editing={editing}/><DossierField label="Membership note" kind="prose" value={active.member.note} onChange={v=>editMember(active.name,{note:v})} editing={editing}/></section>}
    {!memberNames.length&&<p>No starting members added.</p>}
    {unmatched.size>0&&<div role="status" data-institution-unmatched-members="true" className="oh-institution-warning">{unmatched.size===1?`${[...unmatched][0]} is not a polity in this scenario. Check the spelling: it is kept as written and may count toward quorum depending on its status and the voting rule.`:`${unmatched.size} members, marked ⚠, are not polities in this scenario. Check the spelling: they are kept as written and may count toward quorum depending on their statuses and the voting rule.`}</div>}
    {editing&&<details><summary>Advanced bulk edit member list</summary><textarea aria-label="One polity name per line" placeholder="One polity name per line" rows={6} value={draft.membersText} onChange={e=>edit("membersText",e.target.value)}/></details>}
  </Card>;
}
function Visual({draft,Logo,previewUrl,setLogo,fileRef,uploadLogo}){
  return <div className="oh-pwp-stack"><Card title="Visual identity"><div className="oh-institution-logo-focus"><Logo draft={draft} previewUrl={previewUrl} size="7rem"/><div><h2 data-no-translate>{draft.name||"New institution"}</h2><p data-no-translate>{draft.shortName}</p><div className="oh-institution-actions"><button type="button" onClick={()=>fileRef.current?.click()}>Upload small logo</button><button type="button" onClick={()=>setLogo({badgeKey:"",logoUrl:"",logoAsset:false})}>Clear logo</button><input accept=".gif,.jpeg,.jpg,.png,.webp" onChange={uploadLogo} ref={fileRef} type="file" hidden/></div></div></div>
  <DossierField label="Custom logo URL or asset path" value={draft.logoUrl} onChange={logoUrl=>setLogo({badgeKey:"",logoUrl,logoAsset:false})}/><p>PNG, JPEG, WebP and GIF uploads up to 256 KB can travel with the scenario. Use an asset path or URL for SVG or larger artwork.</p></Card>
  <Card title="Historical emblem"><div className="oh-institution-emblems">{Object.keys(BUILTIN_INSTITUTION_LOGOS).map(badgeKey=><button type="button" key={badgeKey} aria-pressed={!draft.logoUrl&&!draft.logoAsset&&draft.badgeKey===badgeKey} onClick={()=>setLogo({badgeKey,logoUrl:"",logoAsset:false})}><Logo draft={{badgeKey,shortName:badgeKey}} size="3.1rem"/><span data-no-translate>{badgeKey.toUpperCase()}</span></button>)}</div></Card></div>;
}
export default function DesignerInstitutionProfile(props){
  const {draft,edit,section,setSection,blocked,Logo,previewUrl,selectedIsNew,displayName,memberNames}=props;
  return <div className="oh-pwp oh-institution-profile" data-designer-institution-profile="true"><div className="oh-pwp-hero"><div className="oh-pwp-hero-main"><Logo draft={draft} previewUrl={previewUrl} size="4.3rem"/><div><small>Institutions</small><h1 data-no-translate>{displayName}</h1><p data-no-translate>{[draft.shortName,human(draft.kind)].filter(Boolean).join(" / ")}</p></div><span className="oh-pwp-state">{selectedIsNew?"New draft":draft.id?"Scenario canon":"New institution"}</span></div><dl className="oh-pwp-facts"><div><dt>Founded</dt><dd data-no-translate={Boolean(draft.foundedDate)||undefined}>{show(draft.foundedDate)}</dd></div><div><dt>Members</dt><dd data-no-translate>{memberNames.length}</dd></div></dl></div>
  <PoliticsSections sections={sections} value={section} onChange={setSection} disabled={blocked}/>
  <fieldset className="oh-pwp-body" disabled={blocked} key={draft.id||"new"}>
    {section==="identity"&&<Identity {...props}/>}
    {["charter","voting","membership"].includes(section)&&<DesignerInstitutionGovernance {...props}/>}
    {section==="members"&&<Members {...props}/>}
    {section==="visual"&&<Visual {...props}/>}
    {section==="advanced"&&<Card title="Advanced details"><DossierField label="Aliases" value={draft.aliasesText} onChange={v=>edit("aliasesText",v)}/><small>Comma-separated alternate names</small><DossierField label="Author note" value={draft.note} kind="prose" onChange={v=>edit("note",v)}/>{draft.id&&<div>Canonical id: <code data-no-translate>{draft.id}</code></div>}</Card>}
  </fieldset></div>;
}
