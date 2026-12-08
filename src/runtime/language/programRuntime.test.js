/*! Open Historia — the open game's programs, started: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/programRuntime.test.js
//
// Needs a full install: runtimeStore.js -> gameState.js -> assets.js -> maplibre-gl.
//
// Review of 2026-12-03: the runtime read the game's documents from the store
// once, as soon as the mod library had loaded. The store reads a document only
// once something subscribes to it, so when no screen had asked for the game
// yet, the game started with no mods at all, silently (seen in a browser: the
// mod's buttons came on some openings and not on others).

import assert from "node:assert/strict";
import test from "node:test";

globalThis.BroadcastChannel = undefined;
const page = new EventTarget();
page.location = { origin: "http://localhost", href: "http://localhost/" };
globalThis.window = page;

const { blankMod, modSaveRecord, normalizeMod } = await import("./mods.js");
const mod = normalizeMod({ ...blankMod({ name: "Faith" }), interface: { buttons: [{ id: "pray", label: "Pray" }] } }).mod;

const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
globalThis.fetch = async (url) => {
  const text = String(url);
  if (text.endsWith("/api/mods")) return json({ version: 1, mods: { [mod.id]: mod }, order: [mod.id], enabled: [mod.id] });
  // The game's documents come a moment later than the mod library.
  await new Promise((resolve) => setTimeout(resolve, 30));
  if (/\/api\/runtime\/json\/game/.test(text)) return json({ id: "g1", country: "France", gameDate: "1900-01-01", startDate: "1900-01-01", round: 1, mods: [modSaveRecord(mod)] });
  if (/\/api\/runtime\/json\/world/.test(text)) return json({ countryStats: { France: { stability: 50 } } });
  if (/\/api\/runtime\/json\/(events|chat)/.test(text)) return json([]);
  return new Response("missing", { status: 404 });
};

const { setRuntimeAssetEndpoints } = await import("../assets.js");
const { __resetRuntimeStoreForTests } = await import("../runtimeStore.js");
const { getActiveGameMods } = await import("../mods/activeGameMods.js");
const { startProgramRuntime } = await import("./programRuntime.js");

const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));

test("a game opened before any screen has read its documents still runs its mods", async () => {
  __resetRuntimeStoreForTests();
  setRuntimeAssetEndpoints({ token: "g1" });
  const stop = startProgramRuntime({ id: "g1" });
  try {
    await settle();
    assert.deepEqual(getActiveGameMods().map((entry) => entry.name), ["Faith"]);
  } finally {
    stop();
    __resetRuntimeStoreForTests();
  }
});
