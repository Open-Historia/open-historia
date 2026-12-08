/*! Open Historia — when sync runs, and what the screen says about it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Never per action (the owner's budget is the free plan). A sync runs:
//   - when the game starts, or the player signs in, with the vault open;
//   - when the player returns to the main menu, if anything changed;
//   - at most every fifteen minutes while something keeps changing (a time skip,
//     an achievement, a library change): one timer, set by the first change
//     after a sync, never a loop;
//   - when the game is put away (the tab hidden, the app sent to the
//     background), if anything changed;
//   - when the player presses Sync now (which also tries again what an
//     earlier sync could not read);
//   - when what waited for the loaded game can go: another game is opened,
//     or the loaded one is left.
// One at a time: a trigger during a sync asks for one more after it.
//
// A device's own things never go to an account by themselves the first time
// (a shared computer, a family's, someone else's account signed in on it).
// The first sync of a device with an account only RECEIVES, and looks at what
// the device has of its own: games, scenarios, Workshop maps, mods,
// achievements, AI connections. With none, it goes on to sync both ways (a
// new device has nothing to ask about). With any, the Account page asks once
// (uploadQuestion: Sync now / Not now), and until the answer is yes the
// device only receives. The answer is kept per account on the device.
//
// The AI keys have a question of their own, asked after that one
// (keysQuestion): a yes to the library is not a yes to the keys.

import { useSyncExternalStore } from "react";
import { getLibraryState, refreshLibraryCatalog, subscribeToLibraryState } from "../../runtime/library.js";
import { subscribeGameEntry } from "../../runtime/gameEntry.js";
import { ACCOUNT_CHANGED_EVENT, accountsOffered, deviceLabel, getAccountState, openVault } from "../session.js";
// The engine, its sources and the crypto load with the first sync, not with
// the menu (the Account button only needs the status below).
import { QuotaError } from "./errors.js";
import { editorOpenOn } from "./openEditors.js";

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
  // The device has AI keys and this account has not been told yet whether
  // they may sync to it (the Account page asks: answerKeysQuestion).
  keysQuestion: false,
  // "ask": this device has things of its own and has not been told yet
  // whether they may go to this account (answerUploadQuestion); "later": the
  // player said not now, and the device only receives; "": it syncs both ways.
  uploadQuestion: "",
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

// What the screen around the game tells sync (sources.js says what each
// means): whether a game is loaded (in play or behind the menu) and which,
// whether it is being played right now, and which documents are open in an
// editor. Until it says, the active game counts as loaded and in play, so
// nothing is ever written under a game, nor read in the middle of a turn.
let environment = {
  gameLoaded: () => true,
  gameInPlay: () => true,
  openGameId: () => getLibraryState()?.activeGameId ?? getLibraryState()?.activeGame?.id ?? "",
  openScenarioId: () => getLibraryState()?.activeGame?.scenarioId ?? "",
  editorOpen: editorOpenOn,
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

// --- The AI keys' question -----------------------------------------------------------

const KEYS_CHOICE_PREFIX = "oh:sync:keys:v1:";
const UPLOAD_CHOICE_PREFIX = "oh:sync:upload:v1:";
const localStore = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
const readChoice = (prefix, accountId) => {
  try {
    return localStore()?.getItem(`${prefix}${accountId}`) || "";
  } catch {
    return "";
  }
};
const writeChoice = (prefix, accountId, choice) => {
  try {
    localStore()?.setItem(`${prefix}${accountId}`, choice);
  } catch {
    // asked again next time
  }
};
const readKeysChoice = (accountId) => readChoice(KEYS_CHOICE_PREFIX, accountId);
const writeKeysChoice = (accountId, choice) => writeChoice(KEYS_CHOICE_PREFIX, accountId, choice);
const deviceHasKeys = () => {
  try {
    const list = JSON.parse(localStore()?.getItem("ai_connections") || "[]");
    return Array.isArray(list) && list.length > 0;
  } catch {
    return false;
  }
};

// Whether this run may carry the AI keys. "yes"/"no": the player's answer.
// None yet: a device that already synced this account (its sync state), or
// has no keys of its own, goes on; one that has keys and meets the account
// for the first time leaves them out and asks ("ask" until answered).
export const keysChoiceFor = ({ choice, firstSync, hasKeys }) => {
  if (choice === "yes" || choice === "no") return choice;
  if (choice === "ask" || (firstSync && hasKeys)) return "ask";
  return "yes";
};

// --- The first upload's question ------------------------------------------------------

// What a device has of its own, from a run that only received (engine.js
// `own`: per kind, what is here and not in the account). Its settings do not
// count: every device has some, and they merge setting by setting.
export const hasOwnThings = (own) => Object.entries(own ?? {}).some(([kind, count]) => kind !== "settings" && count > 0);

// Whether this run may upload. "yes"/"no": the player's answer ("no" is "not
// now": the device only receives). None yet: a device that already synced
// this account goes on; one meeting it for the first time looks first
// ("look": a run that only receives, which says what the device has), and
// then asks if it has anything of its own ("ask" until answered).
export const uploadChoiceFor = ({ choice, firstSync, own = null, hasKeys = false }) => {
  if (choice === "yes" || choice === "no" || choice === "ask") return choice;
  if (choice !== "look" && !firstSync) return "yes";
  if (!own) return "look";
  return hasOwnThings(own) || hasKeys ? "ask" : "yes";
};

// The player's answer on the Account page: Sync now, or Not now.
export const answerUploadQuestion = (yes) => {
  const account = getAccountState().account;
  if (!account?.id) return;
  writeChoice(UPLOAD_CHOICE_PREFIX, account.id, yes ? "yes" : "no");
  set({ uploadQuestion: yes ? "" : "later" });
  if (yes) void runSync({ reason: "first upload" });
};

// The player's answer on the Account page.
export const answerKeysQuestion = (yes) => {
  const account = getAccountState().account;
  if (!account?.id) return;
  writeKeysChoice(account.id, yes ? "yes" : "no");
  set({ keysQuestion: false });
  if (yes) void runSync({ reason: "keys" });
};

export const runSync = async ({ reason = "", retryFailed = false } = {}) => {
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
      const stateKey = syncStateKey(account.id, keys.check);
      let firstSync = true;
      try {
        firstSync = !localStore()?.getItem(stateKey);
      } catch {
        firstSync = true;
      }
      const keysChoice = keysChoiceFor({ choice: readKeysChoice(account.id), firstSync, hasKeys: deviceHasKeys() });
      if (keysChoice !== readKeysChoice(account.id)) writeKeysChoice(account.id, keysChoice);
      // Written down before the run: a look cut short is a look again, never an upload.
      let upload = uploadChoiceFor({ choice: readChoice(UPLOAD_CHOICE_PREFIX, account.id), firstSync });
      const noteUpload = () => {
        if (upload !== readChoice(UPLOAD_CHOICE_PREFIX, account.id)) writeChoice(UPLOAD_CHOICE_PREFIX, account.id, upload);
        // The keys are asked about once the library's question is settled.
        set({ uploadQuestion: upload === "ask" ? "ask" : upload === "no" ? "later" : "", keysQuestion: keysChoice === "ask" && upload === "yes" });
      };
      noteUpload();
      const engine = createSyncEngine({
        sources: createSources({
          gameLoaded: () => environment.gameLoaded(),
          gameInPlay: () => environment.gameInPlay(),
          openGameId: () => environment.openGameId(),
          openScenarioId: () => environment.openScenarioId(),
          editorOpen: (kind, id) => environment.editorOpen(kind, id),
          // A run that only receives uploads nothing, so the keys source may be
          // there for it: what the account holds arrives either way.
          include: { keys: keysChoice === "yes" },
          hub: {
            download: async (pointer) => (await import("../../runtime/hubPosts.js")).downloadHubScenario(pointer),
          },
          onAchievementsChanged: async () => (await import("../../runtime/achievements/profileStore.js")).loadAchievementProfile({ force: true }),
          onModsChanged: async () => (await import("../../runtime/mods/modStore.js")).loadModLibrary({ force: true }),
        }),
        remote: cloudSyncRemote(),
        keys,
        device: deviceLabel(),
        stateKey,
        onProgress: (progress) => set({ phase: progress.phase, progress }),
      });
      let outcome = await engine.run({ retryFailed, push: upload === "yes" });
      if (upload === "look") {
        upload = uploadChoiceFor({ choice: "look", firstSync, own: outcome.own ?? {}, hasKeys: deviceHasKeys() });
        noteUpload();
        // Nothing of its own: a new device, which syncs both ways from now on.
        if (upload === "yes") {
          const pushed = await engine.run({ retryFailed });
          outcome = { ...pushed, applied: outcome.applied + pushed.applied, notes: [...outcome.notes, ...pushed.notes] };
        }
      }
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

export const syncNow = () => runSync({ reason: "sync now", retryFailed: true });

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
  // What waited for the loaded game goes once another game is opened, or
  // the loaded one is left (archived, deleted).
  let lastLoaded = "";
  const noteLoadedGame = () => {
    const loaded = environment.gameLoaded() ? String(environment.openGameId() || "") : "";
    if (loaded === lastLoaded) return;
    const left = lastLoaded;
    lastLoaded = loaded;
    if (left && status.waiting) void runSync({ reason: "game left" });
  };
  let lastToken = getLibraryState()?.token ?? "";
  subscribeToLibraryState(() => {
    const token = getLibraryState()?.token ?? "";
    if (token !== lastToken) {
      lastToken = token;
      markDirty();
    }
    noteLoadedGame();
  });
  subscribeGameEntry(noteLoadedGame);
  noteLoadedGame();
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
