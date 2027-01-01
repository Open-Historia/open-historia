/*! Open Historia — coming home to a defensive front. AGPL-3.0-or-later (see LICENSE). */
import { acrossLink, findRoute } from "./atlas.js";
import { TERRAIN_BARRED_LEVEL } from "./constants.js";
import { nameKey } from "./parties.js";

// A formation stranded abroad can reach a home front across land held by
// the country it is already in. A strait, third country or island breaks
// the connection. Visit each foreign component only once per preview.
export const returnGroups = ({ atlas, holders }, component, groups) => {
  const found = new Map();
  return start => {
    if (found.has(start)) return found.get(start);
    const host = nameKey(holders.holder(start));
    const seen = new Set([start]);
    const reachable = new Set();
    for (const here of seen) {
      found.set(here, reachable);
      for (const id of atlas.regions[here].links) {
        const link = atlas.links[id];
        if (link.kind !== "land") continue;
        const next = acrossLink(link, here);
        if (groups.has(component[next])) reachable.add(component[next]);
        else if (nameKey(holders.holder(next)) === host) seen.add(next);
      }
    }
    return reachable;
  };
};

// The signed order stays a hold with no right of passage. For a day that
// begins on the far side, give only that division a checked withdrawal
// route. On reaching home its regular defensive assignment resumes.
export const returnToFront = run => {
  const { atlas, holders, ground, relations } = run;
  for (const { order } of run.placing) {
    if (order.by !== "player" || order.kind !== "hold" || !order.slots || order.trespass ||
        (order.shape !== "border" && order.shape !== "line")) continue;
    for (const troop of order.troops) {
      if (troop.out || troop.region < 0 || !order.slots[troop.id] || troop.task.kind !== "stand" ||
          !troop.task.goal || troop.task.then || (troop.mode !== "defend" && troop.mode !== "station")) continue;
      const owner = troop.key;
      const host = nameKey(holders.holder(troop.region));
      if (!host || host === owner || relations.hostile(troop.owner, host)) continue;
      const [lng, lat] = order.slots[troop.id];
      const region = atlas.regionAt(lng, lat);
      if (region < 0 || nameKey(ground.holderAt(lng, lat, region)) !== owner) continue;
      const enter = index => {
        if (run.barred ? run.barred[index] === 1 : run.terrain?.[index] >= TERRAIN_BARRED_LEVEL) return false;
        const country = nameKey(holders.holder(index));
        return country === owner || country === host;
      };
      const path = findRoute(atlas, troop, { lng, lat, region }, { straits: false, enter });
      if (!path || path.regions.some(i => i < 0 || !enter(i))) {
        // Never fall back to a general-purpose route through a third party.
        troop.route = null;
        troop.task = { ...troop.task, goal: null };
        continue;
      }
      troop.route = path;
      troop.leg = 0;
      troop.routeGoal = [lng, lat];
      // Only a precomputed, single-goal withdrawal can traverse the host's
      // interior. No waypoint or continuation can inherit the exception.
      troop.task = { ...troop.task, kind: "back", goal: troop.routeGoal, leaving: host, trespass: true };
    }
  }
};
