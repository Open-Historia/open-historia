/*! Open Historia — a program written as text © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The text view of a program (runtime/language/text.js), in a real code editor
// (CodeMirror 6, bundled with the game: never from a CDN). It colours the
// language's words, offers completions from the language's own tables (the
// triggers, values and actions a kind may use, each with its arguments) and
// from the scenario (its countries, regions, figures and events, by NAME, as
// they are written in "quotes"), and marks what cannot be read, or what the
// checker refuses, at its place, in the game's words.
//
// The editor is data-no-translate: a program is code, not interface.

import React, { useEffect, useRef } from "react";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection, placeholder as placeholderText } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { StreamLanguage, HighlightStyle, syntaxHighlighting, bracketMatching, indentOnInput } from "@codemirror/language";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { lintGutter, linter } from "@codemirror/lint";
import { tags } from "@lezer/highlight";

import { ALL_TRIGGERS, KINDS, STATEMENT_OPS, VALUE_OPS } from "../../runtime/language/vocabulary.js";
import { CALLABLE_STATEMENTS, CALLABLE_VALUES, RESERVED_WORDS, parseErrorWords, triggerWords } from "../../runtime/language/text.js";
import { uiString } from "../../runtime/translator.js";
import { readProgramText } from "../../runtime/language/aiBuilder.js";
import { problemText } from "../../runtime/language/problems.js";
import { BLOCK_TEXT, FIELD_TEXT, TRIGGER_TEXT } from "../achievements/blockDefinitions.js";

const ACCENT = "#2bc1f3";
const CALLABLE = new Set([...CALLABLE_VALUES, ...CALLABLE_STATEMENTS]);
const KEYWORDS = new Set(RESERVED_WORDS);
const TRIGGER_WORDS = new Set(Object.keys(ALL_TRIGGERS).flatMap((id) => id.split("_")));
const SLOT = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
// A value's or action's words, in the player's language, its slots named.
const describe = (key) => {
  const label = BLOCK_TEXT[key]?.blockLabel;
  const text = label ? uiString(label, Object.fromEntries([...label.matchAll(SLOT)].map((match) => [match[1], `{{${match[1]}}}`]))) : BLOCK_TEXT[key]?.layout ?? "";
  return String(text).replace(SLOT, (_whole, name) => name);
};

// The language's words, coloured. A word after "when" or "wait for" is a trigger's.
const ohLanguage = StreamLanguage.define({
  name: "open-historia",
  startState: () => ({ afterWhen: false }),
  token(stream, state) {
    if (stream.eatSpace()) return null;
    if (stream.match("//")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^'(?:[^'\\]|\\.)*'?/)) {
      state.afterWhen = false;
      return "string";
    }
    if (stream.match(/^`[^`]*`?/)) return "variableName";
    if (stream.match(/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return "number";
    const word = stream.match(/^[\p{L}_][\p{L}\p{N}_]*/u);
    if (word) {
      const text = word[0];
      if (text === "when" || (text === "for" && state.waitBefore)) {
        state.afterWhen = true;
        state.waitBefore = false;
        return "keyword";
      }
      state.waitBefore = text === "wait";
      if (state.afterWhen && TRIGGER_WORDS.has(text)) return "typeName";
      state.afterWhen = false;
      if (text === "true" || text === "false" || text === "none") return "bool";
      if (text === "player" || text === "progress" || text === "trigger") return "atom";
      if (KEYWORDS.has(text)) return "keyword";
      if (CALLABLE.has(text) && stream.match(/^\s*\(/, false)) return "function";
      return "variableName";
    }
    state.afterWhen = false;
    if (stream.match(/^(==|!=|<=|>=|\+=|-=|[<>=+\-*/])/)) return "operator";
    stream.next();
    return "punctuation";
  },
  languageData: { commentTokens: { line: "//" }, closeBrackets: { brackets: ["(", "{", "\"", "["] } },
});

const highlight = HighlightStyle.define([
  { tag: tags.comment, color: "#8b8f98", fontStyle: "italic" },
  { tag: tags.string, color: "#e5c07b" },
  { tag: tags.number, color: "#9fd88a" },
  { tag: tags.bool, color: "#9fd88a" },
  { tag: tags.keyword, color: ACCENT, fontWeight: "650" },
  { tag: tags.typeName, color: "#f2a65a" },
  { tag: tags.atom, color: "#7fd1c7" },
  { tag: tags.function(tags.variableName), color: "#e6e6ea" },
  { tag: tags.variableName, color: "#d4d4d8" },
  { tag: tags.operator, color: "#a1a1aa" },
  { tag: tags.punctuation, color: "#a1a1aa" },
]);

const theme = EditorView.theme({
  "&": { backgroundColor: "#141416", color: "#e4e4e7", fontSize: "13px", height: "100%" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "1.55" },
  ".cm-content": { caretColor: ACCENT, padding: "8px 0" },
  ".cm-gutters": { backgroundColor: "#141416", border: "none", color: "#5a5a62" },
  ".cm-activeLine": { backgroundColor: "rgba(255,255,255,0.035)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#a1a1aa" },
  "&.cm-focused .cm-cursor": { borderLeftColor: ACCENT },
  "&.cm-focused .cm-selectionBackground, ::selection, .cm-selectionBackground": { backgroundColor: "rgba(43,193,243,0.22) !important" },
  ".cm-tooltip": { backgroundColor: "#232327", border: "1px solid rgba(255,255,255,0.16)", borderRadius: "8px", color: "#f4f4f5" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "rgba(43,193,243,0.2)", color: "#f4f4f5" },
  ".cm-completionDetail": { color: "#a1a1aa", fontStyle: "normal", marginLeft: "0.6em" },
  ".cm-diagnostic-error": { borderLeft: "3px solid #f87171" },
  ".cm-lintRange-error": { backgroundImage: "none", borderBottom: "2px wavy #f87171" },
  ".cm-placeholder": { color: "#5a5a62" },
}, { dark: true });

// i18n-ignore: a program's text, not interface.
const PLACEHOLDER_PROGRAM = "when turn {\n  // what happens\n}";

const argsOf = (spec) => Object.entries(spec.args).map(([name, arg]) => `${name}${arg.optional ? "?" : ""}`).join(", ");

// What may be written next, from the language and the scenario.
const completionSource = (kindRef, namesRef) => (context) => {
  const vocabulary = KINDS[kindRef.current] ?? KINDS.achievement;
  const names = namesRef.current ?? {};
  // Inside "quotes": the scenario's names.
  const quoted = context.matchBefore(/"[^"\n]*/);
  if (quoted) {
    const pool = [
      ...(names.countries ?? []).map((name) => ({ label: name, detail: "country" })),
      ...(names.regions ?? []).map((name) => ({ label: name, detail: "region" })),
      ...(names.groups ?? []).map((name) => ({ label: name, detail: "group" })),
      ...(names.stats ?? []).map((row) => ({ label: typeof row === "string" ? row : row.value, detail: "figure" })),
      ...(names.unitTypes ?? []).map((row) => ({ label: typeof row === "string" ? row : row.value, detail: "unit type" })),
      ...(names.scriptedEvents ?? []).map((name) => ({ label: name, detail: "scripted event" })),
      ...(names.modStats ?? []).map((row) => ({ label: typeof row === "string" ? row : row.value, detail: "this mod's figure" })),
      ...(names.panelButtons ?? []).map((name) => ({ label: name, detail: "button" })),
    ].filter((entry) => entry.label);
    return { from: quoted.from + 1, options: pool.map((entry) => ({ ...entry, type: "text" })), validFor: /^[^"\n]*$/ };
  }
  // After "details.": the triggers' details.
  const dotted = context.matchBefore(/[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z0-9_]*/);
  if (dotted) {
    const dot = dotted.text.indexOf(".");
    const fields = new Set();
    for (const trigger of vocabulary.triggers) for (const field of Object.keys(ALL_TRIGGERS[trigger].fields)) fields.add(field);
    return {
      from: dotted.from + dot + 1,
      options: [...fields].map((field) => ({ label: field, type: "property", detail: FIELD_TEXT[field]?.optionLabel ? uiString(FIELD_TEXT[field].optionLabel) : "" })),
    };
  }
  const word = context.matchBefore(/[\p{L}_][\p{L}\p{N}_]*/u);
  if (!word && !context.explicit) return null;
  const from = word ? word.from : context.pos;
  const before = context.state.doc.sliceString(Math.max(0, from - 20), from);
  // After "when" or "wait for": the triggers, in their words.
  if (/(?:^|\s)(?:when|wait for)\s+$/.test(before)) {
    return {
      from,
      options: [...vocabulary.triggers].map((trigger) => ({
        label: triggerWords(trigger),
        type: "type",
        detail: String(uiString(TRIGGER_TEXT[trigger]?.hatLabel ?? "", { date: "{{date}}" })).replace(SLOT, "…"),
        apply: ALL_TRIGGERS[trigger].date ? `${triggerWords(trigger)} "1900-01-01"` : triggerWords(trigger),
      })),
    };
  }
  const options = [
    ...RESERVED_WORDS.map((keyword) => ({ label: keyword, type: "keyword" })),
    ...CALLABLE_VALUES.filter((op) => vocabulary.values.has(op)).map((op) => ({ label: op, type: "function", detail: `(${argsOf(VALUE_OPS[op])})`, info: describe(op), apply: `${op}(` })),
    ...CALLABLE_STATEMENTS.filter((op) => vocabulary.statements.has(op)).map((op) => ({ label: op, type: "method", detail: `(${argsOf(STATEMENT_OPS[op])})`, info: describe(op), apply: `${op}(` })),
    ...(names.variables ?? []).map((name) => ({ label: name, type: "variable" })),
  ];
  return { from, options, validFor: /^[\p{L}\p{N}_]*$/u };
};

// What cannot be read, or what the checker refuses, at its place.
const lintSource = (kindRef, onStatusRef, extraCheckRef) => (view) => {
  const text = view.state.doc.toString();
  const reading = readProgramText(text, { kind: kindRef.current, extraCheck: extraCheckRef.current });
  onStatusRef.current?.(reading);
  const length = view.state.doc.length;
  const clamp = (value) => Math.max(0, Math.min(length, value));
  if (reading.parseError) {
    const from = clamp(reading.parseError.from);
    return [{ from, to: clamp(Math.max(reading.parseError.to, from + 1)), severity: "error", message: parseErrorWords(reading.parseError, uiString) }];
  }
  return reading.problems.map((problem) => {
    const from = clamp(problem.from ?? 0);
    const to = clamp(problem.to ?? Math.min(length, from + 1));
    return { from, to: Math.max(to, Math.min(length, from + 1)), severity: "error", message: uiString(problemText(problem.code, { kind: kindRef.current })) };
  });
};

// Props:
//   value        the text
//   kind         "achievement" | "event" | "mod"
//   names        the scenario's names for completions ({ countries, regions, stats, … , variables })
//   onChange     (text) on each edit
//   onStatus     (reading: { ok, program, parseError?, problems }) after each reading
//   extraCheck   (program) => [problem]: what the caller also requires
//   readOnly     a program shown, not edited
//   height       CSS height
const ProgramTextEditor = ({ value, kind = "achievement", names = null, onChange, onStatus, extraCheck = null, readOnly = false, height = "28rem" }) => {
  const hostRef = useRef(null);
  const viewRef = useRef(null);
  const kindRef = useRef(kind);
  const namesRef = useRef(names);
  const onChangeRef = useRef(onChange);
  const onStatusRef = useRef(onStatus);
  const extraCheckRef = useRef(extraCheck);
  const readOnlyRef = useRef(new Compartment());

  useEffect(() => {
    kindRef.current = kind;
    namesRef.current = names;
    onChangeRef.current = onChange;
    onStatusRef.current = onStatus;
    extraCheckRef.current = extraCheck;
  });

  useEffect(() => {
    if (!hostRef.current) return undefined;
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: String(value ?? ""),
        extensions: [
          lineNumbers(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          highlightActiveLine(),
          ohLanguage,
          syntaxHighlighting(highlight),
          theme,
          autocompletion({ override: [completionSource(kindRef, namesRef)], activateOnTyping: true, icons: false }),
          linter(lintSource(kindRef, onStatusRef, extraCheckRef), { delay: 300 }),
          lintGutter(),
          // i18n-ignore: a program's text, not interface.
          placeholderText(PLACEHOLDER_PROGRAM),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
          EditorView.lineWrapping,
          readOnlyRef.current.of(EditorState.readOnly.of(readOnly)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current?.(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The text it opens with only: later text comes from this editor itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A text set from outside (Describe it, a program switched to text): put in.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (String(value ?? "") !== current) view.dispatch({ changes: { from: 0, to: current.length, insert: String(value ?? "") } });
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: readOnlyRef.current.reconfigure(EditorState.readOnly.of(readOnly)) });
  }, [readOnly]);

  return (
    <div
      className="oh-program-text"
      data-no-translate=""
      ref={hostRef}
      style={{ border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", height, minHeight: "16rem", overflow: "hidden" }}
    />
  );
};

export default ProgramTextEditor;
