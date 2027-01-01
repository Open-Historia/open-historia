/*! Open Historia — portions (scenario-map editor seeding) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { useSyncExternalStore } from "react";
import { announceGameOpening, setReadinessGame } from "./mapReadiness.js";
import { enterGame, hasEnteredGame } from "./gameEntry.js";
import {
  JSON_URLS,
  readJson,
  setCountryNameResolver,
  setRuntimeAssetEndpoints,
} from "./assets.js";
import { logDebugEvent, setDebugLogContext } from "./debugLog.js";
import { setActiveFeatures } from "./gameFeatures.js";
import { enqueueContentStrings } from "./translator.js";
import { withScenarioLicense } from "./scenarioLicense.js";
import { bindControlSession, controlSessionUrlForGame } from "./playerControlSession.js";

const LIBRARY_API_ROOT = "/api/library";
const SCENARIOS_API_ROOT = "/api/scenarios";
const GAMES_API_ROOT = "/api/games";
const TRASH_API_ROOT = "/api/trash";

const INITIAL_LIBRARY_STATE = {
  activeGame: null,
  activeGameId: null,
  baseSaves: [],
  countryNames: {},
  error: null,
  games: [],
  loaded: false,
  loading: false,
  runtimeScenario: null,
  scenarios: [],
  selectedScenario: null,
  selectedScenarioId: null,
  token: "",
};

let libraryState = INITIAL_LIBRARY_STATE;
let libraryCatalogRequest = null;
const listeners = new Set();

const emitLibraryState = () => {
  for (const listener of listeners) {
    listener();
  }
};

const normalizeLookupKey = (value) => String(value ?? "").trim().toUpperCase();

const resolveCountryNameOverride = (overrides, name, code) => {
  if (!overrides || typeof overrides !== "object") {
    return name;
  }

  const codeKey = normalizeLookupKey(code);
  if (codeKey && typeof overrides[codeKey] === "string" && overrides[codeKey].trim()) {
    return overrides[codeKey].trim();
  }

  const exactName = String(name ?? "").trim();
  if (exactName && typeof overrides[exactName] === "string" && overrides[exactName].trim()) {
    return overrides[exactName].trim();
  }

  const normalizedName = normalizeLookupKey(name);
  if (
    normalizedName &&
    typeof overrides[normalizedName] === "string" &&
    overrides[normalizedName].trim()
  ) {
    return overrides[normalizedName].trim();
  }

  return name;
};

const syncLibraryRuntime = () => {
  const token = libraryState.token ?? libraryState.activeGame?.cacheToken ?? "";
  bindControlSession(libraryState.activeGameId,libraryState.activeGame?.controlRevision);
  setRuntimeAssetEndpoints({ token });
  // Before the UI re-renders for the new save, so the map's readiness marks
  // (mapReadiness.js) are stamped with the game they belong to.
  setReadinessGame(libraryState.activeGameId);
  // The features this save plays with — its scenario's configuration under its
  // own overrides — for the UI (useActiveFeatures) and the simulation
  // (isActiveFeatureEnabled), without a library round trip.
  setActiveFeatures(libraryState.runtimeScenario?.features, libraryState.activeGame?.features);
  setCountryNameResolver((name, code) =>
    resolveCountryNameOverride(libraryState.runtimeScenario?.countryNameOverrides, name, code),
  );
};

const setLibraryState = (nextState) => {
  libraryState = nextState;
  syncLibraryRuntime();
  emitLibraryState();
};

const parseApiResponse = async (response) => {
  let payload = null;

  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (response.ok) {
    return payload;
  }

  const message =
    payload?.error ||
    payload?.message ||
    `Request failed with HTTP ${response.status}`;
  throw new Error(message);
};

const requestJson = async (pathname, { body, method = "GET" } = {}) => {
  const startedAt = Date.now();
  const response = await fetch(pathname, {
    body: body == null ? undefined : JSON.stringify(body),
    headers: body == null ? undefined : { "Content-Type": "application/json" },
    method,
  });

  try {
    const parsed = await parseApiResponse(response);
    // Detailed mode records the calls that WORKED too. A save that silently
    // never fired, one that took nine seconds, an autosave running twice a
    // second — none of those raise an error, and all of them are diagnosed from
    // the shape of this stream rather than from any single entry. The request
    // body stays out at both levels: it is a whole campaign.
    // The duration only goes in when it is worth seeing. The game polls the
    // active game and the actions queue every five seconds, so a per-call
    // millisecond figure would make every poll a unique entry and defeat the
    // repeat collapsing — hundreds of near-identical lines burning the size
    // budget. Identical fast calls now fold into one `(×120)` line, and a call
    // slow enough to matter breaks out of the fold by itself, which is exactly
    // when you want to see it.
    const elapsed = Date.now() - startedAt;
    logDebugEvent("api", `${method} ${pathname} → ${response.status}`,
      elapsed >= 1000 ? { slowMs: elapsed } : undefined,
      { verbose: true });
    return parsed;
  } catch (error) {
    // Every library call — load, save, activate, delete, every asset upload —
    // funnels through here, so this one line puts "the save failed and here is
    // what the server said" in the diagnostics log for all of them. Several
    // callers swallow the throw or surface it only as a toast that is gone by
    // the time a bug is reported.
    //
    // The path, not the body: a request body is a whole campaign and the log is
    // meant to be pasteable.
    logDebugEvent("api", `${method} ${pathname} failed`, error);
    throw error;
  }
};

// A shared game (multiplayer/client/sharedGame.js) is played through a game in
// this library: the host's own campaign, or a guest's stand-in of the same
// scenario. Its documents are then the host's view, but the library reads the
// entry from this device's files, which a shared game never writes: the entry
// would name the stand-in's country and the date the game was opened at. While
// one is open, the entry shows the view's country and date instead.
let sharedGameEntry = null; // { gameId, country, currentDate }
let lastCatalog = null;

// Which country a game is played as is in the game's own record (game.json),
// and the library's list has it as it stood when the list was last read. It
// changes in play, and the list is not read again for that: the Play As
// Country cheat wrote the record and everything that reads the record (the AI
// first of all) took the player for the new country, while everything that
// reads the list (the country in the game's bar, its drawer, the war room's
// button, the music) kept the old one, or none. So while a game is open its
// entry names the country its own record names (setOpenGameCountry, told by
// the game's screen). A shared game's entry, above, is the view's and wins.
let openGameCountry = null; // { gameId, country }

const withOpenGameCountry = (game) => (openGameCountry && game?.id === openGameCountry.gameId && game.country !== openGameCountry.country
  ? { ...game, country: openGameCountry.country }
  : game);

const withSharedGameEntry = (game) => (sharedGameEntry && game?.id === sharedGameEntry.gameId
  ? { ...game, country: sharedGameEntry.country, currentDate: sharedGameEntry.currentDate || game.currentDate }
  : game);

const applyLibraryCatalog = (catalog) => {
  lastCatalog = catalog;
  const every = Array.isArray(catalog?.games) ? catalog.games.map((game) => withSharedGameEntry(withOpenGameCountry(game))) : [];
  // A shared game's stand-in (server/sharedGameStandIn.js) is never one of the
  // player's games: the list leaves it out. While its shared game is open it is
  // still the game the page runs on, so the active game is found among all,
  // and it is listed too: its card's Current is the guest's way back into the
  // shared game from the menu, as the host's own game's card is the host's.
  const games = every.filter((game) => !game.standIn || game.id === sharedGameEntry?.gameId);
  const scenarios = Array.isArray(catalog?.scenarios) ? catalog.scenarios : [];
  const activeGameId = catalog?.activeGameId ?? games[0]?.id ?? null;
  const selectedScenarioId = catalog?.selectedScenarioId ?? scenarios[0]?.id ?? null;
  const activeGame = every.find((entry) => entry.id === activeGameId) ?? null;
  const selectedScenario = scenarios.find((entry) => entry.id === selectedScenarioId) ?? null;
  const runtimeScenario =
    scenarios.find((entry) => entry.id === catalog?.runtimeScenario?.id) ??
    catalog?.runtimeScenario ??
    (activeGame
      ? scenarios.find((entry) => entry.id === activeGame.scenarioId) ?? null
      : null);

  // The report header's campaign block, refreshed wherever the catalog lands:
  // creating, saving, activating and deleting a game all pass through here, so
  // a log pasted after switching saves names the save it is actually about.
  if (activeGameId !== libraryState.activeGameId) {
    logDebugEvent(
      "game",
      activeGame ? `Active game switched to "${activeGame.name || activeGameId}".` : "No active game.",
      activeGameId ? { gameId: activeGameId, scenarioId: activeGame?.scenarioId || "" } : undefined,
    );
  }
  setDebugLogContext({
    gameId: activeGameId || "",
    gameName: activeGame?.name || "",
    scenario: runtimeScenario?.name || activeGame?.scenarioId || "",
  });

  const activeGameChanged = activeGameId !== libraryState.activeGameId;

  setLibraryState({
    activeGame,
    activeGameId,
    baseSaves: Array.isArray(catalog?.baseSaves) ? catalog.baseSaves : [],
    countryNames:
      catalog?.countryNames && typeof catalog.countryNames === "object"
        ? catalog.countryNames
        : {},
    error: null,
    games,
    loaded: true,
    loading: false,
    runtimeScenario,
    scenarios,
    selectedScenario,
    selectedScenarioId,
    token: catalog?.token ?? activeGame?.cacheToken ?? "",
  });

  // After setLibraryState, never before: syncLibraryRuntime() inside it is what
  // repoints JSON_URLS.game at the newly active save.
  if (activeGameChanged) {
    // The map's world store (Map/useWorldState.js) bootstraps once and then
    // follows same-tab writes; a switch to another save is neither, so without
    // this it kept rendering the previous save's basemap, background and
    // overrides. Dispatched after the endpoints were repointed, so a listener
    // that re-reads world.json gets the new save's.
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("oh:active-game-changed", {
        detail: { gameId: activeGameId },
      }));
    }
  }

  return libraryState;
};

// { gameId, country, currentDate } while a shared game is open, null after.
export const setSharedGameEntry = (entry) => {
  const next = entry?.gameId
    ? { gameId: String(entry.gameId), country: String(entry.country ?? ""), currentDate: String(entry.currentDate ?? "") }
    : null;
  if (JSON.stringify(next) === JSON.stringify(sharedGameEntry)) return;
  sharedGameEntry = next;
  if (lastCatalog) applyLibraryCatalog(lastCatalog);
};

// The country the open game's own record names, or (no game id) nothing. The
// library's listeners are woken only when that changes what an entry shows.
export const setOpenGameCountry = (gameId, country) => {
  const next = gameId ? { gameId: String(gameId), country: String(country ?? "").trim() } : null;
  if (JSON.stringify(next) === JSON.stringify(openGameCountry)) return;
  // What every entry of the list names, before and after: the game it was
  // about and the game it is about now may both change.
  const named = () => (Array.isArray(lastCatalog?.games)
    ? lastCatalog.games.map((game) => withSharedGameEntry(withOpenGameCountry(game))?.country ?? "").join("\n")
    : "");
  const before = named();
  openGameCountry = next;
  if (lastCatalog && named() !== before) applyLibraryCatalog(lastCatalog);
};

export const getLibraryState = () => libraryState;

// Whether the page has no game to run: the library is read, lists none of the
// player's games, and has no active game either. A shared game's stand-in is
// never listed (applyLibraryCatalog), but while its shared game is open it is
// the game the page runs, for every purpose but the list: the War Room, the
// music and Discord read this. They read the list's length, so a guest with no
// games of their own (every first-time player who installs to join a friend)
// could not open the War Room, heard the menu's music all game and showed "in
// the menu" (the review of 2026-11-18, door 2). In single player the active
// game is always one of the listed, so nothing there changes.
export const hasNoGameToRun = ({ loaded = false, games = [], activeGame = null } = {}) => Boolean(loaded)
  && (Array.isArray(games) ? games.length : 0) === 0
  && !activeGame?.id;

// Every shared game's stand-in in this library, as the library last read it:
// [{ id, standIn: { returnTo } }]. The list of games never shows them
// (applyLibraryCatalog); runtime/standInGames.js closes them.
export const libraryStandIns = () => (Array.isArray(lastCatalog?.games) ? lastCatalog.games : [])
  .filter((game) => game?.standIn && game.id)
  .map((game) => ({ id: String(game.id), standIn: { returnTo: String(game.standIn.returnTo ?? "") } }));

export const subscribeToLibraryState = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useLibraryState = () =>
  useSyncExternalStore(subscribeToLibraryState, getLibraryState, getLibraryState);

const getActiveGameCountry = () => String(getLibraryState()?.activeGame?.country || "");
export const useActiveGameCountry = () =>
  useSyncExternalStore(subscribeToLibraryState, getActiveGameCountry, getActiveGameCountry);

export const refreshLibraryCatalog = async ({ force = false } = {}) => {
  if (libraryCatalogRequest && !force) {
    return libraryCatalogRequest;
  }

  setLibraryState({
    ...libraryState,
    error: null,
    loading: true,
  });

  libraryCatalogRequest = requestJson(LIBRARY_API_ROOT)
    .then((catalog) => applyLibraryCatalog(catalog))
    .catch((error) => {
      setLibraryState({
        ...libraryState,
        error: error.message,
        loaded: true,
        loading: false,
      });
      throw error;
    })
    .finally(() => {
      libraryCatalogRequest = null;
    });

  return libraryCatalogRequest;
};

// Every write below refreshes the catalog when it lands: a GET /api/library (a
// whole IndexedDB catalog build on the web and on Android) and a re-render of
// everything that reads the library. A caller making several writes in a row —
// the Workshop's save is a scenario save and six asset writes — passes
// { refresh: false } to each and runs them inside this instead, so the catalog
// is rebuilt once, after the last write, whether or not the writes succeeded.
export const withSingleLibraryRefresh = async (write) => {
  try {
    return await write();
  } finally {
    // The catalog records its own failure; the writes' outcome is what the caller gets.
    await refreshLibraryCatalog({ force: true }).catch(() => {});
  }
};

export const ensureLibraryCatalog = async () => {
  if (libraryState.loaded) {
    return libraryState;
  }

  return refreshLibraryCatalog();
};

export const loadScenarioDetails = async (scenarioId) =>
  requestJson(`${SCENARIOS_API_ROOT}/${encodeURIComponent(scenarioId)}`);

export const createScenario = async (payload) => {
  const details = await requestJson(SCENARIOS_API_ROOT, {
    body: payload,
    method: "POST",
  });
  // Edited names/descriptions translate (and reach the server language pack)
  // the moment they're saved, not when first rendered.
  enqueueContentStrings(payload);
  await refreshLibraryCatalog({ force: true });
  return details;
};

export const saveScenario = async (scenarioId, payload, { refresh = true } = {}) => {
  assertSharedMapKept(scenarioId);
  const details = await requestJson(`${SCENARIOS_API_ROOT}/${encodeURIComponent(scenarioId)}`, {
    body: payload,
    method: "PUT",
  });
  enqueueContentStrings(payload);
  if (refresh) await refreshLibraryCatalog({ force: true });
  return details;
};

export const selectScenario = async (scenarioId) => {
  const catalog = await requestJson(`${SCENARIOS_API_ROOT}/selected`, {
    body: { scenarioId },
    method: "PUT",
  });
  return applyLibraryCatalog(catalog);
};

export const removeScenario = async (scenarioId) => {
  assertSharedMapKept(scenarioId);
  const catalog = await requestJson(`${SCENARIOS_API_ROOT}/${encodeURIComponent(scenarioId)}`, {
    method: "DELETE",
  });
  return applyLibraryCatalog(catalog);
};

const toUploadBuffer = async (file) => {
  if (file instanceof Blob) {
    return file.arrayBuffer();
  }

  if (file instanceof ArrayBuffer) {
    return file;
  }

  if (ArrayBuffer.isView(file)) {
    return file.buffer;
  }

  return new TextEncoder().encode(String(file ?? "")).buffer;
};

// Fetch a scenario's JSON asset (regions/cities geojson, colors). Returns null
// when the scenario has no such asset (404) — callers treat a missing asset as
// "use the default". Any other failure THROWS: a download that failed, or a
// file too big to parse on a phone, is not an absent asset, and a caller that
// took it for one wrote the default back over the author's flags, tags,
// background and geometry on the next save.
// `coarse` asks for the regions coarsened for a zoomed-out preview (the
// country picker) instead of the full-resolution file: a few MB, not 221.
export const downloadScenarioJsonAsset = async (scenarioId, assetKey, { coarse = false } = {}) => {
  const response = await fetch(
    `${SCENARIOS_API_ROOT}/${encodeURIComponent(scenarioId)}/assets/${encodeURIComponent(assetKey)}${coarse ? "?coarse=1" : ""}`,
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`One of this scenario's files could not be loaded (HTTP ${response.status}).`);
  return response.json();
};

export const uploadScenarioAsset = async (scenarioId, assetKey, file, { refresh = true } = {}) => {
  assertSharedMapKept(scenarioId);
  const response = await fetch(
    `${SCENARIOS_API_ROOT}/${encodeURIComponent(scenarioId)}/assets/${encodeURIComponent(assetKey)}`,
    {
      body: await toUploadBuffer(file),
      headers: {
        "Content-Type": file?.type || "application/octet-stream",
      },
      method: "PUT",
    },
  );

  const details = await parseApiResponse(response);
  if (refresh) await refreshLibraryCatalog({ force: true });
  return details;
};

export const clearScenarioAsset = async (scenarioId, assetKey, { refresh = true } = {}) => {
  assertSharedMapKept(scenarioId);
  const details = await requestJson(
    `${SCENARIOS_API_ROOT}/${encodeURIComponent(scenarioId)}/assets/${encodeURIComponent(assetKey)}`,
    {
      method: "DELETE",
    },
  );
  if (refresh) await refreshLibraryCatalog({ force: true });
  return details;
};

export const uploadGameAsset = async (gameId, assetKey, file, { refresh = true } = {}) => {
  assertNoSharedGame();
  const response = await fetch(
    `${GAMES_API_ROOT}/${encodeURIComponent(gameId)}/assets/${encodeURIComponent(assetKey)}`,
    {
      body: await toUploadBuffer(file),
      headers: {
        "Content-Type": file?.type || "application/octet-stream",
      },
      method: "PUT",
    },
  );

  const details = await parseApiResponse(response);
  if (refresh) await refreshLibraryCatalog({ force: true });
  return details;
};

export const clearGameAsset = async (gameId, assetKey, { refresh = true } = {}) => {
  assertNoSharedGame();
  const details = await requestJson(
    `${GAMES_API_ROOT}/${encodeURIComponent(gameId)}/assets/${encodeURIComponent(assetKey)}`,
    {
      method: "DELETE",
    },
  );
  if (refresh) await refreshLibraryCatalog({ force: true });
  return details;
};

// Always the whole scenario: geometry, cities, basemap, flags, colours, tags
// and any custom tile archive. There is no light export.
// Every scenario that leaves the game names the licence it is shared under
// (scenarioLicense.js): the record rides in the bundle itself.
export const exportScenarioBundle = async (scenarioId) =>
  withScenarioLicense(await requestJson(`${SCENARIOS_API_ROOT}/${encodeURIComponent(scenarioId)}/export`));

export const importScenarioBundle = async (bundle) => {
  const details = await requestJson(`${SCENARIOS_API_ROOT}/import`, {
    body: bundle,
    method: "POST",
  });
  await refreshLibraryCatalog({ force: true });
  return details;
};

// Replace an existing scenario's content with a fresh bundle — the hub's
// "Update" button. Keeps the local scenario id, so games that reference it
// keep working.
export const updateScenarioFromBundle = async (scenarioId, bundle) => {
  assertSharedMapKept(scenarioId);
  const details = await requestJson(`${SCENARIOS_API_ROOT}/${encodeURIComponent(scenarioId)}/import`, {
    body: bundle,
    method: "PUT",
  });
  await refreshLibraryCatalog({ force: true });
  return details;
};

// One Game as a portable record. The zip that carries it is assembled by the
// caller (src/runtime/gameZip.js) so the same code runs on desktop and on the web build.
export const exportGameBundle = async (gameId) =>
  requestJson(`${GAMES_API_ROOT}/${encodeURIComponent(gameId)}/export`);

export const importGameBundle = async (bundle) => {
  const details = await requestJson(`${GAMES_API_ROOT}/import`, {
    body: bundle,
    method: "POST",
  });
  await refreshLibraryCatalog({ force: true });
  return details;
};

// Restore points move as TEXT, never through requestJson, and that is the whole
// point of them having their own endpoint. A full snapshots file is ~21 MB;
// JSON.parse on it costs ~80 MB of heap, and requestJson would parse it coming
// in and stringify it going back out — twice, for a payload this side only ever
// moves from one place to another. Straight to and from the zip instead.
export const readGameSnapshotsText = async (gameId) => {
  const response = await fetch(
    `${GAMES_API_ROOT}/${encodeURIComponent(gameId)}/snapshots`,
    { cache: "no-store" },
  );
  if (!response.ok) throw new Error(`Could not read this game's restore points (HTTP ${response.status}).`);
  return response.text();
};

export const writeGameSnapshotsText = async (gameId, snapshotsText) => {
  const response = await fetch(
    controlSessionUrlForGame(`${GAMES_API_ROOT}/${encodeURIComponent(gameId)}/snapshots`, gameId),
    {
      body: snapshotsText,
      headers: { "Content-Type": "application/json" },
      method: "PUT",
    },
  );
  if (!response.ok) throw new Error(`Could not restore this game's restore points (HTTP ${response.status}).`);
};

// A time skip that finished while another game was open, kept for its own game
// until the player applies or discards it there (src/Game/AI/parkedTurn.js).
// By id: it is written while another game is the active one. null when none.
export const readGameParkedTurn = async (gameId) =>
  requestJson(`${GAMES_API_ROOT}/${encodeURIComponent(gameId)}/parked-turn`);

export const writeGameParkedTurn = async (gameId, parkedTurn) =>
  requestJson(controlSessionUrlForGame(`${GAMES_API_ROOT}/${encodeURIComponent(gameId)}/parked-turn`, gameId), { body: parkedTurn, method: "PUT" });

export const removeGameParkedTurn = async (gameId) =>
  requestJson(controlSessionUrlForGame(`${GAMES_API_ROOT}/${encodeURIComponent(gameId)}/parked-turn`, gameId), { method: "DELETE" });

export const loadGameDetails = async (gameId) =>
  requestJson(`${GAMES_API_ROOT}/${encodeURIComponent(gameId)}`);

// While a shared game is open its game is the host's (setSharedGameEntry):
// nothing here switches the page to another game, makes one, changes one or
// deletes one under it. A guest's page had no such hold, and could switch away
// or delete the stand-in the shared game is drawn on mid-game (the gap audit of
// 2026-11-18); the host's server already refused it on the host's computer.
// The shared game's own stand-in (client/sharedGame.js) says `forSharedGame`.
export const SHARED_GAME_OPEN = "Leave the shared game first: while it is open, its game is the host's.";
const assertNoSharedGame = ({ forSharedGame = false } = {}) => {
  if (sharedGameEntry && !forSharedGame) throw new Error(SHARED_GAME_OPEN);
};

// Nor is the map the shared game is drawn on changed under it: a guest's own
// copy of the host's scenario is checked against the host's map once, when it
// joins (client/standIn.js), and a Workshop save or a hub update of that copy
// mid-game drew another world on that screen alone, unseen (the gap audit of
// 2026-11-18). Every other scenario is the player's to change as ever; the
// host's own computer refuses the hosted one in its server too.
export const SHARED_MAP_HELD = "Leave the shared game first: its map is this scenario's, and stays as the host's while the game is open.";
const sharedScenarioId = () => {
  if (!sharedGameEntry) return "";
  const game = (Array.isArray(lastCatalog?.games) ? lastCatalog.games : []).find((entry) => entry?.id === sharedGameEntry.gameId);
  return String(game?.scenarioId ?? "");
};
const assertSharedMapKept = (scenarioId) => {
  const held = sharedScenarioId();
  if (held && held === String(scenarioId ?? "")) throw new Error(SHARED_MAP_HELD);
};

// A shared game's stand-in (server/sharedGameStandIn.js) is opened by its
// shared game alone: never as a game of the player's, before or after.
export const STAND_IN_CLOSED = "That game only showed a shared game, and is gone with it.";
// And what hosting one is told (multiplayer/host/engineMain.js, ui/LobbiesTab.jsx).
export const STAND_IN_NOT_SHARED = "This game only showed a shared game you joined, so it cannot be shared. Open one of your own games to host.";
const isStandInGame = (gameId) => (Array.isArray(lastCatalog?.games) ? lastCatalog.games : [])
  .some((game) => game?.id === gameId && game.standIn);

export const createGame = async (payload, { forSharedGame = false } = {}) => {
  assertNoSharedGame({ forSharedGame });
  announceGameOpening(payload?.scenarioId ?? payload?.id ?? "");
  const details = await requestJson(GAMES_API_ROOT, {
    body: payload,
    method: "POST",
  });
  logDebugEvent("game", `New game created: "${payload?.name || details?.id || "untitled"}".`, {
    scenarioId: payload?.scenarioId || "",
    country: payload?.gamePatch?.country || payload?.country || "",
    difficulty: payload?.gamePatch?.difficulty || payload?.difficulty || "",
  });
  // Card text edits translate (and reach the server language pack) right away.
  enqueueContentStrings(payload);
  await refreshLibraryCatalog({ force: true });
  // A game made to be played at once (a new game, a clone, Apply & Play) is
  // the game the player opened: entered once the library holds it as the
  // active one, never before, so the map does not start on the game that is
  // on its way out (gameEntry.js). One made without `setActive` (a shared
  // game's stand-in) is opened by activateGame below.
  if (payload?.setActive) enterGame();
  return details;
};

export const saveGame = async (gameId, payload, { refresh = true, forSharedGame = false } = {}) => {
  assertNoSharedGame({ forSharedGame });
  const details = await requestJson(controlSessionUrlForGame(`${GAMES_API_ROOT}/${encodeURIComponent(gameId)}`, gameId), {
    body: payload,
    method: "PUT",
  });
  enqueueContentStrings(payload);
  if (refresh) await refreshLibraryCatalog({ force: true });
  return details;
};

// `enter: false`: the game is made the active one and not opened (the page is
// about to load again, as when a shared game closes, runtime/standInGames.js).
// The open shared game's own game (the host's campaign, a guest's stand-in) is
// the one Current on its card goes back into from the menu: nothing is
// switched, the page enters the game it already runs. It was refused as any
// other game was ("Leave the shared game first"), and Current did nothing.
export const activateGame = async (gameId, { forSharedGame = false, enter = true } = {}) => {
  if (!forSharedGame && sharedGameEntry && String(gameId ?? "") === sharedGameEntry.gameId) {
    // (Its map is up already when the menu was only opened over it.)
    if (enter && !hasEnteredGame()) announceGameOpening(gameId);
    if (enter) enterGame();
    return libraryState;
  }
  assertNoSharedGame({ forSharedGame });
  if (!forSharedGame && isStandInGame(gameId)) throw new Error(STAND_IN_CLOSED);
  // The loading screen comes up now, not when the new UI mounts a round trip
  // later (GameUI/gameLoadingScreen.jsx).
  if (enter) announceGameOpening(gameId);
  const catalog = await requestJson(`${GAMES_API_ROOT}/active`, {
    body: { gameId },
    method: "PUT",
  });
  const state = applyLibraryCatalog(catalog);
  // Opening a game is what enters one (gameEntry.js): the page loads no game
  // until the player opens it, and this is every Play. After the catalog is
  // applied, so the map mounts for the game that was asked for; and whether or
  // not the active id changed, since Play on the game that was already the
  // active one changes nothing else.
  if (enter) enterGame();
  return state;
};

export const removeGame = async (gameId) => {
  assertNoSharedGame();
  // Logged before the request, not after: "they deleted a save and then it
  // broke" is the report this line exists for, and a delete that throws
  // half-way is exactly the case where the after-the-fact line never runs.
  logDebugEvent("game", "Deleting a save.", { gameId });
  const catalog = await requestJson(`${GAMES_API_ROOT}/${encodeURIComponent(gameId)}`, {
    method: "DELETE",
  });
  // Its related-events vectors (eventVectorStore.js), derived and rebuilt
  // should the game come back out of the trash.
  void import("./eventVectorStore.js").then(({ forgetGameVectors }) => forgetGameVectors(gameId)).catch(() => {});
  void import("./clockReports.js").then(({ forgetClockReports }) => forgetClockReports(gameId)).catch(() => {});
  return applyLibraryCatalog(catalog);
};

// What delete moved to the trash, for the library's Recently deleted shelves:
// { entries: [{ entry, kind, id, name, deletedAt, bytes? }], keepDays, keepCount? }.
// The desktop serves it to the machine it runs on only; anywhere else this
// throws and the shelves stay hidden.
export const listTrash = async () => requestJson(TRASH_API_ROOT);

export const restoreFromTrash = async (entry) => {
  const result = await requestJson(`${TRASH_API_ROOT}/${encodeURIComponent(entry)}/restore`, { method: "POST" });
  applyLibraryCatalog(result.library);
  return result;
};

// kind "game" or "scenario" empties that shelf only.
export const emptyTrash = async (kind) =>
  requestJson(`${TRASH_API_ROOT}${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`, { method: "DELETE" });

// A scenario's community basemap that could not be downloaded when it was
// imported or updated, downloaded since (src/runtime/missingBasemap.js):
// payload is { dataUrl } or { geojson }.
export const restoreScenarioBasemap = async (scenarioId, payload) => {
  assertSharedMapKept(scenarioId);
  const details = await requestJson(`${SCENARIOS_API_ROOT}/${encodeURIComponent(scenarioId)}/basemap`, {
    body: { payload },
    method: "PUT",
  });
  await refreshLibraryCatalog({ force: true });
  return details;
};

syncLibraryRuntime();
