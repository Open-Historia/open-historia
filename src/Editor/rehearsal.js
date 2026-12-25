/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// "Try it": a scenario's war rehearsed, as many days as the designer asks, by
// the real forces engine and the trained commander, before anyone plays it.
// Nothing is asked of any model and nothing is written.
//
//   the start     the world a new game of the scenario begins its first turn
//                 on, made as a new game makes it: the scenario's pre-history
//                 written into it (Game/AI/scenarioPrehistoryApply.js, the
//                 game's own), then its forces and its starting fronts stood
//                 up on them with the wars they are fought in (warPreview.js
//                 openingOf: forcesTurnCore.js beginWith,
//                 forces/scenarioFronts.js scenarioFrontsOnForces). Pairs the
//                 designer says to pretend are at war are put in the ledger
//                 for the rehearsal only (runtime/fronts/scenarioFronts.js
//                 scenarioFrontWars, as a front's war is written): never in
//                 the scenario
//   the run       one turn of so many days with no story, exactly as a time
//                 skip of that length fights its war before its story is asked
//                 for (forcesTurnCore.js rehearseTurn): nobody plays, every
//                 country is led by the commander, no story order is given.
//                 Stepped a day at a time; `pause` between days is where it is
//                 called off and its thread let breathe
//   what is kept  the run's own record of its days, as a world keeps it for
//                 the map's replay (the ways each formation went,
//                 forces/tracks.js; the ground's days, forces/ground.js), the
//                 regions that changed hands, the battles, the pockets, and,
//                 a day at a time, each country's formations lost. No
//                 checkpoint is taken: nothing is fought twice
//   the summary   each country's ground gained and lost by region name,
//                 formations lost, battles and pockets closed, up to a day
//   a day of it   the map as the game would draw it that evening: the
//                 counters along their ways (Game/Map/forcesMarchReplay.js),
//                 the bases and armies from further off (forcesFeatures.js),
//                 and the ground each side held (Game/Map/forcesGroundJobs.js
//                 groundAt and groundJobs, forcesGroundTree.js drawRegion)
//
// Pure, and runs in bare node; the Workshop and the designer run it in the War
// workspace's worker (warPreviewWorkerCore.js). Tested in rehearsal.test.js.

import { openingOf, previewSettingOf, PREVIEW_WEATHER_SEED } from "./warPreview.js";
import { prehistoryHasContent, prehistoryPayload } from "../runtime/scenarioPrehistory.js";
import { scenarioFrontWars } from "../runtime/fronts/scenarioFronts.js";
import { addGameDays, compareGameDates } from "../runtime/gameDates.js";
import { nameKey } from "../runtime/forces/parties.js";
import { scenarioPrehistoryApplied } from "../Game/AI/scenarioPrehistoryApply.js";
import { rehearseTurn } from "../Game/AI/forcesTurnCore.js";
import { armyFeatures, baseFeatures, formationFeatures } from "../Game/Map/forcesFeatures.js";
import { baseMarkFeatures, wingFeatures } from "../Game/Map/seaAirFeatures.js";
import { placeOnWay, waysOf } from "../Game/Map/forcesMarchReplay.js";
import { groundAt, groundJobs } from "../Game/Map/forcesGroundJobs.js";
import { drawRegion } from "../Game/Map/forcesGroundTree.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const EMPTY = Object.freeze({ type: "FeatureCollection", features: [] });

// The most regions' drawn ground kept between days of a replay, by what each was drawn from.
export const SHAPES_KEPT = 4000;

// ---- the start ------------------------------------------------------------------------------------------------------

// The pairs to pretend are at war, read: [[one, other]], each a pair of two different countries' names, once each.
export const pretendPairsOf = (pairs) => {
  const seen = new Set();
  const out = [];
  for (const pair of list(pairs)) {
    const one = clean(pair?.[0]);
    const other = clean(pair?.[1]);
    if (!one || !other || nameKey(one) === nameKey(other)) continue;
    const key = [nameKey(one), nameKey(other)].sort().join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push([one, other]);
  }
  return out;
};

// The wars of a ledger that are fought: those not ended.
const openWarsOf = (wars) => list(wars).filter((war) => clean(war?.status).toLowerCase() !== "ended");

// The world a new game of the scenario begins its first turn on: { world, game, setting, wars, pretended, history }.
//   seed      the preview's world ({ world, game }: warPreview.js previewWorldOf, or a scenario's saved world)
//   map, atlas, wars   the engine's map of it and the parts of war its scenario has (warPreview.js)
//   pretend   pairs of countries at war for the rehearsal only (pretendPairsOf)
// `wars`: the wars it begins with, each { title, sideA, sideB, pretend }; `history`: what its pre-history wrote, or null.
export const rehearsalStartOf = ({ seed, map, atlas, wars, pretend = [] }) => {
  const game = { ...(seed?.game ?? {}) };
  const startDate = clean(game.gameDate || game.startDate);
  let world = seed?.world ?? {};
  let history = null;
  // The scenario's pre-history, as the game writes it the first time it is opened (gameplay.js
  // maybeGeneratePregameHistory): its wars and its agreements are on the books from the first day.
  if (prehistoryHasContent(world.prehistory)) {
    const payload = prehistoryPayload(world.prehistory, { startDate });
    if (payload) {
      const applied = scenarioPrehistoryApplied(payload, { world, startDate });
      world = applied.world;
      history = applied.counts;
    }
  }
  const setting = previewSettingOf({ world, game, map, atlas, wars });
  const opening = openingOf({ world, game, atlas, setting });
  const ledger = list(opening.wars);
  const pairs = pretendPairsOf(pretend);
  const pretended = scenarioFrontWars(pairs.map(([one, other]) => ({ name: `${one} / ${other}`, war: true, sides: [[one], [other]] })), ledger, startDate);
  const begun = { ...world, forces: opening.forces, wars: [...ledger, ...pretended], scenarioFronts: [] };
  const made = new Set(pretended.map((war) => war.id));
  return {
    world: begun,
    game: { ...game, round: Number(game.round) || 1 },
    setting: previewSettingOf({ world: begun, game, map, atlas, wars }),
    wars: openWarsOf(begun.wars).map((war) => ({ title: clean(war.title), sideA: list(war.sideA).map(clean), sideB: list(war.sideB).map(clean), pretend: made.has(war.id) })),
    history,
  };
};

// ---- the run --------------------------------------------------------------------------------------------------------

// What each day of the run did that its result does not keep whole, read off the run as each evening leaves it:
// each country's formations lost (destroyed or given up), kept only as it changes, a few numbers a country; and the
// pockets closed that day, who closed each on whom (the world keeps no more than the first of them: forces/state.js
// FILLED_MOST). { day(run, day), lostBy(day), pocketsBy(day) }.
export const createDayRecord = () => {
  const owners = new Map();
  const losses = [];
  const pockets = [];
  let pocketsSeen = 0;
  return {
    day: (run, day) => {
      const changed = [];
      for (const entry of run?.losses?.values?.() ?? []) {
        const key = nameKey(entry.owner);
        const lost = (Number(entry.destroyed) || 0) + (Number(entry.surrendered) || 0);
        const known = owners.get(key);
        if (known && known.lost === lost) continue;
        owners.set(key, { owner: clean(entry.owner), lost });
        changed.push([clean(entry.owner), lost]);
      }
      losses[day] = changed;
      const filled = list(run?.filled);
      pockets[day] = filled.slice(pocketsSeen).map((entry) => [clean(entry?.from), clean(entry?.to)]);
      pocketsSeen = filled.length;
    },
    // Map name key => { owner, lost } by the end of `day`.
    lostBy: (day) => {
      const out = new Map();
      for (let at = 0; at <= Math.min(day, losses.length - 1); at += 1) {
        for (const [owner, lost] of losses[at] ?? []) out.set(nameKey(owner), { owner, lost });
      }
      return out;
    },
    // [[trapped, closer]] by the end of `day`.
    pocketsBy: (day) => pockets.slice(0, Math.max(0, day) + 1).flatMap((entries) => entries ?? []),
  };
};

// The run: { days, dates, result, record, ms }, `result` only what the summary and the replay read of the turn's, and
// `record` its days (createDayRecord).
//   start     rehearsalStartOf's
//   days      how many days: any number, none too many
//   pause     () => Promise, between days (where the run is called off: it throws)
//   onDay     (day, days) => void, as each is fought
export const runRehearsal = async ({ start, map, atlas, wars, days, pause = null, onDay = null }) => {
  const began = Date.now();
  const record = createDayRecord();
  const fought = await rehearseTurn({
    world: start.world,
    game: start.game,
    campaignId: PREVIEW_WEATHER_SEED,
    days: Math.max(1, Math.round(Number(days) || 1)),
    front: map.front,
    atlas,
    players: [],
    groups: wars.groups,
    navies: wars.navies,
    air: wars.air,
    airTransport: wars.airTransport,
    pause,
    onDay: (day, total, run) => {
      if (run) record.day(run, day);
      onDay?.(day, total);
    },
  });
  const result = fought.result;
  return {
    days: result.days,
    dates: list(result.dates),
    ms: Date.now() - began,
    record,
    result: {
      forces: result.forces,
      flips: list(result.flips),
      battles: list(result.battles),
      founded: list(result.founded),
      losses: list(result.losses),
    },
  };
};

// ---- the summary ----------------------------------------------------------------------------------------------------

// Who holds each region the run changed hands, by the end of `day`: Map regionId => { land, group, name }, the holders
// the records give it then (its land's and its group area's), from what the run changed of them in order.
export const holdersBy = (rehearsal, setting, day = Infinity) => {
  const readers = setting.readers;
  const out = new Map();
  for (const flip of rehearsal.result.flips) {
    if (!(flip.day < day + 1)) continue;
    const id = clean(flip.regionId);
    const now = out.get(id) ?? { land: clean(readers.controllerOf(id)), group: clean(readers.groupAreas?.[id]), name: clean(flip.name) };
    if (flip.kind === "control") now.land = clean(flip.to);
    else if (flip.kind === "groupTake") now.group = clean(flip.to);
    else if (flip.kind === "groupRelease") now.group = "";
    out.set(id, now);
  }
  return out;
};

const holderOfEntry = (entry) => entry.group || entry.land;

// What the run came to for each country by the end of `day` (all of it by default):
//   [{ owner, gained: [names], lost: [names], formationsLost, battles, pocketsClosed, pocketsLost }]
// the countries that did most first. Ground is a region whose holder by then is not who held it as the run began.
export const rehearsalSummaryOf = (rehearsal, setting, day = Infinity) => {
  const last = Math.min(Number.isFinite(day) ? day : rehearsal.days, rehearsal.days);
  const date = rehearsal.dates[Math.max(0, last)] ?? "";
  const rows = new Map();
  const rowOf = (owner) => {
    const key = nameKey(owner);
    if (!key) return null;
    if (!rows.has(key)) rows.set(key, { owner: clean(owner), gained: [], lost: [], formationsLost: 0, battles: 0, pocketsClosed: 0, pocketsLost: 0 });
    return rows.get(key);
  };
  const readers = setting.readers;
  for (const [id, now] of holdersBy(rehearsal, setting, last)) {
    const was = clean(readers.groupAreas?.[id]) || clean(readers.controllerOf(id));
    const is = holderOfEntry(now);
    if (nameKey(was) === nameKey(is)) continue;
    rowOf(is)?.gained.push(now.name || id);
    rowOf(was)?.lost.push(now.name || id);
  }
  const lostBy = last >= rehearsal.days
    ? new Map(rehearsal.result.losses.map((entry) => [nameKey(entry.owner), { owner: entry.owner, lost: (Number(entry.destroyed) || 0) + (Number(entry.surrendered) || 0) }]))
    : rehearsal.record.lostBy(last);
  for (const { owner, lost } of lostBy.values()) if (lost > 0) rowOf(owner).formationsLost = lost;
  // (A battle by the day it began.)
  const by = (at) => last >= rehearsal.days || !date || !clean(at) || compareGameDates(at, date) <= 0;
  for (const battle of rehearsal.result.battles) {
    if (!by(battle.fromDate)) continue;
    for (const side of list(battle.sides)) {
      const row = rowOf(side.owner);
      if (row) row.battles += 1;
    }
  }
  for (const [from, to] of rehearsal.record.pocketsBy(last)) {
    const closer = rowOf(to);
    const trapped = rowOf(from);
    if (closer) closer.pocketsClosed += 1;
    if (trapped) trapped.pocketsLost += 1;
  }
  const size = (row) => row.gained.length + row.lost.length + row.formationsLost + row.battles + row.pocketsClosed + row.pocketsLost;
  return [...rows.values()]
    .filter((row) => size(row) > 0)
    .map((row) => ({ ...row, gained: [...new Set(row.gained)].sort(), lost: [...new Set(row.lost)].sort() }))
    .sort((one, other) => size(other) - size(one) || (nameKey(one.owner) < nameKey(other.owner) ? -1 : 1));
};

// ---- a day of it on the map -----------------------------------------------------------------------------------------

// The forces as they stood on the evening of `day`: each formation and fleet that went somewhere where its way had it
// then, one not yet there before its way began left out (Game/Map/forcesMarchReplay.js replayFrame, applied to the
// forces themselves so that the bases and armies drawn from further off are those of that day too).
export const forcesOnDay = (forces, day) => {
  const ways = waysOf(forces?.tracks);
  const moved = (entries) => {
    const out = [];
    for (const entry of list(entries)) {
      const way = ways.get(entry?.id);
      if (!way || !(day < way[way.length - 1].day)) {
        out.push(entry);
        continue;
      }
      if (day < way[0].day) continue;
      const at = placeOnWay(way, day);
      out.push(at ? { ...entry, lng: at[0], lat: at[1] } : entry);
    }
    return out;
  };
  return { ...forces, formations: moved(forces?.formations), fleets: moved(forces?.fleets) };
};

// What is kept of a rehearsal's replay between its days: the shapes each region's ground was drawn as, by what it was
// drawn from (forcesGroundJobs.js: the same key is the same shapes).
export const createReplay = () => ({ shapes: new Map() });

// The map on the evening of `day`: { day, date, forces: { counters, stations, armies, wings, bases }, ground: { fills,
// borders } }, each a FeatureCollection, a fill's `rgb` its holder's colour.
//   clip     polygon-clipping
//   colorOf  (name) => "rgb(r, g, b)"
export const rehearsalFrameOf = ({ rehearsal, replay, setting, atlas, clip, day, colorOf }) => {
  const at = Math.max(0, Math.min(rehearsal.days, Math.round(Number(day) || 0)));
  const forces = rehearsal.result.forces;
  const shown = forcesOnDay(forces, at);
  // The ground: each region with ground taken in it that evening, and each that had changed hands by then, drawn whole
  // where nothing of it is painted.
  const holders = holdersBy(rehearsal, setting, at);
  const founded = new Set(rehearsal.result.founded.map((entry) => nameKey(entry.name)));
  const readers = setting.readers;
  const isGroup = (name) => Boolean(readers.isGroup?.(name)) || founded.has(nameKey(name));
  const landOf = (id) => holders.get(id)?.land ?? clean(readers.controllerOf(id));
  const groupOf = (id) => holders.get(id)?.group ?? clean(readers.groupAreas?.[id]);
  const changed = new Set([...holders.keys()].filter((id) => {
    const was = clean(readers.groupAreas?.[id]) || clean(readers.controllerOf(id));
    return nameKey(was) !== nameKey(holderOfEntry(holders.get(id)));
  }));
  const ground = groundAt({ tree: forces?.tree ?? null, days: forces?.days ?? null, tracks: forces?.tracks ?? null, day: at });
  const jobs = groundJobs({ atlas, ground, landOf, groupOf, isGroup, also: changed });
  const fills = [];
  const borders = [];
  for (const { key, job } of jobs) {
    let shapes = replay.shapes.get(key);
    if (shapes === undefined) {
      try {
        shapes = drawRegion(clip, atlas, job);
      } catch {
        shapes = null;
      }
      replay.shapes.set(key, shapes);
      while (replay.shapes.size > SHAPES_KEPT) replay.shapes.delete(replay.shapes.keys().next().value);
    }
    if (!shapes) continue;
    for (const fill of shapes.fills) {
      fills.push({ type: "Feature", geometry: { type: "MultiPolygon", coordinates: fill.polygons }, properties: { region: job.id, rgb: colorOf(fill.group || fill.land) } });
    }
    for (const line of shapes.borders) borders.push({ type: "Feature", geometry: { type: "LineString", coordinates: line }, properties: { region: job.id } });
  }
  return {
    day: at,
    date: rehearsal.dates[at] ?? (rehearsal.dates[0] ? addGameDays(rehearsal.dates[0], at) : ""),
    forces: {
      counters: formationFeatures(shown, { colorOf }),
      stations: baseFeatures(shown, { colorOf }),
      armies: armyFeatures(shown, { colorOf }),
      wings: wingFeatures(shown, { colorOf }),
      bases: baseMarkFeatures(shown, { colorOf }),
    },
    ground: {
      fills: fills.length > 0 ? { type: "FeatureCollection", features: fills } : EMPTY,
      borders: borders.length > 0 ? { type: "FeatureCollection", features: borders } : EMPTY,
    },
  };
};
