/*! Open Historia — tests: a game part a mod moves off what holds it takes that ground along © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/ui/uiPartsGround.test.js
//
// The owner, 2026-12-08, with two pictures: what a mod was to show (the Actions
// and Rostra buttons moved out of the dock, whole) against what the game showed
// (the dock, and nothing where they went). The dock's buttons are near
// see-through: their look is the dock's dark glass behind them.

import test from "node:test";
import assert from "node:assert/strict";
import { groundOf, groundRule, layOver, rgbaOf } from "./uiParts.js";

// A page of three boxes: the map's root (paints nothing), the dock (dark glass, blurred) and a button in it.
const page = () => {
  const root = { parentElement: null, style: { backgroundColor: "rgba(0, 0, 0, 0)" }, rect: { left: 0, top: 0, width: 1280, height: 720 } };
  const dock = { parentElement: root, style: { backgroundColor: "rgba(18, 18, 22, 0.8)", backdropFilter: "blur(12px)" }, rect: { left: 8, top: 648, width: 205, height: 64 } };
  const button = { parentElement: dock, style: { backgroundColor: "rgba(255, 255, 255, 0.04)", translate: "none" }, rect: { left: 84, top: 654, width: 53, height: 53 } };
  return { root, dock, button, look: { styleOf: (element) => element.style, rectOf: (element) => element.rect } };
};

test("colours are read as the page writes them and laid one over another as it lays them", () => {
  assert.deepEqual(rgbaOf("rgb(1, 2, 3)"), [1, 2, 3, 1]);
  assert.deepEqual(rgbaOf("rgba(255, 255, 255, 0.04)"), [255, 255, 255, 0.04]);
  assert.equal(rgbaOf("color(srgb 1 0 0)"), null, "what it cannot read it leaves alone");
  const laid = layOver([255, 255, 255, 0.5], [0, 0, 0, 1]);
  assert.deepEqual(laid.map(Math.round), [128, 128, 128, 1]);
});

test("a button's ground is the dock's glass under its own see-through face, and the dock's blur", () => {
  const { button, look } = page();
  const ground = groundOf(button, look);
  assert.equal(ground.backdrop, "blur(12px)");
  assert.deepEqual(ground.box, { left: 8, top: 648, width: 205, height: 64 });
  assert.ok(ground.colour[3] > 0.8 && ground.colour[0] < 40, `a dark, nearly solid ground: ${ground.colour}`);
});

test("moved out of the dock, the button takes the dock's ground along; moved within it, it is left as it is", () => {
  const { button, look } = page();
  const out = groundRule({ part: "hud.actions", x: 0, y: 120 }, button, look);
  assert.match(out, /^\[data-oh-part="hud\.actions"\] \{ background-color: rgba\(\d+, \d+, \d+, 0\.8\d*\) !important; backdrop-filter: blur\(12px\); -webkit-backdrop-filter: blur\(12px\); \}\n$/);
  assert.equal(groundRule({ part: "hud.actions", x: 40, y: 0 }, button, look), "", "still inside the dock: it stands on its ground already");
  assert.equal(groundRule({ part: "hud.actions", x: 0, y: 0 }, button, look), "", "not moved");
  assert.equal(groundRule({ part: "hud.actions", x: 0, y: 120, picture: "data:image/png;base64,AA==" }, button, look), "", "re-dressed with a picture: the picture is its look");
  assert.equal(groundRule({ part: "hud.actions", x: 0, y: 120, tint: "#2BC1F3" }, button, look), "", "given a colour: that is its ground");
});

test("where it stands is its box less the move it shows now: a move still sliding is not counted twice", () => {
  const { button, look } = page();
  // Half-way up: the page shows it 60 px above home, with 60 still to go. Asked to go back home, it is inside again.
  button.style.translate = "0px -60px";
  button.rect = { ...button.rect, top: 594 };
  assert.equal(groundRule({ part: "hud.actions", x: 10, y: 0 }, button, look), "");
  assert.notEqual(groundRule({ part: "hud.actions", x: 0, y: 120 }, button, look), "");
});

test("a part with a solid face of its own, or nothing painting behind it, is left alone", () => {
  const { button, dock, look } = page();
  button.style.backgroundColor = "rgb(30, 30, 30)";
  assert.equal(groundRule({ part: "hud.actions", x: 0, y: 120 }, button, look), "");
  button.style.backgroundColor = "rgba(255, 255, 255, 0.04)";
  dock.style = { backgroundColor: "rgba(0, 0, 0, 0)" };
  assert.equal(groundRule({ part: "hud.actions", x: 0, y: 120 }, button, look), "");
});
