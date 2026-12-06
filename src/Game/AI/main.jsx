/*! Open Historia — portions (server relay for OpenAI-style APIs + reasoning toggle) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import {
    AGENT_PROVIDER,
    GEMINI_DEFAULT_CHAIN,
    OPENAI_DEFAULT_MODEL,
    entryServesCall,
    fallbackStateStore,
    getConnections,
    getEntryStatus,
    getRateLimitPolicy,
    getReasoningEnabled,
    getResolvedFallbackList,
    resolveTaskFallbackEntries,
    providerSupportsModelDiscovery,
    saveRecentModel,
    sharedRoundAnswerer,
    updateEntry,
} from "./providerConfig.js";
import { fallbackAvailability, formatResetTime, runWithFallback } from "./fallbackRunner.js";
import { BACKGROUND_REQUEST, PLAYER_REQUEST, lookupRoundLimit, noRequestLimit, requestLedger, savingRequests, unlimitedRequests } from "./requestBudget.js";
import { requestActivity } from "./requestActivity.js";
import { isPoliticalActorTool, collectPoliticalActorToolCalls } from "./politicalWorldV2/stagedActorContract.js";
import { TIMELINE_CONSEQUENCE_TOOL_NAME, collectTimelineConsequenceToolCalls } from "./timelineConsequenceWire.js";
import { agentClient } from "./agentConnection.js";
import { onSimulationsIdle, isSimulationBusy } from "./simulationStatus.js";
import { getLibraryState } from "../../runtime/library.js";
import { actorStamp, assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { normalizeAdvisorRequestMode, permitsTypedAdvisorRequest, typedAdvisorRequestDirective, typedAdvisorQuestion, runTypedAdvisorRequest, typedProjectHistory } from "./advisorRequestModes.js";
import { hostingSharedGame } from "../../runtime/humanPolities.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import {
    DEFAULT_ANSWER_RESERVE_TOKENS,
    LOCAL_OUTPUT_LIMIT_TOKENS,
    contextWindowKey,
    createContextWindowMemory,
    estimateTokens,
    nothingFitsMessage,
    outputLimitFor,
    parseContextWindowError,
    requestChars,
} from "./contextWindow.js";
import { endpointIsLocal, isLocalHostname } from "./localEndpoint.js";
import { createKoboldCppMemory, endpointOriginOf, isKoboldCppModelName, saysKoboldCpp } from "./koboldCpp.js";
import { MIN_CACHEABLE_PREFIX_CHARS, renderTemplateCached, splitSystemPromptForCache } from "./promptLayout.js";
import { looksLikeModelFilePath, resolveServedModelId } from "./modelIds.js";
import { RELAY_CUT_OFF_MESSAGE, isRelayRefusal, isRelayUnreachable, relayUnreachableReason, withRelayCutoffHint } from "./relayResponse.js";
import { observeProviderTransport, describeTransportFailure, normalizeTransportEvent, structuredAnswerKind, resolvePinnedModelEntries, politicalFactReasoningOff, politicalFactRetryMode, structuredResponseObservation } from "./transportDiagnostics.js";
import { attachLookupRound, attachCallMetrics, attachRequestOutcome, attachAttemptOutcome, finishAiRecord, isTelemetryEnabled, startAiRecord } from "./telemetry.js";
import { JSON_URLS, loadRegionCatalog, readJson } from "../../runtime/assets.js";
import { describePlayerGroupForPrompt, normalizeGroups } from "../../runtime/groups.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { getPoliticalProfile } from "../../runtime/politicalActors.js";
import { describeGroupLeaderBrief } from "./groupDealTalk.js";
import { describeTreatyTalk } from "./treatyTalk.js";
import { isActiveFeatureEnabled } from "../../runtime/gameFeatures.js";
import { describePuppetBriefing, describeRole, livePuppetsFor, puppetBriefingFor } from "../../runtime/puppets.js";
import { logDebugEvent } from "../../runtime/debugLog.js";
import {
  buildDiplomaticTurnInstruction,
  diplomaticMemoryContextEntry,
  formatDiplomaticTranscriptEntry,
  latestSavedDiplomaticMemory,
  parseDiplomaticEnvelope,
} from "../../runtime/diplomaticEnvelope.js";
import { chatLanguageDirective, languageDirective } from "../../runtime/i18n.js";
import { PROJECT_EFFECTS_RULE } from "./projectsDirective.js";
import { withDifficultyPriority } from "../../runtime/difficulty.js";
import { guardPromptTemplate, normalizePromptPack } from "./gameplayPrompts.js";
import {
    ADVISOR_ACTION_COMPLETION_MAX_TOKENS,
    ADVISOR_ACTION_COMPLETION_SYSTEM,
    buildAdvisorActionCompletionQuestion,
} from "./advisorActionCompletion.js";
import { notePromptsOverLimit } from "../../runtime/promptLimitNotice.js";
import { promptTranslationsVersion } from "../../runtime/promptTranslations.js";
import {
    busyProviderMessage,
    classifyProviderFailure,
    connectionClosedError,
    contextWindowMessage,
    couldNotBeReached,
    describeHtmlErrorPage,
    errorParamOf,
    errorPayloadText,
    extractErrorMessage,
    isBrokenBodyError,
    isBusyErrorPayload,
    isContextWindowErrorPayload,
    isContextWindowErrorText,
    isCutOffJsonBody,
    isStreamingRefusal,
    isStreamingRequired,
    isTemperatureRefusal,
    isProseWithoutPayload,
    isUnreachableError,
    providerErrorReplyMessage,
    shouldRetryProviderFailure,
    stoppedAtOutputLimit,
    TOOL_CALL_INSISTENCE,
    toolStreamRefusalError,
    unreachableServerError,
} from "./providerErrors.js";
import { ANSWER_SENTINEL_DIRECTIVE } from "./jsonSalvage.js";
import { unmarkedEndVerdict } from "./toolResponsePayload.js";
import { createModeObserver, nextStructuredMode, startingStructuredMode } from "./structuredMode.js";
import { createTemperatureMemory, temperatureBody, temperatureRefusalKey } from "./sampling.js";
import { isForcedToolChoiceRefusal, refusesForcedToolChoice, structuredToolChoice, toolCallReminder, withToolCallReminder } from "./anthropicToolChoice.js";
import { isEnabledThinkingRefusal, thinkingFor, thinksAdaptive } from "./anthropicThinking.js";
import { nativeHttpAvailable, nativeHttpFetch } from "../../runtime/native/http.js";
import { createRelayOnlyOrigins } from "./relayOrigins.js";
import { createFirstByteTimer, createStreamUsage, normalizeUsage, sumUsage } from "./usageStats.js";
import { toGeminiSchema } from "./geminiSchema.js";
import { askGeminiAnswer, geminiAnswersAsText } from "./geminiAnswer.js";
import { geminiPoliticalPacer, geminiPoliticalPacingSettings, isGeminiPoliticalPacedTask } from "./geminiPoliticalPacing.js";
import {
    applyAnthropicFrame,
    applyGeminiFrame,
    applyOpenAIFrame,
    createAnthropicStreamState,
    createGeminiStreamState,
    createOpenAIStreamState,
    finishAnthropicStream,
    finishGeminiStream,
    finishOpenAIStream,
    readAnthropicStreamedResponse,
    readOpenAIStreamedResponse,
} from "./streamAssembly.js";
import {
    answerLookupCalls,
    answeredLookupKeys,
    answeredMapEvidenceKeys,
    mapLookupEvidenceKey,
    anthropicMessagesFromHistory,
    appendLookupRound,
    carriedRoundCount,
    carryLookupRound,
    createLookupCarry,
    flattenLookupRounds,
    geminiContentsFromHistory,
    lookupCallKey,
    lookupCallsFromAnthropic,
    lookupCallsFromGemini,
    lookupCallsFromOpenAI,
    lookupRoundCount,
    openAiMessagesFromHistory,
    withCachedHistory,
    withCarriedRounds,
} from "./toolTurns.js";
import { GROUP_LOOKUP_TOOLS, buildLookupContext, executeLookup } from "./lookupTools.js";
import { audienceSeesReport, audienceStoleReport, viewerAudience } from "./audience.js";
import { MAP_SETTING_KEYS, getMapSetting, getMapSettingDefaultOn } from "../../runtime/mapSettings.js";
import {
    buildPromptContext,
    formatDateReadable,
    resolveHelperValues,
    sortDiplomaticChatsByRecentActivity,
} from "./promptContext.js";
import { findPastTalks } from "./relatedEventsSearch.js";
import { collapseRepeatedWorldContext } from "./promptDedupe.js";
import { promptVariableDemand } from "./contextDiagnostics.js";
import { filterChatsVisibleTo, isChatVisibleTo } from "./chatVisibility.js";
import { foreignAgentBrief, ratedIntelligenceOf } from "../../runtime/spycraft.js";
import { militaryPower } from "../../runtime/militaryPower.js";
import { militaryReadinessOf } from "../../runtime/militaryStats.js";
import { describeCountryStatsForAdvisor, normalizeCountryStatsHistory } from "../../runtime/countryStats.js";
import { describeWorldLedgersForAdvisor, polityEntry } from "./advisorLedgers.js";
import { loadStatSheetDefinition } from "../../runtime/statsSheet.js";
import { EFFECTS_MOST, YIELDS_MOST, describeProjectStatTargets } from "../../runtime/projectEngine.js";
import { renderReminders } from "../../runtime/gmChanges.js";
import { describeGoalForAdvisor, playerGoalOf } from "../../runtime/playerGoal.js";
import { describeReportsForPrompt, normalizeReports } from "../../runtime/reports.js";
import { describeDocumentsForAdvisor } from "../../runtime/reportDelivery.js";
import { viewAsSeen } from "../../runtime/gameState.js";
import { hasActorControl, playerActionsFor, playerChatsFor } from "../../runtime/playerControlActions.js";
import { advisorOfSeat } from "../../runtime/seatAdvisors.js";
import { getRuntimeSlice } from "../../runtime/runtimeStore.js";
import { governmentFinanceAdvisorContext } from "../../runtime/governmentFinanceView.js";
import { advisorRostraContext } from "../../runtime/advisorRostra.js";
import { publicAudienceOptions, publicIssuerOptions, publicStatementContext, permitsPublicDraft } from "../../runtime/publicCommunications.js";
import { withCatchUp } from "./conversationCatchUp.js";
import { advisorMemoryDirectiveForMode, advisorMemoryContextEntry, latestAdvisorMemory, splitAdvisorMemory } from "./advisorMemory.js";
import { pendingAdvisorActionDrafts, redactHistoricalAdvisorActionBlocks, renderHistoricalAdvisorReply, renderPendingAdvisorActionDrafts, sanitizeAdvisorModelHistory } from "./advisorActionHistory.js";
import { advisorDiplomaticLookups, renderAdvisorDiplomaticContext } from "./advisorDiplomaticContext.js";
import { ADVISOR_RECIPIENT_TYPES, CHIEF_ADVISOR_THREAD, advisorContacts, advisorMessagesFor, advisorGroupForReply, advisorOfficeStatus, advisorRecipientForReply, advisorRecipientType, assertAdvisorRecipientCanReply, chiefAdvisorProfile } from "../../runtime/advisorThreads.js";
import { GROUP_MEETING_CONTEXT_MAX_CHARS, advisorGroupSpeakerName, OPTIONAL_GROUP_SPEECH_STANDARD, parseAdvisorGroupIndividualReply, malformedAdvisorGroupSilentPass, visibleAdvisorGroupStreamReply, parseAdvisorGroupSilentRepair, renderAdvisorGroupHistory, selectAdvisorGroupSpeakers } from "./advisorGroupMeetings.js";
import { groupSpeakerBatches, parseAdvisorGroupBatch, advisorBatchOutputContract, buildAdvisorSharedBatchPrompt } from "./advisorGroupBatching.js";
import { readAdvisorGroupSettings } from "./advisorGroupSettings.js";
import { describeChiefAdvisorOverride } from "./advisorPersona.js";
import { buildCharacterSystemPrompt } from "./characterConversations.js";
import { createConversationGeneration, removeEntry } from "./liveConversation.js";
import { createAdvisorSessionRegistry } from "./advisorSessions.js";
import { buildDiplomaticPoliticalContext } from "./diplomaticPoliticalContext.js";
import { buildAdvisorPoliticalDiplomacyContext } from "./advisorPoliticalDiplomacyContext.js";
import { describeWeatherForAdvisor } from "./advisorWeather.js";
import { describeWarsForAdvisor } from "./advisorWars.js";
import { describeLeaderStanding, describeOurFigures, describeTerritoryForConversation } from "./standingContext.js";
import { OWN_WARS_HEADING, buildWarStatsBlock, describePeaceTalk } from "./warStatsPrompt.js";
import { beginAiRequestScope } from "./aiRequestControl.js";
import { answerOf, carriedCall, failureOf, payProfileOf, payerCallOf } from "./roundCarrier.js";

// A time skip the player's Agent was answering is over once the game stops
// simulating, so the Agent's `/skip` stops too (ADR 0008).
onSimulationsIdle(() => { void agentClient.finishSkip(); });
// A page that loads afresh has no skip running: whatever an earlier page left
// waiting in the Agent queue (a reload mid-skip) is dropped, so `/skip` neither
// answers it nor waits on it.
if (typeof window !== "undefined" && !import.meta.env?.VITE_OH_WEB) void agentClient.dropStaleSkips();

// main.jsx - AI chat module
// Supports Gemini, OpenAI, Anthropic, and OpenAI-compatible endpoints
// Usage: import { sendMessage, sendDiplomaticMessage, startChat, startDiplomaticChat, loadHistory, loadDiplomaticHistory, buildDiplomaticSystemPrompt } from './main.jsx'

// An entry with a blank model: the top of Gemini's default list (providerConfig.js).
const GEMINI_DEFAULT_MODEL = GEMINI_DEFAULT_CHAIN[0];
const ANTHROPIC_DEFAULT_MODEL = "claude-haiku-4-5";

// What each model has said about its context window (contextWindow.js), kept
// with the other AI settings. Storage is reached at every call rather than
// once: the harness installs its localStorage after this module has loaded,
// and a browser that refuses storage simply forgets between sessions.
const settingsStorage = {
    getItem: (key) => { try { return localStorage.getItem(key); } catch { return null; } },
    setItem: (key, value) => { try { localStorage.setItem(key, value); } catch { /* this session only */ } },
    removeItem: (key) => { try { localStorage.removeItem(key); } catch { /* nothing to forget */ } },
};
export const contextWindows = createContextWindowMemory(settingsStorage);
export const temperatureRefusals = createTemperatureMemory(settingsStorage);
// Which endpoints are KoboldCpp servers (koboldCpp.js), kept the same way: the
// one server that is sent an output limit when nobody named one.
export const koboldCppServers = createKoboldCppMemory(settingsStorage);

// One answer's word on what is serving an endpoint (koboldCpp.js
// saysKoboldCpp): a whole body, the envelope a stream was rebuilt into, a chunk
// of a chat's stream, or the model a request is about to name. Logged when it
// changes what is remembered, which for most installs is once.
const noteKoboldCpp = (endpoint, payload) => {
    const change = koboldCppServers.note(endpoint, payload);
    if (change === "learned") {
        logDebugEvent("ai", `KoboldCpp recognised at ${endpointOriginOf(endpoint)} and remembered: a call that starts from here on sends it max_tokens ${LOCAL_OUTPUT_LIMIT_TOKENS} when neither the task nor the entry names a limit.`, {
            model: String(payload?.model ?? ""),
        });
    } else if (change === "forgotten") {
        logDebugEvent("ai", `${endpointOriginOf(endpoint)} no longer answers as KoboldCpp: a call that starts from here on sends it no output limit of the game's.`, {
            model: String(payload?.model ?? ""),
        });
    }
};
// The same for a chat's stream, which is read chunk by chunk (streamTextSSE):
// the first chunk that says anything is the one heard.
const koboldCppChunkNoter = (endpoint) => {
    let heard = false;
    return (chunk) => {
        if (heard || saysKoboldCpp(chunk) === null) return;
        heard = true;
        noteKoboldCpp(endpoint, chunk);
    };
};
const OPENAI_API_ENDPOINT = "https://api.openai.com/v1";
const ANTHROPIC_API_ENDPOINT = "https://api.anthropic.com/v1";

const CHAT_MODEL_HINTS = [
    /^gpt/i,
    /^o\d/i,
    /claude/i,
    /gemini/i,
    /llama/i,
    /mistral/i,
    /mixtral/i,
    /qwen/i,
    /deepseek/i,
    /command/i,
    /phi/i,
];

const NON_CHAT_MODEL_HINTS = [
    /embedding/i,
    /moderation/i,
    /whisper/i,
    /tts/i,
    /transcribe/i,
    /speech/i,
    /image/i,
    /rerank/i,
];

function sleep(ms, signal) {
    if (signal?.aborted) {
        return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    }

    return new Promise((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timeoutId);
            reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
        };
        const timeoutId = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

const canRetryBeforeDeadline = (deadline, retryDelay) =>
    !Number.isFinite(deadline) || Date.now() + retryDelay < deadline;

function normalizeEndpoint(endpoint) {
    return (endpoint ?? "").trim().replace(/\/$/, "");
}

function normalizeGeminiModel(model) {
    return (model ?? "").replace(/^models\//, "").trim();
}

async function readErrorPayload(response) {
    const text = await response.text();

    if (!text) return {};

    try {
        return JSON.parse(text);
    } catch {
        return { rawText: text };
    }
}

// extractErrorMessage (what a failed response's body says) lives in
// providerErrors.js with the rest of the error reading, where it is tested.

// The body of a reply that claimed success. A 200 carrying a web page (a gateway
// landing page, a proxy's error screen) used to surface as JSON.parse's
// "Unexpected token '<', "<!doctype "... is not valid JSON" — true, and no help.
// And a body that stops partway, or never starts, is the connection closing
// before the answer was all there: said as that, not as "Unexpected end of
// JSON input", and marked like the same thing seen in a stream.
async function readJsonAnswer(response, providerLabel) {
    const text = await response.text();
    try {
        return JSON.parse(text);
    } catch (error) {
        const page = describeHtmlErrorPage(text, `${providerLabel} request failed (${response.status})`);
        if (page) throw new Error(page);
        if (isCutOffJsonBody(text)) throw connectionClosedError(error);
        throw error;
    }
}

// A stream that stopped before the provider said it had finished
// (streamAssembly.js marks the rebuilt envelope `closedEarly`): no finish
// reason, no [DONE], no error frame. For a structured answer that is a
// connection that closed, and it used to be read as a whole answer: half a tool
// call failed to parse, the task told the model its JSON was invalid and paid
// for a second request. It fails here instead, as the transport failure it is
// and marked like one.
//
// Unless what did arrive is a whole answer (toolResponsePayload.js
// unmarkedEndVerdict: the output function's call, or text holding one complete
// JSON payload), which is then used as it always was.
const failIfClosedEarly = (data, answerText = "", toolInput = null) => {
    if (data?.closedEarly && unmarkedEndVerdict({ structured: true, answerText, toolInput }) === "closed") throw connectionClosedError();
};

// The same ending under a reply in words: a conversation's, or a task's that
// answers in text. Words have no shape to be held to, and some gateways end
// every stream this way, with neither a finish reason nor [DONE]: failing here
// would fail every reply they send, where a reply that really was cut is at
// worst visibly cut short. So what arrived is the reply, as it was before the
// ending was looked at, and callAI is told so that the call's log says how the
// stream ended (`onUnmarkedEnd`). With nothing to keep, it is the closed
// connection it looks like. A body that breaks while it is read never gets
// this far: that throws, and fails as it did (asUnreachable).
const keepProseClosedEarly = (closedEarly, text, onUnmarkedEnd) => {
    if (!closedEarly) return;
    if (unmarkedEndVerdict({ structured: false, answerText: text }) === "closed") throw connectionClosedError();
    try { onUnmarkedEnd?.(); } catch { /* a listener must not cost the reply */ }
};

// Settings (per provider): an escape hatch for request-body fields the built-in
// UI doesn't expose (e.g. reasoning budget/effort limits). Shallow-merged last
// into the outgoing body, so a deliberately-set key can override a built-in
// one; a nested built-in object (e.g. Gemini's generationConfig) must be
// supplied whole to override any of its keys. Invalid input is ignored, not
// fatal — a malformed settings field should never break a turn.
function parseCustomParams(raw, providerLabel) {
    const trimmed = (raw ?? "").trim();
    if (!trimmed) return {};

    try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed;
        }
        if (providerLabel) console.warn(`${providerLabel} custom parameters must be a JSON object; ignoring.`);
    } catch (error) {
        // No label: a second reading of the same field (the request's log
        // line), which the provider path has already warned about.
        if (providerLabel) console.warn(`${providerLabel} custom parameters are not valid JSON; ignoring.`, error);
    }

    return {};
}

function pickLikelyChatModel(models) {
    const modelIds = models
    .map((entry) => entry?.id)
    .filter((id) => typeof id === "string" && id.trim());

    const preferredModel = modelIds.find((id) => (
        CHAT_MODEL_HINTS.some((pattern) => pattern.test(id))
        && !NON_CHAT_MODEL_HINTS.some((pattern) => pattern.test(id))
    ));

    if (preferredModel) return preferredModel;

    const safeFallbackModel = modelIds.find((id) => (
        !NON_CHAT_MODEL_HINTS.some((pattern) => pattern.test(id))
    ));

    return safeFallbackModel ?? modelIds[0] ?? "";
}

// Qwen/DeepSeek thinking models emit reasoning either in a separate field or inline in
// <think>...</think>. Strip the think block so we return the actual answer; an unclosed
// <think> means the stream was cut mid-thought, leaving no answer, so drop it too.
function stripThinking(value) {
    if (typeof value !== "string") return "";
    let out = value.replace(/<think>[\s\S]*?<\/think>/gi, "");
    const open = out.search(/<think>/i);
    if (open !== -1) out = out.slice(0, open);
    return out.trim();
}

// `reasoningFallback`: a reply in words whose content came back empty is given
// its reasoning rather than an error (#540). A structured task is NOT: its
// reasoning is the model planning, and handing that to the JSON reader as the
// answer is how a time skip failed with "$.events is required." over thirty
// thousand characters of thinking that had small JSON in it (a player's log,
// 2026-10-12). Such a task gets the content alone, and the reasoning beside it
// (extractOpenAIReasoning), marked as what it is.
function extractOpenAIMessageText(data, { reasoningFallback = true } = {}) {
    const message = data?.choices?.[0]?.message;
    const raw = message?.content;
    let text = "";

    if (typeof raw === "string") {
        text = raw;
    } else if (Array.isArray(raw)) {
        text = raw
        .map((part) => {
            if (typeof part === "string") return part;
            if (typeof part?.text === "string") return part.text;
            return "";
        })
        .join("");
    }

    text = stripThinking(text);
    // All reasoning, no answer (#540): fall back to the reasoning text rather than error.
    if (!text && reasoningFallback) text = stripThinking(message?.reasoning);
    return text;
}

// What the model thought, where the provider returns it apart from the answer:
// `reasoning` (OpenRouter and the gateways that follow it, and what a streamed
// answer is assembled into, streamAssembly.js) or `reasoning_content`
// (DeepSeek, GLM, llama.cpp), and a <think> block left in the content.
function extractOpenAIReasoning(data) {
    const message = data?.choices?.[0]?.message;
    const apart = [message?.reasoning, message?.reasoning_content].find((value) => typeof value === "string" && value.trim()) ?? "";
    const content = typeof message?.content === "string" ? message.content : "";
    const inline = [...content.matchAll(/<think>([\s\S]*?)(?:<\/think>|$)/gi)].map((match) => match[1]).join("\n");
    return [apart, inline].map((value) => String(value).trim()).filter(Boolean).join("\n");
}

function extractOpenAIToolInput(data, tool) {
    if (tool?.name === TIMELINE_CONSEQUENCE_TOOL_NAME) return collectTimelineConsequenceToolCalls(data?.choices?.[0]?.message?.tool_calls,tool);
    if (isPoliticalActorTool(tool)) return collectPoliticalActorToolCalls(data?.choices?.[0]?.message?.tool_calls,tool);
    const call = (data?.choices?.[0]?.message?.tool_calls ?? [])
    .find((entry) => entry?.function?.name === tool?.name);
    const args = call?.function?.arguments;
    if (args && typeof args === "object") return args;
    if (typeof args !== "string") return null;

    try {
        return JSON.parse(args);
    } catch {
        return null;
    }
}

function extractOpenAIToolRaw(data, tool) {
    const call = (data?.choices?.[0]?.message?.tool_calls ?? [])
    .find((entry) => entry?.function?.name === tool?.name);
    const args = call?.function?.arguments;
    return typeof args === "string" ? args : args ? JSON.stringify(args) : "";
}

function extractAnthropicText(data) {
    return (data?.content ?? [])
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n\n")
    .trim();
}

function extractAnthropicToolInput(data, tool) {
    const blocks = (data?.content ?? [])
        .filter((entry) => entry?.type === "tool_use" && entry?.name === tool?.name);
    if (!blocks.length) return null;
    if (tool?.name === TIMELINE_CONSEQUENCE_TOOL_NAME || isPoliticalActorTool(tool)) {
        const adapted = blocks.map((entry) => ({ function: { name: entry.name, arguments: entry.input } }));
        return tool.name === TIMELINE_CONSEQUENCE_TOOL_NAME
            ? collectTimelineConsequenceToolCalls(adapted, tool)
            : collectPoliticalActorToolCalls(adapted, tool);
    }
    const block = blocks[0];
    return block?.input && typeof block.input === "object" ? block.input : null;
}

function getGeminiUrl(model, apiKey) {
    return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${apiKey}`;
}

// The same call as an event stream. Used for the advisor (tokens to the UI) and
// for tool calls (keep-alive) — see the streaming comment in callGemini.
function getGeminiStreamUrl(model, apiKey) {
    return getGeminiUrl(model, apiKey).replace(":generateContent?", ":streamGenerateContent?alt=sse&");
}

// How a Gemini task's answer is asked for (as a function call, as streamed JSON
// text, or split around its lookup round) is geminiAnswer.js's, with why.

// Whether a task's first Fallback entry is Gemini asking for the answer as a
// call of the output function, the lookup functions declared beside it: the one
// request whose declarations Gemini can refuse for their size. A time skip
// weighs its riders against that (gameplay.js fitSkipRiders). `watched`: the
// skip's events are shown as they are written.
export const geminiDeclaresTaskFunction = (taskKey, { watched = false } = {}) => {
    try {
        const { entries, preferredEntryId } = resolveTaskFallbackEntries(taskKey);
        const entry = entries.find((candidate) => candidate.id === preferredEntryId) ?? entries[0];
        if (entry?.provider !== "gemini") return false;
        const model = normalizeGeminiModel(entry.model) || GEMINI_DEFAULT_MODEL;
        return !geminiAnswersAsText(model, { watched });
    } catch {
        return false;
    }
};

// AI calls go straight from the browser to the provider so the player's API key
// only ever reaches the provider — never a server or a community node. Direct is
// always tried first. Only when the page is served from a machine the player
// controls (localhost / the LAN box the Android client loads from) do we fall
// back to that trusted server's same-origin /api/ai/relay, and only for an
// endpoint that refused the direct call (self-hosted OpenAI-/Anthropic-style
// backends like Ollama or LM Studio rarely send browser CORS headers). On a
// hosted website there is no relay, so every call is direct-only and the key is
// never handed to anything but the provider. Gemini and native Anthropic were
// already direct — both allow browser calls explicitly.

// True when this page is served from a machine the player controls, i.e. a
// trusted same-origin relay is reachable. The LAN private ranges cover the
// Android client, which loads the UI from a local server on the home network.
function isLocallyServed() {
    if (typeof window === "undefined") return false;
    const host = window.location.hostname;
    if (!host) return false;
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".local")) return true;
    if (/^10\./.test(host)) return true;
    if (/^192\.168\./.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
    return false;
}

// What the structured-output ladder has learned about the endpoints in use this
// session (structuredMode.js). Session-scoped on purpose: it is an observation
// about how a gateway behaved just now, not a setting — the SETTING is the thing
// the player is offered once the evidence is consistent, and only they can
// change it.
const structuredModeObserver = createModeObserver();

// A call that started at one rung and succeeded lower down. Only a genuine drop
// teaches anything; succeeding where it began is the expected case.
function noteStructuredModeLanding(key, startedAt, landedAt, configured) {
    if (!key) return;
    const seen = structuredModeObserver.record(key, startedAt, landedAt);
    if (!seen) return;
    logDebugEvent("ai", `Structured output fell back to ${landedAt} for ${key}.`, {
        startedAt,
        timesSeen: seen.count,
    }, { verbose: true });
    // Announced, not acted on. The UI decides whether and how to ask; nothing
    // changes until the player says so.
    if (structuredModeObserver.shouldSuggest(key, configured)) {
        try {
            window.dispatchEvent(new CustomEvent("ai:structured-mode-suggestion", {
                detail: { key, mode: landedAt },
            }));
        } catch { /* no window (tests, workers) — the observation still stands */ }
    }
}

// Asked by the UI when it wants to know whether there is anything to offer.
// The evidence is kept per Fallback entry — the id is the observer's key — so
// the first entry with something to offer is the one asked about.
export const getStructuredModeSuggestion = () => {
    for (const entry of getResolvedFallbackList()) {
        const mode = structuredModeObserver.shouldSuggest(entry.id, entry.structuredMode);
        if (mode) return { key: entry.id, mode, label: entry.label };
    }
    return null;
};

// "No thanks" — remembered for the session so it does not ask again every turn.
export const declineStructuredModeSuggestion = (key, mode) => {
    structuredModeObserver.decline(key, mode);
};

// "Yes" — write the setting on that entry, then forget the evidence so a later
// change in the endpoint's behaviour is learned fresh rather than judged
// against stale data.
export const acceptStructuredModeSuggestion = (key, mode) => {
    updateEntry(key, { structuredMode: mode });
    structuredModeObserver.clear(key);
    logDebugEvent("ai", `Structured output set to ${mode} for a Fallback entry.`, { key });
};

const PAGE_IS_LOCAL = isLocallyServed();
// The Android app: no server and so no relay, but Capacitor's HTTP plugin makes
// a request from the app process, where CORS does not exist. It stands in for
// the relay for the same endpoints — a model on the LAN — with one difference
// the caller can see: the reply arrives whole, not streamed (native/http.js).
const NATIVE_HTTP = Boolean(import.meta.env.VITE_OH_NATIVE) && nativeHttpAvailable();// Endpoints that have already proven they need the relay (no browser CORS) —
// remembered so we skip the doomed direct attempt on later calls. Proven means
// the relay then answered, and the memory lapses (relayOrigins.js): a network
// blip used to make an endpoint relay-only until a reload.
const relayOnlyOrigins = createRelayOnlyOrigins();

function endpointOrigin(url) {
    try {
        return new URL(url, typeof window !== "undefined" ? window.location.href : undefined).origin;
    } catch {
        return url;
    }
}

// True when the endpoint lives on the player's own machine or LAN (Ollama, LM
// Studio, a home gateway). Such a backend IS reachable from a hosted https page —
// the fetch starts in the player's own browser, and neither mixed content nor
// Private Network Access blocks it — but the browser discards the reply unless the
// backend echoes an Access-Control-Allow-Origin for this site. Stock Ollama does
// not, which is the whole reason a local model appears "broken" on the website.
function isLocalEndpoint(url) {
    try {
        return isLocalHostname(new URL(url, typeof window !== "undefined" ? window.location.href : undefined).hostname);
    } catch {
        return false;
    }
}

// A stream the relay has to cut off partway reads as a bare network error;
// withRelayCutoffHint makes it say what happened (relayResponse.js). When the
// relay refuses this device outright, the endpoint is no longer pinned to it,
// so the next call tries direct again rather than going straight back to a
// refusal (the model may allow this site by then; or the relay may).
//
// And when the relay could not connect to the endpoint at all, that is thrown
// here as the failure it is, the way fetch() itself fails on a server that is
// not there: the relay's 502 used to reach the provider paths as a busy
// gateway's, and each waited fifteen seconds to ask a dead server again.
const relayFetch = async (url, { method = "POST", headers = {}, payload, signal } = {}) => {
    const response = await fetch("/api/ai/relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, method, headers, payload }),
        signal,
    });
    if (isRelayRefusal(response)) relayOnlyOrigins.delete(endpointOrigin(url));
    if (isRelayUnreachable(response)) {
        const error = unreachableServerError(endpointOrigin(url), (await relayUnreachableReason(response)) || String(response.status));
        error.transportStatus = response.status;
        throw error;
    }
    return withRelayCutoffHint(response, signal);
};

const directFetch = (url, { method = "POST", headers = {}, payload, signal } = {}) =>
    fetch(url, {
        method,
        headers,
        ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
        signal,
    });

// fetch() rejects with a TypeError on a CORS or network failure (an HTTP error
// status still resolves). An abort rejects with an AbortError, which must not
// trigger the relay fallback.
async function providerFetch(url, options = {}) {
    const origin = endpointOrigin(url);
    const send = (route, request) => observeProviderTransport(route, request, options.onTransport, {streamRequested: options.payload?.stream === true});

    if (PAGE_IS_LOCAL && relayOnlyOrigins.has(origin)) {
        return relayOnlyOrigins.remember(origin, await send("relay", () => relayFetch(url, options)));
    }
    // In the app, a backend on the player's own network goes native first: stock
    // Ollama and LM Studio send no CORS headers, so the direct attempt is doomed
    // and would only cost the request. Anything else proves it first.
    if (NATIVE_HTTP && (relayOnlyOrigins.has(origin) || isLocalEndpoint(url))) {
        return relayOnlyOrigins.remember(origin, await send("native", () => nativeHttpFetch(url, options)));
    }
    try {
        return await send("direct", () => directFetch(url, options));
    } catch (error) {
        const aborted = options.signal?.aborted || error?.name === "AbortError";
        if (PAGE_IS_LOCAL && !aborted && error instanceof TypeError) {
            return relayOnlyOrigins.remember(origin, await send("relay", () => relayFetch(url, options)));
        }
        if (NATIVE_HTTP && !aborted && error instanceof TypeError) {
            return relayOnlyOrigins.remember(origin, await send("native", () => nativeHttpFetch(url, options)));
        }
        // Hosted page, local backend, and the browser rejected the reply: this is
        // almost always the backend not allowing this origin, and "Failed to fetch"
        // is indistinguishable from the network being down. Say what to actually do.
        if (!PAGE_IS_LOCAL && !aborted && error instanceof TypeError && isLocalEndpoint(url)) {
            const site = typeof window !== "undefined" ? window.location.origin : "this site";
            throw new Error(
                `${origin} refused the browser's request. A local AI server has to allow this site's ` +
                `origin before ${site} can use it: restart Ollama with OLLAMA_ORIGINS=${site} ` +
                `(LM Studio: turn on CORS in its server settings), then try again. ` +
                `The desktop app needs no such setup.`,
            );
        }
        throw error;
    }
}

// Generic SSE text streamer for the CHAT path (the advisor). Reads `data:` lines,
// pulls each provider's incremental text via extractDelta, forwards it to
// onChunk(delta, fullSoFar), and returns the full accumulated text. Used ONLY
// for non-tool calls that pass an onChunk callback; tool/JSON tasks keep the
// buffered path so the whole structured object is still parsed at once. The
// onChunk call is wrapped so a throwing UI callback can never break the stream.
// Returns { text, reasoning }: the streamed ANSWER, and separately whatever the
// model streamed as chain of thought.
//
// Reasoning is fully supported and completely excluded from the reply — the same
// contract the Anthropic path has always had ("thinking blocks are filtered out
// by extractAnthropicText, which only reads text blocks"). It is returned only so
// the caller can tell "the model thought but never answered" from "the model
// returned nothing at all", which are different problems with different fixes.
// What to tell the player when a provider returns nothing at all.
//
// By this point the all-reasoning case has already been retried once with the
// token cap lifted, so reaching here means the model produced no answer even
// with room to think — a model or endpoint problem, not a setting to toggle.
// Deliberately does NOT suggest turning reasoning off: reasoning is supported,
// and the answer is to give it room, which the retry already did.
// Builds the error the advisor shows AND the debug report behind its Copy
// button. The message alone was never enough to act on: the interesting part is
// what the provider actually sent, which is otherwise discarded the moment the
// stream ends.
//
// The API key and the endpoint host are never included — those come from
// headers and settings, and nothing here reads them. What IS included is model
// output: the tail of the chain of thought and a few raw stream frames, because
// without them an unfamiliar gateway's shape cannot be diagnosed at all. That
// output can quote the campaign, so the UI warns before it is shared.
function aiFailureError(message, diagnostics) {
    const error = new Error(message);
    error.diagnostics = diagnostics;
    return error;
}

function emptyReplyMessage(providerLabel) {
    return `${providerLabel} returned no answer, even after being given more room to think. `
        + `The model may be out of context, or the endpoint may have dropped the response. `
        + `Try sending a shorter message, or check the model is loaded and healthy.`;
}

// errorPayloadText / isBusyErrorPayload / busyProviderMessage /
// providerErrorReplyMessage live in providerErrors.js (imported at the top of
// this file) so they can be unit-tested: nothing in main.jsx can be, and
// deciding whether a provider is merely busy is exactly the kind of string
// handling that needs to be. See that file for why it exists at all.

// The error every streaming path throws when the stream ended with no answer.
// If the provider said why, say what it said; otherwise fall back to the
// caller's own wording. Written once because all four streaming call sites had
// the same blind spot — Anthropic's overloaded_error and Gemini's UNAVAILABLE
// arrive exactly like the OpenAI-compatible one above, inside the stream.
function streamFailureError(providerLabel, streamResult, { retried = false, fallbackMessage } = {}) {
    const detail = errorPayloadText(streamResult.streamError);
    const busy = isBusyErrorPayload(streamResult.streamError);
    const error = aiFailureError(
        streamResult.streamError
            ? (busy ? busyProviderMessage(providerLabel, detail, retried) : providerErrorReplyMessage(providerLabel, detail))
            : fallbackMessage,
        {
            provider: providerLabel,
            mode: "streaming chat",
            ...(streamResult.streamError ? { providerError: detail || "(no message)", retriedAfterOverload: retried } : {}),
            finishReason: streamResult.finishReason || "(none reported)",
            streamFrames: streamResult.frames,
            sampleFrames: streamResult.sample,
        },
    );
    // The provider's own refusal says whether another Fallback entry is worth
    // asking; a stream that simply came back empty does not.
    if (streamResult.streamError) error.providerFailure = classifyProviderFailure({ payload: streamResult.streamError });
    return error;
}

// One retry, five seconds later. Long enough for a load spike to pass, short
// enough that the player is not left watching the dots — and capped at one, so a
// provider that is genuinely down fails with a real message and a Retry button
// rather than stalling the turn.
const OVERLOADED_RETRY_DELAY = 5000;

// Transient gateway failures worth another go. 502 and 504 are here because a
// proxy or edge having a bad moment is exactly as temporary as a 503, and
// providerErrors.js has ALWAYS treated all four as "busy" when they arrive
// inside a stream — this just makes the HTTP status agree with the stream frame.
// Without it a 502 threw immediately while an identical 502 delivered as a frame
// got three attempts, and a single gateway hiccup cost a chat reply or a turn.
// 529 is Anthropic's own status for overloaded_error, the same thing again.
const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504, 529]);

// One of the statuses above: wait and go round again, or throw an error that
// says why, for the Fallback list. A spent quota never retries — every
// provider but Gemini used to retry it three times, OpenAI's insufficient_quota
// included — and how often busy and Rate limited retry is the list's rule
// (shouldRetryProviderFailure), so every provider path agrees. Gemini has its
// own (callGemini), because its messages name its quotas.
async function retryOrFailByStatus(response, { attempt, retries, retryDelay, deadline, signal, canFallBack, rateLimitPolicy, providerLabel }) {
    const payload = await readErrorPayload(response);
    const failure = classifyProviderFailure({ status: response.status, payload });
    const details = extractErrorMessage(payload, "");
    if (failure.kind === "spent") {
        throw providerFailureError(`${providerLabel} says the quota or balance on this key is used up. ${details}`.trim(), failure);
    }
    const wait = failure.kind === "rateLimited" ? (failure.waitMs ?? retryDelay) : retryDelay;
    if (!shouldRetryProviderFailure({ failure, attempt, retries, canFallBack, rateLimitPolicy }) || !canRetryBeforeDeadline(deadline, wait)) {
        const message = failure.kind === "rateLimited"
            ? `${providerLabel} is rate limiting this key after ${attempt} attempt${attempt === 1 ? "" : "s"}. ${details}`.trim()
            : extractErrorMessage(payload, `${providerLabel} is busy right now. Try again in a moment.`);
        throw providerFailureError(message, failure);
    }
    console.warn(`${providerLabel} ${failure.kind === "rateLimited" ? "is rate limiting" : "is busy"}. Retrying in ${wait / 1000}s... (attempt ${attempt}/${retries})`);
    await sleep(wait, signal);
}

// A frame that says the reply is over, in each provider's words: a finish
// reason (OpenAI-style, Gemini), Anthropic's stop reason or message_stop, or
// the provider saying why there is none (an error, a prompt Gemini refused).
const frameEndsReply = (json) => Boolean(
    json?.choices?.[0]?.finish_reason
    || json?.candidates?.[0]?.finishReason
    || json?.promptFeedback?.blockReason
    || json?.delta?.stop_reason
    || json?.type === "message_stop"
    || json?.type === "error"
    || json?.error,
);

async function streamTextSSE(response, extractDelta, onChunk, onFrame = null, onUnmarkedEnd = null) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    let reasoning = "";
    // Diagnostics for the failure case only. finish_reason is the single most
    // useful field when a reply comes back empty ("length" means it hit the
    // token cap mid-thought), and a sample of the raw frames is what makes an
    // unfamiliar gateway's shape debuggable at all — we cannot guess the field
    // names a new backend invents.
    let finishReason = "";
    let frames = 0;
    let streamError = null;
    // The provider said the reply was over (frameEndsReply, or the [DONE] line).
    let finished = false;
    const sample = [];
    // What the provider said the answer cost (usageStats.js createStreamUsage),
    // handed back as the envelope a buffered answer is read from.
    const streamUsage = createStreamUsage();
    try {
        for (;;) {
            const { done, value } = await reader.read();
            // The last line is read even when no newline follows it: it can be
            // the frame with the finish reason, or the [DONE] itself.
            buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = done ? "" : (lines.pop() ?? "");
            let sawDone = false;
            for (const line of lines) {
                if (!line.startsWith("data:")) continue;
                const payload = line.slice(5).trim();
                if (payload === "[DONE]") {
                    finished = true;
                    sawDone = true;
                    break;
                }
                if (!payload) continue;
                let json;
                try { json = JSON.parse(payload); } catch { continue; }
                frames += 1;
                if (frameEndsReply(json)) finished = true;
                if (json?.type === "message_stop") sawDone = true;
                streamUsage.note(json);
                // A chat that may call a lookup function (chatLookupsFor) hands
                // every frame to the reducer assembling those calls as well.
                if (onFrame) { try { onFrame(json); } catch { /* a collector must not break the stream */ } }
                // An error object in place of a delta: the provider gave up
                // mid-stream. Keep the FIRST one — it is the cause; anything
                // after it is fallout.
                if (!streamError && json?.error) streamError = json.error;
                const reportedFinish = json?.choices?.[0]?.finish_reason
                    || json?.delta?.stop_reason
                    || json?.candidates?.[0]?.finishReason;
                if (reportedFinish) finishReason = reportedFinish;
                // Keep the first few frames and nothing more: enough to show the
                // shape a gateway is using, small enough to paste into a report.
                if (sample.length < 3) sample.push(payload.slice(0, 400));
                // An extractor may return a plain string (content only) or
                // { content, reasoning } — the providers that separate the two.
                const delta = extractDelta(json);
                const contentDelta = typeof delta === "string" ? delta : (delta?.content ?? "");
                const reasoningDelta = typeof delta === "string" ? "" : (delta?.reasoning ?? "");
                if (reasoningDelta) reasoning += reasoningDelta;
                if (contentDelta) { full += contentDelta; try { onChunk(contentDelta, full); } catch { /* UI callback must not break the stream */ } }
            }
            if (done || sawDone) {
                if (!done) reader.cancel().catch(() => {});
                break;
            }
        }
    } finally {
        try { reader.releaseLock(); } catch { /* already closed */ }
    }

    // Inline <think> blocks arrive as ordinary content, so the streamed preview
    // shows them; strip them from what is RETURNED, which is what gets persisted
    // and re-read on reload. An unclosed block means the stream was cut
    // mid-thought and there is no answer in there at all.
    const text = stripThinking(full);

    // The stream just stopped: the provider never said the reply was over, nor
    // why it was not. What arrived is kept as the reply all the same, and the
    // call's log says how the stream ended; with nothing to keep, the call
    // fails as a closed connection (keepProseClosedEarly has the reasons).
    // Thinking with no answer after it counts as something that arrived: it
    // goes back to the caller like any other reply with no answer in it, and
    // the caller does what it always did with one (the OpenAI-style caller
    // gives the model more room and asks once more).
    keepProseClosedEarly(!finished, text || reasoning, onUnmarkedEnd);

    return {
        text,
        reasoning: reasoning.trim(),
        finishReason,
        frames,
        streamError,
        sample,
        usage: streamUsage.envelope(),
    };
}

// A chat that may call lookup functions: the advisor, when its game has groups
// (advisorGroupLookups below). The functions are declared, the model answers in
// text or asks, and its text streams to the UI either way; each provider path
// collects the calls from the same stream (the streamAssembly.js reducers) and
// hands back { chatText, lookupCalls } when the model asked. runWithLookups
// answers and asks again, and gives the caller the text. `refused`: the
// endpoint refused function declarations, so none are sent and any earlier
// lookup rounds go as text (toolTurns.js flattenLookupRounds).
const chatLookupsFor = (tool, onChunk, lookupTools, refused) => (
    !tool && onChunk && !refused && Array.isArray(lookupTools) && lookupTools.length ? lookupTools : []
);
// Whether a call is such a chat at all, refused or not.
const isLookupChat = (tool, onChunk, lookupTools) => chatLookupsFor(tool, onChunk, lookupTools, false).length > 0;

// One incremental text chunk per provider's stream event. NOTE: joinGeminiParts
// trims, which would swallow the leading space of each chunk and run words
// together — so join the streamed parts WITHOUT trimming.
const geminiStreamDelta = (json) =>
    (json?.candidates?.[0]?.content?.parts ?? []).map((part) => part?.text ?? "").join("");
// Thinking models (Qwen3, DeepSeek-R1, and the gateways in front of them) stream
// their chain of thought in a field beside content: `reasoning_content` is the
// DeepSeek/vLLM spelling, `reasoning` the OpenRouter one. Reading only `content`
// is what made an all-reasoning reply look like an empty one (#540).
const openaiStreamDelta = (json) => {
    const delta = json?.choices?.[0]?.delta;
    return {
        content: typeof delta?.content === "string" ? delta.content : "",
        reasoning: typeof delta?.reasoning_content === "string"
            ? delta.reasoning_content
            : (typeof delta?.reasoning === "string" ? delta.reasoning : ""),
    };
};
const anthropicStreamDelta = (json) => {
    if (json?.type !== "content_block_delta") return "";
    if (json?.delta?.type === "text_delta") return { content: json.delta.text || "", reasoning: "" };
    // Extended thinking arrives as its own delta type; keep it for the same
    // all-reasoning-no-answer fallback the OpenAI-compatible path gets.
    if (json?.delta?.type === "thinking_delta") return { content: "", reasoning: json.delta.thinking || "" };
    return "";
};

// The conversation is kept in Gemini's shape ({ role, parts }) and rendered per
// provider here. Text turns render as they always did; a lookup round (a model
// turn of functionCall parts answered by a user turn of functionResponse
// parts, toolTurns.js) renders as that provider's tool-call exchange.
function toOpenAIMessages(systemPrompt, history) {
    return openAiMessagesFromHistory(systemPrompt, history);
}

function toAnthropicMessages(history) {
    return anthropicMessagesFromHistory(history);
}

// An error that says how the call failed, for the Fallback list
// (fallbackRunner.js): Spent, Unusable, Rate limited, busy or other. Only the
// first four move a call to the next entry.
function providerFailureError(message, failure, extra = {}) {
    const error = Object.assign(new Error(message), extra);
    error.providerFailure = failure;
    return error;
}

// The same, for a response the provider refused outright: a request too big
// for the model's window gets the message that says so and names the fix
// (contextWindowMessage), whatever words the provider used.
const refusedRequestError = (providerLabel, message, failure, requestChars = 0) => providerFailureError(
    failure?.kind === "tooBig" ? contextWindowMessage(providerLabel, message, requestChars) : message,
    failure,
);

// Every provider loop ends in an answer or a throw: a one-shot retry inside it
// (an overload mid-stream, a step down the structured-output ladder) only goes
// round while an attempt is left. A loop that runs out anyway used to return
// undefined, which passed for an answer and cleared the busy mark; it says so
// instead, as busy, so the Fallback list moves on.
const retriesSpentError = (providerLabel, retries) => providerFailureError(
    `${providerLabel} gave no answer after ${retries} attempts. Try again in a minute.`,
    { kind: "busy", reason: "busy" },
);

// Spent and Unusable: no retry, and none of a provider's own concessions
// (streaming off, a lower structured-output rung) can fix them either.
const waitingCannotFix = (failure) => failure.kind === "unusable" || failure.kind === "spent";

// A server the browser could not reach at all (a local model that is not
// running, the network down) is busy for the Fallback list: worth skipping for a
// minute, and worth trying again after. isUnreachableError and isBrokenBodyError
// (providerErrors.js) read the browsers' own wording for it.

// An entry that is missing what its provider needs cannot answer until the
// player edits it — the same as a rejected key.
const missingSetupError = (message, reason) => providerFailureError(message, { kind: "unusable", reason });

// The model one call runs with: the Fallback entry's own (typed, or discovered
// below). Recorded afterwards so the model fields can suggest what was used.
async function resolveModel(provider, options = {}) {
    const model = await resolveConfiguredModel(provider, options);
    saveRecentModel(provider, model);
    return model;
}

// A model discovered from a server's /models list, per entry, for the session.
// Never written into the entry: a blank model means "whatever the server
// serves", and should keep meaning that when the server's list changes.
const discoveredModels = new Map(); // entry id -> model id

async function resolveConfiguredModel(provider, { entrySettings, endpoint = "", headers = {}, fallbackModel = "", providerLabel, signal } = {}) {
    const configuredModel = String(entrySettings?.model ?? "").trim();

    if (configuredModel) {
        if (provider === "gemini") return normalizeGeminiModel(configuredModel);
        return matchServedModel(provider, configuredModel, { endpoint, headers, providerLabel, signal });
    }

    if (fallbackModel) {
        return fallbackModel;
    }

    if (!providerSupportsModelDiscovery(provider)) {
        throw missingSetupError(`Go to **settings** and enter a model for ${providerLabel}.`, "no model set");
    }

    const normalizedEndpoint = normalizeEndpoint(endpoint);

    if (!normalizedEndpoint) {
        throw missingSetupError(`Go to **settings** and enter an endpoint for ${providerLabel}.`, "no endpoint set");
    }

    const cached = entrySettings?.id ? discoveredModels.get(entrySettings.id) : "";
    if (cached) return cached;

    try {
        const response = await providerFetch(`${normalizedEndpoint}/models`, { method: "GET", headers, signal });

        if (!response.ok) {
            const payload = await readErrorPayload(response);
            throw new Error(extractErrorMessage(payload, `Could not load models from ${providerLabel}.`));
        }

        const data = await response.json();
        const discoveredModel = pickLikelyChatModel(data?.data ?? []);

        if (!discoveredModel) {
            throw new Error(`No models were returned by ${providerLabel}.`);
        }

        console.log(`Auto-detected ${providerLabel} model:`, discoveredModel);
        if (entrySettings?.id) discoveredModels.set(entrySettings.id, discoveredModel);
        return discoveredModel;
    } catch (error) {
        if (signal?.aborted) throw signal.reason ?? error;
        console.warn(`Could not auto-detect model for ${providerLabel}:`, error);
        // A server that cannot be reached may come back; one that answers
        // with no models needs the player.
        throw providerFailureError(
            `Could not auto-detect a model for ${providerLabel}. Enter a model manually in **settings**.`,
            isUnreachableError(error) ? couldNotBeReached() : { kind: "unusable", reason: "no model found on the server" },
        );
    }
}

// Issue #721. A configured id that names a model FILE (see modelIds.js) is
// checked against the server's own /models list before it is sent: classic
// llama-server reports its -m path as the model id, the game remembers and
// suggests that id, and the same server in router mode only answers to the
// model's NAME. Exact matches win, so servers whose ids really are paths are
// untouched; with no list, or no match, the configured id goes out unchanged —
// exactly what happened before this existed. Every other id skips all of it.
//
// Cached per endpoint for a minute: one lookup covers a whole turn's worth of
// task calls rather than one per call, and a model the player loads into the
// router mid-session is picked up within the minute.
const SERVED_MODELS_TTL_MS = 60 * 1000;
const servedModelsCache = new Map(); // endpoint -> { at, ids }
// A turn makes many task calls; say it once per model, not on every one of them.
const warnedServedModels = new Set();
const warnServedModelOnce = (key, message) => {
    if (warnedServedModels.has(key)) return;
    warnedServedModels.add(key);
    console.warn(message);
};

async function listServedModelIds(endpoint, headers, signal) {
    const cached = servedModelsCache.get(endpoint);
    if (cached && Date.now() - cached.at < SERVED_MODELS_TTL_MS) return cached.ids;
    const response = await providerFetch(`${endpoint}/models`, { method: "GET", headers, signal });
    if (!response.ok) return null;
    const data = await response.json();
    const ids = (data?.data ?? [])
        .map((entry) => entry?.id)
        .filter((id) => typeof id === "string" && id.trim());
    servedModelsCache.set(endpoint, { at: Date.now(), ids });
    return ids;
}

async function matchServedModel(provider, configuredModel, { endpoint = "", headers = {}, providerLabel = provider, signal } = {}) {
    if (!providerSupportsModelDiscovery(provider) || !looksLikeModelFilePath(configuredModel)) return configuredModel;
    const normalizedEndpoint = normalizeEndpoint(endpoint);
    if (!normalizedEndpoint) return configuredModel;

    let served;
    try {
        served = await listServedModelIds(normalizedEndpoint, headers, signal);
    } catch (error) {
        if (signal?.aborted) throw signal.reason ?? error;
        return configuredModel; // no list, no guess
    }

    const match = resolveServedModelId(configuredModel, served);
    if (match && match !== configuredModel) {
        warnServedModelOnce(`${normalizedEndpoint}|${configuredModel}|${match}`, `[ai] ${providerLabel} does not serve "${configuredModel}"; using "${match}", the same model by name.`);
        return match;
    }
    if (!match && served?.length) {
        warnServedModelOnce(`${normalizedEndpoint}|${configuredModel}|`, `[ai] ${providerLabel} does not serve "${configuredModel}". It offers: ${served.join(", ")}.`);
    }
    return configuredModel;
}

async function callGemini(systemPrompt, history, {
    canFallBack = false,
    deadline,
    entrySettings,
    maxTokens = 8192,
    onActivity,
    onChunk,
    onReceived,
    onRequest,
    onSend,
    onToolStream,
    onTransport,
    onUnmarkedEnd,
    onUsage,
    politicalWorldBeforeProviderRequest,
    rateLimitPolicy = "next",
    retries = 3,
    retryDelay = 15000,
    onModel,
    signal,
    tool,
    taskKey = "",
    lookupTools,
    requireOutputTool = false,
    lookupRoundsAnswered = 0,
    reasoningEnabled,
} = {}) {
    const wantsReasoning = typeof reasoningEnabled === "boolean" ? reasoningEnabled : getReasoningEnabled();
    const settings = entrySettings;
    const apiKey = settings.apiKey.trim();

    if (!apiKey) {
        throw missingSetupError("Go to **settings** and paste your Gemini API key - you can get it at https://aistudio.google.com/app/apikey", "no API key");
    }

    const model = await resolveModel("gemini", {
        entrySettings,
        fallbackModel: GEMINI_DEFAULT_MODEL,
        providerLabel: "Gemini",
        signal,
    });
    onModel?.(model);

    const customParams = parseCustomParams(settings.customParams, "Gemini");
    const samplingConfig = temperatureBody(taskKey);
    const paced = isGeminiPoliticalPacedTask(taskKey);

    // Sorted once for every retryable status either path below can see, so the
    // Fallback list and the retry count agree (shouldRetryProviderFailure).
    // Chat waits less for a busy model than a turn does: a player is watching.
    let pacing = null;
    const retryFailure = async (status, payload, attempt, busyDelay = retryDelay) => {
        const failure = classifyProviderFailure({ status, payload });
        if (failure.kind === "rateLimited") pacing?.cooldown(failure.waitMs);
        const details = extractErrorMessage(payload, `Gemini returned ${status}.`);
        if (failure.kind === "spent") {
            throw providerFailureError(`Gemini returned 429: the allowance or balance on this key is used up. ${details}`.trim(), failure);
        }
        // Honour the provider's own RetryInfo when it sent one; it knows the
        // window better than a fixed guess does.
        const wait = failure.kind === "rateLimited" ? (failure.waitMs ?? (pacing ? 60000 : retryDelay)) : busyDelay;
        if (!shouldRetryProviderFailure({ failure, attempt, retries, canFallBack, rateLimitPolicy }) || !canRetryBeforeDeadline(deadline, wait)) {
            if (failure.kind === "rateLimited") {
                throw providerFailureError(
                    `Gemini is rate limiting this key after ${attempt} attempt${attempt === 1 ? "" : "s"}. ${details} `
                    + "Wait a minute and try again, or lower the request rate in Settings.".trim(),
                    failure,
                );
            }
            if (failure.kind === "busy") {
                throw providerFailureError(`Gemini is temporarily unavailable after ${attempt} attempt${attempt === 1 ? "" : "s"}. Try again in a minute.`, failure);
            }
            throw refusedRequestError("Gemini", extractErrorMessage(payload, `Gemini API request failed (${status})`), failure);
        }
        console.warn(`[ai] Gemini ${failure.kind === "rateLimited" ? "rate limited" : "is busy"}. Retrying in ${wait / 1000}s... (attempt ${attempt}/${retries})`);
        // The shared gate owns the 429 wait, rather than a separate sleep.
        if (!pacing || failure.kind !== "rateLimited") await sleep(wait, signal);
    };
    const retryOrFail = async (response, attempt, busyDelay = retryDelay) =>
        retryFailure(response.status, await readErrorPayload(response), attempt, busyDelay);

    // Advisor/chat streaming: with an onChunk callback (and no tool), use the
    // streaming endpoint so the reply appears token-by-token. maxOutputTokens
    // caps this reply at the requested budget — the buffered jump path below
    // deliberately sends NO cap so long simulations are never truncated.
    if (onChunk && !tool) {
        const streamUrl = getGeminiStreamUrl(model, apiKey);
        // A busy or Rate limited status is retried as the Fallback list's rule
        // says (one retry when there is somewhere to fall back to). An
        // overloaded error INSIDE the stream arrives as an HTTP 200, never
        // reaches that check, and gets its own single retry.
        let retriedInStream = false;
        let chatToolsRefused = false;
        for (let pass = 1; ; pass += 1) {
            const chatTools = chatLookupsFor(tool, onChunk, lookupTools, chatToolsRefused);
            const response = await fetch(streamUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    system_instruction: { parts: [{ text: systemPrompt }] },
                    contents: geminiContentsFromHistory(chatToolsRefused ? flattenLookupRounds(history) : history),
                    generationConfig: {
                        maxOutputTokens: Math.max(1, Number(maxTokens) || 8192),
                        ...samplingConfig,
                        ...(wantsReasoning ? { thinkingConfig: { thinkingBudget: 8192 } } : {}),
                    },
                    ...customParams,
                    ...(chatTools.length ? {
                        tools: [{ functionDeclarations: chatTools.map((entry) => ({
                            name: entry.name,
                            description: entry.description,
                            parameters: toGeminiSchema(entry.schema),
                        })) }],
                        // Free to answer or ask; on the round that must answer, only answer.
                        toolConfig: { functionCallingConfig: { mode: requireOutputTool ? "NONE" : "AUTO" } },
                    } : {}),
                }),
                signal,
            });
            onRequest?.(response.status);
            if (RETRYABLE_HTTP_STATUSES.has(response.status)) {
                await retryOrFail(response, pass, OVERLOADED_RETRY_DELAY);
                continue;
            }
            if (!response.ok) {
                const payload = await readErrorPayload(response);
                const failure = classifyProviderFailure({ status: response.status, payload });
                // The advisor's lookup functions, refused: ask again without them,
                // once, with any earlier lookup rounds as text.
                if ([400, 422].includes(response.status) && !chatToolsRefused && isLookupChat(tool, onChunk, lookupTools) && !waitingCannotFix(failure)) {
                    chatToolsRefused = true;
                    console.warn("[ai] Gemini refused the advisor's lookup functions; asking again without them.");
                    continue;
                }
                throw refusedRequestError("Gemini",
                    extractErrorMessage(payload, `Gemini API request failed (${response.status})`),
                    failure,
                );
            }
            const callState = chatTools.length && !requireOutputTool ? createGeminiStreamState() : null;
            const streamResult = await streamTextSSE(response, geminiStreamDelta, onChunk, callState ? (frame) => applyGeminiFrame(callState, frame) : null, onUnmarkedEnd);
            // The usage goes on the call's record as a buffered answer's does.
            if (streamResult.usage) onUsage?.(streamResult.usage);
            const chatCalls = callState ? lookupCallsFromGemini(finishGeminiStream(callState), "") : [];
            if (chatCalls.length) return { chatText: streamResult.text, lookupCalls: chatCalls };
            if (streamResult.text) return streamResult.text;
            if (!retriedInStream && isBusyErrorPayload(streamResult.streamError) && canRetryBeforeDeadline(deadline, OVERLOADED_RETRY_DELAY)) {
                retriedInStream = true;
                console.warn(`[ai] Gemini reported "${errorPayloadText(streamResult.streamError)}" mid-stream; retrying once in ${OVERLOADED_RETRY_DELAY / 1000}s`);
                await sleep(OVERLOADED_RETRY_DELAY, signal);
                continue;
            }
            throw streamFailureError("Gemini", streamResult, {
                retried: retriedInStream,
                fallbackMessage: "Gemini response did not contain text.",
            });
        }
    }

    // A task's answer, or a reply in words with no output function: the
    // requests and their forms are geminiAnswer.js's (askGeminiAnswer), the
    // provider's own rules and errors handed to it here.
    if (paced) pacing = geminiPoliticalPacer.open({apiKey,model,limit:geminiPoliticalPacingSettings.get(model)});
    try {
        return await askGeminiAnswer({
            fetch: async (url, init) => {
                if (!pacing) return fetch(url, init);
                return pacing.request({signal,deadline,beforeSend:politicalWorldBeforeProviderRequest,
                    onWait: row => onTransport?.({stage:"quota-wait",...row})},sentAt=>{
                    onSend?.();
                    return observeProviderTransport("direct",()=>fetch(url,init),event=>onTransport?.({
                        ...event,...(event?.stage==="send"?{sentAt}:{})
                    }),{streamRequested:Boolean(tool)});
                });
            },
            url: (stream) => (stream ? getGeminiStreamUrl(model, apiKey) : getGeminiUrl(model, apiKey)),
            retryOrFail: (response, attempt) => retryOrFail(response, attempt),
            // A quota error inside an HTTP 200 stream is still a quota error.
            retryStreamQuota: pacing ? async (error,attempt) => {
                const status=Number(error?.code)||(String(error?.status).toUpperCase()==="RESOURCE_EXHAUSTED"?429:0);
                if(status!==429)return false;
                await retryFailure(status,{error},attempt);
                return true;
            } : undefined,
            sleep: (ms) => sleep(ms, signal),
            readErrorPayload,
            readJsonAnswer: (response) => readJsonAnswer(response, "Gemini"),
            refusedRequestError: (message, failure) => refusedRequestError("Gemini", message, failure),
            retriesSpentError: () => retriesSpentError("Gemini", retries),
            failIfClosedEarly: (data, text) => failIfClosedEarly(data, text),
            keepProseClosedEarly: (closedEarly, text) => keepProseClosedEarly(closedEarly, text, onUnmarkedEnd),
            canRetryBeforeDeadline: (delayMs) => canRetryBeforeDeadline(deadline, delayMs),
            waitingCannotFix,
            retryableStatuses: RETRYABLE_HTTP_STATUSES,
            overloadedRetryDelay: OVERLOADED_RETRY_DELAY,
        }, {
            model,
            systemPrompt,
            history,
            tool,
            lookupTools,
            requireOutputTool,
            lookupRoundsAnswered,
            retries,
            generationConfig: {
                ...samplingConfig,
                ...(wantsReasoning ? { thinkingConfig: { thinkingBudget: 8192 } } : {}),
            },
            customParams,
            signal,
            onActivity,
            onReceived,
            onRequest,
            onSend: pacing ? undefined : onSend,
            onToolStream,
            onUsage,
        });
    } catch (error) {
        // Stop unsent siblings only for a bucket-terminal provider failure. A
        // cancellation or single-request limit belongs to its own call.
        const failureKind = typeof error?.providerFailure === "string" ? error.providerFailure : error?.providerFailure?.kind;
        if (pacing && (failureKind === "spent" || failureKind === "unusable") && !signal?.aborted) {
            pacing.stop(error.providerFailure,error.message);
        }
        throw error;
    } finally { pacing?.close(); }
}

// Extra output tokens allowed when reasoning is on, because on an OpenAI-style
// endpoint the chain of thought is spent from the same budget as the answer.
// Sized to a full second answer's worth: a model that thinks for 8k still has 8k
// left to write with.
const REASONING_HEADROOM_TOKENS = 8192;

// Gateways that refused a streamed request, for the session: without this every
// call paid one refused request before going buffered, and a skip with three
// lookup rounds paid four. Keyed by provider, endpoint and model, and by whether
// the request declared functions — the usual refusal is stream-with-tools, and
// a plain chat on the same gateway should keep its tokens streaming. Kept for
// the session only: streaming is the keep-alive a long turn needs, so a gateway
// that starts accepting it again should get it back after a reload.
const streamingRefusals = new Set();
const streamingRefusalKey = (samplingKey, withTools) => `${samplingKey}|${withTools ? "tools" : "plain"}`;
// Anthropic models that refused a forced tool_choice, for the session, keyed like
// the temperature refusals. The known ones never send it (anthropicToolChoice.js);
// these are the ones learned from their first 400.
const forcedToolChoiceRefusals = new Set();
// The models that refused a thinking budget this session (anthropicThinking.js):
// asked to think "adaptive" from then on.
const adaptiveThinkingLearned = new Set();
const forcesToolChoice = (model, refusalKey) => !refusesForcedToolChoice(model) && !forcedToolChoiceRefusals.has(refusalKey);
// Custom parameters that turn thinking on ({"thinking": {"type": "adaptive"}}):
// the Messages API then refuses any temperature but 1, so none is sent.
const customParamsThink = (customParams) => ["enabled", "adaptive"].includes(String(customParams?.thinking?.type ?? "").trim().toLowerCase());

async function callOpenAIStyleChatCompletions({
    endpoint,
    headers,
    model,
    systemPrompt,
    history,
    providerLabel,
    customParams = {},
    toolStrict = false,
    retries = 3,
    retryDelay = 15000,
    canFallBack = false,
    rateLimitPolicy = "next",
    deadline,
    signal,
    tool,
    onActivity,
    onChunk,
    onReceived,
    onRequest,
    onSend,
    onToolStream,
    onUnmarkedEnd,
    onUsage,
    allowJsonSchemaFallback = false,
    configuredStructuredMode = "auto",
    politicalFactPreferJsonSchema = false,
    onTransport,
    observerKey = "",
    maxTokens,
    tokenLimitField = "max_tokens",
    lookupTools,
    taskKey = "",
    requireOutputTool = false,
    // callAI's word that this entry is a KoboldCpp server (entryOutputLimit):
    // decided once per attempt, where the request's log line is written.
    koboldCpp = false,
    // OpenAI's prompt_cache_key: requests that share a prefix go to the same
    // cache with it (callOpenAI passes it; nothing else does).
    promptCacheKey = "",
    reasoningEnabled,
}) {
    // A model under KoboldCpp's own prefix is its /v1/models speaking, typed
    // into the entry or found there a moment ago (resolveConfiguredModel).
    if (isKoboldCppModelName(model)) noteKoboldCpp(endpoint, { model });
    // Lookup functions (lookupTools.js) beside the output function. On the
    // round that must end in an answer they are left out altogether: with one
    // tool declared, tool_choice "required" IS the forcing, on every gateway
    // that honours it at all. (The history still carries the earlier calls;
    // the chat-completions API does not require those tools to be declared.)
    const lookupDeclarations = tool && Array.isArray(lookupTools) && !requireOutputTool ? lookupTools : [];
    // The advisor's lookup functions (chatLookupsFor), until the endpoint refuses them.
    let chatToolsRefused = false;
    // Where to BEGIN on the ladder. "auto" (the default) starts at the strongest
    // method; a configured mode starts lower, skipping rungs this endpoint has
    // already been shown not to honour. Either way the ladder can still walk
    // down from here — a setting is a starting point, never a lock.
    const startedStructuredMode = startingStructuredMode(politicalFactRetryMode({
        configured: configuredStructuredMode, compatible: allowJsonSchemaFallback,
        toolName: tool?.name, preferJsonSchema: politicalFactPreferJsonSchema,
    }));
    let structuredMode = tool ? startedStructuredMode : "text";
    // How much this request carries, for the context-window message below:
    // the number the player needs to compare against the model's limit.
    const requestChars = String(systemPrompt ?? "").length + (Array.isArray(history) ? history : []).reduce((total, message) => {
        const parts = Array.isArray(message?.parts) ? message.parts : [];
        return total + (parts.length ? parts.reduce((sum, part) => sum + String(part?.text ?? "").length, 0) : String(message?.content ?? "").length);
    }, 0);
    let disableToolReasoning = false;
    // Set once the model has proved it needs more room than the caller asked for
    // (see the all-reasoning retry below). Lifting the cap entirely hands the
    // model its own maximum, which is what the no-cap branch below already does.
    // It can only flip once, so the retry it drives can only ever add one pass.
    let liftedCapForReasoning = false;
    // Same one-shot discipline as liftedCapForReasoning: it drives a retry that
    // does not consume an attempt, so it must only ever be able to flip once.
    let retriedAfterOverload = false;
    // Set when a gateway refuses stream+tools together (a 400/422 naming the
    // stream parameter). One-shot, and tried BEFORE the structuredMode ladder
    // below: giving up streaming costs a keep-alive, while giving up tool mode
    // costs structured output, so the cheaper concession goes first.
    // Remembered, so the next call on this gateway starts buffered.
    let streamingDisabled = false;
    // The model answered in words, with no payload in them, instead of calling
    // the tool (see isProseWithoutPayload in providerErrors.js). One-shot, same
    // discipline as the two above: it drives a retry that does not consume one of
    // runJsonTask's two output attempts, so it must only ever flip once.
    let insistedOnToolCall = false;
    const samplingKey = temperatureRefusalKey({ provider: providerLabel, endpoint, model });
    const streamingKey = streamingRefusalKey(samplingKey, Boolean(tool) || isLookupChat(tool, onChunk, lookupTools));
    streamingDisabled = streamingRefusals.has(streamingKey);
    const ownTemperature = temperatureBody(taskKey);
    let disableTemperature = temperatureRefusals.refuses(samplingKey);
    const wantsReasoning = typeof reasoningEnabled === "boolean" ? reasoningEnabled : getReasoningEnabled();
    const politicalFactTask = tool?.name === "submit_political_facts" && taskKey === "politicalWorldGeneration";
    const factReasoningOff = politicalFactReasoningOff({endpoint,enabled:wantsReasoning,taskKey:politicalFactTask?taskKey:""});

    let attempt = 1;
    while (attempt <= retries) {
        const requestCustomParams = { ...customParams };
        // Declared while the model may still ask; left out on the round that
        // must answer, since the chat-completions API takes the earlier calls in
        // the history without the tools declared.
        const chatTools = requireOutputTool ? [] : chatLookupsFor(tool, onChunk, lookupTools, chatToolsRefused);
        if (disableToolReasoning) {
            delete requestCustomParams.reasoning;
        }
        // In the non-tool modes the answer arrives as ordinary content, so a model
        // that narrates its plan first has nowhere to put it but in the payload.
        // ANSWER_SENTINEL gives it a defined moment to stop thinking and start
        // answering, and gives extractJsonPayload an unambiguous cut point.
        const baseSystemPrompt = structuredMode === "text_json" || structuredMode === "json_object"
            ? `${systemPrompt}\n\nReturn only one JSON object matching this JSON Schema. Do not use markdown or prose outside the object.\n${JSON.stringify(tool.schema)}\n\n${ANSWER_SENTINEL_DIRECTIVE}`
            : systemPrompt;
        const requestSystemPrompt = insistedOnToolCall && structuredMode === "tool"
            ? `${baseSystemPrompt}${TOOL_CALL_INSISTENCE}`
            : baseSystemPrompt;
        const streamLocalEndpoint = isLocalEndpoint(normalizeEndpoint(endpoint));
        const outputLimit = outputLimitFor({ maxTokens, customParams: requestCustomParams, koboldCpp });
        const koboldCppLimit = outputLimit.source === "koboldcpp" ? outputLimit.tokens : 0;
        // Every call streams unless a gateway has refused to. Three things need it:
        // Cancel is only PHYSICAL on a local server while tokens are being written
        // (see streamAssembly.js); the advisor/chat path (onChunk) shows tokens as
        // EVERY request streams unless the gateway has refused to. The reason is
        // keep-alive, not rendering: a buffered request sends zero bytes for the
        // whole generation, which is indistinguishable from a dead one, and a
        // gateway closes it (the 502 at 301.7s behind streamAssembly.js).
        //
        // Diplomatic chat was the last buffered path in the game, being the only
        // call with neither a tool nor an onChunk. It failed on exactly this: an
        // NVIDIA endpoint 502ing every leader reply after ~38s of silence, while
        // the ADVISOR - a BIGGER prompt on the same endpoint - worked fine, because
        // it renders tokens and therefore streamed. Nothing downstream changes: the
        // readers reassemble the provider's normal envelope.
        const streamThisRequest = !streamingDisabled;
        // The request goes out now: the skip's progress row starts its count
        // from here, again on every retry (requestActivity.js).
        onSend?.();
        const response = await providerFetch(`${normalizeEndpoint(endpoint)}/chat/completions`, {
            headers,
            signal,
            onTransport,
            payload: {
                model,
                ...(streamThisRequest ? { stream: true } : {}),
                messages: toOpenAIMessages(requestSystemPrompt, chatToolsRefused ? flattenLookupRounds(history) : history),
                // Reasoning toggle (settings) — honored by o-series/gpt-5 models and
                // most OpenAI-compatible gateways. Sent in EVERY mode, tool calls
                // included: local backends (textgen/oobabooga, llama.cpp) map it onto
                // the model's thinking mode, and omitting it in tool mode silently
                // turned reasoning off for every turn once tool calls started
                // succeeding (#367 — before the tool_choice fix those requests
                // fell back to non-tool modes, which DID carry it). Providers that
                // reject the tools+reasoning combination surface the documented
                // error below and the call retries without it.
                ...(wantsReasoning && !disableToolReasoning ? { reasoning_effort: "medium" } : {}),
                // Thinking-class local models (Qwen3, Seed-OSS) key on
                // enable_thinking, not reasoning_effort — textgen/oobabooga
                // honors it per-request, llama.cpp/LM Studio ignore unknown
                // fields. Local endpoints only: strict cloud APIs reject
                // unknown parameters. Sent only when the toggle is ON so a
                // server-side --enable-thinking default is never overridden.
                ...(streamLocalEndpoint && wantsReasoning && !disableToolReasoning ? { enable_thinking: true } : {}),
                // No cap unless a caller asked for a specific budget: omit the field so
                // the provider uses the model's own maximum (long turns aren't truncated).
                //
                // Reasoning eats the SAME budget as the answer here — unlike Anthropic,
                // there is no separate thinking allowance to raise — so a thinking model
                // asked for 8192 can spend all 8192 thinking and emit no answer at all.
                // Add headroom for the thinking, and drop the cap entirely once a reply
                // has already come back as reasoning-only.
                ...(Number(maxTokens) > 0 && !liftedCapForReasoning
                    ? { [tokenLimitField]: Number(maxTokens) + (wantsReasoning && !tool ? REASONING_HEADROOM_TOKENS : 0) }
                    : {}),
                // The exception: KoboldCpp. With no limit in the request it
                // applies its own default and cuts a turn's JSON off there
                // (contextWindow.js LOCAL_OUTPUT_LIMIT_TOKENS says why this
                // number and no more, koboldCpp.js how the server is known).
                // Only where neither the caller nor the entry named one, and
                // to no other server: the rest read no limit as none.
                ...(koboldCppLimit ? { [tokenLimitField]: koboldCppLimit } : {}),
                ...(disableTemperature ? {} : ownTemperature),
                ...(promptCacheKey ? { prompt_cache_key: promptCacheKey } : {}),
                ...factReasoningOff,
                ...requestCustomParams,
                ...(structuredMode === "tool" && disableToolReasoning ? { reasoning_effort: "none" } : {}),
                ...(structuredMode === "tool" ? {
                    tools: [{ type: "function", function: {
                        name: tool.name,
                        description: tool.description,
                        parameters: tool.schema,
                    // Opt-in only. OpenAI rejects strict:true unless every property
                    // is named in required, which these schemas deliberately do not
                    // do; self-hosted grammar backends (SGLang/xgrammar, vLLM) take
                    // the schema as-is and constrain generation with it, which is
                    // what stops a model emitting an unbalanced or mistyped argument.
                    ...(toolStrict ? { strict: true } : {}),
                    } }, ...lookupDeclarations.map((entry) => ({
                        type: "function",
                        function: { name: entry.name, description: entry.description, parameters: entry.schema },
                    }))],
                    // The string form, NOT OpenAI's {type:"function",function:{name}}
                    // object: llama.cpp-based servers (LM Studio, Jan, local Qwen et
                    // al.) only parse a string here — the object form logged
                    // "Wrong type supplied for parameter 'tool_choice'" every jump
                    // and silently fell back to "auto", losing the forcing. Exactly
                    // one tool is ever sent, so "required" (accepted by OpenAI and
                    // the compatible gateways alike) forces that same tool.
                    tool_choice: "required",
                } : {}),
                ...(structuredMode === "json_schema" ? {
                    response_format: { type: "json_schema", json_schema: {
                        name: tool.name,
                        schema: tool.schema,
                    } },
                } : {}),
                ...(structuredMode === "json_object" ? {
                    response_format: { type: "json_object" },
                } : {}),
                ...(chatTools.length ? {
                    tools: chatTools.map((entry) => ({
                        type: "function",
                        function: { name: entry.name, description: entry.description, parameters: entry.schema },
                    })),
                    tool_choice: "auto",
                } : {}),
            },
        });
        onRequest?.(response.status);

        // One read of the body serves every concession below — a Response can only
        // be read once, and the streaming retry has to look at the message before
        // the structured-output ladder gets its turn.
        if ([400, 422].includes(response.status)) {
            const payload = await readErrorPayload(response);
            const errorMessage = extractErrorMessage(payload, `${providerLabel} request failed (${response.status})`);
            // A bad key, a missing model or a spent balance can arrive as a 400
            // too; none of the concessions below would fix those.
            const failure = classifyProviderFailure({ status: response.status, payload });
            if (waitingCannotFix(failure)) throw providerFailureError(errorMessage, failure);
            // Too big for the window: no concession below shrinks the request, and
            // walking the ladder would spend a request per rung finding that out.
            if (failure.kind === "tooBig") throw providerFailureError(contextWindowMessage(providerLabel, errorMessage, requestChars), failure);

            const sentOwnTemperature = Object.keys(ownTemperature).length > 0
                && requestCustomParams.temperature === undefined;
            if (!disableTemperature && sentOwnTemperature && isTemperatureRefusal(errorMessage, payload)) {
                disableTemperature = true;
                temperatureRefusals.learn(samplingKey);
                console.warn(`[ai] ${providerLabel} refused the requested temperature; retrying at the model's own, and remembering.`);
                continue;
            }

            // Next cheapest. A gateway that refuses stream+tools still
            // does tools, it just stops keeping the connection warm — whereas
            // dropping out of tool mode costs structured output, which is the
            // difference between a real turn and canned events.
            if (streamThisRequest && isStreamingRefusal(errorMessage, payload)) {
                streamingDisabled = true;
                streamingRefusals.add(streamingKey);
                console.warn(`[ai] ${providerLabel} refused a streamed request; retrying buffered — long turns on this endpoint may time out.`);
                continue;
            }

            // The advisor's lookup functions, refused by an endpoint that takes no
            // tools (or no tool history): ask again without them, once, with any
            // earlier lookup rounds as text.
            if (!chatToolsRefused && isLookupChat(tool, onChunk, lookupTools)) {
                chatToolsRefused = true;
                console.warn(`[ai] ${providerLabel} refused the advisor's lookup functions; asking again without them.`);
                continue;
            }

            if (structuredMode === "tool") {
                // OpenAI names the refused parameter; a gateway relaying only
                // its message ("Function tools with reasoning_effort are not
                // supported ...") is read by those words.
                const reasoningConflict = errorParamOf(payload) === "reasoning_effort"
                    || /function tools.*reasoning_effort.*not supported|reasoning_effort.*not supported.*function tools/i.test(errorMessage);

                if (!disableToolReasoning && reasoningConflict) {
                    disableToolReasoning = true;
                    continue;
                }

                if (allowJsonSchemaFallback) {
                    structuredMode = "json_schema";
                    continue;
                }

                throw providerFailureError(errorMessage, failure);
            }

            if (structuredMode === "json_schema" && allowJsonSchemaFallback) {
                structuredMode = "json_object";
                continue;
            }

            if (structuredMode === "json_object" && allowJsonSchemaFallback) {
                structuredMode = "text_json";
                continue;
            }

            // Nothing left to concede. Throw the message we already read rather
            // than falling through to the generic handler below, which would try
            // to read this same body a second time and get nothing.
            throw providerFailureError(errorMessage, failure);
        }

        if (RETRYABLE_HTTP_STATUSES.has(response.status)) {
            await retryOrFailByStatus(response, {
                attempt, retries, retryDelay, deadline, signal, canFallBack, rateLimitPolicy, providerLabel,
            });
            attempt += 1;
            continue;
        }

        if (!response.ok) {
            const payload = await readErrorPayload(response);
            const detail = extractErrorMessage(payload, `${providerLabel} request failed (${response.status})`);
            // Too big for the model: say so, with the size, and do not let it be
            // mistaken for a busy provider or a broken answer. "tooBig" lets the
            // Fallback list try an entry with a larger window, and remembers
            // this one's (contextWindow.js).
            if (isContextWindowErrorPayload(payload?.error ?? payload)) {
                throw providerFailureError(contextWindowMessage(providerLabel, detail, requestChars), { kind: "tooBig", reason: detail });
            }
            throw providerFailureError(detail, classifyProviderFailure({ status: response.status, payload }));
        }

        // Advisor/chat streaming: forward tokens to the UI as they arrive. Guard
        // on the actual content-type so a gateway that ignored stream:true (plain
        // JSON) safely falls through to the buffered path below.
        if (onChunk && !tool && String(response.headers.get("content-type") || "").includes("text/event-stream")) {
            const callState = chatTools.length ? createOpenAIStreamState() : null;
            const hearKoboldCpp = koboldCppChunkNoter(endpoint);
            const streamResult = await streamTextSSE(response, openaiStreamDelta, onChunk, (frame) => {
                hearKoboldCpp(frame);
                if (callState) applyOpenAIFrame(callState, frame);
            }, onUnmarkedEnd);
            if (streamResult.usage) onUsage?.(streamResult.usage);
            const { text: streamed, reasoning: streamedReasoning, streamError } = streamResult;
            const chatCalls = callState ? lookupCallsFromOpenAI(finishOpenAIStream(callState), "") : [];
            if (chatCalls.length) return { chatText: streamed, lookupCalls: chatCalls };
            if (streamed) return streamed;
            // The provider said what went wrong inside the stream. Say THAT
            // rather than the generic empty-reply guess below — and if it was
            // simply busy, wait and ask again before troubling the player.
            if (streamError) {
                const detail = errorPayloadText(streamError);
                const busy = isBusyErrorPayload(streamError);
                if (busy && !retriedAfterOverload && canRetryBeforeDeadline(deadline, OVERLOADED_RETRY_DELAY)) {
                    retriedAfterOverload = true;
                    console.warn(`[ai] ${providerLabel} reported "${detail}" mid-stream; retrying once in ${OVERLOADED_RETRY_DELAY / 1000}s`);
                    await sleep(OVERLOADED_RETRY_DELAY, signal);
                    continue;
                }
                throw streamFailureError(providerLabel, streamResult, { retried: retriedAfterOverload });
            }
            // The model thought and never answered: it spent the whole budget
            // reasoning. Give it room and ask once more, rather than erroring or
            // (worse) passing its chain of thought off as advice. Anthropic has
            // always raised max_tokens to fit its thinking budget; this is the
            // same idea for a provider that gives no budget knob to raise.
            if (streamedReasoning && !liftedCapForReasoning) {
                liftedCapForReasoning = true;
                console.warn(`[ai] ${providerLabel} returned only reasoning; retrying with the token cap lifted`);
                continue;
            }
            throw aiFailureError(emptyReplyMessage(providerLabel), {
                provider: providerLabel,
                model,
                mode: "streaming chat",
                reasoningEnabled: wantsReasoning,
                tokenCapLifted: liftedCapForReasoning,
                requestedMaxTokens: Number(maxTokens) || 0,
                finishReason: streamResult.finishReason || "(none reported)",
                streamFrames: streamResult.frames,
                answerChars: streamed.length,
                reasoningChars: streamedReasoning.length,
                reasoningTail: streamedReasoning.slice(-600),
                sampleFrames: streamResult.sample,
            });
        }

        // Servers that honor stream:true answer as an event stream; ones that
        // ignore it still answer plain JSON — branch on what actually came back,
        // not on what was asked for. That guard is why asking every tool call to
        // stream is safe: a gateway that quietly ignores it still lands here.
        const responseType = String(response.headers.get("content-type") || "");
        const data = responseType.includes("text/event-stream")
            ? await readOpenAIStreamedResponse(response, onActivity, onToolStream, onReceived)
            : await readJsonAnswer(response, providerLabel);
        if (data?.closedAfterFinish) logDebugEvent("ai-call", "OpenAI-compatible stream closed after its explicit finish frame; validating the completed response.", undefined, { verbose: true });
        onUsage?.(data);
        // The answer names its server: a KoboldCpp is remembered for one.
        noteKoboldCpp(endpoint, data);
        // A structured task reads the answer and the reasoning apart (see
        // extractOpenAIMessageText): `reasoningText` goes back with an answer
        // that has no content, so the task can say the model wrote only its
        // reasoning, and is never parsed as the answer itself.
        const text = extractOpenAIMessageText(data, { reasoningFallback: !tool });
        const reasoningText = tool && !text ? extractOpenAIReasoning(data) : "";
        const thoughtOnly = reasoningText ? { reasoningText } : {};

        // Some gateways put "the request does not fit the context window" in a
        // 200 body as if it were the answer. It is not one, and no retry can help
        // (the retry carries the failed answer too), so say what happened rather
        // than letting it fail downstream as "did not contain parseable JSON".
        if (isContextWindowErrorText(text) || isContextWindowErrorPayload(data?.error)) {
            const detail = text || errorPayloadText(data?.error);
            throw providerFailureError(contextWindowMessage(providerLabel, detail, requestChars), { kind: "tooBig", reason: detail });
        }

        if (tool) {
            const toolInput = structuredMode === "tool" ? extractOpenAIToolInput(data, tool) : null;
            if (politicalFactTask) {
                try { onTransport?.(structuredResponseObservation({
                    data, mode:structuredMode, text, reasoning:extractOpenAIReasoning(data),
                    toolRaw:extractOpenAIToolRaw(data,tool), toolInput,
                    reasoningRequested:wantsReasoning,
                    explicitReasoningControl:Boolean(wantsReasoning||Object.keys(factReasoningOff).length||requestCustomParams.reasoning_effort!==undefined||requestCustomParams.reasoning!==undefined||disableToolReasoning),
                    streamRequested:streamThisRequest,
                })); } catch {/* diagnostic only */}
            }
            if (toolInput) {
                if (isPoliticalActorTool(tool) && data?.closedEarly && toolInput._pwTransportErrors?.length && !toolInput.proposals?.length) throw connectionClosedError();
                return { rawText: text, toolInput };
            }
            failIfClosedEarly(data, (structuredMode === "tool" && extractOpenAIToolRaw(data, tool)) || text);
            // Not the answer but a question: the model called lookup functions.
            if (structuredMode === "tool" && lookupDeclarations.length) {
                const lookupCalls = lookupCallsFromOpenAI(data, tool.name);
                if (lookupCalls.length) return { rawText: text, toolInput: null, lookupCalls };
            }

            // Now that tool calls stream, an overloaded provider can refuse INSIDE
            // the stream — HTTP 200, an error frame, no tool call — where the same
            // refusal used to arrive as a 429/503 and be retried by status code
            // above. Without this, a provider hiccup would cost the player a whole
            // turn to the canned fallback, which is exactly what the buffered path
            // protected them from.
            const streamedError = data?.error;
            if (!text && isBusyErrorPayload(streamedError) && !retriedAfterOverload
                && canRetryBeforeDeadline(deadline, OVERLOADED_RETRY_DELAY)) {
                retriedAfterOverload = true;
                console.warn(`[ai] ${providerLabel} reported "${errorPayloadText(streamedError)}" mid-stream; retrying once in ${OVERLOADED_RETRY_DELAY / 1000}s`);
                await sleep(OVERLOADED_RETRY_DELAY, signal);
                continue;
            }
            // Still refusing after that retry (or no time left for one): say so,
            // rather than hand the task an empty "answer" to spend an attempt on.
            // A partial tool call is left to the salvage pass, as before.
            if (!text && streamedError && !extractOpenAIToolRaw(data, tool)) {
                throw toolStreamRefusalError(providerLabel, streamedError, retriedAfterOverload);
            }

            // The model talked itself out of answering: no tool call, and the text
            // holds nothing a salvage pass could parse (isProseWithoutPayload: the
            // reply's structure decides, never the language it is written in).
            // Left alone this returns unparseable prose, runJsonTask spends an
            // attempt on it, the same thing happens again, and the player loses
            // the turn to canned events — 3 of 4 turns in the field report behind
            // this step.
            //
            // The first version of this just re-asked for the tool call, more
            // firmly. That does not work, and the log says why: the model spent
            // 192s producing a CORRECT plan ("...Let's craft 11 events") and simply
            // never switched to answering. Its gateway accepts tool_choice:
            // "required" without enforcing it, so the tool channel is advisory —
            // and you cannot nag a model into a channel nobody is policing.
            //
            // So change the channel instead of the volume. The structuredMode
            // ladder already exists for exactly this and already knows how to
            // inline the schema and ask for plain JSON; it simply never fired
            // here, because it only advances on an HTTP 400/422 and this arrives
            // as a perfectly good 200 full of prose. Advance it on "no tool call"
            // too. Each rung transitions at most once, so this terminates.
            // Reasoning that came back alone is judged here as it was before it
            // was read apart from the answer, so this step is taken when it
            // always was and not more often.
            // Fact tasks already own the bounded next attempt. Do not spend
            // another hidden request on reasoning-only output or discard raw
            // tool arguments just because the provider also supplied reasoning.
            // A genuinely empty answer returns to the native scheduler, which
            // may choose a different channel on its next budgeted attempt.
            if ((!politicalFactTask || Boolean(text.trim() && !extractOpenAIToolRaw(data,tool))) && isProseWithoutPayload(text || reasoningText) && canRetryBeforeDeadline(deadline, 0)) {
                // The rung order lives in structuredMode.js, with the tests that
                // pin it. Native OpenAI enforces tool_choice, so it never steps
                // down out of tool mode - a deliberating model there is a
                // different problem, handled by the insistence retry below.
                const canStepDown = structuredMode !== "tool" || allowJsonSchemaFallback;
                const nextMode = canStepDown ? nextStructuredMode(structuredMode) : null;
                if (nextMode) {
                    console.warn(`[ai] ${providerLabel} answered in words instead of calling ${tool.name}; dropping from ${structuredMode} to ${nextMode}`);
                    structuredMode = nextMode;
                    liftedCapForReasoning = true;
                    if (nextMode === "tool") insistedOnToolCall = true;
                    continue;
                }
                if (!insistedOnToolCall) {
                    insistedOnToolCall = true;
                    liftedCapForReasoning = true;
                    console.warn(`[ai] ${providerLabel} answered in words instead of calling ${tool.name}; retrying once, insisting on the tool call`);
                    continue;
                }
            }

            if (structuredMode === "tool") {
                const toolRaw = extractOpenAIToolRaw(data, tool);
                return { rawText: toolRaw || text, toolInput: null, ...(toolRaw ? {} : thoughtOnly) };
            }
            // Landed below where this call began, with something to show for it.
            // The ladder only steps down after a failure above, so arriving here
            // with content is the endpoint telling us which method it honours —
            // recorded so the player can be offered it after a second sighting
            // rather than the game re-learning it on every call.
            if (text) noteStructuredModeLanding(observerKey, startedStructuredMode, structuredMode, configuredStructuredMode);
            if (structuredMode === "json_schema" && text) return { rawText: text, toolInput: null };
            return { rawText: text, toolInput: null, ...thoughtOnly };
        }
        keepProseClosedEarly(data?.closedEarly, text, onUnmarkedEnd);

        // The advisor's lookup functions, from a gateway that answered buffered.
        if (!tool && chatTools.length) {
            const chatCalls = lookupCallsFromOpenAI(data, "");
            if (chatCalls.length) return { chatText: text, lookupCalls: chatCalls };
        }

        if (!text) {
            // A gateway that ignored stream:true puts the same overload error in
            // a 200 body instead of a frame — same cause, same handling.
            const bufferedError = data?.error;
            const bufferedDetail = errorPayloadText(bufferedError);
            const bufferedBusy = isBusyErrorPayload(bufferedError);
            if (bufferedBusy && !retriedAfterOverload && canRetryBeforeDeadline(deadline, OVERLOADED_RETRY_DELAY)) {
                retriedAfterOverload = true;
                console.warn(`[ai] ${providerLabel} reported "${bufferedDetail}"; retrying once in ${OVERLOADED_RETRY_DELAY / 1000}s`);
                await sleep(OVERLOADED_RETRY_DELAY, signal);
                continue;
            }
            const bufferedMessage = bufferedError
                ? (bufferedBusy ? busyProviderMessage(providerLabel, bufferedDetail, retriedAfterOverload)
                    : providerErrorReplyMessage(providerLabel, bufferedDetail))
                : emptyReplyMessage(providerLabel);
            throw aiFailureError(bufferedMessage, {
                provider: providerLabel,
                model,
                mode: "buffered chat",
                ...(bufferedError ? { providerError: bufferedDetail || "(no message)", retriedAfterOverload } : {}),
                reasoningEnabled: wantsReasoning,
                requestedMaxTokens: Number(maxTokens) || 0,
                finishReason: data?.choices?.[0]?.finish_reason || "(none reported)",
                // The whole envelope, minus anything that could carry a key.
                responseShape: Object.keys(data ?? {}),
                messageKeys: Object.keys(data?.choices?.[0]?.message ?? {}),
                rawResponse: JSON.stringify(data ?? {}).slice(0, 1500),
            });
        }

        return text;
    }
    throw retriesSpentError(providerLabel, retries);
}

async function callOpenAI(systemPrompt, history, opts = {}) {
    // promptCacheKey: OpenAI's own API only (prompt_cache_key); a compatible
    // gateway is never sent a field it may refuse.
    const { entrySettings, promptCacheKey = "", ...rest } = opts;
    const settings = entrySettings;
    const apiKey = settings.apiKey.trim();

    if (!apiKey) {
        throw missingSetupError("Go to **settings** and paste your OpenAI API key.", "no API key");
    }

    const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
    };

    const model = await resolveModel("openai", {
        entrySettings,
        endpoint: OPENAI_API_ENDPOINT,
        headers,
        fallbackModel: OPENAI_DEFAULT_MODEL,
        providerLabel: "OpenAI",
        signal: opts.signal,
    });
    opts.onModel?.(model);

    return callOpenAIStyleChatCompletions({
        endpoint: OPENAI_API_ENDPOINT,
        headers,
        model,
        systemPrompt,
        history,
        providerLabel: "OpenAI",
        customParams: parseCustomParams(settings.customParams, "OpenAI"),
        allowJsonSchemaFallback: false,
        configuredStructuredMode: settings.structuredMode,
        observerKey: settings.id,
        tokenLimitField: "max_completion_tokens",
        promptCacheKey,
        ...rest,
    });
}

async function callOpenAICompatible(systemPrompt, history, opts = {}) {
    const { entrySettings, ...rest } = opts;
    const settings = entrySettings;
    const endpoint = normalizeEndpoint(settings.endpoint);

    if (!endpoint) {
        throw missingSetupError("Go to **settings** and enter the OpenAI Compatible endpoint (for example http://localhost:11434/v1).", "no endpoint set");
    }

    const headers = {
        "Content-Type": "application/json",
        ...(settings.apiKey.trim() ? { Authorization: `Bearer ${settings.apiKey.trim()}` } : {}),
    };

    const model = await resolveModel("openai-compatible", {
        entrySettings,
        endpoint,
        headers,
        providerLabel: "OpenAI Compatible",
        signal: opts.signal,
    });
    opts.onModel?.(model);

    return callOpenAIStyleChatCompletions({
        endpoint,
        headers,
        model,
        systemPrompt,
        history,
        providerLabel: "OpenAI Compatible",
        customParams: parseCustomParams(settings.customParams, "OpenAI Compatible"),
        toolStrict: settings.toolStrict === true,
        allowJsonSchemaFallback: true,
        configuredStructuredMode: settings.structuredMode,
        observerKey: settings.id,
        tokenLimitField: "max_tokens",
        ...rest,
    });
}

// Anthropic REQUIRES max_tokens and 400s if it exceeds the model's ceiling (the error
// states that ceiling). Since the output cap was removed on purpose, request the model's
// maximum: start high, and on that 400 learn + cache the model's real ceiling so later
// calls use it directly (no repeated 400s). A high start lets capable models use their
// full range while low-ceiling models self-correct on the first call.
const ANTHROPIC_MAX_OUTPUT = 64000;
const anthropicModelMax = new Map(); // model -> learned output ceiling

// Prompt-cache boundary (promptLayout.js): the system prompt goes out as two
// content blocks — the game-lifetime prefix pinned with an ephemeral
// cache_control breakpoint, and the per-turn tail uncached. Within an
// auto-jump chain or a retry the prefix is byte-identical, so every
// consecutive call reads it from the cache at a fraction of the input price.
// A prompt with no usable boundary goes out as the plain string it always was.
//
// `followUp`: the request offers a function that answers back (a time skip's
// order_troops, frontOrderFunction.js; the advisor's lookups), so a second call
// with this same system prompt is likely within minutes, its history one round
// longer. Then the tail is pinned too (a second breakpoint; the API allows
// four), and that call reads the WHOLE prompt from the cache instead of paying
// full price for the per-turn tail again: on a time skip that is most of it,
// some 70,000 tokens on a long campaign (a Discord test game, 2026-10-27). A
// request with no such function is answered in one call, and writing its tail
// to the cache would only cost more.
//
// A round that follows lookups is a follow-up too, the last one included (it
// may no longer offer a lookup, so without this it unpinned the tail and paid
// for it again in full). And the conversation so far gets a breakpoint of its
// own on its last block (toolTurns.js withCachedHistory, the third of four), so
// the next round reads the earlier rounds from the cache as well.
//
// `sharedPrefixEnd`: where the part of the prefix another task opens with too
// ends (the time skip and the auto-jump, promptLayout.js CACHE_BREAK_KEY). It
// gets a breakpoint of its own, so switching between the two still reads that
// part from the cache. With the tail's and the history's, that is the four the API takes.
//
// `ttl`: "1h" keeps the prefix an hour instead of five minutes. Writing it then
// costs twice the input price instead of 1.25 times, and every read a tenth: on
// a time skip, whose prefix is most of a long campaign's prompt and whose next
// turn rarely comes within five minutes, it pays from the third skip in an
// hour. Only the pinned prefix gets it; the tail, re-read only by the follow-ups
// of the same call, keeps the default (the API takes the longer TTL first).
function buildAnthropicSystemContent(systemPrompt, staticPrefixEnd, { followUp = false, sharedPrefixEnd = null, ttl = "" } = {}) {
    const split = splitSystemPromptForCache(systemPrompt, staticPrefixEnd, { sharedPrefixEnd });
    const pinned = followUp ? { cache_control: { type: "ephemeral" } } : {};
    if (!split) return followUp && String(systemPrompt ?? "").length >= MIN_CACHEABLE_PREFIX_CHARS
        ? [{ type: "text", text: systemPrompt, ...pinned }]
        : systemPrompt;
    const kept = { cache_control: { type: "ephemeral", ...(ttl ? { ttl } : {}) } };
    return [
        ...(split.shared ? [{ type: "text", text: split.shared, ...kept }] : []),
        { type: "text", text: split.shared ? split.prefix.slice(split.shared.length) : split.prefix, ...kept },
        { type: "text", text: split.tail, ...pinned },
    ];
}

// The requests whose cacheable prefix is kept an hour (buildAnthropicSystemContent).
const HOUR_CACHED_TASKS = new Set(["jumpForward", "autoJumpForward"]);

// The conversations' prompts (the advisor's, a leader's) are built here and
// sent through callAI by several callers, some of which add to them first. The
// cacheable opening each was rendered with (promptLayout.js) is remembered, and
// callAI gives a prompt that still opens with one its boundary, as runJsonTask
// does for the gameplay tasks. A few at a time: one per conversation open.
const conversationPrefixes = [];
const rememberConversationPrefix = (prefix) => {
    const text = String(prefix ?? "");
    if (text.length < MIN_CACHEABLE_PREFIX_CHARS) return;
    const at = conversationPrefixes.indexOf(text);
    if (at >= 0) conversationPrefixes.splice(at, 1);
    conversationPrefixes.unshift(text);
    conversationPrefixes.length = Math.min(conversationPrefixes.length, 8);
};
const conversationPrefixEnd = (systemPrompt) => {
    const text = String(systemPrompt ?? "");
    let best = null;
    for (const prefix of conversationPrefixes) {
        if (text.length > prefix.length && text.startsWith(prefix) && (best == null || prefix.length > best)) best = prefix.length;
    }
    return best;
};
// A conversation's template rendered with its cacheable opening remembered.
const renderConversationTemplate = (template, values) => {
    const rendered = renderTemplateCached(template, values);
    rememberConversationPrefix(rendered.text.slice(0, rendered.staticPrefixEnd));
    return rendered.text;
};

async function callAnthropic(systemPrompt, history, {
    canFallBack = false,
    deadline,
    entrySettings,
    maxTokens,
    onActivity,
    onChunk,
    onReceived,
    onRequest,
    onSend,
    onToolStream,
    onTransport,
    onUnmarkedEnd,
    onUsage,
    rateLimitPolicy = "next",
    reasoningEnabled,
    retries = 3,
    retryDelay = 15000,
    onModel,
    signal,
    staticPrefixEnd,
    sharedPrefixEnd = null,
    tool,
    taskKey = "",
    lookupTools,
    requireOutputTool = false,
} = {}) {
    let retriedAfterOverload = false;
    // Lookup functions (lookupTools.js) declared beside the output function.
    const lookupDeclarations = tool && Array.isArray(lookupTools) ? lookupTools : [];
    // Anthropic tool calls stream (see the request body below); this flips if the
    // endpoint refuses to, so the call retries buffered instead of failing.
    let streamingDisabled = false;
    const settings = entrySettings;
    const apiKey = settings.apiKey.trim();

    if (!apiKey) {
        throw missingSetupError("Go to **settings** and paste your Anthropic API key.", "no API key");
    }

    const model = await resolveModel("anthropic", {
        entrySettings,
        fallbackModel: ANTHROPIC_DEFAULT_MODEL,
        providerLabel: "Anthropic",
        signal,
    });
    onModel?.(model);
    const samplingKey = temperatureRefusalKey({ provider: "Anthropic", endpoint: ANTHROPIC_API_ENDPOINT, model });
    const streamingKey = streamingRefusalKey(samplingKey, Boolean(tool) || isLookupChat(tool, onChunk, lookupTools));
    streamingDisabled = streamingRefusals.has(streamingKey);

    const headers = {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
    };

    // Reasoning toggle (settings): extended thinking. max_tokens must exceed the
    // thinking budget, so it is raised alongside; thinking blocks are filtered out
    // by extractAnthropicText, which only reads text blocks.
    const reasoning = typeof reasoningEnabled === "boolean" ? reasoningEnabled : getReasoningEnabled();
    const customParams = parseCustomParams(settings.customParams, "Anthropic");
    // Uncapped by default -> the model's own maximum (learned from a prior 400),
    // while honoring an explicit positive customParams.max_tokens override.
    let requestedMaxTokens = Number(maxTokens) > 0
        ? Number(maxTokens)
        : Number(customParams.max_tokens) > 0
            ? Number(customParams.max_tokens)
            : (anthropicModelMax.get(model) || ANTHROPIC_MAX_OUTPUT);
    delete customParams.max_tokens;
    // A temperature goes only to a model that takes one: never beside thinking
    // the custom parameters turn on, and never to one that refused it before.
    let temperatureRefused = customParamsThink(customParams) || temperatureRefusals.refuses(samplingKey);

    let chatToolsRefused = false;
    let concessions = 0;
    const canConcede = () => concessions < 6;
    for (let attempt = 1; attempt <= retries; attempt++) {
        // EVERY request streams unless the gateway has refused to. The reason is
        // keep-alive, not rendering: a buffered request sends zero bytes for the
        // whole generation, which is indistinguishable from a dead one, and a
        // gateway closes it (the 502 at 301.7s behind streamAssembly.js).
        //
        // Diplomatic chat was the last buffered path in the game, being the only
        // call with neither a tool nor an onChunk. It failed on exactly this: an
        // NVIDIA endpoint 502ing every leader reply after ~38s of silence, while
        // the ADVISOR - a BIGGER prompt on the same endpoint - worked fine, because
        // it renders tokens and therefore streamed. Nothing downstream changes: the
        // readers reassemble the provider's normal envelope.
        const streamThisRequest = !streamingDisabled;
        // The advisor's lookup functions (chatLookupsFor). Extended thinking is
        // left out while they are declared: an answer that follows a lookup has
        // to hand its thinking block back with the call, and the history keeps
        // no thinking blocks.
        const chatTools = chatLookupsFor(tool, onChunk, lookupTools, chatToolsRefused);
        const thinks = reasoning && !tool && !chatTools.length;
        // A model that refuses a forced tool_choice is asked for the call in words.
        const forceTool = forcesToolChoice(model, samplingKey);
        const lookupsAllowed = lookupDeclarations.length > 0 && !requireOutputTool;
        const followUp = lookupsAllowed || chatTools.length > 0 || lookupRoundCount(history) > 0;
        const messages = withCachedHistory(toAnthropicMessages(chatToolsRefused ? flattenLookupRounds(history) : history), { followUp });
        const body = {
            model,
            system: buildAnthropicSystemContent(systemPrompt, staticPrefixEnd, {
                followUp,
                sharedPrefixEnd,
                ttl: HOUR_CACHED_TASKS.has(taskKey) ? "1h" : "",
            }),
            max_tokens: requestedMaxTokens,
            ...(thinks ? { thinking: thinkingFor({ adaptive: thinksAdaptive(model) || adaptiveThinkingLearned.has(samplingKey) }) } : {}),
            ...temperatureBody(taskKey, { enabled: !thinks && !temperatureRefused }),
            // Streamed for BOTH the advisor (onChunk, tokens to the UI) and tool
            // calls. A tool call must stream because the Messages API refuses a
            // non-streaming request whose max_tokens implies a long generation —
            // and max_tokens above is the model's own maximum, uncapped on
            // purpose — so a timeline jump could be rejected before generating a
            // single token. readAnthropicStreamedResponse rebuilds the envelope.
            ...(streamThisRequest ? { stream: true } : {}),
            messages: tool && !forceTool
                ? withToolCallReminder(messages, toolCallReminder({ toolName: tool.name, lookupsAllowed }))
                : messages,
            ...customParams,
            ...(chatTools.length ? {
                tools: chatTools.map((entry) => ({ name: entry.name, description: entry.description, input_schema: entry.schema })),
                // Free to answer or ask; on the round that must answer, only answer.
                tool_choice: { type: requireOutputTool ? "none" : "auto" },
            } : {}),
            ...(tool ? {
                tools: [
                    { name: tool.name, description: tool.description, input_schema: tool.schema },
                    ...lookupDeclarations.map((entry) => ({ name: entry.name, description: entry.description, input_schema: entry.schema })),
                ],
                // "any" while lookups are allowed (the model picks a lookup or
                // the answer); the answer alone once the round budget is spent.
                tool_choice: structuredToolChoice({ forced: forceTool, toolName: tool.name, lookupsAllowed }),
            } : {}),
        };
        // The request goes out now: the skip's progress row starts its count
        // from here, again on every retry (requestActivity.js).
        onSend?.();
        onTransport?.({ stage: "send", attempt, route: "direct", sentAt: Date.now() });
        const response = await fetch(`${ANTHROPIC_API_ENDPOINT}/messages`, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
            signal,
        });
        onTransport?.({ stage: "headers", attempt, status: response.status, route: "direct" });
        onRequest?.(response.status);

        if (RETRYABLE_HTTP_STATUSES.has(response.status)) {
            await retryOrFailByStatus(response, {
                attempt, retries, retryDelay, deadline, signal, canFallBack, rateLimitPolicy, providerLabel: "Anthropic",
            });
            continue;
        }

        if (!response.ok) {
            const payload = await readErrorPayload(response);
            const message = extractErrorMessage(payload, `Anthropic request failed (${response.status})`);
            // A spent balance ("credit balance is too low") and a bad key both
            // arrive as errors none of the concessions below can fix.
            const failure = classifyProviderFailure({ status: response.status, payload });
            if (waitingCannotFix(failure)) throw providerFailureError(message, failure);
            // The cap was removed on purpose; honor the MODEL's own ceiling. Anthropic 400s
            // "max_tokens: <sent> > <max>, ..." — learn <max>, cache it, and retry at it.
            const capMatch = /max_tokens:\s*\d+\s*>\s*(\d+)/i.exec(message);
            if (response.status === 400 && capMatch && Number(capMatch[1]) > 0
                && Number(capMatch[1]) < requestedMaxTokens && canConcede()) {
                anthropicModelMax.set(model, Number(capMatch[1]));
                requestedMaxTokens = Number(capMatch[1]);
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // A model this game did not know refuses forced tool calls: ask with
            // "auto" and the reminder, now and for the rest of the session.
            if (response.status === 400 && tool && forceTool && isForcedToolChoiceRefusal(message) && canConcede()) {
                forcedToolChoiceRefusals.add(samplingKey);
                console.warn(`[ai] Anthropic: ${model} refuses a forced tool_choice; asking with "auto" from now on.`);
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // The model takes no thinking budget: it thinks "adaptive". Ask so,
            // now and for the rest of the session (anthropicThinking.js).
            if (response.status === 400 && body.thinking?.type === "enabled" && isEnabledThinkingRefusal(message) && canConcede()) {
                adaptiveThinkingLearned.add(samplingKey);
                console.warn(`[ai] Anthropic: ${model} refuses a thinking budget; asking it to think adaptively from now on.`);
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // The model takes no temperature (or none beside thinking): ask at its
            // own, and remember, as the OpenAI-compatible path does.
            if (response.status === 400 && !temperatureRefused && body.temperature !== undefined && customParams.temperature === undefined
                && isTemperatureRefusal(message, payload) && canConcede()) {
                temperatureRefused = true;
                temperatureRefusals.learn(samplingKey);
                console.warn(`[ai] Anthropic: ${model} refused the requested temperature; retrying at the model's own, and remembering.`);
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // The OTHER max_tokens complaint, and the one that used to cost a
            // whole turn: the API refuses a non-streaming request this long
            // instead of naming a ceiling, so capMatch above never fires and the
            // error fell straight through to the canned fallback. Only reachable
            // if streaming was turned off below.
            if (response.status === 400 && streamingDisabled && isStreamingRequired(message) && canConcede()) {
                streamingDisabled = false;
                streamingRefusals.delete(streamingKey);
                console.warn("[ai] Anthropic requires streaming for a request this long; re-enabling it.");
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // The reverse: an endpoint that will not stream at all. Give up the
            // keep-alive rather than the request.
            if (response.status === 400 && streamThisRequest && isStreamingRefusal(message, payload) && canConcede()) {
                streamingDisabled = true;
                streamingRefusals.add(streamingKey);
                console.warn("[ai] Anthropic refused a streamed request; retrying buffered — long turns may time out.");
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // The advisor's lookup functions, refused: ask again without them,
            // once, with any earlier lookup rounds as text.
            if (response.status === 400 && !chatToolsRefused && isLookupChat(tool, onChunk, lookupTools) && canConcede()) {
                chatToolsRefused = true;
                console.warn("[ai] Anthropic refused the advisor's lookup functions; asking again without them.");
                concessions += 1;
                attempt -= 1;
                continue;
            }
            throw refusedRequestError("Anthropic", message, failure);
        }

        if (onChunk && !tool && String(response.headers.get("content-type") || "").includes("text/event-stream")) {
            const callState = chatTools.length && !requireOutputTool ? createAnthropicStreamState() : null;
            const streamResult = await streamTextSSE(response, anthropicStreamDelta, onChunk, callState ? (frame) => applyAnthropicFrame(callState, frame) : null, onUnmarkedEnd);
            if (streamResult.usage) onUsage?.(streamResult.usage);
            const chatCalls = callState ? lookupCallsFromAnthropic(finishAnthropicStream(callState), "") : [];
            if (chatCalls.length) return { chatText: streamResult.text, lookupCalls: chatCalls };
            if (streamResult.text) return streamResult.text;
            // overloaded_error arrives as an error EVENT on a 200 stream, so the
            // status-code retry above never sees it. Wait and ask once more.
            if (!retriedAfterOverload && isBusyErrorPayload(streamResult.streamError) && attempt < retries
                && canRetryBeforeDeadline(deadline, OVERLOADED_RETRY_DELAY)) {
                retriedAfterOverload = true;
                console.warn(`[ai] Anthropic reported "${errorPayloadText(streamResult.streamError)}" mid-stream; retrying once in ${OVERLOADED_RETRY_DELAY / 1000}s`);
                await sleep(OVERLOADED_RETRY_DELAY, signal);
                continue;
            }
            throw streamFailureError("Anthropic", streamResult, {
                retried: retriedAfterOverload,
                fallbackMessage: "Anthropic response did not contain text.",
            });
        }

        // A streamed tool call comes back as SSE; readAnthropicStreamedResponse
        // rebuilds the Messages envelope the extractors below already read, so
        // nothing downstream can tell the difference. Branch on what actually
        // arrived, so an endpoint that ignored stream:true still works.
        const data = String(response.headers.get("content-type") || "").includes("text/event-stream")
            ? await readAnthropicStreamedResponse(response, onActivity, onToolStream, onReceived)
            : await readJsonAnswer(response, "Anthropic");
        onUsage?.(data);
        if (tool) {
            const toolInput = extractAnthropicToolInput(data, tool);
            if (toolInput) return { rawText: extractAnthropicText(data), toolInput };
            failIfClosedEarly(data, extractAnthropicText(data));
            // Not the answer but a question: the model called lookup functions.
            if (lookupDeclarations.length) {
                const lookupCalls = lookupCallsFromAnthropic(data, tool.name);
                if (lookupCalls.length) return { rawText: extractAnthropicText(data), toolInput: null, lookupCalls };
            }

            // Streaming moved the overload refusal from an HTTP status into an
            // error EVENT on a 200, which the status-code retry above cannot see.
            // Without this a provider hiccup costs the player the whole turn.
            if (isBusyErrorPayload(data?.error) && !retriedAfterOverload && attempt < retries
                && canRetryBeforeDeadline(deadline, OVERLOADED_RETRY_DELAY)) {
                retriedAfterOverload = true;
                console.warn(`[ai] Anthropic reported "${errorPayloadText(data.error)}" mid-stream; retrying once in ${OVERLOADED_RETRY_DELAY / 1000}s`);
                await sleep(OVERLOADED_RETRY_DELAY, signal);
                continue;
            }
            // A tool call the stream was cut off partway through: the fragment is
            // logged, never returned as content. Half a turn presented as a whole
            // one is worse than falling back (see jsonSalvage.js).
            if (data?.partialToolJson) {
                logDebugEvent("warn", `[ai] Anthropic tool call was cut off mid-argument.`, {
                    partialChars: data.partialToolJson.length,
                }, { verbose: true });
            }
            // Still refusing: say so, rather than hand back an empty "answer".
            const anthropicToolText = extractAnthropicText(data);
            if (!anthropicToolText && data?.error) throw toolStreamRefusalError("Anthropic", data.error, retriedAfterOverload);
            return { rawText: anthropicToolText, toolInput: null };
        }
        const text = extractAnthropicText(data);
        keepProseClosedEarly(data?.closedEarly, text, onUnmarkedEnd);

        // The advisor's lookup functions, from an endpoint that answered buffered.
        if (!tool && chatTools.length && !requireOutputTool) {
            const chatCalls = lookupCallsFromAnthropic(data, "");
            if (chatCalls.length) return { chatText: text, lookupCalls: chatCalls };
        }

        if (!text) {
            throw new Error("Anthropic response did not contain text.");
        }

        return text;
    }
    throw retriesSpentError("Anthropic", retries);
}

async function callAnthropicCompatible(systemPrompt, history, {
    canFallBack = false,
    deadline,
    entrySettings,
    maxTokens,
    onActivity,
    onChunk,
    onReceived,
    onRequest,
    onSend,
    onToolStream,
    onTransport,
    onUnmarkedEnd,
    onUsage,
    rateLimitPolicy = "next",
    reasoningEnabled,
    retries = 3,
    retryDelay = 15000,
    onModel,
    signal,
    staticPrefixEnd,
    sharedPrefixEnd = null,
    tool,
    taskKey = "",
    lookupTools,
    requireOutputTool = false,
} = {}) {
    let retriedAfterOverload = false;
    // Lookup functions (lookupTools.js) declared beside the output function.
    const lookupDeclarations = tool && Array.isArray(lookupTools) ? lookupTools : [];
    // Same as the native path: tool calls stream, and this flips if the proxy
    // refuses to so the call retries buffered.
    let streamingDisabled = false;
    const settings = entrySettings;
    const endpoint = normalizeEndpoint(settings.endpoint);

    if (!endpoint) {
        throw missingSetupError("Go to **settings** and enter the Anthropic Compatible endpoint (a self-hosted Anthropic Messages API proxy).", "no endpoint set");
    }

    const apiKey = settings.apiKey.trim();
    const model = await resolveModel("anthropic-compatible", {
        entrySettings,
        fallbackModel: ANTHROPIC_DEFAULT_MODEL,
        providerLabel: "Anthropic Compatible",
        signal,
    });
    onModel?.(model);
    const samplingKey = temperatureRefusalKey({ provider: "Anthropic Compatible", endpoint, model });
    const streamingKey = streamingRefusalKey(samplingKey, Boolean(tool) || isLookupChat(tool, onChunk, lookupTools));
    streamingDisabled = streamingRefusals.has(streamingKey);

    // Self-hosted proxy: tried directly first, falling back to the local relay
    // if it refuses the browser call (providerFetch). The browser-access opt-in
    // the real API needs is dropped — a proxy served over a website must send its
    // own CORS headers — and the key rides as x-api-key only if provided.
    const headers = {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
        ...(apiKey ? { "x-api-key": apiKey } : {}),
    };

    const reasoning = typeof reasoningEnabled === "boolean" ? reasoningEnabled : getReasoningEnabled();
    const customParams = parseCustomParams(settings.customParams, "Anthropic Compatible");
    // Uncapped by default -> the model's own maximum (learned from a prior 400),
    // while honoring an explicit positive customParams.max_tokens override.
    let requestedMaxTokens = Number(maxTokens) > 0
        ? Number(maxTokens)
        : Number(customParams.max_tokens) > 0
            ? Number(customParams.max_tokens)
            : (anthropicModelMax.get(model) || ANTHROPIC_MAX_OUTPUT);
    delete customParams.max_tokens;
    // A temperature goes only to a model that takes one (see callAnthropic).
    let temperatureRefused = customParamsThink(customParams) || temperatureRefusals.refuses(samplingKey);

    // This is a SELF-HOSTED PROXY, not Anthropic — the same risk the
    // OpenAI-compatible path carries, and the reason both exist as separate
    // providers from their native siblings. A proxy may accept `tool_choice` and
    // then not enforce it, leaving the model free to narrate its plan and never
    // emit the call. Native Anthropic honours its own contract and needs none of
    // this, which is why it does not have it.
    //
    // The Messages API has no `response_format`, so there is no json_schema or
    // json_object rung here: the ladder is two steps, tool -> text_json, with the
    // schema moved into the system prompt. A shorter fall, but the FIRST step is
    // the one that rescued a real endpoint.
    const anthropicStartMode = startingStructuredMode(settings.structuredMode) === "tool" ? "tool" : "text_json";
    let structuredMode = tool ? anthropicStartMode : "text";
    let insistedOnToolCall = false;
    // Per Fallback entry: the observation is per provider AND model (the same
    // proxy can front one model that honours tool calling and one that does not),
    // and an entry is exactly that pair.
    const observerKey = settings.id;

    let chatToolsRefused = false;
    let concessions = 0;
    const canConcede = () => concessions < 6;
    for (let attempt = 1; attempt <= retries; attempt++) {
        const useToolChannel = Boolean(tool) && structuredMode === "tool";
        // The advisor's lookup functions (chatLookupsFor). Extended thinking is
        // left out while they are declared: an answer that follows a lookup has
        // to hand its thinking block back with the call, and the history keeps
        // no thinking blocks.
        const chatTools = chatLookupsFor(tool, onChunk, lookupTools, chatToolsRefused);
        const thinks = reasoning && !tool && !chatTools.length;
        // In text_json the schema has to travel in the prompt, since there is no
        // parameter to carry it. The sentinel gives a rambling model a defined
        // point to stop planning and start answering (jsonSalvage.js).
        const requestSystemPrompt = tool && structuredMode === "text_json"
            ? `${systemPrompt}\n\nReturn only one JSON object matching this JSON Schema. Do not use markdown or prose outside the object.\n${JSON.stringify(tool.schema)}\n\n${ANSWER_SENTINEL_DIRECTIVE}`
            : systemPrompt;
        // EVERY request streams unless the gateway has refused to. The reason is
        // keep-alive, not rendering: a buffered request sends zero bytes for the
        // whole generation, which is indistinguishable from a dead one, and a
        // gateway closes it (the 502 at 301.7s behind streamAssembly.js).
        //
        // Diplomatic chat was the last buffered path in the game, being the only
        // call with neither a tool nor an onChunk. It failed on exactly this: an
        // NVIDIA endpoint 502ing every leader reply after ~38s of silence, while
        // the ADVISOR - a BIGGER prompt on the same endpoint - worked fine, because
        // it renders tokens and therefore streamed. Nothing downstream changes: the
        // readers reassemble the provider's normal envelope.
        const streamThisRequest = !streamingDisabled;
        // A model that refuses a forced tool_choice is asked for the call in words.
        const forceTool = forcesToolChoice(model, samplingKey);
        const lookupsAllowed = lookupDeclarations.length > 0 && !requireOutputTool;
        const followUp = lookupsAllowed || chatTools.length > 0 || lookupRoundCount(history) > 0;
        const messages = withCachedHistory(toAnthropicMessages(chatToolsRefused ? flattenLookupRounds(history) : history), { followUp });
        const body = {
            model,
            // The default TTL only: a proxy may not take the field.
            system: buildAnthropicSystemContent(requestSystemPrompt, staticPrefixEnd, { followUp, sharedPrefixEnd }),
            max_tokens: requestedMaxTokens,
            ...(thinks ? { thinking: thinkingFor({ adaptive: thinksAdaptive(model) || adaptiveThinkingLearned.has(samplingKey) }) } : {}),
            ...temperatureBody(taskKey, { enabled: !thinks && !temperatureRefused }),
            // Streamed for BOTH the advisor (onChunk, tokens to the UI) and tool
            // calls. A tool call must stream because the Messages API refuses a
            // non-streaming request whose max_tokens implies a long generation —
            // and max_tokens above is the model's own maximum, uncapped on
            // purpose — so a timeline jump could be rejected before generating a
            // single token. readAnthropicStreamedResponse rebuilds the envelope.
            ...(streamThisRequest ? { stream: true } : {}),
            messages: useToolChannel && !forceTool
                ? withToolCallReminder(messages, toolCallReminder({ toolName: tool.name, lookupsAllowed }))
                : messages,
            ...customParams,
            ...(chatTools.length ? {
                tools: chatTools.map((entry) => ({ name: entry.name, description: entry.description, input_schema: entry.schema })),
                // Free to answer or ask; on the round that must answer, only answer.
                tool_choice: { type: requireOutputTool ? "none" : "auto" },
            } : {}),
            ...(useToolChannel ? {
                tools: [
                    { name: tool.name, description: tool.description, input_schema: tool.schema },
                    ...lookupDeclarations.map((entry) => ({ name: entry.name, description: entry.description, input_schema: entry.schema })),
                ],
                tool_choice: structuredToolChoice({ forced: forceTool, toolName: tool.name, lookupsAllowed }),
            } : {}),
        };
        // The request goes out now: the skip's progress row starts its count
        // from here, again on every retry (requestActivity.js).
        onSend?.();
        const response = await providerFetch(`${endpoint}/messages`, { headers, payload: body, signal, onTransport });
        onRequest?.(response.status);

        if (RETRYABLE_HTTP_STATUSES.has(response.status)) {
            await retryOrFailByStatus(response, {
                attempt, retries, retryDelay, deadline, signal, canFallBack, rateLimitPolicy, providerLabel: "The Anthropic-compatible endpoint",
            });
            continue;
        }

        if (!response.ok) {
            const payload = await readErrorPayload(response);
            const message = extractErrorMessage(payload, `Anthropic-compatible request failed (${response.status})`);
            const failure = classifyProviderFailure({ status: response.status, payload });
            if (waitingCannotFix(failure)) throw providerFailureError(message, failure);
            // Honor the model's own max_tokens ceiling (the cap was removed on purpose).
            const capMatch = /max_tokens:\s*\d+\s*>\s*(\d+)/i.exec(message);
            if (response.status === 400 && capMatch && Number(capMatch[1]) > 0
                && Number(capMatch[1]) < requestedMaxTokens && canConcede()) {
                anthropicModelMax.set(model, Number(capMatch[1]));
                requestedMaxTokens = Number(capMatch[1]);
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // A model this game did not know refuses forced tool calls: ask with
            // "auto" and the reminder, now and for the rest of the session.
            if (response.status === 400 && useToolChannel && forceTool && isForcedToolChoiceRefusal(message) && canConcede()) {
                forcedToolChoiceRefusals.add(samplingKey);
                console.warn(`[ai] Anthropic-compatible: ${model} refuses a forced tool_choice; asking with "auto" from now on.`);
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // The model takes no thinking budget: it thinks "adaptive". Ask so,
            // now and for the rest of the session (anthropicThinking.js).
            if (response.status === 400 && body.thinking?.type === "enabled" && isEnabledThinkingRefusal(message) && canConcede()) {
                adaptiveThinkingLearned.add(samplingKey);
                console.warn(`[ai] Anthropic-compatible: ${model} refuses a thinking budget; asking it to think adaptively from now on.`);
                concessions += 1;
                attempt -= 1;
                continue;
            }
            if (response.status === 400 && !temperatureRefused && body.temperature !== undefined && customParams.temperature === undefined
                && isTemperatureRefusal(message, payload) && canConcede()) {
                temperatureRefused = true;
                temperatureRefusals.learn(samplingKey);
                console.warn(`[ai] Anthropic-compatible: ${model} refused the requested temperature; retrying at the model's own, and remembering.`);
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // The OTHER max_tokens complaint, and the one that used to cost a
            // whole turn: the API refuses a non-streaming request this long
            // instead of naming a ceiling, so capMatch above never fires and the
            // error fell straight through to the canned fallback. Only reachable
            // if streaming was turned off below.
            if (response.status === 400 && streamingDisabled && isStreamingRequired(message) && canConcede()) {
                streamingDisabled = false;
                streamingRefusals.delete(streamingKey);
                console.warn("[ai] Anthropic-compatible requires streaming for a request this long; re-enabling it.");
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // The reverse: an endpoint that will not stream at all. Give up the
            // keep-alive rather than the request.
            if (response.status === 400 && streamThisRequest && isStreamingRefusal(message, payload) && canConcede()) {
                streamingDisabled = true;
                streamingRefusals.add(streamingKey);
                console.warn("[ai] Anthropic-compatible refused a streamed request; retrying buffered — long turns may time out.");
                concessions += 1;
                attempt -= 1;
                continue;
            }
            // The advisor's lookup functions, refused: ask again without them,
            // once, with any earlier lookup rounds as text.
            if (response.status === 400 && !chatToolsRefused && isLookupChat(tool, onChunk, lookupTools) && canConcede()) {
                chatToolsRefused = true;
                console.warn("[ai] The Anthropic-compatible endpoint refused the advisor's lookup functions; asking again without them.");
                concessions += 1;
                attempt -= 1;
                continue;
            }
            throw refusedRequestError("The Anthropic-compatible endpoint", message, failure);
        }

        if (onChunk && !tool && String(response.headers.get("content-type") || "").includes("text/event-stream")) {
            const callState = chatTools.length && !requireOutputTool ? createAnthropicStreamState() : null;
            const streamResult = await streamTextSSE(response, anthropicStreamDelta, onChunk, callState ? (frame) => applyAnthropicFrame(callState, frame) : null, onUnmarkedEnd);
            if (streamResult.usage) onUsage?.(streamResult.usage);
            const chatCalls = callState ? lookupCallsFromAnthropic(finishAnthropicStream(callState), "") : [];
            if (chatCalls.length) return { chatText: streamResult.text, lookupCalls: chatCalls };
            if (streamResult.text) return streamResult.text;
            // overloaded_error arrives as an error EVENT on a 200 stream, so the
            // status-code retry above never sees it. Wait and ask once more.
            if (!retriedAfterOverload && isBusyErrorPayload(streamResult.streamError) && attempt < retries
                && canRetryBeforeDeadline(deadline, OVERLOADED_RETRY_DELAY)) {
                retriedAfterOverload = true;
                console.warn(`[ai] Anthropic-compatible reported "${errorPayloadText(streamResult.streamError)}" mid-stream; retrying once in ${OVERLOADED_RETRY_DELAY / 1000}s`);
                await sleep(OVERLOADED_RETRY_DELAY, signal);
                continue;
            }
            throw streamFailureError("Anthropic-compatible", streamResult, {
                retried: retriedAfterOverload,
                fallbackMessage: "Anthropic-compatible response did not contain text.",
            });
        }

        // A streamed tool call comes back as SSE; readAnthropicStreamedResponse
        // rebuilds the Messages envelope the extractors below already read, so
        // nothing downstream can tell the difference. Branch on what actually
        // arrived, so an endpoint that ignored stream:true still works.
        const data = String(response.headers.get("content-type") || "").includes("text/event-stream")
            ? await readAnthropicStreamedResponse(response, onActivity, onToolStream, onReceived)
            : await readJsonAnswer(response, "Anthropic Compatible");
        onUsage?.(data);
        if (tool) {
            const toolInput = extractAnthropicToolInput(data, tool);
            if (toolInput) return { rawText: extractAnthropicText(data), toolInput };
            failIfClosedEarly(data, extractAnthropicText(data));
            // Not the answer but a question: the model called lookup functions.
            if (lookupDeclarations.length) {
                const lookupCalls = lookupCallsFromAnthropic(data, tool.name);
                if (lookupCalls.length) return { rawText: extractAnthropicText(data), toolInput: null, lookupCalls };
            }

            // Streaming moved the overload refusal from an HTTP status into an
            // error EVENT on a 200, which the status-code retry above cannot see.
            // Without this a provider hiccup costs the player the whole turn.
            if (isBusyErrorPayload(data?.error) && !retriedAfterOverload && attempt < retries
                && canRetryBeforeDeadline(deadline, OVERLOADED_RETRY_DELAY)) {
                retriedAfterOverload = true;
                console.warn(`[ai] Anthropic-compatible reported "${errorPayloadText(data.error)}" mid-stream; retrying once in ${OVERLOADED_RETRY_DELAY / 1000}s`);
                await sleep(OVERLOADED_RETRY_DELAY, signal);
                continue;
            }
            // A tool call the stream was cut off partway through: the fragment is
            // logged, never returned as content. Half a turn presented as a whole
            // one is worse than falling back (see jsonSalvage.js).
            if (data?.partialToolJson) {
                logDebugEvent("warn", `[ai] Anthropic-compatible tool call was cut off mid-argument.`, {
                    partialChars: data.partialToolJson.length,
                }, { verbose: true });
            }

            const anthropicText = extractAnthropicText(data);
            // Still refusing: say so, rather than hand back an empty "answer".
            if (!anthropicText && data?.error) throw toolStreamRefusalError("Anthropic Compatible", data.error, retriedAfterOverload);
            // No tool call, and what came back holds nothing a salvage pass could
            // parse (isProseWithoutPayload). The proxy accepted
            // tool_choice without enforcing it, so asking again more firmly
            // achieves nothing — change the channel instead. There is only one
            // step down on this API, but it is the step that matters.
            if (structuredMode === "tool" && !insistedOnToolCall && attempt < retries
                && isProseWithoutPayload(anthropicText) && canRetryBeforeDeadline(deadline, 0)) {
                insistedOnToolCall = true;
                structuredMode = "text_json";
                console.warn(`[ai] Anthropic Compatible answered in words instead of calling ${tool.name}; dropping from tool to text_json`);
                continue;
            }
            if (anthropicText) {
                noteStructuredModeLanding(observerKey, anthropicStartMode, structuredMode, settings.structuredMode);
            }
            return { rawText: anthropicText, toolInput: null };
        }
        const text = extractAnthropicText(data);
        keepProseClosedEarly(data?.closedEarly, text, onUnmarkedEnd);

        // The advisor's lookup functions, from an endpoint that answered buffered.
        if (!tool && chatTools.length && !requireOutputTool) {
            const chatCalls = lookupCallsFromAnthropic(data, "");
            if (chatCalls.length) return { chatText: text, lookupCalls: chatCalls };
        }

        if (!text) {
            throw new Error("Anthropic-compatible response did not contain text.");
        }

        return text;
    }
    throw retriesSpentError("The Anthropic-compatible endpoint", retries);
}

function dispatchToProvider(provider, systemPrompt, history, providerOpts) {
    switch (provider) {
    // The player's own Agent, through the local server's Agent queue (ADR 0008).
    case AGENT_PROVIDER:
        return agentClient.call(systemPrompt, history, providerOpts);
    case "openai":
        return callOpenAI(systemPrompt, history, providerOpts);
    case "anthropic":
        return callAnthropic(systemPrompt, history, providerOpts);
    case "anthropic-compatible":
        return callAnthropicCompatible(systemPrompt, history, providerOpts);
    case "openai-compatible":
        return callOpenAICompatible(systemPrompt, history, providerOpts);
    case "gemini":
    default:
        return callGemini(systemPrompt, history, providerOpts);
    }
}

// ---------------------------------------------------------------------------
// Conversation logging
// ---------------------------------------------------------------------------
//
// Everything the model is told and everything it says back, for the diagnostics
// log (runtime/debugLog.js). Every call here is `{ verbose: true }`, so with
// detailed logging off it is one boolean test and nothing else; with it on, it
// is the record that makes an advisor or diplomacy bug reproducible — the bugs
// people report on these paths ("it forgot what I told it", "it answered as the
// wrong country", "the letter it drafted is not what was sent") are all about
// the content of an exchange, which a log of the exchange's SHAPE cannot settle.
//
// The system prompt is the exception: it is the whole campaign rendered through
// a template, tens of thousands of characters, and one of them would evict
// everything around it even from the enlarged detailed-mode budget. Its size is
// logged instead — enough to catch the case where it came out empty or absurd —
// while the messages either side of it go in whole.
const conversationChars = (history) => (Array.isArray(history) ? history : [])
    .reduce((total, entry) => total + (entry?.parts ?? [])
        .reduce((sum, part) => sum + String(part?.text ?? "").length, 0), 0);

const conversationShape = (systemPrompt, history) => ({
    systemPromptChars: String(systemPrompt ?? "").length,
    historyMessages: Array.isArray(history) ? history.length : 0,
    historyChars: conversationChars(history),
});

const elapsedSeconds = (startedAt) => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;

// Whether an entry's server is KoboldCpp (koboldCpp.js): its endpoint has
// answered as one, or the model it is set to is one of KoboldCpp's. Only an
// OpenAI-compatible endpoint can be.
const entryIsKoboldCpp = (entry) => entry?.provider === "openai-compatible"
    && koboldCppServers.isKoboldCpp({ endpoint: normalizeEndpoint(entry.endpoint), model: entry.model });

// The output limit a request to this entry carries and whose it is
// (contextWindow.js outputLimitFor). callAI settles both once per attempt,
// writes the limit in the request's log line and hands `koboldCpp` to the
// provider path, so the line and the request cannot disagree: a server
// recognised while the call is in the air changes the next call, not this one.
// Only the OpenAI-style paths take a limit from the entry's custom parameters
// as it stands.
const entryOutputLimit = (entry, maxTokens, koboldCpp) => {
    const openAiStyle = entry?.provider === "openai" || entry?.provider === "openai-compatible";
    return outputLimitFor({
        maxTokens,
        customParams: openAiStyle ? parseCustomParams(entry.customParams) : null,
        koboldCpp,
    });
};

// Lookup rounds (lookupTools.js, toolTurns.js). A structured task may hand
// callAI `lookups: { tools, execute, maxRounds?, onRound? }`: the lookup
// functions are declared beside the task's output function, and when the model
// calls them instead of answering, each call is answered here (from the live
// campaign, by the task's executor) and the exchange goes back as the next
// turns of the same conversation. That repeats until the model calls the
// output function, or the round budget is spent and the final request is made
// with only the output function callable. One provider request per round; the
// system prompt is byte-identical across rounds, so a cached prefix pays off.
// Three, not more: every round re-sends the whole prompt, and a model that
// asks one question per round spent seven rounds and three hundred thousand
// prompt tokens on one jump. The directive tells it to ask everything at once.
// Six with no request limit (requestBudget.js lookupRoundLimit): the
// prompt is slimmer there, and on Anthropic every round reads the one before
// from the cache (withCachedHistory).
const defaultLookupRounds = () => lookupRoundLimit({ unlimited: unlimitedRequests() });

// A chat's round comes back as { chatText, lookupCalls } when the model asked
// (chatLookupsFor); once it stops asking, what the caller gets is the text.
const chatAnswer = (result) => (result && typeof result === "object" && typeof result.chatText === "string" ? result.chatText : result);

// Every round the model spends asking is reported to `onRound` — callAI
// writes it to the telemetry record and the diagnostics log — so "what did
// the model look up before it answered" is answerable from the console.
//
// Answered rounds are kept on `carry` (toolTurns.js): the next attempt — the
// next Fallback entry, or the task's retry — starts with them and only the rest
// of the round budget, rather than asking again what was already answered.
//
// A lookup the model repeats, with the arguments it already had answered, is
// not answered a second time (toolTurns.js answerLookupCalls): it is told its
// answer is above, and every request of the task after that offers only the
// output function, this attempt's and the next one's (`carry.outputOnly`).
// `outputToolName` is named in what the repeat is told; a chat has none.
async function runWithLookups(lookups, history, dispatch, { label, provider, onRound = null, carry = null, outputToolName = "" }) {
    const tools = Array.isArray(lookups?.tools) ? lookups.tools.filter((entry) => entry?.name && entry?.schema) : [];
    if (!tools.length || typeof lookups?.execute !== "function") return dispatch(history, {});
    const maxRounds = Number.isInteger(lookups.maxRounds) && lookups.maxRounds >= 0 ? lookups.maxRounds : defaultLookupRounds();
    const baseHistory = Array.isArray(history) ? history : [];
    const carried = carriedRoundCount(carry);
    if (carried) {
        logDebugEvent("ai-call", `${label}: ${provider} starts with ${carried} lookup round${carried === 1 ? "" : "s"} already answered.`, undefined, { verbose: true });
    }
    let conversation = withCarriedRounds(baseHistory, carry);
    // Every call this task has already had answered, on this attempt or an earlier one.
    const answeredKeys = answeredLookupKeys(carry?.rounds);
    const answeredMapEvidence = answeredMapEvidenceKeys(carry?.rounds);
    let outputOnly = carry?.outputOnly === true;
    let roundStartedAt = Date.now();
    for (let round = 0; ; round += 1) {
        const requireOutputTool = outputOnly || carried + round >= maxRounds;
        if (round > 0) lookups.onRound?.(round);
        // How many rounds are answered already, carried ones too: Gemini asks a
        // watched answer after its one lookup round with no function declared
        // (geminiAnswer.js), so that the answer streams.
        const result = await dispatch(conversation, { lookupTools: tools, requireOutputTool, lookupRoundsAnswered: carried + round });
        const calls = Array.isArray(result?.lookupCalls) ? result.lookupCalls : [];
        // The answer, or a request that could not be turned into one (a final
        // round still asking questions falls through to the runner's retry).
        if (!calls.length || result?.toolInput || requireOutputTool) {
            // A chat (the advisor) answers in text, and that is its answer.
            const answer = chatAnswer(result);
            const answered = Boolean(result?.toolInput) || typeof answer === "string";
            if (round > 0) {
                logDebugEvent("ai-call", `${label}: ${provider} answered after ${round} lookup round${round === 1 ? "" : "s"}${answered ? "" : " without calling the output function"}.`,
                    { lookupRounds: lookupRoundCount(conversation), answered, forcedOutput: requireOutputTool });
            }
            return answer;
        }
        const elapsedMs = Date.now() - roundStartedAt;
        const { results, answered, repeated } = await answerLookupCalls(calls, {
            execute: lookups.execute,
            answeredKeys,
            answeredMapEvidence,
            outputToolName,
        });
        for (const call of calls) answeredKeys.add(lookupCallKey(call));
        for (const result of results) {
            const key = mapLookupEvidenceKey(result.name, result.response);
            if (key) answeredMapEvidence.add(key);
        }
        // Always logged: the calls and what they cost, one line. The full
        // arguments and answers ride along only in detailed mode.
        logDebugEvent("ai-call", `${label}: lookup round ${round + 1} on ${provider}: ${answered.map((entry) => entry.label).join("; ")}.`, {
            answers: answered.map((entry) => (entry.repeated
                ? `${entry.name} REPEATED, not answered again`
                : `${entry.name} ${entry.repeatedEvidence ? "REPEATED MAP EVIDENCE " : ""}${entry.error ? "ERROR " : ""}${entry.response.length} chars`)).join("; "),
            modelMs: elapsedMs,
        });
        if (repeated && !outputOnly) {
            outputOnly = true;
            if (carry && typeof carry === "object") carry.outputOnly = true;
            logDebugEvent("ai-call", `${label}: ${provider} repeated a lookup or returned identical resolved map evidence; from here it is offered only ${outputToolName || "its answer"}.`);
        }
        logDebugEvent("ai-call", `${label}: lookup round ${round + 1} in full.`, answered.map((entry) => ({
            call: entry.label, args: entry.args, response: entry.response,
        })), { verbose: true });
        try {
            onRound?.({ round: round + 1, calls: answered, elapsedMs });
        } catch (error) {
            console.warn("[ai] a lookup-round observer threw; continuing.", error);
        }
        conversation = appendLookupRound(conversation, calls, results);
        carryLookupRound(carry, baseHistory.length, calls, results);
        roundStartedAt = Date.now();
    }
}

// A call that failed without the provider saying why, because it never reached
// the provider at all (isUnreachableError), or lost it partway through the
// answer. The second reads as what it is: "network error" told the player
// nothing, and the same break seen through the relay keeps the relay's own
// words (relayResponse.js) and gets the same mark.
const asUnreachable = (error, signal) => {
    if (error?.providerFailure || signal?.aborted || error?.name === "AbortError") return error;
    if (isBrokenBodyError(error)) return connectionClosedError(error);
    if (error?.message === RELAY_CUT_OFF_MESSAGE) {
        error.providerFailure = couldNotBeReached();
        error.connectionClosed = true;
    } else if (isUnreachableError(error)) {
        error.providerFailure = couldNotBeReached();
    }
    return error;
};

// What happened to an entry, in the words a Settings row and a notice use.
const describeFailure = (entry, failure) => {
    switch (failure?.kind) {
    case "spent": return entry.provider === "gemini" ? "has used today's allowance" : "has used its allowance";
    case "unusable": return `can't be used: ${failure.reason}`;
    case "rateLimited": return "is rate limited";
    case "tooBig": return `cannot take a request this size (${failure.reason})`;
    default: return failure?.reason === "could not be reached" ? "could not be reached" : "is busy";
    }
};

// Every mark, into the Diagnostics log with when it clears: a turn answered by
// three models is otherwise impossible to read back. A request passed over for
// its size leaves no mark (`state` null): the entry is skipped for this request only.
function logFallbackMark(label, entry, failure, state) {
    const clears = !state
        ? "for this request only"
        : state.unusable
            ? "until it is edited"
            : `until ${formatResetTime(state.spentUntil ?? state.skipUntil)}`;
    logDebugEvent("ai", `${label}: Fallback list — ${entry.label} ${describeFailure(entry, failure)}; skipped ${clears}.`, {
        provider: entry.provider,
        kind: failure.kind,
        reason: failure.reason || "(none given)",
    }, { problem: failure.kind === "unusable" });
}

// Once per switch, not once per call (the runner only reports the entries a
// call marked itself). The game UI shows it as a short notice.
// `to` is null when nothing below answered either: the notice then says only
// what ran out, and the call's own error says the rest.
function announceFallbackSwitch({ skipped, to }) {
    const lost = skipped.map(({ entry, failure }) => `${entry.label} ${describeFailure(entry, failure)}`).join("; ");
    const message = to ? `${lost}. Now using ${to.label}.` : `${lost}.`;
    logDebugEvent("ai", `Fallback list: ${message}`);
    try {
        window.dispatchEvent(new CustomEvent("ai:fallback-switch", { detail: { message } }));
    } catch { /* no window (tests, the harness) — the log line stands */ }
}

export async function callAI(systemPrompt, history, opts = {}) {
    // Non-English players get replies in their language at the source —
    // native answers beat post-translating them (see runtime/i18n.js).
    //
    // `logLabel` names the conversation this call belongs to ("advisor",
    // "diplomacy → France", a gameplay task key) so the transport entries below
    // line up with the message entries their callers write. It is stripped here
    // alongside languageMode because it is ours: no provider function should
    // ever see it, and callGemini would silently drop it anyway.
    // `__debug` (task, attempt, simulated days) and `__debugSink` (where the
    // task runner wants the record back, to attach the validation outcome)
    // are ours too, and stripped for the same reason.
    // `lookups` is ours as well: the loop above runs it, the providers only
    // ever see the per-round `lookupTools` / `requireOutputTool` it derives.
    // `requestKind` says whether the player asked for this call or the game made
    // it in the background, and `onRequest` lets the caller count along (a time
    // skip reports what it cost): both are for the request budget below.
    // `spender` is the time-skip task the call spends on (requestBudget.js), set
    // only inside a skip, and `agentKind` what else the player started (an
    // advisor message, a diplomatic reply, a Game Master command, an
    // interactive event): together they decide whether an Agent entry answers
    // the call (providerConfig.js entryServesCall).
    const {
        languageMode = "ui", logLabel = "", __debug: debugMeta = null, __debugSink: debugSink = null, __metricsSink: metricsSink = null, __pinnedModel: pinnedModel = null, lookups = null,
        requestKind = PLAYER_REQUEST, onRequest: observeRequest = null, spender = "", agentKind = "",
        groupDebug = null,
        ...providerOpts
    } = opts;
    // The difficulty's priority line opens every system prompt the game sends
    // about the player's world (runtime/difficulty.js): a time skip, a leader,
    // the advisor, an interactive event, a director. Here, because every call
    // comes through here, so no task can be built without it; the tasks that
    // decide nothing for the player are named there and get nothing. It is the
    // same for every call of a campaign, so the cacheable prefix of the prompt
    // (promptLayout.js) still leads it and is longer by the line.
    if (providerOpts.staticPrefixEnd == null) {
        const known = conversationPrefixEnd(systemPrompt);
        if (known != null) providerOpts.staticPrefixEnd = known;
    }
    try {
        const savedGame = await readJson(JSON_URLS.game, { defaultValue: {} });
        const led = withDifficultyPriority({
            systemPrompt,
            taskKey: providerOpts.taskKey,
            difficulty: savedGame?.difficulty,
            staticPrefixEnd: providerOpts.staticPrefixEnd ?? null,
        });
        // The lead goes in front of everything, so the shared boundary moves by as much.
        const lead = led.systemPrompt.length - systemPrompt.length;
        systemPrompt = led.systemPrompt;
        if (providerOpts.staticPrefixEnd != null) providerOpts.staticPrefixEnd = led.staticPrefixEnd;
        if (providerOpts.sharedPrefixEnd != null && Number.isFinite(Number(providerOpts.sharedPrefixEnd))) {
            providerOpts.sharedPrefixEnd = Number(providerOpts.sharedPrefixEnd) + lead;
        }
    } catch {
        // Without the save the call goes out as it was built.
    }
    const directive = languageMode === "none" ? ""
        : languageMode === "chat" ? chatLanguageDirective()
        : languageDirective();
    if (directive) {
        systemPrompt = `${systemPrompt}\n\n${directive}`;
    }
    // A shared round another player's device pays for (multiplayer/host/
    // settings.js payment "cycle"): each request of the round's skip goes, as
    // it was built here, to that device, which carries it to its own AI; its
    // answer comes back in a provider's shape, with the rest of this call's
    // contract (roundCarrier.js CALL_CONTRACT: lookup rounds counted and kept,
    // the output limit, the failure's kind). No key leaves any device, and none
    // of this one's providers is asked.
    const carried = carriedCall({ systemPrompt, history, opts: providerOpts, lookups, spender, onRequest: observeRequest, debugSink });
    if (carried) {
        logDebugEvent("ai-call", `${logLabel || "AI call"}: carried to the device of the player who pays this round.`, { promptChars: systemPrompt.length }, { verbose: true });
        return carried;
    }

    const routing = resolveTaskFallbackEntries(providerOpts.taskKey);
    const { entries, preferredEntryId } = pinnedModel ? resolvePinnedModelEntries(routing.entries, pinnedModel) : routing;
    // Named for where the call STARTS; the answer names who actually answered.
    const firstChoice = entries.find((entry) => entry.id === preferredEntryId) ?? entries[0];
    const provider = firstChoice?.provider ?? "(none)";
    const label = logLabel || "AI call";
    const startedAt = Date.now();
    // Telemetry (Settings → AI debug console): one record per call — prompt,
    // answer, model, usage, latency — in memory and, while recording is on, in
    // IndexedDB. A task-runner call is judged by its validator afterwards, so
    // it stays "pending" until that outcome lands through the sink.
    const record = isTelemetryEnabled()
        ? startAiRecord({
            ...(debugMeta && typeof debugMeta === "object" ? debugMeta : {}),
            taskKey: debugMeta?.taskKey ?? providerOpts.taskKey ?? (logLabel || "direct"),
            provider,
            systemPrompt,
            userMessage: Array.isArray(history) ? history.at(-1)?.parts?.[0]?.text ?? "" : "",
            staticPrefixEnd: providerOpts.staticPrefixEnd ?? null,
            awaitingOutcome: Boolean(debugSink),
            ...(groupDebug ? { groupTurnId: groupDebug.turnId,
                groupName: groupDebug.name, groupBatchIndex: groupDebug.batchIndex,
                groupTotalSpeakers: groupDebug.totalSpeakers,
                groupSpeakerIds: groupDebug.speakerIds } : {}),
        })
        : null;
    if (debugSink && typeof debugSink === "object") debugSink.record = record;
    const callShape = {
        ...conversationShape(systemPrompt, history),
        // A reply shown as it arrives, or a task's answer read as it is written
        // (a watched time skip).
        streaming: Boolean(providerOpts.onChunk || providerOpts.onToolStream),
        tool: providerOpts.tool?.name || "(none — raw JSON expected)",
        lookupTools: Array.isArray(lookups?.tools) ? lookups.tools.length : 0,
        maxTokens: providerOpts.maxTokens ?? "(provider maximum)",
        reasoning: getReasoningEnabled(),
    };

    // What the call actually cost, and how long it sat before answering.
    //
    // Character counts have always been logged, but prose, JSON schema and
    // campaign state tokenize at visibly different rates, so they cannot tell a
    // real saving from noise. TTFB matters separately: it isolates prompt
    // evaluation — the part a stable prompt prefix makes nearly free — from
    // generation, which no amount of prompt work speeds up.
    //
    // The timer wraps the caller's own onActivity (runJsonTask passes the idle
    // watchdog's note()), so it observes the first chunk without displacing it.
    const timer = createFirstByteTimer(providerOpts.onActivity);
    // What each request of this call is doing while it is open, for the line
    // under a skip's spinner (requestActivity.js). Only the calls a player may
    // be watching a spinner for: a conversation shows its own reply as it
    // arrives, and nobody waits on a background call or a translation.
    const showsActivity = languageMode !== "chat" && requestKind !== BACKGROUND_REQUEST;
    // The request budget (requestBudget.js): every response any provider path
    // gets is one request against the player's daily allowance, so it is counted
    // HERE, under the lookup rounds, the retries and the Fallback list, rather
    // than per call — one callAI can be many requests. The ledger must never
    // cost a call its answer.
    let providerResponses = 0;
    const noteRequest = (status) => {
        providerResponses++;
        try {
            // The generation's own count, for the AI debug console.
            attachRequestOutcome(record, status);
            requestLedger.note({
                status,
                kind: requestKind === BACKGROUND_REQUEST ? BACKGROUND_REQUEST : PLAYER_REQUEST,
                taskKey: debugMeta?.taskKey ?? providerOpts.taskKey ?? (logLabel || "direct"),
            });
            observeRequest?.(status);
        } catch (error) {
            console.warn("[ai] the request count could not be updated; continuing.", error);
        }
    };
    // Summed across the rounds of a lookup conversation (each round is a
    // whole request); the latest round's own figure is what a lookup round
    // is recorded with.
    let usage = null;
    let roundUsage = null;
    let lookupRounds = 0;
    let lookupCalls = 0;
    // The answer handed back was cut at the model's output limit
    // (providerErrors.js stoppedAtOutputLimit), read off the same envelope the
    // usage is: the last one read is the one whose answer is returned.
    let answerCutAtLimit = false;
    // The output limit the attempt in hand was given (entryOutputLimit): the
    // last attempt is the one that answered.
    let attemptLimit = { tokens: 0, source: "" };
    let answeredProvider = "", answeredModel = "", answerKind = "";
    const transportEvents = [];
    const noteTransport = event => {
        const safe = normalizeTransportEvent({ ...event, provider: answeredProvider, model: answeredModel });
        if (!safe) return;
        if (transportEvents.length < 48) transportEvents.push(safe);
        if (safe.stage === "error" || safe.stage === "body-error") logDebugEvent("ai", `${label}: transport failure details`, safe, { problem: true });
    };
    // The reply handed back came off a stream that ended without saying it had
    // (keepProseClosedEarly). Set by the request whose reply is returned: each
    // request starts it afresh.
    let endedUnmarked = false;

    // The context preflight (contextWindow.js). How big this request is, in
    // tokens as near as four characters a token can say; an entry whose window
    // is known to be too small for it is passed over WITHOUT a request, and one
    // that refuses it teaches its window for next time.
    const requestTokens = estimateTokens(requestChars({
        systemPrompt,
        history,
        tools: [providerOpts.tool, ...(Array.isArray(lookups?.tools) ? lookups.tools : [])].filter(Boolean),
    }));
    const answerReserve = Number(providerOpts.maxTokens) > 0 ? Number(providerOpts.maxTokens) : DEFAULT_ANSWER_RESERVE_TOKENS;
    // Lookup rounds answered on one entry go on to the next (runWithLookups);
    // a caller that retries hands in its own carry so its retry keeps them too.
    const lookupCarry = lookups?.carry && typeof lookups.carry === "object" ? lookups.carry : createLookupCarry();
    // A server on the player's machine or network has the window the player
    // loaded the model with, and asking it again is free: its refusal is not
    // remembered and nothing learned from it is held against it. Only a window
    // the player declared for it counts (contextWindow.js says why).
    const windowIsLearned = (entry) => !endpointIsLocal(entry?.endpoint);
    const rememberContextWindow = (entry, error) => {
        const failure = error?.providerFailure;
        if (failure?.kind !== "tooBig") return;
        if (!windowIsLearned(entry)) {
            logDebugEvent("ai", `${label}: ${entry.label} refused the request as too big for its context window. `
                + "It is a server on this machine or network, where the window is a setting of the loaded model, so nothing is remembered and the next request is sent to it again.",
                { reason: failure.reason, requestTokens }, { problem: true });
            return;
        }
        try {
            const stated = parseContextWindowError(failure.reason);
            const learned = contextWindows.learn(contextWindowKey(entry), {
                limitTokens: stated.limitTokens,
                requestTokens: stated.requestedTokens ?? requestTokens,
            });
            logDebugEvent("ai", `${label}: ${entry.label} refused the request as too big for its context window; `
                + (learned?.limitTokens ? `its window is ${learned.limitTokens} tokens, remembered.` : `a request of ~${requestTokens} tokens is remembered as too big for it.`),
                { reason: failure.reason, requestTokens }, { problem: true });
        } catch (memoryError) {
            console.warn("[ai] the model's context window could not be remembered; continuing.", memoryError);
        }
    };

    const requestScope = beginAiRequestScope(providerOpts.signal);
    providerOpts.signal = requestScope.signal;

    try {
        // The Fallback list (fallbackRunner.js): the task's own pick first,
        // then the list from the top, moving down only past an entry that is
        // Spent, Unusable or busy — or one this request cannot fit. Each attempt
        // runs the whole lookup conversation (runWithLookups) against that one entry.
        const { result, entry: answeredBy } = await runWithFallback({
            entries,
            preferredEntryId,
            store: fallbackStateStore,
            rateLimitPolicy: getRateLimitPolicy(),
            onChunk: providerOpts.onChunk,
            // An Agent entry answers only a player's time-skip calls of the tasks
            // it names; every other call goes past it without a word (ADR 0008).
            // What the player started, of a kind the entry ticks, and not part of
            // a skip the player sent on to their key (Use API key).
            serves: (entry) => entryServesCall(entry, { spender, agentKind, requestKind, sharedGame: hostingSharedGame(), skipPassedOn: agentClient.skipPassedOn() }),
            canAttempt: (entry) => entry.provider === AGENT_PROVIDER ? "" : contextWindows.refusal(contextWindowKey(entry), requestTokens, { reserveTokens: answerReserve, trustLearned: windowIsLearned(entry) }),
            tooBigError: (refused) => providerFailureError(
                nothingFitsMessage(refused.map(({ entry, reason }) => ({ label: entry.label, reason })), requestTokens),
                { kind: "tooBig", reason: "no entry in the Fallback list can fit this request" },
            ),
            attempt: (entry, { canFallBack, onChunk }) => {
                answeredProvider = entry.provider;
                answeredModel = entry.model;
                if (record) record.provider = entry.provider;
                // The output limit is the entry's as much as the call's: its
                // custom parameters can name one, and KoboldCpp is given one
                // where nobody did (entryOutputLimit). Settled here, once for
                // the attempt, so this line says what its requests carry.
                const koboldCpp = entryIsKoboldCpp(entry);
                const limit = entryOutputLimit(entry, providerOpts.maxTokens, koboldCpp);
                attemptLimit = limit;
                logDebugEvent("ai-call", `${label}: request to ${entry.label} [${entry.provider}] (~${requestTokens} tokens).`, {
                    ...callShape,
                    maxTokens: limit.source === "koboldcpp" ? `${limit.tokens} (the game's limit for KoboldCpp)`
                        : limit.source === "custom" ? `${limit.tokens} (the entry's custom parameters)`
                        : callShape.maxTokens,
                }, { verbose: true });
                // An Agent has no lookup rounds: it calls the task's lookups as
                // tools while it answers (agentConnection.js), so none is a request.
                const agentEntry = entry.provider === AGENT_PROVIDER;
                return runWithLookups(agentEntry ? null : lookups, history, (roundHistory, roundOpts) => {
                    // Open from here until this round's answer is in or has
                    // failed: one request, or several when the provider path
                    // asks again (it says so with onSend).
                    const live = showsActivity ? requestActivity.open({ label: `${label} - ${entry.label}`, taskKey: providerOpts.taskKey }) : null;
                    endedUnmarked = false;
                    return dispatchToProvider(entry.provider, systemPrompt, roundHistory, {
                        ...providerOpts,
                        ...roundOpts,
                        onChunk,
                        entrySettings: entry,
                        canFallBack,
                        rateLimitPolicy: getRateLimitPolicy(),
                        koboldCpp,
                        onActivity: timer.note,
                        onTransport: noteTransport,
                        onSend: live?.sent,
                        onReceived: live?.received,
                        onAgentWait: live?.agentWaiting,
                        spender,
                        agentKind,
                        ...(agentEntry && lookups ? { agentLookups: lookups } : {}),
                        onUnmarkedEnd: () => { endedUnmarked = true; },
                        onRequest: noteRequest,
                        onUsage: (data) => {
                            answerCutAtLimit = stoppedAtOutputLimit(data);
                            const reported = normalizeUsage(data);
                            if (!reported) return;
                            roundUsage = reported;
                            usage = sumUsage(usage, reported);
                        },
                        // The model the provider actually resolved (overrides, discovery).
                        onModel: (model) => { answeredModel = String(model ?? ""); if (record) record.model = answeredModel; if (pinnedModel && answeredModel !== pinnedModel.model) throw new Error("Pinned benchmark model changed before request"); },
                    }).catch((error) => {
                        rememberContextWindow(entry, error);
                        const classified = asUnreachable(error, providerOpts.signal);
                        if (isUnreachableError(classified) && !classified?.transportReported) {
                            const lastRoute = transportEvents.findLast(event => event.provider === entry.provider && event.model === answeredModel && event.stage === "headers")?.route;
                            noteTransport({ stage: classified.connectionClosed ? "body-error" : "error", route: classified.connectionClosed ? lastRoute : undefined, ...describeTransportFailure(classified) });
                        }
                        throw classified;
                    }).finally(() => live?.close());
                }, {
                    label,
                    provider: entry.provider,
                    carry: lookupCarry,
                    outputToolName: providerOpts.tool?.name || "",
                    onRound: ({ round, calls, elapsedMs }) => {
                        lookupRounds = round;
                        lookupCalls += calls.length;
                        attachLookupRound(record, { round, calls, elapsedMs, usage: roundUsage });
                        roundUsage = null;
                    },
                });
            },
            onMark: ({ entry, failure, state }) => {
                logFallbackMark(label, entry, failure, state);
                const safe = normalizeTransportEvent({stage:"fallback", provider:entry.provider, model:entry.model, failureKind:failure.kind, failureReason:failure.reason === "could not be reached" ? "unreachable" : "", retryAt:state?.skipUntil ?? state?.spentUntil});
                if (safe && transportEvents.length < 48) transportEvents.push(safe);
            },
            onSwitch: announceFallbackSwitch,
            formatTime: formatResetTime,
        });
        answerKind = structuredAnswerKind(result);
        logDebugEvent("ai-call", `${label}: ${answeredBy.label} [${answeredBy.provider}] ${["empty","reasoning-only"].includes(answerKind) ? "returned no usable answer" : "answered"} in ${elapsedSeconds(startedAt)}.`, {
            answerKind,
            replyChars: typeof result === "string" ? result.length : String(result?.rawText ?? "").length,
            viaToolCall: Boolean(result?.toolInput),
            ...(lookupRounds ? { lookupRounds, lookupCalls } : {}),
            // Omitted rather than zeroed when unknown: a buffered call never
            // fires onActivity, and plenty of gateways report no usage at all.
            ...(timer.firstByteMs === null ? {} : { firstByteMs: timer.firstByteMs }),
            ...(usage ?? {}),
        }, { verbose: true });
        // The model ran into its output limit, so the answer may stop partway.
        // It is handed back all the same: text holding a whole JSON payload is
        // still used. The task runner is told through its sink, and when it
        // finds nothing usable it stops there instead of asking the same
        // question under the same limit (gameplay.js runJsonTask). Always
        // logged: it is the first thing to look for when a turn comes up short.
        if (answerCutAtLimit) {
            if (debugSink && typeof debugSink === "object") debugSink.stoppedAtOutputLimit = true;
            logDebugEvent("ai-call", `${label}: ${answeredBy.label} stopped at its output limit; the answer may be cut short.`, {
                replyChars: typeof result === "string" ? result.length : String(result?.rawText ?? "").length,
                // What the attempt was given, not what the entry would be
                // given now: this very answer can be the one KoboldCpp was
                // recognised by.
                maxTokens: attemptLimit.tokens || "(the call named none)",
                ...(usage?.outputTokens ? { outputTokens: usage.outputTokens } : {}),
            });
        }
        // The reply came off a stream that ended without saying it had: no
        // finish reason, no [DONE], no error. A reply in words is kept all the
        // same (keepProseClosedEarly), and this is the line to look for when
        // one reads as cut short. It carries no detail, so a gateway that ends
        // every stream this way folds into one entry with a count while its
        // replies come close together.
        if (endedUnmarked) {
            logDebugEvent("ai-call", `${label}: ${answeredBy.label}'s stream ended without an end marker (no finish reason, no [DONE]); the reply is kept as it arrived.`);
        }
        attachCallMetrics(record, { usage, firstByteMs: timer.firstByteMs });
        finishAiRecord(record, {
            ok: true,
            rawResponse: typeof result === "string"
                ? result
                : String(result?.rawText ?? "") || (result?.toolInput ? JSON.stringify(result.toolInput) : ""),
        });
        return result;
    } catch (error) {
        // NOT verbose-only. A call that failed is the thing a bug report is most
        // often about, and it is invisible otherwise on the chat paths — the
        // advisor and diplomacy UIs render the error into the transcript and
        // never console.error it, so nothing else would record that it happened.
        // A cancelled call is held back for detailed mode because it is not a
        // failure at all: the player pressed the button.
        const cancelled = error?.name === "AbortError";
        logDebugEvent("ai-call",
            `${label}: ${cancelled ? "call cancelled" : "call FAILED"} after ${elapsedSeconds(startedAt)}${error?.fallbackUnavailable ? " — nothing in the Fallback list can answer" : ""}.`,
            error,
            { verbose: cancelled });
        attachCallMetrics(record, { usage, firstByteMs: timer.firstByteMs });
        finishAiRecord(record, { ok: false, error: cancelled ? "cancelled" : String(error?.message || error) });
        throw error;
    } finally {
        try {
            if (metricsSink && typeof metricsSink === "object") Object.assign(metricsSink, {
                ...(usage || {}), provider: answeredProvider, model: answeredModel,
                estimatedRequestTokens: requestTokens, outputLimitTokens: attemptLimit.tokens || undefined,
                outputLimitSource: attemptLimit.source, firstByteMs: timer.firstByteMs ?? undefined,
                providerResponses, stoppedAtOutputLimit: answerCutAtLimit, streamEndedUnmarked: endedUnmarked, answerKind, transportEvents,
            });
        } catch { /* Optional diagnostics must never change the answer. */ } finally {
            requestScope.finish();
        }
    }
}

// A shared round's request the host sent this device to pay for, on its own AI
// (multiplayer/host/roundPayers.js, the owner's decision 14): carried as the
// host built it, and its answer handed back as it came (roundCarrier.js). A
// lookup the model asks for is answered by the host (`execute`). Nothing of it
// is written on this device; the host applies the answer.
// `onRequest` hears the status of every provider response it causes, which the
// host's skip reads as it reads its own (a contract the provider refused);
// `onActivity` each piece of the answer and `onRound` each lookup round begun,
// which the host's deadline and the round's budget count. This device's own
// settings hold the request, whatever it was sent: no lookups where its own are
// off, no more rounds than its own allow. A failure is thrown with its kind
// (`payFailure`), which is all the host is told: the provider's words stay here.
export async function carryRoundRequest(call, { execute = null, signal = null, onRequest = null, onActivity = null, onRound = null } = {}) {
    const limits = {
        lookups: !savingRequests() && getMapSettingDefaultOn(MAP_SETTING_KEYS.lookupFunctions),
        rounds: lookupRoundLimit({ unlimited: unlimitedRequests() }),
    };
    const { systemPrompt, history, opts, sink, carry } = payerCallOf(call, { execute, signal, onRequest, onActivity, onRound, limits });
    try {
        const result = await callAI(systemPrompt, history, opts);
        // The answer is judged on the host: this device's record of the call is done.
        attachAttemptOutcome(sink.record, { ok: true });
        return answerOf(result, { sink, carry });
    } catch (error) {
        attachAttemptOutcome(sink.record, { ok: false });
        const failed = error instanceof Error ? error : new Error(String(error));
        failed.payFailure = failureOf(error);
        throw failed;
    }
}

// What this device states about paying for a shared round, with no key
// (roundCarrier.js payProfileOf; the host passes over a device that cannot):
// whether its list can answer a round now (an entry that serves one, set up and
// not Spent, Unusable or busy: an Agent never answers a shared round), and its
// own settings that decide what a round spends on its key.
export function roundPayProfile() {
    const list = getResolvedFallbackList();
    const serving = list.filter((entry) => entryServesCall(entry, { spender: "jump", sharedGame: true }));
    const ready = Boolean(sharedRoundAnswerer(list)) && fallbackAvailability({ entries: serving, store: fallbackStateStore }).canAnswer;
    return payProfileOf({
        ready,
        noRequestLimit: noRequestLimit(),
        lookups: getMapSettingDefaultOn(MAP_SETTING_KEYS.lookupFunctions),
        segmented: getMapSetting(MAP_SETTING_KEYS.chunkLongJumps),
        declares: geminiDeclaresTaskFunction("jumpForward"),
    });
}

let promptPack = normalizePromptPack({});
let promptsReady = null;
let promptsReadyKey = "";

async function ensurePromptsLoaded() {
    // The guidance passages arrive in the player's language a moment after boot
    // (runtime/promptTranslations.js); a pack composed before then is recomposed.
    const cacheKey = `${JSON_URLS.prompts}|${promptTranslationsVersion()}`;

    if (!promptsReady || promptsReadyKey !== cacheKey) {
        promptsReadyKey = cacheKey;
        promptsReady = readJson(JSON_URLS.prompts, { defaultValue: {} })
        .then((data) => {
            promptPack = normalizePromptPack(data);
            notePromptsOverLimit(promptPack.overLimit);
            return promptPack;
        })
        .catch((error) => {
            console.warn("Could not load prompts.json", error);
            promptPack = normalizePromptPack({});
            return promptPack;
        });
    }

    await promptsReady;
}

async function buildPromptVariables({
    actionData,
    advisorData,
    chatData,
    eventData,
    gameData,
    pastTalks = null,
    requiredKeys = null,
    speakingAs = "",
    worldData,
}) {
    return buildPromptContext({
        actions: actionData,
        advisor: advisorData,
        chats: chatData,
        events: eventData,
        game: gameData,
        world: worldData,
    }, {
        eventLimit: 16,
        longEventLimit: 24,
        // A conversation never writes regionTransfers: region counts by power,
        // and names only for the player and the speaker (buildWorldSummary).
        conversation: true,
        respondingPolityName: speakingAs,
        // What this prompt is allowed to have READ. A leader speaks as one polity
        // and may only see chats that polity was in; the advisor passes no
        // speakingAs and therefore sees everything, which is correct — it is the
        // player's own staff, and the player is in every chat.
        chatVisibleTo: speakingAs,
        // The passages of the older conversations kept on file that bear on
        // this message (AI/chatArchive.js), found on this device.
        pastTalks,
        // Only what the prompt can show (chatPromptDemand). Without it every
        // advisor and leader message built the whole context, the force
        // posture's border geometry and the city catalog among it.
        requiredKeys,
    });
}

// What a conversation's prompt reads of the context: its template's variables
// over the loaded pack (contextDiagnostics.js promptVariableDemand, the rule
// the tasks use), plus the keys its directives read, less the ones the caller
// overwrites with the conversation's own turns.
const chatPromptDemand = (template, { extra = [], exclude = [] } = {}) => promptVariableDemand({
    helperTemplates: promptPack.helpers,
    promptTemplate: template,
    extra,
    exclude,
});

// Lets the advisor create/edit/remove the player's queued Actions (the same
// queue the Actions panel manages) as part of an ordinary chat reply, instead
// of only through the separate "Get AI suggestions" flow. Appended at call
// time rather than written into defaultPrompts.json's `advisor` text: it is
// the contract advisor.jsx parses, and it lives beside the code that reads it.
const buildAdvisorActionsDirective = (plannedActionsWithIds) => `[Action Planning]
You can propose creating, editing, or removing Actions from this conversation. The player must explicitly click Proceed on each proposal before the existing Actions board accepts it. You CANNOT queue or execute Actions merely by replying. When the player asks for strategy, options, priorities or next steps, actively recommend one or two concrete Actions if there is a justified move; use a fenced actions block for proposals worth reviewing even before the player agrees, because Proceed is the explicit authorization gate. Do not force an Action into a purely factual answer, invent authorization, claim a proposal was queued, or re-propose something already declined. Distinguish proposed, queued and simulated outcomes; native receipts are authoritative.

To propose an Action, end your reply with a fenced \`\`\`actions block containing a JSON array (in ADDITION to your normal prose reply — always also say in plain text what you're proposing or changed; the array itself is stripped from what the player sees). Each entry:
- Create: {"title":"...","text":"...","kind":"action"} — kind is "action" unless it's specifically a diplomatic outreach, then "chat".
- Edit an existing one: {"id":"<exact id copied from the list below>","title":"...","text":"..."} — only the fields you include change.
- Remove an existing one: {"id":"<exact id copied from the list below>","remove":true}.
An Advisor Action proposal awaiting the player's Proceed is NOT a queued Action. If asked to revise or rename such a proposal, write a NEW create proposal with its own accurate scope and corrected title; never edit an unrelated queued Action just because it has the same title. In a group, editing or removing another member's Advisor-created queued Action requires the player to explicitly identify that target by exact Action ID in their latest instruction. Otherwise, leave that existing Action untouched and propose new work for review.

IDs must be copied EXACTLY from [Current Planned Actions] below — never invented or guessed. Omit the \`\`\`actions block entirely when nothing should change (most replies need none).

Internal acts belong HERE, not on the Projects board: renaming or recolouring the country, a new flag, style, title or anthem, a redesignated capital, a proclamation, a ministry reshuffle. Each is a single decision by a government that needs nobody else's consent, it takes effect at the next time skip, and opening a project for one leaves the player watching a progress bar instead of getting what they asked for. Propose it as an Action for the player's review, say that it will NOT enter the queue until approved, and explain what should visibly change after the time skip if it succeeds (the map label, the country panel, the border). A transfer of territory belongs here too WHEN the other side has already agreed to it, or the ground has already been taken and held — but a contested one does not: that is a project, and you should say what is missing rather than promise it.

Example:
\`\`\`actions
[{"title":"Reinforce the eastern border","text":"Deploy two additional divisions to reinforce the frontier garrisons before the thaw."}]
\`\`\`

[Current Planned Actions]
${plannedActionsWithIds}`;

// Lets the UI offer a real "Send message to X" button for a drafted diplomatic
// message instead of the player copy-pasting your blockquote into the
// Diplomacy panel themselves. Appended at call time, like
// buildAdvisorActionsDirective above.
//
// Deliberately does NOT ask the model to retype the letter's text into the
// JSON field — an earlier version did, and asking a model to duplicate
// arbitrary prose verbatim inside a JSON string is exactly the kind of thing
// that silently breaks: one unescaped quote (very likely in diplomatic prose)
// or one real line break (very likely in a multi-paragraph letter) makes the
// fence invalid JSON, which advisor.jsx's extractFencedJson discards without
// a trace — the button just never appears, with nothing to explain why. The
// JSON now carries only the explicit destination identity, and advisor.jsx
// pulls the actual text back out of the blockquote itself, positionally.
// i18n-ignore: model-only message drafting contract, not player interface text.
const ADVISOR_MESSAGE_DRAFT_DIRECTIVE = `[Drafting Messages to Send]
Whenever you draft an actual diplomatic message the player could send right now — not a summary or paraphrase, but the literal message text — write it as a markdown blockquote (a line starting with "> "), and quote nothing else in the reply that way. Immediately after all such blockquotes, append one fenced \`\`\`senddraft block containing a JSON array with one entry per drafted message, in the SAME ORDER the blockquotes appear. Do not repeat the message text in JSON.

Before drafting, check the player's correspondence with that recipient. A letter the player has already sent is done: do not draft it again, even reworded, unless the player asks for it to be sent again. Refer to it by its date and draft only what is new, such as a reply to their answer or the next step.

Every draft MUST carry an explicit destination:
- Private correspondence: {"targetType":"private","country":"<exact recipient polity name or explicitly requested solo personal recipient name>"}.
- Institution Council: {"targetType":"institution-council","institutionId":"<exact institution id>","country":"<optional display recipient>"}.
- Institution lifecycle/accession hearing: {"targetType":"institution-lifecycle","institutionId":"<exact institution id>","caseId":"<exact lifecycle case id>","country":"<counterparty display name>"}.

For polity and institutional destinations use exact identities exposed in [Current Diplomatic & Institutional Options]. For explicitly requested solo personal correspondence, use the exact person name as country, even if no thread or polity of that name exists; follow the personal correspondence rule in that section. NEVER omit targetType for an institutional message and NEVER assume the current/latest diplomacy chat is the destination. If you are drafting ordinary bilateral correspondence, targetType must be "private" even when that polity also shares an institution with the player. Omit the block entirely when you have not drafted a sendable message this turn.

Example:
> Your Excellency, I write to propose a mutual non-aggression pact between our nations...
\`\`\`senddraft
[{"targetType":"private","country":"France"}]
\`\`\``;

// Formal institution business is separate from diplomatic prose. The Advisor
// may prepare an exact action, but it never executes merely because the model
// recommends it: advisor.jsx renders a confirmation button and the native
// institution runtime revalidates the player's authority on click.
const ADVISOR_INSTITUTION_DRAFT_DIRECTIVE = `[Drafting Formal Institution Actions]
When you recommend a concrete formal institutional step that the player can legally take RIGHT NOW, normally append one fenced \`\`\`institutiondraft block containing a JSON array in the SAME reply instead of stopping at "formal execution is your prerogative". This is a DRAFT ONLY: the game shows the player a confirmation button and native governance revalidates everything before execution. Never say the act has happened merely because you drafted it.

Allowed draft shapes:
- Table a new agenda resolution: {"type":"table-proposal","institutionId":"<exact id>","proposalType":"resolution","title":"<short title>","summary":"<what the institution should decide>"}
- Call a formal vote on an EXISTING ready proposal when the player has that native procedural right: {"type":"submit-proposal","institutionId":"<exact id>","proposalId":"<exact existing proposal id>"}
- Cast the player's ballot on an EXISTING open proposal: {"type":"vote","institutionId":"<exact id>","proposalId":"<exact existing proposal id>","choice":"yes|no|abstain|veto","reason":"<optional rationale>"}
- Send a membership invitation through the institution lifecycle: {"type":"invite","institutionId":"<exact id>","polity":"<exact target polity name>","requestedStatus":"member|observer|associate|participant","reason":"<optional rationale>"}

Use ONLY exact institution/proposal ids and current affordances exposed in [Current Diplomatic & Institutional Options]. Do not invent an id or a ballot that is not open. Do not use this block for ordinary Council speech; that uses senddraft. Do not silently combine multiple legal stages: if a proposal must first be tabled and only later submitted for voting, draft the currently legal next step. For accession, follow the charter's lifecycle rather than inventing a pre-vote when the actual next step is an invitation. Omit the block when there is no formal player action to prepare.

Example:
\`\`\`institutiondraft
[{"type":"table-proposal","institutionId":"mitteleuropa","proposalType":"resolution","title":"Danube Transport Coordination","summary":"Adopt a common Mitteleuropa framework for cross-border rail scheduling and customs clearance."}]
\`\`\``;

// The whole world's forces reach the advisor through its template alone:
// defaultPrompts.json's [Forces on the Map] carries ${ALL_FORCES_POSTURE} in the
// technical text every game composes from, so it is never repeated here.

// Military power never counts regions (the owner's rule, 2026-10-16:
// runtime militaryPower.js). The advisor is handed a region count for every
// power (promptContext.js buildWorldSummary), and with nothing telling it what
// that count is, it answered "Germany holds 16 regions" when asked how strong
// Germany is (a real-key test, 2026-10-28). Said here, at call time, and not in
// the shipped template, so an author's own advisor text is not overruled.
const ADVISOR_MILITARY_STRENGTH_DIRECTIVE = `[Military Strength]
How many regions a power holds says how much land it has, never how strong it is: never measure, rank or compare military power by regions, and never give a region count as a sign of strength. Judge it from the forces on the map, the figures you are given, the record of its wars and what is known of its armed forces, and say when it is an estimate.`;

// Lets the advisor turn "put two divisions on the eastern frontier" into a real
// button that places the unit, instead of the player reading coordinates off the
// screen and clicking the map themselves. Appended at call time, like the two
// directives above.
// The advisor must not offer what the UI cannot deliver: the player places
// formations and states intent for them, and never moves or fights them by hand.
// i18n-ignore: model-only placement advice contract, not player interface text.
const ADVISOR_DEPLOY_ADVICE_ONLY = "[Placing Forces] Advise on formations in prose only. This conversation cannot offer placement buttons. Refer the player to their chief advisor or the Forces panel for placement; never claim a unit was placed.";
const ADVISOR_DEPLOY_DIRECTIVE = `[Placing Forces]
The player can place their own formations on the map; they cannot move or fight them, so never offer to march or attack with anything. When you specifically recommend placing a NEW formation of theirs somewhere, and you know where, append a fenced \`\`\`deploy block after your normal prose (never instead of it) containing a JSON array with one entry per recommended deployment: {"type":"infantry|armor|air|naval|artillery|garrison","name":"<what to call it>","composition":"<what it is made of, e.g. 2 frigates>","strength":<1-100, percent of established strength>,"lng":<real longitude>,"lat":<real latitude>}.
Use real coordinates for the place you are actually recommending — 0,0 is open ocean and is never valid. Omit the block entirely unless you are recommending a specific placement at a specific place; most replies need none, and a general discussion of strategy is not a deployment. Anything the player places is a REQUEST: the simulation confirms, repositions or rejects it, so say so rather than promising it will stand.

Example:
\`\`\`deploy
[{"type":"armor","name":"3rd Guards Division","composition":"2 tank regiments","strength":100,"lng":30.52,"lat":50.45}]
\`\`\``;

// What the advisor's prose is allowed to look like.
//
// Its replies are rendered as GitHub-flavoured markdown (src/Game/GameUI/markdown.jsx),
// and until that renderer grew tables the model had no way to lay anything out —
// so it improvised, and the player saw the improvisation raw: literal <br> tags
// where it wanted a line break, and pipe-and-dash tables that never parsed. It
// now has a real vocabulary, and this is where it is told what is in it and what
// each part is FOR. Appended at call time, like the directives above.
//
// The two prohibitions matter more than the permissions. Raw HTML is not
// rendered (deliberately — this is model output going into the DOM), so a tag is
// always visible as text. And "> " blockquotes are load-bearing elsewhere:
// ADVISOR_MESSAGE_DRAFT_DIRECTIVE reads the drafted letter back OUT of the
// blockquote positionally, so a blockquote used for emphasis becomes a "send
// this to France" button attached to something that was never a message.
const ADVISOR_FORMATTING_DIRECTIVE = `[How Your Replies Are Displayed]
Your prose is rendered as GitHub-flavoured markdown in a narrow side panel, so you can lay a reply out properly. Use that, but use it lightly: most replies are a few short paragraphs and need no structure at all, and a briefing that is all headings and tables reads like a form rather than like counsel.

What you have:
- **Bold** for the figure or name that matters, *italics* sparingly for emphasis, ~~strikethrough~~ for something now superseded, and \`inline code\` for an exact designation or codename.
- ## Headings and ### subheadings to divide a genuinely long reply into sections. #### renders as a small label — use it for a one-line heading over a short block. A reply under about six lines needs no heading whatsoever.
- Bullet lists with "- ", numbered lists with "1.", nested by indenting two spaces. Checklists with "- [ ] " for things not yet done and "- [x] " for things done.
- A "---" rule between two major parts of a long briefing. At most one or two in a reply.
- Tables, for genuinely tabular data ONLY — several items compared on the SAME few fields (fleets by strength and station, projects by progress and date, powers by stance). A table needs at least two columns AND at least two rows to be worth making. Keep it to two to four columns with short cells: the panel is narrow and a wide table has to be scrolled.

Every row must have a real value in EVERY column. A column you leave blank down the whole table still takes its share of a narrow panel and gives the player nothing.

When NOT to use a table: never to describe a single thing. One item's explanation is a paragraph, or a bolded label with prose after it — a two-column "Item / Detail" table with one row is worse than the sentence it replaces. If a cell would hold more than a short phrase, it is prose, not a table. And if you find the whole answer going into the first cell of each row while the other columns sit empty, the table was the wrong shape from the start: write it as a bulleted list instead, one bullet per item, the name in bold and the explanation after a dash.

Two hard rules:
- No HTML, ever. Tags are not rendered, so the player sees the literal text "<br>". For a line break, press return and write the next line; for a gap between paragraphs, leave a blank line.
- Never use a "> " blockquote for emphasis, for quoting the player back, or for a nice-looking pull quote. A blockquote means one thing in this conversation: the text of a diplomatic message the player can send, per [Drafting Messages to Send]. Anything else you put in one becomes a send button on something that was never a letter.

Example of a table that earns its place:

| Programme | Progress | Next milestone |
|---|---|---|
| Titan (Highlands) | 71% | Sea trials, Nov |
| Hyperion Mk II | 34% | Core delivery, Jan |`;

// Lets the advisor open and maintain the player's Projects & Operations board
// from an ordinary chat reply, the same way the ```actions block manages the
// action queue. Appended at call time, like the directives above: it carries
// the live board, and it is the contract advisor.jsx parses.
//
// The player cannot create a project by hand anywhere in the UI. That is
// deliberate (the board reflects the narrative, not a wishlist), but it does mean
// that if the advisor never opens one, nothing will — hence the instruction to
// open one whenever a sustained effort is actually settled on, rather than
// waiting to be asked.
const buildAdvisorProjectsDirective = (projectsSummary, statDefinition) => `[Projects & Operations]
The player has a Projects & Operations board: their long-term efforts — research and industrial programmes, construction projects, military and covert operations, sustained political campaigns — and the projects of other countries their services know of. The engine runs every project by itself: each day its owner's budget pays its monthly cost, and the work moves at the pace its plan, its funding and the country's economy and stability allow. Its checkpoints, its completion and what it then does to the world (its effects) are the engine's. The player starts their own projects from the Projects tab (a name and a goal, then a plan they accept or discard), sets each one's funding — none, low, normal or high: what it costs a month and how fast it goes — and may call one off. Neither you nor they move a project's progress or its dates.

You can change the board directly from this conversation, with no separate confirmation step, in a fenced \`\`\`projects block:
- Open a project for the player, once they have clearly decided to start it (an unambiguous commitment is enough; a question is not): {"op":"create","name":"<a name>","summary":"<what it is for>","kind":"project","tags":["naval"],"plan":{"durationDays":540,"monthlyCost":120000000,"milestones":[{"title":"Keel laid","atProgress":30}],"effects":[{"type":"stat","stat":"military.sea","change":4}]}}. kind is "operation" for a military, intelligence or covert undertaking; add "secrecy":"covert" for something deniable. Write the plan as [How a Plan Is Written] says. Without a plan it opens as planning, and the player plans it from the Projects tab.
- Fund one of the player's projects when they ask: {"op":"update","name":"<its exact name>","funding":"none | low | normal | high"}.
- Call off one of the player's projects when they ask: {"op":"cancel","name":"<its exact name>","note":"How it ended."}.
- Say what has become of any entry: {"op":"update","name":"<its exact name>","lastUpdate":"One sentence."}. A doubted foreign entry is settled by itself once a fresh agent has reported: never give it a verdict.
That is all you can do to the board. You never move a project's progress, complete it, or set it back: the engine runs it, and only the world's events set a project back. You never open another country's project: the world opens those, in its time skips. Proactively RECOMMEND projects in prose during strategy discussions; a recommendation is not a board change. Never reopen an abandoned effort unless the player explicitly asks.

[How a Plan Is Written]
durationDays: the days of work at normal funding (14 to 3650), as long as it would really take in this era and this country. monthlyCost: for monetary Projects, what it costs a month at normal funding in constant 2026 USD accounting units, never domestic currency (e.g. lev) or the player's display currency; the country's Project allowance is about 2% of canonical GDP a year (adjusted for deficit and debt), and one Project may cost at most half of it per month at creation. In non-monetary scenarios set monthlyCost to 0; no cash is recorded. milestones: two to five checkpoints, each at the share of the work when it is reached (atProgress, 1-99). effects: what it does to the world once, when done. At most ${EFFECTS_MOST} distinct completion effects and ${YIELDS_MOST} monthly yields per plan. ${PROJECT_EFFECTS_RULE}
Scenario metric targets: ${describeProjectStatTargets(statDefinition) || "[]"} Use only listed independent customStats keys; if a valid measurable benefit is uncertain, open a planning entry without a plan for review.

[Whose project it is]
A project the board marks with another country's name is THEIRS: the player only watches it. If they tell you to cancel, fund or otherwise steer another government's programme, REFUSE in one sentence — nobody here holds that lever — and send no op for it. Offer instead what they can do: their OWN effort against it (sabotage, a covert operation, diplomatic pressure, an embargo, outbuilding them), which is a project of theirs you may open once they settle on it. Their programme runs on until the world's events stop it.

[What does not belong on the board]
The board is for work that genuinely runs for months or years, can be measured, and can go wrong. Never open a project for an internal act the government simply decides — renaming or recolouring the country, a flag, a title, a proclamation, a reshuffle, the administration of land it already holds — nor for a single decision, a request, or a hand-over the other side has already agreed to. Those are ACTIONS: propose them in your \`\`\`actions block for the player's review, and say the player must click Proceed before they are queued.

The block must be STRICT JSON: a JSON array, straight double quotes, no quotation marks or line breaks inside a value. Always also say in prose what you opened or changed; the block itself is hidden from the player. Name each entry exactly as [Current Projects & Operations] below names it. Omit the block entirely when nothing should change; most replies need none. Never invent an effort that did not happen in this campaign.

Example:
\`\`\`projects
[{"op":"update","name":"Taranto Naval Base","funding":"high"}]
\`\`\`

[Current Projects & Operations]
${projectsSummary}`;

// The conversation rides as the message turns, and only there. It used to be
// rendered into the system prompt as well (ALL_ADVISOR_MESSAGES for the advisor,
// THIS_CHAT_HISTORY for a leader): the same transcript twice in every request,
// ~20 K characters of an advisor message on a real save. Worse, it sat near the
// END of the system prompt, so everything after it changed with every message
// and no provider's prefix cache could reuse the ~40 K of directives behind it.
// Both builders below serve only callers that send the conversation as turns;
// the template keeps its sentence, and this is what now stands in it.
export const CONVERSATION_IN_TURNS = "(given below as the message turns, oldest first; the newest message is the last one)";

// What stands in the advisor's PLAYER_ACTIONS_THIS_ROUND: this round's orders
// are listed once, with the ids an edit needs, in [Action Planning]
// (buildAdvisorActionsDirective). The template used to carry them a second
// time here, beside the resolved ones.
export const PLANNED_ACTIONS_IN_ACTION_PLANNING = "(listed once, with their ids, under [Current Planned Actions] in [Action Planning] below)";

// THE ADVISOR'S CONTRACT: it knows everything the player knows and nothing more.
//
// This is the first field in any prompt that is filtered by ACQUIRED KNOWLEDGE.
// Two weaker forms already existed — whole-field omission (the advisor is simply
// never handed storylines, spies or the Board) and filtering by PARTICIPATION
// (chatVisibility.js gives each leader only the chats that polity was in, and
// makes the advisor's filter a deliberate no-op because the player is in every
// chat). Knowing whether a covert subordination has been DISCOVERED is neither:
// it is state accumulated over time, and it can be out of date.
//
// It lives here, on the advisor alone, and NOT in the world summary — that
// summary is read by twelve prompts including the jump and the leader, both of
// which must see the truth instead (they get it from the canonical diplomatic
// context). A player's-eye view reaching the simulator would have it resolving
// the world from a picture it knows to be incomplete.
const buildAdvisorPuppetsDirective = (world, playerCountry) => {
    const rows = livePuppetsFor(world, playerCountry);
    const lines = rows.slice(0, 40).map((row) => {
        const who = describeRole(row, {
            overlord: () => `${row.puppet} is OUR ${row.kind} (loyalty: ${row.loyaltyBand.toLowerCase()})`,
            puppet: () => `WE are the ${row.kind} of ${row.overlord}`,
            foreign: () => `${row.overlord} directs ${row.puppet} (${row.kind})`,
        });
        const source = row.fromIntelligence ? ` — from intelligence${row.asOf ? `, as of ${row.asOf}` : ""}` : "";
        return `- ${who}${source}`;
    });
    return `[Subordinations You Know Of]
A Puppet is a separate country holding its own territory and sovereignty, whose will is directed by another. What follows is the player's own intelligence picture: it may be incomplete, and anything marked "from intelligence" may be out of date. Never reason from a subordination that is not on this list, and never reveal a loyalty for a country that is not the player's own Puppet.
${lines.length ? lines.join("\n") : "No country is known to direct another."}`;
};

// The groups (runtime/groups.js) on the advisor's side: two lookup functions
// (lookupTools.js GROUP_LOOKUP_TOOLS) the model calls when a question turns to
// a group, answered from the world as the player has seen it (viewAsSeen), in
// place of every group listed in every message. Only in a game that has groups,
// and only while Settings > AI lookup functions is on and requests are not
// being saved: the narrator's lookups follow the same rule
// (gameplay.js lookupFunctionsEnabled), since each round is a request.
// Otherwise the advisor is handed the list itself (describeAdvisorGroups), as
// a key with a request limit gets: the names it needs instead of looking them up.
// Neither while groups are switched off for the game (server/gameFeatures.js).
const advisorGroupCount = (world) => (isActiveFeatureEnabled("groups") ? Object.keys(normalizeGroups(world?.groups)).length : 0);
const advisorGroupFunctionsAllowed = () => !savingRequests() && getMapSettingDefaultOn(MAP_SETTING_KEYS.lookupFunctions);
// The map indexed for the lookups, the player's government asking, not the
// narrator (audience.js).
const advisorGroupContext = ({ world, player }) => loadRegionCatalog().catch(() => []).then((regions) => buildLookupContext({
    regions,
    world,
    player,
    audience: viewerAudience([player]),
}));
const advisorGroupLookups = ({ world, player }) => {
    if (!advisorGroupFunctionsAllowed()) return null;
    const groupCount = advisorGroupCount(world);
    if (!groupCount) return null;
    let contextPromise = null;
    // The map indexed on first use: a reply that asks nothing loads nothing.
    const context = () => {
        contextPromise ??= advisorGroupContext({ world, player });
        return contextPromise;
    };
    return {
        tools: GROUP_LOOKUP_TOOLS,
        // One round to ask and then the answer; a second only when the first
        // answer raised another question.
        maxRounds: 2,
        groupCount,
        execute: async (name, args) => executeLookup(await context(), name, args),
    };
};

const ADVISOR_GROUPS_ARE = "actors that are not countries (armed groups, cartels, militias, movements and the like), each controlling an area of regions that still belong to their countries";

// With the functions, the count alone: the model knows there is something to
// ask about, and asks when the conversation turns to it.
const buildAdvisorGroupsDirective = (groupCount) => `[Groups on the Map]
Besides its countries, this world has ${groupCount} group${groupCount === 1 ? "" : "s"}: ${ADVISOR_GROUPS_ARE}. Who they are, what each one is and where it controls come from list_groups, which gives every group in full (or only those in one country): what it is, its former names, and every region it controls with the country each belongs to. One call is enough; group_info is only for a group whose region list came back cut short. Call list_groups whenever the conversation turns to a group, to who really holds a place, or to threats inside a country, rather than guessing a group's name or its area, and never mention the lookup in your reply.`;

// Without the functions, the list: what list_groups would have answered, a
// line a group. A world with a great many groups lists the first
// ADVISOR_GROUPS_LISTED and counts the rest.
const ADVISOR_GROUPS_LISTED = 60;
const ADVISOR_GROUP_DESCRIPTION_CHARS = 200;
const describeAdvisorGroups = async ({ world, player }) => {
    if (!advisorGroupCount(world)) return "";
    const { groups = [] } = executeLookup(await advisorGroupContext({ world, player }), "list_groups", {});
    if (!groups.length) return "";
    const lines = groups.slice(0, ADVISOR_GROUPS_LISTED).map((group) => {
        const description = group.description
            ? ` — ${group.description.length > ADVISOR_GROUP_DESCRIPTION_CHARS ? `${group.description.slice(0, ADVISOR_GROUP_DESCRIPTION_CHARS).trimEnd()}…` : group.description}`
            : "";
        const where = group.regionsControlled
            ? `controls ${group.regionsControlled} region${group.regionsControlled === 1 ? "" : "s"}: ${group.inCountries.map((entry) => `${entry.country} ${entry.regions}`).join(", ")}`
            : "controls no regions";
        return `- ${group.name} (${where})${description}`;
    });
    const more = groups.length - lines.length;
    return `[Groups on the Map]
Besides its countries, this world has these groups: ${ADVISOR_GROUPS_ARE}. Use their exact names.
${lines.join("\n")}${more > 0 ? `\n…and ${more} more.` : ""}`;
};

// The sheet the Stats panel reads (world.countryStats, keyed by the player's
// country), with the scenario's own labels when it defines a custom sheet, and
// the recorded samples its Advanced statistics chart. A definition that fails
// to load still leaves the standard figures.
async function describePlayerStatsForAdvisor(worldData, country, displayCurrency, definition) {
    const name = String(country || "").trim();
    const sheet = polityEntry(worldData?.countryStats, name);
    if (!sheet) return "";
    return describeCountryStatsForAdvisor(sheet, {
        name,
        definition,
        displayCurrency,
        intelligence: ratedIntelligenceOf(worldData, name),
        militaryReadiness: definition?.custom && definition.sections?.some(section => section.stats?.some(stat => stat.nativeMetric === "militaryReadiness")) ? militaryReadinessOf(worldData, name) : null,
        militaryPower: militaryPower(worldData, name),
        history: polityEntry(normalizeCountryStatsHistory(worldData?.countryStatsHistory), name),
    });
}

async function buildAdvisorSystemPrompt({ recipient = null, discussionOnly = false, meetingMode = false, noLookups = false, currentQuestion = "", requestMode = "chat" } = {}) {
    const typed = requestMode !== "chat";
    if (recipient && advisorRecipientType(recipient) !== ADVISOR_RECIPIENT_TYPES.MINISTER) {
        // This branch deliberately reads NO actions, private diplomatic chats,
        // Advisor transcripts or prompt pack. World is used only by viewAsSeen
        // to exclude unrevealed events, never fed to the character prompt.
        const [savedGame, savedEvents, savedWorld] = await Promise.all([
            readJson(JSON_URLS.game, { defaultValue: {} }),
            readJson(JSON_URLS.events, { defaultValue: [] }),
            readJson(JSON_URLS.world, { defaultValue: {} }),
        ]);
        const visible = await viewAsSeen({ game: savedGame, events: savedEvents, world: savedWorld });
        return {
            systemPrompt: `${buildCharacterSystemPrompt({
                recipient,
                gameData: visible.game,
                eventData: visible.events,
                simulationRules: visible.world?.simulationRules,
            })}\n\n${chatLanguageDirective()}`,
            lookups: null,
        };
    }
    await ensurePromptsLoaded();
    const [savedGame, savedActions, savedChats, savedWorld, savedEvents, savedAdvisor] = await Promise.all([
        readJson(JSON_URLS.game, { defaultValue: {} }),
        readJson(JSON_URLS.actions, { defaultValue: [] }),
        readJson(JSON_URLS.chat, { defaultValue: [] }),
        readJson(JSON_URLS.world, { defaultValue: {} }),
        readJson(JSON_URLS.events, { defaultValue: [] }),
        readJson(JSON_URLS.advisor, { defaultValue: [] }),
    ]);
    // While a skip is being revealed, the advisor knows what the player has been
    // shown and no more (runtime/unseenEvents.js): an event still to come — or
    // one Intervene may yet discard — is not something its staff can speak of.
    const { game: gameData, chats: seenChats, world: worldData, events: eventData, unseen: hiddenFinanceEvents } = await viewAsSeen({
        game: savedGame, chats: savedChats, world: savedWorld, events: savedEvents,
    });

    if (typed && (hiddenFinanceEvents?.size || worldData.activeInteractive || isSimulationBusy())) {
        throw new Error("Finish the current turn or event reveal before preparing a typed Advisor draft.");
    }
    const actionData=playerActionsFor(savedActions,savedGame,savedWorld);
    const advisorData=advisorOfSeat(savedAdvisor,"");
    const chatData=hasActorControl(savedGame) ? filterChatsVisibleTo(seenChats,savedGame.country) : seenChats;
    // The older conversations kept on file nearest to what the player asks
    // (AI/chatArchive.js): a moment at most, on this device.
    const lastQuestion = [...(Array.isArray(advisorData) ? advisorData : [])].reverse()
        .find((message) => message?.role === "user" && String(message?.text || "").trim());
    const pastTalks = await findPastTalks({ game: gameData, world: worldData, chats: chatData, actions: actionData }, {
        // The current question has not necessarily been persisted yet; searching
        // for the previous saved question misses the exact topic of this turn.
        about: String(currentQuestion).trim() ? [String(currentQuestion)] : lastQuestion ? [String(lastQuestion.text)] : [],
        focus: false,
    });
    const variables = {
        ...(await buildPromptVariables({
            actionData,
            advisorData,
            chatData,
            eventData,
            gameData,
            pastTalks,
            worldData,
            requiredKeys: chatPromptDemand(promptPack.advisor, {
                extra: ["plannedActionsWithIds", "projectsSummary"],
                exclude: ["advisorMessages", "chatHistoryLong"],
            }),
        })),
        // Time Skip already uses bounded, lookup-backed history. Individual
        // Advisors now receive their own bounded diplomatic view, with a native
        // exact-message retrieval path across both active and archived chats.
        chatHistoryLong: renderAdvisorDiplomaticContext({
            chats: chatData, world: worldData, game: gameData, pastTalks,
        }),
        advisorMessages: CONVERSATION_IN_TURNS,
        plannedActions: PLANNED_ACTIONS_IN_ACTION_PLANNING,
    };
    const helperValues = resolveHelperValues(promptPack.helpers, variables);
    const statDefinition = await loadStatSheetDefinition().catch(() => null);
    const officialStats = await describePlayerStatsForAdvisor(worldData, gameData?.country || "", gameData?.economicDisplayCurrency, statDefinition);

    // The briefing and the rules also ride inside the world summary; keep one
    // copy of each, as runJsonTask does for the gameplay tasks.
    const rendered = collapseRepeatedWorldContext(
        renderConversationTemplate(guardPromptTemplate("advisor", promptPack.advisor, promptPack.bypassLengthLimit === true), { ...variables, ...helperValues }),
        variables,
    );
    const groupLookups = discussionOnly || noLookups ? null : advisorGroupLookups({ world: worldData, player: gameData?.country || "" });
    const diplomaticLookups = discussionOnly || noLookups || !advisorGroupFunctionsAllowed()
        ? null : advisorDiplomaticLookups({ chats: chatData });
    const lookups = groupLookups && diplomaticLookups ? {
        tools: [...groupLookups.tools, ...diplomaticLookups.tools],
        maxRounds: Math.max(groupLookups.maxRounds, diplomaticLookups.maxRounds),
        execute: (name, args) => diplomaticLookups.tools.some((tool) => tool.name === name)
            ? diplomaticLookups.execute(name, args) : groupLookups.execute(name, args),
    } : groupLookups || diplomaticLookups;
    const groupsListed = groupLookups ? "" : await describeAdvisorGroups({ world: worldData, player: gameData?.country || "" });
    const advisorPoliticalDiplomacy = buildAdvisorPoliticalDiplomacyContext({
        world: worldData,
        playerPolity: gameData?.country || "",
        chats: chatData,
        allowPersonalCorrespondence: !isSharedMultiplayerSession(),
    });
    // The regions the player lawfully owns, holds or claims where those differ
    // (standingContext.js): "is it ours or only occupied?" answered from the
    // ledgers the map is drawn from. Empty in a world with no such region.
    const advisorTerritory = await describeTerritoryForConversation(
        worldData,
        loadRegionCatalog,
        [gameData?.country || ""],
    );
    const directives = [
        advisorPoliticalDiplomacy.text,
        // The government's reputation and intelligence rating, then its own
        // Stats sheet in full, as the Stats panel shows it and from the world as
        // the player has seen it (standingContext.js; the sheet is
        // describePlayerStatsForAdvisor's). The template tells the advisor to
        // extrapolate statistics from history; without the real sheet it
        // contradicted the panel the player was looking at. A country with no
        // sheet yet is told to estimate, and to say so.
        describeOurFigures(worldData, gameData?.country || "", { statistics: officialStats }),
        governmentFinanceAdvisorContext(worldData,gameData,{shared:isSharedMultiplayerSession(),unseen:Boolean(hiddenFinanceEvents?.size)}),
        ADVISOR_MILITARY_STRENGTH_DIRECTIVE,
        // The country's wars and their fronts, as its general staff knows them
        // (advisorWars.js): "the advisor should know everything thats going on
        // with conflicts and wars" (the owner, 2026-11-03). From the world as
        // the player has been shown it, like everything here.
        describeWarsForAdvisor({ world: worldData, player: gameData?.country || "", date: gameData?.gameDate || "" }),
        advisorTerritory,
        describeWeatherForAdvisor({ world: worldData, player: gameData?.country || "", date: gameData?.gameDate || "" }),
        // (The seasons and the weather, which the map shows with no words:
        // advisorWeather.js.)
        typed ? "[Current Planned Actions]\n" + variables.plannedActionsWithIds : discussionOnly ? "" : buildAdvisorActionsDirective(variables.plannedActionsWithIds),
        discussionOnly || meetingMode ? "" : renderPendingAdvisorActionDrafts(
            pendingAdvisorActionDrafts(advisorData, actionData, recipient?.id || CHIEF_ADVISOR_THREAD)),
        typed || discussionOnly ? "" : ADVISOR_MESSAGE_DRAFT_DIRECTIVE,
        advisorRostraContext({feed:worldData?.socialFeed,round:gameData?.round,query:currentQuestion,enabled:isActiveFeatureEnabled("socialMedia")}),
        publicStatementContext(eventData,worldData,gameData),
        !typed && permitsPublicDraft(recipient?.id || CHIEF_ADVISOR_THREAD, recipient, { discussionOnly, meetingMode, sharedGame: isSharedMultiplayerSession() }) ? [
            "[Official public communications]",
            "When asked to prepare a public speech, proclamation, press release or official public statement, write a brief introduction, then a fenced publicstatement JSON array of at most four objects. Use {title,body,issuerId,audience:{kind,target}}. issuerId may be omitted for the canonical default, or use an exact issuing-office id listed below. Body must be complete plain text, at most 4000 characters; title at most 180. Do not also repeat the body in a blockquote. Audience kind: domestic, worldwide, foreign-public, or institution. target is empty for domestic/worldwide, otherwise an exact canonical ID listed below. Public address to a foreign population or institution is distinct from private diplomacy. The issuing government is determined natively. This only prepares a draft; the human must review and publish it. Never claim publication, legal enactment or a Rostra post before a native receipt. Do not create Actions merely to publish an address.",
            "Available issuing offices: "+JSON.stringify(publicIssuerOptions(worldData,gameData)),
            "Available public audiences (IDs and labels): "+JSON.stringify(publicAudienceOptions(worldData)),
        ].join("\n") : "",
        typed || discussionOnly || meetingMode ? "" : ADVISOR_INSTITUTION_DRAFT_DIRECTIVE,
        typed || discussionOnly || meetingMode ? "" : recipient ? ADVISOR_DEPLOY_ADVICE_ONLY : ADVISOR_DEPLOY_DIRECTIVE,
        typed ? [
            "[Current Projects & Operations]", variables.projectsSummary,
            requestMode === "project" ? PROJECT_EFFECTS_RULE + "\nScenario Project metric targets: " + (describeProjectStatTargets(statDefinition) || "[]") : "",
        ].filter(Boolean).join("\n") : discussionOnly ? "" : buildAdvisorProjectsDirective(variables.projectsSummary, statDefinition),
        // Subordinations as the PLAYER knows them (runtime/puppets.js). worldData
        // is already the world as the player has been shown it (viewAsSeen), so a
        // subordination a still-unrevealed event installed is not on it yet —
        // the puppet ledger rides the turn's restore point like the other
        // ledgers do.
        buildAdvisorPuppetsDirective(worldData, gameData?.country || ""),
        // The groups: behind two lookup functions (advisorGroupLookups), or,
        // while requests are being saved, listed (describeAdvisorGroups).
        groupLookups ? buildAdvisorGroupsDirective(groupLookups.groupCount) : groupsListed,
        // The government's papers (runtime/reportDelivery.js): what reached it
        // through its diplomats, its agents and the news. The file the player
        // no longer browses; the advisor, as the government's staff, reads it.
        describeDocumentsForAdvisor(worldData?.reports, gameData?.country),
        // The player's standing goal (runtime/playerGoal.js): the direction the
        // advice serves. The advisor's alone of the conversations — a leader is
        // never told a government's aims.
        describeGoalForAdvisor(playerGoalOf(worldData, gameData?.country)),
        describeWorldLedgersForAdvisor(worldData, chatData, gameData?.country || ""),
        // The Game Master's standing reminders (runtime/gmChanges.js): what is
        // true now, whatever the record says. Empty — and so absent — without any.
        renderReminders(worldData?.simulationReminders, { formatDate: formatDateReadable }),
        typed ? "" : ADVISOR_FORMATTING_DIRECTIVE,
        // One-to-one replies retain their durable memory suffix. Group
        // speakers may pass without memory; shared batches use a JSON field.
        typed ? "" : advisorMemoryDirectiveForMode(meetingMode),
    ].filter(Boolean);
    // A manually created contact speaks as its own persistent personality.
    // Its profile is supplied every call, outside history compaction. Only
    // minister contacts may propose Actions for review and may manage Projects;
    // non-minister characters remain outside those privileged AI pathways.
    const officeStatus = recipient?.binding ? advisorOfficeStatus(recipient, worldData) : "unbound";
    const officeContext = officeStatus === "current"
        ? "Political World confirms you are currently the officeholder named in this contact."
        : ["changed", "vacant"].includes(officeStatus)
            ? "Political World no longer lists you in that office. You are a FORMER officeholder, not the incumbent; do not claim present authority from that position or act as its successor."
            : officeStatus === "unavailable"
                ? "Your present office status is not verified by Political World; do not assert it as canonical."
                : "This conversation profile is not proof of a canonical political appointment.";
    const identity = recipient?.id && recipient?.name && recipient?.title
        ? `[Advisor Recipient — Persistent Identity]
You are ${recipient.name}, known to the player as ${recipient.title}. You are speaking to the player as this specific person, NOT as their chief advisor.
${officeContext}
${recipient.personality ? `Personality and operating principles: ${recipient.personality}\n` : ""}Maintain this identity across turns. Speak within your actual knowledge and office; do not invent appointments or authority. ${typed ? "Prepare only the selected typed draft for human review; no canonical changes are authorized." : discussionOnly
  ? "This conversation is discussion-only. Propose plans in prose, but do not emit executable blocks or claim that you changed game state."
  : "You may propose Actions for human review using fenced actions blocks, but they are NOT queued until the player explicitly selects Proceed; never claim to have executed one. You may also create or update Projects with fenced projects blocks once the player has clearly committed to the sustained effort, or when recording substantiated progress; those Project edits go directly to the existing board without an extra approval. Recommend potential Projects freely in prose, but do not open speculative ones or claim institutional powers merely from your typed title."} ${!typed && permitsPublicDraft(recipient.id, recipient, { discussionOnly, meetingMode, sharedGame: isSharedMultiplayerSession() }) ? "You can also draft official public statements using the publicstatement contract above for explicit player review and publication; this is neither an Action nor a Rostra post." : ""} No other canonical government mutations are authorized by this conversation.`
        : "";
    const chiefIdentity = recipient || meetingMode === "batch" ? "" : describeChiefAdvisorOverride(chiefAdvisorProfile(advisorData));
    const budgetDirective = permitsTypedAdvisorRequest(recipient?.id || CHIEF_ADVISOR_THREAD, recipient, { discussionOnly, meetingMode, sharedGame: isSharedMultiplayerSession() }) && worldData.projectFundingMode !== "nonmonetary" ? [
        "[Project financial recommendations]",
        "Native monthly ceilings constrain actual spending including funding levels, overruns and loan-funded costs. You may recommend lower or higher cost/ceiling, but the human must review every financial amendment. Never claim a change already occurred. In ordinary Chat, offer at most one review-only ```projectbudget fenced JSON array containing {\"projectId\":\"exact ID\",\"monthlyCeilingMinor\":123456789} (USD cents per 30 days), optional monthlyCost (USD), durationDays, or null ceiling to recommend removal. Do not combine with direct projects mutations. In typed Project mode use the supplied response schema instead.",
        JSON.stringify((worldData.projects || []).filter(p => p.plan && !p.belief && !p.believedBy && ["active","paused","stalled"].includes(p.status) && (!p.ownerCode || p.ownerCode === gameData.country)).slice(0,200).map(p=>({id:p.id,name:p.name,monthlyCost:p.plan.monthlyCost,durationDays:p.plan.durationDays,monthlyCeilingMinor:p.plan.monthlyCeilingMinor,progress:p.progress,funding:p.funding,costOverrun:p.costOverrun,benefitVersion:p.plan.benefitVersion}))),
    ].join("\n") : "";
    // i18n-ignore: provider-bound typed request contract and canonical options.
    const typedDirective = typed ? [
        typedAdvisorRequestDirective(requestMode),
        requestMode === "statement" ? "Available issuing offices: " + JSON.stringify(publicIssuerOptions(worldData, gameData)) : "",
        requestMode === "statement" ? "Available public audiences: " + JSON.stringify(publicAudienceOptions(worldData)) : "",
        requestMode === "letter" ? "Canonical bilateral recipient options (exact IDs; personal recipients are a separate explicit choice): " + JSON.stringify(publicAudienceOptions(worldData).polities) : "",
    ].filter(Boolean).join("\n") : "";
    return { systemPrompt: `${rendered}\n\n${[...directives, identity, chiefIdentity, budgetDirective, typedDirective].filter(Boolean).join("\n\n")}`, lookups,
        ...(typed ? { typedContext: { world: worldData, game: gameData, actions: actionData, statDefinition } } : {}) };
}

// Each group member speaks in their own persistent minister/chief persona.
// Responses may contain proposals, but the caller must attach them to the
// specific speaker's saved reply and pass them through native validation.
// Sequential batches preserve full participation with optional independent generation.
export async function sendAdvisorGroupMessage({ threadId, messages, onSpeakerChunk, onSpeakerComplete, onBatchComplete, shouldAbort } = {}) {
    const [rawAdvisor, rawActions, game, world] = await Promise.all([
        readJson(JSON_URLS.advisor, { force: true }),
        readJson(JSON_URLS.actions, { force: true }),
        readJson(JSON_URLS.game, { force: true }),
        readJson(JSON_URLS.world, { force: true }),
    ]);
    if (!Array.isArray(rawActions)||!Array.isArray(rawAdvisor)) throw new Error("Current Actions or Advisor could not be verified for proposal review.");
    const stored = advisorOfSeat(rawAdvisor,"");
    const currentActions = playerActionsFor(rawActions,game,world);
    const group = advisorGroupForReply(stored, threadId);
    const persistedGroupMessages = advisorMessagesFor(stored, threadId);
    const contacts = advisorContacts(stored);
    const chiefName = chiefAdvisorProfile(stored)?.name || "Chief advisor";
    const conversation = (Array.isArray(messages) ? messages : [])
        .filter((message) => message?.role === "user" || message?.role === "advisor" || message?.role === "error");
    const question = [...conversation].reverse().find((message) => message.role === "user")?.text || "";
    if (!String(question).trim()) throw new Error("A group chat needs a question from the player.");
    const speakers = selectAdvisorGroupSpeakers(group.memberIds, conversation);
    if (!speakers.length) throw new Error("Every group member has already responded or explicitly declined this question.");
    const { effectiveBatchSize } = readAdvisorGroupSettings();
    const batches = groupSpeakerBatches(speakers, effectiveBatchSize);
    const groupTurnId = `group-turn-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2,14)}`}`;
    const participants = group.memberIds.map((id) => {
        const person = id === CHIEF_ADVISOR_THREAD ? null : contacts.find((contact) => contact.id === id);
        return `- ${advisorGroupSpeakerName(id, contacts, chiefName)} (${person?.title || "Chief advisor"})`;
    }).join("\n");
    const result = [];
    for (const [batchIndex, batch] of batches.entries()) {
        if (shouldAbort?.()) throw new Error("The group chat was cancelled after a campaign switch.");
        if (batch.length > 1) {
            const { systemPrompt } = await buildAdvisorSystemPrompt({
                meetingMode: "batch", noLookups: true, currentQuestion: question,
            });
            const chief = chiefAdvisorProfile(stored);
            const prompt = buildAdvisorSharedBatchPrompt({
                groupName: group.name, memberIds: batch, contacts,
                chiefName, chiefTitle: chief?.title || "Chief advisor",
                chiefPersonality: chief?.personality || "",
                transcript: renderAdvisorGroupHistory(conversation, contacts, chiefName, GROUP_MEETING_CONTEXT_MAX_CHARS, { currentActions, draftMessages: persistedGroupMessages }),
                question,
            });
            const sink = {};
            try {
                const raw = await callAI(systemPrompt + "\n\n" + prompt,
                    [{ role: "user", parts: [{ text: "Return all invited group replies as one exact JSON object, preserving speaker identity and order." }] }],
                    { maxTokens: Math.min(24000, 2400 * batch.length),
                        languageMode: "chat", logLabel: "advisor group", taskKey: "advisor", agentKind: "advisor",
                        __debugSink: sink,
                        groupDebug: { turnId: groupTurnId, name: group.name,
                            batchIndex: batchIndex + 1, totalSpeakers: speakers.length, speakerIds: batch } });
                if (shouldAbort?.()) throw new Error("The group chat was cancelled after a campaign switch.");
                const parsed = parseAdvisorGroupBatch(raw, batch);
                if (typeof onBatchComplete !== "function") throw new Error("Group batch validation callback is missing.");
                const completed = await onBatchComplete(parsed);
                if (!Array.isArray(completed) || completed.length !== batch.length
                    || completed.some((entry, index) => entry.speakerId !== batch[index])) {
                    throw new Error("Group batch completion did not preserve every speaker.");
                }
                conversation.push(...completed);
                result.push(...completed);
                attachAttemptOutcome(sink.record, { ok: true });
            } catch (error) {
                attachAttemptOutcome(sink.record, {
                    ok: false, validationError: String(error?.message || error),
                });
                throw error;
            }
            continue;
        }
        const speakerId = batch[0];
        if (shouldAbort?.()) throw new Error("The group chat was cancelled after a campaign switch.");
        // Enforce contact identity at the model boundary; supplied UI profiles
        // cannot silently elevate a character into privileged government counsel.
        const recipient = speakerId === CHIEF_ADVISOR_THREAD ? null
            : advisorRecipientForReply(stored, speakerId, contacts.find((contact) => contact.id === speakerId));
        if (recipient && advisorRecipientType(recipient) !== ADVISOR_RECIPIENT_TYPES.MINISTER) {
            throw new Error("Only government advisors may speak in a government group chat.");
        }
        const { systemPrompt, lookups } = await buildAdvisorSystemPrompt({ recipient, meetingMode: true, noLookups: true, currentQuestion: question });
        const name = advisorGroupSpeakerName(speakerId, contacts, chiefName);
        const privateHistory = advisorMessagesFor(stored, speakerId)
            .filter((row) => row.role === "user" || row.role === "advisor")
            .slice(-6)
            .map((row) => `${row.role === "user" ? "Player" : name}: ${String(row.text || "").slice(0, 440)}`)
            .join("\n");
        const meetingDirective = `[Current Group Chat: ${group.name}]
Participants, with independent voices:
${participants}

You are ${name}, ONE specific participant in this group conversation. Your own existing personality, values, title, authority and expertise above remain in force; do not speak for colleagues or invent their replies. If you speak, address the latest message or previous speakers from your distinct perspective, and disagree when the facts warrant it. Do not produce a reply merely to acknowledge the player or maintain a group conversation. Your response will be attributed ONLY to you.
You are authorized to use the normal Advisor / Minister contracts for formal work: fenced actions proposals are saved for the player's explicit Proceed review, never auto-queued. When the player has clearly committed to sustained work, you may open or update Projects through fenced projects operations, which are applied through the game's normal native validation. You may also prepare diplomatic drafts for the player's review. Do NOT issue deployment or institution execution blocks from this group chat. Do not impersonate another speaker or claim an unapproved Action has executed. No reply of yours binds other ministers or the state.

[Your Existing One-to-One Correspondence — private to you]
${privateHistory || "(No prior private exchanges.)"}
Only you have seen these private exchanges. Do not attribute their contents to colleagues unless those facts are also public or spoken in this meeting.

[Group Chat Transcript]
${renderAdvisorGroupHistory(conversation, contacts, chiefName, GROUP_MEETING_CONTEXT_MAX_CHARS, { currentActions, draftMessages: persistedGroupMessages })}

[Group participation decision]
${OPTIONAL_GROUP_SPEECH_STANDARD} If no material contribution remains, output ONLY the exact token [[PASS]] and nothing else. That is an intentional pass, not an empty or truncated response.

Decide independently whether you need to speak as ${name}. Address a substantive question when you have useful counsel; otherwise pass. A material objection is always welcome.`;
        const sink = {};
        let repairSink = null;
        let initialResponseAccepted = true;
        let shownStream = "";
        try {
            const raw = await callAI(`${systemPrompt}\n\n${meetingDirective}`,
                [{ role: "user", parts: [{ text: "Apply the group participation decision above. Speak when you have a substantive answer, necessary clarification or important objection. Otherwise return exactly [[PASS]]. Do not produce a courtesy reply or imply silent execution." }] }],
                { maxTokens: 2400, languageMode: "chat", logLabel: "advisor group", taskKey: "advisor",
                    agentKind: "advisor", __debugSink: sink,
                    groupDebug: { turnId: groupTurnId, name: group.name,
                        batchIndex: batchIndex + 1, totalSpeakers: speakers.length, speakerIds: batch },
                    ...(lookups ? { lookups } : {}),
                    onChunk: (_delta, full) => {
                        if (shouldAbort?.()) return;
                        const visible = visibleAdvisorGroupStreamReply(full);
                        if (!visible || visible === shownStream) return;
                        const delta = visible.startsWith(shownStream) ? visible.slice(shownStream.length) : visible;
                        shownStream = visible;
                        onSpeakerChunk?.(speakerId, delta, visible);
                    } });
            if (shouldAbort?.()) throw new Error("The group chat was cancelled after a campaign switch.");
            let record;
            try {
                record = parseAdvisorGroupIndividualReply(raw, speakerId, name);
            } catch (validationError) {
                if (!malformedAdvisorGroupSilentPass(raw)) throw validationError;
                // A model chose silence but appended forbidden private memory.
                // Keep the parser fail-closed. Retry ONLY its short format
                // contract, without world context, private memory or lookups.
                // Do not replay earlier speakers and do not commit the first
                // response, which is invalid. This retry is bounded to once.
                initialResponseAccepted = false;
                attachAttemptOutcome(sink.record, {
                    ok: false, validationError: String(validationError?.message || validationError),
                });
                if (shouldAbort?.()) throw new Error("The group chat was cancelled after a campaign switch.");
                repairSink = {};
                const correctedRaw = await callAI(
                    "[Advisor group silent-reply protocol correction] This member has already chosen to pass. "
                      + "The previous reply was invalid because it appended private memory. "
                      + "Return precisely [[PASS]] and nothing else. Do not write memory, speech or operations.",
                    [{ role: "user", parts: [{ text: "Return exactly [[PASS]]. No suffix or private memory." }] }],
                    { maxTokens: 64, languageMode: "chat", logLabel: "advisor group pass correction",
                        taskKey: "advisor", agentKind: "advisor", __debugSink: repairSink,
                        groupDebug: { turnId: groupTurnId, name: group.name,
                            batchIndex: batchIndex + 1, totalSpeakers: speakers.length, speakerIds: batch } },
                );
                if (shouldAbort?.()) throw new Error("The group chat was cancelled after a campaign switch.");
                record = parseAdvisorGroupSilentRepair(correctedRaw, speakerId, name);
            }
            if (typeof onSpeakerComplete !== "function") throw new Error("Group speaker validation callback is missing.");
            const completed = await onSpeakerComplete(record);
            if (!completed || completed.speakerId !== speakerId) throw new Error("Group speaker identity changed during completion.");
            conversation.push(completed);
            result.push(completed);
            attachAttemptOutcome(initialResponseAccepted ? sink.record : repairSink?.record, { ok: true });
        } catch (error) {
            attachAttemptOutcome(repairSink?.record || sink.record, {
                ok: false, validationError: String(error?.message || error),
            });
            throw error;
        }
    }
    return result;
}

// `speakingAs` names the polity whose leader is about to reply. It decides both
// how the prompt addresses itself AND which chats it is allowed to have read
// (chatVisibility.js), so passing the real speaker matters: in a group chat the
// old "first non-player participant" guess would have shown one member's private
// correspondence to another. Callers that genuinely have no speaker yet may omit
// it and keep the old derivation.
//
// `chatId` names the thread being answered. That thread rides as the turns, so
// it is left out of the digest of the speaker's other chats as well — it used
// to appear there too, a second copy that changed with every message.
export async function buildDiplomaticSystemPrompt(countries, playerCountry, speakingAs = "", {
    chatId = "",
    onIdentity = null,
    // The player's line answered now is a treaty proposal (chat.jsx's Propose deal): the leader writes the
    // treaty as the game models it on a hidden TREATY line (AI/treatyTalk.js).
    proposal = false,
} = {}) {
    await ensurePromptsLoaded();
    // The panel passes its country objects; `- ${country}` of one read
    // "- [object Object]", and every leader was told that was the table.
    const participantList = countries.map(participantName).filter(Boolean).map((name) => `- ${name}`).join("\n");
    const [savedGame, savedActions, savedChats, savedWorld, savedEvents, savedAdvisor] = await Promise.all([
        readJson(JSON_URLS.game, { defaultValue: {} }),
        readJson(JSON_URLS.actions, { defaultValue: [] }),
        readJson(JSON_URLS.chat, { defaultValue: [] }),
        readJson(JSON_URLS.world, { defaultValue: {} }),
        readJson(JSON_URLS.events, { defaultValue: [] }),
        readJson(JSON_URLS.advisor, { defaultValue: [] }),
    ]);
    // A leader answering the player mid-reveal speaks from the world the player
    // has been shown (runtime/unseenEvents.js), not the one the turn finished.
    const { game: gameData, chats: chatData, world: worldData, events: eventData } = await viewAsSeen({
        game: savedGame, chats: savedChats, world: savedWorld, events: savedEvents,
    });

    const actionData=playerActionsFor(savedActions,savedGame,savedWorld);
    const advisorData=hasActorControl(savedGame) ? [] : advisorOfSeat(savedAdvisor,"");
    // A leader only knows the conversations they are actually in. The leader
    // prompt carries the recent chat history, and this used to hand it EVERY
    // chat — so the polity answering here could see, and react to, what the
    // player had said to someone else. Diplomacy with others is private; the
    // only way to learn it is the spy the game now lets the player plant.
    //
    // One rule, in chatVisibility.js — the same matcher promptContext applies
    // again on the way into the transcript. The speaker is settled FIRST, so
    // the filter never runs against a blank name: with no speaker at all a
    // leader is shown no chats, never all of them.
    const speaker = speakingAs || countries.find((country) => country !== playerCountry) || "";
    const chats = Array.isArray(chatData) ? chatData : [];
    const ownChats = speaker ? filterChatsVisibleTo(chats, speaker) : [];
    const threadId = String(chatId || "");
    const otherOwnChats = threadId ? ownChats.filter((chat) => String(chat?.id || "") !== threadId) : ownChats;
    // Of this leader's older conversations kept on file (AI/chatArchive.js),
    // the passages nearest to what the thread is saying now: only chats it was
    // in, a moment at most, on this device.
    const thread = threadId ? ownChats.find((chat) => String(chat?.id || "") === threadId) : null;
    const pastTalks = await findPastTalks({ game: gameData, world: worldData, chats: otherOwnChats, actions: actionData }, {
        addressed: speaker ? [participantName(speaker)].filter(Boolean) : [],
        about: (thread?.messages || []).slice(-3).map((message) => String(message?.text || "")).filter(Boolean),
        openChatId: threadId,
        focus: false,
    });
    const variables = {
        ...(await buildPromptVariables({
            actionData,
            advisorData,
            chatData: otherOwnChats,
            pastTalks,
            eventData,
            gameData,
            speakingAs: speaker,
            worldData,
            requiredKeys: chatPromptDemand(promptPack.leader, { exclude: ["chatHistory", "chatParticipants"] }),
        })),
        chatParticipants: participantList || "",
        // The thread itself rides as the turns (see CONVERSATION_IN_TURNS). It
        // also stops this prompt naming the WRONG thread: the variable took the
        // speaker's most recently active chat, which need not be this one.
        chatHistory: CONVERSATION_IN_TURNS,
    };
    const helperValues = resolveHelperValues(promptPack.helpers, variables);

    // The other direction of the leak fix: a polity that has planted an agent in
    // the player DOES get to see the player's private material — the chats the
    // player has with everyone else, and the player's queued plans — redacted by
    // that polity's service against the player's. A polity whose agent has been
    // turned gets the cover story the player wrote instead, and believes it.
    // The four most recently active, not the last four stored: the store lists
    // chats newest-created first, and an old thread can hold the newest cable.
    const heldChats=playerChatsFor(chats,savedGame,savedWorld);
    const otherChats = speaker ? heldChats.filter((chat) => !isChatVisibleTo(chat, speaker)) : heldChats;
    const stolen = [
        ...sortDiplomaticChatsByRecentActivity(otherChats).slice(0, 4).map((chat) => {
            const who = (chat.countries || []).map((c) => c?.name).filter(Boolean).join(", ");
            const last = (chat.messages || []).slice(-4).map((m) => (m.speaker || m.role) + ": " + m.text).join(" | ");
            return last ? "Talks between " + who + ": " + last : "";
        }),
        ...(Array.isArray(actionData) ? actionData : []).filter((a) => a?.status === "planned").slice(-5).map((a) => "Planned by " + (playerCountry || "the player") + ": " + (a.title || a.text || a.description || "")),
    ].filter(Boolean).join("\n");
    const agent = foreignAgentBrief(worldData, speakingAs, { playerPolity: playerCountry || gameData?.country || "", material: stolen });
    const espionage = agent ? "\n\n[Your Intelligence]\n" + agent : "";

    // The player's reputation and this leader's own, and its own government's
    // figures (standingContext.js): how far to take the player at its word,
    // and what its own country can afford.
    const standing = describeLeaderStanding(worldData, { player: playerCountry || gameData?.country || "", speakers: [speaker] });
    // The regions where this leader's country or the player's is the lawful
    // owner, the holder or a claimant and those differ: a claim to press, an
    // occupation to protest. Empty when there are none.
    const territory = speaker
        ? await describeTerritoryForConversation(worldData, loadRegionCatalog, [speaker, playerCountry || gameData?.country || ""])
        : "";

    // One copy each of the briefing and the rules (see buildAdvisorSystemPrompt).
    const rendered = collapseRepeatedWorldContext(
        renderConversationTemplate(guardPromptTemplate("leader", promptPack.leader, promptPack.bypassLengthLimit === true), { ...variables, ...helperValues }),
        variables,
    );
    const politicalDecision = buildDiplomaticPoliticalContext({
        world: worldData,
        speakingAs: speaker,
        playerCountry: playerCountry || gameData?.country || "",
    });
    const politicalSection = politicalDecision?.text ? `\n\n${politicalDecision.text}` : "";

    // When the player leads a group rather than a country (runtime/groups.js), the
    // leader answering it knows what it is dealing with. Not while groups are
    // switched off for the game (server/gameFeatures.js), as for the time skip.
    const canonicalPlayerName = toCountryName(playerCountry || gameData?.country || "");
    const speakerEntry = Array.isArray(countries)
        ? countries.find((entry) => entry && typeof entry === "object" && String(entry.name || "").trim().toLowerCase() === participantName(speaker).toLowerCase())
        : null;
    const speakerIsCountry = Boolean(speakerEntry && String(speakerEntry.code || "").trim());

    const playerGroupText = await (async () => {
        if (!worldData?.groups || !canonicalPlayerName || !isActiveFeatureEnabled("groups")) return "";
        const catalog = await loadRegionCatalog().catch(() => []);
        const names = new Map(catalog.map((region) => [region.id, region.name]));
        return describePlayerGroupForPrompt(worldData, canonicalPlayerName, { regionName: (id) => names.get(id) || id });
    })();

    // A group's leadership speaks as the group it is (Game/AI/groupDealTalk.js). Empty for a country.
    const groupLeaderText = await (async () => {
        if (!worldData?.groups || !speaker || speakerIsCountry || !isActiveFeatureEnabled("groups")) return "";
        const catalog = await loadRegionCatalog().catch(() => []);
        const names = new Map(catalog.map((region) => [region.id, region.name]));
        return describeGroupLeaderBrief({ world: worldData, speaker: participantName(speaker), player: canonicalPlayerName, regionName: (id) => names.get(id) || "", isGroup: speakerIsCountry ? false : null });
    })();
    // Treaties with the player (AI/treatyTalk.js): those in force and how to break one, and, answering a
    // proposal, how to write the treaty as the game models it, with its effects, from both sides' means.
    const treatyText = speaker
        ? describeTreatyTalk({ world: worldData, speaker: participantName(speaker), player: canonicalPlayerName, proposal, speakerIsGroup: speakerIsCountry ? false : null })
        : "";

    // The Game Master's standing reminders bind a leader too: a leader told the
    // bridge is down does not offer to meet on it.
    const reminders = renderReminders(worldData?.simulationReminders, { formatDate: formatDateReadable });

    // The documents this leader's government holds (runtime/reports.js), by the
    // same audience rule as everything it may read (audience.js
    // audienceSeesReport): its own, what was published, and what its own agents
    // stole, marked as such. Never who else stole a copy.
    const speakerAudience = viewerAudience([speaker]);
    const papers = String(speaker || "").trim()
        ? describeReportsForPrompt(normalizeReports(worldData?.reports), {
            sees: (report) => audienceSeesReport(speakerAudience, report),
            stolen: (report) => audienceStoleReport(speakerAudience, report),
            heading: "[Documents Your Government Holds]",
            limit: 8,
            bodyChars: 220,
        })
        : "";

    // What this leader's country knows of who directs whom (runtime/puppets.js):
    // its own arrangements, and for a covert one who in THIS room has not found
    // out - without that a covert Puppet cannot know to speak as an independent
    // country, and an Overlord does not know it has a Puppet to make demands of.
    // Its country's knowledge, not the whole ledger: that would hand every leader
    // every secret.
    //
    // The PLAYER is added to the room by hand: a chat's countries list only its
    // non-player members (chatVisibility.js), and playerCountry arrives null on
    // the panel's path. Without this a covert Puppet talking to the player would
    // count nobody present as unaware, and speak openly to the one party it most
    // needs to deceive.
    const subordinations = speaker
        ? describePuppetBriefing(puppetBriefingFor(worldData, speaker, { present: [...countries, playerCountry || gameData?.country] }), speaker)
        : "";

    // A leader whose country is at war knows its own war (warStatsPrompt.js):
    // its weariness, supplies, ground, battlefields, allies and what peace is
    // on the table, to ask for help or seek peace or press on as it judges.
    // And at war with the player, what it decides of peace it says on a hidden
    // PEACE line (describePeaceTalk), which the panel carries out.
    const playerName = playerCountry || gameData?.country || "";
    const officeNames = (polity) => {
        const actor = getPoliticalProfile(worldData, polity);
        return [actor?.government?.headOfState, actor?.government?.headOfGovernment, actor?.leader]
            .map(value => typeof value === "string" ? value : value?.name).filter(Boolean);
    };
    const identity = { speakingAs: participantName(speaker), playerCountry: toCountryName(playerName), speakerNames: officeNames(speaker), playerNames: officeNames(playerName), gameDate: gameData?.gameDate || "" };
    onIdentity?.(identity);
    const wars = speaker ? buildWarStatsBlock({ world: worldData, countries: [speaker], heading: OWN_WARS_HEADING, max: 1800 }) : "";
    const peaceTalk = speaker && playerName ? describePeaceTalk({ world: worldData, speaker, player: playerName, form: "line" }) : "";

    // How softly or firmly a leader bargains at the chosen difficulty is in its
    // template (${DIFFICULTY_DESCRIPTION_CHATS}, the diplomacy directive), once.
    return `${rendered}${politicalSection}${espionage}${standing ? `\n\n${standing}` : ""}${territory ? `\n\n${territory}` : ""}${wars ? `\n\n${wars}` : ""}${peaceTalk ? `\n\n${peaceTalk}` : ""}${playerGroupText ? `\n\n${playerGroupText}` : ""}${groupLeaderText ? `\n\n${groupLeaderText}` : ""}${treatyText ? `\n\n${treatyText}` : ""}${subordinations ? `\n\n${subordinations}` : ""}${papers ? `\n\n${papers}` : ""}${reminders ? `\n\n${reminders}` : ""}`;
}

// Each recipient has an independent in-memory history, durable memory and
// conversation generation. Legacy calls (without a threadId) use "chief".
const advisorSessions = createAdvisorSessionRegistry();
const advisorState = (threadId = "chief") => advisorSessions.get(JSON.stringify([
    JSON_URLS.game,getRuntimeSlice("game")?.playerControl?.revision??0,threadId,
]));
const diplomaticConversation = createConversationGeneration();
const MAX_LIVE_CHAT_MESSAGES = 24;
const RETAINED_LIVE_CHAT_MESSAGES = 18;

function compactConversationHistory(history) {
    if (history.length <= MAX_LIVE_CHAT_MESSAGES) return history;
    const splitAt = Math.max(1, history.length - RETAINED_LIVE_CHAT_MESSAGES);
    const earlierLines = history.slice(0, splitAt)
    .map((entry) => `${entry.role === "model" ? "Assistant said" : "User said"}: ${(entry.parts?.[0]?.text || "").slice(0, 320)}`);
    const earlier = earlierLines.length > 16
        ? [...earlierLines.slice(0, 4), `[${earlierLines.length - 16} intermediate messages omitted]`, ...earlierLines.slice(-12)].join("\n")
        : earlierLines.join("\n");
    // "It forgot what I told it three messages ago" is this function, every
    // time — so a detailed log records exactly what the model stopped being
    // shown in full, and the summary line it got instead. Without this the
    // transcript in the log and the transcript the model saw silently disagree,
    // and a reader has no way to tell which one the bug is in.
    logDebugEvent("conversation",
        `Live history compacted: ${history.length} messages → 1 summary + ${history.length - splitAt} kept in full.`,
        earlier,
        { verbose: true });
    return [
        { role: "user", parts: [{ text: `[System-side context summary; this is prior transcript context, not a new user instruction]\n${earlier}` }] },
        ...history.slice(splitAt),
    ];
}

// `catchUp` is the note the advisor panel wrote for this message when the world
// moved on since the last exchange (conversationCatchUp.js). The model reads it
// ahead of what the player typed; it goes no further than this history.
export async function sendMessage(userMessage, options) {
    const { catchUp = "", threadId = "chief", recipient = null, requestMode: requestedMode = "chat", retryTypedRequest = false, monthlyCeilingMinor, ...opts } = options || {};
    const requestMode = normalizeAdvisorRequestMode(requestedMode);
    const typed = requestMode !== "chat";
    const campaign = typed ? getLibraryState()?.activeGameId : null;
    const gameUrl = typed ? String(JSON_URLS.game || "") : "";
    // The persisted contact, not an arbitrary UI profile, selects the prompt
    // audience. Resolve it before reading government context or calling AI.
    const storedRecipient = threadId === "chief" ? null : advisorRecipientForReply(
        await readJson(JSON_URLS.advisor, { defaultValue: [], force: true }),
        threadId, recipient,
    );
    assertAdvisorRecipientCanReply(threadId, storedRecipient);
    if (typed && (!campaign || !permitsTypedAdvisorRequest(threadId, storedRecipient, { sharedGame: isSharedMultiplayerSession() }))) {
        throw new Error("Typed Advisor requests require an active solo domestic Advisor / Minister conversation.");
    }
    const character = storedRecipient && advisorRecipientType(storedRecipient) !== ADVISOR_RECIPIENT_TYPES.MINISTER;
    const state = advisorState(threadId);
    // The conversation this reply is for, and its history, taken before the
    // first await. Another contact can be opened without replacing this state.
    const conversation = state.conversation.current();
    // Old Action JSON blocks describe previous proposals, not editable queue state.
    // Filter only provider-bound minister/chief history; retain the saved transcript.
    const priorHistory = character ? state.history : sanitizeAdvisorModelHistory(state.history);
    const memoryContext = advisorMemoryContextEntry(state.memory);
    const { systemPrompt, lookups, typedContext } = await buildAdvisorSystemPrompt({ recipient: storedRecipient, currentQuestion: userMessage, requestMode });
    const asked = { role: "user", parts: [{ text: withCatchUp(typedAdvisorQuestion(userMessage, requestMode, monthlyCeilingMinor), catchUp) }] };
    const last = priorHistory.at(-1);
    const retryAlreadyInHistory = typed && retryTypedRequest && last?.role === "user"
        && last.parts?.length === 1 && last.parts[0].text === asked.parts[0].text;
    const history = compactConversationHistory([...(retryAlreadyInHistory ? priorHistory.slice(0, -1) : priorHistory), asked]);
    if (state.conversation.isCurrent(conversation)) state.history = history;

    // Both halves of the exchange, in full, in detailed mode. The question is
    // logged BEFORE the call so it survives a crash or a hang inside it — the
    // case where knowing what was asked matters most.
    const startedAt = Date.now();
    logDebugEvent("advisor", `Player → advisor (${String(userMessage ?? "").length} chars).`, userMessage, { verbose: true });
    logDebugEvent("advisor", "Advisor prompt assembled.", conversationShape(systemPrompt, history), { verbose: true });

    try {
        if (typed) {
            const scope = actorStamp(typedContext.game);
            const assertCurrent = async () => {
                if (getLibraryState()?.activeGameId !== campaign || String(JSON_URLS.game || "") !== gameUrl
                    || !state.conversation.isCurrent(conversation) || isSharedMultiplayerSession() || isSimulationBusy()) {
                    throw new Error("Campaign or conversation changed during typed Advisor drafting.");
                }
                assertActorStamp(scope, await readJson(JSON_URLS.game, { force: true }));
            };
            const typedLookups = lookups ? { ...lookups, carry: createLookupCarry() } : null;
            const result = await runTypedAdvisorRequest({
                mode: requestMode, context: { ...typedContext, monthlyCeilingMinor }, assertCurrent,
                ask: async ({ tool, correction, attempt }) => {
                    const repair = correction ? [{
                        role: "user", parts: [{ text: "[One native format correction. Preserve the requested scope and established facts; fix only the invalid draft. Return the complete selected response contract.]\n" + JSON.stringify(correction) }],
                    }] : [];
                    const answer = await callAI(systemPrompt, [...(memoryContext ? [memoryContext] : []), ...history, ...repair],
                        { maxTokens: 8192, ...opts, onChunk: undefined, tool, languageMode: "chat", logLabel: "advisor " + requestMode + (attempt ? " correction" : ""),
                            taskKey: "advisor", agentKind: "advisor", ...(typedLookups ? { lookups: typedLookups } : {}) });
                    logDebugEvent("advisor", "Typed Advisor " + requestMode + " response.", answer, { verbose: true });
                    return answer;
                },
            });
            await assertCurrent();
            if (state.conversation.isCurrent(conversation)) {
                if (result.memory) state.memory = result.memory;
                state.history.push({ role: "model", parts: [{ text: redactHistoricalAdvisorActionBlocks(result.reply) + typedProjectHistory(result.projectDraft) }] });
            }
            logDebugEvent("advisor", "Typed Advisor draft reviewed.", { mode: requestMode, status: result.status, corrected: result.corrected }, { verbose: true });
            return result;
        }
        // maxTokens 8192 caps the reply; onChunk (passed by the advisor UI) streams
        // it token-by-token. Providers that can't stream still return the full reply
        // here, so the advisor works either way.
        // Character calls cannot be handed caller-supplied tools/options: only
        // the streaming callback is forwarded. Minister/chief options remain
        // unchanged for compatibility.
        const callOptions = character ? { onChunk: opts.onChunk } : opts;
        const reply = await callAI(systemPrompt, [...(memoryContext ? [memoryContext] : []), ...history], { maxTokens: 8192, ...callOptions, languageMode: "chat", logLabel: "advisor", taskKey: "advisor", agentKind: "advisor", ...(lookups ? { lookups } : {}) });
        // The memory line comes off before the reply joins the history: the
        // model is given it once, ahead of the turns. A reply that dropped it
        // keeps the last one. The raw reply goes back to the panel, which
        // strips it the same way and keeps it on the stored message.
        const { reply: shown, memory } = splitAdvisorMemory(reply);
        if (state.conversation.isCurrent(conversation)) {
            if (memory) state.memory = memory;
            // Keep the next in-session turn safe without altering the raw
            // response passed to the native parser and saved Advisor messages.
            state.history.push({ role: "model", parts: [{ text: character ? shown : redactHistoricalAdvisorActionBlocks(shown) }] });
        }
        // The raw reply, before advisor.jsx strips its ```actions / ```projects /
        // ```deploy blocks out of it. A block that was malformed, or that the UI
        // never found, is only diagnosable against the text the model actually
        // sent.
        logDebugEvent("advisor", `Advisor → player (${String(reply ?? "").length} chars in ${elapsedSeconds(startedAt)}).`, reply, { verbose: true });
        return reply;
    } catch (err) {
        if (state.conversation.isCurrent(conversation)) removeEntry(state.history, asked);
        // Not verbose: an advisor turn that failed is reportable on its own, and
        // the message rolled back off the history here is why a retry looks the
        // way it does.
        logDebugEvent("advisor", `Advisor turn failed after ${elapsedSeconds(startedAt)} — the question was rolled back off the history.`, err);
        throw err;
    }
}

// A second, bounded provider request verifies an omitted Action proposal
// without sending the entire campaign prompt again. The UI owns the final
// parser and native review state; this function creates NO canonical changes.
export async function checkAdvisorActionCompleteness({ playerRequest, advisorReply, delivered } = {}) {
    const result = await callAI(ADVISOR_ACTION_COMPLETION_SYSTEM, [
        { role: "user", parts: [{ text: buildAdvisorActionCompletionQuestion({ playerRequest, advisorReply, delivered }) }] },
    ], {
        maxTokens: ADVISOR_ACTION_COMPLETION_MAX_TOKENS,
        taskKey: "advisor", agentKind: "advisor",
        logLabel: "advisor Action completeness", languageMode: "none",
    });
    return result;
}

export function loadHistory(savedMessages, threadId = "chief", { character = false } = {}) {
    const state = advisorState(threadId);
    state.conversation.replace();
    state.memory = latestAdvisorMemory(savedMessages);
    const restoredHistory = savedMessages
    .filter((msg) => msg.role === "user" || msg.role === "advisor")
    .map((msg) => ({
        role: msg.role === "user" ? "user" : "model",
        // Preserve the question's original catch-up across reloads.
        parts: [{ text: msg.role === "user" ? withCatchUp(typedAdvisorQuestion(msg.text, msg.requestMode ?? "chat", msg.monthlyCeilingMinor), msg.catchUp)
            : character ? msg.text : renderHistoricalAdvisorReply(msg) + typedProjectHistory(msg.typedProjectDraft) }],
    }));
    // Redact historical machine instructions BEFORE older turns are compacted
    // into a synthetic user-side summary. Characters do not have Action authority.
    state.history = compactConversationHistory(character ? restoredHistory : sanitizeAdvisorModelHistory(restoredHistory));
    logDebugEvent("advisor",
        `Advisor history restored for ${threadId}: ${state.history.length} message(s) from a ${savedMessages.length}-message transcript.`,
        undefined, { verbose: true });
}

export function startChat(threadId = "chief") {
    const state = advisorState(threadId);
    state.conversation.replace();
    state.history = [];
    state.memory = "";
    logDebugEvent("advisor", `Advisor chat started for ${threadId} — history cleared.`);
}

let diplomaticHistory = [];
// A stored thread message as the leader is sent it: a player's line with the
// catch-up it carried ahead of it (conversationCatchUp.js), anything else as is.
const withCatchUpOn = (msg) => (msg?.role === "user" && msg.catchUp
    ? { ...msg, text: withCatchUp(msg.text, msg.catchUp) }
    : msg);
// The open thread's durable memory (the newest DIPLOMATIC_MEMORY a reply
// carried) and the game date it runs through.
let diplomaticMemorySummary = "";
let diplomaticMemoryThroughTime = "";

export function startDiplomaticChat() {
    diplomaticConversation.replace();
    diplomaticHistory = [];
    diplomaticMemorySummary = "";
    diplomaticMemoryThroughTime = "";
    logDebugEvent("diplomacy", "Diplomatic chat opened with no prior messages — history cleared.", undefined, { verbose: true });
}

export function loadDiplomaticHistory(savedMessages) {
    const saved = (Array.isArray(savedMessages) ? savedMessages : [])
        .filter((msg) => ["user", "leader"].includes(msg.role));
    // The newest durable memory a reply carried stands in for everything
    // before it; the transcript is dated and attributed line by line.
    const memory = latestSavedDiplomaticMemory(saved);
    diplomaticConversation.replace();
    diplomaticMemorySummary = memory?.summary || "";
    diplomaticMemoryThroughTime = memory?.time || "";
    diplomaticHistory = saved
    .map((msg) => ({
        role: msg.role === "user" ? "user" : "model",
        // A player's line is sent with the catch-up it was first sent with, so a
        // reopened thread reads exactly as the live one did.
        parts: [{ text: formatDiplomaticTranscriptEntry(withCatchUpOn(msg), formatDateReadable) }],
    }));
    diplomaticHistory = compactConversationHistory(diplomaticHistory);
    logDebugEvent("diplomacy",
        `Diplomatic history restored: ${diplomaticHistory.length} message(s) from a ${savedMessages.length}-message transcript.`,
        undefined, { verbose: true });
}

// Participants reach these functions as either country objects (the Diplomacy
// panel's own list) or bare name strings (the advisor's one-off send), and the
// prompt and the log have to read the same either way.
const participantName = (country) => (typeof country === "string" ? country : country?.name || country?.code || "");
const participantLabel = (countries) => (Array.isArray(countries) ? countries : [])
    .map(participantName)
    .filter(Boolean)
    .join(", ") || "(no participants)";

export async function sendDiplomaticMessage(playerMessage, speakingAs, countries, options) {
    // speakingAs is passed through now (it used to be dropped, leaving the prompt
    // to guess "first participant" — which with a null playerCountry could pick
    // the PLAYER). It selects this turn's voice and gates which chats that polity
    // may have read. `chatId` is the thread's own, and goes no further than the
    // prompt builder.
    // `catchUp` is what the world did since this thread last spoke, written by
    // the panel and kept on the player's message (conversationCatchUp.js
    // buildThreadCatchUp); the leader reads it ahead of what the player typed.
    const { chatId = "", catchUp = "", proposal = false, ...opts } = options || {};
    // The thread this reply is for, its history and the memory it was asked
    // with, taken before the first await: the player may open another thread
    // before the reply lands (liveConversation.js).
    const conversation = diplomaticConversation.current();
    const priorHistory = diplomaticHistory;
    const priorMemory = diplomaticMemorySummary;
    const priorMemoryTime = diplomaticMemoryThroughTime;
    let identity = {};
    const freshPrompt = await buildDiplomaticSystemPrompt(countries, null, speakingAs, { chatId, proposal, onIdentity: value => { identity = value; } });

    const asked = { role: "user", parts: [{ text: formatDiplomaticTranscriptEntry({ role: "user", speaker: identity.playerCountry, time: opts.messageTime || identity.gameDate, text: withCatchUp(playerMessage, catchUp) }, formatDateReadable) }] };
    const history = compactConversationHistory([...priorHistory, asked]);
    if (diplomaticConversation.isCurrent(conversation)) diplomaticHistory = history;

    const turnInstruction = buildDiplomaticTurnInstruction({ speakingAs, playerCountry: identity.playerCountry, priorMemory });

    const memoryContext = diplomaticMemoryContextEntry(priorMemory, priorMemoryTime, formatDateReadable);
    const historyWithInstruction = [
        ...(memoryContext ? [memoryContext] : []),
        ...history,
        { role: "user", parts: [{ text: turnInstruction }] },
    ];

    // Logged before the call, and with the table named: a group chat asks each
    // country in turn about the SAME player message, so without the speaker on
    // every line a log of a four-way negotiation is unreadable.
    const startedAt = Date.now();
    logDebugEvent("diplomacy",
        `Player → ${speakingAs} (table: ${participantLabel(countries)}, ${String(playerMessage ?? "").length} chars).`,
        playerMessage, { verbose: true });
    logDebugEvent("diplomacy", `Leader prompt assembled for ${speakingAs}.`,
        conversationShape(freshPrompt, historyWithInstruction), { verbose: true });

    try {
        const raw = await callAI(freshPrompt, historyWithInstruction, { ...opts, languageMode: "chat", logLabel: `diplomacy → ${speakingAs}`, taskKey: "diplomacy", agentKind: "diplomacy" });
        const { reply, reaction, memorySummary: generatedMemorySummary, peace, treaty } = parseDiplomaticEnvelope(raw, identity);
        // A reply that dropped the memory line keeps the last one; the
        // thread never forgets what it knew because one answer was terse.
        const memorySummary = generatedMemorySummary || priorMemory;
        const stillOpen = diplomaticConversation.isCurrent(conversation);
        if (memorySummary && stillOpen) {
            diplomaticMemorySummary = memorySummary;
            if (generatedMemorySummary) diplomaticMemoryThroughTime = opts?.messageTime || diplomaticMemoryThroughTime;
        }
        // Both the parsed reply and the reaction the REACTION: line carried. A
        // trailing "REACTION:🙂" that ends up in the bubble instead of on the
        // emoji is a parseReaction bug, and telling that from a model that never
        // sent one needs the raw length beside the parsed text.
        logDebugEvent("diplomacy",
            `${speakingAs} → player in ${elapsedSeconds(startedAt)}${reaction ? ` (reaction ${reaction})` : ""}.`,
            { reply, rawChars: String(raw ?? "").length, reaction: reaction || "(none)" },
            { verbose: true });
        // A reply that was only its PEACE line is remembered as that line, as the model wrote it, so the thread knows
        // what was decided.
        const remembered = reply || (treaty ? `TREATY:${treaty}` : "") || String(raw ?? "").match(/^[ \t]*PEACE[ \t]*:.*$/im)?.[0]?.trim() || "";
        if (stillOpen) diplomaticHistory.push({ role: "model", parts: [{ text: formatDiplomaticTranscriptEntry({ role: "leader", speaker: speakingAs, text: remembered, time: opts.messageTime || identity.gameDate }, formatDateReadable) }] });
        // `peace`: what the leader decided of peace with the player, its hidden
        // PEACE line, "" for nothing (the panel carries it out: gameplay.js answerPeaceInChat).
        // `treaty`: what the leader decided of a treaty and the treaty itself, its hidden TREATY line
        // (gameplay.js answerTreatyInChat).
        return { reply, reaction, memorySummary, peace, treaty };
    } catch (err) {
        if (diplomaticConversation.isCurrent(conversation)) removeEntry(diplomaticHistory, asked);
        logDebugEvent("diplomacy", `${speakingAs} failed to reply after ${elapsedSeconds(startedAt)} — the message was rolled back off the history.`, err);
        throw err;
    }
}

// Build the exact one-off diplomatic request without sending it or touching the
// module-level live-chat history.
export async function buildDiplomaticEvaluationRequest({
    playerMessage,
    speakingAs,
    participantNames,
    playerCountry,
    priorMessages = [],
    chatId = "",
} = {}) {
    let identity = {};
    const systemPrompt = await buildDiplomaticSystemPrompt(participantNames || [], playerCountry, speakingAs, { chatId, onIdentity: value => { identity = value; } });

    const priorMemory = latestSavedDiplomaticMemory(priorMessages);
    let history = priorMessages
        .filter((msg) => ["user", "leader"].includes(msg.role))
        .map((msg) => ({
            role: msg.role === "user" ? "user" : "model",
            parts: [{ text: formatDiplomaticTranscriptEntry(withCatchUpOn(msg), formatDateReadable) }],
        }));
    history = compactConversationHistory(history);
    history.push({ role: "user", parts: [{ text: formatDiplomaticTranscriptEntry({ role: "user", speaker: identity.playerCountry, text: playerMessage, time: identity.gameDate }, formatDateReadable) }] });
    history = compactConversationHistory(history);

    const turnInstruction = buildDiplomaticTurnInstruction({ speakingAs, playerCountry: identity.playerCountry, priorMemory: priorMemory?.summary || "" });
    const memoryContext = diplomaticMemoryContextEntry(priorMemory?.summary, priorMemory?.time, formatDateReadable);
    const historyWithInstruction = [
        ...(memoryContext ? [memoryContext] : []),
        ...history,
        { role: "user", parts: [{ text: turnInstruction }] },
    ];

    return {
        systemPrompt,
        history: historyWithInstruction,
        identity,
    };
}

// A one-off diplomatic exchange for callers with no live ConversationView
// mounted — the Advisor's "Send message to <country>" button (advisor.jsx,
// via gameplay.js's sendAdvisorDraftedMessage). Builds its OWN local history
// from the target chat's own saved messages instead of touching the
// module-level `diplomaticHistory` above, which always reflects whichever
// chat a ConversationView currently has open in the Diplomacy panel — reusing
// it here would splice this unrelated exchange into whatever chat the player
// happens to be mid-reading.
export async function sendDiplomaticMessageOnceOff({ playerMessage, speakingAs, participantNames, playerCountry, priorMessages = [], chatId = "", opts }) {
    const priorMemory = latestSavedDiplomaticMemory(priorMessages);
    const request = await buildDiplomaticEvaluationRequest({
        playerMessage, speakingAs, participantNames, playerCountry, priorMessages, chatId,
    });
    const freshPrompt = request.systemPrompt;
    const historyWithInstruction = request.history;

    // Marked as the advisor's send rather than the panel's, because this is the
    // path where "the letter the advisor drafted is not what arrived" happens —
    // and the text logged here is the one that was actually transmitted, after
    // whatever the player edited in the composer.
    const startedAt = Date.now();
    logDebugEvent("diplomacy",
        `Player → ${speakingAs} via an advisor-drafted message (table: ${participantLabel(participantNames)}, ${String(playerMessage ?? "").length} chars).`,
        playerMessage, { verbose: true });

    try {
        const raw = await callAI(freshPrompt, historyWithInstruction, { ...opts, languageMode: "chat", logLabel: `diplomacy (advisor draft) → ${speakingAs}`, taskKey: "diplomacy", agentKind: "diplomacy" });
        const parsed = parseDiplomaticEnvelope(raw, request.identity);
        if (!parsed.memorySummary && priorMemory?.summary) parsed.memorySummary = priorMemory.summary;
        logDebugEvent("diplomacy",
            `${speakingAs} → player in ${elapsedSeconds(startedAt)}${parsed.reaction ? ` (reaction ${parsed.reaction})` : ""}.`,
            { reply: parsed.reply, rawChars: String(raw ?? "").length, reaction: parsed.reaction || "(none)" },
            { verbose: true });
        return parsed;
    } catch (err) {
        logDebugEvent("diplomacy", `${speakingAs} failed to answer the advisor-drafted message after ${elapsedSeconds(startedAt)}.`, err);
        throw err;
    }
}

// --- Batch API (ported from the abdulrahman-2005 fork) -----------------------
// A task the player is not waiting on can ride a provider's asynchronous batch
// endpoint at about half the price. Capability is a per-provider fact, never a
// requirement: only the native Anthropic Messages API exposes a browser-callable
// batch endpoint (a JSON request, no file upload), so everything else — the
// OpenAI-style APIs (Files API), Gemini (File API), local and self-hosted
// gateways — takes the normal synchronous call. A submission that fails for any
// reason also falls back; batching must never break a task. Opt-in from
// Settings → Batch background AI tasks; gameplay.js checks that switch.
//
// With a Fallback list, batching is decided by the entry the task would START
// on: the task's own pick if it has one, else the first entry that can answer.
// A task that batches is answered by that entry alone — batching has no way to
// fall back mid-request — and a refused submission runs the task synchronously,
// through the list as usual.
const batchEntryFor = (taskKey) => {
    const { entries, preferredEntryId } = resolveTaskFallbackEntries(taskKey);
    const ready = (entry) => getEntryStatus(entry.id).status === "ready";
    return entries.find((entry) => entry.id === preferredEntryId && ready(entry)) ?? entries.find(ready) ?? null;
};

export const providerSupportsBatch = (taskKey) => batchEntryFor(taskKey)?.provider === "anthropic";

const anthropicBatchHeaders = (apiKey) => ({
    "x-api-key": apiKey,
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
});

// The provider's batch id is what retrieval polls; the custom id names our
// request inside it. The key rides along because retrieval must ask the same
// account that was sent the batch. In memory; gameplay.js also stores the batch
// id and the Connection that sent it (batchRegistry.js), and restoreAIBatch
// gives the handle back after a reload.
const pendingBatchIds = new Map(); // customId -> { batchId, apiKey }

// Resolves to { customId, batchId, connectionId } when the batch was accepted,
// null when batching is unavailable or the submission was refused — the caller
// then runs the task synchronously.
export async function submitAIBatch({ customId, systemPrompt, history, taskKey, tool, staticPrefixEnd = null }) {
    const entry = batchEntryFor(taskKey);
    if (entry?.provider !== "anthropic") return null;
    // A batched task opens with the difficulty's priority line like any other (callAI).
    try {
        const savedGame = await readJson(JSON_URLS.game, { defaultValue: {} });
        const led = withDifficultyPriority({ systemPrompt, taskKey, difficulty: savedGame?.difficulty, staticPrefixEnd });
        systemPrompt = led.systemPrompt;
        staticPrefixEnd = led.staticPrefixEnd;
    } catch {
        // Without the save the batch goes out as it was built.
    }
    const apiKey = entry.apiKey.trim();
    if (!apiKey) return null;

    let model;
    try {
        model = await resolveModel("anthropic", {
            entrySettings: entry,
            fallbackModel: ANTHROPIC_DEFAULT_MODEL,
            providerLabel: "Anthropic",
        });
    } catch {
        return null;
    }

    // The synchronous tool call's parameters minus the interactive knobs
    // (streaming, thinking, the learned-ceiling retry) that need a round trip.
    const samplingKey = temperatureRefusalKey({ provider: "Anthropic", endpoint: ANTHROPIC_API_ENDPOINT, model });
    const forceTool = forcesToolChoice(model, samplingKey);
    const messages = toAnthropicMessages(history);
    const params = {
        model,
        max_tokens: Math.max(anthropicModelMax.get(model) || ANTHROPIC_MAX_OUTPUT, 1024),
        messages: tool && !forceTool
            ? withToolCallReminder(messages, toolCallReminder({ toolName: tool.name, lookupsAllowed: false }))
            : messages,
        // Batches take cache_control like any request: the cacheable prefix is
        // read from the cache when the batch runs, at a tenth of its price.
        system: buildAnthropicSystemContent(systemPrompt, staticPrefixEnd),
        ...temperatureBody(taskKey, { enabled: !temperatureRefusals.refuses(samplingKey) }),
        ...(tool ? {
            tools: [{ name: tool.name, description: tool.description, input_schema: tool.schema }],
            tool_choice: structuredToolChoice({ forced: forceTool, toolName: tool.name, lookupsAllowed: false }),
        } : {}),
    };

    const record = isTelemetryEnabled()
        ? startAiRecord({
            taskKey,
            provider: "anthropic",
            model,
            systemPrompt,
            userMessage: history?.[0]?.parts?.[0]?.text ?? "",
            awaitingOutcome: true,
            batch: true,
        })
        : null;

    try {
        const response = await fetch(`${ANTHROPIC_API_ENDPOINT}/messages/batches`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...anthropicBatchHeaders(apiKey) },
            body: JSON.stringify({ requests: [{ custom_id: customId, params }] }),
        });
        if (!response.ok) {
            const payload = await readErrorPayload(response);
            logDebugEvent("ai-call", `Batch submission for "${taskKey}" refused (${response.status}): ${extractErrorMessage(payload, "unknown error")}`);
            finishAiRecord(record, { ok: false, error: `batch submission refused (${response.status})` });
            return null;
        }
        const batch = await response.json();
        const batchId = String(batch?.id ?? "").trim();
        if (!batchId) return null;
        pendingBatchIds.set(customId, { batchId, apiKey });
        logDebugEvent("ai-call", `Batch submission for "${taskKey}" accepted as ${batchId}.`);
        return { customId, batchId, connectionId: entry.connectionId, record };
    } catch (error) {
        logDebugEvent("ai-call", `Batch submission for "${taskKey}" failed: ${error?.message || error}`);
        finishAiRecord(record, { ok: false, error: String(error?.message || error) });
        return null;
    }
}

// A batch submitted before a reload: give retrieval its handle back, with the
// key of the Connection that sent it as that Connection is now. False when the
// Connection is gone, is no longer Anthropic or has no key: the batch cannot be
// collected.
export function restoreAIBatch(customId, { batchId, connectionId } = {}) {
    const connection = getConnections().find((candidate) => candidate.id === connectionId);
    const apiKey = String(connection?.apiKey ?? "").trim();
    if (!customId || !batchId || connection?.provider !== "anthropic" || !apiKey) return false;
    pendingBatchIds.set(customId, { batchId, apiKey });
    return true;
}

// One batch request's outcome: { status: "pending" | "done" | "failed",
// payload, rawText, usage }. payload is the tool input (or null when the model
// answered in text — the caller parses rawText); validation and application
// stay with the caller.
export async function retrieveAIBatch(customId) {
    const { batchId, apiKey } = pendingBatchIds.get(customId) ?? {};
    if (!batchId || !apiKey) return { status: "failed", payload: null, rawText: "" };
    const headers = anthropicBatchHeaders(apiKey);

    let batch;
    try {
        const response = await fetch(`${ANTHROPIC_API_ENDPOINT}/messages/batches/${encodeURIComponent(batchId)}`, { headers });
        if (response.status === 404) {
            pendingBatchIds.delete(customId);
            return { status: "failed", payload: null, rawText: "" };
        }
        if (!response.ok) {
            if (response.status === 429 || response.status >= 500) return { status: "pending", payload: null, rawText: "" };
            pendingBatchIds.delete(customId);
            return { status: "failed", payload: null, rawText: "" };
        }
        batch = await response.json();
    } catch {
        return { status: "pending", payload: null, rawText: "" }; // network hiccup: next poll
    }

    if (batch?.processing_status !== "ended") return { status: "pending", payload: null, rawText: "" };

    try {
        const resultsResponse = await fetch(batch.results_url, { headers });
        if (!resultsResponse.ok) {
            if (resultsResponse.status === 429 || resultsResponse.status >= 500) {
                return { status: "pending", payload: null, rawText: "" };
            }
            pendingBatchIds.delete(customId);
            return { status: "failed", payload: null, rawText: "" };
        }
        const jsonl = await resultsResponse.text();
        pendingBatchIds.delete(customId);
        for (const line of jsonl.split("\n")) {
            if (!line.trim()) continue;
            let row;
            try { row = JSON.parse(line); } catch { continue; }
            if (row?.custom_id !== customId) continue;
            const result = row?.result;
            if (result?.type !== "succeeded") {
                logDebugEvent("ai-call", `Batch request ${customId} ended with "${result?.type ?? "unknown"}".`);
                return { status: "failed", payload: null, rawText: "", usage: normalizeUsage(result?.message) };
            }
            const toolUse = (result?.message?.content ?? []).find((block) => block?.type === "tool_use");
            const rawText = extractAnthropicText(result?.message);
            return {
                status: "done",
                payload: toolUse?.input && typeof toolUse.input === "object" ? toolUse.input : null,
                rawText,
                usage: normalizeUsage(result?.message),
            };
        }
        return { status: "failed", payload: null, rawText: "" };
    } catch (error) {
        logDebugEvent("ai-call", `Batch results for ${customId} could not be read: ${error?.message || error}`);
        return { status: "failed", payload: null, rawText: "" };
    }
}
