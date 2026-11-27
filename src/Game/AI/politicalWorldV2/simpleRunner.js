/*! Open Historia Continuum — deterministic Political World v2 runner */

import { isFinitePowerScore } from "../../../runtime/powerStatus.js";
import { isUnreachableError } from "../providerErrors.js";
import { normalizePoliticalWorldV2Checkpoint, recordPoliticalWorldV2ModelCall, setCheckpointQuality } from "./checkpoint.js";
import { normalizePoliticalWorldCallMetrics } from "./callMetrics.js";
import { actorStageAttemptKey, updateStagedActorAttempts, failStagedActorAttempts } from "./stagedActorWork.js";
import { STAGED_ACTOR_CONTRACT } from "./stagedActorContract.js";
import { createPoliticalWorldV2Executor } from "./executor.js";
import { reopenPoliticalWorldV2OfficeholderCollisions } from "./officeholderCollisions.js";
import { evaluatePoliticalWorldV2Quality } from "./quality.js";
import { acceptedPoliticalWorldV2ActorTargets, deriveNextPoliticalWorldV2Task, summarizePoliticalWorldV2Worklist } from "./simpleWorklist.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const array = (value) => Array.isArray(value) ? value : [];
const uniqueClean = (values) => [...new Set(array(values).map(clean).filter(Boolean))];
const clone = (value) => {
  if (value == null || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};

const taskTargets = (task) => array(task?.targets).map(clean).filter(Boolean);
const attemptKey = (type, target) => `${clean(type)}:${clean(target || "global")}`;
const coverageSet = (checkpoint, key) => new Set(array(checkpoint?.coverage?.[key]).map(clean).filter(Boolean));

const taskProviderCallCeiling = () => 1;

// Why a provider call paused the run, by what the request path recorded on the
// error (AI/providerErrors.js classifyProviderFailure, and the marks main.jsx
// puts on a server it could not reach or a connection that closed), never by
// the words of its message. The message was read for "quota", "rate limit",
// "network" and the like, which a provider answering in another language, or
// a relay rewording it, never said.
const PAUSE_BY_FAILURE = Object.freeze({
  spent: "provider-quota",
  rateLimited: "provider-rate-limit",
  busy: "provider-unavailable",
  unusable: "provider-config",
});
const providerPauseReason = (error) => {
  const byKind = PAUSE_BY_FAILURE[clean(error?.providerFailure?.kind)];
  if (byKind) return byKind;
  if (error?.connectionClosed === true || isUnreachableError(error)) return "provider-unavailable";
  return "task-error";
};

const retryBucket = (checkpoint, key) => {
  checkpoint.retryContext = checkpoint.retryContext && typeof checkpoint.retryContext === "object" ? checkpoint.retryContext : {};
  checkpoint.retryContext[key] = checkpoint.retryContext[key] && typeof checkpoint.retryContext[key] === "object" ? checkpoint.retryContext[key] : {};
  return checkpoint.retryContext[key];
};

const failureErrors = (result, polity, fallback) => {
  const failure = array(result?.generation?.failures).find((entry) => clean(entry?.polityKey) === polity);
  const staging = result?.stagingErrorsByPolity?.[polity];
  const errors = uniqueClean([...(array(failure?.errors)), ...(array(staging))]);
  return errors.length ? errors.slice(0, 8) : [fallback];
};

const actorFailureErrors = (result, polity) => failureErrors(result, polity, "Previous bounded generation attempt did not produce a valid canonical Political Actor for this polity.");
const alignmentFailureErrors = (result, polity) => failureErrors(result, polity, "Previous bounded attempt did not resolve a valid ruling party from the supplied roster for this polity.");

// Political-system fields that passed validation stay locked across one-call
// attempts. A result that reports its locks is authoritative for its targets.
const storePoliticalSystemLocks = (checkpoint, result, accepted, unresolved) => {
  const locks = retryBucket(checkpoint, "politicalSystemLocks");
  for (const polity of accepted) delete locks[polity];
  const reported = result?.generation?.politicalSystemLocksByPolity;
  if (!reported || typeof reported !== "object") return;
  for (const polity of unresolved) {
    if (reported[polity] && typeof reported[polity] === "object") locks[polity] = clone(reported[polity]);
    else delete locks[polity];
  }
};

const recordCoverage = (checkpoint, key, targets) => {
  checkpoint.coverage = checkpoint.coverage && typeof checkpoint.coverage === "object" ? checkpoint.coverage : {};
  const merged = coverageSet(checkpoint, key);
  for (const target of array(targets).map(clean).filter(Boolean)) merged.add(target);
  checkpoint.coverage[key] = [...merged];
};

const bumpAttempts = (checkpoint, type, targets) => {
  checkpoint.attempts = checkpoint.attempts && typeof checkpoint.attempts === "object" ? checkpoint.attempts : {};
  for (const target of array(targets).length ? targets : ["global"]) {
    const key = attemptKey(type, target);
    checkpoint.attempts[key] = Math.max(0, Math.trunc(Number(checkpoint.attempts[key]) || 0)) + 1;
  }
};

const clearAttempts = (checkpoint, type, targets) => {
  checkpoint.attempts = checkpoint.attempts && typeof checkpoint.attempts === "object" ? checkpoint.attempts : {};
  for (const target of array(targets).length ? targets : ["global"]) delete checkpoint.attempts[attemptKey(type, target)];
};

const storeActorGenerationEntries = (checkpoint, result) => {
  checkpoint.generationEntriesByPolity = checkpoint.generationEntriesByPolity && typeof checkpoint.generationEntriesByPolity === "object"
    ? checkpoint.generationEntriesByPolity
    : {};
  const rejected = new Set(array(result?.stagingRejectedPolities));
  for (const entry of [...array(result?.generation?.proposals), ...array(result?.generation?.partialProposals)]) {
    const polity = clean(entry?.item?.polityKey || entry?.proposal?.polityKey);
    if (polity && !rejected.has(polity)) checkpoint.generationEntriesByPolity[polity] = clone(entry);
  }
};

const storeHistoricalVerificationEntries = (checkpoint, result) => {
  checkpoint.generationEntriesByPolity = checkpoint.generationEntriesByPolity && typeof checkpoint.generationEntriesByPolity === "object"
    ? checkpoint.generationEntriesByPolity
    : {};
  for (const entry of array(result?.verificationEntries)) {
    const polity = clean(entry?.item?.polityKey || entry?.proposal?.polityKey);
    const verdict = clean(entry?.historicalVerification?.verdict).toLocaleLowerCase();
    if (polity && ["confirmed", "corrected"].includes(verdict)) {
      checkpoint.generationEntriesByPolity[polity] = clone(entry);
    }
  }
};

const invalidateDownstreamActorCoverage = (checkpoint, targets) => {
  const accepted = uniqueClean(targets);
  if (!accepted.length) return;
  for (const key of ["governing-alignment", "historical-verification"]) {
    const covered = coverageSet(checkpoint, key);
    let changed = false;
    for (const polity of accepted) changed = covered.delete(polity) || changed;
    if (changed) checkpoint.coverage[key] = [...covered];
  }
  // A newly changed actor needs fresh downstream work. Prior verification
  // challenges/attempt exhaustion describe the old actor and must not suppress
  // the new temporal-sentinel/alignment pass.
  clearAttempts(checkpoint, "governing-alignment", accepted);
  clearAttempts(checkpoint, "historical-verification", accepted);
  clearAttempts(checkpoint, "temporal-sentinel", accepted);
  for (const polity of accepted) delete checkpoint.verification?.challenges?.[polity];
  // Alignment feedback named the old actor's party roster.
  for (const polity of accepted) delete checkpoint.retryContext?.governingAlignment?.[polity];
};

export const applySimpleAccounting = (checkpoint, task, result, stagedWorld, inputs = {}) => {
  const next = checkpoint;
  next.stagedWorld = clone(stagedWorld);
  next.stages = next.stages && typeof next.stages === "object" ? next.stages : {};
  next.membership = next.membership && typeof next.membership === "object" ? next.membership : { resolvedInstitutionIds: [] };
  next.verification = next.verification && typeof next.verification === "object" ? next.verification : { challenges: {} };
  next.verification.challenges = next.verification.challenges && typeof next.verification.challenges === "object" ? next.verification.challenges : {};
  next.warnings = [...new Set([...(array(next.warnings).map(clean).filter(Boolean)), ...(array(result?.warnings).map(clean).filter(Boolean))])];

  if (task.type === "political-actor") {
    storeActorGenerationEntries(next, result);
    const declaredRejected = uniqueClean([...array(result?.unresolvedPolities), ...array(result?.stagingRejectedPolities)]);
    const accepted = acceptedPoliticalWorldV2ActorTargets({
      checkpoint: next,
      inputs,
      targets: taskTargets(task),
      rejected: declaredRejected,
    });
    const unresolved = taskTargets(task).filter((polity) => !accepted.includes(polity));
    recordCoverage(next, "political-actor", accepted);
    const stagedMutations = [...array(result?.generation?.proposals),...array(result?.generation?.partialProposals)].filter(entry=>array(entry?.validation?.appliedPaths).length&&!array(result?.stagingRejectedPolities).includes(entry.item?.polityKey)).map(entry=>entry.item?.polityKey);
    invalidateDownstreamActorCoverage(next, task.payload?.actorStage ? uniqueClean([...accepted,...stagedMutations]) : accepted);
    clearAttempts(next, task.type, accepted);
    const feedback = retryBucket(next, "politicalActor");
    for (const polity of accepted) delete feedback[polity];
    for (const polity of unresolved) feedback[polity] = actorFailureErrors(result, polity);
    storePoliticalSystemLocks(next, result, accepted, unresolved);
    if(task.payload?.actorStage&&task.payload.actorStage!=="coverage"){
      const stagedKeys=new Set([...array(result?.generation?.proposals),...array(result?.generation?.partialProposals)].map(e=>e.item?.polityKey).filter(k=>!array(result?.stagingRejectedPolities).includes(k)));
      next.actorStageFeedback ||= {};
      const rows=[];
      for(const polity of taskTargets(task)){
        const work=task.payload.actorWorkByPolity[polity];
        const rejected=!stagedKeys.has(polity)&&!accepted.includes(polity);
        updateStagedActorAttempts(next,task,polity,{actor:next.stagedWorld?.politicalActors?.byPolity?.[polity],rejected,completed:accepted.includes(polity)});
        const unitResults=work.units.map(unit=>{
          const key=actorStageAttemptKey(polity,work.stage,unit.id);
          const attempts=Number(next.attempts[key])||0;
          if(attempts)next.actorStageFeedback[key]=actorFailureErrors(result,polity).map(e=>e.slice(0,1200));
          else delete next.actorStageFeedback[key];
          return {unit:unit.id,attempts,progress:attempts===0};
        });
        const errors=unitResults.some(u=>!u.progress)?actorFailureErrors(result,polity).map(e=>e.slice(0,1200)):[];
        rows.push({polity,stage:work.stage,units:unitResults,errors,accepted:accepted.includes(polity),retained:stagedKeys.has(polity)});
      }
      const transport=array(result?.generation?.diagnostics).map(d=>({matchingToolCalls:d.matchingToolCalls,warnings:array(d.warnings).filter(e=>typeof e==="string").slice(0,8).map(e=>e.slice(0,1200))}));
      next.actorStageDiagnostics=[...array(next.actorStageDiagnostics),{call:next.modelCalls,stage:task.payload.actorStage,rows,transport}].slice(-256);
    }else bumpAttempts(next, task.type, unresolved);
  } else if (task.type === "governing-alignment") {
    const declaredAccepted = new Set(array(result?.acceptedPolities).map(clean).filter(Boolean));
    const declaredRejected = new Set(uniqueClean([...array(result?.unresolvedPolities), ...array(result?.stagingRejectedPolities)]));
    const accepted = taskTargets(task).filter((polity) => declaredAccepted.has(polity) && !declaredRejected.has(polity) && next.stagedWorld?.politicalActors?.byPolity?.[polity]);
    const unresolved = taskTargets(task).filter((polity) => !accepted.includes(polity));
    // Alignment-only materialization is also generated canon, not authored
    // unchanged state. Keep its actual accepted proposal for date verification.
    for (const entry of array(result?.generation?.proposals)) {
      const polity = clean(entry?.item?.polityKey || entry?.proposal?.polityKey);
      if (accepted.includes(polity) && !next.generationEntriesByPolity?.[polity]) {
        next.generationEntriesByPolity ||= {};
        next.generationEntriesByPolity[polity] = clone(entry);
      }
    }
    recordCoverage(next, "governing-alignment", accepted);
    clearAttempts(next, task.type, accepted);
    const feedback = retryBucket(next, "governingAlignment");
    for (const polity of accepted) delete feedback[polity];
    for (const polity of unresolved) feedback[polity] = alignmentFailureErrors(result, polity);
    bumpAttempts(next, task.type, unresolved);
  } else if (task.type === "institution-discovery") {
    next.stages.institutionDiscovery = "complete";
    clearAttempts(next, task.type, []);
  } else if (task.type === "institution-membership-resolution") {
    // One institution, or several batched into one call; each resolves or
    // counts an attempt on its own.
    const institutionIds = uniqueClean(taskTargets(task).length ? taskTargets(task) : [task?.payload?.institutionId]);
    const unresolvedIds = new Set(array(result?.unresolvedInstitutionIds).map(clean).filter(Boolean));
    const accepted = institutionIds.filter((id) => !unresolvedIds.has(id));
    const resolved = new Set(array(next.membership.resolvedInstitutionIds).map(clean).filter(Boolean));
    for (const id of accepted) resolved.add(id);
    next.membership.resolvedInstitutionIds = [...resolved];
    clearAttempts(next, task.type, accepted);
    if (institutionIds.length > accepted.length) bumpAttempts(next, task.type, institutionIds.filter((id) => unresolvedIds.has(id)));
  } else if (task.type === "institution-governance") {
    next.stages.institutionGovernance = "complete";
    clearAttempts(next, task.type, []);
  } else if (task.type === "agreement-resolution") {
    next.stages.agreements = "complete";
    clearAttempts(next, task.type, []);
  } else if (task.type === "power-evidence") {
    const accepted = taskTargets(task).filter((polity) => isFinitePowerScore(next.stagedWorld?.powerStatus?.byPolity?.[polity]?.score));
    recordCoverage(next, "power-evidence", accepted);
    clearAttempts(next, task.type, accepted);
    const unresolved = taskTargets(task).filter((polity) => !accepted.includes(polity));
    if (unresolved.length) bumpAttempts(next, task.type, unresolved);
  } else if (task.type === "temporal-sentinel") {
    recordCoverage(next, "historical-verification", array(result?.clearPolities));
    clearAttempts(next, task.type, array(result?.clearPolities));
    for (const polity of array(result?.clearPolities)) delete next.verification.challenges[polity];
    for (const [polity, finding] of Object.entries(result?.challenges || {})) next.verification.challenges[polity] = clone(finding);
    if (array(result?.missingActorTargets).length) {
      for (const polity of array(result.missingActorTargets)) {
        const actors = coverageSet(next, "political-actor");
        actors.delete(polity);
        next.coverage["political-actor"] = [...actors];
      }
    }
  } else if (task.type === "historical-verification") {
    storeHistoricalVerificationEntries(next, result);
    recordCoverage(next, "historical-verification", array(result?.acceptedPolities));
    clearAttempts(next, task.type, array(result?.acceptedPolities));
    for (const polity of array(result?.acceptedPolities)) delete next.verification.challenges[polity];
    if (array(result?.unresolvedPolities).length) bumpAttempts(next, task.type, array(result.unresolvedPolities));
    if (array(result?.correctedPolities).length) {
      const aligned = coverageSet(next, "governing-alignment");
      for (const polity of array(result.correctedPolities)) aligned.delete(polity);
      next.coverage["governing-alignment"] = [...aligned];
    }
  }
  if (task.type === "temporal-sentinel" || task.type === "historical-verification") {
    reopenPoliticalWorldV2OfficeholderCollisions(next, clean(inputs?.scenarioDate || next.scenarioDate));
  }

  return next;
};

const recordTaskFailure = (checkpoint, task, error) => {
  const message = clean(error?.message || error) || "Political World v2 task could not use the AI answer";
  if(task.payload?.actorStage&&task.payload.actorStage!=="coverage"){
    failStagedActorAttempts(checkpoint,task);
    checkpoint.actorStageFeedback ||= {};
    const rows=taskTargets(task).map(polity=>({polity,stage:task.payload.actorStage,accepted:false,retained:false,errors:[message.slice(0,1200)],units:task.payload.actorWorkByPolity[polity].units.map(unit=>{const key=actorStageAttemptKey(polity,task.payload.actorStage,unit.id);checkpoint.actorStageFeedback[key]=[message.slice(0,1200)];return {unit:unit.id,attempts:checkpoint.attempts[key],progress:false};})}));
    if(checkpoint.modelCalls>0)checkpoint.actorStageDiagnostics=[...array(checkpoint.actorStageDiagnostics),{call:checkpoint.modelCalls,stage:task.payload.actorStage,rows}].slice(-256);
  }else bumpAttempts(checkpoint, task.type, taskTargets(task));
  checkpoint.warnings = uniqueClean([...array(checkpoint.warnings), `${task.type}: ${message}`]);
};

export const runSimplePoliticalWorldV2 = async ({
  checkpoint,
  inputs,
  maxModelCalls = 20,
  allowEntityExpansion = false,
  callModel,
  signal = null,
  reconcileDeterministic = null,
  evaluateQuality = evaluatePoliticalWorldV2Quality,
  onCheckpoint = null,
  onPhase = null,
  // Test seam: the executor that turns a task into a result.
  createExecutor = createPoliticalWorldV2Executor,
} = {}) => {
  let current = normalizePoliticalWorldV2Checkpoint(checkpoint);
  if (!current) throw new Error("Invalid Political World v2 checkpoint");
  if(current.actorGenerationContract!==undefined&&current.actorGenerationContract!==STAGED_ACTOR_CONTRACT)throw new Error("Unsupported Political World actor generation contract");
  const budget = Math.max(0, Math.trunc(Number(maxModelCalls) || 0));
  const startCalls = Number(current.modelCalls) || 0;
  const sessionLimit = startCalls + budget;
  const totalLimit = Math.max(0, Math.trunc(Number(current.totalModelCallCeiling) || 0));

  const executor = createExecutor({ inputs, allowEntityExpansion, ...(callModel ? { callModel } : {}), signal });

  let savedDurably = true;
  const persist = async () => {
    if (typeof reconcileDeterministic === "function") current = reconcileDeterministic(current, inputs);
    // The same relevance the pipeline's final evaluation uses, so an actor that
    // only the richer depth standard finds incomplete cannot read as Canonical
    // mid-run.
    current = setCheckpointQuality(current, evaluateQuality({
      checkpoint: current,
      polities: inputs?.polities || [],
      relevanceByPolity: inputs?.relevanceByPolity || {},
      historicalVerificationRequired: current.historicalVerificationRequired === true,
    }));
    const worklistSummary = summarizePoliticalWorldV2Worklist({ checkpoint: current, inputs });
    current.worklistSummary = clone(worklistSummary);
    current.updatedAt = new Date().toISOString();
    // onCheckpoint may report whether the save reached durable storage.
    const persisted = await onCheckpoint?.(clone(current), worklistSummary);
    savedDurably = persisted?.durable !== false;
  };

  await persist();

  while (true) {
    if (signal?.aborted) {
      current.status = "paused";
      current.pauseReason = "aborted";
      current.currentTask = null;
      await persist();
      return current;
    }
    if (current.actorReviewOnly === true && !deriveNextPoliticalWorldV2Task({ checkpoint: current, inputs })) {
      current.status = "paused";
      current.pauseReason = summarizePoliticalWorldV2Worklist({ checkpoint: current, inputs })?.deferred?.length ? "bounded-unresolved" : "actor-review-finished";
      current.currentTask = null;
      await persist();
      return current;
    }
    if (current.quality?.canonicalReady === true && current.actorReviewOnly !== true) {
      current.status = "complete";
      current.pauseReason = "";
      current.currentTask = null;
      await persist();
      return current;
    }
    if ((Number(current.modelCalls) || 0) >= totalLimit) {
      current.status = "paused";
      current.pauseReason = "total-model-call-budget";
      current.lastError = `Political World generation reached its lifetime safety ceiling of ${totalLimit} AI calls. Completed work is saved; inspect unresolved targets instead of blindly spending more calls.`;
      current.currentTask = null;
      await persist();
      return current;
    }
    const task = deriveNextPoliticalWorldV2Task({ checkpoint: current, inputs });
    if (!task) {
      const summary = summarizePoliticalWorldV2Worklist({ checkpoint: current, inputs });
      current.status = "paused";
      current.pauseReason = summary?.deferred?.length ? "bounded-unresolved" : "unresolved-without-work";
      current.currentTask = null;
      if (summary?.deferred?.length) {
        const sample = summary.deferred.slice(0, 6).map((entry) => `${entry.kind}:${entry.target}`).join(", ");
        current.lastError = `Deferred ${summary.deferred.length} unresolved target(s) after bounded retries this session${sample ? `: ${sample}` : ""}`;
      }
      await persist();
      return current;
    }
    const usedCalls = Number(current.modelCalls) || 0;
    const sessionCallsRemaining = Math.max(0, sessionLimit - usedCalls);
    const totalCallsRemaining = Math.max(0, totalLimit - usedCalls);
    const callsRemaining = Math.min(sessionCallsRemaining, totalCallsRemaining);
    const taskCallCeiling = taskProviderCallCeiling(task);
    // Every deterministic work item is a one-call transaction. Do not start a
    // task unless both the per-session budget and the lifetime safety envelope can
    // contain it; corrective retries remain later checkpointed work items.
    if (callsRemaining < taskCallCeiling) {
      current.status = "paused";
      current.pauseReason = totalCallsRemaining < taskCallCeiling ? "total-model-call-budget" : "model-call-budget";
      if (current.pauseReason === "total-model-call-budget") {
        current.lastError = `Political World generation reached its lifetime safety ceiling of ${totalLimit} AI calls. Completed work is saved; inspect unresolved targets instead of blindly spending more calls.`;
      }
      current.currentTask = null;
      await persist();
      return current;
    }

    // Paid work that cannot be saved is lost on a reload, so no further call is
    // spent until storage works again. Resume retries the save.
    if (!savedDurably) {
      current.status = "paused";
      current.pauseReason = "storage-unavailable";
      current.lastError = "Political World progress could not be saved on this device, so generation paused before spending another AI call. Free up storage or leave private browsing, then press Resume Generation.";
      current.currentTask = null;
      await persist();
      return current;
    }

    current.status = "running";
    current.pauseReason = "";
    current.currentTask = clone(task);
    current.lastError = "";
    await persist();

    let taskModelCalls = 0;
    const consumeModelCall = async () => {
      const used = Number(current.modelCalls) || 0;
      if (used >= totalLimit) {
        const error = new Error("Political World v2 lifetime model-call safety ceiling reached.");
        error.code = "POLITICAL_WORLD_V2_TOTAL_BUDGET";
        throw error;
      }
      if (used >= sessionLimit) {
        const error = new Error("Political World v2 model-call budget reached for this run.");
        error.code = "POLITICAL_WORLD_V2_BUDGET";
        throw error;
      }
      current = recordPoliticalWorldV2ModelCall(current, { type: task.type, stage: task.stage });
      taskModelCalls += 1;
      await persist();
      if(!savedDurably){const error=new Error("Political World progress could not be saved before spending an AI call");error.code="POLITICAL_WORLD_V2_STORAGE";throw error;}
    };

    const recordCallMetrics = metrics => {
      current.modelCallMetrics = normalizePoliticalWorldCallMetrics([...array(current.modelCallMetrics), { ...metrics, call: current.modelCalls, type: task.type, actorStage:task.payload?.actorStage, targets: taskTargets(task) }]);
    };
    try {
      // applyJobResult writes staging rejections (stagingRejectedPolities,
      // stagingErrorsByPolity) onto the result it is given; accounting must read
      // that same object or the rejections never reach the retry feedback.
      const tell = phase => { try { onPhase?.(phase); } catch { /* optional UI */ } };
      tell("request");
      const result = clone(await executor.executeJob(task, clone(current), { consumeModelCall, recordCallMetrics }));
      tell("validation");
      const applied = await executor.applyJobResult({ checkpoint: clone(current), job: task, result });
      current = applySimpleAccounting(current, task, result, applied?.stagedWorld ?? current.stagedWorld, inputs);
      current.currentTask = null;
      tell("checkpoint");
      await persist();
    } catch (error) {
      if (error?.name === "AbortError" || signal?.aborted) {
        current.status = "paused";
        current.pauseReason = "aborted";
        current.currentTask = null;
        await persist();
        return current;
      }
      if(error?.code==="POLITICAL_WORLD_V2_STORAGE"){
        current.status="paused";current.pauseReason="storage-unavailable";current.lastError=error.message;current.currentTask=null;await persist();return current;
      }
      if (error?.code === "POLITICAL_WORLD_V2_BUDGET" || error?.code === "POLITICAL_WORLD_V2_TOTAL_BUDGET") {
        current.status = "paused";
        current.pauseReason = error.code === "POLITICAL_WORLD_V2_TOTAL_BUDGET" ? "total-model-call-budget" : "model-call-budget";
        if (current.pauseReason === "total-model-call-budget") {
          current.lastError = `Political World generation reached its lifetime safety ceiling of ${totalLimit} AI calls. Completed work is saved; inspect unresolved targets instead of blindly spending more calls.`;
        }
        current.currentTask = null;
        await persist();
        return current;
      }
      // The answer came back and was paid for, but the task could not use it
      // (an unreadable payload, a job that needed a second call). Count the
      // attempt like any failed result, so the bounded retry shrinks the batch
      // and defers the target; pausing here repeated the same paid call on
      // every Resume forever.
      if (taskModelCalls > 0 && error?.politicalWorldV2ProviderCall !== true) {
        recordTaskFailure(current, task, error);
        current.currentTask = null;
        await persist();
        continue;
      }
      // Validation failures are returned as a normal job result and retried with
      // corrective feedback. What is left is transport, provider,
      // cancellation-adjacent or an executor failure before any call, and must
      // pause the session immediately. Treating it as a bad polity burns quota
      // while no canonical result can possibly be accepted.
      current.status = "paused";
      current.pauseReason = providerPauseReason(error);
      current.lastError = clean(error?.message || error || "Political World v2 task failed before producing a validation result");
      current.currentTask = null;
      await persist();
      return current;
    }
  }
};
