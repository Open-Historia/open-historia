import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseAdvisorReply } from "./advisorReply.js";
import { buildIntelligenceDrafts, intelligencePreview } from "./advisorIntelligenceDrafts.js";
import { applyReviewedIntelligence } from "./advisorIntelligenceCommit.js";
import { completeAdvisorActionReply } from "./advisorActionCompleteness.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { buildAdvisorIntelligenceContext } from "../AI/advisorIntelligenceContext.js";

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
