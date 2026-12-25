/*! Open Historia — portions (reasoning-effort toggle persistence) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { logDebugEvent, logSettingMessage, setDebugLogContext } from "../../runtime/debugLog.js";
import { SHARED_GAME_NEEDS_AI_MESSAGE, entryStatus } from "./fallbackRunner.js";
import { FORMER_TASK_KEYS, readUnderTaskKey } from "./formerTaskKeys.js";

export const DEFAULT_PROVIDER = "gemini";

// Gemini's default Fallback list: gemini-3.5-flash-lite, with gemini-3.1-flash-lite
// behind it as its backup. No Flash model is in it: the owner took them out
// (2026-09-22) because they are the ones most often busy, and a busy model
// costs a turn its wait before the call moves on. Every call starts at the top,
// and an entry that cannot answer — its allowance spent, the model unknown to
// the key or overloaded — hands the call to the next one (fallbackRunner.js).
// A first launch sets it up (migrateFromProviderSettings), and so does the
// one-step key prompt for a new Gemini connection; a model the player names is
// theirs instead. `GEMINI_DEFAULT_CHAIN[0]` is also the model an entry with a
// blank model uses (main.jsx).
export const GEMINI_DEFAULT_CHAIN = Object.freeze([
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
]);

// The single model a first launch set up before the chain existed (a blank
// model meant it too).
const FORMER_GEMINI_DEFAULT = "gemini-3.5-flash-lite";

// What an OpenAI entry with a blank model runs with. OpenAI serves dozens of
// models, most of them no use for a turn, and asking /models for a list took a
// request and still guessed; naming the one the game is built around is both
// quicker and better. A model the player types is theirs instead.
export const OPENAI_DEFAULT_MODEL = "gpt-6-luna";

// A Harness Connection (docs/adr/0009-coding-agents-answer-as-providers.md):
// answered by a coding agent the player has installed and signed in to
// (Claude Code, Codex, OpenCode, Gemini CLI, Antigravity, or any agent that
// speaks ACP), which the local server runs for each call. Its `harness` names
// which (server/harness/registry.js), an entry's model and effort are that
// agent's own. Only where a local server runs: the web build and the Android
// app have no way to start a program.
export const HARNESS_PROVIDER = "harness";

// What an old Agent Connection (the queue the player answered with /answer,
// removed 2026-12-01) was stored as. Read by the migration alone.
const FORMER_AGENT_PROVIDER = "agent";

export const PROVIDER_OPTIONS = [
    {
        value: "gemini",
        label: "Gemini",
        group: "Native APIs",
        description: "Google AI Studio / Gemini API",
        searchTerms: ["google", "ai studio", "generativelanguage"],
    },
    {
        value: "openai",
        label: "OpenAI",
        group: "Native APIs",
        description: "Official OpenAI API",
        searchTerms: ["gpt", "o3", "o4", "responses", "chatgpt"],
    },
    {
        value: "anthropic",
        label: "Anthropic",
        group: "Native APIs",
        description: "Claude via Messages API",
        searchTerms: ["claude", "haiku", "sonnet", "opus"],
    },
    {
        value: "openai-compatible",
        label: "OpenAI Compatible",
        group: "Gateways and self-hosted",
        description: "Ollama, LM Studio, OpenRouter, local gateways",
        searchTerms: ["ollama", "lm studio", "openrouter", "vllm", "gateway", "proxy"],
    },
    {
        value: "anthropic-compatible",
        label: "Anthropic Compatible",
        group: "Gateways and self-hosted",
        description: "Self-hosted proxy that speaks the Anthropic Messages API",
        searchTerms: ["claude", "anthropic", "messages api", "proxy", "gateway", "self-hosted"],
    },
    {
        value: HARNESS_PROVIDER,
        label: "Coding agent",
        group: "Your subscription",
        description: "Claude Code, Codex, OpenCode, Gemini CLI, Antigravity or another coding agent you are signed in to",
        searchTerms: ["harness", "claude code", "codex", "opencode", "open code", "gemini cli", "antigravity", "cursor", "copilot", "qwen", "acp", "subscription", "pro", "max", "plus", "agent"],
    },
];

// The provider choices a build can offer. Without a local server (the web
// build, the Android app) no coding agent can be started.
export const providerOptionsFor = ({ localServer }) =>
    PROVIDER_OPTIONS.filter((option) => localServer || option.value !== HARNESS_PROVIDER);

const PROVIDER_SETTINGS = {
    gemini: {
        apiKey: { storageKey: "gemini_api_key", defaultValue: "" },
        model: { storageKey: "gemini_model", defaultValue: GEMINI_DEFAULT_CHAIN[0] },
        customParams: { storageKey: "gemini_custom_params", defaultValue: "" },
        structuredMode: { storageKey: "gemini_structured_mode", defaultValue: "auto" },
    },
    openai: {
        apiKey: { storageKey: "openai_api_key", defaultValue: "" },
        model: { storageKey: "openai_model", defaultValue: OPENAI_DEFAULT_MODEL },
        customParams: { storageKey: "openai_custom_params", defaultValue: "" },
        structuredMode: { storageKey: "openai_structured_mode", defaultValue: "auto" },
    },
    anthropic: {
        apiKey: { storageKey: "anthropic_api_key", defaultValue: "" },
        model: { storageKey: "anthropic_model", defaultValue: "claude-haiku-4-5" },
        customParams: { storageKey: "anthropic_custom_params", defaultValue: "" },
        structuredMode: { storageKey: "anthropic_structured_mode", defaultValue: "auto" },
    },
    // Self-hosted proxy speaking the Anthropic Messages API — called directly
    // from the browser first, falling back to the local relay only when the page
    // is served locally (see main.jsx providerFetch/callAnthropicCompatible). On
    // a hosted website the proxy must send its own CORS headers. Separate from
    // the native Anthropic API above.
    "anthropic-compatible": {
        apiKey: { storageKey: "anthropic_compatible_api_key", defaultValue: "" },
        endpoint: { storageKey: "anthropic_compatible_endpoint", defaultValue: "" },
        model: { storageKey: "anthropic_compatible_model", defaultValue: "claude-haiku-4-5" },
        customParams: { storageKey: "anthropic_compatible_custom_params", defaultValue: "" },
        structuredMode: { storageKey: "anthropic_compatible_structured_mode", defaultValue: "auto" },
    },
    "openai-compatible": {
        apiKey: { storageKey: "openai_compatible_api_key", defaultValue: "" },
        endpoint: {
            storageKey: "openai_compatible_endpoint",
            legacyKeys: ["custom_api_endpoint"],
            defaultValue: "http://localhost:11434/v1",
        },
        model: {
            storageKey: "openai_compatible_model",
            legacyKeys: ["custom_api_model"],
            defaultValue: "",
        },
        customParams: { storageKey: "openai_compatible_custom_params", defaultValue: "" },
        structuredMode: { storageKey: "openai_compatible_structured_mode", defaultValue: "auto" },
        toolStrict: { storageKey: "openai_compatible_tool_strict", defaultValue: "" },
    },
};

function isSupportedProvider(value) {
    return PROVIDER_OPTIONS.some((provider) => provider.value === value);
}

// The per-provider settings above are read by the migration to Connections
// and the Fallback list, and by nothing else (docs/adr/0002).
function readStoredValue(setting) {
    if (!setting?.storageKey) return setting?.defaultValue ?? "";

    const primaryValue = localStorage.getItem(setting.storageKey);
    if (primaryValue !== null) return primaryValue;

    for (const legacyKey of setting.legacyKeys ?? []) {
        const legacyValue = localStorage.getItem(legacyKey);
        if (legacyValue !== null) return legacyValue;
    }

    return setting.defaultValue ?? "";
}

// An old task-scoped model override lived under `<provider>_model_<taskKey>`.
const TASK_MODEL_FIELD = /^model_([A-Za-z][A-Za-z0-9_]*)$/;

function getSettingConfig(provider, field) {
    const normalized = normalizeProvider(provider);
    const base = PROVIDER_SETTINGS[normalized];
    if (!base) return null;
    const direct = base[field];
    if (direct) return direct;
    const taskMatch = TASK_MODEL_FIELD.exec(String(field ?? ""));
    if (taskMatch && base.model) {
        // A renamed task's override was stored under its old key (formerTaskKeys.js).
        const former = FORMER_TASK_KEYS[taskMatch[1]];
        return {
            storageKey: `${normalized}_model_${taskMatch[1]}`,
            ...(former ? { legacyKeys: [`${normalized}_model_${former}`] } : {}),
            defaultValue: "",
        };
    }
    return null;
}

export function normalizeProvider(provider) {
    if (provider === "custom") return "openai-compatible";
    return isSupportedProvider(provider) ? provider : DEFAULT_PROVIDER;
}

// The provider the old settings had active. Migration only.
function getStoredProvider() {
    return normalizeProvider(localStorage.getItem("api_provider"));
}

export function getProviderMeta(provider) {
    return PROVIDER_OPTIONS.find((option) => option.value === normalizeProvider(provider))
        ?? PROVIDER_OPTIONS[0];
}

export function providerSupportsModelDiscovery(provider) {
    const normalized = normalizeProvider(provider);
    return normalized === "openai" || normalized === "openai-compatible";
}

function getProviderField(provider, field) {
    const setting = getSettingConfig(provider, field);
    return setting ? readStoredValue(setting) : "";
}

// The tasks a player can give a pick of their own (ported from the
// abdulrahman-2005 fork's per-task routing). Every AI call names its task (a
// prompt-pack task key, or "advisor"/"diplomacy" for the chats); a task with a
// pick tries that Fallback entry first, then the list from the top. Keys
// outside this list still work — they just always start at the top.
export const AI_TASK_ROUTING = [
    { key: "jumpForward", label: "Time skip", hint: "Strongest model — the main simulation call", group: "Simulation" },
    { key: "autoJumpForward", label: "Auto time skip", hint: "Strongest model — the main simulation call", group: "Simulation" },
    // The time skip itself does the work of the curator, the three directors,
    // the projects pass and every spy intercept below, and their own picks are
    // not used for it. This task is a Scene's map check: the directors and the
    // board as one request after a Scene's outcome (gameplay.js runSceneReview).
    // It was also the checks after a skip a provider refused in its folded form,
    // until that went (2026-11-07); the key stays so a pick a player made is kept.
    { key: "turnReview", label: "Scene map check", hint: "Mid-tier: moves units, marks held land and builds structures after a Scene, in one request", group: "Simulation" },
    { key: "worldMotionRepair", label: "World motion repair", hint: "Mid-tier: rewrites a static jump", group: "Simulation" },
    { key: "worldBreadthRepair", label: "World breadth repair", hint: "Mid-tier: widens a narrow jump", group: "Simulation" },
    { key: "politicalClaimRepair", label: "Political claim repair", hint: "Mid/high-tier: reconcile generated political outcomes with Political World", group: "Simulation" },
    { key: "timelineCurator", label: "Timeline curator", hint: "Small/mid-tier: event pruning", group: "Simulation" },
    { key: "unitDirector", label: "Unit director", hint: "Mid-tier: unit movement", group: "Simulation" },
    { key: "territoryDirector", label: "Territory director", hint: "Mid-tier: front outcomes", group: "Simulation" },
    { key: "structureDirector", label: "Structure director", hint: "Mid-tier: new structures on the map", group: "Simulation" },
    { key: "projects", label: "Projects & operations", hint: "Mid-tier model", group: "Simulation" },
    { key: "pregameHistory", label: "Pre-game history", hint: "Mid-tier model", group: "Simulation" },
    { key: "politicalWorldGeneration", label: "Political world generation", hint: "Mid/high-tier: bounded scenario political seeding", group: "Simulation" },
    { key: "politicalWorldVerification", label: "Political world verification", hint: "Mid/high-tier: exact-date identity cross-check", group: "Simulation" },
    // The Workshop's Languages tab (runtime/scenarioLanguagePacks.js): asked by
    // a scenario's author, never during play.
    { key: "scenarioTranslation", label: "Scenario language packs", hint: "Strong model: translates a scenario's own text in the Workshop", group: "Simulation" },
    { key: "scenarioPromptWriting", label: "Scenario prompt writing", hint: "Strong model: drafts or reviews scenario guidance on request", group: "Simulation" },
    { key: "gameMaster", label: "Game Master", hint: "High-tier model (direct world edits)", group: "Player" },
    { key: "actions", label: "Action suggestions", hint: "Small/mid-tier: short suggestions", group: "Player" },
    { key: "descriptionToAction", label: "Action parsing", hint: "Small model: text to a structured command", group: "Player" },
    { key: "idleDiplomacy", label: "Idle diplomacy", hint: "Small/mid-tier model", group: "Player" },
    { key: "countryStatSheet", label: "Stat sheet", hint: "Mid-tier model", group: "Player" },
    { key: "countryBriefing", label: "Advisor Report", hint: "Mid-tier: a short briefing on one country", group: "Player" },
    { key: "rostraFeed", label: "Rostra Refresh", hint: "Small/mid-tier: short posts by public figures", group: "Player" },
    { key: "rostraComments", label: "Rostra Comments", hint: "Small/mid-tier: short comments under a post", group: "Player" },
    { key: "projectPlan", label: "Project plans", hint: "Mid-tier: the plan for a project the player names", group: "Player" },
    { key: "placeFeed", label: "Rostra Search", hint: "Small/mid-tier: short posts in everyday voices", group: "Player" },
    { key: "armyGeneral", label: "Generals", hint: "Mid-tier: an army's general, his answers and the orders he gives", group: "Player" },
    { key: "warRoom", label: "War room", hint: "Mid-tier: the generals' answers and the orders they take", group: "Player" },
    { key: "politicalLandscape", label: "Political parties", hint: "Mid-tier model", group: "Player" },
    { key: "goalProgress", label: "Goal progress", hint: "Mid-tier model", group: "Player" },
    { key: "interactiveCreation", label: "Interactive event creation", hint: "Mid-tier model", group: "Player" },
    { key: "interactiveExecutor", label: "Interactive event execution", hint: "Mid-tier model", group: "Player" },
    { key: "interactiveSummary", label: "Interactive event summary", hint: "Small model", group: "Player" },
    { key: "campaignChronicle", label: "Campaign chronicle", hint: "Strong model: read-only history summary, only on request", group: "Player" },
    { key: "projectFinanceReview", label: "Project finance review", hint: "Small/mid-tier: read-only extraction of recorded terms", group: "Player" },
    { key: "spyIntercept", label: "Spy intercept", hint: "Small/mid-tier model", group: "Player" },
    { key: "intelligenceAssessment", label: "Intelligence assessment", hint: "Mid-tier model", group: "Player" },
    { key: "demandCheck", label: "Demand check", hint: "Small model: reads a leader's answer to a demand", group: "Player" },
    // Only with Translate with my AI on (runtime/aiTranslation.js).
    { key: "translation", label: "Translation", hint: "Small/mid-tier: game text in your language, with Translate with my AI on", group: "Player" },
    { key: "advisor", label: "Advisor chat", hint: "Mid/high-tier: long conversational replies", group: "Chat" },
    { key: "diplomacy", label: "Leader chat", hint: "Mid/high-tier: in-character leaders", group: "Chat" },
    { key: "chatActions", label: "Group chat", hint: "Mid/high-tier: group chats and councils, on the Leader chat model unless set", group: "Chat" },
];

// A task with no pick of its own that starts where a related task's pick does:
// both halves of one authored Political World bootstrap on the same model, and
// a group chat or council on the model the player chose for leaders.
const INHERITED_TASK_PICKS = Object.freeze({
    politicalWorldVerification: "politicalWorldGeneration",
    chatActions: "diplomacy",
    // The Advisor Report ran as the stat-sheet task until it had its own key;
    // a player's stat-sheet pick still covers it until they give it one.
    countryBriefing: "countryStatSheet",
});

// The host of an endpoint, for the diagnostics log: "localhost:11434" or
// "openrouter.ai" says which server a report is about; the path, the query and
// any credentials in the URL say nothing a reader needs and can carry a token.
export function endpointHostForLog(value) {
    const text = String(value ?? "").trim();
    if (!text) return "(none)";
    try {
        return new URL(text).host || "(not a URL)";
    } catch {
        return "(not a URL)";
    }
}

// Which provider and model the game starts each call on, into the diagnostics
// log's header: the top of the Fallback list. Read from here rather than pushed
// in by the settings panel, because the panel is not the only writer (a
// migration on first read, a structured-output suggestion accepted after a
// turn) and a header that disagrees with the running config is worse than none.
//
// Names only, never the key or the endpoint's credentials — see redactSecrets
// in runtime/debugLog.js. Which entry actually ANSWERED each call is on that
// call's own log line.
export function syncAiDebugContext() {
    if (typeof localStorage === "undefined") return;
    const list = getResolvedFallbackList();
    const [top] = list;
    setDebugLogContext({
        provider: top
            ? `${getProviderMeta(top.provider).label}${list.length > 1 ? ` (top of a ${list.length}-entry Fallback list)` : ""}`
            : "(empty Fallback list)",
        model: top?.model || "(provider default)",
    });
}

// What a provider needs before a single call can go out: a hosted provider
// its key, a self-hosted one its endpoint (their key is optional). The game
// start prompt asks for it up front instead of letting the first turn fail.
export function providerSetupRequirement(provider) {
    const normalized = normalizeProvider(provider);
    if (normalized === HARNESS_PROVIDER) return "harness";
    return normalized === "openai-compatible" || normalized === "anthropic-compatible" ? "endpoint" : "apiKey";
}

export function describeProviderSetupNeed(provider) {
    const requirement = providerSetupRequirement(provider);
    return requirement === "endpoint" ? "a server endpoint" : requirement === "harness" ? "a coding agent" : "an API key";
}

// Global "model reasoning" toggle — applied by callAI in every provider mode
// (Gemini thinkingConfig, OpenAI/compatible reasoning_effort, Anthropic thinking).
const REASONING_STORAGE_KEY = "ai_reasoning_enabled";

// Reasoning is ON by default: only an explicit "0" (the user turned it off) disables
// it, so a fresh install or cleared storage gets model reasoning without opting in.
export function getReasoningEnabled() {
    return localStorage.getItem(REASONING_STORAGE_KEY) !== "0";
}

export function setReasoningEnabled(enabled) {
    localStorage.setItem(REASONING_STORAGE_KEY, enabled ? "1" : "0");
    logDebugEvent("setting", `Model reasoning turned ${enabled ? "on" : "off"}.`);
}

// Command Code (commandcode.ai), the start-of-game prompt's "Best quality
// option": its provider API speaks OpenAI Chat Completions with a Bearer key
// (commandcode.ai/docs/provider), so it is an OpenAI Compatible Connection with
// the address and the model filled in and only the key left to paste. The key
// is made at COMMANDCODE_KEYS_URL; the API needs a plan with API access (the
// $10 GOAT plan has it, the Go plan does not: commandcode.ai/docs/plans/goat).
// The model id is the one its /models list gives GLM-5.3 Flash (checked
// 2026-11-07); a renamed model only needs this line changed.
export const COMMANDCODE_BASE_URL = "https://api.commandcode.ai/provider/v1";
export const COMMANDCODE_MODEL = "z-ai/glm-5.3-flash";
export const COMMANDCODE_PRICING_URL = "https://commandcode.ai/pricing";
export const COMMANDCODE_KEYS_URL = "https://commandcode.ai/settings/keys";
export const COMMANDCODE_TEMPLATE = Object.freeze({
    name: "Command Code",
    provider: "openai-compatible",
    endpoint: COMMANDCODE_BASE_URL,
    suggestedModel: COMMANDCODE_MODEL,
});

// Starting points offered when adding a Connection: the stock profiles, as they
// were (ported from the abdulrahman-2005 fork), so a Groq or OpenRouter key is
// one click and a paste away.
export const CONNECTION_TEMPLATES = [
    COMMANDCODE_TEMPLATE,
    { name: "Groq", provider: "openai-compatible", endpoint: "https://api.groq.com/openai/v1", suggestedModel: "llama-3.3-70b-versatile" },
    { name: "OpenRouter", provider: "openai-compatible", endpoint: "https://openrouter.ai/api/v1", suggestedModel: "" },
    { name: "Local Ollama", provider: "openai-compatible", endpoint: "http://localhost:11434/v1", suggestedModel: "" },
];

// The old configuration profiles, read by the migration only.
function readStoredPresets() {
    if (typeof localStorage === "undefined") return null;
    try {
        const stored = localStorage.getItem("ai_provider_presets");
        if (stored === null) return null;
        const parsed = JSON.parse(stored);
        return Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

// --- Connections and the Fallback list ---
//
// docs/world-state.md ("AI access") and docs/adr/0002. A Connection is a saved
// way to reach one provider: which provider, a name the player gives it, its
// key, its endpoint, and its custom parameters. A Fallback entry is one
// Connection and one model, at one place in the Fallback list. Every AI call
// starts at the top of the list (fallbackRunner.js). These, and nothing else,
// decide who answers a call: the per-provider settings above are read exactly
// once, to migrate them, and never again.

const CONNECTIONS_KEY = "ai_connections";
const FALLBACK_LIST_KEY = "ai_fallback_list";
const TASK_PICKS_KEY = "ai_task_picks";
const RATE_LIMIT_POLICY_KEY = "ai_fallback_rate_limit";
const ENTRY_STATES_KEY = "ai_fallback_states";

const newId = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const readJsonSetting = (key, fallback) => {
    if (typeof localStorage === "undefined") return fallback;
    try {
        const stored = localStorage.getItem(key);
        if (stored === null) return fallback;
        const parsed = JSON.parse(stored);
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
};

const writeJsonSetting = (key, value) => {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, JSON.stringify(value));
    // "My key has no request limit" follows the main provider until it is set
    // (requestBudget.js defaultNoRequestLimit): Settings hears the change.
    if (key === FALLBACK_LIST_KEY || key === CONNECTIONS_KEY) {
        try { window.dispatchEvent(new CustomEvent("ai:request-budget")); } catch { /* no window */ }
    }
};

// A coding agent's id as the registry names it (server/harness/registry.js).
const harnessId = (value) => (/^[a-z][a-z0-9-]{0,31}$/.test(String(value ?? "")) ? String(value) : "");

// Names and models are stored as typed — the Settings fields save on every
// keystroke — and trimmed where they are used.
const normalizeConnection = (connection) => ({
    id: String(connection?.id || newId("conn")),
    provider: normalizeProvider(connection?.provider),
    name: connection?.name == null ? getProviderMeta(connection?.provider).label : String(connection.name),
    apiKey: String(connection?.apiKey ?? ""),
    endpoint: String(connection?.endpoint ?? ""),
    customParams: String(connection?.customParams ?? ""),
    toolStrict: connection?.toolStrict === true,
    suggestedModel: String(connection?.suggestedModel ?? ""),
    ...(normalizeProvider(connection?.provider) === HARNESS_PROVIDER ? {
        harness: harnessId(connection?.harness),
        ...(connection?.migratedFromAgent === true ? { migratedFromAgent: true } : {}),
    } : {}),
});

const normalizeEntry = (entry) => ({
    id: String(entry?.id || newId("entry")),
    connectionId: String(entry?.connectionId ?? ""),
    model: String(entry?.model ?? ""),
    customParamsOverride: String(entry?.customParamsOverride ?? ""),
    structuredMode: String(entry?.structuredMode ?? "").trim() || "auto",
    // A coding agent's effort level (low, high, ...), as that agent names it.
    effort: String(entry?.effort ?? "").trim(),
});

// A value the player actually stored under an old per-provider key, as opposed
// to a default the old reader would have filled in.
const storedOldValue = (setting) => {
    if (!setting?.storageKey || typeof localStorage === "undefined") return null;
    for (const key of [setting.storageKey, ...(setting.legacyKeys ?? [])]) {
        const value = localStorage.getItem(key);
        if (value !== null) return value;
    }
    return null;
};

// Runs on the first read of the list, wherever that happens — the Settings
// screen, a time skip, or open-historia-harness, which imports the engine with
// no UI and old-style settings in a fresh storage. The old settings are left in
// storage untouched, so a rollback of this code still finds them.
function migrateFromProviderSettings() {
    const active = getStoredProvider();
    const connections = [];
    const connectionFor = {};
    for (const provider of Object.keys(PROVIDER_SETTINGS)) {
        const old = PROVIDER_SETTINGS[provider];
        const apiKey = storedOldValue(old.apiKey) ?? "";
        const endpoint = storedOldValue(old.endpoint) ?? "";
        if (provider !== active && !apiKey.trim() && !endpoint.trim()) continue;
        const connection = normalizeConnection({
            provider,
            apiKey,
            // The active self-hosted provider keeps the endpoint it was really
            // calling, default included.
            endpoint: endpoint || (provider === active ? getProviderField(provider, "endpoint") : ""),
            customParams: storedOldValue(old.customParams) ?? "",
            toolStrict: storedOldValue(old.toolStrict) === "1",
        });
        connections.push(connection);
        connectionFor[provider] = connection.id;
    }

    // Profiles become Connections, their model a suggestion. A stock profile
    // still without a key was never set up, so it is not carried over.
    for (const preset of readStoredPresets() ?? []) {
        if (String(preset?.id ?? "").startsWith("default_") && !preset?.settings?.apiKey) continue;
        connections.push(normalizeConnection({
            provider: preset?.provider,
            name: preset?.name,
            apiKey: preset?.settings?.apiKey,
            endpoint: preset?.settings?.endpoint,
            customParams: preset?.settings?.customParams,
            suggestedModel: preset?.settings?.model,
        }));
    }

    // A model the player chose is theirs alone. With none, Gemini starts on its
    // default chain, and any other provider on its own default model.
    const oldActive = PROVIDER_SETTINGS[active];
    const chosenModel = (storedOldValue(oldActive.model) ?? "").trim();
    const models = chosenModel
        ? [chosenModel]
        : active === "gemini" ? [...GEMINI_DEFAULT_CHAIN] : [String(oldActive.model.defaultValue ?? "").trim()];
    const structuredMode = storedOldValue(oldActive.structuredMode) ?? "auto";
    const list = models.map((model) => normalizeEntry({ connectionId: connectionFor[active], model, structuredMode }));

    // The active provider's per-task models were the ones in effect. Each
    // distinct one becomes an entry at the bottom that its tasks point at; one
    // naming the default model points at entry #1.
    const picks = {};
    for (const { key } of AI_TASK_ROUTING) {
        const model = (storedOldValue(getSettingConfig(active, `model_${key}`)) ?? "").trim();
        if (!model) continue;
        let target = list.find((entry) => entry.model === model);
        if (!target) {
            target = normalizeEntry({ connectionId: connectionFor[active], model });
            list.push(target);
        }
        picks[key] = target.id;
    }

    writeJsonSetting(CONNECTIONS_KEY, connections);
    writeJsonSetting(TASK_PICKS_KEY, picks);
    // Last: its presence is what marks the migration done.
    writeJsonSetting(FALLBACK_LIST_KEY, list);
}

// A list still exactly as a first launch set it up before the default chain
// existed — one Gemini entry on the old default model, or on a blank one, which
// meant the same — takes the chain, once. The entry keeps its place in the
// chain and its id, so a task pick or a mark stays with it; its model is
// written out, since a blank one now means the chain's first. A list the player
// has shaped is left alone, and so is this one after its first read, whatever
// is done to it later.
const DEFAULT_CHAIN_KEY = "ai_gemini_default_chain";

function upgradeFormerGeminiDefault() {
    if (localStorage.getItem(DEFAULT_CHAIN_KEY) !== null) return;
    localStorage.setItem(DEFAULT_CHAIN_KEY, "1");
    const stored = readJsonSetting(FALLBACK_LIST_KEY, []);
    if (!Array.isArray(stored) || stored.length !== 1) return;
    const only = normalizeEntry(stored[0]);
    const model = only.model.trim();
    if (model && model !== FORMER_GEMINI_DEFAULT) return;
    const connections = readJsonSetting(CONNECTIONS_KEY, []);
    const connection = (Array.isArray(connections) ? connections : []).map(normalizeConnection).find((candidate) => candidate.id === only.connectionId);
    if (connection?.provider !== "gemini") return;
    writeJsonSetting(FALLBACK_LIST_KEY, GEMINI_DEFAULT_CHAIN.map((name) => (name === FORMER_GEMINI_DEFAULT
        ? { ...only, model: name }
        : normalizeEntry({ connectionId: only.connectionId, model: name, structuredMode: only.structuredMode }))));
    logDebugEvent("setting", `Fallback list: the untouched Gemini default became the default list — ${GEMINI_DEFAULT_CHAIN.join(" → ")}.`);
}

// One update, every Gemini player: whatever Gemini models their list held, it
// now holds the default list — gemini-3.5-flash-lite, then gemini-3.1-flash-lite.
// Asked for outright by the owner when the Flash models left the default for
// being busy so often (2026-09-22). It takes over from the earlier reset
// (marker ai_gemini_default_chain_v2), which put the six-model Flash list in; a
// player who never had that one gets this one instead, with the same result.
//
// Every entry on a Gemini Connection leaves the list, and the default list takes
// the place of the first of them, on the Gemini Connections those entries used —
// only the ones with a key, when some have one and some do not (a first launch
// makes a key-less Gemini Connection that a player on another provider never
// fills in). Two keyed Gemini Connections (a free key and a paid one, say) both
// keep answering, the models going model first across them as Fill lays them
// out. Entries on any other provider keep their places, so a player whose calls
// go to OpenAI or a local model first still reaches it first: the earlier reset
// replaced the whole list with Gemini even there, on the key-less Connection. A
// list with no Gemini entry is left alone, and an empty one gets the default.
// The old list and per-task picks are kept under backup keys; a pick on a
// Gemini entry is cleared, so every task that used Gemini starts at the top, and
// a pick on another provider's entry stays. A list migrated in the same read is
// already this version's and is not touched (ensureMigrated): that is what keeps
// an open-historia-harness run on the model it was given.
const GEMINI_RESET_KEY = "ai_gemini_default_chain_v3";
const GEMINI_RESET_BACKUP_KEY = "ai_fallback_list_before_gemini_lite_reset";
const GEMINI_RESET_PICKS_BACKUP_KEY = "ai_task_picks_before_gemini_lite_reset";

function resetToGeminiDefaultChain() {
    if (localStorage.getItem(GEMINI_RESET_KEY) !== null) return;
    localStorage.setItem(GEMINI_RESET_KEY, "1");
    const storedConnections = readJsonSetting(CONNECTIONS_KEY, []);
    const connections = (Array.isArray(storedConnections) ? storedConnections : []).map(normalizeConnection);
    const byId = new Map(connections.map((connection) => [connection.id, connection]));
    const stored = readJsonSetting(FALLBACK_LIST_KEY, []);
    const list = (Array.isArray(stored) ? stored : []).map(normalizeEntry);
    const isGemini = (entry) => byId.get(entry.connectionId)?.provider === "gemini";
    const keyed = (connection) => Boolean(connection.apiKey.trim());

    let homes = [...new Set(list.filter(isGemini).map((entry) => entry.connectionId))].map((id) => byId.get(id));
    if (!homes.length) {
        const geminiConnections = connections.filter((connection) => connection.provider === "gemini");
        const home = geminiConnections.find(keyed) ?? geminiConnections[0];
        if (list.length || !home) return;
        homes = [home];
    }
    if (homes.some(keyed)) homes = homes.filter(keyed);

    // An entry already on a default model, on a Connection that keeps Gemini,
    // keeps its id, so a mark that pointed at it still does; the rest are new.
    const reusable = new Map(list.filter(isGemini).map((entry) => [`${entry.connectionId}|${entry.model.trim()}`, entry]));
    const chain = GEMINI_DEFAULT_CHAIN.flatMap((model) => homes.map((connection) => {
        const kept = reusable.get(`${connection.id}|${model}`);
        return kept ? { ...kept, model } : normalizeEntry({ connectionId: connection.id, model });
    }));
    const others = list.filter((entry) => !isGemini(entry));
    const firstGemini = list.findIndex(isGemini);
    const before = firstGemini === -1 ? 0 : list.slice(0, firstGemini).filter((entry) => !isGemini(entry)).length;
    const next = [...others.slice(0, before), ...chain, ...others.slice(before)];
    if (next.length === list.length && next.every((entry, index) => entry.id === list[index].id && entry.model === list[index].model)) return;

    const storedPicks = readJsonSetting(TASK_PICKS_KEY, {});
    const picks = storedPicks && typeof storedPicks === "object" && !Array.isArray(storedPicks) ? storedPicks : {};
    const survivingIds = new Set(others.map((entry) => entry.id));
    writeJsonSetting(GEMINI_RESET_BACKUP_KEY, list);
    writeJsonSetting(GEMINI_RESET_PICKS_BACKUP_KEY, picks);
    writeJsonSetting(FALLBACK_LIST_KEY, next);
    writeJsonSetting(TASK_PICKS_KEY, Object.fromEntries(Object.entries(picks).filter(([, entryId]) => survivingIds.has(entryId))));
    logDebugEvent("setting", `Fallback list: with this update every Gemini model in it became the default Gemini list - ${GEMINI_DEFAULT_CHAIN.join(" -> ")}${homes.length > 1 ? ` on ${homes.length} Gemini Connections` : ""}; entries on other providers kept their places. The previous ${list.length}-entry list and the per-task picks are kept in storage under ${GEMINI_RESET_BACKUP_KEY} and ${GEMINI_RESET_PICKS_BACKUP_KEY}, and every task that used Gemini starts at the top of the list again.`);
}

// The Agent Connection is gone (2026-12-01): its requests waited in a queue
// for the player to type /answer in their own agent, and served time skips and
// what the player started only. A coding agent now answers every call by
// itself, as a Harness entry. Each Agent Connection becomes a Harness one
// here, with no agent named yet, keeping its place and entries; which agent
// is settled once the local server has said what is installed
// (settleFormerAgentConnections): the first one found, or, with none, the
// Connection and its entries go. Until then the entry is passed over as one
// that names no agent.
function convertFormerAgentConnections() {
    const stored = readJsonSetting(CONNECTIONS_KEY, []);
    if (!Array.isArray(stored) || !stored.some((connection) => connection?.provider === FORMER_AGENT_PROVIDER)) return;
    writeJsonSetting(CONNECTIONS_KEY, stored.map((connection) => (connection?.provider === FORMER_AGENT_PROVIDER
        ? normalizeConnection({
            id: connection.id,
            provider: HARNESS_PROVIDER,
            name: String(connection.name ?? "").trim() === "Your own Agent" ? "" : connection.name,
            harness: "",
            migratedFromAgent: true,
        })
        : connection)));
    logDebugEvent("setting", "Fallback list: the Agent Connection, which waited for /answer, is now a coding-agent entry that answers by itself.");
}

// The second half, once installed agents are known. `installed`: the ids of
// the coding agents the local server found, in the registry's order; empty
// where there is no local server. `labels`: their names, so the entry is
// called what the agent is called. Returns what it did.
export function settleFormerAgentConnections(installed = [], labels = {}) {
    const pending = getConnections().filter((connection) => connection.provider === HARNESS_PROVIDER && connection.migratedFromAgent === true);
    let kept = 0;
    let dropped = 0;
    for (const connection of pending) {
        const harness = installed.find((id) => harnessId(id));
        if (harness) {
            const connections = getConnections();
            const index = connections.findIndex((candidate) => candidate.id === connection.id);
            if (index === -1) continue;
            const name = String(connections[index].name ?? "").trim() ? connections[index].name : String(labels?.[harness] ?? "");
            connections[index] = normalizeConnection({ ...connections[index], harness, name, migratedFromAgent: false });
            saveConnections(connections);
            kept += 1;
        } else {
            removeConnection(connection.id);
            dropped += 1;
        }
    }
    if (kept || dropped) {
        logDebugEvent("setting", kept
            ? `Fallback list: the former Agent entry now uses the coding agent "${installed[0]}".`
            : "Fallback list: the former Agent entry was removed: no coding agent is installed on this computer.");
    }
    return { kept, dropped };
}

const ensureMigrated = () => {
    if (typeof localStorage === "undefined") return;
    if (localStorage.getItem(FALLBACK_LIST_KEY) === null) {
        migrateFromProviderSettings();
        // A list built just now already follows this version's defaults. The
        // one-time reset below is for lists an older version made.
        localStorage.setItem(GEMINI_RESET_KEY, "1");
    }
    // First: until it runs, an Agent Connection reads as a Gemini one.
    convertFormerAgentConnections();
    upgradeFormerGeminiDefault();
    resetToGeminiDefaultChain();
};

export function getConnections() {
    ensureMigrated();
    const stored = readJsonSetting(CONNECTIONS_KEY, []);
    return Array.isArray(stored) ? stored.map(normalizeConnection) : [];
}

export function getFallbackList() {
    ensureMigrated();
    const stored = readJsonSetting(FALLBACK_LIST_KEY, []);
    return Array.isArray(stored) ? stored.map(normalizeEntry) : [];
}

// "gemini-3.5-flash (Main Google)": how an entry is named in notices, logs and
// errors.
export const describeEntry = (model, connectionName) => `${model || "default model"} (${connectionName})`;

// A Connection as the player reads it: the name they gave it, or the provider's.
export const connectionDisplayName = (connection) => String(connection?.name ?? "").trim() || getProviderMeta(connection?.provider).label;

// Everything one call on one entry needs. Custom parameters are the entry's
// own override when it has one, else its Connection's.
const resolveEntry = (entry, connectionsById) => {
    const connection = connectionsById.get(entry.connectionId);
    if (!connection) return null;
    const model = entry.model.trim();
    return {
        id: entry.id,
        connectionId: connection.id,
        provider: connection.provider,
        connectionName: connectionDisplayName(connection),
        apiKey: connection.apiKey,
        endpoint: connection.endpoint,
        model,
        customParams: entry.customParamsOverride.trim() ? entry.customParamsOverride : connection.customParams,
        structuredMode: entry.structuredMode,
        toolStrict: connection.toolStrict,
        label: describeEntry(model, connectionDisplayName(connection)),
        ...(connection.provider === HARNESS_PROVIDER ? { harness: connection.harness, effort: entry.effort } : {}),
    };
};

// The list in order, each entry resolved. An entry whose Connection is gone is
// left out rather than failing every call.
export function getResolvedFallbackList() {
    const connectionsById = new Map(getConnections().map((connection) => [connection.id, connection]));
    return getFallbackList().map((entry) => resolveEntry(entry, connectionsById)).filter(Boolean);
}

// Whether an entry has what its provider needs before a call can go out: a
// hosted provider its key, a self-hosted one its endpoint.
const entryIsConfigured = (entry) => {
    const requirement = providerSetupRequirement(entry.provider);
    return requirement === "none" || String(entry[requirement] ?? "").trim().length > 0;
};

export function isFallbackListConfigured() {
    return getResolvedFallbackList().some(entryIsConfigured);
}

// What answers a shared game's rounds, which the host's engine window asks
// (multiplayer/host/engineMain.js): the first entry of the list that has what
// its provider needs, or null.
export function sharedRoundAnswerer(list = getResolvedFallbackList()) {
    const entries = Array.isArray(list) ? list : [];
    const at = entries.findIndex((entry) => entryIsConfigured(entry));
    if (at < 0) return null;
    return { label: entries[at].label };
}

// Why a list cannot host a shared game, in its own words, or "" when it can.
export { SHARED_GAME_NEEDS_AI_MESSAGE };
export function sharedRoundRefusal(list = getResolvedFallbackList()) {
    return sharedRoundAnswerer(list) ? "" : SHARED_GAME_NEEDS_AI_MESSAGE;
}

const saveConnections = (connections) => {
    writeJsonSetting(CONNECTIONS_KEY, connections);
    syncAiDebugContext();
    notifyFallbackChange();
};

const saveFallbackList = (list) => {
    writeJsonSetting(FALLBACK_LIST_KEY, list);
    syncAiDebugContext();
    notifyFallbackChange();
};

const connectionName = (id) => {
    const connection = getConnections().find((candidate) => candidate.id === id);
    return connection ? connectionDisplayName(connection) : "(removed)";
};

export function addConnection(fields) {
    const connection = normalizeConnection({ ...fields, id: undefined });
    saveConnections([...getConnections(), connection]);
    logDebugEvent("setting", `AI connection "${connectionDisplayName(connection)}" (${getProviderMeta(connection.provider).label}) added.`, {
        hasKey: Boolean(connection.apiKey.trim()),
        endpoint: endpointHostForLog(connection.endpoint),
    });
    return connection.id;
}

export function addEntry(fields) {
    const entry = normalizeEntry({ ...fields, id: undefined });
    saveFallbackList([...getFallbackList(), entry]);
    logDebugEvent("setting", `Fallback list: added ${describeEntry(entry.model, connectionName(entry.connectionId))} as entry ${getFallbackList().length}.`);
    return entry.id;
}

// The Fill button: every model (strongest first) on every ticked Connection,
// model first — the strong model on A, then on B, then the next model on A … —
// so the list falls back to a weaker model only once the strong one has nowhere
// left to answer from. A convenience for typing a long list, nothing more: the
// list it builds is used like any other, from the top, one entry at a time
// (docs/adr/0001). Appended, skipping any pair already in the list, so pressing
// it twice adds nothing.
export function fillFallbackList(connectionIds, models) {
    const list = getFallbackList();
    const known = new Set(list.map((entry) => `${entry.connectionId}|${entry.model.trim()}`));
    const added = [];
    for (const model of models.map((name) => String(name ?? "").trim()).filter(Boolean)) {
        for (const connectionId of connectionIds) {
            const key = `${connectionId}|${model}`;
            if (known.has(key)) continue;
            known.add(key);
            added.push(normalizeEntry({ connectionId, model }));
        }
    }
    if (added.length) {
        saveFallbackList([...list, ...added]);
        logDebugEvent("setting", `Fallback list: Fill added ${added.length} entr${added.length === 1 ? "y" : "ies"}.`, {
            models: models.join(", "),
            connections: connectionIds.length,
        });
    }
    return added.length;
}

// The start-of-game prompt's one-step setup (GameUI/apiSetupPrompt.jsx): a
// provider, its key or endpoint, an optional model — saved so the very next
// call can go out. A Connection for that provider that lacks exactly what was
// typed (the migrated Gemini connection with no key, say) is completed rather
// than duplicated; otherwise a new Connection is added. Its entry goes to the
// TOP of the list, so what was just set up answers first instead of waiting
// behind an entry that could not. A typed model replaces the entry's; a blank
// one keeps it. Throws when the provider's requirement is missing. Returns
// { connectionId, entryId }.
export function applyQuickAiSetup({ provider, apiKey = "", endpoint = "", model = "" } = {}) {
    const normalized = normalizeProvider(provider);
    const requirement = providerSetupRequirement(normalized);
    const key = String(apiKey ?? "").trim();
    const url = String(endpoint ?? "").trim();
    const modelName = String(model ?? "").trim();
    if (requirement === "endpoint" ? !url : !key) {
        throw new Error(requirement === "endpoint" ? "Enter the server endpoint first." : "Paste an API key first.");
    }
    const connections = getConnections();
    const list = getFallbackList();
    const lacks = (connection) => !String(connection?.[requirement] ?? "").trim();
    const top = connections.find((connection) => connection.id === list[0]?.connectionId);
    const target = (top && top.provider === normalized && lacks(top) ? top : null)
        ?? connections.find((connection) => connection.provider === normalized && lacks(connection))
        ?? null;
    let connectionId;
    if (target) {
        updateConnection(target.id, {
            apiKey: key || target.apiKey,
            endpoint: url || target.endpoint,
            suggestedModel: modelName || target.suggestedModel,
        });
        connectionId = target.id;
    } else {
        connectionId = addConnection({ provider: normalized, apiKey: key, endpoint: url, suggestedModel: modelName });
    }
    const existing = getFallbackList().find((entry) => entry.connectionId === connectionId);
    let entryId;
    if (existing) {
        entryId = existing.id;
        if (modelName && existing.model.trim() !== modelName) {
            updateEntry(existing.id, { model: modelName });
            // The same model further down the same Connection would only be
            // asked a second time after it had failed once.
            const repeats = getFallbackList().filter((entry) => entry.id !== existing.id && entry.connectionId === connectionId && entry.model.trim() === modelName);
            for (const repeat of repeats) removeEntry(repeat.id);
        }
    } else if (!modelName && normalized === "gemini") {
        // A new Gemini connection with no model named: the default chain, at the
        // top of the list in its own order.
        const chain = GEMINI_DEFAULT_CHAIN.map((name) => normalizeEntry({ connectionId, model: name }));
        saveFallbackList([...chain, ...getFallbackList()]);
        logDebugEvent("setting", `Fallback list: the Gemini default list added at the top — ${GEMINI_DEFAULT_CHAIN.join(" → ")}.`);
        entryId = chain[0].id;
    } else {
        entryId = addEntry({ connectionId, model: modelName });
    }
    if (getFallbackList().findIndex((entry) => entry.id === entryId) > 0) moveEntry(entryId, 0);
    logDebugEvent("setting", `Quick AI setup: ${getProviderMeta(normalized).label} ${requirement === "endpoint" ? "endpoint" : "key"} saved from the start-of-game prompt.`, {
        model: modelName || "(unchanged)",
    });
    return { connectionId, entryId };
}

// The start-of-game prompt's set-up-for-you path (Command Code): a template's
// provider, address and model, with the key the player pasted. The Connection
// already pointed at that address gets the new key rather than a twin; the
// template's model on it goes to the TOP of the list, added if it is not there.
// Throws without a key. Returns { connectionId, entryId }.
export function applyTemplateAiSetup(template, apiKey = "") {
    const key = String(apiKey ?? "").trim();
    if (!key) throw new Error("Paste an API key first.");
    const provider = normalizeProvider(template?.provider);
    const endpoint = String(template?.endpoint ?? "").trim();
    const model = String(template?.suggestedModel ?? "").trim();
    const address = (value) => String(value ?? "").trim().replace(/\/+$/, "").toLowerCase();
    const existing = getConnections().find((connection) => connection.provider === provider && address(connection.endpoint) === address(endpoint));
    let connectionId;
    if (existing) {
        updateConnection(existing.id, { apiKey: key });
        connectionId = existing.id;
    } else {
        connectionId = addConnection({ name: template?.name, provider, endpoint, apiKey: key, suggestedModel: model });
    }
    const entry = getFallbackList().find((candidate) => candidate.connectionId === connectionId && candidate.model.trim() === model);
    const entryId = entry ? entry.id : addEntry({ connectionId, model });
    if (getFallbackList().findIndex((candidate) => candidate.id === entryId) > 0) moveEntry(entryId, 0);
    logDebugEvent("setting", `Quick AI setup: ${connectionName(connectionId)} key saved from the start-of-game prompt.`, { model });
    return { connectionId, entryId };
}

// --- Entry states: Spent, Unusable, busy, last answered ---
//
// Kept under their own key, apart from the list, so that marking an entry never
// rewrites what the player typed. The runner (fallbackRunner.js) reads and
// writes them through this store.
const readEntryStates = () => {
    const states = readJsonSetting(ENTRY_STATES_KEY, {});
    return states && typeof states === "object" && !Array.isArray(states) ? states : {};
};

export const fallbackStateStore = {
    get: (id) => readEntryStates()[id],
    set: (id, state) => {
        const states = readEntryStates();
        if (state && Object.keys(state).length) states[id] = state;
        else delete states[id];
        try { writeJsonSetting(ENTRY_STATES_KEY, states); } catch { /* storage full: the marks are advice, not settings */ }
        notifyFallbackChange();
    },
};

// Anything the Settings rows show changed: a mark, an answer, an edit.
const notifyFallbackChange = () => {
    try { window.dispatchEvent(new CustomEvent("ai:fallback-changed")); } catch { /* no window (tests, the harness) */ }
};

// The marks about an allowance: an edit that leaves the key, the address and
// the model as they were leaves these alone.
const KEPT_WHILE_THE_ALLOWANCE_IS_THE_SAME = ["spentUntil", "skipUntil", "skipReason"];

// What a Settings row, the Logging file and batching read about one entry.
export const getEntryStatus = (id, at = Date.now()) => entryStatus(fallbackStateStore.get(id), at);

// Clears a mark, keeping when it last answered. `keep` names the marks an edit
// leaves alone (a new name for a Connection says nothing about its allowance).
const clearMarks = (id, keep = []) => {
    const state = fallbackStateStore.get(id);
    if (!state) return;
    const next = {};
    for (const field of ["lastAnsweredAt", ...keep]) if (state[field] !== undefined) next[field] = state[field];
    fallbackStateStore.set(id, next);
};

// The reset button on a Spent (or Unusable, or busy) row.
export function resetEntryState(id) {
    clearMarks(id);
    const entry = getResolvedFallbackList().find((candidate) => candidate.id === id);
    logDebugEvent("setting", `Fallback list: ${entry?.label ?? id} reset by the player.`);
}

// --- Editing ---

const CONNECTION_EDIT_LOG = {
    name: (connection) => `renamed "${connectionDisplayName(connection)}"`,
    apiKey: (connection) => `key ${connection.apiKey.trim() ? "set" : "cleared"}`,
    endpoint: (connection) => `endpoint set to ${endpointHostForLog(connection.endpoint)}`,
    customParams: (connection) => `custom parameters ${connection.customParams.trim() ? `set (${connection.customParams.trim().length} characters)` : "cleared"}`,
    toolStrict: (connection) => `strict tool schema turned ${connection.toolStrict ? "on" : "off"}`,
    suggestedModel: (connection) => `suggested model set to ${connection.suggestedModel || "(none)"}`,
    harness: (connection) => `coding agent set to ${connection.harness || "(none)"}`,
};

// A key belongs to the service that issued it. Switching a Connection's
// provider changes where the key is sent — a Gemini key went to OpenRouter as
// a Bearer token, unseen in its password field, and came back a 401 nobody
// could explain — so the key is left behind. Except between the two
// self-hosted kinds, whose key goes to the same endpoint as before. A patch
// that brings its own key keeps it.
const keyLeftBehind = (before, patch) => {
    if (patch?.provider === undefined || "apiKey" in patch) return {};
    const provider = normalizeProvider(patch.provider);
    if (provider === before.provider) return {};
    const sameServer = providerSetupRequirement(before.provider) === "endpoint" && providerSetupRequirement(provider) === "endpoint";
    return sameServer ? {} : { apiKey: "" };
};

export function updateConnection(id, patch) {
    const connections = getConnections();
    const index = connections.findIndex((connection) => connection.id === id);
    if (index === -1) return false;
    const before = connections[index];
    const next = normalizeConnection({ ...before, ...keyLeftBehind(before, patch), ...patch, id });
    connections[index] = next;
    saveConnections(connections);
    // A new key or address may well have a fresh allowance, so every mark on
    // its entries goes; any other edit clears only Unusable.
    const newAllowance = next.apiKey !== before.apiKey || next.endpoint !== before.endpoint || next.provider !== before.provider || next.harness !== before.harness;
    for (const entry of entriesUsingConnection(id)) clearMarks(entry.id, newAllowance ? [] : KEPT_WHILE_THE_ALLOWANCE_IS_THE_SAME);
    for (const field of Object.keys(CONNECTION_EDIT_LOG)) {
        if (next[field] !== before[field]) {
            logSettingMessage(`connection:${id}:${field}`, `AI connection "${connectionDisplayName(next)}": ${CONNECTION_EDIT_LOG[field](next)}.`, { settle: true });
        }
    }
    notifyFallbackChange();
    return true;
}

export function entriesUsingConnection(connectionId) {
    return getFallbackList().filter((entry) => entry.connectionId === connectionId);
}

export function updateEntry(id, patch) {
    const list = getFallbackList();
    const index = list.findIndex((entry) => entry.id === id);
    if (index === -1) return false;
    const before = list[index];
    const next = normalizeEntry({ ...before, ...patch, id });
    // A structured-output mode is evidence about ONE model: carrying it onto a
    // new one could start that model in a weaker mode than it supports, and the
    // ladder only ever steps down, so nothing would find out otherwise.
    if (next.model !== before.model && patch.structuredMode === undefined) next.structuredMode = "auto";
    list[index] = next;
    saveFallbackList(list);
    // Any edit may be the fix for Unusable. Only a new model or Connection has
    // an allowance of its own, so only that clears Spent and busy: accepting a
    // structured-output suggestion must not bring a Spent model back.
    const newAllowance = next.model.trim() !== before.model.trim() || next.connectionId !== before.connectionId;
    clearMarks(id, newAllowance ? [] : KEPT_WHILE_THE_ALLOWANCE_IS_THE_SAME);
    if (next.model !== before.model || next.connectionId !== before.connectionId) {
        logSettingMessage(`entry:${id}:model`, `Fallback list: entry ${index + 1} is now ${describeEntry(next.model, connectionName(next.connectionId))}.`, { settle: true });
    }
    if (next.customParamsOverride !== before.customParamsOverride) {
        const size = next.customParamsOverride.trim().length;
        logSettingMessage(`entry:${id}:params`, `Fallback list: entry ${index + 1} custom parameters ${size ? `set (${size} characters)` : "follow its connection"}.`, { settle: true });
    }
    if (next.structuredMode !== before.structuredMode) {
        logSettingMessage(`entry:${id}:mode`, `Fallback list: entry ${index + 1} structured output set to ${next.structuredMode}.`, { settle: true });
    }
    notifyFallbackChange();
    return true;
}

const dropTaskPicksFor = (entryIds) => {
    const gone = new Set(entryIds);
    const picks = readJsonSetting(TASK_PICKS_KEY, {});
    const kept = Object.fromEntries(Object.entries(picks ?? {}).filter(([, entryId]) => !gone.has(entryId)));
    writeJsonSetting(TASK_PICKS_KEY, kept);
};

export function removeEntry(id) {
    const list = getFallbackList();
    const removed = list.find((entry) => entry.id === id);
    if (!removed) return false;
    saveFallbackList(list.filter((entry) => entry.id !== id));
    dropTaskPicksFor([id]);
    fallbackStateStore.set(id, null);
    logDebugEvent("setting", `Fallback list: removed ${describeEntry(removed.model, connectionName(removed.connectionId))}.`);
    return true;
}

// Removes the Connection and every entry using it. The Settings screen asks
// first, naming those entries (entriesUsingConnection).
export function removeConnection(id) {
    const connections = getConnections();
    const removed = connections.find((connection) => connection.id === id);
    if (!removed) return false;
    const using = entriesUsingConnection(id).map((entry) => entry.id);
    saveFallbackList(getFallbackList().filter((entry) => entry.connectionId !== id));
    dropTaskPicksFor(using);
    for (const entryId of using) fallbackStateStore.set(entryId, null);
    saveConnections(connections.filter((connection) => connection.id !== id));
    logDebugEvent("setting", `AI connection "${connectionDisplayName(removed)}" removed, with ${using.length} entr${using.length === 1 ? "y" : "ies"}.`);
    return true;
}

// The Clear list button, for undoing a Fill that went wrong: every entry goes,
// with its marks and any task pick pointing at it. The Connections stay, so
// the keys do not have to be pasted again — Fill can rebuild from them. An
// empty list stays empty (the migration only runs when the list was never
// stored), and until something is added nothing can answer, which the Settings
// screen asks about first.
export function clearFallbackList() {
    const ids = getFallbackList().map((entry) => entry.id);
    if (!ids.length) return 0;
    saveFallbackList([]);
    dropTaskPicksFor(ids);
    for (const id of ids) fallbackStateStore.set(id, null);
    logDebugEvent("setting", `Fallback list cleared: ${ids.length} entr${ids.length === 1 ? "y" : "ies"} removed.`);
    return ids.length;
}

export function moveEntry(id, toIndex) {
    const list = getFallbackList();
    const from = list.findIndex((entry) => entry.id === id);
    if (from === -1) return false;
    const [moved] = list.splice(from, 1);
    const target = Math.max(0, Math.min(list.length, Number(toIndex) || 0));
    list.splice(target, 0, moved);
    saveFallbackList(list);
    logDebugEvent("setting", `Fallback list: ${describeEntry(moved.model, connectionName(moved.connectionId))} moved to entry ${target + 1}.`);
    notifyFallbackChange();
    return true;
}

// --- Per-task picks ---

// A task's own pick: the id of the entry it tries first, or "" for none. A
// renamed task's pick may still sit under its old key (formerTaskKeys.js).
export function getTaskPick(taskKey) {
    ensureMigrated();
    const pick = readUnderTaskKey(readJsonSetting(TASK_PICKS_KEY, {}), taskKey);
    return typeof pick === "string" ? pick : "";
}

export function setTaskPick(taskKey, entryId) {
    ensureMigrated();
    const picks = { ...readJsonSetting(TASK_PICKS_KEY, {}) };
    if (entryId) picks[taskKey] = entryId;
    else delete picks[taskKey];
    // Moved to the new key, so clearing the pick cannot bring the old one back.
    if (FORMER_TASK_KEYS[taskKey]) delete picks[FORMER_TASK_KEYS[taskKey]];
    writeJsonSetting(TASK_PICKS_KEY, picks);
    const task = AI_TASK_ROUTING.find((entry) => entry.key === taskKey)?.label || taskKey;
    const entry = getResolvedFallbackList().find((candidate) => candidate.id === entryId);
    logDebugEvent("setting", `${task} ${entry ? `tries ${entry.label} first` : "uses the Fallback list from the top"}.`);
    notifyFallbackChange();
}

// Resolve the effective starting entry for a task without mutating the player's
// stored Fallback list. A task in INHERITED_TASK_PICKS with no dedicated choice
// starts at its related task's pick (Political World verification at
// generation's, a group chat at Leader chat's, the Advisor Report at the stat
// sheet's); a dedicated pick still wins.
// All other tasks keep Beta's ordinary Fallback-list behavior.
export function resolveTaskFallbackEntries(taskKey, sourceEntries = null) {
    const key = String(taskKey ?? "").trim();
    const entries = Array.isArray(sourceEntries) ? [...sourceEntries] : getResolvedFallbackList();
    if (!key || entries.length === 0) return { entries, preferredEntryId: "", implicit: false };

    const explicitPick = getTaskPick(key);
    if (explicitPick && entries.some((entry) => entry.id === explicitPick)) {
        return { entries, preferredEntryId: explicitPick, implicit: false };
    }

    const inheritedFrom = Object.hasOwn(INHERITED_TASK_PICKS, key) ? INHERITED_TASK_PICKS[key] : "";
    if (inheritedFrom) {
        const inheritedPick = getTaskPick(inheritedFrom);
        if (inheritedPick && entries.some((entry) => entry.id === inheritedPick)) {
            return { entries, preferredEntryId: inheritedPick, implicit: true };
        }
    }

    return { entries, preferredEntryId: "", implicit: false };
}

// Whether a task's call will start on a coding agent: the first entry it
// would try (its own pick, else the list from the top) that is not Spent,
// Unusable or busy is a Harness entry. A task that does builds its prompt
// without the lookup functions, which a coding agent cannot take
// (gameplay.js lookupFunctionsEnabled). With no task, the list's top decides.
export function taskStartsOnHarness(taskKey = "", at = Date.now()) {
    try {
        const { entries, preferredEntryId } = resolveTaskFallbackEntries(taskKey);
        const pick = entries.find((entry) => entry.id === preferredEntryId);
        const ordered = pick ? [pick, ...entries.filter((entry) => entry !== pick)] : entries;
        const first = ordered.find((entry) => !["spent", "unusable", "busy"].includes(entryStatus(fallbackStateStore.get(entry.id), at).status)) ?? ordered[0];
        return first?.provider === HARNESS_PROVIDER;
    } catch {
        return false;
    }
}

// --- When an entry is Rate limited ---

// One setting for the whole list. "next" (the default) hands the call to the
// backup at once — a per-minute limit is usually over by the next call, which
// starts at the top again (fallbackRunner.js). "wait" retries the same entry as
// the game always did, protecting the backups' daily allowance.
export function getRateLimitPolicy() {
    return typeof localStorage !== "undefined" && localStorage.getItem(RATE_LIMIT_POLICY_KEY) === "wait" ? "wait" : "next";
}

export function setRateLimitPolicy(policy) {
    const next = policy === "wait" ? "wait" : "next";
    localStorage.setItem(RATE_LIMIT_POLICY_KEY, next);
    logDebugEvent("setting", `When a model is rate limited: ${next === "next" ? "try the next one" : "wait"}.`);
    notifyFallbackChange();
}

// How many times one model is asked before it is given up on, while its server
// says it is busy or rate limiting it. With a backup to hand the call to, a
// busy model is not asked again at all (providerErrors.js shouldRetryProviderFailure).
export const PROVIDER_TRIES_CHOICES = Object.freeze([1, 2, 3, 5, 8, 12]);
export const PROVIDER_TRIES_DEFAULT = 3;
const PROVIDER_TRIES_KEY = "ai_provider_tries";

export function getProviderTries() {
    const stored = typeof localStorage === "undefined" ? NaN : Number(localStorage.getItem(PROVIDER_TRIES_KEY));
    return PROVIDER_TRIES_CHOICES.includes(stored) ? stored : PROVIDER_TRIES_DEFAULT;
}

export function setProviderTries(value) {
    const next = PROVIDER_TRIES_CHOICES.includes(Number(value)) ? Number(value) : PROVIDER_TRIES_DEFAULT;
    localStorage.setItem(PROVIDER_TRIES_KEY, String(next));
    logDebugEvent("setting", `Times a busy model is asked: ${next}.`);
    notifyFallbackChange();
}

// --- Recent models ---
//
// The last ten models each provider actually ran with, newest first, offered
// as suggestions under the model fields. Recorded by resolveModel (main.jsx),
// so discovered and task-routed models count too, not only typed ones.

const RECENT_MODELS_LIMIT = 10;

function recentModelsKey(provider) {
    return `ai_recent_models_${normalizeProvider(provider)}`;
}

export function getRecentModels(provider) {
    if (typeof localStorage === "undefined") return [];
    try {
        const stored = localStorage.getItem(recentModelsKey(provider));
        const parsed = stored ? JSON.parse(stored) : [];
        return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === "string" && entry) : [];
    } catch {
        return [];
    }
}

export function saveRecentModel(provider, model) {
    const name = String(model ?? "").trim();
    if (!name || typeof localStorage === "undefined") return;
    const current = getRecentModels(provider);
    // The common case — the same model as last call — costs no write at all.
    if (current[0] === name) return;
    const next = [name, ...current.filter((entry) => entry !== name)].slice(0, RECENT_MODELS_LIMIT);
    try {
        localStorage.setItem(recentModelsKey(provider), JSON.stringify(next));
    } catch {
        // Storage full or unavailable: suggestions are a convenience, not state.
    }
}
