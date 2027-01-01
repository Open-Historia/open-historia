// The new-game picker uses a long-lived map and a React list. Change the
// scenario without remounting either, and exercise the same country in both.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const require = createRequire(import.meta.url);
const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/", pretendToBeVisual: true });
globalThis.window = dom.window;
globalThis.document = window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const { act, createElement: h } = require("react");
const { createRoot } = require("react-dom/client");

const regions = {
  type: "FeatureCollection",
  features: [{
    type: "Feature",
    properties: { id: "one", owner: "FRA", gid0: "FRA" },
    geometry: { type: "Polygon", coordinates: [[[1, 45], [3, 45], [3, 47], [1, 47], [1, 45]]] },
  }],
};
const countryOptions = [{ code: "FRA", name: "France" }];

let map;
class PickerMap {
  handlers = {};
  overlays = [];
  fits = [];
  constructor({ layers, target }) {
    this.layers = layers;
    this.target = target;
    map = this;
  }
  get source() { return this.layers[1].getSource(); }
  getLayers() {
    return {
      getArray: () => this.layers,
      remove: (layer) => this.layers.splice(this.layers.indexOf(layer), 1),
      insertAt: (i, layer) => this.layers.splice(i, 0, layer),
    };
  }
  on(type, handler) { this.handlers[type] = handler; }
  forEachFeatureAtPixel(pixel, visit) { return visit(this.source.getFeatures()[0]); }
  getTargetElement() { return this.target; }
  addOverlay(overlay) { this.overlays.push(overlay); }
  removeOverlay(overlay) { this.overlays = this.overlays.filter((item) => item !== overlay); }
  getView() { return { fit: (extent) => this.fits.push(extent) }; }
  setTarget(target) { this.target = target; }
  dispose() {}
}

let stock;
const load = () => {
  const { outputFiles } = require("esbuild").buildSync({
    entryPoints: [fileURLToPath(new URL("./CountryPickerMap.jsx", import.meta.url))],
    bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic",
    loader: { ".js": "jsx", ".css": "empty" },
    external: ["react", "react-dom", "react/jsx-runtime", "ol/Map", "../../runtime/countryLabels.js"],
    logLevel: "silent",
  });
  const modules = {
    "ol/Map": PickerMap,
    "../../runtime/countryLabels.js": { loadRegionLabelGeometry: () => stock },
  };
  const module = { exports: {} };
  const resolve = (id) => modules[id] ?? require(id);
  new Function("require", "module", "exports", outputFiles[0].text)(resolve, module, module.exports);
  return module.exports.default;
};
const Picker = load();

const mount = async (t, props) => {
  t.mock.method(globalThis, "fetch", async () => ({ json: async () => ({ France: [21, 32, 43] }) }));
  const el = document.createElement("div");
  const root = createRoot(el);
  t.after(() => act(() => root.unmount()));
  const show = (changes) => act(async () => root.render(h(Picker, {
    countryOptions, regionsGeojson: regions, ...props, ...changes,
  })));
  await show({});
  return { el, show };
};

test("a map click uses the same scenario and current handler as the country list", async (t) => {
  const picked = [];
  const { el, show } = await mount(t, { onPickCountry: () => picked.push("initial") });
  const first = map;
  const onPickCountry = (code) => picked.push(code);
  await show({ onPickCountry });
  assert.equal(map, first);
  await act(() => map.handlers.singleclick({}));
  await act(() => el.querySelector("[data-oh-country-option]").click());
  assert.deepEqual(picked, ["FRA", "FRA"]);
  await show({ onPickCountry, ownerOverrides: { one: "" } });
  await act(() => map.handlers.pointermove({}));
  await act(() => map.handlers.singleclick({}));
  assert.equal(map.target.style.cursor, "");
  assert.equal(picked.length, 2, "an unclaimed region must not pick its original country");
});

test("stock and custom palettes reach the rows as soon as the map is painted", async (t) => {
  const { el, show } = await mount(t, {});
  const border = () => el.querySelector("[data-oh-country-option]").style.borderLeftColor;
  assert.equal(border(), "rgb(21, 32, 43)");
  await show({ colors: { France: [73, 84, 95] } });
  assert.equal(border(), "rgb(73, 84, 95)");
  await show({});
  assert.equal(border(), "rgb(21, 32, 43)");
});

test("switching selection tools shows only the current deployment pin", async (t) => {
  const { show } = await mount(t, {});
  const point = [2, 46];
  await show({ selectionMode: "point", selectedPoint: point });
  assert.equal(map.overlays.length, 1);
  assert.ok(map.overlays[0].getPosition());
  await show({ selectionMode: "regions" });
  assert.equal(map.overlays.length, 0);
});

test("a requested region is focused when its geometry arrives and old loads cannot replace the map", async (t) => {
  const first = Promise.withResolvers();
  stock = first.promise;
  const { show } = await mount(t, { regionsGeojson: null, focusRegionId: "one" });
  assert.equal(map.fits.length, 0);
  await act(async () => first.resolve(regions));
  assert.equal(map.fits.length, 1);
  const old = Promise.withResolvers();
  stock = old.promise;
  await show({ ownerOverrides: { one: "Old" } });
  await show({ regionsGeojson: regions, ownerOverrides: { one: "New" } });
  await act(async () => old.resolve(regions));
  assert.deepEqual(map.source.getFeatures().map((feature) => feature.get("owner")), ["New"]);
});

test("code and name scenarios pick by the active option and ignore non-playable countries", async (t) => {
  const picked = [];
  stock = Promise.resolve(regions);
  const { show } = await mount(t, { regionsGeojson: null, onPickCountry: (code) => picked.push(code) });
  await act(() => map.handlers.singleclick({}));
  await show({ regionsGeojson: regions, countryOptions: [{ code: "France", name: "France" }] });
  await act(() => map.handlers.singleclick({}));
  await show({ countryOptions: [] });
  await act(() => map.handlers.singleclick({}));
  assert.deepEqual(picked, ["FRA", "France"]);
});

test("an invalid scenario geometry loads the fallback, while a deliberately blank map stays blank", async (t) => {
  stock = Promise.resolve(regions);
  const { show } = await mount(t, { regionsGeojson: { type: "malformed" } });
  assert.equal(map.source.getFeatures().length, 1);
  await show({ regionsGeojson: { type: "FeatureCollection", features: [] } });
  assert.equal(map.source.getFeatures().length, 0);
});
