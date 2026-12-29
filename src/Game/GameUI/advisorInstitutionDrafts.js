// Validates the Advisor's proposed formal institution actions before the UI
// offers a confirmation button. Only pure, read-only ledger helpers are used.
//
// These are DRAFTS, not authority. advisor.jsx executes one only after the
// human player clicks its button, and the canonical institution runtime then
// revalidates membership, proposal state, ballot eligibility and lifecycle law.

import { findInstitutionIdentityMatch, INSTITUTION_KINDS, institutionPendingLifecycleCases } from "../../runtime/institutions.js";
import { institutionAccessionStanding } from "../../runtime/institutionLifecycleCore.js";
import { buildInstitutionDiplomacyView } from "../../runtime/institutionalDiplomacyView.js";
import { collectActiveScenarioPolityKeys } from "../../runtime/scenarioPolities.js";
import { countrySearchAliases } from "../../runtime/countrySearch.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLowerCase();

const TYPES = new Set(["table-proposal", "submit-proposal", "vote", "invite", "found", "apply", "respond"]);
const RESPONSES = new Map([["accept", "Accept"], ["reject", "Decline"], ["delay", "Later"], ["seek-observer", "Seek observer status"]]);
const VOTE_CHOICES = new Set(["yes", "no", "abstain", "veto"]);
const MEMBER_STATUSES = new Set(["member", "observer", "associate", "participant"]);

// The most buttons one reply offers.
const MAX_DRAFTS = 8;

const FOUND_FIELDS = new Set(["type", "name", "shortName", "kind", "purpose", "invitees", "votingRule", "minimumFoundingMembers", "charterNote"]);
const FOUND_RULES = new Set(["simple-majority", "qualified-majority", "unanimity"]);
const text = value => typeof value === "string" ? clean(value) : "";

// Keep the preview identical to the command. No model-supplied founder, id,
// member roles, accepted invitations or authority can enter this channel.
const foundingDraft = (entry, drop) => {
  if (Object.keys(entry).some(key => !FOUND_FIELDS.has(key))) return drop("included unsupported founding fields");
  const name = text(entry.name);
  const shortName = text(entry.shortName);
  const charterNote = text(entry.charterNote);
  if (!name || name.length > 160 || shortName.length > 24 || charterNote.length > 1200) return drop("had an invalid name or charter note");
  const kind = lower(entry.kind).replace(/[\s-]+/g, "_");
  if (!INSTITUTION_KINDS.includes(kind)) return drop("had an unknown institution kind");
  const purpose = (Array.isArray(entry.purpose) ? entry.purpose : [entry.purpose]).map(text);
  if (!purpose.length || purpose.length > 16 || purpose.some(line => !line) || purpose.join("; ").length > 1600) return drop("had no usable founding purpose");
  const rawInvitees = entry.invitees ?? [];
  if (!Array.isArray(rawInvitees) || rawInvitees.length > 24) return drop("required a list of at most 24 founding invitees");
  const invitees = rawInvitees.map(text);
  if (invitees.some(label => !label || label.length > 160) || new Set(invitees.map(lower)).size !== invitees.length) return drop("had an invalid or repeated founding invitee");
  const minimumFoundingMembers = entry.minimumFoundingMembers ?? (invitees.length ? 2 : 1);
  if (!Number.isInteger(minimumFoundingMembers) || minimumFoundingMembers < 1 || minimumFoundingMembers > 1 + invitees.length) return drop("specified an unreachable founding minimum");
  const votingRule = lower(entry.votingRule ?? "simple-majority").replace(/[\s_]+/g, "-");
  if (!FOUND_RULES.has(votingRule)) return drop("had an unknown decision rule");
  return { type: "found", name, shortName, kind, purpose, invitees, minimumFoundingMembers, votingRule, charterNote };
};

// Resolve only whole labels, using the same character folding as the search
// index. A picker can return several candidates. An invitation cannot.
const nameKey = value => lower(value).normalize("NFD")
  .replace(/[\u0300-\u036f]/gu, "").replace(/[’']/g, "").replace(/[\s‐‑–—-]+/gu, " ");
const resolveInvitees = (invitees, world, playerCountry) => {
  const active = collectActiveScenarioPolityKeys(world);
  const seen = new Set([nameKey(playerCountry)]);
  return invitees.map(input => {
    const needle = nameKey(input);
    const matches = active.filter(key => {
      const entry = world?.polityOverrides?.[key];
      const name = entry?.name || key;
      return nameKey(key) === needle || nameKey(name) === needle
        || (Array.isArray(entry?.aliases) && entry.aliases.some(alias => nameKey(alias) === needle))
        || countrySearchAliases(name, key).includes(needle);
    });
    if (!needle || matches.length !== 1 || seen.has(nameKey(matches[0]))) throw new Error(`${input} · Unknown polity`);
    seen.add(nameKey(matches[0]));
    return matches[0];
  });
};

// Recheck the roster and identity against the current game on confirmation.
export const advisorFoundingCommand = (draft, world, playerCountry) => {
  const command = foundingDraft(draft, () => { throw new Error("Institution name is required."); });
  const existing = findInstitutionIdentityMatch(command, Object.values(world?.institutions?.byId ?? world?.institutions ?? {}));
  if (existing) throw new Error(`Institution ${existing.name || existing.id} already exists.`);
  const invitees = resolveInvitees(command.invitees, world, playerCountry);
  return { ...command, invitees, authority: "player" };
};

// `problems`, when given, collects a sentence for every entry that got no
// button, for the advisor's receipt (advisorBlocks.js describeReplyProblems).
export const buildInstitutionDrafts = (raw, problems = []) => {
  if (!Array.isArray(raw)) return [];
  const drafts = raw.map((entry, index) => {
    const drop = (why) => {
      problems.push(`entry ${index + 1} ${why}, so no button was drawn for it`);
      return null;
    };
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return drop("was not an object");
    const type = lower(entry.type).replace(/[\s_]+/g, "-");
    const institutionId = clean(entry.institutionId);
    if (!TYPES.has(type)) return drop(`had the type "${clean(entry.type)}", which is not one of ${[...TYPES].join(", ")}`);
    if (type === "found") return foundingDraft(entry, drop);
    if (!institutionId) return drop("named no institutionId");

    if (type === "table-proposal") {
      const title = clean(entry.title).slice(0, 160);
      if (!title) return drop("had no title");
      return {
        type,
        institutionId,
        proposalType: clean(entry.proposalType || "resolution").toLowerCase().replace(/[\s_]+/g, "-").slice(0, 80) || "resolution",
        title,
        summary: clean(entry.summary).slice(0, 4000),
      };
    }

    if (type === "submit-proposal") {
      const proposalId = clean(entry.proposalId);
      return proposalId ? { type, institutionId, proposalId } : drop("named no proposalId");
    }

    if (type === "vote") {
      const proposalId = clean(entry.proposalId);
      const choice = lower(entry.choice);
      if (!proposalId) return drop("named no proposalId");
      if (!VOTE_CHOICES.has(choice)) return drop(`had the choice "${choice}", which is not one of ${[...VOTE_CHOICES].join(", ")}`);
      return {
        type,
        institutionId,
        proposalId,
        choice,
        reason: clean(entry.reason).slice(0, 1200),
      };
    }

    if (type === "apply" || type === "respond") {
      const fields = type === "apply" ? ["requestedStatus"] : ["caseId", "decision"];
      if (Object.keys(entry).some(key => !["type", "institutionId", "reason", ...fields].includes(key))) return drop("included unsupported membership fields");
      const reason = text(entry.reason).slice(0, 1200);
      if (type === "apply") {
        const requestedStatus = lower(entry.requestedStatus ?? "member");
        if (!["member", "observer"].includes(requestedStatus)) return drop("had an invalid application status");
        return { type, institutionId, requestedStatus, reason };
      }
      const caseId = text(entry.caseId);
      const decision = lower(entry.decision).replace(/[\s_]+/g, "-");
      if (!caseId || !RESPONSES.has(decision)) return drop("required an invitation caseId and a valid response");
      return { type, institutionId, caseId, decision, reason };
    }

    const polity = clean(entry.polity);
    const requestedStatus = lower(entry.requestedStatus || "member");
    if (!polity) return drop("named no polity");
    if (!MEMBER_STATUSES.has(requestedStatus)) return drop(`had the requestedStatus "${requestedStatus}", which is not one of ${[...MEMBER_STATUSES].join(", ")}`);
    return {
      type,
      institutionId,
      polity,
      requestedStatus,
      reason: clean(entry.reason).slice(0, 1200),
    };
  }).filter(Boolean);
  if (drafts.length > MAX_DRAFTS) {
    const extra = drafts.length - MAX_DRAFTS;
    problems.push(extra === 1
      ? `only the first ${MAX_DRAFTS} usable entries get a button; 1 more was left out`
      : `only the first ${MAX_DRAFTS} usable entries get a button; ${extra} more were left out`);
  }
  return drafts.slice(0, MAX_DRAFTS);
};

// Do not accept the first hit from a search. Both a translated acronym and
// the English name must identify exactly one record in this campaign.
const exactInstitutionId = (world, label) => {
  const key = value => lower(value).normalize("NFKC");
  const needle = key(label);
  const records = world?.institutions?.byId ?? world?.institutions ?? {};
  const matches = Object.entries(records).filter(([id, record]) => record && typeof record === "object"
    && [id, record.id, record.name, record.shortName, ...(Array.isArray(record.aliases) ? record.aliases : [])]
      .some(value => needle && key(value) === needle));
  if (!matches.length) throw new Error(`Unknown institution ${label}.`);
  if (matches.length > 1) throw new Error("The institution name is ambiguous.");
  return matches[0][1].id || matches[0][0];
};

const unavailable = "This action is unavailable under the current institutional rules.";
const reviewMembership = (draft, institution, world) => {
  const { playerCountry, type } = draft;
  const polity = type === "invite" ? resolveInvitees([draft.polity], world, playerCountry)[0] : playerCountry;
  const pending = institutionPendingLifecycleCases(institution).filter(entry => lower(entry.polity) === lower(polity));
  const accession = institution.charter?.lifecycle?.accession || {};
  let accessionMode = lower(accession.mode || "approval");
  let requestedStatus = draft.requestedStatus;
  let invitation;
  if (type === "respond") {
    const entry = pending.find(item => item.id === draft.caseId && ["invitation", "founding-invitation"].includes(item.kind)
      && ["pending", "negotiating"].includes(item.status));
    if (!entry) throw new Error("This invitation is no longer open to your government.");
    invitation = {
      initiatedBy: entry.initiatedBy, terms: entry.terms, reason: entry.reason, status: entry.status,
      requestedStatus: entry.requestedStatus || "member", updatedDate: entry.updatedDate,
    };
    if (["reject", "delay"].includes(draft.decision)) return { ...draft, polity, invitation };
    if (institution.status === "provisional" && entry.kind === "founding-invitation") accessionMode = "direct";
    requestedStatus = draft.decision === "seek-observer" ? "observer" : invitation.requestedStatus;
  } else if (pending.some(entry => ["invitation", "founding-invitation", "application"].includes(entry.kind))) {
    throw new Error("There is already a pending membership request.");
  }
  const standing = institutionAccessionStanding(institution, polity, requestedStatus);
  if (!["new", "rise"].includes(standing) || !["approval", "direct"].includes(accessionMode)
    || (accession.allowedStatuses?.length && !accession.allowedStatuses.includes(requestedStatus))) {
    throw new Error("The charter does not permit this membership request.");
  }
  return { ...draft, polity, invitation, requestedStatus, accessionMode };
};

const reviewDraft = (draft, world, playerCountry) => {
  if (!playerCountry) throw new Error("No player polity is active.");
  if (draft.type === "found") {
    const { invitees } = advisorFoundingCommand(draft, world, playerCountry);
    return { ...draft, invitees, playerCountry };
  }
  const institutionId = exactInstitutionId(world, draft.institutionId);
  const view = buildInstitutionDiplomacyView({ world, playerCountry, institutionId });
  if (!view || view.institution.id !== institutionId || lower(view.institution.status) === "dissolved") {
    throw new Error("Institution is not active.");
  }
  const preview = { ...draft, playerCountry, institutionId, institutionName: view.institution.name };
  if (!["apply", "respond"].includes(draft.type) && !view.canParticipate) {
    throw new Error("Your polity is not an active participant in this institution.");
  }
  if (["invite", "apply", "respond"].includes(draft.type)) return reviewMembership(preview, view.institution, world);
  if (draft.type === "table-proposal") {
    if (draft.proposalType !== "resolution" || !view.canTableProposal) throw new Error(unavailable);
    return preview;
  }
  const proposal = view.activeProposals.find(item => item.id === draft.proposalId);
  if (draft.type === "submit-proposal") {
    if (!proposal?.playerCanCallVote) throw new Error(unavailable);
  } else if (draft.type === "vote") {
    if (proposal?.status !== "voting") throw new Error("Proposal is not open for voting.");
    if (proposal.playerBallot) throw new Error("You have voted in it already.");
    if (!proposal.playerEligible || (draft.choice === "veto" && !proposal.playerCanVeto)) throw new Error(unavailable);
  } else throw new Error(unavailable);
  const { title, summary, type, status, ruleLabel, lastUpdatedDate } = proposal;
  return { ...preview, proposal: { title, summary, type, status, ruleLabel, lastUpdatedDate } };
};

// On click resolve the *original* labels once more. Even a legally valid
// replacement recipient or an amended motion needs a new review.
export const advisorInstitutionReview = (source, world, playerCountry, expected) => {
  const [draft] = buildInstitutionDrafts([source]);
  if (!draft) throw new Error(unavailable);
  const preview = reviewDraft(draft, world, playerCountry);
  if (expected && JSON.stringify(preview) !== JSON.stringify(expected)) {
    throw new Error("The proposal or invitation changed. Review it again.");
  }
  return preview;
};

// Only the active player can apply or reply. Never forward a model-supplied
// actor, authority, invitation terms or preview metadata to the runtime.
export const advisorMembershipCommand = (preview) => {
  const { type, institutionId, playerCountry, reason, requestedStatus, polity, caseId, decision } = preview;
  const command = { type, institutionId, reason, authority: "player" };
  if (type === "invite") return { ...command, initiatedBy: playerCountry, polity, requestedStatus };
  if (type === "apply") return { ...command, polity: playerCountry, requestedStatus };
  if (type === "respond") return { ...command, actorPolity: playerCountry, caseId, decision };
  throw new Error(unavailable);
};

export const institutionDraftButtonLabel = (draft = {}) => {
  if (draft.type === "found") return draft.invitees.length ? "Found and invite" : "Found institution";
  if (draft.type === "table-proposal") return `Table proposal in ${draft.institutionId}`;
  if (draft.type === "submit-proposal") return `Open formal vote in ${draft.institutionId}`;
  if (draft.type === "vote") return `Vote ${String(draft.choice || "").toUpperCase()} in ${draft.institutionId}`;
  if (draft.type === "invite") return `Invite ${draft.polity} to ${draft.institutionId}`;
  if (draft.type === "apply") return draft.requestedStatus === "observer" ? "Request observer status" : "Request membership";
  if (draft.type === "respond") return RESPONSES.get(draft.decision) || "Institution action";
  return "Institution action";
};
