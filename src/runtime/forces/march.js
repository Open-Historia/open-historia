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
//   what stops it  an enemy formation: nobody walks past one. It halts in
//                  contact, and fights if either means to (combat.js). And a
//                  standing stretch of an enemy's fortified line: it halts
//                  before it and, if it means to pass, assaults it (works.js)
//
// One falling back or withdrawing is not held by contact: it is leaving.
//
// Pure, and runs in bare node.

import { findRoute } from "./atlas.js";
import { ADVANCE_KM, ARRIVED_KM, CONTACT_KM, FORCED_PACE, MARCH_KM, RAIL_KM, STARVED_PACE, TERRAIN_BARRED_LEVEL, TERRAIN_SLOW_PER_LEVEL, TIRED_LEAST } from "./constants.js";
import { kmBetween, pointBetween } from "./globe.js";
import { stockFactor } from "./supply.js";
import { barrierBetween } from "./works.js";

// A goal that has moved less than this keeps the way already found to it.
const SAME_GOAL_KM = 4;

// The regions in which each country at war has the enemy about: one holding an
// enemy formation, or next to one that does. There a march is an advance and
// looks out for contact; elsewhere nobody is looked for.
export const markDanger = (run) => {
  const { atlas, relations } = run;
  run.danger = new Map();
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0) continue;
    for (const enemy of relations.enemiesOf(troop.owner)) {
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
  if (run.terrain[region] >= TERRAIN_BARRED_LEVEL) return false;
  if (troop.task.trespass) return true;
  const { holders, relations } = run;
  return relations.mayEnter(troop.owner, holders.holder(region)) || relations.mayEnter(troop.owner, holders.land(region));
};

const tiredFactor = (troop) => 1 - (1 - TIRED_LEAST) * troop.tired;

// How many kilometres a day a formation makes in a region today (-1 is a strait's crossing).
export const paceIn = (run, troop, region) => {
  const { era, holders, relations, level } = run;
  const kind = Object.hasOwn(MARCH_KM, troop.kind) ? troop.kind : "infantry";
  let base;
  if (region < 0) base = ADVANCE_KM[kind][era];
  else {
    const friendly = relations.together(troop.owner, holders.holder(region));
    const danger = run.danger.get(troop.key)?.[region] === 1;
    if (!friendly || danger) {
      // No supply left: back and sideways, never forward onto the enemy's ground.
      if (!friendly && troop.stock <= 0 && troop.task.kind !== "back") return 0;
      base = ADVANCE_KM[kind][era];
    } else if (RAIL_KM[era] > 0 && level[region] >= 1 && ADVANCE_KM[kind][era] > 0) base = RAIL_KM[era];
    else base = MARCH_KM[kind][era];
  }
  const forced = troop.task.forced && base !== RAIL_KM[era] ? FORCED_PACE : 1;
  const ground = region >= 0 ? 1 / (1 + TERRAIN_SLOW_PER_LEVEL * run.terrain[region]) : 1;
  return base * troop.speed * forced * ground * stockFactor(troop, STARVED_PACE) * tiredFactor(troop);
};

// The enemy formations a place is in contact with: those within CONTACT_KM that are standing their ground.
export const inContactAt = (run, troop, lng, lat) => {
  const reach = CONTACT_KM[run.era];
  const found = [];
  for (const region of run.atlas.regionsNear(lng, lat, reach)) {
    for (const other of run.byRegion.get(region) ?? []) {
      if (other.gone || other.out || !run.relations.hostile(troop.owner, other.owner)) continue;
      if (kmBetween(lng, lat, other.lng, other.lat, run.atlas.measure) <= reach) found.push(other);
    }
  }
  return found;
};

const planRoute = (run, troop, goal) => {
  const route = findRoute(run.atlas, { lng: troop.lng, lat: troop.lat, region: troop.region }, { lng: goal[0], lat: goal[1] }, {
    enter: (region) => mayStand(run, troop, region),
    cost: (region) => 1 + TERRAIN_SLOW_PER_LEVEL * run.terrain[region],
  });
  troop.route = route;
  troop.leg = 0;
  troop.routeGoal = goal;
  return route;
};

// One formation's day on the road. Sets where it is, how far it went, and
// what stopped it: `pinned` (the enemy), `wall` (a fortified line), `stuck` (no way).
const marchOne = (run, troop) => {
  const { atlas } = run;
  const { measure } = atlas;
  const { task } = troop;
  troop.pinned = false;
  troop.stuck = "";
  troop.forced = task.forced;
  if (!task.goal || troop.region < 0) return;
  if (kmBetween(troop.lng, troop.lat, task.goal[0], task.goal[1], measure) <= ARRIVED_KM) {
    troop.route = null;
    return;
  }
  const leaving = task.kind === "back";
  // In contact already: it stays where it is and fights, or stands off.
  if (!leaving && run.danger.get(troop.key)?.[troop.region] === 1 && inContactAt(run, troop, troop.lng, troop.lat).length > 0) {
    troop.pinned = true;
    return;
  }
  let route = troop.route;
  if (!route || !troop.routeGoal || kmBetween(troop.routeGoal[0], troop.routeGoal[1], task.goal[0], task.goal[1], measure) > SAME_GOAL_KM) route = planRoute(run, troop, task.goal);
  if (!route) {
    troop.stuck = "there is no way overland to where it was sent";
    return;
  }
  const bars = (line) => run.standing(line) && run.relations.hostile(troop.owner, line.owner);
  const step = CONTACT_KM[run.era] / 2;
  let share = 1;
  troop.wall = null;
  while (share > 1e-6 && troop.leg + 1 < route.points.length) {
    const region = route.regions[troop.leg];
    const pace = paceIn(run, troop, region);
    if (!(pace > 0)) {
      if (region >= 0 && troop.stock <= 0) troop.stuck = "it has no supply left to go forward on";
      break;
    }
    const end = route.points[troop.leg + 1];
    const left = kmBetween(troop.lng, troop.lat, end[0], end[1], measure);
    const reach = Math.min(left, pace * share);
    const watch = region >= 0 && !leaving && run.danger.get(troop.key)?.[region] === 1;
    // Watching for the enemy it goes a little at a time; with nobody about, the day's stretch in one.
    const pieces = watch || run.lines.length > 0 ? Math.max(1, Math.ceil(reach / step)) : 1;
    let gone = 0;
    let halted = false;
    for (let piece = 1; piece <= pieces; piece += 1) {
      const upTo = (reach * piece) / pieces;
      const next = left > 0 ? pointBetween(troop.lng, troop.lat, end[0], end[1], Math.min(1, (upTo - gone) / (left - gone)), measure) : end;
      if (run.lines.length > 0) {
        const barrier = barrierBetween(run.lines, [troop.lng, troop.lat], next, bars, measure);
        if (barrier) {
          troop.wall = { line: barrier.line, stretch: barrier.stretch };
          halted = true;
          break;
        }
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
      const into = troop.leg < route.regions.length ? route.regions[troop.leg] : troop.region;
      const entered = into >= 0 ? into : atlas.regionAt(troop.lng, troop.lat);
      if (entered >= 0 && entered !== troop.region) run.entered(troop, entered);
      if (entered >= 0) troop.region = entered;
    }
  }
  if (troop.leg + 1 >= route.points.length) troop.route = null;
};

// The day's marching, every formation in the order of the list.
export const moveTroops = (run) => {
  for (const troop of run.troops) {
    if (troop.gone) continue;
    troop.moved = 0;
    marchOne(run, troop);
  }
};
