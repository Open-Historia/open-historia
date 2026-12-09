/*! Open Historia — blocks, text and program agree, for every kind: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Editor/achievements/languageBlocks.test.js
//
// "Two equal views": a program opened as blocks in Blockly itself (headless,
// as blocklyHeadless.test.js does), saved by Blockly's own serializer, read
// back as a program, written as text and read again is the program it was,
// for every value, statement and trigger of every kind, comments and the
// names of triggers' details included.

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { checkProgram } from "../../runtime/language/check.js";
import { ALL_TRIGGERS, KINDS, STATEMENT_OPS, VALUE_OPS } from "../../runtime/language/vocabulary.js";
import { parseProgramText, printProgramText } from "../../runtime/language/text.js";
import { blocksToProgram, programToBlocks } from "./astBlocks.js";
import { defineAchievementBlocks, setPickerData } from "./blockDefinitions.js";

const Blockly = createRequire(import.meta.url)("blockly/core");
defineAchievementBlocks(Blockly);

const throughBlockly = (program, kind) => {
  const workspace = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load(programToBlocks(program), workspace);
    const saved = Blockly.serialization.workspaces.save(workspace);
    return { saved, workspace: null, back: blocksToProgram(saved, { variables: program.variables, note: program.note ?? "", kind }) };
  } finally {
    workspace.dispose();
  }
};

// A list to read, and a detail's name: a treaty's parties, or (a stage hears
// no treaty) a set variable and a game message's text.
let listSample = { op: "field", name: "parties" };
let fieldSample = "parties";
const sample = (argSpec, at) => {
  if (argSpec.type === "number") return at % 2 ? { op: "-", a: { op: "num", value: 2 }, b: { op: "var", name: "count" } } : { op: "num", value: 4 };
  if (argSpec.type === "bool") return { op: "not", a: { op: "bool", value: false } };
  if (argSpec.type === "list") return listSample;
  if (argSpec.pick === "country") return at % 2 ? { op: "text", value: "Prussia" } : { op: "player" };
  if (argSpec.pick) return { op: "text", value: `${argSpec.pick} kept` };
  return { op: "join", a: { op: "text", value: "The " }, b: { op: "year" } };
};

const valueNode = (op, kind) => {
  const spec = VALUE_OPS[op];
  const node = { op };
  if (spec.literal === "number") node.value = 3;
  if (spec.literal === "text") node.value = "Bavaria";
  if (spec.literal === "bool") node.value = true;
  if (spec.named === "field") node.name = fieldSample;
  if (spec.named === "variable") node.name = op === "var" ? "count" : "seen";
  Object.entries(spec.args).forEach(([name, argSpec], at) => {
    node[name] = kind === "achievement" && !argSpec.pick && (argSpec.type === "text" || argSpec.type === "any") ? { op: "text", value: "words" } : sample(argSpec, at);
  });
  return node;
};

const statementNode = (op, kind) => {
  const spec = STATEMENT_OPS[op];
  const node = { op };
  if (spec.named === "variable") node.name = op === "setVar" || op === "changeVar" ? "count" : "seen";
  if (spec.message) node.text = "A message";
  if (spec.noteText) node.text = "a comment of its own";
  if (spec.trigger) Object.assign(node, { trigger: "treaty_signed", as: "deal", filter: { op: "=", a: { op: "field", name: "type" }, b: { op: "text", value: "alliance" } } });
  Object.entries(spec.args).forEach(([name, argSpec], at) => {
    node[name] = kind === "achievement" && (argSpec.type === "text" || argSpec.type === "any") ? { op: "text", value: "words" } : sample(argSpec, at);
  });
  if (op === "setVar") node.value = { op: "num", value: 3 };
  for (const list of spec.lists) node[list] = [{ op: "note", text: `inside ${list}` }, { op: "stop" }];
  return node;
};

for (const kind of Object.keys(KINDS)) {
  test(`a ${kind}: every block goes through Blockly and the text and comes back the same`, () => {
    setPickerData({ kind, countries: ["Prussia"] });
    const vocabulary = KINDS[kind];
    const [first0, second0] = kind === "stage" ? ["game_message", "frame"] : ["treaty_signed", "turn"];
    listSample = kind === "stage" ? { op: "var", name: "seen" } : { op: "field", name: "parties" };
    fieldSample = kind === "stage" ? "text" : "parties";
    const variables = [
      { name: "count", scope: "game", type: "number", initial: 0, note: "how many" },
      { name: "seen", scope: "game", type: "set", initial: [] },
    ];
    // (Blocks of the author's own go through in a test of their own, below.)
    const values = [...vocabulary.values].filter((op) => op !== "param").map((op) => ({ op: "if", cond: { op: "=", a: valueNode(op, kind), b: { op: "text", value: "x" } }, then: [], else: [{ op: "note", text: op }] }));
    const statements = [...vocabulary.statements].filter((op) => op !== "runBlock").map((op) => statementNode(op, kind));
    const hats = [...vocabulary.triggers].map((trigger, at) => ({
      when: { trigger, ...(ALL_TRIGGERS[trigger].date ? { date: "1871-01-18" } : {}), ...(at % 3 === 0 ? { as: "it" } : {}) },
      ...(at % 4 === 0 ? { note: `the ${trigger} script\nsecond line` } : {}),
      do: [{ op: "note", text: trigger }],
    }));
    const raw = {
      note: "the program's own comment",
      variables,
      scripts: [{ when: { trigger: first0, as: "deal" }, note: "every value", do: values }, { when: { trigger: second0 }, do: statements }, ...hats],
    };
    const limits = { ...vocabulary.limits, nodes: 100000, scripts: 100 };
    const first = checkProgram(raw, { kind, limits });
    assert.equal(first.ok, true, JSON.stringify(first.problems.slice(0, 5)));
    const program = first.program;

    // Blocks.
    const { back } = throughBlockly(program, kind);
    assert.equal(back.loose, 0);
    assert.equal(back.unknown, 0);
    const fromBlocks = checkProgram(back.program, { kind, limits });
    assert.equal(fromBlocks.ok, true, JSON.stringify(fromBlocks.problems.slice(0, 5)));
    assert.deepEqual(fromBlocks.program, program);

    // Text, from the blocks' program.
    const parsed = parseProgramText(printProgramText(back.program), { kind });
    assert.equal(parsed.ok, true, parsed.error?.message);
    assert.deepEqual(checkProgram(parsed.program, { kind, limits }).program, program);
  });
}

test("a comment put on a step in the blocks is kept as a comment step before it", () => {
  setPickerData({ kind: "event", countries: [] });
  const program = checkProgram({ scripts: [{ when: { trigger: "turn" }, do: [{ op: "stop" }] }] }, { kind: "event" }).program;
  const workspace = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load(programToBlocks(program), workspace);
    const saved = Blockly.serialization.workspaces.save(workspace);
    // As Blockly saves a comment an author typed on the "stop" block.
    saved.blocks.blocks[0].next.block.icons = { comment: { text: "why we stop\nthe second line", pinned: false, height: 80, width: 160 } };
    const back = blocksToProgram(saved, { kind: "event" });
    assert.deepEqual(back.program.scripts[0].do, [{ op: "note", text: "why we stop" }, { op: "note", text: "the second line" }, { op: "stop" }]);
    assert.equal(checkProgram(back.program, { kind: "event" }).ok, true);
  } finally {
    workspace.dispose();
  }
});

// Review of 2026-12-03: an optional slot left empty stays empty. Blocks gave
// each one an empty text, so a program saved from the blocks unchanged was
// another program (its waiting scripts in saves started over) and its text
// gained ask("…", "Yes", "No", "", "").
test("an optional slot left empty in the text is still empty after the blocks", () => {
  setPickerData({ countries: ["France", "Spain"], regions: ["Alsace"] });
  const text = `when game start {
  ask("War?", "Yes", "No")
  startWar("France", "Spain")
  addUnits("France", "infantry", 2)
  endWar("France", "Spain")
  dissolveCountry("Spain")
}
`;
  for (const kind of ["event", "mod"]) {
    const parsed = parseProgramText(text, { kind });
    assert.equal(parsed.ok, true, parsed.error?.message);
    const checked = checkProgram(parsed.program, { kind });
    assert.equal(checked.ok, true, JSON.stringify(checked.problems));
    const { back } = throughBlockly(checked.program, kind);
    assert.deepEqual(checkProgram(back.program, { kind }).program, checked.program, kind);
    assert.equal(printProgramText(back.program), text);
  }
  const happen = checkProgram(parseProgramText("when game start {\n  happen()\n}\n", { kind: "event" }).program, { kind: "event" }).program;
  assert.deepEqual(throughBlockly(happen, "event").back.program.scripts, happen.scripts);
});

test("a block of the author's own goes through Blockly and comes back the same", () => {
  const parsed = parseProgramText(`var total = 0

when turn {
  add(3, 4)
}

// Adds to the total.
define add(first, second) {
  total += first + second
  if first > 5 {
    add(1, none)
  }
}
`, { kind: "mod" });
  assert.equal(parsed.ok, true, parsed.error?.message);
  const program = checkProgram(parsed.program, { kind: "mod" }).program;
  const { back } = throughBlockly(program, "mod");
  assert.equal(back.loose, 0);
  assert.equal(back.unknown, 0);
  assert.deepEqual(checkProgram(back.program, { kind: "mod" }).program, program);
});
