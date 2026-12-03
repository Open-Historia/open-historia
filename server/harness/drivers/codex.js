/*! Open Historia — Codex through its app-server © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// OpenAI's Codex CLI, driven over `codex app-server`: JSON-RPC on stdio,
// newline-delimited, without the `jsonrpc` field (the protocol T3 Code's
// CodexAdapterV2 and effect-codex-app-server speak, MIT).
//
// One app-server process serves every call while the game is using it and is
// closed after a quiet spell. Each call is a thread of its own, ephemeral
// (never written to Codex's history), started in an empty folder with a
// read-only sandbox, no approvals ever granted, MCP servers, connectors,
// plugins, apps and hooks switched off, and the game's system prompt as the
// thread's base instructions in place of Codex's own. Its one turn streams the
// agent message's deltas; Cancel interrupts the turn.
import { createRpcPeer } from "../jsonLines.js";
import { HarnessError, createStderrTail } from "../errors.js";
import { killProcessTree, startProcess as defaultStart } from "../spawnCommand.js";
import { makeWorkdir as defaultMakeWorkdir, removeWorkdir as defaultRemoveWorkdir } from "../workdir.js";

export const CODEX_APP_SERVER_ARGS = Object.freeze(["app-server", "-c", "thread_unload_delay_secs=0"]);

// The thread's `config`: what is switched off, by Codex's own config keys
// (T3 Code's CodexTextGeneration switches off the same set for `codex exec`).
export const codexThreadConfig = ({ effort = "", mcpServers = [] } = {}) => ({
  "features.connectors": false,
  "features.plugins": false,
  "features.apps": false,
  "features.hooks": false,
  "features.codex_hooks": false,
  ...Object.fromEntries((Array.isArray(mcpServers) ? mcpServers : [])
    .filter((name) => /^[A-Za-z0-9_-]+$/.test(String(name)))
    .map((name) => [`mcp_servers.${name}.enabled`, false])),
  ...(effort ? { model_reasoning_effort: effort } : {}),
});

export const codexThreadStartParams = ({ cwd, model = "", effort = "", system = "", mcpServers = [] }) => ({
  cwd,
  ...(model ? { model } : {}),
  ephemeral: true,
  sandbox: "read-only",
  approvalPolicy: "never",
  baseInstructions: String(system || "Answer the user's request exactly as it asks."),
  config: codexThreadConfig({ effort, mcpServers }),
});

export const codexTurnStartParams = ({ threadId, prompt, effort = "" }) => ({
  threadId,
  input: [{ type: "text", text: String(prompt ?? "") }],
  ...(effort ? { effort } : {}),
});

// Every request Codex may make of the client is refused: nothing it asks to
// run, change or reach is ever allowed.
export const declineCodexRequest = (method) => {
  switch (method) {
  case "item/commandExecution/requestApproval":
  case "item/fileChange/requestApproval":
    return { decision: "cancel" };
  case "item/permissions/requestApproval":
    return { permissions: {}, scope: "turn" };
  case "execCommandApproval":
  case "applyPatchApproval":
    return { decision: "abort" };
  case "mcpServer/elicitation/request":
    return { action: "cancel" };
  case "item/tool/requestUserInput":
    return { answers: {} };
  case "item/tool/call":
    return { contentItems: [], success: false };
  default:
    throw Object.assign(new Error("Method not found"), { code: -32601 });
  }
};

const errorCode = (info) => {
  if (typeof info === "string") return info;
  if (info && typeof info === "object") return Object.keys(info)[0] ?? "";
  return "";
};

const httpStatusOf = (info) => {
  const detail = info && typeof info === "object" ? Object.values(info)[0] : null;
  return detail && typeof detail === "object" && Number.isInteger(detail.httpStatusCode) ? detail.httpStatusCode : null;
};

// A turn's failure by Codex's own error code.
export const codexFailure = (error) => {
  const info = error?.codexErrorInfo;
  const code = errorCode(info);
  const status = httpStatusOf(info);
  const message = String(error?.message || "Codex could not answer.");
  if (code === "usageLimitExceeded") return new HarnessError("usageLimit", message);
  if (code === "rateLimitExceeded" || status === 429) return new HarnessError("rateLimited", message);
  if (code === "unauthorized" || status === 401) return new HarnessError("signedOut", message);
  if (code === "contextWindowExceeded") return new HarnessError("tooBig", message);
  if (code === "serverOverloaded" || status === 503) return new HarnessError("busy", message);
  return new HarnessError("failed", message);
};

const IDLE_MS = 2 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 60 * 1000;

export const createCodexDriver = ({
  startProcess = defaultStart,
  makeWorkdir = defaultMakeWorkdir,
  removeWorkdir = defaultRemoveWorkdir,
  idleMs = IDLE_MS,
  clientVersion = "1",
  env = process.env,
} = {}) => {
  // One app-server per program path.
  const servers = new Map();

  const open = (executable) => {
    const known = servers.get(executable);
    if (known && !known.peer.closed) return known.ready.then(() => known);
    const home = makeWorkdir();
    const child = startProcess(executable, [...CODEX_APP_SERVER_ARGS], { cwd: home, env });
    const stderr = createStderrTail();
    child.stderr?.setEncoding?.("utf8");
    child.stderr?.on("data", (chunk) => stderr.push(chunk));
    const turns = new Map(); // threadId -> listener
    const server = { child, home, stderr, turns, peer: null, ready: null, idle: null, active: 0 };
    server.peer = createRpcPeer({
      input: child.stdin,
      output: child.stdout,
      jsonrpc: false,
      onNotification: (method, params) => {
        const threadId = params?.threadId ?? params?.thread?.id ?? params?.turn?.threadId;
        if (threadId && turns.has(threadId)) turns.get(threadId)(method, params);
      },
      onRequest: async (method) => declineCodexRequest(method),
      onClose: () => {
        servers.delete(executable);
        const failure = new HarnessError("failed", stderr.text() || "Codex stopped.");
        for (const listener of turns.values()) listener("__closed", { error: failure });
        removeWorkdir(home);
      },
    });
    child.on("error", (error) => {
      server.peer.close(new HarnessError("notInstalled", `Codex could not be started: ${error.message}`));
      servers.delete(executable);
      removeWorkdir(home);
    });
    server.ready = (async () => {
      await server.peer.request("initialize", {
        clientInfo: { name: "Open Historia", title: "Open Historia", version: clientVersion },
        capabilities: { experimentalApi: true },
      }, { timeoutMs: REQUEST_TIMEOUT_MS });
      server.peer.notify("initialized");
    })();
    server.ready.catch(() => { killProcessTree(child); servers.delete(executable); });
    servers.set(executable, server);
    return server.ready.then(() => server);
  };

  const holdOpen = (server) => {
    server.active += 1;
    if (server.idle) clearTimeout(server.idle);
    server.idle = null;
  };
  const letGo = (executable, server) => {
    server.active -= 1;
    if (server.active > 0) return;
    server.idle = setTimeout(() => {
      if (server.active > 0) return;
      servers.delete(executable);
      server.peer.close();
      killProcessTree(server.child);
      removeWorkdir(server.home);
    }, idleMs);
    server.idle.unref?.();
  };

  const listModels = async (peer) => {
    const models = [];
    let cursor = null;
    for (let page = 0; page < 10; page += 1) {
      const result = await peer.request("model/list", cursor ? { cursor } : {}, { timeoutMs: REQUEST_TIMEOUT_MS });
      for (const model of Array.isArray(result?.data) ? result.data : []) {
        if (model?.hidden) continue;
        models.push({
          id: String(model.model || model.id || ""),
          label: String(model.displayName || model.model || model.id || ""),
          isDefault: model.isDefault === true,
          efforts: (Array.isArray(model.supportedReasoningEfforts) ? model.supportedReasoningEfforts : [])
            .map((entry) => String(entry?.reasoningEffort || "")).filter(Boolean),
          defaultEffort: String(model.defaultReasoningEffort || ""),
        });
      }
      cursor = result?.nextCursor ?? null;
      if (!cursor) break;
    }
    return models.filter((model) => model.id);
  };

  return {
    id: "codex",

    // Signed in or not (account/read), and the models this account may use.
    async probe({ executable }) {
      const server = await open(executable);
      holdOpen(server);
      try {
        const account = await server.peer.request("account/read", {}, { timeoutMs: REQUEST_TIMEOUT_MS });
        const signedIn = Boolean(account?.account) || account?.requiresOpenaiAuth === false;
        const models = signedIn ? await listModels(server.peer).catch(() => []) : [];
        return {
          auth: signedIn ? "signedIn" : "signedOut",
          account: account?.account?.type === "chatgpt" ? `ChatGPT${account.account.planType ? ` (${account.account.planType})` : ""}` : account?.account?.type === "apiKey" ? "API key" : "",
          models,
        };
      } finally {
        letGo(executable, server);
      }
    },

    async run({ executable, model = "", effort = "", system = "", prompt = "", signal, onEvent = () => {}, mcpServers = [] }) {
      if (signal?.aborted) throw new HarnessError("interrupted", "Cancelled.");
      const server = await open(executable);
      holdOpen(server);
      const cwd = makeWorkdir();
      let threadId = "";
      let turnId = "";
      let text = "";
      let onAbort = null;
      try {
        const started = await server.peer.request("thread/start", codexThreadStartParams({ cwd, model, effort, system, mcpServers }), { timeoutMs: REQUEST_TIMEOUT_MS });
        threadId = String(started?.thread?.id || "");
        if (!threadId) throw new HarnessError("failed", "Codex did not start a thread.");
        onEvent({ type: "session.started", model: String(started?.model || model) });
        const finished = new Promise((resolve, reject) => {
          server.turns.set(threadId, (method, params) => {
            if (method === "item/agentMessage/delta" && typeof params?.delta === "string") {
              text += params.delta;
              onEvent({ type: "content.delta", kind: "text", delta: params.delta });
            } else if (method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta") {
              onEvent({ type: "content.delta", kind: "reasoning", delta: String(params?.delta ?? "") });
            } else if (method === "item/completed" && params?.item?.type === "agentMessage" && typeof params.item.text === "string") {
              // The whole message, for a stream that sent fewer deltas than it said.
              if (params.item.text.length > text.length) text = params.item.text;
            } else if (method === "error" && params?.willRetry !== true && params?.error) {
              reject(codexFailure(params.error));
            } else if (method === "turn/completed") {
              const turn = params?.turn ?? {};
              if (turn.status === "completed") resolve();
              else if (turn.status === "interrupted") reject(new HarnessError("interrupted", "Cancelled."));
              else reject(codexFailure(turn.error ?? { message: "Codex could not finish its answer." }));
            } else if (method === "__closed") {
              reject(params.error);
            }
          });
        });
        // An unhandled rejection before it is awaited is not lost.
        finished.catch(() => {});
        const turn = await server.peer.request("turn/start", codexTurnStartParams({ threadId, prompt, effort }), { timeoutMs: REQUEST_TIMEOUT_MS });
        turnId = String(turn?.turn?.id || "");
        if (signal) {
          onAbort = () => {
            if (turnId) void server.peer.request("turn/interrupt", { threadId, turnId }, { timeoutMs: 10000 }).catch(() => {});
          };
          if (signal.aborted) onAbort();
          else signal.addEventListener("abort", onAbort, { once: true });
        }
        await finished;
        onEvent({ type: "turn.completed", text });
        return { text };
      } finally {
        if (onAbort) signal?.removeEventListener("abort", onAbort);
        if (threadId) {
          server.turns.delete(threadId);
          void server.peer.request("thread/unsubscribe", { threadId }, { timeoutMs: 10000 }).catch(() => {});
        }
        removeWorkdir(cwd);
        letGo(executable, server);
      }
    },

    shutdown() {
      for (const [executable, server] of servers) {
        servers.delete(executable);
        if (server.idle) clearTimeout(server.idle);
        server.peer.close();
        killProcessTree(server.child);
        removeWorkdir(server.home);
      }
    },
  };
};
