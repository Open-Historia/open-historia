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
import { createProgramEngine, normalizeProgramState } from "./programEngine.js";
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
