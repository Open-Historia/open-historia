/*! Detached actor review. Uses the real V2 executor and acceptance gates; never writes scenario canon. */
import { buildScenarioPoliticalGenerationInputs } from "../../../runtime/politicalWorldGenerationReview.js";
import { reviewPoliticalAuthoring, reviewPoliticalActorQuality, samePoliticalAuthoringValue, MODERN_DAY_REVIEW_SAMPLE } from "../../../runtime/politicalAuthoringReview.js";
import { buildPoliticalWorldInputFingerprint, createPoliticalWorldV2Checkpoint, grantPoliticalWorldV2ModelCalls } from "./checkpoint.js";
import { temporalVerificationRequiredFor, resetDeferredPoliticalWorldV2Attempts } from "./pipeline.js";
import { activePoliticalWorldV2Polities, acceptedPoliticalWorldV2ActorTargets } from "./simpleWorklist.js";
import { runSimplePoliticalWorldV2 } from "./simpleRunner.js";
import { STAGED_ACTOR_CONTRACT } from "./stagedActorContract.js";
import { FACT_ACTOR_CONTRACT } from "../politicalWorldV3/factActorTask.js";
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
  return { kind: "political-actor-review-report-v1", sourceId: prepared.sourceId, sourceFingerprint: prepared.sourceFingerprint, scenarioDate: prepared.inputs.scenarioDate, historyAuthority: prepared.inputs.historyAuthority, historicalVerificationRequired: checkpoint.historicalVerificationRequired, fresh: prepared.fresh, allowEntityExpansion: prepared.expansion, modelPin: prepared.modelPin, benchmarkRun:prepared.benchmarkRun, actorConcurrency:prepared.actorConcurrency||1, evidencePolicy:prepared.evidencePolicy||"strict", ready, modelCalls: checkpoint.modelCalls, totalModelCallCeiling: checkpoint.totalModelCallCeiling, ceilingGrants:structuredClone(checkpoint.ceilingGrants||[]), callMetrics: checkpoint.modelCallMetrics, actorGenerationContract:checkpoint.actorGenerationContract, actorStageDiagnostics:checkpoint.actorStageDiagnostics, actorStageFeedback:checkpoint.actorStageFeedback, factDraftsByPolity:structuredClone(checkpoint.factDraftsByPolity||{}), authorReviewsByPolity:structuredClone(checkpoint.authorReviewsByPolity||{}), attempts: checkpoint.attempts, retryContext: checkpoint.retryContext, pauseReason: checkpoint.pauseReason, warnings: checkpoint.warnings, lastError: checkpoint.lastError,
    actors: prepared.keys.map(key => {
      const before = prepared.baseline[key];
      const after = checkpoint.stagedWorld?.politicalActors?.byPolity?.[key] || null;
      return { polityKey:key, ready:ready.includes(key), before, after, beforeReview:reviewPoliticalAuthoring(before || {}), afterReview:reviewPoliticalAuthoring(after || {}), beforeQuality:reviewPoliticalActorQuality(before), afterQuality:reviewPoliticalActorQuality(after), rosterComparison:sourceComparison({evaluationActor:before},after||checkpoint.factDraftsByPolity?.[key]?.patch), changed:!samePoliticalAuthoringValue(before,after) };
    }) };
};
const running = new Set();
export const runPoliticalActorReview = async ({ prepared, maxModelCalls, callModel, signal, onProgress, onPhase, retryDeferred = false, expectedReviewId = null, requireNew = false, continuation = null } = {}) => {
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
    if (checkpoint && (checkpoint.actorReviewOnly !== true || checkpoint.actorGenerationContract!==(prepared.generationContract||FACT_ACTOR_CONTRACT) || checkpoint.inputFingerprint !== prepared.sourceFingerprint || (checkpoint.actorEvidencePolicy||"strict")!==(prepared.evidencePolicy||"strict"))) throw new Error("Actor review checkpoint does not match the saved scenario.");
    if(continuation!==null&&(!checkpoint||checkpoint.modelCalls!==continuation.modelCalls||
      checkpoint.totalModelCallCeiling!==continuation.totalModelCallCeiling))
      throw new Error("Saved actor review changed. Open the saved run again before continuing.");
    if (!checkpoint) {
      checkpoint = createPoliticalWorldV2Checkpoint({ scenarioId:id, scenarioDate:prepared.inputs.scenarioDate, inputFingerprint:prepared.sourceFingerprint, stagedWorld:prepared.inputs.world, totalModelCallCeiling:cap, maxModelCalls:cap });
      checkpoint.actorReviewOnly = true;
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
