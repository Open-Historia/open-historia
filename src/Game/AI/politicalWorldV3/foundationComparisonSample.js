/*! Open Historia - one logical acquisition call per detached comparison sample.
 * Explicit injected transport, no checkpoint storage, no enrichment or retries.
 */
import { prepareFactActorTask, executeFactActorTask } from "./factActorTask.js";
import { buildRequest } from "./factCompiler.js";
import { toolResponsePayload } from "../toolResponsePayload.js";
import { assessFoundationEligibility, buildFoundationCandidateRequest, compileFoundationCandidate } from "./foundationCandidateLab.js";

export async function runFoundationComparisonSample({prepared,polityKey,arm,callModel,getCallMetrics,signal}){
  if(!["a3","f1"].includes(arm)||typeof callModel!=="function")throw Error("Explicit acquisition arm and transport required");
  if(prepared?.fresh!==true||prepared.evidencePolicy!=="historical-authoring"||!prepared.keys?.includes(polityKey))throw Error("Fresh detached historical-authoring comparison required");
  const abort=()=>{if(signal?.aborted)throw signal.reason||new DOMException("Foundation comparison cancelled","AbortError");};
  abort();
  const inputs=structuredClone(prepared.inputs);
  const args={inputs,checkpoint:{actorReviewOnly:true,actorEvidencePolicy:prepared.evidencePolicy,stagedWorld:inputs.world},polityKey,allowEntityExpansion:true};
  const task=prepareFactActorTask(args);
  if(task.original||task.draft.phase!=="acquisition")throw Error("Comparison requires a fresh acquisition target");
  let calls=0, metrics=null;
  const invoke=async(system,history,options)=>{
    abort();
    if(++calls!==1)throw Error("Foundation sample exceeded one logical acquisition call");
    const result=await callModel(system,history,options);
    abort();
    metrics=getCallMetrics?.()??null;
    return result;
  };
  if(arm==="a3"){
    const request=buildRequest(task.input,task.draft,"combined");
    if(!request)throw Error("A3 acquisition request unavailable");
    const result=await executeFactActorTask({...args,signal,callModel:invoke,getCallMetrics:()=>metrics});
    if(calls!==1)throw Error("A3 acquisition did not dispatch exactly once");
    const draft=result.factDraft.draft;
    return {arm,request,calls,metrics,sourceFingerprint:prepared.sourceFingerprint,draft,
      actualPhase:draft.phase,assessment:assessFoundationEligibility(task.input,draft)};
  }
  const request=buildFoundationCandidateRequest(task.input);
  const response=await invoke(request.system,[{role:"user",parts:[{text:request.user}]}],{
    signal,taskKey:"politicalWorldGeneration",logLabel:"political world F1 acquisition",
    politicalFactPreferJsonSchema:false,maxTokens:16384,tool:request.tool
  });
  const result=compileFoundationCandidate(task.input,toolResponsePayload(response,request.tool.name));
  return {arm,request,calls,metrics,sourceFingerprint:prepared.sourceFingerprint,...result};
}

