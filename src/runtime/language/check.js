/*! Open Historia — the game's one safe language: its checker © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Checks a program of one kind (language/vocabulary.js KINDS) and gives it back
// as the engine runs it: unknown keys left out, defaults filled in. Never
// throws. A program with any problem is refused whole: `ok: false` and its
// `program` is null, so the engine runs none of it (a program cut short would
// mean something else).
//
//   program   { format, version: 1, note?,
//               variables: [{ name, scope: "game" | "profile", type, initial, note? }],
//               scripts: [{ when: { trigger, date?, as?, filter? }, note?, do: [statement] }] }
//   statement { op, ...its arguments }        (vocabulary.js STATEMENT_OPS)
//   value     { op, ...its arguments }        (vocabulary.js VALUE_OPS)
//
// `note` keys are comments: the text form's `// …` lines, kept with the
// program so the text and the blocks never lose them. `as` is the name the
// text form gave a trigger's details ("when war started (war)"); the engine
// never reads either.
//
// An achievement's program reads back exactly as it did before the language
// grew (the keys and their order), so a save's waiting scripts, kept by the
// program's hash, carry on.
//
// Pure, and loads in plain Node.

import {
  ALL_TRIGGERS,
  KINDS,
  STATEMENT_OPS,
  VALUE_OPS,
  VARIABLE_TYPES,
  MAX_BLOCK_PARAMS,
  MAX_OWN_BLOCKS,
  RESERVED_WORDS,
  isProgramKind,
  triggerFieldType,
} from "./vocabulary.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// A variable's name: any letters of any script, digits, spaces, "_" and "-", at most 40.
const VARIABLE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u;
export const isVariableName = (value) => typeof value === "string" && VARIABLE_NAME.test(value) && value === value.trim();

// The name the text form gives a trigger's details, a block of one's own and its inputs: a plain word, NAME_MOST letters at most.
export const NAME_MOST = 32;
const BINDING_NAME = new RegExp(`^[A-Za-z_][A-Za-z0-9_]{0,${NAME_MOST - 1}}$`);
export const isBindingName = (value) => typeof value === "string" && BINDING_NAME.test(value);

// What a block of the author's own, or one of its inputs, is never called: a word the text form
// reads as its own (it could not be written and read back), or a name every object already has.
const TEXT_WORDS = new Set(RESERVED_WORDS);
const OBJECT_WORDS = new Set(["__proto__", "constructor", "prototype"]);
export const isOwnBlockName = (name) => isBindingName(name) && !TEXT_WORDS.has(name) && !OBJECT_WORDS.has(name.toLowerCase());

// A game date as the game writes them: YYYY-MM-DD, a minus sign before a year BC.
const DATE = /^-?\d{4,6}-\d{2}-\d{2}$/;
export const isDateText = (value) => typeof value === "string" && DATE.test(value);

// A comment's text: lines kept, each without trailing space; null for none.
const noteText = (value, most) => {
  if (typeof value !== "string") return null;
  const lines = value.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/\s+$/u, ""));
  while (lines.length && lines[0] === "") lines.shift();
  while (lines.length && lines.at(-1) === "") lines.pop();
  const text = lines.join("\n");
  return text && text.length <= most ? text : text ? text.slice(0, most) : null;
};

// What one check found wrong: where (a path of keys and indexes) and a code the
// editors put into words (language/problems.js).
const problem = (path, code, detail = "") => ({ path: [...path], code, ...(detail ? { detail: String(detail).slice(0, 80) } : {}) });

// Whether a value's type fits a slot's.
const fits = (want, got) => want === "any" || got === "any" || want === got;

// How deep the walks over a program that is not checked yet go: past every
// kind's depth limit (which the check then refuses), never as deep as a file
// nests (JSON.parse takes any depth; the walk must not run out of stack).
const WALK_DEPTH = 64;

// The triggers a statement list waits for, anywhere inside it.
export const collectWaitTriggers = (list, out = [], depth = 0) => {
  if (!Array.isArray(list) || depth > WALK_DEPTH) return out;
  for (const node of list) {
    if (!isRecord(node)) continue;
    if (node.op === "waitFor" && typeof node.trigger === "string") out.push(node.trigger);
    const spec = has(STATEMENT_OPS, node.op) ? STATEMENT_OPS[node.op] : null;
    for (const listName of spec?.lists ?? []) collectWaitTriggers(node[listName], out, depth + 1);
  }
  return out;
};

// → { ok, program, problems: [{ path, code, detail? }], nodes }
// `kind`: "achievement" (the default), "event" or "mod". `limits` overrides the kind's budget (tests).
export const checkProgram = (raw, { kind = "achievement", limits = null } = {}) => {
  const vocabulary = KINDS[isProgramKind(kind) ? kind : "achievement"];
  const budget = limits ?? vocabulary.limits;
  const problems = [];
  let nodes = 0;
  if (!isRecord(raw)) return { ok: false, program: null, problems: [problem([], "not-a-program")], nodes };
  if (raw.format !== undefined && raw.format !== vocabulary.format) problems.push(problem(["format"], "wrong-format"));
  const version = raw.version === undefined ? 1 : Number(raw.version);
  if (!Number.isInteger(version) || version < 1) problems.push(problem(["version"], "bad-version"));
  else if (version > 1) problems.push(problem(["version"], "newer-version", version));

  // Variables first: the statements are checked against them.
  const variables = [];
  const byName = new Map();
  const rawVariables = raw.variables === undefined ? [] : raw.variables;
  if (!Array.isArray(rawVariables)) problems.push(problem(["variables"], "not-a-list"));
  else {
    if (rawVariables.length > budget.variables) problems.push(problem(["variables"], "too-many-variables", rawVariables.length));
    rawVariables.slice(0, budget.variables).forEach((entry, index) => {
      const path = ["variables", index];
      if (!isRecord(entry)) return void problems.push(problem(path, "bad-variable"));
      const name = typeof entry.name === "string" ? entry.name.trim() : "";
      if (!isVariableName(name)) return void problems.push(problem([...path, "name"], "bad-variable-name", name));
      if (byName.has(name.toLowerCase())) return void problems.push(problem([...path, "name"], "duplicate-variable", name));
      const scope = entry.scope === undefined ? "game" : entry.scope;
      if (!vocabulary.variableScopes.includes(scope)) {
        return void problems.push(problem([...path, "scope"], scope === "profile" || scope === "game" ? "scope-not-in-kind" : "bad-scope", scope));
      }
      const type = entry.type === undefined ? "number" : entry.type;
      if (!VARIABLE_TYPES.includes(type)) return void problems.push(problem([...path, "type"], "bad-variable-type", type));
      let initial = entry.initial;
      if (type === "number") initial = initial === undefined ? 0 : Number(initial);
      if (type === "text") initial = initial === undefined ? "" : initial;
      if (type === "bool") initial = initial === undefined ? false : initial;
      if (type === "set") initial = [];
      if ((type === "number" && !Number.isFinite(initial))
        || (type === "text" && (typeof initial !== "string" || initial.length > budget.text))
        || (type === "bool" && typeof initial !== "boolean")) {
        return void problems.push(problem([...path, "initial"], "bad-initial", name));
      }
      const variable = { name, scope, type, initial };
      if (entry.note !== undefined && entry.note !== null) {
        const note = noteText(entry.note, budget.note);
        if (typeof entry.note !== "string" || String(entry.note).length > budget.note) problems.push(problem([...path, "note"], "bad-note"));
        if (note) variable.note = note;
      }
      byName.set(name.toLowerCase(), variable);
      variables.push(variable);
    });
  }
  const variableOf = (name) => (typeof name === "string" ? byName.get(name.trim().toLowerCase()) : undefined);
  const variableType = (variable) => (variable.type === "set" ? "list" : variable.type);

  // Blocks of the author's own ("make a block"): their names and inputs first,
  // so a script, and a block, may run any of them.
  const ownBlocks = new Map();
  const rawBlocks = raw.blocks === undefined ? [] : raw.blocks;
  if (!Array.isArray(rawBlocks)) problems.push(problem(["blocks"], "not-a-list"));
  else if (rawBlocks.length && !vocabulary.statements.has("runBlock")) problems.push(problem(["blocks"], "not-in-kind", "runBlock"));
  else {
    if (rawBlocks.length > MAX_OWN_BLOCKS) problems.push(problem(["blocks"], "too-many-blocks", rawBlocks.length));
    rawBlocks.slice(0, MAX_OWN_BLOCKS).forEach((entry, index) => {
      const path = ["blocks", index];
      const name = typeof entry?.name === "string" ? entry.name.trim() : "";
      // A plain word that is no step or value of the language's own (the text form calls it by name).
      if (!isRecord(entry) || !isOwnBlockName(name) || has(STATEMENT_OPS, name) || has(VALUE_OPS, name)) return void problems.push(problem([...path, "name"], "bad-block-name", name));
      if (ownBlocks.has(name.toLowerCase())) return void problems.push(problem([...path, "name"], "duplicate-block", name));
      const params = Array.isArray(entry.params) ? entry.params.map((param) => (typeof param === "string" ? param.trim() : "")) : [];
      if (params.length > MAX_BLOCK_PARAMS || params.some((param) => !isOwnBlockName(param)) || new Set(params.map((param) => param.toLowerCase())).size !== params.length) {
        return void problems.push(problem([...path, "params"], "bad-block-inputs", name));
      }
      // An input never shares a variable's name: the text form reads a bare
      // name inside the block as its input, so the variable would come back
      // as the input from a round trip through the text.
      const clash = params.find((param) => variableOf(param));
      if (clash) problems.push(problem([...path, "params"], "input-is-variable", clash));
      ownBlocks.set(name.toLowerCase(), { name, params, raw: entry, index });
    });
  }
  // The inputs of the block whose steps are being checked (none in a script).
  let inputs = null;

  const knownValue = (op) => typeof op === "string" && has(VALUE_OPS, op);
  const knownStatement = (op) => typeof op === "string" && has(STATEMENT_OPS, op);

  const checkValue = (node, path, depth, scriptFields, want = "any") => {
    nodes += 1;
    if (nodes > budget.nodes) return { node: null, type: "any", over: true };
    if (depth > budget.depth) {
      problems.push(problem(path, "too-deep"));
      return { node: null, type: "any" };
    }
    if (!isRecord(node) || !knownValue(node.op)) {
      problems.push(problem(path, isRecord(node) ? "unknown-value" : "missing-value", isRecord(node) ? node.op : ""));
      return { node: null, type: "any" };
    }
    if (!vocabulary.values.has(node.op)) {
      problems.push(problem(path, "not-in-kind", node.op));
      return { node: null, type: VALUE_OPS[node.op].returns };
    }
    const spec = VALUE_OPS[node.op];
    const out = { op: node.op };
    let type = spec.returns;
    if (spec.literal === "number") {
      const value = Number(node.value);
      if (node.value === null || node.value === "" || !Number.isFinite(value)) problems.push(problem(path, "bad-number"));
      out.value = Number.isFinite(value) ? value : 0;
    } else if (spec.literal === "text") {
      if (typeof node.value !== "string" || node.value.length > budget.text) problems.push(problem(path, "bad-text"));
      out.value = typeof node.value === "string" ? node.value.slice(0, budget.text) : "";
    } else if (spec.literal === "bool") {
      if (typeof node.value !== "boolean") problems.push(problem(path, "bad-bool"));
      out.value = node.value === true;
    }
    if (spec.named === "param") {
      const name = typeof node.name === "string" ? node.name.trim() : "";
      const known = inputs?.find((param) => param.toLowerCase() === name.toLowerCase());
      if (!known) problems.push(problem([...path, "name"], "unknown-input", name));
      out.name = known ?? name;
    }
    if (spec.named === "field") {
      const name = typeof node.name === "string" ? node.name : "";
      if (!scriptFields.has(name)) problems.push(problem([...path, "name"], "unknown-field", name));
      out.name = name;
      type = scriptFields.get(name) ?? "any";
    }
    if (spec.named === "variable") {
      const variable = variableOf(node.name);
      if (!variable) problems.push(problem([...path, "name"], "unknown-variable", node.name));
      else {
        out.name = variable.name;
        if (node.op === "var") type = variableType(variable);
        if ((node.op === "setHas" || node.op === "setSize") && variable.type !== "set") problems.push(problem([...path, "name"], "not-a-set", variable.name));
      }
    }
    for (const [name, argSpec] of Object.entries(spec.args)) {
      if (!has(node, name) || node[name] === null || node[name] === undefined) {
        if (argSpec.optional) continue;
        problems.push(problem([...path, name], "missing-value"));
        continue;
      }
      const checked = checkValue(node[name], [...path, name], depth + 1, scriptFields, argSpec.type);
      if (checked.over) return checked;
      if (checked.node) {
        out[name] = checked.node;
        if (!fits(argSpec.type, checked.type)) problems.push(problem([...path, name], "wrong-type", `${argSpec.type}:${checked.type}`));
      }
    }
    if (!fits(want, type)) problems.push(problem(path, "wrong-type", `${want}:${type}`));
    return { node: out, type };
  };

  const checkTrigger = (raw, path, { triggerPath = [...path, "trigger"] } = {}) => {
    if (!isRecord(raw)) {
      problems.push(problem(path, "missing-trigger"));
      return null;
    }
    const trigger = typeof raw.trigger === "string" ? raw.trigger : "";
    if (!has(ALL_TRIGGERS, trigger)) {
      problems.push(problem(triggerPath, "unknown-trigger", trigger));
      return null;
    }
    if (!vocabulary.triggers.has(trigger)) {
      problems.push(problem(triggerPath, "trigger-not-in-kind", trigger));
      return null;
    }
    const out = { trigger };
    if (ALL_TRIGGERS[trigger].date) {
      if (!isDateText(raw.date)) problems.push(problem([...path, "date"], "bad-date", raw.date));
      out.date = isDateText(raw.date) ? raw.date : "";
    }
    if (raw.as !== undefined && raw.as !== null && raw.as !== "") {
      if (!isBindingName(raw.as)) problems.push(problem([...path, "as"], "bad-binding", raw.as));
      else out.as = raw.as;
    }
    return out;
  };

  const checkList = (list, path, depth, scriptFields) => {
    if (list === undefined) return [];
    if (!Array.isArray(list)) {
      problems.push(problem(path, "not-a-list"));
      return [];
    }
    const out = [];
    list.forEach((node, index) => {
      const checked = checkStatement(node, [...path, index], depth, scriptFields);
      if (checked) out.push(checked);
    });
    return out;
  };

  const checkStatement = (node, path, depth, scriptFields) => {
    nodes += 1;
    if (nodes > budget.nodes) return null;
    if (depth > budget.depth) {
      problems.push(problem(path, "too-deep"));
      return null;
    }
    if (!isRecord(node) || !knownStatement(node.op)) {
      problems.push(problem(path, isRecord(node) ? "unknown-statement" : "missing-statement", isRecord(node) ? node.op : ""));
      return null;
    }
    if (!vocabulary.statements.has(node.op)) {
      problems.push(problem(path, "not-in-kind", node.op));
      return null;
    }
    const spec = STATEMENT_OPS[node.op];
    const out = { op: node.op };
    if (spec.named === "variable") {
      const variable = variableOf(node.name);
      if (!variable) problems.push(problem([...path, "name"], "unknown-variable", node.name));
      else {
        out.name = variable.name;
        if ((node.op === "addToSet" || node.op === "clearSet") && variable.type !== "set") problems.push(problem([...path, "name"], "not-a-set", variable.name));
        if (node.op === "changeVar" && variable.type !== "number") problems.push(problem([...path, "name"], "not-a-number", variable.name));
        if (node.op === "setVar" && variable.type === "set") problems.push(problem([...path, "name"], "set-not-settable", variable.name));
      }
    }
    if (spec.named === "block") {
      const block = ownBlocks.get(typeof node.name === "string" ? node.name.trim().toLowerCase() : "");
      if (!block) problems.push(problem([...path, "name"], "unknown-block", node.name));
      else out.name = block.name;
    }
    if (spec.message) {
      const text = typeof node.text === "string" ? node.text.trim() : "";
      if (!text || text.length > budget.toast) problems.push(problem([...path, "text"], "bad-toast"));
      out.text = text.slice(0, budget.toast);
    }
    if (spec.noteText) {
      // One line of a comment: never empty, never two lines (the text form
      // writes each line of a comment as one).
      const text = typeof node.text === "string" ? node.text.replace(/\s+$/u, "") : "";
      if (typeof node.text !== "string" || /[\r\n]/.test(node.text) || text.length > budget.noteLine) problems.push(problem([...path, "text"], "bad-note"));
      out.text = text.replace(/[\r\n]+/g, " ").slice(0, budget.noteLine);
    }
    if (spec.trigger) {
      const when = checkTrigger(node, path);
      if (when) Object.assign(out, when);
      if (has(node, "filter") && node.filter !== null && node.filter !== undefined) {
        const filter = checkValue(node.filter, [...path, "filter"], depth + 1, scriptFields, "bool");
        if (filter.node) out.filter = filter.node;
      }
    }
    for (const [name, argSpec] of Object.entries(spec.args)) {
      if (!has(node, name) || node[name] === null || node[name] === undefined) {
        if (argSpec.optional) continue;
        problems.push(problem([...path, name], "missing-value"));
        continue;
      }
      const checked = checkValue(node[name], [...path, name], depth + 1, scriptFields, argSpec.type);
      if (checked.node) out[name] = checked.node;
    }
    // A setVar's value is held to its variable's type.
    if (node.op === "setVar" && out.value && out.name) {
      const variable = variableOf(out.name);
      const got = valueType(out.value, variableOf, scriptFields);
      if (variable && variable.type !== "set" && !fits(variable.type, got)) problems.push(problem([...path, "value"], "wrong-type", `${variable.type}:${got}`));
    }
    for (const listName of spec.lists) {
      out[listName] = checkList(node[listName], [...path, listName], depth + 1, scriptFields);
    }
    return out;
  };

  // The fields a list of statements can read: those of its trigger (none for
  // a block of the author's own) and of the triggers it waits for, and a
  // question's answer.
  const fieldsHeard = (trigger, list) => {
    const fields = new Map();
    for (const name of [trigger, ...collectWaitTriggers(list)]) {
      if (!name || !has(ALL_TRIGGERS, name)) continue;
      for (const field of Object.keys(ALL_TRIGGERS[name].fields)) {
        if (!fields.has(field)) fields.set(field, triggerFieldType(name, field));
      }
    }
    if (containsOp(list, "ask")) {
      if (!fields.has("choice")) fields.set("choice", "text");
      if (!fields.has("question")) fields.set("question", "text");
    }
    return fields;
  };

  const scripts = [];
  const rawScripts = raw.scripts;
  if (!Array.isArray(rawScripts) || rawScripts.length === 0) problems.push(problem(["scripts"], "no-scripts"));
  else {
    if (rawScripts.length > budget.scripts) problems.push(problem(["scripts"], "too-many-scripts", rawScripts.length));
    rawScripts.slice(0, budget.scripts).forEach((script, index) => {
      const path = ["scripts", index];
      if (!isRecord(script)) return void problems.push(problem(path, "bad-script"));
      const when = checkTrigger(script.when, [...path, "when"]);
      // Every field the script's triggers can give: its own, and those it waits for.
      const scriptFields = fieldsHeard(when?.trigger, script.do);
      const out = { when: when ? { trigger: when.trigger, ...(has(when, "date") ? { date: when.date } : {}) } : { trigger: "" }, do: [] };
      if (when && isRecord(script.when) && script.when.filter !== undefined && script.when.filter !== null) {
        const filter = checkValue(script.when.filter, [...path, "when", "filter"], 1, scriptFields, "bool");
        if (filter.node) out.when.filter = filter.node;
      }
      if (when?.as) out.when.as = when.as;
      out.do = checkList(script.do, [...path, "do"], 1, scriptFields);
      if (script.note !== undefined && script.note !== null) {
        const note = noteText(script.note, budget.note);
        if (typeof script.note !== "string" || String(script.note).length > budget.note) problems.push(problem([...path, "note"], "bad-note"));
        if (note) out.note = note;
      }
      scripts.push(out);
    });
  }
  // The blocks' own steps: they hear no trigger of their own, and read their
  // inputs, and the fields of what they wait for themselves (a "wait for ...
  // if" inside a block reads its trigger's fields as it does in a script).
  const blocks = [];
  for (const block of ownBlocks.values()) {
    inputs = block.params;
    const out = { name: block.name, params: [...block.params], do: checkList(block.raw.do, ["blocks", block.index, "do"], 1, fieldsHeard(null, block.raw.do)) };
    if (block.raw.note !== undefined && block.raw.note !== null) {
      const note = noteText(block.raw.note, budget.note);
      if (note) out.note = note;
    }
    blocks.push(out);
  }
  inputs = null;
  if (nodes > budget.nodes) problems.push(problem([], "too-many-nodes", nodes));

  let programNote = null;
  if (raw.note !== undefined && raw.note !== null) {
    programNote = noteText(raw.note, budget.note);
    if (typeof raw.note !== "string" || String(raw.note).length > budget.note) problems.push(problem(["note"], "bad-note"));
  }

  const ok = problems.length === 0;
  return {
    ok,
    program: ok ? { format: vocabulary.format, version: 1, variables, scripts, ...(blocks.length ? { blocks } : {}), ...(programNote ? { note: programNote } : {}) } : null,
    problems,
    nodes,
  };
};

const containsOp = (list, op, depth = 0) => {
  if (!Array.isArray(list) || depth > WALK_DEPTH) return false;
  for (const node of list) {
    if (!isRecord(node)) continue;
    if (node.op === op) return true;
    const spec = has(STATEMENT_OPS, node.op) ? STATEMENT_OPS[node.op] : null;
    for (const listName of spec?.lists ?? []) if (containsOp(node[listName], op, depth + 1)) return true;
  }
  return false;
};

// A checked value's type, read again (setVar's check).
const valueType = (node, variableOf, scriptFields) => {
  const spec = VALUE_OPS[node?.op];
  if (!spec) return "any";
  if (node.op === "var") {
    const variable = variableOf(node.name);
    return variable ? (variable.type === "set" ? "list" : variable.type) : "any";
  }
  if (node.op === "field") return scriptFields.get(node.name) ?? "any";
  return spec.returns;
};

// A short, stable fingerprint of a checked program (FNV-1a over its JSON): a
// waiting script kept in a save is carried on only by the program it was
// waiting in. Another program (its author changed it) starts afresh.
export const programHash = (program) => {
  const text = JSON.stringify(program ?? null);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
};

// Every trigger a checked program listens for: its scripts' and the ones it waits for, in a script
// or in a block of its own (a script may run it).
export const programTriggers = (program) => {
  const out = new Set();
  for (const script of program?.scripts ?? []) {
    if (script?.when?.trigger) out.add(script.when.trigger);
    for (const trigger of collectWaitTriggers(script?.do)) out.add(trigger);
  }
  for (const block of Array.isArray(program?.blocks) ? program.blocks : []) {
    for (const trigger of collectWaitTriggers(block?.do)) out.add(trigger);
  }
  return out;
};
