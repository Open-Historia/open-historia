/*! Open Historia — rights to operate plants and resource districts. AGPL-3.0-or-later. */
import { nameKey } from "./forces/parties.js";
import { landShares } from "./dividedRegions.js";
import { heldByTreaty } from "./peaceBorders.js";

// An occupier can use only a part until title passes. The holder of an
// agreed share in a treaty keeps the entire output of that share.
export const occupationRate = .35;
export function industrialControl(world) {
  const holder = id => world.groupAreas?.[id] || world.regionOwnershipOverrides?.[id];
  const titleOf = id => world.regionSovereigntyOverrides?.[id] || world.regionOwnershipOverrides?.[id];
  const parts = landShares(world, holder);
  const agreed = parts.size ? heldByTreaty(world) : null;
  const legal = (id, name, title = titleOf(id)) => nameKey(name) === nameKey(title) ||
    Boolean(parts.has(id) && !world.regionSovereigntyOverrides?.[id] && agreed?.(title, name));
  return { holder, titleOf, parts, legal };
}
