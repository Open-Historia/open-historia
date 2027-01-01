import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const require = createRequire(import.meta.url);
const { buildSync } = require("esbuild");
const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL("./ScriptedRegionPicker.jsx", import.meta.url))],
  bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic",
  loader: { ".js": "jsx", ".css": "empty" }, logLevel: "silent",
  external: ["react", "react-dom", "./CountryPickerMap.jsx", "../../runtime/library.js",
    "../../runtime/assets.js", "../../runtime/useIsMobile.js", "../../runtime/mobileUi.js"],
});

test("a failed or slow scenario cannot offer regions from the previous or default map", async t => {
  const dom = new JSDOM("<!doctype html><body><main></main></body>", { url: "http://localhost/" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { act, createElement: h } = require("react");
  const { createRoot } = require("react-dom/client");
  const mod = { exports: {} };
  const features = name => ({ features: [{ properties: { id: "p", name, owner: "West" } }] });
  let maps = 0, name = "North", resolveOld, result;
  const stub = {
    "./CountryPickerMap.jsx": ({ regionsGeojson }) => h("div", { id: "map" }, regionsGeojson?.features[0].properties.name || "Default"),
    "../../runtime/library.js": {
      downloadScenarioJsonAsset: async (id, asset) => {
        if (asset !== "regionsGeojson") return null;
        if (id === "slow") return new Promise(resolve => { resolveOld = resolve; });
        if (!name) throw new Error("offline");
        return features(name);
      },
    },
    "../../runtime/assets.js": { buildRegionCatalogForMap: async () => { maps++; return []; } },
    "../../runtime/useIsMobile.js": { useIsMobile: () => false },
    "../../runtime/mobileUi.js": { SCREEN_HEIGHT: "100vh" },
  };
  new Function("require", "module", "exports", outputFiles[0].text)(id => stub[id] || require(id), mod, mod.exports);
  const root = createRoot(document.querySelector("main"));
  t.after(() => {
    act(() => root.unmount());
    dom.window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  const render = scenarioId => act(async () => root.render(h(mod.exports.default, {
    mapSource: { scenarioId, customRegions: true },
    initialSelected: [{ id: "p" }],
    onDone: rows => { result = rows; },
  })));
  const map = () => document.querySelector("#map")?.textContent;
  await render("first");
  assert.equal(map(), "North");
  await render("slow");
  assert.equal(map(), undefined);
  name = "";
  await render("second");
  assert.ok(document.querySelector("[role=alert]"));
  assert.equal(maps, 0);
  name = "South";
  await act(async () => document.querySelector("[role=alert] button").click());
  await act(async () => resolveOld(features("Outdated")));
  assert.equal(map(), "South");
  await act(async () => [...document.querySelectorAll("button")].find(button => button.textContent.trim() === "Insert").click());
  assert.deepEqual(result, [{ id: "p", name: "South" }]);
});
