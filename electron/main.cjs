/*! Open Historia — desktop app shell © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The desktop app used to be a .bat file: it made the player install Node, ran
// `npm install`, built the client with Vite ON THEIR MACHINE, and left a console
// window open for the whole session. This replaces all of that. The client is
// already built when it ships, the server runs inside this process, and the game
// gets a real window — no terminal, nothing to keep open.
//
// CommonJS on purpose: package.json is `"type": "module"`, so a .js file here
// would be ESM, and Electron's main process is most predictable as CJS. The
// server is ESM and is pulled in with a dynamic import().

const { app, BrowserWindow, dialog, ipcMain, shell, Menu, MenuItem } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const net = require("node:net");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { runLaunchUpdate } = require("./launchUpdate.cjs");
const { BETA_APP_NAME, readChannel, standaloneChunkReleaseOf, standaloneNameOf } = require("./channel.cjs");
const { createLayeredUpdater } = require("./layeredUpdate.cjs");
const { attachZoomKeys } = require("./zoomKeys.cjs");
const { installMicrophonePermission } = require("./microphone.cjs");
const { createSystemSpeech } = require("./speechSystem.cjs");
const { createPayloadUpdater } = require("./payloadUpdate.cjs");
const payloadBoot = require("./payloadBoot.cjs");
const { clearOtherPortsCaches } = require("./staleCaches.cjs");
const { fetchAppFileOnce } = require("./appFile.cjs");
const { INSTALL_OPTIONS_FILE, readInstallOptions } = require("./installOptions.cjs");
const { configureUiWords, uiWord } = require("./uiWords.cjs");

// The map is drawn with WebGL, and without it the game is a black window with
// "WebGL Not Available" on it (seen on a player's Mac, 2026-10-12, in the middle
// of a campaign). Chromium takes WebGL away for the rest of a session in two
// cases this app can do without: a graphics card or driver on its blocklist,
// and a graphics process that has crashed three times. Neither is a reason to
// stop drawing a map: an old card draws it slowly, and a graphics process that
// is started again draws it as before. Set before the app is ready, which is
// the only time Chromium reads them.
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("disable-gpu-process-crash-limit");

// Which build this is. scripts/stamp-channel.mjs writes electron/channel.json for
// the beta build (`npm run dist:win:beta` and the beta release workflow); the
// stable build ships no such file, reads "stable", and every branch below is the
// behaviour it has always had. OH_CHANNEL overrides it for `npm run electron`,
// which is the only way to exercise the beta paths unpackaged. Read in
// electron/channel.cjs, with the beta's name (BETA_APP_NAME): the bootstrap
// needs both before this file runs, and the two must agree.
const CHANNEL = readChannel(__dirname);
const IS_BETA = CHANNEL === "beta";
// The standalone builds (the multiplayer build, `npm run dist:win:multiplayer`,
// and the alpha, `npm run dist:win:alpha`) are applications of their own the
// same way: each its own profile, saves, settings and map folder, beside the
// official app and the beta, never over them, and none takes an installer as an
// update. Their names are in electron/channel.cjs with the beta's, for the same
// reason. The alpha takes updates by chunks all the same, from a release of its
// own (STANDALONE_CHUNKS); the multiplayer build takes none.
const STANDALONE_NAME = standaloneNameOf(CHANNEL);
const IS_STANDALONE = STANDALONE_NAME !== "";
const STANDALONE_CHUNKS = standaloneChunkReleaseOf(CHANNEL);
// Whether this build updates itself at all, by installer or by chunks.
const TAKES_UPDATES = !IS_STANDALONE || STANDALONE_CHUNKS !== "";
const APP_NAME = IS_BETA ? BETA_APP_NAME : IS_STANDALONE ? STANDALONE_NAME : "Open Historia";

// Electron derives userData — the Chromium profile, and with it the single-instance
// lock — from the app name, which for both builds would otherwise be package.json's
// "name" (%APPDATA%/open-historia). Two builds sharing that profile cannot run
// independently: whichever starts second sees the first's lock and quits without a
// window, which reads as "the beta is broken". Renaming the beta is the fix, and it
// has to happen HERE, before anything reads a path: the installer's productName
// does NOT reach Electron (it only names the exe, the install folder and the
// shortcut).
if (IS_BETA || IS_STANDALONE) app.setName(APP_NAME);

// Where a beta build looks for ITS updates. server.js defaults the desktop track to
// .../desktop-stable/latest.json, so without this override a tester would be offered
// the official installer as an "update" and quietly leave the build they signed up
// to test.
//
// This is HALF of the beta's update story, and the halves must not drift apart. This
// URL is what makes the banner APPEAR: server.js fetches it and the page compares
// its build id against OH_DESKTOP_BUILD. What then INSTALLS the update is
// electron-updater, which ignores this entirely and reads the app-update.yml packed
// into the build from `publish` in electron-builder.beta.yml. That block names the
// same tag as this line, and has to: point them at different tags and a tester is
// told an update exists by one feed while the other cannot find it.
// server/betaPackaging.test.js is what keeps the two honest.
const BETA_UPDATE_MANIFEST =
  "https://github.com/Open-Historia/open-historia/releases/download/desktop-beta/latest.json";

// The stable app's feed, as server.js names it (server/emergencyUpdate.test.js
// holds the two to one address). It is the file that says a newer build is
// published, and so where a release is marked as an emergency update
// (electron/emergencyUpdate.cjs): the launch update reads the mark from it.
const STABLE_UPDATE_MANIFEST =
  "https://github.com/Open-Historia/open-historia/releases/download/desktop-stable/latest.json";
// A standalone build that takes chunks reads the feed on its chunks' release: it
// names the newest build and no installer, so the banner and the launch update
// tell its player of a newer build and take it by chunks, and never offer the
// official installer.
const STANDALONE_UPDATE_MANIFEST = STANDALONE_CHUNKS
  ? `https://github.com/Open-Historia/open-historia/releases/download/${STANDALONE_CHUNKS}/latest.json`
  : "";
const releaseFeedUrl = () => String(process.env.OH_DESKTOP_UPDATE_URL || STABLE_UPDATE_MANIFEST);
// The feed as an object. Throws when it cannot be had: no mark is then read,
// and the update is an ordinary one (electron/launchUpdate.cjs).
const readReleaseFeed = async () => {
  const response = await fetch(releaseFeedUrl(), { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error(`the release's feed answered ${response.status}`);
  return response.json();
};

// Where the stable app's update screen sends a player who wants the beta: the
// Windows installer itself, and elsewhere the release page, which lists the
// builds for each system. The beta installs beside the stable app, as its own
// application with its own saves (see above), so trying it risks nothing.
const BETA_DOWNLOAD_URL = process.platform === "win32"
  ? "https://github.com/Open-Historia/open-historia/releases/download/desktop-beta/Open-Historia-Beta-Setup.exe"
  : "https://github.com/Open-Historia/open-historia/releases/tag/desktop-beta";
// The native app (the Godot build), offered on the same screen and recommended
// there ("make it say native or beta ... with the native button being
// highlighted"): its installer for this system, as the website links it.
const NATIVE_DOWNLOAD_URL = process.platform === "win32"
  ? "https://github.com/Open-Historia/open-historia/releases/download/native-experimental/Open-Historia-Native-Setup.exe"
  : process.platform === "darwin"
    ? "https://github.com/Open-Historia/open-historia/releases/download/native-experimental/Open-Historia-Native-macOS.dmg"
    : "https://github.com/Open-Historia/open-historia/releases/download/native-experimental/Open-Historia-Native-Linux-x86_64.tar.gz";

// Everything the app writes lives under Electron's per-user data directory.
// Program Files is read-only for a normal user and the app bundle is read-only
// full stop, so nothing may be written next to the code (see server/dataDir.js).
//
// The beta was renamed above, so this resolves to a DIFFERENT folder for it: its
// saves, scenarios and settings are its own. That is deliberate. This branch is a
// long way ahead of the released game — ledgers, units, projects, country stats —
// and a save the beta has written, opened again in the stable app, comes back with
// every field that app does not know about dropped. Sharing one library would make
// testing the beta a way to quietly damage a real campaign.
const USER_ROOT = app.getPath("userData");
const DATA_DIR = path.join(USER_ROOT, "server", "data");
// The world map is the exception, and it is the safe one to share: ~35MB of
// pmtiles that scripts/map-assets.json pins by sha256, identical on both branches
// (so a change to those pins has to reach every branch in the same release),
// and written through a temp file and a rename. Pointing the beta at the stable
// app's copy saves a tester that download; with no stable install the fetcher just
// creates the folder, and a later stable install finds the map already there.
// Unpackaged runs keep their own, so a dev build cannot scribble on an install.
const STABLE_LIBRARY_NAME = "open-historia";
const ASSETS_DIR = IS_BETA && app.isPackaged
  ? path.join(app.getPath("appData"), STABLE_LIBRARY_NAME, "public", "assets")
  : path.join(USER_ROOT, "public", "assets");

// The map manifest lists paths relative to a project root ("public/assets/...",
// "server/data/stock/..."). The server reads them from these two folders, and
// the fetcher inherits both variables and writes "public/assets/..." into
// ASSETS_DIR and "server/data/..." into DATA_DIR (assetTarget() below is the
// same rule, for the setup check). Resolving them against USER_ROOT instead
// sent a packaged beta's download into its own folder while its server read
// the stable app's, so the map never rendered however often it downloaded.
process.env.OH_DATA_DIR = DATA_DIR;
process.env.OH_ASSETS_DIR = ASSETS_DIR;
// The menus and dialogs of this process, in the language the player chose in
// the game (electron/uiWords.cjs), from the packs the server serves the page.
configureUiWords({ dataDir: DATA_DIR, langDirs: [path.join(__dirname, "..", "dist", "lang"), path.join(__dirname, "..", "public", "lang")] });

// Read by server.js, which startServer() imports into THIS process, so setting it
// here is enough — there is no second process to pass it to. A stable build sets
// neither and server.js keeps its own defaults.
process.env.OH_CHANNEL = CHANNEL;
if (IS_BETA) process.env.OH_DESKTOP_UPDATE_URL = BETA_UPDATE_MANIFEST;
if (STANDALONE_UPDATE_MANIFEST) process.env.OH_DESKTOP_UPDATE_URL = STANDALONE_UPDATE_MANIFEST;

// What the player switched off on the Windows installer's privacy page
// (electron/installOptions.cjs); everything is on without it. Update checks off
// also quiets the page's update banner, whose feed server.js fetches.
const INSTALL_OPTIONS = readInstallOptions(fs, path.join(USER_ROOT, INSTALL_OPTIONS_FILE));
if (!INSTALL_OPTIONS.checkUpdates) process.env.OH_UPDATE_CHECKS = "0";

// Main-process crashes are the ones that reach the player as a bare "A
// JavaScript error occurred in the main process" dialog with nothing to act on —
// the EADDRINUSE port clash was exactly that. They also happen BEFORE the server
// exists, so this writes the Desktop log's JSONL directly rather than through the
// server. Same file, same shape; logStore.js owns rotation, and the page merges
// these entries into the Logging file a player sends (Settings → Diagnostics).
const LOG_FILE = path.join(DATA_DIR, "logs", "app.log");
// The same redaction rules as the page and the server (server/logRedaction.js),
// with this machine's home folder, which names the player. That module is ESM,
// and an older Electron's Node cannot require() one; there the home folder is
// still replaced here, and everything is redacted in full again as it is read
// back into a Logging file.
const HOME_DIR = (() => {
  try {
    return require("node:os").homedir();
  } catch {
    return "";
  }
})();
const redactForLog = (() => {
  try {
    const { redactLogText } = require(path.join(__dirname, "..", "server", "logRedaction.js"));
    return (text) => redactLogText(text, { homeDir: HOME_DIR });
  } catch {
    const home = HOME_DIR.replace(/[\\/]+$/, "");
    if (home.length < 3) return (text) => text;
    const spellings = [...new Set([home, home.replace(/\\/g, "\\\\"), home.replace(/\\/g, "/")])];
    return (text) => spellings.reduce((out, spelling) => out.split(spelling).join("~"), text);
  }
})();
const logMain = (level, event, message, data) => {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, JSON.stringify({
      at: new Date().toISOString(),
      level,
      source: "main",
      event,
      message: redactForLog(String(message ?? "")).slice(0, 8000),
      ...(data === undefined ? {} : { data: redactForLog(JSON.stringify(data)) }),
    }) + "\n", "utf8");
  } catch {
    // Diagnostics must never become the failure they were meant to explain.
  }
};

process.on("uncaughtException", (error) => {
  logMain("error", "main.uncaughtException", error && error.message, {
    stack: error && error.stack ? String(error.stack).slice(0, 8000) : undefined,
    code: error && error.code,
  });
});
process.on("unhandledRejection", (reason) => {
  logMain("error", "main.unhandledRejection", reason && (reason.message || String(reason)), {
    stack: reason && reason.stack ? String(reason.stack).slice(0, 8000) : undefined,
  });
});

// The build id the release workflow stamped in. The server passes it to the page so
// the update banner can compare it against the published one. Deliberately routed
// this way rather than through a preload: attaching a preload to the game window is
// what broke the app last time, and this adds nothing to how the window is created.
//
// A standalone build that takes no updates (the multiplayer build) has no feed of
// its own to compare against, and the official one would offer it the stable
// installer "as an update": a way out of that build, not a newer copy of it. So
// it never reads a build id, and the banner never shows. (The alpha reads its
// build id: its feed is its own, STANDALONE_UPDATE_MANIFEST.)
try {
  if (TAKES_UPDATES) {
    process.env.OH_DESKTOP_BUILD = String(
      JSON.parse(fs.readFileSync(path.join(__dirname, "build-id.json"), "utf8")).build || "",
    );
  }
} catch {
  /* dev build: unstamped, so no update is ever offered */
}

// --- automatic updates ------------------------------------------------------

// The app used to answer "a new version exists" by opening the installer's
// download URL in the player's browser and leaving them to run it. It now
// downloads and applies the update itself; the download link stays only as the
// fallback for the cases below.
//
// This is reachable from the page WITHOUT a preload and without IPC, because
// startServer() imports server.js into THIS process — the Express routes and the
// updater are the same process, so the server can call straight into it through
// the handle published on globalThis at the bottom of this block. That matters:
// attaching a preload to the game window is what broke the app last time.
//
// macOS is excluded. Squirrel.Mac validates the running app's code signature
// before applying anything, and the release workflow builds unsigned
// (CSC_IDENTITY_AUTO_DISCOVERY: false) because there is no Developer ID
// certificate yet. Attempting it there produces an error and nothing else, so mac
// keeps the manual download until there is a certificate to sign with.
//
// Nor does a standalone build take an installer: there is none published for it
// (it takes chunks, or nothing, below).
const AUTO_UPDATE_SUPPORTED = process.platform !== "darwin" && !IS_STANDALONE;

// What the banner polls. One object, replaced rather than mutated, so a read is
// always internally consistent.
let updateState = { state: "idle", percent: 0, version: "", error: "" };
const setUpdateState = (patch) => {
  updateState = { ...updateState, ...patch };
  // A failed update used to be visible only as the banner's button coming back;
  // the reason lives here and nowhere else, so it goes to the Desktop log as well.
  if (patch.state === "error") logMain("warn", "updater.failed", updateState.error);
};

// The installer's updater: the whole app again, about 140 MB, run in place. It
// is what replaces the Electron runtime, and what an update falls back to when
// it cannot be made of chunks (setupAutoUpdater, below).
const setupInstallerUpdater = () => {
  // A dev run has no app-update.yml inside it, so electron-updater would only
  // ever error; an unpackaged app also cannot be replaced by an installer.
  if (!AUTO_UPDATE_SUPPORTED || !app.isPackaged) return null;
  let autoUpdater;
  try {
    ({ autoUpdater } = require("electron-updater"));
  } catch {
    return null; // not packaged with the app: fall back to the download link
  }
  // electron-updater is silent unless given a logger, and its messages are the
  // whole story of a failed update — which feed it read, the version it
  // compared against, why a differential download fell back, the HTTP status
  // that ended it. Into the Desktop log with everything else, so "the update didn't
  // take" comes with a reason attached.
  autoUpdater.logger = {
    debug: () => {},
    info: (message) => logMain("info", "updater", message),
    warn: (message) => logMain("warn", "updater", message),
    error: (message) => logMain("error", "updater", message),
  };
  // Nothing downloads on its own. Opening the game downloads and installs a
  // waiting update with a progress bar and a button to open the game now
  // (electron/launchUpdate.cjs, from boot()); one found while the game is open
  // waits for the banner's button — ~100MB is not pulled out from under a player
  // mid-session on a metered connection.
  autoUpdater.autoDownload = false;
  // Every installer is published under one fixed name on a rolling release, so
  // the "old" block map electron-updater fetches for a differential download is
  // the new one: it concludes nothing changed, assembles the old installer
  // again, fails the checksum and only then downloads in full. Go straight to
  // the full download.
  autoUpdater.disableDifferentialDownload = true;
  // If they download but never press Restart, it installs on the next quit
  // instead of being thrown away.
  autoUpdater.autoInstallOnAppQuit = true;
  return autoUpdater;
};

// An update made of the chunks that changed (electron/payloadUpdate.cjs). A
// release publishes the app's own files (everything inside app.asar) cut into
// chunks, each a file of its own on a release beside the installers', with a
// manifest per system. The app fetches the chunks it cannot make from the
// files it already has, puts the newer set together in the player's data
// folder, and the next start runs from it (electron/bootstrap.cjs). Typically
// a few megabytes where the installer is about 140, and it works where the
// installer cannot run in place at all (macOS, unsigned).
const PAYLOAD_FEED = `https://github.com/Open-Historia/open-historia/releases/download/${IS_BETA ? "desktop-beta-chunks" : IS_STANDALONE ? STANDALONE_CHUNKS : "desktop-stable-chunks"}/`;
const PAYLOAD_PLATFORM = { win32: "win", darwin: "mac", linux: "linux" }[process.platform] || "";
// OH_PAYLOAD_FEED points a packaged build at a release served from this
// machine, for testing an update end to end. From this machine only: the feed
// is where the app's code comes from.
const payloadFeed = () => {
  const override = String(process.env.OH_PAYLOAD_FEED || "");
  if (/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//.test(override)) return override.endsWith("/") ? override : `${override}/`;
  return PAYLOAD_FEED;
};
const setupPayloadUpdater = () => {
  const build = String(process.env.OH_DESKTOP_BUILD || "");
  // An unstamped build is nobody's release: nothing published is its update.
  // Nor is anything a standalone build's that takes no updates; one that does
  // reads only its own release (PAYLOAD_FEED): the official app's chunks would
  // put the official game in its place.
  if (!app.isPackaged || !PAYLOAD_PLATFORM || !build || !TAKES_UPDATES) return null;
  return createPayloadUpdater({
    feed: payloadFeed(),
    manifestName: `payload-${PAYLOAD_PLATFORM}.json`,
    payloadDir: path.join(USER_ROOT, payloadBoot.PAYLOAD_FOLDER),
    // The files that are running: app.asar, or the set an earlier update made.
    currentRoot: APP_ROOT,
    currentBuild: build,
    shell: payloadBoot.shellOf(),
    log: (level, message) => logMain(level, "updater.chunks", message),
  });
};

// The version of the files that are running, which after an update made of
// chunks is newer than the installed ones electron-updater compares against.
const runningVersion = () => {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(APP_ROOT, "package.json"), "utf8")).version || "");
  } catch {
    return "";
  }
};

// The one updater everything else drives: chunks first, the installer behind
// them (electron/layeredUpdate.cjs has the rules). It has electron-updater's
// shape, so the launch screen and the banner's routes drive either.
const setupAutoUpdater = () => {
  const installer = setupInstallerUpdater();
  const payload = setupPayloadUpdater();
  if (!installer && !payload) return null;
  const autoUpdater = createLayeredUpdater({
    installer,
    payload,
    runningVersion: runningVersion(),
    // Nothing to install: the files are in place, and a new start runs them.
    relaunch: () => {
      logMain("info", "updater.relaunch", "Restarting into the updated files.");
      app.relaunch();
      app.exit(0);
    },
    log: (level, message) => logMain(level, "updater", message),
  });
  autoUpdater.on("checking-for-update", () => setUpdateState({ state: "checking", error: "" }));
  autoUpdater.on("update-available", (info) => setUpdateState({ state: "available", percent: 0, version: String(info?.version || ""), error: "" }));
  autoUpdater.on("update-not-available", () => setUpdateState({ state: "none", percent: 0 }));
  autoUpdater.on("download-progress", (progress) => setUpdateState({ state: "downloading", percent: Math.max(0, Math.min(100, Math.round(progress?.percent || 0))) }));
  autoUpdater.on("update-downloaded", (info) => setUpdateState({ state: "ready", percent: 100, version: String(info?.version || ""), error: "" }));
  // Every failure lands here — no signature, no latest.yml, offline mid-download.
  // The banner reads it and offers the installer download instead, so a broken
  // updater degrades to exactly the behaviour this replaced.
  autoUpdater.on("error", (error) => setUpdateState({ state: "error", error: String(error?.message || error || "Update failed.") }));
  return autoUpdater;
};

// Published on globalThis for server.js, which is imported into THIS process and
// serves /api/app-update/{status,download,restart} straight off it. Called from
// boot() before the server starts, so the routes are never live without it.
// Returns the updater (null where the app cannot update itself) for the launch
// check in boot().
const installAutoUpdater = () => {
  const autoUpdater = setupAutoUpdater();
  if (!autoUpdater) return null;
  let downloadPromise = null;
  globalThis.__ohAutoUpdate = {
    status: () => updateState,
    download: () => {
      if (downloadPromise) return downloadPromise;
      if (updateState.state === "downloading" || updateState.state === "ready") {
        return Promise.resolve();
      }
      // checkForUpdates has to have run first — downloadUpdate with nothing found
      // rejects. Chaining them here means the page needs one call, not two.
      //
      // isUpdateAvailable, NOT updateInfo: electron-updater fills updateInfo in
      // either case — it is the parsed feed, not a verdict — so testing it treats
      // "the feed says you are already on the newest version" as something to
      // download. And checkForUpdates resolves NULL, quietly and with no error
      // event, whenever the updater declines to run at all; the case that reaches
      // real players is a Linux AppImage started outside its own bundle (no
      // APPIMAGE env, e.g. after --appimage-extract), which is exactly the build
      // that cannot replace itself.
      //
      // Both of those have to land somewhere, or nothing ever moves the state off
      // "checking" and the banner sits on "Fetching the update…" for ever with no
      // way out. "error" is that somewhere: it is what the banner already reads as
      // "offer the installer download instead", and it is a settled state, so the
      // page stops polling for a download that is never coming.
      setUpdateState({ state: "checking", error: "" });
      downloadPromise = autoUpdater
        .checkForUpdates()
        .then((result) =>
          result?.isUpdateAvailable
            ? autoUpdater.downloadUpdate()
            : setUpdateState({
                state: "error",
                error: result
                  ? uiWord("No newer version in the update feed.")
                  : uiWord("This build cannot replace itself in place."),
              }),
        )
        .catch((error) => setUpdateState({ state: "error", error: String(error?.message || error) }))
        .finally(() => { downloadPromise = null; });
      return downloadPromise;
    },
    // isSilent: the whole point is that the player does not meet an installer.
    // The NSIS build is assisted (oneClick: false) and per-user (perMachine:
    // false), so a silent update rewrites the existing install with no wizard and
    // no elevation prompt. isForceRunAfter reopens the game once it is done.
    //
    // Deferred: the HTTP response for this request still has to be written, and
    // quitAndInstall tears the process down immediately.
    restart: () => { setTimeout(() => autoUpdater.quitAndInstall(true, true), 400); },
    // Quit on the screen of an emergency update that could not be installed
    // (src/runtime/EmergencyUpdateCover.jsx): the only other thing it offers
    // besides trying again.
    quit: () => { setTimeout(() => app.quit(), 200); },
  };
  return autoUpdater;
};

const APP_ROOT = path.join(__dirname, "..");
// asarUnpack keeps scripts/ outside the archive so a child process can run it.
const unpacked = (p) => p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
const FETCH_SCRIPT = unpacked(path.join(APP_ROOT, "scripts", "fetch-map-assets.mjs"));
const MANIFEST = path.join(APP_ROOT, "scripts", "map-assets.json");

let mainWindow = null;
let setupWindow = null;

// --- a shared game's engine window ------------------------------------------

// A host runs its shared game in a hidden window of its own
// (src/multiplayer/host/engineMain.js, on engine.html): the game's engine lives
// there, and the host's ordinary window plays it like any other player, so the
// host's screen shows only what the host's government may know. Unthrottled,
// because it keeps time for every player while nobody looks at it.
//
// Reachable from the page the same way the updater is: server.js runs in THIS
// process and serves /api/multiplayer/engine/{open,close} straight off the handle
// published below, with no preload on either window.
//
// While it is open, the game it hosts is written by it alone (server/oneWriter.js):
// its writes carry a credential minted here when it opens, handed to it alone in
// its address, and forgotten when it closes.
let engineWindow = null;
let engineCredential = "";

const closeEngineWindow = () => {
  const closing = engineWindow;
  engineWindow = null;
  engineCredential = "";
  if (!closing || closing.isDestroyed()) return Promise.resolve();
  // Its guests are told the game is closed before their connections drop
  // (multiplayer/host/engineMain.js farewell): a window destroyed outright
  // never sees its own pagehide, and a guest was left reconnecting to a host
  // that was gone. A moment for the goodbyes to go out, and never longer.
  const destroy = () => {
    if (!closing.isDestroyed()) closing.destroy();
  };
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(wait);
      destroy();
      resolve();
    };
    if (closing.webContents.isCrashed()) {
      finish();
      return;
    }
    const wait = setTimeout(finish, 1500);
    closing.webContents.executeJavaScript("window.__ohSharedGameFarewell ? (window.__ohSharedGameFarewell(), true) : false", true)
      .then((told) => new Promise((done) => setTimeout(done, told ? 300 : 0)))
      .catch(() => {})
      .finally(finish);
  });
};

const installSharedGameEngine = () => {
  let openPromise = null;
  globalThis.__ohSharedGameEngine = {
    status: () => ({ open: Boolean(engineWindow && !engineWindow.isDestroyed()) }),
    credential: () => (engineWindow && !engineWindow.isDestroyed() ? engineCredential : ""),
    open: async () => {
      if (openPromise) return openPromise;
      if (engineWindow && !engineWindow.isDestroyed()) return { open: true };
      openPromise = (async () => {
        engineCredential = crypto.randomBytes(24).toString("base64url");
        const port = process.env.PORT || 3000;
        const origin = `http://localhost:${port}`;
        engineWindow = new BrowserWindow({
          show: false,
          width: 640,
          height: 480,
          title: "Open Historia — shared game",
          webPreferences: { backgroundThrottling: false, spellcheck: false },
        });
        // It never goes anywhere, and never opens anything.
        engineWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        engineWindow.webContents.on("will-navigate", (event, targetUrl) => {
          if (!targetUrl.startsWith(`${origin}/engine.html`)) event.preventDefault();
        });
        engineWindow.webContents.on("render-process-gone", (_event, details) => {
          logMain("warn", "engine.gone", String(details?.reason || "unknown"));
          closeEngineWindow();
        });
        const opened = engineWindow;
        engineWindow.on("closed", () => {
          // (A window closed late, while its farewell went out, is not the one open now.)
          if (engineWindow !== opened) return;
          engineWindow = null;
          engineCredential = "";
        });
        try {
          await engineWindow.loadURL(`${origin}/engine.html#credential=${engineCredential}`);
        } catch (error) {
          closeEngineWindow();
          throw error;
        }
        return { open: Boolean(engineWindow && !engineWindow.isDestroyed()) };
      })().finally(() => { openPromise = null; });
      return openPromise;
    },
    close: () => {
      closeEngineWindow();
      return { open: false };
    },
  };
};

// --- display mode (desktop window state) -----------------------------------
// Windowed, maximized (the window fills the screen, its title bar kept: a
// window's frame cannot be taken off once it is made) or fullscreen, which
// covers the whole screen without borders. The choice is kept beside the app's
// data and given to the window each time it opens.
const DISPLAY_MODES = ["windowed", "maximized", "fullscreen"];
const DISPLAY_MODE_FILE = path.join(USER_ROOT, "display-mode.json");
const readDisplayMode = () => {
  try {
    const mode = JSON.parse(fs.readFileSync(DISPLAY_MODE_FILE, "utf8"))?.mode;
    return DISPLAY_MODES.includes(mode) ? mode : "windowed";
  } catch {
    return "windowed";
  }
};
let currentDisplayMode = "windowed";
const applyDisplayMode = (win, mode) => {
  if (!win || win.isDestroyed()) return;
  if (mode === "fullscreen") {
    win.setFullScreen(true);
    return;
  }
  if (win.isFullScreen()) win.setFullScreen(false);
  if (mode === "maximized") win.maximize();
  else if (win.isMaximized()) win.unmaximize();
};
const installDesktopDisplayMode = () => {
  currentDisplayMode = readDisplayMode();
  globalThis.__ohDisplayMode = {
    get: () => {
      if (!mainWindow || mainWindow.isDestroyed()) return { supported: true, mode: currentDisplayMode };
      const mode = mainWindow.isFullScreen()
        ? "fullscreen"
        : mainWindow.isMaximized()
          ? "maximized"
          : "windowed";
      return { supported: true, mode };
    },
    set: (mode) => {
      currentDisplayMode = mode;
      try {
        const tmp = `${DISPLAY_MODE_FILE}.${process.pid}.${crypto.randomUUID()}.tmp`;
        try {
          fs.writeFileSync(tmp, JSON.stringify({ mode }));
          fs.renameSync(tmp, DISPLAY_MODE_FILE);
        } catch (err) {
          try { fs.rmSync(tmp, { force: true }); } catch { /* best-effort cleanup */ }
          throw err;
        }
      } catch (error) {
        logMain("warn", "display-mode.save", String(error?.message || error));
      }
      applyDisplayMode(mainWindow, mode);
      return { supported: true, mode };
    },
  };
};

// The Advisor's microphone through the system's own speech recognition
// (speechSystem.cjs), for POST /api/desktop/speech/listen.
const installSystemSpeech = () => {
  globalThis.__ohSystemSpeech = createSystemSpeech({ log: (level, event, message) => logMain(level, event, message) });
};

// --- map data ---------------------------------------------------------------

// Where a manifest path lives on disk: the rule scripts/fetch-map-assets.mjs
// applies with the OH_ASSETS_DIR / OH_DATA_DIR set above, so the setup check
// looks where the download writes and the server reads.
const assetTarget = (assetPath) => {
  const rel = String(assetPath).replace(/\\/g, "/");
  if (rel.startsWith("public/assets/")) return path.join(ASSETS_DIR, rel.slice("public/assets/".length));
  if (rel.startsWith("server/data/")) return path.join(DATA_DIR, rel.slice("server/data/".length));
  return path.join(USER_ROOT, rel);
};

// Which manifest entries are still missing or the wrong size. Cheap (a stat per
// file) and it is what decides whether the setup screen is shown at all, so a
// second launch goes straight into the game.
//
// Size is NOT an integrity check — it only answers "is the download finished".
// A file of the right length whose contents are not the map we published passes
// this and would then be used forever, because nothing downstream looked again.
// verifyMapData() below closes that: it runs the fetcher's --ensure pass after
// the window is up, which checks the SHA-256 of anything it has not already
// verified and quietly re-downloads what doesn't match.
// Until this build the stock world lived as the built-in scenario's own
// regions.geojson; the manifest now keeps it under server/data/stock. An
// install that already has the file needs no 55 MB download, so it is moved
// into place BEFORE the manifest is checked. server/libraryStore.js does the
// same for the installs that never pass through this screen (source, Termux).
const relocateLegacyStockMap = () => {
  try {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
    const stock = (manifest.assets ?? []).find((asset) => asset.path === "server/data/stock/regions.geojson");
    if (!stock) return;
    const target = assetTarget(stock.path);
    const legacy = path.join(USER_ROOT, "server", "data", "scenarios", "default", "regions.geojson");
    if (fs.existsSync(target) || !fs.existsSync(legacy)) return;
    // A file of another size is a map the player put there, not ours to move.
    if (fs.statSync(legacy).size !== stock.bytes) return;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(legacy, target);
  } catch {
    // Best effort: the fetcher downloads the file if this could not move it.
  }
};

// A file's SHA-256, read a megabyte at a time: a map archive runs to 100 MB,
// and this is the main process.
const sha256OfFile = (file) => {
  const hash = crypto.createHash("sha256");
  const chunk = Buffer.allocUnsafe(1 << 20);
  const fd = fs.openSync(file, "r");
  try {
    for (;;) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read <= 0) break;
      hash.update(chunk.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
};

// Until this build the fetcher resolved every manifest path against USER_ROOT,
// so a packaged beta that has been through the setup download holds the whole
// map under its OWN public/assets, where its server never looked. With the
// check, the download and the server now agreed on the shared folder, that
// install would be sent through the same 230 MB a second time. Each such file
// is moved to where it is read instead, BEFORE the manifest is checked, as the
// stock map is above.
//
// Only a file that is the published one, byte for byte: the folder it goes to
// is the stable app's too, the setup check trusts a file's size, and a file of
// the right length with other contents would be both apps' map from then on. A
// file already in the shared folder at the right size stays, and so does ours.
// Returns the release names of the files it moved.
const relocateOwnFolderMap = () => {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  } catch {
    return [];
  }
  const moved = [];
  for (const asset of manifest.assets ?? []) {
    try {
      const target = assetTarget(asset.path);
      const own = path.join(USER_ROOT, String(asset.path));
      // One folder: the stable build, a dev run, and what the beta keeps for itself.
      if (path.resolve(own) === path.resolve(target)) continue;
      if (fs.statSync(own).size !== asset.bytes) continue;
      let inPlace = false;
      try {
        inPlace = fs.statSync(target).size === asset.bytes;
      } catch {
        inPlace = false;
      }
      if (inPlace || sha256OfFile(own) !== asset.sha256) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(own, target);
      moved.push(asset.asset);
    } catch {
      // Best effort, a file at a time: nothing of ours there, or it could not
      // be moved, and the fetcher downloads it.
    }
  }
  if (moved.length) {
    logMain("info", "map.relocated", `Moved ${moved.length} map file(s) this app had downloaded into its own folder to the folder its server reads.`, { assets: moved });
  }
  return moved;
};

const missingAssets = () => {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  } catch {
    return []; // no manifest is not a reason to block the player
  }
  return (manifest.assets ?? []).filter((asset) => {
    try {
      return fs.statSync(assetTarget(asset.path)).size !== asset.bytes;
    } catch {
      return true;
    }
  });
};

// The fetcher reports a file it could not get only on stderr ("[warn] could not
// download ..."), and a packaged app shows no console, so each line goes to the
// Desktop log a player sends with a report.
const logFetcherStderr = (child, event) => {
  let pending = "";
  child.stderr.on("data", (chunk) => {
    pending += chunk.toString();
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) logMain("warn", event, line.trim());
  });
  child.stderr.on("end", () => {
    if (pending.trim()) logMain("warn", event, pending.trim());
  });
};

const activeMapFetchers = new Set();
const trackMapFetcher = (child) => {
  activeMapFetchers.add(child);
  const cleanup = () => activeMapFetchers.delete(child);
  child.once("close", cleanup);
  child.once("error", cleanup);
  return child;
};

// Runs the existing fetcher as a child process and turns its --progress lines
// into window progress. ELECTRON_RUN_AS_NODE makes our own binary behave as
// plain Node, so the player never needs Node installed.
const downloadMapData = (onProgress) =>
  new Promise((resolve) => {
    const child = trackMapFetcher(spawn(process.execPath, [FETCH_SCRIPT, "--ensure", "--progress"], {
      cwd: USER_ROOT,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    }));
    logFetcherStderr(child, "map.download");
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("@progress ")) continue;
        try {
          onProgress(JSON.parse(line.slice("@progress ".length)));
        } catch {
          /* a malformed progress line is not worth failing a download over */
        }
      }
    });
    // Never rejects: a failed download must still let the player into the game
    // (the fetcher leaves any existing file in place and warns).
    child.on("close", () => resolve());
    child.on("error", () => resolve());
  });

// Verify the map data against the manifest's checksums in the background, after
// the game is already on screen. The fetcher remembers what it has verified, so
// this is a handful of stats on a normal launch and a re-hash only when a file
// changed underneath us. Deliberately silent and non-blocking: the player never
// waits on it, and a repair looks like the same best-effort download the setup
// screen does.
const verifyMapData = () => {
  const child = trackMapFetcher(spawn(process.execPath, [FETCH_SCRIPT, "--ensure"], {
    cwd: USER_ROOT,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  }));
  logFetcherStderr(child, "map.verify");
  child.on("error", () => {});
};

// --- windows ----------------------------------------------------------------

const createSetupWindow = () =>
  new BrowserWindow({
    width: 560,
    // Tall enough for the update screen with both of its offers (open the game
    // now, download the beta) without scrolling.
    height: 470,
    resizable: false,
    // No menu bar, no dev chrome — this is a setup dialog, not a browser.
    autoHideMenuBar: true,
    backgroundColor: "#131315",
    show: false,
    webPreferences: { preload: path.join(__dirname, "preload.cjs") },
  });

// After a download that left files missing, the setup window offers "Try
// again" or "Continue without the map"; resolves with "retry" or "continue".
// Closing the window instead quits the app, as it always has.
const waitForSetupChoice = () =>
  new Promise((resolve) => {
    ipcMain.handleOnce("setup:choice", (_event, choice) => resolve(choice === "retry" ? "retry" : "continue"));
  });

// The fetcher keeps printing progress after a player closes the setup window
// (which quits the app), and a destroyed window throws on every send.
const sendToSetup = (channel, payload) => {
  if (setupWindow && !setupWindow.isDestroyed()) setupWindow.webContents.send(channel, payload);
};

// One setup window for everything shown before the game: an update installing at
// launch, then the map download if one is needed.
const openSetupWindow = async () => {
  if (setupWindow) return;
  setupWindow = createSetupWindow();
  await setupWindow.loadFile(path.join(__dirname, "setup.html"));
  setupWindow.show();
};

// "Open the game now" while an update downloads at launch.
const waitForUpdateLater = () =>
  new Promise((resolve) => {
    ipcMain.handleOnce("setup:update-later", () => resolve());
  });

// Retry on the screen of an emergency update that failed at launch. Asked for
// once per failure; a wait the automatic retry ended leaves its handler behind,
// which the next wait replaces.
const waitForUpdateRetry = () =>
  new Promise((resolve) => {
    ipcMain.removeHandler("setup:update-retry");
    ipcMain.handleOnce("setup:update-retry", () => resolve());
  });

// Electron builds NO context menu on its own — a right-click just does
// nothing, in an editable field or not. Chrome's spellchecker (spellcheck:
// true, the default, made explicit below) still runs and underlines
// misspellings, but with no menu there is nowhere to pick a suggested
// correction, let alone cut/copy/paste. This is the standard fix: build one
// from `params` on every "context-menu" event. Suggestions/dictionary first
// (only when the click actually landed on a misspelled word), then the usual
// edit actions — each one only offered when `editFlags` says it applies, so
// e.g. a right-click on plain, non-editable text doesn't offer "Paste".
const attachEditingContextMenu = (win) => {
  win.webContents.on("context-menu", (_event, params) => {
    const menu = new Menu();
    const { editFlags, dictionarySuggestions, misspelledWord } = params;

    if (misspelledWord) {
      if (dictionarySuggestions.length === 0) {
        menu.append(new MenuItem({ label: uiWord("No spelling suggestions"), enabled: false }));
      } else {
        for (const suggestion of dictionarySuggestions) {
          menu.append(new MenuItem({
            label: suggestion,
            click: () => win.webContents.replaceMisspelling(suggestion),
          }));
        }
      }
      menu.append(new MenuItem({
        label: uiWord("Add to dictionary"),
        click: () => win.webContents.session.addWordToSpellCheckerDictionary(misspelledWord),
      }));
      menu.append(new MenuItem({ type: "separator" }));
    }

    if (editFlags.canUndo) menu.append(new MenuItem({ label: uiWord("Undo"), role: "undo" }));
    if (editFlags.canRedo) menu.append(new MenuItem({ label: uiWord("Redo"), role: "redo" }));
    if (editFlags.canUndo || editFlags.canRedo) menu.append(new MenuItem({ type: "separator" }));

    if (editFlags.canCut) menu.append(new MenuItem({ label: uiWord("Cut"), role: "cut" }));
    if (editFlags.canCopy) menu.append(new MenuItem({ label: uiWord("Copy"), role: "copy" }));
    if (editFlags.canPaste) menu.append(new MenuItem({ label: uiWord("Paste"), role: "paste" }));
    if (editFlags.canSelectAll) menu.append(new MenuItem({ label: uiWord("Select All"), role: "selectAll" }));

    // Right-clicking blank space with nothing selected/editable earns none of
    // the above — popping up an empty menu would just be a dead flash. Pinned
    // to `win` explicitly rather than relying on popup()'s "focused window"
    // default, which is one assumption fewer to hold if a second window is
    // ever added.
    if (menu.items.length > 0) menu.popup({ window: win });
  });
};

// --- a page that stops -------------------------------------------------------

// The page under the window can die: out of memory, most often. Nothing used to
// answer that, and the window stayed on its own background colour, dark grey
// with no logo and no words, until the player closed the app. That is what a
// Workshop save that ran the page out of memory looked like. Now the reason goes
// to the diagnostics log, the player is told, and Reload brings the game back.
let quitting = false;

const pageGoneWording = (reason, name) => ({
  message: reason === "oom" ? uiWord("{{name}} ran out of memory.", { name }) : uiWord("{{name}}'s page stopped unexpectedly.", { name }),
  detail: uiWord("The game's page closed ({{reason}}). Reload to go back to the game; everything saved before this is kept.", { reason }),
});

const handlePageGone = (win, details, { quitting: isQuitting = false } = {}) => {
  const reason = String(details?.reason || "unknown");
  if (reason === "clean-exit" || isQuitting || !win || win.isDestroyed()) return false;
  logMain("error", "window.pageGone", `The game's page stopped (${reason}).`, { reason, exitCode: details?.exitCode });
  const name = APP_NAME;
  const { message, detail } = pageGoneWording(reason, name);
  dialog
    .showMessageBox(win, { type: "error", title: name, message, detail, buttons: [uiWord("Reload"), uiWord("Quit")], defaultId: 0, cancelId: 1, noLink: true })
    .then(({ response }) => {
      if (win.isDestroyed()) return;
      if (response === 0) win.webContents.reload();
      else app.quit();
    })
    .catch(() => {});
  return true;
};
// --- end of a page that stops

// The graphics process stopping is not the page stopping: Chromium starts it
// again and the game's own watcher redraws the map. It is written to the log,
// so a report of a black map says whether this is what happened.
app.on("child-process-gone", (_event, details) => {
  if (details?.type !== "GPU") return;
  logMain("warn", "gpu.processGone", `The graphics process stopped (${String(details.reason || "unknown")}).`, { reason: details.reason, exitCode: details.exitCode });
});

const createMainWindow = () => {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    autoHideMenuBar: true,
    backgroundColor: "#131315",
    show: false,
    title: APP_NAME,
    // Explicit even though it's already Electron's default — the whole reason
    // this window needs a context menu at all is to surface what this enables.
    webPreferences: { spellcheck: true },
  });
  // The shared page calls itself "Open Historia". Once it loads, Electron
  // would replace the beta's title with that name, making the two games
  // indistinguishable in the task switcher, even after a language change.
  if (IS_BETA) win.on("page-title-updated", (event) => event.preventDefault());
  // Ctrl+= zooms in as Ctrl+- zooms out (zoomKeys.cjs).
  attachZoomKeys(win.webContents);
  require("./campaignClock.cjs").attachCampaignClock(win.webContents, `http://localhost:${process.env.PORT || 3000}`);
  // The Advisor's microphone, for the game's own page only (microphone.cjs).
  installMicrophonePermission(win.webContents.session, {
    origin: () => `http://localhost:${process.env.PORT || 3000}`,
    systemPreferences: require("electron").systemPreferences,
  });
  // Links to GitHub/Discord open in the real browser rather than replacing the
  // game with a page the player cannot navigate back from.
  //
  // Only http(s) and mailto get out. shell.openExternal hands whatever it is
  // given to the OS, which will happily act on schemes that are not "a link":
  // file: opens a local file in its registered application, smb:/\\host leaks a
  // Windows credential hash to a remote server, and any app-registered handler
  // is fair game. The page renders AI output and community text, so what reaches
  // here is not always something the player wrote.
  const openableExternally = (target) => {
    try {
      return ["https:", "http:", "mailto:"].includes(new URL(target).protocol);
    } catch {
      return false;
    }
  };

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (openableExternally(url)) shell.openExternal(url);
    else console.warn(`[shell] refused to open ${url} externally`);
    return { action: "deny" };
  });

  // On Windows, after the page's alert/confirm/prompt closes, the window has
  // focus but the page gets no keyboard input (a chat cannot be typed into)
  // until the window is focused again, which is what Alt+Tab fixes. The page is
  // given wrappers that log a marker when such a dialog closes, and the window
  // is refocused on it. Done from here, not a preload: this window has none, on
  // purpose (see the build id above).
  if (process.platform === "win32") {
    const DIALOG_CLOSED = "__oh_dialog_closed__";
    win.webContents.on("dom-ready", () => {
      win.webContents.executeJavaScript(`(() => {
        for (const name of ["alert", "confirm", "prompt"]) {
          const original = window[name];
          if (typeof original !== "function" || original.ohRefocus) continue;
          const wrapped = function (...args) {
            try { return original.apply(window, args); } finally { console.debug(${JSON.stringify(DIALOG_CLOSED)}); }
          };
          wrapped.ohRefocus = true;
          window[name] = wrapped;
        }
      })();`).catch(() => {});
    });
    win.webContents.on("console-message", (...args) => {
      // Electron passes one details object; older versions passed (event, level, message).
      const message = typeof args[2] === "string" ? args[2] : args[0]?.message;
      if (message !== DIALOG_CLOSED || win.isDestroyed()) return;
      win.blur();
      win.focus();
      win.webContents.focus();
    });
  }

  // Keep the game IN the game window. This window has no address bar, no back
  // button and an auto-hidden menu, so a link that navigates it away strands the
  // player on a page they cannot leave — and hands anything that can render a
  // link a full-window canvas to imitate the app on. Same-origin navigation (the
  // local server the app itself serves) is the app working normally; anything
  // else is a link, and links open in the real browser.
  win.webContents.on("will-navigate", (event, targetUrl) => {
    const appOrigin = `http://localhost:${process.env.PORT || 3000}`;
    if (targetUrl.startsWith(`${appOrigin}/`) || targetUrl === appOrigin) return;
    event.preventDefault();
    if (openableExternally(targetUrl)) shell.openExternal(targetUrl);
  });
  attachEditingContextMenu(win);
  win.webContents.on("render-process-gone", (_event, details) => handlePageGone(win, details, { quitting }));
  win.once("ready-to-show", () => {
    // The display mode chosen last time (installDesktopDisplayMode).
    if (currentDisplayMode !== "windowed") applyDisplayMode(win, currentDisplayMode);
    win.show();
    // How far a start got: an app that closes before this line never showed
    // its window.
    logMain("info", "window.shown", `The game's window is up (${currentDisplayMode}).`);
    // The game's window is up. When these files are a set an update put
    // together, that is what says they start (electron/bootstrap.cjs counts a
    // start that never gets here, and gives the set up after two).
    globalThis.__ohPayload?.confirm?.();
  });
  // A shared game's hidden engine window would otherwise keep the app running
  // with nothing on screen.
  win.on("closed", closeEngineWindow);
  return win;
};

// --- boot -------------------------------------------------------------------

// Find a port nothing else holds, starting at `start`. requestSingleInstanceLock
// already stops US from double-binding, but it cannot help when something else
// owns the port — Docker publishing 3000, another dev server, Grafana. Then
// server.js's app.listen() fails and the failure reaches the main process as an
// uncaught exception: the raw "A JavaScript error occurred in the main process"
// dialog, with no hint that a port is the problem. server.js DOES have a friendly
// EADDRINUSE handler, but it attaches to the returned server on the line AFTER
// listen(), which is too late if listen() throws synchronously rather than
// emitting. Probing first sidesteps the whole question: by the time server.js
// runs, the port it is about to take is known free.
// Every address the server might end up bound to. A port counts as free only if
// it is free on ALL of them, because a bind that succeeds on one says nothing
// about another.
//
// This used to probe the wildcard alone, reasoning that a loopback-only probe
// would miss a 0.0.0.0 publisher. True, but the reverse is what actually reaches
// players, and it is worse: on Windows a wildcard bind SUCCEEDS beside a listener
// on a specific interface (the same SO_REUSEADDR behaviour server/network.test.js
// skips its rebind-rollback assertion for on win32 and darwin). Docker Desktop
// publishes on 127.0.0.1, so it holds 127.0.0.1:3000 while 0.0.0.0:3000 still
// binds cleanly — the probe called 3000 free, server.js bound loopback, and the
// app died on EADDRINUSE with an empty window. Reported from a laptop running
// Docker, 2026-09-04.
//
// Loopback first: it is what the server binds by default, so the common conflict
// is settled without a wildcard bind at all.
const probeHosts = () => {
  const hosts = ["127.0.0.1", null]; // null = the wildcard, i.e. listen(port)
  // A player who has pointed OH_HOST at one interface has the server binding
  // exactly that, and on Windows neither probe above can see a conflict on it.
  const forced = String(process.env.OH_HOST || "").trim();
  if (forced && forced !== "0.0.0.0" && !hosts.includes(forced)) hosts.push(forced);
  return hosts;
};

const canBind = (port, host) =>
  new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    // An address we cannot even parse is not a reason to reject the port.
    try {
      if (host) probe.listen(port, host);
      else probe.listen(port);
    } catch {
      resolve(true);
    }
  });

const findFreePort = async (start, attempts = 20) => {
  const hosts = probeHosts();
  for (let port = start; port < start + attempts; port += 1) {
    let free = true;
    for (const host of hosts) {
      // Sequential on purpose: probing one port on two addresses at once has the
      // two racing each other, and the first refusal is already the answer.
      free = await canBind(port, host);
      if (!free) break;
    }
    if (free) return port;
  }
  throw new Error(`No free port found in ${start}-${start + attempts - 1}.`);
};

// The port this launch asked for, before the search moved on from a taken one.
let requestedPort = 3000;

// Starting the server is importing it: server.js calls app.listen() at module
// scope. It reads OH_DATA_DIR / OH_ASSETS_DIR / PORT, all set before the import.
const startServer = async () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  const requested = Number(process.env.PORT) || 3000;
  requestedPort = requested;
  const port = await findFreePort(requested);
  if (port !== requested) {
    console.log(`Port ${requested} is in use — starting Open Historia on ${port} instead.`);
    logMain("warn", "server.portInUse", `Port ${requested} is in use; using ${port} instead.`);
  }
  // Both server.js and the loadURL below read this, so they cannot disagree.
  process.env.PORT = String(port);
  const mod = await import(`file://${path.join(APP_ROOT, "server", "server.js").replace(/\\/g, "/")}`);
  const server = mod?.httpServer;
  if (server && !server.listening) {
    await new Promise((resolve, reject) => {
      const onListening = () => { server.off("error", onError); resolve(); };
      const onError = (err) => { server.off("listening", onListening); reject(err); };
      server.once("listening", onListening);
      server.once("error", onError);
    });
  }
};

// An unsigned Mac app opened where it was downloaded, rather than from the
// Applications folder it was dragged to, is run by macOS from a temporary
// read-only copy (App Translocation). Restarting from that copy is not to be
// relied on: an update installed at launch that restarts the app can leave the
// player with a window that opened and closed. There the update is left for the
// next start, which runs it, and the game opens at once.
const runsTranslocated = () => process.platform === "darwin" && process.execPath.includes("/AppTranslocation/");

const boot = async () => {
  // Which copy of the app's files this start runs: the installed ones, or a
  // set an update put together (electron/bootstrap.cjs decided, and says why).
  const files = globalThis.__ohPayload;
  logMain("info", "app.files", files?.root ? `update ${files.build}, from ${files.root}` : `as installed (${files?.reason || "no bootstrap"})`, {
    // Which computer this start is on: a report of an app that will not open
    // says little without the system and the chip.
    system: `${process.platform} ${process.arch} ${(() => {
      try {
        return require("node:os").release();
      } catch {
        return "";
      }
    })()}`,
    electron: process.versions.electron,
    // Where the app runs from: the Applications folder, where it was
    // downloaded, or macOS's temporary copy of it (runsTranslocated).
    from: path.dirname(process.execPath),
  });
  // The server's port can be taken after the free one was found; it reports
  // that here, so the player is told rather than the app closing (server.js).
  globalThis.__ohFatal = reportFatalBootError;
  const updater = installAutoUpdater();
  // Opening the game installs a waiting update before anything else starts
  // (electron/launchUpdate.cjs); the banner is for one found while it is open.
  // Nothing here may stop the game opening: any failure opens it as before.
  const launchUpdate = await runLaunchUpdate({
    // Without update checks (the installer's privacy page) there is nothing to ask.
    updater: INSTALL_OPTIONS.checkUpdates ? updater : null,
    fs,
    recordFile: path.join(USER_ROOT, "launch-update.json"),
    showWindow: openSetupWindow,
    // The stable app's update screen also offers the beta (setup.html); the
    // beta has nothing newer to offer, nor has a standalone build.
    send: (payload) => sendToSetup("setup:update", { ...payload, betaOffer: !IS_BETA && !IS_STANDALONE }),
    waitForLater: waitForUpdateLater,
    canRestart: () => !runsTranslocated(),
    // An emergency update (electron/emergencyUpdate.cjs) has no "Open the game
    // now": it installs, or says why not and offers Retry and Quit.
    readFeed: readReleaseFeed,
    currentBuild: String(process.env.OH_DESKTOP_BUILD || ""),
    waitForRetry: waitForUpdateRetry,
    log: logMain,
  }).catch((error) => {
    logMain("warn", "updater.launchFailed", String(error?.message || error));
    return { installing: false };
  });
  ipcMain.removeHandler("setup:update-later");
  ipcMain.removeHandler("setup:update-retry");
  // Quitting into the installer, which reopens the game on the new version.
  // (Or an emergency update that is in place and waits for the player to close
  // the game and open it again: its window stays, and nothing else starts.)
  if (launchUpdate.installing) return;
  // This app's own file, downloaded once per install or update and never
  // again (electron/appFile.cjs): how installs are counted. In the background;
  // the game opens whether it goes through or not.
  // Not when the player said no on the installer's privacy page.
  if (INSTALL_OPTIONS.countInstall) void fetchAppFileOnce({
    channel: CHANNEL,
    packaged: app.isPackaged,
    markFile: path.join(USER_ROOT, "app-file.json"),
    fs,
    fetchImpl: (url, init) => require("electron").net.fetch(url, init),
    log: logMain,
  });
  installSharedGameEngine();
  installDesktopDisplayMode();
  installSystemSpeech();
  relocateLegacyStockMap();
  relocateOwnFolderMap();
  let pending = missingAssets();
  while (pending.length) {
    await openSetupWindow();
    const totalBytes = pending.reduce((sum, asset) => sum + asset.bytes, 0);
    let doneBytes = 0;
    let currentAsset = "";
    await downloadMapData(({ asset, received, total }) => {
      if (asset !== currentAsset) {
        if (currentAsset) doneBytes += pending.find((a) => a.asset === currentAsset)?.bytes ?? 0;
        currentAsset = asset;
      }
      sendToSetup("setup:progress", {
        asset,
        received: doneBytes + received,
        total: totalBytes,
        assetTotal: total,
      });
    });
    // The fetcher always exits 0 (it must never block a launch or an update),
    // so whether the download worked is read off the disk. A player who hit a
    // network blip used to be sent into a blank world with no word about it.
    pending = missingAssets();
    if (!pending.length) {
      sendToSetup("setup:done");
      break;
    }
    logMain("warn", "map.incomplete", `${pending.length} map file(s) still missing after the download.`, {
      assets: pending.map((asset) => asset.asset),
    });
    sendToSetup("setup:failed", { missing: pending.length });
    if ((await waitForSetupChoice()) !== "retry") {
      sendToSetup("setup:done");
      break;
    }
  }

  await startServer();
  mainWindow = createMainWindow();
  const port = process.env.PORT || 3000;
  // Not awaited: these are other origins than the one about to load, and
  // deleting gigabytes must not hold the window up.
  clearOtherPortsCaches(mainWindow.webContents.session, { port: Number(port), requested: requestedPort })
    .then((cleared) => {
      if (cleared.failed) logMain("warn", "cache.otherPorts", `${cleared.failed} of ${cleared.origins} other ports' caches could not be cleared.`);
    })
    .catch(() => {});
  await mainWindow.loadURL(`http://localhost:${port}`);
  setupWindow?.close();
  setupWindow = null;
  // No dialog asks the player to get the beta any more: "make it so when beta
  // is merged to main this popup is removed from the stable app" (the owner,
  // 2026-11-02). The beta never showed it; the stable app stops once this
  // reaches main. The update window's own Download the beta button stays.
  // The game is up; now confirm the map on disk is still the map we shipped.
  verifyMapData();
};

// A boot failure used to be an unhandled rejection: it reached the Desktop log and
// nothing else, leaving an empty window on screen and the player with nothing to
// act on. "It does not launch" is what that looks like from outside. Whatever
// went wrong, say it and stop.
const reportFatalBootError = (error) => {
  const message = String((error && error.message) || error || "Unknown error");
  logMain("error", "main.bootFailed", message, { code: error && error.code });
  const name = APP_NAME;
  const portClash = (error && error.code === "EADDRINUSE") || message.includes("EADDRINUSE") || message.startsWith("No free port");
  dialog.showErrorBox(
    uiWord("{{name}} could not start", { name }),
    portClash
      ? `${uiWord("{{name}} runs its own local server, and every port it tried is already taken by another program.", { name })}\n\n`
        + `${uiWord("Docker Desktop is the usual culprit — it holds 3000 and 3001 on many machines. Close it, or set PORT to a free port before launching, then start {{name}} again.", { name })}\n\n${message}`
      : `${message}\n\n${uiWord("The full error is in the diagnostics log under Settings.")}`,
  );
  app.quit();
};

// One instance only: a second launch would hit EADDRINUSE on the server port and
// die, which reads to the player as "the app is broken".
// Discord starts the game through this protocol when the player presses Join
// on a friend's invitation to a shared game and the game is not running; once
// it is, Discord hands over the game to join (server/discordPresence.js). The
// id is the server's DISCORD_APPLICATION_ID. Installed builds only: a
// development run would register the bare Electron binary.
const DISCORD_APPLICATION_ID = "1529270119916896326";
const registerDiscordLaunch = () => {
  if (!app.isPackaged || String(process.env.OH_DISCORD_PRESENCE ?? "1") === "0") return;
  // Said no on the installer's privacy page: no link handler, and one an
  // earlier version of the app left behind comes off.
  if (!INSTALL_OPTIONS.discordLaunch) {
    try { app.removeAsDefaultProtocolClient(`discord-${DISCORD_APPLICATION_ID}`); } catch { /* nothing registered */ }
    return;
  }
  try {
    app.setAsDefaultProtocolClient(`discord-${DISCORD_APPLICATION_ID}`);
  } catch {
    // Without it Discord can still hand a join to a running game.
  }
};

// The game's window, brought forward: by a second launch, and on macOS by a
// click on the app in the Dock or in Finder while it is running, which starts
// nothing new and used to show nothing either.
const bringGameForward = () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
};

if (!app.requestSingleInstanceLock()) {
  // Another copy of the app holds the lock and is brought forward instead.
  // Said in the log, because from outside this start looks like an app that
  // opens and closes at once.
  logMain("info", "app.alreadyRunning", "Another copy of the app is running; it was brought forward and this start closed.");
  app.quit();
} else {
  registerDiscordLaunch();
  globalThis.__ohShutdown = () => app.quit();
  app.on("second-instance", bringGameForward);
  app.on("activate", bringGameForward);
  app.whenReady().then(boot).catch(reportFatalBootError);
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    quitting = true;
    globalThis.__ohSystemSpeech?.stopAll();
    for (const child of activeMapFetchers) {
      try { child.kill(); } catch { /* already exited */ }
    }
    activeMapFetchers.clear();
  });
  app.on("before-quit", (event) => {
    if (engineWindow && !engineWindow.isDestroyed()) {
      event.preventDefault();
      void closeEngineWindow().finally(() => app.quit());
    }
  });
  ipcMain.handle("setup:cancel", () => app.quit());
  // "Download the beta" on the update screen: in the player's own browser, so
  // the download is where they can see it. Nothing about this launch changes:
  // the update goes on installing.
  ipcMain.handle("setup:open-beta", () => shell.openExternal(BETA_DOWNLOAD_URL));
  ipcMain.handle("setup:open-native", () => shell.openExternal(NATIVE_DOWNLOAD_URL));
}
