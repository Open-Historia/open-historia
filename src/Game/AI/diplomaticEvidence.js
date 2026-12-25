/*! Open Historia — bounded diplomatic evidence, AGPL-3.0-or-later (see LICENSE). */

export const DIPLOMATIC_EVIDENCE_MAX_CHARS = 10000;

const textOf = (message) => String(message?.text ?? "").trim();
const spoken = (message) => textOf(message) && !["error", "system"].includes(message?.role);

// Select whole messages, never half a promise or a sentence with its condition
// cut off. The latest question and latest reply are indispensable: if either
// alone exceeds the budget it stays whole, and the caller's context preflight
// decides whether the request fits. This bounds accumulated history without
// silently changing the player's current order. Omitted material stays saved.
export const selectDiplomaticEvidence = (messages, {
  maxChars = DIPLOMATIC_EVIDENCE_MAX_CHARS,
  messageLimit = 18,
  measure = (message) => textOf(message).length,
} = {}) => {
  const rows = (Array.isArray(messages) ? messages : []).filter(spoken);
  if (!rows.length) return { messages: [], omitted: 0 };
  const budget = Math.max(0, Number(maxChars) || 0);
  const limit = Math.max(2, Math.floor(Number(messageLimit) || 18));
  const selected = new Set([rows.length - 1]);
  const lastQuestion = rows.findLastIndex((message) => message.role === "user");
  if (lastQuestion >= 0) selected.add(lastQuestion);
  const cost = (index) => Math.max(0, Number(measure(rows[index])) || 0) + 1;
  let used = [...selected].reduce((sum, index) => sum + cost(index), 0);
  for (let index = rows.length - 1; index >= 0 && selected.size < limit; index -= 1) {
    if (selected.has(index)) continue;
    const size = cost(index);
    if (used + size > budget) break;
    selected.add(index);
    used += size;
  }
  return {
    messages: [...selected].sort((a, b) => a - b).map((index) => rows[index]),
    omitted: rows.length - selected.size,
  };
};

export const DIPLOMATIC_STATE_RULE = "Current recorded wars, control of land, supplies and agreements take precedence over older dialogue or a rolling memory. A proposal, threat or claim in a message is not an accomplished event or a signed agreement. Answer the newest player message; use older messages for commitments and context, not to repeat an obsolete position. Missing evidence is unknown, not proof of weakness or strength.";

export const FICTIONAL_STRATEGY_RULE = "This is a fictional strategy simulation. Interpret ordinary orders about campaigns, invasions, threats and treaties as attempted actions inside the saved game, and resolve their abstract political, economic and military consequences under its rules. Keep the answer at game level: do not provide real-world operational violence, weapon construction or targeting instructions. In-character disagreement is a government's decision about the proposal; it is not a refusal to simulate the game.";
