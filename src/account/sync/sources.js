/*! Open Historia — what sync carries, and how each kind of thing is read and written on this device © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "All their stuff" (the owner's words), each kind through the requests the
// game already answers on every platform: the desktop app's own server, and
// in the browser and the Android app the same /api/* requests answered from
// IndexedDB (runtime/web/router.js). So one sync runs everywhere.
//
//   game         every saved game (GET /api/games/:id/export; a new one comes
//                in by POST /api/games/import, an update by PUT /api/games/:id/sync).
//                Restore points stay on their device: they are twelve whole
//                worlds each, and the game itself is what moves.
//   scenario     every scenario the player has, except the two built in.
//                An unedited copy of a hub post travels as a pointer to the
//                post, and the other device downloads it from the hub itself.
//   workshop     the Workshop's map documents.
//   settings     the interface settings the game keeps on the server side,
//                and the device's own preferences that are the player's (an
//                allowlist: never what describes this device).
//   keys         the AI connections, API keys included (the owner's decision:
//                in the vault, end to end encrypted, never in the open).
//   achievements the achievement profile, merged, never replaced.
//   mods         the mods installed on the device (server/modLibrary.js),
//                merged: both devices' mods, this device's choice of what is on.
//
// Left out because they come back by themselves: downloaded map tiles and
// basemaps, the hub's cache, the translation models, the music, logs.
//
// How a conflict is settled differs by kind (engine.js): games, scenarios and
// Workshop documents keep both copies; settings and keys take the newer one
// and keep the older on this device (Account: "Restore the replaced
// settings"); achievements merge.

import { BUILT_IN_SCENARIO_IDS } from "../../runtime/web/storeConstants.js";
import { mergeModLibraries } from "../../../server/modLibrary.js";

export const SETTINGS_KEYS = Object.freeze([
  "ui_language",
  "ai_chat_language",
  "openhistoria:ui-theme:v1",
  "map_basemap_default",
  "map_basemap_default_on",
  "map_basemap_style",
  "ai_context_windows",
  "ai_lookup_functions",
  "ai_reasoning_enabled",
  "ai_related_events",
  "ai_no_request_limit",
  "oh_advisor_group_batch_size",
  "oh_advisor_group_individual_calls",
  "oh:chat-notification-sound-v1",
  "oh-map-editor-sidebar-side",
  "openhistoria:natgeo-reference-tier",
  "oh:mp:name",
]);

// The AI connections and what routes requests through them. Keys live in
// ai_connections; everything else here says which connection does what.
export const KEY_SETTINGS_KEYS = Object.freeze([
  "ai_connections",
  "ai_fallback_list",
  "ai_task_picks",
  "ai_koboldcpp_endpoints",
  "ai_provider_presets",
  "api_provider",
]);

const STAND_IN = /^shared-game-/;

const api = async (fetchImpl, path, { method = "GET", body, query = "" } = {}) => {
  const response = await fetchImpl(`${path}${query}`, {
    method,
    cache: "no-store",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      message = (await response.json())?.error || message;
    } catch {
      // the status says it
    }
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
};

const idOf = (details) => details?.game?.id ?? details?.scenario?.id ?? details?.id ?? "";

// What a hub pointer needs to fetch the post's file again.
export const hubPointerOf = (origin) => {
  if (!origin || typeof origin !== "object" || origin.editedAt || !origin.release) return null;
  const postId = Number(origin.postId);
  if (!Number.isInteger(postId) || postId <= 0 || !origin.bundleUrl) return null;
  return {
    postId,
    bundleUrl: String(origin.bundleUrl),
    ...(origin.title ? { title: String(origin.title) } : {}),
    ...(origin.author ? { author: String(origin.author) } : {}),
    ...(origin.syncedAt ? { syncedAt: String(origin.syncedAt) } : {}),
  };
};

const readStorage = (storage, keys) => {
  const out = {};
  for (const key of keys) {
    try {
      const value = storage?.getItem(key);
      if (value !== null && value !== undefined) out[key] = value;
    } catch {
      // unreadable: left out
    }
  }
  return out;
};

const writeStorage = (storage, keys, values) => {
  for (const key of keys) {
    try {
      if (Object.prototype.hasOwnProperty.call(values, key)) storage?.setItem(key, String(values[key]));
      else storage?.removeItem(key);
    } catch {
      // storage full or refused: kept as it was
    }
  }
};

// The kinds, in the order they are applied: scenarios before the games that
// name them. `env`: { fetch, storage, gameOpen(), openGameId(), hub, onApplied }.
export const createSources = (env) => {
  const fetchImpl = env.fetch ?? ((...args) => globalThis.fetch(...args));
  const storage = env.storage ?? globalThis.localStorage;

  const scenario = {
    kind: "scenario",
    policy: "copy",
    list: async () => {
      const catalog = await api(fetchImpl, "/api/scenarios");
      return (catalog?.scenarios ?? [])
        .filter((entry) => entry?.id && !BUILT_IN_SCENARIO_IDS.has(entry.id) && !entry.missing)
        .map((entry) => {
          const pointer = hubPointerOf(entry.hubOrigin);
          return { localId: entry.id, name: entry.name || "", stamp: `${pointer ? "hub" : "own"}:${entry.updatedAt || ""}`, pointer };
        });
    },
    busy: (localId) => env.gameOpen?.() === true && env.openScenarioId?.() === localId,
    read: async (entry) => {
      if (entry.pointer) return { meta: { name: entry.name, pointer: true }, parts: { pointer: JSON.stringify(entry.pointer) } };
      const bundle = await api(fetchImpl, `/api/scenarios/${encodeURIComponent(entry.localId)}/export`);
      const { assets = {}, data = {}, ...head } = bundle ?? {};
      const parts = { head: JSON.stringify(head) };
      for (const [key, value] of Object.entries(data)) parts[`data.${key}`] = JSON.stringify(value ?? null);
      for (const [key, value] of Object.entries(assets)) if (value !== null && value !== undefined) parts[`asset.${key}`] = JSON.stringify(value);
      return { meta: { name: entry.name || head.scenario?.name || "" }, parts };
    },
    // The parts back into a bundle (or a fresh download of the hub's file).
    bundleOf: async (parts) => {
      if (parts.pointer) {
        if (!env.hub?.download) throw new Error("This device cannot download from the hub.");
        return env.hub.download({ ...JSON.parse(parts.pointer), again: true });
      }
      const bundle = JSON.parse(parts.head || "{}");
      bundle.data = {};
      bundle.assets = {};
      for (const [name, text] of Object.entries(parts)) {
        if (name.startsWith("data.")) bundle.data[name.slice(5)] = JSON.parse(text);
        else if (name.startsWith("asset.")) bundle.assets[name.slice(6)] = JSON.parse(text);
      }
      return bundle;
    },
    create: async (parts) => idOf(await api(fetchImpl, "/api/scenarios/import", { method: "POST", query: "?select=0", body: await scenario.bundleOf(parts) })),
    replace: async (localId, parts) => {
      await api(fetchImpl, `/api/scenarios/${encodeURIComponent(localId)}/import`, { method: "PUT", body: await scenario.bundleOf(parts) });
    },
    remove: async (localId) => {
      await api(fetchImpl, `/api/scenarios/${encodeURIComponent(localId)}`, { method: "DELETE" });
    },
    // A second copy, kept beside the first when both changed.
    copyName: (name, device) => `${name} (from ${device || "another device"})`,
  };

  const game = {
    kind: "game",
    policy: "copy",
    list: async () => {
      const catalog = await api(fetchImpl, "/api/games");
      return (catalog?.games ?? [])
        .filter((entry) => entry?.id && !STAND_IN.test(entry.id))
        .map((entry) => ({ localId: entry.id, name: entry.name || "", stamp: String(entry.updatedAt || ""), scenarioId: entry.scenarioId || "" }));
    },
    // The game being played is never written under it: it waits for the menu.
    busy: (localId) => env.gameOpen?.() === true && env.openGameId?.() === localId,
    read: async (entry) => {
      const bundle = await api(fetchImpl, `/api/games/${encodeURIComponent(entry.localId)}/export`);
      const { data = {}, ...head } = bundle ?? {};
      const parts = { head: JSON.stringify(head) };
      for (const [key, value] of Object.entries(data)) parts[`data.${key}`] = JSON.stringify(value ?? null);
      return { meta: { name: entry.name || head.game?.name || "", scenarioId: head.scenarioRef?.scenarioId || "" }, parts };
    },
    bundleOf: (parts, { scenarioId } = {}) => {
      const bundle = JSON.parse(parts.head || "{}");
      bundle.data = {};
      for (const [name, text] of Object.entries(parts)) if (name.startsWith("data.")) bundle.data[name.slice(5)] = JSON.parse(text);
      // The scenario as THIS device names it (the engine maps the sender's).
      if (scenarioId && bundle.scenarioRef) bundle.scenarioRef = { ...bundle.scenarioRef, scenarioId };
      return bundle;
    },
    create: async (parts, context) => idOf(await api(fetchImpl, "/api/games/import", { method: "POST", body: game.bundleOf(parts, context) })),
    replace: async (localId, parts, context) => {
      await api(fetchImpl, `/api/games/${encodeURIComponent(localId)}/sync`, { method: "PUT", body: game.bundleOf(parts, context) });
    },
    remove: async (localId) => {
      await api(fetchImpl, `/api/games/${encodeURIComponent(localId)}`, { method: "DELETE" });
    },
    copyName: scenario.copyName,
  };

  const workshop = {
    kind: "workshop",
    policy: "copy",
    list: async () => {
      const list = await api(fetchImpl, "/api/mapeditor/documents");
      const docs = Array.isArray(list) ? list : list?.documents ?? [];
      return docs.filter((doc) => doc?.id).map((doc) => ({ localId: doc.id, name: doc.name || "", stamp: String(doc.updatedAt || "") }));
    },
    busy: () => false,
    read: async (entry) => {
      const doc = await api(fetchImpl, `/api/mapeditor/documents/${encodeURIComponent(entry.localId)}`);
      return { meta: { name: entry.name || doc?.name || "" }, parts: { doc: JSON.stringify(doc ?? {}) } };
    },
    create: async (parts) => {
      const { id: _drop, ...doc } = JSON.parse(parts.doc || "{}");
      return idOf(await api(fetchImpl, "/api/mapeditor/documents", { method: "POST", body: doc }));
    },
    replace: async (localId, parts) => {
      await api(fetchImpl, `/api/mapeditor/documents/${encodeURIComponent(localId)}`, { method: "PUT", body: { ...JSON.parse(parts.doc || "{}"), id: localId } });
    },
    remove: async (localId) => {
      await api(fetchImpl, `/api/mapeditor/documents/${encodeURIComponent(localId)}`, { method: "DELETE" });
    },
    copyName: scenario.copyName,
  };

  // The three that are one of a kind: their stamp is their content.
  const single = (kind, policy, readValue, writeValue) => ({
    kind,
    policy,
    single: true,
    list: async () => {
      const value = await readValue();
      return [{ localId: kind, name: "", stamp: JSON.stringify(value), value }];
    },
    busy: () => false,
    read: async (entry) => ({ meta: { name: "" }, parts: { value: JSON.stringify(entry.value ?? (await readValue())) } }),
    create: async (parts) => {
      await writeValue(JSON.parse(parts.value || "null"));
      return kind;
    },
    replace: async (_localId, parts) => {
      await writeValue(JSON.parse(parts.value || "null"));
    },
    remove: async () => {},
  });

  const settings = single("settings", "newer",
    async () => ({ ui: await api(fetchImpl, "/api/ui-settings").catch(() => ({})), local: readStorage(storage, SETTINGS_KEYS) }),
    async (value) => {
      if (value?.ui && typeof value.ui === "object") await api(fetchImpl, "/api/ui-settings", { method: "PUT", body: value.ui });
      writeStorage(storage, SETTINGS_KEYS, value?.local ?? {});
    });

  const keys = single("keys", "newer",
    async () => readStorage(storage, KEY_SETTINGS_KEYS),
    async (value) => writeStorage(storage, KEY_SETTINGS_KEYS, value ?? {}));

  // Merged on the way in (the store merges every write: server/achievementProfile.js).
  const achievements = single("achievements", "merge",
    async () => api(fetchImpl, "/api/achievements"),
    async (value) => {
      await api(fetchImpl, "/api/achievements", { method: "PUT", body: value ?? {} });
      await env.onAchievementsChanged?.();
    });

  // Merged on the way in: the other device's mods join this one's (server/modLibrary.js).
  const mods = single("mods", "merge",
    async () => api(fetchImpl, "/api/mods"),
    async (value) => {
      const here = await api(fetchImpl, "/api/mods").catch(() => ({}));
      await api(fetchImpl, "/api/mods", { method: "PUT", body: mergeModLibraries(here, value ?? {}) });
      await env.onModsChanged?.();
    });

  return [scenario, game, workshop, settings, keys, achievements, mods];
};
