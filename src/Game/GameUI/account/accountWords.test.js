/*! Open Historia — the account pages' small decisions: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/account/accountWords.test.js

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boardRows,
  elapsedSince,
  initialOf,
  joinedMonth,
  localDay,
  megabytes,
  nameFits,
  nameLength,
  newestBackupOf,
  passwordIssue,
  profileAchievements,
  recoveryFileText,
  localMoment,
  syncButtonShown,
  syncDot,
  syncPress,
  toSendRows,
  usageShare,
} from "./accountWords.js";
import { restoreReplaced } from "./restoreReplaced.js";
import { callAccountPage, getAccountNotices, recoveryCodeSaved, showGoogleError, showRecoveryCode, takeAccountPageCall, clearGoogleError } from "./accountNotices.js";
import { KEY_SETTINGS_KEYS, SETTINGS_KEYS } from "../../../account/sync/sources.js";

test("a display name is counted in characters, as the cloud counts it", () => {
  assert.equal(nameLength("  Ann  "), 3);
  assert.equal(nameLength("a   b"), 3, "runs of spaces count as one");
  assert.equal(nameLength("𝔸𝔹𝔺"), 3, "a letter outside the basic plane is one character, not two");
  assert.equal(nameFits("Al"), false);
  assert.equal(nameFits("Ali"), true);
  assert.equal(nameFits("x".repeat(24)), true);
  assert.equal(nameFits("x".repeat(25)), false);
});

test("a new password needs ten characters and the same twice", () => {
  assert.equal(passwordIssue("short", "short"), "short");
  assert.equal(passwordIssue("long enough", "long enougH"), "different");
  assert.equal(passwordIssue("long enough", "long enough"), "");
  assert.equal(passwordIssue("long enough"), "", "no confirmation asked: only the length");
});

test("the menu's mark is the first letter of the name, whole", () => {
  assert.equal(initialOf("nicholas"), "N");
  assert.equal(initialOf("  émile"), "É");
  assert.equal(initialOf("émile"), "É", "a letter written as two code points stays one");
  assert.equal(initialOf(""), "");
});

test("how long ago, in the unit a sentence says it in", () => {
  const now = Date.UTC(2026, 11, 2, 12);
  assert.deepEqual(elapsedSince(now - 20_000, now), { unit: "now", count: 0 });
  assert.deepEqual(elapsedSince(now - 3 * 60_000, now), { unit: "minutes", count: 3 });
  assert.deepEqual(elapsedSince(now - 2 * 3_600_000 - 5, now), { unit: "hours", count: 2 });
  assert.deepEqual(elapsedSince(now - 3 * 86_400_000, now), { unit: "days", count: 3 });
  assert.deepEqual(elapsedSince(now + 60_000, now), { unit: "now", count: 0 }, "a clock a little ahead is just now");
});

test("sizes in megabytes, and the share of the account's space", () => {
  assert.equal(megabytes(0), "0");
  assert.equal(megabytes(10_000), "0.1");
  assert.equal(megabytes(12.34 * 1024 * 1024), "12.3");
  assert.equal(megabytes(500 * 1024 * 1024), "500");
  assert.equal(usageShare(50, 200), 0.25);
  assert.equal(usageShare(500, 200), 1);
  assert.equal(usageShare(5, 0), 0, "no quota known: nothing drawn as used");
});

test("the sync dot: accent when synced or syncing, amber when it needs the player, grey otherwise", () => {
  assert.equal(syncDot("idle"), "ok");
  assert.equal(syncDot("syncing"), "busy");
  assert.equal(syncDot("error"), "trouble");
  assert.equal(syncDot("quota"), "trouble");
  assert.equal(syncDot("limit"), "trouble");
  assert.equal(syncDot("full"), "trouble");
  assert.equal(syncDot("off"), "off");
  assert.equal(syncDot("locked"), "off");
  // Something on this device is not synced: the player is the one who syncs it.
  assert.equal(syncDot("idle", { dirty: true }), "due");
  assert.equal(syncDot("idle", { waiting: 1 }), "due");
  assert.equal(syncDot("idle", { never: true }), "due");
  assert.equal(syncDot("syncing", { dirty: true }), "busy");
  assert.equal(syncDot("off", { dirty: true }), "off");
});

test("the Sync button shows when signed in, and only in a build with a cloud", () => {
  assert.equal(syncButtonShown({ offered: true, signedIn: true }), true);
  assert.equal(syncButtonShown({ offered: true, signedIn: false }), false, "signed out: no button");
  assert.equal(syncButtonShown({ offered: false, signedIn: true }), false, "no cloud in this build: no button");
  assert.equal(syncButtonShown({ offered: false, signedIn: false }), false);
  assert.equal(syncButtonShown({}), false);
});

test("a press syncs, unless the Account page has something to settle first", () => {
  assert.equal(syncPress({ vault: "open", state: "idle", uploadQuestion: "" }), "sync");
  assert.equal(syncPress({ vault: "open", state: "error", uploadQuestion: "later" }), "sync");
  assert.equal(syncPress({ vault: "open", state: "limit", uploadQuestion: "" }), "sync");
  assert.equal(syncPress({ vault: "open", state: "syncing", uploadQuestion: "" }), "", "one at a time");
  assert.equal(syncPress({ vault: "locked", state: "locked", uploadQuestion: "" }), "account", "the vault is opened there");
  assert.equal(syncPress({ vault: "none", state: "off", uploadQuestion: "" }), "account");
  assert.equal(syncPress({ vault: "open", state: "idle", uploadQuestion: "ask" }), "account", "the first upload is asked about there");
});

test("what would be sent is listed by kind, in one order, and a moment is said in the player's own format", () => {
  assert.deepEqual(toSendRows({ total: 4, kinds: { settings: 1, game: 2, mods: 1, workshop: 0 } }), [{ kind: "game", count: 2 }, { kind: "settings", count: 1 }, { kind: "mods", count: 1 }]);
  assert.deepEqual(toSendRows(null), []);
  const at = Date.UTC(2027, 0, 15, 12, 0);
  assert.equal(localMoment(at, { locale: "en-US", timeZone: "UTC" }), "January 15, 2027 at 12:00 PM");
  assert.equal(localMoment(at, { locale: "de-DE", timeZone: "UTC" }), "15. Januar 2027 um 12:00");
  assert.equal(localMoment(0), "");
  assert.equal(localMoment("soon"), "");
});

test("days are this device's, from ISO text or the cloud's seconds", () => {
  const at = new Date(2026, 11, 1, 23, 30);
  assert.equal(localDay(at.toISOString()), "1 December 2026");
  assert.equal(localDay(Math.floor(at.getTime() / 1000)), "1 December 2026");
  assert.equal(localDay("not a date"), "");
  assert.equal(joinedMonth("2026-12"), "December 2026");
  assert.equal(joinedMonth("December"), "");
});

test("a board's rows: the player's own marked, rows without a name left out", () => {
  const leaderboard = { boards: { turns: [
    { rank: 1, id: "a1", name: "Ann", value: 120, v: 4 },
    { rank: 2, id: "a2", name: "Bo", value: 90, v: 0 },
    { rank: 3, id: "a3", name: "", value: 5 },
  ] } };
  const rows = boardRows(leaderboard, "turns", "a2");
  assert.deepEqual(rows.map((row) => [row.rank, row.name, row.own, row.version]), [[1, "Ann", false, 4], [2, "Bo", true, 0]]);
  assert.deepEqual(boardRows(leaderboard, "imports", "a2"), []);
  assert.deepEqual(boardRows(null, "turns"), []);
  assert.equal(boardRows(leaderboard, "turns", "")[0].own, false, "signed out: nobody's row is marked");
});

test("a profile's achievements: newest first, a scenario's as its author wrote them, a hidden one not named", () => {
  const globals = [
    { id: "first-game", icon: "flag", hidden: false },
    { id: "secret-one", icon: "star", hidden: true },
    { id: "long-haul", icon: "hourglass", hidden: false },
  ];
  const profile = {
    achievements: {
      unlocked: [
        { key: "global:first-game", title: "First game", description: "Start a game.", icon: "flag", at: "2026-11-01T10:00:00Z" },
        { key: "scenario:abc:won", title: "Won it", description: "Author's words.", icon: "", at: "2026-11-20T10:00:00Z", scenario: "Habsburg Ascendant" },
      ],
      progress: [
        { key: "global:long-haul", title: "Long haul", description: "Play 100 turns.", icon: "", value: 25, target: 100 },
        { key: "global:secret-one", title: "Spoiler", description: "Spoiler.", icon: "", value: 3, target: 4 },
        { key: "global:broken", title: "No target", value: 1, target: 0 },
      ],
      globalTotal: 3,
    },
  };
  const out = profileAchievements(profile, globals);
  assert.deepEqual(out.unlocked.map((entry) => [entry.key, entry.authored, entry.scenario]), [["scenario:abc:won", true, "Habsburg Ascendant"], ["global:first-game", false, ""]]);
  assert.deepEqual(out.progress.map((entry) => [entry.key, entry.secret, entry.share]), [["global:secret-one", true, 0.75], ["global:long-haul", false, 0.25]]);
  assert.equal(out.progress[1].icon, "hourglass", "the icon comes from the game's own list when the profile has none");
  assert.equal(out.globalUnlocked, 1);
  assert.equal(out.globalTotal, 3);
  assert.deepEqual(profileAchievements(null), { unlocked: [], progress: [], globalUnlocked: 0, globalTotal: 0 });
});

test("the newest kept copy of a kind is the one offered back", () => {
  const backups = [
    { kind: "settings", at: "2026-11-01T00:00:00Z", value: { local: { a: "1" } } },
    { kind: "keys", at: "2026-11-05T00:00:00Z", value: { api_provider: "x" } },
    { kind: "settings", at: "2026-11-03T00:00:00Z", value: { local: { a: "2" } } },
    { kind: "settings", at: "2026-11-09T00:00:00Z", value: null },
  ];
  assert.equal(newestBackupOf(backups, "settings").value.local.a, "2");
  assert.equal(newestBackupOf(backups, "keys").value.api_provider, "x");
  assert.equal(newestBackupOf([], "keys"), null);
  assert.equal(newestBackupOf("junk", "keys"), null);
});

test("the recovery file says what the code is, and holds it", () => {
  const text = recoveryFileText("ABCD-EFGH", { email: "me@example.com" });
  assert.match(text, /Recovery code: ABCD-EFGH/);
  assert.match(text, /Account: me@example\.com/);
  assert.doesNotMatch(recoveryFileText("ABCD"), /Account:/);
});

const memoryStorage = (initial = {}) => {
  const memory = new Map(Object.entries(initial));
  return {
    memory,
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: (key) => memory.delete(key),
  };
};

test("restoring settings writes back exactly the kept ones, and the interface settings through /api", async () => {
  const [kept, dropped] = SETTINGS_KEYS;
  const storage = memoryStorage({ [kept]: "theirs", [dropped]: "theirs", "not-a-setting": "mine" });
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, ...options });
    return { ok: true };
  };
  await restoreReplaced({ kind: "settings", value: { ui: { scale: 1.1 }, local: { [kept]: "mine" } } }, { storage, fetchImpl });
  assert.equal(storage.memory.get(kept), "mine");
  assert.equal(storage.memory.has(dropped), false, "a setting this device did not have is removed, as sync itself would");
  assert.equal(storage.memory.get("not-a-setting"), "mine", "nothing outside the list is touched");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/ui-settings");
  assert.equal(calls[0].method, "PUT");
  assert.deepEqual(JSON.parse(calls[0].body), { scale: 1.1 });
});

test("restoring AI keys touches only the keys' list and asks no server", async () => {
  const [connections, provider] = KEY_SETTINGS_KEYS;
  const storage = memoryStorage({ [connections]: "theirs", [provider]: "theirs" });
  let asked = 0;
  await restoreReplaced({ kind: "keys", value: { [connections]: "mine" } }, { storage, fetchImpl: async () => { asked += 1; return { ok: true }; } });
  assert.equal(storage.memory.get(connections), "mine");
  assert.equal(storage.memory.has(provider), false);
  assert.equal(asked, 0);
  await assert.rejects(restoreReplaced(null, { storage }));
  await assert.rejects(restoreReplaced({ kind: "games", value: {} }, { storage }));
  await assert.rejects(
    restoreReplaced({ kind: "settings", value: { ui: {}, local: {} } }, { storage, fetchImpl: async () => ({ ok: false }) }),
    "an interface write the store refused is said, not swallowed",
  );
});

test("the Account page is called once per notice, however often the menu asks", () => {
  takeAccountPageCall();
  showRecoveryCode("AAAA-BBBB");
  assert.equal(getAccountNotices().recoveryCode, "AAAA-BBBB");
  assert.equal(takeAccountPageCall(), true);
  assert.equal(takeAccountPageCall(), false, "a remounted menu does not open the page again");
  assert.equal(getAccountNotices().recoveryCode, "AAAA-BBBB", "the code stays until it is saved");
  recoveryCodeSaved();
  assert.equal(getAccountNotices().recoveryCode, "");
  assert.equal(takeAccountPageCall(), false, "saving it calls nothing");
  showRecoveryCode("");
  assert.equal(takeAccountPageCall(), false, "no code, no call");
  callAccountPage();
  assert.equal(takeAccountPageCall(), true);
  showGoogleError("Google sign-in was cancelled.");
  assert.equal(getAccountNotices().googleError, "Google sign-in was cancelled.");
  assert.equal(takeAccountPageCall(), true);
  clearGoogleError();
  assert.equal(getAccountNotices().googleError, "");
});
