/*! Open Historia — a clock day with player commands. AGPL-3.0-or-later. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionContext, clockRoute } from "../../runtime/clockActions.js";
import { clockPatch, dayPlan } from "../../runtime/continuousDay.js";
import { newsAlerts, newsFeeds } from "../../runtime/clockNews.js";
import { eventsFromLegacyChat, isChatReplyRequest } from "../../runtime/chatThreads.js";
import { normalizeActionEntry, normalizeChats, normalizeWorldState } from "../../runtime/gameState.js";
import { applyClockActions } from "./clockActionApply.js";
import { decisionInput, resolveClockOrders } from "./clockDecisions.js";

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
