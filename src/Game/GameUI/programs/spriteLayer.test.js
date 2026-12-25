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
  PointerEvent: window.PointerEvent,
});

const { holdPointerForSprites, registerSpriteHits, spriteOwnerAt, SPRITE_UI_ATTRIBUTE } = await import("../../../runtime/ui/spriteHits.js");
const { applyParts, groundRule, pressPart } = await import("../../../runtime/ui/uiParts.js");

// The map's canvas under the sprites, and what it hears.
const setUp = () => {
  const holder = document.createElement("div");
  holder.innerHTML = '<canvas id="map"></canvas>';
  document.body.appendChild(holder);
  const map = holder.querySelector("#map");
  const heard = [];
  for (const type of ["pointerdown", "mousedown", "pointermove", "mousemove", "pointerup", "mouseup", "click", "dblclick", "wheel", "contextmenu"]) map.addEventListener(type, (event) => heard.push(type));
  return { holder, map, heard };
};
// (As the pointer makes them: a click counts its presses, `detail`; one by the keyboard has none.)
const fire = (element, type, x, y, extra = {}) => {
  const Kind = type === "wheel" ? window.WheelEvent : window.MouseEvent;
  const detail = type === "click" || type === "auxclick" ? 1 : type === "dblclick" ? 2 : 0;
  element.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, detail, ...extra }));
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

// Review of 2026-12-08 (pre-push): the press was one string for every pointer, reset by the click,
// never by the pointer let go, and blind to a mod pressing a button by itself.
const pointer = (element, type, x, y, extra = {}) => element.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", isPrimary: true, ...extra }));
// A whole click of the mouse, as the browser makes it.
const clickAt = (element, x, y, count = 1) => {
  pointer(element, "pointerdown", x, y, { buttons: 1 });
  fire(element, "mousedown", x, y, { buttons: 1, detail: count });
  pointer(element, "pointerup", x, y);
  fire(element, "mouseup", x, y, { detail: count });
  fire(element, "click", x, y, { detail: count });
  if (count === 2) fire(element, "dblclick", x, y);
};

test("a double click on an opaque sprite is the sprite's whole: the map never hears it, nor zooms", () => {
  const { holder, map, heard } = setUp();
  const stopHits = registerSpriteHits("mod-a", 0, (x) => opaque(x));
  const stop = holdPointerForSprites(window);
  clickAt(map, 150, 10, 1);
  clickAt(map, 150, 10, 2);
  assert.deepEqual(heard, []);
  // Off the sprite, the map hears its double click.
  clickAt(map, 400, 10, 1);
  clickAt(map, 400, 10, 2);
  assert.ok(heard.includes("dblclick"));
  stop();
  stopHits();
  holder.remove();
});

test("a mod presses a game button by itself, during a press on a sprite or after one let go off it; a keyboard click is never held", () => {
  const { holder, map, heard } = setUp();
  const button = document.createElement("button");
  button.setAttribute("data-oh-part", "hud.diplomacy");
  holder.appendChild(button);
  const pressed = [];
  button.addEventListener("click", (event) => pressed.push(event.detail));
  const stopHits = registerSpriteHits("mod-a", 0, (x) => opaque(x));
  const stop = holdPointerForSprites(window);
  // (a) "sprite clicked → the button does its normal job", within the press: the button does it, and the rest of
  // the player's press is still the sprite's.
  pointer(map, "pointerdown", 150, 10, { buttons: 1 });
  assert.equal(pressPart("hud.diplomacy"), true);
  assert.equal(pressed.length, 1, "the mod's own press went through");
  pointer(map, "pointerup", 150, 10);
  fire(map, "click", 150, 10);
  assert.deepEqual(heard, [], "the player's let-go and click stayed the sprite's");
  // (b) A press on the sprite let go off it: the next press by a script, or by the keyboard, is not swallowed.
  pointer(map, "pointerdown", 150, 10, { buttons: 1 });
  pointer(map, "pointerup", 400, 10);
  assert.equal(pressPart("hud.diplomacy"), true);
  button.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
  assert.equal(pressed.length, 3, "a timed doNormalJob and a keyboard click both reached the button");
  stop();
  stopHits();
  holder.remove();
});

test("two pointers at once are two presses: a pen on the sprite, a finger panning the map", () => {
  const { holder, map, heard } = setUp();
  const stopHits = registerSpriteHits("mod-a", 0, (x) => opaque(x));
  const stop = holdPointerForSprites(window);
  pointer(map, "pointerdown", 150, 10, { pointerId: 7, pointerType: "pen", buttons: 1 });
  pointer(map, "pointerdown", 400, 10, { pointerId: 8, pointerType: "touch", isPrimary: false, buttons: 1 });
  pointer(map, "pointermove", 160, 10, { pointerId: 8, pointerType: "touch", isPrimary: false, buttons: 1 });
  pointer(map, "pointermove", 160, 10, { pointerId: 7, pointerType: "pen", buttons: 1 });
  pointer(map, "pointerup", 160, 10, { pointerId: 8, pointerType: "touch", isPrimary: false });
  pointer(map, "pointerup", 160, 10, { pointerId: 7, pointerType: "pen" });
  assert.deepEqual(heard, ["pointerdown", "pointermove", "pointerup"], "the finger's pan, whole; nothing of the pen's");
  stop();
  stopHits();
  holder.remove();
});

test("one movement of the pointer asks the sprites once, and the page what lies there only where a sprite is", () => {
  const { holder, map } = setUp();
  let asked = 0;
  const stopHits = registerSpriteHits("mod-a", 0, (x) => {
    asked += 1;
    return opaque(x);
  });
  let looked = 0;
  document.elementsFromPoint = () => {
    looked += 1;
    return [document.body];
  };
  const stop = holdPointerForSprites(window);
  const move = (x) => {
    for (const type of ["pointermove", "mousemove", "pointerover", "mouseover"]) fire(map, type, x, 10);
  };
  move(400);
  assert.equal(asked, 1, "the sprites asked once for the four events of one move");
  assert.equal(looked, 0, "no sprite there: the page is not asked what lies under it");
  move(150);
  assert.equal(asked, 2);
  assert.ok(looked >= 1 && looked <= 4);
  stop();
  stopHits();
  delete document.elementsFromPoint;
  holder.remove();
});

// Alpha, 2026-12-08: a game button a mod moved out of the dock keeps the dock's glass. With the pointer
// held for sprites: it is seen, and clicked where it is opaque its script presses it for real.
test("a game button moved out of the dock: it keeps the dock's glass, and a click on it reaches the button through its script", () => {
  const holder = document.createElement("div");
  holder.innerHTML = '<div data-oh-part="hud.dock"><button data-oh-part="hud.diplomacy">D</button></div>';
  document.body.appendChild(holder);
  const dock = holder.querySelector('[data-oh-part="hud.dock"]');
  const button = holder.querySelector('[data-oh-part="hud.diplomacy"]');
  const rects = new Map([[dock, { left: 8, top: 648, width: 205, height: 64 }], [button, { left: 19, top: 654, width: 53, height: 53 }]]);
  const styles = new Map([[dock, { backgroundColor: "rgba(20, 22, 26, 0.8)", backdropFilter: "blur(12px)" }], [button, { backgroundColor: "rgba(255, 255, 255, 0.05)", translate: "none" }]]);
  const page = { styleOf: (element) => styles.get(element) ?? {}, rectOf: (element) => rects.get(element) };
  assert.match(groundRule({ part: "hud.diplomacy", x: 300, y: 300 }, button, page), /background-color: rgba\(\d+, \d+, \d+, 0\.8\d*\) !important; backdrop-filter: blur\(12px\)/);
  // Moved by the mod; the mod's sprite engine says the button is opaque where it now stands (its script's click).
  applyParts([{ part: "hud.diplomacy", x: 300, y: 300 }]);
  const pressed = [];
  button.addEventListener("click", () => pressed.push("pressed"));
  const stopHits = registerSpriteHits("mod-a", 0, (x) => x >= 300 && x <= 360);
  const stop = holdPointerForSprites(window);
  const heardUnder = [];
  holder.addEventListener("pointerdown", () => heardUnder.push("pointerdown"));
  pointer(button, "pointerdown", 330, 300, { buttons: 1 });
  // (The sprite engine hears the press as the button's and runs its script: doNormalJob.)
  pressPart("hud.diplomacy");
  assert.deepEqual(pressed, ["pressed"], "its script pressed it, there and then");
  pointer(button, "pointerup", 330, 300);
  fire(button, "click", 330, 300);
  assert.deepEqual(pressed, ["pressed"], "once: the player's own click was the sprite's");
  assert.deepEqual(heardUnder, [], "the player's press was the sprite's");
  stop();
  stopHits();
  applyParts([]);
  holder.remove();
});
