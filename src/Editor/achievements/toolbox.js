/*! Open Historia — the block editor's toolbox © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the block editor's menu offers, category by category: every trigger
// hat, every value and statement a KIND of program may use (an achievement, a
// scripted event or a mod: runtime/language/vocabulary.js KINDS), and every
// picker, each as it comes out with its shadow menus already in place (made by
// the same converter a program's blocks are, astBlocks.js). A value or
// statement this file does not place by name still lands in a category, so a
// new op of the language is never missing from the menu. Pure.

import { ALL_TRIGGERS as TRIGGERS, ALL_TRIGGER_IDS as TRIGGER_IDS, KINDS, STATEMENT_OPS, VALUE_OPS } from "../../runtime/language/vocabulary.js";
import { statementBlock, valueBlock } from "./astBlocks.js";
import { DEFINE_BLOCK, IF_ELSE_BLOCK, PICKER_KINDS, TOOLBOX_TEXT, familyOfStatement, familyOfValue, hatBlockType, pickBlockType } from "./blockDefinitions.js";
import { TOOLBOX_CATEGORIES, categoryStyleName } from "./blocklyTheme.js";

const TOOLBOX_VALUES = Object.freeze({
  logic: ["bool", "=", "!=", "<", "<=", ">", ">=", "and", "or", "not", "contains", "dateAfter", "chance"],
  math: ["num", "+", "-", "*", "/", "min", "max", "abs", "roundOff", "length", "random"],
  values: ["text", "item", "join"],
  variables: ["var", "setHas", "setSize", "progress"],
});
const HIDDEN_VALUES = new Set(["sharedGame"]);
// The pickers a kind has no use for.
const KIND_PICKERS = Object.freeze({
  achievement: (pick) => !["scriptedEvent", "modStat", "panel", "panelButton", "sprite", "costume", "key", "rotationStyle", "effect", "sound", "themeColor"].includes(pick),
  event: (pick) => !["achievement", "modStat", "panel", "panelButton", "sprite", "costume", "key", "rotationStyle", "effect", "sound", "themeColor"].includes(pick),
  mod: (pick) => !["sprite", "costume", "key", "rotationStyle", "effect", "sound", "themeColor"].includes(pick),
  stage: (pick) => ["sprite", "costume", "key", "rotationStyle", "effect", "sound", "themeColor", "country", "region", "stat", "achievement"].includes(pick),
});

const toolboxBlock = (json) => ({ kind: "block", ...json });

// A statement as the toolbox offers it: with a first value where one helps.
const STATEMENT_SAMPLES = Object.freeze({
  addProgress: { value: { op: "num", value: 1 } },
  repeat: { times: { op: "num", value: 3 }, do: [] },
  waitHeld: { days: { op: "num", value: 365 } },
  waitDays: { days: { op: "num", value: 30 } },
  hold: { days: { op: "num", value: 365 }, broken: [] },
  toast: { text: "" },
  note: { text: "" },
  changeStat: { by: { op: "num", value: 5 } },
  setStat: { to: { op: "num", value: 50 } },
  changeRelation: { by: { op: "num", value: 10 } },
  addUnits: { count: { op: "num", value: 2 } },
  setModStat: { to: { op: "num", value: 0 } },
  changeModStat: { by: { op: "num", value: 1 } },
  message: { text: { op: "text", value: "" } },
  notice: { title: { op: "text", value: "" }, text: { op: "text", value: "" } },
  tellAi: { text: { op: "text", value: "" } },
  addEvent: { title: { op: "text", value: "" }, text: { op: "text", value: "" } },
  ask: { question: { op: "text", value: "" }, a: { op: "text", value: "" }, b: { op: "text", value: "" } },
});

const VARIABLE_STATEMENTS = ["setVar", "changeVar", "addToSet", "clearSet", "setProgress", "addProgress"];
const MESSAGE_STATEMENTS = ["toast", "message", "notice", "ask", "tellAi"];

// `kind`: which program the editor holds; its toolbox has its blocks only.
export const toolboxDefinition = (translate = (text) => text, { kind = "achievement" } = {}) => {
  const vocabulary = KINDS[kind] ?? KINDS.achievement;
  const byCategory = new Map(TOOLBOX_CATEGORIES.map((category) => [category.id, []]));
  const hasValue = (op) => vocabulary.values.has(op);
  const hasStatement = (op) => vocabulary.statements.has(op);
  const statement = (op, extra = {}) => toolboxBlock(statementBlock({ op, ...(STATEMENT_SAMPLES[op] ?? {}), ...extra }));

  // Triggers: every hat, and the reporter of a trigger's details.
  for (const trigger of TRIGGER_IDS) {
    if (!vocabulary.triggers.has(trigger)) continue;
    byCategory.get("triggers").push(toolboxBlock({ type: hatBlockType(trigger), ...(TRIGGERS[trigger].date ? { fields: { DATE: "1950-01-01" } } : {}) }));
  }
  byCategory.get("triggers").push(toolboxBlock(valueBlock({ op: "field", name: "result" })));
  const placed = new Set(["field", ...Object.values(TOOLBOX_VALUES).flat()]);
  for (const [category, ops] of Object.entries(TOOLBOX_VALUES)) {
    for (const op of ops) {
      if (!hasValue(op)) continue;
      byCategory.get(category).push(toolboxBlock(valueBlock({ op, ...(op === "num" ? { value: 1 } : {}), ...(op === "text" ? { value: "" } : {}), ...(op === "bool" ? { value: true } : {}) })));
    }
  }
  // The world's values, in their own families' categories.
  for (const op of Object.keys(VALUE_OPS)) {
    if (placed.has(op) || HIDDEN_VALUES.has(op) || !hasValue(op)) continue;
    const family = familyOfValue(op);
    const category = byCategory.has(family) ? family : "values";
    byCategory.get(category).push(toolboxBlock(valueBlock({ op })));
  }
  // Every picker, to drop into any slot.
  const pickers = KIND_PICKERS[kind] ?? KIND_PICKERS.achievement;
  for (const pick of PICKER_KINDS) if (pickers(pick)) byCategory.get("values").push(toolboxBlock({ type: pickBlockType(pick) }));
  // Variables and progress.
  for (const op of VARIABLE_STATEMENTS) if (hasStatement(op)) byCategory.get("variables").push(statement(op));
  // Control and waits.
  const control = byCategory.get("control");
  control.push(statement("if", { then: [], else: [] }), toolboxBlock({ type: IF_ELSE_BLOCK }), statement("repeat"));
  // A stage's loops and waits.
  if (hasStatement("forever")) control.push(statement("forever", { do: [] }), statement("repeatUntil", { do: [] }), statement("waitSeconds", { seconds: { op: "num", value: 1 } }));
  control.push(statement("waitUntil"));
  if (hasStatement("waitDays")) {
    control.push(statement("waitHeld"), statement("waitDays"));
    control.push(
      statement("waitFor", { trigger: "war_ended", timeout: [] }),
      statement("waitFor", { trigger: "treaty_signed", within: { op: "num", value: 30 }, timeout: [] }),
      statement("waitFor", { trigger: "date_reached", date: "1950-01-01", timeout: [] }),
      statement("waitFor", { trigger: "date_reached", date: "1950-01-01", within: { op: "num", value: 30 }, timeout: [] }),
    );
    control.push(statement("hold"));
  }
  control.push(statement("stop"), statement("note"));
  // Messages and questions.
  for (const op of MESSAGE_STATEMENTS) if (hasStatement(op)) byCategory.get(kind === "achievement" ? "actions" : "messages").push(statement(op));
  // Actions: what the program does (an achievement unlocks; an event or a mod changes the world).
  if (hasStatement("unlock")) byCategory.get("actions").unshift(statement("unlock"));
  const placedStatements = new Set(["if", "repeat", "waitUntil", "waitHeld", "waitDays", "waitFor", "hold", "stop", "note", "unlock", "forever", "repeatUntil", "waitSeconds", ...VARIABLE_STATEMENTS, ...MESSAGE_STATEMENTS]);
  for (const op of Object.keys(STATEMENT_OPS)) {
    if (placedStatements.has(op) || !hasStatement(op)) continue;
    const own = familyOfStatement(op);
    const family = STATEMENT_OPS[op].writes ? "actions" : (byCategory.has(own) && own !== "notes" ? own : "control");
    byCategory.get(family).push(statement(op));
  }
  // Blocks of the author's own: the hat that defines one first.
  if (hasStatement("runBlock")) byCategory.get("myBlocks").unshift(toolboxBlock({ type: DEFINE_BLOCK }));
  return {
    kind: "categoryToolbox",
    contents: TOOLBOX_CATEGORIES
      .filter((category) => byCategory.get(category.id).length)
      .map((category) => ({
        kind: "category",
        name: translate(TOOLBOX_TEXT[category.id]?.categoryLabel ?? category.id),
        categorystyle: categoryStyleName(category.id),
        contents: byCategory.get(category.id),
      })),
  };
};
