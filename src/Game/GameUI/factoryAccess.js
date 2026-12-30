/*! Open Historia — factory access on the live map. AGPL-3.0-or-later. */
import { forcesOn, airOn, naviesOn } from "../AI/frontsGate.js";
import { getForcesView } from "../Map/forcesView.js";
import { harboursHeldBy } from "../../runtime/forces/naval.js";

export function factoryAccess(world, owner, view = getForcesView()) {
  const enabled = !!world && !!owner && forcesOn(world);
  const navy = enabled && naviesOn();
  const air = enabled && airOn();
  if (!navy || !view?.atlas) return { enabled, air, navy, port: false, waiting: navy };
  const { atlas } = view;
  const holder = region => {
    const id = atlas.regions[region].id;
    return world.groupAreas?.[id] || world.regionOwnershipOverrides?.[id] || view.landOf(id);
  };
  return { enabled, air, navy, port: harboursHeldBy({ atlas, holders: { holder } }, owner).length > 0 };
}
