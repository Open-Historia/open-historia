/*! Open Historia — an emergency update found while the game is open: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/emergencyUpdate.test.js
//
// The flow the page runs (runtime/emergencyUpdate.js), each build's way of
// taking the update (runtime/emergencyInstall.js), the website's mark
// (scripts/emergency-update.mjs), and the screen and its wiring read as text.
// The rule itself is tested with the desktop's copy of it, in
// server/emergencyUpdate.test.js.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  EMERGENCY_RELOAD_KEY,
  EMERGENCY_RELOAD_LIMIT,
  createEmergencyUpdate,
  emergencyReloads,
  recordEmergencyReload,
  registerUpdateGuard,
} from "./emergencyUpdate.js";
import { createAppInstall, createDesktopInstall, createWebInstall, desktopUpdaterSeesUpdate } from "./emergencyInstall.js";
import { parseUpdateManifest } from "./appUpdate.js";
import { rewriteFeed, webEmergencyField } from "../../scripts/emergency-update.mjs";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const tick = () => new Promise((resolve) => setImmediate(resolve));

// A clock the test moves, and waits it lets go by hand.
const fakeTime = () => {
  let now = 0;
  const waits = [];
  return {
    now: () => now,
    wait: (ms) => new Promise((resolve) => { waits.push({ ms, resolve: () => { now += ms; resolve(); } }); }),
    waits,
    // Lets the oldest pending wait of `ms` go.
    pass: async (ms) => {
      const at = waits.findIndex((entry) => entry.ms === ms);
      assert.ok(at >= 0, `a wait of ${ms} ms is pending`);
      waits.splice(at, 1)[0].resolve();
      await tick();
    },
  };
};

test("mid-game: the turn in progress is let finish, the game is saved, and only then is the update taken", async () => {
  const time = fakeTime();
  const order = [];
  let turnRunning = true;
  const flow = createEmergencyUpdate({
    guardList: () => [
      { busy: () => turnRunning },
      { save: async () => { order.push("saved the game"); } },
      { save: async () => { order.push("saved the profile"); } },
    ],
    install: async () => { order.push("installed"); return "restarting"; },
    onState: (state) => order.push(state.stage),
    wait: time.wait,
    now: time.now,
    busyPollMs: 1000,
  });
  const running = flow.start();
  await tick();
  assert.deepEqual(order, ["waiting"], "nothing is saved or installed while the turn is being written");
  await time.pass(1000);
  assert.deepEqual(order, ["waiting"]);
  turnRunning = false;
  await time.pass(1000);
  await running;
  assert.deepEqual(order, ["waiting", "saving", "saved the game", "saved the profile", "updating", "installed", "restarting"]);
});

test("mid-game: with nothing running the game is saved and updated at once, without asking", async () => {
  const stages = [];
  const flow = createEmergencyUpdate({
    guardList: () => [{ busy: () => false, save: async () => { stages.push("saved"); } }],
    install: async ({ forced, onProgress }) => { onProgress(41.6); assert.equal(forced, false); return "restarting"; },
    onState: (state) => stages.push(state.percent === undefined ? state.stage : `${state.stage} ${state.percent}`),
  });
  await flow.start();
  assert.deepEqual(stages, ["saving", "saved", "updating 0", "updating 42", "restarting"]);
});

test("mid-game: a turn that never ends does not hold the update for ever", async () => {
  const time = fakeTime();
  const stages = [];
  const logged = [];
  const flow = createEmergencyUpdate({
    guardList: () => [{ busy: () => true }],
    install: async () => "restarting",
    onState: (state) => stages.push(state.stage),
    wait: time.wait,
    now: time.now,
    busyPollMs: 1000,
    busyLimitMs: 3000,
    log: (message) => logged.push(message),
  });
  const running = flow.start();
  await tick();
  await time.pass(1000);
  await time.pass(1000);
  await time.pass(1000);
  await running;
  assert.deepEqual(stages, ["waiting", "saving", "updating", "restarting"]);
  assert.match(logged[0], /did not end in time/);
});

test("mid-game: a part that fails to save, or never finishes saving, does not stop the others or the update", async () => {
  const time = fakeTime();
  const saved = [];
  const flow = createEmergencyUpdate({
    guardList: () => [
      { save: async () => { throw new Error("disk full"); } },
      { save: () => new Promise(() => {}) },
      { save: async () => { saved.push("the rest"); } },
      { busy: () => { throw new Error("a broken guard"); } },
    ],
    install: async () => "restarting",
    wait: time.wait,
    now: time.now,
    saveLimitMs: 15_000,
  });
  const running = flow.start();
  await tick();
  assert.deepEqual(saved, ["the rest"]);
  // Each save is raced against the limit; the one that hangs is given up on.
  while (time.waits.length) await time.pass(15_000);
  await running;
});

test("mid-game: a failed update says why, retries by itself and on Retry, and never offers the game", async () => {
  const time = fakeTime();
  const states = [];
  let attempts = 0;
  let saves = 0;
  const flow = createEmergencyUpdate({
    guardList: () => [{ save: async () => { saves += 1; } }],
    install: async ({ forced }) => {
      attempts += 1;
      assert.equal(forced, attempts > 1, "a retry is told it is one");
      if (attempts < 3) throw new Error("the server answered 503");
      return "restarting";
    },
    onState: (state) => states.push(state),
    wait: time.wait,
    now: time.now,
    retryMs: 60_000,
  });
  const running = flow.start();
  await tick();
  assert.deepEqual(states.at(-1), { stage: "failed", error: "the server answered 503" });
  // By itself, after the pause.
  await time.pass(60_000);
  assert.equal(attempts, 2);
  assert.equal(states.at(-1).stage, "failed");
  // And at once on Retry.
  await flow.retry();
  await running;
  assert.equal(attempts, 3);
  assert.equal(states.at(-1).stage, "restarting");
  assert.equal(saves, 1, "the game was saved once, before the first attempt; it is covered from then on");
  const offered = new Set(states.map((state) => state.stage));
  assert.deepEqual([...offered].sort(), ["failed", "restarting", "saving", "updating"], "no stage hands the game back");
});

test("mid-game: where the player has to finish the install the flow waits for them, and Retry opens it again", async () => {
  const stages = [];
  let installs = 0;
  const flow = createEmergencyUpdate({
    guardList: () => [],
    install: async () => { installs += 1; return "manual"; },
    onState: (state) => stages.push(state.stage),
  });
  await flow.start();
  assert.equal(stages.at(-1), "manual");
  await flow.retry();
  assert.equal(installs, 2);
  assert.equal(stages.at(-1), "manual");
});

test("mid-game: the owner taking the mark back stops it; nothing more is said or installed", async () => {
  const time = fakeTime();
  const stages = [];
  let installs = 0;
  const flow = createEmergencyUpdate({
    guardList: () => [{ busy: () => true }],
    install: async () => { installs += 1; return "restarting"; },
    onState: (state) => stages.push(state.stage),
    wait: time.wait,
    now: time.now,
  });
  const running = flow.start();
  await tick();
  flow.stop();
  await time.pass(1000);
  await running;
  assert.deepEqual(stages, ["waiting"]);
  assert.equal(installs, 0);
});

test("the game's parts register what an update must wait for and save", async () => {
  const seen = [];
  const forget = registerUpdateGuard({ busy: () => false, save: async () => { seen.push("saved"); } });
  const flow = createEmergencyUpdate({ install: async () => "restarting" });
  await flow.start();
  assert.deepEqual(seen, ["saved"]);
  forget();
  await createEmergencyUpdate({ install: async () => "restarting" }).start();
  assert.deepEqual(seen, ["saved"], "a guard taken back is not asked again");
  assert.equal(typeof registerUpdateGuard(null), "function");
  // The single-player game, the account's statistics, the achievements and a shared game each register their own.
  assert.match(read("../main.jsx"), /registerUpdateGuard\(\{ busy: isGenerating \}\);/);
  assert.match(read("../account/stats.js"), /registerUpdateGuard\(\{ save: \(\) => flushStats\(\) \}\);/);
  assert.match(read("./achievements/profileStore.js"), /registerUpdateGuard\(\{ save: \(\) => flushAchievementProfile\(\) \}\);/);
});

// --- each build's way of taking it -------------------------------------------

const desktopServer = (script) => {
  const calls = [];
  let step = 0;
  const fetchImpl = async (address, options = {}) => {
    calls.push(`${options.method || "GET"} ${address}`);
    if (address === "/api/app-update/status") {
      const status = script[Math.min(step, script.length - 1)];
      step += 1;
      return { ok: true, json: async () => ({ supported: true, ...status }) };
    }
    return { ok: true, json: async () => ({}) };
  };
  return { calls, fetchImpl };
};

test("desktop: the app's own updater downloads the update and restarts into it, with nothing pressed", async () => {
  const server = desktopServer([{ state: "idle" }, { state: "checking" }, { state: "downloading", percent: 40 }, { state: "ready", percent: 100 }]);
  const progress = [];
  const install = createDesktopInstall({ auto: true, fetchImpl: server.fetchImpl, wait: async () => {} });
  assert.equal(await install({ onProgress: (percent) => progress.push(percent) }), "restarting");
  assert.deepEqual(server.calls, [
    "GET /api/app-update/status",
    "POST /api/app-update/download",
    "GET /api/app-update/status",
    "GET /api/app-update/status",
    "GET /api/app-update/status",
    "POST /api/app-update/restart",
  ]);
  assert.deepEqual(progress.filter((value) => value !== undefined), [40]);
});

test("desktop: a download already under way is followed, and one already downloaded is restarted into", async () => {
  const underway = desktopServer([{ state: "downloading", percent: 70 }, { state: "ready" }]);
  assert.equal(await createDesktopInstall({ auto: true, fetchImpl: underway.fetchImpl, wait: async () => {} })(), "restarting");
  assert.ok(!underway.calls.includes("POST /api/app-update/download"), "no second download beside the first");
  const ready = desktopServer([{ state: "ready" }]);
  assert.equal(await createDesktopInstall({ auto: true, fetchImpl: ready.fetchImpl, wait: async () => {} })(), "restarting");
  assert.deepEqual(ready.calls, ["GET /api/app-update/status", "POST /api/app-update/restart"]);
});

test("desktop: an updater that fails or finds nothing is a failure to retry, never a way into the game", async () => {
  const failing = desktopServer([{ state: "idle" }, { state: "error", error: "ENOSPC: no space left on device" }]);
  await assert.rejects(createDesktopInstall({ auto: true, fetchImpl: failing.fetchImpl, wait: async () => {} })(), /ENOSPC/);
  const nothing = desktopServer([{ state: "idle" }, { state: "none", error: "No newer version in the update feed." }]);
  await assert.rejects(createDesktopInstall({ auto: true, fetchImpl: nothing.fetchImpl, wait: async () => {} })(), /No newer version/);
  const offline = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(createDesktopInstall({ auto: true, fetchImpl: offline, wait: async () => {} })(), /Failed to fetch/);
});

// The feed is one file for Windows, macOS and Linux; each system's build is
// published by its own job. A system whose build is not there yet (or whose
// job failed) has nothing to install, and must not be locked out.
test("desktop: the game is covered only once the app's own updater sees the update too", async () => {
  const quiet = { wait: async () => {} };
  const notYet = desktopServer([{ state: "idle" }, { state: "checking" }, { state: "none" }]);
  assert.equal(await desktopUpdaterSeesUpdate({ fetchImpl: notYet.fetchImpl, ...quiet }), false, "this system's build is not published: not an emergency here yet");
  assert.ok(notYet.calls.includes("POST /api/app-update/download"), "the updater was asked to look");

  const found = desktopServer([{ state: "none" }, { state: "checking" }, { state: "downloading", percent: 3 }]);
  assert.equal(await desktopUpdaterSeesUpdate({ fetchImpl: found.fetchImpl, ...quiet }), true);

  for (const state of ["ready", "available", "downloading"]) {
    const already = desktopServer([{ state }]);
    assert.equal(await desktopUpdaterSeesUpdate({ fetchImpl: already.fetchImpl, ...quiet }), true);
    assert.deepEqual(already.calls, ["GET /api/app-update/status"], `${state}: nothing more is asked`);
  }

  // A failure to look is not a "no": the feed named the update, and the screen says what failed.
  const failing = desktopServer([{ state: "idle" }, { state: "error", error: "net::ERR_CONNECTION_RESET" }]);
  assert.equal(await desktopUpdaterSeesUpdate({ fetchImpl: failing.fetchImpl, ...quiet }), true);

  // Still looking after the limit: not known, so not covered; the next check asks again.
  const slow = desktopServer([{ state: "idle" }, { state: "checking" }]);
  assert.equal(await desktopUpdaterSeesUpdate({ fetchImpl: slow.fetchImpl, polls: 3, ...quiet }), false);

  // A build with no updater has only the installer's download: the screen offers that.
  const none = async () => ({ ok: true, json: async () => ({ supported: false }) });
  assert.equal(await desktopUpdaterSeesUpdate({ fetchImpl: none, ...quiet }), true);

  // The update service cannot be asked at all: nothing is learned, and nothing changes.
  await assert.rejects(desktopUpdaterSeesUpdate({ fetchImpl: async () => { throw new TypeError("Failed to fetch"); }, ...quiet }), /Failed to fetch/);
  await assert.rejects(desktopUpdaterSeesUpdate({ fetchImpl: async () => ({ ok: false }), ...quiet }), /did not answer/);

  const banner = read("./AppUpdateBanner.jsx");
  assert.match(banner, /const seen = sameAsUnderWay \|\| !found\.auto \|\| await desktopUpdaterSeesUpdate\(\);/);
});

test("desktop: a build that cannot install by itself asks the player to run the installer", async () => {
  const none = [];
  assert.equal(await createDesktopInstall({ auto: false, fetchImpl: async (address) => { none.push(address); } })(), "manual");
  assert.deepEqual(none, []);
});

const memoryStorage = () => {
  const values = new Map();
  return { getItem: (key) => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)) };
};

test("website: the page reloads onto the new build; one that keeps landing on the old bundle stops looping and says so", async () => {
  const storage = memoryStorage();
  let reloads = 0;
  const install = createWebInstall({ build: "1765132200000", storage, reload: async () => { reloads += 1; } });
  for (let attempt = 0; attempt < EMERGENCY_RELOAD_LIMIT; attempt += 1) assert.equal(await install(), "restarting");
  assert.equal(reloads, EMERGENCY_RELOAD_LIMIT);
  await assert.rejects(install(), /keeps loading the old version/);
  assert.equal(reloads, EMERGENCY_RELOAD_LIMIT, "no reload loop");
  // Retry, and the automatic retry, reload again.
  assert.equal(await install({ forced: true }), "restarting");
  assert.equal(reloads, EMERGENCY_RELOAD_LIMIT + 1);
  // Another build starts from nothing.
  assert.equal(emergencyReloads(storage.getItem(EMERGENCY_RELOAD_KEY), "1765139999999"), 0);
  assert.equal(emergencyReloads("not json", "1"), 0);
  assert.equal(emergencyReloads(recordEmergencyReload(recordEmergencyReload(null, "7"), "7"), "7"), 2);
  // Storage that throws counts nothing, and the page still reloads.
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(await createWebInstall({ build: "1", storage: broken, reload: async () => {} })(), "restarting");
});

test("Android: the app downloads the update and opens Android's installer; the player confirms there", async () => {
  const asked = [];
  const install = createAppInstall({
    apk: "https://example.test/open-historia.apk",
    build: 57,
    canInstall: () => true,
    installUpdate: async (apk, { build, onProgress }) => { asked.push([apk, build]); onProgress(100); },
    openInBrowser: () => { throw new Error("not the browser"); },
  });
  const progress = [];
  assert.equal(await install({ onProgress: (percent) => progress.push(percent) }), "manual", "it is not installed until the player confirms");
  assert.deepEqual(asked, [["https://example.test/open-historia.apk", 57]]);
  assert.deepEqual(progress, [100]);
});

test("Android: where the app cannot open the installer, or its download failed, the phone's browser fetches the update", async () => {
  const opened = [];
  const noPlugin = createAppInstall({ apk: "https://example.test/a.apk", build: 57, canInstall: () => false, installUpdate: async () => {}, openInBrowser: (address) => opened.push(address) });
  assert.equal(await noPlugin(), "manual");
  let downloads = 0;
  const failing = createAppInstall({
    apk: "https://example.test/b.apk",
    build: 57,
    canInstall: () => true,
    installUpdate: async () => { downloads += 1; throw new Error("the download stopped"); },
    openInBrowser: (address) => opened.push(address),
  });
  await assert.rejects(failing(), /the download stopped/);
  assert.equal(await failing({ forced: true }), "manual");
  assert.equal(downloads, 1);
  assert.deepEqual(opened, ["https://example.test/a.apk", "https://example.test/b.apk"]);
  await assert.rejects(createAppInstall({ apk: "", build: 57, canInstall: () => true, installUpdate: async () => {}, openInBrowser: () => {} })(), /names no download/);
});

test("the Android feed's mark reaches the page only as the structured field", () => {
  assert.deepEqual(parseUpdateManifest({ build: 57, apk: "a", notes: "n", emergency: { minSafeBuild: 57 } }), { build: 57, apk: "a", notes: "n", emergency: { minSafeBuild: "57" } });
  assert.deepEqual(parseUpdateManifest({ build: 57, apk: "a", notes: "emergency", emergency: "yes" }), { build: 57, apk: "a", notes: "emergency" });
  assert.deepEqual(parseUpdateManifest({ build: 57 }), { build: 57, apk: "", notes: "" }, "an old feed is as it was");
});

// --- the website's mark, and the release feeds' ------------------------------

test("the website's mark is a moment: builds made before it must reload, and a mark that cannot be honoured fails the build", () => {
  const made = Date.parse("2026-12-07T19:00:00.000Z");
  assert.deepEqual(webEmergencyField('{ "minSafeTime": null }', made), {});
  assert.deepEqual(webEmergencyField("{}", made), {});
  assert.deepEqual(webEmergencyField('{ "minSafeTime": "2026-12-07T18:30:00.000Z" }', made), { emergency: { minSafeBuild: String(Date.parse("2026-12-07T18:30:00.000Z")) } });
  assert.deepEqual(webEmergencyField('{ "minSafeTime": "2026-12-07T19:00:00Z" }', made), { emergency: { minSafeBuild: String(made) } }, "the build made at that moment is the safe one");
  assert.throws(() => webEmergencyField('{ "minSafeTime": "2026-12-08T00:00:00.000Z" }', made), /in the future/);
  assert.throws(() => webEmergencyField('{ "minSafeTime": "yesterday" }', made), /must be null or a UTC time/);
  assert.throws(() => webEmergencyField('{ "minSafeTime": true }', made), /must be null or a UTC time/);
  assert.throws(() => webEmergencyField('{ "minSafeTime": "2026-12-07 18:30" }', made), /must be null or a UTC time/);
  assert.throws(() => webEmergencyField("not json", made), /is not JSON/);
  assert.throws(() => webEmergencyField("[]", made), /must be an object/);
  // What is committed says no emergency, and the build reads that file.
  assert.deepEqual(JSON.parse(read("../../scripts/web-emergency.json")), { minSafeTime: null });
  const vite = read("../../vite.config.ts");
  assert.match(vite, /JSON\.stringify\(\{ build: WEB_BUILD_ID, \.\.\.webEmergencyField\(fs\.readFileSync\(WEB_EMERGENCY_FILE, 'utf8'\), WEB_BUILD_ID\) \}\)/);
});

test("a release's feed: marked, carried over by an ordinary release, cleared", () => {
  const published = rewriteFeed({ build: "300", windows: "w" }, { action: "mark" });
  assert.deepEqual(published, { build: "300", windows: "w", emergency: { minSafeBuild: "300" } });
  const next = rewriteFeed({ build: "400", windows: "w" }, { action: "carry", previous: published });
  assert.deepEqual(next.emergency, { minSafeBuild: "300" });
  assert.deepEqual(rewriteFeed(next, { action: "clear" }), { build: "400", windows: "w" });
  assert.deepEqual(rewriteFeed({ build: "400" }, { action: "carry", previous: null }), { build: "400" });
  assert.throws(() => rewriteFeed([], { action: "mark" }), /not a JSON object/);
});

// --- the screen, read as text ------------------------------------------------

test("the emergency screen has no way back into the game", () => {
  const cover = read("./EmergencyUpdateCover.jsx");
  const buttons = [...cover.matchAll(/<button[^>]*>\s*([^<{]+?)\s*<\/button>/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(buttons)].sort(), ["Download the update", "Install the update", "Quit", "Try again"]);
  assert.doesNotMatch(cover, /onClose|onDismiss|Not now|Back to the game|Open the game|Later|Skip/);
  assert.match(cover, /role="alertdialog" aria-modal="true"/);
  // The interface's grey and its accent; no purple, no gradient.
  assert.match(cover, /var\(--oh-ui-accent, #2bc1f3\)/);
  assert.doesNotMatch(cover, /gradient|purple|violet|#[89a-f][0-9a-f][0-5][0-9a-f][c-f][0-9a-f]\b/i);
});

test("the banner shows the emergency screen before its banner, its dismissal and its launch cover", () => {
  const banner = read("./AppUpdateBanner.jsx");
  const emergencyAt = banner.indexOf("if (emergency) {");
  assert.ok(emergencyAt > 0);
  assert.ok(emergencyAt < banner.indexOf("if (launch) {"), "before the launch cover and its Not now");
  assert.ok(emergencyAt < banner.indexOf("String(dismissed) === String(desktop.build)"), "before a dismissed banner is hidden");
  // All three kinds of build decide by the rule, from a feed that was read.
  assert.match(banner, /emergencyApplies\(\{ build: data\.buildId, emergency: data\.emergency \}, data\.current\)/);
  assert.match(banner, /emergencyApplies\(\{ build: deployed, emergency: published\?\.emergency \}, WEB_BUILD\)/);
  assert.match(banner, /emergencyApplies\(manifest, APP_BUILD\)/);
  // An emergency in the app never starts the ordinary launch download, which has Not now.
  assert.ok(banner.indexOf("if (mustUpdate) return;") < banner.indexOf("runAppInstall(manifest, true);"));
});
