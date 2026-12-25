/*! Open Historia — which games earn achievements © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Two rulings of the owner (2026-12-01):
//
//   "Cheats mean no achievements." The first time a game's world is changed by
//   the cheats (the Cheats panel and every tool in it, the Game Master console
//   among them, or the game editor moving the player's country or the date),
//   the game is marked for good, and from then on evaluates nothing and
//   unlocks nothing. What it unlocked before stays unlocked.
//
//   "Multiplayer has no achievements at all." A shared game never loads or runs
//   an achievement program: nothing unlocks there and no progress is kept.
//
// The mark is kept twice in the game's save: in its world (world.achievementsVoid,
// written in the cheat's own queue) and in its achievements file (storage/
// achievements.json, `void`), which no restore point holds, so undoing a turn
// cannot take it back. It is set through one door (cheatMark.js
// markAchievementsVoid). A save that was changed outside the simulation before
// achievements existed says so in its own records (world.gmChanges, gmAudit,
// simulationReminders: every one of them written only by the cheats), and is
// marked the first time it is opened.
//
// A third ruling (the owner, 2026-12-03): "A mod that can change the world
// makes the game ineligible for global achievements permanently, through the
// same door as cheats, with a reason saying which mod ... A scenario's own
// achievements still count." That mark is kept beside the cheats' (world.
// globalAchievementsVoid, and `globalVoid` in the achievements file), set
// through the same door (cheatMark.js markAchievementsVoid("mod", { mod })),
// and ends the game's OWN achievements only: the scenario's go on.
// The ruling is decided where it is known, not only where it is written: a
// game whose own records name a world-changing mod (game.mods, game.
// scenarioMods: each record says so, `blocksGlobal`), or whose scenario
// carries one (world.scenarioMods), is such a game from its first reading,
// whether or not the mods' runtime has written the mark yet. The written mark
// stays the permanent record.
//
// Pure, and loads in plain Node.

import { scenarioModsChangeWorld } from "../language/scenarioMods.js";

export const VOID_FIELD = "achievementsVoid";
export const GLOBAL_VOID_FIELD = "globalAchievementsVoid";
// Why a game no longer earns achievements.
export const VOID_REASONS = Object.freeze(["cheats", "game-editor", "earlier-cheats", "mod"]);

const list = (value) => (Array.isArray(value) ? value : []);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

export const voidMark = ({ by = "cheats", round = 0, date = "", at = "", mod = "" } = {}) => ({
  by: VOID_REASONS.includes(by) ? by : "cheats",
  round: Math.max(0, Math.trunc(Number(round) || 0)),
  date: clean(date),
  at: clean(at),
  // Which mod changed the world (a "mod" mark only).
  ...(by === "mod" && clean(mod) ? { mod: clean(mod).slice(0, 120) } : {}),
});

const readMark = (value) => (isRecord(value) ? voidMark(value) : null);

// The world with the mark, or the world as it is when it already has one.
export const withVoidMark = (world, mark) => {
  const base = isRecord(world) ? world : {};
  return isRecord(base[VOID_FIELD]) ? base : { ...base, [VOID_FIELD]: voidMark(mark) };
};

// What an older save's own records say: it was changed outside the simulation.
export const earlierCheatMark = (world) => {
  if (!isRecord(world)) return null;
  const changes = list(world.gmChanges);
  if (changes.length === 0 && list(world.gmAudit).length === 0 && list(world.simulationReminders).length === 0) return null;
  const first = changes[changes.length - 1] ?? {};
  return voidMark({ by: "earlier-cheats", round: first.round, date: first.date, at: first.at });
};

// The mark a game carries, from its achievements file, its world, or its own
// records of changes made outside the simulation; null for a game that earns
// achievements.
export const voidMarkOf = ({ world = null, state = null } = {}) =>
  readMark(state?.void) ?? readMark(world?.[VOID_FIELD]) ?? earlierCheatMark(world);

// The world with a mod's mark on the game's own achievements, or the world as
// it is when it already has one.
export const withGlobalVoidMark = (world, mark) => {
  const base = isRecord(world) ? world : {};
  return isRecord(base[GLOBAL_VOID_FIELD]) ? base : { ...base, [GLOBAL_VOID_FIELD]: voidMark({ ...mark, by: "mod" }) };
};

// The scenario's own mods that change the world, by the record its world
// carries (read once per record: each reading checks every picture they hold).
const scenarioChangers = new WeakMap();
const scenarioChangersOf = (raw) => {
  if (!isRecord(raw)) return [];
  if (!scenarioChangers.has(raw)) scenarioChangers.set(raw, scenarioModsChangeWorld(raw).map((mod) => clean(mod.name)));
  return scenarioChangers.get(raw);
};

// The mark of a game that runs a world-changing mod, from what the game
// itself says of its mods; null when it runs none. `scenario`: read the
// scenario's own mods from the world too (a game's first reading, before the
// game has recorded them; every later one reads the records, which cost nothing).
export const modMarkOfGame = ({ game = null, world = null, scenario = false } = {}) => {
  const recorded = [...list(game?.scenarioMods), ...list(game?.mods)]
    .filter((record) => isRecord(record) && record.blocksGlobal === true)
    .map((record) => clean(record.name) || clean(record.id));
  const names = [...new Set([...(scenario ? scenarioChangersOf(world?.scenarioMods) : []), ...recorded].filter(Boolean))];
  if (!names.length) return null;
  return voidMark({ by: "mod", mod: names.join(", "), round: game?.round, date: game?.gameDate });
};

// The mod's mark a game carries (it earns its scenario's achievements, not the
// game's own), or null: the written mark, else what the game's own mods say.
export const globalVoidMarkOf = ({ world = null, state = null, game = null, scenario = false } = {}) =>
  readMark(state?.globalVoid) ?? readMark(world?.[GLOBAL_VOID_FIELD]) ?? modMarkOfGame({ game, world, scenario });

// Whether a save is, or was, a shared game: its host listed other people's
// countries, or it holds what only a shared game writes (multiplayer/host:
// seatBoards, seatsHeld). `live`: this page is in a shared game now.
export const isSharedGameSave = ({ game = null, world = null, live = false } = {}) => {
  if (live) return true;
  const own = clean(game?.country).toLowerCase();
  if (list(game?.humanCountries).some((name) => clean(name) && clean(name).toLowerCase() !== own)) return true;
  return isRecord(world) && (Object.prototype.hasOwnProperty.call(world, "seatBoards") || Object.prototype.hasOwnProperty.call(world, "seatsHeld"));
};

// Whether a game evaluates achievements at all, and if not, why:
// { eligible: true } | { eligible: false, reason: "shared" | "void", mark? }.
export const achievementEligibility = ({ game = null, world = null, state = null, liveShared = false } = {}) => {
  if (isSharedGameSave({ game, world, live: liveShared })) return { eligible: false, reason: "shared" };
  const mark = voidMarkOf({ world, state });
  return mark ? { eligible: false, reason: "void", mark } : { eligible: true };
};
