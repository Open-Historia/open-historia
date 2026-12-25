/*! Open Historia — OpenAI reasoning compatibility tests, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createReasoningEffortPolicy, isToolReasoningConflict, supportedReasoningEfforts } from "./openAIReasoning.js";
import { classifyProviderFailure, extractErrorMessage, isStreamingRefusal, isTemperatureRefusal } from "./providerErrors.js";
import { appendLookupRound, flattenLookupRounds, openAiMessagesFromHistory } from "./toolTurns.js";
import { startingStructuredMode } from "./structuredMode.js";
import { temperatureBody, temperatureRefusalKey } from "./sampling.js";

const conflict = "Function tools and reasoning_effort are not supported together with this model";
const refusal = "Unsupported value: 'reasoning_effort' does not support 'none' with this model. Supported values are: 'low', 'medium', 'high', 'xhigh'.";

test("effort repair reads the endpoint's enum and preserves the nearest supported budget", () => {
  assert.deepEqual(supportedReasoningEfforts(refusal), ["low", "medium", "high", "xhigh"]);
  for (const [requested, expected] of [["none", "low"], ["minimal", "low"], ["max", "xhigh"]]) {
    const customParams = { reasoning_effort: requested, seed: 42 };
    const policy = createReasoningEffortPolicy({ enabled: true, customParams });
    assert.equal(policy.repair(refusal), true);
    assert.deepEqual(policy.parameters(), { reasoning_effort: expected, seed: 42 });
    assert.equal(customParams.reasoning_effort, requested, "stored preferences are unchanged");
    assert.equal(policy.repair(refusal), false, "a contradictory endpoint cannot cause a retry loop");
  }
});

test("ordinary settings, unknown values and unrelated errors stay untouched", () => {
  assert.deepEqual(createReasoningEffortPolicy().parameters(), {});
  assert.deepEqual(createReasoningEffortPolicy({ enabled: true }).parameters(), { reasoning_effort: "medium" });
  for (const effort of ["medium", "high", "xhigh", "future-mode"]) {
    const policy = createReasoningEffortPolicy({ customParams: { reasoning_effort: effort } });
    assert.equal(policy.repair(refusal), false);
    assert.equal(policy.parameters().reasoning_effort, effort);
  }
  for (const message of ["Unsupported value: temperature. Supported values are low, high", "reasoning_effort request failed", conflict]) {
    assert.equal(createReasoningEffortPolicy({ enabled: true }).repair(message), false);
  }
  assert.equal(isToolReasoningConflict(conflict), true);
  assert.equal(isToolReasoningConflict(refusal), false);
  assert.equal(isToolReasoningConflict("Invalid function schema"), false);
});

// Exercise the real transport loop, not a second implementation of its retry
// ladder. Only its browser/HTTP dependencies are replaced; the function itself
// contains no JSX and can run in Node without importing the rest of the game
const main = readFileSync(new URL("./main.jsx", import.meta.url), "utf8");
const transportSource = main.slice(main.indexOf("async function callOpenAIStyleChatCompletions("), main.indexOf("async function callOpenAI(systemPrompt"));
const answer = { choices: [{ message: { content: '{"plan":"ready"}' }, finish_reason: "stop" }] };
const toolAnswer = { choices: [{ message: { tool_calls: [{ function: { name: "plan", arguments: '{"plan":"ready"}' } }] }, finish_reason: "tool_calls" }] };
const errorResponse = (message) => new Response(JSON.stringify({ error: { message, type: "invalid_request_error" } }), { status: 400, headers: { "content-type": "application/json" } });
const successResponse = (body = answer) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

const transport = (responses, { reasoning = false } = {}) => {
  const sent = [];
  const context = {
    console: { warn() {} },
    createReasoningEffortPolicy, isToolReasoningConflict, classifyProviderFailure, extractErrorMessage,
    isStreamingRefusal, isTemperatureRefusal, startingStructuredMode, temperatureBody, temperatureRefusalKey,
    flattenLookupRounds,
    toOpenAIMessages: openAiMessagesFromHistory,
    isKoboldCppModelName: () => false, noteKoboldCpp() {},
    isLookupChat: (tool, onChunk, lookups) => !tool && onChunk && lookups?.length,
    chatLookupsFor: (tool, onChunk, lookups, refused) => !tool && onChunk && !refused ? lookups || [] : [],
    streamingRefusals: new Set(), streamingRefusalKey: (key, tools) => `${key}|${tools}`,
    temperatureRefusals: { refuses: () => false, learn() {} },
    getReasoningEnabled: () => reasoning, isLocalEndpoint: () => false, normalizeEndpoint: (endpoint) => endpoint,
    outputLimitFor: () => ({ tokens: 0 }),
    ANSWER_SENTINEL_DIRECTIVE: "Return the answer", TOOL_CALL_INSISTENCE: "Call the output tool", REASONING_HEADROOM_TOKENS: 8192,
    providerFetch: async (url, options) => {
      options.signal?.throwIfAborted();
      sent.push({ url, ...options });
      const next = responses.shift();
      assert.ok(next, "the compatibility ladder made too many requests");
      return typeof next === "function" ? next(options) : next;
    },
    readErrorPayload: (response) => response.json(),
    waitingCannotFix: (failure) => ["unusable", "spent"].includes(failure.kind),
    providerFailureError: (message) => new Error(message),
    RETRYABLE_HTTP_STATUSES: new Set(), readJsonAnswer: (response) => response.json(),
    extractOpenAIMessageText: (data) => data.choices?.[0]?.message?.content || "",
    extractOpenAIReasoning: () => "",
    extractOpenAIToolInput: (data) => {
      const args = data.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
      return args ? JSON.parse(args) : null;
    },
    failIfClosedEarly() {}, keepProseClosedEarly() {},
    isContextWindowErrorText: () => false, isContextWindowErrorPayload: () => false,
    noteStructuredModeLanding() {},
    looksLikeDeliberation: () => false,
    extractOpenAIToolRaw: () => "",
    nextStructuredMode: () => null,
  };
  const call = runInNewContext(`${transportSource}\ncallOpenAIStyleChatCompletions`, context);
  return { sent, call: (options = {}) => call({
    endpoint: "https://example.test/v1", headers: {}, model: "gpt-6.2", providerLabel: "OpenAI",
    systemPrompt: "Plan in-game actions", history: [{ role: "user", parts: [{ text: "Plan" }] }],
    tool: { name: "plan", description: "Return a plan", schema: { type: "object", properties: { plan: { type: "string" } } } },
    ...options,
  }) };
};

for (const model of ["gpt-6.2", "gpt-6.2-astra", "openai/gpt-6.2-astra", "future-model-alias"]) {
  test(`${model}: tool/reasoning conflict keeps the model and effort and uses JSON schema`, async () => {
    const { call, sent } = transport([errorResponse(conflict), successResponse()], { reasoning: true });
    const result = await call({ model });
    assert.equal(result.rawText, '{"plan":"ready"}');
    assert.equal(sent.length, 2);
    assert.equal(sent[0].payload.tool_choice, "required");
    assert.equal(sent[1].payload.tools, undefined);
    assert.equal(sent[1].payload.response_format.type, "json_schema");
    assert.equal(sent[1].payload.response_format.json_schema.name, "plan");
    for (const request of sent) {
      assert.equal(request.payload.model, model);
      assert.equal(request.payload.reasoning_effort, "medium");
      assert.equal(request.payload.stream, true);
    }
  });
}

test("a stored none preference is repaired before the structured fallback on the same model", async () => {
  const { call, sent } = transport([errorResponse(refusal), errorResponse(conflict), successResponse()]);
  await call({ customParams: { reasoning_effort: "none" } });
  assert.deepEqual(sent.map(({ payload }) => payload.reasoning_effort), ["none", "low", "low"]);
  assert.equal(sent[2].payload.response_format.type, "json_schema");
});

test("schema rejection after a reasoning conflict can reach valid JSON without an invalid none retry", async () => {
  const { call, sent } = transport([errorResponse(conflict), errorResponse("Invalid response_format json_schema"), successResponse()]);
  await call();
  assert.deepEqual(sent.map(({ payload }) => payload.response_format?.type), [undefined, "json_schema", "json_object"]);
  assert.ok(sent.every(({ payload }) => payload.reasoning_effort !== "none"));
});

test("falling back from tools keeps lookup results without unsupported tool-role history", async () => {
  const history = appendLookupRound([{ role: "user", parts: [{ text: "Plan around the current supply" }] }],
    [{ id: "supply", name: "lookup_supply", args: { country: "Example" } }],
    [{ id: "supply", name: "lookup_supply", response: { capacity: 42 } }]);
  const { call, sent } = transport([errorResponse(conflict), successResponse()]);
  await call({ history });
  assert.ok(sent[0].payload.messages.some(({ role }) => role === "tool"));
  assert.ok(sent[1].payload.messages.every(({ role, tool_calls }) => role !== "tool" && !tool_calls));
  assert.match(JSON.stringify(sent[1].payload.messages), /capacity.*42/);
  assert.match(JSON.stringify(sent[1].payload.messages), /current supply/);
});

test("repeated effort rejection stops after one repair instead of looping", async () => {
  const { call, sent } = transport([errorResponse(refusal), errorResponse(refusal)]);
  await assert.rejects(call({ tool: null, customParams: { reasoning_effort: "none" } }), /Unsupported value/);
  assert.equal(sent.length, 2);
});

test("models that support function tools still use them in one request", async () => {
  const { call, sent } = transport([successResponse(toolAnswer)]);
  const result = await call({ model: "gpt-4.1" });
  assert.deepEqual(result.toolInput, { plan: "ready" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.reasoning_effort, undefined);
});

test("cancel after a compatibility error prevents another provider request", async () => {
  const controller = new AbortController();
  const { call, sent } = transport([() => {
    controller.abort(new DOMException("Cancelled", "AbortError"));
    return errorResponse(conflict);
  }]);
  await assert.rejects(call({ signal: controller.signal }), { name: "AbortError" });
  assert.equal(sent.length, 1);
});

test("unrelated bad requests are not silently demoted for direct OpenAI", async () => {
  const { call, sent } = transport([errorResponse("Invalid function schema")]);
  await assert.rejects(call(), /Invalid function schema/);
  assert.equal(sent.length, 1);
});
