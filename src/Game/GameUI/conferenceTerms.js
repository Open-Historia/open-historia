/*! Open Historia — the map, the articles and the industry they cover. AGPL-3.0-or-later. */
import { factoryRegions } from "../../runtime/factoryRegions.js";
import { industryProduct } from "../../runtime/industryProduct.js";
import { plantKinds, emptyPlants } from "../../runtime/factoryAtlas.js";
import { PEACE_CESSIONS_MOST } from "../../runtime/peaceTerms.js";

export function claimant(review, id) {
  return review.delegates.get(review.occupiers.get(id));
}

// The typed list, map and signed article all use the same unambiguous
// reference. Only the current occupier (or their ruler) can keep land.
export function conferenceTerms(review, choices, terms) {
  if (!review || !terms.cessions.length) return terms;
  return { ...terms, cessions: terms.cessions.map(({ region }) =>
    ({ region, to: claimant(review, choices?.known(region)?.id) || "" })) };
}

export function previewClaims(review, choices, terms) {
  if (!review) return null;
  const claims = new Map();
  if (terms.annexed) {
    if (!review.annexable) return { error: "settlement-unavailable", claims };
    for (const id of review.areas) claims.set(id, review.beneficiary);
  } else {
    for (const row of terms.cessions) {
      const area = choices?.known(row.region);
      if (!area || claims.has(area.id) || !row.to || claimant(review, area.id) !== row.to)
        return { error: "unknown-region", claims };
      claims.set(area.id, row.to);
    }
    if (claims.size === review.count) return { error: "no-territory", claims };
    if (claims.size > PEACE_CESSIONS_MOST) return { error: "conditions", claims };
  }
  return { claims, error: "" };
}

export function changeProvince(selection, row) {
  // A map click must not silently submit a half-typed place name or
  // drop text. Resolve an exact search to the same selection first.
  if (!selection || !row) return null;
  const picked = selection.invalid ? selection.picked : selection.refs;
  const query = selection.invalid ? selection.query : "";
  return { picked: picked.includes(row.ref) ? picked.filter(r => r !== row.ref) : [...picked, row.ref], query };
}

// Inverting, rather than automatically reserving a capital, lets the player
// name the land to return in one step, even with hundreds of provinces.
export function invertClaims(selection, choices) {
  const claimed = new Set(selection.refs);
  return { picked: choices.entries.filter(r => !claimed.has(r.ref)).map(r => r.ref), query: "" };
}

// Quote existing sites, including completed works, at one common rate.
// Neither occupation utilisation nor an occupier's exchange rate is the
// permanent value of a plant. No pending projects or treasury balances.
export function assetSchedule(world, review, claims) {
  const book = factoryRegions(world);
  if (!book) return null;
  const product = industryProduct(world, review.loser);
  const levels = new Map(), regions = new Map();
  for (const id of review.areas) {
    const area = book.areas.get(id);
    if (!area || area.title !== review.loser) return null;
    const name = claims.get(id) ?? review.loser;
    const valued = product ? product.area(area) : null;
    const summary = levels.get(name) ?? { name, count: 0, ...emptyPlants(), output: product ? 0 : null };
    summary.count++;
    for (const key of plantKinds) summary[key] += area[key];
    if (product) summary.output += valued;
    levels.set(name, summary);
    regions.set(id, { ...area, output: valued });
  }
  const countries = [...review.ranked, review.loser].map(name => levels.get(name)).filter(Boolean);
  return { countries, regions };
}
