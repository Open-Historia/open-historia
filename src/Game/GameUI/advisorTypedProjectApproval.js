/*! Review-only Advisor Project handoff through existing native Project writer. */
import { assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { applyProjectBudgetAmendment } from "../../runtime/projectBudgetAuthority.js";
import { advisorContacts, advisorMessagesFor, CHIEF_ADVISOR_THREAD } from "../../runtime/advisorThreads.js";
import { permitsTypedAdvisorRequest } from "../AI/advisorRequestModes.js";
import { applyProjectOpsToWorld } from "../../runtime/gameState.js";
import { assertReviewedProjectPrice, PROJECT_BENEFIT_VERSION } from "../../runtime/projectEngine.js";

export const typedAdvisorProjectId = replyId => {
  if (!/^advisor-reply-[a-z0-9-]{8,80}$/.test(String(replyId || ""))) throw new Error("Missing original Advisor reply identity.");
  return "advisor-project:" + replyId;
};

export const findTypedProjectReply = (saved, threadId, replyId, reviewedDraft) => {
  if (!Array.isArray(saved)) throw new Error("The saved Advisor conversation could not be read.");
  const recipient = threadId === CHIEF_ADVISOR_THREAD ? null : advisorContacts(saved).find(row => row.id === threadId);
  if (!permitsTypedAdvisorRequest(threadId, recipient)) throw new Error("Only an active domestic Advisor / Minister may prepare a Project.");
  const rows = advisorMessagesFor(saved, threadId).filter(row => row.role === "advisor" && row.id === replyId);
  if (rows.length !== 1 || (rows[0].requestMode !== "project" && !(rows[0].requestMode === "chat" && rows[0].typedProjectDraft?.amendment === true)) || !rows[0].typedProjectDraft
    || JSON.stringify(rows[0].typedProjectDraft) !== JSON.stringify(reviewedDraft)) {
    throw new Error("The reviewed Project draft is missing or has changed.");
  }
  return rows[0].typedProjectDraft;
};

export const typedProjectPresence = (world, replyId, draft) => {
  if (draft?.amendment) {
    const row = world?.projects?.find(row => row.id === draft.projectId) || world?.projectRecoveryArchive?.find(row => row.id === draft.projectId)?.project;
    return row?.plan && ["budgetRevision","monthlyCost","durationDays","monthlyCeilingMinor"].every(key=>row.plan[key]===draft.plan[key]) ? row : null;
  }
  const id = typedAdvisorProjectId(replyId);
  return world?.projects?.find(row => row.id === id) || world?.projectRecoveryArchive?.find(row => row.id === id)?.project || null;
};

// Called inside the canonical write queue on the latest World. A reviewed
// proposal cannot become a restatement of an existing Project, get repriced,
// reuse an archived ID, or create a foreign Project. Only the exact native
// priced plan can land. The deterministic Project ID is the approval receipt.
export const planTypedProjectStart = ({ world, game, draft, replyId, statDefinition }) => {
  const id = typedAdvisorProjectId(replyId);
  assertActorStamp(draft?.scope, game);
  if (draft?.amendment) return { world: applyProjectBudgetAmendment({world,game,draft,statDefinition}), projectId: draft.projectId };
  if (!draft?.plan || draft.plan.benefitVersion !== PROJECT_BENEFIT_VERSION
    || draft.plan.plannedAt !== game.gameDate || !draft.name?.trim() || !draft.summary?.trim()) {
    throw new Error("The Project draft must contain a complete reviewed plan.");
  }
  if (typedProjectPresence(world, replyId)) throw new Error("This Project draft has already been used; no duplicate was opened.");
  const op = { op: "create", id, name: draft.name, summary: draft.summary,
    kind: draft.kind, secrecy: draft.secrecy, tags: draft.tags, ...(draft.focus ? { focus: draft.focus } : {}),
    ownerCode: game.country, plan: draft.plan, funding: "normal" };
  const result = applyProjectOpsToWorld({ actor: "player", date: game.gameDate, round: game.round,
    playerCountry: game.country, world, ops: [op], statDefinition, reviewedPlan: true });
  const created = result.world.projects.filter(row => row.id === id);
  if (result.refusedProjectIds.length || created.length !== 1
    || result.world.projects.length !== (world.projects ?? []).length + 1
    || created[0].name !== draft.name || created[0].summary !== draft.summary
    || created[0].funding !== "normal" || created[0].progress !== 0 || !created[0].plan) {
    throw new Error("Project creation was refused or its reviewed terms changed. No Project was opened.");
  }
  assertReviewedProjectPrice(draft.plan, created[0].plan);
  return { world: result.world, projectId: id };
};
