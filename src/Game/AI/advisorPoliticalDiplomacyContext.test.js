import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { modernDayOpening } from "../../data/modernDayDefence.js";

import { ADVISOR_DIPLOMACY_OPTIONS_MAX_CHARS, advisorInstitutionDirectory, advisorInstitutionMentioned, formatAdvisorPoliticalDiplomacyContext } from "./advisorPoliticalDiplomacyContextCore.js";
import { buildAdvisorPoliticalDiplomacyContext } from "./advisorPoliticalDiplomacyContext.js";
import { applyInstitutionLifecycleCommandCore } from "../../runtime/institutionLifecycleCore.js";
import { callInstitutionProposalVote, castInstitutionProposalVote, lodgeInstitutionProposal } from "../../runtime/institutionalGovernance.js";

const politicalContext = {
  text: [
    "ACTOR: Republic of Latvia",
    "Government: parliamentary republic / centrist coalition",
    "Goal: Preserve Baltic security",
    "Fear: Regional coercion",
    "Ambition: Deepen European influence",
    "Domestic pressure: Coalition partner demands budget restraint",
  ].join("\n"),
};

const institutionViews = [{
  institution: {
    id: "nato",
    name: "North Atlantic Treaty Organization",
  },
  member: { status: "member", role: "member" },
  canParticipate: true,
  canTableProposal: true,
  playerPendingBallotCount: 1,
  playerPendingAmendmentReviewCount: 0,
  activeProposals: [{
    id: "readiness",
    title: "Eastern Readiness Resolution",
    status: "voting",
    playerEligible: true,
    playerBallot: null,
    playerCanVeto: true,
    playerCanSubmitForVote: false,
    playerCanAmend: false,
    amendmentItems: [],
  }],
}];

test("advisor context exposes the player's own bounded PWv2 plus current institutional affordances without gaining authority", () => {
  const built = formatAdvisorPoliticalDiplomacyContext({
    playerPolity: "Republic of Latvia",
    politicalContext,
    institutionViews,
  });
  assert.match(built.politicalText, /Private Government & Political Briefing/);
  assert.match(built.politicalText, /Preserve Baltic security/);
  assert.match(built.politicalText, /Regional coercion/);
  assert.match(built.diplomacyText, /North Atlantic Treaty Organization/);
  assert.match(built.diplomacyText, /PLAYER VOTE PENDING/);
  assert.match(built.diplomacyText, /veto available/);
  assert.match(built.diplomacyText, /may NOT silently cast the player's vote/);
  assert.match(built.diplomacyText, /MAY prepare a formal institution action draft/);
  assert.match(built.diplomacyText, /may invite eligible governments/);
  assert.match(built.diplomacyText, /normally prepare the typed institution-action draft in the same reply/);
  assert.match(built.diplomacyText, /never claim the act occurred until the player confirms it/i);
  assert.deepEqual(built.institutionIds, ["nato"]);
});

test("advisor context does not invent a missing player Political Actor", () => {
  const built = formatAdvisorPoliticalDiplomacyContext({
    playerPolity: "Republic of Latvia",
    politicalContext: null,
    institutionViews: [],
  });
  assert.match(built.politicalText, /No canonical Political Actor\/PWv2 record is available/);
  assert.match(built.diplomacyText, /no tracked institutional memberships/);
});

test("advisor context cannot convert PWv2 preferences into sovereign consent", () => {
  const built = formatAdvisorPoliticalDiplomacyContext({
    playerPolity: "Republic of Latvia",
    politicalContext,
    institutionViews,
  });
  assert.match(built.text, /do not convert preferences into sovereign consent/i);
  assert.match(built.text, /Those remain explicit player\/native actions/);
});

test("Advisor receives pending institution lifecycle without gaining player authority", () => {
  const result = formatAdvisorPoliticalDiplomacyContext({
    playerPolity: "Republic of Latvia",
    politicalContext,
    institutionViews: [],
    institutionLifecycleCases: [{
      institution: { id: "baltic-union", name: "Baltic Union" },
      case: { id: "case-1", kind: "founding-invitation", status: "pending", requestedStatus: "member", reason: "Founding invitation" },
    }],
  });
  assert.match(result.text, /Pending institution lifecycle:/);
  assert.match(result.text, /Baltic Union \[baltic-union\]/);
  assert.match(result.text, /founding-invitation \/ pending/);
  assert.match(result.text, /may NOT silently cast the player's vote, accept an amendment, found\/join\/leave an institution, accept an invitation/);
  assert.deepEqual(result.institutionIds, ["baltic-union"]);
});

test("Advisor is explicitly taught that institutions are first-class structured game objects", () => {
  const built = formatAdvisorPoliticalDiplomacyContext({
    playerPolity: "Republic of Latvia",
    politicalContext,
    institutionViews,
  });
  assert.match(built.diplomacyText, /INSTITUTION CAPABILITY MANIFEST/);
  assert.match(built.diplomacyText, /first-class canonical game objects/);
  assert.match(built.diplomacyText, /name, short name, type, purpose, political character, geographic scope/);
  assert.match(built.diplomacyText, /persistent Council channels/);
  assert.match(built.diplomacyText, /NEVER tell the player that custom institutions are only simulated through treaties\/projects\/bilateral narrative/);
});

test("Advisor context labels private, Council and lifecycle threads with exact identities", () => {
  const built = formatAdvisorPoliticalDiplomacyContext({
    playerPolity: "Republic of Latvia",
    politicalContext,
    institutionViews,
    threadContexts: [
      { id: "private-russia", type: "private-bilateral", participants: ["Russian Empire"], latestSpeaker: "Russian Empire", latestText: "Private note" },
      { id: "institution-channel-nato", type: "institution-council", institutionId: "nato", participants: ["United States", "Republic of Latvia"], latestText: "Council note" },
      { id: "institution-invite-nato-latvia", type: "institution-lifecycle", institutionId: "nato", lifecycleCaseIds: ["case-1"], participants: ["Republic of Latvia"], latestText: "Accession note" },
    ],
  });
  assert.match(built.diplomacyText, /PRIVATE BILATERAL \[thread=private-russia\]/);
  assert.match(built.diplomacyText, /INSTITUTION COUNCIL \[institution=nato \| thread=institution-channel-nato\]/);
  assert.match(built.diplomacyText, /INSTITUTION LIFECYCLE \[institution=nato \| cases=case-1 \| thread=institution-invite-nato-latvia\]/);
  assert.match(built.diplomacyText, /never rely on whichever chat happened to be opened most recently/i);
});

test("QA21 solo briefing teaches personal recipients and existing personal thread continuity",()=>{
 const args={playerPolity:"France",threadContexts:[{id:"chat-person",type:"private-bilateral",participants:["King George V"]}]};
 const solo=formatAdvisorPoliticalDiplomacyContext({...args,allowPersonalCorrespondence:true}).diplomacyText;
 assert.match(solo,/default to the polity channel/);
 assert.match(solo,/even without a polity or prior thread/);
 assert.match(solo,/reuse its exact participant name/);
 assert.match(solo,/PRIVATE BILATERAL \[thread=chat-person\] \| participants: King George V/);
 assert.doesNotMatch(formatAdvisorPoliticalDiplomacyContext(args).diplomacyText,/Personal correspondence:/);
});

// A busy campaign: a dozen chatty threads and several institutions with long
// charters. The brief used to be sliced to its cap after the lists, which cut
// the authority rules off (P06#1).
const bigInstitution = (n, over = {}) => ({
  institution: {
    id: `inst-${n}`,
    name: `Institution Number ${n}`,
    kind: "alliance",
    members: Array.from({ length: 16 }, (_, m) => ({ polity: `Member State ${m}` })),
    charter: { note: "Obligations ".repeat(40), decisionRule: "consensus", lifecycle: { purpose: ["Security", "Trade", "Culture"] } },
  },
  member: { status: "member" },
  canParticipate: true,
  playerPendingBallotCount: 0,
  activeProposals: [],
  ...over,
});
const chattyThread = (n) => ({
  id: `thread-${n}`, type: "private-bilateral", participants: [`Country ${n}`],
  latestSpeaker: `Country ${n}`, latestText: "A long message about the state of affairs. ".repeat(7),
});

test("the authority rules survive a busy campaign whole, and rows are cut whole", () => {
  const built = formatAdvisorPoliticalDiplomacyContext({
    playerPolity: "Republic of Latvia",
    politicalContext,
    institutionViews: Array.from({ length: 4 }, (_, n) => bigInstitution(n)),
    threadContexts: Array.from({ length: 12 }, (_, n) => chattyThread(n)),
  });
  const text = built.diplomacyText;
  assert.match(text, /Advisor authority boundary:/);
  assert.match(text, /may NOT silently cast the player's vote/);
  assert.match(text, /identify any pending player decision clearly\./);
  assert.ok(text.length <= ADVISOR_DIPLOMACY_OPTIONS_MAX_CHARS + 200, `brief grew to ${text.length}`);
  // Every thread either appears whole, as its short line, or is counted.
  const shown = (text.match(/^- PRIVATE BILATERAL \[thread=thread-\d+\]/gm) || []).length;
  const counted = Number((/- (\d+) more diplomatic threads? omitted/.exec(text) || [0, 0])[1]);
  assert.equal(shown + counted, 12);
  assert.ok((text.match(/^ {2}latest /gm) || []).length < 12, "a dozen chatty threads do not all fit in full");
  assert.ok((text.match(/^ {2}members: /gm) || []).length < 4, "nor do four long charters");
  assert.match(text, /^- Institution Number 3 \[inst-3\] — member \| roster member=16, consensus, Council$/m, "short rows keep the standing, roster count, rule and access");
  // Nothing ends mid-row: the last line is a whole line of the brief.
  assert.match(text.split("\n").at(-1), /omitted from this brief\.$|^ {2}latest|^- /);
});

// P06#5: past twelve institutions the brief said "use institution lookups",
// which the advisor does not have.
test("institutions past the twelfth are named on a short line each, with a pending vote", () => {
  const built = formatAdvisorPoliticalDiplomacyContext({
    playerPolity: "Republic of Latvia",
    politicalContext,
    institutionViews: Array.from({ length: 14 }, (_, n) => ({
      institution: { id: `i${n}`, name: `Body ${n}` },
      member: { status: "member" },
      playerPendingBallotCount: n === 13 ? 1 : 0,
      activeProposals: [],
    })),
  });
  assert.doesNotMatch(built.diplomacyText, /lookups/);
  assert.match(built.diplomacyText, /^- Body 12 \[i12\] — member$/m);
  assert.match(built.diplomacyText, /^- Body 13 \[i13\] — member \| vote pending$/m);
});

test("lifecycle cases and threads the caller left out are counted", () => {
  const built = formatAdvisorPoliticalDiplomacyContext({
    playerPolity: "Republic of Latvia",
    politicalContext,
    institutionLifecycleCases: [{
      institution: { id: "baltic-union", name: "Baltic Union" },
      case: { id: "case-1", kind: "founding-invitation", status: "pending" },
    }],
    institutionLifecycleCaseCount: 3,
    threadContexts: [chattyThread(1)],
    threadCount: 30,
  });
  assert.match(built.diplomacyText, /Baltic Union \[baltic-union\] — founding-invitation \/ pending/);
  assert.match(built.diplomacyText, /- 2 more pending lifecycle cases omitted from this brief\./);
  assert.match(built.diplomacyText, /- 29 more diplomatic threads omitted from this brief\./);
});

const opening = JSON.parse(readFileSync(new URL("../../../server/seed/default/world.json", import.meta.url), "utf8"));
Object.assign(opening, modernDayOpening(opening));
const brief = (world, question, playerPolity = "Russia", chats = []) =>
  buildAdvisorPoliticalDiplomacyContext({ world, playerPolity, question, chats, allowPersonalCorrespondence: true }).diplomacyText;
const named = (world, label) => Object.values(world.institutions.byId).find(row => row.shortName === label);

test("the 2016 directory fits all 31 IDs and matches whole acronyms across scripts", () => {
  const orgs = Object.values(opening.institutions.byId);
  const directory = advisorInstitutionDirectory(opening, orgs.map(org => org.shortName).join(", "));
  assert.ok(directory.length <= 3800);
  const rows = directory.split("\n").slice(1).map(row => JSON.parse(row));
  assert.equal(rows.length, 31);
  for (const org of orgs) {
    const row = rows.find(([id]) => id === org.id);
    assert.ok(row.includes(org.shortName));
    assert.ok(row.includes(org.aliases.find(label => /[а-яё]/iu.test(label))), org.shortName);
  }
  const matches = question => orgs.filter(org => advisorInstitutionMentioned(org, question)).map(org => org.shortName);
  assert.deepEqual(matches("Что насчёт одкб?"), ["CSTO"]);
  assert.deepEqual(matches("Участвует ли Россия в ООН?"), ["UN"]);
  assert.deepEqual(matches("Can we found a new union?"), []);
  assert.deepEqual(matches("我们能加入NATO吗？"), ["NATO"]);
});

test("each named 2016 organization shows its full current roster without a 16-country cutoff", () => {
  const chats = Array.from({ length: 19 }, (_, i) => ({ id: "thread-" + i, countries: ["France"] }));
  const before = JSON.stringify(opening.institutions);
  for (const org of Object.values(opening.institutions.byId)) {
    const text = brief(opening, org.shortName, "Russia", chats);
    assert.ok(text.length <= ADVISOR_DIPLOMACY_OPTIONS_MAX_CHARS, org.shortName);
    const members = text.split("[" + org.id + "]")[1]?.split("\n")[1] || "";
    assert.match(members, /^ {2}members: /, org.shortName);
    for (const member of org.members) assert.ok(members.includes(member.polity), org.shortName + " " + member.polity);
  }
  assert.equal(JSON.stringify(opening.institutions), before);
  const text = brief(opening, "Кто в ШОС?");
  assert.match(text, /observer \(6\): Afghanistan, Belarus, India, Iran, Mongolia, Pakistan/);
  assert.match(text, /member \(6\): China, Kazakhstan, Kyrgyzstan, Russia, Tajikistan, Uzbekistan/);
  assert.match(brief(opening, "Кто в ООН?"), /member \(191\): [^\n]+Zimbabwe; observer \(1\): Palestine/);
});

test("a nonmember sees public standing and accession, never a foreign agenda, votes or terms", () => {
  const world = structuredClone(opening);
  const nato = named(world, "NATO");
  nato.proposals = { hidden: { id: "hidden", title: "Hidden resolution", status: "voting",
    voting: { eligibleVoters: ["France"], ballots: { France: { choice: "yes", reason: "secret vote" } } } } };
  nato.lifecycleCases = { foreign: { id: "foreign", kind: "invitation", status: "pending",
    polity: "India", initiatedBy: "France", terms: "secret terms", reason: "secret advice" } };
  const text = brief(world, "Вступим в НАТО?");
  assert.match(text, /North Atlantic Treaty Organization \[nato\][^\n]+non-member \(public only\) \| may apply: member\/observer/);
  assert.doesNotMatch(text, /Hidden resolution|secret|caseId=foreign|proposalId=hidden/);
  const observer = brief(world, "ШОС", "India").split("[shanghai-cooperation-organisation]")[1].split("\n")[0];
  assert.match(observer, /observer \| Council access.*may apply: member/);
  assert.doesNotMatch(observer, /may table a resolution|may apply: member\/observer/);
  const suspended = brief(world, "ЛАГ", "Syria").split("[league-of-arab-states]")[1].split("\n")[0];
  assert.match(suspended, /suspended/);
  assert.doesNotMatch(suspended, /Council access|may (apply|table|invite)/);
});

test("a real invitation carries its exact case, terms, inactivity deadline and only the player's available responses", () => {
  const invite = applyInstitutionLifecycleCommandCore({
    world: opening, playerCountry: "France", date: "2016-01-01",
    command: { type: "invite", institutionId: "nato", polity: "Russia", terms: "Review before accession.", authority: "player" },
  });
  const caseId = invite.lifecycleCase.id;
  const incoming = brief(invite.world, "НАТО");
  assert.ok(incoming.includes("caseId=" + caseId));
  assert.match(incoming, /PLAYER RESPONSE PENDING: accept\/reject\/delay\/seek-observer/);
  assert.match(incoming, /from France \| lapses if idle 2016-12-31 \| terms=Review before accession/);
  assert.doesNotMatch(incoming, /\[nato\][^\n]*may apply/);
  assert.doesNotMatch(brief(invite.world, "НАТО", "France"), /PLAYER RESPONSE PENDING/);
  const accepted = applyInstitutionLifecycleCommandCore({
    world: invite.world, playerCountry: "Russia", date: "2016-01-02",
    command: { type: "respond", institutionId: "nato", caseId, actorPolity: "Russia", decision: "accept", authority: "player" },
  });
  const awaiting = brief(accepted.world, "НАТО");
  assert.match(awaiting, /pending-approval/);
  assert.ok(awaiting.includes("proposalId=" + accepted.lifecycleCase.proposalId));
  assert.doesNotMatch(awaiting, /PLAYER RESPONSE PENDING|PLAYER VOTE PENDING|\[nato\][^\n]*may apply/);
});

test("real governance exposes procedural rights and pending or recorded player ballots even behind another named body", () => {
  const institutionId = named(opening, "UN").id;
  const params = { institutionId, date: "2016-03-15" };
  const motion = lodgeInstitutionProposal({
    ...params, world: opening, proposer: "France",
    proposal: { id: "education", title: "Education exchange", summary: "Share course materials." },
  });
  assert.match(brief(motion.world, "ООН"), /proposalId=education \| debate \| may call vote/);
  const vote = callInstitutionProposalVote({ ...params, world: motion.world, proposalId: "education", caller: "France" });
  const foreign = castInstitutionProposalVote({
    ...params, world: vote.world, proposalId: "education", polity: "France", choice: "yes", reason: "Private voting reason",
  });
  const pending = brief(foreign.world, "Что с ОДКБ?");
  assert.match(pending, /institutionId=united-nations proposalId=education \| voting \| PLAYER VOTE PENDING/);
  assert.match(pending, /1\/191 recorded/);
  assert.match(pending, /Share course materials/);
  assert.doesNotMatch(pending, /Private voting reason/);
  const voted = castInstitutionProposalVote({
    ...params, world: foreign.world, proposalId: "education", polity: "Russia", playerCountry: "Russia", authority: "player", choice: "yes",
  });
  const after = brief(voted.world, "Что с ОДКБ?");
  assert.match(after, /player already voted yes/);
  assert.doesNotMatch(after, /PLAYER VOTE PENDING|vote pending|Private voting reason/);
});
