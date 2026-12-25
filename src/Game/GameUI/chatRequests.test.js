/*! Open Historia — conversation request lifetime regressions, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createChatRequestRegistry, mergeChatMessageUpdate, mergeChatThreadUpdate, runChatRequest } from "./chatRequests.js";
import { CHAT_EVENTS_LIMIT, eventsFromLegacyChat, projectChatThread, threadAsSeenBy } from "../../runtime/chatThreads.js";
import { normalizeChatEntry } from "../../runtime/gameState.js";

const deferred = () => {
    let resolve, reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    return { promise, resolve, reject };
};
const setup = () => {
    const registry = createChatRequestRegistry();
    let campaign = "a", generation = 1;
    return {
        registry,
        run: (work, chatId = "france") => runChatRequest({
            registry, campaignId: "a", chatId, currentCampaign: () => campaign, runtimeKey: () => generation,
        }, work),
        switchTo: (id) => { campaign = id; generation += 1; },
    };
};

test("closing and reopening the view retains its pending request and delivers one reply", async () => {
    const { registry, run } = setup();
    const response = deferred();
    const delivered = [];
    let firstViewNotices = 0, reopenedNotices = 0, calls = 0;
    const close = registry.subscribe(() => { firstViewNotices += 1; });
    const running = run(async (request) => {
        calls += 1;
        const reply = await response.promise;
        if (request.isCurrent()) delivered.push(reply);
    });
    close();
    assert.equal(registry.has("a", "france"), true);
    const reopened = registry.subscribe(() => { reopenedNotices += 1; });
    await run(() => { calls += 1; });
    assert.equal(calls, 1, "reopening cannot send a concurrent turn");
    response.resolve("We will negotiate");
    await running;
    assert.deepEqual(delivered, ["We will negotiate"]);
    assert.equal(registry.has("a", "france"), false);
    assert.equal(firstViewNotices, 1, "the removed view receives no completion update");
    assert.equal(reopenedNotices, 1);
    reopened();
});

test("the lock covers asynchronous preflight and leaves unrelated threads available", async () => {
    const { registry, run } = setup();
    const preflight = deferred();
    let submissions = 0;
    const first = run(async () => { await preflight.promise; submissions += 1; });
    await run(() => { submissions += 1; });
    await run(() => { submissions += 1; }, "germany");
    assert.equal(submissions, 1);
    assert.equal(registry.has("a", "france"), true);
    preflight.resolve();
    await first;
    assert.equal(submissions, 2);
});

test("a failed or explicitly cancelled call releases the lock for retry", async () => {
    const { registry, run } = setup();
    const cancelled = new DOMException("Stopped", "AbortError");
    await assert.rejects(run(() => { throw cancelled; }), { name: "AbortError" });
    assert.equal(registry.has("a", "france"), false);
    assert.equal(await run(() => "retried"), "retried");
});

test("late replies and errors cannot reach another campaign, even after returning to the first", async () => {
    for (const fail of [false, true]) {
        const { run, switchTo } = setup();
        const response = deferred();
        const delivered = [];
        const running = run(async (request) => {
            try {
                const reply = await response.promise;
                if (request.isCurrent()) delivered.push(reply);
            } catch (error) {
                if (request.isCurrent()) delivered.push(error.message);
            }
        });
        switchTo("b");
        switchTo("a");
        if (fail) response.reject(new Error("Old failure"));
        else response.resolve("Old reply");
        await running;
        assert.deepEqual(delivered, []);
    }
});

test("a stale view cannot start another campaign's request", async () => {
    const { run, switchTo } = setup();
    switchTo("b");
    let called = false;
    await run(() => { called = true; });
    assert.equal(called, false);
});

test("a reply preserves background arrivals and reactions while updating its own question", () => {
    const question = { id: "q", role: "user", text: "Talk?" };
    const outside = { id: "other", role: "leader", text: "A separate arrival" };
    const reply = { id: "reply", role: "leader", text: "Yes" };
    const current = [{ ...question, text: "Talk now?", reactions: { Germany: "ok" } }, outside];
    const updated = [{ ...question, reactions: { France: "ok" } }, reply];
    const merged = mergeChatMessageUpdate(current, [question], updated);
    assert.deepEqual(merged.map((message) => message.id), ["q", "other", "reply"]);
    assert.deepEqual(merged[0].reactions, { Germany: "ok", France: "ok" });
    assert.equal(merged[0].text, "Talk now?", "unchanged fields from a stale view do not erase a later edit");
    assert.deepEqual(mergeChatMessageUpdate(merged, [question], updated), merged, "duplicate delivery is idempotent");
});

test("retry removes only its own error and preserves repeated legacy messages", () => {
    const question = { role: "user", text: "Hello", time: "2000-01-01" };
    const error = { role: "error", text: "Offline" };
    const arrival = { id: "arrival", role: "leader", text: "News" };
    const before = [question, { ...question }, error];
    const merged = mergeChatMessageUpdate([...before, arrival], before, before.slice(0, -1));
    assert.deepEqual(merged, [question, question, arrival]);
});

test("the UI retains background delivery, guards outcomes and marks only visible replies read", () => {
    const source = readFileSync(new URL("./chat.jsx", import.meta.url), "utf8");
    assert.match(source, /useSyncExternalStore\(chatRequests\.subscribe/);
    assert.match(source, /await readSeenChatMoment\(gameDate\);\s*if \(!request\.isCurrent\(\)\) return;/);
    assert.match(source, /sendDiplomaticMessageOnceOff\(\{[\s\S]*?priorMessages[\s\S]*?\}\);\s*if \(!request\.isCurrent\(\)\) return;/);
    assert.match(source, /if \(!mountedRef\.current\) \{\s*addTurnEvents\(reveal, steps\.flatMap/);
    assert.match(source, /if \(!isOpen \|\| !activeChat\) return;/);
    assert.match(source, /previousMessages \? mergeChatMessageUpdate\(c\.messages, previousMessages, newMessages\)/);
    const delivery = source.slice(source.indexOf("const addTurnEvents ="), source.indexOf("const sayLater ="));
    assert.doesNotMatch(delivery, /onMessagesUpdate\(|pushMessages\(/);
    assert.match(delivery, /onThreadUpdate\?\.\(reveal\.chatId, \{ events, previousEvents/);
    assert.match(source, /mergeChatThreadUpdate\(c, previousEvents, events\)/);
});

test("an offscreen group reply keeps later outreach, a renamed title, membership and poll votes", () => {
    const question = { id: "q", role: "user", speaker: "United States", text: "Discuss terms", time: "2000-01-01" };
    const initial = { id: "group", title: "Talks", countries: [{ name: "France" }, { name: "Germany" }], messages: [question] };
    const poll = { id: "poll", kind: "poll_created", by: "France", pollId: "terms", question: "Negotiate?", options: [{ id: "yes", text: "Yes" }, { id: "no", text: "No" }] };
    const before = [...eventsFromLegacyChat(initial), poll];
    const arrival = { id: "outreach", kind: "message", role: "leader", by: "Germany", text: "New developments", time: "2000-01-01" };
    const liveEvents = [...before, arrival,
        { id: "rename", kind: "title_changed", title: "Updated talks" },
        { id: "join", kind: "member_joined", member: { name: "Canada" } },
        { id: "vote", kind: "poll_vote_cast", pollId: "terms", by: "United States", optionId: "yes" },
    ];
    const reply = { id: "reply", kind: "message", role: "leader", by: "France", text: "We agree", time: "2000-01-01" };
    const staleReplyEvents = [...before, reply];
    let current = { ...initial, ...projectChatThread(liveEvents), events: liveEvents };
    // A queued transcript update must remain safe too, though group delivery
    // now writes the log and transcript together through onThreadUpdate.
    current.messages = mergeChatMessageUpdate(current.messages,
        projectChatThread(before).messages, projectChatThread(staleReplyEvents).messages);
    current = mergeChatThreadUpdate(current, before, staleReplyEvents);
    assert.deepEqual(current.messages.map((message) => message.id), ["q", "outreach", "reply"]);
    assert.equal(current.title, "Updated talks");
    assert.ok(current.countries.some((country) => country.name === "Canada"));
    assert.equal(current.polls[0].votes["United States"], "yes");
    assert.ok(current.events.some((event) => event.id === "outreach"));
    assert.deepEqual(mergeChatThreadUpdate(current, before, staleReplyEvents), current, "a repeated delivery never duplicates events");
});

test("an offscreen group update also retains messages not yet reconciled into the log", () => {
    const original = { id: "group", countries: [{ name: "France" }], messages: [{ id: "q", role: "user", speaker: "United States", text: "Hello" }] };
    const before = eventsFromLegacyChat(original);
    const current = { ...original, events: before, messages: [...original.messages, { id: "unlogged", role: "leader", speaker: "France", text: "Incoming note" }] };
    const reply = { id: "reply", kind: "message", role: "leader", by: "France", text: "Answer" };
    const merged = mergeChatThreadUpdate(current, before, [...before, reply]);
    assert.deepEqual(merged.messages.map((message) => message.id), ["q", "unlogged", "reply"]);
    assert.deepEqual(projectChatThread(merged.events).messages.map((message) => message.id), ["q", "unlogged", "reply"]);
});

for (const joining of [true, false]) {
    test(`a background group ${joining ? "join" : "leave"} remains before its reply through both UI callbacks`, () => {
        const original = {
            id: "group", countries: [{ name: "France" }, ...(!joining ? [{ name: "Canada" }] : [])],
            messages: [{ id: "q", role: "user", speaker: "United States", text: "Discuss terms" }],
        };
        const before = eventsFromLegacyChat(original);
        const change = { id: "membership", kind: joining ? "member_joined" : "member_left", member: { name: "Canada" } };
        const reply = { id: "reply", kind: "message", role: "leader", by: "France", text: "These are the terms" };
        const next = [...before, change, reply];
        const outreach = { id: "outreach", role: "leader", speaker: "France", text: "An earlier private note" };
        let current = { ...original, events: before, messages: [...original.messages, outreach] };
        current.messages = mergeChatMessageUpdate(current.messages,
            projectChatThread(before).messages, projectChatThread(next).messages);
        current = mergeChatThreadUpdate(current, before, next);
        const ids = current.events.map((event) => event.id);
        assert.ok(ids.indexOf("membership") < ids.indexOf("reply"), "the actual action order is retained");
        assert.ok(ids.indexOf("outreach") < ids.indexOf("membership"), "an unrelated earlier arrival stays before the membership change");
        const projectedReply = projectChatThread(current.events).messages.find((message) => message.id === "reply");
        assert.equal(projectedReply.heardBy.includes("Canada"), joining);
        const visible = threadAsSeenBy(current.events, "Canada").messages.map((message) => message.id);
        assert.equal(visible.includes("reply"), joining);
        assert.equal(visible.includes("outreach"), !joining, "joining cannot expose a note sent before joining");
    });
}

test("a delayed group reply cannot resurrect retained-out messages as new conversation", () => {
    const original = {
        id: "long-group", countries: [{ name: "France" }],
        messages: Array.from({ length: CHAT_EVENTS_LIMIT - 2 }, (_, index) => ({
            id: `m${index}`, role: "leader", speaker: "France", text: `Earlier message ${index}`,
        })),
    };
    const before = eventsFromLegacyChat(original);
    assert.equal(before.length, CHAT_EVENTS_LIMIT);
    const outreach = [1, 2].map((index) => ({ id: `outreach${index}`, role: "leader", speaker: "France", text: `New arrival ${index}` }));
    const reply = { id: "reply", kind: "message", role: "leader", by: "France", text: "The pending answer" };
    const next = [...before, reply];
    let current = { ...original, events: before, messages: [...original.messages, ...outreach] };
    // Covers a transcript already queued separately as well as today's single
    // group-event write, so retained entries cannot reappear through either.
    current.messages = mergeChatMessageUpdate(current.messages,
        projectChatThread(before).messages, projectChatThread(next).messages);
    const merged = mergeChatThreadUpdate(current, before, next);
    assert.equal(merged.events.length, CHAT_EVENTS_LIMIT);
    assert.deepEqual(merged.messages.slice(-3).map((message) => message.id), ["outreach1", "outreach2", "reply"]);
    assert.ok(!merged.messages.some((message) => ["m0", "m1", "m2"].includes(message.id)));
    const saved = normalizeChatEntry(merged);
    assert.equal(saved.events.length, CHAT_EVENTS_LIMIT);
    assert.deepEqual(saved.messages.map((message) => message.id), merged.messages.map((message) => message.id));
    assert.deepEqual(normalizeChatEntry(saved).messages, saved.messages, "repeated saves keep the same bounded order");
});

test("a stale message edit never re-adds entries pruned by another writer", () => {
    const old = { id: "old", role: "leader", text: "Old" };
    const kept = { id: "kept", role: "leader", text: "Recent" };
    const reply = { id: "reply", role: "leader", text: "Answer" };
    assert.deepEqual(mergeChatMessageUpdate([kept], [old, kept], [old, kept, reply]), [kept, reply]);
});
