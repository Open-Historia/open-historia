/*! Open Historia — achievement engine tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/achievements/engine.test.js
//
// The invariants: a script starts on its trigger when its filter holds, and
// only once at a time; a waiting script is kept as plain JSON and carries on
// in a later batch (or a later session), by an event, a condition, a held
// condition, days passing or a date crossed, BC included; timeouts and broken
// holds take their own way out; variables and progress live in the game or
// the profile as declared, and progress unlocks at its target; an unlock
// happens once and ends the achievement; unlocks are triggers too; loops and
// steps are bounded, and a program past its budget is stopped alone; the same
// inputs always give the same state; and what achievements read of the world
// (reads.js) is the world's own records.

import test from "node:test";
import assert from "node:assert/strict";

import { LIMITS, validateProgram } from "./programFormat.js";
import { TRIGGERS, TRIGGER_IDS } from "./triggers.js";
import { createAchievementEngine, normalizeEngineState } from "./engine.js";
import { evaluate, sameValue, stepBudget } from "./interpreter.js";
import { buildFacts } from "./worldFacts.js";
import { createReader } from "./reads.js";
import { createMemoryProfile } from "./memoryProfile.js";
import {
  addProgress, addToSet, and, bool, changeVar, contains, declare, div, eq, field, ge, hold, is, num, on, onDate,
  player, program, read, repeat, setProgress, setSize, setVar, text, toast, unlock, variable, waitDays, waitFor,
  waitHeld, waitUntil,
} from "./build.js";

const CATALOG = [
  { id: "r1", name: "Alsace", country: "France" },
  { id: "r2", name: "Brittany", country: "France" },
  { id: "r3", name: "Normandy", country: "France" },
  { id: "r4", name: "Provence", country: "France" },
  { id: "r5", name: "Savoy", country: "France" },
  { id: "r6", name: "Castile", country: "Spain" },
  { id: "r7", name: "Aragon", country: "Spain" },
  { id: "r8", name: "Leon", country: "Spain" },
  { id: "r9", name: "Lazio", country: "Italy" },
  { id: "r10", name: "Moskva", country: "Россия" },
];

const makeProfile = () => createMemoryProfile();

const entry = (id, raw, extra = {}) => {
  const checked = validateProgram(raw);
  assert.ok(checked.ok, `${id}: ${JSON.stringify(checked.problems)}`);
  return { key: `global:${id}`, def: { id, title: id, ...extra, program: checked.program } };
};

// One reading of a world, as the engine is handed it.
const contextOf = (profile, date = "1900-01-01", { world = {}, country = "France", round = 1, catalog = CATALOG, scenarioKey = "" } = {}) => {
  const facts = buildFacts({ world, game: { country, gameDate: date, startDate: "1900-01-01", round }, catalog });
  return {
    player: country,
    game: { date, startDate: "1900-01-01", round, difficulty: "hard", scenarioName: "Test", shared: false },
    reader: createReader({ facts, world, profile, scenarioKey }),
  };
};
const keys = (result) => result.unlocked.map((item) => item.key);
const turn = (fromDate, toDate, round = 2) => ({ type: "turn", payload: { days: 0, fromDate, toDate, round } });
const warEnded = (result, losers = ["Spain"]) => ({ type: "war_ended", payload: { war: "W", result, winners: ["France"], losers, dissolved: [], enemies: losers, allies: [], days: 30, playerRole: "attacker", involvesPlayer: true } });
const treatySigned = (type, parties = ["France", "Spain"]) => ({ type: "treaty_signed", payload: { type, parties, others: parties.filter((name) => name !== "France"), guarantor: "", involvesPlayer: true, withGroup: false } });
const holding = (count) => ({ regionOwnershipOverrides: Object.fromEntries(["r1", "r2", "r3", "r4", "r5"].slice(count).map((id) => [id, "Spain"])) });

// A sample value of a field's type, and another.
const sample = (type, other = false) => {
  if (type === "number") return other ? 8 : 7;
  if (type === "bool") return !other;
  if (type === "list") return other ? ["Spain"] : ["France"];
  return other ? "Spain" : "France";
};

test("every trigger starts its scripts, and their filters are applied", () => {
  for (const trigger of TRIGGER_IDS) {
    const [name, spec] = Object.entries(TRIGGERS[trigger].fields)[0];
    const filter = spec.type === "list" ? contains(field(name), "France")
      : spec.type === "bool" ? eq(field(name), bool(true))
        : spec.type === "number" ? eq(field(name), num(7)) : eq(field(name), text("France"));
    const script = trigger === "date_reached"
      ? { when: { trigger, date: "1900-06-01", filter }, do: [unlock()] }
      : on(trigger, filter, unlock());
    const profile = makeProfile();
    const engine = createAchievementEngine({ entries: [entry("t", { scripts: [script] })], profile });
    const event = (other) => ({ type: trigger, ...(trigger === "date_reached" ? { date: "1900-06-01" } : {}), payload: { [name]: sample(spec.type, other) } });
    assert.deepEqual(keys(engine.process([event(true)], contextOf(profile))), [], `${trigger}: the filter let through what it should not`);
    assert.deepEqual(keys(engine.process([event(false)], contextOf(profile))), ["global:t"], `${trigger}: did not start`);
  }
});

test("another trigger starts nothing; a date hat starts only on its own date", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({ entries: [entry("t", program(on("war_started", unlock())))], profile });
  assert.deepEqual(keys(engine.process([warEnded("won")], contextOf(profile))), []);
  const dated = createAchievementEngine({ entries: [entry("d", program(onDate("1900-06-01", unlock())))], profile });
  assert.deepEqual(keys(dated.process([{ type: "date_reached", date: "1900-07-01", payload: {} }], contextOf(profile))), []);
});

test("a script runs once at a time: its trigger firing while it waits starts nothing", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({
    entries: [entry("once", program({ variables: [declare("starts")] }, on("turn", changeVar("starts"), waitFor("war_ended"))))],
    profile,
  });
  engine.process([turn("1900-01-01", "1900-02-01")], contextOf(profile, "1900-02-01"));
  engine.process([turn("1900-02-01", "1900-03-01")], contextOf(profile, "1900-03-01"));
  assert.equal(engine.programState("global:once").vars.starts, 1);
  // Once it has ended, the next trigger starts it again.
  engine.process([warEnded("won")], contextOf(profile, "1900-03-01"));
  engine.process([turn("1900-03-01", "1900-04-01")], contextOf(profile, "1900-04-01"));
  assert.equal(engine.programState("global:once").vars.starts, 2);
});

// "Win a war against Spain, then sign a peace settlement within 30 days, then hold 5 regions for a year."
const sequence = () => entry("sequence", program(on(
  "war_ended",
  and(is("result", "won"), contains(field("losers"), "Spain")),
  waitFor("treaty_signed", { filter: and(is("type", "peace_settlement"), contains(field("parties"), "Spain")), within: 30, timeout: [toast("Too slow")] }),
  hold(ge(read("regionCount", { country: player() }), 5), 365, [toast("Ground lost")]),
  unlock(),
)));

test("a sequence across turns: the war won, the peace signed in time, the land held a year", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({ entries: [sequence()], profile });
  assert.deepEqual(keys(engine.process([warEnded("won", ["Italy"])], contextOf(profile))), []);
  assert.deepEqual(engine.programState("global:sequence").threads, {}, "a war against another country starts nothing");
  engine.process([warEnded("won")], contextOf(profile, "1900-01-01", { world: holding(5) }));
  assert.equal(engine.programState("global:sequence").threads[0].wait.kind, "event");
  // Another treaty is not the peace.
  engine.process([treatySigned("trade_economic")], contextOf(profile, "1900-01-05", { world: holding(5) }));
  assert.equal(engine.programState("global:sequence").threads[0].wait.kind, "event");
  engine.process([treatySigned("peace_settlement")], contextOf(profile, "1900-01-20", { world: holding(5) }));
  assert.equal(engine.programState("global:sequence").threads[0].wait.kind, "hold");
  assert.deepEqual(keys(engine.process([turn("1900-01-20", "1900-08-01")], contextOf(profile, "1900-08-01", { world: holding(6 - 1) }))), []);
  const done = engine.process([turn("1900-08-01", "1901-01-21")], contextOf(profile, "1901-01-21", { world: holding(5) }));
  assert.deepEqual(keys(done), ["global:sequence"]);
  assert.deepEqual(done.toasts, []);
});

test("a sequence that runs out of time takes its timeout and ends", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({ entries: [sequence()], profile });
  engine.process([warEnded("won")], contextOf(profile, "1900-01-01", { world: holding(5) }));
  // Day 30 is still in time.
  assert.deepEqual(engine.process([turn("1900-01-01", "1900-01-31")], contextOf(profile, "1900-01-31")).toasts, []);
  const late = engine.process([turn("1900-01-31", "1900-02-15")], contextOf(profile, "1900-02-15", { world: holding(5) }));
  assert.deepEqual(late.toasts.map((item) => item.text), ["Too slow"]);
  assert.deepEqual(engine.programState("global:sequence").threads, {});
  // A peace after the deadline does nothing.
  assert.deepEqual(keys(engine.process([treatySigned("peace_settlement")], contextOf(profile, "1900-03-01", { world: holding(5) }))), []);
});

test("a hold broken takes its own way out and ends", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({ entries: [sequence()], profile });
  engine.process([warEnded("won")], contextOf(profile, "1900-01-01", { world: holding(5) }));
  engine.process([treatySigned("peace_settlement")], contextOf(profile, "1900-01-10", { world: holding(5) }));
  const broken = engine.process([turn("1900-01-10", "1900-05-01")], contextOf(profile, "1900-05-01", { world: holding(4) }));
  assert.deepEqual(broken.toasts.map((item) => item.text), ["Ground lost"]);
  assert.deepEqual(keys(broken), []);
  assert.deepEqual(engine.programState("global:sequence").threads, {});
  // A hold already broken on entry runs its way out at once.
  const early = createAchievementEngine({ entries: [sequence()], profile });
  early.process([warEnded("won")], contextOf(profile, "1900-01-01", { world: holding(3) }));
  assert.deepEqual(early.process([treatySigned("peace_settlement")], contextOf(profile, "1900-01-10", { world: holding(3) })).toasts.map((item) => item.text), ["Ground lost"]);
});

test("waitUntil carries on once its condition holds", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({
    entries: [entry("until", program(on("turn", waitUntil(ge(read("regionCount", { country: player() }), 6)), unlock())))],
    profile,
  });
  assert.deepEqual(keys(engine.process([turn("1900-01-01", "1900-02-01")], contextOf(profile, "1900-02-01"))), []);
  assert.equal(engine.programState("global:until").threads[0].wait.kind, "until");
  const gained = { regionOwnershipOverrides: { r9: "France" } };
  assert.deepEqual(keys(engine.process([], contextOf(profile, "1900-03-01", { world: gained }))), ["global:until"]);
});

test("waitHeld counts days in a row, and a false reading starts the count again", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({
    entries: [entry("held", program(on("turn", waitHeld(ge(read("regionCount", { country: player() }), 5), 100), unlock())))],
    profile,
  });
  const at = (date, count) => engine.process([], contextOf(profile, date, { world: holding(count) }));
  engine.process([turn("1900-01-01", "1900-01-02")], contextOf(profile, "1900-01-02", { world: holding(5) }));
  assert.equal(engine.programState("global:held").threads[0].wait.since !== null, true);
  assert.deepEqual(keys(at("1900-02-20", 4)), []);
  assert.equal(engine.programState("global:held").threads[0].wait.since, null);
  assert.deepEqual(keys(at("1900-03-01", 5)), []);
  // 99 days from 1 March: not yet; 100 days: done.
  assert.deepEqual(keys(at("1900-06-08", 5)), []);
  assert.deepEqual(keys(at("1900-06-09", 5)), ["global:held"]);
});

test("waitDays waits the days", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({ entries: [entry("days", program(on("turn", waitDays(30), unlock())))], profile });
  engine.process([turn("1900-01-01", "1900-01-02")], contextOf(profile, "1900-01-02"));
  assert.deepEqual(keys(engine.process([], contextOf(profile, "1900-01-31"))), []);
  assert.deepEqual(keys(engine.process([], contextOf(profile, "1900-02-01"))), ["global:days"]);
  // Zero days do not wait at all.
  const now = createAchievementEngine({ entries: [entry("now", program(on("turn", waitDays(0), unlock())))], profile });
  assert.deepEqual(keys(now.process([turn("1900-01-01", "1900-01-02")], contextOf(profile, "1900-01-02"))), ["global:now"]);
});

test("a date is reached when a turn crosses it, BC included, and once", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({
    entries: [
      entry("bc", program(onDate("-0500-01-01", unlock()))),
      entry("waits", program(on("game_start", waitFor("date_reached", { date: "-0499-06-01" }), unlock()))),
      entry("exact", program(onDate("1900-06-01", unlock()))),
    ],
    profile,
  });
  engine.process([{ type: "game_start", payload: { fresh: true, scenario: "Ancient", fromCommunity: false } }], contextOf(profile, "-0502-01-01"));
  assert.deepEqual(keys(engine.process([turn("-0502-01-01", "-0501-06-01")], contextOf(profile, "-0501-06-01"))), []);
  assert.deepEqual(keys(engine.process([turn("-0501-06-01", "-0499-01-01")], contextOf(profile, "-0499-01-01"))), ["global:bc"]);
  assert.deepEqual(keys(engine.process([turn("-0499-01-01", "-0499-06-01")], contextOf(profile, "-0499-06-01"))), ["global:waits"]);
  // A turn that starts on the date has not crossed it; one that ends on it has.
  assert.deepEqual(keys(engine.process([turn("1900-06-01", "1900-07-01")], contextOf(profile, "1900-07-01"))), []);
  assert.deepEqual(keys(engine.process([turn("1900-05-01", "1900-06-01")], contextOf(profile, "1900-06-01"))), ["global:exact"]);
});

test("variables: game and profile scope, numbers, sets without duplicates and within their cap", () => {
  const profile = makeProfile();
  const raw = program(
    { variables: [declare("count"), declare("label", { type: "text" }), declare("seen", { type: "set" }), declare("ever", { scope: "profile", type: "set" })] },
    on("region_gained",
      changeVar("count"),
      setVar("label", field("region")),
      addToSet("seen", field("region")),
      addToSet("ever", field("region")),
      { op: "if", cond: ge(setSize("ever"), 3), then: [unlock()], else: [] }),
  );
  const gain = (region) => ({ type: "region_gained", payload: { region, from: "Spain" } });
  const first = createAchievementEngine({ entries: [entry("vars", raw)], profile });
  first.process([gain("Castile"), gain("Castile"), gain("Aragon")], contextOf(profile));
  const state = first.programState("global:vars");
  assert.equal(state.vars.count, 3);
  assert.equal(state.vars.label, "Aragon");
  assert.deepEqual(state.vars.seen, ["Castile", "Aragon"]);
  assert.deepEqual(profile.getVar("global:vars", "ever"), ["Castile", "Aragon"]);
  assert.equal(Object.prototype.hasOwnProperty.call(state.vars, "ever"), false, "a profile variable is not kept in the game");
  // Another game: the game's variables start afresh, the profile's carry on.
  const second = createAchievementEngine({ entries: [entry("vars", raw)], profile });
  assert.equal(second.programState("global:vars").vars.count, 0);
  assert.deepEqual(keys(second.process([gain("Leon")], contextOf(profile))), ["global:vars"]);
  assert.deepEqual(second.programState("global:vars").vars, { count: 1, label: "Leon", seen: ["Leon"] });
  // Once unlocked, its triggers change nothing more.
  second.process([gain("Lazio")], contextOf(profile));
  assert.deepEqual(second.programState("global:vars").vars, { count: 1, label: "Leon", seen: ["Leon"] });
});

test("a set holds at most LIMITS.setSize members", () => {
  const profile = makeProfile();
  // A set holds text: the format takes no number for an item, so the count is
  // put in after the check, to give the engine more distinct members than fit.
  const big = entry("big", program({ variables: [declare("n"), declare("items", { type: "set" })] },
    on("turn", repeat(LIMITS.setSize + 20, [changeVar("n"), addToSet("items", "placeholder")]))));
  big.def.program.scripts[0].do[0].do[1].item = variable("n");
  const engine = createAchievementEngine({ entries: [big], profile });
  engine.process([turn("1900-01-01", "1900-02-01")], contextOf(profile, "1900-02-01"));
  const state = engine.programState("global:big");
  assert.equal(state.vars.n, LIMITS.setSize + 20);
  assert.equal(state.vars.items.length, LIMITS.setSize);
  assert.equal(state.vars.items[0], "1");
});

test("progress: a game's bar and a profile's, each unlocking at its target", () => {
  const raw = program(on("war_ended", is("result", "won"), addProgress(1)));
  const profile = makeProfile();
  const inGame = (state = null) => createAchievementEngine({ entries: [entry("game-wins", raw, { progress: { target: 2, scope: "game" } })], profile, state });
  const game = inGame();
  assert.deepEqual(keys(game.process([warEnded("won"), warEnded("lost")], contextOf(profile))), []);
  assert.equal(game.programState("global:game-wins").progress, 1);
  // A new game starts its bar again.
  assert.equal(inGame().programState("global:game-wins").progress, 0);
  assert.deepEqual(keys(game.process([warEnded("won")], contextOf(profile))), ["global:game-wins"]);

  const lifetime = () => createAchievementEngine({ entries: [entry("career", raw, { progress: { target: 3, scope: "profile" } })], profile });
  lifetime().process([warEnded("won"), warEnded("won")], contextOf(profile));
  assert.equal(profile.getProgress("global:career"), 2);
  assert.deepEqual(keys(lifetime().process([warEnded("won")], contextOf(profile))), ["global:career"]);
  // setProgress straight to the target unlocks too.
  const fresh = makeProfile();
  const set = createAchievementEngine({ entries: [entry("set", program(on("turn", setProgress(10))), { progress: { target: 10 } })], profile: fresh });
  assert.deepEqual(keys(set.process([turn("1900-01-01", "1900-02-01")], contextOf(fresh, "1900-02-01"))), ["global:set"]);
});

test("an unlock happens once and ends the achievement", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({
    entries: [entry("once", program(on("turn", unlock(), unlock(), toast("after")), on("war_ended", toast("still here"))))],
    profile,
  });
  const first = engine.process([turn("1900-01-01", "1900-02-01"), turn("1900-02-01", "1900-03-01")], contextOf(profile, "1900-03-01"));
  assert.deepEqual(keys(first), ["global:once"]);
  assert.equal(engine.programState("global:once").done, true);
  assert.deepEqual(engine.programState("global:once").threads, {});
  assert.deepEqual(engine.process([warEnded("won")], contextOf(profile)).toasts, []);
  // An engine made for a device that has it unlocked never runs it.
  const later = createAchievementEngine({ entries: [entry("once", program(on("turn", toast("ran"))))], profile });
  assert.deepEqual(later.process([turn("1900-03-01", "1900-04-01")], contextOf(profile, "1900-04-01")).toasts, []);
});

test("an unlock is a trigger: achievements about achievements chain in one batch", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({
    entries: [
      entry("first", program(on("turn", unlock()))),
      entry("second", program(on("achievement_unlocked", is("achievement", "first"), unlock()))),
      entry("count", program(on("achievement_unlocked", ge(read("achievementsUnlocked"), 2), unlock()))),
    ],
    profile,
  });
  assert.deepEqual(keys(engine.process([turn("1900-01-01", "1900-02-01")], contextOf(profile, "1900-02-01"))), ["global:first", "global:second", "global:count"]);
});

test("an unlock made by a wait is a trigger too", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({
    entries: [
      entry("patient", program(on("turn", waitDays(10), unlock()))),
      entry("follower", program(on("achievement_unlocked", is("achievement", "patient"), unlock()))),
    ],
    profile,
  });
  engine.process([turn("1900-01-01", "1900-01-02")], contextOf(profile, "1900-01-02"));
  assert.deepEqual(keys(engine.process([], contextOf(profile, "1900-01-20"))), ["global:patient", "global:follower"]);
});

test("loops are bounded, and a program past its step budget is stopped alone", () => {
  const profile = makeProfile();
  const engine = createAchievementEngine({
    entries: [
      entry("clamped", program({ variables: [declare("n")] }, on("turn", repeat(LIMITS.repeat * 5, [changeVar("n")])))),
      entry("runaway", program({ variables: [declare("n")] }, on("turn", repeat(1000, [repeat(1000, [changeVar("n")])]), unlock()))),
      entry("bystander", program(on("turn", unlock()))),
    ],
    profile,
  });
  let result;
  assert.doesNotThrow(() => {
    result = engine.process([turn("1900-01-01", "1900-02-01")], contextOf(profile, "1900-02-01"));
  });
  assert.equal(engine.programState("global:clamped").vars.n, LIMITS.repeat);
  assert.deepEqual(result.overBudget, ["global:runaway"]);
  assert.ok(engine.programState("global:runaway").vars.n < LIMITS.steps);
  assert.deepEqual(engine.programState("global:runaway").threads, {});
  assert.deepEqual(keys(result), ["global:bystander"]);
  // A value has no loop: the node budget (programFormat.js LIMITS.nodes) is all
  // a filter can cost, and it is far under the step budget.
  assert.ok(LIMITS.nodes < LIMITS.steps);
});

test("the same inputs give the same state", () => {
  const run = () => {
    const profile = makeProfile();
    const engine = createAchievementEngine({ entries: [sequence(), entry("career", program(on("war_ended", is("result", "won"), addProgress(1))), { progress: { target: 5 } })], profile, owner: "g1" });
    engine.process([warEnded("won")], contextOf(profile, "1900-01-01", { world: holding(5) }));
    engine.process([treatySigned("peace_settlement")], contextOf(profile, "1900-01-10", { world: holding(5) }));
    engine.process([turn("1900-01-10", "1900-05-01"), warEnded("won")], contextOf(profile, "1900-05-01", { world: holding(5) }));
    return JSON.stringify(engine.state());
  };
  assert.equal(run(), run());
});

test("a waiting script survives the save: the state as JSON carries it on in a new engine", () => {
  const profile = makeProfile();
  const first = createAchievementEngine({ entries: [sequence()], profile });
  first.process([warEnded("won")], contextOf(profile, "1900-01-01", { world: holding(5) }));
  const saved = JSON.parse(JSON.stringify(first.state()));
  const second = createAchievementEngine({ entries: [sequence()], profile, state: saved });
  assert.equal(second.programState("global:sequence").threads[0].wait.trigger, "treaty_signed");
  second.process([treatySigned("peace_settlement")], contextOf(profile, "1900-01-10", { world: holding(5) }));
  assert.deepEqual(keys(second.process([], contextOf(profile, "1901-01-11", { world: holding(5) }))), ["global:sequence"]);
});

test("a changed program starts afresh but keeps its progress; a corrupted thread is dropped", () => {
  const profile = makeProfile();
  const firstProgram = program(on("war_ended", is("result", "won"), addProgress(1), waitFor("treaty_signed")));
  const first = createAchievementEngine({ entries: [entry("p", firstProgram, { progress: { target: 9 } })], profile });
  first.process([warEnded("won"), warEnded("won")], contextOf(profile));
  const saved = JSON.parse(JSON.stringify(first.state()));
  assert.equal(saved.programs["global:p"].progress, 1);
  assert.ok(saved.programs["global:p"].threads[0]);
  const changed = createAchievementEngine({ entries: [entry("p", program(on("war_ended", addProgress(2))), { progress: { target: 9 } })], profile, state: saved });
  assert.deepEqual(changed.programState("global:p").threads, {});
  assert.equal(changed.programState("global:p").progress, 1);
  // The same program with a thread that points nowhere: the thread goes, the rest stays.
  for (const corrupt of [
    (thread) => { thread.stack[0].path = [7, "do"]; },
    (thread) => { thread.wait.at = [0, "do", 99]; },
    (thread) => { thread.stack = "nope"; },
    (thread) => { thread.script = "0"; },
  ]) {
    const copy = JSON.parse(JSON.stringify(saved));
    corrupt(copy.programs["global:p"].threads[0]);
    const read = createAchievementEngine({ entries: [entry("p", firstProgram, { progress: { target: 9 } })], profile, state: copy });
    assert.deepEqual(read.programState("global:p").threads, {});
    assert.equal(read.programState("global:p").progress, 1);
    assert.doesNotThrow(() => read.process([warEnded("won")], contextOf(profile)));
  }
  // State that is not state at all reads as none.
  for (const junk of [null, "x", [], { programs: "x" }, { programs: { "global:p": "x" } }]) {
    assert.deepEqual(normalizeEngineState(junk).programs, {});
  }
});

test("values: names compared as names, numbers as numbers, nothing divided by zero", () => {
  const env = { payload: {}, game: { date: "1900-03-01", startDate: "1900-01-01", round: 4 }, player: "France", reader: null, vars: { get: () => null }, progress: () => 0, spend: stepBudget() };
  assert.equal(sameValue("Côte d'Ivoire", "cote d’ivoire"), true);
  assert.equal(sameValue("Россия", "РОССИЯ"), true);
  assert.equal(sameValue("Russia", "Russian Federation"), false);
  assert.equal(sameValue(3, "3"), true);
  assert.equal(sameValue(true, 1), true);
  assert.equal(sameValue("", ""), true);
  assert.equal(evaluate(div(4, 0), env), 0);
  assert.equal(evaluate({ op: "daysPlayed" }, env), 59);
  assert.equal(evaluate({ op: "round" }, env), 4);
  assert.equal(evaluate({ op: "roundOff", a: num(2.6) }, env), 3);
  assert.equal(evaluate({ op: "year" }, env), 1900);
  assert.equal(evaluate(ge(field("missing"), 1), env), false, "a missing value compares as nothing");
});

// --- What achievements read of the world (reads.js) -------------------------------

const WORLD = {
  regionOwnershipOverrides: { g2: "Spain" },
  countryStats: { France: { stability: 70, economy: { gdp: 2.5 }, customStats: { morale: 9 } } },
  internationalReputation: { France: 66 },
  intelligence: { Spain: 55 },
  warWeariness: [{ country: "France", value: 30 }],
  warResources: [{ country: "France", value: 70 }],
  relations: [{ id: "x", a: "France", b: "Spain", score: -40, status: "strained" }],
  agreements: [
    { id: "a1", type: "alliance", status: "active", parties: ["France", "Italy"] },
    { id: "a2", type: "trade_economic", status: "ended", parties: ["France", "Spain"] },
  ],
  wars: [
    { id: "w1", status: "active", sideA: ["France"], sideB: ["Spain"], startedDate: "1900-01-01" },
    { id: "w2", status: "ended", sideA: ["France"], sideB: ["Italy"], startedDate: "1890-01-01", endedDate: "1891-01-01", outcome: { lost: ["Italy"] } },
    { id: "w3", status: "ended", sideA: ["Spain"], sideB: ["France"], startedDate: "1880-01-01", endedDate: "1881-01-01", outcome: { lost: ["France"] } },
  ],
  puppets: [{ id: "p1", overlord: "France", puppet: "Россия", kind: "satellite", status: "active" }],
  units: [
    { id: "u1", ownerCode: "France", type: "army", status: "idle" },
    { id: "u2", ownerCode: "France", type: "navy", status: "pending" },
    { id: "u3", ownerCode: "France", type: "army", status: "defeated" },
    { id: "u4", ownerCode: "Spain", type: "army", status: "idle" },
  ],
  markers: [
    { id: "m1", ownerCode: "France", family: "military", status: "active" },
    { id: "m2", ownerCode: "France", family: "military", status: "destroyed" },
    { id: "m3", ownerCode: "France", family: "infrastructure", status: "under_construction" },
  ],
  spies: [{ id: "s1", owner: "France", target: "Spain", status: "active" }, { id: "s2", owner: "France", target: "Italy", status: "exposed" }],
  projects: [{ id: "pr1", ownerCode: "France", status: "active" }, { id: "pr2", ownerCode: "France", status: "complete" }, { id: "pr3", ownerCode: "France", status: "failed" }],
  groups: { Cartel: { name: "Cartel" } },
  groupAreas: { r6: "Cartel", r7: "Cartel" },
};
const READ_CATALOG = [...CATALOG, { id: "g1", name: "Georgia", country: "France" }, { id: "g2", name: "Georgia", country: "France" }];

const reader = (world = WORLD, profile = makeProfile(), scenarioKey = "") => createReader({
  facts: buildFacts({ world, game: { country: "France", gameDate: "1900-01-01", startDate: "1900-01-01", round: 1 }, catalog: READ_CATALOG }),
  world,
  profile,
  scenarioKey,
});

test("reads: the map", () => {
  const r = reader();
  assert.equal(r.read("regionCount", { country: "France" }), 6);
  assert.equal(r.read("regionCount", { country: "spain" }), 4);
  assert.equal(r.read("regionTotal", {}), 12);
  assert.equal(r.read("regionShare", { country: "France" }), 50);
  assert.equal(r.read("regionRank", { country: "France" }), 1);
  assert.equal(r.read("regionRank", { country: "Spain" }), 2);
  assert.equal(r.read("regionRank", { country: "Atlantis" }), 0);
  assert.equal(r.read("largestCountry", {}), "France");
  assert.equal(r.read("regionOwner", { region: "castile" }), "Spain");
  assert.equal(r.read("regionOwner", { region: "Nowhere" }), "");
  // A name the map gives two regions names both: the country must hold every one.
  assert.equal(r.read("ownsRegion", { country: "France", region: "Georgia" }), false);
  assert.equal(reader({ ...WORLD, regionOwnershipOverrides: {} }).read("ownsRegion", { country: "France", region: "Georgia" }), true);
  assert.equal(r.read("ownsRegion", { country: "France", region: "Nowhere" }), false);
  assert.equal(r.read("polityExists", { country: "Italy" }), true);
  assert.equal(r.read("polityExists", { country: "Atlantis" }), false);
  assert.equal(r.read("polityCount", {}), 4);
});

test("reads: figures, the sheet's and the game's own", () => {
  const r = reader();
  assert.equal(r.read("stat", { country: "France", stat: "stability" }), 70);
  assert.equal(r.read("stat", { country: "france", stat: "economy.gdp" }), 2.5);
  assert.equal(r.read("stat", { country: "France", stat: "customStats.morale" }), 9);
  assert.equal(r.read("stat", { country: "France", stat: "military.land" }), null);
  assert.equal(r.read("stat", { country: "Spain", stat: "stability" }), null);
  assert.equal(r.read("stat", { country: "France", stat: "reputation" }), 66);
  assert.equal(r.read("stat", { country: "Spain", stat: "reputation" }), null);
  assert.equal(r.read("stat", { country: "Spain", stat: "intelligence" }), 55);
  assert.equal(r.read("stat", { country: "France", stat: "warWeariness" }), 30);
  assert.equal(r.read("stat", { country: "Spain", stat: "warWeariness" }), 0);
  assert.equal(r.read("stat", { country: "France", stat: "warResources" }), 70);
  assert.equal(r.read("stat", { country: "Spain", stat: "warResources" }), 100);
});

test("reads: relations and treaties", () => {
  const r = reader();
  assert.equal(r.read("relation", { a: "Spain", b: "France" }), -40);
  assert.equal(r.read("relation", { a: "France", b: "Italy" }), null);
  assert.equal(r.read("relationStatus", { a: "France", b: "Spain" }), "strained");
  assert.equal(r.read("relationStatus", { a: "France", b: "Italy" }), "unknown");
  assert.equal(r.read("relationCount", { country: "France", status: "strained" }), 1);
  assert.equal(r.read("relationCount", { country: "France", status: "any" }), 1);
  assert.equal(r.read("relationCount", { country: "France", status: "friendly" }), 0);
  assert.equal(r.read("treatyInForce", { type: "alliance", a: "France", b: "" }), true);
  assert.equal(r.read("treatyInForce", { type: "any", a: "France", b: "Italy" }), true);
  assert.equal(r.read("treatyInForce", { type: "alliance", a: "France", b: "Spain" }), false);
  assert.equal(r.read("treatyInForce", { type: "trade_economic", a: "France", b: "Spain" }), false, "an ended treaty is not in force");
  assert.equal(r.read("treatyCount", { country: "France", type: "any" }), 1);
  assert.equal(r.read("puppetCount", { country: "France" }), 1);
  assert.equal(r.read("overlordOf", { country: "россия" }), "France");
  assert.equal(r.read("overlordOf", { country: "Spain" }), "");
});

test("reads: wars", () => {
  const r = reader();
  assert.equal(r.read("atWar", { a: "France", b: "" }), true);
  assert.equal(r.read("atWar", { a: "France", b: "Spain" }), true);
  assert.equal(r.read("atWar", { a: "France", b: "Italy" }), false);
  assert.equal(r.read("atWar", { a: "Italy", b: "any" }), false);
  assert.equal(r.read("warCount", { country: "France" }), 1);
  assert.equal(r.read("everAtWar", { a: "France", b: "Italy" }), true);
  assert.equal(r.read("everAtWar", { a: "Italy", b: "Spain" }), false);
  assert.equal(r.read("warsWon", { country: "France" }), 1);
  assert.equal(r.read("warsLost", { country: "France" }), 1);
  assert.equal(r.read("warsWon", { country: "Spain" }), 1);
});

test("reads: forces, structures, spies, projects, groups", () => {
  const r = reader();
  assert.equal(r.read("unitCount", { country: "France", unitType: "any" }), 1);
  assert.equal(r.read("unitCount", { country: "France", unitType: "army" }), 1);
  assert.equal(r.read("unitCount", { country: "France", unitType: "navy" }), 0, "a pending deployment is no unit yet");
  assert.equal(r.read("structureCount", { country: "France", family: "any" }), 1);
  assert.equal(r.read("structureCount", { country: "France", family: "military" }), 1);
  assert.equal(r.read("structureCount", { country: "France", family: "infrastructure" }), 0);
  assert.equal(r.read("spyCount", { country: "France", status: "any" }), 2);
  assert.equal(r.read("spyCount", { country: "France", status: "active" }), 1);
  assert.equal(r.read("projectCount", { country: "France", status: "open" }), 1);
  assert.equal(r.read("projectCount", { country: "France", status: "complete" }), 1);
  assert.equal(r.read("projectCount", { country: "France", status: "any" }), 3);
  assert.equal(r.read("groupExists", { group: "cartel" }), true);
  assert.equal(r.read("isGroup", { country: "Spain" }), false);
  assert.equal(r.read("groupCount", {}), 1);
  assert.equal(r.read("groupRegions", { group: "Cartel" }), 2);
});

test("reads: this device's achievements, the game's and the scenario's", () => {
  const profile = makeProfile();
  profile.unlock("global:first-steps");
  profile.unlock("scenario:sc1:hold-paris");
  const r = reader(WORLD, profile, "sc1");
  assert.equal(r.read("achievementsUnlocked", {}), 2);
  assert.equal(r.read("achievementUnlocked", { achievement: "first-steps" }), true);
  assert.equal(r.read("achievementUnlocked", { achievement: "hold-paris" }), true);
  assert.equal(r.read("achievementUnlocked", { achievement: "other" }), false);
  assert.equal(reader(WORLD, profile, "sc2").read("achievementUnlocked", { achievement: "hold-paris" }), false);
  // Each answer is kept for the reading.
  assert.equal(r.read("regionCount", { country: "France" }), r.read("regionCount", { country: "France" }));
});

// Review 2026-12-03, N3: a crafted save cannot reach a prototype through a program's key.
test("N3: a program kept under a key that is not an achievement's is not read", () => {
  const state = normalizeEngineState(JSON.parse('{"programs":{"__proto__":{"hash":"x","vars":{"polluted":1}},"global:ok":{"hash":"h"},"other":{"hash":"y"}}}'));
  assert.deepEqual(Object.keys(state.programs), ["global:ok"]);
  assert.equal(Object.getPrototypeOf(state.programs), Object.prototype);
  assert.equal(state.programs.vars, undefined);
});

// Review 2026-12-03, M4: a profile variable named after an Object member reads its own value.
test("M4: a profile variable named toString starts from its declared value", () => {
  const profile = makeProfile();
  const raw = program(
    { variables: [declare("toString", { scope: "profile" }), declare("constructor", { scope: "profile", type: "set" })] },
    on("turn", changeVar("toString"), addToSet("constructor", "x"), { op: "if", cond: ge(variable("toString"), 2), then: [unlock()], else: [] }),
  );
  const engine = createAchievementEngine({ entries: [entry("names", raw)], profile });
  engine.process([turn("1900-01-01", "1900-02-01")], contextOf(profile, "1900-02-01"));
  assert.equal(profile.getVar("global:names", "toString"), 1);
  assert.deepEqual(profile.getVar("global:names", "constructor"), ["x"]);
  assert.deepEqual(keys(createAchievementEngine({ entries: [entry("names", raw)], profile }).process([turn("1900-02-01", "1900-03-01")], contextOf(profile, "1900-03-01"))), ["global:names"]);
});

// Review 2026-12-03, I4: a scenario's programs are held to a budget per
// batch, not only per run, so a busy turn cannot freeze the game; the game's
// own achievements are never starved by them. M5: and their toasts are capped.
const statChanged = (index) => ({ type: "stat_changed", payload: { country: "France", stat: `custom${index}`, before: 0, after: 1, delta: 1, isPlayer: true } });

test("I4: a scenario's sloppy programs stop at the batch's budget; the game's own still run", () => {
  const profile = makeProfile();
  const sloppy = program({ variables: [declare("n")] }, ...Array.from({ length: 16 }, () => on("stat_changed", repeat(1600, [changeVar("n")]))));
  const scenarioEntries = Array.from({ length: 10 }, (_, index) => {
    const checked = validateProgram(sloppy);
    assert.ok(checked.ok, JSON.stringify(checked.problems));
    return { key: `scenario:hub:sloppy-${index}`, def: { id: `sloppy-${index}`, title: "Sloppy", program: checked.program } };
  });
  const own = entry("own", program({ variables: [declare("seen")] }, on("stat_changed", changeVar("seen"), { op: "if", cond: ge(variable("seen"), 100), then: [unlock()], else: [] })));
  const engine = createAchievementEngine({ entries: [...scenarioEntries, own], profile });
  const started = Date.now();
  const result = engine.process(Array.from({ length: 100 }, (_, index) => statChanged(index)), contextOf(profile));
  const took = Date.now() - started;
  assert.ok(took < 1500, `the batch took ${took} ms`);
  assert.equal(result.overBudget.length, 10, "every sloppy program is reported once");
  assert.deepEqual(keys(result), ["global:own"], "the game's own heard every trigger");
});

test("M5: a batch shows at most 3 toasts of one achievement and 6 in all", () => {
  const profile = makeProfile();
  const chatty = (index) => {
    const checked = validateProgram(program(on("stat_changed", toast("Again!"))));
    return { key: `scenario:hub:chatty-${index}`, def: { id: `chatty-${index}`, title: "Chatty", program: checked.program } };
  };
  const alone = createAchievementEngine({ entries: [chatty(0)], profile }).process(Array.from({ length: 50 }, (_, index) => statChanged(index)), contextOf(profile));
  assert.equal(alone.toasts.length, 3);
  const engine = createAchievementEngine({ entries: [chatty(1), chatty(2), chatty(3), chatty(4)], profile });
  const result = engine.process(Array.from({ length: 50 }, (_, index) => statChanged(index)), contextOf(profile));
  assert.equal(result.toasts.length, 6);
});

// Review 2026-12-03, M2: the profile changes during a batch, so what it is
// read for (achievements unlocked) is read afresh each time, not remembered.
test("M2: a meta achievement counts the unlocks made earlier in the same batch", () => {
  const profile = createMemoryProfile({ unlocked: ["global:old-1", "global:old-2"] });
  const unlockedCount = { op: "achievementsUnlocked" };
  const first = entry("first", program(on("turn", unlock())));
  const collector = entry("collector", program(on("achievement_unlocked", ge(unlockedCount, 4), unlock())));
  const chain = entry("chain", program(on("achievement_unlocked", is("achievement", "first"), unlock())));
  const engine = createAchievementEngine({ entries: [first, collector, chain], profile });
  const result = engine.process([turn("1900-01-01", "1900-02-01")], contextOf(profile, "1900-02-01"));
  assert.deepEqual(keys(result), ["global:first", "global:chain", "global:collector"]);
});

// Review 2026-12-07, M4: the test above passes with the own-property check
// removed (a number that is not a number counts as nothing). A TEXT variable
// shows it: read through the prototype, "toString" would be a function.
test("M4: a text profile variable named toString reads its own value, never Object's member of that name", () => {
  const profile = makeProfile();
  const raw = program(
    { variables: [declare("count", { scope: "profile" }), declare("toString", { scope: "profile", type: "text", initial: "none" })] },
    // The first statement gives this game a share of the program's variables: an object with no "toString" of its own.
    on("turn", changeVar("count"), { op: "if", cond: eq(variable("toString"), text("none")), then: [unlock()], else: [] }),
  );
  const engine = createAchievementEngine({ entries: [entry("named", raw)], profile });
  assert.deepEqual(keys(engine.process([turn("1900-01-01", "1900-02-01")], contextOf(profile, "1900-02-01"))), ["global:named"]);
});

// Review 2026-12-07, N7: past 2,000 games the oldest shares are folded into the
// profile's count. A folded game opened again still holds its share in its own
// state: it is already counted, and must not be added on top.
test("N7: a game whose share the profile folded away is not counted twice when it is opened again", () => {
  const raw = program(on("war_ended", addProgress(1)));
  const career = entry("career", raw, { progress: { target: 5000, scope: "profile" } });
  // An old game wins three wars...
  const first = makeProfile();
  const old = createAchievementEngine({ entries: [career], profile: first, owner: "old-game" });
  old.process([warEnded("won"), warEnded("won"), warEnded("won")], contextOf(first));
  const saved = JSON.parse(JSON.stringify(old.state()));
  assert.equal(saved.programs["global:career"].shares.progress, 3);
  // ...then 2,000 newer games each win one, and the old game's share is folded away.
  const shares = { "old-game": { rev: 1, progress: { "global:career": 3 }, vars: {} } };
  for (let index = 0; index < 2000; index += 1) shares[`g${index}`] = { rev: 10 + index, progress: { "global:career": 1 }, vars: {} };
  const profile = createMemoryProfile({ profile: { shares } });
  assert.equal(profile.sharesFolded("old-game"), true);
  assert.equal(profile.getProgress("global:career"), 2003);
  // The old game is opened again and wins one more war.
  const reopened = createAchievementEngine({ entries: [career], state: saved, profile, owner: "old-game" });
  reopened.process([warEnded("won")], contextOf(profile));
  assert.equal(profile.getProgress("global:career"), 2004, "one more war, not four");
});

// "Tiers to achievements: once you complete the achievement it opens a new
// achievement that is the same thing but harder" (the owner, 2026-12-07).
test("a tier is closed until the achievement before it is unlocked, then runs", async () => {
  const { normalizeAchievement } = await import("./definitions.js");
  const turnAt = (count) => ({ variables: [{ name: "turns", type: "number", initial: 0 }], scripts: [{ when: { trigger: "turn" }, do: [{ op: "changeVar", name: "turns", by: { op: "num", value: 1 } }, { op: "if", cond: { op: ">=", a: { op: "var", name: "turns" }, b: { op: "num", value: count } }, then: [{ op: "unlock" }], else: [] }] }] });
  const first = normalizeAchievement({ id: "patient", title: "Patient", program: turnAt(1) }).def;
  const second = normalizeAchievement({ id: "very-patient", title: "Very patient", after: "patient", program: turnAt(1) }).def;
  assert.equal(second.after, "patient");
  const profile = makeProfile();
  const engine = createAchievementEngine({ entries: [{ key: "scenario:s:patient", def: first }, { key: "scenario:s:very-patient", def: second }], profile, owner: "g" });
  const context = contextOf(profile);
  engine.process([{ type: "turn", payload: {} }], context);
  assert.equal(profile.isUnlocked("scenario:s:patient"), true);
  assert.equal(profile.isUnlocked("scenario:s:very-patient"), false, "the second tier was closed while the first was earned");
  engine.process([{ type: "turn", payload: {} }], context);
  assert.equal(profile.isUnlocked("scenario:s:very-patient"), true, "and open after it");
});

test("a tier that opens during the game hears the game start then, once: its scripts that start on it begin as it opens", async () => {
  const { normalizeAchievement } = await import("./definitions.js");
  const onStart = { variables: [{ name: "turns", type: "number", initial: 0 }], scripts: [
    { when: { trigger: "game_start" }, do: [{ op: "setVar", name: "turns", value: { op: "num", value: 0 } }] },
    { when: { trigger: "turn" }, do: [{ op: "changeVar", name: "turns", by: { op: "num", value: 1 } }, { op: "if", cond: { op: ">=", a: { op: "var", name: "turns" }, b: { op: "num", value: 1 } }, then: [{ op: "unlock" }], else: [] }] },
  ] };
  const startOnly = { scripts: [{ when: { trigger: "game_start", filter: { op: "=", a: { op: "field", name: "scenario" }, b: { op: "text", value: "Test" } } }, do: [{ op: "unlock" }] }] };
  const first = normalizeAchievement({ id: "patient", title: "Patient", program: onStart }).def;
  const second = normalizeAchievement({ id: "started-again", title: "Started again", after: "patient", program: startOnly }).def;
  const profile = makeProfile();
  const entries = [{ key: "scenario:s:patient", def: first }, { key: "scenario:s:started-again", def: second }];
  const engine = createAchievementEngine({ entries, profile, owner: "g" });
  const context = contextOf(profile);
  engine.process([{ type: "game_start", payload: { fresh: true, scenario: "Test", fromCommunity: false } }], context);
  engine.process([{ type: "turn", payload: {} }], context);
  assert.equal(profile.isUnlocked("scenario:s:patient"), true);
  assert.equal(profile.isUnlocked("scenario:s:started-again"), false, "closed in the batch that earned the one before it");
  // The next batch: it opens, hears the game start it missed (with the scenario's name), and unlocks.
  const saved = JSON.parse(JSON.stringify(engine.state()));
  const reopened = createAchievementEngine({ entries, state: saved, profile, owner: "g" });
  const opened = reopened.process([{ type: "turn", payload: {} }], context);
  assert.equal(profile.isUnlocked("scenario:s:started-again"), true);
  assert.ok(opened.unlocked.some((row) => row.key === "scenario:s:started-again"));
  // In a later game it is open from the start: it hears that game's own start, once.
  const later = makeProfile();
  later.unlock("scenario:s:patient");
  const next = createAchievementEngine({ entries, profile: later, owner: "g2" });
  const result = next.process([{ type: "game_start", payload: { fresh: true, scenario: "Test", fromCommunity: false } }], contextOf(later));
  assert.equal(result.unlocked.filter((row) => row.key === "scenario:s:started-again").length, 1);
  assert.equal(next.state().programs["scenario:s:started-again"].started, true);
});
