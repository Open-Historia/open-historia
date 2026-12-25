/*! Open Historia — a scripted event's simple form, opened as a program © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "The existing form editor stays as the simple view; any existing event can
// open as blocks" (the owner, 2026-12-03). An event's simple form says: on its
// date, if its conditions hold, roll its chance once, and if it comes up,
// happen with one of its outcomes, drawn by weight. Opened as blocks, the same
// event is written out as that program (eventToProgram), its conditions kept
// in the form and read by the program (rulesHold()), so the author starts from
// what the event already did and adds what the form could not say.
//
// One difference the author is told: a dated event the time skip plans is told
// IN the skip that reaches its date; an event decided by its program happens
// once that skip has landed, and the NEXT skip is told it happened.
//
// Pure, and loads in plain Node.

import { checkProgram } from "./check.js";
import { parseProgramText } from "./text.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const array = (value) => (Array.isArray(value) ? value : []);
const quote = (value) => JSON.stringify(clean(value));

// The form's conditions as a program event keeps them (for rulesHold()).
export const programTriggerOf = (trigger) => {
  const source = trigger && typeof trigger === "object" ? trigger : {};
  const conditions = array(source.conditions);
  const operator = ["all", "any", "at_least"].includes(source.operator) ? source.operator : "all";
  return {
    mode: "program",
    operator,
    ...(operator === "at_least" ? { requiredCount: Math.max(1, Math.trunc(Number(source.requiredCount) || 1)) } : {}),
    conditions,
  };
};

// Back to the simple form: the conditions, at 100% (the program's chance is the program's).
export const simpleTriggerOf = (trigger) => {
  const source = trigger && typeof trigger === "object" ? trigger : {};
  const conditions = array(source.conditions);
  const operator = ["all", "any", "at_least"].includes(source.operator) ? source.operator : "all";
  return {
    mode: "rules",
    operator,
    ...(operator === "at_least" ? { requiredCount: Math.max(1, Math.trunc(Number(source.requiredCount) || 1)) } : {}),
    conditions,
    percent: 100,
  };
};

// The text of the program an event's simple form is.
// i18n-ignore: a program's text and its comments are the author's, written in the language.
export const eventProgramText = (event) => {
  const trigger = event?.trigger && typeof event.trigger === "object" ? event.trigger : {};
  const date = clean(event?.date) || "1900-01-01";
  const mode = clean(trigger.mode).toLowerCase();
  const percent = mode === "rules" || mode === "chance"
    ? Math.max(0, Math.min(100, Number.isFinite(Number(trigger.percent)) ? Number(trigger.percent) : (mode === "chance" ? 50 : 100)))
    : 100;
  const hasConditions = array(trigger.conditions).length > 0;
  const tests = [...(hasConditions ? ["rulesHold()"] : []), ...(percent < 100 ? [`chance(${percent})`] : [])];
  const outcomes = array(event?.outcomes).filter((outcome) => clean(outcome?.title));
  const total = outcomes.reduce((sum, outcome) => sum + Math.max(0, Number(outcome?.weight) || 0), 0);
  const lines = [
    "// Made from this event's simple form: when its date has come and its",
    "// conditions hold, its chance is rolled once, and it happens.",
    "var due = false",
    ...(outcomes.length ? ["var pick = 0"] : []),
    "",
    `when turn (time) if not due and not dateAfter(${quote(date)}, time.toDate) {`,
    "  due = true",
  ];
  const body = [];
  if (percent <= 0) body.push("// Its chance is 0%: it never happens.");
  else if (outcomes.length && total <= 0) body.push("// No outcome has a weight above 0: it never happens.");
  else if (outcomes.length) {
    body.push("// One outcome, drawn by its weight.");
    body.push("pick = random(1, 1000)");
    let reached = 0;
    const branches = [];
    outcomes.forEach((outcome, index) => {
      const weight = Math.max(0, Number(outcome?.weight) || 0);
      if (weight <= 0) return;
      reached += weight;
      const bound = index === outcomes.length - 1 ? 1000 : Math.round((reached / total) * 1000);
      branches.push({ bound, title: clean(outcome.title) });
    });
    branches.forEach((branch, index) => {
      const last = index === branches.length - 1;
      const head = index === 0 ? "if" : "} else if";
      if (last && index > 0) body.push(`} else {`);
      else body.push(`${head} pick <= ${branch.bound} {`);
      body.push(`  happen(${quote(branch.title)})`);
    });
    body.push("}");
  } else body.push("happen()");
  if (percent > 0 && tests.length) {
    lines.push(`  if ${tests.join(" and ")} {`);
    for (const line of body) lines.push(`    ${line}`);
    lines.push("  }");
  } else {
    for (const line of body) lines.push(`  ${line}`);
  }
  lines.push("}");
  return `${lines.join("\n")}\n`;
};

// The program an event's simple form is, checked. → the program, or null.
export const eventToProgram = (event) => {
  const parsed = parseProgramText(eventProgramText(event), { kind: "event" });
  if (!parsed.ok) return null;
  const checked = checkProgram(parsed.program, { kind: "event" });
  return checked.ok ? checked.program : null;
};
