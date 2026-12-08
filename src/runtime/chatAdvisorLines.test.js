// The player's line their advisor wrote in a diplomacy thread (a letter the
// advisor sent, or its answer folded into a foreign note's own request) keeps
// its mark through the thread's event log, a save and a reload, so the panel
// can show it in the advisor's colour (GameUI/chat.jsx MessageBubble).
// Run: node --test src/runtime/chatAdvisorLines.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { normalizeChatEntry, normalizeChats } from "./gameState.js";
import { eventsFromLegacyChat, projectChatThread } from "./chatThreads.js";
import { foldGeneratedChatsIntoStorage } from "../Game/AI/chatFold.js";

const thread = () => ({
  id: "chat-1",
  countries: [{ name: "Borduria", code: "BOR" }],
  messages: [
    { id: "m1", role: "leader", speaker: "Borduria", text: "Send grain.", time: "1936-03-01" },
    { id: "m2", role: "user", speaker: "Syldavia", text: "The grain is on its way.", time: "1936-03-01", byAdvisor: true },
    { id: "m3", role: "user", speaker: "Syldavia", text: "And I wrote this one myself.", time: "1936-03-02" },
  ],
});

test("the mark is kept on a stored message, and only a true one counts", () => {
  const [chat] = normalizeChats([thread()]);
  assert.deepEqual(chat.messages.map((message) => message.byAdvisor === true), [false, true, false]);
  assert.equal("byAdvisor" in chat.messages[2], false);
});

test("the mark rides the event log: written into it, projected back out, and through a reload", () => {
  const events = eventsFromLegacyChat(thread());
  const said = events.filter((event) => event.kind === "message");
  assert.deepEqual(said.map((event) => event.byAdvisor === true), [false, true, false]);
  const projected = projectChatThread(events);
  assert.deepEqual(projected.messages.map((message) => message.byAdvisor === true), [false, true, false]);
  // A logged thread, saved and read again.
  const logged = normalizeChatEntry({ ...thread(), events });
  const reread = normalizeChatEntry(JSON.parse(JSON.stringify(logged)));
  assert.deepEqual(reread.messages.map((message) => message.byAdvisor === true), [false, true, false]);
});

test("a line written beside the log (a note folded in) keeps its mark when the log takes it in", () => {
  const events = eventsFromLegacyChat({ ...thread(), messages: thread().messages.slice(0, 1) });
  const folded = foldGeneratedChatsIntoStorage(normalizeChats([{ ...thread(), messages: thread().messages.slice(0, 1), events }]), [
    normalizeChatEntry({
      countries: [{ name: "Borduria", code: "BOR" }],
      messages: [
        { id: "n1", role: "leader", speaker: "Borduria", text: "Your answer, please.", time: "" },
        { id: "n2", role: "user", speaker: "Syldavia", text: "We accept.", time: "", byAdvisor: true },
      ],
      source: "outreach",
      status: "open",
      title: "Grain",
    }),
  ], { stampTime: "1936-03-05" });
  const [chat] = normalizeChats(folded);
  const last = chat.messages.at(-1);
  assert.equal(last.text, "We accept.");
  assert.equal(last.byAdvisor, true);
  assert.equal(chat.messages.at(-2).byAdvisor, undefined);
});

test("the diplomacy panel draws the advisor's lines in its colour, with a line saying so", () => {
  const chat = readFileSync(new URL("../Game/GameUI/chat.jsx", import.meta.url), "utf8");
  assert.match(chat, /const byAdvisor = isPlayer && msg\.byAdvisor === true;/);
  assert.match(chat, /Written by your advisor/);
  assert.match(chat, /border: byAdvisor \? `1px solid \$\{ADVISOR_DONE_EDGE\}`/);
});
