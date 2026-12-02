/*! Open Historia — forces: the commander of a country nobody plays © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "does the ai that was trained for the old system still work or does this need
// a new one? if this needs a new one, train it and make sure it follows real
// battle stratagies and is trained to be super strategically intelligent and
// capable of beating any basic stratagy like always advancing or drawing a path
// straight into the enemy or always digging in, or trying to encompass your
// enemy and make sure its good against all of these and that it can exploit
// weaknesses left open by opponents" (the owner, 2026-11-15).
//
// The old one planned over battlefields, which are gone, so this is a new one.
// And, the same day: "for the training you can make it test multiple
// stratagies, but for the released model thats probably not a good idea and it
// should decide the best stratagy so it doesnt take forever to generate the
// stratagy". So it is made of two things, and a game runs only the first:
//
//   in a game      it reads its war as it stands (situationOf: the odds on its
//                  border, what of its own is lost, how near the enemy is to
//                  its capital, the gaps he has left, where he is massed, who
//                  is cut off, how worn each side is, whether he is pressing
//                  or dug in) and DECIDES: every plan it knows (PLANS) has a
//                  worth for that situation, worked out from what it has
//                  learnt (plannerPolicy.js), and it gives the plan worth
//                  most. One reading and a few sums, each time it looks. No
//                  plan is tried out
//   in training    a teacher does what a game has no time for (rehearsePlans):
//                  it tries every plan on a copy of the war, with the real
//                  engine, for LOOK_DAYS days against an enemy that goes on
//                  fighting, and weighs how each copy stands at the end
//                  against how the war stood (standingOf, valueOf).
//                  tools/forces-arena plays the commander against the basic
//                  strategies (HABITS: always advancing, a path straight into
//                  the enemy, always digging in, always trying to encompass,
//                  and the plain staff), has the teacher say at every look
//                  what each plan would have been worth there, and fits the
//                  commander's judgement to that. What it has learnt is the
//                  file a game reads
//
// The plans are real ways of fighting: hold the line; advance on a broad
// front; mass on the weakest place and drive for the enemy's capital; go
// through a gap he has left open; close two arms behind his main body; strike
// back at what has broken in and take back its own; shorten the line round
// its capital; go on as the plain staff would; or leave things as they are.
//
// A plan says what it is after (this ground, that border); how the formations
// it sends are laid out to get it is the formation the place calls for, of
// those that fit the plan (deploy.js, formationKinds.js): a broad advance as a
// line abreast, an echelon, a wedge, a feint, a pincer or a ring; a thrust as a
// blitzkrieg, a wedge or a column; its lines as the borders call for. What it
// reads (situationOf, detailOf) and what it has learnt are not changed by that.
//
// It gives only what a player could: orders and modes for its own formations
// (state.js). What the story has said is to happen (director.js) is not its to
// change: formations the story has sent are left to it.
//
// Pure, the same on every machine, and runs in bare node.

import { LAND_KINDS, STAFF_ALL_OUT_ODDS, STAFF_ATTACK_ODDS, STOCK_DAYS, TRIAL_FIDELITY } from "./constants.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { PLANNER_POLICY } from "./plannerPolicy.js";
import { PLANNER_WEIGHTS } from "./plannerWeights.js";
import { createForcesRun } from "./run.js";
import { deployAttack, deployDefence } from "./deploy.js";
import { clearIntruders, createStaff, lineWants, mobilise, nearestFree, plainStaff, readWar } from "./staff.js";
import { writeLevels } from "./supply.js";
import { writeLines } from "./works.js";

// How many days ahead the teacher tries a plan, and how deep into the enemy's country a drive is ordered at once.
export const LOOK_DAYS = 8;
const DRIVE_REGIONS_MOST = 6;
// What a plan's outcome is weighed by, in this order (valueOf).
export const WEIGHT_NAMES = Object.freeze(["home", "taken", "ownTowns", "foeTowns", "capital", "foeCapital", "strength", "numbers", "ownCut", "foeCut"]);

const ids = (troops) => troops.map((troop) => troop.id);
const middleOf = (path) => path[Math.floor(path.length / 2)];

// ---- how a war stands ------------------------------------------------------------------

// How a country's war stands, as numbers that can be compared before and after:
//   home, taken     the share of its side's own land its side holds, and of the enemy's land
//   ownTowns        the share of its side's own towns its side holds; foeTowns, of the enemy's
//   capital         1 while its own capital is its side's; foeCapital, how many of the enemy's are
//   strength        its side's share of all the strength in the war; numbers, of the formations
//   ownCut, foeCut  the share of its formations, and of the enemy's, with no supply reaching them
export const standingOf = (run, owner) => {
  const { atlas, holders, relations, ground } = run;
  const friend = (name) => Boolean(name) && relations.together(owner, name);
  let homeAll = 0;
  let homeHeld = 0;
  let foeAll = 0;
  let foeHeld = 0;
  let ownTowns = 0;
  let ownTownsHeld = 0;
  let foeTowns = 0;
  let foeTownsHeld = 0;
  for (let region = 0; region < atlas.regions.length; region += 1) {
    const lawful = holders.sovereign(region);
    const ours = friend(lawful);
    if (!ours && !relations.hostile(owner, lawful)) continue;
    const area = atlas.regions[region].areaKm2;
    const share = ground.has(region) ? ground.shareOf(region, friend) : friend(holders.holder(region)) ? 1 : 0;
    if (ours) {
      homeAll += area;
      homeHeld += area * share;
    } else {
      foeAll += area;
      foeHeld += area * share;
    }
    for (const town of run.townsIn(region)) {
      const weight = town.capital ? 3 : 1;
      if (ours) {
        ownTowns += weight;
        if (friend(town.holder)) ownTownsHeld += weight;
      } else {
        foeTowns += weight;
        if (friend(town.holder)) foeTownsHeld += weight;
      }
    }
  }
  let own = 0;
  let foe = 0;
  let ownCount = 0;
  let foeCount = 0;
  let ownCut = 0;
  let foeCut = 0;
  const foes = new Map();
  for (const troop of run.troops) {
    if (troop.gone) continue;
    if (friend(troop.owner)) {
      own += troop.strength;
      ownCount += 1;
      if (troop.dry > 0) ownCut += 1;
    } else if (relations.hostile(owner, troop.owner)) {
      foe += troop.strength;
      foeCount += 1;
      if (troop.dry > 0) foeCut += 1;
      foes.set(troop.key, troop.owner);
    }
  }
  const seat = run.capitalRegionOf(owner);
  let foeCapital = 0;
  for (const name of relations.enemiesOf(owner)) {
    const there = run.capitalRegionOf(name);
    if (there >= 0 && friend(holders.holder(there))) foeCapital += 1;
  }
  return {
    home: homeAll > 0 ? homeHeld / homeAll : 1,
    taken: foeAll > 0 ? foeHeld / foeAll : 0,
    ownTowns: ownTowns > 0 ? ownTownsHeld / ownTowns : 1,
    foeTowns: foeTowns > 0 ? foeTownsHeld / foeTowns : 0,
    capital: seat < 0 || friend(holders.holder(seat)) ? 1 : 0,
    foeCapital,
    strength: own + foe > 0 ? own / (own + foe) : 0.5,
    numbers: ownCount + foeCount > 0 ? ownCount / (ownCount + foeCount) : 0.5,
    ownCut: ownCount > 0 ? ownCut / ownCount : 0,
    foeCut: foeCount > 0 ? foeCut / foeCount : 0,
  };
};

// What a plan is worth: how the war stands after it, against how it stood, by the weights.
export const valueOf = (weights, before, after) => {
  let value = 0;
  for (let at = 0; at < WEIGHT_NAMES.length; at += 1) value += (Number(weights[at]) || 0) * (after[WEIGHT_NAMES[at]] - before[WEIGHT_NAMES[at]]);
  return value;
};

// ---- the plans ---------------------------------------------------------------------------

// The regions on the way from one to another through ground the enemy holds, the fewest borders: [from, ..., to],
// or null where there is no such way. `open` says which regions may be gone through.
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

// Lines held along the threatened borders by so many of the free formations in all: shared out by what each
// border asks, the most threatened first.
const holdLines = (run, owner, war, count) => {
  const borders = [...war.threatened].sort((one, other) => other.threat - one.threat || other.km - one.km || one.region - other.region);
  const wants = borders.map((entry) => Math.max(lineWants(run, entry.km), Math.ceil(entry.threat / 3)));
  const all = wants.reduce((sum, value) => sum + value, 0);
  let left = Math.max(0, Math.min(count, war.free.length));
  // (Too few for every border: each its share, and at least the most threatened are held.)
  const scale = all > left && all > 0 ? left / all : 1;
  borders.forEach((entry, at) => {
    const share = Math.min(left, scale < 1 ? Math.max(wants[at] * scale >= 0.5 ? 1 : 0, Math.floor(wants[at] * scale)) : wants[at]);
    if (!(share > 0)) return;
    left -= share;
    deployDefence(run, owner, { entry, troops: nearestFree(run, war.free, middleOf(entry.path), share), war });
  });
};
// Regions taken by some of its formations. A plan says what it is after; how its formations are laid out to get it is
// the formation the place calls for, of those that fit the plan (`how.allowed`: deploy.js), or the one the plan is
// (`how.kind`). With no `how`, one order and no formation (a basic strategy's straight line).
const take = (run, owner, troops, regions, how = null) => {
  if (troops.length === 0 || regions.length === 0) return;
  if (how) deployAttack(run, owner, { regions, troops, war: how.war ?? null, allowed: how.allowed ?? null, kind: how.kind ?? "", at: how.at ?? -1 });
  else run.give({ owner, by: "staff", kind: "take", units: ids(troops), regions: regions.map((region) => run.atlas.regions[region].id) });
};
// The formations each plan that goes onto the enemy's ground may be laid out in: a broad front in any that spreads
// over all of it; a thrust, through a gap or for his capital, in those that go deep on one way.
const BROAD_KINDS = Object.freeze(["encirclement", "pincer", "feint", "wedge", "echelon-left", "echelon-right", "line"]);
const THRUST_KINDS = Object.freeze(["blitzkrieg", "wedge", "column"]);
const GAP_KINDS = Object.freeze(["blitzkrieg", "column"]);
const RETAKE_KINDS = Object.freeze(["encirclement", "line"]);
// The enemy's regions next to its own that could be taken, the weakest held first.
const frontier = (war) => war.targets.filter((target) => !target.lawful).sort((one, other) => one.foe - other.foe || (other.capital ? 1 : 0) - (one.capital ? 1 : 0) || (other.town ? 1 : 0) - (one.town ? 1 : 0) || one.region - other.region);
// The capital region of whoever holds a region, where the game knows it and that holder still has it.
const seatBehind = (run, region) => {
  const seat = run.capitalRegionOf(run.holders.land(region) || run.holders.holder(region));
  return seat >= 0 && run.relations.together(run.holders.holder(seat), run.holders.holder(region)) ? seat : -1;
};
// A thin line: a screen along every threatened border, with no more than it takes to be one.
const screen = (run, owner, war) => holdLines(run, owner, war, Math.min(war.free.length, war.threatened.reduce((sum, entry) => sum + Math.max(1, Math.ceil(lineWants(run, entry.km) / 2)), 0)));

// The plans a commander weighs. `give(run, owner, war)` gives its orders; `attacks` marks those that go onto
// the enemy's ground (a staff the story has told to defend proposes none of them).
export const PLANS = Object.freeze([
  { name: "keep", attacks: false, give: () => {} },
  // (The plain staff goes by the posture it is given itself: told to defend, it attacks nothing.)
  { name: "plain", attacks: false, give: (run, owner, war, posture) => plainStaff(run, owner, posture) },
  {
    // Everything on the line: dug in along every threatened border, and what breaks in thrown out.
    name: "hold",
    attacks: false,
    give: (run, owner, war) => {
      clearIntruders(run, owner, war, STAFF_ALL_OUT_ODDS);
      holdLines(run, owner, war, war.free.length);
    },
  },
  {
    // A broad front: a screen left behind, and everything else forward into all the enemy's ground it borders.
    name: "advance",
    attacks: true,
    give: (run, owner, war) => {
      screen(run, owner, war);
      take(run, owner, war.free.splice(0), frontier(war).map((target) => target.region), { allowed: BROAD_KINDS, war });
    },
  },
  {
    // The weight on one place: where the enemy is weakest, and from there for his capital.
    name: "thrust",
    attacks: true,
    give: (run, owner, war) => {
      const first = frontier(war)[0];
      if (!first) return;
      screen(run, owner, war);
      const seat = seatBehind(run, first.region);
      const way = (seat >= 0 ? wayThrough(run, first.region, seat, war.enemys) : null) ?? [first.region];
      take(run, owner, war.free.splice(0), way.slice(0, DRIVE_REGIONS_MOST), { allowed: THRUST_KINDS, war });
    },
  },
  {
    // Through the gap: a way to his capital over ground he has nobody standing in, where he has left one.
    name: "gap",
    attacks: true,
    give: (run, owner, war) => {
      const empty = (region) => war.enemys(region) && !(war.foe[region] > 0);
      for (const target of frontier(war)) {
        if (target.foe > 0) break;
        const seat = seatBehind(run, target.region);
        const way = seat >= 0 ? wayThrough(run, target.region, seat, (region) => empty(region) || region === seat) : null;
        if (!way) continue;
        screen(run, owner, war);
        take(run, owner, war.free.splice(0), way.slice(0, DRIVE_REGIONS_MOST), { allowed: GAP_KINDS, war });
        return;
      }
    },
  },
  {
    // Two arms round his main body: in on either side of where he is strongest, to meet behind him.
    name: "pincer",
    attacks: true,
    give: (run, owner, war) => {
      const { atlas } = run;
      const targets = frontier(war);
      const body = [...targets].sort((one, other) => other.foe - one.foe || one.region - other.region)[0];
      if (!body || !(body.foe > 0) || targets.length < 3) return;
      const at = atlas.regions[body.region].at;
      const sides = targets.filter((target) => target !== body).map((target) => {
        const place = atlas.regions[target.region].at;
        return { target, km: kmBetween(at[0], at[1], place[0], place[1], atlas.measure), east: place[0] - at[0] + (place[1] - at[1]) };
      }).sort((one, other) => one.km - other.km || one.target.region - other.target.region).slice(0, 6);
      const left = sides.filter((side) => side.east < 0).sort((one, other) => one.target.foe - other.target.foe || one.km - other.km)[0];
      const right = sides.filter((side) => side.east >= 0).sort((one, other) => one.target.foe - other.target.foe || one.km - other.km)[0];
      if (!left || !right) return;
      // Behind him: a region of his next to the one he stands in that does not touch its own ground.
      const front = new Set(targets.map((target) => target.region));
      const behind = atlas.regions[body.region].links.map((link) => (atlas.links[link].a === body.region ? atlas.links[link].b : atlas.links[link].a))
        .filter((region) => war.enemys(region) && !front.has(region)).sort((a, b) => a - b)[0];
      screen(run, owner, war);
      const half = Math.ceil(war.free.length / 2);
      for (const [arm, count] of [[left, half], [right, war.free.length - half]]) {
        const way = behind !== undefined ? wayThrough(run, arm.target.region, behind, (region) => war.enemys(region) && region !== body.region) : null;
        // (The two arms are a pincer as they are: each is marked as one, round the body it goes round.)
        take(run, owner, nearestFree(run, war.free, atlas.regions[arm.target.region].at, count), (way ?? [arm.target.region]).slice(0, DRIVE_REGIONS_MOST), { kind: "pincer", war, at: body.region });
      }
    },
  },
  {
    // Strike back: everything at the enemy that has broken in, and its own ground taken back.
    name: "counter",
    attacks: false,
    give: (run, owner, war) => {
      clearIntruders(run, owner, war, STAFF_ATTACK_ODDS);
      const lost = war.targets.filter((target) => target.lawful).map((target) => target.region);
      if (lost.length > 0) take(run, owner, war.free.splice(0, Math.ceil(war.free.length / 2)), lost, { allowed: RETAKE_KINDS, war });
      holdLines(run, owner, war, war.free.length);
    },
  },
  {
    // A shorter line: everything round the capital, where the country is being overrun.
    name: "shield",
    attacks: false,
    give: (run, owner, war) => {
      const seat = run.capitalRegionOf(owner);
      if (seat < 0 || !war.mine(seat)) return;
      const place = run.atlas.regions[seat].at;
      const near = [...war.threatened].sort((one, other) => kmBetween(place[0], place[1], middleOf(one.path)[0], middleOf(one.path)[1], run.atlas.measure) - kmBetween(place[0], place[1], middleOf(other.path)[0], middleOf(other.path)[1], run.atlas.measure) || one.region - other.region).slice(0, 3);
      if (near.length === 0) {
        // (With no border near it, all round the capital itself.)
        if (war.free.length > 0) deployDefence(run, owner, { place: { region: seat, at: run.townOf[seat] ?? place }, troops: war.free.splice(0), war });
        return;
      }
      const each = Math.ceil(war.free.length / near.length);
      for (const entry of near) deployDefence(run, owner, { entry, troops: nearestFree(run, war.free, middleOf(entry.path), each), war });
    },
  },
]);

// The basic strategies: a staff that always does one thing. What the commander is trained against and measured
// by (tools/forces-arena), each as a staff's `command`.
const always = (name) => {
  const plan = PLANS.find((entry) => entry.name === name);
  return (run, owner, posture) => {
    const war = readWar(run, owner);
    if (war.own.length === 0) return;
    mobilise(run, owner);
    plan.give(run, owner, war, posture);
  };
};
export const HABITS = Object.freeze({
  // Always advancing: a broad front into everything, every time it looks.
  advance: always("advance"),
  // Always digging in: a line and nothing else.
  dig: always("hold"),
  // Always trying to encompass the enemy.
  encircle: always("pincer"),
  // A path drawn straight into the enemy: everything it has, in one column, for his capital.
  straight: (run, owner) => {
    const war = readWar(run, owner);
    if (war.own.length === 0) return;
    mobilise(run, owner);
    const first = frontier(war).sort((one, other) => (other.capital ? 1 : 0) - (one.capital ? 1 : 0) || one.region - other.region)[0];
    if (!first) return;
    const seat = seatBehind(run, first.region);
    const way = (seat >= 0 ? wayThrough(run, first.region, seat, war.enemys) : null) ?? [first.region];
    take(run, owner, war.free.splice(0), way.slice(0, DRIVE_REGIONS_MOST));
  },
  plain: plainStaff,
});

// ---- trying a plan on a copy of the war --------------------------------------------------

// Everybody a country's war touches: itself, those it fights, and those beside either, by the names as compared.
const theatreOf = (run, owner) => {
  const names = new Map([[nameKey(owner), owner]]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const troop of run.troops) {
      if (troop.gone || names.has(troop.key)) continue;
      for (const name of names.values()) {
        if (!run.relations.hostile(name, troop.owner) && !run.relations.together(name, troop.owner)) continue;
        names.set(troop.key, troop.owner);
        grew = true;
        break;
      }
    }
  }
  return names;
};

// A copy of a run as it stands this morning, with only the formations of those its war touches, to be run on
// by itself: nothing done to it reaches the run it was made from.
//   staff   who commands in the copy; seed, its own fortune
// What a copy of a war is made from (copyOf): everything of it that is data, and how to make the copy. Two moments
// of a war with the same data make the same copy, and the same copy given the same plan comes to the same end.
const copyDataOf = (run, theatre) => {
  const { atlas, holders } = run;
  const base = run.day;
  const kept = run.ground.write();
  const live = run.troops.filter((troop) => !troop.gone && theatre.has(troop.key));
  const forces = {
    v: 1,
    next: run.next,
    formations: live.map((troop) => ({ id: troop.id, owner: troop.owner, kind: troop.kind, unitType: troop.unitType, name: troop.name, lng: troop.lng, lat: troop.lat, strength: troop.strength, stock: troop.stock, tired: troop.tired, works: troop.works, mode: troop.mode, army: troop.army, order: troop.orderId, state: troop.out ? "falling-back" : "ready", dry: troop.dry })),
    armies: [],
    orders: run.orders.filter((order) => (order.state === "standing" || order.state === "under-way") && theatre.has(nameKey(order.owner))).map((order) => ({ ...order, troops: undefined, units: order.troops.filter((troop) => !troop.gone).map((troop) => troop.id) })),
    lines: writeLevels(atlas, run.level),
    clock: kept.clock,
    claims: kept.claims,
    ...(kept.tree ? { tree: kept.tree } : {}),
    callups: run.callups.filter((callup) => theatre.has(nameKey(callup.owner))).map((callup) => ({ owner: callup.owner, since: callup.since, want: callup.want, raised: callup.raised, ...(callup.unitType ? { unitType: callup.unitType } : {}) })),
    // (And their fleets, which hold the sea lanes the copy's armies overseas are supplied by: naval.js.)
    fleets: (run.fleets ?? []).filter((ship) => !ship.gone && theatre.has(ship.key)).map((ship) => ({ id: ship.id, owner: ship.owner, kind: ship.kind, unitType: ship.unitType, lng: ship.lng, lat: ship.lat, strength: ship.strength, port: ship.port, refit: ship.refit, cargo: ship.cargo, order: ship.order, state: ship.state })),
    // (The parts of formations still waiting to step off step off in the copy on the same days as in the war: deploy.js.)
    parts: (run.formationParts ?? []).filter((part) => theatre.has(nameKey(part.owner))).map(({ day, ...part }) => ({ ...part, after: Math.max(0, day - base) })),
  };
  // (What each was in the middle of this morning: in a fight, pinned, and on the way it had found to where it is going,
  // so that the copy goes on along it as the war does, and does not find every formation's way again.)
  const midst = live.map((troop) => [troop.id, troop.fought, troop.pinned, troop.route && troop.routeGoal ? { route: troop.route, goal: troop.routeGoal, leg: troop.leg } : null]);
  const script = (Array.isArray(run.input.script) ? run.input.script : []).filter((entry) => Number(entry?.day) > base).map((entry) => ({ ...entry, day: Number(entry.day) - base }));
  const settled = [...run.driven].filter(([, said]) => said.settled).map(([region, said]) => ({ regionId: atlas.regions[region].id, land: said.to }));
  const lines = writeLines(run.input.fortifications, run.lines);
  // Who holds each region in the records, and whose it is: what the copy is told of them.
  const held = atlas.regions.map((_, region) => `${holders.land(region)}\u001f${holders.sovereign(region)}\u001f${holders.group(region)}`);
  return { base, forces, live, midst, script, settled, lines, held };
};
// A short print of everything a copy is made from, and of the war it is made in: the same print, the same copy.
const printOf = (run, data) => {
  const text = JSON.stringify([run.seed, run.day, run.wars, data.forces, data.midst, data.script, data.settled, data.lines, data.held]);
  // (FNV-1a, twice over with two offsets: 64 bits of it.)
  let one = 0x811c9dc5;
  let two = 0x01000193 ^ 0x5bd1e995;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    one = Math.imul(one ^ code, 0x01000193) >>> 0;
    two = Math.imul(two ^ code, 0x01000193 ^ 0x2545f491) >>> 0;
  }
  return `${one.toString(36)}${two.toString(36)}${text.length.toString(36)}`;
};
// What a copy of a war is told of the world, as data alone (trialPacketOf): a copy made from it is the same copy
// wherever it is made, in this run's own core or on another (trialPool.js), so a plan comes to the same end
// wherever it is tried. A run's input is partly ways of asking (who lets whom onto its ground, a country's
// capital, the men it can still call on...): those are asked here, once a run for each name, and the answers go
// with the copy.
//   the names     the holders of every region in the records, everybody its war touches, everybody at war
//   per country   of those its war touches: what its troops are worth, the men it can call on, its army's size, its
//                 call-up's pace, its mix of kinds, whether the sea is open to it, each kind's figures
//   per name      its kin (a group's country), whether it is a group, its capital
//   leave         who of those its war touches, or at war, has leave to be on whose ground
//   the days      the dates of the copy's days, and how long before its first day each date it is told of was
const NO_ANSWER = Object.freeze({});
const tablesOf = (run) => {
  if (!run.trialTables) run.trialTables = { owners: new Map(), names: new Map(), leave: new Map(), figures: new Map() };
  return run.trialTables;
};
// What a run's copies are made on, the same every time it is asked: the towns, the hard ground, the era (sent to
// another core once a run).
let settingsMade = 0;
const settingOf = (run) => {
  if (!run.trialSetting) {
    settingsMade += 1;
    run.trialSetting = { id: `${settingsMade}|${run.seed}`, cities: Array.isArray(run.input.cities) ? run.input.cities : [], terrainAreas: run.input.terrainAreas ?? [], era: run.era };
  }
  return run.trialSetting;
};
const has = (input, name) => typeof input[name] === "function";
export const trialPacketOf = (run, theatre, data = copyDataOf(run, theatre), { days = 2 * LOOK_DAYS } = {}) => {
  const { atlas, input, relations } = run;
  const tables = tablesOf(run);
  const owners = new Set();
  for (const formation of data.forces.formations) owners.add(formation.owner);
  for (const order of data.forces.orders) owners.add(order.owner);
  for (const callup of data.forces.callups) owners.add(callup.owner);
  for (const name of theatre.values()) owners.add(name);
  const names = new Set(owners);
  for (const text of data.held) for (const name of text.split("\u001f")) if (name) names.add(name);
  for (const war of Array.isArray(run.wars) ? run.wars : []) {
    for (const name of [...(Array.isArray(war?.sideA) ? war.sideA : []), ...(Array.isArray(war?.sideB) ? war.sideB : [])]) if (typeof name === "string" && name) names.add(name);
  }
  // Per country.
  const countries = {};
  for (const owner of [...owners].sort()) {
    let entry = tables.owners.get(owner);
    if (!entry) {
      entry = {
        quality: has(input, "qualityOf") ? input.qualityOf(owner) : undefined,
        menLeft: has(input, "menLeft") ? input.menLeft(owner) : undefined,
        armySize: has(input, "armySizeOf") ? input.armySizeOf(owner) : undefined,
        muster: has(input, "musterOf") ? { table: input.musterOf(owner)?.table ?? null } : undefined,
        mix: has(input, "mixOf") ? input.mixOf(owner) ?? null : undefined,
        seaOpen: has(input, "seaOpen") ? input.seaOpen(owner) : undefined,
        // (Its edge, tilt.js: a copy of the war fights it with the same.)
        edge: has(input, "edgeOf") ? input.edgeOf(owner) ?? null : undefined,
        seaWorth: has(input, "seaWorthOf") ? input.seaWorthOf(owner) : undefined,
      };
      tables.owners.set(owner, entry);
    }
    countries[owner] = entry;
  }
  // Per name.
  const named = {};
  for (const name of [...names].sort()) {
    let entry = tables.names.get(name);
    if (!entry) {
      entry = {
        kin: has(input, "kinOf") ? input.kinOf(name) ?? "" : "",
        group: run.holders.isGroup(name) === true,
        capital: has(input, "capitalOf") ? input.capitalOf(name) ?? "" : "",
      };
      tables.names.set(name, entry);
    }
    named[name] = entry;
  }
  // Who has leave to be on whose ground: of those its war touches and those at war, on everybody's.
  const leave = [];
  if (has(input, "access")) {
    const asking = [...names].filter((name) => owners.has(name) || relations.fights(name)).sort();
    const hosts = [...names].sort();
    for (const one of asking) {
      for (const host of hosts) {
        const key = `${one}\u0000${host}`;
        let known = tables.leave.get(key);
        if (known === undefined) {
          known = input.access(one, host) === true;
          tables.leave.set(key, known);
        }
        if (known) leave.push(key);
      }
    }
  }
  // Each formation's figures, and those of each kind a country may call up.
  let figures = null;
  if (has(input, "figuresOf")) {
    figures = {};
    const figureOf = (formation, key) => {
      let known = tables.figures.get(key);
      if (!known) {
        const made = input.figuresOf(formation);
        known = made ? { attack: made.attack, toughness: made.toughness, speed: made.speed, ...(made.ground !== undefined ? { ground: made.ground } : {}) } : NO_ANSWER;
        tables.figures.set(key, known);
      }
      return known;
    };
    for (const formation of data.forces.formations) figures[`id|${formation.id}`] = figureOf(formation, `${formation.owner}|${formation.kind}|${formation.unitType ?? ""}|${formation.id}`);
    for (const owner of owners) for (const kind of LAND_KINDS) figures[`kind|${owner}|${kind}`] = figureOf({ owner, kind }, `${owner}|${kind}||`);
  }
  // The days.
  const dates = Array.from({ length: Math.max(days, LOOK_DAYS) + 2 }, (_, day) => run.dateOf(data.base + day));
  const since = {};
  const sinceOf = (date) => {
    if (typeof date !== "string" || Object.hasOwn(since, date)) return;
    since[date] = (has(input, "daysSince") ? Number(input.daysSince(date)) || 0 : 0) + data.base;
  };
  for (const callup of data.forces.callups) sinceOf(callup.since);
  for (const line of Array.isArray(data.lines) ? data.lines : []) sinceOf(line?.building?.since);
  return {
    setting: settingOf(run),
    base: data.base,
    forces: data.forces,
    wars: run.wars,
    marks: run.ground.marks(),
    // (Ground kept as a tree goes with the copy as the tree itself, copied once: tree/treeGround.js snapshot.)
    ...(run.ground.snapshot ? { groundState: run.ground.snapshot() } : {}),
    placed: data.live.map((troop) => [troop.id, troop.region]),
    midst: data.midst,
    script: data.script,
    settled: data.settled,
    lines: data.lines,
    held: data.held,
    countries,
    named,
    leave,
    figures,
    // (The scenario's troop types, as the run holds them: data, the same in every copy.)
    unitTypes: run.unitTypes ?? [],
    dates,
    since,
    has: { qualityOf: has(input, "qualityOf"), menLeft: has(input, "menLeft"), armySizeOf: has(input, "armySizeOf"), musterOf: has(input, "musterOf"), mixOf: has(input, "mixOf"), seaOpen: has(input, "seaOpen"), daysSince: has(input, "daysSince"), seaWorthOf: has(input, "seaWorthOf"), access: has(input, "access"), edgeOf: has(input, "edgeOf") },
  };
};
// A copy of a war made from what it is told (trialPacketOf), on a map (atlas.js buildAtlas: the same map the war is
// fought on, built from the same regions).
//   staff   who commands in the copy; seed, its own fortune
export const copyFromPacket = (atlas, packet, { staff = null, seed = "" } = {}) => {
  const { setting, countries, named, has: given } = packet;
  const held = packet.held.map((text) => text.split("\u001f"));
  const leave = new Set(packet.leave);
  const country = (owner) => (Object.hasOwn(countries, owner) ? countries[owner] : null);
  const name = (value) => (typeof value === "string" && Object.hasOwn(named, value) ? named[value] : null);
  const region = (id) => held[atlas.indexOf.get(id)] ?? ["", "", ""];
  const copy = createForcesRun({
    atlas,
    forces: packet.forces,
    wars: packet.wars,
    marks: packet.marks,
    groundState: packet.groundState ?? null,
    placed: new Map(packet.placed),
    seed,
    era: setting.era,
    cities: setting.cities,
    terrainAreas: setting.terrainAreas,
    dateOf: (day) => packet.dates[day] ?? "",
    daysSince: given.daysSince ? (date) => (Object.hasOwn(packet.since, date) ? packet.since[date] : packet.base) : (date) => packet.base,
    controllerOf: (id) => region(id)[0],
    sovereignOf: (id) => region(id)[1],
    groupOf: (id) => region(id)[2],
    isGroup: (value) => name(value)?.group === true,
    kinOf: (value) => name(value)?.kin ?? "",
    capitalOf: (value) => name(value)?.capital ?? "",
    access: given.access ? (one, host) => leave.has(`${one}\u0000${host}`) : null,
    qualityOf: given.qualityOf ? (owner) => country(owner)?.quality : null,
    menLeft: given.menLeft ? (owner) => country(owner)?.menLeft ?? Infinity : null,
    armySizeOf: given.armySizeOf ? (owner) => country(owner)?.armySize ?? 0 : null,
    musterOf: given.musterOf ? (owner) => country(owner)?.muster ?? null : null,
    mixOf: given.mixOf ? (owner) => country(owner)?.mix ?? null : null,
    seaOpen: given.seaOpen ? (owner) => country(owner)?.seaOpen ?? true : null,
    edgeOf: given.edgeOf ? (owner) => country(owner)?.edge ?? null : null,
    seaWorthOf: given.seaWorthOf ? (owner) => country(owner)?.seaWorth ?? 1 : null,
    figuresOf: packet.figures ? (formation) => {
      const known = packet.figures[`id|${formation.id}`] ?? packet.figures[`kind|${formation.owner}|${formation.kind}`];
      return known && known !== NO_ANSWER && Object.keys(known).length > 0 ? known : null;
    } : null,
    unitTypes: packet.unitTypes,
    fortifications: packet.lines,
    // (What the story has still to make happen goes on happening in the copy, and what it has settled stands there.)
    script: packet.script,
    settled: packet.settled,
    players: [],
    onDay: null,
    // (A copy tries a plan: what fell in it is never drawn...)
    drawFills: false,
    // (...and nothing of where its formations went is kept. Only how the war then stands is weighed: its ground is
    // worked out coarsely, constants.js TRIAL_FIDELITY.)
    recordTracks: false,
    fidelity: TRIAL_FIDELITY,
    staff,
  });
  copy.copied = true;
  // What each was in the middle of this morning: the plan is given to the copy as it will be given to the war.
  const before = new Map(packet.midst.map(([id, fought, pinned, way]) => [id, { fought, pinned, way }]));
  for (const troop of copy.troops) {
    const real = before.get(troop.id);
    if (!real) continue;
    troop.fought = real.fought;
    troop.pinned = real.pinned;
    if (real.way) {
      troop.route = real.way.route;
      troop.routeGoal = real.way.goal;
      troop.leg = real.way.leg;
    }
  }
  return copy;
};
// A copy of a run as it stands this morning, with only the formations of those its war touches, to be run on
// by itself: nothing done to it reaches the run it was made from.
export const copyOf = (run, theatre, { staff = null, seed = "", data = copyDataOf(run, theatre) } = {}) => copyFromPacket(run.atlas, trialPacketOf(run, theatre, data), { staff, seed });

// One plan tried on a copy of a war (a job: { owner, posture, plan, reply, seed, days }): the copy made from what it
// is told, the plan given to it, its days fought, and how the war then stands for the owner (standingOf).
export const trialOf = (atlas, packet, job) => {
  const plan = PLANS.find((entry) => entry.name === job.plan);
  const staff = createStaff({ players: [job.owner], ...(job.reply && HABITS[job.reply] ? { command: HABITS[job.reply] } : {}) });
  const copy = copyFromPacket(atlas, packet, { staff, seed: job.seed });
  plan?.give(copy, job.owner, readWar(copy, job.owner), job.posture);
  for (let day = 0; day < job.days; day += 1) copy.step();
  return standingOf(copy, job.owner);
};

// ---- reading the situation ---------------------------------------------------------------

// What a commander goes by, each a number from 0 to 1 (FEATURE_NAMES is their order):
//   bias          1
//   strength      its side's share of all the strength in the war; numbers, of the formations
//   frontOdds     its free formations against the enemy standing in the regions on its border
//   home, taken   the share of its own land it holds, and of the enemy's
//   intruded      the enemy standing on its own ground, against its own army
//   capitalNear   how near the enemy's nearest formation is to its capital (1 at it, 0 at 500 km)
//   gaps          the share of the enemy's regions on its border with nobody in them
//   gapToSeat     1 where a way to the enemy's capital lies over ground with nobody in it
//   massed        how much of the enemy on its border stands in one region
//   thin          the formations its borders ask for, against those it has free
//   ownCut, foeCut  the share of its formations, and of the enemy's, with no supply reaching them
//   stock         its formations' supply against a full load
//   worn, foeWorn   how far below strength its formations are, and the enemy's
//   foePressing   the share of the enemy's formations that are conquering or attacking
//   foeDug        the share of the enemy's formations that are dug in
//   reserve       the share of its army still to be called up
export const FEATURE_NAMES = Object.freeze(["bias", "strength", "numbers", "frontOdds", "home", "taken", "intruded", "capitalNear", "gaps", "gapToSeat", "massed", "thin", "ownCut", "foeCut", "stock", "worn", "foeWorn", "foePressing", "foeDug", "reserve"]);
const CAPITAL_FAR_KM = 500;

export const situationOf = (run, owner, war = readWar(run, owner), standing = standingOf(run, owner)) => {
  const { atlas, relations, era } = run;
  const key = nameKey(owner);
  const targets = frontier(war);
  let free = 0;
  for (const troop of war.free) free += troop.strength / 100;
  let foeFront = 0;
  let most = 0;
  let empty = 0;
  for (const target of targets) {
    foeFront += target.foe;
    if (target.foe > most) most = target.foe;
    if (!(target.foe > 0)) empty += 1;
  }
  let inside = 0;
  for (const entry of war.intruded) inside += entry.foe;
  let wants = 0;
  for (const entry of war.threatened) wants += lineWants(run, entry.km);
  // An empty way to his capital: from one of his empty regions on its border.
  let gapToSeat = 0;
  const open = (region) => war.enemys(region) && !(war.foe[region] > 0);
  for (const target of targets) {
    if (gapToSeat || target.foe > 0) break;
    const seat = seatBehind(run, target.region);
    if (seat >= 0 && wayThrough(run, target.region, seat, (region) => open(region) || region === seat)) gapToSeat = 1;
  }
  const seat = run.capitalRegionOf(owner);
  let nearest = Infinity;
  let own = 0;
  let ownStrength = 0;
  let ownStock = 0;
  let foes = 0;
  let foeStrength = 0;
  let pressing = 0;
  let dug = 0;
  for (const troop of run.troops) {
    if (troop.gone) continue;
    if (troop.key === key) {
      own += 1;
      ownStrength += troop.strength;
      ownStock += troop.stock;
    } else if (relations.hostile(owner, troop.owner)) {
      foes += 1;
      foeStrength += troop.strength;
      if (troop.mode === "conquer" || troop.mode === "attack") pressing += 1;
      if (troop.works >= 1) dug += 1;
      if (seat >= 0 && troop.region >= 0) {
        const place = atlas.regions[seat].at;
        const km = kmBetween(troop.lng, troop.lat, place[0], place[1], atlas.measure);
        if (km < nearest) nearest = km;
      }
    }
  }
  const reserve = run.reserveOf(owner);
  const clamp = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
  return [
    1,
    standing.strength,
    standing.numbers,
    free + foeFront > 0 ? free / (free + foeFront) : 0.5,
    standing.home,
    standing.taken,
    clamp(own > 0 ? inside / own : 0),
    clamp(1 - nearest / CAPITAL_FAR_KM),
    targets.length > 0 ? empty / targets.length : 0,
    gapToSeat,
    foeFront > 0 ? most / foeFront : 0,
    clamp(war.free.length > 0 ? wants / war.free.length : wants > 0 ? 1 : 0),
    standing.ownCut,
    standing.foeCut,
    clamp(own > 0 ? ownStock / (own * STOCK_DAYS[era]) : 0),
    clamp(own > 0 ? 1 - ownStrength / (own * 100) : 0),
    clamp(foes > 0 ? 1 - foeStrength / (foes * 100) : 0),
    foes > 0 ? pressing / foes : 0,
    foes > 0 ? dug / foes : 0,
    clamp(reserve + own > 0 ? reserve / (reserve + own) : 0),
  ];
};

// The war read in detail, where its parts are, for a commander that decides by a network (worthOf, kind "net"):
// what the summary above cannot say. A search sees where every enemy column is going; a sum of the whole front
// does not, and a commander fitted to that alone followed the search at fewer than one look in five
// (tools/forces-arena/plan-net-check.mjs, 2026-11-18). Strengths are shares of all the strength in the war, and
// distances in thousands of kilometres, so that a small war and a large one read alike.
//   round its own capital   enemy strength within 150, 300 and 600 km, its own, and the enemy's conquering
//                           within 300
//   round the enemy's       (the capital of its strongest enemy) its own strength within the same, and his
//   its threatened borders  the three with most of the enemy beside them: the enemy beside, its own in it, how far
//                           from its capital, how dug in its own there are
//   his weakest ground      the three of his regions on its border with least of him in them: him in it, how far
//                           from his capital, a town, a capital
//   massed                  the largest share of each side's strength in one region
//   since its last look     how its own ground, what it has taken and its share of the strength have moved
//                           (`last`: the standing at its last look, or none)
//   free                    the share of its formations free to be given orders
export const DETAIL_NAMES = Object.freeze([
  "foeNearSeat150", "foeNearSeat300", "foeNearSeat600", "ownNearSeat150", "ownNearSeat300", "ownNearSeat600", "foeDriveNearSeat",
  "ownNearFoeSeat150", "ownNearFoeSeat300", "ownNearFoeSeat600", "foeNearFoeSeat150", "foeNearFoeSeat300", "foeNearFoeSeat600",
  "border1Foe", "border1Own", "border1Seat", "border1Dug", "border2Foe", "border2Own", "border2Seat", "border2Dug", "border3Foe", "border3Own", "border3Seat", "border3Dug",
  "soft1Foe", "soft1Seat", "soft1Town", "soft1Capital", "soft2Foe", "soft2Seat", "soft2Town", "soft2Capital", "soft3Foe", "soft3Seat", "soft3Town", "soft3Capital",
  "foeMassed", "ownMassed", "homeMoved", "takenMoved", "strengthMoved", "free",
]);
const RINGS_KM = [150, 300, 600];
const DRIVE_KM = 300;
export const detailOf = (run, owner, war = readWar(run, owner), standing = standingOf(run, owner), last = null) => {
  const { atlas, relations } = run;
  const { measure } = atlas;
  const key = nameKey(owner);
  const clamp = (value, least = 0, most = 1) => (value < least ? least : value > most ? most : value);
  // The strongest enemy, whose capital is the one that counts.
  const foeBy = new Map();
  let own = 0;
  let foe = 0;
  const ownIn = new Float64Array(atlas.regions.length);
  const ownDug = new Float64Array(atlas.regions.length);
  const ownCount = new Float64Array(atlas.regions.length);
  const live = [];
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0) continue;
    const weight = troop.strength / 100;
    if (troop.key === key) {
      own += weight;
      ownIn[troop.region] += weight;
      ownDug[troop.region] += Math.min(1, troop.works || 0);
      ownCount[troop.region] += 1;
      live.push({ troop, weight, mine: true });
    } else if (relations.hostile(owner, troop.owner)) {
      foe += weight;
      foeBy.set(troop.owner, (foeBy.get(troop.owner) ?? 0) + weight);
      live.push({ troop, weight, mine: false });
    }
  }
  const total = own + foe > 0 ? own + foe : 1;
  let strongest = "";
  let most = -1;
  for (const [name, weight] of [...foeBy].sort((one, other) => (one[0] < other[0] ? -1 : 1))) {
    if (weight > most) {
      most = weight;
      strongest = name;
    }
  }
  const seatAt = (region) => (region >= 0 ? atlas.regions[region].at : null);
  const seat = seatAt(run.capitalRegionOf(owner));
  const foeSeat = strongest ? seatAt(run.capitalRegionOf(strongest)) : null;
  const near = (place, wanted) => {
    const sums = RINGS_KM.map(() => 0);
    if (!place) return sums;
    for (const { troop, weight, mine } of live) {
      if (mine !== wanted) continue;
      const km = kmBetween(troop.lng, troop.lat, place[0], place[1], measure);
      RINGS_KM.forEach((ring, at) => {
        if (km <= ring) sums[at] += weight;
      });
    }
    return sums.map((value) => clamp(value / total));
  };
  let drive = 0;
  if (seat) {
    for (const { troop, weight, mine } of live) {
      if (mine || troop.mode !== "conquer") continue;
      if (kmBetween(troop.lng, troop.lat, seat[0], seat[1], measure) <= DRIVE_KM) drive += weight;
    }
  }
  const kmTo = (region, place) => (place ? clamp(kmBetween(atlas.regions[region].at[0], atlas.regions[region].at[1], place[0], place[1], measure) / 1000) : 1);
  // Its threatened borders, the most threatened first.
  const borders = [...war.threatened].sort((one, other) => other.threat - one.threat || one.region - other.region).slice(0, 3);
  const borderRows = [0, 1, 2].flatMap((at) => {
    const entry = borders[at];
    if (!entry) return [0, 0, 1, 0];
    return [clamp(entry.threat / total), clamp(ownIn[entry.region] / total), kmTo(entry.region, seat), ownCount[entry.region] > 0 ? ownDug[entry.region] / ownCount[entry.region] : 0];
  });
  // His weakest ground on its border.
  const soft = war.targets.filter((target) => !target.lawful).sort((one, other) => one.foe - other.foe || one.region - other.region).slice(0, 3);
  const softRows = [0, 1, 2].flatMap((at) => {
    const target = soft[at];
    if (!target) return [0, 1, 0, 0];
    return [clamp(target.foe / total), kmTo(target.region, foeSeat), target.town ? 1 : 0, target.capital ? 1 : 0];
  });
  let foeMost = 0;
  for (let region = 0; region < war.foe.length; region += 1) if (war.foe[region] > foeMost) foeMost = war.foe[region];
  let ownMost = 0;
  for (let region = 0; region < ownIn.length; region += 1) if (ownIn[region] > ownMost) ownMost = ownIn[region];
  const moved = (name) => (last ? clamp(standing[name] - last[name], -1, 1) : 0);
  return [
    ...near(seat, false), ...near(seat, true), clamp(drive / total),
    ...near(foeSeat, true), ...near(foeSeat, false),
    ...borderRows,
    ...softRows,
    foe > 0 ? clamp(foeMost / foe) : 0, own > 0 ? clamp(ownMost / own) : 0,
    moved("home"), moved("taken"), moved("strength"),
    war.own.length > 0 ? war.free.length / war.own.length : 0,
  ];
};

// ---- deciding ----------------------------------------------------------------------------

// What each plan is worth in a situation, by what has been learnt: [{ name, worth }] for the plans the policy
// knows. A plan's worth is how much better than going on as it is the war is expected to stand for it.
//   policy   { plans: [name...], weights: [[a number a feature]... a row a plan], margin }; or a network,
//            { kind: "net", plans, mean, scale, hidden, hiddenBias, out, outBias, margin }, read from the summary
//            and the detail together (FEATURE_NAMES then DETAIL_NAMES): each reading scaled, through a layer of
//            units that are nothing below nothing and themselves above it, to a worth a plan. Only sums and
//            products: the same on every machine (tools/forces-arena/plan-net.mjs teaches it)
export const worthOf = (policy, features, detail = null) => {
  const plans = Array.isArray(policy?.plans) ? policy.plans : [];
  if (policy?.kind === "net") {
    const x = detail ? [...features, ...detail] : features;
    const h = policy.hidden.map((row, unit) => {
      let sum = Number(policy.hiddenBias[unit]) || 0;
      for (let at = 0; at < x.length; at += 1) sum += (Number(row[at]) || 0) * ((x[at] - policy.mean[at]) / policy.scale[at]);
      return sum > 0 ? sum : 0;
    });
    return plans.map((name, at) => {
      const row = policy.out[at] ?? [];
      let worth = Number(policy.outBias[at]) || 0;
      for (let unit = 0; unit < h.length; unit += 1) worth += (Number(row[unit]) || 0) * h[unit];
      return { name, worth };
    });
  }
  return plans.map((name, at) => {
    const row = policy.weights?.[at] ?? [];
    let worth = 0;
    for (let feature = 0; feature < features.length; feature += 1) worth += (Number(row[feature]) || 0) * features[feature];
    return { name, worth };
  });
};

// The plan a commander gives: the one worth most, where that is more than `margin` better than leaving things
// as they are (a staff that changed its mind at every look would carry nothing through). Of those it may give.
export const choosePlan = (policy, features, allowed = () => true, detail = null) => {
  // (A network says how much better than going on each plan is by its worth for going on: the plan worth most.)
  if (policy?.kind === "net") return shortlistOf(policy, features, allowed, 1, detail)[0] ?? "keep";
  let best = "keep";
  let most = Number(policy?.margin) || 0;
  for (const { name, worth } of worthOf(policy, features, detail)) {
    if (name === "keep" || !allowed(name) || !(worth > most)) continue;
    most = worth;
    best = name;
  }
  return best;
};

// The `size` plans worth most, of those it may give, the most first (by name where two are worth the same).
export const shortlistOf = (policy, features, allowed = () => true, size = 3, detail = null) => worthOf(policy, features, detail)
  .filter((entry) => allowed(entry.name))
  .sort((one, other) => other.worth - one.worth || (one.name < other.name ? -1 : 1))
  .slice(0, Math.max(1, size))
  .map((entry) => entry.name);

// ---- the teacher: trying every plan on a copy of the war (training only) --------------------

// What plans came to on copies of wars, by the print of the copy (printOf), the plan and how long: a time skip fights
// its war twice, once to tell the story how it goes and once with the story's own events, and up to where the story
// changes something the two are the same war. The second asks only what the first did not. The newest kept.
const TRYOUTS_KEPT = 4000;
const tryouts = new Map();
// (What has been tried is forgotten: for a test that tries the same war again, here and on other cores.)
export const forgetTryouts = () => tryouts.clear();

// What each plan would be worth here, found out the long way: tried on a copy of the war for `days` days and
// weighed against how the war stands now. [{ name, value, values }]. A game never asks this: it costs a war a plan.
//   replies   what the enemy may do meanwhile, by the names of HABITS: each plan is tried against each of them,
//             and is worth `robust` of its worst outcome and the rest of the mean of them all. A plan that holds
//             whatever he does is worth more than one that pays only if he fights the plain way. With none given,
//             the enemy fights the plain way (the plain staff)
//   common    every plan tried with the same fortune (the same seed for each, so the same luck in the same fights
//             and the same pace for the same formation on the same day): what tells two plans apart is then what
//             they do, not their luck. Each plan tried with a fortune of its own, the best of them was the same plan
//             at one look in five when the fortune was drawn again (rank agreement 0.28); with the same fortune for
//             all, at 22 of 24 (0.89): the search's judgement had been mostly luck, and nothing could learn it
//             (2026-11-18, six theatres, four looks each)
export const rehearsePlans = (run, owner, posture = "attack", options = {}) => {
  const look = prepareLook(run, owner, posture, options);
  return look.weigh(look.jobs.map((job) => trialOf(run.atlas, look.packet, job)));
};
// A look prepared (rehearsePlans): the plans to be tried, each against each of the enemy's replies, as jobs (each
// { owner, posture, plan, reply, seed, days }, all on the one copy `packet` tells of: trialOf), less those the very
// same copy has had tried already (tryouts); and how they are weighed once tried: weigh(afters), each job's
// standing after it in the order of the jobs. Wherever a job is tried, here or on another core, it comes to the
// same end.
export const prepareLook = (run, owner, posture = "attack", { weights = PLANNER_WEIGHTS, days = LOOK_DAYS, plans = PLANS, replies = null, robust = 0.5, common = true } = {}) => {
  const theatre = theatreOf(run, owner);
  const before = standingOf(run, owner);
  const answers = Array.isArray(replies) && replies.length > 0 ? replies.filter((name) => HABITS[name]) : [];
  const data = copyDataOf(run, theatre);
  const print = printOf(run, data);
  const rows = [];
  const jobs = [];
  const keys = [];
  for (const plan of plans) {
    if (posture === "defend" && plan.attacks) continue;
    const cells = (answers.length > 0 ? answers : [""]).map((reply) => {
      const seed = `${run.seed}|look|${run.day}|${nameKey(owner)}${common ? "" : `|${plan.name}`}${reply ? `|${reply}` : ""}`;
      // (Where the very same copy has had this plan tried on it already, it came to the same.)
      const key = `${print}|${seed}|${posture}|${plan.name}|${days}|${weights.join(",")}`;
      const known = tryouts.get(key);
      if (known) {
        tryouts.delete(key);
        tryouts.set(key, known);
        return { known };
      }
      jobs.push({ owner, posture, plan: plan.name, reply, seed, days });
      keys.push(key);
      return { job: jobs.length - 1 };
    });
    rows.push({ plan, cells });
  }
  const packet = jobs.length > 0 ? trialPacketOf(run, theatre, data, { days }) : null;
  const weigh = (afters) => {
    keys.forEach((key, at) => {
      tryouts.set(key, afters[at]);
      while (tryouts.size > TRYOUTS_KEPT) tryouts.delete(tryouts.keys().next().value);
    });
    return rows.map(({ plan, cells }) => {
      const values = cells.map((cell) => valueOf(weights, before, cell.known ?? afters[cell.job]));
      let worst = Infinity;
      let sum = 0;
      for (const value of values) {
        if (value < worst) worst = value;
        sum += value;
      }
      const value = values.length === 1 ? values[0] : robust * worst + (1 - robust) * (sum / values.length);
      return { name: plan.name, value, values };
    });
  };
  return { packet, jobs, weigh };
};

// ---- the commander ---------------------------------------------------------------------

// What a look's trying costs, in copy-days: the formations of the war it is made of (theatreOf), times its days, times
// the copies it tries (each plan against each reply). Counted whether or not a copy was tried before (tryouts): what
// a run may spend is the same however many of its copies a machine happens to know.
export const searchCost = (run, owner, { plans = 0, replies = 0, days = LOOK_DAYS } = {}) => {
  const theatre = theatreOf(run, owner);
  let formations = 0;
  for (const troop of run.troops) if (!troop.gone && theatre.has(troop.key)) formations += 1;
  return formations * Math.max(0, days) * Math.max(0, plans) * Math.max(1, replies);
};

// A commander, as a staff's `command`: (run, owner, posture) => void.
//   policy    what it has learnt (plannerPolicy.js): it decides by this, and tries nothing out
//   teacher   training only: { weights, days, replies, robust } has every plan tried on a copy at every look
//             (rehearsePlans), against each of the enemy's `replies`,
//             and `follow: "teacher"` has the commander give what the teacher found best in place of what it
//             would have decided itself
//   tell      ({ owner, day, features, chosen, decided, values }) => void: what it read, what it would have
//             decided, what it gave, and what the teacher found, for whoever is watching (a trainer, a test)
//   search    { shortlist, days, replies?, robust? }: the plans its judgement puts first, so many, each tried on a copy of the war for
//             so many days (rehearsePlans), and the best of them given. The owner, 2026-11-18, of a commander
//             that could not learn from its reading what the search sees: "Both": the reading made detailed, and a
//             small search in a game. Only where what it has learnt is a network; null for none.
//             `budget`, `span`: how much trying a whole run may cost (copy-days: each copy's formations times its
//             days, as searchCost counts them), spread over its `span` days: a look tries its plans only while what
//             the run's looks have cost so far, with this one's, is within what the days gone by allow; past it, the
//             commander gives what its judgement puts first, as a commander with no search does. Counted in the war's
//             own terms, never by a clock, so the same war is the same war on any machine. With no budget, every
//             look tries its plans
//   purse     { spent }: what the run's trying has cost, shared by the commanders of one run (Game/AI/forcesTurn.js
//             commanderByDifficulty), so that their budget is the run's one budget. Its own where none is given
//   pool      where the search's copies may be tried on other cores together (trialPool.js), for a run stepped by
//             stepAsync. With or without one, every country that looks on a day reads its war as the morning left
//             it, before any of them gives its orders; their copies are tried, and each then gives its plan in turn
//             by its name (staff.js createStaff). The same war on one core or on sixteen: a copy comes to the same
//             end wherever it is tried, and the plans are weighed and given in the same order
export const createCommander = ({ policy = PLANNER_POLICY, teacher = null, follow = "policy", plans = PLANS, tell = null, search = null, pool = null, purse = null } = {}) => {
  // (What each country's war stood at its last look: how it has moved since is part of its reading.)
  const lastLook = new Map();
  // (What the run's looks have cost so far, in copy-days: the run's one purse where its commanders share it.)
  const spending = purse && typeof purse === "object" ? purse : { spent: 0 };
  if (!(Number(spending.spent) >= 0)) spending.spent = 0;
  const budget = Number(search?.budget) > 0 ? Number(search.budget) : Infinity;
  const span = Math.max(1, Math.round(Number(search?.span) || 1));
  const affords = (run, owner, shortlist) => {
    if (budget === Infinity) return true;
    const cost = searchCost(run, owner, { plans: shortlist.length, replies: Array.isArray(search.replies) ? search.replies.length : 0, days: Number(search.days) || LOOK_DAYS });
    if (spending.spent + cost > (budget * Math.min(span, run.day + 1)) / span) return false;
    spending.spent += cost;
    return true;
  };
  const searching = Boolean(search) && policy?.kind === "net" && Number(search.shortlist) > 1;
  // The morning's reading, the call-up, and the search's copies to be tried (null where it has nobody on land).
  const read = (run, owner, posture) => {
    if (!run.troops.some((troop) => !troop.gone && troop.key === nameKey(owner) && troop.region >= 0)) return null;
    mobilise(run, owner);
    const byName = new Map(plans.map((plan) => [plan.name, plan]));
    const allowed = (name) => byName.has(name) && !(posture === "defend" && byName.get(name).attacks);
    const war = readWar(run, owner);
    const standing = standingOf(run, owner);
    const features = situationOf(run, owner, war, standing);
    const detail = detailOf(run, owner, war, standing, lastLook.get(nameKey(owner)) ?? null);
    lastLook.set(nameKey(owner), standing);
    const decided = choosePlan(policy, features, allowed, detail);
    // A game's small search: its judgement's first few, to be tried and weighed.
    const shortlist = searching ? shortlistOf(policy, features, allowed, Number(search.shortlist), detail) : [];
    // (Past what the run may spend on trying, its judgement's first.)
    const look = searching && affords(run, owner, shortlist)
      ? prepareLook(run, owner, posture, { days: Number(search.days) || LOOK_DAYS, plans: shortlist.map((name) => byName.get(name)), replies: search.replies ?? null, robust: Number(search.robust ?? 0.5) })
      : null;
    return { byName, war, features, detail, decided, look };
  };
  // What it gives, once the search's copies are tried (`afters`: the standing after each job of its look).
  const give = (run, owner, posture, reading, afters) => {
    const { byName, war, features, detail, look } = reading;
    let { decided } = reading;
    if (look) {
      let most = -Infinity;
      for (const entry of look.weigh(afters)) {
        if (entry.value > most + 1e-9) {
          most = entry.value;
          decided = entry.name;
        }
      }
    }
    const values = teacher ? rehearsePlans(run, owner, posture, { ...teacher, plans }) : null;
    let chosen = decided;
    if (values && follow === "teacher") {
      chosen = "keep";
      let most = -Infinity;
      for (const entry of values) {
        if (entry.value > most + 1e-9) {
          most = entry.value;
          chosen = entry.name;
        }
      }
    }
    byName.get(chosen)?.give(run, owner, war, posture);
    if (typeof tell === "function") tell({ owner, day: run.day, features, detail, chosen, decided, values });
  };
  const command = (run, owner, posture = "attack") => {
    // (In a copy nobody thinks twice: a plan is tried against the plain way of fighting.)
    if (run.copied) {
      plainStaff(run, owner, posture);
      return;
    }
    const reading = read(run, owner, posture);
    if (!reading) return;
    give(run, owner, posture, reading, reading.look ? reading.look.jobs.map((job) => trialOf(run.atlas, reading.look.packet, job)) : []);
  };
  // A commander that searches looks in two halves (staff.js createStaff): what it reads and would try, and, once its
  // copies are tried, what it gives: { packet, jobs, finish(afters) }, or null where it has nothing to give (or has
  // given already, in a copy).
  if (searching) {
    command.prepare = (run, owner, posture = "attack") => {
      if (run.copied) {
        plainStaff(run, owner, posture);
        return null;
      }
      const reading = read(run, owner, posture);
      if (!reading) return null;
      if (!reading.look) return { packet: null, jobs: [], tryHere: () => null, finish: () => give(run, owner, posture, reading, []) };
      return { packet: reading.look.packet, jobs: reading.look.jobs, tryHere: (job) => trialOf(run.atlas, reading.look.packet, job), finish: (afters) => give(run, owner, posture, reading, afters) };
    };
    command.pool = pool;
  }
  // What a checkpoint of a run keeps of it (staff.js), and the same put back: each country's war as it stood at its
  // last look.
  command.kept = () => ({ lastLook, spent: spending.spent });
  command.resume = (was) => {
    lastLook.clear();
    for (const [key, standing] of was.lastLook) lastLook.set(key, standing);
    spending.spent = was.spent ?? 0;
  };
  return command;
};
