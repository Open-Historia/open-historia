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
//   scenario     every scenario the player has, except the two built in
//                (what ships with the game is never uploaded). A copy of a
//                community post that is still exactly the hub's file travels
//                as a reference to the post, and the other device downloads
//                it from the hub itself, without counting as an import
//                (hubReference.js): decided by the content's fingerprint,
//                never by the link or the "edited" mark alone.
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
// Workshop documents keep both copies; settings and keys merge setting by
// setting and AI connection by connection (mergeSettings, mergeKeys), and
// where both devices changed the same one, the first to reach the server
// wins and this device's is kept here (Account: "Restore the replaced
// settings"); achievements and mods merge in their stores.
//
// What sync must not write under (`busy`) and must not even read
// (`readBusy`), from what the screen tells it (status.js configureSync):
//   - the game LOADED on this device (in play, or behind the menu) is not
//     written under: the loaded world would not see it, and its next save
//     would overwrite it. The game being PLAYED is not read either: an
//     export mid-turn would mix two turns' files;
//   - a scenario or Workshop map open in its editor is not written under;
//     its saved copy may still be read;
//   - settings, AI keys and mods are not written while a game is being
//     played: the running game reads them.

import { BUILT_IN_SCENARIO_IDS } from "../../runtime/web/storeConstants.js";
import { hubReferenceOf, scenarioFingerprint } from "./hubReference.js";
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

// --- Merging settings and AI keys ------------------------------------------------------

// JSON with every object's keys in order: the same value is the same text on
// every device, whatever order its store wrote it in. Stamps and what is
// uploaded of a one-of-a-kind item use it, so equal values never look changed.
const sortKeys = (value) => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
};
export const canonicalJson = (value) => JSON.stringify(sortKeys(value ?? null));
const same = (a, b) => canonicalJson(a) === canonicalJson(b);

// One value three ways. `undefined` is "not set". With no base (the device's
// first meeting with the account's copy), nothing is lost: what only one side
// has is kept. A change beats a removal. Only where both changed it, to
// different values, does the server's (the first to reach it) win, and the
// local one is said to be overwritten (the engine keeps a copy).
const mergeValue = (base, local, remote, hasBase) => {
  if (same(local, remote)) return { value: remote };
  if (local === undefined && (!hasBase || !same(remote, base))) return { value: remote };
  if (remote === undefined && (!hasBase || !same(local, base))) return { value: local };
  if (hasBase && same(local, base)) return { value: remote };
  if (hasBase && same(remote, base)) return { value: local };
  return { value: remote, overwritten: true };
};

// A list of objects with ids (AI connections, the fallback list), one entry
// at a time; the server's order, then what only this device has.
const mergeById = (base, local, remote, hasBase) => {
  const byId = (list) => new Map(list.map((entry) => [String(entry.id), entry]));
  const b = byId(base ?? []);
  const l = byId(local);
  const r = byId(remote);
  const ids = [...r.keys(), ...[...l.keys()].filter((id) => !r.has(id))];
  const out = [];
  let overwritten = false;
  for (const id of ids) {
    const merged = mergeValue(b.get(id), l.get(id), r.get(id), hasBase);
    overwritten ||= Boolean(merged.overwritten);
    if (merged.value !== undefined) out.push(merged.value);
  }
  return { value: out, overwritten };
};

// A JSON list of objects that all have ids, or null.
const idList = (text) => {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) && value.every((entry) => entry && typeof entry === "object" && entry.id !== undefined && entry.id !== null) ? value : null;
  } catch {
    return null;
  }
};

// A map of settings, key by key. `lists`: keys whose value is a JSON list of
// objects with ids, merged entry by entry.
const mergeMap = (base, local, remote, { lists = new Set() } = {}) => {
  const hasBase = Boolean(base && typeof base === "object");
  const b = hasBase ? base : {};
  const l = local && typeof local === "object" ? local : {};
  const r = remote && typeof remote === "object" ? remote : {};
  const out = {};
  let overwritten = false;
  const has = (map, key) => Object.prototype.hasOwnProperty.call(map, key);
  for (const key of [...Object.keys(r), ...Object.keys(l).filter((key) => !has(r, key))]) {
    const bv = has(b, key) ? b[key] : undefined;
    const lv = has(l, key) ? l[key] : undefined;
    const rv = has(r, key) ? r[key] : undefined;
    const asList = (value) => (typeof value === "string" ? idList(value) : null);
    const [bl, ll, rl] = [asList(bv), asList(lv), asList(rv)];
    const listable = lists.has(key) && (ll || rl) && (ll || lv === undefined) && (rl || rv === undefined) && (bl || bv === undefined);
    let merged;
    if (listable) {
      const entries = mergeById(bl, ll ?? [], rl ?? [], hasBase);
      merged = { value: JSON.stringify(entries.value), overwritten: entries.overwritten };
    } else {
      merged = mergeValue(bv, lv, rv, hasBase);
    }
    overwritten ||= Boolean(merged.overwritten);
    if (merged.value !== undefined) out[key] = merged.value;
  }
  return { value: out, overwritten };
};

// The settings item: { ui: the interface settings, local: the allowlisted
// preferences }, each merged key by key.
export const mergeSettings = ({ base, local, remote }) => {
  const ui = mergeMap(base ? base.ui ?? {} : null, local?.ui, remote?.ui);
  const own = mergeMap(base ? base.local ?? {} : null, local?.local, remote?.local);
  return { value: { ui: ui.value, local: own.value }, overwritten: ui.overwritten || own.overwritten };
};

// The keys item: the AI settings, the connections and the fallback list
// connection by connection (a key added on one device and another added on a
// second both stay; one removed on one device goes everywhere).
export const mergeKeys = ({ base, local, remote }) => mergeMap(base, local, remote, { lists: new Set(["ai_connections", "ai_fallback_list"]) });


// A scenario's link to a community post, as far as a reference needs it: the
// post, its file, and the checked copy it was downloaded from. null for a
// scenario with no link, or an old link with no checked copy.
export const hubLinkOf = (origin) => (hubReferenceOf(origin, "x") ? origin : null);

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
// name them. `env`: { fetch, storage, gameLoaded(), gameInPlay(), openGameId(),
// openScenarioId(), editorOpen(kind, id), hub, include: { keys } }. (The older
// gameOpen() stands for both of the first two.)
export const createSources = (env) => {
  const fetchImpl = env.fetch ?? ((...args) => globalThis.fetch(...args));
  const storage = env.storage ?? globalThis.localStorage;
  const gameLoaded = () => (env.gameLoaded ?? env.gameOpen)?.() === true;
  const gameInPlay = () => (env.gameInPlay ?? env.gameOpen)?.() === true;
  const editorOpen = (kind, id) => env.editorOpen?.(kind, id) === true;

  const scenarioParts = ({ assets = {}, data = {}, ...head }) => {
    const parts = { head: JSON.stringify(head) };
    for (const [key, value] of Object.entries(data)) parts[`data.${key}`] = JSON.stringify(value ?? null);
    for (const [key, value] of Object.entries(assets)) if (value !== null && value !== undefined) parts[`asset.${key}`] = JSON.stringify(value);
    return parts;
  };
  const exportScenario = (localId) => api(fetchImpl, `/api/scenarios/${encodeURIComponent(localId)}/export`);
  // A reference's file, downloaded from the hub as a download "again" (the
  // copy whose downloads the hub does not count, and no report to the import
  // counter): sync never asks for it any other way. A post that is gone, or a
  // hub that cannot be reached, is said (`hub`), never worked around.
  const downloadReference = async (reference) => {
    if (!env.hub?.download) throw Object.assign(new Error("This device cannot download from the hub."), { unreadable: true, hub: "unreachable" });
    try {
      return await env.hub.download({ ...reference, hash: undefined, again: true });
    } catch (error) {
      throw Object.assign(new Error(String(error?.message || error)), { unreadable: true, hub: env.hub.isGone?.(error) ? "gone" : "unreachable" });
    }
  };
  // What a restored reference became on this device must be what the sending
  // device had: the fingerprint of its content, as this device exports it.
  const sameAsReference = async (localId, reference) => !reference.hash || scenarioFingerprint(await exportScenario(localId)) === reference.hash;
  const notTheSame = () => Object.assign(new Error("The community post's file is not the scenario that was synced."), { unreadable: true, hub: "changed" });

  const scenario = {
    kind: "scenario",
    policy: "copy",
    // The two built in are never listed: what ships with the game is on
    // every device already. The stamp moves when the scenario does, and when
    // its link to a post does (unlinked, or updated to the post's newer file).
    list: async () => {
      const catalog = await api(fetchImpl, "/api/scenarios");
      return (catalog?.scenarios ?? [])
        .filter((entry) => entry?.id && !BUILT_IN_SCENARIO_IDS.has(entry.id) && !entry.missing)
        .map((entry) => {
          const link = hubLinkOf(entry.hubOrigin);
          return { localId: entry.id, name: entry.name || "", stamp: `${link?.release ?? ""}|${link?.editedAt ? "edited" : ""}|${entry.updatedAt || ""}`, link };
        });
    },
    busy: (localId) => (gameLoaded() && env.openScenarioId?.() === localId) || editorOpen("scenario", localId),
    readBusy: () => false,
    // A copy of a community post travels as a reference to the post, with the
    // fingerprint of its content as this device has it (hubReference.js). The
    // store's "edited" mark only ever turns a reference into an upload, which
    // is always right; what makes a reference stand is the fingerprint, which
    // the receiving device checks against what the hub's file becomes there.
    // `byValue`: the account was told this scenario's reference could not be
    // restored (engine.js `refuted`), so its own copy goes up from now on.
    read: async (entry, { byValue = false } = {}) => {
      const bundle = (await exportScenario(entry.localId)) ?? {};
      const name = entry.name || bundle.scenario?.name || "";
      const reference = entry.link && !entry.link.editedAt && !byValue ? hubReferenceOf(entry.link, scenarioFingerprint(bundle)) : null;
      if (reference) return { meta: { name, hub: "reference" }, parts: { pointer: JSON.stringify(reference) } };
      return { meta: { name, ...(entry.link ? { hub: "changed" } : {}) }, parts: scenarioParts(bundle) };
    },
    // The parts back into a bundle; for a reference, a fresh download of the
    // hub's file, read by the same reader an ordinary install uses.
    bundleOf: async (parts) => {
      if (parts.pointer) return downloadReference(JSON.parse(parts.pointer));
      const bundle = JSON.parse(parts.head || "{}");
      bundle.data = {};
      bundle.assets = {};
      for (const [name, text] of Object.entries(parts)) {
        if (name.startsWith("data.")) bundle.data[name.slice(5)] = JSON.parse(text);
        else if (name.startsWith("asset.")) bundle.assets[name.slice(6)] = JSON.parse(text);
      }
      return bundle;
    },
    // Both go through the import an ordinary install goes through (its
    // readers, its cleaners, its limits). A reference is then checked: if
    // what the hub's file became here is not what the other device had (the
    // post was updated, or that device's copy was not the hub's file after
    // all), it is not kept in its place.
    create: async (parts) => {
      const localId = idOf(await api(fetchImpl, "/api/scenarios/import", { method: "POST", query: "?select=0", body: await scenario.bundleOf(parts) }));
      if (parts.pointer && localId && !(await sameAsReference(localId, JSON.parse(parts.pointer)))) {
        await scenario.remove(localId).catch(() => {});
        throw notTheSame();
      }
      return localId;
    },
    // A reference that replaces a copy is restored beside it first, checked,
    // and only then put in its place: a post that is no longer what the other
    // device had never touches the copy that is here.
    replace: async (localId, parts) => {
      const bundle = await scenario.bundleOf(parts);
      if (parts.pointer) {
        const beside = idOf(await api(fetchImpl, "/api/scenarios/import", { method: "POST", query: "?select=0", body: bundle }));
        const same = await sameAsReference(beside, JSON.parse(parts.pointer)).catch(() => false);
        await scenario.remove(beside).catch(() => {});
        if (!same) throw notTheSame();
      }
      await api(fetchImpl, `/api/scenarios/${encodeURIComponent(localId)}/import`, { method: "PUT", body: bundle });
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
    // The loaded game is never written under; the one being played is not read.
    busy: (localId) => (gameLoaded() && env.openGameId?.() === localId) || editorOpen("game", localId),
    readBusy: (localId) => gameInPlay() && env.openGameId?.() === localId,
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
    busy: (localId) => editorOpen("workshop", localId),
    readBusy: () => false,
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

  // The ones that are one of a kind: their stamp is their content (as
  // canonical JSON). `merge` (settings, keys) settles an incoming copy against
  // this device's (engine.js); `writeBusy` says when it must not be written.
  const single = (kind, policy, readValue, writeValue, { merge = null, isEmpty = null, writeBusy = () => false } = {}) => ({
    kind,
    policy,
    single: true,
    ...(merge ? { merge } : {}),
    ...(isEmpty ? { isEmpty } : {}),
    stampOf: canonicalJson,
    list: async () => {
      const value = await readValue();
      return [{ localId: kind, name: "", stamp: canonicalJson(value), value }];
    },
    busy: () => writeBusy(),
    readBusy: () => false,
    read: async (entry) => ({ meta: { name: "" }, parts: { value: canonicalJson(entry.value ?? (await readValue())) } }),
    create: async (parts) => {
      await writeValue(JSON.parse(parts.value || "null"));
      return kind;
    },
    replace: async (_localId, parts) => {
      await writeValue(JSON.parse(parts.value || "null"));
    },
    remove: async () => {},
  });

  // A failed read of the interface settings throws: the kind sits the run
  // out (engine.js), where an empty answer would sync as "no settings".
  const settings = single("settings", "newer",
    async () => ({ ui: (await api(fetchImpl, "/api/ui-settings")) ?? {}, local: readStorage(storage, SETTINGS_KEYS) }),
    async (value) => {
      if (value?.ui && typeof value.ui === "object") await api(fetchImpl, "/api/ui-settings", { method: "PUT", body: value.ui });
      writeStorage(storage, SETTINGS_KEYS, value?.local ?? {});
    },
    {
      merge: mergeSettings,
      isEmpty: (value) => !Object.keys(value?.ui ?? {}).length && !Object.keys(value?.local ?? {}).length,
      writeBusy: gameInPlay,
    });

  const keys = single("keys", "newer",
    async () => readStorage(storage, KEY_SETTINGS_KEYS),
    async (value) => writeStorage(storage, KEY_SETTINGS_KEYS, value ?? {}),
    {
      merge: mergeKeys,
      isEmpty: (value) => !(idList(value?.ai_connections ?? "[]")?.length),
      writeBusy: gameInPlay,
    });

  // Merged on the way in (the store merges every write: server/achievementProfile.js).
  const achievements = single("achievements", "merge",
    async () => api(fetchImpl, "/api/achievements"),
    async (value) => {
      await api(fetchImpl, "/api/achievements", { method: "PUT", body: value ?? {} });
      await env.onAchievementsChanged?.();
    },
    // Nothing unlocked or counted yet: not the account's first copy, and not
    // something of this device's own to ask about (status.js).
    { isEmpty: (value) => !["unlocked", "progress", "shares"].some((part) => Object.keys(value?.[part] ?? {}).length) });

  // Merged on the way in: the other device's mods join this one's (server/modLibrary.js).
  const mods = single("mods", "merge",
    async () => api(fetchImpl, "/api/mods"),
    async (value) => {
      const here = await api(fetchImpl, "/api/mods").catch(() => ({}));
      await api(fetchImpl, "/api/mods", { method: "PUT", body: mergeModLibraries(here, value ?? {}) });
      await env.onModsChanged?.();
    },
    { isEmpty: (value) => !Object.keys(value?.mods ?? {}).length, writeBusy: gameInPlay });

  // The AI keys stay out until the player has said they may go to this
  // account (status.js: a device that has keys, meeting an account for the
  // first time, asks).
  const all = [scenario, game, workshop, settings, keys, achievements, mods];
  return env.include?.keys === false ? all.filter((source) => source !== keys) : all;
};
