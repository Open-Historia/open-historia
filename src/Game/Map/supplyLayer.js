/*! Open Historia — the same producing districts in the overlay, the ranking and the player's ledger. AGPL-3.0-or-later. */
import { districtSupply, regionalOutput } from "../../runtime/supplyDistricts.js";
import { industrialInk } from "./industrialMap.js";

export const supplyPalette = {
  inland: "#526370", trace: "#226876", small: "#299f98", medium: "#81ca93", large: "#f3ca69",
};

export const bands = ["inland", "trace", "small", "medium", "large"];
export function bandLabels(language) {
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  const decimal = n => number.format(n);
  return [decimal(0), "<" + decimal(.01) + "%", decimal(.01) + "–" + decimal(.1) + "%",
    decimal(.1) + "–" + decimal(1) + "%", "≥" + decimal(1) + "%"];
}
const tone = part => part >= .01 ? "large" : part >= .001 ? "medium" : part >= .0001 ? "small" : part > 0 ? "trace" : "inland";

export function producingRegions(world, markets) {
  const regions = new Map();
  if (!districtSupply(world, markets, regions)) return [];
  return [...regions.values()].map(({ title, ...row }) => ({
    ...row, sovereign: title, country: row.owner, usable: row.allocations.reduce((n, p) => n + p.used, 0),
  }));
}

export function productionLayer(regions, key, country) {
  const ranked = regions.map(site => {
    const gross = regionalOutput(site.id, key);
    const held = site.allocations.reduce((n, a) => a.country === country ? n + a.used : n, 0);
    return { ...site, gross, annual: gross * site.usable, domestic: gross * held };
  }).sort((a, b) => b.annual - a.annual);
  const total = ranked.reduce((sum, r) => sum + r.annual, 0);
  const leaders = new Map(), peaks = new Map();
  for (const row of ranked) {
    row.status = tone(total ? row.annual / total : 0);
    for (const part of row.allocations) {
      const flow = row.gross * part.used;
      if (flow > (peaks.get(part.country) || 0)) {
        peaks.set(part.country, flow);
        leaders.set(part.country, row);
      }
    }
  }
  return { ranked, total, leaders, largest: leaders.get(country), byId: new Map(ranked.map(r => [r.id, r])) };
}

// Reuse the grouped fill expression during pointer movement. The outline
// alone marks the selected region, so it never changes the scale colour.
export function supplyInk(ranked) {
  const grouped = industrialInk(ranked, "", "", supplyPalette);
  return (selected, hover) => {
    const overlay = industrialInk([], selected, hover, supplyPalette);
    return { ...grouped, line: overlay.line, fill: { ...grouped.fill, "fill-opacity": overlay.fill["fill-opacity"] } };
  };
}
