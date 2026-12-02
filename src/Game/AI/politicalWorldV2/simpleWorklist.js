/*! Open Historia Continuum — deterministic Political World v2 worklist
 *
 * This intentionally replaces the self-mutating job graph for normal v2 runs.
 * Work is derived from staged canon + explicit unresolved sets on every loop.
 * Nothing can create a second source of truth for progress.
 */

import { normalizeInstitutions, validateInstitutionTemporalBaseline } from "../../../runtime/institutions.js";
import { isFinitePowerScore } from "../../../runtime/powerStatus.js";
import { POLITICAL_GENERATION_NEEDS, buildPoliticalGenerationPlan } from "../../../runtime/politicalWorldGeneration.js";
import { historicalChallengeReviewContext } from "./verificationEntry.js";
import { stagedActorEnabled, stagedActorWorklist, stagedActorTask } from "./stagedActorWork.js";
import { FACT_ACTOR_CONTRACT } from "../politicalWorldV3/factActorTask.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const array = (value) => Array.isArray(value) ? value : [];
const unique = (values) => [...new Set(array(values).map(clean).filter(Boolean))];
const chunkCount = (count, size) => count > 0 ? Math.ceil(count / Math.max(1, size)) : 0;

export const SIMPLE_V2_BATCH = Object.freeze({
  politicalActor: 12,
  politicalActorRetry: 6,
  // Actors missing only their numeric landscape go to the generator's compact
  // fast call, which takes 48 in one request.
  landscapeBackfill: 48,
  governingAlignment: 48,
  governingAlignmentRetry: 6,
  institutionMembers: 6,
  powerEvidence: 24,
  temporalSentinel: 12,
  historicalVerification: 4,
});

export const activePoliticalWorldV2Polities = (inputs = {}) => array(inputs?.polities)
  .filter((entry) => typeof entry === "string" || entry?.active !== false)
  .map((entry) => clean(typeof entry === "string" ? entry : entry?.polityKey))
  .filter(Boolean);

const coverageSet = (checkpoint, key) => new Set(array(checkpoint?.coverage?.[key]).map(clean).filter(Boolean));
export const SIMPLE_V2_MAX_ATTEMPTS = Object.freeze({
  "political-actor": 2,
  "governing-alignment": 2,
  "institution-discovery": 2,
  "institution-governance": 2,
  "institution-membership-resolution": 2,
  "agreement-resolution": 2,
  "power-evidence": 3,
  "temporal-sentinel": 2,
  "historical-verification": 2,
});

export const politicalWorldV2AttemptCount = (checkpoint, kind, target) => Math.max(0, Math.trunc(Number(checkpoint?.attempts?.[`${clean(kind)}:${clean(target || "global")}`]) || 0));
export const politicalWorldV2MaxAttempts = (kind) => Math.max(1, Math.trunc(Number(SIMPLE_V2_MAX_ATTEMPTS[clean(kind)]) || 2));
export const politicalWorldV2TargetExhausted = (checkpoint, kind, target) => (kind==="political-actor"&&checkpoint?.actorGenerationContract===FACT_ACTOR_CONTRACT&&Boolean(checkpoint?.factDraftsByPolity?.[target]?.evidenceGap||checkpoint?.actorEvidencePolicy==="historical-authoring"&&checkpoint?.factDraftsByPolity?.[target]?.authorReviewPending)) || politicalWorldV2AttemptCount(checkpoint, kind, target) >= politicalWorldV2MaxAttempts(kind);
const missingFromCoverage = (expected, checkpoint, key) => {
  const covered = coverageSet(checkpoint, key);
  return expected.filter((polity) => !covered.has(polity));
};

const politicalWorldV2ActorCompleteness = ({ checkpoint, inputs } = {}) => {
  const expected = activePoliticalWorldV2Polities(inputs);
  try {
    const plan = buildPoliticalGenerationPlan({
      polities: array(inputs?.polities),
      politicalActors: checkpoint?.stagedWorld?.politicalActors,
      relevanceByPolity: inputs?.relevanceByPolity || {},
      scenarioDate: clean(checkpoint?.scenarioDate || inputs?.scenarioDate),
      maxBatchSize: SIMPLE_V2_BATCH.politicalActor,
      behaviorallyCompleteStandard: true,
      requireRepresentationCoverage: true,
      reviewLegislativeCoverage: checkpoint?.allowEntityExpansion === true,
    });
    const incomplete = new Set(array(plan?.items).map((item) => clean(item?.polityKey)).filter(Boolean));
    // The generator sends an actor that lacks only its numeric landscape to a
    // separate fast call. A task that mixed those with other actors made two
    // calls against a one-call ceiling, so the worklist keeps them apart.
    const landscapeOnly = new Set(array(plan?.items)
      .filter((item) => array(item?.needs).length === 1 && item.needs[0] === POLITICAL_GENERATION_NEEDS.QUANTITATIVE_LANDSCAPE)
      .map((item) => clean(item?.polityKey))
      .filter(Boolean));
    return { ok: true, incomplete: expected.filter((polity) => incomplete.has(polity)), landscapeOnly, itemsByPolity: new Map(plan.items.map(item => [item.polityKey, item])) };
  } catch {
    // Preserve the legacy coverage fallback for diagnostic/old-job consumers
    // whose fixtures predate a valid scenario date. The *acceptance* seam below
    // still fails closed so a live provider result cannot be marked complete
    // merely because the native planner itself failed.
    return { ok: false, incomplete: [], landscapeOnly: new Set(), itemsByPolity: new Map() };
  }
};

// One provider call per actor task: landscape-only actors and the rest never
// share a batch. The first open target decides which kind this task takes.
const oneCallActorTargets = (targets, landscapeOnly) => {
  if (!targets.length) return [];
  const landscape = landscapeOnly.has(targets[0]);
  return targets.filter((polity) => landscapeOnly.has(polity) === landscape);
};

export const behaviorallyIncompletePoliticalWorldV2Actors = ({ checkpoint, inputs } = {}) => (
  politicalWorldV2ActorCompleteness({ checkpoint, inputs }).incomplete
);

export const incompletePoliticalWorldV2Actors = ({ checkpoint, inputs } = {}) => {
  const expected = activePoliticalWorldV2Polities(inputs);
  const covered = coverageSet(checkpoint, "political-actor");
  const behaviorallyIncomplete = new Set(behaviorallyIncompletePoliticalWorldV2Actors({ checkpoint, inputs }));
  return expected.filter((polity) => !covered.has(polity) || behaviorallyIncomplete.has(polity));
};

export const acceptedPoliticalWorldV2ActorTargets = ({ checkpoint, inputs, targets = [], rejected = [] } = {}) => {
  const completeness = politicalWorldV2ActorCompleteness({ checkpoint, inputs });
  if (!completeness.ok) return [];
  const behaviorallyIncomplete = new Set(completeness.incomplete);
  const rejectedSet = new Set(unique(rejected));
  return unique(targets).filter((polity) => (
    !rejectedSet.has(polity)
    && checkpoint?.stagedWorld?.politicalActors?.byPolity?.[polity]
    && !behaviorallyIncomplete.has(polity)
  ));
};

const activeInstitutions = (checkpoint) => {
  const world = checkpoint?.stagedWorld || {};
  const scenarioDate = clean(checkpoint?.scenarioDate);
  return Object.values(normalizeInstitutions(world?.institutions, world).byId)
    .filter((institution) => validateInstitutionTemporalBaseline({ institution, scenarioDate }).valid)
    .map((institution) => clean(institution?.id))
    .filter(Boolean)
    .sort();
};

export const derivePoliticalWorldV2MembershipSurface = (checkpoint) => {
  const activeInstitutionIds = activeInstitutions(checkpoint);
  const resolved = new Set(unique([
    ...array(checkpoint?.bootstrap?.referenceCoveredInstitutionIds),
    ...array(checkpoint?.membership?.resolvedInstitutionIds),
  ]));
  return {
    activeInstitutionIds,
    resolvedInstitutionIds: activeInstitutionIds.filter((id) => resolved.has(id)),
    unresolvedInstitutionIds: activeInstitutionIds.filter((id) => !resolved.has(id)),
    complete: activeInstitutionIds.every((id) => resolved.has(id)),
  };
};

// Membership: a large global body (kind international_organization) keeps a
// call of its own, and so does any institution on its retry. Other
// institutions on their first try share a call, SIMPLE_V2_BATCH.institutionMembers
// at a time, which sends the scenario context and polity vocabulary once.
const MEMBERSHIP_KIND = "institution-membership-resolution";
const institutionKinds = (checkpoint) => {
  const world = checkpoint?.stagedWorld || {};
  return Object.fromEntries(Object.values(normalizeInstitutions(world?.institutions, world).byId)
    .map((institution) => [clean(institution?.id), clean(institution?.kind)]));
};
const membershipBatchable = (checkpoint, kinds, id) => (
  kinds[id] !== "international_organization" && politicalWorldV2AttemptCount(checkpoint, MEMBERSHIP_KIND, id) === 0
);
const membershipTaskTargets = (checkpoint, unresolvedIds) => {
  const open = array(unresolvedIds).filter((id) => !politicalWorldV2TargetExhausted(checkpoint, MEMBERSHIP_KIND, id));
  if (!open.length) return [];
  const kinds = institutionKinds(checkpoint);
  if (!membershipBatchable(checkpoint, kinds, open[0])) return [open[0]];
  return open.filter((id) => membershipBatchable(checkpoint, kinds, id)).slice(0, SIMPLE_V2_BATCH.institutionMembers);
};
const membershipCallCount = (checkpoint, openIds) => {
  const kinds = institutionKinds(checkpoint);
  const batchable = array(openIds).filter((id) => membershipBatchable(checkpoint, kinds, id)).length;
  return chunkCount(batchable, SIMPLE_V2_BATCH.institutionMembers) + (array(openIds).length - batchable);
};

const firstBatch = (targets, normalSize, retrySize, checkpoint, kind) => {
  if (!targets.length) return [];
  const firstAttempt = politicalWorldV2AttemptCount(checkpoint, kind, targets[0]);
  // Deterministically shrink failures: normal batch -> small batch -> single target.
  // A stubborn target can therefore be isolated without blocking every polity behind it.
  const size = firstAttempt <= 0 ? normalSize : firstAttempt === 1 ? retrySize : 1;
  return targets.slice(0, Math.max(1, size));
};

// Workload packing is deliberately a heuristic, not a provider context-window
// claim. Preserve complete actor input. Richer output needs fewer simultaneous
// actors; unusually large actors run alone rather than being truncated.
export const POLITICAL_ACTOR_WORKLOAD = Object.freeze({
  inputChars: 48000, retryInputChars: 24000,
  full: 2, rich: 6, fullRetry: 1, richRetry: 3,
});

const actorWorkloadChars = (polity, checkpoint, inputs, item) => {
  const actor = checkpoint?.stagedWorld?.politicalActors?.byPolity?.[polity];
  const context = inputs?.contextByPolity?.[polity];
  // Conservative estimate: include the entire existing actor (even bookkeeping)
  // plus the bounded local context and request-specific instruction overhead.
  const input = actor ? JSON.stringify(actor).length : 0;
  const local = context ? Math.min(3000, typeof context === "string" ? context.length : JSON.stringify(context).length) : 0;
  const entities = (array(actor?.parties).length + array(actor?.powerBlocs).length);
  return input + local + 1600 + entities * 120 + array(item?.needs).length * 100;
};

const actorBatch = (targets, checkpoint, inputs, completeness) => {
  if(checkpoint?.actorGenerationContract===FACT_ACTOR_CONTRACT)return targets.slice(0,1);
  const { landscapeOnly, itemsByPolity } = completeness;
  // Do not mix exhausted/repairing targets into a fresh output-heavy batch.
  const attempt = politicalWorldV2AttemptCount(checkpoint, "political-actor", targets[0]);
  const sameKind = oneCallActorTargets(targets, landscapeOnly).filter(key => politicalWorldV2AttemptCount(checkpoint, "political-actor", key) === attempt);
  if (!sameKind.length) return [];
  const first = sameKind[0];
  const numeric = landscapeOnly.has(first);
  const capped = firstBatch(sameKind, numeric ? SIMPLE_V2_BATCH.landscapeBackfill : SIMPLE_V2_BATCH.politicalActor, SIMPLE_V2_BATCH.politicalActorRetry, checkpoint, "political-actor");
  if (numeric) return capped;
  const retry = politicalWorldV2AttemptCount(checkpoint, "political-actor", first) > 0;
  const limit = retry ? POLITICAL_ACTOR_WORKLOAD.retryInputChars : POLITICAL_ACTOR_WORKLOAD.inputChars;
  let chars = 0;
  let max = capped.length;
  const out = [];
  for (const polity of capped) {
    const item = itemsByPolity.get(polity);
    const depth = item?.depth;
    const depthMax = depth === "full" ? (retry ? POLITICAL_ACTOR_WORKLOAD.fullRetry : POLITICAL_ACTOR_WORKLOAD.full)
      : depth === "rich" ? (retry ? POLITICAL_ACTOR_WORKLOAD.richRetry : POLITICAL_ACTOR_WORKLOAD.rich) : max;
    const nextMax = Math.min(max, depthMax);
    const weight = actorWorkloadChars(polity, checkpoint, inputs, item);
    if (out.length && (out.length + 1 > nextMax || chars + weight > limit)) break;
    out.push(polity);
    chars += weight;
    max = nextMax;
  }
  return out;
};

const actorBatchCount = (targets, checkpoint, inputs, completeness) => {
  let remaining = [...targets];
  let calls = 0;
  while (remaining.length) {
    const batch = new Set(actorBatch(remaining, checkpoint, inputs, completeness));
    if (!batch.size) throw new Error("Political actor batch made no progress");
    calls++;
    remaining = remaining.filter(polity => !batch.has(polity));
  }
  return calls;
};

// Facts V3 emits one actor per request, but an actor can require several
// requests. Estimate remaining runnable work from actual completed actors.
const estimateFactActorCalls = (targets, checkpoint, fallback) => {
  if (checkpoint?.actorGenerationContract !== FACT_ACTOR_CONTRACT) return fallback;
  const counts = new Map();
  for (const row of array(checkpoint.modelCallMetrics)) {
    if (row.type !== "political-actor" || array(row.targets).length !== 1) continue;
    const key = row.targets[0];
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const samples = [...coverageSet(checkpoint, "political-actor")].map(key => counts.get(key)).filter(n => n > 0);
  if (!samples.length) return fallback;
  const average = samples.reduce((sum, n) => sum + n, 0) / samples.length;
  return Math.ceil(targets.reduce((sum, key) => sum + Math.max(1, average - (counts.get(key) || 0)), 0));
};

const verificationBatch = (targets, checkpoint, inputs, kind) => {
  const focused = kind === "historical-verification";
  const retry = politicalWorldV2AttemptCount(checkpoint, kind, targets[0]) > 0;
  const normal = focused ? SIMPLE_V2_BATCH.historicalVerification : SIMPLE_V2_BATCH.temporalSentinel;
  const maximum = retry ? Math.max(1, Math.floor(normal / 2)) : normal;
  const limit = retry ? POLITICAL_ACTOR_WORKLOAD.retryInputChars : POLITICAL_ACTOR_WORKLOAD.inputChars;
  const out = [];
  let chars = 0;
  for (const polity of targets) {
    const weight = actorWorkloadChars(polity, checkpoint, inputs, null) * (focused ? 2 : 1)
      + (focused ? historicalChallengeReviewContext(checkpoint?.verification?.challenges?.[polity]).length : 0);
    if (out.length && (out.length >= maximum || chars + weight > limit)) break;
    out.push(polity); chars += weight;
  }
  return out;
};

const verificationBatchCount = (targets, checkpoint, inputs, kind) => {
  let remaining = [...targets], calls = 0;
  while (remaining.length) {
    const batch = verificationBatch(remaining, checkpoint, inputs, kind);
    remaining = remaining.slice(batch.length); calls++;
  }
  return calls;
};

const retryableTargets = (targets, checkpoint, kind) => array(targets).filter((target) => !politicalWorldV2TargetExhausted(checkpoint, kind, target));
const exhaustedTargets = (targets, checkpoint, kind) => array(targets).filter((target) => politicalWorldV2TargetExhausted(checkpoint, kind, target));

const challengeKeys = (checkpoint) => Object.keys(checkpoint?.verification?.challenges || {}).map(clean).filter(Boolean);
const politicalActorTask=targets=>({ id: "simple:actor:"+targets.join("|"), type:"political-actor", stage:"politics", targets, payload:{} });
// Optional small repairs cannot consume another actor's core allowance.
// Include active actors here, then exclude them at wave admission below.
const prioritizeScopedCore=(targets,checkpoint)=>{
  if(checkpoint?.actorScopedAuthoring!==true)return targets;
  const core=targets.filter(key=>!array(checkpoint.factDraftsByPolity?.[key]?.records).some(r=>r.completionEvidence?.request?.phase==="structure-national"));
  return core.length?core:targets;
};

// Detached V3 actors have no same-wave dependency on one another. Only select
// actual retryable native work; never mark an actor covered just to skip it.
export const deriveFactReviewWave = ({checkpoint,inputs,limit,excluded=[]}) => {
  if(checkpoint?.actorReviewOnly!==true||checkpoint.actorGenerationContract!==FACT_ACTOR_CONTRACT||
    !Number.isSafeInteger(limit)||limit<1||limit>10)return [];
  const active=new Set(excluded);
  return prioritizeScopedCore(retryableTargets(incompletePoliticalWorldV2Actors({checkpoint,inputs}),checkpoint,"political-actor"),checkpoint)
    .filter(key=>!active.has(key)).slice(0,limit).map(key=>politicalActorTask([key]));
};

export const deriveNextPoliticalWorldV2Task = ({ checkpoint, inputs } = {}) => {
  const expected = activePoliticalWorldV2Polities(inputs);

  const missingActors = incompletePoliticalWorldV2Actors({ checkpoint, inputs });
  const missingActorSet = new Set(missingActors);
  const actorReadyPolities = expected.filter((polity) => !missingActorSet.has(polity));
  const completeness = politicalWorldV2ActorCompleteness({ checkpoint, inputs });
  if (stagedActorEnabled(checkpoint)) {
    if(!completeness.ok)return null;
    const task = stagedActorTask(stagedActorWorklist(missingActors,checkpoint,completeness.itemsByPolity));
    if(task)return task;
  } else {
    const retryableActors = prioritizeScopedCore(retryableTargets(missingActors, checkpoint, "political-actor"),checkpoint);
    if (retryableActors.length) {
      const targets = actorBatch(retryableActors, checkpoint, inputs, completeness);
      return politicalActorTask(targets);
    }
  }

  // A few bounded-out actor targets must not head-of-line block the rest of the
  // world. Resolve downstream work only for actor-ready polities; the Canonical
  // quality gate still remains false until every required actor is eventually
  // repaired. This preserves useful checkpoint work without weakening quality.
  const missingAlignment = missingFromCoverage(actorReadyPolities, checkpoint, "governing-alignment");
  const retryableAlignment = retryableTargets(missingAlignment, checkpoint, "governing-alignment");
  if (retryableAlignment.length) {
    const targets = firstBatch(retryableAlignment, SIMPLE_V2_BATCH.governingAlignment, SIMPLE_V2_BATCH.governingAlignmentRetry, checkpoint, "governing-alignment");
    return { id: `simple:alignment:${targets.join("|")}`, type: "governing-alignment", stage: "politics", targets, payload: {} };
  }

  if (checkpoint?.actorReviewOnly !== true) {
  let institutionChainBlocked = false;
  if (checkpoint?.stages?.institutionDiscovery !== "complete") {
    if (!politicalWorldV2TargetExhausted(checkpoint, "institution-discovery", "global")) {
      return { id: "simple:institutions", type: "institution-discovery", stage: "institutions", targets: [], payload: {} };
    }
    institutionChainBlocked = true;
  }

  const membership = derivePoliticalWorldV2MembershipSurface(checkpoint);
  if (!institutionChainBlocked && membership.unresolvedInstitutionIds.length) {
    const targets = membershipTaskTargets(checkpoint, membership.unresolvedInstitutionIds);
    if (targets.length) {
      return {
        id: `simple:membership:${targets.join("|")}`,
        type: "institution-membership-resolution",
        stage: "institutions",
        targets,
        payload: targets.length === 1 ? { institutionId: targets[0] } : { institutionIds: targets },
      };
    }
    institutionChainBlocked = true;
  }

  if (!institutionChainBlocked && checkpoint?.stages?.institutionGovernance !== "complete") {
    if (!politicalWorldV2TargetExhausted(checkpoint, "institution-governance", "global")) {
      return { id: "simple:institution-governance", type: "institution-governance", stage: "institutions", targets: [], payload: {} };
    }
    institutionChainBlocked = true;
  }

  if (!institutionChainBlocked && checkpoint?.stages?.agreements !== "complete") {
    if (!politicalWorldV2TargetExhausted(checkpoint, "agreement-resolution", "global")) {
      return { id: "simple:agreements", type: "agreement-resolution", stage: "institutions", targets: [], payload: {} };
    }
    institutionChainBlocked = true;
  }

  const missingPower = expected.filter((polity) => !isFinitePowerScore(checkpoint?.stagedWorld?.powerStatus?.byPolity?.[polity]?.score));
  const retryablePower = retryableTargets(missingPower, checkpoint, "power-evidence");
  if (retryablePower.length) {
    const targets = firstBatch(retryablePower, SIMPLE_V2_BATCH.powerEvidence, 6, checkpoint, "power-evidence");
    return { id: `simple:power:${targets.join("|")}`, type: "power-evidence", stage: "politics", targets, payload: {} };
  }

  }

  if (checkpoint?.historicalVerificationRequired === true) {
    const verified = coverageSet(checkpoint, "historical-verification");
    const actorReadySet = new Set(actorReadyPolities);
    const challenges = challengeKeys(checkpoint).filter((polity) => actorReadySet.has(polity) && !verified.has(polity));
    const retryableChallenges = retryableTargets(challenges, checkpoint, "historical-verification");
    if (retryableChallenges.length) {
      const targets = verificationBatch(retryableChallenges, checkpoint, inputs, "historical-verification");
      const challengeMap = checkpoint?.verification?.challenges || {};
      return {
        id: `simple:verify:${targets.join("|")}`,
        type: "historical-verification",
        stage: "verification",
        targets,
        payload: {
          reviewContextByPolity: Object.fromEntries(targets.map((polity) => [polity, historicalChallengeReviewContext(challengeMap?.[polity])])),
          correctionRequiredPolities: targets.filter((polity) => challengeMap?.[polity]?.temporalCorrectionEstablished === true),
        },
      };
    }

    const challengedSet = new Set(challenges);
    const unverified = actorReadyPolities.filter((polity) => !verified.has(polity) && !challengedSet.has(polity));
    const retryableUnverified = retryableTargets(unverified, checkpoint, "temporal-sentinel");
    if (retryableUnverified.length) {
      const targets = verificationBatch(retryableUnverified, checkpoint, inputs, "temporal-sentinel");
      return { id: `simple:sentinel:${targets.join("|")}`, type: "temporal-sentinel", stage: "verification", targets, payload: {} };
    }
  }

  return null;
};

export const summarizePoliticalWorldV2Worklist = ({ checkpoint, inputs } = {}) => {
  const expected = activePoliticalWorldV2Polities(inputs);
  const actors = incompletePoliticalWorldV2Actors({ checkpoint, inputs }).length;
  const alignment = missingFromCoverage(expected, checkpoint, "governing-alignment").length;
  const membership = derivePoliticalWorldV2MembershipSurface(checkpoint);
  const missingPower = expected.filter((polity) => !isFinitePowerScore(checkpoint?.stagedWorld?.powerStatus?.byPolity?.[polity]?.score)).length;
  const verified = coverageSet(checkpoint, "historical-verification");
  const challenges = challengeKeys(checkpoint).filter((polity) => !verified.has(polity)).length;
  const verificationRemaining = checkpoint?.historicalVerificationRequired === true ? expected.filter((polity) => !verified.has(polity)).length : 0;

  const actorMissing = incompletePoliticalWorldV2Actors({ checkpoint, inputs });
  const actorMissingSet = new Set(actorMissing);
  const actorReadyPolities = expected.filter((polity) => !actorMissingSet.has(polity));
  const alignmentMissing = missingFromCoverage(actorReadyPolities, checkpoint, "governing-alignment");
  const completeness = politicalWorldV2ActorCompleteness({ checkpoint, inputs });
  const staged = stagedActorEnabled(checkpoint) ? (completeness.ok ? stagedActorWorklist(actorMissing,checkpoint,completeness.itemsByPolity) : {open:[],deferred:actorMissing.map(target=>({kind:"political-actor",target,actorStage:"invalid-plan"})),pendingCalls:0,estimatedCalls:0}) : null;
  const actorRetryable = staged ? staged.open.map(w=>w.polity) : retryableTargets(actorMissing, checkpoint, "political-actor");
  const actorDeferred = staged ? staged.deferred : exhaustedTargets(actorMissing,checkpoint,"political-actor").map(target=>({kind:"political-actor",target}));
  const alignmentRetryable = retryableTargets(alignmentMissing, checkpoint, "governing-alignment");
  const membershipRetryable = membership.unresolvedInstitutionIds.filter((id) => !politicalWorldV2TargetExhausted(checkpoint, "institution-membership-resolution", id));
  const missingPowerPolities = expected.filter((polity) => !isFinitePowerScore(checkpoint?.stagedWorld?.powerStatus?.byPolity?.[polity]?.score));
  const powerRetryable = retryableTargets(missingPowerPolities, checkpoint, "power-evidence");
  const actorReadySet = new Set(actorReadyPolities);
  const challengeList = challengeKeys(checkpoint).filter((polity) => actorReadySet.has(polity) && !verified.has(polity));
  const verificationList = checkpoint?.historicalVerificationRequired === true ? actorReadyPolities.filter((polity) => !verified.has(polity)) : [];
  const challengeRetryable = retryableTargets(challengeList, checkpoint, "historical-verification");
  const sentinelCandidates = verificationList.filter((polity) => !challengeList.includes(polity));
  const sentinelRetryable = retryableTargets(sentinelCandidates, checkpoint, "temporal-sentinel");

  if (checkpoint?.actorReviewOnly === true) {
    const actorCalls = staged ? staged.pendingCalls : actorBatchCount(actorRetryable, checkpoint, inputs, completeness);
    const alignmentCalls = chunkCount(alignmentRetryable.length, SIMPLE_V2_BATCH.governingAlignment);
    const verificationCalls = verificationBatchCount(challengeRetryable,checkpoint,inputs,"historical-verification") + verificationBatchCount(sentinelRetryable,checkpoint,inputs,"temporal-sentinel");
    const deferred = [...actorDeferred,...[["governing-alignment",alignmentMissing],["historical-verification",challengeList],["temporal-sentinel",sentinelCandidates]].flatMap(([kind,targets])=>exhaustedTargets(targets,checkpoint,kind).map(target=>({kind,target})))];
    const pending = actorCalls || alignmentCalls || verificationCalls;
    const running = checkpoint.currentTask?.payload?.actorWave===true?array(checkpoint.currentTask.targets).length:checkpoint.currentTask?1:0;
    return {total:pending,pending:Math.max(0,pending-running),running,completed:0,failed:deferred.length,deferred,paused:checkpoint.status==="paused"?1:0,skipped:0,runnable:pending>0?1:0,estimatedCallsRemaining:(staged?.estimatedCalls??estimateFactActorCalls(actorRetryable, checkpoint, actorCalls))+alignmentCalls+verificationCalls,membership};
  }
  let pending = 0;
  // One bounded-out actor/alignment target no longer stalls independent world
  // domains. Institution-internal dependencies remain ordered: a failed catalog
  // does not authorize membership/governance/agreement work against an incomplete
  // institutional surface. Power/verification can still progress independently.
  let institutionChainBlocked = false;
  const actorCalls = staged ? staged.pendingCalls : actorBatchCount(actorRetryable, checkpoint, inputs, completeness);
  if (actorRetryable.length) {
    pending += actorCalls;
  } else if (alignmentRetryable.length) {
    pending += chunkCount(alignmentRetryable.length, SIMPLE_V2_BATCH.governingAlignment);
  } else {
    if (checkpoint?.stages?.institutionDiscovery !== "complete") {
      if (!politicalWorldV2TargetExhausted(checkpoint, "institution-discovery", "global")) pending += 1;
      else institutionChainBlocked = true;
    } else if (membership.unresolvedInstitutionIds.length) {
      if (membershipRetryable.length) pending += membershipCallCount(checkpoint, membershipRetryable);
      else institutionChainBlocked = true;
    } else if (checkpoint?.stages?.institutionGovernance !== "complete") {
      if (!politicalWorldV2TargetExhausted(checkpoint, "institution-governance", "global")) pending += 1;
      else institutionChainBlocked = true;
    } else if (checkpoint?.stages?.agreements !== "complete") {
      if (!politicalWorldV2TargetExhausted(checkpoint, "agreement-resolution", "global")) pending += 1;
      else institutionChainBlocked = true;
    }
    if (pending === 0 && (institutionChainBlocked || checkpoint?.stages?.agreements === "complete")) {
      if (powerRetryable.length) pending += chunkCount(powerRetryable.length, SIMPLE_V2_BATCH.powerEvidence);
      else if (checkpoint?.historicalVerificationRequired === true) {
        if (challengeRetryable.length) pending += verificationBatchCount(challengeRetryable, checkpoint, inputs, "historical-verification");
        else pending += verificationBatchCount(sentinelRetryable, checkpoint, inputs, "temporal-sentinel");
      }
    }
  }

  const deferred = [
    ...actorDeferred,
    ...exhaustedTargets(alignmentMissing, checkpoint, "governing-alignment").map((target) => ({ kind: "governing-alignment", target })),
    ...exhaustedTargets(membership.unresolvedInstitutionIds, checkpoint, "institution-membership-resolution").map((target) => ({ kind: "institution-membership-resolution", target })),
    ...exhaustedTargets(missingPowerPolities, checkpoint, "power-evidence").map((target) => ({ kind: "power-evidence", target })),
    ...exhaustedTargets(challengeList, checkpoint, "historical-verification").map((target) => ({ kind: "historical-verification", target })),
    ...exhaustedTargets(sentinelCandidates, checkpoint, "temporal-sentinel").map((target) => ({ kind: "temporal-sentinel", target })),
  ];
  if (checkpoint?.stages?.institutionDiscovery !== "complete" && politicalWorldV2TargetExhausted(checkpoint, "institution-discovery", "global")) deferred.push({ kind: "institution-discovery", target: "global" });
  if (checkpoint?.stages?.institutionGovernance !== "complete" && politicalWorldV2TargetExhausted(checkpoint, "institution-governance", "global")) deferred.push({ kind: "institution-governance", target: "global" });
  if (checkpoint?.stages?.agreements !== "complete" && politicalWorldV2TargetExhausted(checkpoint, "agreement-resolution", "global")) deferred.push({ kind: "agreement-resolution", target: "global" });

  const running = checkpoint?.currentTask ? 1 : 0;
  const queued = Math.max(0, pending - running);
  return {
    total: pending,
    pending: queued,
    running,
    completed: 0,
    failed: deferred.length,
    deferred,
    paused: checkpoint?.status === "paused" ? 1 : 0,
    skipped: 0,
    runnable: pending > 0 ? 1 : 0,
    estimatedCallsRemaining: estimatePoliticalWorldV2CallsRemaining({ checkpoint, inputs, expected, actorCalls:staged?.estimatedCalls??estimateFactActorCalls(actorRetryable, checkpoint, actorCalls), membership, powerRetryable, verified, challengeList }),
    membership,
  };
};

// pending counts only the first open stage. This counts every stage still to
// run, at first-try batch sizes and without retries, so an author can see
// roughly what finishing will cost against the lifetime ceiling. Stages behind
// an exhausted institution gate cannot run and cost nothing; membership for
// institutions not yet discovered is unknown and not counted.
const estimatePoliticalWorldV2CallsRemaining = ({ checkpoint, inputs, expected, actorCalls, membership, powerRetryable, verified, challengeList }) => {
  const exhausted = (kind, target = "global") => politicalWorldV2TargetExhausted(checkpoint, kind, target);
  let calls = actorCalls;
  calls += chunkCount(retryableTargets(missingFromCoverage(expected, checkpoint, "governing-alignment"), checkpoint, "governing-alignment").length, SIMPLE_V2_BATCH.governingAlignment);

  let institutionsOpen = true;
  if (checkpoint?.stages?.institutionDiscovery !== "complete") {
    if (exhausted("institution-discovery")) institutionsOpen = false;
    else calls += 1;
  }
  if (institutionsOpen) {
    const membershipOpen = membership.unresolvedInstitutionIds.filter((id) => !exhausted("institution-membership-resolution", id));
    if (membership.unresolvedInstitutionIds.length && !membershipOpen.length) institutionsOpen = false;
    calls += membershipCallCount(checkpoint, membershipOpen);
  }
  if (institutionsOpen && checkpoint?.stages?.institutionGovernance !== "complete") {
    if (exhausted("institution-governance")) institutionsOpen = false;
    else calls += 1;
  }
  if (institutionsOpen && checkpoint?.stages?.agreements !== "complete" && !exhausted("agreement-resolution")) calls += 1;

  calls += chunkCount(powerRetryable.length, SIMPLE_V2_BATCH.powerEvidence);

  if (checkpoint?.historicalVerificationRequired === true) {
    const challenged = new Set(challengeKeys(checkpoint).filter((polity) => !verified.has(polity)));
    calls += verificationBatchCount(retryableTargets(challengeList, checkpoint, "historical-verification"), checkpoint, inputs, "historical-verification");
    const sentinel = retryableTargets(expected.filter((polity) => !verified.has(polity) && !challenged.has(polity)), checkpoint, "temporal-sentinel");
    calls += verificationBatchCount(sentinel, checkpoint, inputs, "temporal-sentinel");
  }
  return calls;
};
