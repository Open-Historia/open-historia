/*! Designer political generation review. The checkpoint remains detached. */
import React,{useEffect,useMemo,useRef,useState} from "react";
import {PoliticsFlag,PoliticsSections,PoliticsMeter,PoliticsFacts,useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import {DossierField} from "./DesignerPoliticalControls.jsx";
import PoliticalElectionAuthoring from "./PoliticalElectionAuthoring.jsx";
import {useDesignerDraftNavigation,DesignerDraftNavigationDialog} from "./useDesignerDraftNavigation.jsx";
import {openAuthorReviewSource,evaluateAuthorReview,authorReviewFields,authorFieldProtected,authorReviewEntityId} from "../AI/politicalWorldV3/authorReviewDraft.js";
import {politicalDomainContract} from "../AI/politicalWorldV3/politicalDomainContract.js";
import {POLITICAL_PRESSURE_AXES} from "../../runtime/politicalIssueRegistry.js";
import {POLITICAL_TRAIT_REGISTRY} from "../../runtime/politicalTraitRegistry.js";
import {electionScheduleLabel} from "../../runtime/electionSchedule.js";
import {assessPoliticalLegislativeCoverage} from "../../runtime/politicalLegislature.js";
import {uiString} from "../../runtime/translator.js";
import "./designerPoliticalProfile.css";
import "./designerPoliticalDraftReview.css";

const list=v=>Array.isArray(v)?v:[];
const own=(o,k)=>Object.hasOwn(o||{},k);
const human=v=>String(v??"").replace(/_/g," ").replace(/([a-z])([A-Z])/g,"$1 $2").replace(/\b\w/g,c=>c.toUpperCase());
const sections=[["government","Government"],["parties","Political parties"],["powerBlocs","Power blocs"],["actor","Strategic outlook"],["traits","Political traits"],["perceptions","Perceptions"]];
const opKey=o=>JSON.stringify([o.op,o.collection,o.id??null,o.issue??null,o.field??null]);
const setOperation=(ops,op)=>{const key=opKey(op);return ops.some(o=>opKey(o)===key)?ops.map(o=>opKey(o)===key?op:o):[...ops,op];};
const asNumber=v=>String(v).trim()===""?null:Number(v);
const asLines=v=>String(v).split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
const fieldText=(spec,v)=>spec.kind==="list"?list(v).join("\n"):spec.kind==="office"?(typeof v==="string"?v:v?.name??""):spec.metric?v?.percent??"":v??"";
const fieldValue=(spec,v)=>spec.kind==="integer"||spec.kind==="percent"?asNumber(v):spec.kind==="list"?asLines(v):String(v).trim()===""?null:String(v);
const card=(title,body,action=null)=><section className="oh-pwp-card"><header><h3>{title}</h3>{action}</header>{body}</section>;

function IssueReview({entity,collection,source,changes,update,disabled}){
 const [newIssue,setNewIssue]=useState("");
 const issues=entity.politicalResponse?.issues||{};
 const keys=[...new Set([...Object.keys(issues),...changes.filter(o=>o.op==="issue"&&o.collection===collection&&o.id===entity.id).map(o=>o.issue),...(newIssue?[newIssue]:[])])];
 const authored=list(source.input.baseline?.[collection]).find(e=>e.id===entity.id);
 return card(uiString("Issue positions"),<><div className="oh-pw-review-issue-grid">
  <span>{uiString("Issue")}</span><span>{uiString("Position")}</span><span>{uiString("Sensitivity")}</span><span>{uiString("Strain response")}</span>
  {keys.map(key=><React.Fragment key={key}><strong data-no-translate>{human(key)}</strong>{["position","sensitivity","strainResponse"].map(field=>{
    const op={op:"issue",collection,id:entity.id,issue:key,field},changed=changes.find(o=>opKey(o)===opKey(op));
    const value=changed?(changed.value??""):issues[key]?.[field]??"";
    return <input key={field} aria-label={human(key)+" "+human(field)} type="number" min={field==="sensitivity"?0:-100} max="100" step=".1" value={value} placeholder={uiString("Not set")} disabled={disabled||own(authored?.politicalResponse?.issues?.[key],field)} onChange={e=>update({...op,value:asNumber(e.target.value)})}/>;
  })}</React.Fragment>)}
 </div><label className="oh-pw-review-add"><span>{uiString("Add issue")}</span><select value={newIssue} disabled={disabled} onChange={e=>setNewIssue(e.target.value)}><option value="">{uiString("Select issue")}</option>{Object.keys(POLITICAL_PRESSURE_AXES).filter(k=>!keys.includes(k)||k===newIssue).map(k=><option key={k} value={k}>{human(k)}</option>)}</select></label></>);
}

function DraftDossier({review,source,flag,onSaved,onState,disabled,designer,active,navigationRef,onExport}){
 const saved=review.checkpoint.authorReviewsByPolity?.[source.polityKey];
 const stale=Boolean(saved&&saved.sourceFingerprint!==source.sourceFingerprint);
 const [changes,setChanges]=useState(()=>stale?[]:saved?.changes??[]);
 const [scratch,setScratch]=useState({});
 const [section,setSection]=useState("government");
 const [entityId,setEntityId]=useState("");
 const [entityQuery,setEntityQuery]=useState("");
 const [newName,setNewName]=useState("");
 const [perceptionId,setPerceptionId]=useState("");
 const [saving,setSaving]=useState(false);
 const [message,setMessage]=useState("");
 const [messageOk,setMessageOk]=useState(false);
 const start=useRef(Date.now());
 const saveLock=useRef(false);
 const result=useMemo(()=>{try{return evaluateAuthorReview(source,changes,{preview:true});}catch(e){return {valid:false,errors:[e.message],raw:source.raw,nativeComplete:false};}},[source,changes]);
 const raw=result.raw;
 const dirty=!stale&&JSON.stringify(changes)!==JSON.stringify(saved?.changes??[]);
 const blocked=disabled||saving||stale;
 useEffect(()=>{onState({dirty,saving});return()=>onState({dirty:false,saving:false});},[dirty,saving,onState]);
 const elapsed=()=>Math.max(0,Date.now()-start.current)+(saved?.elapsedReviewMs||0);
 const save=async(accepted=false,discardSaved=false)=>{
   if(disabled||saving||saveLock.current||(!discardSaved&&(stale||!result.valid||accepted&&!result.nativeComplete)))return false;
   saveLock.current=true;setSaving(true);setMessage("");setMessageOk(false);
   try{
     const {saveDetachedAuthorReview}=await import("../AI/politicalWorldV2/actorReview.js");
     const next=await saveDetachedAuthorReview({review,polityKey:source.polityKey,sourceFingerprint:source.sourceFingerprint,changes,elapsedReviewMs:elapsed(),accepted,discard:discardSaved});
     onSaved(next);if(discardSaved)setChanges([]);setScratch({});start.current=Date.now();
     setMessage(uiString(discardSaved?"Discarded":"Review saved"));setMessageOk(true);
     return true;
   }catch(e){setMessage(String(e?.message??e));return false;}
   finally{saveLock.current=false;setSaving(false);}
 };
 const discard=()=>{setChanges(stale?[]:saved?.changes??[]);setScratch({});setMessage("");};
 const navigation=useDesignerDraftNavigation({designer:designer&&active,dirty,blocked:disabled||saving,navigationRef,save:()=>save(),discard});
 const update=op=>{setChanges(old=>setOperation(old,op));setMessage("");};
 const set=(collection,id,field,value)=>update({op:"set",collection,id:id??null,field,value});
 const field=(collection,id,key,record)=>{
   const spec=authorReviewFields[collection][key],op={op:"set",collection,id:id??null,field:key},path=opKey(op),locked=authorFieldProtected(source,collection,id,key);
   const change=changes.find(o=>opKey(o)===path);
   const display=own(scratch,path)?scratch[path]:change?fieldText(spec,spec.metric?{percent:change.value}:change.value):fieldText(spec,record?.[key]);
   const label=uiString(spec.label);
   if(spec.kind==="references"){
     const ids=change?.value??list(record?.[key]);
     return <div key={key} className="oh-pwp-dossier-field"><small>{label}{locked?" ? "+uiString("Scenario-owned"):""}</small><div className="oh-pw-review-reference-list">{list(raw.parties).map(p=><label key={p.id}><input type="checkbox" checked={ids.includes(p.id)} disabled={blocked||locked} onChange={e=>set(collection,id,key,e.target.checked?[...ids,p.id]:ids.filter(k=>k!==p.id))}/><span data-no-translate>{p.name}</span></label>)}</div>{(result.pendingReferences||source.draft.pendingRefs)?.[key]?.length>0&&<small data-no-translate>{uiString("Unresolved references")}: {(result.pendingReferences||source.draft.pendingRefs)[key].join(", ")}</small>}</div>;
   }
   if(spec.kind==="election"){
     const schedule=change?change.value:record?.[key];
     return <div key={key} className="oh-pwp-dossier-field"><small>{label}{locked?" ? "+uiString("Scenario-owned"):""}</small><PoliticalElectionAuthoring draft={{nextElection:typeof schedule==="string"?schedule:electionScheduleLabel(schedule),nextElectionSchedule:schedule&&typeof schedule==="object"?schedule:null}} editing={!blocked&&!locked} edit={(_key,value)=>set(collection,id,key,value||null)}/></div>;
   }
   const editing=!blocked&&!locked;
   const opts=spec.values?.map(v=>[v,human(v)]);
   const onChange=v=>{setScratch(old=>({...old,[path]:v}));set(collection,id,key,fieldValue(spec,v));};
   if(spec.kind==="percent")return <div key={key} className="oh-pwp-dossier-field"><small>{label}{locked?" ? "+uiString("Scenario-owned"):""}</small>{editing?<input aria-label={label} type="number" min="0" max="100" step=".1" value={display} placeholder={uiString("Not set")} onChange={e=>onChange(e.target.value)}/>:<span data-no-translate>{display===""?uiString("Not set"):display}</span>}</div>;
   return <DossierField key={key} label={label+(locked?" ? "+uiString("Scenario-owned"):"")} value={display} editing={editing} kind={spec.kind==="list"||spec.kind==="prose"?"prose":spec.kind==="integer"?"integer":spec.kind==="select"?"select":"text"} options={opts} max={spec.max} onChange={onChange}/>;
 };
 const fields=(collection,id,keys,record)=>keys.map(k=>field(collection,id,k,record));
 const chamber=result.chamber??assessPoliticalLegislativeCoverage(raw);
 const missingRows=[...list(result.publicContext),...list(result.governingContext),...list(result.responseProfiles)].map(t=>{
   const name=list(raw[t.collection]).find(e=>e.id===t.id)?.name||t.id;
   return name+": "+(t.fields?.map(human).join(", ")||uiString("Issue positions"));
 });
 const issues=[...list(result.errors),...missingRows,...list(result.missingSeats).map(name=>uiString("Missing explicit seats")+": "+name),...list(result.missingMetrics).map(m=>uiString("Missing reading")+": "+m.name+" ("+m.metric+")"),...Object.entries(result.pendingReferences||source.draft.pendingRefs||{}).map(([k,v])=>human(k)+": "+v.join(", ")),...list(result.needs).map(human)];
 const collection=section==="parties"||section==="powerBlocs"?section:null;
 const entities=collection?list(raw[collection]):[];
 const entity=entities.find(e=>e.id===entityId);
 const selectedPerception=perceptionId||Object.keys(raw.perceptions||{})[0]||"";
 const domain=politicalDomainContract(raw,source.input.baseline);
 const add=()=>{try{const id=authorReviewEntityId(collection,newName);if(entities.some(e=>e.id===id))throw Error("Duplicate political entity ID");setChanges(old=>[...old,{op:"add",collection,id,name:newName.trim()}]);setEntityId(id);setNewName("");setMessage("");}catch(e){setMessage(e.message);setMessageOk(false);}};
 const remove=()=>{const id=entity.id;setChanges(old=>{const added=old.some(o=>o.op==="add"&&o.collection===collection&&o.id===id);const next=old.filter(o=>o.collection!==collection||o.id!==id);return added?next:[...next,{op:"remove",collection,id}];});setEntityId("");setScratch({});};
 const canAdd=source.input.mode!=="enrich"&&(collection!=="parties"||domain.allowNewParties);
 const exportDraft=()=>onExport("political-author-review.json",{kind:"political-author-review-export-v1",reviewId:source.reviewId,sourceFingerprint:source.sourceFingerprint,scenarioDate:source.input.date,polityKey:source.polityKey,elapsedReviewMs:elapsed(),savedReview:saved||null,review:result.valid?result:{valid:false,changes,errors:result.errors},canonicalApplyReady:false});
 return <div className="oh-pwp oh-pw-review-dossier">
  <header className="oh-pwp-hero"><div className="oh-pwp-hero-main"><PoliticsFlag url={flag} large/><div><small>{uiString("Detached political review")}</small><h1 data-no-translate>{source.polityKey}</h1><p data-no-translate>{raw.government?.form||uiString("Not set")}</p></div><span className="oh-pwp-state">{stale?uiString("Source changed"):dirty?uiString("Unsaved changes"):saved?.accepted?uiString("Author reviewed"):result.nativeComplete?uiString("Native complete"):uiString("Needs review")}</span></div>
    <PoliticsFacts items={[["Political parties",list(raw.parties).length],["Power blocs",list(raw.powerBlocs).length],["Representation",human(raw.politicalSystem?.representation)],["Issue positions",["parties","powerBlocs"].reduce((n,k)=>n+list(raw[k]).reduce((s,e)=>s+Object.keys(e.politicalResponse?.issues||{}).length,0),0)]]}/>
  </header>
  {stale&&<div className="oh-pwp-card" role="alert"><p>{uiString("Generation changed after this author review. Export or discard the old review before editing the new proposal.")}</p><button type="button" disabled={disabled||saving} onClick={()=>save(false,true)}>{uiString("Discard old review")}</button></div>}
  {card(uiString("Review status"),<><p>{uiString("Generated facts are provisional. Scenario-owned fields are protected. This review does not change scenario canon.")}</p>
   {raw.politicalSystem?.representation==="electoral"&&Number.isSafeInteger(chamber.capacity)&&<><PoliticsMeter label="Legislative accounting" value={chamber.recorded} max={chamber.capacity}/><PoliticsFacts items={[["Unaccounted seats",chamber.unaccounted],["Independent seats",chamber.independentSeats],["Vacant seats",chamber.vacantSeats]]}/></>}
   {issues.length>0&&<div className="oh-pw-review-issues"><strong>{uiString("Needs attention")}</strong><ul>{[...new Set(issues)].map(issue=><li key={issue} data-no-translate>{issue}</li>)}</ul></div>}
   {result.alignmentRequired&&<p>{uiString("Governing alignment remains unresolved.")}</p>}
   {result.nativeComplete&&<p>{uiString("Native completeness satisfied. Historical accuracy still requires author review.")}</p>}
   <small>{uiString("Canonical application is unavailable for detached benchmark drafts.")}</small></>)}
  <PoliticsSections sections={sections} value={section} disabled={saving} onChange={v=>{setSection(v);setEntityId("");setEntityQuery("");setNewName("");}}/>
  {section==="government"&&<div className="oh-pwp-stack">{card(uiString("Executive leadership"),<div className="oh-pwp-pair">{fields("government",null,["headOfState","headOfGovernment","form","ideology","status","approval","stability"],raw.government)}{field("actor",null,"leader",raw)}</div>)}{card(uiString("Political system"),<div className="oh-pwp-pair">{fields("politicalSystem",null,Object.keys(authorReviewFields.politicalSystem),raw.politicalSystem)}</div>)}{card(uiString("Legislative authority"),<div className="oh-pwp-pair">{fields("government",null,["legislature","legislatureSeats","legislatureIndependentSeats","legislatureVacancies","coalitionName","nextElection","rulingPartyIds","coalitionPartyIds"],raw.government)}</div>)}</div>}
  {collection&&<div className="oh-pwp-stack">
    {card(uiString(collection==="parties"?"Political entities":"Bloc directory"),<><input aria-label={uiString("Search political entities")} placeholder={uiString("Search...")} value={entityQuery} onChange={e=>setEntityQuery(e.target.value)}/><div className="oh-pwp-directory">{entities.filter(e=>[e.name,e.shortName,e.ideology].some(v=>String(v??"").toLowerCase().includes(entityQuery.toLowerCase()))).map(e=><button type="button" key={e.id} aria-pressed={e.id===entityId} onClick={()=>setEntityId(e.id===entityId?"":e.id)}><span className="oh-pwp-entity-mark" style={{borderColor:e.color||"var(--oh-ui-accent)"}} data-no-translate>{e.shortName||e.name?.slice(0,2)||"?"}</span><span><strong data-no-translate>{e.name}</strong><small data-no-translate>{e.ideology||uiString("Not set")}</small></span><span data-no-translate>{human(e.role||e.kind)}</span><span data-no-translate>{collection==="parties"&&raw.politicalSystem?.representation==="electoral"?e.seats??uiString("Not set"):e.influence?.percent??uiString("Not set")}</span><span aria-hidden="true">{"\u203A"}</span></button>)}</div>
    {canAdd&&<div className="oh-pw-review-add"><input aria-label={uiString("New political entity name")} value={newName} disabled={blocked} onChange={e=>setNewName(e.target.value)} placeholder={uiString("Name")}/><button type="button" disabled={blocked||!newName.trim()} onClick={add}>{uiString("Add political entity")}</button></div>}</>)}
    {entity&&<React.Fragment key={entity.id}>{card(entity.name,<><div className="oh-pwp-pair">{fields(collection,entity.id,["name","shortName","aliases","leader","ideology",...(collection==="parties"?["role","seats"]:["kind","status"]),...(collection==="parties"&&domain.partyMetric?[domain.partyMetric]:collection==="powerBlocs"?["influence"]:[])],entity)}</div><small data-no-translate>{entity.id}</small></>,<button type="button" onClick={()=>setEntityId("")}>{uiString("Done")}</button>)}
      {card(uiString("Public context"),<div className="oh-pwp-stack">{fields(collection,entity.id,["publicDescription","publicPriorities","publicForeignPolicy","goals","internalStrategy","internalPressure","privateGoal"],entity)}</div>)}
      <IssueReview {...{entity,collection,source,changes,update}} disabled={blocked}/>
      {canAdd&&!list(source.input.baseline?.[collection]).some(e=>e.id===entity.id)&&<button type="button" className="oh-pwp-danger" disabled={blocked} onClick={remove}>{uiString("Remove generated entity")}</button>}
    </React.Fragment>}
  </div>}
  {section==="actor"&&card(uiString("Strategic outlook"),<div className="oh-pwp-pair">{fields("actor",null,["goals","fears","ambitions","domesticPressures"],raw)}</div>)}
  {section==="traits"&&card(uiString("Political behavioral profile"),<div className="oh-pwp-pair">{POLITICAL_TRAIT_REGISTRY.map(t=><div key={t.key} className="oh-pwp-stack"><strong>{t.label}</strong><p>{t.description}</p>{field("traits",null,t.key,raw.traits)}</div>)}</div>)}
  {section==="perceptions"&&card(uiString("Perceptions"),<><select aria-label={uiString("Perception target")} value={selectedPerception} onChange={e=>setPerceptionId(e.target.value)}><option value="">{uiString("Select political actor")}</option>{source.input.knownPolities.filter(k=>k!==source.polityKey).map(k=><option key={k} value={k} data-no-translate>{k}</option>)}</select>{selectedPerception&&<div className="oh-pwp-pair">{fields("perceptions",selectedPerception,Object.keys(authorReviewFields.perceptions),raw.perceptions?.[selectedPerception])}</div>}</>)}
  {message&&<p role={messageOk?"status":"alert"} data-no-translate>{message}</p>}
  <footer className="oh-pwp-card oh-pw-review-command"><div><strong>{dirty?uiString("Unsaved changes"):uiString("Detached review")}</strong><small>{uiString("Save review without changing the scenario.")}</small></div><div className="oh-pwp-save-actions"><button type="button" disabled={!dirty||saving} onClick={discard}>{uiString("Discard changes")}</button>{saved&&!stale&&<button type="button" disabled={disabled||saving||dirty} onClick={()=>save(false,true)}>{uiString("Discard saved review")}</button>}<button type="button" onClick={exportDraft}>{uiString("Export review")}</button><button type="button" className="oh-pwp-save-primary" disabled={blocked||!result.valid} onClick={()=>save()}>{uiString("Save review")}</button><button type="button" className="oh-pwp-save-primary" disabled={blocked||!result.nativeComplete} onClick={()=>save(true)}>{uiString("Accept review")}</button></div></footer>
  <DesignerDraftNavigationDialog navigation={navigation} blocked={disabled||saving} name={source.polityKey} message={message} messageOk={messageOk} description={uiString("Save your detached review before leaving this political profile?")}/>
 </div>;
}

export default function DesignerPoliticalDraftReview({review,details,disabled,designer,active,navigationRef,onSaved,onState,onExport,dirty}){
 const flags=useDesignerScenarioFlags(details,active);
 const [selected,setSelected]=useState(()=>review.report.actors.find(r=>!r.ready)?.polityKey||review.report.actors[0]?.polityKey||"");
 const [search,setSearch]=useState("");
 const [filter,setFilter]=useState("all");
 const source=useMemo(()=>{try{return {value:openAuthorReviewSource(review,selected),error:""};}catch(e){return {value:null,error:e.message};}},[review,selected]);
 const rows=review.report.actors.filter(row=>row.polityKey.toLowerCase().includes(search.toLowerCase())&&(filter==="all"||filter==="pending"&&!row.ready||filter==="ready"&&row.ready));
 return <section className="oh-generation-card oh-pw-author-review">
  <header><h2>{uiString("Political authoring review")}</h2><small>{uiString("Detached proposals")}</small></header>
  <div className="oh-pw-review-layout"><aside className="oh-pw-review-roster"><div className="oh-pw-review-filter"><input type="search" aria-label={uiString("Search political actors")} placeholder={uiString("Search country or group")} value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label={uiString("Assessment status")} value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">{uiString("All profiles")}</option><option value="pending">{uiString("Needs review")}</option><option value="ready">{uiString("Native complete")}</option></select></div>
    {rows.map(row=><button type="button" key={row.polityKey} aria-pressed={selected===row.polityKey} disabled={disabled||dirty&&selected!==row.polityKey} onClick={()=>setSelected(row.polityKey)}><PoliticsFlag url={flags(row.polityKey)}/><span><strong data-no-translate>{row.polityKey}</strong><small>{review.checkpoint.authorReviewsByPolity?.[row.polityKey]?uiString("Review saved"):row.ready?uiString("Native complete"):uiString("Needs review")}</small></span><span aria-hidden="true">{"\u203A"}</span></button>)}
    {!rows.length&&<p>{uiString("No matching political entities.")}</p>}
   </aside>
   {source.value?<DraftDossier key={selected+":"+source.value.sourceFingerprint} {...{review,disabled,designer,active,navigationRef,onSaved,onState,onExport}} source={source.value} flag={flags(selected)}/>:<div className="oh-generation-empty"><p role={source.error?"alert":undefined}>{source.error||uiString("No detached generated proposal.")}</p></div>}
  </div>
 </section>;
}
