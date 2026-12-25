/*! Open Historia — a stand-in ACP agent, for tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// JSON-RPC 2.0 lines, as the Agent Client Protocol speaks them
// (drivers/acp.js). FAKE_ACP_V2=1 answers initialize in the v2 shape and ends
// a turn with an idle state update. FAKE_MODE:
//   answer      streams {"prompt": ..., "model": ..., "effort": ..., "cwd": ...}
//   permission  asks permission first, and answers with what it was told
//   tool        starts a tool call, then waits to be cancelled
//   slow        one chunk, then waits to be cancelled
//   signedOut   session/new is refused with -32000
import readline from "node:readline";

const v2 = process.env.FAKE_ACP_V2 === "1";
const mode = process.env.FAKE_MODE || "answer";
const sessions = new Map();
const waiting = new Map();
let nextServerRequest = 1;
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const ask = (method, params) => new Promise((resolve) => {
  const id = 9000 + nextServerRequest++;
  waiting.set(id, resolve);
  send({ id, method, params });
});
const update = (sessionId, body) => send({ method: "session/update", params: { sessionId, update: body } });
const pendingPrompts = new Map();

readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  const message = JSON.parse(line);
  if (message.jsonrpc !== "2.0") throw new Error("ACP lines carry jsonrpc 2.0");
  if (message.id !== undefined && !message.method) {
    waiting.get(message.id)?.(message.result ?? message.error);
    return;
  }
  const { id, method, params } = message;
  if (method === "initialize") {
    const capabilitiesOffered = params.clientCapabilities ?? params.capabilities;
    process.stderr.write(`client offered ${JSON.stringify(capabilitiesOffered)}\n`);
    return send({ id, result: v2
      ? { info: { name: "fake", version: "2.0.0" }, capabilities: { session: { delete: true } }, authMethods: [] }
      : { protocolVersion: 1, agentInfo: { name: "fake", version: "1.0.0" }, agentCapabilities: {}, authMethods: [{ id: "browser", name: "Browser" }] } });
  }
  if (method === "authenticate") return send({ id, result: {} });
  if (method === "session/new") {
    if (mode === "signedOut") return send({ id, error: { code: -32000, message: "Authentication required" } });
    const sessionId = `s${sessions.size + 1}`;
    sessions.set(sessionId, { cwd: params.cwd, mcpServers: params.mcpServers, model: "", effort: "" });
    return send({ id, result: {
      sessionId,
      configOptions: [
        { id: "model", category: "model", type: "select", currentValue: "m-fast", options: [{ value: "m-fast", name: "Fast" }, { options: [{ value: "m-deep", name: "Deep" }] }] },
        { id: "thinking", category: "thought_level", type: "select", currentValue: "low", options: [{ value: "low" }, { value: "high" }] },
      ],
    } });
  }
  if (method === "session/set_config_option") {
    const session = sessions.get(params.sessionId);
    if (params.configId === "model") session.model = params.value;
    if (params.configId === "thinking") session.effort = params.value;
    return send({ id, result: {} });
  }
  if (method === "session/delete") {
    sessions.delete(params.sessionId);
    return send({ id, result: {} });
  }
  if (method === "session/cancel") {
    const pending = pendingPrompts.get(params.sessionId);
    if (pending) {
      pendingPrompts.delete(params.sessionId);
      if (v2) {
        send({ id: pending, result: {} });
        update(params.sessionId, { sessionUpdate: "state_update", state: "idle", stopReason: "cancelled" });
      } else send({ id: pending, result: { stopReason: "cancelled" } });
    }
    return undefined;
  }
  if (method === "session/prompt") {
    const { sessionId } = params;
    const session = sessions.get(sessionId);
    const text = params.prompt.map((block) => block.text).join("");
    if (mode === "tool") {
      pendingPrompts.set(sessionId, id);
      return update(sessionId, { sessionUpdate: "tool_call", toolCallId: "c1", title: "Read file", kind: "read" });
    }
    if (mode === "slow") {
      pendingPrompts.set(sessionId, id);
      return update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "{\"partial\":" } });
    }
    let permission = null;
    if (mode === "permission") {
      permission = await ask("session/request_permission", { sessionId, toolCall: { toolCallId: "c1", title: "Write file" }, options: [{ optionId: "yes", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }] });
    }
    const whole = JSON.stringify({ prompt: text, model: session.model, effort: session.effort, cwd: session.cwd, mcpServers: session.mcpServers, permission });
    for (let at = 0; at < whole.length; at += 11) update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: whole.slice(at, at + 11) } });
    if (v2) {
      send({ id, result: {} });
      return update(sessionId, { sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
    }
    return send({ id, result: { stopReason: "end_turn" } });
  }
  return send({ id, error: { code: -32601, message: "Method not found" } });
});
process.stdin.on("end", () => process.exit(0));
