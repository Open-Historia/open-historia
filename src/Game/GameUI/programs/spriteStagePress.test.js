/*! Open Historia — tests: a game button pressed on the mod editor's stage while the sprites run © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/programs/spriteStagePress.test.js
//
// The owner, 2026-12-08: "when it says it's running and I do stuff nothing
// happens". On the editor's stage a press on one of the game's buttons drawn on
// the board (StageEditor.jsx Board: [data-oh-board-part]) is handed to the
// sprites as that button's click (clickSink), and reaches its scripts. Checked
// here on the real ModSprites (SpriteLayer.jsx), in jsdom, with the game's
// pointer hold for sprites on the window as well (spriteHits.js): the press is
// the button's once, and never counted a second time as a press on the stage.

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
const { window } = dom;
Object.assign(globalThis, {
  window,
  document: window.document,
  localStorage: window.localStorage,
  Element: window.Element,
  HTMLElement: window.HTMLElement,
  MouseEvent: window.MouseEvent,
  PointerEvent: window.PointerEvent,
  CustomEvent: window.CustomEvent,
  Image: window.Image,
  getComputedStyle: window.getComputedStyle.bind(window),
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true });
// (Frames timed by the page's own clock, as a browser times them: jsdom's are on a clock of its own.)
const frameTimers = new Set();
globalThis.requestAnimationFrame = (done) => {
  const timer = setTimeout(() => {
    frameTimers.delete(timer);
    done(performance.now());
  }, 16);
  frameTimers.add(timer);
  return timer;
};
globalThis.cancelAnimationFrame = (timer) => {
  clearTimeout(timer);
  frameTimers.delete(timer);
};

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");
const React = require("react");
const { createRoot } = require("react-dom/client");
const { act } = React;

// The real layer, bundled as the game's build bundles it (React from the page's own).
const loadLayer = () => {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [fileURLToPath(new URL("./SpriteLayer.jsx", import.meta.url))],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "browser",
    external: ["react", "react-dom", "react-dom/*", "react/*"],
    loader: { ".js": "jsx" },
    logLevel: "error",
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
  return module.exports;
};

const { parseProgramText } = await import("../../../runtime/language/text.js");
const { registerSpriteHits, holdPointerForSprites } = await import("../../../runtime/ui/spriteHits.js");

const frames = async (count) => {
  for (let at = 0; at < count; at += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(() => new Promise((resolve) => globalThis.requestAnimationFrame(() => resolve())));
  }
};

test("on the editor's stage, a press on a game button while the sprites run reaches its scripts, once", async () => {
  const { ModSprites } = loadLayer();
  const program = parseProgramText('when this sprite clicked {\n  doNormalJob("myself")\n}', { kind: "stage" });
  assert.equal(program.ok, true, program.error?.message);
  const mod = { id: "mod-stage", name: "Stage", stage: { sprites: [], parts: [{ part: "hud.diplomacy", name: "Diplomacy button", program: program.program }] } };
  const pressed = [];
  const parts = { rect: (id) => (id === "hud.diplomacy" ? { x: -600, y: -320, width: 53, height: 53 } : null), press: (id) => pressed.push(id) };
  // The board: the stand-in for the button, beside the sprites' box, as StageEditor.jsx Board draws them.
  const board = document.createElement("div");
  document.body.appendChild(board);
  const sink = { current: null };
  const root = createRoot(board);
  await act(async () => {
    root.render(React.createElement(ModSprites, { clickSink: sink, keysFrom: "self", live: false, mod, parts, screen: { width: 1280, height: 720 } }));
  });
  const standIn = document.createElement("div");
  standIn.setAttribute("data-oh-board-part", "hud.diplomacy");
  // (Board: onPointerDown on the stand-in hands the click to the sprites.)
  standIn.addEventListener("pointerdown", () => sink.current?.({ part: "hud.diplomacy", x: -600, y: -320 }));
  board.appendChild(standIn);
  // The game's hold for sprites on the window, with an opaque sprite of a game's mod elsewhere on the screen.
  const offHits = registerSpriteHits("mod-game", 0, (x) => x >= 900);
  const stopHold = holdPointerForSprites(window);
  await frames(3);
  assert.equal(typeof sink.current, "function", "the sprites take clicks from the board");
  standIn.dispatchEvent(new window.PointerEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 40, clientY: 40, buttons: 1, pointerId: 1, pointerType: "mouse" }));
  standIn.dispatchEvent(new window.PointerEvent("pointerup", { bubbles: true, cancelable: true, clientX: 40, clientY: 40, pointerId: 1, pointerType: "mouse" }));
  standIn.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, clientX: 40, clientY: 40, detail: 1 }));
  await frames(6);
  assert.deepEqual(pressed, ["hud.diplomacy"], "its script ran: it did its normal job, once");
  stopHold();
  offHits();
  await act(async () => root.unmount());
  board.remove();
  window.close();
});
