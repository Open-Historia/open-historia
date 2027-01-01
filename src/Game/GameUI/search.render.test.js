import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/" });
globalThis.window = dom.window;
globalThis.document = window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
const { createElement, act } = require("react");
const { createRoot } = require("react-dom/client");
const { transformSync } = require("esbuild");
const source = fs.readFileSync(new URL("./search.jsx", import.meta.url), "utf8");
const { code } = transformSync(source, { loader: "jsx", format: "cjs", jsx: "automatic" });

async function searchPage(t, { fictionalWorld = false, places = [] } = {}) {
  const calls = [];
  const flights = [];
  const empty = [];
  const index = {};
  const runtime = {
    useIsMobile: () => false, useTouchPrimary: () => false, useBackToClose: () => {},
    useDockGeometry: () => ({}), useWorldState: () => ({ fictionalWorld }),
    useRegionLanguage: () => "en", getPrimedScenarioRegionCatalog: () => null,
    getUnits: () => empty, subscribeUnits: () => () => {},
    getWorldPlaceIndex: () => index, subscribeWorldPlaceIndex: () => () => {},
    buildLocalPlaceEntries: () => places, buildUnitPlaceEntries: () => empty,
    regionPlaces: () => empty, uiString: (s) => s, lookupLabel: (s) => s,
    searchLocalPlaces: (rows) => rows,
    dedupeGeocodedPlaces: (rows) => rows, rankGeocodedPlaces: (rows) => rows,
    formatGeocodedPlace: (item) => item, geocodedPlaceFraming: (item) => item,
    geocodedPlaceKind: () => "settlement",
  };
  const mod = { exports: {} };
  const resolve = (id) => id.startsWith("react") ? require(id) : runtime;
  new Function("require", "module", "exports", code)(resolve, mod, mod.exports);
  t.mock.method(globalThis, "fetch", (url, { signal }) => {
    const job = Promise.withResolvers();
    // Complete even if aborted to exercise a response already being decoded.
    calls.push({ signal, query: new URL(url).searchParams.get("q"), finish: (lng) => job.resolve({
      ok: true, json: async () => ({ features: [{ primary: "Found", lng, lat: 45, zoom: 4 }] }),
    }) });
    return job.promise;
  });
  const el = document.createElement("div");
  const root = createRoot(el);
  const mapRef = { current: { flyTo: ({ center }) => flights.push(center) } };
  document.body.append(el);
  t.after(async () => { await act(() => root.unmount()); el.remove(); });
  await act(() => root.render(createElement(mod.exports.Search, { mapRef })));
  const input = el.querySelector("input");
  const type = (value) => act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const press = (key) => act(() => input.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true })));
  await act(() => el.querySelector('[data-oh-part="hud.search"]').click());
  return { calls, flights, type, press, el };
}

test("a fictional map keeps even an explicit Enter search local", async (t) => {
  const { type, press, calls } = await searchPage(t, { fictionalWorld: true });
  await type("Riverlands");
  await press("Enter");
  assert.equal(calls.length, 0);
});

test("replacing or closing a search cancels its pending flight, even if the answer arrives later", async (t) => {
  const { type, press, calls, flights } = await searchPage(t);
  await type("North");
  await press("Enter");
  await type("South");
  await press("Enter");
  assert.deepEqual(calls.map((item) => item.query), ["North", "South"]);
  await act(async () => calls[0].finish(30));
  assert.deepEqual(flights, []);
  await press("Escape");
  await act(async () => calls[1].finish(40));
  assert.deepEqual(flights, []);
  assert.ok(calls.every(({ signal }) => signal?.aborted));
});

test("a repeated Enter shares one lookup and only moves the map once", async (t) => {
  const { type, press, calls, flights } = await searchPage(t);
  await type("Riverside");
  await press("Enter");
  await press("Enter");
  assert.equal(calls.length, 1);
  await act(async () => calls[0].finish(25));
  assert.deepEqual(flights, [[25, 45]]);
});

test("a one-character local name can move the camera without a remote lookup", async (t) => {
  const { type, press, calls, flights } = await searchPage(t, {
    fictionalWorld: true,
    places: [{ key: "place", name: "星", family: "settlement", lng: 18, lat: 50 }],
  });
  await type("星");
  await press("Enter");
  assert.deepEqual(flights, [[18, 50]]);
  assert.equal(calls.length, 0);
});
