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
//             (the rest follow in rows behind); others gather round the place.
//             Sent along a way drawn on the map (`via`), each goes to each
//             place on it in turn, by itself and at its own pace, a little to
//             one side of the way as it comes (those conquering, each in its
//             own lane of the line they will end in), and on to the place it
//             ends at.
//             Sent in an advance (`arrows`), each along its own arrow, by the
//             place it turns at, to its own place at the end of it
//   take      go through the regions named and take all of them. The ground
//             still to be taken is shared out in lanes, side by side, no more
//             of them than its breadth takes (a formation takes TAKE_KM to
//             each side of it): the formations nearest that ground have a
//             lane each, and go for the enemy standing in it first, then to
//             the far end of it, so that the order's formations cross the
//             regions as a line. The rest are its reserve: they go for the
//             enemy still standing in those regions, where fewer bear on him
//             than can, and otherwise follow the line in rows a breadth
//             behind it, to take the lane of one that is worn out or broken
//   attack    seek the enemy's formations and fight them: those in the
//             regions named, or round a place, or one country's wherever they
//             are in reach. Each goes for the nearest that fewer than
//             FRONTAGE are going for already, and keeps to him
//
// Formations that go for the same enemy formation form up round him (formUp):
// as many as can bear on him in front of him and on his flanks, the rest in
// rows behind. Nobody is sent to stand on the same spot as another: whatever
// sends formations to places, no two end their moves on one (standApart).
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
// An order the player gives to move or to take is his intent, not a rail: once
// its tasks are read, its formations look round them as one group and may turn
// aside on an errand (to strike an enemy beside the way, close a ring, help one
// of their own, take a weakly held town), within bounds he can count on, and
// the group keeps its front together (intent.js).
//
// Pure, and runs in bare node.

import { ARRIVED_KM, ATTACK_STOP, CONTACT_KM, FRONTAGE, LINE_GAP, MARCH_KM, SEEK_KM, SPREAD_KM, TAKE_KM, TIRED_ADVANCE, TIRED_ATTACK } from "./constants.js";
import { arcTan2, bearingOf, cosine, drawFrom, homeLng, kmBetween, localKm, offsetBy, placeAlong, sine, spiralStep, unwrapLng, wayKm } from "./globe.js";
import { ashore } from "./ashore.js";
import { fallBackPlace, holdTheLine, keepTheFront } from "./front.js";
import { followFront, held, stagingSide } from "./frontLine.js";
import { returnToFront } from "./frontReturn.js";
import { mayStand } from "./march.js";
import { intentDay, intentMorning, keepToIntent, note } from "./intent.js";
import { nameKey } from "./parties.js";
import { countryColumns } from "./countryOffensive.js";
import { isCountryOffensive } from "./armyCommand.js";
import { releaseTroop } from "./state.js";
import { foeTroopsOf } from "./nearby.js";
import { separationKm } from "./separation.js";
import { rulesFor, takeable, whollyOurs } from "./taking.js";
import { placeOnLine } from "./works.js";
import { ORDER_NOTE_TEXTS, ORDER_REASON_TEXTS, orderWords } from "./orderWords.js";

// How far an attack order with no regions named looks for the enemy.
export const HUNT_KM = 300;
// How many formations go abreast toward one place; the rest follow in rows behind them.
export const ABREAST_MOST = 12;
// A formation is in its lane when ground of it still to be taken is no farther from it than this many breadths.
const LANE_ENTRY = 1.5;
// Ground no farther behind a formation than this many breadths is beside it: what lies farther back the line has gone past.
const BESIDE = 0.25;
const RAD = 3.141592653589793 / 180;
// Nobody is sent to a place laid out by rule: each takes its own place near the one the order gives it, by
// chance ("make sure all troops move independantly and dynamically", the owner, 2026-11-15). How far off it,
// at most, as a share of the room between two of them; and how much of the order's first day each waits, at
// most, before it sets off.
const STRAY = 0.3;
const WAIT_MOST = 0.6;

const STANDING = Object.freeze({ kind: "stand", goal: null, region: -1, regions: null, prey: null, forced: false, trespass: false });

// What a formation makes of its place in an order, by chance: a number from -1 to 1, kept for the order's life
// (the same war, order and formation give the same, on every machine: drawn from the run's seed), so that it does not
// change its mind daily.
const strayOf = (run, order, troop, what) => 2 * drawFrom(`${run.seed}|${order.id}|${troop.id}|${what}`) - 1;

// The place the `index`th of several formations sent to one place stands at:
// the first on it, the rest round it, each at its own place on the golden
// spiral (`stray`: a formation's own chances, strayOf, to put it a little off
// the spiral). A place that would be in the sea, or in another region than the
// one aimed at, is given up for the place itself (and the morning's standApart
// then finds it one of its own).
export const spreadPlace = (run, to, index, stray = null) => {
  if (index === 0 && !stray) return to;
  // (The golden spiral everything gathered round one place is spread on: globe.js spiralStep.)
  const [east, north] = spiralStep(index, stray ? { turn: STRAY * 2 * stray.turn, out: 0.5 } : {});
  const step = SPREAD_KM[run.era] * (stray ? 1 + STRAY * stray.far : 1);
  const place = offsetBy(to[0], to[1], east * step, north * step, run.atlas.measure);
  const wanted = run.atlas.regionAt(to[0], to[1]);
  return wanted >= 0 && run.atlas.regionAt(place[0], place[1]) === wanted ? place : to;
};

// The place in a region its largest town is at, else a place inside it.
export const takePlace = (run, region) => run.townOf[region] ?? run.atlas.regions[region].at;

const close = (run, order, state, reason) => {
  order.state = state;
  order.reason = reason;
  order.closed = run.dateOf(run.day);
  for (const troop of order.troops) releaseTroop(run, troop, order);
  run.say({ k: "order", order: order.id, owner: order.owner, state, reason, what: order.kind });
};
export { close as closeOrder };

// The enemy a formation goes for, of those it may (`pool`, a Set), no farther off than `within`: the one it
// was going for already, while he is still among them; else the nearest that fewer than FRONTAGE are going
// for (no more than that bear on one in a day: combat.js), and where every one has as many, the nearest of
// all. Who goes for whom this morning is counted in run.upon. null where there is nobody.
const preyFor = (run, troop, pool, within = Infinity) => {
  const { measure } = run.atlas;
  const kept = troop.quarry;
  let found = kept && !kept.gone && pool.has(kept) && kmBetween(troop.lng, troop.lat, kept.lng, kept.lat, measure) <= within ? kept : null;
  if (!found) {
    let any = null;
    let anyKm = Infinity;
    let freeKm = Infinity;
    for (const other of pool) {
      const km = kmBetween(troop.lng, troop.lat, other.lng, other.lat, measure);
      if (km > within) continue;
      if (km < anyKm || (km === anyKm && any && other.at < any.at)) {
        anyKm = km;
        any = other;
      }
      if ((run.upon.get(other) ?? 0) < FRONTAGE && (km < freeKm || (km === freeKm && found && other.at < found.at))) {
        freeKm = km;
        found = other;
      }
    }
    found = found ?? any;
  }
  troop.quarry = found;
  if (found) run.upon.set(found, (run.upon.get(found) ?? 0) + 1);
  return found;
};

// Each of some formations given the enemy it goes for, of a pool: those that were going for one of them
// already first, so that the others go where fewer are. `give(troop, prey)` is told each, prey or none.
const huntAmong = (run, troops, pool, give, within = Infinity) => {
  const keeps = (troop) => Boolean(troop.quarry) && !troop.quarry.gone && pool.has(troop.quarry);
  for (const troop of troops) if (keeps(troop)) give(troop, preyFor(run, troop, pool, within));
  for (const troop of troops) if (!keeps(troop)) give(troop, preyFor(run, troop, pool, within));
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
  // (Along a way drawn on the map they come in along its last stretch.)
  const from = Array.isArray(order.via) && order.via.length > 0
    ? order.via[order.via.length - 1]
    : middleOf((ashore.length > 0 ? ashore : order.troops).map((troop) => [troop.lng, troop.lat]), measure.flat);
  order.bearing = kmBetween(from[0], from[1], toward[0], toward[1], measure) > ARRIVED_KM ? bearingOf(from[0], from[1], toward[0], toward[1], measure) : 0;
  return order.bearing;
};

// Where each of an order's formations is to stand when they are sent to one
// place as a line: abreast across the way they face, about a breadth apart,
// those nearest the place in front and the rest in rows behind, each a little
// ahead or behind, to one side or the other, as it comes. Each has its lane,
// as far across the way as it will stand (lanesOf), and keeps it: a row is
// those of each lane nearest the place, so overtaking one another on the way
// moves nobody out of his lane.
const abreast = (run, order) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const { to } = order;
  const bearing = facing(run, order, to);
  const fx = sine(bearing * RAD);
  const fy = cosine(bearing * RAD);
  const gap = LINE_GAP * TAKE_KM[era];
  const lanes = lanesOf(run, order, fx, fy);
  const byLane = new Map();
  order.troops.forEach((troop, index) => {
    const [x, y] = localKm(troop.lng, troop.lat, to[0], to[1], measure);
    const lane = lanes[troop.id];
    const entry = { index, troop, at: troop.at, along: x * fx + y * fy };
    if (byLane.has(lane)) byLane.get(lane).push(entry);
    else byLane.set(lane, [entry]);
  });
  const goals = new Array(order.troops.length).fill(null);
  for (const [lane, entries] of byLane) {
    entries.sort((one, other) => other.along - one.along || one.at - other.at);
    entries.forEach((entry, row) => {
      const across = lane + STRAY * strayOf(run, order, entry.troop, "across") * gap;
      const back = (row + STRAY * strayOf(run, order, entry.troop, "back")) * gap;
      const place = offsetBy(to[0], to[1], across * fy - back * fx, -across * fx - back * fy, measure);
      goals[entry.index] = atlas.regionAt(place[0], place[1]) >= 0 ? place : to;
    });
  }
  return goals;
};

// Each formation's lane in a line sent to one place: how far across the way it faces it goes, in kilometres to the
// right of the place. No more than ABREAST_MOST lanes, a breadth apart, the middle one on the place; the formations
// shared out among them in the order they stand across the way, so that each keeps the side it is on and nobody's
// way crosses another's. Settled the first time the order is read, and kept with it (`lanes`).
const lanesOf = (run, order, fx, fy) => {
  if (order.lanes && order.troops.every((troop) => Number.isFinite(order.lanes[troop.id]))) return order.lanes;
  const { to } = order;
  const gap = LINE_GAP * TAKE_KM[run.era];
  const ranked = order.troops.map((troop) => {
    const [x, y] = localKm(troop.lng, troop.lat, to[0], to[1], run.atlas.measure);
    return { troop, across: x * fy - y * fx };
  }).sort((one, other) => one.across - other.across || one.troop.at - other.troop.at);
  const count = Math.min(ABREAST_MOST, ranked.length);
  const lanes = {};
  ranked.forEach(({ troop }, rank) => {
    const lane = Math.floor((rank * count) / ranked.length);
    lanes[troop.id] = Math.round((lane - (count - 1) / 2) * gap * 100) / 100;
  });
  order.lanes = lanes;
  return lanes;
};

// Where each of an order's formations is to stand along a line drawn on the
// map: spread down it, in the order they already stand along it, each a little
// up or down it and to one side of it from its even share, as it comes.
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
  const ranked = order.troops.map((troop, index) => ({ index, troop, at: troop.at, along: nearestAlong(troop) })).sort((one, other) => one.along - other.along || one.at - other.at);
  const goals = new Array(order.troops.length).fill(null);
  const share = total / ranked.length;
  const aside = TAKE_KM[run.era];
  ranked.forEach((entry, slot) => {
    const km = Math.min(total, Math.max(0, (slot + 0.5 + STRAY * strayOf(run, order, entry.troop, "along")) * share));
    const place = placeAlong(path, km, measure);
    if (!place) return;
    // (To one side of the line, across its own stretch of it.)
    const leg = Math.min(path.length - 2, Math.max(0, place.leg));
    const [lx, ly] = localKm(path[leg + 1][0], path[leg + 1][1], path[leg][0], path[leg][1], measure);
    const length = Math.sqrt(lx * lx + ly * ly);
    const off = STRAY * aside * strayOf(run, order, entry.troop, "aside");
    const moved = length > 0 ? offsetBy(place.lng, place.lat, (ly / length) * off, (-lx / length) * off, measure) : [place.lng, place.lat];
    goals[entry.index] = run.atlas.regionAt(moved[0], moved[1]) >= 0 ? moved : [place.lng, place.lat];
  });
  return goals;
};

// Where each formation of an order that gives each its own place is to stand (a formation the player drew in the
// war room: formationShape.js): its own place, a little off it to one side or the other as it comes, as anybody
// sent to a place takes his own place near it. Where that would be in the sea, the place itself; one with no place
// of its own goes where the rest of the order puts it.
const ownPlaces = (run, order, goals) => {
  const { measure } = run.atlas;
  const gap = LINE_GAP * TAKE_KM[run.era];
  return order.troops.map((troop, index) => {
    const slot = order.slots[troop.id];
    if (!slot) return goals[index];
    const moved = offsetBy(slot[0], slot[1], STRAY * gap * strayOf(run, order, troop, "east") / 2, STRAY * gap * strayOf(run, order, troop, "north") / 2, measure);
    return run.atlas.regionAt(moved[0], moved[1]) >= 0 ? moved : slot;
  });
};

// The way each formation of an order sent along a way drawn on the map still has to go: each place on the way it
// has not got to yet (`passed` counts those it has), in turn, and then its own place at the end (`ends`, as the
// rest of the order puts it there). At each place on the way it makes for its own place, a little to one side of
// the way, as it comes, so that those going together do not tread one spot; where that would be in the sea, the
// place itself.
//
// Formations that are conquering go along the way as the front they will stand in at its end (abreast): each in
// its own lane across the way (lanesOf), so that the ground they take on the way is as broad as their line. (They
// went along it a few kilometres to either side of it, one behind another, and a hundred formations sent across
// the Rio Grande along one way took one strip of Mexico a formation broad.) A lane's place in the sea, or on
// ground the formation may not go onto, is given up for the place on the way itself.
export const wayAhead = (run, order, ends) => {
  const { measure } = run.atlas;
  const { via, to } = order;
  const aside = STRAY * TAKE_KM[run.era];
  return order.troops.map((troop, index) => {
    const ahead = [];
    const lane = laneOf(order, troop);
    for (let at = order.passed?.[troop.id] ?? 0; at < via.length; at += 1) {
      const point = via[at];
      // (Across the way as it runs there: from the place before this one to the place after it.)
      const before = via[at - 1] ?? point;
      const after = via[at + 1] ?? to ?? point;
      const [lx, ly] = localKm(after[0], after[1], before[0], before[1], measure);
      const length = Math.sqrt(lx * lx + ly * ly);
      const off = lane + aside * strayOf(run, order, troop, "aside");
      const moved = length > 0 ? offsetBy(point[0], point[1], (ly / length) * off, (-lx / length) * off, measure) : point;
      const region = run.atlas.regionAt(moved[0], moved[1]);
      ahead.push(region >= 0 && (lane === 0 || region === run.atlas.regionAt(point[0], point[1]) || mayGo(run, troop, order, region)) ? moved : point);
    }
    if (ends[index]) ahead.push(ends[index]);
    return ahead;
  });
};

// How far to the right of the way (in kilometres; to the left below 0) a formation goes along it: its lane, where
// it is conquering and the order has given it one (abreast); else 0.
const laneOf = (order, troop) => (troop.mode === "conquer" && Number.isFinite(order.lanes?.[troop.id]) ? order.lanes[troop.id] : 0);

// Whether a formation may go onto a region's ground under an order (march.js mayStand, as its task will have it).
const mayGo = (run, troop, order, region) => mayStand(run, { owner: troop.owner, task: { kind: "go", trespass: order.trespass } }, region);

// The way each formation of an advance still has to go, where each has an arrow of its own (the war room's Advance:
// advance.js): the places its arrow turns at that it has not got to yet (`passed` counts those it has), and then its
// own place at the arrow's end (`ends`, as its place in the order puts it). One with no arrow of its own goes
// straight to its place.
export const arrowsAhead = (order, ends) => order.troops.map((troop, index) => {
  const arrow = order.arrows[troop.id];
  // (An arrow is from where it stood, by each turn, to its end: the turns are what lie between.)
  const ahead = Array.isArray(arrow) ? arrow.slice(1 + (order.passed?.[troop.id] ?? 0), -1) : [];
  if (ends[index]) ahead.push(ends[index]);
  return ahead;
});

// Where each formation of an order that names a place, or a line, is to go.
const goalsOf = (run, order) => {
  if (order.slots) return ownPlaces(run, order, order.troops.some((troop) => !order.slots[troop.id]) ? lineOrPlaceGoals(run, order) : []);
  return lineOrPlaceGoals(run, order);
};
const lineOrPlaceGoals = (run, order) => {
  if (order.path) return alongPath(run, order);
  if (!order.to) return order.troops.map(() => null);
  if (order.troops.length > 1 && order.troops.some((troop) => troop.mode === "conquer")) return abreast(run, order);
  if (order.troops.length === 1) return [order.to];
  return order.troops.map((troop, index) => spreadPlace(run, order.to, index, { far: strayOf(run, order, troop, "far"), turn: strayOf(run, order, troop, "turn") }));
};

// A country's territory can exceed the stored order's region list. Scope
// each morning's ordinary take tasks to the current reachable front. Hold
// disconnected columns in place, never order a sea crossing or a trespass.
const taskOfCountry = (run, order) => {
  if (!run.relations.hostile(order.owner, order.target)) return close(run, order, "stopped", ORDER_REASON_TEXTS.warOver);
  const columns = countryColumns(run, order.owner, order.target, order.troops);
  // A country order is drawn afresh each morning. Track today's bends
  // separately so yesterday's passage never skips a new one.
  const goals = [], slots = {}, arrows = {}, passed = {};
  let blocked = false;
  for (const { troops, regions } of columns) {
    const open = regions.filter(i => !whollyOurs(run, order.owner, i));
    if (!open.length) continue;
    const ids = open.filter(i => takeable(run, order.owner, i)).map(i => run.atlas.regions[i].id);
    if (!ids.length) { blocked = true; continue; }
    goals.push(...ids);
    const leg = { ...order, troops, regions: ids, trespass: false };
    taskOfTake(run, leg);
    for (const troop of troops) {
      const here = [troop.lng, troop.lat];
      const goal = troop.task?.goal;
      slots[troop.id] = goal ? endOf(troop.task).slice(0, 2) : here;
      if (!goal) continue;
      arrows[troop.id] = [here, goal.slice(0, 2), ...(troop.task.then ?? []).map(point => point.slice(0, 2))];
      if (troop.task.then?.length) troop.task.passing = passed;
    }
  }
  if (!goals.length) {
    if (blocked || order.troops.every(t => t.out)) return;
    // A disconnected column can lose its last land corridor overnight.
    // Its previous goal is still in enemy hands, so this is not a victory.
    const cutOff = order.regions.some(id => {
      const index = run.atlas.indexOf.get(id);
      return index !== undefined && nameKey(run.holders.holder(index)) === nameKey(order.target)
        && !whollyOurs(run, order.owner, index);
    });
    if (cutOff) return close(run, order, "stopped", ORDER_REASON_TEXTS.noWay);
    return close(run, order, "done", ORDER_REASON_TEXTS.landHeld);
  }
  order.state = "under-way";
  order.regions = goals;
  order.arrows = arrows;
  order.passed = passed;
  order.slots = slots;
};

const taskOfTake = (run, order) => {
  const { atlas, ground, relations } = run;
  const { measure } = atlas;
  const wanted = order.regions.map((id) => atlas.indexOf.get(id)).filter((region) => region !== undefined);
  if (wanted.length === 0) {
    close(run, order, "stopped", ORDER_REASON_TEXTS.noRegion);
    return;
  }
  const open = wanted.filter((region) => !whollyOurs(run, order.owner, region) && takeable(run, order.owner, region));
  if (open.length === 0) {
    const barred = wanted.filter((region) => !whollyOurs(run, order.owner, region));
    const holder = barred.length > 0 ? run.holders.holder(barred[0]) : "";
    // (A region the story has settled on the enemy stands as it left it for the rest of the period: director.js.)
    if (barred.length > 0 && run.driven.get(barred[0])?.settled && (run.relations.hostile(order.owner, holder) || run.relations.hostile(order.owner, run.holders.land(barred[0])))) {
      close(run, order, "stopped", orderWords(ORDER_REASON_TEXTS.heldByEvents, { region: run.regionName(barred[0]), holder }));
    } else if (barred.length > 0) close(run, order, "stopped", orderWords(ORDER_REASON_TEXTS.notAtWar, { holder, region: run.regionName(barred[0]) }));
    else close(run, order, "done", ORDER_REASON_TEXTS.allHeld);
    return;
  }
  const named = new Set(wanted);
  const friend = (name) => Boolean(name) && relations.together(order.owner, name);
  const forced = order.pace === "forced";
  const give = (troop, goal, prey) => {
    // Ground is taken by walking over it (taking.js): sent to ground still open that it stands at already (it
    // came there with nothing left to take it with), it goes on through it, the way the order faces.
    let way = goal;
    if (goal && !prey && kmBetween(troop.lng, troop.lat, goal[0], goal[1], measure) <= 2 * ARRIVED_KM) {
      const ahead = Number.isFinite(order.bearing) ? order.bearing : 0;
      for (const turn of [0, 180, 90, 270]) {
        const place = offsetBy(goal[0], goal[1], TAKE_KM[run.era] * sine((ahead + turn) * RAD), TAKE_KM[run.era] * cosine((ahead + turn) * RAD), measure);
        if (atlas.regionAt(place[0], place[1]) < 0) continue;
        way = [place[0], place[1], goal[2]];
        break;
      }
    }
    troop.task = { kind: "take", goal: way, region: way ? way[2] ?? prey?.region ?? -1 : -1, regions: named, prey, forced, trespass: order.trespass };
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
  const pool = new Set(defenders);
  const hunt = (troop, prey) => {
    troop.sweepGoal = null;
    give(troop, prey ? [prey.lng, prey.lat] : null, prey);
  };
  // (One on an errand off its way, intent.js, is not counted in the line until it is back.)
  // A staff or country advance can rotate tired formations while fresh
  // ones take their lanes. Keep their orders so they join again after rest.
  // Forced marches and explicit objectives still follow their own pace.
  const rotate = !forced && (order.by === "staff" || isCountryOffensive(order)) && run.input?.fatigue !== false;
  const present = order.troops.filter(troop => {
    if (troop.detour) return false;
    if (rotate && !troop.drive && !troop.out && troop.tired + 2 * (TIRED_ADVANCE + TIRED_ATTACK) > 1) {
      give(troop, null, null);
      return false;
    }
    return true;
  });
  if (places.length === 0) {
    // Every place it is measured at is held: the rest falls once nobody of the enemy's stands in it.
    huntAmong(run, present, pool, hunt);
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
  // No more lanes than the breadth of that ground takes: a formation takes a breadth of it, and one sent
  // where there is no room for it only stands on another. The lanes go to the formations nearest the ground
  // still to be taken, those fit to press first (one worn out or out of supply hands its lane on); the rest
  // are the order's reserve. (One that is broken is falling back, whatever the order says.)
  const gap = LINE_GAP * TAKE_KM[run.era];
  const standing = present.filter((troop) => !troop.out).map((troop) => {
    const [x, y] = localKm(troop.lng, troop.lat, middle[0], middle[1], measure);
    // (How near it is to that ground: the square of the kilometres, which ranks the same.)
    let near = Infinity;
    for (let at = 0; at < places.length; at += 1) {
      const square = (xs[at] - x) * (xs[at] - x) + (ys[at] - y) * (ys[at] - y);
      if (square < near) near = square;
    }
    return { troop, x, y, across: x * fy - y * fx, along: x * fx + y * fy, near, spent: troop.strength < ATTACK_STOP || troop.stock <= 0 ? 1 : 0 };
  });
  const lanes = Math.max(1, Math.min(standing.length, Math.ceil((most - least) / gap)));
  const ranked = [...standing].sort((one, other) => one.spent - other.spent || one.near - other.near || one.troop.at - other.troop.at).slice(0, lanes)
    .sort((one, other) => one.across - other.across || one.troop.at - other.troop.at);
  const leading = new Set(ranked.map((entry) => entry.troop));
  const width = (most - least) / Math.max(1, ranked.length);
  const barring = defenders.map((other) => {
    const [x, y] = localKm(other.lng, other.lat, middle[0], middle[1], measure);
    return { other, across: x * fy - y * fx };
  });
  // The places the order's formations make for today (in kilometres from the middle), and whether a place is
  // within half a line's spacing of one of them: two are never sent to one place.
  const chosen = [];
  const near = ([ox, oy], px, py) => (ox - px) * (ox - px) + (oy - py) * (oy - py) < 0.25 * gap * gap;
  ranked.forEach(({ troop, x, y }, lane) => {
    const from = lane === 0 ? -Infinity : least + lane * width;
    const upTo = lane === ranked.length - 1 ? Infinity : least + (lane + 1) * width;
    // The enemy standing in its lane comes first: nobody takes ground with him left behind it.
    const inLane = new Set(barring.filter((entry) => entry.across >= from && entry.across < upTo).map((entry) => entry.other));
    if (inLane.size > 0) {
      hunt(troop, preyFor(run, troop, inLane));
      return;
    }
    // It keeps to the place it was making for while that is still to be taken, and is not well behind it: ground
    // the line has gone past is the reserve's to see to, and falls by itself once it is cut off.
    // (Ahead of it is outward from where it stands: toward the nearest of the ground still to be taken, its own way
    // forward. One arrow for the whole order turned those on a curved front along it, or back on themselves; each now
    // faces straight out from its own stretch of the front, as the old engine's general advance did. Where it stands on
    // that ground already, the way the order faces. Settled the first time the formation is read for the regions gone at
    // now, and kept, as the order's own facing is: one that turned as it went would cross its own lane.)
    let nx = fx;
    let ny = fy;
    const outwardKey = `${order.id}|${order.waveKey}`;
    if (troop.outward?.key === outwardKey) [nx, ny] = troop.outward.way;
    else {
      let least = Infinity;
      let near = -1;
      for (let at = 0; at < places.length; at += 1) {
        const square = (xs[at] - x) * (xs[at] - x) + (ys[at] - y) * (ys[at] - y);
        if (square < least) {
          least = square;
          near = at;
        }
      }
      const km = Math.sqrt(least);
      if (near >= 0 && km > BESIDE * TAKE_KM[run.era]) {
        nx = (xs[near] - x) / km;
        ny = (ys[near] - y) / km;
      }
      troop.outward = { key: outwardKey, way: [nx, ny] };
    }
    const behindOf = (gx, gy) => (gx - x) * nx + (gy - y) * ny;
    // The near end of an empty lane is a waypoint. Let a supplied
    // column spend its remaining time farther along that same lane.
    // The ordinary march still checks the route, contact and barriers.
    const sweep = goal => {
      troop.sweepGoal = goal;
      give(troop, goal, null);
      if (run.era !== 3 || troop.drive || troop.feed <= 0 || troop.stock <= 0 || defenders.length ||
          troop.task.goal !== goal || run.danger.get(troop.key)?.[goal[2]]) return;
      const march = (MARCH_KM[troop.kind] ?? MARCH_KM.infantry)[run.era] * troop.speed;
      const [gx, gy] = localKm(goal[0], goal[1], middle[0], middle[1], measure);
      const walked = Math.sqrt((gx - x) * (gx - x) + (gy - y) * (gy - y));
      if (walked + ARRIVED_KM >= march) return;
      let next = -1;
      let best = TAKE_KM[run.era];
      for (let at = 0; at < places.length; at++) {
        if (places[at][2] !== goal[2] || across[at] < from || across[at] >= upTo) continue;
        const dx = xs[at] - gx, dy = ys[at] - gy;
        const along = dx * nx + dy * ny;
        const aside = Math.abs(dx * ny - dy * nx);
        if (along <= best || aside > TAKE_KM[run.era] || dx * (gx - x) + dy * (gy - y) < 0 ||
            chosen.some(other => near(other, xs[at], ys[at]))) continue;
        best = along;
        next = at;
      }
      if (next >= 0) {
        troop.task.then = [places[next]];
        chosen.push([xs[next], ys[next]]);
      }
    };
    const kept = troop.sweepGoal;
    if (kept && kmBetween(troop.lng, troop.lat, kept[0], kept[1], measure) > ARRIVED_KM && !friend(ground.holderAt(kept[0], kept[1], kept[2]))) {
      const [kx, ky] = localKm(kept[0], kept[1], middle[0], middle[1], measure);
      if (behindOf(kx, ky) >= -BESIDE * TAKE_KM[run.era] && !chosen.some((other) => near(other, kx, ky))) {
        chosen.push([kx, ky]);
        sweep(kept);
        return;
      }
    }
    // First into its lane, at the end of it nearest where it stands; then to the far end of it: the place of
    // its lane farthest from where it stands. Of its lane, what lies ahead of it or beside it first (it turns
    // back only where all that is left of its lane is behind it), and never the place another is making for.
    const pick = (ahead) => {
      let best = -1;
      let farthest = -1;
      let entry = -1;
      let entryKm = Infinity;
      for (let at = 0; at < places.length; at += 1) {
        if (across[at] < from || across[at] >= upTo) continue;
        if (ahead && behindOf(xs[at], ys[at]) < -BESIDE * TAKE_KM[run.era]) continue;
        if (chosen.some((other) => near(other, xs[at], ys[at]))) continue;
        const km = Math.sqrt((xs[at] - x) * (xs[at] - x) + (ys[at] - y) * (ys[at] - y));
        if (km < entryKm) {
          entryKm = km;
          entry = at;
        }
        if (km > farthest) {
          farthest = km;
          best = at;
        }
      }
      return best < 0 ? -1 : entryKm > LANE_ENTRY * TAKE_KM[run.era] ? entry : best;
    };
    let nearest = -1;
    let nearestKm = Infinity;
    for (let at = 0; at < places.length; at += 1) {
      const km = Math.sqrt((xs[at] - x) * (xs[at] - x) + (ys[at] - y) * (ys[at] - y));
      if (km < nearestKm) {
        nearestKm = km;
        nearest = at;
      }
    }
    const forward = pick(true);
    const goal = forward >= 0 ? forward : pick(false);
    if (goal >= 0) {
      chosen.push([xs[goal], ys[goal]]);
      sweep(places[goal]);
      return;
    }
    // Its own lane is taken: it goes for the enemy still in those regions; else to the nearest ground still open
    // ahead of it or beside it; else, all that is left lying behind it, to the nearest ground still open at all.
    const prey = pool.size > 0 ? preyFor(run, troop, pool) : null;
    if (prey) {
      troop.sweepGoal = null;
      give(troop, [prey.lng, prey.lat], prey);
      return;
    }
    let ahead = -1;
    let aheadKm = Infinity;
    for (let at = 0; at < places.length; at += 1) {
      if (behindOf(xs[at], ys[at]) < -BESIDE * TAKE_KM[run.era] || chosen.some((other) => near(other, xs[at], ys[at]))) continue;
      const km = Math.sqrt((xs[at] - x) * (xs[at] - x) + (ys[at] - y) * (ys[at] - y));
      if (km < aheadKm) {
        aheadKm = km;
        ahead = at;
      }
    }
    const goalAt = ahead >= 0 ? ahead : nearest;
    chosen.push([xs[goalAt], ys[goalAt]]);
    sweep(places[goalAt]);
  });
  // The reserve. It goes for the enemy still standing in those regions, as many as can still bear on each;
  // the others follow the line, each behind the formation of it nearest across the way they face, in rows a
  // breadth apart. Following is closing up: one that is as far forward as its place already stands where it
  // is, and nobody is marched back to be behind another.
  const reserve = standing.filter((entry) => !leading.has(entry.troop));
  if (reserve.length === 0) return;
  const rows = new Map();
  const follow = (entry) => {
    let lead = ranked[0];
    for (const other of ranked) if (Math.abs(other.across - entry.across) < Math.abs(lead.across - entry.across)) lead = other;
    const row = (rows.get(lead) ?? 0) + 1;
    rows.set(lead, row);
    entry.troop.sweepGoal = null;
    // (Each a little off its place behind the line, as it comes.)
    const stray = STRAY * strayOf(run, order, entry.troop, "back");
    const back = (row + stray) * gap;
    const aside = STRAY * strayOf(run, order, entry.troop, "across") * gap;
    const canJoin = place => {
      const region = atlas.regionAt(...place);
      return region >= 0 && mayGo(run, entry.troop, order, region);
    };
    if (entry.along < lead.along - back && back <= 4 * gap) {
      const place = offsetBy(lead.troop.lng, lead.troop.lat, -back * fx + aside * fy, -back * fy - aside * fx, measure);
      if (canJoin(place)) return give(entry.troop, place, null);
    }
    // A long queue can project hundreds of kilometres behind the line.
    // On a bend, a distant formation can also look ahead of its leader
    // along the order's axis. Close up on the nearest actual stretch
    // instead. Never pull a reserve already near the objective backwards.
    if (!entry.spent && entry.near > 16 * gap * gap) {
      let closest = Infinity;
      for (const other of ranked) {
        const dx = other.x - entry.x, dy = other.y - entry.y;
        const square = dx * dx + dy * dy;
        if (square < closest) { lead = other; closest = square; }
      }
      const km = Math.sqrt(closest);
      const depth = (1 + (row - 1) % 3 + stray) * gap;
      if (km > depth + gap) {
        const dx = (entry.x - lead.x) / km, dy = (entry.y - lead.y) / km;
        for (const distance of [depth, depth / 2, 0]) {
          const place = offsetBy(lead.troop.lng, lead.troop.lat, dx * distance + dy * aside, dy * distance - dx * aside, measure);
          if (!canJoin(place)) continue;
          const holder = ground.holderAt(...place);
          if (friend(holder)) return give(entry.troop, place, null);
        }
        // The leading formation may already be across the border.
        if (km > 4 * gap) {
          const place = [lead.troop.lng, lead.troop.lat];
          if (canJoin(place)) return give(entry.troop, place, null);
        }
      }
    }
    give(entry.troop, null, null);
  };
  const entryOf = new Map(reserve.map((entry) => [entry.troop, entry]));
  // (Those nearest the line first, so that the rows behind it fill from the front.)
  const inOrder = [...reserve].sort((one, other) => one.near - other.near || one.troop.at - other.troop.at).map((entry) => entry.troop);
  const support = (troop, prey) => {
    // No more go for him than can bear on him.
    if (prey && run.upon.get(prey) > FRONTAGE) {
      run.upon.set(prey, run.upon.get(prey) - 1);
      troop.quarry = null;
      follow(entryOf.get(troop));
    } else if (prey) hunt(troop, prey);
    else follow(entryOf.get(troop));
  };
  if (pool.size > 0) huntAmong(run, inOrder, pool, support);
  else for (const troop of inOrder) follow(entryOf.get(troop));
};

const taskOfAttack = (run, order) => {
  const { atlas, relations } = run;
  const regions = new Set(order.regions.map((id) => atlas.indexOf.get(id)).filter((region) => region !== undefined));
  const scoped = regions.size > 0 || Boolean(order.to) || Boolean(order.target);
  const target = order.target.toLowerCase();
  const prey = foeTroopsOf(run, order.owner).filter((other) => !other.gone && other.region >= 0 && relations.hostile(order.owner, other.owner)
    && (!target || other.key === target)
    && (regions.size === 0 || regions.has(other.region))
    && (!order.to || regions.size > 0 || kmBetween(order.to[0], order.to[1], other.lng, other.lat, atlas.measure) <= HUNT_KM));
  let any = false;
  huntAmong(run, order.troops, new Set(prey), (troop, found) => {
    if (!found) {
      troop.task = STANDING;
      return;
    }
    any = true;
    troop.task = { kind: "hunt", goal: [found.lng, found.lat], region: -1, regions: null, prey: found, forced: order.pace === "forced", trespass: order.trespass };
  }, scoped ? Infinity : HUNT_KM);
  if (any) order.state = "under-way";
  else close(run, order, "done", ORDER_REASON_TEXTS.noEnemyLeft);
};

// A formation given a way drawn on the map joins it where it already is. The war room draws the way from where the
// drag began, and that place is among the formations picked out, not behind them: one already beside the way, or past
// its first places, went back to them first (it had got to none of them: march.js counts only those it reaches). So on
// the day the order is given each formation is counted past every place it stands within JOIN_KM of, or nearer the
// place after it than that place itself is: it is beside that place or beyond it. The way's end is never passed so.
// (The old engine's routes did the same: a troop beside the first stretch, or near its first point, skipped it.)
export const JOIN_KM = 20;
const joinWay = (run, order) => {
  const { measure } = run.atlas;
  const points = [...order.via, order.to ?? order.via[order.via.length - 1]];
  for (const troop of order.troops) {
    if (troop.region < 0 || (order.passed[troop.id] ?? 0) > 0) continue;
    let at = 0;
    while (at < order.via.length) {
      const [place, next] = [points[at], points[at + 1]];
      const here = kmBetween(troop.lng, troop.lat, place[0], place[1], measure);
      if (here > JOIN_KM && kmBetween(troop.lng, troop.lat, next[0], next[1], measure) >= kmBetween(place[0], place[1], next[0], next[1], measure)) break;
      at += 1;
    }
    if (at > 0) order.passed[troop.id] = at;
  }
};

// Check the remaining way after the front has had a chance to move to
// friendly ground. Permission to transit, on its own, cannot keep a foreign
// front open. Never recall an advance for a station already behind it.
const lostFrontAccess = (run, order) => {
  if (order.by !== "player" || !order.slots || order.trespass || !order.shapeAt) return false;
  const front = order.shape === "border";
  if (!(order.kind === "hold" && (front || (order.shape === "line" && order.frontSelection))) &&
      !(order.kind === "move" && front && order.arrows)) return false;
  const target = front ? order.shapeAt : "";
  const allowed = stagingSide(run.relations, order.owner, target);
  const closed = point => {
    const who = held(run, ...point);
    return !!who && !allowed(who) && !run.relations.hostile(order.owner, who);
  };
  return order.troops.some(troop => {
    const arrow = order.arrows?.[troop.id];
    if (!arrow) return !!order.slots[troop.id] && closed(order.slots[troop.id]);
    if (troop.region >= 0 && closed([troop.lng, troop.lat])) return true;
    return arrow.slice(1 + (order.passed?.[troop.id] ?? 0)).some(closed);
  });
};

const taskOfPlace = (run, order, kind) => {
  followFront(run, order);
  if (lostFrontAccess(run, order)) return close(run, order, "stopped", ORDER_REASON_TEXTS.calledOff);
  const goals = goalsOf(run, order);
  // Along a way drawn on the map, each makes for the next place on it it has not got to, and goes on from there
  // along the rest (`then`) as far as its day takes it; the march counts each it gets to in the order's `passed`.
  // In an advance, each along its own arrow.
  const drawnWay = Array.isArray(order.via) && order.via.length > 0;
  if ((drawnWay || order.arrows) && !order.passed) order.passed = {};
  // (Joined where each stands, the day it is given: joinWay.)
  if (drawnWay && order.issued === run.dateOf(run.day)) joinWay(run, order);
  const along = drawnWay ? wayAhead(run, order, goals) : order.arrows ? arrowsAhead(order, goals) : null;
  // (Each place it is sent to ashore: one drawn over the water is the nearest land to it. ashore.js)
  const kept = run.ashoreKept ?? (run.ashoreKept = new Map());
  const land = (place) => (place ? ashore(run.atlas, place, kept) ?? place : place);
  order.troops.forEach((troop, index) => {
    const way = along ? along[index].map(land) : null;
    const goal = way ? way[0] ?? null : land(goals[index]);
    troop.task = { kind, goal, region: -1, regions: null, prey: null, forced: order.pace === "forced", trespass: order.trespass, ...(way && way.length > 1 ? { then: way.slice(1), passing: order.passed } : {}) };
  });
  // (Whether everybody is there is told once the places they end at are held apart: standApart, arrivals.)
  run.placing.push({ order, tasks: order.troops.map((troop) => troop.task) });
};

// Whether the formations of the orders that send them to places are there, by the places the orders gave them,
// as they were held apart in the end (standApart): a move or a withdrawal is over when everybody is there; standing
// somewhere, or manning a line, is never over. (`tasks`: what each order gave each of its formations this morning,
// whatever else one has had to do since, as fall back broken.)
const arrivals = (run) => {
  const { measure } = run.atlas;
  for (const { order, tasks } of run.placing) {
    let arrived = true;
    order.troops.forEach((troop, index) => {
      const { goal, then } = tasks[index];
      if ((goal && kmBetween(troop.lng, troop.lat, goal[0], goal[1], measure) > ARRIVED_KM) || (Array.isArray(then) && then.length > 0)) arrived = false;
    });
    if (order.kind === "move" || order.kind === "withdraw") {
      if (arrived) close(run, order, "done", order.to || order.path || order.slots ? ORDER_REASON_TEXTS.arrived : ORDER_REASON_TEXTS.nowhere);
      else order.state = "under-way";
    } else order.state = arrived ? "standing" : "under-way";
  }
};

const taskOfMan = (run, order) => {
  const line = run.lines.find((other) => other.id === order.line);
  if (!line) {
    close(run, order, "stopped", ORDER_REASON_TEXTS.noLine);
    return;
  }
  if (!run.relations.together(order.owner, line.owner)) {
    close(run, order, "stopped", orderWords(ORDER_REASON_TEXTS.othersLine, { owner: line.owner }));
    return;
  }
  order.troops.forEach((troop, index) => {
    const goal = placeOnLine(line, ((index + 0.5) * line.total) / order.troops.length, run.atlas.measure);
    troop.task = { kind: "stand", goal, region: -1, regions: null, prey: null, forced: order.pace === "forced", trespass: order.trespass };
  });
  run.placing.push({ order, tasks: order.troops.map((troop) => troop.task) });
};

// ---- forming up round the enemy ----------------------------------------------------------

const PI = 3.141592653589793;
// Nobody stands farther round an enemy formation from the side they come from than this (a sixth of a turn
// to either hand): out toward his flanks, never beside or behind him, where nothing of their own would reach them.
const FLANK_MOST = PI / 3;

// Formations going for the same enemy formation do not all make for the spot he stands on: they form up
// round him, on the side they come from. As many as can bear on him (FRONTAGE) have the places in contact
// with him, in front of him and out toward either flank; the rest wait their turn in rows behind those, a
// breadth apart. A formation keeps its place from day to day (`post`), and the side they come from is kept
// while he is beset, so that nobody changes places with another on the way; a place nearer him that is left
// empty is taken by the nearest of those behind it. One that goes for him alone makes straight for him. A
// place that would be in the sea is given up for his own.
const formUp = (run) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const packs = new Map();
  for (const troop of run.troops) {
    const prey = troop.gone || troop.out || troop.region < 0 ? null : troop.task.prey;
    if (!prey || prey.gone || prey.region < 0) {
      troop.post = null;
      continue;
    }
    const pack = packs.get(prey);
    if (pack) pack.push(troop);
    else packs.set(prey, [troop]);
  }
  const reach = CONTACT_KM[era];
  // Those that bear on him stand where they are in contact with him even a little short of their place.
  const ring = Math.max(0.5 * reach, reach - ARRIVED_KM - 0.25);
  const gap = LINE_GAP * TAKE_KM[era];
  // The places of a row, as the turn of each from the side they come from: the middle one first, then out
  // to either hand by turns.
  const rows = [];
  const rowOf = (row) => {
    if (rows[row]) return rows[row];
    const radius = ring + row * gap;
    const turn = row > 0 ? gap / radius : FRONTAGE > 1 ? Math.min(gap / radius, (2 * FLANK_MOST) / (FRONTAGE - 1)) : 0;
    const count = row > 0 ? Math.max(1, Math.floor((2 * FLANK_MOST * radius) / gap) + 1) : FRONTAGE;
    rows[row] = { radius, angles: Array.from({ length: count }, (unused, slot) => ((slot + 1) >> 1) * turn * (slot % 2 === 1 ? -1 : 1)) };
    return rows[row];
  };
  const keyOf = (row, slot) => row * 4096 + slot;
  for (const [prey, pack] of packs) {
    const seen = pack.map((troop) => {
      const [x, y] = localKm(troop.lng, troop.lat, prey.lng, prey.lat, measure);
      return { troop, x, y, km: Math.sqrt(x * x + y * y), angle: 0 };
    });
    // The side they come from: the way their middle lies from him, clockwise from north. Kept while he is beset.
    if (prey.beset && prey.beset.day >= run.day - 1) prey.beset.day = run.day;
    else {
      let east = 0;
      let north = 0;
      for (const entry of seen) {
        east += entry.x;
        north += entry.y;
      }
      prey.beset = { toward: arcTan2(east, north), day: run.day };
    }
    const { toward } = prey.beset;
    for (const entry of seen) {
      let angle = entry.km > 0 ? arcTan2(entry.x, entry.y) - toward : 0;
      if (angle > PI) angle -= 2 * PI;
      else if (angle <= -PI) angle += 2 * PI;
      entry.angle = angle;
    }
    seen.sort((one, other) => one.km - other.km || one.troop.at - other.troop.at);
    // Those that have a place round him keep it.
    const taken = new Map();
    const fresh = [];
    for (const entry of seen) {
      const post = entry.troop.post;
      if (post && post.prey === prey && post.slot < rowOf(post.row).angles.length && !taken.has(keyOf(post.row, post.slot))) taken.set(keyOf(post.row, post.slot), entry);
      else {
        entry.troop.post = null;
        fresh.push(entry);
      }
    }
    // The free place of a row nearest a formation's own side of him, or -1.
    const freeIn = (row, entry) => {
      const { angles } = rowOf(row);
      let best = -1;
      for (let slot = 0; slot < angles.length; slot += 1) {
        if (taken.has(keyOf(row, slot))) continue;
        if (best < 0 || Math.abs(angles[slot] - entry.angle) < Math.abs(angles[best] - entry.angle)) best = slot;
      }
      return best;
    };
    const post = (entry, row, slot) => {
      if (entry.troop.post) taken.delete(keyOf(entry.troop.post.row, entry.troop.post.slot));
      entry.troop.post = { prey, row, slot };
      taken.set(keyOf(row, slot), entry);
    };
    // The others, the nearest to him first: the first row with a place free.
    for (const entry of fresh) {
      for (let row = 0; ; row += 1) {
        const slot = freeIn(row, entry);
        if (slot < 0) continue;
        post(entry, row, slot);
        break;
      }
    }
    // A place nearer him left empty is taken by the nearest of those behind it.
    for (let row = 0; ; row += 1) {
      const behind = seen.filter((entry) => entry.troop.post.row > row);
      if (behind.length === 0) break;
      behind.sort((one, other) => one.troop.post.row - other.troop.post.row || one.km - other.km || one.troop.at - other.troop.at);
      for (const entry of behind) {
        const slot = freeIn(row, entry);
        if (slot < 0) break;
        post(entry, row, slot);
      }
    }
    if (seen.length < 2) continue;
    for (const entry of seen) {
      const { radius, angles } = rowOf(entry.troop.post.row);
      // (Each a little off its place round him, as it comes: never further in than contact, nor round past the
      // next place.)
      const chance = (what) => 2 * drawFrom(`${run.seed}|${prey.id}|${entry.troop.id}|${what}`) - 1;
      const step = angles.length > 1 ? Math.abs(angles[1] - angles[0]) : gap / radius;
      const at = toward + angles[entry.troop.post.slot] + 0.4 * STRAY * step * chance("turn");
      const far = entry.troop.post.row === 0 ? radius * (1 - 0.5 * STRAY * Math.abs(chance("far"))) : radius + STRAY * gap * chance("far");
      const place = offsetBy(prey.lng, prey.lat, far * sine(at), far * cosine(at), measure);
      entry.troop.task.goal = atlas.regionAt(place[0], place[1]) >= 0 ? place : [prey.lng, prey.lat];
    }
  }
};

// ---- nobody ends a move on another's place ---------------------------------------------

// "make it so troops cant be stacked on top of each other and they do the golden spiral thing that the other
// things do" (the owner, 2026-11-26). Each order puts its own formations apart (spreadPlace, abreast, alongPath,
// ownPlaces), but a place given up for the one aimed at (in the sea, across a border), two orders sent to one
// place, or a place another formation already stands on, put two on one spot, and drawn as one counter.
//
// So every morning, once each formation has its task, the place each is to end its move at (its goal, or the last
// place of a way drawn) is held apart from every other: no nearer than APART_SHARE of the engine's spacing for
// formations gathered at one place (SPREAD_KM) to another's place, nor to where another stands still. One whose
// place is taken takes the first place free on the golden spiral round it (globe.js spiralStep, a step of that
// spacing), on ground it may stand on (march.js mayStand), on the same country's land as its place where any such
// place is free (one sent over a border is not put back across it); where none of APART_TRIES is, the nearest free
// at the least distance formations ever stand apart (separation.js), however far out. Those
// that have got to their places keep them first, then those that have got to the places they were given; the rest
// are settled in the order of the run's list, and each keeps the place it was given while nobody else has it, so
// that it is given the same place from day to day. A formation going for the enemy (formUp), or falling back
// broken, is left as it is: it is not ending a move. (These are where they are sent; where they stand is kept apart
// at the end of every day by separation.js, whatever stopped them short.)
export const APART_SHARE = 0.5;
const APART_TRIES = 64;
const ENDING = new Set(["go", "stand", "back"]);

// The place a task ends at: the last place of its way, or its goal. null for one going nowhere.
const endOf = (task) => (Array.isArray(task.then) && task.then.length > 0 ? task.then[task.then.length - 1] : task.goal) ?? null;

export const standApart = (run) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const spacing = SPREAD_KM[era];
  const apart = APART_SHARE * spacing;
  const ending = [];
  for (const troop of run.troops) {
    if (troop.gone || troop.out || troop.region < 0) continue;
    const { task } = troop;
    if (!ENDING.has(task.kind) || task.prey) continue;
    const end = endOf(task);
    if (!end) continue;
    // (The place it was given for the same end the day before, kept while nobody else has it: `apart`.)
    const kept = troop.apart && troop.apart.end[0] === end[0] && troop.apart.end[1] === end[1] ? troop.apart.place : null;
    const at = kept ?? end;
    ending.push({ troop, end, kept, there: kmBetween(troop.lng, troop.lat, at[0], at[1], measure) <= ARRIVED_KM ? (kept ? 1 : 2) : 0 });
  }
  if (ending.length === 0) return;
  ending.sort((one, other) => other.there - one.there || one.troop.at - other.troop.at);
  // Each held apart in the engine's core (crates/forces-core apart.rs stand_apart, the one spiral search every place
  // kept apart is found by: separation.js): its end where it is free of the places given before it and of those
  // standing still near it; else the place it was given the day before, where that is; else a place of the spiral
  // round its end, at the engine's spacing first, APART_TRIES out, on the same country's land as its end where it may
  // stand there, then on any ground it may stand on (one sent across a border to take ground is not put back on its
  // own side of it, nor one sent to stand on its own side put over it); and where none near it is free at that, so
  // many are sent there, the nearest place free at the least distance formations ever stand apart (separation.js),
  // however far out the spiral that is: never the place another is given, which would leave it to be put off its place
  // at the end of every day it got there.
  // (Who stands near a place: by the squares the run files its formations in, where it does (nearby.js), else by
  // region. Each passed over where it is gone, at sea or going somewhere itself.)
  const numbers = new Map();
  for (const { troop } of ending) if (!numbers.has(troop.key)) numbers.set(troop.key, run.ground.ownerOf(troop.owner));
  const { taking, rules } = rulesFor(run, [...new Set(numbers.values())]);
  const passed = (other) => other.gone || other.region < 0 || endOf(other.task) !== null;
  let others;
  const byOffsets = [];
  const byList = [];
  if (run.nearby) {
    const things = run.nearby.kept().things;
    others = new Float64Array(things.length * 3);
    things.forEach((other, at) => others.set([other.lng, other.lat, passed(other) ? 1 : 0], at * 3));
  } else {
    const listed = [];
    for (let region = 0; region < atlas.regions.length; region += 1) {
      byOffsets.push(byList.length);
      for (const other of run.byRegion?.get(region) ?? []) {
        byList.push(listed.length);
        listed.push(other);
      }
    }
    byOffsets.push(byList.length);
    others = new Float64Array(listed.length * 3);
    listed.forEach((other, at) => others.set([other.lng, other.lat, passed(other) ? 1 : 0], at * 3));
  }
  const endings = new Float64Array(ending.length * 8);
  ending.forEach(({ troop, end, kept }, at) => {
    endings.set([end[0], end[1], kept ? 1 : 0, kept ? kept[0] : 0, kept ? kept[1] : 0, numbers.get(troop.key), troop.task.kind === "back" ? 1 : 0, troop.task.trespass ? 1 : 0], at * 8);
  });
  const placed = taking.standApart(run.ground.core(), rules, run.nearby?.core?.() ?? 0, endings, others, byOffsets, byList, [spacing, apart, separationKm(era), APART_TRIES]);
  ending.forEach(({ troop, end, kept }, at) => {
    const code = placed[at * 3];
    const place = code === 1 ? kept : code === 2 ? [placed[at * 3 + 1], placed[at * 3 + 2]] : end;
    troop.apart = { end, place };
    if (place === end) return;
    const { task } = troop;
    if (Array.isArray(task.then) && task.then.length > 0) task.then = [...task.then.slice(0, -1), place];
    else task.goal = place;
  });
};

// Whether two places ([lng, lat], or null) are the same place.
const samePlace = (one, other) => one === other || (Array.isArray(one) && Array.isArray(other) && one[0] === other[0] && one[1] === other[1]);

// The morning's reading of every order into tasks. Orders with nobody left under them are closed.
export const assignTasks = (run, staff = null) => {
  const { atlas, relations } = run;
  run.openPlaces = new Map();
  // The orders that send formations to places this morning (taskOfPlace, taskOfMan): whether they are there is told
  // last of all (arrivals).
  run.placing = [];
  // The incursions the orders that stand make today (run.js): those they go against are the enemy on the ground.
  if (typeof run.markIncursions === "function") run.markIncursions();
  // Who goes for which of the enemy's formations this morning, and how many for each (preyFor).
  run.upon = new Map();
  const today = run.dateOf(run.day);
  for (const troop of run.troops) {
    troop.task = STANDING;
    troop.wait = 0;
  }
  // (The errands the formations of the player's orders are on are looked at first: those done go back to their orders.)
  intentMorning(run);
  for (const order of run.orders) {
    if (order.state !== "standing" && order.state !== "under-way") continue;
    order.troops = order.troops.filter((troop) => !troop.gone && troop.orderId === order.id);
    if (order.troops.length === 0) {
      close(run, order, "stopped", ORDER_REASON_TEXTS.noFormations);
      continue;
    }
    // A take whose formations take no ground (a troop type of the scenario's of ground 0: troopTypes.js), whoever
    // gave it and whenever it came to be so, is what they can do of it: an attack on the enemy in those regions. (Taken
    // as given, it was never over: nothing it named was ever taken.) Among others that take ground they go with them.
    // (Its notes say so: intent.js note.)
    if (order.kind === "take" && order.troops.every((troop) => !(troop.brush > 0))) {
      // A country campaign must retain its scope and peace checks. If no
      // division can occupy ground, never turn it into a free attack.
      if (isCountryOffensive(order)) {
        close(run, order, "stopped", ORDER_REASON_TEXTS.cannotOccupy);
        continue;
      }
      order.kind = "attack";
      for (const troop of order.troops) troop.mode = "attack";
      note(run, order, ORDER_NOTE_TEXTS.takesNoGround);
    }
    // On the day it is given, each of its formations sets off when it is ready: not all at once.
    if (order.troops.length > 1 && order.issued === today) for (const troop of order.troops) troop.wait = WAIT_MOST * drawFrom(`${run.seed}|${order.id}|${troop.id}|wait`);
    if (isCountryOffensive(order)) taskOfCountry(run, order);
    else if (order.kind === "take") taskOfTake(run, order);
    else if (order.kind === "attack") taskOfAttack(run, order);
    else if (order.kind === "move") taskOfPlace(run, order, "go");
    else if (order.kind === "withdraw") taskOfPlace(run, order, "back");
    else if (order.kind === "man") taskOfMan(run, order);
    else taskOfPlace(run, order, "stand");
    // An attack its formations are too weak to press is said so, once, and they stand.
    if ((order.kind === "take" || order.kind === "attack") && order.state === "under-way" && order.troops.every((troop) => troop.strength < ATTACK_STOP)) {
      for (const troop of order.troops) troop.task = STANDING;
      close(run, order, "stopped", ORDER_REASON_TEXTS.tooWeak);
    }
  }
  // One that is attacking, under no order, goes for the nearest of the enemy within reach of it. (One idle today has
  // none within reach: run.js markIdle.)
  const seek = SEEK_KM[run.era];
  for (const troop of run.troops) {
    if (troop.gone || troop.idle || troop.out || troop.region < 0 || troop.mode !== "attack" || troop.task !== STANDING || troop.strength < ATTACK_STOP || !relations.fights(troop.owner)) continue;
    const about = new Set();
    for (const region of atlas.regionsNear(troop.lng, troop.lat, seek)) {
      for (const other of run.byRegion.get(region) ?? []) if (!other.gone && relations.hostile(troop.owner, other.owner)) about.add(other);
    }
    const best = about.size > 0 ? preyFor(run, troop, about, seek) : null;
    if (best) troop.task = { kind: "hunt", goal: [best.lng, best.lat], region: -1, regions: null, prey: best, forced: false, trespass: false };
  }
  // The player's orders are an intent: each one's formations look round them as one group (intent.js).
  intentDay(run, staff);
  // Those holding a line between orders give ground, slide to the fighting and come up behind a front gone on (front.js).
  holdTheLine(run);
  // Those conquering keep their rank and their room, and are pressed aside by strong defenders ahead (front.js).
  keepTheFront(run);
  // A broken formation falls back, whatever it was told: to one place, straight back where it can (front.js
  // fallBackPlace), chosen once each time it breaks. (Each time its refuge is another place: told by the place, not
  // by the list it is kept in. A refuge is a region's own middle, the map's: a checkpoint copies it, and a run gone
  // on with from one, told by the list, found its refuge another each time it was told the map's again, and chose
  // its place anew where the run fought whole went on to the old one.)
  for (const troop of run.troops) {
    if (troop.gone || !troop.out) continue;
    if (!troop.backTo || !samePlace(troop.backTo.refuge, troop.refuge)) troop.backTo = { refuge: troop.refuge, place: fallBackPlace(run, troop) };
    troop.task = { kind: "back", goal: troop.backTo.place ?? null, region: -1, regions: null, prey: null, forced: false, trespass: true };
  }
  formUp(run);
  standApart(run);
  // (And none on an errand is sent past the room the player's order gives it.)
  keepToIntent(run);
  returnToFront(run);
  arrivals(run);
};
