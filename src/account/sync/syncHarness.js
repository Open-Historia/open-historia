/*! Open Historia — two devices and one account on the real cloud Worker, for the sync tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Not a test file itself: engine.test.js and engineSafety.test.js build on it.
// Devices are in-memory libraries, each with its own sync state; the account
// is on the cloud Worker's own handler (D1 as SQLite, R2 in memory).

import { handleRequest } from "../../../cloud/src/index.js";
import { fakeCtx, fakeEnv } from "../../../cloud/test/fakeCloud.js";
import { makeAccount } from "../../../cloud/test/helpers.js";
import { newVaultKey, vaultKeys } from "../crypto.js";
import { CloudError } from "../session.js";
import { createSyncEngine } from "./engine.js";
import { cloudSyncRemote, decodeFrames } from "./remote.js";

export const memoryStorage = () => {
  const map = new Map();
  return { getItem: (key) => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key), map };
};

// What the Worker is asked, the way session.js's cloudRequest would ask it.
export const requester = (env, token, log) => async (path, { method = "GET", body, raw = false } = {}) => {
  const ctx = fakeCtx();
  const binary = body instanceof Uint8Array;
  // A commit that carries its pack is logged as what it says (`body`) and how
  // much it carries (`pack`: the pack's bytes); `uploaded` is what any
  // request stores.
  let said = body;
  let pack = 0;
  if (binary && path === "/v1/sync/commit") {
    const frames = decodeFrames(body);
    said = JSON.parse(new TextDecoder().decode(frames[0].bytes));
    pack = frames[1].bytes.length;
  } else if (binary) pack = body.length;
  log?.push({ path, bytes: binary ? body.length : body ? JSON.stringify(body).length : 0, body: said, pack });
  // A test can make a commit fail as a dropped connection would.
  if (path === "/v1/sync/commit") log?.onCommit?.();
  const response = await handleRequest(new Request(`https://api.example.test${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": binary ? "application/octet-stream" : "application/json" } : {}) },
    body: body === undefined ? undefined : binary ? body : JSON.stringify(body),
  }), env, ctx);
  await ctx.settle();
  if (raw && response.ok) return response;
  const data = await response.json();
  if (!response.ok) throw new CloudError(response.status, data.error, data.message, data);
  return data;
};

// A library of games on one device, in the shape sources.js reads and writes.
export const makeDevice = (name) => {
  const games = new Map();
  const settings = { value: { ui: { theme: "dark" } } };
  let stampClock = 0;
  const stamp = () => `t${(stampClock += 1)}`;
  const device = {
    name,
    games,
    settings,
    // Loaded (behind the menu or in play): never written under.
    openGame: "",
    // Being played right now: not even read.
    playing: "",
    storage: memoryStorage(),
    save: (id, gameName, world) => games.set(id, { name: gameName, world, stamp: stamp() }),
  };
  const game = {
    kind: "game",
    policy: "copy",
    list: async () => [...games].map(([localId, entry]) => ({ localId, name: entry.name, stamp: entry.stamp })),
    busy: (localId) => device.openGame === localId || device.playing === localId,
    readBusy: (localId) => device.playing === localId,
    read: async (entry) => {
      const stored = games.get(entry.localId);
      return { meta: { name: stored.name, scenarioId: "" }, parts: { head: JSON.stringify({ game: { name: stored.name } }), "data.world": JSON.stringify(stored.world) } };
    },
    create: async (parts) => {
      const head = JSON.parse(parts.head);
      let id = head.game.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      while (games.has(id)) id += "-2";
      games.set(id, { name: head.game.name, world: JSON.parse(parts["data.world"]), stamp: stamp() });
      return id;
    },
    replace: async (localId, parts) => {
      games.set(localId, { name: JSON.parse(parts.head).game.name, world: JSON.parse(parts["data.world"]), stamp: stamp() });
    },
    remove: async (localId) => {
      games.delete(localId);
    },
    copyName: (gameName, from) => `${gameName} (from ${from})`,
  };
  const settingsSource = {
    kind: "settings",
    policy: "newer",
    single: true,
    list: async () => [{ localId: "settings", name: "", stamp: JSON.stringify(settings.value), value: settings.value }],
    busy: () => false,
    read: async () => ({ meta: { name: "" }, parts: { value: JSON.stringify(settings.value) } }),
    create: async (parts) => {
      settings.value = JSON.parse(parts.value);
      return "settings";
    },
    replace: async (_id, parts) => {
      settings.value = JSON.parse(parts.value);
    },
    remove: async () => {},
  };
  device.sources = [game, settingsSource];
  return device;
};

export const setup = async (overrides = {}) => {
  const env = fakeEnv({ OH_SYNC_QUOTA_MB: "50", OH_SYNC_MAX_ITEM_MB: "20", ...overrides });
  const account = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const keys = vaultKeys(newVaultKey());
  const log = [];
  const engineFor = (device) => createSyncEngine({
    sources: device.sources,
    remote: cloudSyncRemote(requester(env, account.token, log)),
    keys,
    device: device.name,
    storage: device.storage,
    stateKey: "state",
  });
  return { env, account, keys, log, engineFor };
};

