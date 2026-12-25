/*! Open Historia — the open game's programs, batch by batch: the tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/programRuntime.steps.test.js
//
// Needs a full install (programRuntime.js -> runtimeStore.js -> gameState.js -> maplibre-gl).
//
// The page's side (programRuntime.js) with its reads and writes handed in: a
// store of the game's documents, the world's write queue, and the page's
// events. The clock is stepped by hand, as achievements/runtime.test.js does.
//
// Review of 2026-12-07: C1 (an undone turn is never heard in reverse, and an
// Intervene's shorter turn lands on the restored state), M4 (one batch at a
// time, the busy retry, a stage's messages gathered), M5 (a game left while a
// batch waits) and M6 (a write that fails).

import test, { mock } from "node:test";
import assert from "node:assert/strict";

globalThis.BroadcastChannel = undefined;

const { blankMod, modSaveRecord, normalizeMod } = await import("./mods.js");
const { parseProgramText } = await import("./text.js");
const { BATCH_DELAY_MS, BUSY_RETRY_MS, PROGRAM_MESSAGE_EVENT, sendStageMessageToGame, stageWorldContext, startProgramRuntime } = await import("./programRuntime.js");

const program = (text) => {
  const parsed = parseProgramText(text, { kind: "mod" });
  assert.equal(parsed.ok, true, parsed.error?.message);
  return parsed.program;
};
const modOf = (name, text) => {
  const checked = normalizeMod({ ...blankMod({ name }), programs: [{ id: "main", name: "Main", program: program(text) }] });
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  return checked.mod;
};
// Hears every region France gains or loses, and says so.
const WATCHER = modOf("Watcher", 'var gained = 0\nvar lost = 0\nwhen region gained (r) {\n  gained += 1\n  changeStat(player, "stability", 10)\n  message("gained")\n}\nwhen region lost (r) {\n  lost += 1\n  message("lost")\n}');
const COUNTER = modOf("Counter", "var turns = 0\nvar heard = 0\nwhen turn {\n  turns += 1\n}\nwhen stage message {\n  heard += 1\n}");

const catalog = [{ id: "a", name: "Alsace", country: "France" }, { id: "b", name: "Bilbao", country: "Spain" }];
const worldOf = (overrides = {}, extra = {}) => ({
  countryStats: { France: { stability: 50 }, Spain: { stability: 50 } },
  regionOwnershipOverrides: { a: "France", b: "Spain", ...overrides },
  wars: [],
  agreements: [],
  ...extra,
});
const gameAt = (date, round, mods) => ({ id: "g1", country: "France", gameDate: date, startDate: "1900-01-01", round, mods: mods.map(modSaveRecord) });

// A page in miniature: its store, the world's write queue, its events.
const page = ({ mods = [WATCHER] } = {}) => {
  const values = new Map();
  const subscribers = new Map();
  const events = new EventTarget();
  const said = [];
  events.addEventListener(PROGRAM_MESSAGE_EVENT, (event) => said.push(event.detail.text));
  const state = { busy: false, url: "g1", writes: 0, failWrites: 0, writing: 0, mostWriting: 0, hold: null };
  const put = (docs) => {
    for (const [key, value] of Object.entries(docs)) {
      values.set(key, value);
      for (const listener of subscribers.get(key) ?? []) listener();
    }
  };
  const io = {
    gameUrl: () => state.url,
    value: (key) => values.get(key),
    subscribe: (key, listener) => {
      subscribers.set(key, [...(subscribers.get(key) ?? []), listener]);
      return () => subscribers.set(key, (subscribers.get(key) ?? []).filter((entry) => entry !== listener));
    },
    refresh: async () => {},
    loadMods: async () => {},
    installed: (id) => mods.find((mod) => mod.id === id) ?? null,
    setActiveMods: () => {},
    writeWorld: async (mutator) => {
      state.writing += 1;
      state.mostWriting = Math.max(state.mostWriting, state.writing);
      try {
        if (state.hold) await state.hold;
        const next = mutator(values.get("world"));
        if (state.failWrites > 0) {
          state.failWrites -= 1;
          throw new Error("the disk is full");
        }
        if (next) {
          state.writes += 1;
          put({ world: next });
        }
      } finally {
        state.writing -= 1;
      }
    },
    writeEvents: async (mutator) => put({ events: mutator(values.get("events") ?? []) }),
    writeGame: async () => {},
    busy: () => state.busy,
    regions: async () => catalog,
    direction: () => ({ programEvents: [], scriptedEvents: [] }),
    markVoid: async () => true,
    events,
  };
  const turn = (date, round, world) => put({ world, game: gameAt(date, round, mods) });
  const vars = (mod) => values.get("world")?.programState?.programs?.[`mod:${mod.id}:main`]?.vars ?? null;
  return { io, put, turn, state, events, said, values, vars, start: () => startProgramRuntime({ id: "g1" }, { io }) };
};

const settle = async () => {
  for (let index = 0; index < 8; index += 1) await new Promise((resolve) => setImmediate(resolve));
};
const stepped = (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
};
// The clock on by `ms`, and whatever that started settled.
const pass = async (ms) => {
  mock.timers.tick(ms);
  await settle();
};
// A game opened and its first batch done.
const opened = async (p) => {
  p.turn("1900-01-01", 1, worldOf());
  const stop = p.start();
  await settle();
  await pass(BATCH_DELAY_MS);
  return stop;
};

test("C1: undo is taken at once: the batch the restored documents scheduled hears no turn in reverse, and writes nothing into the restored world", async (t) => {
  stepped(t);
  const p = page();
  const stop = await opened(p);
  const restorePoint = p.values.get("world");
  // The turn: Spain takes Alsace.
  p.turn("1900-02-01", 2, { ...restorePoint, regionOwnershipOverrides: { a: "Spain", b: "Spain" } });
  await pass(BATCH_DELAY_MS);
  assert.deepEqual(p.said, ["lost"]);
  assert.equal(p.vars(WATCHER).lost, 1);
  // Undo: the restored documents reach the store, then the page says so.
  p.turn("1900-01-01", 1, restorePoint);
  p.events.dispatchEvent(new Event("oh:rolled-back"));
  await pass(BATCH_DELAY_MS * 6);
  assert.deepEqual(p.said, ["lost"], "nobody heard \"France gained Alsace\"");
  assert.equal(p.values.get("world"), restorePoint, "the restored world is as undo wrote it");
  assert.equal(p.values.get("world").countryStats.France.stability, 50);
  stop();
});

test("C1: the restored documents read by a batch before the page says so (a long rollback) are the rollback too", async (t) => {
  stepped(t);
  const p = page();
  const stop = await opened(p);
  const restorePoint = p.values.get("world");
  p.turn("1900-02-01", 2, { ...restorePoint, regionOwnershipOverrides: { a: "Spain", b: "Spain" } });
  await pass(BATCH_DELAY_MS);
  // The restored documents land; the rest of the rollback takes longer than a batch waits.
  p.turn("1900-01-01", 1, restorePoint);
  await pass(BATCH_DELAY_MS * 3);
  p.events.dispatchEvent(new Event("oh:rolled-back"));
  await pass(BATCH_DELAY_MS * 3);
  assert.deepEqual(p.said, ["lost"]);
  assert.equal(p.values.get("world"), restorePoint);
  stop();
});

test("C1/M4: an Intervene's shorter turn, landing within a batch's wait of the undo, is heard forwards from the restored state", async (t) => {
  stepped(t);
  const p = page();
  const stop = await opened(p);
  const restorePoint = p.values.get("world");
  p.turn("1900-02-01", 2, { ...restorePoint, regionOwnershipOverrides: { a: "Spain", b: "Spain" } });
  await pass(BATCH_DELAY_MS);
  // The restored documents and the page's word arrive together...
  p.turn("1900-01-01", 1, restorePoint);
  p.events.dispatchEvent(new Event("oh:rolled-back"));
  // ...and the shorter turn in its place 300 ms later: this time France takes Bilbao.
  await pass(300);
  p.turn("1900-01-15", 2, { ...restorePoint, regionOwnershipOverrides: { a: "France", b: "France" } });
  await pass(BATCH_DELAY_MS * 3);
  assert.deepEqual(p.said, ["lost", "gained"], "the shorter turn was a turn, heard once");
  assert.equal(p.vars(WATCHER).gained, 1);
  assert.equal(p.vars(WATCHER).lost, 0, "the undone turn's count went with it");
  assert.equal(p.values.get("world").countryStats.France.stability, 60);
  stop();
});

test("M4: never while a turn is being resolved; the batch runs once it has landed", async (t) => {
  stepped(t);
  const p = page({ mods: [COUNTER] });
  const stop = await opened(p);
  p.state.busy = true;
  p.turn("1900-02-01", 2, p.values.get("world"));
  await pass(BATCH_DELAY_MS + BUSY_RETRY_MS);
  assert.equal(p.vars(COUNTER)?.turns ?? 0, 0, "nothing ran while the turn was being resolved");
  p.state.busy = false;
  await pass(BUSY_RETRY_MS);
  assert.equal(p.vars(COUNTER).turns, 1);
  stop();
});

test("M4: one batch at a time: a change that lands while one is being written is read after its write", async (t) => {
  stepped(t);
  const p = page({ mods: [COUNTER] });
  const stop = await opened(p);
  let release = null;
  p.state.hold = new Promise((resolve) => { release = resolve; });
  p.turn("1900-02-01", 2, p.values.get("world"));
  await pass(BATCH_DELAY_MS);
  assert.equal(p.state.writing, 1, "the first batch waits for the world's write queue");
  // The next turn lands meanwhile, and its batch comes due.
  p.turn("1900-03-01", 3, p.values.get("world"));
  await pass(BATCH_DELAY_MS * 2);
  assert.equal(p.state.mostWriting, 1, "no second batch read the world before the first one's write");
  p.state.hold = null;
  release();
  await settle();
  await pass(BATCH_DELAY_MS * 2);
  assert.equal(p.state.mostWriting, 1);
  assert.equal(p.vars(COUNTER).turns, 2, "both turns were heard, one after the other");
  stop();
});

test("M4: a stage sending every frame is heard in one batch, not in a write of its own for each message", async (t) => {
  stepped(t);
  const p = page({ mods: [COUNTER] });
  const stop = await opened(p);
  const before = p.state.writes;
  for (let frame = 0; frame < 10; frame += 1) {
    assert.equal(sendStageMessageToGame(COUNTER.id, `frame ${frame}`), true);
    await pass(20);
  }
  await pass(BATCH_DELAY_MS);
  assert.equal(p.vars(COUNTER).heard > 0, true);
  assert.equal(p.state.writes - before, 1, "one write for the ten messages");
  stop();
});

test("M6: a world write that fails leaves the programs as the world keeps them, and the turn is heard again", async (t) => {
  stepped(t);
  const p = page({ mods: [COUNTER] });
  const stop = await opened(p);
  const warn = t.mock.method(console, "warn", () => {});
  p.state.failWrites = 1;
  p.turn("1900-02-01", 2, p.values.get("world"));
  await pass(BATCH_DELAY_MS);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(p.vars(COUNTER)?.turns ?? 0, 0, "the world has none of it");
  // Heard again a moment later, once: one turn, not two.
  await pass(BUSY_RETRY_MS);
  assert.equal(p.vars(COUNTER).turns, 1);
  await pass(BUSY_RETRY_MS * 2);
  assert.equal(p.vars(COUNTER).turns, 1);
  stop();
});

test("M6: a reading whose write fails twice is given up, never retried for ever", async (t) => {
  stepped(t);
  const p = page({ mods: [COUNTER] });
  const stop = await opened(p);
  const warn = t.mock.method(console, "warn", () => {});
  p.state.failWrites = 1000;
  p.turn("1900-02-01", 2, p.values.get("world"));
  await pass(BATCH_DELAY_MS);
  await pass(BUSY_RETRY_MS * 10);
  assert.equal(warn.mock.callCount(), 2);
  stop();
});

test("M5: a game left while a batch waits runs it first, while the game is still this one", async (t) => {
  stepped(t);
  const p = page({ mods: [COUNTER] });
  const stop = await opened(p);
  p.turn("1900-02-01", 2, p.values.get("world"));
  // Exit Game at once, before the batch came due.
  stop();
  await settle();
  assert.equal(p.vars(COUNTER).turns, 1, "the turn was heard");
});

test("M5/I8: a game left for another runs nothing: the next game's documents are never this game's next turn", async (t) => {
  stepped(t);
  const p = page({ mods: [COUNTER] });
  const stop = await opened(p);
  // The addresses move to the game opened from the menu, its documents load...
  p.state.url = "g2";
  p.turn("1950-01-01", 9, worldOf({ a: "Spain" }));
  await pass(BATCH_DELAY_MS * 2);
  // ...and only then is the old game's runtime stopped.
  stop();
  await settle();
  assert.equal(p.state.writes, 0);
  assert.equal(p.values.get("world").programState, undefined, "nothing of the old game was written into the new one");
});

test("M7: an open stage is told of the world again only once a document has changed", async (t) => {
  stepped(t);
  const p = page({ mods: [COUNTER] });
  const stop = await opened(p);
  const first = stageWorldContext(COUNTER.id);
  assert.equal(first.player, "France");
  assert.equal(stageWorldContext(COUNTER.id), first, "nothing changed: nothing read again");
  // A turn lands: the stage reads the world as it is now.
  p.turn("1900-02-01", 2, worldOf({ a: "Spain" }));
  const next = stageWorldContext(COUNTER.id);
  assert.notEqual(next, first);
  assert.equal(next.game.date, "1900-02-01");
  assert.equal(next.reader.read("regionCount", { country: "France" }), 0);
  stop();
  assert.equal(stageWorldContext(COUNTER.id), null);
});
