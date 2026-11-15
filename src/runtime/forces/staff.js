/*! Open Historia — forces: the staff of a country nobody plays © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Nothing in the forces engine lines troops up by itself. The player deploys
// his own by hand in the war room. A country nobody plays has a staff, which
// does for it what a player does: it looks at its war every few days and
// gives its own formations the same orders a player could (state.js), and
// they have to march to where they are sent like anybody's.
//
// What it does, in this order, each time it looks:
//
//   calls up       at war, it calls up all it has left to call (muster.js)
//   clears         enemy formations standing on its own ground are attacked
//   defends        each region of its own with the enemy next to it is given
//                  formations to hold it, by how much of the enemy is near,
//                  standing a little back from the border, digging in
//   attacks        with what is left, less a reserve kept at home, it takes
//                  the enemy's regions next to its own: its own lawful ground
//                  first, then where the enemy is thinnest, and only where it
//                  can mass the odds that break a defence (STAFF_ATTACK_ODDS):
//                  a few blows it can win, not a push everywhere
//
// It leaves alone whatever is in the middle of a fight or of an attack already
// ordered: an order is carried through or stopped by the engine, not second
// guessed every five days. In peace it does nothing: an army stays in its towns.
//
// `postureOf(owner)` lets the story lean on it: "defend" (no attacks),
// "attack" (as above), or "all-out" (no reserve, lower odds).
//
// Pure, the same on every machine, and runs in bare node.

import { STAFF_ALL_OUT_ODDS, STAFF_ATTACK_ODDS, STAFF_EVERY_DAYS, STAFF_HOLDS_AGAINST, STAFF_RESERVE } from "./constants.js";
import { kmBetween, pointBetween } from "./globe.js";
import { shareOut } from "./muster.js";
import { nameKey } from "./parties.js";
import { CLEAR_SHARE } from "./constants.js";
import { takeable } from "./taking.js";
import { takePlace } from "./tasks.js";

// How far back from the border, toward the middle of its region, a defence stands (a share of the way).
const STAND_BACK = 0.35;

const review = (run, owner, posture) => {
  const { atlas, holders, relations } = run;
  const key = nameKey(owner);
  const count = atlas.regions.length;
  // Where the enemy is, in formations' worth of strength, and its own formations.
  const foe = new Float64Array(count);
  const own = [];
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0) continue;
    if (troop.key === key) own.push(troop);
    else if (!troop.out && relations.hostile(owner, troop.owner)) foe[troop.region] += troop.strength / 100;
  }
  if (own.length === 0) return;
  if (run.reserveOf(owner) > 0) run.callUp(owner, run.reserveOf(owner));

  const mine = (region) => nameKey(holders.holder(region)) === key;
  const enemys = (region) => {
    const holder = holders.holder(region);
    return Boolean(holder) && (relations.hostile(owner, holder) || relations.hostile(owner, holders.land(region)));
  };
  const intruded = [];
  const threatened = [];
  const targets = new Map();
  for (let region = 0; region < count; region += 1) {
    if (!mine(region)) continue;
    if (foe[region] > 0) intruded.push({ region, foe: foe[region] });
    // Ground the enemy has taken of its own region is to be taken back, before anything of his.
    if (run.ground.has(region) && run.ground.shareOf(region, (name) => Boolean(name) && relations.hostile(owner, name)) > CLEAR_SHARE) {
      targets.set(region, { region, foe: foe[region], lawful: true, town: run.cityRegions[region] === 1, capital: run.capitalIn(region) });
    }
    let near = 0;
    let towards = null;
    let most = -1;
    for (const at of atlas.regions[region].links) {
      const link = atlas.links[at];
      const other = link.a === region ? link.b : link.a;
      if (!enemys(other)) continue;
      near += foe[other];
      if (foe[other] > most) {
        most = foe[other];
        towards = link.a === region ? link.from : link.to;
      }
      if (takeable(run, owner, other) && !targets.has(other)) {
        targets.set(other, { region: other, foe: foe[other], lawful: nameKey(holders.sovereign(other)) === key, town: run.cityRegions[other] === 1, capital: run.capitalIn(other) });
      }
    }
    if (towards) {
      const inside = atlas.regions[region].at;
      threatened.push({ region, threat: near, place: pointBetween(towards[0], towards[1], inside[0], inside[1], STAND_BACK, atlas.measure) });
    }
  }

  // Free to be given something new: not broken, not fixed in place, not in a fight, and not on an attack already ordered.
  const live = new Map(run.orders.filter((order) => order.state === "standing" || order.state === "under-way").map((order) => [order.id, order]));
  const free = own.filter((troop) => {
    if (troop.out || troop.kind === "garrison" || troop.fought) return false;
    const order = live.get(troop.orderId);
    return !order || (order.by === "staff" && (order.kind === "hold" || order.kind === "dig"));
  });
  const take = (place, wanted) => {
    const picked = [];
    while (picked.length < wanted && free.length > 0) {
      let best = 0;
      let least = Infinity;
      for (let at = 0; at < free.length; at += 1) {
        const km = kmBetween(free[at].lng, free[at].lat, place[0], place[1], atlas.measure);
        if (km < least) {
          least = km;
          best = at;
        }
      }
      picked.push(free.splice(best, 1)[0]);
    }
    return picked;
  };
  const ids = (troops) => troops.map((troop) => troop.id);

  for (const { region, foe: there } of intruded.sort((one, other) => other.foe - one.foe || one.region - other.region)) {
    const picked = take(atlas.regions[region].at, Math.max(2, Math.ceil(there * STAFF_ALL_OUT_ODDS)));
    if (picked.length > 0) run.give({ owner, by: "staff", kind: "attack", units: ids(picked), regions: [atlas.regions[region].id] });
  }

  const allOut = posture === "all-out";
  const reserve = allOut ? 0 : Math.floor(own.length * STAFF_RESERVE);
  // The defence: by how much of the enemy is near each region, and never fewer than one where he is at the border.
  threatened.sort((one, other) => other.threat - one.threat || one.region - other.region);
  const wantedIn = threatened.map((entry) => Math.max(1, Math.ceil(entry.threat / STAFF_HOLDS_AGAINST)));
  const wantedAll = wantedIn.reduce((sum, value) => sum + value, 0);
  const forDefence = Math.max(0, Math.min(wantedAll, free.length - (posture === "defend" ? 0 : Math.floor(free.length / 3))));
  // (Too few for every region's want: shared out by the wants, the most threatened first.)
  const shares = wantedAll > forDefence ? shareOut(forDefence, wantedIn) : wantedIn;
  threatened.forEach((entry, at) => {
    if (!(shares[at] > 0)) return;
    const picked = take(entry.place, shares[at]);
    if (picked.length > 0) run.give({ owner, by: "staff", kind: "dig", units: ids(picked), to: entry.place });
  });

  if (posture === "defend") return;
  const odds = allOut ? STAFF_ALL_OUT_ODDS : STAFF_ATTACK_ODDS;
  const ranked = [...targets.values()].sort((one, other) => (other.lawful ? 1 : 0) - (one.lawful ? 1 : 0) || one.foe - other.foe || (other.capital ? 1 : 0) - (one.capital ? 1 : 0) || (other.town ? 1 : 0) - (one.town ? 1 : 0) || one.region - other.region);
  let spare = free.length - reserve;
  for (const target of ranked) {
    if (spare < 2) break;
    const wanted = Math.max(2, Math.ceil(target.foe * odds));
    if (wanted > spare) continue;
    const picked = take(takePlace(run, target.region), wanted);
    if (picked.length === 0) break;
    spare -= picked.length;
    run.give({ owner, by: "staff", kind: "take", units: ids(picked), regions: [atlas.regions[target.region].id] });
  }
};

// The staffs of every country nobody plays, as a run's `staff`: (run, day) => void.
//   players     the names of the countries (and groups) that players command: those are left alone
//   every       how many days between a staff's looks at its war
//   postureOf   (owner) => "defend" | "attack" | "all-out"
export const createStaff = ({ players = [], every = STAFF_EVERY_DAYS, postureOf = null } = {}) => {
  const played = new Set((Array.isArray(players) ? players : []).map(nameKey));
  const last = new Map();
  let seen = null;
  return (run, day) => {
    // A war begun, joined or ended is looked at the same day by everybody.
    const changed = seen !== run.relations;
    seen = run.relations;
    const owners = new Map();
    for (const troop of run.troops) if (!troop.gone && !played.has(troop.key) && !owners.has(troop.key)) owners.set(troop.key, troop.owner);
    for (const key of [...owners.keys()].sort()) {
      const owner = owners.get(key);
      if (!run.relations.atWar(owner)) continue;
      if (!changed && last.has(key) && day - last.get(key) < every) continue;
      last.set(key, day);
      review(run, owner, typeof postureOf === "function" ? postureOf(owner) : "attack");
    }
  };
};
