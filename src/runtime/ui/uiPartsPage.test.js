/*! Open Historia — tests: the game's parts on the page, as the mods' sprites may and may not touch them © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/ui/uiPartsPage.test.js
//
// On a page (jsdom): a look noted from the game never holds what the player
// typed; the player's way out of a game (the game menu, the leave-the-game
// button) is never hidden, moved, reprogrammed, pressed or covered by a mod;
// only parts of the list reach a style sheet; and a click handed on reaches
// what lies under it as the pointer's own.

import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
const { window } = dom;
Object.assign(globalThis, {
  window,
  document: window.document,
  localStorage: window.localStorage,
  location: window.location,
  Element: window.Element,
  HTMLElement: window.HTMLElement,
  MouseEvent: window.MouseEvent,
  getComputedStyle: window.getComputedStyle.bind(window),
});

const { captureLook, wipeOldLooks } = await import("./partLooks.js");
const { RESERVED_PART_IDS, applyParts, boardLayout, rememberLayout, guardReservedParts, isReservedPart, modMayChange, partRules, pressAt, pressPart, reservedAt, watchPartClicks, MOD_LAYER_ATTRIBUTE } = await import("./uiParts.js");

// An element of the page standing at a place (jsdom lays nothing out).
const placed = (element, [left, top, width, height]) => {
  element.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
  return element;
};
const make = (html) => {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  document.body.appendChild(holder);
  return holder;
};

test("a look never holds what the player typed: a password box shows nothing, a text box only its hint", () => {
  const holder = make(`
    <div data-oh-part="gameMenu.field"><input type="password" value="AIzaSy-the-players-key"></div>
    <input data-oh-part="actions.textBox" type="text" placeholder="Enter your action" value="Invade Portugal at dawn">
    <textarea data-oh-part="rostra.textBox">A draft nobody has seen</textarea>
    <input data-oh-part="search.input" type="text" value="Typed with no hint">`);
  const [field, password] = [holder.querySelector('[data-oh-part="gameMenu.field"]'), holder.querySelector("input[type=password]")];
  placed(field, [0, 0, 300, 40]);
  placed(password, [0, 0, 300, 40]);
  const action = placed(holder.querySelector('[data-oh-part="actions.textBox"]'), [0, 0, 300, 40]);
  const draft = placed(holder.querySelector("textarea"), [0, 0, 300, 80]);
  const bare = placed(holder.querySelector('[data-oh-part="search.input"]'), [0, 0, 200, 30]);
  const all = JSON.stringify([captureLook(field), captureLook(action), captureLook(draft), captureLook(bare)]);
  for (const secret of ["AIzaSy", "Portugal", "draft", "Typed"]) assert.equal(all.includes(secret), false, `${secret} was noted`);
  // The hint the game wrote is drawn, in a hint's paler ink.
  const hinted = captureLook(action);
  assert.equal(hinted.c[0].x, "Enter your action");
  assert.equal(hinted.c[0].o, 0.55);
  // A password box is a box and nothing in it.
  assert.equal(captureLook(field).c?.[0]?.c, undefined);
  holder.remove();
});

test("looks kept before typed words were left out are wiped, unread", () => {
  localStorage.setItem("oh:ui-part-looks", JSON.stringify({ width: 1280, height: 720, looks: { "gameMenu.field": { r: [0, 0, 1, 1], c: [{ x: "secret", r: [0, 0, 1, 1] }] } } }));
  wipeOldLooks(localStorage);
  assert.equal(localStorage.getItem("oh:ui-part-looks"), null);
});

test("the player's way out is reserved: the game menu, its window and settings, and the leave-the-game button", () => {
  for (const id of ["hud.gameMenu", "hud.exit", "hud.topBar", "gameMenu.window", "gameMenu.close", "gameMenu.settingsWindow", "gameMenu.settingsClose", "gameMenu.settingsBack", "gameMenu.field", "gameMenu.dropdownOpen"]) {
    assert.ok(RESERVED_PART_IDS.includes(id), id);
    assert.equal(modMayChange(id), false, id);
  }
  assert.equal(isReservedPart("hud.date"), false);
  assert.equal(modMayChange("hud.date"), true);
  // Hidden, moved, re-dressed: nothing of it reaches the style sheet; the rest of the mod's changes do.
  const css = partRules([
    { part: "hud.gameMenu", shown: false, x: 5000, y: 0, size: 100 },
    { part: "hud.exit", x: 0, y: 0, size: 1, picture: "data:image/png;base64,AAAA" },
    { part: "gameMenu.close", ghost: 100 },
    { part: "hud.date", shown: false },
  ]);
  assert.equal(css.includes("hud.gameMenu") || css.includes("hud.exit") || css.includes("gameMenu.close"), false, css);
  assert.ok(css.includes('[data-oh-part="hud.date"] { visibility: hidden !important; }'), "hidden, it keeps its place");
  // A part holding the way out is not changed either (the page says so).
  assert.equal(partRules([{ part: "hud.session", shown: false }], (id) => id === "hud.session"), "");
});

test("only parts of the list reach the style sheet: a made-up part, or one written to break out of a selector, is nothing", () => {
  const css = partRules([
    { part: '"] , body { display: none } [x="', shown: false },
    { part: "hud.nothingLikeThis", shown: false },
    { part: "__proto__", shown: false },
    { part: "hud.dateText", ghost: 50 },
  ]);
  assert.equal(css, '[data-oh-part="hud.dateText"] { filter: opacity(50%); }\n');
});

test("on the page: the way out is never hidden, pressed or intercepted, and a mod's sprite over it hands the click to it", () => {
  const holder = make(`
    <button data-oh-part="hud.gameMenu" id="menu">menu</button>
    <button data-oh-part="hud.date" id="date">date</button>
    <div ${MOD_LAYER_ATTRIBUTE}=""><img id="sprite" alt=""></div>`);
  const menu = holder.querySelector("#menu");
  const date = holder.querySelector("#date");
  const sprite = holder.querySelector("#sprite");
  let menuClicks = 0;
  let dateClicks = 0;
  menu.addEventListener("click", () => { menuClicks += 1; });
  date.addEventListener("click", () => { dateClicks += 1; });
  // A mod that hides the game menu button and moves the date: only the date's rule is written.
  applyParts([{ part: "hud.gameMenu", shown: false }, { part: "hud.date", x: 10, y: 0 }]);
  const sheet = document.getElementById("oh-part-overrides").textContent;
  assert.equal(sheet.includes("hud.gameMenu"), false);
  assert.ok(sheet.includes("hud.date"));
  // A mod's script never presses it.
  assert.equal(pressPart("hud.gameMenu"), false);
  assert.equal(menuClicks, 0);
  assert.equal(pressPart("hud.date"), true);
  assert.equal(dateClicks, 1);
  // Scripts on it never take its clicks.
  const heard = [];
  const stopWatching = watchPartClicks(["hud.gameMenu", "hud.date"], (id) => heard.push(id));
  menu.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  date.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(heard, ["hud.date"]);
  assert.equal(menuClicks, 1, "the game menu button did its own job");
  stopWatching();
  // A sprite lying over it: the press goes to the game menu button.
  document.elementsFromPoint = () => [sprite, menu, document.body];
  assert.equal(reservedAt(20, 20), menu);
  const stopGuard = guardReservedParts();
  let spriteHeard = 0;
  sprite.addEventListener("click", () => { spriteHeard += 1; });
  sprite.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 20, clientY: 20, detail: 1 }));
  assert.equal(spriteHeard, 0, "the sprite did not get it");
  assert.equal(menuClicks, 2, "the game menu button did");
  stopGuard();
  delete document.elementsFromPoint;
  applyParts([]);
  holder.remove();
});

// Review of 2026-12-08: the scripts' click capture was added before the guard,
// ran first and took a click on a scripted button a mod had moved over the
// game menu button. (The test above stopped the capture before adding the guard.)
test("a scripted button moved over the way out never takes its click, whichever listener was added first", () => {
  for (const order of ["watch first", "guard first"]) {
    const holder = make(`
      <button data-oh-part="hud.gameMenu" id="menu">menu</button>
      <button data-oh-part="hud.date" id="date">date</button>`);
    const menu = holder.querySelector("#menu");
    const date = holder.querySelector("#date");
    let menuClicks = 0;
    let dateClicks = 0;
    menu.addEventListener("click", () => { menuClicks += 1; });
    date.addEventListener("click", () => { dateClicks += 1; });
    // The date button, given a script and moved on top of the game menu button.
    applyParts([{ part: "hud.date", x: -400, y: 0 }]);
    const heard = [];
    const stops = [];
    const watch = () => stops.push(watchPartClicks(["hud.date"], (id) => heard.push(id)));
    const guard = () => stops.push(guardReservedParts());
    if (order === "watch first") { watch(); guard(); } else { guard(); watch(); }
    document.elementsFromPoint = (x) => (x < 100 ? [date, menu, document.body] : [date, document.body]);
    date.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 20, clientY: 20, detail: 1 }));
    assert.deepEqual(heard, [], `${order}: the mod's script did not hear it`);
    assert.equal(menuClicks, 1, `${order}: the game menu button got it`);
    // Away from the way out, the script hears its button as before.
    date.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 300, clientY: 20, detail: 1 }));
    assert.deepEqual(heard, ["hud.date"], order);
    assert.equal(dateClicks, 0, `${order}: the script took it in place of the button`);
    for (const stop of stops) stop();
    delete document.elementsFromPoint;
    applyParts([]);
    holder.remove();
  }
});

test("a click handed on is the pointer's own: pressed, let go and clicked, at the point", () => {
  const holder = make('<svg><path id="shape"></path></svg>');
  const shape = holder.querySelector("#shape");
  const heard = [];
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) holder.addEventListener(type, (event) => heard.push([type, event.clientX, event.clientY, event.bubbles]));
  assert.equal(pressAt(shape, 12, 34), true);
  assert.deepEqual(heard.map((row) => row[0]), ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]);
  assert.ok(heard.every((row) => row[1] === 12 && row[2] === 34 && row[3] === true), JSON.stringify(heard));
  holder.remove();
});

test("the game's layout is noted only as the game made it: never while a mod changes a part, nor while it slides back", () => {
  // The owner, 2026-12-08: a new mod's stage showed Diplomacy out of the dock, where a deleted mod had put it.
  const holder = make('<div data-oh-part="hud.dock"><button data-oh-part="hud.diplomacy">D</button><button data-oh-part="hud.actions">A</button></div>');
  placed(holder.querySelector('[data-oh-part="hud.dock"]'), [8, 648, 205, 64]);
  const diplomacy = placed(holder.querySelector('[data-oh-part="hud.diplomacy"]'), [19, 654, 53, 53]);
  placed(holder.querySelector('[data-oh-part="hud.actions"]'), [84, 654, 53, 53]);
  Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 720, configurable: true });
  localStorage.clear();
  localStorage.setItem("oh:ui-part-layout", JSON.stringify({ width: 1280, height: 720, boxes: { "hud.diplomacy": [19, 540, 53, 53] } }));
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  try {
    // A mod moves the dock: the buttons in it are moved with it, and nothing of the page is noted.
    applyParts([{ part: "hud.dock", x: 0, y: 114 }]);
    placed(diplomacy, [19, 540, 53, 53]);
    rememberLayout();
    assert.equal(localStorage.getItem("oh:ui-part-layout:2"), null, "nothing noted while a mod changes a part");
    // The mod is gone: the buttons slide home, and nothing is noted until they are there.
    applyParts([]);
    placed(diplomacy, [19, 600, 53, 53]);
    rememberLayout();
    assert.equal(localStorage.getItem("oh:ui-part-layout:2"), null, "nothing noted while it slides back");
    clock += 2500;
    placed(diplomacy, [19, 654, 53, 53]);
    rememberLayout();
    const noted = JSON.parse(localStorage.getItem("oh:ui-part-layout:2"));
    assert.deepEqual(noted.boxes["hud.diplomacy"], [19, 654, 53, 53], "noted at home once settled");
    assert.equal(localStorage.getItem("oh:ui-part-layout"), null, "the first version, which could hold a moved part, is dropped unread");
  } finally {
    Date.now = realNow;
    holder.remove();
  }
});

// Review of 2026-12-08 (pre-push): a click made by the keyboard has no point of its own (0, 0, the
// screen's corner). It was checked there for the way out: with the game menu in that corner, Enter on
// a button a mod gave scripts went to the game menu, and its script never heard it.
test("a keyboard click is checked on the button it was made on, never at the screen's corner", () => {
  const holder = make(`
    <button data-oh-part="hud.gameMenu" id="menu">menu</button>
    <button data-oh-part="hud.date" id="date">date</button>`);
  const menu = holder.querySelector("#menu");
  const date = holder.querySelector("#date");
  let menuClicks = 0;
  menu.addEventListener("click", () => { menuClicks += 1; });
  applyParts([{ part: "hud.date", x: 300, y: 0 }]);
  const heard = [];
  const stops = [guardReservedParts(), watchPartClicks(["hud.date"], (id) => heard.push(id))];
  // The game menu in the screen's corner.
  document.elementsFromPoint = (x, y) => (x < 50 && y < 50 ? [menu, document.body] : [date, document.body]);
  date.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
  assert.deepEqual(heard, ["hud.date"], "its script heard the keyboard's click");
  assert.equal(menuClicks, 0, "the game menu was not pressed");
  for (const stop of stops) stop();
  delete document.elementsFromPoint;
  applyParts([]);
  holder.remove();
});

test("with a mod on, the parts it leaves alone are still noted, and the stage is the player's own screen", () => {
  // The owner, 2026-12-08: with his mod always on, the stage stayed a 1280 by 720 screen while he plays on a smaller one.
  const holder = make('<div data-oh-part="hud.dock"><button data-oh-part="hud.diplomacy">D</button><button data-oh-part="hud.actions">A</button></div>');
  placed(holder.querySelector('[data-oh-part="hud.dock"]'), [8, 493, 205, 64]);
  placed(holder.querySelector('[data-oh-part="hud.diplomacy"]'), [19, 499, 53, 53]);
  placed(holder.querySelector('[data-oh-part="hud.actions"]'), [84, 399, 53, 53]);
  Object.defineProperty(window, "innerWidth", { value: 1065, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 565, configurable: true });
  localStorage.clear();
  try {
    applyParts([{ part: "hud.actions", x: 0, y: 100 }]);
    rememberLayout();
    const noted = JSON.parse(localStorage.getItem("oh:ui-part-layout:2"));
    assert.deepEqual(noted.boxes["hud.diplomacy"], [19, 499, 53, 53], "a part the mod leaves alone is noted");
    assert.equal(noted.boxes["hud.actions"], undefined, "the part it moved is not");
    // The stage is the window: here, the size the game was played at, every box where the game put it.
    const here = boardLayout(null, { width: 1065, height: 565 });
    assert.deepEqual([here.width, here.height], [1065, 565]);
    assert.deepEqual(here.parts.find((part) => part.id === "hud.diplomacy").box, [19, 499, 53, 53]);
    // Played on a larger screen later: a box near the bottom left stays as far from the bottom left.
    const larger = boardLayout(null, { width: 1280, height: 720 });
    assert.deepEqual(larger.parts.find((part) => part.id === "hud.diplomacy").box, [19, 654, 53, 53]);
  } finally {
    applyParts([]);
    holder.remove();
  }
});
