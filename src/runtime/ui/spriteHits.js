/*! Open Historia — which mod's sprite the pointer is on, and the pointer held for it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The mods' sprites are drawn over the game with no pointer of their own
// (pointer-events: none): the page never hit-tests their boxes. Whether the
// pointer is on a sprite is asked here, of the sprites' engines, by the opaque
// pixels of each sprite (stageEngine.js hitAt), so a see-through part of a
// sprite is no part of it: a drag of the map, the wheel, a scroll, hover and a
// right click pass through it to the game as if it were not there.
//
// Where a sprite is opaque, the pointer is the sprite's: a press there, and
// all that follows it until it is let go (the click and double click among it), never reaches
// the game under it, and neither do the wheel and hover over it. The topmost
// sprite there takes it, whichever mod's it is (the mods are drawn in their
// order, a later one over an earlier one). The player's way out of the game
// (uiParts.js reservedAt) is always the game's, sprite or not.
//
// A drag the player began off the sprites (a pan of the map) carries on over
// them untouched.

import { handedOn, reservedAt } from "./uiParts.js";

// What a mod's sprites put on the page to be used as a page is (the box a script's question is
// typed in): the pointer there is that box's, never held for a sprite under it.
export const SPRITE_UI_ATTRIBUTE = "data-oh-sprite-ui";
const inSpriteUi = (event) => Boolean(event.target?.closest?.(`[${SPRITE_UI_ATTRIBUTE}]`));

// key -> { order, hit(clientX, clientY) => boolean }
const hitters = new Map();
// (Changed whenever a mod's sprites come or go: what was asked of the old ones is asked again.)
let version = 0;

// A mod's sprites, asked whether a point of the page is on one of them. `order`: drawn over those
// of a lower order. Returns the function that takes them away.
export const registerSpriteHits = (key, order, hit) => {
  const entry = { order: Number(order) || 0, hit };
  hitters.set(key, entry);
  version += 1;
  return () => {
    if (hitters.get(key) !== entry) return;
    hitters.delete(key);
    version += 1;
  };
};

// One movement of the pointer is heard as several events at one point (pointermove, mousemove,
// pointerover, mouseover), and each sprite's answer costs its engine a look at every sprite it has:
// the answer at a point is kept for a frame, until the sprites move again.
const FRAME_MS = 16;
const nowMs = () => (typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now());
let asked = null;

// The key of the mod whose sprite is topmost at a point of the page, or "" for none.
export const spriteOwnerAt = (x, y) => {
  if (hitters.size === 0) return "";
  const now = nowMs();
  if (asked && asked.x === x && asked.y === y && asked.version === version && now - asked.at < FRAME_MS) return asked.owner;
  let owner = "";
  const ranked = [...hitters.entries()].sort((a, b) => b[1].order - a[1].order);
  for (const [key, entry] of ranked) {
    try {
      if (entry.hit(x, y)) {
        owner = key;
        break;
      }
    } catch {
      // A sprite that cannot say is not there.
    }
  }
  asked = { x, y, version, at: now, owner };
  return owner;
};

const PRESS_TYPES = ["pointerdown", "mousedown", "touchstart"];
const FOLLOW_TYPES = ["pointerup", "mouseup", "click", "dblclick", "auxclick", "touchend", "pointercancel", "touchcancel"];
const HOVER_TYPES = ["pointermove", "mousemove", "pointerover", "mouseover"];
const POINT_TYPES = ["wheel", "contextmenu"];

const pointOf = (event) => {
  const touch = event.touches?.[0] ?? event.changedTouches?.[0];
  return touch ? { x: touch.clientX, y: touch.clientY } : { x: event.clientX, y: event.clientY };
};
// (A pointer the page's events do not name, as a plain mouse's events do not: the mouse.)
const MOUSE = "mouse";
const pointerOf = (event) => (event.pointerId === undefined || event.pointerId === null ? MOUSE : event.pointerId);
// A click the player made with the pointer: one made by the keyboard (or by a script: `element.click()`)
// has no count of presses and no point of its own.
const pointerClick = (event) => (event.detail ?? 0) > 0;

// Keeps the pointer from the game where a sprite is opaque, on `target` (the window), in the
// capture phase, before anything of the page hears it. Returns the function that stops it.
//
// A press is a gesture: whose it is ("sprite" where it began on an opaque sprite, else "page") is
// settled as it begins, for that pointer (pointerId: two fingers are two), and everything of it
// until it is let go is that one's. The click and the double click that come after it are the last
// press's: they are the sprite's where it was. What the page itself hands on (uiParts.js handedOn: a
// click passed through a see-through sprite, or a mod pressing a game button by itself) is never
// the player's, and never held or counted here; nor is a click made by the keyboard.
export const holdPointerForSprites = (target = globalThis.window) => {
  if (!target?.addEventListener) return () => {};
  // The presses down now, by pointer: "sprite" or "page".
  const down = new Map();
  // Whose the last press was, for the mouse's events that follow it (mousedown, mouseup, the clicks).
  let last = "";
  const owned = (event) => {
    if (inSpriteUi(event)) return false;
    const { x, y } = pointOf(event);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    // (The sprites first: where none is, the page is not asked what of the way out lies there.)
    return Boolean(spriteOwnerAt(x, y)) && !reservedAt(x, y);
  };
  const keep = (event) => {
    event.stopPropagation();
    if (event.cancelable && event.type !== "pointerdown" && event.type !== "touchstart") event.preventDefault();
  };
  const begin = (id, event) => {
    const whose = owned(event) ? "sprite" : "page";
    down.set(id, whose);
    last = whose;
    return whose;
  };
  const onPress = (event) => {
    if (handedOn(event)) return;
    let whose;
    if (event.type === "pointerdown") whose = begin(pointerOf(event), event);
    // (The mouse's own press after the pointer's, or a touch's: the gesture already begun, else one begun now.)
    else if (event.type === "mousedown") whose = down.get(MOUSE) ?? (down.size > 0 ? last : begin(MOUSE, event));
    else whose = down.size > 0 ? last : begin("touch", event);
    if (whose === "sprite") keep(event);
  };
  const onFollow = (event) => {
    if (handedOn(event)) return;
    const type = event.type;
    let whose = last;
    if (type === "pointerup" || type === "pointercancel") {
      const id = pointerOf(event);
      whose = down.get(id) ?? last;
      down.delete(id);
    } else if (type === "touchend" || type === "touchcancel") {
      whose = down.get("touch") ?? last;
      down.delete("touch");
    } else if (type === "mouseup") {
      down.delete(MOUSE);
    } else if (!pointerClick(event)) {
      // A click by the keyboard, or a script's: not the pointer's, whatever was last pressed.
      return;
    }
    // (Called off, nothing of it follows.)
    if (type === "pointercancel" || type === "touchcancel") last = "";
    if (whose === "sprite") keep(event);
  };
  // Whose the press is that this move is made with, the buttons held: the pointer's own, or the last.
  const heldBy = (event) => ((event.buttons ?? 0) === 0 ? "" : down.get(pointerOf(event)) ?? (down.size > 0 ? last : ""));
  const onHover = (event) => {
    if (handedOn(event)) return;
    const held = heldBy(event);
    if (held === "page") return;
    if (held === "sprite" || owned(event)) event.stopPropagation();
  };
  const onPoint = (event) => {
    if (handedOn(event)) return;
    if (heldBy(event) === "page") return;
    if (owned(event)) keep(event);
  };
  const listeners = [
    ...PRESS_TYPES.map((type) => [type, onPress]),
    ...FOLLOW_TYPES.map((type) => [type, onFollow]),
    ...HOVER_TYPES.map((type) => [type, onHover]),
    ...POINT_TYPES.map((type) => [type, onPoint]),
  ];
  for (const [type, listener] of listeners) target.addEventListener(type, listener, { capture: true, passive: false });
  return () => {
    for (const [type, listener] of listeners) target.removeEventListener(type, listener, { capture: true });
  };
};
