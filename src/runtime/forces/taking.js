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
//                country is not at war with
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
// Ground nobody walked over is taken only when it is surrounded (fillSurrounded):
// a strip left between two columns that met beyond it, a corner an advance
// went round, however narrow. Formations far apart leave the ground between
// them the enemy's.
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
import { CLEAR_SHARE, CONTACT_KM, FINISH_SHARE, LINK_KM, MOP_UP_DAYS, TAKE_KM } from "./constants.js";
import { drawFrom, kmBetween, localKm, offsetBy, pointBetween } from "./globe.js";
import { enemyNearShape } from "./lines.js";
import { nameKey } from "./parties.js";
import { crossingHeld, networkOf } from "./supply.js";

// Whether a formation's country may take ground in a region: nobody holds it,
// or its holder is one it is at war with, or it is its own side's with ground
// an enemy has taken of it (that is taken back). Never of a region the story
// has settled on somebody it is not with: that stands for the rest of the
// period. And of a region the story is handing from one country to another,
// only by those two and whoever is with either: it is theirs to fight over
// until its date, and nobody else's to take a piece of (director.js).
export const takeable = (run, owner, region) => {
  const { holders, relations, ground } = run;
  const said = run.driven.get(region);
  if (said?.settled && !relations.together(owner, said.to)) return false;
  const holder = holders.holder(region);
  if (said && !said.settled && holder && !relations.together(said.to, holder) && !relations.together(owner, said.to) && !relations.together(owner, holder)) return false;
  if (!holder) return true;
  if (relations.hostile(owner, holder) || relations.hostile(owner, holders.land(region))) return true;
  return relations.together(owner, holder) && ground.has(region) && ground.shareOf(region, (name) => relations.hostile(owner, name)) > 0;
};
// Whether a formation of a country that is defending or attacking takes ground back in a region: it is its own
// side's in the records and an enemy has taken ground of it, or it is its side's lawfully (its sovereign) and an
// enemy holds it in the records (an occupation). Never where anybody but its side and its enemies holds ground (a
// third country's part of it stays that country's), and never where the story has spoken (director.js). Its band
// there covers its side's ground and the enemy's: the one is its own already, the other is taken back.
export const reclaimable = (run, owner, region) => {
  const { holders, relations, ground } = run;
  if (run.driven.has(region)) return false;
  const holder = holders.holder(region);
  if (!holder) return false;
  const ours = (name) => Boolean(name) && relations.together(owner, name);
  if (ground.has(region)) {
    for (const entry of ground.sharesOf(region).values()) {
      if (entry.owner && entry.share > 0 && !ours(entry.owner) && !relations.hostile(owner, entry.owner)) return false;
    }
  }
  if (ours(holder)) return ground.has(region) && ground.shareOf(region, (name) => relations.hostile(owner, name)) > 0;
  return ours(holders.sovereign(region)) && relations.hostile(owner, holder);
};
// Whether a region is wholly its own side's: held by it in the records, with nothing of it taken by an enemy.
export const whollyOurs = (run, owner, region) => {
  const { holders, relations, ground } = run;
  const holder = holders.holder(region);
  if (!holder || !relations.together(owner, holder)) return false;
  return !ground.has(region) || !(ground.shareOf(region, (name) => relations.hostile(owner, name)) > 0);
};

// Who a region goes to when `taker` has taken it.
const captorOf = (run, taker, region) => {
  const { holders, relations } = run;
  const lawful = holders.sovereign(region);
  if (lawful && nameKey(lawful) !== nameKey(taker) && !holders.isGroup(taker) && relations.together(taker, lawful) && !relations.together(lawful, holders.holder(region))) return lawful;
  return taker;
};

// A region is handed over in the world's records. Tells the run each change as
// the game applies them (a `control` of the land, a `groupTake` or
// `groupRelease` of an area), and lets the region's bands go: all of it is its
// new holder's.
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
  const flip = { day: run.day, date: run.dateOf(run.day), regionId: id, name: atlas.regions[region].name, towns: run.townsOf(region), capital: run.capitalIn(region), by, how };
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
  ground.drop(region);
  ground.touch(region);
  // Its new holder lays its own line through it from nothing, and the lines of the one who lost it are cut.
  run.level[region] = 0;
  run.networksStale = true;
  run.cutOff.delete(region);
  run.say({ k: how, region: id, name: atlas.regions[region].name, from: before, to: after, by: taker, towns: run.townsOf(region) });
  return true;
};

// A region no longer fought over is settled: what each holds of it is its own, as the war left it. Each holder's
// ground in it is traced into one outline (ground.js trace) in place of the strokes it was painted with, before
// anything changes; the records follow whoever holds the most of it (a change of hands, "settled"); and every
// holder but the one the records then name keeps its ground as a part (ground.settle). So the border stays where
// the war left it, wherever that is, and is the border of the game from then on, not a picture of a war.
const settleRegion = (run, region, present) => {
  const { ground, holders } = run;
  const holder = holders.holder(region);
  const first = (one, other) => other.share - one.share
    || (nameKey(one.owner) === nameKey(holder) ? -1 : nameKey(other.owner) === nameKey(holder) ? 1 : nameKey(one.owner) < nameKey(other.owner) ? -1 : 1);
  const [most] = [...present].sort(first);
  const parts = present.map((entry) => ({ owner: entry.owner, shape: ground.trace(region, entry.owner) }));
  if (nameKey(most.owner) !== nameKey(holder)) changeHands(run, region, most.owner, [], "settled");
  const now = holders.holder(region);
  ground.settle(region, parts.filter((part) => nameKey(part.owner) !== nameKey(now)));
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

// Whether a formation takes ground today: it is conquering, on land, not broken, and has supply.
export const takes = (troop) => !troop.gone && !troop.out && troop.region >= 0 && troop.mode === "conquer" && (troop.stock > 0 || Boolean(troop.drive));
// Whether a formation takes back ground of its side's today (reclaimable): it is defending or attacking, on land,
// not broken nor withdrawing (leaving, it takes nothing back on its way), and has supply.
export const reclaims = (troop) => !troop.gone && !troop.out && troop.region >= 0 && (troop.mode === "defend" || troop.mode === "attack") && troop.task?.kind !== "back" && (troop.stock > 0 || Boolean(troop.drive));

// The least breadth of ground that is taken at all, in kilometres.
const HOLD_LEAST_KM = 2;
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
  // (The bands laid today, for the narrow ground they close round to be looked for: closeNarrow.)
  run.laidToday = [];
  // How broad a formation's brush is: TAKE_KM, the front a formation of its time can hold, where it is alone;
  // crowded by its own side's abreast of it, about half the way to the nearest of them across its way (so that a
  // line of them paints its whole front and no more, and two that go abreast leave no strip between them), and
  // never under half of TAKE_KM; less for a worn one. (The old engine's troops had theirs so: "a troop among
  // hundreds paints a strip and not a province".) One ahead of it or behind it on its way holds no front beside
  // it: a hundred formations sent along a way in lanes 19 km apart were crowded by those of their own lane, 8 to 10
  // km ahead or behind, painted at half of TAKE_KM, 7 km to each side, and left a strip of Mexico 5 km broad
  // between every two lanes (2026-11-27).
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
    return brush * Math.max(0.6, Math.sqrt(troop.strength / 100));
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
  const lay = (troop, from, to, km, inner = false, side = 0) => {
    const reach = km + kmBetween(from[0], from[1], to[0], to[1], measure);
    const regions = atlas.regionsNear(from[0], from[1], reach).filter((region) => mayPaint(troop, region) && ground.reaches(region, from, to, km));
    if (regions.length === 0) return;
    ground.claim(troop.owner, from, to, km, regions);
    if (!inner) run.laidToday.push({ owner: troop.owner, from, to, km, side });
  };
  // What a part of a formation does on a day, by chance from the run's seed: a number from 0 to 1. (Standing, the
  // same every day: what it holds where it stands is the same ground, laid again over itself.)
  const chance = (troop, part, day, what) => drawFrom(`${run.seed}|paint|${troop.id}|${part}|${day}|${what}`);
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
    // (Nowhere near ground it may paint in: nothing to do.)
    const most = base * PAINT_REACH_MOST + length;
    if (!atlas.regionsNear(here[0], here[1], most).some((region) => mayPaint(troop, region))) continue;
    const own = breadthOf(troop, fx, fy);
    const enemy = enemyNearShape(run, troop.owner, [here], own + contact);
    // (In contact it holds half way to the enemy and no more; out of contact it keeps clear of him.)
    const km = troop.fought || troop.pinned ? Math.min(own, enemy / 2) : Math.min(own, Math.max(own * 0.5, enemy - contact / 2));
    // (Locked together with the enemy at a few kilometres, it takes nothing new: a patch too small to hold is none.)
    if (km < HOLD_LEAST_KM) continue;
    const placeOf = (place, aside, lead) => offsetBy(place[0], place[1], fy * aside + fx * lead, -fx * aside + fy * lead, measure);
    // (Where it stands and how broadly, kept with it through the run: standing so again tomorrow, it lays the same.)
    const still = going ? "" : `${Math.round(here[0] * 1e4)}|${Math.round(here[1] * 1e4)}|${Math.round(km * 10)}`;
    const again = Boolean(still) && still === troop.stood;
    // (Standing where it stood, as broadly, with nothing of the enemy's laid near it since it last laid its own: what
    // it holds is as it was, and laying it again would change nothing.)
    const enemyOf = (name) => run.relations.hostile(troop.owner, name);
    if (again && !atlas.regionsNear(here[0], here[1], most).some((region) => ground.laidSince(region, troop.laidOn, enemyOf))) continue;
    troop.stood = still;
    troop.laidOn = ground.clock();
    for (let part = 0; part < PARTS; part += 1) {
      const slot = (part - (PARTS - 1) / 2) * PART_SPACING;
      const asideOf = (day) => (slot + (chance(troop, part, day, "aside") * 2 - 1) * PART_STRAY) * km;
      if (!going) {
        // Standing: a band of no length round its own place across its front.
        const at = placeOf(here, asideOf(-1), 0);
        lay(troop, at, at, km * (PART_REACH_LEAST + PART_REACH_MORE * chance(troop, part, -1, "reach")), again);
        continue;
      }
      const leadOf = (day) => (chance(troop, part, day, "lead") * 2 - 1) * PART_LEAD * km;
      const from = placeOf(start, asideOf(run.day - 1), leadOf(run.day - 1));
      const to = placeOf(here, asideOf(run.day), leadOf(run.day));
      const reach = km * (PART_REACH_LEAST + PART_REACH_MORE * chance(troop, part, run.day, "reach"));
      // Its way through the day is its own: it wanders to one side and the other of the straight way, the more
      // the farther it goes, bending at a place or a few (nobody marches a ruled line).
      const pieces = Math.min(PART_BENDS_MOST + 1, Math.max(2, Math.ceil(length / (PART_BEND_EVERY * km))));
      let before = from;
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
        lay(troop, before, next, reach, part > 0 && part < PARTS - 1, part === 0 ? -1 : 1);
        before = next;
      }
    }
  }
};

// Samples of a region this many of their own spacings apart are one piece of ground.
const PIECE_NEAR = 1.8;
// A crossing counts for a piece of ground when it is no farther from it than this (and no nearer than the spacing asks).
const CROSSING_NEAR_KM = 30;
// Ground of one side joined over more than this many pieces and regions is no pocket: it is a country.
const SURROUNDED_MOST = 40;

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
// it held, and the ground between them as far as the strokes round it. No
// shape is made up for it ("why is it using circles like that at all", the
// owner, 2026-11-15): where the run is to be drawn its outline is traced by
// the ground's own rule (ground.js traceFill). The whole of it is noted in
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
        const key = `${Math.floor(((places[at * 2] - origin[0]) * kx) / spacing)}|${Math.floor(((places[at * 2 + 1] - origin[1]) * ky) / spacing)}`;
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
        for (const at of read.filed.get(`${cx + dx}|${cy + dy}`) ?? []) {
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
      // (A seat it has lost is no seat: then what it holds most of is.)
      const known = run.capitalRegionOf(start.holder);
      const seat = known >= 0 && relations.together(holders.holder(known), start.holder) ? known : -1;
      const town = seat >= 0 ? run.townsIn(seat).find((entry) => entry.capital) ?? null : null;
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
        // (The pieces of one region in it fall as one fill.)
        const part = parts.get(node.region) ?? { places: [], from: new Set() };
        part.places.push(...node.members);
        part.from.add(node.holder);
        parts.set(node.region, part);
      }
      for (const [region, part] of [...parts].sort((one, other) => one[0] - other[0])) {
        // (Its outline traced for the map where the run is to be drawn, forcesApply.js: ground.js traceFill.)
        const made = ground.fill(to, region, part.places, [...part.from], { outline: run.drawFills });
        if (!made) continue;
        fallen.regions.push(atlas.regions[region].id);
        if (made.shape?.length > 0) run.fillsMade.push({ pocket: run.filled.length, region: atlas.regions[region].id, shape: made.shape });
      }
      if (fallen.regions.length > 0) run.filled.push(fallen);
      narrow?.forget();
      run.say({ k: "pocket", region: atlas.regions[area[0].region].id, name: atlas.regions[area[0].region].name, from: start.holder, to, regions: [...new Set(area.map((node) => atlas.regions[node.region].id))] });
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
// places of the region's own that lie in it, if any, and its outline TRACED
// over the ground it held (outline.js, by ground.js's own rule), within a step
// of the net of the points found. No shape is made up for it: the outline is
// the edge of the strokes round it. Noted in run.filled as one, as a pocket is.
// One reading an evening: { look(owner, lng, lat), decide(side, [[lng, lat]...]) }.
const narrowReader = (run) => {
  const { atlas, ground, relations, holders, era } = run;
  const { measure } = atlas;
  const net = TAKE_KM[era] * NARROW_OF_TAKE;
  // The net is laid in degrees, a step across as broad as one up at the whole degree of latitude it is laid for:
  // one net to each such degree, so that two looks near each other share their points.
  const nets = new Map();
  // (The region each point of a net lies in never changes: kept for the run, as the map's own shapes are.)
  if (!run.netRegions) run.netRegions = new Map();
  const netFor = (lat) => {
    const degree = Math.round(lat);
    let made = nets.get(degree);
    if (!made) {
      const stepX = offsetBy(0, degree, net, 0, measure)[0];
      const stepY = offsetBy(0, degree, 0, net, measure)[1] - degree;
      if (!run.netRegions.has(degree)) run.netRegions.set(degree, new Map());
      made = { degree, stepX, stepY, cells: new Map(), of: new Map(), regions: run.netRegions.get(degree) };
      nets.set(degree, made);
    }
    return made;
  };
  const SPAN = 1 << 22;
  const keyOf = (col, row) => (col + SPAN / 2) * SPAN + (row + SPAN / 2);
  // Who holds a point of a net, and its region: { holder ("" in the sea or off the map), region }.
  const cellOf = (grid, col, row) => {
    const key = keyOf(col, row);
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
          const entry = found.round.get(nameKey(cell.holder)) ?? { owner: cell.holder, count: 0 };
          entry.count += 1;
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
  const within = (found) => (lng, lat) => {
    const { grid } = found;
    const col = Math.floor(lng / grid.stepX);
    const row = Math.floor(lat / grid.stepY);
    for (let dc = -NARROW_WITHIN_STEPS; dc <= NARROW_WITHIN_STEPS + 1; dc += 1) {
      for (let dr = -NARROW_WITHIN_STEPS; dr <= NARROW_WITHIN_STEPS + 1; dr += 1) {
        if (grid.of.get(keyOf(col + dc, row + dr)) === found.index) return true;
      }
    }
    return false;
  };
  // Whether ground a look found is a pocket, and falls: to whom, or "".
  const fallsTo = (found) => {
    const { side, cells } = found;
    if (found.open || found.round.size === 0) return "";
    const inside = within(found);
    // Nobody of its side stands on it.
    for (const troop of run.troops) {
      if (troop.gone || !relations.together(troop.owner, side) || troop.region < 0) continue;
      if (relations.together(ground.holderAt(troop.lng, troop.lat, troop.region), side) && inside(troop.lng, troop.lat)) return "";
    }
    // Not its side's seat: the part of the region its capital stands on, or, with no seat known (or one it has
    // lost), the most of what it holds.
    const known = run.capitalRegionOf(side);
    const town = known >= 0 && relations.together(holders.holder(known), side) ? run.townsIn(known).find((entry) => entry.capital) ?? null : null;
    if (town && inside(town.lng, town.lat) && relations.together(ground.holderAt(town.lng, town.lat, known), side)) return "";
    if (!town && cells.length * net * net >= 0.5 * landOf(side)) return "";
    const to = [...found.round.values()].sort((one, other) => other.count - one.count || (nameKey(one.owner) < nameKey(other.owner) ? -1 : 1))[0].owner;
    const regions = [...new Set(cells.map((cell) => cell.region))];
    // Its own land given back needs nobody to march for it; anything else needs the enemy round it to be conquering near it.
    const homecoming = regions.every((region) => relations.together(to, holders.sovereign(region)));
    const middle = cells[cells.length >> 1];
    const span = Math.sqrt(cells.length) * net;
    if (!homecoming && !conquering.some((troop) => relations.together(troop.owner, to) && kmBetween(troop.lng, troop.lat, middle.lng, middle.lat, measure) <= LINK_KM[era] + span)) return "";
    // (Where the story has said who a region goes to, it is the story's: director.js.)
    if (regions.some((region) => !takeable(run, to, region) || (run.driven.get(region) && !relations.together(to, run.driven.get(region).to)))) return "";
    return to;
  };
  // It falls: in each region it lies in, as one fill.
  const fall = (found, to) => {
    found.fell = true;
    const fallen = { at: run.dateOf(run.day), from: found.side, to, regions: [], whole: [] };
    const inside = within(found);
    const byRegion = new Map();
    for (const cell of found.cells) {
      const entry = byRegion.get(cell.region) ?? { starts: [], from: new Set() };
      entry.starts.push([cell.lng, cell.lat]);
      entry.from.add(cell.holder);
      byRegion.set(cell.region, entry);
    }
    for (const [region, entry] of [...byRegion].sort((one, other) => one[0] - other[0])) {
      // (The places of the region's own that lie in it, held by its side.)
      const places = [];
      const all = samplesOf(atlas, region);
      for (let place = 0; place < all.length / 2; place += 1) {
        const lng = all[place * 2];
        const lat = all[place * 2 + 1];
        if (inside(lng, lat) && relations.together(ground.holderAt(lng, lat, region), found.side)) places.push(place);
      }
      // (Its outline traced where the run is to be drawn, as a pocket's is; and always where it holds none of the
      // region's places, as narrow ground may not: its outline is then all it holds.)
      const traced = run.drawFills || places.length === 0;
      const made = ground.fill(to, region, places, [...entry.from], traced ? { outline: true, starts: entry.starts, within: inside, areaKm2: entry.starts.length * net * net } : {});
      if (!made) continue;
      fallen.regions.push(atlas.regions[region].id);
      if (run.drawFills && made.shape?.length > 0) run.fillsMade.push({ pocket: run.filled.length, region: atlas.regions[region].id, shape: made.shape });
    }
    if (fallen.regions.length === 0) return;
    run.filled.push(fallen);
    const first = found.cells[0].region;
    run.say({ k: "pocket", region: atlas.regions[first].id, name: atlas.regions[first].name, from: found.side, to, regions: fallen.regions });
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
  const look = (owner, lng, lat) => {
    const grid = netFor(lat);
    const seed = cellOf(grid, Math.round(lng / grid.stepX), Math.round(lat / grid.stepY));
    if (!seed.holder || grid.of.has(seed.key) || !relations.hostile(owner, seed.holder) || !ground.has(seed.region)) return;
    const found = flood(grid, seed);
    const to = fallsTo(found);
    if (to) fall(found, to);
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
  // (Ground changed by the regions' reading since: asked again.)
  const forget = () => nets.clear();
  return { look, decide, forget, net };
};

// The narrow ground a band laid today closed round (narrowReader): looked for from just beyond the edges of what a
// formation took today. Standing, all round each of its parts' places. Going, along the outer side of each of its
// two outer parts' bands every two steps of the net, ends and all, and ahead of it (the rest of what it took lies
// under its own ground, today's or what it took before).
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.71, 0.71], [0.71, -0.71], [-0.71, 0.71], [-0.71, -0.71]];
const closeNarrow = (run, narrow) => {
  const { measure } = run.atlas;
  const { net, look } = narrow;
  for (const { owner, from, to, km, side } of run.laidToday ?? []) {
    const out = km + net;
    if (!side) {
      for (const [dx, dy] of AROUND) {
        const [lng, lat] = offsetBy(from[0], from[1], dx * out, dy * out, measure);
        look(owner, lng, lat);
      }
      continue;
    }
    const [ex, ey] = localKm(to[0], to[1], from[0], from[1], measure);
    const length = Math.sqrt(ex * ex + ey * ey) || 1;
    // (Across the way to that side, east and north; and ahead.)
    const ax = (side * ey) / length;
    const ay = (-side * ex) / length;
    const pieces = Math.ceil(length / (2 * net));
    for (let piece = 0; piece <= pieces; piece += 1) {
      const along = pointBetween(from[0], from[1], to[0], to[1], piece / pieces, measure);
      const [lng, lat] = offsetBy(along[0], along[1], ax * out, ay * out, measure);
      look(owner, lng, lat);
    }
    for (const [ahead, aside] of [[1, 0], [0.71, 0.71]]) {
      const [lng, lat] = offsetBy(to[0], to[1], ((ahead * ex) / length + aside * ax) * out, ((ahead * ey) / length + aside * ay) * out, measure);
      look(owner, lng, lat);
    }
  }
};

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
        ground.claim(said.to, record.at, record.at, 3 * record.spanKm, [region]);
      }
      continue;
    }
    const holder = holders.holder(region);
    const present = [...ground.sharesOf(region).values()].filter((entry) => entry.owner && entry.share > 0);
    // Nothing of anyone else's on it: all of it is its holder's in the records.
    if (present.every((entry) => nameKey(entry.owner) === nameKey(holder))) {
      ground.drop(region);
      continue;
    }
    // Fought over: two of those holding ground in it are at war, or one of them has an enemy standing in it.
    const fought = present.some((one) => present.some((other) => relations.hostile(one.owner, other.owner)))
      || standingIn(region, (owner) => present.some((entry) => relations.hostile(owner, entry.owner))).length > 0;
    if (!fought) {
      if (!ground.settled(region)) settleRegion(run, region, present);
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
    const taken = shares.reduce((sum, entry) => sum + entry.share, 0);
    if (holder && taken <= CLEAR_SHARE && standingIn(region, (owner) => relations.hostile(owner, holder)).length === 0) ground.drop(region);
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

  const narrow = narrowReader(run);
  fillSurrounded(run, painted, narrow);
  closeNarrow(run, narrow);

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
      run.captures.push({ day: run.day, date: run.dateOf(run.day), town: town.name, capital: town.capital, regionId: atlas.regions[region].id, name: atlas.regions[region].name, from: before, to: holder });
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
      run.say({ k: "line-lost", line: line.id, name: line.name, owner: line.owner, stretch, to: holder });
    }
  }
};
