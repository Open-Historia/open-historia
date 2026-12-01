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
import { mixOf, readMilitary, seaWorth } from "../../runtime/fronts/military.js";
import { buildAtlas } from "../../runtime/forces/atlas.js";
import { createTrialPool, trialCoresOf } from "../../runtime/forces/trialPool.js";
import { beginForces } from "../../runtime/forces/begin.js";
import { fleetKindName } from "../../runtime/forces/fleetNames.js";
import { formationPhrase } from "../../runtime/forces/formationNames.js";
import { seatForces } from "../../runtime/forces/separation.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { bodyReport, bodyText, holdingsOf, holdingsText, readGround } from "../../runtime/forces/report.js";
import { readFrontMap, warStagesOf } from "./frontApply.js";
import { airOn, forcesAllowed, forcesOn, naviesOn, onOldBattlefields } from "./frontsGate.js";
import { resolveAirStrikes } from "../../runtime/fronts/airStrike.js";
import { airArmsForOrders } from "../../runtime/fronts/airStrikeOps.js";
import { normalizeUnitTypes } from "../../runtime/unitTypes.js";
import { seasForMap } from "./placement.js";
import { engineRegionsOf, frontWorldReaders } from "./frontTurn.js";
import { forcesOnEvents, forcesSpan, menOfPeople, runTurnForces, stripForcesOps } from "./forcesTurn.js";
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
    terrainAreas: settings.mechanics.terrain === true ? normalizeTerrainAreas(terrainAreasOf(world)).filter((area) => area.level > 0) : [],
    holderOf: (region) => clean(groupAreas[atlas.regions[region].id]) || readers.controllerOf(atlas.regions[region].id),
    weightOf: readers.strengthOf,
    weighed: readers.weighed,
    mixOf: (owner) => (military ? mixOf(readMilitary(readers.militaryOf(owner))) : null),
    // All the men its people can give under arms: its peacetime army is raised within it.
    menOf: menOfPeople(readers, { military }),
    // A country lets onto its ground the troops of one it is bound to defend, or that is bound to defend it.
    access: (owner, host) => isBoundToDefend(world, owner, host) || isBoundToDefend(world, host, owner),
    // The war at sea (the Wars feature's navies): what each country's ships are worth (0 for one with no navy), and
    // the seas the map names, for the story's orders to a sea and what a battle there is called.
    navies: naviesOn(),
    // The war in the air (the Wars feature's aircraft): the world's air wings fly over the war (forces/air.js).
    air: airOn(),
    seaWorthOf: (owner) => (military ? seaWorth(readMilitary(readers.militaryOf(owner))) : 1),
    seas: seasForMap({ regionAt: (point) => atlas.regionAt(Number(point?.[0]), Number(point?.[1])) >= 0, declared: world?.seas }),
  };
};

export const forcesSetting = settingOf;

// A world's forces as the engine first finds them, on the setting read for it (forces/begin.js).
// (A scenario fought without navies has none: what fleets a save kept are let go, with the ships in its yards.)
const beginWith = (world, setting) => {
  const began = beginForces({
    world,
    atlas: setting.atlas,
    cities: setting.cities,
    holderOf: setting.holderOf,
    weightOf: setting.weightOf,
    weighed: setting.weighed,
    mixOf: setting.mixOf,
    menOf: setting.menOf,
    era: setting.era,
    navies: setting.navies,
    seaWorthOf: setting.seaWorthOf,
  });
  if (setting.navies || (began.forces.fleets.length === 0 && began.forces.yards.length === 0)) return began;
  return { ...began, forces: normalizeForces({ ...began.forces, fleets: [], yards: [] }) };
};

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

// The war room's air strikes as they fall as the period begins (runtime/fronts/airStrike.js, flown the same, from the
// same seed, as the strikes the map shows): their bombs, for the run to drop on the formations where they fall.
const bombsOf = (world, setting, { seed, fromDate }) => {
  if (!setting.air || list(world?.airStrikeOrders).length === 0) return [];
  const flown = resolveAirStrikes({
    orders: world.airStrikeOrders,
    units: [...list(world?.units), ...airArmsForOrders(world)],
    wars: list(world?.wars),
    seed,
    era: setting.era,
    measure: setting.atlas.measure,
    militaryOf: setting.military ? setting.readers.militaryOf : null,
    markers: list(world?.markers),
    peopleOf: setting.readers.peopleOf,
    date: fromDate,
    unitTypes: normalizeUnitTypes(world?.unitTypes),
  });
  return list(flown.moments).filter((moment) => moment?.type === "airstrike").map((moment) => ({ ref: moment.ref, owner: moment.owner, lng: moment.lng, lat: moment.lat, km: moment.km, hit: moment.hit, day: Number(moment.day) || 0 }));
};

const fight = async ({ world, game, campaignId, loadRegions, signal, fromDate, toDate, requestedDays, round, events = [], warsAfter = null, postures = [], pauseEvery = 1, recordTracks = false }) => {
  const setting = await settingOf({ world, game, campaignId, loadRegions });
  if (!setting) return null;
  const began = beginWith(world, setting);
  const seed = `${clean(campaignId)}|${round}|${fromDate}`;
  const result = await runTurnForces({
    world: { ...world, forces: began.forces },
    atlas: setting.atlas,
    cities: setting.cities,
    readers: setting.readers,
    fromDate,
    toDate,
    requestedDays,
    // The same turn of the same campaign is the same run, whoever fights it and how often.
    seed,
    era: setting.era,
    players: setting.players,
    events,
    warsAfter,
    postures,
    access: setting.access,
    military: setting.military,
    terrainAreas: setting.terrainAreas,
    // (What its ships are worth carries its troops overseas where the game keeps no navies: forces/air.js shipping.)
    seaWorthOf: setting.seaWorthOf,
    navies: setting.navies,
    seas: setting.seas,
    air: setting.air,
    bombs: bombsOf(world, setting, { seed, fromDate }),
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
    const value = fought && fought.result.days > 0 ? { fromDate, toDate: target, days: fought.result.days, era: fought.setting.era, result: fought.result } : null;
    // What the skip's prompt is told of it, written now: the map is in hand here and not where the prompt is put together.
    // What the players' own troops did in it is news the story answers (forcesNews.js): kept beside the block, for the
    // player's focus to count among the player's business.
    if (value) {
      value.news = playerForcesNews(value.result, { players: fought.setting.players, wars: world?.wars });
      value.block = forcesLiveBlock(value, { world, atlas: fought.setting.atlas, cities: fought.setting.cities, readers: fought.setting.readers, player: clean(game?.country), players: fought.setting.players, posts: isActiveFeatureEnabled("socialMedia") });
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
  const told = stripForcesOps(events);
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
    // (What the air did: the world's air wings worn, gameplay.js withFrontUnits; the bombs' hits for the strikes drawn.)
    return { ...result, events: attached.events, unitChanges: list(result.air?.wings), airStrikeHits: list(result.air?.strikes) };
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    console.warn("[forces] the forces engine could not be run for this turn; the turn goes on without it and the armies stand as they were.", error);
    logDebugEvent("turn", "Forces: the engine could not be run for this turn; the armies stand as they were.", error, { problem: true });
    return null;
  }
};

// A world as the forces engine leaves it after a turn: its forces written, and
// what the old engine and the old list of units kept of the same armies and
// fleets let go (its battlefields, and the land units and fleets carried over,
// which are formations and fleets now: gameState.js formerUnits).
export const withTurnForces = (world, turnForces) => {
  if (!turnForces?.forces) return world;
  return {
    ...world,
    forces: turnForces.forces,
    fortifications: turnForces.fortifications ?? world.fortifications,
    battlefields: [],
    formerUnits: [],
  };
};

const NAMES = 8;

// What the period's fleets did at sea, for the [Forces] block (runtime/forces/naval.js): the battles, the landings,
// the troops lost at sea, the blockades, and the fleets of the countries at war as it ends. Every name a name.
const seaLines = (result, { world = {}, era = 2 } = {}) => {
  const seas = result?.seas;
  const lines = [];
  const battles = list(seas?.battles);
  if (battles.length > 0) {
    lines.push(`At sea: ${some(battles, (battle) => {
      const side = (index) => [...new Set(list(battle.fleets?.[index]).map((fleet) => fleet.owner))].join(" and ");
      const told = list(battle.fleets).flat().map((fleet) => `${fleet.name} ${fleet.before}% to ${fleet.after}%${fleet.sunk ? ", sunk" : fleet.broke ? ", broke off" : ""}`).join("; ");
      const verb = battle.winner === 0 ? `${side(0)} had the better of ${side(1)}` : battle.winner === 1 ? `${side(1)} had the better of ${side(0)}` : `${side(0)} and ${side(1)} fought with neither the better of it`;
      return `${battle.date} ${battle.place}: ${verb} (${told})`;
    })}.`);
  }
  const landings = list(seas?.log).filter((entry) => entry.k === "landing");
  if (landings.length > 0) lines.push(`Landings: ${some(landings, (entry) => `${entry.date} ${entry.owner} put ${entry.formations === 1 ? "1 formation" : `${entry.formations} formations`} ashore in ${entry.name}`)}.`);
  const convoys = list(seas?.log).filter((entry) => entry.k === "convoy");
  if (convoys.length > 0) {
    const byOwner = new Map();
    for (const entry of convoys) {
      const known = byOwner.get(entry.owner) ?? { owner: entry.owner, lost: 0, sunk: 0, place: entry.place };
      known.lost += entry.lost;
      known.sunk += entry.sunk ? 1 : 0;
      byOwner.set(entry.owner, known);
    }
    lines.push(`Troops caught at sea without an escort: ${some([...byOwner.values()], (entry) => `${entry.owner}'s, ${entry.place}${entry.sunk > 0 ? `, ${entry.sunk === 1 ? "1 formation" : `${entry.sunk} formations`} lost with their ships` : ""}`)}.`);
  }
  const blockades = list(seas?.blockades);
  if (blockades.length > 0) lines.push(`Blockades: ${some(blockades, (entry) => `${entry.country} blockaded by ${list(entry.by).join(" and ")}, about ${Math.round((Number(entry.pressure) || 0) * 100)}% of its trade by sea cut over ${entry.days} days`)}. A blockade shrinks the country's economy and starves its armies overseas of what came by sea.`);
  const fighting = new Set();
  for (const war of list(world?.wars)) {
    if (clean(war?.status) !== "active") continue;
    for (const name of [...list(war.sideA), ...list(war.sideB)]) fighting.add(fold(name));
  }
  const afloat = new Map();
  for (const fleet of list(result?.forces?.fleets)) {
    if (!fighting.has(fold(fleet.owner))) continue;
    const entry = afloat.get(fold(fleet.owner)) ?? { owner: fleet.owner, kinds: new Map() };
    entry.kinds.set(fleet.kind, (entry.kinds.get(fleet.kind) ?? 0) + 1);
    afloat.set(fold(fleet.owner), entry);
  }
  if (afloat.size > 0) lines.push(`Fleets at sea as the period ends: ${[...afloat.values()].slice(0, 24).map((entry) => `${entry.owner}: ${[...entry.kinds].map(([kind, count]) => `${count} ${count === 1 ? "fleet" : "fleets"} of ${fleetKindName(kind, era)}`).join(", ")}`).join("; ")}.`);
  return lines;
};
const some = (items, write) => {
  const shown = items.slice(0, NAMES).map(write);
  return items.length > NAMES ? `${shown.join("; ")}; and ${items.length - NAMES} more` : shown.join("; ");
};

// The [Forces] block of a time skip's prompt: the period as it was fought
// before the story was asked for, and how each war stands. "" where there is nothing to tell.
//   forecast   what forecastTurnForces returned
//   world      the world as the turn began (its wars, who holds what)
//   player     the game's country, whose army is described
//   players    the countries people play (the game's country alone when not given)
//   posts      whether the answer writes Rostra's posts (the socialMedia feature)
// It opens with what the players' own troops did, by their own orders, and what the world is to do about it
// (forcesNews.js): that is news, and the story answers it in the same period.
export const forcesLiveBlock = (forecast, { world = {}, atlas = null, cities = [], readers = null, player = "", players = null, posts = false } = {}) => {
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
  lines.push(...seaLines(result, { world, era: forecast.era }));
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
    const own = result.forces.formations.filter((formation) => fold(formation.owner) === fold(player));
    if (own.length > 0) lines.push(`${clean(player)}'s army as the period ends: ${bodyText(bodyReport(ground, own, { forces: result.forces, wars: world?.wars }))}`);
  }
  return lines.join("\n");
};
