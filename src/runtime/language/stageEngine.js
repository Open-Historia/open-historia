/*! Open Historia — a mod's sprites on the game's screen, frame by frame © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Make sure that modding has a lot of freedom ... it should even be
// theoretically possible to create Appel on top of an Open Historia game"
// (the owner, 2026-12-03). And, 2026-12-04: no window of its own. A mod's
// sprites live on the game's own screen; each sprite has its own scripts
// ("when this sprite is clicked, show that one" is how a menu or a game
// appears); buttons are sprites; and the game's own buttons are sprites too
// (PARTS), which a mod may move, hide, re-dress and reprogram. A part's
// default script is "when this sprite clicked { doNormalJob("myself") }", so
// what a mod does not change works as it always did.
//
// The scripts are programs of kind "stage" (language/vocabulary.js), run by
// the same interpreter as every other program: the same safe language, never
// code. What is the engine's own:
//
//   - time: frame by frame (tick), some 30 a second; "forever" and "repeat
//     until" take one round a frame, waits pass on the engine's own clock;
//   - sprites: raster pictures (never an SVG) at x, y on the screen (0 0 its
//     middle, y up, one unit a CSS pixel), placed at first from a corner, an
//     edge or the middle (anchor), turned to a direction (90 is right), sized
//     in percent, shown or hidden, in layers, with costumes, effects and a
//     speech bubble; clones;
//   - parts: the game's buttons, each where the game puts it (asked of the
//     page: `parts.rect(id)`), moved by an offset from there;
//   - senses: keys, the mouse, clicks, whether two sprites' opaque pixels
//     touch, whether a sprite lies on a colour of the sprites under it;
//   - messages among sprites (broadcast), and to and from the mod's game side
//     (sendToGame / "when game message"), whose programs may change the
//     world. Sprites only read it;
//   - following: a sprite attached to another (attachTo, scrollWith) is placed
//     from the other's middle, is drawn only while the other is on the screen,
//     and is cut to the other's box (snapshot's `clip`), so a mod's page inside
//     one of the game's panels moves, shows and hides with the panel;
//   - coming and going: "sprite appeared" and "sprite gone" when a sprite, or a
//     game part the stage names, comes onto the screen or leaves it. The parts
//     watched are those in the mod's own list (stage.parts) and those a script
//     names as a plain text (walked once, at the start; WATCHED_PARTS at most):
//     a name worked out as the script runs is not watched;
//   - messages to the other mods of the game (sendToMods / "when mod message").
//
// Bounded: each run of a script has its budget of steps, a frame has its own,
// and sprites, clones, threads and texts are counted. A collision or a colour
// test pays for the pixels it looks at (PIXELS_PER_STEP a step), so no read is
// free work. A script starts or carries on only while its frame has the room
// for a whole run of it (RESERVE): a busy frame leaves the rest for the next
// one, in turn, and never stops a script for another's work. Pure, and loads in plain
// Node: what a picture holds and where a part sits are handed in, so tests run
// it without a browser, and the page (Game/GameUI/programs/SpriteLayer.jsx)
// draws what snapshot() says.

import { StepBudgetError, releaseWait, reviewWait, runThread, startThread, stepBudget, truthy } from "../achievements/interpreter.js";
import { KINDS, STAGE_LIMITS } from "./vocabulary.js";
import { uiPart, uiPartByName } from "../ui/uiParts.js";

// The screen a mod is laid out on in the editor (the sprites' own measure is the real screen's).
export const STAGE_WIDTH = 1280;
export const STAGE_HEIGHT = 720;
export const MAX_STAGE_SPRITES = 300;
export const MAX_STAGE_THREADS = 600;
export const MAX_STAGE_TEXTS = 64;
// Statements and values in one frame, every script together.
export const FRAME_STEPS = 120000;
// Rounds of messages answered within one frame (a broadcast heard, which broadcasts...).
const MESSAGE_ROUNDS = 8;
const MAX_TO_GAME_PER_FRAME = 8;
// Messages one mod's sprites send the other mods in one frame; the rest are dropped, and the log says so.
export const MAX_TO_MODS_PER_FRAME = 40;
// How many sprites deep one may follow another (a follows b follows c ...).
const FOLLOW_DEPTH = 8;
// The game parts a stage watches for coming and going, beyond those it lists as its own.
export const WATCHED_PARTS = 100;
// Pixels a collision or colour test looks at for one step of its script's budget.
export const PIXELS_PER_STEP = 16;
// The lines the log keeps (its latest).
export const LOG_KEPT = 50;
const SAMPLES = 2500;
// The sprite a script is its own: what its sprite slots hold by default.
export const MYSELF = "myself";
export const ANCHORS = Object.freeze(["center", "top-left", "top", "top-right", "left", "right", "bottom-left", "bottom", "bottom-right"]);
export const ROTATION_STYLES = Object.freeze(["all around", "left-right", "don't rotate"]);
export const EFFECTS = Object.freeze(["ghost", "brightness"]);

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const fold = (value) => clean(value).toLocaleLowerCase();
const finite = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const toBool = (value) => value === true || (typeof value === "number" && value !== 0);
const radians = (degrees) => (degrees * Math.PI) / 180;
const normalDirection = (degrees) => {
  let d = finite(degrees, 90) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
};
const hexColor = (text) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(clean(text));
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// Where an anchor is on a screen of this size (0 0 the middle, y up).
export const anchorPoint = (anchor, width, height) => {
  const name = ANCHORS.includes(anchor) ? anchor : "center";
  return {
    x: name.includes("left") ? -width / 2 : name.includes("right") ? width / 2 : 0,
    y: name.includes("top") ? height / 2 : name.includes("bottom") ? -height / 2 : 0,
  };
};

// Every value the engine answers (the rest are the world's).
const STAGE_VALUES = new Set(["spriteX", "spriteY", "spriteSize", "spriteDirection", "spriteCostume", "costumeNumber", "spriteShown", "spriteExists",
  "touching", "touchingColor", "distanceTo", "keyDown", "mouseX", "mouseY", "mouseDown", "timer", "screenWidth", "screenHeight", "typedAnswer", "volume", "themeColor", "themeName", "attachedTo"]);

// A key as the sprites name it: "space", "left", "right", "up", "down", "enter", or a letter or digit.
export const keyName = (key) => {
  const raw = String(key ?? "");
  const named = { " ": "space", spacebar: "space", arrowleft: "left", arrowright: "right", arrowup: "up", arrowdown: "down", escape: "escape", enter: "enter", return: "enter" };
  const lower = raw.toLocaleLowerCase();
  if (named[raw] || named[lower]) return named[raw] || named[lower];
  return lower.length === 1 ? lower : lower.slice(0, 20);
};

/**
 * `stage`: a mod's sprites as normalizeMod reads them ({ sprites: [{ name,
 * anchor, x, y, size, direction, shown, costumes: [{ name, picture }],
 * program? }], parts: [{ part, name, x, y, size, shown, costumes, program? }],
 * programs: [{ id, program }] }).
 * `pictures.info(picture)`: { width, height, rgba? } of a costume.
 * `parts`: { rect(id) => { x, y, width, height } | null (its middle, in the
 * sprites' measure), press(id) } for the game's own buttons.
 * `reader`: the world's reads ({ has, read }), or null; `context`: { player, game }.
 * Each may be a function, asked again every frame, so the sprites read the world as it is now.
 * `onToGame(text)`, `onMessage(text)`, `onToMods(text)`: what the sprites send out.
 * `onSound({ action: "play" | "stop" | "volume", sound?, volume })`: what the page plays;
 * `sounds.duration(sound)`: how many seconds a sound lasts (for "play until done").
 */
export const createStageEngine = ({ stage = {}, programs = null, pictures = { info: () => null }, parts = null, reader = null, context = {}, sounds = null, theme = null, onSound = () => {}, random = Math.random, width: firstWidth = STAGE_WIDTH, height: firstHeight = STAGE_HEIGHT, onToGame = () => {}, onMessage = () => {}, onToMods = () => {} } = {}) => {
  let width = clamp(Math.round(finite(firstWidth, STAGE_WIDTH)), 120, 10000);
  let height = clamp(Math.round(finite(firstHeight, STAGE_HEIGHT)), 90, 10000);
  const originals = (Array.isArray(stage.sprites) ? stage.sprites : []).filter((entry) => isRecord(entry) && clean(entry.name));
  const partRows = (Array.isArray(stage.parts) ? stage.parts : []).filter((entry) => isRecord(entry) && clean(entry.part) && clean(entry.name));
  const limits = KINDS.stage.limits ?? STAGE_LIMITS;

  // Whose scripts: the mod's own (no owner), each sprite's, each part's.
  const entries = [];
  for (const entry of programs ?? stage.programs ?? []) {
    if (entry?.program && Array.isArray(entry.program.scripts)) entries.push({ key: clean(entry.key ?? entry.id, 80), program: entry.program, owner: "" });
  }
  for (const row of [...originals, ...partRows]) {
    if (row.program && Array.isArray(row.program.scripts)) entries.push({ key: `sprite:${clean(row.name, 60)}`, program: row.program, owner: clean(row.name, 60) });
  }

  let sprites = new Map();
  let order = [];
  let texts = new Map();
  let threads = [];
  let vars = new Map();
  let clock = 0;
  let frame = 0;
  let timerFrom = 0;
  let running = false;
  // What a frame must have left for a script to run in it: a run of it, and
  // the look at its wait or its trigger's condition before.
  const RESERVE = 2 * limits.steps;
  let frameUsed = 0;
  // Triggers a busy frame left for the next one.
  let carried = [];
  let toGameThisFrame = 0;
  let toModsThisFrame = 0;
  let current = null;
  // Where the game's parts are, asked once a frame while a frame runs.
  let rects = null;
  // What was on the screen at the last look: name -> true.
  let onScreenBefore = new Map();
  let cloneCount = 0;
  let volume = 100;
  // A sound by its name: the script's own sprite's first, then any sprite's.
  const soundOf = (name) => {
    const wanted = fold(name);
    const mine = current?.owner ? sprites.get(current.owner) : null;
    for (const sprite of [mine, ...sprites.values()]) {
      const found = (sprite?.sounds ?? []).find((entry) => fold(entry.name) === wanted);
      if (found) return found.sound;
    }
    return "";
  };
  let waitCount = 0;
  let glides = [];
  let asks = [];
  let typed = "";
  const answeredAsks = new Set();
  const dispatched = new Set();
  const keysDown = new Set();
  const mouse = { x: 0, y: 0, down: false };
  let queued = [];
  const log = [];
  const note = (line) => {
    log.push(line);
    if (log.length > LOG_KEPT) log.splice(0, log.length - LOG_KEPT);
  };
  // The world as this frame reads it (reader and context, asked once a frame).
  const resolve = (value, fallback) => {
    if (typeof value !== "function") return value ?? fallback;
    try {
      return value() ?? fallback;
    } catch {
      return fallback;
    }
  };
  let seen = { reader: null, context: {} };
  const readWorld = () => {
    const read = resolve(reader, null);
    seen = { reader: read && typeof read.has === "function" && typeof read.read === "function" ? read : null, context: resolve(context, {}) };
  };
  // The frame's budget: every step of every script, and a check that it holds.
  const frameSpend = () => {
    frameUsed += 1;
    if (frameUsed > FRAME_STEPS) throw new StepBudgetError();
  };
  const roomToRun = () => FRAME_STEPS - frameUsed >= RESERVE;
  // A look at pixels, paid by the script whose read it is.
  let payer = null;
  let looks = 0;
  const look = () => {
    looks += 1;
    if (looks < PIXELS_PER_STEP) return;
    looks = 0;
    payer?.();
  };
  const paidBy = (spend, work) => {
    const before = payer;
    payer = spend;
    try {
      return work();
    } finally {
      payer = before;
    }
  };

  const spriteOf = (name) => {
    const wanted = clean(name);
    if (fold(wanted) === MYSELF) return current?.owner ? sprites.get(current.owner) ?? null : null;
    if (sprites.has(wanted)) return sprites.get(wanted);
    const folded = fold(wanted);
    for (const sprite of sprites.values()) if (fold(sprite.name) === folded) return sprite;
    return null;
  };
  const freshSprite = (raw) => {
    const at = anchorPoint(raw.anchor, width, height);
    return {
      name: clean(raw.name, 60),
      original: clean(raw.name, 60),
      part: "",
      clone: false,
      costumes: (Array.isArray(raw.costumes) ? raw.costumes : []).filter(isRecord),
      sounds: (Array.isArray(raw.sounds) ? raw.sounds : []).filter(isRecord),
      costume: startCostume(raw.costume, (Array.isArray(raw.costumes) ? raw.costumes : []).filter(isRecord).length),
      x: clamp(at.x + finite(raw.x), -20000, 20000),
      y: clamp(at.y + finite(raw.y), -20000, 20000),
      size: clamp(finite(raw.size, 100), 1, 1000),
      direction: normalDirection(raw.direction ?? 90),
      rotation: "all around",
      shown: raw.shown !== false,
      ghost: 0,
      tint: "",
      brightness: 0,
      say: "",
      follow: null,
    };
  };
  // One of the game's own buttons: where the game puts it, moved by (x, y) from
  // there. Its first costume is the look the game gave it (no picture of the
  // mod's); the mod's pictures come after, and it starts in the one the mod chose.
  const freshPart = (raw) => ({
    name: clean(raw.name, 60),
    original: clean(raw.name, 60),
    part: clean(raw.part, 80),
    clone: false,
    costumes: partCostumes(raw),
    sounds: (Array.isArray(raw.sounds) ? raw.sounds : []).filter(isRecord),
    costume: startCostume(raw.costume, partCostumes(raw).length),
    dx: clamp(finite(raw.x), -20000, 20000),
    dy: clamp(finite(raw.y), -20000, 20000),
    size: clamp(finite(raw.size, 100), 1, 1000),
    direction: normalDirection(raw.direction ?? 90),
    rotation: "all around",
    shown: raw.shown !== false,
    ghost: 0,
    tint: "",
    brightness: 0,
    say: "",
    follow: null,
  });

  // --- geometry -------------------------------------------------------------------

  const rectOf = (id) => {
    if (!rects) return parts?.rect?.(id) ?? null;
    if (!rects.has(id)) rects.set(id, parts?.rect?.(id) ?? null);
    return rects.get(id);
  };
  const homeOf = (sprite) => (sprite.part ? rectOf(sprite.part) : null);
  // What a sprite follows: one of the stage's sprites, or a game part the stage does not list.
  const followed = (sprite) => {
    const follow = sprite.follow;
    if (!follow) return null;
    if (follow.part) {
      const listed = [...sprites.values()].find((other) => other.part === follow.part);
      return listed ? { sprite: listed } : { part: follow.part };
    }
    const other = sprites.get(follow.to);
    return other && other !== sprite ? { sprite: other } : { gone: true };
  };
  // Where the followed one's middle is ({ x, y }), and how far it has scrolled since the sprite was
  // attached; while it is away, where it last was.
  const anchorOf = (sprite, depth = 0) => {
    const follow = sprite.follow;
    if (!follow) return { x: 0, y: 0 };
    const target = depth < FOLLOW_DEPTH ? followed(sprite) : null;
    let at = null;
    let home = null;
    if (target?.sprite) {
      home = target.sprite.part ? homeOf(target.sprite) : null;
      if (!target.sprite.part || home) at = { x: xOf(target.sprite, depth + 1), y: yOf(target.sprite, depth + 1) };
    } else if (target?.part) {
      home = rectOf(target.part);
      if (home) at = { x: home.x, y: home.y };
    }
    if (at && follow.scroll && home) {
      // The part's content moved up by its scrollTop (y is up here), and left by its scrollLeft.
      at = { x: at.x - (finite(home.scrollX) - follow.scrollX), y: at.y + (finite(home.scrollY) - follow.scrollY) };
    }
    if (at) follow.last = at;
    return follow.last ?? { x: 0, y: 0 };
  };
  const xOf = (sprite, depth = 0) => (sprite.part ? (homeOf(sprite)?.x ?? 0) + sprite.dx : sprite.follow ? anchorOf(sprite, depth).x + sprite.x : sprite.x);
  const yOf = (sprite, depth = 0) => (sprite.part ? (homeOf(sprite)?.y ?? 0) + sprite.dy : sprite.follow ? anchorOf(sprite, depth).y + sprite.y : sprite.y);
  const present = (sprite) => Boolean(sprite) && (!sprite.part || Boolean(homeOf(sprite)));
  // On the screen: there, shown, and (attached) what it follows on the screen too.
  const onScreen = (sprite, depth = 0) => {
    if (!present(sprite) || !sprite.shown) return false;
    if (!sprite.follow) return true;
    if (depth >= FOLLOW_DEPTH) return false;
    const target = followed(sprite);
    if (target?.sprite) return onScreen(target.sprite, depth + 1);
    return Boolean(target?.part) && Boolean(rectOf(target.part));
  };
  const place = (sprite, x, y) => {
    const nx = clamp(finite(x), -20000, 20000);
    const ny = clamp(finite(y), -20000, 20000);
    if (sprite.part) {
      const home = homeOf(sprite);
      sprite.dx = nx - (home?.x ?? 0);
      sprite.dy = ny - (home?.y ?? 0);
    } else if (sprite.follow) {
      const anchor = anchorOf(sprite);
      sprite.x = nx - anchor.x;
      sprite.y = ny - anchor.y;
    } else {
      sprite.x = nx;
      sprite.y = ny;
    }
  };
  const costumeOf = (sprite) => sprite.costumes[sprite.costume] ?? null;
  // What the sprite's picture holds. A part is its own box, solid, whatever it wears.
  const infoOf = (sprite) => {
    if (sprite.part) {
      const home = homeOf(sprite);
      return { width: Math.max(1, home?.width ?? 1), height: Math.max(1, home?.height ?? 1), rgba: null };
    }
    const costume = costumeOf(sprite);
    const info = costume ? pictures.info(costume.picture) : null;
    return info && info.width > 0 && info.height > 0 ? info : { width: 1, height: 1, rgba: null };
  };
  // The angle a sprite's picture is drawn at, and whether it is mirrored.
  const drawnAngle = (sprite) => (sprite.rotation === "all around" ? sprite.direction - 90 : 0);
  const mirrored = (sprite) => sprite.rotation === "left-right" && sprite.direction < 0;
  // The screen point's pixel in the sprite's picture, or null outside it.
  const pixelAt = (sprite, info, px, py) => {
    const scale = sprite.size / 100;
    const angle = radians(drawnAngle(sprite));
    const sx = px - xOf(sprite);
    const sy = -(py - yOf(sprite));
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    let u = (sx * cos - sy * sin) / scale;
    if (mirrored(sprite)) u = -u;
    u += info.width / 2;
    const v = (sx * sin + sy * cos) / scale + info.height / 2;
    if (u < 0 || v < 0 || u >= info.width || v >= info.height) return null;
    return [Math.floor(u), Math.floor(v)];
  };
  const opaqueAt = (sprite, info, px, py) => {
    look();
    const at = pixelAt(sprite, info, px, py);
    if (!at) return false;
    if (!info.rgba) return true;
    return info.rgba[(at[1] * info.width + at[0]) * 4 + 3] > 16;
  };
  const colorAt = (sprite, info, px, py) => {
    look();
    const at = pixelAt(sprite, info, px, py);
    if (!at || !info.rgba) return null;
    const i = (at[1] * info.width + at[0]) * 4;
    return info.rgba[i + 3] > 16 ? [info.rgba[i], info.rgba[i + 1], info.rgba[i + 2]] : null;
  };
  const boxOf = (sprite, info = infoOf(sprite)) => {
    const scale = sprite.size / 100;
    const angle = radians(drawnAngle(sprite));
    const hw = (info.width * scale) / 2;
    const hh = (info.height * scale) / 2;
    const cos = Math.abs(Math.cos(angle));
    const sin = Math.abs(Math.sin(angle));
    const rx = hw * cos + hh * sin;
    const ry = hw * sin + hh * cos;
    const x = xOf(sprite);
    const y = yOf(sprite);
    return { left: x - rx, right: x + rx, bottom: y - ry, top: y + ry };
  };
  // The box an attached sprite is cut to: what it follows, and what that one is cut to in turn.
  // { left, right, bottom, top }, or null for a sprite that is cut to nothing.
  const clipOf = (sprite, depth = 0) => {
    if (!sprite.follow || sprite.part || depth >= FOLLOW_DEPTH) return null;
    const target = followed(sprite);
    let box = null;
    if (target?.sprite) {
      if (!present(target.sprite)) return null;
      const own = boxOf(target.sprite);
      const outer = clipOf(target.sprite, depth + 1);
      box = outer ? { left: Math.max(own.left, outer.left), right: Math.min(own.right, outer.right), bottom: Math.max(own.bottom, outer.bottom), top: Math.min(own.top, outer.top) } : own;
    } else if (target?.part) {
      const home = rectOf(target.part);
      if (!home) return null;
      box = { left: home.x - home.width / 2, right: home.x + home.width / 2, bottom: home.y - home.height / 2, top: home.y + home.height / 2 };
    }
    return box;
  };
  const insideClip = (sprite, px, py) => {
    const clip = clipOf(sprite);
    return !clip || (px >= clip.left && px <= clip.right && py >= clip.bottom && py <= clip.top);
  };
  // The sprite's opaque pixel at a point of the screen, where it is drawn (not cut away).
  const solidAt = (sprite, info, px, py) => insideClip(sprite, px, py) && opaqueAt(sprite, info, px, py);
  // The name a script reads for what a sprite follows.
  const followName = (sprite) => {
    const target = sprite?.follow ? followed(sprite) : null;
    if (target?.sprite) return target.sprite.name;
    if (target?.part) return uiPart(target.part)?.name ?? "";
    return "";
  };
  // Points over a box, at most SAMPLES of them.
  const samplesOver = (box, visit) => {
    const w = box.right - box.left;
    const h = box.top - box.bottom;
    if (w <= 0 || h <= 0) return false;
    const step = Math.max(1, Math.sqrt((w * h) / SAMPLES));
    for (let y = box.bottom + step / 2; y < box.top; y += step) {
      for (let x = box.left + step / 2; x < box.right; x += step) if (visit(x, y)) return true;
    }
    return false;
  };
  // The colour of the sprites under a point (the game's own screen is not read).
  const underneath = (px, py, except) => {
    for (let at = order.length - 1; at >= 0; at -= 1) {
      const sprite = sprites.get(order[at]);
      if (!sprite || sprite === except || sprite.part || !onScreen(sprite) || !insideClip(sprite, px, py)) continue;
      const color = colorAt(sprite, infoOf(sprite), px, py);
      if (color) return color;
    }
    return null;
  };

  const touching = (name, otherName) => {
    const sprite = spriteOf(name);
    if (!onScreen(sprite)) return false;
    const info = infoOf(sprite);
    const other = fold(otherName);
    if (other === "edge") {
      const box = boxOf(sprite, info);
      return box.left <= -width / 2 || box.right >= width / 2 || box.bottom <= -height / 2 || box.top >= height / 2;
    }
    if (other === "mouse") return solidAt(sprite, info, mouse.x, mouse.y);
    const target = spriteOf(otherName);
    if (target === sprite || !onScreen(target)) return false;
    const targetInfo = infoOf(target);
    const a = boxOf(sprite, info);
    const b = boxOf(target, targetInfo);
    const box = { left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), bottom: Math.max(a.bottom, b.bottom), top: Math.min(a.top, b.top) };
    return samplesOver(box, (x, y) => solidAt(sprite, info, x, y) && solidAt(target, targetInfo, x, y));
  };
  const touchingColor = (name, colorText) => {
    const sprite = spriteOf(name);
    const wanted = hexColor(colorText);
    if (!onScreen(sprite) || !wanted) return false;
    const info = infoOf(sprite);
    return samplesOver(boxOf(sprite, info), (x, y) => {
      if (!solidAt(sprite, info, x, y)) return false;
      const color = underneath(x, y, sprite);
      return Boolean(color) && Math.abs(color[0] - wanted[0]) <= 8 && Math.abs(color[1] - wanted[1]) <= 8 && Math.abs(color[2] - wanted[2]) <= 8;
    });
  };
  const pointOf = (name) => {
    const folded = fold(name);
    if (folded === "mouse") return { x: mouse.x, y: mouse.y };
    if (folded === "random") return { x: (random() - 0.5) * width, y: (random() - 0.5) * height };
    const sprite = spriteOf(name);
    return present(sprite) ? { x: xOf(sprite), y: yOf(sprite) } : null;
  };

  // --- reads ---------------------------------------------------------------------

  const stageReader = {
    has: (op) => STAGE_VALUES.has(op) || Boolean(seen.reader?.has(op)),
    read: (op, args) => {
      if (!STAGE_VALUES.has(op)) return seen.reader ? seen.reader.read(op, args) : null;
      const sprite = args.sprite !== undefined ? spriteOf(args.sprite) : null;
      switch (op) {
        case "spriteX": return sprite ? xOf(sprite) : 0;
        case "spriteY": return sprite ? yOf(sprite) : 0;
        case "spriteSize": return sprite ? sprite.size : 0;
        case "spriteDirection": return sprite ? sprite.direction : 0;
        case "spriteCostume": return sprite ? clean(costumeOf(sprite)?.name, 60) : "";
        case "costumeNumber": return sprite && sprite.costumes.length ? sprite.costume + 1 : 0;
        case "spriteShown": return onScreen(sprite);
        case "attachedTo": return followName(sprite);
        case "spriteExists": return present(sprite);
        case "touching": return touching(args.sprite, args.other);
        case "touchingColor": return touchingColor(args.sprite, args.color);
        case "distanceTo": {
          const a = pointOf(args.sprite);
          const b = pointOf(args.other);
          return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
        }
        case "keyDown": return keyName(args.key) === "any" ? keysDown.size > 0 : keysDown.has(keyName(args.key));
        case "mouseX": return mouse.x;
        case "mouseY": return mouse.y;
        case "mouseDown": return mouse.down;
        case "timer": return Math.max(0, clock - timerFrom);
        case "screenWidth": return width;
        case "screenHeight": return height;
        case "themeColor": return colourOf(theme?.()?.[fold(args.colour)]) || colourOf(theme?.()?.accent) || "#2BC1F3";
        case "themeName": return clean(theme?.()?.name, 60);
        case "typedAnswer": return typed;
        case "volume": return volume;
        default: return null;
      }
    },
  };

  // --- what the scripts do -------------------------------------------------------------

  const queue = (type, payload, only = "") => {
    if (queued.length < 400) queued.push({ type, payload, only });
  };
  const cloneOf = (sprite, wantedName) => {
    if (sprite.part || sprites.size >= MAX_STAGE_SPRITES) return;
    let name = clean(wantedName, 60);
    if (!name) {
      do {
        cloneCount += 1;
        name = `${sprite.original} copy ${cloneCount}`.slice(0, 60);
      } while (spriteOf(name));
    }
    if (spriteOf(name)) return;
    sprites.set(name, { ...sprite, name, clone: true, original: sprite.original, say: "", follow: sprite.follow ? { ...sprite.follow } : null });
    // Just under the sprite it was copied from, as Scratch puts a clone.
    const at = order.indexOf(sprite.name);
    order = [...order.slice(0, at), name, ...order.slice(at)];
    queue("clone_started", { sprite: name, original: sprite.name }, name);
  };
  const act = (op, args) => {
    switch (op) {
      case "message": onMessage(clean(args.text, 600)); return undefined;
      case "broadcast": queue("message_received", { message: clean(args.message, 200) }); return undefined;
      case "sendToGame":
        if (toGameThisFrame >= MAX_TO_GAME_PER_FRAME) return undefined;
        toGameThisFrame += 1;
        onToGame(clean(args.text, 600));
        return undefined;
      case "sendToMods":
        toModsThisFrame += 1;
        if (toModsThisFrame > MAX_TO_MODS_PER_FRAME) {
          if (toModsThisFrame === MAX_TO_MODS_PER_FRAME + 1) note(`${current?.entry?.key ?? "A script"}: more than ${MAX_TO_MODS_PER_FRAME} messages to the other mods in one frame: the rest were dropped.`);
          return undefined;
        }
        onToMods(clean(args.text, 600));
        return undefined;
      case "resetTimer": timerFrom = clock; return undefined;
      case "playSound": {
        const sound = soundOf(args.sound);
        if (sound) onSound({ action: "play", sound, volume });
        return undefined;
      }
      case "stopAllSounds": onSound({ action: "stop", volume }); return undefined;
      case "setVolume":
      case "changeVolume":
        volume = clamp(op === "setVolume" ? finite(args.to, 100) : volume + finite(args.by), 0, 100);
        onSound({ action: "volume", volume });
        return undefined;
      case "showText": {
        const label = clean(args.label, 60);
        if (!label || (!texts.has(label) && texts.size >= MAX_STAGE_TEXTS)) return undefined;
        texts.set(label, { label, text: clean(args.text, 200), x: clamp(finite(args.x), -20000, 20000), y: clamp(finite(args.y), -20000, 20000) });
        return undefined;
      }
      case "hideText": texts.delete(clean(args.label, 60)); return undefined;
      case "stopAll":
        threads = [];
        glides = [];
        queued = [];
        return "stop";
      case "stopOtherScripts":
        threads = threads.filter((record) => record === current || record.owner !== (current?.owner ?? ""));
        return undefined;
      case "cloneMyself": {
        const me = spriteOf(MYSELF);
        if (me) cloneOf(me, "");
        return undefined;
      }
      default: break;
    }
    const sprite = spriteOf(args.sprite);
    if (!sprite) return undefined;
    switch (op) {
      case "goTo": place(sprite, args.x, args.y); break;
      case "moveBy": place(sprite, xOf(sprite) + finite(args.x), yOf(sprite) + finite(args.y)); break;
      case "setX": place(sprite, args.x, yOf(sprite)); break;
      case "setY": place(sprite, xOf(sprite), args.y); break;
      case "changeX": place(sprite, xOf(sprite) + finite(args.by), yOf(sprite)); break;
      case "changeY": place(sprite, xOf(sprite), yOf(sprite) + finite(args.by)); break;
      case "goToSprite": {
        const target = pointOf(args.other);
        if (target) place(sprite, target.x, target.y);
        break;
      }
      case "moveSteps": {
        const steps = finite(args.steps);
        place(sprite, xOf(sprite) + steps * Math.sin(radians(sprite.direction)), yOf(sprite) + steps * Math.cos(radians(sprite.direction)));
        break;
      }
      case "bounceOnEdge": {
        const box = boxOf(sprite);
        let dx = Math.sin(radians(sprite.direction));
        let dy = Math.cos(radians(sprite.direction));
        let x = xOf(sprite);
        let y = yOf(sprite);
        if (box.left < -width / 2) { dx = Math.abs(dx); x += -width / 2 - box.left; }
        if (box.right > width / 2) { dx = -Math.abs(dx); x -= box.right - width / 2; }
        if (box.bottom < -height / 2) { dy = Math.abs(dy); y += -height / 2 - box.bottom; }
        if (box.top > height / 2) { dy = -Math.abs(dy); y -= box.top - height / 2; }
        sprite.direction = normalDirection((Math.atan2(dx, dy) * 180) / Math.PI);
        place(sprite, x, y);
        break;
      }
      case "pointIn": sprite.direction = normalDirection(args.direction); break;
      case "turn": sprite.direction = normalDirection(sprite.direction + finite(args.degrees)); break;
      case "pointTowards": {
        const target = pointOf(args.other);
        const x = xOf(sprite);
        const y = yOf(sprite);
        if (target && (target.x !== x || target.y !== y)) sprite.direction = normalDirection((Math.atan2(target.x - x, target.y - y) * 180) / Math.PI);
        break;
      }
      case "setRotationStyle": {
        const style = ROTATION_STYLES.find((entry) => fold(entry) === fold(args.style));
        if (style) sprite.rotation = style;
        break;
      }
      case "setCostume": {
        const wanted = fold(args.costume);
        const at = sprite.costumes.findIndex((costume) => fold(costume.name) === wanted);
        if (at >= 0) sprite.costume = at;
        else if (/^\d+$/.test(wanted) && sprite.costumes[Number(wanted) - 1]) sprite.costume = Number(wanted) - 1;
        break;
      }
      case "nextCostume":
        if (sprite.costumes.length) sprite.costume = (sprite.costume + 1) % sprite.costumes.length;
        break;
      case "setSpriteSize": sprite.size = clamp(finite(args.size, 100), 1, 1000); break;
      case "changeSpriteSize": sprite.size = clamp(sprite.size + finite(args.by), 1, 1000); break;
      case "setEffect":
      case "changeEffect": {
        const effect = EFFECTS.find((entry) => entry === fold(args.effect));
        if (!effect) break;
        const next = op === "setEffect" ? finite(args.to) : sprite[effect] + finite(args.by);
        sprite[effect] = clamp(next, effect === "ghost" ? 0 : -100, 100);
        break;
      }
      case "clearEffects":
        sprite.ghost = 0;
        sprite.brightness = 0;
        sprite.tint = "";
        break;
      case "setColor": sprite.tint = colourOf(args.colour) || sprite.tint; break;
      case "clearColor": sprite.tint = ""; break;
      case "show": sprite.shown = true; break;
      case "hide": sprite.shown = false; break;
      case "goToFront":
        if (!sprite.part) order = [...order.filter((name) => name !== sprite.name), sprite.name];
        break;
      case "goToBack":
        if (!sprite.part) order = [sprite.name, ...order.filter((name) => name !== sprite.name)];
        break;
      case "changeLayer": {
        if (sprite.part) break;
        const rest = order.filter((name) => name !== sprite.name);
        const to = clamp(order.indexOf(sprite.name) + Math.round(finite(args.by)), 0, rest.length);
        order = [...rest.slice(0, to), sprite.name, ...rest.slice(to)];
        break;
      }
      case "say": sprite.say = clean(args.text, 200); break;
      case "cloneSprite": cloneOf(sprite, clean(args.name, 60) || ""); break;
      case "deleteSprite":
        if (!sprite.clone) break;
        sprites.delete(sprite.name);
        order = order.filter((name) => name !== sprite.name);
        threads = threads.filter((record) => record === current || record.owner !== sprite.name);
        if (current?.owner === sprite.name) return "stop";
        break;
      // The sprite follows another from here on, keeping the place it has on the screen now.
      case "attachTo":
      case "scrollWith": {
        // One of the game's own already sits in its panel and moves with it.
        if (sprite.part) break;
        const wanted = spriteOf(args.to);
        const part = wanted ? wanted.part : uiPartByName(clean(args.to))?.id ?? "";
        if ((!wanted && !part) || wanted === sprite) break;
        // Never in a ring: what it would follow must not follow it.
        let ringed = false;
        for (let at = wanted, depth = 0; at && depth <= FOLLOW_DEPTH; depth += 1) {
          if (at === sprite || depth === FOLLOW_DEPTH) ringed = true;
          at = at.follow ? followed(at)?.sprite ?? null : null;
        }
        if (ringed) break;
        const x = xOf(sprite);
        const y = yOf(sprite);
        const home = part ? rectOf(part) : null;
        sprite.follow = { to: wanted && !part ? wanted.name : "", part, scroll: op === "scrollWith", scrollX: finite(home?.scrollX), scrollY: finite(home?.scrollY), last: null };
        const anchor = anchorOf(sprite);
        sprite.x = x - anchor.x;
        sprite.y = y - anchor.y;
        break;
      }
      case "detach": {
        if (!sprite.follow) break;
        const x = xOf(sprite);
        const y = yOf(sprite);
        sprite.follow = null;
        place(sprite, x, y);
        break;
      }
      // One of the game's own buttons does what it always does.
      case "doNormalJob":
        if (sprite.part) parts?.press?.(sprite.part);
        break;
      default:
        break;
    }
    return undefined;
  };

  // A step that waits in the engine's own way: what the thread waits on.
  const wait = (op, args) => {
    waitCount += 1;
    const id = waitCount;
    switch (op) {
      case "glide": {
        const sprite = spriteOf(args.sprite);
        if (!sprite) return null;
        const seconds = clamp(finite(args.seconds), 0, 3600);
        if (seconds <= 0) {
          place(sprite, args.x, args.y);
          return null;
        }
        glides.push({ id, name: sprite.name, from: { x: xOf(sprite), y: yOf(sprite) }, to: { x: finite(args.x), y: finite(args.y) }, start: clock, until: clock + seconds });
        return { on: "clock", until: clock + seconds };
      }
      case "sayFor": {
        const sprite = spriteOf(args.sprite);
        if (!sprite) return null;
        sprite.say = clean(args.text, 200);
        return { on: "say", until: clock + clamp(finite(args.seconds), 0, 3600), name: sprite.name, text: sprite.say };
      }
      case "broadcastAndWait":
        queue("message_received", { message: clean(args.message, 200), token: id });
        return { on: "broadcast", token: id };
      case "playSoundUntilDone": {
        const sound = soundOf(args.sound);
        if (!sound) return null;
        onSound({ action: "play", sound, volume });
        return { on: "clock", until: clock + clamp(finite(sounds?.duration?.(sound)), 0, 600) };
      }
      case "askAndWait":
        if (asks.length >= 8) return null;
        asks.push({ id, question: clean(args.question, 200) });
        return { on: "ask", ask: id };
      default:
        return null;
    }
  };
  const waitOver = (record) => {
    switch (record.on) {
      case "clock": return clock >= record.until;
      case "say": {
        if (clock < record.until) return false;
        const sprite = sprites.get(record.name);
        if (sprite && sprite.say === record.text) sprite.say = "";
        return true;
      }
      case "broadcast": return dispatched.has(record.token) && !threads.some((thread) => thread.thread?.payload?.token === record.token);
      case "ask": return answeredAsks.has(record.ask);
      default: return true;
    }
  };

  const variablesOf = (entry) => {
    if (!vars.has(entry.key)) vars.set(entry.key, new Map(entry.program.variables.map((variable) => [variable.name, structuredClone(variable.initial)])));
    return vars.get(entry.key);
  };
  const effectsFor = (entry) => {
    const own = variablesOf(entry);
    const declared = (name) => entry.program.variables.find((variable) => variable.name === name);
    return {
      setVar: (name, value) => {
        const variable = declared(name);
        if (!variable || variable.type === "set") return;
        own.set(name, variable.type === "number" ? finite(value) : variable.type === "bool" ? toBool(value) : variable.type === "text" ? String(value ?? "").slice(0, limits.text) : value);
      },
      changeVar: (name, by) => own.set(name, finite(own.get(name)) + by),
      addToSet: (name, item) => {
        const items = Array.isArray(own.get(name)) ? [...own.get(name)] : [];
        const text = String(item ?? "").slice(0, limits.text);
        if (!text || items.includes(text) || items.length >= limits.setSize) return;
        items.push(text);
        own.set(name, items);
      },
      clearSet: (name) => own.set(name, []),
      toast: (text) => onMessage(clean(text, 600)),
      act,
      wait,
      unlock: () => {},
      setProgress: () => {},
      addProgress: () => {},
    };
  };
  const envFor = (entry, payload) => {
    const own = variablesOf(entry);
    const perRun = stepBudget(limits.steps);
    return {
      payload: payload ?? {},
      game: seen.context.game ?? {},
      player: seen.context.player ?? "",
      reader: stageReader,
      vars: { get: (name) => own.get(name) },
      progress: () => 0,
      random,
      clock,
      frame,
      waitOver,
      spend: () => {
        perRun();
        frameSpend();
      },
    };
  };

  const run = (record) => {
    const before = current;
    current = record;
    let after = null;
    const env = envFor(record.entry, record.thread.payload);
    try {
      after = paidBy(env.spend, () => runThread(record.entry.program, record.thread, env, effectsFor(record.entry)));
    } catch (error) {
      if (!(error instanceof StepBudgetError)) {
        current = before;
        throw error;
      }
      note(`${record.entry.key}: a script ran past its budget and was stopped.`);
      after = null;
    }
    record.thread = after;
    current = before;
  };

  // Who runs an entry's script for this event: the sprite whose it is, and its copies.
  const ownersFor = (entry, event) => {
    // Scripts of no sprite hear everything but a click on "this sprite".
    if (!entry.owner) return event.type === "this_sprite_clicked" ? [] : [""];
    const clones = [...sprites.values()].filter((sprite) => sprite.clone && sprite.original === entry.owner).map((sprite) => sprite.name);
    if (event.type === "clone_started") return clones.filter((name) => name === event.only);
    const all = [...(sprites.has(entry.owner) ? [entry.owner] : []), ...(event.type === "green_flag" ? [] : clones)];
    return event.only ? all.filter((name) => name === event.only) : all;
  };
  // Every script a trigger could start: [{ entry, index, script, owner }].
  const hats = (event) => {
    const out = [];
    for (const entry of entries) {
      entry.program.scripts.forEach((script, index) => {
        if (script.when.trigger !== event.type) return;
        for (const owner of ownersFor(entry, event)) out.push({ entry, index, script, owner });
      });
    }
    return out;
  };
  // A trigger heard: its scripts start, from hat `from` on. → the hat it
  // stopped at when the frame had no more room (the rest wait for the next
  // frame), or -1 when every one was heard.
  const fire = (event, from = 0) => {
    const all = hats(event);
    for (let at = from; at < all.length; at += 1) {
      const { entry, index, script, owner } = all[at];
      if (!roomToRun()) return at;
      if (script.when.filter) {
        let passes = false;
        const before = current;
        current = { entry, owner };
        const env = envFor(entry, event.payload);
        try {
          passes = paidBy(env.spend, () => truthy(script.when.filter, env));
        } catch (error) {
          if (!(error instanceof StepBudgetError)) {
            current = before;
            throw error;
          }
        }
        current = before;
        if (!passes) continue;
      }
      const same = threads.filter((record) => record.entry === entry && record.script === index && record.owner === owner);
      // A message starts its scripts again; anything else waits for the one running.
      if (event.type === "message_received") threads = threads.filter((record) => !same.includes(record));
      else if (same.length) continue;
      if (threads.length >= MAX_STAGE_THREADS) continue;
      const record = { entry, script: index, owner, thread: startThread(index, event.type, event.payload) };
      threads.push(record);
      run(record);
    }
    if (event.payload?.token) dispatched.add(event.payload.token);
    threads = threads.filter((record) => record.thread);
    return -1;
  };

  const reset = () => {
    sprites = new Map();
    order = [];
    for (const raw of originals.slice(0, MAX_STAGE_SPRITES)) {
      const sprite = freshSprite(raw);
      if (!sprites.has(sprite.name)) {
        sprites.set(sprite.name, sprite);
        order.push(sprite.name);
      }
    }
    for (const raw of partRows.slice(0, MAX_STAGE_SPRITES)) {
      const sprite = freshPart(raw);
      if (!sprites.has(sprite.name)) sprites.set(sprite.name, sprite);
    }
    texts = new Map();
    threads = [];
    vars = new Map();
    clock = 0;
    frame = 0;
    timerFrom = 0;
    queued = [];
    carried = [];
    glides = [];
    asks = [];
    typed = "";
    answeredAsks.clear();
    dispatched.clear();
    keysDown.clear();
    cloneCount = 0;
    volume = 100;
    onScreenBefore = new Map();
  };

  // The game parts watched for coming and going that are not sprites of the stage: those a script
  // names as a plain text, found once.
  const watchedParts = (() => {
    const listed = new Set(partRows.map((row) => clean(row.part, 80)));
    const found = new Set();
    let looked = 0;
    const walk = (node) => {
      if (!node || typeof node !== "object" || found.size >= WATCHED_PARTS) return;
      looked += 1;
      if (looked > 200000) return;
      if (Array.isArray(node)) {
        for (const child of node) walk(child);
        return;
      }
      if (node.op === "text" && typeof node.value === "string") {
        const part = uiPartByName(node.value);
        if (part && !listed.has(part.id)) found.add(part.id);
        return;
      }
      for (const child of Object.values(node)) walk(child);
    };
    for (const entry of entries) walk(entry.program.scripts);
    for (const entry of entries) walk(entry.program.blocks);
    return [...found];
  })();
  // What is on the screen now, by the name a script knows it by.
  const lookAround = () => {
    const now = new Map();
    for (const sprite of sprites.values()) if (onScreen(sprite)) now.set(sprite.name, true);
    for (const id of watchedParts) {
      const name = uiPart(id)?.name;
      if (name && !now.has(name) && rectOf(id)) now.set(name, true);
    }
    return now;
  };
  // Who came and who went since the last look: their triggers, queued.
  const watchComings = () => {
    const now = lookAround();
    for (const name of onScreenBefore.keys()) if (!now.has(name)) queue("sprite_gone", { sprite: name });
    for (const name of now.keys()) if (!onScreenBefore.has(name)) queue("sprite_appeared", { sprite: name });
    onScreenBefore = now;
  };

  // The triggers queued, a few rounds deep. What a full frame could not hear
  // is carried to the next (a frame's own "frame" trigger comes again anyway).
  const drain = () => {
    for (let round = 0; round < MESSAGE_ROUNDS && queued.length; round += 1) {
      const now = queued;
      queued = [];
      for (let at = 0; at < now.length; at += 1) {
        const stoppedAt = fire(now[at].event ?? now[at], now[at].from ?? 0);
        if (stoppedAt < 0) continue;
        carried = [...carried, { event: now[at].event ?? now[at], from: stoppedAt }, ...now.slice(at + 1), ...queued].slice(0, 400);
        queued = [];
        return;
      }
    }
    queued = [];
  };
  const within = (work, what) => {
    try {
      work();
    } catch (error) {
      if (!(error instanceof StepBudgetError)) throw error;
      note(what);
    }
  };
  const clipBox = (sprite) => {
    const clip = clipOf(sprite);
    if (!clip) return null;
    const round = (value) => Math.round(value * 100) / 100;
    return { x: round((clip.left + clip.right) / 2), y: round((clip.bottom + clip.top) / 2), width: round(Math.max(0, clip.right - clip.left)), height: round(Math.max(0, clip.top - clip.bottom)) };
  };
  const partsOut = () => [...sprites.values()].filter((sprite) => sprite.part).map((sprite) => ({
    part: sprite.part,
    name: sprite.name,
    x: sprite.dx,
    y: sprite.dy,
    size: sprite.size,
    direction: sprite.direction,
    shown: sprite.shown,
    ghost: sprite.ghost,
    brightness: sprite.brightness,
    picture: costumeOf(sprite)?.picture ?? "",
    ...(sprite.tint ? { tint: sprite.tint } : {}),
  }));

  return {
    get width() { return width; },
    get height() { return height; },
    // The screen changed size: where the edges are from now on.
    resize(nextWidth, nextHeight) {
      width = clamp(Math.round(finite(nextWidth, width)), 120, 10000);
      height = clamp(Math.round(finite(nextHeight, height)), 90, 10000);
    },
    // The green flag: everything as the mod made it, and its "when green flag" scripts.
    start() {
      reset();
      running = true;
      frameUsed = 0;
      toGameThisFrame = 0;
      toModsThisFrame = 0;
      readWorld();
      within(() => {
        queued = [{ type: "green_flag", payload: {}, only: "" }];
        drain();
      }, "The first frame ran past its budget.");
      // What is on the screen as the stage starts is where coming and going are counted from.
      onScreenBefore = lookAround();
    },
    stop() {
      running = false;
      threads = [];
      queued = [];
      carried = [];
      glides = [];
      asks = [];
    },
    running: () => running,
    // One frame. `input`: { seconds, keysDown: [key], pressed: [key], clicks: [{ x, y }], mouse: { x, y, down } }.
    tick(input = {}) {
      if (!running) return;
      clock += clamp(finite(input.seconds, 1 / 30), 0, 0.25);
      frame += 1;
      frameUsed = 0;
      toGameThisFrame = 0;
      toModsThisFrame = 0;
      rects = new Map();
      readWorld();
      keysDown.clear();
      for (const key of input.keysDown ?? []) keysDown.add(keyName(key));
      if (isRecord(input.mouse)) {
        mouse.x = clamp(finite(input.mouse.x), -20000, 20000);
        mouse.y = clamp(finite(input.mouse.y), -20000, 20000);
        mouse.down = input.mouse.down === true;
      }
      // Glides move a little.
      glides = glides.filter((glide) => {
        const sprite = sprites.get(glide.name);
        if (!sprite) return false;
        const share = clamp((clock - glide.start) / (glide.until - glide.start), 0, 1);
        place(sprite, glide.from.x + (glide.to.x - glide.from.x) * share, glide.from.y + (glide.to.y - glide.from.y) * share);
        return share < 1;
      });
      within(() => {
        // What the last frame had no room for comes first: it is the oldest.
        if (carried.length) {
          queued = [...carried, ...queued];
          carried = [];
          drain();
        }
        // Waiting scripts whose wait is over carry on: those a busy frame
        // left waiting first, then the rest, while the frame has room.
        const turn = [...threads.filter((record) => record.deferred), ...threads.filter((record) => !record.deferred)];
        for (const record of turn) {
          if (!record.thread?.wait || !threads.includes(record)) continue;
          if (!roomToRun()) {
            record.deferred = true;
            continue;
          }
          record.deferred = false;
          const before = current;
          current = record;
          const env = envFor(record.entry, record.thread.payload);
          let outcome = "wait";
          try {
            outcome = paidBy(env.spend, () => reviewWait(record.entry.program, record.thread, env));
          } catch (error) {
            current = before;
            if (!(error instanceof StepBudgetError)) throw error;
            note(`${record.entry.key}: a script's wait ran past its budget and the script was stopped.`);
            record.thread = null;
            continue;
          }
          current = before;
          if (outcome === "wait") continue;
          releaseWait(record.entry.program, record.thread, outcome);
          run(record);
        }
        threads = threads.filter((record) => record.thread);
        watchComings();
        for (const key of input.pressed ?? []) queue("key_pressed", { key: keyName(key) });
        for (const click of input.clicks ?? []) {
          const x = finite(click.x);
          const y = finite(click.y);
          const hit = click.part
            ? [...sprites.values()].find((sprite) => sprite.part === click.part)
            : [...order].reverse().map((name) => sprites.get(name)).find((sprite) => sprite && onScreen(sprite) && solidAt(sprite, infoOf(sprite), x, y));
          if (hit) {
            queue("sprite_clicked", { sprite: hit.name, x, y });
            queue("this_sprite_clicked", { x, y }, hit.name);
          } else if (!click.part) queue("stage_clicked", { x, y });
        }
        drain();
        if (!carried.length) {
          queue("frame", { frame, seconds: clamp(finite(input.seconds, 1 / 30), 0, 0.25) });
          drain();
          // A frame's own trigger comes again next frame: it is never carried.
          carried = carried.filter((entry) => (entry.event ?? entry).type !== "frame");
        }
      }, `Frame ${frame} ran past its budget: the rest of it was skipped.`);
      rects = null;
    },
    // The mod's game side sent the sprites a message (sendToStage).
    receive(text) {
      if (running) queue("game_message", { text: clean(text, 600) });
    },
    // Something the page heard for the sprites (an achievement unlocked): its scripts start.
    hear(type, payload) {
      if (!running) return;
      if (type === "achievement_unlocked" || type === "theme_changed") queue(type, payload ?? {});
      // Another mod of the game sent its message (sendToMods): heard in the next frame.
      if (type === "mod_message") queue(type, { from: clean(payload?.from, 80), text: clean(payload?.text, 600) });
    },
    // The question the player is asked now ({ id, question }), and their answer to it.
    asking: () => asks[0] ?? null,
    answer(text) {
      const ask = asks.shift();
      if (!ask) return;
      typed = clean(text, 200);
      answeredAsks.add(ask.id);
    },
    // Whether a sprite (of the mod's own) is under this point: the page lets the click through otherwise.
    hitAt(x, y) {
      const hit = [...order].reverse().map((name) => sprites.get(name)).find((sprite) => sprite && onScreen(sprite) && solidAt(sprite, infoOf(sprite), x, y));
      return hit ? hit.name : "";
    },
    // What the page draws: the mod's sprites bottom to top, the parts as they now stand, the texts.
    snapshot() {
      return {
        width,
        height,
        frame,
        sprites: order.map((name) => sprites.get(name)).filter(Boolean).map((sprite) => ({
          name: sprite.name,
          picture: costumeOf(sprite)?.picture ?? "",
          costume: clean(costumeOf(sprite)?.name, 60),
          // Where it is on the screen (an attached sprite: where following puts it).
          x: xOf(sprite),
          y: yOf(sprite),
          size: sprite.size,
          direction: sprite.direction,
          angle: drawnAngle(sprite),
          mirrored: mirrored(sprite),
          // An attached sprite is not drawn while what it follows is away.
          shown: sprite.follow ? onScreen(sprite) : sprite.shown,
          ghost: sprite.ghost,
          brightness: sprite.brightness,
          tint: sprite.tint,
          say: sprite.say,
          clone: sprite.clone,
          // The box an attached sprite is cut to (its middle and size, in the sprites' measure), or null.
          clip: clipBox(sprite),
        })),
        parts: partsOut(),
        texts: [...texts.values()],
      };
    },
    variables: (key) => Object.fromEntries(vars.get(key) ?? []),
    threadCount: () => threads.length,
    log: () => [...log],
  };
};

// What a picture holds, for an engine with no browser to look (tests): every
// pixel opaque, of the size given.
export const solidPictures = (sizes) => ({ info: (picture) => sizes[picture] ?? null });

// A colour as a sprite may wear it: "#RRGGBB", or "" (so nothing but a colour ever reaches the page's styles).
export function colourOf(value) {
  const text = String(value ?? "").trim();
  if (/^#[\da-f]{6}$/i.test(text)) return text.toUpperCase();
  if (/^#[\da-f]{3}$/i.test(text)) return `#${[...text.slice(1)].map((ch) => ch + ch).join("")}`.toUpperCase();
  return "";
}

// The name of a game button's first costume: the look the game gave it.
export const GAME_LOOK = "original";
// A game button's costumes as its sprite wears them: the game's own look, then the mod's pictures.
export function partCostumes(row) {
  return [{ name: GAME_LOOK, picture: "" }, ...(Array.isArray(row?.costumes) ? row.costumes : []).filter(isRecord)];
}
// The costume a sprite starts in (kept counted from 1), as a place in its list.
export function startCostume(kept, count) {
  const at = Math.floor(Number(kept)) - 1;
  return Number.isFinite(at) && at >= 0 && at < count ? at : 0;
}

// A part's default script: clicked, it does what it always does.
export const DEFAULT_PART_PROGRAM = Object.freeze({
  format: "oh-stage-program",
  version: 1,
  variables: [],
  scripts: [{ when: { trigger: "this_sprite_clicked" }, do: [{ op: "doNormalJob", sprite: { op: "text", value: MYSELF } }] }],
});
