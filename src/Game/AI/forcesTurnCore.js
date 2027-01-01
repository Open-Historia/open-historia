/*! Open Historia — a turn's land war, fought wherever it is fought: in a worker of its own, or on the page © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "whats writing the war into record" and "Im in a war thats generating rn and
// its been 3 min" (the owner, 2026-11-29). A time skip fought its war twice:
// once before its story was asked for (the forecast, "Fighting the war"), and
// again the same war from its first day once the answer came back ("Writing the
// war into the record"), with what the story said put on its days. Up to the
// first day the story changed anything the two were the same war fought twice,
// and both were fought on the page, with the map drawing beside them.
//
// Here is all of a turn's war that needs no page: what the engine is told of a
// world (settingFrom), the period fought (fightTurn), the forecast and the
// applied run (forecastTurn, applyTurn), and the [Forces] block of the prompt.
// forcesApply.js sends it to a worker of its own (forcesTurnWorker.js), or
// runs it on the page where no worker can be had: the same functions, the
// same war.
//
// One war a skip: the forecast is checkpointed every few mornings, as few as
// cost the least (forcesTurn.js checkpointGap; runtime/forces/run.js
// checkpoint, the ground tree's pages shared with the checkpoint before:
// copy.js pager) and kept. The applied run of the same turn, of the same world,
// goes on from the last checkpoint on or before the morning the story first
// changes anything the engine reads (forcesTurn.js resumeDayOf), and where it
// changes nothing the forecast's war is the applied war, to the last day: no
// day is fought twice. Its result is the very result of fighting the applied
// war whole. (Where a long war's checkpoints would hold more than the device
// should give them, every other is let go: checkpointBytesOf.)
//
// What "the same world" is: everything the run read of it, as it read it. The
// world the forecast is fought on is watched (watchedWorld): the fields it
// read, and the whole of each, are its print, and the applied run's world must
// have the very same in each.

import { addGameDays, diffGameDays } from "../../runtime/gameDates.js";
import { defenceShortages, readinessByService } from "../../runtime/defenceBudget.js";
import { policyFor } from "../../runtime/budgetPolicy.js";
import { industryInputs } from "../../runtime/industryForecast.js";
import { nextDailyPopulation } from "../../runtime/countryStatsProgression.js";
import { isModernDayEconomy } from "../../runtime/modernDayEconomy.js";
import { normalizeTerrainAreas } from "../../runtime/warGeography.js";
import { terrainAreasOf } from "../../runtime/worldGeographyDefaults.js";
import { defenceAccess } from "../../runtime/alliances.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { eraSettingOf, warSettingsOf } from "../../runtime/warSettings.js";
import { airWorth, mixOf, readMilitary, seaWorth } from "../../runtime/fronts/military.js";
import { difficultyMeta, normalizeDifficulty } from "../../runtime/difficulty.js";
import { normalizeBlockades, shortageOfBlockade } from "../../runtime/naval/blockade.js";
import { shortagesTogether, wearinessGoingIn, wearyShortage } from "../../runtime/warWeariness.js";
import { normalizeWarResources, resourceShortage } from "../../runtime/warResources.js";
import { describeUnitType, normalizeUnitTypes } from "../../runtime/unitTypes.js";
import { armsOf } from "../../runtime/unitTypeSets.js";
import { warWeatherOf } from "../../runtime/forces/warWeather.js";
import { beginForces } from "../../runtime/forces/begin.js";
import { regionNamer } from "../../runtime/forces/atlas.js";
import { LEAD_MEMBER_RULE } from "../../runtime/forces/coalition.js";
import { fleetTypeName } from "../../runtime/forces/fleetNames.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { borderPresence } from "../../runtime/forces/borderPresence.js";
import { formationLineName, formationPhrase } from "../../runtime/forces/formationNames.js";
import { FAIR_EDGE, edgeOfDifficulty, shortEdge } from "../../runtime/forces/tilt.js";
import { troopTypeName, troopTypesOf } from "../../runtime/forces/troopTypes.js";
import { bodyReport, bodyText, holdingsOf, holdingsText, readGround } from "../../runtime/forces/report.js";
import { separatePeaceBorders } from "../../runtime/peaceBorders.js";
import { frontWorldReaders } from "./frontTurn.js";
import { seasForMap } from "./placement.js";
import { serviceRoll, serviceRollOf } from "../../runtime/forces/service.js";
import { openForcesClock, facingPlayers, forcesPlanOf, forcesSpan, groundFidelityOf, menOfPeople, regionHoldersOf, resumeDayOf, runTurnForces, runTurnTheatre } from "./forcesTurn.js";
import { theatreName } from "../../runtime/forces/theatres.js";
import { forcesNewsBlock, playerForcesNews } from "./forcesNews.js";
import { advisedForces } from "./advisorAutopilot.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();

export const hashOf = (text) => {
  let one = 0x811c9dc5;
  let two = 0x01000193 ^ 0x5bd1e995;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    one = Math.imul(one ^ code, 0x01000193) >>> 0;
    two = Math.imul(two ^ code, 0x01000193 ^ 0x2545f491) >>> 0;
  }
  return `${one.toString(36)}${two.toString(36)}${text.length.toString(36)}`;
};

// A world watched as it is read: { world, read } where `read` is the Set of the fields asked of it (each field whole:
// what is inside one is not told apart). Spreading it or listing its fields reads them all.
export const watchedWorld = (world) => {
  const read = new Set();
  const all = () => {
    for (const key of Object.keys(world ?? {})) read.add(key);
  };
  const watched = new Proxy(world && typeof world === "object" ? world : {}, {
    get: (target, key, receiver) => {
      if (typeof key === "string") read.add(key);
      return Reflect.get(target, key, receiver);
    },
    has: (target, key) => {
      if (typeof key === "string") read.add(key);
      return Reflect.has(target, key);
    },
    ownKeys: (target) => {
      all();
      return Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor: (target, key) => {
      if (typeof key === "string") read.add(key);
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
  return { world: watched, read };
};

// The print of what was read of a world: each field read, whole, as JSON writes it.
export const worldPrintOf = (world, fields) => hashOf(JSON.stringify([...fields].sort().map((key) => [key, world?.[key] ?? null])));

// ---- the sea and what a country is short of, for its land war ----------------------------------------------------
// The fleets fight the war at sea inside the run (runtime/forces/naval.js), and a coast is open or closed in one place
// there (commandSea, run.seaOpenAt, which supply.js reads): where the enemy's warships command its water, and where a
// blockade the world records as the period begins shuts the country's sea (seaOpenOf, the run's `seaOpen`). The
// blockades the run's fleets press are written back into world.blockades when the turn is applied (gameplay.js), and
// so reach the next period as these two readers read them: its shut sea, and the shortage it leaves (landShortagesOf).
//
// A blockade that closes at least SEA_SHUT_COVERED of a country's coast shuts its sea: its supply comes by land
// alone, so a blockaded island army is cut off from home as it should be.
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

// Only single-player Modern Day has a defence policy. Workers receive
// the game and its human seats, not the page's multiplayer session state.
// The policy affects enlisted forces, never how many units are raised.
const singleEconomy = (world, game, players) => list(players).length <= 1 && list(game?.humanCountries).length <= 1 &&
  isModernDayEconomy(world, { game, scenarioId: game?.scenarioId ?? "default" });
const fundedArms = (world, game, players, policyOnly = false) => {
  if (!singleEconomy(world, game, players)) return [];
  const funding = [];
  const losses = policyOnly ? new Map() : defenceShortages(world);
  const countries = new Set([...Object.keys(world.modernDayFinance?.policy ?? {}), ...losses.keys()]);
  for (const owner of countries) {
    const services = readinessByService(policyFor(world, owner).defence, losses.get(owner));
    if (Object.values(services).some(value => value !== 1)) funding.push([fold(owner), services]);
  }
  return funding;
};

// Everything the engine is told of a world that is not its forces: the map, who holds what, the towns, each
// country's figures, who plays what, the game's difficulty, whose sea is shut and how short each country is. The war
// room and the map read the same (forcesApply.js forcesSetting), so what they show is what the engine fights on.
//   front     the map as the page reads it ({ baseOwners, map: { cities } }: frontApply.js readFrontMap)
//   atlas     the engine's map of it (runtime/forces/atlas.js)
//   players   the countries people play (runtime/humanPolities.js humanCountriesOf)
//   groups    whether the groups feature is on
//   campaignId  the campaign's own id: the seed its weather is drawn from (runtime/forces/warWeather.js)
//   navies, air   whether the scenario's wars have navies and aircraft (the Wars feature: frontsGate.js naviesOn,
//             airOn), read on the page and sent as data (forcesApply.js pageReadingsOf)
//   airTransport  whether it carries troops by air (the Wars feature's air transport, frontsGate.js transportMediaOn),
//             the same way
export const settingFrom = ({ world = {}, game = {}, campaignId = "", front, atlas, players = [], groups = true, navies = false, air = false, airTransport = true, daily = false }) => {
  const readers = { ...frontWorldReaders(world, { baseOwners: front.baseOwners, groups }), capitalOf: capitalsOf(world) };
  const funding = new Map(fundedArms(world, game, players));
  readers.defenceReadinessOf = (owner, service) => funding.get(fold(owner))?.[service] ?? 1;
  const settings = warSettingsOf(world);
  const military = settings.mechanics.military === true;
  const era = eraOf(clean(game?.gameDate), eraSettingOf(world));
  const groupAreas = readers.groupAreas ?? {};
  return {
    atlas,
    readers,
    funding,
    // The running clock receives fresh stocks at each midnight.
    factories: period => industryInputs(world, game, players, air, navies, daily ? null : period),
    // (The unit types the war at sea and in the air is fought with: the scenario's own, with the figures an old save was
    // already fighting with where it has never said. runtime/unitTypeSets.js)
    unitTypes: armsOf(world, { era, date: clean(game?.gameDate) }).unitTypes,
    cities: list(front.map?.cities),
    era,
    military,
    players: list(players),
    // Of them, those whose player has handed the war to the advisor, each arm by itself, and what each has decided
    // of its large things (advisorAutopilot.js advisedForces): data, read of the game wherever the war is fought.
    advised: advisedForces(game, list(players), { navies: navies === true, air: air === true }),
    // The game's difficulty and the scenario's wars meant to end one way: what the countries that fight a person are
    // given, and who leads them (forcesTurn.js forcesInput).
    difficulty: normalizeDifficulty(game?.difficulty),
    outcomes: list(settings.outcomes),
    terrainAreas: settings.mechanics.terrain === true ? normalizeTerrainAreas(terrainAreasOf(world)).filter((area) => area.level > 0) : [],
    // The seasons and weather, where the scenario has them: the ONE weather the land war is fought in, the air war flies
    // in and the war room shows ahead, drawn from the campaign's own seed as the map's is, with the water that freezes
    // (runtime/forces/warWeather.js). Plain data, made here wherever the war is fought: on the page or in the worker.
    weather: warWeatherOf(world, { seed: campaignId, regions: atlas.madeFrom?.regions }),
    holderOf: (region) => clean(groupAreas[atlas.regions[region].id]) || readers.controllerOf(atlas.regions[region].id),
    weightOf: readers.strengthOf,
    weighed: readers.weighed,
    mixOf: (owner) => (military ? mixOf(readMilitary(readers.militaryOf(owner))) : null),
    // All the men its people can give under arms, at the scenario's share or more (forcesTurn.js menOfPeople): its
    // peacetime army is raised within it.
    manpowerShare: settings.manpowerShare,
    // Which of the scenario's war switches the run reads (runtime/warSettings.js mechanics; forcesTurn.js forcesInput):
    // muster, whether a call-up comes in over the weeks of its country's curve (off: at once); fatigue, whether troops
    // tire (off: never); walls, whether the world's fortified lines count in the war (off: not at all); attrition, whether
    // the weather wears troops down (off: never, and the turn keeps no ledger of it: warAndPeace.js).
    mechanics: { muster: settings.mechanics.muster, fatigue: settings.mechanics.fatigue, walls: settings.mechanics.walls, attrition: settings.mechanics.attrition },
    menOf: menOfPeople(readers, { military, share: settings.manpowerShare }),
    standingMenOf: menOfPeople(readers, { military, share: settings.manpowerShare, standing: true }),
    // A country lets onto its ground the troops of one it is bound to defend, or that is bound to defend it.
    access: defenceAccess(world),
    // Whose sea the blockades the world records shut, and how short each country is (seaOpenOf, landShortagesOf).
    seaOpen: seaOpenOf(world),
    shortEdgeOf: shortageEdgeOf(landShortagesOf(world, {
      wars: list(world?.wars),
      startOf: military ? (name) => readers.militaryOf(name)?.weariness ?? null : null,
      supply: settings.mechanics.supply === true,
    })),
    // The war at sea (navies): what each country's ships are worth (0 for one with no navy), and the seas the map
    // names, for the story's orders to a sea and what a battle there is called. The war in the air (aircraft): the
    // world's air wings fly over the war (runtime/forces/air.js).
    navies: navies === true,
    air: air === true,
    airTransport: airTransport !== false,
    seaWorthOf: (owner) => (military ? seaWorth(readMilitary(readers.militaryOf(owner))) : 1),
    airWorthOf: (owner) => (military ? airWorth(readMilitary(readers.militaryOf(owner))) : 1),
    seas: seasForMap({ regionAt: (point) => atlas.regionAt(Number(point?.[0]), Number(point?.[1])) >= 0, declared: world?.seas }),
  };
};

// A world's forces as the engine first finds them, on the setting read for it (forces/begin.js).
// (A scenario fought without navies has none: what fleets a save kept are let go, with the ships in its yards.)
export const beginWith = (world, setting) => {
  const began = beginForces({
    world,
    atlas: setting.atlas,
    cities: setting.cities,
    holderOf: setting.holderOf,
    weightOf: setting.weightOf,
    weighed: setting.weighed,
    mixOf: setting.mixOf,
    menOf: setting.standingMenOf ?? setting.menOf,
    era: setting.era,
    navies: setting.navies,
    unitTypes: setting.unitTypes,
    seaWorthOf: setting.seaWorthOf,
    air: setting.air,
    airWorthOf: setting.airWorthOf,
    // (A played country's army is never brought down when the armies of an older save are: forces/begin.js.)
    players: setting.players,
  });
  // (Nor has one fought without aircraft any wings.)
  let forces = began.forces;
  if (!setting.navies && (forces.fleets.length > 0 || forces.yards.length > 0)) forces = normalizeForces({ ...forces, fleets: [], yards: [] });
  if (!setting.air && forces.wings.length > 0) forces = normalizeForces({ ...forces, wings: [] });
  return forces === began.forces ? began : { ...began, forces };
};

// How many days apart a period's run is checkpointed: as many as cost the least, the checkpoints and the days the
// applied run fights again together, by what each has cost so far (forcesTurn.js checkpointGap: every second or third
// morning, where four checkpoints a period were; a war of a world, 12,000 formations at war on five fronts, is some
// 40 MB a checkpoint, the ground tree's pages shared with the one before).
export const checkpointEveryOf = () => "auto";
// The most a forecast's checkpoints may hold, in bytes as copy.js guesses them: an eighth of the device's memory where
// the browser tells it (navigator.deviceMemory, in gigabytes, which tells no more than 8), between 96 and 512 MB;
// 384 MB where it does not (bare node, a desktop), and the least where the page says the device is short of it (`lean`:
// a phone tells 8 GB as a desktop does, runtime/deviceProfile.js). Past it every other checkpoint is let go
// (forcesTurn.js runTurnForces), and the applied run is fought again from the morning before at most.
export const checkpointBytesOf = (memory = globalThis.navigator?.deviceMemory, { lean = false } = {}) => {
  if (lean) return 96 * 2 ** 20;
  const gigabytes = Number(memory);
  if (!(gigabytes > 0)) return 384 * 2 ** 20;
  return Math.min(512, Math.max(96, (gigabytes * 1024) / 8)) * 2 ** 20;
};

// Who gave each of the players' orders, as the run reads it (forcesTurn.js forcesMoments `orderOwners`): sent to the
// worker as data, { [order id]: country } (forcesApply.js applyTurnForces makes it on the page, where the turn's
// actions are), and asked as a function here. A function given (the page's own run) is asked as it is.
export const orderOwnersFrom = (given) => {
  if (typeof given === "function") return given;
  if (!given || typeof given !== "object") return null;
  return (id) => clean(given[clean(id)]);
};

// What a turn's run is given beside the world and the map, all of it data a worker can be sent (forcesApply.js makes
// it on the page): the agents the countries have where the game has espionage, the Boards' operations under way, and
// who gave the players' orders. `fixed`: what the run reads from its first day to its last of these and of the
// setting (forcesTurn.js forcesPlanOf), the same for the forecast and the applied run or nothing is gone on with.
const extrasOf = (world, setting, { espionage = false, operations = null, orderOwners = null } = {}) => {
  const spies = espionage === true ? list(world?.spies) : [];
  const boards = Array.isArray(operations) ? operations : null;
  return {
    spies,
    operations: boards,
    orderOwners: orderOwnersFrom(orderOwners),
    fixed: { operations: boards, spies, difficulty: setting.difficulty, outcomes: setting.outcomes },
  };
};

// The run of a turn on a setting, as runTurnForces is given it: one making for the forecast, the applied run and the
// war room's rehearsal, so that each is fought by the very same rules.
const runArgsOf = ({ world, setting, extras, campaignId = "", round, fromDate, toDate = "", requestedDays = 0, events = [], warsAfter = null, postures = [], fidelity, pause = null, onDay = null }) => {
  // The same turn of the same campaign is the same run, whoever fights it and how often.
  const seed = `${clean(campaignId)}|${round}|${fromDate}`;
  return {
  // (What the run reads of the world beside its forces: its wars, its lines and its kinds of troops. Its wings are the
  // forces' own: runtime/forces/wings.js.)
  industry: setting.factories({ fromDate, toDate, requestedDays, warsAfter, events }),
  world: { forces: beginWith(world, setting).forces, wars: world.wars, peaceTreaties: world.peaceTreaties, fortifications: world.fortifications, unitTypes: world.unitTypes },
  atlas: setting.atlas,
  cities: setting.cities,
  readers: setting.readers,
  fromDate,
  toDate,
  requestedDays,
  seed,
  era: setting.era,
  players: setting.players,
  advised: setting.advised,
  events,
  warsAfter,
  postures,
  orderOwners: extras.orderOwners,
  access: setting.access,
  military: setting.military,
  manpowerShare: setting.manpowerShare,
  mechanics: setting.mechanics,
  difficulty: setting.difficulty,
  outcomes: setting.outcomes,
  // A blockade's shut sea and every country's shortage reach its land war (seaOpenOf, landShortagesOf); the shut sea
  // read with the fleets' command of each coast (runtime/forces/naval.js commandSea).
  seaOpen: setting.seaOpen,
  edgeOf: setting.shortEdgeOf,
  // The war at sea and in the air (runtime/forces/naval.js, airWar.js): what each country's ships are worth, the seas
  // the map names, whether navies carry the troops overseas, and whether the wings fly.
  seaWorthOf: setting.seaWorthOf,
  seas: setting.seas,
  navies: setting.navies,
  air: setting.air,
  airTransport: setting.airTransport,
  terrainAreas: setting.terrainAreas,
  weather: setting.weather,
  // (The agents a country nobody plays has inside its enemies' countries tell it what they mean to do: it digs in
  // against it. runtime/forces/intel.js)
  spies: extras.spies,
  // (Every Board's operations under way that happen at a place, the player's, a seat's, those of the countries
  // nobody plays and those the story opened: their troops are sent. runtime/forces/operations.js)
  operations: extras.operations,
  pause,
  pauseEvery: 1,
  onDay,
  drawFills: true,
  // (Kept for every turn's run: the forecast's war is the applied war where the story changes nothing.)
  recordTracks: true,
  fidelity: fidelity ?? groundFidelityOf(forcesSpan({ fromDate, toDate, requestedDays, events }).days),
  };
};

// The period fought on a setting (the war room's rehearsal), its pockets drawn for the map.
//   pause     () => Promise, between days: where an abort is heard, and the page given way to
//   onDay     (day, days) => void, as each day is done
//   espionage, operations, orderOwners   as extrasOf
//   theatres  how a war fought in theatres is fought (forcesTurn.js runTurnForces): in this thread where none is given
export const fightTurn = async ({ world, setting, campaignId = "", fromDate, toDate, requestedDays, round, events = [], warsAfter = null, postures = [], espionage = false, operations = null, orderOwners = null, pause = null, onDay = null, theatres = {} }) => {
  const extras = extrasOf(world, setting, { espionage, operations, orderOwners });
  return runTurnForces({ ...runArgsOf({ world, setting, extras, campaignId, round, fromDate, toDate, requestedDays, events, warsAfter, postures, pause, onDay }), theatres });
};

// What fell for being surrounded, each pocket made one shape for the map to close in on (its fills' outlines the
// engine traced, and the regions it took whole).
const drawn = async (result, atlas, world, fromDate) => {
  separatePeaceBorders(result, world, fromDate);
  if (result.forces?.filled?.length > 0) {
    try {
      const [{ drawPockets }, clipping] = await Promise.all([import("../Map/forcesFillShapes.js"), import("polygon-clipping")]);
      drawPockets(clipping.default ?? clipping, { result, atlas });
    } catch (error) {
      console.warn("What fell for being surrounded could not be drawn:", error);
    }
  }
  result.fillsMade = [];
  return result;
};

// The forecast kept for the applied run of the same turn: its checkpoints, what it was told on which day, and the
// print of the world it was fought on. One (the last forecast made): each checkpoint is the whole war, or, for a war
// fought in theatres (runtime/forces/theatres.js), each theatre's checkpoints are kept with what that theatre was told
// (`theatres`: where its core keeps them, `at`, or the checkpoints themselves where it was fought in this thread).
let kept = null;
let forecasts = 0;
export const forgetForecast = () => {
  kept = null;
};

// Keep one live run in the turn worker. Never trust a continuation just
// because its date matches: an order, a saved game loaded over this game, or
// a rule changed while paused can all leave the date exactly as it was.
export const releaseClockRun = state => {
  state.clock?.run.release();
  state.clock = null;
};

const clockPrint = (args, fields, result = null, census = null) => {
  const { world, game, front, players, campaignId, mapKey, groups, navies, air, airTransport, operations, espionage } = args;
  // A routine day of population growth updates recruitment in place.
  // Any other change to the roster, census or military policy replans.
  const figures = Object.entries(world.countryStats ?? {}).map(([country, sheet]) => {
    const total = sheet?.population?.total, expected = census?.get(country);
    const grew = expected && expected.next === total && sheet?.continuity?.lastProgressedDate === game.gameDate;
    return [country, sheet?.capital, sheet?.military, grew ? expected.was : total];
  });
  const expected = {
    ...world, countryStats: figures, warWeariness: null, warResources: null, blockades: null,
    // Daily interest and treasury updates do not cause a replan. A new
    // defence appropriation does, even if the player changed it on pause.
    modernDayFinance: fundedArms(world, game, players, true),
    // Reprice shortages in the live run. Depleting the last day of a
    // reserve must not interrupt a march or reset staff and battle history.
    modernDayTrade: null,
    nationalTreasury: null,
    // A treaty's payment counter changes every day while the military
    // access it grants stays the same. A change to its terms still replans.
    agreements: list(world.agreements).map(({ carryDays: _days, ...terms }) => terms),
    // Older saves can supply the opening roll from this log. Changes
    // afterwards are already covered by serviceRoll and live formations.
    forcesWarLog: null,
    serviceRoll: serviceRoll(serviceRollOf(world), result?.losses),
    forces: normalizeForces(result?.forces ?? world.forces),
    fortifications: result?.fortifications ?? world.fortifications,
    ...(result ? { formerUnits: [], startingForces: null, battlefields: [] } : {}),
  };
  // A control change made by this run is already in its ground. Only
  // continue when the world accepted exactly that change and kept title.
  if (result?.flips.length) {
    const control = { ...world.regionOwnershipOverrides };
    const owners = { ...world.regionSovereigntyOverrides };
    for (const { regionId, from, to } of result.flips) {
      const owner = owners[regionId] || control[regionId] || from;
      control[regionId] = to;
      if (owner && fold(owner) !== fold(to)) owners[regionId] = owner;
      else delete owners[regionId];
    }
    expected.regionOwnershipOverrides = control;
    expected.regionSovereigntyOverrides = owners;
  }
  return hashOf(JSON.stringify([campaignId, mapKey, players, groups, navies, air, airTransport, operations,
    espionage, game.country, game.difficulty, advisedForces(game, players, { navies, air }),
    [...front.baseOwners], front.map.cities, worldPrintOf(expected, fields)]));
};

export const clockTurn = async (args, state) => {
  const { atlas, world, game } = args;
  const date = game.gameDate;
  const entry = state.clock;
  const resumed = Boolean(entry && entry.atlas === atlas && entry.date === date
    && entry.print === clockPrint(args, entry.fields, null, entry.census));
  if (!resumed) {
    releaseClockRun(state);
    const watched = watchedWorld(world);
    const { runArgs, setting } = turnOf("clock", { ...args, world: watched.world, days: 30 });
    state.clock = { atlas, era: setting.era, fields: watched.read, run: openForcesClock(runArgs, setting.funding), age: 0 };
  }
  const current = state.clock;
  try {
    if (resumed) current.run.supply(new Map(fundedArms(world, game, args.players)),
      industryInputs(world, game, args.players, args.air, args.navies),
      entry.census && frontWorldReaders(world, { baseOwners: args.front.baseOwners, groups: args.groups }).peopleOf);
    const result = await drawn(current.run.step(), atlas, world, date);
    // Drop a month's histories, and restart when groups change hands.
    // A release while rendering a pocket must stay released.
    if (state.clock === current) {
      if (++current.age >= 30 || result.peaceBorders?.length || result.flips.some(flip => flip.kind !== "control")) releaseClockRun(state);
      else {
        current.date = addGameDays(date, 1);
        current.census = singleEconomy(world, game, args.players) ?
          new Map(Object.entries(world.countryStats ?? {}).map(([name, sheet]) =>
            [name, { was: sheet?.population?.total, next: nextDailyPopulation(sheet) }])) : null;
        current.print = clockPrint(args, current.fields, result);
      }
    }
    const presence = borderPresence({ ...args, era: current.era }, result);
    return { result: presence ? { ...result, borderPresence: presence } : result, resumed };
  } catch (error) {
    if (state.clock === current) releaseClockRun(state);
    throw error;
  }
};

// (Everything a run reads that is not of the world: the turn, the map, the parts of war the game has, and the weather it
// is fought in: a forecast fought in other weather is no checkpoint of the applied war.)
// (And who commands the played countries' wars, with what their players have decided: a forecast fought under another
// command is no checkpoint of the applied war.)
const nonWorldOf = ({ campaignId, round, fromDate, setting, mapKey, groups }) => JSON.stringify([clean(campaignId), round, fromDate, setting.players, setting.advised, setting.era, setting.military, clean(mapKey), groups !== false, setting.navies, setting.air, setting.airTransport, hashOf(JSON.stringify(setting.weather ?? null))]);

// A turn's run as forecastTurn, applyTurn and rehearseTurn fight it, from what each is asked with (all of it data, as a
// worker is sent it): { runArgs, setting, extras, plan, ... }. The one making: a core fighting a theatre of the turn
// (theatreTurn) makes the same run of it.
const turnOf = (what, { world = {}, game = {}, campaignId = "", toDate = "", requestedDays = 0, round = null, days = 30, front, atlas, players = [], groups = true, navies = false, air = false, airTransport = true, events = [], warsAfter = null, postures = [], espionage = false, operations = null, orderOwners = null, lean = false } = {}) => {
  const fromDate = clean(game?.gameDate);
  if (what === "rehearse" || what === "clock") {
    const setting = settingFrom({ world, game, campaignId, front, atlas, players, groups, navies, air, airTransport, daily: what === "clock" });
    const extras = extrasOf(world, setting, { espionage, operations });
    return { setting, extras, fromDate, runArgs: runArgsOf({ world, setting, extras, campaignId, round: (Number(game?.round) || 1) + 1, fromDate, toDate: "", requestedDays: days }) };
  }
  if (what === "forecast") {
    const target = clean(toDate) || fromDate;
    const next = (Number(game?.round) || 1) + 1;
    const watched = watchedWorld(world);
    const setting = settingFrom({ world: watched.world, game, campaignId, front, atlas, players, groups, navies, air, airTransport });
    const extras = extrasOf(watched.world, setting, { espionage, operations });
    const plan = forcesPlanOf({ fromDate, toDate: target, requestedDays, events: [], warsBefore: world?.wars, fixed: extras.fixed });
    return {
      setting, extras, plan, watched, fromDate, target, round: next,
      runArgs: runArgsOf({ world: watched.world, setting, extras, campaignId, round: next, fromDate, toDate: target, requestedDays, fidelity: groundFidelityOf(plan.days) }),
      checkpointEvery: checkpointEveryOf(plan.days),
      checkpointBytes: checkpointBytesOf(undefined, { lean }),
    };
  }
  const setting = settingFrom({ world, game, campaignId, front, atlas, players, groups, navies, air, airTransport });
  const extras = extrasOf(world, setting, { espionage, operations, orderOwners });
  const plan = forcesPlanOf({ fromDate, toDate, requestedDays, events, warsBefore: world?.wars, warsAfter, postures, orderOwners: extras.orderOwners, fixed: extras.fixed });
  return { setting, extras, plan, fromDate, round, runArgs: runArgsOf({ world, setting, extras, campaignId, round, fromDate, toDate, requestedDays, events, warsAfter, postures, fidelity: groundFidelityOf(plan.days) }) };
};

// What a theatre of a turn was told of its days (forcesTurn.js forcesPlanOf `within`), as the forecast and the applied
// run of it are laid side by side (resumeDayOf).
const theatrePlanOf = (what, args, made, theatre) => forcesPlanOf({
  fromDate: made.fromDate,
  toDate: what === "forecast" ? made.target : args.toDate,
  requestedDays: args.requestedDays,
  events: what === "forecast" ? [] : args.events,
  warsBefore: args.world?.wars,
  warsAfter: what === "forecast" ? null : args.warsAfter,
  postures: what === "forecast" ? [] : args.postures,
  orderOwners: made.extras.orderOwners,
  fixed: made.extras.fixed,
  within: theatre,
  regionHolders: regionHoldersOf(made.setting.readers),
});

// Whether a turn's war may be fought in theatres at all: only where at least two of them can be fought at once, on the
// turn worker's cores (`pool`, theatrePool.js: at least THEATRES_AT_ONCE of them). One after another on one thread
// they cost more than the one run (each theatre made and stepped by itself, and one joined on a later day fought
// again from the first: the world's five wars, 30 days, 91 s against 81 s), so a device with fewer cores, or the
// memory for fewer (theatrePool.js theatreThreadsOf: a phone of 4 GB), fights the one run, as before. (A war of one
// theatre is fought as one run wherever it is: forcesTurn.js runTurnForces.) The forecast's choice is kept for the
// applied run of the same turn (forecastTurn), so that both are the same war, and the one goes on from the other.
export const THEATRES_AT_ONCE = 2;
export const theatresAllowed = (pool) => Boolean(pool) && Number(pool.size) >= THEATRES_AT_ONCE;

// How a turn's theatres are fought (forcesTurn.js runTurnForces `theatres`): on the turn worker's cores (`pool`,
// theatrePool.js, sent { kind: "theatre", what, key, args, job, token, from } and fought there by theatreTurn), else in
// this thread. `from`: Map(theatre's name => where its forecast's checkpoint is: { at, day, token } on a core, or what
// runTurnTheatre goes on from, here). `begin`: the forecast's theatres as it ended, the applied run's to begin with.
const theatresOf = ({ pool = null, what, args, key = "", token = 0, from = null, begin = null }) => {
  if (!pool || !args) return { begin, from: from ? (name) => from.get(name) ?? null : null };
  return {
    begin,
    // (The cores let go, with what they kept of the theatres: a war that came to be one theatre is fought as the one run.)
    forget: () => pool.letGo(),
    execute: (job, { onDay }) => {
      const resume = from?.get(theatreName(job)) ?? null;
      const started = pool.start({ kind: "theatre", what, key, args, job, token, from: resume ? { token: resume.token, day: resume.day } : null }, { at: resume?.at ?? null, onDay: (data) => onDay(data.record) });
      return {
        done: started.done.then(({ value, at }) => {
          if (value?.extra?.kept) value.extra.kept.at = at;
          return value;
        }),
        abort: started.abort,
      };
    },
  };
};

// One theatre of a turn fought on a core of its own (forcesTurnWorkerCore.js, { kind: "theatre" }): the turn made as
// the turn worker made it (turnOf), and the theatre's run of it (forcesTurn.js runTurnTheatre). A forecast's
// checkpoints are kept here (`state.theatreKept`, of the forecast `token`), and the part says only which days they are
// of; an applied theatre goes on from the one of the day it is told (`from`), where it is still here.
export const theatreTurn = async (what, args, job, { onDay = null, pause = null, from = null, token = 0, state = {} } = {}) => {
  const made = turnOf(what, args);
  const name = theatreName(job);
  const kept = from && state.theatreKept?.token === from.token ? state.theatreKept.byName.get(name) : null;
  const checkpoint = kept?.checkpoints?.find((entry) => entry.day === from.day) ?? null;
  const part = await runTurnTheatre(made.runArgs, job, {
    onDay,
    pause,
    pauseEvery: 1,
    checkpointEvery: made.checkpointEvery ?? 0,
    checkpointBytes: made.checkpointBytes ? made.checkpointBytes / Math.max(1, Number(job.step) || 1) : Infinity,
    from: checkpoint ? { before: kept.before, checkpoint } : null,
  });
  if (what === "forecast") {
    if (state.theatreKept?.token !== token) state.theatreKept = { token, byName: new Map() };
    if (part.extra?.kept) {
      state.theatreKept.byName.set(name, part.extra.kept);
      part.extra.kept = { days: part.extra.kept.checkpoints.map((entry) => entry.day), token };
    }
    part.extra.read = [...made.watched.read];
  }
  return part;
};

// The period a turn is ABOUT to cover, fought under the orders that stand, and kept for the applied run.
// { fromDate, toDate, days, result, news, block, reading } or null where there is no whole day to run.
//   front, atlas, players, groups    as settingFrom
//   mapKey    the map's key as the engine reads it: the map's own and its waters' (forcesApply.js forcesMapKeyOf)
//   player    the game's country; posts: whether Rostra's posts are written (the [Forces] block)
//   espionage, operations             as extrasOf
//   navies, air, airTransport         as settingFrom
//   pool, data, key   the turn worker's cores, what it was asked with and its map's key: where a war fought in theatres
//                     is fought (theatresOf). None: in this thread
// `reading`: what the [Forces] block reads of the map, as data (readingOf), for the page to make it again for some of
// the period's days (forcesApply.js forcesForecastBetween) where the map is not.
export const forecastTurn = async ({ pool = null, data = null, key = "", pause = null, onDay = null, ...args }) => {
  const { world = {}, campaignId = "", atlas, mapKey = "", groups = true, player = "", posts = false } = args;
  // (The last forecast's checkpoints let go before this one makes its own: never two wars' worth held at once.)
  kept = null;
  forecasts += 1;
  const token = forecasts;
  pool?.post({ kind: "forget" });
  const made = turnOf("forecast", args);
  const { setting, plan, watched, fromDate, target, round } = made;
  const allowed = theatresAllowed(pool);
  const result = await runTurnForces({
    ...made.runArgs,
    pause,
    onDay,
    checkpointEvery: made.checkpointEvery,
    checkpointBytes: made.checkpointBytes,
    theatres: allowed ? theatresOf({ pool, what: "forecast", args: data, key, token }) : null,
  });
  const { checkpoints = [], peak: _peak, theatres = null, joined: _joined, ...fought } = result;
  // (What the theatres' cores read of the world too: the applied run's world must be the same in it.)
  const fields = new Set(watched.read);
  for (const entry of theatres ?? []) for (const field of list(entry.read)) fields.add(field);
  kept = {
    nonWorld: nonWorldOf({ campaignId, round, fromDate, setting, mapKey, groups }),
    fields,
    print: worldPrintOf(world, fields),
    plan,
    checkpoints,
    // (Whether it was fought where theatres may be: theatresAllowed. The applied run of the same turn is fought the same way.)
    allowed,
    ...(theatres ? {
      theatres: theatres.map((entry) => ({ ...entry, plan: theatrePlanOf("forecast", args, made, entry.theatre) })),
      // (The theatres as the forecast ended, whole (their countries and their ids): the applied run begins with them,
      // so that each finds its forecast's checkpoints by its name, and its ids are the forecast's.)
      begin: theatres.map((entry) => entry.theatre),
    } : {}),
  };
  await drawn(fought, atlas, world, fromDate);
  if (!(fought.days > 0)) return null;
  const value = { fromDate, toDate: target, days: fought.days, era: setting.era, result: fought };
  // What the skip's prompt is told of it, written here, where the map is. What the players' own troops did in it is
  // news the story answers (forcesNews.js): kept beside the block, for the player's focus to count.
  value.news = playerForcesNews(fought, { players: setting.players, wars: world?.wars });
  value.reading = readingOf(fought, { world, atlas, cities: setting.cities, readers: setting.readers, player });
  value.block = forcesLiveBlock(value, { world, reading: value.reading, player, players: setting.players, posts, difficulty: setting.difficulty });
  return value;
};

// A turn being applied: the period fought with what its story and its war ledger put on their days, gone on with
// from the forecast where it is the same war up to a day. { result, players, resumedFrom, days } where `resumedFrom`
// is the morning it went on from (null: fought whole) and `days` the days fought here (of a war fought in theatres, of
// the theatre that went on from the earliest morning; `theatres`, each theatre's countries and the morning it went on
// from).
//   events       the turn's events, as the run is to be told them (forcesApply.js strips and converts them)
//   warsAfter    the wars as the ledger leaves them, or null
//   espionage, operations, orderOwners   as extrasOf: what differs from the forecast's (a player's own command on an
//                event's day, other operations, other agents, another difficulty) is a change from the day it takes
//                effect (forcesTurn.js forcesPlanOf, resumeDayOf)
//   pool, data, key   as forecastTurn
export const applyTurn = async ({ pool = null, data = null, key = "", pause = null, onDay = null, ...args }) => {
  const { world = {}, campaignId = "", atlas, mapKey = "", groups = true, round } = args;
  const made = turnOf("apply", args);
  const { setting, plan, fromDate } = made;
  // The forecast of this very turn, of this very world: gone on with from its last checkpoint before the story first
  // changes anything (of a war fought in theatres, each theatre from its own: before the story first changes anything
  // of its countries).
  let from = null;
  let fromTheatres = null;
  const same = kept && kept.nonWorld === nonWorldOf({ campaignId, round, fromDate, setting, mapKey, groups }) && kept.print === worldPrintOf(world, kept.fields) && groundFidelityOf(kept.plan.days) === groundFidelityOf(plan.days);
  if (same && kept.theatres) {
    fromTheatres = new Map();
    for (const entry of kept.theatres) {
      if (!entry.kept) continue;
      const upTo = resumeDayOf(entry.plan, theatrePlanOf("apply", args, made, entry.theatre));
      if (Array.isArray(entry.kept.checkpoints)) {
        let best = null;
        for (const checkpoint of entry.kept.checkpoints) if (checkpoint.day <= upTo && (!best || checkpoint.day > best.day)) best = checkpoint;
        if (best) fromTheatres.set(entry.name, { before: entry.kept.before, checkpoint: best });
      } else {
        const day = Math.max(-1, ...list(entry.kept.days).filter((at) => at <= upTo));
        if (day >= 0) fromTheatres.set(entry.name, { at: entry.kept.at ?? null, day, token: entry.kept.token });
      }
    }
  } else if (same) {
    const upTo = resumeDayOf(kept.plan, plan);
    for (const entry of kept.checkpoints) if (entry.day <= upTo && (!from || entry.day > from.day)) from = entry;
  }
  const result = await runTurnForces({
    ...made.runArgs,
    pause,
    onDay,
    from: from?.checkpoint ?? null,
    // (As the forecast was fought, where it is gone on with: in theatres or as one run, whatever cores there are now. A
    // theatre with no core now is fought on this thread: the same war.)
    theatres: (same ? kept.allowed === true : theatresAllowed(pool)) ? theatresOf({ pool: theatresAllowed(pool) ? pool : null, what: "apply", args: data, key, from: fromTheatres, begin: same ? kept.begin ?? null : null }) : null,
  });
  const { theatres = null, joined: _joined, ...fought } = result;
  // (The forecast's checkpoints have served: let go, and the cores with them, rather than held through the turn's
  // reading. What a core has once taken it gives back only by ending: each held the most its theatre ever needed.)
  kept = null;
  pool?.letGo();
  await drawn(fought, atlas, world, fromDate);
  const resumed = theatres ? theatres.map((entry) => entry.resumed) : [from ? from.day : null];
  const earliest = resumed.some((day) => day === null) ? null : Math.min(...resumed);
  const presence = borderPresence({ ...args, era: setting.era }, fought);
  return { result: presence ? { ...fought, borderPresence: presence } : fought, players: setting.players, resumedFrom: earliest, days: fought.days - (earliest ?? 0), ...(theatres ? { theatres: theatres.map((entry) => ({ keys: entry.theatre.keys, rest: entry.theatre.rest === true, resumedFrom: entry.resumed })) } : {}) };
};

// The war room's rehearsal, and the designer's (Editor/rehearsal.js): the days ahead under the orders that stand,
// nothing kept.
//   pool, data, key   as forecastTurn
//   onDay     (day, days, run) => void, as each day is done (forcesTurn.js runTurnForces)
export const rehearseTurn = async ({ pool = null, data = null, key = "", pause = null, onDay = null, ...args }) => {
  const made = turnOf("rehearse", args);
  const { theatres: _theatres, joined: _joined, ...result } = await runTurnForces({ ...made.runArgs, pause, onDay, theatres: theatresAllowed(pool) ? theatresOf({ pool, what: "rehearse", args: data, key }) : null });
  // (A rehearsal keeps nothing: its cores are let go with it, unless a forecast's checkpoints on them wait for their turn.)
  if (!kept?.theatres) pool?.letGo();
  await drawn(result, args.atlas, args.world, made.fromDate);
  return { fromDate: made.fromDate, days: result.days, result };
};

// The most the [Forces] block holds, in characters: about the old [Fronts] block's room (frontPrompt.js
// FRONTS_BLOCK_MAX). A world war's holdings, fights and losses grow with it; what does not fit is left out, the least
// of it first (forcesLiveBlock), and the block says so.
export const FORCES_BLOCK_MAX = 14000;
const NAMES = 8;
const some = (items, write, most = NAMES) => {
  const shown = items.slice(0, most).map(write);
  return items.length > most ? `${shown.join("; ")}; and ${items.length - most} more` : shown.join("; ");
};

// What each open order of a staff is doing, in words: "taking Pomorskie (6 formations, pincer)".
const ORDER_WORDS = Object.freeze({ take: "taking", attack: "attacking", hold: "holding", dig: "digging in at", man: "manning the line at", withdraw: "falling back from", move: "moving to" });

// A period's run cut to some of its days (forcesLiveBlock `window`): what is dated in them (a day on or after `from`
// and before `to`, or on it for the last), what was undated in the first; and of how things stand as the period ends
// (its formations, its open orders, its losses, what the story told staffs) nothing but in the last.
const resultBetween = (result, { from = "", to = "", first = false, last = false } = {}) => {
  const inside = (date) => {
    const after = diffGameDays(from, clean(date));
    const before = diffGameDays(clean(date), to);
    if (after === null || before === null) return first;
    return after >= 0 && (last ? before >= 0 : before > 0);
  };
  const overlaps = (start, end) => {
    const after = diffGameDays(from, clean(end) || clean(start));
    const before = diffGameDays(clean(start), to);
    if (after === null || before === null) return first;
    return after >= 0 && (last ? before >= 0 : before > 0);
  };
  const forces = result.forces ?? {};
  const seas = result.seas ?? null;
  return {
    ...result,
    // (At sea: the battles and the landings and convoys of these days; the blockades, pressed over the whole period,
    // with its last.)
    seas: seas ? { ...seas, battles: list(seas.battles).filter((battle) => inside(battle?.date)), log: list(seas.log).filter((entry) => inside(entry?.date)), blockades: last ? list(seas.blockades) : [] } : seas,
    captures: list(result.captures).filter((entry) => inside(entry.date)),
    flips: list(result.flips).filter((entry) => inside(entry.date)),
    battles: list(result.battles).filter((battle) => overlaps(battle.fromDate, battle.toDate)),
    incursions: list(result.incursions).filter((entry) => inside(entry.date)),
    incidents: list(result.incidents).filter((entry) => inside(entry.date)),
    founded: list(result.founded),
    losses: last ? list(result.losses) : [],
    forces: last ? forces : { ...forces, formations: [], fleets: [], postures: [], holdOff: [], orders: list(forces.orders).filter((order) => inside(order.issued)) },
  };
};

// What the model is told of the difficulty where it weighs the land war (forcesTurn.js forcesInput): the edge the
// countries that fight a person are given, so that the story directs them as they are. (The edge is all the level
// gives them: they are led by the same commander at every level, forcesTurn.js gameCommander.) "" at Medium, or where
// no country nobody plays fights a person.
export const forcesDifficultyRule = (difficulty, { wars = [], players = [] } = {}) => {
  const edge = edgeOfDifficulty(difficulty);
  if (edge === FAIR_EDGE || facingPlayers(wars, players).size === 0) return "";
  const level = difficultyMeta(difficulty).label;
  const percent = (value) => `${Math.round(value * 100)}%`;
  const figures = `they fight at ${percent(edge.power)} of their strength, march at ${percent(edge.pace)} of their pace and may field ${percent(edge.reserves)} of the formations their weight gives them`;
  return edge.power > 1
    ? `The difficulty is ${level}: the game gives the troops of the countries that fight a player's country an edge (${figures}). Direct them to use it: they attack where they stand the stronger and do not wait to be attacked.`
    : `The difficulty is ${level}: the game holds back the troops of the countries that fight a player's country (${figures}). Direct them with the caution that calls for.`;
};

// What the [Forces] block reads of the map, read once of a period's whole result, as data (a worker sends it to the
// page with the forecast: forcesApply.js forcesForecastBetween makes the block again from it for some of the period's
// days): the names of the regions its orders and what stands name, the region at each place its troops cut off and
// its orders' ends stand, and how things stand as the period ends (who holds what, by each belligerent of the wars
// as the turn began, and the player's own army). null without a map; `holdings` null without the world's readers.
const pointKey = (lng, lat) => `${Number(lng)},${Number(lat)}`;
export const readingOf = (result, { world = {}, atlas = null, cities = [], readers = null, player = "" } = {}) => {
  if (!result || !atlas) return null;
  const forces = result.forces ?? {};
  const names = {};
  // (What each region is called, never its id: atlas.js regionNamer, by the largest town in it and whose land it is.)
  const largest = new Map();
  for (const city of list(cities)) {
    const region = atlas.regionAt(Number(city?.lng), Number(city?.lat));
    const weight = (Number(city?.population) || 0) + (city?.capital ? 1e12 : 0);
    if (region >= 0 && clean(city?.name) && !(largest.get(region)?.weight >= weight)) largest.set(region, { name: clean(city.name), weight });
  }
  const regionName = regionNamer(atlas, { townIn: (region) => largest.get(region)?.name ?? "", landOf: (region) => (typeof readers?.sovereignOf === "function" ? clean(readers.sovereignOf(atlas.regions[region].id)) : "") });
  const nameOf = (id) => {
    const at = atlas.indexOf?.get(clean(id));
    return at === undefined ? "" : regionName(at);
  };
  for (const order of list(forces.orders)) for (const id of list(order?.regions)) if (!(clean(id) in names)) names[clean(id)] = nameOf(id);
  for (const entry of list(forces.holdOff)) if (!(clean(entry?.regionId) in names)) names[clean(entry.regionId)] = nameOf(entry.regionId);
  const at = {};
  const placeAt = (lng, lat) => {
    const key = pointKey(lng, lat);
    if (key in at) return;
    const index = atlas.regionAt(Number(lng), Number(lat));
    at[key] = regionName(index);
  };
  for (const formation of list(forces.formations)) if (formation.state === "cut-off" && formation.dry > 0) placeAt(formation.lng, formation.lat);
  for (const order of list(forces.orders)) if (Array.isArray(order?.to)) placeAt(order.to[0], order.to[1]);
  if (!readers) return { names, at, holdings: null, army: "" };
  // Who holds what as the period ends: the world's own holders with the period's changes of hands on them.
  const land = new Map();
  const group = new Map();
  for (const flip of list(result.flips)) {
    if (flip.kind === "control") land.set(flip.regionId, flip.to);
    else group.set(flip.regionId, flip.kind === "groupTake" ? flip.to : "");
  }
  const ground = readGround({
    atlas,
    cities,
    // (With the ground troops have taken inside regions, as the period leaves it.)
    forces,
    capitalOf: readers.capitalOf,
    controllerOf: (id) => land.get(id) ?? readers.controllerOf(id),
    sovereignOf: readers.sovereignOf,
    groupOf: (id) => (group.has(id) ? group.get(id) : clean(readers.groupAreas?.[id])),
    isGroup: readers.isGroup,
  });
  const holdings = {};
  for (const war of list(world?.wars)) {
    if (clean(war?.status) !== "active") continue;
    for (const name of [...list(war.sideA), ...list(war.sideB)]) if (clean(name) && !(fold(name) in holdings)) holdings[fold(name)] = holdingsText(holdingsOf(ground, clean(name)));
  }
  const own = list(forces.formations).filter((formation) => fold(formation.owner) === fold(player));
  const army = own.length > 0 ? `${clean(player)}'s army as the period ends: ${bodyText(bodyReport(ground, own, { forces, wars: world?.wars }))}` : "";
  return { names, at, holdings, army };
};

// The [Forces] block of a time skip's prompt: the period as it was fought
// before the story was asked for, and how each war stands. "" where there is nothing to tell.
//   forecast   what forecastTurnForces returned
//   world      the world as the turn began (its wars, who holds what)
//   player     the game's country, whose army is described
//   players    the countries people play (the game's country alone when not given)
//   posts      whether the answer writes Rostra's posts (the socialMedia feature)
//   difficulty the game's difficulty (forcesDifficultyRule)
//   most       the most characters it holds (FORCES_BLOCK_MAX)
//   window     { from, to, first, last }: only these days of the period, for a skip asked a segment at a time
//              (forcesApply.js forcesForecastBetween): what happened in them, and how things stand as the period ends
//              only in the last
//   reading    what it reads of the map, as data (readingOf the whole period's result): in place of atlas, cities and
//              readers, which it is read from where they are given. How things stand as the period ends is read of the
//              whole period, a window's or not
// It opens with what the players' own troops did, by their own orders, and what the world is to do about it
// (forcesNews.js): that is news, and the story answers it in the same period. Then how the land war is fought and the
// rules that go with it, always. Then the period, a part at a time by what matters most to the story: the players'
// own army; the towns and regions that changed hands; troops cut off; the heaviest fighting; the losses; the war at
// sea (its battles, landings, troops caught at sea and blockades); what each staff nobody plays is doing; the orders
// the story gave staffs that stand; then how each war stands, the fleets at sea, and the rest.
// Within each, what touches a player's war comes first, then the larger. A part with no room left is told in fewer
// names, or left out, and the block ends by saying something was.
export const forcesLiveBlock = (forecast, { world = {}, atlas = null, cities = [], readers = null, reading = null, player = "", players = null, posts = false, difficulty = "", most = FORCES_BLOCK_MAX, window = null } = {}) => {
  if (!forecast?.result) return "";
  const map = reading ?? readingOf(forecast.result, { world, atlas, cities, readers, player });
  const result = window ? resultBetween(forecast.result, window) : forecast.result;
  // (How things stand as the period ends is told with its last days only: an earlier segment is not told its future.)
  const endState = !window || window.last === true;
  const people = (Array.isArray(players) ? players : [player]).map(clean).filter(Boolean);
  const played = new Set(people.map(fold));
  const news = forcesNewsBlock(playerForcesNews(result, { players: people, wars: world?.wars }), { posts });
  const activeWars = list(world?.wars).filter((war) => clean(war?.status) === "active");
  // Who is in a war with a player in it (either side), and of them who fights beside one.
  const inPlayersWar = new Set();
  const allies = new Map();
  for (const war of activeWars) {
    const sides = [list(war.sideA), list(war.sideB)];
    if (!sides.some((side) => side.some((name) => played.has(fold(name))))) continue;
    for (const side of sides) {
      for (const name of side) if (clean(name)) inPlayersWar.add(fold(name));
      if (side.some((name) => played.has(fold(name)))) for (const name of side) if (clean(name) && !played.has(fold(name))) allies.set(fold(name), clean(name));
    }
  }
  // How near a thing is to the players' wars, by the names it touches: a player's own, a war of a player's, the rest.
  const rankOf = (names) => {
    const folded = names.map(fold);
    return folded.some((name) => played.has(name)) ? 0 : folded.some((name) => inPlayersWar.has(name)) ? 1 : 2;
  };
  const ordered = (items, namesOf, sizeOf) => items.map((item, index) => ({ item, index, rank: rankOf(namesOf(item)), size: sizeOf(item) }))
    .sort((one, other) => one.rank - other.rank || other.size - one.size || one.index - other.index).map((entry) => entry.item);
  const regionName = (id) => clean(map?.names?.[clean(id)]);
  const regionAtName = (lng, lat) => clean(map?.at?.[pointKey(lng, lat)]);

  // Always told: what the players' troops did, how the war is fought, and the rules of the day.
  const lines = [
    "[Forces]",
    ...(news ? [news] : []),
    `The land war is fought by the game itself, on the map: every country's army is its formations, each doing one thing: standing at ease, stationed in a base, defending a line, attacking the enemy's troops, or conquering. Only troops that are conquering take ground: the ground they walk over as they go forward, so a border runs wherever they have pushed it, inside a region as readily as between two, and a town is taken the day the ground it stands on is. Below is how the days from ${window?.from || forecast.fromDate} to ${window?.to || forecast.toDate} go if you say nothing more of the fighting: tell them that way. You are the author: where the story needs the ground to be otherwise by a date, say what is to be so, and where it needs an army raised, sent, held back or lost, say so, as [Directing the War] tells: the armies make it so. You place no troop yourself.`,
  ];
  const rule = forcesDifficultyRule(difficulty, { wars: world?.wars, players: people });
  if (rule) lines.push(rule);
  // The countries that fight beside a player and that nobody plays: theirs to direct as any country's, by what was
  // agreed with the player.
  if (allies.size > 0) lines.push(`Fighting beside a player's country, and played by nobody: ${[...allies.values()].slice(0, 12).join(", ")}${allies.size > 12 ? ` and ${allies.size - 12} more` : ""}. You direct their troops as any country's: where a player and one of them agreed a plan (in their talks, a treaty or an alliance's terms), carry it out in that country's forces lines on the date agreed, and where they agreed nothing, they fight their own war, by their own staff, wherever they stand, overseas too. ${LEAD_MEMBER_RULE}`);
  // The scenario's own troop types (runtime/forces/troopTypes.js), by their names: what each is, and how the story
  // raises one.
  const types = troopTypesOf(world?.unitTypes);
  if (types.length > 0) {
    lines.push(`This scenario's own troop types: a raise may be all of one, its name after the place (raise~Germany~4~city: Berlin~${types[0].name}; with no place: raise~Germany~4~~${types[0].name}), for a country that may field it. Left out, they are raised as the country's army is.`);
    for (const type of types) lines.push(describeUnitType(type));
  }

  // The parts told as there is room, each { lines: (most) => [line...], count }: most is how many of its names it may
  // name. In the order they matter.
  const parts = [];
  const listPart = (items, write) => ({ count: items.length, lines: (names) => [write(names)] });

  // How things stand as the period ends (readingOf): the player's own army first.
  const ended = endState && map?.holdings ? map : null;
  if (ended?.army) parts.push({ count: 1, lines: () => [ended.army] });

  const towns = ordered(list(result.captures), (capture) => [capture.to, capture.from], (capture) => (capture.capital ? 1 : 0));
  if (towns.length > 0) parts.push(listPart(towns, (names) => `Towns taken: ${some(towns, (capture) => `${capture.date} ${capture.town}${capture.capital ? " (a capital)" : ""}, taken from ${capture.from} by ${capture.to}`, names)}.`));
  const flips = ordered(list(result.flips), (flip) => [flip.to, flip.from], () => 0);
  if (flips.length > 0) parts.push(listPart(flips, (names) => `Regions wholly taken: ${some(flips, (flip) => `${flip.date} ${flip.name}, from ${flip.from || "nobody"} by ${flip.to}`, names)}.`));
  if (towns.length === 0 && flips.length === 0) parts.push({ count: 1, lines: () => ["No town and no whole region changed hands."] });

  // Troops cut off as the period ends: a country's formations out of supply, by where they stand, and for how long.
  const cut = new Map();
  for (const formation of result.forces.formations) {
    if (formation.state !== "cut-off" || !(formation.dry > 0)) continue;
    const place = regionAtName(formation.lng, formation.lat);
    const key = `${fold(formation.owner)}|${fold(place)}`;
    const entry = cut.get(key) ?? cut.set(key, { owner: clean(formation.owner), place, count: 0, days: 0 }).get(key);
    entry.count += 1;
    entry.days = Math.max(entry.days, formation.dry);
  }
  const pockets = ordered([...cut.values()], (entry) => [entry.owner], (entry) => entry.count);
  if (pockets.length > 0) parts.push(listPart(pockets, (names) => `Troops cut off from supply as the period ends: ${some(pockets, (entry) => `${entry.owner}'s troops cut off ${entry.place ? `at ${entry.place} ` : ""}for ${entry.days === 1 ? "1 day" : `${entry.days} days`} (${entry.count === 1 ? "1 formation" : `${entry.count} formations`})`, names)}. Troops cut off waste away, and give themselves up within weeks unless they are reached.`));

  const fights = ordered([...result.battles], (battle) => battle.sides.map((side) => side.owner), (battle) => battle.sides.reduce((sum, side) => sum + side.lost, 0));
  if (fights.length > 0) parts.push(listPart(fights, (names) => `The heaviest fighting: ${some(fights, (battle) => `${battle.name}${battle.towns[0] ? ` (${battle.towns[0]})` : ""}, ${battle.fromDate} to ${battle.toDate}: ${battle.sides.map((side) => `${side.owner}${side.attacked ? " attacking" : " defending"} with ${side.formations === 1 ? "1 formation" : `${side.formations} formations`}`).join(", ")}`, names)}.`));
  const losses = ordered([...result.losses], (loss) => [loss.owner], (loss) => loss.men);
  if (losses.length > 0) parts.push(listPart(losses, (names) => `Losses: ${some(losses, (loss) => `${loss.owner} about ${loss.men.toLocaleString("en-US")} men${loss.destroyed + loss.surrendered > 0 ? `, ${loss.destroyed + loss.surrendered === 1 ? "1 formation" : `${loss.destroyed + loss.surrendered} formations`} destroyed or surrendered` : ""}`, names)}.`));

  // The war at sea (runtime/forces/naval.js seaResult): its battles, the troops put ashore, those caught at sea
  // without an escort, and the blockades pressed. Every name a name.
  const seas = result.seas ?? null;
  const fleetsIn = (battle) => list(battle?.fleets).flat().filter(Boolean);
  const sideOf = (battle, index) => [...new Set(list(battle?.fleets?.[index]).map((fleet) => clean(fleet?.owner)).filter(Boolean))].join(" and ");
  const seaBattles = ordered(list(seas?.battles), (battle) => fleetsIn(battle).map((fleet) => fleet.owner), (battle) => fleetsIn(battle).reduce((sum, fleet) => sum + Math.max(0, (Number(fleet.before) || 0) - (Number(fleet.after) || 0)), 0));
  if (seaBattles.length > 0) {
    parts.push(listPart(seaBattles, (names) => `At sea: ${some(seaBattles, (battle) => {
      const told = fleetsIn(battle).map((fleet) => `${fleet.name} ${fleet.before}% to ${fleet.after}%${fleet.sunk ? ", sunk" : fleet.broke ? ", broke off" : ""}`).join("; ");
      const verb = battle.winner === 0 ? `${sideOf(battle, 0)} had the better of ${sideOf(battle, 1)}` : battle.winner === 1 ? `${sideOf(battle, 1)} had the better of ${sideOf(battle, 0)}` : `${sideOf(battle, 0)} and ${sideOf(battle, 1)} fought with neither the better of it`;
      return `${battle.date} ${battle.place}: ${verb} (${told})`;
    }, names)}.`));
  }
  const landings = ordered(list(seas?.log).filter((entry) => entry?.k === "landing"), (entry) => [entry.owner], (entry) => Number(entry.formations) || 0);
  if (landings.length > 0) parts.push(listPart(landings, (names) => `Landings: ${some(landings, (entry) => `${entry.date} ${entry.owner} put ${entry.formations === 1 ? "1 formation" : `${entry.formations} formations`} ashore in ${entry.name}`, names)}.`));
  // (An older save's fleets that lay on land, or in a gap of the map that is no water: forces/begin.js berthFleets.)
  const berthed = list(seas?.log).filter((entry) => entry?.k === "berthed");
  if (berthed.length > 0) {
    const owners = [...new Set(berthed.map((entry) => clean(entry.owner)))];
    parts.push({ count: 1, lines: () => [`Fleets that lay where there is no water were moved to their countries' nearest harbours: ${owners.map((owner) => `${owner} (${berthed.filter((entry) => clean(entry.owner) === owner).length})`).join(", ")}.`] });
  }
  const struck = list(seas?.log).filter((entry) => entry?.k === "struck");
  if (struck.length > 0) parts.push({ count: 1, lines: () => [`Struck off, their countries having no harbour: the fleets of ${[...new Set(struck.map((entry) => clean(entry.owner)))].join(", ")}.`] });
  const caught = new Map();
  for (const entry of list(seas?.log)) {
    if (entry?.k !== "convoy") continue;
    const known = caught.get(fold(entry.owner)) ?? caught.set(fold(entry.owner), { owner: clean(entry.owner), sunk: 0, place: entry.place }).get(fold(entry.owner));
    known.sunk += entry.sunk ? 1 : 0;
  }
  const convoys = ordered([...caught.values()], (entry) => [entry.owner], (entry) => entry.sunk);
  if (convoys.length > 0) parts.push(listPart(convoys, (names) => `Troops caught at sea without an escort: ${some(convoys, (entry) => `${entry.owner}'s, ${entry.place}${entry.sunk > 0 ? `, ${entry.sunk === 1 ? "1 formation" : `${entry.sunk} formations`} lost with their ships` : ""}`, names)}.`));
  const blockades = ordered(list(seas?.blockades), (entry) => [entry.country, ...list(entry.by)], (entry) => Number(entry.pressure) || 0);
  if (blockades.length > 0) parts.push(listPart(blockades, (names) => `Blockades: ${some(blockades, (entry) => `${entry.country} blockaded by ${list(entry.by).join(" and ")}, about ${Math.round((Number(entry.pressure) || 0) * 100)}% of its trade by sea cut over ${entry.days} days`, names)}. A blockade shrinks the country's economy and starves its armies overseas of what came by sea.`));

  // What each staff of a country nobody plays is doing as the period ends, by its own decision or the story's: its
  // open orders in words, where, with how many, and in which formation.
  const leaning = new Map(list(result.forces.postures).map((entry) => [fold(entry.owner), entry.posture]));
  const intents = new Map();
  for (const order of list(result.forces.orders)) {
    if ((order.state !== "standing" && order.state !== "under-way") || (order.by !== "staff" && order.by !== "story") || played.has(fold(order.owner))) continue;
    const place = order.regions.map(regionName).filter(Boolean).slice(0, 2).join(" and ") || clean(order.shapeAt) || (order.to ? regionAtName(order.to[0], order.to[1]) : "");
    const shape = order.shape ? formationLineName(order.shape) : "";
    const words = `${ORDER_WORDS[order.kind] ?? order.kind}${place ? ` ${place}` : ""}`;
    const entry = intents.get(fold(order.owner)) ?? intents.set(fold(order.owner), { owner: clean(order.owner), size: 0, doing: new Map() }).get(fold(order.owner));
    const known = entry.doing.get(`${words}|${shape}`) ?? entry.doing.set(`${words}|${shape}`, { words, shape, count: 0 }).get(`${words}|${shape}`);
    known.count += order.units.length;
    entry.size += order.units.length;
  }
  const staffs = ordered([...intents.values()], (entry) => [entry.owner], (entry) => entry.size);
  if (endState && staffs.length > 0) parts.push(listPart(staffs, (names) => `What each staff nobody plays is doing as the period ends, on its own decision or yours: ${some(staffs, (entry) => `${entry.owner}${leaning.has(fold(entry.owner)) ? ` (told to ${leaning.get(fold(entry.owner))})` : ""} ${[...entry.doing.values()].sort((one, other) => other.count - one.count).slice(0, 3).map((doing) => `${doing.words} (${doing.count === 1 ? "1 formation" : `${doing.count} formations`}${doing.shape ? `, ${doing.shape}` : ""})`).join(", ")}`, names)}.`));
  // What the story told staffs that stands until it says otherwise (runtime/forces/state.js postures, holdOff).
  const standing = [
    ...list(result.forces.postures).map((entry) => ({ names: [entry.owner], text: `${entry.owner} to ${entry.posture}${entry.since ? ` (since ${entry.since})` : ""}` })),
    ...list(result.forces.holdOff).map((entry) => ({ names: [entry.owner], text: `${entry.owner} kept out of ${regionName(entry.regionId) || "a region"}${entry.since ? ` (since ${entry.since})` : ""}` })),
  ];
  const stands = ordered(standing, (entry) => entry.names, () => 0);
  if (stands.length > 0) parts.push(listPart(stands, (names) => `What you told staffs, which stands until you say otherwise: ${some(stands, (entry) => entry.text, names)}.`));

  const incidents = ordered(list(result.incidents), (entry) => [entry.owner, entry.on], () => 0);
  if (incidents.length > 0) parts.push(listPart(incidents, (names) => `Troops that went onto ground they had no leave to be on: ${some(incidents, (entry) => `${entry.owner}'s into ${entry.on}'s ${entry.name} on ${entry.date}`, names)}.`));
  // Ground taken from a country at peace with the taker (runtime/forces/parties.js, an incursion): no war came of it
  // by itself. The country it was taken from answers in this same period, as the world answers a player's (above);
  // the next period is asked again while no war has come of it (incursionsPrompt.js). A player's own are above.
  const incursions = ordered(list(result.incursions).filter((entry) => !played.has(fold(entry.by))), (entry) => [entry.by, entry.on], (entry) => entry.taken.length);
  if (incursions.length > 0) parts.push(listPart(incursions, (names) => `Troops sent against a country at peace with their own, which began no war by itself: ${some(incursions, (entry) => `${entry.by}'s against ${entry.on} from ${entry.date}${entry.regions.length > 0 ? ` in ${entry.regions.join(", ")}` : ""}${entry.taken.length > 0 ? `, taking ${entry.taken.join(", ")}` : ""}`, names)}. Each country they went against answers in this period as its government would: a protest, demands, a mobilisation, or war, written as that war's start record in warUpdates with the taker on the side that began it; a country a person plays answers for itself.`));

  if (ended) {
    const fighting = new Map();
    for (const war of activeWars) {
      for (const name of [...list(war.sideA), ...list(war.sideB)]) if (clean(name)) fighting.set(fold(name), clean(name));
    }
    // How many formations each side has, as the period ends: what a send or a raise ([Directing the War]) has to go by.
    const counts = new Map();
    for (const formation of result.forces.formations) {
      if (!fighting.has(fold(formation.owner))) continue;
      counts.set(fold(formation.owner), (counts.get(fold(formation.owner)) ?? 0) + 1);
    }
    const sides = ordered([...fighting.values()], (name) => [name], (name) => counts.get(fold(name)) ?? 0).slice(0, 24);
    // How each war stands: a line a belligerent, a player's wars first, then the larger armies.
    parts.push({ count: sides.length, start: sides.length, lines: (names) => sides.slice(0, names).map((name) => `- ${ended.holdings[fold(name)] ?? ""}`) });
    const armed = sides.filter((name) => counts.has(fold(name)));
    if (armed.length > 0) parts.push({ ...listPart(armed, (names) => `Under arms as the period ends: ${some(armed, (name) => `${name} ${counts.get(fold(name)) === 1 ? "1 formation" : `${counts.get(fold(name))} formations`}`, names)}.`), start: armed.length });
    // Of them, those of the scenario's own troop types, each by its type's name.
    if (types.length > 0) {
      const typed = new Map();
      for (const formation of result.forces.formations) {
        const type = fighting.has(fold(formation.owner)) ? troopTypeName(types, formation.unitType) : "";
        if (!type) continue;
        const each = typed.get(fold(formation.owner)) ?? typed.set(fold(formation.owner), new Map()).get(fold(formation.owner));
        each.set(type, (each.get(type) ?? 0) + 1);
      }
      const kinds = sides.filter((name) => typed.has(fold(name)));
      if (kinds.length > 0) parts.push({ count: 1, lines: () => [`Of them, of this scenario's troop types: ${kinds.map((name) => `${name} ${[...typed.get(fold(name))].map(([type, count]) => `${count} ${type}`).join(", ")}`).join("; ")}.`] });
    }
  }
  // The fleets of the countries at war as the period ends, by kind (runtime/forces/fleets.js).
  if (endState) {
    const atWar = new Set();
    for (const war of activeWars) for (const name of [...list(war.sideA), ...list(war.sideB)]) if (clean(name)) atWar.add(fold(name));
    const afloat = new Map();
    // (Each by the name its scenario gives its type of ship.)
    const seaTypes = armsOf(world, { era: Number.isFinite(Number(forecast.era)) ? Number(forecast.era) : 2, date: forecast.fromDate }).unitTypes;
    for (const fleet of list(result.forces?.fleets)) {
      if (!atWar.has(fold(fleet?.owner))) continue;
      const entry = afloat.get(fold(fleet.owner)) ?? afloat.set(fold(fleet.owner), { owner: clean(fleet.owner), kinds: new Map(), count: 0 }).get(fold(fleet.owner));
      const called = fleetTypeName(seaTypes, fleet);
      entry.kinds.set(called, (entry.kinds.get(called) ?? 0) + 1);
      entry.count += 1;
    }
    const navies = ordered([...afloat.values()], (entry) => [entry.owner], (entry) => entry.count);
    if (navies.length > 0) parts.push(listPart(navies, (names) => `Fleets at sea as the period ends: ${some(navies, (entry) => `${entry.owner}: ${[...entry.kinds].map(([kind, count]) => `${count} ${count === 1 ? "fleet" : "fleets"} of ${kind}`).join(", ")}`, names)}.`));
  }
  // In the air, and between the sea and the shore: what each country's wings flew and hit, its ships shelled, its
  // shore fired on, and its wings lost (runtime/forces/airWar.js, fires.js: the run's paths), the places by name.
  {
    const fired = new Map();
    const entryOf = (owner) => fired.get(fold(owner)) ?? fired.set(fold(owner), { owner: clean(owner), missions: 0, hits: 0, struck: new Set(), shelled: new Set(), coast: 0 }).get(fold(owner));
    for (const path of list(result.forces?.paths)) {
      if (!clean(path?.o)) continue;
      const entry = entryOf(path.o);
      const times = Number(path.n) || 1;
      if (path.k === "bombard") {
        if (path.r === "hit" && clean(path.p)) entry.shelled.add(clean(path.p));
      } else if (path.k === "coast") entry.coast += times;
      else {
        entry.missions += times;
        if (path.r === "hit") {
          entry.hits += times;
          if (clean(path.p)) entry.struck.add(clean(path.p));
        }
      }
    }
    const air = ordered([...fired.values()].filter((entry) => entry.missions > 0), (entry) => [entry.owner], (entry) => entry.missions);
    if (air.length > 0) parts.push(listPart(air, (names) => `In the air: ${some(air, (entry) => `${entry.owner} flew ${entry.missions} ${entry.missions === 1 ? "mission" : "missions"}, ${entry.hits} hitting their targets${entry.struck.size > 0 ? ` (${[...entry.struck].slice(0, 4).join(", ")})` : ""}`, names)}.`));
    const shore = ordered([...fired.values()].filter((entry) => entry.shelled.size > 0 || entry.coast > 0), (entry) => [entry.owner], (entry) => entry.shelled.size + entry.coast);
    if (shore.length > 0) parts.push(listPart(shore, (names) => `Between the sea and the shore: ${some(shore, (entry) => [entry.shelled.size > 0 ? `${entry.owner}'s ships shelled ${[...entry.shelled].slice(0, 4).join(", ")}` : "", entry.coast > 0 ? `${entry.owner}'s coast fired on enemy ships ${entry.coast} ${entry.coast === 1 ? "time" : "times"}` : ""].filter(Boolean).join("; "), names)}.`));
    const lost = new Map();
    for (const said of list(result.log)) if (said?.k === "wing lost" && clean(said.owner)) lost.set(fold(said.owner), { owner: clean(said.owner), count: (lost.get(fold(said.owner))?.count ?? 0) + 1 });
    const losses = ordered([...lost.values()], (entry) => [entry.owner], (entry) => entry.count);
    if (losses.length > 0) parts.push(listPart(losses, (names) => `Air wings lost: ${some(losses, (entry) => `${entry.owner} ${entry.count}`, names)}.`));
  }

  // How the countries nobody plays deployed their troops in the period: the formation each deployment was laid out
  // in (runtime/forces/deploy.js), said by the place, never by what the engine keeps.
  const deployed = new Map();
  for (const order of list(result.forces?.orders)) {
    if (!order?.shape || (order.by !== "staff" && order.by !== "story")) continue;
    const words = `${order.owner} in ${formationPhrase(order.shape, order.shapeAt)}`;
    if (!deployed.has(words)) deployed.set(words, { issued: order.issued, owner: order.owner });
  }
  const deployments = ordered([...deployed].sort((one, other) => (one[1].issued < other[1].issued ? -1 : one[1].issued > other[1].issued ? 1 : 0)), ([, entry]) => [entry.owner], () => 0);
  if (deployments.length > 0) parts.push(listPart(deployments, (names) => `How troops were deployed: ${some(deployments, ([words, entry]) => `${entry.issued ? `${entry.issued} ` : ""}${words}`, names)}.`));

  // Filled as there is room, in two passes: first every part in its fewest names, in order, as long as each fits (so
  // that the fighting is not crowded out by a long list of towns); then each told part, in order, grown back to as
  // many of its names as the room left allows. Room is kept for the line that says something was left out.
  const LEFT_OUT = "(More of the period's war than there is room for is not told here: what is told comes first.)";
  const sizeOf = (made) => made.reduce((sum, line) => sum + line.length + 1, 0);
  let used = sizeOf(lines) + LEFT_OUT.length + 1;
  let short = false;
  const told = parts.map((part) => {
    const made = part.lines(1);
    const size = sizeOf(made);
    if (used + size > most) {
      short = true;
      return null;
    }
    used += size;
    return { part, made, size, full: Math.max(1, Math.min(part.start ?? NAMES, part.count)) };
  });
  for (const entry of told) {
    if (!entry || entry.full <= 1) continue;
    let names = entry.full;
    while (names > 1) {
      const made = entry.part.lines(names);
      const size = sizeOf(made);
      if (used - entry.size + size <= most) {
        used += size - entry.size;
        entry.made = made;
        entry.size = size;
        break;
      }
      names = Math.floor(names / 2);
    }
    if (names < entry.full) short = true;
  }
  for (const entry of told) if (entry) lines.push(...entry.made);
  if (short) lines.push(LEFT_OUT);
  return lines.join("\n");
};
