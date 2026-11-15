/*! Open Historia — forces: what each formation is to do today, read from its orders © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so troops can go anywhere and dont inherently take territory but do
// when they are told to" (the owner, 2026-11-14). In the old engine a troop
// painted the ground it stood on, so moving and conquering were one act, and
// there was nothing an order could say that was only one of them.
//
// Here an order says which. Each morning every order still open is read into
// a task for each formation under it:
//
//   move      go to a place. No ground changes hands, whose ever it is. It
//             fights what bars its way only if the order says to (`engage`)
//   take      take ground. With regions named: it goes to one, fights
//             whoever of the enemy stands in it, and makes the region its own
//             patch by patch, standing while the ground round it becomes its
//             own and then moving on to ground not yet taken (taking.js). With
//             no region named but a place to go to: an advance, taking the
//             ground it covers on its way there. Only this order, and only on
//             ground of a holder its country is at war with, changes who holds
//             anything
//   attack    seek the enemy's formations and fight them: those in the
//             regions named, or round a place, or one country's wherever they
//             are in reach. Nothing is taken: a battle fought to beat an army
//   hold      stand, at a place or where it is, and fight what comes at it
//   dig       the same, digging in as deep as field works go
//   man       stand along a fortified line, spread evenly down it
//   withdraw  break off and go to a place, fighting nobody on the way
//
// A formation under no order stands where it is and defends itself. One that
// has been broken falls back toward ground its own side holds, whatever its
// order says, until it has rallied.
//
// An order knows what became of it: it is under way while its formations
// work at it, done when there is nothing left of it to do, and stopped, with
// the reason said, when it cannot be done.
//
// Pure, and runs in bare node.

import { ARRIVED_KM, ATTACK_STOP, SPREAD_KM, TAKE_KM, TAKE_SPREAD_MOST_KM } from "./constants.js";
import { cosine, kmBetween, offsetBy, sine } from "./globe.js";
import { takeable, whollyOurs } from "./taking.js";
import { placeOnLine } from "./works.js";

// How far an attack order with no regions named looks for the enemy.
export const HUNT_KM = 300;
// The turn of the spiral formations sent to one place stand on round it, in radians.
const SPIRAL_TURN = 2.399963229728653;

const STANDING = Object.freeze({ kind: "stand", goal: null, region: -1, regions: null, prey: null, engage: false, forced: false, deep: false, trespass: false });

// The place the `index`th of several formations sent to one place stands at:
// the first on it, the rest on a spiral round it. A place that would be in the
// sea, or in another region than the one aimed at, is given up for the place itself.
export const spreadPlace = (run, to, index) => {
  if (index === 0) return to;
  const radius = SPREAD_KM[run.era] * Math.sqrt(index);
  const place = offsetBy(to[0], to[1], radius * cosine(index * SPIRAL_TURN), radius * sine(index * SPIRAL_TURN), run.atlas.measure);
  const wanted = run.atlas.regionAt(to[0], to[1]);
  return wanted >= 0 && run.atlas.regionAt(place[0], place[1]) === wanted ? place : to;
};

// The place in a region a formation sent to take it makes for first: its largest town, else a place inside it.
export const takePlace = (run, region) => run.townOf[region] ?? run.atlas.regions[region].at;

const close = (run, order, state, reason) => {
  order.state = state;
  order.reason = reason;
  order.closed = run.dateOf(run.day);
  for (const troop of order.troops) troop.orderId = "";
  run.say({ k: "order", order: order.id, owner: order.owner, state, reason, what: order.kind });
};

const nearestOf = (run, troop, others) => {
  let best = null;
  let least = Infinity;
  for (const other of others) {
    const km = kmBetween(troop.lng, troop.lat, other.lng, other.lat, run.atlas.measure);
    if (km < least || (km === least && best && other.at < best.at)) {
      least = km;
      best = other;
    }
  }
  return best;
};

// How far apart two places of one region are, on that region's own scale (cheap: asked thousands of times a day).
const apartIn = (run, region, ax, ay, bx, by) => {
  const { kx, ky } = run.atlas.regions[region];
  let across = ax - bx;
  if (!run.atlas.measure.flat) across = across > 180 ? across - 360 : across < -180 ? across + 360 : across;
  const dx = across * kx;
  const dy = (ay - by) * ky;
  return Math.sqrt(dx * dx + dy * dy);
};

// The next place of a region for a formation taking it to make for: the nearest
// place of it its side does not yet hold that no other formation is already
// making for. null when its side holds all of it.
const nextPlace = (run, troop, region, aimed) => {
  const key = `${region}|${troop.key}`;
  let open = run.openPlaces.get(key);
  if (!open) {
    open = run.ground.openPlaces(region, (name) => Boolean(name) && run.relations.together(troop.owner, name));
    run.openPlaces.set(key, open);
  }
  if (open.length === 0) return null;
  const others = aimed.get(region) ?? aimed.set(region, []).get(region);
  const apart = 2 * TAKE_KM[run.era];
  let best = -1;
  let least = Infinity;
  let anyBest = -1;
  let anyLeast = Infinity;
  for (let at = 0; at < open.length; at += 2) {
    const km = troop.region === region ? apartIn(run, region, troop.lng, troop.lat, open[at], open[at + 1]) : kmBetween(troop.lng, troop.lat, open[at], open[at + 1], run.atlas.measure);
    if (km < anyLeast) {
      anyLeast = km;
      anyBest = at;
    }
    if (km >= least) continue;
    let clash = false;
    for (let other = 0; other < others.length && !clash; other += 2) clash = apartIn(run, region, open[at], open[at + 1], others[other], others[other + 1]) < apart;
    if (clash) continue;
    least = km;
    best = at;
  }
  const pick = best >= 0 ? best : anyBest;
  others.push(open[pick], open[pick + 1]);
  return [open[pick], open[pick + 1]];
};

const taskOfTake = (run, order) => {
  const { atlas, ground, relations, era } = run;
  const wanted = order.regions.map((id) => atlas.indexOf.get(id)).filter((region) => region !== undefined);
  const forced = order.pace === "forced";
  // No region named: an advance. It takes the ground it covers on its way to where it is sent, and stands there.
  if (wanted.length === 0) {
    if (!order.to) {
      close(run, order, "stopped", "no region of the map was named to take, and nowhere to advance to");
      return;
    }
    let arrived = true;
    order.troops.forEach((troop, index) => {
      const goal = spreadPlace(run, order.to, index);
      if (kmBetween(troop.lng, troop.lat, goal[0], goal[1], atlas.measure) > ARRIVED_KM) arrived = false;
      troop.task = { kind: "take", goal, region: -1, regions: null, prey: null, engage: true, forced, deep: false, trespass: order.trespass };
    });
    order.state = arrived ? "standing" : "under-way";
    return;
  }
  const open = wanted.filter((region) => !whollyOurs(run, order.owner, region) && takeable(run, order.owner, region));
  if (open.length === 0) {
    const barred = wanted.filter((region) => !whollyOurs(run, order.owner, region));
    if (barred.length > 0) close(run, order, "stopped", `not at war with ${run.holders.holder(barred[0])}, who holds ${atlas.regions[barred[0]].name}`);
    else close(run, order, "done", "every region named is held");
    return;
  }
  const named = new Set(wanted);
  const load = new Map(open.map((region) => [region, 0]));
  const aimed = new Map();
  const friend = (name) => Boolean(name) && relations.together(order.owner, name);
  for (const troop of order.troops) {
    // The nearest region still to be taken, counted farther the more are already sent at it.
    let target = open[0];
    let least = Infinity;
    for (const region of open) {
      const place = takePlace(run, region);
      const weight = (troop.region === region ? 0 : kmBetween(troop.lng, troop.lat, place[0], place[1], atlas.measure)) * (1 + 0.5 * load.get(region)) + 30 * load.get(region);
      if (weight < least) {
        least = weight;
        target = region;
      }
    }
    load.set(target, load.get(target) + 1);
    const defenders = (run.byRegion.get(target) ?? []).filter((other) => !other.gone && !other.out && relations.hostile(troop.owner, other.owner));
    const prey = troop.region === target && defenders.length > 0 ? nearestOf(run, troop, defenders) : null;
    let goal;
    if (prey) {
      goal = [prey.lng, prey.lat];
      troop.sweepGoal = null;
    } else if (troop.region !== target) {
      goal = takePlace(run, target);
      troop.sweepGoal = null;
    } else {
      // In the region: it makes for ground not yet its side's, stands there while the ground round it becomes
      // its own, and when that patch is as wide as one formation holds, moves on to the next.
      const kept = troop.sweepGoal;
      const there = kept && apartIn(run, target, troop.lng, troop.lat, kept[0], kept[1]) <= ARRIVED_KM;
      if (there && troop.spread < TAKE_SPREAD_MOST_KM[era] * 0.98) goal = null;
      else if (kept && !there && !friend(ground.holderAt(kept[0], kept[1], target))) goal = kept;
      else {
        troop.sweepGoal = nextPlace(run, troop, target, aimed);
        goal = troop.sweepGoal;
      }
    }
    troop.task = { kind: "take", goal, region: target, regions: named, prey, engage: true, forced, deep: false, trespass: order.trespass };
  }
  order.state = "under-way";
};

const taskOfAttack = (run, order) => {
  const { atlas, relations } = run;
  const regions = new Set(order.regions.map((id) => atlas.indexOf.get(id)).filter((region) => region !== undefined));
  const scoped = regions.size > 0 || Boolean(order.to) || Boolean(order.target);
  const target = order.target.toLowerCase();
  const prey = run.troops.filter((other) => !other.gone && other.region >= 0 && relations.hostile(order.owner, other.owner)
    && (!target || other.key === target)
    && (regions.size === 0 || regions.has(other.region))
    && (!order.to || regions.size > 0 || kmBetween(order.to[0], order.to[1], other.lng, other.lat, atlas.measure) <= HUNT_KM));
  let any = false;
  for (const troop of order.troops) {
    const found = nearestOf(run, troop, scoped ? prey : prey.filter((other) => kmBetween(troop.lng, troop.lat, other.lng, other.lat, atlas.measure) <= HUNT_KM));
    if (!found) {
      troop.task = STANDING;
      continue;
    }
    any = true;
    troop.task = { kind: "hunt", goal: [found.lng, found.lat], region: -1, regions: null, prey: found, engage: true, forced: order.pace === "forced", deep: false, trespass: order.trespass };
  }
  if (any) order.state = "under-way";
  else close(run, order, "done", "no enemy formation is left there to fight");
};

const taskOfPlace = (run, order, kind) => {
  const { atlas } = run;
  let arrived = true;
  order.troops.forEach((troop, index) => {
    const goal = order.to ? spreadPlace(run, order.to, index) : null;
    if (goal && kmBetween(troop.lng, troop.lat, goal[0], goal[1], atlas.measure) > ARRIVED_KM) arrived = false;
    troop.task = { kind, goal, region: -1, regions: null, prey: null, engage: kind === "go" && order.engage, forced: order.pace === "forced", deep: order.kind === "dig", trespass: order.trespass };
  });
  // A move or a withdrawal is over when everybody is there. Standing somewhere is never over.
  if (kind === "stand") order.state = arrived ? "standing" : "under-way";
  else if (arrived) close(run, order, "done", order.to ? "arrived" : "nowhere was named to go to");
  else order.state = "under-way";
};

const taskOfMan = (run, order) => {
  const line = run.lines.find((other) => other.id === order.line);
  if (!line) {
    close(run, order, "stopped", "the fortified line it was to man is not on the map");
    return;
  }
  if (!run.relations.together(order.owner, line.owner)) {
    close(run, order, "stopped", `the line is ${line.owner}'s`);
    return;
  }
  let arrived = true;
  order.troops.forEach((troop, index) => {
    const goal = placeOnLine(line, ((index + 0.5) * line.total) / order.troops.length, run.atlas.measure);
    if (kmBetween(troop.lng, troop.lat, goal[0], goal[1], run.atlas.measure) > ARRIVED_KM) arrived = false;
    troop.task = { kind: "stand", goal, region: -1, regions: null, prey: null, engage: false, forced: order.pace === "forced", deep: true, trespass: order.trespass };
  });
  order.state = arrived ? "standing" : "under-way";
};

// The morning's reading of every order into tasks. Orders with nobody left under them are closed.
export const assignTasks = (run) => {
  run.openPlaces = new Map();
  for (const troop of run.troops) troop.task = STANDING;
  for (const order of run.orders) {
    if (order.state !== "standing" && order.state !== "under-way") continue;
    order.troops = order.troops.filter((troop) => !troop.gone && troop.orderId === order.id);
    if (order.troops.length === 0) {
      close(run, order, "stopped", "none of the formations it was given to is left under it");
      continue;
    }
    if (order.kind === "take") taskOfTake(run, order);
    else if (order.kind === "attack") taskOfAttack(run, order);
    else if (order.kind === "move") taskOfPlace(run, order, "go");
    else if (order.kind === "withdraw") taskOfPlace(run, order, "back");
    else if (order.kind === "man") taskOfMan(run, order);
    else taskOfPlace(run, order, "stand");
    // An attack its formations are too weak to press is said so, once, and they stand.
    if ((order.kind === "take" || order.kind === "attack") && order.state === "under-way" && order.troops.every((troop) => troop.strength < ATTACK_STOP)) {
      for (const troop of order.troops) troop.task = STANDING;
      close(run, order, "stopped", "its formations are too weak to go on attacking");
    }
  }
  // A broken formation falls back, whatever it was told.
  for (const troop of run.troops) {
    if (troop.gone || !troop.out) continue;
    troop.task = { kind: "back", goal: troop.refuge ?? null, region: -1, regions: null, prey: null, engage: false, forced: false, deep: false, trespass: true };
  }
};
