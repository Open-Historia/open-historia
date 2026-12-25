/*! Open Historia — a shared flag, never SVG: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test server/flagFile.test.js
//
// The owner's ruling (2026-12-03): no SVG anywhere a flag is shared. A flag
// file holds a design read field by field and a PNG; these hold the reader to
// that, and drive the shipped flag creator core to show a design survives the
// trip: creator -> flag file -> "Edit a copy" -> the same flag.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  FLAG_FILE_FORMAT,
  designOfCreatorSvg,
  designSvgForEditor,
  flagFileText,
  flagPictureOf,
  readFlagDesign,
  readFlagFile,
} from "./flagFile.js";
import { sanitizeFlagSvg } from "./flagSvg.js";
import { initSync, FlagEditor, catalog } from "../src/Editor/FlagCreator/wasm/flagcraft.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
initSync({ module: fs.readFileSync(path.join(ROOT, "src/Editor/FlagCreator/wasm/flagcraft_bg.wasm")) });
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
  assert.equal(reply.ok, true, reply.error);
  return reply;
};

// A tiny real PNG (1 by 1).
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

const designed = () => {
  const editor = new FlagEditor(2, 3);
  loadFonts(editor);
  run(editor, { cmd: "template", id: "tricolor-h", colors: ["#1f6b45", "#ffffff", "#b3262e"] });
  run(editor, { cmd: "add", kind: "symbol", symbol: "laurel", fill: "#e3b23c", size: 300 });
  run(editor, { cmd: "add", kind: "star", x: 450, y: 290, size: 150, fill: "#e3b23c" });
  run(editor, { cmd: "add", kind: "text", text: "CONCORDIA", font: "cinzel", y: 545, fill: "#ffffff" });
  return editor;
};

test("a flag the creator saved becomes a design and a picture, and the design opens again as the same flag", () => {
  const editor = designed();
  const clean = sanitizeFlagSvg(editor.exportSvg());
  assert.equal(clean.ok, true);
  const read = designOfCreatorSvg(clean.svg);
  assert.equal(read.ok, true, read.code);
  const text = flagFileText({ name: "Concordia", author: "a player", design: read.design, picture: PNG });
  assert.equal(text.includes("<"), false, "no markup anywhere in the file");
  const file = readFlagFile(text);
  assert.equal(file.ok, true);
  assert.equal(file.file.format, FLAG_FILE_FORMAT);
  // Edit a copy: the creator, given only the design, draws the very same flag.
  const reopened = FlagEditor.open(designSvgForEditor(file.file.design));
  loadFonts(reopened);
  assert.deepEqual(JSON.parse(reopened.state()).state.doc, JSON.parse(editor.state()).state.doc);
  assert.equal(reopened.exportSvg(), editor.exportSvg());
});

test("imported artwork and trace pictures are never shared: they keep markup or a picture of their own", () => {
  const base = { format: "oh-flag", version: 1, ratio: { h: 2, w: 3 } };
  const artwork = { id: "a", kind: "artwork", x: 1, y: 1, w: 10, h: 10, fill: "#ffffff", art: "<path d='M0 0'/>" };
  assert.deepEqual(readFlagDesign({ ...base, layers: [artwork] }), { ok: false, code: "imported-artwork", layer: 1 });
  const traced = { id: "t", kind: "rect", x: 1, y: 1, w: 10, h: 10, fill: "#ffffff", href: "data:image/png;base64,AAAA" };
  assert.equal(readFlagDesign({ ...base, layers: [traced] }).code, "imported-artwork");
});

test("everything is checked by kind and shape, and only the listed fields are written again", () => {
  const base = { format: "oh-flag", version: 1, ratio: { h: 2, w: 3 } };
  const rect = { id: "r1", kind: "rect", x: 450, y: 300, w: 900, h: 600, fill: "#123456" };
  const ok = readFlagDesign({ ...base, layers: [{ ...rect, onclick: "alert(1)", style: "fill:url(http://x)" }] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.design.layers[0], rect, "unknown fields are left out");
  for (const bad of [
    { ...rect, fill: "url(#x)" },
    { ...rect, fill: "red" },
    { ...rect, x: "450" },
    { ...rect, x: Number.NaN },
    { ...rect, kind: "foreignObject" },
    { ...rect, id: "<b>" },
    { ...rect, kind: "path", d: "M0 0 <script>" },
    { ...rect, kind: "text", text: "<svg onload=alert(1)>" },
    { ...rect, kind: "symbol", symbol: "../x" },
    { ...rect, fill: { type: "linear", stops: [{ at: 0, color: "javascript:x" }] } },
  ]) {
    assert.equal(readFlagDesign({ ...base, layers: [bad] }).ok, false, JSON.stringify(bad));
  }
  assert.equal(readFlagDesign({ ...base, version: 3, layers: [rect] }).code, "newer-design");
  // Version 2 (the drawing tools): no fill, an outline's joins and ends; groups at any version.
  const line = { id: "p1", kind: "path", x: 300, y: 300, w: 400, h: 0.5, fill: "none", stroke: "#ce1126", strokeWidth: 10, strokeJoin: "bevel", strokeCap: "round", group: "g1", d: "M-0.5 0L0.5 0" };
  assert.deepEqual(readFlagDesign({ ...base, version: 2, layers: [line] }).design.layers[0], line);
  assert.equal(readFlagDesign({ ...base, version: 1, layers: [line] }).ok, false, "no fill is version 2's");
  assert.deepEqual(readFlagDesign({ ...base, layers: [{ ...rect, group: "g1" }] }).design.layers[0], { ...rect, group: "g1" });
  for (const bad of [{ ...line, strokeJoin: "spiky" }, { ...line, strokeCap: 1 }, { ...line, group: "<g>" }, { ...line, fill: "None" }]) {
    assert.equal(readFlagDesign({ ...base, version: 2, layers: [bad] }).ok, false, JSON.stringify(bad));
  }
  assert.equal(readFlagDesign({ ...base, layers: [] }).code, "empty-design");
  assert.equal(readFlagDesign({ ...base, layers: Array.from({ length: 121 }, (_, i) => ({ ...rect, id: `r${i}` })) }).code, "too-many-layers");
  // Numbers out of range are brought into it, as the creator's own reader does.
  assert.equal(readFlagDesign({ ...base, ratio: { h: 0, w: 99 }, layers: [{ ...rect, opacity: 7 }] }).design.layers[0].opacity, 1);
});

test("a flag file needs a name, a plain author and a PNG picture; an SVG picture is refused", () => {
  const design = { format: "oh-flag", version: 1, ratio: { h: 2, w: 3 }, layers: [{ id: "r", kind: "rect", x: 450, y: 300, w: 900, h: 600, fill: "#123456" }] };
  const file = { format: FLAG_FILE_FORMAT, version: 1, name: "Plain", author: "me", design, picture: PNG };
  assert.equal(readFlagFile(file).ok, true);
  assert.equal(readFlagFile({ ...file, name: " " }).code, "no-name");
  assert.equal(readFlagFile({ ...file, name: "<b>x</b>" }).code, "bad-name");
  assert.equal(readFlagFile({ ...file, picture: "data:image/svg+xml;base64,PHN2Zy8+" }).code, "bad-picture");
  assert.equal(flagPictureOf("data:image/svg+xml;base64,PHN2Zy8+"), "");
  assert.equal(readFlagFile({ ...file, version: 2 }).code, "newer-file");
  assert.equal(readFlagFile("<svg/>").code, "not-a-flag-file");
  assert.equal(readFlagFile(JSON.stringify(file)).ok, true);
});

test("a creator SVG without its design, or with a broken one, gives no design", () => {
  assert.equal(designOfCreatorSvg('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>').code, "no-design");
  assert.equal(designOfCreatorSvg('<svg><metadata id="oh-flag">{oops</metadata></svg>').code, "bad-design");
});

// Review of 2026-12-03: "shared pictures are raster only, checked by their bytes".
test("a flag file's picture is a PNG by its own bytes, not by its label, and of a flag's size", () => {
  assert.equal(flagPictureOf(PNG), PNG);
  // Markup labelled a PNG.
  assert.equal(flagPictureOf(`data:image/png;base64,${Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>x()</script></svg>").toString("base64")}`), "");
  // A JPEG's bytes labelled a PNG.
  assert.equal(flagPictureOf(`data:image/png;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]).toString("base64")}`), "");
  // A few bytes that say 30000 by 30000.
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(head, 0);
  head.write("IHDR", 12, "latin1");
  head.writeUInt32BE(30000, 16);
  head.writeUInt32BE(30000, 20);
  assert.equal(flagPictureOf(`data:image/png;base64,${head.toString("base64")}`), "");
  const design = { format: "oh-flag", version: 1, ratio: { h: 2, w: 3 }, layers: [{ id: "r", kind: "rect", x: 450, y: 300, w: 900, h: 600, fill: "#123456" }] };
  const file = readFlagFile({ format: FLAG_FILE_FORMAT, version: 1, name: "Plains", design, picture: `data:image/png;base64,${Buffer.from("<svg/>").toString("base64")}` });
  assert.deepEqual([file.ok, file.code], [false, "bad-picture"]);
});
