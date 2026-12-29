/*! Open Historia — display a saved Advisor task report without changing it. AGPL-3.0-or-later. */
import { TURN_RUNNING_NOTE } from "../AI/simulationStatus.js";

const list = (value) => Array.isArray(value) ? value : [];
const turnReasons = [
  TURN_RUNNING_NOTE,
  "The turn changed. Review this item before proceeding.",
  "The turn is still running. Review this item when it ends.",
];

// Keep authored titles in their original language. Older messages persist
// the whole line, including the quotes around the proposal's title.
export const carryProblemText = (text, translate = (value) => value) => {
  const line = String(text ?? "");
  if (!line) return "";
  for (const reason of turnReasons) {
    if (line.endsWith(": " + reason)) {
      return line.slice(0, -reason.length) + (translate(reason) || reason);
    }
  }
  const quoted = /^("[\s\S]*": )(.+)$/.exec(line);
  if (quoted) return quoted[1] + (translate(quoted[2]) || quoted[2]);
  return translate(line) || line;
};

// Matches advisorActionReview.planApprovedAdvisorAction. A cancelled order
// is not evidence that the player still wants the action carried out.
const confirmed = (proposal, receipt) => {
  if (!proposal?.id || !receipt) return false;
  const operation = proposal.operation || "create";
  const expected = operation === "edit" ? "updated" : operation === "remove" ? "removed" : "queued";
  const target = operation === "create" ? proposal.actionId : proposal.targetId;
  return receipt.status === expected && (!target || !receipt.actionId || target === receipt.actionId);
};

export const advisorCarryReport = (message) => {
  const receipts = list(message?.carriedOut);
  const actions = message?.actionReceipts ?? {};
  let success = receipts.some((entry) => entry?.ok === true);
  // The old refusal carries no proposal ID. Only retire it when the exact
  // displayed label can be attributed to an acknowledged action. Never match
  // on a substring, or discard a letter failure because an order succeeded.
  const resolved = new Map();
  for (const proposal of list(message?.actionProposals)) {
    const done = confirmed(proposal, actions[proposal?.id]);
    if (done) success = true;
    const label = proposal?.title || proposal?.text || proposal?.targetId;
    if (!label) continue;
    for (const reason of turnReasons) {
      const refusal = `"${label}": ${reason}`;
      resolved.set(refusal, done && resolved.get(refusal) !== false);
    }
  }
  const problems = list(message?.carryOutProblems).filter((line) =>
    typeof line === "string" && line.trim() && !resolved.get(line));
  const incomplete = problems.length > 0 || receipts.some((entry) => entry?.ok !== true);
  const failed = incomplete && !success;
  const mixed = incomplete && success;
  const title = failed ? "Not completed" : mixed ? "Partially completed" : "Done by your advisor";
  // Actions have their own cards. Never manufacture a duplicate receipt here.
  return { receipts, problems, title, failed, mixed };
};
