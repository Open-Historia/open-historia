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
//   4. writes the game's achievements file when anything moved (at once, one
//      write at a time), the profile when something was unlocked or counted,
//      and says so on the page (ACHIEVEMENT_UNLOCKED_EVENT: the toast).
// A game left while a batch waits has it run first, so a turn that landed a
// moment before still counts.
// It belongs to one game: once the page's addresses point at another (a game
// opened from the menu moves them before this runtime is stopped), it reads
// and writes nothing more, so the next game's documents are never read as this
// game's next turn, nor this game's state written into the next game's file.
// It makes no AI request, ever, and never writes the world.
//
// Nothing runs in a shared game (the owner, 2026-12-01: "multiplayer has no
// achievements at all"), nor in a game the cheats changed (eligibility.js).
// A turn undone (oh:rolled-back) puts the achievements back as they stood at
// the start of the round the world went back to: at once, as the event
// arrives (undo has written the restored documents, and the store holds them,
// before it says so), so no batch reads the undone turn in reverse and an
// Intervene's shorter turn lands on the restored state. A batch that reads the
// restored documents first is the rollback too (session.js).

import { useSyncExternalStore } from "react";
import { getRuntimeValue, subscribeRuntime } from "../runtimeStore.js";
import { JSON_URLS, loadRegionCatalog, readJson } from "../assets.js";
import { mutateAchievementsState } from "../gameState.js";
import { inSharedGame } from "../../multiplayer/client/sharedGameBridge.js";
import { filterToRenderedRegions } from "../renderedRegions.js";
import { createAchievementSession } from "./session.js";
import { loadAchievementProfile, profileAccess, rememberScenarioAchievements } from "./profileStore.js";
import { markAchievementsVoid } from "./cheatMark.js";
import { ACHIEVEMENTS_GLOBAL_VOID_EVENT, ACHIEVEMENTS_SUSPEND_EVENT, ACHIEVEMENTS_VOID_EVENT, ACHIEVEMENT_UNLOCKED_EVENT } from "./events.js";

export { ACHIEVEMENT_UNLOCKED_EVENT };
const BATCH_DELAY_MS = 350;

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

const announce = (result, target) => {
  if (!target) return;
  for (const { key, def } of result.unlocked) {
    target.dispatchEvent(new CustomEvent(ACHIEVEMENT_UNLOCKED_EVENT, {
      detail: { key, id: def.id, title: def.title, description: def.description, icon: def.icon, scenario: key.startsWith("scenario:") },
    }));
  }
  for (const toast of result.toasts) {
    target.dispatchEvent(new CustomEvent(ACHIEVEMENT_UNLOCKED_EVENT, { detail: { key: toast.key, message: toast.text, scenario: true } }));
  }
};

// What the runtime reads and writes, and where it listens: the page's own by
// default (a test hands in its own).
const pageIo = () => ({
  gameUrl: () => String(JSON_URLS.game || ""),
  value: (key) => getRuntimeValue(key),
  subscribe: (key, listener) => subscribeRuntime(key, listener),
  readState: () => readJson(JSON_URLS.achievements, { defaultValue: {}, force: true }),
  writeState: (mutator) => mutateAchievementsState(mutator),
  loadProfile: () => loadAchievementProfile(),
  profile: (meta) => profileAccess(meta),
  regions: async (world) => filterToRenderedRegions(await loadRegionCatalog().catch(() => []), world),
  liveShared: () => inSharedGame(),
  markVoid: (by) => markAchievementsVoid(by),
  rememberScenario: (key, name, list) => rememberScenarioAchievements(key, name, list),
  events: typeof window !== "undefined" ? window : null,
});

// Starts watching the open game. `game`: { id, name, scenarioKey, scenarioName,
// fromCommunity }. Returns stop().
export const startAchievementRuntime = (game = {}, { io: ioOverrides = null, session: sessionOverrides = null } = {}) => {
  const io = { ...pageIo(), ...(ioOverrides ?? {}) };
  let stopped = false;
  let started = false;
  let timer = null;
  // The state's writes: one at a time; a change made meanwhile is written after it.
  let writing = false;
  let writeAgain = false;
  // The game this runtime belongs to, by its address.
  const ownGameUrl = io.gameUrl();
  const isOwnGame = () => io.gameUrl() === ownGameUrl;
  // A hand change was announced (onSuspend): no batch runs in this session.
  let suspendedBy = null;
  const unsubscribers = [];

  const profile = io.profile(() => ({
    game: String(game.id ?? ""),
    gameName: String(game.name ?? ""),
    scenario: String(game.scenarioName ?? ""),
    date: String(io.value("game")?.gameDate ?? ""),
  }));
  const session = createAchievementSession({ game, profile, ...(sessionOverrides ?? {}) });

  const readings = () => ({
    world: io.value("world"),
    game: io.value("game"),
    events: io.value("events") ?? [],
    chats: io.value("chat") ?? [],
  });

  // Writes the state as it is now. The write is made for the game active when
  // it is made (gameState.js mutateRuntimeDocument), so it is made only while
  // that is this one.
  const writeState = () => {
    const state = session.state();
    if (!state || !isOwnGame()) return;
    if (writing) {
      writeAgain = true;
      return;
    }
    writing = true;
    writeAgain = false;
    const value = clone(state);
    // The cheat mark (and a mod's), once in the file, is never written away.
    Promise.resolve()
      .then(() => io.writeState((current) => ({
        ...value,
        ...(current?.void ? { void: current.void } : {}),
        ...(current?.globalVoid ? { globalVoid: current.globalVoid } : {}),
      })))
      .catch((error) => console.warn("[achievements] the game's progress could not be saved:", error?.message || error))
      .finally(() => {
        writing = false;
        if (writeAgain) writeState();
      });
  };
  const saveState = () => {
    if (stopped) return;
    writeState();
  };

  const publish = () => setStatus({
    mode: session.mode(),
    mark: session.mark(),
    globalMark: session.globalMark(),
    programs: session.state() ? clone(session.state().programs) : {},
  });

  const settle = (outcome) => {
    announce(outcome.result, io.events);
    if (outcome.needsMark) {
      // Marked by its world, or by its own records of earlier cheats: the
      // achievements file is marked too, through the one door.
      void io.markVoid(outcome.mark?.by || "cheats");
    }
    if (outcome.result.changed || outcome.result.unlocked.length) saveState();
    publish();
  };

  const begin = async (docs) => {
    started = true;
    setStatus({ mode: "loading" });
    const [savedState] = await Promise.all([
      Promise.resolve().then(() => io.readState()).catch(() => ({})),
      io.loadProfile(),
    ]);
    const regions = await io.regions(docs.world);
    if (stopped) return;
    const outcome = session.begin(readings(), { savedState, catalog: regions, liveShared: io.liveShared() });
    // Suspended while the files were read: the first reading may already be the changed world.
    if (suspendedBy && outcome.mode === "on") {
      session.suspended(suspendedBy);
      publish();
      return;
    }
    const scenario = session.scenario();
    setStatus({ scenario: { key: game.scenarioKey ?? "", name: game.scenarioName ?? "", list: scenario.list, rejected: scenario.rejected } });
    if (game.scenarioKey && outcome.mode !== "shared") io.rememberScenario(game.scenarioKey, game.scenarioName ?? "", scenario.list);
    settle(outcome);
  };

  // One batch: the documents as they are now, against the last reading.
  const runBatch = () => {
    timer = null;
    if (stopped || !isOwnGame()) return;
    const docs = readings();
    if (!docs.world || !docs.game) return;
    if (!started) {
      void begin(docs);
      return;
    }
    if (session.mode() !== "on") return;
    settle(session.update(docs, { liveShared: io.liveShared() }));
  };

  const schedule = () => {
    if (stopped || timer || !isOwnGame()) return;
    timer = setTimeout(runBatch, BATCH_DELAY_MS);
  };

  // At once: the restored documents are in the store (see the top of this file).
  const onRolledBack = () => {
    if (stopped || session.mode() !== "on") return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!isOwnGame()) return;
    if (session.rolledBack(readings())) saveState();
    publish();
  };

  // A hand change is about to be written (cheatMark.js suspendAchievements):
  // stop before it reaches the store, and drop the batch that waits.
  const onSuspend = (event) => {
    if (stopped) return;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    suspendedBy = event?.detail ?? { by: "cheats" };
    session.suspended(suspendedBy);
    publish();
  };
  const onVoid = (event) => {
    if (stopped) return;
    session.voided(event?.detail ?? null);
    publish();
  };
  const onGlobalVoid = (event) => {
    if (stopped || session.mode() !== "on") return;
    session.globalVoided(event?.detail ?? null, readings());
    saveState();
    publish();
  };

  const listeners = [
    ["oh:rolled-back", onRolledBack],
    [ACHIEVEMENTS_SUSPEND_EVENT, onSuspend],
    [ACHIEVEMENTS_VOID_EVENT, onVoid],
    [ACHIEVEMENTS_GLOBAL_VOID_EVENT, onGlobalVoid],
  ];
  for (const key of ["world", "game", "events", "chat"]) unsubscribers.push(io.subscribe(key, schedule));
  for (const [name, listener] of listeners) io.events?.addEventListener(name, listener);
  schedule();

  return () => {
    // A batch that waits (a turn landed a moment ago, the player leaves the
    // game at once) runs now, while the game is still this one: the next
    // opening would take the world as it is for its starting point, and the
    // turn would never be compared.
    if (timer && started && isOwnGame()) {
      clearTimeout(timer);
      runBatch();
    }
    stopped = true;
    if (timer) clearTimeout(timer);
    for (const unsubscribe of unsubscribers) unsubscribe();
    for (const [name, listener] of listeners) io.events?.removeEventListener(name, listener);
    setStatus(IDLE);
  };
};
