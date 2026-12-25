/*! Open Historia — diplomatic evidence regression tests, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import defaults from "./defaultPrompts.json" with { type: "json" };
import { DIPLOMATIC_STATE_RULE, FICTIONAL_STRATEGY_RULE, selectDiplomaticEvidence } from "./diplomaticEvidence.js";
import { buildPromptContext, buildSingleChatHistoryText } from "./promptContext.js";

const message = (role, text, extra = {}) => ({ role, text, speaker: role === "user" ? "Aland" : "Borduria", time: "1930-05-12", ...extra });

test("long diplomatic history keeps the latest question and reply whole, in order, within its history budget", () => {
  const history = [
    ...Array.from({ length: 60 }, (_, i) => message(i % 2 ? "leader" : "user", `old ${i} ${"rhetoric ".repeat(200)}`)),
    message("user", "Withdraw only if the agreed observers arrive"),
    message("leader", "Agreed, provided the ceasefire is reciprocal"),
    message("error", "Failed request: " + "diagnostic ".repeat(1000)),
  ];
  const before = JSON.stringify(history);
  const result = selectDiplomaticEvidence(history, { maxChars: 2000 });
  assert.equal(result.messages.at(-2).text, history.at(-3).text);
  assert.equal(result.messages.at(-1).text, history.at(-2).text);
  assert.ok(result.messages.reduce((n, row) => n + row.text.length + 1, 0) <= 2000);
  assert.ok(result.omitted > 0);
  assert.equal(JSON.stringify(history), before, "selection never rewrites the saved conversation");
});

test("an oversized newest instruction is retained rather than cut into a different order", () => {
  const ask = message("user", "Terms: " + "specific condition; ".repeat(1000) + "do not attack if they agree");
  const result = selectDiplomaticEvidence([message("leader", "Earlier terms"), ask], { maxChars: 100 });
  assert.deepEqual(result.messages, [ask]);
  assert.equal(result.omitted, 1);
  assert.deepEqual(selectDiplomaticEvidence(null), { messages: [], omitted: 0 });
});

test("the actual prompt context keeps diplomatic memory and newest question without other governments' private history", async () => {
  const chat = {
    id: "talks", countries: [{ name: "Borduria" }],
    messages: [
      ...Array.from({ length: 50 }, (_, i) => message(i % 2 ? "leader" : "user", `obsolete ${i} ${"old claims ".repeat(300)}`)),
      message("leader", "We agreed to inspections", { memorySummary: "Inspections agreed; withdrawal conditional on monitors arriving" }),
      message("user", "Have the monitors arrived under our agreement?"),
    ],
  };
  const privateChat = { id: "secret", countries: [{ name: "Cisland" }], messages: [message("user", "PRIVATE CISLAND OFFER")] };
  const bundle = { game: { country: "Aland", gameDate: "1930-05-12", round: 4 }, world: {}, chats: [chat, privateChat], events: [], actions: [] };
  const context = await buildPromptContext(bundle, { chat, chatVisibleTo: "Borduria", requiredKeys: ["chatHistory", "chatHistoryLong"] });
  for (const text of [context.chatHistory, context.chatHistoryLong]) {
    assert.match(text, /Inspections agreed; withdrawal conditional on monitors arriving/);
    assert.match(text, /Have the monitors arrived under our agreement\?/);
    assert.match(text, /older spoken messages omitted/);
    assert.doesNotMatch(text, /PRIVATE CISLAND OFFER/);
    assert.ok(text.length < 10500, `bounded transcript was ${text.length} characters`);
  }
  assert.doesNotMatch(buildSingleChatHistoryText({ messages: [message("error", "provider failure")] }), /provider failure/);
});

test("the shipped conversation prompts distinguish game orders, current facts, and historical claims", () => {
  for (const prompt of [defaults.leader, defaults.advisor, defaults.tasks.chatActions, defaults.tasks.idleDiplomacy]) {
    assert.ok(prompt.includes(FICTIONAL_STRATEGY_RULE));
    assert.ok(prompt.includes(DIPLOMATIC_STATE_RULE));
  }
  for (const key of ["jumpForward", "autoJumpForward", "actions", "descriptionToAction", "interactiveCreation", "interactiveExecutor"]) {
    assert.ok(defaults.tasks[key].includes(FICTIONAL_STRATEGY_RULE), key);
  }
  assert.doesNotMatch(defaults.leader, /MATCH THE PLAYER’S AVERAGE|calculate this yourself/);
  assert.match(defaults.leader, /Answer the latest message concisely/);
});
