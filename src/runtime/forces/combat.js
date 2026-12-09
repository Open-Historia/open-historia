/*! Open Historia — forces: a day's fighting © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The old engine fought at a table for two: a battlefield had two sides, and
// every rule of the fight was a side effect of each troop steering by itself
// over cells. Here a fight is between formations, wherever on the map they
// are, and it is asked of each pair:
//
//   who fights     two formations whose owners are at war, in contact
//                  (CONTACT_KM), fight when either means to: one that is
//                  conquering or attacking (its mode: state.js). Two that
//                  only hold stand and watch each other. One stopped at the
//                  enemy's line (lines.js) fights the nearer of the two
//                  formations that hold that stretch, however far off it
//                  stands, and finds it the weaker the longer the stretch.
//                  Any number of countries can be in one fight, each against
//                  its own enemies
//   how many       no more than FRONTAGE formations bear on one in a day: the
//                  strongest do, the rest wait behind. A mass does not shorten
//                  a fight past that
//   what it costs  each formation's weight (its strength, its kind, its
//                  country's quality, its unit type, its supply and how tired
//                  it is) is shared among those it presses, and weighed
//                  against what each stands against it with (its own strength,
//                  and more for one standing its ground: behind works, a
//                  fortified line, hard ground, and with the defender's edge).
//                  The one pressed loses by the square root of the odds
//                  against it; each that pressed it, where it stood and fought
//                  back, pays half again by the square root of the odds the
//                  other way (FIGHT_LOSS). Fortune moves each blow a little,
//                  drawn from the run's seed
//   which way      a formation in a fight faces the enemy it fights, or
//                  straight out from its line, and keeps that front while the
//                  fight goes on: struck by one come round beside it, or
//                  behind it, it stands the worse, and its works count only
//                  against a blow at its front
//   ground given   one pressed at long odds by those that mean to take its
//                  ground gives ground in contact, by the odds, before it
//                  breaks, and they come on after it (giveGround)
//   who gives way  a formation worn below BREAK_AT falls back toward ground its
//                  own side holds (unless told to stand to the last), and is
//                  harried while the enemy stays on it. One worn to nothing is
//                  gone: destroyed, or made prisoner where it had no way out
//   at a line      a formation barred by a fortified line and meaning to pass
//                  assaults the stretch in its way and fights whoever mans it,
//                  and pays for every day of it (works.js)
//
// Nothing here takes ground (the ground given is taken by those that walk onto it: taking.js). A fight can be about
// nothing but the fight.
//
// The fight itself is the engine's core's (crates/forces-core fight.rs, the twin of what was here sum for sum): the
// pairs, how many bear on one, which way each faces, every blow and what each costs, in two calls a day; this file is its
// door. What each formation fights with is told it as numbers made by the formulae below (attackOf, defenceOf and what
// standing its ground adds, presses, thinOf), which the commanders' planning reads as well. What follows the toll (the
// lines worn, losses taken, breaking, the battles told, ground given) is still here.
//
// Pure, and runs in bare node.

import { findRoute } from "./atlas.js";
import { ADVANCE_KM, ATTACK_COST, ATTACK_STOP, BREAK_AT, CONTACT_KM, DEFENDER_EDGE, FIGHT_LOSS, STILL_EDGE, STILL_KM, GIVE_FROM_ODDS, GIVE_GAIN, GIVE_SOFTNESS, FLANK_REAR_COS, FLANK_SIDE_COS, FLANKED_DEFENCE, FRONTAGE, SURROUNDED_DEFENCE, KIND_ATTACK, KIND_DEFENCE, LINE_FULL_KM, LUCK, ODDS_LEAST, ODDS_MOST, POCKET_ATTACK, POCKET_DEFENCE, PURSUIT_SHARE, STARVED_ATTACK, STARVED_DEFENCE, STRAIT_ATTACK, TERRAIN_DEFENCE_PER_LEVEL, THIN_LEAST, assaultLossPerDay } from "./constants.js";
import { guardLeft, punchLeft } from "./conditions.js";
import { kmBetween, localKmAround, offsetBy } from "./globe.js";
import { mayStand } from "./march.js";
import { worldOf } from "./core/worlds.js";
import { idOf, ownerNumberOf, rulesFor, tellDayOf } from "./taking.js";
import { keepRunApart } from "./separation.js";
import { DRIVE_TILT } from "./tilt.js";
import { stockFactor } from "./supply.js";
import { barrierBetween, siegeWorth, wearLines, worksDefence } from "./works.js";

const tiredFactor = (troop) => punchLeft(troop.tired);
// Shut in a pocket a formation fights at a share of itself (pockets.js).
const pocketed = (troop, share) => (troop.cornered === "pocket" ? share : 1);
// What a formation brings to a fight it presses, before it is shared out.
// (And the sky over it: close support where its side holds it, air.js; and shut in a pocket it fights weaker, pockets.js.)
export const attackOf = (troop) => (troop.strength / 100) * troop.attack * troop.quality * (KIND_ATTACK[troop.kind] ?? 1) * stockFactor(troop, STARVED_ATTACK) * tiredFactor(troop) * (troop.airPunch ?? 1) * pocketed(troop, POCKET_ATTACK);
// What standing its ground adds to what it takes to hurt a formation: a defender's readiness (troops at ease are caught
// as they are: the ground helps them, a defender's readiness does not), its works or its line, and its ground (the
// region's type and the scenario's hard ground over it, conditions.js groundOf). [ready, works, ground].
export const standingOf = (run, troop) => [
  troop.mode === "ease" ? 1 : DEFENDER_EDGE,
  worksDefence(Math.max(troop.works, troop.lineLevel)),
  troop.region < 0 ? 1 : run.groundDefence ? run.groundDefence[troop.region] : 1 + TERRAIN_DEFENCE_PER_LEVEL * run.terrain[troop.region],
];
// What it takes to hurt a formation: standing its ground (behind its works or its line, on its ground), or met in the
// open. (Tired, it stands a little less well: conditions.js guardLeft. Its own side's aircraft over it, air.js, and shut
// in a pocket, pockets.js, it stands the better and the worse.) Struck from beside or behind it stands the worse, and
// its works count for nothing: that the day's fight works out with the way it faces (fight.rs side_of, defence_of).
export const defenceOf = (run, troop, standing) => {
  const base = troop.toughness * (KIND_DEFENCE[troop.kind] ?? 1) * stockFactor(troop, STARVED_DEFENCE) * guardLeft(troop.tired) * (troop.airGuard ?? 1) * pocketed(troop, POCKET_DEFENCE);
  if (!standing) return base;
  const [ready, works, ground] = standingOf(run, troop);
  return base * ready * works * ground;
};

// Whether a formation could press a fight at all, whatever it means to do: not gone or falling back, and not worn
// down or out of supply, unless the story has sent it (director.js).
export const mayPress = (troop) => !troop.gone && !troop.out && ((troop.stock > 0 && troop.strength >= ATTACK_STOP) || Boolean(troop.drive));
// Whether a formation means to fight one it is in contact with: it could, it is conquering or attacking, and it is not
// breaking off.
export const presses = (troop) => mayPress(troop) && troop.task.kind !== "back" && (troop.mode === "conquer" || troop.mode === "attack");

// What a formation holding a stretch of line is worth where the line is struck: all of itself on a stretch
// it can hold in full, less the longer the stretch is.
export const thinOf = (era, km) => Math.max(THIN_LEAST, Math.min(1, LINE_FULL_KM[era] / Math.max(1, km)));

// Where a broken formation makes for: the nearest ground its own side holds
// and supplies that it can get to without crossing the enemy's. null where
// there is none (it is cut off, and stands).
export const refugeOf = (run, troop) => {
  const { atlas, holders, relations } = run;
  if (troop.region < 0) return null;
  const friendly = (region) => relations.together(troop.owner, holders.holder(region));
  let best = null;
  let least = Infinity;
  const seen = new Set([troop.region]);
  let edge = [troop.region];
  for (let step = 0; step < 6 && edge.length > 0 && !best; step += 1) {
    const next = [];
    for (const region of edge) {
      for (const at of atlas.regions[region].links) {
        const link = atlas.links[at];
        const other = link.a === region ? link.b : link.a;
        if (seen.has(other)) continue;
        seen.add(other);
        if (!friendly(other)) continue;
        next.push(other);
        // Not one with the enemy standing in it.
        if ((run.byRegion.get(other) ?? []).some((there) => !there.gone && relations.hostile(troop.owner, there.owner))) continue;
        const place = atlas.regions[other].at;
        const km = kmBetween(troop.lng, troop.lat, place[0], place[1], atlas.measure);
        if (km < least) {
          least = km;
          best = place;
        }
      }
    }
    edge = next;
  }
  if (!best) return null;
  const way = findRoute(atlas, { lng: troop.lng, lat: troop.lat, region: troop.region }, { lng: best[0], lat: best[1] }, { enter: (region) => region === troop.region || friendly(region) });
  return way ? best : null;
};

// The day's fight in the engine's core (fight.rs): every pair in contact of which one means to fight (a formation idle
// today looks for nobody, and one that has come within contact of it since is found by his own looking), those barred
// at the enemy's line (who fight the nearer of the two that hold that stretch of it, the thinner there the longer the
// stretch) and those assaulting a stretch of a fortified line (who fight whoever mans it); no more than FRONTAGE pressing
// on one, the strongest; which way each faces (kept from day to day while it stays in the fight; coming into one it faces
// the enemies it fights by what each brings, and standing in a line with its own side's it faces straight out from that
// line); every blow (what the one pressing brings, its share of itself where it presses more than one, the stronger
// where it did not advance yesterday, blunted by its weather and across a strait, against what the one pressed stands
// with, the less where struck from beside or behind); and what each costs (a day's loss at even odds by the square root
// of the odds, the one pressed by the odds against it, and those that pressed it, where it stood and fought back,
// ATTACK_COST times what the odds the other way come to, shared among them by what each brought; fortune moves each blow
// a little, drawn from the run's seed; what the story has said is to happen tilts what is lost: director.js).
// Back: { live, struck, blows, toll, noted }, as fightDay read them.
const fightInCore = (run) => {
  const { atlas, troops } = run;
  const count = troops.length;
  const regionCount = atlas.regions.length;
  // Every owner's number first, the rules with the rows of those in the field told, every id, and the day's lines.
  const owners = new Uint32Array(count);
  const sides = new Set();
  for (let at = 0; at < count; at += 1) {
    owners[at] = ownerNumberOf(run, troops[at].owner);
    if (!troops[at].gone) sides.add(owners[at]);
  }
  const { taking, rules } = rulesFor(run, sides);
  const ids = new Uint32Array(count);
  for (let at = 0; at < count; at += 1) ids[at] = idOf(run, troops[at].id);
  tellDayOf(run);
  const atOf = new Map();
  for (let at = 0; at < count; at += 1) atOf.set(troops[at], at);
  const numbers = [CONTACT_KM[run.era], FRONTAGE, STILL_EDGE, STRAIT_ATTACK, FIGHT_LOSS, ATTACK_COST, ODDS_LEAST, ODDS_MOST, LUCK, DRIVE_TILT, PURSUIT_SHARE, FLANK_REAR_COS, FLANK_SIDE_COS, FLANKED_DEFENCE, SURROUNDED_DEFENCE, run.day];
  // (The formations by region, as the run filed them.)
  numbers.push(regionCount);
  const filed = [];
  for (let region = 0; region < regionCount; region += 1) {
    numbers.push(filed.length);
    for (const troop of run.byRegion.get(region) ?? []) filed.push(atOf.get(troop));
  }
  numbers.push(filed.length, filed.length, ...filed);
  const barred = [];
  const walls = [];
  for (let at = 0; at < count; at += 1) {
    const troop = troops[at];
    if (troop.barred) barred.push(at, atOf.get(troop.barred.holder), thinOf(run.era, troop.barred.link.km));
    if (troop.wall && !troop.wall.line.open[troop.wall.stretch]) {
      const garrison = troop.wall.line.garrison[troop.wall.stretch];
      walls.push(at, garrison.length);
      for (const defender of garrison) walls.push(atOf.get(defender));
    }
  }
  numbers.push(barred.length / 3, ...barred, walls.length, ...walls);
  const fight = taking.fight;
  fight.size(count, regionCount);
  let c = fight.columns(count, regionCount);
  for (let at = 0; at < count; at += 1) {
    const troop = troops[at];
    c.lng[at] = troop.lng;
    c.lat[at] = troop.lat;
    c.region[at] = troop.region >= 0 ? troop.region : -1;
    c.owner[at] = owners[at];
    c.id[at] = ids[at];
    c.flags[at] = (troop.gone ? 1 : 0) | (troop.out ? 2 : 0) | (troop.idle ? 4 : 0) | (troop.rested ? 8 : 0) | (troop.drive ? 16 : 0) | (presses(troop) ? 32 : 0);
  }
  const world = worldOf(atlas);
  const members = fight.pairs(world, rules, numbers.map(Number));
  // What those in a pair fight with: by the formulae the commanders read too.
  c = fight.columns(count, regionCount);
  const skyKnown = new Uint8Array(regionCount);
  for (let k = 1; k <= members[0]; k += 1) {
    const at = members[k];
    const troop = troops[at];
    c.strength[at] = troop.strength;
    c.attack[at] = attackOf(troop);
    c.defence[at] = defenceOf(run, troop, false);
    const [ready, works, ground] = standingOf(run, troop);
    c.ready[at] = ready;
    c.works[at] = works;
    c.ground[at] = ground;
    c.frontX[at] = troop.front ? troop.front[0] : NaN;
    c.frontY[at] = troop.front ? troop.front[1] : NaN;
    c.frontDay[at] = Number.isFinite(troop.frontDay) ? troop.frontDay : NaN;
    const region = troop.region;
    if (region >= 0 && skyKnown[region] === 0) {
      skyKnown[region] = 1;
      c.sky[region] = typeof run.sky === "function" ? run.sky(region).attack : 1;
    }
  }
  const out = fight.strike(world, rules, run.dateOf(run.day));
  // What it did, as fightDay reads it.
  let k = 0;
  const live = [];
  const struck = [];
  const noted = new Map();
  const liveCount = out[k++];
  for (let at = 0; at < liveCount; at += 1, k += 7) {
    const pair = { a: troops[out[k]], b: troops[out[k + 1]], aWants: out[k + 2] === 1, bWants: out[k + 3] === 1 };
    live.push(pair);
    if (out[k + 4] === 1) struck.push(pair);
    noted.set(pair, [out[k + 5], out[k + 6]]);
  }
  const faced = out[k++];
  for (let at = 0; at < faced; at += 1, k += 6) {
    const troop = troops[out[k]];
    troop.pairs = out[k + 1];
    troop.pressed = out[k + 2];
    if (out[k + 3] === 0) troop.front = null;
    else {
      troop.front = out[k + 3] === 1 ? [out[k + 4], out[k + 5]] : null;
      troop.frontDay = run.day;
    }
  }
  const blows = new Map();
  const upons = out[k++];
  for (let at = 0; at < upons; at += 1) {
    const upon = troops[out[k]];
    upon.odds = out[k + 1];
    const list = [];
    const length = out[k + 2];
    k += 3;
    for (let blow = 0; blow < length; blow += 1, k += 4) list.push({ from: troops[out[k]], pair: live[out[k + 1]], odds: out[k + 2], back: out[k + 3] === 1 });
    blows.set(upon, list);
  }
  const toll = new Map();
  const tolls = out[k++];
  for (let at = 0; at < tolls; at += 1, k += 2) toll.set(troops[out[k]], out[k + 1]);
  return { live, struck, blows, toll, noted };
};

// The day's fighting. Fills each formation's `fought`, takes losses through
// run.lose, breaks those worn down, wears the lines assaulted, and notes each fight for the telling.
export const fightDay = (run) => {
  for (const troop of run.troops) {
    troop.fought = false;
    troop.pairs = 0;
    troop.pressed = 0;
    // (The odds against it today, where it is pressed: what those pressing it brought against what it stood with.)
    troop.odds = 0;
    // (And the ground it gave today by them: giveGround.)
    troop.gave = 0;
  }
  // (One assaulting a stretch of a fortified line is among its assailants today: works.js wearLines.)
  for (const troop of run.troops) if (!troop.gone && troop.wall && presses(troop) && !troop.wall.line.open[troop.wall.stretch]) troop.wall.line.assault[troop.wall.stretch].push(troop);
  const { struck, blows, toll, noted } = fightInCore(run);
  for (const pair of struck) {
    pair.a.fought = true;
    pair.b.fought = true;
  }
  // An assault on a line costs each formation in it, by the line's level (constants.js assaultLossPerDay).
  for (const line of run.lines) {
    for (let stretch = 0; stretch < line.count; stretch += 1) {
      for (const troop of line.assault[stretch]) {
        toll.set(troop, (toll.get(troop) ?? 0) + assaultLossPerDay(line.level));
        troop.fought = true;
      }
    }
  }
  wearLines(run.lines, {
    // (Artillery is a siege train: it wears a line the faster. works.js siegeWorth)
    bearing: (troop) => Math.min(1, (troop.strength / 100) * stockFactor(troop, STARVED_ATTACK) * tiredFactor(troop)) * siegeWorth(troop),
    pressed: (line, stretch) => line.assault[stretch].length > 0,
    tell: (kind, line, stretch) => run.say({ k: kind, line: line.id, name: line.name, owner: line.owner, stretch, by: kind === "breach" ? [...new Set(line.assault[stretch].map((troop) => troop.owner))] : [] }),
  });
  // (What each had before the day's losses: what it lost in each fight is its share of what it really lost.)
  const had = new Map();
  for (const [troop, lost] of toll) {
    if (troop.gone) continue;
    had.set(troop, troop.strength);
    run.lose(troop, lost);
    if (troop.gone || troop.out || troop.strength >= BREAK_AT || troop.stand) continue;
    troop.refuge = refugeOf(run, troop);
    if (!troop.refuge) continue;
    troop.out = true;
    troop.quiet = 0;
    troop.works = 0;
    troop.route = null;
    run.say({ k: "broke", id: troop.id, owner: troop.owner, at: troop.region });
  }
  // Each fight noted for the telling, with what each side lost in it: its share of the day's toll of what the formation
  // really lost that day (run.lose: never more than it had, however many fights it was in, and all it had where it was
  // worn to nothing), so that the battles tell the losses the run counts.
  const really = (troop, lost) => {
    const all = toll.get(troop) ?? 0;
    return all > 0 && had.has(troop) ? (lost * (had.get(troop) - troop.strength)) / all : 0;
  };
  for (const pair of struck) {
    const [onA, onB] = noted.get(pair);
    run.noteFight(pair, really(pair.a, onA), really(pair.b, onB));
  }
  giveGround(run, blows);
  // Who did not advance today, for tomorrow's fight: it made no attack and went nowhere (STILL_EDGE).
  for (const troop of run.troops) troop.rested = !troop.gone && !troop.out && !(troop.pressed > 0) && !(troop.moved > STILL_KM);
};

// A formation moved by a day's fight to a place, if it may stand there: its region and the run's lists kept with it.
const shift = (run, troop, place, km) => {
  const region = run.atlas.regionAt(place[0], place[1]);
  if (region < 0) return false;
  troop.lng = place[0];
  troop.lat = place[1];
  troop.moved += km;
  if (region !== troop.region) {
    const here = run.byRegion.get(troop.region);
    const at = here ? here.indexOf(troop) : -1;
    if (at >= 0) here.splice(at, 1);
    (run.byRegion.get(region) ?? run.byRegion.set(region, []).get(region)).push(troop);
    if (troop.region >= 0) run.entered(troop, region);
    troop.region = region;
  }
  return true;
};

// How far apart the places are that ground given is walked over: each one's region is asked of.
const GIVE_STEP_KM = 1;
// A formation moved by a day's fight a way ([east, north] as a share of a kilometre) as far as `km`, over the ground as a
// march goes over it: a kilometre at a time, onto land only, over a border only where the map has a land link between
// the two regions (never across a strait or a bay, nor past a region between), and only onto a region `may` says it may
// go into (each region it crosses told as it enters it: shift, run.entered). It stops before the first place it may not
// go. Returns how far it went.
const walkGiven = (run, troop, way, km, may) => {
  const { atlas } = run;
  const pieces = Math.max(1, Math.ceil(km / GIVE_STEP_KM));
  let gone = 0;
  for (let piece = 1; piece <= pieces; piece += 1) {
    const upTo = (km * piece) / pieces;
    const place = offsetBy(troop.lng, troop.lat, way[0] * (upTo - gone), way[1] * (upTo - gone), atlas.measure);
    const region = atlas.regionAt(place[0], place[1]);
    if (region < 0) break;
    if (region !== troop.region && (atlas.linkOf(troop.region, region)?.kind !== "land" || !may(region))) break;
    if (!shift(run, troop, place, upTo - gone)) break;
    gone = upTo;
  }
  return gone;
};

// Ground given by the odds. A formation pressed at odds better than GIVE_FROM_ODDS against it gives ground in
// contact before it breaks: back, away from those pressing it, a share of their day's advance graded by the odds
// (GIVE_GAIN * (odds - GIVE_FROM_ODDS) / (odds + GIVE_SOFTNESS), as the old engine's GAIN, fronts/combat.js, with
// figures of its own: about a third of it at two to one and a half at three), and those that pressed it and nobody
// else come on after it as far. So a front moves while the fight goes on, and what is conquered is painted as it goes
// (taking.js). Only those that mean to take
// the ground drive it back: conquering, or taking back their own side's land; moving is not taking, and against
// those that only attack it stands and fights it out until it breaks. It gives nothing where the
// ground behind it is not its side's (it is cut off), from a fortified line it mans, told to stand, or sent by the
// story; and pressed from all round it has nowhere to give. Ground given, and the ground they come on over after it,
// is gone over as a march goes (walkGiven): never over water, a strait or a region between.
const giveGround = (run, blows) => {
  const { atlas, era, relations } = run;
  const { measure } = atlas;
  const shifted = new Set();
  for (const [upon, list] of blows) {
    const odds = upon.odds;
    if (upon.gone || upon.out || upon.stand || upon.drive || upon.lineLevel > 0 || upon.region < 0 || !(odds > GIVE_FROM_ODDS)) continue;
    const local = localKmAround(upon.lng, upon.lat, measure);
    let east = 0;
    let north = 0;
    let pace = 0;
    let driving = 0;
    const ways = new Map();
    const land = run.holders.land(upon.region);
    for (const blow of list) {
      const [x, y] = local(blow.from.lng, blow.from.lat);
      const apart = Math.sqrt(x * x + y * y);
      if (!(apart > 0)) continue;
      ways.set(blow.from, [-x / apart, -y / apart]);
      // Ground is given to those that mean to take it: conquering, or taking back their own side's land. (Pressed by
      // those that only attack, to beat an army and not to take its ground, it stands and fights it out.)
      if (blow.from.mode !== "conquer" && !relations.together(blow.from.owner, land)) continue;
      east -= (blow.odds * x) / apart;
      north -= (blow.odds * y) / apart;
      const kind = Object.hasOwn(ADVANCE_KM, blow.from.kind) ? blow.from.kind : "infantry";
      pace += blow.odds * ADVANCE_KM[kind][era] * blow.from.speed;
      driving += blow.odds;
    }
    const length = Math.sqrt(east * east + north * north);
    if (!(length > 0)) continue;
    const gain = Math.min(1, (GIVE_GAIN * (odds - GIVE_FROM_ODDS)) / (odds + GIVE_SOFTNESS));
    // (Their pace, by what each brings; as much of it as comes from those that drive it, and from one way: pressed
    // from two sides at once, what each would drive it back undoes the other's.)
    const km = gain * (pace / driving) * (length / odds);
    if (km < 0.05) continue;
    const away = [east / length, north / length];
    // (Only with supply reaching it: one cut off has its enemy's ground behind it. Back within the region it stands in,
    // or over the ground into one its side holds.)
    if (!(upon.feed > 0)) continue;
    const gave = walkGiven(run, upon, away, km, (region) => mayStand(run, upon, region) && relations.together(upon.owner, run.holders.holder(region)));
    if (!(gave > 0)) continue;
    upon.gave = gave;
    shifted.add(upon);
    // Those that pressed it alone, and are pressed by nobody, come on after it: conquering, and so taking the ground
    // as they go (taking.js), or onto ground of their own side's. (One that only attacks takes no ground, and would
    // be led away from what feeds it: it comes up again by its own march, as its task says.)
    for (const blow of list) {
      const from = blow.from;
      const way = ways.get(from);
      if (!way || from.gone || from.out || from.pressed !== 1 || blows.has(from) || from.region < 0) continue;
      // (As far as it gave, over the same ground rule; and never through a standing stretch of a fortified line of the
      // enemy's.)
      const onto = (region) => mayStand(run, from, region) && (from.mode === "conquer" || relations.together(from.owner, run.holders.holder(region)));
      const after = offsetBy(from.lng, from.lat, way[0] * gave, way[1] * gave, measure);
      if (!onto(from.region)) continue;
      if (run.lines.length > 0 && barrierBetween(run.lines, [from.lng, from.lat], after, (line) => run.standing(line) && relations.hostile(from.owner, line.owner), measure)) continue;
      if (walkGiven(run, from, way, gave, onto) > 0) shifted.add(from);
    }
  }
  // (At the end of the day nobody stands on another's place: those moved are kept apart from those that stood. separation.js)
  if (shifted.size > 0) keepRunApart(run, { fresh: shifted });
};
