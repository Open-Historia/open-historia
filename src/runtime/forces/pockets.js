/*! Open Historia — forces: ground nearly shut in, pockets, and closing on them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Only enemy ground closed a pocket (taking.js fillSurrounded), and troops in one lived on their stock: some fifteen
// to thirty days before they gave up, whatever pressed on them. Nearly shut in, they were never told so. And only a
// player's own orders closed on a pocket from round it (intent.js): the staffs of countries nobody plays left one to
// starve. The old engine read squeezed ground and pockets every day (fronts/closing.js, supply.js) and drew the
// nearest troops in on them from all round; its staffs answered a spearhead the day they saw it (fronts/staff.js
// breakthroughAnswer). Here the same, read off the ground the troops have painted, never a grid:
//
//   squeezed     a formation on its own side's ground that is not pressing an attack, of whose eight ways out
//                SQUEEZED_CLOSED meet ground not its side's (the enemy's, the sea, a country outside the war) within
//                GRIP_KM, SQUEEZED_ENEMY of them the enemy's: cut off in all but name. It wastes SQUEEZED_LOSS a day
//   a pocket     a formation on its own side's ground with POCKET_CLOSED of its ways out shut, and no supply reaching
//                it: it fights at POCKET_ATTACK and POCKET_DEFENCE of itself (combat.js), wastes POCKET_LOSS a day,
//                and after POCKET_DAYS gives itself up where the enemy is at hand
//   closing in   the staff of every country nobody plays that is hostile to those shut in draws its own formations in
//                on them, from round them: the nearest free to go within CLOSE_KM, each from a way no nearer
//                another's than CLOSE_APART_COS, until it has CLOSE_ODDS of what is shut in or CLOSE_MOST have gone,
//                with an order to attack them where they stand. Those already going for them are counted
//   breakthrough an enemy formation on a country's own land with that country's ground on BREAKTHROUGH_ENCLOSED of
//                the eight points of the compass round it is a spearhead: the country's staff answers it the day it
//                sees it, and again while it lasts every BREAKTHROUGH_LOOK_DAYS, between its looks (staff.js), with
//                every formation of its own free to go within BREAKTHROUGH_REACH_KM that is not outmatched where it
//                stands. "In duels the all-in thrust won only 3 of 40 against it."
// "Free to go" is as a staff reads it (staff.js readWar): under no order or holding a line its staff gave, not broken,
// not a garrison, fit to attack, and no part of a formation waiting to step off. A player's formations are his: none of
// this orders them.
//
// A copy of the war trying a plan reads pockets by supply alone (on its own ground with none reaching it) and draws
// nobody in: the cheap way (TRIAL_FIDELITY).
//
// Pure, the same on every machine (every list in the run's own order), and runs in bare node.

import { ATTACK_STOP, BREAKTHROUGH_COUNTER_ODDS, BREAKTHROUGH_ENCLOSED, BREAKTHROUGH_LOOK_DAYS, BREAKTHROUGH_ODDS_KM, BREAKTHROUGH_REACH_KM, BREAKTHROUGH_RING_KM, CLOSE_APART_COS, CLOSE_KM, CLOSE_MOST, CLOSE_ODDS, FRONT_KM_OF_TAKE, GRIP_KM, LINK_KM, POCKET_CLOSED, POCKET_DAYS, POCKET_LOSS, SQUEEZED_CLOSED, SQUEEZED_ENEMY, SQUEEZED_LOSS, TAKE_KM, TRIAL_FIDELITY } from "./constants.js";
import { attackOf } from "./combat.js";
import { waitingOrders } from "./deploy.js";
import { cosine, kmBetween, localKm, offsetBy, sine } from "./globe.js";
import { nameKey } from "./parties.js";
import { leftAlone } from "./advised.js";
import { rotateColumns } from "./rotate.js";

const TURN = 2 * 3.141592653589793;
const WAYS = Array.from({ length: 8 }, (_, at) => [sine((at * TURN) / 8), cosine((at * TURN) / 8)]);
const scaleOf = (era) => TAKE_KM[era] * FRONT_KM_OF_TAKE;
const live = (order) => order.state === "standing" || order.state === "under-way";
const pressing = (troop) => (troop.mode === "conquer" || troop.mode === "attack") && troop.task?.kind !== "back";

// What one way out of a place meets within `reach`, looked at a third, two thirds and the whole of it: "own" (its
// side's ground all along, or a host's that lets it through), "enemy", or "wall" (the sea, a country outside the war).
const wayOut = (run, owner, lng, lat, [east, north], reach) => {
  const { atlas, ground, relations } = run;
  for (const share of [1 / 3, 2 / 3, 1]) {
    const at = offsetBy(lng, lat, east * reach * share, north * reach * share, atlas.measure);
    const region = atlas.regionAt(at[0], at[1]);
    if (region < 0) return "wall";
    const holder = ground.holderAt(at[0], at[1], region);
    if (relations.together(owner, holder) || relations.feeds(owner, holder)) continue;
    return relations.hostile(owner, holder) ? "enemy" : "wall";
  }
  return "own";
};

// The morning's reading, once the day's supply is known (supply.js feedTroops): each formation's `cornered` ("",
// "squeezed" or "pocket") and the days it has been in a pocket (`pocket`, kept with the formation from turn to turn).
export const markPockets = (run) => {
  const { ground, relations, era } = run;
  const trial = run.fidelity === TRIAL_FIDELITY;
  const reach = GRIP_KM * scaleOf(era);
  for (const troop of run.troops) {
    if (troop.gone) continue;
    troop.cornered = "";
    // A salient still receiving supply can be dangerous even while its
    // troops advance. It pays no pocket penalty until actually cut off.
    troop.exposed = false;
    if (troop.region < 0 || troop.out || troop.idle || !relations.fights(troop.owner)) {
      troop.pocket = 0;
      continue;
    }
    if (!relations.together(troop.owner, ground.holderAt(troop.lng, troop.lat, troop.region))) {
      troop.pocket = 0;
      continue;
    }
    const dry = !(troop.feed > 0);
    if (trial) {
      troop.cornered = dry ? "pocket" : "";
    } else {
      let closed = 0;
      let enemy = 0;
      for (const way of WAYS) {
        const met = wayOut(run, troop.owner, troop.lng, troop.lat, way, reach);
        if (met !== "own") closed += 1;
        if (met === "enemy") enemy += 1;
        // (Too few left to be shut in, nor squeezed: no need to look along the rest.)
        if (closed + (WAYS.length - 1 - WAYS.indexOf(way)) < SQUEEZED_CLOSED - 1) break;
      }
      troop.exposed = closed >= SQUEEZED_CLOSED - 1 && enemy >= SQUEEZED_ENEMY;
      if (dry && closed >= POCKET_CLOSED && enemy > 0) troop.cornered = "pocket";
      else if (!pressing(troop) && closed >= SQUEEZED_CLOSED && enemy >= SQUEEZED_ENEMY) troop.cornered = "squeezed";
    }
    troop.pocket = troop.cornered === "pocket" ? (troop.pocket ?? 0) + 1 : 0;
  }
};

// The evening: what being shut in costs. A pocket held past its days gives itself up where the enemy is at hand.
export const wearPockets = (run) => {
  for (const troop of run.troops) {
    if (troop.gone || !troop.cornered) continue;
    run.lose(troop, troop.cornered === "pocket" ? POCKET_LOSS : SQUEEZED_LOSS);
    if (troop.gone) continue;
    const by = troop.cornered === "pocket" && troop.pocket >= POCKET_DAYS && run.captorOf(troop);
    if (by) {
      run.finish(troop, "surrendered", by);
      continue;
    }
    if (troop.state === "ready" || troop.state === "moving") troop.state = "cut-off";
  }
};

// Whether a formation is free for its staff to send: as a staff reads it (staff.js readWar).
const freeToGo = (troop, orders, waiting) => {
  if (troop.gone || troop.out || troop.region < 0 || troop.kind === "garrison" || troop.drive || troop.detour) return false;
  if (troop.strength < ATTACK_STOP || !(troop.stock > 0)) return false;
  const order = troop.orderId ? orders.get(troop.orderId) : null;
  return !order || (order.by === "staff" && (order.kind === "hold" || order.kind === "dig") && !waiting.has(order.id));
};

// The staffs, between their looks: each country nobody plays draws its formations in on the enemy shut in near it, and
// answers a spearhead on its own land. Once the morning's pockets are read (markPockets), before the day's tasks.
export const staffsBetweenLooks = (run) => {
  if (run.fidelity === TRIAL_FIDELITY || typeof run.input?.staff !== "function") return;
  // (A played country whose advisor commands its army draws in on pockets as a country's nobody plays: advised.js.)
  const played = leftAlone(run.input.players, run.input.advised, "land");
  const orders = new Map();
  for (const order of run.orders) if (live(order)) orders.set(order.id, order);
  const waiting = waitingOrders(run);
  rotateColumns(run, played, orders, waiting);
  closeOnPockets(run, played, orders, waiting);
  answerBreakthroughs(run, played, orders, waiting);
  return { played, waiting };
};

// Those shut in, a body each: one country's cornered formations within a link of one another.
const bodiesOf = (run) => {
  const link = LINK_KM[run.era];
  const bodies = [];
  for (const troop of run.troops) {
    if (troop.gone || !troop.cornered) continue;
    const body = bodies.find((entry) => entry.key === troop.key && entry.troops.some((other) => kmBetween(other.lng, other.lat, troop.lng, troop.lat, run.atlas.measure) <= link));
    if (body) body.troops.push(troop);
    else bodies.push({ key: troop.key, owner: troop.owner, troops: [troop] });
  }
  return bodies;
};

const closeOnPockets = (run, played, orders, waiting) => {
  const { atlas, relations, era } = run;
  const { measure } = atlas;
  const reach = CLOSE_KM * scaleOf(era);
  for (const body of bodiesOf(run)) {
    let cx = 0;
    let cy = 0;
    let worth = 0;
    const [ox, oy] = [body.troops[0].lng, body.troops[0].lat];
    for (const troop of body.troops) {
      const [x, y] = localKm(troop.lng, troop.lat, ox, oy, measure);
      cx += x;
      cy += y;
      worth += attackOf(troop);
    }
    const centre = offsetBy(ox, oy, cx / body.troops.length, cy / body.troops.length, measure);
    const regions = [...new Set(body.troops.map((troop) => troop.region))].sort((a, b) => a - b);
    const shut = new Set(body.troops);
    // Those round it, country by country (each its own staff), in the order of their names.
    const round = new Map();
    for (const troop of run.nearby ? run.nearby.near(centre[0], centre[1], reach) : run.troops) {
      if (troop.gone || played.has(troop.key) || !relations.hostile(troop.owner, body.owner)) continue;
      if (kmBetween(troop.lng, troop.lat, centre[0], centre[1], measure) > reach) continue;
      (round.get(troop.key) ?? round.set(troop.key, []).get(troop.key)).push(troop);
    }
    for (const key of [...round.keys()].sort()) {
      const near = round.get(key).sort((one, other) => one.at - other.at);
      // Those going for it already: at grips with one shut in, sent at one, or under an attack on where they stand.
      let have = 0;
      const ways = [];
      const wayOf = (troop) => {
        const [x, y] = localKm(troop.lng, troop.lat, centre[0], centre[1], measure);
        const length = Math.sqrt(x * x + y * y);
        return length > 0 ? [x / length, y / length] : [0, 0];
      };
      for (const troop of near) {
        const order = troop.orderId ? orders.get(troop.orderId) : null;
        const onIt = shut.has(troop.task?.prey) || (order && order.kind === "attack" && order.regions.some((id) => regions.includes(atlas.indexOf.get(id))));
        if (!onIt) continue;
        have += attackOf(troop);
        ways.push(wayOf(troop));
      }
      if (have >= CLOSE_ODDS * worth) continue;
      const free = near.filter((troop) => freeToGo(troop, orders, waiting)).map((troop) => ({ troop, km: kmBetween(troop.lng, troop.lat, centre[0], centre[1], measure) }))
        .sort((one, other) => one.km - other.km || one.troop.at - other.troop.at);
      const sent = [];
      for (const { troop } of free) {
        if (sent.length >= CLOSE_MOST || have >= CLOSE_ODDS * worth) break;
        const way = wayOf(troop);
        if (ways.some((other) => other[0] * way[0] + other[1] * way[1] > CLOSE_APART_COS)) continue;
        ways.push(way);
        sent.push(troop);
        have += attackOf(troop);
      }
      if (sent.length === 0) continue;
      run.give({ owner: sent[0].owner, by: "staff", kind: "attack", units: sent.map((troop) => troop.id), regions: regions.map((region) => atlas.regions[region].id) });
      for (const troop of sent) orders.set(troop.orderId, run.orders[run.orders.length - 1]);
      run.say({ k: "closing", owner: sent[0].owner, on: body.owner, at: regions[0], count: sent.length });
    }
  }
};

const answerBreakthroughs = (run, played, orders, waiting) => {
  const { atlas, ground, holders, relations, era } = run;
  const { measure } = atlas;
  const scale = scaleOf(era);
  const ring = BREAKTHROUGH_RING_KM * scale;
  if (!run.answered) run.answered = new Map();
  // The spearheads on each country's own land, by the country's name as compared.
  const heads = new Map();
  for (const troop of run.troops) {
    if (troop.gone || troop.out || troop.idle || troop.region < 0) continue;
    const lawful = holders.sovereign(troop.region);
    const key = nameKey(lawful);
    if (!key || played.has(key) || !relations.hostile(troop.owner, lawful)) continue;
    const last = run.answered.get(key);
    if (last !== undefined && run.day - last < BREAKTHROUGH_LOOK_DAYS) continue;
    let enclosed = 0;
    for (const [east, north] of WAYS) {
      const at = offsetBy(troop.lng, troop.lat, east * ring, north * ring, measure);
      const region = atlas.regionAt(at[0], at[1]);
      if (region >= 0 && relations.together(lawful, ground.holderAt(at[0], at[1], region))) enclosed += 1;
    }
    if (enclosed >= BREAKTHROUGH_ENCLOSED) (heads.get(key) ?? heads.set(key, { lawful, troops: [] }).get(key)).troops.push(troop);
  }
  const reach = BREAKTHROUGH_REACH_KM * scale;
  const oddsKm = BREAKTHROUGH_ODDS_KM * scale;
  const worthNear = (troop, side) => {
    let worth = 0;
    for (const other of run.nearby ? run.nearby.near(troop.lng, troop.lat, oddsKm) : run.troops) {
      if (other.gone || other.out || kmBetween(troop.lng, troop.lat, other.lng, other.lat, measure) > oddsKm) continue;
      if (side(other)) worth += attackOf(other);
    }
    return worth;
  };
  for (const key of [...heads.keys()].sort()) {
    const { lawful, troops } = heads.get(key);
    let answered = false;
    for (const head of troops) {
      const answering = [];
      for (const troop of run.nearby ? run.nearby.near(head.lng, head.lat, reach) : run.troops) {
        if (troop.key !== key || !freeToGo(troop, orders, waiting) || kmBetween(troop.lng, troop.lat, head.lng, head.lat, measure) > reach) continue;
        const ours = worthNear(troop, (other) => relations.together(lawful, other.owner));
        const theirs = worthNear(troop, (other) => relations.hostile(lawful, other.owner));
        if (ours >= BREAKTHROUGH_COUNTER_ODDS * theirs) answering.push(troop);
      }
      if (answering.length === 0) continue;
      answering.sort((one, other) => one.at - other.at);
      const given = run.give({ owner: answering[0].owner, by: "staff", kind: "attack", units: answering.map((troop) => troop.id), regions: [atlas.regions[head.region].id] });
      if (!given) continue;
      for (const troop of answering) orders.set(troop.orderId, given);
      answered = true;
      run.say({ k: "counter", owner: answering[0].owner, on: head.owner, at: head.region, count: answering.length });
    }
    if (answered) run.answered.set(key, run.day);
  }
};
