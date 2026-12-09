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
// The day's march is the engine's core's (crates/forces-core march.rs, the twin of what was here sum for sum): every
// formation goes in the order of the run's list, in one call, and this file is its door. What the core reads crosses as
// data: the formations as columns, each one's order as numbers, the regions' ground, sky and rail, each side's regions
// the enemy is about in (markDanger), the day's lines and the fortified lines, and the run's filing by squares. Where
// the march must ask what only the door knows, the core stops and hands back, and goes on from there with the answer:
// a thaw, a way to be found (overland in the core, by sea and over the ice here: sealanes.js, conditions.js iceOf),
// whether a formation may sail (air.js embarkRefusal), and the day's sky in a region not yet asked. What the march says
// (embarked, landed, gone onto ground it had no leave to be on) is told here in the order it was said.
//
// Pure, and runs in bare node.

import { ADVANCE_KM, ARRIVED_KM, CONTACT_KM, FORCED_PACE, ICE_SPEED, MARCH_KM, RAIL_KM, STARVED_PACE, STRETCH_KM, TERRAIN_SLOW_PER_LEVEL, THAW_LOSS, UNOPPOSED_PACE, WARY_KM } from "./constants.js";
import { legsLeft } from "./conditions.js";
import { kmBetween, pointBetween } from "./globe.js";
import { foesNear } from "./nearby.js";
import { EMBARK_FULL, embarkRefusal } from "./air.js";
import { harboursOf, nearestHarbour, seaWay } from "./sealanes.js";
import { stockFactor } from "./supply.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";
import { nameKey } from "./parties.js";
import { worldOf } from "./core/worlds.js";
import { idOf, mayStandOn, ownerNumberOf, rulesFor, tellDayOf } from "./taking.js";

// The mark of a leg over the sea in a way's list of regions (-1 is a strait's crossing), and of one over frozen water
// (march.rs SEA_LEG, ICE_LEG).
const SEA_LEG = -2;
const ICE_LEG = -3;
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
  const { atlas, troops } = run;
  const count = troops.length;
  const regionCount = atlas.regions.length;
  // (Every owner's number, and the rules with the hostile rows of those in the field told.)
  const owners = new Uint32Array(count);
  const sides = new Set();
  for (let at = 0; at < count; at += 1) {
    const troop = troops[at];
    owners[at] = ownerNumberOf(run, troop.owner);
    if (!troop.gone && troop.region >= 0) sides.add(owners[at]);
  }
  const { taking, rules } = rulesFor(run, sides);
  const march = taking.march;
  march.size(count, regionCount);
  const c = march.columns(count, regionCount);
  for (let at = 0; at < count; at += 1) {
    const troop = troops[at];
    c.region[at] = troop.region >= 0 ? troop.region : -1;
    c.owner[at] = owners[at];
    c.flags[at] = troop.gone ? GONE : 0;
  }
  const rows = march.markDanger(rules, run.ground.core(), regionCount);
  // (The marks as the JavaScript reads them, by the name as compared: the evening's tiredness, paceIn, the joint staff,
  // supply where nothing is filed by place, and a checkpoint. The day's march reads the core's own.)
  run.danger = new Map();
  const names = run.ground.ownerNames();
  for (let owner = 1; owner < rows; owner += 1) {
    const marked = march.marked(owner, regionCount);
    if (marked) run.danger.set(nameKey(names[owner]), marked.slice());
  }
};

// Whether a formation may go onto a region's ground: never where nobody goes; a region the story has settled on its
// enemy is not gone into for the rest of the period (director.js), but one falling back may cross it (it is leaving);
// anywhere its order lets it trespass; else onto the ground of one it may enter (parties.js mayEnter). The rule is the
// engine's core's (rules.rs may_stand), asked by owner, by whether it falls back and whether it may trespass: taking.js
// mayStandOn.
export const mayStand = (run, troop, region) => mayStandOn(run, troop.owner, troop.task.kind === "back", Boolean(troop.task.trespass), region);

// What a region's ground makes of a march (conditions.js groundOf; by its hard ground alone in a run given none).
const groundPaceOf = (run, region) => (run.groundPace ? run.groundPace[region] : 1 / (1 + TERRAIN_SLOW_PER_LEVEL * run.terrain[region]));

// The era's numbers the march reads (march.rs Era).
const eraOf = (run) => [CONTACT_KM[run.era], WARY_KM[run.era], ARRIVED_KM, RAIL_KM[run.era], UNOPPOSED_PACE, ICE_SPEED, FORCED_PACE, Number(run.merchant?.km), STRETCH_KM];
const kindOf = (troop) => (Object.hasOwn(MARCH_KM, troop.kind) ? troop.kind : "infantry");
// The day's sky in a region, as a march feels it (conditions.js skyOn): 1 where the run has no weather.
const skyPace = (run, region) => (typeof run.sky === "function" ? run.sky(region).pace : 1);

// How many kilometres a day a formation makes in the region it stands in, today (march.rs pace_in, with nothing yet
// asked of how far its side's ground reaches ahead of it nor whether the enemy is about it: the region's mark says).
export const paceIn = (run, troop, region) => {
  const owner = ownerNumberOf(run, troop.owner);
  const { taking, rules } = rulesFor(run, [owner]);
  const kind = kindOf(troop);
  const weather = region === SEA_LEG ? 1 : skyPace(run, region >= 0 ? region : troop.region);
  const numbers = [...eraOf(run), owner, troop.lng, troop.lat, troop.region, region, MARCH_KM[kind][run.era], ADVANCE_KM[kind][run.era], troop.speed, troop.stride, troop.task.forced ? 1 : 0, troop.stock, stockFactor(troop, STARVED_PACE), legsLeft(troop.tired), troop.airLegs ?? 1, troop.drive ? 1 : 0, troop.drive ? troop.drive.pace : 0, troop.task.kind === "back" ? 1 : 0, region >= 0 ? groundPaceOf(run, region) : 1, weather, region >= 0 ? run.level?.[region] ?? 0 : 0, run.danger?.get(troop.key)?.[region] === 1 ? 1 : 0];
  return taking.march.pace(rules, run.ground.core(), numbers.map(Number));
};

// Whether the enemy stands in contact with a place: one of his formations within CONTACT_KM of it, standing its ground
// (march.rs in_contact). Those near it are found by the squares the run files its formations in, where it does, and of
// those only the enemy's (nearby.js), else region by region; as they stand now.
export const inContact = (run, troop, lng, lat) => {
  const reach = CONTACT_KM[run.era];
  const near = run.nearby ? foesNear(run, troop.owner, lng, lat, reach) : run.atlas.regionsNear(lng, lat, reach).flatMap((region) => run.byRegion.get(region) ?? []);
  const candidates = [];
  for (const other of near) candidates.push(other.lng, other.lat, other.gone || other.out ? 1 : 0, ownerNumberOf(run, other.owner));
  const owner = ownerNumberOf(run, troop.owner);
  const { taking, rules } = rulesFor(run, [owner]);
  return taking.march.contact(rules, owner, lng, lat, reach, candidates);
};

// The way overland for a formation (atlas.js findRoute): through the regions it may stand on (mayStand), each weighed by
// what its ground makes of a kilometre marched. Worked out in the engine's core (crates/forces-core route.rs
// route_kept), which keeps a route found with the map, by where it was from and to, with every answer its search was
// given: whether the formation might go into each region it asked of (the rules' may_stand, by owner, falling back and
// trespassing), and what each region's ground weighed. Asked again from the same place to the same place (another
// formation of the same order, a commander's copies of the war trying their plans, the next day), where every one of
// those regions gives the same answer today, it is the same route; where any gives another, it is found again.
// (What each region's ground weighs is told the core once a run's taking: groundPaceOf.)
const weightsTold = new WeakMap();
const overland = (run, troop, from, to) => {
  const { atlas } = run;
  const owner = run.ground.ownerOf(troop.owner);
  const { taking, rules } = rulesFor(run, [owner]);
  const source = run.groundPace ?? run.terrain;
  if (weightsTold.get(taking) !== source) {
    const count = atlas.regions.length;
    const weights = new Float64Array(count);
    for (let region = 0; region < count; region += 1) weights[region] = 1 / Math.max(1e-3, groundPaceOf(run, region));
    taking.weights(count).set(weights);
    weightsTold.set(taking, source);
  }
  const regionOf = (place) => (Number.isInteger(place?.region) && place.region >= 0 ? place.region : -1);
  const numbers = [Number(from.lng), Number(from.lat), regionOf(from), Number(to.lng), Number(to.lat), regionOf(to), 2, owner, troop.task.kind === "back" ? 1 : 0, troop.task.trespass ? 1 : 0, -1, 1, 1, 1];
  return taking.findRoute(worldOf(atlas), rules, numbers);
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


// What the core's march reads and hands back (march.rs): an order's bits; what stopped a formation, and why it is stuck;
// what a march says; the columns' flags.
const BACK = 1;
const FORCED = 2;
const TRESPASS = 4;
const THAWS = 8;
const KEEPS_WALL = 16;
const HAS_ROUTE = 32;
const FED = 64;
const DRIVEN = 128;
const HAS_GOAL = 256;
const HAS_ROUTE_GOAL = 512;
const PINNED = 1;
const WARY = 2;
const KEPT_WALL = 4;
const WALL = 8;
const BARRED = 16;
const STRODE = 32;
const ROUTE_GONE = 64;
const WORKS_LEFT = 128;
const LEG_SET = 256;
const STUCK = ["", ORDER_REASON_TEXTS.noWay, ORDER_REASON_TEXTS.noSupply];
const EMBARKED = 1;
const LANDED = 2;
const ENTERED = 3;
const GONE = 1;
const OUT = 2;
const ASKED_THAW = 1;
const ASKED_WAY = 2;
const ASKED_SAIL = 3;
const ASKED_SKY = 4;

// The run's fortified lines as the core reads them (march.rs works_of): whose, whether each stands today, its points
// (each one's place along it) and which of its stretches are open (works.js). Asked before the rules: a line's owner may
// be one the run's ground meets for the first time.
export const worksOf = (run) => {
  const works = Array.isArray(run.lines) ? run.lines : [];
  const told = [works.length];
  for (const line of works) {
    told.push(ownerNumberOf(run, line.owner), run.standing(line) ? 1 : 0, line.west, line.east, line.south, line.north, line.count, line.points.length);
    for (let point = 0; point < line.points.length; point += 1) told.push(line.xs[point], line.points[point][1], line.at[point]);
    for (let stretch = 0; stretch < line.count; stretch += 1) told.push(line.open[stretch] ? 1 : 0);
  }
  return told;
};

// A way as the core reads it: [landing, points, then each point's lng and lat, then each leg's region].
const pushRoute = (route, out) => {
  out.push(Number.isInteger(route.landing) ? route.landing : -1, route.points.length);
  for (const point of route.points) out.push(point[0], point[1]);
  for (let leg = 0; leg + 1 < route.points.length; leg += 1) out.push(route.regions[leg]);
};

// The day's marching, every formation in the order of the list, in the engine's core (march.rs). (One idle today,
// run.js markIdle, with nowhere to go stands where it is, and its pace for the day is never asked.)
// What stopped a formation (`pinned`, `barred`, `wall`, `stuck`) is that day's march's, and nothing else's: it is
// cleared for every formation each day before anything else, so that one with nowhere to go today, idle, aboard or in
// the air is stopped by nothing, and assaults no line it was at on an earlier day.
export const moveTroops = (run) => {
  const { atlas, troops, ground } = run;
  const count = troops.length;
  const regionCount = atlas.regions.length;
  const marching = [];
  for (let at = 0; at < count; at += 1) {
    const troop = troops[at];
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
    marching.push({ troop, at, wall, goal: null });
  }
  if (marching.length === 0) return;
  // Every owner's number first (one met for the first time makes the rules' tables longer), then the rules with the
  // rows of those marching told, their ids, and the day's lines.
  const owners = new Uint32Array(count);
  for (let at = 0; at < count; at += 1) owners[at] = ownerNumberOf(run, troops[at].owner);
  const works = Array.isArray(run.lines) ? run.lines : [];
  const toldWorks = worksOf(run);
  const sides = new Set();
  for (const { at } of marching) sides.add(owners[at]);
  const { taking, rules } = rulesFor(run, sides);
  const march = taking.march;
  const ids = marching.map(({ troop }) => idOf(run, troop.id));
  const sheet = tellDayOf(run);
  march.works(toldWorks);
  // (Each side's regions the enemy is about in are the core's, marked this morning: markDanger.)
  // The formations, and the regions' ground, sky and rail.
  march.size(count, regionCount);
  const c = march.columns(count, regionCount);
  for (let at = 0; at < count; at += 1) {
    const troop = troops[at];
    c.lng[at] = troop.lng;
    c.lat[at] = troop.lat;
    c.region[at] = troop.region >= 0 ? troop.region : -1;
    c.owner[at] = owners[at];
    c.flags[at] = (troop.gone ? GONE : 0) | (troop.out ? OUT : 0);
  }
  if (run.groundPace || run.terrain) for (let region = 0; region < regionCount; region += 1) c.pace[region] = groundPaceOf(run, region);
  else c.pace.fill(1);
  if (run.level) c.level.set(run.level);
  else c.level.fill(0);
  // (The day's sky is asked only of the regions a way goes through: the rest when the core first wants it.)
  const calm = typeof run.sky !== "function" || run.skies === null;
  c.sky.fill(calm ? 1 : NaN);
  let skies = c.sky;
  const skyKnown = calm ? null : new Uint8Array(regionCount);
  const needSky = (region) => {
    if (calm || !(region >= 0 && region < regionCount) || skyKnown[region] === 1) return;
    skyKnown[region] = 1;
    if (skies.length === 0) skies = march.columns(count, regionCount).sky;
    skies[region] = skyPace(run, region);
  };
  // Each marching formation's order.
  let iced = null;
  const thawed = (route) => {
    if (iced === null) iced = run.iceToday?.() ?? [];
    return !iced.some((crossing) => crossing.water === route.ice);
  };
  const numbers = [];
  for (let k = 0; k < marching.length; k += 1) {
    const entry = marching[k];
    const { troop, at, wall } = entry;
    const { task } = troop;
    // (At sea with nowhere to go, it makes for the nearest harbour of its own side's.)
    entry.goal = task.goal ?? (troop.region < 0 ? homePort(run, troop) : null);
    const route = troop.route;
    let bits = 0;
    if (task.kind === "back") bits |= BACK;
    if (task.forced) bits |= FORCED;
    if (task.trespass) bits |= TRESPASS;
    if (route && route.regions[troop.leg] === ICE_LEG && thawed(route)) bits |= THAWS;
    if (wall && run.standing(wall.line) && run.relations.hostile(troop.owner, wall.line.owner)) bits |= KEEPS_WALL;
    if (troop.feed > 0) bits |= FED;
    if (troop.drive) bits |= DRIVEN;
    if (entry.goal) bits |= HAS_GOAL;
    if (route) bits |= HAS_ROUTE;
    if (troop.routeGoal) bits |= HAS_ROUTE_GOAL;
    const kind = kindOf(troop);
    const then = Array.isArray(task.then) ? task.then : [];
    numbers.push(at, bits, ids[k], entry.goal ? entry.goal[0] : 0, entry.goal ? entry.goal[1] : 0, MARCH_KM[kind][run.era], ADVANCE_KM[kind][run.era], troop.speed, troop.stock, stockFactor(troop, STARVED_PACE), legsLeft(troop.tired), troop.airLegs ?? 1, troop.drive ? troop.drive.pace : 0, troop.wait, then.length);
    for (const place of then) numbers.push(place[0], place[1]);
    if (route) {
      numbers.push(troop.leg, troop.routeGoal ? troop.routeGoal[0] : 0, troop.routeGoal ? troop.routeGoal[1] : 0);
      pushRoute(route, numbers);
      for (const region of route.regions) needSky(region);
      needSky(route.landing);
    }
    needSky(troop.region);
    // (Where its day began: the ground it takes today is along the way from there. taking.js. One the ice thaws under
    // begins it where it gets back to.)
    if (!(bits & THAWS)) {
      troop.fromLng = troop.lng;
      troop.fromLat = troop.lat;
      troop.fromRegion = troop.region;
    }
  }
  const byAt = new Map(marching.map((entry) => [entry.at, entry]));
  const g = ground.core();
  // What the march said, in the order it said it.
  const tell = (events) => {
    for (let k = 0; k < events.length; k += 3) {
      const troop = troops[events[k + 1]];
      const region = events[k + 2];
      if (events[k] === EMBARKED) {
        run.say({ k: "embarked", id: troop.id, owner: troop.owner, at: region });
        troop.works = 0;
      } else if (events[k] === LANDED) {
        run.say({ k: "landed", id: troop.id, owner: troop.owner, at: region, on: run.holders.holder(region) });
        troop.beach = atlas.regions[region].id;
      } else if (events[k] === ENTERED) run.entered(troop, region);
    }
  };
  let pending = march.begin(rules, g, sheet, [...eraOf(run), run.day].map(Number), numbers.map(Number));
  for (;;) {
    tell(march.events());
    if (!pending) break;
    const asked = march.out();
    let answer;
    if (asked[0] === ASKED_SKY) {
      needSky(asked[1]);
      answer = [skyPace(run, asked[1])];
    } else {
      const entry = byAt.get(asked[1]);
      const { troop } = entry;
      if (asked[0] === ASKED_THAW) {
        // On frozen water that has thawed: it gets back to the shore it set out from, and loses THAW_LOSS of itself
        // doing it.
        const shore = troop.route.points[troop.leg];
        troop.lng = shore[0];
        troop.lat = shore[1];
        troop.route = null;
        run.say({ k: "thaw", id: troop.id, owner: troop.owner, at: troop.region });
        run.lose(troop, troop.strength * THAW_LOSS);
        if (!troop.gone) {
          troop.fromLng = troop.lng;
          troop.fromLat = troop.lat;
          troop.fromRegion = troop.region;
        }
        answer = [troop.gone ? 1 : 0, troop.lng, troop.lat];
      } else {
        troop.lng = asked[2];
        troop.lat = asked[3];
        troop.region = asked[4];
        if (asked[0] === ASKED_WAY) {
          // (The goal it makes for: the first, or the place of its way it has got to.)
          const passed = asked[7];
          const route = planRoute(run, troop, passed > 0 ? troop.task.then[passed - 1] : entry.goal);
          answer = [route ? 1 : 0];
          if (route) {
            pushRoute(route, answer);
            for (const region of route.regions) needSky(region);
            needSky(route.landing);
          }
        } else {
          // At the quay it sails only where its country has the ships to carry it (air.js embarkRefusal). Where they are
          // carrying others it waits there for them; where it has none, or the sea is not its side's, it is stuck, and
          // its order is given up with the reason (run.js evening).
          const refused = embarkRefusal(run, troop);
          if (refused && refused !== EMBARK_FULL) troop.stuck = refused;
          answer = [refused ? (refused === EMBARK_FULL ? 1 : 2) : 0];
        }
      }
    }
    pending = march.goOn(rules, g, sheet, answer.map(Number));
  }
  // What each day's march did, handed back.
  const out = march.out();
  for (let k = 2; k < out.length; k += 14) {
    const entry = byAt.get(out[k]);
    const { troop } = entry;
    const bits = out[k + 6];
    troop.lng = out[k + 1];
    troop.lat = out[k + 2];
    troop.region = out[k + 3];
    if (bits & LEG_SET) troop.leg = out[k + 4];
    if (bits & ROUTE_GONE) troop.route = null;
    troop.moved = out[k + 5];
    if (bits & STRODE) {
      troop.stride = out[k + 13];
      troop.forced = troop.task.forced;
    }
    if (bits & WARY) troop.wary = true;
    if (bits & PINNED) troop.pinned = true;
    if (bits & KEPT_WALL) troop.wall = entry.wall;
    if (bits & WALL) troop.wall = { line: works[out[k + 7]], stretch: out[k + 8] };
    if (bits & BARRED) troop.barred = { link: run.links[out[k + 9]], holder: troops[out[k + 10]] };
    if (out[k + 11] === 1 || out[k + 11] === 2) troop.stuck = STUCK[out[k + 11]];
    const passed = out[k + 12];
    if (passed > 0 && troop.task.passing) troop.task.passing[troop.id] = (troop.task.passing[troop.id] ?? 0) + passed;
    if (bits & WORKS_LEFT) troop.works = 0;
  }
};
