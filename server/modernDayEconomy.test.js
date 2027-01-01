/*! Open Historia — Modern Day on desktop, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("the desktop store seeds the built-in scenario without changing its source or reseeding copies", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-opening-economy-"));
  process.env.OH_DATA_DIR = dir;
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = await import("./libraryStore.js");
  const id = store.createGame({ name: "Modern Day", scenarioId: "default", gamePatch: { country: "Portugal" } }).game.id;
  const world = store.getGameDetails(id).data.world;
  assert.equal(Object.keys(world.countryStats).length, 202);
  assert.equal(world.countryStats.Portugal.economy.gdpGrowth, 2.004);
  assert.equal(store.getScenarioDetails("default").data.world.countryStats, undefined);
  world.countryStats.Portugal.economy.gdpGrowth = 0;
  delete world.countryStats.Spain;
  fs.writeFileSync(path.join(dir, "games", id, "world.json"), JSON.stringify(world));
  const copy = store.createGame({ name: "Copy", seedGameId: id }).game.id;
  assert.deepEqual(store.getGameDetails(copy).data.world.countryStats, world.countryStats);
});
