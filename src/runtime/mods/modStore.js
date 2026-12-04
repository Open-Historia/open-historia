/*! Open Historia — the mods installed on this device, in the page © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Modding tab's library (server/modLibrary.js) as the page holds it: read
// once from /api/mods (the desktop server's data folder; in the browser and the
// Android app, IndexedDB), changed by the Modding tab, and written back at
// once. Every mod is read strictly through the language (language/mods.js
// normalizeMod) before anything lists, runs or shares it: one that fails is
// listed with its reasons and never runs.
//
// A new game takes the mods turned on, in their order, and records them in its
// save (game.json `mods`: enabledModRecords); the game runs the installed copy
// of each it recorded (language/programRuntime.js).

import { useSyncExternalStore } from "react";
import { normalizeModLibrary } from "../../../server/modLibrary.js";
import { modSaveRecord, modWorldChanges, normalizeMod } from "../language/mods.js";

const API = "/api/mods";

let library = normalizeModLibrary({});
let loaded = false;
let loading = null;
let view = null;
const listeners = new Set();

const notify = () => {
  view = null;
  for (const listener of [...listeners]) listener();
};

// What the screens show: every installed mod, read strictly, in order.
//   [{ id, raw, mod, ok, problems, enabled, changes: { writes, aiRules, blocksGlobal } }]
const buildView = () => library.order.map((id) => {
  const raw = library.mods[id];
  const checked = normalizeMod(raw);
  return {
    id,
    raw,
    mod: checked.mod,
    ok: checked.ok,
    problems: checked.problems,
    enabled: library.enabled.includes(id),
    changes: checked.ok ? modWorldChanges(checked.mod) : { writes: [], aiRules: false, blocksGlobal: false },
  };
});

export const getInstalledMods = () => {
  if (!view) view = Object.freeze(buildView());
  return view;
};
export const modLibraryLoaded = () => loaded;
export const subscribeModLibrary = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useInstalledMods = () => useSyncExternalStore(subscribeModLibrary, getInstalledMods, getInstalledMods);

// Reads the library (once; again with `force`). Never rejects.
export const loadModLibrary = async ({ force = false } = {}) => {
  if (loaded && !force) return getInstalledMods();
  if (loading) return loading;
  loading = (async () => {
    try {
      const response = await fetch(API, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      library = normalizeModLibrary(await response.json());
      loaded = true;
      notify();
    } catch (error) {
      console.warn("[mods] the installed mods could not be read:", error?.message || error);
    } finally {
      loading = null;
    }
    return getInstalledMods();
  })();
  return loading;
};

const write = async (next) => {
  const before = library;
  library = normalizeModLibrary(next);
  notify();
  try {
    const response = await fetch(API, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(library) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    library = normalizeModLibrary(await response.json());
    notify();
    return true;
  } catch (error) {
    library = before;
    notify();
    console.warn("[mods] the installed mods could not be saved:", error?.message || error);
    return false;
  }
};

// A mod installed (from a file, the hub, or the editor's Save): checked first.
// → { ok, mod?, problems, replaced? }
export const installMod = async (raw, { enable = false } = {}) => {
  await loadModLibrary();
  const checked = normalizeMod(raw);
  if (!checked.ok) return { ok: false, problems: checked.problems };
  const { mod } = checked;
  const replaced = Object.prototype.hasOwnProperty.call(library.mods, mod.id);
  const saved = await write({
    ...library,
    mods: { ...library.mods, [mod.id]: mod },
    order: replaced ? library.order : [...library.order, mod.id],
    enabled: enable && !library.enabled.includes(mod.id) ? [...library.enabled, mod.id] : library.enabled,
  });
  return saved ? { ok: true, mod, problems: [], replaced } : { ok: false, problems: [{ path: [], code: "not-saved" }] };
};

export const removeMod = async (id) => {
  await loadModLibrary();
  const mods = { ...library.mods };
  delete mods[id];
  return write({ ...library, mods, order: library.order.filter((entry) => entry !== id), enabled: library.enabled.filter((entry) => entry !== id) });
};

export const setModEnabled = async (id, on) => {
  await loadModLibrary();
  if (!library.mods[id]) return false;
  const enabled = on ? [...new Set([...library.enabled, id])] : library.enabled.filter((entry) => entry !== id);
  return write({ ...library, enabled });
};

// A mod moved up (-1) or down (+1) in the order mods run in.
export const moveMod = async (id, delta) => {
  await loadModLibrary();
  const order = [...library.order];
  const at = order.indexOf(id);
  const to = at + Math.sign(delta);
  if (at < 0 || to < 0 || to >= order.length) return false;
  [order[at], order[to]] = [order[to], order[at]];
  return write({ ...library, order });
};

// The mods a new game takes: those turned on, that read, in their order.
export const enabledMods = () => getInstalledMods().filter((entry) => entry.enabled && entry.ok).map((entry) => entry.mod);
export const enabledModRecords = () => enabledMods().map(modSaveRecord);

// The installed copy of a mod, read strictly, or null.
export const installedMod = (id) => getInstalledMods().find((entry) => entry.id === id && entry.ok)?.mod ?? null;

// For the tests.
export const __setModLibraryForTests = (next) => {
  library = normalizeModLibrary(next);
  loaded = true;
  notify();
};

// The records a new game is made with: its mods, turned on now, in their order.
export const newGameModRecords = async () => {
  await loadModLibrary();
  return enabledModRecords();
};
