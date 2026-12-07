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
//                   measure (0 0 the middle of the screen, y up);
//   press(id)       the part does its normal job (its own click);
//   applyParts()    what the mods' sprites say of the parts: moved, hidden,
//                   sized, turned, see-through, re-dressed. Written as one
//                   style sheet over the game's own, so nothing of the game's
//                   layout is rebuilt, and with no mod it is empty;
//   watchPartClicks()  a click on a part a mod has given scripts goes to the
//                   mod's script instead of the button; the script's
//                   doNormalJob then presses it for real.
//
// A game with no mod that names a part never reaches any of this: every
// button works exactly as it did.

// Where each part sits on the editor's board (left, top, width, height on
// 1280 by 720), as the desktop game lays them out. The page notes the real
// places while a game is open (rememberLayout), and the editor shows those
// once it has them.
export const UI_PARTS = Object.freeze([
  { id: "hud.gameMenu", name: "Game menu button", group: "The game's screen", box: [12, 12, 44, 44] },
  { id: "hud.date", name: "Date bar", group: "The game's screen", box: [1000, 12, 268, 52] },
  { id: "hud.events", name: "Events button", group: "The game's screen", box: [1008, 20, 36, 36] },
  { id: "hud.timeSkip", name: "Time skip button", group: "The game's screen", box: [1224, 20, 36, 36] },
  { id: "hud.country", name: "Country button", group: "The game's screen", box: [1212, 548, 56, 56] },
  { id: "hud.advisor", name: "Advisor button", group: "The game's screen", box: [1212, 616, 56, 56] },
  { id: "hud.mapModes", name: "Map views", group: "The game's screen", box: [1060, 676, 208, 36] },
  { id: "hud.diplomacy", name: "Diplomacy button", group: "The game's screen", box: [14, 654, 53, 53] },
  { id: "hud.actions", name: "Actions button", group: "The game's screen", box: [79, 654, 53, 53] },
  { id: "hud.rostra", name: "Rostra button", group: "The game's screen", box: [144, 654, 53, 53] },
  { id: "hud.search", name: "Search", group: "The game's screen", box: [214, 660, 44, 44] },
  { id: "diplomacy.close", name: "Diplomacy: close", group: "Diplomacy", box: [596, 86, 30, 30] },
  { id: "diplomacy.newChannel", name: "Diplomacy: new channel", group: "Diplomacy", box: [36, 150, 250, 34] },
  { id: "diplomacy.send", name: "Diplomacy: send", group: "Diplomacy", box: [586, 600, 36, 36] },
  { id: "actions.close", name: "Actions: close", group: "Actions", box: [596, 86, 30, 30] },
  { id: "actions.refresh", name: "Actions: new suggestions", group: "Actions", box: [520, 150, 100, 30] },
  { id: "actions.improve", name: "Actions: improve", group: "Actions", box: [400, 596, 100, 36] },
  { id: "actions.submit", name: "Actions: submit", group: "Actions", box: [512, 596, 110, 36] },
  { id: "rostra.close", name: "Rostra: close", group: "Rostra", box: [596, 86, 30, 30] },
  { id: "rostra.compose", name: "Rostra: write a post", group: "Rostra", box: [552, 86, 34, 30] },
  { id: "rostra.post", name: "Rostra: post", group: "Rostra", box: [540, 250, 80, 32] },
  { id: "advisor.close", name: "Advisor: close", group: "Advisor", box: [1236, 14, 30, 30] },
  { id: "advisor.clear", name: "Advisor: clear the chat", group: "Advisor", box: [1196, 14, 30, 30] },
  { id: "advisor.send", name: "Advisor: send", group: "Advisor", box: [1226, 670, 38, 38] },
  { id: "panel.close", name: "Time skip and events: close", group: "Time skip", box: [1236, 76, 28, 28] },
  { id: "timeSkip.jump", name: "Time skip: a length to skip", group: "Time skip", box: [940, 130, 320, 40] },
  { id: "timeSkip.auto", name: "Time skip: auto", group: "Time skip", box: [940, 330, 320, 36] },
  { id: "timeSkip.custom", name: "Time skip: a length of your own", group: "Time skip", box: [1180, 380, 80, 34] },
  { id: "timeSkip.undo", name: "Time skip: undo", group: "Time skip", box: [940, 96, 90, 28] },
  { id: "events.older", name: "Events: older turn", group: "Events", box: [940, 96, 32, 28] },
  { id: "events.newer", name: "Events: newer turn", group: "Events", box: [1100, 96, 32, 28] },
  { id: "events.rollback", name: "Events: go back to this turn", group: "Events", box: [1140, 96, 90, 28] },
  { id: "events.next", name: "Events: next event", group: "Events", box: [940, 640, 150, 36] },
  { id: "events.skipToEnd", name: "Events: show them all", group: "Events", box: [1100, 640, 160, 36] },
  { id: "events.intervene", name: "Events: intervene", group: "Events", box: [940, 596, 320, 36] },
]);
export const UI_PART_IDS = Object.freeze(UI_PARTS.map((part) => part.id));
const BY_ID = new Map(UI_PARTS.map((part) => [part.id, part]));
const BY_NAME = new Map(UI_PARTS.map((part) => [part.name.toLowerCase(), part]));
export const uiPart = (id) => BY_ID.get(String(id ?? "")) ?? null;
export const uiPartByName = (name) => BY_NAME.get(String(name ?? "").trim().toLowerCase()) ?? null;

// --- the page's side -----------------------------------------------------------------

const ATTRIBUTE = "data-oh-part";
const STYLE_ID = "oh-part-overrides";
const LAYOUT_KEY = "oh:ui-part-layout";
const escapeAttr = (value) => String(value).replace(/["\\]/g, "\\$&");
const elementOf = (id) => (typeof document === "undefined" ? null : document.querySelector(`[${ATTRIBUTE}="${escapeAttr(id)}"]`));

let applied = new Map();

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
  };
};

let pressing = false;
// The part does what it always does.
export const pressPart = (id) => {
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

// The rules for one part as its sprite now stands, or "" when it stands as the game made it.
const ruleFor = (part) => {
  const selector = `[${ATTRIBUTE}="${escapeAttr(part.part)}"]`;
  const own = [];
  if (part.shown === false) own.push("display: none !important");
  if (part.x || part.y) own.push(`translate: ${Math.round(part.x)}px ${Math.round(-part.y)}px`);
  if (part.size && part.size !== 100) own.push(`scale: ${part.size / 100}`);
  if (part.direction !== undefined && part.direction !== 90) own.push(`rotate: ${part.direction - 90}deg`);
  const filters = [];
  if (part.ghost) filters.push(`opacity(${Math.max(0, 100 - part.ghost)}%)`);
  if (part.brightness) filters.push(`brightness(${Math.max(0, 100 + part.brightness)}%)`);
  if (filters.length) own.push(`filter: ${filters.join(" ")}`);
  let rules = "";
  // Re-dressed: the picture in the button's own box, in place of what it showed.
  if (part.picture && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(part.picture)) {
    own.push(`background: url("${part.picture}") center / 100% 100% no-repeat !important`, "border-color: transparent !important", "box-shadow: none !important", "color: transparent !important");
    rules += `${selector} > * { visibility: hidden !important; }\n`;
  }
  return own.length ? `${selector} { ${own.join("; ")}; }\n${rules}` : rules;
};

// What the mods' sprites say of the parts now: [{ part, x, y, size, direction, shown, ghost, brightness, picture }].
export const applyParts = (parts = []) => {
  if (typeof document === "undefined") return;
  applied = new Map(parts.map((part) => [part.part, part]));
  const css = parts.map(ruleFor).join("");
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

// Clicks on the parts in `ids` go to `onClick(id, { x, y })` instead of the button.
// Returns the function that stops it.
export const watchPartClicks = (ids, onClick) => {
  if (typeof document === "undefined") return () => {};
  const watched = new Set(ids);
  if (!watched.size) return () => {};
  const listener = (event) => {
    if (pressing) return;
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

// The parts on the screen now, as the editor's board shows them: kept on this
// device while a game is open, so the board is the player's own game.
export const rememberLayout = () => {
  if (typeof document === "undefined") return;
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (width < 900) return;
  const boxes = {};
  for (const element of document.querySelectorAll(`[${ATTRIBUTE}]`)) {
    const id = element.getAttribute(ATTRIBUTE);
    if (!BY_ID.has(id) || boxes[id] || applied.has(id)) continue;
    const box = element.getBoundingClientRect();
    if (box.width && box.height) boxes[id] = [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)];
  }
  if (!Object.keys(boxes).length) return;
  try {
    const before = JSON.parse(localStorage.getItem(LAYOUT_KEY) || "null");
    const same = before && before.width === width && before.height === height;
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ width, height, boxes: { ...(same ? before.boxes : {}), ...boxes } }));
  } catch {
    // The board shows the game's usual layout instead.
  }
};

// The board's parts: [{ id, name, group, box: [left, top, width, height] }] on a board of { width, height }.
export const boardLayout = () => {
  let seen = null;
  try {
    seen = JSON.parse(globalThis.localStorage?.getItem(LAYOUT_KEY) || "null");
  } catch {
    seen = null;
  }
  const real = seen && Number(seen.width) >= 900 && Number(seen.height) >= 500 && seen.boxes && typeof seen.boxes === "object";
  const width = real ? Number(seen.width) : 1280;
  const height = real ? Number(seen.height) : 720;
  return {
    width,
    height,
    measured: Boolean(real),
    parts: UI_PARTS.map((part) => {
      const box = real && Array.isArray(seen.boxes[part.id]) && seen.boxes[part.id].length === 4 ? seen.boxes[part.id].map(Number) : null;
      // A part not seen yet keeps its usual place, measured from the nearest corner.
      const [left, top, w, h] = part.box;
      const fallback = [left > 640 ? width - (1280 - left) : left, top > 360 ? height - (720 - top) : top, w, h];
      return { ...part, box: box ?? fallback, seen: Boolean(box) };
    }),
  };
};
