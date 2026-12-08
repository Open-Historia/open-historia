/*! Open Historia — forces: a day's marching © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A formation with somewhere to go goes there along the way overland
// (atlas.js findRoute), as far as a day takes it:
//
//   how fast       by rail along its own side's laid supply line where there
//                  is no enemy about; on the march elsewhere on friendly
//                  ground; at an advance's pace on ground the enemy holds or
//                  with the enemy near. Slower over hard ground, tired, or
//                  short of supply; not forward at all onto the enemy's
//                  ground with no supply left
//   where it may   onto its own ground, its partners', an enemy's, and that of
//                  any country that has given it leave. Onto anybody else's
//                  only when its order says to trespass, and that is told
//   by sea         where there is no way overland it marches to a harbour,
//                  sails from coast to coast (sealanes.js) and comes ashore at
//                  the harbour nearest where it was sent, on a friend's coast
//                  or an enemy's. At sea it fights nobody and is fed by its
//                  ships, and an enemy's warships that come upon it with none
//                  of its own side's about cut it up (naval.js). One aboard a
//                  transport does not march: it goes where the ship goes. It sails
//                  only where its country has the ships to carry it (air.js
//                  embarkRefusal): with none to spare it waits at the quay,
//                  and with none at all it is stuck there
//   what stops it  an enemy formation: nobody walks past one. It halts in
//                  contact, and fights if either means to (combat.js). The
//                  enemy's line: nobody walks between two of his formations
//                  that are linked (lines.js); it halts before the line and,
//                  if it means to pass, fights the nearer of the two. And a
//                  standing stretch of an enemy's fortified line: it halts
//                  before it and, if it means to pass, assaults it (works.js)
//
// One falling back or withdrawing is not held by contact: it is leaving.
//
// Sent along a way drawn on the map (tasks.js wayAhead), it goes to each place
// on it in turn and on to the next as far as its day takes it, and each place
// it gets to is counted in its order (`passed`), so that the next day, and the
// next turn, it goes on from there.
//
// Every formation goes by itself ("make sure all troops move independantly
// and dynamically", the owner, 2026-11-15): each day it makes its own pace, a
// little more or less than its kind's (STRIDE), and on the first day of an
// order each sets off when it is ready (tasks.js `wait`), so that those sent
// together do not go in step. Its way is its own too: it crosses each border
// where that suits its own course (atlas.js crossingPlace), and where it is
// sent is its own place there (tasks.js).
//
// Pure, and runs in bare node.

import { findRoute } from "./atlas.js";
import { ADVANCE_KM, ARRIVED_KM, CONTACT_KM, FORCED_PACE, ICE_SPEED, MARCH_KM, RAIL_KM, STARVED_PACE, TERRAIN_BARRED_LEVEL, TERRAIN_SLOW_PER_LEVEL, THAW_LOSS, UNOPPOSED_PACE, WARY_KM } from "./constants.js";
import { legsLeft } from "./conditions.js";
import { drawFrom, kmApartAtLeast, kmBetween, pointBetween } from "./globe.js";
import { lineAcross } from "./lines.js";
import { anyFoeNear, foesNear } from "./nearby.js";
import { EMBARK_FULL, embarkRefusal } from "./air.js";
import { harboursOf, nearestHarbour, seaWay } from "./sealanes.js";
import { stockFactor } from "./supply.js";
import { barrierBetween } from "./works.js";

// A goal that has moved less than this keeps the way already found to it.
const SAME_GOAL_KM = 4;
// How much more or less than its kind's pace a formation makes on a day, at most, as a share of it.
export const STRIDE = 0.15;
// The mark of a leg over the sea in a way's list of regions (-1 is a strait's crossing), and of one over frozen water.
export const SEA_LEG = -2;
export const ICE_LEG = -3;
// A way over the ice is taken where it comes to less than this share of the way round by land (or there is none).
const ICE_SHORTER = 0.8;
// How many crossings of frozen water a way is looked for over, the likeliest first.
const ICE_TRIED = 2;
// How many borders from where it is, and from where it is going, a harbour is looked for.
const HARBOUR_STEPS = 8;
const HARBOURS_TRIED = 5;

// The regions in which each country at war (or in an incursion: parties.js foesOf) has the enemy about: one holding an
// enemy formation, or next to one that does. Nobody is looked for elsewhere; there, a formation marching asks whether
// the enemy is within WARY_KM of where it is (wary): if he is, its march is an advance and looks out for contact.
export const markDanger = (run) => {
  const { atlas, relations } = run;
  run.danger = new Map();
  // (Each country's enemies, asked once a day and not once a formation.)
  const enemiesOf = new Map();
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0) continue;
    let enemies = enemiesOf.get(troop.key);
    if (!enemies) {
      enemies = relations.foesOf(troop.owner);
      enemiesOf.set(troop.key, enemies);
    }
    for (const enemy of enemies) {
      let marked = run.danger.get(enemy);
      if (!marked) {
        marked = new Uint8Array(atlas.regions.length);
        run.danger.set(enemy, marked);
      }
      marked[troop.region] = 1;
      for (const at of atlas.regions[troop.region].links) {
        const link = atlas.links[at];
        marked[link.a === troop.region ? link.b : link.a] = 1;
      }
    }
  }
};

// Whether a formation may go onto a region's ground.
export const mayStand = (run, troop, region) => {
  if (run.barred ? run.barred[region] === 1 : run.terrain[region] >= TERRAIN_BARRED_LEVEL) return false;
  // A region the story has settled on its enemy is not gone into for the rest of the period (director.js).
  // One falling back may cross it: it is leaving.
  const said = run.driven.get(region);
  if (said?.settled && troop.task.kind !== "back" && run.relations.hostile(troop.owner, said.to)) return false;
  if (troop.task.trespass) return true;
  const { holders, relations } = run;
  return relations.mayEnter(troop.owner, holders.holder(region)) || relations.mayEnter(troop.owner, holders.land(region));
};

const tiredFactor = (troop) => legsLeft(troop.tired);
// What a region's ground makes of a march (conditions.js groundOf; by its hard ground alone in a run given none).
const groundPaceOf = (run, region) => (run.groundPace ? run.groundPace[region] : 1 / (1 + TERRAIN_SLOW_PER_LEVEL * run.terrain[region]));

// How far ahead of a formation, along its way to a place in the region it is in, the ground is its own
// side's: 0 where it stands on ground that is not, Infinity where nothing of the region has been taken and
// the region is its side's. Asked a few kilometres at a time, as far as `most`.
const AHEAD_STEP_KM = 4;
const ownAhead = (run, troop, region, end, most) => {
  const { ground, relations, atlas } = run;
  if (!relations.together(troop.owner, ground.holderAt(troop.lng, troop.lat, region))) return 0;
  if (!ground.has(region)) return Infinity;
  const left = kmBetween(troop.lng, troop.lat, end[0], end[1], atlas.measure);
  const far = Math.min(left, most);
  let km = 0;
  while (km < far) {
    const next = Math.min(far, km + AHEAD_STEP_KM);
    const [lng, lat] = pointBetween(troop.lng, troop.lat, end[0], end[1], left > 0 ? next / left : 1, atlas.measure);
    if (!relations.together(troop.owner, ground.holderAt(lng, lat, region))) break;
    km = next;
  }
  return km;
};

// Whether the enemy is about a formation where it stands (march.js marchOne): one of his formations within WARY_KM of it.
// A region is too coarse to tell it by: a province of the enemy's neighbour is some hundreds of kilometres across, and
// every formation anywhere in it crept forward at an advance's pace, days from the front. (Where the run files no
// formations by square, nearby.js, the region's mark says, as before.)
const wary = (run, troop) => {
  if (!run.nearby) return true;
  const reach = WARY_KM[run.era];
  return anyFoeNear(run, troop.owner, troop.lng, troop.lat, reach, (other) => !other.gone && run.relations.hostile(troop.owner, other.owner) && kmBetween(troop.lng, troop.lat, other.lng, other.lat, run.atlas.measure) <= reach);
};

// How many kilometres a day a formation makes in a region today (-1 is a strait's crossing).
//   own   in the region it stands in: how far ahead of it the ground is its side's (ownAhead); -1 where not asked
//   about whether the enemy is about it (wary), where that has been asked; else the region's mark (markDanger)
export const paceIn = (run, troop, region, own = -1, about = null) => {
  const { era, holders, relations, level } = run;
  const kind = Object.hasOwn(MARCH_KM, troop.kind) ? troop.kind : "infantry";
  let base;
  // (By sea, as fast as the scenario's merchant shipping sails: runtime/unitTypeSets.js.)
  if (region === SEA_LEG) return run.merchant.km;
  // (Over frozen water, a march at ICE_SPEED: conditions.js iceOf.)
  if (region === ICE_LEG) base = MARCH_KM[kind][era] * ICE_SPEED;
  else if (region < 0) base = ADVANCE_KM[kind][era];
  else {
    // Whose the ground it goes over is: where it stands and just ahead of it, the ground itself says
    // (ground.js); in a region farther along its way, the region's holder in the records.
    const friendly = own >= 0 ? own > 1 : relations.together(troop.owner, region === troop.region ? run.ground.holderAt(troop.lng, troop.lat, region) : holders.holder(region));
    const danger = typeof about === "boolean" ? about : run.danger.get(troop.key)?.[region] === 1;
    if (!friendly || danger) {
      // No supply left: back and sideways, never forward onto the enemy's ground.
      if (!friendly && troop.stock <= 0 && troop.task.kind !== "back" && !troop.drive) return 0;
      // With the enemy about it feels its way forward; over ground of his that he has left empty it goes as
      // fast as it can keep its order.
      base = danger ? ADVANCE_KM[kind][era] : Math.max(ADVANCE_KM[kind][era], MARCH_KM[kind][era] * UNOPPOSED_PACE);
    } else if (RAIL_KM[era] > 0 && level[region] >= 1 && ADVANCE_KM[kind][era] > 0 && relations.together(troop.owner, holders.holder(region))) base = RAIL_KM[era];
    else base = MARCH_KM[kind][era];
  }
  const forced = troop.task.forced && base !== RAIL_KM[era] ? FORCED_PACE : 1;
  // (Over its ground: its type's going and the scenario's hard ground, conditions.js groundOf.)
  const ground = region >= 0 ? groundPaceOf(run, region) : 1;
  // (And its weather: mud, snow and blizzards slow it, conditions.js skyOn. At sea, the fleets'.)
  const weather = region === SEA_LEG || !run.sky ? 1 : run.sky(region >= 0 ? region : troop.region).pace;
  // (Over its own ground or the enemy's, the enemy holding the sky slows it: interdiction, air.js.)
  const pace = base * troop.speed * (troop.stride > 0 ? troop.stride : 1) * forced * ground * weather * stockFactor(troop, STARVED_PACE) * tiredFactor(troop) * (region >= 0 ? troop.airLegs ?? 1 : 1);
  // (Sent by the story to be somewhere by a date, it is hurried enough to be there: director.js.)
  return troop.drive ? Math.max(pace, troop.drive.pace) : pace;
};

// The enemy formations a place is in contact with: those within CONTACT_KM that are standing their ground.
export const inContactAt = (run, troop, lng, lat) => {
  const reach = CONTACT_KM[run.era];
  const found = [];
  // (By the squares the run files its formations in, where it does, and of those only the enemy's: nearby.js.)
  const near = run.nearby ? foesNear(run, troop.owner, lng, lat, reach) : run.atlas.regionsNear(lng, lat, reach).flatMap((region) => run.byRegion.get(region) ?? []);
  for (const other of near) {
    if (other.gone || other.out || !run.relations.hostile(troop.owner, other.owner)) continue;
    if (kmApartAtLeast(lat, other.lat, run.atlas.measure) <= reach && kmBetween(lng, lat, other.lng, other.lat, run.atlas.measure) <= reach) found.push(other);
  }
  return found;
};

// (Whether it may go into each region, asked once a region of the search: a route's search comes to a region by each
// of its borders.)
// A route found is kept with the map, by where it was from and to, with every answer its search was given: whether the
// formation might go into each region it asked of, and what each region's ground weighed. The search asks only those,
// and goes the same way for the same answers: asked again from the same place to the same place (another formation
// of the same order, a commander's copies of the war trying their plans, the next day), where every one of those
// regions gives the same answer today, it is the same route. Where any gives another, it is found again.
const ROUTES_KEPT_MOST = 32768;
const routeOf = (route) => (route ? { points: [...route.points], regions: [...route.regions], km: route.km } : null);
const overland = (run, troop, from, to) => {
  const { atlas } = run;
  const may = new Map();
  const stands = (region) => {
    let known = may.get(region);
    if (known === undefined) {
      known = mayStand(run, troop, region);
      may.set(region, known);
    }
    return known;
  };
  const weight = (region) => 1 / Math.max(1e-3, groundPaceOf(run, region));
  if (!atlas.routesKept) atlas.routesKept = new Map();
  const key = `${from.lng}|${from.lat}|${from.region ?? ""}|${to.lng}|${to.lat}|${to.region ?? ""}`;
  const kept = atlas.routesKept.get(key) ?? atlas.routesOld?.get(key);
  if (kept) {
    let same = true;
    for (let at = 0; same && at < kept.entered.length; at += 2) same = stands(kept.entered[at]) === kept.entered[at + 1];
    for (let at = 0; same && at < kept.weighed.length; at += 2) same = weight(kept.weighed[at]) === kept.weighed[at + 1];
    if (same) return routeOf(kept.route);
  }
  const entered = [];
  const weighed = [];
  const askedIn = new Set();
  const askedOf = new Set();
  const route = findRoute(atlas, from, to, {
    enter: (region) => {
      const answer = stands(region);
      if (!askedIn.has(region)) {
        askedIn.add(region);
        entered.push(region, answer);
      }
      return answer;
    },
    cost: (region) => {
      const answer = weight(region);
      if (!askedOf.has(region)) {
        askedOf.add(region);
        weighed.push(region, answer);
      }
      return answer;
    },
  });
  if (atlas.routesKept.size >= ROUTES_KEPT_MOST) {
    atlas.routesOld = atlas.routesKept;
    atlas.routesKept = new Map();
  }
  atlas.routesKept.set(key, { entered, weighed, route });
  return routeOf(route);
};

// The regions with a harbour that can be got to overland from one, the nearest first (itself first of all).
const harbourRegions = (run, troop, start) => {
  const { atlas } = run;
  const sea = harboursOf(atlas);
  const found = [];
  const seen = new Set([start]);
  let edge = [start];
  for (let step = 0; step <= HARBOUR_STEPS && edge.length > 0 && found.length < HARBOURS_TRIED; step += 1) {
    const next = [];
    for (const region of edge) {
      if (sea.byRegion.has(region)) found.push(region);
      for (const at of atlas.regions[region].links) {
        const link = atlas.links[at];
        const other = link.a === region ? link.b : link.a;
        if (seen.has(other) || !mayStand(run, troop, other)) continue;
        seen.add(other);
        next.push(other);
      }
    }
    edge = next.sort((a, b) => a - b);
  }
  return found.slice(0, HARBOURS_TRIED);
};

// A way that goes by sea: overland to a harbour, from coast to coast, and overland on from where it lands.
// A formation already at sea (afloat) sails from where it is, by the nearest harbour it has open water to.
const bySea = (run, troop, goal, afloat) => {
  const { atlas } = run;
  const goalRegion = atlas.regionAt(goal[0], goal[1]);
  if (goalRegion < 0) return null;
  const landings = harbourRegions(run, troop, goalRegion).filter((region) => mayStand(run, troop, region));
  const first = afloat ? nearestHarbour(atlas, troop.lng, troop.lat) : null;
  if (afloat && !first) return null;
  const ports = afloat ? [first.region] : harbourRegions(run, troop, troop.region);
  for (const port of ports) {
    for (const landing of landings) {
      // The legs before the landing: the march to the quay and the voyage, or for one afloat the voyage alone.
      const points = [[troop.lng, troop.lat]];
      const regions = [];
      const sail = (place) => {
        const last = points[points.length - 1];
        if (last[0] === place[0] && last[1] === place[1]) return;
        points.push(place);
        regions.push(SEA_LEG);
      };
      if (afloat) sail([first.lng, first.lat]);
      if (port !== landing) {
        const way = seaWay(atlas, port, landing, { near: [troop.lng, troop.lat], toward: goal });
        if (!way) continue;
        if (afloat) sail(way.points[0]);
        else {
          const quay = way.points[0];
          const ashore = overland(run, troop, { lng: troop.lng, lat: troop.lat, region: troop.region }, { lng: quay[0], lat: quay[1], region: port });
          if (!ashore) continue;
          for (let leg = 0; leg < ashore.regions.length; leg += 1) {
            points.push(ashore.points[leg + 1]);
            regions.push(ashore.regions[leg]);
          }
        }
        for (let leg = 1; leg < way.points.length; leg += 1) sail(way.points[leg]);
      } else if (!afloat) continue;
      if (regions.length === 0) continue;
      const beach = points[points.length - 1];
      const inland = overland(run, troop, { lng: beach[0], lat: beach[1], region: landing }, { lng: goal[0], lat: goal[1] });
      // (Where it cannot get on from the beach it has at least landed.)
      if (inland) {
        for (let leg = 0; leg < inland.regions.length; leg += 1) {
          points.push(inland.points[leg + 1]);
          regions.push(inland.regions[leg]);
        }
      } else {
        points.push(beach);
        regions.push(landing);
      }
      return { points, regions, landing };
    }
  }
  return null;
};

// A way that crosses frozen water (conditions.js iceOf): overland to a shore, over the ice to another, and overland on.
// Taken where it comes to less than ICE_SHORTER of the way round by land (`land`, its kilometres weighed as a
// route weighs them), or there is none. The ice's kilometres weigh 1 / ICE_SPEED each.
const byIce = (run, troop, goal, land) => {
  const crossings = run.iceToday?.() ?? [];
  if (crossings.length === 0) return null;
  const { measure } = run.atlas;
  const ends = [];
  for (const crossing of crossings) {
    for (const [from, to, start, end] of [[crossing.from, crossing.to, crossing.a, crossing.b], [crossing.to, crossing.from, crossing.b, crossing.a]]) {
      const guess = kmBetween(troop.lng, troop.lat, from[0], from[1], measure) + crossing.km / ICE_SPEED + kmBetween(to[0], to[1], goal[0], goal[1], measure);
      if (land && guess >= land.km * ICE_SHORTER) continue;
      ends.push({ crossing, from, to, start, end, guess });
    }
  }
  ends.sort((one, other) => one.guess - other.guess || one.crossing.a - other.crossing.a || one.crossing.b - other.crossing.b);
  let best = null;
  for (const tried of ends.slice(0, ICE_TRIED)) {
    if (!mayStand(run, troop, tried.end)) continue;
    const first = tried.start === troop.region && kmBetween(troop.lng, troop.lat, tried.from[0], tried.from[1], measure) <= ARRIVED_KM ? { points: [[troop.lng, troop.lat]], regions: [], km: 0 } : overland(run, troop, { lng: troop.lng, lat: troop.lat, region: troop.region }, { lng: tried.from[0], lat: tried.from[1], region: tried.start });
    if (!first) continue;
    const then = overland(run, troop, { lng: tried.to[0], lat: tried.to[1], region: tried.end }, { lng: goal[0], lat: goal[1] });
    if (!then) continue;
    const km = first.km + tried.crossing.km / ICE_SPEED + then.km;
    if ((land && km >= land.km * ICE_SHORTER) || (best && km >= best.km)) continue;
    const points = [[troop.lng, troop.lat]];
    const regions = [];
    for (let leg = 0; leg < first.regions.length; leg += 1) {
      points.push(first.points[leg + 1]);
      regions.push(first.regions[leg]);
    }
    points.push(tried.to);
    regions.push(ICE_LEG);
    for (let leg = 0; leg < then.regions.length; leg += 1) {
      points.push(then.points[leg + 1]);
      regions.push(then.regions[leg]);
    }
    best = { points, regions, km, ice: tried.crossing.water };
  }
  return best;
};

// Whether the way a formation kept from an earlier day is still open to it: every region ahead of it on the way one it
// may go onto today (mayStand). A war ended, leave withdrawn, a region handed over or settled by the story since it was
// found closes it, and the way is found again, as overland finds its kept routes again where an answer has changed.
const stillOpen = (run, troop, route) => {
  for (let leg = troop.leg; leg < route.regions.length; leg += 1) {
    const region = route.regions[leg];
    if (region >= 0 && region !== troop.region && !mayStand(run, troop, region)) return false;
  }
  return true;
};

const planRoute = (run, troop, goal) => {
  const afloat = troop.region < 0;
  const land = afloat ? null : overland(run, troop, { lng: troop.lng, lat: troop.lat, region: troop.region }, { lng: goal[0], lat: goal[1] });
  // (In a winter that freezes the water, over the ice where that is much the shorter way.)
  const iced = afloat || !run.iceToday ? null : byIce(run, troop, goal, land);
  const route = iced ?? land ?? bySea(run, troop, goal, afloat);
  troop.route = route;
  troop.leg = 0;
  troop.routeGoal = goal;
  return route;
};

// Where a formation left at sea with nowhere to go makes for: the nearest harbour of its own side's.
const homePort = (run, troop) => {
  const port = nearestHarbour(run.atlas, troop.lng, troop.lat, (region) => run.relations.together(troop.owner, run.holders.holder(region)));
  if (!port) return null;
  // (A little in from the quay: the quay itself is on the very edge of the land.)
  const inside = run.atlas.regions[port.region].at;
  return pointBetween(port.lng, port.lat, inside[0], inside[1], 0.1, run.atlas.measure);
};

// One formation's day on the road. Sets where it is, how far it went, and
// what stopped it: `pinned` (the enemy), `wall` (a fortified line), `stuck` (no way). (`wall`: the stretch of a
// fortified line it was at yesterday, for one held in contact before it today.)
const marchOne = (run, troop, wall) => {
  const { atlas } = run;
  const { measure } = atlas;
  const { task } = troop;
  troop.forced = task.forced;
  const afloat = troop.region < 0;
  // At sea with nowhere to go, it makes for the nearest harbour of its own side's.
  let goal = task.goal ?? (afloat ? homePort(run, troop) : null);
  if (!goal) return;
  // Along a way of several places: each one got to is passed, and the next made for.
  const onward = Array.isArray(task.then) ? [...task.then] : [];
  const passOn = () => {
    if (task.passing) task.passing[troop.id] = (task.passing[troop.id] ?? 0) + 1;
    goal = onward.shift();
  };
  while (!afloat && onward.length > 0 && kmBetween(troop.lng, troop.lat, goal[0], goal[1], measure) <= ARRIVED_KM) passOn();
  if (!afloat && kmBetween(troop.lng, troop.lat, goal[0], goal[1], measure) <= ARRIVED_KM) {
    troop.route = null;
    return;
  }
  const leaving = task.kind === "back";
  // In contact already: it stays where it is and fights, or stands off.
  if (!afloat && !leaving && run.danger.get(troop.key)?.[troop.region] === 1 && inContactAt(run, troop, troop.lng, troop.lat).length > 0) {
    troop.pinned = true;
    // (Held before the stretch of a fortified line it was assaulting, it goes on assaulting it: it still means to pass.)
    if (wall && run.standing(wall.line) && run.relations.hostile(troop.owner, wall.line.owner)) troop.wall = wall;
    return;
  }
  let route = troop.route;
  if (!route || !troop.routeGoal || kmBetween(troop.routeGoal[0], troop.routeGoal[1], goal[0], goal[1], measure) > SAME_GOAL_KM || !stillOpen(run, troop, route)) route = planRoute(run, troop, goal);
  if (!route) {
    troop.stuck = "there is no way to where it was sent, overland or by sea";
    return;
  }
  const bars = (line) => run.standing(line) && run.relations.hostile(troop.owner, line.owner);
  const step = CONTACT_KM[run.era] / 2;
  // (On an order's first day it sets off when it is ready: tasks.js.)
  let share = troop.wait > 0 && troop.wait < 1 ? 1 - troop.wait : 1;
  while (share > 1e-6) {
    if (troop.leg + 1 >= route.points.length) {
      // Got to the place it made for: on along the way, where there is more of it.
      if (onward.length === 0) break;
      passOn();
      route = planRoute(run, troop, goal);
      if (!route) {
        troop.stuck = "there is no way to where it was sent, overland or by sea";
        break;
      }
      continue;
    }
    const region = route.regions[troop.leg];
    const end = route.points[troop.leg + 1];
    const left = kmBetween(troop.lng, troop.lat, end[0], end[1], measure);
    // On ground its side holds it goes at the road's pace, as far as that ground reaches ahead of it; past
    // its edge, at an advance's.
    const own = region >= 0 && region === troop.region ? ownAhead(run, troop, region, end, left) : -1;
    // (Where the enemy is about the region, whether he is about it: wary. Not, it goes at the road's pace, a stretch at
    // a time, and asks again.)
    const marked = region >= 0 && run.danger.get(troop.key)?.[region] === 1;
    const about = marked ? wary(run, troop) : false;
    if (about) troop.wary = true;
    const pace = paceIn(run, troop, region, own, marked ? about : null);
    if (!(pace > 0)) {
      // (With what it carries spent it goes no further onto the enemy's ground. Where supply still reaches it,
      // it waits for that to come up and goes on; where nothing does, it is stuck, and its order is given up.)
      if (region >= 0 && troop.stock <= 0 && !(troop.feed > 0)) troop.stuck = "it has no supply left to go forward on";
      break;
    }
    const reach = Math.min(left, pace * share, own > 1 ? own : Infinity, marked && !about ? WARY_KM[run.era] - CONTACT_KM[run.era] : Infinity);
    const watch = about && !leaving;
    // Watching for the enemy it goes a little at a time; with nobody about, and at sea, the day's stretch in one.
    const pieces = region !== SEA_LEG && (watch || run.lines.length > 0) ? Math.max(1, Math.ceil(reach / step)) : 1;
    let gone = 0;
    let halted = false;
    for (let piece = 1; piece <= pieces; piece += 1) {
      const upTo = (reach * piece) / pieces;
      const next = left > 0 ? pointBetween(troop.lng, troop.lat, end[0], end[1], Math.min(1, (upTo - gone) / (left - gone)), measure) : end;
      if (run.lines.length > 0 && region !== SEA_LEG) {
        const barrier = barrierBetween(run.lines, [troop.lng, troop.lat], next, bars, measure);
        if (barrier) {
          troop.wall = { line: barrier.line, stretch: barrier.stretch };
          halted = true;
          break;
        }
      }
      // The enemy's line across its way: it halts before it, in contact with the nearer of the two that hold it.
      const bar = watch ? lineAcross(run, troop, [troop.lng, troop.lat], next) : null;
      if (bar) {
        troop.barred = bar;
        troop.pinned = true;
        halted = true;
        break;
      }
      troop.lng = next[0];
      troop.lat = next[1];
      gone = upTo;
      if (watch && inContactAt(run, troop, troop.lng, troop.lat).length > 0) {
        troop.pinned = true;
        halted = true;
        break;
      }
    }
    troop.moved += gone;
    share -= gone / pace;
    if (halted) break;
    if (gone >= left - 1e-9) {
      troop.leg += 1;
      const into = troop.leg < route.regions.length ? route.regions[troop.leg] : region === SEA_LEG ? route.landing ?? -1 : troop.region;
      if (into === SEA_LEG) {
        // At the quay it sails only where its country has the ships to carry it (air.js embarkRefusal). Where they are
        // carrying others it waits there for them; where it has none, or the sea is not its side's, it is stuck, and
        // its order is given up with the reason (run.js evening).
        const refused = troop.region >= 0 ? embarkRefusal(run, troop) : "";
        if (refused) {
          troop.leg -= 1;
          if (refused !== EMBARK_FULL) troop.stuck = refused;
          break;
        }
        // Embarked: at sea it stands in no region.
        if (troop.region >= 0) run.say({ k: "embarked", id: troop.id, owner: troop.owner, at: troop.region });
        troop.region = -1;
        troop.works = 0;
      } else {
        const entered = into >= 0 ? into : atlas.regionAt(troop.lng, troop.lat);
        if (entered >= 0 && troop.region < 0) {
          run.say({ k: "landed", id: troop.id, owner: troop.owner, at: entered, on: run.holders.holder(entered) });
          troop.beach = atlas.regions[entered].id;
        }
        if (entered >= 0 && entered !== troop.region) run.entered(troop, entered);
        if (entered >= 0) troop.region = entered;
      }
    }
  }
  if (!route || troop.leg + 1 >= route.points.length) troop.route = null;
  // (Halted on the very border of the region it is counted in, it stands a few metres inside it: on the line itself
  // the map may find it in the region across it.)
  if (troop.region >= 0 && !(troop.route && troop.route.regions[troop.leg] === ICE_LEG) && atlas.regionAt(troop.lng, troop.lat) !== troop.region) {
    const inside = atlas.regions[troop.region].at;
    const km = kmBetween(troop.lng, troop.lat, inside[0], inside[1], measure);
    const [lng, lat] = pointBetween(troop.lng, troop.lat, inside[0], inside[1], km > 0 ? Math.min(1, BORDER_STEP_KM / km) : 0, measure);
    if (atlas.regionAt(lng, lat) === troop.region) {
      troop.lng = lng;
      troop.lat = lat;
    }
  }
};
// How far in from a border a formation halted on it is stood.
const BORDER_STEP_KM = 0.01;

// The day's marching, every formation in the order of the list. (One idle today, run.js markIdle, with nowhere to go
// stands where it is, as marchOne leaves one with no goal, and its pace for the day is never asked.)
// What stopped a formation (`pinned`, `barred`, `wall`, `stuck`) is that day's march's, and nothing else's: it is
// cleared for every formation each day before anything else, so that one with nowhere to go today, idle, aboard or in
// the air is stopped by nothing, and assaults no line it was at on an earlier day.
export const moveTroops = (run) => {
  for (const troop of run.troops) {
    if (troop.gone) continue;
    const wall = troop.wall;
    troop.wary = false;
    troop.pinned = false;
    troop.barred = null;
    troop.wall = null;
    troop.stuck = "";
    troop.moved = 0;
    // (One aboard a transport goes where the ship goes: naval.js. One in the air flies: air.js.)
    if (troop.aboard || troop.flight) {
      troop.fromLng = troop.lng;
      troop.fromLat = troop.lat;
      troop.fromRegion = troop.region;
      continue;
    }
    if (troop.idle && !troop.task.goal && !Array.isArray(troop.task.then)) {
      troop.fromLng = troop.lng;
      troop.fromLat = troop.lat;
      troop.fromRegion = troop.region;
      troop.forced = troop.task.forced;
      continue;
    }
    // On frozen water that has thawed: it gets back to the shore it set out from, and loses THAW_LOSS of itself doing it.
    if (troop.route && troop.route.regions[troop.leg] === ICE_LEG && !(run.iceToday?.() ?? []).some((crossing) => crossing.water === troop.route.ice)) {
      const shore = troop.route.points[troop.leg];
      troop.lng = shore[0];
      troop.lat = shore[1];
      troop.route = null;
      run.say({ k: "thaw", id: troop.id, owner: troop.owner, at: troop.region });
      run.lose(troop, troop.strength * THAW_LOSS);
      if (troop.gone) continue;
    }
    // Its own pace today, by chance from the run's seed.
    troop.stride = 1 + STRIDE * (2 * drawFrom(`${run.seed}|stride|${troop.id}|${run.day}`) - 1);
    // (Where its day began: the ground it takes today is along the way from there. taking.js)
    troop.fromLng = troop.lng;
    troop.fromLat = troop.lat;
    troop.fromRegion = troop.region;
    marchOne(run, troop, wall);
  }
};
