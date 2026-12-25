/*! Open Historia — OpenAI reasoning compatibility, AGPL-3.0-or-later (see LICENSE). */

const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

// Some Chat Completions models accept reasoning OR function tools, but cannot
// switch reasoning off. Retrying them with "none" turns one invalid combination
// into another. The caller keeps reasoning and asks for a JSON response instead
// https://developers.openai.com/api/docs/guides/reasoning
export const isToolReasoningConflict = (message) => {
  const text = String(message ?? "");
  return /(?:function\s+(?:tools?|calling)|tool(?:_choice|\s+calls?|s)?)/i.test(text)
    && /reasoning(?:_effort|\.effort)?/i.test(text)
    && /not\s+supported|unsupported|cannot|can't|not\s+allowed|incompatible/i.test(text);
};

// Read the values the endpoint actually supports rather than guessing from a
// model id: gateways can use aliases and new models can change the enum. Only a
// rejection naming this field and its supported values may change the setting
export const supportedReasoningEfforts = (message) => {
  const text = String(message ?? "");
  if (!/reasoning_effort/i.test(text) || !/unsupported|not\s+support|does\s+not\s+support|invalid/i.test(text)) return [];
  const list = text.match(/supported\s+values(?:\s+are)?\s*[:=]?\s*([^\n.]+)/i)?.[1];
  if (!list) return [];
  return [...new Set((list.toLowerCase().match(/\b(?:none|minimal|low|medium|high|xhigh|max)\b/g) || []))];
};

export const createReasoningEffortPolicy = ({ enabled = false, customParams = {} } = {}) => {
  let effort = customParams.reasoning_effort ?? (enabled ? "medium" : undefined);
  let repaired = false;
  return {
    parameters: () => ({ ...customParams, ...(effort === undefined ? {} : { reasoning_effort: effort }) }),
    // One compatibility repair per call, even if an endpoint returns conflicting
    // lists. A retry is still the same model, prompt, deadline and cancel signal
    repair(message) {
      if (repaired || isToolReasoningConflict(message)) return false;
      const supported = supportedReasoningEfforts(message);
      const requested = String(effort ?? "").toLowerCase();
      if (!supported.length || supported.includes(requested)) return false;
      const rank = EFFORTS.indexOf(requested);
      if (rank < 0) return false;
      // Preserve the requested budget as closely as possible: none -> low when
      // thinking cannot be disabled, max -> xhigh on Chat Completions
      const below = EFFORTS.slice(0, rank).filter((value) => supported.includes(value));
      effort = below.at(-1) ?? EFFORTS.find((value) => supported.includes(value));
      repaired = true;
      return true;
    },
  };
};
