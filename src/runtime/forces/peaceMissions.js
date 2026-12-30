/*! Open Historia — forces: orders in the air and at sea when a war ends © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

import { compareGameDates } from "../gameDates.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";
import { nameKey } from "./parties.js";

const AIR = new Set(["strike", "interdict", "supply", "support", "ships", "hunt"]);
const SEA = new Set(["attack", "hunt", "blockade", "bombard", "transport"]);

// A named enemy is more specific than the place a ship was sent to look for it.
// For a landing it is the beach that matters, not the port of embarkation.
const aimedAtPeace = (run, owner, order, former) => {
  if (!former.size) return false;
  const settled = (name) => {
    const date = former.get(nameKey(name));
    if (date === undefined) return false;
    // Older staffs could renew a blockade in response to a stale attack.
    // With no enemy left, this isn't a new order from a player or the story.
    if (order.by === "staff" && !run.warRelations.atWar(owner)) return true;
    return !date || !order.issued || compareGameDates(order.issued, date) <= 0;
  };
  if (order.against) return settled(order.against);
  const place = order.to;
  const region = order.landing ? run.atlas.indexOf.get(order.landing) : place && run.atlas.regionAt(...place);
  if (!(region >= 0)) return false;
  const holders = [run.holders.holder(region), run.holders.land(region)];
  if (place && !order.landing) holders.push(run.ground.holderAt(...place, region));
  // The old enemy may have title to land now occupied by an enemy still at war.
  if (holders.some((name) => run.warRelations.hostile(owner, name))) return false;
  if (holders.some(settled) || settled(run.holders.sovereign(region))) return true;
  // A treaty can transfer both control and title. A pre-treaty strike
  // aimed at what is now entirely home territory has no enemy left.
  return order.kind === "strike" && !run.warRelations.atWar(owner) &&
    holders.every(name => nameKey(name) === nameKey(owner)) &&
    nameKey(run.holders.sovereign(region)) === nameKey(owner) &&
    [...former.keys()].some(settled);
};

// Called before the joint staff looks and before any flying or sailing. As on
// land, an empty date means the war has just ended. When resuming an old save
// later orders stand, as do patrols, escorts, and ships already heading home.
export const retirePeaceMissions = (run, ended) => {
  for (const wing of run.wings) {
    const order = wing.mission;
    if (wing.gone || (!order?.clearance && (order?.state !== "standing" || !AIR.has(order.kind)))) continue;
    if (!aimedAtPeace(run, wing.owner, order, ended(wing.owner))) continue;
    order.state = "stopped";
    order.reason = ORDER_REASON_TEXTS.warOver;
  }
  for (const ship of run.fleets) {
    const order = ship.order;
    if (ship.gone || (order?.state !== "standing" && order?.state !== "under-way") || !SEA.has(order.kind)) continue;
    if (!aimedAtPeace(run, ship.owner, order, ended(ship.owner))) continue;
    order.state = "stopped";
    order.reason = ORDER_REASON_TEXTS.warOver;
    ship.course = null;
    ship.courseGoal = null;
    // sailFleets turns a laden ship back. Even if there is no friendly port,
    // landCargo must never put the troops ashore to take the old objective.
    if (order.kind === "transport") delete order.sailed;
  }
};
