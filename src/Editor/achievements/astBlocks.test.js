/*! Open Historia — achievement programs to blocks and back: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Editor/achievements/astBlocks.test.js
//
// The invariants: every value, statement and trigger of the program format
// has a block, and a checked program made into blocks and read back is the
// same program, to the last node; what is not under a trigger, or of no
// known kind, is left out and counted, never guessed at.

import test from "node:test";
import assert from "node:assert/strict";

import { STATEMENT_OPS, VALUE_OPS, validateProgram } from "../../runtime/achievements/programFormat.js";
import { TRIGGERS, TRIGGER_IDS } from "../../runtime/achievements/triggers.js";
import { AGREEMENT_TYPE_VALUES } from "../../Game/AI/nativeDiplomaticDirector.js";
import { MARKER_FAMILIES } from "../../runtime/markerFamily.js";
import { UNIT_TYPES } from "../../runtime/unitTypes.js";
import { SPY_STATUSES } from "../../runtime/spycraft.js";
import { blocksToProgram, programToBlocks } from "./astBlocks.js";
import {
  BLOCK_TEXT,
  OPTION_TEXT,
  PICKER_KINDS,
  TRIGGER_TEXT,
  allBlockJson,
  blocklyMessage,
  hatBlockType,
  pickBlockType,
  statementBlockType,
  translatedTemplate,
  valueBlockType,
} from "./blockDefinitions.js";
import * as build from "../../runtime/achievements/build.js";

const { num, text, player, field, variable, read, eq, and, on, program, declare } = build;

// A sample of a value of each type for an argument.
const sampleArg = (spec, index) => {
  if (spec.type === "number") return num(index + 2);
  if (spec.type === "bool") return eq(num(1), num(1));
  if (spec.type === "list") return field("winners");
  if (spec.pick === "country") return index % 2 ? player() : text("France");
  if (spec.pick === "date") return text("1945-05-08");
  if (spec.pick) return text(`${spec.pick}-sample`);
  return text(`sample ${index}`);
};

// One sample node of each value op.
const sampleValue = (op) => {
  const spec = VALUE_OPS[op];
  const node = { op };
  if (spec.literal === "number") node.value = 7;
  if (spec.literal === "text") node.value = "Bavaria";
  if (spec.literal === "bool") node.value = false;
  if (spec.named === "field") node.name = "result";
  if (spec.named === "variable") node.name = op === "var" ? "count" : "seen";
  Object.entries(spec.args).forEach(([name, argSpec], index) => {
    // An optional argument is left out once, to read back as left out.
    if (argSpec.optional && op === "atWar") return;
    node[name] = sampleArg(argSpec, index);
  });
  return node;
};

const VARIABLES = [declare("count"), declare("seen", { type: "set" }), declare("label", { type: "text", scope: "profile" })];

// Every value op, inside "=" (which takes anything) in an if.
const everyValueProgram = () => program(
  { variables: VARIABLES },
  on("war_ended", ...Object.keys(VALUE_OPS).map((op) => ({ op: "if", cond: { op: "=", a: sampleValue(op), b: text("x") }, then: [{ op: "unlock" }], else: [] }))),
);

// Every statement op, nested where it has lists.
const everyStatementProgram = () => program(
  { variables: VARIABLES },
  on("war_ended", eq(field("result"), text("won")),
    { op: "unlock" },
    { op: "setProgress", value: num(3) },
    { op: "addProgress", value: read("regionCount", { country: player() }) },
    { op: "setVar", name: "label", value: field("war") },
    { op: "changeVar", name: "count", by: num(1) },
    { op: "addToSet", name: "seen", item: field("war") },
    { op: "clearSet", name: "seen" },
    { op: "toast", text: "Half way there" },
    { op: "if", cond: eq(variable("count"), num(2)), then: [{ op: "unlock" }], else: [] },
    { op: "if", cond: eq(variable("count"), num(2)), then: [{ op: "stop" }], else: [{ op: "changeVar", name: "count", by: num(-1) }] },
    { op: "repeat", times: num(3), do: [{ op: "changeVar", name: "count", by: num(1) }] },
    { op: "waitUntil", cond: { op: ">=", a: variable("count"), b: num(5) } },
    { op: "waitHeld", cond: { op: "atWar", a: player() }, days: num(30) },
    { op: "waitDays", days: num(10) },
    { op: "waitFor", trigger: "treaty_signed", filter: eq(field("type"), text("peace_settlement")), timeout: [] },
    { op: "waitFor", trigger: "treaty_signed", within: num(30), timeout: [{ op: "toast", text: "Too late" }] },
    { op: "waitFor", trigger: "date_reached", date: "1950-01-01", timeout: [] },
    { op: "waitFor", trigger: "date_reached", date: "1950-01-01", within: num(400), timeout: [{ op: "stop" }] },
    // A time limit left out but statements for it kept: an empty slot.
    { op: "waitFor", trigger: "war_started", timeout: [{ op: "stop" }] },
    { op: "hold", cond: { op: ">=", a: read("regionCount", { country: player() }), b: num(5) }, days: num(365), broken: [{ op: "toast", text: "Lost it" }] },
    { op: "stop" },
  ),
);

// One script per trigger, in programs of at most the format's script budget.
const everyTriggerPrograms = () => {
  const scripts = TRIGGER_IDS.map((trigger) => ({
    when: { trigger, ...(TRIGGERS[trigger].date ? { date: "1900-01-01" } : {}), ...(trigger === "war_ended" ? { filter: eq(field("result"), text("won")) } : {}) },
    do: [{ op: "unlock" }],
  }));
  const out = [];
  for (let index = 0; index < scripts.length; index += 10) out.push(program(...scripts.slice(index, index + 10)));
  return out;
};

const roundTrip = (raw) => {
  const checked = validateProgram(raw);
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  const blocks = programToBlocks(checked.program);
  const back = blocksToProgram(JSON.parse(JSON.stringify(blocks)), { variables: checked.program.variables });
  assert.equal(back.loose, 0);
  assert.equal(back.unknown, 0);
  assert.deepEqual(back.program, checked.program);
  assert.equal(validateProgram(back.program).ok, true);
  return blocks;
};

test("every value op, statement op and trigger has a block", () => {
  const types = new Set(allBlockJson().map((json) => json.type));
  for (const op of Object.keys(VALUE_OPS)) assert.ok(types.has(valueBlockType(op)), op);
  for (const op of Object.keys(STATEMENT_OPS)) if (op !== "waitFor") assert.ok(types.has(statementBlockType(op)), op);
  for (const trigger of TRIGGER_IDS) assert.ok(types.has(hatBlockType(trigger)), trigger);
  for (const pick of PICKER_KINDS) assert.ok(types.has(pickBlockType(pick)), pick);
  assert.equal(types.size, allBlockJson().length, "no block type is defined twice");
});

test("every op and trigger has its words", () => {
  for (const op of [...Object.keys(VALUE_OPS), ...Object.keys(STATEMENT_OPS)]) assert.ok(BLOCK_TEXT[op], op);
  for (const trigger of TRIGGER_IDS) assert.ok(TRIGGER_TEXT[trigger]?.hatLabel, trigger);
});

test("every value op reads back as it was written", () => {
  roundTrip(everyValueProgram());
});

test("every statement op reads back as it was written", () => {
  roundTrip(everyStatementProgram());
});

test("every trigger reads back as it was written", () => {
  for (const raw of everyTriggerPrograms()) roundTrip(raw);
});

test("a picker holds a name, the player, or nobody (an optional argument left out)", () => {
  const blocks = roundTrip(program(on("game_start", { op: "if", cond: and(read("atWar", { a: player() }), read("treatyInForce", { type: text("alliance"), a: text("France"), b: player() })), then: [{ op: "unlock" }], else: [] })));
  const json = JSON.stringify(blocks);
  assert.match(json, /"@player"/);
  assert.match(json, /"@any"/);
  assert.match(json, /"France"/);
});

test("a multi-step program keeps its order and its waits", () => {
  const raw = program(
    on("war_ended", and(eq(field("result"), text("won")), { op: "contains", list: field("losers"), item: text("Spain") }),
      { op: "waitFor", trigger: "treaty_signed", filter: eq(field("type"), text("peace_settlement")), within: num(30), timeout: [{ op: "stop" }] },
      { op: "hold", cond: { op: ">=", a: read("regionCount", { country: player() }), b: num(5) }, days: num(365), broken: [{ op: "stop" }] },
      { op: "unlock" }),
  );
  roundTrip(raw);
});

test("loose blocks and blocks of no known kind are left out and counted", () => {
  const checked = validateProgram(program(on("game_start", { op: "unlock" })));
  const blocks = programToBlocks(checked.program);
  blocks.blocks.blocks.push({ type: valueBlockType("regionTotal"), x: 0, y: 900 });
  blocks.blocks.blocks.push({ type: statementBlockType("unlock"), x: 0, y: 950 });
  blocks.blocks.blocks[0].next.block.next = { block: { type: "something_else", next: { block: { type: statementBlockType("stop") } } } };
  const back = blocksToProgram(blocks);
  assert.equal(back.loose, 2);
  assert.equal(back.unknown, 1);
  assert.deepEqual(back.program.scripts[0].do, [{ op: "unlock" }, { op: "stop" }]);
});

test("nothing that is not a workspace becomes a program with scripts", () => {
  for (const junk of [null, undefined, 3, "x", {}, { blocks: null }, { blocks: { blocks: "no" } }]) {
    const back = blocksToProgram(junk);
    assert.deepEqual(back.program.scripts, []);
  }
  assert.deepEqual(programToBlocks(null).blocks.blocks, []);
  assert.deepEqual(programToBlocks({ scripts: [{ when: { trigger: "no_such_trigger" }, do: [] }] }).blocks.blocks, []);
});

test("scripts read top to bottom as the author laid them out", () => {
  const checked = validateProgram(program(on("game_start", { op: "unlock" }), on("turn", { op: "stop" })));
  const blocks = programToBlocks(checked.program);
  const [first, second] = blocks.blocks.blocks;
  first.y = 500;
  second.y = 10;
  const back = blocksToProgram(blocks);
  assert.deepEqual(back.program.scripts.map((script) => script.when.trigger), ["turn", "game_start"]);
});

test("a translation keeps every slot or the English is used", () => {
  const moved = (source) => (source === "regions held by {{country}}" ? "{{country}} : régions" : source);
  assert.equal(translatedTemplate("regions held by {{country}}", moved), "{{country}} : régions");
  const lost = () => "régions";
  assert.equal(translatedTemplate("regions held by {{country}}", lost), "regions held by {{country}}");
  const { message, args } = blocklyMessage("{{b}} after {{a}}", { a: { name: "A" }, b: { name: "B" } });
  assert.equal(message, "%1 after %2");
  assert.deepEqual(args.map((arg) => arg.name), ["B", "A"]);
});

test("the menus offer the ledgers' own words", () => {
  const values = (rows) => rows.map((row) => row.value).filter((value) => value !== "any");
  assert.deepEqual(values(OPTION_TEXT.treatyType), [...AGREEMENT_TYPE_VALUES]);
  assert.deepEqual(values(OPTION_TEXT.structureFamily), [...MARKER_FAMILIES]);
  assert.deepEqual(values(OPTION_TEXT.unitType), [...UNIT_TYPES]);
  assert.deepEqual(values(OPTION_TEXT.spyStatus), [...SPY_STATUSES]);
});

// Review 2026-12-03: the game's own achievements are blocks an author can open,
// and read back as the very same programs (the same programHash, so a save's
// waiting threads would carry on).
test("every one of the game's own achievements reads back from blocks with the same programHash", async () => {
  const { GLOBAL_ACHIEVEMENTS } = await import("../../runtime/achievements/globalAchievements.js");
  const { programHash } = await import("../../runtime/achievements/programFormat.js");
  for (const def of GLOBAL_ACHIEVEMENTS) {
    const checked = validateProgram(def.program);
    assert.equal(checked.ok, true, `${def.id}: ${JSON.stringify(checked.problems)}`);
    const back = blocksToProgram(JSON.parse(JSON.stringify(programToBlocks(checked.program))), { variables: checked.program.variables, note: checked.program.note });
    const again = validateProgram(back.program);
    assert.equal(again.ok, true, def.id);
    assert.equal(programHash(again.program), programHash(checked.program), def.id);
  }
});
