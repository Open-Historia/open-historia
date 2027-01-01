/*! Open Historia — tests: the mod editor's memory and its sprites board's edits © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/mods/stageEdits.test.js
//
// Review of 2026-12-08: text that did not read yet was lost when the mod editor
// switched section; drafts outlived "Take the sprites away" and came back in a
// new stage; and a game button nobody changed became one of the mod's parts when
// its costume was clicked, or its editor opened on its own script.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { createEditorMemory, partsWith, untouchedPart } from "./stageEdits.js";
import { DEFAULT_PART_PROGRAM } from "../../../runtime/language/stageEngine.js";
import { checkProgram } from "../../../runtime/language/check.js";

test("drafts are kept by the mod editor, across its sections, and the sprites taken away take theirs with them", () => {
  const memory = createEditorMemory();
  memory.draftOf("program:main").set({ text: "when turn {\n  message(" });
  memory.draftOf("stage:sprite-1").set({ text: "when green flag {\n  goTo(" });
  memory.draftOf("stage:screen").set({ text: "when frame {" });
  memory.spriteIds = [1, 2];
  memory.partVersions.set("hud.date", 3);
  // A section closed and opened again: the same memory, the same drafts.
  assert.deepEqual(memory.draftOf("stage:sprite-1").get(), { text: "when green flag {\n  goTo(" });
  assert.deepEqual(memory.draftOf("program:main").get(), { text: "when turn {\n  message(" });
  // Take the sprites away: every draft of the board goes, and its editors' keys; the programs' stay.
  memory.forgetStage();
  assert.equal(memory.draftOf("stage:sprite-1").get(), null);
  assert.equal(memory.draftOf("stage:screen").get(), null);
  assert.deepEqual([memory.spriteIds, memory.partVersions.size], [[], 0]);
  assert.deepEqual(memory.draftOf("program:main").get(), { text: "when turn {\n  message(" });
  memory.draftOf("program:main").set(null);
  assert.equal(memory.drafts.size, 0);
});

test("a game button nobody changed becomes a part of the mod only by a change that makes it differ", () => {
  const parts = [];
  // Its only costume clicked (the game's own look): nothing.
  assert.equal(partsWith(parts, "hud.date", { costumes: [], costume: 1 }), parts);
  // Its editor opened on its own script, read back by the text or blocks editor: nothing.
  const reread = checkProgram(DEFAULT_PART_PROGRAM, { kind: "stage" }).program;
  assert.equal(partsWith(parts, "hud.date", { program: reread }), parts);
  assert.equal(partsWith(parts, "hud.date", { program: JSON.parse(JSON.stringify(DEFAULT_PART_PROGRAM)) }), parts);
  // A real change: moved.
  const moved = partsWith(parts, "hud.date", { x: 10 });
  assert.deepEqual(moved, [{ ...untouchedPart("hud.date"), x: 10 }]);
  // Once a part, its every change is kept, even back to the game's own values.
  assert.deepEqual(partsWith(moved, "hud.date", { x: 0 })[0].x, 0);
});

test("the editors keep their drafts in the mod editor's memory, and the text editor's first reading changes nothing", () => {
  const read = (name) => fs.readFileSync(new URL(name, import.meta.url), "utf8");
  const stage = read("./StageEditor.jsx");
  const editor = read("./ModEditor.jsx");
  const program = fs.readFileSync(new URL("../../../Editor/language/ProgramEditor.jsx", import.meta.url), "utf8");
  assert.ok(editor.includes("const [memory] = useState(createEditorMemory)"), "one set of drafts per editing session");
  assert.ok(editor.includes("<StageSection memory={memory}"), "the board's drafts live in the mod editor");
  assert.ok(editor.includes("draft={memory.draftOf(`program:${program.id}`)}"), "so do the programs'");
  assert.equal(/useRef\(new Map\(\)\)/.test(stage), false, "the board keeps no drafts of its own that die with it");
  assert.equal((stage.match(/kept\.forgetStage\(\)/g) ?? []).length, 2, "taking the sprites away, and giving them again, forget the old drafts");
  assert.ok(program.includes("if (!next.parseError && typed.current) onChange?.("), "a reading is handed on only once the player has typed");
  assert.ok(program.includes("textWithMyBlock(text, program, kept)"), "a kept block goes into the text as written");
});
