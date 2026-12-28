/*! Open Historia — Advisor task report tests. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";

import { TURN_RUNNING_NOTE } from "../AI/simulationStatus.js";
import { advisorCarryReport, carryProblemText } from "./advisorCarryReport.js";

const sent = { kind: "letter", to: ["Amber"], ok: true, error: "" };
const blocked = { kind: "letter", to: ["Amber", "Blue"], ok: false, error: TURN_RUNNING_NOTE };
const proposal = { id: "proposal-2", title: 'Review "Spring": first draft', operation: "create", actionId: "a-2" };
const queued = { status: "queued", actionId: proposal.actionId };
const refusal = `"${proposal.title}": ${TURN_RUNNING_NOTE}`;
const done = {
  actionProposals: [proposal],
  actionReceipts: { [proposal.id]: queued },
  carryOutProblems: [refusal],
};

test("the title and status distinguish success, total failure and partial completion", () => {
  for (const [carriedOut, carryOutProblems, title, failed, mixed] of [
    [[sent], [], "Done by your advisor", false, false],
    [[blocked, blocked], [], "Not completed", true, false],
    [[], [refusal], "Not completed", true, false],
    [[sent, blocked], [], "Partially completed", false, true],
    [[sent], ["An unrelated error."], "Partially completed", false, true],
  ]) {
    assert.deepEqual(advisorCarryReport({ carriedOut, carryOutProblems }), {
      receipts: carriedOut, problems: carryOutProblems, title, failed, mixed,
    });
  }
});

test("action receipts do not create a second card, and only the old refusal for that proposal is removed", () => {
  for (const message of [null, {}, { actionProposals: [proposal] }, done]) {
    const report = advisorCarryReport(message);
    assert.deepEqual(report.receipts, []);
    assert.deepEqual(report.problems, []);
    assert.equal(report.failed || report.mixed, false);
  }
  const other = [TURN_RUNNING_NOTE, `"Different": ${TURN_RUNNING_NOTE}`, refusal + " Extra.", '"Review": unavailable'];
  const message = { ...done, carriedOut: [blocked], carryOutProblems: [refusal, ...other] };
  const original = JSON.stringify(message);
  const report = advisorCarryReport(message);
  assert.deepEqual(report.problems, other);
  assert.deepEqual(report.receipts, [blocked]);
  assert.equal(report.title, "Partially completed");
  assert.equal(report.mixed, true);
  assert.equal(JSON.stringify(message), original);
});

test("edit and remove match the target rather than the generated action ID, with text or target fallback", () => {
  for (const [operation, status, text] of [["edit", "updated", "Revise plan"], ["remove", "removed", ""]]) {
    const item = { ...proposal, operation, title: "", text, targetId: "old" };
    const problem = `"${text || item.targetId}": ${TURN_RUNNING_NOTE}`;
    const report = advisorCarryReport({
      actionProposals: [item], actionReceipts: { [item.id]: { status, actionId: item.targetId } },
      carryOutProblems: [problem], carriedOut: [blocked],
    });
    assert.deepEqual(report.problems, []);
    assert.equal(report.mixed, true);
  }
});

test("missing, mismatched and cancelled receipts do not hide failures, nor does an ambiguous title", () => {
  for (const actionReceipts of [
    {}, { unrelated: queued }, { [proposal.id]: { ...queued, status: "cancelled" } },
    { [proposal.id]: { ...queued, actionId: "different" } },
    { [proposal.id]: { ...queued, status: "removed" } },
  ]) {
    const report = advisorCarryReport({ ...done, actionReceipts });
    assert.deepEqual(report.problems, [refusal]);
    assert.equal(report.failed, true);
  }
  const other = { ...proposal, id: "proposal-3", actionId: "a-3" };
  const ambiguous = advisorCarryReport({ ...done, actionProposals: [proposal, other] });
  assert.deepEqual(ambiguous.problems, [refusal]);
  assert.equal(ambiguous.mixed, true);
});

test("translate each reason independently, keeping the title intact and the new review notices visible", () => {
  const reasons = [
    TURN_RUNNING_NOTE,
    "The turn changed. Review this item before proceeding.",
    "The turn is still running. Review this item when it ends.",
    "It could not be sent.",
  ];
  const prefix = `"${proposal.title}": `;
  for (const reason of reasons) {
    const translate = (key) => key === reason ? "Причина" : undefined;
    assert.equal(carryProblemText(reason, translate), "Причина");
    assert.equal(carryProblemText(prefix + reason, translate), prefix + "Причина");
    assert.equal(carryProblemText(prefix + "Unknown", translate), prefix + "Unknown");
    const report = advisorCarryReport({ ...done, carryOutProblems: [prefix + reason] });
    // A confirmed order supersedes each recognized turn refusal only.
    assert.deepEqual(report.problems, reason === "It could not be sent." ? [prefix + reason] : []);
    assert.deepEqual(advisorCarryReport({ ...done, actionReceipts: {}, carryOutProblems: [prefix + reason] }).problems, [prefix + reason]);
  }
});
