/*! Native, opt-in Advisor request contracts. No canonical writes. */
import { PROJECT_PLAN_SCHEMA, validateAgainstSchema } from "./gameplaySchemas.js";
import { parseUnambiguousContainer } from "./politicalWorldV3/factTransportJson.js";
import { reviewProjectPlanCandidate } from "./projectPlanReview.js";
import { PROJECT_BUDGET_AMENDMENT_SCHEMA, reviewAdvisorBudgetRecommendation } from "./advisorProjectBudgetRecommendation.js";
import {
  normalizeProjectMonthlyCeiling, monthlyProjectCostLimitUsd, projectFundingMode, sheetOf,
  projectStatSheetOf, projectStatTargetIssue, statMeasure, statValueOf,
  PROJECT_BENEFIT_VERSION, DURATION_LEAST, DURATION_MOST, MILESTONES_MOST,
} from "../../runtime/projectEngine.js";
import { statPathEnum, withStatPathEnum } from "../../runtime/statPaths.js";
import { ADVISOR_MEMORY_MAX_CHARS } from "./advisorMemory.js";
import { reviewAdvisorActionProposals } from "../GameUI/advisorActionReview.js";
import { parseAdvisorReply } from "../GameUI/advisorReply.js";
import { toPlainText } from "../GameUI/advisorDrafts.js";
import { normalizePublicDraft, permitsPublicDraft, publicIssuer, resolvePublicAudience, publicAudienceOptions } from "../../runtime/publicCommunications.js";
import { actorStamp } from "../../../server/runtimeActorTransition.js";
import { resolvePolityIdentity } from "../../runtime/polityIdentity.js";
import { hasChatDiplomaticAuthority } from "../../runtime/groupParties.js";

export const ADVISOR_REQUEST_MODES = Object.freeze([
  { id: "chat", label: "Chat" },
  { id: "action", label: "Action" },
  { id: "project", label: "Project" },
  { id: "statement", label: "Public statement" },
  { id: "letter", label: "Diplomatic draft" },
]);

export const normalizeAdvisorRequestMode = (mode = "chat") => {
  if (!ADVISOR_REQUEST_MODES.some(entry => entry.id === mode)) throw new Error("Unknown Advisor request mode.");
  return mode;
};

export const permitsTypedAdvisorRequest = (threadId, recipient, options = {}) =>
  permitsPublicDraft(threadId, recipient, options);

const string = (description, extra = {}) => ({ type: "string", description, ...extra });
const enumText = (values, description) => string(description, { enum: values });
const object = (properties, required) => ({ type: "object", properties, required, additionalProperties: false });
const PROPOSALS = Object.freeze({
  action: object({
    title: string("Action title (240 characters maximum)."),
    text: string("Exact proposed order, maximum 12000 characters."),
    kind: enumText(["action", "chat"], "Kind of new Action."),
    id: string("Only to edit or remove: an exact existing queued Action ID."),
    remove: { type: "boolean" },
  }, []),
  project: { anyOf: [
    { ...PROJECT_PLAN_SCHEMA,
      description: "New Project plan for review.",
      properties: { ...PROJECT_PLAN_SCHEMA.properties, benefitVersion: { type: "integer", enum: [PROJECT_BENEFIT_VERSION] },
        recommendedMonthlyCeilingMinor: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER,
          description: "Optional recommended spending ceiling in constant-2026 USD cents per 30 days. Include the player's expressed monetary ceiling converted into modeled USD cents, if supplied in the letter. Omit for an uncapped proposal." },
      },
    },
    PROJECT_BUDGET_AMENDMENT_SCHEMA,
  ] },
  statement: object({
    title: string("Title, 180 characters maximum."),
    body: string("Complete plain statement, maximum 4000 characters."),
    issuerId: enumText(["government", "head-of-state", "head-of-government", "leader", "primary"], "Exact available issuing office, or omit."),
    audience: object({
      kind: enumText(["domestic", "worldwide", "foreign-public", "institution"], "Public audience kind."),
      target: string("Empty for domestic/worldwide; exact canonical ID otherwise."),
    }, ["kind", "target"]),
  }, ["title", "body", "audience"]),
  letter: object({
    country: string("Exact canonical polity ID, or exact named person for explicitly requested personal correspondence."),
    recipientKind: enumText(["polity", "personal"], "Default polity; personal only for a player-requested direct personal message or continuation of an existing personal thread."),
    text: string("Complete private diplomatic letter, maximum 12000 characters, plain text."),
  }, ["country", "text"]),
});

// Read the same figures as Project admission, including assessed readiness.
// The shared contract also allows explicitly targeted foreign effects. Only
// disclose values for the owner, and keep final checks country-specific.
const assessedProjectStats = ({ world, statDefinition }, country, excluded = new Map()) => {
  const sheet = projectStatSheetOf(world, country);
  if (!sheet) return [];
  return statPathEnum({ definition: statDefinition, sheet }).flatMap(stat => {
    const measure = statMeasure(stat);
    const value = statValueOf(sheet, stat);
    if (!measure || !Number.isFinite(value) || (["percentGdp", "percentPopulation"].includes(measure) && value <= 0)) return [];
    if (measure === "custom" && statDefinition) {
      if (!excluded.has(stat)) excluded.set(stat, projectStatTargetIssue({ effects: [{ type: "stat", stat, change: 1 }] }, statDefinition));
      if (excluded.get(stat)) return [];
    }
    return [{ stat, value, measure }];
  });
};

const atMaximum = ({ measure, value }) => measure === "points" && value >= 100;
const advisorProjectTargetGuidance = (context = {}) => {
  const figures = assessedProjectStats(context, context.game?.country);
  const available = figures.filter(row => !atMaximum(row)).map(({ stat, value }) => stat + "=" + value);
  const full = figures.filter(atMaximum).map(({ stat, value }) => stat + "=" + value + " (maximum)");
  return [
    "Assessed owner stats for effects and monthly yields (exact path=current value). Copy paths exactly. Never invent customStats keys.",
    full.length ? "Negative changes only, and only for actual downsides: " + full.join(", ") + "." : "",
    "Choose benefits from these remaining figures only: " + (available.join(", ") || "none") + ". Only use another country's figures for an intentional, verified foreign effect.",
    "Choose relevant achievable benefits. If none are supported, give concrete milestones with effects: [] and omit yields. Do not promise unlisted numerical gains.",
  ].filter(Boolean).join(" ");
};

const projectToolForContext = (tool, context) => {
  const excluded = new Map();
  const owner = assessedProjectStats(context, context.game?.country, excluded);
  const available = owner.filter(row => !atMaximum(row)).map(row => row.stat);
  const paths = new Set([...available, ...owner.map(row => row.stat)]);
  for (const country of Object.keys(context.world?.countryStats ?? {})) {
    if (country === context.game?.country) continue;
    for (const { stat } of assessedProjectStats(context, country, excluded)) paths.add(stat);
  }
  const scoped = paths.size ? withStatPathEnum(tool, [...paths]) : structuredClone(tool);
  const fields = scoped.schema.properties.proposal.items.anyOf[0].properties;
  for (const list of [fields.effects, fields.yields]) {
    const row = list.items.properties;
    if (paths.size) row.stat.description = "Exact assessed path for the target country. For positive changes to the owner choose ONLY from: " + (available.join(", ") || "none") + ".";
    else {
      row.type.enum = row.type.enum.filter(type => type !== "stat");
      delete row.stat;
    }
  }
  return scoped;
};

export const typedAdvisorTool = (mode, context) => {
  if (!Object.hasOwn(PROPOSALS, mode)) throw new Error("Typed Advisor request required.");
  const tool = {
    name: "submit_advisor_" + mode,
    description: "Return the selected draft for human review, or explicitly decline with the reason. No canonical changes.",
    schema: object({
      status: enumText(["draft", "declined"], "Draft when delivering the requested item; decline only for a substantive reason."),
      text: string("Conversational introduction or reason for declining. No structured fences or memory marker."),
      memory: string("Complete durable conversational memory, maximum 1200 characters; empty if none."),
      proposal: { type: "array", minItems: 0, maxItems: 1, items: PROPOSALS[mode],
        description: "Exactly one requested proposal when status is draft; empty only when declined." },
    }, ["status", "text", "memory", "proposal"]),
  };
  return mode === "project" && context ? projectToolForContext(tool, context) : tool;
};

// Keep the cost estimate in the same units as the planner. The national
// limit is useful context for a draft, never a ceiling granted by the player.
export const advisorProjectBudgetGuidance = ({ world, game } = {}) => {
  if (projectFundingMode(world) === "nonmonetary") return "Non-monetary scenario. Use monthlyCost 0 and omit monetary ceilings.";
  const maximum = monthlyProjectCostLimitUsd(sheetOf(world, game?.country));
  return [
    "For a new project give monthlyCost in constant 2026 USD per 30 days. Use at most two decimal places. A ceiling is in integer cents. For example, 1500 USD costs 150000 cents. Never exceed a player limit, including zero.",
    maximum === null ? "The national allowance is unassessed. Do not invent it." :
      `National maximum for one project at normal funding: ${maximum.toFixed(2)} USD per 30 days. Use a realistic cost within this and any lower player limit.`,
    "Omit recommendedMonthlyCeilingMinor unless the player requests a spending limit in the message. Respect any limit entered separately. Check monthlyCost * 100 against the binding ceiling. If over budget reduce cost and scope or spread the work over more days. Do not increase or remove a requested limit.",
  ].join(" ");
};

export const typedAdvisorRequestDirective = (mode, context) => [
  "[Native Advisor request mode: " + mode + "]",
  "The human selected this mode for the current message. Your output is ONLY the JSON/tool contract supplied with this request, not the legacy fenced-block or ADVISOR_MEMORY format. Write the conversational introduction in text, the durable memory in memory, and exactly one requested proposal in proposal, which is always a list: [ { ... } ] with the one proposal in it, or [] when declined. A genuinely impossible or inappropriate request may be explicitly declined with a substantive explanation and an empty proposal. Never silently omit the requested deliverable or switch to another mode.",
  "You are preparing work for human review, not authorizing or executing it. No statement is published, letter sent, Action queued or Project opened by your reply. Never include machine-readable fences or a memory suffix in narrative text.",
  mode === "project" ? "Plan one new sustained undertaking OR propose a financial amendment to one existing own open Project using its exact ID. Preserve historical work and all existing benefits/checkpoints on amendment. Never authorize a change yourself. A player-entered spending ceiling binds the reviewed proposal; if no ceiling is entered, recommend a sensible price. You may advise a higher allocation, but cannot override an explicit ceiling. The native engine prices benefits. Use constant 2026 USD; no cash in non-monetary scenarios. Do not promise numerical results beyond the proposed effect rows. Use the reviewed card as the source of exact price and duration; do not state conflicting estimates as final terms." : "",
  mode === "project" ? advisorProjectBudgetGuidance(context) : "",
  mode === "project" ? advisorProjectTargetGuidance(context) : "",
  mode === "letter" ? "Draft one private message. Default to the exact foreign polity ID. When the player explicitly requests a direct personal recipient (including DM > Name), or a reply in an existing personal thread, set recipientKind to personal and country to the exact person name. A new named recipient need not be a registered polity. Do not substitute their country. Formal institutional business and Council messages use ordinary Chat." : "",
].filter(Boolean).join("\n");

export const typedAdvisorQuestion = (text, mode = "chat", monthlyCeilingMinor) => !ADVISOR_REQUEST_MODES.some(entry => entry.id === mode && mode !== "chat") ? text
  : "[Player-selected request mode: " + normalizeAdvisorRequestMode(mode) + "]\n"
    + (mode === "project" && monthlyCeilingMinor !== undefined ? "[Native player-entered maximum monthly expenditure: " + normalizeProjectMonthlyCeiling(monthlyCeilingMinor) + " constant-2026 USD cents per 30 game days (" + (monthlyCeilingMinor / 100).toFixed(2) + " USD), binding on this draft.]\n" : "") + text;

const plain = (value, limit, field) => {
  if (typeof value !== "string" || !value.trim() || value.length > limit) throw new Error(field + " is missing or oversized.");
  return value.trim();
};
const rejectReserved = text => {
  if (/(?:^|\n)[ \t]{0,3}```|ADVISOR_MEMORY[*_`\s]*:/i.test(text)) throw new Error("Narrative text must not contain fences or hidden memory markers.");
};
const fence = (lang, rows) => "```" + lang + "\n" + JSON.stringify(rows) + "\n```";
const exactOption = (options, id) => options.filter(option => option.id === id);
const decode = answer => {
  const raw = typeof answer === "string" ? answer : answer?.toolInput ?? answer?.rawText;
  if (typeof raw === "string") {
    if (raw.length > 100000) throw new Error("Typed Advisor response is oversized.");
    const source = raw.trim();
    const wrapped = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(source);
    return parseUnambiguousContainer(wrapped ? wrapped[1] : source);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Typed Advisor response must be a complete JSON object.");
  if (JSON.stringify(raw).length > 100000) throw new Error("Typed Advisor response is oversized.");
  return raw;
};

export const prepareTypedAdvisorProject = (proposal, { world, game, statDefinition, monthlyCeilingMinor } = {}) => {
  const problem = validateAgainstSchema(PROPOSALS.project, proposal, "$.proposal");
  if (problem) throw new Error(problem);
  if (Object.hasOwn(proposal,"projectId")) {
    return reviewAdvisorBudgetRecommendation({ ...proposal,
      ...(monthlyCeilingMinor !== undefined ? { monthlyCeilingMinor: normalizeProjectMonthlyCeiling(monthlyCeilingMinor) } : {}),
    },{world,game,statDefinition});
  }
  const ceiling = monthlyCeilingMinor ?? proposal.recommendedMonthlyCeilingMinor;
  if (ceiling !== undefined) normalizeProjectMonthlyCeiling(ceiling);
  const scope = actorStamp(game);
  const name = plain(proposal.name, 120, "Project name");
  const summary = plain(proposal.summary, 1200, "Project objective");
  if (!Number.isInteger(proposal.durationDays) || proposal.durationDays < DURATION_LEAST || proposal.durationDays > DURATION_MOST
    || !Number.isFinite(proposal.monthlyCost) || proposal.monthlyCost < 0
    || proposal.milestones.length > MILESTONES_MOST) throw new Error("Return valid Project time, cost and checkpoints.");
  const tags = proposal.tags ?? [];
  if (tags.length > 6 || tags.some(tag => !tag.trim() || tag.length > 60)) throw new Error("Project tags exceed the review limit.");
  const plan = reviewProjectPlanCandidate(proposal, { world, owner: scope.country, statDefinition, monthlyCeilingMinor: ceiling });
  // Native pricing is authoritative for estimates. The planner already
  // rejected infeasible ceilings and changed benefits; an affordable change
  // to time/cost is a reviewable estimate adjustment, not a format error.
  if (plan.milestones.length !== proposal.milestones.length) throw new Error("Each proposed checkpoint must survive native validation once.");
  return {
    name, summary, kind: proposal.kind ?? "project", secrecy: proposal.secrecy ?? "public", tags,
    ...(proposal.focus ? { focus: proposal.focus } : {}),
    plan: { ...plan, plannedAt: scope.gameDate }, scope,
    ...(plan.monthlyCost !== proposal.monthlyCost || plan.durationDays !== proposal.durationDays
      ? { originalEstimate: { monthlyCost: proposal.monthlyCost, durationDays: proposal.durationDays } } : {}),
  };
};

// Two shapes that say exactly what was meant and are not the contract's: the
// one proposal without its list, and a project's ceiling under the name the
// other kind of project proposal gives it (issue #1105). `projectId` is what
// tells the two kinds apart.
const CEILING_NAMES = ["recommendedMonthlyCeilingMinor", "monthlyCeilingMinor"];
const readProposalShape = (data, mode) => {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const { proposal } = data;
  const bare = proposal && typeof proposal === "object" && !Array.isArray(proposal);
  const list = bare ? [proposal] : proposal === null && data.status === "declined" ? [] : proposal;
  if (!Array.isArray(list)) return data;
  return { ...data, proposal: mode !== "project" ? list : list.map(entry => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
    const [right, wrong] = Object.hasOwn(entry, "projectId") ? [...CEILING_NAMES].reverse() : CEILING_NAMES;
    if (!Object.hasOwn(entry, wrong) || Object.hasOwn(entry, right)) return entry;
    const { [wrong]: ceiling, ...rest } = entry;
    // No ceiling at all is said by leaving a new project's out.
    return ceiling === null && right === CEILING_NAMES[0] ? rest : { ...rest, [right]: ceiling };
  }) };
};

// Legacy display cards consume engine-constructed fences. The provider does
// NOT author those fences. Project previews are separate typed attachments,
// never inserted into the legacy auto-applying projects channel.
export const parseTypedAdvisorResponse = (answer, mode, context = {}) => {
  const data = readProposalShape(decode(answer), mode);
  const problem = validateAgainstSchema(typedAdvisorTool(mode).schema, data, "$");
  if (problem) throw new Error(problem);
  const text = plain(data.text, 30000, "Advisor reply");
  rejectReserved(text);
  if (data.memory.length > ADVISOR_MEMORY_MAX_CHARS || /[\r\n]/.test(data.memory)) throw new Error("Advisor memory must fit one bounded field.");
  const memory = data.memory.trim();
  if (data.status === "declined") {
    if (data.proposal.length) throw new Error("A declined request cannot also propose work.");
    return { reply: text, memory, status: "declined" };
  }
  if (data.proposal.length !== 1) throw new Error("The selected request requires exactly one complete proposal.");
  const proposal = data.proposal[0];
  const { world, game } = context;
  if (mode === "project") {
    const projectDraft = prepareTypedAdvisorProject(proposal, context);
    // The provider did not see the final native price. Its narrative and
    // memory may assert the superseded cost, duration or benefit claims.
    // Keep the prior durable memory (empty means no update); the reviewed
    // attachment supplies the exact current terms in history and on reload.
    // Do not discard the validated objective, checkpoints or effects.
    return projectDraft.originalEstimate
      ? { reply: "Native pricing revised the estimate. Review the actual terms below.", memory: "", status: "draft", projectDraft }
      : { reply: text, memory, status: "draft", projectDraft };
  }
  let reply;
  if (mode === "action") {
    if (!proposal.id && (!proposal.title?.trim() || !proposal.text?.trim())) throw new Error("A new Action needs both a title and an order.");
    if (proposal.id !== undefined && !proposal.id.trim()) throw new Error("An Action target ID cannot be blank.");
    if (proposal.id && proposal.kind !== undefined || proposal.remove === true && (!proposal.id || proposal.title !== undefined || proposal.text !== undefined)) {
      throw new Error("Use one coherent Action create, edit or remove proposal.");
    }
    const reviewed = reviewAdvisorActionProposals([proposal], "advisor-reply-typedcheck", context.actions, { round: game?.round });
    if (reviewed.repeatProblems.length) return { reply: text, memory, status: "declined", repeatProblems: reviewed.repeatProblems };
    if (reviewed.problems.length || reviewed.proposals.length !== 1) throw new Error(reviewed.problems.join(" ") || "No reviewable Action.");
    reply = text + "\n\n" + fence("actions", [proposal]);
  } else if (mode === "statement") {
    if (["domestic", "worldwide"].includes(proposal.audience.kind) && proposal.audience.target !== "") throw new Error("This public audience requires an empty target.");
    const draft = normalizePublicDraft(proposal);
    if (!draft) throw new Error("Invalid complete public statement.");
    publicIssuer(world, game, draft.issuerId);
    resolvePublicAudience(draft.audience, world, game);
    reply = text + "\n\n" + fence("publicstatement", [draft]);
  } else if (mode === "letter") {
    const country = plain(proposal.country, 180, "Diplomatic recipient");
    const options = publicAudienceOptions(world);
    const matches = exactOption(options.polities, country);
    const issuer = publicIssuer(world, game).polity;
    if (proposal.recipientKind === "personal") {
      // This is a review-only conversation destination, never a polity ID.
      // Retain exact canonical validation for the ordinary bilateral route.
      const identity = resolvePolityIdentity(country, world, { allowUnknown: false, requireActive: false, allowStockBase: !world?.customRegions });
      const folded = country.toLowerCase();
      const collides = [...options.polities, ...options.institutions].some(row =>
        [row.id, row.label].some(name => String(name || "").toLowerCase() === folded));
      if (/\p{Cc}/u.test(country) || country === issuer
        || identity.resolved || identity.candidates.length || collides || hasChatDiplomaticAuthority(world, country)) {
        throw new Error("Personal correspondence requires an exact person name distinct from canonical polities, groups and institutions.");
      }
    } else if (matches.length !== 1 || country === issuer) {
      throw new Error("Use an existing foreign bilateral recipient ID, or explicitly select personal correspondence for a named person requested by the player.");
    }
    const body = plain(proposal.text, 12000, "Diplomatic letter");
    rejectReserved(body);
    const quote = body.split(/\r?\n/).map(line => "> " + line).join("\n");
    reply = text + "\n\n" + quote + "\n" + fence("senddraft", [{ targetType: "private", country }]);
    const parsedLetter = parseAdvisorReply(reply);
    if (parsedLetter.messageDrafts?.length !== 1 || parsedLetter.draftProblems.length
      || parsedLetter.messageDrafts[0].country !== country || parsedLetter.messageDrafts[0].text !== toPlainText(body)) {
      throw new Error("The exact letter could not be bound to its destination.");
    }
  } else throw new Error("Unsupported typed request.");
  const parsed = parseAdvisorReply(reply);
  if (parsed.projectsProposal || parsed.deployments?.length || parsed.institutionDrafts?.length || parsed.intelligenceDrafts?.length || parsed.intelligenceProblems?.length || parsed.chartConfig
    || (mode !== "action" && parsed.actionsProposal !== null)
    || (mode !== "statement" && parsed.publicDrafts)
    || (mode !== "letter" && parsed.messageDrafts)) throw new Error("Unexpected native output channel.");
  if (mode === "action" && (parsed.actionsProposal?.length !== 1 || parsed.actionBlockProblems.length)) throw new Error("The Action could not be prepared for review.");
  if (mode === "statement" && (!parsed.publicDrafts?.[0] || parsed.publicProblems.length)) throw new Error("The statement could not be prepared for review.");
  if (mode === "letter" && (parsed.messageDrafts?.length !== 1 || parsed.draftProblems.length)) throw new Error("The exact letter could not be bound to its destination.");
  return { reply, memory, status: "draft" };
};

const answerForRepair = value => {
  const raw = typeof value === "string" ? value : JSON.stringify(value?.toolInput ?? value?.rawText ?? "");
  return String(raw ?? "").slice(0, 36000);
};

// One normal request plus at most one explicit correction. Transport failures
// retain ordinary provider error handling; do not turn an outage into a refusal.
export const runTypedAdvisorRequest = async ({ mode, context, ask, assertCurrent = () => {} }) => {
  const tool = typedAdvisorTool(mode, context);
  let correction = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    await assertCurrent();
    const answer = await ask({ tool, correction, attempt });
    await assertCurrent();
    try { return { ...parseTypedAdvisorResponse(answer, mode, context), corrected: attempt === 1 }; }
    catch (error) {
      if (attempt === 1) throw new Error("The selected Advisor draft could not be validated after one correction. No proposal was executed. " + String(error.message || error));
      correction = { problem: String(error.message || error).slice(0, 1200), previous: answerForRepair(answer),
        ...(mode === "project" ? { budgetGuidance: advisorProjectBudgetGuidance(context), targetGuidance: advisorProjectTargetGuidance(context) } : {}),
        // The most the player allowed, beside the problem: a second draft over it fails as the first did.
        ...(mode === "project" && context?.monthlyCeilingMinor !== undefined
          ? { playerMaximumMonthlyCents: normalizeProjectMonthlyCeiling(context.monthlyCeilingMinor), playerMaximumMonthlyUSD: context.monthlyCeilingMinor / 100 } : {}) };
    }
  }
  throw new Error("Typed Advisor request failed.");
};

export const typedProjectHistory = draft => {
  if (!draft) return "";
  const { before: _snapshot, ...preview } = draft;
  return "\n\n[Native Project preview from this reply; not authorization or proof of creation or amendment]\n" + JSON.stringify(preview);
};
