/*! Open Historia — forces: a coalition fights as one, wherever its members stand © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The old engine seated a coalition on one side of a battlefield, and its
// lead member's orders moved the members nobody played that had none of their
// own (fronts/orders.js takesOrder). The forces engine has no sides to sit at,
// and a member was its own staff only: one with no border with the enemy saw
// nothing of his to take and stood at home while its allies fought. Here:
//
//   followersOf        the members of a war's side that its lead member's
//                      word directs: those nobody plays that were told nothing
//                      of their own in the period. A story order to the lead
//                      member (send, posture, withdraw) is carried out by each
//                      of them too (Game/AI/forcesTurn.js)
//   reachableTargets   what of the enemy a country at war can go for where
//                      none of his ground is next to its own: his regions next
//                      to the ground of its co-belligerents it may cross (its
//                      allies' ground, or one that has given it leave), and,
//                      failing those, his regions on the coast, nearest its own
//                      army first, which its formations reach by sea
//                      (sealanes.js). Its staff's reading of its war (staff.js
//                      readWar) takes them as its targets: worked out with it
//                      in the engine's core (planner.rs reachable_targets)
//   LEAD_MEMBER_RULE   what the story is told, beside the players' allies
//                      nobody plays (Game/AI/forcesApply.js forcesLiveBlock):
//                      that a lead member's line also directs its coalition's
//                      members
//
// Pure, the same on every machine, and runs in bare node.

import { nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const live = (war) => clean(war?.status).toLowerCase() !== "ended";

// The story orders a coalition's members follow from their lead member.
export const FOLLOWED_OPS = Object.freeze(["send", "posture", "withdraw"]);

// The members a country's word directs, as the lead member (the first named) of a side of a war still fought: the
// others of that side nobody plays, and none told anything of their own (`own`, their names as compared).
//   played   the names of the countries people play, as compared
export const followersOf = (wars, country, { played = new Set(), own = new Set() } = {}) => {
  const key = nameKey(country);
  const found = [];
  const seen = new Set([key]);
  for (const war of list(wars)) {
    if (!live(war)) continue;
    for (const side of [list(war.sideA), list(war.sideB)]) {
      if (nameKey(side[0]) !== key) continue;
      for (const member of side.slice(1)) {
        const other = nameKey(member);
        if (!other || seen.has(other) || played.has(other) || own.has(other)) continue;
        seen.add(other);
        found.push(clean(member));
      }
    }
  }
  return found;
};

// What the story is told of a lead member's line, beside the player's allies nobody plays in a time skip's [Forces]
// block (Game/AI/forcesApply.js forcesLiveBlock): it directs its coalition's members (followersOf).
export const LEAD_MEMBER_RULE = "A send, posture or withdraw line for a war side's lead member (the first named) directs that side's members nobody plays that were given no line of their own.";
