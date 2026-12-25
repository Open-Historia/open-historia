/*! Open Historia — sync runs when the player presses Sync, and never by itself: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/status.test.js
//
// The owner's decision: "manual sync button that appears when logged in". The
// cloud is Cloudflare's free plan, and thousands of players syncing by
// themselves do not fit in it. These fail if any automatic trigger comes back.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

const { CloudError, ACCOUNT_CHANGED_EVENT } = await import("../session.js");
const { QuotaError } = await import("./errors.js");
const status = await import("./status.js");

// A browser's window and document, as far as startSync listens to them (made
// after the game's modules loaded: they are read in node, as the tests run).
globalThis.window = new EventTarget();
globalThis.document = Object.assign(new EventTarget(), { visibilityState: "visible" });

const memory = () => {
  const map = new Map();
  return { getItem: (key) => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key), map };
};

// An account signed in with its vault open, and an engine that only counts.
const world = ({ changes = { total: 0, kinds: {}, first: false }, outcome = {}, firstSync = false } = {}) => {
  const state = { signedIn: true, vault: "open", account: { id: "a1", displayName: "Ada" } };
  const calls = { run: [], local: 0 };
  const engine = {
    run: async (options = {}) => {
      calls.run.push(options);
      if (engine.fail) throw engine.fail;
      await engine.gate;
      return { applied: 0, pushed: 0, notes: [], waiting: 0, usage: { used: 10, quota: 100 }, ...(typeof outcome === "function" ? outcome(options) : outcome) };
    },
    localChanges: async () => {
      calls.local += 1;
      return engine.changes;
    },
    changes,
    gate: null,
    fail: null,
  };
  const storage = memory();
  status.__resetSyncForTests();
  status.__setSyncTestHooks({ account: () => state, engine: async () => ({ engine, firstSync, keysChoice: "yes" }), storage });
  return { state, calls, engine, storage };
};

// --- Nothing syncs by itself -------------------------------------------------------------

test("no sync without a press: starting, signing in, changes, the menu, putting the game away and time passing start none", async () => {
  const { calls, state } = world();
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    status.startSync();
    // Signed in, and the vault opened.
    window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
    // A time skip, an achievement.
    window.dispatchEvent(new CustomEvent("oh:turn-complete", { detail: { skip: true } }));
    window.dispatchEvent(new Event("oh:achievement-unlocked"));
    // The game put away and brought back.
    document.visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));
    document.visibilityState = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
    // Two days pass.
    mock.timers.tick(48 * 3600 * 1000);
    await new Promise((resolve) => setImmediate(resolve));
    // Signing out and in again.
    state.signedIn = false;
    window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
    state.signedIn = true;
    window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
    mock.timers.tick(48 * 3600 * 1000);
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    mock.timers.reset();
  }
  assert.equal(calls.run.length, 0, "no sync ran");
  assert.equal(status.getSyncStatus().state, "idle");
  // The press, and only the press.
  await status.syncNow();
  assert.equal(calls.run.length, 1);
  assert.deepEqual(calls.run[0], { retryFailed: true, push: true });
});

test("no sync without a press: nothing in the game calls for one outside a button, and status.js has no timer", () => {
  const source = read("src/account/sync/status.js");
  const code = source.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
  for (const banned of ["setTimeout", "setInterval", "visibilitychange", "pagehide", "requestIdleCallback", "addEventListener(\"online\"", "addEventListener(\"focus\""]) {
    assert.ok(!code.includes(banned), `status.js does not use ${banned}`);
  }
  // A sync is started in three places: the Sync button and the two answers.
  const starts = [...code.matchAll(/runSync\(\{ reason: "([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(starts.sort(), ["first upload", "keys", "the Sync button"]);
  // And each of those is called from a click, nowhere else.
  const sources = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(file);
      else if (/\.(jsx?|tsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) sources.push(file);
    }
  };
  walk("src");
  walk("electron");
  for (const file of sources) {
    if (file === "src/account/sync/status.js") continue;
    const text = read(file);
    assert.ok(!/\bnoteMainMenu\b|\bSYNC_EVERY_MS\b|\brunSync\b/.test(text), `${file} does not ask for a sync by itself`);
    for (const match of text.matchAll(/\b(syncNow|answerUploadQuestion|answerKeysQuestion)\(/g)) {
      // On the line of an onClick, or inside the button's own `press`.
      const before = text.slice(Math.max(0, match.index - 500), match.index);
      const inClick = /onClick=\{[^\n]*$/.test(before) || /const press = \(\) => \{\r?\n(?: {4}[^\n]*\n)*[^\n]*$/.test(before);
      assert.ok(inClick, `${file}: ${match[1]} is called from a click`);
    }
  }
});

test("a press during a sync is that sync, not a second one", async () => {
  const { calls, engine } = world();
  let open;
  engine.gate = new Promise((resolve) => {
    open = resolve;
  });
  const first = status.syncNow();
  const second = status.syncNow();
  assert.equal(status.getSyncStatus().state, "syncing");
  open();
  await Promise.all([first, second]);
  assert.equal(calls.run.length, 1);
  assert.equal(status.getSyncStatus().state, "idle");
});

// --- What the device says without asking the cloud ----------------------------------------

test("a change on this device sets a mark, kept on the device, and asks the cloud nothing", async () => {
  const { calls, storage, engine, state } = world();
  status.startSync();
  window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
  assert.equal(status.getSyncStatus().dirty, false);
  window.dispatchEvent(new CustomEvent("oh:turn-complete", { detail: { skip: true } }));
  assert.equal(status.getSyncStatus().dirty, true);
  assert.equal(storage.getItem("oh:sync:dirty:v1:a1"), "1");
  assert.equal(calls.run.length, 0);
  // The mark is the account's on this device: still there when the account
  // comes back (the game opened again, or signed out and in).
  state.signedIn = false;
  window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
  assert.equal(status.getSyncStatus().dirty, false);
  state.signedIn = true;
  window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
  assert.equal(status.getSyncStatus().dirty, true);
  // The device looks at what changed: two games and the settings to send.
  engine.changes = { total: 3, kinds: { game: 2, settings: 1 }, first: false };
  await status.checkLocal();
  assert.deepEqual(status.getSyncStatus().toSend, { total: 3, kinds: { game: 2, settings: 1 } });
  assert.equal(calls.run.length, 0, "looking is not syncing");
  // After the press nothing is left, and the mark is gone.
  engine.changes = { total: 0, kinds: {}, first: false };
  await status.syncNow();
  assert.equal(status.getSyncStatus().dirty, false);
  assert.equal(storage.getItem("oh:sync:dirty:v1:a1"), null);
  assert.ok(Number(storage.getItem("oh:sync:last:v1:a1")) > 0, "when it last synced is kept too");
});

test("a mark that turns out to be nothing is taken back by a look", async () => {
  const { engine, storage } = world();
  status.startSync();
  window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
  window.dispatchEvent(new Event("oh:achievement-unlocked"));
  assert.equal(status.getSyncStatus().dirty, true);
  engine.changes = { total: 0, kinds: {}, first: false };
  await status.checkLocal();
  assert.equal(status.getSyncStatus().dirty, false);
  assert.equal(storage.getItem("oh:sync:dirty:v1:a1"), null);
});

test("signed out, or with the vault closed, there is nothing to press and nothing is marked", async () => {
  const { state, calls } = world();
  state.vault = "locked";
  status.markDirty();
  assert.equal(status.getSyncStatus().dirty, false);
  assert.equal(await status.checkLocal(), null);
  assert.equal(await status.syncNow(), null);
  assert.equal(status.getSyncStatus().state, "locked");
  state.signedIn = false;
  assert.equal(await status.syncNow(), null);
  assert.equal(status.getSyncStatus().state, "off");
  assert.equal(calls.run.length, 0);
  assert.equal(calls.local, 0);
});

// --- What a press tells the player -------------------------------------------------------

test("the result says what came down, what went up and what was kept as a copy", async () => {
  const { engine } = world({ outcome: { applied: 2, pushed: 3, waiting: 1, notes: [{ kind: "game", name: "Rome", copy: "Rome (from Desktop app on Windows)", conflict: true }, { kind: "game", name: "Carthage", heldBack: true }] } });
  engine.changes = { total: 1, kinds: { game: 1 }, first: false };
  await status.syncNow();
  const now = status.getSyncStatus();
  assert.equal(now.state, "idle");
  assert.deepEqual({ received: now.result.received, sent: now.result.sent, copies: now.result.copies }, { received: 2, sent: 3, copies: [{ name: "Rome", copy: "Rome (from Desktop app on Windows)" }] });
  assert.deepEqual([now.result.linked, now.result.changed, now.result.missed], [0, 0, 0]);
  assert.ok(now.result.at > 0 && now.lastSyncAt === now.result.at);
  // What could not go because a game is open is still marked as not synced.
  assert.equal(now.waiting, 1);
  assert.equal(now.dirty, true);
  assert.deepEqual(now.toSend, { total: 1, kinds: { game: 1 } });
});

test("a sync the day's budget refuses says when to press again; full storage and a full account say so", async () => {
  const { engine } = world();
  const midnight = (Math.floor(Date.now() / 86_400_000) + 1) * 86_400;
  engine.fail = new CloudError(429, "sync-daily-limit", "This account has synced as much as it can today. Nothing on this device is lost.", { retryAt: midnight });
  await status.syncNow();
  assert.deepEqual([status.getSyncStatus().state, status.getSyncStatus().retryAt], ["limit", midnight * 1000]);
  assert.match(status.getSyncStatus().message, /as much as it can today/);
  for (const code of ["sync-daily-limit-network", "sync-busy"]) assert.equal(status.failureOf(new CloudError(429, code, "x", { retryAt: midnight })).retryAt, midnight * 1000);
  // The next press clears it.
  engine.fail = null;
  await status.syncNow();
  assert.deepEqual([status.getSyncStatus().state, status.getSyncStatus().retryAt, status.getSyncStatus().message], ["idle", 0, ""]);
  assert.equal(status.failureOf(new CloudError(507, "storage-full", "The space Open Historia has for synced things is full for now, for everyone.")).state, "full");
  assert.deepEqual(status.failureOf(new QuotaError(90, 100)), { state: "quota", message: "Your synced things have reached your account's space. Delete some old games or scenarios, or leave some out.", used: 90, quota: 100 });
  assert.deepEqual(status.failureOf(new TypeError("Failed to fetch")), { state: "error", message: "Failed to fetch" });
});

test("the first press on a device with things of its own only receives, and asks before anything goes up", async () => {
  const { calls, storage } = world({ firstSync: true, outcome: (options) => (options.push === false ? { applied: 4, own: { game: 2, settings: 1 } } : { pushed: 3 }) });
  await status.syncNow();
  assert.deepEqual(calls.run.map((options) => options.push), [false], "a run that only receives");
  assert.equal(status.getSyncStatus().uploadQuestion, "ask");
  assert.equal(status.getSyncStatus().result.received, 4);
  // Pressed again before answering: still only receives.
  await status.syncNow();
  assert.deepEqual(calls.run.map((options) => options.push), [false, false]);
  // "Not now": the device only receives from here on, and says so after a restart.
  status.answerUploadQuestion(false);
  assert.equal(status.getSyncStatus().uploadQuestion, "later");
  assert.equal(calls.run.length, 2);
  assert.equal(storage.getItem("oh:sync:upload:v1:a1"), "no");
  // "Sync now": that answer is a press.
  status.answerUploadQuestion(true);
  await new Promise((resolve) => setImmediate(resolve));
  await status.syncNow();
  assert.equal(calls.run.at(-1).push, true);
  assert.equal(status.getSyncStatus().uploadQuestion, "");
});

test("a new device with nothing of its own receives and then syncs both ways, in one press", async () => {
  const { calls } = world({ firstSync: true, outcome: (options) => (options.push === false ? { applied: 5, own: { settings: 1 } } : { applied: 0, pushed: 1 }) });
  await status.syncNow();
  assert.deepEqual(calls.run.map((options) => options.push), [false, undefined]);
  assert.deepEqual([status.getSyncStatus().result.received, status.getSyncStatus().result.sent], [5, 1]);
});
