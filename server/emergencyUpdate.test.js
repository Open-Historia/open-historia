/*! Open Historia — emergency updates: the rule, and the desktop app's launch: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test server/emergencyUpdate.test.js
//
// electron/emergencyUpdate.cjs (the rule) against src/runtime/emergencyUpdate.js
// (the same rule for the page), and electron/launchUpdate.cjs with a stand-in
// updater: an emergency update at launch offers no way into the game, an
// ordinary one is as it was, a failed one retries, and a mark that cannot be
// trusted is an ordinary update.

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as page from "../src/runtime/emergencyUpdate.js";

const require = createRequire(import.meta.url);
const rule = require("../electron/emergencyUpdate.cjs");
const { runLaunchUpdate, LAUNCH_FAILURE_LIMIT } = require("../electron/launchUpdate.cjs");
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// A Windows checkout has CRLF line ends; the patterns below are written with LF.
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const feed = (build, minSafeBuild) => ({ build, emergency: { minSafeBuild } });

// [what, feed, running build, must update]
const CASES = [
  ["an install older than the oldest safe build", feed("300", "300"), "200", true],
  ["the mark carried through a later release", feed("400", "300"), "200", true],
  ["a numeric feed (the Android app's)", feed(57, 57), 56, true],
  ["numbers and text mixed", feed(57, "57"), "56", true],
  ["an install already on the safe build", feed("400", "300"), "300", false],
  ["an install newer than the safe build", feed("400", "300"), "350", false],
  ["an install on the published build", feed("300", "300"), "300", false],
  ["an old feed without the field", { build: "300" }, "200", false],
  ["no feed at all", null, "200", false],
  ["a feed that is an array", [], "200", false],
  ["a feed that is text", "{\"build\":\"300\"}", "200", false],
  ["the mark as a bare true", { build: "300", emergency: true }, "200", false],
  ["the mark as text", { build: "300", emergency: "300" }, "200", false],
  ["the mark as an array", { build: "300", emergency: ["300"] }, "200", false],
  ["the mark null", { build: "300", emergency: null }, "200", false],
  ["the mark empty", { build: "300", emergency: {} }, "200", false],
  ["a safe build that is not a number", feed("300", "latest"), "200", false],
  ["a safe build with trailing text", feed("300", "300abc"), "200", false],
  ["a safe build of zero", feed("300", "0"), "200", false],
  ["a negative safe build", feed("300", -5), "200", false],
  ["a fractional safe build", feed("300", 300.5), "200", false],
  ["a safe build in exponent form", feed("300", "3e2"), "200", false],
  ["a safe build padded with spaces", feed("300", " 300"), "200", false],
  ["a safe build too long to be a build", feed("9999999999999999", "9999999999999999"), "200", false],
  ["a boolean safe build", feed("300", true), "200", false],
  ["a nested safe build", feed("300", { value: "300" }), "200", false],
  ["a safe build ABOVE the published build (it could never be satisfied)", feed("300", "301"), "200", false],
  ["a feed that names no build", { emergency: { minSafeBuild: "300" } }, "200", false],
  ["a feed whose build is not a number", feed("v3", "300"), "200", false],
  ["an unstamped (development) install", feed("300", "300"), "", false],
  ["an install whose build is not a number", feed("300", "300"), "dev", false],
  ["an install with no build", feed("300", "300"), undefined, false],
  ["a mark inherited through the prototype", Object.create({ build: "300", emergency: { minSafeBuild: "300" } }), "200", false],
];

for (const [what, published, running, expected] of CASES) {
  test(`the rule: ${what} ${expected ? "must update" : "is not made to update"}`, () => {
    assert.equal(rule.emergencyApplies(published, running), expected, "the desktop app's rule");
    assert.equal(page.emergencyApplies(published, running), expected, "the page's rule");
  });
}

test("the rule: words in a release decide nothing", () => {
  const worded = { build: "300", notes: "EMERGENCY security update, critical, urgent", name: "emergency", emergencyUpdate: "yes" };
  assert.equal(rule.emergencyApplies(worded, "200"), false);
  assert.equal(page.emergencyApplies(worded, "200"), false);
});

test("the page is handed the mark as one field of text, or nothing", () => {
  assert.deepEqual(page.emergencyField(feed("300", 300)), { emergency: { minSafeBuild: "300" } });
  assert.deepEqual(page.emergencyField({ build: "300", emergency: { minSafeBuild: "300", note: "<b>x</b>" } }), { emergency: { minSafeBuild: "300" } });
  assert.deepEqual(page.emergencyField({ build: "300", emergency: "yes" }), {});
  assert.deepEqual(page.emergencyField({ build: "300" }), {});
  assert.deepEqual(page.emergencyField(null), {});
});

// --- what a release does to its feed ----------------------------------------

test("marking a release makes its own build the oldest safe one", () => {
  assert.deepEqual(rule.markEmergency({ build: "300", windows: "w" }), { build: "300", windows: "w", emergency: { minSafeBuild: "300" } });
  assert.deepEqual(rule.markEmergency({ build: 57, apk: "a" }).emergency, { minSafeBuild: "57" });
  // Marking again moves it up to the newer build.
  assert.deepEqual(rule.markEmergency(feed("400", "300")).emergency, { minSafeBuild: "400" });
  assert.throws(() => rule.markEmergency({ windows: "w" }), /names no build/);
});

test("an ordinary release after an emergency keeps the mark; clearing takes it away", () => {
  assert.deepEqual(rule.carryEmergency({ build: "400" }, feed("300", "300")), feed("400", "300"));
  assert.deepEqual(rule.carryEmergency({ build: "400" }, { build: "300" }), { build: "400" });
  assert.deepEqual(rule.carryEmergency({ build: "400" }, null), { build: "400" });
  // A previous mark that cannot be read, or that the new build could not satisfy, is dropped.
  assert.deepEqual(rule.carryEmergency({ build: "400" }, { build: "300", emergency: true }), { build: "400" });
  assert.deepEqual(rule.carryEmergency({ build: "400" }, feed("500", "500")), { build: "400" });
  // What the new feed claims for itself never survives: only the previous feed's mark does.
  assert.deepEqual(rule.carryEmergency(feed("400", "400"), { build: "300" }), { build: "400" });
  assert.deepEqual(rule.clearEmergency(feed("400", "300")), { build: "400" });
});

// --- the desktop app as it opens ---------------------------------------------

const fakeUpdater = ({ check, download } = {}) => {
  const updater = new EventEmitter();
  updater.installs = [];
  updater.checks = 0;
  updater.checkForUpdates = () => { updater.checks += 1; return check(updater); };
  updater.downloadUpdate = () => download(updater);
  updater.quitAndInstall = (...args) => updater.installs.push(args);
  return updater;
};
const available = (version = "0.0.40") => async () => ({ isUpdateAvailable: true, updateInfo: { version } });
const tick = () => new Promise((resolve) => setImmediate(resolve));

const setup = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-emergency-update-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sent = [];
  const timers = [];
  let windows = 0;
  let laterAsked = 0;
  let retry = () => {};
  const recordFile = path.join(dir, "launch-update.json");
  const run = (updater, extra = {}) =>
    runLaunchUpdate({
      updater,
      fs,
      recordFile,
      showWindow: async () => { windows += 1; },
      send: (payload) => sent.push(payload),
      // Pressing "Open the game now" at once, whenever it is listened for.
      waitForLater: () => { laterAsked += 1; return Promise.resolve(); },
      waitForRetry: () => new Promise((resolve) => { retry = resolve; }),
      setTimer: (fn, ms) => { timers.push({ fn, ms }); },
      currentBuild: "200",
      readFeed: async () => feed("300", "300"),
      ...extra,
    });
  return {
    sent,
    timers,
    run,
    recordFile,
    pressRetry: () => retry(),
    windows: () => windows,
    laterAsked: () => laterAsked,
  };
};

test("launch: an emergency update installs and restarts, and never listens for 'Open the game now'", async (t) => {
  const s = setup(t);
  let finish;
  const updater = fakeUpdater({ check: available("2.5.9"), download: () => new Promise((resolve) => { finish = resolve; }) });
  const running = s.run(updater);
  await tick();
  assert.equal(s.windows(), 1);
  assert.deepEqual(s.sent[0], { version: "2.5.9", percent: 0, emergency: true });
  updater.emit("download-progress", { percent: 50 });
  assert.deepEqual(s.sent.at(-1), { version: "2.5.9", percent: 50, emergency: true });
  finish();
  assert.deepEqual(await running, { installing: true, reason: "emergency-installing", version: "2.5.9" });
  assert.deepEqual(s.sent.at(-1), { version: "2.5.9", percent: 100, emergency: true, installing: true });
  s.timers.at(-1).fn();
  assert.deepEqual(updater.installs, [[true, true]]);
  // The stand-in presses "Open the game now" the moment it is listened for: it never was.
  assert.equal(s.laterAsked(), 0);
  assert.ok(s.sent.every((message) => message.emergency === true && !message.opening), "every message is the emergency screen's, none opens the game");
});

test("launch: the SAME update without the mark is the ordinary one, with 'Open the game now'", async (t) => {
  const s = setup(t);
  const updater = fakeUpdater({ check: available("2.5.9"), download: () => new Promise(() => {}) });
  const result = await s.run(updater, { readFeed: async () => ({ build: "300" }) });
  assert.deepEqual(result, { installing: false, reason: "later", version: "2.5.9" });
  assert.equal(s.laterAsked(), 1);
  assert.deepEqual(s.sent, [{ version: "2.5.9", percent: 0 }, { version: "2.5.9", opening: true }]);
});

test("launch: with no feed reader at all (an older caller) every update is ordinary", async (t) => {
  const s = setup(t);
  const updater = fakeUpdater({ check: available(), download: () => new Promise(() => {}) });
  assert.equal((await s.run(updater, { readFeed: null })).reason, "later");
});

for (const [what, readFeed, currentBuild] of [
  ["a feed that cannot be fetched", async () => { throw new Error("getaddrinfo ENOTFOUND"); }, "200"],
  ["a feed that never answers", () => new Promise(() => {}), "200"],
  ["a feed that is not an object", async () => "emergency", "200"],
  ["a mark that is not the structured field", async () => ({ build: "300", emergency: true }), "200"],
  ["a mark above the build the feed publishes", async () => feed("300", "999"), "200"],
  ["an install already on a safe build", async () => feed("300", "150"), "200"],
  ["an unstamped install", async () => feed("300", "300"), ""],
]) {
  test(`launch: ${what} is never honoured as an emergency`, async (t) => {
    const s = setup(t);
    const updater = fakeUpdater({ check: available(), download: () => new Promise(() => {}) });
    // The timeout fires after the check has answered, so a feed that never answers is given up on.
    const result = await s.run(updater, { readFeed, currentBuild, setTimer: (fn, ms) => { s.timers.push({ fn, ms }); if (ms === 5) setImmediate(fn); }, checkTimeoutMs: 5 });
    assert.equal(result.reason, "later", "the ordinary update, which the player may put off");
    assert.ok(s.sent.every((message) => !message.emergency));
  });
}

test("launch: offline, nothing is detected and the game opens as it always did", async (t) => {
  const s = setup(t);
  let feedReads = 0;
  const offline = fakeUpdater({ check: async () => { throw new Error("net::ERR_INTERNET_DISCONNECTED"); } });
  const result = await s.run(offline, { readFeed: async () => { feedReads += 1; return feed("300", "300"); } });
  assert.deepEqual(result, { installing: false, reason: "check-failed" });
  assert.equal(s.windows(), 0);
  assert.equal(feedReads, 0, "the mark is looked for only once an update is found");
});

test("launch: nothing newer is not an emergency, whatever the feed says", async (t) => {
  const s = setup(t);
  const current = fakeUpdater({ check: async () => ({ isUpdateAvailable: false, updateInfo: {} }) });
  assert.equal((await s.run(current)).reason, "current");
  assert.equal(s.windows(), 0);
});

test("launch: an emergency update that fails says why, offers no game, and retries on Retry", async (t) => {
  const s = setup(t);
  let downloads = 0;
  const updater = fakeUpdater({
    check: available("2.5.9"),
    download: async () => {
      downloads += 1;
      if (downloads < 3) throw new Error("ENOSPC: no space left on device");
    },
  });
  const running = s.run(updater);
  let settled = false;
  running.then(() => { settled = true; });
  await tick();
  assert.deepEqual(s.sent.at(-1), { version: "2.5.9", emergency: true, failed: true, error: "ENOSPC: no space left on device" });
  assert.equal(settled, false, "the launch is still held: the game has not opened");
  assert.equal(updater.checks, 1);

  s.pressRetry();
  await tick();
  await tick();
  assert.equal(updater.checks, 2, "a retry starts from the check");
  assert.equal(downloads, 2);
  assert.equal(s.sent.at(-1).failed, true);
  assert.equal(settled, false);

  s.pressRetry();
  assert.deepEqual(await running, { installing: true, reason: "emergency-installing", version: "2.5.9" });
  assert.equal(downloads, 3);
  assert.equal(s.laterAsked(), 0);
  assert.ok(s.sent.every((message) => message.emergency === true && !message.opening));
});

test("launch: a failed emergency update also retries by itself", async (t) => {
  const s = setup(t);
  let downloads = 0;
  const updater = fakeUpdater({ check: available(), download: async () => { downloads += 1; if (downloads === 1) throw new Error("socket hang up"); } });
  const running = s.run(updater, { emergencyRetryMs: 30_000 });
  await tick();
  const pause = s.timers.find((timer) => timer.ms === 30_000);
  assert.ok(pause, "a timer for the automatic retry");
  pause.fn();
  assert.equal((await running).reason, "emergency-installing");
  assert.equal(downloads, 2);
});

test("launch: an emergency update is tried even after it failed at earlier launches", async (t) => {
  const s = setup(t);
  fs.writeFileSync(s.recordFile, JSON.stringify({ version: "2.5.9", failures: LAUNCH_FAILURE_LIMIT + 3 }));
  const updater = fakeUpdater({ check: available("2.5.9"), download: async () => {} });
  assert.equal((await s.run(updater)).reason, "emergency-installing");
  // The ordinary update of the same version is left to the banner, as before.
  fs.writeFileSync(s.recordFile, JSON.stringify({ version: "2.5.9", failures: LAUNCH_FAILURE_LIMIT }));
  assert.equal((await s.run(updater, { readFeed: async () => ({ build: "300" }) })).reason, "failed-before");
});

test("launch: while a failed emergency update waits, losing the connection keeps the game closed", async (t) => {
  const s = setup(t);
  let online = true;
  const updater = fakeUpdater({
    check: async () => {
      if (!online) throw new Error("net::ERR_INTERNET_DISCONNECTED");
      return { isUpdateAvailable: true, updateInfo: { version: "2.5.9" } };
    },
    download: async () => { throw new Error("socket hang up"); },
  });
  const running = s.run(updater);
  let settled = false;
  running.then(() => { settled = true; });
  await tick();
  online = false;
  s.pressRetry();
  await tick();
  await tick();
  assert.equal(settled, false, "it was detected at this launch: it does not open the game");
  assert.deepEqual(s.sent.at(-1), { version: "2.5.9", emergency: true, failed: true, error: "net::ERR_INTERNET_DISCONNECTED" });
});

test("launch: the owner taking the mark back turns a failed emergency into the ordinary update", async (t) => {
  const s = setup(t);
  let marked = true;
  const updater = fakeUpdater({ check: available("2.5.9"), download: async () => { throw new Error("socket hang up"); } });
  const running = s.run(updater, { readFeed: async () => (marked ? feed("300", "300") : { build: "300" }) });
  await tick();
  assert.equal(s.sent.at(-1).failed, true);
  marked = false;
  s.pressRetry();
  const result = await running;
  // The ordinary update's own failure: the game opens and the banner offers it.
  assert.equal(result.reason, "download-failed");
  assert.deepEqual(s.sent.at(-1), { version: "2.5.9", opening: true, failed: true });
});

test("launch: the owner withdrawing the release itself opens the game", async (t) => {
  const s = setup(t);
  let published = true;
  const updater = fakeUpdater({
    check: async () => ({ isUpdateAvailable: published, updateInfo: { version: "2.5.9" } }),
    download: async () => { throw new Error("404"); },
  });
  const running = s.run(updater);
  await tick();
  published = false;
  s.pressRetry();
  assert.equal((await running).reason, "emergency-withdrawn");
});

test("launch: where the app cannot restart by itself, an emergency update asks to be reopened and still opens no game", async (t) => {
  const s = setup(t);
  const updater = fakeUpdater({ check: available("2.5.9"), download: async () => {} });
  const result = await s.run(updater, { canRestart: () => false });
  assert.deepEqual(result, { installing: true, reason: "emergency-reopen", version: "2.5.9" });
  assert.deepEqual(s.sent.at(-1), { version: "2.5.9", percent: 100, emergency: true, reopen: true });
  s.timers.forEach((timer) => timer.fn());
  assert.equal(updater.installs.length, 0);
});

// --- the wiring, read as text (none of it can be run here) --------------------

test("the setup window hides every way into the game for an emergency update, and offers Retry and Quit", () => {
  const html = read("electron/setup.html");
  const start = html.indexOf("if (emergency) {");
  assert.ok(start > 0, "the emergency branch");
  const branch = html.slice(start, html.indexOf("// --- end of the emergency screen ---", start));
  assert.match(branch, /update\.hidden = true;/, "'Open the game now' is hidden");
  assert.match(branch, /beta\.hidden = true;/, "and so are the offers of other apps");
  assert.doesNotMatch(branch, /updateLater|later\./, "nothing in it opens the game");
  assert.match(html, /id="emergencyRetry"/);
  assert.match(html, /id="emergencyQuit"/);
  assert.match(html, /window\.ohSetup\.updateRetry\(\)/);
  const preload = read("electron/preload.cjs");
  assert.match(preload, /updateRetry: \(\) => ipcRenderer\.invoke\("setup:update-retry"\)/);
});

test("main.cjs reads the mark from the release's own feed and hands the launch its Retry", () => {
  const main = read("electron/main.cjs");
  assert.match(main, /readFeed: readReleaseFeed,/);
  assert.match(main, /currentBuild: String\(process\.env\.OH_DESKTOP_BUILD \|\| ""\),/);
  assert.match(main, /waitForRetry: waitForUpdateRetry,/);
  // The feed is the one the page's banner is told of an update by.
  assert.match(main, /const releaseFeedUrl = \(\) => String\(process\.env\.OH_DESKTOP_UPDATE_URL \|\| STABLE_UPDATE_MANIFEST\);/);
  assert.match(read("server/server.js"), /\|\| "https:\/\/github\.com\/Open-Historia\/open-historia\/releases\/download\/desktop-stable\/latest\.json"/);
  assert.match(main, /const STABLE_UPDATE_MANIFEST =\s*"https:\/\/github\.com\/Open-Historia\/open-historia\/releases\/download\/desktop-stable\/latest\.json";/);
});

test("the server passes the mark to the page and can quit the app for the failure screen, for this computer only", () => {
  const server = read("server/server.js");
  assert.match(server, /\.\.\.emergencyField\(raw\),/);
  assert.match(server, /app\.post\("\/api\/app-update\/quit"/);
  const route = server.slice(server.indexOf('app.post("/api/app-update/quit"'));
  assert.match(route.slice(0, 600), /isLoopbackAddress\(req\.socket\?\.remoteAddress\)/);
});

test("every release workflow can mark an emergency, and carries the mark over otherwise", () => {
  for (const [file, feedName] of [
    [".github/workflows/desktop-installer.yml", "latest.json"],
    [".github/workflows/desktop-beta.yml", "latest.json"],
    [".github/workflows/android-apk.yml", "update.json"],
    [".github/workflows/android-apk-beta.yml", "update.json"],
  ]) {
    const workflow = read(file);
    assert.match(workflow, /\n {6}emergency:\n {8}description: [^\n]+\n {8}type: boolean\n {8}default: false\n/, `${file}: the input`);
    assert.match(workflow, new RegExp(`node scripts/emergency-update\\.mjs feed --file ${feedName.replace(".", "\\.")} --previous previous-feed\\.json \\$\\{\\{ inputs\\.emergency == true && '--mark' \\|\\| '' \\}\\}`), `${file}: the feed step`);
  }
  const manual = read(".github/workflows/emergency-update.yml");
  assert.match(manual, /workflow_dispatch:/);
  assert.match(manual, /node scripts\/emergency-update\.mjs feed --file "\$FEED" --\$\{\{ inputs\.action \}\}/);
});
