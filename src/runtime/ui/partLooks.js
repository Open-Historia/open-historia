/*! Open Historia — how each of the game's own parts looks, noted from the game itself © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Make the default sprites be the same as the ones in game for everything,
// with the exact same opacity and everything, so it looks the same when
// unmodded" (the owner, 2026-12-07).
//
// A part's look is not drawn a second time for the editor: it is read off the
// game. While a game is open, each part on the screen is noted as what the
// browser worked out for it: every box inside it with the place, colours,
// borders, corners, shadow, opacity and lettering the browser computed, its
// words, its pictures and its icons. The editor's stage, the sprite tiles and a
// part's "original" costume draw that note (PartLook.jsx), so they show the
// part exactly as this game shows it.
//
//   captureLook(element)   the note of one part, or null. A part inside it is
//                          left out: it is a sprite of its own.
//   readLook(raw)          a note as it may be drawn: every value checked, so
//                          a note from storage or from the file the game
//                          ships can hold nothing but boxes, words, raster or
//                          same-site pictures and plain icon shapes.
//   rememberLooks(...)     kept on this device, a few parts at a time.
//   storedLooks()          what this device has noted.
//
// What the player typed is never noted: a text box is noted with the hint the
// game wrote in it (its placeholder) or with nothing, never with its value, and
// a password box with nothing at all (the settings hold the player's AI key).
// Notes kept before that rule (LOOKS_KEY's first version) are wiped unread.
//
// The game ships a note of its usual look (defaultPartLooks.json: the same note, kept by a
// game opened on the default theme at 1280 by 720 with each menu opened in turn),
// so the editor shows the real
// thing before a game was ever opened here; what this device notes replaces it.

import BUNDLED_FLAG_CODES from "../generated/bundledFlagCodes.js";

const ATTRIBUTE = "data-oh-part";
const LOOKS_KEY = "oh:ui-part-looks:2";
// Kept before typed words were left out: it may hold what the player typed, so it is removed unread.
const OLD_LOOKS_KEY = "oh:ui-part-looks";
export const LOOK_LIMITS = Object.freeze({ nodes: 140, text: 240, picture: 60_000, shape: 6000, stored: 300_000, perPass: 40 });

// What is read of every box. Lettering is noted only where it differs from the box it is in.
const BOX = ["backgroundColor", "backgroundImage", "backgroundSize", "backgroundPosition", "backgroundRepeat", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "borderTopStyle", "borderRightStyle", "borderBottomStyle", "borderLeftStyle", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor", "borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius", "boxShadow", "opacity", "filter", "backdropFilter", "overflowX", "overflowY", "objectFit", "outlineStyle", "outlineWidth", "outlineColor", "outlineOffset"];
const LETTERS = ["color", "fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "textTransform", "textAlign", "textDecorationLine", "whiteSpace", "wordBreak", "textShadow"];
const SHAPE = ["fill", "stroke", "strokeWidth", "strokeLinecap", "strokeLinejoin", "strokeDasharray", "opacity", "fillOpacity", "strokeOpacity", "fillRule"];
const PLAIN = Object.freeze({
  backgroundColor: ["rgba(0, 0, 0, 0)", "transparent"], backgroundImage: ["none"], boxShadow: ["none"], opacity: ["1"], filter: ["none"], backdropFilter: ["none"],
  overflowX: ["visible"], overflowY: ["visible"], objectFit: ["fill"], textShadow: ["none"], textDecorationLine: ["none"], textTransform: ["none"], letterSpacing: ["normal"],
  wordBreak: ["normal"], fontStyle: ["normal"], borderTopLeftRadius: ["0px"], borderTopRightRadius: ["0px"], borderBottomRightRadius: ["0px"], borderBottomLeftRadius: ["0px"],
  strokeDasharray: ["none"], fillOpacity: ["1"], strokeOpacity: ["1"], fillRule: ["nonzero"],
});
const SHAPE_TAGS = new Set(["g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon"]);
const SHAPE_ATTRS = ["d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height", "points", "transform"];
const RASTER = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;
const SAME_SITE = /^\/(?!\/)[A-Za-z0-9._~\-/%]+(\?[A-Za-z0-9._~\-=&%]*)?$/;
// A raster file of this site: its path ends in a raster picture's extension.
const SAME_SITE_RASTER = /\.(png|jpe?g|gif|webp|avif)$/i;
// The one kind of SVG drawn: a flag the game itself ships (public/flags/<code>.svg, from
// scripts/fetch-flags.mjs), which the game draws as an <img> wherever it shows that country. No
// other SVG, and nothing a mod or a record carries, is ever drawn from a look.
const OWN_FLAG_SVG = /^(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)*\/flags\/([a-z]{2}(?:-[a-z]{2,3})?)\.svg$/;
const OWN_FLAGS = new Set(BUNDLED_FLAG_CODES);
// The start of the one gradient a background may be; and what it may never hold (a picture, a fetch).
const GRADIENT_START = /^(repeating-)?(linear|radial|conic)-gradient\(/;
const REACHES_OUT = /url\(|image-set|image\(|cross-fade|element\(|expression\(|@import|\\/i;
const VALUE = /^[^;{}<>\\]{0,400}$/;

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const round = (value) => Math.round(value * 10) / 10;

// A file of this site as a look may draw it: a raster picture, or one of the game's own flags.
const sameSitePicture = (path) => {
  if (typeof path !== "string" || !SAME_SITE.test(path)) return false;
  const file = path.split("?")[0];
  if (SAME_SITE_RASTER.test(file)) return true;
  const flag = OWN_FLAG_SVG.exec(file);
  return Boolean(flag) && OWN_FLAGS.has(flag[1]) && file === path;
};
// A picture the editor may draw: a raster picture as its bytes, or a picture file of this same site.
const pictureAt = (source) => {
  const text = String(source ?? "");
  if (RASTER.test(text)) return text.length <= LOOK_LIMITS.picture ? text : "";
  try {
    const url = new URL(text, globalThis.location?.href);
    if (url.origin !== globalThis.location?.origin || !/^https?:$/.test(url.protocol)) return "";
    const path = `${url.pathname}${url.search}`;
    return sameSitePicture(path) ? path : "";
  } catch {
    return "";
  }
};
// One gradient function and nothing else: no picture inside it, nothing after it.
export const singleGradient = (value) => {
  const text = String(value ?? "").trim();
  if (text.length > 2000 || !GRADIENT_START.test(text) || REACHES_OUT.test(text) || /[;{}<>]/.test(text)) return "";
  let depth = 0;
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "(") depth += 1;
    else if (text[at] === ")") {
      depth -= 1;
      // The gradient's own bracket closes only at the very end.
      if (depth < 0 || (depth === 0 && at !== text.length - 1)) return "";
    }
  }
  return depth === 0 ? text : "";
};
// A background as it may be drawn: none, the game's own gradient, or one picture.
const backgroundAt = (value) => {
  const text = String(value ?? "").trim();
  if (GRADIENT_START.test(text)) return singleGradient(text);
  const match = /^url\("?([^")]+)"?\)$/.exec(text);
  const picture = match ? pictureAt(match[1]) : "";
  return picture ? `url("${picture}")` : "";
};

// --- noting ---------------------------------------------------------------------------

const stylesOf = (computed, names, parent = null) => {
  const out = {};
  for (const name of names) {
    const value = computed[name];
    if (!value || PLAIN[name]?.includes(value)) continue;
    if (parent && parent[name] === value) continue;
    out[name] = value;
  }
  return out;
};
const boxStyles = (computed) => {
  const out = stylesOf(computed, BOX);
  for (const side of ["Top", "Right", "Bottom", "Left"]) {
    if (out[`border${side}Style`] === "none" || out[`border${side}Width`] === "0px") {
      delete out[`border${side}Style`];
      delete out[`border${side}Width`];
      delete out[`border${side}Color`];
    }
  }
  if (out.outlineStyle === "none" || !out.outlineStyle || out.outlineWidth === "0px") for (const name of ["outlineStyle", "outlineWidth", "outlineColor", "outlineOffset"]) delete out[name];
  if (out.backgroundImage) {
    const background = backgroundAt(out.backgroundImage);
    if (background) out.backgroundImage = background;
    else for (const name of ["backgroundImage", "backgroundSize", "backgroundPosition", "backgroundRepeat"]) delete out[name];
  } else for (const name of ["backgroundSize", "backgroundPosition", "backgroundRepeat"]) delete out[name];
  return out;
};

// An icon's shapes, each with the paint the browser worked out for it.
const shapesOf = (element, budget) => {
  const out = [];
  for (const child of element.children) {
    const tag = child.tagName.toLowerCase();
    if (!SHAPE_TAGS.has(tag) || budget.left <= 0) continue;
    budget.left -= 1;
    const attrs = {};
    for (const name of SHAPE_ATTRS) {
      const value = child.getAttribute(name);
      if (value !== null && value.length <= LOOK_LIMITS.shape) attrs[name] = value;
    }
    const node = { t: tag, a: attrs, s: stylesOf(getComputedStyle(child), SHAPE) };
    if (tag === "g") node.c = shapesOf(child, budget);
    out.push(node);
  }
  return out;
};

const noteOf = (element, from, lettering, budget, root = false) => {
  if (budget.left <= 0) return null;
  const computed = getComputedStyle(element);
  if (computed.display === "none" || computed.visibility === "hidden") return null;
  const rect = element.getBoundingClientRect();
  if (rect.width < 0.5 || rect.height < 0.5) return null;
  budget.left -= 1;
  const tag = element.tagName.toLowerCase();
  const letters = Object.fromEntries(LETTERS.map((name) => [name, computed[name]]));
  const node = { r: [round(rect.left - from.left), round(rect.top - from.top), round(rect.width), round(rect.height)], s: { ...boxStyles(computed), ...stylesOf(computed, LETTERS, lettering) } };
  if (tag === "svg") {
    node.t = "svg";
    node.v = element.getAttribute("viewBox") || `0 0 ${round(rect.width)} ${round(rect.height)}`;
    node.s = { ...node.s, ...stylesOf(computed, SHAPE) };
    node.c = shapesOf(element, budget);
    return node;
  }
  if (tag === "img") {
    const picture = pictureAt(element.currentSrc || element.src);
    if (!picture) return root ? node : null;
    node.t = "img";
    node.p = picture;
    return node;
  }
  if (tag === "canvas" || tag === "video" || tag === "iframe") return root ? node : null;
  if (tag === "input" || tag === "textarea" || tag === "select") {
    // Never what the player typed (a key in the settings, a draft): a box shows the hint the game wrote
    // in it, in the paler ink of a hint, and a password box nothing at all. A list shows the game's own
    // choice in it.
    const type = String(element.type ?? "").toLowerCase();
    const shown = tag === "select" ? element.selectedOptions?.[0]?.textContent ?? "" : type === "password" ? "" : element.placeholder || "";
    const words = String(shown).slice(0, LOOK_LIMITS.text);
    const pad = [parseFloat(computed.paddingLeft) || 0, parseFloat(computed.paddingTop) || 0];
    if (words && type !== "checkbox" && type !== "radio" && type !== "range" && type !== "color") {
      // Words in a box of its own: where the box's padding puts them.
      node.c = [{ x: words, r: [round(pad[0]), tag === "textarea" ? round(pad[1]) : 0, round(rect.width - pad[0] * 2), tag === "textarea" ? round(rect.height - pad[1] * 2) : round(rect.height)], m: tag === "textarea" ? 0 : 1, ...(tag !== "select" ? { o: 0.55 } : {}) }];
    }
    return node;
  }
  const children = [];
  for (const child of element.childNodes) {
    if (budget.left <= 0) break;
    if (child.nodeType === 3) {
      const words = child.textContent.replace(/\s+/g, " ");
      if (!words.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(child);
      const place = range.getBoundingClientRect();
      if (place.width < 0.5 || place.height < 0.5) continue;
      budget.left -= 1;
      children.push({ x: words.trim().slice(0, LOOK_LIMITS.text), r: [round(place.left - rect.left), round(place.top - rect.top), round(place.width), round(place.height)] });
    } else if (child.nodeType === 1) {
      // A part inside a part is a sprite of its own.
      if (child.hasAttribute(ATTRIBUTE)) continue;
      const inner = noteOf(child, rect, letters, budget);
      if (inner) children.push(inner);
    }
  }
  if (children.length) node.c = children;
  return node;
};

// How see-through what holds the part makes it: a button in a half-faded panel is half faded.
const fadeAround = (element) => {
  let fade = 1;
  for (let at = element.parentElement; at && at !== document.body; at = at.parentElement) {
    const value = Number(getComputedStyle(at).opacity);
    if (Number.isFinite(value)) fade *= value;
  }
  return fade;
};

// The note of one part as the game shows it now, or null when it is not on the screen.
export const captureLook = (element) => {
  if (!element || typeof getComputedStyle === "undefined") return null;
  const rect = element.getBoundingClientRect();
  if (rect.width < 0.5 || rect.height < 0.5) return null;
  const look = noteOf(element, rect, null, { left: LOOK_LIMITS.nodes }, true);
  if (!look) return null;
  const fade = fadeAround(element) * Number(look.s.opacity ?? 1);
  if (fade < 0.999) look.s.opacity = String(round(fade * 100) / 100);
  return readLook(look);
};

// --- reading --------------------------------------------------------------------------

const number = (value, low, high) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : 0;
};
const stylesAt = (raw, names) => {
  const out = {};
  if (!isRecord(raw)) return out;
  for (const name of names) {
    const value = raw[name];
    if (typeof value !== "string" || !value) continue;
    if (name === "backgroundImage") {
      const background = backgroundAt(value);
      if (background) out[name] = background;
    } else if (VALUE.test(value) && !REACHES_OUT.test(value)) out[name] = value;
  }
  return out;
};
const shapesAt = (raw, budget) => (Array.isArray(raw) ? raw : []).flatMap((row) => {
  if (!isRecord(row) || !SHAPE_TAGS.has(row.t) || budget.left <= 0) return [];
  budget.left -= 1;
  const attrs = {};
  for (const name of SHAPE_ATTRS) if (typeof row.a?.[name] === "string" && row.a[name].length <= LOOK_LIMITS.shape && /^[A-Za-z0-9\s.,\-+()%]*$/.test(row.a[name])) attrs[name] = row.a[name];
  return [{ t: row.t, a: attrs, s: stylesAt(row.s, SHAPE), ...(row.t === "g" ? { c: shapesAt(row.c, budget) } : {}) }];
});
const nodeAt = (raw, budget) => {
  if (!isRecord(raw) || !Array.isArray(raw.r) || raw.r.length !== 4 || budget.left <= 0) return null;
  budget.left -= 1;
  const r = [number(raw.r[0], -8000, 8000), number(raw.r[1], -8000, 8000), number(raw.r[2], 0, 8000), number(raw.r[3], 0, 8000)];
  if (typeof raw.x === "string") return { x: raw.x.slice(0, LOOK_LIMITS.text), r, ...(raw.m ? { m: 1 } : {}), ...(Number(raw.o) > 0 && Number(raw.o) < 1 ? { o: Number(raw.o) } : {}) };
  const s = stylesAt(raw.s, [...BOX, ...LETTERS, ...(raw.t === "svg" ? SHAPE : [])]);
  if (raw.t === "svg") return { t: "svg", r, s, v: typeof raw.v === "string" && /^[\d\s.\-]{1,60}$/.test(raw.v) ? raw.v : `0 0 ${r[2]} ${r[3]}`, c: shapesAt(raw.c, budget) };
  if (raw.t === "img") {
    const picture = typeof raw.p === "string" && (RASTER.test(raw.p) || sameSitePicture(raw.p)) && raw.p.length <= LOOK_LIMITS.picture ? raw.p : "";
    return picture ? { t: "img", r, s, p: picture } : { r, s };
  }
  const children = (Array.isArray(raw.c) ? raw.c : []).map((child) => nodeAt(child, budget)).filter(Boolean);
  return { r, s, ...(children.length ? { c: children } : {}) };
};
// A note as it may be drawn, or null.
export function readLook(raw) {
  return nodeAt(raw, { left: LOOK_LIMITS.nodes * 2 });
}

// --- keeping ----------------------------------------------------------------------------

const noted = new Map();
// Where each part stood at the last look: one still moving or fading in is not noted yet.
const stoodAt = new Map();
// A closed menu stays in the page, slid off the screen: only what is on the screen is as the player sees it.
export const onScreen = (box, width = window.innerWidth, height = window.innerHeight) => {
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  return box.width > 0 && box.height > 0 && x >= 0 && x <= width && y >= 0 && y <= height;
};
// The theme the player has on, as a mark: a look noted under one theme is not the look under another.
const themeMark = () => {
  try {
    return String(globalThis.localStorage?.getItem("openhistoria:ui-theme:v1") ?? "").slice(0, 400);
  } catch {
    return "";
  }
};
// The notes of the first version go, once a page: they may hold what the player typed.
let oldWiped = false;
export const wipeOldLooks = (storage = globalThis.localStorage) => {
  if (oldWiped) return;
  oldWiped = true;
  try {
    storage?.removeItem(OLD_LOOKS_KEY);
  } catch {
    // Nothing kept, nothing to wipe.
  }
};
const readStored = () => {
  wipeOldLooks();
  try {
    const kept = JSON.parse(globalThis.localStorage?.getItem(LOOKS_KEY) || "null");
    return isRecord(kept) && isRecord(kept.looks) ? kept : null;
  } catch {
    return null;
  }
};

// Notes the parts on the screen that were not noted yet (or whose size changed), a few at a time.
// `skip(id)`: a part a mod has changed is not how the game made it.
export const rememberLooks = ({ known = () => true, skip = () => false } = {}) => {
  if (typeof document === "undefined") return 0;
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (width < 900) return 0;
  const theme = themeMark();
  const fresh = {};
  let made = 0;
  for (const element of document.querySelectorAll(`[${ATTRIBUTE}]`)) {
    if (made >= LOOK_LIMITS.perPass) break;
    const id = element.getAttribute(ATTRIBUTE);
    if (!known(id) || fresh[id] || skip(id)) continue;
    const box = element.getBoundingClientRect();
    const size = `${theme}:${width}x${height}:${Math.round(box.width)}x${Math.round(box.height)}`;
    if (!onScreen(box, width, height) || noted.get(id) === size) continue;
    const stands = `${Math.round(box.left)},${Math.round(box.top)},${size},${getComputedStyle(element).opacity}`;
    if (stoodAt.get(id) !== stands) {
      stoodAt.set(id, stands);
      continue;
    }
    const look = captureLook(element);
    noted.set(id, size);
    if (!look) continue;
    fresh[id] = look;
    made += 1;
  }
  if (!made) return 0;
  try {
    const before = readStored();
    const same = before && before.width === width && before.height === height && (before.theme ?? "") === theme;
    const looks = { ...(same ? before.looks : {}), ...fresh };
    let text = JSON.stringify({ width, height, theme, looks });
    // Too much to keep (LOOK_LIMITS.stored): the largest notes go first, and the board draws the look the game ships for those.
    for (const id of Object.keys(looks).sort((a, b) => JSON.stringify(looks[b]).length - JSON.stringify(looks[a]).length)) {
      if (text.length <= LOOK_LIMITS.stored) break;
      delete looks[id];
      text = JSON.stringify({ width, height, theme, looks });
    }
    // Written only when it changed.
    if (globalThis.localStorage.getItem(LOOKS_KEY) !== text) globalThis.localStorage.setItem(LOOKS_KEY, text);
  } catch {
    // The editor shows the look the game ships with instead.
  }
  return made;
};

// What this device has noted: { width, height, looks: { id: look } }, or null.
export const storedLooks = () => {
  const kept = readStored();
  if (!kept || (kept.theme ?? "") !== themeMark()) return null;
  const looks = {};
  for (const [id, raw] of Object.entries(kept.looks)) {
    const look = readLook(raw);
    if (look) looks[id] = look;
  }
  return { width: Number(kept.width) || 0, height: Number(kept.height) || 0, looks };
};
// The looks of a file the game ships ({ width, height, boxes, looks }), each checked.
export const readShippedLooks = (raw) => {
  const looks = {};
  const boxes = {};
  if (!isRecord(raw)) return { width: 1280, height: 720, looks, boxes };
  for (const [id, entry] of Object.entries(isRecord(raw.looks) ? raw.looks : {})) {
    const look = readLook(entry);
    if (look) looks[id] = look;
  }
  for (const [id, box] of Object.entries(isRecord(raw.boxes) ? raw.boxes : {})) if (Array.isArray(box) && box.length === 4 && box.every((value) => Number.isFinite(Number(value)))) boxes[id] = box.map(Number);
  return { width: Number(raw.width) || 1280, height: Number(raw.height) || 720, looks, boxes };
};
