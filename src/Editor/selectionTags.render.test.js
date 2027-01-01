import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const require = createRequire(import.meta.url);
const { buildSync } = require("esbuild");
const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL("./SelectionInspector.jsx", import.meta.url))],
  bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic",
  loader: { ".js": "jsx", ".css": "empty" },
  external: ["react", "../runtime/ColorPicker.jsx"], logLevel: "silent",
});

const mount = t => {
  const dom = new JSDOM("<!doctype html><body><main></main></body>", { url: "http://localhost/" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { act, createElement: h } = require("react");
  const { createRoot } = require("react-dom/client");
  const mod = { exports: {} };
  const resolve = path => path.endsWith("ColorPicker.jsx") ? () => null : require(path);
  new Function("require", "module", "exports", outputFiles[0].text)(resolve, mod, mod.exports);
  const root = createRoot(document.querySelector("main"));
  t.after(() => {
    act(() => root.unmount());
    dom.window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  const calls = [];
  const claims = [];
  const api = {
    getRegionSummary: id => ({ id, owner: id, name: id + " City" }),
    listOwners: () => ["Alba", "Bora"],
    setRegionAttrs: (ids, patch) => claims.push([ids, patch]),
  };
  const render = (id, props) => act(() => root.render(id ? h(mod.exports.default, {
    api, types: [], colors: {}, selection: [id], setTags: (...args) => calls.push(args), ...props,
  }) : null));
  const type = (input, value) => act(() => {
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const tags = () => [...document.querySelectorAll("input[list]")].slice(-2);
  return { act, api, calls, claims, render, type, tags };
};

test("a keyboard change of selection sends pending tags and claims to their original regions", t => {
  const { render, type, tags, calls, claims } = mount(t);
  render("Alba");
  type(tags()[0], "Coastal");
  type(tags()[1], "Bora");
  render("Bora");
  assert.deepEqual(calls, [["Alba", ["Coastal"]]]);
  assert.deepEqual(claims, [[["Alba"], { claimants: ["Bora"] }]]);
  assert.deepEqual(tags().map(input => input.value), ["", ""]);
  type(tags()[0], "River");
  render(null);
  assert.deepEqual(calls[1], ["Bora", ["River"]]);
});

test("pressing outside and then blurring commits once, with the latest tags", t => {
  const { render, type, tags, calls, act } = mount(t);
  render("Alba");
  const [field] = tags();
  type(field, "  River  ");
  render("Alba", { tags: { Alba: ["Coastal"] } });
  act(() => {
    document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
    field.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
  });
  render(null);
  assert.deepEqual(calls, [["Alba", ["Coastal", "River"]]]);
});

test("undo during a pending shoreline read cannot change the new geometry or commit another undo step", async t => {
  const { render, api, type, act } = mount(t);
  const frames = new Map();
  let tick = 0, resolve, moved = 0, committed = 0;
  globalThis.requestAnimationFrame = callback => { frames.set(++tick, callback); return tick; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  const flush = () => act(() => {
    for (const [id, callback] of frames) { frames.delete(id); callback(); }
  });
  const session = {
    current: () => true,
    preview: () => { moved++; return true; },
    commit: () => { committed++; return true; },
  };
  api.fitBackground = () => true;
  api.fitToBackground = () => new Promise(ready => { resolve = ready; });
  render("Alba");
  const slider = document.querySelector("input[type=range]");
  type(slider, "3");
  render("Alba", { regionEpoch: 1 });
  render("Alba", { regionEpoch: 2 });
  await act(async () => resolve(session));
  flush();
  assert.equal(moved, 0);
  assert.equal(slider.value, "0");
  assert.doesNotMatch(document.body.textContent, /Reading the background/);
  type(slider, "2");
  await act(async () => resolve(session));
  flush();
  assert.equal(moved, 1);
  render(null);
  assert.equal(committed, 1);
});
