/*! Open Historia — names in a diplomatic reply. AGPL-3.0-or-later. */
import { disputesDuration } from "./ceasefireText.js";
import { validCeasefire } from "./ceasefire.js";
import { isExactCountryName } from "./countrySearch.js";
import { PUPPET_KINDS, puppetKindLabel } from "./puppets.js";
import { translateNow, uiString } from "./translator.js";
import { readPeaceVerdict, samePeaceTerms } from "./peaceTerms.js";
import { conflictsWithTerms } from "./peaceReservations.js";

const fold = value => String(value ?? "").trim().normalize("NFKC").toLowerCase();
const unambiguous = (s, names, matches) => {
  const exact = names.find(name => fold(name) === fold(s));
  if (exact) return exact;
  const found = names.filter(name => matches(s, name));
  return found.length === 1 ? found[0] : s;
};

// Only the two countries already at the table can be named. Never use
// substring search for a binding offer, or translate the text of a condition.
export function peaceReplyNames(line, speaker, player, label = translateNow) {
  const parties = [speaker, player];
  const status = (text, kind) => [puppetKindLabel(kind), label(kind), label(puppetKindLabel(kind))]
    .some(display => display && fold(text) === fold(display));
  return String(line ?? "").split(/([;|])/u).map(part => {
    const fields = part.split("~");
    const tag = fold(fields[0]).replace(/^(?:counter|offer)[\s:;,.-]+/u, "");
    if (fields.length < 2 || !["annex", "puppet", "pay", "cede"].includes(tag)) return part;
    const at = tag === "cede" ? 2 : 1;
    if (fields[at]?.trim()) fields[at] = unambiguous(fields[at], parties, isExactCountryName);
    if (tag === "puppet" && fields[2]?.trim()) fields[2] = unambiguous(fields[2], PUPPET_KINDS, status);
    return fields.join("~");
  }).join("");
}

// Preserve the political message, but never let a disputed settlement
// reappear through the private summary or ordinary chat agreements.
// This is an early check against the terms the speaker read. The live
// war, offer and authority are still checked again at the moment of signing.
export function reviewSettlement(parsed, answer, identity) {
  const { speakingAs: from, playerCountry: to, peaceBid, formalPeace } = identity;
  const hasRecord = /^[ \t]*PEACE[ \t]*:/imu.test(answer.text);
  const negotiating = formalPeace || identity.discussingPause || hasRecord;
  const result = negotiating ? { ...parsed, decision: null, treaty: "" } : { ...parsed, decision: answer.decision };
  if (!negotiating) return result;
  const unresolved = () => {
    if (!result.reply) throw new Error("Diplomatic response contained no visible diplomatic reply.");
    return { ...result, memorySummary: "", peace: "" };
  };
  if (!parsed.peace || !identity.peaceSession) return unresolved();
  const proposal = peaceReplyNames(parsed.peace, from, to);
  const verdict = readPeaceVerdict(proposal, { from, to });
  // A refusal never changes the duration. Avoid quoting the wrong terms
  // or saving them as a remembered promise when declining a timed bid.
  if (verdict?.verdict === "decline" && validCeasefire(peaceBid) && disputesDuration(peaceBid.ceasefireDays, parsed.reply)) {
    return { ...result, reply: uiString("We decline this offer."), memorySummary: "" };
  }
  const terms = verdict?.verdict === "accept" ? peaceBid : verdict?.terms;
  const unrelated = identity.discussingPause && (!validCeasefire(terms) || verdict?.verdict !== "offer");
  const unchanged = peaceBid && verdict?.terms && samePeaceTerms(peaceBid, verdict.terms);
  if (unrelated || !verdict || unchanged || (verdict.verdict === "accept" && !peaceBid) ||
      conflictsWithTerms(terms, from, parsed.reply, verdict.terms && peaceBid)) return unresolved();
  return result;
}
