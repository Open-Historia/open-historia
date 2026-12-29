/*! Open Historia Continuum — pure Advisor PWv2 + Diplomacy V2 prompt projection. */

export const ADVISOR_POLITICAL_DECISION_MAX_CHARS = 4200;
export const ADVISOR_DIPLOMACY_OPTIONS_MAX_CHARS = 7600;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => Array.isArray(value) ? value : [];

// Public names only. Membership briefs are deliberately truncated, so
// surface an organization mentioned by any of its names first, even when
// the player is not a member. Never expose a foreign negotiation or ballot.
const aliasesOf = entry => [...new Set([entry?.name, entry?.shortName, ...list(entry?.aliases)].map(clean).filter(Boolean))];
const key = value => clean(value).normalize("NFKC").toLowerCase();
// Short labels (UN, ЕС, АС) occur inside ordinary sentences. Match a whole
// term, allowing adjacent scripts which do not separate words with spaces.
const word = /[\p{Script=Latin}\p{Script=Cyrillic}\p{N}]/u;
export const advisorInstitutionMentioned = (entry, question) => {
  const query = key(question);
  return Boolean(query && [entry?.id, ...aliasesOf(entry)].some(name => {
    const term = key(name);
    if (term.length < 2) return false;
    for (let at = query.indexOf(term); at >= 0; at = query.indexOf(term, at + 1)) {
      if (word.test(term[0]) && word.test(query[at - 1] || "")) continue;
      if (word.test(term.at(-1)) && word.test(query[at + term.length] || "")) continue;
      return true;
    }
    return false;
  }));
};

export const advisorInstitutionDirectory = (world, question) => {
  const rows = Object.values(world?.institutions?.byId ?? world?.institutions ?? {})
    .filter(row => clean(row?.id) && clean(row?.name) && row.status !== "dissolved")
    .map(row => ({ row, mentioned: advisorInstitutionMentioned(row, question) }))
    .sort((a, b) => Number(b.mentioned) - Number(a.mentioned));
  if (!rows.length) return "";
  const lines = ["[Existing institutions — public names only, never proof of voting rights. Match translated names and acronyms before founding. Rows: id, status, names.]"];
  const entries = rows.map(({ row, mentioned }) => {
    // Reserve room for the localized abbreviation even on records with many
    // spelling variants. The full Modern Day directory fits in this budget.
    const aliases = aliasesOf(row);
    const localized = aliases.find(name => /[^\p{Script=Latin}\p{P}\p{N}\s]/u.test(name));
    const names = [clean(row.shortName), localized, clean(row.name)];
    const render = items => JSON.stringify([row.id, row.status || "active",
      ...[...new Set(items)].filter(Boolean).slice(0, 8).map(name => name.slice(0, 160))]);
    return { short: render(names), full: mentioned ? render([...names, ...aliases]) : "" };
  });
  let remaining = 3600;
  let spare = remaining - entries.reduce((sum, entry) => sum + entry.short.length + 1, 0);
  for (const { short, full } of entries) {
    const line = full && full.length - short.length <= spare ? full : short;
    spare -= line.length - short.length;
    if (line.length > remaining) {
      lines.push("Other institutions omitted. Absence from this list does not prove an institution is missing.");
      break;
    }
    lines.push(line);
    remaining -= line.length + 1;
  }
  return lines.join("\n");
};

export const ADVISOR_POLITICAL_LIMITS = Object.freeze({
  traits: 8,
  goals: 6,
  fears: 6,
  ambitions: 6,
  domesticPressures: 6,
  pressureIssues: 6,
  governingEntities: 4,
  oppositionEntities: 4,
  perceptions: 5,
  relations: 6,
  agreements: 6,
  wars: 4,
  institutions: 12,
});

const clip = (value, limit) => {
  const text = clean(value);
  return text.length > limit ? text.slice(0, limit - 1) + "…" : text;
};

// Keep live questions separate from the roster. A large organization must
// never hide a player ballot behind the names of its first members.
const agendaRows = views => views.flatMap(view => list(view.activeProposals).map(proposal => {
  const flags = [];
  const pending = proposal.status === "voting" && proposal.playerEligible && !proposal.playerBallot;
  if (pending) flags.push("PLAYER VOTE PENDING");
  else if (proposal.status === "voting") flags.push(proposal.playerBallot
    ? "player already voted " + clean(proposal.playerBallot.choice) : "player ineligible");
  if (pending && proposal.playerCanVeto) flags.push("veto available");
  if (proposal.playerCanCallVote || proposal.playerCanSubmitForVote) flags.push("may call vote");
  if (proposal.playerCanAmend) flags.push("may amend");
  const review = list(proposal.amendmentItems).filter(item => item?.playerCanResolve);
  if (review.length) flags.push(`${review.length} amendment review${review.length === 1 ? "" : "s"} pending`);
  const short = `- institutionId=${view.institution.id} proposalId=${proposal.id} | ${proposal.status}${flags.length ? " | " + flags.join("; ") : ""} | ${clip(proposal.title, 110)}`;
  const details = [
    proposal.ruleLabel && `vote: ${clean(proposal.ruleLabel)} (${proposal.ballotsRecorded}/${proposal.eligibleVoters} recorded)`,
    clip(proposal.summary, 180),
    ...review.slice(0, 2).map(item => `review [${clean(item.id)}] ${clip(item.text, 90)}`),
  ].filter(Boolean);
  return { short, full: [short, ...details.map(text => "  " + text)], priority: pending ? 0 : review.length ? 1 : 2 };
})).sort((a, b) => a.priority - b.priority);

// What the advisor may and may not do with the options below. Sent whole,
// ahead of the lists, whatever they hold.
const AUTHORITY_BOUNDARY = Object.freeze([
  "Advisor authority boundary:",
  "- You may NOT silently cast the player's vote, accept an amendment, found/join/leave an institution, accept an invitation, sign an agreement, or infer sovereign authorization from PWv2. Those remain explicit player/native actions.",
  "- Where formal drafts are enabled, normally prepare the typed institution-action draft in the same reply for a recommended legal step. Offer it for review and never claim the act occurred until the player confirms it and native validation succeeds.",
  "- Follow the charter. An invitation can require acceptance and a later approval ballot. Never invent a vote or apply again while a case is open. Explain other steps in the Institutions workspace and identify any pending player decision clearly.",
]);

// The least the lists get, however long the rules grow.
const ADVISOR_DIPLOMACY_MIN_LIST_CHARS = 1500;

const linesSize = (lines) => lines.reduce((sum, line) => sum + line.length + 1, 0);

// One list inside `budget` characters, cut a whole row at a time: each row in
// full while it fits (at most `maxFull`), then each remaining row's one-line
// short form while that fits, then one line counting the rest. `total` counts
// the rows the caller never passed as well (the builder caps them). The count
// line is always given room, so nothing leaves the brief unsaid.
const fitRows = (rows, { budget, maxFull, total, omitted, keepShort = false }) => {
  const out = [];
  const reserve = omitted(total).length + 1;
  let used = 0;
  let index = 0;
  let rest = keepShort ? linesSize(rows.map(row => row.short)) : 0;
  for (; index < rows.length && index < maxFull; index += 1) {
    const cost = linesSize(rows[index].full);
    if (keepShort) rest -= rows[index].short.length + 1;
    if (used + cost + reserve + rest > budget) break;
    out.push(...rows[index].full);
    used += cost;
  }
  for (; index < rows.length; index += 1) {
    const cost = rows[index].short.length + 1;
    if (used + cost + reserve > budget) break;
    out.push(rows[index].short);
    used += cost;
  }
  if (total > index) out.push(omitted(total - index));
  return out;
};

// Print the complete roster or just the counts. A partial list looks like an
// authoritative list of members and used to drop countries 17 to 192 at the UN.
const rosterOf = institution => {
  const groups = new Map();
  for (const item of list(institution.members)) {
    const polity = clean(item?.polity);
    if (!polity) continue;
    const role = clean(item.role);
    const group = clean(item.status || "member") + (role && role !== "member" ? "/" + role : "");
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(polity);
  }
  const counts = [...groups].map(([group, polities]) => `${group}=${polities.length}`).join(", ");
  const names = [...groups].map(([group, polities]) => `${group} (${polities.length}): ${polities.join(", ")}`).join("; ");
  return { counts, names };
};

const institutionRow = (entry) => {
  const institution = entry?.institution || {};
  const member = entry?.member || {};
  const lifecycle = institution?.charter?.lifecycle || {};
  const accession = lifecycle.accession || {};
  const standing = entry.member ? clean(member.status || "member") : "non-member (public only)";
  const options = [];
  if (entry.canParticipate) options.push("Council access");
  if (entry.canTableProposal) options.push("may table a resolution");
  if (entry.canParticipate && entry.invite !== false && accession.mode !== "not-permitted") options.push("may invite eligible governments");
  if (list(entry.apply).length) options.push("may apply: " + entry.apply.join("/"));
  if (entry.playerPendingBallotCount) options.push(`${entry.playerPendingBallotCount} player ballot${entry.playerPendingBallotCount === 1 ? "" : "s"} pending`);
  if (entry.playerPendingAmendmentReviewCount) options.push(`${entry.playerPendingAmendmentReviewCount} amendment review${entry.playerPendingAmendmentReviewCount === 1 ? "" : "s"} pending`);
  const identity = lifecycle?.identity || {};
  const lifecycleBits = [
    list(lifecycle.purpose).length ? `purpose: ${clip(list(lifecycle.purpose).slice(0, 3).join("; "), 180)}` : "",
    clean(identity.politicalCharacter) ? `character: ${clean(identity.politicalCharacter).slice(0, 180)}` : "",
    list(identity.geographicScope).length ? `scope: ${clip(list(identity.geographicScope).slice(0, 3).join(", "), 100)}` : "",
    clean(institution?.charter?.note) ? `charter/obligations: ${clean(institution.charter.note).slice(0, 220)}` : "",
    accession.mode ? `accession: ${accession.mode} ${list(accession.allowedStatuses).join("/")}` : "",
    institution.status === "provisional" && lifecycle.minimumFoundingMembers ? `founding minimum: ${lifecycle.minimumFoundingMembers}` : "",
    lifecycle?.withdrawal?.mode ? `withdrawal: ${lifecycle.withdrawal.mode}${Number(lifecycle.withdrawal.noticeDays) > 0 ? ` (${lifecycle.withdrawal.noticeDays}d notice)` : ""}` : "",
  ].filter(Boolean);
  const roster = rosterOf(institution);
  const voting = institution?.charter?.decisionRule || institution?.charter?.votingRule?.type || institution?.charter?.votingRule || institution?.charter?.governance?.decisionRule || "";
  const full = [`- ${institution.name || institution.id} [${institution.id}] — ${clean(institution.kind) || "other"} / ${clean(institution.status) || "active"} — ${standing}${member.role && member.role !== "member" ? ` / ${member.role}` : ""}${options.length ? ` | ${options.join("; ")}` : ""}`];
  if (roster.names) full.push(`  members: ${roster.names}`);
  const eligible = list(institution.charter?.votingRule?.eligibleStatuses);
  if (voting && typeof voting === "string") full.push(`  decision rule: ${clean(voting)}${eligible.length ? " | eligible: " + eligible.join("/") : ""}`);
  if (lifecycleBits.length) full.push(`  ${lifecycleBits.join(" | ")}`);
  const rights = [
    entry.canParticipate && "Council", entry.canTableProposal && "table-proposal", entry.invite && "invite",
    list(entry.apply).length && "apply " + entry.apply.join("/"),
  ].filter(Boolean);
  const summary = [
    institution.status && institution.status !== "active" && institution.status,
    roster.counts && "roster " + roster.counts, typeof voting === "string" && voting, ...rights,
  ].filter(Boolean);
  return {
    full,
    short: `- ${institution.shortName || institution.name || institution.id} [${institution.id}] — ${standing}${entry.playerPendingBallotCount ? " | vote pending" : ""}${entry.playerPendingAmendmentReviewCount ? " | amendment review pending" : ""}${summary.length ? " | " + summary.join(", ") : ""}`,
  };
};

const lifecycleRow = (entry) => {
  const institution = entry?.institution || {};
  const lifecycleCase = entry?.case || {};
  const lifecycle = institution?.charter?.lifecycle || {};
  const head = `- ${institution.name || institution.id} [${institution.id}] — ${lifecycleCase.kind || "lifecycle"} / ${lifecycleCase.status || "pending"}${lifecycleCase.polity ? ` | party ${clean(lifecycleCase.polity)}` : ""}${lifecycleCase.requestedStatus ? ` | requested ${lifecycleCase.requestedStatus}` : ""}`;
  const short = [
    head, lifecycleCase.id && "caseId=" + clean(lifecycleCase.id),
    lifecycleCase.proposalId && "proposalId=" + clean(lifecycleCase.proposalId),
    list(entry.decisions).length && "PLAYER RESPONSE PENDING: " + entry.decisions.join("/"),
    lifecycleCase.effectiveDate && "effective " + clean(lifecycleCase.effectiveDate),
  ].filter(Boolean).join(" | ");
  const details = [
    lifecycleCase.initiatedBy && "from " + clean(lifecycleCase.initiatedBy),
    entry.lapsesIfIdle && "lapses if idle " + entry.lapsesIfIdle,
    lifecycleCase.terms && "terms=" + clip(lifecycleCase.terms, 160),
    lifecycleCase.reason && "case=" + clip(lifecycleCase.reason, 140),
    list(lifecycle.purpose).length && "purpose=" + clip(lifecycle.purpose.join("; "), 100),
    lifecycle.accession?.mode && "accession=" + lifecycle.accession.mode,
  ].filter(Boolean);
  return { full: [short, ...(details.length ? ["  " + details.join(" | ")] : [])], short };
};

const threadRow = (thread) => {
  const type = clean(thread?.type).toUpperCase().replace(/-/g, " ");
  const ids = [
    clean(thread?.institutionId) ? `institution=${clean(thread.institutionId)}` : "",
    list(thread?.lifecycleCaseIds).length ? `cases=${list(thread.lifecycleCaseIds).join(",")}` : "",
    clean(thread?.id) ? `thread=${clean(thread.id)}` : "",
  ].filter(Boolean).join(" | ");
  const head = `- ${type}${ids ? ` [${ids}]` : ""} | participants: ${list(thread?.participants).join(", ") || "—"}`;
  const full = [`${head}${clean(thread?.title) ? ` | title: ${clean(thread.title)}` : ""}`];
  if (clean(thread?.latestText)) full.push(`  latest ${clean(thread?.latestSpeaker) || "message"}: ${clean(thread.latestText)}`);
  return { full, short: head };
};

/**
 * Pure formatter for the Advisor's private-government briefing and current
 * institution affordances. The caller owns retrieval of the bounded PWv2
 * projection and canonical institutional views.
 */
export const formatAdvisorPoliticalDiplomacyContext = ({
  playerPolity = "",
  politicalContext = null,
  institutionViews = [],
  institutionLifecycleCases = [],
  threadContexts = [],
  allowPersonalCorrespondence = false,
  // How many there are in all, when the caller passed only the first few.
  institutionLifecycleCaseCount = 0,
  threadCount = 0,
} = {}) => {
  const polity = clean(playerPolity);
  if (!polity) return { text: "", politicalText: "", diplomacyText: "", institutionIds: [], politicalContext: null };

  const political = politicalContext && typeof politicalContext === "object" ? politicalContext : null;
  const politicalText = political?.text
    ? [
      "[Private Government & Political Briefing — Advisor only]",
      "This is the human player's own canonical Political Actor/PWv2 state. Use it to understand the government's real internal constraints, governing coalition, opposition, goals, fears, ambitions, leadership tendencies, pressure and current behavioral disposition when giving advice.",
      "You are internal counsel, so this private state may inform your advice. Do not treat it as a new player order, do not convert preferences into sovereign consent, and do not claim that the government has taken an action merely because its PWv2 makes that action plausible.",
      "Foreign Political Actor private state is NOT provided here. Do not invent hidden foreign motives beyond public/intelligence evidence available elsewhere in the campaign.",
      political.text,
    ].join("\n")
    : [
      "[Private Government & Political Briefing — Advisor only]",
      `No canonical Political Actor/PWv2 record is available for ${polity}. Do not invent one.`,
    ].join("\n");

  const views = list(institutionViews);
  const lifecycleCases = list(institutionLifecycleCases);
  const institutionIds = [...new Set([
    ...views.map((entry) => clean(entry?.institution?.id)),
    ...lifecycleCases.map((entry) => clean(entry?.institution?.id)),
  ].filter(Boolean))];
  const lines = [
    "[Current Diplomatic & Institutional Options — canonical UI/legal affordances]",
    "INSTITUTION CAPABILITY MANIFEST: Institutions are first-class canonical game objects with name, short name, type, purpose, political character, geographic scope, charter, persistent Council channels, proposals, amendments, ballots, decisions and lifecycle cases. NEVER tell the player that custom institutions are only simulated through treaties/projects/bilateral narrative.",
    "Use the current game ledger over real-world assumptions. Resolve existing names before founding. Only full rosters identify individual members. Council access alone grants no vote. You MAY prepare a formal institution action draft for explicit player confirmation where enabled and legal: found, invite, apply, respond (exact caseId), table-proposal, submit-proposal or vote (exact proposalId).",
    "Keep PRIVATE BILATERAL, INSTITUTION COUNCIL and INSTITUTION LIFECYCLE messages separate. Use the exact destination type and canonical target; never rely on whichever chat happened to be opened most recently.",
    ...(allowPersonalCorrespondence ? [
      "Personal correspondence: default to the polity channel for official letters, even when addressed to an officeholder. If the player explicitly requests a separate direct message to a person (including DM > Name), use that exact person as the private recipient, even without a polity or prior thread. Do not substitute their government or decline merely because the name is absent from the polity roster. For a reply in an existing personal thread, reuse its exact participant name from the thread identity or correspondence lookup. Personal recipients are conversation participants, not new sovereign actors; no formal authority is granted. Do not suggest this option unsolicited.",
    ] : []),
  ];

  // The rules are laid down before the lists and are never cut. The whole
  // brief used to be sliced to its cap after the lists, so a busy campaign (a
  // dozen threads, a few institutions) lost the rule against casting the
  // player's vote, and with four institutions the whole section: exactly the
  // campaigns where the advisor drafts votes and invitations. Only the lists
  // are budgeted, a whole row at a time (fitRows).
  lines.push(...AUTHORITY_BOUNDARY);
  const listBudget = Math.max(ADVISOR_DIPLOMACY_MIN_LIST_CHARS, ADVISOR_DIPLOMACY_OPTIONS_MAX_CHARS - linesSize(lines));
  let remaining = listBudget;

  const agenda = agendaRows(views);
  const lifecycleTotal = Math.max(lifecycleCases.length, Number(institutionLifecycleCaseCount) || 0);
  if (agenda.length) {
    const heading = "Active institutional agenda (player view):";
    const fitted = fitRows(agenda, {
      budget: Math.floor(listBudget * (lifecycleTotal ? 0.35 : 0.45)) - heading.length - 1,
      maxFull: 6, total: agenda.length, keepShort: true,
      omitted: count => `- ${count} more active proposals omitted from this brief.`,
    });
    lines.push(heading, ...fitted);
    remaining -= linesSize([heading, ...fitted]);
  }
  if (lifecycleTotal) {
    const heading = "Pending institution lifecycle:";
    const fitted = fitRows(lifecycleCases.map(lifecycleRow), {
      budget: Math.floor(remaining * 0.45) - heading.length - 1,
      maxFull: 12,
      total: lifecycleTotal,
      keepShort: true,
      omitted: (count) => (count === 1
        ? "- 1 more pending lifecycle case omitted from this brief."
        : `- ${count} more pending lifecycle cases omitted from this brief.`),
    });
    lines.push(heading, ...fitted);
    remaining -= linesSize([heading, ...fitted]);
  } else {
    lines.push("Pending institution lifecycle: none.");
    remaining -= linesSize(lines.slice(-1));
  }

  const threads = list(threadContexts);
  const threadTotal = Math.max(threads.length, Number(threadCount) || 0);
  if (!views.some(entry => entry.member)) {
    lines.push("Formal institutions: the player currently has no tracked institutional memberships.");
    remaining -= linesSize(lines.slice(-1));
  }
  if (views.length) {
    const heading = "Formal institutions:";
    // Let a named organization use spare space for its complete roster, even
    // the UN. Still reserve the other memberships and a thread identity.
    const namedCount = views.filter(entry => entry.mentioned).length;
    const room = namedCount
      ? remaining - (threadTotal ? 400 : 100)
      : Math.min(Math.floor(listBudget * 0.5), remaining - (threadTotal ? 400 : 100));
    const fitted = fitRows(views.map(institutionRow), {
      budget: room - heading.length - 1,
      maxFull: namedCount || 2, total: views.length, keepShort: true,
      omitted: count => `- ${count} more institution${count === 1 ? "" : "s"} omitted from this brief.`,
    });
    lines.push(heading, ...fitted);
    remaining -= linesSize([heading, ...fitted]);
  }
  // Outcomes visible in the player's council, never a roll call or the
  // reasoning of another government. Leave space for live threads first.
  for (const view of views) {
    for (const decision of list(view.decisionHistory)) {
      const line = `- Recent decision [${view.institution.id}] ${clean(decision.lastUpdatedDate)} | ${clean(decision.status)} | ${clip(decision.title, 100)}`;
      if (line.length + 1 > remaining - (threadTotal ? 400 : 100)) break;
      lines.push(line);
      remaining -= line.length + 1;
    }
  }
  lines.push("Diplomatic thread identity:");
  if (!threadTotal) {
    lines.push("- no recent visible diplomatic threads");
  } else {
    lines.push(...fitRows(threads.map(threadRow), {
      budget: remaining - "Diplomatic thread identity:".length - 1,
      maxFull: 12,
      total: threadTotal,
      omitted: (count) => (count === 1
        ? "- 1 more diplomatic thread omitted from this brief."
        : `- ${count} more diplomatic threads omitted from this brief.`),
    }));
  }

  const diplomacyText = lines.join("\n").trim();
  const text = [politicalText, diplomacyText].filter(Boolean).join("\n\n");
  return { text, politicalText, diplomacyText, institutionIds, politicalContext: political };
};
