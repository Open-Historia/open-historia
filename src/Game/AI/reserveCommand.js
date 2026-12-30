/*! Open Historia — the staff's service assignments. AGPL-3.0-or-later. */
import { advanceReservePosts } from "../../runtime/reservePosts.js";
import { commanderLeads } from "./advisorAutopilot.js";
import { airOn, forcesOn, naviesOn } from "./frontsGate.js";

// Both calendars call this at publication, after concurrent handbacks.
// Only the ordinary branch switches control automated transfers.
export function postServiceReserves(world, game, from, catalog) {
  if (!world?.nuclearPolicy || !world.forces) return world;
  const led = commanderLeads(game);
  if (!Object.values(led).some(Boolean) || !forcesOn(world)) return world;
  return advanceReservePosts(world, game, { from, led, catalog, air: airOn(), navies: naviesOn() });
}
