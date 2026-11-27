/*! Scenario rules and prompt guidance share the Designer's native draft. */
import React,{useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from "react";
import {PROMPT_EDITOR_SECTIONS,PROMPT_GUIDANCE_DEFAULTS,editablePromptPack,guidanceLimitFor,localizedGuidanceDefaults,materializePromptPack,overLimitEdits} from "../AI/gameplayPrompts.js";
import {guidanceSegmentsFor,promptCharCount} from "../AI/promptGuidance.js";
import {patchPromptGuidance,promptPackFromImport} from "../AI/promptAuthoring.js";
import {generatePromptWriting,planPromptWriting,sameWritingPlan,WRITING_MODES,WRITING_INTENT_CHARS} from "../AI/scenarioPromptWriting.js";
import {promptTranslationsVersion,subscribePromptTranslations} from "../../runtime/promptTranslations.js";
import {saveTextToDisk} from "../../runtime/saveFile.js";
import {acceptFor} from "../../runtime/fileAccept.js";
import {uiString} from "../../runtime/translator.js";
import "./designerRulesAI.css";

const RULES={key:"simulationRules",label:"Simulation Rules",description:"Scenario-wide instructions for how this world should develop."};
const RULE_SEGMENT={id:"rules",label:"Scenario-wide guidance",hint:"Describe the intended simulation, not new engine mechanics."};
const sections=[RULES,...PROMPT_EDITOR_SECTIONS];
const bucket=(tree,section)=>section.type==="root"?tree?.[section.key]??{}:tree?.tasks?.[section.key]??{};
const segmentsFor=section=>section===RULES?[RULE_SEGMENT]:guidanceSegmentsFor(section.key);
const buttonClass="oh-ad-back";
const EMPTY_PACK=Object.freeze({});
function WritingAssistant({form,scenarioId,section,segment,value,englishDefault,busy,onApply}){
 const [mode,setMode]=useState("improve"),[intent,setIntent]=useState(""),[running,setRunning]=useState(false),[proposal,setProposal]=useState(null),[error,setError]=useState("");
 const controller=useRef(null);
 useEffect(()=>()=>{controller.current?.abort();controller.current=null;},[]);
 let plan=null,planError="";
 try{plan=planPromptWriting({form,scenarioId,sectionKey:section.key,segmentId:segment.id,englishDefault,current:value,mode,intent});}catch(e){planError=e.message;}
 const stale=proposal&&!sameWritingPlan(proposal.plan,plan);
 const cancel=()=>{controller.current?.abort();controller.current=null;setRunning(false);};
 const generate=async()=>{
  if(busy||controller.current||!plan)return;
  const token=new AbortController();controller.current=token;setRunning(true);setProposal(null);setError("");
  try{
   const result=await generatePromptWriting(plan,{signal:token.signal});
   if(controller.current===token&&!token.signal.aborted)setProposal({plan,result});
  }catch(e){if(controller.current===token&&!token.signal.aborted)setError(e.message||"Writing assistance failed.");}
  finally{if(controller.current===token){controller.current=null;setRunning(false);}}
 };
 const apply=()=>{if(busy||running||!proposal||stale||!proposal.result.proposal)return;onApply(proposal.result.proposal);setProposal(null);};
 return <aside className="oh-ad-card oh-rules-assistant">
  <header><div><h2><span className="oh-rules-spark" aria-hidden="true">&#10023;</span> Writing assistant</h2><p>Use your configured AI to draft or review the selected passage.</p></div></header>
  <div className="oh-rules-modes">{WRITING_MODES.map(m=><button type="button" className={buttonClass} key={m.key} aria-pressed={mode===m.key} disabled={busy||running} onClick={()=>{setMode(m.key);setProposal(null);setError("");}}>{m.label}</button>)}</div>
  <label className="oh-ad-field"><span>What would you like to change?</span><textarea rows={4} aria-label={uiString("Writing brief")} maxLength={WRITING_INTENT_CHARS} value={intent} disabled={busy||running} onChange={e=>setIntent(e.target.value)} placeholder={uiString("Describe your intended simulation behaviour...")} data-no-translate/><small data-no-translate>{intent.length} / {WRITING_INTENT_CHARS}</small></label>
  <p>One selected passage and bounded scenario context are sent to your AI. Provider fallback and request accounting still apply. Nothing is saved automatically.</p>
  {plan&&mode!=="review"&&<div className="oh-rules-budget"><span>Maximum AI proposal</span><strong data-no-translate>{plan.limit}</strong></div>}
  {plan&&mode!=="review"&&promptCharCount(value)>plan.limit&&<p>This passage exceeds the assistant's output budget. Review any shortening carefully; manual editing is unaffected.</p>}
  {running?<button type="button" className={buttonClass} onClick={cancel}>Cancel request</button>:<button className="oh-ad-primary" type="button" disabled={busy||!plan} onClick={generate}>{mode==="review"?"Review passage":"Generate proposal"}</button>}
  {!plan&&planError&&<p role="status">{planError}</p>}
  {error&&<div role="alert" className="oh-ad-error">{error}</div>}
  {running&&<p role="status">Waiting for the writing assistant...</p>}
  {proposal&&<div className="oh-rules-review" role="region" aria-label={uiString("Writing proposal")}>
   <h3>{proposal.plan.mode==="review"?"Review findings":"Review proposal"}</h3>
   {stale&&<div role="alert" className="oh-ad-error">The passage or scenario context changed. Generate a new proposal before applying.</div>}
   {proposal.result.proposal&&<div className="oh-rules-comparison"><div><strong>Original</strong><pre data-no-translate>{proposal.plan.current||"(Empty)"}</pre></div><div><strong>Proposed text</strong><pre data-no-translate>{proposal.result.proposal}</pre><small data-no-translate>{promptCharCount(proposal.result.proposal)} / {proposal.plan.limit}</small></div></div>}
   {proposal.result.notes.length>0&&<ul>{proposal.result.notes.map((note,i)=><li data-no-translate key={i}>{note}</li>)}</ul>}
   <div className="oh-rules-actions">{proposal.result.proposal&&<button type="button" className="oh-ad-primary" disabled={busy||stale||running} onClick={apply}>Apply to draft</button>}<button type="button" className={buttonClass} onClick={()=>setProposal(null)}>Dismiss</button></div>
  </div>}
  <p>Leaving this passage cancels a pending request and discards unapplied proposals.</p>
 </aside>;
}
export default function DesignerRulesAIWorkspace({form,details,onChange,busy}){
 useSyncExternalStore(subscribePromptTranslations,promptTranslationsVersion,promptTranslationsVersion);
 const [sectionKey,setSectionKey]=useState(RULES.key),[segmentId,setSegmentId]=useState(RULE_SEGMENT.id),[transfer,setTransfer]=useState(null),[transferring,setTransferring]=useState(false);
 const file=useRef(null),latest=useRef(null),transferToken=useRef(null);
 const scenarioId=details?.scenario?.id??"";
 const pack=form.prompts??EMPTY_PACK,bypass=pack.bypassLengthLimit===true;
 useLayoutEffect(()=>{latest.current={pack,scenarioId,busy};},[pack,scenarioId,busy]);
 useEffect(()=>()=>{transferToken.current=null;},[]);
 const section=sections.find(s=>s.key===sectionKey)??RULES,segments=segmentsFor(section),segment=segments.find(s=>s.id===segmentId)??segments[0];
 const english=bucket(PROMPT_GUIDANCE_DEFAULTS,section),defaults=bucket(localizedGuidanceDefaults(),section),edits=bucket(pack.guidance,section);
 const current=section===RULES?form.simulationRules??"":typeof edits[segment.id]==="string"?edits[segment.id]:defaults[segment.id]??"";
 const isEdited=s=>typeof edits[s.id]==="string"&&edits[s.id].trim()!==(defaults[s.id]??"").trim()&&edits[s.id].trim()!==(english[s.id]??"").trim();
 const edited=section===RULES?!!current.trim():isEdited(segment);
 const over=overLimitEdits(pack.guidance,bypass),limit=section===RULES?null:guidanceLimitFor(section.key,segment.id),count=promptCharCount(current);
 const invalid=limit!==null&&!bypass&&count>limit;
 const update=(value,options)=>{if(busy||transferring)return;section===RULES?onChange("simulationRules",value,options):onChange("prompts",patchPromptGuidance(pack,section,segment.id,value),options);};
 const choose=s=>{setSectionKey(s.key);setSegmentId(segmentsFor(s)[0].id);};
 const importPack=async event=>{
  const selected=event.target.files?.[0];event.target.value="";
  if(!selected||busy||transferToken.current)return;
  const token={},base=pack;transferToken.current=token;setTransferring(true);setTransfer(null);
  try{
   const next=editablePromptPack(promptPackFromImport(JSON.parse(await selected.text())));
   if(transferToken.current!==token)return;
   if(latest.current.scenarioId!==scenarioId||latest.current.pack!==base||latest.current.busy)throw new Error("The prompt draft changed during import. Try again.");
   onChange("prompts",next);
   setTransfer({error:false,text:"Imported prompt guidance into the shared draft. Save the scenario to keep it."});
  }catch(e){if(transferToken.current===token)setTransfer({error:true,text:e.message});}
  finally{if(transferToken.current===token){transferToken.current=null;setTransferring(false);}}
 };
 const exportPack=async()=>{
  if(busy||transferring||over.length)return;
  try{
   await saveTextToDisk(JSON.stringify({schema:"open-historia-prompt-pack",version:2,exportedAt:new Date().toISOString(),scenario:{id:scenarioId,name:form.name},prompts:materializePromptPack(pack)},null,2),scenarioId+"-prompts.json");
   setTransfer({error:false,text:"Exported every editable prompt passage. Technical contracts remain app-owned."});
  }catch(e){setTransfer({error:true,text:e.message});}
 };
 const disabled=busy||transferring;
 return <div className="oh-ad-overview oh-rules">
  <section className="oh-ad-intro"><div className="oh-ad-kicker">Configuration</div><h1>Rules &amp; AI</h1><p>Shape the behaviour of the simulation and its AI-written content.</p></section>
  <div className="oh-rules-toolbar oh-ad-card"><div><strong>Prompt pack</strong><p>Import or export editable guidance only. The scenario-wide Simulation Rules are saved with the world, not in this pack.</p></div><div className="oh-rules-actions"><button type="button" className={buttonClass} disabled={disabled||over.length>0} onClick={exportPack}>Export all prompts</button><button type="button" className={buttonClass} disabled={disabled} onClick={()=>file.current?.click()}>Import all prompts</button><input ref={file} type="file" hidden accept={acceptFor(".json,application/json")} onChange={importPack}/></div></div>
  {transfer&&<p role={transfer.error?"alert":"status"} className={transfer.error?"oh-ad-error":"oh-ad-note"}>{transfer.text}</p>}
  {over.length>0&&<div role="alert" className="oh-ad-error">Some prompt passages exceed their limits. Shorten or reset them before saving or exporting.</div>}
  <div className="oh-rules-layout">
   <nav className="oh-ad-card oh-rules-directory" aria-label={uiString("Guidance sections")}><h2>Guidance</h2>{sections.map(s=><button type="button" key={s.key} aria-pressed={section.key===s.key} className={buttonClass} disabled={disabled} onClick={()=>choose(s)}><span>{s.label}</span>{over.some(o=>o.sectionKey===s.key)&&<span className="oh-rules-over" aria-label={uiString("Over limit")}>!</span>}</button>)}</nav>
   <div className="oh-rules-centre"><section className="oh-ad-card oh-rules-editor">
    <header><div><h2>{section.label}</h2><p>{section.description}</p></div></header>
    {section!==RULES&&<div className="oh-rules-passages">{segments.map(s=><button type="button" key={s.id} aria-pressed={s.id===segment.id} className={buttonClass} disabled={disabled} onClick={()=>setSegmentId(s.id)}>{s.label}{over.some(o=>o.sectionKey===section.key&&o.segmentId===s.id)?" !":isEdited(s)?" *":""}</button>)}</div>}
    <label className="oh-ad-field"><strong>{segment.label}</strong><small>{segment.hint}</small><textarea rows={12} data-no-translate aria-label={uiString(segment.label)} aria-invalid={invalid||undefined} disabled={disabled} value={current} onChange={e=>update(e.target.value)}/></label>
    <div className="oh-rules-count"><span>{edited?"Edited":"Default"}{invalid&&<strong className="oh-rules-over"> &middot; Over limit</strong>}</span><span data-no-translate>{count}{limit!==null?" / "+limit:""}</span></div>
    {section!==RULES&&<div className="oh-rules-actions"><button type="button" className={buttonClass} disabled={disabled||typeof edits[segment.id]!=="string"} onClick={()=>update(null)}>Reset to default</button><button type="button" className={buttonClass} disabled={disabled||!segments.some(s=>typeof edits[s.id]==="string")} onClick={()=>onChange("prompts",patchPromptGuidance(pack,section,null,null))}>Reset every passage in this section</button></div>}
   </section>
   <section className="oh-ad-card oh-rules-contract"><h2>Application-owned contracts</h2><p>Only author guidance is editable. Technical prompts, output schemas and map rules stay current with the app. Each editable passage has its existing native character limit.</p><label><input type="checkbox" checked={bypass} disabled={disabled} onChange={e=>onChange("prompts",{...pack,bypassLengthLimit:e.target.checked})}/><span><strong>Bypass prompt length limit</strong><small>Passages can be any length. Players are warned when they start a game that it will use a lot more tokens.</small></span></label></section></div>
   <WritingAssistant key={scenarioId+":"+section.key+":"+segment.id} form={form} scenarioId={scenarioId} section={section} segment={segment} value={current} englishDefault={english[segment.id]??""} busy={disabled} onApply={value=>update(value,{discrete:true})}/>
  </div>
 </div>;
}
