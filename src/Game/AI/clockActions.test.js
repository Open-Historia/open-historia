/*! Open Historia — a clock day with player commands. AGPL-3.0-or-later. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadRegionLabels } from "../../runtime/regionLabels.js";
import { actionContext, clockRoute } from "../../runtime/clockActions.js";
import { clockPatch, dayPlan } from "../../runtime/continuousDay.js";
import { isOrderResult, mayReadEvent, newsAlerts, newsFeeds } from "../../runtime/clockNews.js";
import { eventsFromLegacyChat, isChatReplyRequest } from "../../runtime/chatThreads.js";
import { normalizeActionEntry, normalizeActions, normalizeChats, normalizeEvents, normalizeWorldState } from "../../runtime/gameState.js";
import { applyClockActions } from "./clockActionApply.js";
import { clockSuggestionScope, decisionInput, resolveClockOrders } from "./clockDecisions.js";

const game = { country: "Portugal", gameDate: "2016-01-01", round: 1 };
const catalog = [{ name: "Portugal", code: "PRT" }, { name: "Spain", code: "ESP" }, { name: "France", code: "FRA" }];
const world = normalizeWorldState({ countryStats: { Portugal: {
  stability: 52, indices: { internationalReputation: 65 },
  economy: { gdpGrowth: 2, gdp: 1e11, unemployment: 7, inflation: 1 },
  military: { technology: 35, readiness: 75 },
} } });
const order = (id, patch) => normalizeActionEntry({
  id, status: "planned", title: "Test instruction " + id, text: "Sample directive", ...patch,
});
const letter = (id, names = ["Spain"]) => order(id, { kind: "chat", chatStarter: "Meet next week?", invitees: names });
const choice = (id, extra) => ({
  id, outcome: "implement", effect: "stability", direction: "improve", duration: 0,
  title: "Volunteers arrive " + id, report: "Local volunteers delivered the supplies to the affected villages.", ...extra,
});
const stateOf = (actions, chats = []) => ({ game, world, actions, chats, events: [], colors: {} });
const nextDay = base => clockPatch(base, {
  base, plan: dayPlan(base.game, base.world), world: base.world, colors: base.colors, events: [], changes: [],
}).patch;
const item = (row, extra) => ({
  row, mode: clockRoute(row), context: actionContext({ game, world }), decision: choice("A1", extra),
});
const signal = new AbortController().signal;
const allowed = () => ({ allowed: true });

test("settle exactly the cited order, report it in personal news, preserve the next order and prevent repeats", () => {
  const a = order("A"), b = order("B"), state = stateOf([a, b]);
  const patch = nextDay(state);
  const items = [item(a), item(a)];
  const results = applyClockActions(state, patch, items);
  assert.equal(results.length, 1);
  assert.equal(patch.world.countryStats.Portugal.stability, 53);
  assert.equal(world.countryStats.Portugal.stability, 52);
  assert.deepEqual(patch.actions.map(r => [r.status, r.resolvedRound, r.overdue]),
    [["resolved", 2, undefined], ["planned", undefined, undefined]]);
  assert.equal(patch.events.length, 1);
  const [event] = patch.events;
  assert.deepEqual(event.impacts.actionIds, ["A"]);
  assert.deepEqual(patch.world.simulationHistory[0].eventIds, [event.id]);
  assert.match(event.description, /52 → 53/);
  const { game: next } = patch;
  const feeds = newsFeeds(patch.events, next.gameDate, game.country);
  assert.equal(feeds.personal[0], event);
  assert.deepEqual(feeds.world, []);
  assert.deepEqual(newsFeeds(patch.events, next.gameDate, "Spain").all, []);
  const prior = newsAlerts(null, { personal: [], world: [] }, game.gameDate, true);
  assert.equal(newsAlerts(prior, feeds, next.gameDate, true).queue[0], event);
  const published = { ...state, ...patch };
  const again = nextDay(published);
  assert.deepEqual(applyClockActions(published, again, items), []);
  assert.equal(again.world.countryStats.Portugal.stability, 53);
  assert.ok(!again.actions);
});

test("a refusal is a visible outcome, deferred and already-cited orders never silently disappear", () => {
  const [a, b, c] = ["A", "B", "C"].map(id => order(id));
  const state = stateOf([a, b, c]);
  state.events.push({ id: "another", impacts: { actionIds: ["C"] } });
  const patch = nextDay(state);
  const result = applyClockActions(state, patch, [item(a, { outcome: "refused" }), item(b, { outcome: "turn" }), item(c)]);
  assert.deepEqual(result.map(r => r.issue), ["", "turn", "turn"]);
  assert.deepEqual(patch.actions.map(a => a.status), ["resolved", "planned", "planned"]);
  assert.equal(patch.world.countryStats.Portugal.stability, 52);
  assert.match(patch.events.at(-1).title, /Declined/);
});

test("ordered longer work goes on the funded Projects board only once and has no immediate free benefit", () => {
  const a = order("bridge"), b = order("same-title");
  const decision = { title: "Road safety programme", outcome: "project", duration: 180 };
  const state = stateOf([a, b]);
  const patch = nextDay(state);
  const results = applyClockActions(state, patch, [item(a, decision), item(b, decision)]);
  assert.deepEqual(results.map(r => r.issue), ["", "turn"]);
  const [project] = patch.world.projects;
  assert.equal(patch.world.projects.length, 1);
  assert.equal(patch.world.countryStats.Portugal.stability, 52);
  assert.equal(project.ownerCode, game.country);
  assert.ok(project.plan.monthlyCost > 0);
  assert.ok(project.plan.durationDays >= 180);
  assert.equal(project.plan.plannedAt, patch.game.gameDate);
  assert.equal(project.plan.effects[0].stat, "stability");
  assert.equal(project.funding, "normal");
  assert.equal(project.progress, 0);
  assert.equal(patch.actions[1].status, "planned");
});

test("real-time letters go into the existing ordinary thread only, keep the last pending request, and survive log projection", () => {
  const prior = { id: "chat", countries: [catalog[1]], title: "Trade", messages: [
    { id: "leader", speaker: "Spain", role: "leader", text: "Good morning.", time: game.gameDate },
  ] };
  const chats = normalizeChats([{ ...prior, id: "council", institutionId: "test" },
    { ...prior, events: eventsFromLegacyChat(prior) }]);
  const a = letter("a"), b = letter("b");
  const state = stateOf([a, b], chats);
  const patch = nextDay(state);
  const result = applyClockActions(state, patch, [item(a), item(b)], { catalog });
  assert.equal(result.length, 1);
  assert.equal(patch.chats.length, 2);
  assert.equal(patch.chats[0].id, "chat");
  assert.deepEqual(patch.actions.map(r => r.status), ["resolved", "planned"]);
  const [thread, council] = normalizeChats(patch.chats);
  assert.equal(council.messages.length, 1);
  const sent = thread.messages.at(-1);
  assert.ok(isChatReplyRequest(sent));
  assert.equal(sent.text, a.chatStarter);
  assert.equal(sent.time, patch.game.gameDate);
  assert.equal(thread.messages.length, 2);
  const restored = { ...state, ...patch, actions: [a], chats: [thread, council] };
  const again = nextDay(restored);
  applyClockActions(restored, again, [item(a)], { catalog });
  assert.equal(again.actions[0].status, "resolved");
  assert.ok(!again.chats);
});

test("a group needs all exact recipients, accepts translated names, and never opens a thread with self", () => {
  const rows = [letter("unknown", ["Spain", "Missing"]), letter("self", ["Portugal"]), letter("ok", ["Испания", "FRA"])];
  const state = stateOf(rows);
  const patch = nextDay(state);
  const result = applyClockActions(state, patch, rows.map(row => item(row)), { catalog });
  assert.deepEqual(result.map(r => r.issue), ["turn", "turn", ""]);
  assert.equal(patch.chats.length, 1);
  assert.deepEqual(patch.chats[0].countries.map(c => c.name), ["Spain", "France"]);
  assert.ok(isChatReplyRequest(patch.chats[0].messages[0]));
});

test("latest state wins on change or removal and on an unassessed target", () => {
  const a = order("A"), b = order("B"), c = order("C");
  const state = { ...stateOf([{ ...a, text: "Changed" }, c]), world: { ...world, countryStats: {} } };
  const patch = nextDay(state);
  const results = applyClockActions(state, patch, [item(a), item(b), item(c)]);
  assert.equal(results.length, 1);
  assert.equal(results[0].issue, "turn");
  assert.equal(patch.events.length, 0);
  assert.ok(!patch.actions);
  const saved = stateOf([a]);
  const anotherDay = nextDay(saved);
  const stale = item(a);
  stale.context.actor = "different government";
  assert.equal(applyClockActions(saved, anotherDay, [stale])[0].issue, "review");
  assert.ok(!anotherDay.actions);
});

test("only exact, unique and well-formed decisions are accepted, in any response order", async () => {
  const rows = [order("a"), order("b"), order("c")];
  const state = stateOf(rows);
  const response = decisions => resolveClockOrders(rows, state, signal, async () => ({ toolInput: { decisions } }), allowed);
  const partial = await response([choice("A1"), choice("A1"), choice("A3"), choice("unknown")]);
  assert.deepEqual([...partial.keys()], ["c"]);
  assert.equal((await response([choice("A1", { direction: "increase" }), choice("A2", { amounts: 4000 })])).size, 0);
  const all = await response([choice("A2"), choice("A1"), choice("A3")]);
  assert.deepEqual([...all.keys()], ["a", "b", "c"]);
  const schema = await response([choice("A2", { effect: "readiness" }), choice("A3", { duration: 90 })]);
  assert.equal(schema.size, 0);
  assert.equal(await resolveClockOrders(rows, state, signal, () => "{broken", allowed), null);
  const plain = await resolveClockOrders(rows, state, signal, () => JSON.stringify({ decisions: [choice("A2")] }), allowed);
  assert.deepEqual([...plain.keys()], ["b"]);
});

test("ordinary processing respects background allowance and excludes unrelated private data", async () => {
  const rows = [order("local-id", { title: "Test instruction" })];
  const state = stateOf(rows, [{ messages: [{ text: "Private letter" }] }]);
  state.events.push({ title: "Foreign cabinet", playerRelated: true, audience: ["Spain"] });
  state.world = { ...world, projects: [{ name: "Classified", ownerCode: "Spain" }] };
  const request = JSON.stringify(decisionInput(rows, state));
  assert.doesNotMatch(request, /Private letter|Classified|local-id|Foreign cabinet/);
  assert.match(request, /Sample directive/);
  const forbidden = () => assert.fail("request not permitted");
  assert.equal(await resolveClockOrders(rows, state, signal, forbidden, () => ({ allowed: false })), null);
  assert.equal(await resolveClockOrders([], state, signal, forbidden, allowed), null);
  assert.equal(await resolveClockOrders(rows, { ...state, game: { ...game, humanCountries: ["Spain"] } }, signal, forbidden, allowed), null);
});

test("the same day's public and private results have one card each and retain their audience after loading", () => {
  const announced = order("schools"), internal = order("staff"), old = order("legacy");
  const state = stateOf([announced, internal, old]);
  const patch = nextDay(state);
  applyClockActions(state, patch, [
    item(announced, { visibility: "public", title: "Schools open" }),
    item(internal, { visibility: "private", title: "Internal guidance" }),
    item(old, { title: "Earlier report" }),
  ]);
  const events = normalizeEvents(patch.events);
  const own = newsFeeds(events, patch.game.gameDate, game.country);
  assert.equal(own.all.length, 3);
  assert.ok(own.all.every(isOrderResult));
  assert.deepEqual(own.world.map(e => e.title), ["Schools open"]);
  assert.deepEqual(own.personal.map(e => e.title), ["Earlier report", "Internal guidance"]);
  assert.equal(own.world[0].audience, undefined);
  const foreign = newsFeeds(events, patch.game.gameDate, "Spain");
  assert.deepEqual(foreign.all, own.world);
  assert.deepEqual(events.filter(e => mayReadEvent(e, undefined)), own.world);
  assert.equal(mayReadEvent({ audience: "Spain" }, "Spain"), false);
  assert.deepEqual(newsFeeds(events, patch.game.gameDate, "Spain", new Set([events[0].id])).all, []);
  const previous = newsAlerts(null, { personal: [], world: [] }, game.gameDate, true);
  const next = newsAlerts(previous, own, patch.game.gameDate, true);
  assert.equal(next.queue.length, 3);
  assert.equal(newsAlerts(next, own, patch.game.gameDate, true).queue.length, 3);
  assert.deepEqual(newsAlerts(next, foreign, patch.game.gameDate, true).queue, own.world);
  assert.deepEqual(newsAlerts(previous, own, patch.game.gameDate, false).queue, own.personal);
});

test("restricted work, refusals and private diplomatic agreements cannot be published by a response", () => {
  const rows = [order("road"), order("denied"), order("memo", { source: "diplomacy", participants: ["Spain"] })];
  const state = stateOf(rows);
  const patch = nextDay(state);
  applyClockActions(state, patch, [
    item(rows[0], { visibility: "public", outcome: "project", duration: 180 }),
    item(rows[1], { visibility: "public", outcome: "refused" }),
    item(rows[2], { visibility: "public" }),
  ]);
  assert.equal(patch.events.length, 3);
  assert.ok(patch.events.every(e => e.audience?.[0] === game.country));
  assert.deepEqual(newsFeeds(patch.events, patch.game.gameDate, "Spain").all, []);
});

test("a legacy decision defaults to private and an unrecognized classification is rejected", async () => {
  const rows = [order("one"), order("two"), order("three")];
  const answer = await resolveClockOrders(rows, stateOf(rows), signal, async () => ({ toolInput: { decisions: [
    choice("A1", { visibility: "public" }), choice("A2"), choice("A3", { visibility: "everyone" }),
  ] } }), allowed);
  assert.deepEqual([...answer.values()].map(answer => answer.visibility), ["public", "private"]);
});

test("a later decision card does not release the next queued letter to the same government", () => {
  const b = letter("second");
  const thread = { id: "thread", countries: [catalog[1]], title: "Trade", messages: [
    { id: "first", speaker: "Portugal", role: "user", text: "Hello", replyRequest: "letter" },
    { id: "msg-call-9", speaker: "Spain", role: "leader", text: "Please join us." },
  ] };
  const state = stateOf([b], normalizeChats([thread]));
  const pending = nextDay(state);
  assert.deepEqual(applyClockActions(state, pending, [item(b)], { catalog }), []);
  assert.ok(!pending.chats);
  thread.messages.push({ id: "response", role: "leader", speaker: "Spain", text: "Good evening." });
  const ready = stateOf([b], normalizeChats([thread]));
  const sent = nextDay(ready);
  assert.equal(applyClockActions(ready, sent, [item(b)], { catalog }).length, 1);
  assert.equal(sent.chats[0].messages.at(-1).id, "clock-letter-second");
});

test("a confirmed early batch is a single player request and the transport rechecks the budget", async () => {
  const rows = [order("a")];
  const state = stateOf(rows);
  const calls = [];
  const call = async (prompt, messages, options) => {
    calls.push(options);
    return { toolInput: { decisions: [choice("A1")] } };
  };
  const last = { allowed: false, reason: "cap", left: 3, resetAt: 123 };
  const allowance = direct => direct ? { ...last, allowed: true, reason: "" } : last;
  assert.deepEqual(await resolveClockOrders(rows, state, signal, call, allowance), { deferred: last });
  assert.equal(calls.length, 0);
  assert.equal((await resolveClockOrders(rows, state, signal, call, allowance, true)).size, 1);
  assert.equal(calls[0].requestKind, "player");
  assert.equal(calls[0].singleSubmission, true);
  assert.equal(calls[0].requestTask, "clockOrders");
  assert.equal((await resolveClockOrders(rows, state, signal, call, allowed)).size, 1);
  assert.equal(calls[1].requestKind, "background");
});

test("real-time suggestions and funded orders share the active country's assessed military figures", async () => {
  const a = order("course"), b = order("refit"), c = order("immediate");
  const state = stateOf([a, b, c]);
  state.world = normalizeWorldState({ ...state.world, polityOverrides: {
    Portugal: { name: "Portugal", status: "active", military: { quality: 68, technology: 66 } },
  }, countryStats: { Portugal: { ...world.countryStats.Portugal, military: { spending: 3 } } } });
  const input = decisionInput([a, b], state);
  assert.equal(input.indicators.quality, 68);
  assert.equal(input.indicators.technology, 66);
  assert.equal(input.indicators.readiness, undefined);
  const scope = clockSuggestionScope(state);
  assert.match(scope, /Continuous time is enabled/);
  assert.match(scope, /Troop quality/);
  assert.doesNotMatch(scope, /Readiness|Sample directive/);
  const rows = [choice("A1", { outcome: "project", effect: "quality", duration: 90 }),
    choice("A2", { outcome: "project", effect: "technology", duration: 180 }),
    choice("A3", { effect: "quality" })];
  const answers = await resolveClockOrders(state.actions, state, signal, () => ({
    toolInput: JSON.stringify({ decisions: rows }),
  }), allowed);
  assert.deepEqual([...answers.keys()], [a.id, b.id]);
  const patch = nextDay(state);
  const results = applyClockActions(state, patch, [item(a, answers.get(a.id)), item(b, answers.get(b.id))]);
  assert.deepEqual(results.map(r => r.issue), ["", ""]);
  assert.deepEqual(patch.world.projects.map(row => row.plan.effects[0].stat).sort(), ["military.quality", "military.technology"]);
  assert.equal(patch.world.countryStats.Portugal.military.quality, undefined);
  assert.ok(patch.world.projects.every(p => p.plan.monthlyCost > 0 && !p.progress));
  assert.ok(patch.actions.some(row => row.id === c.id && row.status === "planned"));
});

test("two letters waiting on one government leave the delivery slots open for other threads", () => {
  const orders = [letter("one"), letter("two"), letter("three", ["France"]), letter("four", ["France","Spain"])];
  const pending = normalizeChats([{ id: "original", countries: [catalog[1]], title: "Trade", messages: [
    { id: "prior", speaker: "Portugal", role: "user", text: "Meet next week?", replyRequest: "letter" },
  ] }]);
  const state = stateOf(orders, pending), patch = nextDay(state);
  const completed = applyClockActions(state, patch, orders.map(row => item(row)), { catalog });
  assert.deepEqual(completed.map(r => r.row.id), ["three","four"]);
  assert.deepEqual(patch.actions.map(r => r.status), ["planned","planned","resolved","resolved"]);
  const clear = stateOf(orders);
  assert.equal(applyClockActions(clear, nextDay(clear), orders.map(row => item(row)), { catalog }).length, 2);
});

test("a legacy queue without timestamps keeps its identity across the two reads of a clock day", () => {
  const raw = [{ id: "older", text: "Administrative order" }, "Legacy text", "Legacy text"];
  const first = normalizeActions(raw);
  assert.equal(first[0].id, "older");
  assert.notEqual(first[1].id, first[2].id);
  assert.deepEqual(normalizeActions(first), first);
  const latest = stateOf(normalizeActions(raw));
  const patch = nextDay(latest);
  const result = applyClockActions(latest, patch, first.map(row => item(row)));
  assert.equal(result.length, 3);
  assert.ok(patch.actions.every(x => x.status === "resolved"));
  assert.equal(patch.events.length, 3);
  assert.ok(normalizeActionEntry({ text: "New order" }).createdAt);
  const edited = stateOf(normalizeActions([{ id: "older", text: "Different order" }]));
  assert.equal(applyClockActions(edited, nextDay(edited), [item(first[0])]).length, 0);
});

test("orders use local map labels, current control and the longer district name in unspaced text", async () => {
  await Promise.all(["ru", "zh", "da"].map(loadRegionLabels));
  const regions = [
    { id: "BLR.5_1", name: "Minsk", owner: "Belarus" },
    { id: "BLR.7_1", name: "Minsk", owner: "Belarus" },
    { id: "RUS.43_1", name: "Moscow City", owner: "Russia" },
    { id: "RUS.44_1", name: "Moskva", owner: "Russia" },
  ];
  const state = { ...world, regionOwnershipOverrides: { "BLR.5_1": "North" }, regionSovereigntyOverrides: { "BLR.5_1": "Belarus" } };
  const names = (language, text) => decisionInput([order("local", { text })], {
    game, world: { ...state, language }, regions,
  }).mentionedRegions;
  assert.deepEqual(names("ru", "МИНСКАЯ ОБЛАСТЬ, затем Минск."), [
    { name: "Минская область", controller: "North", sovereign: "Belarus", contested: false },
    { name: "Минск", controller: "Belarus", sovereign: "Belarus", contested: false },
  ]);
  assert.deepEqual(names("zh", "对莫斯科州的学校进行调查。").map(r => r.name), ["莫斯科州"]);
  assert.deepEqual(names("zh", "莫斯科和莫斯科州").map(r => r.name), ["莫斯科", "莫斯科州"]);
  assert.equal(names("en", "Minsk Region").length, 1);
  assert.equal(names("en", "Minsk").at(0).controller, "Belarus");
  assert.deepEqual(names("da", "Moskva").map(r => r.controller), ["Russia"]);
});

test("region mentions respect scenario aliases, word boundaries, shared names and the context limit", () => {
  const regions = ["Port", "Green Hill", "Port", "Harbour", "Málaga"].map((name, i) => ({ id: "R" + i, name, country: "South" }));
  const places = (text, renames) => decisionInput([order("test", { text })], {
    game, world: { ...world, regionRenames: renames }, regions,
  }).mentionedRegions;
  assert.deepEqual(places("port or harbourmaster"), []);
  assert.deepEqual(places("Old Port and Malaga", { R1: "Old Port" }).map(r => r.name), ["Old Port", "Málaga"]);
  assert.deepEqual(places("Old Port", { R3: "After rename" }), []);
  const many = Array.from({ length: 19 }, (_, i) => ({ id: "Z" + i, name: "District " + i }));
  const rows = [order("a", { text: many.map(r => r.name).reverse().join(", ") })];
  const found = decisionInput(rows, { game, world, regions: many }).mentionedRegions;
  assert.equal(found.length, 12);
  assert.equal(found[0].name, "District 18");
});

test("custom translated names and renamed regions can change without rebuilding a campaign", () => {
  const regions = [{ id: "A", name: "Lagoon County", bakedOwner: "North" }];
  const regionRenames = {};
  const data = { game, regions, world: { ...world, regionRenames }, translate: () => "Côte du lac" };
  const names = text => decisionInput([order("local", { text })], data).mentionedRegions;
  assert.equal(names("Cote du lac").at(0).controller, "North");
  regionRenames.A = "Nouvelle ville";
  assert.equal(names("Nouvelle ville").at(0).name, "Nouvelle ville");
  regionRenames.A = "Lake District";
  assert.deepEqual(names("Nouvelle ville"), []);
  assert.equal(names("Lake District").at(0).name, "Lake District");
  assert.doesNotMatch(JSON.stringify(decisionInput([order("local")], data)), /translate|Lake District/);
});

test("a country in parentheses can identify a namesake or a short local label without guessing", () => {
  const regions = [
    { id: "p", name: "Central", bakedOwner: "North" }, { id: "q", name: "Central", bakedOwner: "West" },
    { id: "r", name: "Во", bakedOwner: "Switzerland" },
    { id: "x", name: "West", bakedOwner: "Other" },
  ];
  const state = { game, world: { ...world, regionSovereigntyOverrides: { p: "East" } }, regions,
    translate: name => ({ East: "Восток", Switzerland: "Швейцария" })[name] };
  const names = text => decisionInput([order("same", { text })], state).mentionedRegions;
  assert.deepEqual(names("Во всех школах Central"), []);
  assert.equal(names("Во").at(0).sovereign, "Switzerland");
  assert.equal(names("Школы в регионе Во (Швейцария)").at(0).controller, "Switzerland");
  assert.equal(names("Schools in Central (Восток)").at(0).controller, "North");
  assert.equal(names("Central（West）").at(0).controller, "West");
  assert.deepEqual(names("Central (South)"), []);
  state.world.regionSovereigntyOverrides = { p: "West" };
  assert.deepEqual(names("Central (West)"), []);
});
