/*! Open Historia — the achievement blocks in Blockly itself: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Editor/achievements/blocklyHeadless.test.js
//
// The pure tests (astBlocks.test.js) hold the converter to the program
// format. These load the same blocks into Blockly (headless: blockly/core
// runs in node on jsdom), save them with Blockly's own serializer, and read
// the program back: so every block JSON the converter writes is one Blockly
// accepts, and nothing Blockly does to it on the way changes the program. A
// menu value the scenario no longer offers is kept, not reset.

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { validateProgram, VALUE_OPS } from "../../runtime/achievements/programFormat.js";
import { KINDS } from "../../runtime/language/vocabulary.js";
import { TRIGGERS, TRIGGER_IDS } from "../../runtime/achievements/triggers.js";
import { and, contains, declare, eq, field, ge, hold, num, on, player, program, read, stop, text, unlock, waitFor } from "../../runtime/achievements/build.js";
import { blocksToProgram, programToBlocks } from "./astBlocks.js";
import { allBlockJson, defineAchievementBlocks, setPickerData } from "./blockDefinitions.js";
import { toolboxDefinition } from "./toolbox.js";
import { ACCENT, BLOCK_FAMILIES, WORKSPACE_COLOURS, blocklyTheme } from "./blocklyTheme.js";

// blockly/core's node build is CommonJS with no named exports an ES import can see.
const Blockly = createRequire(import.meta.url)("blockly/core");
defineAchievementBlocks(Blockly);

const throughBlockly = (checkedProgram) => {
  const workspace = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load(programToBlocks(checkedProgram), workspace);
    const saved = Blockly.serialization.workspaces.save(workspace);
    return { saved, back: blocksToProgram(saved, { variables: checkedProgram.variables }) };
  } finally {
    workspace.dispose();
  }
};

const checked = (raw) => {
  const result = validateProgram(raw);
  assert.equal(result.ok, true, JSON.stringify(result.problems));
  return result.program;
};

test("win a war against Spain, then sign peace within 30 days, then hold 5 regions for a year", () => {
  setPickerData({ countries: ["France", "Spain"] });
  const steps = checked(program(
    on("war_ended", and(eq(field("result"), text("won")), contains(field("losers"), text("Spain"))),
      waitFor("treaty_signed", { filter: eq(field("type"), text("peace_settlement")), within: 30, timeout: [stop()] }),
      hold(ge(read("regionCount", { country: player() }), num(5)), 365, [stop()]),
      unlock()),
  ));
  const { back } = throughBlockly(steps);
  assert.equal(back.loose, 0);
  assert.equal(back.unknown, 0);
  assert.deepEqual(back.program, steps);
});

test("every block of the format loads into Blockly and saves back unchanged", () => {
  // Every value op inside "=", every trigger as a hat.
  const values = Object.keys(VALUE_OPS).map((op) => {
    const spec = VALUE_OPS[op];
    const node = { op };
    if (spec.literal === "number") node.value = 3;
    if (spec.literal === "text") node.value = "Bavaria";
    if (spec.literal === "bool") node.value = true;
    if (spec.named === "field") node.name = "winners";
    if (spec.named === "variable") node.name = op === "var" ? "count" : "seen";
    for (const [name, argSpec] of Object.entries(spec.args)) {
      node[name] = argSpec.type === "number" ? num(2) : argSpec.type === "bool" ? eq(num(1), num(1)) : argSpec.type === "list" ? field("winners")
        : argSpec.pick === "country" ? player() : argSpec.pick === "date" ? text("1918-11-11") : argSpec.pick ? text(`${argSpec.pick} kept`) : text("words");
    }
    return { op: "if", cond: eq(node, text("x")), then: [unlock()], else: [] };
  });
  const scripts = [on("war_ended", ...values)];
  for (const trigger of TRIGGER_IDS.slice(0, 15)) scripts.push({ when: { trigger, ...(TRIGGERS[trigger].date ? { date: "1900-01-01" } : {}) }, do: [unlock()] });
  const whole = checked(program({ variables: [declare("count"), declare("seen", { type: "set" })] }, ...scripts));
  const { back } = throughBlockly(whole);
  assert.equal(back.unknown, 0);
  assert.deepEqual(back.program, whole);
  for (let index = 15; index < TRIGGER_IDS.length; index += 12) {
    const rest = checked(program(...TRIGGER_IDS.slice(index, index + 12).map((trigger) => ({ when: { trigger, ...(TRIGGERS[trigger].date ? { date: "1900-01-01" } : {}) }, do: [unlock()] }))));
    assert.deepEqual(throughBlockly(rest).back.program, rest);
  }
});

test("a name the scenario no longer offers is kept, not reset to the first in the menu", () => {
  setPickerData({ countries: ["France"], regions: ["Alsace"] });
  const gone = checked(program(on("game_start", { op: "if", cond: read("ownsRegion", { country: text("Atlantis"), region: text("Lemuria") }), then: [unlock()], else: [] })));
  const { saved, back } = throughBlockly(gone);
  assert.match(JSON.stringify(saved), /"Atlantis"/);
  assert.match(JSON.stringify(saved), /"Lemuria"/);
  assert.deepEqual(back.program, gone);
});

// Three kinds of program share these blocks (runtime/language/vocabulary.js
// KINDS): each kind's toolbox offers its own, and together they offer every block.
test("every block the toolbox offers is one Blockly can make, and every block type is offered", () => {
  const offered = new Set();
  const workspace = new Blockly.Workspace();
  try {
    for (const kind of Object.keys(KINDS)) {
      const own = new Set();
      for (const category of toolboxDefinition((text) => text, { kind }).contents) {
        assert.ok(category.contents.length > 0, category.name);
        for (const entry of category.contents) {
          const { kind: entryKind, ...json } = entry;
          assert.equal(entryKind, "block");
          const block = Blockly.serialization.blocks.append(json, workspace);
          offered.add(block.type);
          own.add(block.type);
        }
      }
      // A kind is offered none of another kind's own words.
      if (kind === "achievement") for (const type of ["oh_s_startWar", "oh_v_chance", "oh_s_ask", "oh_when_called"]) assert.equal(own.has(type), false, type);
      if (kind === "event") for (const type of ["oh_s_unlock", "oh_v_progress", "oh_s_setModStat", "oh_when_panel_button", "oh_when_achievement_unlocked"]) assert.equal(own.has(type), false, type);
      if (kind === "mod") for (const type of ["oh_s_unlock", "oh_s_happen", "oh_when_called"]) assert.equal(own.has(type), false, type);
    }
  } finally {
    workspace.dispose();
  }
  // Every block type but the one kept only so old programs still open.
  for (const json of allBlockJson()) if (json.type !== "oh_v_sharedGame") assert.ok(offered.has(json.type), json.type);
});

test("the theme is grey, flat and never purple", () => {
  const theme = blocklyTheme(Blockly);
  assert.equal(theme.name, "open-historia-achievements");
  const hueOf = (hex) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max === min) return null;
    const d = max - min;
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  };
  const colours = [ACCENT, ...Object.values(WORKSPACE_COLOURS), ...Object.values(BLOCK_FAMILIES).flatMap((family) => Object.values(family))];
  for (const colour of colours) {
    const hue = hueOf(colour);
    assert.ok(hue === null || hue < 250 || hue > 330, `${colour} is purple`);
  }
});

test("translated words move a block's slots and keep them all", () => {
  const german = (text) => (text === "regions held by {{country}}" ? "{{country}}: Regionen" : text);
  defineAchievementBlocks(Blockly, { translate: german });
  try {
    const workspace = new Blockly.Workspace();
    const block = workspace.newBlock("oh_v_regionCount");
    assert.equal(block.inputList[0].name, "COUNTRY");
    assert.match(block.toString(), /Regionen/);
    workspace.dispose();
  } finally {
    defineAchievementBlocks(Blockly, { translate: (text) => text });
  }
});

test("a picker shows the name of the value it holds", () => {
  setPickerData({ countries: ["France"] });
  const workspace = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load(programToBlocks(checked(program(on("game_start", { op: "if", cond: read("polityExists", { country: text("Atlantis") }), then: [unlock()], else: [] })))), workspace);
    const picker = workspace.getAllBlocks(false).find((block) => block.type === "oh_pick_country");
    assert.equal(picker.getFieldValue("VALUE"), "Atlantis");
    assert.equal(picker.getField("VALUE").getText(), "Atlantis");
  } finally {
    workspace.dispose();
  }
});
