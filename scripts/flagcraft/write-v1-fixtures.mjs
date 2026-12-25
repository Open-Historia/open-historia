/*! Open Historia — flags saved by the flag creator before its drawing tools © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Writes src/Editor/FlagCreator/fixtures/v1-flags.json: flags as the flag creator of
// 2026-12-08 (document version 1, before the drawing tools) saved them, made with the WebAssembly
// that was shipped then. flagCreatorTools.test.js opens each with the current build and checks it
// saves again byte for byte. Run once, with that build in src/Editor/FlagCreator/wasm/; never
// again (the fixture is the record of what old builds wrote).
//
//   node scripts/flagcraft/write-v1-fixtures.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const WASM = path.join(ROOT, "src/Editor/FlagCreator/wasm");
const { initSync, FlagEditor, catalog } = await import(new URL(`file:///${path.join(WASM, "flagcraft.js").replaceAll("\\", "/")}`));
initSync({ module: fs.readFileSync(path.join(WASM, "flagcraft_bg.wasm")) });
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
  if (!reply.ok) throw new Error(`${JSON.stringify(cmd)}: ${reply.error}`);
  return reply.state.selection;
};

const flags = [];
const save = (name, build, ratio = [2, 3]) => {
  const editor = new FlagEditor(...ratio);
  loadFonts(editor);
  build(editor);
  flags.push({ name, svg: editor.exportSvg() });
};

for (const t of CATALOG.templates) save(`template ${t.id}`, (e) => run(e, { cmd: "template", id: t.id }));
save("every kind of layer", (e) => {
  run(e, { cmd: "template", id: "tricolor-v", colors: ["#002395", "#ffffff", "#ed2939"] });
  const [rect] = run(e, { cmd: "add", kind: "rect", x: 200, y: 150, size: 120, fill: "#1f6b45" });
  run(e, { cmd: "set", ids: [rect], patch: { corner: 0.2, stroke: "#000000", strokeWidth: 8, rot: 15 } });
  run(e, { cmd: "add", kind: "ellipse", x: 700, y: 150, size: 100, fill: { type: "radial", stops: [{ at: 0, color: "#ffffff" }, { at: 1, color: "#fcd116" }] } });
  const [poly] = run(e, { cmd: "add", kind: "polygon", x: 200, y: 450, size: 120 });
  run(e, { cmd: "set", ids: [poly], patch: { sides: 8, opacity: 0.6 } });
  const [star] = run(e, { cmd: "add", kind: "star", x: 450, y: 300, size: 180, fill: { type: "linear", angle: 45, stops: [{ at: 0, color: "#ffffff" }, { at: 1, color: "#e3b23c" }] } });
  run(e, { cmd: "set", ids: [star], patch: { points: 7, inner: 0.5 } });
  run(e, { cmd: "mirror", ids: [star], axis: "x", copy: true });
  run(e, { cmd: "add", kind: "symbol", symbol: "eagle", x: 700, y: 450, size: 140, fill: "#000000" });
  run(e, { cmd: "add", kind: "text", text: "CONCORDIA", font: "cinzel", y: 560, fill: "#ffffff" });
  const [a] = run(e, { cmd: "add", kind: "ellipse", x: 100, y: 300, size: 90, fill: "#ce1126" });
  const [b] = run(e, { cmd: "add", kind: "ellipse", x: 125, y: 300, size: 80, fill: "#ffffff" });
  run(e, { cmd: "boolean", ids: [a, b], op: "subtract" });
});
save("a wide flag with lettering and a locked, hidden layer", (e) => {
  run(e, { cmd: "template", id: "canton" });
  const [t] = run(e, { cmd: "add", kind: "text", text: "Libertas et Unitas", font: "garamond", y: 300, fill: "#ffffff" });
  run(e, { cmd: "set", ids: [t], patch: { italic: true, spacing: 0.1, w: 700 } });
  const [s] = run(e, { cmd: "add", kind: "symbol", symbol: "laurel", size: 200 });
  run(e, { cmd: "set", ids: [s], patch: { locked: true, name: "Wreath" } });
  const [h] = run(e, { cmd: "add", kind: "star" });
  run(e, { cmd: "set", ids: [h], patch: { hidden: true } });
}, [1, 2]);
save("imported artwork", (e) => {
  run(e, { cmd: "import", svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><defs><linearGradient id="g"><stop offset="0" stop-color="#0038a8"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect width="30" height="20" fill="url(#g)"/><circle cx="15" cy="10" r="5" fill="#ce1126" stroke="#000" stroke-dasharray="1 1"/></svg>', replace: true });
});

const out = path.join(ROOT, "src/Editor/FlagCreator/fixtures/v1-flags.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify({ madeWith: JSON.parse(fs.readFileSync(path.join(WASM, "BUILD.json"), "utf8")).files["flagcraft_bg.wasm"].sha256, flags }, null, 1)}\n`);
console.log(`${flags.length} flags -> ${path.relative(ROOT, out)}`);
