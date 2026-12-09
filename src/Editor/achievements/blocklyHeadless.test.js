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
import { CLIPBOARD_KEY, CLIPBOARD_MOST, allowedBlockTypes, blockTypesIn, checkPaste, copyOfBlock, pasteBlocks, readClipboard, removeWholeBlock, writeClipboard } from "./blockClipboard.js";
import { parseProgramText } from "../../runtime/language/text.js";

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

// --- Copy and paste (blockClipboard.js) --------------------------------------------

const memoryStorage = () => {
  const kept = new Map();
  return { getItem: (key) => (kept.has(key) ? kept.get(key) : null), setItem: (key, value) => kept.set(key, String(value)), kept };
};
const programOf = (source, kind) => {
  const parsed = parseProgramText(source, { kind });
  assert.equal(parsed.ok, true, parsed.error?.message);
  return parsed.program;
};
const workspaceOf = (checkedProgram) => {
  const workspace = new Blockly.Workspace();
  Blockly.serialization.workspaces.load(programToBlocks(checkedProgram), workspace);
  return workspace;
};
const programIn = (workspace, kind, variables = []) => blocksToProgram(Blockly.serialization.workspaces.save(workspace), { variables, kind });

test("a script copied in one workspace is pasted whole into another, through the device's own keeping", () => {
  setPickerData({ kind: "stage", sprites: ["Badge", "Page"] });
  const source = programOf('when sprite appeared (s) if s.sprite == "Page" {\n  attachTo("Badge", "Page")\n  if spriteShown("Badge") {\n    sendToMods(join("open ", attachedTo("Badge")))\n  } else {\n    hide("Badge")\n  }\n  scrollWith("Badge", "Page")\n  detach("Badge")\n}', "stage");
  const first = workspaceOf(source);
  const second = workspaceOf(programOf('when green flag {\n  show("Other")\n}', "stage"));
  const storage = memoryStorage();
  try {
    const hat = first.getTopBlocks(false)[0];
    const copy = copyOfBlock(Blockly, hat, { kind: "stage" });
    assert.equal(writeClipboard(copy, storage), true);
    assert.ok(storage.kept.get(CLIPBOARD_KEY).length > 100);
    // Another workspace, as another sprite's or another mod's is; the copy read from the device.
    const kept = readClipboard(storage);
    const pasted = pasteBlocks(Blockly, second, kept, { kind: "stage", at: { x: 300, y: 200 } });
    assert.equal(pasted.ok, true, pasted.reason);
    const back = programIn(second, "stage");
    assert.equal(back.loose, 0);
    assert.equal(back.unknown, 0);
    assert.equal(back.program.scripts.length, 2);
    assert.deepEqual(back.program.scripts.find((script) => script.when.trigger === "sprite_appeared"), source.scripts[0], "the script arrives as it was written");
    // Pasted twice, it is there twice: the copy is not used up.
    assert.equal(pasteBlocks(Blockly, second, kept, { kind: "stage" }).ok, true);
    assert.equal(programIn(second, "stage").program.scripts.length, 3);

    // A block from the middle of a stack takes what is inside it and what is under it, not what is above.
    const middle = first.getAllBlocks(false).find((block) => block.type === "oh_s_if_else" || block.type === "oh_s_if");
    const part = copyOfBlock(Blockly, middle, { kind: "stage" });
    const types = blockTypesIn(part.blocks[0]);
    assert.ok(types.includes("oh_s_sendToMods") && types.includes("oh_s_scrollWith") && types.includes("oh_s_detach"), types.join(" "));
    assert.equal(types.includes("oh_s_attachTo"), false);
    // A menu inside a block stands for the block it sits in.
    const shadow = first.getAllBlocks(false).find((block) => block.isShadow() && block.getParent()?.type === "oh_s_detach");
    assert.equal(copyOfBlock(Blockly, shadow, { kind: "stage" }).blocks[0].type, "oh_s_detach");
    // Cut: copied, then gone with everything under it.
    const before = first.getAllBlocks(false).length;
    assert.equal(removeWholeBlock(Blockly, middle), true);
    assert.ok(first.getAllBlocks(false).length < before);
    assert.deepEqual(programIn(first, "stage").program.scripts[0].do.map((step) => step.op), ["attachTo"]);
  } finally {
    first.dispose();
    second.dispose();
  }
});

test("a paste is refused whole when a block is not the program's kind's, or not a block at all", () => {
  setPickerData({ kind: "stage", sprites: ["Badge"] });
  const stage = workspaceOf(programOf('when green flag {\n  show("Badge")\n}', "stage"));
  const achievement = new Blockly.Workspace();
  try {
    const copy = copyOfBlock(Blockly, stage.getTopBlocks(false)[0], { kind: "stage" });
    const refused = pasteBlocks(Blockly, achievement, copy, { kind: "achievement" });
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, "wrong-kind");
    assert.ok(refused.types.includes("oh_s_show") && refused.types.includes("oh_when_green_flag"));
    assert.equal(achievement.getAllBlocks(false).length, 0, "nothing was made");
    // A type no version of the game has (a copy from a newer one, or a file somebody wrote).
    const strange = { format: "oh-blocks", version: 1, kind: "achievement", blocks: [{ type: "oh_s_unlock", next: { block: { type: "oh_s_launchRocket" } } }] };
    assert.deepEqual(checkPaste(Blockly, strange, { kind: "achievement" }), { ok: false, reason: "unknown-block", types: ["oh_s_launchRocket"] });
    assert.equal(pasteBlocks(Blockly, achievement, strange, { kind: "achievement" }).ok, false);
    assert.equal(achievement.getAllBlocks(false).length, 0);
    assert.equal(pasteBlocks(Blockly, achievement, null, { kind: "achievement" }).reason, "empty");
    // What the device keeps is read strictly, and a copy too large is not kept.
    const storage = memoryStorage();
    storage.setItem(CLIPBOARD_KEY, "{not json");
    assert.equal(readClipboard(storage), null);
    storage.setItem(CLIPBOARD_KEY, JSON.stringify({ format: "something else", blocks: [{ type: "oh_s_unlock" }] }));
    assert.equal(readClipboard(storage), null);
    assert.equal(writeClipboard({ format: "oh-blocks", version: 1, kind: "", blocks: [{ type: "oh_s_note", fields: { TEXT: "x".repeat(CLIPBOARD_MOST) } }] }, storage), false);
    assert.equal(readClipboard({ getItem: () => { throw new Error("no storage"); } }), null);
    // What is common to every kind goes anywhere.
    const plain = { format: "oh-blocks", version: 1, kind: "stage", blocks: [{ type: "oh_s_if", inputs: {} }] };
    for (const kind of Object.keys(KINDS)) assert.equal(checkPaste(Blockly, plain, { kind }).ok, true, kind);
    // A copy of more blocks than are looked at is refused, never let through on the blocks that were:
    // here a stage block hides after 7000 plain ones, in one stack and spread over two.
    const stack = (count, last) => {
      let state = { type: last };
      for (let at = 0; at < count; at += 1) state = { type: "oh_s_if", inputs: {}, next: { block: state } };
      return state;
    };
    const long = { format: "oh-blocks", version: 1, kind: "stage", blocks: [stack(7000, "oh_s_show")] };
    assert.deepEqual(checkPaste(Blockly, long, { kind: "achievement" }), { ok: false, reason: "too-large", types: [] });
    const spread = { format: "oh-blocks", version: 1, kind: "stage", blocks: [stack(3500, "oh_s_if"), stack(3500, "oh_s_show")] };
    assert.equal(checkPaste(Blockly, spread, { kind: "achievement" }).reason, "too-large", "the budget is the whole copy's, not each stack's");
    assert.equal(pasteBlocks(Blockly, achievement, long, { kind: "achievement" }).reason, "too-large");
    assert.equal(achievement.getAllBlocks(false).length, 0);
  } finally {
    stage.dispose();
    achievement.dispose();
  }
});

test("every block a kind's toolbox offers is one a paste into that kind accepts", () => {
  for (const kind of Object.keys(KINDS)) {
    const allowed = allowedBlockTypes(kind);
    for (const category of toolboxDefinition((text) => text, { kind }).contents) {
      for (const entry of category.contents) {
        for (const type of blockTypesIn(entry)) assert.ok(allowed.has(type), `${kind}: ${type}`);
      }
    }
  }
});

test("a block of one's own pasted where one of its name is already comes in under a free name, calls of itself too", () => {
  setPickerData({ kind: "mod" });
  const source = programOf('var n = 0\nwhen turn {\n  hop(2)\n}\ndefine hop(times) {\n  n += times\n  if n < 10 {\n    hop(1)\n  }\n}', "mod");
  const workspace = workspaceOf(source);
  try {
    const hat = workspace.getTopBlocks(false).find((block) => block.type === "oh_define");
    const copy = copyOfBlock(Blockly, hat, { kind: "mod" });
    const pasted = pasteBlocks(Blockly, workspace, copy, { kind: "mod" });
    assert.equal(pasted.ok, true, pasted.reason);
    assert.deepEqual(pasted.renamed, [{ from: "hop", to: "hop2" }]);
    const back = programIn(workspace, "mod", source.variables);
    assert.deepEqual(back.program.blocks.map((block) => block.name).sort(), ["hop", "hop2"]);
    const copied = back.program.blocks.find((block) => block.name === "hop2");
    assert.equal(copied.do[1].then[0].name, "hop2", "the pasted block runs itself, not the one that was there");
    assert.equal(back.program.scripts[0].do[0].name, "hop", "the script still runs the first");
    // Pasted where its name is free, it keeps it.
    const other = new Blockly.Workspace();
    try {
      assert.deepEqual(pasteBlocks(Blockly, other, copy, { kind: "mod" }).renamed, []);
    } finally {
      other.dispose();
    }
  } finally {
    workspace.dispose();
  }
});
