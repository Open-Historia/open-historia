/*! Open Historia — tests: a shared game's seats run no mod's sprites, and send its game side nothing © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/sharedSeats.test.js
//
// Review of 2026-12-08, asked: in a shared game, does every player run a mod's
// sprites, each seat's sendToGame / sendToMods queueing game-side programs that
// change the world once per seat? No. A shared game's programs run on its host's
// engine window alone (multiplayer/host/engineMain.js), which draws nothing; the
// game's pages (the host's own screen and every guest's) never start the
// programs' runtime (Game/GameUI/main.jsx), so they have no active mods and draw
// no sprites (SpriteLayer.jsx draws the active game's mods), and a message a
// sprite sends to a game side reaches none. These tests hold that.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

globalThis.BroadcastChannel = undefined;
const page = new EventTarget();
page.location = { origin: "http://localhost", href: "http://localhost/" };
globalThis.window = page;

const { sendStageMessageToGame, sendStageMessageToMods, stageWorldContext } = await import("./programRuntime.js");
const { getActiveGameMods } = await import("../mods/activeGameMods.js");

test("a page whose programs' runtime is not running (a shared game's seat) has no sprites, and its sprites' messages reach no game side", () => {
  assert.deepEqual(getActiveGameMods(), [], "no mod is active, so the sprites' layer draws none");
  assert.equal(sendStageMessageToGame("faith", "go"), false);
  assert.equal(sendStageMessageToMods("faith", "go"), false);
  assert.equal(stageWorldContext("faith"), null);
});

test("the game's page starts the programs only in a game of one player; the host's engine window runs a shared game's", () => {
  const main = fs.readFileSync(new URL("../../Game/GameUI/main.jsx", import.meta.url), "utf8");
  assert.match(main, /if \(!gameEntered \|\| !activeGame\?\.id \|\| sharedRole \|\| inSharedGame\(\)\) return undefined;\s+let stop = null;\s+let cancelled = false;\s+void import\("\.\.\/\.\.\/runtime\/language\/programRuntime\.js"\)/);
  const host = fs.readFileSync(new URL("../../multiplayer/host/engineMain.js", import.meta.url), "utf8");
  assert.match(host, /startProgramRuntime\(\{ id: campaign, shared: true, autoAnswer: true \}\)/);
  assert.equal(/SpriteLayer|ProgramOverlay/.test(host), false, "the engine window draws no sprites");
});
