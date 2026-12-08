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
import { MOST_MOD_MESSAGES_PER_STEP } from "./actions.js";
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
  assert.equal(flooded.messages.filter((message) => message.action === "modMessage").length, MOST_MOD_MESSAGES_PER_STEP);
  assert.equal(flooded.refused.filter((entry) => entry.reason === "too-many-messages").length, 500 - MOST_MOD_MESSAGES_PER_STEP);

  // From a mod's sprites: the other mods' game sides hear it at the next reading, a bounded few.
  for (let index = 0; index < 5000; index += 1) other.modMessage(flood.id, "Flood", `m${index}`);
  const heard = other.read(docsAt("1900-01-01", 1, world)).triggers.filter((trigger) => trigger.type === "mod_message");
  assert.equal(heard.length, MOST_QUEUED_PER_MOD);
  assert.deepEqual([heard[0].fromMod, heard[0].payload], [flood.id, { from: "Flood", text: "m0" }]);
});
