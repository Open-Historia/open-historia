import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const require = createRequire(import.meta.url);
const { buildSync } = require("esbuild");
const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL("./useCustomBackground.js", import.meta.url))],
  bundle: true, write: false, format: "cjs", platform: "node",
  external: ["react", "../../runtime/*", "./useWorldState.js", "./useDetailedMap.js", "./scenarioTerrain.js", "../../../server/*"],
  logLevel: "silent",
});

test("identical map names in different scenarios do not share pictures or late map loads", async (t) => {
  const dom = new JSDOM("<!doctype html><body></body>");
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { act, createElement: h } = require("react");
  const { createRoot } = require("react-dom/client");
  const jobs = new Map();
  let notifyLibrary;
  let archiveReady = false;
  let reads = 0;
  const urls = {};
  const descriptor = { kind: "image" };
  const maps = { background: descriptor, ownBasemaps: [{ id: "extra", kind: "image" }] };
  const deps = {
    JSON_URLS: urls,
    readJson: (url) => {
      reads++;
      const job = Promise.withResolvers();
      jobs.set(url, job);
      return job.promise;
    },
    hasOwnMap: (bg) => Boolean(bg?.kind),
    decodeOwnBasemaps: (entries) => entries,
    useWorldBackground: () => maps,
    normalizeImageBounds: () => null,
    MAP_SETTING_KEYS: {},
    subscribeTiledBasemaps: (handler) => { notifyLibrary = handler; return () => {}; },
    useMapSettingValue: () => "detailed",
    wantsScenarioTerrain: () => true,
    scenarioTiledBasemap: (bg) => bg?.tiles,
    findTiledBasemap: async () => ({ id: "archive" }),
    tiledBasemapArchiveUrl: (id) => id,
    resolveTiledBasemap: () => ({ tiles: { url: "archive" } }),
    probeArchive: async () => archiveReady,
  };
  const mod = { exports: {} };
  const resolve = (id) => id.startsWith(".") ? deps : require(id);
  new Function("require", "module", "exports", outputFiles[0].text)(resolve, mod, mod.exports);
  const { useCustomBackground, useOwnBasemap } = mod.exports;
  const seen = [];
  function MapView() {
    const { background, declared, basemap } = useCustomBackground();
    const extra = useOwnBasemap("extra");
    const main = background?.kind === "vector"
      ? (background.terrain?.url ?? "drawn") : background?.imageUrl;
    const label = [declared ? "own" : "stock", main, extra?.imageUrl, basemap].join("|");
    seen.push(label);
    return label;
  }
  const el = document.createElement("div");
  const root = createRoot(el);
  t.after(async () => {
    await act(() => root.unmount());
    dom.window.close();
  });
  const switchTo = (name) => {
    urls.backgroundData = name + "/base";
    urls.ownBasemapsData = name + "/extra";
    return act(() => root.render(h(MapView)));
  };
  const finish = (name) => act(async () => {
    jobs.get(name + "/base").resolve({ dataUrl: name });
    jobs.get(name + "/extra").resolve({ extra: { dataUrl: name + "-other" } });
  });

  await switchTo("first");
  await finish("first");
  assert.equal(el.textContent, "own|first|first-other|");
  seen.length = 0;
  await switchTo("second");
  assert.deepEqual([...new Set(seen)], ["own|||"]);
  await switchTo("third");
  await finish("third");
  await finish("second");
  assert.equal(el.textContent, "own|third|third-other|");
  const count = reads;
  maps.basemap = "relief";
  await switchTo("third");
  assert.equal(el.textContent, "own|third|third-other|relief");
  assert.equal(reads, count);
  maps.background = { kind: "plain" };
  maps.ownBasemaps = [];
  await switchTo("sea");
  assert.equal(el.textContent, "own|||relief");
  maps.background = null;
  await switchTo("earth");
  assert.equal(el.textContent, "stock|||relief");

  maps.background = { kind: "vector", tiles: { hash: "terrain" } };
  await switchTo("atlas");
  const paint = () => act(async () => jobs.get("atlas/base").resolve({ geojson: {} }));
  await paint();
  assert.equal(el.textContent, "own|drawn||relief", "the archive cannot be opened");
  archiveReady = true;
  await act(() => notifyLibrary());
  assert.equal(el.textContent, "own|drawn||relief", "keep the drawing while installing terrain");
  await paint();
  assert.equal(el.textContent, "own|archive||relief");
  await switchTo("broken");
  await act(async () => jobs.get("broken/base").reject(new Error("missing")));
  assert.equal(el.textContent, "stock|||relief");
});
