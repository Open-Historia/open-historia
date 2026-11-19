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
// It gives only what a player could: orders and modes for its own formations
// (state.js). What the story has said is to happen (director.js) is not its to
// change: formations the story has sent are left to it.
//
// Pure, the same on every machine, and runs in bare node.

import { STAFF_ALL_OUT_ODDS, STAFF_ATTACK_ODDS, STOCK_DAYS } from "./constants.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { PLANNER_POLICY } from "./plannerPolicy.js";
import { PLANNER_WEIGHTS } from "./plannerWeights.js";
import { createForcesRun } from "./run.js";
import { createStaff, holdBorder, lineWants, nearestFree, plainStaff, readWar } from "./staff.js";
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
    holdBorder(run, owner, entry, nearestFree(run, war.free, middleOf(entry.path), share));
  });
};
// The enemy standing on its own ground is attacked, with the odds that settle it.
const clearIntruders = (run, owner, war, odds) => {
  for (const { region, foe } of [...war.intruded].sort((one, other) => other.foe - one.foe || one.region - other.region)) {
    const picked = nearestFree(run, war.free, run.atlas.regions[region].at, Math.max(2, Math.ceil(foe * odds)));
    if (picked.length > 0) run.give({ owner, by: "staff", kind: "attack", units: ids(picked), regions: [run.atlas.regions[region].id] });
  }
};
const take = (run, owner, troops, regions) => {
  if (troops.length > 0 && regions.length > 0) run.give({ owner, by: "staff", kind: "take", units: ids(troops), regions: regions.map((region) => run.atlas.regions[region].id) });
};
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
      take(run, owner, war.free.splice(0), frontier(war).map((target) => target.region));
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
      take(run, owner, war.free.splice(0), way.slice(0, DRIVE_REGIONS_MOST));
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
        take(run, owner, war.free.splice(0), way.slice(0, DRIVE_REGIONS_MOST));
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
        take(run, owner, nearestFree(run, war.free, atlas.regions[arm.target.region].at, count), (way ?? [arm.target.region]).slice(0, DRIVE_REGIONS_MOST));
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
      if (lost.length > 0) take(run, owner, war.free.splice(0, Math.ceil(war.free.length / 2)), lost);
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
        if (war.free.length > 0) run.give({ owner, by: "staff", kind: "dig", units: ids(war.free.splice(0)), to: place });
        return;
      }
      const each = Math.ceil(war.free.length / near.length);
      for (const entry of near) holdBorder(run, owner, entry, nearestFree(run, war.free, middleOf(entry.path), each));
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
    if (run.reserveOf(owner) > 0) run.callUp(owner, run.reserveOf(owner));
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
    if (run.reserveOf(owner) > 0) run.callUp(owner, run.reserveOf(owner));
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
export const copyOf = (run, theatre, { staff = null, seed = "" } = {}) => {
  const { atlas, holders, input } = run;
  const base = run.day;
  const kept = run.ground.write();
  const live = run.troops.filter((troop) => !troop.gone && theatre.has(troop.key));
  const copy = createForcesRun({
    ...input,
    forces: {
      v: 1,
      next: run.next,
      formations: live.map((troop) => ({ id: troop.id, owner: troop.owner, kind: troop.kind, unitType: troop.unitType, name: troop.name, lng: troop.lng, lat: troop.lat, strength: troop.strength, stock: troop.stock, tired: troop.tired, works: troop.works, mode: troop.mode, army: troop.army, order: troop.orderId, state: troop.out ? "falling-back" : "ready", dry: troop.dry })),
      armies: [],
      orders: run.orders.filter((order) => (order.state === "standing" || order.state === "under-way") && theatre.has(nameKey(order.owner))).map((order) => ({ ...order, troops: undefined, units: order.troops.filter((troop) => !troop.gone).map((troop) => troop.id) })),
      lines: writeLevels(atlas, run.level),
      clock: kept.clock,
      claims: kept.claims,
      callups: run.callups.filter((callup) => theatre.has(nameKey(callup.owner))).map((callup) => ({ owner: callup.owner, since: callup.since, want: callup.want, raised: callup.raised })),
    },
    wars: run.wars,
    marks: run.ground.marks(),
    placed: new Map(live.map((troop) => [troop.id, troop.region])),
    seed,
    dateOf: (day) => run.dateOf(base + day),
    daysSince: (date) => (typeof input.daysSince === "function" ? Number(input.daysSince(date)) || 0 : 0) + base,
    controllerOf: (id) => holders.land(atlas.indexOf.get(id)),
    sovereignOf: (id) => holders.sovereign(atlas.indexOf.get(id)),
    groupOf: (id) => holders.group(atlas.indexOf.get(id)),
    isGroup: holders.isGroup,
    fortifications: writeLines(input.fortifications, run.lines),
    // (What the story has still to make happen goes on happening in the copy, and what it has settled stands there.)
    script: (Array.isArray(input.script) ? input.script : []).filter((entry) => Number(entry?.day) > base).map((entry) => ({ ...entry, day: Number(entry.day) - base })),
    settled: [...run.driven].filter(([, said]) => said.settled).map(([region, said]) => ({ regionId: atlas.regions[region].id, land: said.to })),
    players: [],
    onDay: null,
    // (A copy tries a plan: what fell in it is never drawn.)
    drawFills: false,
    staff,
  });
  copy.copied = true;
  // What each was in the middle of this morning: the plan is given to the copy as it will be given to the war.
  const before = new Map(live.map((troop) => [troop.id, troop]));
  for (const troop of copy.troops) {
    const real = before.get(troop.id);
    if (!real) continue;
    troop.fought = real.fought;
    troop.pinned = real.pinned;
  }
  return copy;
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

// ---- deciding ----------------------------------------------------------------------------

// What each plan is worth in a situation, by what has been learnt: [{ name, worth }] for the plans the policy
// knows. A plan's worth is how much better than going on as it is the war is expected to stand for it.
//   policy   { plans: [name...], weights: [[a number a feature]... a row a plan], margin }
export const worthOf = (policy, features) => (Array.isArray(policy?.plans) ? policy.plans : []).map((name, at) => {
  const row = policy.weights?.[at] ?? [];
  let worth = 0;
  for (let feature = 0; feature < features.length; feature += 1) worth += (Number(row[feature]) || 0) * features[feature];
  return { name, worth };
});

// The plan a commander gives: the one worth most, where that is more than `margin` better than leaving things
// as they are (a staff that changed its mind at every look would carry nothing through). Of those it may give.
export const choosePlan = (policy, features, allowed = () => true) => {
  let best = "keep";
  let most = Number(policy?.margin) || 0;
  for (const { name, worth } of worthOf(policy, features)) {
    if (name === "keep" || !allowed(name) || !(worth > most)) continue;
    most = worth;
    best = name;
  }
  return best;
};

// ---- the teacher: trying every plan on a copy of the war (training only) --------------------

// What each plan would be worth here, found out the long way: tried on a copy of the war for `days` days and
// weighed against how the war stands now. [{ name, value, values }]. A game never asks this: it costs a war a plan.
//   replies   what the enemy may do meanwhile, by the names of HABITS: each plan is tried against each of them,
//             and is worth `robust` of its worst outcome and the rest of the mean of them all. A plan that holds
//             whatever he does is worth more than one that pays only if he fights the plain way. With none given,
//             the enemy fights the plain way (the plain staff)
export const rehearsePlans = (run, owner, posture = "attack", { weights = PLANNER_WEIGHTS, days = LOOK_DAYS, plans = PLANS, replies = null, robust = 0.5 } = {}) => {
  const theatre = theatreOf(run, owner);
  const before = standingOf(run, owner);
  const answers = Array.isArray(replies) && replies.length > 0 ? replies.filter((name) => HABITS[name]) : [];
  const tried = [];
  for (const plan of plans) {
    if (posture === "defend" && plan.attacks) continue;
    const values = (answers.length > 0 ? answers : [""]).map((reply) => {
      const staff = createStaff({ players: [owner], ...(reply ? { command: HABITS[reply] } : {}) });
      const copy = copyOf(run, theatre, { staff, seed: `${run.seed}|look|${run.day}|${nameKey(owner)}|${plan.name}${reply ? `|${reply}` : ""}` });
      plan.give(copy, owner, readWar(copy, owner), posture);
      for (let day = 0; day < days; day += 1) copy.step();
      return valueOf(weights, before, standingOf(copy, owner));
    });
    let worst = Infinity;
    let sum = 0;
    for (const value of values) {
      if (value < worst) worst = value;
      sum += value;
    }
    const value = values.length === 1 ? values[0] : robust * worst + (1 - robust) * (sum / values.length);
    tried.push({ name: plan.name, value, values });
  }
  return tried;
};

// ---- the commander ---------------------------------------------------------------------

// A commander, as a staff's `command`: (run, owner, posture) => void.
//   policy    what it has learnt (plannerPolicy.js): it decides by this, and tries nothing out
//   teacher   training only: { weights, days, replies, robust } has every plan tried on a copy at every look
//             (rehearsePlans), against each of the enemy's `replies`,
//             and `follow: "teacher"` has the commander give what the teacher found best in place of what it
//             would have decided itself
//   tell      ({ owner, day, features, chosen, decided, values }) => void: what it read, what it would have
//             decided, what it gave, and what the teacher found, for whoever is watching (a trainer, a test)
export const createCommander = ({ policy = PLANNER_POLICY, teacher = null, follow = "policy", plans = PLANS, tell = null } = {}) => (run, owner, posture = "attack") => {
  // (In a copy nobody thinks twice: a plan is tried against the plain way of fighting.)
  if (run.copied) {
    plainStaff(run, owner, posture);
    return;
  }
  if (!run.troops.some((troop) => !troop.gone && troop.key === nameKey(owner) && troop.region >= 0)) return;
  if (run.reserveOf(owner) > 0) run.callUp(owner, run.reserveOf(owner));
  const byName = new Map(plans.map((plan) => [plan.name, plan]));
  const allowed = (name) => byName.has(name) && !(posture === "defend" && byName.get(name).attacks);
  const war = readWar(run, owner);
  const features = situationOf(run, owner, war);
  const decided = choosePlan(policy, features, allowed);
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
  if (typeof tell === "function") tell({ owner, day: run.day, features, chosen, decided, values });
};
