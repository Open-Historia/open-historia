// An older reply can contain several alternative packages, each with a list of
// individually marked order titles. Only recognise this narrow notation. No
// inferring intent from paragraphs, translating text, editing orders or sending
// messages. A title can only become a new ordinary Action by a player's click.
import { advisorMessagesFor, CHIEF_ADVISOR_THREAD } from "../../runtime/advisorThreads.js";
import { repeatedOrder } from "../AI/playerFocus.js";
import { queueOrderIn } from "../../runtime/actionEdit.js";
import { selectSavedSuggestions } from "./actionSuggestions.js";
import { reviewAdvisorActionProposals } from "./advisorActionReview.js";

const packageHeading = /^(?:[-*+]|\d{1,2}[.)])\s+\*\*[^*\r\n]{2,200}\*\*[:：]?\s*$/u;
const item = /^(?: {2,8}|\t)(?:[-*+]|\d{1,2}[.)])\s+`([^`\r\n]{3,240})`\s*$/u;

export const advisorMenuOrders = text => {
  if (typeof text !== "string" || text.length > 24000 || /```|~~~|^[ \t]*>/mu.test(text)) return [];
  const packages = [];
  let group = null;
  for (const line of text.split(/\r?\n/u)) {
    if (packageHeading.test(line)) {
      group = [];
      packages.push(group);
      continue;
    }
    if (!group || !line.trim()) continue;
    if (!/^(?: {2,8}|\t)[-*+\d]/u.test(line)) {
      group = null;
      continue;
    }
    // A trailing explanation can mean "already done", "do not repeat" or
    // "only if…". Never strip it and turn that line into an unconditional order.
    const title = item.exec(line)?.[1]?.trim();
    if (!title || !/^\p{L}/u.test(title) || /[<>{}=[\]\\/`]|https?:|\p{Cc}|\p{Cf}/iu.test(title)) continue;
    if (!/\s/u.test(title) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(title)) continue;
    group.push(title);
  }
  const complete = packages.filter(list => list.length >= 2);
  if (complete.length < 2) return [];
  const unique = new Map();
  for (const title of complete.flat()) {
    const key = title.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ");
    if (!unique.has(key)) unique.set(key, { title, text: title, kind: "action" });
  }
  return unique.size >= 2 && unique.size <= 24 ? [...unique.values()] : [];
};

// The last, unanswered menu only. Old events, contacts and automated orders
// are history. Never change the conversation just for opening the panel.
export const lastAdvisorChoices = (entries, orders, round) => {
  if (!Array.isArray(entries) || !Array.isArray(orders)) return null;
  const conversation = advisorMessagesFor(entries, CHIEF_ADVISOR_THREAD);
  const last = conversation.at(-1);
  if (last?.role !== "advisor" || conversation.at(-2)?.role !== "user"
      || !/^advisor-reply-[a-z0-9-]{8,80}$/u.test(last.id || "")
      || last.streaming || last.requestMode || last.speakerId || last.actionProposals
      || last.actionReceipts || last.actionsProblems || last.carryOutAutopilot
      || last.carryOutDate || last.carriedOut || last.carryOutWaiting || last.carryOutProblems
      || last.suggestionsNotApplied || last.typedProjectDraft) return null;
  const choices = advisorMenuOrders(last.text);
  if (!choices.length || conversation.filter(entry => entry.id === last.id).length !== 1) return null;
  const { proposals, repeatProblems } = reviewAdvisorActionProposals(choices, last.id, orders, { round });
  return { ...last, actionProposals: proposals, ...(repeatProblems.length ? { actionsProblems: repeatProblems } : {}) };
};

// Called inside the Advisor store's write queue, only on the first explicit
// selection of a recovered card. The ordinary approval path then re-reads this
// saved proposal and validates against the authoritative queue a second time.
export const attachAdvisorChoices = (saved, preview, proposalId, orders, round) => {
  const current = lastAdvisorChoices(saved, orders, round);
  const clicked = preview?.actionProposals?.find(row => row.id === proposalId);
  const offered = current?.actionProposals.find(row => row.id === proposalId);
  if (!clicked || !offered || current.id !== preview.id || current.text !== preview.text
      || clicked.actionId !== offered.actionId || clicked.title !== offered.title || clicked.text !== offered.text) {
    throw new Error("The requested Action proposal is missing or ambiguous.");
  }
  const original = advisorMessagesFor(saved, CHIEF_ADVISOR_THREAD).at(-1);
  return saved.map(row => row === original ? current : row);
};

// If the only cards were repeats, the Actions board may already have unused
// suggestions on the same subjects. Offer two, independently, with their own
// board IDs. Never substitute a letter, a fiscal mandate or an unrelated topic.
const terms = text => new Set((String(text).normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}]{4,}/gu) ?? [])
  .flatMap(word => /\p{Script=Han}/u.test(word)
    ? Array.from(word).slice(1).map((_, i) => word.slice(i, i + 2))
    : [word.slice(0, 6)]));

const plainSuggestion = action => action?.kind === "action" && action.status === "planned" && action.source === "suggested"
  && !action.fiscalIntent && !action.unitRevert && !action.chatStarter && !action.participants?.length && !action.invitees?.length
  && typeof action.id === "string" && action.id.trim() && typeof action.title === "string" && action.title.trim()
  && typeof action.text === "string" && action.text.trim();

export const alternativeSuggestions = (topics, context, orders, round) => {
  const relevant = terms(String(context ?? "").slice(0, 16000));
  if (!relevant.size || !Array.isArray(orders)) return [];
  const score = text => Array.from(terms(text)).filter(term => relevant.has(term)).length;
  const options = [];
  for (const topic of topics ?? []) {
    if (topic?.source === "fallback" || !Array.isArray(topic?.actions)) continue;
    for (const entry of topic.actions) {
      if (!plainSuggestion(entry) || orders.some(row => row.id === entry.id)
          || repeatedOrder(orders, entry.title, { round })) continue;
      const weight = 3 * score(entry.title) + score(entry.text);
      if (weight >= 2) options.push({ entry, weight, topic });
    }
  }
  options.sort((a, b) => b.weight - a.weight);
  const first = options[0];
  if (!first) return [];
  const other = options.filter(row => row.entry.id !== first.entry.id
    && !repeatedOrder([first.entry], row.entry.title, { round }));
  const second = other.find(row => row.topic !== first.topic) ?? other[0];
  return second ? [first.entry, second.entry] : [first.entry];
};

// Re-read the suggestion before a click. A new turn can replace the whole
// shelf. Only the title and the exact text the player saw can enter the queue.
export const queueAdvisorSuggestion = (world, preview, orders, round, normalizeAction) => {
  const matches = selectSavedSuggestions(world).flatMap(topic => Array.isArray(topic?.actions) ? topic.actions : [])
    .filter(row => row?.id === preview?.id);
  const [entry] = matches;
  if (matches.length !== 1 || !plainSuggestion(entry) || entry.text !== preview.text || entry.title !== preview.title
      || !Array.isArray(orders) || orders.some(row => row.id === entry.id) || repeatedOrder(orders, entry.title, { round })) {
    throw new Error("The requested Action proposal is missing or ambiguous.");
  }
  const { id, title, text, suggestionTopic } = entry;
  const action = normalizeAction({ id, title, text, rawInput: text, kind: "action", source: "suggested", status: "planned", suggestionTopic });
  if (!action || action.id !== id || action.text !== text || action.title !== title) throw new Error("The Action was not queued.");
  return queueOrderIn(orders, action).next;
};
