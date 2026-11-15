/*! Open Historia — forces: ground is taken where troops that are conquering go © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so troops can go anywhere and dont inherently take territory but do
// when they are told to", and "it should be fully dynamic with how troops take
// territory with dynamic country borders" (the owner, 2026-11-14).
//
// A formation takes nothing by going somewhere. One that is conquering (its
// mode: state.js) makes its own the ground it covers, as it covers it, and it
// does so as part of its line (lines.js), not as a patch of its own:
//
//   its way      a band along the way it went today, TAKE_KM to each side at
//                full strength (less for a worn formation)
//   its line     the ground between it and each formation it is linked with,
//                as far to each side of the line between them, all the way the
//                line came today: formations advancing abreast take the whole
//                breadth of their front, and a spearhead is tied back to the
//                troops it left behind
//   the enemy    it holds no more than half way to the nearest enemy formation
//                or line, in contact or out of it: where two armies face each
//                other the border runs between them
//   never        broken, or out of supply; nor on ground of a holder its
//                country is not at war with
//
// So the border between two countries at war is wherever their lines have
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
import { linkPlace, samplesOf } from "./atlas.js";
import { CLEAR_SHARE, CONTACT_KM, FINISH_SHARE, MOP_UP_DAYS, TAKE_KM } from "./constants.js";
import { kmBetween, localKm, pointBetween } from "./globe.js";
import { enemyNearShape, hullOf } from "./lines.js";
import { nameKey } from "./parties.js";
import { networkOf } from "./supply.js";

// Whether a formation's country may take ground in a region: nobody holds it,
// or its holder is one it is at war with, or it is its own side's with ground
// an enemy has taken of it (that is taken back). Never of a region the story
// has settled on somebody it is not with: that stands for the rest of the
// period. And of a region the story is handing from one country to another,
// only by those two and whoever is with either: it is theirs to fight over
// until its date, and nobody else's to take a piece of (director.js).
export const takeable = (run, owner, region) => {
  const { holders, relations, ground } = run;
  const said = run.driven.get(region);
  if (said?.settled && !relations.together(owner, said.to)) return false;
  const holder = holders.holder(region);
  if (said && !said.settled && holder && !relations.together(said.to, holder) && !relations.together(owner, said.to) && !relations.together(owner, holder)) return false;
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

// Whether a formation takes ground today: it is conquering, on land, not broken, and has supply.
export const takes = (troop) => !troop.gone && !troop.out && troop.region >= 0 && troop.mode === "conquer" && (troop.stock > 0 || Boolean(troop.drive));

// The nearest place of its own side's ground to a place, no farther off than
// `reach`: where the border of a region its side holds may be crossed, on
// ground its side holds there. null where there is none (it is deep in the
// enemy's country: a spearhead).
const homeNear = (run, owner, lng, lat, reach) => {
  const { atlas, ground, holders, relations } = run;
  let best = null;
  let least = reach;
  for (const region of atlas.regionsNear(lng, lat, reach)) {
    if (!relations.together(owner, holders.holder(region))) continue;
    for (const at of atlas.regions[region].links) {
      const link = atlas.links[at];
      const places = link.kind === "land" && Array.isArray(link.places) && link.places.length > 0 ? link.places : [linkPlace(link, region)];
      for (const place of places) {
        const km = kmBetween(lng, lat, place[0], place[1], atlas.measure);
        if (km >= least || !relations.together(owner, ground.holderAt(place[0], place[1], region))) continue;
        least = km;
        best = place;
      }
    }
  }
  return best;
};

// The least breadth of ground that is taken at all, in kilometres.
const HOLD_LEAST_KM = 2;

// The day's taking: every formation that is conquering makes its own the
// ground it covered today, and the ground its line passed over.
export const claimGround = (run) => {
  const { atlas, ground, era, relations } = run;
  const { measure } = atlas;
  const base = TAKE_KM[era];
  const contact = CONTACT_KM[era];
  const breadthOf = (troop) => Math.max(base * 0.5, base * Math.sqrt(troop.strength / 100));
  // From where its day began (where it came ashore, if it began the day at sea).
  const startOf = (troop) => (troop.fromRegion >= 0 ? [troop.fromLng, troop.fromLat] : [troop.lng, troop.lat]);
  // A band laid for a taker over a shape (its corners going round: lines.js hullOf), so many kilometres beyond
  // it, in every region it reaches that its country may take ground in.
  const lay = (owner, corners, km) => {
    const from = corners[0];
    const to = corners[1] ?? corners[0];
    const more = corners.length > 2 ? corners.slice(2).flat() : null;
    let reach = km;
    for (const corner of corners) reach = Math.max(reach, kmBetween(from[0], from[1], corner[0], corner[1], measure) + km);
    const regions = atlas.regionsNear(from[0], from[1], reach).filter((region) => takeable(run, owner, region) && ground.reaches(region, from, to, km, more));
    if (regions.length > 0) ground.claim(owner, from, to, km, regions, more);
  };
  // What a line passed over, laid for its taker: not over the enemy (with one of his formations inside it the
  // line has not closed there), and no nearer him than half way.
  const sweep = (owner, corners, breadth) => {
    const swept = hullOf(corners, measure);
    const km = Math.min(breadth, enemyNearShape(run, owner, swept, 2 * breadth) / 2);
    if (km >= HOLD_LEAST_KM) lay(owner, swept, km);
  };

  // Each one's own way, and the ground between it and its own side's, where that is near...
  for (const troop of run.troops) {
    if (!takes(troop)) {
      troop.home = null;
      continue;
    }
    const own = breadthOf(troop);
    const start = startOf(troop);
    const here = [troop.lng, troop.lat];
    const enemy = enemyNearShape(run, troop.owner, [here], own + contact);
    // (In contact it holds half way to the enemy and no more; out of contact it keeps clear of him.)
    const km = troop.fought || troop.pinned ? Math.min(own, enemy / 2) : Math.min(own, Math.max(own * 0.5, enemy - contact / 2));
    // (Locked together with the enemy at a few kilometres, it takes nothing new: a patch too small to hold is none.)
    if (km >= HOLD_LEAST_KM) lay(troop.owner, hullOf([start, here], measure), km);
    // A front is tied to the country behind it: where the border of its own side's ground is no farther off
    // than three of a formation's breadths, the ground between is taken with its way, so that no strip of the
    // enemy's is left between a front and the border it came over.
    if (relations.together(troop.owner, ground.holderAt(here[0], here[1], troop.region))) {
      const home = homeNear(run, troop.owner, here[0], here[1], 3 * own);
      if (home) sweep(troop.owner, [start, here, home, troop.home ?? home], own);
      troop.home = home;
    } else troop.home = null;
  }

  // ...and all the ground the line between it and the next of its line passed over today: the shape between
  // where the two of them began the day and where they ended it.
  for (const link of run.links) {
    const { a, b } = link;
    const aTakes = takes(a);
    const bTakes = takes(b);
    if (!aTakes && !bTakes) continue;
    const breadth = Math.min(breadthOf(a), breadthOf(b));
    const a0 = startOf(a);
    const b0 = startOf(b);
    const a1 = [a.lng, a.lat];
    const b1 = [b.lng, b.lat];
    // Two allies conquering side by side each take their own half of what lies between them.
    if (aTakes && bTakes && a.key !== b.key) {
      const m0 = pointBetween(a0[0], a0[1], b0[0], b0[1], 0.5, measure);
      const m1 = pointBetween(a1[0], a1[1], b1[0], b1[1], 0.5, measure);
      sweep(a.owner, [a0, a1, m1, m0], breadth);
      sweep(b.owner, [m0, m1, b1, b0], breadth);
    } else sweep((aTakes ? a : b).owner, [a0, a1, b1, b0], breadth);
  }
};

// Samples of a region this many of their own spacings apart are one piece of ground.
const PIECE_NEAR = 1.8;
// A crossing counts for a piece of ground when it is no farther from it than this (and no nearer than the spacing asks).
const CROSSING_NEAR_KM = 30;

// Ground cut off. A part of a region ringed by an enemy's ground, with none of
// its own side's formations on it and no crossing into the next region that
// its side holds on both sides, is nobody's to defend and falls to the enemy
// round it: the remnant behind an advance, a strip left between a front and
// the border behind it, and ground an invader took and then left with nothing
// on it. (Not the body of a region: the largest part its holder in the records
// still has of it stands until the region itself is finished or cut off.)
const closePockets = (run) => {
  const { atlas, ground, relations, holders } = run;
  const { measure } = atlas;
  for (const region of ground.regions()) {
    // (In a region the story has spoken of, ground falls only to the one the story gives it to: director.js.)
    const driven = run.driven.get(region);
    const here = (run.byRegion.get(region) ?? []).filter((troop) => !troop.gone);
    const stamp = `${ground.version(region)}|${holders.holder(region)}|${here.map((troop) => troop.key).sort().join(",")}`;
    if (run.pocketsSeen.get(region) === stamp) continue;
    run.pocketsSeen.set(region, stamp);
    const places = samplesOf(atlas, region);
    const count = places.length / 2;
    if (count < 2) continue;
    const record = atlas.regions[region];
    const spacing = Math.sqrt(record.areaKm2 / count);
    // Which samples lie beside which: worked out once a region and kept with the map.
    if (!record.beside) {
      const reach = PIECE_NEAR * spacing;
      record.beside = Array.from({ length: count }, () => []);
      for (let one = 0; one < count; one += 1) {
        for (let other = one + 1; other < count; other += 1) {
          const [x, y] = localKm(places[other * 2], places[other * 2 + 1], places[one * 2], places[one * 2 + 1], measure);
          if (x * x + y * y > reach * reach) continue;
          record.beside[one].push(other);
          record.beside[other].push(one);
        }
      }
    }
    const baseKey = nameKey(holders.holder(region));
    // First what an invader took and left with nothing on it, which goes back to the region's holder; then,
    // of the ground as that leaves it, the remnants of the holder's own.
    for (const remnants of [false, true]) {
      // (Who holds each of its places: as the ground has them measured, which is again only where it has changed.)
      const names = ground.namesOf(region);
      if (!names) break;
      const keys = names.map((name) => nameKey(name));
      // The pieces: samples of one holder that lie beside one another.
      const piece = new Int32Array(count).fill(-1);
      const pieces = [];
      for (let at = 0; at < count; at += 1) {
        if (piece[at] >= 0) continue;
        const members = [at];
        piece[at] = pieces.length;
        for (let turn = 0; turn < members.length; turn += 1) {
          for (const next of record.beside[members[turn]]) {
            if (piece[next] >= 0 || keys[next] !== keys[at]) continue;
            piece[next] = pieces.length;
            members.push(next);
          }
        }
        pieces.push(members);
      }
      if (pieces.length < 2) break;
      // The body of the region: the largest piece its holder in the records has of it. That is never a pocket
      // by this rule (a region as a whole falls by the rules of settleGround: finished, or cut off from its country).
      let body = -1;
      for (let index = 0; index < pieces.length; index += 1) {
        if (keys[pieces[index][0]] === baseKey && (body < 0 || pieces[index].length > pieces[body].length)) body = index;
      }
      const nearestSample = (lng, lat) => {
        let best = -1;
        let least = Infinity;
        for (let at = 0; at < count; at += 1) {
          const [x, y] = localKm(places[at * 2], places[at * 2 + 1], lng, lat, measure);
          const far = x * x + y * y;
          if (far < least) {
            least = far;
            best = at;
          }
        }
        return { at: best, km: Math.sqrt(least) };
      };
      for (let index = 0; index < pieces.length; index += 1) {
        const members = pieces[index];
        const holder = names[members[0]];
        if (!holder || index === body || (keys[members[0]] === baseKey) !== remnants) continue;
        // Who lies round it: all of them its enemies, or it is not ringed.
        const round = new Map();
        let ringed = true;
        for (const at of members) {
          for (const next of record.beside[at]) {
            if (piece[next] === index) continue;
            if (!names[next] || !relations.hostile(holder, names[next])) ringed = false;
            const entry = round.get(keys[next]) ?? { owner: names[next], count: 0 };
            entry.count += 1;
            round.set(keys[next], entry);
          }
        }
        if (!ringed || round.size === 0) continue;
        // Held by a formation of its side standing on it...
        if (here.some((troop) => relations.together(troop.owner, holder) && piece[nearestSample(troop.lng, troop.lat).at] === index)) continue;
        // ...or joined to the next region over a crossing its side holds on both sides.
        let joined = false;
        for (const at of record.links) {
          const link = atlas.links[at];
          const other = link.a === region ? link.b : link.a;
          const crossings = link.kind === "land" && Array.isArray(link.places) && link.places.length > 0 ? link.places : [linkPlace(link, region)];
          for (const place of crossings) {
            if (!relations.together(holder, ground.holderAt(place[0], place[1], region))) continue;
            const across = link.kind === "land" ? place : linkPlace(link, other);
            if (!relations.together(holder, ground.holderAt(across[0], across[1], other))) continue;
            const near = nearestSample(place[0], place[1]);
            if (piece[near.at] === index && near.km <= Math.max(PIECE_NEAR * spacing, CROSSING_NEAR_KM)) joined = true;
            if (joined) break;
          }
          if (joined) break;
        }
        if (joined) continue;
        const to = [...round.values()].sort((one, other) => other.count - one.count || (nameKey(one.owner) < nameKey(other.owner) ? -1 : 1))[0].owner;
        if (!takeable(run, to, region) || (driven && !relations.together(to, driven.to))) continue;
        // It falls as one shape where that takes in nothing else: the smallest shape round its places, and a
        // little beyond them. Where something else lies inside that shape, place by place.
        const spots = members.map((at) => [places[at * 2], places[at * 2 + 1]]);
        const hull = hullOf(spots, measure);
        const from = hull[0];
        const upTo = hull[1] ?? hull[0];
        const more = hull.length > 2 ? hull.slice(2).flat() : null;
        const beyond = 0.9 * spacing;
        let clean = more === null || more.length <= 60;
        for (let at = 0; clean && at < count; at += 1) {
          if (piece[at] === index || relations.together(to, names[at])) continue;
          if (ground.offShape(region, from, upTo, more, places[at * 2], places[at * 2 + 1]) <= beyond) clean = false;
        }
        if (clean) ground.claim(to, from, upTo, beyond, [region], more);
        else {
          const laid = [];
          for (const spot of spots) {
            if (laid.some((other) => kmBetween(spot[0], spot[1], other[0], other[1], measure) < 0.7 * spacing)) continue;
            laid.push(spot);
            ground.claim(to, spot, spot, 1.2 * spacing, [region]);
          }
        }
        run.say({ k: "pocket", region: record.id, name: record.name, from: holder, to });
      }
    }
  }
};

// The evening's reckoning of the ground: regions finished, cleared and fallen,
// pockets closed, towns taken, stretches of line lost.
export const settleGround = (run) => {
  const { atlas, holders, relations, ground } = run;
  const standingIn = (region, wanted) => (run.byRegion.get(region) ?? []).filter((troop) => !troop.gone && !troop.out && wanted(troop.owner));

  // The regions with ground taken on them: finished, or cleared.
  for (const region of ground.regions()) {
    // A region the story has spoken of changes hands on its date and not before (director.js). Until then,
    // where the one it is to go to has all but the last of it and nobody of the enemy's stands in it, the rest
    // of its ground falls to him as the rest of any region does: only the records wait for the date.
    const said = run.driven.get(region);
    if (said) {
      if (said.settled) continue;
      const theirs = ground.shareOf(region, (name) => Boolean(name) && relations.together(said.to, name));
      if (theirs >= FINISH_SHARE && theirs < 1 && standingIn(region, (owner) => relations.hostile(said.to, owner)).length === 0) {
        const record = atlas.regions[region];
        ground.claim(said.to, record.at, record.at, 3 * record.spanKm, [region]);
      }
      continue;
    }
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
    if (!holder || !relations.atWar(holder) || run.driven.has(region)) {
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

  closePockets(run);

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
