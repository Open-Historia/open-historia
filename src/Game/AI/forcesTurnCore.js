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
// One war a skip: the forecast is checkpointed every few mornings
// (runtime/forces/run.js checkpoint) and kept. The applied run of the same
// turn, of the same world, goes on from the last checkpoint before the first
// day the story changes anything the engine reads (forcesTurn.js resumeDayOf),
// and where it changes nothing the forecast's war is the applied war, to the
// last day. Its result is the very result of fighting the applied war whole.
//
// What "the same world" is: everything the run read of it, as it read it. The
// world the forecast is fought on is watched (watchedWorld): the fields it
// read, and the whole of each, are its print, and the applied run's world must
// have the very same in each.

import { normalizeTerrainAreas } from "../../runtime/warGeography.js";
import { terrainAreasOf } from "../../runtime/worldGeographyDefaults.js";
import { isBoundToDefend } from "../../runtime/alliances.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { eraSettingOf, warSettingsOf } from "../../runtime/warSettings.js";
import { mixOf, readMilitary } from "../../runtime/fronts/military.js";
import { beginForces } from "../../runtime/forces/begin.js";
import { formationPhrase } from "../../runtime/forces/formationNames.js";
import { bodyReport, bodyText, holdingsOf, holdingsText, readGround } from "../../runtime/forces/report.js";
import { frontWorldReaders } from "./frontTurn.js";
import { forcesPlanOf, forcesSpan, groundFidelityOf, menOfPeople, resumeDayOf, runTurnForces } from "./forcesTurn.js";
import { forcesNewsBlock, playerForcesNews } from "./forcesNews.js";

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

// The town a country's sheet of statistics names as its capital, by the country's name: "" where it names none.
const capitalsOf = (world) => {
  const named = new Map();
  for (const [name, sheet] of Object.entries(world?.countryStats && typeof world.countryStats === "object" ? world.countryStats : {})) {
    const capital = clean(sheet?.capital);
    if (capital) named.set(fold(name), capital);
  }
  return (owner) => named.get(fold(owner)) ?? "";
};

// Everything the engine is told of a world that is not its forces: the map, who holds what, the towns, each
// country's figures, who plays what. The war room and the map read the same (forcesApply.js forcesSetting), so what
// they show is what the engine fights on.
//   front     the map as the page reads it ({ baseOwners, map: { cities } }: frontApply.js readFrontMap)
//   atlas     the engine's map of it (runtime/forces/atlas.js)
//   players   the countries people play (runtime/humanPolities.js humanCountriesOf)
//   groups    whether the groups feature is on
export const settingFrom = ({ world = {}, game = {}, front, atlas, players = [], groups = true }) => {
  const readers = { ...frontWorldReaders(world, { baseOwners: front.baseOwners, groups }), capitalOf: capitalsOf(world) };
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
    players: list(players),
    terrainAreas: settings.mechanics.terrain === true ? normalizeTerrainAreas(terrainAreasOf(world)).filter((area) => area.level > 0) : [],
    holderOf: (region) => clean(groupAreas[atlas.regions[region].id]) || readers.controllerOf(atlas.regions[region].id),
    weightOf: readers.strengthOf,
    weighed: readers.weighed,
    mixOf: (owner) => (military ? mixOf(readMilitary(readers.militaryOf(owner))) : null),
    // All the men its people can give under arms: its peacetime army is raised within it.
    menOf: menOfPeople(readers, { military }),
    // A country lets onto its ground the troops of one it is bound to defend, or that is bound to defend it.
    access: (owner, host) => isBoundToDefend(world, owner, host) || isBoundToDefend(world, host, owner),
  };
};

// A world's forces as the engine first finds them, on the setting read for it (forces/begin.js).
export const beginWith = (world, setting) => beginForces({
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

// How many days apart a period's run is checkpointed: so that a season's war keeps a handful (each a copy of the
// whole war as it stood: some 40 MB of a world of 8,000 formations at war on five fronts), and the applied run is
// fought again at most so many days less one. With the last evening's, CHECKPOINTS_MOST in all.
export const CHECKPOINTS_MOST = 4;
export const checkpointEveryOf = (days) => Math.max(1, Math.ceil(Math.max(1, Number(days) || 1) / CHECKPOINTS_MOST));

// The period fought on a setting: the run (from a checkpoint, where `from` is one), its pockets drawn for the map.
//   pause     () => Promise, between days: where an abort is heard, and the page given way to
//   onDay     (day, days) => void, as each day is done
export const fightTurn = async ({ world, setting, campaignId = "", fromDate, toDate, requestedDays, round, events = [], warsAfter = null, postures = [], pause = null, pauseEvery = 1, onDay = null, pool = null }) => {
  const forces = beginWith(world, setting).forces;
  const result = await runTurnForces({
    // (What the run reads of the world beside its forces: its wars, its lines, its kinds of troops.)
    world: { forces, wars: world.wars, fortifications: world.fortifications, unitTypes: world.unitTypes },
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
    terrainAreas: setting.terrainAreas,
    pause,
    pauseEvery,
    onDay,
    drawFills: true,
    // (Kept for every turn's run: the forecast's war is the applied war where the story changes nothing.)
    recordTracks: true,
    fidelity: groundFidelityOf(forcesSpan({ fromDate, toDate, requestedDays, events }).days),
    pool,
  });
  return result;
};

// What fell for being surrounded, each pocket made one shape for the map to close in on (its fills' outlines the
// engine traced, and the regions it took whole).
const drawn = async (result, atlas) => {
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
// print of the world it was fought on. One (the last forecast made): each checkpoint is the whole war.
let kept = null;
export const forgetForecast = () => {
  kept = null;
};

const nonWorldOf = ({ campaignId, round, fromDate, setting, mapKey, groups }) => JSON.stringify([clean(campaignId), round, fromDate, setting.players, setting.era, setting.military, clean(mapKey), groups !== false]);

// The period a turn is ABOUT to cover, fought under the orders that stand, and kept for the applied run.
// { fromDate, toDate, days, result, news, block } or null where there is no whole day to run.
//   front, atlas, players, groups    as settingFrom
//   mapKey    the map's own key (frontApply.js readFrontMap)
//   player    the game's country; posts: whether Rostra's posts are written (the [Forces] block)
export const forecastTurn = async ({ world = {}, game = {}, campaignId = "", toDate = "", requestedDays = 0, front, atlas, mapKey = "", players = [], groups = true, player = "", posts = false, pause = null, onDay = null, pool = null }) => {
  const fromDate = clean(game?.gameDate);
  const target = clean(toDate) || fromDate;
  const round = (Number(game?.round) || 1) + 1;
  // (The last forecast's checkpoints let go before this one makes its own: never two wars' worth held at once.)
  kept = null;
  const watched = watchedWorld(world);
  const setting = settingFrom({ world: watched.world, game, front, atlas, players, groups });
  const plan = forcesPlanOf({ fromDate, toDate: target, requestedDays, events: [], warsBefore: world?.wars });
  const result = await runTurnForces({
    world: { forces: beginWith(watched.world, setting).forces, wars: watched.world.wars, fortifications: watched.world.fortifications, unitTypes: watched.world.unitTypes },
    atlas: setting.atlas,
    cities: setting.cities,
    readers: setting.readers,
    fromDate,
    toDate: target,
    requestedDays,
    seed: `${clean(campaignId)}|${round}|${fromDate}`,
    era: setting.era,
    players: setting.players,
    access: setting.access,
    military: setting.military,
    terrainAreas: setting.terrainAreas,
    pause,
    pauseEvery: 1,
    onDay,
    drawFills: true,
    recordTracks: true,
    fidelity: groundFidelityOf(plan.days),
    pool,
    checkpointEvery: checkpointEveryOf(plan.days),
  });
  const { checkpoints = [], ...fought } = result;
  kept = {
    nonWorld: nonWorldOf({ campaignId, round, fromDate, setting, mapKey, groups }),
    fields: new Set(watched.read),
    print: worldPrintOf(world, watched.read),
    plan,
    checkpoints,
  };
  await drawn(fought, atlas);
  if (!(fought.days > 0)) return null;
  const value = { fromDate, toDate: target, days: fought.days, result: fought };
  // What the skip's prompt is told of it, written here, where the map is. What the players' own troops did in it is
  // news the story answers (forcesNews.js): kept beside the block, for the player's focus to count.
  value.news = playerForcesNews(fought, { players: setting.players, wars: world?.wars });
  value.block = forcesLiveBlock(value, { world, atlas, cities: setting.cities, readers: setting.readers, player, players: setting.players, posts });
  return value;
};

// A turn being applied: the period fought with what its story and its war ledger put on their days, gone on with
// from the forecast where it is the same war up to a day. { result, players, resumedFrom, days } where `resumedFrom`
// is the morning it went on from (null: fought whole) and `days` the days fought here.
//   events      the turn's events, as the run is to be told them (forcesApply.js strips and converts them)
//   warsAfter   the wars as the ledger leaves them, or null
export const applyTurn = async ({ world = {}, game = {}, campaignId = "", toDate = "", requestedDays = 0, round, front, atlas, mapKey = "", players = [], groups = true, events = [], warsAfter = null, postures = [], pause = null, onDay = null, pool = null }) => {
  const fromDate = clean(game?.gameDate);
  const setting = settingFrom({ world, game, front, atlas, players, groups });
  const plan = forcesPlanOf({ fromDate, toDate, requestedDays, events, warsBefore: world?.wars, warsAfter, postures });
  // The forecast of this very turn, of this very world: gone on with from its last checkpoint before the story first
  // changes anything.
  let from = null;
  if (kept && kept.nonWorld === nonWorldOf({ campaignId, round, fromDate, setting, mapKey, groups }) && kept.print === worldPrintOf(world, kept.fields) && groundFidelityOf(kept.plan.days) === groundFidelityOf(plan.days)) {
    const upTo = resumeDayOf(kept.plan, plan);
    for (const entry of kept.checkpoints) if (entry.day <= upTo && (!from || entry.day > from.day)) from = entry;
  }
  const result = await runTurnForces({
    world: { forces: beginWith(world, setting).forces, wars: world.wars, fortifications: world.fortifications, unitTypes: world.unitTypes },
    atlas: setting.atlas,
    cities: setting.cities,
    readers: setting.readers,
    fromDate,
    toDate,
    requestedDays,
    seed: `${clean(campaignId)}|${round}|${fromDate}`,
    era: setting.era,
    players: setting.players,
    events,
    warsAfter,
    postures,
    access: setting.access,
    military: setting.military,
    terrainAreas: setting.terrainAreas,
    pause,
    pauseEvery: 1,
    onDay,
    drawFills: true,
    recordTracks: true,
    fidelity: groundFidelityOf(plan.days),
    pool,
    from: from?.checkpoint ?? null,
  });
  await drawn(result, atlas);
  return { result, players: setting.players, resumedFrom: from ? from.day : null, days: result.days - (from ? from.day : 0) };
};

// The war room's rehearsal: the days ahead under the orders that stand, nothing kept.
export const rehearseTurn = async ({ world = {}, game = {}, campaignId = "", days = 30, front, atlas, players = [], groups = true, pause = null, pool = null }) => {
  const fromDate = clean(game?.gameDate);
  const setting = settingFrom({ world, game, front, atlas, players, groups });
  const result = await fightTurn({ world, setting, campaignId, fromDate, toDate: "", requestedDays: days, round: (Number(game?.round) || 1) + 1, pause, pool });
  await drawn(result, atlas);
  return { fromDate, days: result.days, result };
};

const NAMES = 8;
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
