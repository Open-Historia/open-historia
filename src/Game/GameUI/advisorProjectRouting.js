/*! Open Historia — domestic Advisor Project routing. AGPL-3.0-or-later. */
import {
  ADVISOR_RECIPIENT_TYPES,
  CHIEF_ADVISOR_THREAD,
  advisorRecipientType,
} from "../../runtime/advisorThreads.js";
import { inSharedGame, requestFromHost } from "../../multiplayer/client/sharedGameBridge.js";
import { PROJECT_OPS_MAX } from "../../multiplayer/game/messages.js";
import { assertProjectOpsEffectCapacity, projectOpsContainPlan, projectStatTargetIssue } from "../../runtime/projectEngine.js";
import { findProjectIndexForOp, projectOpKind } from "../../runtime/gameState.js";

// A typed minister contact may author Project operations during a conversation.
// This is deliberately NOT proof of a political appointment or broader
// delegation. Non-minister character contexts never gain this mutating path.
export const canAdvisorApplyProjectOps = (threadId, recipient) => (
  threadId === CHIEF_ADVISOR_THREAD
  || Boolean(recipient
    && !recipient.archived
    && recipient.id === threadId
    && advisorRecipientType(recipient) === ADVISOR_RECIPIENT_TYPES.MINISTER)
);

// Shared, native Project outcome computation for one-to-one Advisor replies
// and batched group replies. The latter stages all speakers in ONE canonical
// world mutation, avoiding partially applied Project operations within a batch.
// The advisor opens the player's projects, funds or calls them off, and reports
// on any entry; the engine runs them (runtime/projectEngine.js), so nothing the
// advisor writes completes one or moves its progress.
const CLOSED = new Set(["complete", "failed", "cancelled"]);

// In a shared game the board is the host's to change: what the advisor proposes
// is worked out on the player's view (for its report) and asked of the host, by
// the same operations (multiplayer/game/messages.js "projectOps"), never
// written here. At most PROJECT_OPS_MAX in one request.
//
// A refusal is the host's, and is thrown in its words, marked `refusedByHost`:
// the advisor's screen says it as that (advisor.jsx), not as a reply whose
// entries "referred to a project that is not on the board", and a group keeps
// its replies (the review of 2026-11-18, door 6). Resolves how many operations
// the host took before it refused, when `settle` is asked for.
export const hostRefusal = (reason) => Object.assign(new Error(reason || "The host did not take that."), { refusedByHost: true });
const askHostForOps = async (ops, { settle = false } = {}) => {
  for (let start = 0; start < ops.length; start += PROJECT_OPS_MAX) {
    const answer = await requestFromHost("projectOps", { ops: ops.slice(start, start + PROJECT_OPS_MAX), by: "advisor" });
    if (answer?.ok) continue;
    if (settle) return { taken: start, refusal: answer?.error || "The host did not take that." };
    throw hostRefusal(answer?.error);
  }
  return { taken: ops.length, refusal: "" };
};
const projectOutcome = ({ world, proposal, gameDate, round, playerCountry, applyProjectOpsToWorld, statDefinition }) => {
  const before = Array.isArray(world.projects) ? world.projects : [];
  const previousById = new Map(before.map((project) => [project.id, project]));
  const { world: nextWorld } = applyProjectOpsToWorld({
    actor: "ai", date: String(gameDate || ""), ops: proposal, round: Number(round) || 0, playerCountry, world, statDefinition,
  });
  const next = nextWorld.projects;
  const changes = [];
  for (const project of next) {
    const previous = previousById.get(project.id);
    if (!previous) changes.push({ change: "opened", title: project.name });
    else if (previous.updatedAt !== project.updatedAt) {
      changes.push({
        change: CLOSED.has(project.status) && !CLOSED.has(previous.status) ? "closed" : "updated",
        title: project.name,
      });
    }
  }
  return { nextWorld, changes, changed: changes.length > 0 };
};

// Keep invalid plans whole and refused. Independent, unambiguous operations
// on distinct named Projects can still enter the normal native transaction.
// If the batch uses aliases/IDs/renames or other ambiguous addressing, retain
// its original atomic refusal rather than guessing at dependencies.
const partitionProjectPlans = (proposal, definition, world) => {
  const issues = proposal.map(op => {
    const kind = projectOpKind(op);
    const plan = kind === "create" ? (op.project ?? op).plan
      : kind === "update" ? (op.patch ?? op.project ?? op).plan : null;
    return plan ? projectStatTargetIssue(plan, definition) : "";
  });
  if (!issues.some(Boolean)) return { admitted: proposal, refused: [] };
  const names = proposal.map(op => typeof op?.name === "string" && op.name.trim() && !op.id && !op.projectId && !op.project && !op.patch && !op.title && !op.newName && !op.rename ? op.name.trim() : "");
  const board = Array.isArray(world?.projects) ? world.projects : [];
  const matches = names.map(name => findProjectIndexForOp(board, { name }));
  const safe = names.every((name, i) => name && !/["???]/u.test(name) && projectOpKind(proposal[i])) &&
    names.every((name, i) => names.every((other, j) => i === j ||
      ((matches[i] < 0 || matches[i] !== matches[j]) &&
       findProjectIndexForOp([{ name }], { name: other }) < 0 &&
       findProjectIndexForOp([{ name: other }], { name }) < 0)));
  if (!safe) throw new Error(issues.filter(Boolean).join("; "));
  return {
    admitted: proposal.filter((_, i) => !issues[i]),
    refused: issues.flatMap((issue, i) => issue ? [names[i] + ": " + issue] : []),
  };
};

// The current world must be transformed while holding the canonical write
// queue. Never write a snapshot captured before the model response.
export const applyAdvisorProjectProposal = async ({
  proposal, gameDate, round, playerCountry = "", mutateWorldState, applyProjectOpsToWorld, loadStatDefinition = null, onPlanRefused = null,
} = {}) => {
  if (!Array.isArray(proposal) || proposal.length === 0) return null;
  // Validate before the independent-target partition: an oversized replacement
  // cannot leave its preceding cancellation committed.
  assertProjectOpsEffectCapacity(proposal);
  let items = [], admitted = proposal, refused = [];
  const shared = inSharedGame();
  await mutateWorldState(async (world) => {
    const statDefinition = loadStatDefinition && projectOpsContainPlan(proposal) ? await loadStatDefinition() : null;
    if (onPlanRefused && !shared) ({ admitted, refused } = partitionProjectPlans(proposal, statDefinition, world));
    if (!admitted.length) return null;
    const result = projectOutcome({ world, proposal: admitted, gameDate, round, playerCountry, applyProjectOpsToWorld, statDefinition });
    items = result.changes;
    return result.changed && !shared ? result.nextWorld : null;
  });
  if (shared && items.length) await askHostForOps(proposal);
  for (const issue of refused) onPlanRefused(issue);
  return items.length ? items : null;
};

// Each batch was fully parsed and authorized BEFORE calling this function.
// If any native Project operation throws, the single world mutation aborts;
// no preceding speaker's Projects are committed. Action proposals are NEVER
// enqueued here and still require each member's player-reviewed Proceed.
//
// In a shared game a refusal from the host is no failure of the batch: every
// minister's reply was paid for on the player's own key, and a throw here lost
// them all. Each speaker whose changes the host did not take is told to
// `onRefused(speakerId, reason)`, with nothing of theirs reported as applied,
// and the replies are kept.
export const applyAdvisorGroupProjectBatch = async ({
  entries, gameDate, round, playerCountry = "", mutateWorldState, applyProjectOpsToWorld, loadStatDefinition = null, onRefused = () => {},
} = {}) => {
  const pending = (Array.isArray(entries) ? entries : []).filter((entry) =>
    Array.isArray(entry.proposal) && entry.proposal.length > 0);
  if (!pending.length) return new Map();
  for (const entry of pending) assertProjectOpsEffectCapacity(entry.proposal);
  const changesBySpeaker = new Map();
  const shared = inSharedGame();
  let anyChange = false;
  await mutateWorldState(async (world) => {
    const statDefinition = loadStatDefinition && pending.some(entry => projectOpsContainPlan(entry.proposal)) ? await loadStatDefinition() : null;
    let staged = world;
    let changed = false;
    for (const entry of pending) {
      const result = projectOutcome({
        world: staged, proposal: entry.proposal, gameDate, round, playerCountry, applyProjectOpsToWorld, statDefinition,
      });
      changesBySpeaker.set(entry.speakerId, result.changes);
      if (result.changed) { staged = result.nextWorld; changed = true; }
    }
    anyChange = changed;
    return changed && !shared ? staged : null;
  });
  // One request for the whole batch, in the speakers' order, as the one world
  // mutation above is in single player. What the host refused (and what was to
  // follow it) is no speaker's change.
  if (shared && anyChange) {
    const ops = pending.flatMap((entry) => entry.proposal);
    const { taken, refusal } = await askHostForOps(ops, { settle: true });
    if (refusal) {
      let at = 0;
      for (const entry of pending) {
        const end = at + entry.proposal.length;
        if (end > taken) {
          changesBySpeaker.set(entry.speakerId, []);
          onRefused(entry.speakerId, refusal);
        }
        at = end;
      }
    }
  }
  return changesBySpeaker;
};
