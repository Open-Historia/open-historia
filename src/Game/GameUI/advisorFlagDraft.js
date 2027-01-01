/*! Open Historia — a reviewable flag proposal. AGPL-3.0-or-later. */
import { extractFencedJson } from "./advisorBlocks.js";

const string = (s, limit) => typeof s === "string" && s.trim().length <= limit && !/\p{Cc}/u.test(s) ? s.trim() : "";
const colour = value => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
const patterns = new Map([
  ["solid", [1]], ["horizontal", [2,3,4,5]], ["vertical", [2,3,4,5]], ["diagonal", [2]], ["cross", [2,3]],
]);

// Never accept code or an image address in an Advisor reply. The creator
// draws the selected primitives. A flag name refers to the game's catalogue.
export function parseFlagDraft(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(k =>
    !["country", "flagOf", "pattern", "colors", "symbol", "ink"].includes(k))) return null;
  const country = string(raw.country, 200);
  const flagOf = string(raw.flagOf, 200);
  if (!country || ("flagOf" in raw && (!flagOf || /[/:\\]/.test(flagOf)))) return null;
  const result = { country, ...(flagOf && { flagOf }) };
  if (flagOf && !["pattern", "colors", "symbol", "ink"].some(k => k in raw)) return result;
  const { pattern, colors, symbol, ink } = raw;
  if (!Array.isArray(colors) || !patterns.get(pattern)?.includes(colors.length) || !colors.every(colour)) return null;
  if (("symbol" in raw || "ink" in raw) && (!["star", "disc", "diamond"].includes(symbol) || !colour(ink))) return null;
  return { ...result, pattern, colors, ...(symbol && { symbol, ink }) };
}

export function extractFlagDraft(text, streaming) {
  let rest = text, flagDraft = null, problem = false;
  while (true) {
    const block = extractFencedJson(rest, "flagdraft", { streaming });
    if (block.rest === rest) break;
    rest = block.rest;
    if (flagDraft || block.reason || !(flagDraft = parseFlagDraft(block.json))) problem = true;
  }
  const incomplete = /(?:^|\r?\n)[ \t]{0,3}\x60{3}flagdraft[ \t]*(?:\r?\n[\s\S]*|$)/;
  if (incomplete.test(rest)) {
    rest = rest.replace(incomplete, "");
    problem = true;
  }
  return { rest, ...(streaming ? {} : problem ? { flagProblem: true } : flagDraft ? { flagDraft } : {}) };
}
