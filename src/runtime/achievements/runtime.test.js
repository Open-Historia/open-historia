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
