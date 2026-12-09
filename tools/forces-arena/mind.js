/*! Open Historia — forces: a commander that decides for each formation by itself © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "instead of a linear scoring model, what if it were a nn that you fed alot
// more much more detailed information to to make it truely dynamic rather than
// just like picking from things to do" (the owner, 2026-11-15).
//
// The arena's alone: no game loads it (it never learnt enough to lead a war), so it lives here, beside the tools
// that train and measure it (mind-*.mjs), and reads the engine from src/runtime/forces.
//
// The commander of planner.js reads the whole war and picks one plan for the
// whole army. This one decides for every formation separately, and what it
// decides between is not a list of plans: it is the things that formation
// could really do this morning, made from where it stands and how the war lies.
//
//   candidates   for one formation: go on as it is; dig in where it stands;
//                take a place in the line along the nearest threatened border
//                that is short of formations, or along one of those that cover
//                its capital; attack the nearest of the enemy's formations, or
//                the weakest in reach, or the nearest that has broken into its
//                own country; conquer the nearest of the enemy's regions on its
//                border, or the weakest held of them; join the broad front (all
//                of his regions on its border), the drive for his capital, the
//                way round through ground he has left empty, or one arm of the
//                two that close behind his main body; take back its own ground
//                that is lost; fall back on its own capital. One that does not
//                exist this morning is not offered, nor is what it is doing
//                already (that is going on as it is)
//   what it is   every candidate is told to a small network with all that is
//   told         known that bears on it: the formation itself (strength,
//                supply, how tired, how dug in, what it is doing, its kind),
//                where it stands and how far it is from its own ground, the
//                enemy's, and both capitals, how each capital is covered, the
//                line it is in (who stands beside it, how far off to its left
//                and its right), the three nearest of the enemy (how far, which
//                way from the way it faces, how strong, dug in or pressing, on
//                whose ground), the odds round it, the whole war (planner.js
//                situationOf), and the candidate (how far, the odds there, how
//                much of the enemy stands on it, whose ground, a town or a
//                capital there, how many regions it names, how many of its side
//                were sent there already this morning, which way it lies)
//   it decides   the network gives each candidate a number and the formation
//                does the one with the highest. Formations are gone through
//                in a fixed order and each is told what those before it were
//                sent to do, so they do not all go to one place
//   it orders    what was decided is given as the orders a player could give
//                (state.js): those sent to one place under one order
//
// Nothing is tried out: a look is one reading of the war and a few thousand
// sums a formation ("it should decide the best stratagy so it doesnt take
// forever", the owner, the same day). What the network has learnt
// (mindWeights.js) it learnt in training (tools/forces-arena/mind-train.mjs):
// from a teacher that does try things out (planner.js PLANS, every one of them
// on a copy of the war), and then from how its own wars ended.
//
// The network is a few layers of sums with nothing but adding, multiplying
// and taking the larger of two numbers in it, so every machine gets the same
// answer from it.
//
// Pure, the same on every machine, and runs in bare node.

import { LINK_KM, SEEK_KM, STOCK_DAYS } from "../../src/runtime/forces/constants.js";
import { bearingOf, cosine, kmBetween, sine } from "../../src/runtime/forces/globe.js";
import { MIND_WEIGHTS } from "./mindWeights.js";
import { nameKey } from "../../src/runtime/forces/parties.js";
import { situationOf, standingOf } from "../../src/runtime/forces/planner.js";
import { holdBorder, lineWants, mobilise, plainStaff, readWar } from "../../src/runtime/forces/staff.js";
import { pointOf } from "../../src/runtime/forces/state.js";

// What a formation may be sent to do, in the order the network is told them.
export const CANDIDATES = Object.freeze(["keep", "dig", "line", "cover", "nearest", "weakest", "intruder", "ground", "soft", "front", "drive", "gap", "left", "right", "retake", "fallback"]);
// Those that hold a line, those that go for the enemy's formations, and those that take ground.
const LINES = new Set(["line", "cover"]);
const STRIKES = new Set(["nearest", "weakest", "intruder"]);
const TAKES = new Set(["ground", "soft", "front", "drive", "gap", "left", "right", "retake"]);
// Those that go onto the enemy's own ground: a staff the story has told to defend is offered none of them.
const ABROAD = new Set(["ground", "soft", "front", "drive", "gap", "left", "right"]);
// Those that are a way into his country, begun at its first region: the rest are gone at where they are nearest.
const WAYS = new Set(["drive", "gap", "left", "right"]);
// How many of the enemy's formations nearest a formation it is told of.
export const ENEMIES_SEEN = 3;
// How many numbers a formation is told of itself and its war (BASE_SIZE), and of one candidate (CANDIDATE_SIZE).
export const BASE_SIZE = 13 + 2 + 6 + 4 + 2 + ENEMIES_SEEN * 8 + 20;
export const CANDIDATE_SIZE = CANDIDATES.length + 12;
export const INPUT_SIZE = BASE_SIZE + CANDIDATE_SIZE;
// The distances things are told by, in kilometres: near, and far.
const NEAR_KM = 300;
const FAR_KM = 600;
// How deep into the enemy's country a drive is ordered at once (as planner.js has it).
const DRIVE_REGIONS_MOST = 6;
// How many of the threatened borders nearest its capital are the ones that cover it (as planner.js has it).
const COVER_BORDERS = 3;
const RAD = 3.141592653589793 / 180;

const clamp = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
const middleOf = (path) => path[Math.floor(path.length / 2)];
const live = (order) => order.state === "standing" || order.state === "under-way";

// ---- the network -----------------------------------------------------------------------

// What the network makes of one candidate: its layers one after another, each a sum a unit, and nothing below
// nought passed on but from the last.
//   weights   { layers: [{ into, out, w: [out * into numbers, a row a unit], b: [out numbers] }, ...] }
export const scoreOf = (weights, input) => {
  let values = input;
  const layers = weights.layers;
  for (let at = 0; at < layers.length; at += 1) {
    const { into, out, w, b } = layers[at];
    const next = new Float64Array(out);
    const last = at + 1 === layers.length;
    for (let unit = 0; unit < out; unit += 1) {
      let sum = b[unit];
      const row = unit * into;
      for (let from = 0; from < into; from += 1) sum += w[row + from] * values[from];
      next[unit] = !last && sum < 0 ? 0 : sum;
    }
    values = next;
  }
  return values[0];
};
// Whether a set of weights is a network that has learnt something: one of the right size, told so.
export const learnt = (weights) => Boolean(weights?.trained) && Array.isArray(weights?.layers) && weights.layers.length > 0 && weights.layers[0].into === INPUT_SIZE;

// ---- reading the war for a look ------------------------------------------------------------

// The regions on the way from one to another over ground a test says may be gone through, the fewest borders,
// or null where there is no such way. (As planner.js finds its ways: the helper is its own.)
const wayThrough = (run, from, to, open) => {
  const { atlas } = run;
  if (from === to) return [from];
  const came = new Map([[from, -1]]);
  let edge = [from];
  while (edge.length > 0 && !came.has(to)) {
    const next = [];
    for (const region of edge) {
      for (const at of atlas.regions[region].links) {
        const link = atlas.links[at];
        const other = link.a === region ? link.b : link.a;
        if (came.has(other) || !open(other)) continue;
        came.set(other, region);
        next.push(other);
      }
    }
    edge = next.sort((a, b) => a - b);
  }
  if (!came.has(to)) return null;
  const way = [];
  for (let region = to; region >= 0; region = came.get(region)) way.unshift(region);
  return way;
};
// The capital region of whoever holds a region, where the game knows it and that holder still has it (as planner.js).
const seatBehind = (run, region) => {
  const seat = run.capitalRegionOf(run.holders.land(region) || run.holders.holder(region));
  return seat >= 0 && run.relations.together(run.holders.holder(seat), run.holders.holder(region)) ? seat : -1;
};

// The ground a whole army could go for, the same for every formation of it: [{ kind, regions }], the regions in
// the order they are to be taken. They are the offensives planner.js knows, so that what its plans order is
// something a formation can be sent to do here as well.
//   front    all of the enemy's regions on its border, the weakest held first (a broad front)
//   drive    from the weakest held of them toward the capital behind it
//   gap      a way to his capital over ground he has nobody standing in, where he has left one
//   left, right   two arms in on either side of where he is strongest, to meet behind him
//   retake   its own ground that he has taken
const objectivesOf = (run, war, frontier) => {
  const { atlas } = run;
  const list = [];
  const add = (kind, regions) => {
    if (regions.length > 0) list.push({ kind, regions });
  };
  add("front", frontier.map((target) => target.region));
  const first = frontier[0];
  if (first) {
    const seat = seatBehind(run, first.region);
    add("drive", ((seat >= 0 ? wayThrough(run, first.region, seat, war.enemys) : null) ?? [first.region]).slice(0, DRIVE_REGIONS_MOST));
  }
  const empty = (region) => war.enemys(region) && !(war.foe[region] > 0);
  for (const target of frontier) {
    if (target.foe > 0) break;
    const seat = seatBehind(run, target.region);
    const way = seat >= 0 ? wayThrough(run, target.region, seat, (region) => empty(region) || region === seat) : null;
    if (!way) continue;
    add("gap", way.slice(0, DRIVE_REGIONS_MOST));
    break;
  }
  const body = [...frontier].sort((one, other) => other.foe - one.foe || one.region - other.region)[0];
  if (body && body.foe > 0 && frontier.length >= 3) {
    const at = atlas.regions[body.region].at;
    const sides = frontier.filter((target) => target !== body).map((target) => {
      const place = atlas.regions[target.region].at;
      return { target, km: kmBetween(at[0], at[1], place[0], place[1], atlas.measure), east: place[0] - at[0] + (place[1] - at[1]) };
    }).sort((one, other) => one.km - other.km || one.target.region - other.target.region).slice(0, 6);
    const nearer = (one, other) => one.target.foe - other.target.foe || one.km - other.km;
    const left = sides.filter((side) => side.east < 0).sort(nearer)[0];
    const right = sides.filter((side) => side.east >= 0).sort(nearer)[0];
    if (left && right) {
      // Behind him: a region of his next to the one he stands in that does not touch its own ground.
      const front = new Set(frontier.map((target) => target.region));
      const behind = atlas.regions[body.region].links.map((link) => (atlas.links[link].a === body.region ? atlas.links[link].b : atlas.links[link].a))
        .filter((region) => war.enemys(region) && !front.has(region)).sort((a, b) => a - b)[0];
      for (const [kind, arm] of [["left", left], ["right", right]]) {
        const way = behind !== undefined ? wayThrough(run, arm.target.region, behind, (region) => war.enemys(region) && region !== body.region) : null;
        add(kind, (way ?? [arm.target.region]).slice(0, DRIVE_REGIONS_MOST));
      }
    }
  }
  add("retake", war.targets.filter((target) => target.lawful).map((target) => target.region));
  return list;
};

// What the staff's own standing order has a formation doing, as the key of the candidate that is that: digging
// in where it stood, holding a border's line, or dug in at its capital. null for one with nothing of the kind.
const doingBy = (look, troop) => {
  const order = troop.orderId ? look.orders.get(troop.orderId) : null;
  if (!order || order.by !== "staff" || (order.kind !== "dig" && order.kind !== "hold")) return null;
  const at = order.path ? order.path[0] : order.to;
  if (!at) return "dig";
  for (const border of look.borders) if (border.head && border.head[0] === at[0] && border.head[1] === at[1]) return border.key;
  if (look.home && kmBetween(at[0], at[1], look.home[0], look.home[1], look.run.atlas.measure) <= 1) return "fallback";
  return null;
};
export const doingOf = (look, troop) => look.doing.get(troop.id) ?? null;

// What a country's commander has before it as it looks at its war: the war as its staff reads it, the whole
// of it as numbers, both sides' formations, the places that matter, and what has been sent where so far.
export const lookOf = (run, owner, posture = "attack") => {
  const { atlas, relations, era, ground } = run;
  const { measure } = atlas;
  const war = readWar(run, owner);
  const whole = situationOf(run, owner, war, standingOf(run, owner));
  const friends = [];
  const foes = [];
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0) continue;
    if (relations.together(owner, troop.owner)) friends.push(troop);
    else if (relations.hostile(owner, troop.owner)) foes.push({ troop, onOurs: relations.together(owner, ground.holderAt(troop.lng, troop.lat, troop.region)) });
  }
  const seat = run.capitalRegionOf(owner);
  const home = seat >= 0 && war.mine(seat) ? atlas.regions[seat].at : null;
  const foeSeats = [];
  for (const name of relations.enemiesOf(owner)) {
    const region = run.capitalRegionOf(name);
    if (region >= 0 && war.enemys(region) && !foeSeats.some((entry) => entry.region === region)) foeSeats.push({ region, at: atlas.regions[region].at });
  }
  const reach = LINK_KM[era];
  // The lines along its threatened borders, the most threatened first (as planner.js shares them out): how
  // many each asks for, and who of its own holds it already under the staff's order.
  const borders = [...war.threatened].sort((one, other) => other.threat - one.threat || other.km - one.km || one.region - other.region)
    .map((entry) => ({ entry, key: `line|${entry.region}`, middle: middleOf(entry.path), head: pointOf(entry.path[0]), held: [], wants: Math.max(lineWants(run, entry.km), Math.ceil(entry.threat / 3)) }));
  // Those of them that cover its capital: the nearest few to it.
  const away = (border) => kmBetween(home[0], home[1], border.middle[0], border.middle[1], measure);
  const cover = home ? [...borders].sort((one, other) => away(one) - away(other) || one.entry.region - other.entry.region).slice(0, COVER_BORDERS) : [];
  // The enemy's regions on its border that could be taken, the weakest held first (as planner.js ranks them).
  const frontier = war.targets.filter((target) => !target.lawful).sort((one, other) => one.foe - other.foe || (other.capital ? 1 : 0) - (one.capital ? 1 : 0) || (other.town ? 1 : 0) - (one.town ? 1 : 0) || one.region - other.region);
  // How its own capital is covered: its side's strength standing by it against the enemy's that is near it. And
  // how bare the nearest of the enemy's is.
  let seatOdds = 0.5;
  if (home) {
    let ours = 0;
    let theirs = 0;
    for (const troop of friends) if (kmBetween(troop.lng, troop.lat, home[0], home[1], measure) <= 2 * reach) ours += troop.strength;
    for (const foe of foes) if (kmBetween(foe.troop.lng, foe.troop.lat, home[0], home[1], measure) <= NEAR_KM) theirs += foe.troop.strength;
    if (ours + theirs > 0) seatOdds = ours / (ours + theirs);
  }
  let seatBare = 0;
  for (const entry of foeSeats) {
    let guard = 0;
    for (const foe of foes) if (kmBetween(foe.troop.lng, foe.troop.lat, entry.at[0], entry.at[1], measure) <= 2 * reach) guard += foe.troop.strength;
    seatBare = Math.max(seatBare, 1 - clamp(guard / 300));
  }
  const look = {
    run,
    owner,
    posture,
    war,
    whole,
    friends,
    foes,
    reach,
    home,
    foeSeats,
    orders: new Map(run.orders.filter(live).map((order) => [order.id, order])),
    borders,
    cover,
    frontier,
    objectives: objectivesOf(run, war, frontier),
    seatOdds,
    seatBare,
    doing: new Map(),
    sent: new Map(),
    oddsAt: new Map(),
  };
  const lineOf = new Map(borders.map((border) => [border.key, border]));
  for (const troop of war.own) {
    const doing = doingBy(look, troop);
    if (!doing) continue;
    look.doing.set(troop.id, doing);
    lineOf.get(doing)?.held.push(troop);
  }
  return look;
};

// ---- what one formation could do -----------------------------------------------------------

// The things a formation could be sent to do this morning: [{ kind, key, place, region, ... }]. `key` names
// what it would be sent to do, the same for every formation sent to do the same; `place` is where that is.
export const candidatesOf = (look, troop) => {
  const { run, owner, posture, foes, home, borders, cover, frontier, objectives, sent } = look;
  const { atlas, era } = run;
  const { measure } = atlas;
  const here = [troop.lng, troop.lat];
  const far = (place) => kmBetween(troop.lng, troop.lat, place[0], place[1], measure);
  const doing = doingOf(look, troop);
  const list = [{ kind: "keep", key: "keep", place: here, region: troop.region }];
  // (What it is doing already is not offered again: that is going on as it is. And nothing is offered twice.)
  const offer = (candidate) => {
    if (candidate.key !== doing && !list.some((entry) => entry.key === candidate.key)) list.push(candidate);
  };
  offer({ kind: "dig", key: "dig", place: here, region: troop.region });

  // A place in a line: the nearest of the borders still short of what it asks for; with none short, the nearest
  // of them, for a formation that holds no line yet. And the nearest of those that cover its capital.
  const inLine = borders.some((border) => border.key === doing);
  const shortOf = (border) => border.wants - border.held.length - (sent.get(border.key) ?? 0);
  const lineTo = (kind, border) => offer({ kind, key: border.key, place: border.middle, region: border.entry.region, border, short: shortOf(border) });
  let line = null;
  for (const border of borders) {
    if (border.key === doing) continue;
    const short = shortOf(border) > 0;
    if (!short && inLine) continue;
    const rank = far(border.middle) + (short ? 0 : 10000);
    if (!line || rank < line.rank) line = { border, rank };
  }
  if (line) lineTo("line", line.border);
  let guard = null;
  for (const border of cover) {
    if (border.key === doing) continue;
    const km = far(border.middle);
    if (!guard || km < guard.km) guard = { border, km };
  }
  if (guard) lineTo("cover", guard.border);

  // The enemy's formations: the nearest, the weakest in reach, and the nearest standing on its own side's ground.
  let nearest = null;
  let weakest = null;
  let intruder = null;
  const seek = 2 * SEEK_KM[era];
  for (const foe of foes) {
    const km = far([foe.troop.lng, foe.troop.lat]);
    if (km <= 400 && (!nearest || km < nearest.km)) nearest = { foe, km };
    if (km <= seek && (!weakest || foe.troop.strength < weakest.foe.troop.strength || (foe.troop.strength === weakest.foe.troop.strength && km < weakest.km))) weakest = { foe, km };
    if (foe.onOurs && km <= 500 && (!intruder || km < intruder.km)) intruder = { foe, km };
  }
  // (An attack is ordered on the region he stands in: all sent against that region go under one order.)
  const strike = (kind, found) => offer({ kind, key: `strike|${found.foe.troop.region}`, place: [found.foe.troop.lng, found.foe.troop.lat], region: found.foe.troop.region, prey: found.foe.troop, onOurs: found.foe.onOurs });
  if (nearest) strike("nearest", nearest);
  if (weakest) strike("weakest", weakest);
  if (intruder) strike("intruder", intruder);

  // The enemy's ground: the nearest of his regions on its border, the weakest held of them, and what the whole
  // army could go for. A way into his country is gone at from its first region, the rest where they are nearest.
  const takes = (kind, regions) => {
    let near = regions[0];
    if (!WAYS.has(kind)) {
      let least = Infinity;
      for (const region of regions) {
        const km = far(atlas.regions[region].at);
        if (km < least) {
          least = km;
          near = region;
        }
      }
    }
    offer({ kind, key: `take|${regions.join(",")}`, place: atlas.regions[near].at, region: near, regions });
  };
  let ground = null;
  let soft = null;
  for (const target of frontier) {
    const km = far(atlas.regions[target.region].at);
    if (!ground || km < ground.km) ground = { target, km };
    if (!soft || target.foe < soft.target.foe || (target.foe === soft.target.foe && km < soft.km)) soft = { target, km };
  }
  if (ground) takes("ground", [ground.target.region]);
  if (soft) takes("soft", [soft.target.region]);
  for (const objective of objectives) takes(objective.kind, objective.regions);

  if (home && far(home) > 30) offer({ kind: "fallback", key: "fallback", place: home, region: run.capitalRegionOf(owner) });

  // A staff the story has told to defend goes onto none of the enemy's ground.
  if (posture !== "defend") return list;
  return list.filter((entry) => !ABROAD.has(entry.kind) && !(STRIKES.has(entry.kind) && !entry.onOurs));
};

// ---- what the network is told ----------------------------------------------------------------

// What a formation is told of itself and its war (BASE_SIZE numbers), with the way it faces.
const baseOf = (look, troop) => {
  const { run, owner, whole, friends, foes, reach, home, foeSeats, frontier, borders, seatOdds, seatBare } = look;
  const { atlas, relations, era, ground } = run;
  const { measure } = atlas;
  const far = (place) => kmBetween(troop.lng, troop.lat, place[0], place[1], measure);
  const base = new Float64Array(BASE_SIZE);
  let at = 0;
  const put = (value) => {
    base[at] = value;
    at += 1;
  };
  // Itself.
  put(troop.strength / 100);
  put(clamp(troop.stock / STOCK_DAYS[era]));
  put(clamp(troop.tired));
  put(clamp(troop.works / 3));
  for (const mode of ["ease", "station", "defend", "attack", "conquer"]) put(troop.mode === mode ? 1 : 0);
  put(troop.kind === "armor" ? 1 : 0);
  put(troop.kind === "artillery" ? 1 : 0);
  put(troop.fought ? 1 : 0);
  put(troop.pinned ? 1 : 0);
  // What it is doing: in a line the staff put it in, or under no order at all.
  const doing = doingOf(look, troop);
  put(borders.some((border) => border.key === doing) ? 1 : 0);
  put(troop.orderId ? 0 : 1);
  // The enemy nearest it, nearest first, and the way it faces: toward the nearest of them, else toward the
  // nearest of his ground on its border.
  const seen = foes.map((foe) => ({ foe, km: far([foe.troop.lng, foe.troop.lat]) })).sort((one, other) => one.km - other.km || one.foe.troop.at - other.foe.troop.at);
  let nearestTarget = Infinity;
  let toward = null;
  for (const target of frontier) {
    const km = far(atlas.regions[target.region].at);
    if (km < nearestTarget) {
      nearestTarget = km;
      toward = atlas.regions[target.region].at;
    }
  }
  const facing = seen.length > 0 && seen[0].km <= FAR_KM ? bearingOf(troop.lng, troop.lat, seen[0].foe.troop.lng, seen[0].foe.troop.lat, measure) : toward ? bearingOf(troop.lng, troop.lat, toward[0], toward[1], measure) : 0;
  // Where it stands.
  put(relations.together(owner, ground.holderAt(troop.lng, troop.lat, troop.region)) ? 1 : 0);
  put(seen.length > 0 ? clamp(seen[0].km / NEAR_KM) : 1);
  put(home ? clamp(far(home) / FAR_KM) : 1);
  let seat = Infinity;
  for (const entry of foeSeats) seat = Math.min(seat, far(entry.at));
  put(clamp(seat / FAR_KM));
  put(clamp(nearestTarget / NEAR_KM));
  let border = Infinity;
  for (const entry of borders) border = Math.min(border, far(entry.middle));
  put(clamp(border / NEAR_KM));
  // Its line: who of its side is within reach, how far off the nearest is to its left and to its right (a half
  // is the farthest two may stand and still be a line), and the odds round it.
  let beside = 0;
  let left = 2 * reach;
  let right = 2 * reach;
  let ours = 0;
  for (const friend of friends) {
    if (friend === troop) {
      ours += friend.strength;
      continue;
    }
    const km = far([friend.lng, friend.lat]);
    if (km > 2 * reach) continue;
    ours += friend.strength;
    if (km <= reach) beside += 1;
    const turn = (bearingOf(troop.lng, troop.lat, friend.lng, friend.lat, measure) - facing + 540) % 360 - 180;
    if (turn >= 0) right = Math.min(right, km);
    else left = Math.min(left, km);
  }
  let theirs = 0;
  for (const entry of seen) if (entry.km <= 2 * reach) theirs += entry.foe.troop.strength;
  put(clamp(beside / 6));
  put(left / (2 * reach));
  put(right / (2 * reach));
  put(ours + theirs > 0 ? ours / (ours + theirs) : 0.5);
  // The capitals: how its own is covered, and how bare the enemy's is.
  put(seatOdds);
  put(seatBare);
  // The nearest of the enemy.
  for (let index = 0; index < ENEMIES_SEEN; index += 1) {
    const entry = seen[index];
    if (!entry || entry.km > FAR_KM) {
      for (let blank = 0; blank < 8; blank += 1) put(0);
      continue;
    }
    const turn = (bearingOf(troop.lng, troop.lat, entry.foe.troop.lng, entry.foe.troop.lat, measure) - facing) * RAD;
    put(1);
    put(clamp(entry.km / NEAR_KM));
    put(sine(turn));
    put(cosine(turn));
    put(entry.foe.troop.strength / 100);
    put(entry.foe.troop.works >= 1 ? 1 : 0);
    put(entry.foe.troop.mode === "conquer" || entry.foe.troop.mode === "attack" ? 1 : 0);
    put(entry.foe.onOurs ? 1 : 0);
  }
  // The whole war.
  for (const value of whole) put(value);
  return { base, facing };
};

// Both sides' strength standing within two links of a place (found once a place a look).
const strengthAt = (look, lng, lat) => {
  const name = `${lng}|${lat}`;
  let found = look.oddsAt.get(name);
  if (!found) {
    const { measure } = look.run.atlas;
    const within = 2 * look.reach;
    found = { ours: 0, theirs: 0 };
    for (const friend of look.friends) if (kmBetween(friend.lng, friend.lat, lng, lat, measure) <= within) found.ours += friend.strength;
    for (const foe of look.foes) if (kmBetween(foe.troop.lng, foe.troop.lat, lng, lat, measure) <= within) found.theirs += foe.troop.strength;
    look.oddsAt.set(name, found);
  }
  return found;
};

// What the network is told of one candidate (CANDIDATE_SIZE numbers).
const detailOf = (look, troop, candidate, facing) => {
  const { run, owner, war, reach, sent } = look;
  const { atlas, relations, holders } = run;
  const { measure } = atlas;
  const detail = new Float64Array(CANDIDATE_SIZE);
  detail[CANDIDATES.indexOf(candidate.kind)] = 1;
  let at = CANDIDATES.length;
  const put = (value) => {
    detail[at] = value;
    at += 1;
  };
  const [lng, lat] = candidate.place;
  const km = kmBetween(troop.lng, troop.lat, lng, lat, measure);
  const already = sent.get(candidate.key) ?? 0;
  // The odds there with it: its side's strength by the place, itself counted once, against the enemy's.
  const there = strengthAt(look, lng, lat);
  const ours = there.ours + (km <= 2 * reach ? 0 : troop.strength);
  // What of the enemy stands on it, and whether a town or a capital is there: over every region it names.
  let standing = 0;
  let town = 0;
  let capital = 0;
  const regions = candidate.regions ?? (candidate.region >= 0 ? [candidate.region] : []);
  for (const region of regions) {
    standing += war.foe[region];
    if (run.cityRegions[region] === 1) town = 1;
    if (run.capitalIn(region)) capital = 1;
  }
  if (candidate.border) standing = candidate.border.entry.threat;
  put(clamp(km / NEAR_KM));
  put(ours + there.theirs > 0 ? ours / (ours + there.theirs) : 0.5);
  put(clamp(there.theirs / 500));
  put(candidate.region >= 0 && (war.mine(candidate.region) || relations.together(owner, holders.holder(candidate.region))) ? 1 : 0);
  put(town);
  put(capital);
  put(clamp(already / 6));
  put(candidate.border ? clamp(candidate.short / Math.max(1, candidate.border.wants)) : 0);
  put(km > 1 ? (cosine((bearingOf(troop.lng, troop.lat, lng, lat, measure) - facing) * RAD) + 1) / 2 : 0.5);
  put(candidate.regions ? clamp(candidate.regions.length / 8) : 0);
  put(clamp(standing / 6));
  put(war.free.length > 0 ? clamp(already / war.free.length) : 0);
  return detail;
};

// One candidate as the network is told it: the formation and its war, then the candidate.
export const inputOf = (base, detail) => {
  const input = new Float64Array(INPUT_SIZE);
  input.set(base, 0);
  input.set(detail, BASE_SIZE);
  return input;
};

// ---- deciding, a formation at a time -----------------------------------------------------------

// Every free formation of a look decided, in the order of the list: [{ troop, candidates, base, details, chosen }]
// with `chosen` the place in `candidates` of what it is to do. Each is told what those before it were sent to.
//   choose   ({ troop, candidates, base, details }) => the place in `candidates` of what it is to do (what the
//            network scores highest where none is given: a trainer gives its own)
export const decideAll = (look, weights, choose = null) => {
  const decisions = [];
  const free = [...look.war.free].sort((one, other) => one.at - other.at);
  for (const troop of free) {
    const candidates = candidatesOf(look, troop);
    const { base, facing } = baseOf(look, troop);
    const details = candidates.map((candidate) => detailOf(look, troop, candidate, facing));
    const entry = { troop, candidates, base, details, chosen: 0 };
    if (typeof choose === "function") entry.chosen = choose(entry);
    else {
      let most = -Infinity;
      for (let at = 0; at < candidates.length; at += 1) {
        const score = scoreOf(weights, inputOf(base, details[at]));
        if (score > most) {
          most = score;
          entry.chosen = at;
        }
      }
    }
    if (!(entry.chosen >= 0 && entry.chosen < candidates.length)) entry.chosen = 0;
    const picked = candidates[entry.chosen];
    if (picked.kind !== "keep" && picked.kind !== "dig") look.sent.set(picked.key, (look.sent.get(picked.key) ?? 0) + 1);
    decisions.push(entry);
  }
  return decisions;
};

// What was decided, given as orders: those sent to do the same under one order.
export const giveDecisions = (look, decisions) => {
  const { run, owner } = look;
  const { atlas } = run;
  const bodies = new Map();
  // (Those sent to do something new: a line they held is no longer theirs.)
  const sentOff = new Set();
  for (const entry of decisions) {
    const picked = entry.candidates[entry.chosen];
    if (picked.kind === "keep") continue;
    sentOff.add(entry.troop.id);
    const body = bodies.get(picked.key) ?? { picked, troops: [] };
    body.troops.push(entry.troop);
    bodies.set(picked.key, body);
  }
  const decided = new Set(decisions.map((entry) => entry.troop.id));
  const ids = (troops) => troops.map((troop) => troop.id);
  for (const { picked, troops } of bodies.values()) {
    if (picked.kind === "dig") run.give({ owner, by: "staff", kind: "dig", units: ids(troops) });
    // (A line is one order for all who hold it: those there already that are staying, and those now sent.)
    else if (LINES.has(picked.kind)) holdBorder(run, owner, picked.border.entry, [...picked.border.held.filter((troop) => decided.has(troop.id) && !sentOff.has(troop.id)), ...troops]);
    else if (STRIKES.has(picked.kind)) run.give({ owner, by: "staff", kind: "attack", units: ids(troops), regions: [atlas.regions[picked.region].id] });
    else if (TAKES.has(picked.kind)) run.give({ owner, by: "staff", kind: "take", units: ids(troops), regions: picked.regions.map((region) => atlas.regions[region].id) });
    else if (picked.kind === "fallback") run.give({ owner, by: "staff", kind: "dig", units: ids(troops), to: picked.place });
  }
};

// ---- the commander ---------------------------------------------------------------------

// A commander, as a staff's `command`: (run, owner, posture) => void.
//   weights   what its network has learnt (mindWeights.js). With none learnt it goes on as the plain staff would
//   tell      ({ owner, day, decisions }) => void: what it decided, for whoever is watching (a trainer, a test)
export const createMindCommander = ({ weights = MIND_WEIGHTS, tell = null } = {}) => (run, owner, posture = "attack") => {
  // (In a copy of a war a teacher is trying a plan on, everybody fights the plain way.)
  if (run.copied || !learnt(weights)) {
    plainStaff(run, owner, posture);
    return;
  }
  if (!run.troops.some((troop) => !troop.gone && troop.key === nameKey(owner) && troop.region >= 0)) return;
  mobilise(run, owner);
  const look = lookOf(run, owner, posture);
  const decisions = decideAll(look, weights);
  giveDecisions(look, decisions);
  if (typeof tell === "function") tell({ owner, day: run.day, decisions });
};
