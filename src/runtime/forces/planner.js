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

import { savedFlight } from "./air.js";
import { LAND_KINDS, LINE_GAP, TAKE_KM, STAFF_ALL_OUT_ODDS, STAFF_ATTACK_ODDS, TRIAL_FIDELITY } from "./constants.js";
import { drawFrom, kmBetween, localKm } from "./globe.js";
import { shareOut } from "./muster.js";
import { nameKey } from "./parties.js";
import { PLANNER_POLICY } from "./plannerPolicy.js";
import { PLANNER_WEIGHTS } from "./plannerWeights.js";
import { createForcesRun } from "./run.js";
import { deployAttack, deployDefence } from "./deploy.js";
import { WHAT_LOOK, WHAT_STANDING, WHAT_WAR, clearIntruders, createStaff, lineWants, memoryOf, mobilise, nearestFree, plainStaff, readWar, readingOf, readyToPress, reconsiderTargets, regroup, seatBehind } from "./staff.js";
import { cutsSupply, inRange, lineTargets } from "./airWar.js";
import { weaponOn } from "./arms.js";
import { harboursOf } from "./sealanes.js";
import { JOINT_NAMES, JOINT_NEUTRAL, jointPlanOrders, jointReadingOf, landingGround } from "./jointStaff.js";
import { forcesCore } from "./core/forcesCoreReady.js";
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
// (The engine's core: planner.rs standing_of.)
export const standingOf = (run, owner) => readingOf(run, owner, WHAT_STANDING).standing;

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
  // Rounding each share separately can leave every border empty when there are few formations.
  const available = Math.max(0, Math.min(count, war.free.length));
  const shares = all > available ? shareOut(available, wants) : wants;
  borders.forEach((entry, at) => {
    const share = shares[at];
    if (!(share > 0)) return;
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
// Keep enough of the selected formations for the plan itself, even on a very long border.
const screen = (run, owner, war, needed = 1) => {
  const count = war.threatened.reduce((sum, entry) => sum + Math.max(1, Math.ceil(lineWants(run, entry.km) / 2)), 0);
  holdLines(run, owner, war, Math.min(war.free.length - needed, count));
};

// Keep the main drive, but do not add an unlimited queue behind it.
// Only the staff can open supporting sectors. Use its own permitted
// frontier against the same opponent, never a player's assigned line.
const drive = (run, owner, war, way, allowed) => {
  const regions = way.slice(0, DRIVE_REGIONS_MOST);
  const primary = regions[0];
  const holder = nameKey(run.holders.holder(primary));
  const places = frontier(war).filter(t => !regions.includes(t.region) &&
    nameKey(run.holders.holder(t.region)) === holder);
  const width = region => Math.max(1, Math.ceil(Math.sqrt(run.atlas.regions[region].areaKm2 || 0) /
    (LINE_GAP * TAKE_KM[run.era])));
  // Room for the leading line, supporting ranks and the next leg.
  const needed = Math.max(12, width(primary) * 4, Math.ceil((war.foe[primary] || 0) * STAFF_ATTACK_ODDS));
  const extra = war.free.length - needed;
  if (!places.length || extra < 6) {
    take(run, owner, war.free.splice(0), regions, { allowed, war });
    return;
  }
  const busy = new Map();
  for (const order of run.orders) {
    if (order.owner !== owner || order.kind !== "take" || !["standing", "under-way"].includes(order.state)) continue;
    const region = run.atlas.indexOf.get(order.regions[0]);
    const deployed = order.troops.filter(t => t.orderId === order.id && !t.gone).length;
    busy.set(region, (busy.get(region) ?? 0) + deployed);
  }
  const sectors = [primary, ...places.map(t => t.region)];
  const weights = sectors.map((region, index) => {
    const room = width(region) + Math.min(width(region), war.foe[region] || 0);
    return (index === 0 ? 2 : 1) * room / (1 + (busy.get(region) || 0) / room);
  });
  const shares = shareOut(extra, weights);
  const main = nearestFree(run, war.free, run.atlas.regions[primary].at, needed + shares[0]);
  take(run, owner, main, regions, { allowed, war });
  for (let i = 1; i < sectors.length; i++) {
    if (!shares[i]) continue;
    const region = sectors[i];
    const troops = nearestFree(run, war.free, run.atlas.regions[region].at, shares[i]);
    take(run, owner, troops, [region], { allowed: BROAD_KINDS, war });
  }
};

// Find a pair on opposite sides in the map's own measurement. The old longitude plus latitude
// test put both arms on the same side of diagonal fronts and split neighbours at the date line.
const pincerOf = (run, targets) => {
  if (targets.length < 3) return null;
  const { atlas } = run;
  const body = [...targets].sort((one, other) => other.foe - one.foe || one.region - other.region)[0];
  if (!(body.foe > 0)) return null;
  const at = atlas.regions[body.region].at;
  const sides = targets.filter((target) => target !== body).map((target) => {
    const place = atlas.regions[target.region].at;
    const [x, y] = localKm(place[0], place[1], at[0], at[1], atlas.measure);
    return { target, x, y, distance: x * x + y * y };
  }).sort((one, other) => one.distance - other.distance || one.target.region - other.target.region).slice(0, 6);
  sides.sort((one, other) => one.target.foe - other.target.foe || one.distance - other.distance);
  for (const left of sides) {
    const right = sides.find((side) => left.x * side.x + left.y * side.y < 0);
    if (right) return { body, left, right };
  }
  return null;
};

// ---- the joint plans (docs/forces-rust-core.md, stage 6, phase C) --------------------------------------------------
// "One net plans the whole joint war" (the owner, 2026-12-09). Each says what the army, the fleets and the wings do
// together; the army's part is given here, the fleets' and wings' by its joint staff (jointStaff.js jointPlanOrders),
// now and at each of its looks until the commander next looks and gives another. A joint plan is offered only where it
// can be carried out (`offered`): never in a war where its side has no fleet or wing, so a land war is fought as it
// was. Nothing new is added to the rules of war but the air's mission to cut supply (airWar.js CUTTING SUPPLY).
//   landing      a screen along its threatened borders; a landing force (a third of its free formations, at least two,
//                no more than its free transports lift) put ashore on his coast off the front (jointStaff.js
//                landingGround), the rest holding; its battle line shells the landing ground, its fighters and bombers
//                are over it from the day before the landing
//   blockade     its army holds; its battle line and submarines close his coast; its aircraft strike his fleets found,
//                else his harbours and airfields
//   air-thrust   a thrust (as `thrust`), with its bombers over the head of it and its fighters holding the sky there
//   interdict    its army holds and throws out what breaks in; its bombers slow and hit his troops where they face its
//                side, the most of him first, else strike his bases
//   sea-battle   its army as the plain staff; everything armed at sea goes after his fleets, its aircraft at his ships
//   cut-supply   its army as the plain staff; its bombers cut the supply lines that feed the most of his front, its
//                fighters over them
const ownArmsOf = (run, owner) => {
  const key = nameKey(owner);
  return {
    fleets: (run.fleets ?? []).filter((ship) => !ship.gone && ship.key === key),
    wings: (run.wings ?? []).filter((wing) => !wing.gone && wing.fig && wing.key === key),
  };
};
const armedShips = (fleets) => fleets.filter((ship) => ship.fig.armed && !(ship.fig.lift > 0));
const setJoint = (run, owner, plan, at = -1) => {
  memoryOf(run, owner).joint = { plan, at };
  jointPlanOrders(run, owner, { plan, at });
};
const holdAll = (run, owner, war, odds) => {
  clearIntruders(run, owner, war, odds);
  holdLines(run, owner, war, war.free.length);
};
const JOINT_PLANS = Object.freeze([
  {
    name: "landing",
    attacks: true,
    joint: true,
    offered: (run, owner) => ownArmsOf(run, owner).fleets.some((ship) => ship.fig.lift > 0) && Boolean(landingGround(run, owner)),
    give: (run, owner, war) => {
      const ground = landingGround(run, owner);
      if (!ground) return;
      screen(run, owner, war);
      const force = nearestFree(run, war.free, ground.at, Math.min(ground.lift, Math.max(2, Math.ceil(war.free.length / 3))));
      if (force.length > 0) run.landTroops(owner, { troops: force, region: ground.region, by: "staff" });
      holdLines(run, owner, war, war.free.length);
      setJoint(run, owner, "landing", ground.region);
    },
  },
  {
    name: "blockade",
    attacks: false,
    joint: true,
    offered: (run, owner) => armedShips(ownArmsOf(run, owner).fleets).length > 0 && [...harboursOf(run.atlas).byRegion.keys()].some((region) => {
      const holder = run.holders.holder(region);
      return Boolean(holder) && run.relations.hostile(owner, holder);
    }),
    give: (run, owner, war) => {
      holdAll(run, owner, war, STAFF_ALL_OUT_ODDS);
      setJoint(run, owner, "blockade");
    },
  },
  {
    name: "air-thrust",
    attacks: true,
    joint: true,
    offered: (run, owner, war) => {
      const { wings } = ownArmsOf(run, owner);
      if (wings.length === 0) return false;
      const first = frontier(war())[0];
      if (!first) return false;
      const at = run.atlas.regions[first.region].at;
      return wings.some((wing) => inRange(run, wing, at));
    },
    give: (run, owner, war, posture) => {
      const first = frontier(war)[0];
      if (!first) return;
      PLANS_BY_NAME.get("thrust").give(run, owner, war, posture);
      setJoint(run, owner, "air-thrust", first.region);
    },
  },
  {
    name: "interdict",
    attacks: false,
    joint: true,
    offered: (run, owner) => {
      const bombers = ownArmsOf(run, owner).wings.filter((wing) => wing.fig.role !== "fighter" && weaponOn(wing.fig, "troops"));
      if (bombers.length === 0) return false;
      for (const troop of run.troops) {
        if (troop.gone || troop.region < 0 || !run.relations.hostile(owner, troop.owner) || run.danger?.get(troop.key)?.[troop.region] !== 1) continue;
        if (bombers.some((wing) => inRange(run, wing, [troop.lng, troop.lat]))) return true;
      }
      return false;
    },
    give: (run, owner, war) => {
      holdAll(run, owner, war, STAFF_ATTACK_ODDS);
      setJoint(run, owner, "interdict");
    },
  },
  {
    name: "sea-battle",
    attacks: false,
    joint: true,
    offered: (run, owner) => armedShips(ownArmsOf(run, owner).fleets).length > 0 && (run.fleets ?? []).some((ship) => !ship.gone && ship.fig.armed && run.relations.hostile(owner, ship.owner)),
    give: (run, owner, war, posture) => {
      plainStaff(run, owner, posture);
      setJoint(run, owner, "sea-battle");
    },
  },
  {
    name: "cut-supply",
    attacks: false,
    joint: true,
    offered: (run, owner) => {
      const bombers = ownArmsOf(run, owner).wings.filter((wing) => cutsSupply(wing.fig));
      if (bombers.length === 0) return false;
      return lineTargets(run, owner).some((line) => bombers.some((wing) => inRange(run, wing, line.at)));
    },
    give: (run, owner, war, posture) => {
      plainStaff(run, owner, posture);
      setJoint(run, owner, "cut-supply");
    },
  },
]);
// (The land plans by name, for a joint plan whose army part is one of them.)
const PLANS_BY_NAME = new Map();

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
      drive(run, owner, war, way, THRUST_KINDS);
    },
  },
  {
    // Through the gap: a way to his capital over ground he has nobody standing in, where he has left one.
    name: "gap",
    attacks: true,
    give: (run, owner, war) => {
      const empty = (region) => war.enemys(region) && !(war.foe[region] > 0);
      const targets = frontier(war);
      for (const target of targets) {
        if (target.foe > 0) break;
        const seat = seatBehind(run, target.region);
        const way = seat >= 0 ? wayThrough(run, target.region, seat, (region) => empty(region) || region === seat) : null;
        if (!way) continue;
        screen(run, owner, war);
        drive(run, owner, war, way, GAP_KINDS);
        return;
      }
      // An opening can still be taken when there is no route all the way to a capital.
      if (targets.length && !targets[0].foe) {
        screen(run, owner, war);
        drive(run, owner, war, [targets[0].region], ["line"]);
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
      const ends = pincerOf(run, targets);
      if (!ends || war.free.length < 2) return;
      const { body, left, right } = ends;
      // Behind him: a region of his next to the one he stands in that does not touch its own ground.
      const front = new Set(targets.map((target) => target.region));
      const behind = atlas.regions[body.region].links.map((link) => (atlas.links[link].a === body.region ? atlas.links[link].b : atlas.links[link].a))
        .filter((region) => war.enemys(region) && !front.has(region)).sort((a, b) => a - b)[0];
      screen(run, owner, war, 2);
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
  ...JOINT_PLANS,
]);
// The plans of the land war alone: the nine a commander had before the joint plans (a commander given only these
// plans no joint war, whatever it has at sea and in the air).
export const LAND_PLANS = Object.freeze(PLANS.filter((plan) => !plan.joint));
for (const plan of PLANS) PLANS_BY_NAME.set(plan.name, plan);
// A plan given: where it is a land plan (but keeping things as they are), a joint plan that stood is over (jointStaff.js).
export const givePlan = (run, owner, plan, war, posture) => {
  if (!plan) return;
  if (!plan.joint && plan.name !== "keep") {
    const memory = run.staffs?.get(nameKey(owner));
    if (memory?.joint) delete memory.joint;
  }
  if (plan.name !== "keep" && plan.name !== "plain") regroup(run, owner, war);
  plan.give(run, owner, war, posture);
};
// Whether a plan may be given in a war as it stands: a joint plan only where it can be carried out (`offered`). `war` is
// the war as its staff reads it, or a function that reads it (asked only where a joint plan has fleets or wings to ask of).
export const planOffered = (run, owner, plan, war) => !plan.offered || plan.offered(run, owner, typeof war === "function" ? war : () => war);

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
// Training's alone (the teacher, and the search the arena measures with: tools/forces-arena), never a game's: a game's
// commander tries nothing (Game/AI/forcesTurn.js gameCommander). It stays beside the engine, as do the engine's coarse
// ways for a copy (constants.js TRIAL_FIDELITY), only while the arena trains in JavaScript.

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
  const live = run.troops.filter((troop) => !troop.gone && theatre.has(troop.key));
  const forces = {
    v: 1,
    next: run.next,
    formations: live.map((troop) => ({ id: troop.id, owner: troop.owner, kind: troop.kind, unitType: troop.unitType, name: troop.name, lng: troop.lng, lat: troop.lat, strength: troop.strength, stock: troop.stock, tired: troop.tired, works: troop.works, mode: troop.mode, army: troop.army, order: troop.orderId, state: troop.out ? "falling-back" : troop.region < 0 ? "at-sea" : "ready", ...savedFlight(atlas, troop), dry: troop.dry })),
    armies: [],
    orders: run.orders.filter((order) => (order.state === "standing" || order.state === "under-way") && theatre.has(nameKey(order.owner))).map((order) => ({ ...order, troops: undefined, units: order.troops.filter((troop) => !troop.gone).map((troop) => troop.id) })),
    lines: writeLevels(atlas, run.level),
    clock: run.ground.clock(),
    callups: run.callups.filter((callup) => theatre.has(nameKey(callup.owner))).map((callup) => ({ owner: callup.owner, since: callup.since, want: callup.want, raised: callup.raised, ...(callup.unitType ? { unitType: callup.unitType } : {}) })),
    // (And their fleets, which hold the sea lanes the copy's armies overseas are supplied by: naval.js.)
    fleets: (run.fleets ?? []).filter((ship) => !ship.gone && theatre.has(ship.key)).map((ship) => ({ id: ship.id, owner: ship.owner, kind: ship.kind, unitType: ship.unitType, lng: ship.lng, lat: ship.lat, strength: ship.strength, port: ship.port, refit: ship.refit, cargo: ship.cargo, order: ship.order, state: ship.state })),
    // (The parts of formations still waiting to step off step off in the copy on the same days as in the war: deploy.js.)
    parts: (run.formationParts ?? []).filter((part) => theatre.has(nameKey(part.owner))).map(({ day, ...part }) => ({ ...part, after: Math.max(0, day - base) })),
  };
  // (And their wings, which fly as in the war: a joint plan is tried with its air part, and the enemy's wings fly against
  // it. Only where there are any: a land war's copy is made as it was.)
  const wings = (run.wings ?? []).filter((wing) => !wing.gone && theatre.has(wing.key));
  if (wings.length > 0) forces.wings = wings.map((wing) => ({ id: wing.id, owner: wing.owner, kind: wing.kind, unitType: wing.unitType, name: wing.name, base: [wing.baseLng, wing.baseLat], deck: wing.deck, strength: wing.strength, ready: wing.ready, mission: wing.mission }));
  // (What each was in the middle of this morning: in a fight, pinned, and on the way it had found to where it is going,
  // so that the copy goes on along it as the war does, and does not find every formation's way again.)
  const midst = live.map((troop) => [troop.id, troop.fought, troop.pinned, troop.route && troop.routeGoal ? { route: troop.route, goal: troop.routeGoal, leg: troop.leg } : null]);
  const script = (Array.isArray(run.input.script) ? run.input.script : []).filter((entry) => Number(entry?.day) > base).map((entry) => ({ ...entry, day: Number(entry.day) - base }));
  const settled = [...run.driven].filter(([, said]) => said.settled).map(([region, said]) => ({ regionId: atlas.regions[region].id, land: said.to }));
  const lines = writeLines(run.input.fortifications, run.lines);
  // Who holds each region in the records, and whose it is: what the copy is told of them.
  const held = atlas.regions.map((_, region) => `${holders.land(region)}\u001f${holders.sovereign(region)}\u001f${holders.group(region)}`);
  // The joint plans that stand, of those its war touches (jointStaff.js): carried on in the copy.
  const joint = [...(run.staffs ?? new Map())].filter(([key, memory]) => memory.joint && theatre.has(key)).map(([, memory]) => [memory.owner, { ...memory.joint }]);
  return { base, forces, live, midst, script, settled, lines, held, joint };
};
// A short print of everything a copy is made from, and of the war it is made in: the same print, the same copy.
const printOf = (run, data) => {
  const text = JSON.stringify([run.seed, run.day, run.wars, data.forces, data.midst, data.script, data.settled, data.lines, data.held, ...(data.joint.length > 0 ? [data.joint] : [])]);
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
// wherever it is made, so a plan comes to the same end wherever it is tried. A run's input is partly ways of asking (who lets whom onto its ground, a country's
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
    // (And the scenario's switches the war is fought under: a copy of it tires its troops only where the war does, and its
    // lines count only where the war's do.)
    run.trialSetting = { id: `${settingsMade}|${run.seed}`, cities: Array.isArray(run.input.cities) ? run.input.cities : [], terrainAreas: run.input.terrainAreas ?? [], era: run.era, fatigue: run.input.fatigue !== false, walls: run.input.walls !== false };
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
  const leave = [], staging = [];
  if (has(input, "access")) {
    const asking = [...names].filter((name) => owners.has(name) || relations.fights(name)).sort();
    const hosts = [...names].sort();
    for (const one of asking) {
      for (const host of hosts) {
        const key = `${one}\u0000${host}`;
        let known = tables.leave.get(key);
        if (known === undefined) {
          known = input.access(one, host) !== true ? 0 : input.access.mayStage?.(one, host) ? 2 : 1;
          tables.leave.set(key, known);
        }
        if (known) leave.push(key);
        if (known === 2) staging.push(key);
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
    // (The ground goes with the copy as the tree itself, copied once a morning in the engine's core and again for each
    // copy there, no bytes between: ground.js snapshot. All but it is plain data.)
    groundState: run.ground.snapshot(),
    placed: data.live.map((troop) => [troop.id, troop.region]),
    midst: data.midst,
    script: data.script,
    settled: data.settled,
    lines: data.lines,
    held: data.held,
    ...(data.joint.length > 0 ? { joint: data.joint } : {}),
    countries,
    named,
    leave,
    ...(staging.length ? { staging } : {}),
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
  const leave = new Set(packet.leave.map(key => key.toLowerCase()));
  const staging = new Set((packet.staging ?? []).map(key => key.toLowerCase()));
  const pair = (one, host) => `${nameKey(one)}\u0000${nameKey(host)}`;
  const access = (one, host) => leave.has(pair(one, host));
  access.mayStage = (one, host) => staging.has(pair(one, host));
  const country = (owner) => (Object.hasOwn(countries, owner) ? countries[owner] : null);
  const name = (value) => (typeof value === "string" && Object.hasOwn(named, value) ? named[value] : null);
  const region = (id) => held[atlas.indexOf.get(id)] ?? ["", "", ""];
  const copy = createForcesRun({
    atlas,
    forces: packet.forces,
    wars: packet.wars,
    groundState: packet.groundState ?? null,
    placed: new Map(packet.placed),
    seed,
    era: setting.era,
    cities: setting.cities,
    terrainAreas: setting.terrainAreas,
    fatigue: setting.fatigue !== false,
    walls: setting.walls !== false,
    dateOf: (day) => packet.dates[day] ?? "",
    daysSince: given.daysSince ? (date) => (Object.hasOwn(packet.since, date) ? packet.since[date] : packet.base) : (date) => packet.base,
    controllerOf: (id) => region(id)[0],
    sovereignOf: (id) => region(id)[1],
    groupOf: (id) => region(id)[2],
    isGroup: (value) => name(value)?.group === true,
    kinOf: (value) => name(value)?.kin ?? "",
    capitalOf: (value) => name(value)?.capital ?? "",
    access: given.access ? access : null,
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
  // (The joint plans that stood in the war stand in the copy.)
  for (const [owner, joint] of packet.joint ?? []) memoryOf(copy, owner).joint = { ...joint };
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
  try {
    givePlan(copy, job.owner, plan, readWar(copy, job.owner), job.posture);
    for (let day = 0; day < job.days; day += 1) copy.step();
    return standingOf(copy, job.owner);
  } finally {
    // (What it keeps in the engine's core, its ground with it, let go now: a look tries many plans.)
    copy.release();
  }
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
// (The engine's core: planner.rs situation_of. `war` and `standing` are read there again.)
export const situationOf = (run, owner) => readingOf(run, owner, WHAT_LOOK).features;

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
// And what it reads of the war at sea and in the air, after the detail (jointStaff.js jointReadingOf).
export { JOINT_NAMES, JOINT_NEUTRAL };
// (The engine's core: planner.rs detail_of. `war` and `standing` are read there again.)
export const detailOf =(run, owner, war = null, standing = null, last = null) => readingOf(run, owner, WHAT_LOOK, last).detail;

// ---- deciding ----------------------------------------------------------------------------

// What each plan is worth in a situation, by what has been learnt: [{ name, worth }] for the plans the policy
// knows. A plan's worth is how much better than going on as it is the war is expected to stand for it.
//   policy   { plans: [name...], weights: [[a number a feature]... a row a plan], margin }; or a network,
//            { kind: "net", plans, mean, scale, hidden, hiddenBias, out, outBias, margin }, read from the summary
//            and the detail together (FEATURE_NAMES then DETAIL_NAMES): each reading scaled, through a layer of
//            units that are nothing below nothing and themselves above it, to a worth a plan. Only sums and
//            products: the same on every machine (tools/forces-arena/plan-net.mjs teaches it)
// (The engine's core: planner.rs Policy, told once a policy.)
const policies = new WeakMap();
const letPoliciesGo = typeof FinalizationRegistry === "function" ? new FinalizationRegistry((free) => free()) : null;
const zeroOr = (value) => Number(value) || 0;
const policyNumbers = (policy) => {
  const list = (values, read) => {
    const all = Array.isArray(values) ? values : [];
    return [all.length, ...all.map(read)];
  };
  if (policy.kind === "net") {
    return [
      1, policy.plans.length,
      ...list(policy.mean, Number), ...list(policy.scale, Number),
      policy.hidden.length, ...policy.hidden.flatMap((row) => list(row, zeroOr)),
      ...list(policy.hiddenBias, zeroOr),
      (policy.out ?? []).length, ...(policy.out ?? []).flatMap((row) => list(row ?? [], zeroOr)),
      ...list(policy.outBias, zeroOr),
    ];
  }
  const rows = Array.isArray(policy.weights) ? policy.weights : [];
  return [0, policy.plans.length, rows.length, ...rows.flatMap((row) => list(row ?? [], zeroOr))];
};
const policyOf = (policy) => {
  let made = policies.get(policy);
  if (!made) {
    made = forcesCore().policy(policyNumbers(policy));
    policies.set(policy, made);
    if (letPoliciesGo) letPoliciesGo.register(policy, made.free);
  }
  return made;
};
// A network reads the joint reading (jointStaff.js JOINT_NAMES) after the detail, where it was taught on it: a network
// taught before the joint plans reads as many readings as it has means for, and is the same network it was.
export const worthOf = (policy, features, detail = null, joint = null) => {
  const plans = Array.isArray(policy?.plans) ? policy.plans : [];
  if (plans.length === 0) return [];
  let x = policy.kind === "net" && detail ? [...features, ...detail, ...(joint ?? [])] : features;
  if (policy.kind === "net" && Array.isArray(policy.mean) && x.length > policy.mean.length) x = x.slice(0, Math.max(features.length, policy.mean.length));
  const worths = policyOf(policy).worth(x, features.length);
  return plans.map((name, at) => ({ name, worth: worths[at] }));
};

// The plan a commander gives: the one worth most, where that is more than `margin` better than leaving things
// as they are (a staff that changed its mind at every look would carry nothing through). Of those it may give.
export const choosePlan = (policy, features, allowed = () => true, detail = null, joint = null) => {
  // (A network says how much better than going on each plan is by its worth for going on: the plan worth most.)
  if (policy?.kind === "net") return shortlistOf(policy, features, allowed, 1, detail, joint)[0] ?? "keep";
  let best = "keep";
  let most = Number(policy?.margin) || 0;
  for (const { name, worth } of worthOf(policy, features, detail, joint)) {
    if (name === "keep" || !allowed(name) || !(worth > most)) continue;
    most = worth;
    best = name;
  }
  return best;
};

// The `size` plans worth most, of those it may give, the most first (by name where two are worth the same).
export const shortlistOf = (policy, features, allowed = () => true, size = 3, detail = null, joint = null) => worthOf(policy, features, detail, joint)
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
  // (A joint plan is tried only where it can be carried out: the war read for it only then.)
  let read = null;
  const war = () => read ?? (read = readWar(run, owner));
  for (const plan of plans) {
    if (posture === "defend" && plan.attacks) continue;
    if (!planOffered(run, owner, plan, war)) continue;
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

// A worse plan given now and then (createCommander `slip`), never below the floor: the plan given in place of `decided`.
const slipOf = (run, owner, slip, policy, features, detail, allowed, decided, joint = null) => {
  if (!slip || !(Number(slip.chance) > 0) || policy?.kind !== "net") return decided;
  const key = `${run.seed}|slip|${run.day}|${nameKey(owner)}`;
  if (!(drawFrom(key) < Number(slip.chance))) return decided;
  const worths = worthOf(policy, features, detail, joint).filter((entry) => allowed(entry.name));
  const first = worths.find((entry) => entry.name === decided)?.worth ?? -Infinity;
  const plain = worths.find((entry) => entry.name === "plain")?.worth ?? -Infinity;
  const floor = Math.max(plain, first - Number(slip.reach));
  const others = worths.filter((entry) => entry.name !== decided && entry.worth >= floor).sort((one, other) => other.worth - one.worth || (one.name < other.name ? -1 : 1));
  if (others.length === 0) return decided;
  // (Each half as likely as the one above: weights 1, 1/2, 1/4..., halved, which is exact.)
  let total = 0;
  for (let at = 0, weight = 1; at < others.length; at += 1, weight /= 2) total += weight;
  let left = drawFrom(`${key}|which`) * total;
  for (let at = 0, weight = 1; at < others.length; at += 1, weight /= 2) {
    left -= weight;
    if (left < 0) return others[at].name;
  }
  return others[others.length - 1].name;
};

// Of how the war stands (standingOf), what the next look reads how it has moved by (detailOf's `...Moved`): kept with
// the world between turns (state.js staffs `last`).
export const LAST_LOOK_NAMES = Object.freeze(["home", "taken", "strength"]);
const lastOf = (standing) => Object.fromEntries(LAST_LOOK_NAMES.map((name) => [name, standing[name]]));

// A commander, as a staff's `command`: (run, owner, posture) => void.
//   policy    what it has learnt (plannerPolicy.js): it decides by this, and tries nothing out
//   teacher   training only: { weights, days, replies, robust } has every plan tried on a copy at every look
//             (rehearsePlans), against each of the enemy's `replies`,
//             and `follow: "teacher"` has the commander give what the teacher found best in place of what it
//             would have decided itself
//   tell      ({ owner, day, features, chosen, decided, values }) => void: what it read, what it would have
//             decided, what it gave, and what the teacher found, for whoever is watching (a trainer, a test)
//   search    training only: { shortlist, days, replies?, robust? }: the plans its judgement puts first, so many, each
//             tried on a copy of the war for so many days (rehearsePlans), and the best of them given. Only where
//             what it has learnt is a network; null for none. A game's commander has none (Game/AI/forcesTurn.js
//             gameCommander, since 2026-12-07: the copies were most of a war's work): the arena (tools/forces-arena)
//             measures with it, and its training teaches by it
//   slip      the arena's alone until the owner rules on it (docs/forces-rust-core.md, stage 6, "Difficulty"): { chance,
//             reach }. At each look, with `chance` (drawn from the war's seed), it gives another plan than the one its
//             network puts first: of those it may give, worth by its own reckoning at least what the plain staff's plan
//             is and no less than the first's less `reach`, the second likeliest and each below it half as likely as the
//             one above. Never in a game, which passes none
export const createCommander = ({ policy = PLANNER_POLICY, teacher = null, follow = "policy", plans = PLANS, tell = null, search = null, slip = null } = {}) => {
  // (How each country's war stood at its last look: how it has moved since is part of its reading. Kept with its
  // staff's memory in the world (run.staffs `last`: state.js), so a war that goes on into the next turn reads it as a
  // war the arena trains on does, never as a first look.)
  const searching = Boolean(search) && policy?.kind === "net" && Number(search.shortlist) > 1;
  // The morning's reading, the call-up, and the search's copies to be tried (null where it has nobody on land).
  const read = (run, owner, posture) => {
    if (!run.troops.some((troop) => !troop.gone && troop.key === nameKey(owner) && troop.region >= 0)) return null;
    mobilise(run, owner);
    const byName = new Map(plans.map((plan) => [plan.name, plan]));
    const memory = memoryOf(run, owner);
    const { war, standing, features, detail } = readingOf(run, owner, WHAT_WAR | WHAT_STANDING | WHAT_LOOK, memory.last ?? null);
    memory.last = lastOf(standing);
    reconsiderTargets(run, owner, war);
    // (What it reads of the war at sea and in the air: jointStaff.js. JOINT_NEUTRAL where neither side has a fleet or a
    // wing.)
    const joint = jointReadingOf(run, owner);
    // (A joint plan it may give only where it can be carried out, asked once a look, and only of a plan it weighs.)
    const offered = new Map();
    const ready = war.free.filter(readyToPress).length;
    const targets = war.targets.filter((target) => !target.lawful);
    const possible = (plan) => {
      // Skip plans which would spend this look doing nothing. Keep training's full catalogue intact.
      if (plan.attacks) {
        if (ready < (plan.name === "pincer" ? 2 : 1)) return false;
        if (plan.name !== "landing" && !targets.length) return false;
        if (plan.name === "gap" && !targets.some((target) => !target.foe)) return false;
        if (plan.name === "pincer" && !pincerOf(run, targets)) return false;
      }
      if (plan.name === "shield") {
        const seat = run.capitalRegionOf(owner);
        if (seat < 0 || !war.mine(seat)) return false;
      }
      return planOffered(run, owner, plan, war);
    };
    const allowed = (name) => {
      const plan = byName.get(name);
      if (!plan || (posture === "defend" && plan.attacks)) return false;
      if (!offered.has(name)) offered.set(name, possible(plan));
      return offered.get(name);
    };
    const decided = slipOf(run, owner, slip, policy, features, detail, allowed, choosePlan(policy, features, allowed, detail, joint), joint);
    // A game's small search: its judgement's first few, to be tried and weighed.
    const shortlist = searching ? shortlistOf(policy, features, allowed, Number(search.shortlist), detail, joint) : [];
    const look = searching
      ? prepareLook(run, owner, posture, { days: Number(search.days) || LOOK_DAYS, plans: shortlist.map((name) => byName.get(name)), replies: search.replies ?? null, robust: Number(search.robust ?? 0.5) })
      : null;
    return { byName, war, features, detail, joint, decided, look };
  };
  // What it gives, once the search's copies are tried (`afters`: the standing after each job of its look).
  const give = (run, owner, posture, reading, afters) => {
    const { byName, war, features, detail, joint, look } = reading;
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
    givePlan(run, owner, byName.get(chosen), war, posture);
    if (typeof tell === "function") tell({ owner, day: run.day, features, detail, joint, chosen, decided, values });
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
  return command;
};
