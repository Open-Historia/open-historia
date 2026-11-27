/*! Detached actor review. Uses the real V2 executor and acceptance gates; never writes scenario canon. */
import { buildScenarioPoliticalGenerationInputs } from "../../../runtime/politicalWorldGenerationReview.js";
import { reviewPoliticalAuthoring, reviewPoliticalActorQuality, samePoliticalAuthoringValue, MODERN_DAY_REVIEW_SAMPLE } from "../../../runtime/politicalAuthoringReview.js";
import { buildPoliticalWorldInputFingerprint, createPoliticalWorldV2Checkpoint } from "./checkpoint.js";
import { temporalVerificationRequiredFor } from "./pipeline.js";
import { activePoliticalWorldV2Polities, acceptedPoliticalWorldV2ActorTargets } from "./simpleWorklist.js";
import { runSimplePoliticalWorldV2 } from "./simpleRunner.js";
import { STAGED_ACTOR_CONTRACT } from "./stagedActorContract.js";
import { callAI } from "../main.jsx";
import { loadPoliticalWorldV2Checkpoint, savePoliticalWorldV2Checkpoint } from "./storage.js";

export { MODERN_DAY_REVIEW_SAMPLE };
const options = { mode: "uniform", uniformDepth: "full" };
const fingerprint = (details, inputs) => buildPoliticalWorldInputFingerprint({ scenarioId: details?.scenario?.id, scenarioDate: inputs.scenarioDate, world: inputs.world, roundZeroContext: inputs.roundZeroContext });
export const preparePoliticalActorReview = ({ details, targets, fresh = false, countryTags = null, allowEntityExpansion = false, modelPin = null, benchmarkRun = 1 } = {}) => {
  const keys = [...new Set(targets || [])].sort();
  const source = buildScenarioPoliticalGenerationInputs(details, { ...options, countryTags });
  const active = new Set(activePoliticalWorldV2Polities(source));
  if (!details?.scenario?.id || !source.scenarioDate || !keys.length || keys.length > 8 || keys.some(key => !active.has(key))) throw new Error("Actor review requires one to eight active scenario polities.");
  const sourceFingerprint = fingerprint(details, source);
  const tagsFingerprint = buildPoliticalWorldInputFingerprint({world:{polityOverrides:countryTags || {}}});
  const detached = structuredClone(details);
  if (fresh) for (const key of keys) delete detached.data.world.politicalActors?.byPolity?.[key];
  const inputs = buildScenarioPoliticalGenerationInputs(detached, { ...options, countryTags });
  inputs.polities = inputs.polities.filter(entry => keys.includes(entry.polityKey));
  const baseline = Object.fromEntries(keys.map(key => [key, source.politicalActors.byPolity[key] || null]));
  // Fresh review rebuilds actors, not the scenario author's definition of
  // the measured legislature. Preserve a known body/capacity as input scope.
  inputs.actorLegislatureScopeByPolity=Object.fromEntries(keys.map(key=>[key,baseline[key]?.government]).filter(([,g])=>g?.legislature&&Number.isInteger(g.legislatureSeats)&&g.legislatureSeats>0).map(([key,g])=>[key,{legislature:g.legislature,legislatureSeats:g.legislatureSeats}]));
  const expansion = fresh || allowEntityExpansion === true;
  const pin = modelPin ? {id:String(modelPin.id||""),provider:String(modelPin.provider||""),model:String(modelPin.model||"")} : null;
  if (pin && (!pin.id || !pin.provider || !pin.model)) throw new Error("Select a configured benchmark model.");
  if (!Number.isInteger(benchmarkRun) || benchmarkRun < 1 || benchmarkRun > 9999) throw new Error("Invalid benchmark run number");
  // New experimental runs never consume or replace the earlier live evidence.
  const namespace = ":g91:"+benchmarkRun+":"+encodeURIComponent(JSON.stringify(pin));
  const reviewId = "actor-review:" + encodeURIComponent(details.scenario.id) + ":" + sourceFingerprint + ":" + tagsFingerprint + ":" + (fresh ? "fresh" : "enrich") + ":" + (expansion ? "expand" : "closed") + ":" + keys.map(encodeURIComponent).join("|") + namespace;
  return { inputs, keys, baseline, sourceFingerprint, reviewId, fresh, expansion, modelPin:pin, benchmarkRun, sourceId: details.scenario.id };
};

const readyKeys = (checkpoint, prepared) => acceptedPoliticalWorldV2ActorTargets({ checkpoint, inputs: prepared.inputs, targets: prepared.keys }).filter(key =>
  ["political-actor", "governing-alignment", ...(checkpoint.historicalVerificationRequired ? ["historical-verification"] : [])].every(stage => checkpoint.coverage?.[stage]?.includes(key)));
export const summarizePoliticalActorReview = (checkpoint, prepared) => {
  const ready = readyKeys(checkpoint, prepared);
  return { kind: "political-actor-review-report-v1", sourceId: prepared.sourceId, sourceFingerprint: prepared.sourceFingerprint, scenarioDate: prepared.inputs.scenarioDate, historyAuthority: prepared.inputs.historyAuthority, historicalVerificationRequired: checkpoint.historicalVerificationRequired, fresh: prepared.fresh, allowEntityExpansion: prepared.expansion, modelPin: prepared.modelPin, benchmarkRun:prepared.benchmarkRun, ready, modelCalls: checkpoint.modelCalls, totalModelCallCeiling: checkpoint.totalModelCallCeiling, callMetrics: checkpoint.modelCallMetrics, actorGenerationContract:checkpoint.actorGenerationContract, actorStageDiagnostics:checkpoint.actorStageDiagnostics, actorStageFeedback:checkpoint.actorStageFeedback, attempts: checkpoint.attempts, retryContext: checkpoint.retryContext, pauseReason: checkpoint.pauseReason, warnings: checkpoint.warnings, lastError: checkpoint.lastError,
    actors: prepared.keys.map(key => {
      const before = prepared.baseline[key];
      const after = checkpoint.stagedWorld?.politicalActors?.byPolity?.[key] || null;
      return { polityKey:key, ready:ready.includes(key), before, after, beforeReview:reviewPoliticalAuthoring(before || {}), afterReview:reviewPoliticalAuthoring(after || {}), beforeQuality:reviewPoliticalActorQuality(before), afterQuality:reviewPoliticalActorQuality(after), changed:!samePoliticalAuthoringValue(before,after) };
    }) };
};
const running = new Set();
export const runPoliticalActorReview = async ({ prepared, maxModelCalls, callModel, signal, onProgress, onPhase } = {}) => {
  const cap = Number(maxModelCalls);
  if (!Number.isInteger(cap) || cap < 1 || cap > 32) throw new Error("Actor review requires a call budget from 1 to 32.");
  const id = prepared.reviewId;
  if (running.has(id)) throw new Error("Actor review is already running.");
  running.add(id);
  try {
    let checkpoint = await loadPoliticalWorldV2Checkpoint(id);
    if (checkpoint && (checkpoint.actorReviewOnly !== true || checkpoint.actorGenerationContract!==STAGED_ACTOR_CONTRACT || checkpoint.inputFingerprint !== prepared.sourceFingerprint)) throw new Error("Actor review checkpoint does not match the saved scenario.");
    if (!checkpoint) {
      checkpoint = createPoliticalWorldV2Checkpoint({ scenarioId:id, scenarioDate:prepared.inputs.scenarioDate, inputFingerprint:prepared.sourceFingerprint, stagedWorld:prepared.inputs.world, totalModelCallCeiling:cap, maxModelCalls:cap });
      checkpoint.actorReviewOnly = true;
      checkpoint.actorGenerationContract = STAGED_ACTOR_CONTRACT;
      checkpoint.allowEntityExpansion = prepared.expansion;
      checkpoint.historicalVerificationRequired = temporalVerificationRequiredFor(prepared.inputs.world, prepared.inputs.scenarioDate);
    } else {
      // A repeated explicit review can raise, never silently exceed, the selected total cap.
      checkpoint.totalModelCallCeiling = Math.max(checkpoint.modelCalls, cap);
    }
    const invoke = prepared.modelPin ? (system,history,opts)=>(callModel||callAI)(system,history,{...opts,__pinnedModel:prepared.modelPin}) : callModel;
    const result = await runSimplePoliticalWorldV2({ checkpoint, inputs:prepared.inputs, maxModelCalls:Math.max(0,cap-checkpoint.modelCalls), allowEntityExpansion:prepared.expansion, callModel:invoke, signal, onPhase,
      onCheckpoint:async current => { const saved = await savePoliticalWorldV2Checkpoint(current); onProgress?.(current, saved.persistence); return saved.persistence; }
    });
    return { prepared, checkpoint:result, report:summarizePoliticalActorReview(result,prepared) };
  } finally { running.delete(id); }
};
export const applyPoliticalActorReview = ({ review, freshDetails, polityKey, countryTags = null } = {}) => {
  const { prepared, checkpoint } = review || {};
  if (!prepared || prepared.fresh || !prepared.baseline?.[polityKey] || checkpoint?.actorReviewOnly !== true || prepared.keys.length !== 1 || prepared.keys[0] !== polityKey || !readyKeys(checkpoint,prepared).includes(polityKey)) throw new Error("Only a completed single-profile enrichment can be applied.");
  const source = buildScenarioPoliticalGenerationInputs(freshDetails, { ...options, countryTags });
  if (checkpoint.scenarioId !== prepared.reviewId || checkpoint.inputFingerprint !== prepared.sourceFingerprint || fingerprint(freshDetails,source) !== prepared.sourceFingerprint || freshDetails.scenario.id !== prepared.sourceId || !samePoliticalAuthoringValue(source.baseCountryTags,prepared.inputs.baseCountryTags)) throw new Error("Scenario canon changed after actor review. Generate a new review.");
  const actor = checkpoint.stagedWorld.politicalActors.byPolity[polityKey];
  return { ...structuredClone(freshDetails.data.world.politicalActors), byPolity:{ ...structuredClone(freshDetails.data.world.politicalActors?.byPolity || {}), [polityKey]:structuredClone(actor) } };
};
