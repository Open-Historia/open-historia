/*! Open Historia — achievement program format tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/achievements/programFormat.test.js
//
// The invariants: a program is plain JSON read against closed tables, never
// run as code; anything outside the tables, the types or the budget is refused
// whole (never trimmed into something else), with a code saying where; and
// what is accepted comes back as the engine runs it, unknown keys left out.

import test from "node:test";
import assert from "node:assert/strict";

import { LIMITS, PROGRAM_FORMAT, PROGRAM_VERSION, programHash, programTriggers, validateProgram } from "./programFormat.js";
import {
  addProgress, addToSet, and, changeVar, contains, declare, eq, field, ge, hold, is, not, num, on, onDate,
  player, program, read, repeat, setHas, setVar, text, toast, unlock, variable, waitFor, when,
} from "./build.js";

const codes = (result) => result.problems.map((entry) => entry.code);
const refused = (raw, code) => {
  const result = validateProgram(raw);
  assert.equal(result.ok, false, `expected ${code}, got ok`);
  assert.equal(result.program, null);
  assert.ok(codes(result).includes(code), `expected ${code} in ${JSON.stringify(result.problems)}`);
  return result;
};

test("a well-formed program is accepted and comes back as the engine runs it", () => {
  const raw = program(
    { variables: [declare("wins"), declare("seen", { type: "set" }), declare("lifetime", { scope: "profile" })] },
    on("war_ended", is("result", "won"), changeVar("wins"), addProgress(1)),
    on("war_started", and(eq(field("playerRole"), text("defender")), contains(field("enemies"), "Spain")),
      waitFor("treaty_signed", { filter: is("type", "peace_settlement"), within: 30, timeout: [toast("Too slow")] }),
      hold(ge(read("regionCount", { country: player() }), 5), 365, [toast("Ground lost")]),
      unlock()),
    on("region_gained", addToSet("seen", field("region")), when(setHas("seen", "Alsace"), [unlock()])),
    onDate("1945-05-08", unlock()),
  );
  const result = validateProgram(raw);
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.equal(result.program.format, PROGRAM_FORMAT);
  assert.equal(result.program.version, PROGRAM_VERSION);
  assert.equal(result.program.scripts.length, 4);
  assert.equal(result.program.scripts[3].when.date, "1945-05-08");
  assert.deepEqual(result.program.variables.map((entry) => [entry.name, entry.scope, entry.type, entry.initial]), [
    ["wins", "game", "number", 0],
    ["seen", "game", "set", []],
    ["lifetime", "profile", "number", 0],
  ]);
  // An if is given both its lists, a waitFor its timeout.
  assert.deepEqual(result.program.scripts[2].do[1].else, []);
  assert.deepEqual([...programTriggers(result.program)].sort(), ["date_reached", "region_gained", "treaty_signed", "war_ended", "war_started"]);
});

test("unknown keys are left out at every level", () => {
  const raw = program(on("turn", { op: "unlock", evil: "x" }));
  raw.extra = { note: "not part of the format" };
  raw.scripts[0].comment = "ignored";
  raw.scripts[0].when.extra = 1;
  const result = validateProgram(raw);
  assert.equal(result.ok, true);
  assert.equal("extra" in result.program, false);
  assert.equal("comment" in result.program.scripts[0], false);
  assert.equal("extra" in result.program.scripts[0].when, false);
  assert.deepEqual(result.program.scripts[0].do, [{ op: "unlock" }]);
});

test("what is not a program at all is refused", () => {
  for (const raw of [null, undefined, 3, "program", [], true]) refused(raw, "not-a-program");
  refused({ ...program(on("turn", unlock())), format: "something-else" }, "wrong-format");
  refused({ ...program(on("turn", unlock())), version: PROGRAM_VERSION + 1 }, "newer-version");
  refused({ ...program(on("turn", unlock())), version: 0 }, "bad-version");
  refused({ scripts: [] }, "no-scripts");
  refused({ scripts: "turn" }, "no-scripts");
  refused({ scripts: [null] }, "bad-script");
  refused({ variables: "x", scripts: [on("turn", unlock())] }, "not-a-list");
});

test("the budget: scripts, nodes, depth, variables, text", () => {
  refused({ scripts: Array.from({ length: LIMITS.scripts + 1 }, () => on("turn", unlock())) }, "too-many-scripts");
  // Over the node budget: a long run of statements.
  refused({ scripts: [on("turn", ...Array.from({ length: LIMITS.nodes + 5 }, () => unlock()))] }, "too-many-nodes");
  // Too deep: a value nested past LIMITS.depth.
  let deep = { op: "bool", value: true };
  for (let index = 0; index < LIMITS.depth + 2; index += 1) deep = not(deep);
  refused({ scripts: [on("turn", deep, unlock())] }, "too-deep");
  // And statements nested past it.
  let nested = [unlock()];
  for (let index = 0; index < LIMITS.depth + 2; index += 1) nested = [when(true, nested)];
  refused({ scripts: [on("turn", ...nested)] }, "too-deep");
  refused({
    variables: Array.from({ length: LIMITS.variables + 1 }, (_, index) => declare(`v${index}`)),
    scripts: [on("turn", unlock())],
  }, "too-many-variables");
  refused({ scripts: [on("turn", eq(field("round"), text("x".repeat(LIMITS.text + 1))), unlock())] }, "bad-text");
  refused({ scripts: [on("turn", toast("x".repeat(LIMITS.toast + 1)))] }, "bad-toast");
  refused({ scripts: [on("turn", toast("   "))] }, "bad-toast");
  // Exactly at the limits is fine.
  assert.equal(validateProgram({ scripts: [on("turn", toast("x".repeat(LIMITS.toast)))] }).ok, true);
});

test("unknown triggers, values and statements are refused", () => {
  refused({ scripts: [{ when: { trigger: "on_load" }, do: [unlock()] }] }, "unknown-trigger");
  refused({ scripts: [{ when: null, do: [unlock()] }] }, "missing-trigger");
  refused({ scripts: [{ when: { trigger: "turn" }, do: [{ op: "explode" }] }] }, "unknown-statement");
  refused({ scripts: [{ when: { trigger: "turn" }, do: ["unlock"] }] }, "missing-statement");
  refused({ scripts: [on("turn", { op: "secretRead" }, unlock())] }, "unknown-value");
  // An op must be a string from the tables: a value op is no statement and the other way round.
  refused({ scripts: [{ when: { trigger: "turn" }, do: [{ op: "regionCount", country: player() }] }] }, "unknown-statement");
  refused({ scripts: [{ when: { trigger: "turn", filter: { op: "unlock" } }, do: [unlock()] }] }, "unknown-value");
});

test("prototype keys are never taken for ops, triggers, fields or variables", () => {
  for (const op of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    refused({ scripts: [{ when: { trigger: "turn" }, do: [{ op }] }] }, "unknown-statement");
    refused({ scripts: [on("turn", { op }, unlock())] }, "unknown-value");
  }
  for (const trigger of ["__proto__", "constructor", "toString"]) {
    refused({ scripts: [{ when: { trigger }, do: [unlock()] }] }, "unknown-trigger");
  }
  for (const name of ["constructor", "__proto__", "toString"]) {
    refused({ scripts: [on("turn", eq(field(name), 1), unlock())] }, "unknown-field");
  }
  refused({ variables: [declare("__proto__")], scripts: [on("turn", unlock())] }, "bad-variable-name");
  refused({ scripts: [on("turn", eq(variable("constructor"), 1), unlock())] }, "unknown-variable");
  // A JSON-parsed "__proto__" key is an own key, read like any other unknown one.
  const parsed = JSON.parse('{"scripts":[{"when":{"trigger":"turn"},"do":[{"op":"unlock","__proto__":{"polluted":true}}]}]}');
  const result = validateProgram(parsed);
  assert.equal(result.ok, true);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(result.program.scripts[0].do[0], "__proto__"), false);
});

test("text that looks like code is only text", () => {
  const raw = program(on("turn", eq(field("fromDate"), text("eval('globalThis.hacked = 1')")), toast("Function('return this')()")));
  const result = validateProgram(raw);
  assert.equal(result.ok, true);
  assert.equal(result.program.scripts[0].when.filter.b.value, "eval('globalThis.hacked = 1')");
  assert.equal(globalThis.hacked, undefined);
});

test("arguments are checked for presence and type", () => {
  refused({ scripts: [on("turn", { op: "if", then: [unlock()] })] }, "missing-value");
  refused({ scripts: [on("turn", { op: "regionCount" }, unlock())] }, "missing-value");
  // A number where a yes/no is wanted, and the other way round.
  refused({ scripts: [on("turn", { op: "if", cond: num(3), then: [unlock()] })] }, "wrong-type");
  refused({ scripts: [on("turn", num(3), unlock())] }, "wrong-type");
  refused({ scripts: [on("turn", and(num(1), true), unlock())] }, "wrong-type");
  refused({ scripts: [on("turn", ge(read("polityExists", { country: player() }), 1), unlock())] }, "wrong-type");
  refused({ scripts: [on("turn", addProgress(text("ten")))] }, "wrong-type");
  // A field's type is its trigger's: "result" is text, so it cannot be a condition.
  refused({ scripts: [on("war_ended", field("result"), unlock())] }, "wrong-type");
  // Literals must be what they say.
  refused({ scripts: [on("turn", eq(field("days"), { op: "num", value: "many" }), unlock())] }, "bad-number");
  refused({ scripts: [on("turn", eq(field("days"), { op: "num", value: null }), unlock())] }, "bad-number");
  refused({ scripts: [on("turn", eq(field("fromDate"), { op: "text", value: 4 }), unlock())] }, "bad-text");
  refused({ scripts: [on("turn", { op: "bool", value: "yes" }, unlock())] }, "bad-bool");
  // An optional argument may be left out.
  assert.equal(validateProgram({ scripts: [on("turn", read("atWar", { a: player() }), unlock())] }).ok, true);
});

test("a field must be one a trigger of the script gives", () => {
  refused({ scripts: [on("turn", is("result", "won"), unlock())] }, "unknown-field");
  // A field of a trigger the script waits for is fine anywhere in it.
  const waited = validateProgram({ scripts: [on("turn", waitFor("war_ended"), when(is("result", "won"), [unlock()]))] });
  assert.equal(waited.ok, true);
  // But not one of another script's triggers.
  refused({ scripts: [on("war_ended", unlock()), on("turn", is("result", "won"), unlock())] }, "unknown-field");
});

test("variables: names, duplicates, types and the statements on them", () => {
  for (const name of ["", "_hidden", "-x", "x".repeat(41), "a/b", "a.b", 3]) {
    refused({ variables: [declare(name)], scripts: [on("turn", unlock())] }, "bad-variable-name");
  }
  // Spacing around a name is not part of it; any script's letters are a name.
  assert.equal(validateProgram({ variables: [declare(" wins ")], scripts: [on("turn", changeVar("wins"), unlock())] }).program.variables[0].name, "wins");
  assert.equal(validateProgram({ variables: [declare("Победы"), declare("勝利 回数")], scripts: [on("turn", changeVar("Победы"), unlock())] }).ok, true);
  refused({ variables: [declare("Wins"), declare("wins")], scripts: [on("turn", unlock())] }, "duplicate-variable");
  refused({ variables: [declare("wins", { scope: "world" })], scripts: [on("turn", unlock())] }, "bad-scope");
  refused({ variables: [declare("wins", { type: "object" })], scripts: [on("turn", unlock())] }, "bad-variable-type");
  refused({ variables: [declare("wins", { initial: "zero" })], scripts: [on("turn", unlock())] }, "bad-initial");
  refused({ variables: [declare("name", { type: "text", initial: 5 })], scripts: [on("turn", unlock())] }, "bad-initial");
  refused({ scripts: [on("turn", changeVar("nope"))] }, "unknown-variable");
  refused({ scripts: [on("turn", eq(variable("nope"), 1), unlock())] }, "unknown-variable");
  // Set statements and values only on a set; changeVar only on a number; a set is not set.
  const vars = [declare("count"), declare("label", { type: "text" }), declare("seen", { type: "set" })];
  refused({ variables: vars, scripts: [on("turn", addToSet("count", "x"))] }, "not-a-set");
  refused({ variables: vars, scripts: [on("turn", { op: "clearSet", name: "count" })] }, "not-a-set");
  refused({ variables: vars, scripts: [on("turn", setHas("count", "x"), unlock())] }, "not-a-set");
  refused({ variables: vars, scripts: [on("turn", eq({ op: "setSize", name: "label" }, 1), unlock())] }, "not-a-set");
  refused({ variables: vars, scripts: [on("turn", changeVar("label"))] }, "not-a-number");
  refused({ variables: vars, scripts: [on("turn", setVar("seen", "x"))] }, "set-not-settable");
  refused({ variables: vars, scripts: [on("turn", setVar("count", text("many")))] }, "wrong-type");
  // A variable is named as declared, whatever the case it is written in.
  const result = validateProgram({ variables: vars, scripts: [on("turn", changeVar("COUNT"), setVar("Label", text("x")), unlock())] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.program.scripts[0].do.slice(0, 2).map((entry) => entry.name), ["count", "label"]);
});

test("a date trigger needs a game date, BC included", () => {
  refused({ scripts: [{ when: { trigger: "date_reached" }, do: [unlock()] }] }, "bad-date");
  refused({ scripts: [{ when: { trigger: "date_reached", date: "tomorrow" }, do: [unlock()] }] }, "bad-date");
  refused({ scripts: [on("turn", waitFor("date_reached", { date: "1945" }), unlock())] }, "bad-date");
  assert.equal(validateProgram({ scripts: [onDate("-0500-01-01", unlock())] }).ok, true);
  assert.equal(validateProgram({ scripts: [on("turn", waitFor("date_reached", { date: "1918-11-11" }), unlock())] }).ok, true);
});

test("a repeat's count is a number and its body a list", () => {
  assert.equal(validateProgram({ scripts: [on("turn", repeat(3, [unlock()]))] }).ok, true);
  refused({ scripts: [on("turn", repeat(true, [unlock()]))] }, "wrong-type");
  refused({ scripts: [on("turn", { op: "repeat", times: num(2), do: "unlock" })] }, "not-a-list");
});

test("programHash is stable and follows the program", () => {
  const a = validateProgram(program(on("war_ended", is("result", "won"), addProgress(1)))).program;
  const b = validateProgram(program(on("war_ended", is("result", "won"), addProgress(1)))).program;
  const c = validateProgram(program(on("war_ended", is("result", "lost"), addProgress(1)))).program;
  assert.equal(programHash(a), programHash(b));
  assert.notEqual(programHash(a), programHash(c));
  assert.match(programHash(a), /^[0-9a-z]+$/);
});

test("problems say where they are", () => {
  const result = validateProgram({ scripts: [on("turn", unlock()), on("turn", { op: "if", cond: num(1), then: [] })] });
  const problem = result.problems.find((entry) => entry.code === "wrong-type");
  assert.deepEqual(problem.path, ["scripts", 1, "do", 0, "cond"]);
});
