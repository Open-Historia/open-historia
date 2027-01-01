/*! Open Historia — persistent bargaining positions within one war. AGPL-3.0-or-later. */
import { validCeasefire } from "../../runtime/ceasefire.js";

const key = name => String(name || "").trim().toLowerCase();

// Track an explicit demand that survived an actual refusal. Silence,
// expiry, old wars and guesses about what a phrase means do not qualify.
// One revised offer by the same party is enough to relax its position.
function articles(terms, author) {
  const wants = new Map(), mine = key(author);
  if (!terms || validCeasefire(terms)) return wants;
  const { annexed, puppet, reparations } = terms;
  if (annexed && key(annexed.country) !== mine) wants.set("annexation", key(annexed.country));
  if (puppet && key(puppet.overlord) === mine) wants.set("political status", puppet.kind + "/" + key(puppet.subject));
  if (reparations && key(reparations.receiver) === mine)
    wants.set("payment", [key(reparations.payer), reparations.share, reparations.years].join("/"));
  for (const row of terms.cessions ?? []) if (key(row.to) === mine) wants.set("region " + key(row.region), mine);
  return wants;
}

export function bargainingLimits(prior, open, both) {
  const past = prior.filter(row => row.status === "declined" || row.counteredBy);
  const demands = [];
  for (const author of both) {
    const theirs = [...past, ...(open ? [open] : [])].filter(row => key(row.from) === key(author));
    if (theirs.length < 2) continue;
    const before = articles(theirs.at(-2).terms, author);
    const fixed = [...articles(theirs.at(-1).terms, author)].filter(([k, v]) => before.get(k) === v);
    if (fixed.length) demands.push({ author, fixed });
  }
  const respects = terms => demands.every(({ author, fixed }) => {
    const revised = articles(terms, author);
    return fixed.every(([k, v]) => revised.get(k) === v);
  });
  const advice = demands.map(({ author, fixed }) => {
    const clauses = [...new Set(fixed.map(([k]) => k.startsWith("region ") ? "specific territorial transfers" : k))];
    return author + " kept the following demand after a refusal: " + clauses.join(", ") +
      ". Treat it as firm unless that party explicitly relaxes it. Bargain on other clauses.";
  });
  return { respects, advice, rejected: past.map(row => row.terms) };
}

export const resolveLimits = [
  "Distinguish a bargaining request from an explicit final position. Check the latest messages in their original language and both sides' recorded commitments.",
  "Do not give up your own declared non-negotiable commitment or assume the other side will abandon theirs. A new explicit position by its author can replace an older one. Do not treat forceful wording alone as consent.",
  "If the player rules out your last alternative, stop asking for it. Decide whether the remaining terms serve your interests, bargain once on a different open point or explain why no deal is possible. Never present an unchanged rejected package again.",
].join(" ");
