/*! Open Historia — when sync runs, and what the screen says about it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Never per action (the owner's budget is the free plan). A sync runs:
//   - when the game starts, or the player signs in, with the vault open;
//   - when the player returns to the main menu, if anything changed;
//   - at most every fifteen minutes while something keeps changing (a time skip,
//     an achievement, a library change): one timer, set by the first change
//     after a sync, never a loop;
//   - when the game is put away (the tab hidden, the app sent to the
//     background), if anything changed;
//   - when the player presses Sync now.
// One at a time: a trigger during a sync asks for one more after it.

import { useSyncExternalStore } from "react";
import { getLibraryState, refreshLibraryCatalog, subscribeToLibraryState } from "../../runtime/library.js";
import { ACCOUNT_CHANGED_EVENT, accountsOffered, deviceLabel, getAccountState, openVault } from "../session.js";
// The engine, its sources and the crypto load with the first sync, not with
// the menu (the Account button only needs the status below).
import { QuotaError } from "./errors.js";

export const SYNC_EVERY_MS = 15 * 60_000;

const INITIAL = Object.freeze({
  state: "off", // off | locked | idle | syncing | error | quota
  phase: "",
  progress: null,
  lastSyncAt: 0,
  used: 0,
  quota: 0,
  message: "",
  notes: [],
  waiting: 0,
  dirty: false,
});

let status = INITIAL;
const listeners = new Set();
const set = (patch) => {
  status = { ...status, ...patch };
  for (const listener of [...listeners]) listener();
};
export const getSyncStatus = () => status;
export const subscribeSyncStatus = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useSyncStatus = () => useSyncExternalStore(subscribeSyncStatus, getSyncStatus, getSyncStatus);

// What the screen around the game tells sync: whether a game is being played
// and which. Until it says, the active game counts as open, so nothing is ever
// written under a game in play.
let environment = {
  gameOpen: () => true,
  openGameId: () => getLibraryState()?.activeGameId ?? getLibraryState()?.activeGame?.id ?? "",
  openScenarioId: () => getLibraryState()?.activeGame?.scenarioId ?? "",
};
export const configureSync = (patch) => {
  environment = { ...environment, ...patch };
};

let running = null;
let again = false;
let timer = null;
let started = false;

const ready = () => {
  const account = getAccountState();
  return accountsOffered() && account.signedIn && account.vault === "open";
};

// What a failure with no words of its own is told as.
const SYNC_STOPPED_MESSAGE = "Sync stopped.";
const describe = (error) => {
  if (error instanceof QuotaError) return "Your synced things have reached your account's space. Delete some old games or scenarios, or leave some out.";
  return String(error?.message || error || SYNC_STOPPED_MESSAGE);
};

export const runSync = async ({ reason = "" } = {}) => {
  if (!ready()) {
    set({ state: getAccountState().signedIn ? "locked" : "off" });
    return null;
  }
  if (running) {
    again = true;
    return running;
  }
  clearTimeout(timer);
  timer = null;
  const account = getAccountState().account;
  set({ state: "syncing", phase: "checking", progress: null, message: "", dirty: false });
  running = (async () => {
    try {
      const [keys, { createSyncEngine, syncStateKey }, { cloudSyncRemote }, { createSources }] = await Promise.all([
        openVault(),
        import("./engine.js"),
        import("./remote.js"),
        import("./sources.js"),
      ]);
      if (!keys) throw new Error("Your synced things are not open on this device.");
      const engine = createSyncEngine({
        sources: createSources({
          gameOpen: () => environment.gameOpen(),
          openGameId: () => environment.openGameId(),
          openScenarioId: () => environment.openScenarioId(),
          hub: {
            download: async (pointer) => (await import("../../runtime/hubPosts.js")).downloadHubScenario(pointer),
          },
          onAchievementsChanged: async () => (await import("../../runtime/achievements/profileStore.js")).loadAchievementProfile({ force: true }),
          onModsChanged: async () => (await import("../../runtime/mods/modStore.js")).loadModLibrary({ force: true }),
        }),
        remote: cloudSyncRemote(),
        keys,
        device: deviceLabel(),
        stateKey: syncStateKey(account.id, keys.check),
        onProgress: (progress) => set({ phase: progress.phase, progress }),
      });
      const outcome = await engine.run();
      if (outcome.applied) await refreshLibraryCatalog({ force: true }).catch(() => {});
      set({
        state: "idle",
        phase: "",
        progress: null,
        lastSyncAt: Date.now(),
        used: outcome.usage?.used ?? status.used,
        quota: outcome.usage?.quota ?? status.quota,
        notes: outcome.notes,
        waiting: outcome.waiting,
        message: "",
      });
      return outcome;
    } catch (error) {
      console.warn(`[sync] ${reason || "sync"} stopped:`, error?.message || error);
      set({
        state: error instanceof QuotaError ? "quota" : "error",
        phase: "",
        progress: null,
        message: describe(error),
        ...(error instanceof QuotaError ? { used: error.used, quota: error.quota } : {}),
      });
      return null;
    } finally {
      running = null;
      if (again) {
        again = false;
        void runSync({ reason: "again" });
      }
    }
  })();
  return running;
};

export const syncNow = () => runSync({ reason: "sync now" });

// Something changed: one sync within SYNC_EVERY_MS of the last.
export const markDirty = () => {
  if (!ready()) return;
  set({ dirty: true });
  if (timer || running) return;
  const wait = Math.max(5_000, status.lastSyncAt + SYNC_EVERY_MS - Date.now());
  timer = setTimeout(() => {
    timer = null;
    void runSync({ reason: "changes" });
  }, wait);
};

// The player came back to the main menu: whatever waited for the game to
// close can be written now.
export const noteMainMenu = (open) => {
  if (open && (status.dirty || status.waiting)) void runSync({ reason: "main menu" });
};

// Wires the triggers once, as the game starts. Safe to call again.
export const startSync = () => {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("oh:turn-complete", markDirty);
  window.addEventListener("oh:achievement-unlocked", markDirty);
  let lastToken = getLibraryState()?.token ?? "";
  subscribeToLibraryState(() => {
    const token = getLibraryState()?.token ?? "";
    if (token !== lastToken) {
      lastToken = token;
      markDirty();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && status.dirty) void runSync({ reason: "put away" });
  });
  window.addEventListener(ACCOUNT_CHANGED_EVENT, () => {
    if (ready() && !status.lastSyncAt && !running) void runSync({ reason: "signed in" });
    if (!getAccountState().signedIn) set({ ...INITIAL });
  });
  if (ready()) void runSync({ reason: "start" });
  else set({ state: getAccountState().signedIn ? "locked" : "off" });
};
