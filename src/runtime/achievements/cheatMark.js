/*! Open Historia — the one door a cheat goes through © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Cheats mean no achievements" (the owner, 2026-12-01; eligibility.js says
// what it means). Every way a player can change a game's world outside the
// simulation reaches the mark through markAchievementsVoid:
//
//   - the Cheats panel (GameUI/cheats.jsx) takes every writer it uses from
//     markingWriters below, so each of its tools, the Game Master console, the
//     Event Editor, the Country and Region tools, the reminders and the roll
//     back of a turn all mark the game when their write lands, and a tool
//     added later marks it too without a line of its own;
//   - the game editor (GameUI/libraryBar.jsx) marks a game whose country or
//     date it changed;
//   - the achievements themselves (runtime.js) mark a save whose own records
//     say it was changed so before achievements existed.
// (The AI debug console only reads; it changes nothing.)
//
// A mod that changes the world goes through this same door, by "mod" and with
// the mod's name (language/programRuntime.js, when a game using it opens): its
// mark ends the game's OWN achievements only (eligibility.js
// GLOBAL_VOID_FIELD), and the scenario's go on.
//
// The mark goes into the world, through the canonical write queue, and into
// the game's achievements file, which no restore point holds; then the page is
// told (ACHIEVEMENTS_VOID_EVENT), and the achievements of the open game stop.

import { getLibraryState, saveGame } from "../library.js";
import { JSON_URLS } from "../assets.js";
import { mutateAchievementsState, mutateWorldState, readGameData } from "../gameState.js";
import { GLOBAL_VOID_FIELD, VOID_FIELD, voidMark, withGlobalVoidMark, withVoidMark } from "./eligibility.js";
import { ACHIEVEMENTS_GLOBAL_VOID_EVENT, ACHIEVEMENTS_SUSPEND_EVENT, ACHIEVEMENTS_VOID_EVENT } from "./events.js";

export { ACHIEVEMENTS_GLOBAL_VOID_EVENT, ACHIEVEMENTS_SUSPEND_EVENT, ACHIEVEMENTS_VOID_EVENT };

// Stops the open game's achievements at once, before a hand change of its
// world is written: the write reaches the store (and the achievements' next
// batch) before the mark that follows it can, and a batch in between would run
// the changed world. Nothing is written: if the write then fails, the game is
// only off for this session. `gameId`: the game about to be written (the game
// editor can write any game); another than the open one is left alone.
export const suspendAchievements = ({ by = "cheats", gameId = "" } = {}) => {
  if (typeof window === "undefined") return;
  if (gameId && gameId !== String(getLibraryState()?.activeGameId ?? "")) return;
  window.dispatchEvent(new CustomEvent(ACHIEVEMENTS_SUSPEND_EVENT, { detail: { by } }));
};

// The open game marked in this session, by its runtime address, so a panel
// that saves on every keystroke marks it once.
let markedUrl = "";
let globalMarkedUrl = "";

// Marks a game as no longer earning achievements. `by`: eligibility.js
// VOID_REASONS. `gameId`: a game other than the open one (the game editor can
// edit any game), marked through its library record. Never throws; resolves to
// whether a mark was written.
export const markAchievementsVoid = async (by = "cheats", { gameId = "", mod = "" } = {}) => {
  if (by === "mod") return markGlobalAchievementsVoid({ gameId, mod });
  try {
    const activeId = String(getLibraryState()?.activeGameId ?? "");
    const at = new Date().toISOString();
    if (gameId && gameId !== activeId) {
      const details = await saveGame(gameId, { worldPatch: { [VOID_FIELD]: voidMark({ by, at }) } }, { refresh: false });
      return Boolean(details);
    }
    const url = String(JSON_URLS.game || "");
    if (!url || markedUrl === url) return false;
    const game = await readGameData({ force: false }).catch(() => null);
    const mark = voidMark({ by, round: game?.round, date: game?.gameDate || game?.startDate, at });
    await Promise.all([
      mutateWorldState((world) => (world && typeof world === "object" && world[VOID_FIELD] ? null : withVoidMark(world, mark))),
      mutateAchievementsState((state) => (state && typeof state === "object" && state.void ? null : { ...(state && typeof state === "object" ? state : {}), void: mark })),
    ]);
    markedUrl = url;
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(ACHIEVEMENTS_VOID_EVENT, { detail: mark }));
    return true;
  } catch (error) {
    console.warn("[achievements] the game could not be marked as no longer earning achievements:", error?.message || error);
    return false;
  }
};

// A mod that changes the world: the game's own achievements end, its scenario's go on.
const markGlobalAchievementsVoid = async ({ gameId = "", mod = "" } = {}) => {
  try {
    const activeId = String(getLibraryState()?.activeGameId ?? "");
    const at = new Date().toISOString();
    if (gameId && gameId !== activeId) {
      const details = await saveGame(gameId, { worldPatch: { [GLOBAL_VOID_FIELD]: voidMark({ by: "mod", mod, at }) } }, { refresh: false });
      return Boolean(details);
    }
    const url = String(JSON_URLS.game || "");
    if (!url || globalMarkedUrl === url) return false;
    const game = await readGameData({ force: false }).catch(() => null);
    const mark = voidMark({ by: "mod", mod, round: game?.round, date: game?.gameDate || game?.startDate, at });
    await Promise.all([
      mutateWorldState((world) => (world && typeof world === "object" && world[GLOBAL_VOID_FIELD] ? null : withGlobalVoidMark(world, mark))),
      mutateAchievementsState((state) => (state && typeof state === "object" && state.globalVoid ? null : { ...(state && typeof state === "object" ? state : {}), globalVoid: mark })),
    ]);
    globalMarkedUrl = url;
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(ACHIEVEMENTS_GLOBAL_VOID_EVENT, { detail: mark }));
    return true;
  } catch (error) {
    console.warn("[achievements] the game could not be marked as no longer earning the game's own achievements:", error?.message || error);
    return false;
  }
};

// The writers a cheats tool uses, each suspending the achievements before it
// writes and marking the game once its write has landed:
// `markingWriters({ writeWorldState, mutateWorldState, … })` returns the same
// names. A write that fails marks nothing.
// (`mark` and `suspend` are the doors themselves; a test hands in its own.)
export const markingWriters = (writers, by = "cheats", { mark = markAchievementsVoid, suspend = () => suspendAchievements({ by }) } = {}) => Object.fromEntries(
  Object.entries(writers).map(([name, write]) => [name, async (...args) => {
    suspend();
    const result = await write(...args);
    await mark(by);
    return result;
  }]),
);

// For the tests: forget which game was marked in this session.
export const __resetCheatMarkForTests = () => {
  markedUrl = "";
  globalMarkedUrl = "";
};
