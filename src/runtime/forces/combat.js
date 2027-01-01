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

import { ADVANCE_KM, ATTACK_COST, ATTACK_STOP, BREAK_AT, CONTACT_KM, DEFENDER_EDGE, FIGHT_LOSS, FULL_STRENGTH, STILL_EDGE, STILL_KM, STRETCH_KM, GIVE_FROM_ODDS, GIVE_GAIN, GIVE_SOFTNESS, FLANK_REAR_COS, FLANK_SIDE_COS, FLANKED_DEFENCE, FRONTAGE, SURROUNDED_DEFENCE, KIND_ATTACK, KIND_DEFENCE, LINE_FULL_KM, LUCK, ODDS_LEAST, ODDS_MOST, POCKET_ATTACK, POCKET_DEFENCE, PURSUIT_SHARE, STARVED_ATTACK, STARVED_DEFENCE, STRAIT_ATTACK, TERRAIN_DEFENCE_PER_LEVEL, THIN_LEAST, GONE_AT, assaultLossPerDay } from "./constants.js";
import { localSupport } from "./combatSupport.js";
import { guardLeft, punchLeft } from "./conditions.js";
import { worksOf } from "./march.js";
import { worldOf } from "./core/worlds.js";
import { ownerNumberOf, rulesFor, tellDayOf } from "./taking.js";
import { keepRunApart } from "./separation.js";
import { DRIVE_TILT } from "./tilt.js";
import { stockFactor } from "./supply.js";
import { siegeWorth, wearLines, worksDefence } from "./works.js";

// The odds calculation floors damage per encounter. In a crowded modern
// battle one unit can make dozens of contacts, even though its attack was
// divided between them. Share its capacity to inflict casualties across
// that same frontage, including return fire. The rest of the line still
// affects movement, supply, relief and the outcome of the engagement.
const fireShare = (from, upon, support) => {
  const fronts = Math.max(FRONTAGE, from.pairs);
  const available = Math.min(1, from.strength / FULL_STRENGTH) * FRONTAGE / fronts;
  const protection = Math.max(1, Math.min(2, upon.quality / from.quality)) * (support.get(upon) ?? 1);
  return available / protection;
};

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
  if (troop.region < 0) return null;
  // (Worked out in the engine's core, fight.rs refuge_of: the run's filing by region told as each one's owner and
  // whether it is gone, and the rules' rows of its owner; the way there is the core's find_route.)
  const { atlas } = run;
  const regionCount = atlas.regions.length;
  const owner = ownerNumberOf(run, troop.owner);
  const numbers = [troop.lng, troop.lat, troop.region, owner, regionCount];
  const filed = [];
  for (let region = 0; region < regionCount; region += 1) {
    numbers.push(filed.length / 2);
    for (const there of run.byRegion.get(region) ?? []) filed.push(ownerNumberOf(run, there.owner), there.gone ? 1 : 0);
  }
  numbers.push(filed.length / 2);
  for (const value of filed) numbers.push(value);
  const { taking, rules } = rulesFor(run, [owner]);
  const out = taking.refuge(worldOf(atlas), rules, numbers.map(Number));
  return out[0] === 1 ? [out[1], out[2]] : null;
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
  // (Where each stands, whose it is, its strength and its id's number are the run's store's, as the day has kept it:
  // store.js. Lent to the fight for each call.)
  const { store } = run;
  store.sync(run);
  // The rules with the rows of those in the field told, and the day's lines.
  const sides = new Set();
  const state = store.view();
  for (let at = 0; at < count; at += 1) if ((state.flags[at] & 1) === 0) sides.add(state.owner[at]);
  const { taking, rules } = rulesFor(run, sides);
  tellDayOf(run);
  const atOf = (troop) => {
    if (troops[troop.at] !== troop) throw new Error("A formation's place in the run's list is not its own (run.js enlist).");
    return troop.at;
  };
  const numbers = [CONTACT_KM[run.era], FRONTAGE, STILL_EDGE, STRAIT_ATTACK, FIGHT_LOSS, ATTACK_COST, ODDS_LEAST, ODDS_MOST, LUCK, DRIVE_TILT, PURSUIT_SHARE, FLANK_REAR_COS, FLANK_SIDE_COS, FLANKED_DEFENCE, SURROUNDED_DEFENCE, run.day];
  // (The formations by region, as the run filed them.)
  numbers.push(regionCount);
  const filed = [];
  for (let region = 0; region < regionCount; region += 1) {
    numbers.push(filed.length);
    for (const troop of run.byRegion.get(region) ?? []) filed.push(atOf(troop));
  }
  numbers.push(filed.length, filed.length, ...filed);
  const barred = [];
  const walls = [];
  for (let at = 0; at < count; at += 1) {
    const troop = troops[at];
    if (troop.barred) barred.push(at, atOf(troop.barred.holder), thinOf(run.era, troop.barred.link.km));
    if (troop.wall && !troop.wall.line.open[troop.wall.stretch]) {
      const garrison = troop.wall.line.garrison[troop.wall.stretch];
      walls.push(at, garrison.length);
      for (const defender of garrison) walls.push(atOf(defender));
    }
  }
  numbers.push(barred.length / 3, ...barred, walls.length, ...walls);
  const fight = taking.fight;
  fight.size(count, regionCount);
  let c = fight.columns(count, regionCount);
  for (let at = 0; at < count; at += 1) {
    const troop = troops[at];
    c.flags[at] = (troop.gone ? 1 : 0) | (troop.out ? 2 : 0) | (troop.idle ? 4 : 0) | (troop.rested ? 8 : 0) | (troop.drive ? 16 : 0) | (presses(troop) ? 32 : 0);
  }
  const world = worldOf(atlas);
  const members = fight.pairs(world, rules, store.forces, numbers.map(Number));
  // What those in a pair fight with: by the formulae the commanders read too.
  c = fight.columns(count, regionCount);
  const support = run.era === 3 ? new Map() : null;
  const skyKnown = new Uint8Array(regionCount);
  for (let k = 1; k <= members[0]; k += 1) {
    const at = members[k];
    const troop = troops[at];
    const depth = localSupport(run, troop);
    if (support && depth > 1) support.set(troop, depth);
    c.attack[at] = attackOf(troop) * depth;
    c.defence[at] = defenceOf(run, troop, false) * (1 + (depth - 1) / 2);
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
  const out = fight.strike(world, rules, store.forces, run.dateOf(run.day));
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
  if (support) {
    // Preserve the original processing order and adjust both the formation
    // ledger and each battle report before the core checks for a retreat.
    for (const troop of toll.keys()) toll.set(troop, 0);
    for (const pair of struck) {
      const { a, b } = pair;
      const losses = noted.get(pair);
      losses[0] *= fireShare(b, a, support);
      losses[1] *= fireShare(a, b, support);
      if (losses[0]) toll.set(a, toll.get(a) + losses[0]);
      if (losses[1]) toll.set(b, toll.get(b) + losses[1]);
    }
  }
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
  // The toll taken, in its order, and who breaks and where for: worked out in the engine's core (fight.rs take_toll:
  // run.lose's sums, and refugeOf), and done here as run.lose and the breaking did it (the ledger, what is said).
  if (toll.size > 0) {
    const { atlas, troops } = run;
    const regionCount = atlas.regions.length;
    const numbers = [BREAK_AT, GONE_AT, regionCount];
    const filed = [];
    for (let region = 0; region < regionCount; region += 1) {
      numbers.push(filed.length);
      for (const troop of run.byRegion.get(region) ?? []) filed.push(troop.at);
    }
    numbers.push(filed.length, ...filed, toll.size);
    for (const [troop, lost] of toll) {
      if (troops[troop.at] !== troop) throw new Error("A formation's place in the run's list is not its own (run.js enlist).");
      numbers.push(troop.at, lost, troop.stand ? 1 : 0, troop.feed > 0 ? 1 : 0);
    }
    const sides = new Set();
    for (const troop of toll.keys()) sides.add(ownerNumberOf(run, troop.owner));
    const { taking, rules } = rulesFor(run, sides);
    const out = taking.fight.toll(worldOf(atlas), rules, run.store.forces, numbers.map(Number));
    for (let k = 0; k < out.length; k += 6) {
      const troop = troops[out[k]];
      if (troop.gone) continue;
      had.set(troop, troop.strength);
      if (toll.get(troop) > 0) run.took(troop, out[k + 1], out[k + 2] === 1 ? "destroyed" : out[k + 2] === 2 ? "surrendered" : "");
      if (out[k + 3] !== 1) continue;
      troop.refuge = [out[k + 4], out[k + 5]];
      troop.out = true;
      run.store.place(troop);
      troop.quiet = 0;
      troop.works = 0;
      troop.route = null;
      run.say({ k: "broke", id: troop.id, owner: troop.owner, at: troop.region });
    }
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
// is gone over as a march goes, a kilometre at a time: never over water, a strait or a region between. Worked out in the
// engine's core (fight.rs give) of the blows the day's fight struck; what moved is handed back, with the regions crossed
// into in order (the run's lists kept with them, and run.entered told).
const giveGround = (run, blows) => {
  const { atlas, era, troops } = run;
  if (blows.size === 0) return;
  // (What each of those struck and striking is now, after the toll: the engine's core keeps where they stand.)
  const told = worksOf(run);
  const sides = new Set();
  for (const [upon, list] of blows) {
    sides.add(ownerNumberOf(run, upon.owner));
    for (const blow of list) sides.add(ownerNumberOf(run, blow.from.owner));
  }
  const { taking, rules } = rulesFor(run, sides);
  const fight = taking.fight;
  const c = fight.columns(troops.length, atlas.regions.length);
  const tell = (troop) => {
    const at = troop.at;
    if (troops[at] !== troop) throw new Error("A formation's place in the run's list is not its own (run.js enlist).");
    c.giveFlags[at] = (troop.gone ? 1 : 0) | (troop.out ? 2 : 0) | (troop.stand ? 4 : 0) | (troop.drive ? 8 : 0) | (troop.mode === "conquer" ? 16 : 0) | (troop.feed > 0 ? 32 : 0) | (troop.task?.kind === "back" ? 64 : 0) | (troop.task?.trespass ? 128 : 0) | (troop.lineLevel > 0 ? 256 : 0);
    c.moved[at] = troop.moved;
    c.advance[at] = ADVANCE_KM[Object.hasOwn(ADVANCE_KM, troop.kind) ? troop.kind : "infantry"][era];
    c.speed[at] = troop.speed;
  };
  for (const [upon, list] of blows) {
    tell(upon);
    for (const blow of list) tell(blow.from);
  }
  const out = fight.give(worldOf(atlas), rules, run.store.forces, [GIVE_FROM_ODDS, GIVE_GAIN, GIVE_SOFTNESS, STRETCH_KM, ...told].map(Number));
  let k = 0;
  const moved = out[k++];
  for (let at = 0; at < moved; at += 1, k += 6) {
    const troop = troops[out[k]];
    troop.lng = out[k + 1];
    troop.lat = out[k + 2];
    troop.moved = out[k + 4];
    if (out[k + 5] > 0) troop.gave = out[k + 5];
  }
  // (Each region crossed into, in the order it was: the run's lists kept with it, and told: run.entered.)
  const entered = out[k++];
  for (let at = 0; at < entered; at += 1, k += 3) {
    const troop = troops[out[k]];
    const from = out[k + 1];
    const region = out[k + 2];
    const here = run.byRegion.get(from);
    const slot = here ? here.indexOf(troop) : -1;
    if (slot >= 0) here.splice(slot, 1);
    (run.byRegion.get(region) ?? run.byRegion.set(region, []).get(region)).push(troop);
    if (from >= 0) run.entered(troop, region);
    troop.region = region;
  }
  const shifted = new Set();
  const count = out[k++];
  for (let at = 0; at < count; at += 1) shifted.add(troops[out[k + at]]);
  // (At the end of the day nobody stands on another's place: those moved are kept apart from those that stood. separation.js)
  if (shifted.size > 0) keepRunApart(run, { fresh: shifted });
};
