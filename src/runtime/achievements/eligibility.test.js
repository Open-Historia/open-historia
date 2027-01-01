/*! Open Historia — which games earn achievements: the tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/achievements/eligibility.test.js
//
// The owner's two rulings (2026-12-01), pinned:
//   1. Multiplayer has no achievements at all: a game being shared, or a save
//      that was a shared game, is never eligible.
//   2. Cheats mean no achievements: the first change made outside the
//      simulation marks the game for good, and every way to make one goes
//      through one door (cheatMark.js). The Cheats panel takes every writer
//      it uses from that door; the admin unit seam and the game editor call it.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { VOID_FIELD, achievementEligibility, earlierCheatMark, isSharedGameSave, voidMark, voidMarkOf, withVoidMark } from "./eligibility.js";
import { markingWriters } from "./cheatMark.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const source = (file) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

test("a single-player game with no mark earns achievements", () => {
  assert.deepEqual(achievementEligibility({ game: { country: "France" }, world: {}, state: {} }), { eligible: true });
});

test("ruling 1: a shared game, live or saved, earns none", () => {
  assert.equal(achievementEligibility({ game: { country: "France" }, world: {}, liveShared: true }).reason, "shared");
  assert.equal(isSharedGameSave({ game: { country: "France", humanCountries: ["France", "Spain"] } }), true);
  // The host's own country alone in the list is single player.
  assert.equal(isSharedGameSave({ game: { country: "France", humanCountries: ["France"] } }), false);
  assert.equal(isSharedGameSave({ world: { seatBoards: {} } }), true);
  assert.equal(isSharedGameSave({ world: { seatsHeld: { orders: [] } } }), true);
  // Shared wins over a cheat mark: the reason the screen gives is the shared game.
  assert.equal(achievementEligibility({ world: { [VOID_FIELD]: voidMark() }, liveShared: true }).reason, "shared");
});

test("ruling 2: a mark in the achievements file or the world makes a game ineligible", () => {
  const mark = voidMark({ by: "cheats", round: 4, date: "1939-09-01", at: "2026-12-01T00:00:00.000Z" });
  assert.deepEqual(achievementEligibility({ world: {}, state: { void: mark } }), { eligible: false, reason: "void", mark });
  assert.equal(achievementEligibility({ world: { [VOID_FIELD]: mark }, state: {} }).reason, "void");
  // The file's mark holds when a turn undone took the world's away.
  assert.equal(voidMarkOf({ world: {}, state: { void: mark } }).round, 4);
});

test("ruling 2: a save changed by the cheats before achievements existed is marked", () => {
  assert.equal(earlierCheatMark({}), null);
  for (const world of [
    { gmChanges: [{ kind: "territory", summary: "x", round: 2, date: "1900-02-01" }] },
    { gmAudit: [{ id: "audit-1" }] },
    { simulationReminders: [{ id: "r1", text: "The bridge is down." }] },
  ]) {
    const mark = earlierCheatMark(world);
    assert.equal(mark?.by, "earlier-cheats");
    assert.equal(achievementEligibility({ world }).eligible, false);
  }
});

test("a mark is written once and never replaced", () => {
  const first = withVoidMark({ a: 1 }, voidMark({ by: "cheats", round: 2 }));
  const again = withVoidMark(first, voidMark({ by: "game-editor", round: 9 }));
  assert.equal(again, first);
  assert.equal(again[VOID_FIELD].round, 2);
  assert.equal(voidMark({ by: "something else" }).by, "cheats");
});

test("ruling 2: every marking writer marks once its write lands, and a failed write marks nothing", async () => {
  const marks = [];
  const mark = async (by) => { marks.push(by); };
  const writes = [];
  const writers = markingWriters({
    writeWorldState: async (world) => { writes.push(world); return world; },
    failing: async () => { throw new Error("disk full"); },
  }, "cheats", { mark });
  assert.deepEqual(await writers.writeWorldState({ x: 1 }), { x: 1 });
  assert.deepEqual(marks, ["cheats"]);
  await assert.rejects(writers.failing(), /disk full/);
  assert.deepEqual(marks, ["cheats"]);
});

test("ruling 2: the Cheats panel writes only through the marking writers", () => {
  const text = source("src/Game/GameUI/cheats.jsx");
  // Every writer it imports is imported under an Unmarked name...
  for (const name of ["writeWorldState", "mutateWorldState", "writeEventsState", "writeGameData", "writeJson", "applyGameMasterPreview", "rollBackToSnapshot", "switchPlayerControl"]) {
    assert.match(text, new RegExp(`${name} as ${name}Unmarked`), `${name} is imported unmarked`);
    // ...used nowhere but in the one markingWriters call.
    const uses = text.split(`${name}Unmarked`).length - 1;
    assert.equal(uses, 2, `${name}Unmarked appears only in its import and the markingWriters call`);
  }
  assert.match(text, /markingWriters\(\{/);
  // And it writes nothing else: no other store writer is imported.
  for (const other of ["mutateCanonicalTurnState", "writeCanonicalTurnState", "mutateRuntimeDocument", "mutateFlagsState", "saveGame", "uploadScenarioAsset"]) {
    assert.doesNotMatch(text, new RegExp(`\\b${other}\\b`), `cheats.jsx must not write through ${other}`);
  }
});

test("ruling 2: the hand edit of a unit and the game editor go through the door", () => {
  const units = source("src/Game/Map/unitsController.js");
  const admin = units.slice(units.indexOf("export const updateUnitAdmin"), units.indexOf("export const placeUnitAdmin"));
  assert.match(admin, /await markAchievementsVoid\("cheats"\)/);
  assert.match(units.slice(units.indexOf("export const placeUnitAdmin")), /return updateUnitAdmin\(/);
  const library = source("src/Game/GameUI/libraryBar.jsx");
  assert.match(library, /markAchievementsVoid\("game-editor", \{ gameId: editorDetails\.game\.id \}\)/);
  // The debug console only reads.
  const consoleText = source("src/Game/GameUI/debugConsole.jsx");
  assert.doesNotMatch(consoleText, /\b(writeWorldState|mutateWorldState|writeGameData|writeEventsState|writeJson)\b/);
});

test("ruling 1: the game shell starts no achievements in a shared game and hides their entry and toast", () => {
  const main = source("src/Game/GameUI/main.jsx");
  assert.match(main, /if \(!gameEntered \|\| !activeGame\?\.id \|\| sharedRole \|\| inSharedGame\(\)\) return undefined;\n\s+let stop = null;/);
  assert.match(main, /onOpenAchievements=\{sharedRole \|\| !gameEntered \? undefined :/);
  assert.match(main, /<AchievementToast hidden=\{Boolean\(sharedRole\) \|\| !gameEntered \|\| showGameLoading \|\| showApiPrompt \|\| readingWarReport\}/);
  assert.match(main, /<LazyAfterActionReports onReading=\{setReadingWarReport\}/);
});

// Review 2026-12-03, I5: a cheat's write reaches the store before its mark
// does, and a batch in between would run the cheated world. The achievements
// are suspended (at once, on the page) BEFORE the write; the mark follows it.
test("I5: a marking writer suspends the achievements before it writes", async () => {
  const order = [];
  const writers = markingWriters({
    writeWorldState: async () => { order.push("write"); },
    failing: async () => { order.push("write"); throw new Error("disk full"); },
  }, "cheats", { mark: async () => { order.push("mark"); }, suspend: () => order.push("suspend") });
  await writers.writeWorldState({});
  assert.deepEqual(order, ["suspend", "write", "mark"]);
  order.length = 0;
  await assert.rejects(writers.failing(), /disk full/);
  // A write that fails marks nothing; the open game stays suspended for this session.
  assert.deepEqual(order, ["suspend", "write"]);
});

test("I5: the unit admin seam and the game editor suspend before they write", () => {
  const units = source("src/Game/Map/unitsController.js");
  const admin = units.slice(units.indexOf("export const updateUnitAdmin"));
  assert.ok(admin.indexOf("suspendAchievements()") >= 0 && admin.indexOf("suspendAchievements()") < admin.indexOf("await "), "updateUnitAdmin suspends before its first write");
  const editor = source("src/Game/GameUI/libraryBar.jsx");
  const save = editor.indexOf("const details = await saveGame(editorDetails.game.id");
  const suspend = editor.lastIndexOf('suspendAchievements({ by: "game-editor", gameId: editorDetails.game.id })', save);
  assert.ok(suspend > 0 && save - suspend < 2000, "the game editor suspends before it saves a moved country or date");
});
