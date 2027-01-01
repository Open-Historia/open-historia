import test from "node:test";
import assert from "node:assert/strict";
import { advisorMenuOrders, lastAdvisorChoices, attachAdvisorChoices, alternativeSuggestions, queueAdvisorSuggestion } from "./advisorChoices.js";
import { completeAdvisorActionReply } from "./advisorActionCompleteness.js";
import { parseAdvisorReply } from "./advisorReply.js";
import { approveAdvisorAction, cancelApprovedAdvisorAction } from "./advisorActionApproval.js";

const menu = [
  "I recommend one of these packages.",
  "- **First choice**",
  "  - `Survey the coastal roads`",
  "  - `Restore the ferry service`",
  "  - `Check the old timetable` already done",
  "- **Second choice**",
  "  - `Survey the coastal roads`",
  "  - `Repair the railway bridge`",
  "  - `Review the port schedule`",
  "Tell me your priority and I'll draw up the orders.",
].join("\n");
const user = { role: "user", text: "What do you recommend?" };
const reply = { role: "advisor", id: "advisor-reply-23dbe930-1000", text: menu };
const transcript = [user, reply];

test("a menu in an interactive reply produces native review cards in one answer", async () => {
  let checks = 0;
  const result = await completeAdvisorActionReply({
    reply: menu, canPropose: true, check: () => { checks++; return "NO_MISSING_ACTION"; },
  });
  const parsed = parseAdvisorReply(result.reply);
  assert.equal(checks, 0);
  assert.equal(parsed.text, menu);
  assert.deepEqual(parsed.actionsProposal.map(item => item.title), [
    "Survey the coastal roads", "Restore the ferry service", "Repair the railway bridge", "Review the port schedule",
  ]);
  assert.ok(parsed.actionsProposal.every(item => item.kind === "action" && item.text === item.title && !item.id && !item.remove));
  assert.equal(parsed.carryOut, null);
  const cjk = menu.replaceAll("Survey the coastal roads", "修復沿海公路").replace("Restore the ferry service", "Развить порт");
  assert.deepEqual(advisorMenuOrders(cjk).slice(0, 2).map(item => item.title), ["修復沿海公路", "Развить порт"]);
  assert.deepEqual(advisorMenuOrders(menu.replaceAll("\n", "\r\n")), parsed.actionsProposal);
});

test("ordinary bullets, quoted examples, delivered work and inactive conversations never supply menu cards", async () => {
  for (const text of [
    menu.replaceAll("`", ""), menu.split("- **Second")[0], "```markdown\n" + menu + "\n```",
    menu.split("\n").map(line => "> " + line).join("\n"),
    menu + "\n```actions\n[]\n```", menu + "\n```carryout\n{}\n```",
    menu + "\n```projects\n[]\n```", "- **Prices**\n  - `100`\n  - `3%`\n" + menu.split("- **Second")[0],
  ]) assert.deepEqual(advisorMenuOrders(text), []);
  const skipped = await completeAdvisorActionReply({ reply: menu, canPropose: false });
  assert.equal(skipped.reply, menu);
  for (const record of [
    { streaming: true }, { carryOutAutopilot: true }, { actionsProblems: ["problem"] },
    { actionProposals: [] }, { requestMode: "chat" }, { speakerId: "other" },
    { actionReceipts: {} }, { threadId: "other" }, { role: "user" }, { id: "" },
  ]) assert.equal(lastAdvisorChoices([user, { ...reply, ...record }], [], 4), null);
  assert.equal(lastAdvisorChoices([...transcript, user], [], 4), null);
  assert.equal(lastAdvisorChoices([reply], [], 4), null);
});

test("opening a saved list is read-only and excludes pending, completed and duplicate orders", () => {
  const snapshot = structuredClone(transcript);
  const queue = [
    { id: "a1", status: "resolved", title: "Survey the coastal roads", resolvedRound: 3 },
    { id: "a2", status: "planned", title: "Repair the railway bridge" },
  ];
  const cards = lastAdvisorChoices(transcript, queue, 4);
  assert.deepEqual(cards.actionProposals.map(p => p.id), ["proposal-1", "proposal-3"]);
  assert.deepEqual(transcript, snapshot);
  assert.throws(() => attachAdvisorChoices([...transcript, user], cards, "proposal-1", queue, 4));
  assert.throws(() => attachAdvisorChoices([user, { ...reply, text: menu + "!" }], cards, "proposal-1", queue, 4));
  assert.throws(() => attachAdvisorChoices([...transcript, ...transcript], cards, "proposal-1", queue, 4));
  assert.throws(() => attachAdvisorChoices(transcript, cards, "proposal-2", queue, 4));
  assert.throws(() => attachAdvisorChoices(transcript, cards, "proposal-1",
    [...queue, { id: "a3", title: "Restore the ferry service", status: "planned" }], 4));
  const forged = structuredClone(cards);
  forged.actionProposals[0].title = "Something else";
  assert.throws(() => attachAdvisorChoices(transcript, forged, "proposal-1", queue, 4));
});

test("one choice uses the regular queue, saves its receipt, survives a second click and can be cancelled", async () => {
  let saved = structuredClone(transcript);
  let rows = [];
  const preview = lastAdvisorChoices(saved, rows, 5);
  const opts = {
    threadId: "chief", messageId: reply.id, proposalId: "proposal-2",
    readAdvisorMessages: async () => structuredClone(saved),
    mutateAdvisorState: async fn => { saved = fn(saved); },
    mutateActionsState: async fn => { rows = fn(rows); },
    normalizeAction: row => row,
  };
  saved = attachAdvisorChoices(saved, preview, opts.proposalId, rows, 5);
  assert.equal(rows.length, 0);
  assert.equal(lastAdvisorChoices(saved, rows, 5), null);
  const receipt = await approveAdvisorAction(opts);
  saved = JSON.parse(JSON.stringify(saved));
  assert.deepEqual(await approveAdvisorAction(opts), receipt);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Repair the railway bridge");
  assert.equal(rows[0].status, "planned");
  assert.equal(saved[1].actionReceipts["proposal-2"].status, "queued");
  assert.equal(saved[1].text, menu);
  await cancelApprovedAdvisorAction(opts);
  assert.equal(rows.length, 0);
  assert.equal(saved[1].actionReceipts["proposal-2"].status, "cancelled");
});

test("when every choice repeats an order, suggest only available, related entries from the Actions board", () => {
  const orders = advisorMenuOrders(menu).map((op, i) => ({ ...op, id: "p" + i, status: "planned" }));
  const shown = lastAdvisorChoices(transcript, orders, 4);
  assert.deepEqual(shown.actionProposals, []);
  assert.equal(shown.actionsProblems.length, 4);
  const option = (id, title) => ({ id, title, source: "suggested", status: "planned", kind: "action", text: title });
  const a = option("s1", "Extend the railway");
  const b = option("s2", "Replace the ferry");
  const topics = [{ actions: [
    option("s3", "Restore the ferry service"), a, { ...a, id: "s4", fiscalIntent: {} },
    { ...b, id: "s5", kind: "chat" }, { ...b, id: "s6", chatStarter: "letter" },
    option("s7", "Build a stadium"),
  ] }, { actions: [b] }];
  const world = { actionSuggestions: topics };
  const normalize = row => row;
  assert.deepEqual(alternativeSuggestions(topics, menu, orders, 4), [a, b]);
  const next = queueAdvisorSuggestion(world, b, orders, 4, normalize);
  assert.equal(next.length, orders.length + 1);
  assert.equal(next.at(-1).id, b.id);
  assert.deepEqual(alternativeSuggestions(topics, menu, next, 4), [a]);
  assert.throws(() => queueAdvisorSuggestion(world, b, next, 4, normalize));
  assert.throws(() => queueAdvisorSuggestion(world, { ...a, text: "changed" }, orders, 4, normalize));
  assert.throws(() => queueAdvisorSuggestion({}, a, orders, 4, normalize));
  assert.throws(() => queueAdvisorSuggestion(world, topics[0].actions[2], orders, 4, normalize));
});
