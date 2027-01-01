import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const require = createRequire(import.meta.url);
const { buildSync } = require("esbuild");
const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL("./useWorldState.js", import.meta.url))],
  bundle: true, write: false, format: "cjs", platform: "node",
  loader: { ".js": "jsx", ".css": "empty" }, jsx: "automatic",
  external: ["react", "../../runtime/assets.js"], logLevel: "silent",
});

test("a late world read cannot replace a live update, a different campaign, or a staged reveal", async (t) => {
  const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { act, createElement: h } = require("react");
  const { createRoot } = require("react-dom/client");
  const jobs = [];
  const assets = {
    JSON_URLS: { world: "world" },
    readJson: () => {
      const job = Promise.withResolvers();
      jobs.push(job);
      return job.promise;
    },
    encodeOwnBasemaps: () => null,
    reportPerfOperation() {},
  };
  const mod = { exports: {} };
  const resolve = (id) => id.endsWith("assets.js") ? assets : require(id);
  new Function("require", "module", "exports", outputFiles[0].text)(resolve, mod, mod.exports);
  const { useWorldState, getWorldStateSnapshot, setWorldStateOverride } = mod.exports;
  const { useVisibleWorldDocument } = mod.exports;
  const Land = ({ wait }) => {
    const view = useWorldState({ wait });
    const details = useVisibleWorldDocument(!wait);
    return h("div", {
      "data-owner": view.regionOwnershipOverrides?.west,
      "data-card": details?.regionOwnershipOverrides?.west,
      "data-district": details?.divisionOf?.west,
    }, view.basemap ?? "empty");
  };
  const el = document.createElement("div");
  const root = createRoot(el);
  const show = (wait = false) => act(() => root.render(h(Land, { wait })));
  const change = () => act(() => window.dispatchEvent(new window.Event("oh:active-game-changed")));
  const update = (basemap, fields = {}) => act(() => window.dispatchEvent(
    new window.CustomEvent("oh:world-updated", { detail: { world: { basemap, ...fields } } }),
  ));
  t.after(() => act(() => root.unmount()));
  await show(true);
  assert.equal(jobs.length, 0, "the menu should not read a campaign");
  await show();
  await update("live");
  await act(async () => jobs[0].resolve({ basemap: "startup" }));
  assert.equal(el.textContent, "live");
  const owner = (west) => ({ regionOwnershipOverrides: { west } });
  await act(() => setWorldStateOverride({ basemap: "reveal", ...owner("prior") }));
  await update("next day", owner("current"));
  assert.equal(el.textContent, "reveal");
  assert.equal(el.firstChild.dataset.owner, "prior");
  assert.equal(el.firstChild.dataset.card, "prior");
  await act(() => setWorldStateOverride(null));
  assert.equal(el.textContent, "next day");
  assert.equal(el.firstChild.dataset.owner, "current");
  assert.equal(el.firstChild.dataset.card, "current");
  await update("next day", { ...owner("current"), divisionOf: { west: "capital" } });
  assert.equal(el.firstChild.dataset.district, "capital");
  await act(() => setWorldStateOverride({ basemap: "reveal", ...owner("prior") }));
  await change();
  assert.equal(el.textContent, "empty");
  assert.equal(el.firstChild.dataset.card, undefined);
  assert.equal(getWorldStateSnapshot(), null);
  await change();
  assert.equal(jobs.length, 3);
  await act(async () => jobs[2].resolve({ basemap: "new" }));
  await act(async () => jobs[1].resolve({ basemap: "previous" }));
  assert.equal(el.textContent, "new");
  assert.equal(getWorldStateSnapshot().basemap, "new");
  await show(true);
  await change();
  assert.equal(jobs.length, 3, "a closed map must not prefetch a new save");
});
