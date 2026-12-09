/*! Open Historia — a game's scripted events and mods, reading to reading: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/programSession.test.js
//
// What the runtime relies on: the world's changes reach the programs, their
// actions land in one write with the engine's state, a dated event the time
// skip told is heard, a program answering its own changes stops at its bound,
// a turn undone puts the programs back, and a save says which mods it misses.

import test from "node:test";
import assert from "node:assert/strict";

import { CASCADE_MOST, CASCADE_ROUNDS, MOST_MESSAGES_PER_BATCH, MOST_QUEUED_PER_MOD, checkSaveMods, createProgramSession } from "./programSession.js";
import { MOST_MOD_MESSAGES_PER_BATCH } from "./actions.js";
import { blankMod, modSaveRecord, modWorldChanges, normalizeMod } from "./mods.js";
import { parseProgramText } from "./text.js";

const program = (text, kind) => {
  const parsed = parseProgramText(text, { kind });
  assert.equal(parsed.ok, true, parsed.error?.message);
  return parsed.program;
};

const catalog = [{ id: "a", name: "Alsace", country: "France" }, { id: "b", name: "Bilbao", country: "Spain" }];
const docsAt = (date, round, world, game = {}) => ({
  world,
  game: { country: "France", gameDate: date, startDate: "1900-01-01", round, ...game },
  events: [],
  chats: [],
});
const baseWorld = () => ({
  countryStats: { France: { stability: 50 }, Spain: { stability: 50 } },
  regionOwnershipOverrides: { a: "France", b: "Spain" },
  wars: [],
  agreements: [],
});

const crisis = {
  id: "crisis",
  date: "1900-06-01",
  title: "The Crisis",
  text: "Spain and France quarrel.",
  trigger: { mode: "program", operator: "all", conditions: [{ type: "polity_exists", polityId: "Spain" }] },
  program: program('when date reached "1900-06-01" {\n  if rulesHold() {\n    happen()\n    startWar("Spain", "France", "The Quarrel")\n  }\n}', "event"),
};
const faith = normalizeMod({
  ...blankMod({ name: "Faith" }),
  stats: [{ id: "Faith", name: "Faith", initial: 50 }],
  programs: [{ id: "main", name: "Main", program: program('when war started (war) if war.involvesPlayer {\n  changeModStat(player, "Faith", -10)\n  message("Faith shaken")\n}', "mod") }],
}).mod;

test("a time skip passing the event's date: its program makes it happen and starts the war; the mod hears the war", () => {
  const session = createProgramSession({ game: { id: "g1" }, programEvents: [crisis], mods: [faith], scriptedEvents: [crisis] });
  assert.deepEqual(session.rejected(), []);
  let world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  // The skip lands: the date passes.
  const reading = session.read(docsAt("1900-07-01", 2, world));
  const plan = session.apply(world, reading, { date: "1900-07-01", round: 2, regionCatalog: catalog });
  world = plan.world;
  assert.deepEqual(plan.history.map((event) => event.title), ["The Crisis"]);
  assert.equal(world.wars.length, 1);
  assert.equal(world.wars[0].title, "The Quarrel");
  assert.ok(world.programState.happened.includes("the crisis"));
  // The war the program started is a change of the world: the mod hears it at the next reading.
  const next = session.read(docsAt("1900-07-01", 2, world), { ownWrite: true });
  assert.deepEqual(next.triggers.map((trigger) => trigger.type).filter((type) => type === "war_started"), ["war_started"]);
  const answered = session.apply(world, next, { date: "1900-07-01", round: 2, regionCatalog: catalog });
  assert.equal(answered.world.modStats.faith.France.Faith, 40);
  assert.deepEqual(answered.messages.map((message) => message.text), ["Faith shaken"]);
});

test("a dated event the time skip told is heard by the programs, by its title", () => {
  const dated = { id: "dated", date: "1900-03-01", title: "The Storm", text: "A storm.", outcomes: [{ id: "o1", title: "Floods", text: "Floods." }] };
  const listener = { ...crisis, id: "listener", title: "Listener", program: program('when scripted event (e) if e.event == "The Storm" and happened("The Storm") {\n  message(e.outcome)\n}', "event") };
  const session = createProgramSession({ game: { id: "g2" }, programEvents: [listener], scriptedEvents: [dated, listener] });
  const world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  const reading = session.read(docsAt("1900-04-01", 2, world, { scriptedEventState: { dated: { outcome: "fired", selectedOutcomeId: "o1" } } }));
  assert.deepEqual(reading.triggers.filter((trigger) => trigger.type === "scripted_event"), [{ type: "scripted_event", payload: { event: "The Storm", outcome: "Floods", byProgram: false } }]);
  const plan = session.apply(world, reading, { date: "1900-04-01", round: 2, regionCatalog: catalog });
  assert.deepEqual(plan.messages.map((message) => message.text), ["Floods"]);
});

test("a program answering its own changes stops at its bound until time passes", () => {
  const pingPong = normalizeMod({
    ...blankMod({ name: "Ping Pong" }),
    programs: [{ id: "main", name: "Main", program: program('when region changed (r) {\n  if r.to == "France" { moveRegion(r.region, "Spain") } else { moveRegion(r.region, "France") }\n}\nwhen game start {\n  moveRegion("Alsace", "Spain")\n}', "mod") }],
  }).mod;
  const session = createProgramSession({ game: { id: "g3" }, mods: [pingPong] });
  let world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  const kick = session.apply(world, { triggers: [{ type: "game_start", payload: {} }], context: session.read(docsAt("1900-01-01", 1, world)).context }, { date: "1900-01-01", round: 1, regionCatalog: catalog });
  world = kick.world;
  let writes = 0;
  for (let step = 0; step < 20; step += 1) {
    const reading = session.read(docsAt("1900-01-01", 1, world), { ownWrite: true });
    const plan = session.apply(world, reading, { date: "1900-01-01", round: 1, regionCatalog: catalog });
    if (!plan.changed) break;
    writes += 1;
    world = plan.world;
  }
  assert.ok(writes <= CASCADE_MOST + 1, `stopped after ${writes} writes`);
  // Time passing lets it run again.
  const later = session.read(docsAt("1900-02-01", 2, world));
  assert.equal(later.stopped, false);
});

test("a turn undone: the programs read their state again from the restored world", () => {
  const counter = normalizeMod({ ...blankMod({ name: "Counter" }), programs: [{ id: "main", name: "Main", program: program("var turns = 0\nwhen turn {\n  turns += 1\n}", "mod") }] }).mod;
  const session = createProgramSession({ game: { id: "g4" }, mods: [counter] });
  const start = baseWorld();
  session.begin(docsAt("1900-01-01", 1, start), { catalog });
  const first = session.apply(start, session.read(docsAt("1900-02-01", 2, start)), { date: "1900-02-01", round: 2 });
  const second = session.apply(first.world, session.read(docsAt("1900-03-01", 3, first.world)), { date: "1900-03-01", round: 3 });
  assert.equal(second.world.programState.programs["mod:counter:main"].vars.turns, 2);
  session.rolledBack(docsAt("1900-02-01", 2, first.world));
  assert.equal(session.state().programs["mod:counter:main"].vars.turns, 1);
});

test("a save says which of its mods are missing or changed", () => {
  const records = [modSaveRecord(faith), { id: "gone", name: "Gone", version: "1.0", hash: "x" }];
  assert.deepEqual(checkSaveMods(records, [faith]).entries.map((entry) => entry.status), ["ok", "missing"]);
  const edited = normalizeMod({ ...faith, description: "Changed." }).mod;
  const result = checkSaveMods(records, [edited]);
  assert.deepEqual(result.changed.map((record) => record.id), ["faith"]);
  assert.deepEqual(result.missing.map((record) => record.id), ["gone"]);
});

test("a program that does not read is reported and never run; the others run", () => {
  const broken = { ...crisis, id: "broken", title: "Broken", program: { scripts: [{ when: { trigger: "turn" }, do: [{ op: "unlock" }] }] } };
  const session = createProgramSession({ game: { id: "g5" }, programEvents: [broken, crisis] });
  assert.deepEqual(session.rejected().map((entry) => [entry.kind, entry.name, entry.problems[0].code]), [["event", "Broken", "not-in-kind"]]);
  assert.deepEqual(session.entries().map((entry) => entry.key), ["event:crisis"]);
});

test("an old save, with no program events and no mods, runs nothing and writes nothing", () => {
  const old = { ...baseWorld(), countryStats: { France: { stability: 50 } } };
  const session = createProgramSession({ game: { id: "old" }, programEvents: [], mods: [], scriptedEvents: [{ id: "dated", date: "1900-03-01", title: "A dated event" }] });
  assert.deepEqual(session.entries(), []);
  assert.deepEqual(session.begin(docsAt("1900-01-01", 1, old), { catalog }), { running: false });
  const plan = session.apply(old, session.read(docsAt("1900-04-01", 2, old)), { date: "1900-04-01", round: 2 });
  assert.equal(plan.changed, false);
  assert.equal(plan.world, old, "the very same world: nothing written");
  assert.equal("programState" in plan.world, false);
  // And a save that records no mods has nothing missing or changed.
  assert.deepEqual(checkSaveMods(undefined, [faith]), { entries: [], missing: [], changed: [] });
});

// --- Review of 2026-12-03: what one batch may cost and say -------------------------

test("one batch carries out at most its share of world changes, across every round its actions set off, and says a bounded few words", () => {
  const flood = normalizeMod({
    ...blankMod({ name: "Flood" }),
    programs: [{ id: "main", name: "Main", program: program(`when game start {
  repeat 1000 {
    changeStat("France", "stability", 0.01)
    message("Again")
  }
}
when scripted event {
  repeat 1000 {
    changeStat("Spain", "stability", 0.01)
  }
}
when region changed {
  repeat 1000 {
    changeStat("Spain", "stability", 0.01)
  }
}`, "mod") }],
  }).mod;
  const session = createProgramSession({ game: { id: "g9" }, mods: [flood] });
  const world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  const plan = session.apply(world, { triggers: [{ type: "game_start", payload: {} }], context: session.read(docsAt("1900-01-01", 1, world)).context }, { date: "1900-01-01", round: 1, regionCatalog: catalog });
  const changes = plan.refused.filter((entry) => entry.reason === "too-many-actions").length;
  assert.ok(changes > 0, "the rest were refused");
  assert.ok(plan.messages.filter((message) => message.kind !== "ui").length <= MOST_MESSAGES_PER_BATCH, `${plan.messages.length} messages`);
});

test("a stage's messages to its game side are bounded while they wait to be heard", () => {
  const session = createProgramSession({ game: { id: "g10" }, mods: [faith] });
  for (let index = 0; index < 5000; index += 1) session.stageMessage(faith.id, `m${index}`);
  const world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  const reading = session.read(docsAt("1900-01-01", 1, world));
  assert.ok(reading.triggers.filter((trigger) => trigger.type === "stage_message").length <= MOST_QUEUED_PER_MOD);
});

test("a mod tells the other mods: every other mod hears it in the next round, never the sender, and it changes nothing", () => {
  const mod = (name, text) => normalizeMod({ ...blankMod({ name }), programs: [{ id: "main", name: "Main", program: program(text, "mod") }] }).mod;
  const herald = mod("Herald", 'when game start {\n  sendToMods("the game began")\n}\nwhen mod message (m) {\n  message(join("herald heard ", m.text))\n}');
  const scribe = mod("Scribe", 'when mod message (m) {\n  message(join(m.from, join(" says ", m.text)))\n  sendToMods("noted")\n}');
  const crier = mod("Crier", 'when mod message (m) if m.from == "Herald" {\n  message("crier heard the herald")\n}');
  assert.equal(modWorldChanges(herald).blocksGlobal, false, "a message between mods is no change of the world");
  const session = createProgramSession({ game: { id: "g11" }, mods: [herald, scribe, crier] });
  assert.deepEqual(session.rejected(), []);
  const world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  const reading = session.read(docsAt("1900-01-01", 1, world));
  const plan = session.apply(world, reading, { date: "1900-01-01", round: 1, regionCatalog: catalog });
  const words = plan.messages.filter((message) => message.kind !== "ui").map((message) => message.text);
  assert.deepEqual(words, ["Herald says the game began", "crier heard the herald", "herald heard noted"]);
  // The page hands each to the other mods' sprites: who sent it, by id (to leave out) and by name (to say).
  const face = plan.messages.filter((message) => message.kind === "ui");
  assert.deepEqual(face.map((message) => [message.action, message.modId, message.from, message.text]), [["modMessage", herald.id, "Herald", "the game began"], ["modMessage", scribe.id, "Scribe", "noted"]]);
  assert.deepEqual(plan.world.countryStats, world.countryStats);
});

test("mods answering each other stop at the batch's rounds; a flood from one is cut at its share; sprites' messages wait bounded", () => {
  const mod = (name, text) => normalizeMod({ ...blankMod({ name }), programs: [{ id: "main", name: "Main", program: program(text, "mod") }] }).mod;
  const ping = mod("Ping", 'when game start {\n  sendToMods("go")\n}\nwhen mod message {\n  sendToMods("ping")\n}');
  const pong = mod("Pong", 'when mod message {\n  sendToMods("pong")\n}');
  const session = createProgramSession({ game: { id: "g12" }, mods: [ping, pong] });
  const world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  const plan = session.apply(world, session.read(docsAt("1900-01-01", 1, world)), { date: "1900-01-01", round: 1, regionCatalog: catalog });
  assert.equal(plan.messages.filter((message) => message.action === "modMessage").length, CASCADE_ROUNDS);

  const flood = mod("Flood", 'when game start {\n  repeat 500 {\n    sendToMods("again")\n  }\n}');
  const quiet = mod("Quiet", 'when mod message {\n  stop\n}');
  const other = createProgramSession({ game: { id: "g13" }, mods: [flood, quiet] });
  other.begin(docsAt("1900-01-01", 1, world), { catalog });
  const flooded = other.apply(world, other.read(docsAt("1900-01-01", 1, world)), { date: "1900-01-01", round: 1, regionCatalog: catalog });
  assert.equal(flooded.messages.filter((message) => message.action === "modMessage").length, MOST_MOD_MESSAGES_PER_BATCH);
  // (The batch lists its first refusals and counts the rest.)
  assert.ok(flooded.refused.every((entry) => entry.reason === "too-many-messages"));
  assert.equal(flooded.refused.length + flooded.refusedMore, 500 - MOST_MOD_MESSAGES_PER_BATCH);

  // From a mod's sprites: the other mods' game sides hear it at the next reading, a bounded few.
  for (let index = 0; index < 5000; index += 1) other.modMessage(flood.id, "Flood", `m${index}`);
  const heard = other.read(docsAt("1900-01-01", 1, world)).triggers.filter((trigger) => trigger.type === "mod_message");
  assert.equal(heard.length, MOST_QUEUED_PER_MOD);
  assert.deepEqual([heard[0].fromMod, heard[0].payload], [flood.id, { from: "Flood", text: "m0" }]);
});

// --- Review of 2026-12-07, C1: an undone turn is never heard in reverse -------------

const stabiliser = () => normalizeMod({
  ...blankMod({ name: "Stabiliser" }),
  programs: [{ id: "main", name: "Main", program: program('var heard = 0\nwhen region gained (r) {\n  heard += 1\n  changeStat(player, "stability", 10)\n  message("gained")\n}\nwhen region lost (r) {\n  heard += 100\n}', "mod") }],
}).mod;

test("C1: the restored world read before oh:rolled-back is the rollback itself: nothing runs, the engine is the restored world's", () => {
  const session = createProgramSession({ game: { id: "c1" }, mods: [stabiliser()] });
  const start = baseWorld();
  session.begin(docsAt("1900-01-01", 1, start), { catalog });
  // The first batch (game_start reaches nobody here) writes the state the restore point keeps.
  const opened = session.apply(start, session.read(docsAt("1900-01-01", 1, start)), { date: "1900-01-01", round: 1, regionCatalog: catalog });
  const restorePoint = opened.changed ? opened.world : start;
  // The turn: France loses Alsace.
  const lost = { ...restorePoint, regionOwnershipOverrides: { a: "Spain", b: "Spain" } };
  const turn = session.read(docsAt("1900-02-01", 2, lost));
  assert.ok(turn.triggers.some((trigger) => trigger.type === "region_lost"));
  const after = session.apply(lost, turn, { date: "1900-02-01", round: 2, regionCatalog: catalog });
  assert.equal(after.world.programState.programs["mod:stabiliser:main"].vars.heard, 100);
  // Undo: the restored documents are read by a batch before the page says "rolled back".
  const reading = session.read(docsAt("1900-01-01", 1, restorePoint), { ownWrite: true });
  assert.equal(reading, null, "a backwards reading runs nothing");
  assert.equal(session.state().programs["mod:stabiliser:main"].vars.heard, 0, "the engine is the restored world's again");
  // The event arrives afterwards: nothing left to do.
  session.rolledBack(docsAt("1900-01-01", 1, restorePoint));
  assert.equal(session.state().programs["mod:stabiliser:main"].vars.heard, 0);
  // The turn played again is heard once, forwards.
  const again = session.read(docsAt("1900-02-01", 2, lost));
  assert.deepEqual(again.triggers.map((trigger) => trigger.type).filter((type) => type.startsWith("region_")), ["region_changed", "region_lost"]);
});

test("C1: an Intervene's shorter turn in place of the undone one (the same round, an earlier day) is no turn in reverse either", () => {
  const session = createProgramSession({ game: { id: "c1b" }, mods: [stabiliser()] });
  const start = baseWorld();
  session.begin(docsAt("1900-01-01", 1, start), { catalog });
  const lost = { ...start, regionOwnershipOverrides: { a: "Spain", b: "Spain" } };
  session.apply(lost, session.read(docsAt("1900-02-01", 2, lost)), { date: "1900-02-01", round: 2, regionCatalog: catalog });
  assert.equal(session.read(docsAt("1900-01-15", 2, start)), null);
});

test("C1: a reading taken before a rollback is never carried out after it", () => {
  const session = createProgramSession({ game: { id: "c1c" }, mods: [stabiliser()] });
  const start = baseWorld();
  session.begin(docsAt("1900-01-01", 1, start), { catalog });
  const gained = { ...start, regionOwnershipOverrides: { a: "France", b: "France" } };
  const reading = session.read(docsAt("1900-02-01", 2, gained));
  // The undo lands while the batch waits for the world's write queue.
  session.rolledBack(docsAt("1900-01-01", 1, start));
  const plan = session.apply(start, reading, { date: "1900-02-01", round: 2, regionCatalog: catalog });
  assert.equal(plan.changed, false);
  assert.equal(plan.world, start);
  assert.deepEqual(plan.messages, []);
});

// --- Review of 2026-12-07: what one batch may cost, say and write -------------------

const presser = () => normalizeMod({
  ...blankMod({ name: "News" }),
  programs: [{ id: "main", name: "Main", program: program('when panel button {\n  addEvent("News", "It happened.")\n}', "mod") }],
}).mod;

test("I4: two presses in one round write two events with two ids, and a reopened game goes on from them", () => {
  const mod = presser();
  const session = createProgramSession({ game: { id: "i4" }, mods: [mod] });
  let world = baseWorld();
  session.begin(docsAt("1900-01-01", 3, world), { catalog });
  const ids = [];
  for (let press = 0; press < 2; press += 1) {
    session.pressButton(mod.id, "news", "Tell");
    const plan = session.apply(world, session.read(docsAt("1900-01-01", 3, world), { ownWrite: press > 0 }), { date: "1900-01-01", round: 3, regionCatalog: catalog });
    world = plan.world;
    ids.push(...plan.history.map((event) => event.id));
  }
  assert.equal(ids.length, 2);
  assert.equal(new Set(ids).size, 2, ids.join(", "));
  // The serial is the world's: the game reopened in the same round does not start again at one.
  const reopened = createProgramSession({ game: { id: "i4" }, mods: [mod] });
  reopened.begin(docsAt("1900-01-01", 3, world), { catalog });
  reopened.pressButton(mod.id, "news", "Tell");
  const third = reopened.apply(world, reopened.read(docsAt("1900-01-01", 3, world)), { date: "1900-01-01", round: 3, regionCatalog: catalog });
  assert.equal(new Set([...ids, ...third.history.map((event) => event.id)]).size, 3);
});

test("I4: the rounds of one batch do not start the serial again either", () => {
  const first = { ...crisis, id: "first", title: "First", program: program('when game start {\n  happen()\n  callEvent("Second")\n}', "event") };
  const second = { ...crisis, id: "second", title: "Second", program: program("when called {\n  happen()\n}", "event") };
  const session = createProgramSession({ game: { id: "i4b" }, programEvents: [first, second], scriptedEvents: [first, second] });
  const world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  const plan = session.apply(world, session.read(docsAt("1900-01-01", 1, world)), { date: "1900-01-01", round: 1, regionCatalog: catalog });
  assert.deepEqual(plan.history.map((event) => event.title), ["First", "Second"]);
  assert.equal(new Set(plan.history.map((event) => event.id)).size, 2, plan.history.map((event) => event.id).join(", "));
});

test("M4: the batch's share of world changes covers every round: a second round that alone would fit is cut where the batch's share ends", () => {
  const first = { ...crisis, id: "first", title: "First", program: program(`when game start {
  repeat 29 {
    changeStat("France", "stability", 0.01)
  }
  callEvent("Second")
}`, "event") };
  const second = { ...crisis, id: "second", title: "Second", program: program(`when called {
  repeat 30 {
    changeStat("Spain", "stability", 1)
  }
}`, "event") };
  const session = createProgramSession({ game: { id: "m4" }, programEvents: [first, second], scriptedEvents: [first, second] });
  const world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  const plan = session.apply(world, session.read(docsAt("1900-01-01", 1, world)), { date: "1900-01-01", round: 1, regionCatalog: catalog });
  // 30 in the first round (the call is one), 30 asked for in the second: 48 in all, 12 refused.
  assert.equal(plan.refused.filter((entry) => entry.reason === "too-many-actions").length, 12);
  assert.equal(plan.world.countryStats.Spain.stability, 68);
});

test("I1: the batch's budget of steps covers every round too", () => {
  const hat = (trigger, body) => `when ${trigger} {\n  repeat 1000 {\n    n += 1\n    n += 1\n  }\n${body}}`;
  // An event that calls itself: its second round is the same program's.
  const churn = { ...crisis, id: "churn", title: "Churn", program: program(`var n = 0\n${[
    hat("game start", '  callEvent("Churn")\n'),
    ...Array.from({ length: 11 }, () => hat("game start", "")),
    ...Array.from({ length: 12 }, () => hat("called", "")),
  ].join("\n")}`, "event") };
  const session = createProgramSession({ game: { id: "i1" }, programEvents: [churn], scriptedEvents: [churn] });
  const world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  const plan = session.apply(world, session.read(docsAt("1900-01-01", 1, world)), { date: "1900-01-01", round: 1, regionCatalog: catalog });
  // Each round alone is inside the program's share; the two together are not.
  assert.deepEqual(plan.overBudget, ["event:churn"]);
  assert.ok(plan.world.programState.programs["event:churn"].vars.n < 40000, `counted ${plan.world.programState.programs["event:churn"].vars.n}`);
});

test("I2: a mod shouting on every figure of a busy turn throws nothing: the turn's other programs still run", () => {
  const loud = normalizeMod({ ...blankMod({ name: "Loud" }), programs: [{ id: "main", name: "Main", program: program('when stat changed {\n  repeat 1000 { message("hi") }\n}', "mod") }] }).mod;
  const session = createProgramSession({ game: { id: "i2" }, programEvents: [crisis], mods: [loud], scriptedEvents: [crisis] });
  const world = baseWorld();
  session.begin(docsAt("1900-01-01", 1, world), { catalog });
  const reading = session.read(docsAt("1900-07-01", 2, world));
  reading.triggers.push(...Array.from({ length: 300 }, (_, index) => ({ type: "stat_changed", payload: { country: `C${index}`, stat: "stability", from: 1, to: 2 } })));
  const plan = session.apply(world, reading, { date: "1900-07-01", round: 2, regionCatalog: catalog });
  assert.equal(plan.messages.length, MOST_MESSAGES_PER_BATCH);
  assert.deepEqual(plan.history.map((event) => event.title), ["The Crisis"], "the scenario's dated event still happened");
});

// --- Review of 2026-12-07, M5: a turn nobody heard before the game was left -----------

test("M5: a turn that landed just before the game was closed is heard when the game is next opened, once", () => {
  const counter = normalizeMod({ ...blankMod({ name: "Counter" }), programs: [{ id: "main", name: "Main", program: program("var turns = 0\nwhen turn {\n  turns += 1\n}", "mod") }] }).mod;
  const make = () => createProgramSession({ game: { id: "m5" }, programEvents: [crisis], mods: [counter], scriptedEvents: [crisis] });
  let world = baseWorld();
  const first = make();
  first.begin(docsAt("1900-01-01", 1, world), { catalog });
  // A turn that is heard: the world keeps how far the programs have heard.
  world = first.apply(world, first.read(docsAt("1900-02-01", 2, world)), { date: "1900-02-01", round: 2, regionCatalog: catalog }).world;
  assert.deepEqual(world.programState.seen, { round: 2, date: "1900-02-01" });
  assert.equal(world.programState.programs["mod:counter:main"].vars.turns, 1);
  // The next turn passes the Crisis's date and lands; the game is closed before any batch reads it.
  const second = make();
  second.begin(docsAt("1900-07-01", 3, world), { catalog });
  const reading = second.read(docsAt("1900-07-01", 3, world));
  assert.deepEqual(reading.triggers.map((trigger) => [trigger.type, trigger.payload.fromDate, trigger.payload.toDate]), [["turn", "1900-02-01", "1900-07-01"]]);
  const plan = second.apply(world, reading, { date: "1900-07-01", round: 3, regionCatalog: catalog });
  assert.deepEqual(plan.history.map((event) => event.title), ["The Crisis"], "the dated event of the unheard turn happened");
  assert.equal(plan.world.programState.programs["mod:counter:main"].vars.turns, 2);
  assert.deepEqual(plan.world.programState.seen, { round: 3, date: "1900-07-01" });
  // Opened again with nothing new: nothing is heard twice.
  const third = make();
  third.begin(docsAt("1900-07-01", 3, plan.world), { catalog });
  assert.deepEqual(third.read(docsAt("1900-07-01", 3, plan.world)).triggers, []);
});

test("M5: a save from before the programs kept their place is opened as ever: no turn is made up for it", () => {
  const counter = normalizeMod({ ...blankMod({ name: "Counter" }), programs: [{ id: "main", name: "Main", program: program("var turns = 0\nwhen turn {\n  turns += 1\n}", "mod") }] }).mod;
  const session = createProgramSession({ game: { id: "m5b" }, mods: [counter] });
  // Its state as an earlier version wrote it: no `seen`.
  const world = { ...baseWorld(), programState: { version: 1, rng: 1, seq: 0, happened: [], programs: {}, asks: {} } };
  session.begin(docsAt("1905-01-01", 9, world), { catalog });
  const reading = session.read(docsAt("1905-01-01", 9, world));
  assert.deepEqual(reading.triggers, []);
  const plan = session.apply(world, reading, { date: "1905-01-01", round: 9, regionCatalog: catalog });
  assert.equal(plan.world, world, "nothing written until something happens");
});

test("M5: a turn undone takes the programs' place back with it", () => {
  const counter = normalizeMod({ ...blankMod({ name: "Counter" }), programs: [{ id: "main", name: "Main", program: program("var turns = 0\nwhen turn {\n  turns += 1\n}", "mod") }] }).mod;
  const session = createProgramSession({ game: { id: "m5c" }, mods: [counter] });
  const start = baseWorld();
  session.begin(docsAt("1900-01-01", 1, start), { catalog });
  const first = session.apply(start, session.read(docsAt("1900-02-01", 2, start)), { date: "1900-02-01", round: 2 });
  session.apply(first.world, session.read(docsAt("1900-03-01", 3, first.world)), { date: "1900-03-01", round: 3 });
  session.rolledBack(docsAt("1900-02-01", 2, first.world));
  assert.deepEqual(session.state().seen, { round: 2, date: "1900-02-01" });
});

// Review of 2026-12-08: the finances were read as in a game of one player in a shared game.
test("a shared game's programs, and a stage while the newest skip is shown, read no finances", () => {
  const books = () => ({
    ...baseWorld(),
    nationalTreasury: { version: 1, accountingUnit: "USD_2026_CENTS", settlement: { version: 1, receipts: [] }, accounts: [{ owner: "France", cashAsOfDate: "1900-01-01", liquidCashMinor: 125_000_000_000, source: { kind: "scenario", id: "fixture" }, monthlyCashFlows: { revenueMinor: 1, ordinaryExpenditureMinor: 1 } }] },
  });
  const read = (game, options) => {
    const session = createProgramSession({ game, mods: [faith] });
    session.begin(docsAt("1900-01-01", 1, books()), { catalog });
    const context = session.stageContext(docsAt("1900-01-01", 1, books()), "faith", options);
    return [context.reader.read("treasury", { country: "France" }), context.game.shared];
  };
  assert.deepEqual(read({ id: "alone" }), [1250, false]);
  assert.deepEqual(read({ id: "together", shared: true }), [null, true]);
  assert.deepEqual(read({ id: "alone" }, { financeHidden: true }), [null, false]);
});
