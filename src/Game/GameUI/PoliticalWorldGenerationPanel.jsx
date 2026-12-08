import { isHistoricalExperiment, historicalExperimentAllowed } from "../AI/politicalWorldV3/evidencePolicy.js";
import { POLITICAL_REPRESENTATIONS } from "../../runtime/politicalActors.js";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {PoliticsMeter,usePoliticsDomain} from "./DesignerPoliticsPrimitives.jsx";
import { resolveTaskFallbackEntries } from "../AI/providerConfig.js";
import PoliticalGenerationActivity, {GenerationTiming} from "./PoliticalGenerationActivity.jsx";
import {POLITICAL_WORLD_V2_CEILING_GRANT_OPTIONS} from "../AI/politicalWorldV2/checkpoint.js";
import DesignerPoliticalDraftReview from "./DesignerPoliticalDraftReview.jsx";
import { geminiPoliticalPacingSettings, GEMINI_POLITICAL_MAX_RPM } from "../AI/geminiPoliticalPacing.js";
import {hasPendingScenarioDiplomacy} from "../../runtime/scenarioDiplomacyReview.js";
import { reviewPoliticalAuthoring, MODERN_DAY_REVIEW_SAMPLE, MODERN_DAY_CONCURRENT_REVIEW_SAMPLE } from "../../runtime/politicalAuthoringReview.js";
import {uiString} from "../../runtime/translator.js";
import { authoringCardStyle, authoringOptionStyle } from "./scenarioAuthoringStyles.js";

import { downloadScenarioJsonAsset, loadScenarioDetails, saveScenario } from "../../runtime/library.js";
import { saveBlobToDisk } from "../../runtime/saveFile.js";
import { fileSafeName } from "../../../server/nameKey.js";
import { acceptFor } from "../../runtime/fileAccept.js";
import { normalizeGameDate } from "../../runtime/gameDates.js";
import { activeReferencePackIds, normalizeCanonContext, readScenarioCanon } from "../../runtime/scenarioCanon.js";
import {
  POLITICAL_WORLD_CAPABILITY,
  politicalWorldCapability,
  politicalWorldCapabilityLabel,
} from "../../runtime/politicalWorldCapability.js";
import {
  POLITICAL_WORLD_GENERATION_MODES,
  applyReviewedPoliticalGeneration,
  buildScenarioPoliticalGenerationInputs,
  buildScenarioPoliticalGenerationTestInputs,
} from "../../runtime/politicalWorldGenerationReview.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const normalizeProgressSampleError = (value) => {
  if (!value) return null;
  if (typeof value === "string") {
    const message = clean(value);
    return message ? { polityKey: "", errors: [message] } : null;
  }
  if (typeof value !== "object") return null;
  const polityKey = clean(value.polityKey);
  const errors = (Array.isArray(value.errors) ? value.errors : [value.issue])
    .map(clean)
    .filter(Boolean);
  if (!polityKey && errors.length === 0) return null;
  return { polityKey, errors };
};

const panelStyle = authoringCardStyle;

const buttonStyle = {
  alignItems: "center",
  background: "var(--oh-grey-raised)",
  border: "1px solid var(--oh-grey-border)",
  borderRadius: "999px",
  color: "var(--oh-grey-text)",
  cursor: "pointer",
  display: "inline-flex",
  fontSize: "0.8rem",
  fontWeight: 700,
  justifyContent: "center",
  minHeight: "2.1rem",
  padding: "0 0.85rem",
};

const selectStyle = {
  background: "var(--oh-grey-raised)",
  border: "1px solid var(--oh-grey-border)",
  borderRadius: "10px",
  color: "var(--oh-grey-text)",
  minHeight: "2.2rem",
  padding: "0 0.6rem",
};

const textareaStyle = {
  background: "var(--oh-grey-bg)",
  border: "1px solid var(--oh-grey-border)",
  borderRadius: "12px",
  color: "var(--oh-grey-text)",
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  fontSize: "0.72rem",
  lineHeight: 1.45,
  minHeight: "13rem",
  padding: "0.75rem",
  resize: "vertical",
  width: "100%",
};

const MODE_OPTIONS = [
  {
    id: POLITICAL_WORLD_GENERATION_MODES.BALANCED,
    label: "Balanced",
    description: "The player's country and countries at war get full detail, countries that already have Political Actors or puppet ties get rich detail, and every other country gets standard detail.",
  },
  {
    id: POLITICAL_WORLD_GENERATION_MODES.SIMULATION_READY,
    label: "Simulation-ready",
    description: "The player's country and countries at war get full detail, and every other sovereign country gets rich detail so its politics can react during play. The AI's answers are the longest.",
  },
  {
    id: POLITICAL_WORLD_GENERATION_MODES.BASIC,
    label: "Basic",
    description: "The player's country and countries at war get full detail, and every other country gets standard detail, even one that already has Political Actors. The AI's answers are the shortest.",
  },
  {
    id: POLITICAL_WORLD_GENERATION_MODES.UNIFORM,
    label: "Uniform depth (all active polities)",
    description: "Advanced: explicitly choose one detail level for every active polity, including the player's country, client states and landless polities. Existing authored data remains authoritative.",
  },
];

const UNIFORM_DEPTH_OPTIONS = [
  { value: "standard", label: "Standard" },
  { value: "rich", label: "Rich" },
  { value: "full", label: "Full" },
];

const buildRows = (result, { allowRosterExpansion = false, selectValid = true } = {}) => {
  const rows = [];
  for (const entry of result?.proposals ?? []) {
    rows.push({
      polityKey: entry.item.polityKey,
      depth: entry.item.depth,
      needs: [...entry.item.needs],
      confidence: entry.validation?.provenance?.confidence ?? "unknown",
      selected: selectValid,
      allowEntityExpansion: allowRosterExpansion && entry.item.hasExistingActor === true,
      proposal: entry.proposal,
      actorPatchText: JSON.stringify(entry.proposal.actorPatch ?? {}, null, 2),
      sourceErrors: [],
      status: "valid",
    });
  }
  for (const failure of result?.failures ?? []) {
    rows.push({
      polityKey: failure.polityKey,
      depth: failure.depth,
      needs: [...(failure.needs ?? [])],
      confidence: "unknown",
      selected: false,
      allowEntityExpansion: false,
      proposal: null,
      actorPatchText: "",
      sourceErrors: [...(failure.errors ?? [])],
      status: "failed",
    });
  }
  return rows.sort((left, right) => left.polityKey.localeCompare(right.polityKey));
};

const patchSummary = (text) => {
  try {
    const patch = JSON.parse(text);
    const system = clean(patch?.politicalSystem?.type || patch?.politicalSystem?.representation);
    const parties = Array.isArray(patch?.parties) ? patch.parties.length : 0;
    const blocs = Array.isArray(patch?.powerBlocs) ? patch.powerBlocs.length : 0;
    const head = clean(patch?.government?.headOfGovernment?.name || patch?.government?.headOfGovernment || patch?.leader?.name || patch?.leader);
    const ruling = Array.isArray(patch?.government?.rulingPartyIds) ? patch.government.rulingPartyIds.map(clean).filter(Boolean) : [];
    const coalition = Array.isArray(patch?.government?.coalitionPartyIds) ? patch.government.coalitionPartyIds.map(clean).filter(Boolean) : [];
    return [
      system,
      head && `leader: ${head}`,
      ruling.length && `government: ${ruling.join(", ")}`,
      coalition.length && `coalition: ${coalition.join(", ")}`,
      parties && `${parties} parties`,
      blocs && `${blocs} blocs`,
    ].filter(Boolean).join(" · ") || "Structured political patch";
  } catch {
    return "Invalid JSON edit";
  }
};

const savedScenarioDate = (details) => {
  const raw = clean(details?.data?.game?.startDate || details?.data?.game?.gameDate);
  return normalizeGameDate(raw) || raw;
};

const formatDuration = (milliseconds) => {
  const seconds = Math.max(0, Math.round(Number(milliseconds) / 1000));
  if (!Number.isFinite(seconds)) return "Estimating…";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`;
};

// The status lines below are each one element holding one sentence, and every
// count is a whole phrase: the translator (runtime/translator.js) reads an
// element as a sentence only when all its children are text, so a line break or
// a plural "s" in between made each piece a separate, untranslatable lookup.
// Every stage still to run, not only the current one (the work queue), so an
// author can budget against the lifetime ceiling. First-try estimate.
const CallsToFinish = ({ estimated }) => (estimated > 0
  ? <div>{estimated === 1 ? "About 1 more AI call to finish" : `About ${estimated} more AI calls to finish`}</div>
  : null);

const AiRequestsUsed = ({ calls, ceiling }) => (
  <>{`${calls === 1 ? "1 AI request used" : `${calls} AI requests used`}${ceiling ? ` · Safety limit: ${ceiling}` : ""}`}</>
);

const LiveProgressCounts = ({ info, polityCount }) => {
  const total = info.totalPolities ?? polityCount;
  const actors = info.resolvedPolities ?? 0;
  const memberships = info.memberships ?? 0;
  const institutionsResolved = info.membershipInstitutionsResolved ?? 0;
  const institutionsTotal = info.membershipInstitutionsTotal;
  const alignment = info.governingAlignment ?? 0;
  const power = info.powerEvidence ?? 0;
  const verified = info.verified ?? 0;
  const verificationTargets = info.verificationTargets ?? 0;
  const steps = info.pendingJobs ?? 0;
  return (
    <>
      <div>
        {`Political actors: ${actors}/${total} · memberships: ${memberships}/${total}${institutionsTotal ? ` (${institutionsResolved}/${institutionsTotal} institutions resolved)` : ""} · governments & coalitions: ${alignment}/${total} · power: ${power}/${total}${info.verificationRequired ? ` · verified: ${verified}/${verificationTargets}` : ""}`}
      </div>
      <div>{Number(steps) === 1 ? "1 step remaining" : `${steps} steps remaining`}</div>
      <CallsToFinish estimated={info.estimatedCallsRemaining ?? 0} />
    </>
  );
};

const BatchProgressDetails = ({ info, etaMs }) => {
  const phase = info?.phase;
  const batch = (info?.batchIndex ?? 0) + 1;
  const batches = info?.totalBatches ?? "?";
  const attempt = info?.attempt ?? 1;
  const attempts = info?.maxAttempts ?? 2;
  const confirmed = info?.verifiedTotal ?? 0;
  const corrected = info?.correctedTotal ?? 0;
  const accepted = info?.acceptedTotal ?? 0;
  const failed = info?.failedTotal ?? 0;
  return (
    <>
      <div>
        <span>
          {phase === "historical-verification"
            ? (info?.verificationPass === "collision-recheck" ? "Timeline-canon collision re-check" : "Historical check")
            : (info?.generationMode === "quantitative-landscape-fast"
              ? "Landscape backfill"
              : (info?.generationMode === "governing-alignment-fast" ? "Governing alignment" : "Generation"))}
        </span>
        <span>{` · batch ${batch} of ${batches} · attempt ${attempt} of ${attempts}`}</span>
        <span>
          {phase === "historical-verification"
            ? ` · ${confirmed} confirmed · ${corrected} corrected · ${failed} failed`
            : ` · ${accepted} accepted · ${failed} failed`}
        </span>
      </div>
      <div>{etaMs == null ? "Estimated remaining: estimating…" : `Estimated remaining: ${formatDuration(etaMs)}`}</div>
    </>
  );
};

const CheckpointCounts = ({ checkpoint, counts, ready, total, needsRetry, retryCount, unresolvedCount }) => {
  const calls = checkpoint.modelCalls ?? 0;
  const ceiling = checkpoint.totalModelCallCeiling;
  return (
    <>
      <div>
        {`${ready} of ${total} polities ready${needsRetry ? (retryCount === 1 ? " · 1 polity needs another attempt" : ` · ${retryCount} polities need another attempt`) : unresolvedCount ? (unresolvedCount === 1 ? " · 1 polity unfinished" : ` · ${unresolvedCount} polities unfinished`) : ""}`}
      </div>
      <CallsToFinish estimated={Number(checkpoint.worklistSummary?.estimatedCallsRemaining) || 0} />
      <div>
        {`Political actors: ${counts.politicalActors ?? 0}/${total} · memberships: ${counts.memberships ?? 0}/${total} · governments & coalitions: ${counts.governingAlignment ?? 0}/${total} · power: ${counts.powerEvidence ?? 0}/${total}`}
      </div>
      <div>
        {`Institutions: ${counts.institutions ?? 0} · agreements: ${counts.agreements ?? 0} · ${calls === 1 ? "1 AI request used" : `${calls} AI requests used`}${ceiling ? ` · safety limit: ${ceiling}` : ""}`}
      </div>
    </>
  );
};

const safeFileToken = (value) => fileSafeName(clean(value), { fallback: "scenario", keep: "._-" });

// runtime/saveFile.js: a download in a browser, the share sheet in the app.
// Callers do not wait on it, so a save that fails is logged, not thrown.
const downloadJsonFile = (filename, value) =>
  saveBlobToDisk(new Blob([JSON.stringify(value, null, 2)], { type: "application/json;charset=utf-8" }), filename)
    .catch((error) => console.warn(`[political world] could not save ${filename}: ${error?.message || error}`));
const restoreResultFromDiagnostic = (diagnostic, { scenarioId = "", scenarioDate = "" } = {}) => {
  if (!diagnostic || typeof diagnostic !== "object" || Array.isArray(diagnostic)) {
    throw new Error("Run log is not a Political World diagnostic object.");
  }
  if (diagnostic.kind !== "political-world-generation-diagnostic" || Number(diagnostic.schemaVersion) !== 1) {
    throw new Error("Run log is not a supported Political World generation diagnostic.");
  }

  const loggedScenarioId = clean(diagnostic?.scenario?.id);
  const loggedScenarioDate = clean(diagnostic?.scenario?.scenarioDate);
  const currentScenarioId = clean(scenarioId);
  const currentScenarioDate = clean(scenarioDate);
  if (currentScenarioId && loggedScenarioId && loggedScenarioId !== currentScenarioId) {
    throw new Error(`Run log belongs to scenario ${loggedScenarioId}, not ${currentScenarioId}.`);
  }
  if (currentScenarioDate && loggedScenarioDate && loggedScenarioDate !== currentScenarioDate) {
    throw new Error(`Run log scenario date ${loggedScenarioDate} does not match current canonical date ${currentScenarioDate}.`);
  }

  const accepted = Array.isArray(diagnostic.acceptedProposals) ? diagnostic.acceptedProposals : [];
  const failures = Array.isArray(diagnostic.failures) ? diagnostic.failures : [];
  if (!accepted.length && !failures.length) {
    throw new Error("Run log contains no accepted proposals or failures to restore.");
  }

  const seen = new Set();
  const proposals = accepted.map((entry, index) => {
    const polityKey = clean(entry?.polityKey || entry?.proposal?.polityKey);
    const proposal = entry?.proposal;
    if (!polityKey || !proposal || typeof proposal !== "object" || Array.isArray(proposal)) {
      throw new Error(`Run log proposal ${index + 1} is missing a valid polityKey/proposal.`);
    }
    if (seen.has(polityKey)) throw new Error(`Run log contains duplicate accepted proposal for ${polityKey}.`);
    seen.add(polityKey);
    if (clean(proposal.polityKey) && clean(proposal.polityKey) !== polityKey) {
      throw new Error(`Run log proposal key mismatch for ${polityKey}.`);
    }
    if (loggedScenarioDate && clean(proposal.scenarioDate) && clean(proposal.scenarioDate) !== loggedScenarioDate) {
      throw new Error(`Run log proposal ${polityKey} targets ${clean(proposal.scenarioDate)}, not ${loggedScenarioDate}.`);
    }
    const needs = Array.isArray(entry?.needs) ? entry.needs.map(clean).filter(Boolean) : [];
    const item = {
      polityKey,
      depth: clean(entry?.depth || proposal?.depth || "standard") || "standard",
      needs,
      hasExistingActor: false,
    };
    return {
      item,
      proposal,
      historicalVerification: entry?.historicalVerification ?? null,
      validation: {
        appliedPaths: Array.isArray(entry?.appliedPathsPreview) ? [...entry.appliedPathsPreview] : [],
        provenance: { confidence: clean(proposal?.provenance?.confidence || "unknown") || "unknown" },
      },
    };
  });

  for (const failure of failures) {
    const polityKey = clean(failure?.polityKey);
    if (polityKey && seen.has(polityKey)) throw new Error(`Run log lists ${polityKey} as both accepted and failed.`);
  }

  const runMode = clean(diagnostic?.run?.mode || "balanced") || "balanced";
  return {
    scenarioDate: loggedScenarioDate || currentScenarioDate,
    generatedAt: clean(diagnostic?.run?.generatedAt) || new Date().toISOString(),
    uiRunKind: runMode,
    plan: { items: proposals.map((entry) => entry.item) },
    proposals,
    failures,
    warnings: Array.isArray(diagnostic.warnings) ? [...diagnostic.warnings] : [],
    batches: Array.isArray(diagnostic.batches) ? [...diagnostic.batches] : [],
    diagnostics: Array.isArray(diagnostic.diagnostics) ? [...diagnostic.diagnostics] : [],
    historicalVerification: diagnostic.historicalVerification ?? null,
    generatedPolities: proposals.length,
    failedPolities: failures.length,
  };
};

const restorePipelineResultFromDiagnostic = (diagnostic, { scenarioId = "", scenarioDate = "" } = {}) => {
  if (!diagnostic || typeof diagnostic !== "object" || Array.isArray(diagnostic)) {
    throw new Error("Run log is not a Political World pipeline diagnostic object.");
  }
  if (diagnostic.kind !== "political-world-pipeline-diagnostic" || Number(diagnostic.schemaVersion) !== 1) {
    throw new Error("Run log is not a supported Political World pipeline diagnostic.");
  }
  const loggedScenarioId = clean(diagnostic?.scenario?.id);
  const loggedScenarioDate = clean(diagnostic?.scenario?.scenarioDate);
  const currentScenarioId = clean(scenarioId);
  const currentScenarioDate = clean(scenarioDate);
  if (currentScenarioId && loggedScenarioId && loggedScenarioId !== currentScenarioId) {
    throw new Error(`Run log belongs to scenario ${loggedScenarioId}, not ${currentScenarioId}.`);
  }
  if (currentScenarioDate && loggedScenarioDate && loggedScenarioDate !== currentScenarioDate) {
    throw new Error(`Run log scenario date ${loggedScenarioDate} does not match current canonical date ${currentScenarioDate}.`);
  }

  const restoreStage = (stage, label) => {
    if (!stage) return null;
    const proposals = Array.isArray(stage.acceptedProposals) ? stage.acceptedProposals : [];
    const failures = Array.isArray(stage.failures) ? stage.failures : [];
    if (!proposals.length && !failures.length) throw new Error(`${label} run log contains no proposals or failures.`);
    return {
      scenarioDate: loggedScenarioDate || currentScenarioDate,
      generatedAt: clean(diagnostic?.run?.generatedAt) || new Date().toISOString(),
      plan: { items: proposals.map((entry) => entry?.item).filter(Boolean) },
      proposals,
      failures,
      warnings: Array.isArray(stage.warnings) ? [...stage.warnings] : [],
      batches: Array.isArray(stage.batches) ? [...stage.batches] : [],
      diagnostics: Array.isArray(stage.diagnostics) ? [...stage.diagnostics] : [],
      historicalVerification: stage.historicalVerification ?? null,
      governingAlignmentRepair: label === "Governing alignment" ? {
        requested: Number(stage.requested) || 0,
        nativeResolved: Number(stage.nativeResolved) || 0,
        modelRequested: Number(stage.modelRequested) || 0,
        modelResolved: Number(stage.modelResolved) || 0,
        nonPartisan: Number(stage.nonPartisan) || 0,
        modelCalls: Number(stage.modelCalls) || 0,
      } : undefined,
      generatedPolities: Number(stage.accepted) || proposals.length,
      failedPolities: Number(stage.failed) || failures.length,
    };
  };

  const politics = restoreStage(diagnostic.politics, "Political Actors");
  const governingAlignment = restoreStage(diagnostic.governingAlignment, "Governing alignment");
  const geo = diagnostic.geopolitics && !diagnostic.geopolitics.error ? diagnostic.geopolitics : null;
  const geopolitics = geo ? {
    schemaVersion: Number(geo.schemaVersion) || 2,
    scenarioDate: loggedScenarioDate || currentScenarioDate,
    generatedAt: clean(geo?.run?.generatedAt || diagnostic?.run?.generatedAt) || new Date().toISOString(),
    requestedPolities: Number(geo?.run?.requestedPolities) || 0,
    records: Array.isArray(geo.membershipRegimeProfiles) ? [...geo.membershipRegimeProfiles] : [],
    institutionCatalog: Array.isArray(geo.institutionCatalog) ? [...geo.institutionCatalog] : [],
    powerCalibration: Array.isArray(geo.powerCalibrationEvidence) ? [...geo.powerCalibrationEvidence] : [],
    agreements: Array.isArray(geo.agreements) ? [...geo.agreements] : [],
    warnings: Array.isArray(geo.warnings) ? [...geo.warnings] : [],
    diagnostics: Array.isArray(geo.diagnostics) ? [...geo.diagnostics] : [],
    blockingErrors: Array.isArray(geo.blockingErrors) ? [...geo.blockingErrors] : [],
    unresolvedMembershipPolities: Array.isArray(geo?.unresolvedBreakdown?.memberships) ? [...geo.unresolvedBreakdown.memberships] : [],
    unresolvedPowerPolities: Array.isArray(geo?.unresolvedBreakdown?.powerCalibration) ? [...geo.unresolvedBreakdown.powerCalibration] : [],
    modelCalls: Number(geo?.run?.modelCalls) || 0,
  } : null;

  if (!politics || politics.failedPolities) throw new Error("Combined run log does not contain a clean Political Actor stage to resume.");
  if (!governingAlignment || governingAlignment.failedPolities) throw new Error("Combined run log does not contain a clean governing-alignment stage to resume.");

  const blockingErrors = Array.isArray(diagnostic.blockingErrors) ? [...diagnostic.blockingErrors] : [];
  return {
    schemaVersion: 1,
    kind: "political-world-pipeline-result",
    scenarioDate: loggedScenarioDate || currentScenarioDate,
    generatedAt: clean(diagnostic?.run?.generatedAt) || new Date().toISOString(),
    allowEntityExpansion: diagnostic?.run?.allowEntityExpansion === true,
    politics,
    governingAlignment,
    geopolitics,
    blockingErrors,
    complete: diagnostic?.run?.complete === true && blockingErrors.length === 0,
    restoredFromDiagnostic: true,
  };
};

const PoliticalWorldGenerationPanel = ({ details, formState, onDetailsChange,designer=false,active=true,blockedByUnsavedContext=false,onReviewDiplomacy,onReviewPolity,onDomainState,navigationRef } = {}) => {
  const [mode, setMode] = useState(POLITICAL_WORLD_GENERATION_MODES.BALANCED);
  const [uniformDepth, setUniformDepth] = useState("rich");
  const [allowRosterExpansion, setAllowRosterExpansion] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [authorReviewState,setAuthorReviewState]=useState({dirty:false,saving:false});
  const reviewDirty=authorReviewState.dirty,reviewSaving=authorReviewState.busy||authorReviewState.saving;
  const [reviewWorkspaceOpen,setReviewWorkspaceOpen]=useState(false);
  usePoliticsDomain(onDomainState,busy||applying||reviewSaving,reviewDirty,designer&&active,busy&&!applying?"generating":"");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [progressInfo, setProgressInfo] = useState(null);
  const [result, setResult] = useState(null);
  const [rows, setRows] = useState([]);
  const [expandedPolity, setExpandedPolity] = useState("");
  const [filter, setFilter] = useState("");
  const [lastApplied, setLastApplied] = useState(null);
  const [runKind, setRunKind] = useState("balanced");
  const [pipelineResult, setPipelineResult] = useState(null);
  const [v2Checkpoint, setV2Checkpoint] = useState(null);
  const [staleV2Checkpoint, setStaleV2Checkpoint] = useState(null);
  const [v2CallBudget, setV2CallBudget] = useState(20);
  const [v2GrantAmount, setV2GrantAmount] = useState(250);
  const [v2RunTiming, setV2RunTiming] = useState(null);
  const [actorReviewBudget, setActorReviewBudget] = useState(8);
  // (Every entry of the list answers by itself now, a coding agent's too: there is no Agent queue to leave out.)
  const benchmarkModels = resolveTaskFallbackEntries("politicalWorldGeneration").entries.filter(entry=>entry.model);
  const [benchmarkModelId,setBenchmarkModelId]=useState(()=>{const route=resolveTaskFallbackEntries("politicalWorldGeneration");return benchmarkModels.find(entry=>entry.id===route.preferredEntryId)?.id||benchmarkModels[0]?.id||"";});
  const [workspace,setWorkspace]=useState("generation");
  const [benchmarkScope,setBenchmarkScope]=useState("single");
  const [benchmarkMode,setBenchmarkMode]=useState("fresh");
  const [benchmarkEvidence,setBenchmarkEvidence]=useState("strict");
  const [mainEvidencePolicy,setMainEvidencePolicy]=useState("strict");
  const [savedRuns,setSavedRuns]=useState([]);
  const [savedRunId,setSavedRunId]=useState("");
  const [runsError,setRunsError]=useState("");
  const [runsDeleteError,setRunsDeleteError]=useState("");
  const [runsLoading,setRunsLoading]=useState(false);
  const [benchmarkTarget,setBenchmarkTarget]=useState("");
  const [livePhase,setLivePhase]=useState("preparing");
  const [actorReview, setActorReview] = useState(null);
  const [actorReviewProgress, setActorReviewProgress] = useState(null);
  const [foundationComparison,setFoundationComparison]=useState(null);
  const [prototypeRepresentation,setPrototypeRepresentation]=useState("");
  useEffect(()=>{setSavedRuns([]);setSavedRunId("");setRunsError("");setRunsDeleteError("");},[details?.scenario?.id]);
  useEffect(()=>{
    let cancelled=false;
    const id=details?.scenario?.id;
    if(!id||!active||workspace!=="benchmark"||busy)return;
    setRunsLoading(true);
    import("../AI/politicalWorldV2/actorReview.js").then(m=>m.listPoliticalActorReviewRuns(id)).then(rows=>{
      if(!cancelled){setSavedRuns(rows);setRunsError("");setSavedRunId(old=>rows.some(row=>row.reviewId===old)?old:"");}
    }).catch(e=>{if(!cancelled)setRunsError(e?.message||String(e));}).finally(()=>{if(!cancelled)setRunsLoading(false);});
    return ()=>{cancelled=true;};
  },[details?.scenario?.id,actorReview?.checkpoint?.updatedAt,busy,workspace,active]);
  const [scenarioTags, setScenarioTags] = useState(null);
  // The last checkpoint save's persistence marker; durable false means a
  // reload would lose the work done since the last good save.
  const [v2Persistence, setV2Persistence] = useState(null);
  // Discarding paid work takes a second press within four seconds.
  const [discardArmed, setDiscardArmed] = useState(false);
  useEffect(() => {
    if (!discardArmed) return undefined;
    const timer = setTimeout(() => setDiscardArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [discardArmed]);
  const abortRef = useRef(null);
  const restoreRunLogInputRef = useRef(null);
  const generationStartedAtRef = useRef(0);
  const progressPhaseRef = useRef("");

  // Scenario details do not carry the author's country tags (tags.json), so
  // they are read here for generation to see the tags the Workshop set.
  useEffect(() => {
    let cancelled = false;
    const scenarioId = clean(details?.scenario?.id);
    if (!scenarioId) {
      setScenarioTags(null);
      return () => { cancelled = true; };
    }
    downloadScenarioJsonAsset(scenarioId, "tags").then((tags) => {
      if (!cancelled) setScenarioTags(tags);
    });
    return () => { cancelled = true; };
  }, [details]);

  const inputs = useMemo(() => {
    try {
      return buildScenarioPoliticalGenerationInputs(details, { mode, uniformDepth, maxBatchSize: 8, countryTags: scenarioTags });
    } catch {
      return null;
    }
  }, [details, mode, uniformDepth, scenarioTags]);

  const testInputs = useMemo(() => {
    try {
      return buildScenarioPoliticalGenerationTestInputs(details, { maxBatchSize: 5, count: 15 });
    } catch {
      return null;
    }
  }, [details]);

  const scenarioDate = inputs?.scenarioDate ?? "";
  const unsavedDateRaw = clean(formState?.gameDate);
  const unsavedDate = normalizeGameDate(unsavedDateRaw) || unsavedDateRaw;
  const dateMismatch = Boolean(unsavedDate && scenarioDate && unsavedDate !== scenarioDate);
  // Visibility is not authorization. Keep the workspace and read-only review
  // available even while the scenario's canonical inputs are blocked.
  const pendingDiplomacy = designer && hasPendingScenarioDiplomacy(details?.data?.world?.prehistory);
  const unsavedContext = designer && (blockedByUnsavedContext || dateMismatch || formState?.canonContextTouched);
  const generationBlocked = designer && (!active || unsavedContext || pendingDiplomacy);
  const assertFreshGenerationCanon = freshDetails => {
    if (designer && hasPendingScenarioDiplomacy(freshDetails?.data?.world?.prehistory)) {
      throw new Error("Review starting diplomacy before generating or applying Political World.");
    }
  };
  const polityCount = inputs?.polities?.length ?? 0;
  const actorCount = Object.keys(inputs?.politicalActors?.byPolity ?? {}).length;
  const politicalWorldState = politicalWorldCapability(inputs?.world ?? details?.data?.world ?? {}, { polityCount });
  const politicalWorldStatus = politicalWorldCapabilityLabel(politicalWorldState);
  const politicalWorldAbsent = politicalWorldState.status === POLITICAL_WORLD_CAPABILITY.ABSENT;
  const politicalWorldSparse = politicalWorldState.status === POLITICAL_WORLD_CAPABILITY.SPARSE;
  const politicalWorldTone = politicalWorldAbsent
    ? { background: "rgba(245,158,11,0.10)", border: "rgba(245,158,11,0.28)", color: "#fde68a" }
    : politicalWorldSparse
      ? { background: "var(--oh-grey-raised)", border: "var(--oh-grey-border)", color: "var(--oh-grey-text)" }
      : { background: "rgba(34,197,94,0.09)", border: "rgba(74,222,128,0.24)", color: "#bbf7d0" };
  const selectedCount = rows.filter((row) => row.status === "valid" && row.selected).length;
  const pipelineBlocked = (pipelineResult?.blockingErrors?.length ?? 0) > 0;
  const pipelineReady = Boolean(pipelineResult?.complete && !pipelineBlocked);
  const v2Ready = Boolean(v2Checkpoint?.quality?.canonicalReady);
  const applyReady = runKind === "political-world-v2" ? v2Ready : pipelineReady;
  const v2Jobs = Object.values(v2Checkpoint?.jobs ?? {});
  const v2FailedJobs = Number(v2Checkpoint?.worklistSummary?.failed) || v2Jobs.filter((job) => job?.status === "failed").length;
  const v2PendingJobs = v2Checkpoint?.worklistSummary
    ? (Number(v2Checkpoint.worklistSummary.pending) || 0) + (Number(v2Checkpoint.worklistSummary.running) || 0)
    : v2Jobs.filter((job) => job?.status === "pending" || job?.status === "running").length;
  const v2Unresolved = Array.isArray(v2Checkpoint?.quality?.unresolved) ? v2Checkpoint.quality.unresolved : [];
  const legislativeReview = Array.isArray(v2Checkpoint?.quality?.legislativeReview) ? v2Checkpoint.quality.legislativeReview : [];
  const authorReview = useMemo(() => Object.entries(inputs?.politicalActors?.byPolity || {}).filter(([key])=>inputs?.relevanceByPolity?.[key]).map(([key,actor])=>({key,...reviewPoliticalAuthoring(actor, "full")})).filter(row=>row.needs.length || row.electionReview || ["unaccounted","overallocated"].includes(row.legislative.status)), [inputs]);
  const v2PartiallyApplied = new Set((v2Checkpoint?.partialApplications ?? []).flatMap((entry) => entry?.polities ?? [])).size;
  const v2UnresolvedPolityKeys = [...new Set(v2Unresolved.map((entry) => clean(entry?.polityKey)).filter(Boolean))];
  const v2UnresolvedPolityCount = v2UnresolvedPolityKeys.length;
  const v2RetryPolityCount = v2UnresolvedPolityCount || v2FailedJobs;
  const v2NeedsRetry = Boolean(
    v2Checkpoint?.status === "paused"
      && v2Checkpoint?.pauseReason === "bounded-unresolved"
      && v2RetryPolityCount > 0
  );
  const v2Counts = v2Checkpoint?.quality?.counts || {};
  const v2TotalPolities = Number(v2Counts.polities) || polityCount;
  const v2PolitiesReady = v2TotalPolities
    ? Math.max(0, Math.min(
        v2TotalPolities,
        Number(v2Counts.politicalActors) || 0,
        Number(v2Counts.memberships) || 0,
        Number(v2Counts.governingAlignment) || 0,
        Number(v2Counts.powerEvidence) || 0,
      ))
    : 0;
  const progressTotal = Number(progressInfo?.totalPolities) || 0;
  const progressResolved = Math.max(0, Math.min(progressTotal, Number(progressInfo?.resolvedPolities) || 0));
  const progressReadyPolities = progressInfo?.v2 && progressTotal
    ? Math.max(0, Math.min(
        progressTotal,
        Number(progressInfo?.resolvedPolities) || 0,
        Number(progressInfo?.memberships) || 0,
        Number(progressInfo?.governingAlignment) || 0,
        Number(progressInfo?.powerEvidence) || 0,
      ))
    : progressResolved;
  const progressPercent = progressTotal ? Math.round((progressResolved / progressTotal) * 100) : 0;
  const progressReadyPercent = progressTotal ? Math.round((progressReadyPolities / progressTotal) * 100) : 0;
  const progressEtaMs = progressResolved > 0 && Number(progressInfo?.elapsedMs) > 0
    ? (Number(progressInfo.elapsedMs) / progressResolved) * (progressTotal - progressResolved)
    : null;
  const progressSampleError = normalizeProgressSampleError(progressInfo?.sampleError);
  const visibleRows = rows.filter((row) => !clean(filter) || row.polityKey.toLocaleLowerCase().includes(clean(filter).toLocaleLowerCase()));

  useEffect(() => {
    let cancelled = false;
    const scenarioId = clean(details?.scenario?.id);
    if (!scenarioId || !scenarioDate || !inputs?.world) {
      setV2Checkpoint(null);
      setStaleV2Checkpoint(null);
      return () => { cancelled = true; };
    }
    (async () => {
      try {
        const [
          { loadPoliticalWorldV2Checkpoint, savePoliticalWorldV2Checkpoint },
          { buildPoliticalWorldInputFingerprint, checkpointMatchesInput },
          { rebasePoliticalWorldV2ReferenceCanon },
        ] = await Promise.all([
          import("../AI/politicalWorldV2/storage.js"),
          import("../AI/politicalWorldV2/checkpoint.js"),
          import("../AI/politicalWorldV2/checkpointRebase.js"),
        ]);
        const checkpoint = await loadPoliticalWorldV2Checkpoint(scenarioId);
        const fingerprint = buildPoliticalWorldInputFingerprint({
          scenarioId,
          scenarioDate,
          world: inputs.world,
          roundZeroContext: inputs.roundZeroContext || null,
        });
        let visibleCheckpoint = checkpointMatchesInput(checkpoint, fingerprint) ? checkpoint : null;
        if (!visibleCheckpoint && checkpoint && !unsavedContext && !pendingDiplomacy) {
          const rebased = rebasePoliticalWorldV2ReferenceCanon(checkpoint, inputs, fingerprint);
          if (rebased) {
            visibleCheckpoint = await savePoliticalWorldV2Checkpoint(rebased);
          }
        }
        if (!cancelled) {
          setV2Checkpoint(visibleCheckpoint);
          setStaleV2Checkpoint(!visibleCheckpoint ? checkpoint : null);
          if (visibleCheckpoint) {
            // Restore the paid checkpoint's original depth selection before
            // Resume, rather than silently swapping to Balanced on reload.
            if (visibleCheckpoint.generationSelection?.mode) {
              setMode(visibleCheckpoint.generationSelection.mode);
              if (visibleCheckpoint.generationSelection.mode === POLITICAL_WORLD_GENERATION_MODES.UNIFORM) {
                setUniformDepth(visibleCheckpoint.generationSelection.uniformDepth);
              }
            }
            setRunKind("political-world-v2");
            if (visibleCheckpoint?.pauseReason === "reference-canon-rebase") {
              setProgress("Political World progress recovered. Scenario context changed; Continue Generation will refresh reference institutions without rebuilding completed political actors.");
            }
          }
        }
      } catch {
        if (!cancelled) {setV2Checkpoint(null);setStaleV2Checkpoint(null);}
      }
    })();
    return () => { cancelled = true; };
  }, [details?.scenario?.id, scenarioDate, inputs?.world, unsavedContext, pendingDiplomacy]);

  // The legacy editor unmounts this panel when leaving Politics. Designer
  // keeps it mounted while idle and locks navigation during native operations.
  // An actual unmount still aborts the run so no unseen provider work continues.
  useEffect(() => () => abortRef.current?.abort(), []);

  const updateRow = (polityKey, patch) => {
    setRows((current) => current.map((row) => row.polityKey === polityKey ? { ...row, ...patch } : row));
  };

  const runActorReview = async (targets, fresh = false, retryPrepared = null, openOnly=false, continuation=null, prototype=null) => {
    if (generationBlocked || busy || applying || reviewDirty || reviewSaving || dateMismatch) return;
    setWorkspace("benchmark"); setBusy(true); setError(""); setActorReviewProgress(null); setActorReview(null); setLivePhase("preparing"); generationStartedAtRef.current=Date.now();
    const controller = new AbortController(); abortRef.current = controller;
    try {
      const freshDetails = await loadScenarioDetails(details.scenario.id);
      assertFreshGenerationCanon(freshDetails);
      const tags = await downloadScenarioJsonAsset(details.scenario.id, "tags");
      const { preparePoliticalActorReview, runPoliticalActorReview, runMinimalPoliticalAuthoringReview, openPoliticalActorReview, listPoliticalActorReviewRuns } = await import("../AI/politicalWorldV2/actorReview.js");
      const selectedModelId=retryPrepared?retryPrepared.modelPin?.id:benchmarkModelId;
      const configured=selectedModelId?benchmarkModels.find(entry=>entry.id===selectedModelId):null;
      if(!openOnly&&selectedModelId&&(!configured||(retryPrepared?.modelPin&&(configured.provider!==retryPrepared.modelPin.provider||configured.model!==retryPrepared.modelPin.model))))throw new Error("Pinned benchmark model is no longer configured. Select a model for a new review.");
      const modelPin=retryPrepared?retryPrepared.modelPin:configured;
      const prior=retryPrepared?[]:await listPoliticalActorReviewRuns(details.scenario.id);
      const benchmarkRun=retryPrepared?.benchmarkRun??(Math.max(0,...prior.map(row=>row.benchmarkRun))+1);
      const prepared = preparePoliticalActorReview({ details:freshDetails, targets, fresh, countryTags:tags, allowEntityExpansion:retryPrepared?retryPrepared.expansion:allowRosterExpansion, modelPin, benchmarkRun, evidencePolicy:retryPrepared?.evidencePolicy??benchmarkEvidence, ...(retryPrepared?{generationContract:retryPrepared.generationContract}:{}) });
      if (prepared.inputs.scenarioDate !== scenarioDate) throw new Error("Scenario date changed. Reload before generating.");
      if(openOnly){
        const opened=await openPoliticalActorReview({prepared,expectedReviewId:retryPrepared.reviewId});
        setActorReview(opened);
        return;
      }
      const reviewed=prototype?await runMinimalPoliticalAuthoringReview({prepared,representation:prototype,signal:controller.signal,onPhase:setLivePhase,onProgress:(checkpoint,persistence)=>setActorReviewProgress({calls:checkpoint.modelCalls,budget:checkpoint.totalModelCallCeiling,task:checkpoint.currentTask,durable:persistence?.durable,metrics:checkpoint.modelCallMetrics})}):await runPoliticalActorReview({ prepared, ...(continuation?{continuation}:{maxModelCalls:actorReviewBudget}), requireNew:!retryPrepared, scopedAuthoring:!retryPrepared&&prepared.keys.length===10&&prepared.fresh&&prepared.evidencePolicy==="historical-authoring"&&!!prepared.modelPin, retryDeferred:!!retryPrepared, expectedReviewId:retryPrepared?.reviewId??null, signal:controller.signal, onPhase:setLivePhase, onProgress:(checkpoint,persistence)=>setActorReviewProgress({calls:checkpoint.modelCalls, budget:checkpoint.totalModelCallCeiling, task:checkpoint.currentTask, durable:persistence?.durable, counts:checkpoint.quality?.counts, metrics:checkpoint.modelCallMetrics, attempts:checkpoint.attempts,factPhase:checkpoint.factDraftsByPolity?.[checkpoint.currentTask?.targets?.[0]]?.phase}) });
      setActorReview(reviewed);
    } catch (e) { setError(e?.message || String(e)); }
    finally { abortRef.current=null; setBusy(false); }
  };
  const runFoundationComparisonPreview = async () => {
    if(generationBlocked||busy||applying||reviewDirty||reviewSaving||dateMismatch||benchmarkScope!=="single"||benchmarkMode!=="fresh"||benchmarkEvidence!=="historical-authoring"||!benchmarkTarget||!benchmarkModelId||!historicalExperimentAllowed(inputs?.world,inputs?.historyAuthority,inputs?.scenarioDate))return;
    if(foundationComparison?.samples.length&&!window.confirm("Start a new comparison? Export the existing comparison first if you need to keep it."))return;
    const configured=benchmarkModels.find(entry=>entry.id===benchmarkModelId);
    if(!configured){setError("Select a configured benchmark model.");return;}
    setWorkspace("benchmark");setBusy(true);setError("");setActorReviewProgress(null);setLivePhase("preparing");generationStartedAtRef.current=Date.now();
    const controller=new AbortController();abortRef.current=controller;
    try{
      const freshDetails=await loadScenarioDetails(details.scenario.id);
      assertFreshGenerationCanon(freshDetails);
      const tags=await downloadScenarioJsonAsset(details.scenario.id,"tags");
      const {preparePoliticalActorReview}=await import("../AI/politicalWorldV2/actorReview.js");
      const {runFoundationComparison}=await import("../AI/politicalWorldV3/foundationComparisonRun.js");
      const {callAI}=await import("../AI/main.jsx");
      const prepared=preparePoliticalActorReview({details:freshDetails,targets:[benchmarkTarget],fresh:true,countryTags:tags,modelPin:configured,evidencePolicy:"historical-authoring"});
      if(prepared.inputs.scenarioDate!==scenarioDate)throw new Error("Scenario date changed. Reload before generating.");
      await runFoundationComparison({prepared,polityKey:benchmarkTarget,callModel:callAI,signal:controller.signal,onProgress:report=>{
        setFoundationComparison(report);
        setActorReviewProgress({calls:report.attemptedCalls,budget:report.plannedCalls,task:{type:"political-actor",targets:[benchmarkTarget]},factPhase:"acquisition",metrics:report.samples.map(s=>s.metrics).filter(Boolean)});
      }});
    }catch(e){setError(e?.message||String(e));}
    finally{abortRef.current=null;setBusy(false);}
  };
  const applyActorReview = async () => {
    if (generationBlocked || busy || applying || reviewDirty || reviewSaving || !actorReview || Object.keys(actorReview.checkpoint.authorReviewsByPolity||{}).length || v2Checkpoint || staleV2Checkpoint) return;
    setApplying(true); setError("");
    try {
      const freshDetails = await loadScenarioDetails(details.scenario.id);
      assertFreshGenerationCanon(freshDetails);
      const {loadPoliticalWorldV2Checkpoint} = await import("../AI/politicalWorldV2/storage.js");
      if (await loadPoliticalWorldV2Checkpoint(details.scenario.id)) throw new Error("Saved Political World progress belongs to earlier scenario canon. Export or explicitly discard the checkpoint before starting a new run.");
      const tags = await downloadScenarioJsonAsset(details.scenario.id, "tags");
      const {applyPoliticalActorReview} = await import("../AI/politicalWorldV2/actorReview.js");
      const politicalActors = applyPoliticalActorReview({review:actorReview, freshDetails, polityKey:actorReview.report.ready[0], countryTags:tags});
      const saved = await saveScenario(details.scenario.id, {worldPatch:{politicalActors}});
      onDetailsChange?.(saved); setActorReview(null); setProgress("Political World saved.");
    } catch (e) { setError(e?.message || String(e)); }
    finally {setApplying(false);}
  };

  const generatePoliticalWorld = async ({ retryDeferred = false } = {}) => {
    if (generationBlocked || !inputs || busy || applying || staleV2Checkpoint) return;
    if (!inputs.scenarioDate) {
      setError("Save a valid scenario start date before generating the Political World.");
      return;
    }
    if (dateMismatch) {
      setError("The Scenario Editor date has unsaved changes. Save the scenario first so Political World generation uses the saved start date.");
      return;
    }
    if (formState?.canonContextTouched) {
      setError("Save the World tab first. Political World generation only uses saved scenario data, never unsaved editor choices.");
      return;
    }

    setBusy(true);
    setWorkspace("generation"); setRunKind("political-world-v2");
    setLivePhase("preparing");
    setError("");
    setLastApplied(null);
    setPipelineResult(null);
    setResult(null);
    setRows([]);
    setProgress(v2Checkpoint ? "Resuming Political World generation checkpoint…" : "Initializing Political World generation…");
    setProgressInfo(null);
    setV2Persistence(null);
    generationStartedAtRef.current = Date.now();
    const controller = new AbortController();
    abortRef.current = controller;
    const callsBefore = Number(v2Checkpoint?.modelCalls) || 0;
    setV2RunTiming({totalElapsedMs:v2Checkpoint?.generationTiming?.totalElapsedMs??0,lastRunElapsedMs:0,priorTimeUnknown:v2Checkpoint?.generationTiming?.priorTimeUnknown??callsBefore>0,sampledAt:generationStartedAtRef.current});
    try {
      // Always reload the saved scenario before v2 starts/resumes. Canon Context
      // is an authority boundary, so generation must never run against a stale
      // React/editor snapshot after the user has just saved universe/reference
      // settings.
      const freshDetails = await loadScenarioDetails(details?.scenario?.id);
      assertFreshGenerationCanon(freshDetails);
      const freshTags = await downloadScenarioJsonAsset(freshDetails?.scenario?.id || details?.scenario?.id, "tags");
      const freshInputs = buildScenarioPoliticalGenerationInputs(freshDetails, { mode, uniformDepth, maxBatchSize: 8, countryTags: freshTags });
      if (freshInputs.scenarioDate !== inputs.scenarioDate) {
        throw new Error(`Scenario start date changed from ${inputs.scenarioDate} to ${freshInputs.scenarioDate || "<blank>"}. Save/reload before generating Political World.`);
      }
      const editorCanonContext = normalizeCanonContext(formState?.canonContext || {});
      const savedCanon = readScenarioCanon(freshInputs.world || {});
      const editorActivePacks = activeReferencePackIds(editorCanonContext);
      const savedActivePacks = activeReferencePackIds(savedCanon.canonContext);
      if (editorActivePacks.length && (!savedCanon.initialized || editorActivePacks.some((id) => !savedActivePacks.includes(id)))) {
        throw new Error("Saved world context does not match the editor's active reference knowledge. Save the World tab once more, then retry Political World generation.");
      }

      const { generateOrResumePoliticalWorldV2 } = await import("../AI/politicalWorldV2/pipeline.js");
      const next = await generateOrResumePoliticalWorldV2({
        scenarioId: freshDetails?.scenario?.id || details?.scenario?.id,
        inputs: freshInputs,
        qualityMode: "canonical", actorEvidencePolicy:v2Checkpoint?.actorEvidencePolicy??mainEvidencePolicy,
        maxModelCalls: Math.max(1, Math.trunc(Number(v2CallBudget) || 20)),
        allowEntityExpansion: allowRosterExpansion,
        retryDeferred,
        signal: controller.signal,
        onPhase:setLivePhase,
        onProgress: ({ checkpoint, summary, quality, runningJob, persistence }) => {
          setV2Persistence(persistence || null);
          setV2Checkpoint(checkpoint);
          if(checkpoint.generationTiming)setV2RunTiming({...checkpoint.generationTiming,sampledAt:Date.now()});
          const type = clean(runningJob?.type);
          const labels = {
            "institution-discovery": "Discovering institutions…",
            "political-actor": "Constructing Political Actors…",
            "governing-alignment": "Resolving governments and coalitions…",
            "institution-membership-resolution": "Resolving one uncovered institution's complete membership…",
            "agreement-resolution": "Resolving standing agreements…",
            "power-evidence": "Calibrating geopolitical power evidence…",
            "temporal-sentinel": "Checking exact-date political identity…",
            "historical-verification": "Adjudicating timeline-canon corrections…",
          };
          if (type) setProgress(labels[type] || `Running ${type}…`);
          const counts = quality?.counts || {};
          const totalPolities = Number(counts.polities) || polityCount;
          const verificationRequired = checkpoint?.historicalVerificationRequired === true;
          const verificationTargets = verificationRequired ? (Number(counts.verificationTargets) || 0) : 0;
          const canonicalTotal = totalPolities * 4 + verificationTargets;
          const canonicalResolved = (Number(counts.politicalActors) || 0)
            + (Number(counts.memberships) || 0)
            + (Number(counts.governingAlignment) || 0)
            + (Number(counts.powerEvidence) || 0)
            + (verificationRequired ? Math.min(verificationTargets, Number(counts.verified) || 0) : 0);
          setProgressInfo({
            v2: true,
            phase: type || "checkpoint",
            failedJobs: Number(summary?.failed) || 0,
            pendingJobs: (Number(summary?.pending) || 0) + (Number(summary?.running) || 0),
            estimatedCallsRemaining: Number(summary?.estimatedCallsRemaining) || 0,
            totalPolities,
            resolvedPolities: Number(counts.politicalActors) || 0,
            memberships: Number(counts.memberships) || 0,
            membershipInstitutionsResolved: Number(counts.membershipInstitutionsResolved) || 0,
            membershipInstitutionsTotal: Number(counts.membershipInstitutionsTotal) || 0,
            governingAlignment: Number(counts.governingAlignment) || 0,
            powerEvidence: Number(counts.powerEvidence) || 0,
            verified: Number(counts.verified) || 0,
            verificationTargets,
            verificationRequired,
            canonicalResolved,
            canonicalTotal,
            canonicalPercent: canonicalTotal
              ? (quality?.canonicalReady === true ? 100 : Math.min(99, Math.round((canonicalResolved / canonicalTotal) * 100)))
              : 0,
            acceptedTotal: Number(counts.politicalActors) || 0,
            failedTotal: Number(summary?.failed) || 0,
            modelCalls: Number(checkpoint?.modelCalls) || 0,
            totalModelCallCeiling: Number(checkpoint?.totalModelCallCeiling) || 0,
            unresolvedCount: Array.isArray(quality?.unresolved) ? quality.unresolved.length : 0,
            sampleError: quality?.blockingErrors?.[0]
              ? { polityKey: "", errors: [quality.blockingErrors[0]] }
              : checkpoint?.lastError
                ? { polityKey: "", errors: [checkpoint.lastError] }
                : null,
            elapsedMs: Math.max(0, Date.now() - generationStartedAtRef.current),
          });
        },
      });
      setV2Checkpoint(next);
      const sessionCalls = Math.max(0, (Number(next.modelCalls) || 0) - callsBefore);
      if (next.quality?.canonicalReady) {
        const counts = next.quality?.counts || {};
        const referenceSummary = Number(counts.referenceInstitutionsExpected) > 0
          ? ` Reference scope: ${counts.referenceInstitutionsMaterialized ?? 0}/${counts.referenceInstitutionsExpected ?? 0} expected institutions materialized.`
          : "";
        setProgress(`Political World ready. ${counts.politicalActors ?? 0} of ${counts.polities ?? polityCount} polities completed.${referenceSummary} ${sessionCalls} AI request${sessionCalls === 1 ? "" : "s"} used this run. Review the summary, then apply it to the scenario.`);
      } else if (next.status === "paused" && next.pauseReason === "model-call-budget") {
        setProgress(`Generation paused after ${sessionCalls} AI request${sessionCalls === 1 ? "" : "s"}. Completed work is saved. Continue Generation when you're ready.`);
      } else if (next.status === "paused" && next.pauseReason === "total-model-call-budget") {
        setProgress(next.lastError || "Generation paused at the AI-request safety limit. Completed work is saved. Review the unfinished polities before continuing.");
      } else if (next.status === "paused" && next.pauseReason === "aborted") {
        setProgress("Generation paused. Completed work is saved.");
      } else if (next.status === "paused" && next.pauseReason === "bounded-unresolved") {
        const unresolvedPolities = [...new Set((Array.isArray(next.quality?.unresolved) ? next.quality.unresolved : []).map((entry) => clean(entry?.polityKey)).filter(Boolean))].length
          || Number(next.worklistSummary?.failed)
          || 0;
        setProgress(`Generation paused. ${unresolvedPolities} ${unresolvedPolities === 1 ? "polity needs" : "polities need"} another attempt. Completed work is saved. Continue Generation retries only unfinished polities.`);
      } else if (next.status === "paused" && ["provider-quota", "provider-rate-limit", "provider-unavailable", "provider-config", "task-error", "storage-unavailable"].includes(next.pauseReason)) {
        setProgress(next.lastError || "Generation paused because the current AI provider could not complete a step. Completed work is saved; continue after the provider issue is resolved.");
      } else {
        const unresolvedPolities = [...new Set((Array.isArray(next.quality?.unresolved) ? next.quality.unresolved : []).map((entry) => clean(entry?.polityKey)).filter(Boolean))].length;
        const blockers = next.quality?.blockingErrors?.length ?? 0;
        setProgress(blockers
          ? `Generation stopped because ${blockers} blocking error${blockers === 1 ? " needs" : "s need"} attention. Completed work is saved.`
          : `Generation paused with ${unresolvedPolities} ${unresolvedPolities === 1 ? "polity" : "polities"} unfinished. Completed work is saved.`);
      }
    } catch (nextError) {
      if (nextError?.name === "AbortError") setProgress("Political World generation paused. Completed work remains saved.");
      else setError(nextError?.message || String(nextError));
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };

  const applyPoliticalWorld = async () => {
    if (generationBlocked || !details?.scenario?.id || !applyReady || busy || applying) return;
    setApplying(true);
    setError("");
    try {
      const freshDetails = await loadScenarioDetails(details.scenario.id);
      assertFreshGenerationCanon(freshDetails);
      const freshDate = savedScenarioDate(freshDetails);

      if (runKind === "political-world-v2") {
        if (!v2Checkpoint) throw new Error("Political World generation checkpoint is missing.");
        if (freshDate !== v2Checkpoint.scenarioDate) {
          throw new Error(`Scenario start date changed from ${v2Checkpoint.scenarioDate} to ${freshDate || "<blank>"}. Start a fresh Political World generation for the new date.`);
        }
        const { applyPoliticalWorldV2Checkpoint, discardPoliticalWorldV2Checkpoint } = await import("../AI/politicalWorldV2/pipeline.js");
        const freshInputs = buildScenarioPoliticalGenerationInputs(freshDetails, { mode, uniformDepth, maxBatchSize: 8 });
        const world = applyPoliticalWorldV2Checkpoint({
          checkpoint: v2Checkpoint,
          freshWorld: freshDetails?.data?.world ?? {},
          freshRoundZeroContext: freshInputs.roundZeroContext || null,
          scenarioId: details.scenario.id,
          scenarioDate: freshDate,
        });
        const saved = await saveScenario(details.scenario.id, { world });
        await discardPoliticalWorldV2Checkpoint(details.scenario.id);
        onDetailsChange?.(saved);
        const counts = v2Checkpoint.quality?.counts || {};
        setProgress(`Political World added to scenario - ${counts.politicalActors ?? 0} polities, ${counts.institutions ?? 0} institutions, ${counts.agreements ?? 0} agreements.`);
        setV2Checkpoint(null);
        setProgressInfo(null);
        return;
      }

      if (freshDate !== pipelineResult.scenarioDate) {
        throw new Error(`Scenario start date changed from ${pipelineResult.scenarioDate} to ${freshDate || "<blank>"}. Regenerate the Political World.`);
      }
      const { applyPoliticalWorldPipeline } = await import("../AI/politicalWorldPipeline.js");
      const application = applyPoliticalWorldPipeline({
        world: freshDetails?.data?.world ?? {},
        result: pipelineResult,
        date: pipelineResult.scenarioDate,
      });
      const saved = await saveScenario(details.scenario.id, { world: application.world });
      onDetailsChange?.(saved);
      const politicalCount = application.applied?.politics?.length ?? 0;
      const alignmentCount = application.applied?.governingAlignment?.length ?? 0;
      const geopoliticalCount = application.applied?.geopolitics?.length ?? 0;
      setProgress(`Applied Political World atomically: ${politicalCount} political patch(es), ${alignmentCount} governing-alignment patch(es), ${geopoliticalCount} geopolitical operation(s).`);
      setPipelineResult(null);
      setProgressInfo(null);
    } catch (nextError) {
      setError(nextError?.message || String(nextError));
    } finally {
      setApplying(false);
    }
  };


  const downloadPoliticalWorldDiagnostic = async () => {
    if (!pipelineResult) return;
    setError("");
    try {
      const { buildPoliticalWorldPipelineDiagnostic } = await import("../AI/politicalWorldPipeline.js");
      const scenarioName = clean(details?.scenario?.name || details?.scenario?.id || "scenario");
      const diagnostic = buildPoliticalWorldPipelineDiagnostic({
        result: pipelineResult,
        world: inputs?.world ?? {},
        scenario: { id: clean(details?.scenario?.id), name: scenarioName },
      });
      downloadJsonFile(`political-world-${safeFileToken(scenarioName)}-${safeFileToken(pipelineResult.scenarioDate || scenarioDate)}.json`, diagnostic);
    } catch (nextError) {
      setError(`Could not build Political World diagnostic: ${nextError?.message || String(nextError)}`);
    }
  };

  const downloadPoliticalWorldV2Diagnostic = async () => {
    if (!v2Checkpoint) return;
    setError("");
    try {
      const { buildPoliticalWorldV2Diagnostic } = await import("../AI/politicalWorldV2/pipeline.js");
      const scenarioName = clean(details?.scenario?.name || details?.scenario?.id || "scenario");
      const diagnostic = buildPoliticalWorldV2Diagnostic({
        checkpoint: v2Checkpoint,
        scenario: { id: clean(details?.scenario?.id), name: scenarioName },
      });
      downloadJsonFile(`political-world-v2-${safeFileToken(scenarioName)}-${safeFileToken(v2Checkpoint.scenarioDate || scenarioDate)}.json`, diagnostic);
    } catch (nextError) {
      setError(`Could not build Political World generation diagnostic: ${nextError?.message || String(nextError)}`);
    }
  };

  // The diagnostic above holds counts only. This file holds the whole
  // checkpoint, staged work included, so unapplied work survives cleared site
  // data, a reinstall or a new machine; Restore Run Log reads it back.
  const exportPoliticalWorldV2Checkpoint = async () => {
    const checkpoint = v2Checkpoint || staleV2Checkpoint;
    if (!checkpoint) return;
    setError("");
    try {
      const { buildPoliticalWorldV2CheckpointFile } = await import("../AI/politicalWorldV2/checkpointFile.js");
      const scenarioName = clean(details?.scenario?.name || details?.scenario?.id || "scenario");
      const file = buildPoliticalWorldV2CheckpointFile({
        checkpoint,
        scenario: { id: clean(details?.scenario?.id), name: scenarioName },
      });
      downloadJsonFile(`political-world-checkpoint-${safeFileToken(scenarioName)}-${safeFileToken(checkpoint.scenarioDate || scenarioDate)}.json`, file);
    } catch (nextError) {
      setError(`Could not export the Political World checkpoint: ${nextError?.message || String(nextError)}`);
    }
  };

  // The two ways on from a run paused at its lifetime ceiling: allow a bounded
  // step of further calls (recorded in the checkpoint), or throw the checkpoint
  // away and start again.
  const allowMoreV2Calls = async () => {
    if (generationBlocked || !v2Checkpoint || busy || applying) return;
    setApplying(true);
    setError("");
    try {
      const { grantPoliticalWorldV2Calls } = await import("../AI/politicalWorldV2/pipeline.js");
      const next = await grantPoliticalWorldV2Calls(v2Checkpoint, {amount:v2GrantAmount});
      setV2Persistence(next.persistence||null);
      const amount = Number(next?.ceilingGrants?.at(-1)?.amount) || 0;
      setV2Checkpoint(next);
      setProgress(amount === 1
        ? "Allowed 1 more AI call. Resume Generation continues the saved work."
        : `Allowed ${amount} more AI calls. Resume Generation continues the saved work.`);
    } catch (nextError) {
      setError(nextError?.message || String(nextError));
    } finally {
      setApplying(false);
    }
  };

  const discardV2Checkpoint = async () => {
    const checkpoint = v2Checkpoint || staleV2Checkpoint;
    if (generationBlocked || !checkpoint || busy || applying) return;
    if (!discardArmed) {
      setDiscardArmed(true);
      return;
    }
    setDiscardArmed(false);
    setApplying(true);
    setError("");
    try {
      const { discardPoliticalWorldV2Checkpoint } = await import("../AI/politicalWorldV2/pipeline.js");
      await discardPoliticalWorldV2Checkpoint(checkpoint.scenarioId || details?.scenario?.id);
      setV2Checkpoint(null);
      setStaleV2Checkpoint(null);
      setProgressInfo(null);
      setV2Persistence(null);
      setProgress("Political World checkpoint discarded. Generate Political World starts a fresh run.");
    } catch (nextError) {
      setError(nextError?.message || String(nextError));
    } finally {
      setApplying(false);
    }
  };

  // The third way on: write the finished polities (and the institution layer,
  // once all of it is done) into the scenario now, and keep the checkpoint for
  // the rest.
  const applyCompleteV2Work = async () => {
    if (generationBlocked || !details?.scenario?.id || !v2Checkpoint || busy || applying) return;
    setApplying(true);
    setError("");
    try {
      const freshDetails = await loadScenarioDetails(details.scenario.id);
      assertFreshGenerationCanon(freshDetails);
      const freshDate = savedScenarioDate(freshDetails);
      if (freshDate !== v2Checkpoint.scenarioDate) {
        throw new Error(`Scenario start date changed from ${v2Checkpoint.scenarioDate} to ${freshDate || "<blank>"}. Resume from a fresh v2 checkpoint.`);
      }
      const { applyCompletePoliticalWorldV2Work, keepPoliticalWorldV2CheckpointAfterPartialApply } = await import("../AI/politicalWorldV2/pipeline.js");
      const freshInputs = buildScenarioPoliticalGenerationInputs(freshDetails, { mode, uniformDepth, maxBatchSize: 8 });
      const application = applyCompletePoliticalWorldV2Work({
        checkpoint: v2Checkpoint,
        freshWorld: freshDetails?.data?.world ?? {},
        freshRoundZeroContext: freshInputs.roundZeroContext || null,
        scenarioId: details.scenario.id,
        scenarioDate: freshDate,
        polities: freshInputs.polities,
      });
      const saved = await saveScenario(details.scenario.id, { world: application.world });
      // The checkpoint is re-keyed to the scenario exactly as saved, before the
      // panel reloads it, so it stays the one Resume continues.
      const savedDetails = saved?.data?.world ? saved : await loadScenarioDetails(details.scenario.id);
      const savedInputs = buildScenarioPoliticalGenerationInputs(savedDetails, { mode, uniformDepth, maxBatchSize: 8 });
      const kept = await keepPoliticalWorldV2CheckpointAfterPartialApply({
        checkpoint: v2Checkpoint,
        world: savedInputs.world,
        roundZeroContext: savedInputs.roundZeroContext || null,
        applied: application,
        relevanceByPolity: freshInputs.relevanceByPolity,
      });
      setV2Checkpoint(kept);
      onDetailsChange?.(saved);
      const count = application.polities.length;
      setProgress(application.institutions
        ? (count === 0
          ? "Applied the institutions and standing agreements to the scenario. No polity has passed every check yet, so every polity stays in this checkpoint for a later run."
          : count === 1
            ? "Applied 1 finished polity and the institutions and standing agreements to the scenario. The rest stay in this checkpoint for a later run."
            : `Applied ${count} finished polities and the institutions and standing agreements to the scenario. The rest stay in this checkpoint for a later run.`)
        : (count === 1
          ? "Applied 1 finished polity to the scenario. The other polities, the institutions and the standing agreements stay in this checkpoint for a later run."
          : `Applied ${count} finished polities to the scenario. The other polities, the institutions and the standing agreements stay in this checkpoint for a later run.`));
    } catch (nextError) {
      setError(nextError?.message || String(nextError));
    } finally {
      setApplying(false);
    }
  };


  const generate = async (testMode = false) => {
    const generationInputs = testMode ? testInputs : inputs;
    if (generationBlocked || !generationInputs || busy || applying) return;
    if (!generationInputs.scenarioDate) {
      setError("Save a valid scenario start date before generating political state.");
      return;
    }
    if (dateMismatch) {
      setError("The Scenario Editor date has unsaved changes. Save the scenario first so generation uses the saved scenario start date.");
      return;
    }

    setBusy(true);
    setPipelineResult(null);
    setRunKind(testMode ? "test-15" : mode);
    setError("");
    setLastApplied(null);
    setProgress("Planning missing political state…");
    setProgressInfo(null);
    progressPhaseRef.current = "generation";
    generationStartedAtRef.current = Date.now();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if (designer) assertFreshGenerationCanon(await loadScenarioDetails(details.scenario.id));
      const { generatePoliticalWorldProposals } = await import("../AI/politicalWorldGenerator.js");
      const allowEntityExpansionByPolity = allowRosterExpansion
        ? Object.fromEntries(Object.keys(generationInputs.politicalActors?.byPolity ?? {}).map((polityKey) => [polityKey, true]))
        : {};
      const nextResult = await generatePoliticalWorldProposals({
        ...generationInputs,
        allowEntityExpansionByPolity,
        maxAttempts: 2,
        signal: controller.signal,
        onBatch: ({
          phase = "generation", generationMode = "", verificationPass = "initial", batchIndex, totalBatches, attempt, maxAttempts, accepted, unresolved,
          resolvedPolities, totalPolities, acceptedTotal, failedTotal, verifiedTotal, correctedTotal, sampleError,
        }) => {
          if (progressPhaseRef.current !== phase) {
            progressPhaseRef.current = phase;
            generationStartedAtRef.current = Date.now();
          }
          setProgress(phase === "historical-verification"
            ? (verificationPass === "collision-recheck" ? "Re-checking conflicting officeholders…" : "Checking timeline canon…")
            : (generationMode === "quantitative-landscape-fast" ? "Backfilling quantitative political landscapes…" : "Generating Political World…"));
          setProgressInfo({
            phase,
            generationMode,
            verificationPass,
            batchIndex,
            totalBatches,
            attempt,
            maxAttempts,
            accepted: accepted.length,
            unresolved: unresolved.length,
            resolvedPolities,
            totalPolities,
            acceptedTotal,
            failedTotal,
            verifiedTotal,
            correctedTotal,
            sampleError,
            elapsedMs: Math.max(0, Date.now() - generationStartedAtRef.current),
          });
        },
      });
      const resultWithRun = { ...nextResult, uiRunKind: testMode ? "test-15" : mode };
      setResult(resultWithRun);
      setRows(buildRows(resultWithRun, { allowRosterExpansion, selectValid: !testMode }));
      setExpandedPolity(nextResult.proposals?.[0]?.item?.polityKey ?? "");
      if (!nextResult.plan?.items?.length) {
        setProgress("Political world is already complete for this generation mode. No AI call was needed.");
      } else {
        const verification = nextResult.historicalVerification;
        const verificationSummary = verification?.enabled
          ? ` Exact-date check: ${verification.confirmed} confirmed, ${verification.corrected} corrected, ${verification.failed} failed.`
          : "";
        setProgress(`${testMode ? "Test complete: " : ""}${nextResult.generatedPolities} valid proposal(s), ${nextResult.failedPolities} failed.${verificationSummary}`);
      }
    } catch (nextError) {
      if (nextError?.name === "AbortError") setProgress("Political generation cancelled.");
      else setError(nextError?.message || String(nextError));
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };


  const repairGoverningAlignment = async () => {
    if (generationBlocked || !inputs || busy || applying) return;
    if (!inputs.scenarioDate) {
      setError("Save a valid scenario start date before repairing governing alignment.");
      return;
    }
    if (dateMismatch) {
      setError("The Scenario Editor date has unsaved changes. Save the scenario first so governing alignment uses the saved scenario start date.");
      return;
    }

    setBusy(true);
    setPipelineResult(null);
    setRunKind("governing-alignment-repair");
    setError("");
    setLastApplied(null);
    setProgress("Planning missing governing-party / coalition references…");
    setProgressInfo(null);
    progressPhaseRef.current = "generation";
    generationStartedAtRef.current = Date.now();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if (designer) assertFreshGenerationCanon(await loadScenarioDetails(details.scenario.id));
      const { generatePoliticalGoverningAlignmentRepair } = await import("../AI/politicalGoverningAlignmentRepair.js");
      const nextResult = await generatePoliticalGoverningAlignmentRepair({
        ...inputs,
        maxAttempts: 2,
        signal: controller.signal,
        onBatch: ({
          phase = "generation", generationMode = "governing-alignment-fast", batchIndex, totalBatches, attempt, maxAttempts,
          accepted, unresolved, resolvedPolities, totalPolities, acceptedTotal, failedTotal, sampleError,
        }) => {
          if (progressPhaseRef.current !== phase) {
            progressPhaseRef.current = phase;
            generationStartedAtRef.current = Date.now();
          }
          setProgress("Repairing governing-party / coalition alignment…");
          setProgressInfo({
            phase,
            generationMode,
            batchIndex,
            totalBatches,
            attempt,
            maxAttempts,
            accepted: accepted.length,
            unresolved: unresolved.length,
            resolvedPolities,
            totalPolities,
            acceptedTotal,
            failedTotal,
            sampleError,
            elapsedMs: Math.max(0, Date.now() - generationStartedAtRef.current),
          });
        },
      });
      const resultWithRun = { ...nextResult, uiRunKind: "governing-alignment-repair" };
      setResult(resultWithRun);
      setRows(buildRows(resultWithRun, { allowRosterExpansion: false, selectValid: true }));
      setExpandedPolity(nextResult.proposals?.[0]?.item?.polityKey ?? "");
      const nonPartisan = nextResult.governingAlignmentRepair?.nonPartisan?.length ?? 0;
      if (!nextResult.plan?.items?.length) {
        setProgress("Governing alignment is already present for every repairable party-based government. No AI call was needed.");
      } else {
        setProgress(`Governing alignment repair complete: ${nextResult.generatedPolities} valid patch(es), ${nonPartisan} genuinely non-partisan/partyless government(s), ${nextResult.failedPolities} failed. Temporal verifier: 0 calls.`);
      }
    } catch (nextError) {
      if (nextError?.name === "AbortError") setProgress("Governing alignment repair cancelled.");
      else setError(nextError?.message || String(nextError));
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };


  const recheckHistory = async () => {
    if (generationBlocked || !details?.scenario?.id || !result || busy || applying) return;
    if (dateMismatch) {
      setError("The Scenario Editor date has unsaved changes. Save the scenario before re-checking timeline canon.");
      return;
    }

    setBusy(true);
    setError("");
    setLastApplied(null);
    setProgress("Re-checking timeline canon only…");
    setProgressInfo(null);
    progressPhaseRef.current = "historical-verification";
    generationStartedAtRef.current = Date.now();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const freshDetails = await loadScenarioDetails(details.scenario.id);
      assertFreshGenerationCanon(freshDetails);
      const freshInputs = buildScenarioPoliticalGenerationInputs(freshDetails, { mode, uniformDepth, maxBatchSize: 8 });
      if (freshInputs.scenarioDate !== result.scenarioDate) {
        throw new Error(`Scenario start date changed from ${result.scenarioDate} to ${freshInputs.scenarioDate || "<blank>"}. Generate political proposals again for the new canonical date.`);
      }
      const { reverifyPoliticalWorldProposals } = await import("../AI/politicalWorldGenerator.js");
      const allowEntityExpansionByPolity = allowRosterExpansion
        ? Object.fromEntries(Object.keys(freshInputs.politicalActors?.byPolity ?? {}).map((polityKey) => [polityKey, true]))
        : {};
      const previousRows = new Map(rows.map((row) => [row.polityKey, row]));
      const nextResult = await reverifyPoliticalWorldProposals({
        result,
        scenarioDate: freshInputs.scenarioDate,
        historyAuthority: freshInputs.historyAuthority || null,
        politicalActors: freshInputs.politicalActors,
        scenarioContext: freshInputs.scenarioContext,
        contextByPolity: freshInputs.contextByPolity,
        allowEntityExpansionByPolity,
        signal: controller.signal,
        onBatch: ({
          phase = "historical-verification", verificationPass = "initial", batchIndex, totalBatches, attempt, maxAttempts, accepted, unresolved,
          resolvedPolities, totalPolities, acceptedTotal, failedTotal, verifiedTotal, correctedTotal, sampleError,
        }) => {
          setProgress(verificationPass === "collision-recheck"
            ? "Re-checking conflicting officeholders…"
            : "Re-checking timeline canon only…");
          setProgressInfo({
            phase,
            verificationPass,
            batchIndex,
            totalBatches,
            attempt,
            maxAttempts,
            accepted: accepted.length,
            unresolved: unresolved.length,
            resolvedPolities,
            totalPolities,
            acceptedTotal,
            failedTotal,
            verifiedTotal,
            correctedTotal,
            sampleError,
            elapsedMs: Math.max(0, Date.now() - generationStartedAtRef.current),
          });
        },
      });
      const baseRunKind = clean(result.uiRunKind || runKind).replace(/-history-recheck$/, "");
      const resultWithRun = { ...nextResult, uiRunKind: `${baseRunKind}-history-recheck` };
      const nextRows = buildRows(resultWithRun, { allowRosterExpansion, selectValid: false }).map((row) => {
        const previous = previousRows.get(row.polityKey);
        if (!previous || row.status !== "valid") return row;
        return {
          ...row,
          selected: previous.selected === true,
          allowEntityExpansion: previous.allowEntityExpansion === true,
        };
      });
      setResult(resultWithRun);
      setRows(nextRows);
      setExpandedPolity((current) => nextRows.some((row) => row.polityKey === current) ? current : (nextRows[0]?.polityKey ?? ""));
      const verification = nextResult.historicalVerification;
      const collision = verification?.collisionRechecks;
      const collisionSummary = collision?.groups
        ? ` Collision review: ${collision.groups} group(s), ${collision.resolvedPolities?.length ?? 0} polity/polities resolved, ${collision.failedPolities?.length ?? 0} failed closed.`
        : "";
      setProgress(`Historical re-check complete without regenerating politics: ${verification?.confirmed ?? 0} confirmed, ${verification?.corrected ?? 0} corrected, ${verification?.failed ?? 0} failed.${collisionSummary}`);
      setRunKind(resultWithRun.uiRunKind);
    } catch (nextError) {
      if (nextError?.name === "AbortError") setProgress("Historical re-check cancelled.");
      else setError(nextError?.message || String(nextError));
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };

  const restoreRunLog = async (event) => {
    const file = event?.target?.files?.[0];
    if (generationBlocked || !file || busy || applying || staleV2Checkpoint) return;
    setApplying(true);
    setError("");
    setLastApplied(null);
    try {
      const diagnostic = JSON.parse(await file.text());
      if (diagnostic?.kind === "political-world-v2-checkpoint") {
        const [{ restorePoliticalWorldV2CheckpointFile }, { savePoliticalWorldV2Checkpoint }] = await Promise.all([
          import("../AI/politicalWorldV2/checkpointFile.js"),
          import("../AI/politicalWorldV2/storage.js"),
        ]);
        // Checked against the saved scenario, exactly as a Resume would run.
        const freshDetails = await loadScenarioDetails(details?.scenario?.id);
      assertFreshGenerationCanon(freshDetails);
        const freshInputs = buildScenarioPoliticalGenerationInputs(freshDetails, { mode, uniformDepth, maxBatchSize: 8 });
        const restoredCheckpoint = restorePoliticalWorldV2CheckpointFile(diagnostic, {
          scenarioId: details?.scenario?.id,
          inputs: freshInputs,
        });
        if ((Number(v2Checkpoint?.modelCalls) || 0) > (Number(restoredCheckpoint.modelCalls) || 0)) {
          throw new Error("This scenario already has a saved Political World checkpoint with more work in it than this file. Resume or apply that one instead.");
        }
        const saved = await savePoliticalWorldV2Checkpoint(restoredCheckpoint);
        const calls = Number(saved?.modelCalls) || 0;
        setV2Checkpoint(saved);
        setPipelineResult(null);
        setResult(null);
        setRows([]);
        setRunKind("political-world-v2");
        setExpandedPolity("");
        setProgressInfo(null);
        setProgress(calls === 1
          ? "Restored the Political World checkpoint without any AI calls. It holds 1 AI call of work. Resume continues it, and Apply to Scenario writes it once its quality checks pass."
          : `Restored the Political World checkpoint without any AI calls. It holds ${calls} AI calls of work. Resume continues it, and Apply to Scenario writes it once its quality checks pass.`);
      } else if (diagnostic?.kind === "political-world-pipeline-diagnostic") {
        const restoredPipeline = restorePipelineResultFromDiagnostic(diagnostic, {
          scenarioId: details?.scenario?.id,
          scenarioDate,
        });
        setPipelineResult(restoredPipeline);
        setResult(null);
        setRows([]);
        setRunKind("political-world-unified");
        setExpandedPolity("");
        setProgressInfo(null);
        setProgress(`Restored combined Political World review without any AI calls: ${restoredPipeline.politics?.generatedPolities ?? 0} Political Actors and ${restoredPipeline.governingAlignment?.generatedPolities ?? 0} governing-alignment patches preserved.`);
      } else {
        const restored = restoreResultFromDiagnostic(diagnostic, {
          scenarioId: details?.scenario?.id,
          scenarioDate,
        });
        const restoredRunKind = clean(restored.uiRunKind || "balanced");
        const restoredRows = buildRows(restored, {
          allowRosterExpansion,
          selectValid: !restoredRunKind.startsWith("test-15"),
        });
        setPipelineResult(null);
        setResult(restored);
        setRows(restoredRows);
        setRunKind(restoredRunKind);
        setExpandedPolity(restoredRows.find((row) => row.status === "valid")?.polityKey ?? "");
        setProgressInfo(null);
        setProgress(`Restored Political World review from run log without any AI calls: ${restored.generatedPolities} accepted, ${restored.failedPolities} failed.`);
      }
    } catch (nextError) {
      setError(`Could not restore Political World run log: ${nextError?.message || String(nextError)}`);
    } finally {
      setApplying(false);
      if (event?.target) event.target.value = "";
    }
  };

  const downloadRunLog = () => {
    if (!result) return;
    const scenarioName = clean(details?.scenario?.name || details?.scenario?.id || "scenario");
    const log = {
      schemaVersion: 1,
      kind: "political-world-generation-diagnostic",
      scenario: {
        id: clean(details?.scenario?.id),
        name: scenarioName,
        scenarioDate: result.scenarioDate || scenarioDate,
      },
      run: {
        mode: result.uiRunKind || runKind,
        generatedAt: result.generatedAt,
        plannedPolities: result.plan?.items?.length ?? 0,
        accepted: result.generatedPolities ?? 0,
        failed: result.failedPolities ?? 0,
      },
      batches: result.batches ?? [],
      warnings: result.warnings ?? [],
      failures: result.failures ?? [],
      acceptedProposals: (result.proposals ?? []).map((entry) => ({
        polityKey: entry.item?.polityKey,
        depth: entry.item?.depth,
        needs: entry.item?.needs,
        proposal: entry.proposal,
        historicalVerification: entry.historicalVerification ?? null,
        appliedPathsPreview: entry.validation?.appliedPaths ?? [],
      })),
      diagnostics: result.diagnostics ?? [],
      historicalVerification: result.historicalVerification ?? null,
    };
    downloadJsonFile(`political-generation-${safeFileToken(scenarioName)}-${safeFileToken(result.scenarioDate || scenarioDate)}-${safeFileToken(result.uiRunKind || runKind)}.json`, log);
  };

  const cancel = () => abortRef.current?.abort();

  const applySelected = async () => {
    if (generationBlocked || !details?.scenario?.id || !result || !selectedCount || busy || applying) return;
    setApplying(true);
    setError("");
    try {
      const reviews = [];
      const parseErrors = [];
      for (const row of rows) {
        if (row.status !== "valid" || !row.selected) continue;
        let actorPatch;
        try {
          actorPatch = JSON.parse(row.actorPatchText);
        } catch (parseError) {
          parseErrors.push({ polityKey: row.polityKey, message: parseError.message });
          continue;
        }
        reviews.push({
          selected: true,
          proposal: row.proposal,
          actorPatch,
          allowEntityExpansion: row.allowEntityExpansion === true,
          fillEmptyGovernmentPartyRefs: row.needs.includes("governing_alignment"),
        });
      }
      if (parseErrors.length) {
        for (const entry of parseErrors) updateRow(entry.polityKey, { sourceErrors: [`Edited actorPatch is not valid JSON: ${entry.message}`] });
        throw new Error("Fix invalid JSON in the selected political proposals before applying.");
      }

      // Re-read immediately before persistence. Generation can take minutes and the
      // Scenario Editor may have been saved by another action meanwhile; applying a
      // stale world snapshot would silently roll those changes back.
      const freshDetails = await loadScenarioDetails(details.scenario.id);
      assertFreshGenerationCanon(freshDetails);
      const freshDate = savedScenarioDate(freshDetails);
      if (freshDate !== result.scenarioDate) {
        throw new Error(`Scenario start date changed from ${result.scenarioDate} to ${freshDate || "<blank>"}. Regenerate political proposals for the new canonical date.`);
      }
      const freshWorld = freshDetails?.data?.world ?? {};
      const application = applyReviewedPoliticalGeneration({
        politicalActors: freshWorld.politicalActors,
        scenarioDate: result.scenarioDate,
        reviews,
      });
      if (!application.ok) {
        for (const entry of application.errors) updateRow(entry.polityKey, { sourceErrors: entry.errors });
        throw new Error("One or more reviewed political proposals no longer validate against current scenario canon. Nothing was applied.");
      }
      if (!application.applied.length) {
        setProgress("Selected proposals no longer fill missing fields; scenario canon was left unchanged.");
        return;
      }

      const saved = await saveScenario(details.scenario.id, {
        world: {
          ...freshWorld,
          politicalActors: application.politicalActors,
        },
      });
      onDetailsChange?.(saved);
      setLastApplied(application.applied);
      setProgress(`Applied political state to ${application.applied.length} polity/polities.`);
      setResult(null);
      setRows([]);
      setExpandedPolity("");
    } catch (nextError) {
      setError(nextError?.message || String(nextError));
    } finally {
      setApplying(false);
    }
  };

  const statusHeader=(<><div style={{ alignItems: "flex-start", display: "flex", gap: "0.75rem", justifyContent: "space-between" }}>
        <div>
          <div style={{ fontSize: "1rem", fontWeight: 800 }}>Political World</div>
          <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.78rem", lineHeight: 1.55, marginTop: "0.3rem" }}>
            Give this scenario governments, Political Actors, domestic politics, institutions context and its starting geopolitical state. Generation is staged for review and does not change the scenario until you apply it.
          </div>
        </div>
        <span style={{ background: politicalWorldTone.background, border: `1px solid ${politicalWorldTone.border}`, borderRadius: "999px", color: politicalWorldTone.color, flex: "0 0 auto", fontSize: "0.68rem", fontWeight: 800, padding: "0.35rem 0.6rem" }}>
          {politicalWorldStatus}
        </span>
      </div>

      <div style={{ background: politicalWorldTone.background, border: `1px solid ${politicalWorldTone.border}`, borderRadius: 12, color: politicalWorldTone.color, fontSize: "0.72rem", lineHeight: 1.5, marginTop: "0.75rem", padding: "0.65rem 0.7rem" }}>
        {politicalWorldAbsent
          ? "This scenario has no Political World yet. Politics-related systems will remain unavailable until you generate, review and apply one."
          : politicalWorldSparse
            ? `This scenario already has ${actorCount} Political Actor${actorCount === 1 ? "" : "s"}, but coverage is incomplete. Generation can fill the missing political world without replacing authored state.`
            : `This scenario already has a Political World with ${actorCount} Political Actor${actorCount === 1 ? "" : "s"}. You can regenerate missing pieces or use the repair tools below when needed.`}
      </div></>);
  const scenarioMetrics=(<><div style={{ display: "grid", gap: "0.55rem", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", marginTop: "0.85rem" }}>
        <div style={{ background: "var(--oh-grey-raised)", borderRadius: 12, padding: "0.65rem" }}>
          <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.65rem", textTransform: "uppercase" }}>Start date</div>
          <div style={{ fontSize: "0.82rem", fontWeight: 700, marginTop: "0.15rem" }}>{scenarioDate || "Not set"}</div>
        </div>
        <div style={{ background: "var(--oh-grey-raised)", borderRadius: 12, padding: "0.65rem" }}>
          <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.65rem", textTransform: "uppercase" }}>Polities</div>
          <div style={{ fontSize: "0.82rem", fontWeight: 700, marginTop: "0.15rem" }}>{polityCount}</div>
        </div>
        <div style={{ background: "var(--oh-grey-raised)", borderRadius: 12, padding: "0.65rem" }}>
          <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.65rem", textTransform: "uppercase" }}>Political actors</div>
          <div style={{ fontSize: "0.82rem", fontWeight: 700, marginTop: "0.15rem" }}>{actorCount}</div>
        </div>
      </div></>);
  const runActions=(<><div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.55rem", marginTop: "0.85rem" }}>
        {!v2Ready && (!designer||!busy) && (
          <button disabled={generationBlocked || busy || applying || dateMismatch || Boolean(staleV2Checkpoint)} onClick={() => generatePoliticalWorld({ retryDeferred: v2NeedsRetry })} style={{ ...buttonStyle, background: "var(--oh-grey-raised)", borderColor: "var(--oh-grey-border-strong)", minWidth: "11.5rem", opacity: busy || applying || dateMismatch ? 0.55 : 1 }} type="button">
            {busy && runKind === "political-world-v2" ? "Building Political World…" : (v2Checkpoint ? "Continue Generation" : "Generate Political World")}
          </button>
        )}
        <button hidden={designer&&(busy||!applyReady)} disabled={generationBlocked || !applyReady || busy || applying || dateMismatch} onClick={applyPoliticalWorld} style={{ ...buttonStyle, background: "rgba(34,197,94,0.22)", borderColor: "rgba(74,222,128,0.34)", minWidth: "10.5rem", opacity: !applyReady || busy || applying || dateMismatch ? 0.5 : 1 }} type="button">
          {applying ? "Applying to Scenario…" : "Apply to Scenario"}
        </button>
        {busy && <button onClick={cancel} style={{ ...buttonStyle, background: "rgba(127,29,29,0.3)" }} type="button">Pause</button>}
      </div>
      <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.7rem", lineHeight: 1.5, marginTop: "0.45rem" }}>
        {designer && generationBlocked
          ? uiString("Generation on hold")
          : busy && runKind === "political-world-v2"
          ? "Progress is saved as you go. You can pause and continue later."
          : v2NeedsRetry
            ? `${v2RetryPolityCount} ${v2RetryPolityCount === 1 ? "polity needs" : "polities need"} another attempt. Completed work is saved. Continue Generation retries only unfinished polities. You can close the editor and continue later.`
            : v2Ready
              ? "Generation is complete. Review the summary below, then apply it to the scenario."
              : v2Checkpoint
                ? "Completed work is saved. Continue Generation picks up unfinished work only. You can close the editor and come back later."
                : "V3 generation saves missing-only political facts as it goes. Historical review is model-based, not independent source verification. Nothing is written to the scenario until Apply to Scenario succeeds."}
      </div></>);
  const budgetField=(<>
          <label style={{ alignItems: "center", color: "var(--oh-grey-muted)", display: "inline-flex", fontSize: "0.68rem", gap: "0.35rem" }}>
            Maximum AI requests this run
            <input
              disabled={busy || applying}
              max="200"
              min="1"
              onChange={(event) => setV2CallBudget(Math.max(1, Math.trunc(Number(event.target.value) || 1)))}
              style={{ ...selectStyle, minHeight: "2.1rem", width: "4.8rem" }}
              type="number"
              value={v2CallBudget}
            />
          </label>
  </>);
  const legacyModeField=(<>
          <label style={{ alignItems: "center", color: "var(--oh-grey-muted)", display: "inline-flex", fontSize: "0.68rem", gap: "0.35rem" }}>
            Generation mode
            <select disabled={busy || applying || Boolean(v2Checkpoint)} onChange={(event) => setMode(event.target.value)} style={selectStyle} value={mode}>
              {MODE_OPTIONS.map((option) => <option key={option.id} style={{ ...authoringOptionStyle }} value={option.id}>{option.label}</option>)}
            </select>
          </label>
  </>);
  const uniformField=(<>
          {mode === POLITICAL_WORLD_GENERATION_MODES.UNIFORM && (
            <label style={{ alignItems: "center", color: "var(--oh-grey-muted)", display: "inline-flex", fontSize: "0.68rem", gap: "0.35rem" }}>
              Detail for every active polity
              <select disabled={busy || applying || Boolean(v2Checkpoint)} onChange={(event) => setUniformDepth(event.target.value)} style={selectStyle} value={uniformDepth}>
                {UNIFORM_DEPTH_OPTIONS.map((option) => <option key={option.value} style={{ ...authoringOptionStyle }} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          )}
  </>);
  const repairActions=(<>
          <button disabled={generationBlocked || busy || applying || dateMismatch} onClick={() => generate(false)} style={{ ...buttonStyle, opacity: busy || applying || dateMismatch ? 0.55 : 1 }} type="button">Generate Missing Politics (legacy)</button>
          <button disabled={generationBlocked || busy || applying || dateMismatch} onClick={repairGoverningAlignment} style={{ ...buttonStyle, opacity: busy || applying || dateMismatch ? 0.55 : 1 }} type="button">Repair Governing Alignment</button>
          <button disabled={generationBlocked || busy || applying || dateMismatch} onClick={() => generate(true)} style={{ ...buttonStyle, opacity: busy || applying || dateMismatch ? 0.55 : 1 }} type="button">Test 15 Polities (legacy)</button>
          <input accept={acceptFor("application/json,.json")} onChange={restoreRunLog} ref={restoreRunLogInputRef} style={{ display: "none" }} type="file" />
          <button disabled={generationBlocked || busy || applying || dateMismatch || Boolean(staleV2Checkpoint)} onClick={() => restoreRunLogInputRef.current?.click()} style={{ ...buttonStyle, opacity: busy || applying || dateMismatch ? 0.55 : 1 }} type="button">Restore Run Log</button>
          {result && !busy && runKind !== "governing-alignment-repair" && runKind !== "political-world-unified" && <button disabled={generationBlocked || applying || dateMismatch} onClick={recheckHistory} style={buttonStyle} type="button">Re-check Timeline Canon</button>}
          {result && !busy && runKind !== "political-world-unified" && <button onClick={downloadRunLog} style={buttonStyle} type="button">Download Run Log</button>}
          {v2NeedsRetry && <span style={{ color: "var(--oh-grey-muted)", fontSize: "0.66rem" }}>Use Continue Generation above to retry unfinished polities.</span>}
          {v2Checkpoint && <button onClick={downloadPoliticalWorldV2Diagnostic} style={buttonStyle} type="button">Download Generation Diagnostic</button>}
          {v2Checkpoint && <button disabled={busy||applying} onClick={exportPoliticalWorldV2Checkpoint} style={{ ...buttonStyle, opacity: busy ? 0.55 : 1 }} type="button">Export Checkpoint</button>}
  </>);
  const modeGuidance=(<>
        <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.66rem", lineHeight: 1.45, marginTop: "0.35rem" }}>
          Generation mode applies to Generate Political World and to Generate Missing Politics.
        </div>
        {mode === POLITICAL_WORLD_GENERATION_MODES.UNIFORM && (
          <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.66rem", lineHeight: 1.5, marginTop: "0.35rem" }}>
            Full detail for every active polity can require many more AI calls and may reach the generation safety ceiling. This targets missing supported fields, not a guarantee of historical completeness.
          </div>
        )}
        {v2Checkpoint && (
          <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.66rem", marginTop: "0.35rem" }}>
            Generation depth is locked while this saved checkpoint exists. Continue or apply the saved work before starting with another depth.
          </div>
        )}
  </>);
  const repairGuidance=(<>
        <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.66rem", lineHeight: 1.45, marginTop: "0.5rem" }}>
          Repair Governing Alignment can only fill missing rulingPartyIds / coalitionPartyIds from party IDs that already exist and never runs the temporal verifier.
        </div>
  </>);
  const expansionField=(<>
        <label style={{ alignItems: "flex-start", color: "var(--oh-grey-muted)", display: "flex", fontSize: "0.68rem", gap: "0.45rem", lineHeight: 1.45, marginTop: "0.65rem" }}>
          <input checked={allowRosterExpansion} disabled={busy || applying} onChange={(event) => setAllowRosterExpansion(event.target.checked)} type="checkbox" />
          <span><strong>Allow roster expansion proposals.</strong> This also requests reconciliation of known unaccounted legislative seats in the main generation run. Unresolved seat allocations may require author review. Leave it off to preserve authored rosters.</span>
        </label>
  </>);
  const advancedSettings=(<details style={{ background: "var(--oh-grey-raised)", border: "1px solid var(--oh-grey-border)", borderRadius: 12, marginTop: "0.7rem", padding: "0.55rem 0.65rem" }}>
        <summary style={{ color: "var(--oh-grey-muted)", cursor: "pointer", fontSize: "0.72rem", fontWeight: 700 }}>Advanced generation settings & repair tools</summary>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem", marginTop: "0.65rem" }}>
          {budgetField}{legacyModeField}{uniformField}{repairActions}
        </div>
        <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.66rem", lineHeight: 1.45, marginTop: "0.5rem" }}>
          {MODE_OPTIONS.find((option) => option.id === mode)?.description}
        </div>
        {modeGuidance}{repairGuidance}{expansionField}
      </details>);
  const reviewContent=(<>{busy&&workspace!=="benchmark"&&runKind==="political-world-v2"&&<PoliticalGenerationActivity startedAt={generationStartedAtRef.current} phase={livePhase} progress={{calls:v2Checkpoint?.modelCalls,task:v2Checkpoint?.currentTask,counts:v2Checkpoint?.quality?.counts,metrics:v2Checkpoint?.modelCallMetrics,attempts:v2Checkpoint?.attempts,factPhase:v2Checkpoint?.factDraftsByPolity?.[v2Checkpoint?.currentTask?.targets?.[0]]?.phase}} budget={v2Checkpoint?.totalModelCallCeiling||v2CallBudget} timing={v2RunTiming}/>}{dateMismatch && (
        <div style={{ background: "rgba(245,158,11,0.11)", border: "1px solid rgba(245,158,11,0.28)", borderRadius: 12, color: "#fde68a", fontSize: "0.75rem", marginTop: "0.7rem", padding: "0.65rem" }}>
          Save the Scenario Editor first: the visible date ({unsavedDate}) differs from the saved date ({scenarioDate}). Political World generation always uses saved scenario data.
        </div>
      )}
      {busy && progressInfo?.v2 && (
        <div style={{ background: "var(--oh-grey-raised)", border: "1px solid var(--oh-grey-border)", borderRadius: 12, marginTop: "0.7rem", padding: "0.65rem" }}>
          <div style={{ alignItems: "center", display: "flex", fontSize: "0.7rem", gap: "0.6rem", justifyContent: "space-between" }}>
            <span style={{ color: "var(--oh-grey-text)", fontWeight: 700 }}>
              {progressReadyPolities} of {progressInfo.totalPolities ?? polityCount} polities ready
            </span>
            <span style={{ color: "var(--oh-grey-muted)" }}>
              <AiRequestsUsed calls={progressInfo.modelCalls ?? 0} ceiling={progressInfo.totalModelCallCeiling} />
            </span>
          </div>
          <div style={{ background: "var(--oh-grey-raised)", borderRadius: 999, height: 8, marginTop: "0.45rem", overflow: "hidden" }}>
            <div style={{ background: "var(--oh-ui-accent, var(--oh-grey-text))", borderRadius: 999, height: "100%", transition: "width 180ms ease", width: `${progressReadyPercent}%` }} />
          </div>
          <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.68rem", lineHeight: 1.5, marginTop: "0.45rem" }}>
            <LiveProgressCounts info={progressInfo} polityCount={polityCount} />
          </div>
        </div>
      )}
      {busy && progressTotal > 0 && !progressInfo?.v2 && (
        <div style={{ background: "var(--oh-grey-raised)", border: "1px solid var(--oh-grey-border)", borderRadius: 12, marginTop: "0.7rem", padding: "0.65rem" }}>
          <div style={{ alignItems: "center", display: "flex", fontSize: "0.7rem", gap: "0.6rem", justifyContent: "space-between" }}>
            <span style={{ color: "var(--oh-grey-text)", fontWeight: 700 }}>
              {progressResolved} / {progressTotal} polities resolved
            </span>
            <span style={{ color: "var(--oh-grey-muted)" }}>{progressPercent}%</span>
          </div>
          <div
            aria-valuemax={progressTotal}
            aria-valuemin={0}
            aria-valuenow={progressResolved}
            role="progressbar"
            style={{ background: "var(--oh-grey-raised)", borderRadius: 999, height: 8, marginTop: "0.45rem", overflow: "hidden" }}
          >
            <div style={{ background: "var(--oh-ui-accent, var(--oh-grey-text))", borderRadius: 999, height: "100%", transition: "width 180ms ease", width: `${progressPercent}%` }} />
          </div>
          <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.68rem", lineHeight: 1.5, marginTop: "0.45rem" }}>
            <BatchProgressDetails info={progressInfo} etaMs={progressEtaMs} />
          </div>
          {progressSampleError && (
            <div style={{ background: "rgba(127,29,29,0.13)", border: "1px solid rgba(248,113,113,0.18)", borderRadius: 10, color: "#fecaca", fontSize: "0.68rem", lineHeight: 1.45, marginTop: "0.5rem", padding: "0.5rem" }}>
              <strong>Current rejection{progressSampleError.polityKey ? ` — ${progressSampleError.polityKey}` : ""}</strong>
              {progressSampleError.errors.slice(0, 2).map((entry) => <div key={entry}>• {entry}</div>)}
            </div>
          )}
        </div>
      )}
      {progress && !(designer && !busy && runKind === "political-world-v2" && v2Checkpoint?.pauseReason === "model-call-budget" && progress.startsWith("Generation paused after ")) && <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.75rem", marginTop: "0.7rem" }}>{progress}</div>}
      {v2Persistence?.durable === false && (
        <div style={{ background: "rgba(245,158,11,0.11)", border: "1px solid rgba(245,158,11,0.28)", borderRadius: 12, color: "#fde68a", fontSize: "0.75rem", marginTop: "0.7rem", padding: "0.65rem" }}>
          This device did not save the latest Political World progress. Reloading now would lose the work done since the last save.
        </div>
      )}
      {error && <div style={{ background: "rgba(248,113,113,0.12)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 12, color: "#fecaca", fontSize: "0.75rem", marginTop: "0.7rem", padding: "0.65rem" }}>{error}</div>}
      {lastApplied?.length > 0 && (
        <div style={{ background: "rgba(34,197,94,0.1)", border: "1px solid rgba(34,197,94,0.24)", borderRadius: 12, color: "#bbf7d0", fontSize: "0.75rem", marginTop: "0.7rem", padding: "0.65rem" }}>
          Applied: {lastApplied.map((entry) => entry.polityKey).join(", ")}
        </div>
      )}

      {staleV2Checkpoint && !busy && <div role="alert" style={{border:"1px solid var(--oh-grey-border)",padding:"0.7rem",borderRadius:12,marginTop:"0.7rem"}}>
        <strong>Checkpoint needs review</strong><p>Saved Political World progress belongs to earlier scenario canon. Export or explicitly discard the checkpoint before starting a new run.</p>
        <button type="button" style={buttonStyle} onClick={exportPoliticalWorldV2Checkpoint}>Export Checkpoint</button> <button type="button" disabled={generationBlocked||applying} style={buttonStyle} onClick={discardV2Checkpoint}>{discardArmed?"Discard for good":"Discard checkpoint"}</button>
      </div>}
      {authorReview.length>0 && !busy && <details style={{border:"1px solid var(--oh-grey-border)",borderRadius:12,marginTop:"0.7rem",padding:"0.65rem",fontSize:"0.72rem"}}>
        <summary>{uiString("Saved political profiles to review ({{count}})",{count:authorReview.length})}</summary>
        <p>These are gaps in saved profiles, not proof of historical errors. Apply or export staged work before changing scenario canon.</p>
        {authorReview.map(row=><details key={row.key} style={{padding:"0.35rem 0",borderTop:"1px solid var(--oh-grey-border)"}}><summary><span data-no-translate>{row.key}</span> | {uiString("{{count}} generation needs",{count:row.needs.length})}</summary>
          {["unaccounted","overallocated"].includes(row.legislative.status)&&<p>{row.legislative.status==="overallocated"?uiString("{{recorded}}/{{capacity}} recorded seats exceed chamber capacity.",row.legislative):uiString("{{recorded}}/{{capacity}} seats recorded; {{unaccounted}} unaccounted.",row.legislative)}</p>}
          {row.representation.reason==="insufficient-generated-electoral-coverage"&&<p>{uiString("Named reliable support: {{percent}}%",{percent:row.representation.reliableNamedCoverage})}</p>}
          {row.electionReview&&<p>{row.electionReview==="legacy-unresolved"?uiString("Review legacy election text"):uiString("Election kind is unspecified")}</p>}
          {row.needs.length>0&&<p data-no-translate>{row.needs.join(", ")}</p>}
          {row.publicContext.map(target=><div key={target.collection+target.id} data-no-translate>{target.collection}[{target.id}]: {target.fields.join(", ")}</div>)}
          {row.responseProfiles.map(target=><div key={target.collection+target.id} data-no-translate>{target.collection}[{target.id}].politicalResponse</div>)}
          {onReviewPolity&&<button type="button" disabled={applying} style={buttonStyle} onClick={()=>onReviewPolity(row.key)}>Review</button>}
          {row.needs.length>0&&<button type="button" disabled={generationBlocked||applying||busy} style={buttonStyle} onClick={()=>runActorReview([row.key])}>Preview enrichment</button>}
        </details>)}
      </details>}
      {legislativeReview.length > 0 && !busy && runKind === "political-world-v2" && (
        <details style={{ color: "var(--oh-grey-text)", border: "1px solid var(--oh-grey-border)", borderRadius: 12, marginTop: "0.7rem", padding: "0.65rem", fontSize: "0.72rem" }}>
          <summary>{uiString("Legislative seat review ({{count}})", { count: legislativeReview.length })}</summary>
          <p>Unaccounted seats are not necessarily vacant. Existing allocations are preserved.</p>
          {legislativeReview.map(row => <div key={row.polityKey}><span data-no-translate>{row.polityKey}: </span>{row.status === "overallocated" ? uiString("{{recorded}}/{{capacity}} recorded seats exceed chamber capacity.", row) : uiString("{{recorded}}/{{capacity}} seats recorded; {{unaccounted}} unaccounted.", row)}</div>)}
        </details>
      )}
      {v2Checkpoint && !busy && runKind === "political-world-v2" && (
        <div style={{ background: v2Ready ? "rgba(34,197,94,0.08)" : "rgba(255,255,255,0.035)", border: `1px solid ${v2Ready ? "rgba(74,222,128,0.24)" : "var(--oh-grey-border)"}`, borderRadius: 12, marginTop: "0.8rem", padding: "0.75rem" }}>
          <div style={{ alignItems: "center", display: "flex", gap: "0.6rem", justifyContent: "space-between" }}>
            <div style={{ color: v2Ready ? "#bbf7d0" : "var(--oh-grey-text)", fontSize: "0.78rem", fontWeight: 800 }}>
              {v2Ready ? "Political World ready" : (v2NeedsRetry ? "Generation paused" : "Generation progress saved")}
            </div>
            <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.66rem" }}>{v2Ready ? "ready" : (v2NeedsRetry ? "needs another attempt" : "saved")}</div>
          </div>
          {designer ? <div className="oh-generation-checkpoint-summary">
            <div className="oh-generation-checkpoint-facts">
              <div><small>Institutions</small><strong data-no-translate>{v2Counts.institutions ?? 0}</strong></div>
              <div><small>Agreements</small><strong data-no-translate>{v2Counts.agreements ?? 0}</strong></div>
              <div><small>AI requests</small><strong data-no-translate>{v2Checkpoint.modelCalls ?? 0}{v2Checkpoint.totalModelCallCeiling ? <span> / {v2Checkpoint.totalModelCallCeiling}</span> : null}</strong></div>
            </div>
            <CallsToFinish estimated={Number(v2Checkpoint.worklistSummary?.estimatedCallsRemaining) || 0} />
          </div> : <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.7rem", lineHeight: 1.55, marginTop: "0.3rem" }}>
            <CheckpointCounts checkpoint={v2Checkpoint} counts={v2Counts} ready={v2PolitiesReady} total={v2TotalPolities} needsRetry={v2NeedsRetry} retryCount={v2RetryPolityCount} unresolvedCount={v2UnresolvedPolityCount} />
          </div>}
          <div style={{marginTop:"0.5rem"}}><GenerationTiming timing={v2Checkpoint.generationTiming}/></div>
          {v2PartiallyApplied > 0 && (
            <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.7rem", marginTop: "0.3rem" }}>
              {v2PartiallyApplied === 1
                ? "1 finished polity from this checkpoint is already in the scenario."
                : `${v2PartiallyApplied} finished polities from this checkpoint are already in the scenario.`}
            </div>
          )}
          {v2Ready ? (
            <div style={{ color: "#bbf7d0", fontSize: "0.7rem", marginTop: "0.45rem" }}>Quality checks passed. The Political World is ready to apply to the scenario.</div>
          ) : (
            <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.68rem", lineHeight: 1.5, marginTop: "0.45rem" }}>
              {/* In an element of its own, so it is translated as the sentence it is. */}
              <span>{v2Checkpoint.pauseReason === "model-call-budget"
                ? "Generation paused at this run's AI-request limit. Completed work is saved. Continue Generation continues unfinished polities."
                : v2Checkpoint.pauseReason === "total-model-call-budget"
                  ? (v2Checkpoint.lastError || "Generation paused at the AI-request safety limit. Completed work is saved.")
                  : v2Checkpoint.pauseReason === "bounded-unresolved"
                    ? `${v2RetryPolityCount} ${v2RetryPolityCount === 1 ? "polity needs" : "polities need"} another attempt. Completed work is saved. Continue Generation retries only the unfinished polities.`
                    : ["provider-quota", "provider-rate-limit", "provider-unavailable", "provider-config", "task-error", "storage-unavailable"].includes(v2Checkpoint.pauseReason)
                      ? (v2Checkpoint.lastError || "Generation paused because the current AI provider could not complete a step. Completed work is saved; continue after the provider issue is resolved.")
                      : `${v2UnresolvedPolityCount} ${v2UnresolvedPolityCount === 1 ? "polity remains" : "polities remain"} unfinished. Completed work is saved.`}</span>
              {v2UnresolvedPolityKeys.length > 0 && (designer ? <details className="oh-generation-unfinished"><summary>{uiString("Still unfinished:")} <span data-no-translate>{v2UnresolvedPolityCount}</span></summary><ul>{v2UnresolvedPolityKeys.map(key=><li key={key} data-no-translate>{key}</li>)}</ul></details> : <div style={{ marginTop: "0.25rem" }}>Still unfinished: {v2UnresolvedPolityKeys.slice(0, 8).join(" · ")}{v2UnresolvedPolityKeys.length > 8 ? "…" : ""}</div>)}
              {v2Checkpoint.pauseReason === "total-model-call-budget" && (
                <>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginTop: "0.5rem" }}>
                    <label style={{display:"flex",alignItems:"center",gap:"0.4rem"}}><span>Additional AI calls</span><select style={buttonStyle} value={v2GrantAmount} disabled={generationBlocked||applying} onChange={event=>setV2GrantAmount(Number(event.target.value))}>{POLITICAL_WORLD_V2_CEILING_GRANT_OPTIONS.map(amount=><option key={amount} value={amount}>{amount}</option>)}</select></label>
                    <button disabled={generationBlocked || applying} onClick={allowMoreV2Calls} style={{ ...buttonStyle, opacity: applying ? 0.55 : 1 }} type="button">{uiString("Allow {{count}} more AI calls",{count:v2GrantAmount})}</button>
                    <button disabled={generationBlocked || applying || dateMismatch} onClick={applyCompleteV2Work} style={{ ...buttonStyle, opacity: applying || dateMismatch ? 0.55 : 1 }} type="button">{applying ? "Applying to Scenario…" : "Apply what is complete"}</button>
                    <button disabled={generationBlocked || applying} onClick={discardV2Checkpoint} style={{ ...buttonStyle, background: discardArmed ? "rgba(127,29,29,0.3)" : buttonStyle.background, opacity: applying ? 0.55 : 1 }} type="button">{discardArmed ? "Discard for good" : "Discard checkpoint"}</button>
                  </div>
                  <div style={{ marginTop: "0.4rem" }}>Apply what is complete writes only the polities that passed every check into the scenario, with the institutions and standing agreements once all of them are done. Everything else stays in this checkpoint for a later run.</div>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {pipelineResult && !busy && runKind === "political-world-unified" && (
        <div style={{ background: pipelineBlocked ? "rgba(127,29,29,0.12)" : "rgba(255,255,255,0.035)", border: `1px solid ${pipelineBlocked ? "rgba(248,113,113,0.28)" : "var(--oh-grey-border)"}`, borderRadius: 12, marginTop: "0.8rem", padding: "0.75rem" }}>
          <div style={{ color: pipelineBlocked ? "#fecaca" : "var(--oh-grey-text)", fontSize: "0.78rem", fontWeight: 800 }}>Political World review</div>
          <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.7rem", lineHeight: 1.55, marginTop: "0.3rem" }}>
            Political Actors: {pipelineResult.politics?.generatedPolities ?? 0} accepted / {pipelineResult.politics?.failedPolities ?? 0} failed
            {pipelineResult.governingAlignment ? ` · Governing alignment: ${pipelineResult.governingAlignment.generatedPolities ?? 0} patch(es), ${pipelineResult.governingAlignment.governingAlignmentRepair?.nonPartisan?.length ?? 0} non-partisan, ${pipelineResult.governingAlignment.failedPolities ?? 0} failed` : ""}
            {pipelineResult.geopolitics ? ` · Geopolitics: ${pipelineResult.geopolitics.records?.length ?? 0} profiles, ${pipelineResult.geopolitics.institutionCatalog?.length ?? 0} institutions, ${pipelineResult.geopolitics.powerCalibration?.length ?? 0} power inputs, ${pipelineResult.geopolitics.agreements?.length ?? 0} agreements, ${pipelineResult.geopolitics.modelCalls ?? 0} AI call(s)` : ""}
          </div>
          {!!pipelineResult.geopolitics?.institutionCatalog?.length && (
            <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.66rem", lineHeight: 1.5, marginTop: "0.35rem" }}>
              Catalog sample: {pipelineResult.geopolitics.institutionCatalog.slice(0, 10).map((entry) => `${entry.shortName || entry.name} [${entry.id}]`).join(" · ")}{pipelineResult.geopolitics.institutionCatalog.length > 10 ? " …" : ""}
            </div>
          )}
          {pipelineBlocked ? (
            <div style={{ background: "rgba(127,29,29,0.18)", border: "1px solid rgba(248,113,113,0.25)", borderRadius: 10, color: "#fecaca", fontSize: "0.68rem", lineHeight: 1.5, marginTop: "0.55rem", padding: "0.55rem" }}>
              <strong>Apply to Scenario is blocked.</strong>
              {pipelineResult.blockingErrors.slice(0, 8).map((entry) => <div key={entry}>• {entry}</div>)}
              <div style={{ marginTop: "0.3rem" }}>This older combined run cannot be finished. Generate Political World builds the Political World again and saves its progress as it goes.</div>
            </div>
          ) : (
            <div style={{ background: "rgba(34,197,94,0.09)", border: "1px solid rgba(74,222,128,0.2)", borderRadius: 10, color: "#bbf7d0", fontSize: "0.68rem", lineHeight: 1.5, marginTop: "0.55rem", padding: "0.55rem" }}>
              Preview ready. No scenario data has been written yet. Review this summary, then use Apply to Scenario above.
            </div>
          )}
          <button onClick={downloadPoliticalWorldDiagnostic} style={{ ...buttonStyle, background: "var(--oh-grey-raised)", marginTop: "0.55rem" }} type="button">Download Combined Diagnostic</button>
        </div>
      )}

      {rows.length > 0 && runKind !== "political-world-unified" && (
        <div style={{ marginTop: "0.95rem" }}>
          <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between", marginBottom: "0.6rem" }}>
            <input
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter polities…"
              style={{ ...selectStyle, flex: 1, minWidth: 0 }}
              value={filter}
            />
            <button disabled={generationBlocked || !selectedCount || applying} onClick={applySelected} style={{ ...buttonStyle, background: "rgba(34,197,94,0.18)", borderColor: "rgba(34,197,94,0.3)", opacity: !selectedCount || applying ? 0.5 : 1 }} type="button">
              {applying ? "Applying…" : `Apply Selected (${selectedCount})`}
            </button>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem", maxHeight: "30rem", overflowY: "auto", paddingRight: "0.15rem" }}>
            {visibleRows.map((row) => {
              const expanded = expandedPolity === row.polityKey;
              const failed = row.status === "failed";
              return (
                <div key={row.polityKey} style={{ background: failed ? "rgba(127,29,29,0.16)" : "rgba(255,255,255,0.035)", border: `1px solid ${failed ? "rgba(248,113,113,0.25)" : "rgba(255,255,255,0.08)"}`, borderRadius: 13, padding: "0.65rem" }}>
                  <div style={{ alignItems: "center", display: "flex", gap: "0.55rem" }}>
                    {!failed && <input checked={row.selected} onChange={(event) => updateRow(row.polityKey, { selected: event.target.checked })} type="checkbox" />}
                    <button onClick={() => setExpandedPolity(expanded ? "" : row.polityKey)} style={{ background: "none", border: 0, color: "var(--oh-grey-text)", cursor: "pointer", flex: 1, padding: 0, textAlign: "left" }} type="button">
                      <div style={{ alignItems: "center", display: "flex", gap: "0.4rem", justifyContent: "space-between" }}>
                        <span style={{ fontSize: "0.82rem", fontWeight: 800 }}>{row.polityKey}</span>
                        <span style={{ color: failed ? "#fca5a5" : "rgba(255,255,255,0.48)", fontSize: "0.64rem", textTransform: "uppercase" }}>{failed ? "failed" : `${row.depth} · ${row.confidence}`}</span>
                      </div>
                      {!failed && <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.68rem", marginTop: "0.18rem" }}>{patchSummary(row.actorPatchText)}</div>}
                    </button>
                  </div>

                  {expanded && (
                    <div style={{ marginTop: "0.65rem" }}>
                      <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.68rem", marginBottom: "0.45rem" }}>
                        Needs: {row.needs.join(", ") || "none"}
                      </div>
                      {row.sourceErrors.length > 0 && (
                        <div style={{ color: "#fecaca", fontSize: "0.7rem", lineHeight: 1.5, marginBottom: "0.55rem" }}>
                          {row.sourceErrors.map((entry) => <div key={entry}>• {entry}</div>)}
                        </div>
                      )}
                      {!failed && (
                        <>
                          <textarea
                            aria-label={`${row.polityKey} political actor patch`}
                            onChange={(event) => updateRow(row.polityKey, { actorPatchText: event.target.value, sourceErrors: [] })}
                            spellCheck={false}
                            style={textareaStyle}
                            value={row.actorPatchText}
                          />
                          <label style={{ alignItems: "center", color: "var(--oh-grey-muted)", display: "flex", fontSize: "0.7rem", gap: "0.45rem", marginTop: "0.5rem" }}>
                            <input
                              checked={row.allowEntityExpansion}
                              onChange={(event) => updateRow(row.polityKey, { allowEntityExpansion: event.target.checked })}
                              type="checkbox"
                            />
                            Allow this reviewed patch to add new parties/power blocs to an already-authored roster.
                          </label>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}</>);
  const historicalExperimentEnabled=benchmarkMode==="fresh"&&historicalExperimentAllowed(inputs?.world,inputs?.historyAuthority,inputs?.scenarioDate);
  const evidenceSelect=(value,onChange,disabled,saved=false)=><label>Evidence policy<select style={selectStyle} value={value} onChange={e=>onChange(e.target.value)} disabled={disabled}>
    <option value="strict">Strict evidence</option>{saved&&<option value="saved-actor">Use saved actor evidence</option>}<option value="simulation">Allow simulation estimates</option>{saved&&<><option value="historical-staged" disabled={!historicalExperimentEnabled}>Historical knowledge + estimates (staged)</option><option value="historical-comprehensive" disabled={!historicalExperimentEnabled}>Historical knowledge + estimates (full profile)</option><option value="historical-authoring" disabled={!historicalExperimentEnabled}>{uiString("Historical knowledge + estimates (authoring-first)")}</option></>}
  </select></label>;
  const selectedRun=savedRuns.find(row=>row.reviewId===savedRunId);
  const deleteSavedRuns=async(all=false)=>{
    if(busy||applying||reviewDirty||reviewSaving||runsLoading)return;
    const ids=all?savedRuns.map(row=>row.reviewId):selectedRun?[selectedRun.reviewId]:[];
    if(!ids.length)return;
    if(!window.confirm(all?uiString("Delete all listed saved review runs for this scenario? Export anything you want to keep first."):uiString("Delete this saved review run? Export it first if you want to keep it.")))return;
    setBusy(true);setRunsDeleteError("");
    try{
      const {deletePoliticalActorReviewRuns}=await import("../AI/politicalWorldV2/actorReview.js");
      await deletePoliticalActorReviewRuns({scenarioId:details.scenario.id,reviewIds:ids});
      setSavedRuns(rows=>rows.filter(row=>!ids.includes(row.reviewId)));
      if(ids.includes(savedRunId))setSavedRunId("");
      if(ids.includes(actorReview?.prepared.reviewId)){setActorReview(null);setActorReviewProgress(null);setReviewWorkspaceOpen(false);}
    }catch(e){setRunsDeleteError(e?.message||String(e));}
    finally{setBusy(false);}
  };
  const sampleAvailable=MODERN_DAY_REVIEW_SAMPLE.every(key=>inputs?.polities?.some(row=>row.polityKey===key));
  const concurrentSampleAvailable=MODERN_DAY_CONCURRENT_REVIEW_SAMPLE.every(key=>inputs?.polities?.some(row=>row.polityKey===key&&row.active!==false));
  const selectedBenchmarkModel=benchmarkModels.find(entry=>entry.id===benchmarkModelId);
  const reviewTargets=benchmarkScope==="concurrent"?MODERN_DAY_CONCURRENT_REVIEW_SAMPLE:benchmarkScope==="sample"?MODERN_DAY_REVIEW_SAMPLE:benchmarkTarget?[benchmarkTarget]:[];
  const reviewFinished=!!actorReview&&actorReview.report.ready.length===actorReview.report.actors.length;
  const authoringPassFinished=actorReview?.report.actors.every(row=>row.ready||actorReview.report.factDraftsByPolity?.[row.polityKey]?.authorReviewPending&&(actorReview.report.evidencePolicy==="historical-authoring"||actorReview.report.factDraftsByPolity[row.polityKey].authoringPrototype==="minimal-authoring-v1"));
  const reviewBlocked=busy||applying||reviewDirty||reviewSaving;
  const canApplyReview=actorReview&&!actorReview.report.fresh&&actorReview.report.actors.length===1&&reviewFinished&&actorReview.report.actors[0].changed&&!Object.keys(actorReview.checkpoint.authorReviewsByPolity||{}).length;
  const openReviewWorkspace=()=>setReviewWorkspaceOpen(true);
  const closeReviewWorkspace=()=>setReviewWorkspaceOpen(false);
  const benchmarkContent=(<div className="oh-generation-layout">
    <section className="oh-generation-card oh-generation-configuration">
      <header><h2>New benchmark run</h2></header>
      <p className="oh-generation-guidance">Full-depth review only. The saved scenario and campaign are not changed by generation. Uses the configured AI provider and saved history authority.</p>
      <div className="oh-generation-options">
        <label>Scope<select style={selectStyle} disabled={reviewBlocked} value={benchmarkScope} onChange={e=>setBenchmarkScope(e.target.value)}><option value="single">Single actor</option><option value="sample" disabled={!sampleAvailable}>Eight-actor benchmark</option><option value="concurrent" disabled={!concurrentSampleAvailable}>Ten-actor concurrent benchmark</option></select></label>
        <label>Generation mode<select style={selectStyle} disabled={reviewBlocked} value={benchmarkMode} onChange={e=>{setBenchmarkMode(e.target.value);if(e.target.value!=="fresh"&&isHistoricalExperiment(benchmarkEvidence))setBenchmarkEvidence("strict");}}><option value="fresh">Fresh reconstruction</option><option value="enrich">Enrich existing actor</option></select></label>
        {benchmarkScope==="single"&&<label>Political actor<select style={selectStyle} disabled={reviewBlocked} value={benchmarkTarget} onChange={e=>setBenchmarkTarget(e.target.value)}><option value="">Select political actor</option>{(inputs?.polities||[]).filter(row=>row.active!==false).map(row=><option key={row.polityKey} value={row.polityKey} data-no-translate>{row.polityKey}</option>)}</select></label>}
        <label>Model<select style={selectStyle} disabled={reviewBlocked} value={benchmarkModelId} onChange={e=>setBenchmarkModelId(e.target.value)}><option value="">Use configured fallbacks</option>{benchmarkModels.map(entry=><option key={entry.id} value={entry.id} data-no-translate>{entry.label}</option>)}</select></label>
        {selectedBenchmarkModel?.provider==="gemini"&&<GeminiPoliticalRpmField key={selectedBenchmarkModel.model} model={selectedBenchmarkModel.model} disabled={reviewBlocked} style={selectStyle}/>}
        <label>Maximum AI calls<input type="number" min="1" max="32" value={actorReviewBudget} disabled={reviewBlocked} onChange={e=>setActorReviewBudget(Math.max(1,Math.min(32,Math.trunc(Number(e.target.value)||1))))} style={selectStyle}/></label>
        {evidenceSelect(benchmarkEvidence,setBenchmarkEvidence,reviewBlocked,true)}
      </div>
      {benchmarkScope==="concurrent"&&<p className="oh-generation-guidance">Up to ten independent actor requests in parallel; the selected AI-call budget remains a shared total. Provider errors pause further work after in-flight requests settle.</p>}
      {benchmarkScope==="concurrent"&&benchmarkMode==="fresh"&&benchmarkEvidence==="historical-authoring"&&selectedBenchmarkModel&&<p className="oh-generation-guidance">Scoped authoring: three core requests per actor, then bounded missing-context repair if budget remains. Native completeness checks still apply.</p>}
      {(benchmarkEvidence==="simulation"||isHistoricalExperiment(benchmarkEvidence))&&<p className="oh-generation-guidance">Missing facts may be estimated for simulation. Estimates are not verified historical facts.</p>}
      {isHistoricalExperiment(benchmarkEvidence)&&<p className="oh-generation-guidance">Historical baseline only. Model knowledge is not verified evidence.</p>}
      {benchmarkEvidence==="historical-authoring"&&<p className="oh-generation-guidance">{uiString("Acquire foundations once, enrich known actors, then review unresolved facts without automatic reconciliation loops.")}</p>}
      <button className="oh-ad-primary" type="button" disabled={reviewBlocked||generationBlocked||dateMismatch||!reviewTargets.length||(benchmarkScope==="sample"&&!sampleAvailable)||(benchmarkScope==="concurrent"&&!concurrentSampleAvailable)||(isHistoricalExperiment(benchmarkEvidence)&&!historicalExperimentEnabled)} onClick={()=>runActorReview(reviewTargets,benchmarkMode==="fresh")}>New run</button>
      <div className="oh-generation-saved-runs" data-no-translate><h3>Minimal authoring prototype</h3>
        <p className="oh-generation-guidance">Acquire the political landscape, then complete missing structure, entity context and national strategy in separate bounded passes. Existing explicit scenario classification is preserved. Select one fresh actor, a pinned model and an estimation evidence policy. The resulting proposal remains detached for review.</p>
        <label>Representation model<select style={selectStyle} disabled={reviewBlocked} value={prototypeRepresentation} onChange={e=>setPrototypeRepresentation(e.target.value)}><option value="">Select representation</option>{Object.values(POLITICAL_REPRESENTATIONS).map(rep=><option key={rep} value={rep}>{rep.replaceAll("_"," ")}</option>)}</select></label>
        <button className="oh-ad-primary" type="button" disabled={reviewBlocked||generationBlocked||dateMismatch||benchmarkScope!=="single"||benchmarkMode!=="fresh"||!benchmarkTarget||!selectedBenchmarkModel||!prototypeRepresentation||!(benchmarkEvidence==="simulation"||benchmarkEvidence==="historical-authoring"&&historicalExperimentEnabled)} onClick={()=>runActorReview([benchmarkTarget],true,null,false,null,prototypeRepresentation)}>Generate political landscape (up to 4 calls)</button>
      </div>
      <div className="oh-generation-saved-runs"><h3>F2 - Foundation-only comparison</h3>
        <p className="oh-generation-guidance">Three A3 and three F1 samples, interleaved. Six logical AI calls, no enrichment or scenario changes. Select a single actor, fresh reconstruction, historical authoring-first evidence and a pinned model. The regular AI-call budget does not apply to this fixed comparison.</p>
        <button className="oh-ad-primary" type="button" disabled={reviewBlocked||generationBlocked||dateMismatch||benchmarkScope!=="single"||benchmarkMode!=="fresh"||benchmarkEvidence!=="historical-authoring"||!benchmarkTarget||!selectedBenchmarkModel||!historicalExperimentEnabled} onClick={runFoundationComparisonPreview}>Run F2 comparison (6 calls)</button>
        {foundationComparison&&<div data-no-translate>
          <p>F2 | {foundationComparison.polityKey} | {foundationComparison.modelPin.model} | {foundationComparison.status} | {foundationComparison.attemptedCalls}/6 calls</p>
          <p>Completed samples: {foundationComparison.samples.length}/6. Results are in memory until exported.</p>
          {foundationComparison.samples.map((sample,i)=><div key={i} style={{padding:"0.35rem 0",overflowWrap:"anywhere"}}><strong>#{i+1} {sample.arm.toUpperCase()} - {sample.assessment.eligible?"Eligible":"Ineligible"}</strong>
            <div>{sample.draft?.patch?.parties?.length||0} party records | {sample.draft?.patch?.parties?.filter(p=>p.support!==undefined).length||0} explicit support | {sample.assessment.chamber?.recorded??"?"}/{sample.assessment.chamber?.capacity??"?"} seats | {sample.metrics?.elapsedMs!=null?(sample.metrics.elapsedMs/1000).toFixed(1)+"s":"time unknown"}</div>
            {sample.assessment.blockers.length>0&&<small>{sample.assessment.blockers.join("; ")}</small>}
          </div>)}
          {foundationComparison.failure&&<p role="alert">{foundationComparison.failure.arm}: {foundationComparison.failure.message}</p>}
          <button type="button" style={buttonStyle} onClick={()=>downloadJsonFile("political-foundation-comparison.json",foundationComparison)}>Export F2 comparison</button>
        </div>}
      </div>
      <div className="oh-generation-saved-runs"><h3>Saved runs</h3>
        <label><select aria-label={uiString("Saved runs")} style={selectStyle} disabled={reviewBlocked||runsLoading} value={savedRunId} onChange={e=>setSavedRunId(e.target.value)}><option value="">Select saved run</option>{savedRuns.map(row=><option key={row.reviewId} value={row.reviewId} data-no-translate>{row.benchmarkRun} | {row.keys.join(", ")} | {row.evidencePolicy} | {row.modelCalls}/{row.totalModelCallCeiling}</option>)}</select></label>
        <button type="button" className="oh-ad-link" disabled={reviewBlocked||runsLoading||!selectedRun||generationBlocked||dateMismatch} onClick={()=>runActorReview(selectedRun.keys,selectedRun.fresh,selectedRun,true)}>Open saved run</button>
        <button type="button" className="oh-ad-link" disabled={reviewBlocked||runsLoading||!selectedRun||generationBlocked} onClick={()=>deleteSavedRuns(false)}>Delete selected run</button>
        <button type="button" className="oh-ad-link" disabled={reviewBlocked||runsLoading||!savedRuns.length||generationBlocked} onClick={()=>deleteSavedRuns(true)}>Clear saved runs</button>
        {runsLoading&&<p role="status">Loading saved runs...</p>}
        {(runsError||runsDeleteError)&&<p role="alert" data-no-translate>{[runsError,runsDeleteError].filter(Boolean).join("; ")}</p>}
      </div>
    </section>
    <section className="oh-generation-card oh-generation-review">
      <header><h2>Political actor review and benchmark</h2></header>
      {error&&<p role="alert" data-no-translate>{error}</p>}
      {busy&&workspace==="benchmark"&&<PoliticalGenerationActivity startedAt={generationStartedAtRef.current} phase={livePhase} progress={actorReviewProgress} budget={actorReviewProgress?.budget||actorReviewBudget}/>}
      {actorReviewProgress?.durable===false&&<p>This device did not save the latest Political World progress. Reloading now would lose the work done since the last save.</p>}
      {!busy&&!actorReview&&<div className="oh-generation-empty"><p>No staged generation result.</p></div>}
      {actorReview&&<>
        <div className="oh-generation-benchmark-status"><PoliticsMeter label="Political actors" value={actorReview.report.ready.length} max={actorReview.report.actors.length}/><PoliticsMeter label="AI calls" value={actorReview.report.modelCalls} max={actorReview.report.totalModelCallCeiling}/></div>
        <p data-no-translate>#{actorReview.report.benchmarkRun} | {actorReview.report.pauseReason} | {actorReview.report.evidencePolicy} | {actorReview.report.modelPin?.model||"configured route"}</p>
        <div className="oh-generation-benchmark-actions"><button type="button" style={buttonStyle} onClick={()=>downloadJsonFile("political-actor-review.json",actorReview.report)}>Export</button>
          {!reviewFinished&&!authoringPassFinished&&<button className="oh-ad-primary" type="button" disabled={reviewBlocked||generationBlocked||dateMismatch} onClick={()=>runActorReview(actorReview.prepared.keys,actorReview.prepared.fresh,actorReview.prepared,false,{modelCalls:actorReview.report.modelCalls,totalModelCallCeiling:actorReview.report.totalModelCallCeiling})}><span>{uiString("Continue Generation")}</span>{actorReview.report.modelCalls>=actorReview.report.totalModelCallCeiling&&<span data-no-translate>{" (+32)"}</span>}</button>}
          {authoringPassFinished&&!reviewFinished&&<p className="oh-generation-guidance">{uiString("Generation pass finished. Review unresolved facts.")}</p>}
          {designer&&actorReview&&<button className="oh-ad-primary" type="button" disabled={reviewBlocked||generationBlocked||dateMismatch} onClick={openReviewWorkspace}>{uiString("Review generated profiles")}</button>}
          {canApplyReview&&<button className="oh-ad-primary" type="button" disabled={reviewBlocked||generationBlocked||Boolean(v2Checkpoint||staleV2Checkpoint)} onClick={applyActorReview}>Apply reviewed enrichment</button>}
        </div>
        <details className="oh-generation-actor-result"><summary>{uiString("Generation diagnostics")}</summary>{actorReview.report.actors.map(row=><details key={row.polityKey} className="oh-generation-actor-result"><summary data-no-translate>{row.polityKey} | {row.beforeReview.needs.length} &rarr; {row.afterReview.needs.length} | {row.ready?uiString("Ready"):uiString("Pending")}</summary>
          {row.rosterComparison&&<div><h3>Roster comparison</h3><div data-no-translate>{row.rosterComparison.basis}</div><div className="oh-generation-benchmark-status" data-no-translate><strong>{row.rosterComparison.matches.length} / {row.rosterComparison.matches.length+row.rosterComparison.missing.length}</strong><div>{row.rosterComparison.rosterStatus}</div></div>{row.rosterComparison.missing.length>0&&<div data-no-translate>{row.rosterComparison.missing.map(e=>e.name).join(", ")}</div>}<pre data-no-translate>{JSON.stringify(row.rosterComparison,null,2)}</pre></div>}
          <pre data-no-translate>{JSON.stringify(row.after,null,2)}</pre>
          {actorReview.report.factDraftsByPolity?.[row.polityKey]&&<details><summary>Retained V3 facts (not staged)</summary><pre data-no-translate>{JSON.stringify(actorReview.report.factDraftsByPolity[row.polityKey],null,2)}</pre></details>}
        </details>)}</details>
      </>}
    </section>
  </div>);
  if(designer&&reviewWorkspaceOpen&&actorReview)return <DesignerPoliticalDraftReview key={actorReview.prepared.reviewId} review={actorReview} details={details} disabled={busy||applying||generationBlocked||dateMismatch} active={active} navigationRef={navigationRef} onSaved={setActorReview} onState={setAuthorReviewState} onExport={downloadJsonFile} onClose={closeReviewWorkspace}/>;
  if(designer)return <div className="oh-politics-generation oh-generation-studio" data-generation-blocked={generationBlocked||undefined}>
    <div className="oh-generation-scroll">
      <div className="oh-generation-page">
        <header className="oh-generation-intro">
          <div>
            <div className="oh-generation-eyebrow">Political World</div>
            <h1>Political World generation</h1>
            <p>Give this scenario governments, Political Actors, domestic politics, institutions context and its starting geopolitical state. Generation is staged for review and does not change the scenario until you apply it.</p>
          </div>
          <span className="oh-generation-status" data-on-hold={generationBlocked||undefined}><i aria-hidden="true"/>{generationBlocked ? uiString("Generation on hold") : busy ? uiString("Generation") : applyReady ? uiString("Political World ready") : v2Checkpoint ? uiString("Generation progress saved") : politicalWorldStatus}</span>
        </header>
        <section className="oh-generation-snapshot" aria-label={uiString("Saved scenario context")}>
          <div><small>Start date</small><strong data-no-translate>{scenarioDate||uiString("Not set")}</strong></div>
          <div><small>Polities</small><strong data-no-translate>{polityCount}</strong></div>
          <div className="oh-generation-snapshot-coverage"><small>Political actors</small><strong data-no-translate>{actorCount}<span> / {polityCount}</span></strong><div className="oh-generation-snapshot-track" role="progressbar" aria-label={uiString("Scenario coverage")} aria-valuenow={actorCount} aria-valuemax={Math.max(polityCount,actorCount,1)}><i style={{width:Math.min(100,100*actorCount/Math.max(1,polityCount))+"%"}}/></div></div>
          <div><small>Saved scenario context</small><strong className="oh-generation-capability">{politicalWorldStatus}</strong></div>
        </section>
      {(unsavedContext || pendingDiplomacy)&&<section className="oh-generation-blocker" role="status" data-generation-prerequisite="true">
        <div><strong>Generation on hold</strong>
        {unsavedContext&&<p>Save changes to starting conditions, historical context or simulation rules before generating Political World.</p>}
        {pendingDiplomacy&&<p>Review starting diplomacy before generating or applying Political World. The pipeline also generates standing agreements, so existing diplomatic facts must be reconciled first.</p>}
        </div>
        {pendingDiplomacy&&!unsavedContext&&<button type="button" disabled={busy||applying} onClick={onReviewDiplomacy}>Review starting diplomacy</button>}
      </section>}
        <div className="oh-ad-modebar oh-generation-modebar"><nav className="oh-ad-tabs" aria-label={uiString("Political World generation")}>
          {["generation","benchmark","diagnostics"].map((key,i)=><button type="button" key={key} aria-pressed={workspace===key} disabled={busy||applying||reviewDirty||reviewSaving} onClick={()=>setWorkspace(key)}>{[uiString("Generation"),uiString("Political actor review and benchmark"),uiString("Repair tools and diagnostics")][i]}</button>)}
        </nav></div>
        {workspace==="benchmark"?benchmarkContent:workspace==="diagnostics"?<section className="oh-generation-card">
          <header><h2>Repair tools and diagnostics</h2></header><div className="oh-generation-repair-actions">{repairActions}</div>{repairGuidance}{reviewContent}
        </section>:<div className="oh-generation-layout">
          <section className="oh-generation-card oh-generation-configuration">
            <header><h2>Generation settings</h2></header>
            <div className="oh-generation-options">{budgetField}{uniformField}{evidenceSelect(v2Checkpoint?.actorEvidencePolicy??mainEvidencePolicy,setMainEvidencePolicy,busy||applying||!!v2Checkpoint)}</div>
            {(v2Checkpoint?.actorEvidencePolicy??mainEvidencePolicy)==="simulation"&&<p className="oh-generation-guidance">Missing facts may be estimated for simulation. Estimates are not verified historical facts.</p>}
            <fieldset className="oh-generation-modes" disabled={busy || applying || Boolean(v2Checkpoint)}>
              <legend>Generation mode</legend>
              <div className="oh-generation-mode-grid">
                {MODE_OPTIONS.map(option=><label key={option.id} className="oh-generation-mode" data-selected={mode===option.id||undefined}>
                  <span className="oh-generation-mode-title"><strong>{uiString(option.label)}</strong><input type="radio" name="oh-generation-mode" value={option.id} checked={mode===option.id} onChange={()=>setMode(option.id)}/></span>
                  <span className="oh-generation-mode-copy">{uiString(option.description)}</span>
                </label>)}
              </div>
            </fieldset>
            <div className="oh-generation-expansion">{expansionField}</div>
            <div className="oh-generation-guidance">{modeGuidance}</div>
          </section>
          <section className="oh-generation-card oh-generation-review">
            <header><h2>Generation review</h2></header>
            {!busy&&!v2Checkpoint&&!result&&!pipelineResult&&<div className="oh-generation-empty">
              <svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="11" y="6" width="26" height="36" rx="4"/><path d="M17 15h14M17 22h14M17 29h7"/><path d="m27 33 3 3 6-7"/></svg>
              <p>No staged generation result. Choose a generation mode and AI request limit, then generate Political World when the scenario is ready.</p>
            </div>}
            {v2Checkpoint&&<div className="oh-generation-checkpoint"><h3>Checkpoint coverage</h3><div className="oh-politics-generation-overview">
              <PoliticsMeter label="Political actors" value={Number(v2Counts.politicalActors)||0} max={v2TotalPolities||1}/>
              <PoliticsMeter label="Memberships" value={Number(v2Counts.memberships)||0} max={v2TotalPolities||1}/>
              <PoliticsMeter label="Governing alignment" value={Number(v2Counts.governingAlignment)||0} max={v2TotalPolities||1}/>
              <PoliticsMeter label="Power evidence" value={Number(v2Counts.powerEvidence)||0} max={v2TotalPolities||1}/>
            </div></div>}
            {reviewContent}
          </section>
        </div>}
      </div>
    </div>
    <footer className="oh-generation-command">
      <div className="oh-generation-command-inner">
        <div className="oh-generation-command-note"><strong>{generationBlocked?uiString("Generation on hold"):uiString("Saved scenario context")}</strong><small>Existing campaign saves are unaffected.</small></div>
        <div className="oh-generation-command-actions">{workspace==="benchmark"?(busy?<button type="button" style={buttonStyle} onClick={cancel}>Pause</button>:null):runActions}</div>
      </div>
    </footer>
  </div>;
  return <div style={panelStyle}>{statusHeader}{scenarioMetrics}{runActions}{advancedSettings}{reviewContent}{benchmarkContent}</div>;

};

function GeminiPoliticalRpmField({model,disabled,style}){
  const [value,setValue]=useState(()=>String(geminiPoliticalPacingSettings.get(model)));
  const save=raw=>{
    if(/^\d+$/.test(raw))geminiPoliticalPacingSettings.set(model,Math.min(GEMINI_POLITICAL_MAX_RPM,Number(raw)));
  };
  return <label>Gemini RPM limit (0 = unlimited)<input type="number" min="0" max={GEMINI_POLITICAL_MAX_RPM} value={value}
    disabled={disabled} style={style} onChange={e=>{setValue(e.target.value);save(e.target.value);}}
    onBlur={()=>setValue(String(geminiPoliticalPacingSettings.get(model)))}/></label>;
}
export default PoliticalWorldGenerationPanel;
