import assert from "node:assert/strict";
import test from "node:test";
import { foldGeneratedChatsIntoStorage } from "../Game/AI/chatFold.js";
import { normalizeChatEntry } from "./gameState.js";
import { eventsFromLegacyChat, normalizeChatEvent, projectChatThread } from "./chatThreads.js";

const thread = messages => ({ id: "thread", countries: [{ name: "Kazakhstan" }], messages });
const letter = { id: "m1", role: "user", speaker: "Russia", text: "Согласуем дату?", replyRequest: "letter" };
const proposal = { ...letter, id: "m2", replyRequest: "proposal", byAdvisor: true, fromDraft: "draft-1" };
const reread = chat => normalizeChatEntry(JSON.parse(JSON.stringify(chat)));
const stamp = ({ id, replyRequest, byAdvisor, fromDraft }) => ({ id, replyRequest, byAdvisor, fromDraft });

test("Only an explicit player letter or proposal can carry a reply request on a stored message or event", () => {
  for (const invalid of [
    { role: "leader" }, { role: "system" }, { role: "error" }, { role: "advisor" }, { role: undefined },
    ...[undefined, null, "", "Letter", " proposal ", "other", true, ["letter"], { kind: "proposal" }].map(replyRequest => ({ replyRequest })),
  ]) {
    const message = { ...letter, byAdvisor: true, ...invalid };
    const chat = thread([message]);
    assert.equal("replyRequest" in reread(chat).messages[0], false);
    assert.equal("replyRequest" in normalizeChatEvent({ ...message, kind: "message" }), false);
    assert.equal("replyRequest" in projectChatThread(eventsFromLegacyChat(chat)).messages[0], false);
  }
});

test("Reply requests preserve their own ids and author credit on plain saves, migration and projection", () => {
  const messages = [letter, proposal];
  const chat = reread(thread(messages));
  const events = eventsFromLegacyChat(chat);
  for (const actual of [
    chat.messages,
    events.filter(event => event.kind === "message"),
    projectChatThread(events).messages,
    reread({ ...chat, events }).messages,
  ]) assert.deepEqual(actual.map(stamp), messages.map(stamp));
});

test("A folded request survives a pre-existing log and repeated delivery never adds a second copy of its id", () => {
  for (const logged of [false, true]) {
    const original = thread([letter]);
    if (logged) original.events = eventsFromLegacyChat(original);
    const incoming = { ...thread([proposal]), id: "new-thread" };
    const fold = source => reread(foldGeneratedChatsIntoStorage([source], [incoming], { stampTime: "2016-01-03" })[0]);
    const first = fold(original);
    assert.deepEqual(first.messages.map(stamp), [letter, proposal].map(stamp));
    assert.equal(first.messages[1].time, "2016-01-03");
    if (logged) assert.deepEqual(first.events.filter(e => e.kind === "message").map(stamp), [letter, proposal].map(stamp));
    const answered = reread({ ...first, messages: [...first.messages, { id: "answer", role: "leader", speaker: "Kazakhstan", text: "Да." }] });
    assert.deepEqual(fold(answered).messages.map(stamp), answered.messages.map(stamp));
    assert.equal(original.messages.length, 1);
  }
});
