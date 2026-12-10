// Run: node --test src/Game/GameUI/designerTryIt.render.test.js
//
// The Military page's Try it tab (DesignerTryIt.jsx) as it first renders, and the scenario it rehearses: the saved
// world with the editor's unsaved war settings, unit types and their allowance over it.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { buildSync } = require("esbuild");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement: h } = require("react");

const load = () => {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL("./DesignerTryIt.jsx", import.meta.url))],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    loader: { ".js": "jsx", ".css": "empty" },
    jsx: "automatic",
    external: ["react", "react-dom", "react/jsx-runtime"],
    logLevel: "silent",
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
  return module.exports;
};
const { default: DesignerTryIt, tryItWorldOf } = load();
const text = (markup) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

test("the scenario rehearsed is the saved world with the editor's unsaved war settings and unit types over it", () => {
  const details = { data: { world: { wars: [{ id: "w" }], warSettings: { era: 1 }, unitTypes: [{ id: "old" }], prehistory: { events: [] } } } };
  const world = tryItWorldOf(details, { warSettings: { era: 2 }, unitTypes: [{ id: "new" }] });
  assert.deepEqual(world.warSettings, { era: 2 });
  assert.deepEqual(world.unitTypes, [{ id: "new" }]);
  assert.deepEqual(world.wars, [{ id: "w" }]);
  assert.ok(world.prehistory, "its pre-history goes with it");
  assert.deepEqual(tryItWorldOf(details, {}).unitTypes, [{ id: "old" }], "nothing unsaved: as saved");
});

test("the tab: a rehearsal and a test fight, reading the scenario's map first", () => {
  const form = { gameDate: "1916-02-21", unitTypes: [{ id: "guards", name: "Guards", base: "infantry" }] };
  const shown = text(renderToStaticMarkup(h(DesignerTryIt, { details: { scenario: { id: "s" }, data: { world: {} } }, form })));
  for (const words of ["Try it", "Rehearse", "Test fight", "Reading the scenario's map…", "Attackers", "Defenders", "Guards", "Fight"]) assert.ok(shown.includes(words), words);
});
