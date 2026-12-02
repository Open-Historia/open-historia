/*! Open Historia — the achievement program format © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An achievement is a small program the game runs as it watches a campaign:
// "when a war ends, if we won, add one to the progress". The game's own 80-odd
// achievements (globalAchievements.js) and every scenario's own (made with
// blocks in the Workshop) are written in this one format, so whatever the
// blocks can say, the game's own achievements can say too, and the other way
// round.
//
// A program is plain JSON, read by the engine (interpreter.js) and never run as
// code: no eval, no Function, nothing a file could smuggle in. Every node is an
// object with an `op` from the closed tables below, and every program is held
// to a budget (how many nodes, how deep, how many loops and steps) before it is
// run. Reading a program never changes the world: an achievement only watches.
//
//   program   { format: "oh-achievement-program", version: 1,
//               variables: [{ name, scope: "game" | "profile", type, initial }],
//               scripts: [{ when: { trigger, date?, filter? }, do: [statement] }] }
//   statement { op, ...its arguments }        (STATEMENT_OPS)
//   value     { op, ...its arguments }        (VALUE_OPS)
//
// A script starts when its trigger fires (triggers.js; "date_reached" also
// names its `date`) and its `filter`, a yes/no value read against that
// trigger's details, is true. Its statements then run until they finish, or
// until one waits (for an event, for a condition, for days to pass); a waiting
// script is kept in the save and carries on in a later turn. One script runs at
// most once at a time: a trigger that fires while it waits starts nothing.
//
// Pure, and loads in plain Node.

import { TRIGGERS, TRIGGER_IDS, fieldType, isTriggerId } from "./triggers.js";

export const PROGRAM_FORMAT = "oh-achievement-program";
export const PROGRAM_VERSION = 1;

// The budget every program is held to. A scenario's file that breaks one is
// refused, not trimmed: a program cut short would mean something else.
export const LIMITS = Object.freeze({
  scripts: 16,
  nodes: 600,
  depth: 24,
  variables: 24,
  text: 200,
  toast: 160,
  // repeat's count is held to this, whatever the value says at the time.
  repeat: 1000,
  // Statements and values evaluated in one run of one script before it is stopped.
  steps: 5000,
  // Days a wait may name (some 270 years).
  days: 100000,
  // Members of one set variable.
  setSize: 500,
});

export const VALUE_TYPES = Object.freeze(["number", "text", "bool", "list", "any"]);
export const VARIABLE_TYPES = Object.freeze(["number", "text", "bool", "set"]);
export const VARIABLE_SCOPES = Object.freeze(["game", "profile"]);

// What a picker in the block editor offers for a text argument. The engine
// reads the value as text; the editor uses it to choose the menu.
export const PICKS = Object.freeze([
  "country", "region", "stat", "unitType", "treatyType", "relationStatus", "spyStatus",
  "projectStatus", "structureFamily", "difficulty", "group", "achievement", "warResult",
  "eventTag", "eventImportance", "puppetStatus", "puppetKind", "treatyAnswer", "peaceAnswer",
  "spyChange", "treatyEnd", "playerRole", "polityEnd", "date",
]);

// The values. `args` names each argument and the type it takes ({ type, pick?,
// optional? }); `returns` is what the value is.
const arg = (type, extra = {}) => Object.freeze({ type, ...extra });
const NUM = arg("number");
const TXT = arg("text");
const BOOL = arg("bool");
const ANY = arg("any");
const COUNTRY = arg("text", { pick: "country" });
const OPTIONAL_COUNTRY = arg("text", { pick: "country", optional: true });

export const VALUE_OPS = Object.freeze({
  // Literals.
  num: { args: {}, returns: "number", literal: "number" },
  text: { args: {}, returns: "text", literal: "text" },
  bool: { args: {}, returns: "bool", literal: "bool" },
  // The game.
  player: { args: {}, returns: "text" },
  field: { args: {}, returns: "any", named: "field" },
  var: { args: {}, returns: "any", named: "variable" },
  progress: { args: {}, returns: "number" },
  date: { args: {}, returns: "text" },
  year: { args: {}, returns: "number" },
  daysPlayed: { args: {}, returns: "number" },
  yearsPlayed: { args: {}, returns: "number" },
  round: { args: {}, returns: "number" },
  difficulty: { args: {}, returns: "text" },
  scenarioName: { args: {}, returns: "text" },
  sharedGame: { args: {}, returns: "bool" },
  // Arithmetic.
  "+": { args: { a: NUM, b: NUM }, returns: "number" },
  "-": { args: { a: NUM, b: NUM }, returns: "number" },
  "*": { args: { a: NUM, b: NUM }, returns: "number" },
  "/": { args: { a: NUM, b: NUM }, returns: "number" },
  min: { args: { a: NUM, b: NUM }, returns: "number" },
  max: { args: { a: NUM, b: NUM }, returns: "number" },
  abs: { args: { a: NUM }, returns: "number" },
  // Rounds to a whole number ("round" is the game's turn, above).
  roundOff: { args: { a: NUM }, returns: "number" },
  // Comparison. "=" and "≠" compare numbers as numbers and anything else as a
  // name, case and spacing aside (server/nameKey.js sameName): the game's own
  // names and closed words, never what a sentence means.
  "=": { args: { a: ANY, b: ANY }, returns: "bool" },
  "!=": { args: { a: ANY, b: ANY }, returns: "bool" },
  "<": { args: { a: NUM, b: NUM }, returns: "bool" },
  "<=": { args: { a: NUM, b: NUM }, returns: "bool" },
  ">": { args: { a: NUM, b: NUM }, returns: "bool" },
  ">=": { args: { a: NUM, b: NUM }, returns: "bool" },
  // Logic.
  and: { args: { a: BOOL, b: BOOL }, returns: "bool" },
  or: { args: { a: BOOL, b: BOOL }, returns: "bool" },
  not: { args: { a: BOOL }, returns: "bool" },
  // Lists (a trigger's lists of names: a war's sides, a treaty's parties).
  contains: { args: { list: arg("list"), item: COUNTRY }, returns: "bool" },
  length: { args: { list: arg("list") }, returns: "number" },
  // The list's item at a place, counted from 1 ("" past its end): with repeat
  // and a counter, a script can look at every member of a war's side.
  item: { args: { list: arg("list"), index: NUM }, returns: "text" },
  // Set variables.
  setHas: { args: { item: TXT }, returns: "bool", named: "variable" },
  setSize: { args: {}, returns: "number", named: "variable" },
  // Dates (game dates, BC included).
  dateAfter: { args: { a: arg("text", { pick: "date" }), b: arg("text", { pick: "date" }) }, returns: "bool" },
  // The map.
  regionCount: { args: { country: COUNTRY }, returns: "number" },
  regionShare: { args: { country: COUNTRY }, returns: "number" },
  regionTotal: { args: {}, returns: "number" },
  regionRank: { args: { country: COUNTRY }, returns: "number" },
  largestCountry: { args: {}, returns: "text" },
  regionOwner: { args: { region: arg("text", { pick: "region" }) }, returns: "text" },
  ownsRegion: { args: { country: COUNTRY, region: arg("text", { pick: "region" }) }, returns: "bool" },
  polityExists: { args: { country: COUNTRY }, returns: "bool" },
  polityCount: { args: {}, returns: "number" },
  // Figures.
  stat: { args: { country: COUNTRY, stat: arg("text", { pick: "stat" }) }, returns: "number" },
  // Diplomacy.
  relation: { args: { a: COUNTRY, b: COUNTRY }, returns: "number" },
  relationStatus: { args: { a: COUNTRY, b: COUNTRY }, returns: "text" },
  relationCount: { args: { country: COUNTRY, status: arg("text", { pick: "relationStatus" }) }, returns: "number" },
  treatyInForce: { args: { type: arg("text", { pick: "treatyType" }), a: COUNTRY, b: OPTIONAL_COUNTRY }, returns: "bool" },
  treatyCount: { args: { country: COUNTRY, type: arg("text", { pick: "treatyType" }) }, returns: "number" },
  puppetCount: { args: { country: COUNTRY }, returns: "number" },
  overlordOf: { args: { country: COUNTRY }, returns: "text" },
  // War.
  atWar: { args: { a: COUNTRY, b: OPTIONAL_COUNTRY }, returns: "bool" },
  warCount: { args: { country: COUNTRY }, returns: "number" },
  everAtWar: { args: { a: COUNTRY, b: COUNTRY }, returns: "bool" },
  warsWon: { args: { country: COUNTRY }, returns: "number" },
  warsLost: { args: { country: COUNTRY }, returns: "number" },
  // Forces, structures, spies, projects, groups.
  unitCount: { args: { country: COUNTRY, unitType: arg("text", { pick: "unitType" }) }, returns: "number" },
  structureCount: { args: { country: COUNTRY, family: arg("text", { pick: "structureFamily" }) }, returns: "number" },
  spyCount: { args: { country: COUNTRY, status: arg("text", { pick: "spyStatus" }) }, returns: "number" },
  projectCount: { args: { country: COUNTRY, status: arg("text", { pick: "projectStatus" }) }, returns: "number" },
  groupExists: { args: { group: arg("text", { pick: "group" }) }, returns: "bool" },
  isGroup: { args: { country: COUNTRY }, returns: "bool" },
  groupCount: { args: {}, returns: "number" },
  groupRegions: { args: { group: arg("text", { pick: "group" }) }, returns: "number" },
  // Achievements (this device's).
  achievementsUnlocked: { args: {}, returns: "number" },
  achievementUnlocked: { args: { achievement: arg("text", { pick: "achievement" }) }, returns: "bool" },
});

// The statements. `lists` are the statement lists a statement holds.
export const STATEMENT_OPS = Object.freeze({
  unlock: { args: {}, lists: [] },
  setProgress: { args: { value: NUM }, lists: [] },
  addProgress: { args: { value: NUM }, lists: [] },
  setVar: { args: { value: ANY }, lists: [], named: "variable" },
  changeVar: { args: { by: NUM }, lists: [], named: "variable" },
  addToSet: { args: { item: TXT }, lists: [], named: "variable" },
  clearSet: { args: {}, lists: [], named: "variable" },
  toast: { args: {}, lists: [], message: true },
  if: { args: { cond: BOOL }, lists: ["then", "else"] },
  repeat: { args: { times: NUM }, lists: ["do"] },
  // Waits: the script stops here and carries on in a later turn.
  waitUntil: { args: { cond: BOOL }, lists: [] },
  // Until `cond` has been true for `days` in a row; a false reading starts the count again.
  waitHeld: { args: { cond: BOOL, days: NUM }, lists: [] },
  waitDays: { args: { days: NUM }, lists: [] },
  // Until `trigger` fires (and `filter` holds); with `within` days, the `timeout`
  // statements run instead if the days pass first, and the script ends.
  waitFor: { args: { within: arg("number", { optional: true }) }, lists: ["timeout"], trigger: true },
  // `cond` must stay true for `days`; if it is ever false, `broken` runs and the script ends.
  hold: { args: { cond: BOOL, days: NUM }, lists: ["broken"] },
  stop: { args: {}, lists: [] },
});

export const VALUE_OP_NAMES = Object.freeze(Object.keys(VALUE_OPS));
export const STATEMENT_OP_NAMES = Object.freeze(Object.keys(STATEMENT_OPS));
// The statements after which a script is waiting.
export const WAIT_OPS = Object.freeze(new Set(["waitUntil", "waitHeld", "waitDays", "waitFor", "hold"]));

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// A variable's name: any letters of any script, digits, spaces, "_" and "-", at most 40.
const VARIABLE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u;
export const isVariableName = (value) => typeof value === "string" && VARIABLE_NAME.test(value) && value === value.trim();

// A game date as the game writes them: YYYY-MM-DD, a minus sign before a year BC.
const DATE = /^-?\d{4,6}-\d{2}-\d{2}$/;
export const isDateText = (value) => typeof value === "string" && DATE.test(value);

// What one check found wrong: where (a path of keys and indexes) and a code the
// Workshop puts into words (ScenarioAchievementsPanel.jsx PROBLEM_TEXT).
const problem = (path, code, detail = "") => ({ path: [...path], code, ...(detail ? { detail: String(detail).slice(0, 80) } : {}) });

// Whether a value's type fits a slot's.
const fits = (want, got) => want === "any" || got === "any" || want === got;

// Checks a program and gives it back as the engine runs it: unknown keys left
// out, defaults filled in. Never throws.
//   → { ok, program, problems: [{ path, code, detail? }] }
// A program with any problem is `ok: false` and its `program` is null: the
// engine runs none of it.
export const validateProgram = (raw, { limits = LIMITS } = {}) => {
  const problems = [];
  let nodes = 0;
  if (!isRecord(raw)) return { ok: false, program: null, problems: [problem([], "not-a-program")] };
  if (raw.format !== undefined && raw.format !== PROGRAM_FORMAT) problems.push(problem(["format"], "wrong-format"));
  const version = raw.version === undefined ? PROGRAM_VERSION : Number(raw.version);
  if (!Number.isInteger(version) || version < 1) problems.push(problem(["version"], "bad-version"));
  else if (version > PROGRAM_VERSION) problems.push(problem(["version"], "newer-version", version));

  // Variables first: the statements are checked against them.
  const variables = [];
  const byName = new Map();
  const rawVariables = raw.variables === undefined ? [] : raw.variables;
  if (!Array.isArray(rawVariables)) problems.push(problem(["variables"], "not-a-list"));
  else {
    if (rawVariables.length > limits.variables) problems.push(problem(["variables"], "too-many-variables", rawVariables.length));
    rawVariables.slice(0, limits.variables).forEach((entry, index) => {
      const path = ["variables", index];
      if (!isRecord(entry)) return void problems.push(problem(path, "bad-variable"));
      const name = typeof entry.name === "string" ? entry.name.trim() : "";
      if (!isVariableName(name)) return void problems.push(problem([...path, "name"], "bad-variable-name", name));
      if (byName.has(name.toLowerCase())) return void problems.push(problem([...path, "name"], "duplicate-variable", name));
      const scope = entry.scope === undefined ? "game" : entry.scope;
      if (!VARIABLE_SCOPES.includes(scope)) return void problems.push(problem([...path, "scope"], "bad-scope", scope));
      const type = entry.type === undefined ? "number" : entry.type;
      if (!VARIABLE_TYPES.includes(type)) return void problems.push(problem([...path, "type"], "bad-variable-type", type));
      let initial = entry.initial;
      if (type === "number") initial = initial === undefined ? 0 : Number(initial);
      if (type === "text") initial = initial === undefined ? "" : initial;
      if (type === "bool") initial = initial === undefined ? false : initial;
      if (type === "set") initial = [];
      if ((type === "number" && !Number.isFinite(initial))
        || (type === "text" && (typeof initial !== "string" || initial.length > limits.text))
        || (type === "bool" && typeof initial !== "boolean")) {
        return void problems.push(problem([...path, "initial"], "bad-initial", name));
      }
      const variable = { name, scope, type, initial };
      byName.set(name.toLowerCase(), variable);
      variables.push(variable);
    });
  }
  const variableOf = (name) => (typeof name === "string" ? byName.get(name.trim().toLowerCase()) : undefined);
  const variableType = (variable) => (variable.type === "set" ? "list" : variable.type);

  // The fields every trigger of a script can give: a field must be one of them.
  const checkValue = (node, path, depth, scriptFields, want = "any") => {
    nodes += 1;
    if (nodes > limits.nodes) return { node: null, type: "any", over: true };
    if (depth > limits.depth) {
      problems.push(problem(path, "too-deep"));
      return { node: null, type: "any" };
    }
    if (!isRecord(node) || typeof node.op !== "string" || !has(VALUE_OPS, node.op)) {
      problems.push(problem(path, isRecord(node) ? "unknown-value" : "missing-value", isRecord(node) ? node.op : ""));
      return { node: null, type: "any" };
    }
    const spec = VALUE_OPS[node.op];
    const out = { op: node.op };
    let type = spec.returns;
    if (spec.literal === "number") {
      const value = Number(node.value);
      if (node.value === null || node.value === "" || !Number.isFinite(value)) problems.push(problem(path, "bad-number"));
      out.value = Number.isFinite(value) ? value : 0;
    } else if (spec.literal === "text") {
      if (typeof node.value !== "string" || node.value.length > limits.text) problems.push(problem(path, "bad-text"));
      out.value = typeof node.value === "string" ? node.value.slice(0, limits.text) : "";
    } else if (spec.literal === "bool") {
      if (typeof node.value !== "boolean") problems.push(problem(path, "bad-bool"));
      out.value = node.value === true;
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

  const checkTrigger = (raw, path) => {
    if (!isRecord(raw)) {
      problems.push(problem(path, "missing-trigger"));
      return null;
    }
    const trigger = typeof raw.trigger === "string" ? raw.trigger : "";
    if (!isTriggerId(trigger)) {
      problems.push(problem([...path, "trigger"], "unknown-trigger", trigger));
      return null;
    }
    const out = { trigger };
    if (TRIGGERS[trigger].date) {
      if (!isDateText(raw.date)) problems.push(problem([...path, "date"], "bad-date", raw.date));
      out.date = isDateText(raw.date) ? raw.date : "";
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
    if (nodes > limits.nodes) return null;
    if (depth > limits.depth) {
      problems.push(problem(path, "too-deep"));
      return null;
    }
    if (!isRecord(node) || typeof node.op !== "string" || !has(STATEMENT_OPS, node.op)) {
      problems.push(problem(path, isRecord(node) ? "unknown-statement" : "missing-statement", isRecord(node) ? node.op : ""));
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
    if (spec.message) {
      const text = typeof node.text === "string" ? node.text.trim() : "";
      if (!text || text.length > limits.toast) problems.push(problem([...path, "text"], "bad-toast"));
      out.text = text.slice(0, limits.toast);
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

  const scripts = [];
  const rawScripts = raw.scripts;
  if (!Array.isArray(rawScripts) || rawScripts.length === 0) problems.push(problem(["scripts"], "no-scripts"));
  else {
    if (rawScripts.length > limits.scripts) problems.push(problem(["scripts"], "too-many-scripts", rawScripts.length));
    rawScripts.slice(0, limits.scripts).forEach((script, index) => {
      const path = ["scripts", index];
      if (!isRecord(script)) return void problems.push(problem(path, "bad-script"));
      const when = checkTrigger(script.when, [...path, "when"]);
      // Every field the script's triggers can give: its own, and those it waits for.
      const scriptFields = new Map();
      for (const trigger of [when?.trigger, ...collectWaitTriggers(script.do)]) {
        if (!trigger || !isTriggerId(trigger)) continue;
        for (const [name] of Object.entries(TRIGGERS[trigger].fields)) {
          if (!scriptFields.has(name)) scriptFields.set(name, fieldType(trigger, name));
        }
      }
      const out = { when: when ?? { trigger: "" }, do: [] };
      if (when && isRecord(script.when) && script.when.filter !== undefined && script.when.filter !== null) {
        const filter = checkValue(script.when.filter, [...path, "when", "filter"], 1, scriptFields, "bool");
        if (filter.node) out.when.filter = filter.node;
      }
      out.do = checkList(script.do, [...path, "do"], 1, scriptFields);
      scripts.push(out);
    });
  }
  if (nodes > limits.nodes) problems.push(problem([], "too-many-nodes", nodes));

  const ok = problems.length === 0;
  return {
    ok,
    program: ok ? { format: PROGRAM_FORMAT, version: PROGRAM_VERSION, variables, scripts } : null,
    problems,
    nodes,
  };
};

// The triggers a statement list waits for, anywhere inside it.
const collectWaitTriggers = (list, out = []) => {
  if (!Array.isArray(list)) return out;
  for (const node of list) {
    if (!isRecord(node)) continue;
    if (node.op === "waitFor" && typeof node.trigger === "string") out.push(node.trigger);
    const spec = STATEMENT_OPS[node.op];
    for (const listName of spec?.lists ?? []) collectWaitTriggers(node[listName], out);
  }
  return out;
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
// waiting in. Another program (a scenario's author changed it) starts afresh.
export const programHash = (program) => {
  const text = JSON.stringify(program ?? null);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
};

// Every trigger a checked program listens for: its scripts' and the ones it waits for.
export const programTriggers = (program) => {
  const out = new Set();
  for (const script of program?.scripts ?? []) {
    if (script?.when?.trigger) out.add(script.when.trigger);
    for (const trigger of collectWaitTriggers(script?.do)) out.add(trigger);
  }
  return out;
};

export { TRIGGER_IDS };
