/*! Open Historia — "Describe it": tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/aiBuilder.test.js
//
// The contract: ONE request, plus at most ONE repair with the exact errors;
// the prompt carries the kind's reference and the scenario's names (never
// ids); "change it with words" sends the program's current text; nothing is
// saved. The connection is a fake that counts: no model is ever called here.

import test from "node:test";
import assert from "node:assert/strict";

import { AI_BUILDER_MOST_REQUESTS, describeProgram, programTextOf } from "./aiBuilder.js";
import { checkProgram } from "./check.js";
import { parseProgramText } from "./text.js";

const fake = (answers) => {
  const calls = [];
  const callModel = async (system, messages, options) => {
    calls.push({ system, messages, options });
    const answer = answers[calls.length - 1];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { calls, callModel };
};

const GOOD = '```oh\n// Three wins\nvar wins = 0\nwhen war ended (war) if war.result == "won" {\n  wins += 1\n  if wins >= 3 { unlock() }\n}\n```';

test("a good first answer costs one request and comes back as a checked program", async () => {
  const { calls, callModel } = fake([GOOD]);
  const result = await describeProgram({ kind: "achievement", request: "Win three wars.", names: { countries: ["France", "Spain"], regions: ["Alsace"] }, callModel });
  assert.equal(result.ok, true, JSON.stringify(result.problems));
  assert.equal(result.requests, 1);
  assert.equal(calls.length, 1);
  assert.equal(result.program.scripts[0].when.trigger, "war_ended");
  assert.equal(result.program.variables[0].note, "Three wins");
  // The prompt: the kind's reference and the names, as names.
  assert.match(calls[0].system, /LANGUAGE REFERENCE — ACHIEVEMENT PROGRAMS/);
  assert.match(calls[0].system, /countries: "France", "Spain"/);
  assert.match(calls[0].messages[0].parts[0].text, /Win three wars\./);
  assert.equal(calls[0].options.taskKey, "programBuilder");
});

test("a wrong first answer gets ONE repair with its exact errors, and no more", async () => {
  const wrong = "when war ended (war) {\n  if war.nothing == 3 { unlock() }\n  launchRockets()\n}";
  const { calls, callModel } = fake([wrong, GOOD, GOOD]);
  const result = await describeProgram({ kind: "achievement", request: "Win wars.", callModel });
  assert.equal(result.ok, true);
  assert.equal(result.requests, 2);
  assert.equal(calls.length, 2);
  const repair = calls[1].messages.at(-1).parts[0].text;
  assert.match(repair, /Line 3, column 3: There is no value or action called launchRockets/);
  assert.equal(calls[1].messages[1].role, "model");
});

test("still wrong after the repair: refused with the errors, at their lines, and nothing more is asked", async () => {
  const stillWrong = "when war ended (war) {\n  if war.nothing == 3 { unlock() }\n}";
  const { calls, callModel } = fake([stillWrong, stillWrong, GOOD]);
  const result = await describeProgram({ kind: "achievement", request: "Win wars.", callModel });
  assert.equal(result.ok, false);
  assert.equal(result.error, "still-wrong");
  assert.equal(calls.length, AI_BUILDER_MOST_REQUESTS);
  assert.deepEqual(result.problems.map((problem) => [problem.code, problem.line]), [["unknown-field", 2]]);
});

test("a kind's own words only: an event's actions in an achievement are a checker's problem, repaired", async () => {
  const { calls, callModel } = fake(['when turn {\n  startWar("France", "Spain")\n}', GOOD]);
  const result = await describeProgram({ kind: "achievement", request: "x", callModel });
  assert.equal(result.ok, true);
  assert.match(calls[1].messages.at(-1).parts[0].text, /Line 2: A block is used where it is not allowed/);
});

test("change it with words: the current text goes with the request", async () => {
  const current = checkProgram(parseProgramText("when turn {\n  message(\"hi\")\n}", { kind: "mod" }).program, { kind: "mod" }).program;
  const { calls, callModel } = fake(['```oh\nwhen turn {\n  message("hello")\n}\n```']);
  const result = await describeProgram({ kind: "mod", request: "Say hello instead.", current, callModel });
  assert.equal(result.ok, true);
  assert.match(calls[0].messages[0].parts[0].text, /Here is the program as it is now:\n```oh\nwhen turn \{\n {2}message\("hi"\)\n\}/);
  assert.match(calls[0].system, /MOD PROGRAMS/);
});

test("a failed request is said, once; an empty request asks nothing", async () => {
  const { calls, callModel } = fake([Object.assign(new Error("429 rate limited"), { providerFailure: { kind: "rateLimited" } })]);
  const failed = await describeProgram({ kind: "event", request: "x", callModel });
  assert.deepEqual([failed.ok, failed.error, failed.requests, calls.length], [false, "request-failed", 1, 1]);
  assert.match(failed.message, /429/);
  const empty = await describeProgram({ kind: "event", request: "   ", callModel });
  assert.deepEqual([empty.error, empty.requests, calls.length], ["empty-request", 0, 1]);
});

test("the program is read out of a fence, or the whole answer when there is none", () => {
  assert.equal(programTextOf("Sure!\n```oh\nwhen turn {}\n```\nDone."), "when turn {}");
  assert.equal(programTextOf("when turn {}"), "when turn {}");
});

// --- Review of 2026-12-07, M3: every kind of program is described as what it is -----

test("M3: \"Describe it\" asks for the kind of program being written, a stage's included, never an achievement by default", async () => {
  const { buildDescribeSystemPrompt, DESCRIBE_KIND_NAMES } = await import("./aiBuilder.js");
  const { DESCRIBE_WORDS } = await import("../../Editor/language/describeWords.js");
  const { PROGRAM_KINDS } = await import("./vocabulary.js");
  for (const kind of PROGRAM_KINDS) {
    assert.ok(DESCRIBE_KIND_NAMES[kind], `the model is told what a ${kind} program is`);
    assert.ok(DESCRIBE_WORDS[kind]?.title && DESCRIBE_WORDS[kind]?.placeholder, `the dialog has its own words for a ${kind} program`);
    assert.ok(buildDescribeSystemPrompt(kind).includes(`Write ${DESCRIBE_KIND_NAMES[kind]} in the game's own small scripting language`));
  }
  assert.equal(new Set(PROGRAM_KINDS.map((kind) => DESCRIBE_KIND_NAMES[kind])).size, PROGRAM_KINDS.length);
  assert.equal(new Set(PROGRAM_KINDS.map((kind) => DESCRIBE_WORDS[kind].title)).size, PROGRAM_KINDS.length);
  assert.equal(buildDescribeSystemPrompt("stage").includes("Write an achievement"), false);
});
