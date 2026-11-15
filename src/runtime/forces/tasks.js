/*! Open Historia — forces: what each formation is to do today, read from its orders © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so troops can go anywhere and dont inherently take territory but do
// when they are told to" (the owner, 2026-11-14). In the old engine a troop
// painted the ground it stood on, so moving and conquering were one act, and
// there was nothing an order could say that was only one of them.
//
// Here the two are told apart. What a formation does in general is its mode
// (state.js: at ease, stationed, defending, attacking, conquering), and the
// engine goes by that wherever the formation is. An order only says where.
// Each morning every order still open is read into a task for each formation
// under it:
//
//   move      go to a place, or form up along a line drawn on the map. Sent
//             to one place, formations that are conquering go abreast, a
//             breadth apart, and arrive as a line across the way they came
//             (the rest follow in rows behind); others gather round the place
//   take      go through the regions named and take all of them: each
//             formation has a lane of the ground still to be taken, side by
//             side with the next one's. It goes for the enemy standing in its
//             lane first, then to the far end of it, so that the order's
//             formations cross the regions as a line. One whose lane is done
//             goes for the enemy still standing anywhere in them
//   attack    seek the enemy's formations and fight them: those in the
//             regions named, or round a place, or one country's wherever they
//             are in reach
//   hold, dig stand: at a place, along a line drawn on the map, or where it is
//   man       stand along a fortified line, spread evenly down it
//   withdraw  break off and go to a place, fighting nobody on the way
//
// A formation under no order stands where it is, unless it is attacking: then
// it goes for the nearest of the enemy within SEEK_KM. One that has been
// broken falls back toward ground its own side holds, whatever its order
// says, until it has rallied.
//
// An order knows what became of it: it is under way while its formations
// work at it, done when there is nothing left of it to do, and stopped, with
// the reason said, when it cannot be done.
//
// Pure, and runs in bare node.

import { ARRIVED_KM, ATTACK_STOP, SEEK_KM, SPREAD_KM, TAKE_KM } from "./constants.js";
import { bearingOf, cosine, homeLng, kmBetween, localKm, offsetBy, placeAlong, sine, unwrapLng, wayKm } from "./globe.js";
import { nameKey } from "./parties.js";
import { takeable, whollyOurs } from "./taking.js";
import { placeOnLine } from "./works.js";

// How far an attack order with no regions named looks for the enemy.
export const HUNT_KM = 300;
// How many formations go abreast toward one place; the rest follow in rows behind them.
export const ABREAST_MOST = 12;
// A formation is in its lane when ground of it still to be taken is no farther from it than this many breadths.
const LANE_ENTRY = 1.5;
// The turn of the spiral formations sent to one place stand on round it, in radians.
const SPIRAL_TURN = 2.399963229728653;
const RAD = 3.141592653589793 / 180;

const STANDING = Object.freeze({ kind: "stand", goal: null, region: -1, regions: null, prey: null, forced: false, trespass: false });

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

// The place in a region its largest town is at, else a place inside it.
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

// The middle of some places ([lng, lat] each).
const middleOf = (places, flat) => {
  const around = places[0][0];
  let x = 0;
  let y = 0;
  for (const [lng, lat] of places) {
    x += flat ? lng : unwrapLng(lng, around);
    y += lat;
  }
  return [flat ? x / places.length : homeLng(x / places.length), y / places.length];
};

// The way an order's formations face as they go: settled once, the first time
// the order is read, from where they stand toward where they are sent, and
// kept with the order. (A line that turned as it came would cross itself.)
const facing = (run, order, toward) => {
  if (Number.isFinite(order.bearing)) return order.bearing;
  const { measure } = run.atlas;
  const ashore = order.troops.filter((troop) => troop.region >= 0);
  const from = middleOf((ashore.length > 0 ? ashore : order.troops).map((troop) => [troop.lng, troop.lat]), measure.flat);
  order.bearing = kmBetween(from[0], from[1], toward[0], toward[1], measure) > ARRIVED_KM ? bearingOf(from[0], from[1], toward[0], toward[1], measure) : 0;
  return order.bearing;
};

// Where each of an order's formations is to stand when they are sent to one
// place as a line: abreast across the way they face, a breadth apart, those
// nearest the place in front and the rest in rows behind. Each keeps the
// side of the line it is already on, so nobody's way crosses another's.
const abreast = (run, order) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const { to } = order;
  const bearing = facing(run, order, to);
  const fx = sine(bearing * RAD);
  const fy = cosine(bearing * RAD);
  const gap = 2 * TAKE_KM[era];
  const placed = order.troops.map((troop, index) => {
    const [x, y] = localKm(troop.lng, troop.lat, to[0], to[1], measure);
    return { index, at: troop.at, across: x * fy - y * fx, along: x * fx + y * fy };
  });
  const front = [...placed].sort((one, other) => other.along - one.along || one.at - other.at);
  const goals = new Array(order.troops.length).fill(null);
  for (let row = 0; row * ABREAST_MOST < front.length; row += 1) {
    const rank = front.slice(row * ABREAST_MOST, (row + 1) * ABREAST_MOST).sort((one, other) => one.across - other.across || one.at - other.at);
    rank.forEach((entry, slot) => {
      const across = (slot - (rank.length - 1) / 2) * gap;
      const back = row * gap;
      const place = offsetBy(to[0], to[1], across * fy - back * fx, -across * fx - back * fy, measure);
      goals[entry.index] = atlas.regionAt(place[0], place[1]) >= 0 ? place : to;
    });
  }
  return goals;
};

// Where each of an order's formations is to stand along a line drawn on the
// map: evenly down it, in the order they already stand along it.
const alongPath = (run, order) => {
  const { measure } = run.atlas;
  const { path } = order;
  const total = wayKm(path, measure);
  const nearestAlong = (troop) => {
    let best = 0;
    let least = Infinity;
    let before = 0;
    for (let leg = 0; leg + 1 < path.length; leg += 1) {
      const [bx, by] = localKm(path[leg + 1][0], path[leg + 1][1], path[leg][0], path[leg][1], measure);
      const [px, py] = localKm(troop.lng, troop.lat, path[leg][0], path[leg][1], measure);
      const length = bx * bx + by * by;
      let share = length > 0 ? (px * bx + py * by) / length : 0;
      share = share < 0 ? 0 : share > 1 ? 1 : share;
      const dx = px - bx * share;
      const dy = py - by * share;
      const km = Math.sqrt(dx * dx + dy * dy);
      const legKm = Math.sqrt(length);
      if (km < least) {
        least = km;
        best = before + legKm * share;
      }
      before += legKm;
    }
    return best;
  };
  const ranked = order.troops.map((troop, index) => ({ index, at: troop.at, along: nearestAlong(troop) })).sort((one, other) => one.along - other.along || one.at - other.at);
  const goals = new Array(order.troops.length).fill(null);
  ranked.forEach((entry, slot) => {
    const place = placeAlong(path, ((slot + 0.5) * total) / ranked.length, measure);
    goals[entry.index] = place ? [place.lng, place.lat] : null;
  });
  return goals;
};

// Where each formation of an order that names a place, or a line, is to go.
const goalsOf = (run, order) => {
  if (order.path) return alongPath(run, order);
  if (!order.to) return order.troops.map(() => null);
  if (order.troops.length > 1 && order.troops.some((troop) => troop.mode === "conquer")) return abreast(run, order);
  return order.troops.map((troop, index) => spreadPlace(run, order.to, index));
};

const taskOfTake = (run, order) => {
  const { atlas, ground, relations } = run;
  const { measure } = atlas;
  const wanted = order.regions.map((id) => atlas.indexOf.get(id)).filter((region) => region !== undefined);
  if (wanted.length === 0) {
    close(run, order, "stopped", "no region of the map was named to take");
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
  const friend = (name) => Boolean(name) && relations.together(order.owner, name);
  const forced = order.pace === "forced";
  const give = (troop, goal, prey) => {
    troop.task = { kind: "take", goal, region: goal ? goal[2] ?? prey?.region ?? -1 : -1, regions: named, prey, forced, trespass: order.trespass };
  };
  order.state = "under-way";
  // The regions gone at now are those that lie on the ground its side holds already (or that its formations
  // stand in): the ones beyond wait their turn, so that an advance takes the country in front of it before
  // the country behind that, and does not run a region ahead of its own supply. With none such (a region
  // named deep in the enemy's country), the nearest.
  const stood = new Set(order.troops.map((troop) => troop.region));
  const begun = (region) => friend(run.holders.holder(region)) || (ground.has(region) && ground.shareOf(region, friend) > 0);
  let wave = open.filter((region) => stood.has(region) || begun(region) || atlas.regions[region].links.some((at) => friend(run.holders.holder(atlas.links[at].a === region ? atlas.links[at].b : atlas.links[at].a))));
  if (wave.length === 0) {
    const ashore = order.troops.filter((troop) => troop.region >= 0);
    const from = middleOf((ashore.length > 0 ? ashore : order.troops).map((troop) => [troop.lng, troop.lat]), measure.flat);
    let nearest = open[0];
    let least = Infinity;
    for (const region of open) {
      const km = kmBetween(from[0], from[1], atlas.regions[region].at[0], atlas.regions[region].at[1], measure);
      if (km < least) {
        least = km;
        nearest = region;
      }
    }
    wave = [nearest];
  }
  // (The way they face is settled again when the regions gone at change.)
  const waveKey = wave.join(",");
  if (order.waveKey !== waveKey) {
    order.waveKey = waveKey;
    order.bearing = undefined;
  }
  // The ground still to be taken: the places of those regions that its side does not hold yet...
  const places = [];
  for (const region of wave) {
    const key = `${region}|${nameKey(order.owner)}`;
    let found = run.openPlaces.get(key);
    if (!found) {
      found = ground.openPlaces(region, friend);
      run.openPlaces.set(key, found);
    }
    for (let at = 0; at < found.length; at += 2) places.push([found[at], found[at + 1], region]);
  }
  // ...and the enemy still standing in them.
  const defenders = [];
  for (const region of wave) {
    for (const other of run.byRegion.get(region) ?? []) if (!other.gone && !other.out && relations.hostile(order.owner, other.owner)) defenders.push(other);
  }
  if (places.length === 0) {
    // Every place it is measured at is held: the rest falls once nobody of the enemy's stands in it.
    for (const troop of order.troops) {
      const prey = defenders.length > 0 ? nearestOf(run, troop, defenders) : null;
      troop.sweepGoal = null;
      give(troop, prey ? [prey.lng, prey.lat] : null, prey);
    }
    return;
  }
  // Each formation has a lane of that ground, side by side across the way they face.
  const middle = middleOf(places, measure.flat);
  const bearing = facing(run, order, middle);
  const fx = sine(bearing * RAD);
  const fy = cosine(bearing * RAD);
  const xs = new Float64Array(places.length);
  const ys = new Float64Array(places.length);
  const across = new Float64Array(places.length);
  let least = Infinity;
  let most = -Infinity;
  for (let at = 0; at < places.length; at += 1) {
    const [x, y] = localKm(places[at][0], places[at][1], middle[0], middle[1], measure);
    xs[at] = x;
    ys[at] = y;
    across[at] = x * fy - y * fx;
    if (across[at] < least) least = across[at];
    if (across[at] > most) most = across[at];
  }
  const ranked = order.troops.map((troop) => {
    const [x, y] = localKm(troop.lng, troop.lat, middle[0], middle[1], measure);
    return { troop, x, y, across: x * fy - y * fx };
  }).sort((one, other) => one.across - other.across || one.troop.at - other.troop.at);
  const width = (most - least) / ranked.length;
  const barring = defenders.map((other) => {
    const [x, y] = localKm(other.lng, other.lat, middle[0], middle[1], measure);
    return { other, across: x * fy - y * fx };
  });
  ranked.forEach(({ troop, x, y }, lane) => {
    const from = lane === 0 ? -Infinity : least + lane * width;
    const upTo = lane === ranked.length - 1 ? Infinity : least + (lane + 1) * width;
    // The enemy standing in its lane comes first: nobody takes ground with him left behind it.
    const inLane = barring.filter((entry) => entry.across >= from && entry.across < upTo).map((entry) => entry.other);
    if (inLane.length > 0) {
      const prey = nearestOf(run, troop, inLane);
      troop.sweepGoal = null;
      give(troop, [prey.lng, prey.lat], prey);
      return;
    }
    // It keeps to the place it was making for while that is still to be taken.
    const kept = troop.sweepGoal;
    if (kept && kmBetween(troop.lng, troop.lat, kept[0], kept[1], measure) > ARRIVED_KM && !friend(ground.holderAt(kept[0], kept[1], kept[2]))) {
      give(troop, kept, null);
      return;
    }
    // First into its lane, at the end of it nearest where it stands; then to the far end of it: the place of
    // its lane farthest from where it stands.
    let best = -1;
    let farthest = -1;
    let entry = -1;
    let entryKm = Infinity;
    let nearest = -1;
    let nearestKm = Infinity;
    for (let at = 0; at < places.length; at += 1) {
      const km = Math.sqrt((xs[at] - x) * (xs[at] - x) + (ys[at] - y) * (ys[at] - y));
      if (km < nearestKm) {
        nearestKm = km;
        nearest = at;
      }
      if (across[at] < from || across[at] >= upTo) continue;
      if (km < entryKm) {
        entryKm = km;
        entry = at;
      }
      if (km > farthest) {
        farthest = km;
        best = at;
      }
    }
    if (best >= 0) {
      troop.sweepGoal = places[entryKm > LANE_ENTRY * TAKE_KM[run.era] ? entry : best];
      give(troop, troop.sweepGoal, null);
      return;
    }
    // Its own lane is taken: it goes for the enemy still in those regions, else to the nearest ground still open.
    const prey = defenders.length > 0 ? nearestOf(run, troop, defenders) : null;
    troop.sweepGoal = prey ? null : places[nearest];
    give(troop, prey ? [prey.lng, prey.lat] : places[nearest], prey);
  });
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
    troop.task = { kind: "hunt", goal: [found.lng, found.lat], region: -1, regions: null, prey: found, forced: order.pace === "forced", trespass: order.trespass };
  }
  if (any) order.state = "under-way";
  else close(run, order, "done", "no enemy formation is left there to fight");
};

const taskOfPlace = (run, order, kind) => {
  const { atlas } = run;
  const goals = goalsOf(run, order);
  let arrived = true;
  order.troops.forEach((troop, index) => {
    const goal = goals[index];
    if (goal && kmBetween(troop.lng, troop.lat, goal[0], goal[1], atlas.measure) > ARRIVED_KM) arrived = false;
    troop.task = { kind, goal, region: -1, regions: null, prey: null, forced: order.pace === "forced", trespass: order.trespass };
  });
  // A move or a withdrawal is over when everybody is there. Standing somewhere is never over.
  if (kind === "stand") order.state = arrived ? "standing" : "under-way";
  else if (arrived) close(run, order, "done", order.to || order.path ? "arrived" : "nowhere was named to go to");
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
    troop.task = { kind: "stand", goal, region: -1, regions: null, prey: null, forced: order.pace === "forced", trespass: order.trespass };
  });
  order.state = arrived ? "standing" : "under-way";
};

// The morning's reading of every order into tasks. Orders with nobody left under them are closed.
export const assignTasks = (run) => {
  const { atlas, relations } = run;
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
  // One that is attacking, under no order, goes for the nearest of the enemy within reach of it.
  const seek = SEEK_KM[run.era];
  for (const troop of run.troops) {
    if (troop.gone || troop.out || troop.region < 0 || troop.mode !== "attack" || troop.task !== STANDING || troop.strength < ATTACK_STOP || !relations.atWar(troop.owner)) continue;
    let best = null;
    let least = seek;
    for (const region of atlas.regionsNear(troop.lng, troop.lat, seek)) {
      for (const other of run.byRegion.get(region) ?? []) {
        if (other.gone || !relations.hostile(troop.owner, other.owner)) continue;
        const km = kmBetween(troop.lng, troop.lat, other.lng, other.lat, atlas.measure);
        if (km < least || (km === least && best && other.at < best.at)) {
          least = km;
          best = other;
        }
      }
    }
    if (best) troop.task = { kind: "hunt", goal: [best.lng, best.lat], region: -1, regions: null, prey: best, forced: false, trespass: false };
  }
  // A broken formation falls back, whatever it was told.
  for (const troop of run.troops) {
    if (troop.gone || !troop.out) continue;
    troop.task = { kind: "back", goal: troop.refuge ?? null, region: -1, regions: null, prey: null, forced: false, trespass: true };
  }
};
