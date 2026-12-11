/*! Open Historia — the game's own buttons, as parts a mod may treat as sprites © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Mods treat the main in-game buttons like sprites that can be moved around,
// edited and programmed ... and they should be replaceable with other sprites
// ... by default they should have the code to do their normal functions"
// (the owner, 2026-12-04).
//
// Each such button carries `data-oh-part="<id>"` where the game draws it
// (Game/GameUI: chat.jsx, actions.jsx, social.jsx, time.jsx, ...). This file
// lists them (UI_PARTS: the id, the name a mod's author sees, and where it
// sits on the editor's 1280 by 720 board), and is the page's side of them:
//
//   rect(id)        where the game has put the part now, in the sprites'
//                   measure (0 0 the middle of the screen, y up), and how far
//                   its own content is scrolled (scrollX, scrollY, in pixels);
//   press(id)       the part does its normal job (its own click);
//   applyParts()    what the mods' sprites say of the parts: moved, hidden,
//                   sized, turned, see-through, re-dressed. Written as one
//                   style sheet over the game's own, so nothing of the game's
//                   layout is rebuilt, and with no mod it is empty;
//   watchPartClicks()  a click on a part a mod has given scripts goes to the
//                   mod's script instead of the button; the script's
//                   doNormalJob then presses it for real.
//   guardReservedParts()  the player's way out (RESERVED_PART_IDS: the game
//                   menu and the leave-the-game button) is never covered;
//                   no mod changes, reprograms or presses it.
//
// A game with no mod that names a part never reaches any of this: every
// button works exactly as it did.

import { onScreen, rememberLooks, storedLooks } from "./partLooks.js";
import { RESERVED_PART_IDS, UI_PARTS, isReservedPart, uiPart } from "./uiPartCatalog.js";

// The list of the parts lives in uiPartCatalog.js (the mod file reader needs it without a page).
export { RESERVED_PART_IDS, UI_PARTS, UI_PART_IDS, isReservedPart, uiPart, uiPartByName } from "./uiPartCatalog.js";

// --- the page's side -----------------------------------------------------------------

const ATTRIBUTE = "data-oh-part";
const STYLE_ID = "oh-part-overrides";
// (Its first version could hold a part where a mod had moved it, or the box around it: dropped unread.)
const LAYOUT_KEY = "oh:ui-part-layout:2";
const OLD_LAYOUT_KEY = "oh:ui-part-layout";
// How long a part a mod stopped changing is let settle (the game's buttons ease every change) before it is noted again.
const SETTLE_MS = 2000;
// The parts a mod stopped changing, and when.
let released = new Map();
// Set once the player has opened the mod editor's sprites board on this device: only then are the
// game's parts noted for it (rememberLayout).
const BOARD_OPENED_KEY = "oh:ui-part-board-opened";
// What a mod's own things on the page are marked with (its sprites' layer, the box on the map).
export const MOD_LAYER_ATTRIBUTE = "data-oh-mod-layer";
const RESERVED_SELECTOR = RESERVED_PART_IDS.map((id) => `[${ATTRIBUTE}="${id}"]`).join(", ");
// Only a part of the list is ever looked up, so no text of a mod's reaches a selector.
const elementOf = (id) => (typeof document === "undefined" || !uiPart(id) ? null : document.querySelector(`[${ATTRIBUTE}="${id}"]`));

let applied = new Map();
// The parts a mod's sprites changed now (whose rules are not empty).
let changed = new Set();

// Where the game put a part, before anything a mod did to it: its box's middle, in the sprites' measure.
export const partRect = (id) => {
  const element = elementOf(id);
  if (!element) return null;
  const box = element.getBoundingClientRect();
  if (!box.width && !box.height) return null;
  const moved = applied.get(id);
  const scale = (moved?.size ?? 100) / 100 || 1;
  const width = box.width / scale;
  const height = box.height / scale;
  return {
    x: box.left + box.width / 2 - window.innerWidth / 2 - (moved?.x ?? 0),
    y: window.innerHeight / 2 - (box.top + box.height / 2) - (moved?.y ?? 0),
    width,
    height,
    // How far the part's own content is scrolled: a sprite that scrolls with it reads this.
    scrollX: element.scrollLeft || 0,
    scrollY: element.scrollTop || 0,
  };
};

let pressing = false;
// A click handed on by the page itself (pressAt): never taken for the player's own.
let handing = false;
// The part does what it always does. Never one of the player's way out (RESERVED_PART_IDS).
export const pressPart = (id) => {
  if (isReservedPart(id)) return false;
  const element = elementOf(id);
  if (!element) return false;
  pressing = true;
  try {
    element.click();
  } finally {
    pressing = false;
  }
  return true;
};

// A click handed to what lies at a point of the page, as the pointer would make it: pressed and let
// go, then the click, each with the point, so a map's canvas or an icon's shape hears it as its own.
export const pressAt = (element, x, y) => {
  if (!element || typeof element.dispatchEvent !== "function" || typeof MouseEvent === "undefined") return false;
  const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, view: globalThis.window ?? null };
  const pointer = (type, buttons) => (typeof PointerEvent === "function"
    ? new PointerEvent(type, { ...base, buttons, pointerId: 1, pointerType: "mouse", isPrimary: true })
    : new MouseEvent(type, { ...base, buttons }));
  handing = true;
  try {
    element.dispatchEvent(pointer("pointerdown", 1));
    element.dispatchEvent(new MouseEvent("mousedown", { ...base, buttons: 1 }));
    element.dispatchEvent(pointer("pointerup", 0));
    element.dispatchEvent(new MouseEvent("mouseup", { ...base, buttons: 0 }));
    element.dispatchEvent(new MouseEvent("click", { ...base, buttons: 0, detail: 1 }));
  } finally {
    handing = false;
  }
  return true;
};
// Whether an event is one the page is handing on now, not the player's own: a click passed on to
// what lies under a see-through sprite (pressAt), or a mod pressing a game button by itself
// (pressPart: doNormalJob). Neither is held for a sprite, nor counted as the player's.
export const handedOn = () => handing || pressing;

// Whether an event was made by the pointer, at its point: a click made by the keyboard (or by a
// script) has no point of its own (its clientX and clientY are the screen's corner), only the
// element it was made on.
const madeByPointer = (event) => (event.type !== "click" && event.type !== "dblclick" && event.type !== "auxclick") || (event.detail ?? 0) > 0;

// Whether a mod's sprites may change how a part stands and what a click on it does: a part of the
// list, and not one of the player's way out, nor one holding one (`holds(id)`: the page looks).
export const modMayChange = (id, holds = () => false) => Boolean(uiPart(id)) && !isReservedPart(id) && !holds(String(id));

// The rules for one part as its sprite now stands, or "" when it stands as the game made it.
const ruleFor = (part) => {
  const selector = `[${ATTRIBUTE}="${part.part}"]`;
  const own = [];
  // Hidden, it keeps its place, as a sprite does: what stands beside it does not close the gap (the editor's
  // stage, which draws every part where it is, could not show that).
  if (part.shown === false) own.push("visibility: hidden !important");
  if (part.x || part.y) own.push(`translate: ${Math.round(part.x)}px ${Math.round(-part.y)}px`);
  if (part.size && part.size !== 100) own.push(`scale: ${part.size / 100}`);
  if (part.direction !== undefined && part.direction !== 90) own.push(`rotate: ${part.direction - 90}deg`);
  const filters = [];
  if (part.ghost) filters.push(`opacity(${Math.max(0, 100 - part.ghost)}%)`);
  if (part.brightness) filters.push(`brightness(${Math.max(0, 100 + part.brightness)}%)`);
  if (filters.length) own.push(`filter: ${filters.join(" ")}`);
  // Given a colour (setColor): its ground is that colour.
  if (/^#[0-9A-F]{6}$/.test(part.tint ?? "")) own.push(`background-color: ${part.tint} !important`);
  let rules = "";
  // Re-dressed: the picture in the button's own box, in place of what it showed.
  if (part.picture && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(part.picture)) {
    own.push(`background: url("${part.picture}") center / 100% 100% no-repeat !important`, "border-color: transparent !important", "box-shadow: none !important", "color: transparent !important");
    // What it showed is hidden, but never another part inside it: a window given a picture keeps its buttons.
    rules += `${selector} > *:not([${ATTRIBUTE}]):not(:has([${ATTRIBUTE}])) { visibility: hidden !important; }\n`;
  }
  return own.length ? `${selector} { ${own.join("; ")}; }\n${rules}` : rules;
};

// --- a part moved off what it stood on takes that ground with it -------------------------------
// Many of the game's buttons are near see-through: what the player sees of one is the dark glass
// of what holds it (the dock behind Diplomacy, Actions and Rostra). Moved out of that, over the
// map, it would all but vanish, though the editor (on its dark stage) showed it whole. So a part a
// mod moves past the edge of the nearest box that paints anything behind it is given that box's
// ground under its own: the box's colour with its own laid over it, as the page lays them, and the
// box's blur. Only that box's: what shows through it on the screen is not its parents' (the dock's
// parent is the whole screen, painted under the map, not over it). Inside its box a part is left as
// it is (it already stands on that ground).

// "rgb(1, 2, 3)" / "rgba(1, 2, 3, 0.5)" → [r, g, b, a], or null.
export const rgbaOf = (text) => {
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(String(text ?? "").trim());
  if (!match) return null;
  const alpha = match[4] === undefined ? 1 : match[4].endsWith("%") ? Number.parseFloat(match[4]) / 100 : Number(match[4]);
  const rgba = [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
  return rgba.every(Number.isFinite) ? rgba : null;
};
// `top` laid over `bottom` (both [r, g, b, a]), as the page composes them.
export const layOver = (top, bottom) => {
  const alpha = top[3] + bottom[3] * (1 - top[3]);
  if (alpha <= 0) return [0, 0, 0, 0];
  const channel = (index) => (top[index] * top[3] + bottom[index] * bottom[3] * (1 - top[3])) / alpha;
  return [channel(0), channel(1), channel(2), alpha];
};
const cssOf = ([r, g, b, a]) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.round(a * 1000) / 1000})`;
const MOST_GROUND_LAYERS = 12;

/**
 * The ground a part stands on: { colour: [r, g, b, a] (the part's own background laid over that of
 * the nearest ancestor that paints anything), backdrop: that ancestor's blur or "", box: its
 * rectangle } — or null where nothing behind it paints, or its own face is solid.
 * `styleOf(element)` and `rectOf(element)` are the page's (getComputedStyle,
 * getBoundingClientRect), handed in so this is tested without one.
 */
export const groundOf = (element, { styleOf, rectOf }) => {
  const own = rgbaOf(styleOf(element)?.backgroundColor) ?? [0, 0, 0, 0];
  if (own[3] >= 0.99) return null;
  let at = element?.parentElement ?? null;
  for (let step = 0; at && step < MOST_GROUND_LAYERS; step += 1, at = at.parentElement) {
    const style = styleOf(at);
    const layer = rgbaOf(style?.backgroundColor);
    const blur = String(style?.backdropFilter || style?.webkitBackdropFilter || "");
    const blurred = Boolean(blur) && blur !== "none";
    if (!(layer && layer[3] > 0) && !blurred) continue;
    return { colour: layer && layer[3] > 0 ? layOver(own, layer) : own, backdrop: blurred ? blur : "", box: rectOf(at) };
  }
  return null;
};
// Whether a box ({ left, top, width, height }) lies wholly inside another (a pixel's slack).
const inside = (box, outer) => box.left >= outer.left - 1 && box.top >= outer.top - 1 && box.left + box.width <= outer.left + outer.width + 1 && box.top + box.height <= outer.top + outer.height + 1;

/**
 * The rule that gives a moved part its ground, or "" — where it stands now is worked out from its
 * box less the move it shows at this moment (a move may still be sliding: the game's buttons ease
 * every change), plus the move the mod asks for.
 */
export const groundRule = (part, element, { styleOf, rectOf }) => {
  if (!element || !(part?.x || part?.y) || part.picture || part.tint || part.shown === false) return "";
  const ground = groundOf(element, { styleOf, rectOf });
  if (!ground) return "";
  const now = rectOf(element);
  const showing = String(styleOf(element)?.translate ?? "none").match(/-?[\d.]+(?=px)/g)?.map(Number) ?? [];
  const home = { left: now.left - (showing[0] || 0), top: now.top - (showing[1] || 0), width: now.width, height: now.height };
  const there = { ...home, left: home.left + Math.round(part.x), top: home.top - Math.round(part.y) };
  if (inside(there, ground.box)) return "";
  const backdrop = ground.backdrop && /^[a-z0-9(),.\s%-]+$/i.test(ground.backdrop) ? `; backdrop-filter: ${ground.backdrop}; -webkit-backdrop-filter: ${ground.backdrop}` : "";
  return `[${ATTRIBUTE}="${part.part}"] { background-color: ${cssOf(ground.colour)} !important${backdrop}; }\n`;
};
const PAGE_GROUND = typeof window === "undefined" ? null : { styleOf: (element) => window.getComputedStyle(element), rectOf: (element) => element.getBoundingClientRect() };

// The style sheet for what the mods' sprites say of the parts: only parts of the list a mod may change.
export const partRules = (parts = [], holds = () => false) => (Array.isArray(parts) ? parts : []).filter((part) => modMayChange(part?.part, holds)).map(ruleFor).join("");
// Whether a part (as the page has it now) holds one of the player's way out: hiding or moving it would take that too.
const holdsReserved = (id) => Boolean(elementOf(id)?.querySelector?.(RESERVED_SELECTOR));

// What the mods' sprites say of the parts now: [{ part, x, y, size, direction, shown, ghost, brightness, picture }].
export const applyParts = (parts = []) => {
  if (typeof document === "undefined") return;
  // (The page is asked whether a part holds the way out only for a part a sprite would change.)
  const allowed = (Array.isArray(parts) ? parts : []).filter((part) => modMayChange(part?.part) && !(ruleFor(part) && holdsReserved(part.part)));
  applied = new Map(allowed.map((part) => [part.part, part]));
  const before = changed;
  changed = new Set(allowed.filter((part) => ruleFor(part)).map((part) => part.part));
  // (A part a mod stops changing slides home for a moment: it is not noted meanwhile, rememberLayout.)
  const now = Date.now();
  for (const id of before) if (!changed.has(id)) released.set(id, now);
  for (const id of changed) released.delete(id);
  // (A part moved off what holds it takes that ground along: groundRule.)
  const grounds = PAGE_GROUND ? allowed.map((part) => groundRule(part, elementOf(part.part), PAGE_GROUND)).join("") : "";
  const css = partRules(allowed) + grounds;
  let style = document.getElementById(STYLE_ID);
  if (!css) {
    style?.remove();
    return;
  }
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
};

// Clicks on the parts in `ids` go to `onClick(id, { x, y })` instead of the button; never a click
// on one of the player's way out, nor one inside it, nor one at a point where one of them lies
// (a part a mod moved over it: guardReservedParts hands that click to the way out). Returns the
// function that stops it.
export const watchPartClicks = (ids, onClick) => {
  if (typeof document === "undefined") return () => {};
  const watched = new Set((Array.isArray(ids) ? ids : []).filter((id) => modMayChange(id)));
  if (!watched.size) return () => {};
  const listener = (event) => {
    if (pressing || event.target?.closest?.(RESERVED_SELECTOR)) return;
    // (What lies at the point of a click the pointer made; one by the keyboard is its target's alone, above.)
    if (madeByPointer(event) && reservedAt(event.clientX, event.clientY)) return;
    const element = event.target?.closest?.(`[${ATTRIBUTE}]`);
    const id = element?.getAttribute(ATTRIBUTE);
    if (!id || !watched.has(id)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    onClick(id, { x: event.clientX - window.innerWidth / 2, y: window.innerHeight / 2 - event.clientY });
  };
  document.addEventListener("click", listener, true);
  return () => document.removeEventListener("click", listener, true);
};

// What a mod put on the page at this element: inside its sprites' layer, or a part one of its
// sprites changed (moved, sized, re-dressed...).
const byMod = (element) => {
  if (element.closest?.(`[${MOD_LAYER_ATTRIBUTE}]`)) return true;
  for (let at = element.closest?.(`[${ATTRIBUTE}]`); at; at = at.parentElement?.closest?.(`[${ATTRIBUTE}]`)) {
    if (changed.has(at.getAttribute(ATTRIBUTE))) return true;
  }
  return false;
};
// What of the player's way out lies at a point of the page and takes clicks there (the topmost), or null.
export const reservedAt = (x, y) => {
  if (typeof document === "undefined" || typeof document.elementsFromPoint !== "function") return null;
  return document.elementsFromPoint(x, y).find((element) => element.closest?.(RESERVED_SELECTOR)) ?? null;
};
// The player's way out is never covered by a mod: a press on a mod's sprite, or on a part a mod
// moved, where one of those parts lies under it goes to that part instead. It listens on the
// window, in the capture phase, so it hears a press before any listener of the document (a
// mod's scripted buttons' among them, whatever order they were added in) can take it.
// Returns the function that stops it.
export const guardReservedParts = () => {
  if (typeof document === "undefined" || typeof window === "undefined") return () => {};
  const guard = (event) => {
    if (handedOn(event)) return;
    const target = event.target;
    if (!target?.closest || target.closest(RESERVED_SELECTOR) || !byMod(target)) return;
    // (A click by the keyboard was made on the part itself, never on what lies at the screen's corner.)
    if (!madeByPointer(event)) return;
    const under = reservedAt(event.clientX, event.clientY);
    if (!under) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "click") pressAt(under, event.clientX, event.clientY);
  };
  const types = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];
  for (const type of types) window.addEventListener(type, guard, true);
  return () => {
    for (const type of types) window.removeEventListener(type, guard, true);
  };
};

// The player has opened the mod editor's sprites board on this device: from now on, while a game
// is open, the page notes where its parts stand and how they look (rememberLayout).
export const noteBoardOpened = (storage = globalThis.localStorage) => {
  try {
    if (storage?.getItem(BOARD_OPENED_KEY) !== "1") storage?.setItem(BOARD_OPENED_KEY, "1");
  } catch {
    // The board shows the look the game ships with.
  }
};
export const boardWasOpened = (storage = globalThis.localStorage) => {
  try {
    return storage?.getItem(BOARD_OPENED_KEY) === "1";
  } catch {
    return false;
  }
};
// Work for when the page is idle (requestIdleCallback, or a moment later where there is none).
// Returns the function that calls it off.
export const whenIdle = (work, most = 2000) => {
  if (typeof globalThis.requestIdleCallback === "function") {
    const handle = globalThis.requestIdleCallback(() => work(), { timeout: most });
    return () => globalThis.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(work, 50);
  return () => clearTimeout(handle);
};

// The parts on the screen now, as the editor's board shows them: kept on this
// device while a game is open, so the board is the player's own game. Called
// only on a device whose player has opened the board (boardWasOpened), while
// the page is idle; written only when something changed.
export const rememberLayout = () => {
  if (typeof document === "undefined") return;
  // Only the game as it made itself is noted: never a part a mod changes, nor one inside it (a part inside one
  // it moved is moved too), nor one still sliding back from a change. Every other part is, mods or none.
  const now = Date.now();
  for (const [id, at] of released) if (now - at >= SETTLE_MS) released.delete(id);
  const unsettled = [...changed, ...released.keys()].map((id) => `[${ATTRIBUTE}="${id}"]`).join(", ");
  const untouched = (element) => Boolean(element) && (!unsettled || !element.closest(unsettled));
  try {
    globalThis.localStorage?.removeItem(OLD_LAYOUT_KEY);
  } catch { /* nothing kept */ }
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (width < 900) return;
  const boxes = {};
  for (const element of document.querySelectorAll(`[${ATTRIBUTE}]`)) {
    const id = element.getAttribute(ATTRIBUTE);
    if (!uiPart(id) || boxes[id] || !untouched(element)) continue;
    const box = element.getBoundingClientRect();
    if (onScreen(box, width, height)) boxes[id] = [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)];
  }
  if (!Object.keys(boxes).length) return;
  // And how each looks, a few at a time: the editor draws the game's parts as the game does.
  rememberLooks({ known: (id) => Boolean(uiPart(id)), skip: (id) => !untouched(elementOf(id)) });
  try {
    const kept = localStorage.getItem(LAYOUT_KEY);
    const before = JSON.parse(kept || "null");
    const same = before && before.width === width && before.height === height;
    const text = JSON.stringify({ width, height, boxes: { ...(same ? before.boxes : {}), ...boxes } });
    if (text !== kept) localStorage.setItem(LAYOUT_KEY, text);
  } catch {
    // The board shows the game's usual layout instead.
  }
};

// The window's size where there is one (the editor runs in the game's window), or null.
const currentScreen = () => {
  const width = Number(globalThis.window?.innerWidth);
  const height = Number(globalThis.window?.innerHeight);
  return width >= 320 && height >= 240 ? { width: Math.round(width), height: Math.round(height) } : null;
};

// The board's parts: [{ id, name, group, box: [left, top, width, height], look }] on a board of
// { width, height }. Each part is where, and as, this device's game last showed it; one this
// device has not seen is as the look the game ships with (`shipped`: readShippedLooks) shows it;
// one in neither keeps its usual place and has no look.
export const boardLayout = (shipped = null, screen = currentScreen()) => {
  let seen = null;
  try {
    seen = JSON.parse(globalThis.localStorage?.getItem(LAYOUT_KEY) || "null");
  } catch {
    seen = null;
  }
  const real = seen && Number(seen.width) >= 900 && Number(seen.height) >= 500 && seen.boxes && typeof seen.boxes === "object";
  // The player's own screen: the editor is in the window the game is played in, so the stage is that window's
  // size, and a part moved so many pixels on the stage is moved as far, and as far from the edges, in a game.
  const width = screen?.width ?? (real ? Number(seen.width) : shipped?.width ?? 1280);
  const height = screen?.height ?? (real ? Number(seen.height) : shipped?.height ?? 720);
  const own = real ? storedLooks() : null;
  const ownLooks = own && own.width === Number(seen.width) && own.height === Number(seen.height) ? own.looks : {};
  // A place noted on another size of screen, measured from the nearest corner of this one.
  const carried = ([left, top, w, h], fromWidth, fromHeight) => [left + w / 2 > fromWidth / 2 ? width - (fromWidth - left) : left, top + h / 2 > fromHeight / 2 ? height - (fromHeight - top) : top, w, h];
  return {
    width,
    height,
    measured: Boolean(real),
    parts: UI_PARTS.map((part) => {
      const box = real && Array.isArray(seen.boxes[part.id]) && seen.boxes[part.id].length === 4 ? seen.boxes[part.id].map(Number) : null;
      if (box) return { ...part, box: carried(box, Number(seen.width), Number(seen.height)), seen: true, look: ownLooks[part.id] ?? null };
      const usual = shipped?.boxes?.[part.id];
      const look = shipped?.looks?.[part.id] ?? null;
      if (usual) return { ...part, box: carried(usual, shipped.width, shipped.height), seen: true, look };
      return { ...part, box: carried(part.box, 1280, 720), seen: false, look: null };
    }),
  };
};
