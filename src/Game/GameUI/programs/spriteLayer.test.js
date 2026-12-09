/*! Open Historia — tests: the mods' sprites and the pointer, and a script's question © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/programs/spriteLayer.test.js
//
// Review of 2026-12-08: a sprite's see-through area blocked map drags, the
// wheel, scrolling and hover (only clicks were passed on); a click passed
// through one mod's sprite onto another's was lost; and a script's question
// took the keyboard from whatever the player was typing in, without saying
// which mod asked.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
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
});

const { holdPointerForSprites, registerSpriteHits, spriteOwnerAt, SPRITE_UI_ATTRIBUTE } = await import("../../../runtime/ui/spriteHits.js");

// The map's canvas under the sprites, and what it hears.
const setUp = () => {
  const holder = document.createElement("div");
  holder.innerHTML = '<canvas id="map"></canvas>';
  document.body.appendChild(holder);
  const map = holder.querySelector("#map");
  const heard = [];
  for (const type of ["pointerdown", "mousedown", "pointermove", "mousemove", "pointerup", "mouseup", "click", "wheel", "contextmenu"]) map.addEventListener(type, (event) => heard.push(type));
  return { holder, map, heard };
};
const fire = (element, type, x, y, extra = {}) => {
  const Kind = type === "wheel" ? window.WheelEvent : window.MouseEvent;
  element.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, ...extra }));
};
// A sprite opaque over x 100..200 (its box is wider: 50..250, see-through at its sides).
const opaque = (x) => x >= 100 && x <= 200;

test("a see-through part of a sprite passes everything to the game: a drag, the wheel, hover, a right click", () => {
  const { holder, map, heard } = setUp();
  const stopHits = registerSpriteHits("mod-a", 0, (x) => opaque(x));
  const stop = holdPointerForSprites(window);
  // At x 60, in the sprite's box but see-through: the map hears a whole drag, the wheel, a hover and a right click.
  fire(map, "pointerdown", 60, 10, { buttons: 1 });
  fire(map, "pointermove", 70, 10, { buttons: 1 });
  fire(map, "pointerup", 70, 10);
  fire(map, "click", 70, 10);
  fire(map, "wheel", 60, 10);
  fire(map, "mousemove", 60, 10);
  fire(map, "contextmenu", 60, 10);
  assert.deepEqual(heard, ["pointerdown", "pointermove", "pointerup", "click", "wheel", "mousemove", "contextmenu"]);
  // On its opaque pixels: none of it reaches the map.
  heard.length = 0;
  fire(map, "pointerdown", 150, 10, { buttons: 1 });
  fire(map, "mousedown", 150, 10, { buttons: 1 });
  fire(map, "pointermove", 160, 10, { buttons: 1 });
  fire(map, "pointerup", 160, 10);
  fire(map, "click", 160, 10);
  fire(map, "wheel", 150, 10);
  fire(map, "pointermove", 150, 10);
  fire(map, "contextmenu", 150, 10);
  assert.deepEqual(heard, []);
  // A drag of the map begun off the sprite carries on over it, to its end.
  fire(map, "pointerdown", 20, 10, { buttons: 1 });
  fire(map, "pointermove", 150, 10, { buttons: 1 });
  fire(map, "pointerup", 150, 10);
  assert.deepEqual(heard, ["pointerdown", "pointermove", "pointerup"]);
  // After a press on the sprite let go off it, hover elsewhere reaches the map again.
  heard.length = 0;
  fire(map, "pointerdown", 150, 10, { buttons: 1 });
  fire(map, "pointerup", 400, 10);
  fire(map, "pointermove", 400, 10);
  assert.deepEqual(heard, ["pointermove"]);
  stop();
  stopHits();
  holder.remove();
});

test("the topmost opaque sprite at a point takes it, whichever mod's it is; a script's question box is its own", () => {
  const offA = registerSpriteHits("mod-a", 0, (x) => x >= 100 && x <= 200);
  const offB = registerSpriteHits("mod-b", 1, (x) => x >= 150 && x <= 300);
  assert.equal(spriteOwnerAt(120, 0), "mod-a");
  assert.equal(spriteOwnerAt(160, 0), "mod-b", "drawn over mod A's");
  assert.equal(spriteOwnerAt(250, 0), "mod-b", "where mod A's sprite is see-through or absent, mod B's is under the pointer");
  assert.equal(spriteOwnerAt(400, 0), "");
  offB();
  assert.equal(spriteOwnerAt(160, 0), "mod-a");
  offA();
  // A press in a mod's question box is the box's, sprite under it or not.
  const off = registerSpriteHits("mod-a", 0, () => true);
  const stop = holdPointerForSprites(window);
  const form = document.createElement("form");
  form.setAttribute(SPRITE_UI_ATTRIBUTE, "");
  const field = document.createElement("input");
  form.appendChild(field);
  document.body.appendChild(form);
  const heard = [];
  field.addEventListener("mousedown", (event) => heard.push(event.defaultPrevented ? "prevented" : "mousedown"));
  fire(field, "pointerdown", 10, 10, { buttons: 1 });
  fire(field, "mousedown", 10, 10, { buttons: 1 });
  assert.deepEqual(heard, ["mousedown"]);
  stop();
  off();
  form.remove();
});

test("a script's question never takes the keyboard, and always says which mod asks", () => {
  const require = createRequire(import.meta.url);
  const { transformSync } = require("esbuild");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { createElement } = require("react");
  for (const file of ["./SpriteLayer.jsx", "./ModQuestion.jsx"]) assert.equal(/autoFocus/.test(fs.readFileSync(new URL(file, import.meta.url), "utf8")), false, `${file}: nothing takes focus by itself`);
  const { code } = transformSync(fs.readFileSync(new URL("./ModQuestion.jsx", import.meta.url), "utf8"), { loader: "jsx", format: "cjs" });
  const module = { exports: {} };
  new Function("require", "module", "exports", code)(require, module, module.exports);
  const html = renderToStaticMarkup(createElement(module.exports.ModQuestion, { id: "q", modName: "Trade Winds", question: "Your API key?", onAnswer: () => {} }));
  assert.match(html, /The mod Trade Winds asks:/);
  assert.match(html, /Your API key\?/);
  assert.equal(/autofocus/i.test(html), false);
});
