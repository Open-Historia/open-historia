/*! Detached actor review. Uses the real V2 executor and acceptance gates; never writes scenario canon. */
import { buildScenarioPoliticalGenerationInputs } from "../../../runtime/politicalWorldGenerationReview.js";
import { POLITICAL_REPRESENTATIONS } from "../../../runtime/politicalActors.js";
import { reviewPoliticalAuthoring, reviewPoliticalActorQuality, samePoliticalAuthoringValue, MODERN_DAY_REVIEW_SAMPLE } from "../../../runtime/politicalAuthoringReview.js";
import { buildPoliticalWorldInputFingerprint, createPoliticalWorldV2Checkpoint, grantPoliticalWorldV2ModelCalls, recordPoliticalWorldV2ModelCall } from "./checkpoint.js";
import { temporalVerificationRequiredFor, resetDeferredPoliticalWorldV2Attempts } from "./pipeline.js";
import { activePoliticalWorldV2Polities, acceptedPoliticalWorldV2ActorTargets } from "./simpleWorklist.js";
import { runSimplePoliticalWorldV2 } from "./simpleRunner.js";
import { STAGED_ACTOR_CONTRACT } from "./stagedActorContract.js";
import { FACT_ACTOR_CONTRACT, prepareFactActorTask } from "../politicalWorldV3/factActorTask.js";
import { MINIMAL_AUTHORING_PROTOTYPE, buildMinimalAuthoringRequest, compileMinimalAuthoringProposal, buildMinimalCompletionRequest, compileMinimalCompletion, explicitSourceClassification } from "../politicalWorldV3/minimalAuthoringProposal.js";
import { toolResponsePayload } from "../toolResponsePayload.js";
import { structuredAnswerKind } from "../transportDiagnostics.js";
import { normalizePoliticalWorldCallMetric } from "./callMetrics.js";
import { politicalEvidencePolicy, isHistoricalExperiment, historicalExperimentAllowed } from "../politicalWorldV3/evidencePolicy.js";
import { openAuthorReviewSource, evaluateAuthorReview } from "../politicalWorldV3/authorReviewDraft.js";
import { sourceComparison } from "../politicalWorldV3/factCompiler.js";
import { callAI } from "../main.jsx";
import { loadPoliticalWorldV2Checkpoint, savePoliticalWorldV2Checkpoint } from "./storage.js";

export { MODERN_DAY_REVIEW_SAMPLE };
const options = { mode: "uniform", uniformDepth: "full" };
const reviewActorLimit=contract=>contract===FACT_ACTOR_CONTRACT?10:8;
const fingerprint = (details, inputs) => buildPoliticalWorldInputFingerprint({ scenarioId: details?.scenario?.id, scenarioDate: inputs.scenarioDate, world: inputs.world, roundZeroContext: inputs.roundZeroContext });
export const preparePoliticalActorReview = ({ details, targets, fresh = false, countryTags = null, allowEntityExpansion = false, modelPin = null, benchmarkRun = 1, generationContract = FACT_ACTOR_CONTRACT, evidencePolicy = "strict" } = {}) => {
  if(![STAGED_ACTOR_CONTRACT,FACT_ACTOR_CONTRACT].includes(generationContract))throw new Error("Unsupported actor review generation contract");
  evidencePolicy=politicalEvidencePolicy(evidencePolicy);
  if(generationContract!==FACT_ACTOR_CONTRACT&&evidencePolicy!=="strict")throw new Error("Unsupported political evidence policy");
  const keys = [...new Set(targets || [])].sort();
  const source = buildScenarioPoliticalGenerationInputs(details, { ...options, countryTags });
  if(isHistoricalExperiment(evidencePolicy)&&(!fresh||!historicalExperimentAllowed(source.world,source.historyAuthority,source.scenarioDate)))throw new Error("Historical experiment requires a fresh detached historical baseline without divergence");
  const active = new Set(activePoliticalWorldV2Polities(source));
  if (!details?.scenario?.id || !source.scenarioDate || !keys.length || keys.length > reviewActorLimit(generationContract) || keys.some(key => !active.has(key))) throw new Error("Actor review requires 1-"+reviewActorLimit(generationContract)+" active scenario polities.");
  const sourceFingerprint = fingerprint(details, source);
  const tagsFingerprint = buildPoliticalWorldInputFingerprint({world:{polityOverrides:countryTags || {}}});
  const detached = structuredClone(details);
  if (fresh) for (const key of keys) delete detached.data.world.politicalActors?.byPolity?.[key];
  const inputs = buildScenarioPoliticalGenerationInputs(detached, { ...options, countryTags });
  inputs.polities = inputs.polities.filter(entry => keys.includes(entry.polityKey));
  const baseline = Object.fromEntries(keys.map(key => [key, source.politicalActors.byPolity[key] || null]));
  inputs.actorEvidencePolicy=evidencePolicy;
  inputs.actorEvaluationByPolity=baseline;
  // Only an explicit classification in the scenario source is authoritative.
  // A normalized fallback representation is not an authored classification.
  inputs.actorClassificationByPolity=Object.fromEntries(keys.flatMap(key=>{
    const classification=explicitSourceClassification(details.data.world.politicalActors?.byPolity?.[key]?.politicalSystem);
    return classification?[[key,classification]]:[];
  }));
  inputs.actorAuthoringRepresentationByPolity=Object.fromEntries(keys.flatMap(key=>{
    const rep=details.data.world.politicalActors?.byPolity?.[key]?.politicalSystem?.representation;
    return Object.values(POLITICAL_REPRESENTATIONS).includes(rep)?[[key,rep]]:[];
  }));
  if(evidencePolicy==="saved-actor")inputs.actorEvidenceByPolity=baseline;
  // Fresh review rebuilds actors, not the scenario author's definition of
  // the measured legislature. Preserve a known body/capacity as input scope.
  inputs.actorLegislatureScopeByPolity=Object.fromEntries(keys.map(key=>[key,baseline[key]?.government]).filter(([,g])=>g?.legislature&&Number.isInteger(g.legislatureSeats)&&g.legislatureSeats>0).map(([key,g])=>[key,{legislature:g.legislature,legislatureSeats:g.legislatureSeats}]));
  const expansion = fresh || allowEntityExpansion === true;
  const pin = modelPin ? {id:String(modelPin.id||""),provider:String(modelPin.provider||""),model:String(modelPin.model||"")} : null;
  if (pin && (!pin.id || !pin.provider || !pin.model)) throw new Error("Select a configured benchmark model.");
  if (!Number.isInteger(benchmarkRun) || benchmarkRun < 1 || benchmarkRun > 9999) throw new Error("Invalid benchmark run number");
  // New experimental runs never consume or replace the earlier live evidence.
  const namespace = ":"+(generationContract===STAGED_ACTOR_CONTRACT?"g91":FACT_ACTOR_CONTRACT)+":"+benchmarkRun+":"+encodeURIComponent(JSON.stringify(pin))+(evidencePolicy==="strict"?"":":"+evidencePolicy);
  const reviewId = "actor-review:" + encodeURIComponent(details.scenario.id) + ":" + sourceFingerprint + ":" + tagsFingerprint + ":" + (fresh ? "fresh" : "enrich") + ":" + (expansion ? "expand" : "closed") + ":" + keys.map(encodeURIComponent).join("|") + namespace;
  // Only the explicit ten-actor benchmark opts into concurrent dispatch.
  const actorConcurrency=generationContract===FACT_ACTOR_CONTRACT&&keys.length===10?10:1;
  return { inputs, keys, baseline, sourceFingerprint, reviewId, fresh, expansion, modelPin:pin, benchmarkRun, generationContract, evidencePolicy, actorConcurrency, sourceId: details.scenario.id };
};

const readyKeys = (checkpoint, prepared) => acceptedPoliticalWorldV2ActorTargets({ checkpoint, inputs: prepared.inputs, targets: prepared.keys }).filter(key =>
  ["political-actor", "governing-alignment", ...(checkpoint.historicalVerificationRequired ? ["historical-verification"] : [])].every(stage => checkpoint.coverage?.[stage]?.includes(key)));
export const summarizePoliticalActorReview = (checkpoint, prepared) => {
  const ready = readyKeys(checkpoint, prepared);
  return { kind: "political-actor-review-report-v1",...(checkpoint.actorScopedAuthoring===true?{authoringStrategy:"scoped-batch"}:{}), sourceId: prepared.sourceId, sourceFingerprint: prepared.sourceFingerprint, scenarioDate: prepared.inputs.scenarioDate, historyAuthority: prepared.inputs.historyAuthority, historicalVerificationRequired: checkpoint.historicalVerificationRequired, fresh: prepared.fresh, allowEntityExpansion: prepared.expansion, modelPin: prepared.modelPin, benchmarkRun:prepared.benchmarkRun, actorConcurrency:prepared.actorConcurrency||1, evidencePolicy:prepared.evidencePolicy||"strict", ready, modelCalls: checkpoint.modelCalls, totalModelCallCeiling: checkpoint.totalModelCallCeiling, ceilingGrants:structuredClone(checkpoint.ceilingGrants||[]), callMetrics: checkpoint.modelCallMetrics, actorGenerationContract:checkpoint.actorGenerationContract, actorStageDiagnostics:checkpoint.actorStageDiagnostics, actorStageFeedback:checkpoint.actorStageFeedback, factDraftsByPolity:structuredClone(checkpoint.factDraftsByPolity||{}), authorReviewsByPolity:structuredClone(checkpoint.authorReviewsByPolity||{}), attempts: checkpoint.attempts, retryContext: checkpoint.retryContext, pauseReason: checkpoint.pauseReason, warnings: checkpoint.warnings, lastError: checkpoint.lastError,
    actors: prepared.keys.map(key => {
      const before = prepared.baseline[key];
      const after = checkpoint.stagedWorld?.politicalActors?.byPolity?.[key] || null;
      return { polityKey:key, ready:ready.includes(key), before, after, beforeReview:reviewPoliticalAuthoring(before || {}), afterReview:reviewPoliticalAuthoring(after || {}), beforeQuality:reviewPoliticalActorQuality(before), afterQuality:reviewPoliticalActorQuality(after), rosterComparison:sourceComparison({evaluationActor:before},after||checkpoint.factDraftsByPolity?.[key]?.patch), changed:!samePoliticalAuthoringValue(before,after) };
    }) };
};
const running = new Set();
export const runPoliticalActorReview = async ({ prepared, maxModelCalls, callModel, signal, onProgress, onPhase, retryDeferred = false, expectedReviewId = null, requireNew = false, continuation = null, scopedAuthoring = false } = {}) => {
  let cap = Number(maxModelCalls);
  // An ordinary review call still uses the original 1-32 absolute cap.
  // Only an explicit, matching saved-run continuation may extend it.
  if(continuation!==null){
    if(requireNew||expectedReviewId===null||maxModelCalls!==undefined||
      !Number.isSafeInteger(continuation.modelCalls)||continuation.modelCalls<0||
      !Number.isSafeInteger(continuation.totalModelCallCeiling)||continuation.totalModelCallCeiling<1)
      throw new Error("Invalid actor review continuation.");
  }else if (!Number.isInteger(cap) || cap < 1 || cap > 32) throw new Error("Actor review requires a call budget from 1 to 32.");
  const id = prepared.reviewId;
  if (expectedReviewId !== null && id !== expectedReviewId) throw new Error("Actor review checkpoint does not match the saved scenario.");
  if (running.has(id)) throw new Error("Actor review is already running.");
  running.add(id);
  try {
    let checkpoint = await loadPoliticalWorldV2Checkpoint(id);
    if(requireNew&&checkpoint)throw new Error("Actor review run already exists. Open the saved run instead.");
    if(scopedAuthoring||checkpoint?.actorScopedAuthoring===true){
      if(scopedAuthoring&&!requireNew||!prepared.fresh||prepared.keys.length!==10||prepared.generationContract!==FACT_ACTOR_CONTRACT||prepared.evidencePolicy!=="historical-authoring"||!prepared.modelPin?.id||prepared.keys.some(k=>!Object.hasOwn(prepared.inputs.actorAuthoringRepresentationByPolity||{},k)))throw Error("Scoped batch requires ten fresh actors with explicit scenario representations and a pinned historical-authoring model.");
    }
    if (checkpoint && (checkpoint.actorReviewOnly !== true || checkpoint.actorGenerationContract!==(prepared.generationContract||FACT_ACTOR_CONTRACT) || checkpoint.inputFingerprint !== prepared.sourceFingerprint || (checkpoint.actorEvidencePolicy||"strict")!==(prepared.evidencePolicy||"strict"))) throw new Error("Actor review checkpoint does not match the saved scenario.");
    if(continuation!==null&&(!checkpoint||checkpoint.modelCalls!==continuation.modelCalls||
      checkpoint.totalModelCallCeiling!==continuation.totalModelCallCeiling))
      throw new Error("Saved actor review changed. Open the saved run again before continuing.");
    if(checkpoint&&checkpoint.actorScopedAuthoring!==true&&Object.values(checkpoint.factDraftsByPolity||{}).some(d=>d.authoringPrototype===MINIMAL_AUTHORING_PROTOTYPE))
      return {prepared,checkpoint,report:summarizePoliticalActorReview(checkpoint,prepared)};
    if (!checkpoint) {
      checkpoint = createPoliticalWorldV2Checkpoint({ scenarioId:id, scenarioDate:prepared.inputs.scenarioDate, inputFingerprint:prepared.sourceFingerprint, stagedWorld:prepared.inputs.world, totalModelCallCeiling:cap, maxModelCalls:cap });
      checkpoint.actorReviewOnly = true;
      if(scopedAuthoring)checkpoint.actorScopedAuthoring=true;
      checkpoint.actorGenerationContract = prepared.generationContract||FACT_ACTOR_CONTRACT;
      checkpoint.allowEntityExpansion = prepared.expansion;
      checkpoint.actorEvidencePolicy=prepared.evidencePolicy||"strict";
      checkpoint.historicalVerificationRequired = temporalVerificationRequiredFor(prepared.inputs.world, prepared.inputs.scenarioDate);
    } else {
      if(continuation!==null){
        // Reopening, exporting and repeating the old absolute-cap API never
        // grant new calls. A completed review needs no extra authorization.
        const completed=readyKeys(checkpoint,prepared);
        if(completed.length===prepared.keys.length||prepared.evidencePolicy==="historical-authoring"&&prepared.keys.every(k=>completed.includes(k)||checkpoint.factDraftsByPolity?.[k]?.authorReviewPending))
          return {prepared,checkpoint,report:summarizePoliticalActorReview(checkpoint,prepared)};
        if(checkpoint.modelCalls>=checkpoint.totalModelCallCeiling)
          checkpoint=grantPoliticalWorldV2ModelCalls(checkpoint);
        // Resume an interrupted grant using only its unspent allowance.
        cap=checkpoint.totalModelCallCeiling;
      }else{
        // Keep legacy callers bounded to their selected absolute cap. Do
        // not erase grants already authorized for an existing review.
        checkpoint.totalModelCallCeiling=Math.max(checkpoint.totalModelCallCeiling,checkpoint.modelCalls,cap);
      }
      if(retryDeferred===true||continuation!==null)checkpoint=resetDeferredPoliticalWorldV2Attempts(checkpoint,prepared.inputs).checkpoint;
    }
    const invoke = prepared.modelPin ? (system,history,opts)=>(callModel||callAI)(system,history,{...opts,__pinnedModel:prepared.modelPin}) : callModel;
    const result = await runSimplePoliticalWorldV2({ checkpoint, inputs:prepared.inputs, maxModelCalls:Math.max(0,cap-checkpoint.modelCalls), actorConcurrency:prepared.actorConcurrency||1, allowEntityExpansion:prepared.expansion, callModel:invoke, signal, onPhase,
      onCheckpoint:async current => { const saved = await savePoliticalWorldV2Checkpoint(current); onProgress?.(current, saved.persistence); return saved.persistence; }
    });
    return { prepared, checkpoint:result, report:summarizePoliticalActorReview(result,prepared) };
  } finally { running.delete(id); }
};
// The proposal is deliberately separate from the automatic generation scheduler.
export async function runMinimalPoliticalAuthoringReview({prepared,representation,maxModelCalls=4,callModel=callAI,signal,onProgress,onPhase}={}){
  if(![1,2,4].includes(maxModelCalls))throw Error("Minimal authoring permits one, two or four logical calls.");
  if(prepared?.generationContract!==FACT_ACTOR_CONTRACT||!prepared.fresh||prepared.keys?.length!==1||!prepared.modelPin?.id||!["historical-authoring","simulation"].includes(prepared.evidencePolicy))
    throw Error("Minimal authoring requires one fresh actor, a pinned model and explicit estimation permission.");
  const id=prepared.reviewId,key=prepared.keys[0];
  if(running.has(id))throw Error("Actor review is already running.");
  running.add(id);
  try{
    if(await loadPoliticalWorldV2Checkpoint(id))throw Error("Actor review run already exists. Open the saved run instead.");
    const checkpoint=createPoliticalWorldV2Checkpoint({scenarioId:id,scenarioDate:prepared.inputs.scenarioDate,inputFingerprint:prepared.sourceFingerprint,stagedWorld:prepared.inputs.world,totalModelCallCeiling:maxModelCalls,maxModelCalls});
    checkpoint.actorReviewOnly=true;
    checkpoint.actorGenerationContract=FACT_ACTOR_CONTRACT;
    checkpoint.actorEvidencePolicy=prepared.evidencePolicy;
    checkpoint.allowEntityExpansion=prepared.expansion;
    checkpoint.historicalVerificationRequired=temporalVerificationRequiredFor(prepared.inputs.world,prepared.inputs.scenarioDate);
    const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint,polityKey:key,allowEntityExpansion:prepared.expansion});
    if(task.original)throw Error("Minimal authoring cannot overwrite an existing actor.");
    const request=buildMinimalAuthoringRequest({input:task.target,roundZeroContext:prepared.inputs.roundZeroContext,representation});
    const abort=()=>{if(signal?.aborted)throw signal.reason||new DOMException("Cancelled","AbortError");};
    abort();
    recordPoliticalWorldV2ModelCall(checkpoint,{type:"political-actor",stage:"authoring-proposal"});
    checkpoint.currentTask={type:"political-actor",targets:[key]};
    onPhase?.("generating");
    onProgress?.(structuredClone(checkpoint));
    const sink={},started=Date.now();
    const response=await callModel(request.system,[{role:"user",parts:[{text:request.user}]}],{signal,taskKey:"politicalWorldGeneration",logLabel:"political world minimal authoring prototype",maxTokens:16384,tool:request.tool,__pinnedModel:prepared.modelPin,__metricsSink:sink});
    const elapsedMs=Date.now()-started;
    abort();
    const assertStructuredWire=(response,wire)=>{
      const isEnv=response&&typeof response==="object"&&!Array.isArray(response)
        &&["toolInput","rawText","chatText","reasoningText"].some(k=>Object.prototype.hasOwnProperty.call(response,k));
      if(isEnv&&wire===response){
        const kind=structuredAnswerKind(response);
        throw Error(kind==="reasoning-only"?"Provider returned reasoning without usable structured political facts":
          kind==="empty"?"Provider returned no usable structured political facts":
          "Provider returned text without a complete JSON political fact object");
      }
      return wire;
    };
    const wire=assertStructuredWire(response,toolResponsePayload(response,request.tool.name));
    const result=compileMinimalAuthoringProposal({input:task.target,representation,wire});
    Object.assign(result.draft.records[0].prototypeEvidence,{request,representation});
    checkpoint.factDraftsByPolity={[key]:result.draft};
    checkpoint.modelCallMetrics=[normalizePoliticalWorldCallMetric({...sink,call:1,type:"political-actor",targets:[key],outcome:"answered",elapsedMs,systemChars:request.system.length,userChars:request.user.length,replyChars:JSON.stringify(wire).length})];
    checkpoint.currentTask=null;
    checkpoint.status="paused";
    checkpoint.pauseReason="Minimal authoring proposal retained for human review";
    let saved=await savePoliticalWorldV2Checkpoint(checkpoint);
    onProgress?.(checkpoint,saved.persistence);
    let currentDraft=result.draft;
    const phases=maxModelCalls===1?[]:maxModelCalls===2?["all"]:["structure","entities","national"];
    let completedAny=false;
    for(const phase of phases){
      if(signal?.aborted)break;
      if(!saved.persistence?.durable){
        checkpoint.pauseReason="Completion skipped because the retained proposal could not be saved durably";
        saved=await savePoliticalWorldV2Checkpoint(checkpoint);
        onProgress?.(checkpoint,saved.persistence);
        break;
      }
      const completion=buildMinimalCompletionRequest({input:task.target,roundZeroContext:prepared.inputs.roundZeroContext,representation,draft:currentDraft,phase});
      if(!completion)continue;
      completedAny=true;
      abort();
      recordPoliticalWorldV2ModelCall(checkpoint,{type:"political-actor",stage:"authoring-completion"});
      const call=checkpoint.modelCalls;
      checkpoint.currentTask={type:"political-actor",targets:[key]};
      checkpoint.pauseReason="Political "+phase+" completion call reserved; proposal retained";
      saved=await savePoliticalWorldV2Checkpoint(checkpoint);
      onProgress?.(checkpoint,saved.persistence);
      const metrics={},began=Date.now();
      let reply=null,failed=false;
      try{
        abort();
        if(!saved.persistence?.durable)throw Error("Completion reservation could not be saved durably; no provider call made");
        const response=await callModel(completion.system,[{role:"user",parts:[{text:completion.user}]}],{signal,taskKey:"politicalWorldGeneration",logLabel:"political world authoring "+phase+" completion",maxTokens:16384,tool:completion.tool,__pinnedModel:prepared.modelPin,__metricsSink:metrics});
        abort();
        reply=assertStructuredWire(response,toolResponsePayload(response,completion.tool.name));
        const completed=compileMinimalCompletion({input:task.target,draft:currentDraft,representation,request:completion,wire:reply});
        currentDraft=completed.draft;
        checkpoint.factDraftsByPolity[key]=currentDraft;
        checkpoint.modelCallMetrics.push(normalizePoliticalWorldCallMetric({...metrics,call,type:"political-actor",targets:[key],outcome:"answered",elapsedMs:Date.now()-began,systemChars:completion.system.length,userChars:completion.user.length,replyChars:JSON.stringify(reply).length}));
        checkpoint.pauseReason="Political authoring and completion finished; review retained proposal";
      }catch(error){
        // No retry, and never discard earlier accepted facts.
        const retained=structuredClone(currentDraft);
        retained.calls=call;
        const message=String(error?.message||error).slice(0,5000);
        retained.records.push({index:call,groups:[],status:"failed",error:message,completionEvidence:{request:completion,...(reply&&JSON.stringify(reply).length<=512000?{wire:reply}:{})}});
        currentDraft=retained;
        checkpoint.factDraftsByPolity[key]=retained;
        checkpoint.modelCallMetrics.push(normalizePoliticalWorldCallMetric({...metrics,call,type:"political-actor",targets:[key],outcome:"error",elapsedMs:Date.now()-began,systemChars:completion.system.length,userChars:completion.user.length}));
        checkpoint.pauseReason="Completion failed; "+(call===2?"first proposal retained":"earlier proposal retained")+" for review";
        checkpoint.lastError=message;
        failed=true;
      }
      checkpoint.currentTask=null;
      checkpoint.status="paused";
      saved=await savePoliticalWorldV2Checkpoint(checkpoint);
      onProgress?.(checkpoint,saved.persistence);
      if(failed)break;
    }
    if(phases.length&&!completedAny&&!result.state.actorReady&&saved.persistence?.durable&&!signal?.aborted){
      checkpoint.pauseReason="Completion unavailable: no usable closed roster or remaining writable targets; review the retained proposal and rejected facts.";
      saved=await savePoliticalWorldV2Checkpoint(checkpoint);
      onProgress?.(checkpoint,saved.persistence);
    }
    return {prepared,checkpoint,report:summarizePoliticalActorReview(checkpoint,prepared)};
  }finally{running.delete(id);}
}

export const applyPoliticalActorReview = ({ review, freshDetails, polityKey, countryTags = null } = {}) => {
  const { prepared, checkpoint } = review || {};
  if (!prepared || prepared.fresh || !prepared.baseline?.[polityKey] || checkpoint?.actorReviewOnly !== true || prepared.keys.length !== 1 || prepared.keys[0] !== polityKey || !readyKeys(checkpoint,prepared).includes(polityKey)) throw new Error("Only a completed single-profile enrichment can be applied.");
  if(Object.keys(checkpoint.authorReviewsByPolity||{}).length)throw new Error("Discard the detached author review before applying the original enrichment.");
  const source = buildScenarioPoliticalGenerationInputs(freshDetails, { ...options, countryTags });
  if (checkpoint.scenarioId !== prepared.reviewId || checkpoint.inputFingerprint !== prepared.sourceFingerprint || fingerprint(freshDetails,source) !== prepared.sourceFingerprint || freshDetails.scenario.id !== prepared.sourceId || !samePoliticalAuthoringValue(source.baseCountryTags,prepared.inputs.baseCountryTags)) throw new Error("Scenario canon changed after actor review. Generate a new review.");
  const actor = checkpoint.stagedWorld.politicalActors.byPolity[polityKey];
  return { ...structuredClone(freshDetails.data.world.politicalActors), byPolity:{ ...structuredClone(freshDetails.data.world.politicalActors?.byPolity || {}), [polityKey]:structuredClone(actor) } };
};

export const listPoliticalActorReviewRuns = async scenarioId => {
  const {listPoliticalActorReviewCheckpoints}=await import("./storage.js");
  return (await listPoliticalActorReviewCheckpoints(scenarioId)).flatMap(row=>{
    try{
      const p=row.reviewId.split(":");
      if(![10,11].includes(p.length)||decodeURIComponent(p[1])!==scenarioId||!["fresh","enrich"].includes(p[4])||!["expand","closed"].includes(p[5]))return [];
      const benchmarkRun=Number(p[8]),keys=p[6].split("|").map(decodeURIComponent);
      const generationContract=p[7]==="g91"?STAGED_ACTOR_CONTRACT:p[7];
      if(![STAGED_ACTOR_CONTRACT,FACT_ACTOR_CONTRACT].includes(generationContract)||!Number.isInteger(benchmarkRun)||benchmarkRun<1||benchmarkRun>9999||!keys.length||keys.length>reviewActorLimit(generationContract))return [];
      return [{...row,keys,fresh:p[4]==="fresh",expansion:p[5]==="expand",generationContract,benchmarkRun,modelPin:JSON.parse(decodeURIComponent(p[9])),evidencePolicy:politicalEvidencePolicy(p[10])}];
    }catch{return [];}
  });
};
export const deletePoliticalActorReviewRuns=async({scenarioId,reviewIds}={})=>{
  if(!scenarioId||!Array.isArray(reviewIds)||!reviewIds.length)throw Error("Select saved review runs to delete.");
  const ids=[...new Set(reviewIds)],known=new Set((await listPoliticalActorReviewRuns(scenarioId)).map(row=>row.reviewId));
  if(ids.some(id=>!known.has(id)))throw Error("Saved review run does not belong to this scenario.");
  if(ids.some(id=>running.has(id)))throw Error("Cannot delete a running actor review.");
  for(const id of ids)running.add(id);
  try{
    const {deletePoliticalActorReviewCheckpoints}=await import("./storage.js");
    return await deletePoliticalActorReviewCheckpoints(scenarioId,ids);
  }finally{for(const id of ids)running.delete(id);}
};
export const openPoliticalActorReview = async ({prepared,expectedReviewId}) => {
  if(prepared.reviewId!==expectedReviewId)throw new Error("Actor review checkpoint does not match the saved scenario.");
  const checkpoint=await loadPoliticalWorldV2Checkpoint(expectedReviewId);
  if(!checkpoint||checkpoint.actorReviewOnly!==true||checkpoint.inputFingerprint!==prepared.sourceFingerprint||checkpoint.actorGenerationContract!==prepared.generationContract||(checkpoint.actorEvidencePolicy||"strict")!==prepared.evidencePolicy)throw new Error("Actor review checkpoint does not match the saved scenario.");
  return {prepared,checkpoint,report:summarizePoliticalActorReview(checkpoint,prepared)};
};

export const saveDetachedAuthorReview=async({review,polityKey,sourceFingerprint,changes,elapsedReviewMs=0,accepted=false,discard=false}={})=>{
  const prepared=review?.prepared,id=prepared?.reviewId;
  if(!id||running.has(id))throw Error("Actor review is already running or unavailable.");
  if(typeof accepted!=="boolean"||typeof discard!=="boolean"||!Number.isSafeInteger(elapsedReviewMs)||elapsedReviewMs<0)throw Error("Invalid author review metadata.");
  running.add(id);
  try{
    const checkpoint=await loadPoliticalWorldV2Checkpoint(id);
    if(!checkpoint||checkpoint.actorReviewOnly!==true||checkpoint.inputFingerprint!==prepared.sourceFingerprint||checkpoint.actorGenerationContract!==FACT_ACTOR_CONTRACT||(checkpoint.actorEvidencePolicy||"strict")!==prepared.evidencePolicy)
      throw Error("Actor review checkpoint does not match the saved scenario.");
    if(!samePoliticalAuthoringValue(checkpoint.authorReviewsByPolity?.[polityKey],review.checkpoint.authorReviewsByPolity?.[polityKey]))
      throw Error("Saved author review changed. Open the saved run again.");
    const source=openAuthorReviewSource({prepared,checkpoint},polityKey);
    if(!source||source.sourceFingerprint!==sourceFingerprint)throw Error("Generated proposal changed. Open the saved run again before reviewing.");
    const next=structuredClone(checkpoint);
    next.authorReviewsByPolity||={};
    if(discard)delete next.authorReviewsByPolity[polityKey];
    else{
      const result=evaluateAuthorReview(source,changes);
      if(accepted&&!result.nativeComplete)throw Error("Resolve native completeness and governing alignment before accepting the review.");
      next.authorReviewsByPolity[polityKey]={kind:"political-author-review-v1",sourceFingerprint,sourceKind:source.sourceKind,polityKey,scenarioDate:source.input.date,
        changes:result.changes,audit:result.audit,actorPatch:result.patch,pendingReferences:result.pendingReferences,referenceDates:result.referenceDates,
        nativeComplete:result.nativeComplete,accepted,canonicalApplyReady:false,elapsedReviewMs,reviewedAt:new Date().toISOString()};
    }
    const saved=await savePoliticalWorldV2Checkpoint(next);
    if(!saved.persistence?.durable)throw Error("Author review is not durably saved. Keep this workspace open and retry or export the draft.");
    return {prepared,checkpoint:saved,report:summarizePoliticalActorReview(saved,prepared)};
  }finally{running.delete(id);}
};
