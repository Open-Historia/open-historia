import assert from "node:assert/strict";
import test from "node:test";
import { mergeDiplomaticSnapshot as merge } from "./mergeDiplomaticSnapshot.js";
import { eventsFromLegacyChat } from "./chatThreads.js";
import { normalizeChatEntry } from "./gameState.js";

const request = { id: "request", role: "user", speaker: "A", text: "When?", replyRequest: "letter" };
const answer = { id: "answer", role: "leader", speaker: "B", text: "Tomorrow.", memorySummary: "Agreed." };
const thread = (overrides = {}) => ({
  id: "t", title: "Talks", status: "open", countries: [{ name: "B" }], messages: [request],
  activityOrdinal: 1, ...overrides,
});
const logged = (...events) => normalizeChatEntry(thread({ events: [...eventsFromLegacyChat(thread()), ...events] }));
const ids = rows => rows.map(row => row.id);
const answerEvent = { ...answer, kind: "message", by: answer.speaker };
const request2 = { ...request, id: "request-2", byAdvisor: true, replyRequest: "proposal" };

test("A late write preserves a background answer, other threads and a concurrent rename, including on retry", () => {
  const previous = [thread(), thread({ id: "untouched" })];
  const current = [
    thread({ id: "background", activityOrdinal: 5 }),
    thread({ messages: [request, answer], title: "Renamed", activityOrdinal: 4 }),
    thread({ id: "untouched", messages: [request, answer] }),
  ];
  const local = [thread({ messages: [request, request2], title: "Stale", activityOrdinal: 2 }), previous[1]];
  const original = structuredClone([current, local, previous]);
  const result = merge(current, local, previous);
  assert.deepEqual(ids(result), ["t", "background", "untouched"]);
  assert.deepEqual(result[0].messages, [request, answer, request2]);
  assert.equal(result[0].title, "Renamed");
  assert.equal(result[0].activityOrdinal, 6);
  assert.deepEqual(result.slice(1), [current[0], current[2]]);
  assert.deepEqual(merge(result, local), result);
  assert.deepEqual([current, local, previous], original);
});

test("Retry without a baseline keeps the disk's newer fields and messages and never reopens a closed chat", () => {
  const fresh = thread({ title: "Latest", countries: [{ name: "C" }], messages: [request, answer] });
  const closed = thread({ id: "closed", status: "closed" });
  const local = [thread({ messages: [{ ...request, text: "stale" }] }), thread({ id: "closed", messages: [request, request2] })];
  assert.deepEqual(merge([fresh, closed], local), [fresh, closed]);
  assert.deepEqual(merge([fresh], [thread({ status: "closed" })]), [{ ...fresh, status: "closed" }]);
  assert.deepEqual(merge([fresh], [thread({ player: "another", status: "closed" })]), [fresh]);
});

test("Plain edits preserve a new letter and can dismiss an error by id, with new chats added exactly once", () => {
  const error = { id: "error", role: "error", text: "Failed" };
  const before = thread({ messages: [request, error] });
  const disk = thread({ messages: [request, error, answer] });
  const local = thread({ countries: [{ name: "B" }, { name: "C" }], title: "Group", messages: [
    { ...request, reactions: { B: { emoji: "👍" } } },
  ] });
  const newChat = thread({ id: "new", messages: [] });
  const result = merge([disk], [newChat, local], [before]);
  assert.deepEqual(ids(result), ["new", "t"]);
  assert.deepEqual(result[1].messages, [...local.messages, answer]);
  assert.deepEqual(result[1].countries, local.countries);
  assert.equal(result[1].title, "Group");
  assert.deepEqual(merge(result, [newChat, local]), result);
});

test("A newly logged group takes the current plain thread's answer along with the panel's title and join", () => {
  const disk = thread({ messages: [request, answer] });
  const local = logged(
    { kind: "title_changed", id: "rename", title: "Council" },
    { kind: "member_joined", id: "join", member: { name: "C" } },
  );
  const [result] = merge([disk], [local], [thread()]);
  assert.equal(result.title, "Council");
  assert.deepEqual(result.countries.map(country => country.name), ["B", "C"]);
  assert.deepEqual(ids(result.messages), ["request", "answer"]);
  assert.deepEqual(result.messages[1].heardBy, ["B"]);
  assert.deepEqual(normalizeChatEntry(result).messages.map(message => message.memorySummary), ["", "Agreed."]);
});

test("An existing poll, a demand and a background answer survive a group vote and a stale rename", () => {
  const poll = { kind: "poll_created", id: "create", pollId: "poll", by: "A", question: "When?", options: ["Now", "Later"] };
  const demand = { kind: "demand_made", id: "d", demandId: "terms", by: "A", target: "B", summary: "Reply" };
  const ballot = { kind: "poll_vote_cast", id: "vote-1", by: "B", pollId: "poll", optionId: "option-1" };
  const refusal = { kind: "demand_answered", id: "refusal", by: "B", demandId: "terms", answer: "refused" };
  const before = logged(poll, demand);
  const disk = logged(poll, demand, ballot, answerEvent, refusal, { kind: "title_changed", id: "rename", title: "Fresh" });
  const local = logged(poll, demand,
    { ...ballot, id: "vote-2", by: "A", optionId: "option-2" },
    { ...ballot, id: "vote-3", optionId: "option-2" },
    { ...refusal, id: "stale-answer", answer: "accepted" },
    { kind: "title_changed", id: "stale-rename", title: "Old" },
    { kind: "member_joined", id: "join", member: { name: "C" } },
    { ...answerEvent, id: "third", by: "C" },
  );
  const [result] = merge([disk], [local], [before]);
  assert.deepEqual(ids(result.messages), ["request", "answer", "third"]);
  assert.equal(result.demands[0].status, "refused");
  assert.equal(result.title, "Fresh");
  assert.deepEqual(result.countries.map(row => row.name), ["B", "C"]);
  assert.deepEqual(result.polls[0].votes, { A: "option-2", B: "option-1" });
  assert.deepEqual(ids(result.events), [...ids(disk.events), "vote-2", "join", "third"]);
  assert.deepEqual(merge([result], [local]), [result]);
});

test("Appending a letter beside a log uses its own id, even with repeated words, and survives a save and reload", () => {
  const before = logged();
  const disk = logged(answerEvent);
  const local = { ...before, messages: [...before.messages, request2] };
  const [merged] = merge([disk], [local], [before]);
  const saved = normalizeChatEntry(JSON.parse(JSON.stringify(merged)));
  assert.deepEqual(ids(saved.messages), ["request", "answer", "request-2"]);
  assert.equal(saved.messages[2].replyRequest, "proposal");
  assert.equal(saved.messages[2].byAdvisor, true);
  assert.deepEqual(merge([saved], [local]), [saved]);
});

test("A player demand added while an answer lands retains the answer and survives replay and closure", () => {
  const before = logged();
  const current = logged(answerEvent);
  const local = logged({ kind: "demand_made", id: "request-demand", demandId: "terms", by: "A", target: "B", summary: "Confirm.", messageId: request.id });
  const [result] = merge([current], [local], [before]);
  assert.equal(result.demands[0].messageId, request.id);
  assert.equal(result.demands[0].status, "open");
  assert.deepEqual(ids(result.messages), ["request", "answer"]);
  const [closed] = merge([result], [{ ...local, status: "closed" }], [local]);
  assert.equal(closed.status, "closed");
  assert.deepEqual(merge([closed], [local], [before]), [closed]);
});
