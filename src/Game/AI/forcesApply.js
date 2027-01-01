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
//   treeWorldForces     a save's forces from before the ground tree, its ground
//                       read into the tree once (forces/ground.js)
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

import { postedIndustry } from "../../runtime/industry.js";
import { logDebugEvent } from "../../runtime/debugLog.js";
import { isConstrainedDevice } from "../../runtime/deviceProfile.js";
import { diffGameDays } from "../../runtime/gameDates.js";
import { normalizeDifficulty } from "../../runtime/difficulty.js";
import { isActiveFeatureEnabled } from "../../runtime/gameFeatures.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { advisedForces } from "./advisorAutopilot.js";
import { waterTypeIds } from "../../runtime/regionTypes.js";
import { seaMarksOf, warSettingsOf } from "../../runtime/warSettings.js";
import { DAY_MS } from "../../runtime/continuousClock.js";
import { createWorkerRest } from "../../runtime/workerRest.js";
import { berthFleets, placedLandOf } from "../../runtime/forces/begin.js";
import { buildAtlas } from "../../runtime/forces/atlas.js";
import { seatForces } from "../../runtime/forces/separation.js";
import { createGround } from "../../runtime/forces/ground.js";
import { readyForcesCore } from "../../runtime/forces/core/forcesCoreReady.js";
import { holdersOf } from "../../runtime/forces/parties.js";
import { readGround } from "../../runtime/forces/report.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { readOperations } from "../../runtime/forces/operations.js";
import { scenarioFrontsOnForces } from "../../runtime/forces/scenarioFronts.js";
import { normalizeScenarioFronts } from "../../runtime/fronts/scenarioFronts.js";
import { readFrontMap, warStagesOf } from "./frontApply.js";
import { boardsOf } from "./frontPlans.js";
import { airOn, airTransportOn, forcesAllowed, forcesOn, naviesOn, onOldBattlefields } from "./frontsGate.js";
import { engineRegionsOf } from "./frontTurn.js";
import { foretoldNotDone, forcesOnEvents, forcesSpan, stripForcesOps } from "./forcesTurn.js";
import {
  FORCES_BLOCK_MAX,
  SEA_SHUT_COVERED,
  applyTurn,
  beginWith,
  forcesDifficultyRule,
  forcesLiveBlock,
  forecastTurn,
  hashOf,
  landShortagesOf,
  rehearseTurn,
  seaOpenOf,
  settingFrom,
  shortageEdgeOf,
} from "./forcesTurnCore.js";

export { forcesAllowed, forcesOn, onOldBattlefields };
// (What the [Forces] block and the run's setting are made by, fought where the war is: forcesTurnCore.js.)
export { FORCES_BLOCK_MAX, SEA_SHUT_COVERED, forcesDifficultyRule, forcesLiveBlock, landShortagesOf, seaOpenOf, shortageEdgeOf };

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();

// A map as the engine reads it is the map and the designer's word on its waters (runtime/warSettings.js seaMarksOf, and
// the region types that are water): a scenario that marks a lake no water is another map to the engine. The one key of
// it everywhere: the page's atlases, the maps the worker has been sent and the worker's own (and so its theatres'
// cores), and what a forecast is matched to its applied run by (forcesTurnCore.js nonWorldOf `mapKey`). The worker's
// were the map's own key alone: the water changed in a sitting (the Workshop), the page made its map again, but the
// worker "had" it, was never sent it, and fought the war on the old water, the forecast matched to it all the same.
export const forcesMapKeyOf = (front, world) => {
  const marks = seaMarksOf(world);
  const water = [...waterTypeIds(list(world?.regionTypes))].sort();
  return `${clean(front?.map?.key)}${marks.length > 0 || water.length > 0 ? `|sea:${hashOf(JSON.stringify([marks, water]))}` : ""}`;
};
const mapKeyOf = forcesMapKeyOf;

// The atlases of the maps played this session, by the map's own key.
const ATLASES_KEPT = 2;
const atlases = new Map();
const atlasOf = async (front, world, loadRegions) => {
  const key = mapKeyOf(front, world);
  if (atlases.has(key)) return atlases.get(key);
  const shapes = typeof loadRegions === "function" ? await loadRegions() : null;
  if (!shapes) return null;
  const regions = engineRegionsOf(shapes, { nameOf: (id) => front.names.get(id) });
  const options = { water: waterTypeIds(list(world?.regionTypes)), map: front.map, seaMarks: seaMarksOf(world) };
  const atlas = buildAtlas(regions, options);
  // (What it was built from: the weather reads its regions, and the worker is sent them.)
  atlas.madeFrom = { key, regions, options };
  atlases.set(key, atlas);
  while (atlases.size > ATLASES_KEPT) atlases.delete(atlases.keys().next().value);
  return atlas;
};

// Everything the engine is told of a world that is not its forces: the map,
// who holds what, the towns, each country's figures, who plays what, and
// whether its wars have navies and aircraft (forcesTurnCore.js settingFrom).
// The war room and the map read the same (forcesSetting), so what they show is
// what the engine fights on.
const settingOf = async ({ world, game, campaignId, loadRegions }) => {
  const front = await readFrontMap(world, game, campaignId);
  const atlas = await atlasOf(front, world, loadRegions);
  if (!atlas) return null;
  return settingFrom({ world, game, campaignId, front, atlas, players: humanCountriesOf(game), groups: isActiveFeatureEnabled("groups"), navies: naviesOn(), air: airOn(), airTransport: airTransportOn() });
};

export const forcesSetting = settingOf;

// A world's forces as the engine first finds them, with what was done to make
// them: { forces, carried, raised }. null where the map cannot be read.
export const worldForces = async ({ world = {}, game = {}, campaignId = "", loadRegions = null } = {}) => {
  const setting = await settingOf({ world, game, campaignId, loadRegions });
  if (!setting) return null;
  return beginWith(world, setting);
};

// A new game's forces with the fronts its scenario begins with stood up on them (runtime/forces/scenarioFronts.js):
// every country's army as the game first finds it, then each front's formations on its border, dug in, under the
// orders and stances their author gave them. { forces, wars, stood }, `wars` the ledger with the fronts' wars written
// into it; null where the map cannot be read or the scenario has no fronts.
export const scenarioFrontForces = async ({ world = {}, game = {}, campaignId = "", loadRegions = null } = {}) => {
  const fronts = normalizeScenarioFronts(world?.scenarioFronts);
  if (fronts.length === 0) return null;
  const setting = await settingOf({ world, game, campaignId, loadRegions });
  if (!setting) return null;
  const began = beginWith(world, setting);
  return scenarioFrontsOnForces({
    forces: began.forces,
    fronts,
    atlas: setting.atlas,
    holderOf: setting.holderOf,
    wars: list(world?.wars),
    players: setting.players,
    date: clean(game?.gameDate || game?.startDate),
    era: setting.era,
    // (A side's member that keeps no army is given none on the line: forcesTurn.js menOfPeople. Nor is one whose army
    // the scenario's author placed: it stands only what he placed, forces/begin.js placedArmsOf.)
    menOf: setting.standingMenOf ?? setting.menOf,
    asPlaced: placedLandOf(world),
  });
};

// A world's forces from before formations were kept apart, re-seated so that nobody stands on another's place
// (forces/separation.js seatForces: round where each stood, its works kept), and marked so: done once. null where
// the map cannot be read.
export const seatedWorldForces = async ({ world = {}, game = {}, campaignId = "", loadRegions = null } = {}) => {
  const setting = await settingOf({ world, game, campaignId, loadRegions });
  if (!setting) return null;
  return seatForces(world.forces, { atlas: setting.atlas, holderOf: setting.holderOf, era: setting.era });
};

// A world's forces from before the ground tree with its ground read into the tree, once (forces/ground.js
// convertRecords: who held each place then holds it now, leaf by leaf): its tree, bases, shares and places in each
// part in place of its records. null where the map cannot be read.
// A save's forces whose fleets have not been looked over for any lying on land or in a gap of the map (state.js
// `berthed`): each such fleet moved to its owner's nearest harbour, or struck off where it has none (forces/begin.js
// berthFleets). The forces, or null where the map cannot be read.
export const berthedWorldForces = async ({ world = {}, game = {}, campaignId = "", loadRegions = null } = {}) => {
  const setting = await settingOf({ world, game, campaignId, loadRegions });
  if (!setting) return null;
  return berthFleets(world.forces, { atlas: setting.atlas, holderOf: setting.holderOf })[0];
};

export const treeWorldForces = async ({ world = {}, game = {}, campaignId = "", loadRegions = null } = {}) => {
  const setting = await settingOf({ world, game, campaignId, loadRegions });
  if (!setting) return null;
  const forces = normalizeForces(world.forces);
  const holders = holdersOf(setting.atlas, {
    controllerOf: setting.readers.controllerOf,
    sovereignOf: setting.readers.sovereignOf,
    groupOf: (id) => clean(setting.readers.groupAreas?.[id]),
    isGroup: setting.readers.isGroup,
  });
  await readyForcesCore();
  const ground = createGround(setting.atlas, holders, { clock: forces.clock, claims: forces.claims, bases: forces.bases });
  const kept = ground.write();
  const { claims: _claims, ...rest } = forces;
  return normalizeForces({ ...rest, tree: kept.tree, bases: kept.bases, shares: kept.shares, spots: ground.spots() });
};

// Who holds a place as the engine paints it, (lng, lat) => holder ("" off the map), for those that ask of a place
// rather than of a region (the chart fortified lines are held to: frontApply.js warRoomChartFor). null where no
// ground has been taken inside a region, or the map cannot be read: then a region's holder in the records is all
// there is to go by.
export const forcesGroundAt = async ({ world = {}, game = {}, campaignId = "", loadRegions = null } = {}) => {
  const painted = Object.keys(world?.forces?.tree?.regions ?? {}).length > 0 || Object.keys(world?.forces?.claims ?? {}).length > 0;
  if (!painted) return null;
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
const abortError = () => new DOMException("Timeline jump cancelled.", "AbortError");

// ---- the worker the war is fought in --------------------------------------------------------

// "Im in a war thats generating rn and its been 3 min" (the owner, 2026-11-29): a turn's war was fought on the page,
// with the map drawing beside it, giving way to the page after every day. It is fought in a worker of its own now
// (forcesTurnWorker.js), which keeps the forecast's checkpoints for the applied run; the page is never held by it.
// Where no worker can be had the same war is fought on the page.
//
// It is not kept for the sitting: it is ended a little after its turn is done, and made again for the next
// (runtime/workerRest.js). What it has once taken for a war it gives back only by ending. While a forecast waits for
// its story it is kept longer, for its checkpoints; ended all the same, the applied run fights the war whole.
const REST_MS = 30 * 1000;
const REST_WAITING_MS = 10 * 60 * 1000;
// At normal speed the next military day starts after a minute. Keep the
// map through that boundary, still releasing it on idle or memory pressure.
const CLOCK_REST_MS = DAY_MS[1] + REST_MS;
let turnWorker = null;
let workerBroken = false;
let workerRuns = 0;
const workerPending = new Map();
const mapsInWorker = new Set();

const giveUpWorker = (reason) => {
  workerBroken = true;
  for (const run of workerPending.values()) {
    run.off();
    run.reject(Object.assign(new Error(reason), { lost: true }));
  }
  workerPending.clear();
  mapsInWorker.clear();
  try {
    turnWorker?.terminate();
  } catch {
    // (gone already)
  }
  turnWorker = null;
};

// (Nothing is under way when it is let go: what was called off is not waited for.)
const workerRest = createWorkerRest({
  letGo: () => {
    mapsInWorker.clear();
    try {
      turnWorker?.terminate();
    } catch {
      // (gone already)
    }
    turnWorker = null;
    forecastWaits = false;
  },
});
// Whether the worker keeps a forecast's checkpoints for a turn not yet applied.
let forecastWaits = false;

const workerOf = () => {
  if (turnWorker || workerBroken || typeof Worker === "undefined") return turnWorker;
  try {
    turnWorker = new Worker(new URL("./forcesTurnWorker.js", import.meta.url), { type: "module", name: "openhistoria-forces-war" });
  } catch (error) {
    workerBroken = true;
    console.warn("[forces] the land war's worker could not be made; the war is fought on the page.", error);
    return null;
  }
  turnWorker.onmessage = (event) => {
    const message = event?.data ?? {};
    const run = workerPending.get(message.id);
    if (!run) return;
    if (message.kind === "day") {
      try {
        run.onDay?.(message.day, message.days);
      } catch {
        // (A listener that throws costs the war nothing.)
      }
      return;
    }
    workerPending.delete(message.id);
    run.off();
    if (message.kind === "done") run.resolve(message.value);
    else if (message.aborted) run.reject(abortError());
    else if (message.map) run.reject(Object.assign(new Error("the map was not in the worker"), { map: true }));
    else run.reject(new Error(String(message.error ?? "the land war's worker failed")));
  };
  // (A worker that dies (out of memory, most likely: a long war on a big map) takes only itself: the page and the game
  // stay, and the war is given up for this turn, as any war the engine could not fight. The next turn makes another.)
  turnWorker.onerror = (event) => {
    event?.preventDefault?.();
    const reason = String(event?.message || "the land war's worker failed");
    giveUpWorker(reason);
    workerBroken = false;
  };
  return turnWorker;
};

// What of the map record the engine's map measures by (runtime/forces/globe.js measureOf), as data a worker can be
// sent: a worker's map measured otherwise than the page's would be another map.
const measureFieldsOf = (map) => (map && typeof map === "object" ? { flat: map.flat === true, scale: map.scale, factor: map.factor, metric: map.metric ?? null } : null);

// What the engine's map of a game's map is built from: its regions, named, and the water (atlasOf builds the page's
// own from the same).
const mapMadeOf = async (front, world, loadRegions) => {
  const key = mapKeyOf(front, world);
  const known = atlases.get(key)?.madeFrom;
  if (known) return known;
  const shapes = typeof loadRegions === "function" ? await loadRegions() : null;
  if (!shapes) return null;
  return { key, regions: engineRegionsOf(shapes, { nameOf: (id) => front.names.get(id) }), options: { water: waterTypeIds(list(world?.regionTypes)), map: front.map, seaMarks: seaMarksOf(world) } };
};

// A turn's war sent to the worker: what forcesTurnCore.js gives for `args`, the map sent first where the worker has
// not had it. { value }, { none: true } where the map could not be read, or null where there is no worker. Rejects
// with an AbortError once `signal` is aborted, and with an error marked `lost` where the worker died with it.
const fightAway = async (kind, args, how) => {
  if (!workerOf()) return null;
  workerRest.begin();
  try {
    // (A forecast lets the last one's checkpoints go as it begins, an applied run as it ends: forcesTurnCore.js.)
    if (kind !== "rehearse" && kind !== "clock") forecastWaits = false;
    const away = await fightInWorker(kind, args, how);
    if (kind === "forecast") forecastWaits = Boolean(away?.value);
    return away;
  } finally {
    workerRest.end(forecastWaits ? REST_WAITING_MS : kind === "clock" ? CLOCK_REST_MS : REST_MS);
  }
};
const fightInWorker = async (kind, args, { front, world, loadRegions, signal = null, onDay = null }) => {
  const target = workerOf();
  const key = mapKeyOf(front, world);
  const send = async () => {
    if (!mapsInWorker.has(key)) {
      const made = await mapMadeOf(front, world, loadRegions);
      if (!made) return { none: true };
      target.postMessage({ kind: "map", key, regions: made.regions, options: { water: made.options.water, map: measureFieldsOf(made.options.map), seaMarks: made.options.seaMarks ?? null } });
      mapsInWorker.add(key);
    }
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      workerRuns += 1;
      const id = workerRuns;
      const onAbort = () => {
        if (!workerPending.has(id)) return;
        workerPending.delete(id);
        target.postMessage({ kind: "abort", id });
        reject(abortError());
      };
      const off = () => signal?.removeEventListener?.("abort", onAbort);
      workerPending.set(id, { resolve: (value) => resolve({ value }), reject, onDay, off });
      signal?.addEventListener?.("abort", onAbort, { once: true });
      try {
        target.postMessage({ kind, id, key, args });
      } catch (error) {
        workerPending.delete(id);
        off();
        reject(Object.assign(error instanceof Error ? error : new Error(String(error)), { unsent: true }));
      }
    });
  };
  try {
    return await send();
  } catch (error) {
    // (A worker made again has no map yet: it is sent, and the war again, once.)
    if (error?.map) {
      mapsInWorker.delete(key);
      return send();
    }
    throw error;
  }
};

// The map as the page reads it, as much of it as a turn's war needs (sent to the worker as data): who holds each
// region in the map's own records, and the towns.
const frontOf = (front) => ({ baseOwners: front.baseOwners, map: { key: front.map?.key ?? "", cities: list(front.map?.cities) } });

// What the page knows of a game that the war reads and a worker cannot ask, as data (forcesTurnCore.js extrasOf,
// settingFrom): whether the game has espionage (its agents), every Board's operations under way that move troops
// (runtime/forces/operations.js readOperations of frontPlans.js boardsOf), and whether its wars have navies and
// aircraft, and whether it carries troops by air (the Wars feature: frontsGate.js).
const pageReadingsOf = (world, game) => ({
  espionage: isActiveFeatureEnabled("espionage"),
  operations: readOperations(boardsOf(world, game)),
  navies: naviesOn(),
  air: airOn(),
  airTransport: airTransportOn(),
});

// A turn's war fought where it can be: in the worker, else on the page with the page's own map (`doing`, the
// core's function of that kind: forcesTurnCore.js). `pageToo` false: in the worker or not at all (NOT_FOUGHT), for a
// war fought ahead while the player reads (forcesPrethink.js), which never holds the page.
const NOT_FOUGHT = Symbol("not fought");
const fightSomewhere = async (kind, doing, args, { world, game, campaignId, loadRegions, signal, onDay, pageToo = true }) => {
  const front = await readFrontMap(world, game, campaignId);
  const shared = { ...pageReadingsOf(world, game), ...args, front: frontOf(front), mapKey: mapKeyOf(front, world), players: humanCountriesOf(game), groups: isActiveFeatureEnabled("groups"), lean: isConstrainedDevice() };
  if (!workerBroken && typeof Worker !== "undefined") {
    try {
      const away = await fightAway(kind, shared, { front, world, loadRegions, signal, onDay });
      if (away?.none) return null;
      if (away) return away.value;
    } catch (error) {
      // (Called off, or the worker died with this war in it: given up for this turn, the page and the game kept. A
      // war that failed there would fail here too.)
      if (!error?.unsent) throw error;
      console.warn("[forces] the war could not be sent to its worker; it is fought on the page.", error);
    }
  }
  if (!pageToo) return NOT_FOUGHT;
  const atlas = await atlasOf(front, world, loadRegions);
  if (!atlas) return null;
  return doing({ ...shared, atlas, pause: pauseFor(signal), onDay });
};

// The clock may run behind an open map. It must never fall back to fighting
// a day synchronously in the renderer when a worker is unavailable.
export const runClockInWorker = async ({ world, game, campaignId, loadRegions, signal }) => {
  const fought = await fightSomewhere("clock", null, { world, game, campaignId },
    { world, game, campaignId, loadRegions, signal, pageToo: false });
  if (!fought || fought === NOT_FOUGHT) throw new Error("The military clock requires a worker and a readable map.");
  return fought;
};

export const releaseClockWorker = () => turnWorker?.postMessage({ kind: "releaseClock" });

// The last periods fought ahead of their story, kept while the same turn is
// being asked for: a request that is retried finds its period fought.
const FORESEEN_KEPT = 2;
const foreseen = new Map();

// The period a turn is ABOUT to cover, fought under the orders that stand.
// Nothing is written. Returns { fromDate, toDate, days, result, news, block, reading } or
// null (the engine is off, there is no whole day to run, or the map could not be read).
//   onDay     (day, days) => void, as each day of it is fought: for the player to see it going on
//   pageToo   false: fought in the land war's worker or not at all (the war fought ahead while the player reads:
//             forcesPrethink.js), so that its checkpoints are where the applied run goes on from them
export const forecastTurnForces = async ({ world = {}, game = {}, campaignId = "", toDate = "", requestedDays = 0, loadRegions = null, signal = null, onDay = null, pageToo = true } = {}) => {
  if (!forcesOn(world)) return null;
  const fromDate = clean(game?.gameDate);
  const target = clean(toDate) || fromDate;
  const round = (Number(game?.round) || 1) + 1;
  const readings = pageReadingsOf(world, game);
  // (With what the war at sea and in the air reads: the blockades the world records, the seas it names, the old list
  // of units carried over once and its air units (wings from now: runtime/forces/airForces.js), and whether the wars have navies and aircraft;
  // and the weather and the ground's going: the climate zones and the water that freezes, and the region types.)
  const key = [clean(campaignId), round, fromDate, target, Number(requestedDays) || 0, hashOf(JSON.stringify([world?.forces ?? null, world?.modernDayTrade ?? null, world?.modernDayFinance ?? null, world?.wars ?? null, world?.regionOwnershipOverrides ?? null, world?.groupAreas ?? null, world?.fortifications ?? null, readings.espionage ? list(world?.spies).map((spy) => [spy?.owner, spy?.target, spy?.status]) : [], clean(game?.difficulty), advisedForces(game, humanCountriesOf(game)), readings.operations, world?.blockades ?? null, world?.seas ?? null, world?.formerUnits ?? null, readings.air ? world?.units ?? null : null, readings.navies, readings.air, readings.airTransport, warSettingsOf(world).mechanics.weather === true ? [world?.climateZones ?? null, world?.freezingRegions ?? null] : null, world?.regionTypes ?? null]))].join("|");
  if (foreseen.has(key)) return foreseen.get(key);
  try {
    const startedAt = Date.now();
    const value = await fightSomewhere("forecast", forecastTurn, { ...readings, world, game, campaignId, toDate: target, requestedDays, player: clean(game?.country), posts: isActiveFeatureEnabled("socialMedia") }, { world, game, campaignId, loadRegions, signal, onDay, pageToo });
    if (value === NOT_FOUGHT) return null;
    foreseen.set(key, value);
    while (foreseen.size > FORESEEN_KEPT) foreseen.delete(foreseen.keys().next().value);
    if (value) {
      // (And for some of its days, for a skip asked a segment at a time: forcesForecastBetween. Made again from what
      // the forecast read of the map, as data, wherever it was fought.)
      const players = humanCountriesOf(game);
      const difficulty = normalizeDifficulty(game?.difficulty);
      const posts = isActiveFeatureEnabled("socialMedia");
      blockMakers.set(value, (window) => forcesLiveBlock(value, { world, reading: value.reading ?? null, player: clean(game?.country), players, posts, difficulty, window }));
      const told = `the period's land war worked out before its story: ${value.days} days, ${value.result.flips.length} regions changed hands, ${value.result.battles.length} fights (${Date.now() - startedAt} ms).`;
      console.info(`[OH forces] ${told}`);
      logDebugEvent("turn", `Forces: ${told}`, { flips: value.result.flips.length, formations: value.result.forces.formations.length, ms: Date.now() - startedAt }, { verbose: true });
    }
    return value;
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    console.warn("[forces] the period could not be fought before its story; the turn is asked for without it.", error);
    logDebugEvent("turn", "Forces: the period could not be fought before its story.", String(error?.message ?? error), { problem: true });
    return null;
  }
};

// The war room's rehearsal: the days ahead as they go under the orders that
// stand, for as many days as asked. The very run a skip of that length makes.
export const rehearseForces = async ({ world = {}, game = {}, campaignId = "", days = 30, loadRegions = null, signal = null } = {}) => {
  if (!forcesOn(world)) return null;
  return fightSomewhere("rehearse", rehearseTurn, { world, game, campaignId, days }, { world, game, campaignId, loadRegions, signal, onDay: null });
};

// Who gave each of the players' orders the turn's events resolve (their impacts.actionIds), as data a worker can be
// sent: { [order id]: country }, asked of `orderOwners` here. null where it is not given or nobody gave any.
const ownersTable = (events, orderOwners) => {
  if (typeof orderOwners !== "function") return null;
  const table = {};
  for (const event of list(events)) {
    for (const raw of list(event?.impacts?.actionIds)) {
      const id = clean(raw);
      if (!id || Object.hasOwn(table, id)) continue;
      const owner = clean(orderOwners(id));
      if (owner) table[id] = owner;
    }
  }
  return Object.keys(table).length > 0 ? table : null;
};

// A turn being applied: the period fought with what its story and its war
// ledger did put on their days, and the changes of hands put on its events. The
// forecast of the same turn is gone on with where it was the same war
// (forcesTurnCore.js applyTurn): up to the first day the story changes anything,
// nothing is fought again.
//   events       the turn's events as the rest of the turn's war left them (frontApply.js applyTurnFronts)
//   warUpdates   the turn's war ledger, a record at a time: the wars as it leaves them are what the run fights by
//   onDay        (day, days) => void, as each day is fought
//   foretold     what the story was told would change hands (forcesTurn.js foretoldOf): where it did not, and an event
//                names the place, the record is set right (foretoldNotDone)
//   orderOwners  (id) => who gave the player's order of that id: an event resolving it carries that player's command of
//                its own troops (forcesTurn.js forcesMoments). Asked here, on the page, of every order the turn's events
//                resolve, and sent with the war as data (ownersTable)
// Returns { events, forces, fortifications, manpower, flips, battles, losses, incidents, seas, air, days, resumedFrom,
// fought }
// or null (the engine is off, or could not be run: the turn goes on without it and the forces stand).
export const applyTurnForces = async ({ baseGame = {}, baseWorld = {}, campaignId = "", events = [], warUpdates = [], postures = [], loadRegions = null, nextGame = {}, requestedDays = 0, signal = null, onDay = null, foretold = null, orderOwners = null } = {}) => {
  if (!forcesOn(baseWorld)) return null;
  const fromDate = clean(baseGame?.gameDate);
  const toDate = clean(nextGame?.gameDate) || fromDate;
  const round = Number(nextGame?.round) || (Number(baseGame?.round) || 1) + 1;
  const told = stripForcesOps(events);
  const warsAfter = list(warUpdates).length > 0 ? list(warStagesOf({ wars: baseWorld?.wars, updates: warUpdates, events: told, stopDate: toDate, round })).at(-1) ?? null : null;
  try {
    const startedAt = Date.now();
    const fought = await fightSomewhere("apply", applyTurn, { world: baseWorld, game: baseGame, campaignId, toDate, requestedDays, round, events: told, warsAfter, postures, orderOwners: ownersTable(told, orderOwners) }, { world: baseWorld, game: baseGame, campaignId, loadRegions, signal, onDay });
    if (!fought) return null;
    const { result, players } = fought;
    const span = forcesSpan({ fromDate, toDate, requestedDays, events: told });
    const wars = list(warsAfter ?? baseWorld?.wars);
    const warOf = (from, to) => wars.find((war) => clean(war?.status) !== "ended" && [[war.sideA, war.sideB], [war.sideB, war.sideA]].some(([one, other]) => list(one).some((name) => fold(name) === fold(from)) && list(other).some((name) => fold(name) === fold(to))))?.id ?? "";
    // (With the period's incursions: one no event of the story tells is reported by the engine, forcesTurn.js.)
    const attached = forcesOnEvents(told, result.flips, { dayOf: span.dayOf, players, warOf, captures: result.captures, incursions: result.incursions, wars });
    // Told equals happened: what the story told falling and the war did not bring about, set right in the record.
    const righted = foretoldNotDone(foretold, result, told, { date: span.dateOf(Math.max(0, result.days - 1)), players, warOf });
    if (righted.length > 0) {
      attached.events.push(...righted);
      logDebugEvent("turn", `Forces: ${righted.length} place(s) the story told changing hands did not; set right by the engine.`, righted.map((event) => event.title), { verbose: true });
    }
    const again = fought.resumedFrom === null ? "fought whole" : fought.days === 0 ? "the forecast's own war, no day fought again" : `gone on with from the forecast's day ${fought.resumedFrom}, ${fought.days} days fought`;
    const line = `${result.forces.formations.length} formations under arms; ${result.flips.length} regions changed hands and ${result.battles.length} fights were fought over ${result.days} days; ${again} (${Date.now() - startedAt} ms).`;
    console.info(`[OH forces] ${line}`);
    logDebugEvent("turn", `Forces: ${line}`, { flips: result.flips.length, reports: attached.reports.length, incidents: result.incidents.length, resumedFrom: fought.resumedFrom, fought: fought.days, ms: Date.now() - startedAt }, { verbose: true });
    // (What the sea and air did rides in result.forces: its fleets, wings, minefields and the paths of their fire.)
    return { ...result, ...(warsAfter && { warsAfter }), events: attached.events, resumedFrom: fought.resumedFrom, fought: fought.days };
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    console.warn("[forces] the forces engine could not be run for this turn; the turn goes on without it and the armies stand as they were.", error);
    logDebugEvent("turn", "Forces: the engine could not be run for this turn; the armies stand as they were.", String(error?.message ?? error), { problem: true });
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
// what the old engine and the old list of units kept of the same armies and
// fleets let go (its battlefields, and the land units and fleets carried over,
// which are formations and fleets now: gameState.js formerUnits), and the forces
// its scenario's author placed, which are the engine's own now (startingForces).
export const withTurnForces = (world, turnForces) => {
  if (!turnForces?.forces) return world;
  return {
    ...postedIndustry(world, turnForces.production),
    forces: turnForces.forces,
    fortifications: turnForces.fortifications ?? world.fortifications,
    battlefields: [],
    formerUnits: [],
    startingForces: null,
    // (An old save's air units, carried over as wings of the forces once their countries have air forces: the wings
    // are the war's now. runtime/forces/airForces.js)
    ...(list(turnForces.forces.wings).length > 0 && list(world.units).some((unit) => unit?.type === "air") ? { units: list(world.units).filter((unit) => unit?.type !== "air") } : {}),
  };
};

// The forecast of a period for some of its days: a skip asked a segment at a time is told, in each, only what its own
// days hold, the [Forces] block made again for them (forcesLiveBlock `window`, from what the forecast read of the map:
// forcesTurnCore.js readingOf) and the players' news of them (forcesNews.js), not the whole period's in every segment.
// The forecast as it was where it cannot be made again.
const blockMakers = new WeakMap();
export const forcesForecastBetween = (forecast, from, to, { last = false } = {}) => {
  if (!forecast?.result) return forecast;
  const first = clean(from) === clean(forecast.fromDate);
  const window = { from: clean(from), to: clean(to), first, last };
  const make = blockMakers.get(forecast);
  const news = list(forecast.news).filter((item) => {
    const after = diffGameDays(window.from, clean(item?.date));
    const before = diffGameDays(clean(item?.date), window.to);
    if (after === null || before === null) return first;
    return after >= 0 && (last ? before >= 0 : before > 0);
  });
  return { ...forecast, news, block: make ? make(window) : forecast.block };
};
