/*! Open Historia — forces: the admiralty of a country nobody plays © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A country nobody plays orders its own fleets, as its staff orders its troops (staff.js): every few days of a war,
// and the morning a war it is in begins, joins or ends. It reads the war at sea as it stands, and gives each fleet the
// one thing that serves it best:
//
//   escort        troops of its own at sea, and transports carrying them, are covered first: its escorts (or its
//                 battleline, where it has no escorts) keep with them. "escort invasions"
//   the battle    its battleline seeks out the enemy's fleets where it is no weaker than they are, all of them
//                 together (ATTACK_ODDS); weaker, it lies in its own waters and keeps them (a fleet in being). The
//                 water it holds there is the sea lane its armies overseas are supplied by. "protect sea lanes"
//   blockade      where it outweighs the enemy at sea by BLOCKADE_ODDS, what is left of its battleline and escorts
//                 closes the coast of the enemy with the most coast it can reach; its submarines raid that enemy's
//                 shipping whatever the odds (a blockade of their own). "blockade enemies"
//   home waters   escorts with nothing to cover hunt the enemy's troops at sea where there are any (sailing by
//                 themselves or in his laden transports), else his submarines (they are at their best against
//                 them), else patrol off its own coast
//   transports    lie in port until somebody sends them (the story, a player, a landing: naval.js landTroops)
//
// An order the story or a player gave a fleet is theirs: the admiralty leaves it alone while it stands. A fleet's
// order is changed only where the admiralty would give it another: the same order is not given again.
//
// Pure, the same on every machine, and runs in bare node.

import { STAFF_EVERY_DAYS } from "./constants.js";
import { kmBetween } from "./globe.js";
import { harboursHeldBy, homePortOf, offshoreOf, orderFleets } from "./naval.js";
import { nameKey } from "./parties.js";

// The odds its whole battleline wants to go after the enemy's fleets, and those it wants to blockade him.
export const ATTACK_ODDS = 0.9;
export const BLOCKADE_ODDS = 1.3;
const LIVE = new Set(["standing", "under-way"]);

const sameOrder = (order, given) => Boolean(order) && LIVE.has(order.state) && order.kind === given.kind && nameKey(order.against ?? "") === nameKey(given.against ?? "")
  && (given.kind !== "escort" || (order.cover ?? []).join("|") === (given.cover ?? []).join("|"));

// The day's orders of every country nobody plays that is at war and has fleets. Returns how many orders it gave.
//   players   the names of the countries people play, as compared (nameKey)
export const admiralty = (run, { played = new Set() } = {}) => {
  // (Every STAFF_EVERY_DAYS, and the morning the wars change.)
  const wars = run.relations;
  const due = run.day % STAFF_EVERY_DAYS === 0 || run.admiraltyRead !== wars;
  run.admiraltyRead = wars;
  if (!due) return 0;
  const owners = new Map();
  for (const ship of run.fleets) {
    if (ship.gone || played.has(ship.key)) continue;
    (owners.get(ship.key) ?? owners.set(ship.key, []).get(ship.key)).push(ship);
  }
  let given = 0;
  for (const key of [...owners.keys()].sort()) {
    const mine = owners.get(key);
    const owner = mine[0].owner;
    const foeKeys = new Set(run.relations.foesOf(owner).map(nameKey));
    if (foeKeys.size === 0) continue;
    const foes = namesOf(run, foeKeys);
    // (Its own to order: those no story or player has sent somewhere that still stands.)
    const free = mine.filter((ship) => !(ship.order && LIVE.has(ship.order.state) && (ship.order.by === "story" || ship.order.by === "player")));
    const give = (ships, order) => {
      const fresh = ships.filter((ship) => !sameOrder(ship.order, order));
      if (fresh.length === 0) return;
      given += orderFleets(run, owner, fresh.map((ship) => ship.id), { ...order, by: "staff" }).length;
    };
    const strength = (ships) => ships.reduce((sum, ship) => sum + (ship.fig.armed ? ship.strength * ship.quality * ship.attack : 0), 0);
    const enemyFleets = run.fleets.filter((ship) => !ship.gone && foeKeys.has(ship.key));
    const ours = strength(mine);
    const theirs = strength(enemyFleets);
    const home = homePortOf(run, owner, null);
    // What is to be covered: its troops at sea, and its transports under way with troops aboard.
    const cover = [];
    for (const troop of run.troops) if (!troop.gone && troop.key === key && troop.region < 0 && !troop.aboard) cover.push(troop.id);
    for (const ship of mine) if (ship.cargo.length > 0) cover.push(ship.id);
    cover.sort();
    // (By role, the staff's hint: its hidden raiders, its screen, and the rest of its warships its battle line.)
    const subs = free.filter((ship) => ship.fig.armed && ship.fig.hidden);
    const escorts = free.filter((ship) => ship.fig.armed && !ship.fig.hidden && ship.fig.role === "escort");
    const line = free.filter((ship) => ship.fig.armed && !ship.fig.hidden && ship.fig.role !== "escort" && !(ship.fig.lift > 0));
    let screen = [];
    if (cover.length > 0) {
      screen = escorts.length > 0 ? escorts.slice(0, Math.max(1, Math.ceil(escorts.length / 2))) : line.slice(0, 1);
      give(screen, { kind: "escort", cover });
    }
    const spare = (ships) => ships.filter((ship) => !screen.includes(ship));
    // The enemy it can reach with the most coast: whom it blockades.
    const target = blockadeTarget(run, owner, foes, home);
    // (Sent after the enemy's warships nearest its own waters: from there it goes for whichever of them is nearest.)
    const prey = nearestOf(run, enemyFleets.filter((ship) => ship.fig.armed || ship.state !== "in-port"), home ?? [mine[0].lng, mine[0].lat]);
    if (prey && ours >= ATTACK_ODDS * theirs) give(spare(line), { kind: "attack", to: [prey.lng, prey.lat] });
    else if (target && ours >= BLOCKADE_ODDS * theirs) give(spare(line), { kind: "blockade", against: target });
    else if (home) give(spare(line), { kind: "patrol", to: home });
    if (target) give(subs, { kind: "blockade", against: target });
    const rest = spare(escorts);
    // (The enemy's troops at sea: those sailing by themselves, and his transports laden with them.)
    const convoys = [
      ...run.troops.filter((troop) => !troop.gone && foeKeys.has(troop.key) && troop.region < 0 && !troop.aboard && !troop.flight),
      ...enemyFleets.filter((ship) => ship.cargo.length > 0),
    ];
    const convoy = nearestOf(run, convoys, home ?? [mine[0].lng, mine[0].lat]);
    const hunted = nearestOf(run, enemyFleets.filter((ship) => ship.fig.hidden), home ?? [mine[0].lng, mine[0].lat]);
    if (convoy) give(rest, { kind: "hunt", to: [convoy.lng, convoy.lat] });
    else if (hunted) give(rest, { kind: "attack", to: [hunted.lng, hunted.lat] });
    else if (target && ours >= BLOCKADE_ODDS * theirs) give(rest, { kind: "blockade", against: target });
    else if (home) give(rest, { kind: "patrol", to: home });
    for (const ship of free) {
      if (!ship.fig.armed && ship.cargo.length === 0 && !(ship.order && LIVE.has(ship.order.state))) give([ship], { kind: "port" });
    }
  }
  return given;
};

// The names of those known by their keys (as the wars write them, else as the records hold their ground).
const namesOf = (run, keys) => {
  const found = new Map();
  for (const war of Array.isArray(run.wars) ? run.wars : []) {
    for (const name of [...(war?.sideA ?? []), ...(war?.sideB ?? [])]) if (keys.has(nameKey(name)) && !found.has(nameKey(name))) found.set(nameKey(name), String(name).trim());
  }
  for (let region = 0; region < run.atlas.regions.length && found.size < keys.size; region += 1) {
    const holder = run.holders.holder(region);
    if (holder && keys.has(nameKey(holder)) && !found.has(nameKey(holder))) found.set(nameKey(holder), holder);
  }
  return [...found.values()].sort();
};

const nearestOf = (run, ships, at) => {
  let best = null;
  let least = Infinity;
  for (const ship of ships) {
    const km = kmBetween(ship.lng, ship.lat, at[0], at[1], run.atlas.measure);
    if (km < least || (km === least && best && ship.id < best.id)) {
      least = km;
      best = ship;
    }
  }
  return best;
};

// Of a country's enemies, the one whose coast it can reach that has the most of it: the one its blockade hurts most.
const blockadeTarget = (run, owner, foes, home) => {
  let best = "";
  let most = 0;
  for (const foe of [...foes].sort()) {
    const held = harboursHeldBy(run, foe);
    if (held.length <= most) continue;
    // (Only a coast its fleets can sail to: the nearest of it to its own port, by sea.)
    if (home) {
      let near = held[0];
      let least = Infinity;
      for (const harbour of held) {
        const km = kmBetween(harbour.lng, harbour.lat, home[0], home[1], run.atlas.measure);
        if (km < least) {
          least = km;
          near = harbour;
        }
      }
      if (!run.courseKnown(home, offshoreOf(run.atlas, near))) continue;
    }
    best = foe;
    most = held.length;
  }
  return best;
};
