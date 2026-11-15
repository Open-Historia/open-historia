/*! Open Historia — forces: ground is taken where troops ordered to take it go © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so troops can go anywhere and dont inherently take territory but do
// when they are told to", and "it should be fully dynamic with how troops take
// territory with dynamic country borders" (the owner, 2026-11-14).
//
// A formation that only moves takes nothing, wherever it goes. One ordered to
// TAKE ground (tasks.js) makes its own the ground it covers, as it covers it:
//
//   advancing   a band along the way it went today, TAKE_KM to each side at
//               full strength (less for a worn formation), and wider toward
//               the next formation taking beside it, so that two advancing
//               abreast leave no strip between them
//   standing    a patch round it that grows a little each day, to a limit:
//               a formation holds only so much by itself
//   in contact  fighting, or halted by the enemy, it holds only the ground
//               it stands on and the way it came to it: no more than half way
//               to the enemy it faces
//   never       broken, or out of supply; nor on ground of a holder its
//               country is not at war with
//
// So the border between two countries at war is wherever their troops have
// pushed it, and it moves a day at a time (ground.js keeps it).
//
// What follows from the ground, each evening:
//
//   a town      is taken the day the ground it stands on is: told then, and
//               not when its region is finished
//   a line      a stretch of a fortified line on ground its enemy holds
//               stands no longer
//   a region    is handed over in the world's records when its taker holds
//               FINISH_SHARE of it and nobody of the enemy's stands in it (the
//               rest of it falls), or when it is cut off from its holder's
//               country with none of its troops in it for MOP_UP_DAYS
//   cleared     ground an enemy took of a region is forgotten once he is
//               driven off it
//
// Who a region goes to in the records: its lawful owner where that country
// fights beside the taker (a liberation); else the taker. A group holds an
// area without owning the land (runtime/groups.js), and a country that takes
// ground from a group on a third country's land, with which it is not at war,
// takes it into its own force's area and annexes nothing ("it should create
// another group there that takes the area from the group without actually
// annexing the territory", the owner, 2026-11-09).
//
// Pure, and runs in bare node.

import { forceGroupName } from "../groups.js";
import { CLEAR_SHARE, CONTACT_KM, FINISH_SHARE, MOP_UP_DAYS, SWEEP_BY_KIND, SWEEP_KM2, TAKE_KM, TAKE_SPREAD_MOST_KM, TAKE_WIDEN } from "./constants.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { networkOf } from "./supply.js";

const PI = 3.141592653589793;

// Whether a formation's country may take ground in a region: nobody holds it,
// or its holder is one it is at war with, or it is its own side's with ground
// an enemy has taken of it (that is taken back).
export const takeable = (run, owner, region) => {
  const { holders, relations, ground } = run;
  const holder = holders.holder(region);
  if (!holder) return true;
  if (relations.hostile(owner, holder) || relations.hostile(owner, holders.land(region))) return true;
  return relations.together(owner, holder) && ground.has(region) && ground.shareOf(region, (name) => relations.hostile(owner, name)) > 0;
};
// Whether a region is wholly its own side's: held by it in the records, with nothing of it taken by an enemy.
export const whollyOurs = (run, owner, region) => {
  const { holders, relations, ground } = run;
  const holder = holders.holder(region);
  if (!holder || !relations.together(owner, holder)) return false;
  return !ground.has(region) || !(ground.shareOf(region, (name) => relations.hostile(owner, name)) > 0);
};

// Who a region goes to when `taker` has taken it.
const captorOf = (run, taker, region) => {
  const { holders, relations } = run;
  const lawful = holders.sovereign(region);
  if (lawful && nameKey(lawful) !== nameKey(taker) && !holders.isGroup(taker) && relations.together(taker, lawful) && !relations.together(lawful, holders.holder(region))) return lawful;
  return taker;
};

// A region is handed over in the world's records. Tells the run each change as
// the game applies them (a `control` of the land, a `groupTake` or
// `groupRelease` of an area), and lets the region's bands go: all of it is its
// new holder's.
//   how   "taken" (its taker held nearly all of it) or "fell" (it was cut off and empty)
const changeHands = (run, region, taker, by, how) => {
  const { atlas, holders, relations, ground } = run;
  const id = atlas.regions[region].id;
  const group = holders.group(region);
  const land = holders.land(region);
  const captor = captorOf(run, taker, region);
  const againstGroup = Boolean(group) && relations.hostile(taker, group);
  const againstLand = Boolean(land) && relations.hostile(taker, land);
  const flip = { day: run.day, date: run.dateOf(run.day), regionId: id, name: atlas.regions[region].name, towns: run.townsOf(region), capital: run.capitalIn(region), by, how };
  const before = holders.holder(region);
  if (holders.isGroup(captor)) {
    // A group takes an area: never one of a group it is not at war with.
    if (group && !againstGroup) return false;
    run.flips.push({ ...flip, kind: "groupTake", from: group || land, to: captor });
    holders.setGroup(region, captor);
  } else if (againstGroup && !againstLand && land && nameKey(land) !== nameKey(captor)) {
    // From a group, on the land of a country it is not at war with: into its own force's area.
    const force = forceGroupName(captor, land);
    if (!holders.isGroup(force)) {
      holders.found(force);
      run.founded.push({ name: force, owner: captor, land });
    }
    run.flips.push({ ...flip, kind: "groupTake", from: group, to: force, owner: captor, land });
    holders.setGroup(region, force);
  } else {
    if (group && (againstGroup || !relations.together(captor, group))) {
      run.flips.push({ ...flip, kind: "groupRelease", from: group, to: captor });
      holders.setGroup(region, "");
    }
    if (nameKey(land) !== nameKey(captor)) {
      run.flips.push({ ...flip, kind: "control", from: land, to: captor });
      holders.setLand(region, captor);
    }
  }
  const after = holders.holder(region);
  if (nameKey(after) === nameKey(before)) return false;
  ground.drop(region);
  ground.touch(region);
  // Its new holder lays its own line through it from nothing, and the lines of the one who lost it are cut.
  run.level[region] = 0;
  run.networksStale = true;
  run.cutOff.delete(region);
  run.say({ k: how, region: id, name: atlas.regions[region].name, from: before, to: after, by: taker, towns: run.townsOf(region) });
  return true;
};

// The day's taking: every formation ordered to take ground makes its own what it covered today.
export const claimGround = (run) => {
  const { atlas, relations, ground, era } = run;
  const takers = run.troops.filter((troop) => !troop.gone && !troop.out && troop.region >= 0 && troop.task.kind === "take" && troop.stock > 0);
  const base = TAKE_KM[era];
  const most = TAKE_SPREAD_MOST_KM[era];
  for (const troop of takers) {
    const own = Math.max(base * 0.5, base * Math.sqrt(troop.strength / 100));
    // Standing, the patch it has taken grows by a day's work; on the move it is the band's own breadth again.
    const engaged = troop.fought || troop.pinned;
    if (engaged || troop.moved > 2) troop.spread = own;
    else troop.spread = Math.min(most, Math.sqrt(Math.max(troop.spread, own) * Math.max(troop.spread, own) + (SWEEP_KM2[era] * (SWEEP_BY_KIND[troop.kind] ?? 1) * (troop.strength / 100) * troop.speed) / PI));
    let km = troop.spread;
    // Wider toward the next of its side taking beside it.
    let beside = Infinity;
    for (const other of takers) {
      if (other === troop || !relations.together(troop.owner, other.owner)) continue;
      const far = kmBetween(troop.lng, troop.lat, other.lng, other.lat, atlas.measure);
      if (far < beside) beside = far;
    }
    if (!engaged && beside < 2 * base * TAKE_WIDEN) km = Math.max(km, Math.min(base * TAKE_WIDEN, beside / 2 + 1));
    // Not under an enemy formation that stands its ground near by.
    let enemy = Infinity;
    for (const region of atlas.regionsNear(troop.lng, troop.lat, km + CONTACT_KM[era])) {
      for (const other of run.byRegion.get(region) ?? []) {
        if (other.gone || other.out || !relations.hostile(troop.owner, other.owner)) continue;
        const far = kmBetween(troop.lng, troop.lat, other.lng, other.lat, atlas.measure);
        if (far < enemy) enemy = far;
      }
    }
    // (In contact it holds half way to the enemy and no more; out of contact it keeps clear of him.)
    km = engaged ? Math.min(km, Math.max(1, enemy / 2)) : Math.min(km, Math.max(own * 0.5, enemy - CONTACT_KM[era] / 2));
    // From where the day began (where it came ashore, if it began the day at sea) to where it is.
    const from = troop.fromRegion >= 0 ? [troop.fromLng, troop.fromLat] : [troop.lng, troop.lat];
    const to = [troop.lng, troop.lat];
    const named = troop.task.regions;
    const reach = kmBetween(from[0], from[1], to[0], to[1], atlas.measure) / 2 + km;
    const middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
    const regions = atlas.regionsNear(middle[0], middle[1], reach).filter((region) => (!named || named.has(region))
      && takeable(run, troop.owner, region)
      && (region === troop.region || region === troop.fromRegion || ground.reaches(region, from, to, km)));
    if (regions.length > 0) ground.claim(troop.owner, from, to, km, regions);
  }
};

// The evening's reckoning of the ground: towns taken, stretches of line lost,
// regions finished, cleared and fallen.
export const settleGround = (run) => {
  const { atlas, holders, relations, ground } = run;
  const standingIn = (region, wanted) => (run.byRegion.get(region) ?? []).filter((troop) => !troop.gone && !troop.out && wanted(troop.owner));

  // The regions with ground taken on them: finished, or cleared.
  for (const region of ground.regions()) {
    const holder = holders.holder(region);
    const shares = [...ground.sharesOf(region).values()].filter((entry) => entry.owner && (!holder || relations.hostile(entry.owner, holder) || relations.hostile(entry.owner, holders.land(region))));
    shares.sort((one, other) => other.share - one.share || (nameKey(one.owner) < nameKey(other.owner) ? -1 : 1));
    const taker = shares[0];
    if (taker) {
      // With those of its side: allies taking the same region take it together.
      const theirs = ground.shareOf(region, (name) => Boolean(name) && relations.together(taker.owner, name));
      if (theirs >= FINISH_SHARE && standingIn(region, (owner) => relations.hostile(taker.owner, owner)).length === 0) {
        changeHands(run, region, taker.owner, standingIn(region, (owner) => relations.together(taker.owner, owner)).map((troop) => troop.id), "taken");
        continue;
      }
    }
    // Nobody at war with its holder has more than a trace of it, or stands in it: what was taken of it is forgotten.
    const taken = shares.reduce((sum, entry) => sum + entry.share, 0);
    if (holder && taken <= CLEAR_SHARE && standingIn(region, (owner) => relations.hostile(owner, holder)).length === 0) ground.drop(region);
  }

  // The regions cut off from their holder's country, with none of its troops in them: they fall.
  for (let region = 0; region < atlas.regions.length; region += 1) {
    const holder = holders.holder(region);
    if (!holder || !relations.atWar(holder)) {
      if (run.cutOff.size > 0) run.cutOff.delete(region);
      continue;
    }
    if (networkOf(run, holder).far[region] < Infinity || standingIn(region, (owner) => relations.together(holder, owner)).length > 0) {
      run.cutOff.delete(region);
      continue;
    }
    // To whoever of its enemies has most of it, else the enemy with the longest border on it.
    let to = "";
    let most = 0;
    for (const entry of ground.sharesOf(region).values()) {
      if (entry.owner && relations.hostile(entry.owner, holder) && entry.share > most) {
        most = entry.share;
        to = entry.owner;
      }
    }
    if (!to) {
      for (const at of atlas.regions[region].links) {
        const link = atlas.links[at];
        const place = link.a === region ? link.to : link.from;
        const other = link.a === region ? link.b : link.a;
        const beyond = ground.holderAt(place[0], place[1], other);
        const border = link.km > 0 ? link.km : 1;
        if (beyond && relations.hostile(beyond, holder) && border > most) {
          most = border;
          to = beyond;
        }
      }
    }
    if (!to) {
      run.cutOff.delete(region);
      continue;
    }
    const days = (run.cutOff.get(region) ?? 0) + 1;
    if (days < MOP_UP_DAYS) run.cutOff.set(region, days);
    else changeHands(run, region, to, [], "fell");
  }

  const changed = ground.changed();
  if (changed.length === 0) return;
  // The towns on ground that changed: one whose ground an enemy of its holder now holds is taken.
  for (const region of changed) {
    for (const town of run.townsIn(region)) {
      const holder = ground.holderAt(town.lng, town.lat, region);
      const before = town.holder;
      if (nameKey(holder) === nameKey(before)) continue;
      town.holder = holder;
      if (!holder || !before || !relations.hostile(holder, before)) continue;
      run.captures.push({ day: run.day, date: run.dateOf(run.day), town: town.name, capital: town.capital, regionId: atlas.regions[region].id, name: atlas.regions[region].name, from: before, to: holder });
      run.say({ k: "town", town: town.name, capital: town.capital, region: atlas.regions[region].id, from: before, to: holder });
    }
  }
  // A fortified line's stretches on ground its enemy now holds stand no longer.
  const moved = new Set(changed);
  for (const line of run.lines) {
    for (let stretch = 0; stretch < line.count; stretch += 1) {
      if (line.open[stretch]) continue;
      const place = run.stretchPlace(line, stretch);
      const region = run.stretchRegion(line, stretch);
      if (!moved.has(region)) continue;
      const holder = ground.holderAt(place[0], place[1], region);
      if (!holder || !relations.hostile(holder, line.owner)) continue;
      line.open[stretch] = 1;
      line.worn[stretch] = 1;
      run.say({ k: "line-lost", line: line.id, name: line.name, owner: line.owner, stretch, to: holder });
    }
  }
};
