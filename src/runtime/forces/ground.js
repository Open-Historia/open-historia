/*! Open Historia — forces: ground changes hands only when it is taken © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// In the old engine every troop painted the cells it stood on, a region
// changed hands "in name" when six tenths of its cells were painted and "on
// the map" when all were, and an event said a city had been taken on the first
// of those days while the map showed it days or weeks later. Who held what had
// eight answers.
//
// Here ground is the map's own regions and a region has one holder. It
// changes hands in one way only:
//
//   formations ordered to TAKE it (tasks.js) stand in it;
//   nobody of the enemy's stands in it against them any longer;
//   and they have had the time it takes to make it theirs: its area against
//   what they can sweep in a day (SWEEP_KM2 each, by kind and strength), a
//   day at the least. A big empty region takes a few formations a long while.
//
// Then it is theirs, on that day, for the map, the events, the generals, the
// supply and every rule alike. Troops that merely pass through take nothing.
// An occupation nobody presses any longer lapses.
//
// Who it goes to: its lawful owner where that country fights beside the taker
// (a liberation); else the taker. A group holds an area without owning the
// land, as it always did (runtime/groups.js), and a country that takes ground
// from a group on a third country's land, with which it is not at war, takes
// it into its own force's area and annexes nothing ("it should create another
// group there that takes the area from the group without actually annexing
// the territory", the owner, 2026-11-09).
//
// Pure, and runs in bare node.

import { forceGroupName } from "../groups.js";
import { SWEEP_BY_KIND, SWEEP_KM2, TAKE_DAYS_LEAST, TAKE_LAPSE_PER_DAY } from "./constants.js";
import { nameKey } from "./parties.js";

// Who a region goes to when `taker` has taken it.
const captorOf = (run, taker, region) => {
  const { holders, relations } = run;
  const lawful = holders.sovereign(region);
  if (lawful && nameKey(lawful) !== nameKey(taker) && !holders.isGroup(taker) && relations.together(taker, lawful) && !relations.together(lawful, holders.holder(region))) return lawful;
  return taker;
};

// A region changes hands. Tells the run each change as the game applies them
// (a `control` of the land, a `groupTake` or `groupRelease` of an area).
const changeHands = (run, region, taker, by) => {
  const { atlas, holders, relations } = run;
  const id = atlas.regions[region].id;
  const group = holders.group(region);
  const land = holders.land(region);
  const captor = captorOf(run, taker, region);
  const againstGroup = Boolean(group) && relations.hostile(taker, group);
  const againstLand = Boolean(land) && relations.hostile(taker, land);
  const flip = { day: run.day, date: run.dateOf(run.day), regionId: id, name: atlas.regions[region].name, towns: run.townsOf(region), capital: run.capitalIn(region), by };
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
  // Its new holder lays its own line through it from nothing, and the lines of the one who lost it are cut.
  run.level[region] = 0;
  run.networksStale = true;
  run.taking.delete(region);
  // A fortified line's stretches on ground its enemy now holds stand no longer.
  for (const line of run.lines) {
    if (!relations.hostile(after, line.owner)) continue;
    for (let stretch = 0; stretch < line.count; stretch += 1) {
      if (line.open[stretch]) continue;
      const place = run.stretchPlace(line, stretch);
      if (atlas.regionAt(place[0], place[1]) !== region) continue;
      line.open[stretch] = 1;
      line.worn[stretch] = 1;
    }
  }
  run.say({ k: "taken", region: id, name: atlas.regions[region].name, from: before, to: after, by: taker, towns: run.townsOf(region) });
  return true;
};

// The day's occupying.
export const occupy = (run) => {
  const { atlas, relations, era } = run;
  // What each country's formations, told to take the region they stand in, sweep of it today.
  const sweeps = new Map();
  for (const troop of run.troops) {
    if (troop.gone || troop.out || troop.task.kind !== "take" || troop.region !== troop.task.region || troop.fought || troop.stock <= 0) continue;
    let byOwner = sweeps.get(troop.region);
    if (!byOwner) {
      byOwner = new Map();
      sweeps.set(troop.region, byOwner);
    }
    const entry = byOwner.get(troop.key) ?? { owner: troop.owner, km2: 0, ids: [] };
    entry.km2 += SWEEP_KM2[era] * (SWEEP_BY_KIND[troop.kind] ?? 1) * (troop.strength / 100) * troop.speed;
    entry.ids.push(troop.id);
    byOwner.set(troop.key, entry);
  }
  for (const region of [...sweeps.keys()].sort((a, b) => a - b)) {
    // The one that sweeps most presses the occupation (two that are not enemies of each other do not dispute it).
    const takers = [...sweeps.get(region).values()].sort((one, other) => other.km2 - one.km2 || (one.owner < other.owner ? -1 : 1));
    const taker = takers[0];
    // Not while one of its enemies still stands in the region.
    const held = (run.byRegion.get(region) ?? []).some((other) => !other.gone && !other.out && relations.hostile(taker.owner, other.owner));
    if (held) continue;
    let progress = run.taking.get(region);
    if (!progress || nameKey(progress.by) !== nameKey(taker.owner)) {
      progress = { by: taker.owner, share: 0, pressed: run.day };
      run.taking.set(region, progress);
    }
    progress.pressed = run.day;
    progress.share += Math.min(1 / TAKE_DAYS_LEAST, taker.km2 / Math.max(1, atlas.regions[region].areaKm2));
    if (progress.share >= 1) changeHands(run, region, taker.owner, taker.ids);
  }
  // An occupation nobody pressed today slips back.
  for (const [region, progress] of [...run.taking]) {
    if (progress.pressed === run.day) continue;
    progress.share -= TAKE_LAPSE_PER_DAY;
    if (!(progress.share > 0)) run.taking.delete(region);
  }
};
