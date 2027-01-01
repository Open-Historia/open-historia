/*! Open Historia — the same control map at both ends of a negotiation. AGPL-3.0-or-later. */
import { getPrimedScenarioRegionCatalog } from "../../runtime/assets.js";
import { regionBaseOwner } from "../../runtime/ownerNames.js";
import { filterToRenderedRegions, isStockRegionId } from "../../runtime/renderedRegions.js";
import { statsSeedOwner } from "../../runtime/nativeStatsTerritoryIdentity.js";
import { claimOffers } from "./peaceClaims.js";
import { peaceStakes } from "./peaceStakes.js";
import { groundReader, regionHoldingsFromWorld } from "./warAndPeace.js";

const clean = value => String(value ?? "").replace(/\s+/gu, " ").trim();

// A stock map may record only the regions that changed hands. One captured
// region in a sparse override table is not evidence that the whole country fell.
// Use the active map's base owners when available, without changing the save.
export function peaceOwners(world, regions) {
  const owners = world?.regionOwnershipOverrides ?? {};
  let ownership = owners;
  for (const region of regions) {
    const id = clean(region?.id);
    if (!id || Object.hasOwn(ownership, id)) continue;
    if (ownership === owners) ownership = { ...owners };
    ownership[id] = statsSeedOwner(region, clean(region.owner) || regionBaseOwner(region));
  }
  return ownership;
}

export const peaceContext = (world, { held = null, catalog = getPrimedScenarioRegionCatalog() } = {}) => {
  const regions = filterToRenderedRegions(catalog, world);
  const owners = world?.regionOwnershipOverrides;
  const ownership = peaceOwners(world, regions);
  const map = ownership === owners ? world : { ...world, regionOwnershipOverrides: ownership };
  const holdings = held ?? regionHoldingsFromWorld(map);
  // A stock map with only overrides can also be marked custom on import.
  const complete = regions.length > 0 || (holdings.complete === true
    && (held != null || !!world?.builtInMap || Object.keys(ownership).some((id) => !isStockRegionId(id))));
  return { complete, read: groundReader(map, holdings),
    claims: (war, from, to) => complete ? claimOffers(map, regions, war, from, to) : [],
    appraise: (war, speaker, player) => complete ? peaceStakes(map, war, regions, speaker, player) : null };
};
