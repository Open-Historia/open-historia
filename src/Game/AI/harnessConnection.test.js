/*! Open Historia — a Fallback entry answered by a coding agent: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// docs/adr/0009-coding-agents-answer-as-providers.md. The game's side of a
// Harness call: what it sends the local server, how the streamed answer
// reaches the task and the chat, and what a failure does to the entry.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { HARNESS_HEADERS, buildHarnessPrompt, callHarness, harnessFailureOf, runHarnessTurn } from "./harnessConnection.js";

// A server answer as the route writes it: newline-delimited events.
const streamOf = (events, { splitEvery = 5 } = {}) => {
  const text = events.map((event) => `${JSON.stringify(event)}\n`).join("");
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(controller) {
      for (let at = 0; at < bytes.length; at += splitEvery) controller.enqueue(bytes.slice(at, at + splitEvery));
      controller.close();
    },
  });
};
const serverSaying = (events, status = 200) => {
  const sent = [];
  const send = async (url, init) => {
    sent.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    return new Response(streamOf(events), { status, headers: { "Content-Type": "application/x-ndjson" } });
  };
  return { send, sent };
};

test("the system prompt goes as the agent's system prompt; the conversation and the function's shape as its one message", () => {
  const tool = { name: "submit", schema: { type: "object", properties: { events: { type: "array", items: { type: "string" } } }, required: ["events"] } };
  const { system, prompt } = buildHarnessPrompt("SYSTEM", [
    { role: "user", parts: [{ text: "First question" }] },
    { role: "model", parts: [{ text: "First answer" }] },
    { role: "user", parts: [{ text: "Second question" }] },
  ], { tool });
  assert.equal(system, "SYSTEM");
  assert.match(prompt, /^First question\n\n## Your earlier answer\n\nFirst answer\n\nSecond question\n\n/);
  assert.match(prompt, /"events"/, "the answer format spells the function's fields");
  assert.equal(buildHarnessPrompt("S", [{ role: "user", parts: [{ text: "Hi" }] }]).prompt, "Hi", "a chat has no answer format");
});

test("a task's answer streams as the function's JSON so far, and comes back as text for the game's salvage", async () => {
  const { send, sent } = serverSaying([
    { type: "session.started" },
    { type: "content.delta", kind: "reasoning", delta: "" },
    { type: "content.delta", kind: "text", delta: "{\"events\":" },
    { type: "content.delta", kind: "text", delta: "[\"A\"]}" },
    { type: "turn.completed", text: "{\"events\":[\"A\"]}" },
  ]);
  const streamed = [];
  let life = 0;
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = send;
  try {
    const result = await callHarness("SYSTEM", [{ role: "user", parts: [{ text: "Go" }] }], {
      tool: { name: "submit", schema: { type: "object", properties: { events: { type: "array" } } } },
      entrySettings: { harness: "claude", model: "opus", effort: "high", label: "opus (Claude Code)" },
      onToolStream: (progress) => streamed.push(progress),
      onActivity: () => { life += 1; },
      onRequest: (status) => requests.push(status),
    });
    assert.deepEqual(result, { rawText: "{\"events\":[\"A\"]}", toolInput: null });
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(streamed, [{ name: "submit", json: "{\"events\":" }, { name: "submit", json: "{\"events\":[\"A\"]}" }]);
  assert.ok(life >= 3, "every sign of work keeps the idle watch quiet");
  assert.deepEqual(requests, [200], "one call, one request");
  assert.equal(sent[0].url, "/api/harness/turns");
  assert.equal(sent[0].init.headers["X-Open-Historia-Harness"], "1");
  assert.deepEqual(Object.keys(sent[0].body).sort(), ["effort", "harness", "model", "prompt", "system"]);
  assert.deepEqual([sent[0].body.harness, sent[0].body.model, sent[0].body.effort, sent[0].body.system], ["claude", "opus", "high", "SYSTEM"]);
});

test("a chat's reply streams to the chat as it is written", async () => {
  const { send } = serverSaying([
    { type: "content.delta", kind: "text", delta: "Good " },
    { type: "content.delta", kind: "text", delta: "evening." },
    { type: "turn.completed", text: "Good evening." },
  ]);
  const chunks = [];
  const reply = await runHarnessTurn({ harness: "codex", prompt: "Hi", send, onDelta: (delta, full) => chunks.push([delta, full]) });
  assert.equal(reply.text, "Good evening.");
  assert.deepEqual(chunks, [["Good ", "Good "], ["evening.", "Good evening."]]);
});

test("a failure the server names marks the entry as it should, with the agent's own words", async () => {
  const failing = (kind, message) => serverSaying([{ type: "session.started" }, { type: "turn.failed", error: { kind, message } }]).send;
  await assert.rejects(
    runHarnessTurn({ harness: "claude", prompt: "x", label: "Claude Code", send: failing("signedOut", "Not logged in · Please run /login") }),
    (error) => error.providerFailure.kind === "unusable" && error.message === "Claude Code: Not logged in · Please run /login",
  );
  assert.deepEqual(harnessFailureOf({ kind: "notInstalled", message: "m" }), { kind: "unusable", reason: "m" });
  assert.deepEqual(harnessFailureOf({ kind: "usageLimit", message: "m" }), { kind: "spent", reason: "m" });
  assert.deepEqual(harnessFailureOf({ kind: "rateLimited", message: "m" }), { kind: "rateLimited", reason: "m" });
  assert.deepEqual(harnessFailureOf({ kind: "tooBig", message: "m" }), { kind: "tooBig", reason: "m" });
  for (const kind of ["failed", "timeout", "busy", "something new"]) assert.equal(harnessFailureOf({ kind, message: "m" }).kind, "busy", kind);
});

test("a stream that ends without its last event is a failure, not an answer", async () => {
  const { send } = serverSaying([{ type: "content.delta", kind: "text", delta: "{\"half\":" }]);
  await assert.rejects(runHarnessTurn({ harness: "claude", prompt: "x", send }), (error) => error.providerFailure.kind === "busy");
});

test("the game's own cancel ends the call as a cancel", async () => {
  const controller = new AbortController();
  const send = async (_url, init) => {
    controller.abort();
    if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return new Response("");
  };
  await assert.rejects(runHarnessTurn({ harness: "claude", prompt: "x", send, signal: controller.signal }), (error) => error.name === "AbortError");
  await assert.rejects(callHarness("S", [], { entrySettings: { harness: "", label: "x" } }), (error) => error.providerFailure.kind === "unusable", "an entry that names no agent cannot answer");
});

test("the local server not answering leaves the entry unusable rather than busy", async () => {
  const send = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(runHarnessTurn({ harness: "claude", prompt: "x", send }), (error) => error.providerFailure.kind === "unusable");
  assert.equal(HARNESS_HEADERS["X-Open-Historia-Harness"], "1");
});

test("a Harness entry takes no lookup functions, so a skip stays one request", () => {
  const main = fs.readFileSync(new URL("./main.jsx", import.meta.url), "utf8");
  assert.match(main, /const harnessEntry = entry\.provider === HARNESS_PROVIDER;\r?\n\s+return runWithLookups\(harnessEntry \? null : lookups, history,/);
  assert.match(main, /case HARNESS_PROVIDER:\r?\n\s+return callHarness\(systemPrompt, history, providerOpts\);/);
  const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  assert.match(gameplay, /&& !taskStartsOnHarness\(taskKey\);/, "a task that starts on a coding agent builds the full prompt, as with lookups off");
  assert.match(gameplay, /lookups: lookupFunctionsEnabled\("jumpForward"\),/);
});
