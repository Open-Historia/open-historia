/*! Open Historia — Claude Code through its stream-json control protocol © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Claude Code, driven over its own stream-json protocol: `claude -p` with
// stream-json input and output, control requests on stdin (initialize,
// interrupt) and the session's messages on stdout. It is the protocol the
// Claude Agent SDK speaks to the same program (T3 Code drives Claude through
// that SDK); the SDK itself is not used, because its licence is Anthropic's
// commercial terms, which cannot ship inside an AGPL program
// (docs/adr/0009-coding-agents-answer-as-providers.md).
//
// Locked down by Claude Code's own flags: no tools at all (`--tools ""`), no
// MCP server but the none it is given (`--strict-mcp-config`), no settings
// file of the player's (`--setting-sources ""`), no hooks
// (`disableAllHooks`), no slash commands or skills, nothing that would ask
// for permission ever allowed (`--permission-mode dontAsk`,
// `--permission-prompts none`), nothing written to its history
// (`--no-session-persistence`), in an empty folder of its own.
//
// A conversation's system prompt is fixed when it starts, and one call must
// never see another's, so every call is a conversation of its own in a
// process of its own. To spare the call the program's start-up, the driver
// keeps one process started ahead for the model and effort last used (a warm
// spare, closed after a quiet spell); the call hands it its system prompt in
// the initialize request, then its prompt as the one user message. Cancel is
// the protocol's interrupt, then the process is ended.
import { createLineReader, writeLine } from "../jsonLines.js";
import { HarnessError, createStderrTail } from "../errors.js";
import { killProcessTree, startProcess as defaultStart } from "../spawnCommand.js";
import { makeWorkdir as defaultMakeWorkdir, removeWorkdir as defaultRemoveWorkdir } from "../workdir.js";

export const CLAUDE_EFFORTS = Object.freeze(["low", "medium", "high", "xhigh", "max"]);

export const claudeArgs = ({ model = "", effort = "" } = {}) => [
  "-p",
  "--input-format", "stream-json",
  "--output-format", "stream-json",
  "--verbose",
  "--include-partial-messages",
  "--tools", "",
  "--strict-mcp-config",
  "--setting-sources", "",
  "--settings", JSON.stringify({ disableAllHooks: true }),
  "--permission-mode", "dontAsk",
  "--permission-prompts", "none",
  "--no-session-persistence",
  "--disable-slash-commands",
  ...(model ? ["--model", model] : []),
  ...(effort ? ["--effort", effort] : []),
];

// Claude Code's own switches for what it would otherwise reach for by itself.
export const claudeEnv = (env = process.env) => ({
  ...env,
  ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  CLAUDE_CODE_AUTO_CONNECT_IDE: "0",
  CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
});

export const initializeRequest = (requestId, system = "") => ({
  type: "control_request",
  request_id: requestId,
  request: { subtype: "initialize", ...(system ? { systemPrompt: [String(system)] } : {}) },
});

export const userMessage = (prompt) => ({
  type: "user",
  message: { role: "user", content: [{ type: "text", text: String(prompt ?? "") }] },
  parent_tool_use_id: null,
  session_id: "",
});

// Whether the initialize response's account is signed in (as T3 Code's
// ClaudeProvider reads it).
export const claudeSignedIn = (account) => Boolean(account && (
  account.subscriptionType || account.email || account.apiKeySource
  || (account.tokenSource && account.tokenSource !== "none")
  || (account.apiProvider && account.apiProvider !== "firstParty")));

export const claudeModels = (models) => (Array.isArray(models) ? models : [])
  .filter((model) => model?.value)
  .map((model) => ({
    id: String(model.value === "default" ? "" : model.value),
    label: String(model.displayName || model.value),
    isDefault: model.value === "default",
    efforts: model.supportsEffort && Array.isArray(model.supportedEffortLevels)
      ? model.supportedEffortLevels.map(String).filter((level) => CLAUDE_EFFORTS.includes(level))
      : [],
  }));

// A failed turn by the protocol's own fields: the result's error status, or
// a rate-limit event that said the plan's limit was reached.
export const claudeFailure = (result, limit) => {
  const message = String((Array.isArray(result?.errors) && result.errors.length ? result.errors.join(" ") : "")
    || (typeof result?.result === "string" ? result.result : "") || "Claude Code could not answer.");
  if (limit?.status === "rejected") {
    const resetsAt = Number(limit.resetsAt) > 0 ? new Date(Number(limit.resetsAt) * (Number(limit.resetsAt) < 1e12 ? 1000 : 1)).toISOString() : null;
    return new HarnessError("usageLimit", message, { resetsAt });
  }
  const status = Number(result?.api_error_status);
  if (status === 401 || status === 403) return new HarnessError("signedOut", message);
  if (status === 429) return new HarnessError("rateLimited", message);
  if (status === 413) return new HarnessError("tooBig", message);
  if (status === 529 || status === 503 || status === 502) return new HarnessError("busy", message);
  return new HarnessError("failed", message);
};

const IDLE_MS = 2 * 60 * 1000;
const START_TIMEOUT_MS = 60 * 1000;

export const createClaudeDriver = ({
  startProcess = defaultStart,
  makeWorkdir = defaultMakeWorkdir,
  removeWorkdir = defaultRemoveWorkdir,
  idleMs = IDLE_MS,
  env = process.env,
  keepSpare = true,
} = {}) => {
  let spare = null; // { key, session, timer }
  let requestCounter = 0;

  // One process, one conversation. Its messages go to whoever holds it.
  const launch = (executable, { model, effort }) => {
    const cwd = makeWorkdir();
    const child = startProcess(executable, claudeArgs({ model, effort }), { cwd, env: claudeEnv(env) });
    const stderr = createStderrTail();
    child.stderr?.setEncoding?.("utf8");
    child.stderr?.on("data", (chunk) => stderr.push(chunk));
    const session = { child, cwd, stderr, listener: null, exited: false, startError: null, ended: null };
    session.ended = new Promise((resolve) => {
      child.on("exit", (code) => {
        session.exited = true;
        removeWorkdir(cwd);
        session.listener?.({ type: "__exit", code });
        resolve(code);
      });
    });
    child.on("error", (error) => {
      session.startError = error;
      session.exited = true;
      removeWorkdir(cwd);
      session.listener?.({ type: "__error", error });
    });
    createLineReader(child.stdout, { onMessage: (message) => session.listener?.(message) });
    return session;
  };

  const end = (session) => {
    if (!session || session.exited) return;
    killProcessTree(session.child);
  };

  const keyOf = (executable, model, effort) => `${executable}\n${model}\n${effort}`;

  const take = (executable, options) => {
    const key = keyOf(executable, options.model, options.effort);
    if (spare && spare.key === key && !spare.session.exited) {
      clearTimeout(spare.timer);
      const { session } = spare;
      spare = null;
      return session;
    }
    if (spare) {
      clearTimeout(spare.timer);
      end(spare.session);
      spare = null;
    }
    return launch(executable, options);
  };

  const prepareSpare = (executable, options) => {
    if (!keepSpare || spare) return;
    const session = launch(executable, options);
    const timer = setTimeout(() => {
      if (spare?.session === session) spare = null;
      end(session);
    }, idleMs);
    timer.unref?.();
    spare = { key: keyOf(executable, options.model, options.effort), session, timer };
  };

  // Sends the initialize request and waits for its answer.
  const initialize = (session, system) => new Promise((resolve, reject) => {
    const requestId = `oh-init-${++requestCounter}`;
    const timer = setTimeout(() => reject(new HarnessError("timeout", "Claude Code did not start in time.")), START_TIMEOUT_MS);
    timer.unref?.();
    session.listener = (message) => {
      if (message.type === "__error") {
        clearTimeout(timer);
        reject(new HarnessError("notInstalled", `Claude Code could not be started: ${message.error.message}`));
      } else if (message.type === "__exit") {
        clearTimeout(timer);
        reject(new HarnessError("failed", session.stderr.text() || `Claude Code stopped (exit code ${message.code}).`));
      } else if (message.type === "control_response" && message.response?.request_id === requestId) {
        clearTimeout(timer);
        if (message.response.subtype === "error") reject(new HarnessError("failed", String(message.response.error || "Claude Code refused to start.")));
        else resolve(message.response.response ?? {});
      }
    };
    if (session.startError) {
      session.listener({ type: "__error", error: session.startError });
      return;
    }
    if (session.exited) {
      session.listener({ type: "__exit", code: session.child.exitCode });
      return;
    }
    writeLine(session.child.stdin, initializeRequest(requestId, system));
  });

  return {
    id: "claude",

    // Signed in or not, and the models this account offers, from the
    // initialize answer alone: no message is sent, so no request is spent.
    async probe({ executable }) {
      const session = launch(executable, {});
      try {
        const init = await initialize(session, "");
        return {
          auth: claudeSignedIn(init.account) ? "signedIn" : "signedOut",
          account: String(init.account?.subscriptionType || (init.account?.apiKeySource ? "API key" : "")),
          version: String(init.claude_code_version || ""),
          models: claudeModels(init.models),
        };
      } finally {
        end(session);
      }
    },

    async run({ executable, model = "", effort = "", system = "", prompt = "", signal, onEvent = () => {} }) {
      if (signal?.aborted) throw new HarnessError("interrupted", "Cancelled.");
      const options = { model, effort };
      const session = take(executable, options);
      let onAbort = null;
      try {
        const init = await initialize(session, system);
        if (init.account && !claudeSignedIn(init.account)) {
          throw new HarnessError("signedOut", "Claude Code is not signed in. Sign in with `claude auth login`.");
        }
        // The next call starts warm while this one is answered.
        prepareSpare(executable, options);
        onEvent({ type: "session.started", model });
        let text = "";
        let limit = null;
        let interrupted = false;
        const finished = new Promise((resolve, reject) => {
          session.listener = (message) => {
            if (message.type === "__exit") {
              reject(interrupted
                ? new HarnessError("interrupted", "Cancelled.")
                : new HarnessError("failed", session.stderr.text() || `Claude Code stopped (exit code ${message.code}).`));
            } else if (message.type === "__error") {
              reject(new HarnessError("failed", message.error.message));
            } else if (message.type === "stream_event" && !message.parent_tool_use_id) {
              const event = message.event;
              if (event?.type === "content_block_delta" && event.delta?.type === "text_delta" && typeof event.delta.text === "string") {
                text += event.delta.text;
                onEvent({ type: "content.delta", kind: "text", delta: event.delta.text });
              } else if (event?.type === "content_block_delta" && event.delta?.type === "thinking_delta") {
                onEvent({ type: "content.delta", kind: "reasoning", delta: String(event.delta.thinking ?? "") });
              }
            } else if (message.type === "rate_limit_event") {
              limit = message.rate_limit_info ?? null;
            } else if (message.type === "result") {
              if (message.subtype === "success" && message.is_error !== true) {
                // The whole answer, for a stream that missed a piece.
                if (typeof message.result === "string" && message.result.length > text.length) text = message.result;
                resolve({ usage: message.usage ?? null });
              } else if (interrupted) {
                reject(new HarnessError("interrupted", "Cancelled."));
              } else {
                reject(claudeFailure(message, limit));
              }
            }
          };
        });
        finished.catch(() => {});
        if (signal) {
          onAbort = () => {
            interrupted = true;
            writeLine(session.child.stdin, { type: "control_request", request_id: `oh-interrupt-${++requestCounter}`, request: { subtype: "interrupt" } });
            // The interrupt ends the turn; the process goes either way.
            const timer = setTimeout(() => end(session), 2000);
            timer.unref?.();
          };
          if (signal.aborted) onAbort();
          else signal.addEventListener("abort", onAbort, { once: true });
        }
        writeLine(session.child.stdin, userMessage(prompt));
        const { usage } = await finished;
        onEvent({ type: "turn.completed", text, usage });
        return { text, usage };
      } finally {
        if (onAbort) signal?.removeEventListener("abort", onAbort);
        session.listener = null;
        end(session);
      }
    },

    shutdown() {
      if (spare) {
        clearTimeout(spare.timer);
        end(spare.session);
        spare = null;
      }
    },
  };
};
