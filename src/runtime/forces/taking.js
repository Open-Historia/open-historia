/*! Open Historia — forces: ground is taken where troops that are conquering go © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make it so troops can go anywhere and dont inherently take territory but do
// when they are told to", and "it should be fully dynamic with how troops take
// territory with dynamic country borders" (the owner, 2026-11-14).
//
// A formation takes nothing by going somewhere. One that is conquering (its
// mode: state.js) paints the ground it walks over in its own colour, as the
// troops of the old engine did: "the dynamic border should change as a direct
// result of the path the troops take" (the owner, 2026-10-09), and the same
// look again on the new engine, "make it draw it dynamically like it did
// before" (2026-11-15):
//
//   its way      a formation is not a point but a body of men: PARTS of it
//                abreast across its front, each going its own way through the
//                day, a little ahead of the rest or behind them, a little to
//                one side or the other, by chance drawn from the run's seed
//                (the same on every machine). Each takes the ground round its
//                own way, about TAKE_KM to each side of the formation at full
//                strength (less for a worn one): the front a formation of its
//                time can hold. So the edge of what it takes is ragged, as the
//                parts of a body of men leave it, and different every day
//   its brush    how far to each side it paints is the front it holds: TAKE_KM
//                alone, and crowded by its own side's abreast of it, about half
//                the way to the nearest of them across its way (one ahead of it
//                or behind it on the same way shares no front with it)
//   standing     one that has not moved today holds what it stands on: its
//                parts abreast where it stands, each a band of no length round
//                its own place, the same from one day to the next while it
//                stands there (so they hold that ground and spread no farther).
//                "why are my troops not properly taking territory despite being
//                in conquour mode" (the owner, 2026-11-27): formations that went
//                into Mexico at ease and were then set to conquer, or arrived
//                and halted, stood on Mexican ground taking none of it, and so
//                were never supplied over it and in the end gave up
//   the enemy    it takes no nearer than half way to the nearest enemy
//                formation or line, in contact or out of it: where two armies
//                face each other the border runs between them, and two that
//                stand facing each other hold the same ground day after day
//                ("what happens when 2 conquering troops face each other?",
//                the owner, 2026-11-15). Locked in a fight at a few kilometres,
//                it takes nothing new
//   never        broken, or out of supply; nor on ground of a holder its
//                country is not at war with; nor a formation of a troop type
//                that takes no ground (its brush is 0)
//   its type     a formation of one of the scenario's troop types paints with
//                its brush as broad as its type says against an ordinary
//                formation's (troopTypes.js `ground`): twice as broad, half as
//                broad, or none at all. "make it so they have customizable area
//                of land they can take" (the owner, 2026-11-29)
//
// Taking back. "when in defend and attack mode, troops should still take
// territory IF that territory is just being reclaimed after being taken by an
// opponent in conquour mode" (the owner, 2026-11-27). A formation defending or
// attacking paints as one conquering does, but only in a region that is its
// own side's and that an enemy has taken ground of, or that is lawfully its
// side's and an enemy holds (reclaimable): its band there takes back what the
// enemy took and changes nothing else. It never takes ground that was not its
// side's.
//
// Ground nobody walked over is taken three ways. Between two formations going
// forward abreast within a line's reach, the line between them paints it as
// they go (sweepLines): an advance is a front, not a row of fingers. Where
// what a side took comes within a neck's reach of more ground it took, across
// a gap of the enemy's with nobody of his in it, the two run together like
// droplets (bridgeGaps). And ground that is surrounded falls (fillSurrounded,
// closeNarrow): a strip left between two columns that met beyond it, a corner
// an advance went round, however narrow. Formations far apart leave the ground
// between them the enemy's.
//
// So the border between two countries at war is wherever their lines have
// pushed it, and it moves a day at a time (ground.js keeps it).
//
// What follows from the ground, each evening:
//
//   a town      is taken the day the ground it stands on is: told then, and
//               not when its region is finished
//   a line      a stretch of a fortified line on ground its enemy holds
//               stands no longer
//   a region    is handed over in the world's records when its taker holds
//               FINISH_SHARE of it and nobody of the enemy's stands in it (the
//               rest of it falls), or when it is cut off from its holder's
//               country with none of its troops in it for MOP_UP_DAYS
//   cleared     ground an enemy took of a region is forgotten once he is
//               driven off it
//   settled     a region no longer fought over (none of those holding
//               ground in it at war with another of them, and no enemy of
//               theirs in it) keeps its ground as the war left it, owned: each
//               holder's traced into one outline, the records following
//               whoever holds the most of it and every other keeping its part
//               (settleRegion). "a war can end or territory can be taken
//               without having full ownership of all the land in a region ...
//               the drawn territory is ACTUALLY owned by that country" (the
//               owner, 2026-11-16). Peace never gives ground back
//
// Who a region goes to in the records: its lawful owner where that country
// fights beside the taker (a liberation); else the taker. A group holds an
// area without owning the land (runtime/groups.js), and a country that takes
// ground from a group on a third country's land, with which it is not at war,
// takes it into its own force's area and annexes nothing ("it should create
// another group there that takes the area from the group without actually
// annexing the territory", the owner, 2026-11-09).
//
// Pure, and runs in bare node.

import { forceGroupName } from "../groups.js";
import { acrossLink, inRegion, linkPlace, samplesOf } from "./atlas.js";
import { CLEAR_SHARE, CONTACT_KM, FINISH_SHARE, LINK_KM, MOP_UP_DAYS, TAKE_KM, TRIAL_FIDELITY, TRIAL_FRONT_OF_BRUSH } from "./constants.js";
import { cosine, drawFrom, homeLng, kmBetween, localKm, offsetBy, pointBetween, sine } from "./globe.js";
import { enemyNearShape } from "./lines.js";
import { foesNear, sheetOf } from "./nearby.js";
import { forcesCore } from "./core/forcesCoreReady.js";
import { nameKey } from "./parties.js";
import { crossingHeld, networkOf } from "./supply.js";

const PI = 3.141592653589793;

// The rules of taking are the engine's core's (crates/forces-core rules.rs): the run's relations, holders and the
// story's word are told to it as tables, by the owners' numbers of the run's ground (ground.js ownerOf), whenever
// one of them has changed since it was last told (the relations replaced, or their incursions; the holders' version;
// the story's word for the day), and the rule is asked of the run's ground there.
const rulesKept = new WeakMap();
const letRulesGo = typeof FinalizationRegistry === "function" ? new FinalizationRegistry((free) => free()) : null;
const SAID_GOING = 1;
const SAID_SETTLED = 2;
const rulesOf = (run) => {
  const { atlas, ground, holders, relations } = run;
  let kept = rulesKept.get(run);
  if (!kept) {
    const rules = forcesCore().rules();
    const count = atlas.regions.length;
    kept = { rules, owners: -1, regions: count, relations: null, stamp: NaN, holders: NaN, driven: null, drivenSize: -1, holder: new Uint32Array(count), land: new Uint32Array(count), sovereign: new Uint32Array(count), said: new Uint8Array(count), saidTo: new Uint32Array(count), rows: null };
    rulesKept.set(run, kept);
    if (letRulesGo) letRulesGo.register(run, rules.free, kept);
  }
  const { regions: count } = kept;
  const ownerOf = ground.ownerOf;
  let regionsChanged = false;
  const version = typeof holders.version === "function" ? holders.version() : NaN;
  if (!(version === kept.holders)) {
    kept.holders = version;
    for (let region = 0; region < count; region += 1) {
      kept.holder[region] = ownerOf(holders.holder(region));
      kept.land[region] = ownerOf(holders.land(region));
      kept.sovereign[region] = ownerOf(holders.sovereign(region));
    }
    regionsChanged = true;
  }
  const driven = run.driven;
  if (driven !== kept.driven || driven.size !== kept.drivenSize) {
    kept.driven = driven;
    kept.drivenSize = driven.size;
    kept.said.fill(0);
    kept.saidTo.fill(0);
    for (const [region, said] of driven) {
      if (!(region >= 0 && region < count)) continue;
      kept.said[region] = said.settled ? SAID_SETTLED : SAID_GOING;
      kept.saidTo[region] = ownerOf(said.to);
    }
    regionsChanged = true;
  }
  const names = ground.ownerNames();
  const stamp = typeof run.incursionStamp === "function" ? run.incursionStamp() : 0;
  const owners = names.length;
  if (owners !== kept.owners || relations !== kept.relations || stamp !== kept.stamp) {
    // (Cleared, and each owner's row told when a rule is first asked of him: rowOf. A copy of the war trying a plan
    // asks of a few owners, of hundreds.)
    kept.rules.tables(owners, count);
    kept.rows = new Uint8Array(owners);
    kept.owners = owners;
    kept.relations = relations;
    kept.stamp = stamp;
    regionsChanged = true;
  }
  if (regionsChanged) {
    // (The tables are views of the core's memory: made again, as it may have moved.)
    const tables = kept.rules.tables(owners, count);
    tables.holder.set(kept.holder);
    tables.land.set(kept.land);
    tables.sovereign.set(kept.sovereign);
    tables.said.set(kept.said);
    tables.saidTo.set(kept.saidTo);
  }
  // (The core's ground told who holds each region in the records, as the rules were.)
  ground.syncBase();
  return kept.rules;
};
const ownerNumbers = new WeakMap();
// An owner's rows of the relations told (whom he is together with, and hostile to), if they were not yet.
const rowOf = (run, kept, owner) => {
  if (owner <= 0 || owner >= kept.owners || kept.rows[owner] === 1) return;
  kept.rows[owner] = 1;
  const names = run.ground.ownerNames();
  const { relations } = run;
  const together = kept.rules.row(0, owner, kept.owners);
  for (let other = 1; other < kept.owners; other += 1) together[other] = relations.together(names[owner], names[other]) ? 1 : 0;
  const hostile = kept.rules.row(1, owner, kept.owners);
  for (let other = 1; other < kept.owners; other += 1) hostile[other] = relations.hostile(names[owner], names[other]) ? 1 : 0;
};
const ask = (run, what, owner, region) => {
  // (His number first: one met for the first time makes the tables longer. Kept by the name as written: asked of the
  // same few names thousands of times a day.)
  let numbers = ownerNumbers.get(run.ground);
  if (!numbers) {
    numbers = new Map();
    ownerNumbers.set(run.ground, numbers);
  }
  let number = numbers.get(owner);
  if (number === undefined) {
    number = run.ground.ownerOf(owner);
    numbers.set(owner, number);
  }
  const rules = rulesOf(run);
  const kept = rulesKept.get(run);
  rowOf(run, kept, number);
  // (The rules read the row of whom the story gives a region to as well: rules.rs takeable.)
  if (kept.said[region] !== 0) rowOf(run, kept, kept.saidTo[region]);
  return rules.ask(run.ground.core(), what, number, region);
};
// What the run keeps in the core for its rules, let go (run.js release).
export const releaseRules = (run) => {
  const kept = rulesKept.get(run);
  if (!kept) return;
  rulesKept.delete(run);
  if (letRulesGo) letRulesGo.unregister(kept);
  kept.rules.free();
};

// Whether a formation's country may take ground in a region: nobody holds it, or its holder is one it is at war with,
// or it is its own side's with ground an enemy has taken of it (that is taken back). Never of a region the story has
// settled on somebody it is not with: that stands for the rest of the period. And of a region the story is handing
// from one country to another, only by those two and whoever is with either: it is theirs to fight over until its
// date, and nobody else's to take a piece of (director.js). (rules.rs takeable)
export const takeable = (run, owner, region) => ask(run, 0, owner, region);
// Whether a formation of a country that is defending or attacking takes ground back in a region: it is its own
// side's in the records and an enemy has taken ground of it, or it is its side's lawfully (its sovereign) and an
// enemy holds it in the records (an occupation). Never where the story has spoken (director.js). Its band there
// covers its side's ground and the enemy's, and takes the enemy's alone: the rest, its side's own and a third
// country's part of it, stays as it is (ground.js claim, `takes`). (rules.rs reclaimable)
export const reclaimable = (run, owner, region) => ask(run, 1, owner, region);
// Whether a region is wholly its own side's: held by it in the records, with nothing of it taken by an enemy.
// (rules.rs wholly_ours)
export const whollyOurs = (run, owner, region) => ask(run, 2, owner, region);

// Of those holding ground in a region, whether one is none of `sides` (its holder, who takes it, those it is cleared
// of) and at war with none of them: a country outside what is done with the region. Its ground there is owned, and
// stays its own whatever the sides do with the region (ground.js drop, `keep`): let go with theirs, a third country's
// settled part was its holder's again the evening the region was cleared, and its new holder's when it changed hands.
export const bystanderTo = (relations, sides) => (owner) => sides.every((side) => !side || (nameKey(owner) !== nameKey(side) && !relations.hostile(owner, side)));

// Who a region goes to when `taker` has taken it.
const captorOf = (run, taker, region) => {
  const { holders, relations } = run;
  const lawful = holders.sovereign(region);
  if (lawful && nameKey(lawful) !== nameKey(taker) && !holders.isGroup(taker) && relations.together(taker, lawful) && !relations.together(lawful, holders.holder(region))) return lawful;
  return taker;
};

// A region is handed over in the world's records. Tells the run each change as
// the game applies them (a `control` of the land, a `groupTake` or
// `groupRelease` of an area), and lets the ground its sides painted in it go:
// all of it is its new holder's. (Settled, the ground stays as the war left it,
// owned: settleRegion.)
//   how   "taken" (its taker held nearly all of it), "fell" (it was cut off and empty), "surrounded" (its
//         enemy closed a ring round it with nobody of its side in it: fillSurrounded) or "settled" (no longer
//         fought over, and the most of it another's: settleRegion)
const changeHands = (run, region, taker, by, how) => {
  const { atlas, holders, relations, ground } = run;
  const id = atlas.regions[region].id;
  const group = holders.group(region);
  const land = holders.land(region);
  const captor = captorOf(run, taker, region);
  const againstGroup = Boolean(group) && relations.hostile(taker, group);
  const againstLand = Boolean(land) && relations.hostile(taker, land);
  const flip = { day: run.day, date: run.dateOf(run.day), regionId: id, name: run.regionName(region), towns: run.townsOf(region), capital: run.capitalIn(region), by, how };
  const before = holders.holder(region);
  if (holders.isGroup(captor)) {
    // A group takes an area: never one of a group it is not at war with.
    if (group && !againstGroup) return false;
    run.flips.push({ ...flip, kind: "groupTake", from: group || land, to: captor });
    holders.setGroup(region, captor);
  } else if (againstGroup && !againstLand && land && nameKey(land) !== nameKey(captor)) {
    // From a group, on the land of a country it is not at war with: into its own force's area.
    const force = forceGroupName(captor, land);
    if (!holders.isGroup(force)) {
      holders.found(force);
      run.founded.push({ name: force, owner: captor, land });
    }
    run.flips.push({ ...flip, kind: "groupTake", from: group, to: force, owner: captor, land });
    holders.setGroup(region, force);
  } else {
    if (group && (againstGroup || !relations.together(captor, group))) {
      run.flips.push({ ...flip, kind: "groupRelease", from: group, to: captor });
      holders.setGroup(region, "");
    }
    if (nameKey(land) !== nameKey(captor)) {
      run.flips.push({ ...flip, kind: "control", from: land, to: captor });
      holders.setLand(region, captor);
    }
  }
  const after = holders.holder(region);
  if (nameKey(after) === nameKey(before)) return false;
  // (What its sides held of it goes with it; a part of a country outside it is that country's still. Settled, all of
  // it stays as the war left it.)
  if (how !== "settled") ground.drop(region, bystanderTo(relations, [before, after, taker]));
  ground.touch(region);
  // Its new holder lays its own line through it from nothing, and the lines of the one who lost it are cut.
  run.level[region] = 0;
  run.networksStale = true;
  run.cutOff.delete(region);
  run.say({ k: how, region: id, name: run.regionName(region), from: before, to: after, by: taker, towns: run.townsOf(region) });
  return true;
};

// A region no longer fought over is settled: what each holds of it is its own, as the war left it. The records
// follow whoever holds the most of it (a change of hands, "settled"), and every leaf of the ground stays as it is
// (ground.settle): the border stays where the war left it, wherever that is, and is the border of the game from then
// on, not a picture of a war.
const settleRegion = (run, region, present) => {
  const { ground, holders } = run;
  const holder = holders.holder(region);
  const first = (one, other) => other.share - one.share
    || (nameKey(one.owner) === nameKey(holder) ? -1 : nameKey(other.owner) === nameKey(holder) ? 1 : nameKey(one.owner) < nameKey(other.owner) ? -1 : 1);
  const [most] = [...present].sort(first);
  // (The ground its holder in the records holds is its own still, as it is: named so before the records change.)
  if (nameKey(most.owner) !== nameKey(holder)) {
    ground.pin(region);
    changeHands(run, region, most.owner, [], "settled");
  }
  ground.settle(region);
};

// Whether a region is joined to its holder's country: reached by its laid lines (supply.js networkOf), or joined
// to ground of its side's that is, through regions its side holds and across crossings it holds. Cut off is
// cut off from the country, not short of a line: a region just taken has none laid through it yet, and is not
// for that given back (it was, and changed hands to and fro every few days).
const JOIN_STEPS_MOST = 8;
const joinedToCountry = (run, holder, region) => {
  const { atlas, holders, relations } = run;
  const net = networkOf(run, holder);
  if (net.far[region] < Infinity) return true;
  const friend = (name) => Boolean(name) && relations.feeds(holder, name);
  const seen = new Set([region]);
  let edge = [region];
  for (let step = 0; step < JOIN_STEPS_MOST && edge.length > 0; step += 1) {
    const next = [];
    for (const from of edge) {
      for (const at of atlas.regions[from].links) {
        const link = atlas.links[at];
        const other = acrossLink(link, from);
        if (seen.has(other) || !friend(holders.holder(other)) || !crossingHeld(run, link, friend)) continue;
        if (net.far[other] < Infinity) return true;
        seen.add(other);
        next.push(other);
      }
    }
    edge = next;
  }
  return false;
};

// Whether a formation takes any ground at all: one of a troop type that takes none (its brush 0: troopTypes.js) does not.
const paints = (troop) => !((troop.brush ?? 1) <= 0);
// Whether a formation takes ground today: it is conquering, on land, not broken, has supply, and takes any.
export const takes = (troop) => !troop.gone && !troop.out && troop.region >= 0 && troop.mode === "conquer" && (troop.stock > 0 || Boolean(troop.drive)) && paints(troop);
// Whether a formation takes back ground of its side's today (reclaimable): it is defending or attacking, on land,
// not broken nor withdrawing (leaving, it takes nothing back on its way), and has supply.
export const reclaims = (troop) => !troop.gone && !troop.out && troop.region >= 0 && (troop.mode === "defend" || troop.mode === "attack") && troop.task?.kind !== "back" && (troop.stock > 0 || Boolean(troop.drive)) && paints(troop);

// The least breadth of ground that is taken at all, in kilometres.
const HOLD_LEAST_KM = 2;

// Quiet ground (ground.js): the box of the map everything within `km` of a way from one place to another lies in, and
// a little more ([west, south, east, north] in degrees), or null across the 180th meridian, where nothing is said to
// be quiet. And whether two such boxes meet.
const QUIET_SLACK = 1.1;
const boxRound = (from, to, km, measure) => {
  const west = Math.min(from[0], to[0]);
  const east = Math.max(from[0], to[0]);
  const south = Math.min(from[1], to[1]);
  const north = Math.max(from[1], to[1]);
  const far = km * QUIET_SLACK;
  if (!(east - west < 90) || !(far > 0)) return null;
  const low = offsetBy(west, south, -far, -far, measure);
  const high = offsetBy(east, north, far, far, measure);
  const lowNorth = offsetBy(west, north, -far, 0, measure);
  const highSouth = offsetBy(east, south, far, 0, measure);
  const box = [Math.min(low[0], lowNorth[0]), low[1], Math.max(high[0], highSouth[0]), high[1]];
  return box[0] >= -180 && box[2] <= 180 && box[0] <= west && box[2] >= east && box[1] <= south && box[3] >= north ? box : null;
};
const boxesMeet = (one, other) => !(one[2] < other[0] || one[0] > other[2] || one[3] < other[1] || one[1] > other[3]);
// Who is hostile to a country, asked of each name once (while the relations stand: a step of an evening).
const foesOfIn = (run) => {
  const kept = new Map();
  return (owner) => {
    const key = nameKey(owner);
    let known = kept.get(key);
    if (!known) {
      const each = new Map();
      known = (name) => {
        let hostile = each.get(name);
        if (hostile === undefined) {
          hostile = run.relations.hostile(owner, name);
          each.set(name, hostile);
        }
        return hostile;
      };
      kept.set(key, known);
    }
    return known;
  };
};
// A formation paints as so many parts of it, abreast across its front.
export const PARTS = 4;
// How far apart its parts go across its front, and how far each strays from its place there, as shares of its
// breadth; how far ahead of the formation's own place or behind it a part may be; and how far round its own way
// each paints, least and more by chance, as shares of the formation's breadth.
const PART_SPACING = 0.35;
const PART_STRAY = 0.12;
const PART_LEAD = 0.3;
const PART_REACH_LEAST = 0.5;
const PART_REACH_MORE = 0.15;
// A formation that went less than this today has not gone forward: it holds where it stands.
const MOVED_LEAST_KM = 0.5;
// A part's way through a day bends at a place every so many of the formation's breadths of it (at least once,
// at most PART_BENDS_MOST times), each bend to one side or the other by up to PART_WANDER of the breadth and
// PART_WANDER_FAR of the day's way.
const PART_BEND_EVERY = 2.5;
const PART_BENDS_MOST = 3;
const PART_WANDER = 0.25;
const PART_WANDER_FAR = 0.08;
// A formation's brush is this share of the way to the nearest of its own side's abreast of it (between TAKE_KM and
// half of it).
const BRUSH_OF_SPACING = 0.58;
// How far a part of a formation lies from its middle at most, and paints round itself, as shares of its brush: so
// far round it a formation may paint, and regions farther off are not asked about.
const PAINT_REACH_MOST = (PART_SPACING * (PARTS - 1)) / 2 + PART_STRAY + PART_LEAD + PART_REACH_LEAST + PART_REACH_MORE;

// The day's taking: every formation that is conquering paints the ground its parts walked over today, or stood on;
// and every one defending or attacking does so where it takes ground of its side's back (reclaimable).
export const claimGround = (run) => {
  const { atlas, ground, era } = run;
  const { measure } = atlas;
  const base = TAKE_KM[era];
  const contact = CONTACT_KM[era];
  const trial = run.fidelity === TRIAL_FIDELITY;
  // (The bands laid today, for the narrow ground they close round to be looked for: closeNarrow.)
  run.laidToday = [];
  ground.quietLook();
  // How broad a formation's brush is: TAKE_KM, the front a formation of its time can hold, where it is alone;
  // crowded by its own side's abreast of it, about half the way to the nearest of them across its way (so that a
  // line of them paints its whole front and no more, and two that go abreast leave no strip between them), and
  // never under half of TAKE_KM; less for a worn one. (The old engine's troops had theirs so: "a troop among
  // hundreds paints a strip and not a province".) One ahead of it or behind it on its way holds no front beside
  // it: a hundred formations sent along a way in lanes 19 km apart were crowded by those of their own lane, 8 to 10
  // km ahead or behind, painted at half of TAKE_KM, 7 km to each side, and left a strip of Mexico 5 km broad
  // between every two lanes (2026-11-27). Of a troop type, as broad as its type says against that (troop.brush:
  // troopTypes.js), crowded or not: a type twice as broad paints twice the breadth wherever it goes.
  const breadthOf = (troop, fx, fy) => {
    let nearest = Infinity;
    const reach = 2 * base / BRUSH_OF_SPACING;
    // (By the squares the run files its formations in, where it does: nearby.js.)
    const near = run.nearby ? run.nearby.near(troop.lng, troop.lat, reach) : atlas.regionsNear(troop.lng, troop.lat, reach).flatMap((region) => run.byRegion.get(region) ?? []);
    for (const other of near) {
      if (other === troop || other.gone || other.out || !run.relations.together(troop.owner, other.owner)) continue;
      const [x, y] = localKm(other.lng, other.lat, troop.lng, troop.lat, measure);
      const across = Math.abs(x * fy - y * fx);
      const along = Math.abs(x * fx + y * fy);
      if (along > across) continue;
      const km = Math.sqrt(x * x + y * y);
      if (km < nearest) nearest = km;
    }
    const brush = Math.min(base, Math.max(base * 0.5, nearest * BRUSH_OF_SPACING));
    return brush * Math.max(0.6, Math.sqrt(troop.strength / 100)) * (troop.brush ?? 1);
  };
  // From where its day began (where it came ashore, if it began the day at sea).
  const startOf = (troop) => (troop.fromRegion >= 0 ? [troop.fromLng, troop.fromLat] : [troop.lng, troop.lat]);
  // The regions round a place a formation may paint in today: those its country may take ground in, or, defending
  // or attacking, take its side's back in.
  const mayPaint = (troop, region) => (troop.mode === "conquer" ? takeable(run, troop.owner, region) : reclaimable(run, troop.owner, region));
  // A band laid for a formation along a way, so many kilometres to each side, in every region it reaches that it
  // may paint in.
  // (`inner`: a band that closes nothing round itself the formation's others do not, one of its inner parts' as it
  // goes. `side`: of an outer part's, the side of its way the formation's ground ends on, 1 to the right and -1 to
  // the left; 0 standing, all round.)
  // (Of what it covers, it takes its enemies' ground alone: an ally's, or a part a country outside the war owns, under
  // it stays theirs. ground.js claim)
  const lay = (troop, from, to, km, inner = false, side = 0, kind = "") => {
    const reach = km + kmBetween(from[0], from[1], to[0], to[1], measure);
    const regions = atlas.regionsNear(from[0], from[1], reach).filter((region) => mayPaint(troop, region) && ground.reaches(region, from, to, km));
    if (regions.length === 0) return;
    const painted = ground.claim(troop.owner, from, to, km, regions, hostileTo(troop.owner)) > 0;
    if (!inner) run.laidToday.push({ owner: troop.owner, troop, from, to, km, side, kind, painted });
  };
  // (Those that painted today, each with the way it went and the breadth it held: the lines among them are swept.)
  const painters = [];
  // What a part of a formation does on a day, by chance from the run's seed: a number from 0 to 1. (Standing, the
  // same every day: what it holds where it stands is the same ground, laid again over itself.)
  const chance = (troop, part, day, what) => drawFrom(`${run.seed}|paint|${troop.id}|${part}|${day}|${what}`);
  // (Whose ground a formation's owner takes: his enemies', one test an owner, kept as a table by the ground.)
  const hostileTo = (owner) => (typeof run.relations.hostileTo === "function" ? run.relations.hostileTo(owner) : (name) => run.relations.hostile(owner, name));
  for (const troop of run.troops) {
    const conquering = takes(troop);
    if (!conquering && !reclaims(troop)) continue;
    const start = startOf(troop);
    const here = [troop.lng, troop.lat];
    const going = troop.moved >= MOVED_LEAST_KM;
    // The way it went, and across it, in kilometres east and north: its parts are abreast across that way. Standing,
    // across the way it last went (kept with it through the run), else facing north.
    const [ex, ey] = going ? localKm(here[0], here[1], start[0], start[1], measure) : [0, 0];
    const length = Math.sqrt(ex * ex + ey * ey);
    if (length > 0) troop.facing = [ex / length, ey / length];
    const [fx, fy] = troop.facing ?? [0, 1];
    // (Nowhere near ground it may paint in: nothing to do. A troop type broader than an ordinary formation reaches
    // the farther.)
    const most = base * Math.max(1, troop.brush ?? 1) * PAINT_REACH_MOST + length;
    if (!atlas.regionsNear(here[0], here[1], most).some((region) => mayPaint(troop, region))) continue;
    const own = breadthOf(troop, fx, fy);
    const enemy = enemyNearShape(run, troop.owner, [here], own + contact);
    // (In contact it holds half way to the enemy and no more; out of contact it keeps clear of him.)
    const km = troop.fought || troop.pinned ? Math.min(own, enemy / 2) : Math.min(own, Math.max(own * 0.5, enemy - contact / 2));
    // (Locked together with the enemy at a few kilometres, it takes nothing new: a patch too small to hold is none. Of
    // a troop type narrower than an ordinary formation, a patch as much smaller is its own breadth, and is held.)
    if (km < HOLD_LEAST_KM * Math.min(1, troop.brush ?? 1)) continue;
    const painter = { troop, start, here, going, length, fx, fy, km, ways: [] };
    painters.push(painter);
    const placeOf = (place, aside, lead) => offsetBy(place[0], place[1], fy * aside + fx * lead, -fx * aside + fy * lead, measure);
    // (Where it stands and how broadly, kept with it through the run: standing so again tomorrow, it lays the same.)
    const still = going ? "" : `${Math.round(here[0] * 1e4)}|${Math.round(here[1] * 1e4)}|${Math.round(km * 10)}`;
    const again = Boolean(still) && still === troop.stood;
    // (Standing where it stood, as broadly, with nothing of the enemy's laid near it since it last laid its own, and
    // the ground under each of its parts none of the enemy's: what it holds is as it was, and laying it again would
    // change nothing. Ground let go since, a region cleared or handed over, is laid again: let go, it was never laid
    // again while the formation stood, and the formation held nothing it stood on.)
    const enemyOf = (name) => run.relations.hostile(troop.owner, name);
    const stillHeld = () => (troop.partEnds ?? []).every(([lng, lat]) => {
      const region = atlas.regionAt(lng, lat);
      return region < 0 || !mayPaint(troop, region) || !enemyOf(ground.holderAt(lng, lat, region));
    });
    if (again && !atlas.regionsNear(here[0], here[1], most).some((region) => ground.laidSince(region, troop.laidOn, enemyOf)) && stillHeld()) continue;
    troop.stood = still;
    troop.laidOn = ground.clock();
    // (A copy of the war trying a plan, worked out coarsely: one band along its way, as broad as its whole front.
    // constants.js TRIAL_FIDELITY)
    if (trial) {
      lay(troop, going ? start : here, here, km * TRIAL_FRONT_OF_BRUSH, true);
      continue;
    }
    // (Where each part ended its day, kept with the formation through the run: tomorrow it goes on from there, and
    // not from where its place across a front it has since turned would put it. Begun anew, the ends of two days
    // stood apart when it turned, and the ground between them was left a sliver of the enemy's.)
    const ends = troop.partDay === run.day - 1 && Array.isArray(troop.partEnds) ? troop.partEnds : null;
    troop.partEnds = [];
    troop.partDay = run.day;
    const ways = [];
    for (let part = 0; part < PARTS; part += 1) {
      const slot = (part - (PARTS - 1) / 2) * PART_SPACING;
      const asideOf = (day) => (slot + (chance(troop, part, day, "aside") * 2 - 1) * PART_STRAY) * km;
      if (!going) {
        // Standing: a band of no length round its own place across its front.
        const at = placeOf(here, asideOf(-1), 0);
        lay(troop, at, at, km * (PART_REACH_LEAST + PART_REACH_MORE * chance(troop, part, -1, "reach")), again);
        troop.partEnds.push(at);
        continue;
      }
      const leadOf = (day) => (chance(troop, part, day, "lead") * 2 - 1) * PART_LEAD * km;
      const from = ends?.[part] ?? placeOf(start, asideOf(run.day - 1), leadOf(run.day - 1));
      const to = placeOf(here, asideOf(run.day), leadOf(run.day));
      troop.partEnds.push(to);
      // (Going, only its outer parts paint: "fewer painters per formation" (the owner's list, 2026-12-08). Its inner
      // parts' bands lay in the middle of what the outer two all but covered; the ground between the two is held by
      // the web between them where they wander apart (webBetween), as it was between each two abreast. Where each
      // inner part is going is kept all the same: it goes on from there tomorrow, and stands there if it halts.)
      if (part > 0 && part < PARTS - 1) continue;
      const reach = km * (PART_REACH_LEAST + PART_REACH_MORE * chance(troop, part, run.day, "reach"));
      // Its way through the day is its own: it wanders to one side and the other of the straight way, the more
      // the farther it goes, bending at a place or a few (nobody marches a ruled line).
      const pieces = Math.min(PART_BENDS_MOST + 1, Math.max(2, Math.ceil(length / (PART_BEND_EVERY * km))));
      const way = [from];
      for (let piece = 1; piece <= pieces; piece += 1) {
        let next = to;
        if (piece < pieces) {
          const share = piece / pieces;
          const along = pointBetween(from[0], from[1], to[0], to[1], share, measure);
          const wander = (chance(troop, part, run.day, `bend${piece}`) * 2 - 1) * (PART_WANDER * km + PART_WANDER_FAR * length);
          next = offsetBy(along[0], along[1], fy * wander, -fx * wander, measure);
        }
        // (Of a formation going, the bands of its outer parts are the edges of what it took today: what they closed
        // round is looked for from them.)
        lay(troop, way[way.length - 1], next, reach, false, part === 0 ? -1 : 1);
        way.push(next);
      }
      ways.push({ way, reach });
    }
    // Two parts abreast that wandered so far apart that their bands no longer meet hold the ground between them
    // all the same: they are one body of men (webBetween). (Going, the two are its outer parts.)
    for (let part = 0; part + 1 < ways.length; part += 1) webBetween(troop, ways[part], ways[part + 1], lay, measure);
    painter.ways = ways;
  }
  const paint = { lay, chance, contact };
  if (trial) {
    trialLines(run, painters, paint);
    return;
  }
  sweepLines(run, painters, paint);
  bridgeGaps(run, mayPaint, paint);
};

// The lines of a copy of the war trying a plan, worked out coarsely (constants.js TRIAL_FIDELITY): two formations
// going forward abreast of each other (lineNeighbours) take one band between them, along the way half way between
// where each began the day and where each ends it, as broad as half what they stand apart and the brush of the
// nearer, and no nearer the enemy than half way to him. No parts, nothing webbed, no droplets run together.
const trialLines = (run, painters, { lay, contact }) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const reach = LINK_KM[era];
  const going = painters.filter((painter) => painter.going);
  if (going.length < 2) return;
  const sheet = sheetOf(measure);
  for (const painter of going) sheet.add({ lng: painter.here[0], lat: painter.here[1], painter });
  const near = (one) => sheet.near(one.here[0], one.here[1], reach).map((entry) => entry.painter);
  for (const { a, b, km: span } of lineNeighbours(painters, { reach, measure, near })) {
    const from = pointBetween(a.start[0], a.start[1], b.start[0], b.start[1], 0.5, measure);
    const to = pointBetween(a.here[0], a.here[1], b.here[0], b.here[1], 0.5, measure);
    const broad = span / 2 + Math.min(a.km, b.km) * 0.5;
    const km = Math.min(broad, Math.max(broad * 0.5, enemyNearShape(run, a.troop.owner, [to], broad + contact) - contact / 2));
    if (km >= HOLD_LEAST_KM) lay(a.troop, from, to, km, true);
  }
};

// Two ways laid abreast today by one body of men, as places along each ({ way: [[lng, lat]...], reach }: a
// formation's two parts side by side, or two places of a line, or a formation's outer part and the line beside
// it, or two necks side by side): where they lie so far apart that their bands may not meet, the ground between
// them is laid as well, along the way half way between them, each stretch of it as broad as half what they lie
// apart there. It reaches no farther across than they do, and leaves no sliver between them. (A way of two places
// beside one of more is read at as many places. Where they spread apart, the way between is read in pieces short
// enough that a piece as broad as they lie apart at its far end stands out round its near end by no more than a
// breadth of theirs: laid as broad as the most they lay apart anywhere, it stood out round the near ends as a disc.)
const WEB_SLACK = 0.9;
const WEB_MORE_KM = 0.05;
const WEB_PIECES_MOST = 12;
const webBetween = (troop, one, other, lay, measure) => {
  let a = one.way;
  let b = other.way;
  if (a.length !== b.length) {
    const spread = (way, count) => Array.from({ length: count }, (_, at) => pointBetween(way[0][0], way[0][1], way[1][0], way[1][1], at / (count - 1), measure));
    if (a.length === 2) a = spread(a, b.length);
    else if (b.length === 2) b = spread(b, a.length);
    else return;
  }
  const meet = (one.reach + other.reach) * WEB_SLACK;
  const apart = a.map((place, at) => kmBetween(place[0], place[1], b[at][0], b[at][1], measure));
  if (Math.max(...apart) <= meet) return;
  const least = Math.max(0.5, Math.min(one.reach, other.reach));
  for (let at = 1; at < a.length; at += 1) {
    if (Math.max(apart[at - 1], apart[at]) <= meet) continue;
    const pieces = Math.min(WEB_PIECES_MOST, Math.max(1, Math.ceil(Math.abs(apart[at] - apart[at - 1]) / least)));
    const placeOf = (way, share) => pointBetween(way[at - 1][0], way[at - 1][1], way[at][0], way[at][1], share, measure);
    let near = [placeOf(a, 0), placeOf(b, 0)];
    for (let piece = 1; piece <= pieces; piece += 1) {
      const far = [placeOf(a, piece / pieces), placeOf(b, piece / pieces)];
      const broad = Math.max(kmBetween(near[0][0], near[0][1], near[1][0], near[1][1], measure), kmBetween(far[0][0], far[0][1], far[1][0], far[1][1], measure));
      if (broad > meet) {
        const from = pointBetween(near[0][0], near[0][1], near[1][0], near[1][1], 0.5, measure);
        const to = pointBetween(far[0][0], far[0][1], far[1][0], far[1][1], 0.5, measure);
        lay(troop, from, to, broad / 2 + WEB_MORE_KM, false, 0, "web");
      }
      near = far;
    }
  }
};

// A line is not two formations and the enemy's ground between them. "with the
// next formation of its line the whole ground the line between them passed
// over" was how a line took ground until the troops came to paint it
// (32f557bbe): the straight-sided shapes swept between linked formations went
// with the stamped discs, and the brush by spacing was to make a line paint its
// whole front. It does only where its formations stand within two brushes of
// one another (LINE_GAP): an advance of formations further apart than that, each
// on its own arrow, took a finger of ground each, with strips of the enemy's
// between them as wide as the gap less two brushes, open at their far ends, and
// nothing ever closed them. "the US's taken ground in Mexico comes out as
// separate long fingers" (the owner, 2026-11-28).
//
// So two formations that go forward abreast of one another are a line again,
// by the line's own rule (lines.js, constants.js LINK_KM: "the ground between
// them is theirs to hold or to take"):
//
//   neighbours   each formation painting today, going forward, is linked to
//                the nearest of its own country's painting formations to each
//                side of it, within LINK_KM: abreast of it (farther across the
//                way they go than along it: one behind or ahead of it is a
//                column, not a line) and going the same way (within
//                LINE_SAME_WAY of each other). Whatever order sent them, or
//                none, for the player and every staff alike
//   broken       a link is made each day from where they are: two that drift
//                farther apart than LINK_KM, or turn apart, or one of which
//                stops, holds a fight or breaks, are no line that day
//   the ground   the line between them is men too, and paints as a
//                formation's parts do: parts strung along it LINE_PART_SPACING
//                of the breadth apart, each along the way its place on the
//                line went today (on from the line's front of yesterday, where
//                it was a line then, to where it ends today), a little ahead
//                or behind by chance, each as
//                broad as the formation nearer it paints, and each no nearer
//                the enemy than half way to him. So the front between them
//                is as ragged as theirs, and nothing straight is drawn
//
// Each part is its nearer formation's, and takes only where that formation may.
const LINE_PART_SPACING = 0.6;
const LINE_SAME_WAY = 0.7;
// How much farther than a line's places reach the enemy is looked for round its middle, as a share and in kilometres
// (the line's places lie on the way between its two, measured another way).
const FOES_SLACK = 0.02;
const FOES_SLACK_KM = 2;
// The links of the day's line among formations painting today (lineNeighbours): [{ a, b, km }], a before b by id,
// in the order of their ids. Each painter { troop, start, here, fx, fy, going } (where its day began and where it
// ends it, the way it went, and whether it went forward); `near(painter)` gives those to look among (all, unasked).
export const lineNeighbours = (painters, { reach, measure, near = null }) => {
  const going = painters.filter((painter) => painter.going && !painter.troop.fought && !painter.troop.pinned);
  const pairs = new Map();
  for (const one of going) {
    const sides = [null, null];
    for (const other of near ? near(one) : going) {
      if (other === one || !other.going || other.troop.fought || other.troop.pinned || other.troop.key !== one.troop.key) continue;
      if (one.fx * other.fx + one.fy * other.fy < LINE_SAME_WAY) continue;
      const [x, y] = localKm(other.here[0], other.here[1], one.here[0], one.here[1], measure);
      const km = Math.sqrt(x * x + y * y);
      if (km > reach || km < 1e-6) continue;
      // (Across and along the way the two go together.)
      let ax = one.fx + other.fx;
      let ay = one.fy + other.fy;
      const norm = Math.sqrt(ax * ax + ay * ay) || 1;
      ax /= norm;
      ay /= norm;
      const along = x * ax + y * ay;
      const across = x * ay - y * ax;
      if (Math.abs(along) > Math.abs(across)) continue;
      // (Abreast where the day began too, on the same side: two that crossed each other's way swept nothing between.)
      const [sx, sy] = localKm(other.start[0], other.start[1], one.start[0], one.start[1], measure);
      const acrossBefore = sx * ay - sy * ax;
      if (acrossBefore * across <= 0 || Math.sqrt(sx * sx + sy * sy) > reach) continue;
      const side = across > 0 ? 1 : 0;
      if (!sides[side] || km < sides[side].km || (km === sides[side].km && other.troop.id < sides[side].other.troop.id)) sides[side] = { other, km };
    }
    for (const found of sides) {
      if (!found) continue;
      const [a, b] = one.troop.id < found.other.troop.id ? [one, found.other] : [found.other, one];
      pairs.set(`${a.troop.id}|${b.troop.id}`, { a, b, km: found.km });
    }
  }
  return [...pairs.keys()].sort().map((key) => pairs.get(key));
};
const sweepLines = (run, painters, { lay, chance }) => {
  const { atlas, era } = run;
  const { measure } = atlas;
  const reach = LINK_KM[era];
  // (Filed by the squares of the map they stand in, nearby.js: each looks for its neighbours among those within a
  // line's reach of it, and not among every painter of every region near it, hundreds of them where a country's
  // whole army goes forward.)
  const sheet = sheetOf(measure);
  let filed = 0;
  for (const painter of painters) {
    if (!painter.going) continue;
    sheet.add({ lng: painter.here[0], lat: painter.here[1], painter });
    filed += 1;
  }
  if (filed === 0) return;
  const near = (one) => sheet.near(one.here[0], one.here[1], reach).map((entry) => entry.painter);
  const links = lineNeighbours(painters, { reach, measure, near });
  const enemyKm = (owner, place, km, among) => enemyNearShape(run, owner, [place], km, among);
  if (!run.lineEnds) run.lineEnds = new Map();
  // (Of a formation's outer parts, the one on the side of a place: the line beside it is webbed to that one.)
  const outerToward = (painter, place) => {
    const { ways } = painter;
    if (ways.length === 0) return null;
    const ends = [ways[0], ways[ways.length - 1]];
    const off = (entry) => kmBetween(entry.way[entry.way.length - 1][0], entry.way[entry.way.length - 1][1], place[0], place[1], measure);
    return { ...(off(ends[0]) <= off(ends[1]) ? ends[0] : ends[1]), troop: painter.troop };
  };
  for (const { a, b, km: span } of links) {
    const key = `${a.troop.id}|${b.troop.id}`;
    const least = Math.min(a.km, b.km);
    const count = Math.ceil(span / (LINE_PART_SPACING * least));
    // (The line's places in order from the one to the other, each { way, reach, troop }, or null where it did not
    // close: webbed to each other and to the two at its ends.)
    const laid = [];
    // (Where the line ended yesterday, from the one to the other, if it was a line then: it goes on from there today,
    // each of its places from the point of yesterday's front at its share. Begun anew from between the two, a hair of
    // the enemy's ground was left between yesterday's front and today's where the two did not meet exactly.)
    const kept = run.lineEnds.get(key);
    const before = kept && kept.day === run.day - 1 ? kept.front : null;
    const front = [a.here];
    // (The enemy's formations within reach of any place of the line, found once for it: each of its places looks among
    // them, and not among every formation filed near it, its own side's hundreds with them, where a country's whole
    // army goes forward.)
    let among = null;
    if (run.nearby) {
      const middle = pointBetween(a.here[0], a.here[1], b.here[0], b.here[1], 0.5, measure);
      const within = (span / 2 + 2 * Math.max(a.km, b.km)) * (1 + FOES_SLACK) + FOES_SLACK_KM;
      // (The two are of one country: lineNeighbours. Its enemies alone are asked after: nearby.js foesNear.)
      among = foesNear(run, a.troop.owner, middle[0], middle[1], within).filter((other) => !other.gone && !other.out && (run.relations.hostile(a.troop.owner, other.owner) || run.relations.hostile(b.troop.owner, other.owner)));
    }
    const fromBefore = (share) => {
      const place = share * (before.length - 1);
      const low = Math.floor(place);
      const high = Math.min(before.length - 1, low + 1);
      return pointBetween(before[low][0], before[low][1], before[high][0], before[high][1], place - low, measure);
    };
    for (let at = 1; at < count; at += 1) {
      const share = at / count;
      const nearer = share <= 0.5 ? a : b;
      const breadth = a.km + (b.km - a.km) * share;
      const from = pointBetween(a.start[0], a.start[1], b.start[0], b.start[1], share, measure);
      const to = pointBetween(a.here[0], a.here[1], b.here[0], b.here[1], share, measure);
      // (No nearer the enemy than half way to him: with one of his on the line, it does not close there.)
      const enemy = enemyKm(nearer.troop.owner, to, 2 * breadth, among);
      const km = Math.min(breadth, enemy / 2);
      if (km < HOLD_LEAST_KM) {
        front.push(to);
        laid.push(null);
        continue;
      }
      const [ex, ey] = localKm(to[0], to[1], from[0], from[1], measure);
      const length = Math.sqrt(ex * ex + ey * ey) || 1;
      const ux = ex / length;
      const uy = ey / length;
      const tag = `line|${a.troop.id}|${b.troop.id}|${at}`;
      const draw = (what) => chance(a.troop, tag, run.day, what);
      // Its way begins on yesterday's front at its share, where the two were a line yesterday (else a little behind
      // where the line began the day, over what they took before), and ends a little ahead of where it ends it or
      // behind.
      const back = draw("back") * PART_LEAD * km;
      const lead = (draw("lead") * 2 - 1) * PART_LEAD * km;
      const start = before ? fromBefore(share) : offsetBy(from[0], from[1], -ux * back, -uy * back, measure);
      const end = offsetBy(to[0], to[1], ux * lead, uy * lead, measure);
      const reach = km * (PART_REACH_LEAST + PART_REACH_MORE * draw("reach"));
      // (What the line shut in behind it and ahead of it is looked for round it, as round any band: closeNarrow.)
      lay(nearer.troop, start, end, reach, false, 0, "line");
      laid.push({ way: [start, end], reach, troop: nearer.troop });
      front.push(end);
    }
    front.push(b.here);
    run.lineEnds.set(key, { day: run.day, front });
    const ends = [outerToward(a, b.here), ...laid, outerToward(b, a.here)];
    for (let at = 0; at + 1 < ends.length; at += 1) {
      const one = ends[at];
      const other = ends[at + 1];
      if (!one || !other) continue;
      webBetween(one.troop, one, other, lay, measure);
    }
  }
};

// "for the disconnected lines in advancing troops make it so like 2 droplets of
// water, when they get close they bridge the gap to each other" (the owner,
// 2026-11-28). Ground a side took is not a set of strokes each by itself: where
// what it took today comes within BRIDGE_OF_TAKE of TAKE_KM (the front one
// formation holds, a brush to each side of it) of more of its side's ground,
// across a gap of the enemy's, the gap is bridged: a neck of ground across it,
// and the two run together into one body as they close.
//
//   looked for   from the outer edges of what each formation took today (and all
//                round where one stands), as narrow ground is (closeNarrow):
//                straight out from the edge, over its side's ground if the edge
//                lies under more of it, across the enemy's, to its side's ground
//                beyond
//   the neck     a band across the gap from its side's ground to its side's
//                ground, at every place it is looked for along the edge, as
//                broad as the looks are apart and more the narrower the gap.
//                So a neck is first drawn where two pieces come within reach of
//                each other, at their nearest, and grows broader day by day as
//                more of their edges come within reach and the gap narrows,
//                until there is no gap
//   never        across the sea, a country outside the war or ground its side
//                may not take there (the formation's own rule: conquering,
//                the enemy's; defending or attacking, its side's own taken back);
//                nor where one of the enemy's formations or lines stands within
//                half his contact of the neck: he holds it
//
// The bridge is its taker's who looked.
const BRIDGE_OF_TAKE = 2;
const bridgeGaps = (run, mayPaint, { lay, contact }) => {
  const { atlas, ground, relations, holders, era } = run;
  const { measure } = atlas;
  const base = TAKE_KM[era];
  const bridge = BRIDGE_OF_TAKE * base;
  const step = base * NARROW_OF_TAKE;
  const most = Math.ceil((bridge + base) / step);
  const looks = [];
  // (Looks along one edge, in turn: two beside each other that both bridge are webbed, below.)
  let edge = 0;
  for (const { troop, from, to, km, side, kind } of run.laidToday ?? []) {
    // (A line's places lie between two formations of it: its edges are theirs. A neck is not looked out from.)
    if (kind) continue;
    if (!side) {
      edge += 1;
      for (const [dx, dy] of AROUND) looks.push({ troop, edge, at: offsetBy(from[0], from[1], dx * km, dy * km, measure), dx, dy });
      continue;
    }
    const [ex, ey] = localKm(to[0], to[1], from[0], from[1], measure);
    const length = Math.sqrt(ex * ex + ey * ey) || 1;
    const ax = (side * ey) / length;
    const ay = (-side * ex) / length;
    const pieces = Math.ceil(length / (2 * step));
    edge += 1;
    for (let piece = 0; piece <= pieces; piece += 1) {
      const along = pointBetween(from[0], from[1], to[0], to[1], piece / pieces, measure);
      looks.push({ troop, edge, at: offsetBy(along[0], along[1], ax * km, ay * km, measure), dx: ax, dy: ay });
    }
    for (const [ahead, aside] of [[1, 0], [0.71, 0.71]]) {
      const dx = (ahead * ex) / length + aside * ax;
      const dy = (ahead * ey) / length + aside * ay;
      looks.push({ troop, edge, at: offsetBy(to[0], to[1], dx * km, dy * km, measure), dx, dy });
    }
  }
  let before = null;
  for (const { troop, edge: along, at, dx, dy } of looks) {
    const last = before;
    before = null;
    const ours = (name) => Boolean(name) && relations.together(troop.owner, name);
    // Out from the edge a step at a time: over its side's ground, then across the enemy's, to its side's beyond.
    let opened = -1;
    let closed = -1;
    for (let turn = 1; turn <= most; turn += 1) {
      const place = offsetBy(at[0], at[1], dx * step * turn, dy * step * turn, measure);
      const region = atlas.regionAt(place[0], place[1]);
      if (region < 0) break;
      const holder = ground.holderAt(place[0], place[1], region);
      if (ours(holder)) {
        if (opened < 0) continue;
        // (Across to ground its side took, not to its own country: a strip between an advance and its own border is
        // the enemy's until it is cut off, and a droplet runs together with another, not with the sea it fell from.)
        if (ground.has(region) && !relations.together(holders.holder(region), holder)) closed = turn;
        break;
      }
      if (!holder || !relations.hostile(troop.owner, holder) || !mayPaint(troop, region)) break;
      if (opened < 0) opened = turn;
      if ((turn - opened + 1) * step > bridge) break;
    }
    if (closed < 0) continue;
    const gap = (closed - opened) * step;
    const breadth = step * (1 + (bridge - gap) / bridge);
    const one = offsetBy(at[0], at[1], dx * step * (opened - 1), dy * step * (opened - 1), measure);
    const other = offsetBy(at[0], at[1], dx * step * closed, dy * step * closed, measure);
    if (enemyNearShape(run, troop.owner, [one, other], breadth + contact / 2) < Infinity) continue;
    // (What it shut in to either side of it is looked for round it: closeNarrow.)
    lay(troop, one, other, breadth, false, 0, "neck");
    // Two necks beside each other on one edge, across one gap (their far ends no farther apart than their near ends
    // and two steps more), are one: the ways out from a bent edge part, and what lay between them far out was left a
    // sliver (webBetween). Two that crossed to ground far apart are two necks, and nothing between them is taken.
    before = { way: [one, other], reach: breadth, edge: along };
    if (last && last.edge === along && kmBetween(last.way[1][0], last.way[1][1], other[0], other[1], measure) <= kmBetween(last.way[0][0], last.way[0][1], one[0], one[1], measure) + 2 * step) webBetween(troop, last, before, lay, measure);
  }
};

// Samples of a region this many of their own spacings apart are one piece of ground.
const PIECE_NEAR = 1.8;
// A crossing counts for a piece of ground when it is no farther from it than this (and no nearer than the spacing asks).
const CROSSING_NEAR_KM = 30;
// Ground of one side joined over more than this many pieces and regions is no pocket: it is a country.
const SURROUNDED_MOST = 40;

// Rings all but closed: "if you surround an area and there are no enemy troops in it it just fills it in" (the owner).
// Ground of the enemy's beside what was taken today that a formation's brush, going through, would take from side to
// side wherever it leads out (ground.js roomsClosed: narrower than TAKE_KM between the ground taken round it and the
// enemy's own, the sea, or a country nobody may cross), so that it is cut off from the country behind it, falls to the
// one whose taking closed it, flooded through its holder's ground, where nobody of its holder's side stands in it and
// it does not hold his seat. A way out as broad as a brush, or broader, leaves it open.
// (A room is at least this many times the square of a brush's breadth: a disc two brushes across.)
const ROOM_LEAST = 3.14;
// ...and at most this many: what is bigger and surrounded whole is fillSurrounded's (a ring all but closed is looked for
// no farther than that from the ground taken today).
const ROOM_MOST = 15;
const closeRings = (run) => {
  const { atlas, ground, relations, holders, era } = run;
  const sides = {
    together: (one, other) => relations.together(one, other),
    hostile: (one, other) => relations.hostile(one, other),
    lets: (holder, other) => relations.feeds(holder, other),
  };
  for (const room of ground.roomsClosed(sides, TAKE_KM[era], ROOM_MOST * TAKE_KM[era] * TAKE_KM[era])) {
    // (Ground no broader than a few brushes is narrow ground, not a room: closeNarrow's.)
    if (room.km2 < ROOM_LEAST * TAKE_KM[era] * TAKE_KM[era]) continue;
    const inRoom = new Set(room.leaves);
    if (run.troops.some((troop) => !troop.gone && !troop.out && troop.region >= 0 && relations.together(troop.owner, room.holder) && inRoom.has(ground.leafAt(troop.lng, troop.lat)))) continue;
    // Not its country itself: ground that holds its seat, or, with none known, the most of its land (fillSurrounded).
    // (A seat it has lost is no seat: then what it holds most of is.)
    const known = run.capitalRegionOf(room.holder);
    const town = known >= 0 ? run.townsIn(known).find((entry) => entry.capital) ?? null : null;
    const seated = known >= 0 && relations.together(holders.holder(known), room.holder) && (!town || relations.together(ground.holderAt(town.lng, town.lat, known), room.holder));
    if (seated && (town ? inRoom.has(ground.leafAt(town.lng, town.lat)) : room.leaves.some((n) => ground.leafRegion(n) === known))) continue;
    if (!seated) {
      const ours = (name) => Boolean(name) && relations.together(name, room.holder);
      let all = 0;
      for (let other = 0; other < atlas.regions.length; other += 1) all += atlas.regions[other].areaKm2 * (ground.has(other) ? ground.shareOf(other, ours) : ours(holders.holder(other)) ? 1 : 0);
      if (room.km2 >= 0.5 * all) continue;
    }
    // Its own land given back needs nobody to march for it; anything else needs one of his conquering near it.
    const homecoming = room.leaves.every((n) => relations.together(room.to, holders.sovereign(ground.leafRegion(n))));
    const reach = LINK_KM[era] + TAKE_KM[era];
    const [west, south, east, north] = room.box;
    const near = (troop) => {
      const lng = west + homeLng(troop.lng - west);
      return kmBetween(troop.lng, troop.lat, Math.min(east, Math.max(west, lng)), Math.min(north, Math.max(south, troop.lat)), atlas.measure) <= reach;
    };
    if (!homecoming && !run.troops.some((troop) => !troop.gone && !troop.out && troop.mode === "conquer" && relations.together(troop.owner, room.to) && near(troop))) continue;
    // (Of the regions the story has said who they go to, only what goes to him.)
    const may = (region) => takeable(run, room.to, region) && !(run.driven.get(region) && !relations.together(room.to, run.driven.get(region).to));
    const made = ground.fillRoom(room.to, room.leaves, may, (name) => Boolean(name) && relations.together(name, room.holder));
    if (!made) continue;
    const ids = made.regions.map((region) => atlas.regions[region].id);
    if (run.drawFills) for (const region of made.regions) run.fillsMade.push({ pocket: run.filled.length, region: atlas.regions[region].id, cells: made.cells.get(region) });
    run.filled.push({ at: run.dateOf(run.day), from: room.holder, to: room.to, regions: ids, whole: [] });
    const first = atlas.regions[made.regions[0]];
    run.say({ k: "pocket", region: first.id, name: run.regionName(first.index), from: room.holder, to: room.to, regions: ids });
  }
};

// Ground surrounded. "make it so if you surround an area and there are no
// enemy troops in it it just fills it in with a nice animation in conqour
// mode" (the owner, 2026-11-15). Ground of one side, of any size and in as
// many regions as it runs over, that its enemy holds all round (his ground,
// painted or his own land, and the coast), with nobody of its own side's
// standing on it, falls to the enemy round it, at once:
//
//   the ground   what one side holds, joined: the parts of a region's ground
//                (the places it is measured at, beside one another) and the
//                regions nobody has taken any of, joined across a border at
//                a crossing its side holds on both sides
//   surrounded   everything round it is its enemy's, or the sea, or a
//                country outside the war (a wall like the sea, unless it
//                lets the ground's side through). Where it runs on past
//                SURROUNDED_MOST pieces and regions it is not surrounded,
//                and its side's seat (the part of the region its capital
//                stands on; with none known, the most of what it holds) is
//                never a pocket: that is the country itself
//   empty        no formation of its side stands on it: one that does is a
//                pocket to be fought for, and holds it
//   in conquer   the enemy round it has formations conquering near it: what
//   mode         surrounds it is an advance, not a line standing still. (Ground
//                that was the enemy's own, taken from him and left with
//                nobody on it, goes back to him whatever his troops are doing)
//
// It falls to the enemy that holds the most of what lies round it. A region
// that was wholly within it is his in the records that day; of a region it
// was a part of, what it held there falls as one fill (ground.js): the places
// it held, and the ground between them as far as the strokes round it, leaf by
// leaf of the ground tree. No shape is made up for it ("why is it using
// circles like that at all", the owner, 2026-11-15): where the run is to be
// drawn the leaves it took are handed out (fillsMade). The whole of it is noted in
// run.filled as one, for the map to show its border closing in
// (Game/Map/forcesFillShapes.js, ForcesLayers.jsx).
//
// Ground narrower than the places a region is measured at lie apart (a strip
// between two lanes of an advance a few kilometres broad, a corner left at a
// border) is not seen rightly by that reading: two of the enemy's places on
// either side of a band are beside one another, a strip may hold none of them,
// and a formation standing on it may be nearer a place across the band. So what
// this reading finds in regions with ground taken in them is read again on the
// ground itself (narrowReader, below), and that reading decides it.
//   painted   the regions that had ground taken in them as the evening began (some may have been handed over since)
//   narrow    the evening's narrowReader
// A square of a region's places by its column and row, as one number (each well within SQUARE_SPAN of the region's
// first place: a region is never a million of its spacings across).
const SQUARE_SPAN = 1 << 22;
const squareKey = (column, row) => (column + SQUARE_SPAN / 2) * SQUARE_SPAN + (row + SQUARE_SPAN / 2);
const fillSurrounded = (run, painted = [], narrow = null) => {
  const { atlas, ground, relations, holders, era } = run;
  const { measure } = atlas;
  // Where it is looked for: round the formations that are conquering, and in every region with ground taken in it.
  const reach = 2 * LINK_KM[era];
  const looked = new Set(ground.regions());
  const conquering = [];
  for (const troop of run.troops) {
    if (troop.gone || troop.out || troop.region < 0 || troop.mode !== "conquer") continue;
    conquering.push(troop);
    for (const region of atlas.regionsNear(troop.lng, troop.lat, reach)) looked.add(region);
  }
  if (looked.size === 0) return;

  // Each region looked at as its pieces: [{ region, holder, key, members, at }], with which piece each place is in.
  const piecesOf = new Map();
  const readRegion = (region) => {
    if (piecesOf.has(region)) return piecesOf.get(region);
    const record = atlas.regions[region];
    let read;
    if (!ground.has(region)) {
      const holder = holders.holder(region);
      read = { whole: true, nodes: [{ region, holder, key: nameKey(holder), members: null, index: 0 }], piece: null, places: null, spacing: 0 };
    } else {
      const places = samplesOf(atlas, region);
      const count = places.length / 2;
      const spacing = Math.sqrt(record.areaKm2 / Math.max(1, count));
      if (!record.beside) {
        const near = PIECE_NEAR * spacing;
        record.beside = Array.from({ length: count }, () => []);
        for (let one = 0; one < count; one += 1) {
          for (let other = one + 1; other < count; other += 1) {
            const [x, y] = localKm(places[other * 2], places[other * 2 + 1], places[one * 2], places[one * 2 + 1], measure);
            if (x * x + y * y > near * near) continue;
            record.beside[one].push(other);
            record.beside[other].push(one);
          }
        }
      }
      const names = ground.namesOf(region) ?? [];
      const base = holders.holder(region);
      const nameAt = (at) => names[at] ?? base;
      const piece = new Int32Array(count).fill(-1);
      const nodes = [];
      for (let at = 0; at < count; at += 1) {
        if (piece[at] >= 0) continue;
        const key = nameKey(nameAt(at));
        const members = [at];
        piece[at] = nodes.length;
        for (let turn = 0; turn < members.length; turn += 1) {
          for (const next of record.beside[members[turn]]) {
            if (piece[next] >= 0 || nameKey(nameAt(next)) !== key) continue;
            piece[next] = nodes.length;
            members.push(next);
          }
        }
        nodes.push({ region, holder: nameAt(at), key, members, index: nodes.length });
      }
      // (Its places filed by squares a spacing across, so that the nearest to a place is looked for only round it.)
      const { kx, ky } = record;
      const origin = [places[0], places[1]];
      const filed = new Map();
      for (let at = 0; at < count; at += 1) {
        const key = squareKey(Math.floor(((places[at * 2] - origin[0]) * kx) / spacing), Math.floor(((places[at * 2 + 1] - origin[1]) * ky) / spacing));
        const bucket = filed.get(key);
        if (bucket) bucket.push(at);
        else filed.set(key, [at]);
      }
      read = { whole: false, nodes, piece, places, spacing, origin, filed };
    }
    piecesOf.set(region, read);
    return read;
  };
  // The piece of a region a place is in (the nearest of its measured places, near enough), or null.
  const nodeAt = (region, lng, lat) => {
    const read = readRegion(region);
    if (read.whole) return read.nodes[0];
    const { kx, ky } = atlas.regions[region];
    const near = Math.max(PIECE_NEAR * read.spacing, CROSSING_NEAR_KM);
    const cx = Math.floor(((lng - read.origin[0]) * kx) / read.spacing);
    const cy = Math.floor(((lat - read.origin[1]) * ky) / read.spacing);
    const steps = Math.ceil(near / read.spacing) + 1;
    let best = -1;
    let least = near * near;
    for (let dx = -steps; dx <= steps; dx += 1) {
      for (let dy = -steps; dy <= steps; dy += 1) {
        for (const at of read.filed.get(squareKey(cx + dx, cy + dy)) ?? []) {
          const x = (read.places[at * 2] - lng) * kx;
          const y = (read.places[at * 2 + 1] - lat) * ky;
          const far = x * x + y * y;
          if (far < least || (far === least && at < best)) {
            least = far;
            best = at;
          }
        }
      }
    }
    return best >= 0 ? read.nodes[read.piece[best]] : null;
  };
  // Each border of a region, crossing by crossing: the piece of it on this side and what lies across, worked out
  // once a day.
  const crossingsOf = (region) => {
    const read = readRegion(region);
    if (read.crossings) return read.crossings;
    read.crossings = [];
    for (const index of atlas.regions[region].links) {
      const link = atlas.links[index];
      const other = acrossLink(link, region);
      const places = link.kind === "land" && Array.isArray(link.places) && link.places.length > 0 ? link.places : [linkPlace(link, region)];
      for (const place of places) {
        const across = link.kind === "land" ? place : linkPlace(link, other);
        read.crossings.push({ mine: nodeAt(region, place[0], place[1]), other, across });
      }
    }
    return read.crossings;
  };
  // The places a region is measured at that lie near its outline, each with the place just across the outline
  // from it ([lng, lat]), the rest null. Worked out once a map (kept with the region).
  const edgesOf = (region, places, spacing) => {
    const record = atlas.regions[region];
    if (record.edges) return record.edges;
    const { kx, ky } = record;
    const near = PIECE_NEAR * spacing * 0.75;
    const count = places.length / 2;
    const edges = new Array(count).fill(null);
    // (A long outline is looked at a few hundred points of it at a time: the places are kilometres apart.)
    const outline = [];
    for (const shape of record.shapes) {
      for (const { xs, ys } of shape.rings) {
        const stride = Math.max(1, Math.ceil(xs.length / 400));
        const ring = [];
        for (let at = 0; at < xs.length; at += stride) ring.push([xs[at], ys[at]]);
        outline.push(ring);
      }
    }
    for (let at = 0; at < count; at += 1) {
      const px = places[at * 2];
      const py = places[at * 2 + 1];
      let least = near * near;
      let best = null;
      for (const ring of outline) {
        for (let point = 0; point < ring.length; point += 1) {
          const [ax, ay] = ring[point];
          const [bx, by] = ring[(point + 1) % ring.length];
          const ex = (bx - ax) * kx;
          const ey = (by - ay) * ky;
          const length = ex * ex + ey * ey;
          let share = length > 0 ? ((px - ax) * kx * ex + (py - ay) * ky * ey) / length : 0;
          share = share < 0 ? 0 : share > 1 ? 1 : share;
          const qx = ax + (bx - ax) * share;
          const qy = ay + (by - ay) * share;
          const dx = (qx - px) * kx;
          const dy = (qy - py) * ky;
          if (dx * dx + dy * dy < least) {
            least = dx * dx + dy * dy;
            best = [qx, qy, dx, dy];
          }
        }
      }
      if (!best) continue;
      // A kilometre past the outline, the way from the place to it.
      const [qx, qy, dx, dy] = best;
      const far = Math.sqrt(dx * dx + dy * dy) || 1;
      const lng = qx + dx / far / kx;
      const lat = qy + dy / far / ky;
      // (And the region across there, which the map never changes.)
      edges[at] = [lng, lat, atlas.regionAt(lng, lat)];
    }
    record.edges = edges;
    return edges;
  };
  // What lies beside a piece: the other pieces of its region next to it, and across each border at the crossings
  // it holds, the piece there. Each as { node } within the regions looked at, or { holder } beyond them.
  const besideKept = new Map();
  const besideOf = (node) => {
    const keptKey = `${node.region}|${node.index}`;
    if (besideKept.has(keptKey)) return besideKept.get(keptKey);
    const found = [];
    besideKept.set(keptKey, found);
    const read = readRegion(node.region);
    if (!read.whole) {
      const record = atlas.regions[node.region];
      const seen = new Set([node.index]);
      for (const at of node.members) {
        for (const next of record.beside[at]) {
          const other = read.piece[next];
          if (seen.has(other)) continue;
          seen.add(other);
          found.push({ node: read.nodes[other] });
        }
      }
    }
    const acrossAt = (other, place) => {
      if (looked.has(other)) {
        const there = nodeAt(other, place[0], place[1]);
        if (there) found.push({ node: there });
      } else found.push({ holder: ground.holderAt(place[0], place[1], other) });
    };
    for (const { mine, other, across } of crossingsOf(node.region)) if (mine === node) acrossAt(other, across);
    // And all along the border, not at its crossings alone: from each of its places near the region's outline,
    // what lies just across it there (the sea, where nothing does)...
    if (!read.whole) {
      const edges = edgesOf(node.region, read.places, read.spacing);
      for (const at of node.members) {
        const edge = edges[at];
        if (!edge) continue;
        const other = edge[2];
        if (other >= 0 && other !== node.region) acrossAt(other, edge);
      }
    } else {
      // ...and for a region nobody has taken any of, the pieces of the regions round it that lie along its border.
      for (const index of atlas.regions[node.region].links) {
        const other = acrossLink(atlas.links[index], node.region);
        if (!looked.has(other) || !ground.has(other)) continue;
        const there = readRegion(other);
        const edges = edgesOf(other, there.places, there.spacing);
        const seen = new Set();
        for (let at = 0; at < edges.length; at += 1) {
          if (edges[at]?.[2] !== node.region || seen.has(there.piece[at])) continue;
          seen.add(there.piece[at]);
          found.push({ node: there.nodes[there.piece[at]] });
        }
      }
    }
    return found;
  };
  const standing = (node) => (run.byRegion.get(node.region) ?? []).filter((troop) => !troop.gone && relations.together(troop.owner, node.holder)
    && (node.members === null || nodeAt(node.region, troop.lng, troop.lat) === node));

  const done = new Set();
  const nodeKey = (node) => `${node.region}|${node.index}`;
  // (A ring is closed by troops painting: it is looked for from the regions with ground taken in them and those
  // beside them, and goes on into whatever it holds.)
  const starts = new Set();
  for (const region of new Set([...ground.regions(), ...painted])) {
    if (!looked.has(region)) continue;
    starts.add(region);
    for (const index of atlas.regions[region].links) {
      const other = acrossLink(atlas.links[index], region);
      if (looked.has(other)) starts.add(other);
    }
  }
  for (const region of [...starts].sort((a, b) => a - b)) {
    for (const start of readRegion(region).nodes) {
      if (done.has(nodeKey(start)) || !start.holder || !relations.fights(start.holder)) continue;
      // The ground of its side joined to it, and who holds what lies round it.
      const area = [start];
      const inArea = new Set([nodeKey(start)]);
      const round = new Map();
      let open = false;
      let held = false;
      for (let turn = 0; turn < area.length && !open; turn += 1) {
        const node = area[turn];
        done.add(nodeKey(node));
        if (standing(node).length > 0) held = true;
        for (const next of besideOf(node)) {
          const holder = next.node ? next.node.holder : next.holder;
          if (next.node && relations.together(holder, start.holder)) {
            const key = nodeKey(next.node);
            if (inArea.has(key)) continue;
            inArea.add(key);
            area.push(next.node);
            if (area.length > SURROUNDED_MOST) open = true;
            continue;
          }
          // A country outside the war is a wall like the sea, unless it lets the ground's side through.
          if (!holder || !relations.hostile(holder, start.holder)) {
            if (holder && relations.feeds(start.holder, holder)) {
              open = true;
              break;
            }
            continue;
          }
          const entry = round.get(nameKey(holder)) ?? { owner: holder, count: 0 };
          entry.count += 1;
          round.set(nameKey(holder), entry);
        }
      }
      for (const node of area) done.add(nodeKey(node));
      if (open || round.size === 0) continue;
      // Ground all in regions with ground taken in them is read again on the ground itself (narrowReader), which
      // sees what lies between these places: whether it is joined to ground beyond, who stands on it, and its
      // outline. What that reading settles stands; only ground too large for it is judged here.
      if (narrow && area.every((node) => node.members !== null)) {
        const places = [];
        for (const node of area) {
          const read = readRegion(node.region);
          for (const at of node.members) places.push([read.places[at * 2], read.places[at * 2 + 1]]);
        }
        if (narrow.decide(start.holder, places) !== "") continue;
      }
      if (held) continue;
      // Not its country itself: ground that holds its seat (the part of the region its capital stands on), or,
      // with no seat known, the most of its land. A pocket is ground cut off from the country, and the country
      // is fought for region by region (settleGround).
      // (A seat it has lost is no seat: then what it holds most of is. Lost in the records, or on the ground: the
      // enemy holds the ground its capital stands on, though the region is not his yet. Read as a seat still, all the
      // rest of a country fell as a pocket the day the ground under its capital was taken.)
      const known = run.capitalRegionOf(start.holder);
      const capital = known >= 0 ? run.townsIn(known).find((entry) => entry.capital) ?? null : null;
      const seat = known >= 0 && relations.together(holders.holder(known), start.holder) && (!capital || relations.together(ground.holderAt(capital.lng, capital.lat, known), start.holder)) ? known : -1;
      const town = seat >= 0 ? capital : null;
      if (seat >= 0 && area.some((node) => node.region === seat && (node.members === null || !town || nodeAt(seat, town.lng, town.lat) === node))) continue;
      if (seat < 0) {
        // (What its side holds, as the ground has it: a region half taken counts half.)
        const ours = (name) => Boolean(name) && relations.together(name, start.holder);
        let all = 0;
        for (let other = 0; other < atlas.regions.length; other += 1) all += atlas.regions[other].areaKm2 * (ground.has(other) ? ground.shareOf(other, ours) : ours(holders.holder(other)) ? 1 : 0);
        let mine = 0;
        for (const node of area) {
          const read = readRegion(node.region);
          mine += node.members === null ? atlas.regions[node.region].areaKm2 : (atlas.regions[node.region].areaKm2 * node.members.length) / (read.places.length / 2);
        }
        if (mine >= 0.5 * all) continue;
      }
      const to = [...round.values()].sort((one, other) => other.count - one.count || (nameKey(one.owner) < nameKey(other.owner) ? -1 : 1))[0].owner;
      // Its own land given back needs nobody to march for it; anything else needs the enemy round it to be conquering near it.
      const homecoming = area.every((node) => relations.together(to, holders.sovereign(node.region)));
      const near = (node) => {
        const record = atlas.regions[node.region];
        return conquering.some((troop) => relations.together(troop.owner, to) && kmBetween(troop.lng, troop.lat, record.at[0], record.at[1], measure) <= LINK_KM[era] + record.spanKm / 2);
      };
      if (!homecoming && !area.some(near)) continue;
      // (Where the story has said who a region goes to, or settled it, it is the story's: director.js. A part of
      // one may fall to the one the story gives it to; the region itself changes hands on the story's day.)
      if (area.some((node) => !takeable(run, to, node.region) || (run.driven.get(node.region) && (node.members === null || !relations.together(to, run.driven.get(node.region).to))))) continue;
      // What falls, as one: { at, from, to, regions, whole }, the regions it took in, and of those the ones wholly.
      const fallen = { at: run.dateOf(run.day), from: start.holder, to, regions: [], whole: [] };
      const parts = new Map();
      for (const node of area) {
        if (node.members === null) {
          if (changeHands(run, node.region, to, [], "surrounded")) {
            fallen.regions.push(atlas.regions[node.region].id);
            fallen.whole.push(atlas.regions[node.region].id);
          }
          continue;
        }
        // (The pieces of one region in it fall as one fill: those of its enemies. Ground of its side's held by a country
        // it is not at war with, an ally of theirs outside the war, is that country's still: owned ground, which only an
        // enemy of its owner takes.)
        if (!relations.hostile(to, node.holder)) continue;
        const part = parts.get(node.region) ?? { places: [], from: new Set() };
        part.places.push(...node.members);
        part.from.add(node.holder);
        parts.set(node.region, part);
      }
      for (const [region, part] of [...parts].sort((one, other) => one[0] - other[0])) {
        // (Its leaves kept for the map where the run is to be drawn, forcesApply.js: ground.js fill. Its outline, for what
        // it left at its edge narrower than the net to fall after it: narrowReader edgeOf.)
        const made = ground.fill(to, region, part.places, [...part.from], { outline: Boolean(narrow) });
        if (!made) continue;
        fallen.regions.push(atlas.regions[region].id);
        if (run.drawFills) run.fillsMade.push({ pocket: run.filled.length, region: atlas.regions[region].id, cells: made.cells });
        if (made.shape.length > 0) narrow?.edgeOf(to, made.shape);
      }
      if (fallen.regions.length > 0) run.filled.push(fallen);
      narrow?.forget();
      run.say({ k: "pocket", region: atlas.regions[area[0].region].id, name: run.regionName(area[0].region), from: start.holder, to, regions: [...new Set(area.map((node) => atlas.regions[node.region].id))] });
    }
  }
};

// The net narrow ground is looked for over: its points this share of TAKE_KM apart (2 km in the modern era).
const NARROW_OF_TAKE = 1 / 6;
// Ground of one side reached over more than this many points of the net is not narrow (some 4,800 km2 in the modern
// era: a strip 5 km broad and 300 km long is narrow): what the regions' own reading (fillSurrounded) makes of it
// stands.
const NARROW_MOST = 1200;
// Nor, looked at from beside a band, is ground with a point in it whose side holds all round it this share of
// TAKE_KM off (10 km in the modern era: it is at least twice that across), asked at every so many points reached.
// Ground reached from beside an advance is mostly the enemy's country beyond it, and so a look into it is known to be
// no narrow ground a few dozen points in, not a thousand (a month of the owner's war in Mexico ran a third longer
// for looks run on to NARROW_MOST). Ground that wide holds places the regions' own reading sees.
const NARROW_DEEP_OF_TAKE = 0.8;
const NARROW_DEEP_EVERY = 4;
// A place is within narrow ground fallen when a point of the net this many steps round it is of it.
const NARROW_WITHIN_STEPS = 1;
// Ground narrower than the net is read over one this share of its step (0.25 km in the modern era), no farther than
// so many points of it (16 km2 in the modern era; ground that broad holds points of the usual net).
const FINE_OF_NET = 1 / 8;
const FINE_MOST = 256;
// The most points of one net whose regions are kept with the map (narrowReader).
const NET_REGIONS_MOST = 1 << 21;

// Narrow ground surrounded. "why are these encircled areas with no enemy
// troops not being filled in" (the owner, 2026-11-27): an advance in lanes
// left strips of Mexico between them, 5 km broad and as long as the advance,
// shut in by what the lanes took and by the river behind them, and nothing
// closed them. The regions' own reading (fillSurrounded) cannot see them: a
// region is measured at places some 15 km apart, and a strip narrower than that
// holds one or none of them, beside the enemy's places across the band next to
// it. So the ground itself is asked, as everything else asks it (ground.js
// holderAt), over a net of points NARROW_OF_TAKE of TAKE_KM apart, from just
// beyond the edges of the bands laid today (a ring is closed by a band laid:
// closeNarrow), and from the places of any pocket the regions' reading finds in
// regions with ground taken in them, which this reading then decides:
//
//   the ground   the points of the net one side holds, joined to one another,
//                across region borders as readily as inside a region
//   surrounded   every point round it is its enemy's, or the sea, or off the
//                map, or a country outside the war (a wall like the sea, unless
//                it lets the ground's side through). Where it reaches a region
//                none of whose ground anybody has taken (its side's country
//                itself, or what fillSurrounded reads), it is open; where it
//                runs on past NARROW_MOST points, or (looked at from beside
//                a band) holds a point deep inside it, it is not narrow, and
//                what the regions' reading makes of it stands
//   empty, and   as fillSurrounded has them: nobody of its side stands on it,
//   in conquer   it is not its side's seat, and what is round it is an advance
//   mode         (or its enemy's own land given back)
//
// What falls, falls as a fill in each region it lies in (ground.js fill): the
// leaves of the ground it held joined to the points of the net found, within
// what was found closed round. No shape is made up for it: its edge is the
// edge of the strokes round it. Noted in run.filled as one, as a pocket is.
// One reading an evening: { look(owner, lng, lat), decide(side, [[lng, lat]...]) }.
const narrowReader = (run) => {
  const { atlas, ground, relations, holders, era } = run;
  const { measure } = atlas;
  const net = TAKE_KM[era] * NARROW_OF_TAKE;
  // The net is laid in degrees, a step across as broad as one up at the whole degree of latitude it is laid for:
  // one net to each such degree, so that two looks near each other share their points.
  const nets = new Map();
  // (The region each point of a net lies in never changes: kept with the map, as its own shapes are, for every run on
  // it and every copy of a war trying a plan; past NET_REGIONS_MOST points of one net, let go and asked again.)
  if (!atlas.netRegions) atlas.netRegions = new Map();
  const netFor = (lat) => {
    const degree = Math.round(lat);
    let made = nets.get(degree);
    if (!made) {
      const stepX = offsetBy(0, degree, net, 0, measure)[0];
      const stepY = offsetBy(0, degree, 0, net, measure)[1] - degree;
      const kept = `${degree}|${net}`;
      if (!atlas.netRegions.has(kept) || atlas.netRegions.get(kept).size > NET_REGIONS_MOST) atlas.netRegions.set(kept, new Map());
      made = { degree, stepX, stepY, row0: Math.round(degree / stepY), cells: new Map(), of: new Map(), regions: atlas.netRegions.get(kept) };
      nets.set(degree, made);
    }
    return made;
  };
  const SPAN = 1 << 22;
  const keyOf = (col, row) => (col + SPAN / 2) * SPAN + (row + SPAN / 2);
  // (A point of a net by one small whole number, which a Map files far quicker than a large one: its column and its
  // row from the net's own middle row, within NET_COLS and NET_ROWS of them; a point beyond, by the large number,
  // which is none of the small ones.)
  const NET_COLS = 1 << 15;
  const NET_ROWS = 1 << 13;
  const pointKey = (grid, col, row) => {
    const up = row - grid.row0;
    return col >= -NET_COLS && col < NET_COLS && up >= -NET_ROWS && up < NET_ROWS ? (col + NET_COLS) * (2 * NET_ROWS) + (up + NET_ROWS) : keyOf(col, row) + SPAN * SPAN;
  };
  // Who holds a point of a net, and its region: { holder ("" in the sea or off the map), region }.
  const cellOf = (grid, col, row) => {
    const key = pointKey(grid, col, row);
    let cell = grid.cells.get(key);
    if (!cell) {
      const lng = col * grid.stepX;
      const lat = row * grid.stepY;
      let region = grid.regions.get(key);
      if (region === undefined) {
        region = atlas.regionAt(lng, lat);
        grid.regions.set(key, region);
      }
      cell = { key, col, row, lng, lat, region, holder: region >= 0 ? ground.holderAt(lng, lat, region) : "" };
      grid.cells.set(key, cell);
    }
    return cell;
  };
  const floods = [];
  // Quiet ground (ground.js). A band laid with none of its enemy's ground within reach of its looks is not looked
  // from (`quiet`): each of its looks would find the point of the net nearest it, and the place itself, none of his,
  // and do nothing. All it would have done is read those points of the net, which are kept as they were first read
  // until the nets are made again (cellOf): so before any ground falls here, the bands left out near it have theirs
  // read (`falling`: `waiting`), as they would have been before it fell; and round ground that fell since the nets
  // were made, where a point may be kept as it was before, no band is left out (`fellRound`).
  const foesOf = foesOfIn(run);
  const fellRound = [];
  const waiting = [];
  const quiet = (owner, from, to, km) => {
    const box = boxRound(from, to, km, measure);
    if (!box || fellRound.some((other) => boxesMeet(other, box))) return null;
    return ground.noneHeld(box[0], box[1], box[2], box[3], foesOf(owner)) ? box : null;
  };
  const leaveOut = (box, read) => waiting.push({ box, read, done: false });
  const readPoint = (lng, lat) => {
    const grid = netFor(lat);
    cellOf(grid, Math.round(lng / grid.stepX), Math.round(lat / grid.stepY));
  };
  // (Ground is about to fall at these points of a net, or places: no farther from them than a few steps of the net.)
  const FALL_ROUND_OF_NET = 6;
  const falling = (cells) => {
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const cell of cells) {
      if (cell.lng < west) west = cell.lng;
      if (cell.lng > east) east = cell.lng;
      if (cell.lat < south) south = cell.lat;
      if (cell.lat > north) north = cell.lat;
    }
    // (Across the 180th meridian nothing was left out: boxRound.)
    const box = boxRound([west, south], [east, north], FALL_ROUND_OF_NET * net, measure) ?? [-180, -90, 180, 90];
    for (const entry of waiting) {
      if (entry.done || !boxesMeet(entry.box, box)) continue;
      entry.done = true;
      entry.read(readPoint);
    }
    fellRound.push(box);
  };
  const conquering = run.troops.filter((troop) => !troop.gone && !troop.out && troop.region >= 0 && troop.mode === "conquer");
  // What a side holds in all, in square kilometres, as the ground has it (a region half taken counts half).
  const lands = new Map();
  const landOf = (side) => {
    const key = nameKey(side);
    if (lands.has(key)) return lands.get(key);
    const ours = (name) => Boolean(name) && relations.together(name, side);
    let all = 0;
    for (let region = 0; region < atlas.regions.length; region += 1) all += atlas.regions[region].areaKm2 * (ground.has(region) ? ground.shareOf(region, ours) : ours(holders.holder(region)) ? 1 : 0);
    lands.set(key, all);
    return all;
  };
  // Whether a point of a side's ground lies deep in it: its side's all round it NARROW_DEEP_OF_TAKE of TAKE_KM off, at
  // eight points of the net. Ground with such a point in it is not narrow.
  const far = Math.max(2, Math.round(NARROW_DEEP_OF_TAKE / NARROW_OF_TAKE));
  const slant = Math.round(far / Math.SQRT2);
  const ROUND = [[far, 0], [-far, 0], [0, far], [0, -far], [slant, slant], [slant, -slant], [-slant, slant], [-slant, -slant]];
  const deep = (grid, { col, row }, side) => ROUND.every(([dc, dr]) => {
    const other = cellOf(grid, col + dc, row + dr);
    return Boolean(other.holder) && relations.together(other.holder, side);
  });
  // The ground of one side joined to a point of the net, and what lies round it. `deepEnds`: whether it ends at a
  // point deep in it (a look from beside an advance, mostly into the enemy's country beyond it); not for ground the
  // regions' reading found surrounded, which is read on until it is known to be open, or to be large.
  const flood = (grid, seed, deepEnds = true) => {
    const side = seed.holder;
    const index = floods.length;
    // (`capped`: open for having run on past NARROW_MOST points, or to a point deep in it, and so not known to be
    // open or closed.)
    const found = { index, grid, side, cells: [], open: false, capped: false, round: new Map(), fell: false };
    floods.push(found);
    grid.of.set(seed.key, index);
    found.cells.push(seed);
    for (let turn = 0; turn < found.cells.length && !found.open; turn += 1) {
      const { col, row } = found.cells[turn];
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const cell = cellOf(grid, col + dc, row + dr);
        const other = grid.of.get(cell.key);
        if (other !== undefined && (other === index || relations.together(floods[other].side, side))) {
          // (Ground of its side another look found open: so is this. One it found closed has fallen since, or is
          // held: a wall.)
          if (other !== index && floods[other].open) {
            found.open = true;
            found.capped = floods[other].capped;
            break;
          }
          continue;
        }
        // The sea, or off the map: a wall.
        if (!cell.holder) continue;
        if (relations.together(cell.holder, side)) {
          if (!ground.has(cell.region)) {
            found.open = true;
            break;
          }
          grid.of.set(cell.key, index);
          found.cells.push(cell);
          if (found.cells.length > NARROW_MOST || (deepEnds && found.cells.length % NARROW_DEEP_EVERY === 0 && deep(grid, cell, side))) {
            found.open = true;
            found.capped = true;
            break;
          }
          continue;
        }
        if (relations.hostile(cell.holder, side)) {
          const entry = found.round.get(nameKey(cell.holder)) ?? { owner: cell.holder, count: 0, took: false };
          entry.count += 1;
          // (Ground of his round it that he took, not his own land: what shut it in was an advance.)
          if (!entry.took && ground.has(cell.region) && nameKey(holders.holder(cell.region)) !== nameKey(cell.holder)) entry.took = true;
          found.round.set(nameKey(cell.holder), entry);
          continue;
        }
        // A country outside the war is a wall like the sea, unless it lets the ground's side through.
        if (relations.feeds(side, cell.holder)) {
          found.open = true;
          break;
        }
      }
    }
    return found;
  };
  // Whether a place lies within ground a look found: a point of its net within NARROW_WITHIN_STEPS steps of it is.
  // (As data too, `net`, for the ground's fill to read in the engine's core: the points of the net it found, ground.js
  // fill.)
  const within = (found) => {
    const inside = (lng, lat) => {
      const { grid } = found;
      const col = Math.floor(lng / grid.stepX);
      const row = Math.floor(lat / grid.stepY);
      for (let dc = -NARROW_WITHIN_STEPS; dc <= NARROW_WITHIN_STEPS + 1; dc += 1) {
        for (let dr = -NARROW_WITHIN_STEPS; dr <= NARROW_WITHIN_STEPS + 1; dr += 1) {
          if (grid.of.get(pointKey(grid, col + dc, row + dr)) === found.index) return true;
        }
      }
      return false;
    };
    inside.net = { lng0: 0, lat0: 0, stepX: found.grid.stepX, stepY: found.grid.stepY, rounded: false, from: -NARROW_WITHIN_STEPS, to: NARROW_WITHIN_STEPS + 1, points: found.cells.flatMap((cell) => (found.grid.of.get(cell.key) === found.index ? [cell.col, cell.row] : [])) };
    return inside;
  };
  // Whoever ground shut in falls to (the enemy most of what lies round it is), by the rule pockets fall by: nobody
  // of its side stands on it; it is the taker's own land given back, which needs nobody to march for it, or what
  // shut it in is an advance: formations of his conquering near it, or, looked for from what his side laid today
  // (`by`), ground he took round it (his advance closed it today, however far it has gone on: asked for the formations
  // alone, the advance had passed on out of reach by the evening a ring behind it closed, and the pocket stood for
  // good. An island its own side left in his ground, going on, is not closed by him); and it is his to take (where
  // the story has said who a region goes to, it is the story's: director.js). "" where it does not fall.
  const fallsAs = (side, round, regions, middle, span, inside, by = "") => {
    for (const troop of run.troops) {
      if (troop.gone || !relations.together(troop.owner, side) || troop.region < 0) continue;
      if (relations.together(ground.holderAt(troop.lng, troop.lat, troop.region), side) && inside(troop.lng, troop.lat)) return "";
    }
    const to = [...round.values()].sort((one, other) => other.count - one.count || (nameKey(one.owner) < nameKey(other.owner) ? -1 : 1))[0].owner;
    const homecoming = regions.every((region) => relations.together(to, holders.sovereign(region)));
    const advanced = Boolean(by) && relations.together(by, to) && [...round.values()].some((entry) => entry.took && relations.together(entry.owner, to));
    if (!homecoming && !advanced && !conquering.some((troop) => relations.together(troop.owner, to) && kmBetween(troop.lng, troop.lat, middle[0], middle[1], measure) <= LINK_KM[era] + span)) return "";
    if (regions.some((region) => !takeable(run, to, region) || (run.driven.get(region) && !relations.together(to, run.driven.get(region).to)))) return "";
    return to;
  };
  const fallsTo = (found, by = "") => {
    const { side, cells } = found;
    if (found.open || found.round.size === 0) return "";
    const inside = within(found);
    // Not its side's seat: the part of the region its capital stands on, or, with no seat known (or one it has
    // lost), the most of what it holds.
    const known = run.capitalRegionOf(side);
    // (Its seat lost in the records or on the ground, what it holds most of is its seat: fillSurrounded.)
    const capital = known >= 0 && relations.together(holders.holder(known), side) ? run.townsIn(known).find((entry) => entry.capital) ?? null : null;
    const town = capital && relations.together(ground.holderAt(capital.lng, capital.lat, known), side) ? capital : null;
    if (town && inside(town.lng, town.lat)) return "";
    if (!town && cells.length * net * net >= 0.5 * landOf(side)) return "";
    const middle = cells[cells.length >> 1];
    // (Whether ground a look found is a pocket, and falls: to whom, or "".)
    return fallsAs(side, found.round, [...new Set(cells.map((cell) => cell.region))], [middle.lng, middle.lat], Math.sqrt(cells.length) * net, inside, by);
  };
  // It falls: in each region it lies in, as one fill.
  const fall = (found, to) => {
    found.fell = true;
    falling(found.cells);
    const fallen = { at: run.dateOf(run.day), from: found.side, to, regions: [], whole: [] };
    const inside = within(found);
    const byRegion = new Map();
    const shapes = [];
    for (const cell of found.cells) {
      // (Of its enemies' ground alone: fillSurrounded.)
      if (!relations.hostile(to, cell.holder)) continue;
      const entry = byRegion.get(cell.region) ?? { starts: [], from: new Set() };
      entry.starts.push([cell.lng, cell.lat]);
      entry.from.add(cell.holder);
      byRegion.set(cell.region, entry);
    }
    for (const [region, entry] of [...byRegion].sort((one, other) => one[0] - other[0])) {
      // (The places of the region's own that lie in it, held by its side: by those of it at war with its taker.)
      const places = [];
      const all = samplesOf(atlas, region);
      for (let place = 0; place < all.length / 2; place += 1) {
        const lng = all[place * 2];
        const lat = all[place * 2 + 1];
        if (!inside(lng, lat)) continue;
        const holder = ground.holderAt(lng, lat, region);
        if (relations.together(holder, found.side) && relations.hostile(to, holder)) places.push(place);
      }
      // (It falls by what was found closed round, `inside`, from the places of the net it was found at; its outline, for
      // what it left at its edge narrower than the net.)
      const made = ground.fill(to, region, places, [...entry.from], { outline: true, starts: entry.starts, within: inside });
      if (!made) continue;
      fallen.regions.push(atlas.regions[region].id);
      if (run.drawFills) run.fillsMade.push({ pocket: run.filled.length, region: atlas.regions[region].id, cells: made.cells });
      if (made.shape.length > 0) shapes.push(made.shape);
    }
    if (fallen.regions.length === 0) return;
    run.filled.push(fallen);
    const first = found.cells[0].region;
    run.say({ k: "pocket", region: atlas.regions[first].id, name: run.regionName(first), from: found.side, to, regions: fallen.regions });
    for (const shape of shapes) edgeOf(to, shape);
  };
  // What a fill leaves of its side's ground at its edge, narrower than the net (the tip of a wedge that ran on past
  // the last point of the net it was found at, beyond what its outline is traced within), is read as finely
  // (fineLook) all along its outline, a little to either side of each of its corners, and falls after it: it is shut
  // in now by the fill and the ring round both.
  const EDGE_KM = 0.1;
  const edgeOf = (to, shape) => {
    for (const polygon of shape) {
      for (const ring of polygon) {
        // (Its corners a step of the net apart at the closest: a tip narrower than that lies at one of them.)
        let last = null;
        for (let at = 1; at < ring.length; at += 1) {
          const [lng, lat] = ring[at];
          if (last && kmBetween(last[0], last[1], lng, lat, measure) < net) continue;
          last = ring[at];
          for (const [dx, dy] of AROUND) fineLook(to, ...offsetBy(lng, lat, dx * EDGE_KM, dy * EDGE_KM, measure));
        }
      }
    }
  };
  // The ground of its side joined to a point near a place (the nearest point of the net, or one round it, that its
  // side holds), read once: the look that found it, or null where its side holds none of them or the ground there
  // lies in a region nobody has taken any of.
  const floodAt = (lng, lat, wanted, deepEnds) => {
    const grid = netFor(lat);
    const col = Math.round(lng / grid.stepX);
    const row = Math.round(lat / grid.stepY);
    for (const [dc, dr] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const cell = cellOf(grid, col + dc, row + dr);
      if (!cell.holder || !wanted(cell.holder) || !ground.has(cell.region)) continue;
      const known = grid.of.get(cell.key);
      if (known !== undefined) return relations.together(floods[known].side, cell.holder) ? floods[known] : null;
      return flood(grid, cell, deepEnds);
    }
    return null;
  };
  // A look from just beyond a band a country laid today: ground of its enemy's there, joined, falls if it is a pocket.
  const look = (owner, lng, lat, fine = false) => {
    const grid = netFor(lat);
    const seed = cellOf(grid, Math.round(lng / grid.stepX), Math.round(lat / grid.stepY));
    // (The point of the net nearest the place is not the enemy's: with `fine`, the place itself may be, in ground
    // the net passes between.)
    if (!seed.holder || !relations.hostile(owner, seed.holder)) {
      if (fine) fineLook(owner, lng, lat, seed.region);
      return;
    }
    if (grid.of.has(seed.key) || !ground.has(seed.region)) return;
    const found = flood(grid, seed);
    const to = fallsTo(found, owner);
    if (to) fall(found, to);
  };
  // Ground of the enemy's narrower than a step of the net, which the net passes between: a place just beyond a band,
  // the enemy's, where the point of the net nearest it is not. "why did it leave '2 single cell slivers'" (the owner,
  // 2026-11-28): a wedge left where two bands met at an angle, or between a band and a neck, holds no point of the
  // net, and nothing ever looked at it. It is read here over a net FINE_OF_NET of the usual one round the place, no
  // farther than FINE_MOST points (past them it is ground the usual net reads): shut in all round (by its enemy's
  // ground, the sea, a country outside the war), it falls as narrow ground does, its outline traced as finely.
  // (The region a place lies in, asked of the one a place near it lies in first: a look's point of the net, the
  // point read before it.)
  const regionNear = (lng, lat, near) => (near >= 0 && inRegion(atlas, near, lng, lat) ? near : atlas.regionAt(lng, lat));
  const fineLook = (owner, lng, lat, near = -1) => {
    const start = regionNear(lng, lat, near);
    if (start < 0 || !ground.has(start)) return;
    const side = ground.holderAt(lng, lat, start);
    if (!side || !relations.hostile(owner, side)) return;
    const step = net * FINE_OF_NET;
    const stepX = offsetBy(lng, lat, step, 0, measure)[0] - lng;
    const stepY = offsetBy(lng, lat, 0, step, measure)[1] - lat;
    const keyOf = (col, row) => (col + SPAN / 2) * SPAN + (row + SPAN / 2);
    // (Each point read: its cell where it is the ground's, else null.)
    const seen = new Map();
    const first = { col: 0, row: 0, lng, lat, region: start, holder: side };
    seen.set(keyOf(0, 0), first);
    const cells = [first];
    const round = new Map();
    for (let turn = 0; turn < cells.length; turn += 1) {
      const { col, row } = cells[turn];
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const key = keyOf(col + dc, row + dr);
        if (seen.has(key)) continue;
        seen.set(key, null);
        const at = [lng + (col + dc) * stepX, lat + (row + dr) * stepY];
        const region = regionNear(at[0], at[1], cells[turn].region);
        const holder = region >= 0 ? ground.holderAt(at[0], at[1], region) : "";
        if (!holder) continue;
        if (relations.together(holder, side)) {
          // (Joined to a region nobody has taken any of, or running on: no sliver.)
          if (!ground.has(region) || cells.length >= FINE_MOST) return;
          const cell = { col: col + dc, row: row + dr, lng: at[0], lat: at[1], region, holder };
          seen.set(key, cell);
          cells.push(cell);
          continue;
        }
        if (relations.hostile(holder, side)) {
          const entry = round.get(nameKey(holder)) ?? { owner: holder, count: 0, took: false };
          entry.count += 1;
          if (!entry.took && ground.has(region) && nameKey(holders.holder(region)) !== nameKey(holder)) entry.took = true;
          round.set(nameKey(holder), entry);
          continue;
        }
        if (relations.feeds(side, holder)) return;
      }
    }
    if (round.size === 0) return;
    const inside = (plng, plat) => {
      const col = Math.round((plng - lng) / stepX);
      const row = Math.round((plat - lat) / stepY);
      for (let dc = -1; dc <= 1; dc += 1) for (let dr = -1; dr <= 1; dr += 1) if (seen.get(keyOf(col + dc, row + dr))) return true;
      return false;
    };
    inside.net = { lng0: lng, lat0: lat, stepX, stepY, rounded: true, from: -1, to: 1, points: cells.flatMap((cell) => [cell.col, cell.row]) };
    const regions = [...new Set(cells.map((cell) => cell.region))];
    const to = fallsAs(side, round, regions, [lng, lat], Math.sqrt(cells.length) * step, inside, owner);
    if (!to) return;
    falling(cells);
    const fallen = { at: run.dateOf(run.day), from: side, to, regions: [], whole: [] };
    for (const region of regions.sort((one, other) => one - other)) {
      // (Of its enemies' ground alone: fillSurrounded.)
      const here = cells.filter((cell) => cell.region === region && relations.hostile(to, cell.holder));
      if (here.length === 0) continue;
      const from = [...new Set(here.map((cell) => cell.holder))];
      const made = ground.fill(to, region, [], from, { starts: here.map((cell) => [cell.lng, cell.lat]), within: inside });
      if (!made) continue;
      fallen.regions.push(atlas.regions[region].id);
      if (run.drawFills) run.fillsMade.push({ pocket: run.filled.length, region: atlas.regions[region].id, cells: made.cells });
    }
    // (A sliver is no news: it falls without a word, as part of the ground round it.)
    if (fallen.regions.length > 0) run.filled.push(fallen);
  };
  // Small ground of the enemy's the day's bands shut in round a place, that is no band's edge (ground.js closeSpecks):
  // read as the tree now holds it (ground.js shutAt), exactly shut in by the painter's own ground, and falls by the
  // pocket rule (fallsAs) as narrow ground does. (Read finely from a place in it, a step of the fine net crosses the
  // hair of the painter's ground that may shut it in, and finds it open.)
  const shut = (owner, region, lng, lat) => {
    const found = ground.shutAt(owner, region, lng, lat, (name) => relations.hostile(owner, name));
    if (!found) return;
    const round = new Map([[nameKey(owner), { owner, count: 1, took: found.took }]]);
    const places = [...found.regions.values()].flat();
    // (Its side: the one most of it is held in. A pocket of several holders falls as one, by the rule for its first.)
    const side = found.sides[0];
    const to = fallsAs(side, round, [...found.regions.keys()], places[places.length >> 1], Math.sqrt(places.length) * net * FINE_OF_NET, found.inside, owner);
    if (!to) return;
    const fallen = { at: run.dateOf(run.day), from: side, to, regions: [], whole: [] };
    for (const [at, starts] of [...found.regions].sort((one, other) => one[0] - other[0])) {
      const made = ground.fill(to, at, [], found.sides, { starts, within: found.inside });
      if (!made) continue;
      fallen.regions.push(atlas.regions[at].id);
      if (run.drawFills) run.fillsMade.push({ pocket: run.filled.length, region: atlas.regions[at].id, cells: made.cells });
    }
    // (A sliver is no news: it falls without a word, as part of the ground round it.)
    if (fallen.regions.length > 0) run.filled.push(fallen);
  };
  // Ground the regions' reading found surrounded, in regions with ground taken in them, read again here from its
  // places: what this reading finds closed falls or stands by its rule, and what it finds open is no pocket.
  // Returns "open" where some of it is joined to ground beyond (no pocket), "settled" where all of it was read here,
  // and "" where some of it runs on past NARROW_MOST points (the regions' reading stands).
  const decide = (side, places) => {
    const read = [];
    let large = false;
    for (const [lng, lat] of places) {
      const found = floodAt(lng, lat, (name) => relations.together(name, side), false);
      if (!found || read.includes(found)) continue;
      if (found.open && !found.capped) return "open";
      if (found.capped) large = true;
      read.push(found);
    }
    if (large) return "";
    for (const found of read) {
      if (found.fell || found.decided) continue;
      found.decided = true;
      const to = fallsTo(found);
      if (to) fall(found, to);
    }
    return "settled";
  };
  // The ground a band laid today lies in, read as a look from any of its enemies would read it: an island of it,
  // painted into the enemy's and left with nobody on it (a formation that took ground back and went on), falls as
  // any pocket does. (Looked for only from beyond the edges of a side's bands, such islands were never looked at:
  // nobody of the side round them had laid anything near them.)
  const lookAt = (lng, lat) => {
    const grid = netFor(lat);
    const seed = cellOf(grid, Math.round(lng / grid.stepX), Math.round(lat / grid.stepY));
    if (!seed.holder || grid.of.has(seed.key) || !ground.has(seed.region)) return;
    const found = flood(grid, seed);
    const to = fallsTo(found);
    if (to) fall(found, to);
  };
  // (Ground changed by the regions' reading since: asked again. No point is kept as it was before any ground fell.)
  const forget = () => {
    nets.clear();
    fellRound.length = 0;
  };
  return { look, lookAt, shut, edgeOf, decide, forget, net, quiet, leaveOut };
};

// The narrow ground a band laid today closed round (narrowReader): looked for all round each band laid today that
// makes an edge of what was taken (a formation's outer parts, where one stands, a line's places, the webs between
// them, a neck across a gap), along both its sides a step of the net apart and round both its ends, at rings
// LOOK_OUT steps of the net out from its edge. On the ring hard by the edge the place itself is read, where the net
// passes beside it (fineLook: a sliver a hair broad); on the rings farther out, the net's nearest point (ground as
// broad as the net). Any of the enemy's ground a band shut in touches one of its edges. (Looked for from the outer
// side of a formation's outer parts and ahead of it alone, ground shut in behind a line as it formed, beside a
// neck, or where a formation turned was never looked at, and stood: 154 km2 of Nuevo Laredo behind the owner's
// advance in Mexico, among others. Every place read hard by every edge, half a step apart, a month of the owner's
// war in Mexico ran eight times as long: the place is read on one ring only.)
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.71, 0.71], [0.71, -0.71], [-0.71, 0.71], [-0.71, -0.71]];
const LOOK_OUT = [0.05, 0.5, 1.5];
const LOOK_FINE = [true, false, false];
// How far beyond the outermost ring a look reads: the point of the net nearest it, in steps of the net.
const LOOK_NEAREST = 2;
const closeNarrow = (run, narrow) => {
  const { atlas: { measure }, relations } = run;
  const { net, look, lookAt } = narrow;
  run.ground.quietLook();
  // The places round a band that are looked at, each told to `visit(lng, lat, fine)`, in their order.
  const eachLook = (from, to, km, visit) => {
    const [ex, ey] = localKm(to[0], to[1], from[0], from[1], measure);
    const length = Math.sqrt(ex * ex + ey * ey);
    // (The places along it a step of the net apart, the same for every ring.)
    const pieces = length > 0 ? Math.ceil(length / net) : 0;
    const alongs = [];
    for (let piece = 1; piece < pieces; piece += 1) alongs.push(pointBetween(from[0], from[1], to[0], to[1], piece / pieces, measure));
    for (let ring = 0; ring < LOOK_OUT.length; ring += 1) {
      const out = km + LOOK_OUT[ring] * net;
      const fine = LOOK_FINE[ring];
      for (const end of length > 0 ? [from, to] : [from]) {
        for (const [dx, dy] of AROUND) {
          const place = offsetBy(end[0], end[1], dx * out, dy * out, measure);
          visit(place[0], place[1], fine);
        }
      }
      if (!(length > 0)) continue;
      const ax = ey / length;
      const ay = -ex / length;
      for (const along of alongs) {
        for (const side of [1, -1]) {
          const place = offsetBy(along[0], along[1], side * ax * out, side * ay * out, measure);
          visit(place[0], place[1], fine);
        }
      }
    }
  };
  const outMost = (LOOK_OUT[LOOK_OUT.length - 1] + LOOK_NEAREST) * net;
  for (const { owner, from, to, km, painted } of run.laidToday ?? []) {
    // (Only round bands that painted something today: "look for narrow ground only from bands that painted that day"
    // (the owner's list, 2026-12-08). A band laid over ground its side held already changed nothing round it that the
    // looks round it would find otherwise than yesterday's did; ground it shut in was shut in by a band that painted.)
    if (!painted) continue;
    // (And the ground it lies in: an island of it, its side gone on, is a pocket too.)
    lookAt(...pointBetween(from[0], from[1], to[0], to[1], 0.5, measure));
    // (Quiet ground: none of its enemy's within reach of its looks, they find nothing, and are not made. narrowReader)
    const box = narrow.quiet(owner, from, to, km + outMost);
    if (box) {
      narrow.leaveOut(box, (read) => eachLook(from, to, km, read));
      continue;
    }
    eachLook(from, to, km, (lng, lat, fine) => look(owner, lng, lat, fine));
  }
  // The small ground of anybody's the day left shut in by his enemy's, in the regions changed today and beside them
  // (ground.js shutToday): read where the tree says it lies (narrowReader shut). The looks round a band are a step of the
  // net apart along it, and a gap between two bands shorter than that lay between two of them, never read: an islet of
  // the enemy's inside the front ("no sliver of the enemy's, however small").
  for (const { owner, region, lng, lat } of run.ground.shutToday((one, other) => relations.hostile(one, other))) narrow.shut(owner, region, lng, lat);
  // Ground its defenders left today: a pocket of it with nobody in it any more falls tonight, as it would have when the
  // enemy next painted beside it. (Read where each formation that went today began its day, and where each that was
  // destroyed or gave up today stood, in a region with ground taken in it: lookAt.)
  const ended = new Set();
  for (const entry of run.log) if (entry.day === run.day && (entry.k === "destroyed" || entry.k === "surrendered")) ended.add(entry.id);
  for (const troop of run.troops) {
    if (troop.gone ? !ended.has(troop.id) : !(troop.moved >= LEFT_LEAST_KM) || troop.fromRegion < 0) continue;
    const [lng, lat, region] = troop.gone ? [troop.lng, troop.lat, troop.region] : [troop.fromLng, troop.fromLat, troop.fromRegion];
    if (region >= 0 && run.ground.has(region)) lookAt(lng, lat);
  }
};
// (A formation that went less than this today left nothing behind it.)
const LEFT_LEAST_KM = 0.5;

// The evening's reckoning of the ground: regions finished, cleared and fallen,
// pockets closed, towns taken, stretches of line lost.
export const settleGround = (run) => {
  const { atlas, holders, relations, ground } = run;
  // (The regions with ground taken in them before any is handed over: what is surrounded is looked for round them.)
  const painted = ground.regions();
  const standingIn = (region, wanted) => (run.byRegion.get(region) ?? []).filter((troop) => !troop.gone && !troop.out && wanted(troop.owner));

  // The regions with ground taken on them: while fought over, finished or cleared; once no longer, settled.
  for (const region of ground.regions()) {
    // A region the story has spoken of changes hands on its date and not before (director.js). Until then,
    // where the one it is to go to has all but the last of it and nobody of the enemy's stands in it, the rest
    // of its ground falls to him as the rest of any region does: only the records wait for the date.
    const said = run.driven.get(region);
    if (said) {
      if (said.settled) continue;
      const theirs = ground.shareOf(region, (name) => Boolean(name) && relations.together(said.to, name));
      if (theirs >= FINISH_SHARE && theirs < 1 && standingIn(region, (owner) => relations.hostile(said.to, owner)).length === 0) {
        const record = atlas.regions[region];
        // (All but a part of a country outside it, which is that country's still.)
        const outside = bystanderTo(relations, [said.to, holders.holder(region)]);
        ground.claim(said.to, record.at, record.at, 3 * record.spanKm, [region], (name) => !outside(name));
      }
      continue;
    }
    const holder = holders.holder(region);
    // (Of the records, not of its measured places alone: a strip between them is somebody's ground too.)
    const present = ground.presentIn(region);
    // Nothing of anyone else's on it: all of it is its holder's in the records.
    if (present.every((entry) => nameKey(entry.owner) === nameKey(holder))) {
      ground.drop(region);
      continue;
    }
    // Fought over: two of those holding ground in it are at war, or one of them has an enemy standing in it.
    const fought = present.some((one) => present.some((other) => relations.hostile(one.owner, other.owner)))
      || standingIn(region, (owner) => present.some((entry) => relations.hostile(owner, entry.owner))).length > 0;
    if (!fought) {
      // (A copy of the war trying a plan leaves it as it is: tracing its outlines is the war's, constants.js TRIAL_FIDELITY.)
      if (!ground.settled(region) && run.fidelity !== TRIAL_FIDELITY) settleRegion(run, region, present);
      continue;
    }
    const shares = present.filter((entry) => !holder || relations.hostile(entry.owner, holder) || relations.hostile(entry.owner, holders.land(region)));
    shares.sort((one, other) => other.share - one.share || (nameKey(one.owner) < nameKey(other.owner) ? -1 : 1));
    const taker = shares[0];
    if (taker) {
      // With those of its side: allies taking the same region take it together.
      const theirs = ground.shareOf(region, (name) => Boolean(name) && relations.together(taker.owner, name));
      if (theirs >= FINISH_SHARE && standingIn(region, (owner) => relations.hostile(taker.owner, owner)).length === 0) {
        changeHands(run, region, taker.owner, standingIn(region, (owner) => relations.together(taker.owner, owner)).map((troop) => troop.id), "taken");
        continue;
      }
    }
    // Nobody at war with its holder has more than a trace of it, or stands in it: what was taken of it is forgotten.
    // (Its holder's and its enemies' strokes are let go; a part of a country at war with none of them stays its own.)
    const taken = shares.reduce((sum, entry) => sum + entry.share, 0);
    if (holder && taken <= CLEAR_SHARE && standingIn(region, (owner) => relations.hostile(owner, holder)).length === 0) ground.drop(region, bystanderTo(relations, [holder, ...shares.map((entry) => entry.owner)]));
  }

  // The regions cut off from their holder's country, with none of its troops in them: they fall.
  for (let region = 0; region < atlas.regions.length; region += 1) {
    const holder = holders.holder(region);
    if (!holder || !relations.fights(holder) || run.driven.has(region)) {
      if (run.cutOff.size > 0) run.cutOff.delete(region);
      continue;
    }
    if (joinedToCountry(run, holder, region) || standingIn(region, (owner) => relations.together(holder, owner)).length > 0) {
      run.cutOff.delete(region);
      continue;
    }
    // To whoever of its enemies has most of it, else the enemy with the longest border on it.
    let to = "";
    let most = 0;
    for (const entry of ground.sharesOf(region).values()) {
      if (entry.owner && relations.hostile(entry.owner, holder) && entry.share > most) {
        most = entry.share;
        to = entry.owner;
      }
    }
    if (!to) {
      for (const at of atlas.regions[region].links) {
        const link = atlas.links[at];
        const place = link.a === region ? link.to : link.from;
        const other = link.a === region ? link.b : link.a;
        const beyond = ground.holderAt(place[0], place[1], other);
        const border = link.km > 0 ? link.km : 1;
        if (beyond && relations.hostile(beyond, holder) && border > most) {
          most = border;
          to = beyond;
        }
      }
    }
    if (!to) {
      run.cutOff.delete(region);
      continue;
    }
    const days = (run.cutOff.get(region) ?? 0) + 1;
    if (days < MOP_UP_DAYS) run.cutOff.set(region, days);
    else changeHands(run, region, to, [], "fell");
  }

  // (A copy of the war trying a plan reads pockets by the regions' own places alone, and looks for no narrow ground:
  // constants.js TRIAL_FIDELITY.)
  const narrow = run.fidelity === TRIAL_FIDELITY ? null : narrowReader(run);
  fillSurrounded(run, painted, narrow);
  if (narrow) closeNarrow(run, narrow);
  if (run.fidelity !== TRIAL_FIDELITY) closeRings(run);

  const changed = ground.changed();
  if (changed.length === 0) return;
  // The towns on ground that changed: one whose ground an enemy of its holder now holds is taken.
  for (const region of changed) {
    for (const town of run.townsIn(region)) {
      const holder = ground.holderAt(town.lng, town.lat, region);
      const before = town.holder;
      if (nameKey(holder) === nameKey(before)) continue;
      town.holder = holder;
      if (!holder || !before || !relations.hostile(holder, before)) continue;
      run.captures.push({ day: run.day, date: run.dateOf(run.day), town: town.name, capital: town.capital, regionId: atlas.regions[region].id, name: run.regionName(region), from: before, to: holder });
      run.say({ k: "town", town: town.name, capital: town.capital, region: atlas.regions[region].id, from: before, to: holder });
    }
  }
  // A fortified line's stretches on ground its enemy now holds stand no longer.
  const moved = new Set(changed);
  for (const line of run.lines) {
    for (let stretch = 0; stretch < line.count; stretch += 1) {
      if (line.open[stretch]) continue;
      const place = run.stretchPlace(line, stretch);
      const region = run.stretchRegion(line, stretch);
      if (!moved.has(region)) continue;
      const holder = ground.holderAt(place[0], place[1], region);
      if (!holder || !relations.hostile(holder, line.owner)) continue;
      line.open[stretch] = 1;
      line.worn[stretch] = 1;
      run.say({ k: "line-lost", line: line.id, name: line.name, ...(line.before ? { before: line.before } : {}), owner: line.owner, stretch, to: holder });
    }
  }
};
