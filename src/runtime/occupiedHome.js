/*! Open Historia — occupied home regions in Modern Day. AGPL-3.0-or-later. */
import { heldByTreaty } from "./peaceBorders.js";
import { landShares } from "./dividedRegions.js";
import { nameKey, relationsOf } from "./forces/parties.js";

// The same region ledger used for settlements. Count a divided region by
// its actual shares, including before its main holder changes. A legal
// transfer supersedes the old division. Each home region has equal weight
// since scenarios do not provide a population census for each piece.
export function occupationShares(world, enemies = null) {
  const title = world.regionSovereigntyOverrides ?? {};
  const records = world.regionOwnershipOverrides ?? {};
  const parts = landShares(world, id => records[id]);
  const agreed = !enemies && parts.size ? heldByTreaty(world) : null;
  const home = new Map(), lost = new Map();
  for (const [region, holder] of Object.entries(records)) {
    const owner = title[region] || holder;
    if (!owner || (enemies && !enemies.atWar(owner))) continue;
    const key = nameKey(owner);
    home.set(key, (home.get(key) ?? 0) + 1);
    const split = parts.get(region);
    // When each side kept its ground, a lawful share is not lost output.
    const foreign = name => enemies ? enemies.hostile(owner, name) : nameKey(name) !== key &&
      !(split && !title[region] && agreed?.(owner, name));
    const occupied = split ? split.reduce((sum, p) => sum + (foreign(p.name) ? p.share : 0), 0)
      : Number(foreign(holder));
    if (occupied > 0) lost.set(key, (lost.get(key) ?? 0) + occupied);
  }
  return new Map([...lost].map(([key, count]) => [key, Math.min(1, count / home.get(key))]));
}

// Recruitment follows access at the opening of a mobilisation period.
// The population sheet, army size and troops in the field do not change.
// At peace, on older maps or without a territory ledger keep the scenario's
// original manpower rule. A partner's presence does not cut off recruitment.
export function recruitmentAccess(world) {
  if (world?.builtInMap !== "modern-day-world-2026-10-v1" || !world?.wars?.length ||
      world.startingStatBaselines || world.customStatGrowthRules?.length || !world.regionOwnershipOverrides) return null;
  let losses;
  return owner => {
    losses ??= occupationShares(world, relationsOf({ wars: world.wars }));
    return 1 - (losses.get(nameKey(owner)) ?? 0);
  };
}
