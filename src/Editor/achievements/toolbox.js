/*! Open Historia — the achievement block editor's toolbox © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the block editor's menu offers, category by category: every trigger
// hat, every value and statement of the program format, and every picker, each
// as it comes out with its shadow menus already in place (made by the same
// converter a program's blocks are, astBlocks.js). A value or statement this
// file does not place by name still lands in a category, so a new op of the
// format is never missing from the menu. Pure.

import { STATEMENT_OPS, VALUE_OPS } from "../../runtime/achievements/programFormat.js";
import { TRIGGERS, TRIGGER_IDS } from "../../runtime/achievements/triggers.js";
import { statementBlock, valueBlock } from "./astBlocks.js";
import { IF_ELSE_BLOCK, PICKER_KINDS, TOOLBOX_TEXT, familyOfValue, hatBlockType, pickBlockType } from "./blockDefinitions.js";
import { TOOLBOX_CATEGORIES, categoryStyleName } from "./blocklyTheme.js";

// Every block the toolbox offers, by category, each as it comes out with its
// shadow pickers in place (made the same way a program's blocks are).
const TOOLBOX_VALUES = Object.freeze({
  logic: ["bool", "=", "!=", "<", "<=", ">", ">=", "and", "or", "not", "contains", "dateAfter"],
  math: ["num", "+", "-", "*", "/", "min", "max", "abs", "roundOff", "length"],
  values: ["text", "item"],
  variables: ["var", "setHas", "setSize", "progress"],
});
const HIDDEN_VALUES = new Set(["sharedGame"]);

const toolboxBlock = (json) => ({ kind: "block", ...json });

export const toolboxDefinition = (translate = (text) => text) => {
  const byCategory = new Map(TOOLBOX_CATEGORIES.map((category) => [category.id, []]));
  // Triggers: every hat, and the reporter of a trigger's details.
  for (const trigger of TRIGGER_IDS) {
    byCategory.get("triggers").push(toolboxBlock({ type: hatBlockType(trigger), ...(TRIGGERS[trigger].date ? { fields: { DATE: "1950-01-01" } } : {}) }));
  }
  byCategory.get("triggers").push(toolboxBlock(valueBlock({ op: "field", name: "result" })));
  const placed = new Set(["field", ...Object.values(TOOLBOX_VALUES).flat()]);
  for (const [category, ops] of Object.entries(TOOLBOX_VALUES)) {
    for (const op of ops) byCategory.get(category).push(toolboxBlock(valueBlock({ op, ...(op === "num" ? { value: 1 } : {}), ...(op === "text" ? { value: "" } : {}), ...(op === "bool" ? { value: true } : {}) })));
  }
  // The world's values, in their own families' categories.
  for (const op of Object.keys(VALUE_OPS)) {
    if (placed.has(op) || HIDDEN_VALUES.has(op)) continue;
    const family = familyOfValue(op);
    const category = byCategory.has(family) ? family : "values";
    byCategory.get(category).push(toolboxBlock(valueBlock({ op })));
  }
  // Every picker, to drop into any slot.
  for (const pick of PICKER_KINDS) byCategory.get("values").push(toolboxBlock({ type: pickBlockType(pick) }));
  // Variables and progress.
  for (const op of ["setVar", "changeVar", "addToSet", "clearSet", "setProgress", "addProgress"]) {
    byCategory.get("variables").push(toolboxBlock(statementBlock({ op, ...(op === "addProgress" ? { value: { op: "num", value: 1 } } : {}) })));
  }
  // Control and waits.
  byCategory.get("control").push(
    toolboxBlock(statementBlock({ op: "if", then: [], else: [] })),
    toolboxBlock({ type: IF_ELSE_BLOCK }),
    toolboxBlock(statementBlock({ op: "repeat", times: { op: "num", value: 3 }, do: [] })),
    toolboxBlock(statementBlock({ op: "waitUntil" })),
    toolboxBlock(statementBlock({ op: "waitHeld", days: { op: "num", value: 365 } })),
    toolboxBlock(statementBlock({ op: "waitDays", days: { op: "num", value: 30 } })),
    toolboxBlock(statementBlock({ op: "waitFor", trigger: "war_ended", timeout: [] })),
    toolboxBlock(statementBlock({ op: "waitFor", trigger: "treaty_signed", within: { op: "num", value: 30 }, timeout: [] })),
    toolboxBlock(statementBlock({ op: "waitFor", trigger: "date_reached", date: "1950-01-01", timeout: [] })),
    toolboxBlock(statementBlock({ op: "waitFor", trigger: "date_reached", date: "1950-01-01", within: { op: "num", value: 30 }, timeout: [] })),
    toolboxBlock(statementBlock({ op: "hold", days: { op: "num", value: 365 }, broken: [] })),
    toolboxBlock(statementBlock({ op: "stop" })),
  );
  // Actions.
  byCategory.get("actions").push(toolboxBlock(statementBlock({ op: "unlock" })), toolboxBlock(statementBlock({ op: "toast", text: "" })));
  // A statement op this list has not placed still gets a block somewhere.
  const placedStatements = new Set(["setVar", "changeVar", "addToSet", "clearSet", "setProgress", "addProgress", "if", "repeat", "waitUntil", "waitHeld", "waitDays", "waitFor", "hold", "stop", "unlock", "toast"]);
  for (const op of Object.keys(STATEMENT_OPS)) if (!placedStatements.has(op)) byCategory.get("control").push(toolboxBlock(statementBlock({ op })));
  return {
    kind: "categoryToolbox",
    contents: TOOLBOX_CATEGORIES.map((category) => ({
      kind: "category",
      name: translate(TOOLBOX_TEXT[category.id]?.categoryLabel ?? category.id),
      categorystyle: categoryStyleName(category.id),
      contents: byCategory.get(category.id),
    })),
  };
};
