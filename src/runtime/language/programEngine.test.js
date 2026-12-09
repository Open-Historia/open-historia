/*! Open Historia — the engine of scripted events and mods: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/programEngine.test.js
//
// What an event's or a mod's program decides is deterministic (its chance is
// the game's seeded roll), bounded (a runaway program stops, nothing else),
// kept in a state that reads back, and reaches only the programs a targeted
// trigger names.

import test from "node:test";
import assert from "node:assert/strict";

import { checkProgram } from "./check.js";
import { MOST_MESSAGES_PER_BATCH, PROGRAM_BATCH_LIMITS, createProgramEngine, normalizeProgramState } from "./programEngine.js";
import { createBatchTally } from "../achievements/programBatch.js";
import { parseProgramText } from "./text.js";
import { createProgramReader } from "./programReader.js";
import { buildFacts } from "../achievements/worldFacts.js";

const compile = (text, kind = "event") => {
  const parsed = parseProgramText(text, { kind });
  assert.equal(parsed.ok, true, parsed.error?.message);
  const checked = checkProgram(parsed.program, { kind });
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  return checked.program;
};

const world = { countryStats: { France: { stability: 50 } }, regionOwnershipOverrides: { a: "France", b: "Spain" } };
const catalog = [{ id: "a", name: "Alsace", country: "France" }, { id: "b", name: "Bilbao", country: "Spain" }];
const context = (date = "1900-01-01") => {
  const facts = buildFacts({ world, game: { country: "France", gameDate: date, startDate: "1900-01-01", round: 2 }, catalog });
  return { player: "France", game: { date, startDate: "1900-01-01", round: 2 }, reader: createProgramReader({ facts, world }) };
};
const event = (key, name, text, kind = "event") => ({ key, kind, program: compile(text, kind), source: { kind, name } });

test("a date passed by a turn starts its script; the actions come back in order, nothing is applied here", () => {
  const engine = createProgramEngine({
    entries: [event("event:1", "Sarajevo", 'when date reached "1914-06-28" {\n  happen()\n  startWar("Austria", "Serbia")\n}')],
    seed: "game-1",
  });
  const result = engine.process([{ type: "turn", payload: { days: 365, fromDate: "1914-01-01", toDate: "1914-12-31", round: 3 } }], context("1914-12-31"));
  assert.deepEqual(result.actions.map((action) => [action.op, action.args]), [["happen", {}], ["startWar", { attacker: "Austria", defender: "Serbia" }]]);
  assert.equal(result.actions[0].source.name, "Sarajevo");
});

test("chance is the game's own seeded roll: the same game rolls the same, another game may not", () => {
  const program = "var heads = 0\nwhen turn {\n  repeat 40 {\n    if chance(50) { heads += 1 }\n  }\n  message(join(\"heads: \", heads))\n}";
  const roll = (seed) => {
    const engine = createProgramEngine({ entries: [event("event:coin", "Coin", program)], seed });
    engine.process([{ type: "turn", payload: { days: 30, fromDate: "1900-01-01", toDate: "1900-01-31", round: 2 } }], context());
    return engine.programState("event:coin").vars.heads;
  };
  assert.equal(roll("game-a"), roll("game-a"));
  const seen = new Set(["a", "b", "c", "d", "e", "f"].map((seed) => roll(`game-${seed}`)));
  assert.ok(seen.size > 1, "different games roll differently");
  // And the roll carries on from the state the world kept, not from the start again.
  const engine = createProgramEngine({ entries: [event("event:coin", "Coin", program)], seed: "game-a" });
  engine.process([{ type: "turn", payload: {} }], context());
  const state = JSON.parse(JSON.stringify(engine.state()));
  const again = createProgramEngine({ entries: [event("event:coin", "Coin", program)], state, seed: "ignored" });
  assert.equal(again.state().rng, state.rng);
});

test("a question waits for the player's answer, kept in the state; the answer carries the script on", () => {
  const program = 'when game start {\n  ask("Mobilise?", "Yes", "No")\n  if answer() == "Yes" { startWar("Russia", "Austria") } else { message("Peace.") }\n}';
  const engine = createProgramEngine({ entries: [event("event:crisis", "Crisis", program)], seed: "s" });
  const first = engine.process([{ type: "game_start", payload: { fresh: true } }], context());
  assert.deepEqual(first.actions, []);
  assert.equal(first.asks.length, 1);
  const [ask] = engine.asks();
  assert.deepEqual([ask.question, ask.options], ["Mobilise?", ["Yes", "No"]]);
  // Read back from the world, the question still waits.
  const state = normalizeProgramState(JSON.parse(JSON.stringify(engine.state())));
  const reloaded = createProgramEngine({ entries: [event("event:crisis", "Crisis", program)], state });
  assert.equal(reloaded.asks().length, 1);
  const answered = reloaded.process([{ type: "choice_made", payload: { ask: ask.id, choice: "Yes" } }], context());
  assert.deepEqual(answered.actions.map((action) => action.op), ["startWar"]);
  assert.equal(reloaded.asks().length, 0);
});

test("targeted triggers reach only what they name: a called event, a mod's button", () => {
  const caller = event("event:a", "First", "when game start {\n  callEvent(\"Second\")\n}");
  const second = event("event:b", "Second", "when called (c) {\n  message(c.caller)\n}");
  const third = event("event:c", "Third", "when called {\n  message(\"wrong one\")\n}");
  const mod = { key: "mod:faith:main", kind: "mod", program: compile('when panel button (press) if press.button == "Pray" {\n  changeModStat(player, "Faith", 1)\n}', "mod"), source: { kind: "mod", name: "Faith", modId: "faith" } };
  const other = { key: "mod:other:main", kind: "mod", program: compile('when panel button {\n  message("not mine")\n}', "mod"), source: { kind: "mod", name: "Other", modId: "other" } };
  const engine = createProgramEngine({ entries: [caller, second, third, mod, other] });
  const called = engine.process([{ type: "called", targetEvent: "second", payload: { caller: "First" } }], context());
  assert.deepEqual(called.messages.map((message) => message.text), []);
  assert.deepEqual(called.actions.map((action) => [action.key, action.op, action.args]), [["event:b", "message", { text: "First" }]]);
  const pressed = engine.process([{ type: "panel_button", targetMod: "faith", payload: { panel: "Faith", button: "Pray" } }], context());
  assert.deepEqual(pressed.actions.map((action) => [action.key, action.op]), [["mod:faith:main", "changeModStat"]]);
});

test("a runaway program is stopped at its budget; the others run", () => {
  const runaway = event("event:loop", "Loop", "var n = 0\nwhen turn {\n  repeat 1000 { repeat 1000 { n += 1 } }\n  message(\"never\")\n}");
  const fine = event("event:fine", "Fine", "when turn {\n  message(\"ran\")\n}");
  const engine = createProgramEngine({ entries: [runaway, fine] });
  const result = engine.process([{ type: "turn", payload: {} }], context());
  assert.deepEqual(result.overBudget, ["event:loop"]);
  assert.deepEqual(result.actions.map((action) => action.key), ["event:fine"]);
});

test("a program changed since the save starts afresh, and its question is dropped", () => {
  const original = event("event:x", "X", 'when game start {\n  ask("Q?", "A", "B")\n}');
  const engine = createProgramEngine({ entries: [original] });
  engine.process([{ type: "game_start", payload: {} }], context());
  assert.equal(engine.asks().length, 1);
  const changed = event("event:x", "X", 'when game start {\n  ask("Another?", "A", "B")\n}');
  const next = createProgramEngine({ entries: [changed], state: engine.state() });
  assert.equal(next.asks().length, 0);
  assert.deepEqual(next.programState("event:x").threads, {});
});

test("happened reads what the engine was told happened", () => {
  const engine = createProgramEngine({ entries: [] });
  engine.noteHappened("The Crisis");
  assert.equal(engine.happened("the crisis"), true);
  assert.equal(engine.happened("Another"), false);
  assert.deepEqual(normalizeProgramState(engine.state()).happened, ["the crisis"]);
});

// --- Review of 2026-12-07 ------------------------------------------------------------

const modEntry = (id, text, programId = "main") => ({ key: `mod:${id}:${programId}`, kind: "mod", program: compile(text, "mod"), source: { kind: "mod", name: id, modId: id } });
const statChanges = (count) => Array.from({ length: count }, (_, index) => ({ type: "stat_changed", payload: { country: `Country ${index % 60}`, stat: "stability", from: 50, to: 51 } }));
const busyScripts = (count) => `var n = 0\n${Array.from({ length: count }, () => "when stat changed {\n  repeat 1000 { n += 1 }\n}").join("\n")}`;

test("I1: one batch gives a program its share and no more: a mod inside every limit cannot hold a turn", () => {
  const engine = createProgramEngine({ entries: [modEntry("greedy", busyScripts(16)), modEntry("modest", 'var heard = 0\nwhen stat changed {\n  heard += 1\n}')] });
  const started = Date.now();
  const result = engine.process(statChanges(360), context());
  assert.deepEqual(result.overBudget, ["mod:greedy:main"], "named once");
  // 16 scripts on 360 triggers would count 5,760,000 without the share.
  assert.ok(engine.programState("mod:greedy:main").vars.n < PROGRAM_BATCH_LIMITS.programSteps, `counted ${engine.programState("mod:greedy:main").vars.n}`);
  assert.equal(engine.programState("mod:modest:main").vars.heard, 360, "the others hear everything");
  assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
  // The next batch starts afresh.
  const next = engine.process(statChanges(1), context());
  assert.deepEqual(next.overBudget, []);
});

test("I1: the mods of a game share one pool, and the scenario's scripted events have their own", () => {
  const mods = Array.from({ length: 12 }, (_, index) => modEntry(`m${index}`, busyScripts(16)));
  const scripted = event("event:watch", "Watch", "var heard = 0\nwhen stat changed {\n  heard += 1\n}");
  const engine = createProgramEngine({ entries: [...mods, scripted] });
  const result = engine.process(statChanges(360), context());
  const counted = mods.reduce((sum, entry) => sum + engine.programState(entry.key).vars.n, 0);
  assert.ok(counted < PROGRAM_BATCH_LIMITS.modSteps, `the mods counted ${counted} together`);
  assert.equal(result.overBudget.length, 12);
  assert.equal(engine.programState("event:watch").vars.heard, 360, "no mod starves the scenario's events");
});

test("I1: the rounds of one batch are one batch: the tally is carried through them", () => {
  const engine = createProgramEngine({ entries: [modEntry("greedy", busyScripts(16))] });
  const tally = createBatchTally();
  const first = engine.process(statChanges(1), context(), { tally });
  assert.deepEqual(first.overBudget, [], "16 runs are inside the share");
  const second = engine.process(statChanges(1), context(), { tally });
  assert.deepEqual(second.overBudget, ["mod:greedy:main"], "the second round goes on from the first's count");
  // Without a carried tally every call is a batch of its own.
  assert.deepEqual(engine.process(statChanges(1), context()).overBudget, []);
});

test("I1: a player's answer is heard even when its program has spent its share", () => {
  const asker = modEntry("asker", `var answered = 0\nwhen game start {\n  ask("Well?", "Yes", "No")\n  answered += 1\n}\n${Array.from({ length: 16 }, () => "when stat changed {\n  repeat 1000 { answered += 0 }\n}").join("\n")}`);
  const engine = createProgramEngine({ entries: [asker] });
  const asked = engine.process([{ type: "game_start", payload: {} }], context());
  const result = engine.process([...statChanges(40), { type: "choice_made", payload: { ask: asked.asks[0].id, choice: "Yes" } }], context());
  assert.deepEqual(result.overBudget, ["mod:asker:main"]);
  assert.equal(engine.programState("mod:asker:main").vars.answered, 1);
  assert.equal(engine.asks().length, 0);
});

test("I2: a batch's words are bounded where they are said, not gathered by the thousand first", () => {
  const loud = { key: "event:loud", kind: "event", program: { variables: [], scripts: [{ when: { trigger: "turn" }, do: [{ op: "repeat", times: { op: "num", value: 1000 }, do: [{ op: "toast", text: "again" }] }] }] }, source: { kind: "event", name: "Loud" } };
  const engine = createProgramEngine({ entries: [loud] });
  const said = { words: 0, ui: 0 };
  const result = engine.process([{ type: "turn", payload: {} }], context(), { said });
  assert.equal(result.messages.length, MOST_MESSAGES_PER_BATCH);
  assert.equal(said.words, MOST_MESSAGES_PER_BATCH);
  // The count is the batch's: a second round adds nothing.
  assert.equal(engine.process([{ type: "turn", payload: {} }], context(), { said }).messages.length, 0);
});

test("I4: the engine hands out a serial that never repeats and is kept in its state", () => {
  const engine = createProgramEngine({ entries: [] });
  assert.deepEqual([engine.nextSeq(), engine.nextSeq()], [1, 2]);
  const reloaded = createProgramEngine({ entries: [], state: JSON.parse(JSON.stringify(engine.state())) });
  assert.equal(reloaded.nextSeq(), 3);
});

test("N1: a save's state is read by its own keys: \"__proto__\" names no program and no question", () => {
  const raw = JSON.parse('{"programs":{"__proto__":{"hash":"x","vars":{"polluted":true},"threads":{}},"constructor":{"hash":"x","vars":{},"threads":{}},"mod:faith:main":{"hash":"h","vars":{},"threads":{}}},"asks":{"__proto__":{"key":"mod:faith:main","question":"?","options":["a","b"]},"ask-4":{"key":"mod:faith:main","question":"?","options":["a","b"]}}}');
  const state = normalizeProgramState(raw);
  assert.deepEqual(Object.keys(state.programs), ["mod:faith:main"]);
  assert.equal(Object.getPrototypeOf(state.programs), Object.prototype);
  assert.deepEqual(Object.keys(state.asks), ["ask-4"]);
  assert.equal(Object.getPrototypeOf(state.asks), Object.prototype);
  assert.equal({}.polluted, undefined);
});

test("M2: a script waiting 26 lists deep carries on where it was after the game is reopened", () => {
  const nest = (depth, body) => (depth === 0 ? body : `if true {\n${nest(depth - 1, body)}\n}`);
  const text = `when game start {\n${nest(26, 'wait 5 days\nmessage("after")')}\n  message("level 0")\n}`;
  const entry = modEntry("deep", text);
  const engine = createProgramEngine({ entries: [entry] });
  engine.process([{ type: "game_start", payload: {} }], context("1900-01-01"));
  const saved = JSON.parse(JSON.stringify(engine.state()));
  assert.equal(saved.programs["mod:deep:main"].threads[0].stack.length, 27);
  const reopened = createProgramEngine({ entries: [entry], state: saved });
  assert.equal(reopened.programState("mod:deep:main").threads[0].stack.length, 27, "every level of where it was");
  const result = reopened.process([{ type: "turn", payload: { days: 9, fromDate: "1900-01-01", toDate: "1900-01-10", round: 3 } }], context("1900-01-10"));
  assert.deepEqual(result.actions.map((action) => action.args.text), ["after", "level 0"]);
});

test("M2: a saved thread deeper than its kind allows is dropped, never resumed somewhere else", () => {
  const entry = modEntry("deep", 'when game start {\n  wait 5 days\n  message("after")\n}');
  const engine = createProgramEngine({ entries: [entry] });
  engine.process([{ type: "game_start", payload: {} }], context("1900-01-01"));
  const saved = JSON.parse(JSON.stringify(engine.state()));
  const thread = saved.programs["mod:deep:main"].threads[0];
  thread.stack = Array.from({ length: 40 }, () => ({ ...thread.stack[0] }));
  const reopened = createProgramEngine({ entries: [entry], state: saved });
  assert.deepEqual(reopened.programState("mod:deep:main").threads, {});
});

// Review of 2026-12-08: a thread waiting inside blocks of the mod's own, run one inside another, stands
// deeper than the script's own nesting; it was dropped when the game was reopened.
test("a script waiting inside blocks of its own, twenty deep, carries on after the game is reopened", () => {
  const text = `when game start {
  down(20)
  message("back")
}
define down(n) {
  if n > 0 {
    down(n - 1)
  } else {
    wait 5 days
    message("deep")
  }
}`;
  const entry = modEntry("blocks", text);
  const engine = createProgramEngine({ entries: [entry] });
  engine.process([{ type: "game_start", payload: {} }], context("1900-01-01"));
  const saved = JSON.parse(JSON.stringify(engine.state()));
  const depth = saved.programs["mod:blocks:main"].threads[0].stack.length;
  assert.ok(depth > 30, `${depth} levels: deeper than a script alone may be`);
  const reopened = createProgramEngine({ entries: [entry], state: saved });
  assert.equal(reopened.programState("mod:blocks:main").threads[0].stack.length, depth, "every level of where it was");
  const result = reopened.process([{ type: "turn", payload: { days: 9, fromDate: "1900-01-01", toDate: "1900-01-10", round: 3 } }], context("1900-01-10"));
  assert.deepEqual(result.actions.map((action) => action.args.text), ["deep", "back"]);
});

test("a block's input reads only what the call gave it: never a name every object has", async () => {
  const { createStageEngine } = await import("./stageEngine.js");
  // Checked programs cannot name an input so; a program handed to the interpreter as it is still reads nothing more.
  const program = { format: "oh-stage-program", version: 1, variables: [{ name: "z", scope: "game", type: "text", initial: "" }, { name: "w", scope: "game", type: "text", initial: "" }],
    blocks: [{ name: "f", params: ["__proto__"], do: [{ op: "setVar", name: "z", value: { op: "param", name: "__proto__" } }, { op: "setVar", name: "w", value: { op: "param", name: "constructor" } }] }],
    scripts: [{ when: { trigger: "green_flag" }, do: [{ op: "runBlock", name: "f", a: { op: "text", value: "hello" } }] }] };
  const engine = createStageEngine({ programs: [{ key: "p", program }] });
  engine.start();
  assert.deepEqual(engine.variables("p"), { z: "hello", w: "" });
});

// Review of 2026-12-08: a "wait for ... if" inside a block of the author's own
// was refused by the checker (its fields unknown there), and once let through
// it read the block's inputs as "" and never resumed.
test("a wait for a trigger with a filter, inside a block of one's own, is checked as in a script and resumes on its inputs", () => {
  const text = 'when turn {\n  await("x")\n}\ndefine await(word) {\n  wait for mod message (m) if m.text == word\n  message(join("got ", m.text))\n}';
  const inScript = parseProgramText('when turn {\n  wait for mod message (m) if m.text == "x"\n  message("got")\n}', { kind: "mod" });
  assert.equal(checkProgram(inScript.program, { kind: "mod" }).ok, true, "in a script");
  const program = compile(text, "mod");
  assert.equal(checkProgram(parseProgramText('when turn {\n  later()\n}\ndefine later() {\n  wait for mod message (m) if m.text == "x"\n}', { kind: "mod" }).program, { kind: "mod" }).ok, true, "in a block, as in a script");
  // A field of no trigger the block waits for is still refused there.
  assert.equal(checkProgram(parseProgramText('when turn {\n  later()\n}\ndefine later() {\n  message(m.text)\n}', { kind: "mod" }).program ?? {}, { kind: "mod" }).ok, false);
  const engine = createProgramEngine({ entries: [{ key: "mod:w", kind: "mod", program, source: { kind: "mod", name: "Waiter", modId: "w" } }], seed: "s" });
  engine.process([{ type: "turn", payload: {} }], context());
  const other = engine.process([{ type: "mod_message", fromMod: "b", payload: { from: "B", text: "y" } }], context());
  assert.deepEqual(other.actions, [], "another word: still waiting");
  const heard = engine.process([{ type: "mod_message", fromMod: "b", payload: { from: "B", text: "x" } }], context());
  assert.deepEqual(heard.actions.map((action) => [action.op, action.args.text]), [["message", "got x"]]);
});
