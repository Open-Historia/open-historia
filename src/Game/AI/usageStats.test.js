// Runs in a BARE CHECKOUT: usageStats.js is import-free on purpose.
import test from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";

import { createFirstByteTimer, createStreamUsage, normalizeUsage } from "./usageStats.js";

test("Gemini's usageMetadata is read, and thinking tokens count as output", () => {
  // A reasoning model spends most of its output budget on thoughts, which are
  // billed as output but reported separately. Leaving them out would make a
  // thinking call look cheaper than a non-thinking one.
  assert.deepEqual(
    normalizeUsage({
      usageMetadata: {
        promptTokenCount: 48000,
        candidatesTokenCount: 3200,
        thoughtsTokenCount: 5100,
        totalTokenCount: 56300,
      },
    }),
    { promptTokens: 48000, outputTokens: 8300, totalTokens: 56300, thinkingTokens: 5100 },
  );

  // No thinking: no thinkingTokens key at all, rather than a zero.
  assert.deepEqual(
    normalizeUsage({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 } }),
    { promptTokens: 100, outputTokens: 20, totalTokens: 120 },
  );
});

test("Anthropic's cache reads and writes are part of what the prompt cost", () => {
  // input_tokens EXCLUDES both cache figures, so the honest prompt cost is the
  // sum. This is the number Phase 5 has to move.
  assert.deepEqual(
    normalizeUsage({
      usage: {
        input_tokens: 1200,
        output_tokens: 900,
        cache_read_input_tokens: 40000,
        cache_creation_input_tokens: 0,
      },
    }),
    { promptTokens: 41200, outputTokens: 900, totalTokens: 42100, cachedTokens: 40000 },
  );

  assert.deepEqual(
    normalizeUsage({ usage: { input_tokens: 500, output_tokens: 60 } }),
    { promptTokens: 500, outputTokens: 60, totalTokens: 560 },
  );
});

test("the OpenAI shape is read, including a gateway that omits total_tokens", () => {
  assert.deepEqual(
    normalizeUsage({ usage: { prompt_tokens: 30000, completion_tokens: 2000, total_tokens: 32000 } }),
    { promptTokens: 30000, outputTokens: 2000, totalTokens: 32000 },
  );

  // llama.cpp and friends often send only the two counts.
  assert.deepEqual(
    normalizeUsage({ usage: { prompt_tokens: 10, completion_tokens: 5 } }),
    { promptTokens: 10, outputTokens: 5, totalTokens: 15 },
  );

  assert.deepEqual(
    normalizeUsage({
      usage: { prompt_tokens: 8000, completion_tokens: 100, total_tokens: 8100, prompt_tokens_details: { cached_tokens: 7680 } },
    }),
    { promptTokens: 8000, outputTokens: 100, totalTokens: 8100, cachedTokens: 7680 },
  );
});

// A row of zeroes reads like a measurement. Nothing reported must stay nothing.
test("a provider that reported nothing yields null, not a row of zeroes", () => {
  assert.equal(normalizeUsage(null), null);
  assert.equal(normalizeUsage(undefined), null);
  assert.equal(normalizeUsage({}), null);
  assert.equal(normalizeUsage({ usage: {} }), null);
  assert.equal(normalizeUsage({ usageMetadata: {} }), null);
  assert.equal(normalizeUsage("not an object"), null);
  assert.equal(normalizeUsage({ choices: [] }), null);
});

test("the first-byte timer records the first chunk and still forwards activity", () => {
  let forwarded = 0;
  const timer = createFirstByteTimer(() => { forwarded += 1; });

  // Nothing has arrived: not "instant", but unknown.
  assert.equal(timer.firstByteMs, null);

  timer.note();
  const first = timer.firstByteMs;
  assert.equal(typeof first, "number");
  assert.ok(first >= 0);
  assert.equal(forwarded, 1);

  // Later chunks keep feeding the idle watchdog but must not move TTFB.
  timer.note();
  timer.note();
  assert.equal(timer.firstByteMs, first);
  assert.equal(forwarded, 3);
});

test("the first-byte timer works with no wrapped callback", () => {
  const timer = createFirstByteTimer(undefined);
  assert.doesNotThrow(() => timer.note());
  assert.equal(typeof timer.firstByteMs, "number");
});

test("usage sums field by field across the rounds of one call", async () => {
  const { sumUsage } = await import("./usageStats.js");
  assert.equal(sumUsage(null, null), null);
  assert.deepEqual(sumUsage(null, { promptTokens: 10, outputTokens: 2 }), { promptTokens: 10, outputTokens: 2 });
  assert.deepEqual(sumUsage({ promptTokens: 10, outputTokens: 2 }, null), { promptTokens: 10, outputTokens: 2 });
  assert.deepEqual(
    sumUsage({ promptTokens: 1000, outputTokens: 40, cachedTokens: 900 }, { promptTokens: 1100, outputTokens: 400, thinkingTokens: 50 }),
    { promptTokens: 2100, outputTokens: 440, cachedTokens: 900, thinkingTokens: 50 },
  );
});

// The advisor's streamed replies carried no usage, and the AI debug console
// showed "no usage" for every one (a real-key test, 2026-10-28).
const streamed = (frames) => {
  const reader = createStreamUsage();
  for (const frame of frames) reader.note(frame);
  return reader.envelope();
};

test("a stream's usage is read from its frames into the envelope a buffered answer has", () => {
  // Gemini repeats usageMetadata as the answer grows: the last is the whole.
  const gemini = streamed([
    { candidates: [{ content: { parts: [{ text: "Sire" }] } }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 1 } },
    { candidates: [{ content: { parts: [{ text: ", the" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 40, totalTokenCount: 940 } },
  ]);
  assert.deepEqual(normalizeUsage(gemini), { promptTokens: 900, outputTokens: 40, totalTokens: 940 });
  assert.equal(gemini.candidates[0].finishReason, "STOP");
  // An OpenAI-shaped gateway: usage on a frame of its own, with no choices.
  const openai = streamed([
    { choices: [{ delta: { content: "Sire" } }] },
    { choices: [{ delta: {}, finish_reason: "length" }] },
    { choices: [], usage: { prompt_tokens: 800, completion_tokens: 60, total_tokens: 860 } },
  ]);
  assert.deepEqual(normalizeUsage(openai), { promptTokens: 800, outputTokens: 60, totalTokens: 860 });
  assert.equal(openai.choices[0].finish_reason, "length", "so a reply cut at its limit is told as one");
  // Anthropic: the prompt in message_start, the output in message_delta.
  const anthropic = streamed([
    { type: "message_start", message: { usage: { input_tokens: 700, output_tokens: 1, cache_read_input_tokens: 100 } } },
    { type: "content_block_delta", delta: { type: "text_delta", text: "Sire" } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 50 } },
  ]);
  assert.deepEqual(normalizeUsage(anthropic), { promptTokens: 800, outputTokens: 50, totalTokens: 850, cachedTokens: 100 });
  // Nothing reported: nothing handed on.
  assert.equal(streamed([{ choices: [{ delta: { content: "Sire" } }] }]), null);
});

test("every streamed chat answer hands its usage to the call's record, as a buffered one does", () => {
  const main = readFileSync(new URL("./main.jsx", import.meta.url), "utf8");
  const sse = main.slice(main.indexOf("async function streamTextSSE("), main.indexOf("const chatLookupsFor = "));
  assert.match(sse, /streamUsage\.note\(json\)/);
  assert.match(sse, /usage: streamUsage\.envelope\(\)/);
  const calls = main.split("await streamTextSSE(").length - 1;
  assert.equal(calls, 3, "Gemini, OpenAI-compatible, and unified Anthropic transport (native + compatible)");
  assert.equal(main.split("if (streamResult.usage) onUsage?.(streamResult.usage);").length - 1, calls);
});

test("what a request wrote to Anthropic's cache is recorded apart from what it read", () => {
  // A prefix written on every call and never read costs more than no cache at
  // all; the record has to be able to show that.
  assert.deepEqual(
    normalizeUsage({ usage: { input_tokens: 2000, output_tokens: 900, cache_read_input_tokens: 0, cache_creation_input_tokens: 30000 } }),
    { promptTokens: 32000, outputTokens: 900, totalTokens: 32900, cacheWriteTokens: 30000 },
  );
  assert.deepEqual(
    normalizeUsage({ usage: { input_tokens: 2000, output_tokens: 900, cache_read_input_tokens: 30000, cache_creation_input_tokens: 500 } }),
    { promptTokens: 32500, outputTokens: 900, totalTokens: 33400, cachedTokens: 30000, cacheWriteTokens: 500 },
  );
});

test("DeepSeek's cache hits are read as cached tokens", () => {
  assert.deepEqual(
    normalizeUsage({ usage: { prompt_tokens: 40000, completion_tokens: 3000, total_tokens: 43000, prompt_cache_hit_tokens: 36000, prompt_cache_miss_tokens: 4000 } }),
    { promptTokens: 40000, outputTokens: 3000, totalTokens: 43000, cachedTokens: 36000 },
  );
});
