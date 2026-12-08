/*! Starting charter authoring. No runtime governance mutations or persistence here. */
import React,{useState} from "react";
import {DossierField,ListEntries} from "./DesignerPoliticalControls.jsx";
import {PolityMultiPicker} from "./InstitutionsWorkspace.jsx";
import {INSTITUTION_VOTING_RULE_TYPES,INSTITUTION_ABSTENTION_POLICIES,INSTITUTION_MEMBER_STATUSES,INSTITUTION_MEMBER_ROLES,normalizeInstitutionVotingRule} from "../../runtime/institutions.js";
import {INSTITUTION_AUTHORABLE_LIFECYCLE_MODES,institutionProposalRuleKey} from "../../runtime/institutionCharterAuthoring.js";

const human=value=>String(value??"").replace(/[-_]/g," ").replace(/^./,c=>c.toUpperCase());
const options=values=>values.map(v=>[v,human(v)]);
const statuses=INSTITUTION_MEMBER_STATUSES.filter(v=>v!=="suspended");
const proposalTypes=["accession","withdrawal","expulsion","suspension","reinstate","dissolution","charter-amendment","resolution","agreement","program","treaty"];
function Card({title,description,action,children}){
  return <section className="oh-pwp-card oh-institution-law-card"><header><div><h3>{title}</h3>{description&&<p>{description}</p>}</div>{action}</header>{children}</section>;
}
function Editable({title,description,initial=false,children,extra}){
  const [editing,setEditing]=useState(initial);
  return <Card title={title} description={description} action={<div className="oh-institution-actions"><button type="button" aria-expanded={editing} onClick={()=>setEditing(v=>!v)}>{editing?"Done":"Edit"}</button>{extra}</div>}>{children(editing)}</Card>;
}
function Entries({label,description,value,onChange,editing,limit}){
  return <div className="oh-pwp-stack"><strong>{label}</strong>{description&&<small>{description}</small>}<ListEntries label={label} value={value.join("\n")} onChange={v=>onChange(v.split(/\r?\n/))} editing={editing} limit={limit} bounded/></div>;
}
function Choices({label,description,values,choices,onChange,editing}){
  return <div className="oh-pwp-stack"><strong>{label}</strong>{description&&<small>{description}</small>}{editing?<div className="oh-institution-law-choices">{choices.map(v=><label key={v}><input type="checkbox" checked={values.includes(v)} onChange={e=>onChange(e.target.checked?[...values,v]:values.filter(x=>x!==v))}/><span>{human(v)}</span></label>)}</div>:<span data-no-translate={values.length>0||undefined}>{values.length?values.map(human).join(" / "):"None specified"}</span>}</div>;
}
function Fraction({label,description,value,onChange,editing}){
  const valid=typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=1;
  const percent=valid?Number((value*100).toFixed(8)):"";
  const set=v=>onChange(v===""?null:Number(v)/100);
  return <div className="oh-pwp-score"><div className="oh-pwp-score-head"><div><strong>{label}</strong><p>{description}</p></div>{editing?<div className="oh-pwp-score-number"><input type="number" aria-label={label} min="0" max="100" step="any" value={percent} onChange={e=>set(e.target.value)}/><small>%</small></div>:<strong data-no-translate>{valid?percent+"%":"—"}</strong>}</div>{editing&&valid?<input type="range" min="0" max="100" step=".1" aria-label={label+" slider"} value={percent} onChange={e=>set(e.target.value)}/>:<div className="oh-institution-law-meter"><i style={{width:(valid?percent:0)+"%"}}/></div>}</div>;
}
function PolityList({label,values,onChange,polities,editing}){
  return <div className="oh-pwp-stack"><strong>{label}</strong>{values.length>0?<div className="oh-institution-law-tokens">{values.map(v=><div key={v}><span data-no-translate>{v}</span>{editing&&<button type="button" aria-label={`Remove ${v}`} onClick={()=>onChange(values.filter(x=>x!==v))}>Remove</button>}</div>)}</div>:<small>None specified</small>}{editing&&<PolityMultiPicker multiple={false} value="" label="Select governments" polities={polities.filter(v=>!values.includes(v))} onChange={v=>{if(v)onChange([...values,v]);}}/>}</div>;
}
function Weights({values,onChange,polities,editing}){
  const rows=Object.entries(values);
  return <div className="oh-pwp-stack"><strong>Voting weights</strong><small>Unlisted eligible voters have a weight of 1. Weights affect weighted voting only.</small>{rows.map(([key,weight])=><div className="oh-institution-law-weight" key={key}><span data-no-translate>{key}</span>{editing?<><input aria-label={`Voting weight: ${key}`} type="number" min="0" max="1000000" step="any" value={weight??""} onChange={e=>onChange({...values,[key]:e.target.value===""?null:Number(e.target.value)})}/><button type="button" onClick={()=>onChange(Object.fromEntries(rows.filter(([k])=>k!==key)))}>Remove</button></>:<strong data-no-translate>{weight}</strong>}</div>)}{!rows.length&&<small>Equal weights</small>}{editing&&<PolityMultiPicker multiple={false} value="" label="Select governments" polities={polities.filter(v=>!Object.hasOwn(values,v))} onChange={v=>{if(v)onChange({...values,[v]:1});}}/>}</div>;
}
function Rule({value,onChange,editing,polities}){
  const set=(key,v)=>onChange({...value,[key]:v});
  const typeChange=type=>{
    // Choosing an explicit rule from an unspecified one starts with the native
    // rule's defaults. Switching between authored rules preserves other values.
    const defaults=value.type==="unspecified"&&type!=="unspecified"?normalizeInstitutionVotingRule({type}):null;
    onChange({...value,...(defaults?{threshold:defaults.threshold,quorum:defaults.quorum}:{}),type});
  };
  return <div className="oh-pwp-stack"><DossierField label="Decision rule" kind="select" value={value.type} options={options(INSTITUTION_VOTING_RULE_TYPES)} editing={editing} allowEmpty={false} onChange={typeChange} display={human(value.type)}/>
    {value.type==="unspecified"&&<p className="oh-institution-warning">No decision rule has been authored. Formal voting requires a usable rule.</p>}
    {value.type!=="unspecified"&&<>
      {["simple-majority","qualified-majority","weighted"].includes(value.type)&&<Fraction label="Voting threshold" description="Minimum support threshold. Simple majority and weighted voting require strictly more than this share." value={value.threshold} onChange={v=>set("threshold",v)} editing={editing}/>}
      {value.type==="two-thirds"&&<small>Two-thirds of counted votes must support the proposal.</small>}
      {value.type==="unanimity"&&<small>Every eligible voter must vote yes.</small>}
      {value.type==="consensus"&&<small>At least one yes vote and no objections, subject to quorum.</small>}
      <Fraction label="Quorum" description="Minimum share of eligible polities that must participate." value={value.quorum} onChange={v=>set("quorum",v)} editing={editing}/>
    </>}
    <Choices label="Eligible voters" description="Membership statuses entitled to vote. Suspended members cannot vote." values={value.eligibleStatuses} choices={statuses} onChange={v=>set("eligibleStatuses",v)} editing={editing}/>
    <DossierField label="Abstention policy" kind="select" options={options(INSTITUTION_ABSTENTION_POLICIES)} value={value.abstentionPolicy} onChange={v=>set("abstentionPolicy",v)} editing={editing} allowEmpty={false} display={human(value.abstentionPolicy)}/>
    <details className="oh-institution-law-details"><summary>Vetoes and voting weights</summary><div className="oh-pwp-stack"><PolityList label="Veto holders" values={value.vetoPolities} polities={polities} onChange={v=>set("vetoPolities",v)} editing={editing}/><Choices label="Veto roles" values={value.vetoRoles} choices={INSTITUTION_MEMBER_ROLES} onChange={v=>set("vetoRoles",v)} editing={editing}/><label className="oh-institution-law-check"><input type="checkbox" checked={value.negativeVoteIsVeto} disabled={!editing} onChange={e=>set("negativeVoteIsVeto",e.target.checked)}/> A veto holder's no vote counts as a veto</label><Weights values={value.weightsByPolity} polities={polities} onChange={v=>set("weightsByPolity",v)} editing={editing}/></div></details>
  </div>;
}
function Charter({draft,edit}){
  const charter=draft.charter,life=charter.lifecycle;
  const set=patch=>edit("charter",{...charter,...patch});
  const setLife=patch=>set({lifecycle:{...life,...patch}});
  const setIdentity=patch=>setLife({identity:{...life.identity,...patch}});
  return <div className="oh-pwp-stack"><Editable title="Institutional purpose" description="Define what this institution exists to do. Do not infer powers from its name." initial={!draft.id}>{editing=><Entries label="Purpose" description="Examples: collective defence, regional economic coordination, dispute mediation." value={life.purpose} onChange={v=>setLife({purpose:v})} editing={editing} limit={16}/>}</Editable>
  <Editable title="Political identity" initial={!draft.id}>{editing=><><DossierField label="Political character" kind="prose" value={life.identity.politicalCharacter} onChange={v=>setIdentity({politicalCharacter:v})} editing={editing}/><div className="oh-pwp-pair"><Entries label="Geographic scope" value={life.identity.geographicScope} onChange={v=>setIdentity({geographicScope:v})} editing={editing} limit={24}/><Entries label="Primary threat model" value={life.identity.primaryThreatModel} onChange={v=>setIdentity({primaryThreatModel:v})} editing={editing} limit={24}/></div></>}</Editable>
  <Editable title="Founding principles" description="Public charter context. Notes do not override the structured rules." initial={!draft.id}>{editing=><DossierField label="Charter note" kind="prose" value={charter.note} onChange={v=>set({note:v})} editing={editing}/>}</Editable></div>;
}
function Voting({draft,edit,memberNames}){
  const charter=draft.charter;
  const [newType,setNewType]=useState("");
  const [selected,setSelected]=useState("");
  const rules=charter.proposalRules;
  const set=patch=>edit("charter",{...charter,...patch});
  const key=institutionProposalRuleKey(newType);
  const add=()=>{if(!key||Object.hasOwn(rules,key)||["constructor","prototype","__proto__"].includes(key))return;set({proposalRules:{...rules,[key]:structuredClone(charter.votingRule)}});setSelected(key);setNewType("");};
  const remove=key=>{set({proposalRules:Object.fromEntries(Object.entries(rules).filter(([k])=>k!==key))});setSelected("");};
  return <div className="oh-pwp-stack"><Editable title="Default voting rule" description="Applies to ordinary proposals unless a proposal-specific rule exists." initial={!draft.id}>{editing=><Rule value={charter.votingRule} onChange={v=>set({votingRule:v})} editing={editing} polities={memberNames}/>}</Editable>
  <Card title="Proposal-specific rules" description="Override the default rule for a particular canonical proposal type."><div className="oh-institution-law-add"><DossierField label="Proposal type" kind="suggest" value={newType} options={options(proposalTypes)} onChange={setNewType}/><button type="button" disabled={!key||Object.hasOwn(rules,key)||["constructor","prototype","__proto__"].includes(key)} onClick={add}>+ Add rule</button></div>{!Object.keys(rules).length&&<p>No proposal-specific rules. Proposals use the default rule.</p>}{Object.entries(rules).map(([k,rule])=><div key={k} className="oh-pwp-stack"><button type="button" className="oh-institution-law-row" aria-expanded={selected===k} onClick={()=>setSelected(v=>v===k?"":k)}><strong data-no-translate>{human(k)}</strong><span>{human(rule.type)} {selected===k?"⌄":"›"}</span></button>{selected===k&&<div className="oh-institution-law-nested"><Rule value={rule} onChange={v=>set({proposalRules:{...rules,[k]:v}})} editing={true} polities={memberNames}/><button type="button" onClick={()=>remove(k)}>Remove rule</button></div>}</div>)}</Card></div>;
}
function Membership({draft,edit,memberNames}){
  const charter=draft.charter,life=charter.lifecycle;
  const set=patch=>edit("charter",{...charter,lifecycle:{...life,...patch}});
  const labels={accession:"Accession",withdrawal:"Withdrawal",expulsion:"Expulsion",dissolution:"Dissolution"};
  return <div className="oh-pwp-stack"><Editable title="Founding requirements" description="The minimum is used when a provisional institution seeks activation; it is not an ongoing quorum." initial={!draft.id}>{editing=><DossierField label="Minimum founding members" kind="integer" max={64} value={life.minimumFoundingMembers} onChange={v=>set({minimumFoundingMembers:v===""?null:Number(v)})} editing={editing}/>}</Editable>
  <div className="oh-pwp-pair">{Object.entries(INSTITUTION_AUTHORABLE_LIFECYCLE_MODES).map(([k,modes])=>{
    const rule=life[k],update=patch=>set({[k]:{...rule,...patch}});
    return <Editable key={k} title={labels[k]} initial={!draft.id}>{editing=><><DossierField label="Procedure" kind="select" value={rule.mode} display={human(rule.mode)} options={options(modes)} allowEmpty={false} onChange={v=>update({mode:v})} editing={editing}/>{!modes.includes(rule.mode)&&<small>Previously authored mode retained. Select a supported procedure to change it.</small>}{k==="accession"&&<Choices label="Permitted accession statuses" values={rule.allowedStatuses} choices={statuses} onChange={v=>update({allowedStatuses:v})} editing={editing}/>}
      {k==="withdrawal"&&rule.mode==="notice"&&<DossierField label="Notice period (days)" kind="integer" max={3650} value={rule.noticeDays} onChange={v=>update({noticeDays:v===""?null:Number(v)})} editing={editing}/>}
      <DossierField label="Policy note" kind="prose" value={rule.note} onChange={v=>update({note:v})} editing={editing}/></>}</Editable>;
  })}</div>
  <Editable title="Membership approval fallback" description="Used for lifecycle approvals when the applicable proposal-specific or default voting rule is unspecified. Set an accession or withdrawal override in Voting to define a distinct binding rule." initial={!draft.id}>{editing=><Rule value={life.approvalRule} onChange={v=>set({approvalRule:v})} editing={editing} polities={memberNames}/>}</Editable>
  <Editable title="Membership policy note" initial={!draft.id}>{editing=><DossierField label="Policy note" kind="prose" value={life.note} onChange={v=>set({note:v})} editing={editing}/>}</Editable></div>;
}
export default function DesignerInstitutionGovernance(props){
  if(props.section==="charter")return <Charter {...props}/>;
  if(props.section==="voting")return <Voting {...props}/>;
  if(props.section==="membership")return <Membership {...props}/>;
  return null;
}
