/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// "Try it": a test fight. Two of the scenario's own kinds of troops put
// against each other on a small piece of ground of the designer's choosing
// (a region type or a level of hard ground), in a weather of its choosing (a
// season of one of its climate zones, or none), the defenders dug in as deep
// as it says, so many formations a side, fought by the real forces engine for
// so many days on the sandbox its own tests fight on (runtime/forces/testKit.js
// worldOf). The attackers are ordered to take the defenders' ground and the
// defenders to hold it; nothing else is at war, nobody is called up, and no
// reserves make good what is lost, so that what comes back is the two kinds of
// troops against each other and nothing more:
//
//   strength   each side's strength in all at the end of every day, the first
//              day's morning first (100 a formation at full strength)
//   left       how many formations each side has at the end
//   held       of the defenders' regions, how many the attackers hold at the
//              end, and the share of the defenders' ground they hold
//
// Pure, and runs in bare node; the designer runs it in its worker
// (warPreviewWorkerCore.js). Tested in testFight.test.js.

import { worldOf, war } from "../runtime/forces/testKit.js";
import { squareMap } from "../runtime/forces/testMap.js";
import { normalizeUnitTypes } from "../runtime/unitTypes.js";
import { troopTypesOf } from "../runtime/forces/troopTypes.js";
import { LAND_KINDS } from "../runtime/forces/constants.js";
import { addGameDays, parseGameDate } from "../runtime/gameDates.js";
import { normalizeClimateZones } from "../runtime/warGeography.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// The two sides, by the names the sandbox calls them (never shown: the page names each side by its troops).
export const FIGHT_SIDES = Object.freeze(["Attackers", "Defenders"]);
// The most formations a side, and days, a test fight takes.
export const FIGHT_FORMATIONS_MOST = 60;
export const FIGHT_DAYS_MOST = 365;
// How deep the defenders may be dug in: none, a scrape, field works, a base's works (forces/constants.js works scale).
export const FIGHT_WORKS = Object.freeze([0, 1, 2, 3]);
// The sandbox: so many rows of squares, half a degree a side, the attackers' columns to the west.
const STEP = 0.5;
const COLUMNS = 3;

// The kinds of troops a test fight may put in the field: the scenario's own troop types ({ type: id, name, kind }),
// and an ordinary formation of each kind of the land army ({ kind }).
export const fightTroopsOf = (unitTypes) => [
  ...troopTypesOf(unitTypes).map((type) => ({ type: type.id, name: clean(type.name), kind: type.base })),
  ...LAND_KINDS.map((kind) => ({ kind })),
];

// A side as asked: { type, kind } of fightTroopsOf (by `type` where it names one of the scenario's), and how many.
const troopOf = (types, pick) => {
  const wanted = clean(pick?.type);
  const type = wanted ? types.find((entry) => entry.id === wanted) : null;
  if (type) return { kind: type.base, unitType: type.id };
  return { kind: LAND_KINDS.includes(pick?.kind) ? pick.kind : "infantry", unitType: "" };
};
const countOf = (value) => Math.max(1, Math.min(FIGHT_FORMATIONS_MOST, Math.round(Number(value) || 1)));

// The day the fight begins: the first of the season picked (its MM-DD in the scenario's year), else the scenario's date.
const firstDayOf = (date, season) => {
  const parsed = parseGameDate(date);
  const start = /^(\d{2})-(\d{2})$/.exec(clean(season?.start));
  if (!parsed || !start) return clean(date) || "2000-01-01";
  const year = parsed.year < 0 ? `-${String(-parsed.year).padStart(4, "0")}` : String(parsed.year).padStart(4, "0");
  return parseGameDate(`${year}-${start[1]}-${start[2]}`) ? `${year}-${start[1]}-${start[2]}` : clean(date);
};

// The test fight: { days, strength: [[...], [...]], formations: [[...], [...]], left: [a, b], held: { regions, of, share } }.
//   attackers, defenders   { type | kind, count } each
//   unitTypes     the scenario's unit types
//   regionTypes   the scenario's region types; `regionType` the id of the one the ground is of ("": the usual)
//   terrain       the level of hard ground over all of it, 0 to 10
//   zone          one of the scenario's climate zones (as it keeps it), and `season` the name of one of its seasons: the
//                 fight is fought in that zone's weather from that season's first day. No zone: no weather
//   date          the scenario's date (the year a season falls in; the day the fight begins where none is picked)
//   works         how deep the defenders are dug in (FIGHT_WORKS)
//   era           the scenario's era (runtime/unitMotion.js eraOf)
//   days          how many days (1 to FIGHT_DAYS_MOST)
export const testFightOf = ({ attackers = {}, defenders = {}, unitTypes = [], regionTypes = [], regionType = "", terrain = 0, zone = null, season = "", date = "", works = 0, era = 2, days = 30 } = {}) => {
  const types = normalizeUnitTypes(unitTypes);
  const counts = [countOf(attackers.count), countOf(defenders.count)];
  const troops = [troopOf(types, attackers), troopOf(types, defenders)];
  const rows = Math.max(2, Math.min(12, Math.ceil(Math.max(...counts) / 3)));
  const layout = Array.from({ length: rows }, () => "A".repeat(COLUMNS) + "B".repeat(COLUMNS));
  const west = 20;
  const north = 50 + (rows * STEP) / 2;
  const map = squareMap({ layout, legend: { A: FIGHT_SIDES[0], B: FIGHT_SIDES[1] }, step: STEP, west, north });
  const typeId = clean(regionType);
  if (typeId) for (const region of map.regions) region.typeId = typeId;
  const box = [[west, north], [west + 2 * COLUMNS * STEP, north], [west + 2 * COLUMNS * STEP, north - rows * STEP], [west, north - rows * STEP], [west, north]];
  const level = Math.max(0, Math.min(10, Math.round(Number(terrain) || 0)));
  // The weather: the zone picked laid over the whole sandbox, from the first day of its season picked.
  const [picked] = zone ? normalizeClimateZones([{ ...zone, rings: [box] }]) : [];
  const first = firstDayOf(date, picked?.seasons.find((entry) => entry.name === clean(season)) ?? null);
  const world = worldOf({
    map,
    step: STEP,
    wars: [war(FIGHT_SIDES[0], FIGHT_SIDES[1])],
    era,
    seed: "try-it",
    unitTypes: types,
    regionTypes: list(regionTypes),
    terrainAreas: level > 0 ? [{ level, rings: [box] }] : [],
    weather: picked ? { seed: "try-it", zones: [picked], freezing: [] } : null,
    date: first,
    dateOf: (day) => addGameDays(first, day) || first,
    // (No reserves: what is lost stays lost.)
    menLeft: () => 0,
  });
  // Each side's formations in rows down its own front column, a few to a square.
  const stand = (side) => {
    const ids = [];
    const column = side === 0 ? COLUMNS - 1 : COLUMNS;
    for (let at = 0; at < counts[side]; at += 1) {
      const row = at % rows;
      const deep = Math.floor(at / rows);
      const formation = world.stand(FIGHT_SIDES[side], row, column, {
        ...troops[side],
        east: (side === 0 ? -1 : 1) * (0.15 + 0.12 * deep),
        north: 0.25 - 0.5 * ((deep % 3) / 3),
        mode: side === 0 ? "attack" : "defend",
        ...(side === 1 ? { works: FIGHT_WORKS.includes(Number(works)) ? Number(works) : 0 } : {}),
      });
      ids.push(formation.id);
    }
    return ids;
  };
  const attacking = stand(0);
  const holding = stand(1);
  const theirs = map.regions.filter((region) => map.owners.get(region.id) === FIGHT_SIDES[1]).map((region) => region.id);
  world.order({ owner: FIGHT_SIDES[0], kind: "attack", units: attacking, regions: theirs });
  world.order({ owner: FIGHT_SIDES[1], kind: "hold", units: holding, stand: true });
  const run = world.begin();
  const total = Math.max(1, Math.min(FIGHT_DAYS_MOST, Math.round(Number(days) || 1)));
  const strength = [[], []];
  const formations = [[], []];
  const count = () => {
    for (const side of [0, 1]) {
      let sum = 0;
      let alive = 0;
      for (const troop of run.troops) {
        if (troop.gone || troop.owner !== FIGHT_SIDES[side]) continue;
        sum += troop.strength;
        alive += 1;
      }
      strength[side].push(Math.round(sum * 10) / 10);
      formations[side].push(alive);
    }
  };
  count();
  for (let day = 0; day < total; day += 1) {
    run.step();
    count();
  }
  const result = run.result();
  // The defenders' ground the attackers hold: their regions, and their share of its leaves (forces/tree/painted.js).
  const taken = theirs.filter((id) => run.holders.holder(world.atlas.indexOf.get(id)) === FIGHT_SIDES[0]).length;
  const share = groundShareOf(run, world, theirs);
  return {
    days: total,
    from: first,
    strength,
    formations,
    left: [formations[0][formations[0].length - 1], formations[1][formations[1].length - 1]],
    held: { regions: taken, of: theirs.length, share },
    battles: list(result.battles).length,
  };
};

// The share of some regions' ground the attackers hold at the end: each region's share of its ground theirs, as the
// ground measures it (forces/ground.js shareOf), the regions alike (the sandbox's squares are all but the same size).
const groundShareOf = (run, world, ids) => {
  if (ids.length === 0) return 0;
  let held = 0;
  for (const id of ids) held += Math.max(0, Math.min(1, run.ground.shareOf(world.atlas.indexOf.get(id), (owner) => owner === FIGHT_SIDES[0])));
  return Math.round((held / ids.length) * 1000) / 1000;
};
