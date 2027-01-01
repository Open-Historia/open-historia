/*! Open Historia — factory access on the live map. AGPL-3.0-or-later. */
import { forcesOn, airOn, naviesOn } from "../AI/frontsGate.js";
import { constructionHosts } from "../../runtime/factoryMandates.js";
import { factoryRegions } from "../../runtime/factoryRegions.js";
import { getForcesView } from "../Map/forcesView.js";
import { harboursHeldBy } from "../../runtime/forces/naval.js";

export function factoryAccess(world, owner, view = getForcesView()) {
  const enabled = !!world && !!owner && forcesOn(world);
  const navy = enabled && naviesOn();
  const air = enabled && airOn();
  if (!navy || !view?.atlas) return { enabled, air, navy, port: false, waiting: navy, hostPorts: [] };
  const { atlas } = view;
  const holder = region => {
    const id = atlas.regions[region].id;
    return world.groupAreas?.[id] || world.regionOwnershipOverrides?.[id] || view.landOf(id);
  };
  const port = country => harboursHeldBy({ atlas, holders: { holder } }, country).length > 0;
  const hosts = constructionHosts(factoryRegions(world), owner);
  return { enabled, air, navy, port: port(owner), ...(hosts.length && { hostPorts: hosts.filter(port) }) };
}
