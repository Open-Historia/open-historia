// One advisor reply, taken apart: the prose the bubble shows, and every
// machine-readable fence in it (chart, actions, senddraft, institutiondraft,
// deploy, projects) turned into what the panel draws.
//
// Lifted out of advisor.jsx so it can be tested, like the helpers it calls:
// every import here is import-free, so its tests run in a bare checkout.
//
// It runs on every render of a reply (AdvisorMessageRow) and once more when the
// reply arrives (advisor.jsx runTurn), which is where the *Problems lists are
// kept on the message: what the advisor offered and the panel did not draw, told
// to it before the next question (advisorBlocks.js describeReplyProblems).
import { extractProjectBlocks, extractFencedJson, filterAdvisorDeployments, validateChartConfig } from "./advisorBlocks.js";
import { buildMessageDrafts, extractBlockquotes } from "./advisorDrafts.js";
import { normalizePublicDraft } from "../../runtime/publicCommunications.js";
import { extractFlagDraft } from "./advisorFlagDraft.js";
import { extractArmyDraft } from "./advisorArmyDraft.js";
import { buildIntelligenceDrafts } from "./advisorIntelligenceDrafts.js";
import { buildInstitutionDrafts } from "./advisorInstitutionDrafts.js";
import { fenceBareActionLists, isBareAdvisorActionList, stripAdvisorActionHistoryAnnotations } from "../AI/advisorActionHistory.js";
import { extractAdvisorBudgetRecommendation } from "../AI/advisorProjectBudgetRecommendation.js";
import { CARRY_OUT_FENCE } from "../AI/advisorCarryOut.js";
import { ADVISOR_ASK_FENCE } from "../AI/advisorAutopilot.js";

// A ```chart or ```publicstatement fence that never closed (the reply ran out)
// is not matched by extractFencedJson and would print its JSON into the bubble.
const UNCLOSED_CHART = /```chart[\s\S]*$/;
const UNCLOSED_PUBLIC_STATEMENT = /(?:^|\r?\n)[ \t]{0,3}```publicstatement[ \t]*(?:\r?\n[\s\S]*|$)/;

// (A plan written in prose under English "Action:" and "Lead:" headings used
// to be taken for an Action the advisor forgot to submit, with a button to ask
// for it. The same plan in any other language was not, and a plan written
// that way in English was not always one. What the advisor submits is its
// ```actions block, and nothing else is read as one.)

// Why a whole block drew nothing, before any entry was looked at.
const blockProblems = (json, reason) => {
  if (reason) return [`it was ${reason}, so nothing in it was offered`];
  if (json !== null && !Array.isArray(json)) return ["it was not a list, so nothing in it was offered"];
  return [];
};

// Preserve a complete speech that lacks only audience metadata for HUMAN
// selection. This is not a normalized publication draft: the empty kind
// cannot pass normalizePublicDraft or the native publication planner.
const publicReviewDraft = (input) => {
  // Model output may use an exact targetless audience token rather than the
  // object shape. Adapt only that unambiguous draft shorthand here; canonical
  // publication validation and human confirmation remain unchanged.
  const adapted = input?.audience === "domestic" || input?.audience === "worldwide"
    ? { ...input, audience: { kind: input.audience, target: "" } }
    : input;
  const valid = normalizePublicDraft(adapted);
  if (valid || !input || typeof input !== "object" || Array.isArray(input) || Object.hasOwn(input, "audience")) return valid;
  const wording = normalizePublicDraft({ ...input, audience: { kind: "domestic", target: "" } });
  return wording ? { ...wording, audience: { kind: "", target: "" } } : null;
};

// Each senddraft fence owns the preceding letters in its own interval, not
// the last blockquotes of the entire reply. A later or broken fence cannot
// claim an earlier letter. Keep a paragraph boundary when hiding a fence so
// consecutive quoted letters retain their rendered quote indices.
const extractMessageDraftBlocks = (rawText, { streaming }) => {
  let tail = rawText, text = "", usable = false;
  const drafts = [], problems = [];
  while (true) {
    const block = extractFencedJson(tail, "senddraft", { streaming: true });
    if (block.rest === tail) break;
    const local = tail.slice(0, block.startIndex);
    const offset = extractBlockquotes(text).length;
    if (Array.isArray(block.json)) {
      usable = true;
      for (const draft of buildMessageDrafts(block.json, local, problems)) {
        drafts.push({ ...draft, quoteIndex: Number.isInteger(draft.quoteIndex) ? offset + draft.quoteIndex : null });
      }
    } else if (block.json !== null || block.reason) problems.push(...blockProblems(block.json, block.reason));
    else if (!streaming) problems.push("it was cut off before it closed, so nothing in it was offered");
    text += local + "\n\n";
    tail = tail.slice(block.endIndex);
  }
  return { rest: text + tail, drafts: usable ? drafts : null, problems };
};

// A provider may emit several independent ```actions arrays even though the
// prompt asks for one. The old single-block extractor rendered every later
// machine-readable array as raw code and only offered the first for review.
// Reuse the existing strict fenced parser for EACH block, in appearance order;
// a bad block contributes no operations and is reported instead of silently
// swallowing the other proposals. An incomplete final fence is never salvaged
// into a potentially unintended Action, even after streaming has ended.
const extractActionBlocks = (rawText, { streaming }) => {
  let rest = rawText;
  let found = 0;
  const operations = [];
  const problems = [];
  while (true) {
    // In streaming mode the existing extractor hides an unfinished fence.
    // Use that mode here also for a final truncated fence, then explicitly
    // report it; other structured block types keep their established policy.
    const block = extractFencedJson(rest, "actions", { streaming: true });
    if (block.rest === rest) break;
    found += 1;
    rest = block.rest;
    if (Array.isArray(block.json)) operations.push(...block.json);
    else if (block.json !== null) problems.push(`Action block ${found} was not a list; no proposals were offered from it.`);
    else if (block.reason) problems.push(`Action block ${found} was ${block.reason}; no proposals were offered from it.`);
    else if (!streaming) problems.push(`Action block ${found} was cut off before it closed; no proposals were offered from it.`);
  }
  return { rest, json: found ? operations : null, problems };
};

// A provider sometimes attaches the opener to the preceding sentence. Its
// standalone order list has already been extracted by fenceBareActionLists,
// leaving just two backtick lines in the bubble. Hide only that exact remnant
// of a recognized list. Never feed an inline marker back to any command parser.
const hideAttachedActionFences = (rest, source, streaming) => {
  if (!rest.includes("```actions")) return rest;
  const attached = /^((?![ \t]*>)[^\r\n]*[^\s`])(```actions[ \t]*\r?\n)(?=[ \t]*\[)([\s\S]*?)(^[ \t]{0,3}```[ \t]*(?=\r?$)|(?![\s\S]))/gm;
  for (const [whole, prose, marker, body, closing] of source.matchAll(attached)) {
    if (closing) {
      if (!isBareAdvisorActionList(body)) continue;
    } else if (!streaming || !/^\s*\[\s*(?:$|\{\s*(?:$|"))/.test(body) || body.includes("```")) continue;
    // Streaming does not extract bare lists. Keep an unfinished array out of
    // the bubble while waiting for the full, strictly validated reply.
    rest = rest.replace(streaming ? whole : prose + marker + closing, () => prose);
  }
  return rest;
};

// `allowedUnitTypes` is the scenario's world.allowedUnitTypes: a deployment of
// any other type gets no button.
// `streaming`: the reply is still arriving, so an open fence is hidden rather
// than salvaged (advisorBlocks.js extractFencedJson).
export const parseAdvisorReply = (rawText, { allowedUnitTypes = null, streaming = false, canPlaceDeployments = true } = {}) => {
  const budget = extractAdvisorBudgetRecommendation(streaming ? rawText : fenceBareActionLists(rawText),{streaming});
  const { rest: chartRest, json: chartJson, reason: chartReason } = extractFencedJson(budget.rest, "chart");
  const unclosedChart = !chartJson && !chartReason && UNCLOSED_CHART.test(chartRest);
  const afterChart = unclosedChart ? chartRest.replace(UNCLOSED_CHART, "") : chartRest;
  // Checked before it is drawn (advisorBlocks.js validateChartConfig): a chart
  // the panel cannot lay out is replaced by a line saying why, and the advisor
  // is told the same thing before the next question.
  const chart = chartJson
    ? validateChartConfig(chartJson)
    : { config: null, problem: chartReason ? `the chart block was ${chartReason}` : unclosedChart ? "the chart block was cut off before it closed" : "" };
  const { rest: afterActions, json: actionsRaw, problems: actionBlockProblems } = extractActionBlocks(afterChart, { streaming });
  const { rest: publicRest, json: publicRaw, reason: publicReason } = extractFencedJson(afterActions, "publicstatement", { streaming });
  const unclosedPublic = !publicRaw && !publicReason && UNCLOSED_PUBLIC_STATEMENT.test(publicRest);
  const afterPublic = unclosedPublic ? publicRest.replace(UNCLOSED_PUBLIC_STATEMENT, "") : publicRest;
  const publicDrafts = Array.isArray(publicRaw) && publicRaw.length <= 4 ? publicRaw.map(publicReviewDraft) : [];
  const publicProblems = blockProblems(publicRaw, publicReason);
  if (unclosedPublic && !streaming) {
    publicProblems.push("The public statement block was cut off before it closed.");
  }
  if (Array.isArray(publicRaw) && (publicRaw.length > 4 || publicDrafts.some((draft) => !draft))) {
    publicProblems.push("A public statement draft was invalid or exceeded the draft limit.");
  }
  if (!streaming && publicDrafts.some(draft => draft?.audience.kind === "")) {
    publicProblems.push("The advisor omitted the public audience. Select it before authorizing publication.");
  }
  const { rest: afterInstitutionDrafts, json: institutionDraftsRaw, reason: institutionDraftsReason } = extractFencedJson(afterPublic, "institutiondraft", { streaming });
  // A cut-off order must never expose raw JSON or turn into a button.
  const { rest: afterArmy, ...army } = extractArmyDraft(afterInstitutionDrafts, streaming);
  const { rest: afterFlag, ...flag } = extractFlagDraft(afterArmy, streaming);
  let afterIntel = afterFlag;
  const intelligenceProblems = [];
  const intelEntries = [];
  while (true) {
    const block = extractFencedJson(afterIntel, "inteldraft", { streaming });
    if (block.rest === afterIntel) break;
    afterIntel = block.rest;
    intelligenceProblems.push(...blockProblems(block.json, block.reason));
    if (Array.isArray(block.json)) intelEntries.push(...block.json);
    else if (!block.reason && !streaming) intelligenceProblems.push("Invalid Intelligence order.");
  }
  const incomplete = /(?:^|\r?\n)[ \t]{0,3}```inteldraft[ \t]*(?:\r?\n[\s\S]*|$)/;
  if (incomplete.test(afterIntel)) {
    afterIntel = afterIntel.replace(incomplete, "");
    if (!streaming) intelligenceProblems.push("Incomplete Intelligence order.");
  }
  const intelligenceDrafts = streaming ? [] : buildIntelligenceDrafts(intelEntries, intelligenceProblems);
  const { rest: afterDeploy, json: deployRaw, reason: deployReason } = extractFencedJson(afterIntel, "deploy", { streaming });
  const { rest: afterProjects, json: projectsRaw, truncated: projectsTruncated } = extractProjectBlocks(afterDeploy, { salvageTruncated: true, streaming });
  // What the reply carries out for the player (AI/advisorCarryOut.js): read
  // here so it never shows as raw JSON; done once, when the reply arrives
  // (advisor.jsx askAdvisor), never on a render.
  const { rest: afterCarryOut, json: carryOutRaw, reason: carryOutReason } = extractFencedJson(afterProjects, CARRY_OUT_FENCE, { streaming });
  // The large decisions the advisor puts to the player on its own turn (AI/advisorAutopilot.js readAdvisorAskBlock):
  // read here so the block never shows as raw JSON; put to the player once, when the reply arrives.
  const { rest: afterAsk, json: askRaw } = extractFencedJson(afterCarryOut, ADVISOR_ASK_FENCE, { streaming });

  const { rest, drafts: messageDrafts, problems: draftProblems } = extractMessageDraftBlocks(afterAsk, { streaming });
  const institutionDraftProblems = blockProblems(institutionDraftsRaw, institutionDraftsReason);
  const institutionDrafts = buildInstitutionDrafts(institutionDraftsRaw, institutionDraftProblems);
  // A deployment the advisor is recommending, ready to place with one click.
  const deployProblems = blockProblems(deployRaw, deployReason);
  const validDeployments = filterAdvisorDeployments(deployRaw, allowedUnitTypes, deployProblems);
  if (!canPlaceDeployments && validDeployments.length) {
    deployProblems.push("This conversation is advisory only, so no placement button was drawn. Authorize placement through your chief advisor or the Forces panel.");
  }
  // An army card always needs an explicit confirmation. If the model also
  // tries to queue or execute the same work, reject the mixed reply.
  const hasFlag = flag.flagDraft || flag.flagProblem;
  const hasArmy = army.armyDrafts || army.armyProblem;
  const mixedFlag = Boolean(hasFlag && (hasArmy || actionsRaw?.length || carryOutRaw || projectsRaw?.length ||
    budget.found || validDeployments.length || publicDrafts.length || intelligenceDrafts.length ||
    institutionDrafts.length || messageDrafts?.length));
  const mixedArmy = Boolean(hasArmy && (mixedFlag || actionsRaw?.length || carryOutRaw || projectsRaw?.length ||
    budget.found || validDeployments.length));
  const mixed = mixedFlag || mixedArmy;
  const deployments = canPlaceDeployments && !streaming && !mixed ? validDeployments : [];

  return {
    text: stripAdvisorActionHistoryAnnotations(hideAttachedActionFences(rest, rawText, streaming).trim()),
    chartConfig: chart.config,
    chartProblem: chart.problem,
    actionsProposal: !mixed && Array.isArray(actionsRaw) ? actionsRaw : null,
    actionBlockProblems,
    messageDrafts: mixedFlag ? null : messageDrafts,
    publicDrafts: !mixedFlag && publicDrafts.length && !streaming ? publicDrafts : null,
    publicProblems,
    institutionDrafts: !mixedFlag && institutionDrafts.length ? institutionDrafts : null,
    ...(mixedFlag ? { flagProblem: true } : flag),
    ...(mixedArmy ? { armyProblem: true } : army),
    ...(!mixedFlag && intelligenceDrafts.length ? { intelligenceDrafts } : {}),
    ...(intelligenceProblems.length ? { intelligenceProblems } : {}),
    deployments: deployments.length ? deployments : null,
    projectsProposal: !mixed && Array.isArray(projectsRaw) ? projectsRaw : null,
    projectsTruncated,
    ...(budget.found && !mixed ? { budgetProposal: budget.proposal, budgetProblem: budget.problem, budgetBlockPresent: true } : {}),
    // The block as written (any JSON value: readCarryOutBlock judges it), or
    // null with none; and why a block that was there could not be read.
    carryOut: mixed ? null : carryOutRaw ?? null,
    // The questions block as written, or null with none.
    ask: askRaw ?? null,
    carryOutProblems: carryOutReason ? [`The carry-out block was ${carryOutReason}, so nothing in it was done.`] : [],
    draftProblems,
    institutionDraftProblems,
    deployProblems,
  };
};
