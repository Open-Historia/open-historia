/*! Scenario rules and prompt guidance share the Designer's native draft. */
import React,{useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from "react";
import DesignerDocumentEditor from "./DesignerDocumentEditor.jsx";
import {PROMPT_EDITOR_SECTIONS,PROMPT_GUIDANCE_DEFAULTS,editablePromptPack,guidanceLimitFor,localizedGuidanceDefaults,materializePromptPack,overLimitEdits} from "../AI/gameplayPrompts.js";
import {guidanceSegmentsFor,promptCharCount} from "../AI/promptGuidance.js";
import {patchPromptGuidance,promptPackFromImport} from "../AI/promptAuthoring.js";
import {generatePromptWriting,planPromptWriting,sameWritingPlan,applyPromptWriting,validatePromptWriting,WRITING_MODES,WRITING_INTENT_CHARS} from "../AI/scenarioPromptWriting.js";
import {promptTranslationsVersion,subscribePromptTranslations} from "../../runtime/promptTranslations.js";
import {saveTextToDisk} from "../../runtime/saveFile.js";
import {acceptFor} from "../../runtime/fileAccept.js";
import {uiString} from "../../runtime/translator.js";
import {documentOutline} from "../../runtime/documentOutline.js";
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
 const [followup,setFollowup]=useState("");
 const [scope,setScope]=useState(null);
 const headings=section===RULES?documentOutline(value):[];
 const selectedHeading=scope?headings.find(h=>h.start===scope.start&&h.header===scope.header):null;
 useEffect(()=>()=>{controller.current?.abort();controller.current=null;},[]);
 const planArgs={form,scenarioId,sectionKey:section.key,segmentId:segment.id,englishDefault,current:value,mode,intent,scope};
 let plan=null,planError="";
 try{plan=planPromptWriting(planArgs);}catch(e){planError=e.message;}
 const stale=proposal&&!sameWritingPlan(proposal.plan,plan);
 const previewVersion=p=>({result:p.result,validationPlan:p.validationPlan});
 const appendVersion=(p,result,validationPlan)=>({...p,result,validationPlan,past:[...p.past,previewVersion(p)].slice(-12),future:[],editing:false});
 const discard=()=>{setProposal(null);setFollowup("");setError("");};
 const editPreview=text=>setProposal(p=>p?{...p,result:{...p.result,proposal:text},past:p.editing?p.past:[...p.past,previewVersion(p)].slice(-12),future:[],editing:true}:p);
 const replayPreview=redo=>setProposal(p=>{
  if(!p)return p;
  const stack=redo?p.future:p.past,next=stack.at(-1);
  if(!next)return p;
  return {...p,...next,past:redo?[...p.past,previewVersion(p)].slice(-12):p.past.slice(0,-1),future:redo?p.future.slice(0,-1):[...p.future,previewVersion(p)],editing:false};
 });
 const cancel=()=>{controller.current?.abort();controller.current=null;setRunning(false);};
 let previewError="";
 if(proposal?.plan.mode!=="review"&&proposal)try{validatePromptWriting(proposal.result,proposal.validationPlan);}catch(e){previewError=e.message;}
 let refinePlan=null,refineError="";
 if(proposal&&proposal.plan.mode!=="review"&&!stale&&followup.trim())try{refinePlan=planPromptWriting({...planArgs,priorProposal:proposal.result.proposal,followup});}catch(e){refineError=e.message;}
 const generate=async(refine=false)=>{
  const request=refine?refinePlan:plan;
  if(busy||controller.current||!request||(refine&&stale))return;
  const token=new AbortController();controller.current=token;setRunning(true);setError("");
  if(!refine)discard();
  try{
   const result=await generatePromptWriting(request,{signal:token.signal});
   if(controller.current===token&&!token.signal.aborted){
    if(refine){setProposal(p=>p?appendVersion(p,result,request):p);setFollowup("");}
    else setProposal({plan:request,result,validationPlan:request,past:[],future:[],editing:false});
   }
  }catch(e){if(controller.current===token&&!token.signal.aborted)setError(e.message||"Writing assistance failed.");}
  finally{if(controller.current===token){controller.current=null;setRunning(false);}}
 };
 const apply=()=>{if(busy||running||!proposal||stale||previewError||!proposal.result.proposal)return;const validated=validatePromptWriting(proposal.result,proposal.validationPlan);onApply(applyPromptWriting(proposal.plan,value,validated.proposal));discard();};
 return <section className="oh-rules-assistant">
  <header><div><h2><span className="oh-rules-spark" aria-hidden="true">&#10023;</span> Writing assistant</h2><p>Use your configured AI to draft or review the selected passage.</p></div></header>
  {!proposal&&<>
  {section===RULES&&(headings.length>0||scope)&&<label className="oh-ad-field oh-rules-scope"><span>Writing scope</span><select aria-label={uiString("Writing scope")} value={scope?(selectedHeading?String(scope.start):"stale"):""} disabled={busy||running||!!proposal} onChange={e=>{const h=headings.find(x=>String(x.start)===e.target.value);setScope(h?{start:h.start,header:h.header}:null);discard();}}>
   <option value="">Entire document</option>{scope&&!selectedHeading&&<option value="stale" disabled>Section changed</option>}
   {headings.map(h=><option key={h.start} value={String(h.start)} data-no-translate>{"\u00a0\u00a0".repeat(Math.min(h.depth,5))+h.title}</option>)}
  </select><small>Choose a heading to rewrite only its section body, or work on the entire document.</small></label>}
  <div className="oh-rules-modes">{WRITING_MODES.map(m=><button type="button" className={buttonClass} key={m.key} aria-pressed={mode===m.key} disabled={busy||running||!!proposal} onClick={()=>{setMode(m.key);discard();}}>{m.label}</button>)}</div>
  <label className="oh-ad-field"><span>What would you like to change?</span><textarea rows={4} aria-label={uiString("Writing brief")} maxLength={WRITING_INTENT_CHARS} value={intent} disabled={busy||running||!!proposal} onChange={e=>setIntent(e.target.value)} placeholder={uiString("Describe your intended simulation behaviour...")} data-no-translate/><small data-no-translate>{intent.length} / {WRITING_INTENT_CHARS}</small></label>
  <p>One selected passage and bounded scenario context are sent to your AI. Provider fallback and request accounting still apply. Nothing is saved automatically.</p>
  {plan&&mode!=="review"&&<div className="oh-rules-budget"><span>Maximum AI proposal</span><strong data-no-translate>{plan.limit}</strong></div>}
  {plan&&mode!=="review"&&promptCharCount(plan.current)>plan.limit&&<p>This passage exceeds the assistant's output budget. Review any shortening carefully; manual editing is unaffected.</p>}
  {!running&&<button className="oh-ad-primary" type="button" disabled={busy||!plan} onClick={()=>generate()}>{mode==="review"?"Review passage":"Generate proposal"}</button>}
  {!plan&&planError&&<p role="status">{planError}</p>}
  </>}
  {running&&<button type="button" className={buttonClass} onClick={cancel}>Cancel request</button>}
  {error&&<div role="alert" className="oh-ad-error">{error}</div>}
  {running&&<p role="status">Waiting for the writing assistant...</p>}
  {proposal&&<div className="oh-rules-review" role="region" aria-label={uiString("Writing proposal")}>
   <h3>{proposal.plan.mode==="review"?"Review findings":"Review proposal"}</h3>
   {stale&&<div role="alert" className="oh-ad-error">The passage or scenario context changed. Generate a new proposal before applying.</div>}
   {section===RULES&&<div className="oh-rules-budget"><span>Writing scope</span><strong data-no-translate>{proposal.plan.scope?(selectedHeading?.title??uiString("Section changed")):uiString("Entire document")}</strong></div>}
   {proposal.plan.mode!=="review"&&<>
    <div className="oh-rules-comparison"><div><details open={proposal.plan.current.length<=1500}><summary>Original</summary><pre data-no-translate>{proposal.plan.current||"(Empty)"}</pre></details></div><div><label className="oh-ad-field"><strong>Proposed text</strong><textarea className="oh-rules-preview-text" aria-label={uiString("Edit proposed text")} data-no-translate rows={10} value={proposal.result.proposal} disabled={busy||running||stale} onChange={e=>editPreview(e.target.value)}/></label><small data-no-translate>{promptCharCount(proposal.result.proposal)} / {proposal.validationPlan.limit}</small></div></div>
    <div className="oh-rules-actions"><button type="button" className={buttonClass} disabled={busy||running||stale||!proposal.past.length} onClick={()=>replayPreview(false)}>Undo preview</button><button type="button" className={buttonClass} disabled={busy||running||stale||!proposal.future.length} onClick={()=>replayPreview(true)}>Redo preview</button></div>
    {previewError&&<p role="alert" className="oh-ad-error">{previewError}</p>}
    <label className="oh-ad-field"><span>Refinement guidance</span><textarea rows={3} aria-label={uiString("Refinement guidance")} data-no-translate maxLength={WRITING_INTENT_CHARS} value={followup} disabled={busy||running||stale} onChange={e=>setFollowup(e.target.value)} placeholder={uiString("Make it 20% longer...")}/></label>
    <p>The original and current working proposal are sent together. Your scenario is unchanged until you apply.</p>
    {refineError&&<p role="status">{refineError}</p>}
    <button className={buttonClass} type="button" disabled={busy||running||stale||!refinePlan} onClick={()=>generate(true)}>Refine proposal</button>
   </>}
   {proposal.result.notes.length>0&&<ul>{proposal.result.notes.map((note,i)=><li data-no-translate key={i}>{note}</li>)}</ul>}
   <div className="oh-rules-actions">{proposal.plan.mode!=="review"&&<button type="button" className="oh-ad-primary" disabled={busy||stale||running||!!previewError} onClick={apply}>Apply to draft</button>}<button type="button" className={buttonClass} disabled={running} onClick={discard}>{proposal.plan.mode==="review"?"Dismiss":"Discard preview"}</button></div>
  </div>}
  <p>Leaving this passage cancels a pending request and discards unapplied proposals.</p>
 </section>;
}
export default function DesignerRulesAIWorkspace({form,details,onChange,busy,focused,onFocusChange,editorHistory}){
 useSyncExternalStore(subscribePromptTranslations,promptTranslationsVersion,promptTranslationsVersion);
 const [sectionKey,setSectionKey]=useState(RULES.key),[segmentId,setSegmentId]=useState(RULE_SEGMENT.id),[transfer,setTransfer]=useState(null),[transferring,setTransferring]=useState(false);
 const [outlineHost,setOutlineHost]=useState(null);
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
 return <div className="oh-rules-layout oh-rules">
   <aside className="oh-start-roster oh-rules-directory">
    <header><strong>Guidance</strong></header>
    <nav className="oh-start-roster-list" aria-label={uiString("Guidance sections")}>{sections.map(s=><button type="button" key={s.key} aria-pressed={section.key===s.key} disabled={disabled} onClick={()=>choose(s)}><span>{s.label}</span>{over.some(o=>o.sectionKey===s.key)&&<span className="oh-rules-over" aria-label={uiString("Over limit")}>!</span>}</button>)}</nav>
    <div className="oh-rules-outline-host" ref={setOutlineHost}/>
   </aside>
   <DesignerDocumentEditor key={section.key+":"+segment.id} title={section.label} description={section.description} label={segment.label} text={current} editLabel="Edit" busy={disabled} focused={focused} onFocusChange={onFocusChange} editorHistory={editorHistory} onChange={update} invalid={invalid} outlineHost={outlineHost}
    headerContent={<>
     {section!==RULES&&<div className="oh-rules-passages">{segments.map(s=><button type="button" key={s.id} aria-pressed={s.id===segment.id} className={buttonClass} disabled={disabled} onClick={()=>setSegmentId(s.id)}>{s.label}{over.some(o=>o.sectionKey===section.key&&o.segmentId===s.id)?" !":isEdited(s)?" *":""}</button>)}</div>}
     <div className="oh-rules-passage-heading"><strong>{segment.label}</strong><small>{segment.hint}</small></div>
     {over.length>0&&<div role="alert" className="oh-ad-error">Some prompt passages exceed their limits. Shorten or reset them before saving or exporting.</div>}
    </>}
    footerContent={<><span className="oh-rules-count">{edited?"Edited":"Default"}</span>{invalid&&<strong className="oh-rules-over"> &middot; Over limit</strong>}{limit!==null&&<span data-no-translate>{count} / {limit}</span>}
     {section!==RULES&&<div className="oh-rules-actions oh-rules-reset"><button type="button" className={buttonClass} disabled={disabled||typeof edits[segment.id]!=="string"} onClick={()=>update(null)}>Reset to default</button><button type="button" className={buttonClass} disabled={disabled||!segments.some(s=>typeof edits[s.id]==="string")} onClick={()=>onChange("prompts",patchPromptGuidance(pack,section,null,null))}>Reset every passage in this section</button></div>}
    </>}/>
   <aside className="oh-context-inspector oh-rules-inspector">
    <WritingAssistant key={scenarioId+":"+section.key+":"+segment.id} form={form} scenarioId={scenarioId} section={section} segment={segment} value={current} englishDefault={english[segment.id]??""} busy={disabled} onApply={value=>update(value,{discrete:true})}/>
    <section className="oh-world-tools oh-rules-contract"><strong>Application-owned contracts</strong><p>Only author guidance is editable. Technical prompts, output schemas and map rules stay current with the app. Each editable passage has its existing native character limit.</p><label><input type="checkbox" checked={bypass} disabled={disabled} onChange={e=>onChange("prompts",{...pack,bypassLengthLimit:e.target.checked})}/><span><strong>Bypass prompt length limit</strong><small>Passages can be any length. Players are warned when they start a game that it will use a lot more tokens.</small></span></label></section>
    <section className="oh-world-tools"><strong>Prompt pack</strong><p>Import or export editable guidance only. The scenario-wide Simulation Rules are saved with the world, not in this pack.</p><button type="button" className={buttonClass} disabled={disabled||over.length>0} onClick={exportPack}>Export all prompts</button><button type="button" className={buttonClass} disabled={disabled} onClick={()=>file.current?.click()}>Import all prompts</button><input ref={file} type="file" hidden accept={acceptFor(".json,application/json")} onChange={importPack}/>
     {transfer&&<p role={transfer.error?"alert":"status"} className={transfer.error?"oh-ad-error":"oh-ad-note"}>{transfer.text}</p>}
    </section>
   </aside>
 </div>;
}
