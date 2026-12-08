/*! Open Historia — web-mode API router (fetch interceptor) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// In the web build there is no Express server. This installs a fetch()
// interceptor that answers the client's same-origin /api/* calls from the
// IndexedDB stores, so all the existing client code (library.js, assets.js,
// documentIO.js, basemapLibrary.js) runs UNCHANGED. Everything that is not
// /api/* (AI providers, GitHub, ESRI tiles, static assets) passes straight
// through to the real fetch.

import { emergencyField } from "../emergencyUpdate.js";
import { errorResponse, jsonResponse } from "./util.js";
import { handleMapEditor } from "./editorStore.js";
import { handleBasemaps } from "./basemapStore.js";
import { handleFlags } from "./flagStore.js";
import { handleLibrary, handleScenarios, handleGames, handleTrash, handleRuntimeJson, handleRuntimeSnapshot, handleRuntimeTurnCommit, handleScenarioInstitutionLogo, handleRuntimeInstitutionLogo, getScenarioPmtilesOverride, earlierBuiltInMapUrl } from "./libraryStore.js";
import { handleAchievements, handleLang, handleMods, handleUiSettings } from "./settingsStore.js";
import { mapArchiveUrl } from "../worldFiles.js";
import { isHandoverBuild } from "../native/appMove.js";

let installed = false;

const readBody = async (request, forceRaw) => {
  if (request.method === "GET" || request.method === "HEAD") return { body: undefined, rawBody: undefined };
  const contentType = request.headers.get("Content-Type") || "";
  // Asset uploads are raw bytes regardless of Content-Type (colors/geojson come
  // in as application/json but must NOT be parsed here — the server's
  // express.raw stores the bytes verbatim).
  if (forceRaw || !contentType.includes("application/json")) {
    const buffer = await request.arrayBuffer();
    return { body: undefined, rawBody: new Uint8Array(buffer), contentType, hasBody: false };
  }
  const text = await request.text();
  return { body: text ? JSON.parse(text) : {}, rawBody: undefined, hasBody: text.length > 0 };
};

const isAssetUpload = (domain, segments, method) =>
  (domain === "scenarios" || domain === "games") && segments.includes("assets") && method === "PUT";

// Same manifests the desktop server proxies (server/server.js APP_UPDATE_MANIFESTS).
// The app reads update.json. latest.json is the feed of the apps installed under
// the id the app had until November 2026, which can never be changed: it offers
// them the handover build (native/appMove.js, android-apk.yml), and the handover
// build updates from it too. Asked with `of=app`, the handover build reads the
// app's feed, for the APK of the app it installs.
const APP_UPDATE_MANIFESTS = {
  stable: "https://github.com/Open-Historia/open-historia/releases/download/android/update.json",
  beta: "https://github.com/Open-Historia/open-historia/releases/download/android-beta/update.json",
};
const HANDOVER_UPDATE_MANIFESTS = {
  stable: "https://github.com/Open-Historia/open-historia/releases/download/android/latest.json",
  beta: "https://github.com/Open-Historia/open-historia/releases/download/android-beta/latest.json",
};

// Native HTTP when Capacitor provides it — the WebView's own fetch is subject to
// CORS and this is a cross-origin GitHub asset. Falls back to fetch elsewhere.
const fetchJsonUnrestricted = async (target) => {
  const native = window.Capacitor?.Plugins?.CapacitorHttp;
  if (native) {
    const res = await native.request({ url: target, method: "GET", connectTimeout: 6000, readTimeout: 6000 });
    if (!res || res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res?.status}`);
    return typeof res.data === "string" ? JSON.parse(res.data) : res.data;
  }
  const res = await fetch(target, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

// Normalized exactly like the server's route, so AppUpdateBanner cannot tell the
// two apart. `current` is omitted: that field means "a desktop app is asking",
// and this build is never that.
const readAppUpdateManifest = async (target) => {
  const raw = await fetchJsonUnrestricted(target);
  const str = (value) => (typeof value === "string" ? value : "");
  return {
    build: Number(raw && raw.build) || 0,
    apk: str(raw && raw.apk),
    notes: str(raw && raw.notes),
    // An emergency update's mark, as the server passes it on (emergencyField).
    ...emergencyField(raw),
  };
};

// Route an /api/* request to the right store handler. Returns a Response.
const route = async (request, url) => {
  const parts = url.pathname.replace(/^\/+/, "").split("/"); // ["api", domain, ...]
  const domain = parts[1];
  const segments = parts.slice(2).filter((part) => part !== "");
  const { method } = request;

  const rangeHeader = request.headers.get("Range");

  // Runtime map tiles: a scenario may override the shared archive; otherwise
  // it is the build's own copy under /assets, the z8 archive the desktop and
  // the Android app read too (scripts/map-assets.web.json). The request's
  // headers go with it, so a Range is answered by the host that serves the site.
  if (domain === "runtime" && segments[0] === "pmtiles") {
    const key = segments[1];
    const override = await getScenarioPmtilesOverride(key, rangeHeader);
    if (override) return method === "HEAD" ? new Response(null, { status: 200, headers: override.headers }) : override;
    return fetch(new Request(mapArchiveUrl(key), {
      method: method === "HEAD" ? "HEAD" : "GET",
      headers: request.headers,
    }));
  }

  if (domain === "runtime" && segments[0] === "earlier-maps") {
    const mapUrl = earlierBuiltInMapUrl(segments[1]);
    if (!mapUrl) return errorResponse("There is no such map.", 404);
    return fetch(mapUrl, { cache: "force-cache" });
  }

  const ctx = { method, url, segments, query: url.searchParams, rangeHeader, prefer: request.headers.get("Prefer"), ...(await readBody(request, isAssetUpload(domain, segments, method))) };

  if (domain === "mapeditor") {
    const response = await handleMapEditor(ctx);
    if (response) return response;
  }
  if (domain === "basemaps") {
    const response = await handleBasemaps(ctx);
    if (response) return response;
  }
  if (domain === "flags") {
    const response = await handleFlags(ctx);
    if (response) return response;
  }
  if (domain === "library") {
    const response = await handleLibrary(ctx);
    if (response) return response;
  }
  if (domain === "scenarios") {
    const logoResponse = await handleScenarioInstitutionLogo(ctx);
    if (logoResponse) return logoResponse;
    const response = await handleScenarios(ctx);
    if (response) return response;
  }
  if (domain === "games") {
    const response = await handleGames(ctx);
    if (response) return response;
  }
  if (domain === "trash") {
    const response = await handleTrash(ctx);
    if (response) return response;
  }
  if (domain === "runtime" && segments[0] === "institution-logo") {
    const response = await handleRuntimeInstitutionLogo(ctx);
    if (response) return response;
  }
  if (domain === "runtime" && segments[0] === "turn-commit") {
    const response = await handleRuntimeTurnCommit(ctx);
    if (response) return response;
  }
  if (domain === "runtime" && segments[0] === "json") {
    const response = await handleRuntimeJson(ctx);
    if (response) return response;
  }
  if (domain === "runtime" && segments[0] === "snapshots") {
    const response = await handleRuntimeSnapshot(ctx);
    if (response) return response;
  }

  // UI settings + language packs: persisted in IndexedDB; shipped packs merged
  // from the static /lang/*.json Vite copies to the site.
  if (domain === "ui-settings") {
    const response = await handleUiSettings(ctx);
    if (response) return response;
  }
  if (domain === "lang") {
    const response = await handleLang(ctx);
    if (response) return response;
  }
  // The player's achievements (server/achievementProfile.js), in IndexedDB.
  if (domain === "achievements") {
    const response = await handleAchievements(ctx);
    if (response) return response;
  }
  // The mods installed on this device (server/modLibrary.js), in IndexedDB.
  if (domain === "mods") {
    const response = await handleMods(ctx);
    if (response) return response;
  }

  // Community hub: forward /api/hub/* to the registry Worker's SSRF-guarded
  // GitHub proxy (GitHub attachments/release assets send no CORS headers, so the
  // browser can't download bundles directly). The hub's index (its list of
  // posts and of checked files, runtime/hubFiles.js) is read straight from
  // raw.githubusercontent.com, and a post's comments from api.github.com: both
  // send CORS and pass through the interceptor untouched.
  // The Android app is this same web build packaged with Capacitor (with the map
  // inside the APK), so it has no on-device server to answer /api/app-update —
  // but it is the ONE build that can actually self-update (it ships as an APK).
  // Answer it here instead, from the latest.json android-apk.yml publishes.
  //
  // Straight to the release manifest rather than through the registry Worker: a
  // Capacitor WebView can issue native HTTP that is not subject to CORS, and the
  // manifest is a CDN asset with no rate limit. Everywhere else this is a plain
  // fetch, which is why the reply is fail-open — a browser that CORS-blocks it
  // simply sees no update, exactly as it does today.
  if (domain === "app-update") {
    const track = url.searchParams.get("track") || "stable";
    const handover = url.searchParams.get("of") !== "app" && await isHandoverBuild();
    const manifest = (handover ? HANDOVER_UPDATE_MANIFESTS : APP_UPDATE_MANIFESTS)[track];
    if (!manifest) return jsonResponse({});
    try {
      return jsonResponse(await readAppUpdateManifest(manifest));
    } catch {
      return jsonResponse({}); // offline, blocked, or malformed -> no banner
    }
  }

  if (domain === "hub") {
    const base = (import.meta.env.VITE_OH_HUB_URL || "").replace(/\/$/, "");
    // Community bundle downloads (/api/hub/file?url=…) are the only hub call
    // there is. The bundles are files on GitHub, which sends no CORS header on
    // them, so a page cannot read one itself: the hub proxy fetches it and
    // hands it back with the header. What is asked for is a checked copy in
    // the hub's releases, or a suggestion's .zip the hub has checked
    // (runtime/hubFiles.js decides, from the hub's own index, where the import
    // counts are read from too); the Worker's import counter is no longer called.
    if (segments[0] !== "file" || method !== "GET") return errorResponse(`Unknown hub endpoint: ${url.pathname}`, 404);
    if (!base) return errorResponse("Community hub proxy is not configured.", 502);
    return fetch(`${base}/hub/file${url.search}`, { method });
  }

  return errorResponse(`Unknown web-mode endpoint: ${url.pathname}`, 404);
};

export const installWebApiRouter = () => {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input, init) => {
    let url;
    try {
      const raw = typeof input === "string" ? input : input?.url ?? "";
      url = new URL(raw, window.location.href);
    } catch {
      return originalFetch(input, init);
    }

    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) {
      return originalFetch(input, init);
    }

    const request = new Request(input, init);
    try {
      return await route(request, url);
    } catch (error) {
      // Malformed JSON body → 400 (Express body-parser behavior); else 500.
      const status = error instanceof SyntaxError ? 400 : 500;
      return errorResponse(error?.message || "Web-mode request failed", status);
    }
  };
};
