/*! Military assessment studio; the native assessor is shared with the engine. */
import { matchesCountrySearch } from "../../runtime/countrySearch.js";
import React,{useEffect,useRef,useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {saveTextToDisk} from "../../runtime/saveFile.js";
import {loadScenarioDetails,downloadScenarioJsonAsset,saveScenario} from "../../runtime/library.js";
import {ERA_LABELS} from "../../runtime/warSettings.js";
import {MILITARY_RATED_FIELDS,MILITARY_BATCH_MOST} from "../AI/militaryRating.js";
import {usePoliticsDomain,PoliticsFlag,useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import {militaryEntryId} from "./designerMilitaryDraft.js";
import {MILITARY_RUN_CEILING,militaryGenerationInput,militaryGenerationTargets,militaryGenerationNeedsRating,newMilitaryCheckpoint,validMilitaryCheckpoint,militaryReview,militaryReviewSummary,nextStagedMilitaryRequest,readMilitaryCheckpoint,saveMilitaryCheckpoint,clearMilitaryCheckpoint,runMilitaryAssessment,retryMilitaryIncomplete,selectMilitaryProposal,planMilitaryAssessmentApply} from "./militaryGeneration.js";
import "./designerMilitaryGeneration.css";

const emptyDefinition={custom:false};
const labels={quality:"Troop quality",technology:"Technology",land:"Land capability",sea:"Naval capability",air:"Air capability",spending:"Relative spending",manpowerShare:"Mobilisable manpower",cavalryShare:"Armour / cavalry mix",siegeShare:"Artillery / siege mix",readiness:"Military readiness",population:"Population"};
const descriptions={quality:"Training and fighting ability",technology:"Equipment relative to the era",land:"Strength on land",sea:"Strength at sea",air:"Strength in the air",spending:"Funding per soldier",manpowerShare:"Share of population",cavalryShare:"Share of the army",siegeShare:"Share of the army"};
const sources={statistics:"Statistics baseline",legacy:"Legacy population",group:"Group population",missing:"Missing population",invalid:"Invalid population baseline"};
const fmt=v=>v==null?"—":Number(v).toLocaleString("en-US",{maximumFractionDigits:2});
const shown=(key,v)=>v==null?"—":fmt(["cavalryShare","siegeShare"].includes(key)?v*100:v)+(["manpowerShare","cavalryShare","siegeShare"].includes(key)?"%":"");
const tableFields=["quality","technology","land","sea","air","spending","readiness"];
const reviewStatus=r=>!r?.attempted?"Awaiting assessment":!r.complete?"Incomplete assessment":Object.keys(r.changes).length?"Changes proposed":"Assessed - unchanged";
function ReviewRating({field,row,review}){
 const changed=Object.hasOwn(review?.changes??{},field);
 return <span className="oh-mg-rating" data-changed={changed||undefined} data-selected={changed&&review.selected.includes(field)||undefined} data-no-translate>{shown(field,row.military?.[field])}{changed&&<><span aria-hidden="true"> {"\u2192"} </span><strong>{shown(field,review.changes[field])}</strong></>}</span>;
}
const cardTitle=(title,desc)=><header><h2>{title}</h2>{desc&&<small>{desc}</small>}</header>;
function Meter({value,total}){return <div className="oh-military-track"><i style={{width:100*value/Math.max(1,total)+"%"}}/></div>;}
function ReviewDetail({entry,review,disabled,onSelect,onClose}){
 const row=entry,changes=review?.changes??{},selected=review?.selected??[];
 return <section className="oh-mg-detail" aria-label="Assessment comparison"><div className="oh-mg-detail-head"><div><strong data-no-translate>{row.name}</strong><small>{review?"Compare current and proposed figures.":"Current scenario figures."}</small></div><button type="button" onClick={onClose}>Close</button></div>
  <div className="oh-mg-comparison"><div className="oh-mg-comparison-head"><span>Capability</span><span>Current</span><span>Proposed</span><span>Accept</span></div>
  {[...MILITARY_RATED_FIELDS,"readiness"].map(key=><div key={key}><span>{labels[key]}</span><strong data-no-translate>{shown(key,row.military?.[key])}</strong><strong data-changed={Object.hasOwn(changes,key)||undefined} data-no-translate>{shown(key,review?.proposal?.military?.[key])}</strong><span>{Object.hasOwn(changes,key)?<input type="checkbox" aria-label={uiString("Accept")+" "+uiString(labels[key])} checked={selected.includes(key)} disabled={disabled} onChange={e=>onSelect(review.id,key,e.target.checked)}/>:"—"}</span></div>)}</div>
  <div className="oh-mg-pop-review"><div><strong>Population</strong><small>{sources[row.populationSource]}</small></div><strong data-no-translate>{row.population?fmt(row.population):"—"}</strong>{row.populationConflict&&<p role="status">Statistics takes precedence. Legacy fallback: <span data-no-translate>{fmt(row.legacyPopulation)}</span>. Both authored values remain unchanged.</p>}
  {Object.hasOwn(changes,"population")&&<label><input type="checkbox" checked={selected.includes("population")} disabled={disabled} onChange={e=>onSelect(review.id,"population",e.target.checked)}/> Accept estimated population: <strong data-no-translate>{fmt(changes.population)}</strong> <small>{row.group?"Group population":"Statistics baseline"}</small></label>}</div>
 </section>;
}
export default function DesignerMilitaryGeneration({details,definition=emptyDefinition,blockedByUnsavedContext,parentBusy,onDetailsChange,onDomainState,onStatistics}){
 const id=details?.scenario?.id??"";
 const input=militaryGenerationInput(details,definition),rows=input.roster;
 const [cp,setCp]=useState(null),[loaded,setLoaded]=useState(false),[mode,setMode]=useState("missing"),[budget,setBudget]=useState("5"),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState(""),[storageError,setStorageError]=useState(false);
 const [applying,setApplying]=useState(false);
 const [search,setSearch]=useState(""),[filter,setFilter]=useState("all"),[selected,setSelected]=useState(""),[page,setPage]=useState(0),[paused,setPaused]=useState(false);
 const pause=useRef(false),running=useRef(false);
 usePoliticsDomain(onDomainState,busy,false);
 const flags=useDesignerScenarioFlags(details,true);
 useEffect(()=>{
  try{const saved=readMilitaryCheckpoint(id);setCp(saved);if(saved?.mode==="all")setMode("all");}
  catch(e){setError(String(e?.message??e));setStorageError(true);}
  finally{setLoaded(true);}
 },[id]);
 const valid=cp&&validMilitaryCheckpoint(cp,input);
 const reviews=valid?militaryReview(cp):[];
 const reviewMap=new Map(reviews.map(r=>[r.id,r]));
 const complete=rows.filter(r=>!militaryGenerationNeedsRating(input,r)).length;
 const populationKnown=rows.filter(r=>r.population>0).length;
 const conflicts=rows.filter(r=>r.populationConflict).length,invalid=rows.some(r=>r.populationSource==="invalid");
 const targets=militaryGenerationTargets(input,mode).length;
 const summary=militaryReviewSummary(reviews);
 const remaining=valid?summary.remaining:targets;
 const incomplete=summary.incomplete;
 const count=summary.selected;
 const max=Number(budget),validBudget=Number.isInteger(max)&&max>=1&&max<=MILITARY_RUN_CEILING;
 const blocked=parentBusy||blockedByUnsavedContext||!loaded||storageError||invalid||!id;
 const current=rows.find(r=>militaryEntryId(r)===selected);
 const persist=next=>{try{saveMilitaryCheckpoint(next);setCp(next);setStorageError(false);return true;}catch(e){setCp(next);setError(String(e?.message??e));setStorageError(true);return false;}};
 const getFresh=async()=>{
  const [fresh,def]=await Promise.all([loadScenarioDetails(id),downloadScenarioJsonAsset(id,"stats")]);
  const next=militaryGenerationInput(fresh,def);
  if(!validMilitaryCheckpoint(newMilitaryCheckpoint(input,"missing"),next))throw Error("Scenario assessment inputs changed. Reopen this workspace.");
  return {fresh,def};
 };
 const run=async(retry=false)=>{
  if(blocked||busy||running.current||!validBudget||cp&&!valid||!cp&&!targets)return;
  running.current=true;setBusy(true);setPaused(false);pause.current=false;setError("");setMessage("");
  try{
   await getFresh();
   const start=retry?retryMilitaryIncomplete(cp):cp??newMilitaryCheckpoint(input,mode);
   if(!persist(start))return;
   const next=await runMilitaryAssessment(start,{budget:max,shouldPause:()=>pause.current,onCheckpoint:setCp,persist:next=>{if(!persist(next))throw Error("Could not save military assessment checkpoint.");}});
   setCp(next);
   const result=militaryReviewSummary(militaryReview(next));
   if(next.lastError)setMessage("Generation stopped. Saved proposals remain available for review.");
   else if(nextStagedMilitaryRequest(next))setMessage("Generation progress saved. Continue generation to assess the remaining entities.");
   else if(result.incomplete)setMessage("All entities attempted. Retry incomplete assessments or review the available proposals.");
   else if(!result.changed)setMessage("Assessment finished. No changed figures were proposed; nothing needs to be applied.");
   else setMessage("Assessment finished. Review the proposed changes, then Apply to scenario.");
   if(next.lastError)setError(next.lastError);
  }catch(e){setError(String(e?.message??e));}
  finally{running.current=false;setBusy(false);}
 };
 const exportCheckpoint=async()=>{
  if(!cp)return;
  try{await saveTextToDisk(JSON.stringify(cp,null,2),"military-assessment-checkpoint.json");}
  catch(e){setError(String(e?.message??e));}
 };
 const discard=()=>{
  if(busy||running.current||!window.confirm(uiString("Discard this military assessment checkpoint?")))return;
  try{clearMilitaryCheckpoint(id);setCp(null);setStorageError(false);setError("");setMessage("");}
  catch(e){setError(String(e?.message??e));setStorageError(true);}
 };
 const select=(key,field,checked)=>{if(valid&&!busy&&!blocked)persist(selectMilitaryProposal(cp,key,field,checked));};
 const apply=async()=>{
  if(blocked||busy||running.current||!valid||!count)return;
  if(!window.confirm([remaining||incomplete?uiString("This assessment is incomplete. Applying now will end the run and leave unassessed figures unchanged."):"",uiString("Apply the selected military assessments? Unselected proposals will be discarded. Existing campaigns are unaffected.")].filter(Boolean).join("\n\n")))return;
  running.current=true;setBusy(true);setApplying(true);setError("");setMessage("");
  try{
   const {fresh,def}=await getFresh(),plan=planMilitaryAssessmentApply(fresh,def,cp);
   if(plan.error)throw Error(plan.error);
   const saved=await saveScenario(id,{worldPatch:plan.worldPatch});onDetailsChange(saved);
   clearMilitaryCheckpoint(id);setCp(null);setMessage("Selected military assessments applied.");
  }catch(e){setError(String(e?.message??e));}
  finally{running.current=false;setBusy(false);setApplying(false);}
 };
 const filtered=rows.filter(row=>{
  const r=reviewMap.get(militaryEntryId(row));
  return (!search||matchesCountrySearch(search,row.name,row.code))&&(filter==="all"||filter==="missing"&&(militaryGenerationNeedsRating(input,row)||!row.population)||filter==="conflicts"&&row.populationConflict||filter==="proposals"&&r?.proposal||filter==="incomplete"&&r?.attempted&&!r.complete);
 }).sort((a,b)=>a.name.localeCompare(b.name));
 const pageSize=20,last=Math.max(0,Math.ceil(filtered.length/pageSize)-1),index=Math.min(page,last);
 return <div className="oh-military-config oh-mg-studio">
  <div className="oh-war-scroll"><div className="oh-war-page oh-mg-page">
   <header className="oh-war-heading"><div><small>Military generation</small><h1>Military assessment studio</h1><p>Establish a consistent military capability scale for the entire scenario.</p></div><span className="oh-war-scope">{cp?valid?"Generation progress saved":"Checkpoint needs review":!rows.length?"No military profiles available.":complete===rows.length?"All military profiles complete":"Military ratings incomplete"}</span></header>
   <div className="oh-war-summary">{[["Assessment roster",rows.length,rows.filter(r=>!r.group).length+" / "+rows.filter(r=>r.group).length+" "+uiString("Polities / groups")],["Complete profiles",complete+" / "+rows.length,uiString("Core rating coverage")],["Population known",populationKnown+" / "+rows.length,uiString("Independent population coverage")],["Military era",uiString(ERA_LABELS[input.era]??"Automatic"),input.date]].map(([label,value,note])=><div key={label}><small>{label}</small><strong data-no-translate>{value}</strong><span data-no-translate>{note}</span></div>)}</div>
   {blockedByUnsavedContext&&<div className="oh-military-card" role="status"><strong>Save scenario changes before generating or applying assessments.</strong><p>Military assessment depends on the saved date, rules and Statistics baselines.</p></div>}
   {invalid&&<div className="oh-military-card" role="alert">Repair invalid population baselines in Statistics before generating.</div>}
   {cp&&!valid&&<div className="oh-military-card" role="alert">The saved assessment no longer matches this scenario. Discard it to start a new assessment.</div>}
   <div className="oh-mg-grid">
    <section className="oh-military-card oh-mg-strategy">{cardTitle("Assessment strategy","Choose how to handle existing data")}
     <fieldset disabled={busy||blocked||Boolean(cp)} className="oh-mg-modes">{[["missing","Fill missing figures","Complete unfinished profiles without replacing existing values."],["all","Reassess the entire world","Generate a fresh comparative scale. All replacements require review."]].map(([key,title,desc])=><label key={key} data-selected={mode===key||undefined}><input type="radio" name="military-assessment-mode" checked={mode===key} onChange={()=>setMode(key)}/><div><strong>{title}</strong><small>{desc}</small></div></label>)}</fieldset>
     <label className="oh-mg-budget"><span>Maximum AI requests this run</span><input aria-label="Maximum AI requests this run" type="number" min={1} max={MILITARY_RUN_CEILING} step={1} value={budget} disabled={busy||blocked} onChange={e=>setBudget(e.target.value)}/><small>Up to 20 entities per request.</small></label>
     <div className="oh-mg-inset"><strong>{applying?"Applying assessments":busy?"Assessment in progress":"Run preview"}</strong><span data-no-translate>{remaining} {uiString("entities awaiting assessment")}</span><small>{remaining?uiString("Estimated minimum requests")+": "+Math.ceil(remaining/MILITARY_BATCH_MOST):uiString("No further requests necessary for this worklist.")}</small>
      {validBudget&&remaining>max*MILITARY_BATCH_MOST&&<p role="status">{uiString("This request limit cannot cover the remaining roster. Continue generation in another batch.")}</p>}
      {valid&&<><Meter value={reviews.length-remaining} total={reviews.length}/><div className="oh-mg-run-counts"><div><small>Requests used</small><strong data-no-translate>{cp.calls} / {MILITARY_RUN_CEILING}</strong></div><div><small>Complete assessments</small><strong data-no-translate>{summary.complete}</strong></div><div><small>Need attention</small><strong data-no-translate>{incomplete}</strong></div></div>{incomplete>0&&<button type="button" disabled={busy||blocked||cp.calls>=MILITARY_RUN_CEILING||!validBudget} onClick={()=>run(true)}>Retry incomplete assessments</button>}</>}
     </div>
    </section>
    <section className="oh-military-card oh-mg-coverage">{cardTitle("What the AI assesses","Required field coverage")}{MILITARY_RATED_FIELDS.map(key=>{const n=rows.filter(r=>r.military?.[key]!=null).length;return <div className="oh-mg-coverage-row" key={key}><div><strong>{labels[key]}</strong><small>{descriptions[key]}</small></div><Meter value={n} total={rows.length}/><span data-no-translate>{n} / {rows.length}</span></div>;})}<div className="oh-mg-coverage-row"><div><strong>Military readiness</strong><small>{input.includeReadiness?"Required field coverage":"Optional preparedness rating"}</small></div><Meter value={rows.filter(r=>r.military?.readiness!=null).length} total={rows.length}/><span data-no-translate>{rows.filter(r=>r.military?.readiness!=null).length} / {rows.length}</span></div><p>{input.includeReadiness?"Military readiness is required for complete national assessments because the Statistics layout uses it. Unknown readings remain unassessed.":"Readiness is optional and is not required for profile completeness."}</p></section>
   </div>
   <section className="oh-military-card oh-mg-population">{cardTitle("Population dependencies","Statistics owns demographics")}
    <div className="oh-mg-pop-counts">{Object.entries(sources).filter(([key])=>key!=="invalid").map(([key,label])=><div key={key}><small>{label}</small><strong data-no-translate>{rows.filter(r=>r.populationSource===key).length}</strong></div>)}<button type="button" aria-pressed={filter==="conflicts"} onClick={()=>{setFilter("conflicts");setPage(0);}}><small>Conflicting population</small><strong data-no-translate>{conflicts}</strong></button></div>
    <div className="oh-mg-pop-note"><p>Existing populations are protected. New estimates require separate approval. National estimates go to Statistics baselines.</p><button type="button" disabled={busy||parentBusy} onClick={onStatistics}>Manage starting statistics →</button></div>
   </section>
   <section className="oh-military-card oh-mg-scope"><strong>Outside the generation scope</strong><div>{["Warfare rules","Starting fronts","Placed formations","Custom unit types","Mobilisation curves","War weariness"].map(s=><span key={s}>{s}</span>)}</div></section>
   <section className="oh-military-card oh-mg-review">{cardTitle("Assessment review",valid?"Current to proposed values (not yet applied)":"Current scenario values")}
    {valid&&<div className="oh-mg-review-summary" role="status"><span>{summary.changed} {uiString("profiles with proposed changes")}</span><span>{summary.unchanged} {uiString("assessed without changes")}</span><span>{remaining} {uiString("awaiting assessment")}</span><span>{incomplete} {uiString("incomplete assessments")}</span></div>}
    {valid&&<p>Only selected changes will be written when you choose Apply to scenario. Existing campaigns are unaffected. Click a profile to review individual fields.</p>}
    <div className="oh-mg-filters"><input type="search" aria-label="Search military assessments" placeholder={uiString("Search country or group")} value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><select aria-label="Assessment status" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}>{[["all","All profiles"],["missing","Missing figures or population"],["conflicts","Population conflicts"],["proposals","With proposals"],["incomplete","Incomplete assessments"]].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></div>
    <div className="oh-mg-table-scroll"><div className="oh-mg-table-head"><span>Polity</span>{tableFields.map(k=><span key={k}>{labels[k]}</span>)}<span>Status</span></div>
    {filtered.slice(index*pageSize,(index+1)*pageSize).map(row=>{const key=militaryEntryId(row),r=reviewMap.get(key);return <button type="button" className="oh-mg-row" aria-pressed={selected===key} key={key} onClick={()=>setSelected(selected===key?"":key)}><span><PoliticsFlag url={row.group?null:flags(row.key)}/><strong data-no-translate>{row.name}</strong></span>{tableFields.map(k=><ReviewRating key={k} field={k} row={row} review={r}/>)}<span>{r?reviewStatus(r):militaryGenerationNeedsRating(input,row)?"Missing ratings":row.populationConflict?"Population conflict":!row.population?"Missing population":"Complete"} ›</span></button>;})}
    {!filtered.length&&<p>No results.</p>}</div>
    <div className="oh-mg-pagination"><small data-no-translate>{filtered.length?index*pageSize+1:0}–{Math.min(filtered.length,(index+1)*pageSize)} / {filtered.length}</small><button type="button" disabled={index===0} onClick={()=>setPage(index-1)}>Previous</button><button type="button" disabled={index>=last} onClick={()=>setPage(index+1)}>Next</button></div>
    {current&&<ReviewDetail entry={current} review={reviewMap.get(selected)} disabled={busy||blocked} onSelect={select} onClose={()=>setSelected("")}/>}
   </section>
   {message&&<p role="status">{message}</p>}{error&&<p role="alert" className="oh-starting-error">{error}</p>}
   {storageError&&<section className="oh-military-card"><p role="alert">Checkpoint storage is unavailable or unreadable. Generation is blocked to protect paid work.</p>{cp&&<button type="button" disabled={busy} onClick={()=>persist(cp)}>Retry saving checkpoint</button>}</section>}
  </div></div>
  <footer className="oh-war-command oh-mg-footer"><div><strong>{valid?count+" "+uiString("changes selected"):"Existing campaigns remain unaffected."}</strong><small>{valid&&incomplete?"Incomplete assessments remain visible for review.":"Generation is staged. Only Apply to scenario writes accepted figures."}</small></div><div className="oh-mg-actions">{cp&&<button type="button" disabled={busy} onClick={exportCheckpoint}>Export checkpoint</button>}{(cp||storageError)&&<button type="button" disabled={busy} onClick={discard}>Discard checkpoint</button>}{applying?<button type="button" disabled>Applying assessments</button>:busy?<button type="button" disabled={paused} onClick={()=>{pause.current=true;setPaused(true);}}>{paused?"Pausing after batch":"Pause after batch"}</button>:<button type="button" className="oh-ad-primary" disabled={blocked||!validBudget||Boolean(cp&&!valid)||!remaining||Boolean(cp&&cp.calls>=MILITARY_RUN_CEILING)} onClick={()=>run()}>{cp?"Continue generation":"Generate assessments"}</button>}<button type="button" className="oh-ad-primary" disabled={blocked||busy||!valid||!count} onClick={apply}>Apply to scenario</button></div></footer>
 </div>;
}
