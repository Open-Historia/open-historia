/*! Open Historia — sync runs when the player presses Sync, and what the screen says about it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Sync is a button (the owner's decision: the cloud is Cloudflare's free
// plan, and thousands of players syncing by themselves do not fit in it).
// NOTHING here starts a sync by itself: not the game starting, not signing
// in, not coming back to the menu, not putting the game away, no timer. A
// sync runs when the player presses Sync (syncNow), or answers yes to one of
// the two questions below, which is a press too. status.test.js fails if a
// trigger is ever added back.
//
// What does happen by itself costs the cloud nothing, because it never asks
// it anything:
//   - a change on this device (a time skip, an achievement, the library) sets
//     a mark, kept on the device, that there is something to sync (`dirty`);
//   - when the menu or the Account page shows the Sync button, the device
//     compares what it has with what it last synced (checkLocal: engine.js
//     localChanges) and says what would be sent ("2 games, settings").
// So the player knows to press it. What OTHER devices changed is only known
// after a press.
//
// A device's own things never go to an account by themselves the first time
// (a shared computer, a family's, someone else's account signed in on it).
// The first press on a device only RECEIVES, and looks at what the device has
// of its own: games, scenarios, Workshop maps, mods, achievements, AI
// connections. With none, it goes on to sync both ways (a new device has
// nothing to ask about). With any, the Account page asks once
// (uploadQuestion: Sync now / Not now), and until the answer is yes the
// device only receives. The answer is kept per account on the device.
//
// The AI keys have a question of their own, asked after that one
// (keysQuestion): a yes to the library is not a yes to the keys.
//
// A press with a game open: the game being PLAYED is not read, and the game
// loaded behind the menu is never written under (sources.js); what another
// device changed in it waits (`waiting`), this device's own turns in it are
// not pushed over that (engine.js), and the screen says to leave the game
// and press Sync again. Everything else syncs.

import { useSyncExternalStore } from "react";
import { getLibraryState, refreshLibraryCatalog, subscribeToLibraryState } from "../../runtime/library.js";
import { ACCOUNT_CHANGED_EVENT, CloudError, accountsOffered, deviceLabel, getAccountState, openVault } from "../session.js";
import { sendStats } from "../stats.js";
// The engine, its sources and the crypto load with the first press or the
// first look at what changed, not with the menu.
import { QuotaError } from "./errors.js";
import { editorOpenOn } from "./openEditors.js";
import { HUB_FILE_TEXTS } from "../../runtime/hubFiles.js";

const HUB_FILE_NOT_RELEASED = HUB_FILE_TEXTS.notReleased;

const INITIAL = Object.freeze({
  // off | locked | idle | syncing | error | quota | limit | full
  //   limit: the day's budget is spent (retryAt says when it turns);
  //   full: the cloud's space for everyone's synced things is full.
  state: "off",
  phase: "",
  progress: null,
  lastSyncAt: 0,
  used: 0,
  quota: 0,
  message: "",
  retryAt: 0,
  notes: [],
  waiting: 0,
  // Something on this device is not synced (a mark kept on the device).
  dirty: false,
  // What would be sent, by kind, when the device has looked: { total, kinds }.
  toSend: null,
  // This device never synced this account.
  never: false,
  // What the last press did: { at, received, sent, copies: [{ name, copy }], linked, changed }.
  result: null,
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
let looking = null;
let started = false;

// Tests stand in for the account, the vault and the engine.
let hooks = {};
export const __setSyncTestHooks = (next = {}) => {
  hooks = next;
};
export const __resetSyncForTests = () => {
  hooks = {};
  running = null;
  looking = null;
  status = INITIAL;
};

const accountState = () => (hooks.account ? hooks.account() : getAccountState());
const ready = () => {
  const account = accountState();
  return (hooks.account ? true : accountsOffered()) && account.signedIn && account.vault === "open";
};

// What a failure with no words of its own is told as.
const SYNC_STOPPED_MESSAGE = "Sync stopped.";
const LIMIT_CODES = new Set(["sync-daily-limit", "sync-daily-limit-network", "sync-busy"]);

// How a failed press is shown: which state, in which words, and when to try again.
export const failureOf = (error) => {
  if (error instanceof QuotaError) {
    return {
      state: "quota",
      message: "Your synced things have reached your account's space. Delete some old games or scenarios, or leave some out.",
      used: error.used,
      quota: error.quota,
    };
  }
  if (error instanceof CloudError && LIMIT_CODES.has(error.code)) {
    return { state: "limit", message: String(error.message || SYNC_STOPPED_MESSAGE), retryAt: (Number(error.extra?.retryAt) || 0) * 1000 };
  }
  if (error instanceof CloudError && error.code === "storage-full") return { state: "full", message: String(error.message || SYNC_STOPPED_MESSAGE) };
  return { state: "error", message: String(error?.message || error || SYNC_STOPPED_MESSAGE) };
};

// --- What the device keeps between starts ---------------------------------------------

const KEYS_CHOICE_PREFIX = "oh:sync:keys:v1:";
const UPLOAD_CHOICE_PREFIX = "oh:sync:upload:v1:";
const LAST_SYNC_PREFIX = "oh:sync:last:v1:";
const DIRTY_PREFIX = "oh:sync:dirty:v1:";
const localStore = () => {
  if (hooks.storage) return hooks.storage;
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
    if (choice === "") localStore()?.removeItem(`${prefix}${accountId}`);
    else localStore()?.setItem(`${prefix}${accountId}`, choice);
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

// --- The mark that something is not synced -----------------------------------------------

// What this device remembers about `account` between starts: when it last
// synced, whether something changed since, and what the questions were
// answered. Read when the account changes; asks the cloud nothing.
const remembered = (account) => {
  if (!account?.id) return {};
  const upload = readChoice(UPLOAD_CHOICE_PREFIX, account.id);
  return {
    lastSyncAt: Number(readChoice(LAST_SYNC_PREFIX, account.id)) || 0,
    dirty: readChoice(DIRTY_PREFIX, account.id) === "1",
    uploadQuestion: upload === "ask" ? "ask" : upload === "no" ? "later" : "",
  };
};

// Something changed on this device: marked, on the device. No request, no timer.
export const markDirty = () => {
  if (!ready()) return;
  const account = accountState().account;
  if (!status.dirty && account?.id) writeChoice(DIRTY_PREFIX, account.id, "1");
  // What was counted before the change no longer holds.
  if (!status.dirty || status.toSend) set({ dirty: true, toSend: null });
};

// The engine for this account on this device, with what a run needs to know.
const makeEngine = async (account, { onProgress = () => {} } = {}) => {
  if (hooks.engine) return hooks.engine(account);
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
      // What the community hub already holds travels as a reference
      // (hubReference.js). Every download sync makes is a download "again":
      // the source asks for nothing else, so it is never counted as an import.
      hub: {
        download: async (reference) => (await import("../../runtime/hubPosts.js")).downloadHubScenario(reference),
        // The hub no longer has that file (its post was updated or taken down).
        isGone: (error) => String(error?.message || "") === HUB_FILE_NOT_RELEASED,
      },
      onAchievementsChanged: async () => (await import("../../runtime/achievements/profileStore.js")).loadAchievementProfile({ force: true }),
      onModsChanged: async () => (await import("../../runtime/mods/modStore.js")).loadModLibrary({ force: true }),
    }),
    remote: cloudSyncRemote(),
    keys,
    device: deviceLabel(),
    stateKey,
    onProgress,
  });
  return { engine, firstSync, keysChoice };
};

// What on this device is not synced, from the device alone (no request).
// Called when the Sync button comes on screen; safe to call often.
export const checkLocal = async () => {
  if (!ready() || running) return null;
  if (looking) return looking;
  const account = accountState().account;
  looking = (async () => {
    try {
      const { engine } = await makeEngine(account);
      const changes = await engine.localChanges();
      // A sync or another account came in meanwhile: its own word stands.
      if (running || accountState().account?.id !== account.id) return null;
      writeChoice(DIRTY_PREFIX, account.id, changes.total > 0 ? "1" : "");
      set({ dirty: changes.total > 0, toSend: { total: changes.total, kinds: changes.kinds }, never: Boolean(changes.first), ...(status.state === "off" || status.state === "locked" ? { state: "idle" } : {}) });
      return changes;
    } catch (error) {
      console.warn("[sync] what changed on this device could not be read:", error?.message || error);
      return null;
    } finally {
      looking = null;
    }
  })();
  return looking;
};

// What a finished run is told as.
const resultOf = (outcome, at) => ({
  at,
  received: Number(outcome.applied) || 0,
  sent: Number(outcome.pushed) || 0,
  copies: (outcome.notes ?? []).filter((note) => note.conflict).map((note) => ({ name: note.name || "", copy: note.copy || "" })),
  // Of what was sent: how many went as references to the community hub (not
  // uploaded), and how many copies of community posts were uploaded because
  // they are no longer the post's file (hubReference.js).
  linked: (outcome.notes ?? []).filter((note) => note.sent === "reference").length,
  changed: (outcome.notes ?? []).filter((note) => note.sent === "changed").length,
  // And what could not be had from the hub again (said by name on the Account page).
  missed: (outcome.notes ?? []).filter((note) => note.hub).length,
});

const runSync = async ({ reason = "", retryFailed = false } = {}) => {
  if (!ready()) {
    set({ state: accountState().signedIn ? "locked" : "off" });
    return null;
  }
  // One at a time: a press during a sync is that sync.
  if (running) return running;
  const account = accountState().account;
  set({ state: "syncing", phase: "checking", progress: null, message: "", retryAt: 0, result: null });
  running = (async () => {
    try {
      const { engine, firstSync, keysChoice } = await makeEngine(account, { onProgress: (progress) => set({ phase: progress.phase, progress }) });
      if (keysChoice !== readKeysChoice(account.id)) writeKeysChoice(account.id, keysChoice);
      // Written down before the run: a look cut short is a look again, never an upload.
      let upload = uploadChoiceFor({ choice: readChoice(UPLOAD_CHOICE_PREFIX, account.id), firstSync });
      const noteUpload = () => {
        if (upload !== readChoice(UPLOAD_CHOICE_PREFIX, account.id)) writeChoice(UPLOAD_CHOICE_PREFIX, account.id, upload);
        // The keys are asked about once the library's question is settled.
        set({ uploadQuestion: upload === "ask" ? "ask" : upload === "no" ? "later" : "", keysQuestion: keysChoice === "ask" && upload === "yes" });
      };
      noteUpload();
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
      if (outcome.applied && !hooks.engine) await refreshLibraryCatalog({ force: true }).catch(() => {});
      // What is still not synced, from the device alone: what waits for the
      // open game, what this device may not upload yet.
      const left = await engine.localChanges().catch(() => null);
      const at = Date.now();
      writeChoice(LAST_SYNC_PREFIX, account.id, String(at));
      writeChoice(DIRTY_PREFIX, account.id, left && left.total === 0 ? "" : "1");
      set({
        state: "idle",
        phase: "",
        progress: null,
        lastSyncAt: at,
        used: outcome.usage?.used ?? status.used,
        quota: outcome.usage?.quota ?? status.quota,
        notes: outcome.notes,
        waiting: outcome.waiting,
        message: "",
        dirty: left ? left.total > 0 : status.dirty,
        toSend: left ? { total: left.total, kinds: left.kinds } : null,
        never: false,
        result: resultOf(outcome, at),
      });
      return outcome;
    } catch (error) {
      console.warn(`[sync] ${reason || "sync"} stopped:`, error?.message || error);
      const { state, message, retryAt = 0, used, quota } = failureOf(error);
      set({ state, phase: "", progress: null, message, retryAt, ...(used !== undefined ? { used, quota } : {}) });
      return null;
    } finally {
      running = null;
    }
  })();
  return running;
};

// The Sync button. Also tries again what an earlier sync could not read, and
// sends the leaderboard's counts that waited (stats.js: the player asked).
export const syncNow = () => {
  if (!hooks.engine) void sendStats({ asked: true });
  return runSync({ reason: "the Sync button", retryFailed: true });
};

// The player's answer on the Account page: Sync now, or Not now.
export const answerUploadQuestion = (yes) => {
  const account = accountState().account;
  if (!account?.id) return;
  writeChoice(UPLOAD_CHOICE_PREFIX, account.id, yes ? "yes" : "no");
  set({ uploadQuestion: yes ? "" : "later" });
  if (yes) void runSync({ reason: "first upload" });
};

// The player's answer on the Account page.
export const answerKeysQuestion = (yes) => {
  const account = accountState().account;
  if (!account?.id) return;
  writeKeysChoice(account.id, yes ? "yes" : "no");
  set({ keysQuestion: false });
  if (yes) void runSync({ reason: "keys" });
};

// Wires what the device notices by itself, as the game starts: the changes
// that set the mark, and the account coming and going. None of it syncs.
// Safe to call again.
export const startSync = () => {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("oh:turn-complete", markDirty);
  window.addEventListener("oh:achievement-unlocked", markDirty);
  let lastToken = getLibraryState()?.token ?? "";
  subscribeToLibraryState(() => {
    const token = getLibraryState()?.token ?? "";
    if (token === lastToken) return;
    // The catalog's first reading is not a change of the player's.
    const first = !lastToken;
    lastToken = token;
    if (!first) markDirty();
  });
  let shownFor = "";
  const noteAccount = () => {
    const account = accountState();
    if (!account.signedIn) {
      shownFor = "";
      set({ ...INITIAL });
      return;
    }
    const id = `${account.account?.id ?? ""}:${account.vault}`;
    if (id === shownFor) return;
    shownFor = id;
    set({ ...INITIAL, ...remembered(account.account), state: ready() ? "idle" : "locked" });
  };
  window.addEventListener(ACCOUNT_CHANGED_EVENT, noteAccount);
  noteAccount();
};
