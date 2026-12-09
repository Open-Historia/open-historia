/*! Open Historia — the flag creator's drawing tools: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Editor/FlagCreator/flagCreatorTools.test.js
//
// The drawing tools as FlagCanvas.jsx drives them: the maths of flagTools.js,
// and the commands each tool sends, through the shipped WebAssembly. And the
// flags the creator saved before the tools came, opening and saving again
// byte for byte.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { initSync, FlagEditor, catalog } from "./wasm/flagcraft.js";
import { readFlagDesign, designOfCreatorSvg } from "../../../server/flagFile.js";
import {
  TOOLS, spaceIsForHand, anchorsOf, boxScale, constrainAngle, fitView, idsInMarquee, isTyping, lineEnds, nodesPathD, penNodes, penPathD,
  shapeBox, stepZoom, strokeCloses, thinPoints, toolForKey, unionBox, withGroups, zoomAbout,
} from "./flagTools.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
initSync({ module: fs.readFileSync(path.join(HERE, "wasm/flagcraft_bg.wasm")) });
const CATALOG = JSON.parse(catalog());

const loadFonts = (editor) => {
  for (const family of CATALOG.fonts) {
    for (const face of family.faces) {
      face.files.forEach((file, index) => editor.loadFont(face.key, index, fs.readFileSync(path.join(ROOT, "public/flagcraft/fonts", file))));
    }
  }
};
const run = (editor, cmd) => {
  const reply = JSON.parse(editor.apply(JSON.stringify(cmd)));
  assert.equal(reply.ok, true, `${JSON.stringify(cmd)}: ${reply.error}`);
  return reply;
};
const refused = (editor, cmd) => assert.equal(JSON.parse(editor.apply(JSON.stringify(cmd))).ok, false, JSON.stringify(cmd));
const layerOf = (reply, id) => reply.state.doc.layers.find((l) => l.id === id);
const near = (a, b, msg, tol = 0.05) => assert.ok(Math.abs(a - b) < tol, `${msg}: ${a} is not ${b}`);

test("flags saved before the drawing tools open and save again byte for byte", () => {
  const { flags } = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures/v1-flags.json"), "utf8"));
  assert.ok(flags.length >= 15);
  for (const { name, svg } of flags) {
    const editor = FlagEditor.open(svg);
    loadFonts(editor);
    assert.equal(editor.exportSvg(), svg, name);
    assert.match(svg, /<metadata id="oh-flag">\{"format":"oh-flag","version":1,/, name);
    // And a flag file made of it (the community hub's) still reads as version 1.
    const design = designOfCreatorSvg(svg);
    if (design.ok) assert.equal(design.design.version, 1, name);
    else assert.equal(design.code, "imported-artwork", name);
  }
});

test("each tool has a name, a hint and at most one key; keys are ignored while typing", () => {
  const ids = TOOLS.map((t) => t.id);
  assert.deepEqual(ids, ["select", "direct", "rect", "ellipse", "polygon", "star", "line", "pen", "pencil", "eyedropper", "hand"]);
  for (const t of TOOLS) assert.ok(t.label && t.hint.endsWith("."), t.id);
  const keys = TOOLS.map((t) => t.key).filter(Boolean);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(toolForKey({ key: "M" }), "rect");
  assert.equal(toolForKey({ key: "\\" }), "line");
  assert.equal(toolForKey({ key: "p", ctrlKey: true }), null, "Ctrl+P is not the pen");
  assert.equal(toolForKey({ key: "q" }), null);
  assert.equal(isTyping({ tagName: "INPUT" }), true);
  assert.equal(isTyping({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isTyping({ tagName: "DIV" }), false);
});

test("shape and line maths: Shift keeps proportions and 45° steps, Alt draws from the centre", () => {
  assert.deepEqual(shapeBox({ x: 10, y: 10 }, { x: 50, y: 30 }), { x: 30, y: 20, w: 40, h: 20 });
  assert.deepEqual(shapeBox({ x: 10, y: 10 }, { x: 50, y: 30 }, { square: true }), { x: 30, y: 30, w: 40, h: 40 });
  assert.deepEqual(shapeBox({ x: 10, y: 10 }, { x: -30, y: 30 }, { square: true }), { x: -10, y: 30, w: 40, h: 40 }, "a square dragged up-left");
  assert.deepEqual(shapeBox({ x: 100, y: 100 }, { x: 130, y: 110 }, { fromCenter: true }), { x: 100, y: 100, w: 60, h: 20 });
  const c = constrainAngle({ x: 0, y: 0 }, { x: 10, y: 9 });
  near(c.x, c.y, "45°");
  const [a, b] = lineEnds({ x: 100, y: 100 }, { x: 150, y: 104 }, { constrain: true, fromCenter: true });
  near(a.y, 100, "level");
  near(b.y, 100, "level");
  near(a.x, 100 - Math.hypot(50, 4), "through the centre");
});

test("multi-selection scaling, marquee, groups and the view", () => {
  assert.deepEqual(unionBox([[0, 0, 10, 10], null, [5, -5, 20, 8]]), [0, -5, 20, 10]);
  assert.deepEqual(boxScale([0, 0, 100, 50], 1, 0, { x: 150, y: 25 }), { sx: 1.5, sy: 1, ox: 0, oy: 25 });
  assert.deepEqual(boxScale([0, 0, 100, 50], -1, -1, { x: -100, y: -25 }, { keepRatio: true }), { sx: 2, sy: 2, ox: 100, oy: 50 });
  assert.deepEqual(boxScale([0, 0, 100, 50], 1, 0, { x: 150, y: 0 }, { fromCenter: true }), { sx: 2, sy: 1, ox: 50, oy: 25 });
  const boxes = [{ id: "a", bounds: [0, 0, 10, 10] }, { id: "b", bounds: [50, 50, 60, 60] }];
  assert.deepEqual(idsInMarquee(boxes, { x: 12, y: 12 }, { x: 5, y: 5 }), ["a"]);
  assert.deepEqual(idsInMarquee(boxes, { x: -1, y: -1 }, { x: 70, y: 70 }), ["a", "b"]);
  const layers = [{ id: "a", group: "g1" }, { id: "b" }, { id: "c", group: "g1" }];
  assert.deepEqual(withGroups(["c"], layers), ["a", "c"]);
  assert.deepEqual(withGroups(["b"], layers), ["b"]);
  const fit = fitView({ w: 940, h: 640 }, 900, 600);
  assert.deepEqual(fit, { zoom: 1, x: 20, y: 20 });
  const zoomed = zoomAbout(fit, 2, { x: 470, y: 320 });
  assert.deepEqual(zoomed, { zoom: 2, x: -430, y: -280 }, "the flag's centre stays under the pointer");
  assert.equal(stepZoom(1, 1), 1.5);
  assert.equal(stepZoom(1, -1), 0.75);
});

test("rectangle, ellipse, polygon and star tools: one undo step per shape drawn", () => {
  const editor = new FlagEditor(2, 3);
  for (const [kind, extra] of [["rect", { corner: 0.25 }], ["ellipse", {}], ["polygon", { sides: 5 }], ["star", { points: 7, inner: 0.5 }]]) {
    const gesture = `draw-${kind}`;
    const start = { x: 100, y: 100 };
    let box = shapeBox(start, { x: 120, y: 110 });
    const added = run(editor, { cmd: "add", kind, ...box, fill: "#1f6b45", stroke: "#000000", strokeWidth: 3, ...extra, gesture });
    const id = added.state.selection[0];
    for (const to of [{ x: 200, y: 160 }, { x: 260, y: 220 }]) {
      box = shapeBox(start, to, { square: true });
      run(editor, { cmd: "set", ids: [id], patch: box, gesture });
    }
    // Up arrow while drawing a star or polygon: one more point.
    if (kind === "star") run(editor, { cmd: "set", ids: [id], patch: { points: 8 }, gesture });
    const done = run(editor, { cmd: "endGesture" });
    const l = layerOf(done, id);
    assert.deepEqual([l.kind, l.x, l.y, l.w, l.h], [kind, 180, 180, 160, 160], kind);
    assert.equal(l.strokeWidth, 3);
    if (kind === "star") assert.equal(l.points, 8);
    if (kind === "polygon") assert.equal(l.sides, 5);
    if (kind === "rect") assert.equal(l.corner, 0.25);
    const undone = run(editor, { cmd: "undo" });
    assert.equal(layerOf(undone, id), undefined, `${kind}: one undo removes the drawing`);
    run(editor, { cmd: "redo" });
  }
});

test("line tool: drawn live as one step, outline only, hit along its length", () => {
  const editor = new FlagEditor(2, 3);
  const gesture = "line-1";
  let [a, b] = lineEnds({ x: 100, y: 300 }, { x: 140, y: 303 });
  const added = run(editor, { cmd: "addPath", nodes: penNodes([{ p: a }, { p: b }], false), stroke: "#ce1126", strokeWidth: 8, gesture });
  const id = added.state.selection[0];
  [a, b] = lineEnds({ x: 100, y: 300 }, { x: 600, y: 310 }, { constrain: true });
  run(editor, { cmd: "setNodes", id, nodes: penNodes([{ p: a }, { p: b }], false), gesture });
  const done = run(editor, { cmd: "endGesture" });
  const l = layerOf(done, id);
  assert.deepEqual([l.kind, l.fill, l.stroke, l.strokeWidth], ["path", "none", "#ce1126", 8]);
  near(l.w, Math.hypot(500, 10), "Shift made it level");
  assert.equal(editor.hit(350, 302), id);
  assert.notEqual(editor.hit(350, 340), id);
  run(editor, { cmd: "undo" });
  assert.equal(JSON.parse(editor.state()).state.doc.layers.length, 1, "one step");
});

test("pen tool: corners and curves, closed on the first point, saved and opened again", () => {
  const editor = new FlagEditor(2, 3);
  const anchors = [
    { p: { x: 300, y: 100 } },
    { p: { x: 500, y: 300 }, in: { x: 500, y: 200 }, out: { x: 500, y: 400 } },
    { p: { x: 300, y: 500 } },
  ];
  assert.match(penPathD(anchors, true), /^M300 100C300 100 500 200 500 300C500 400 300 500 300 500L300 100Z$/);
  const reply = run(editor, { cmd: "addPath", nodes: penNodes(anchors, true), fill: "#0038a8" });
  const id = reply.state.selection[0];
  const nodes = JSON.parse(editor.nodes(id));
  const back = anchorsOf(nodes.subpaths[0]);
  assert.equal(nodes.subpaths[0].closed, true);
  assert.equal(back.length, 3);
  assert.equal(back[1].smooth, true, "a dragged point is smooth");
  near(back[1].out.y, 400, "its handle");
  assert.ok(nodesPathD(nodes).endsWith("Z"));
  assert.equal(editor.hit(400, 300), id, "a closed pen path is filled");
  const svg = editor.exportSvg();
  const reopened = FlagEditor.open(svg);
  assert.equal(reopened.exportSvg(), svg);
  // An open pen path: no fill unless asked; too few points, refused.
  const open = run(editor, { cmd: "addPath", nodes: penNodes(anchors.slice(0, 2), false) });
  assert.equal(layerOf(open, open.state.selection[0]).fill, "none");
  refused(editor, { cmd: "addPath", nodes: penNodes(anchors.slice(0, 1), false) });
});

test("pencil tool: a hand-drawn stroke thinned, smoothed and closed when it ends at its start", () => {
  const editor = new FlagEditor(2, 3);
  const raw = Array.from({ length: 400 }, (_, i) => {
    const t = (i / 399) * Math.PI * 2;
    return { x: 450 + Math.cos(t) * 200 + (i % 3) * 0.4, y: 300 + Math.sin(t) * 150 };
  });
  const points = thinPoints(raw, 3);
  assert.ok(points.length < raw.length && points.length > 100);
  assert.equal(strokeCloses(points, 10), true);
  const reply = run(editor, { cmd: "freehand", points: points.map((p) => [p.x, p.y]), closed: true, fill: "#fcd116" });
  const id = reply.state.selection[0];
  const l = layerOf(reply, id);
  near(l.w, 400, "as wide as drawn", 4);
  near(l.h, 300, "as tall as drawn", 4);
  const count = JSON.parse(editor.nodes(id)).subpaths[0].anchors.length;
  assert.ok(count <= 16, `${points.length} points smoothed into ${count} anchors`);
  assert.equal(editor.hit(450, 300), id, "closed and filled");
});

test("point editing: move a point, turn a handle, add, smooth, corner and delete points", () => {
  const editor = new FlagEditor(2, 3);
  const id = run(editor, { cmd: "add", kind: "star", x: 450, y: 300, w: 300, h: 300 }).state.selection[0];
  refused(editor, { cmd: "moveNodes", id: "nope", nodes: [[0, 0]], dx: 5, dy: 5 });
  run(editor, { cmd: "toPath", ids: [id] });
  const first = anchorsOf(JSON.parse(editor.nodes(id)).subpaths[0]);
  assert.equal(first.length, 10, "a five-point star has ten points");
  for (let k = 1; k <= 8; k += 1) run(editor, { cmd: "moveNodes", id, nodes: [[0, 0]], dx: 5 * k, dy: 0, gesture: "drag-node" });
  run(editor, { cmd: "endGesture" });
  const moved = anchorsOf(JSON.parse(editor.nodes(id)).subpaths[0]);
  near(moved[0].p.x, first[0].p.x + 40, "dragged 40 across, without drift");
  near(moved[3].p.x, first[3].p.x, "the others stay");
  const hit = JSON.parse(editor.nearest(id, (first[0].p.x + first[1].p.x) / 2, (first[0].p.y + first[1].p.y) / 2));
  run(editor, { cmd: "insertNode", id, segment: hit.segment, t: hit.t });
  assert.equal(anchorsOf(JSON.parse(editor.nodes(id)).subpaths[0]).length, 11);
  run(editor, { cmd: "smoothNode", id, node: [0, 2], smooth: true });
  let a = anchorsOf(JSON.parse(editor.nodes(id)).subpaths[0])[2];
  assert.equal(a.smooth, true);
  run(editor, { cmd: "moveHandle", id, node: [0, 2], out: true, x: a.p.x + 20, y: a.p.y, gesture: "h" });
  a = anchorsOf(JSON.parse(editor.nodes(id)).subpaths[0])[2];
  near(a.in.y, a.p.y, "the other handle stays in line");
  assert.ok(a.in.x < a.p.x);
  run(editor, { cmd: "moveHandle", id, node: [0, 2], out: false, x: a.p.x, y: a.p.y - 30, independent: true, gesture: "h2" });
  a = anchorsOf(JSON.parse(editor.nodes(id)).subpaths[0])[2];
  assert.equal(a.smooth, false, "Alt breaks the handles apart");
  near(a.out.x, a.p.x + 20, "the out handle stays where it was", 0.1);
  run(editor, { cmd: "smoothNode", id, node: [0, 2], smooth: false });
  a = anchorsOf(JSON.parse(editor.nodes(id)).subpaths[0])[2];
  assert.deepEqual([a.in, a.out], [a.p, a.p], "a corner has no handles");
  run(editor, { cmd: "deleteNodes", id, nodes: [[0, 2], [0, 5]] });
  assert.equal(anchorsOf(JSON.parse(editor.nodes(id)).subpaths[0]).length, 9);
});

test("unite, subtract, intersect and exclude make one path; shapes and symbols convert to paths", () => {
  for (const op of ["unite", "subtract", "intersect", "exclude"]) {
    const editor = new FlagEditor(2, 3);
    const a = run(editor, { cmd: "add", kind: "rect", x: 400, y: 300, w: 200, h: 200, fill: "#ce1126" }).state.selection[0];
    const b = run(editor, { cmd: "add", kind: "ellipse", x: 500, y: 300, w: 200, h: 200, fill: "#ffffff" }).state.selection[0];
    const reply = run(editor, { cmd: "boolean", ids: [a, b], op });
    const l = layerOf(reply, reply.state.selection[0]);
    assert.equal(l.kind, "path", op);
    assert.equal(reply.state.doc.layers.length, 2, `${op}: the field and the result`);
    const inA = editor.hit(330, 300) === l.id;
    const inBoth = editor.hit(450, 300) === l.id;
    const inB = editor.hit(580, 300) === l.id;
    assert.deepEqual([inA, inBoth, inB], { unite: [true, true, true], subtract: [true, false, false], intersect: [false, true, false], exclude: [true, false, true] }[op], op);
  }
  const editor = new FlagEditor(2, 3);
  const sym = run(editor, { cmd: "add", kind: "symbol", symbol: "eagle", size: 200 }).state.selection[0];
  const reply = run(editor, { cmd: "toPath", ids: [sym] });
  assert.equal(layerOf(reply, sym).kind, "path");
  assert.ok(JSON.parse(editor.nodes(sym)).subpaths.length >= 1);
});

test("outline stroke, groups, distribute, scale and rotate of a selection, copy and paste", () => {
  const editor = new FlagEditor(2, 3);
  const ring = run(editor, { cmd: "add", kind: "ellipse", w: 200, h: 200, fill: "none", stroke: "#000000", strokeWidth: 20 }).state.selection[0];
  const outlined = run(editor, { cmd: "outlineStroke", ids: [ring] });
  const l = layerOf(outlined, ring);
  assert.deepEqual([l.kind, l.fill, l.stroke], ["path", "#000000", undefined]);
  const ids = [100, 300, 800].map((x) => run(editor, { cmd: "add", kind: "rect", x, y: 100, w: 50, h: 50 }).state.selection[0]);
  run(editor, { cmd: "distribute", ids, axis: "x" });
  const grouped = run(editor, { cmd: "group", ids: ids.slice(0, 2) });
  assert.ok(layerOf(grouped, ids[0]).group);
  const box = unionBox(grouped.state.boxes.filter((b) => ids.slice(0, 2).includes(b.id)).map((b) => b.bounds));
  const s = boxScale(box, 1, 1, { x: box[2] + 75, y: box[3] + 25 }, { keepRatio: true });
  for (let k = 0; k < 3; k += 1) run(editor, { cmd: "scale", ids: ids.slice(0, 2), ...s, gesture: "scale" });
  run(editor, { cmd: "rotate", ids: ids.slice(0, 2), angle: 15, ox: 300, oy: 100, gesture: "turn" });
  const done = run(editor, { cmd: "endGesture" });
  near(layerOf(done, ids[0]).w, 50 * s.sx, "scaled once, not three times");
  assert.equal(layerOf(done, ids[0]).rot, 15);
  const copied = ids.slice(0, 2).map((id) => layerOf(done, id));
  const pasted = run(editor, { cmd: "paste", layers: copied, dx: 20, dy: 20 });
  assert.equal(pasted.state.selection.length, 2);
  assert.notEqual(layerOf(pasted, pasted.state.selection[0]).group, layerOf(done, ids[0]).group);
  const ungrouped = run(editor, { cmd: "ungroup", ids: [ids[0]] });
  assert.equal(layerOf(ungrouped, ids[1]).group, undefined);
});

test("no fill, joins and ends save as version 2, which the flag file reader takes", () => {
  const editor = new FlagEditor(2, 3);
  const id = run(editor, { cmd: "add", kind: "star", w: 200, h: 200, fill: "none", stroke: "#fcd116", strokeWidth: 12, strokeJoin: "miter" }).state.selection[0];
  run(editor, { cmd: "set", ids: [id], patch: { strokeCap: "square" } });
  const svg = editor.exportSvg();
  assert.match(svg, /fill="none" stroke="#fcd116" stroke-width="12" stroke-linejoin="miter" stroke-linecap="square"/);
  const design = designOfCreatorSvg(svg);
  assert.equal(design.ok, true, design.code);
  assert.equal(design.design.version, 2);
  assert.deepEqual(readFlagDesign(design.design).design, design.design);
  assert.equal(FlagEditor.open(svg).exportSvg(), svg);
  // The point the canvas snaps a drawn point to.
  const snapped = JSON.parse(editor.snap(447, 303, 6, 0, "[]"));
  assert.deepEqual([snapped.x, snapped.y, snapped.guides.length], [450, 300, 2]);
  assert.deepEqual(JSON.parse(editor.snap(447, 303, 6, 0, JSON.stringify([id]))).x, 450, "the flag's centre still");
  assert.equal(JSON.parse(editor.snap(61, 119, 3, 20, "[]")).x, 60, "the grid");
});

// The review of 2026-12-09.
test("Space is the hand's only away from fields and controls (a focused button takes its own Space)", () => {
  const el = (tagName, inside = []) => ({ tagName, closest: (sel) => (inside.some((t) => sel.split(",").some((s) => s.trim().startsWith(t))) ? {} : null) });
  assert.equal(spaceIsForHand(el("svg")), true);
  assert.equal(spaceIsForHand(el("DIV")), true);
  assert.equal(spaceIsForHand(null), true);
  assert.equal(spaceIsForHand(el("BUTTON", ["button"])), false, "Finish, Close path, Discard");
  assert.equal(spaceIsForHand(el("svg", ["button"])), false, "an icon inside a button");
  assert.equal(spaceIsForHand(el("INPUT")), false);
});

test("a scale, move or paste that would overflow is refused, and the flag still opens", () => {
  const editor = new FlagEditor(2, 3);
  const id = run(editor, { cmd: "add", kind: "rect", w: 100, h: 100 }).state.selection[0];
  const before = editor.exportSvg();
  refused(editor, { cmd: "scale", ids: [id], sx: 1e306, sy: 1e306, ox: 0, oy: 0 });
  refused(editor, { cmd: "move", ids: [id], dx: 1e308, dy: 0 });
  refused(editor, { cmd: "paste", layers: JSON.parse(editor.state()).state.doc.layers, dx: 1e308, dy: 0 });
  assert.equal(editor.exportSvg(), before);
  assert.equal(FlagEditor.open(before).exportSvg(), before);
});
