import { JSON_URLS } from "./assets.js";
import { setActiveEconomicDisplayCurrency } from "./economicDisplayCurrency.js";
import {
  normalizeActions,
  normalizeChats,
  normalizeEvents,
  normalizeGameData,
  normalizeWorldState,
  readActionsState,
  readChatsState,
  readEventsState,
  readGameData,
  readInterceptsState,
  readWorldState,
} from "./gameState.js";

// One store for every runtime document, one notification per slice.
//
// Ten HUD panels each ran their own 5s `force: true` interval over the same few
// documents, and every tick woke every consumer of the document it read. Here
// updates are event-driven: a canonical write in this tab is applied straight
// from the object writeJson holds, a write in another tab arrives over a
// BroadcastChannel, and a subscriber hears only its own selector's output.
//
// The timer below is a backstop, not the update path. It exists for a writer no
// event can reach, which after the channel means a save edited on disk while the
// app runs. A successful Stats worker commit publishes its accepted country
// sheet/history slice without a second whole-world read or normalization.
export const RUNTIME_BACKSTOP_MS = 60000;

const normalizeIntercepts = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};

const SOURCES = {
  game: { read: readGameData, normalize: normalizeGameData, empty: null },
  world: { read: readWorldState, normalize: normalizeWorldState, empty: null },
  events: { read: readEventsState, normalize: normalizeEvents, empty: [] },
  actions: { read: readActionsState, normalize: normalizeActions, empty: [] },
  chat: { read: readChatsState, normalize: normalizeChats, empty: [] },
  intercepts: { read: readInterceptsState, normalize: normalizeIntercepts, empty: {} },
};

export const RUNTIME_KEYS = Object.freeze(Object.keys(SOURCES));

const IDENTITY = Symbol("identity");
const MISSING = Symbol("missing");

const entries = new Map(
  RUNTIME_KEYS.map((key) => [key, {
    value: SOURCES[key].empty,
    loaded: false,
    stale: false,
    canonicalAt: 0,
    statsRevision: 0,
    // The JSON text `value` was taken from, when a write applied as it is
    // carried it (applyValue). null when the value came any other way.
    text: null,
    pending: null,
    subscribers: new Set(),
  }]),
);

export const deepEqual = (a, b) => {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
      if (!deepEqual(a[index], b[index])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!deepEqual(a[key], b[key])) return false;
  }
  return true;
};

// The newest turn published, so a background read cannot revert a fresh jump.
let gameStamp = { round: 0, date: "" };

// Bumped by a switch to another save. A read begun before the switch is the
// previous save's, whatever it returns, and is never applied.
let generation = 0;

export const runtimeGameStamp = (game) => ({
  round: Number(game?.round) || 0,
  date: game?.gameDate || "",
  actorRevision: game?.playerControl?.revision??0,
});

// Behind the published round/date means the clock would go backwards.
export const isStaleGameRead = (game, stamp) => {
  const { round, date, actorRevision } = runtimeGameStamp(game);
  const oldRevision=stamp.actorRevision??0;
  if (actorRevision!==oldRevision) return actorRevision<oldRevision;
  return round < stamp.round || (round === stamp.round && date < stamp.date);
};

const notifyOne = (sub, value) => {
  if (sub.select === IDENTITY) {
    if (Object.is(sub.slice, value)) return;
    sub.slice = value;
    sub.notify(value);
    return;
  }
  let slice;
  try {
    slice = sub.select(value);
  } catch {
    return;
  }
  if (sub.slice !== MISSING && deepEqual(sub.slice, slice)) return;
  sub.slice = slice;
  sub.notify(slice);
};

// `text` is the JSON a write applied as it is was parsed from (writeJson's
// echo). Comparing it with the text the held document came from answers
// "changed or not" without walking the document: deepEqual over a long
// campaign's world is a full walk on a no-op write (tens of ms on a desktop,
// several times that on a phone), where the texts compare in well under one.
// Two different texts of one document (keys in another order) only cost a
// notification nobody needed, and one writer writes the same content the same
// way, so that cannot repeat. Without a text on both sides it falls back to
// deepEqual.
const applyValue = (key, raw, { normalize = true, text = null } = {}) => {
  const entry = entries.get(key);
  if (!entry) return false;
  const known = !normalize && typeof text === "string" && entry.loaded && typeof entry.text === "string";
  if (known && entry.text === text) {
    entry.stale = false;
    if (key === "game") gameStamp = runtimeGameStamp(entry.value);
    return false;
  }
  const next = normalize ? SOURCES[key].normalize(raw) : raw;
  const nextText = !normalize && typeof text === "string" ? text : null;
  entry.stale = false;
  if (key === "game") {
    const nextStamp=runtimeGameStamp(next);
    if (nextStamp.actorRevision!==(gameStamp.actorRevision??0)) {
      generation+=1;
      for (const source of entries.values()) source.pending=null;
    }
    gameStamp=nextStamp;
  }
  if (!known && entry.loaded && deepEqual(entry.value, next)) {
    // Still the held document; a text for it serves the next write.
    if (nextText !== null) entry.text = nextText;
    return false;
  }
  entry.value = next;
  entry.text = nextText;
  entry.loaded = true;
  // Trade, construction and investments can open before Country or
  // Settings. Publish the accepted campaign (or shared seat) preference
  // before the first balance is read, after the stale-read checks.
  if (key === "game") setActiveEconomicDisplayCurrency(next?.economicDisplayCurrency);
  for (const sub of [...entry.subscribers]) notifyOne(sub, next);
  return true;
};

const readOne = (key, force) => {
  const entry = entries.get(key);
  if (entry.pending) return entry.pending;
  const readIn = generation;
  const statsRevision = entry.statsRevision;
  const pending = SOURCES[key].read({ force })
    .then((value) => ({ key, value, generation: readIn, statsRevision }), () => null)
    // Only its own: a switch may already have replaced it with the new save's.
    .finally(() => { if (entry.pending === pending) entry.pending = null; });
  entry.pending = pending;
  return pending;
};

const refreshKeys = (keys, { force = true } = {}) => {
  const wanted = keys.filter((key) => entries.has(key));
  if (!wanted.length) return Promise.resolve();
  return Promise.all(wanted.map((key) => readOne(key, force))).then((read) => {
    // Reads from before a switch to another save carry that save's documents.
    const results = read.filter((result) => result?.generation === generation);
    // The whole batch goes, not just the game: world and events belong to that
    // same stale turn.
    const game = results.find((result) => result?.key === "game");
    if (game && isStaleGameRead(game.value, gameStamp)) return;
    if (game && runtimeGameStamp(game.value).actorRevision!==(gameStamp.actorRevision??0)) {
      // A cross-tab read may have discovered a new actor alongside documents
      // begun before that transition. Discard those projections and read again.
      applyValue("game",game.value,{normalize:false});
      return refreshKeys(wanted.filter(key=>key!=="game"),{force:true});
    }
    for (const result of results) {
      if (result.key === "world" && result.statsRevision !== entries.get("world").statsRevision) continue;
      applyValue(result.key, result.value, { normalize: false });
    }
  });
};

const activeKeys = () => RUNTIME_KEYS.filter((key) => entries.get(key).subscribers.size > 0);

const isVisible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

let timer = null;
let tickInFlight = null;

const tick = () => {
  if (tickInFlight || !isVisible()) return;
  const now = Date.now();
  const active = activeKeys();
  // A document a write already delivered does not need fetching back.
  const due = active.filter((key) => entries.get(key).stale
    || now - entries.get(key).canonicalAt >= RUNTIME_BACKSTOP_MS);
  if (!due.length) return;
  // The guard reads the round off game.json, so game rides along with any batch.
  if (!due.includes("game") && active.includes("game")) due.push("game");
  tickInFlight = refreshKeys(due).finally(() => { tickInFlight = null; });
};

const syncTimer = () => {
  const shouldRun = isVisible() && activeKeys().length > 0;
  if (shouldRun && !timer) {
    timer = setInterval(tick, RUNTIME_BACKSTOP_MS);
    timer?.unref?.(); // node (tests, SSR) must not be held open by the cadence
  } else if (!shouldRun && timer) {
    clearInterval(timer);
    timer = null;
  }
};

const keyForUrl = (url) => (url ? RUNTIME_KEYS.find((key) => JSON_URLS[key] === url) : undefined);

// Other tabs of this origin share one save, and their writes raise no event
// here. Only the key travels: posting the value would structured-clone a
// multi-megabyte world into every listening tab on every write.
const CHANNEL_NAME = "oh:runtime-json";
let channel = null;

const openChannel = () => {
  if (channel || typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event) => {
    const key = event?.data?.key;
    if (!entries.has(key)) return;
    // Marked before the read so a tab that cannot act now (hidden, or nothing
    // subscribed to this document yet) still refuses to serve what it holds.
    entries.get(key).stale = true;
    if (isVisible() && activeKeys().includes(key)) void refreshKeys([key]);
  };
};

// Authoritative on arrival: take the object writeJson holds, skip the fetch.
// A writer that normalized the document before saving it says so
// (detail.normalized), and it is not normalized again: for the world that was
// a second full normalization on the main thread on every write. Such a write
// also carries the text it was parsed from (detail.text), which is how the
// store tells a no-op write without a deepEqual over the whole document.
const onRuntimeJsonUpdated = (event) => {
  const key = keyForUrl(event?.detail?.url);
  if (!key) return;
  entries.get(key).canonicalAt = Date.now();
  applyValue(key, event.detail.value, {
    normalize: event.detail.normalized !== true,
    text: event.detail.text,
  });
  // BroadcastChannel never echoes to its own sender, so this cannot loop.
  channel?.postMessage({ key });
};

// The one write that legitimately moves the clock backwards.
const onRolledBack = () => {
  gameStamp = { round: 0, date: "" };
  void refreshKeys(activeKeys());
};

const onActiveGameChanged = () => {
  setActiveEconomicDisplayCurrency(undefined);
  gameStamp = { round: 0, date: "" };
  generation += 1;
  for (const [key, entry] of entries) {
    entry.value = SOURCES[key].empty;
    entry.loaded = false;
    entry.stale = false;
    entry.canonicalAt = 0;
    entry.text = null;
    // A read still in flight is the previous save's: the next one starts afresh
    // rather than joining it.
    entry.pending = null;
  }
  void refreshKeys(activeKeys());
};

const onVisibilityChange = () => {
  syncTimer();
  if (isVisible()) void refreshKeys(activeKeys());
};

let listenersInstalled = false;

const installListeners = () => {
  if (listenersInstalled || typeof window === "undefined") return;
  listenersInstalled = true;
  openChannel();
  window.addEventListener("oh:runtime-json-updated", onRuntimeJsonUpdated);
  window.addEventListener("oh:rolled-back", onRolledBack);
  window.addEventListener("oh:active-game-changed", onActiveGameChanged);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
};

export const getRuntimeValue = (key) => (entries.has(key) ? entries.get(key).value : undefined);

export const getRuntimeSlice = (key, select) => {
  const value = getRuntimeValue(key);
  return typeof select === "function" ? select(value) : value;
};

// `seed` is the slice the caller last rendered, so a change landing between that
// render and this subscription is not swallowed.
export const subscribeRuntime = (key, notify, { select, seed = MISSING } = {}) => {
  const entry = entries.get(key);
  if (!entry) return () => {};
  installListeners();

  const sub = {
    notify,
    select: typeof select === "function" ? select : IDENTITY,
    slice: seed,
  };
  entry.subscribers.add(sub);
  syncTimer();

  if (entry.loaded && !entry.stale) {
    notifyOne(sub, entry.value);
  } else {
    void refreshKeys([key]);
  }

  return () => {
    entry.subscribers.delete(sub);
    syncTimer();
  };
};

// State the caller already holds (a finished turn, a restored snapshot).
export const primeRuntimeValue = (key, value) => {
  if (!entries.has(key)) return;
  entries.get(key).canonicalAt = Date.now();
  applyValue(key, value);
};

// Only called after the scoped worker write has succeeded and the campaign
// fence is still current. Keep unrelated domains and their selector identities.
export const primeRuntimeCountryStats = ({ country, sheet, historySeries }) => {
  if (typeof country !== "string" || !country || !sheet || typeof sheet !== "object") return;
  const entry = entries.get("world");
  entry.statsRevision += 1;
  entry.pending = null; // an older in-flight world read cannot replace this slice
  if (entry.loaded && entry.value) {
    const previous = entry.value;
    const next = { ...previous, countryStats: { ...previous.countryStats, [country]: sheet },
      ...(Array.isArray(historySeries) ? { countryStatsHistory: { ...previous.countryStatsHistory, [country]: historySeries } } : {}) };
    entry.value = next;
    entry.text = null;
    for (const sub of [...entry.subscribers]) notifyOne(sub, next);
  } else {
    entry.stale = true;
    if (entry.subscribers.size) void refreshKeys(["world"]);
  }
  channel?.postMessage({ key: "world" });
};

export const refreshRuntimeState = (keys = activeKeys(), options) =>
  refreshKeys(Array.isArray(keys) ? keys : [keys], options);

export const __resetRuntimeStoreForTests = () => {
  setActiveEconomicDisplayCurrency(undefined);
  for (const [key, entry] of entries) {
    entry.value = SOURCES[key].empty;
    entry.loaded = false;
    entry.stale = false;
    entry.canonicalAt = 0;
    entry.text = null;
    entry.pending = null;
    entry.subscribers.clear();
  }
  gameStamp = { round: 0, date: "" };
  tickInFlight = null;
  syncTimer();
};
