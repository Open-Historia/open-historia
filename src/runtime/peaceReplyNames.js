/*! Open Historia — names in a diplomatic reply. AGPL-3.0-or-later. */
import { getPrimedScenarioRegionCatalog } from "./assets.js";
import { disputesDuration } from "./ceasefireText.js";
import { validCeasefire } from "./ceasefire.js";
import { isExactCountryName } from "./countrySearch.js";
import { PUPPET_KINDS, puppetKindLabel } from "./puppets.js";
import { translateNow, uiString } from "./translator.js";
import { readPeaceVerdict, samePeaceTerms } from "./peaceTerms.js";
import { getStoredLanguage } from "./i18n.js";
import { regionAliases, regionNames, regionReferenceIndex } from "./regionLabels.js";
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

// A two-way exchange is particularly easy to describe backwards. When
// the letter repeats the list, use exactly the same local wording as the
// proposal card. Leave a political explanation alone when it stands on
// its own. This can only present an offer, never sign one.
function repeatsBorder(cessions, message, catalog) {
  if (!message || new Set(cessions.map(row => fold(row.to))).size > 1) return true;
  const text = fold(message);
  const index = regionReferenceIndex(catalog);
  const language = getStoredLanguage();
  return cessions.some(({ region }) => {
    const row = index?.get(region);
    const names = row ? regionAliases(regionNames(row.id, row.name, { language })) : [];
    return [region, ...names].some(name => name && text.includes(fold(name)));
  });
}

// Preserve the political message, but never let a disputed settlement
// reappear through the private summary or ordinary chat agreements.
// This is an early check against the terms the speaker read. The live
// war, offer and authority are still checked again at the moment of signing.
export function reviewSettlement(parsed, answer, identity, wording) {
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
  // Do not turn a circular counter into yet another card or a fictitious
  // signature. The player's proposal stays open for a meaningful reply.
  if (peaceBid && verdict?.verdict === "counter" &&
      identity.declinedTerms?.some(terms => samePeaceTerms(terms, verdict.terms))) {
    return { ...unresolved(), reply: uiString("No formal answer yet") };
  }
  const catalog = getPrimedScenarioRegionCatalog();
  if (unrelated || !verdict || unchanged || (verdict.verdict === "accept" && !peaceBid) ||
      conflictsWithTerms(terms, from, parsed.reply, verdict.terms && peaceBid, catalog)) return unresolved();
  if (wording && verdict.terms?.cessions?.length && repeatsBorder(verdict.terms.cessions, parsed.reply, catalog)) {
    const key = peaceBid ? "We propose different terms: {{terms}}." : "We propose peace on these terms: {{terms}}.";
    const reply = uiString(key, { terms: wording(verdict.terms, uiString).join("; ") });
    // The next exchange reads the actual offer and keeps the previous
    // thread memory. Don't promote a second account of the same exchange.
    return { ...result, reply, memorySummary: "" };
  }
  return result;
}
