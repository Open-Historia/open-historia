/*! Open Historia — any coding agent that speaks the Agent Client Protocol © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// ACP (agentclientprotocol.com): JSON-RPC 2.0, one message per line, over
// the agent's stdio. It is how T3 Code reaches Gemini CLI, Antigravity,
// Cursor, Copilot and every other agent in the ACP registry, and how the
// game reaches them too (docs/adr/0009-coding-agents-answer-as-providers.md).
//
// One agent process serves every call while the game is using it, closed
// after a quiet spell. Each call is a session of its own (`session/new`), in
// an empty folder of its own, with no MCP server; it is deleted afterwards
// where the agent can delete sessions. The client offers the agent nothing:
// no file reading or writing, no terminal. Every permission it asks for is
// refused ("cancelled"), and an agent that starts a tool call anyway has its
// turn cancelled and the call fails: the game's calls use no tools.
//
// ACP has no system prompt, so the game's goes first in the one text block
// the turn sends. Both ACP v1 and the v2 preview are spoken: the initialize
// answer's shape says which (as T3 Code's effect-acp reads it).
import { createRpcPeer } from "../jsonLines.js";
import { HarnessError, createStderrTail } from "../errors.js";
import { killProcessTree, startProcess as defaultStart } from "../spawnCommand.js";
import { makeWorkdir as defaultMakeWorkdir, removeWorkdir as defaultRemoveWorkdir } from "../workdir.js";

export const ACP_CLIENT_CAPABILITIES = Object.freeze({
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
});

// The words the turn opens with, before the game's own system prompt: what
// T3 Code tells Antigravity when it uses it for text alone.
export const ACP_NO_TOOLS_LINE = "Use only the input below. Do not use tools, read or write files, run commands, or ask questions. Answer exactly as the instructions below ask.";

export const acpPromptText = (system, prompt) => [ACP_NO_TOOLS_LINE, String(system || "").trim(), String(prompt || "").trim()]
  .filter(Boolean)
  .join("\n\n");

export const acpInitializeParams = ({ clientVersion = "1" } = {}) => ({
  protocolVersion: 2,
  clientCapabilities: ACP_CLIENT_CAPABILITIES,
  capabilities: ACP_CLIENT_CAPABILITIES,
  clientInfo: { name: "open-historia", version: clientVersion },
  info: { name: "open-historia", version: clientVersion },
});

const isV2Initialize = (result) => Boolean(result && typeof result === "object" && "info" in result);

// The choices of a select config option, groups flattened.
const flattenChoices = (options) => (Array.isArray(options) ? options : []).flatMap((choice) => (
  Array.isArray(choice?.options) ? flattenChoices(choice.options) : [choice]
)).filter((choice) => choice && (choice.value != null || choice.id != null));

const choiceValue = (choice) => String(choice.value ?? choice.id ?? "");

export const configOptionOf = (configOptions, categories) => (Array.isArray(configOptions) ? configOptions : [])
  .find((option) => categories.includes(option?.category) && (option?.type === "select" || Array.isArray(option?.options)));

// The models and efforts a session offers: its config options, else the
// older `models` field.
export const acpSessionChoices = (session) => {
  const modelOption = configOptionOf(session?.configOptions, ["model"]);
  const effortOption = configOptionOf(session?.configOptions, ["thought_level", "thinking"]);
  const models = modelOption
    ? flattenChoices(modelOption.options).map((choice) => ({ id: choiceValue(choice), label: String(choice.name || choice.label || choiceValue(choice)) }))
    : (Array.isArray(session?.models?.availableModels) ? session.models.availableModels : [])
      .map((model) => ({ id: String(model.modelId || ""), label: String(model.name || model.modelId || "") }));
  const efforts = effortOption ? flattenChoices(effortOption.options).map(choiceValue) : [];
  const current = modelOption ? String(modelOption.currentValue ?? "") : String(session?.models?.currentModelId ?? "");
  return {
    models: models.filter((model) => model.id).map((model) => ({ ...model, isDefault: model.id === current, efforts })),
    modelOptionId: modelOption ? String(modelOption.id) : "",
    effortOptionId: effortOption ? String(effortOption.id) : "",
  };
};

// What the session/update says, as the driver needs it.
export const readSessionUpdate = (update) => {
  const kind = update?.sessionUpdate;
  if (kind === "agent_message_chunk" && update.content?.type === "text") return { text: String(update.content.text ?? "") };
  if (kind === "agent_message" && Array.isArray(update.content)) {
    return { whole: update.content.map((block) => (block?.type === "text" ? String(block.text ?? "") : "")).join("") };
  }
  if (kind === "agent_thought_chunk" || kind === "agent_thought") return { reasoning: true };
  if (kind === "tool_call" || kind === "tool_call_update") return { tool: true };
  if (kind === "state_update" && update.state === "idle") return { idle: { stopReason: update.stopReason ?? "end_turn", error: update.error ?? null } };
  return {};
};

// A refused request, by the protocol's own code.
export const acpFailure = (error, label) => {
  const message = String(error?.message || `${label} could not answer.`);
  if (error?.code === -32000) return new HarnessError("signedOut", `${label} needs you to sign in. ${message}`);
  return new HarnessError("failed", message);
};

const IDLE_MS = 2 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 60 * 1000;

// `agent`: { label, args } of the registry entry (registry.js).
export const createAcpDriver = ({
  startProcess = defaultStart,
  makeWorkdir = defaultMakeWorkdir,
  removeWorkdir = defaultRemoveWorkdir,
  idleMs = IDLE_MS,
  clientVersion = "1",
  env = process.env,
} = {}) => {
  const agents = new Map(); // key -> process

  const keyOf = (executable, args) => `${executable}\n${args.join("\n")}`;

  const open = (executable, agent) => {
    const args = Array.isArray(agent.args) ? [...agent.args] : [];
    const key = keyOf(executable, args);
    const known = agents.get(key);
    if (known && !known.peer.closed) return known.ready.then(() => known);
    const home = makeWorkdir();
    const child = startProcess(executable, args, { cwd: home, env: { ...env, ...(agent.env ?? {}) } });
    const stderr = createStderrTail();
    child.stderr?.setEncoding?.("utf8");
    child.stderr?.on("data", (chunk) => stderr.push(chunk));
    const sessions = new Map(); // sessionId -> listener
    const proc = { child, home, stderr, sessions, peer: null, ready: null, init: null, idle: null, active: 0 };
    proc.peer = createRpcPeer({
      input: child.stdin,
      output: child.stdout,
      jsonrpc: true,
      onNotification: (method, params) => {
        if (method === "session/update" && params?.sessionId && sessions.has(params.sessionId)) sessions.get(params.sessionId)(params.update);
      },
      // Nothing is ever allowed: permissions refused, files and terminals absent.
      onRequest: async (method, params) => {
        if (method === "session/request_permission") {
          const listener = sessions.get(params?.sessionId);
          listener?.({ sessionUpdate: "__permission" });
          return { outcome: { outcome: "cancelled" } };
        }
        if (method === "elicitation/create") return { action: "cancel" };
        throw Object.assign(new Error("Not available."), { code: -32601 });
      },
      onClose: () => {
        agents.delete(key);
        const failure = new HarnessError("failed", stderr.text() || `${agent.label} stopped.`);
        for (const listener of sessions.values()) listener({ sessionUpdate: "__closed", error: failure });
        removeWorkdir(home);
      },
    });
    child.on("error", (error) => {
      proc.peer.close(new HarnessError("notInstalled", `${agent.label} could not be started: ${error.message}`));
      agents.delete(key);
      removeWorkdir(home);
    });
    proc.ready = (async () => {
      const result = await proc.peer.request("initialize", acpInitializeParams({ clientVersion }), { timeoutMs: REQUEST_TIMEOUT_MS });
      proc.init = { ...result, generation: isV2Initialize(result) ? 2 : 1 };
    })();
    proc.ready.catch(() => { killProcessTree(child); agents.delete(key); });
    agents.set(key, proc);
    return proc.ready.then(() => proc);
  };

  const holdOpen = (proc) => {
    proc.active += 1;
    if (proc.idle) clearTimeout(proc.idle);
    proc.idle = null;
  };
  const letGo = (key, proc) => {
    proc.active -= 1;
    if (proc.active > 0) return;
    proc.idle = setTimeout(() => {
      if (proc.active > 0) return;
      agents.delete(key);
      proc.peer.close();
      killProcessTree(proc.child);
      removeWorkdir(proc.home);
    }, idleMs);
    proc.idle.unref?.();
  };

  const newSession = async (proc, cwd, label) => {
    try {
      return await proc.peer.request("session/new", { cwd, mcpServers: [] }, { timeoutMs: REQUEST_TIMEOUT_MS });
    } catch (error) {
      throw acpFailure(error, label);
    }
  };

  const dropSession = (proc, sessionId) => {
    const capabilities = proc.init?.agentCapabilities?.sessionCapabilities ?? proc.init?.capabilities?.session ?? {};
    if (capabilities?.delete) void proc.peer.request("session/delete", { sessionId }, { timeoutMs: 5000 }).catch(() => {});
    else if (capabilities?.close) void proc.peer.request("session/close", { sessionId }, { timeoutMs: 5000 }).catch(() => {});
  };

  const setOption = (proc, sessionId, configId, value) => proc.peer.request("session/set_config_option", {
    sessionId, configId, value, ...(proc.init?.generation === 2 ? { type: "id" } : {}),
  }, { timeoutMs: REQUEST_TIMEOUT_MS });

  return {
    id: "acp",

    // Whether a session can start (signed in), the agent's version and the
    // models it offers. The probe's session sends no prompt.
    async probe({ executable, agent }) {
      const args = Array.isArray(agent.args) ? agent.args : [];
      const key = keyOf(executable, args);
      const proc = await open(executable, agent);
      holdOpen(proc);
      const cwd = makeWorkdir();
      try {
        const info = proc.init?.agentInfo ?? proc.init?.info ?? {};
        let session;
        try {
          session = await newSession(proc, cwd, agent.label);
        } catch (error) {
          if (error.kind === "signedOut") return { auth: "signedOut", version: String(info.version || ""), models: [], detail: error.message };
          throw error;
        }
        if (session?.sessionId) dropSession(proc, session.sessionId);
        return { auth: "signedIn", version: String(info.version || ""), models: acpSessionChoices(session).models };
      } finally {
        removeWorkdir(cwd);
        letGo(key, proc);
      }
    },

    // Sign-in the agent runs itself (a browser opens): the first of its
    // methods that needs nothing from the game.
    async signIn({ executable, agent }) {
      const args = Array.isArray(agent.args) ? agent.args : [];
      const key = keyOf(executable, args);
      const proc = await open(executable, agent);
      holdOpen(proc);
      try {
        const methods = Array.isArray(proc.init?.authMethods) ? proc.init.authMethods : [];
        const method = methods.find((entry) => !entry?.type || entry.type === "agent");
        if (!method) return { started: false };
        const methodId = String(method.id ?? method.methodId ?? "");
        await proc.peer.request(proc.init.generation === 2 ? "auth/login" : "authenticate", { methodId }, { timeoutMs: 5 * 60 * 1000 });
        return { started: true, method: String(method.name || methodId) };
      } finally {
        letGo(key, proc);
      }
    },

    async run({ executable, agent, model = "", effort = "", system = "", prompt = "", signal, onEvent = () => {} }) {
      if (signal?.aborted) throw new HarnessError("interrupted", "Cancelled.");
      const args = Array.isArray(agent.args) ? agent.args : [];
      const key = keyOf(executable, args);
      const proc = await open(executable, agent);
      holdOpen(proc);
      const cwd = makeWorkdir();
      let sessionId = "";
      let onAbort = null;
      try {
        const session = await newSession(proc, cwd, agent.label);
        sessionId = String(session?.sessionId || "");
        if (!sessionId) throw new HarnessError("failed", `${agent.label} did not start a session.`);
        const choices = acpSessionChoices(session);
        if (model) {
          if (choices.modelOptionId) await setOption(proc, sessionId, choices.modelOptionId, model);
          else if (session?.models) await proc.peer.request("session/set_model", { sessionId, modelId: model }, { timeoutMs: REQUEST_TIMEOUT_MS });
        }
        if (effort && choices.effortOptionId) await setOption(proc, sessionId, choices.effortOptionId, effort);
        onEvent({ type: "session.started", model });

        let text = "";
        let cancelled = false;
        let refused = null;
        const cancel = () => {
          if (cancelled) return;
          cancelled = true;
          proc.peer.notify("session/cancel", { sessionId });
        };
        const idle = new Promise((resolve, reject) => {
          proc.sessions.set(sessionId, (update) => {
            if (update?.sessionUpdate === "__closed") {
              reject(update.error);
              return;
            }
            if (update?.sessionUpdate === "__permission") {
              refused ??= new HarnessError("failed", `${agent.label} asked for permission to use a tool, which the game never gives. Its turn was cancelled.`);
              cancel();
              return;
            }
            const read = readSessionUpdate(update);
            if (read.text) {
              text += read.text;
              onEvent({ type: "content.delta", kind: "text", delta: read.text });
            } else if (read.whole != null) {
              if (read.whole.length > text.length) text = read.whole;
            } else if (read.reasoning) {
              onEvent({ type: "content.delta", kind: "reasoning", delta: "" });
            } else if (read.tool) {
              refused ??= new HarnessError("failed", `${agent.label} started using a tool, which the game does not allow. Its turn was cancelled.`);
              cancel();
            } else if (read.idle) {
              resolve(read.idle);
            }
          });
        });
        idle.catch(() => {});
        if (signal) {
          onAbort = cancel;
          if (signal.aborted) onAbort();
          else signal.addEventListener("abort", onAbort, { once: true });
        }
        const prompted = proc.peer.request("session/prompt", { sessionId, prompt: [{ type: "text", text: acpPromptText(system, prompt) }] })
          .catch((error) => { throw acpFailure(error, agent.label); });
        // v1 ends the turn with the prompt's answer; v2 with an idle state update.
        const ended = proc.init?.generation === 2
          ? await Promise.race([idle, prompted.then(() => idle)])
          : await Promise.race([prompted, idle.then((state) => state)]);
        const stopReason = String(ended?.stopReason || "end_turn");
        if (refused) throw refused;
        if (stopReason === "cancelled" || (signal?.aborted && cancelled)) throw new HarnessError("interrupted", "Cancelled.");
        if (ended?.error) throw acpFailure(ended.error, agent.label);
        if (stopReason === "refusal") throw new HarnessError("failed", `${agent.label} refused to answer.`);
        onEvent({ type: "turn.completed", text, stopReason });
        return { text, stopReason };
      } finally {
        if (onAbort) signal?.removeEventListener("abort", onAbort);
        if (sessionId) {
          proc.sessions.delete(sessionId);
          dropSession(proc, sessionId);
        }
        removeWorkdir(cwd);
        letGo(key, proc);
      }
    },

    shutdown() {
      for (const [key, proc] of agents) {
        agents.delete(key);
        if (proc.idle) clearTimeout(proc.idle);
        proc.peer.close();
        killProcessTree(proc.child);
        removeWorkdir(proc.home);
      }
    },
  };
};
