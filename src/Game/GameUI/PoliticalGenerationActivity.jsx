/*! Live PW progress, based only on checkpoint coverage and actual request activity. */
import React,{useEffect,useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {requestActivity,formatElapsedClock} from "../AI/requestActivity.js";
import {geminiPoliticalPacer} from "../AI/geminiPoliticalPacing.js";
import {PoliticsMeter} from "./DesignerPoliticsPrimitives.jsx";
const taskLabels={
 "political-actor":"Generating Political Actors\u2026",
 "governing-alignment":"Resolving governments and coalitions\u2026",
 "institution-discovery":"Discovering institutions\u2026",
 "institution-membership-resolution":"Resolving one uncovered institution's complete membership\u2026",
 "institution-governance":"Generating institutions, memberships, power calibration and standing agreements\u2026",
 "agreement-resolution":"Resolving standing agreements\u2026",
 "power-evidence":"Calibrating geopolitical power evidence\u2026",
 "temporal-sentinel":"Checking exact-date political identity\u2026",
 "historical-verification":"Adjudicating timeline-canon corrections\u2026",
};
const stageLabel=stage=>stage==="profile"?uiString("Full political profile"):stage==="acquisition"?uiString("Political foundations"):stage==="enrichment"?uiString("Political substance"):stage==="foundations"?uiString("Political foundations"):stage==="substance"?uiString("Political substance"):stage==="behavior"?uiString("Political behavior"):null;
const taskKeys=["politicalWorldGeneration","politicalWorldVerification"];
export function GenerationTiming({timing,liveDeltaMs=0,live=false}){
 const known=Number.isSafeInteger(timing?.totalElapsedMs);
 return <div style={{display:"grid",gap:"0.2rem",fontSize:"0.75rem"}}>
   <div><span>Total elapsed</span>: <strong data-no-translate>{known?formatElapsedClock(timing.totalElapsedMs+liveDeltaMs):uiString("Not recorded")}</strong></div>
   <div><span>{live?uiString("Current run"):uiString("Last run")}</span>: <strong data-no-translate>{known?formatElapsedClock(timing.lastRunElapsedMs+liveDeltaMs):uiString("Not recorded")}</strong></div>
   {(!known||timing.priorTimeUnknown)&&<small>Earlier generation time was not recorded. Total includes tracked runs only.</small>}
 </div>;
}
export default function PoliticalGenerationActivity({startedAt,phase,progress,budget,timing=null}){
 const [clock,setClock]=useState(()=>Date.now());
 useEffect(()=>{const refresh=()=>setClock(Date.now());const stop=requestActivity.subscribe(refresh);const timer=setInterval(refresh,1000);return()=>{stop();clearInterval(timer);};},[]);
 const request=requestActivity.current({taskKeys});
 const quotaWait=geminiPoliticalPacer.status();
 const task=progress?.task;
 const counts=progress?.counts||{};
 const calls=progress?.calls||0;
 const metrics=progress?.metrics||[];
 const label=taskLabels[task?.type]||"Preparing";
 const retry=task?.targets?.some(key=>Number(task.payload?.actorWorkByPolity?.[key]?.attempt||progress?.attempts?.[task.type+":"+key])>0);
 const state=request?request.state==="thinking"?uiString("Thinking"):request.state==="writing"?uiString("Receiving output"):uiString("Awaiting response"):phase==="validation"?uiString("Validating political data"):phase==="checkpoint"?uiString("Saving..."):uiString("Preparing");
 return <section aria-label={uiString("Generation review")} style={{border:"1px solid var(--oh-grey-border)",borderRadius:12,padding:"0.75rem",marginBottom:"0.7rem",display:"grid",gap:"0.55rem"}}>
   <strong role="status">{stageLabel(task?.payload?.actorStage||progress?.factPhase)||uiString(label)}</strong>
   <div data-no-translate>{state}{!timing?" | "+formatElapsedClock(Math.max(0,clock-startedAt)):""}{retry?" | "+uiString("Retrying"):""}</div>
   {timing&&<GenerationTiming timing={timing} liveDeltaMs={Math.max(0,clock-timing.sampledAt)} live/>}
   {task?.targets?.length>0&&<div data-no-translate style={{overflowWrap:"anywhere"}}>{task.targets.join(", ")}</div>}
   {task?.payload?.actorWorkByPolity&&Object.entries(task.payload.actorWorkByPolity).filter(([,w])=>w.entityTargets?.length).map(([key,w])=><div key={key} data-no-translate style={{overflowWrap:"anywhere",fontSize:"0.72rem"}}>{key}: {w.entityTargets.map(t=>t.collection+"/"+t.id).join(", ")}</div>)}
   {quotaWait.map((row,i)=><div key={row.model+":"+i} role="status" data-no-translate style={{color:"var(--oh-grey-muted)",overflowWrap:"anywhere"}}>{uiString("Waiting for provider capacity")} | {row.model} | {row.limit>0?row.used+"/"+row.limit:row.used} RPM | {uiString("Queued")}: {row.queued} | {formatElapsedClock(Math.max(0,row.retryAt-clock))}</div>)}
   {request&&<div data-no-translate style={{color:"var(--oh-grey-muted)",overflowWrap:"anywhere"}}>{request.label} | {formatElapsedClock(request.openMs)}{request.lastDataMs!==null?" | "+uiString("Last data")+": "+formatElapsedClock(request.lastDataMs):""}</div>}
   {counts.polities>0&&<PoliticsMeter label="Political actors" value={counts.politicalActors||0} max={counts.polities}/>}
   {budget>0&&<PoliticsMeter label="AI calls" value={calls} max={budget}/>}
   {metrics.length>0&&<div><small>{uiString("Recent activity")}</small>{metrics.slice(-3).reverse().map(row=><div key={row.call} data-no-translate style={{fontSize:"0.72rem",color:"var(--oh-grey-muted)",overflowWrap:"anywhere"}}>#{row.call} | {row.model||row.provider||"Unknown"} | {stageLabel(row.actorStage)||uiString(taskLabels[row.type]||"Generation")} | {formatElapsedClock(row.elapsedMs)} | {row.outcome}</div>)}</div>}
 </section>;
}
