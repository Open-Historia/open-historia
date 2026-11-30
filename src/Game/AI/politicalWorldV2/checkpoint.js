/*! Open Historia Continuum — Political World v2 checkpoint model */

import { normalizePoliticalWorldCallMetrics } from "./callMetrics.js";
import { ACTOR_STAGE_NAMES } from "./stagedActorContract.js";

export const POLITICAL_WORLD_V2_CHECKPOINT_KIND = "political-world-checkpoint-v2";
export const POLITICAL_WORLD_V2_CHECKPOINT_VERSION = 5;
export const POLITICAL_WORLD_V2_DEFAULT_TOTAL_MODEL_CALL_CEILING = 100;
export const POLITICAL_WORLD_V2_LEGACY_OVERRUN_ALLOWANCE = 60;
export const POLITICAL_WORLD_V2_LEGACY_CORRECTION_REPAIR_ALLOWANCE = 20;
export const POLITICAL_WORLD_V2_TOTAL_CEILING_SCHEMA_VERSION = 2;

export const POLITICAL_WORLD_V2_JOB_STATUSES = Object.freeze([
  "pending",
  "running",
  "completed",
  "failed",
  "paused",
  "skipped",
]);

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clone = (value) => {
  if (value == null || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};
const array = (value) => Array.isArray(value) ? value : [];
const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};

const canonicalize = (value) => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
};

const stableStringify = (value) => JSON.stringify(canonicalize(value));

// Browser-safe deterministic fingerprint. This is an invalidation token, not a
// cryptographic signature.
const fnv1a64 = (text) => {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * prime);
  }
  return hash.toString(16).padStart(16, "0");
};

const roundZeroFingerprintContext = (value = null) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return {
    scenario: clone(value.scenario || null),
    universe: clone(value.universe || null),
    historyAuthority: clone(value.historyAuthority || null),
    referencePackIds: array(value.referencePackIds).map(clean).filter(Boolean).sort(),
    divergence: value.divergence && typeof value.divergence === "object" ? {
      date: clean(value.divergence.date),
      authoredText: String(value.divergence.authoredText ?? "").replace(/\r\n?/g, "\n").trim(),
    } : null,
    worldBeforeRoundOne: String(value.worldBeforeRoundOne ?? "").replace(/\r\n?/g, "\n").trim(),
    simulationRules: String(value.simulationRules ?? "").replace(/\r\n?/g, "\n").trim(),
  };
};

export const buildPoliticalWorldInputFingerprint = ({ scenarioId = "", scenarioDate = "", world = {}, game = {}, roundZeroContext = null } = {}) => {
  const source = object(world);
  const politicalInput = {
    scenarioId: clean(scenarioId),
    scenarioDate: clean(scenarioDate || game?.gameDate || game?.startDate),
    startingTimelineText: clean(source.startingTimelineText),
    simulationRules: clean(source.simulationRules),
    canonModelVersion: Number(source.canonModelVersion) || null,
    canonContext: clone(source.canonContext || null),
    roundZeroCanon: roundZeroFingerprintContext(roundZeroContext),
    polityOverrides: clone(source.polityOverrides || {}),
    ownerCodes: clone(source.ownerCodes || []),
    regionOwnershipOverrides: clone(source.regionOwnershipOverrides || {}),
    regionSovereigntyOverrides: clone(source.regionSovereigntyOverrides || {}),
    politicalActors: clone(source.politicalActors || {}),
    institutions: clone(source.institutions || {}),
    agreements: clone(source.agreements || []),
    wars: clone(source.wars || []),
    relations: clone(source.relations || []),
  };
  return `pw2-${fnv1a64(stableStringify(politicalInput))}`;
};

export const createPoliticalWorldV2Checkpoint = ({
  scenarioId = "",
  scenarioDate = "",
  inputFingerprint = "",
  stagedWorld = {},
  sourceRoundZeroContext = null,
  maxModelCalls = null,
  totalModelCallCeiling = POLITICAL_WORLD_V2_DEFAULT_TOTAL_MODEL_CALL_CEILING,
  now = new Date().toISOString(),
} = {}) => ({
  kind: POLITICAL_WORLD_V2_CHECKPOINT_KIND,
  version: POLITICAL_WORLD_V2_CHECKPOINT_VERSION,
  scenarioId: clean(scenarioId),
  scenarioDate: clean(scenarioDate),
  inputFingerprint: clean(inputFingerprint),
  createdAt: now,
  updatedAt: now,
  status: "ready",
  pauseReason: "",
  lastError: "",
  modelCalls: 0,
  modelCallsByType: {},
  modelCallsByStage: {},
  modelCallMetrics: [],
  maxModelCalls: Number.isFinite(Number(maxModelCalls)) && Number(maxModelCalls) >= 0
    ? Math.trunc(Number(maxModelCalls))
    : null,
  totalModelCallCeiling: Number.isFinite(Number(totalModelCallCeiling)) && Number(totalModelCallCeiling) >= 0
    ? Math.trunc(Number(totalModelCallCeiling))
    : POLITICAL_WORLD_V2_DEFAULT_TOTAL_MODEL_CALL_CEILING,
  totalModelCallCeilingVersion: POLITICAL_WORLD_V2_TOTAL_CEILING_SCHEMA_VERSION,
  // Each time the author allowed more calls past the ceiling.
  ceilingGrants: [],
  // Each time finished work was applied to the scenario before the whole run
  // was done (applyCompletePoliticalWorldV2Work).
  partialApplications: [],
  stages: { institutionDiscovery: "pending", institutionGovernance: "pending", agreements: "pending" },
  coverage: {
    "political-actor": [],
    "governing-alignment": [],
    "power-evidence": [],
    "historical-verification": [],
  },
  membership: { resolvedInstitutionIds: [] },
  verification: { challenges: {}, officeholderCollisionRechecks: [] },
  attempts: {},
  // Validation feedback that must survive one-call resumable attempts. This is
  // not canon; it only helps the next bounded provider request correct itself.
  retryContext: { politicalActor: {}, governingAlignment: {}, politicalSystemLocks: {} },
  generationEntriesByPolity: {},
  warnings: [],
  currentTask: null,
  // Kept empty for UI/backward source compatibility. v3 normal execution does
  // not use a persisted self-mutating job graph.
  jobs: {},
  jobOrder: [],
  stagedWorld: clone(stagedWorld || {}),
  // Workspace-only source snapshot used to decide whether a later reference-pack
  // change is safe to rebase without re-running polity-level generation.
  sourceRoundZeroContext: clone(sourceRoundZeroContext || null),
  quality: {
    structuralReady: false,
    canonicalReady: false,
    unresolved: [],
    legislativeReview: [],
    blockingErrors: [],
    warnings: [],
    counts: {},
  },
});

export const isPoliticalWorldV2Checkpoint = (value) => Boolean(
  value
  && typeof value === "object"
  && value.kind === POLITICAL_WORLD_V2_CHECKPOINT_KIND
  && Number(value.version) === POLITICAL_WORLD_V2_CHECKPOINT_VERSION,
);

export const checkpointMatchesInput = (checkpoint, inputFingerprint) => Boolean(
  isPoliticalWorldV2Checkpoint(checkpoint)
  && clean(checkpoint.inputFingerprint)
  && clean(checkpoint.inputFingerprint) === clean(inputFingerprint),
);

export const normalizePoliticalWorldV2Checkpoint = (value = {}) => {
  if (!isPoliticalWorldV2Checkpoint(value)) return null;
  const next = clone(value);
  next.modelCalls = Math.max(0, Math.trunc(Number(next.modelCalls) || 0));
  if (next.generationTiming !== undefined) {
    const timing = next.generationTiming;
    if (!Number.isSafeInteger(timing?.totalElapsedMs) || timing.totalElapsedMs < 0 || !Number.isSafeInteger(timing.lastRunElapsedMs) || timing.lastRunElapsedMs < 0 || timing.lastRunElapsedMs > timing.totalElapsedMs || typeof timing.priorTimeUnknown !== "boolean") delete next.generationTiming;
  }
  const normalizeCallMap = (value) => Object.fromEntries(Object.entries(object(value))
    .map(([key, count]) => [clean(key), Math.max(0, Math.trunc(Number(count) || 0))])
    .filter(([key, count]) => key && count > 0));
  next.modelCallsByType = normalizeCallMap(next.modelCallsByType);
  next.modelCallsByStage = normalizeCallMap(next.modelCallsByStage);
  next.modelCallMetrics = normalizePoliticalWorldCallMetrics(next.modelCallMetrics).filter(row => row.call <= next.modelCalls);
  next.maxModelCalls = Number.isFinite(Number(next.maxModelCalls)) && Number(next.maxModelCalls) >= 0
    ? Math.trunc(Number(next.maxModelCalls))
    : null;
  const previousTotalCeilingVersion = Math.max(0, Math.trunc(Number(next.totalModelCallCeilingVersion) || 0));
  if (Number.isFinite(Number(next.totalModelCallCeiling)) && Number(next.totalModelCallCeiling) >= 0) {
    next.totalModelCallCeiling = Math.trunc(Number(next.totalModelCallCeiling));
  } else {
    // v5 checkpoints created before the lifetime safety ceiling may already be
    // above the new limit. Preserve that expensive staged work and grant one
    // bounded migration window to finish it; fresh checkpoints are capped at 100.
    next.totalModelCallCeiling = next.modelCalls > POLITICAL_WORLD_V2_DEFAULT_TOTAL_MODEL_CALL_CEILING
      ? next.modelCalls + POLITICAL_WORLD_V2_LEGACY_OVERRUN_ALLOWANCE
      : POLITICAL_WORLD_V2_DEFAULT_TOTAL_MODEL_CALL_CEILING;
  }
  // CP2 fixed historical-verification staging that could erase already-accepted
  // generated actor fields on legacy rescued runs. Only checkpoints that were
  // already grandfathered above the normal 100-call ceiling receive one extra
  // bounded repair window. Fresh/current checkpoints stay hard-capped at 100.
  if (
    previousTotalCeilingVersion < POLITICAL_WORLD_V2_TOTAL_CEILING_SCHEMA_VERSION
    && next.totalModelCallCeiling > POLITICAL_WORLD_V2_DEFAULT_TOTAL_MODEL_CALL_CEILING
  ) {
    next.totalModelCallCeiling += POLITICAL_WORLD_V2_LEGACY_CORRECTION_REPAIR_ALLOWANCE;
  }
  next.totalModelCallCeilingVersion = POLITICAL_WORLD_V2_TOTAL_CEILING_SCHEMA_VERSION;
  next.ceilingGrants = array(next.ceilingGrants).filter((grant) => grant && typeof grant === "object" && !Array.isArray(grant)).map(clone);
  next.partialApplications = array(next.partialApplications)
    .filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry))
    .map((entry) => ({
      at: clean(entry.at),
      polities: [...new Set(array(entry.polities).map(clean).filter(Boolean))],
      institutions: entry.institutions === true,
      depthByPolity: Object.fromEntries(Object.entries(object(entry.depthByPolity))
        .map(([polity, depth]) => [clean(polity), clean(depth)])
        .filter(([polity, depth]) => polity && depth)),
    }));
  next.stages = { institutionDiscovery: "pending", institutionGovernance: "pending", agreements: "pending", ...object(next.stages) };
  next.coverage = Object.fromEntries(Object.entries(object(next.coverage)).map(([type, targets]) => [clean(type), [...new Set(array(targets).map(clean).filter(Boolean))]]).filter(([type]) => type));
  next.membership = { resolvedInstitutionIds: [...new Set(array(next?.membership?.resolvedInstitutionIds).map(clean).filter(Boolean))] };
  next.verification = {
    challenges: object(next?.verification?.challenges),
    // Officeholder collisions already sent back for one focused re-check.
    officeholderCollisionRechecks: array(next?.verification?.officeholderCollisionRechecks).map(clean).filter(Boolean),
  };
  next.attempts = object(next.attempts);
  // Absent means a legacy checkpoint. Preserve unknown version markers so an
  // unsupported imported contract cannot silently resume using legacy work.
  if(next.actorGenerationContract==null)delete next.actorGenerationContract;
  if(next.actorScopedAuthoring!==undefined&&(next.actorScopedAuthoring!==true||next.actorReviewOnly!==true||next.actorGenerationContract!=="facts-v3"||next.actorEvidencePolicy!=="historical-authoring"))throw Error("Invalid detached scoped authoring checkpoint");
  next.actorStageFeedback=Object.fromEntries(Object.entries(object(next.actorStageFeedback)).filter(([key])=>key.startsWith("political-actor-stage:")).map(([key,errors])=>[key,array(errors).filter(e=>typeof e==="string").slice(0,8).map(e=>e.slice(0,1200))]));
  const diagnosticText=value=>typeof value==="string"?value.slice(0,1200):"";
  const diagnosticErrors=values=>array(values).map(diagnosticText).filter(Boolean).slice(0,8);
  next.actorStageDiagnostics=array(next.actorStageDiagnostics).filter(row=>ACTOR_STAGE_NAMES.includes(row?.stage)&&Number.isInteger(row?.call)&&row.call>0&&row.call<=next.modelCalls).slice(-256).map(row=>({
    call:row.call,stage:row.stage,
    rows:array(row.rows).slice(0,48).filter(r=>typeof r?.polity==="string"&&r.polity).map(r=>({polity:diagnosticText(r.polity),stage:row.stage,accepted:r.accepted===true,retained:r.retained===true,errors:diagnosticErrors(r.errors),units:array(r.units).slice(0,5).filter(u=>typeof u?.unit==="string").map(u=>({unit:diagnosticText(u.unit),attempts:Math.max(0,Math.trunc(Number(u.attempts)||0)),progress:u.progress===true}))})),
    transport:array(row.transport).slice(0,4).map(t=>({...(Number.isSafeInteger(t?.matchingToolCalls)&&t.matchingToolCalls>=0?{matchingToolCalls:t.matchingToolCalls}:{}),warnings:diagnosticErrors(t?.warnings)})),
  }));
  next.retryContext = {
    politicalActor: object(next?.retryContext?.politicalActor),
    governingAlignment: object(next?.retryContext?.governingAlignment),
    politicalSystemLocks: object(next?.retryContext?.politicalSystemLocks),
  };
  next.generationEntriesByPolity = object(next.generationEntriesByPolity);
  if(next.actorGenerationContract==="facts-v3"){
    if(next.factDraftsByPolity!=null&&(typeof next.factDraftsByPolity!=="object"||Array.isArray(next.factDraftsByPolity)))throw new Error("Invalid V3 checkpoint draft collection");
    next.factDraftsByPolity=object(next.factDraftsByPolity);
  }
  if(next.authorReviewsByPolity!==undefined){
    const reviews=next.authorReviewsByPolity;
    if(next.actorReviewOnly!==true||next.actorGenerationContract!=="facts-v3"||!reviews||typeof reviews!=="object"||Array.isArray(reviews)||Object.keys(reviews).length>10||
      Object.entries(reviews).some(([key,r])=>!r||r.kind!=="political-author-review-v1"||key!==r.polityKey||
        !/^[a-f0-9]{64}$/.test(r.sourceFingerprint)||r.scenarioDate!==next.scenarioDate||
        !Array.isArray(r.changes)||r.changes.length>2048||!Array.isArray(r.audit)||
        !r.actorPatch||typeof r.actorPatch!=="object"||Array.isArray(r.actorPatch)||
        typeof r.nativeComplete!=="boolean"||typeof r.accepted!=="boolean"||r.accepted&&!r.nativeComplete||r.canonicalApplyReady!==false||
        !Number.isSafeInteger(r.elapsedReviewMs)||r.elapsedReviewMs<0))
      throw new Error("Invalid detached author review collection");
  }
  next.warnings = array(next.warnings).map(clean).filter(Boolean);
  next.currentTask = next.currentTask && typeof next.currentTask === "object" ? clone(next.currentTask) : null;
  // Legacy helper modules/tests may still manipulate jobs, but normal v3
  // generation never reads them as progress/canon truth.
  next.jobs = object(next.jobs);
  next.jobOrder = array(next.jobOrder).map(clean).filter((id) => id && next.jobs[id]);
  next.sourceRoundZeroContext = next.sourceRoundZeroContext && typeof next.sourceRoundZeroContext === "object"
    ? clone(next.sourceRoundZeroContext)
    : null;
  next.quality = {
    structuralReady: next.quality?.structuralReady === true,
    canonicalReady: next.quality?.canonicalReady === true,
    unresolved: array(next.quality?.unresolved).map(clone),
    legislativeReview: array(next.quality?.legislativeReview).map(clone),
    blockingErrors: array(next.quality?.blockingErrors).map(clean).filter(Boolean),
    warnings: array(next.quality?.warnings).map(clean).filter(Boolean),
    counts: clone(object(next.quality?.counts)),
  };
  return next;
};


export const recordPoliticalWorldV2ModelCall = (checkpoint, { type = "unknown", stage = "unknown" } = {}) => {
  if (!checkpoint || typeof checkpoint !== "object" || Array.isArray(checkpoint)) throw new Error("Invalid Political World v2 checkpoint");
  const taskType = clean(type) || "unknown";
  const taskStage = clean(stage) || "unknown";
  checkpoint.modelCalls = Math.max(0, Math.trunc(Number(checkpoint.modelCalls) || 0)) + 1;
  checkpoint.modelCallsByType = object(checkpoint.modelCallsByType);
  checkpoint.modelCallsByStage = object(checkpoint.modelCallsByStage);
  checkpoint.modelCallsByType[taskType] = Math.max(0, Math.trunc(Number(checkpoint.modelCallsByType[taskType]) || 0)) + 1;
  checkpoint.modelCallsByStage[taskStage] = Math.max(0, Math.trunc(Number(checkpoint.modelCallsByStage[taskStage]) || 0)) + 1;
  return checkpoint;
};

// How far one "allow more calls" raises the lifetime ceiling. The ceiling
// stays a safety net: the author lifts it a bounded step at a time, and every
// step is recorded in ceilingGrants.
export const POLITICAL_WORLD_V2_CEILING_GRANT = 25;
export const POLITICAL_WORLD_V2_CEILING_GRANT_OPTIONS = Object.freeze([25, 100, 250, 500]);
export const POLITICAL_ACTOR_REVIEW_CEILING_GRANT = 32;

export const grantPoliticalWorldV2ModelCalls = (checkpoint, { now = new Date().toISOString(), amount } = {}) => {
  const next = normalizePoliticalWorldV2Checkpoint(checkpoint);
  if (!next) throw new Error("Invalid Political World v2 checkpoint");
  const from = next.totalModelCallCeiling;
  // Counted from what was actually spent, so a grant always buys exactly the
  // step and never less when a legacy run was already over its ceiling.
  const step = amount === undefined ? (next.actorReviewOnly === true ? POLITICAL_ACTOR_REVIEW_CEILING_GRANT : POLITICAL_WORLD_V2_CEILING_GRANT) : amount;
  if (next.actorReviewOnly === true ? step !== POLITICAL_ACTOR_REVIEW_CEILING_GRANT : !POLITICAL_WORLD_V2_CEILING_GRANT_OPTIONS.includes(step)) throw new Error("Invalid Political World v2 call grant");
  const to = Math.max(from, next.modelCalls) + step;
  if (!Number.isSafeInteger(to)) throw new Error("Invalid Political World v2 call ceiling");
  next.totalModelCallCeiling = to;
  next.ceilingGrants = [...next.ceilingGrants, { at: now, from, to, amount: to - from }];
  if (next.pauseReason === "total-model-call-budget") {
    next.status = "ready";
    next.pauseReason = "";
    next.lastError = "";
  }
  next.updatedAt = now;
  return next;
};

export const setCheckpointQuality = (checkpoint, quality = {}, now = new Date().toISOString()) => {
  const next = normalizePoliticalWorldV2Checkpoint(checkpoint);
  if (!next) throw new Error("Invalid Political World v2 checkpoint");
  next.quality = {
    ...next.quality,
    ...clone(quality),
  };
  next.updatedAt = now;
  return next;
};
