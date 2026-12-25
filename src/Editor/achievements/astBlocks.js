/*! Open Historia — achievement programs to blocks and back © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The block editor shows an achievement's program as blocks and saves what the
// author built as a program again. The program (runtime/achievements/
// programFormat.js) is what a scenario keeps; Blockly's own JSON is only the
// editor's working copy, made from the program each time it opens and read
// back into one on each change. So a scenario never depends on Blockly's file
// format, and a program written by hand or by the game itself opens as
// blocks.
//
// The mapping (blockDefinitions.js names the blocks):
//   script            a trigger hat, its statements stacked under it
//   value op          a reporter of that op; its arguments in its inputs
//   statement op      a stacking block; its statement lists in C-shaped inputs
//   a text argument   a shadow picker in that input when it is a literal the
//     with a picker   picker can hold (a name, or "the player"); any other
//                     value is a reporter laid over the shadow
//   a number or text  a shadow number or text block, the same way
//   "if"              "if … then", or "if … then … otherwise" when it has an else
//   "waitFor"         four shapes: a trigger or a date, with or without "within"
//   a comment step    a "note" block holding its line
//   a script's comment  the comment on its hat (Blockly's own comment bubble); a
//                     comment put on any other block is kept as a note before
//                     its step
//   the name the text form gives a trigger's details ("when war started (war)")
//                     rides in the hat's (or the wait's) data, unseen
// Blocks not under a hat (loose blocks) are not part of any script and are
// dropped, and a block of a kind this file does not know is dropped with
// everything under it; both are counted, so the editor can say so.
//
// Every kind of program (an achievement, a scripted event, a mod: the one
// language of runtime/language/) uses these same blocks; the toolbox offers
// each kind its own (toolbox.js).
//
// Pure, and loads in plain Node.

import { ALL_TRIGGERS as TRIGGERS, ALL_TRIGGER_IDS as TRIGGER_IDS, KIND_FORMATS, PROGRAM_VERSION, STATEMENT_OPS, VALUE_OPS } from "../../runtime/language/vocabulary.js";
import {
  ANY_VALUE,
  DEFINE_BLOCK,
  IF_ELSE_BLOCK,
  PLAYER_VALUE,
  PICKER_KINDS,
  WAIT_FOR_BLOCKS,
  hatBlockType,
  pickBlockType,
  pickerDefault,
  statementBlockType,
  valueBlockType,
} from "./blockDefinitions.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const inputName = (arg) => arg.toUpperCase();
const LIST_INPUTS = Object.freeze({ then: "THEN", else: "ELSE", do: "DO", timeout: "TIMEOUT", broken: "BROKEN" });

// What a block keeps unseen (Blockly's `data`): the name of a trigger's details.
const dataOf = (as) => (as ? { data: JSON.stringify({ as }) } : {});
const readData = (block) => {
  if (typeof block?.data !== "string" || !block.data) return {};
  try {
    const value = JSON.parse(block.data);
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
};
// A comment bubble on a block, as Blockly saves it.
const commentIcon = (text) => ({ icons: { comment: { text, pinned: false, height: 96, width: 220 } } });
const commentOf = (block) => {
  const text = block?.icons?.comment?.text;
  return typeof text === "string" && text.trim() ? text.replace(/\r\n?/g, "\n") : "";
};

const VALUE_OF_TYPE = new Map(Object.keys(VALUE_OPS).map((op) => [valueBlockType(op), op]));
const STATEMENT_OF_TYPE = new Map(Object.keys(STATEMENT_OPS).filter((op) => op !== "waitFor").map((op) => [statementBlockType(op), op]));
const TRIGGER_OF_HAT = new Map(TRIGGER_IDS.map((trigger) => [hatBlockType(trigger), trigger]));
const PICK_OF_TYPE = new Map(PICKER_KINDS.map((pick) => [pickBlockType(pick), pick]));

// --- Program → blocks -------------------------------------------------------------

const pickShadow = (pick, value) => ({ type: pickBlockType(pick), fields: { VALUE: value } });
const numShadow = (value) => ({ type: valueBlockType("num"), fields: { VALUE: value } });
const textShadow = (value) => ({ type: valueBlockType("text"), fields: { VALUE: value } });

// The shadow an empty input of this kind holds.
const defaultShadow = (spec) => {
  if (spec.pick) return pickShadow(spec.pick, pickerDefault(spec.pick, { optional: spec.optional === true }));
  if (spec.type === "number") return numShadow(0);
  if (spec.type === "text" || spec.type === "any") return textShadow("");
  return null;
};

const valueInput = (node, spec, { shadow = true } = {}) => {
  const fallback = shadow ? defaultShadow(spec) : null;
  if (!isRecord(node)) return fallback ? { shadow: fallback } : null;
  if (spec.pick && node.op === "text") return { shadow: pickShadow(spec.pick, String(node.value ?? "")) };
  if (spec.pick === "country" && node.op === "player") return { shadow: pickShadow("country", PLAYER_VALUE) };
  if (!spec.pick && spec.type === "number" && node.op === "num") return { shadow: numShadow(node.value) };
  if (!spec.pick && (spec.type === "text" || spec.type === "any") && node.op === "text") return { shadow: textShadow(node.value) };
  const block = valueBlock(node);
  if (!block) return fallback ? { shadow: fallback } : null;
  return { ...(fallback ? { shadow: fallback } : {}), block };
};

// One value as a reporter block.
export const valueBlock = (node) => {
  if (!isRecord(node) || !Object.prototype.hasOwnProperty.call(VALUE_OPS, node.op)) return null;
  const spec = VALUE_OPS[node.op];
  const block = { type: valueBlockType(node.op) };
  const fields = {};
  if (spec.literal === "number") fields.VALUE = Number(node.value) || 0;
  if (spec.literal === "text") fields.VALUE = String(node.value ?? "");
  if (spec.literal === "bool") fields.VALUE = node.value === true ? "TRUE" : "FALSE";
  if (spec.named) fields.NAME = String(node.name ?? "");
  if (Object.keys(fields).length) block.fields = fields;
  const inputs = {};
  for (const [arg, argSpec] of Object.entries(spec.args)) {
    const input = valueInput(node[arg], argSpec);
    if (input) inputs[inputName(arg)] = input;
  }
  if (Object.keys(inputs).length) block.inputs = inputs;
  return block;
};

// A statement list as a chain of blocks (each the next of the one before).
const chain = (list) => {
  const blocks = (Array.isArray(list) ? list : []).map(statementBlock).filter(Boolean);
  for (let index = blocks.length - 2; index >= 0; index -= 1) blocks[index].next = { block: blocks[index + 1] };
  return blocks[0] ?? null;
};

const withList = (block, name, list) => {
  const first = chain(list);
  if (first) block.inputs = { ...(block.inputs ?? {}), [LIST_INPUTS[name]]: { block: first } };
};

// One statement as a stacking block.
export const statementBlock = (node) => {
  if (!isRecord(node) || !Object.prototype.hasOwnProperty.call(STATEMENT_OPS, node.op)) return null;
  const spec = STATEMENT_OPS[node.op];
  if (node.op === "waitFor") return waitForBlock(node);
  const type = node.op === "if" && Array.isArray(node.else) && node.else.length > 0 ? IF_ELSE_BLOCK : statementBlockType(node.op);
  const block = { type };
  const fields = {};
  if (spec.named) fields.NAME = String(node.name ?? "");
  if (spec.message || spec.noteText) fields.TEXT = String(node.text ?? "");
  if (Object.keys(fields).length) block.fields = fields;
  const inputs = {};
  for (const [arg, argSpec] of Object.entries(spec.args)) {
    const input = valueInput(node[arg], argSpec);
    if (input) inputs[inputName(arg)] = input;
  }
  if (Object.keys(inputs).length) block.inputs = inputs;
  for (const list of spec.lists) {
    if (list === "else" && type !== IF_ELSE_BLOCK) continue;
    withList(block, list, node[list]);
  }
  return block;
};

const waitForBlock = (node) => {
  const dated = node.trigger === "date_reached";
  const hasWithin = isRecord(node.within);
  const hasTimeout = Array.isArray(node.timeout) && node.timeout.length > 0;
  const timed = hasWithin || hasTimeout;
  const type = dated ? (timed ? WAIT_FOR_BLOCKS.dateWithin : WAIT_FOR_BLOCKS.date) : (timed ? WAIT_FOR_BLOCKS.within : WAIT_FOR_BLOCKS.plain);
  const block = { type, fields: dated ? { DATE: String(node.date ?? "") } : { TRIGGER: String(node.trigger ?? "") }, ...dataOf(node.as) };
  const inputs = {};
  if (isRecord(node.filter)) {
    const filter = valueBlock(node.filter);
    if (filter) inputs.FILTER = { block: filter };
  }
  if (timed) {
    // A time limit missing from a program that still has statements for it
    // keeps an empty slot, so the program reads back as it was.
    const within = valueInput(node.within, { type: "number" }, { shadow: hasWithin });
    if (within) inputs.WITHIN = within;
  }
  if (Object.keys(inputs).length) block.inputs = inputs;
  if (timed) withList(block, "timeout", node.timeout);
  return block;
};

// A script as its hat with the statements under it.
export const scriptBlock = (script) => {
  const trigger = script?.when?.trigger;
  if (!TRIGGERS[trigger]) return null;
  const block = { type: hatBlockType(trigger), ...dataOf(script.when.as), ...(script.note ? commentIcon(script.note) : {}) };
  if (TRIGGERS[trigger].date) block.fields = { DATE: String(script.when.date ?? "") };
  if (isRecord(script.when.filter)) {
    const filter = valueBlock(script.when.filter);
    if (filter) block.inputs = { FILTER: { block: filter } };
  }
  const first = chain(script.do);
  if (first) block.next = { block: first };
  return block;
};

// How tall a script will be drawn, roughly, so the scripts are laid out apart
// before the editor tidies them.
const statementCount = (list) => (Array.isArray(list) ? list : []).reduce((total, node) => total + 1
  + ["then", "else", "do", "timeout", "broken"].reduce((sum, key) => sum + statementCount(node?.[key]), 0), 0);

// A program as Blockly's workspace JSON (workspaces.load).
export const programToBlocks = (program) => {
  const blocks = [];
  let y = 24;
  for (const script of Array.isArray(program?.scripts) ? program.scripts : []) {
    const block = scriptBlock(script);
    if (!block) continue;
    blocks.push({ ...block, x: 24, y });
    y += 96 + statementCount(script.do) * 56;
  }
  // Blocks of the author's own, each under its "define" hat.
  for (const own of Array.isArray(program?.blocks) ? program.blocks : []) {
    if (!isRecord(own)) continue;
    const block = { type: DEFINE_BLOCK, fields: { NAME: String(own.name ?? ""), PARAMS: (own.params ?? []).join(", ") }, x: 24, y };
    const first = chain(own.do);
    if (first) block.next = { block: first };
    if (own.note) Object.assign(block, commentIcon(own.note));
    blocks.push(block);
    y += 96 + statementCount(own.do) * 56;
  }
  return { blocks: { languageVersion: 0, blocks } };
};

// --- Blocks → program -------------------------------------------------------------

// What was left out while reading the blocks: loose blocks (not under a hat)
// and blocks of a kind no program has.
const tally = () => ({ loose: 0, unknown: 0, notes: [] });

// A comment put on a block that is not a hat: kept, as comment steps before its step.
const keepComment = (block, counts) => {
  const text = commentOf(block);
  if (text) counts.notes.push(...text.split("\n").map((line) => line.replace(/\s+$/u, "")).filter(Boolean));
};

const pickValue = (value) => {
  const text = String(value ?? "");
  if (text === PLAYER_VALUE) return { op: "player" };
  if (text === ANY_VALUE) return undefined;
  return { op: "text", value: text };
};

// An optional slot that holds only the empty text its block starts with is
// empty: the program leaves it out, as the text form does (an empty optional
// means "none" to every action and read).
const emptyOptional = (argSpec, value) => argSpec?.optional === true && value?.op === "text" && value.value === "";

const blockOfInput = (input) => (isRecord(input) ? (isRecord(input.block) ? input.block : isRecord(input.shadow) ? input.shadow : null) : null);

// A reporter block as a value; undefined for nothing (an "anyone" picker, an
// empty slot, a block of no known kind).
export const blockValue = (block, counts = tally()) => {
  if (!isRecord(block)) return undefined;
  keepComment(block, counts);
  const pick = PICK_OF_TYPE.get(block.type);
  if (pick) return pickValue(block.fields?.VALUE);
  const op = VALUE_OF_TYPE.get(block.type);
  if (!op) {
    counts.unknown += 1;
    return undefined;
  }
  const spec = VALUE_OPS[op];
  const node = { op };
  const fields = isRecord(block.fields) ? block.fields : {};
  if (spec.literal === "number") node.value = Number(fields.VALUE) || 0;
  if (spec.literal === "text") node.value = String(fields.VALUE ?? "");
  if (spec.literal === "bool") node.value = fields.VALUE === "TRUE" || fields.VALUE === true;
  if (spec.named) node.name = String(fields.NAME ?? "");
  for (const [arg, argSpec] of Object.entries(spec.args)) {
    const value = blockValue(blockOfInput(block.inputs?.[inputName(arg)]), counts);
    if (value !== undefined && !emptyOptional(argSpec, value)) node[arg] = value;
  }
  return node;
};

const chainOf = (input, counts) => {
  const out = [];
  let block = isRecord(input) && isRecord(input.block) ? input.block : null;
  let guard = 0;
  while (block && guard < 5000) {
    const notesBefore = counts.notes.length;
    const node = blockStatement(block, counts);
    // The comments on this step and on its values, before it.
    for (const text of counts.notes.splice(notesBefore)) out.push({ op: "note", text });
    if (node) out.push(node);
    block = isRecord(block.next) && isRecord(block.next.block) ? block.next.block : null;
    guard += 1;
  }
  return out;
};

const WAIT_FOR_TYPES = new Set(Object.values(WAIT_FOR_BLOCKS));

// A stacking block as a statement, or null for one of no known kind.
export const blockStatement = (block, counts = tally()) => {
  if (!isRecord(block)) return null;
  keepComment(block, counts);
  const fields = isRecord(block.fields) ? block.fields : {};
  const inputs = isRecord(block.inputs) ? block.inputs : {};
  if (WAIT_FOR_TYPES.has(block.type)) {
    const dated = block.type === WAIT_FOR_BLOCKS.date || block.type === WAIT_FOR_BLOCKS.dateWithin;
    const timed = block.type === WAIT_FOR_BLOCKS.within || block.type === WAIT_FOR_BLOCKS.dateWithin;
    const node = { op: "waitFor", trigger: dated ? "date_reached" : String(fields.TRIGGER ?? "") };
    if (dated) node.date = String(fields.DATE ?? "");
    const { as } = readData(block);
    if (typeof as === "string" && as) node.as = as;
    const filter = blockValue(blockOfInput(inputs.FILTER), counts);
    if (filter !== undefined) node.filter = filter;
    if (timed) {
      const within = blockValue(blockOfInput(inputs.WITHIN), counts);
      if (within !== undefined) node.within = within;
    }
    node.timeout = timed ? chainOf(inputs.TIMEOUT, counts) : [];
    return node;
  }
  const op = block.type === IF_ELSE_BLOCK ? "if" : STATEMENT_OF_TYPE.get(block.type);
  if (!op) {
    counts.unknown += 1;
    return null;
  }
  const spec = STATEMENT_OPS[op];
  const node = { op };
  if (spec.named) node.name = String(fields.NAME ?? "");
  if (spec.message || spec.noteText) node.text = String(fields.TEXT ?? "");
  for (const [arg, argSpec] of Object.entries(spec.args)) {
    const value = blockValue(blockOfInput(inputs[inputName(arg)]), counts);
    if (value !== undefined && !emptyOptional(argSpec, value)) node[arg] = value;
  }
  for (const list of spec.lists) node[list] = chainOf(inputs[LIST_INPUTS[list]], counts);
  return node;
};

// Blockly's workspace JSON as a program. `variables` are the program's own
// (the panel's form keeps them; they are no blocks), `note` the program's own
// comment (the text form's comment at its end), `kind` its kind.
// → { program, loose, unknown }
export const blocksToProgram = (workspace, { variables = [], note = "", kind = "achievement" } = {}) => {
  const counts = tally();
  const top = Array.isArray(workspace?.blocks?.blocks) ? workspace.blocks.blocks : [];
  // Read top to bottom, as the author laid the scripts out.
  const ordered = [...top].sort((a, b) => (Number(a?.y) || 0) - (Number(b?.y) || 0) || (Number(a?.x) || 0) - (Number(b?.x) || 0));
  const scripts = [];
  const ownBlocks = [];
  for (const block of ordered) {
    if (block?.type === DEFINE_BLOCK) {
      const own = {
        name: String(block.fields?.NAME ?? "").trim(),
        params: String(block.fields?.PARAMS ?? "").split(",").map((param) => param.trim()).filter(Boolean),
        do: chainOf(block.next, counts),
      };
      const comment = commentOf(block);
      if (comment) own.note = comment;
      ownBlocks.push(own);
      continue;
    }
    const trigger = TRIGGER_OF_HAT.get(block?.type);
    if (!trigger) {
      counts.loose += 1;
      continue;
    }
    const when = { trigger };
    if (TRIGGERS[trigger].date) when.date = String(block.fields?.DATE ?? "");
    const notesBefore = counts.notes.length;
    const filter = blockValue(blockOfInput(block.inputs?.FILTER), counts);
    if (filter !== undefined) when.filter = filter;
    const { as } = readData(block);
    if (typeof as === "string" && as) when.as = as;
    // A comment on a block inside the filter is a comment step first in its script.
    const headerNotes = counts.notes.splice(notesBefore).map((text) => ({ op: "note", text }));
    const script = { when, do: [...headerNotes, ...chainOf(block.next, counts)] };
    const comment = commentOf(block);
    if (comment) script.note = comment;
    scripts.push(script);
  }
  return {
    program: {
      format: KIND_FORMATS[kind] ?? KIND_FORMATS.achievement,
      version: PROGRAM_VERSION,
      ...(note ? { note } : {}),
      variables: Array.isArray(variables) ? variables : [],
      scripts,
      ...(ownBlocks.length ? { blocks: ownBlocks } : {}),
    },
    loose: counts.loose,
    unknown: counts.unknown,
  };
};
