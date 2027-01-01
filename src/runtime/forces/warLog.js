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

import { cleanWarId, MAX_WAR_SIDE_MEMBERS } from "../warRecord.js";
import { nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const whole = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);

// Only closed or orphaned records count towards the archive limit.
export const WAR_LOG_WARS_MOST = 24;
export const WAR_LOG_MOMENTS_MOST = 160;
export const WAR_LOG_STRENGTH_MOST = 48;
const KINDS = new Set(["city", "region", "ring", "breached", "battle", "sea", "landed", "bombed"]);
// A fight of fewer days than this, with little lost, is not kept as a moment of the war.
const BATTLE_DAYS_LEAST = 2;

// Older saves shortened war ids to 64 characters. Restore the complete
// reference only for one possible match. Never assign a shared legacy
// total to both an original war and its renewal.
const keptLogs = (value, wars) => {
  const active = new Set(), byPrefix = new Map(), keep = new Map(), archive = [];
  for (const war of list(wars)) {
    const id = cleanWarId(war?.id);
    if (!id) continue;
    if (war.status !== "ended") active.add(id);
    if (id.length >= 64) {
      const prefix = id.slice(0, 64);
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
      byPrefix.get(prefix).push(war);
    }
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!isRecord(entry)) continue;
    let id = cleanWarId(key);
    if (!id) continue;
    const matches = byPrefix.get(id);
    if (matches && !matches.some(war => war.id === id)) {
      const possible = matches.filter(war => !entry.opened || !war.startedDate || war.startedDate === entry.opened);
      if (possible.length === 1 && !Object.hasOwn(value, possible[0].id)) id = possible[0].id;
    }
    if (active.has(id)) keep.set(id, entry);
    else archive.push([id, entry]);
  }
  return [...archive.slice(-WAR_LOG_WARS_MOST), ...keep];
};

// A log as the world keeps it, cut to its own fields and sizes.
export const normalizeForcesWarLog = (value, wars = []) => {
  if (!isRecord(value)) return null;
  const out = Object.create(null);
  for (const [id, entry] of keptLogs(value, wars)) {
    const sides = [0, 1].map((side) => list(entry.sides?.[side]).map((name) => clean(name)).filter(Boolean).slice(0, MAX_WAR_SIDE_MEMBERS));
    if (sides[0].length === 0 || sides[1].length === 0) continue;
    out[id] = {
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
  return Object.keys(out).length > 0 ? { ...out } : null;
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

// Cost each loss once. A battle may contain several opponents from
// different wars. Use the actual strength taken by each opponent. Spread
// unattributed attrition in proportion to this period's fighting. In an
// older report with no battles or attribution, share it evenly. Rounding
// never creates a person or drops the last one.
export function lossesByWar(wars, result) {
  const sums = new Map(), sides = new Map();
  for (const war of wars) {
    for (const side of [0, 1]) for (const owner of list(side ? war.sideB : war.sideA)) {
      const key = nameKey(owner);
      if (!key) continue;
      if (!sides.has(key)) sides.set(key, new Map());
      sides.get(key).set(war, side);
    }
  }
  for (const loss of list(result?.losses)) {
    const owner = nameKey(loss?.owner), entries = sides.get(owner);
    const total = whole(loss?.men);
    if (!entries || !total) continue;
    const rows = [...entries].map(([war, side]) => ({ war, side, weight: 0 }));
    const matched = new Set(list(loss.against).map(hit => hit?.warId).filter(Boolean));
    const active = rows.filter(row => row.war.status !== "ceasefire" || matched.has(row.war.id));
    const fighting = active.length ? active : rows;
    const weight = (opponent, points, warId = "") => {
      const other = sides.get(nameKey(opponent));
      if (!other || !Number.isFinite(points) || !(points > 0)) return;
      const match = fighting.filter(({ war, side }) => (!warId || warId === war.id) && other.get(war) === 1 - side);
      for (const row of match) row.weight += points / match.length;
    };
    if (fighting.length > 1) {
      for (const hit of list(loss.against)) weight(hit?.owner, hit?.strength, hit?.warId);
      if (!fighting.some(row => row.weight)) for (const battle of list(result.battles)) {
        const mine = list(battle.sides).find(side => nameKey(side.owner) === owner);
        if (!mine) continue;
        const opponents = list(battle.sides).filter(side => side !== mine);
        for (const other of opponents) weight(other.owner, (mine.lost || 1) / opponents.length);
      }
    }
    const sum = fighting.reduce((n, row) => n + row.weight, 0);
    let accrued = 0, accounted = 0;
    for (const [i, row] of fighting.entries()) {
      accrued += sum ? row.weight / sum : 1 / fighting.length;
      const charged = i === fighting.length - 1 ? total : Math.round(total * accrued);
      if (!sums.has(row.war)) sums.set(row.war, [0, 0]);
      sums.get(row.war)[row.side] += charged - accounted;
      accounted = charged;
    }
  }
  return sums;
}

// A turn's run added to the log.
//   log      world.forcesWarLog as it stands
//   wars     the wars as the turn began (world.wars): those it attributes to; an ended one is marked closed
//   result   the turn's run (AI/forcesApply.js applyTurnForces: run.js result)
//   date     the date the turn lands on
export const logForcesWars = (log, { wars = [], result = null, date = "" } = {}) => {
  // Include new belligerents and wars opened within a skip. For a war
  // settled this period still count what was lost before the settlement.
  const combined = new Map(list(wars).filter(war => isRecord(war) && cleanWarId(war.id)).map(war => [war.id, war]));
  for (const war of list(result?.warsAfter)) {
    if (!isRecord(war) || !cleanWarId(war.id)) continue;
    const prior = combined.get(war.id);
    if (war.status === "ended" && (prior?.status === "ended"
      || (!prior && (!result.fromDate || !war.startedDate || war.startedDate < result.fromDate || war.startedDate > date)))) continue;
    const members = key => [...new Set([...list(prior?.[key]), ...list(war[key])])];
    combined.set(war.id, { ...war, status: war.status === "ended" ? "active" : war.status,
      sideA: members("sideA"), sideB: members("sideB") });
  }
  const all = [...combined.values()];
  const live = all.filter((war) => clean(war.status) !== "ended");
  const next = Object.assign(Object.create(null), normalizeForcesWarLog(log, all));
  const entryOf = (war) => {
    const id = cleanWarId(war.id);
    if (!next[id]) next[id] = { title: clean(war.title || war.name, 160), sides: [list(war.sideA).map((name) => clean(name)), list(war.sideB).map((name) => clean(name))], opened: clean(war.startedDate, 40), closed: "", moments: [], strength: [], lost: [0, 0], regions: [0, 0] };
    else next[id] = { ...next[id], moments: [...next[id].moments], strength: [...next[id].strength], lost: [...next[id].lost], regions: [...next[id].regions] };
    return next[id];
  };
  // An ended war the log has: the day it ended.
  for (const war of all) {
    const id = cleanWarId(war.id);
    if (clean(war.status) === "ended" && next[id] && !next[id].closed) next[id] = { ...next[id], closed: clean(war.endedDate || war.lastUpdatedDate || date, 40) };
  }
  if (!result || live.length === 0) return normalizeForcesWarLog(next, all);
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
    const war = live.find((one) => cleanWarId(battle.warId) && cleanWarId(one.id) === cleanWarId(battle.warId)) ?? warBetween(live, winners[0], losers[0]);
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
    const key = `${cleanWarId(war?.id)}|${path.o}|${path.p}`;
    if (!war || struck.has(key)) continue;
    struck.add(key);
    moment(war, { d: clean(list(result.dates)[path.d] ?? date), k: "bombed", s: sideIn(war, path.o), at: clean(path.p) });
  }
  for (const [war, lost] of lossesByWar(live, result)) {
    if (!lost[0] && !lost[1]) continue;
    const entry = entryOf(war);
    entry.lost[0] += lost[0];
    entry.lost[1] += lost[1];
  }
  // How each side stands at the end of the turn, in every war that has anything in the log.
  const formations = list(result.forces?.formations);
  for (const war of live) {
    const id = cleanWarId(war.id);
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
    const entry = entryOf(war);
    entry.sides = [list(war.sideA), list(war.sideB)].map((side, i) => [...new Set([...side, ...entry.sides[i]])]);
    if (war.endedDate) entry.closed = clean(war.endedDate, 40);
    entry.strength.push([clean(date, 40), counts[0], counts[1], counts[0] > 0 ? Math.round(strength[0] / counts[0]) : 0, counts[1] > 0 ? Math.round(strength[1] / counts[1]) : 0]);
  }
  return normalizeForcesWarLog(next, all);
};
