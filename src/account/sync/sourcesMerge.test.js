/*! Open Historia — settings and AI keys merge between devices; what waits for the game: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/sync/sourcesMerge.test.js
// review-2026-12-03/accounts-cloud.md I4, and accounts-client.md I3, M1 and
// M5: the real sources (sources.js) for settings and AI keys, two devices,
// one account on the real cloud Worker.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeKeys, mergeSettings } from "./sources.js";
import { createSources } from "./sources.js";
import { memoryStorage, setup } from "./syncHarness.js";

const connection = (id, apiKey, name = id) => ({ id, provider: "gemini", name, apiKey, endpoint: "", customParams: "", toolStrict: false, suggestedModel: "" });

// A device whose settings and keys are the real sources over its own storage
// and its own /api/ui-settings.
const keyDevice = (name, { connections = null, ui = {}, uiFails = false } = {}) => {
  const storage = memoryStorage();
  if (connections) storage.setItem("ai_connections", JSON.stringify(connections));
  const device = { name, storage, ui: { ...ui }, uiFails, inPlay: false, loaded: "" };
  const fetchImpl = async (path, init = {}) => {
    if (path === "/api/ui-settings") {
      if (device.uiFails) return new Response("{}", { status: 503 });
      if (init.method === "PUT") {
        device.ui = JSON.parse(init.body);
        return new Response("{}");
      }
      return new Response(JSON.stringify(device.ui));
    }
    return new Response("{}", { status: 404 });
  };
  device.sources = createSources({ fetch: fetchImpl, storage, gameInPlay: () => device.inPlay, gameLoaded: () => Boolean(device.loaded) })
    .filter((source) => source.kind === "settings" || source.kind === "keys");
  device.connections = () => JSON.parse(storage.getItem("ai_connections") || "[]");
  return device;
};

test("cloud I4: a new device with no AI keys that syncs first never empties the keys of the device that has them", async () => {
  const { engineFor } = await setup();
  const phone = keyDevice("Phone");
  const desktop = keyDevice("Desktop", { connections: [connection("c1", "sk-desk")], ui: { theme: "dark" } });
  await engineFor(phone).run();
  await engineFor(desktop).run();
  assert.deepEqual(desktop.connections().map((entry) => entry.apiKey), ["sk-desk"]);
  await engineFor(phone).run();
  assert.deepEqual(phone.connections().map((entry) => entry.apiKey), ["sk-desk"], "and the phone receives them");
  assert.equal(phone.ui.theme, "dark");
});

test("cloud I4: AI connections merge one by one: added on each side, removed on one, changed on one", async () => {
  const { engineFor } = await setup();
  const a = keyDevice("Desktop", { connections: [connection("c1", "k1"), connection("c2", "k2")] });
  const b = keyDevice("Phone");
  await engineFor(a).run();
  await engineFor(b).run();
  // A adds c3 and removes c2; B adds c4 and changes c1.
  a.storage.setItem("ai_connections", JSON.stringify([connection("c1", "k1"), connection("c3", "k3")]));
  b.storage.setItem("ai_connections", JSON.stringify([connection("c1", "k1-new"), connection("c2", "k2"), connection("c4", "k4")]));
  await engineFor(a).run();
  await engineFor(b).run();
  await engineFor(a).run();
  const keysOf = (device) => device.connections().map((entry) => `${entry.id}=${entry.apiKey}`).sort();
  assert.deepEqual(keysOf(b), ["c1=k1-new", "c3=k3", "c4=k4"]);
  assert.deepEqual(keysOf(a), keysOf(b));
});

test("cloud I4: a failed read of the interface settings sits the run out instead of syncing them empty", async () => {
  const { engineFor } = await setup();
  const a = keyDevice("Desktop", { ui: { theme: "dark", scale: 2 } });
  const b = keyDevice("Phone");
  await engineFor(a).run();
  await engineFor(b).run();
  b.uiFails = true;
  const outcome = await engineFor(b).run();
  assert.ok(outcome.notes.some((note) => note.unavailable === "settings"));
  await engineFor(a).run();
  assert.deepEqual(a.ui, { theme: "dark", scale: 2 });
});

test("cloud I4: both changed the same setting: the first to reach the server wins, the other is kept; kept copies are per kind", async () => {
  const { engineFor } = await setup();
  const a = keyDevice("Desktop", { ui: { theme: "dark" }, connections: [connection("c1", "k1")] });
  const b = keyDevice("Phone");
  await engineFor(a).run();
  await engineFor(b).run();
  a.ui.theme = "parchment";
  b.ui.theme = "grey";
  b.ui.scale = 3;
  await engineFor(a).run();
  const outcome = await engineFor(b).run();
  assert.deepEqual(b.ui, { theme: "parchment", scale: 3 }, "the other change of B is kept");
  assert.ok(outcome.notes.some((note) => note.replaced));
  const kept = JSON.parse(b.storage.getItem("oh:sync:replaced:v1"));
  assert.equal(kept[0].value.ui.theme, "grey");
  for (let index = 0; index < 5; index += 1) {
    a.ui.theme = `a${index}`;
    b.ui.theme = `b${index}`;
    await engineFor(a).run();
    await engineFor(b).run();
  }
  const settingsKept = JSON.parse(b.storage.getItem("oh:sync:replaced:v1")).filter((entry) => entry.kind === "settings");
  assert.equal(settingsKept.length, 3);
});

test("client M1: settings and keys are not written under a game being played; they wait for the menu", async () => {
  const { engineFor } = await setup();
  const a = keyDevice("Desktop", { ui: { theme: "dark" } });
  const b = keyDevice("Phone");
  await engineFor(a).run();
  await engineFor(b).run();
  a.ui.theme = "parchment";
  await engineFor(a).run();
  b.inPlay = true;
  const waiting = await engineFor(b).run();
  assert.equal(waiting.waiting, 1);
  assert.equal(b.ui.theme, "dark");
  b.inPlay = false;
  await engineFor(b).run();
  assert.equal(b.ui.theme, "parchment");
});

test("client I3: a scenario or Workshop map open in its editor is not written under", async () => {
  const open = new Map([["scenario", "s1"], ["workshop", "w1"]]);
  const sources = createSources({ fetch: async () => new Response("{}"), storage: memoryStorage(), editorOpen: (kind, id) => open.get(kind) === id });
  const byKind = new Map(sources.map((source) => [source.kind, source]));
  assert.equal(byKind.get("scenario").busy("s1"), true);
  assert.equal(byKind.get("scenario").busy("s2"), false);
  assert.equal(byKind.get("workshop").busy("w1"), true);
  assert.equal(byKind.get("game").busy("g1"), false);
  // Their saved copies can still be read and pushed.
  assert.equal(byKind.get("scenario").readBusy("s1"), false);
});

test("client M5: keys can be left out of sync until the player says yes", () => {
  const without = createSources({ fetch: async () => new Response("{}"), storage: memoryStorage(), include: { keys: false } });
  assert.ok(!without.some((source) => source.kind === "keys"));
  const all = createSources({ fetch: async () => new Response("{}"), storage: memoryStorage() });
  assert.ok(all.some((source) => source.kind === "keys"));
});

test("the merges are three-way, and lose nothing on a first meeting", () => {
  // A first meeting (no base): the union, the server's value where both set one.
  assert.deepEqual(mergeSettings({ base: null, local: { ui: { a: 1 }, local: { x: "1" } }, remote: { ui: { b: 2 }, local: { x: "2" } } }).value,
    { ui: { b: 2, a: 1 }, local: { x: "2" } });
  // Removed here, untouched there: removed.
  const removed = mergeKeys({ base: { api_provider: "gemini" }, local: {}, remote: { api_provider: "gemini" } });
  assert.deepEqual(removed.value, {});
  // Removed there, changed here: the change stays.
  const kept = mergeKeys({
    base: { ai_connections: JSON.stringify([connection("c1", "old")]) },
    local: { ai_connections: JSON.stringify([connection("c1", "new")]) },
    remote: { ai_connections: "[]" },
  });
  assert.deepEqual(JSON.parse(kept.value.ai_connections).map((entry) => entry.apiKey), ["new"]);
});
