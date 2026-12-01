/*! Open Historia — a turn's land war: the game's side of the forces engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// forcesTurn.js is the turn's side of the conversation with the forces engine
// (runtime/forces/) and knows nothing of the game: it is handed a world, the
// events and the map. This is where the game hands them over:
//
//   forcesOn            whether this game's land war is fought by the forces engine
//   worldForces         a world's forces as the engine first finds them: what it
//                       keeps, else its old battlefields' troops carried over, and
//                       an army at home for everybody without one (forces/begin.js)
//   seatedWorldForces   a save's forces from before no two formations stood on one
//                       place, re-seated once (forces/separation.js)
//   forecastTurnForces  a turn about to be asked for: the period is fought under
//                       the orders that stand, so that its story is written
//                       knowing how the war went. No request is made
//   applyTurnForces     a turn being applied: the same run, with what the story's
//                       own events and the war ledger do put on their days; its
//                       changes of hands are put on the turn's events
//   rehearseForces      the war room's rehearsal: the same run again, for as many
//                       days as are asked, nothing written
//   forcesLiveBlock     the [Forces] block of a time skip's prompt
//
// The map as the engine knows it (runtime/forces/atlas.js) is built once for a
// map from its regions' own shapes and kept while it is played.

import { logDebugEvent } from "../../runtime/debugLog.js";
import { isActiveFeatureEnabled } from "../../runtime/gameFeatures.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { waterTypeIds } from "../../runtime/regionTypes.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { eraSettingOf, warSettingsOf } from "../../runtime/warSettings.js";
import { normalizeTerrainAreas } from "../../runtime/warGeography.js";
import { terrainAreasOf } from "../../runtime/worldGeographyDefaults.js";
import { isBoundToDefend } from "../../runtime/alliances.js";
import { mixOf, readMilitary } from "../../runtime/fronts/military.js";
import { buildAtlas } from "../../runtime/forces/atlas.js";
import { createTrialPool, trialCoresOf } from "../../runtime/forces/trialPool.js";
import { beginForces } from "../../runtime/forces/begin.js";
import { LAND_KINDS } from "../../runtime/forces/constants.js";
import { formationPhrase } from "../../runtime/forces/formationNames.js";
import { seatForces } from "../../runtime/forces/separation.js";
import { troopTypeName, troopTypesOf } from "../../runtime/forces/troopTypes.js";
import { describeUnitType } from "../../runtime/unitTypes.js";
import { bodyReport, bodyText, holdingsOf, holdingsText, readGround } from "../../runtime/forces/report.js";
import { readFrontMap, warStagesOf } from "./frontApply.js";
import { forcesAllowed, forcesOn, onOldBattlefields } from "./frontsGate.js";
import { engineRegionsOf, frontWorldReaders } from "./frontTurn.js";
import { COMMANDER_OF_DIFFICULTY, COMMANDER_PLAINER, COMMANDER_THOROUGH, facingPlayers, forcesOnEvents, forcesSpan, landSpawnsAsOrders, menOfPeople, runTurnForces, stripForcesOps } from "./forcesTurn.js";
import { difficultyMeta, normalizeDifficulty } from "../../runtime/difficulty.js";
import { FAIR_EDGE, edgeOfDifficulty, shortEdge } from "../../runtime/forces/tilt.js";
import { normalizeBlockades, shortageOfBlockade } from "../../runtime/naval/blockade.js";
import { shortagesTogether, wearinessGoingIn, wearyShortage } from "../../runtime/warWeariness.js";
import { normalizeWarResources, resourceShortage } from "../../runtime/warResources.js";
import { forcesNewsBlock, playerForcesNews } from "./forcesNews.js";

export { forcesAllowed, forcesOn, onOldBattlefields };

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();

// The atlases of the maps played this session, by the map's own key.
const ATLASES_KEPT = 3;
const atlases = new Map();
const atlasOf = async (front, world, loadRegions) => {
  const key = clean(front.map?.key);
  if (atlases.has(key)) return atlases.get(key);
  const shapes = typeof loadRegions === "function" ? await loadRegions() : null;
  if (!shapes) return null;
  const regions = engineRegionsOf(shapes, { nameOf: (id) => front.names.get(id) });
  const options = { water: waterTypeIds(list(world?.regionTypes)), map: front.map };
  const atlas = buildAtlas(regions, options);
  // (What it was built from, for the cores the commanders' copies of the war are tried on to build it again: trialPoolOf.)
  atlas.madeFrom = { key, regions, options };
  atlases.set(key, atlas);
  while (atlases.size > ATLASES_KEPT) atlases.delete(atlases.keys().next().value);
  return atlas;
};

// The cores the commanders' copies of the war are tried on, together (runtime/forces/trialPool.js), each with the map
// built again from what the engine's own was built from: one pool for the map being played, made the first time a war
// is fought on it and let go when another map is. None where Web Workers cannot be had, or on a machine of few cores:
// the copies are then tried on the page's own, one after another, as before, and the war is the same war.
let trialPool = null;
let trialPoolKey = "";
const trialPoolOf = (atlas) => {
  const made = atlas?.madeFrom;
  if (!made || typeof Worker === "undefined") return null;
  if (trialPool && trialPoolKey === made.key) return trialPool;
  const size = trialCoresOf(globalThis.navigator?.hardwareConcurrency);
  if (!(size > 0)) return null;
  trialPool?.close();
  trialPoolKey = made.key;
  trialPool = createTrialPool({
    size,
    map: { regions: made.regions, options: made.options },
    spawn: () => new Worker(new URL("./forcesTrialWorker.js", import.meta.url), { type: "module", name: "openhistoria-forces-trials" }),
  });
  return trialPool;
};

// ---- the sea and what a country is short of, for its land war ----------------------------------------------------
// (Kept here, apart from the rest of the run's setting, so that the war at sea the forces engine is to fight itself
// (the naval-in-forces work) replaces only these two readers: where its own fleets decide who is cut off, seaOpenOf
// and the blockade's part of landShortagesOf read that instead of world.blockades.)
//
// A blockade that closes at least SEA_SHUT_COVERED of a country's coast shuts its sea: its supply comes by land
// alone (runtime/forces/supply.js `seaOpen`), so a blockaded island army is cut off from home as it should be.
export const SEA_SHUT_COVERED = 0.5;
// (owner) => false where its sea is shut by the blockades standing as the period begins (runtime/naval/blockade.js).
export const seaOpenOf = (world) => {
  const shut = new Set(normalizeBlockades(world?.blockades).filter((record) => record.covered >= SEA_SHUT_COVERED).map((record) => fold(record.country)));
  return (owner) => !shut.has(fold(owner));
};
// How short each country's armies are, 0 to 1, as the period begins: by a blockade that has stood (shortageOfBlockade),
// by weariness of its wars past WEARY_FROM (wearyShortage), and, where the scenario's wars spend war resources, by
// running low on them (resourceShortage), all together. What the old battlefields weighed a side by (frontTurn.js);
// on the forces engine each country's own troops (tilt.js shortEdge): they fight and march a little worse, are mended
// more slowly, and it may field fewer. A Map of name keys (fold); a country short of nothing is not in it.
//   wars      the wars the period is fought by
//   startOf   (name) => the weariness a country at war the game holds none for goes in with (its military figures)
//   supply    whether the scenario's wars spend war resources (warSettings mechanics.supply)
export const landShortagesOf = (world, { wars = [], startOf = null, supply = false } = {}) => {
  const short = new Map();
  const add = (country, lacks) => {
    if (!(lacks > 0) || !clean(country)) return;
    short.set(fold(country), shortagesTogether(short.get(fold(country)) ?? 0, lacks));
  };
  for (const record of normalizeBlockades(world?.blockades)) add(record.country, shortageOfBlockade(record));
  for (const entry of wearinessGoingIn(world?.warWeariness, { wars, startOf })) add(entry.country, wearyShortage(entry.value));
  if (supply) for (const entry of normalizeWarResources(world?.warResources)) add(entry.country, resourceShortage(entry.value));
  return short;
};
// (owner) => the edge its shortage leaves it (tilt.js shortEdge), or null where it is short of nothing.
export const shortageEdgeOf = (short) => (owner) => {
  const lacks = short.get(fold(owner)) ?? 0;
  return lacks > 0 ? shortEdge(FAIR_EDGE, lacks) : null;
};

// The town a country's sheet of statistics names as its capital, by the country's name: "" where it names none.
const capitalsOf = (world) => {
  const named = new Map();
  for (const [name, sheet] of Object.entries(world?.countryStats && typeof world.countryStats === "object" ? world.countryStats : {})) {
    const capital = clean(sheet?.capital);
    if (capital) named.set(fold(name), capital);
  }
  return (owner) => named.get(fold(owner)) ?? "";
};

// Everything the engine is told of a world that is not its forces: the map,
// who holds what, the towns, each country's figures, who plays what. The war
// room and the map read the same (forcesSetting), so what they show is what
// the engine fights on.
const settingOf = async ({ world, game, campaignId, loadRegions }) => {
  const front = await readFrontMap(world, game, campaignId);
  const atlas = await atlasOf(front, world, loadRegions);
  if (!atlas) return null;
  const readers = { ...frontWorldReaders(world, { baseOwners: front.baseOwners, groups: isActiveFeatureEnabled("groups") }), capitalOf: capitalsOf(world) };
  const settings = warSettingsOf(world);
  const military = settings.mechanics.military === true;
  const era = eraOf(clean(game?.gameDate), eraSettingOf(world));
  const groupAreas = readers.groupAreas ?? {};
  return {
    atlas,
    readers,
    cities: list(front.map?.cities),
    era,
    military,
    players: humanCountriesOf(game),
    // The game's difficulty and the scenario's wars meant to end one way: what the countries that fight a person are
    // given, and who leads them (forcesTurn.js forcesInput).
    difficulty: normalizeDifficulty(game?.difficulty),
    outcomes: list(settings.outcomes),
    terrainAreas: settings.mechanics.terrain === true ? normalizeTerrainAreas(terrainAreasOf(world)).filter((area) => area.level > 0) : [],
    holderOf: (region) => clean(groupAreas[atlas.regions[region].id]) || readers.controllerOf(atlas.regions[region].id),
    weightOf: readers.strengthOf,
    weighed: readers.weighed,
    mixOf: (owner) => (military ? mixOf(readMilitary(readers.militaryOf(owner))) : null),
    // All the men its people can give under arms: its peacetime army is raised within it.
    menOf: menOfPeople(readers, { military }),
    // A country lets onto its ground the troops of one it is bound to defend, or that is bound to defend it.
    access: (owner, host) => isBoundToDefend(world, owner, host) || isBoundToDefend(world, host, owner),
    // Whose sea the blockades shut, and how short each country is (seaOpenOf, landShortagesOf: the naval work's seam).
    seaOpen: seaOpenOf(world),
    shortEdgeOf: shortageEdgeOf(landShortagesOf(world, {
      wars: list(world?.wars),
      startOf: military ? (name) => readers.militaryOf(name)?.weariness ?? null : null,
      supply: settings.mechanics.supply === true,
    })),
  };
};

export const forcesSetting = settingOf;

// A world's forces as the engine first finds them, on the setting read for it (forces/begin.js).
const beginWith = (world, setting) => beginForces({
  world,
  atlas: setting.atlas,
  cities: setting.cities,
  holderOf: setting.holderOf,
  weightOf: setting.weightOf,
  weighed: setting.weighed,
  mixOf: setting.mixOf,
  menOf: setting.menOf,
  era: setting.era,
});

// A world's forces as the engine first finds them, with what was done to make
// them: { forces, carried, raised }. null where the map cannot be read.
export const worldForces = async ({ world = {}, game = {}, campaignId = "", loadRegions = null } = {}) => {
  const setting = await settingOf({ world, game, campaignId, loadRegions });
  if (!setting) return null;
  return beginWith(world, setting);
};

// A world's forces from before formations were kept apart, re-seated so that nobody stands on another's place
// (forces/separation.js seatForces: round where each stood, its works kept), and marked so: done once. null where
// the map cannot be read.
export const seatedWorldForces = async ({ world = {}, game = {}, campaignId = "", loadRegions = null } = {}) => {
  const setting = await settingOf({ world, game, campaignId, loadRegions });
  if (!setting) return null;
  return seatForces(world.forces, { atlas: setting.atlas, holderOf: setting.holderOf, era: setting.era });
};

// Who holds a place as the engine paints it, (lng, lat) => holder ("" off the map), for those that ask of a place
// rather than of a region (the chart fortified lines are held to: frontApply.js warRoomChartFor). null where no
// ground has been taken inside a region, or the map cannot be read: then a region's holder in the records is all
// there is to go by.
export const forcesGroundAt = async ({ world = {}, game = {}, campaignId = "", loadRegions = null } = {}) => {
  const claims = world?.forces?.claims;
  if (!claims || typeof claims !== "object" || Object.keys(claims).length === 0) return null;
  const setting = await settingOf({ world, game, campaignId, loadRegions });
  if (!setting) return null;
  const { ground, atlas } = readGround({
    atlas: setting.atlas,
    forces: world.forces,
    controllerOf: setting.readers.controllerOf,
    sovereignOf: setting.readers.sovereignOf,
    groupOf: (id) => clean(setting.readers.groupAreas?.[id]),
    isGroup: setting.readers.isGroup,
  });
  return (lng, lat) => {
    const region = atlas.regionAt(Number(lng), Number(lat));
    return region >= 0 ? clean(ground.holderAt(Number(lng), Number(lat), region)) : "";
  };
};

const pauseFor = (signal) => async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (signal?.aborted) throw (signal.reason instanceof Error ? signal.reason : new DOMException("Timeline jump cancelled.", "AbortError"));
};

const fight = async ({ world, game, campaignId, loadRegions, signal, fromDate, toDate, requestedDays, round, events = [], warsAfter = null, postures = [], pauseEvery = 1, recordTracks = false }) => {
  const setting = await settingOf({ world, game, campaignId, loadRegions });
  if (!setting) return null;
  const began = beginWith(world, setting);
  const result = await runTurnForces({
    world: { ...world, forces: began.forces },
    atlas: setting.atlas,
    cities: setting.cities,
    readers: setting.readers,
    fromDate,
    toDate,
    requestedDays,
    // The same turn of the same campaign is the same run, whoever fights it and how often.
    seed: `${clean(campaignId)}|${round}|${fromDate}`,
    era: setting.era,
    players: setting.players,
    events,
    warsAfter,
    postures,
    access: setting.access,
    military: setting.military,
    difficulty: setting.difficulty,
    outcomes: setting.outcomes,
    // A blockade's shut sea and every country's shortage reach its land war (seaOpenOf, landShortagesOf).
    seaOpen: setting.seaOpen,
    edgeOf: setting.shortEdgeOf,
    terrainAreas: setting.terrainAreas,
    pause: pauseFor(signal),
    // (After every day the run gives way to the page; and while the commanders' copies of the war are tried on other
    // cores, the page has its own core to itself.)
    pauseEvery,
    drawFills: true,
    recordTracks,
    pool: trialPoolOf(setting.atlas),
  });
  // What fell for being surrounded, each pocket made one shape for the map to close in on (its fills' outlines the
  // engine traced, and the regions it took whole).
  if (result.forces?.filled?.length > 0) {
    try {
      const [{ drawPockets }, clipping] = await Promise.all([import("../Map/forcesFillShapes.js"), import("polygon-clipping")]);
      drawPockets(clipping.default ?? clipping, { result, atlas: setting.atlas });
    } catch (error) {
      console.warn("What fell for being surrounded could not be drawn:", error);
    }
  }
  result.fillsMade = [];
  return { result, setting, began };
};

// The last periods fought ahead of their story, kept while the same turn is
// being asked for: a request that is retried finds its period fought.
const FORESEEN_KEPT = 4;
const foreseen = new Map();
const hashOf = (text) => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};

// The period a turn is ABOUT to cover, fought under the orders that stand.
// Nothing is written. Returns { fromDate, toDate, days, result, standing } or
// null (the engine is off, there is no whole day to run, or the map could not be read).
export const forecastTurnForces = async ({ world = {}, game = {}, campaignId = "", toDate = "", requestedDays = 0, loadRegions = null, signal = null } = {}) => {
  if (!forcesOn(world)) return null;
  const fromDate = clean(game?.gameDate);
  const target = clean(toDate) || fromDate;
  const round = (Number(game?.round) || 1) + 1;
  const key = [clean(campaignId), round, fromDate, target, Number(requestedDays) || 0, hashOf(JSON.stringify([world?.forces ?? null, world?.wars ?? null, world?.regionOwnershipOverrides ?? null, world?.groupAreas ?? null, world?.fortifications ?? null]))].join("|");
  if (foreseen.has(key)) return foreseen.get(key);
  try {
    const startedAt = Date.now();
    const fought = await fight({ world, game, campaignId, loadRegions, signal, fromDate, toDate: target, requestedDays, round });
    const value = fought && fought.result.days > 0 ? { fromDate, toDate: target, days: fought.result.days, result: fought.result } : null;
    // What the skip's prompt is told of it, written now: the map is in hand here and not where the prompt is put together.
    // What the players' own troops did in it is news the story answers (forcesNews.js): kept beside the block, for the
    // player's focus to count among the player's business.
    if (value) {
      value.news = playerForcesNews(value.result, { players: fought.setting.players, wars: world?.wars });
      value.block = forcesLiveBlock(value, { world, atlas: fought.setting.atlas, cities: fought.setting.cities, readers: fought.setting.readers, player: clean(game?.country), players: fought.setting.players, posts: isActiveFeatureEnabled("socialMedia"), difficulty: fought.setting.difficulty });
    }
    foreseen.set(key, value);
    while (foreseen.size > FORESEEN_KEPT) foreseen.delete(foreseen.keys().next().value);
    if (value) {
      const told = `the period's land war worked out before its story: ${value.days} days, ${value.result.flips.length} regions changed hands, ${value.result.battles.length} fights (${Date.now() - startedAt} ms).`;
      console.info(`[OH forces] ${told}`);
      logDebugEvent("turn", `Forces: ${told}`, { flips: value.result.flips.length, formations: value.result.forces.formations.length }, { verbose: true });
    }
    return value;
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    console.warn("[forces] the period could not be fought before its story; the turn is asked for without it.", error);
    logDebugEvent("turn", "Forces: the period could not be fought before its story.", error, { problem: true });
    return null;
  }
};

// The war room's rehearsal: the days ahead as they go under the orders that
// stand, for as many days as asked. The very run a skip of that length makes.
export const rehearseForces = async ({ world = {}, game = {}, campaignId = "", days = 30, loadRegions = null, signal = null } = {}) => {
  if (!forcesOn(world)) return null;
  const fromDate = clean(game?.gameDate);
  // (Run from the war room, on the page: it gives way to the page after every day, so the room stays in hand.)
  const fought = await fight({ world, game, campaignId, loadRegions, signal, fromDate, toDate: "", requestedDays: days, round: (Number(game?.round) || 1) + 1, pauseEvery: 1 });
  return fought ? { fromDate, days: fought.result.days, result: fought.result } : null;
};

// A turn being applied: the period fought with what its story and its war
// ledger did put on their days, and the changes of hands put on its events.
//   events       the turn's events as the rest of the turn's war left them (frontApply.js applyTurnFronts)
//   warUpdates   the turn's war ledger, a record at a time: the wars as it leaves them are what the run fights by
// Returns { events, forces, fortifications, manpower, flips, battles, losses, incidents, days }
// or null (the engine is off, or could not be run: the turn goes on without it and the forces stand).
export const applyTurnForces = async ({ baseGame = {}, baseWorld = {}, campaignId = "", events = [], warUpdates = [], postures = [], loadRegions = null, nextGame = {}, requestedDays = 0, signal = null } = {}) => {
  if (!forcesOn(baseWorld)) return null;
  const fromDate = clean(baseGame?.gameDate);
  const toDate = clean(nextGame?.gameDate) || fromDate;
  const round = Number(nextGame?.round) || (Number(baseGame?.round) || 1) + 1;
  // (A land formation an event raises the old way is raised the engine's way: forcesTurn.js landSpawnsAsOrders.)
  const told = landSpawnsAsOrders(stripForcesOps(events));
  const warsAfter = list(warUpdates).length > 0 ? list(warStagesOf({ wars: baseWorld?.wars, updates: warUpdates, events: told, stopDate: toDate, round })).at(-1) ?? null : null;
  try {
    const startedAt = Date.now();
    const fought = await fight({ world: baseWorld, game: baseGame, campaignId, loadRegions, signal, fromDate, toDate, requestedDays, round, events: told, warsAfter, postures, recordTracks: true });
    if (!fought) return null;
    const { result, setting } = fought;
    const span = forcesSpan({ fromDate, toDate, requestedDays, events: told });
    const wars = list(warsAfter ?? baseWorld?.wars);
    const warOf = (from, to) => wars.find((war) => clean(war?.status) !== "ended" && [[war.sideA, war.sideB], [war.sideB, war.sideA]].some(([one, other]) => list(one).some((name) => fold(name) === fold(from)) && list(other).some((name) => fold(name) === fold(to))))?.id ?? "";
    // (With the period's incursions: one no event of the story tells is reported by the engine, forcesTurn.js.)
    const attached = forcesOnEvents(told, result.flips, { dayOf: span.dayOf, players: setting.players, warOf, captures: result.captures, incursions: result.incursions, wars });
    const line = `${result.forces.formations.length} formations under arms; ${result.flips.length} regions changed hands and ${result.battles.length} fights were fought over ${result.days} days (${Date.now() - startedAt} ms).`;
    console.info(`[OH forces] ${line}`);
    logDebugEvent("turn", `Forces: ${line}`, { flips: result.flips.length, reports: attached.reports.length, incidents: result.incidents.length }, { verbose: true });
    return { ...result, events: attached.events };
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    console.warn("[forces] the forces engine could not be run for this turn; the turn goes on without it and the armies stand as they were.", error);
    logDebugEvent("turn", "Forces: the engine could not be run for this turn; the armies stand as they were.", error, { problem: true });
    return null;
  }
};

// What the turn's weariness, war resources and peace read of its land war (warAndPeace.js turnWarAndPeace `fronts`):
// the old engine's run (its sea, its air strikes: with the forces engine on it fights no land war, and its land figures
// are empty), with the forces engine's land war on it: the men each country called up and was given back, the regions
// that changed hands, what hunger took and how much each advanced (forcesTurn.js runTurnForces). The old run as it was
// where there is no forces run.
export const withForcesWar = (fronts, turnForces) => {
  if (!turnForces) return fronts;
  const base = fronts ?? {};
  return {
    ...base,
    manpower: [...list(base.manpower), ...list(turnForces.manpower)],
    flips: [...list(base.flips), ...list(turnForces.flips)],
    attrition: [...list(base.attrition), ...list(turnForces.attrition)],
    effort: [...list(base.effort), ...list(turnForces.effort)],
  };
};

// A world as the forces engine leaves it after a turn: its forces written, and
// what the old engine kept of the same armies let go (its battlefields, and
// the land units of the world's own list, which are formations now).
export const withTurnForces = (world, turnForces) => {
  if (!turnForces?.forces) return world;
  return {
    ...world,
    forces: turnForces.forces,
    fortifications: turnForces.fortifications ?? world.fortifications,
    battlefields: [],
    units: list(world?.units).filter((unit) => !LAND_KINDS.includes(unit?.type)),
  };
};

const NAMES = 8;
const some = (items, write) => {
  const shown = items.slice(0, NAMES).map(write);
  return items.length > NAMES ? `${shown.join("; ")}; and ${items.length - NAMES} more` : shown.join("; ");
};

// What the model is told of the difficulty where it weighs the land war (forcesTurn.js forcesInput): the edge the
// countries that fight a person are given, and who leads them, so that the story directs them as they are. "" at
// Medium, or where no country nobody plays fights a person.
export const forcesDifficultyRule = (difficulty, { wars = [], players = [] } = {}) => {
  const edge = edgeOfDifficulty(difficulty);
  if (edge === FAIR_EDGE || facingPlayers(wars, players).size === 0) return "";
  const level = difficultyMeta(difficulty).label;
  const percent = (value) => `${Math.round(value * 100)}%`;
  const figures = `they fight at ${percent(edge.power)} of their strength, march at ${percent(edge.pace)} of their pace and may field ${percent(edge.reserves)} of the formations their weight gives them`;
  const search = COMMANDER_OF_DIFFICULTY[normalizeDifficulty(difficulty)];
  const leader = search === COMMANDER_THOROUGH ? "its most thorough commander, who weighs every plan" : search === COMMANDER_PLAINER ? "its plainer commander" : "its usual commander";
  return edge.power > 1
    ? `The difficulty is ${level}: the game gives the troops of the countries that fight a player's country an edge (${figures}), and they are led by ${leader}. Direct them to use it: they attack where they stand the stronger and do not wait to be attacked.`
    : `The difficulty is ${level}: the game holds back the troops of the countries that fight a player's country (${figures}), and they are led by ${leader}. Direct them with the caution that calls for.`;
};

// The [Forces] block of a time skip's prompt: the period as it was fought
// before the story was asked for, and how each war stands. "" where there is nothing to tell.
//   forecast   what forecastTurnForces returned
//   world      the world as the turn began (its wars, who holds what)
//   player     the game's country, whose army is described
//   players    the countries people play (the game's country alone when not given)
//   posts      whether the answer writes Rostra's posts (the socialMedia feature)
//   difficulty the game's difficulty (forcesDifficultyRule)
// It opens with what the players' own troops did, by their own orders, and what the world is to do about it
// (forcesNews.js): that is news, and the story answers it in the same period.
export const forcesLiveBlock = (forecast, { world = {}, atlas = null, cities = [], readers = null, player = "", players = null, posts = false, difficulty = "" } = {}) => {
  if (!forecast?.result) return "";
  const { result } = forecast;
  const people = (Array.isArray(players) ? players : [player]).map(clean).filter(Boolean);
  const played = new Set(people.map(fold));
  const news = forcesNewsBlock(playerForcesNews(result, { players: people, wars: world?.wars }), { posts });
  const lines = [
    "[Forces]",
    ...(news ? [news] : []),
    `The land war is fought by the game itself, on the map: every country's army is its formations, each doing one thing: standing at ease, stationed in a base, defending a line, attacking the enemy's troops, or conquering. Only troops that are conquering take ground: the ground they walk over as they go forward, so a border runs wherever they have pushed it, inside a region as readily as between two, and a town is taken the day the ground it stands on is. Below is how the days from ${forecast.fromDate} to ${forecast.toDate} go if you say nothing more of the fighting: tell them that way. You are the author: where the story needs the ground to be otherwise by a date, say what is to be so, and where it needs an army raised, sent, held back or lost, say so, as [Directing the War] tells: the armies make it so. You place no troop yourself.`,
  ];
  const rule = forcesDifficultyRule(difficulty, { wars: world?.wars, players: people });
  if (rule) lines.push(rule);
  // The scenario's own troop types (runtime/forces/troopTypes.js), by their names: what each is, and how the story
  // raises one.
  const types = troopTypesOf(world?.unitTypes);
  if (types.length > 0) {
    lines.push(`This scenario's own troop types: a raise may be all of one, its name after the place (raise~Germany~4~city: Berlin~${types[0].name}; with no place: raise~Germany~4~~${types[0].name}), for a country that may field it. Left out, they are raised as the country's army is.`);
    for (const type of types) lines.push(describeUnitType(type));
  }
  const towns = list(result.captures);
  if (towns.length > 0) lines.push(`Towns taken: ${some(towns, (capture) => `${capture.date} ${capture.town}${capture.capital ? " (a capital)" : ""}, taken from ${capture.from} by ${capture.to}`)}.`);
  if (result.flips.length > 0) lines.push(`Regions wholly taken: ${some(result.flips, (flip) => `${flip.date} ${flip.name}, from ${flip.from || "nobody"} by ${flip.to}`)}.`);
  if (towns.length === 0 && result.flips.length === 0) lines.push("No town and no whole region changed hands.");
  // How the countries nobody plays deployed their troops in the period: the formation each deployment was laid out
  // in (runtime/forces/deploy.js), said by the place, never by what the engine keeps.
  const deployed = new Map();
  for (const order of list(result.forces?.orders)) {
    if (!order?.shape || (order.by !== "staff" && order.by !== "story")) continue;
    const words = `${order.owner} in ${formationPhrase(order.shape, order.shapeAt)}`;
    if (!deployed.has(words)) deployed.set(words, order.issued);
  }
  if (deployed.size > 0) lines.push(`How troops were deployed: ${some([...deployed].sort((one, other) => (one[1] < other[1] ? -1 : one[1] > other[1] ? 1 : 0)), ([words, issued]) => `${issued ? `${issued} ` : ""}${words}`)}.`);
  const fights = [...result.battles].sort((one, other) => other.sides.reduce((sum, side) => sum + side.lost, 0) - one.sides.reduce((sum, side) => sum + side.lost, 0));
  if (fights.length > 0) lines.push(`The heaviest fighting: ${some(fights, (battle) => `${battle.name}${battle.towns[0] ? ` (${battle.towns[0]})` : ""}, ${battle.fromDate} to ${battle.toDate}: ${battle.sides.map((side) => `${side.owner}${side.attacked ? " attacking" : " defending"} with ${side.formations === 1 ? "1 formation" : `${side.formations} formations`}`).join(", ")}`)}.`);
  if (result.losses.length > 0) lines.push(`Losses: ${some([...result.losses].sort((one, other) => other.men - one.men), (loss) => `${loss.owner} about ${loss.men.toLocaleString("en-US")} men${loss.destroyed + loss.surrendered > 0 ? `, ${loss.destroyed + loss.surrendered === 1 ? "1 formation" : `${loss.destroyed + loss.surrendered} formations`} destroyed or surrendered` : ""}`)}.`);
  if (result.incidents.length > 0) lines.push(`Troops that went onto ground they had no leave to be on: ${some(result.incidents, (entry) => `${entry.owner}'s into ${entry.on}'s ${entry.name} on ${entry.date}`)}.`);
  // Ground taken from a country at peace with the taker (runtime/forces/parties.js, an incursion): no war came of it
  // by itself. The country it was taken from answers in this same period, as the world answers a player's (above);
  // the next period is asked again while no war has come of it (incursionsPrompt.js). A player's own are above.
  const incursions = list(result.incursions).filter((entry) => !played.has(fold(entry.by)));
  if (incursions.length > 0) lines.push(`Troops sent against a country at peace with their own, which began no war by itself: ${some(incursions, (entry) => `${entry.by}'s against ${entry.on} from ${entry.date}${entry.regions.length > 0 ? ` in ${entry.regions.join(", ")}` : ""}${entry.taken.length > 0 ? `, taking ${entry.taken.join(", ")}` : ""}`)}. Each country they went against answers in this period as its government would: a protest, demands, a mobilisation, or war, written as that war's start record in warUpdates with the taker on the side that began it; a country a person plays answers for itself.`);
  if (atlas && readers) {
    // Who holds what as the period ends: the world's own holders with the period's changes of hands on them.
    const land = new Map();
    const group = new Map();
    for (const flip of result.flips) {
      if (flip.kind === "control") land.set(flip.regionId, flip.to);
      else group.set(flip.regionId, flip.kind === "groupTake" ? flip.to : "");
    }
    const ground = readGround({
      atlas,
      cities,
      // (With the ground troops have taken inside regions, as the period leaves it.)
      forces: result.forces,
      capitalOf: readers.capitalOf,
      controllerOf: (id) => land.get(id) ?? readers.controllerOf(id),
      sovereignOf: readers.sovereignOf,
      groupOf: (id) => (group.has(id) ? group.get(id) : clean(readers.groupAreas?.[id])),
      isGroup: readers.isGroup,
    });
    const fighting = new Map();
    for (const war of list(world?.wars)) {
      if (clean(war?.status) !== "active") continue;
      for (const name of [...list(war.sideA), ...list(war.sideB)]) if (clean(name)) fighting.set(fold(name), clean(name));
    }
    for (const name of [...fighting.values()].slice(0, 24)) lines.push(`- ${holdingsText(holdingsOf(ground, name))}`);
    // How many formations each side has, as the period ends: what a send or a raise ([Directing the War]) has to go by.
    const counts = new Map();
    for (const formation of result.forces.formations) {
      if (!fighting.has(fold(formation.owner))) continue;
      counts.set(fold(formation.owner), (counts.get(fold(formation.owner)) ?? 0) + 1);
    }
    if (counts.size > 0) lines.push(`Under arms as the period ends: ${[...fighting].filter(([key]) => counts.has(key)).slice(0, 24).map(([key, name]) => `${name} ${counts.get(key) === 1 ? "1 formation" : `${counts.get(key)} formations`}`).join(", ")}.`);
    // Of them, those of the scenario's own troop types, each by its type's name.
    if (types.length > 0) {
      const typed = new Map();
      for (const formation of result.forces.formations) {
        const type = fighting.has(fold(formation.owner)) ? troopTypeName(types, formation.unitType) : "";
        if (!type) continue;
        const each = typed.get(fold(formation.owner)) ?? typed.set(fold(formation.owner), new Map()).get(fold(formation.owner));
        each.set(type, (each.get(type) ?? 0) + 1);
      }
      if (typed.size > 0) lines.push(`Of them, of this scenario's troop types: ${[...fighting].filter(([key]) => typed.has(key)).slice(0, 24).map(([key, name]) => `${name} ${[...typed.get(key)].map(([type, count]) => `${count} ${type}`).join(", ")}`).join("; ")}.`);
    }
    const own = result.forces.formations.filter((formation) => fold(formation.owner) === fold(player));
    if (own.length > 0) lines.push(`${clean(player)}'s army as the period ends: ${bodyText(bodyReport(ground, own, { forces: result.forces, wars: world?.wars }))}`);
  }
  return lines.join("\n");
};
