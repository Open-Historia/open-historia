/*! Open Historia — "My blocks": tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/myBlocks.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { deleteMyBlock, loadMyBlocks, saveMyBlock, withMyBlock } from "./myBlocks.js";
import { checkProgram } from "./check.js";
import { parseProgramText } from "./text.js";

const storageOf = () => {
  const kept = new Map();
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
};

test("a block kept on the device is put into another program, under a free name, and the program still checks", () => {
  const storage = storageOf();
  const made = checkProgram(parseProgramText("var n = 0\nwhen turn {\n  bump(2)\n}\ndefine bump(by) {\n  n += by\n  if n < 10 {\n    bump(1)\n  }\n}", { kind: "mod" }).program, { kind: "mod" }).program;
  assert.deepEqual(saveMyBlock(made.blocks[0], "mod", storage).map((block) => block.name), ["bump"]);
  assert.deepEqual(loadMyBlocks(storage)[0].params, ["by"]);
  // Into a program that already has a block of that name: it comes in as bump2, and runs itself as bump2.
  const other = checkProgram(parseProgramText("var n = 0\nwhen turn {\n  bump()\n}\ndefine bump() {\n  n += 1\n}", { kind: "mod" }).program, { kind: "mod" }).program;
  const put = withMyBlock(other, loadMyBlocks(storage)[0]);
  assert.deepEqual(put.blocks.map((block) => block.name), ["bump", "bump2"]);
  assert.equal(put.blocks[1].do[1].then[0].name, "bump2");
  assert.equal(checkProgram(put, { kind: "mod" }).ok, true);
  assert.deepEqual(deleteMyBlock("bump", storage), []);
  // What is not a block is not offered; a browser that keeps nothing offers none.
  storage.setItem("oh:my-blocks", JSON.stringify([{ name: "<x>", do: [] }, 7]));
  assert.deepEqual(loadMyBlocks(storage), []);
  assert.deepEqual(loadMyBlocks({ getItem: () => { throw new Error("blocked"); } }), []);
});

// Review of 2026-12-08: a kept block with one bad input name lost that input, and every call's values moved to the wrong inputs.
test("a kept block with an input the checker would not take is refused whole, never offered with its inputs shifted", async () => {
  const { readMyBlock } = await import("./myBlocks.js");
  assert.equal(readMyBlock({ name: "move", params: ["dx", "<bad>", "dy"], do: [] }), null);
  assert.equal(readMyBlock({ name: "move", params: ["dx", "trigger"], do: [] }), null, "a word of the text form's own");
  assert.equal(readMyBlock({ name: "move", params: ["dx", "DX"], do: [] }), null, "two alike");
  assert.equal(readMyBlock({ name: "move", params: ["a", "b", "c", "d", "e"], do: [] }), null, "more than a block takes");
  assert.equal(readMyBlock({ name: "move", params: "dx", do: [] }), null);
  assert.equal(readMyBlock({ name: "if", params: [], do: [] }), null);
  assert.deepEqual(readMyBlock({ name: "move", params: ["dx", "dy"], do: [] }).params, ["dx", "dy"]);
  assert.deepEqual(readMyBlock({ name: "move", do: [] }).params, []);
  const storage = storageOf();
  storage.setItem("oh:my-blocks", JSON.stringify([{ name: "move", params: ["dx", "<bad>", "dy"], do: [] }, { name: "hop", params: [], do: [] }]));
  assert.deepEqual(loadMyBlocks(storage).map((block) => block.name), ["hop"]);
});

test("a kept block put into a program takes a name free in any case, and one the checker takes however long", async () => {
  const { freeBlockName, readMyBlock } = await import("./myBlocks.js");
  const program = checkProgram(parseProgramText("when turn {\n  Bump()\n}\ndefine Bump() {\n  message(\"b\")\n}", { kind: "mod" }).program, { kind: "mod" }).program;
  const kept = readMyBlock({ name: "bump", params: [], do: [{ op: "runBlock", name: "Bump" }], kind: "mod" });
  const put = withMyBlock(program, kept);
  assert.deepEqual(put.blocks.map((block) => block.name), ["Bump", "bump2"], "Bump and bump are one name to the checker");
  assert.equal(put.blocks[1].do[0].name, "bump2", "its call of itself, in another case, follows it");
  assert.equal(checkProgram(put, { kind: "mod" }).ok, true);
  // A name as long as names go: the number takes the place of its last letters, and the name still checks.
  const long = "a".repeat(32);
  const next = freeBlockName(long, [long]);
  assert.equal(next.length, 32);
  assert.equal(next, `${"a".repeat(31)}2`);
  assert.equal(freeBlockName(long, [long, next]), `${"a".repeat(31)}3`);
  const many = Array.from({ length: 20 }, (_, at) => (at ? `${"a".repeat(32 - String(at + 1).length)}${at + 1}` : long));
  const twentyFirst = freeBlockName(long, many);
  assert.equal(twentyFirst, `${"a".repeat(30)}21`);
  const named = withMyBlock({ format: "oh-mod-program", version: 1, variables: [], scripts: [{ when: { trigger: "turn" }, do: [{ op: "runBlock", name: long }] }], blocks: [{ name: long, params: [], do: [] }] }, { name: long, params: [], do: [], kind: "mod" });
  assert.equal(checkProgram(named, { kind: "mod" }).ok, true, JSON.stringify(checkProgram(named, { kind: "mod" }).problems));
});

// Review of 2026-12-08: "Add to this program" in the text view printed the whole program anew over
// the player's text, and dropped what did not read yet.
test("a kept block put into a program written as text goes at the end of the text as it stands", async () => {
  const { textWithMyBlock } = await import("./myBlocks.js");
  const program = checkProgram(parseProgramText("var n = 0\nwhen turn {\n  n += 1\n}", { kind: "mod" }).program, { kind: "mod" }).program;
  const unread = "var n = 0\nwhen turn {\n  n += \n";
  const kept = { name: "bump", params: ["by"], do: [{ op: "changeVar", name: "n", by: { op: "param", name: "by" } }] };
  const text = textWithMyBlock(unread, program, kept);
  assert.ok(text.startsWith("var n = 0\nwhen turn {\n  n +="), "what the player wrote is kept, as written");
  assert.match(text, /define bump\(by\) \{\n {2}n \+= by\n\}\n$/u);
  // Once the player's text reads, the whole reads back with the block in it.
  const fixed = textWithMyBlock("var n = 0\nwhen turn {\n  n += 1\n}", program, kept);
  const back = checkProgram(parseProgramText(fixed, { kind: "mod" }).program, { kind: "mod" });
  assert.equal(back.ok, true, JSON.stringify(back.problems));
  assert.deepEqual(back.program.blocks.map((block) => block.name), ["bump"]);
  // A block that cannot go in leaves the text alone.
  assert.equal(textWithMyBlock(unread, program, { name: "<bad>", params: [], do: [] }), unread);
});
