// Orders the advisor submitted on its own, carrying out the player's task
// (AI/advisorCarryOut.js): the same approval as the Proceed button, the order
// marked as the advisor's so every list shows it in the advisor's colour, and
// still the player's to cancel.
// Run: node --test src/Game/GameUI/advisorActionByAdvisor.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { planApprovedAdvisorAction, planCancelApprovedAdvisorAction } from "./advisorActionReview.js";
import { normalizeActionEntry, normalizeActions } from "../../runtime/gameState.js";

const MESSAGE = "advisor-reply-abcdef0123";
const create = { id: "proposal-1", actionId: `action-${MESSAGE}-1`, operation: "create", title: "Mobilise", text: "Call up the reserves.", kind: "action" };
const edit = { id: "proposal-2", actionId: `action-${MESSAGE}-2`, operation: "edit", targetId: "mine-1", text: "Only the first class." };
const queue = () => [{ id: "mine-1", title: "Reserves", text: "Call up everyone.", kind: "action", source: "manual", status: "planned" }];

test("an order the advisor submits is marked as its own; one the player approves is not", () => {
  const byAdvisor = planApprovedAdvisorAction(queue(), create, normalizeActionEntry, { byAdvisor: true });
  const created = byAdvisor.next.find((order) => order.id === create.actionId);
  assert.equal(created.byAdvisor, true);
  assert.equal(created.source, "advisor");
  assert.equal(byAdvisor.receipt.status, "queued");
  const approved = planApprovedAdvisorAction(queue(), create, normalizeActionEntry);
  assert.equal(approved.next.find((order) => order.id === create.actionId).byAdvisor, undefined);
});

test("an order the advisor changes becomes the advisor's; the rest of the queue is untouched", () => {
  const changed = planApprovedAdvisorAction(queue(), edit, normalizeActionEntry, { byAdvisor: true });
  const order = changed.next.find((entry) => entry.id === "mine-1");
  assert.equal(order.byAdvisor, true);
  assert.equal(order.text, "Only the first class.");
  const byPlayer = planApprovedAdvisorAction(queue(), edit, normalizeActionEntry);
  assert.equal(byPlayer.next.find((entry) => entry.id === "mine-1").byAdvisor, undefined);
});

test("the player can still cancel the advisor's order from its card", () => {
  const { next } = planApprovedAdvisorAction([], create, normalizeActionEntry, { byAdvisor: true });
  const cancelled = planCancelApprovedAdvisorAction(next, create);
  assert.equal(cancelled.next.some((order) => order.id === create.actionId), false);
  assert.equal(cancelled.receipt.status, "cancelled");
});

test("the mark survives the queue being read and saved, and only a true one counts", () => {
  const [kept, notMarked, wrongType] = normalizeActions([
    { id: "a", title: "A", text: "A", byAdvisor: true },
    { id: "b", title: "B", text: "B" },
    { id: "c", title: "C", text: "C", byAdvisor: "yes" },
  ]);
  assert.equal(kept.byAdvisor, true);
  assert.equal("byAdvisor" in notMarked, false);
  assert.equal("byAdvisor" in wrongType, false);
});

test("the Actions board and the advisor's cards draw the advisor's orders in its colour", () => {
  const actions = readFileSync(new URL("./actions.jsx", import.meta.url), "utf8");
  assert.match(actions, /backgroundColor: normalized\.byAdvisor \? ADVISOR_DONE_TINT/);
  assert.match(actions, /Submitted by your advisor/);
  const advisor = readFileSync(new URL("./advisor.jsx", import.meta.url), "utf8");
  assert.match(advisor, /background: byAdvisor \? ADVISOR_DONE_TINT/);
  const look = readFileSync(new URL("./advisorDoneLook.js", import.meta.url), "utf8");
  assert.match(look, /rgba\(43,193,243,/, "the accent, #2bc1f3");
});
