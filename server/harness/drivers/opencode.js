/*! Open Historia — OpenCode through its own server and SDK © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// OpenCode, driven the way T3 Code drives it (packages/provider-opencode, MIT):
// `opencode serve` on this computer's loopback address with a password made
// for this run, reached through OpenCode's own SDK (@opencode-ai/sdk, MIT).
//
// One server serves every call while the game is using it, closed after a
// quiet spell. Each call is a session of its own, in an empty folder, whose
// permission rules deny everything but reading (an empty folder: OpenCode's
// free models refuse a request that carries no tool at all, so T3 Code keeps
// read), with the game's system prompt as the message's system prompt. Its
// answer streams from the server's event stream; Cancel aborts the session,
// and the session is deleted afterwards.
import crypto from "node:crypto";
import net from "node:net";
import { createOpencodeClient } from "@opencode-ai/sdk/v2";
import { HarnessError, createStderrTail } from "../errors.js";
import { killProcessTree, startProcess as defaultStart } from "../spawnCommand.js";
import { makeWorkdir as defaultMakeWorkdir, removeWorkdir as defaultRemoveWorkdir } from "../workdir.js";

export const OPENCODE_PERMISSIONS = Object.freeze([
  { permission: "*", pattern: "*", action: "deny" },
  { permission: "read", pattern: "*", action: "allow" },
]);

export const opencodeServeArgs = (port) => ["serve", "--hostname=127.0.0.1", `--port=${port}`];

// "anthropic/claude-sonnet-5" -> { providerID, modelID }; split at the first "/".
export const splitOpencodeModel = (model) => {
  const text = String(model || "");
  const at = text.indexOf("/");
  return at > 0 ? { providerID: text.slice(0, at), modelID: text.slice(at + 1) } : null;
};

// A failed message by OpenCode's own error names.
export const opencodeFailure = (error) => {
  const message = String(error?.data?.message || error?.message || "OpenCode could not answer.");
  switch (error?.name) {
  case "ProviderAuthError": return new HarnessError("signedOut", message);
  case "ContextOverflowError": return new HarnessError("tooBig", message);
  case "MessageAbortedError": return new HarnessError("interrupted", "Cancelled.");
  case "APIError": {
    const status = Number(error?.data?.statusCode);
    if (status === 429) return new HarnessError("rateLimited", message);
    if (status === 401 || status === 403) return new HarnessError("signedOut", message);
    if (status === 503 || status === 529) return new HarnessError("busy", message);
    return new HarnessError("failed", message);
  }
  default: return new HarnessError("failed", message);
  }
};

export const opencodeModels = (list) => {
  const connected = new Set(Array.isArray(list?.connected) ? list.connected : []);
  const defaults = list?.default && typeof list.default === "object" ? list.default : {};
  return (Array.isArray(list?.all) ? list.all : [])
    .filter((provider) => connected.has(provider?.id))
    .flatMap((provider) => Object.values(provider?.models ?? {}).map((model) => ({
      id: `${provider.id}/${model.id}`,
      label: `${model.name || model.id} (${provider.name || provider.id})`,
      isDefault: defaults[provider.id] === model.id,
      efforts: model?.variants && typeof model.variants === "object" ? Object.keys(model.variants) : [],
    })));
};

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.unref();
  server.on("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

const IDLE_MS = 2 * 60 * 1000;
const START_TIMEOUT_MS = 30 * 1000;

export const createOpencodeDriver = ({
  startProcess = defaultStart,
  makeWorkdir = defaultMakeWorkdir,
  removeWorkdir = defaultRemoveWorkdir,
  idleMs = IDLE_MS,
  env = process.env,
  createClient = createOpencodeClient,
  findPort = freePort,
} = {}) => {
  const servers = new Map();

  const open = (executable) => {
    const known = servers.get(executable);
    if (known && !known.closed) return known.ready.then(() => known);
    const server = { closed: false, active: 0, idle: null, child: null, home: makeWorkdir(), client: null, ready: null, stderr: createStderrTail(), sessions: new Map(), events: null };
    server.ready = (async () => {
      const port = await findPort();
      const password = crypto.randomBytes(32).toString("base64url");
      const child = startProcess(executable, opencodeServeArgs(port), {
        cwd: server.home,
        env: { ...env, OPENCODE_SERVER_PASSWORD: password },
      });
      server.child = child;
      child.stderr?.setEncoding?.("utf8");
      child.stderr?.on("data", (chunk) => server.stderr.push(chunk));
      child.stdout?.on("data", () => {});
      let startError = null;
      child.on("error", (error) => { startError = error; });
      child.on("exit", () => {
        server.closed = true;
        servers.delete(executable);
        const failure = new HarnessError("failed", server.stderr.text() || "OpenCode stopped.");
        for (const listener of server.sessions.values()) listener({ type: "__closed", error: failure });
        server.events?.abort();
        removeWorkdir(server.home);
      });
      server.client = createClient({
        baseUrl: `http://127.0.0.1:${port}`,
        headers: { Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` },
      });
      const deadline = Date.now() + START_TIMEOUT_MS;
      for (;;) {
        if (startError) throw new HarnessError("notInstalled", `OpenCode could not be started: ${startError.message}`);
        if (server.closed) throw new HarnessError("failed", server.stderr.text() || "OpenCode stopped as it started.");
        const health = await server.client.global.health().catch(() => null);
        if (health?.data) break;
        if (Date.now() > deadline) throw new HarnessError("timeout", "OpenCode's server did not start in time.");
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      // One event stream for every session of this server.
      server.events = new AbortController();
      const stream = await server.client.event.subscribe(undefined, { signal: server.events.signal });
      void (async () => {
        try {
          for await (const event of stream.stream) {
            const sessionID = event?.properties?.sessionID ?? event?.properties?.info?.sessionID ?? event?.properties?.part?.sessionID;
            if (sessionID && server.sessions.has(sessionID)) server.sessions.get(sessionID)(event);
          }
        } catch { /* the stream ends with the server */ }
      })();
    })();
    server.ready.catch(() => {
      server.closed = true;
      servers.delete(executable);
      if (server.child) killProcessTree(server.child);
      removeWorkdir(server.home);
    });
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
      server.closed = true;
      server.events?.abort();
      killProcessTree(server.child);
      removeWorkdir(server.home);
    }, idleMs);
    server.idle.unref?.();
  };

  return {
    id: "opencode",

    async probe({ executable }) {
      const server = await open(executable);
      holdOpen(server);
      try {
        const list = await server.client.provider.list();
        const models = opencodeModels(list?.data);
        return { auth: models.length ? "signedIn" : "signedOut", models };
      } finally {
        letGo(executable, server);
      }
    },

    async run({ executable, model = "", effort = "", system = "", prompt = "", signal, onEvent = () => {} }) {
      if (signal?.aborted) throw new HarnessError("interrupted", "Cancelled.");
      const server = await open(executable);
      holdOpen(server);
      const directory = makeWorkdir();
      let sessionID = "";
      let onAbort = null;
      try {
        const created = await server.client.session.create({ directory, title: "Open Historia", permission: [...OPENCODE_PERMISSIONS] });
        sessionID = String(created?.data?.id || "");
        if (!sessionID) throw opencodeFailure(created?.error ?? { message: "OpenCode did not start a session." });
        onEvent({ type: "session.started", model });
        const assistant = new Set();
        const textParts = new Map(); // partID -> text, in order of appearance
        const known = new Map(); // partID -> part type
        let streamed = "";
        const finished = new Promise((resolve, reject) => {
          server.sessions.set(sessionID, (event) => {
            const properties = event?.properties ?? {};
            if (event.type === "__closed") reject(event.error);
            else if (event.type === "message.updated" && properties.info?.role === "assistant") {
              assistant.add(properties.info.id);
              if (properties.info.error) reject(opencodeFailure(properties.info.error));
            } else if (event.type === "message.part.updated" && properties.part) {
              const part = properties.part;
              known.set(part.id, part.type);
              if (part.type === "text" && assistant.has(part.messageID) && typeof part.text === "string") textParts.set(part.id, part.text);
              if (part.type === "tool") {
                reject(new HarnessError("failed", "OpenCode started using a tool, which the game does not allow. Its turn was cancelled."));
                void server.client.session.abort({ sessionID }).catch(() => {});
              }
            } else if (event.type === "message.part.delta" && properties.field === "text" && assistant.has(properties.messageID)) {
              if (known.get(properties.partID) === "text") {
                textParts.set(properties.partID, `${textParts.get(properties.partID) ?? ""}${properties.delta}`);
                streamed += properties.delta;
                onEvent({ type: "content.delta", kind: "text", delta: properties.delta });
              } else {
                onEvent({ type: "content.delta", kind: "reasoning", delta: "" });
              }
            } else if (event.type === "permission.asked" && properties.id) {
              void server.client.permission.reply({ requestID: properties.id, reply: "reject" }).catch(() => {});
            } else if (event.type === "session.error") {
              reject(opencodeFailure(properties.error ?? {}));
            } else if (event.type === "session.idle") {
              resolve();
            }
          });
        });
        finished.catch(() => {});
        if (signal) {
          onAbort = () => { void server.client.session.abort({ sessionID }).catch(() => {}); };
          if (signal.aborted) onAbort();
          else signal.addEventListener("abort", onAbort, { once: true });
        }
        const sent = await server.client.session.promptAsync({
          sessionID,
          ...(splitOpencodeModel(model) ? { model: splitOpencodeModel(model) } : {}),
          ...(effort ? { variant: effort } : {}),
          ...(system ? { system: String(system) } : {}),
          parts: [{ type: "text", text: String(prompt ?? "") }],
        });
        if (sent?.error) throw opencodeFailure(sent.error);
        await finished;
        if (signal?.aborted) throw new HarnessError("interrupted", "Cancelled.");
        const whole = [...textParts.values()].join("");
        const text = whole.length >= streamed.length ? whole : streamed;
        onEvent({ type: "turn.completed", text });
        return { text };
      } finally {
        if (onAbort) signal?.removeEventListener("abort", onAbort);
        if (sessionID) {
          server.sessions.delete(sessionID);
          void server.client.session.delete({ sessionID }).catch(() => {});
        }
        removeWorkdir(directory);
        letGo(executable, server);
      }
    },

    shutdown() {
      for (const [executable, server] of servers) {
        servers.delete(executable);
        server.closed = true;
        if (server.idle) clearTimeout(server.idle);
        server.events?.abort();
        if (server.child) killProcessTree(server.child);
        removeWorkdir(server.home);
      }
    },
  };
};
