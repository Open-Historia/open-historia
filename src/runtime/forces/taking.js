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
import { acrossLink, linkPlace, samplesOf } from "./atlas.js";
import { CLEAR_SHARE, CONTACT_KM, FINISH_SHARE, LINK_KM, MOP_UP_DAYS, TAKE_KM, TRIAL_FIDELITY, TRIAL_FRONT_OF_BRUSH } from "./constants.js";
import { homeLng, kmBetween, localKm, offsetBy } from "./globe.js";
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
    kept = { rules, owners: -1, regions: count, relations: null, stamp: NaN, holders: NaN, driven: null, drivenSize: -1, holder: new Uint32Array(count), land: new Uint32Array(count), sovereign: new Uint32Array(count), said: new Uint8Array(count), saidTo: new Uint32Array(count), rows: null, foes: null, lets: null, leave: null };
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
  if (owners !== kept.owners || relations !== kept.relations) {
    // (Cleared, and each owner's row told when a rule is first asked of him: rowOf. A copy of the war trying a plan
    // asks of a few owners, of hundreds.)
    kept.rules.tables(owners, count);
    kept.rows = new Uint8Array(owners);
    kept.foes = new Uint8Array(owners);
    kept.lets = new Uint8Array(owners);
    kept.leave = new Map();
    kept.owners = owners;
    kept.relations = relations;
    kept.stamp = stamp;
    regionsChanged = true;
  } else if (stamp !== kept.stamp) {
    // (The incursions moved: whom each is hostile to is told again. Whom each is together with turns on the wars and
    // kin alone, and stands: parties.js together.)
    kept.foes = new Uint8Array(owners);
    kept.lets = new Uint8Array(owners);
    kept.stamp = stamp;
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
const togetherRowOf = (run, kept, owner) => {
  if (owner <= 0 || owner >= kept.owners || kept.rows[owner] === 1) return;
  kept.rows[owner] = 1;
  const names = run.ground.ownerNames();
  const { relations } = run;
  const together = kept.rules.row(0, owner, kept.owners);
  for (let other = 1; other < kept.owners; other += 1) together[other] = relations.together(names[owner], names[other]) ? 1 : 0;
};
const hostileRowOf = (run, kept, owner) => {
  if (owner <= 0 || owner >= kept.owners || kept.foes[owner] === 1) return;
  kept.foes[owner] = 1;
  const names = run.ground.ownerNames();
  const { relations } = run;
  const hostile = kept.rules.row(1, owner, kept.owners);
  // (By the keys of those he is hostile to, where the relations give them: a few, not every owner asked. parties.js)
  const keys = typeof relations.hostileKeys === "function" ? relations.hostileKeys(names[owner]) : null;
  if (keys) {
    hostile.fill(0);
    for (const key of keys) {
      const other = run.ground.ownerOfKey(key);
      if (other > 0 && other !== owner && other < kept.owners) hostile[other] = 1;
    }
    return;
  }
  for (let other = 1; other < kept.owners; other += 1) hostile[other] = relations.hostile(names[owner], names[other]) ? 1 : 0;
};
const rowOf = (run, kept, owner) => {
  togetherRowOf(run, kept, owner);
  hostileRowOf(run, kept, owner);
};
// Whose ground and lines feed an owner's troops (parties.js feeds: his side's, or a host's that gave him leave and is not
// his enemy): told again with whom he is hostile to.
const letsRowOf = (run, kept, owner) => {
  if (owner <= 0 || owner >= kept.owners || kept.lets[owner] === 1) return;
  kept.lets[owner] = 1;
  const names = run.ground.ownerNames();
  const { relations } = run;
  if (typeof relations.leaves !== "function") {
    const lets = kept.rules.row(7, owner, kept.owners);
    for (let other = 1; other < kept.owners; other += 1) lets[other] = relations.feeds(names[owner], names[other]) ? 1 : 0;
    return;
  }
  // (feeds, of the rows told: his side's, or a host's not hostile to him that gave him leave; whom he has leave of
  // kept while the relations stand. parties.js feeds)
  togetherRowOf(run, kept, owner);
  hostileRowOf(run, kept, owner);
  let leave = kept.leave.get(owner);
  if (!leave) {
    leave = new Uint8Array(kept.owners);
    for (let other = 1; other < kept.owners; other += 1) leave[other] = relations.leaves(names[owner], names[other]) ? 1 : 0;
    kept.leave.set(owner, leave);
  }
  const together = kept.rules.row(0, owner, kept.owners);
  const hostile = kept.rules.row(1, owner, kept.owners);
  const lets = kept.rules.row(7, owner, kept.owners);
  for (let other = 1; other < kept.owners; other += 1) lets[other] = together[other] === 1 || (hostile[other] === 0 && leave[other] === 1) ? 1 : 0;
};
// The rules as they stand, with every owner's rows told (whom he is with, is hostile to and lets through): what reads
// ground of anybody's asks of any owner (the narrow reading, the rooms a ring all but closed, the small ground shut in).
const everyRowOf = (run) => {
  const rules = rulesOf(run);
  const ruled = rulesKept.get(run);
  for (let owner = 1; owner < ruled.owners; owner += 1) {
    rowOf(run, ruled, owner);
    letsRowOf(run, ruled, owner);
  }
  return rules;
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
  releaseTaking(run);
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

// The day's taking is the engine's core's (crates/forces-core taking.rs claim_ground, its twin sum for sum), one call a
// day: every formation that is conquering paints the ground its parts walked over today, or stood on, and every one
// defending or attacking does so where it takes ground of its side's back (reclaimable).
//
//   its way      a formation is not a point but a body of men: PARTS of it abreast across its front, each going its
//                own way through the day, a little ahead of the rest or behind them, a little to one side or the other,
//                by chance drawn from the run's seed (the same on every machine), each taking the ground round its own
//                way. Going, only its outer parts paint ("fewer painters per formation", the owner's list,
//                2026-12-08), and the web between them holds what lies between where they wander apart
//   its brush    how far to each side it paints is the front it holds: TAKE_KM alone, and crowded by its own side's
//                abreast of it, about half the way to the nearest of them across its way; as broad as its troop type
//                says ("make it so they have customizable area of land they can take", the owner, 2026-11-29)
//   standing     one that has not moved today holds what it stands on, the same from one day to the next while it
//                stands there ("why are my troops not properly taking territory despite being in conquour mode", the
//                owner, 2026-11-27)
//   the enemy    it takes no nearer than half way to the nearest enemy formation or line (lines.js links): where two
//                armies face each other the border runs between them ("what happens when 2 conquering troops face
//                each other?", the owner, 2026-11-15)
//   lines        two formations going forward abreast within a line's reach paint the ground between them as they go
//                (an advance is a front, not a row of fingers: "the US's taken ground in Mexico comes out as separate
//                long fingers", the owner, 2026-11-28), each line going on from where it ended yesterday
//   necks        where what a side took today comes within a neck's reach of more of its side's ground, across a gap
//                of the enemy's with nobody of his in it, the two run together like droplets ("when they get close
//                they bridge the gap to each other", the owner, 2026-11-28)
//
// A copy of the war trying a plan works it out coarsely: one band along each way, as broad as its whole front, and one
// band between two going abreast (constants.js TRIAL_FIDELITY).
//
// Crossing, each day: the formations as columns (their places, owners, modes, strength, brush, where their day began,
// and what each keeps through the run for its taking: the way it faces, where it stood, the clock it last laid at,
// where its parts ended the day), told again whole; the day's lines as their two formations and the regions each passes
// near; the run's rules as tables (rulesOf); its ground; and the squares it files its formations in (nearby.js), or
// where the map is measured its own way, its formations by region. Back: what each formation keeps, the bands laid today
// (run.laidToday, for the narrow ground they close round to be looked for: closeNarrow), and the claims made, which the
// ground keeps by name (ground.js claimed: the ways, and the regions touched). Where each line ended the day is kept in
// the core with the run.
const takingKept = new WeakMap();
const letTakingGo = typeof FinalizationRegistry === "function" ? new FinalizationRegistry((free) => free()) : null;
const stagedForces = new WeakMap();
const MODES = { conquer: 1, defend: 2, attack: 3 };
const KINDS = ["", "web", "line", "neck"];
// (The columns' flags: forces.rs.)
const GONE = 1;
const OUT = 2;
const FOUGHT = 4;
const SUPPLIED = 8;
const BACK = 16;
const FACING = 1;
const STOOD = 2;
const PARTS_KEPT = 4;
const WROTE_FACING = 1;
const WROTE_STOOD = 2;
const WROTE_PARTS = 4;
// A formation paints as so many parts of it, abreast across its front (taking.rs PARTS).
export const PARTS = 4;
const takingOf = (run) => {
  let kept = takingKept.get(run);
  if (!kept) {
    const core = forcesCore();
    const taking = core.taking(run.atlas.measure);
    taking.seed(String(run.seed));
    kept = { core, taking, ids: new Map(), texts: [] };
    takingKept.set(run, kept);
    if (letTakingGo) letTakingGo.register(run, taking.free, kept);
  }
  return kept;
};
// A formation's id's number, told the core the first time.
const idNumber = (kept, id) => {
  let number = kept.ids.get(id);
  if (number === undefined) {
    number = kept.ids.size;
    kept.ids.set(id, number);
    kept.texts.push(String(id));
    kept.taking.id(number, String(id));
  }
  return number;
};
// How many nets the run's evenings laid to read narrow ground on (narrow.rs): none in a copy of the war trying a plan.
export const netsLaid = (run) => takingKept.get(run)?.taking.nets() ?? 0;
const releaseTaking = (run) => {
  const kept = takingKept.get(run);
  if (!kept) return;
  takingKept.delete(run);
  if (letTakingGo) letTakingGo.unregister(kept);
  kept.taking.free();
};
// An owner's number for a name as written (the run's ground's, kept by the name: asked of the same few names).
const ownerNumber = (run, owner) => {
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
  return number;
};

export const claimGround = (run) => {
  const { atlas, ground, era, troops } = run;
  const trial = run.fidelity === TRIAL_FIDELITY;
  const kept = takingOf(run);
  const { taking } = kept;
  // (The rules told as the run now stands, and the rows of the relations the day asks of: a copy of the war trying a
  // plan, those of its painters and of whom the story gives a region to; the war, everybody's, for its necks ask who
  // holds each region.)
  const rules = rulesOf(run);
  const ruled = rulesKept.get(run);
  // The formations, as columns.
  let forces = stagedForces.get(kept.core);
  if (!forces) {
    forces = kept.core.forces();
    stagedForces.set(kept.core, forces);
  }
  const count = troops.length;
  // (Each formation's id told the core first: telling one may grow the module's memory, and the columns' views with
  // it would be left behind.)
  const ids = new Uint32Array(count);
  for (let at = 0; at < count; at += 1) ids[at] = idNumber(kept, troops[at].id);
  const c = forces.writeAll(count);
  for (let at = 0; at < count; at += 1) {
    const troop = troops[at];
    c.lng[at] = troop.lng;
    c.lat[at] = troop.lat;
    c.region[at] = troop.region >= 0 ? troop.region : -1;
    const owner = ownerNumber(run, troop.owner);
    c.owner[at] = owner;
    c.flags[at] = (troop.gone ? GONE : 0) | (troop.out ? OUT : 0) | (troop.fought || troop.pinned ? FOUGHT : 0) | (troop.stock > 0 || Boolean(troop.drive) ? SUPPLIED : 0) | (troop.task?.kind === "back" ? BACK : 0);
    c.mode[at] = MODES[troop.mode] ?? 0;
    c.strength[at] = troop.strength;
    c.brush[at] = troop.brush ?? 1;
    c.moved[at] = troop.moved;
    const from = troop.fromRegion >= 0;
    c.fromRegion[at] = from ? troop.fromRegion : -1;
    c.fromLng[at] = from ? troop.fromLng : 0;
    c.fromLat[at] = from ? troop.fromLat : 0;
    c.id[at] = ids[at];
    let flags2 = 0;
    if (troop.facing != null) {
      flags2 |= FACING;
      c.facing[at * 2] = troop.facing[0];
      c.facing[at * 2 + 1] = troop.facing[1];
    }
    if (typeof troop.stood === "string" && troop.stood !== "") {
      const parts = troop.stood.split("|");
      if (parts.length === 3) {
        flags2 |= STOOD;
        for (let k = 0; k < 3; k += 1) c.stood[at * 3 + k] = Number(parts[k]);
      }
    }
    c.laidOn[at] = troop.laidOn;
    c.partDay[at] = troop.partDay;
    if (Array.isArray(troop.partEnds)) {
      if (troop.partEnds.length > PARTS) throw new Error(`A formation keeps the ends of ${troop.partEnds.length} parts; the engine's core keeps ${PARTS}.`);
      flags2 |= PARTS_KEPT;
      c.partCount[at] = troop.partEnds.length;
      for (let k = 0; k < troop.partEnds.length; k += 1) {
        c.partEnds[at * 8 + k * 2] = troop.partEnds[k][0];
        c.partEnds[at * 8 + k * 2 + 1] = troop.partEnds[k][1];
      }
    } else c.partCount[at] = 0;
    c.flags2[at] = flags2;
    if (takes(troop) || reclaims(troop)) rowOf(run, ruled, owner);
  }
  // (Whom the story gives a region to: the rules read whom he is with. And, but in a copy of the war trying a plan,
  // whom each region's holder is with: a neck reads it, of any region it crosses into.)
  for (let region = 0; region < ruled.regions; region += 1) if (ruled.said[region] !== 0) togetherRowOf(run, ruled, ruled.saidTo[region]);
  if (!trial) for (let owner = 1; owner < ruled.owners; owner += 1) togetherRowOf(run, ruled, owner);
  // The day's lines, and (where nothing is filed by squares) the formations by region.
  const links = Array.isArray(run.links) ? run.links : [];
  const filedBySquares = Boolean(run.nearby);
  let indexOf = null;
  if (links.length > 0 || !filedBySquares) {
    indexOf = new Map();
    for (let at = 0; at < count; at += 1) indexOf.set(troops[at], at);
  }
  let linkRegions = 0;
  for (const link of links) linkRegions += link.regions?.length ?? 0;
  const regions = filedBySquares ? 0 : atlas.regions.length;
  let filed = 0;
  if (!filedBySquares) for (const here of run.byRegion?.values() ?? []) filed += here.length;
  const told = taking.size(Boolean(run.linksBy), links.length, linkRegions, regions, filed);
  let k = 0;
  for (let at = 0; at < links.length; at += 1) {
    const link = links[at];
    told.linkA[at] = indexOf.get(link.a);
    told.linkB[at] = indexOf.get(link.b);
    told.linkOffsets[at] = k;
    for (const region of link.regions ?? []) told.linkRegions[k++] = region;
  }
  told.linkOffsets[links.length] = k;
  if (!filedBySquares) {
    k = 0;
    for (let region = 0; region < regions; region += 1) {
      told.byOffsets[region] = k;
      for (const troop of run.byRegion?.get(region) ?? []) told.byList[k++] = indexOf.get(troop);
    }
    told.byOffsets[regions] = k;
  }
  // (The run's filing is of its list as it stood then: the same formations, in the same places, as now.)
  let sheet = 0;
  if (filedBySquares) {
    const things = run.nearby.kept().things;
    if (things.length > count) throw new Error("The formations filed by place are more than the run has.");
    for (let at = 0; at < things.length; at += 1) if (things[at] !== troops[at]) throw new Error("The formations filed by place are not the run's list.");
    sheet = run.nearby.core();
    if (!sheet) throw new Error("The formations filed by place were let go.");
  }
  // Where the lines ended yesterday (run.lineEnds: `${a.id}|${b.id}` -> { day, front, ids }, kept by a checkpoint).
  const ends = [];
  for (const [key, entry] of run.lineEnds ?? []) {
    if (entry.day !== run.day - 1) continue;
    const [a, b] = Array.isArray(entry.ids) ? entry.ids : key.split("|");
    ends.push(idNumber(kept, a), idNumber(kept, b), entry.day, entry.front.length);
    for (const place of entry.front) ends.push(place[0], place[1]);
  }
  taking.lineEnds(ends);
  taking.claim(rules, ground.core(), forces, sheet, [TAKE_KM[era], CONTACT_KM[era], LINK_KM[era], TRIAL_FRONT_OF_BRUSH, run.day, ground.clock(), trial ? 1 : 0]);
  // What each formation keeps, handed back.
  const touched = taking.touched();
  if (touched.length > 0) {
    const back = forces.readAll(count);
    for (let at = 0; at < touched.length; at += 2) {
      const n = touched[at];
      const what = touched[at + 1];
      const troop = troops[n];
      if (what & WROTE_FACING) troop.facing = [back.facing[n * 2], back.facing[n * 2 + 1]];
      if (what & WROTE_STOOD) {
        troop.stood = back.flags2[n] & STOOD ? `${back.stood[n * 3]}|${back.stood[n * 3 + 1]}|${back.stood[n * 3 + 2]}` : "";
        troop.laidOn = back.laidOn[n];
      }
      if (what & WROTE_PARTS) {
        const ends = [];
        for (let part = 0; part < back.partCount[n]; part += 1) ends.push([back.partEnds[n * 8 + part * 2], back.partEnds[n * 8 + part * 2 + 1]]);
        troop.partEnds = ends;
        troop.partDay = back.partDay[n];
      }
    }
  }
  // The claims kept by name, in the order they were made (the holds the core made for new painters named first, as
  // each was first written).
  const claims = taking.claims();
  const firstName = new Map();
  for (let at = 0; at < claims.length; at += 7 + 2 * claims[at + 6]) if (!firstName.has(claims[at])) firstName.set(claims[at], troops[claims[at + 1]].owner);
  ground.learnHolds((owner) => firstName.get(owner) ?? ground.ownerNames()[owner]);
  for (let at = 0; at < claims.length;) {
    const troop = troops[claims[at + 1]];
    const n = claims[at + 6];
    const allowed = [];
    const changed = new Set();
    for (let k2 = 0; k2 < n; k2 += 1) {
      const region = claims[at + 7 + 2 * k2];
      allowed.push(region);
      if (claims[at + 8 + 2 * k2] === 1) changed.add(region);
    }
    ground.claimed(troop.owner, [claims[at + 2], claims[at + 3]], [claims[at + 4], claims[at + 5]], allowed, changed);
    at += 7 + 2 * n;
  }
  // Where the lines ended today (and those of earlier days, which nothing reads, gone). (A copy of the war trying a plan
  // sweeps no lines.)
  const today = trial ? [] : taking.lineEndsOn(run.day);
  if (!trial) run.lineEnds = new Map();
  for (let at = 0; at < today.length;) {
    const a = kept.texts[today[at]];
    const b = kept.texts[today[at + 1]];
    const front = [];
    for (let k2 = 0; k2 < today[at + 3]; k2 += 1) front.push([today[at + 4 + k2 * 2], today[at + 5 + k2 * 2]]);
    run.lineEnds.set(`${a}|${b}`, { day: today[at + 2], front, ids: [a, b] });
    at += 4 + 2 * today[at + 3];
  }
  // The bands laid today.
  const laid = taking.laid();
  run.laidToday = [];
  for (let at = 0; at < laid.length; at += 10) {
    const troop = troops[laid[at]];
    run.laidToday.push({ owner: troop.owner, troop, from: [laid[at + 2], laid[at + 3]], to: [laid[at + 4], laid[at + 5]], km: laid[at + 6], side: laid[at + 7], kind: KINDS[laid[at + 8]], painted: laid[at + 9] === 1 });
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
  // (Whose side each owner is on: the rules' rows, every owner's told.)
  for (const room of ground.roomsClosed(everyRowOf(run), TAKE_KM[era], ROOM_MOST * TAKE_KM[era] * TAKE_KM[era])) {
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

// The net narrow ground is looked for over: its points this share of TAKE_KM apart (2 km in the modern era). (The rest
// of the reading's measures are the core's: narrow.rs.)
const NARROW_OF_TAKE = 1 / 6;
// Ground narrower than the net is read over one this share of its step (narrow.rs FINE_OF_NET).
const FINE_OF_NET = 1 / 8;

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
//                runs on past so many points (NARROW_MOST), or (looked at from
//                beside a band) holds a point deep inside it, it is not narrow,
//                and what the regions' reading makes of it stands
//   empty, and   as fillSurrounded has them: nobody of its side stands on it,
//   in conquer   it is not its side's seat, and what is round it is an advance
//   mode         (or its enemy's own land given back)
//
// What falls, falls as a fill in each region it lies in (ground.js fill): the
// leaves of the ground it held joined to the points of the net found, within
// what was found closed round. No shape is made up for it: its edge is the
// edge of the strokes round it. Noted in run.filled as one, as a pocket is.
//
// The reading is the engine's core's (narrow.rs, the twin of what was here sum for sum): the nets, the floods of a
// side's ground, the slivers read finely, quiet ground left out and read when ground falls near it, and the looks of
// the evening round the day's bands in their order. Where one finds ground shut in, the core stops and says so, and
// this door decides by the pocket rule (fallsAs: the troops, the seat, the story) and lets it fall (the fills, what is
// noted and told), then the core goes on. Who holds a point crosses as its hold, named here as the ground names it.
// One reading an evening: { decide(side, [[lng, lat]...]), edgeOf(to, shape), forget(), looks(), lookAt(lng, lat),
// shut(owner, region, lng, lat) }.
const narrowReader = (run) => {
  const { atlas, ground, relations, holders, era } = run;
  const { measure } = atlas;
  const net = TAKE_KM[era] * NARROW_OF_TAKE;
  const kept = takingOf(run);
  const reading = kept.core.narrow(kept.taking, TAKE_KM[era]);
  // (Let go with the evening: settleGround.)
  const g = ground.core();
  // The rules as they stand, and every owner's rows told: a point of the net may be anybody's, and whom he is with, is
  // hostile to and lets through are asked of him.
  const ready = () => everyRowOf(run);
  // A point's holder as the ground names it (ground.js holderAt).
  const nameOf = (hold, region) => (hold < 0 ? "" : hold ? ground.names()[hold] : holders.holder(region));
  const cellsOf = (numbers, at, count) => {
    const cells = [];
    for (let k = 0; k < count; k += 1) {
      const n = at + k * 6;
      cells.push({ col: numbers[n], row: numbers[n + 1], lng: numbers[n + 2], lat: numbers[n + 3], region: numbers[n + 4], holder: nameOf(numbers[n + 5], numbers[n + 4]) });
    }
    return cells;
  };
  const roundOf = (numbers, at, count) => {
    const round = new Map();
    for (let k = 0; k < count; k += 1) {
      const n = at + k * 5;
      const owner = nameOf(numbers[n + 3], numbers[n + 4]);
      round.set(nameKey(owner), { owner, count: numbers[n + 1], took: numbers[n + 2] === 1 });
    }
    return round;
  };
  // A flood the core found, as it now stands: { index, side, cells, open, capped, round, stepX, stepY, points }.
  const marks = new Map();
  const floodOf = (index) => {
    const numbers = reading.flood(index);
    const [, open, capped, stepX, stepY, count, rounds, points] = numbers;
    const cells = cellsOf(numbers, 8, count);
    const round = roundOf(numbers, 8 + count * 6, rounds);
    const own = numbers.subarray(8 + count * 6 + rounds * 5, 8 + count * 6 + rounds * 5 + points * 2);
    let mark = marks.get(index);
    if (!mark) {
      mark = { fell: false, decided: false };
      marks.set(index, mark);
    }
    return { index, side: cells[0].holder, cells, open: open === 1, capped: capped === 1, round, stepX, stepY, points: Array.from(own), mark };
  };
  const falling = (cells) => {
    const places = new Float64Array(cells.length * 2);
    cells.forEach((cell, at) => {
      places[at * 2] = cell.lng;
      places[at * 2 + 1] = cell.lat;
    });
    reading.falling(ready(), g, places);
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
  // Whether a place lies within ground a look found: a point of its net within a step of it is (as data too, `net`, for
  // the ground's fill to read in the engine's core: ground.js fill).
  const within = (found) => {
    const own = new Set();
    for (let at = 0; at < found.points.length; at += 2) own.add(`${found.points[at]}|${found.points[at + 1]}`);
    const inside = (lng, lat) => {
      const col = Math.floor(lng / found.stepX);
      const row = Math.floor(lat / found.stepY);
      for (let dc = -1; dc <= 2; dc += 1) {
        for (let dr = -1; dr <= 2; dr += 1) {
          if (own.has(`${col + dc}|${row + dr}`)) return true;
        }
      }
      return false;
    };
    inside.net = { lng0: 0, lat0: 0, stepX: found.stepX, stepY: found.stepY, rounded: false, from: -1, to: 2, points: found.points };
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
    found.mark.fell = true;
    falling(found.cells);
    const fallen = { at: run.dateOf(run.day), from: found.side, to, regions: [], whole: [] };
    const inside = within(floodOf(found.index));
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
  // the last point of the net it was found at, beyond what its outline is traced within), is read as finely all along
  // its outline, a little to either side of each of its corners, and falls after it: it is shut in now by the fill and
  // the ring round both.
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
  // Ground of the enemy's narrower than a step of the net, which the net passes between, read finely round a place
  // (narrow.rs fine_look): shut in all round (by its enemy's ground, the sea, a country outside the war), it falls as
  // narrow ground does. "why did it leave '2 single cell slivers'" (the owner, 2026-11-28).
  const fineLook = (owner, lng, lat, near = -1) => {
    if (reading.fineLook(ready(), g, ownerNumber(run, owner), lng, lat, near)) sliver(owner);
  };
  // A sliver the core found shut in: whether it falls, and to whom (fallsAs), and it falls.
  const sliver = (owner, numbers = reading.pending()) => {
    const [, , lng, lat, stepX, stepY, step, count, rounds] = numbers;
    const cells = cellsOf(numbers, 9, count);
    const round = roundOf(numbers, 9 + count * 6, rounds);
    const side = cells[0].holder;
    const own = new Set(cells.map((cell) => `${cell.col}|${cell.row}`));
    const inside = (plng, plat) => {
      const col = Math.round((plng - lng) / stepX);
      const row = Math.round((plat - lat) / stepY);
      for (let dc = -1; dc <= 1; dc += 1) for (let dr = -1; dr <= 1; dr += 1) if (own.has(`${col + dc}|${row + dr}`)) return true;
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
  // Where the core stopped: a flood to decide, or a sliver.
  const resolve = () => {
    const numbers = reading.pending();
    if (numbers[0] === 1) {
      const found = floodOf(numbers[1]);
      const to = fallsTo(found, numbers[2] > 0 ? ground.ownerNames()[numbers[2]] : "");
      if (to) fall(found, to);
    } else if (numbers[0] === 2) sliver(ground.ownerNames()[numbers[1]], numbers);
  };
  // Small ground of the enemy's the day's bands shut in round a place, that is no band's edge (ground.js closeSpecks):
  // read as the tree now holds it (ground.js shutAt), exactly shut in by the painter's own ground, and falls by the
  // pocket rule (fallsAs) as narrow ground does.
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
  // and "" where some of it runs on too far (the regions' reading stands).
  const decide = (side, places) => {
    const read = [];
    let large = false;
    const number = ownerNumber(run, side);
    for (const [lng, lat] of places) {
      const index = reading.floodAt(ready(), g, lng, lat, number, false);
      if (index < 0 || read.some((found) => found.index === index)) continue;
      const found = floodOf(index);
      if (found.open && !found.capped) return "open";
      if (found.capped) large = true;
      read.push(found);
    }
    if (large) return "";
    for (const found of read) {
      if (found.mark.fell || found.mark.decided) continue;
      found.mark.decided = true;
      const to = fallsTo(floodOf(found.index));
      if (to) fall(floodOf(found.index), to);
    }
    return "settled";
  };
  // The looks round the bands laid today, in their order (narrow.rs go_on), each that stops decided here.
  const looks = () => {
    reading.begin(g);
    while (reading.goOn(ready(), g)) resolve();
  };
  const lookAt = (lng, lat) => {
    if (reading.lookAt(ready(), g, lng, lat)) resolve();
  };
  // The small ground the day left shut in (ground.js shutToday), each read where the tree says it lies: who is hostile
  // to whom the rules' rows, every owner's told.
  const shutToday = () => {
    for (const { owner, region, lng, lat } of ground.shutToday(ready())) shut(owner, region, lng, lat);
  };
  // (Ground changed by the regions' reading since: asked again. No point is kept as it was before any ground fell.)
  const forget = () => reading.forget();
  return { looks, lookAt, shut, shutToday, edgeOf, decide, forget, net, release: reading.free };
};

// The narrow ground a band laid today closed round (narrowReader): looked for all round each band laid today that
// makes an edge of what was taken (a formation's outer parts, where one stands, a line's places, the webs between
// them, a neck across a gap), along both its sides a step of the net apart and round both its ends, at rings out from
// its edge (narrow.rs each_look). On the ring hard by the edge the place itself is read, where the net passes beside it
// (a sliver a hair broad); on the rings farther out, the net's nearest point (ground as broad as the net). Only round
// bands that painted something today ("look for narrow ground only from bands that painted that day", the owner's
// list, 2026-12-08), and the ground each lies in (an island of it, its side gone on, is a pocket too); a band with
// none of its enemy's ground within reach of its looks is left out, and read when ground falls near it (quiet ground).
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.71, 0.71], [0.71, -0.71], [-0.71, 0.71], [-0.71, -0.71]];
const closeNarrow = (run, narrow) => {
  narrow.looks();
  // The small ground of anybody's the day left shut in by his enemy's, in the regions changed today and beside them
  // (ground.js shutToday): read where the tree says it lies (narrowReader shut). The looks round a band are a step of the
  // net apart along it, and a gap between two bands shorter than that lay between two of them, never read: an islet of
  // the enemy's inside the front ("no sliver of the enemy's, however small").
  narrow.shutToday();
  // Ground its defenders left today: a pocket of it with nobody in it any more falls tonight, as it would have when the
  // enemy next painted beside it. (Read where each formation that went today began its day, and where each that was
  // destroyed or gave up today stood, in a region with ground taken in it: lookAt.)
  const ended = new Set();
  for (const entry of run.log) if (entry.day === run.day && (entry.k === "destroyed" || entry.k === "surrendered")) ended.add(entry.id);
  for (const troop of run.troops) {
    if (troop.gone ? !ended.has(troop.id) : !(troop.moved >= LEFT_LEAST_KM) || troop.fromRegion < 0) continue;
    const [lng, lat, region] = troop.gone ? [troop.lng, troop.lat, troop.region] : [troop.fromLng, troop.fromLat, troop.fromRegion];
    if (region >= 0 && run.ground.has(region)) narrow.lookAt(lng, lat);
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
  try {
    fillSurrounded(run, painted, narrow);
    if (narrow) closeNarrow(run, narrow);
  } finally {
    narrow?.release();
  }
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
