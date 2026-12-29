/*! Open Historia Continuum — advisor bridge into PWv2 + canonical Diplomacy V2. */

import { buildPoliticalDecisionContext } from "./politicalDecisionContext.js";
import { institutionsForPolity } from "../../runtime/institutions.js";
import { buildInstitutionDiplomacyView, buildPublicInstitutionDiplomacyView } from "../../runtime/institutionalDiplomacyView.js";
import {
  INSTITUTION_LIFECYCLE_CASE_EXPIRY_DAYS, institutionAccessionStanding, institutionLifecycleCasesForPolity,
} from "../../runtime/institutionLifecycleCore.js";
import { addGameDays, compareGameDatesNewestFirst, isGameDate } from "../../runtime/gameDates.js";
import {
  ADVISOR_DIPLOMACY_OPTIONS_MAX_CHARS,
  ADVISOR_POLITICAL_DECISION_MAX_CHARS,
  ADVISOR_POLITICAL_LIMITS,
  advisorInstitutionMentioned,
  formatAdvisorPoliticalDiplomacyContext,
} from "./advisorPoliticalDiplomacyContextCore.js";

export {
  ADVISOR_DIPLOMACY_OPTIONS_MAX_CHARS,
  ADVISOR_POLITICAL_DECISION_MAX_CHARS,
  ADVISOR_POLITICAL_LIMITS,
  formatAdvisorPoliticalDiplomacyContext,
};

const same = (left, right) => String(left ?? "").trim().toLowerCase() === String(right ?? "").trim().toLowerCase();
const permitted = (institution, status, founding = false) => {
  const accession = institution.charter?.lifecycle?.accession;
  return institution.status !== "dissolved" && (founding || ["approval", "direct"].includes(accession?.mode || "approval"))
    && (!accession?.allowedStatuses?.length || accession.allowedStatuses.includes(status));
};
const maySeek = (institution, polity, status, founding) => permitted(institution, status, founding)
  && ["new", "rise"].includes(institutionAccessionStanding(institution, polity, status));

// Only an invitation addressed to this government can be answered. A pending
// approval already has its own procedure and must not reopen an invitation.
const playerCase = ({ institution, case: item }, polity) => {
  const decisions = [];
  if (same(item.polity, polity) && ["invitation", "founding-invitation"].includes(item.kind)
      && ["pending", "negotiating"].includes(item.status) && institution.status !== "dissolved") {
    const founding = institution.status === "provisional" && item.kind === "founding-invitation";
    if (maySeek(institution, polity, item.requestedStatus || "member", founding)) decisions.push("accept");
    decisions.push("reject", "delay");
    if (item.requestedStatus !== "observer" && maySeek(institution, polity, "observer", founding)) decisions.push("seek-observer");
  }
  // Match the native inactivity timer, including activity on an approval vote.
  const last = [item.updatedDate, item.createdDate, institution.proposals?.[item.proposalId]?.lastUpdatedDate]
    .filter(isGameDate).sort(compareGameDatesNewestFirst)[0];
  const lapsesIfIdle = last && !(item.kind === "withdrawal" && item.effectiveDate)
    ? addGameDays(last, INSTITUTION_LIFECYCLE_CASE_EXPIRY_DAYS) : "";
  return { institution, case: item, decisions, lapsesIfIdle };
};

const institutionBrief = (view, polity, cases, mentioned) => {
  const { institution, canParticipate } = view;
  const pending = cases.some(entry => entry.institution.id === institution.id && same(entry.case.polity, polity));
  const apply = pending ? [] : ["member", "observer"].filter(status => maySeek(institution, polity, status));
  const invite = canParticipate && ["member", "observer", "associate", "participant"].some(status => permitted(institution, status));
  const activeProposals = canParticipate ? view.activeProposals : [];
  return {
    institution, member: view.member, mentioned, apply, invite,
    canParticipate, canTableProposal: view.canTableProposal, activeProposals,
    decisionHistory: canParticipate && mentioned ? view.decisionHistory.slice(0, 4) : [],
    playerPendingBallotCount: activeProposals.filter(row => row.status === "voting" && row.playerEligible && !row.playerBallot).length,
    playerPendingAmendmentReviewCount: activeProposals.reduce((n, row) => n + row.amendmentItems.filter(item => item.playerCanResolve).length, 0),
  };
};

/**
 * Internal counsel context for the human polity.
 *
 * The player's own Political Actor is intentionally visible here: this is the
 * player's chief advisor, not a foreign principal. Foreign hidden PWv2 remains
 * private; the advisor sees only public/intelligence projections elsewhere.
 * This projection is read-only and never creates sovereign consent.
 */
export const buildAdvisorPoliticalDiplomacyContext = ({ world = {}, playerPolity = "", chats = [], question = "", allowPersonalCorrespondence = false } = {}) => {
  const polity = String(playerPolity ?? "").replace(/\s+/g, " ").trim();
  if (!polity) return formatAdvisorPoliticalDiplomacyContext({ playerPolity: "" });

  const politicalContext = buildPoliticalDecisionContext(world, polity, {
    maxChars: ADVISOR_POLITICAL_DECISION_MAX_CHARS,
    limits: ADVISOR_POLITICAL_LIMITS,
  });
  // Institutions are first-class canonical state. Project the same structured
  // diplomacy view the UI uses so the Advisor knows the institution's identity,
  // charter, members, agenda and pending legal affordances instead of falling
  // back to the old "treaty + project" mental model.
  const institutionLifecycleCases = institutionLifecycleCasesForPolity(world, polity, { pendingOnly: true })
    .map(entry => playerCase(entry, polity));
  const memberships = institutionsForPolity(world, polity, { includeSuspended: true, includeDissolved: true });
  const ownIds = new Set(memberships.map(({ institution }) => institution.id));
  const named = new Set(Object.values(world?.institutions?.byId ?? world?.institutions ?? {})
    .filter(entry => entry?.id && advisorInstitutionMentioned(entry, question)).map(entry => entry.id));
  const byMention = (a, b) => Number(named.has(b.institution.id)) - Number(named.has(a.institution.id));
  institutionLifecycleCases.sort((a, b) => byMention(a, b) || Number(!!b.decisions.length) - Number(!!a.decisions.length));
  const institutionViews = memberships.map(({ institution, member }) => {
    try {
      const view = buildInstitutionDiplomacyView({ world, institutionId: institution.id, playerCountry: polity });
      return institutionBrief(view, polity, institutionLifecycleCases, named.has(institution.id));
    } catch {
      // A malformed record cannot grant a right or reveal an agenda.
      return { institution, member, canParticipate: false, canTableProposal: false, activeProposals: [] };
    }
  });
  // Non-members get the same public charter and roster as the Institutions
  // workspace. No private proposals, other governments' cases or ballots.
  for (const id of named) {
    if (ownIds.has(id)) continue;
    const view = buildPublicInstitutionDiplomacyView({ world, institutionId: id, playerCountry: polity });
    if (view && view.institution.status !== "dissolved") institutionViews.push(institutionBrief(view, polity, institutionLifecycleCases, true));
  }
  institutionViews.sort((a, b) => byMention(a, b)
    || (b.playerPendingBallotCount || 0) - (a.playerPendingBallotCount || 0)
    || (b.playerPendingAmendmentReviewCount || 0) - (a.playerPendingAmendmentReviewCount || 0)
    || b.activeProposals.length - a.activeProposals.length);

  // The first 18 are read; the rest are counted, for the brief's "N more" line.
  const chatMentioned = chat => named.has(chat?.lifecycleInstitutionId || chat?.institutionId);
  const allChats = (Array.isArray(chats) ? chats.slice() : []).sort((a, b) => Number(chatMentioned(b)) - Number(chatMentioned(a)));
  const threadContexts = allChats.slice(0, 18).map((chat) => {
    const lifecycle = Boolean(chat?.lifecycleInstitutionId && Array.isArray(chat?.lifecycleCaseIds) && chat.lifecycleCaseIds.length);
    const council = Boolean(chat?.institutionId && !lifecycle);
    const participants = (Array.isArray(chat?.countries) ? chat.countries : [])
      .map((entry) => String(entry?.name || entry?.code || entry || "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const messages = Array.isArray(chat?.messages) ? chat.messages : [];
    const last = [...messages].reverse().find((message) => String(message?.text || "").trim()) || null;
    return {
      id: String(chat?.id || "").trim(),
      type: lifecycle ? "institution-lifecycle" : council ? "institution-council" : (participants.length <= 1 ? "private-bilateral" : "group-diplomacy"),
      institutionId: String(chat?.lifecycleInstitutionId || chat?.institutionId || "").trim(),
      lifecycleCaseIds: lifecycle ? chat.lifecycleCaseIds.map((id) => String(id || "").trim()).filter(Boolean) : [],
      title: String(chat?.title || "").replace(/\s+/g, " ").trim(),
      participants,
      latestSpeaker: String(last?.speaker || "").replace(/\s+/g, " ").trim(),
      latestText: String(last?.text || "").replace(/\s+/g, " ").trim().slice(0, 280),
    };
  }).filter((entry) => entry.id && (entry.participants.length || entry.institutionId));


  return formatAdvisorPoliticalDiplomacyContext({
    playerPolity: polity,
    politicalContext,
    institutionViews,
    institutionLifecycleCases,
    threadContexts,
    allowPersonalCorrespondence,
    threadCount: allChats.filter((chat) => String(chat?.id || "").trim()
      && ((Array.isArray(chat?.countries) && chat.countries.length) || chat?.institutionId || chat?.lifecycleInstitutionId)).length,
  });
};
