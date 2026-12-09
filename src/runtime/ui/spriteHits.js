/*! Open Historia — which mod's sprite the pointer is on, and the pointer held for it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The mods' sprites are drawn over the game with no pointer of their own
// (pointer-events: none): the page never hit-tests their boxes. Whether the
// pointer is on a sprite is asked here, of the sprites' engines, by the opaque
// pixels of each sprite (stageEngine.js hitAt), so a see-through part of a
// sprite is no part of it: a drag of the map, the wheel, a scroll, hover and a
// right click pass through it to the game as if it were not there.
//
// Where a sprite is opaque, the pointer is the sprite's: a press there, and
// all that follows it until it is let go (the click among it), never reaches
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

// A mod's sprites, asked whether a point of the page is on one of them. `order`: drawn over those
// of a lower order. Returns the function that takes them away.
export const registerSpriteHits = (key, order, hit) => {
  const entry = { order: Number(order) || 0, hit };
  hitters.set(key, entry);
  return () => {
    if (hitters.get(key) === entry) hitters.delete(key);
  };
};

// The key of the mod whose sprite is topmost at a point of the page, or "" for none.
export const spriteOwnerAt = (x, y) => {
  const ranked = [...hitters.entries()].sort((a, b) => b[1].order - a[1].order);
  for (const [key, entry] of ranked) {
    try {
      if (entry.hit(x, y)) return key;
    } catch {
      // A sprite that cannot say is not there.
    }
  }
  return "";
};

const PRESS_TYPES = ["pointerdown", "mousedown", "touchstart"];
const FOLLOW_TYPES = ["pointerup", "mouseup", "click", "dblclick", "auxclick", "touchend", "pointercancel"];
const HOVER_TYPES = ["pointermove", "mousemove", "pointerover", "mouseover"];
const POINT_TYPES = ["wheel", "contextmenu"];

const pointOf = (event) => {
  const touch = event.touches?.[0] ?? event.changedTouches?.[0];
  return touch ? { x: touch.clientX, y: touch.clientY } : { x: event.clientX, y: event.clientY };
};

// Keeps the pointer from the game where a sprite is opaque, on `target` (the window), in the
// capture phase, before anything of the page hears it. Returns the function that stops it.
export const holdPointerForSprites = (target = globalThis.window) => {
  if (!target?.addEventListener) return () => {};
  // Whose the press now down is: "sprite", "page" (begun off the sprites) or "" (none).
  let pressed = "";
  const owned = (event) => {
    if (inSpriteUi(event)) return false;
    const { x, y } = pointOf(event);
    if (!Number.isFinite(x) || !Number.isFinite(y) || reservedAt(x, y)) return false;
    return Boolean(spriteOwnerAt(x, y));
  };
  const keep = (event) => {
    event.stopPropagation();
    if (event.cancelable && event.type !== "pointerdown" && event.type !== "touchstart") event.preventDefault();
  };
  const onPress = (event) => {
    if (handedOn(event)) return;
    if (event.type === "pointerdown") pressed = owned(event) ? "sprite" : "page";
    else if (!pressed) pressed = owned(event) ? "sprite" : "page";
    if (pressed === "sprite") keep(event);
  };
  const onFollow = (event) => {
    if (handedOn(event)) return;
    const mine = pressed === "sprite";
    // A click (or the end of a touch) ends the press; let go, it waits for its click.
    if (event.type === "click" || event.type === "dblclick" || event.type === "auxclick" || event.type === "pointercancel" || event.type === "touchend") pressed = "";
    if (mine) keep(event);
  };
  const onHover = (event) => {
    if (handedOn(event)) return;
    const down = (event.buttons ?? 0) !== 0;
    if (pressed === "page" && down) return;
    if ((pressed === "sprite" && down) || owned(event)) event.stopPropagation();
  };
  const onPoint = (event) => {
    if (handedOn(event)) return;
    if (pressed === "page" && (event.buttons ?? 0) !== 0) return;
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
