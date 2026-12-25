/*! Open Historia — a Fallback entry answered by the player's own coding agent © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A call that reaches a Harness entry of the Fallback list
// (docs/adr/0009-coding-agents-answer-as-providers.md): the local server runs
// the coding agent the player has installed and signed in to (Claude Code,
// Codex, OpenCode, or an agent that speaks ACP) for this one call, as one
// turn, and streams its answer back. Nothing waits on the player: the call is
// made and answered like any API provider's, one request.
//
// The game's tool cannot be handed to the agent, so the function's shape is
// spelled out as the answer format (schemaOutline.js), as for an endpoint
// answering in JSON text, and the answer comes back as text for the task's
// salvage and validation. A chat's reply streams to `onChunk`; a task's
// answer streams to `onToolStream`, so a watched time skip shows its events as
// they are written.
import { buildAnswerFormatBlock } from "./schemaOutline.js";
import { HARNESS_PROVIDER, getConnections, settleFormerAgentConnections } from "./providerConfig.js";

export const HARNESS_ROUTE = "/api/harness";
// Sent with every request: a page on another site cannot send it (server/harness/routes.js).
export const HARNESS_HEADERS = Object.freeze({ "X-Open-Historia-Harness": "1" });

const historyText = (history) => (Array.isArray(history) ? history : [])
    .map((turn) => {
        const text = (Array.isArray(turn?.parts) ? turn.parts : []).map((part) => String(part?.text ?? "")).filter(Boolean).join("\n");
        if (!text) return "";
        return turn?.role === "model" || turn?.role === "assistant" ? `## Your earlier answer\n\n${text}` : text;
    })
    .filter(Boolean)
    .join("\n\n");

// The system prompt as the agent's system prompt (where its protocol has
// one; the server puts it first otherwise), and the conversation with the
// answer format as the turn's one message.
export const buildHarnessPrompt = (systemPrompt, history, { tool = null } = {}) => {
    const format = tool?.schema
        ? buildAnswerFormatBlock(tool.schema, { first: Object.keys(tool.schema?.properties ?? {})[0] || "" })
        : "";
    return {
        system: String(systemPrompt ?? ""),
        prompt: [historyText(history), format].filter(Boolean).join("\n\n"),
    };
};

// What a failure the server names does to the entry (fallbackRunner.js marks):
// not installed or signed out, the entry cannot answer until the player acts;
// the plan's allowance used up, it is Spent; a request too big, too big; the
// rest pass the call on for a minute.
export const harnessFailureOf = (failure) => {
    const reason = String(failure?.message || "the coding agent failed");
    switch (failure?.kind) {
    case "notInstalled":
    case "signedOut":
        return { kind: "unusable", reason };
    case "usageLimit":
        return { kind: "spent", reason };
    case "rateLimited":
        return { kind: "rateLimited", reason };
    case "tooBig":
        return { kind: "tooBig", reason };
    default:
        return { kind: "busy", reason: "busy" };
    }
};

const failureError = (failure, label) => Object.assign(
    new Error(`${label}: ${String(failure?.message || "the coding agent failed.")}`),
    { providerFailure: harnessFailureOf(failure), harnessFailure: failure?.kind || "failed" },
);

const abortError = (signal) => signal?.reason ?? new DOMException("Aborted", "AbortError");

// Reads the server's newline-delimited events as they arrive.
async function* readEvents(response) {
    const reader = response.body?.getReader?.();
    if (!reader) {
        for (const line of String(await response.text()).split("\n")) {
            if (line.trim()) yield JSON.parse(line);
        }
        return;
    }
    const decoder = new TextDecoder();
    let pending = "";
    for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        let at;
        while ((at = pending.indexOf("\n")) >= 0) {
            const line = pending.slice(0, at);
            pending = pending.slice(at + 1);
            if (line.trim()) yield JSON.parse(line);
        }
    }
    pending += decoder.decode();
    if (pending.trim()) yield JSON.parse(pending);
}

// One turn on the server: { text }. `onDelta(delta, full)` hears the answer
// as it is written; `onLife()` every sign the agent is working.
export async function runHarnessTurn({ harness, model = "", effort = "", system = "", prompt = "", signal, onDelta, onLife, label = "Coding agent", send = (...args) => globalThis.fetch(...args) }) {
    if (signal?.aborted) throw abortError(signal);
    let response;
    try {
        response = await send(`${HARNESS_ROUTE}/turns`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...HARNESS_HEADERS },
            body: JSON.stringify({ harness, model, effort, system, prompt }),
            signal,
        });
    } catch (error) {
        if (signal?.aborted || error?.name === "AbortError") throw abortError(signal);
        throw failureError({ kind: "notInstalled", message: "The game's local server could not be reached." }, label);
    }
    if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw failureError(typeof body?.error === "object" ? body.error : { kind: "failed", message: String(body?.error || `The local server answered ${response.status}.`) }, label);
    }
    let text = "";
    try {
        for await (const event of readEvents(response)) {
            if (event?.type === "content.delta") {
                onLife?.();
                if (event.kind === "text" && typeof event.delta === "string" && event.delta) {
                    text += event.delta;
                    onDelta?.(event.delta, text);
                }
            } else if (event?.type === "session.started") {
                onLife?.();
            } else if (event?.type === "turn.completed") {
                const whole = String(event.text ?? "");
                return { text: whole.length >= text.length ? whole : text, usage: event.usage ?? null };
            } else if (event?.type === "turn.failed") {
                if (event.error?.kind === "interrupted" && signal?.aborted) throw abortError(signal);
                throw failureError(event.error, label);
            }
        }
    } catch (error) {
        if (signal?.aborted) throw abortError(signal);
        throw error;
    }
    if (signal?.aborted) throw abortError(signal);
    throw failureError({ kind: "failed", message: "The coding agent's answer ended before it finished." }, label);
}

// The provider path main.jsx dispatches a Harness entry to. A task's answer
// is { rawText, toolInput: null }; a chat's is its text.
export async function callHarness(systemPrompt, history, opts = {}) {
    const { signal, tool, entrySettings = {}, onChunk, onToolStream, onActivity, onSend, onReceived, onRequest } = opts;
    const { system, prompt } = buildHarnessPrompt(systemPrompt, history, { tool });
    const label = String(entrySettings.label || "Coding agent");
    if (!entrySettings.harness) {
        throw failureError({ kind: "notInstalled", message: "This entry names no coding agent. Choose one under Settings, AI." }, label);
    }
    onSend?.();
    try {
        const { text } = await runHarnessTurn({
            harness: entrySettings.harness,
            model: entrySettings.model || "",
            effort: entrySettings.effort || "",
            system,
            prompt,
            signal,
            label,
            onLife: () => onActivity?.(),
            onDelta: (delta, full) => {
                if (tool?.name && typeof onToolStream === "function") onToolStream({ name: tool.name, json: full });
                else if (!tool && typeof onChunk === "function") onChunk(delta, full);
            },
        });
        // One request of the player's plan, as one response of an API is.
        onRequest?.(200);
        onReceived?.({ answerChars: text.length });
        if (tool) return { rawText: text, toolInput: null };
        if (!text.trim()) throw failureError({ kind: "failed", message: "The coding agent answered with nothing." }, label);
        return text;
    } catch (error) {
        // A turn that ran and failed was still a request; one never started was not.
        if (error?.harnessFailure && !["notInstalled", "signedOut"].includes(error.harnessFailure)) onRequest?.(error.harnessFailure === "rateLimited" ? 429 : 500);
        throw error;
    }
}

// Settings: every coding agent the server knows, with its status and models.
export const readHarnessProviders = async ({ refresh = false, send = (...args) => globalThis.fetch(...args) } = {}) => {
    const response = await send(`${HARNESS_ROUTE}/providers${refresh ? "?refresh=1" : ""}`, { headers: HARNESS_HEADERS });
    if (!response.ok) throw new Error("The coding agents can only be checked by the desktop app.");
    const body = await response.json();
    return Array.isArray(body?.providers) ? body.providers : [];
};

export const refreshHarnessProvider = async (id, { send = (...args) => globalThis.fetch(...args) } = {}) => {
    const response = await send(`${HARNESS_ROUTE}/providers/${encodeURIComponent(id)}/refresh`, { method: "POST", headers: HARNESS_HEADERS });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(String(body?.error?.message || body?.error || "The check failed."));
    return body.provider;
};

export const signInHarnessProvider = async (id, { send = (...args) => globalThis.fetch(...args) } = {}) => {
    const response = await send(`${HARNESS_ROUTE}/providers/${encodeURIComponent(id)}/sign-in`, { method: "POST", headers: HARNESS_HEADERS });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(String(body?.error?.message || body?.error || "Sign-in could not be started."));
    return body;
};

export const openHarnessCustomFile = async ({ send = (...args) => globalThis.fetch(...args) } = {}) => {
    const response = await send(`${HARNESS_ROUTE}/custom/open`, { method: "POST", headers: HARNESS_HEADERS });
    return response.ok;
};

// The old Agent entry's second half of its migration (providerConfig.js
// convertFormerAgentConnections): once the local server says which coding
// agents are installed, it becomes the first of them, or goes. Without a local
// server (the website, the Android app) none can be, so it goes at once. A
// server that does not answer is asked again at the next start.
export async function settleFormerAgentEntries({ localServer = true, read = readHarnessProviders } = {}) {
    if (!getConnections().some((connection) => connection.provider === HARNESS_PROVIDER && connection.migratedFromAgent === true)) return null;
    let found = [];
    if (localServer) {
        try {
            found = (await read()).filter((provider) => provider.installed && provider.id !== "custom");
        } catch {
            return null;
        }
    }
    return settleFormerAgentConnections(found.map((provider) => provider.id), Object.fromEntries(found.map((provider) => [provider.id, provider.label])));
}
