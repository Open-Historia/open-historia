/*! Open Historia — achievements watching the open game: the tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/achievements/runtime.test.js
//
// The page's side (runtime.js) with its reads and writes handed in: a store of
// the game's documents, a file for its achievements, and the page's events.
// The clock is stepped by hand.

import test, { mock } from "node:test";
import assert from "node:assert/strict";

import { startAchievementRuntime } from "./runtime.js";
import { normalizeAchievement } from "./definitions.js";
import { createProfile, mapOf } from "./testKit.js";
import { field, on, program, unlock } from "./build.js";

const define = (id, prog) => {
  const checked = normalizeAchievement({ id, title: id, description: "", category: "first-steps", icon: "star", program: prog }, { source: "global" });
  assert.ok(checked.ok, JSON.stringify(checked.problems));
  return checked.def;
};
const CAPTURE = define("capture", program(on("region_gained", unlock())));
const RESTORATION = define("restoration", program(
  { variables: [{ name: "lost", type: "set" }] },
  on("region_lost", { op: "addToSet", name: "lost", item: field("region") }),
  on("region_gained", { op: "setHas", name: "lost", item: field("region") }, unlock()),
));
const catalog = mapOf({ France: 3, Spain: 3 });

const docsAt = (date, round, world = {}) => ({
  world: { wars: [], agreements: [], ...world },
  game: { country: "France", gameDate: date, startDate: "1900-01-01", round },
  events: [],
  chat: [],
});

// A page in miniature: its store, its achievements file, its events.
const page = ({ globals = [CAPTURE, RESTORATION], profile = createProfile(), gameId = "g1" } = {}) => {
  const values = new Map();
  const subscribers = new Map();
  const file = { value: {}, writes: 0 };
  const events = new EventTarget();
  const put = (docs) => {
    for (const [key, value] of Object.entries(docs)) {
      values.set(key, value);
      for (const listener of subscribers.get(key) ?? []) listener();
    }
  };
  const io = {
    value: (key) => values.get(key),
    subscribe: (key, listener) => {
      subscribers.set(key, [...(subscribers.get(key) ?? []), listener]);
      return () => subscribers.set(key, (subscribers.get(key) ?? []).filter((entry) => entry !== listener));
    },
    readState: async () => file.value,
    writeState: async (mutator) => {
      file.writes += 1;
      file.value = mutator(file.value);
    },
    loadProfile: async () => null,
    profile: () => profile,
    regions: async () => catalog,
    liveShared: () => false,
    markVoid: async () => true,
    rememberScenario: () => {},
    events,
  };
  return { io, put, file, events, profile, start: (extra = {}) => startAchievementRuntime({ id: gameId, name: "Game", scenarioKey: "", ...extra }, { io: { ...io, ...(extra.io ?? {}) }, session: { globals, now: () => "2026-12-03T00:00:00.000Z" } }) };
};

const settle = async () => {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setImmediate(resolve));
};

test("C1: oh:rolled-back is taken at once, so the batch the restored documents scheduled hears no reversed turn", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const p = page();
  p.put(docsAt("1900-01-01", 1));
  const stop = p.start();
  mock.timers.tick(400);
  await settle();
  // The turn: Spain takes a French region.
  p.put(docsAt("1900-02-01", 2, { regionOwnershipOverrides: { "FRA-1": "Spain" } }));
  mock.timers.tick(400);
  // Undo: the restored documents reach the store, then the event says so.
  p.put(docsAt("1900-01-01", 1));
  p.events.dispatchEvent(new Event("oh:rolled-back"));
  mock.timers.tick(2000);
  await settle();
  assert.equal(p.profile.isUnlocked("global:capture"), false);
  assert.equal(p.profile.isUnlocked("global:restoration"), false);
  // An Intervene's shorter turn lands on the restored state: counted from there.
  p.put(docsAt("1900-01-15", 2));
  mock.timers.tick(400);
  assert.equal(p.profile.isUnlocked("global:capture"), false);
  stop();
});

test("I5: a suspended game runs no batch, even one already scheduled", async (t) => {
  const { ACHIEVEMENTS_SUSPEND_EVENT } = await import("./events.js");
  const { getAchievementStatus } = await import("./runtime.js");
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const p = page();
  p.put(docsAt("1900-01-01", 1));
  const stop = p.start();
  mock.timers.tick(400);
  await settle();
  // The cheat's write lands, a batch is scheduled; the suspension came first.
  p.events.dispatchEvent(new CustomEvent(ACHIEVEMENTS_SUSPEND_EVENT, { detail: { by: "cheats" } }));
  p.put(docsAt("1900-01-01", 1, { regionOwnershipOverrides: { "SPA-1": "France" } }));
  mock.timers.tick(2000);
  assert.equal(p.profile.isUnlocked("global:capture"), false);
  assert.equal(getAchievementStatus().mode, "void");
  // Nothing was written that marks the file: the mark is the cheat's own door.
  assert.equal(p.file.value.void, undefined);
  stop();
});

// Review 2026-12-03, I8: switching games rotates the runtime's addresses
// before the old game's runtime is stopped. Nothing of the old game is then
// written into the new game's file, nothing it waited to write is lost, and
// the new game's documents are never read as the old game's next turn.
test("I8: a game left right after a turn writes its own file, never the next game's", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const files = new Map([["old", {}], ["new", { startedAt: "2026-01-01T00:00:00.000Z", programs: {} }]]);
  let active = "old";
  const p = page();
  p.put(docsAt("1900-01-01", 1));
  const stop = p.start({ io: {
    gameUrl: () => active,
    readState: async () => files.get(active),
    // As mutateRuntimeDocument: the file of the game active when the write is made.
    writeState: async (mutator) => { const url = active; files.set(url, mutator(files.get(url))); },
  } });
  mock.timers.tick(400);
  await settle();
  // A turn lands: Spain takes a French region.
  p.put(docsAt("1900-02-01", 2, { regionOwnershipOverrides: { "FRA-1": "Spain" } }));
  mock.timers.tick(400);
  await settle();
  // The player opens another game at once: the addresses move, its documents load...
  active = "new";
  p.put(docsAt("1950-01-01", 7, { regionOwnershipOverrides: { "SPA-1": "France" } }));
  mock.timers.tick(400);
  await settle();
  // ...and only then is the old game's runtime stopped.
  stop();
  await settle();
  assert.deepEqual(files.get("new"), { startedAt: "2026-01-01T00:00:00.000Z", programs: {} }, "the new game's file is untouched");
  assert.deepEqual(files.get("old").programs["global:restoration"].vars.lost, ["France 1"], "the old game kept its turn");
  assert.equal(p.profile.isUnlocked("global:capture"), false, "the new game's world was not read as a turn of the old");
});

// --- Review of 2026-12-07 ------------------------------------------------------------

// M4: the session's own guard made the C1 test above pass with the handler
// late. Here the Intervene's shorter turn lands inside a batch's wait of the
// undo, so only a handler that acts at once has the restored world as its
// starting point when the turn is read.
test("M4: oh:rolled-back arriving with the restored documents, then an Intervene's shorter turn within a batch's wait: the turn counts from the restored state", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const p = page();
  p.put(docsAt("1900-01-01", 1));
  const stop = p.start();
  mock.timers.tick(400);
  await settle();
  // The turn: Spain takes a French region.
  p.put(docsAt("1900-02-01", 2, { regionOwnershipOverrides: { "FRA-1": "Spain" } }));
  mock.timers.tick(400);
  await settle();
  // Undo: the restored documents and the page's word together...
  p.put(docsAt("1900-01-01", 1));
  p.events.dispatchEvent(new Event("oh:rolled-back"));
  // ...and 300 ms later the shorter turn in its place, in which France takes a Spanish region.
  mock.timers.tick(300);
  p.put(docsAt("1900-01-15", 2, { regionOwnershipOverrides: { "SPA-1": "France" } }));
  mock.timers.tick(400);
  await settle();
  assert.equal(p.profile.isUnlocked("global:capture"), true, "the shorter turn was a turn: its capture counts");
  assert.equal(p.profile.isUnlocked("global:restoration"), false, "and the undone loss is no longer on record");
  stop();
});

test("M5: a game left while a batch waits has the turn counted first", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const p = page();
  p.put(docsAt("1900-01-01", 1));
  const stop = p.start();
  mock.timers.tick(400);
  await settle();
  // A turn lands, and the player leaves the game before the batch comes due.
  p.put(docsAt("1900-02-01", 2, { regionOwnershipOverrides: { "SPA-1": "France" } }));
  stop();
  await settle();
  assert.equal(p.profile.isUnlocked("global:capture"), true);
  assert.equal(p.file.value.programs["global:capture"].done, true, "and it is in the game's file");
});

test("M5: a game left for another counts nothing of the next game's documents", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  let active = "old";
  const p = page();
  p.put(docsAt("1900-01-01", 1));
  const stop = p.start({ io: { gameUrl: () => active } });
  mock.timers.tick(400);
  await settle();
  active = "new";
  p.put(docsAt("1950-01-01", 7, { regionOwnershipOverrides: { "SPA-1": "France" } }));
  stop();
  await settle();
  assert.equal(p.profile.isUnlocked("global:capture"), false);
});
