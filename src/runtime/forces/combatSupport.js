/*! Open Historia — local reserves in a land battle. AGPL-3.0-or-later. */
import { CONTACT_KM, FRONTAGE } from "./constants.js";
import { kmBetween } from "./globe.js";

// The fighting line keeps its normal frontage. Troops immediately behind
// it can sustain that line, with diminishing returns. No bonus from a
// large army elsewhere, a force across a strait, or a stack without supply.
// Read only the day's land index: the combat core has loaned out its rows.
export function localSupport(run, troop) {
  // A landing contingent still drawing supply over the beach has no
  // established land reserve. The normal landing and naval rules apply.
  if (troop.out || troop.beach || troop.region < 0 || !troop.feed || !troop.stock || troop.cornered) return 1;
  const { atlas, byRegion, relations } = run;
  const enemies = relations.enemiesOf(troop.owner);
  if (!enemies.length) return 1;
  const reach = 2 * CONTACT_KM[run.era];
  let ours = 0, theirs = 0, count = 0, opponents = 0;
  const add = region => {
    for (const other of byRegion.get(region) ?? []) {
      if (other.gone || other.out || other.beach || other.cornered || !(other.feed > 0) || !(other.stock > 0) ||
          other.mode === "ease" || other.task?.kind === "back" || other.flight) continue;
      const friend = other.key === troop.key;
      if (!friend && !enemies.includes(other.key)) continue;
      const km = kmBetween(troop.lng, troop.lat, other.lng, other.lat, atlas.measure);
      if (km > reach) continue;
      const range = km / reach;
      const strength = other.strength / 100 * Math.min(1, other.feed) * (1 - 0.6 * other.tired)
        * Math.min(1.25, other.quality) * (1 - 0.5 * range * range);
      if (friend) {
        count++;
        ours += strength;
      } else {
        opponents++;
        theirs += strength;
      }
    }
  };
  add(troop.region);
  for (const at of atlas.regions[troop.region].links) {
    const link = atlas.links[at];
    if (link.kind === "land") add(link.a === troop.region ? link.b : link.a);
  }
  // A single defender already faces all the attackers its frontage
  // permits. Reserves count only where there is another fight to cover.
  if (opponents < 2 || count <= FRONTAGE || ours <= Math.max(FRONTAGE, theirs)) return 1;
  return 1 + 0.9 * (ours - Math.max(FRONTAGE, theirs)) / (ours + 2 * theirs + 1);
}
