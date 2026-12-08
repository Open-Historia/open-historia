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
// Pure, and runs in bare node.

import { findRoute } from "./atlas.js";
import { ADVANCE_KM, ATTACK_COST, ATTACK_STOP, BREAK_AT, CONTACT_KM, DEFENDER_EDGE, FIGHT_LOSS, STILL_EDGE, STILL_KM, GIVE_FROM_ODDS, GIVE_GAIN, GIVE_SOFTNESS, FLANK_REAR_COS, FLANK_SIDE_COS, FLANKED_DEFENCE, FRONTAGE, SURROUNDED_DEFENCE, KIND_ATTACK, KIND_DEFENCE, LINE_FULL_KM, LUCK, ODDS_LEAST, ODDS_MOST, POCKET_ATTACK, POCKET_DEFENCE, PURSUIT_SHARE, STARVED_ATTACK, STARVED_DEFENCE, STRAIT_ATTACK, TERRAIN_DEFENCE_PER_LEVEL, THIN_LEAST, assaultLossPerDay } from "./constants.js";
import { guardLeft, punchLeft } from "./conditions.js";
import { drawFrom, kmApartAtLeast, kmBetween, localKm, localKmAround, offsetBy } from "./globe.js";
import { mayStand } from "./march.js";
import { keepRunApart } from "./separation.js";
import { DRIVE_TILT } from "./tilt.js";
import { stockFactor } from "./supply.js";
import { barrierBetween, siegeWorth, wearLines, worksDefence } from "./works.js";

const tiredFactor = (troop) => punchLeft(troop.tired);
// The odds a fight is weighed at, held between ODDS_LEAST and ODDS_MOST: past them, more does not tell.
const oddsHeld = (odds) => (odds < ODDS_LEAST ? ODDS_LEAST : odds > ODDS_MOST ? ODDS_MOST : odds);
// Coming into a fight from several ways at once, a formation faces them all where what they bring comes from one way
// more than this share; else the strongest of them.
const FACE_HELD = 0.25;
// What a day's fight at these odds costs, before fortune and the story: { hurt } to the one pressed, and { cost } to
// those that pressed it, between them, where it stood and fought back.
export const dayLosses = (odds) => ({ hurt: FIGHT_LOSS * Math.sqrt(oddsHeld(odds)), cost: FIGHT_LOSS * ATTACK_COST * Math.sqrt(oddsHeld(1 / odds)) });

// Shut in a pocket a formation fights at a share of itself (pockets.js).
const pocketed = (troop, share) => (troop.cornered === "pocket" ? share : 1);
// What a formation brings to a fight it presses, before it is shared out.
// (And the sky over it: close support where its side holds it, air.js; and shut in a pocket it fights weaker, pockets.js.)
export const attackOf = (troop) => (troop.strength / 100) * troop.attack * troop.quality * (KIND_ATTACK[troop.kind] ?? 1) * stockFactor(troop, STARVED_ATTACK) * tiredFactor(troop) * (troop.airPunch ?? 1) * pocketed(troop, POCKET_ATTACK);
// Which side of a formation one at a place comes at: 1 its front, else what it is worth there (FLANKED_DEFENCE beside
// it, SURROUNDED_DEFENCE behind it). A formation with no front (none set: faceUp) has none to be turned.
export const sideOf = (troop, lng, lat, measure) => {
  const front = troop.front;
  if (!front) return 1;
  const [x, y] = localKm(lng, lat, troop.lng, troop.lat, measure);
  const apart = Math.sqrt(x * x + y * y);
  if (!(apart > 0)) return 1;
  const toward = (x * front[0] + y * front[1]) / apart;
  return toward < FLANK_REAR_COS ? SURROUNDED_DEFENCE : toward < FLANK_SIDE_COS ? FLANKED_DEFENCE : 1;
};
// What it takes to hurt it: standing its ground (behind its works or its line, on its ground), or met in the open;
// and, struck by `from`, the less where that one has come round beside or behind it, where its works count for nothing.
export const defenceOf = (run, troop, standing, from = null) => {
  const turned = from ? sideOf(troop, from.lng, from.lat, run.atlas.measure) : 1;
  // (Tired, it stands a little less well: conditions.js guardLeft. Its own side's aircraft over it, air.js, and shut in a
  // pocket, pockets.js, it stands the better and the worse whichever way it is struck from.)
  const base = troop.toughness * (KIND_DEFENCE[troop.kind] ?? 1) * stockFactor(troop, STARVED_DEFENCE) * guardLeft(troop.tired) * (troop.airGuard ?? 1) * pocketed(troop, POCKET_DEFENCE) * turned;
  if (!standing) return base;
  // (Its ground: the region's type and the scenario's hard ground over it, conditions.js groundOf.)
  const ground = troop.region < 0 ? 1 : run.groundDefence ? run.groundDefence[troop.region] : 1 + TERRAIN_DEFENCE_PER_LEVEL * run.terrain[troop.region];
  // (Troops at ease are caught as they are: the ground helps them, a defender's readiness does not.)
  const ready = troop.mode === "ease" ? 1 : DEFENDER_EDGE;
  return base * ready * (turned === 1 ? worksDefence(Math.max(troop.works, troop.lineLevel)) : 1) * ground;
};

// Which way each formation in a fight today faces: its FRONT, a way as plain east and north. It is kept from day to
// day while it stays in the fight, so that an enemy who comes round it later comes at its side or its rear. Coming
// into a fight it faces the enemies it fights, by what each brings; standing in a line with its own side's (lines.js)
// it faces straight out from that line, toward them: a line struck from its end is struck in the flank.
const faceUp = (run, live) => {
  const { measure } = run.atlas;
  const enemies = new Map();
  for (const pair of live) {
    (enemies.get(pair.a) ?? enemies.set(pair.a, []).get(pair.a)).push(pair.b);
    (enemies.get(pair.b) ?? enemies.set(pair.b, []).get(pair.b)).push(pair.a);
  }
  let partners = null;
  for (const [troop, them] of enemies) {
    if (troop.out) {
      troop.front = null;
      continue;
    }
    const local = localKmAround(troop.lng, troop.lat, measure);
    let face = troop.front && troop.frontDay === run.day - 1 ? troop.front : null;
    if (!face) {
      let east = 0;
      let north = 0;
      let total = 0;
      let strongest = null;
      for (const enemy of them) {
        const [x, y] = local(enemy.lng, enemy.lat);
        const apart = Math.sqrt(x * x + y * y);
        if (!(apart > 0)) continue;
        const weight = attackOf(enemy) + 1e-3;
        east += (weight * x) / apart;
        north += (weight * y) / apart;
        total += weight;
        if (!strongest || weight > strongest.weight) strongest = { weight, x: x / apart, y: y / apart };
      }
      const length = Math.sqrt(east * east + north * north);
      // (Come at from all round at once, it faces the strongest of them.)
      face = length > FACE_HELD * total ? [east / length, north / length] : strongest ? [strongest.x, strongest.y] : null;
    }
    if (face) {
      if (!partners) {
        partners = new Map();
        for (const link of run.links ?? []) {
          (partners.get(link.a) ?? partners.set(link.a, []).get(link.a)).push(link.b);
          (partners.get(link.b) ?? partners.set(link.b, []).get(link.b)).push(link.a);
        }
      }
      // The way its line runs through it, each neighbour's way turned to run with the first's; and straight out from it.
      let along = null;
      for (const other of partners.get(troop) ?? []) {
        if (other.gone) continue;
        const [x, y] = local(other.lng, other.lat);
        const apart = Math.sqrt(x * x + y * y);
        if (!(apart > 0)) continue;
        const way = along && along[0] * x + along[1] * y < 0 ? [-x / apart, -y / apart] : [x / apart, y / apart];
        along = along ? [along[0] + way[0], along[1] + way[1]] : way;
      }
      const length = along ? Math.sqrt(along[0] * along[0] + along[1] * along[1]) : 0;
      if (length > 0) {
        const out = [-along[1] / length, along[0] / length];
        face = out[0] * face[0] + out[1] * face[1] >= 0 ? out : [-out[0], -out[1]];
      }
    }
    troop.front = face;
    troop.frontDay = run.day;
  }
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

// The day's fighting. Fills each formation's `fought`, takes losses through
// run.lose, breaks those worn down, wears the lines assaulted, and notes each fight for the telling.
export const fightDay = (run) => {
  const { atlas, relations } = run;
  const reach = CONTACT_KM[run.era];
  for (const troop of run.troops) {
    troop.fought = false;
    troop.pairs = 0;
    troop.pressed = 0;
    // (The odds against it today, where it is pressed: what those pressing it brought against what it stood with.)
    troop.odds = 0;
    // (And the ground it gave today by them: giveGround.)
    troop.gave = 0;
  }
  // Every pair in contact of which one means to fight. `a` comes before `b` in the list.
  const pairs = [];
  const add = (a, b, aWants, bWants, thin = null) => {
    if (!aWants && !bWants) return null;
    const pair = { a, b, aWants, bWants, thin };
    pairs.push(pair);
    return pair;
  };
  // (A formation idle today, run.js markIdle, looks for nobody: none of the enemy stood within reach of it this
  // morning, and one that has come within contact of it since is found by his own looking, and the pair put where the
  // idle one's looking would have put it, had it looked. Two idle formations are never in contact.)
  let behind = false;
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0 || troop.idle) continue;
    const regions = atlas.regionsNear(troop.lng, troop.lat, reach);
    for (let near = 0; near < regions.length; near += 1) {
      const here = run.byRegion.get(regions[near]) ?? [];
      for (let slot = 0; slot < here.length; slot += 1) {
        const other = here[slot];
        if (other.gone || other === troop || other.key === troop.key || (other.at <= troop.at && !other.idle) || !relations.hostile(troop.owner, other.owner)) continue;
        if (kmApartAtLeast(troop.lat, other.lat, atlas.measure) > reach || kmBetween(troop.lng, troop.lat, other.lng, other.lat, atlas.measure) > reach) continue;
        if (other.at > troop.at) {
          const pair = add(troop, other, presses(troop), presses(other));
          if (pair) pair.order = [troop.at, near, slot];
          continue;
        }
        // (An idle one before him in the list: found where its own looking would have found him, if it would have.)
        const rank = atlas.regionsNear(other.lng, other.lat, reach).indexOf(troop.region);
        if (rank < 0) continue;
        const pair = add(other, troop, presses(other), presses(troop));
        if (pair) {
          pair.order = [other.at, rank, (run.byRegion.get(troop.region) ?? []).indexOf(troop)];
          behind = true;
        }
      }
    }
  }
  if (behind) pairs.sort((one, other) => one.order[0] - other.order[0] || one.order[1] - other.order[1] || one.order[2] - other.order[2]);
  const known = new Set(pairs.map((pair) => pair.a.at * 65536 + pair.b.at));
  // One stopped at the enemy's line fights the nearer of the two that hold that stretch of it, who is the
  // thinner there the longer the stretch.
  for (const troop of run.troops) {
    const bar = troop.barred;
    if (troop.gone || !bar || !presses(troop)) continue;
    const holder = bar.holder;
    if (holder.gone || holder.out || !relations.hostile(troop.owner, holder.owner)) continue;
    const first = troop.at < holder.at ? troop : holder;
    const second = first === troop ? holder : troop;
    const key = first.at * 65536 + second.at;
    if (known.has(key)) continue;
    known.add(key);
    add(first, second, first === troop || presses(holder), second === troop || presses(holder), { of: holder, share: thinOf(run.era, bar.link.km) });
  }
  // One assaulting a stretch of a fortified line fights whoever mans it, however far along it they stand.
  for (const troop of run.troops) {
    if (troop.gone || !troop.wall || !presses(troop) || troop.wall.line.open[troop.wall.stretch]) continue;
    troop.wall.line.assault[troop.wall.stretch].push(troop);
    for (const defender of troop.wall.line.garrison[troop.wall.stretch]) {
      if (defender.gone || defender.out || !relations.hostile(troop.owner, defender.owner)) continue;
      const first = troop.at < defender.at ? troop : defender;
      const second = first === troop ? defender : troop;
      const key = first.at * 65536 + second.at;
      if (known.has(key)) continue;
      known.add(key);
      add(first, second, first === troop, second === troop);
    }
  }
  // No more than FRONTAGE press on one: the strongest do, and the rest wait.
  const pressing = new Map();
  for (const pair of pairs) {
    if (pair.aWants) (pressing.get(pair.b) ?? pressing.set(pair.b, []).get(pair.b)).push(pair);
    if (pair.bWants) (pressing.get(pair.a) ?? pressing.set(pair.a, []).get(pair.a)).push(pair);
  }
  for (const [defender, upon] of pressing) {
    if (upon.length <= FRONTAGE) continue;
    const attackerOf = (pair) => (pair.a === defender ? pair.b : pair.a);
    upon.sort((one, other) => attackOf(attackerOf(other)) - attackOf(attackerOf(one)) || attackerOf(one).at - attackerOf(other).at);
    for (const pair of upon.slice(FRONTAGE)) {
      if (pair.a === defender) pair.bWants = false;
      else pair.aWants = false;
    }
  }
  const live = pairs.filter((pair) => pair.aWants || pair.bWants);
  for (const pair of live) {
    pair.a.pairs += 1;
    pair.b.pairs += 1;
    if (pair.aWants) pair.a.pressed += 1;
    if (pair.bWants) pair.b.pressed += 1;
  }
  faceUp(run, live);
  const date = run.dateOf(run.day);
  // Every blow of the day, by the one it falls on: a formation pressing another, at the odds of that blow, what the
  // one pressing brings (its share of itself, where it presses more than one) against what the one pressed stands
  // against it with. (One falling back presses nobody, and gives nothing.)
  const blows = new Map();
  // (And the pairs a blow was struck between: a pair with none fought no fight.)
  const struck = new Set();
  for (const pair of live) {
    for (const [from, upon, wants, back] of [[pair.a, pair.b, pair.aWants, pair.bWants], [pair.b, pair.a, pair.bWants, pair.aWants]]) {
      if (!wants || from.out) continue;
      // (One that did not advance yesterday comes at it, or stands, the stronger for it: STILL_EDGE.)
      let weight = (attackOf(from) / from.pressed) * (from.rested ? 1 + STILL_EDGE : 1);
      // (Its weather blunts it: fog, mud, storms, a blizzard. conditions.js skyOn)
      if (from.region >= 0 && run.sky) weight *= run.sky(from.region).attack;
      if (from.region !== upon.region && from.region >= 0 && upon.region >= 0 && atlas.linkOf(from.region, upon.region)?.kind === "strait") weight *= STRAIT_ATTACK;
      // (Where the line was struck between two of its formations, the one that answers for that stretch is spread along it.)
      if (pair.thin && pair.thin.of === from) weight *= pair.thin.share;
      // (A blow of no weight is no blow: a sky or a dated event that stops all fighting where it would be struck from.)
      if (!(weight > 0)) continue;
      const stands = (upon.strength / 100) * defenceOf(run, upon, !back && !upon.out, from) * (pair.thin && pair.thin.of === upon ? pair.thin.share : 1) * (upon.rested ? 1 + STILL_EDGE : 1);
      const list = blows.get(upon) ?? blows.set(upon, []).get(upon);
      list.push({ from, pair, odds: weight / Math.max(1e-6, stands), back });
      struck.add(pair);
    }
  }
  // What a blow does is a day's loss at even odds, by the square root of the odds: the one pressed loses by the odds
  // against it, and those that pressed it, where it stood and fought back, pay ATTACK_COST times what the odds the
  // other way come to, as the old engine had it (fronts/combat.js), shared among them by what each brought: what one
  // formation fights back with is spread over all that come at it, so that more of them pay less each. By the odds
  // themselves, every attacker of a side that outnumbers the other wears the defender down by the whole of its
  // advantage, and a day's fight cost three to five times what it did. What the story has said is to happen tilts
  // what is lost, not the odds: its troops strike the harder and are struck the less (director.js). Fortune moves
  // each blow a little.
  const fortune = (from, upon) => 1 + LUCK * (2 * drawFrom(`${run.seed}|${date}|${from.id}|${upon.id}`) - 1);
  const tilt = (from, upon) => (from.drive && !upon.drive ? DRIVE_TILT : upon.drive && !from.drive ? 1 / DRIVE_TILT : 1);
  const toll = new Map();
  const noted = new Map(live.map((pair) => [pair, [0, 0]]));
  const take = (troop, pair, lost) => {
    toll.set(troop, (toll.get(troop) ?? 0) + lost);
    noted.get(pair)[troop === pair.a ? 0 : 1] += lost;
  };
  for (const [upon, list] of blows) {
    let odds = 0;
    for (const blow of list) odds += blow.odds;
    upon.odds = odds;
    const { hurt, cost } = dayLosses(odds);
    for (const blow of list) {
      take(upon, blow.pair, hurt * (upon.out ? PURSUIT_SHARE : 1) * (blow.odds / odds) * fortune(blow.from, upon) * tilt(blow.from, upon));
      // (Two that press each other meet in the open: each loses by the odds against it, and neither pays for an assault.)
      if (!blow.back && !upon.out) take(blow.from, blow.pair, cost * (blow.odds / odds) * fortune(upon, blow.from) * tilt(upon, blow.from));
    }
  }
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
