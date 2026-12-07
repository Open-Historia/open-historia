/*! Open Historia — portions (CORS, AI relay, shutdown endpoint, hub proxy) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { spawn } from "child_process";
import crypto from "crypto";
import dns from "dns";
import express from "express";
import fs from "fs";
import http from "http";
import https from "https";
import os from "os";
import path from "path";
import url from "url";
import { StoreError, httpStatusOf } from "./storeError.js";
import {
  createGame,
  createScenario,
  deleteGame,
  deleteScenario,
  emptyTrash,
  ensureGameStore,
  ensureScenarioStore,
  exportGameBundle,
  exportScenarioBundle,
  getGameCatalog,
  getGameDetails,
  getLibraryCatalog,
  getScenarioCatalog,
  getScenarioDetails,
  scenarioMapFingerprint,
  readScenarioLanguagePack,
  importGameBundle,
  importScenarioBundle,
  listScenariosNamingTiledBasemap,
  migrateEmbeddedTiledArchives,
  listTrash,
  purgeOldTrash,
  restoreFromTrash,
  restoreScenarioBasemap,
  TRASH_KEEP_DAYS,
  updateScenarioFromBundle,
  readGameSnapshots,
  readGameParkedTurn,
  readRuntimeJsonAsset,
  resolveRuntimeGeojsonAsset,
  resolveRuntimeRestorePoint,
  removeGameAsset,
  removeGameParkedTurn,
  removeScenarioAsset,
  resolveGameUploadAsset,
  resolveScenarioCoarseRegionsAsset,
  resolveScenarioUploadAsset,
  resolveRuntimeBinaryAsset,
  resolveEarlierBuiltInMap,
  setActiveGame,
  setActiveGameHold,
  setSelectedScenario,
  updateGame,
  updateScenario,
  uploadGameAsset,
  uploadScenarioAsset,
  writeGameSnapshots,
  writeGameParkedTurn,
  writeRuntimeJsonAsset,
  writeRuntimeTurnState,
  MAP_ASSETS_DIR,
} from "./libraryStore.js";
import {
  createMapEditorDocument,
  deleteMapEditorDocument,
  ensureMapEditorStore,
  getMapEditorCatalog,
  getMapEditorDocument,
  updateMapEditorDocument,
} from "./mapEditorStore.js";
import {
  createBasemap,
  deleteBasemap,
  ensureBasemapStore,
  clearInterruptedDownloads,
  createTiledBasemap,
  findBasemapMetaByHash,
  findOfficialBasemapMeta,
  getBasemapArchivePath,
  getBasemapCatalog,
  getBasemapPayload,
  getBasemapMeta,
  incomingArchivePath,
  setTiledBasemapFallback,
  tagOfficialBasemaps,
} from "./basemapStore.js";
import {
  TooLargeError,
  cancelInstallJob,
  downloadToFile,
  getInstallJob,
  receiveToFile,
  startInstallJob,
} from "./tiledBasemaps.js";
import {
  createOfficialCatalogReader,
  findOfficialEntry,
  isOfficialReleaseUrl,
  latestOfficialVersion,
} from "./officialBasemaps.js";
import { listFlags, createFlag, deleteFlag } from "./flagStore.js";
import { HUB_COUNT_KEY, HUB_IMPORTED_KEY, keepHubCountKey, mergeHubImported } from "./hubImported.js";
import { HUB_CACHE_NAMES_MARKER, renameHubCacheBundles, renameScenarioBundleBytes, writeFileAtomic } from "./scenarioBundleNames.js";
import {
  clearHubCache,
  hubCacheUsage,
  pruneHubCache,
  saveCappedBody,
  sweepHubCache,
  tooLargeError,
  touchEntry,
} from "./hubCache.js";
import {
  MUSIC_LIBRARY_DIR,
  clearMusicLibrary,
  createMusicLibrary,
  musicLibraryUsage,
  tidyMusicLibrary,
} from "./musicLibrary.js";
import {
  allowedCorsOrigin,
  allowedHostNames,
  crossOriginWriteAllowed,
  isAllowedHostHeader,
  isAllowedHubUrl,
  isLoopbackAddress,
  metadataGuardedLookup,
  parseByteRange,
  RELAY_BLOCKED_CODE,
  relayTargetAllowed,
  sanitizeRelayHeaders,
} from "./security.js";
import { appendLog, clearLog, readLogSince } from "./logStore.js";
import { desktopDownloadFor } from "./desktopDownload.js";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
import { DATA_DIR } from "./dataDir.js";
import { AGENT_REQUESTS_DIR, writeAgentFolder, writeAgentSubagents } from "./agentFolder.js";
import { handleMcpMessage, tokenMatches } from "./agentMcp.js";
import { AGENT_WAIT_MS, createAgentQueue } from "./agentQueue.js";
import { appKindOf } from "./appKind.js";
import { createClockOffsetCache } from "./clockOffset.js";
import { createStandInLeases } from "./standInLeases.js";
import { ENGINE_CREDENTIAL_HEADER, hostedWriteRefusal } from "./oneWriter.js";
import { createDiscordPresence, DISCORD_APPLICATION_ID, normalizePresence } from "./discordPresence.js";
const app = express();
const PORT = process.env.PORT || 3000;
const distDir = path.join(__dirname, "../dist");

// WHERE THIS LISTENS is the real access control. Every /api route is
// unauthenticated by design — it is a personal game server, and the app has no
// login — so anyone who can open a socket to it can read, overwrite and delete
// every game and scenario. The cross-origin guard below cannot change that: it
// keeps a *browser* on another site out, but a non-browser client just sends a
// matching Origin header (see server/security.js).
//
// So this used to be `app.listen(PORT)`, which binds every interface: on a café
// or dorm network, every device on it had full control of the player's saves.
// Now it binds loopback unless the player asks for LAN play — which they need
// for the Android client and for "play from another room", so asking has to be
// easy. Three ways, in precedence order:
//
//   1. OH_HOST, for headless boxes, Termux and anyone scripting it:
//        OH_HOST=0.0.0.0 node server/server.js     # any device on the network
//        OH_HOST=192.168.1.9 node server/server.js # one interface only
//      When set it WINS and pins the setting — the in-game toggle reports that
//      the environment owns the decision rather than fighting it.
//   2. The in-game toggle (Settings → Network → "Let other devices connect"),
//      which persists to network-settings.json and rebinds the listener live —
//      no restart, no terminal. This is what the desktop app uses, where an
//      environment variable is not a thing a player can set.
//   3. Neither: loopback. The desktop app, Termux on the same phone and a
//      browser on the same machine all arrive over loopback, so the default
//      costs them nothing.
const NETWORK_SETTINGS_FILE = path.join(DATA_DIR, "network-settings.json");
const LOOPBACK_HOST = "127.0.0.1";
const ALL_INTERFACES_HOST = "0.0.0.0";

const isLanHost = (host) => host !== LOOPBACK_HOST && host !== "localhost" && host !== "::1";

// lanAccess: the listener's binding. relayForLan: whether the AI relay answers
// other devices too (see ALLOW_REMOTE_RELAY by the relay).
const readNetworkSettings = () => {
  try {
    const parsed = JSON.parse(fs.readFileSync(NETWORK_SETTINGS_FILE, "utf8"));
    return { lanAccess: parsed?.lanAccess === true, relayForLan: parsed?.relayForLan === true };
  } catch {
    return { lanAccess: false, relayForLan: false };
  }
};

// Merged into what is saved, so changing one setting keeps the other.
const writeNetworkSettings = (changes) => {
  const settings = { ...readNetworkSettings(), ...changes };
  writeFileAtomic(NETWORK_SETTINGS_FILE, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
};

// Set = the environment decides and the toggle is read-only.
const HOST_FROM_ENV = process.env.OH_HOST || "";
let HOST = HOST_FROM_ENV || (readNetworkSettings().lanAccess ? ALL_INTERFACES_HOST : LOOPBACK_HOST);
let LAN_ENABLED = isLanHost(HOST);
// What the toggle last asked for. HOST only changes once a rebind has landed,
// a moment after the reply, so a second flip compared against HOST saw the old
// binding, matched it and did nothing: on-then-off left the switch showing Off
// and network-settings.json saying on while the server went to 0.0.0.0.
let requestedHost = HOST;
let rebindTimer = null;

// The addresses a phone or another computer would actually type in. Doing this
// here is the difference between "enable LAN play" being a setting and being a
// chore: the player never has to go and find their own IP.
const lanAddresses = () =>
  Object.entries(os.networkInterfaces()).flatMap(([name, addresses]) =>
    (addresses ?? [])
      .filter((address) => address.family === "IPv4" && !address.internal)
      .map((address) => ({ interface: name, url: `http://${address.address}:${PORT}` })),
  );

// Body limits. These used to be 2048mb, which let a single request exhaust the
// process's memory before any handler ran. The real ceiling is a scenario bundle
// with an embedded basemap; the hub caps those at 200 MB (HUB_MAX_BUNDLE_BYTES),
// so 512 MB leaves room for a hand-built import several times that size while
// still refusing a body that exists only to OOM the server.
const recordRawBodyLength = (req, _res, buf) => { req.rawBodyLength = buf.length; };
const jsonParser = express.json({ limit: "64mb", verify: recordRawBodyLength });
const largeJsonParser = express.json({ limit: "512mb", verify: recordRawBodyLength });
const localOnly = (req, res, next) => {
  if (isLoopbackAddress(req.socket?.remoteAddress)) return next();
  return sendError(res, 403, new Error("This action is only available on the host machine."));
};
const uploadParser = express.raw({ type: () => true, limit: "512mb" });

// DNS rebinding: a web page that re-points its own name at 127.0.0.1 reaches
// this server over loopback with an Origin and Host that match each other, so
// every check below would wave it through. Refuse a Host this server does not
// answer to before anything else runs (server/security.js isAllowedHostHeader).
// IP addresses and localhost always work; a name someone types on the LAN
// (this computer's own name, or one behind a proxy) goes in OH_ALLOWED_HOSTS.
const ALLOWED_HOST_NAMES = allowedHostNames([
  ...String(process.env.OH_ALLOWED_HOSTS || "").split(","),
  HOST_FROM_ENV,
  os.hostname(),
  `${os.hostname()}.local`,
]);
app.use((req, res, next) => {
  if (isAllowedHostHeader(req.headers.host, ALLOWED_HOST_NAMES)) return next();
  return sendError(
    res,
    403,
    new Error("This server only answers to localhost, its IP addresses and the names listed in OH_ALLOWED_HOSTS."),
  );
});

// The Android app's connect screen lives on the WebView's own origin, so its
// probe of this server is a cross-origin request — without these headers the
// phone blocks it (CORS) and the app can never connect.
//
// This was `Access-Control-Allow-Origin: *`, on the reasoning that the API is
// open to whoever can reach it anyway so a blanket allow changes nothing. That
// holds for someone already on the network; it does NOT hold for a random
// website. Reads are "safe methods", so the write guard below never sees them —
// with `*`, any page in any tab could fetch /api/games off the player's own
// machine and read the response. An allowlist keeps the phone working and puts
// the same-origin policy back in front of everyone else.
app.use((req, res, next) => {
  const corsOrigin = allowedCorsOrigin(req.headers.origin, req.headers.host, {
    allowAll: process.env.OH_ALLOW_CROSS_ORIGIN === "1",
  });
  // Vary regardless of the outcome: the answer depends on the request's Origin,
  // so a cache must not reuse one origin's response for another.
  res.setHeader("Vary", "Origin");
  if (corsOrigin) res.setHeader("Access-Control-Allow-Origin", corsOrigin);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  // PMTiles range reads are cross-origin from the phone shell. Range is
  // CORS-safelisted so 206s work, but pmtiles' recovery path for a very small
  // archive reads Content-Range off a 416 — and a non-exposed header reads as
  // absent, which it reports as a hard error.
  res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
  // Chrome's Private Network Access preflights loopback/LAN targets and
  // requires this opt-in on top of regular CORS. Only worth sending to an origin
  // we are already answering — offering it to everyone advertises a localhost
  // service to any page that cares to look.
  if (corsOrigin) res.setHeader("Access-Control-Allow-Private-Network", "true");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

// Per-IP fixed-window rate limit for requests that arrive over the network.
// Loopback is exempt: the game itself
// polls runtime state briskly and it is not the traffic this is here for. Only
// meaningful when OH_HOST opens the server up at all, which is exactly when an
// unauthenticated API benefits from a ceiling on how fast it can be hammered.
const RATE_LIMIT_PER_MIN = Number(process.env.OH_RATE_LIMIT) || 1200;
const rateHits = new Map();
const rateTimer = setInterval(() => rateHits.clear(), 60000);
if (typeof rateTimer.unref === "function") rateTimer.unref();

app.use((req, res, next) => {
  const address = req.socket?.remoteAddress;
  if (isLoopbackAddress(address)) return next();
  const count = (rateHits.get(address) || 0) + 1;
  rateHits.set(address, count);
  if (count > RATE_LIMIT_PER_MIN) {
    res.setHeader("Retry-After", "60");
    return sendError(res, 429, new Error("Too many requests — slow down."));
  }
  next();
});

ensureScenarioStore();
ensureGameStore();
ensureMapEditorStore();
ensureBasemapStore();
clearInterruptedDownloads();
// A scenario or game still carrying a tiled archive inside it (the first cut of
// scenario relief) moves it into the Basemap library (docs/adr/0005).
migrateEmbeddedTiledArchives().catch((error) => console.warn("[basemaps] moving embedded archives into the library failed:", error.message));

// What was deleted more than TRASH_KEEP_DAYS ago goes for good.
try {
  const purged = purgeOldTrash();
  if (purged.removed) console.log(`[trash] deleted ${purged.removed} item(s) older than ${TRASH_KEEP_DAYS} days for good`);
} catch (error) {
  console.warn(`[trash] purge failed: ${error.message}`);
}

// `extra`: fields to send beside the message, for a caller that has to tell
// one failure from another without reading the words (the AI relay marks an
// endpoint it could not connect to).
const sendError = (res, statusCode, error, extra = undefined) => {
  const effectiveStatus = error instanceof StoreError ? httpStatusOf(error, statusCode) : statusCode;
  const message = error instanceof Error ? error.message : String(error);
  // Node hides WHAT failed behind a bare "fetch failed" / "socket hang up" and
  // puts the real cause on error.cause — which is the difference between a
  // mistyped endpoint (ENOTFOUND), a backend that is not running
  // (ECONNREFUSED) and a request that ran past a timeout
  // (UND_ERR_HEADERS_TIMEOUT). The player's copied bug report is the only place
  // any of this is ever read, and it used to say "fetch failed" and nothing
  // else. Appended rather than substituted: the message is what a human reads.
  const detail = error instanceof Error
    ? (error.cause?.code || error.cause?.message || error.code || "")
    : "";
  const reported = detail && !message.includes(detail) ? `${message} (${detail})` : message;
  // Single choke point for every API failure, which is what makes logging them
  // one line rather than forty.
  appendLog({
    level: effectiveStatus >= 500 ? "error" : "warn",
    source: "server",
    event: `http.${effectiveStatus}`,
    message: reported,
    data: error instanceof Error && error.stack ? { stack: error.stack } : undefined,
  });
  res.status(effectiveStatus).json({ error: reported, ...extra });
};

// An optional asset a scenario or game simply does not have — its stats sheet,
// flags, tags — is an answer, not a failure: the client asks for each on every
// read and falls back to the default. Logged as a warning with a stack, the
// stats sheet alone put eight entries a turn into a player's diagnostics log.
// Anything else (an unknown scenario, an unsupported key) is still an error.
const sendAssetMissing = (res, error) => {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/^Asset not found: /.test(message)) {
    res.status(404).json({ error: message });
    return;
  }
  sendError(res, 404, error);
};
// Block cross-origin state-changing requests (CSRF / drive-by protection).
// The CORS allowlist above lets the Android connect screen (on the WebView's own
// origin) *probe* this server — a GET. Without this guard, any web page the
// player happens to be visiting could also POST/PUT/DELETE to localhost: delete
// saved maps and games, drive the AI relay, or hit /api/server/shutdown. The app
// serves its own SPA, so real gameplay writes are same-origin (Origin host ===
// Host); no-Origin writes are trusted only from loopback.
//
// This stops browsers, which is what CSRF is. It does NOT stop a non-browser
// client on the network, which sets Origin and Host itself — that is what the
// loopback default is for, not this. Set OH_ALLOW_CROSS_ORIGIN=1 to
// restore the old fully-open behavior (this guard off, CORS back to `*`).
const ALLOW_CROSS_ORIGIN_WRITES = process.env.OH_ALLOW_CROSS_ORIGIN === "1";
app.use((req, res, next) => {
  const decision = crossOriginWriteAllowed({
    method: req.method,
    origin: req.headers.origin,
    host: req.headers.host,
    remoteAddress: req.socket?.remoteAddress,
    allowAll: ALLOW_CROSS_ORIGIN_WRITES,
  });
  if (decision.allowed) {
    return next();
  }
  return sendError(
    res,
    403,
    new Error("Cross-origin write blocked. Set OH_ALLOW_CROSS_ORIGIN=1 on the server to allow it."),
  );
});

const streamBinaryFile = (req, res, sourcePath, contentType = "application/octet-stream") => {
  const stats = fs.statSync(sourcePath);
  const totalSize = stats.size;
  const rangeHeader = req.headers.range;

  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "no-store");

  const pipeStream = (stream) => {
    stream.once("error", (error) => {
      if (!res.headersSent) sendError(res, error?.code === "ENOENT" ? 404 : 500, error);
      else res.destroy(error);
    });
    res.once("close", () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.pipe(res);
  };

  if (!rangeHeader) {
    res.setHeader("Content-Length", totalSize);
    pipeStream(fs.createReadStream(sourcePath));
    return;
  }

  const range = parseByteRange(rangeHeader, totalSize);
  if (range.status === 416) {
    res.status(416).setHeader("Content-Range", `bytes */${totalSize}`).end();
    return;
  }
  const { start: clampedStart, end: clampedEnd } = range;

  res.status(206);
  res.setHeader("Content-Length", clampedEnd - clampedStart + 1);
  res.setHeader("Content-Range", `bytes ${clampedStart}-${clampedEnd}/${totalSize}`);
  pipeStream(fs.createReadStream(sourcePath, { end: clampedEnd, start: clampedStart }));
};

const INSTITUTION_LOGO_DATA_URL = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i;
const MAX_INSTITUTION_LOGO_BYTES = 512 * 1024;

const sendInstitutionLogo = (res, dataUrl) => {
  const match = INSTITUTION_LOGO_DATA_URL.exec(String(dataUrl || ""));
  if (!match) throw new Error("Institution logo is missing or invalid.");
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > MAX_INSTITUTION_LOGO_BYTES) {
    throw new Error("Institution logo is empty or exceeds the server size limit.");
  }
  const subtype = match[1].toLowerCase();
  const contentType = subtype === "jpg" ? "image/jpeg" : `image/${subtype}`;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", buffer.length);
  res.send(buffer);
};

const readScenarioInstitutionLogoMap = (scenarioId) => {
  const asset = resolveScenarioUploadAsset(scenarioId, "institutionLogos");
  const parsed = JSON.parse(fs.readFileSync(asset.sourcePath, "utf8"));
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
};

// Global client preferences (currently the UI language) shared by every
// device that plays through this server — the phone app and desktop browser
// see the same choice, instead of each browser keeping its own.
const uiSettingsFile = path.join(DATA_DIR, "ui-settings.json");

const readUiSettings = () => {
  try {
    return JSON.parse(fs.readFileSync(uiSettingsFile, "utf8"));
  } catch {
    return {};
  }
};

app.get("/api/ui-settings", (_req, res) => {
  res.json(readUiSettings());
});

// Language packs. Two layers merge:
//  - shipped packs (public/lang/<code>.json, arrive with updates) hold every
//    fixed string of the interface (scripts/i18n/), so it never needs an AI
//    call in those languages;
//  - saved packs (server/data/lang/<code>.json) accumulate every translation
//    generated at runtime: what a scenario or a player made. They live under
//    server/data, which the update script never touches, so they survive
//    updates. Shipped entries win: a saved entry for a string a pack now
//    covers is an older AI translation, made before the pack had it.
const shippedLangDir = fs.existsSync(path.join(distDir, "lang"))
  ? path.join(distDir, "lang")
  : path.join(__dirname, "../public/lang");
const savedLangDir = path.join(DATA_DIR, "lang");

const isLangCode = (code) => /^[a-z]{2,3}$/.test(code);

const readLangPack = (dir, code) => {
  // `code` arrives from the :code route param and is interpolated into a
  // filename below. The route handlers check it too, but this is the function
  // that actually touches the path, so it rejects anything that is not a bare
  // language code rather than trusting every future caller to have done so.
  if (!isLangCode(code)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, `${code}.json`), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

app.get("/api/lang/:code", (req, res) => {
  const code = String(req.params.code || "").toLowerCase();
  if (!isLangCode(code)) {
    return sendError(res, 400, "Invalid language code.");
  }
  res.json({ ...readLangPack(savedLangDir, code), ...readLangPack(shippedLangDir, code) });
});

app.put("/api/lang/:code", largeJsonParser, (req, res) => {
  try {
    const code = String(req.params.code || "").toLowerCase();
    if (!isLangCode(code)) {
      return sendError(res, 400, "Invalid language code.");
    }
    const entries = req.body?.entries;
    if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
      return sendError(res, 400, "Body must be { entries: { source: translation } }.");
    }
    const saved = readLangPack(savedLangDir, code);
    // What the shipped pack covers is not saved again (it would never be read).
    const shipped = readLangPack(shippedLangDir, code);
    let added = 0;
    for (const [source, translated] of Object.entries(entries)) {
      if (typeof source === "string" && typeof translated === "string" &&
          source.length <= 3000 && translated.length <= 6000 && !Object.hasOwn(shipped, source)) {
        if (saved[source] !== translated) {
          saved[source] = translated;
          added += 1;
        }
      }
    }
    if (added > 0) {
      writeFileAtomic(path.join(savedLangDir, `${code}.json`), JSON.stringify(saved), "utf8");
    }
    res.json({ saved: added, total: Object.keys(saved).length });
  } catch (error) {
    sendError(res, 500, error);
  }
});

app.put("/api/ui-settings", jsonParser, (req, res) => {
  try {
    const next = { ...readUiSettings() };
    if (typeof req.body?.language === "string" && req.body.language.trim().length <= 16) {
      next.language = req.body.language.trim();
    }
    // Hub posts imported (hubImported.js): added to, never replaced.
    if (Array.isArray(req.body?.[HUB_IMPORTED_KEY])) {
      next[HUB_IMPORTED_KEY] = mergeHubImported(next[HUB_IMPORTED_KEY], req.body[HUB_IMPORTED_KEY]);
    }
    // The install's counting key (hubImported.js): set once, never replaced.
    const countKey = keepHubCountKey(next[HUB_COUNT_KEY], req.body?.[HUB_COUNT_KEY]);
    if (countKey) next[HUB_COUNT_KEY] = countKey;
    writeFileAtomic(uiSettingsFile, JSON.stringify(next, null, 2), "utf8");
    res.json(next);
  } catch (error) {
    sendError(res, 500, error);
  }
});

// ---- Desktop log ----------------------------------------------------------
// Where this server and the Electron process write their own entries
// (logStore.js). The page keeps its own Diagnostics log and never writes here;
// it reads these entries back to merge into the Logging file a player sends.
//
// Readable by any device that can reach this server — in practice the host
// player's own phone, whose report should carry the host's errors — which is
// only this machine unless the host turned on LAN play.
app.get("/api/log", (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json({ entries: readLogSince(String(req.query.since ?? "")) });
  } catch (error) {
    sendError(res, 500, error);
  }
});

// The player turned Logging off. Only this machine may do that to its own files:
// another device's switch covers that device's log, and "the log on this
// device is deleted" is what Settings promises. Not through sendError, which
// would write the refusal into the log it refused to clear.
app.delete("/api/log", (req, res) => {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) {
    res.status(403).json({ error: "Only the machine running the server can clear its Desktop log." });
    return;
  }
  res.json({ ok: true, removed: clearLog() });
});

app.get("/api/scenarios", (_req, res) => {
  try {
    res.json(getScenarioCatalog());
  } catch (error) {
    sendError(res, 500, error);
  }
});

app.get("/api/library", (_req, res) => {
  try {
    res.json(getLibraryCatalog());
  } catch (error) {
    sendError(res, 500, error);
  }
});

// Native-app update check. The app polls THIS instead of hitting GitHub directly:
// the game runs at the embedded-server origin, so a client-side fetch to a GitHub
// release asset is CORS-blocked — and doing it here lets us cache the lookup so
// thousands of clients polling don't each hit GitHub. We read the tiny latest.json
// release asset (a CDN download, not the rate-limited REST API) for the app's track.
const APP_UPDATE_MANIFESTS = {
  // The Android app's own feeds (src/runtime/web/router.js). latest.json beside
  // them is the feed of the apps installed under the app's earlier id.
  stable: "https://github.com/Open-Historia/open-historia/releases/download/android/update.json",
  beta: "https://github.com/Open-Historia/open-historia/releases/download/android-beta/update.json",
  // The desktop app checks through here rather than from the page: a release asset
  // sends no CORS headers, and the GitHub API is rate limited per IP. Exactly the
  // reason the Android tracks are served this way.
  //
  // The beta build sets OH_DESKTOP_UPDATE_URL (electron/main.cjs) so it polls its
  // OWN release instead. Without that a tester would be offered the official
  // installer as an "update" and leave the build they signed up to test. Read once,
  // at import: main.cjs sets the variable before it imports this file.
  desktop: process.env.OH_DESKTOP_UPDATE_URL
    || "https://github.com/Open-Historia/open-historia/releases/download/desktop-stable/latest.json",
};
// The desktop app imports this server into its Electron main process
// (electron/main.cjs startServer), so the updater living there is reachable
// straight through globalThis — no IPC, and no preload on the game window. It is
// absent everywhere else, which is what makes these routes inert in the zip build
// and on the website.
const desktopUpdater = () => globalThis.__ohAutoUpdate || null;

// Discord's "Playing Open Historia" (server/discordPresence.js). This server runs
// on the player's computer, beside their Discord app; the page says what is on
// screen and the presence client passes it on. OH_DISCORD_APP_ID overrides the
// application (for testing another one); OH_DISCORD_PRESENCE=0 turns it off.
const discordPresence = createDiscordPresence({
  applicationId: process.env.OH_DISCORD_APP_ID || DISCORD_APPLICATION_ID,
  log: (level, message) => (level === "warn" ? console.warn : console.log)(`[discord] ${message}`),
});

// Only this computer's player: a phone playing on this server over the LAN is
// somebody else, and must not change what this computer's Discord says.
app.post("/api/presence", jsonParser, (req, res) => {
  if (isLoopbackAddress(req.socket?.remoteAddress)) discordPresence.update(normalizePresence(req.body));
  res.status(204).end();
});

// A shared game a friend invited this player to on Discord, and requests from
// Discord to join this player's shared game (server/discordPresence.js). This
// computer's player only.
app.get("/api/presence/inbox", (req, res) => {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) return res.json({ join: null, requests: [] });
  res.json(discordPresence.takeInbox?.() ?? { join: null, requests: [] });
});
app.post("/api/presence/answer", jsonParser, (req, res) => {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) return res.status(204).end();
  const sent = discordPresence.answer?.(req.body?.userId, req.body?.accept === true) ?? false;
  res.json({ sent });
});

// Which application this is: the desktop app (and whether it is the stable one,
// the beta or the multiplayer build) or the server started by hand. Asked once by
// the page's visit counter (src/runtime/visitCount.js), which counts each apart.
// Nothing is looked up to answer it.
app.get("/api/app-kind", (req, res) => {
  res.json(appKindOf(process.versions, process.env));
});

const APP_UPDATE_TTL_MS = 3 * 60 * 1000;
const appUpdateCache = new Map(); // track -> { at, data }

// The feed is remote, but the running app knows its own build and updater
// capability even when GitHub is unreachable. Do not cache these local values
// with the release metadata, or return an empty object when the feed fails.
const appUpdateReply = (res, feed = {}) => res.json({
  ...feed,
  current: String(process.env.OH_DESKTOP_BUILD || ""),
  autoUpdate: Boolean(desktopUpdater()),
});

app.get("/api/app-update", async (req, res) => {
  const track = String(req.query.track || "stable");
  const manifestUrl = APP_UPDATE_MANIFESTS[track];
  // The player switched update checks off on the Windows installer's privacy
  // page (electron/installOptions.cjs): the app's own capability, no feed.
  if (String(process.env.OH_UPDATE_CHECKS ?? "") === "0") {
    appUpdateReply(res);
    return;
  }
  if (!manifestUrl) {
    res.json({}); // unknown track -> no update info, never an error
    return;
  }
  const cached = appUpdateCache.get(track);
  if (cached && Date.now() - cached.at < APP_UPDATE_TTL_MS) {
    appUpdateReply(res, cached.data);
    return;
  }
  try {
    const response = await fetch(manifestUrl, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) {
      appUpdateReply(res, cached?.data); // stale-if-error, else local capability only
      return;
    }
    const raw = await response.json();
    const str = (value) => (typeof value === "string" ? value : "");
    const data = {
      build: Number(raw && raw.build) || 0,
      apk: str(raw && raw.apk),
      notes: str(raw && raw.notes),
      // Desktop ids are opaque strings (a CI run id), not the ascending integer the
      // Android tracks use, so they are kept as text and compared for INEQUALITY.
      buildId: String((raw && raw.build) ?? ""),
      download: desktopDownloadFor(raw),
    };
    appUpdateCache.set(track, { at: Date.now(), data });
    appUpdateReply(res, data);
  } catch {
    appUpdateReply(res, cached?.data); // offline / timeout -> fail-open
  }
});

app.get("/api/app-update/status", (req, res) => {
  const updater = desktopUpdater();
  res.json(updater ? { supported: true, ...updater.status() } : { supported: false });
});

app.post("/api/app-update/download", localOnly, (req, res) => {
  const updater = desktopUpdater();
  if (!updater) {
    res.status(404).json({ error: "This build cannot update itself." });
    return;
  }
  // Fire-and-forget: the download takes as long as it takes, and the page follows
  // it through /status rather than holding a request open for minutes.
  updater.download();
  res.json({ started: true });
});

app.post("/api/app-update/restart", localOnly, (req, res) => {
  const updater = desktopUpdater();
  if (!updater) {
    res.status(404).json({ error: "This build cannot update itself." });
    return;
  }
  if (updater.status().state !== "ready") {
    res.status(409).json({ error: "No downloaded update is ready to install." });
    return;
  }
  res.json({ restarting: true });
  updater.restart();
});

// A shared game's hidden engine window (electron/main.cjs), desktop only: the
// host's page opens it when the host shares its game, and closes it when the host
// stops. Like the updater, the handle is on globalThis because this server runs
// inside the desktop app's own process; everywhere else there is none.
const sharedGameEngine = () => globalThis.__ohSharedGameEngine || null;

// While the engine window is open this computer is hosting, and the game it
// hosts stays the open one (libraryStore.js setActiveGameHold): no page this
// server serves may open, make-and-open or delete another in its place. Read
// each time, so a window that closed by itself holds nothing.
export const HOSTING_HOLDS_THE_GAME = "This computer is hosting a shared game, and the game it hosts stays its open game. Stop sharing first.";
setActiveGameHold(() => (sharedGameEngine()?.status?.().open ? HOSTING_HOLDS_THE_GAME : ""));

// And it is written by that window alone (oneWriter.js): every route that
// writes a game or a scenario asks, before it reads a byte of the body.
// `target(req)` says what the write touches: { gameId, scenarioId, key }.
const hostedGame = () => {
  const catalog = getGameCatalog();
  const game = (catalog.games ?? []).find((entry) => entry?.id === catalog.activeGameId);
  return { gameId: String(catalog.activeGameId || ""), scenarioId: String(game?.scenarioId || "") };
};
const oneWriter = (target) => (req, res, next) => {
  const engine = sharedGameEngine();
  if (!engine?.status?.().open) return next();
  const refusal = hostedWriteRefusal({ engine, hosted: hostedGame(), target: target(req) ?? {}, offered: req.get(ENGINE_CREDENTIAL_HEADER) });
  if (!refusal) return next();
  return res.status(423).json({ error: refusal });
};
// The open game: what the runtime routes write.
const theOpenGame = (key = "") => () => ({ gameId: String(getGameCatalog().activeGameId || ""), key });

// How far this computer's clock is from the signaling relays' (clockOffset.js):
// { offsetMs, sources }. A shared game asks before it joins or hosts, and
// stamps its signaling by the relays' time (src/multiplayer/client/clock.js).
const clockOffset = createClockOffsetCache();
app.get("/api/multiplayer/clock", async (_req, res) => {
  try {
    res.json(await clockOffset());
  } catch (error) {
    sendError(res, 500, error);
  }
});

// Which shared games' stand-ins a page of this server shows now (standInLeases.js):
// renewed by that page, read by any page that starts, so one browser's start
// never closes the stand-in another browser or device is playing on.
const standInLeases = createStandInLeases();
app.put("/api/stand-ins/:gameId/lease", (req, res) => {
  if (!standInLeases.touch(req.params.gameId)) {
    res.status(400).json({ error: "No such stand-in." });
    return;
  }
  res.status(204).end();
});
app.delete("/api/stand-ins/:gameId/lease", (req, res) => {
  standInLeases.release(req.params.gameId);
  res.status(204).end();
});
app.get("/api/stand-ins/leases", (_req, res) => {
  res.json({ held: standInLeases.held() });
});

app.get("/api/multiplayer/engine", (req, res) => {
  const engine = sharedGameEngine();
  res.json(engine ? { supported: true, ...engine.status() } : { supported: false });
});

app.post("/api/multiplayer/engine/open", localOnly, async (req, res) => {
  const engine = sharedGameEngine();
  if (!engine) {
    res.status(404).json({ error: "Only the desktop app can host a shared game." });
    return;
  }
  try {
    res.json(await engine.open());
  } catch (error) {
    sendError(res, 500, error);
  }
});

app.post("/api/multiplayer/engine/close", localOnly, (req, res) => {
  const engine = sharedGameEngine();
  if (!engine) {
    res.status(404).json({ error: "Only the desktop app can host a shared game." });
    return;
  }
  res.json(engine.close());
});

// Desktop display mode (fullscreen, maximized, windowed). Only the machine
// running the game has the window: another device on the network is told there
// is none, so its own Settings keep its own fullscreen switch.
const desktopDisplayMode = (req) => (isLoopbackAddress(req.socket?.remoteAddress) ? globalThis.__ohDisplayMode || null : null);
app.get("/api/desktop/display-mode", (req, res) => {
  const bridge = desktopDisplayMode(req);
  res.json(bridge ? bridge.get() : { supported: false, mode: "windowed" });
});

// jsonParser: without it req.body was undefined, every mode read as "" and the
// window was answered 400 and never changed.
app.post("/api/desktop/display-mode", jsonParser, (req, res) => {
  const bridge = desktopDisplayMode(req);
  const mode = String(req.body?.mode || "").trim().toLowerCase();
  if (!["fullscreen", "maximized", "windowed"].includes(mode)) {
    res.status(400).json({ error: "Invalid display mode" });
    return;
  }
  if (!bridge) {
    res.json({ supported: false, mode });
    return;
  }
  res.json(bridge.set(mode));
});

// The Advisor's microphone through the system's own speech recognition
// (electron/speechSystem.cjs): one turn per request, answered as JSON lines
// (ready, partial, final, error, end) as they come. The turn ends when the
// program says "end" or when the page lets go of the request. A POST, so the
// write guard keeps other websites from opening the microphone; and only for
// this machine's own window, as another device's microphone is not this one.
app.post("/api/desktop/speech/listen", jsonParser, (req, res) => {
  const bridge = isLoopbackAddress(req.socket?.remoteAddress) ? globalThis.__ohSystemSpeech || null : null;
  res.status(200);
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Accel-Buffering", "no");
  const write = (event) => {
    if (!res.writableEnded) res.write(`${JSON.stringify(event)}\n`);
  };
  if (!bridge) {
    write({ type: "error", code: "unavailable" });
    write({ type: "end" });
    res.end();
    return;
  }
  res.flushHeaders?.();
  const session = bridge.listen({
    language: req.body?.language,
    onEvent: (event) => {
      write(event);
      if (event.type === "end" && !res.writableEnded) res.end();
    },
  });
  // The page stopping the turn (or going away) closes the request.
  res.on("close", () => session.stop());
});

app.get("/api/scenarios/:scenarioId", (req, res) => {
  try {
    res.json(getScenarioDetails(req.params.scenarioId));
  } catch (error) {
    sendError(res, 404, error);
  }
});

// One language's pack of a scenario's own text (server/scenarioLanguages.js),
// for a game played in that language: { code, strings }.
app.get("/api/scenarios/:scenarioId/languages/:code", (req, res) => {
  try {
    res.json({ code: req.params.code, strings: readScenarioLanguagePack(req.params.scenarioId, req.params.code) });
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.post("/api/scenarios", jsonParser, (req, res) => {
  try {
    res.status(201).json(createScenario(req.body ?? {}));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.put("/api/scenarios/active", jsonParser, (req, res) => {
  try {
    res.json(setSelectedScenario(req.body?.scenarioId));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.put("/api/scenarios/selected", jsonParser, (req, res) => {
  try {
    res.json(setSelectedScenario(req.body?.scenarioId));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// A scenario's map as one checksum (libraryStore.js scenarioMapFingerprint):
// what a shared game's host states in its lobby, and what each guest's copy is
// checked against before it takes a country.
app.get("/api/scenarios/:scenarioId/fingerprint", (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json({ fingerprint: scenarioMapFingerprint(req.params.scenarioId) });
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.put("/api/scenarios/:scenarioId", oneWriter((req) => ({ scenarioId: req.params.scenarioId })), jsonParser, (req, res) => {
  try {
    res.json(updateScenario(req.params.scenarioId, req.body ?? {}));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.get("/api/scenarios/:scenarioId/export", (req, res) => {
  try {
    // Always the whole scenario; the old ?mode=light is accepted and ignored.
    res.json(exportScenarioBundle(req.params.scenarioId));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.post("/api/scenarios/import", largeJsonParser, async (req, res) => {
  try {
    const imported = importScenarioBundle(req.body ?? {}, { setSelected: true });
    // A bundle from the first cut of scenario relief carries its archive; it
    // becomes a Tiled Basemap before anyone reads the scenario back.
    await migrateEmbeddedTiledArchives();
    res.status(201).json(getScenarioDetails(imported.scenario.id));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// Replace an existing scenario's content with a fresh bundle — the community
// hub's "Update" button for scenarios imported unmodified from a post.
app.put("/api/scenarios/:scenarioId/import", oneWriter((req) => ({ scenarioId: req.params.scenarioId })), largeJsonParser, async (req, res) => {
  try {
    updateScenarioFromBundle(req.params.scenarioId, req.body ?? {});
    await migrateEmbeddedTiledArchives();
    res.json(getScenarioDetails(req.params.scenarioId));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// The community basemap an import or Update could not download, downloaded
// since: { payload: { dataUrl } | { geojson } }.
app.put("/api/scenarios/:scenarioId/basemap", oneWriter((req) => ({ scenarioId: req.params.scenarioId })), largeJsonParser, (req, res) => {
  try {
    res.json(restoreScenarioBasemap(req.params.scenarioId, req.body?.payload));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.get("/api/scenarios/:scenarioId/assets/:assetKey", (req, res) => {
  try {
    // ?coarse=1 on the regions: the far tier's coarsening of the same file,
    // for previews that never zoom in (the country picker).
    const coarse = req.params.assetKey === "regionsGeojson" && req.query?.coarse === "1";
    const asset = coarse
      ? resolveScenarioCoarseRegionsAsset(req.params.scenarioId)
      : resolveScenarioUploadAsset(req.params.scenarioId, req.params.assetKey);
    streamBinaryFile(req, res, asset.sourcePath, asset.contentType);
  } catch (error) {
    sendAssetMissing(res, error);
  }
});

app.put("/api/scenarios/:scenarioId/assets/:assetKey", oneWriter((req) => ({ scenarioId: req.params.scenarioId })), uploadParser, (req, res) => {
  try {
    const buffer = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(req.body ?? "");
    res.json(
      uploadScenarioAsset(
        req.params.scenarioId,
        req.params.assetKey,
        buffer,
        req.headers["content-type"],
      ),
    );
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.get("/api/scenarios/:scenarioId/institution-logo/:institutionId", (req, res) => {
  try {
    const logos = readScenarioInstitutionLogoMap(req.params.scenarioId);
    sendInstitutionLogo(res, logos?.[req.params.institutionId]);
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.get("/api/games", (_req, res) => {
  try {
    res.json(getGameCatalog());
  } catch (error) {
    sendError(res, 500, error);
  }
});

app.get("/api/games/:gameId", (req, res) => {
  try {
    res.json(getGameDetails(req.params.gameId));
  } catch (error) {
    sendError(res, 404, error);
  }
});

// Export one game as a bundle, and import one back. The zip around it is built
// in the client (src/runtime/gameZip.js) so the web build, which has no
// server at all, gets the same file from the same code.
app.get("/api/games/:gameId/export", (req, res) => {
  try {
    res.json(exportGameBundle(req.params.gameId));
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.post("/api/games/import", largeJsonParser, (req, res) => {
  try {
    // Never setActive: an import must not switch the game the player is in.
    res.status(201).json(importGameBundle(req.body ?? {}));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// Restore points, separately from the bundle above, because they are ~40x its
// size and the client moves them as text it never parses. Only reachable per
// game id — /api/runtime/json/snapshots is scoped to the ACTIVE game and an
// export is usually of some other one.
app.get("/api/games/:gameId/snapshots", (req, res) => {
  try {
    res.json(readGameSnapshots(req.params.gameId));
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.put("/api/games/:gameId/snapshots", oneWriter((req) => ({ gameId: req.params.gameId })), largeJsonParser, (req, res) => {
  try {
    res.json(writeGameSnapshots(req.params.gameId, req.body, { controlSession: req.query.controlSession }));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// A time skip that finished while another game was open, kept for this one
// (src/Game/AI/parkedTurn.js). By game id: it is written while another game is
// the active one. null when there is none.
app.get("/api/games/:gameId/parked-turn", (req, res) => {
  try {
    res.json(readGameParkedTurn(req.params.gameId));
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.put("/api/games/:gameId/parked-turn", oneWriter((req) => ({ gameId: req.params.gameId })), largeJsonParser, (req, res) => {
  try {
    res.json(writeGameParkedTurn(req.params.gameId, req.body, { controlSession: req.query.controlSession }));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.delete("/api/games/:gameId/parked-turn", oneWriter((req) => ({ gameId: req.params.gameId })), (req, res) => {
  try {
    res.json(removeGameParkedTurn(req.params.gameId, { controlSession: req.query.controlSession }));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.post("/api/games", jsonParser, (req, res) => {
  try {
    res.status(201).json(createGame(req.body ?? {}));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.put("/api/games/active", jsonParser, (req, res) => {
  try {
    res.json(setActiveGame(req.body?.gameId));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.put("/api/games/:gameId", oneWriter((req) => ({ gameId: req.params.gameId })), jsonParser, (req, res) => {
  try {
    res.json(updateGame(req.params.gameId, req.body ?? {}, { controlSession: req.query.controlSession }));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.get("/api/games/:gameId/assets/:assetKey", (req, res) => {
  try {
    const asset = resolveGameUploadAsset(req.params.gameId, req.params.assetKey);
    streamBinaryFile(req, res, asset.sourcePath, asset.contentType);
  } catch (error) {
    sendAssetMissing(res, error);
  }
});

app.put("/api/games/:gameId/assets/:assetKey", oneWriter((req) => ({ gameId: req.params.gameId })), uploadParser, (req, res) => {
  try {
    const buffer = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(req.body ?? "");
    res.json(
      uploadGameAsset(
        req.params.gameId,
        req.params.assetKey,
        buffer,
        req.headers["content-type"],
      ),
    );
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.delete("/api/games/:gameId", oneWriter((req) => ({ gameId: req.params.gameId })), (req, res) => {
  try {
    res.json(deleteGame(req.params.gameId));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// What delete moved to .trash: listed, restored and emptied from this machine
// only. The trash holds whole saves, and restoring or destroying them is for
// the person at the computer, not for whoever else is on the network.
const refuseRemoteTrash = (req, res) => {
  if (isLoopbackAddress(req.socket?.remoteAddress)) return false;
  sendError(res, 403, new Error("Only the machine running the server can use its trash."));
  return true;
};

app.get("/api/trash", (req, res) => {
  if (refuseRemoteTrash(req, res)) return;
  try {
    res.json({ entries: listTrash(), keepDays: TRASH_KEEP_DAYS });
  } catch (error) {
    sendError(res, 500, error);
  }
});

app.post("/api/trash/:entry/restore", (req, res) => {
  if (refuseRemoteTrash(req, res)) return;
  try {
    res.json(restoreFromTrash(req.params.entry));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.delete("/api/trash", (req, res) => {
  if (refuseRemoteTrash(req, res)) return;
  try {
    res.json(emptyTrash({ kind: ["game", "scenario"].includes(req.query.kind) ? req.query.kind : "" }));
  } catch (error) {
    sendError(res, 500, error);
  }
});

app.delete("/api/games/:gameId/assets/:assetKey", oneWriter((req) => ({ gameId: req.params.gameId })), (req, res) => {
  try {
    res.json(removeGameAsset(req.params.gameId, req.params.assetKey));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.delete("/api/scenarios/:scenarioId/assets/:assetKey", oneWriter((req) => ({ scenarioId: req.params.scenarioId })), (req, res) => {
  try {
    res.json(removeScenarioAsset(req.params.scenarioId, req.params.assetKey));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.delete("/api/scenarios/:scenarioId", oneWriter((req) => ({ scenarioId: req.params.scenarioId })), (req, res) => {
  try {
    res.json(deleteScenario(req.params.scenarioId));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.get("/api/runtime/institution-logo/:institutionId", (req, res) => {
  try {
    const logos = readRuntimeJsonAsset("institutionLogos")?.data || {};
    sendInstitutionLogo(res, logos?.[req.params.institutionId]);
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.get("/api/runtime/json/:assetKey", (req, res) => {
  try {
    // Scenario geometry is served untransformed, so parsing it only to
    // re-serialise blocked the event loop for seconds on a 55 MB file. A null
    // sourcePath means no custom geometry: fall through to the empty payload.
    const geojson = resolveRuntimeGeojsonAsset(req.params.assetKey);
    if (geojson?.sourcePath) {
      streamBinaryFile(req, res, geojson.sourcePath, geojson.contentType);
      return;
    }
    const asset = readRuntimeJsonAsset(req.params.assetKey);
    res.setHeader("Cache-Control", "no-store");
    res.type("application/json");
    res.send(JSON.stringify(asset.data));
  } catch (error) {
    sendError(res, 404, error);
  }
});

// One of the active game's restore points, by id: the staged reveal needs the
// world one turn started from, not the whole archive of twelve. Sent from its
// file as stored, never parsed here.
app.get("/api/runtime/snapshots/:snapshotId", (req, res) => {
  try {
    const sourcePath = resolveRuntimeRestorePoint(req.params.snapshotId);
    if (!sourcePath) {
      sendError(res, 404, new Error(`Restore point not found: ${req.params.snapshotId}`));
      return;
    }
    streamBinaryFile(req, res, sourcePath, "application/json; charset=utf-8");
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.put("/api/runtime/turn-commit", oneWriter(theOpenGame()), jsonParser, (req, res) => {
  try {
    if (!req.rawBodyLength && !Number(req.headers["content-length"])) {
      return sendError(res, 400, new Error("Refusing to commit turn: the request had no body."));
    }
    const committed = writeRuntimeTurnState(req.body,{controlSession:req.query.controlSession});
    res.setHeader("Cache-Control", "no-store");
    res.type("application/json");
    res.send(JSON.stringify(committed));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// The rolling rollback archive can exceed 64 MiB on long campaigns. Keep the
// larger parser exclusive to snapshots; ordinary runtime JSON writes retain
// their tighter limit and all existing shape/storage guards below.
const runtimeJsonWriteParser = (req, res, next) => {
  const parser = req.params.assetKey === "snapshots" ? largeJsonParser : jsonParser;
  parser(req, res, next);
};

app.put("/api/runtime/json/:assetKey", oneWriter((req) => theOpenGame(req.params.assetKey)()), runtimeJsonWriteParser, (req, res) => {
  try {
    // express.json() hands us {} when the body was absent or unparseable, which is
    // indistinguishable from a genuine {} — and for an object-shaped asset like
    // world or game, writing that blanks the save. A real PUT always carries a
    // body, so require one rather than letting `?? {}` erase a game.
    if (!req.rawBodyLength && !Number(req.headers["content-length"])) {
      return sendError(res, 400, new Error(`Refusing to write ${req.params.assetKey}: the request had no body.`));
    }
    // Prefer: return=minimal (RFC 7240): the writer does not want the stored
    // record back. The rollback archive asks for this — reading it back and
    // sending all of it every turn cost this process and the page a copy each.
    const minimal = /\breturn=minimal\b/i.test(String(req.get("prefer") ?? ""));
    const asset = writeRuntimeJsonAsset(req.params.assetKey, req.body, {
      readBack: !minimal, expectedGameId: req.query.expectedGameId, expectedActor: req.query.expectedActor, controlSession:req.query.controlSession,
    });
    res.setHeader("Cache-Control", "no-store");
    if (minimal) {
      res.setHeader("Preference-Applied", "return=minimal");
      res.status(204).end();
      return;
    }
    res.type("application/json");
    res.send(JSON.stringify(asset.data));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.get("/api/runtime/earlier-maps/:stamp", (req, res) => {
  try {
    streamBinaryFile(req, res, resolveEarlierBuiltInMap(req.params.stamp), "application/geo+json");
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.get("/api/runtime/pmtiles/:assetKey", (req, res) => {
  try {
    const asset = resolveRuntimeBinaryAsset(req.params.assetKey);
    streamBinaryFile(req, res, asset.sourcePath, asset.contentType);
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.head("/api/runtime/pmtiles/:assetKey", (req, res) => {
  try {
    const asset = resolveRuntimeBinaryAsset(req.params.assetKey);
    const stats = fs.statSync(asset.sourcePath);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Type", asset.contentType);
    res.setHeader("Content-Length", stats.size);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).end();
  } catch (error) {
    sendError(res, 404, error);
  }
});

// ---- Scenario Hub --------------------------------------------------------
// Downloads a scenario bundle from the community hub on the browser's behalf —
// GitHub file attachments don't send CORS headers, so the client can't fetch
// them directly. Locked to GitHub hosts; nothing else is proxied.
const HUB_DOWNLOAD_HOSTS = new Set([
  "github.com",
  "raw.githubusercontent.com",
  "objects.githubusercontent.com",
  "user-images.githubusercontent.com",
  "private-user-images.githubusercontent.com",
  "user-attachments.githubusercontent.com",
  "github-production-user-asset-6210df.s3.amazonaws.com",
]);
// Caps: a scenario bundle, and a Tiled Basemap (docs/adr/0005). Both downloads
// stream to disk, so a cap bounds disk use and accidents, not memory. The env
// overrides exist for the tests, which scale them down to kilobytes.
const HUB_MAX_BUNDLE_BYTES = Number(process.env.OH_HUB_MAX_BUNDLE_BYTES) || 200 * 1024 * 1024;
const TILED_BASEMAP_MAX_BYTES = Number(process.env.OH_TILED_BASEMAP_MAX_BYTES) || 500 * 1024 * 1024;
// Tests and local checks only: one exact origin (a fake "release" on this
// machine) the hub download guard also accepts. Unset in every real run.
const HUB_TEST_ORIGIN = process.env.OH_HUB_TEST_ORIGIN || "";
const isHubDownloadUrl = (candidate) =>
  isAllowedHubUrl(candidate, HUB_DOWNLOAD_HOSTS) || (Boolean(HUB_TEST_ORIGIN) && candidate.origin === HUB_TEST_ORIGIN);

// One hop of a hub download. fetch() has no timeout of its own, so a connection
// that never opens — an IPv6 route that blackholes, a proxy that drops the SYN —
// held the request until the OS gave up (ETIMEDOUT, twenty-odd seconds on
// Windows) and the player saw "fetch failed (ETIMEDOUT)" for a pack that was
// fine a minute earlier. Each hop is bounded generously (bundles run to tens of
// megabytes on slow links) and a transport failure is retried once before it
// is reported; an HTTP error is never retried.
const HUB_HOP_TIMEOUT_MS = 120_000;
const HUB_TRANSIENT_CODES = new Set([
  "ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET", "TimeoutError",
]);
// Each hop:
// the timeout covers the wait for the response's headers only. A Tiled Basemap
// can take far longer than that to arrive on a slow link, and a body that stalls
// is caught by the download's own idle timer (tiledBasemaps.js).
const fetchHubHop = async (url, signal) => {
  for (let attempt = 0; ; attempt += 1) {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new DOMException("Timed out", "TimeoutError")), HUB_HOP_TIMEOUT_MS);
    try {
      return await fetch(url, { redirect: "manual", signal: signal ? AbortSignal.any([timeout.signal, signal]) : timeout.signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      const code = error?.cause?.code || error?.code || error?.name || "";
      if (attempt >= 1 || !HUB_TRANSIENT_CODES.has(code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 750));
    } finally {
      clearTimeout(timer);
    }
  }
};

// This route echoes a file that ANY member of the public can attach to a hub
// issue, and it serves it from the game's OWN origin. Without these two headers a
// crafted post could be an .html (or a scripted .svg) and a link to
// /api/hub/file?url=... would execute it as same-origin script -- with reach into
// localStorage (the player's AI keys) and every /api/* route. nosniff stops the
// browser inferring a dangerous type; the attachment disposition stops it
// rendering one it was told about. Every real consumer reads this route with
// fetch(), which ignores both headers, so nothing legitimate changes.
const setHubFileGuards = (res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", "attachment");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
};

// Browser AI calls to self-hosted OpenAI-compatible endpoints (llama.cpp,
// LM Studio, NVIDIA NIM...) die on CORS — those servers rarely send the
// headers. The game server relays them instead: same-origin for the browser,
// plain server-to-server for the endpoint. The target is whatever the player
// configured in Settings — them talking to their own AI through their own
// game server.
//
// Which also makes it, structurally, a request forwarder: caller-chosen URL,
// caller-chosen headers, response body handed back. It cannot refuse private
// addresses — a model on localhost or the LAN box is the entire point — so it is
// fenced in three other ways instead:
//   1. LOOPBACK ONLY by default. A relay reachable from the network is an open
//      proxy for everyone on it. The desktop app, Termux-on-the-same-phone and a
//      browser on the host all come from loopback and are unaffected; a browser
//      on another device needs the player to say "yes, proxy for my LAN":
//      Settings → Network → "Let other devices send AI calls through this
//      server" (relayForLan in network-settings.json, applied at once), or
//      OH_ALLOW_REMOTE_RELAY=1, which wins and locks that switch. The Android
//      app never needs it: it calls the model natively, with no relay.
//   2. Cloud metadata endpoints refused (relayTargetAllowed on the URL, and
//      relayLookup on where a name resolves) — never an AI endpoint, always
//      credentials.
//   3. Caller headers filtered, redirects not followed, response size and time
//      bounded, so it cannot be aimed at an internal service and used to walk a
//      redirect chain or stream something unbounded back.
const ALLOW_REMOTE_RELAY = process.env.OH_ALLOW_REMOTE_RELAY === "1";
let RELAY_FOR_LAN = readNetworkSettings().relayForLan;
const relaySettingState = () => ({
  relayForLan: ALLOW_REMOTE_RELAY || RELAY_FOR_LAN,
  relayLockedByEnv: ALLOW_REMOTE_RELAY,
});
// Marks the relay's own refusal, so the page can tell it from an AI endpoint
// that answered 403 itself (src/Game/AI/relayResponse.js isRelayRefusal). And,
// with the value "unreachable", a 502 that means the relay could not connect to
// the endpoint at all, so the page can tell that from a gateway's own 502: the
// game waits and asks a busy gateway again, and must not do that to a server
// that is not running (isRelayUnreachable).
const RELAY_REFUSED_HEADER = "X-OH-Relay";
const RELAY_MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const RELAY_TIMEOUT_MS = Number(process.env.OH_RELAY_TIMEOUT_MS) || 600000;

// Spoken with http/https directly rather than with fetch(), for one reason:
// Node's fetch() is undici, whose headersTimeout defaults to 300 seconds and
// cannot be changed without the undici package. A generation that takes longer
// than five minutes to produce its FIRST byte — a big save's ~190 KB prompt
// being evaluated by a local model, or any buffered (non-streamed) answer — was
// therefore killed by the relay itself at ~301-307s, no matter what the player
// had set. The game read that as a failed turn and served canned events, which
// is exactly what "Limit AI generation" does: the reported symptom was a
// five-minute limit that the toggle said was off, because the limit was never
// the toggle's. RELAY_TIMEOUT_MS above is the only deadline now, and it is one
// somebody chose.
//
// Direct http also lets the upstream body be PIPED back instead of buffered,
// which is what makes the streaming the rest of the AI stack does worth doing:
// the browser now sees tokens as they arrive rather than one blob at the end,
// so a local model notices a cancelled request on its next write.
const relayTransport = (target) => (target.protocol === "https:" ? https : http);
// Checks where a NAME resolves, which relayTargetAllowed cannot (security.js).
const relayLookup = metadataGuardedLookup(dns.lookup);

app.post("/api/ai/relay", largeJsonParser, async (req, res) => {
  const controller = new AbortController();
  let completed = false;
  let timedOut = false;
  const abortUpstream = () => {
    if (!completed) controller.abort();
  };
  req.once("aborted", abortUpstream);
  res.once("close", abortUpstream);
  // A deadline on SILENCE, restarted by every chunk: the first byte gets the
  // whole window (prompt evaluation on a local model), and a model that is
  // still streaming tokens is never cut off for being long.
  let timeout = null;
  const armTimeout = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => {
      timedOut = true;
      abortUpstream();
    }, RELAY_TIMEOUT_MS);
  };
  armTimeout();

  try {
    if (!ALLOW_REMOTE_RELAY && !RELAY_FOR_LAN && !isLoopbackAddress(req.socket?.remoteAddress)) {
      res.setHeader(RELAY_REFUSED_HEADER, "refused");
      return sendError(
        res,
        403,
        new Error(
          "The AI relay only answers the computer running the server. To let this device use it, turn on "
            + "Settings → Advanced → Network → \"Let other devices send AI calls through this server\" on that computer.",
        ),
      );
    }

    const { url: targetUrl, method = "POST", headers = {}, payload } = req.body ?? {};
    let target;
    try {
      target = new URL(String(targetUrl ?? ""));
    } catch {
      return sendError(res, 400, new Error("That AI endpoint is not a valid URL."));
    }
    const verdict = relayTargetAllowed(target);
    if (!verdict.allowed) {
      return sendError(res, 400, new Error(verdict.reason));
    }

    const requestMethod = method === "GET" ? "GET" : "POST";
    const body = requestMethod === "GET" ? undefined : JSON.stringify(payload ?? {});
    // Lowercased and merged by name, because http.request sends this object's
    // keys verbatim: a caller passing "content-type" beside our "Content-Type"
    // would have the endpoint receive BOTH. fetch's Headers used to fold them
    // for us (case-insensitive, last wins), and this keeps that behaviour.
    // sanitizeRelayHeaders has already dropped content-length and host.
    const upstreamHeaders = { "content-type": "application/json" };
    for (const [key, value] of Object.entries(sanitizeRelayHeaders(headers))) {
      upstreamHeaders[key.toLowerCase()] = value;
    }
    if (body !== undefined) upstreamHeaders["content-length"] = Buffer.byteLength(body);

    const upstream = await new Promise((resolve, reject) => {
      // http.request does not follow redirects at all, which is the behaviour
      // the old fetch asked for with redirect:"manual": a 302 from the
      // configured endpoint to somewhere else is not something an AI backend
      // does, and following one would re-open the target check just passed. The
      // status comes back as-is and the client can act on it.
      const upstreamRequest = relayTransport(target).request(target, {
        method: requestMethod,
        headers: upstreamHeaders,
        signal: controller.signal,
        lookup: relayLookup,
      }, resolve);
      // Whatever fails before the endpoint has answered is the connection's
      // (refused, no such host, reset, a broken handshake), and is said so
      // below; a throw from building the request is not, and is left alone.
      upstreamRequest.on("error", (error) => {
        if (error && typeof error === "object") error.relayCouldNotConnect = true;
        reject(error);
      });
      upstreamRequest.end(body);
    });

    // Refuse an oversized response before reading a byte of it when the endpoint
    // declares its size, and stop mid-body when it does not.
    const declared = Number(upstream.headers["content-length"]);
    if (Number.isFinite(declared) && declared > RELAY_MAX_RESPONSE_BYTES) {
      upstream.destroy();
      return sendError(res, 502, new Error("The AI endpoint's response is too large to relay."));
    }

    res.status(upstream.statusCode || 502);
    res.type(upstream.headers["content-type"] || "application/json");

    let received = 0;
    await new Promise((resolve, reject) => {
      upstream.on("data", (chunk) => {
        armTimeout();
        received += chunk.length;
        if (received > RELAY_MAX_RESPONSE_BYTES) {
          upstream.destroy(new Error("The AI endpoint's response is too large to relay."));
          return;
        }
        // Backpressure: a slow client must not make the relay buffer the whole
        // answer in memory, which is what it was doing before.
        if (!res.write(chunk)) {
          upstream.pause();
          res.once("drain", () => upstream.resume());
        }
      });
      upstream.on("end", resolve);
      upstream.on("error", reject);
      // The endpoint's connection dropping mid-answer is not always an error
      // on the response; without this the relay waited out its deadline.
      upstream.on("close", () => {
        if (!upstream.complete) reject(new Error("The AI endpoint closed the connection before its answer was complete."));
      });
    });

    completed = true;
    res.end();
  } catch (error) {
    // Headers are already out, so there is no status left to set. Ending the
    // response here used to write a clean end of stream, and the game took a
    // cut-off answer for a complete one: it failed to parse half a tool call,
    // spent a second request that was cut the same way, and the advisor kept
    // truncated replies as finished. Breaking the connection makes the
    // browser's reader fail instead (src/Game/AI/relayResponse.js says why).
    // A client that went away has destroyed it already.
    const cutOff = (reason) => {
      if (res.writableEnded || res.destroyed) return;
      appendLog({ level: "warn", source: "server", event: "relay.cut", message: reason.message });
      res.destroy(reason);
    };
    // The relay's own deadline used to abort the upstream and then send
    // NOTHING: no status, no body, no res.end(), so the game sat on an open
    // socket forever instead of failing. Answer it.
    if (timedOut) {
      const late = new Error(
        `The AI endpoint did not finish within ${Math.round(RELAY_TIMEOUT_MS / 1000)}s. `
          + "Set OH_RELAY_TIMEOUT_MS to allow longer generations.",
      );
      if (!res.headersSent) sendError(res, 504, late);
      else cutOff(late);
      return;
    }
    if (!controller.signal.aborted && !res.headersSent) {
      if (error?.code === RELAY_BLOCKED_CODE) {
        sendError(res, 400, error);
      } else if (error?.relayCouldNotConnect) {
        // Still a 502, for anything that reads only the status; the header and
        // the two fields say it is the connection, not a busy gateway. `code`
        // is what the player needs to see: ECONNREFUSED is a server that is not
        // running, ENOTFOUND an address that is wrong.
        res.setHeader(RELAY_REFUSED_HEADER, "unreachable");
        sendError(res, 502, error, {
          unreachable: true,
          code: String(error.code || error.cause?.code || error.errors?.[0]?.code || ""),
        });
      } else {
        sendError(res, 502, error);
      }
    } else if (res.headersSent) {
      cutOff(error instanceof Error ? error : new Error(String(error)));
    } else if (!res.writableEnded && !res.destroyed) {
      res.end();
    }
  } finally {
    clearTimeout(timeout);
  }
});

// --- The Agent queue (docs/adr/0008-subscription-agents-answer-through-the-game.md)
// An Agent Connection's requests wait here for the player's own Agent, which
// answers them through the MCP server below. The Agent folder is written at
// every start with this run's address and a new token; the MCP server refuses
// a call without that token. Both sides are this machine only: the game's page
// and the Agent the player opened in the folder.
const AGENT_FOLDER = path.join(DATA_DIR, "agent");
const AGENT_TOKEN = crypto.randomBytes(32).toString("base64url");
const agentQueue = createAgentQueue({
  folder: path.join(AGENT_FOLDER, AGENT_REQUESTS_DIR),
  waitMs: Number(process.env.OH_AGENT_WAIT_MS) || AGENT_WAIT_MS,
  ...(process.env.OH_AGENT_FOLLOW_UP_MS ? { followUpMs: Number(process.env.OH_AGENT_FOLLOW_UP_MS) } : {}),
  log: (event, data) => appendLog({ level: "info", source: "server", event, message: event, data }),
});
try {
  writeAgentFolder(AGENT_FOLDER, { url: `http://127.0.0.1:${PORT}/api/agent/mcp`, token: AGENT_TOKEN });
} catch (error) {
  console.warn(`[agent] could not write the Agent folder: ${error.message}`);
}

const agentLocalOnly = (req, res, next) => {
  if (isLoopbackAddress(req.socket?.remoteAddress)) return next();
  return sendError(res, 403, new Error("The Agent queue only answers this computer."));
};

app.get("/api/agent/folder", agentLocalOnly, (_req, res) => {
  res.json({ path: AGENT_FOLDER });
});

// Opens the folder in the system's file manager. The game opens a folder; it
// never starts an Agent.
app.post("/api/agent/folder/open", agentLocalOnly, (_req, res) => {
  const opener = process.platform === "win32" ? "explorer.exe" : process.platform === "darwin" ? "open" : "xdg-open";
  try {
    spawn(opener, [AGENT_FOLDER], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
    res.json({ ok: true });
  } catch (error) {
    sendError(res, 500, error);
  }
});

app.post("/api/agent/skips", agentLocalOnly, jsonParser, (req, res) => {
  res.json({ skipId: agentQueue.openSkip(req.body?.skipId) });
});

// A page that loads afresh: whatever an earlier page left waiting is over.
app.delete("/api/agent/skips", agentLocalOnly, (_req, res) => {
  agentQueue.dropAll();
  res.json({ ok: true });
});

app.delete("/api/agent/skips/:skipId", agentLocalOnly, (req, res) => {
  agentQueue.finishSkip(req.params.skipId);
  res.json({ ok: true });
});

app.post("/api/agent/requests", agentLocalOnly, largeJsonParser, (req, res) => {
  const { skipId, task, system, prompt, lookupTools } = req.body || {};
  if (typeof prompt !== "string" || !prompt) return sendError(res, 400, new Error("A request needs its prompt."));
  try {
    const request = agentQueue.ask({ skipId, task, system: typeof system === "string" ? system : "", prompt, lookupTools });
    res.json({ id: request.id });
  } catch (error) {
    sendError(res, 500, error);
  }
});

// The game's wait: answers once the request changes, or after `waitMs` (at
// most AGENT_WAIT_MS) with it still waiting, and the game asks again.
app.get("/api/agent/requests/:id", agentLocalOnly, async (req, res) => {
  const waitMs = Math.min(AGENT_WAIT_MS, Math.max(0, Number(req.query.waitMs) || 0));
  const abortController = new AbortController();
  const onClose = () => { if (!res.writableEnded) abortController.abort(); };
  req.once("close", onClose);
  try {
    const polled = await agentQueue.poll(req.params.id, waitMs, { signal: abortController.signal });
    if (abortController.signal.aborted || res.writableEnded) return;
    if (!polled) return res.status(404).json({ error: "This request is not in the Agent queue." });
    res.json(polled);
  } finally {
    req.off("close", onClose);
  }
});

// The game's answer to a lookup the Agent asked (GET above hands them over).
app.post("/api/agent/requests/:id/lookups/:callId", agentLocalOnly, largeJsonParser, (req, res) => {
  const taken = agentQueue.answerLookup(req.params.id, req.params.callId, req.body?.result);
  if (!taken) return res.status(404).json({ error: "That lookup is not waiting for an answer." });
  res.json({ ok: true });
});

app.delete("/api/agent/requests/:id", agentLocalOnly, (req, res) => {
  agentQueue.cancel(req.params.id);
  res.json({ ok: true });
});

app.post("/api/agent/mcp", agentLocalOnly, jsonParser, async (req, res) => {
  if (!tokenMatches(req.headers.authorization, AGENT_TOKEN)) {
    return res.status(401).json({
      jsonrpc: "2.0",
      id: req.body?.id ?? null,
      error: { code: -32001, message: "Refused: this is not the token the game wrote for this run. Start the Agent again in the Agent folder." },
    });
  }
  // Models the player picked since the last call reach the sub-agents now.
  try {
    writeAgentSubagents(AGENT_FOLDER);
  } catch (error) {
    console.warn(`[agent] could not update the sub-agents: ${error.message}`);
  }
  const ac = new AbortController();
  res.once("close", () => {
    if (!res.writableEnded) ac.abort();
  });
  const messages = Array.isArray(req.body) ? req.body : [req.body];
  const replies = (await Promise.all(messages.map((message) => handleMcpMessage(agentQueue, message, { signal: ac.signal })))).filter(Boolean);
  if (res.writableEnded || res.destroyed) return;
  if (!replies.length) return res.status(202).end();
  res.json(Array.isArray(req.body) ? replies : replies[0]);
});

// Streamable HTTP's optional server-to-Agent stream: this server sends nothing
// unasked, so there is none.
app.get("/api/agent/mcp", agentLocalOnly, (_req, res) => res.status(405).set("Allow", "POST").end());
app.delete("/api/agent/mcp", agentLocalOnly, (_req, res) => res.status(405).set("Allow", "POST").end());

// --- LAN sharing, from the UI ---------------------------------------------
// Reading it is harmless (the page shows the toggle's state); the ADDRESSES are
// only handed to a caller on this machine, since they describe the host's other
// interfaces and a phone already knows the one it used.
app.get("/api/server/network", (req, res) => {
  const local = isLoopbackAddress(req.socket?.remoteAddress);
  res.json({
    lanEnabled: LAN_ENABLED,
    host: HOST,
    port: Number(PORT),
    lockedByEnv: Boolean(HOST_FROM_ENV),
    addresses: local ? lanAddresses() : [],
    ...relaySettingState(),
  });
});

// Turn LAN sharing on or off without restarting anything.
//
// Only this machine may call it: whether the server is reachable from the
// network is a decision for the person sitting at it, not for whoever is
// already on the network. (With LAN off there is nobody else to ask; with LAN
// on, the remote caller could otherwise switch it off under the owner.)
app.post("/api/server/network", jsonParser, (req, res) => {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) {
    return sendError(res, 403, new Error("Only the machine running the server can change this."));
  }
  // The relay switch on its own ({ relayForLan }): applied at once, no rebind,
  // and not OH_HOST's business, which only decides the binding.
  if (typeof req.body?.relayForLan === "boolean" && !("lanEnabled" in req.body)) {
    if (ALLOW_REMOTE_RELAY) {
      return sendError(
        res,
        409,
        new Error("OH_ALLOW_REMOTE_RELAY is set, so it decides who can use the AI relay. Unset it to use this switch."),
      );
    }
    try {
      writeNetworkSettings({ relayForLan: req.body.relayForLan });
    } catch (error) {
      return sendError(res, 500, error);
    }
    RELAY_FOR_LAN = req.body.relayForLan;
    return res.json({
      lanEnabled: isLanHost(requestedHost),
      host: requestedHost,
      port: Number(PORT),
      lockedByEnv: Boolean(HOST_FROM_ENV),
      addresses: lanAddresses(),
      ...relaySettingState(),
    });
  }
  if (HOST_FROM_ENV) {
    return sendError(
      res,
      409,
      new Error(`OH_HOST is set to "${HOST_FROM_ENV}", so it decides who can reach this server. Unset it to use this switch.`),
    );
  }

  const lanEnabled = req.body?.lanEnabled === true;
  const nextHost = lanEnabled ? ALL_INTERFACES_HOST : LOOPBACK_HOST;
  if (nextHost !== requestedHost) {
    try {
      writeNetworkSettings({ lanAccess: lanEnabled });
    } catch (error) {
      return sendError(res, 500, error);
    }
    requestedHost = nextHost;
  }

  // Answer BEFORE rebinding: the reply travels over a connection this is about
  // to drop. Loopback stays reachable either way (0.0.0.0 includes it), so the
  // page that flipped the switch keeps working — only devices on the network
  // gain or lose access.
  res.json({
    lanEnabled,
    host: nextHost,
    port: Number(PORT),
    lockedByEnv: false,
    addresses: lanEnabled ? lanAddresses() : [],
    ...relaySettingState(),
  });
  scheduleRebind();
});

// Moves the listener to requestedHost a moment after the reply has gone. A
// later flip restarts the wait, so a double click settles on its last answer,
// and one that lands while a rebind is still in flight waits for it to finish
// and then looks again.
const scheduleRebind = () => {
  clearTimeout(rebindTimer);
  rebindTimer = setTimeout(() => {
    rebindTimer = null;
    if (rebinding) {
      scheduleRebind();
      return;
    }
    if (requestedHost !== HOST) rebindListener(requestedHost);
  }, 250);
};

// Shut the server down from the UI (the ⏻ button in the top bar) — handy on
// phones/Termux and headless installs where no terminal is in sight. Responds
// first so the client can show its "server stopped" screen, then exits.
//
// A remote kill switch on an API with no password is worth one extra condition:
// answer this machine always, and the network only when the player has already
// said LAN play is what they want (OH_HOST). Termux on the same phone and the
// desktop app both come from loopback, so the button keeps working where it was
// most needed.
app.post("/api/server/shutdown", (req, res) => {
  const remoteAllowed = Boolean(HOST_FROM_ENV) && LAN_ENABLED && typeof globalThis.__ohShutdown !== "function";
  if (!remoteAllowed && !isLoopbackAddress(req.socket?.remoteAddress)) {
    return sendError(res, 403, new Error("Only this machine can shut the server down."));
  }
  res.json({ ok: true });
  console.log("Shutdown requested from the UI — exiting.");
  setTimeout(() => {
    if (typeof globalThis.__ohShutdown === "function") globalThis.__ohShutdown();
    else process.exit(0);
  }, 300);
});

// Cache fetched bundles on disk so re-importing the same scenario doesn't keep
// bumping its GitHub download count — the second import onward is served locally
// and never touches GitHub. Bundle URLs are immutable (a new version gets a new
// URL), so a cached copy can't go stale. Keyed on the requested URL, and capped
// by total size: the entries used longest ago go first (server/hubCache.js).
const HUB_CACHE_DIR = path.join(DATA_DIR, "hub-cache");
const hubCachePaths = (fileUrl) => {
  const hash = crypto.createHash("sha256").update(fileUrl).digest("hex");
  return { body: path.join(HUB_CACHE_DIR, `${hash}.body`), type: path.join(HUB_CACHE_DIR, `${hash}.type`) };
};
// What players downloaded before 2026-09-29 says the project's earlier name in
// its schema; the cache keeps it under the current one (scenarioBundleNames.js).
// Once, in the background: startup never waits for it.
renameHubCacheBundles(HUB_CACHE_DIR)
  .then((count) => { if (count) console.log(`[hub] ${count} downloaded scenario(s) renamed to the current bundle name.`); })
  .catch((error) => console.warn("[hub] cache rename failed:", error.message));

// Leftover downloads from a crash, and anything past the size cap, go at
// startup (server/hubCache.js).
sweepHubCache(HUB_CACHE_DIR);

// Serves a downloaded file from disk, with the guards every hub file gets.
// Sized before any header is set: a file cleared between the cache check and
// here throws into the route's error reply, which must not go out under the
// bundle's content type.
const sendHubFile = (res, filePath, contentType, { removeAfter = false } = {}) => {
  const { size } = fs.statSync(filePath);
  res.setHeader("Cache-Control", "no-store");
  setHubFileGuards(res);
  // Pass the upstream content type through untouched. JSON bundles still parse
  // via response.json() (which ignores the header), while binary bundles (.zip)
  // and raw basemap images (.png/.jpg) arrive byte-for-byte.
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", size);
  const stream = fs.createReadStream(filePath);
  stream.once("error", (error) => res.destroy(error));
  res.once("close", () => { if (!stream.destroyed) stream.destroy(); });
  if (removeAfter) stream.once("close", () => fs.rm(filePath, { force: true }, () => {}));
  stream.pipe(res);
};

// Opens a hub download and hands back its response, ready to be read. The
// redirects are followed here, one hop at a time, so every hop is re-checked
// against the host allowlist: `redirect: "follow"` would chase a github.com
// redirect to an attacker-controlled host (SSRF); GitHub's own release redirect
// (github.com -> objects.githubusercontent.com) stays inside the allowlist.
// What it refuses, it throws with the status to answer with. One loop for both
// routes that download from the hub (/api/hub/file and /api/music), so the
// allowlist cannot come to differ between them.
const HUB_REFUSAL_STATUSES = new Set([400, 413]);
const hubRefusal = (status, message) => Object.assign(new Error(message), { status });
const openHubDownload = async (start) => {
  let current = start;
  let upstream;
  for (let hop = 0; ; hop += 1) {
    if (hop > 5) throw hubRefusal(502, "Too many redirects fetching scenario file.");
    upstream = await fetchHubHop(current);
    if (upstream.status < 300 || upstream.status >= 400) break;
    const location = upstream.headers.get("location");
    if (!location) break;
    upstream.body?.cancel?.().catch?.(() => {});
    const next = new URL(location, current);
    if (!isHubDownloadUrl(next)) throw hubRefusal(400, "Scenario file redirected off GitHub.");
    current = next;
  }
  if (!upstream.ok) throw hubRefusal(502, `Hub file fetch failed (HTTP ${upstream.status}).`);
  return upstream;
};

app.get("/api/hub/file", async (req, res) => {
  try {
    const fileUrl = String(req.query.url ?? "");
    const current = new URL(fileUrl);
    if (!isHubDownloadUrl(current)) {
      return sendError(res, 400, new Error("Only GitHub-hosted scenario files can be fetched."));
    }

    // Already fetched once? Serve the cached copy without touching GitHub, so a
    // re-import by the same person doesn't bump the scenario's download count.
    const cache = hubCachePaths(fileUrl);
    if (fs.existsSync(cache.body)) {
      let cachedType = "application/octet-stream";
      try { cachedType = fs.readFileSync(cache.type, "utf8") || cachedType; } catch { /* default */ }
      touchEntry(cache.body);
      // A copy cached before the startup rename reached it is renamed now;
      // once that pass has left its marker, every copy carries the name.
      if (!fs.existsSync(path.join(HUB_CACHE_DIR, HUB_CACHE_NAMES_MARKER))) {
        const head = Buffer.alloc(4);
        let headLen = 0;
        const fd = fs.openSync(cache.body, "r");
        try { headLen = fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
        const isZipHead = headLen >= 2 && head[0] === 0x50 && head[1] === 0x4b;
        const isJsonHead = headLen >= 1 && (head[0] === 0x7b || head[0] === 0x20 || head[0] === 0x09 || head[0] === 0x0a || head[0] === 0x0d || head[0] === 0xef);
        if (isZipHead || isJsonHead) {
          const cached = await renameScenarioBundleBytes(fs.readFileSync(cache.body));
          if (cached.changed) {
            try {
              writeFileAtomic(cache.body, cached.bytes);
            } catch {
              // Served renamed either way.
              res.setHeader("Cache-Control", "no-store");
              setHubFileGuards(res);
              res.setHeader("Content-Type", cachedType);
              return res.send(cached.bytes);
            }
          }
        }
      }
      return sendHubFile(res, cache.body, cachedType);
    }

    const upstream = await openHubDownload(current);

    // Refuse before reading a byte when the size is declared; saveCappedBody
    // stops mid-body when it is not.
    const declared = Number(upstream.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > HUB_MAX_BUNDLE_BYTES) {
      await upstream.body?.cancel().catch(() => {});
      return sendError(res, 413, tooLargeError());
    }

    const contentType = upstream.headers.get("content-type") || "application/octet-stream";
    // Downloaded to a temp file of its own (two imports of the same file at
    // once must not share one), then renamed into the cache so a concurrent
    // serve never sees a half-written body. Failing to cache must not fail the
    // import: the temp file is served and removed instead.
    fs.mkdirSync(HUB_CACHE_DIR, { recursive: true });
    const download = `${cache.body}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await saveCappedBody(upstream.body, download, HUB_MAX_BUNDLE_BYTES);
      // Sniff first bytes before buffering up to 200 MB: only JSON objects or
      // ZIP archives can carry a scenario bundle schema.
      const head = Buffer.alloc(4);
      let headLen = 0;
      const fd = fs.openSync(download, "r");
      try { headLen = fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
      const isZipHead = headLen >= 2 && head[0] === 0x50 && head[1] === 0x4b;
      const isJsonHead = headLen >= 1 && (head[0] === 0x7b || head[0] === 0x20 || head[0] === 0x09 || head[0] === 0x0a || head[0] === 0x0d || head[0] === 0xef);
      if (isZipHead || isJsonHead) {
        // Kept and handed on under the current bundle name, whatever the post says.
        const renamed = await renameScenarioBundleBytes(fs.readFileSync(download));
        if (renamed.changed) writeFileAtomic(download, renamed.bytes);
      }
    } catch (downloadError) {
      try { fs.rmSync(download, { force: true }); } catch { /* best-effort cleanup */ }
      throw downloadError;
    }
    try {
      writeFileAtomic(cache.type, contentType, "utf8");
      fs.renameSync(download, cache.body);
    } catch (cacheError) {
      console.warn("[hub] cache write failed:", cacheError.message);
      return sendHubFile(res, download, contentType, { removeAfter: true });
    }
    sendHubFile(res, cache.body, contentType);
    pruneHubCache(HUB_CACHE_DIR, undefined, { keep: cache.body });
  } catch (error) {
    sendError(res, HUB_REFUSAL_STATUSES.has(error?.status) ? error.status : 502, error);
  }
});

// Settings → Storage: how much the download cache holds, and emptying it. A
// cleared file downloads again (and counts on GitHub again) next time.
app.get("/api/hub/cache", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(hubCacheUsage(HUB_CACHE_DIR));
});

app.delete("/api/hub/cache", localOnly, (_req, res) => {
  res.json(clearHubCache(HUB_CACHE_DIR));
});

// ---- Music a scenario plays ------------------------------------------------
// A hub track is downloaded once and kept in the server's own music folder by
// its sha256 (server/musicLibrary.js), so the same song is never fetched again
// for another scenario, another track id or another day. The page's <audio>
// plays it from here: served from disk with byte ranges and its own audio type,
// which is what lets it seek and start at once (the hub proxy above sends
// neither, and its cache would have dropped the songs to make room for bundles).
//
// The download is the hub proxy's own: only a file in the hub's releases
// (musicLibrary.js checks the address before anything is asked), every redirect
// hop re-checked against the same allowlist, and stopped at the size a track may
// be. Like the proxy, the GET answers whoever the server listens to (a phone
// playing over the LAN needs its music too).
const downloadHubTrack = async (fileUrl, destination, maxBytes) => {
  const upstream = await openHubDownload(new URL(fileUrl));
  const declared = Number(upstream.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await upstream.body?.cancel().catch(() => {});
    throw hubRefusal(413, "That track is too large to keep.");
  }
  return saveCappedBody(upstream.body, destination, maxBytes);
};
const musicLibrary = createMusicLibrary({ download: downloadHubTrack });
// Downloads a crash cut short, and anything past the limit, go at startup.
tidyMusicLibrary(MUSIC_LIBRARY_DIR);

app.get("/api/music/:sha256", async (req, res) => {
  try {
    const kept = await musicLibrary.keep({
      sha256: req.params.sha256,
      url: String(req.query.url ?? ""),
      // Which hub track it is asked for as, so the kept file is known to be a
      // scenario's; a preview in the scenario editor says so and is nobody's.
      trackId: String(req.query.track ?? ""),
      preview: req.query.preview === "1",
    });
    // The type is the library's own, from the file's first bytes; nothing is
    // left for a browser to guess.
    res.setHeader("X-Content-Type-Options", "nosniff");
    streamBinaryFile(req, res, kept.filePath, kept.contentType);
  } catch (error) {
    sendError(res, HUB_REFUSAL_STATUSES.has(error?.status) ? error.status : 502, error);
  }
});

// Settings → General → Sound: how much music is kept, and deleting it. From
// this machine only, like the trash: what is on its disk is for the person at
// the computer.
const refuseRemoteMusic = (req, res) => {
  if (isLoopbackAddress(req.socket?.remoteAddress)) return false;
  sendError(res, 403, new Error("Only the machine running the server can manage its downloaded music."));
  return true;
};

app.get("/api/music", (req, res) => {
  if (refuseRemoteMusic(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  res.json(musicLibraryUsage(MUSIC_LIBRARY_DIR));
});

app.delete("/api/music", (req, res) => {
  if (refuseRemoteMusic(req, res)) return;
  try {
    res.json(clearMusicLibrary(MUSIC_LIBRARY_DIR));
  } catch (error) {
    sendError(res, 500, error);
  }
});

// Imports are not reported from here. The page reports a post's first import
// to the import counter itself and reads the counts from it
// (src/runtime/hubImportCount.js, tools/import-counter/worker.js); downloading
// a hub file, here or anywhere, counts nothing. The old routes
// (/api/hub/import-log, /api/hub/import-counts, OH_IMPORT_COUNTER_URL) stay gone.

// ---- Map editor documents ------------------------------------------------
app.get("/api/mapeditor/documents", (_req, res) => {
  try {
    res.json(getMapEditorCatalog());
  } catch (error) {
    sendError(res, 500, error);
  }
});

app.post("/api/mapeditor/documents", largeJsonParser, (req, res) => {
  try {
    res.status(201).json(createMapEditorDocument(req.body ?? {}));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.get("/api/mapeditor/documents/:id", (req, res) => {
  try {
    res.json(getMapEditorDocument(req.params.id));
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.put("/api/mapeditor/documents/:id", largeJsonParser, (req, res) => {
  try {
    res.json(updateMapEditorDocument(req.params.id, req.body ?? {}));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.delete("/api/mapeditor/documents/:id", (req, res) => {
  try {
    res.json(deleteMapEditorDocument(req.params.id));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// ---- Flag library ("My flags") -------------------------------------------
// Flags are small (a 256px PNG), so there's no payload split: the catalog IS the
// data. jsonParser, not largeJsonParser, for the same reason.
app.get("/api/flags", (_req, res) => {
  try {
    res.json(listFlags());
  } catch (error) {
    sendError(res, 500, error);
  }
});

app.post("/api/flags", jsonParser, (req, res) => {
  try {
    res.status(201).json(createFlag(req.body ?? {}));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.delete("/api/flags/:id", (req, res) => {
  try {
    res.json(deleteFlag(req.params.id));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// ---- Basemap library ("Your basemaps") -----------------------------------
app.get("/api/basemaps", (_req, res) => {
  try {
    res.json(getBasemapCatalog());
  } catch (error) {
    sendError(res, 500, error);
  }
});

app.post("/api/basemaps", largeJsonParser, (req, res) => {
  try {
    res.status(201).json(createBasemap(req.body ?? {}));
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.get("/api/basemaps/:id/payload", (req, res) => {
  try {
    res.json(getBasemapPayload(req.params.id));
  } catch (error) {
    sendError(res, 404, error);
  }
});

// ---- Tiled Basemaps (docs/adr/0005, docs/adr/0006) -------------------------
// Detailed maps come only from the official list (server/officialBasemaps.js):
// the game reads which maps and versions exist, and installs one as a
// background job the client polls. The archive streams to disk, must match the
// list's checksum, and only then joins the library, replacing any other
// version of the same map.
const OFFICIAL_LIST_FILE = path.join(DATA_DIR, "basemaps-official.json");
const readOfficialCatalog = createOfficialCatalogReader({
  fetchHop: (url) => fetchHubHop(url),
  isAllowed: isHubDownloadUrl,
  readSaved: () => JSON.parse(fs.readFileSync(OFFICIAL_LIST_FILE, "utf8")),
  save: (catalog) => writeFileAtomic(OFFICIAL_LIST_FILE, JSON.stringify(catalog), "utf8"),
  cap: TILED_BASEMAP_MAX_BYTES,
});

// The official maps, each with the version this player has (if any), so the
// game can offer a download or an update. Reading it also marks any copy the
// player already has, byte for byte, as that official version.
app.get("/api/basemaps/official", async (req, res) => {
  try {
    const catalog = await readOfficialCatalog({ force: req.query.refresh === "1" });
    tagOfficialBasemaps(catalog);
    const basemaps = catalog.basemaps.map((entry) => {
      const installed = findOfficialBasemapMeta(entry.id);
      return { ...entry, installed: installed ? { libraryId: installed.id, version: installed.official.version } : null };
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ basemaps, stale: Boolean(catalog.stale), ...(catalog.error ? { error: catalog.error } : {}) });
  } catch (error) {
    sendError(res, 500, error);
  }
});

// The player's copy of an official map, whatever its version, or 404.
app.get("/api/basemaps/official/:officialId", (req, res) => {
  const meta = findOfficialBasemapMeta(String(req.params.officialId));
  if (!meta) return sendError(res, 404, new Error("This map is not downloaded."));
  res.setHeader("Cache-Control", "no-store");
  res.json(meta);
});

// Installs an official map: `{ id, version? }`, the newest version when none is
// given. A version the player already has (or a newer one) is not downloaded
// again, and asking twice while it downloads joins the download in progress.
app.post("/api/basemaps/official/install", jsonParser, async (req, res) => {
  try {
    const officialId = String(req.body?.id || "");
    const catalog = await readOfficialCatalog();
    const entry = findOfficialEntry(catalog, officialId);
    if (!entry) {
      return sendError(res, 404, new Error(catalog.error
        ? `The official map list could not be read (${catalog.error}).`
        : "That map is not on the official list."));
    }
    if (entry.withdrawn || !entry.versions.length) {
      return sendError(res, 404, new Error("This map is no longer available from the official list."));
    }
    const asked = req.body?.version === undefined ? null : Number(req.body.version);
    const version = asked === null ? latestOfficialVersion(entry) : entry.versions.find((v) => v.version === asked);
    if (!version) return sendError(res, 404, new Error(`Version ${asked} of that map is not on the official list.`));
    // The list was checked as it was read; checked again here, where it is used.
    if (!isOfficialReleaseUrl(version.url)) return sendError(res, 400, new Error("That map's link is not an official release."));
    const jobId = startInstallJob({
      key: entry.id,
      run: async ({ signal, onProgress }) => {
        const installed = findOfficialBasemapMeta(entry.id);
        if (installed && installed.official.version >= version.version) return installed;
        const file = incomingArchivePath();
        await downloadToFile({
          url: version.url,
          dest: file,
          cap: TILED_BASEMAP_MAX_BYTES,
          isAllowed: isHubDownloadUrl,
          fetchHop: fetchHubHop,
          onProgress,
          signal,
        });
        // createTiledBasemap removes the file if it is refused or cancelled.
        return createTiledBasemap({
          file,
          name: entry.name,
          author: entry.author,
          source: { official: true, url: version.url },
          expectedHash: version.sha256,
          official: { id: entry.id, version: version.version },
          signal,
        });
      },
    });
    res.status(202).json({ jobId, version: version.version });
  } catch (error) {
    sendError(res, 400, error);
  }
});

app.get("/api/basemaps/tiled/install/:jobId", (req, res) => {
  const job = getInstallJob(req.params.jobId);
  if (!job) return sendError(res, 404, new Error("No such download."));
  res.setHeader("Cache-Control", "no-store");
  res.json(job);
});

app.delete("/api/basemaps/tiled/install/:jobId", (req, res) => {
  const job = cancelInstallJob(req.params.jobId);
  if (!job) return sendError(res, 404, new Error("No such download."));
  res.json(job);
});

// An author's own archive, from a file on their machine: the request body is
// streamed to disk, never parsed or held, then checked like a download.
app.put("/api/basemaps/tiled", async (req, res) => {
  const file = incomingArchivePath();
  try {
    await receiveToFile(req, file, TILED_BASEMAP_MAX_BYTES);
    const meta = await createTiledBasemap({ file, name: req.query.name, author: req.query.author });
    res.status(201).json(meta);
  } catch (error) {
    sendError(res, error instanceof TooLargeError ? 413 : 400, error);
  }
});

app.get("/api/basemaps/by-hash/:hash", (req, res) => {
  const meta = findBasemapMetaByHash(String(req.params.hash));
  if (!meta) return sendError(res, 404, new Error("Basemap not in the library."));
  res.setHeader("Cache-Control", "no-store");
  res.json(meta);
});

// A Tiled Basemap's vector fallback (small GeoJSON).
app.put("/api/basemaps/:id/payload", largeJsonParser, (req, res) => {
  try {
    res.json(setTiledBasemapFallback(req.params.id, req.body?.geojson));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// Which scenarios name it: what deleting it would leave on their painted fallback.
app.get("/api/basemaps/:id/users", (req, res) => {
  const meta = getBasemapMeta(req.params.id);
  if (!meta) return sendError(res, 404, new Error("Basemap not in the library."));
  res.json(meta.kind === "tiled" ? listScenariosNamingTiledBasemap(meta) : []);
});

// The archive itself, by byte range, for the map's pmtiles reader.
app.get("/api/basemaps/:id/archive", (req, res) => {
  try {
    streamBinaryFile(req, res, getBasemapArchivePath(req.params.id));
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.head("/api/basemaps/:id/archive", (req, res) => {
  try {
    const stats = fs.statSync(getBasemapArchivePath(req.params.id));
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", stats.size);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).end();
  } catch (error) {
    sendError(res, 404, error);
  }
});

app.delete("/api/basemaps/:id", (req, res) => {
  try {
    res.json(deleteBasemap(req.params.id));
  } catch (error) {
    sendError(res, 400, error);
  }
});

// The game's copy of Azgaar's Fantasy Map Generator (MIT), put in ../fmg/dist by
// scripts/fetch-fmg.mjs and packed by the desktop installers, served same-origin
// so the map editor's Generate drawer can run it in a hidden iframe and read its
// data. It is a prepared copy that reaches no outside host
// (scripts/fmg-vendor.mjs). Where the folder is missing (a source checkout that
// never ran the script) the editor's probe (fmgDriver.js checkFmgAvailable)
// finds no generator and hides the drawer.
// Mounted before the SPA fallback so /fmg/* isn't swallowed by index.html.
const fmgDistDir = path.join(__dirname, "../fmg/dist");
if (fs.existsSync(fmgDistDir)) {
  app.use("/fmg", express.static(fmgDistDir));
  // A file the copy does not carry is a 404, not the app's own page: the
  // generator asks for an image or two the game leaves out, and the SPA
  // fallback would answer each with index.html and a 200.
  app.use("/fmg", (_req, res) => { res.status(404).type("text/plain").send("Not found"); });
}

app.use(express.static(distDir));

// The map files a packaged build downloads after install (scripts/map-assets.json,
// electron/main.cjs OH_ASSETS_DIR) are in none of dist/: the world's cities
// (cities-seed.json, the time skip's place finder, AI/worldCities.js) and the
// editor's seed world. Served from where they were downloaded, after the build's
// own files. Where dist/ is the source checkout's public/ copy the folder is the
// same one and nothing changes. A player's log, 2026-11-06: "the world city list
// could not be read", every skip, on the desktop beta.
if (MAP_ASSETS_DIR && path.resolve(MAP_ASSETS_DIR) !== path.resolve(distDir, "assets")) {
  app.use("/assets", express.static(MAP_ASSETS_DIR, { index: false }));
}
// A file under /assets that is nowhere is a 404, never the app's own page: the
// page came back with a 200 where the city list was asked for.
app.use("/assets", (_req, res) => { res.status(404).type("text/plain").send("Not found"); });

app.get("*splat", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

const describeBinding = () => {
  if (LAN_ENABLED) {
    console.log(`Reachable from your network on ${HOST}:${PORT}. This API has no password:`);
    console.log("anyone who can reach that address can read, change and delete your games.");
    for (const { url } of lanAddresses()) console.log(`  ${url}`);
    console.log(
      HOST_FROM_ENV
        ? "Unset OH_HOST to go back to this machine only."
        : "Turn it off in Settings → Network, or unset it there when you're done.",
    );
  } else {
    console.log("Listening on 127.0.0.1 only (this machine).");
    console.log(
      HOST_FROM_ENV
        ? "OH_HOST pins this. Set OH_HOST=0.0.0.0 to let other devices connect."
        : "To play from your phone or another device, turn on Settings → Network → \"Let other devices connect\".",
    );
  }
};

// Exported so a test can shut the listener down; nothing else imports it (the
// app and the launchers import this module purely for its side effects).
export const httpServer = app.listen(PORT, HOST, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  describeBinding();
});

// Every open connection, so a rebind can cut the network's and leave this
// machine's requests running (rebindListener).
const openSockets = new Set();
httpServer.on("connection", (socket) => {
  openSockets.add(socket);
  socket.once("close", () => openSockets.delete(socket));
});

// Move the listener to a different interface in place, so the LAN toggle takes
// effect immediately instead of asking the player to restart a game they are in
// the middle of. Node lets a closed server listen() again; if the new bind
// fails (something else already holds the port on that interface) we go back to
// the one that was working rather than leaving the player with no server.
// True while a LAN-toggle rebind is in flight. The startup error handler below
// must stand aside for it: that handler exits the process on EADDRINUSE, it was
// registered first, and Node runs "error" listeners in REGISTRATION ORDER — so
// without this flag it fired before the recovery handler here ever ran, and a
// rebind that could not take the new interface killed the game server out from
// under a player mid-campaign instead of falling back to the interface that was
// working. The rollback below was unreachable code.
let rebinding = false;

const rebindListener = (nextHost) => {
  const previousHost = HOST;

  // Registered explicitly rather than passed to listen() as its callback, because
  // a callback handed to listen() becomes a one-shot "listening" listener the
  // moment listen() is called and a FAILED bind does not take it back off. It
  // then fired on the fallback bind below, and the server reported itself
  // shared — host 0.0.0.0, lanEnabled true — while the socket was actually back
  // on loopback. The Settings panel and the addresses it tells the player to
  // type into their phone were both wrong, with nothing listening on them.
  const onListening = () => {
    httpServer.removeListener("error", onError);
    HOST = nextHost;
    LAN_ENABLED = isLanHost(HOST);
    rebinding = false;
    console.log(`Rebound to ${HOST}:${PORT}.`);
    describeBinding();
  };

  const onError = (error) => {
    console.error(`Could not rebind to ${nextHost}:${PORT} (${error.message}); staying on ${previousHost}.`);
    httpServer.removeListener("listening", onListening);
    httpServer.removeListener("error", onError);
    HOST = previousHost;
    LAN_ENABLED = isLanHost(HOST);
    requestedHost = HOST;
    try {
      writeNetworkSettings({ lanAccess: LAN_ENABLED });
    } catch { /* the binding is what matters; the file is a hint for next boot */ }
    // Cleared BEFORE the fallback bind, deliberately. If even the interface that
    // was working a moment ago will not take the port there is nothing left to
    // fall back to, and the fatal handler below saying so beats leaving a live
    // process with no listener on it at all.
    rebinding = false;
    httpServer.listen(PORT, previousHost);
  };

  rebinding = true;
  // close() stops taking new connections at once and lets the open ones run to
  // their end; idle keep-alive ones are closed now. This used to be
  // closeAllConnections(), which also killed every request in flight — a local
  // model's relayed generation minutes into a time skip, a turn being saved —
  // whenever the switch was flipped. Turning sharing OFF still cuts the
  // network's connections, busy or not: shutting those devices out is what
  // the player asked for.
  httpServer.closeIdleConnections?.();
  if (!isLanHost(nextHost)) {
    for (const socket of openSockets) {
      if (!isLoopbackAddress(socket.remoteAddress)) socket.destroy();
    }
  }
  // The new bind does not wait for close()'s callback, which only comes once
  // the last of those requests has finished; one event-loop turn is enough for
  // the old listening socket to let go of the port.
  if (httpServer.listening) {
    try { httpServer.close(); } catch { /* not running */ }
  }
  setImmediate(() => {
    httpServer.once("error", onError);
    httpServer.once("listening", onListening);
    httpServer.listen(PORT, nextHost);
  });
};

// A taken port used to crash with a raw EADDRINUSE stack, which the launchers
// then reported as a bare "Server stopped." — say what actually happened.
//
// Startup only. A failure during a rebind is rebindListener's to recover from,
// and exiting there would turn "that interface is busy" into "your game server is
// gone"; the listener it registers puts the previous binding back instead.
httpServer.on("error", (error) => {
  if (rebinding) return;
  if (error?.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use — Open Historia is probably already running.`);
    console.error("Close the other instance (the ⏻ button in the game stops it), or set the");
    console.error(`PORT environment variable to run this one on a different port.`);
    // Inside the desktop app this is the app's own process, and exiting it
    // closed the app without a word, a window or a line in its log. The app
    // says what happened and quits instead (electron/main.cjs).
    if (typeof globalThis.__ohFatal === "function") {
      globalThis.__ohFatal(error);
      return;
    }
    process.exit(1);
  }
  if (typeof globalThis.__ohFatal === "function") {
    globalThis.__ohFatal(error);
    return;
  }
  throw error;
});
