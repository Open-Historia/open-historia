/*! Open Historia — forces: a day's fighting © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The old engine fought at a table for two: a battlefield had two sides, and
// every rule of the fight was a side effect of each troop steering by itself
// over cells. Here a fight is between formations, wherever on the map they
// are, and it is asked of each pair:
//
//   who fights     two formations whose owners are at war, in contact
//                  (CONTACT_KM), fight when either means to: one sent to take
//                  ground, to attack, or to move and fight what bars it. Two
//                  that only hold stand and watch each other. Any number of
//                  countries can be in one fight, each against its own enemies
//   how many       no more than FRONTAGE formations bear on one in a day: the
//                  strongest do, the rest wait behind. A mass does not shorten
//                  a fight past that
//   what it costs  each formation's weight (its strength, its kind, its
//                  country's quality, its unit type, its supply and how tired
//                  it is) is shared among those it fights and taken off their
//                  strength, less for one standing its ground: behind works,
//                  a fortified line, hard ground, and with the defender's edge.
//                  Fortune moves a day's fight a little, drawn from the run's seed
//   who gives way  a formation worn below BREAK_AT falls back toward ground its
//                  own side holds (unless told to stand to the last), and is
//                  harried while the enemy stays on it. One worn to nothing is
//                  gone: destroyed, or made prisoner where it had no way out
//   at a line      a formation barred by a fortified line and meaning to pass
//                  assaults the stretch in its way and fights whoever mans it,
//                  and pays for every day of it (works.js)
//
// Nothing here takes ground. A fight can be about nothing but the fight.
//
// Pure, and runs in bare node.

import { findRoute } from "./atlas.js";
import { ASSAULT_LOSS_PER_LEVEL, ATTACK_STOP, BREAK_AT, CONTACT_KM, DEFENDER_EDGE, FRONTAGE, KIND_ATTACK, KIND_DEFENCE, LOSS_PER_DAY, LUCK, PURSUIT_SHARE, STARVED_ATTACK, STARVED_DEFENCE, STRAIT_ATTACK, TERRAIN_DEFENCE_PER_LEVEL, TIRED_LEAST, TIRED_PER_FIGHT } from "./constants.js";
import { drawFrom, kmBetween } from "./globe.js";
import { stockFactor } from "./supply.js";
import { wearLines, worksDefence } from "./works.js";

const tiredFactor = (troop) => 1 - (1 - TIRED_LEAST) * troop.tired;

// What a formation brings to a fight it presses, before it is shared out.
export const attackOf = (troop) => (troop.strength / 100) * troop.attack * troop.quality * (KIND_ATTACK[troop.kind] ?? 1) * stockFactor(troop, STARVED_ATTACK) * tiredFactor(troop);
// What it takes to hurt it: standing its ground (behind its works or its line, on its ground), or met in the open.
export const defenceOf = (run, troop, standing) => {
  const base = troop.toughness * (KIND_DEFENCE[troop.kind] ?? 1) * stockFactor(troop, STARVED_DEFENCE);
  if (!standing) return base;
  const ground = troop.region >= 0 ? 1 + TERRAIN_DEFENCE_PER_LEVEL * run.terrain[troop.region] : 1;
  return base * DEFENDER_EDGE * worksDefence(Math.max(troop.works, troop.lineLevel)) * ground;
};

// Whether a formation means to fight one it is in contact with.
const presses = (troop) => {
  if (troop.gone || troop.out || troop.stock <= 0 || troop.strength < ATTACK_STOP) return false;
  const kind = troop.task.kind;
  return kind === "take" || kind === "hunt" || (kind === "go" && troop.task.engage);
};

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
  }
  // Every pair in contact of which one means to fight. `a` comes before `b` in the list.
  const pairs = [];
  const add = (a, b, aWants, bWants) => {
    if (!aWants && !bWants) return;
    pairs.push({ a, b, aWants, bWants });
  };
  for (const troop of run.troops) {
    if (troop.gone || troop.region < 0) continue;
    for (const region of atlas.regionsNear(troop.lng, troop.lat, reach)) {
      for (const other of run.byRegion.get(region) ?? []) {
        if (other.gone || other.at <= troop.at || !relations.hostile(troop.owner, other.owner)) continue;
        if (kmBetween(troop.lng, troop.lat, other.lng, other.lat, atlas.measure) > reach) continue;
        add(troop, other, presses(troop), presses(other));
      }
    }
  }
  // One assaulting a stretch of a line fights whoever mans it, however far along it they stand.
  const known = new Set(pairs.map((pair) => pair.a.at * 65536 + pair.b.at));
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
  }
  const date = run.dateOf(run.day);
  const strike = (from, upon, fromWants, uponWants) => {
    // One falling back gives nothing; one harrying it takes a share of a day's toll.
    if (from.out) return 0;
    let weight = (attackOf(from) / from.pairs) * LOSS_PER_DAY;
    if (upon.out) weight *= PURSUIT_SHARE;
    if (fromWants && from.region !== upon.region && from.region >= 0 && upon.region >= 0 && atlas.linkOf(from.region, upon.region)?.kind === "strait") weight *= STRAIT_ATTACK;
    const fortune = 1 + LUCK * (2 * drawFrom(`${run.seed}|${date}|${from.id}|${upon.id}`) - 1);
    return (weight * fortune) / defenceOf(run, upon, !uponWants && !upon.out);
  };
  const toll = new Map();
  for (const pair of live) {
    const onB = strike(pair.a, pair.b, pair.aWants, pair.bWants);
    const onA = strike(pair.b, pair.a, pair.bWants, pair.aWants);
    toll.set(pair.b, (toll.get(pair.b) ?? 0) + onB);
    toll.set(pair.a, (toll.get(pair.a) ?? 0) + onA);
    pair.a.fought = true;
    pair.b.fought = true;
    run.noteFight(pair, onA, onB);
  }
  // An assault on a line costs each formation in it, by the line's level.
  for (const line of run.lines) {
    for (let stretch = 0; stretch < line.count; stretch += 1) {
      for (const troop of line.assault[stretch]) {
        toll.set(troop, (toll.get(troop) ?? 0) + ASSAULT_LOSS_PER_LEVEL * line.level);
        troop.fought = true;
      }
    }
  }
  wearLines(run.lines, {
    bearing: (troop) => Math.min(1, (troop.strength / 100) * stockFactor(troop, STARVED_ATTACK) * tiredFactor(troop)),
    pressed: (line, stretch) => line.assault[stretch].length > 0,
    tell: (kind, line, stretch) => run.say({ k: kind, line: line.id, name: line.name, owner: line.owner, stretch, by: kind === "breach" ? [...new Set(line.assault[stretch].map((troop) => troop.owner))] : [] }),
  });
  for (const [troop, lost] of toll) {
    if (troop.gone) continue;
    run.lose(troop, lost);
    troop.tired = Math.min(1, troop.tired + TIRED_PER_FIGHT);
    if (troop.gone || troop.out || troop.strength >= BREAK_AT || troop.stand) continue;
    troop.refuge = refugeOf(run, troop);
    if (!troop.refuge) continue;
    troop.out = true;
    troop.quiet = 0;
    troop.works = 0;
    troop.route = null;
    run.say({ k: "broke", id: troop.id, owner: troop.owner, at: troop.region });
  }
};
