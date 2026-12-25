/*! Open Historia — forces: what each war came to, turn by turn, for its after-action report © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "After-action report when a war ends: its turning points (breakthroughs,
// encirclements, walls breached) from the battle's log and replay" (the
// owner's list, 2026-10-16). On the old engine a battlefield kept what its war
// came to (fronts/chronicle.js), and the report was made from it once the
// battlefield closed (GameUI/afterActionData.js). On the forces engine there
// are no battlefields: each turn's run says what happened (run.js result: the
// towns taken, the regions handed over whole, the rings closed, the fortified
// lines lost, the fights and what they cost), and this keeps it, war by war,
// for the report to be made from when the war ends.
//
//   world.forcesWarLog   { [warId]: { title, sides: [[...], [...]], opened, closed, moments, strength, lost, regions } }
//     moments    [{ d, k, s, at, capital?, days? }]: the date, what happened (city: a town taken; region: a region
//                taken whole; ring: ground a ring closed round fell; breached: a fortified line lost; battle: a fight
//                of some days; sea: a battle at sea won; landed: troops put ashore; bombed: a place struck from the air or
//                shelled from the sea), the side (0 or 1) it was done by, and where, by name (at
//                sea, as naval.js seaPlaceName tells it: "in the Baltic", "off Danzig"); `sunk`, the fleets of the
//                other side a battle at sea sent down
//     strength   [[date, formations of side 0, of side 1, % strength of side 0, of side 1]], a point a turn
//     lost       [men of side 0, men of side 1] lost in all
//     regions    [regions side 0 took whole, side 1 took whole]
//     closed     the date it ended, once a turn has seen it ended
//
// A moment is told by the names of things only. Pure, and runs in bare node.

import { nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const whole = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);

export const WAR_LOG_WARS_MOST = 24;
export const WAR_LOG_MOMENTS_MOST = 160;
export const WAR_LOG_STRENGTH_MOST = 48;
const KINDS = new Set(["city", "region", "ring", "breached", "battle", "sea", "landed", "bombed"]);
// A fight of fewer days than this, with little lost, is not kept as a moment of the war.
const BATTLE_DAYS_LEAST = 2;

// A log as the world keeps it, cut to its own fields and sizes.
export const normalizeForcesWarLog = (value) => {
  if (!isRecord(value)) return null;
  const out = {};
  const entries = Object.entries(value).filter(([id, entry]) => clean(id, 64) && isRecord(entry)).slice(-WAR_LOG_WARS_MOST);
  for (const [id, entry] of entries) {
    const sides = [0, 1].map((side) => list(entry.sides?.[side]).map((name) => clean(name)).filter(Boolean).slice(0, 24));
    if (sides[0].length === 0 || sides[1].length === 0) continue;
    out[clean(id, 64)] = {
      title: clean(entry.title, 160),
      sides,
      opened: clean(entry.opened, 40),
      closed: clean(entry.closed, 40),
      moments: list(entry.moments)
        .filter((moment) => isRecord(moment) && KINDS.has(moment.k) && (moment.s === 0 || moment.s === 1) && clean(moment.at))
        .map((moment) => ({ d: clean(moment.d, 40), k: moment.k, s: moment.s, at: clean(moment.at), ...(moment.capital === true ? { capital: true } : {}), ...(whole(moment.days) > 0 ? { days: whole(moment.days) } : {}), ...(whole(moment.sunk) > 0 ? { sunk: whole(moment.sunk) } : {}) }))
        .slice(-WAR_LOG_MOMENTS_MOST),
      strength: list(entry.strength)
        .filter((point) => Array.isArray(point) && point.length >= 5)
        .map((point) => [clean(point[0], 40), whole(point[1]), whole(point[2]), whole(point[3]), whole(point[4])])
        .slice(-WAR_LOG_STRENGTH_MOST),
      lost: [whole(entry.lost?.[0]), whole(entry.lost?.[1])],
      regions: [whole(entry.regions?.[0]), whole(entry.regions?.[1])],
    };
  }
  return Object.keys(out).length > 0 ? out : null;
};

// Which side of a war a country is on: 0, 1, or -1 for neither.
const sideIn = (war, name) => {
  const key = nameKey(name);
  if (!key) return -1;
  if (list(war.sideA).some((member) => nameKey(member) === key)) return 0;
  if (list(war.sideB).some((member) => nameKey(member) === key)) return 1;
  return -1;
};
// The war two countries fight on opposite sides of, of those given, or null.
const warBetween = (wars, one, other) => wars.find((war) => {
  const a = sideIn(war, one);
  const b = sideIn(war, other);
  return a >= 0 && b >= 0 && a !== b;
}) ?? null;

// A turn's run added to the log.
//   log      world.forcesWarLog as it stands
//   wars     the wars as the turn began (world.wars): those it attributes to; an ended one is marked closed
//   result   the turn's run (AI/forcesApply.js applyTurnForces: run.js result)
//   date     the date the turn lands on
export const logForcesWars = (log, { wars = [], result = null, date = "" } = {}) => {
  const all = list(wars).filter((war) => isRecord(war) && clean(war.id, 64));
  const live = all.filter((war) => clean(war.status) !== "ended");
  const next = { ...(normalizeForcesWarLog(log) ?? {}) };
  const entryOf = (war) => {
    const id = clean(war.id, 64);
    if (!next[id]) next[id] = { title: clean(war.title || war.name, 160), sides: [list(war.sideA).map((name) => clean(name)), list(war.sideB).map((name) => clean(name))], opened: clean(war.startedDate, 40), closed: "", moments: [], strength: [], lost: [0, 0], regions: [0, 0] };
    else next[id] = { ...next[id], moments: [...next[id].moments], strength: [...next[id].strength], lost: [...next[id].lost], regions: [...next[id].regions] };
    return next[id];
  };
  // An ended war the log has: the day it ended.
  for (const war of all) {
    const id = clean(war.id, 64);
    if (clean(war.status) === "ended" && next[id] && !next[id].closed) next[id] = { ...next[id], closed: clean(war.endedDate || war.lastUpdatedDate || date, 40) };
  }
  if (!result || live.length === 0) return normalizeForcesWarLog(next);
  const moment = (war, entry) => entryOf(war).moments.push(entry);

  for (const capture of list(result.captures)) {
    const war = warBetween(live, capture.to, capture.from);
    if (war && clean(capture.town)) moment(war, { d: clean(capture.date), k: "city", s: sideIn(war, capture.to), at: clean(capture.town), ...(capture.capital ? { capital: true } : {}) });
  }
  for (const flip of list(result.flips)) {
    if (flip.kind !== "control" && flip.kind !== "groupTake") continue;
    const taker = flip.owner || flip.to;
    const war = warBetween(live, taker, flip.land || flip.from);
    if (!war || !clean(flip.name)) continue;
    const side = sideIn(war, taker);
    moment(war, { d: clean(flip.date), k: "region", s: side, at: clean(flip.name) });
    entryOf(war).regions[side] += 1;
  }
  for (const said of list(result.log)) {
    if (said?.k === "pocket") {
      const war = warBetween(live, said.to, said.from);
      if (war && clean(said.name)) moment(war, { d: clean(said.date), k: "ring", s: sideIn(war, said.to), at: clean(said.name) });
    } else if (said?.k === "line-lost") {
      const war = warBetween(live, said.to, said.owner);
      // (A line a staff asked for is told by the place it stands before.)
      const at = clean(said.name) || clean(said.before);
      if (war && at) moment(war, { d: clean(said.date), k: "breached", s: sideIn(war, said.to), at });
    }
  }
  for (const battle of list(result.battles)) {
    const sides = list(battle.sides);
    const attacker = sides.find((side) => side.attacked) ?? sides[0];
    const defender = sides.find((side) => side !== attacker);
    if (!attacker || !defender || !clean(battle.name)) continue;
    const war = warBetween(live, attacker.owner, defender.owner);
    if (!war || !(Number(battle.days) >= BATTLE_DAYS_LEAST)) continue;
    moment(war, { d: clean(battle.fromDate), k: "battle", s: sideIn(war, attacker.owner), at: clean(battle.name), days: whole(battle.days) });
  }
  // The battles at sea the run fought (naval.js fightAtSea: run.js result.seas.battles), each one won told as a moment of
  // the war it was fought in, by the side that won it; one neither side won is left to the map's marks.
  for (const battle of list(result.seas?.battles)) {
    if (!(battle?.winner === 0 || battle?.winner === 1) || !clean(battle.place)) continue;
    const winners = list(battle.sides?.[battle.winner]);
    const losers = list(battle.sides?.[1 - battle.winner]);
    // (The war it was fought in, as the run named it; else the one the first of each side fight on opposite sides of.)
    const war = live.find((one) => clean(battle.warId, 64) && clean(one.id, 64) === clean(battle.warId, 64)) ?? warBetween(live, winners[0], losers[0]);
    const side = war ? sideIn(war, winners[0]) : -1;
    if (side < 0 || sideIn(war, losers[0]) !== 1 - side) continue;
    const sunk = list(battle.fleets?.[1 - battle.winner]).filter((fleet) => fleet?.sunk === true).length;
    moment(war, { d: clean(battle.date), k: "sea", s: side, at: clean(battle.place), ...(sunk > 0 ? { sunk } : {}) });
  }
  // The landings the run made (naval.js landCargo), and the places struck from the air or shelled from the sea that
  // were hit (airWar.js, fires.js paths): one moment a place a side, its first day.
  for (const said of list(result.seas?.log)) {
    if (said?.k !== "landing" || !clean(said.name)) continue;
    const war = warBetween(live, said.owner, said.on || said.holder || "") ?? live.find((one) => sideIn(one, said.owner) >= 0);
    if (war) moment(war, { d: clean(said.date), k: "landed", s: sideIn(war, said.owner), at: clean(said.name) });
  }
  const struck = new Set();
  for (const path of list(result.forces?.paths)) {
    if (path?.r !== "hit" || !clean(path.p) || !clean(path.v) || !["strike", "support", "interdict", "supply", "bombard"].includes(path.k)) continue;
    const war = warBetween(live, path.o, path.v);
    const key = `${clean(war?.id, 64)}|${path.o}|${path.p}`;
    if (!war || struck.has(key)) continue;
    struck.add(key);
    moment(war, { d: clean(list(result.dates)[path.d] ?? date), k: "bombed", s: sideIn(war, path.o), at: clean(path.p) });
  }
  // What each side lost, in men: a country's losses count in every war it is in.
  for (const loss of list(result.losses)) {
    for (const war of live) {
      const side = sideIn(war, loss.owner);
      if (side >= 0 && whole(loss.men) > 0) entryOf(war).lost[side] += whole(loss.men);
    }
  }
  // How each side stands at the end of the turn, in every war that has anything in the log.
  const formations = list(result.forces?.formations);
  for (const war of live) {
    const id = clean(war.id, 64);
    if (!next[id] && !formations.some((formation) => sideIn(war, formation.owner) >= 0)) continue;
    const counts = [0, 0];
    const strength = [0, 0];
    for (const formation of formations) {
      const side = sideIn(war, formation.owner);
      if (side < 0) continue;
      counts[side] += 1;
      strength[side] += Number(formation.strength) || 0;
    }
    if (counts[0] + counts[1] === 0 && !next[id]) continue;
    entryOf(war).strength.push([clean(date, 40), counts[0], counts[1], counts[0] > 0 ? Math.round(strength[0] / counts[0]) : 0, counts[1] > 0 ? Math.round(strength[1] / counts[1]) : 0]);
  }
  return normalizeForcesWarLog(next);
};
