import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const badge = fs.readFileSync(
  path.resolve(here, "../src/Game/GameUI/other.jsx"),
  "utf8",
);

test("player badge follows the active campaign from the library store", () => {
  assert.match(badge, /import \{ useLibraryState \} from "\.\.\/\.\.\/runtime\/library\.js"/);
  assert.match(badge, /const \{ activeGame \} = useLibraryState\(\)/);
  assert.match(badge, /const activeGameCountry = String\(activeGame\?\.country \|\| ""\)\.trim\(\)/);
});

test("badge no longer boots player identity from cached game.json", () => {
  assert.doesNotMatch(badge, /readJson\(JSON_URLS\.game/);
  assert.doesNotMatch(badge, /getNationFlags, readJson/);
});

test("normal in-campaign game and world update listeners remain intact", () => {
  assert.match(badge, /window\.addEventListener\("oh:game-updated", onGameUpdated\)/);
  assert.match(badge, /window\.addEventListener\("oh:world-updated", onWorldUpdated\)/);
});

// Render the live badge with deferred campaign data. Keep the actual image
// and error fallback, so an old load or an error on a detached image is observable.
const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/" });
globalThis.window = dom.window;
globalThis.document = window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
const { buildSync } = require("esbuild");
const { createElement, act } = require("react");
const { createRoot } = require("react-dom/client");

function badgePage(t) {
  let activeGame;
  const loads = [];
  const runtime = {
    JSON_URLS: { flags: "flags" },
    getNationFlags: async () => ({ imageUrl: "/" + activeGame.id }),
    drawableFlags: (flags) => flags,
    isPolityLandless: (world) => world.landless,
    readWorldState: (options) => {
      const job = Promise.withResolvers();
      loads.push({ ...job, options });
      return job.promise;
    },
    useIsMobile: () => false, SAFE_BOTTOM: "0px",
    useCountryDisplayName: (country) => country,
    flagEmojiFromGid: () => null,
    flagImageUrlFromGid: () => "/stock",
    bundledFlagUrl: (url) => url,
    resolveChosenPolityFlag: () => ({}),
    resolvePolityFlag: ({ flags }) => flags,
    useLibraryState: () => ({ activeGame }),
  };
  const { outputFiles } = buildSync({
    entryPoints: [path.resolve(here, "../src/Game/GameUI/other.jsx")],
    bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic",
    external: ["react", "react/jsx-runtime", "../../runtime/*"],
    logLevel: "silent",
  });
  const mod = { exports: {} };
  const resolve = (id) => id.startsWith("../../runtime/") ? runtime : require(id);
  new Function("require", "module", "exports", outputFiles[0].text)(resolve, mod, mod.exports);
  const el = document.createElement("div");
  const root = createRoot(el);
  t.after(() => act(() => root.unmount()));
  const show = async (id) => {
    activeGame = { id, country: "France" };
    await act(() => root.render(createElement(mod.exports.Other, { dockStyle: {} })));
  };
  const emit = async (name, detail) => act(() => window.dispatchEvent(new window.CustomEvent(name, { detail })));
  return { loads, show, emit, el, image: () => el.querySelector("img")?.getAttribute("src") };
}

test("campaign switch invalidates badge state even when the new country name matches", async (t) => {
  const { loads, show, image } = badgePage(t);
  await show("one");
  await act(async () => loads[0].resolve({}));
  assert.equal(image(), "/one");
  await show("two");
  assert.notEqual(image(), "/one");
  await show("three");
  await act(async () => loads[2].resolve({}));
  await act(async () => loads[1].resolve({ landless: true }));
  assert.equal(image(), "/three");
});

test("campaign activation refreshes once and cannot overwrite later world updates or flag edits", async (t) => {
  const { loads, show, emit, el, image } = badgePage(t);
  await show("one");
  await show("one");
  assert.equal(loads.length, 1);
  assert.deepEqual(loads[0].options, { force: true });
  await emit("oh:world-updated", { world: { landless: true } });
  await emit("oh:runtime-json-updated", { url: "flags", value: { imageUrl: "/edited" } });
  await act(async () => loads[0].resolve({}));
  assert.equal(image(), undefined);
  await emit("oh:world-updated", { world: {} });
  assert.equal(image(), "/edited");
  const old = el.querySelector("img");
  await act(() => old.dispatchEvent(new window.Event("error")));
  assert.equal(image(), undefined);
  await emit("oh:runtime-json-updated", { url: "flags", value: { imageUrl: "/fixed" } });
  await act(() => old.dispatchEvent(new window.Event("error")));
  assert.equal(image(), "/fixed");
  await emit("oh:game-updated", { game: { country: "Italy" } });
  assert.match(el.querySelector("button").title, /Italy/);
});
