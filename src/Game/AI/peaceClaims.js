/*! Open Historia — claims a government can put to the other signatory. AGPL-3.0-or-later. */
import { battlefieldHeldClaimants } from "../../runtime/fronts/heldRegions.js";
import { warPolityKey as key, warSideOf } from "../../runtime/warRecord.js";
import { readPeaceVerdict, samePeaceTerms, termsOfLetter, withMoreTerms } from "../../runtime/peaceTerms.js";
import { cessionMap } from "./cessionMap.js";
import { peaceImpacts, peaceProjection } from "./warAndPeace.js";

const safe = id => typeof id === "string" && id.length <= 120 && id.trim() === id && !!id &&
  !/[;|~\p{Cc}\p{Cf}\u2028\u2029]/u.test(id);

export function hasClaim(world, from) {
  return Object.values(world?.regionClaimants ?? {}).some(names =>
    Array.isArray(names) && names.some(name => key(name) === key(from)));
}

// Match named claims to the lawful owner and to the actual picker after
// settling the border. An occupied region alone is not a recorded claim.
export function claimOffers(world, regions, war, from, to) {
  if (!regions.length || !safe(from) || !safe(to) || !warSideOf(war, from) ||
      !warSideOf(war, to) || warSideOf(war, from) === warSideOf(war, to) || !hasClaim(world, from)) return [];
  const owners = world.regionOwnershipOverrides ?? {}, titles = world.regionSovereigntyOverrides ?? {};
  const claimants = world.regionClaimants;
  const settled = new Set(world.settledRegionClaims ?? []);
  const held = battlefieldHeldClaimants({ battlefields: world.battlefields, owners, sovereigns: titles, claimants });
  const sought = Object.keys(claimants).filter(id => {
    const names = held.get(id) ?? claimants[id];
    if (!safe(id) || settled.has(id) || !Array.isArray(names) || !names.some(name => key(name) === key(from))) return false;
    const controller = key(world.groupAreas?.[id] || owners[id]);
    return [key(to), key(from)].includes(controller) && key(titles[id] || owners[id]) === key(to);
  }).sort();
  if (!sought.length) return [];
  const options = [];
  for (const territory of ["as held", "restored"]) {
    const available = cessionMap(world, regions, [from, to], peaceImpacts(world, war, territory))(to);
    for (const id of sought.slice(0, 12)) {
      if (available?.resolve(id)?.id !== id) continue;
      const terms = { territory, cessions: [{ region: id, to: from }] };
      const moreTerms = "cede~" + id + "~" + from;
      const record = territory + "; " + moreTerms;
      const wire = { territory, moreTerms };
      const parsed = readPeaceVerdict("offer " + record, { from, to });
      if (!parsed || !samePeaceTerms(parsed.terms, terms) ||
          !samePeaceTerms(withMoreTerms(termsOfLetter(wire), { from, to }), terms)) continue;
      const impact = peaceProjection(world, war, { from, to, regions, terms, details: true });
      if (impact?.error) continue;
      options.push({ terms, record, wire });
      if (options.length >= 6) break;
    }
    if (options.length >= 6) break;
  }
  return options;
}

export function claimGuidance(offers, whose) {
  if (!offers.length) return "";
  const records = [...new Set(offers.map(option => option.wire.moreTerms))];
  return "Recorded claims of " + whose + " on the other signatory's land (region IDs, no transfer agreed): " +
    records.join(", ") + ". A claim is a negotiating interest, not consent. Use a named cession only if it changes the proposed border.";
}
