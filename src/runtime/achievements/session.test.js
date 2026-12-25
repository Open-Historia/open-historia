/*! Open Historia — one game's achievements across readings: the tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/achievements/session.test.js
//
// What the page relies on (runtime.js): game_start once per game; a waiting
// script carried from one session to the next through the saved state; old
// saves and old scenarios loading as ever; a scenario's own achievements run
// beside the game's; a turn undone puts the achievements back; and the owner's
// two rulings: a shared game evaluates nothing and keeps nothing, and a game
// the cheats changed stops for good while what it unlocked stays.

import test from "node:test";
import assert from "node:assert/strict";

import { createAchievementSession } from "./session.js";
import { normalizeAchievement, scenarioAchievementsRecord } from "./definitions.js";
import { GLOBAL_VOID_FIELD, VOID_FIELD, voidMark } from "./eligibility.js";
import { createProfile, mapOf } from "./testKit.js";
import { addProgress, eq, field, gt, is, on, program, unlock, waitFor, yes } from "./build.js";

const define = (id, prog, extra = {}) => {
  const checked = normalizeAchievement({ id, title: id, description: "", category: "first-steps", icon: "star", program: prog, ...extra }, { source: "global" });
  assert.ok(checked.ok, JSON.stringify(checked.problems));
  return checked.def;
};

const START = define("start", program(on("game_start", unlock())));
const SEQUENCE = define("sequence", program(on("war_started", yes("involvesPlayer"),
  waitFor("treaty_signed", { filter: is("type", "peace_settlement"), within: 60 }),
  unlock())));
const SKIPS = define("skips", program(on("turn", addProgress(1))), { progress: { target: 10, scope: "game" } });
const GLOBALS = [START, SEQUENCE, SKIPS];

const catalog = mapOf({ France: 3, Spain: 3 });
const docsAt = (date, round, world = {}, extra = {}) => ({
  world: { wars: [], agreements: [], ...world },
  game: { country: "France", gameDate: date, startDate: "1900-01-01", round, ...extra },
  events: [],
  chats: [],
});
const WAR = { id: "w1", title: "The War", status: "active", sideA: ["France"], sideB: ["Spain"], startedDate: "1900-02-01" };
const PEACE = { id: "a1", type: "peace_settlement", status: "active", parties: ["France", "Spain"] };
const sessionFor = (profile, extra = {}) => createAchievementSession({
  game: { id: "g1", name: "Game", scenarioKey: "scn", scenarioName: "Test scenario", ...extra },
  profile,
  globals: GLOBALS,
  now: () => "2026-12-01T00:00:00.000Z",
});

test("game_start fires once per game: a later session does not start it again", () => {
  const profile = createProfile();
  const first = sessionFor(profile);
  const begun = first.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog });
  assert.equal(begun.mode, "on");
  assert.deepEqual(begun.result.unlocked.map((entry) => entry.key), ["global:start"]);
  const saved = JSON.parse(JSON.stringify(first.state()));
  assert.equal(saved.startedAt, "2026-12-01T00:00:00.000Z");

  const again = createProfile();
  const second = sessionFor(again);
  second.begin(docsAt("1900-01-01", 1), { savedState: saved, catalog });
  assert.equal(again.done.has("global:start"), false);
});

test("a waiting script is carried from one session to the next by the saved state", () => {
  const profile = createProfile();
  const first = sessionFor(profile);
  first.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog });
  first.update(docsAt("1900-02-01", 2, { wars: [WAR] }));
  const saved = JSON.parse(JSON.stringify(first.state()));
  assert.ok(Object.keys(saved.programs["global:sequence"].threads).length === 1, "the sequence waits");

  // The game is closed and opened again: a new session over the saved state.
  const second = sessionFor(profile);
  second.begin(docsAt("1900-02-01", 2, { wars: [WAR] }), { savedState: saved, catalog });
  const out = second.update(docsAt("1900-03-01", 3, { wars: [WAR], agreements: [PEACE] }));
  assert.ok(out.result.unlocked.some((entry) => entry.key === "global:sequence"));
});

test("an old save (no achievements file) and an old scenario (no achievements) load as ever", () => {
  const profile = createProfile();
  const session = sessionFor(profile);
  for (const savedState of [undefined, null, {}, "garbage"]) {
    const out = session.begin(docsAt("1900-01-01", 1), { savedState, catalog });
    assert.equal(out.mode, "on");
  }
  assert.deepEqual(session.scenario(), { list: [], rejected: [] });
});

test("a scenario's own achievements run beside the game's, by their own key; a bad one is reported, not run", () => {
  const profile = createProfile();
  const record = scenarioAchievementsRecord([
    { id: "big", title: "Big", description: "Hold five regions.", icon: "crown", program: program(on("region_gained", gt({ op: "regionCount", country: { op: "player" } }, 4), unlock())) },
    { id: "broken", title: "Broken", program: program(on("no_such_trigger", unlock())) },
  ]);
  const session = sessionFor(profile);
  session.begin(docsAt("1900-01-01", 1, { achievements: record }), { savedState: {}, catalog });
  assert.deepEqual(session.scenario().list.map((def) => def.id), ["big"]);
  assert.deepEqual(session.scenario().rejected.map((row) => row.id), ["broken"]);
  const out = session.update(docsAt("1900-02-01", 2, { achievements: record, regionOwnershipOverrides: { "SPA-1": "France", "SPA-2": "France" } }));
  assert.ok(out.result.unlocked.some((entry) => entry.key === "scenario:scn:big"));
});

test("a turn undone puts the achievements back as they stood when its round began", () => {
  const profile = createProfile();
  const session = sessionFor(profile);
  session.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog });
  session.update(docsAt("1900-02-01", 2));
  session.update(docsAt("1900-03-01", 3));
  assert.equal(session.state().programs["global:skips"].progress, 2);
  // Back to the start of round 2.
  assert.equal(session.rolledBack(docsAt("1900-02-01", 2)), true);
  assert.equal(session.state().programs["global:skips"].progress, 1);
  // The restored world is the new starting point: nothing it differs by counts.
  const out = session.update(docsAt("1900-02-01", 2));
  assert.equal(out.triggers.length, 0);
});

test("ruling 1: a shared game evaluates nothing, unlocks nothing and keeps no progress", () => {
  for (const options of [
    { docs: docsAt("1900-01-01", 1), liveShared: true },
    { docs: docsAt("1900-01-01", 1, { seatBoards: {} }), liveShared: false },
    { docs: docsAt("1900-01-01", 1, {}, { humanCountries: ["France", "Spain"] }), liveShared: false },
  ]) {
    const profile = createProfile();
    const session = sessionFor(profile);
    const out = session.begin(options.docs, { savedState: {}, catalog, liveShared: options.liveShared });
    assert.equal(out.mode, "shared");
    assert.equal(profile.done.size, 0);
    assert.deepEqual(session.state().programs, {});
    assert.equal(session.state().startedAt, undefined);
    const later = session.update(docsAt("1900-02-01", 2, { wars: [WAR] }), { liveShared: options.liveShared });
    assert.deepEqual(later.triggers, []);
    assert.equal(profile.done.size, 0);
  }
});

test("ruling 2: once the cheats change the world the game stops for good, and what it unlocked stays", () => {
  const profile = createProfile();
  const session = sessionFor(profile);
  session.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog });
  assert.ok(profile.done.has("global:start"));
  session.update(docsAt("1900-02-01", 2));
  const progressBefore = session.state().programs["global:skips"].progress;

  // A cheat marks the world.
  const marked = docsAt("1900-03-01", 3, { [VOID_FIELD]: voidMark({ by: "cheats", round: 2 }) });
  const out = session.update(marked);
  assert.equal(out.mode, "void");
  // The achievements file is not marked yet: the caller marks it through the one door.
  assert.equal(out.needsMark, true);
  // Nothing is evaluated from then on, even with the world's mark gone (a turn undone).
  session.voided(voidMark({ by: "cheats", round: 2 }));
  const after = session.update(docsAt("1900-04-01", 4, { wars: [WAR] }));
  assert.deepEqual(after.triggers, []);
  assert.equal(session.state().programs["global:skips"].progress, progressBefore);
  assert.ok(profile.done.has("global:start"), "an achievement unlocked before stays unlocked");

  // Reopened later: the mark in the saved state keeps it stopped.
  const saved = JSON.parse(JSON.stringify(session.state()));
  assert.ok(saved.void);
  const reopened = sessionFor(createProfile());
  assert.equal(reopened.begin(docsAt("1900-04-01", 4), { savedState: saved, catalog }).mode, "void");
});

test("ruling 2: a save the cheats changed before achievements existed is never evaluated", () => {
  const profile = createProfile();
  const session = sessionFor(profile);
  const out = session.begin(docsAt("1900-01-01", 1, { gmChanges: [{ kind: "territory", summary: "Annexed by hand.", round: 1 }] }), { savedState: {}, catalog });
  assert.equal(out.mode, "void");
  assert.equal(out.needsMark, true);
  assert.equal(profile.done.size, 0);
  assert.equal(eq(field("x"), 1).op, "=");
});

// Found in a real run of the web build: the game's own achievements are written
// by hand (build.js), and a variable declared with no starting value reached the
// engine unchecked, which threw as the game opened. Every achievement is now read
// through normalizeAchievement before it runs.
test("the game's own achievements are checked before they run: a variable with no starting value works", () => {
  const raw = {
    id: "raw", title: "Raw", description: "", category: "first-steps", icon: "star",
    program: program({ variables: [{ name: "count" }, { name: "seen", type: "set" }] }, on("turn", { op: "changeVar", name: "count", by: { op: "num", value: 1 } }, { op: "addToSet", name: "seen", item: { op: "text", value: "x" } })),
  };
  const profile = createProfile();
  const session = createAchievementSession({ game: { id: "g", scenarioKey: "s" }, profile, globals: [raw], now: () => "2026-12-01T00:00:00.000Z" });
  assert.doesNotThrow(() => session.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog }));
  session.update(docsAt("1900-02-01", 2));
  assert.deepEqual(session.state().programs["global:raw"].vars, { count: 1, seen: ["x"] });
});

test("every one of the game's own achievements runs through a session without throwing", async () => {
  const { GLOBAL_ACHIEVEMENTS } = await import("./globalAchievements.js");
  const { checkedGlobals } = await import("./session.js");
  assert.equal(checkedGlobals(GLOBAL_ACHIEVEMENTS).length, GLOBAL_ACHIEVEMENTS.length);
  const session = createAchievementSession({ game: { id: "g", scenarioKey: "s", scenarioName: "S" }, profile: createProfile() });
  assert.doesNotThrow(() => session.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog }));
  assert.doesNotThrow(() => session.update(docsAt("1901-02-01", 2, { wars: [WAR] })));
});

// The owner's third ruling (2026-12-03): a mod that changes the world ends the
// game's OWN achievements for good; the scenario's own still count.
test("a mod's mark: the game's own achievements stop, the scenario's run on, and it is never written away", () => {
  const scenarioOwn = { format: "oh-scenario-achievements", version: 1, list: [{ id: "own", title: "Own", program: program(on("turn", unlock())) }] };
  const profile = createProfile();
  const session = sessionFor(profile);
  const mark = voidMark({ by: "mod", mod: "Faith and Crowns", round: 1, date: "1900-01-01" });
  assert.deepEqual(mark, { by: "mod", round: 1, date: "1900-01-01", at: "", mod: "Faith and Crowns" });
  const begun = session.begin(docsAt("1900-01-01", 1, { achievements: scenarioOwn, [GLOBAL_VOID_FIELD]: mark }), { savedState: {}, catalog });
  assert.equal(begun.mode, "on");
  // game_start's global achievement is not run.
  assert.deepEqual(begun.result.unlocked, []);
  assert.equal(session.globalMark().mod, "Faith and Crowns");
  const turned = session.update(docsAt("1900-03-01", 2, { achievements: scenarioOwn, [GLOBAL_VOID_FIELD]: mark }));
  assert.deepEqual(turned.result.unlocked.map((entry) => entry.key), ["scenario:scn:own"]);
  assert.equal(profile.isUnlocked("global:skips"), false);
});

test("a mod's mark arriving mid-game stops the game's own from then on", () => {
  const profile = createProfile();
  const session = sessionFor(profile);
  session.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog });
  assert.equal(profile.isUnlocked("global:start"), true);
  const mark = voidMark({ by: "mod", mod: "Faith" });
  session.update(docsAt("1900-02-01", 2, { [GLOBAL_VOID_FIELD]: mark }));
  for (let round = 3; round < 15; round += 1) session.update(docsAt(`${1900 + round}-01-01`, round, { [GLOBAL_VOID_FIELD]: mark }));
  assert.equal(profile.isUnlocked("global:skips"), false);
  assert.equal(session.state().globalVoid.mod, "Faith");
});

// Review 2026-12-03, C1. Undo writes the restored world before it says so
// (oh:rolled-back), and the page's batch reads it first: the reading goes
// BACK in time, and its difference from the last is the undone turn in
// reverse (a region lost becomes a region gained). That reading is the
// rollback itself, never a turn: it runs nothing and puts back the checkpoint.
const CAPTURE = define("capture", program(on("region_gained", unlock())));
const RESTORATION = define("restoration", program(
  { variables: [{ name: "lost", type: "set" }] },
  on("region_lost", { op: "addToSet", name: "lost", item: field("region") }),
  on("region_gained", { op: "setHas", name: "lost", item: field("region") }, unlock()),
));
const undoSession = (profile, globals = [CAPTURE, RESTORATION]) => createAchievementSession({
  game: { id: "g-undo", name: "Game", scenarioKey: "scn", scenarioName: "Test scenario" }, profile, globals, now: () => "2026-12-01T00:00:00.000Z",
});

test("C1: an undone turn read before oh:rolled-back unlocks nothing: the backwards reading is the rollback", () => {
  const profile = createProfile();
  const session = undoSession(profile);
  session.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog });
  // The turn: Spain takes a French region.
  const turned = session.update(docsAt("1900-02-01", 2, { regionOwnershipOverrides: { "FRA-1": "Spain" } }));
  assert.ok(turned.triggers.some((trigger) => trigger.type === "region_lost"));
  assert.deepEqual(session.state().programs["global:restoration"].vars.lost, ["France 1"]);
  // Undo: the restored world reaches the page's batch first.
  const undone = session.update(docsAt("1900-01-01", 1));
  assert.deepEqual(undone.triggers, [], "the reversed turn is never heard");
  assert.deepEqual(undone.result.unlocked, []);
  assert.equal(profile.isUnlocked("global:capture"), false);
  assert.equal(profile.isUnlocked("global:restoration"), false);
  // The achievements are as they stood when round 1 began.
  assert.deepEqual(session.state().programs["global:restoration"].vars.lost, []);
  // oh:rolled-back arrives afterwards: nothing left to do, nothing unlocks.
  session.rolledBack(docsAt("1900-01-01", 1));
  assert.equal(profile.isUnlocked("global:capture"), false);
  // Play goes on from the restored world.
  const next = session.update(docsAt("1900-02-01", 2));
  assert.deepEqual(next.result.unlocked, []);
});

test("C1: a reading earlier in the same round (an Intervene's shorter turn) runs nothing either", () => {
  const profile = createProfile();
  const session = undoSession(profile);
  session.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog });
  session.update(docsAt("1900-03-01", 2, { regionOwnershipOverrides: { "FRA-1": "Spain" } }));
  const earlier = session.update(docsAt("1900-02-01", 2));
  assert.deepEqual(earlier.triggers, []);
  assert.equal(profile.isUnlocked("global:capture"), false);
  assert.equal(profile.isUnlocked("global:restoration"), false);
});

test("C1: a rollback past the kept checkpoints still runs nothing", () => {
  const profile = createProfile();
  const session = undoSession(profile);
  session.begin(docsAt("1900-01-01", 1, { regionOwnershipOverrides: { "FRA-1": "Spain" } }), { savedState: {}, catalog });
  session.update(docsAt("1900-02-01", 2, { regionOwnershipOverrides: { "FRA-1": "Spain" } }));
  // Back to round 1 (Spain held it) from a state whose checkpoints were lost.
  session.state().checkpoints = [];
  const back = session.update(docsAt("1899-12-01", 1, {}));
  assert.deepEqual(back.triggers, []);
  assert.equal(profile.isUnlocked("global:capture"), false);
});

// Review 2026-12-03, I1: what a turn added to a counter kept across games
// goes back with the turn when it is undone, so a turn played again counts
// once: winning one war five times by undo is one war won.
const CAREER = define("career", program(on("war_ended", is("result", "won"), addProgress(1))), { progress: { target: 5, scope: "profile" } });
const CHRONICLE = define("chronicle", program(on("turn", addProgress(1))), { progress: { target: 3, scope: "profile" } });
const PLACES = define("places", program(
  { variables: [{ name: "seen", scope: "profile", type: "set" }] },
  on("region_gained", { op: "addToSet", name: "seen", item: field("region") }),
));
const WON = { ...WAR, status: "ended", endedDate: "1900-02-01", outcome: { lost: ["Spain"], dissolved: [] } };
const careerSession = (profile, id = "g-career") => createAchievementSession({
  game: { id, name: "Game", scenarioKey: "scn", scenarioName: "Test scenario" }, profile, globals: [CAREER, CHRONICLE, PLACES], now: () => "2026-12-01T00:00:00.000Z",
});

test("I1: a war won, undone and won again five times is one war won", () => {
  const profile = createProfile();
  const session = careerSession(profile);
  session.begin(docsAt("1900-01-01", 1, { wars: [WAR] }), { savedState: {}, catalog });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    session.update(docsAt("1900-02-01", 2, { wars: [WON] }));
    assert.equal(profile.getProgress("global:career"), 1);
    // Undo, read by a batch or by oh:rolled-back, either way.
    if (attempt % 2) session.update(docsAt("1900-01-01", 1, { wars: [WAR] }));
    else session.rolledBack(docsAt("1900-01-01", 1, { wars: [WAR] }));
    assert.equal(profile.getProgress("global:career"), 0, "the undone war is taken back from the count");
  }
  assert.equal(profile.isUnlocked("global:career"), false);
  // Undo then Retry: the time skip counts once.
  session.update(docsAt("1900-02-01", 2, { wars: [WAR] }));
  session.update(docsAt("1900-01-01", 1, { wars: [WAR] }));
  session.update(docsAt("1900-02-01", 2, { wars: [WAR] }));
  assert.equal(profile.getProgress("global:chronicle"), 1);
});

test("I1: a set kept across games loses what an undone turn added to it", () => {
  const profile = createProfile();
  const session = careerSession(profile);
  session.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog });
  session.update(docsAt("1900-02-01", 2, { regionOwnershipOverrides: { "SPA-1": "France" } }));
  assert.deepEqual(profile.getVar("global:places", "seen"), ["Spain 1"]);
  session.update(docsAt("1900-01-01", 1));
  session.update(docsAt("1900-02-01", 2, { regionOwnershipOverrides: { "SPA-2": "France" } }));
  assert.deepEqual(profile.getVar("global:places", "seen"), ["Spain 2"]);
});

test("I1: counts kept across games add up from game to game, and a copied save brings no count of its own", () => {
  const profile = createProfile();
  const first = careerSession(profile, "g-first");
  first.begin(docsAt("1900-01-01", 1, { wars: [WAR] }), { savedState: {}, catalog });
  first.update(docsAt("1900-02-01", 2, { wars: [WON] }));
  const saved = JSON.parse(JSON.stringify(first.state()));
  // The same game opened again: its share is the same share.
  const again = careerSession(profile, "g-first");
  again.begin(docsAt("1900-02-01", 2, { wars: [WON] }), { savedState: saved, catalog });
  assert.equal(profile.getProgress("global:career"), 1);
  // A copy of the save is another game: what the original counted is not counted twice.
  const copy = careerSession(profile, "g-copy");
  copy.begin(docsAt("1900-02-01", 2, { wars: [WON] }), { savedState: saved, catalog });
  copy.update(docsAt("1900-03-01", 3, { wars: [WON] }));
  assert.equal(profile.getProgress("global:career"), 1);
  assert.equal(profile.getProgress("global:chronicle"), 2, "the copy's own turn counts");
  // Another game's war adds to it.
  const second = careerSession(profile, "g-second");
  second.begin(docsAt("1900-01-01", 1, { wars: [WAR] }), { savedState: {}, catalog });
  second.update(docsAt("1900-02-01", 2, { wars: [WON] }));
  assert.equal(profile.getProgress("global:career"), 2);
});

test("I1: an old profile's counts carry on, with this game's added on top", () => {
  const profile = createProfile({ profile: { progress: { "global:career": 4 } } });
  const session = careerSession(profile);
  session.begin(docsAt("1900-01-01", 1, { wars: [WAR] }), { savedState: {}, catalog });
  const out = session.update(docsAt("1900-02-01", 2, { wars: [WON] }));
  assert.deepEqual(out.result.unlocked.map((entry) => entry.key), ["global:career"]);
  assert.equal(profile.getProgress("global:career"), 5);
});

// Review 2026-12-03, I2: the player's country taking a new name is "A New
// Name", never "Spoils of War", and not another country played.
test("I2: a rename unlocks A New Name, takes no region and counts no other country", async () => {
  const { GLOBAL_ACHIEVEMENTS } = await import("./globalAchievements.js");
  const pick = (...ids) => GLOBAL_ACHIEVEMENTS.filter((def) => ids.includes(def.id));
  const profile = createProfile();
  const session = createAchievementSession({
    game: { id: "g-rename", scenarioKey: "scn", scenarioName: "S" }, profile,
    globals: pick("war-capture", "war-gain-tenth", "secret-new-name", "var-hats"), now: () => "2026-12-01T00:00:00.000Z",
  });
  session.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog });
  const renamed = {
    regionOwnershipOverrides: { "FRA-1": "French Republic", "FRA-2": "French Republic", "FRA-3": "French Republic" },
    polityOverrides: { "French Republic": { name: "French Republic", formerNames: ["France"] } },
  };
  const out = session.update(docsAt("1900-02-01", 2, renamed, { country: "French Republic" }));
  assert.deepEqual(out.result.unlocked.map((entry) => entry.key), ["global:secret-new-name"]);
  assert.deepEqual(profile.getVar("global:var-hats", "countries"), ["France"]);
});

// Review 2026-12-03, I3: game_start is per program. A program changed by an
// update (its waiting threads start afresh) or added by one hears it when the
// game is next opened; the others do not hear it again.
test("I3: a changed or new program that starts on game_start starts again in an existing save", () => {
  const warCount = { op: "warCount", country: { op: "player" } };
  const fronts = (count) => define("fronts", program(on("game_start", { op: "waitUntil", cond: { op: ">=", a: warCount, b: { op: "num", value: count } } }, unlock())));
  const added = define("added", program(on("game_start", unlock())));
  const profile = createProfile();
  const sessionWith = (globals) => createAchievementSession({ game: { id: "g-i3", scenarioKey: "scn", scenarioName: "S" }, profile, globals, now: () => "2026-12-01T00:00:00.000Z" });
  const first = sessionWith([START, fronts(3)]);
  first.begin(docsAt("1900-01-01", 1), { savedState: {}, catalog });
  assert.equal(Object.keys(first.state().programs["global:fronts"].threads).length, 1);
  const saved = JSON.parse(JSON.stringify(first.state()));
  profile.done.delete("global:start");

  // An update changes the program and adds another.
  const second = sessionWith([START, fronts(2), added]);
  const begun = second.begin(docsAt("1900-02-01", 2), { savedState: saved, catalog });
  assert.deepEqual(begun.result.unlocked.map((entry) => entry.key), ["global:added"]);
  assert.equal(profile.isUnlocked("global:start"), false, "an unchanged program does not hear game_start again");
  assert.equal(Object.keys(second.state().programs["global:fronts"].threads).length, 1, "the changed program waits again");
  const WAR2 = { ...WAR, id: "w2", sideB: ["Spain"] };
  const out = second.update(docsAt("1900-03-01", 3, { wars: [WAR, WAR2] }));
  assert.ok(out.result.unlocked.some((entry) => entry.key === "global:fronts"));
  // game_start of an existing save says it is not a new game.
  const spy = define("spy", program(on("game_start", { op: "if", cond: { op: "field", name: "fresh" }, then: [unlock()], else: [] })));
  sessionWith([START, fronts(2), added, spy]).begin(docsAt("1900-03-01", 3), { savedState: JSON.parse(JSON.stringify(second.state())), catalog });
  assert.equal(profile.isUnlocked("global:spy"), false);
});

// --- Review of 2026-12-07, M1: a world-changing mod's ruling is decided where it is known ---

test("M1: a new game made with a world-changing mod never runs the game's own achievements, mark written or not", () => {
  const profile = createProfile();
  const scenarioDef = { id: "local", title: "Local", description: "", category: "first-steps", icon: "star", program: program(on("game_start", unlock())) };
  const session = sessionFor(profile);
  // The first opening: the mods' runtime has not written its mark yet, into the world or the file.
  const docs = docsAt("1900-01-01", 1, { achievements: scenarioAchievementsRecord([scenarioDef]) }, {
    mods: [{ id: "faith", name: "Faith and Crowns", version: "1.0", hash: "h", blocksGlobal: true }, { id: "looks", name: "Looks", version: "1.0", hash: "h", blocksGlobal: false }],
  });
  const begun = session.begin(docs, { savedState: {}, catalog });
  assert.equal(begun.mode, "on");
  assert.deepEqual(begun.result.unlocked.map((entry) => entry.key), ["scenario:scn:local"], "the scenario's own still count");
  assert.equal(profile.isUnlocked("global:start"), false);
  assert.equal(session.globalMark().by, "mod");
  assert.equal(session.globalMark().mod, "Faith and Crowns", "it names the mod, not one that only shows things");
});

test("M1: so does a game of a scenario whose own mod changes the world, before the game has recorded it", () => {
  const changer = { format: "oh-mod", formatVersion: 1, id: "plague", name: "The Plague", version: "1.0", author: "", description: "", icon: "gear", stats: [], aiRules: [], panels: [],
    programs: [{ id: "main", name: "Main", program: { format: "oh-mod-program", version: 1, variables: [], scripts: [{ when: { trigger: "turn" }, do: [{ op: "changeStat", country: { op: "player" }, stat: { op: "text", value: "stability" }, by: { op: "num", value: -1 } }] }] } }] };
  const profile = createProfile();
  const session = sessionFor(profile);
  const world = { scenarioMods: { format: "oh-scenario-mods", version: 1, list: [changer] } };
  const begun = session.begin(docsAt("1900-01-01", 1, world), { savedState: {}, catalog });
  assert.deepEqual(begun.result.unlocked, []);
  assert.equal(session.globalMark().mod, "The Plague");
  // A game with mods that only show things earns everything.
  const free = createProfile();
  const other = sessionFor(free);
  other.begin(docsAt("1900-01-01", 1, {}, { mods: [{ id: "looks", name: "Looks", version: "1.0", hash: "h", blocksGlobal: false }] }), { savedState: {}, catalog });
  assert.equal(free.isUnlocked("global:start"), true);
  assert.equal(other.globalMark(), null);
});

test("M1: a mod added to a running game's record is the mark from the next reading on", () => {
  const profile = createProfile({ unlocked: ["global:start"] });
  const session = sessionFor(profile);
  session.begin(docsAt("1900-01-01", 1), { savedState: { startedAt: "x" }, catalog });
  assert.equal(session.globalMark(), null);
  session.update(docsAt("1900-02-01", 2, {}, { mods: [{ id: "faith", name: "Faith", version: "1.0", hash: "h", blocksGlobal: true }] }));
  assert.equal(session.globalMark().mod, "Faith");
  assert.equal(session.state().globalVoid.by, "mod");
  const mods = [{ id: "faith", name: "Faith", version: "1.0", hash: "h", blocksGlobal: true }];
  for (let round = 3; round < 16; round += 1) session.update(docsAt(`${1900 + round}-01-01`, round, {}, { mods }));
  assert.equal(profile.isUnlocked("global:skips"), false, "the game's own are no longer run");
});
