/*! Open Historia — Advisor Action review; proposals are never board writes. AGPL-3.0-or-later. */
import { planAdvisorActionEdits } from "./advisorBlocks.js";
import { repeatedOrder } from "../AI/playerFocus.js";
import { normalizeFiscalIntent, sameFiscalIntent } from "../../runtime/fiscalAction.js";

const nonempty = (value, max = 12000) => typeof value === "string" ? value.trim().slice(0, max) : "";
const MAX_PROPOSALS_PER_REPLY = 24;
const RECEIPT_STATUSES = new Set(["queued", "updated", "removed", "cancelled"]);

// Preserve each machine-readable Action op as a REVIEWABLE message attachment.
// These objects are proposals, never effective Orders. Do not interpret prose
// as commands. A unique reply ID and index become the future canonical order ID.
export const actionProposalsFromReply = (operations, messageId) => {
  if (operations == null) return { proposals: [], problems: [] };
  if (!Array.isArray(operations)) return { proposals: [], problems: ["The Action block must contain a list; no Actions were queued."] };
  if (!/^advisor-reply-[a-z0-9-]{8,80}$/.test(String(messageId || ""))) {
    throw new Error("Advisor reply needs a stable message ID before proposing Actions.");
  }
  if (operations.length > MAX_PROPOSALS_PER_REPLY) {
    return { proposals: [], problems: ["The Action block exceeds the review limit; nothing was queued."] };
  }
  const problems = [];
  const proposals = [];
  operations.forEach((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      problems.push(`Action entry ${index + 1} is not an object.`);
      return;
    }
    if (["id", "title", "text"].some((field) => raw[field] != null && typeof raw[field] !== "string")) {
      problems.push(`Action entry ${index + 1} contains a non-text field.`);
      return;
    }
    if (String(raw.id || "").length > 150 || String(raw.title || "").length > 240 || String(raw.text || "").length > 12000) {
      problems.push(`Action entry ${index + 1} is too long; no truncated Action was offered.`);
      return;
    }
    const targetId = nonempty(raw.id, 150);
    const remove = raw.remove === true;
    const title = nonempty(raw.title, 240);
    const text = nonempty(raw.text, 12000);
    const operation = targetId ? (remove ? "remove" : "edit") : "create";
    if ((!targetId && remove) || (operation !== "remove" && !title && !text)) {
      problems.push(`Action entry ${index + 1} has no usable operation or content.`);
      return;
    }
    const kind = raw.kind === "chat" ? "chat" : "action";
    let fiscalIntent;
    if(raw.fiscalIntent!==undefined){
      try{
        if(operation!=="create"||kind!=="action")throw new Error("requires a new government Action");
        fiscalIntent=normalizeFiscalIntent(raw.fiscalIntent);
      }catch(error){
        problems.push("Action entry "+(index+1)+": "+error.message+"; no fiscal proposal was offered.");
        return;
      }
    }
    proposals.push({
      id: `proposal-${index}`,
      actionId: `action-${messageId}-${index}`,
      operation,
      ...(targetId ? { targetId } : {}),
      ...(title ? { title } : {}),
      ...(text ? { text } : {}),
      ...(operation === "create" ? { kind } : {}),
      ...(fiscalIntent ? { fiscalIntent } : {}),
    });
  });
  return { proposals, problems };
};

// Validate generated Action targets against current native state BEFORE a
// proposal becomes a saved review card. Older conversations are historical
// context, not an authority to edit a resolved or removed order. Proceed still
// rechecks inside the canonical Action mutation queue, because an order may
// resolve between generation and the player's click.
export const reviewAdvisorActionProposals = (operations, messageId, currentActions, { round } = {}) => {
  if (!Array.isArray(currentActions)) {
    throw new Error("Current Actions could not be verified for Advisor proposal review.");
  }
  const { proposals, problems } = actionProposalsFromReply(operations, messageId);
  const valid = [];
  const rejected = [...problems], repeatProblems = [];
  for (const item of proposals) {
    if (item.operation === "create") {
      // Apply the same existing exact-title policy as Proceed, before a
      // redundant card is saved. A benign repeat is not a malformed batch.
      const prior = repeatedOrder(currentActions, item.title, { round });
      if (prior) {
        repeatProblems.push(prior.status === "resolved"
          ? `"${prior.title}" was carried out in a recent skip, so no new proposal was offered.`
          : `"${prior.title}" is already queued (${prior.id}), so no new proposal was offered.`);
      } else valid.push(item);
      continue;
    }
    const matches = currentActions.filter((action) => action?.id === item.targetId);
    if (matches.length !== 1 || matches[0].status !== "planned") {
      rejected.push(`Action proposal ${Number(item.id.slice("proposal-".length)) + 1} was not offered: only an existing queued Action can be edited or removed. A resolved or missing order is historical; new work requires a separate Action proposal and your approval.`);
      continue;
    }
    valid.push(item);
  }
  return { proposals: valid, problems: rejected, repeatProblems };
};

const validateProposal = (proposal) => {
  if (!proposal || typeof proposal !== "object" || Array.isArray(proposal)
      || !/^proposal-\d{1,2}$/.test(proposal.id || "")
      || !/^action-advisor-reply-[a-z0-9-]{8,80}-\d{1,2}$/.test(proposal.actionId || "")) {
    throw new Error("Invalid saved Advisor Action proposal.");
  }
  if (!["create", "edit", "remove"].includes(proposal.operation)) {
    throw new Error("Unsupported Advisor Action operation.");
  }
  if (proposal.operation !== "create" && !nonempty(proposal.targetId, 150)) {
    throw new Error("The proposed Action no longer identifies a target order.");
  }
  if (proposal.operation !== "remove" && !nonempty(proposal.title) && !nonempty(proposal.text)) {
    throw new Error("The proposed Action has no content.");
  }
  if(proposal.fiscalIntent!==undefined){
    if(proposal.operation!=="create"||proposal.kind!=="action")throw new Error("Fiscal intent requires a new government Action.");
    normalizeFiscalIntent(proposal.fiscalIntent);
  }
  return proposal;
};

// Pure planning against the LATEST canonical queue. The caller must perform
// this inside mutateActionsState to prevent stale read/append lost updates.
// `byAdvisor`: the advisor submitted it on its own, carrying out the player's
// task (AI/advisorCarryOut.js), not the player clicking Proceed. The order it
// creates or changes is marked so, and shown in the advisor's colour.
export const planApprovedAdvisorAction = (actions, proposal, normalizeAction, { repeatOf, byAdvisor = false } = {}) => {
  const item = validateProposal(proposal);
  const current = Array.isArray(actions) ? actions : [];
  if (item.operation === "create") {
    const prior = current.find((order) => order.id === item.actionId);
    if (prior) {
      if (prior.source !== "advisor") {
        throw new Error("An order with this proposal ID already exists with different provenance.");
      }
      if (prior.status !== "planned") {
        throw new Error("This Advisor Action has already been resolved and cannot be queued again.");
      }
      if (prior.title !== (item.title || item.text) || prior.text !== (item.text || item.title)
          || prior.kind !== item.kind || !sameFiscalIntent(prior.fiscalIntent,item.fiscalIntent)) {
        throw new Error("An order with this proposal ID already exists with different contents.");
      }
      return { next: current, changed: false, receipt: { status: "queued", actionId: prior.id, title: prior.title } };
    }
  } else {
    const target = current.find((order) => order.id === item.targetId);
    if (!target || target.status !== "planned") {
      throw new Error("The referenced order is missing or no longer awaiting execution. Review the Actions board.");
    }
    if(item.operation==="edit"&&target.fiscalIntent)throw new Error("Cancel this fiscal Action and propose new terms to change its approved financial limit.");
  }

  const raw = item.operation === "create"
    ? { title: item.title, text: item.text, kind: item.kind }
    : item.operation === "edit"
      ? { id: item.targetId, ...(item.title ? { title: item.title } : {}), ...(item.text ? { text: item.text } : {}) }
      : { id: item.targetId, remove: true };
  const plan = planAdvisorActionEdits(current, [raw], (created) => normalizeAction({
    ...created,
    id: item.actionId,
    ...(item.fiscalIntent ? {fiscalIntent:normalizeFiscalIntent(item.fiscalIntent)} : {}),
    ...(byAdvisor ? { byAdvisor: true } : {}),
  }), { repeatOf });
  if (plan.problems.length || plan.items.length !== 1) {
    throw new Error(plan.problems.join(" ") || "The requested Action could not be queued.");
  }
  if (plan.reverts.length) {
    // Deleting pending deployments is not just an Actions JSON edit: it requires
    // map reversion. The standalone review action does not own that transaction.
    throw new Error("This Action also controls a placed unit. Remove it through the Actions panel.");
  }
  return {
    next: byAdvisor && item.operation === "edit"
      ? plan.next.map((order) => (order?.id === item.targetId ? { ...order, byAdvisor: true } : order))
      : plan.next,
    changed: true,
    receipt: {
      status: item.operation === "create" ? "queued" : item.operation === "edit" ? "updated" : "removed",
      actionId: item.operation === "create" ? item.actionId : item.targetId,
      title: plan.items[0].title,
    },
  };
};

// Persist only an acknowledged native result on the originating message. The
// caller must first receive a successful queue write (or detect an existing
// same-ID order). Never mark a proposal accepted based on model prose.
export const recordAdvisorActionReceipt = (entries, threadId, messageId, proposalId, receipt) => {
  if (!Array.isArray(entries) || !RECEIPT_STATUSES.has(receipt?.status)
      || !nonempty(receipt.actionId, 150) || !nonempty(messageId, 140)
      || !/^proposal-\d{1,2}$/.test(String(proposalId || ""))) {
    throw new Error("Malformed Advisor Action receipt.");
  }
  const matching = entries.filter((entry) => entry?.role === "advisor"
    && (entry.threadId || "chief") === threadId && entry.id === messageId);
  if (matching.length !== 1 || !matching[0].actionProposals?.some((proposal) => proposal.id === proposalId)) {
    throw new Error("The original Advisor Action proposal is no longer available.");
  }
  const previous = matching[0].actionReceipts?.[proposalId];
  if (previous) {
    // A newly created Action is explicitly reversible before resolution.
    // Preserve the historical receipt and allow only queued <-> cancelled
    // transitions for that same proposal and stable canonical Action ID.
    const reversibleCreate = matching[0].actionProposals.find((proposal) => proposal.id === proposalId)?.operation === "create";
    const reversibleTransition = reversibleCreate
      && ["queued", "cancelled"].includes(previous.status)
      && ["queued", "cancelled"].includes(receipt.status);
    if (previous.actionId !== receipt.actionId
        || (previous.status !== receipt.status && !reversibleTransition)) {
      throw new Error("This Advisor Action proposal already has a different confirmed receipt.");
    }
    if (previous.status === receipt.status) return entries;
  }
  return entries.map((entry) => entry === matching[0]
    ? { ...entry, actionReceipts: { ...(entry.actionReceipts || {}), [proposalId]: {
      status: receipt.status, actionId: receipt.actionId, title: nonempty(receipt.title, 240),
    } } }
    : entry);
};

// Board truth wins over stale local message UI. A durable receipt says what
// happened historically, not whether its order is still pending this turn.
const matchesProposedOrder = (proposal, action) =>
  action?.id === proposal?.actionId
  && action.title === (proposal.title || proposal.text)
  && action.text === (proposal.text || proposal.title)
  && action.kind === (proposal.kind || "action")
  && action.source === "advisor"
  && sameFiscalIntent(proposal.fiscalIntent,action.fiscalIntent);

export const advisorActionCardState = (proposal, receipt, action, targetAction) => {
  if (proposal?.operation !== "create") {
    if (receipt?.status === "updated" || receipt?.status === "removed") return receipt.status;
    if (!targetAction || targetAction.id !== proposal?.targetId) return "target-unavailable";
    if (targetAction.status === "resolved") return "target-resolved";
    return targetAction.status === "planned" ? "proposed" : "target-unavailable";
  }
  if (action?.id === proposal.actionId) {
    if (!matchesProposedOrder(proposal, action)) return "conflict";
    if (action.status === "planned") return "queued";
    if (action.status === "resolved") return "resolved";
    return "no-longer-queued";
  }
  if (receipt?.status === "cancelled") return "cancelled";
  if (receipt?.status === "queued") return "no-longer-queued";
  return "proposed";
};

// Remove only the exact still-pending, unchanged Action created by this
// proposal. Do not silently undo an already resolved order, a manually edited
// one or a placed-unit order whose map movement requires an atomic revert.
export const planCancelApprovedAdvisorAction = (actions, proposal) => {
  const item = validateProposal(proposal);
  if (item.operation !== "create") {
    throw new Error("Only a newly queued Advisor Action can be cancelled from its proposal card.");
  }
  if (!Array.isArray(actions)) throw new Error("The Actions queue could not be read for cancellation.");
  const current = actions;
  const matches = current.filter((order) => order?.id === item.actionId);
  if (matches.length === 0) throw new Error("This Action is no longer queued. Check the Actions panel.");
  if (matches.length !== 1) throw new Error("Duplicate Action IDs prevent safe cancellation.");
  const order = matches[0];
  if (order.status !== "planned") throw new Error("An already resolved Action cannot be cancelled.");
  if (!matchesProposedOrder(item, order)) {
    throw new Error("The queued Action was changed after approval. Review it in the Actions panel.");
  }
  if (order.unitRevert) {
    throw new Error("This Action also controls a placed unit. Remove it through the Actions panel.");
  }
  const plan = planAdvisorActionEdits(current, [{ id: item.actionId, remove: true }], () => null);
  if (plan.problems.length || plan.items.length !== 1 || plan.reverts.length) {
    throw new Error(plan.problems.join(" ") || "The queued Action could not be safely cancelled.");
  }
  return {
    next: plan.next,
    changed: true,
    receipt: { status: "cancelled", actionId: item.actionId, title: order.title },
  };
};

// The canonical write already validated and saved this receipt. Applying that
// acknowledgement to the visible transcript must never turn successful
// persistence into a false error if React is showing a stale/different thread.
export const mergeAdvisorActionReceiptIntoView = (visible, threadId, messageId, proposalId, receipt) => {
  if (!Array.isArray(visible)) return visible;
  if (!RECEIPT_STATUSES.has(receipt?.status) || !nonempty(receipt.actionId, 150)) {
    throw new Error("Invalid confirmed Advisor Action receipt.");
  }
  const matches = visible.filter((entry) => entry?.role === "advisor"
    && (entry.threadId || "chief") === threadId && entry.id === messageId
    && entry.actionProposals?.some((proposal) => proposal.id === proposalId));
  if (matches.length !== 1) return visible;
  const entry = matches[0];
  const previous = entry.actionReceipts?.[proposalId];
  if (previous?.status === receipt.status && previous.actionId === receipt.actionId) return visible;
  return visible.map((item) => item === entry
    ? { ...item, actionReceipts: { ...(item.actionReceipts || {}), [proposalId]: receipt } }
    : item);
};
