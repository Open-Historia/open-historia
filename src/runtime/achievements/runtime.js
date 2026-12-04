/*! Open Historia — achievements watching the open game © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The page's side of the achievements. While a single-player game is open it
//   1. reads the game's achievements file (its progress and waiting scripts,
//      and the cheat mark: eligibility.js) and the player's profile
//      (profileStore.js);
//   2. listens to the game's documents through the one store every screen
//      reads them from (runtime/runtimeStore.js): every write of the world,
//      the game, its events and its conversations, whoever made it, reaches it
//      there;
//   3. after each write (gathered for a moment, so one turn's documents are
//      one batch) hands the documents to the game's session (session.js),
//      which compares them with the last reading and runs what changed;
//   4. writes the game's achievements file when anything moved, the profile
//      when something was unlocked or counted, and says so on the page
//      (ACHIEVEMENT_UNLOCKED_EVENT: the toast).
// It makes no AI request, ever, and never writes the world.
//
// Nothing runs in a shared game (the owner, 2026-12-01: "multiplayer has no
// achievements at all"), nor in a game the cheats changed (eligibility.js).
// A turn undone (oh:rolled-back) puts the achievements back as they stood at
// the start of the round the world went back to.

import { useSyncExternalStore } from "react";
import { getRuntimeValue, subscribeRuntime } from "../runtimeStore.js";
import { JSON_URLS, loadRegionCatalog, readJson } from "../assets.js";
import { mutateAchievementsState } from "../gameState.js";
import { inSharedGame } from "../../multiplayer/client/sharedGameBridge.js";
import { filterToRenderedRegions } from "../renderedRegions.js";
import { createAchievementSession } from "./session.js";
import { loadAchievementProfile, profileAccess, rememberScenarioAchievements } from "./profileStore.js";
import { markAchievementsVoid } from "./cheatMark.js";
import { ACHIEVEMENTS_GLOBAL_VOID_EVENT, ACHIEVEMENTS_VOID_EVENT, ACHIEVEMENT_UNLOCKED_EVENT } from "./events.js";

export { ACHIEVEMENT_UNLOCKED_EVENT };
const BATCH_DELAY_MS = 350;
const STATE_WRITE_DELAY_MS = 1200;

// What the screens are shown of the open game:
//   mode       "off" (no game) | "loading" | "on" | "shared" | "void"
//   mark       the cheat mark, in "void"
//   globalMark a mod's mark: the game's own achievements are off, the scenario's on
//   scenario   { key, name, list, rejected } — the scenario's own achievements
//   programs   the game's achievement state, by key (progress of the game's own scope)
const IDLE = Object.freeze({ mode: "off", mark: null, globalMark: null, scenario: null, programs: {} });
let status = IDLE;
const listeners = new Set();
const setStatus = (next) => {
  status = Object.freeze({ ...status, ...next });
  for (const listener of [...listeners]) listener();
};
export const getAchievementStatus = () => status;
export const subscribeAchievementStatus = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useAchievementStatus = () => useSyncExternalStore(subscribeAchievementStatus, getAchievementStatus, getAchievementStatus);

const clone = (value) => JSON.parse(JSON.stringify(value));

const announce = (result) => {
  if (typeof window === "undefined") return;
  for (const { key, def } of result.unlocked) {
    window.dispatchEvent(new CustomEvent(ACHIEVEMENT_UNLOCKED_EVENT, {
      detail: { key, id: def.id, title: def.title, description: def.description, icon: def.icon, scenario: key.startsWith("scenario:") },
    }));
  }
  for (const toast of result.toasts) {
    window.dispatchEvent(new CustomEvent(ACHIEVEMENT_UNLOCKED_EVENT, { detail: { key: toast.key, message: toast.text, scenario: true } }));
  }
};

// Starts watching the open game. `game`: { id, name, scenarioKey, scenarioName,
// fromCommunity }. Returns stop().
export const startAchievementRuntime = (game = {}) => {
  let stopped = false;
  let started = false;
  let timer = null;
  let stateTimer = null;
  const unsubscribers = [];

  const profile = profileAccess(() => ({
    game: String(game.id ?? ""),
    gameName: String(game.name ?? ""),
    scenario: String(game.scenarioName ?? ""),
    date: String(getRuntimeValue("game")?.gameDate ?? ""),
  }));
  const session = createAchievementSession({ game, profile });

  const readings = () => ({
    world: getRuntimeValue("world"),
    game: getRuntimeValue("game"),
    events: getRuntimeValue("events") ?? [],
    chats: getRuntimeValue("chat") ?? [],
  });

  const writeState = () => {
    stateTimer = null;
    const state = session.state();
    if (!state) return;
    const value = clone(state);
    // The cheat mark (and a mod's), once in the file, is never written away.
    void mutateAchievementsState((current) => ({
      ...value,
      ...(current?.void ? { void: current.void } : {}),
      ...(current?.globalVoid ? { globalVoid: current.globalVoid } : {}),
    }))
      .catch((error) => console.warn("[achievements] the game's progress could not be saved:", error?.message || error));
  };
  const saveState = ({ now = false } = {}) => {
    if (stopped) return;
    if (now) {
      if (stateTimer) clearTimeout(stateTimer);
      writeState();
    } else if (!stateTimer) {
      stateTimer = setTimeout(writeState, STATE_WRITE_DELAY_MS);
    }
  };

  const publish = () => setStatus({
    mode: session.mode(),
    mark: session.mark(),
    globalMark: session.globalMark(),
    programs: session.state() ? clone(session.state().programs) : {},
  });

  const settle = (outcome) => {
    announce(outcome.result);
    if (outcome.needsMark) {
      // Marked by its world, or by its own records of earlier cheats: the
      // achievements file is marked too, through the one door.
      void markAchievementsVoid(outcome.mark?.by || "cheats");
    }
    if (outcome.result.changed || outcome.result.unlocked.length) saveState();
    publish();
  };

  const begin = async (docs) => {
    started = true;
    setStatus({ mode: "loading" });
    const [savedState] = await Promise.all([
      readJson(JSON_URLS.achievements, { defaultValue: {}, force: true }).catch(() => ({})),
      loadAchievementProfile(),
    ]);
    const regions = filterToRenderedRegions(await loadRegionCatalog().catch(() => []), docs.world);
    if (stopped) return;
    const outcome = session.begin(readings(), { savedState, catalog: regions, liveShared: inSharedGame() });
    const scenario = session.scenario();
    setStatus({ scenario: { key: game.scenarioKey ?? "", name: game.scenarioName ?? "", list: scenario.list, rejected: scenario.rejected } });
    if (game.scenarioKey && outcome.mode !== "shared") rememberScenarioAchievements(game.scenarioKey, game.scenarioName ?? "", scenario.list);
    if (outcome.mode === "on" && outcome.result.changed) saveState({ now: true });
    settle(outcome);
  };

  // One batch: the documents as they are now, against the last reading.
  const runBatch = () => {
    timer = null;
    if (stopped) return;
    const docs = readings();
    if (!docs.world || !docs.game) return;
    if (!started) {
      void begin(docs);
      return;
    }
    if (session.mode() !== "on") return;
    settle(session.update(docs, { liveShared: inSharedGame() }));
  };

  const schedule = () => {
    if (stopped || timer) return;
    timer = setTimeout(runBatch, BATCH_DELAY_MS);
  };

  const onRolledBack = () => {
    if (stopped || session.mode() !== "on") return;
    // Once the restored documents have reached the store.
    setTimeout(() => {
      if (stopped || session.mode() !== "on") return;
      if (session.rolledBack(readings())) saveState({ now: true });
      publish();
    }, BATCH_DELAY_MS * 2);
  };

  const onVoid = (event) => {
    if (stopped) return;
    session.voided(event?.detail ?? null);
    publish();
  };
  const onGlobalVoid = (event) => {
    if (stopped || session.mode() !== "on") return;
    session.globalVoided(event?.detail ?? null, readings());
    saveState({ now: true });
    publish();
  };

  for (const key of ["world", "game", "events", "chat"]) unsubscribers.push(subscribeRuntime(key, schedule));
  if (typeof window !== "undefined") {
    window.addEventListener("oh:rolled-back", onRolledBack);
    window.addEventListener(ACHIEVEMENTS_VOID_EVENT, onVoid);
    window.addEventListener(ACHIEVEMENTS_GLOBAL_VOID_EVENT, onGlobalVoid);
  }
  schedule();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (stateTimer) {
      // What waited to be written is written now, so a game left mid-batch keeps it.
      clearTimeout(stateTimer);
      writeState();
    }
    for (const unsubscribe of unsubscribers) unsubscribe();
    if (typeof window !== "undefined") {
      window.removeEventListener("oh:rolled-back", onRolledBack);
      window.removeEventListener(ACHIEVEMENTS_VOID_EVENT, onVoid);
      window.removeEventListener(ACHIEVEMENTS_GLOBAL_VOID_EVENT, onGlobalVoid);
    }
    setStatus(IDLE);
  };
};
