/*! Open Historia — the language's text form: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/text.test.js
//
// The text form is only another way of writing a program: every program
// prints and reads back as itself, every comment survives, and what cannot be
// read says where and why.

import test from "node:test";
import assert from "node:assert/strict";

import { GLOBAL_ACHIEVEMENTS } from "../achievements/globalAchievements.js";
import { checkProgram } from "./check.js";
import { ALL_TRIGGERS, KINDS, STATEMENT_OPS, VALUE_OPS } from "./vocabulary.js";
import { locateProblem, parseProgramText, printProgramText, printableProgram, tokenize } from "./text.js";

const checked = (raw, kind = "achievement") => {
  const result = checkProgram(raw, { kind });
  assert.equal(result.ok, true, JSON.stringify(result.problems));
  return result.program;
};
const roundTrip = (program, kind = "achievement") => {
  const text = printProgramText(program);
  const parsed = parseProgramText(text, { kind });
  assert.equal(parsed.ok, true, `${parsed.error?.message} at ${parsed.error?.line}:${parsed.error?.col}\n${text}`);
  return { text, parsed };
};

test("every one of the game's own achievements prints as text and reads back as itself", () => {
  assert.ok(GLOBAL_ACHIEVEMENTS.length > 50);
  for (const achievement of GLOBAL_ACHIEVEMENTS) {
    const program = checked(achievement.program);
    const { parsed } = roundTrip(program);
    assert.deepEqual(checked(parsed.program), program, achievement.id);
    // And the text of the text is the text.
    assert.equal(printProgramText(parsed.program), printProgramText(program), achievement.id);
  }
});

// A value for each argument of an op, by its type.
// A list to read: a war's sides, or (a stage hears no war) a set variable.
let listSample = { op: "field", name: "winners" };
let fieldSample = "winners";
const sample = (argSpec, depth = 0) => {
  if (argSpec.type === "number") return depth % 2 ? { op: "+", a: { op: "num", value: 2 }, b: { op: "num", value: -3.5 } } : { op: "num", value: 7 };
  if (argSpec.type === "bool") return { op: "and", a: { op: "bool", value: true }, b: { op: "not", a: { op: "bool", value: false } } };
  if (argSpec.type === "list") return listSample;
  if (argSpec.pick === "country") return depth % 2 ? { op: "text", value: "Côte d'Ivoire" } : { op: "player" };
  return { op: "text", value: `a "${argSpec.pick || "word"}"\n` };
};

const valueNode = (op) => {
  const spec = VALUE_OPS[op];
  const node = { op };
  if (spec.literal === "number") node.value = 12.25;
  if (spec.literal === "text") node.value = "x";
  if (spec.literal === "bool") node.value = false;
  if (spec.named === "field") node.name = fieldSample;
  if (spec.named === "variable") node.name = op === "var" ? "wars won" : "seen";
  Object.entries(spec.args).forEach(([name, argSpec], at) => {
    node[name] = sample(argSpec, at);
  });
  return node;
};

const statementNode = (op) => {
  const spec = STATEMENT_OPS[op];
  const node = { op };
  if (spec.named === "variable") node.name = op === "setVar" || op === "changeVar" ? "wars won" : "seen";
  if (spec.message) node.text = "Well done, \"general\"";
  if (spec.noteText) node.text = "a comment";
  if (spec.trigger) Object.assign(node, { trigger: "treaty_signed", as: "deal", filter: { op: "=", a: { op: "field", name: "type" }, b: { op: "text", value: "alliance" } } });
  Object.entries(spec.args).forEach(([name, argSpec], at) => {
    node[name] = sample(argSpec, at);
  });
  if (op === "setVar") node.value = { op: "num", value: 3 };
  for (const list of spec.lists) node[list] = [{ op: "stop" }];
  return node;
};

for (const kind of Object.keys(KINDS)) {
  test(`every value and statement of a ${kind} prints and reads back`, () => {
    const vocabulary = KINDS[kind];
    // A stage hears its own triggers, none of the world's.
    const [first, second] = kind === "stage" ? ["game_message", "frame"] : ["war_ended", "turn"];
    listSample = kind === "stage" ? { op: "var", name: "seen" } : { op: "field", name: "winners" };
    fieldSample = kind === "stage" ? "text" : "winners";
    const variables = [{ name: "wars won", scope: "game", type: "number", initial: 0 }, { name: "seen", scope: "game", type: "set", initial: [] }];
    // (A block of the author's own and its inputs have a test of their own, below.)
    const values = [...vocabulary.values].filter((op) => op !== "param").map((op) => ({ op: "if", cond: { op: "=", a: valueNode(op), b: { op: "text", value: "x" } }, then: [{ op: "note", text: op }], else: [] }));
    const statements = [...vocabulary.statements].filter((op) => op !== "runBlock").map(statementNode);
    const raw = { variables, scripts: [{ when: { trigger: first, as: "war" }, do: values }, { when: { trigger: second }, do: statements }] };
    const program = checkProgram(raw, { kind, limits: { ...vocabulary.limits, nodes: 100000 } });
    assert.equal(program.ok, true, JSON.stringify(program.problems.slice(0, 4)));
    const { parsed } = roundTrip(program.program, kind);
    const again = checkProgram(parsed.program, { kind, limits: { ...vocabulary.limits, nodes: 100000 } });
    assert.deepEqual(again.program, program.program);
  });
}

test("every trigger, with and without a name for its details, reads back", () => {
  const scripts = Object.keys(ALL_TRIGGERS).map((trigger, at) => ({
    when: { trigger, ...(ALL_TRIGGERS[trigger].date ? { date: "-0044-03-15" } : {}), ...(at % 2 ? { as: `t${at}` } : {}) },
    do: [{ op: "stop" }],
  }));
  const program = { format: "oh-mod-program", version: 1, variables: [], scripts };
  const { parsed } = roundTrip(program, "mod");
  assert.deepEqual(parsed.program.scripts, scripts);
});

// Random trees of the signs: brackets only where they are needed, and the tree comes back.
test("arithmetic and logic keep their shape: brackets exactly where the tree needs them", () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed / 2 ** 32;
  };
  const leaf = () => (random() < 0.5 ? { op: "num", value: Math.round(random() * 20) - 10 } : { op: "var", name: random() < 0.5 ? "a" : "b" });
  const numeric = (depth) => {
    if (depth <= 0 || random() < 0.25) return leaf();
    const op = ["+", "-", "*", "/"][Math.floor(random() * 4)];
    return { op, a: numeric(depth - 1), b: numeric(depth - 1) };
  };
  const logical = (depth) => {
    if (depth <= 0 || random() < 0.2) return { op: [">", "<", "=", "!=", "<=", ">="][Math.floor(random() * 6)], a: numeric(2), b: numeric(2) };
    const pick = random();
    if (pick < 0.2) return { op: "not", a: logical(depth - 1) };
    return { op: pick < 0.6 ? "and" : "or", a: logical(depth - 1), b: logical(depth - 1) };
  };
  for (let round = 0; round < 300; round += 1) {
    const cond = logical(4);
    const program = { format: "oh-achievement-program", version: 1, variables: [{ name: "a", scope: "game", type: "number", initial: 0 }, { name: "b", scope: "game", type: "number", initial: 0 }], scripts: [{ when: { trigger: "turn" }, do: [{ op: "if", cond, then: [], else: [] }] }] };
    const { parsed, text } = roundTrip(program);
    assert.deepEqual(parsed.program.scripts[0].do[0].cond, cond, text);
  }
});

test("comments are kept: on scripts, variables, steps, inside headers and at the end", () => {
  const text = [
    "// The top comment belongs to the first variable.",
    "var wins = 0 // and this is its own",
    "",
    "// A war won is counted.",
    "//",
    "//   (indented, kept)",
    "when war ended (war) if war.result == \"won\" { // first step's comment",
    "  wins += 1",
    "  // before the if",
    "  if wins >= 3 {",
    "    unlock() // unlocked!",
    "  }",
    "  // at the end of the body",
    "}",
    "",
    "// left at the end",
  ].join("\n");
  const parsed = parseProgramText(text);
  assert.equal(parsed.ok, true, parsed.error?.message);
  const program = parsed.program;
  assert.equal(program.variables[0].note, "The top comment belongs to the first variable.\nand this is its own");
  assert.equal(program.scripts[0].note, "A war won is counted.\n\n  (indented, kept)");
  assert.deepEqual(program.scripts[0].do.filter((node) => node.op === "note").map((node) => node.text), ["first step's comment", "before the if", "at the end of the body"]);
  assert.deepEqual(program.scripts[0].do[3].then.map((node) => node.op), ["unlock", "note"]);
  assert.equal(program.note, "left at the end");
  // Printed and read again: the same program, every comment in it.
  const printed = printProgramText(program);
  for (const words of ["The top comment", "and this is its own", "(indented, kept)", "unlocked!", "at the end of the body", "left at the end"]) assert.ok(printed.includes(words), words);
  const again = parseProgramText(printed);
  assert.deepEqual(again.program, program);
  assert.equal(printProgramText(again.program), printed);
  // The checker keeps the comments too.
  assert.deepEqual(checked(program).scripts[0].note, program.scripts[0].note);
});

test("a comment between the words of a step comes after it, never lost", () => {
  const parsed = parseProgramText("when turn {\n  if 1 == 1 // why\n  {\n    stop\n  }\n  // before else\n  else {\n  }\n}\n");
  assert.equal(parsed.ok, true, parsed.error?.message);
  const notes = JSON.stringify(parsed.program).match(/"note","text":"[^"]+"/g);
  assert.deepEqual(notes, ["\"note\",\"text\":\"why\"", "\"note\",\"text\":\"before else\""]);
});

test("an empty slot is written none and read back empty, so unfinished blocks survive the text", () => {
  const program = { format: "oh-event-program", version: 1, variables: [], scripts: [{ when: { trigger: "turn" }, do: [
    { op: "if", cond: { op: "=", a: { op: "player" } }, then: [], else: [] },
    { op: "changeStat", country: { op: "player" }, by: { op: "num", value: 3 } },
    { op: "ask", question: { op: "text", value: "?" }, a: { op: "text", value: "Yes" }, b: { op: "text", value: "No" }, d: { op: "text", value: "Later" } },
    { op: "waitDays" },
  ] }] };
  const { text, parsed } = roundTrip(program, "event");
  assert.match(text, /player == none/);
  assert.match(text, /changeStat\(player, none, 3\)/);
  assert.match(text, /ask\("\?", "Yes", "No", none, "Later"\)/);
  assert.deepEqual(parsed.program.scripts, program.scripts);
  // The checker then says what is missing.
  const result = checkProgram(parsed.program, { kind: "event" });
  assert.deepEqual([...new Set(result.problems.map((entry) => entry.code))], ["missing-value"]);
});

test("the text reads as a person writes it: is, is not, in, -=, else if, quotes", () => {
  const parsed = parseProgramText([
    "var `wars won` = 0",
    "var seen = []",
    "when war ended (war) if war.result is not 'lost' and \"Spain\" in war.losers {",
    "  `wars won` -= 2",
    "  seen.add(item(war.winners, 1))",
    "  if seen.has(\"France\") { stop } else if seen.size > 3 { unlock() } else { seen.clear() }",
    "}",
  ].join("\n"));
  assert.equal(parsed.ok, true, parsed.error?.message);
  const [script] = parsed.program.scripts;
  assert.deepEqual(script.when.filter, {
    op: "and",
    a: { op: "!=", a: { op: "field", name: "result" }, b: { op: "text", value: "lost" } },
    b: { op: "contains", list: { op: "field", name: "losers" }, item: { op: "text", value: "Spain" } },
  });
  assert.deepEqual(script.do[0], { op: "changeVar", name: "wars won", by: { op: "num", value: -2 } });
  assert.equal(script.do[2].else[0].op, "if");
  assert.equal(checkProgram(parsed.program).ok, true, JSON.stringify(checkProgram(parsed.program).problems));
});

test("what cannot be read says where and why, with a suggestion when one is close", () => {
  const unknownTrigger = parseProgramText("when war begun {\n}");
  assert.equal(unknownTrigger.ok, false);
  assert.equal(unknownTrigger.error.code, "unknown-trigger");
  assert.match(unknownTrigger.error.message, /Did you mean war (ended|started)\?/);
  assert.equal(unknownTrigger.error.line, 1);

  const unknownFunction = parseProgramText("when turn {\n  if regionCont(player) > 3 { unlock() }\n}");
  assert.equal(unknownFunction.error.code, "unknown-function");
  assert.match(unknownFunction.error.message, /regionCount/);
  assert.deepEqual([unknownFunction.error.line, unknownFunction.error.col], [2, 6]);

  const unclosed = parseProgramText("when turn {\n  unlock()\n");
  assert.equal(unclosed.error.code, "expected");
  assert.match(unclosed.error.message, /"\}"/);

  assert.equal(parseProgramText("when turn { regionCount(player) }").error.code, "not-an-action");
  assert.equal(parseProgramText("when turn { if unlock() { } }").error.code, "not-a-value");
  assert.equal(parseProgramText("when turn { toast(year()) }").error.code, "literal-message");
  assert.equal(parseProgramText("var x = year()").error.code, "bad-declaration");
  assert.equal(parseProgramText("when turn { stop } ?").error.code, "unexpected-character");
  assert.equal(parseProgramText("when war ended { if war.result == \"won\" { unlock() } }").error.code, "unknown-details");
  assert.equal(parseProgramText("when date reached { }").error.code, "date-expected");
  assert.equal(parseProgramText("when turn { regionCount(player, 1, 2) }").error.code, "not-an-action");
  assert.equal(parseProgramText("when turn { if regionCount(player, 2) > 1 { } }").error.code, "too-many-arguments");
});

test("a checker's problem is placed where the text wrote it", () => {
  const text = "var wins = 0\n\nwhen war ended (war) {\n  if war.nothing == 3 {\n    wins = \"many\"\n  }\n}\n";
  const parsed = parseProgramText(text);
  assert.equal(parsed.ok, true);
  const { problems } = checkProgram(parsed.program);
  const byCode = Object.fromEntries(problems.map((entry) => [entry.code, locateProblem(parsed, entry.path)]));
  assert.equal(text.slice(byCode["unknown-field"].from, byCode["unknown-field"].to), "war.nothing");
  assert.equal(text.slice(byCode["wrong-type"].from, byCode["wrong-type"].to), "\"many\"");
});

test("the wrong kind's words are the checker's to refuse, at their place", () => {
  const parsed = parseProgramText("when turn {\n  startWar(\"France\", \"Spain\")\n}", { kind: "achievement" });
  assert.equal(parsed.ok, true);
  const result = checkProgram(parsed.program);
  assert.deepEqual(result.problems.map((entry) => entry.code), ["not-in-kind"]);
  assert.equal(checkProgram(parseProgramText("when turn {\n  startWar(\"France\", \"Spain\")\n}", { kind: "event" }).program, { kind: "event" }).ok, true);
});

test("tokens: numbers with exponents, comments know their line, nothing else is read", () => {
  const tokens = tokenize("x = 1e+21 // big\n// alone");
  assert.equal(tokens.find((token) => token.type === "num").value, 1e21);
  assert.deepEqual(tokens.filter((token) => token.type === "comment").map((token) => token.sameLine), [true, false]);
  assert.ok(printableProgram({ scripts: [{ when: { trigger: "turn" }, do: [{ op: "stop" }] }] }));
  assert.equal(printableProgram({ scripts: [{ when: { trigger: "turn" }, do: [{ op: "launchRockets" }] }] }), false);
});

test("a block of the author's own: defined, run with its inputs, written out and read back the same", () => {
  const source = `var total = 0

// Runs the block twice.
when turn {
  add(3, 4)
  add(total, 2)
}

// Adds two numbers to the total.
define add(first, second) {
  total += first + second
  if first > 5 {
    add(1, 1)
  }
}
`;
  for (const kind of ["event", "mod", "stage"]) {
    const text = kind === "stage" ? source.replace("when turn", "when frame") : source;
    const parsed = parseProgramText(text, { kind });
    assert.equal(parsed.ok, true, parsed.error?.message);
    const checked = checkProgram(parsed.program, { kind });
    assert.equal(checked.ok, true, JSON.stringify(checked.problems));
    assert.deepEqual(checked.program.blocks[0].params, ["first", "second"]);
    assert.equal(printProgramText(checked.program), text);
  }
  // An achievement has none; a block that is not there, an input outside its block, a name the language uses.
  assert.equal(checkProgram(parseProgramText(source, { kind: "achievement" }).program, { kind: "achievement" }).ok, false);
  const codes = (program) => checkProgram(program, { kind: "mod" }).problems.map((problem) => problem.code);
  assert.deepEqual(codes({ scripts: [{ when: { trigger: "turn" }, do: [{ op: "runBlock", name: "nothing" }] }] }), ["unknown-block"]);
  assert.deepEqual(codes({ scripts: [{ when: { trigger: "turn" }, do: [{ op: "message", text: { op: "param", name: "x" } }] }] }), ["unknown-input"]);
  assert.deepEqual(codes({ blocks: [{ name: "message", params: [], do: [] }], scripts: [{ when: { trigger: "turn" }, do: [{ op: "stop" }] }] }), ["bad-block-name"]);
});

// Review of 2026-12-08: a block or an input named with a word the text form reads as its own passed
// the check, printed, and did not read back.
test("a block of one's own, and its inputs, are never named with the text form's words: every checked program prints and reads back", async () => {
  const { RESERVED_WORDS } = await import("./vocabulary.js");
  const withInput = (name) => ({ variables: [{ name: "z", type: "text", initial: "" }], blocks: [{ name: "f", params: [name], do: [{ op: "setVar", name: "z", value: { op: "param", name } }] }], scripts: [{ when: { trigger: "turn" }, do: [{ op: "runBlock", name: "f", a: { op: "text", value: "a" } }] }] });
  const named = (name) => ({ variables: [], blocks: [{ name, params: [], do: [] }], scripts: [{ when: { trigger: "turn" }, do: [{ op: "runBlock", name }] }] });
  const roundTrip = (raw, kind = "mod") => {
    const checked = checkProgram(raw, { kind });
    if (!checked.ok) return { refused: checked.problems.map((problem) => problem.code) };
    const back = parseProgramText(printProgramText(checked.program), { kind });
    assert.equal(back.ok, true, `${JSON.stringify(raw.blocks)}: ${back.error?.message}`);
    assert.deepEqual(checkProgram(back.program, { kind }).program, checked.program);
    return { refused: null };
  };
  for (const word of [...RESERVED_WORDS, "__proto__", "constructor", "prototype", "Constructor"]) {
    assert.ok(roundTrip(withInput(word)).refused?.includes("bad-block-inputs"), `input ${word}`);
  }
  for (const word of [...RESERVED_WORDS, "__proto__", "constructor"]) {
    assert.ok(roundTrip(named(word)).refused?.includes("bad-block-name"), `block ${word}`);
  }
  // Names that are fine read back as they were; a block named as a variable too (it is called with brackets).
  for (const raw of [withInput("x"), withInput("amount"), named("hop"), named("z")]) assert.equal(roundTrip(raw).refused, null);
  // An input named as one of the program's variables is refused (review of 2026-12-08, below).
  assert.deepEqual(roundTrip(withInput("z")).refused, ["input-is-variable"]);
  // And a block that is not written in the language's words is not printable.
  assert.equal(printableProgram({ scripts: [], blocks: [{ name: "f", params: [], do: [{ op: "launchRocket" }] }] }), false);
  assert.equal(printableProgram({ scripts: [], blocks: [{ name: "f", params: [], do: [{ op: "message", text: { op: "text", value: "hi" } }] }] }), true);
});

test("a wait inside a block of one's own is a trigger its program listens for", async () => {
  const { programTriggers } = await import("./check.js");
  const parsed = parseProgramText("define later() {\n  wait for war started\n  message(\"war\")\n}\nwhen turn {\n  later()\n}", { kind: "mod" });
  assert.equal(parsed.ok, true, parsed.error?.message);
  assert.deepEqual([...programTriggers(checkProgram(parsed.program, { kind: "mod" }).program)].sort(), ["turn", "war_started"]);
});

// Review of 2026-12-08: an input named as a variable made a read of the
// variable inside the block come back from the text as a read of the input.
test("an input never shares a variable's name, so every read of a variable inside a block reads back as the variable", async () => {
  const { withMyBlock } = await import("./myBlocks.js");
  const program = { variables: [{ name: "score", type: "number", initial: 0 }], blocks: [{ name: "add", params: ["score"], do: [{ op: "message", text: { op: "join", a: { op: "var", name: "score" }, b: { op: "param", name: "score" } } }] }], scripts: [{ when: { trigger: "turn" }, do: [{ op: "runBlock", name: "add", a: { op: "num", value: 1 } }] }] };
  const checked = checkProgram(program, { kind: "mod" });
  assert.equal(checked.ok, false);
  assert.deepEqual(checked.problems.map((problem) => [problem.code, problem.detail]), [["input-is-variable", "score"]]);
  assert.equal(checkProgram({ ...program, variables: [{ name: "Score", type: "number", initial: 0 }] }, { kind: "mod" }).ok, false, "in any case");
  // The text form says the same of the same program written as text.
  const parsed = parseProgramText("var score = 0\nwhen turn {\n  add(1)\n}\ndefine add(score) {\n  message(score)\n}", { kind: "mod" });
  assert.deepEqual(checkProgram(parsed.program, { kind: "mod" }).problems.map((problem) => problem.code), ["input-is-variable"]);
  // A kept block put into a program with a variable of its input's name: the input takes a free name, its reads follow.
  const into = { variables: [{ name: "score", type: "number", initial: 0 }], scripts: [{ when: { trigger: "turn" }, do: [{ op: "stop" }] }] };
  const put = withMyBlock(into, { name: "tally", params: ["score"], do: [{ op: "message", text: { op: "param", name: "score" } }] });
  assert.deepEqual(put.blocks[0].params, ["score2"]);
  assert.deepEqual(put.blocks[0].do[0].text, { op: "param", name: "score2" });
  const ok = checkProgram(put, { kind: "mod" });
  assert.equal(ok.ok, true, JSON.stringify(ok.problems));
  const back = parseProgramText(printProgramText(ok.program), { kind: "mod" });
  assert.deepEqual(checkProgram(back.program, { kind: "mod" }).program, ok.program);
});
