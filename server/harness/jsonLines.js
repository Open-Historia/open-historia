/*! Open Historia — newline-delimited JSON over a coding agent's stdio © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The wire every driver speaks (docs/adr/0009-coding-agents-answer-as-providers.md):
// one JSON message per line on the program's stdin and stdout.
//
// `createLineReader` splits a stream into lines and parses each; a line that
// is not JSON is handed to `onNoise` (a program's own log line) and never
// stops the reader.
//
// `createRpcPeer` is JSON-RPC over those lines, both ways: requests the game
// sends (with their answers matched by id), notifications either way, and
// requests the PROGRAM sends (a permission prompt), which `onRequest`
// answers. `jsonrpc: "2.0"` is written for ACP and left out for Codex's
// app-server, which speaks the same shape without it.

// Lines longer than this are a broken program, not an answer.
const MAX_LINE_CHARS = 128 * 1024 * 1024;

export const createLineReader = (stream, { onMessage, onNoise = () => {}, onEnd = () => {} }) => {
  let pending = "";
  const take = (line) => {
    const text = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (!text.trim()) return;
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      onNoise(text);
      return;
    }
    onMessage(message);
  };
  stream.setEncoding?.("utf8");
  stream.on("data", (chunk) => {
    pending += chunk;
    let at;
    while ((at = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, at);
      pending = pending.slice(at + 1);
      take(line);
    }
    if (pending.length > MAX_LINE_CHARS) pending = "";
  });
  stream.on("end", () => {
    if (pending) take(pending);
    pending = "";
    onEnd();
  });
};

export const writeLine = (stream, message) => {
  if (!stream || stream.destroyed || stream.writableEnded) return false;
  stream.write(`${JSON.stringify(message)}\n`);
  return true;
};

export class RpcError extends Error {
  constructor(error, method = "") {
    super(String(error?.message || `The program refused ${method || "a request"}.`));
    this.name = "RpcError";
    this.code = error?.code;
    this.data = error?.data;
    this.method = method;
  }
}

export const createRpcPeer = ({ input, output, jsonrpc = true, onNotification = () => {}, onRequest = null, onNoise = () => {}, onClose = () => {} }) => {
  let nextId = 1;
  const waiting = new Map();
  let closed = false;
  const stamp = (message) => (jsonrpc ? { jsonrpc: "2.0", ...message } : message);

  const failAll = (error) => {
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };

  const answer = async (message) => {
    if (typeof onRequest !== "function") {
      writeLine(input, stamp({ id: message.id, error: { code: -32601, message: "Method not found" } }));
      return;
    }
    try {
      const result = await onRequest(message.method, message.params ?? null);
      writeLine(input, stamp({ id: message.id, result: result ?? null }));
    } catch (error) {
      writeLine(input, stamp({ id: message.id, error: { code: Number.isInteger(error?.code) ? error.code : -32603, message: String(error?.message || error) } }));
    }
  };

  createLineReader(output, {
    onNoise,
    onMessage: (message) => {
      if (!message || typeof message !== "object") return;
      const hasId = message.id !== undefined && message.id !== null;
      if (typeof message.method === "string") {
        if (hasId) void answer(message);
        else onNotification(message.method, message.params ?? null);
        return;
      }
      if (!hasId) return;
      const pending = waiting.get(message.id);
      if (!pending) return;
      waiting.delete(message.id);
      if (message.error) pending.reject(new RpcError(message.error, pending.method));
      else pending.resolve(message.result ?? null);
    },
    onEnd: () => {
      closed = true;
      failAll(new Error("The program closed its output."));
      onClose();
    },
  });

  return {
    request(method, params, { timeoutMs = 0 } = {}) {
      if (closed) return Promise.reject(new Error("The program has stopped."));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        let timer = null;
        if (timeoutMs > 0) {
          timer = setTimeout(() => {
            waiting.delete(id);
            reject(Object.assign(new Error(`The program did not answer ${method} within ${Math.round(timeoutMs / 1000)} seconds.`), { timedOut: true }));
          }, timeoutMs);
          timer.unref?.();
        }
        waiting.set(id, {
          method,
          resolve: (value) => { if (timer) clearTimeout(timer); resolve(value); },
          reject: (error) => { if (timer) clearTimeout(timer); reject(error); },
        });
        if (!writeLine(input, stamp({ id, method, ...(params === undefined ? {} : { params }) }))) {
          waiting.delete(id);
          if (timer) clearTimeout(timer);
          reject(new Error("The program has stopped."));
        }
      });
    },
    notify(method, params) {
      writeLine(input, stamp({ method, ...(params === undefined ? {} : { params }) }));
    },
    close(error = new Error("The program has stopped.")) {
      closed = true;
      failAll(error);
    },
    get closed() {
      return closed;
    },
  };
};
