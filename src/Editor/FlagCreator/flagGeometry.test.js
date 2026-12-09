/*! Open Historia — the flag creator: transform tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Editor/FlagCreator/flagGeometry.test.js

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { initSync, FlagEditor } from "./wasm/flagcraft.js";
import { KEEP_ASPECT, layerBox, resizePatch, rotateValue } from "./flagGeometry.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
initSync({ module: fs.readFileSync(path.join(HERE, "wasm/flagcraft_bg.wasm")) });

const run = (editor, cmd) => {
  const reply = JSON.parse(editor.apply(JSON.stringify(cmd)));
  assert.equal(reply.ok, true, `${JSON.stringify(cmd)}: ${reply.error}`);
  return reply;
};
const layerOf = (reply, id) => reply.state.doc.layers.find((l) => l.id === id);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} is not ${b}`);

// The owner's flag of 2026-12-08: a cross with a seven-pointed star, freshly added (so unturned).
// The core leaves `rot` out of an unturned layer's JSON; the canvas read it as a number and every
// resize became NaN, which JSON writes as null and the core ignores.
test("the core leaves rot out of an unturned layer, and the box reads it as 0", () => {
  const editor = new FlagEditor(2, 3);
  const star = run(editor, { cmd: "add", kind: "star", size: 200 });
  const layer = layerOf(star, star.state.selection[0]);
  assert.equal("rot" in layer, false);
  assert.equal(layerBox(layer).rot, 0);
});

test("a handle resizes every kind of layer, unturned or turned", () => {
  const editor = new FlagEditor(2, 3);
  run(editor, { cmd: "template", id: "blank" });
  const ids = {};
  for (const kind of ["rect", "ellipse", "polygon", "star"]) ids[kind] = run(editor, { cmd: "add", kind, size: 160 }).state.selection[0];
  ids.symbol = run(editor, { cmd: "add", kind: "symbol", symbol: "laurel", size: 160 }).state.selection[0];
  ids.text = run(editor, { cmd: "add", kind: "text", text: "UNITAS" }).state.selection[0];
  const a = run(editor, { cmd: "add", kind: "rect", size: 100 }).state.selection[0];
  const b = run(editor, { cmd: "add", kind: "ellipse", x: 500, size: 100 }).state.selection[0];
  ids.path = run(editor, { cmd: "boolean", ids: [a, b], op: "unite" }).state.selection[0];
  const imported = run(editor, { cmd: "import", svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g><rect width="10" height="10" fill="red" style="mix-blend-mode:normal"/><circle cx="5" cy="5" r="3" fill="#fff" opacity="0.5"/></g></svg>' });
  ids.import = imported.state.selection[0];

  for (const [name, id] of Object.entries(ids)) {
    for (const rot of [0, 30]) {
      let reply = run(editor, { cmd: "set", ids: [id], patch: { rot } });
      const before = layerOf(reply, id);
      // Drag the right-hand side handle 40 units outwards along the layer's own x axis.
      const r = (rot * Math.PI) / 180;
      const edge = { x: before.x + Math.cos(r) * (before.w / 2 + 40), y: before.y + Math.sin(r) * (before.w / 2 + 40) };
      const patch = resizePatch(before, 1, 0, edge);
      for (const v of Object.values(patch)) assert.ok(Number.isFinite(v), `${name} at ${rot}°: ${JSON.stringify(patch)}`);
      reply = run(editor, { cmd: "set", ids: [id], patch, gesture: `resize-${name}-${rot}` });
      run(editor, { cmd: "endGesture" });
      const after = layerOf(reply, id);
      near(after.w, before.w + 40, `${name} at ${rot}° widens`);
      near(after.h, before.h, `${name} at ${rot}° keeps its height`);
      // The opposite side stays where it was.
      const leftBefore = { x: before.x - Math.cos(r) * before.w / 2, y: before.y - Math.sin(r) * before.w / 2 };
      const leftAfter = { x: after.x - Math.cos(r) * after.w / 2, y: after.y - Math.sin(r) * after.w / 2 };
      near(leftAfter.x, leftBefore.x, `${name} at ${rot}°: the far side holds (x)`);
      near(leftAfter.y, leftBefore.y, `${name} at ${rot}°: the far side holds (y)`);
    }
  }
});

test("corners keep the ratio when asked, and Alt resizes about the centre", () => {
  const layer = { kind: "star", x: 100, y: 100, w: 50, h: 40 };
  const kept = resizePatch(layer, 1, 1, { x: 175, y: 140 }, { keepRatio: true });
  near(kept.w / kept.h, 50 / 40, "ratio");
  near(kept.x - kept.w / 2, 75, "the opposite corner holds");
  const free = resizePatch(layer, 1, 1, { x: 175, y: 140 });
  assert.deepEqual([free.w, free.h], [100, 60]);
  const centred = resizePatch(layer, 1, 0, { x: 150, y: 100 }, { fromCenter: true });
  assert.deepEqual(centred, { x: 100, y: 100, w: 100, h: 40 });
  const flipped = resizePatch(layer, 1, 0, { x: 40, y: 100 });
  assert.equal(flipped.w, 35, "dragged past the far side, it grows the other way");
  assert.ok(KEEP_ASPECT.has("symbol") && !KEEP_ASPECT.has("rect"));
});

test("the rotate handle turns, in 15° steps with Shift", () => {
  const layer = { x: 0, y: 0, w: 10, h: 10 };
  assert.equal(rotateValue(layer, { x: 10, y: 0 }), 90);
  assert.equal(rotateValue(layer, { x: 10, y: -3 }, { steps: true }), 75);
  assert.equal(rotateValue(layer, { x: 0, y: 10 }), -180);
});
