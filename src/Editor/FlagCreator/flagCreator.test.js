/*! Open Historia — the flag creator: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Editor/FlagCreator/flagCreator.test.js
//
// The shipped WebAssembly (wasm/, built from crates/flagcraft-wasm), driven as
// FlagCreator.jsx drives it. The Rust core has its own tests (cargo test in
// crates/); these hold the build the game ships to the same promises.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { initSync, FlagEditor, catalog, sanitizeSvg, templatePreview } from "./wasm/flagcraft.js";
import { fuzzCases } from "../../../scripts/flagcraft/fuzz.mjs";
import { designedFlagSvg, sanitizeFlagSvg, svgFlagDataUrl } from "../../../server/flagSvg.js";
import { SYMBOL_CATEGORIES, SYMBOL_NAMES, TEMPLATE_NAMES, layerLabel } from "./flagCreatorText.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
initSync({ module: fs.readFileSync(path.join(HERE, "wasm/flagcraft_bg.wasm")) });
const CATALOG = JSON.parse(catalog());

const loadFonts = (editor) => {
  for (const family of CATALOG.fonts) {
    for (const face of family.faces) {
      face.files.forEach((file, index) => {
        assert.ok(editor.loadFont(face.key, index, fs.readFileSync(path.join(ROOT, "public/flagcraft/fonts", file))), file);
      });
    }
  }
};

const run = (editor, cmd) => {
  const reply = JSON.parse(editor.apply(JSON.stringify(cmd)));
  assert.equal(reply.ok, true, `${JSON.stringify(cmd)}: ${reply.error}`);
  return reply;
};

// A tricolour with a central emblem, stars and a motto, as a player would make it.
const designFlag = () => {
  const editor = new FlagEditor(2, 3);
  loadFonts(editor);
  run(editor, { cmd: "template", id: "tricolor-h", colors: ["#1f6b45", "#ffffff", "#b3262e"] });
  run(editor, { cmd: "add", kind: "symbol", symbol: "laurel", fill: "#e3b23c", size: 300 });
  const star = run(editor, { cmd: "add", kind: "star", x: 450, y: 290, size: 150, fill: "#e3b23c" });
  run(editor, { cmd: "add", kind: "star", x: 120, y: 100, size: 70, fill: "#ffffff" });
  run(editor, { cmd: "mirror", ids: [star.state.selection[0]], axis: "x", copy: true });
  run(editor, { cmd: "add", kind: "text", text: "CONCORDIA", font: "cinzel", y: 545, fill: "#ffffff" });
  return editor;
};

test("the shipped WebAssembly is the one its build manifest names", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(HERE, "wasm/BUILD.json"), "utf8"));
  for (const [file, { bytes, sha256 }] of Object.entries(manifest.files)) {
    const data = fs.readFileSync(path.join(HERE, "wasm", file));
    assert.equal(data.length, bytes, file);
    assert.equal(createHash("sha256").update(data).digest("hex"), sha256, `${file}: rebuild with node scripts/flagcraft/build-wasm.mjs`);
  }
  assert.match(manifest.rustc, /^rustc 1\.99\.1 /);
  assert.match(manifest.wasmBindgen, /0\.2\.130/);
});

test("a designed flag saves as SVG and opens again as the same design", () => {
  const editor = designFlag();
  const svg = editor.exportSvg();
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600" viewBox="0 0 900 600">'));
  assert.ok(svg.includes('<metadata id="oh-flag">'));
  assert.ok(!svg.includes("<text"), "lettering is saved as outlines");
  const reopened = FlagEditor.open(svg);
  loadFonts(reopened);
  const before = JSON.parse(editor.state()).state.doc;
  const after = JSON.parse(reopened.state()).state.doc;
  assert.deepEqual(after, before);
  assert.equal(reopened.exportSvg(), svg, "and draws the same");
  // Stored as the game stores it, it is still recognised as a design to edit.
  assert.equal(designedFlagSvg(svgFlagDataUrl(svg)), svg);
});

test("an SVG made elsewhere opens: simple ones as layers, others kept whole", () => {
  const simple = FlagEditor.open('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#bc002d"/></svg>');
  const doc = JSON.parse(simple.state()).state.doc;
  assert.deepEqual(doc.ratio, { h: 2, w: 3 });
  assert.deepEqual(doc.layers.map((l) => l.kind), ["path", "path"]);
  const built = fs.readFileSync(path.join(ROOT, "public/flags/br.svg"), "utf8");
  const whole = FlagEditor.open(built);
  const layers = JSON.parse(whole.state()).state.doc.layers;
  assert.ok(layers.length >= 1);
  assert.ok(whole.exportSvg().length > 1000);
  assert.throws(() => FlagEditor.open("<svg"));
});

test("the JavaScript and Rust sanitisers accept, refuse and write the same SVG", () => {
  // The shared corpus (crates/flagcraft/tests/svg-corpus.json): every crafted input of the
  // review, accepted or refused alike, and written alike when accepted.
  const corpus = JSON.parse(fs.readFileSync(path.join(ROOT, "crates/flagcraft/tests/svg-corpus.json"), "utf8"));
  for (const c of corpus) {
    const input = c.input ?? `${c.build.before}${c.build.open.repeat(c.build.count)}${c.build.close.repeat(c.build.count)}${c.build.after}`;
    const js = sanitizeFlagSvg(input);
    let rust = null;
    try { rust = sanitizeSvg(input); } catch { rust = null; }
    assert.equal(js.ok, c.ok, `${c.name} (JavaScript): ${js.error}`);
    assert.equal(rust !== null, c.ok, `${c.name} (WebAssembly)`);
    if (c.ok) assert.equal(rust, js.svg, c.name);
  }
  const samples = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2" onload="x()"><script>x</script><rect width="3" height="2" fill="red" style="fill:url(http://e/x);stroke:#000"/><use href="#a"/><a href="javascript:x"><rect/></a></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><use xlink:href="#g"/><text x="1">A &amp; B &#233;</text><metadata id="oh-flag">{"x":1}</metadata></svg>',
    designFlag().exportSvg(),
  ];
  const dir = path.join(ROOT, "public/flags");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".svg"))) samples.push(fs.readFileSync(path.join(dir, file), "utf8"));
  for (const sample of samples) {
    const js = sanitizeFlagSvg(sample);
    assert.equal(js.ok, true, js.error);
    assert.equal(js.svg, sanitizeSvg(sample), sample.slice(0, 80));
  }
});

// The differential fuzz (scripts/flagcraft/fuzz.mjs): hostile inputs, seeded, so every run and
// every machine sees the same ones. Both cleaners must accept and refuse the same files and
// write the same bytes, and what either writes must clean to itself. (The tests workflow runs
// a larger file of them through the native build of the Rust cleaner.)
test("differential fuzz: the JavaScript cleaner and the shipped WebAssembly agree on 4,000 hostile inputs", () => {
  const cases = fuzzCases(4000, 20261207);
  let accepted = 0;
  for (const c of cases) {
    let rust = null;
    try { rust = sanitizeSvg(c.input); } catch { rust = null; }
    assert.notEqual(c.code, "unstable", `one pass of the cleaner is not a fixed point for ${JSON.stringify(c.input)}`);
    assert.equal(rust !== null, c.ok, `accepted by one cleaner only: ${JSON.stringify(c.input)}`);
    if (!c.ok) continue;
    accepted += 1;
    assert.equal(rust, c.svg, JSON.stringify(c.input));
    assert.equal(sanitizeSvg(rust), rust, `cleaning twice changed ${JSON.stringify(c.input)}`);
  }
  assert.ok(accepted > 500, `${accepted} accepted: the fuzz has to get past the reader to test the cleaning`);
});

test("every template, symbol and category the core offers has its name, and no name is left over", () => {
  assert.deepEqual(Object.keys(TEMPLATE_NAMES).sort(), CATALOG.templates.map((t) => t.id).sort());
  assert.deepEqual(Object.keys(SYMBOL_NAMES).sort(), CATALOG.symbols.map((s) => s.id).sort());
  const categories = new Set(CATALOG.symbols.map((s) => s.category));
  assert.deepEqual(SYMBOL_CATEGORIES.map((c) => c.id).filter((id) => id !== "all").sort(), [...categories].sort());
  for (const t of CATALOG.templates) assert.match(templatePreview(t.id, 1, 2), /^<svg[^>]* width="1200" height="600"/);
  for (const s of CATALOG.symbols) {
    assert.equal(s.licence, "AGPL-3.0-or-later");
    assert.match(s.source, /original/);
  }
  assert.deepEqual(layerLabel({ kind: "symbol", symbol: "eagle" }), { text: "Eagle", own: false });
  assert.deepEqual(layerLabel({ kind: "text", text: "CONCORDIA" }), { text: "CONCORDIA", own: true });
  assert.deepEqual(layerLabel({ kind: "rect", name: "Field" }), { text: "Field", own: true });
});

test("the creator and its WebAssembly load only when it is opened", () => {
  const walk = (dir, out = []) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (/\.(jsx?|mjs)$/.test(entry.name) && !entry.name.endsWith(".test.js")) out.push(full);
    }
    return out;
  };
  const sources = walk(path.join(ROOT, "src")).map((file) => ({ file: path.relative(ROOT, file).split(path.sep).join("/"), text: fs.readFileSync(file, "utf8") }));
  const importers = (pattern) => sources.filter(({ text }) => pattern.test(text)).map(({ file }) => file).sort();
  // The core is imported by the loader alone, and the loader by the creator alone.
  assert.deepEqual(importers(/from\s+["'][^"']*wasm\/flagcraft\.js["']/), ["src/Editor/FlagCreator/flagcraft.js"]);
  // (And by the Community tab's Flags when a shared flag is used: its design is drawn by the
  // core. Never a static import there: the core loads when Use is pressed.)
  assert.deepEqual(importers(/["'][^"']*FlagCreator\/flagcraft\.js["']|["']\.\/flagcraft\.js["']/), ["src/Editor/FlagCreator/FlagCreator.jsx", "src/Game/GameUI/community/CommunityFlags.jsx", "src/runtime/aiFlags.js"]);
  const community = sources.find(({ file }) => file === "src/Game/GameUI/community/CommunityFlags.jsx").text;
  assert.match(community, /await import\(["'][^"']*FlagCreator\/flagcraft\.js["']\)/);
  assert.doesNotMatch(community, /^import [^;]*FlagCreator\/flagcraft\.js/m);
  // (And a flag the AI designs, made editable by the creator's import when an answer brings one: runtime/aiFlags.js.)
  const aiFlags = sources.find(({ file }) => file === "src/runtime/aiFlags.js").text;
  assert.match(aiFlags, /await import\(["'][^"']*FlagCreator\/flagcraft\.js["']\)/);
  assert.doesNotMatch(aiFlags, /^import [^;]*FlagCreator\/flagcraft\.js/m);
  // The creator is reached only through React.lazy: never a static import.
  for (const { file, text } of sources) {
    if (file.startsWith("src/Editor/FlagCreator/")) continue;
    if (!/FlagCreator\/FlagCreator\.jsx/.test(text)) continue;
    assert.match(text, /lazy\(\(\) => import\(["'][^"']*FlagCreator\/FlagCreator\.jsx["']\)\)/, file);
    assert.doesNotMatch(text, /^import [^;]*FlagCreator\/FlagCreator\.jsx/m, file);
  }
  // (And the Community tab's Flags, 2026-12-03: Design and publish, Edit a copy.)
  assert.deepEqual(importers(/FlagCreator\/FlagCreator\.jsx/), ["src/Editor/FlagPicker.jsx", "src/Game/GameUI/GameFlagPicker.jsx", "src/Game/GameUI/community/CommunityFlags.jsx"]);
});
