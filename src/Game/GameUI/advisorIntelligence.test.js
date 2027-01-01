import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseAdvisorReply } from "./advisorReply.js";
import { buildIntelligenceDrafts, intelligencePreview } from "./advisorIntelligenceDrafts.js";
import { applyDeskIntelligence, applyReviewedIntelligence } from "./advisorIntelligenceCommit.js";
import { completeAdvisorActionReply } from "./advisorActionCompleteness.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { buildAdvisorIntelligenceContext } from "../AI/advisorIntelligenceContext.js";
import { expulsionPatch, exposureUpdate } from "../AI/agentExpulsion.js";

const game = { country: "Russia", gameDate: "2016-01-01" };
const world = normalizeWorldState(JSON.parse(readFileSync(new URL("../../../server/seed/default/world.json", import.meta.url))));
const fence = rows => "Нужна проверка.\n```inteldraft\n" + JSON.stringify(rows) + "\n```";
const place = { type: "deploy", target: "Казахстан", focus: "economy" };
const review = (order, w = world) => intelligencePreview(order, w, game.country);
const confirm = (order, w = world) => applyReviewedIntelligence(w, game, review(order, w));

test("an Intelligence card is inert until confirmed, never a deployment or generic action", async () => {
  const snapshot = structuredClone(world);
  const reply = fence([place]);
  assert.equal(parseAdvisorReply(reply, { streaming: true }).intelligenceDrafts, undefined);
  const parsed = parseAdvisorReply(reply);
  assert.deepEqual(parsed.intelligenceDrafts, [place]);
  assert.equal(parsed.text, "Нужна проверка.");
  assert.equal(parsed.deployments, null);
  const completion = await completeAdvisorActionReply({ reply, canPropose: true, check: () => assert.fail() });
  assert.equal(completion.status, "skipped");
  const reviewed = review(place);
  assert.equal(reviewed.country, "Kazakhstan");
  assert.deepEqual(snapshot, world);
  const next = normalizeWorldState(applyReviewedIntelligence(world, game, reviewed));
  assert.equal(next.spies[0].target, "Kazakhstan");
  assert.equal(next.spies[0].focus, "economy");
  assert.equal(next.projects.length, world.projects.length + 1);
  assert.deepEqual(next.institutions, world.institutions);
  assert.throws(() => applyReviewedIntelligence(next, game, reviewed));
  assert.throws(() => applyReviewedIntelligence(world, { ...game, country: "Spain" }, reviewed));
  assert.equal(review({ ...place, target: "哈萨克斯坦" }).country, "Kazakhstan");
  for (const target of ["Россия", "Каз", "Unknown"]) assert.throws(() => review({ ...place, target }));
});

test("one current network supports focus, assignment, cancellation and recall with fresh state", () => {
  let w = confirm(place);
  const agentId = w.spies[0].id;
  const before = review({ type: "recall", agentId }, w);
  w = confirm({ type: "focus", agentId, focus: "research" }, w);
  assert.equal(w.spies[0].focus, "research");
  assert.throws(() => applyReviewedIntelligence(w, game, before));
  const order = { type: "mission", agentId, kind: "operation", instructions: "Оценить изменения в торговле." };
  w = confirm(order, w);
  assert.equal(w.spies[0].mission.instructions, order.instructions);
  assert.throws(() => review(order, w));
  const brief = buildAdvisorIntelligenceContext({ world: w, game, question: "Казахстан", unseen: new Set(), intercepts: {} });
  assert.ok(brief.includes(agentId) && brief.includes("research") && brief.includes("operation"));
  w = confirm({ type: "cancel", agentId }, w);
  assert.ok(!w.spies[0].mission);
  w = confirm({ type: "recall", agentId }, w);
  assert.equal(w.spies[0].status, "recalled");
  assert.throws(() => review(order, w));
});

test("counterintelligence restricts orders to visible cases and never discloses a hidden identity", () => {
  const agentId = "foreign";
  const sample = patch => ({ ...world, spies: [{ id: agentId, owner: "Spain", target: "Russia", status: "discovered", ...patch }] });
  for (const patch of [{ status: "active" }, { identified: false }, { target: "Cuba" }, { owner: "" }]) {
    assert.throws(() => review({ type: "expel", agentId }, sample(patch)));
  }
  assert.throws(() => review({ type: "recall", agentId }, sample({})));
  assert.equal(confirm({ type: "expel", agentId }, sample({})).spies[0].status, "exposed");
  const turned = confirm({ type: "turn", agentId, story: "А" }, sample({}));
  assert.equal(turned.spies[0].status, "turned");
  assert.equal(confirm({ type: "story", agentId, story: "Б" }, turned).spies[0].coverStory, "Б");
});

test("no invented authority, silent overwrites, raw incomplete blocks or excess agents", () => {
  const problems = [];
  assert.deepEqual(buildIntelligenceDrafts([{ ...place, owner: "Other" }, { ...place, focus: "x" }, place, place], problems), [place]);
  assert.equal(problems.length, 3);
  assert.equal(parseAdvisorReply(fence([place]).slice(0, -3)).text, "Нужна проверка.");
  assert.ok(!parseAdvisorReply(fence([place]).slice(0, -3)).intelligenceDrafts);
  const dual = parseAdvisorReply(fence([place]) + "\n" + fence([{ ...place, target: "Spain" }]));
  assert.equal(dual.intelligenceDrafts.length, 2);
  assert.ok(!dual.text.includes("inteldraft"));
  let w = world;
  for (const target of ["France", "Spain", "Italy"]) w = confirm({ ...place, target }, w);
  assert.throws(() => review(place, w));
});

test("the desk and Advisor share a single roster, preserve another mission and reject stale cancellations", () => {
  const w = confirm(place);
  const a = w.spies[0];
  const pending = { op: "mission", target: "recruit", story: "An interpreter", spy: a.id };
  const cancel = { op: "mission", target: "", spy: a.id };
  const issued = applyDeskIntelligence(w, game, pending, a);
  const receipt = issued.spies[0];
  const another = confirm({ type: "deploy", target: "Spain" }, issued);
  const altered = confirm({ type: "focus", agentId: a.id, focus: "research" }, another);
  const dismissed = applyDeskIntelligence(altered, game, cancel, receipt);
  assert.equal(dismissed.spies.length, 2);
  assert.equal(dismissed.spies[0].mission, null);
  assert.equal(dismissed.spies[0].focus, "research");
  assert.equal(dismissed.spies[1].target, "Spain");
  assert.equal(dismissed.projects.length, altered.projects.length);
  const tomorrow = { ...game, gameDate: "2016-01-02" };
  const fresh = applyDeskIntelligence(dismissed, tomorrow, pending, dismissed.spies[0]);
  assert.equal(fresh.spies[0].mission.orderedAt, tomorrow.gameDate);
  assert.throws(() => applyDeskIntelligence(fresh, tomorrow, cancel, receipt));
  assert.throws(() => applyDeskIntelligence(issued, game, pending, a));
  assert.throws(() => applyDeskIntelligence(issued, { ...game, country: "Spain" }, cancel, receipt));
  const lost = { ...issued, spies: [{ ...receipt, status: "exposed" }] };
  assert.throws(() => applyDeskIntelligence(lost, game, { op: "recall", spy: receipt.id }, receipt));
});

test("the desk and an approved expulsion publish one incident, cite it and lower the same relationship once", () => {
  const agentId = "held-11";
  const sample = { ...world,
    relations: [{ a: "Russia", b: "Spain", score: -45, status: "strained" }],
    spies: [{ id: agentId, owner: "Spain", target: game.country, status: "discovered", identified: true }],
  };
  const emit = (after, before = sample) => expulsionPatch({ world: before, game, events: [] }, after, agentId,
    (key, vars) => key.replace(/\{\{(\w+)\}\}/g, (_, field) => vars[field]), key => key);
  const review = confirm({ type: "expel", agentId }, sample);
  const direct = applyDeskIntelligence(sample, game, { op: "expel", spy: agentId }, sample.spies[0]);
  for (const result of [direct, review]) {
    const { world: changed, events } = emit(result);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(event.source, "espionage");
    assert.deepEqual(event.concerns, ["Spain", "Russia"]);
    assert.equal(event.date, game.gameDate);
    assert.ok(!event.audience?.length);
    assert.ok(!JSON.stringify(event).includes(agentId));
    assert.equal(changed.relations[0].score, -65);
    assert.deepEqual(changed.relations[0].sourceEventIds, [event.id]);
    assert.deepEqual(emit(result, changed), { world: result });
  }
  const covert = confirm({ type: "turn", agentId, story: "Confidential" }, sample);
  assert.deepEqual(emit(covert), { world: covert });
  const queued = { a: "Spain", b: "Russia", score: -85 };
  const change = exposureUpdate(sample.spies[0], "notice", {
    world: sample, round: 7, index: 0, updates: [queued], canonical: name => name,
  });
  assert.equal(change.score, -100);
  assert.equal(sample.relations[0].score, -45);
});
