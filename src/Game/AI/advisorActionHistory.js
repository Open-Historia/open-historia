/*! Open Historia — historical Advisor Action context is not executable state. AGPL-3.0-or-later. */

// Old Advisor replies are still valuable conversational evidence, but their
// machine-readable Action fences are NOT a current queue inventory. In
// particular, a past edit target may now be resolved, removed or fictional.
// The canonical [Current Planned Actions] section supplies the ONLY editable
// order IDs. Redact fences from MODEL CONTEXT, never from persisted messages,
// the UI's review cards, or the reply being validated by native Action review.
// A prior build injected implementation notes into AI history. The model
// repeated them verbatim to players, and those generated replies were persisted.
// Strip only those known markers from MODEL CONTEXT and rendered Advisor prose;
// preserve the underlying stored messages and native Action receipts.
const LEGACY_ACTION_HISTORY_ANNOTATIONS =
  /\[(?:Historical Action proposal omitted from conversation replay\.|Historical Action review cards, not editable queue entries:)[^\]\r\n]*\]/g;
export const stripAdvisorActionHistoryAnnotations = (text) =>
  typeof text === "string"
    ? text.replace(LEGACY_ACTION_HISTORY_ANNOTATIONS, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
    : text;

// A list of orders the advisor wrote without its ```actions fence: bare in the
// prose, or in a fence with no name or another format's. It drew no Proceed
// buttons, so the player asked again and was shown the same list again (issue
// #1078). It is told by what it is: a whole JSON list standing on lines of its
// own, every entry an order with a title and a text and no key an order lacks.
// Anything else stays the prose it was written as.
const ORDER_KEYS = new Set(["title", "text", "kind", "id", "remove", "fiscalIntent"]);
const written = (value) => typeof value === "string" && Boolean(value.trim());
export const isBareAdvisorActionList = (source) => {
  let list = null;
  try { list = JSON.parse(source); } catch { return false; }
  return Array.isArray(list) && list.length > 0 && list.every((entry) => entry && typeof entry === "object" && !Array.isArray(entry)
    && written(entry.title) && written(entry.text) && Object.keys(entry).every((key) => ORDER_KEYS.has(key)));
};
// Where the list opening at `start` closes, or -1: brackets outside strings.
const listEnd = (text, start) => {
  let depth = 0, quoted = false;
  for (let at = start; at < text.length; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char === "\\") at += 1;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "[" || char === "{") depth += 1;
    else if (char === "]" || char === "}") {
      depth -= 1;
      if (depth === 0) return at + 1;
    }
  }
  return -1;
};
export const fenceBareActionLists = (text) => {
  if (typeof text !== "string" || !text.includes("[")) return text;
  let out = "", at = 0, moved = false;
  while (at < text.length) {
    const newline = text.indexOf("\n", at);
    const next = newline === -1 ? text.length : newline + 1;
    const line = text.slice(at, next);
    const fence = /^[ \t]{0,3}```/.test(line);
    if (fence) {
      // A fence is read whole: its contents are never taken for a bare list.
      const close = /^[ \t]{0,3}```[ \t]*\r?$/m.exec(text.slice(next));
      const end = close ? next + close.index + close[0].length : text.length;
      const body = close ? text.slice(next, next + close.index).trim() : "";
      const named = /^[ \t]{0,3}```[ \t]*(?:json)?[ \t]*\r?\n$/i.test(line);
      if (named && isBareAdvisorActionList(body)) {
        out += "```actions\n" + body + "\n```";
        moved = true;
      } else out += text.slice(at, end);
      at = end;
      continue;
    }
    if (/^[ \t]*\[/.test(line)) {
      const start = at + line.indexOf("[");
      const end = listEnd(text, start);
      const alone = end !== -1 && /^[ \t]*(?:\r?\n|$)/.test(text.slice(end));
      if (alone && isBareAdvisorActionList(text.slice(start, end))) {
        out += "```actions\n" + text.slice(start, end) + "\n```";
        moved = true;
        at = end;
        continue;
      }
    }
    out += line;
    at = next;
  }
  return moved ? out : text;
};

// Remove named order blocks BEFORE detecting bare lists. When the opener is
// glued to prose, the bare-list recovery would otherwise wrap its JSON again.
// The inserted opener then looks like the end of the outer block, leaving
// the whole previous order available to copy on a later turn. In multiline
// blocks only a separate line can close the block, not backticks in a field.
const stripOrderFences = (text) => text.replace(
  /```(?:actions|carryout|armydraft|flagdraft|deploy)\b(?:[ \t]*\r?\n[\s\S]*?(?:^[ \t]*```[ \t]*(?=\r?$)|(?![\s\S]))|[\s\S]*?(?:```|(?![\s\S])))/gim,
  "",
);

// Also consume an unfinished historical fence so malformed old output cannot
// become a reusable edit example after reload or a partial-generation retry.
// A past ```carryout block (advisorCarryOut.js) went the same way: what it did
// is on the board and in the threads now, and replayed it reads as a thing
// still to do.
export const redactHistoricalAdvisorActionBlocks = (text) => {
  if (typeof text !== "string") return text;
  const prose = stripOrderFences(text);
  const recovered = fenceBareActionLists(prose);
  return stripAdvisorActionHistoryAnnotations(recovered === prose ? prose : stripOrderFences(recovered));
};

// The current queue, pending-draft inventory and stored review cards already
// carry Action truth. Do not synthesize a second transcript made of engine
// receipts: the Advisor interprets those annotations as words to say aloud.
export const renderHistoricalAdvisorReply = (message) =>
  redactHistoricalAdvisorActionBlocks(typeof message?.text === "string" ? message.text : "");

// Preserve player instructions and every other message field/part. Only the
// outgoing AI history changes; source Advisor messages remain byte-for-byte
// available to the native parser, the Action cards, and diagnostics.
export const sanitizeAdvisorModelHistory = (history) => {
  if (!Array.isArray(history)) return [];
  return history.map((entry) => {
    if (entry?.role !== "model" || typeof entry.parts?.[0]?.text !== "string") return entry;
    const redacted = redactHistoricalAdvisorActionBlocks(entry.parts[0].text);
    return redacted === entry.parts[0].text ? entry : {
      ...entry,
      parts: [{ ...entry.parts[0], text: redacted }, ...entry.parts.slice(1)],
    };
  });
};

// Current pending drafts come from persisted native review cards, not old AI
// JSON or prose. Keep these separate from the canonical queued Actions list.
// No draft ID below may be used as the target of an edit or removal.
export const pendingAdvisorActionDrafts = (messages, currentActions, threadId = "chief") => {
  if (!Array.isArray(messages) || !Array.isArray(currentActions)) return [];
  const canonicalIds = new Set(currentActions.map((action) => action?.id).filter(Boolean));
  const queuedTitles = new Set(currentActions.filter((action) => action?.status === "planned")
    .map((action) => String(action.title || "").trim().toLowerCase()).filter(Boolean));
  const seen = new Set();
  const pending = [];
  for (const message of messages) {
    if (message?.role !== "advisor" || (message.threadId || "chief") !== threadId
        || !Array.isArray(message.actionProposals)) continue;
    for (const proposal of message.actionProposals) {
      if (proposal?.operation !== "create" || !proposal.id || !proposal.actionId
          || message.actionReceipts?.[proposal.id] || canonicalIds.has(proposal.actionId)
          || seen.has(proposal.actionId) || !String(proposal.title || proposal.text || "").trim()) continue;
      pending.push({
        title: proposal.title || proposal.text,
        text: proposal.text || proposal.title,
        // Name collision is only a warning, never proof of identity or a
        // reason to mutate, delete or silently supersede either proposal.
        sameTitleQueued: queuedTitles.has(String(proposal.title || "").trim().toLowerCase()),
      });
      seen.add(proposal.actionId);
    }
  }
  return pending;
};

const safeDraftText = (text, max) => String(text || "").trim()
  .replace(/[\r\n\t]+/g, " ")
  .replace(/`+/g, "'")
  .replace(/\s{2,}/g, " ")
  .slice(0, max);

// A bounded native inventory, refreshed for EVERY individual minister/chief
// call, survives compacted conversation histories. It is NOT an Action queue.
// Never include machine IDs: the next response must create a new review card
// if the player asks to refine a draft not yet approved.
export const renderPendingAdvisorActionDrafts = (drafts, maxChars = 4600) => {
  if (!Array.isArray(drafts) || !drafts.length || maxChars < 320) return "";
  const heading = "[Unqueued Action drafts in THIS conversation - NOT on the Actions board]\n"
    + "These are saved proposals awaiting the player's Proceed, not executable or editable orders. "
    + "If asked to revise, expand or replace one, propose a new create WITHOUT an id, with the complete revised scope; "
    + "the player must review it and should not queue the outdated draft. "
    + "For an actual queued Action, use ONLY an exact ID from [Current Planned Actions]. "
    + "Never guess IDs or edit by title.\n";
  if (heading.length >= maxChars) return "";
  let context = heading;
  for (const draft of drafts.slice(-5).reverse()) {
    const line = "- [NOT QUEUED]" + (draft.sameTitleQueued
      ? " [SAME TITLE AS A QUEUED ACTION; identity not verified; compare the queued order before proposing new work]"
      : "") + " " + safeDraftText(draft.title, 150)
      + " | Proposed scope: " + safeDraftText(draft.text, 1050) + "\n";
    if (context.length + line.length > maxChars) {
      const available = maxChars - context.length;
      if (available > 125) context += line.slice(0, available);
      break;
    }
    context += line;
  }
  return context.trimEnd();
};
