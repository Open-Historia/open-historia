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
//                      readWar) takes them as its targets
//   alliesRule         what the story is told of the player's allies nobody
//                      plays: that it writes their orders, honouring what was
//                      agreed with them, and that a lead member's line also
//                      directs its coalition's members
//
// Pure, the same on every machine, and runs in bare node.

import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { takeable } from "./taking.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const live = (war) => clean(war?.status).toLowerCase() !== "ended";

// The story orders a coalition's members follow from their lead member.
export const FOLLOWED_OPS = Object.freeze(["send", "posture", "withdraw"]);
// Of the enemy's coast, so many regions at most are a country's targets by sea.
export const SEA_TARGETS_MOST = 6;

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

// What of the enemy a country at war can go for where none of his ground lies next to its own: [{ region, foe,
// lawful, town, capital }], as readWar's targets are. Through its co-belligerents' ground (or ground it has leave
// to cross) first; failing that, his coast, nearest its own army.
//   foe          formations' worth of the enemy standing in each region (readWar's)
//   atWarWith    (region) => whether its holder is an enemy in a war (readWar's)
export const reachableTargets = (run, owner, { foe, atWarWith }) => {
  const { atlas, holders, relations } = run;
  const key = nameKey(owner);
  const found = new Map();
  const add = (region) => {
    if (found.has(region) || !atWarWith(region) || !takeable(run, owner, region)) return;
    found.set(region, { region, foe: foe[region], lawful: nameKey(holders.sovereign(region)) === key, town: run.cityRegions[region] === 1, capital: run.capitalIn(region) });
  };
  for (let region = 0; region < atlas.regions.length; region += 1) {
    const holder = holders.holder(region);
    if (!holder || nameKey(holder) === key || !relations.together(owner, holder) || !relations.mayEnter(owner, holder)) continue;
    for (const at of atlas.regions[region].links) {
      const link = atlas.links[at];
      add(link.a === region ? link.b : link.a);
    }
  }
  if (found.size > 0) return [...found.values()];
  // By sea: where it has a coast of its own to sail from, the enemy's coast nearest its army.
  let lng = 0;
  let lat = 0;
  let count = 0;
  for (const troop of run.troops) {
    if (troop.gone || troop.key !== key) continue;
    lng += troop.lng;
    lat += troop.lat;
    count += 1;
  }
  const coastal = (region) => list(atlas.regions[region].coast).length > 0;
  let ownCoast = false;
  for (let region = 0; region < atlas.regions.length && !ownCoast; region += 1) ownCoast = coastal(region) && nameKey(holders.holder(region)) === key;
  if (count === 0 || !ownCoast) return [];
  const from = [lng / count, lat / count];
  const shores = [];
  for (let region = 0; region < atlas.regions.length; region += 1) {
    if (!coastal(region) || !atWarWith(region) || !takeable(run, owner, region)) continue;
    const at = atlas.regions[region].at;
    shores.push([kmBetween(from[0], from[1], at[0], at[1], atlas.measure), region]);
  }
  shores.sort((one, other) => one[0] - other[0] || one[1] - other[1]);
  for (const [, region] of shores.slice(0, SEA_TARGETS_MOST)) add(region);
  return [...found.values()];
};

// The allies' rule of a time skip's [Forces] block: "" where the player has no ally nobody plays in a war.
//   wars      the war ledger
//   player    the game's country
//   played    the countries people play
export const alliesRule = ({ wars = [], player = "", played = [] } = {}) => {
  const people = new Set(list(played).map(nameKey));
  const me = nameKey(player);
  const allies = [];
  for (const war of list(wars)) {
    if (!live(war)) continue;
    for (const side of [list(war.sideA), list(war.sideB)]) {
      if (!side.some((name) => nameKey(name) === me)) continue;
      for (const member of side) {
        if (people.has(nameKey(member)) || nameKey(member) === me || allies.some((name) => nameKey(name) === nameKey(member))) continue;
        allies.push(clean(member));
      }
    }
  }
  if (allies.length === 0) return "";
  return `Allies of ${clean(player)} nobody plays: ${allies.join(", ")}. Each fights beside it by its own staff, wherever it stands, overseas too. Write their send, posture and withdraw lines where what was agreed with them in talks, or what their interests call for, says how they fight. A line for a war side's lead member (the first named) directs that side's members nobody plays that were given no line of their own.`;
};
