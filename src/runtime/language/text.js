/*! Open Historia — the game's one safe language, written as text © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Every program can be edited as blocks OR as typed text, and the player can
// switch at any time with nothing lost" (the owner, 2026-12-03). The text form
// is a small scripting language with a JavaScript feel. It is only another way
// of writing the same program (language/check.js): parseProgramText reads text
// into a program, printProgramText writes a program as text, and
//
//     parse(print(program)) is program                  (for every program)
//     print(parse(text)) keeps every comment of text
//
// so the blocks, the text and the saved program never disagree. Nothing here
// runs anything: text becomes JSON, which the engine reads.
//
// A taste:
//
//     // Count the wars the player wins; a hundred wins and it unlocks.
//     var wins = 0
//
//     when war ended (war) if war.result == "won" {
//       wins += 1
//       progress += 1
//       if wins >= 100 {
//         unlock()
//       }
//     }
//
//     when date reached "1914-06-28" {
//       happen()
//       startWar("Austria-Hungary", "Serbia", "The Great War")
//       ask("Will Russia mobilise?", "Mobilise", "Stand aside")
//       if answer() == "Mobilise" {
//         startWar("Russia", "Austria-Hungary")
//       }
//     }
//
// The grammar:
//   program    (comment | declaration | script)*
//   declaration  ["profile"] "var" name "=" (number | "-" number | string | true | false | "[]")
//   script     "when" trigger-words [date] ["(" name ")"] ["if" expr] block
//   block      "{" (comment | statement)* "}"
//   statement  "if" expr block ["else" (block | if-statement)]
//            | "repeat" expr block
//            | "wait" "until" expr ["for" expr "days"]
//            | "wait" expr "days"
//            | "wait" "for" trigger-words [date] ["(" name ")"] ["if" expr]
//                    ["within" expr "days"] ["otherwise" block]
//            | "hold" expr "for" expr "days" ["otherwise" block]
//            | "stop"
//            | "progress" ("=" | "+=" | "-=") expr
//            | name ("=" | "+=" | "-=") expr
//            | name "." ("add" "(" expr ")" | "clear" "(" ")")
//            | action "(" arguments ")"                (unlock(), toast("…"), changeStat(…) …)
//   expr       or-expressions of and, not, comparisons (== != < <= > >= is, is not, in),
//              + - * /, unary minus, and the atoms: numbers, "strings", true,
//              false, player, progress, none (an empty slot), (expr),
//              details.field (a trigger's details, by the name its "(…)" gave
//              them, or `trigger`), name.has(x), name.size, value(arguments),
//              and variables by name (`back quotes` around a name with spaces).
//
// Pure, and loads in plain Node.

import { ALL_TRIGGERS, KIND_FORMATS, STATEMENT_OPS, VALUE_OPS, isProgramKind } from "./vocabulary.js";
import { isBindingName } from "./check.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// Words with a meaning of their own: a variable or a name with one of these is
// written in `back quotes`.
export const RESERVED_WORDS = Object.freeze([
  "when", "if", "else", "repeat", "wait", "until", "for", "days", "within", "otherwise", "hold", "stop",
  "var", "profile", "and", "or", "not", "in", "is", "true", "false", "player", "progress", "none", "trigger", "define",
]);
const RESERVED = new Set(RESERVED_WORDS);

// Values and statements written with signs or words of their own, not called by name.
const SYNTAX_VALUES = new Set(["num", "text", "bool", "player", "field", "var", "progress", "setHas", "setSize", "contains",
  "+", "-", "*", "/", "=", "!=", "<", "<=", ">", ">=", "and", "or", "not", "param"]);
const SYNTAX_STATEMENTS = new Set(["if", "repeat", "waitUntil", "waitHeld", "waitDays", "waitFor", "hold", "stop",
  "setVar", "changeVar", "addToSet", "clearSet", "setProgress", "addProgress", "note",
  // A stage's: "forever { }", "repeat until cond { }", "wait 2 seconds".
  "forever", "repeatUntil", "waitSeconds", "runBlock"]);
// The names a script calls: values ("regionCount(player)") and actions ("unlock()").
export const CALLABLE_VALUES = Object.freeze(Object.keys(VALUE_OPS).filter((op) => !SYNTAX_VALUES.has(op)));
export const CALLABLE_STATEMENTS = Object.freeze(Object.keys(STATEMENT_OPS).filter((op) => !SYNTAX_STATEMENTS.has(op)));
const CALLABLE_VALUE_SET = new Set(CALLABLE_VALUES);
const CALLABLE_STATEMENT_SET = new Set(CALLABLE_STATEMENTS);

// A trigger as the text writes it: its words ("war started").
export const triggerWords = (trigger) => String(trigger).replace(/_/g, " ");

// --- Errors ------------------------------------------------------------------------

// What a parse error says, in words a player reads ({{slots}} filled in; the
// editors translate them through the language packs).
export const PARSE_ERROR_TEXT = Object.freeze({
  "unexpected-character": "This character means nothing here: {{found}}",
  "unclosed-string": "This text is missing its closing quote mark.",
  "unclosed-name": "This name is missing its closing back quote.",
  "bad-string": "This text could not be read.",
  expected: "Expected {{expected}} here, but found {{found}}.",
  "expected-statement": "Expected a step of the script here (such as an if, a wait, or an action), but found {{found}}.",
  "expected-value": "Expected a value here (a number, a \"text\", a name or a question about the world), but found {{found}}.",
  "expected-top": "Expected a script (when …) or a variable (var …) here, but found {{found}}.",
  "unknown-trigger": "There is no trigger called \"{{name}}\".{{hint}}",
  "unknown-function": "There is no value or action called {{name}}.{{hint}}",
  "not-an-action": "{{name}} is a value: it can be read, not done. Use it inside an if, or keep it in a variable.",
  "not-a-value": "{{name}} is something a script does, not a value.",
  "too-many-arguments": "{{name}} takes at most {{most}} values.",
  "missing-argument": "{{name}} needs a value for {{argument}}.",
  "literal-message": "The message of {{name}} must be written as a \"text\" in quotes.",
  "bad-declaration": "A variable starts as a number, a \"text\", true, false, or [] (a list of names).",
  "bad-binding": "A trigger's details are named with one plain word, such as (war).",
  "bad-block-name": "A block of your own needs a name of one plain word that the language does not already use.",
  "unknown-method": "A list variable can do .has(…), .size, .add(…) and .clear(); {{name}} is none of them.",
  "unknown-details": "{{name}} is not a name given to a trigger's details. Name them after the trigger, as in: when war started ({{name}}), or write trigger.{{field}}.",
  "date-expected": "This trigger needs a date in quotes, such as \"1914-06-28\".",
  "too-deep": "This is nested too deeply.",
  "too-long": "This program is too long to read.",
  "none-not-allowed": "\"none\" can only stand for a value left empty.",
  // A suggestion after an unknown name (the editors add it to the message, translated).
  suggestion: "Did you mean {{name}}?",
});

export class ProgramParseError extends Error {
  constructor(code, params, token) {
    super(fillParseError(code, params));
    this.name = "ProgramParseError";
    this.code = code;
    this.params = params ?? {};
    this.suggestion = params?.suggestion ?? "";
    this.from = token?.from ?? 0;
    this.to = token?.to ?? this.from;
    this.line = token?.line ?? 1;
    this.col = token?.col ?? 1;
  }
}

export const fillParseError = (code, params = {}) => String(PARSE_ERROR_TEXT[code] ?? PARSE_ERROR_TEXT.expected)
  .replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (_whole, slot) => String(params?.[slot] ?? ""));

// A parse error in the player's words: `translate(template, params)` is the
// game's (runtime/translator.js uiString), the suggestion its own sentence.
export const parseErrorWords = (error, translate = (text, params) => fillParseErrorText(text, params)) => {
  if (!error) return "";
  const { hint: _hint, suggestion: _suggestion, ...params } = error.params ?? {};
  const base = translate(PARSE_ERROR_TEXT[error.code] ?? PARSE_ERROR_TEXT.expected, { ...params, hint: "" });
  return error.suggestion ? `${base} ${translate(PARSE_ERROR_TEXT.suggestion, { name: error.suggestion })}` : base;
};
const fillParseErrorText = (text, params = {}) => String(text).replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (_whole, slot) => String(params?.[slot] ?? ""));

// The closest of `names` to `name`, for "did you mean …".
const editDistance = (a, b) => {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const kept = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (left[i - 1] === right[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[right.length];
};
export const closestName = (name, names) => {
  let best = "";
  let bestScore = Infinity;
  for (const candidate of names) {
    const score = editDistance(name, candidate);
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best && bestScore <= Math.max(2, Math.ceil(name.length * 0.55)) ? best : "";
};

// --- Tokens ------------------------------------------------------------------------

const MAX_TEXT = 200000;
const MAX_DEPTH = 64;
const PUNCTUATION = ["+=", "-=", "==", "!=", "<=", ">=", "{", "}", "(", ")", ",", ".", "<", ">", "=", "+", "-", "*", "/", ";", "[", "]"];
const IDENT_START = /[\p{L}_]/u;
const IDENT_PART = /[\p{L}\p{N}_]/u;

// { type: "num" | "str" | "ident" | "quoted" | "op" | "comment" | "end", value, from, to, line, col, sameLine? }
export const tokenize = (text) => {
  const source = String(text ?? "");
  if (source.length > MAX_TEXT) throw new ProgramParseError("too-long", {}, { from: 0, to: 0, line: 1, col: 1 });
  const tokens = [];
  let index = 0;
  let line = 1;
  let lineStart = 0;
  let lastLine = 0;
  const at = (from) => ({ from, line, col: from - lineStart + 1 });
  const push = (token) => {
    tokens.push(token);
    if (token.type !== "comment") lastLine = token.line;
  };
  while (index < source.length) {
    const char = source[index];
    if (char === "\n") {
      index += 1;
      line += 1;
      lineStart = index;
      continue;
    }
    if (char === " " || char === "\t" || char === "\r" || char === "﻿") {
      index += 1;
      continue;
    }
    const start = at(index);
    if (char === "/" && source[index + 1] === "/") {
      let end = source.indexOf("\n", index);
      if (end < 0) end = source.length;
      let body = source.slice(index + 2, end).replace(/\r$/, "");
      if (body.startsWith(" ")) body = body.slice(1);
      push({ type: "comment", value: body.replace(/\s+$/u, ""), ...start, to: end, sameLine: lastLine === line });
      index = end;
      continue;
    }
    if (/[0-9]/.test(char)) {
      const match = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(index, index + 64));
      push({ type: "num", value: Number(match[0]), raw: match[0], ...start, to: index + match[0].length });
      index += match[0].length;
      continue;
    }
    if (char === "\"" || char === "'") {
      let end = index + 1;
      let escaped = false;
      while (end < source.length) {
        const next = source[end];
        if (next === "\n") break;
        if (escaped) escaped = false;
        else if (next === "\\") escaped = true;
        else if (next === char) break;
        end += 1;
      }
      if (end >= source.length || source[end] !== char) throw new ProgramParseError("unclosed-string", {}, { ...start, to: end });
      const inner = source.slice(index + 1, end);
      let value;
      try {
        value = JSON.parse(`"${char === "'" ? inner.replace(/\\'/g, "'").replace(/"/g, "\\\"") : inner}"`);
      } catch {
        throw new ProgramParseError("bad-string", {}, { ...start, to: end + 1 });
      }
      push({ type: "str", value, ...start, to: end + 1 });
      index = end + 1;
      continue;
    }
    if (char === "`") {
      const end = source.indexOf("`", index + 1);
      const newline = source.indexOf("\n", index + 1);
      if (end < 0 || (newline >= 0 && newline < end)) throw new ProgramParseError("unclosed-name", {}, { ...start, to: index + 1 });
      push({ type: "quoted", value: source.slice(index + 1, end), ...start, to: end + 1 });
      index = end + 1;
      continue;
    }
    if (IDENT_START.test(char)) {
      let end = index + 1;
      while (end < source.length && IDENT_PART.test(source[end])) end += 1;
      push({ type: "ident", value: source.slice(index, end), ...start, to: end });
      index = end;
      continue;
    }
    const sign = PUNCTUATION.find((entry) => source.startsWith(entry, index));
    if (sign) {
      push({ type: "op", value: sign, ...start, to: index + sign.length });
      index += sign.length;
      continue;
    }
    throw new ProgramParseError("unexpected-character", { found: char }, { ...start, to: index + 1 });
  }
  tokens.push({ type: "end", value: "", from: source.length, to: source.length, line, col: source.length - lineStart + 1 });
  return tokens;
};

const describe = (token) => {
  if (!token || token.type === "end") return "the end of the text";
  if (token.type === "str") return JSON.stringify(token.value).slice(0, 40);
  if (token.type === "comment") return "a comment";
  if (token.type === "quoted") return `\`${token.value}\``;
  return `"${String(token.raw ?? token.value).slice(0, 40)}"`;
};

// --- Parsing -----------------------------------------------------------------------

// Values that stand alone (an empty slot written "none" leaves its key out).
const NONE = Symbol("none");

// Reads text into a program of `kind`.
//   → { ok: true, program, ranges } | { ok: false, error: { code, params, message, from, to, line, col } }
// `ranges` (a WeakMap: node → { from, to }) says where each node was written,
// so the checker's problems can be shown at their place (locateProblem).
export const parseProgramText = (text, { kind = "achievement" } = {}) => {
  const ranges = new WeakMap();
  try {
    const tokens = tokenize(text);
    const parser = createParser(tokens, ranges);
    const body = parser.program();
    const program = {
      format: KIND_FORMATS[isProgramKind(kind) ? kind : "achievement"],
      version: 1,
      ...(body.note ? { note: body.note } : {}),
      variables: body.variables,
      scripts: body.scripts,
      ...(body.blocks.length ? { blocks: body.blocks } : {}),
    };
    ranges.set(program, { from: 0, to: String(text ?? "").length });
    return { ok: true, program, ranges };
  } catch (error) {
    if (!(error instanceof ProgramParseError)) throw error;
    return {
      ok: false,
      error: { code: error.code, params: error.params, message: error.message, suggestion: error.suggestion, from: error.from, to: error.to, line: error.line, col: error.col },
    };
  }
};

const createParser = (tokens, ranges) => {
  let index = 0;
  let depth = 0;
  // Comments met inside a statement (between its words): kept, as comments after it.
  let stray = [];
  // The names a script gave its triggers' details.
  let bindings = new Set();
  // The blocks of the author's own in this text, and the inputs of the one being read.
  const ownBlocks = new Set();
  let inputs = new Set();

  const skip = () => {
    while (tokens[index]?.type === "comment") {
      stray.push(tokens[index]);
      index += 1;
    }
  };
  const peek = (ahead = 0) => {
    skip();
    let at = index;
    let left = ahead;
    while (left > 0) {
      at += 1;
      while (tokens[at]?.type === "comment") at += 1;
      left -= 1;
    }
    return tokens[at] ?? tokens[tokens.length - 1];
  };
  const next = () => {
    const token = peek();
    if (token.type !== "end") index += 1;
    return token;
  };
  const isWord = (token, word) => token?.type === "ident" && token.value === word;
  const isSign = (token, sign) => token?.type === "op" && token.value === sign;
  const fail = (code, params, token = peek()) => {
    throw new ProgramParseError(code, params, token);
  };
  const expectSign = (sign) => {
    const token = peek();
    if (!isSign(token, sign)) fail("expected", { expected: `"${sign}"`, found: describe(token) });
    return next();
  };
  const expectWord = (word) => {
    const token = peek();
    if (!isWord(token, word)) fail("expected", { expected: `"${word}"`, found: describe(token) });
    return next();
  };
  const mark = (node, from, to) => {
    if (node && typeof node === "object") ranges.set(node, { from: from.from, to: to.to });
    return node;
  };
  const lastToken = () => {
    for (let at = index - 1; at >= 0; at -= 1) if (tokens[at].type !== "comment") return tokens[at];
    return tokens[0];
  };
  const nest = (work) => {
    depth += 1;
    if (depth > MAX_DEPTH) fail("too-deep", {});
    try {
      return work();
    } finally {
      depth -= 1;
    }
  };
  const takeStray = () => {
    const out = stray;
    stray = [];
    return out;
  };
  const noteOf = (token) => mark({ op: "note", text: token.value }, token, token);

  // A name: a plain word, or one in `back quotes`.
  const nameToken = (token) => token?.type === "quoted" || (token?.type === "ident" && !RESERVED.has(token.value));

  // --- Values ---

  const expression = () => nest(orExpression);
  const binary = (op, a, b, from) => {
    const node = { op };
    if (a !== NONE) node.a = a;
    if (b !== NONE) node.b = b;
    return mark(node, from, lastToken());
  };
  const orExpression = () => {
    const from = peek();
    let left = andExpression();
    while (isWord(peek(), "or")) {
      next();
      left = binary("or", left, andExpression(), from);
    }
    return left;
  };
  const andExpression = () => {
    const from = peek();
    let left = notExpression();
    while (isWord(peek(), "and")) {
      next();
      left = binary("and", left, notExpression(), from);
    }
    return left;
  };
  const notExpression = () => {
    if (isWord(peek(), "not")) {
      const from = next();
      const inner = nest(notExpression);
      return mark(inner === NONE ? { op: "not" } : { op: "not", a: inner }, from, lastToken());
    }
    return comparison();
  };
  const COMPARE = { "==": "=", "!=": "!=", "<": "<", "<=": "<=", ">": ">", ">=": ">=" };
  const comparison = () => {
    const from = peek();
    const left = additive();
    const token = peek();
    if (token.type === "op" && has(COMPARE, token.value)) {
      next();
      return binary(COMPARE[token.value], left, additive(), from);
    }
    if (isWord(token, "is")) {
      next();
      const negated = isWord(peek(), "not") ? (next(), true) : false;
      return binary(negated ? "!=" : "=", left, additive(), from);
    }
    if (isWord(token, "in")) {
      next();
      const list = additive();
      const node = { op: "contains" };
      if (list !== NONE) node.list = list;
      if (left !== NONE) node.item = left;
      return mark(node, from, lastToken());
    }
    return left;
  };
  const additive = () => {
    const from = peek();
    let left = multiplicative();
    for (;;) {
      const token = peek();
      if (!isSign(token, "+") && !isSign(token, "-")) return left;
      next();
      left = binary(token.value, left, multiplicative(), from);
    }
  };
  const multiplicative = () => {
    const from = peek();
    let left = unary();
    for (;;) {
      const token = peek();
      if (!isSign(token, "*") && !isSign(token, "/")) return left;
      next();
      left = binary(token.value, left, unary(), from);
    }
  };
  const unary = () => {
    const token = peek();
    if (isSign(token, "-")) {
      next();
      const after = peek();
      // A number written with its sign is that number.
      if (after.type === "num") {
        next();
        return mark({ op: "num", value: -after.value }, token, after);
      }
      const inner = nest(unary);
      return binary("-", { op: "num", value: 0 }, inner, token);
    }
    return atom();
  };

  // A call's arguments, by the order the language lists them.
  const callArguments = (op, spec, nameTokenAt) => {
    const names = Object.keys(spec.args);
    expectSign("(");
    const values = [];
    if (!isSign(peek(), ")")) {
      for (;;) {
        if (values.length >= names.length) fail("too-many-arguments", { name: op, most: names.length });
        values.push(expression());
        if (!isSign(peek(), ",")) break;
        next();
      }
    }
    expectSign(")");
    const node = { op };
    names.forEach((name, at) => {
      const value = values[at];
      if (value !== undefined && value !== NONE) node[name] = value;
    });
    return mark(node, nameTokenAt, lastToken());
  };

  const atom = () => {
    const token = peek();
    if (token.type === "num") {
      next();
      return mark({ op: "num", value: token.value }, token, token);
    }
    if (token.type === "str") {
      next();
      return mark({ op: "text", value: token.value }, token, token);
    }
    if (isSign(token, "(")) {
      next();
      const inner = expression();
      expectSign(")");
      return inner;
    }
    if (token.type === "ident" && RESERVED.has(token.value)) {
      if (token.value === "true" || token.value === "false") {
        next();
        return mark({ op: "bool", value: token.value === "true" }, token, token);
      }
      if (token.value === "player") {
        next();
        return mark({ op: "player" }, token, token);
      }
      if (token.value === "progress") {
        next();
        return mark({ op: "progress" }, token, token);
      }
      if (token.value === "none") {
        next();
        return NONE;
      }
      if (token.value === "trigger") return fieldAccess(token);
      fail("expected-value", { found: describe(token) });
    }
    if (nameToken(token)) {
      const after = peek(1);
      // A value of the world, called by its name.
      if (token.type === "ident" && isSign(after, "(")) {
        next();
        if (CALLABLE_VALUE_SET.has(token.value)) return callArguments(token.value, VALUE_OPS[token.value], token);
        if (CALLABLE_STATEMENT_SET.has(token.value)) fail("not-a-value", { name: token.value }, token);
        const hint = closestName(token.value, CALLABLE_VALUES);
        // i18n-ignore: the English message is the AI's; the editors say it in the player's words.
        fail("unknown-function", { name: token.value, hint: hint ? ` Did you mean ${hint}?` : "", suggestion: hint }, token);
      }
      // An input of the block of the author's own being written.
      if (token.type === "ident" && inputs.has(token.value) && !isSign(after, ".")) {
        next();
        return mark({ op: "param", name: token.value }, token, token);
      }
      if (token.type === "ident" && bindings.has(token.value) && isSign(after, ".")) return fieldAccess(token);
      if (isSign(after, ".")) {
        // A list variable: .has(…) or .size.
        next();
        next();
        const method = next();
        if (isWord(method, "has")) {
          expectSign("(");
          const item = expression();
          expectSign(")");
          return mark(item === NONE ? { op: "setHas", name: token.value } : { op: "setHas", name: token.value, item }, token, lastToken());
        }
        if (isWord(method, "size")) return mark({ op: "setSize", name: token.value }, token, method);
        if (token.type === "ident" && method.type === "ident") fail("unknown-details", { name: token.value, field: method.value }, token);
        fail("unknown-method", { name: describe(method) }, method);
      }
      next();
      return mark({ op: "var", name: token.value }, token, token);
    }
    fail("expected-value", { found: describe(token) });
    return NONE;
  };
  // details.field: what the trigger that moved the script carries.
  const fieldAccess = (token) => {
    next();
    expectSign(".");
    const field = next();
    if (field.type !== "ident") fail("expected", { expected: "the name of a detail of the trigger", found: describe(field) }, field);
    return mark({ op: "field", name: field.value }, token, field);
  };

  // --- Statements ---

  const block = () => {
    expectSign("{");
    const out = [];
    for (;;) {
      // Comments here are steps of their own (they do nothing).
      while (tokens[index]?.type === "comment") {
        out.push(noteOf(tokens[index]));
        index += 1;
      }
      const token = peek();
      if (isSign(token, "}")) break;
      if (token.type === "end") fail("expected", { expected: "\"}\"", found: describe(token) });
      if (isSign(token, ";")) {
        next();
        continue;
      }
      out.push(nest(statement));
      for (const comment of takeStray()) out.push(noteOf(comment));
    }
    expectSign("}");
    return out;
  };

  const daysWord = () => expectWord("days");

  // The trigger of a "when" or a "wait for": its words, then its date, details' name and filter.
  const triggerHeader = () => {
    const first = peek();
    const words = [];
    while (peek().type === "ident" && !(words.length && (isWord(peek(), "if") || isWord(peek(), "within") || isWord(peek(), "otherwise")))) {
      words.push(next().value);
      if (has(ALL_TRIGGERS, words.join("_")) && !has(ALL_TRIGGERS, [...words, peek().value].join("_"))) break;
    }
    const name = words.join("_");
    if (!words.length) fail("expected", { expected: "a trigger (such as war started)", found: describe(first) }, first);
    if (!has(ALL_TRIGGERS, name)) {
      const hint = closestName(name, Object.keys(ALL_TRIGGERS));
      // i18n-ignore: the English message is the AI's; the editors say it in the player's words.
      fail("unknown-trigger", { name: words.join(" "), hint: hint ? ` Did you mean ${triggerWords(hint)}?` : "", suggestion: hint ? triggerWords(hint) : "" }, { ...first, to: lastToken().to });
    }
    const out = { trigger: name };
    if (ALL_TRIGGERS[name].date) {
      const date = peek();
      if (date.type !== "str") fail("date-expected", {}, date);
      next();
      out.date = date.value;
    }
    if (isSign(peek(), "(") && peek(1).type !== "end") {
      next();
      const binding = next();
      if (binding.type !== "ident" || RESERVED.has(binding.value) || !isBindingName(binding.value)) fail("bad-binding", {}, binding);
      expectSign(")");
      out.as = binding.value;
      bindings.add(binding.value);
    }
    return out;
  };

  const assignment = (target, nameAt) => {
    const sign = next();
    const value = expression();
    const isVar = target !== "progress";
    let node;
    if (sign.value === "=") node = isVar ? { op: "setVar", name: target } : { op: "setProgress" };
    else node = isVar ? { op: "changeVar", name: target } : { op: "addProgress" };
    const key = isVar && sign.value !== "=" ? "by" : "value";
    if (value !== NONE) {
      if (sign.value === "-=") {
        node[key] = value.op === "num" ? { op: "num", value: -value.value } : { op: "-", a: { op: "num", value: 0 }, b: value };
      } else node[key] = value;
    }
    return mark(node, nameAt, lastToken());
  };

  const statement = () => {
    const token = peek();
    if (isWord(token, "if")) return ifStatement();
    if (isWord(token, "forever") && isSign(peek(1), "{")) {
      next();
      return mark({ op: "forever", do: block() }, token, lastToken());
    }
    if (isWord(token, "repeat") && isWord(peek(1), "until")) {
      next();
      next();
      const cond = expression();
      const body = block();
      return mark({ op: "repeatUntil", ...(cond !== NONE ? { cond } : {}), do: body }, token, lastToken());
    }
    if (isWord(token, "repeat")) {
      next();
      const times = expression();
      const body = block();
      return mark({ op: "repeat", ...(times !== NONE ? { times } : {}), do: body }, token, lastToken());
    }
    if (isWord(token, "stop")) {
      next();
      return mark({ op: "stop" }, token, token);
    }
    if (isWord(token, "wait")) return waitStatement();
    if (isWord(token, "hold")) {
      next();
      const cond = expression();
      expectWord("for");
      const days = expression();
      daysWord();
      const node = { op: "hold" };
      if (cond !== NONE) node.cond = cond;
      if (days !== NONE) node.days = days;
      node.broken = isWord(peek(), "otherwise") ? (next(), block()) : [];
      return mark(node, token, lastToken());
    }
    if (isWord(token, "progress")) {
      next();
      const sign = peek();
      if (!(sign.type === "op" && ["=", "+=", "-="].includes(sign.value))) fail("expected", { expected: "\"=\" or \"+=\"", found: describe(sign) });
      return assignment("progress", token);
    }
    if (nameToken(token)) {
      const after = peek(1);
      if (token.type === "ident" && isSign(after, "(")) return callStatement(token);
      if (after.type === "op" && ["=", "+=", "-="].includes(after.value)) {
        next();
        return assignment(token.value, token);
      }
      if (isSign(after, ".")) {
        next();
        next();
        const method = next();
        if (isWord(method, "add")) {
          expectSign("(");
          const item = expression();
          expectSign(")");
          return mark(item === NONE ? { op: "addToSet", name: token.value } : { op: "addToSet", name: token.value, item }, token, lastToken());
        }
        if (isWord(method, "clear")) {
          expectSign("(");
          expectSign(")");
          return mark({ op: "clearSet", name: token.value }, token, lastToken());
        }
        fail("unknown-method", { name: describe(method) }, method);
      }
    }
    fail("expected-statement", { found: describe(token) });
    return null;
  };

  const callStatement = (token) => {
    next();
    const name = token.value;
    // A block of the author's own, run with its inputs.
    if (ownBlocks.has(name)) {
      const node = callArguments("runBlock", STATEMENT_OPS.runBlock, token);
      node.name = name;
      return node;
    }
    if (!CALLABLE_STATEMENT_SET.has(name)) {
      if (CALLABLE_VALUE_SET.has(name)) fail("not-an-action", { name }, token);
      const hint = closestName(name, CALLABLE_STATEMENTS);
      // i18n-ignore: the English message is the AI's; the editors say it in the player's words.
      fail("unknown-function", { name, hint: hint ? ` Did you mean ${hint}?` : "", suggestion: hint }, token);
    }
    const spec = STATEMENT_OPS[name];
    // A message whose words are written into the program as they are.
    if (spec.message) {
      expectSign("(");
      const text = peek();
      if (text.type !== "str") fail("literal-message", { name }, text);
      next();
      expectSign(")");
      return mark({ op: name, text: text.value }, token, lastToken());
    }
    return callArguments(name, spec, token);
  };

  const ifStatement = () => {
    const token = next();
    const cond = expression();
    const then = block();
    const node = { op: "if" };
    if (cond !== NONE) node.cond = cond;
    node.then = then;
    node.else = [];
    if (isWord(peek(), "else")) {
      next();
      if (isWord(peek(), "if")) {
        const inner = nest(ifStatement);
        node.else = [inner];
        for (const comment of takeStray()) node.else.push(noteOf(comment));
      } else node.else = block();
    }
    return mark(node, token, lastToken());
  };

  const waitStatement = () => {
    const token = next();
    if (isWord(peek(), "until")) {
      next();
      const cond = expression();
      if (isWord(peek(), "for")) {
        next();
        const days = expression();
        daysWord();
        const node = { op: "waitHeld" };
        if (cond !== NONE) node.cond = cond;
        if (days !== NONE) node.days = days;
        return mark(node, token, lastToken());
      }
      return mark(cond === NONE ? { op: "waitUntil" } : { op: "waitUntil", cond }, token, lastToken());
    }
    if (isWord(peek(), "for")) {
      next();
      const header = triggerHeader();
      const node = { op: "waitFor", trigger: header.trigger };
      if (has(header, "date")) node.date = header.date;
      if (header.as) node.as = header.as;
      if (isWord(peek(), "if")) {
        next();
        const filter = expression();
        if (filter !== NONE) node.filter = filter;
      }
      if (isWord(peek(), "within")) {
        next();
        const within = expression();
        daysWord();
        if (within !== NONE) node.within = within;
      }
      node.timeout = isWord(peek(), "otherwise") ? (next(), block()) : [];
      return mark(node, token, lastToken());
    }
    const days = expression();
    if (isWord(peek(), "seconds")) {
      next();
      return mark(days === NONE ? { op: "waitSeconds" } : { op: "waitSeconds", seconds: days }, token, lastToken());
    }
    daysWord();
    return mark(days === NONE ? { op: "waitDays" } : { op: "waitDays", days }, token, lastToken());
  };

  // --- The program ---

  const declaration = (notes) => {
    const first = peek();
    let scope = "game";
    if (isWord(first, "profile")) {
      next();
      scope = "profile";
    }
    expectWord("var");
    const nameAt = peek();
    if (!nameToken(nameAt)) fail("expected", { expected: "the variable's name", found: describe(nameAt) }, nameAt);
    next();
    expectSign("=");
    const valueAt = peek();
    let type;
    let initial;
    if (valueAt.type === "num") {
      next();
      type = "number";
      initial = valueAt.value;
    } else if (isSign(valueAt, "-") && peek(1).type === "num") {
      next();
      type = "number";
      initial = -next().value;
    } else if (valueAt.type === "str") {
      next();
      type = "text";
      initial = valueAt.value;
    } else if (isWord(valueAt, "true") || isWord(valueAt, "false")) {
      next();
      type = "bool";
      initial = valueAt.value === "true";
    } else if (isSign(valueAt, "[") && isSign(peek(1), "]")) {
      next();
      next();
      type = "set";
    } else fail("bad-declaration", {}, valueAt);
    const variable = { name: nameAt.value, scope, type, ...(type === "set" ? {} : { initial }) };
    // A comment on its own line after it is the next one's; one on its line is its own.
    const own = [...notes];
    while (tokens[index]?.type === "comment" && tokens[index].sameLine) {
      own.push(tokens[index].value);
      index += 1;
    }
    for (const comment of takeStray()) own.push(comment.value);
    if (own.length) variable.note = own.join("\n");
    return mark(variable, first, lastToken());
  };

  const script = (notes) => {
    const first = next();
    bindings = new Set();
    const when = triggerHeader();
    if (isWord(peek(), "if")) {
      next();
      const filter = expression();
      if (filter !== NONE) when.filter = filter;
    }
    // The filter reads the details by whatever name; the key order is the checker's.
    const ordered = { trigger: when.trigger, ...(has(when, "date") ? { date: when.date } : {}), ...(when.filter ? { filter: when.filter } : {}), ...(when.as ? { as: when.as } : {}) };
    mark(ordered, first, lastToken());
    const headerNotes = takeStray().map(noteOf);
    const body = block();
    const node = { when: ordered, do: [...headerNotes, ...body] };
    if (notes.length) node.note = notes.join("\n");
    return mark(node, first, lastToken());
  };

  // define name(input, input) { steps }: a block of the author's own.
  const definition = (notes) => {
    const first = next();
    const name = next();
    if (name.type !== "ident" || RESERVED.has(name.value) || CALLABLE_STATEMENT_SET.has(name.value) || CALLABLE_VALUE_SET.has(name.value)) fail("bad-block-name", {}, name);
    expectSign("(");
    const params = [];
    while (!isSign(peek(), ")")) {
      const param = next();
      if (param.type !== "ident" || RESERVED.has(param.value) || !isBindingName(param.value)) fail("bad-binding", {}, param);
      params.push(param.value);
      if (!isSign(peek(), ",")) break;
      next();
    }
    expectSign(")");
    inputs = new Set(params);
    const body = block();
    inputs = new Set();
    const node = { name: name.value, params, do: body };
    if (notes.length) node.note = notes.join("\n");
    return mark(node, first, lastToken());
  };

  return {
    program() {
      const variables = [];
      const scripts = [];
      const blocks = [];
      // The blocks' names first: a script above a block may run it.
      for (let at = 0; at + 1 < tokens.length; at += 1) {
        if (tokens[at].type === "ident" && tokens[at].value === "define" && tokens[at + 1].type === "ident") ownBlocks.add(tokens[at + 1].value);
      }
      let pending = [];
      for (;;) {
        while (tokens[index]?.type === "comment") {
          pending.push(tokens[index].value);
          index += 1;
        }
        const token = peek();
        if (token.type === "end") break;
        if (isSign(token, ";")) {
          next();
          continue;
        }
        if (isWord(token, "var") || isWord(token, "profile")) {
          variables.push(declaration(pending));
          pending = [];
          continue;
        }
        if (isWord(token, "when")) {
          scripts.push(script(pending));
          pending = [...takeStray().map((comment) => comment.value)];
          continue;
        }
        if (isWord(token, "define")) {
          blocks.push(definition(pending));
          pending = [...takeStray().map((comment) => comment.value)];
          continue;
        }
        fail("expected-top", { found: describe(token) });
      }
      pending.push(...takeStray().map((comment) => comment.value));
      return { variables, scripts, blocks, note: pending.length ? pending.join("\n") : "" };
    },
  };
};

// Where a checker's problem (its path into the parsed program) was written:
// the deepest node on the path that the text placed. → { from, to } | null
export const locateProblem = (parsed, path) => {
  if (!parsed?.ok || !Array.isArray(path)) return null;
  let node = parsed.program;
  let found = parsed.ranges.get(node) ?? null;
  for (const key of path) {
    if (node === null || node === undefined || typeof node !== "object") break;
    node = node[key];
    if (node && typeof node === "object" && parsed.ranges.has(node)) found = parsed.ranges.get(node);
  }
  return found;
};

// --- Printing ----------------------------------------------------------------------

const PLAIN_NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;
// A variable's name as the text writes it.
export const nameText = (name) => {
  const text = String(name ?? "");
  return PLAIN_NAME.test(text) && !RESERVED.has(text) ? text : `\`${text}\``;
};

const numberText = (value) => {
  const number = Number(value);
  if (Object.is(number, -0)) return "-0";
  return Number.isFinite(number) ? String(number) : "0";
};
const stringText = (value) => JSON.stringify(String(value ?? ""));

// How tightly each kind of value binds, to bracket only what needs it.
const PRECEDENCE = { or: 1, and: 2, not: 3, "=": 4, "!=": 4, "<": 4, "<=": 4, ">": 4, ">=": 4, contains: 4, "+": 5, "-": 5, "*": 6, "/": 6 };
const ATOM = 9;
const precedenceOf = (node) => (isRecord(node) && has(PRECEDENCE, node.op) ? PRECEDENCE[node.op] : ATOM);

const SIGN = { "=": "==", "!=": "!=", "<": "<", "<=": "<=", ">": ">", ">=": ">=", "+": "+", "-": "-", "*": "*", "/": "/", and: "and", or: "or" };

// One value as text. `binding`: the name the trigger's details go by here.
const valueText = (node, context, least = 0) => {
  if (node === undefined || node === null) return "none";
  if (!isRecord(node) || !has(VALUE_OPS, node.op)) return "none";
  const own = precedenceOf(node);
  const wrap = (text) => (own < least ? `(${text})` : text);
  const operand = (child, at) => valueText(child, context, at);
  switch (node.op) {
    case "num": return numberText(node.value);
    case "text": return stringText(node.value);
    case "bool": return node.value === true ? "true" : "false";
    case "player": return "player";
    case "progress": return "progress";
    case "field": return `${context.binding}.${String(node.name ?? "")}`;
    case "var": return nameText(node.name);
    case "param": return String(node.name ?? "");
    case "setSize": return `${nameText(node.name)}.size`;
    case "setHas": return `${nameText(node.name)}.has(${valueText(node.item, context)})`;
    case "not": return wrap(`not ${operand(node.a, PRECEDENCE.not)}`);
    case "contains": return wrap(`${operand(node.item, PRECEDENCE.contains + 1)} in ${operand(node.list, PRECEDENCE.contains + 1)}`);
    case "and": case "or": case "+": case "-": case "*": case "/":
      return wrap(`${operand(node.a, own)} ${SIGN[node.op]} ${operand(node.b, own + 1)}`);
    case "=": case "!=": case "<": case "<=": case ">": case ">=":
      return wrap(`${operand(node.a, own + 1)} ${SIGN[node.op]} ${operand(node.b, own + 1)}`);
    default: return callText(node, VALUE_OPS[node.op], context);
  }
};

// A call: its arguments in the language's order, "none" for an empty one
// before the last given, nothing after it.
const callText = (node, spec, context) => {
  const names = Object.keys(spec.args);
  // A block of the author's own is called by its own name.
  const called = node.op === "runBlock" ? String(node.name ?? "") : node.op;
  let last = -1;
  names.forEach((name, at) => {
    if (node[name] !== undefined && node[name] !== null) last = at;
    else if (!spec.args[name].optional) last = Math.max(last, at);
  });
  const parts = names.slice(0, last + 1).map((name) => valueText(node[name], context));
  return `${called}(${parts.join(", ")})`;
};

const daysText = (node, context) => `${valueText(node, context)} days`;

// A trigger's header: its words, date and the name of its details.
const headerText = (when) => {
  let text = triggerWords(when.trigger);
  if (ALL_TRIGGERS[when.trigger]?.date) text += ` ${stringText(when.date ?? "")}`;
  if (when.as) text += ` (${when.as})`;
  return text;
};

const indentOf = (level) => "  ".repeat(level);

const commentLines = (text, level) => String(text ?? "").split("\n").map((line) => `${indentOf(level)}//${line ? ` ${line}` : ""}`);

const blockText = (list, context, level) => {
  const lines = statementsText(list, context, level + 1);
  return lines.length ? `{\n${lines.join("\n")}\n${indentOf(level)}}` : "{}";
};

const statementsText = (list, context, level) => {
  const out = [];
  for (const node of Array.isArray(list) ? list : []) out.push(...statementText(node, context, level));
  return out;
};

const statementText = (node, context, level) => {
  const pad = indentOf(level);
  if (!isRecord(node) || !has(STATEMENT_OPS, node.op)) return [];
  switch (node.op) {
    case "note": return commentLines(node.text, level);
    case "if": return [`${pad}${ifText(node, context, level)}`];
    case "repeat": return [`${pad}repeat ${valueText(node.times, context)} ${blockText(node.do, context, level)}`];
    case "forever": return [`${pad}forever ${blockText(node.do, context, level)}`];
    case "repeatUntil": return [`${pad}repeat until ${valueText(node.cond, context)} ${blockText(node.do, context, level)}`];
    case "waitSeconds": return [`${pad}wait ${valueText(node.seconds, context)} seconds`];
    case "stop": return [`${pad}stop`];
    case "waitUntil": return [`${pad}wait until ${valueText(node.cond, context)}`];
    case "waitHeld": return [`${pad}wait until ${valueText(node.cond, context)} for ${daysText(node.days, context)}`];
    case "waitDays": return [`${pad}wait ${daysText(node.days, context)}`];
    case "waitFor": {
      const outer = context.binding;
      context.binding = node.as || outer;
      let text = `${pad}wait for ${headerText(node)}`;
      if (node.filter) text += ` if ${valueText(node.filter, context)}`;
      if (node.within) text += ` within ${daysText(node.within, context)}`;
      // The details are the old trigger's again if the days run out.
      const after = context.binding;
      context.binding = outer;
      if (Array.isArray(node.timeout) && node.timeout.length) text += ` otherwise ${blockText(node.timeout, context, level)}`;
      context.binding = after;
      return [text];
    }
    case "hold": {
      let text = `${pad}hold ${valueText(node.cond, context)} for ${daysText(node.days, context)}`;
      if (Array.isArray(node.broken) && node.broken.length) text += ` otherwise ${blockText(node.broken, context, level)}`;
      return [text];
    }
    case "setProgress": return [`${pad}progress = ${valueText(node.value, context)}`];
    case "addProgress": return [`${pad}progress += ${valueText(node.value, context)}`];
    case "setVar": return [`${pad}${nameText(node.name)} = ${valueText(node.value, context)}`];
    case "changeVar": return [`${pad}${nameText(node.name)} += ${valueText(node.by, context)}`];
    case "addToSet": return [`${pad}${nameText(node.name)}.add(${valueText(node.item, context)})`];
    case "clearSet": return [`${pad}${nameText(node.name)}.clear()`];
    default: {
      const spec = STATEMENT_OPS[node.op];
      if (spec.message) return [`${pad}${node.op}(${stringText(node.text)})`];
      return [`${pad}${callText(node, spec, context)}`];
    }
  }
};

const ifText = (node, context, level) => {
  let text = `if ${valueText(node.cond, context)} ${blockText(node.then, context, level)}`;
  const otherwise = Array.isArray(node.else) ? node.else : [];
  if (otherwise.length === 1 && isRecord(otherwise[0]) && otherwise[0].op === "if") text += ` else ${ifText(otherwise[0], context, level)}`;
  else if (otherwise.length) text += ` else ${blockText(otherwise, context, level)}`;
  return text;
};

const declarationText = (variable) => {
  const prefix = variable.scope === "profile" ? "profile var" : "var";
  let initial;
  if (variable.type === "set") initial = "[]";
  else if (variable.type === "text") initial = stringText(variable.initial ?? "");
  else if (variable.type === "bool") initial = variable.initial === true ? "true" : "false";
  else initial = numberText(variable.initial ?? 0);
  return `${prefix} ${nameText(variable.name)} = ${initial}`;
};

// A program as text.
export const printProgramText = (program) => {
  const parts = [];
  const variables = Array.isArray(program?.variables) ? program.variables : [];
  if (variables.length) {
    const lines = [];
    for (const variable of variables) {
      if (!isRecord(variable)) continue;
      if (variable.note) lines.push(...commentLines(variable.note, 0));
      lines.push(declarationText(variable));
    }
    parts.push(lines.join("\n"));
  }
  for (const script of Array.isArray(program?.scripts) ? program.scripts : []) {
    if (!isRecord(script) || !isRecord(script.when) || !has(ALL_TRIGGERS, script.when.trigger)) continue;
    const context = { binding: script.when.as || "trigger" };
    const lines = [];
    if (script.note) lines.push(...commentLines(script.note, 0));
    let header = `when ${headerText(script.when)}`;
    if (script.when.filter) header += ` if ${valueText(script.when.filter, context)}`;
    lines.push(`${header} ${blockText(script.do, context, 0)}`);
    parts.push(lines.join("\n"));
  }
  for (const block of Array.isArray(program?.blocks) ? program.blocks : []) {
    if (!isRecord(block)) continue;
    const lines = [];
    if (block.note) lines.push(...commentLines(block.note, 0));
    lines.push(`define ${block.name}(${(block.params ?? []).join(", ")}) ${blockText(block.do, { binding: "trigger" }, 0)}`);
    parts.push(lines.join("\n"));
  }
  if (program?.note) parts.push(commentLines(program.note, 0).join("\n"));
  return parts.length ? `${parts.join("\n\n")}\n` : "";
};

// Whether a program can be written as text and read back the same: every node
// one the language knows (a program from a newer game may not be).
export const printableProgram = (program) => {
  const valueOk = (node) => node === undefined || node === null || (isRecord(node) && has(VALUE_OPS, node.op)
    && Object.keys(VALUE_OPS[node.op].args).every((name) => valueOk(node[name])));
  const listOk = (list) => list === undefined || (Array.isArray(list) && list.every((node) => isRecord(node) && has(STATEMENT_OPS, node.op)
    && Object.keys(STATEMENT_OPS[node.op].args).every((name) => valueOk(node[name]))
    && (node.filter === undefined || valueOk(node.filter))
    && (node.op !== "waitFor" || has(ALL_TRIGGERS, node.trigger))
    && STATEMENT_OPS[node.op].lists.every((name) => listOk(node[name]))));
  return isRecord(program) && (program.scripts ?? []).every((script) => isRecord(script) && isRecord(script.when)
    && has(ALL_TRIGGERS, script.when.trigger) && (script.when.filter === undefined || valueOk(script.when.filter)) && listOk(script.do));
};
