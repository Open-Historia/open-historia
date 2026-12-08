/*! Open Historia Continuum — deterministic institutional governance / voting.
 * Institution owns charter + proposals + legal ballot. Chat mirrors discussion/history.
 */

import {
  applyInstitutionCharterResolution,
  applyInstitutionMembershipResolution,
  applyInstitutionStatusResolution,
  canonicalInstitutionIdentity,
  INSTITUTION_BALLOT_MAX_ASKS,
  institutionBallotAskCount,
  institutionChannelParticipants,
  institutionsForPolity,
  normalizeInstitutionProposal,
  normalizeInstitutions,
  normalizeInstitutionVotingRule,
  resolveInstitutionRecord,
} from "./institutions.js";
import { stableAsciiId } from "./stableId.js";
import {
  mutateCanonicalTurnState,
  normalizeChatEntry,
  normalizeEvents,
  reconcileChatsForPlayer,
} from "./gameState.js";
import { findInstitutionalChannel, materializeInstitutionalChannel } from "./institutionalChannels.js";
import { getPoliticalProfile } from "./politicalActors.js";
import { askHostForInstitution, institutionsGoToHost } from "./sharedInstitutions.js";
import { humanCountriesWith, sharedGameHostCountry } from "./humanPolities.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLocaleLowerCase();
const slug = (value) => stableAsciiId(value, { maxLength: 96 });
const list = (value) => Array.isArray(value) ? value : [];
const clone = (value) => {
  if (value == null || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};
const unique = (values) => [...new Set(list(values).map(clean).filter(Boolean))];

// `playerCountry` is who acts now; `people` the countries humans play
// (runtime/humanPolities.js humanCountriesWith), whose ballots no model casts
// and whom a ballot waits for. Not given (single player, and every pure
// caller that has only the one), the people are the one acting.
const peopleOf = (people, playerCountry = "") => {
  const out = [];
  for (const name of [playerCountry, ...list(people)].map(clean)) {
    if (name && !out.some((other) => lower(other) === lower(name))) out.push(name);
  }
  return out;
};
const isPerson = (persons, polity) => persons.some((person) => lower(person) === lower(polity));

const transitionMap = Object.freeze({
  draft: new Set(["debate", "withdrawn"]),
  debate: new Set(["amendment", "formalized", "withdrawn"]),
  amendment: new Set(["debate", "formalized", "withdrawn"]),
  formalized: new Set(["voting", "withdrawn"]),
  voting: new Set(["passed", "failed", "vetoed", "withdrawn"]),
  passed: new Set(["implementation", "archived"]),
  failed: new Set(["archived"]),
  vetoed: new Set(["archived"]),
  withdrawn: new Set(["archived"]),
  implementation: new Set(["archived"]),
  archived: new Set(),
});

const proposalMap = (institution) => institution?.proposals && typeof institution.proposals === "object"
  ? institution.proposals
  : {};

const normalizedWorldAndInstitution = (worldInput, institutionInput) => {
  const world = clone(worldInput || {});
  const institutions = normalizeInstitutions(world.institutions, world);
  world.institutions = institutions;
  const institution = resolveInstitutionRecord(world, institutionInput);
  if (!institution) throw new Error(`Unknown institution ${clean(institutionInput) || "<blank>"}.`);
  return { world, institutions, institution: institutions.byId[institution.id] };
};

const commitInstitution = (world, institutions, institution) => {
  institutions.byId[institution.id] = institution;
  world.institutions = institutions;
  return world;
};

const proposalRuleFor = (institution, proposal) => {
  const proposalRule = institution?.charter?.proposalRules?.[slug(proposal?.type)];
  return normalizeInstitutionVotingRule(proposalRule || institution?.charter?.votingRule || {});
};

export const institutionVotingRuleForProposal = (institution = {}, proposal = {}) => proposalRuleFor(institution, proposal);

export const INSTITUTION_GOVERNANCE_ERROR_CODES = Object.freeze({
  VOTING_RULE_UNSPECIFIED: "institution-voting-rule-unspecified",
});

const governanceError = (message, code, detail = {}) => Object.assign(new Error(message), { code, ...detail });

const memberByPolity = (institution, polity) => list(institution?.members)
  .find((member) => lower(member?.polity) === lower(polity));

// Proposal origination is a governance right, not merely a chat-membership
// privilege. Reuse the institution's proposal-specific/default eligibility
// statuses so observers/candidates can still speak in a room without silently
// gaining the power to place business on its formal agenda. An unspecified
// charter remains conservative: normalizeInstitutionVotingRule defaults
// eligibleStatuses to ["member"].
export const institutionCanTableProposal = (institutionInput = {}, polity = "", proposalInput = {}) => {
  const institution = institutionInput || {};
  if (lower(institution.status || "active") !== "active") return false;
  const member = memberByPolity(institution, polity);
  if (!member || lower(member.status || "member") === "suspended") return false;
  const rule = proposalRuleFor(institution, { type: proposalInput?.type || "resolution" });
  const statuses = new Set(list(rule.eligibleStatuses).map(lower));
  return statuses.has(lower(member.status || "member"));
};

export const institutionCanProposeAmendment = (institutionInput = {}, polity = "", proposalInput = {}) => (
  institutionCanTableProposal(institutionInput, polity, proposalInput)
);

// Calling a ready matter to a vote is a procedural member right, not ownership
// of the proposal. Sponsorship remains canonical authorship and continues to
// govern sponsor-only actions such as resolving proposed amendments. Until the
// charter grows a distinct floor-control rule, reuse proposal eligibility here.
export const institutionCanCallProposalVote = (institutionInput = {}, polity = "", proposalInput = {}) => {
  const status = lower(proposalInput?.status);
  if (!["debate", "formalized"].includes(status)) return false;
  if (!institutionCanTableProposal(institutionInput, polity, proposalInput)) return false;
  return !list(proposalInput?.amendments)
    .some((entry) => lower(entry?.status || "proposed") === "proposed");
};

const proposalSponsor = (proposal = {}, polity = "") => lower(proposal?.createdBy) === lower(polity)
  || list(proposal?.sponsorPolities).some((entry) => lower(entry) === lower(polity));

const acceptedAmendments = (proposal = {}) => list(proposal?.amendments)
  .filter((entry) => lower(entry?.status) === "accepted");

export const institutionEligibleVoters = (institutionInput = {}, ruleInput = {}) => {
  const institution = institutionInput || {};
  const rule = normalizeInstitutionVotingRule(ruleInput);
  const statuses = new Set(list(rule.eligibleStatuses).map(lower));
  const out = [];
  const seen = new Set();
  for (const member of list(institution.members)) {
    const polity = clean(member?.polity);
    const key = lower(polity);
    const status = lower(member?.status || "member");
    if (!polity || seen.has(key) || status === "suspended" || !statuses.has(status)) continue;
    seen.add(key);
    out.push(polity);
  }
  return out.sort((a, b) => a.localeCompare(b));
};

const isVetoHolder = (institution, rule, polity) => {
  const key = lower(polity);
  if (list(rule?.vetoPolities).some((entry) => lower(entry) === key)) return true;
  const member = memberByPolity(institution, polity);
  return Boolean(member && list(rule?.vetoRoles).map(lower).includes(lower(member.role)));
};

const weightFor = (rule, polity) => {
  const direct = Object.entries(rule?.weightsByPolity || {}).find(([candidate]) => lower(candidate) === lower(polity));
  const value = Number(direct?.[1]);
  return Number.isFinite(value) && value > 0 ? value : 1;
};

export const tallyInstitutionBallot = ({ institution = {}, proposal = {} } = {}) => {
  const voting = proposal?.voting;
  if (!voting) throw new Error(`Proposal ${proposal?.id || "<unknown>"} has no voting snapshot.`);
  const rule = normalizeInstitutionVotingRule(voting.rule || {});
  if (rule.type === "unspecified") throw new Error("Institution voting rule is unspecified.");
  const eligible = unique(voting.eligibleVoters);
  if (!eligible.length) throw new Error("Institutional ballot has no eligible voters.");
  const eligibleKeys = new Set(eligible.map(lower));
  const ballots = Object.values(voting.ballots || {}).filter((ballot) => eligibleKeys.has(lower(ballot?.polity)));
  const byChoice = { yes: [], no: [], abstain: [], veto: [] };
  for (const ballot of ballots) {
    const choice = lower(ballot?.choice);
    if (byChoice[choice]) byChoice[choice].push(ballot);
  }

  const participating = new Set(ballots.map((ballot) => lower(ballot.polity))).size;
  const quorumRequired = Math.ceil(eligible.length * Number(rule.quorum || 0));
  const quorumMet = participating >= quorumRequired;
  const vetoBallots = ballots.filter((ballot) => (
    lower(ballot.choice) === "veto"
    || (lower(ballot.choice) === "no" && rule.negativeVoteIsVeto === true && isVetoHolder(institution, rule, ballot.polity))
  ) && isVetoHolder(institution, rule, ballot.polity));

  const yesWeight = byChoice.yes.reduce((sum, ballot) => sum + weightFor(rule, ballot.polity), 0);
  const noWeight = byChoice.no.reduce((sum, ballot) => sum + weightFor(rule, ballot.polity), 0)
    + byChoice.veto.reduce((sum, ballot) => sum + weightFor(rule, ballot.polity), 0);
  const abstainWeight = byChoice.abstain.reduce((sum, ballot) => sum + weightFor(rule, ballot.polity), 0);
  const eligibleWeight = eligible.reduce((sum, polity) => sum + weightFor(rule, polity), 0);
  const participationWeight = ballots.reduce((sum, ballot) => sum + weightFor(rule, ballot.polity), 0);
  const denominatorWeight = yesWeight + noWeight + (rule.abstentionPolicy === "count-against" ? abstainWeight : 0);
  const denominatorCount = byChoice.yes.length + byChoice.no.length + byChoice.veto.length
    + (rule.abstentionPolicy === "count-against" ? byChoice.abstain.length : 0);
  const yesShare = denominatorCount ? byChoice.yes.length / denominatorCount : 0;
  const yesWeightShare = denominatorWeight ? yesWeight / denominatorWeight : 0;

  let status = "failed";
  let reason = "threshold-not-met";
  if (vetoBallots.length) {
    status = "vetoed";
    reason = "veto-exercised";
  } else if (!quorumMet) {
    status = "failed";
    reason = "quorum-not-met";
  } else if (rule.type === "unanimity") {
    const allYes = eligible.every((polity) => lower(voting.ballots?.[polity]?.choice) === "yes"
      || Object.values(voting.ballots || {}).some((ballot) => lower(ballot?.polity) === lower(polity) && lower(ballot?.choice) === "yes"));
    status = allYes ? "passed" : "failed";
    reason = allYes ? "unanimous" : "unanimity-not-met";
  } else if (rule.type === "consensus") {
    const opposed = byChoice.no.length + byChoice.veto.length;
    status = opposed === 0 && byChoice.yes.length > 0 ? "passed" : "failed";
    reason = status === "passed" ? "consensus" : "consensus-objection";
  } else if (rule.type === "weighted") {
    status = yesWeightShare > Number(rule.threshold) ? "passed" : "failed";
    reason = status === "passed" ? "weighted-threshold-met" : "weighted-threshold-not-met";
  } else {
    const threshold = rule.type === "two-thirds" ? (2 / 3) : Number(rule.threshold);
    const passes = rule.type === "simple-majority" ? yesShare > threshold : yesShare >= threshold;
    status = passes ? "passed" : "failed";
    reason = passes ? "threshold-met" : "threshold-not-met";
  }

  return {
    status,
    reason,
    ruleType: rule.type,
    eligible: eligible.length,
    participating,
    quorumRequired,
    quorumMet,
    yes: byChoice.yes.length,
    no: byChoice.no.length,
    abstain: byChoice.abstain.length,
    veto: vetoBallots.length,
    yesShare,
    eligibleWeight,
    participationWeight,
    yesWeight,
    noWeight,
    abstainWeight,
    yesWeightShare,
    vetoPolities: vetoBallots.map((ballot) => ballot.polity),
  };
};

// Whether an open ballot can close now, and why:
// - "complete": every eligible government has voted;
// - "decided": the player has voted (or has no vote), and no way the AI votes
//   still out could go changes whether it passes: it passes even if all of
//   them vote no or stay away and none of them holds a veto, or it fails even
//   if all of them vote yes;
// - "exhausted": every AI government still out is no longer an active member
//   or has been asked INSTITUTION_BALLOT_MAX_ASKS times, and the player has
//   voted (or has no vote). The charter's quorum and threshold then judge the
//   turnout there is.
// A ballot still waiting on the player stays open until they vote. That costs
// no request: only AI governments are ever asked. "The player" is every
// person (`people`): a ballot waited for the acting seat alone, so one a guest
// had not voted in could close without them.
export const institutionBallotSettlement = ({ institution = {}, proposal = {}, playerCountry = "", people = null } = {}) => {
  const voting = proposal?.voting;
  if (lower(proposal?.status) !== "voting" || !voting) return { close: false, reason: "" };
  const eligible = unique(voting.eligibleVoters);
  if (!eligible.length) return { close: false, reason: "" };
  const recorded = new Set(Object.values(voting.ballots || {}).map((ballot) => lower(ballot?.polity)).filter(Boolean));
  const outstanding = eligible.filter((polity) => !recorded.has(lower(polity)));
  if (!outstanding.length) return { close: true, reason: "complete" };
  const persons = peopleOf(people, playerCountry);
  if (outstanding.some((polity) => isPerson(persons, polity))) return { close: false, reason: "" };

  const rule = normalizeInstitutionVotingRule(voting.rule || {});
  if (rule.type === "unspecified") return { close: false, reason: "" };
  const statusIf = (choice) => {
    const ballots = { ...(voting.ballots || {}) };
    if (choice) for (const polity of outstanding) ballots[polity] = { polity, choice };
    return tallyInstitutionBallot({ institution, proposal: { ...proposal, voting: { ...voting, ballots } } }).status;
  };
  const vetoOutstanding = outstanding.some((polity) => isVetoHolder(institution, rule, polity));
  if (statusIf("yes") !== "passed") return { close: true, reason: "decided" };
  if (!vetoOutstanding && statusIf("") === "passed" && statusIf("no") === "passed") return { close: true, reason: "decided" };

  const activeMembers = new Set(list(institution?.members)
    .filter((member) => lower(member?.status || "member") !== "suspended")
    .map((member) => lower(member?.polity)));
  const exhausted = outstanding.every((polity) => (
    !activeMembers.has(lower(polity)) || institutionBallotAskCount(proposal, polity) >= INSTITUTION_BALLOT_MAX_ASKS
  ));
  return exhausted ? { close: true, reason: "exhausted" } : { close: false, reason: "" };
};

export const createInstitutionProposal = ({
  world: worldInput = {}, institutionId = "", proposal: proposalInput = {}, date = "",
} = {}) => {
  const { world, institutions, institution } = normalizedWorldAndInstitution(worldInput, institutionId);
  if (institution.status !== "active") throw new Error(`${institution.name} is not active.`);
  const proposal = normalizeInstitutionProposal({
    ...proposalInput,
    id: proposalInput.id || slug(proposalInput.title),
    status: "draft",
    createdDate: proposalInput.createdDate || date,
    lastUpdatedDate: date || proposalInput.lastUpdatedDate || proposalInput.createdDate,
  }, proposalInput.id || slug(proposalInput.title), world);
  if (!proposal) throw new Error("Proposal requires a stable id and title.");
  if (proposalMap(institution)[proposal.id]) throw new Error(`Proposal ${proposal.id} already exists in ${institution.name}.`);
  institution.proposals = { ...proposalMap(institution), [proposal.id]: proposal };
  institution.lastUpdatedDate = clean(date) || institution.lastUpdatedDate || "";
  commitInstitution(world, institutions, institution);
  return { world, institution, proposal };
};


export const lodgeInstitutionProposal = ({
  world: worldInput = {}, institutionId = "", proposal: proposalInput = {}, proposer = "", date = "",
} = {}) => {
  const proposerName = clean(proposer || proposalInput.createdBy);
  if (!proposerName) throw new Error("Institutional proposal requires a proposer.");
  const currentInstitution = resolveInstitutionRecord(worldInput, institutionId);
  if (!currentInstitution) throw new Error(`Unknown institution ${clean(institutionId) || "<blank>"}.`);
  if (!institutionCanTableProposal(currentInstitution, proposerName, proposalInput)) {
    throw new Error(`${proposerName} is not eligible to table ${clean(proposalInput?.type || "resolution")} proposals in ${currentInstitution.name}.`);
  }
  const created = createInstitutionProposal({
    world: worldInput,
    institutionId,
    date,
    proposal: {
      ...proposalInput,
      createdBy: proposerName,
      sponsorPolities: unique([proposerName, ...list(proposalInput.sponsorPolities)]),
    },
  });
  const debated = transitionInstitutionProposal({
    world: created.world,
    institutionId,
    proposalId: created.proposal.id,
    status: "debate",
    date,
  });
  return { ...debated, proposal: debated.proposal };
};

export const transitionInstitutionProposal = ({
  world: worldInput = {}, institutionId = "", proposalId = "", status = "", date = "",
} = {}) => {
  const { world, institutions, institution } = normalizedWorldAndInstitution(worldInput, institutionId);
  const proposal = clone(proposalMap(institution)[slug(proposalId)]);
  if (!proposal) throw new Error(`Unknown proposal ${clean(proposalId) || "<blank>"}.`);
  const nextStatus = lower(status);
  const allowed = transitionMap[lower(proposal.status)] || new Set();
  if (!allowed.has(nextStatus)) throw new Error(`Proposal ${proposal.id} cannot transition ${proposal.status} -> ${nextStatus}.`);
  proposal.status = nextStatus;
  proposal.lastUpdatedDate = clean(date) || proposal.lastUpdatedDate || "";
  institution.proposals = { ...proposalMap(institution), [proposal.id]: proposal };
  if (nextStatus === "withdrawn" && institution.lifecycleCases && typeof institution.lifecycleCases === "object") {
    for (const [caseId, entry] of Object.entries(institution.lifecycleCases)) {
      if (clean(entry?.proposalId) === clean(proposal.id) && ["pending", "negotiating", "pending-approval"].includes(lower(entry?.status))) {
        institution.lifecycleCases = {
          ...institution.lifecycleCases,
          [caseId]: { ...entry, status: "withdrawn", resolvedDate: proposal.lastUpdatedDate, updatedDate: proposal.lastUpdatedDate },
        };
      }
    }
  }
  institution.lastUpdatedDate = proposal.lastUpdatedDate || institution.lastUpdatedDate || "";
  commitInstitution(world, institutions, institution);
  return { world, institution, proposal };
};

export const addInstitutionProposalAmendment = ({
  world: worldInput = {}, institutionId = "", proposalId = "", amendment = {}, proposer = "", date = "",
} = {}) => {
  const { world, institutions, institution } = normalizedWorldAndInstitution(worldInput, institutionId);
  const proposal = clone(proposalMap(institution)[slug(proposalId)]);
  if (!proposal) throw new Error(`Unknown proposal ${clean(proposalId) || "<blank>"}.`);
  if (!["debate", "amendment"].includes(lower(proposal.status))) throw new Error("Amendments require debate/amendment status.");
  const requestedProposer = clean(proposer || amendment.proposedBy || amendment.sponsor);
  const member = memberByPolity(institution, requestedProposer);
  const canonicalProposer = clean(member?.polity);
  if (!canonicalProposer || !institutionCanProposeAmendment(institution, canonicalProposer, proposal)) {
    throw new Error(`${requestedProposer || "<blank>"} is not eligible to propose an amendment to ${proposal.title}.`);
  }
  const id = slug(amendment.id || `amendment-${list(proposal.amendments).length + 1}`);
  const text = clean(amendment.text || amendment.summary || amendment.description).slice(0, 4000);
  if (!id || !text) throw new Error("Amendment requires id/text.");
  if (list(proposal.amendments).some((entry) => entry.id === id)) throw new Error(`Amendment ${id} already exists.`);
  const next = {
    id,
    text,
    proposedBy: canonicalProposer,
    proposedDate: clean(amendment.proposedDate || date),
    status: "proposed",
    ...(amendment.revision && typeof amendment.revision === "object" && !Array.isArray(amendment.revision) ? { revision: clone(amendment.revision) } : {}),
  };
  proposal.amendments = [...list(proposal.amendments), next];
  proposal.status = "amendment";
  proposal.lastUpdatedDate = clean(date) || proposal.lastUpdatedDate || "";
  institution.proposals = { ...proposalMap(institution), [proposal.id]: normalizeInstitutionProposal(proposal, proposal.id, world) };
  commitInstitution(world, institutions, institution);
  const normalizedAmendment = institution.proposals[proposal.id].amendments.find((entry) => entry.id === id);
  return { world, institution, proposal: institution.proposals[proposal.id], amendment: normalizedAmendment };
};

export const resolveInstitutionProposalAmendment = ({
  world: worldInput = {}, institutionId = "", proposalId = "", amendmentId = "", status = "", requester = "", date = "",
} = {}) => {
  const { world, institutions, institution } = normalizedWorldAndInstitution(worldInput, institutionId);
  const proposal = clone(proposalMap(institution)[slug(proposalId)]);
  if (!proposal) throw new Error(`Unknown proposal ${clean(proposalId) || "<blank>"}.`);
  if (!["debate", "amendment"].includes(lower(proposal.status))) throw new Error("Amendments may only be resolved before formalization.");
  const nextStatus = lower(status);
  if (!["accepted", "rejected", "withdrawn"].includes(nextStatus)) throw new Error(`Unsupported amendment status ${nextStatus}.`);
  const amendmentKey = slug(amendmentId);
  const current = list(proposal.amendments).find((entry) => entry.id === amendmentKey);
  if (!current) throw new Error(`Unknown amendment ${clean(amendmentId) || "<blank>"}.`);
  if (lower(current.status) !== "proposed") throw new Error(`Amendment ${current.id} is already ${current.status}.`);
  const requestedBy = clean(requester);
  const member = memberByPolity(institution, requestedBy);
  const canonicalRequester = clean(member?.polity);
  if (!canonicalRequester) throw new Error("Amendment resolution requires a current institutional actor.");
  if (["accepted", "rejected"].includes(nextStatus)) {
    if (!proposalSponsor(proposal, canonicalRequester) || !institutionCanTableProposal(institution, canonicalRequester, proposal)) {
      throw new Error(`${canonicalRequester} is not a current sponsor authorized to resolve amendment ${current.id}.`);
    }
  } else if (lower(current.proposedBy) !== lower(canonicalRequester)) {
    throw new Error(`Only ${current.proposedBy || "the amendment proposer"} may withdraw amendment ${current.id}.`);
  }

  let revisionApplied = false;
  if (nextStatus === "accepted" && current.revision && typeof current.revision === "object") {
    if (clean(current.revision.title)) proposal.title = clean(current.revision.title).slice(0, 240);
    if (clean(current.revision.summary)) proposal.summary = clean(current.revision.summary).slice(0, 6000);
    if (Array.isArray(current.revision.consequences)) proposal.consequences = clone(current.revision.consequences);
    revisionApplied = Boolean(clean(current.revision.title) || clean(current.revision.summary) || Array.isArray(current.revision.consequences));
  }

  proposal.amendments = list(proposal.amendments).map((entry) => entry.id === amendmentKey
    ? { ...entry, status: nextStatus, resolvedBy: canonicalRequester, resolvedDate: clean(date), revisionApplied }
    : entry);
  const unresolved = proposal.amendments.some((entry) => lower(entry?.status || "proposed") === "proposed");
  proposal.status = unresolved ? "amendment" : "debate";
  proposal.lastUpdatedDate = clean(date) || proposal.lastUpdatedDate || "";
  institution.proposals = { ...proposalMap(institution), [proposal.id]: normalizeInstitutionProposal(proposal, proposal.id, world) };
  commitInstitution(world, institutions, institution);
  return {
    world, institution, proposal: institution.proposals[proposal.id],
    amendment: institution.proposals[proposal.id].amendments.find((entry) => entry.id === amendmentKey),
  };
};

export const openInstitutionProposalVoting = ({
  world: worldInput = {}, institutionId = "", proposalId = "", date = "",
} = {}) => {
  const { world, institutions, institution } = normalizedWorldAndInstitution(worldInput, institutionId);
  if (institution.status !== "active") throw new Error(`${institution.name} is not active.`);
  const proposal = clone(proposalMap(institution)[slug(proposalId)]);
  if (!proposal) throw new Error(`Unknown proposal ${clean(proposalId) || "<blank>"}.`);
  if (lower(proposal.status) !== "formalized") throw new Error("Proposal must be formalized before voting opens.");
  const rule = proposalRuleFor(institution, proposal);
  if (rule.type === "unspecified") {
    throw governanceError(
      `${institution.name} has no canonical voting rule for proposal type ${proposal.type}.`,
      INSTITUTION_GOVERNANCE_ERROR_CODES.VOTING_RULE_UNSPECIFIED,
      { institutionId: institution.id, institutionName: institution.name },
    );
  }
  const eligibleVoters = institutionEligibleVoters(institution, rule);
  if (!eligibleVoters.length) throw new Error("Institutional ballot has no eligible voters.");
  proposal.status = "voting";
  proposal.voting = {
    openedDate: clean(date),
    closedDate: "",
    rule: clone(rule),
    eligibleVoters,
    ballots: {},
    outcome: null,
  };
  proposal.lastUpdatedDate = clean(date) || proposal.lastUpdatedDate || "";
  institution.proposals = { ...proposalMap(institution), [proposal.id]: normalizeInstitutionProposal(proposal, proposal.id, world) };
  commitInstitution(world, institutions, institution);
  return { world, institution, proposal: institution.proposals[proposal.id] };
};


export const submitInstitutionProposalForVoting = ({
  world: worldInput = {}, institutionId = "", proposalId = "", date = "", requester = "",
} = {}) => {
  const initial = resolveInstitutionRecord(worldInput, institutionId);
  const proposal = initial?.proposals?.[slug(proposalId)];
  if (!proposal) throw new Error(`Unknown proposal ${clean(proposalId) || "<blank>"}.`);
  const requesterName = clean(requester);
  if (requesterName) {
    const isSponsor = lower(proposal.createdBy) === lower(requesterName)
      || list(proposal.sponsorPolities).some((polity) => lower(polity) === lower(requesterName));
    if (!isSponsor) throw new Error(`${requesterName} is not a sponsor of ${proposal.title}.`);
    if (!institutionCanTableProposal(initial, requesterName, proposal)) {
      throw new Error(`${requesterName} is not currently eligible to submit ${proposal.title} for voting.`);
    }
  }
  const unresolvedAmendments = list(proposal.amendments).filter((entry) => lower(entry?.status || "proposed") === "proposed");
  if (unresolvedAmendments.length) throw new Error("Proposal has unresolved amendments and cannot open voting yet.");
  let world = worldInput;
  let current = proposal;
  if (["debate", "amendment"].includes(lower(current.status))) {
    const formalized = transitionInstitutionProposal({ world, institutionId, proposalId, status: "formalized", date });
    world = formalized.world;
    current = formalized.proposal;
  }
  if (lower(current.status) !== "formalized") throw new Error("Proposal must be in debate/formalized state before voting can open.");
  return openInstitutionProposalVoting({ world, institutionId, proposalId, date });
};

export const callInstitutionProposalVote = ({
  world: worldInput = {}, institutionId = "", proposalId = "", date = "", caller = "",
} = {}) => {
  const institution = resolveInstitutionRecord(worldInput, institutionId);
  const proposal = institution?.proposals?.[slug(proposalId)];
  if (!proposal) throw new Error(`Unknown proposal ${clean(proposalId) || "<blank>"}.`);
  const callerName = clean(caller);
  if (!institutionCanCallProposalVote(institution, callerName, proposal)) {
    if (!institutionCanTableProposal(institution, callerName, proposal)) {
      throw new Error(`${callerName || "<blank>"} is not currently eligible to call a vote on ${proposal.title}.`);
    }
    const unresolvedAmendments = list(proposal.amendments)
      .filter((entry) => lower(entry?.status || "proposed") === "proposed");
    if (unresolvedAmendments.length) throw new Error("Proposal has unresolved amendments and cannot open voting yet.");
    throw new Error("Proposal must be in debate/formalized state before an eligible member can call a vote.");
  }
  // Deliberately omit requester here: submitInstitutionProposalForVoting's
  // requester path is sponsor-only and remains the AI/sponsor submit contract.
  return submitInstitutionProposalForVoting({ world: worldInput, institutionId, proposalId, date });
};

export const castInstitutionProposalVote = ({
  world: worldInput = {}, institutionId = "", proposalId = "", polity = "", choice = "",
  date = "", government = "", reason = "", playerCountry = "", people = null, authority = "npc",
} = {}) => {
  const { world, institutions, institution } = normalizedWorldAndInstitution(worldInput, institutionId);
  const proposal = clone(proposalMap(institution)[slug(proposalId)]);
  if (!proposal || lower(proposal.status) !== "voting" || !proposal.voting) throw new Error("Proposal is not open for voting.");
  const voter = clean(polity);
  const canonicalEligible = list(proposal.voting.eligibleVoters).find((entry) => lower(entry) === lower(voter));
  if (!canonicalEligible) throw new Error(`${voter || "<blank>"} is not eligible to vote on ${proposal.id}.`);
  const auth = lower(authority || "npc");
  // The seat acting now casts its own ballot; no model casts any person's.
  const isPlayer = playerCountry && lower(canonicalEligible) === lower(playerCountry);
  if (isPerson(peopleOf(people, playerCountry), canonicalEligible) && !["player", "admin"].includes(auth)) throw new Error("NPC/institution authority cannot cast the player's institutional vote.");
  if (!isPlayer && auth === "player") throw new Error("Player authority cannot cast another polity's institutional vote.");
  const existingBallot = Object.values(proposal.voting.ballots || {})
    .find((ballot) => lower(ballot?.polity) === lower(canonicalEligible));
  if (existingBallot) throw new Error(`${canonicalEligible} has already cast a ballot on ${proposal.id}.`);
  const normalizedChoice = lower(choice);
  if (!["yes", "no", "abstain", "veto"].includes(normalizedChoice)) throw new Error(`Unsupported vote ${choice || "<blank>"}.`);
  const rule = normalizeInstitutionVotingRule(proposal.voting.rule || {});
  if (normalizedChoice === "veto" && !isVetoHolder(institution, rule, canonicalEligible)) {
    throw new Error(`${canonicalEligible} does not hold veto authority in ${institution.name}.`);
  }
  proposal.voting.ballots = {
    ...(proposal.voting.ballots || {}),
    [canonicalEligible]: {
      polity: canonicalEligible,
      choice: normalizedChoice,
      date: clean(date),
      government: clean(government).slice(0, 240),
      reason: clean(reason).slice(0, 1200),
    },
  };
  proposal.lastUpdatedDate = clean(date) || proposal.lastUpdatedDate || "";
  institution.proposals = { ...proposalMap(institution), [proposal.id]: normalizeInstitutionProposal(proposal, proposal.id, world) };
  commitInstitution(world, institutions, institution);
  return { world, institution, proposal: institution.proposals[proposal.id], ballot: institution.proposals[proposal.id].voting.ballots[canonicalEligible] };
};

export const closeInstitutionProposalVoting = ({
  world: worldInput = {}, institutionId = "", proposalId = "", date = "",
} = {}) => {
  const { world, institutions, institution } = normalizedWorldAndInstitution(worldInput, institutionId);
  const proposal = clone(proposalMap(institution)[slug(proposalId)]);
  if (!proposal || lower(proposal.status) !== "voting" || !proposal.voting) throw new Error("Proposal is not open for voting.");
  const outcome = tallyInstitutionBallot({ institution, proposal });
  proposal.status = outcome.status;
  proposal.voting.closedDate = clean(date);
  proposal.voting.outcome = outcome;
  proposal.lastUpdatedDate = clean(date) || proposal.lastUpdatedDate || "";
  institution.proposals = { ...proposalMap(institution), [proposal.id]: normalizeInstitutionProposal(proposal, proposal.id, world) };

  // Lifecycle proposals must close their canonical lifecycle case even when
  // the institution rejects/vetoes the proposal. Passed proposals resolve
  // during implementation so the actual membership/status consequence stays
  // authoritative; failed/vetoed proposals terminate the pending case here.
  if (!["passed", "implementation"].includes(lower(outcome.status))) {
    const lifecycleCase = Object.values(institution.lifecycleCases || {})
      .find((entry) => clean(entry?.proposalId) === clean(proposal.id));
    if (lifecycleCase) {
      institution.lifecycleCases = {
        ...(institution.lifecycleCases || {}),
        [lifecycleCase.id]: {
          ...lifecycleCase,
          status: "rejected",
          decision: lifecycleCase.decision || "reject",
          resolvedDate: clean(date),
          updatedDate: clean(date),
          reason: lifecycleCase.reason || clean(outcome.reason),
        },
      };
    }
  }

  commitInstitution(world, institutions, institution);
  return { world, institution, proposal: institution.proposals[proposal.id], outcome };
};

const normalizeConsequenceKind = (value) => lower(value).replace(/[\s_]+/g, "-");

// A person's own yes to the accession a passed ballot carries out, when it
// was an invitation they accepted: the lifecycle case this ballot was opened
// for (its proposalId) is an invitation to them, and they answered it
// accept or seek-observer. Only a case's own subject answers it
// (institutionLifecycleCore.js "respond"), and no model answers for a person
// (lifecycleAuthority), so the case is their word. An invitation's ballot is
// written in its inviter's name, the invitee is no member and holds no vote,
// so an accepted invitation passed and was then held up for want of the
// invitee's consent: where the members vote on newcomers, nobody who
// accepted one was ever admitted.
const ACCEPTED_INVITATION_DECISIONS = new Set(["accept", "seek-observer"]);
const acceptedInvitationTo = (institution, proposal, person) => Object.values(institution?.lifecycleCases || {}).some((entry) => (
  Boolean(clean(proposal?.id)) && slug(entry?.proposalId) === slug(proposal?.id)
  && lower(entry?.polity) === lower(person)
  && ["invitation", "founding-invitation"].includes(lower(entry?.kind))
  && ACCEPTED_INVITATION_DECISIONS.has(lower(entry?.decision))
));

export const implementInstitutionProposal = ({
  world: worldInput = {},
  institutionId = "",
  proposalId = "",
  date = "",
  playerCountry = "",
  people = null,
  externalConsequenceApplier = null,
} = {}) => {
  const persons = peopleOf(people, playerCountry);
  const { world: baseWorld, institutions: baseInstitutions, institution: baseInstitution } = normalizedWorldAndInstitution(worldInput, institutionId);
  const proposal = clone(proposalMap(baseInstitution)[slug(proposalId)]);
  if (!proposal) throw new Error(`Unknown proposal ${clean(proposalId) || "<blank>"}.`);
  if (![["passed"], ["implementation"]].flat().includes(lower(proposal.status))) {
    throw new Error(`Proposal ${proposal.id} must be passed before implementation.`);
  }

  let world = baseWorld;
  const applied = list(proposal.implementation?.applied).map(clone);
  const alreadyApplied = new Set(applied.map((entry) => clean(entry?.id)).filter(Boolean));
  const pending = [];
  const consequences = list(proposal.consequences);
  const ambiguousAcceptedAmendments = acceptedAmendments(proposal)
    .filter((entry) => entry?.revisionApplied !== true);
  if (consequences.length && ambiguousAcceptedAmendments.length) {
    const amendmentIds = ambiguousAcceptedAmendments.map((entry) => entry.id).filter(Boolean).join(", ");
    const institutions = normalizeInstitutions(world.institutions, world);
    const institution = institutions.byId[baseInstitution.id];
    const currentProposal = clone(proposalMap(institution)[proposal.id] || proposal);
    currentProposal.status = "implementation";
    currentProposal.implementation = {
      status: "blocked",
      applied,
      pending: consequences.map((entry, index) => ({
        ...clone(entry),
        id: clean(entry?.id) || `consequence-${index + 1}`,
        blockedReason: `Accepted textual amendment${ambiguousAcceptedAmendments.length === 1 ? "" : "s"} ${amendmentIds || "(unspecified)"} require explicit consequence reconciliation before external execution.`,
      })),
      lastUpdatedDate: clean(date),
      note: "Accepted amendment text changed the legal proposal without an explicit structured consequence revision; external execution is fail-closed.",
    };
    currentProposal.lastUpdatedDate = clean(date) || currentProposal.lastUpdatedDate || "";
    institution.proposals = { ...proposalMap(institution), [proposal.id]: normalizeInstitutionProposal(currentProposal, proposal.id, world) };
    institution.lastUpdatedDate = clean(date) || institution.lastUpdatedDate || "";
    institutions.byId[institution.id] = institution;
    world = { ...world, institutions };
    return { world, institution, proposal: institution.proposals[proposal.id], implementation: institution.proposals[proposal.id].implementation };
  }

  for (let index = 0; index < consequences.length; index += 1) {
    const consequence = consequences[index] && typeof consequences[index] === "object" ? consequences[index] : {};
    const id = clean(consequence.id) || `consequence-${index + 1}`;
    if (alreadyApplied.has(id)) continue;
    const kind = normalizeConsequenceKind(consequence.kind || consequence.type);
    let result = null;

    if (kind === "declaration" || kind === "policy-commitment") {
      // A declaratory resolution or institution-level policy commitment is fully
      // materialized by the canonical proposal and its outcome event. Neither is
      // reusable execution authority for a later sovereign/world mutation.
      result = { world };
    } else if (["institution-membership", "membership"].includes(kind)) {
      const membershipOp = lower(consequence.op);
      const targetPolity = clean(consequence.polity);
      // Any person's accession is their own to affirm, not only the acting seat's.
      const person = persons.find((name) => lower(name) === lower(targetPolity)) || "";
      const targetsPlayerAccession = Boolean(person) && ["join", "restore"].includes(membershipOp);
      const playerAffirmed = targetsPlayerAccession && (
        lower(proposal.createdBy) === lower(person)
        || list(proposal.sponsorPolities).some((polity) => lower(polity) === lower(person))
        || Object.values(proposal?.voting?.ballots || {}).some((ballot) => (
          lower(ballot?.polity) === lower(person) && lower(ballot?.choice) === "yes"
        ))
        || acceptedInvitationTo(baseInstitution, proposal, person)
      );
      if (targetsPlayerAccession && !playerAffirmed) {
        result = { world, error: "Player accession/restore requires explicit player sponsorship/application or an affirmative player ballot." };
      } else result = applyInstitutionMembershipResolution({
        world,
        institutionId: consequence.institutionId || institutionId,
        op: consequence.op,
        polity: consequence.polity,
        status: consequence.status,
        role: consequence.role,
        date,
        sourceProposalId: proposal.id,
        note: consequence.note || proposal.title,
      });
    } else if (["institution-charter", "charter"].includes(kind)) {
      result = applyInstitutionCharterResolution({
        world,
        institutionId: consequence.institutionId || institutionId,
        charterPatch: consequence.charterPatch || consequence.patch || {},
        date,
        sourceProposalId: proposal.id,
      });
    }
    else if (["institution-status", "status"].includes(kind)) {
      result = applyInstitutionStatusResolution({
        world,
        institutionId: consequence.institutionId || institutionId,
        status: consequence.status,
        date,
        sourceProposalId: proposal.id,
        note: consequence.note || proposal.title,
      });
    }

    if (!result && typeof externalConsequenceApplier === "function") {
      result = externalConsequenceApplier({
        world,
        consequence: { ...clone(consequence), id, kind: kind || "unknown" },
        institution: resolveInstitutionRecord(world, institutionId),
        proposal: clone(proposal),
        date: clean(date),
      });
    }

    if (result && !result.error && result.world) {
      world = result.world;
      applied.push({ id, kind, date: clean(date) });
      alreadyApplied.add(id);
    } else {
      pending.push({
        ...clone(consequence),
        id,
        kind: kind || "unknown",
        ...(result?.error ? { blockedReason: clean(result.error) } : {}),
      });
    }
  }

  const institutions = normalizeInstitutions(world.institutions, world);
  const institution = institutions.byId[baseInstitution.id];
  const currentProposal = clone(proposalMap(institution)[proposal.id] || proposal);
  currentProposal.status = "implementation";
  currentProposal.implementation = {
    status: pending.length ? (applied.length ? "partial" : "blocked") : "complete",
    applied,
    pending,
    lastUpdatedDate: clean(date),
    note: pending.length ? "One or more consequences require another canonical owner or could not be applied safely." : "Institution-owned consequences materialized.",
  };
  currentProposal.lastUpdatedDate = clean(date) || currentProposal.lastUpdatedDate || "";
  institution.proposals = { ...proposalMap(institution), [proposal.id]: normalizeInstitutionProposal(currentProposal, proposal.id, world) };
  institution.lastUpdatedDate = clean(date) || institution.lastUpdatedDate || "";
  institutions.byId[institution.id] = institution;
  world = { ...world, institutions };
  return { world, institution, proposal: institution.proposals[proposal.id], implementation: institution.proposals[proposal.id].implementation };
};

const systemTextForCommand = (institution, proposal, command, detail = {}) => {
  const title = proposal?.title || proposal?.id || "Proposal";
  if (command === "create") return `${institution.name}: proposal opened — ${title}.`;
  if (command === "lodge-proposal") return `${detail.proposer || proposal?.createdBy || "A member"} tabled ${title} for debate in ${institution.name}.`;
  if (command === "submit-for-vote") return `${institution.name}: ${title} was formally submitted and voting opened.`;
  if (command === "call-vote") return `${detail.caller || "An eligible member"} called a formal vote on ${title} in ${institution.name}.`;
  if (command === "status") return `${institution.name}: ${title} moved to ${proposal.status}.`;
  if (command === "amendment") return `${institution.name}: amendment proposed for ${title}.`;
  if (command === "amendment-status") return `${institution.name}: amendment ${detail.amendmentId || ""} ${detail.status}.`;
  if (command === "open-voting") return `${institution.name}: voting opened on ${title}.`;
  if (command === "vote") return `${detail.polity} cast a recorded ballot on ${title}.`;
  if (command === "close-voting") return `${institution.name}: ${title} ${proposal.status}${detail.outcome?.reason ? ` (${detail.outcome.reason})` : ""}.`;
  if (command === "implement") return `${institution.name}: implementation updated for ${title} — ${proposal.implementation?.status || "pending"}.`;
  return `${institution.name}: ${title} updated.`;
};

const appendInstitutionSystemMessage = (chats, channelId, text, date) => chats.map((chat) => {
  if (clean(chat?.id) !== clean(channelId)) return chat;
  const message = {
    role: "system",
    speaker: "System",
    text: clean(text),
    time: clean(date),
  };
  return normalizeChatEntry({ ...chat, messages: [...list(chat.messages), message] }) || chat;
});

const proposalOutcomeEventId = (institution, proposal) => `institution-resolution-${slug(institution?.id || institution?.name)}-${slug(proposal?.id)}`;

// Ballot `reason` is the deliberately public rationale stored on the legal
// institution record. It is safe to surface in institutional history; private
// PWv2 decision context never enters this function. Keep the selection tiny and
// deterministic so outcome events remain useful without becoming a second
// transcript of the entire vote.
const publicBallotHighlights = (proposal = {}, outcome = {}, limit = 3) => {
  const ballots = Object.values(proposal?.voting?.ballots || {})
    .map((ballot) => ({
      polity: clean(ballot?.polity),
      choice: lower(ballot?.choice),
      reason: clean(ballot?.reason).slice(0, 240),
    }))
    .filter((ballot) => ballot.polity && ballot.reason && ["yes", "no", "abstain", "veto"].includes(ballot.choice));
  if (!ballots.length) return [];

  const preferred = lower(outcome?.status) === "vetoed"
    ? ["veto", "no", "yes", "abstain"]
    : lower(outcome?.status) === "passed"
      ? ["yes", "no", "veto", "abstain"]
      : ["no", "veto", "yes", "abstain"];
  const picked = [];
  const used = new Set();
  for (const choice of preferred) {
    const ballot = ballots.find((entry) => entry.choice === choice && !used.has(lower(entry.polity)));
    if (!ballot) continue;
    picked.push(ballot);
    used.add(lower(ballot.polity));
    if (picked.length >= limit) return picked;
  }
  for (const ballot of ballots) {
    if (used.has(lower(ballot.polity))) continue;
    picked.push(ballot);
    used.add(lower(ballot.polity));
    if (picked.length >= limit) break;
  }
  return picked;
};

// An outcome's headline and line, whole sentences, so a language pack can
// translate each (the game's own English; the shipped packs carry it).
const outcomeEventTitle = (status, name, title) => {
  if (status === "passed") return `${name} Approves ${title}`;
  if (status === "vetoed") return `${name} Vote on ${title} Is Vetoed`;
  return `${name} Rejects ${title}`;
};

const outcomeEventDescription = (status, { name, title, yes, no, abstain, veto, participating, eligible, rest }) => {
  if (status === "passed") return `${name} formally approved ${title}. Recorded ballot: ${yes} yes, ${no} no, ${abstain} abstain${veto ? `, ${veto} veto` : ""}; ${participating}/${eligible} eligible members participated.${rest ? ` ${rest}` : ""}`;
  if (status === "vetoed") return `${name} formally vetoed ${title}. Recorded ballot: ${yes} yes, ${no} no, ${abstain} abstain${veto ? `, ${veto} veto` : ""}; ${participating}/${eligible} eligible members participated.${rest ? ` ${rest}` : ""}`;
  return `${name} formally rejected ${title}. Recorded ballot: ${yes} yes, ${no} no, ${abstain} abstain${veto ? `, ${veto} veto` : ""}; ${participating}/${eligible} eligible members participated.${rest ? ` ${rest}` : ""}`;
};

// The proposal types whose ballot is a major event.
const MAJOR_PROPOSAL_TYPES = new Set(["charter-amendment", "accession", "agreement", "treaty"]);

// `playerRelated` is the game country's mark: single player's player, and the
// host's own seat in a shared game, which is how the host's view reads it
// (multiplayer/host/projection.js projectEvents). Marked by the acting seat,
// a ballot a guest cast, closed for that guest by the post-turn settlement or
// by the guest's own vote, was the host's own event on the host's screen
// (FOLLOWUPS A8). Every other player's screen marks an event its own by the
// polities it says it concerns (runtime/eventConcerns.js), and an outcome said
// none: a ballot a guest cast was "about the player" for one name alone (the
// review of 2026-11-18, simulation 6). Where several people play (`people`),
// it names the people who cast a ballot. With one, nothing is added.
const proposalOutcomeEvent = ({ institution, proposal, outcome, date = "", playerCountry = "", people = null } = {}) => {
  if (!institution || !proposal || !outcome) return null;
  const persons = peopleOf(people, playerCountry);
  const voters = persons.length > 1
    ? persons.filter((person) => Object.values(proposal?.voting?.ballots || {}).some((ballot) => lower(ballot?.polity) === lower(person)))
    : [];
  const status = lower(outcome.status || proposal.status);
  const title = outcomeEventTitle(status, institution.name, proposal.title);
  const acceptedClauses = acceptedAmendments(proposal)
    .map((entry) => clean(entry?.text).slice(0, 320))
    .filter(Boolean)
    .slice(0, 3);
  const summary = [
    clean(proposal.summary).slice(0, 700),
    acceptedClauses.length ? `Accepted amendments: ${acceptedClauses.join("; ")}` : "",
  ].filter(Boolean).join(" ").slice(0, 1200);
  const highlights = publicBallotHighlights(proposal, outcome);
  const publicPositions = highlights.length
    ? ` Public positions: ${highlights.map((ballot) => `${ballot.polity} (${ballot.choice}) — ${ballot.reason}`).join("; ")}.`
    : "";
  const description = outcomeEventDescription(status, {
    name: institution.name,
    title: proposal.title,
    yes: Number(outcome.yes) || 0,
    no: Number(outcome.no) || 0,
    abstain: Number(outcome.abstain) || 0,
    veto: Number(outcome.veto) || 0,
    participating: Number(outcome.participating) || 0,
    eligible: Number(outcome.eligible) || 0,
    rest: `${summary}${publicPositions}`.trim(),
  });
  // How much a closed ballot matters, and what it is about, is its proposal's
  // type (the key its charter's rules go by), never the words of its title or
  // summary: an English word list ("defence", "troop", "sanction") made a vote
  // military and major, and the same vote written in French was neither.
  const major = MAJOR_PROPOSAL_TYPES.has(lower(proposal.type));
  const gameCountry = sharedGameHostCountry() || playerCountry;
  const playerBallot = Object.values(proposal?.voting?.ballots || {}).some((ballot) => lower(ballot?.polity) === lower(gameCountry));
  return {
    id: proposalOutcomeEventId(institution, proposal),
    date: clean(date || proposal?.voting?.closedDate),
    title: title.slice(0, 240),
    description: description.trim().slice(0, 2400),
    importance: major ? "major" : "minor",
    kind: "diplomacy",
    tags: ["Diplomacy", "Politics"],
    notable: status === "passed" || status === "vetoed",
    playerRelated: playerBallot,
    ...(voters.length ? { concerns: voters } : {}),
    source: "institutional-governance",
    agency: {
      principal: institution.name,
      principalKind: "institution",
      authority: "autonomous",
      authorityRef: "",
      sovereignPolity: "",
      sovereignActors: [],
    },
  };
};

const appendProposalOutcomeEvent = (events, payload) => {
  const event = proposalOutcomeEvent(payload);
  if (!event) return normalizeEvents(events);
  const normalized = normalizeEvents(events);
  if (normalized.some((entry) => clean(entry.id) === clean(event.id))) return normalized;
  return normalizeEvents([...normalized, event]);
};

export const applyInstitutionGovernanceCommand = ({
  world: worldInput = {}, chats: chatsInput = [], events: eventsInput = [], institutionId = "", playerCountry = "", date = "", command = {},
  externalConsequenceApplier = null, people = null,
} = {}) => {
  const materialized = materializeInstitutionalChannel({
    world: worldInput,
    chats: chatsInput,
    institutionId,
    playerCountry,
    date,
  });
  let result;
  const type = lower(command.type);
  const common = { world: materialized.world, institutionId, date };
  if (type === "create") result = createInstitutionProposal({ ...common, proposal: command.proposal || command });
  else if (type === "lodge-proposal") result = lodgeInstitutionProposal({ ...common, proposal: command.proposal || command, proposer: command.proposer });
  else if (type === "submit-for-vote") result = submitInstitutionProposalForVoting({ ...common, proposalId: command.proposalId, requester: command.requester });
  else if (type === "call-vote") result = callInstitutionProposalVote({ ...common, proposalId: command.proposalId, caller: command.caller });
  else if (type === "status") result = transitionInstitutionProposal({ ...common, proposalId: command.proposalId, status: command.status });
  else if (type === "amendment") result = addInstitutionProposalAmendment({ ...common, proposalId: command.proposalId, amendment: command.amendment || command, proposer: command.proposer });
  else if (type === "amendment-status") result = resolveInstitutionProposalAmendment({ ...common, proposalId: command.proposalId, amendmentId: command.amendmentId, status: command.status, requester: command.requester });
  else if (type === "open-voting") result = openInstitutionProposalVoting({ ...common, proposalId: command.proposalId });
  else if (type === "vote") result = castInstitutionProposalVote({
    ...common,
    proposalId: command.proposalId,
    polity: command.polity,
    choice: command.choice,
    government: institutionGovernmentSnapshot(materialized.world, command.polity),
    reason: command.reason,
    playerCountry,
    people,
    authority: command.authority || "npc",
  });
  else if (type === "close-voting") result = closeInstitutionProposalVoting({ ...common, proposalId: command.proposalId });
  else if (type === "implement") result = implementInstitutionProposal({ ...common, proposalId: command.proposalId, playerCountry, people, externalConsequenceApplier });
  else throw new Error(`Unsupported institutional governance command ${command.type || "<blank>"}.`);

  let outcome = result.outcome || null;
  let closedThisCommand = type === "close-voting";
  let implementation = result.implementation || null;
  if (type === "close-voting" && outcome?.status === "passed" && command.implementWhenPassed === true) {
    const implemented = implementInstitutionProposal({
      world: result.world, institutionId, proposalId: result.proposal.id, date, playerCountry, people, externalConsequenceApplier,
    });
    result = { ...result, ...implemented, outcome };
    implementation = implemented.implementation;
  }
  if (type === "vote" && command.finalizeWhenComplete === true && lower(result.proposal?.status) === "voting") {
    const settlement = institutionBallotSettlement({
      institution: resolveInstitutionRecord(result.world, institutionId),
      proposal: result.proposal,
      playerCountry,
      people,
    });
    if (settlement.close) {
      const closed = closeInstitutionProposalVoting({ world: result.world, institutionId, proposalId: result.proposal.id, date });
      result = { ...result, ...closed, ballot: result.ballot };
      outcome = closed.outcome;
      closedThisCommand = true;
      if (outcome.status === "passed" && command.implementWhenPassed === true) {
        const implemented = implementInstitutionProposal({
          world: result.world, institutionId, proposalId: result.proposal.id, date, playerCountry, people, externalConsequenceApplier,
        });
        result = { ...result, ...implemented, outcome };
        implementation = implemented.implementation;
      }
    }
  }

  const institution = resolveInstitutionRecord(result.world, institutionId);
  const proposal = result.proposal;
  const text = systemTextForCommand(institution, proposal, type, {
    ...command,
    outcome,
  });
  const chats = reconcileChatsForPlayer(
    appendInstitutionSystemMessage(materialized.chats, materialized.channel.id, text, date),
    result.world,
    playerCountry,
  );
  const events = closedThisCommand
    ? appendProposalOutcomeEvent(eventsInput, { institution, proposal, outcome, date, playerCountry, people })
    : normalizeEvents(eventsInput);
  return {
    ...result, outcome, implementation, events, chats,
    channel: findInstitutionalChannel(chats, institution.id) || materialized.channel,
  };
};


// After the post-turn ballot request (costs none of its own): every government
// that request asked and that still has not voted is counted as asked once
// more, then every open ballot in the people's institutions that
// institutionBallotSettlement says can close is closed, and what passed is
// implemented, each written for the person whose institution it is. `asked` is
// [{ institutionId, proposalId, actors }]; pass none when the request failed,
// so a provider outage is never held against a seat.
export const settleInstitutionBallotsCore = ({
  world: worldInput = {}, chats: chatsInput = [], events: eventsInput = [], playerCountry = "", date = "", asked = [],
  people = null,
} = {}) => {
  const persons = peopleOf(people, playerCountry);
  let world = clone(worldInput || {});
  world.institutions = normalizeInstitutions(world.institutions, world);
  let chats = list(chatsInput);
  let events = normalizeEvents(eventsInput);
  let changed = false;
  for (const item of list(asked)) {
    const resolved = resolveInstitutionRecord(world, item?.institutionId);
    const institution = resolved ? world.institutions.byId[resolved.id] : null;
    const proposal = institution?.proposals?.[slug(item?.proposalId)];
    if (!proposal || lower(proposal.status) !== "voting" || !proposal.voting) continue;
    const recorded = new Set(Object.values(proposal.voting.ballots || {}).map((ballot) => lower(ballot?.polity)).filter(Boolean));
    const counts = { ...(proposal.voting.asked || {}) };
    for (const actor of unique(item?.actors)) {
      const voter = list(proposal.voting.eligibleVoters).find((entry) => lower(entry) === lower(actor));
      if (!voter || recorded.has(lower(voter))) continue;
      counts[voter] = institutionBallotAskCount(proposal, voter) + 1;
      changed = true;
    }
    institution.proposals = {
      ...institution.proposals,
      [proposal.id]: normalizeInstitutionProposal({ ...proposal, voting: { ...proposal.voting, asked: counts } }, proposal.id, world),
    };
  }

  const closed = [];
  const failed = [];
  const seen = new Set();
  for (const person of persons) {
    for (const { institution: row } of institutionsForPolity(world, person, { includeSuspended: false })) {
      const institutionId = clean(row?.id);
      if (!institutionId || seen.has(lower(institutionId))) continue;
      seen.add(lower(institutionId));
      const proposalIds = Object.keys(resolveInstitutionRecord(world, institutionId)?.proposals || {});
      for (const proposalId of proposalIds) {
        const institution = resolveInstitutionRecord(world, institutionId);
        const proposal = institution?.proposals?.[proposalId];
        const settlement = institutionBallotSettlement({ institution, proposal, playerCountry, people: persons });
        if (!settlement.close) continue;
        try {
          const result = applyInstitutionGovernanceCommand({
            world, chats, events, institutionId, playerCountry: person, people: persons, date,
            command: { type: "close-voting", proposalId, implementWhenPassed: true },
          });
          world = result.world;
          chats = result.chats;
          events = result.events;
          changed = true;
          closed.push({ institutionId, proposalId, reason: settlement.reason, status: clean(result.outcome?.status) });
        } catch (error) {
          failed.push({ institutionId, proposalId, reason: clean(error?.message || error) });
        }
      }
    }
  }
  return { world, chats, events, closed, failed, changed };
};

export const commitInstitutionBallotSettlement = async ({
  playerCountry = "", date = "", asked = [], expectedGameId = "",
} = {}) => {
  let result = null;
  const committed = await mutateCanonicalTurnState(({ world, chats, events, game }) => {
    const player = playerCountry || game?.country || "";
    result = settleInstitutionBallotsCore({
      world, chats, events, asked,
      playerCountry: player,
      people: humanCountriesWith(game, player),
      date: date || game?.gameDate || "",
    });
    return result.changed ? { world: result.world, chats: result.chats, events: result.events } : null;
  }, { playerCountry, expectedGameId });
  return { closed: result?.closed || [], failed: result?.failed || [], committed: Boolean(result?.changed && !committed?.skipped) };
};

const activeInstitutionalMemberForPlayer = (world, institutionId, playerCountry) => {
  const institution = resolveInstitutionRecord(world, institutionId);
  if (!institution || lower(institution.status || "active") !== "active") {
    throw new Error("Institution is not active.");
  }
  const member = memberByPolity(institution, playerCountry);
  if (!member || lower(member.status || "member") === "suspended") {
    throw new Error("Your polity is not an active participant in this institution.");
  }
  return { institution, member };
};

export const commitInstitutionalPlayerProposal = async ({
  institutionId = "", playerCountry = "", date = "", expectedGameId = "", proposal = {}, fence = null,
} = {}) => {
  // In a shared game the host does this, for this player (sharedInstitutions.js).
  if (institutionsGoToHost()) {
    return askHostForInstitution("proposal", {
      institutionId,
      proposal: {
        ...(proposal?.id ? { id: proposal.id } : {}),
        type: proposal?.type,
        title: proposal?.title,
        summary: proposal?.summary,
        ...(proposal?.note ? { note: proposal.note } : {}),
        ...(Array.isArray(proposal?.sponsorPolities) ? { sponsorPolities: proposal.sponsorPolities } : {}),
        ...(proposal?.consequences ? { consequences: proposal.consequences } : {}),
      },
    });
  }
  let result = null;
  const committed = await mutateCanonicalTurnState(({ world, chats, events, game }) => {
    const player = clean(playerCountry || game?.country);
    const { institution } = activeInstitutionalMemberForPlayer(world, institutionId, player);
    if (!institutionCanTableProposal(institution, player, proposal)) {
      throw new Error(`${player} is not eligible to table this proposal under the institution's current charter.`);
    }
    result = applyInstitutionGovernanceCommand({
      world, chats, events, institutionId, playerCountry: player, date: date || game?.gameDate || "",
      command: {
        type: "lodge-proposal",
        proposer: player,
        proposal: {
          ...clone(proposal),
          createdBy: player,
          sponsorPolities: unique([player, ...list(proposal?.sponsorPolities)]),
        },
      },
    });
    return { world: result.world, chats: result.chats, events: result.events };
  }, { playerCountry, expectedGameId, fence });
  if (!result || committed?.skipped) throw new Error("Institutional proposal was not committed.");
  return { ...result, world: committed.world, chats: committed.chat || result.chats, events: committed.events || result.events };
};

export const commitInstitutionalPlayerVoteRequest = async ({
  institutionId = "", proposalId = "", playerCountry = "", date = "", expectedGameId = "", fence = null,
} = {}) => {
  // In a shared game the host does this, for this player (sharedInstitutions.js).
  // A charter without a voting rule is given one there first, by the host's AI.
  if (institutionsGoToHost()) return askHostForInstitution("voteRequest", { institutionId, proposalId });
  let result = null;
  const committed = await mutateCanonicalTurnState(({ world, chats, events, game }) => {
    const player = clean(playerCountry || game?.country);
    const { institution } = activeInstitutionalMemberForPlayer(world, institutionId, player);
    const proposal = institution?.proposals?.[slug(proposalId)];
    if (!proposal) throw new Error(`Unknown proposal ${clean(proposalId) || "<blank>"}.`);
    if (!institutionCanCallProposalVote(institution, player, proposal)) {
      if (!institutionCanTableProposal(institution, player, proposal)) {
        throw new Error(`${player} is not currently eligible to call a vote on ${proposal.title}.`);
      }
      const unresolvedAmendments = list(proposal.amendments)
        .filter((entry) => lower(entry?.status || "proposed") === "proposed");
      if (unresolvedAmendments.length) throw new Error("Proposal has unresolved amendments and cannot open voting yet.");
      throw new Error("Proposal must be in debate/formalized state before you can call a vote.");
    }
    result = applyInstitutionGovernanceCommand({
      world, chats, events, institutionId, playerCountry: player, date: date || game?.gameDate || "",
      command: { type: "call-vote", proposalId, caller: player },
    });
    return { world: result.world, chats: result.chats, events: result.events };
  }, { playerCountry, expectedGameId, fence });
  if (!result || committed?.skipped) throw new Error("Institutional vote request was not committed.");
  return { ...result, world: committed.world, chats: committed.chat || result.chats, events: committed.events || result.events };
};

export const commitInstitutionGovernanceCommand = async ({
  institutionId = "", playerCountry = "", date = "", command = {}, expectedGameId = "",
  expectedGameDate = "", expectedRound = null, externalConsequenceApplier = null, fence = null,
} = {}) => {
  // In a shared game the host does this, for this player (sharedInstitutions.js).
  if (institutionsGoToHost()) return askHostForInstitution("governance", { institutionId, command });
  let result = null;
  const committed = await mutateCanonicalTurnState(({ world, chats, events, game }) => {
    if (clean(expectedGameDate) && clean(game?.gameDate) !== clean(expectedGameDate)) {
      throw new Error("Campaign date changed while institutional governance reasoning was in flight.");
    }
    if (expectedRound !== null && expectedRound !== undefined && Number.isFinite(Number(expectedRound))
        && Number(game?.round || 0) !== Number(expectedRound)) {
      throw new Error("Campaign round changed while institutional governance reasoning was in flight.");
    }
    result = applyInstitutionGovernanceCommand({
      world,
      chats,
      events,
      institutionId,
      playerCountry: playerCountry || game?.country || "",
      people: humanCountriesWith(game, playerCountry || game?.country || ""),
      date: date || game?.gameDate || "",
      command,
      externalConsequenceApplier,
    });
    return { world: result.world, chats: result.chats, events: result.events };
  }, { playerCountry, expectedGameId, fence });
  if (!result || committed?.skipped) throw new Error("Institutional governance command was not committed.");
  return { ...result, world: committed.world, chats: committed.chat || result.chats, events: committed.events || result.events };
};


const institutionGovernmentSnapshot = (world, polity) => {
  const actor = getPoliticalProfile(world, polity);
  if (!actor) return "";
  const government = actor.government || {};
  const parties = list(actor.parties);
  const governingIds = unique([
    ...list(government.rulingPartyIds),
    ...list(government.coalitionPartyIds),
  ]);
  const governingNames = governingIds.map((id) => {
    const party = parties.find((entry) => lower(entry?.id) === lower(id) || lower(entry?.name) === lower(id));
    return clean(party?.name || id);
  }).filter(Boolean);
  const officeholderName = (value) => clean(typeof value === "string" ? value : value?.name || value?.id);
  const head = officeholderName(government.headOfGovernment) || officeholderName(government.headOfState);
  return [governingNames.join(" + "), head, clean(government.form)].filter(Boolean).join(" | ").slice(0, 240);
};

const appendInstitutionLeaderReply = ({ chats, channelId, speakingAs, code = "", reply = "", memorySummary = "", reaction = "", date = "" }) => {
  const visibleReply = clean(reply);
  if (!visibleReply) throw new Error("Institutional diplomatic reply is blank.");
  return list(chats).map((chat) => {
    if (clean(chat?.id) !== clean(channelId)) return chat;
    const messages = list(chat.messages).map(clone);
    if (clean(reaction)) {
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (lower(messages[index]?.role) !== "user") continue;
        messages[index] = {
          ...messages[index],
          reactions: {
            ...(messages[index].reactions || {}),
            [clean(speakingAs)]: { emoji: clean(reaction), code: clean(code) },
          },
        };
        break;
      }
    }
    messages.push({
      role: "leader",
      speaker: clean(speakingAs),
      code: clean(code),
      text: visibleReply,
      time: clean(date),
      ...(clean(memorySummary) ? { memorySummary: clean(memorySummary) } : {}),
    });
    return normalizeChatEntry({ ...chat, messages }) || chat;
  });
};


const institutionMemberForPolity = (institution, polity) => list(institution?.members)
  .find((member) => lower(member?.polity) === lower(polity));

export const applyInstitutionalPlayerMessage = ({
  world: worldInput = {}, chats: chatsInput = [], institutionId = "", playerCountry = "", text = "", date = "",
} = {}) => {
  const messageText = clean(text);
  if (!messageText) throw new Error("Institutional diplomatic message is blank.");
  const materialized = materializeInstitutionalChannel({
    world: worldInput, chats: chatsInput, institutionId, playerCountry, date,
  });
  const institution = resolveInstitutionRecord(materialized.world, institutionId);
  if (!institution || lower(institution.status || "active") === "dissolved") {
    throw new Error("This institution is not active.");
  }
  const membership = institutionMemberForPolity(institution, playerCountry);
  if (!membership || lower(membership.status || "member") === "suspended") {
    throw new Error(`${clean(playerCountry) || "The player polity"} is not an active participant in ${institution.name}.`);
  }
  const chats = materialized.chats.map((chat) => {
    if (clean(chat.id) !== clean(materialized.channel.id)) return chat;
    // Its own id, so a comment made twice word for word is kept twice
    // (chatThreads.js withUnloggedMessages folds an id-less line into an
    // earlier one with the same speaker and words).
    return normalizeChatEntry({
      ...chat,
      messages: [...list(chat.messages), {
        id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        role: "user", speaker: clean(playerCountry), text: messageText, time: clean(date),
      }],
    }) || chat;
  });
  const reconciled = reconcileChatsForPlayer(chats, materialized.world, playerCountry);
  return {
    world: materialized.world,
    chats: reconciled,
    institution,
    channel: findInstitutionalChannel(reconciled, institution.id) || materialized.channel,
  };
};

export const commitInstitutionalPlayerMessage = async ({
  institutionId = "", playerCountry = "", text = "", date = "", expectedGameId = "", fence = null,
} = {}) => {
  // In a shared game the host does this, for this player (sharedInstitutions.js).
  if (institutionsGoToHost()) return askHostForInstitution("message", { institutionId, text });
  let result = null;
  const committed = await mutateCanonicalTurnState(({ world, chats, game }) => {
    result = applyInstitutionalPlayerMessage({
      world, chats, institutionId,
      playerCountry: playerCountry || game?.country || "",
      text,
      date: date || game?.gameDate || "",
    });
    return { world: result.world, chats: result.chats };
  }, { playerCountry, expectedGameId, fence });
  if (!result || committed?.skipped) throw new Error("Institutional player message was not committed.");
  const committedChats = committed.chat || committed.chats || result.chats;
  return {
    ...result,
    world: committed.world,
    chats: committedChats,
    channel: findInstitutionalChannel(list(committedChats), result.channel?.institutionId) || result.channel,
  };
};

// One native publication for an institutional leader's line in the Council
// (the idle pulse routes a member's outreach here). Speech is legally inert:
// formal business reaches the ledger only through the institution_* chat
// actions (applyInstitutionalChatGovernanceBatch).
export const applyInstitutionalDiplomaticReply = ({
  world: worldInput = {}, chats: chatsInput = [], events: eventsInput = [], institutionId = "", playerCountry = "",
  speakingAs = "", code = "", reply = "", memorySummary = "", reaction = "", date = "",
} = {}) => {
  const materialized = materializeInstitutionalChannel({
    world: worldInput, chats: chatsInput, institutionId, playerCountry, date,
  });
  const speaker = clean(speakingAs);
  const participant = list(materialized.channel?.countries).find((entry) =>
    [entry?.name, entry?.code, entry?.polityKey].some((value) => lower(value) === lower(speaker)));
  if (!participant) throw new Error(`${speaker || "<blank>"} is not a current participant in this institutional channel.`);

  const world = materialized.world;
  const events = normalizeEvents(eventsInput);
  let chats = appendInstitutionLeaderReply({
    chats: materialized.chats, channelId: materialized.channel.id, speakingAs: speaker,
    code: clean(code || participant?.code), reply, memorySummary, reaction, date,
  });

  chats = reconcileChatsForPlayer(chats, world, playerCountry);
  const institution = resolveInstitutionRecord(world, institutionId);
  return {
    world, chats, events, institution,
    channel: findInstitutionalChannel(chats, canonicalInstitutionIdentity(institution || materialized.institution).id) || materialized.channel,
  };
};

export const commitInstitutionalDiplomaticReply = async ({
  institutionId = "", playerCountry = "", speakingAs = "", code = "", reply = "",
  memorySummary = "", reaction = "", date = "", expectedGameId = "",
} = {}) => {
  let result = null;
  const committed = await mutateCanonicalTurnState(({ world, chats, events, game }) => {
    result = applyInstitutionalDiplomaticReply({
      world, chats, events, institutionId,
      playerCountry: playerCountry || game?.country || "",
      speakingAs, code, reply, memorySummary, reaction,
      date: date || game?.gameDate || "",
    });
    return { world: result.world, chats: result.chats, events: result.events };
  }, { playerCountry, expectedGameId });
  if (!result || committed?.skipped) throw new Error("Institutional diplomatic reply was not committed.");
  const committedChats = committed.chat || committed.chats || result.chats;
  return {
    ...result,
    world: committed.world,
    chats: committedChats,
    events: committed.events || result.events,
    channel: findInstitutionalChannel(list(committedChats), result.channel?.institutionId) || result.channel,
  };
};



// A model occasionally gets the LEGAL decision right but drops the target id
// from transport: `institution_resolve_amendment` with proposalId + decision,
// but no amendmentId. Never guess among amendments. If the canonical proposal
// has exactly one unresolved amendment, however, there is only one possible
// target; native governance can safely restore that id and then apply the usual
// sponsor/proposer authority checks. Zero or multiple unresolved amendments stay
// fail-closed and require an exact id.
const repairUnambiguousInstitutionChatAction = (action, institution) => {
  if (action?.type !== "institution_invalid"
      || lower(action?.rawType) !== "institution_resolve_amendment"
      || !/requires amendmentId/i.test(clean(action?.validationError))) {
    return { action: null, reason: clean(action?.validationError) || `${clean(action?.rawType) || "institution action"} is malformed.` };
  }

  const proposalId = clean(action?.proposalId);
  const amendmentStatus = lower(action?.amendmentStatus);
  if (!proposalId || !["accepted", "rejected", "withdrawn"].includes(amendmentStatus)) {
    return { action: null, reason: clean(action?.validationError) || "institution_resolve_amendment is malformed." };
  }
  const proposal = proposalMap(institution)[slug(proposalId)];
  if (!proposal) return { action: null, reason: `Unknown proposal ${proposalId}.` };
  const unresolved = list(proposal.amendments)
    .filter((entry) => lower(entry?.status || "proposed") === "proposed" && clean(entry?.id));
  if (unresolved.length !== 1) {
    return {
      action: null,
      reason: unresolved.length
        ? `${proposal.title || proposal.id} has ${unresolved.length} unresolved amendments; an exact amendmentId is required.`
        : `${proposal.title || proposal.id} has no unresolved amendment to resolve.`,
    };
  }
  return {
    action: {
      type: "institution_resolve_amendment",
      actorName: clean(action?.actorName),
      proposalId: clean(proposal.id),
      amendmentId: clean(unresolved[0].id),
      amendmentStatus,
    },
    reason: "",
  };
};

// Apply the formal-governance subset of Beta's one-request group-chat action
// batch. Conversation remains conversation; only explicit institution_* actions
// may touch the institution ledger. Each action is grounded and applied on its
// own so one bad proposal/ballot never poisons its siblings.
export const applyInstitutionalChatGovernanceBatch = ({
  world: worldInput = {}, chats: chatsInput = [], events: eventsInput = [], institutionId = "",
  playerCountry = "", date = "", chatEvents = [], formalActions = [], cursors = null,
  externalConsequenceApplier = null, people = null,
} = {}) => {
  const persons = peopleOf(people, playerCountry);
  let materialized = materializeInstitutionalChannel({
    world: worldInput, chats: chatsInput, institutionId, playerCountry, date,
  });
  let world = materialized.world;
  let chats = materialized.chats;
  let events = normalizeEvents(eventsInput);

  if (list(chatEvents).length) {
    chats = chats.map((chat) => {
      if (clean(chat.id) !== clean(materialized.channel.id)) return chat;
      const existing = list(chat.events);
      return normalizeChatEntry({ ...chat, events: [...existing, ...list(chatEvents)] }) || chat;
    });
  }

  const institution = resolveInstitutionRecord(world, institutionId);
  const participantRows = institutionChannelParticipants(world, institutionId);
  const actorByFold = new Map();
  for (const row of participantRows) {
    const polity = clean(row?.polityKey || row?.code || row?.name);
    if (!polity) continue;
    for (const token of [row?.polityKey, row?.code, row?.name]) {
      if (clean(token)) actorByFold.set(lower(token), polity);
    }
  }
  // Every person's every name at the table: the model acts for none of them,
  // not only for the seat acting now (a guest's call to vote had the host's
  // ballot cast by the AI).
  const playerTokens = new Set(persons.map(lower));
  for (const row of participantRows) {
    if ([row?.polityKey, row?.code, row?.name].some((value) => isPerson(persons, value))) {
      [row?.polityKey, row?.code, row?.name].forEach((value) => { if (clean(value)) playerTokens.add(lower(value)); });
    }
  }

  const applied = [];
  const rejected = [];
  for (const sourceAction of list(formalActions)) {
    let action = sourceAction;
    if (action?.type === "institution_invalid") {
      const repair = repairUnambiguousInstitutionChatAction(
        action,
        resolveInstitutionRecord(world, institutionId) || institution,
      );
      if (!repair.action) {
        rejected.push({ action, reason: repair.reason });
        continue;
      }
      action = repair.action;
    }
    const actorToken = clean(action?.actorName);
    const polity = actorByFold.get(lower(actorToken));
    if (!polity) {
      rejected.push({ action, reason: `${actorToken || "<blank>"} is not a current member of this institution.` });
      continue;
    }
    if (playerTokens.has(lower(actorToken)) || isPerson(persons, polity)) {
      rejected.push({ action, reason: `${actorToken} is human-controlled; the model cannot exercise formal institutional authority for the player.` });
      continue;
    }

    let command = null;
    if (action.type === "institution_lodge_proposal") {
      command = {
        type: "lodge-proposal", proposer: polity,
        proposal: { type: clean(action.proposalType || "resolution"), title: clean(action.title), summary: clean(action.summary) },
      };
    } else if (action.type === "institution_submit_proposal") {
      command = { type: "submit-for-vote", proposalId: action.proposalId, requester: polity };
    } else if (action.type === "institution_amendment") {
      command = { type: "amendment", proposalId: action.proposalId, proposer: polity, amendment: { text: action.amendmentText } };
    } else if (action.type === "institution_resolve_amendment") {
      command = {
        type: "amendment-status", proposalId: action.proposalId, amendmentId: action.amendmentId,
        status: action.amendmentStatus, requester: polity,
      };
    } else if (action.type === "institution_vote") {
      command = {
        type: "vote", proposalId: action.proposalId, polity, choice: action.voteChoice,
        reason: action.reason || "", authority: "npc", finalizeWhenComplete: true, implementWhenPassed: true,
      };
    }
    if (!command) {
      rejected.push({ action, reason: `Unsupported formal institutional action ${clean(action?.type) || "<blank>"}.` });
      continue;
    }

    try {
      const result = applyInstitutionGovernanceCommand({
        world, chats, events, institutionId, playerCountry, people: persons, date, command, externalConsequenceApplier,
      });
      world = result.world;
      chats = result.chats;
      events = result.events;
      applied.push({
        action, command, proposal: result.proposal || null, ballot: result.ballot || null, outcome: result.outcome || null,
        ...(sourceAction !== action ? { repairedFrom: sourceAction } : {}),
      });
    } catch (error) {
      rejected.push({ action, command, reason: clean(error?.message || error) || "formal institutional action was refused", ...(error?.code ? { code: error.code } : {}) });
    }
  }

  // Formal state is the authority. If an actor's generated formal action was
  // malformed or refused, do not keep that same turn's generated speech as if
  // the legal act had succeeded. Drop only the current batch's messages from
  // those actors and replace them with one native, explicit refusal notice.
  // This is actor/action association, not prose parsing: arbitrary languages
  // and phrasings cannot turn a rejected mutation into apparent canon.
  if (rejected.length && list(chatEvents).length) {
    const rejectedActors = new Map();
    for (const entry of rejected) {
      const actorName = clean(entry?.action?.actorName);
      const actorKey = lower(actorName);
      if (!actorKey) continue;
      const row = rejectedActors.get(actorKey) || { name: actorName, reasons: [] };
      const reason = clean(entry?.reason) || "formal action was refused";
      if (!row.reasons.includes(reason)) row.reasons.push(reason);
      rejectedActors.set(actorKey, row);
    }
    const rejectedMessageIds = new Set(list(chatEvents)
      .filter((event) => rejectedActors.has(lower(event?.by)))
      .map((event) => clean(event?.id))
      .filter(Boolean));
    if (rejectedMessageIds.size) {
      chats = chats.map((chat) => clean(chat?.id) === clean(materialized.channel.id)
        ? (normalizeChatEntry({
          ...chat,
          events: list(chat?.events).filter((event) => !rejectedMessageIds.has(clean(event?.id))),
          messages: list(chat?.messages).filter((message) => !rejectedMessageIds.has(clean(message?.id))),
        }) || chat)
        : chat);
    }
    const groups = new Map();
    for (const row of rejectedActors.values()) {
      for (const reason of row.reasons) {
        const names = groups.get(reason) || [];
        if (!names.includes(row.name)) names.push(row.name);
        groups.set(reason, names);
      }
    }
    const parts = [...groups.entries()].slice(0, 4).map(([reason, names]) => {
      const shown = names.slice(0, 4);
      const actorText = `${shown.join(", ")}${names.length > shown.length ? ` +${names.length - shown.length} more` : ""}`;
      return `${actorText}: ${reason}`;
    });
    if (parts.length) {
      chats = appendInstitutionSystemMessage(
        chats,
        materialized.channel.id,
        `Formal business was not recorded — ${parts.join("; ")}`,
        date,
      );
    }
  }

  if (cursors && typeof cursors === "object" && Object.keys(cursors).length) {
    world = { ...world, chatKnowledgeCursors: { ...(world.chatKnowledgeCursors || {}), ...cursors } };
  }
  chats = reconcileChatsForPlayer(chats, world, playerCountry);
  const finalInstitution = resolveInstitutionRecord(world, institutionId) || institution;
  const channel = findInstitutionalChannel(chats, canonicalInstitutionIdentity(finalInstitution).id) || materialized.channel;
  return { world, chats, events, institution: finalInstitution, channel, applied, rejected };
};

export const commitInstitutionalChatGovernanceBatch = async ({
  institutionId = "", playerCountry = "", date = "", chatEvents = [], formalActions = [], cursors = null,
  expectedGameId = "", externalConsequenceApplier = null, fence = null,
} = {}) => {
  let result = null;
  const committed = await mutateCanonicalTurnState(({ world, chats, events, game }) => {
    result = applyInstitutionalChatGovernanceBatch({
      world, chats, events, institutionId,
      playerCountry: playerCountry || game?.country || "",
      people: humanCountriesWith(game, playerCountry || game?.country || ""),
      date: date || game?.gameDate || "",
      chatEvents, formalActions, cursors, externalConsequenceApplier,
    });
    return { world: result.world, chats: result.chats, events: result.events };
  }, { expectedGameId, fence });
  if (!result || committed?.skipped) throw new Error("Institutional chat turn was not committed.");
  const committedChats = committed.chat || committed.chats || result.chats;
  return {
    ...result,
    world: committed.world,
    chats: committedChats,
    events: committed.events || result.events,
    channel: findInstitutionalChannel(list(committedChats), result.channel?.institutionId) || result.channel,
  };
};
