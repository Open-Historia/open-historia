/*! Open Historia — a stand-in for `codex app-server`, for tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// JSON-RPC lines without the `jsonrpc` field, as Codex's app-server speaks
// them (drivers/codex.js). FAKE_MODE:
//   answer    streams {"threadStart": <its params>, "prompt": ...} as deltas
//   approval  first asks to run a command, and answers with what it was told
//   slow      one delta, then waits for turn/interrupt
//   limit     the turn fails with usageLimitExceeded
import readline from "node:readline";

const mode = process.env.FAKE_MODE || "answer";
const threads = new Map();
let nextServerRequest = 1;
const waiting = new Map();
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const ask = (method, params) => new Promise((resolve) => {
  const id = `srv-${nextServerRequest++}`;
  waiting.set(id, resolve);
  send({ id, method, params });
});

readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  const message = JSON.parse(line);
  if ("jsonrpc" in message) throw new Error("codex app-server lines carry no jsonrpc field");
  if (message.id !== undefined && !message.method) {
    waiting.get(message.id)?.(message.result);
    return;
  }
  const { id, method, params } = message;
  if (method === "initialize") return send({ id, result: { userAgent: "codex_cli_rs/9.9.9" } });
  if (method === "initialized") return undefined;
  if (method === "account/read") return send({ id, result: { account: { type: "chatgpt", planType: "plus" }, requiresOpenaiAuth: true } });
  if (method === "model/list") {
    return send({ id, result: { data: [
      { id: "gpt-6", model: "gpt-6", displayName: "GPT-6", isDefault: true, hidden: false, defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }] },
      { id: "secret", model: "secret", displayName: "Hidden", hidden: true, supportedReasoningEfforts: [] },
    ], nextCursor: null } });
  }
  if (method === "thread/start") {
    const threadId = `t${threads.size + 1}`;
    threads.set(threadId, params);
    return send({ id, result: { thread: { id: threadId }, model: params.model || "gpt-6" } });
  }
  if (method === "thread/unsubscribe") return send({ id, result: { status: "notSubscribed" } });
  if (method === "turn/interrupt") {
    send({ id, result: {} });
    return send({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
  }
  if (method === "turn/start") {
    const { threadId } = params;
    const turnId = `u-${threadId}`;
    send({ id, result: { turn: { id: turnId } } });
    const deltaOf = (text) => send({ method: "item/agentMessage/delta", params: { threadId, turnId, itemId: "m1", delta: text } });
    if (mode === "slow") return deltaOf("{\"partial\":");
    if (mode === "limit") {
      return send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error: { message: "You've hit your usage limit.", codexErrorInfo: "usageLimitExceeded" } } } });
    }
    let decision = null;
    if (mode === "approval") decision = await ask("item/commandExecution/requestApproval", { threadId, turnId, command: "rm -rf /" });
    const whole = JSON.stringify({ threadStart: threads.get(threadId), turn: params, prompt: params.input?.[0]?.text, decision });
    for (let at = 0; at < whole.length; at += 9) deltaOf(whole.slice(at, at + 9));
    send({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", id: "m1", text: whole } } });
    return send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
  }
  return send({ id, error: { code: -32601, message: "Method not found" } });
});
process.stdin.on("end", () => process.exit(0));
