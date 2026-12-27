/*! Open Historia — portions (custom regions.geojson runtime endpoint) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// No maplibre-gl here: nearly every file imports this one, so a MapLibre import
// put the 1 MB map library in the page's first download. What MapLibre is told
// (its worker count, the pmtiles and ohbase protocols) is Map/mapLibreSetup.js.
import { PMTiles, Protocol, SharedPromiseCache } from "pmtiles";
import { resolveRegionName } from "./regionNameFixes.js";
import { logDebugEvent } from "./debugLog.js";
import { resolvePolityIdentity, resolveStockCountryCode } from "./polityIdentity.js";
import { mergeStockAndDeclaredPolities } from "./countryList.js";
import { WholeFileSource } from "./wholeFileSource.js";
import { isNativeBuild } from "./native/bridge.js";
import { MAP_POLITIES_READY_EVENT, mapIsOpening } from "./mapReadiness.js";
import { drawableFlags } from "./flagDoor.js";
// What the game reads of a region: one reader with the map's checksum, which a shared game's guests are checked by.
import { regionFactsOf } from "../../server/regionFacts.js";
import { controlSessionUrl } from "./playerControlSession.js";

// v2: v1 could serve a stale archive forever (no freshness check), which
// left months-old map data — countries missing their names — in every
// browser even after the files on disk were updated. Bumping the name
// flushes everyone once; the HEAD check below keeps it fresh from now on.
const PRELOAD_CACHE_NAME = "open-historia-preload-v2";
// The music a scenario played, kept so it is not downloaded again
// (keptMusic.js KEPT_MUSIC_CACHE; named here, not imported, because nearly
// every file imports this one and a worker among them). It is not an older
// version's cache: the sweep below must leave it.
const KEPT_MUSIC_CACHE_NAME = "oh-music-v1";

// Drop caches from older versions once. Not the one holding saves on their way
// from the site's http address: the service worker fills it just before the game
// starts, and web/saveMove.js empties it once they are in the library.
const SAVE_MOVE_CACHE_NAME = "oh-save-move";
// The translator's model on this device, downloaded once (translationWorker.js
// MODEL_CACHE): not an older version's cache either.
const TRANSLATION_MODEL_CACHE_NAME = "oh-translation-model-v1";
// The Advisor microphone's Whisper model (speechWorker.js WHISPER_CACHE,
// Transformers.js's own name for its cache): swept on every start before, so
// the model was downloaded again each time the game opened.
const WHISPER_CACHE_NAME = "transformers-cache";
// Not the related-events model's old store (oh-embed-model-v1): the model ships
// with the game now (embeddingModels.js), so the copy an older version
// downloaded is swept with the rest.
const KEPT_CACHE_NAMES = new Set([
  PRELOAD_CACHE_NAME,
  KEPT_MUSIC_CACHE_NAME,
  SAVE_MOVE_CACHE_NAME,
  TRANSLATION_MODEL_CACHE_NAME,
  WHISPER_CACHE_NAME,
]);
if (typeof caches !== "undefined" && caches?.keys) {
  caches
    .keys()
    .then((keys) => {
      for (const key of keys) {
        if (!KEPT_CACHE_NAMES.has(key)) caches.delete(key).catch(() => {});
      }
    })
    .catch(() => {});
}
const JSON_HEADERS = { "Content-Type": "application/json" };

// A Response constructed from a string gets no Content-Length, and the Cache
// Storage match returns the stored header list verbatim — so the HEAD freshness
// check (which compares the cached body length against the server's) is silently
// disabled for every URL the client has written, and a second device keeps
// serving its stale cached copy. Stamp the real UTF-8 byte length so the check
// works.
const jsonHeadersFor = (payload) => ({
  ...JSON_HEADERS,
  "Content-Length": String(new TextEncoder().encode(payload).length),
});
const remoteValueCache = new Map();
const remoteRequestCache = new Map();
let runtimeAssetToken = "";
let countryNameResolver = (name) => name;

const origin = typeof window !== "undefined" ? window.location.origin : "";

const withRuntimeToken = (pathname) => {
  if (!runtimeAssetToken) {
    return pathname;
  }

  if (!origin) {
    return `${pathname}?v=${encodeURIComponent(runtimeAssetToken)}`;
  }

  const url = new URL(pathname, origin);
  url.searchParams.set("v", runtimeAssetToken);
  return `${url.pathname}${url.search}`;
};

const buildAbsoluteUrl = (pathname) => {
  const relativePath = withRuntimeToken(pathname);
  return origin ? new URL(relativePath, origin).toString() : relativePath;
};
// For archives served outside the runtime set: a Tiled Basemap's, by id.
export const runtimeAbsoluteUrl = (pathname) => buildAbsoluteUrl(pathname);

export const JSON_URLS = {
  advisor: "",
  actions: "",
  chat: "",
  colors: "",
  flags: "",
  tags: "",
  stats: "",
  events: "",
  game: "",
  prompts: "",
  regionsGeojson: "",
  citiesGeojson: "",
  backgroundData: "",
  ownBasemapsData: "",
  world: "",
  intercepts: "",
  // The game's achievement progress (achievements/runtime.js).
  achievements: "",
  // A shared game's session, the host's engine window's (multiplayer/host/sessionRecord.js).
  shared: "",
};

// ESRI / ArcGIS Online basemaps — all public and token-free. `service` is the
// path under .../rest/services/; `maxZoom` is that layer's deepest native level
// (past it MapLibre overscales instead of requesting tiles that 404). `sea`
// is its open-sea colour (measured at z8), painted under the tiles so a tile
// that has not arrived yet, or failed, reads as sea instead of black.
export const ESRI_BASEMAPS = [
  // Relief-first political canvas: World Ocean Base carries ocean bathymetry
  // plus shaded land relief; World.jsx applies a darker dedicated grade.
  { id: "atlas-relief", label: "Atlas Relief", service: "Ocean/World_Ocean_Base", maxZoom: 13 },
  { id: "atlas-relief-dark", label: "Atlas Relief - Dark", service: "Ocean/World_Ocean_Base", maxZoom: 13 },
  // Very dark, label-free physical canvas for political overlays. World.jsx
  // composes this from World Terrain Base + ETOPO relief, so no baked country
  // names or modern political borders sit underneath live OpenHistoria canon.
  { id: "midnight-terrain", label: "Midnight Terrain", service: "World_Terrain_Base", maxZoom: 13 },
  { id: "imagery", label: "Satellite", service: "World_Imagery", maxZoom: 19, sea: "#0a2836" },
  { id: "streets", label: "Streets", service: "World_Street_Map", maxZoom: 19, sea: "#99d9f2" },
  { id: "topo", label: "Topographic", service: "World_Topo_Map", maxZoom: 19, sea: "#bbe8ff" },
  { id: "terrain", label: "Terrain", service: "World_Terrain_Base", maxZoom: 13, sea: "#bde6e0" },
  { id: "shaded", label: "Shaded Relief", service: "World_Shaded_Relief", maxZoom: 13, sea: "#9ebcd8" },
  { id: "physical", label: "Physical", service: "World_Physical_Map", maxZoom: 8, sea: "#7bb6de" },
  { id: "natgeo", label: "National Geographic", service: "NatGeo_World_Map", maxZoom: 16, sea: "#74abd8" },
  // Promotional/screenshot variant. Runtime World.jsx replaces this registry
  // entry with the official NatGeo World_Basemap_v2 vector style, darkened and
  // stripped of political/place labels while preserving physical/water labels.
  // The raster service remains here as a semantic/fallback source and keeps the
  // built-in basemap registry/editor contract simple.
  { id: "natgeo-dark", label: "National Geographic - Dark", service: "NatGeo_World_Map", maxZoom: 16 },
  { id: "ocean", label: "Ocean", service: "Ocean/World_Ocean_Base", maxZoom: 13, sea: "#94b9e6" },
  { id: "ocean-dark", label: "Ocean - Dark", service: "Ocean/World_Ocean_Base", maxZoom: 13 },
  { id: "light-gray", label: "Light Gray Canvas", service: "Canvas/World_Light_Gray_Base", maxZoom: 16, sea: "#d0cfd4" },
  { id: "dark-gray", label: "Dark Gray Canvas", service: "Canvas/World_Dark_Gray_Base", maxZoom: 16, sea: "#232227" },
];
export const DEFAULT_BASEMAP_ID = "ocean";
// Mirror runtime/basemapPick.js's keys (it imports this module); the last is
// the one pick for every game before picks were kept per game.
const DEFAULT_BASEMAP_STORAGE_KEY = "map_basemap_default";
const DEFAULT_BASEMAP_ON_STORAGE_KEY = "map_basemap_default_on";
export const LEGACY_BASEMAP_STORAGE_KEY = "map_basemap_style";

export const isBuiltinBasemapId = (id) => ESRI_BASEMAPS.some((basemap) => basemap.id === id);
// Which built-in maps a scenario lets players switch to in Settings → Map
// (world.allowedBasemaps, chosen in the Map Editor): null or absent = all of
// them, as before; a list = only those; an empty list = only the scenario's own
// map, as a made-up world wants. Unknown ids are ignored.
export const normalizeAllowedBasemaps = (value) => (Array.isArray(value)
  ? ESRI_BASEMAPS.map((basemap) => basemap.id).filter((id) => value.includes(id))
  : null);
export const allowedBuiltinBasemaps = (allowed) => (allowed == null
  ? ESRI_BASEMAPS
  : ESRI_BASEMAPS.filter((basemap) => allowed.includes(basemap.id)));
// The list as world state carries it (one comma-joined string, so an unchanged
// list keeps its identity between polls: useWorldState.js), read back.
export const decodeAllowedBasemaps = (key) => (key == null ? null : String(key).split(",").filter(Boolean));
// Whether a scenario has a map of its own: a world.background of any kind (a
// picture, a drawn map, the plain sea of a flat sheet). The game, Settings and
// the Map Editor (exportPreset.js scenarioHasOwnMap) all ask this.
export const hasOwnMap = (background) => Boolean(background?.kind);
// The built-in maps Settings → Map offers on a scenario. One with a map of its
// own that never chose (allowedBasemaps null) offers none, so a made-up world
// saved before the choice existed never gets the Earth under it; a list it
// chose in the Map Editor is offered as on any scenario.
export const builtinBasemapChoices = (allowed, { scenarioHasOwnMap = false } = {}) => (
  scenarioHasOwnMap && allowed == null ? [] : allowedBuiltinBasemaps(allowed)
);

// A scenario's other basemaps of its own (world.ownBasemaps: [{ id, name,
// kind }]), which players may switch to beside its main one. Each payload
// ({ dataUrl } or { geojson }) rides in the ownBasemapsData asset, keyed by id,
// so world.json stays light. A pick of one is stored as "own:<id>".
export const OWN_BASEMAP_PREFIX = "own:";
export const ownBasemapPick = (id) => `${OWN_BASEMAP_PREFIX}${id}`;
export const ownBasemapIdOf = (pick) => (typeof pick === "string" && pick.startsWith(OWN_BASEMAP_PREFIX) ? pick.slice(OWN_BASEMAP_PREFIX.length) : "");
// A detailed map among them (docs/adr/0007) is named, never carried, and has
// no payload: { id, name, kind: "tiled", tiled: { id, version } | { hash },
// fillOpacity?, over }, shown over another entry's drawing (`over`, its id) or
// the starting map's ("").
const DETAILED_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DETAILED_CHECKSUM = /^[a-f0-9]{64}$/;
export const detailedNamingOf = (tiled) => {
  const id = DETAILED_ID.test(String(tiled?.id || "")) ? String(tiled.id) : "";
  const hash = DETAILED_CHECKSUM.test(String(tiled?.hash || "").toLowerCase()) ? String(tiled.hash).toLowerCase() : "";
  if (id) {
    const version = Number(tiled.version);
    return { id, version: Number.isInteger(version) && version >= 1 ? version : 1 };
  }
  return hash ? { hash } : null;
};
// One entry, checked on its own: null when it is not one.
export const normalizeOwnBasemap = (entry) => {
  if (!(entry && typeof entry.id === "string" && entry.id && ["image", "vector", "tiled"].includes(entry.kind))) return null;
  const name = String(entry.name || "").trim() || "Basemap";
  if (entry.kind !== "tiled") return { id: entry.id, name, kind: entry.kind };
  const tiled = detailedNamingOf(entry.tiled);
  if (!tiled) return null;
  return {
    id: entry.id,
    name,
    kind: "tiled",
    tiled,
    ...(Array.isArray(entry.fillOpacity) ? { fillOpacity: entry.fillOpacity } : {}),
    over: typeof entry.over === "string" ? entry.over : "",
  };
};
// The list: a detailed map shown over a map that is not a drawn one of the
// list is dropped.
export const normalizeOwnBasemaps = (value) => (Array.isArray(value) ? value : [])
  .map(normalizeOwnBasemap)
  .filter(Boolean)
  .filter((entry, _, list) => entry.kind !== "tiled" || entry.over === "" || list.some((other) => other.id === entry.over && other.kind === "vector"));
// The list as world state carries it (one string, as allowedBasemaps), read back.
export const encodeOwnBasemaps = (value) => {
  const list = normalizeOwnBasemaps(value);
  return list.length ? JSON.stringify(list) : null;
};
export const decodeOwnBasemaps = (key) => {
  if (key == null) return [];
  try {
    return normalizeOwnBasemaps(JSON.parse(key));
  } catch {
    return [];
  }
};

// Which map a player sees, of the scenario's maps, is runtime/basemapPick.js
// basemapShownFor; this is the built-in map drawn when it is one.
export const resolveBasemapId = ({ overrideId = "", scenarioId = "", fallbackId = DEFAULT_BASEMAP_ID } = {}) => {
  if (isBuiltinBasemapId(overrideId)) return overrideId;
  if (isBuiltinBasemapId(scenarioId)) return scenarioId;
  return isBuiltinBasemapId(fallbackId) ? fallbackId : DEFAULT_BASEMAP_ID;
};

// react-map-gl can diff a style whose source id stays the same without
// re-instantiating that raster source. Give the map shell a semantic key so a
// runtime basemap change reliably creates fresh tile sources while preserving
// the camera through World.jsx's viewStateRef.
export const buildBasemapRenderKey = ({
  projection = "mercator",
  basemapId = DEFAULT_BASEMAP_ID,
  backgroundKind = "builtin",
} = {}) => `${projection}:${basemapId}:${backgroundKind}`;

const basemapById = (id) => ESRI_BASEMAPS.find((b) => b.id === id)
  ?? ESRI_BASEMAPS.find((b) => b.id === DEFAULT_BASEMAP_ID);
const esriServiceTemplate = (service) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/{z}/{y}/{x}`;

// Direct ESRI XYZ template for a basemap id — used for the low-zoom source and
// cache-warming. The high-zoom source goes through basemapProtocolTemplate().
export const esriTileTemplate = (id) => esriServiceTemplate(basemapById(id).service);
export const basemapMaxZoom = (id) => basemapById(id).maxZoom;
export const basemapSeaColour = (id) => basemapById(id).sea ?? null;
// The high-res source goes through this protocol, with the basemap id baked in
// so switching styles refetches, and so ESRI's "Map Data Not Yet Available"
// placeholders can be swapped for an upscaled crop of the nearest real ancestor.
export const basemapProtocolTemplate = (id) => `ohbase://${basemapById(id).id}/{z}/{y}/{x}`;
// The player's default basemap straight from localStorage, when they turned it
// on (runtime/basemapPick.js) — used by preload to warm its tiles before React
// mounts. A pick made before picks were kept per game counts the same.
export const selectedBasemapId = () => {
  try {
    const legacy = localStorage.getItem(LEGACY_BASEMAP_STORAGE_KEY);
    const chosen = localStorage.getItem(DEFAULT_BASEMAP_ON_STORAGE_KEY) === "1" ? localStorage.getItem(DEFAULT_BASEMAP_STORAGE_KEY) : legacy;
    return resolveBasemapId({ overrideId: chosen });
  } catch {
    return DEFAULT_BASEMAP_ID;
  }
};
export const TERRAIN_TILE_TEMPLATE =
  "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

export const PMTILES_ARCHIVES = {
  cities: "",
  countries: "",
  regions: "",
};

export const PMTILES_PROTOCOL_URLS = {
  cities: "",
  countries: "",
  regions: "",
};

const jsonValueCache = new Map();
const jsonRequestCache = new Map();
const runtimeJsonValueCache = new Map();
const runtimeJsonRequestCache = new Map();
const binaryValueCache = new Map();
const binaryRequestCache = new Map();
const pmtilesArchives = new Map();
const pmtilesCache = new SharedPromiseCache(256);

// Which URLs have ever produced a genuinely-parsed payload. Cheap boolean
// bookkeeping that survives when the VALUE is deliberately not retained, so
// "did the custom geometry resolve?" stays answerable (see loadRegionCatalog).
const jsonLoadedUrls = new Set();

// Wire-text length of the last parsed payload per URL, for warmJson's
// display-only size. Recording the text we already read beats re-serialising.
const jsonByteLengths = new Map();

// The scenario geometry is never worth retaining: its only long-lived reader
// keeps it in React state (Nations.jsx / Cities.jsx, both force:true), so the
// value-cache copy is a second parsed FeatureCollection — ~190 MB on a 55 MB
// regions.geojson — held for nobody.
//
// MUST be evaluated synchronously at call time. JSON_URLS.* are reassigned on
// every token change and the cache sweep runs BEFORE that reassignment, so
// deciding this after an await would compare the old URL against the new value,
// judge it cacheable, and pin a copy under a URL nothing can reach or sweep
// again — resurrecting the exact leak, on the scenario-switch path.
const isNoStoreJsonUrl = (url) =>
  url === JSON_URLS.regionsGeojson || url === JSON_URLS.citiesGeojson;

// Runtime state is mutable under a stable URL for the lifetime of a game.
// Cache Storage's old freshness test compared only Content-Length, which is
// insufficient for records such as game.json: "1913-11-28", "1914-01-18",
// and "1915-01-18" can all serialize to the same byte length.
//
// Keep persistent caching for the genuinely heavy scenario assets, but never
// let mutable game state be satisfied from Cache Storage. In-memory caching
// still works normally, and writeJson/primeJson still update that cache.
const isMutableRuntimeJsonUrl = (url) =>
  url === JSON_URLS.advisor ||
  url === JSON_URLS.actions ||
  url === JSON_URLS.chat ||
  url === JSON_URLS.colors ||
  url === JSON_URLS.flags ||
  url === JSON_URLS.tags ||
  url === JSON_URLS.stats ||
  url === JSON_URLS.events ||
  url === JSON_URLS.game ||
  url === JSON_URLS.intercepts ||
  url === JSON_URLS.achievements ||
  url === JSON_URLS.shared ||
  url === JSON_URLS.prompts ||
  url === JSON_URLS.snapshotsIndex ||
  url === JSON_URLS.world;

// Registered with MapLibre by Map/mapLibreSetup.js; archives are added to it
// here (registerPmtilesArchive) whether or not the map has loaded yet.
export const pmtilesProtocol = new Protocol();
// Where map archives are read whole, never over Range: the Android app, whose
// local server cannot serve a Range (see wholeFileSource.js), and the website,
// whose host answers a Range on a file of a megabyte or more with the whole
// file (Cloudflare Pages, measured 2026-10-28: a 16 KB read of the 21 MB
// regions archive came back as a 200 of 21,106,005 bytes, and pmtiles refused
// it: "Server returned no content-length header or content-length exceeding
// request"). The desktop's own server serves ranges and keeps reading them.
// (Read where import.meta.env may be missing: plain Node, under the tests.)
const BUILD_ENV = import.meta.env ?? {};
const READ_ARCHIVES_WHOLE = Boolean(BUILD_ENV.VITE_OH_NATIVE || BUILD_ENV.VITE_OH_WEB);
// MapLibre asks this protocol for archives by URL, and one it has not been
// handed yet it opens itself — as a FetchSource, over Range. Where archives are
// read whole, every archive MapLibre asks for is opened through
// getPmtilesArchive instead. Guarded: `tiles` is internal to the pmtiles package.
if ((isNativeBuild() || READ_ARCHIVES_WHOLE) && pmtilesProtocol.tiles instanceof Map) {
  const opened = pmtilesProtocol.tiles;
  const lookup = opened.get.bind(opened);
  opened.get = (url) => lookup(url) ?? getPmtilesArchive(url);
}
let nationColorsPromise = null;
let nationColorsPromiseKey = "";
let nationFlagsPromise = null;
let nationFlagsPromiseKey = "";
let countryNamesPromise = null;
let countryNamesPromiseKey = "";
let regionCatalogPromise = null;
let regionCatalogPromiseKey = "";
let regionTileIdSetPromise = null;
let regionTileIdSetPromiseKey = "";
let primedCustomRegionCatalog = null;
let primedCustomRegionCatalogKey = "";

// --- Worker-fetchable runtime URLs -----------------------------------------
// The website has no server: /api/* is answered on the page by the web router,
// a window.fetch patch (src/runtime/web/router.js). Workers never see that
// patch — MapLibre's tile workers and the political-cartography worker fetch
// with their own global — so a runtime URL handed to either 404s against the
// static host, and the scenario's regions never render. For those consumers
// the same bytes are re-served through a blob: URL, which both can reach: a
// dedicated worker resolves a blob URL its page created, and MapLibre forwards
// any non-http(s) URL from its workers to the main thread. The runtime URL
// stays the identity everywhere else (geometry epochs, catalog keys, readiness);
// only the fetch moves. The desktop keeps the plain URL: a real server answers.
const workerFetchableUrls = new Map(); // runtime url → { blobUrl, failed, promise }
const workerFetchableUrlListeners = new Set();
// A retired copy is revoked after a grace period rather than at once: a worker
// restarting on the same URL, or a source still loading, may be mid-fetch.
const WORKER_URL_REVOKE_GRACE_MS = 60_000;

const notifyWorkerFetchableUrls = () => {
  for (const listener of workerFetchableUrlListeners) listener();
};

// The store contract for useWorkerFetchableUrl (useSyncExternalStore): the
// consumer re-reads peekWorkerFetchableUrl whenever a copy lands, fails or is
// released, so a copy landing between a render and its effects is never missed.
export const subscribeWorkerFetchableUrls = (listener) => {
  workerFetchableUrlListeners.add(listener);
  return () => {
    workerFetchableUrlListeners.delete(listener);
  };
};

// What a worker should fetch for `url`: the URL itself off the web build, the
// staged blob: copy once it exists, the runtime URL again when staging failed
// (the worker's own failure handling then applies), null while it is staged.
export const peekWorkerFetchableUrl = (url) => {
  if (!import.meta.env.VITE_OH_WEB || !url) return url;
  const entry = workerFetchableUrls.get(url);
  if (!entry) return null;
  if (entry.blobUrl) return entry.blobUrl;
  return entry.failed ? url : null;
};

export const prepareWorkerFetchableUrl = async (url) => {
  if (!import.meta.env.VITE_OH_WEB || !url) return url;
  const existing = workerFetchableUrls.get(url);
  if (existing) return existing.blobUrl || existing.promise;
  const entry = { blobUrl: "", failed: false, promise: null };
  entry.promise = (async () => {
    // The page's fetch: the router serves the scenario's bytes from IndexedDB.
    const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
    if (!response.ok) {
      throw new Error(`Failed to load ${url}: HTTP ${response.status}`);
    }
    const blob = await response.blob();
    // Superseded while in flight (the token rotated, or the asset was written):
    // the store has already dropped this entry and its consumers are on the new
    // URL, so there is nothing to report and nothing to keep.
    if (workerFetchableUrls.get(url) !== entry) return null;
    entry.blobUrl = URL.createObjectURL(blob);
    notifyWorkerFetchableUrls();
    return entry.blobUrl;
  })();
  entry.promise.catch(() => {
    // A superseded entry is already gone. A failed one stays, answering with
    // the runtime URL, rather than being staged again on every render.
    if (workerFetchableUrls.get(url) !== entry) return;
    entry.failed = true;
    notifyWorkerFetchableUrls();
  });
  workerFetchableUrls.set(url, entry);
  return entry.promise;
};

const releaseWorkerFetchableUrl = (url) => {
  const entry = workerFetchableUrls.get(url);
  if (!entry) return;
  workerFetchableUrls.delete(url);
  if (entry.blobUrl && typeof URL.revokeObjectURL === "function") {
    setTimeout(() => URL.revokeObjectURL(entry.blobUrl), WORKER_URL_REVOKE_GRACE_MS);
  }
  notifyWorkerFetchableUrls();
};

// getNationColors and loadCountryNames memoize on the scenario token, which only
// changes on a scenario/library switch — never on a runtime write. So after the
// AI (or a cheat) writes new colors or creates a polity mid-game, those caches
// keep serving the pre-write value for the rest of the session. A write to the
// underlying asset must drop the derived cache so the next read recomputes.
const invalidateDerivedCachesForWrite = (url, { emitEvents = true } = {}) => {
  if (url && url === JSON_URLS.colors) {
    nationColorsPromise = null;
    nationColorsPromiseKey = "";
    // Dropping the memo only helps the NEXT caller. The map reads the palette
    // once per mount, so without a nudge an owner coloured mid-session keeps
    // painting a procedural fallback until a reload. Consumers listen for this.
    if (emitEvents && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("oh:colors-updated"));
    }
  }
  if (url && url === JSON_URLS.flags) {
    nationFlagsPromise = null;
    nationFlagsPromiseKey = "";
    // Flags are heavy/static enough that polling them would be wasteful. A write
    // is rare and already passes through this choke point, so notify visible UI
    // once and let each consumer refresh from the memoized asset on demand.
    if (emitEvents && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("oh:flags-updated"));
    }
  }
  if (url && url === JSON_URLS.tags) {
    nationTagsPromise = null;
    nationTagsPromiseKey = "";
  }
  if (url && url === JSON_URLS.world) {
    countryNamesPromise = null;
    countryNamesPromiseKey = "";
  }
  if (url && url === JSON_URLS.regionsGeojson) {
    regionCatalogPromise = null;
    regionCatalogPromiseKey = "";
    primedCustomRegionCatalog = null;
    primedCustomRegionCatalogKey = "";
    // The staged copy the workers read (website) holds the pre-write bytes.
    releaseWorkerFetchableUrl(url);
  }
};
let vectorTileModulesPromise = null;

// A server file kept in Cache Storage is a second copy, made to save a download.
// Two things were wrong with how the game kept them, and together they were the
// folder players found grown to 20-30 GB (Service Worker/CacheStorage in the
// desktop app's data, the site's storage in a browser):
//
//   * Every world file's address carries ?v=<token>, and the token names the
//     game, its last save and its scenario's last save. So each sitting of each
//     game stored the whole world again under a new address (the regions
//     archive is 101 MB; with the countries archive and the regions GeoJSON
//     about 215 MB a time) and nothing deleted the copies before it. One month
//     of light play measured 5.6 GB: 26 identical copies of the one archive.
//   * In the desktop app the download being saved is a read of this machine's
//     own disk through localhost. The copy saved nothing at all.
//
// So nothing served by this machine's own server is kept, and what is kept
// elsewhere (the website) is swept when the token moves on.
export const isLoopbackHost = (hostname) =>
  /^(localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i.test(String(hostname ?? "").trim());

const servedFromThisMachine = (() => {
  try {
    return isLoopbackHost(new URL(origin).hostname);
  } catch {
    return false;
  }
})();

// Whether a persisted entry is a copy nothing will read again.
export const isStalePersistedCopy = (
  entryUrl,
  { token = runtimeAssetToken, local = servedFromThisMachine } = {},
) => {
  let url;
  try {
    url = new URL(String(entryUrl ?? ""), origin || "https://open-historia.local");
  } catch {
    return false;
  }
  // Payloads computed here (writeRuntimeJson) are keyed by their own version.
  if (url.pathname.startsWith("/__runtime-cache/")) return false;
  if (local) return true;
  // Until the library has answered there is no token to compare with.
  if (!token) return false;
  const version = url.searchParams.get("v");
  if (version === null) return url.pathname.startsWith("/api/runtime/");
  return version !== token;
};

// Delete those copies. Best-effort, as the cache's writes are; resolves to how
// many entries went.
export const sweepPersistedCopies = async (options) => {
  if (typeof caches === "undefined") return 0;
  let removed = 0;
  try {
    const cache = await caches.open(PRELOAD_CACHE_NAME);
    for (const request of await cache.keys()) {
      // Decided entry by entry, at the moment of deleting: the token may have
      // moved again while the list was being walked.
      if (!isStalePersistedCopy(request?.url, options)) continue;
      if (await cache.delete(request)) removed += 1;
    }
  } catch {
    // A cache that cannot be opened or listed keeps its entries until the next sweep.
  }
  return removed;
};
let persistedCopiesSwept = false;

export const setRuntimeAssetEndpoints = ({ token = "" } = {}) => {
  const nextToken = String(token ?? "").trim();
  const tokenMoved = nextToken !== runtimeAssetToken;

  // Every JSON_URL carries ?v=<token>, and the value caches are keyed by that
  // full URL with no eviction, no cap and no TTL anywhere. When the token changes
  // — a library mutation: creating/selecting/saving a scenario or game, or an
  // asset upload — the previous generation's entries become unreachable BY
  // CONSTRUCTION (nothing can rebuild those URL strings) yet stay strongly
  // referenced from module scope forever. On a scenario whose regions.geojson is
  // ~55 MB that strands ~190 MB of parsed GeoJSON per switch, which is the
  // unbounded growth that eventually OOMs the tab.
  //
  // Sweep BEFORE the URLs are rebuilt below — the old strings are the only
  // handles to those entries.
  if (nextToken !== runtimeAssetToken) {
    for (const url of Object.values(JSON_URLS)) {
      if (!url) continue;
      jsonValueCache.delete(url);
      jsonRequestCache.delete(url);
      // Must rotate with the URLs: a stale entry would claim the NEXT
      // generation's geometry had already resolved.
      jsonLoadedUrls.delete(url);
      jsonByteLengths.delete(url);
      // The workers' staged copy (website) belongs to the old generation too.
      releaseWorkerFetchableUrl(url);
    }

    // PMTILES_ARCHIVES rotate too — buildAbsoluteUrl runs the path through
    // withRuntimeToken, so these URLs also carry ?v=<token>. Left unswept they
    // stranded the warmed archive buffers (regions ~101 MB + countries ~60 MB +
    // cities ~1.5 MB) once per token generation, unreachable and permanent.
    //
    // It is also a correctness fix: /api/runtime/pmtiles/:key resolves to the
    // ACTIVE scenario's override when it has one, so the same path can serve
    // different bytes after a switch. A header/directory cached against the old
    // archive would then be applied to the new one's bytes — offsets landing in
    // the wrong place, which surfaces as decompression errors or silently
    // garbled geometry rather than a clean failure.
    for (const url of Object.values(PMTILES_ARCHIVES)) {
      if (!url) continue;
      binaryValueCache.delete(url);
      binaryRequestCache.delete(url);
      pmtilesArchives.delete(url);
      // Protocol keys its registry by source.getKey(), which is the URL.
      // Guarded: `tiles` is internal to the pmtiles package.
      pmtilesProtocol?.tiles?.delete?.(url);
      // Header entry; directory entries age out of the LRU on their own.
      pmtilesCache?.cache?.delete?.(url);
    }
    // Keyed by asset key ("world", "events", ...) rather than by URL, so these
    // entries do not rotate with the token — meaning they would otherwise serve
    // the PREVIOUS game's state after a switch. Clearing is a correctness fix as
    // much as a memory one.
    runtimeJsonValueCache.clear();
    runtimeJsonRequestCache.clear();
  }

  runtimeAssetToken = nextToken;
  // The copies on disk rotate with the token as the ones in memory do above:
  // the old addresses cannot be rebuilt, so nothing would ever read or replace
  // them. Also once per page load, which is what clears an install that grew
  // before this sweep existed.
  if (tokenMoved || !persistedCopiesSwept) {
    persistedCopiesSwept = true;
    void sweepPersistedCopies().catch(() => {});
  }

  JSON_URLS.advisor = withRuntimeToken("/api/runtime/json/advisor");
  JSON_URLS.actions = withRuntimeToken("/api/runtime/json/actions");
  JSON_URLS.chat = withRuntimeToken("/api/runtime/json/chat");
  JSON_URLS.colors = withRuntimeToken("/api/runtime/json/colors");
  JSON_URLS.flags = withRuntimeToken("/api/runtime/json/flags");
  JSON_URLS.tags = withRuntimeToken("/api/runtime/json/tags");
  JSON_URLS.stats = withRuntimeToken("/api/runtime/json/stats");
  JSON_URLS.events = withRuntimeToken("/api/runtime/json/events");
  JSON_URLS.game = withRuntimeToken("/api/runtime/json/game");
  JSON_URLS.prompts = withRuntimeToken("/api/runtime/json/prompts");
  JSON_URLS.snapshotsIndex = withRuntimeToken("/api/runtime/json/snapshotsIndex");
  JSON_URLS.regionsGeojson = withRuntimeToken("/api/runtime/json/regionsGeojson");
  JSON_URLS.citiesGeojson = withRuntimeToken("/api/runtime/json/citiesGeojson");
  JSON_URLS.backgroundData = withRuntimeToken("/api/runtime/json/backgroundData");
  JSON_URLS.ownBasemapsData = withRuntimeToken("/api/runtime/json/ownBasemapsData");
  JSON_URLS.world = withRuntimeToken("/api/runtime/json/world");
  JSON_URLS.intercepts = withRuntimeToken("/api/runtime/json/intercepts");
  JSON_URLS.shared = withRuntimeToken("/api/runtime/json/shared");
  JSON_URLS.achievements = withRuntimeToken("/api/runtime/json/achievements");

  PMTILES_ARCHIVES.cities = buildAbsoluteUrl("/api/runtime/pmtiles/cities");
  PMTILES_ARCHIVES.countries = buildAbsoluteUrl("/api/runtime/pmtiles/countries");
  PMTILES_ARCHIVES.regions = buildAbsoluteUrl("/api/runtime/pmtiles/regions");

  PMTILES_PROTOCOL_URLS.cities = `pmtiles://${PMTILES_ARCHIVES.cities}`;
  PMTILES_PROTOCOL_URLS.countries = `pmtiles://${PMTILES_ARCHIVES.countries}`;
  PMTILES_PROTOCOL_URLS.regions = `pmtiles://${PMTILES_ARCHIVES.regions}`;
};

export const setCountryNameResolver = (resolver) => {
  countryNameResolver = typeof resolver === "function" ? resolver : (name) => name;
};

export const resolveCountryDisplayName = (name, code) => countryNameResolver(name, code);

setRuntimeAssetEndpoints();

const PERF_WARN_MS = 50;

// Performance telemetry stays active, but routine console noise is opt-in.
// Temporary diagnostics can be re-enabled at runtime with:
//   window.__OH_PERF_VERBOSE__ = true
const isPerfConsoleVerbose = () =>
  typeof window !== "undefined" && window.__OH_PERF_VERBOSE__ === true;

const perfNow = () => (typeof performance !== "undefined" && performance?.now ? performance.now() : Date.now());
const runtimeAssetLabel = (url = "") => {
  const raw = String(url || "");
  const match = /\/api\/runtime\/json\/([^?]+)/.exec(raw);
  return match?.[1] || raw.split("/").pop()?.split("?")[0] || "json";
};

export const reportPerfOperation = (
  operation,
  elapsed,
  { extra = "", warnAt = PERF_WARN_MS } = {},
) => {
  const numeric = Number(elapsed);
  if (!Number.isFinite(numeric)) return numeric;
  if (numeric >= warnAt && isPerfConsoleVerbose()) {
    console.warn(
      `[OH PERF] ${operation} took ${numeric.toFixed(1)}ms${extra ? ` · ${extra}` : ""}`,
    );
  }
  return numeric;
};

const warnSlowJson = (operation, url, startedAt, extra = "") =>
  reportPerfOperation(
    `${operation} ${runtimeAssetLabel(url)}`,
    perfNow() - startedAt,
    { extra },
  );

const cloneJson = (value) => {
  if (value == null) return value;
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value));
};

const cloneJsonFor = (url, value) => {
  const startedAt = perfNow();
  const cloned = cloneJson(value);
  warnSlowJson("clone", url, startedAt);
  return cloned;
};

const getPersistentCache = async () => {
  if (typeof caches === "undefined") return null;

  try {
    return await caches.open(PRELOAD_CACHE_NAME);
  } catch {
    return null;
  }
};

const readPersistedResponse = async (url) => {
  const cache = await getPersistentCache();
  if (!cache) return null;

  try {
    return await cache.match(url);
  } catch {
    return null;
  }
};

const persistResponse = async (url, response) => {
  const cache = await getPersistentCache();
  if (!cache) return;

  try {
    await cache.put(url, response);
  } catch {
    // Ignore quota and cache write failures. Startup must stay non-blocking.
  }
};

const buildRuntimeCacheUrl = (key) =>
  `${origin || "https://open-historia.local"}/__runtime-cache/${encodeURIComponent(key)}.json`;

const fetchWithPersistence = async (
  url,
  { bypassPersistentCache = false, signal } = {},
) => {
  // No second copy of a file this machine's own server reads off this disk.
  const persistent = !bypassPersistentCache && !servedFromThisMachine;
  if (persistent) {
    const cached = await readPersistedResponse(url);
    if (cached) {
      // Updates replace assets on disk; a cached copy must not outlive them.
      // Cheap freshness check: byte size against the server's copy. This is
      // acceptable for token-versioned static/heavy assets, but NOT for mutable
      // runtime JSON (which bypasses this path entirely).
      try {
        const head = await fetch(url, { method: "HEAD", signal });
        const serverLength = head.ok ? head.headers.get("content-length") : null;
        const cachedLength = cached.headers.get("content-length");
        if (!serverLength || !cachedLength || serverLength === cachedLength) {
          return { response: cached, fromCache: true };
        }
        // Sizes differ: fall through and refetch the fresh copy.
      } catch {
        return { response: cached, fromCache: true };
      }
    }
  }

  const response = await fetch(url, {
    // The Android app has no Cache Storage (an http origin is not a secure
    // context) and its archives come from inside the APK: nothing to keep a
    // second copy of in the WebView's HTTP cache.
    cache: bypassPersistentCache || import.meta.env.VITE_OH_NATIVE ? "no-store" : "force-cache",
    signal,
  });
  if (!response.ok) {
    // The status rides on the error: a 404 is a document that does not exist
    // yet, which some readers take as empty, where anything else is a failure.
    const error = new Error(`Failed to load ${url}: HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }

  if (persistent) {
    persistResponse(url, response.clone());
  }
  return { response, fromCache: false };
};

class MemorySource {
  constructor(url, buffer) {
    this.url = url;
    this.bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  }

  getKey() {
    return this.url;
  }

  async getBytes(offset, length) {
    const end = Math.min(this.bytes.byteLength, offset + length);
    return {
      data: this.bytes.slice(offset, end).buffer,
    };
  }
}

// The Android app and the website never range-read an archive (READ_ARCHIVES_WHOLE,
// above). Their reads wait for the one whole-file load the warm makes and slice that.
const loadWholeArchive = async (url) => {
  await warmPmtilesArchive(url);
  const buffer = binaryValueCache.get(url);
  // Swept by a runtime-token change (a game switch) mid-read: fail the read
  // rather than hand pmtiles an empty archive.
  if (!buffer) throw new Error(`${url} was released while it was being read.`);
  return buffer;
};

const createPmtilesArchive = (url) => {
  const source = binaryValueCache.has(url)
    ? new MemorySource(url, binaryValueCache.get(url))
    : READ_ARCHIVES_WHOLE
      ? new WholeFileSource(url, loadWholeArchive)
      : url;

  return new PMTiles(source, pmtilesCache);
};

export const registerPmtilesArchive = (url) => {
  const archive = createPmtilesArchive(url);
  pmtilesArchives.set(url, archive);
  pmtilesProtocol.add(archive);
  return archive;
};

// ---------------------------------------------------------------------------
// Basemap protocol: ESRI serves a "Map Data Not Yet Available" JPEG (HTTP 200)
// wherever a zoom level has no coverage — most of the world past ~level 9 on
// World_Terrain_Base. Every placeholder is the same static image, so it can be
// recognised by byte comparison and replaced with an upscaled crop of the
// nearest ancestor tile that has real data: the highest resolution available,
// with no banner.

// Levels 0-9 have global coverage; placeholders only appear above that.
const PLACEHOLDER_MIN_ZOOM = 9;
const placeholderRefByService = new Map();

// A tile that fails on a busy connection is asked for twice more before it is
// given up on: MapLibre does not ask again for a failed tile until it leaves
// the view, and until then the gap shows the colour under the map.
const TILE_RETRIES = 2;
const fetchBasemapTileBytes = async (service, z, y, x, signal) => {
  const url = buildTileUrl(esriServiceTemplate(service), { x, y, z });
  for (let attempt = 0; ; attempt += 1) {
    let response = null;
    try {
      response = await fetch(url, { cache: "force-cache", signal });
    } catch (error) {
      if (signal?.aborted || attempt >= TILE_RETRIES) throw error;
    }
    if (response?.ok) return response.arrayBuffer();
    // A 4xx (other than rate limiting) will not change on asking again.
    const retryable = !response || response.status >= 500 || response.status === 429;
    if (response && (!retryable || attempt >= TILE_RETRIES)) {
      throw new Error(`Failed to load basemap tile ${z}/${y}/${x}: HTTP ${response.status}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  }
};

const bytesEqual = (a, b) => {
  if (a.byteLength !== b.byteLength) return false;
  const ua = a instanceof Uint8Array ? a : new Uint8Array(a);
  const ub = b instanceof Uint8Array ? b : new Uint8Array(b);
  for (let i = 0; i < ua.length; i += 1) {
    if (ua[i] !== ub[i]) return false;
  }
  return true;
};

// Learn the placeholder's bytes from two level-13 tiles that cannot have real
// detail (Arctic ocean, remote South Pacific). Only trust the reference when
// both agree — if ESRI ever changes coverage there, detection simply turns
// itself off and deep-zoom behaves like before.
const loadPlaceholderRef = (service) => {
  if (!placeholderRefByService.has(service)) {
    placeholderRefByService.set(service, (async () => {
      try {
        const [a, b] = await Promise.all([
          fetchBasemapTileBytes(service, 13, 0, 0),
          fetchBasemapTileBytes(service, 13, 5091, 1365),
        ]);
        return bytesEqual(a, b) ? new Uint8Array(a) : null;
      } catch {
        return null;
      }
    })());
  }
  return placeholderRefByService.get(service);
};

const synthesizeFromAncestor = async (service, z, y, x, placeholderRef, signal) => {
  for (let pz = z - 1; pz >= 0; pz -= 1) {
    const shift = z - pz;
    const px = x >> shift;
    const py = y >> shift;
    let parentBytes;
    try {
      parentBytes = await fetchBasemapTileBytes(service, pz, py, px, signal);
    } catch {
      continue;
    }
    if (pz > PLACEHOLDER_MIN_ZOOM && bytesEqual(parentBytes, placeholderRef)) continue;

    const scale = 2 ** shift;
    const bitmap = await createImageBitmap(new Blob([parentBytes]));
    const canvas = typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(256, 256)
      : Object.assign(document.createElement("canvas"), { width: 256, height: 256 });
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const srcSize = bitmap.width / scale;
    ctx.drawImage(
      bitmap,
      (x - px * scale) * srcSize,
      (y - py * scale) * srcSize,
      srcSize,
      srcSize,
      0,
      0,
      256,
      256,
    );
    bitmap.close?.();
    const blob = canvas.convertToBlob
      ? await canvas.convertToBlob({ type: "image/png" })
      : await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob.arrayBuffer();
  }
  return null;
};

// MapLibre's "ohbase" protocol (registered by Map/mapLibreSetup.js).
export const basemapTileLoader = async (params, abortController) => {
  const match = /^ohbase:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(params.url);
  if (!match) throw new Error(`Bad basemap tile URL: ${params.url}`);
  const service = basemapById(match[1]).service;
  const z = Number(match[2]);
  const y = Number(match[3]);
  const x = Number(match[4]);
  const signal = abortController?.signal;

  const data = await fetchBasemapTileBytes(service, z, y, x, signal);
  if (z <= PLACEHOLDER_MIN_ZOOM) return { data };

  const ref = await loadPlaceholderRef(service);
  if (!ref || !bytesEqual(data, ref)) return { data };

  try {
    const synthesized = await synthesizeFromAncestor(service, z, y, x, ref, signal);
    if (synthesized) return { data: synthesized };
  } catch {
    // Fall through: the placeholder beats a missing tile.
  }
  return { data };
};

export const readJson = async (url, { cache, defaultValue, force = false, signal, clone = true } = {}) => {
  // Snapshot the decision NOW, never inside the request closure — see
  // isNoStoreJsonUrl for why an post-await evaluation strands an entry.
  const store = cache === undefined ? !isNoStoreJsonUrl(url) : cache !== false;
  // Never let a stale entry outlive the opt-out: without this, an entry pinned
  // before the URL joined the no-store set would keep being served forever by
  // the unforced read below (and stay pinned, defeating the point).
  if (!store) jsonValueCache.delete(url);

  if (!force && jsonValueCache.has(url)) {
    const cached = jsonValueCache.get(url);
    return clone ? cloneJsonFor(url, cached) : cached;
  }

  // Even with force: true, batch concurrent requests to the same URL so
  // multiple independent 5s pollers (Nations, Cities, background, units)
  // don't each fire their own network fetch. The shared request carries no
  // default: each caller falls back to its OWN below, so one that asked for
  // none is never handed another caller's empty default for a failed read.
  if (signal?.aborted) {
    if (defaultValue !== undefined) return clone ? cloneJsonFor(url, defaultValue) : defaultValue;
    throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  }

  let request = jsonRequestCache.get(url);
  if (!request) {
    // Keep the shared network request independent of any single caller's
    // AbortSignal so one unmounting component never aborts another caller's read.
    request = startJsonRequest(url, { store });
    jsonRequestCache.set(url, request);
  }

  let value;
  try {
    if (signal) {
      value = await new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener("abort", onAbort, { once: true });
        request.then(
          (result) => { signal.removeEventListener("abort", onAbort); resolve(result); },
          (err) => { signal.removeEventListener("abort", onAbort); reject(err); },
        );
      });
    } else {
      value = await request;
    }
    if (store && !jsonValueCache.has(url) && !isNoStoreJsonUrl(url)) {
      jsonValueCache.set(url, value);
    }
  } catch (error) {
    if (defaultValue !== undefined) {
      // Serve the fallback but do NOT cache it — a transient failure must not
      // pin the default for the rest of the session; the next read retries.
      return clone ? cloneJsonFor(url, defaultValue) : defaultValue;
    }
    throw error;
  }
  return clone ? cloneJsonFor(url, value) : value;
};

const startJsonRequest = (url, { store }) => {
  const runtime=isMutableRuntimeJsonUrl(url);
  let request;
  request=(async () => {
    const fetchStartedAt = perfNow();
    const { response } = await fetchWithPersistence(url, {
      bypassPersistentCache: isMutableRuntimeJsonUrl(url),
    });
    const fetchElapsed = perfNow() - fetchStartedAt;
    if (fetchElapsed >= PERF_WARN_MS) {
      reportPerfOperation(`fetch wait ${runtimeAssetLabel(url)}`, fetchElapsed);
    }

    const bodyStartedAt = perfNow();
    const text = await response.text();
    const bodyElapsed = perfNow() - bodyStartedAt;
    if (bodyElapsed >= PERF_WARN_MS) {
      reportPerfOperation(
        `body read ${runtimeAssetLabel(url)}`,
        bodyElapsed,
        { extra: `${Math.round(text.length / 1024)} KiB` },
      );
    }

    const parseStartedAt = perfNow();
    const data = text ? JSON.parse(text) : null;
    warnSlowJson("JSON.parse", url, parseStartedAt, `${Math.round(text.length / 1024)} KiB`);
    // Recorded only once the document has parsed: a failed read must leave
    // this false so loadRegionCatalog retries instead of pinning a stock-only
    // catalog. "Did we get a value?" is not a usable substitute — a caller
    // carrying a defaultValue gets that default on failure.
    // A canonical write may have primed this URL while its old GET was
    // awaiting the body. That response must not overwrite the new generation.
    if (runtime && jsonRequestCache.get(url)!==request) {
      if (jsonValueCache.has(url)) return jsonValueCache.get(url);
      throw new Error("Runtime document changed during read.");
    }
    jsonLoadedUrls.add(url);
    jsonByteLengths.set(url, text.length);
    if (store) jsonValueCache.set(url, data);
    return data;
  })()
  .finally(() => {
    if (jsonRequestCache.get(url)===request) jsonRequestCache.delete(url);
  });
  return request;
};

// Did the document come back, or is this a defaultValue served after a failed read?
export const jsonReadSucceeded = (url) => jsonLoadedUrls.has(url);

// clone: false is safe because the payload is discarded here, and size reads
// the recorded wire text. A primed or defaulted URL has none and reports 0.
export const warmJson = async (url, options = {}) => {
  await readJson(url, { ...options, clone: false });
  return {
    kind: "json",
    size: jsonByteLengths.get(url) ?? 0,
    url,
  };
};

export const primeJson = (url, data, { cache, clone = true } = {}) => {
  const store = cache === undefined ? !isNoStoreJsonUrl(url) : cache !== false;
  jsonLoadedUrls.add(url);
  // The primed value came with no wire text, so drop the stale length.
  jsonByteLengths.delete(url);
  jsonRequestCache.delete(url);
  if (!store) {
    // DELETE rather than merely skip: leaving an older entry behind would let
    // the unforced read path serve the pre-write document for the rest of the
    // session (stale region names) AND keep the copy pinned.
    jsonValueCache.delete(url);
    return data;
  }
  // Mutable runtime PUT responses are fresh objects already owned by this asset
  // store. Cloning a giant world twice merely to cache it caused invisible stalls.
  const snapshot = clone ? cloneJson(data) : data;
  jsonValueCache.set(url, snapshot);
  return clone ? cloneJson(snapshot) : snapshot;
};

// Publish a set of already-persisted JSON assets into the client caches as ONE
// visible generation. This is the client half of the whole-turn commit seam:
// every cache is primed and every derived memo invalidated BEFORE any consumer
// event fires, so a listener reacting to world/game/colors cannot observe the
// other turn assets from the previous generation.
export const publishJsonWriteBatch = (entries, { emitEvents = true } = {}) => {
  const list = Array.isArray(entries)
    ? entries.filter((entry) => entry?.url)
    : [];

  for (const entry of list) {
    primeJson(entry.url, entry.value, {
      clone: entry.cacheClone ?? entry.url !== JSON_URLS.world,
    });
  }
  for (const entry of list) {
    invalidateDerivedCachesForWrite(entry.url, { emitEvents: false });
  }

  if (emitEvents && typeof window !== "undefined") {
    const urls = new Set(list.map((entry) => entry.url));
    if (urls.has(JSON_URLS.colors)) window.dispatchEvent(new CustomEvent("oh:colors-updated"));
    if (urls.has(JSON_URLS.flags)) window.dispatchEvent(new CustomEvent("oh:flags-updated"));

    for (const entry of list) {
      const { url, value, normalized = false } = entry;
      if (url === JSON_URLS.world) {
        window.dispatchEvent(new CustomEvent("oh:world-updated", { detail: { world: value } }));
      }
      if (url === JSON_URLS.game) {
        window.dispatchEvent(new CustomEvent("oh:game-updated", { detail: { game: value } }));
      }
      if (isMutableRuntimeJsonUrl(url)) {
        window.dispatchEvent(new CustomEvent("oh:runtime-json-updated", {
          detail: { key: runtimeAssetLabel(url), url, value, normalized: Boolean(normalized) },
        }));
      }
    }
  }

  return list.map((entry) => entry.value);
};

export const writeJson = async (
  url,
  data,
  {
    pretty = false,
    cloneResult = true,
    emitEvents = true,
    emitDerivedEvents = emitEvents,
    // Immutable maintenance payloads (notably the rolling rollback archive) can
    // opt out of an otherwise-useful defensive cache clone. Default behavior is
    // unchanged for every existing caller.
    cacheClone = url !== JSON_URLS.world,
    // false: the store keeps the record exactly as sent, so its echo is not
    // worth reading back. Asks for none (Prefer: return=minimal) and caches what
    // was sent; a store that answers with the record anyway is not parsed.
    echo = true,
    // The caller normalized `data` before writing it (gameState.js
    // writeWorldState). Carried on oh:runtime-json-updated so the runtime store
    // does not normalize the whole document a second time, with the text the
    // saved value was parsed from, so the store can tell a no-op write by
    // comparing texts rather than deep-comparing the whole document.
    normalized = false,
    // Optional server-side fence for a queued single-document World mutation.
    // Keep the request target separate from the canonical cache/event URL.
    expectedGameId,
    expectedActor,
  } = {},
) => {
  if (expectedActor === undefined && expectedGameId !== undefined && (url !== JSON_URLS.world
    || typeof expectedGameId !== "string" || !expectedGameId || expectedGameId !== expectedGameId.trim())) {
    throw new Error("Invalid expected game identity for a World write.");
  }
  if (expectedActor !== undefined && (!expectedActor || typeof expectedActor!=="object" || Array.isArray(expectedActor)
    || typeof expectedGameId!=="string" || !expectedGameId || expectedGameId.trim()!==expectedGameId
    || ![JSON_URLS.actions,JSON_URLS.chat,JSON_URLS.advisor,JSON_URLS.intercepts,JSON_URLS.world].includes(url))) {
    throw new Error("Invalid actor write target.");
  }
  const gameUrl = expectedGameId === undefined ? url
    : `${url}${String(url).includes("?") ? "&" : "?"}expectedGameId=${encodeURIComponent(expectedGameId)}`;
  const requestUrl = expectedActor === undefined ? gameUrl
    : `${gameUrl}&expectedActor=${encodeURIComponent(JSON.stringify(expectedActor))}`;
  const stringifyStartedAt = perfNow();
  const payload = JSON.stringify(data, null, pretty ? 2 : 0);
  warnSlowJson("stringify", url, stringifyStartedAt, `${Math.round(payload.length / 1024)} KiB`);
  const startedAt = Date.now();
  const response = await fetch(controlSessionUrl(requestUrl), {
    body: payload,
    headers: echo ? JSON_HEADERS : { ...JSON_HEADERS, Prefer: "return=minimal" },
    method: "PUT",
  });

  if (!response.ok) {
    // This is THE save path: world.json, game.json, actions, events and chats
    // all persist through here, so a failure here is the campaign not being
    // written to disk. It threw a bare Error into whatever caller happened to
    // be running, several of which only surface it as a toast — which is gone
    // by the time anyone files a report. Logged at BOTH levels for that reason;
    // everything else about this function is detail-only.
    logDebugEvent("save", `FAILED to save ${url} — HTTP ${response.status}`, { bytes: payload.length });
    throw new Error(`Failed to save ${url}: HTTP ${response.status}`);
  }

  // Detailed mode follows the saves that worked, with their size. Growth is the
  // point: a world.json climbing past a megabyte is a real and reported problem
  // (it makes every turn slower), and it is invisible in any single entry —
  // you see it by reading the same line at three points in one session.
  const elapsed = Date.now() - startedAt;
  logDebugEvent("save", `Saved ${url}`, {
    bytes: payload.length,
    ...(elapsed >= 1000 ? { slowMs: elapsed } : {}),
  }, { verbose: true });

  // Cache what the store SAYS IT STORED, not what we sent it. Both stores already
  // return the normalized record from their PUT and it used to be thrown away, so
  // any difference between the two — the store rewriting a legacy record on the
  // way in, say — was pinned out of view for the rest of the session: primeJson
  // pins it in memory, persistResponse pins it in Cache Storage across reloads,
  // and the return value hands it back to the caller. Three copies of the bytes
  // we guessed at, zero of the truth.
  //
  // Falls back to the sent payload when the store answers with no body (or a
  // non-JSON one), which is the older shape of these routes.
  let saved = data;
  let savedPayload = payload;
  if (echo) {
    try {
      const echoedStartedAt = perfNow();
      const echoed = await response.text();
      if (echoed) {
        saved = JSON.parse(echoed);
        savedPayload = echoed;
      }
      warnSlowJson("echo parse", url, echoedStartedAt, echoed ? `${Math.round(echoed.length / 1024)} KiB` : "");
    } catch {
      /* no body, or not JSON — keep what we sent */
    }
  }

  primeJson(url, saved, { clone: cacheClone });
  invalidateDerivedCachesForWrite(url, { emitEvents: emitDerivedEvents });
  if (!isMutableRuntimeJsonUrl(url) && !servedFromThisMachine) {
    persistResponse(
      url,
      new Response(savedPayload, {
        headers: jsonHeadersFor(savedPayload),
        status: 200,
        statusText: "OK",
      }),
    );
  }

  // Local runtime writes are authoritative immediately. Map consumers can update
  // from this in-memory object instead of waiting for another full world.json poll.
  if (emitEvents && typeof window !== "undefined" && url === JSON_URLS.world) {
    window.dispatchEvent(new CustomEvent("oh:world-updated", { detail: { world: saved } }));
  }
  if (emitEvents && typeof window !== "undefined" && url === JSON_URLS.game) {
    window.dispatchEvent(new CustomEvent("oh:game-updated", { detail: { game: saved } }));
  }
  if (emitEvents && typeof window !== "undefined" && isMutableRuntimeJsonUrl(url)) {
    window.dispatchEvent(new CustomEvent("oh:runtime-json-updated", {
      detail: {
        key: runtimeAssetLabel(url),
        url,
        value: saved,
        normalized: Boolean(normalized),
        ...(normalized ? { text: savedPayload } : {}),
      },
    }));
  }

  return cloneResult ? cloneJsonFor(url, saved) : saved;
};

export const readRuntimeJson = async (
  key,
  { clone = false, defaultValue, force = false } = {},
) => {
  if (!force && runtimeJsonValueCache.has(key)) {
    const value = runtimeJsonValueCache.get(key);
    return clone ? cloneJson(value) : value;
  }

  if (!force && runtimeJsonRequestCache.has(key)) {
    const value = await runtimeJsonRequestCache.get(key);
    return clone ? cloneJson(value) : value;
  }

  const request = (async () => {
    const cached = await readPersistedResponse(buildRuntimeCacheUrl(key));
    if (!cached) {
      if (defaultValue !== undefined) {
        const fallback = cloneJson(defaultValue);
        runtimeJsonValueCache.set(key, fallback);
        return fallback;
      }

      throw new Error(`No cached runtime payload for ${key}`);
    }

    const data = await cached.json();
    runtimeJsonValueCache.set(key, data);
    return data;
  })()
    .finally(() => {
      runtimeJsonRequestCache.delete(key);
    });

  runtimeJsonRequestCache.set(key, request);
  const value = await request;
  return clone ? cloneJson(value) : value;
};

export const writeRuntimeJson = async (
  key,
  data,
  { clone = false, pretty = false } = {},
) => {
  const payload = JSON.stringify(data, null, pretty ? 2 : 0);
  runtimeJsonValueCache.set(key, clone ? cloneJson(data) : data);
  runtimeJsonRequestCache.delete(key);

  await persistResponse(
    buildRuntimeCacheUrl(key),
    new Response(payload, {
      headers: jsonHeadersFor(payload),
      status: 200,
      statusText: "OK",
    }),
  );

  return clone ? cloneJson(data) : data;
};

// Drop every persisted runtime payload whose key starts with `prefix`: a cache
// family nothing reads any more. Best-effort like the writes above; resolves to
// how many entries went.
export const deleteRuntimeJsonByPrefix = async (prefix) => {
  const key = String(prefix ?? "");
  if (!key) return 0;
  for (const cachedKey of [...runtimeJsonValueCache.keys()]) {
    if (String(cachedKey).startsWith(key)) runtimeJsonValueCache.delete(cachedKey);
  }
  const cache = await getPersistentCache();
  if (!cache) return 0;
  const marker = buildRuntimeCacheUrl(key).replace(/\.json$/, "");
  let removed = 0;
  try {
    for (const request of await cache.keys()) {
      if (!String(request?.url ?? "").startsWith(marker)) continue;
      if (await cache.delete(request)) removed += 1;
    }
  } catch {
    // A cache that cannot be listed keeps its entries; nothing reads them.
  }
  return removed;
};

export const buildTileUrl = (template, { x, y, z }) =>
  template
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y));

export const warmRemoteResource = async (url, { signal } = {}) => {
  if (remoteValueCache.has(url)) {
    return {
      kind: "remote",
      size: remoteValueCache.get(url),
      url,
    };
  }

  if (remoteRequestCache.has(url)) {
    const size = await remoteRequestCache.get(url);
    return {
      kind: "remote",
      size,
      url,
    };
  }

  const request = fetch(url, { cache: "force-cache", signal })
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`Failed to warm ${url}: HTTP ${response.status}`);
      }

      const blob = await response.blob();
      const size = blob.size || Number(response.headers.get("content-length")) || 0;
      remoteValueCache.set(url, size);
      return size;
    })
    .finally(() => {
      remoteRequestCache.delete(url);
    });

  remoteRequestCache.set(url, request);
  const size = await request;

  return {
    kind: "remote",
    size,
    url,
  };
};

export const warmRemoteResources = async (
  urls,
  { concurrency = 6, signal } = {},
) => {
  const uniqueUrls = [...new Set(urls)];
  const results = new Array(uniqueUrls.length);
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < uniqueUrls.length) {
      if (signal?.aborted) {
        throw signal.reason || new DOMException("Aborted", "AbortError");
      }

      const currentIndex = nextIndex;
      nextIndex += 1;
      const url = uniqueUrls[currentIndex];

      try {
        results[currentIndex] = await warmRemoteResource(url, { signal });
      } catch (error) {
        if (signal?.aborted) {
          throw error;
        }

        console.warn(`Failed to warm remote resource: ${url}`, error);
        results[currentIndex] = {
          kind: "remote",
          size: 0,
          url,
        };
      }
    }
  };

  const workerCount = Math.min(concurrency, uniqueUrls.length || 1);
  await Promise.all(
    Array.from({ length: workerCount }, () => worker()),
  );

  return results;
};

export const getPmtilesArchive = (url) => pmtilesArchives.get(url) || registerPmtilesArchive(url);

export const primePmtilesArchive = (url, buffer) => {
  binaryValueCache.set(url, buffer);
  binaryRequestCache.delete(url);
  return registerPmtilesArchive(url);
};

export const warmPmtilesArchive = async (url, { signal } = {}) => {
  if (binaryValueCache.has(url)) {
    return {
      fromCache: true,
      kind: "pmtiles",
      size: binaryValueCache.get(url).byteLength,
      url,
    };
  }

  if (binaryRequestCache.has(url)) {
    const buffer = await binaryRequestCache.get(url);
    return {
      fromCache: true,
      kind: "pmtiles",
      size: buffer.byteLength,
      url,
    };
  }

  const request = (async () => {
    let buffer = null;
    // The archive is this build's own copy on every build: the desktop's local
    // server, the Android app's APK, the website's own /assets. Nothing is
    // fetched from a third party, so there is no swarm to try first and no
    // manifest to hold the bytes to.
    const { response } = await fetchWithPersistence(url, { signal });
    buffer = await response.arrayBuffer();
    primePmtilesArchive(url, buffer);
    return buffer;
  })().finally(() => {
    binaryRequestCache.delete(url);
  });

  binaryRequestCache.set(url, request);
  const buffer = await request;

  return {
    fromCache: false,
    kind: "pmtiles",
    size: buffer.byteLength,
    url,
  };
};

export const decodeVectorTile = async (data) => {
  if (!vectorTileModulesPromise) {
    vectorTileModulesPromise = Promise.all([
      import("@mapbox/vector-tile"),
      import("pbf"),
    ]).then(([vectorTileModule, pbfModule]) => ({
      Pbf: pbfModule.default,
      VectorTile: vectorTileModule.VectorTile,
    }));
  }

  const { Pbf, VectorTile } = await vectorTileModulesPromise;
  return new VectorTile(new Pbf(data));
};

// Exact id index for the region PMTiles archive currently exposed by the
// runtime. A scenario is allowed to hand close-zoom political rendering and
// hit-testing to that archive only when its stock-like region ids match this
// vocabulary exactly. `loadRegionCatalog` below already treats the z0 region
// tile as the compact catalog index, so this reuses the same authoritative
// source rather than loading world geometry on the UI thread.
export const loadRegionTileIdSet = async () => {
  const cacheKey = PMTILES_ARCHIVES.regions;
  if (regionTileIdSetPromise && regionTileIdSetPromiseKey === cacheKey) {
    return regionTileIdSetPromise;
  }

  regionTileIdSetPromiseKey = cacheKey;
  const promise = (async () => {
    const pmtiles = getPmtilesArchive(PMTILES_ARCHIVES.regions);
    const tileData = await pmtiles.getZxy(0, 0, 0);
    if (!tileData?.data) return new Set();

    const tile = await decodeVectorTile(tileData.data);
    const layer = tile.layers.regions;
    if (!layer) return new Set();

    const ids = new Set();
    for (let index = 0; index < layer.length; index += 1) {
      const props = layer.feature(index).properties;
      const id = props?.GID_1 || props?.gid_1 || props?.HASC_1 || props?.fid;
      if (id != null && String(id)) ids.add(String(id));
    }
    return ids;
  })().catch((error) => {
    if (regionTileIdSetPromise === promise) {
      regionTileIdSetPromise = null;
      regionTileIdSetPromiseKey = "";
    }
    throw error;
  });

  regionTileIdSetPromise = promise;
  return promise;
};

export const getNationColors = async () => {
  const cacheKey = JSON_URLS.colors;

  if (!nationColorsPromise || nationColorsPromiseKey !== cacheKey) {
    nationColorsPromiseKey = cacheKey;
    const promise = readJson(JSON_URLS.colors).catch((error) => {
      console.warn("Failed to load nation colors (will retry):", error);
      // Drop the failed promise so the next call retries instead of serving an
      // empty palette for the rest of the session.
      if (nationColorsPromise === promise) nationColorsPromise = null;
      return {};
    });
    nationColorsPromise = promise;
  }

  return nationColorsPromise;
};

// Author-set country flags: owner code -> PNG data URL, from the scenario's
// flags.json. Memoized exactly like getNationColors — same reasoning, same
// invalidation in invalidateDerivedCachesForWrite. Most scenarios have no
// flags.json at all, in which case this resolves to {} and every caller falls
// back to the code-derived flag as before.
let nationTagsPromise = null;
let nationTagsPromiseKey = "";

// The scenario's STARTING country tags: owner code -> string[], from tags.json.
// Memoized like getNationColors/getNationFlags. Most scenarios have no tags.json,
// which resolves to {} — untagged is the normal case, not an error.
//
// These are only the author's starting position. The AI rewrites tags as the world
// changes and those land in world.countryTags, so anything DISPLAYING or PROMPTING
// tags must merge the two (see resolveCountryTags) rather than read this alone.
export const getNationTags = async () => {
  const cacheKey = JSON_URLS.tags;

  if (!nationTagsPromise || nationTagsPromiseKey !== cacheKey) {
    nationTagsPromiseKey = cacheKey;
    const promise = readJson(JSON_URLS.tags, { defaultValue: {} }).catch((error) => {
      console.warn("Failed to load nation tags (will retry):", error);
      if (nationTagsPromise === promise) nationTagsPromise = null;
      return {};
    });
    nationTagsPromise = promise;
  }

  return nationTagsPromise;
};

// The game's flags as they may be drawn (runtime/flagDoor.js drawableFlags):
// this is how every panel and the map get them, so none of them holds a flag
// as a save, a scenario file or another player wrote it. An SVG flag arrives
// cleaned again, and one that must not be drawn (an SVG the cleaner refuses,
// an address that is not a built-in flag's) is not in the map at all.
export const getNationFlags = async ({ force = false } = {}) => {
  const cacheKey = JSON_URLS.flags;

  if (force || !nationFlagsPromise || nationFlagsPromiseKey !== cacheKey) {
    nationFlagsPromiseKey = cacheKey;
    const promise = readJson(JSON_URLS.flags, { defaultValue: {}, force }).then(drawableFlags).catch((error) => {
      console.warn("Failed to load nation flags (will retry):", error);
      if (nationFlagsPromise === promise) nationFlagsPromise = null;
      return drawableFlags({});
    });
    nationFlagsPromise = promise;
  }

  return nationFlagsPromise;
};

export const loadCountryNames = async ({ force = false } = {}) => {
  const cacheKey = PMTILES_ARCHIVES.countries;

  if (!force && countryNamesPromise && countryNamesPromiseKey === cacheKey) {
    return countryNamesPromise;
  }

  countryNamesPromiseKey = cacheKey;
  const promise = (async () => {
    try {
      // The STOCK world's countries, from the tile archive — one of two sources,
      // and the optional one. This used to return an empty catalog the moment the
      // archive could not be read, before the world's own polities below had been
      // looked at: a hand-drawn map, whose every country lives in polityOverrides,
      // lost all of them to a missing tile file, and with them the country pickers,
      // the map labels and every name a chat participant or a report holder is
      // resolved against. (The same gap loadRegionCatalog had.) The archive is
      // tried; the world's declared polities are always merged.
      let layer = null;
      try {
        const pmtiles = getPmtilesArchive(PMTILES_ARCHIVES.countries);
        const tileData = await pmtiles.getZxy(0, 0, 0);
        const tile = tileData?.data ? await decodeVectorTile(tileData.data) : null;
        layer = tile?.layers?.countries ?? null;
      } catch (error) {
        console.warn("The stock country tiles could not be read; the catalog carries this world's own polities only.", error);
      }

      const seen = new Map();
      for (let index = 0; index < (layer ? layer.length : 0); index += 1) {
        const props = layer.feature(index).properties;
        const code = props?.GID_0 || props?.gid_0 || props?.ISO_A3 || props?.iso_a3 || "";
        const name = resolveCountryDisplayName(
          props?.Country || props?.NAME || props?.name || props?.COUNTRY,
          code,
        );
        if (name && !seen.has(name)) {
          seen.set(name, code);
        }
      }

      const countries = Array.from(seen.entries())
        .map(([name, code]) => ({ code, name }))
        .sort((left, right) => left.name.localeCompare(right.name));

      try {
        const world = await readJson(JSON_URLS.world, { defaultValue: {} });

        // Stock PMTiles and runtime polityOverrides can describe the SAME actor
        // with different identifiers (RUS / "Russia" / "Russian Federation").
        // Merged through the save-aware identity resolvers, one entry per polity
        // (see countryList.js for the folding rule).
        return mergeStockAndDeclaredPolities(countries, world, {
          resolvePolityIdentity,
          resolveStockCountryCode,
        });
      } catch {
        return countries;
      }
    } catch (error) {
      console.error("Failed to load country names (will retry):", error);
      // Do not cache the failure — an empty name list would otherwise degrade
      // labels/pickers for the whole session even after the cause is fixed.
      if (countryNamesPromise === promise) countryNamesPromise = null;
      return [];
    }
  })();
  countryNamesPromise = promise;

  return promise;
};

// The map already pays the unavoidable parse cost of regions.geojson once.
// Project a tiny metadata-only catalog while that geometry is in memory so
// country panels/AI/cheats never reparse it just to learn province names.
// A regions file's features as the catalog's raw rows (the primers below).
// Its properties are read as the map's checksum reads them (server/regionFacts.js regionFactsOf), so a guest whose
// copy the checksum passed reads the same owners, seas and borders as its host.
const customRegionRawEntries = (geojson) => {
  const rawEntries = [];
  for (const feature of geojson?.features ?? []) {
    const facts = regionFactsOf(feature);
    if (!facts) continue;
    const { claimants, ...rest } = facts;
    rawEntries.push({ ...rest, bounds: geometryBounds(feature?.geometry), claimants });
  }
  return rawEntries;
};

// Raw rows as the compact catalog keeps them.
const compactCustomRegionEntries = (rawEntries) => {
  const entries = [];
  for (const raw of rawEntries ?? []) {
    const id = raw?.id != null ? String(raw.id) : "";
    if (!id) continue;
    const name = resolveRegionName(id, raw?.name);
    const lng = Number(raw?.lng);
    const lat = Number(raw?.lat);
    entries.push({
      // A drawn region's baked owner is its `owner` (see primeCustomRegionCatalog
      // below, which reads the geojson itself and has always done this). The map
      // worker's records carry it as `owner` beside an empty `country`, so without
      // this every drawn region primed by the map lost its base owner — and with it
      // who holds what, wherever this catalog is read.
      country: raw?.country ? String(raw.country) : raw?.owner ? String(raw.owner) : "",
      // Used for title changes against a sparse World. Unlike "country" this
      // is the rendered map's political seed owner, not its base geography.
      // Preserve explicit "" as unowned rather than claiming its geographic
      // country; legacy catalog entries with only country still work.
      bakedOwner: raw?.owner == null ? String(raw?.country ?? "") : String(raw.owner),
      countryCode: raw?.countryCode ? String(raw.countryCode) : "",
      id,
      name: name || id,
      lng: Number.isFinite(lng) ? lng : null,
      lat: Number.isFinite(lat) ? lat : null,
      tags: Array.isArray(raw?.tags) ? raw.tags.map((value) => String(value)) : [],
      type: raw?.type ? String(raw.type) : "",
      // Its Workshop region type (runtime/regionTypes.js): the AI's placement
      // rules name the regions of a type the scenario gives rules to.
      ...(raw?.typeId ? { typeId: String(raw.typeId) } : {}),
      adjacencies: Array.isArray(raw?.adjacencies)
        ? raw.adjacencies.map((value) => String(value)).filter(Boolean)
        : [],
      ...(isBox(raw?.bounds) ? { bounds: raw.bounds } : {}),
      // The map file's own claimants: what the world is read with when it has
      // no row for the region (runtime/mapClaims.js).
      ...(Array.isArray(raw?.claimants) && raw.claimants.length
        ? { claimants: raw.claimants.map((value) => String(value ?? "").trim()).filter(Boolean) }
        : {}),
    });
  }
  return entries;
};

export const primeCustomRegionCatalogEntries = (
  rawEntries,
  {
    url = JSON_URLS.regionsGeojson,
    invalidateCatalog = true,
  } = {},
) => {
  const startedAt = perfNow();
  const entries = compactCustomRegionEntries(rawEntries);
  primedCustomRegionCatalog = entries;
  primedCustomRegionCatalogKey = String(url || "");
  if (invalidateCatalog) {
    regionCatalogPromise = null;
    regionCatalogPromiseKey = "";
  }
  // The map's worker primes this well after the panels have mounted. A panel
  // that frames things with it (the event cards' links, time.jsx) listens for
  // this and derives again, instead of keeping what it made without it.
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    try {
      window.dispatchEvent(new CustomEvent("oh:region-catalog-primed"));
    } catch { /* a listener's failure is not the catalog's */ }
  }
  reportPerfOperation(
    "prime compact custom region catalog",
    perfNow() - startedAt,
    { extra: `${entries.length} regions`, warnAt: 25 },
  );
  return entries;
};

// A drawn region's bounding box, taken while its geometry is in memory anyway.
// The stock outline tables are keyed by GADM id and know nothing of a drawn
// map, so this is the only frame the event camera and an event card's links can
// fly to there. A box wider than half the world has crossed the antimeridian
// (Chukotka): it is measured again with the western longitudes wrapped east, so
// `east` may exceed 180, which is what MapLibre's fitBounds expects.
const geometryBounds = (geometry) => {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const longitudes = [];
  const visit = (coordinates) => {
    if (!Array.isArray(coordinates)) return;
    if (typeof coordinates[0] === "number") {
      const [lng, lat] = coordinates;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      longitudes.push(lng);
      if (lng < west) west = lng;
      if (lng > east) east = lng;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
      return;
    }
    for (const part of coordinates) visit(part);
  };
  visit(geometry?.coordinates);
  if (!longitudes.length) return null;
  if (east - west > 180) {
    let wrappedWest = Infinity;
    let wrappedEast = -Infinity;
    for (const lng of longitudes) {
      const wrapped = lng < 0 ? lng + 360 : lng;
      if (wrapped < wrappedWest) wrappedWest = wrapped;
      if (wrapped > wrappedEast) wrappedEast = wrapped;
    }
    return [[wrappedWest, south], [wrappedEast, north]];
  }
  return [[west, south], [east, north]];
};

const isBox = (value) => Array.isArray(value) && value.length === 2
  && [value[0]?.[0], value[0]?.[1], value[1]?.[0], value[1]?.[1]].every(Number.isFinite);

export const primeCustomRegionCatalog = (
  geojson,
  options = {},
) => {
  const rawEntries = customRegionRawEntries(geojson);
  return primeCustomRegionCatalogEntries(rawEntries, options);
};

export const getPrimedScenarioRegionCatalog = ({ url = JSON_URLS.regionsGeojson } = {}) => {
  if (
    primedCustomRegionCatalog
    && primedCustomRegionCatalogKey === String(url || "")
  ) {
    return primedCustomRegionCatalog;
  }
  return null;
};

// While a game opens, its map's border worker is already reading the regions file and hands its
// catalog over (Nations.jsx). A catalog asked for meanwhile waits for that copy: reading the same
// 50 MB on the page as well held the page for over a second, and twice the memory, as the game opened.
const MAP_CATALOG_WAIT_MS = 60_000;
const mapRegionCatalogSoon = (url) => {
  const primed = () => (primedCustomRegionCatalog && primedCustomRegionCatalogKey === String(url || "") ? primedCustomRegionCatalog : null);
  if (primed() || typeof window === "undefined" || !mapIsOpening()) return Promise.resolve(primed());
  return new Promise((resolve) => {
    let timer = 0;
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener("oh:region-catalog-primed", onPrimed);
      window.removeEventListener(MAP_POLITIES_READY_EVENT, finish);
      resolve(primed());
    };
    const onPrimed = () => {
      if (primed()) finish();
    };
    timer = setTimeout(finish, MAP_CATALOG_WAIT_MS);
    window.addEventListener("oh:region-catalog-primed", onPrimed);
    // The map gave up on its borders, or finished without priming: read the file after all.
    window.addEventListener(MAP_POLITIES_READY_EVENT, finish);
  });
};

export const loadScenarioRegionCatalog = async ({ force = false } = {}) => {
  if (
    !force &&
    primedCustomRegionCatalog &&
    primedCustomRegionCatalogKey === JSON_URLS.regionsGeojson
  ) {
    return primedCustomRegionCatalog;
  }
  if (!force) {
    const fromMap = await mapRegionCatalogSoon(JSON_URLS.regionsGeojson);
    if (fromMap) return fromMap;
  }

  // Cold-start compatibility only. In normal gameplay Nations has already loaded
  // and primed this projection before the player can inspect Stats.
  const custom = await readJson(JSON_URLS.regionsGeojson, {
    defaultValue: null,
    force,
    clone: false,
  }).catch(() => null);

  if (!custom || !Array.isArray(custom?.features) || custom.features.length === 0) {
    return [];
  }

  return primeCustomRegionCatalog(custom, {
    url: JSON_URLS.regionsGeojson,
    invalidateCatalog: false,
  });
};

// The region catalog for a map that is not the active game's — a scenario's,
// in the Workshop (gameplay.js generateScenarioPrehistory): the stock regions
// with the map's own over them, read from its regions file. Nothing is primed
// or cached, so the active game's catalog is left as it was.
export const buildRegionCatalogForMap = async (regionsGeojson) => {
  const seen = new Map();
  await readStockRegionEntries(seen);
  mergeCustomRegionEntries(seen, compactCustomRegionEntries(customRegionRawEntries(regionsGeojson)));
  return sortedRegionCatalog(seen);
};

// The restore points as the store lists them, newest first: id, round, dates,
// campaign, size and how many events its turn can be stopped after, never a
// world. It is all the page keeps of them. The archive itself is up to twelve
// whole worlds; the page used to hold every one of them, parsed, and send them
// all again each turn, which on a long game was hundreds of MB. Throws when it
// cannot be read; loadRollbackSnapshotIndex reads that as none.
const readRollbackSnapshotIndex = async () => {
  const data = await readJson(JSON_URLS.snapshotsIndex, { force: true, clone: false });
  return Array.isArray(data?.entries) ? data.entries : [];
};
export const loadRollbackSnapshotIndex = () => readRollbackSnapshotIndex().catch(() => []);

// The restore point read last, for as long as somebody still uses it: the
// reveal and the advisor ask for the same one, and nothing is kept for its sake.
let lastRestorePoint = { url: "", ref: null };

// One restore point by id, or null when the game has none by that id
// (/api/runtime/snapshots/:id). Shared, not a copy: a caller that changes any of
// it copies that part first.
export const loadRollbackSnapshot = async (snapshotId) => {
  const id = String(snapshotId ?? "").trim();
  if (!id) return null;
  const url = withRuntimeToken(`/api/runtime/snapshots/${encodeURIComponent(id)}`);
  const held = lastRestorePoint.url === url ? lastRestorePoint.ref?.deref() : null;
  if (held) return held;
  try {
    const { response } = await fetchWithPersistence(url, { bypassPersistentCache: true });
    const snapshot = await response.json();
    lastRestorePoint = { url, ref: snapshot && typeof snapshot === "object" && typeof WeakRef === "function" ? new WeakRef(snapshot) : null };
    return snapshot;
  } catch (error) {
    if (error?.status === 404) return null;
    throw error;
  }
};

// The restore point a turn started from, found by its dates (fromDate, toDate)
// in the index and read alone, or null. Only one that holds a world counts.
export const loadTurnRestorePoint = async ({ fromDate, toDate } = {}) => {
  const spans = (entry) => entry?.fromDate === fromDate && entry?.toDate === toDate;
  const entry = (await loadRollbackSnapshotIndex()).find(spans);
  const snap = entry?.id ? await loadRollbackSnapshot(entry.id) : null;
  return snap?.state?.world && spans(snap) ? snap : null;
};

// Puts one restore point in front of the game's (`text`: it, already written as
// JSON) and takes out those whose ids are in `drop`: what a turn and an undo
// each do. `expectedGameId`: the campaign they belong to; the store refuses when
// another one is open. Resolves to the index as it now stands.
export const changeRollbackSnapshots = async ({ text = "", drop = [], expectedGameId = "" } = {}) => {
  if (!text && !drop.length) return loadRollbackSnapshotIndex();
  const query = expectedGameId ? `?expectedGameId=${encodeURIComponent(expectedGameId)}` : "";
  const startedAt = Date.now();
  const response = await fetch(controlSessionUrl(`/api/runtime/snapshots${query}`), {
    method: "POST",
    headers: JSON_HEADERS,
    body: `{"drop":${JSON.stringify(drop)}${text ? `,"snapshot":${text}` : ""}}`,
  });
  if (!response.ok) {
    logDebugEvent("save", `FAILED to save the restore points — HTTP ${response.status}`, { bytes: text.length });
    throw new Error(`Failed to save the restore points: HTTP ${response.status}`);
  }
  const elapsed = Date.now() - startedAt;
  logDebugEvent("save", "Saved the restore points", { bytes: text.length, dropped: drop.length, ...(elapsed >= 1000 ? { slowMs: elapsed } : {}) }, { verbose: true });
  const index = await response.json().catch(() => null);
  return Array.isArray(index?.entries) ? index.entries : loadRollbackSnapshotIndex();
};

// The stock world's regions into `seen` (id -> { country, countryCode, id,
// name }), from the tile archive. Shared by the active game's catalog and by a
// catalog built for any map (buildRegionCatalogForMap).
const readStockRegionEntries = async (seen) => {
  // The stock world's regions, from the tile archive — ONE of two sources,
  // and the optional one. This used to return an empty catalog the moment
  // the archive could not be read, before the scenario's own regions below
  // had been looked at: a hand-drawn map with every region named in its
  // geojson lost all of them to a missing tile file, and with them every
  // lookup, every place name the engine reads, and every prompt's region
  // list. The archive is tried; the scenario's geometry is always merged.
  let layer = null;
  try {
    const pmtiles = getPmtilesArchive(PMTILES_ARCHIVES.regions);
    const tileData = await pmtiles.getZxy(0, 0, 0);
    const tile = tileData?.data ? await decodeVectorTile(tileData.data) : null;
    layer = tile?.layers?.regions ?? null;
  } catch (error) {
    console.warn("The stock region tiles could not be read; the catalog carries the scenario's own regions only.", error);
  }

  for (let index = 0; index < (layer ? layer.length : 0); index += 1) {
    const props = layer.feature(index).properties;
    const id = props?.GID_1 || props?.gid_1 || props?.HASC_1 || props?.fid;
    // A few GADM regions carry the literal placeholder "NA" as their name (England
    // among them). Correct the known ones and treat the rest as nameless, so the
    // `!name` skip below drops them instead of teaching the model a region called
    // "NA" that it can never meaningfully transfer.
    const name = resolveRegionName(id, props?.NAME_1 || props?.name_1 || props?.NAME || props?.name);
    const countryCode = props?.GID_0 || props?.gid_0 || "";
    const country = resolveCountryDisplayName(
      props?.COUNTRY || props?.Country || props?.country,
      countryCode,
    );

    if (!id || !name) {
      continue;
    }

    const key = String(id);
    if (!seen.has(key)) {
      seen.set(key, {
        country,
        bakedOwner: country,
        countryCode,
        id: key,
        name: String(name),
      });
    }
  }
};

// A map's own regions over the stock ones: a drawn region is added, a stock one
// takes the map's name and country.
const mergeCustomRegionEntries = (seen, customEntries) => {
  for (const entry of customEntries ?? []) {
    const id = String(entry?.id ?? "");
    if (!id) continue;
    const existing = seen.get(id);
    if (existing) {
      if (entry.name) existing.name = String(entry.name);
      if (entry.country) existing.country = String(entry.country);
      if (Object.hasOwn(entry, "bakedOwner")) existing.bakedOwner = String(entry.bakedOwner);
      if (entry.countryCode) existing.countryCode = String(entry.countryCode);
      existing.custom = true;
      continue;
    }
    seen.set(id, {
      country: entry.country ? String(entry.country) : "",
      bakedOwner: String(entry.bakedOwner ?? entry.country ?? ""),
      countryCode: entry.countryCode ? String(entry.countryCode) : "",
      custom: true,
      id,
      name: entry.name ? String(entry.name) : id,
    });
  }
};

const sortedRegionCatalog = (seen) => Array.from(seen.values()).sort((left, right) => {
  const countrySort = left.country.localeCompare(right.country);
  if (countrySort !== 0) {
    return countrySort;
  }

  return left.name.localeCompare(right.name);
});

export const loadRegionCatalog = async ({ force = false } = {}) => {
  // Keyed on BOTH sources: switching games/scenarios (new runtime token) must
  // refresh the custom-region names merged in below.
  const cacheKey = `${PMTILES_ARCHIVES.regions}|${JSON_URLS.regionsGeojson}`;

  if (!force && regionCatalogPromise && regionCatalogPromiseKey === cacheKey) {
    return regionCatalogPromise;
  }

  regionCatalogPromiseKey = cacheKey;
  const promise = (async () => {
    try {
      const seen = new Map();

      await readStockRegionEntries(seen);

      // Regions the stock tiles don't know — shapes DRAWN in the map editor
      // (reg_* ids) and seed-only regions — get their names from the active
      // scenario's own geometry, so the AI can talk about them by name instead
      // of raw ids.
      let customRegionsResolved = true;
      try {
        let customEntries = null;
        const fromMap = await mapRegionCatalogSoon(JSON_URLS.regionsGeojson);
        if (fromMap) {
          customEntries = fromMap;
        } else {
          // Cold-start fallback only. Once Nations loads the custom map, the
          // compact primer makes this giant geometry read disappear thereafter.
          const custom = await readJson(JSON_URLS.regionsGeojson, {
            defaultValue: null,
            clone: false,
          });
          customRegionsResolved = jsonLoadedUrls.has(JSON_URLS.regionsGeojson);
          customEntries = primeCustomRegionCatalog(custom, {
            url: JSON_URLS.regionsGeojson,
            invalidateCatalog: false,
          });
        }

        mergeCustomRegionEntries(seen, customEntries);
      } catch {
        customRegionsResolved = false;
      }

      if (!customRegionsResolved && regionCatalogPromise === promise) {
        // Don't pin a stock-only catalog after a failed custom fetch — retry.
        regionCatalogPromise = null;
      }

      return sortedRegionCatalog(seen);
    } catch (error) {
      console.error("Failed to load region catalog (will retry):", error);
      // One failed load used to pin an EMPTY catalog for the rest of the
      // session — every AI prompt afterwards lost all region names, so
      // briefings kept coming back with "no data" even after the cause was
      // fixed. Drop the promise so the next caller retries.
      if (regionCatalogPromise === promise) regionCatalogPromise = null;
      return [];
    }
  })();
  regionCatalogPromise = promise;

  return promise;
};
