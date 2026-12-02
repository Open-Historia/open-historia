/*! Open Historia — a stand-in for Claude Code's stream-json protocol, for tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Speaks the part of Claude Code's stream-json protocol the driver uses
// (drivers/claude.js). FAKE_MODE picks what it does with the user message:
//   answer     streams {"system": ..., "prompt": ..., "cwd": ...} as text deltas
//   slow       streams one delta, then waits until it is interrupted
//   limit      a rejected rate-limit event, then a failed result
//   signedOut  its initialize answer carries no account
import readline from "node:readline";

const mode = process.env.FAKE_MODE || "answer";
let system = "";
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const delta = (text) => send({ type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.type === "control_request" && message.request?.subtype === "initialize") {
    system = Array.isArray(message.request.systemPrompt) ? message.request.systemPrompt.join("") : "";
    send({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: message.request_id,
        response: {
          account: mode === "signedOut" ? {} : { subscriptionType: "Claude Pro", apiProvider: "firstParty" },
          claude_code_version: "9.9.9",
          models: [
            { value: "default", displayName: "Default (recommended)", supportsEffort: true, supportedEffortLevels: ["low", "high"] },
            { value: "opus", displayName: "Opus", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "turbo"] },
          ],
        },
      },
    });
    return;
  }
  if (message.type === "control_request" && message.request?.subtype === "interrupt") {
    send({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
    send({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["interrupted"] });
    setTimeout(() => process.exit(0), 20);
    return;
  }
  if (message.type !== "user") return;
  const prompt = message.message?.content?.map((block) => block.text).join("") ?? "";
  send({ type: "system", subtype: "init", tools: [], mcp_servers: [] });
  if (mode === "slow") {
    delta("{\"partial\":");
    return;
  }
  if (mode === "limit") {
    send({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1900000000 } });
    send({ type: "result", subtype: "error_during_execution", is_error: true, api_error_status: 429, errors: ["You've hit your limit."] });
    return;
  }
  const whole = JSON.stringify({ system, prompt, cwd: process.cwd() });
  for (let at = 0; at < whole.length; at += 7) delta(whole.slice(at, at + 7));
  send({ type: "assistant", message: { content: [{ type: "text", text: whole }] } });
  send({ type: "result", subtype: "success", is_error: false, result: whole, usage: { output_tokens: 12 } });
});
process.stdin.on("end", () => process.exit(0));
