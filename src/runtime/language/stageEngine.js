/*! Open Historia — a mod's stage, frame by frame © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Make sure that modding has a lot of freedom ... you should be able to add
// sprites ... it should even be theoretically possible to create Appel on top
// of an Open Historia game" (the owner, 2026-12-03).
//
// A mod's stage is a window of sprites, run by the mod's stage programs (kind
// "stage", language/vocabulary.js) through the same interpreter as every
// other program: the same safe language, never code. What is the stage's own:
//
//   - time: it runs frame by frame (tick), some 30 a second; "forever" and
//     "repeat until" take one round a frame, "wait 2 seconds" waits on the
//     stage's own clock;
//   - sprites: pictures (raster only: never an SVG) at x, y (0 0 the middle,
//     y up), turned to a direction (90 is right), sized in percent, shown or
//     hidden, in layers, with a costume each and a speech bubble; clones made
//     and taken away by name;
//   - senses: keys held and pressed, the mouse, clicks on sprites, whether
//     two sprites' opaque pixels touch, whether a sprite lies on a colour;
//   - messages within the stage (broadcast), and to and from the mod's game
//     side (sendToGame / "when game message"), whose programs may change the
//     world. The stage itself only reads it.
//
// Bounded: each run of a script has its budget of steps, a frame has its own,
// and sprites, clones, threads and texts are counted. A collision or a colour
// test pays for the pixels it looks at (PIXELS_PER_STEP a step), and a change
// of the sprites' order for the sprites it passes, so nothing is free work; a
// sprite is found by its name, in any case, without a look at the others. A
// script starts or carries on only while its frame has the room
// for a whole run of it (RESERVE): a busy frame leaves the rest for the next
// one, in turn, and never stops a script for another's work; so does a frame
// that has taken longer than FRAME_MS on this device (`now`, the page's
// clock: a slow phone runs fewer scripts a frame, it stops none). Pure, and loads in plain
// Node: what a picture holds is handed in (`pictures.info`), so tests run the
// stage without a browser, and the window (Game/GameUI/programs/StageView.jsx)
// draws what snapshot() says.

import { StepBudgetError, evaluate, releaseWait, reviewWait, runThread, startThread, stepBudget, truthy } from "../achievements/interpreter.js";
import { KINDS, STAGE_LIMITS } from "./vocabulary.js";

export const STAGE_WIDTH = 480;
export const STAGE_HEIGHT = 360;
export const MAX_STAGE_SPRITES = 300;
export const MAX_STAGE_THREADS = 600;
export const MAX_STAGE_TEXTS = 64;
// Statements and values in one frame, every script together: what a desktop
// runs in well under a frame's 33 ms (120,000 took 44 to 60 ms).
export const FRAME_STEPS = 60000;
// How long a frame's scripts may have run, by the page's clock, for another
// to start in it (the window runs up to three frames a screen refresh).
export const FRAME_MS = 12;
// Pixels a collision or colour test looks at for one step of its script's budget.
export const PIXELS_PER_STEP = 16;
// The lines a stage's log keeps (its latest).
export const LOG_KEPT = 50;
// Rounds of messages answered within one frame (a broadcast heard, which broadcasts...).
const MESSAGE_ROUNDS = 8;
const MAX_TO_GAME_PER_FRAME = 8;
const SAMPLES = 2500;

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

// Every stage value the reader answers (the rest are the world's).
const STAGE_VALUES = new Set(["spriteX", "spriteY", "spriteSize", "spriteDirection", "spriteCostume", "spriteShown", "spriteExists",
  "touching", "touchingColor", "distanceTo", "keyDown", "mouseX", "mouseY", "mouseDown", "timer", "backdropName"]);

// The values that read nothing outside the program: its own variables and the
// trigger's details, arithmetic, comparison, logic, lists, chance and text.
const LOCAL_VALUES = new Set(["num", "text", "bool", "field", "var", "progress", "+", "-", "*", "/", "min", "max", "abs", "roundOff",
  "=", "!=", "<", "<=", ">", ">=", "and", "or", "not", "contains", "length", "item", "setHas", "setSize", "dateAfter", "chance",
  "random", "join", "answer"]);
const STAGE_KIND_VALUES = new Set(KINDS.stage.values);
// Whether any of a stage's programs reads a value of the world (a figure, the
// map, the player's country, the date): every value the language has that is
// neither the stage's own nor the program's. A stage that reads none is never
// handed the world, whose facts cost a pass over every region to build.
export const stageReadsWorld = (stage) => {
  const worldly = (node, depth) => {
    if (depth > 64 || !node || typeof node !== "object") return false;
    if (Array.isArray(node)) return node.some((entry) => worldly(entry, depth + 1));
    if (typeof node.op === "string" && STAGE_KIND_VALUES.has(node.op) && !LOCAL_VALUES.has(node.op) && !STAGE_VALUES.has(node.op)) return true;
    return Object.values(node).some((entry) => worldly(entry, depth + 1));
  };
  return (Array.isArray(stage?.programs) ? stage.programs : []).some((entry) => worldly(entry?.program?.scripts, 0));
};

// A key as the stage names it: "space", "left", "right", "up", "down", "enter", or a letter or digit.
export const keyName = (key) => {
  const raw = String(key ?? "");
  const named = { " ": "space", spacebar: "space", arrowleft: "left", arrowright: "right", arrowup: "up", arrowdown: "down", escape: "escape", enter: "enter", return: "enter" };
  const lower = raw.toLocaleLowerCase();
  if (named[raw] || named[lower]) return named[raw] || named[lower];
  return lower.length === 1 ? lower : lower.slice(0, 20);
};

/**
 * `stage`: the mod's stage as normalizeMod reads it ({ width, height,
 * backdrops: [{ name, picture }], sprites: [{ name, costumes: [{ name,
 * picture }], x, y, size, direction, shown }] }).
 * `programs`: [{ key, program }] (checked, kind "stage").
 * `pictures.info(picture)`: { width, height, rgba? } of a costume or backdrop.
 * `reader`: the world's reads ({ has, read }), or null; `context`: { player, game }.
 * `onToGame(text)`, `onMessage(text)`: what the stage sends out.
 */
// `reader` and `context` may each be a function, asked again every frame, so
// the stage reads the world as it is now.
// `now`: the page's clock in milliseconds (the window hands in performance.now), or null for none.
export const createStageEngine = ({ stage = {}, programs = [], pictures = { info: () => null }, reader = null, context = {}, random = Math.random, now = null, onToGame = () => {}, onMessage = () => {} } = {}) => {
  const width = clamp(Math.round(finite(stage.width, STAGE_WIDTH)), 120, 1280);
  const height = clamp(Math.round(finite(stage.height, STAGE_HEIGHT)), 90, 960);
  const backdrops = (Array.isArray(stage.backdrops) ? stage.backdrops : []).filter((entry) => isRecord(entry));
  const originals = (Array.isArray(stage.sprites) ? stage.sprites : []).filter((entry) => isRecord(entry) && clean(entry.name));
  const entries = programs.filter((entry) => entry?.program && Array.isArray(entry.program.scripts));
  const limits = KINDS.stage.limits ?? STAGE_LIMITS;
  // What a frame must have left for a script to run in it: a run of it, and
  // the look at its wait or its trigger's condition before.
  const RESERVE = 2 * limits.steps;

  let sprites = new Map();
  // Each sprite's name by its name in small letters ("ball" finds "Ball").
  let byFold = new Map();
  let order = [];
  let texts = new Map();
  let backdrop = 0;
  let threads = [];
  let vars = new Map();
  let clock = 0;
  let frame = 0;
  let timerFrom = 0;
  let running = false;
  let frameUsed = 0;
  let toGameThisFrame = 0;
  const keysDown = new Set();
  const mouse = { x: 0, y: 0, down: false };
  let queued = [];
  // Triggers a busy frame left for the next one.
  let carried = [];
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
  let outside = { reader: null, context: {} };
  const readWorld = () => {
    const seen = resolve(reader, null);
    outside = { reader: seen && typeof seen.has === "function" && typeof seen.read === "function" ? seen : null, context: resolve(context, {}) };
  };

  // The frame's budget: every step of every script, and a check that it holds.
  const frameSpend = () => {
    frameUsed += 1;
    if (frameUsed > FRAME_STEPS) throw new StepBudgetError();
  };
  // When this frame's scripts began, by the page's clock (null with none).
  let frameBegan = null;
  const beginFrame = () => {
    frameUsed = 0;
    frameBegan = typeof now === "function" ? Number(now()) : null;
  };
  const inTime = () => frameBegan === null || !(Number(now()) - frameBegan > FRAME_MS);
  const roomToRun = () => FRAME_STEPS - frameUsed >= RESERVE && inTime();
  // A look at pixels, paid by the script whose read it is.
  let payer = null;
  let looks = 0;
  const look = () => {
    looks += 1;
    if (looks < PIXELS_PER_STEP) return;
    looks = 0;
    payer?.();
  };
  // Work over `count` sprites (their order changed), paid the same way.
  const labour = (count) => {
    looks += Math.max(0, count);
    while (looks >= PIXELS_PER_STEP) {
      looks -= PIXELS_PER_STEP;
      payer?.();
    }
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

  // A sprite by its name, in any case: two reads of a map, whether or not it is there.
  const spriteOf = (name) => {
    const wanted = clean(name);
    return sprites.get(wanted) ?? sprites.get(byFold.get(wanted.toLocaleLowerCase())) ?? null;
  };
  const addSprite = (sprite) => {
    sprites.set(sprite.name, sprite);
    const folded = fold(sprite.name);
    if (!byFold.has(folded)) byFold.set(folded, sprite.name);
  };
  const removeSprite = (sprite) => {
    sprites.delete(sprite.name);
    const folded = fold(sprite.name);
    if (byFold.get(folded) === sprite.name) byFold.delete(folded);
  };
  const freshSprite = (raw, layer) => ({
    name: clean(raw.name, 60),
    original: clean(raw.name, 60),
    clone: false,
    costumes: (Array.isArray(raw.costumes) ? raw.costumes : []).filter(isRecord),
    costume: 0,
    x: clamp(finite(raw.x), -10000, 10000),
    y: clamp(finite(raw.y), -10000, 10000),
    size: clamp(finite(raw.size, 100), 1, 1000),
    direction: normalDirection(raw.direction ?? 90),
    shown: raw.shown !== false,
    say: "",
    layer,
  });

  // --- geometry -------------------------------------------------------------------

  const costumeOf = (sprite) => sprite.costumes[sprite.costume] ?? null;
  const infoOf = (sprite) => {
    const costume = costumeOf(sprite);
    const info = costume ? pictures.info(costume.picture) : null;
    return info && info.width > 0 && info.height > 0 ? info : { width: 1, height: 1, rgba: null };
  };
  // The stage point's pixel in the sprite's costume, or null outside it.
  const pixelAt = (sprite, info, px, py) => {
    const scale = sprite.size / 100;
    const angle = radians(sprite.direction - 90);
    const sx = px - sprite.x;
    const sy = -(py - sprite.y);
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    const u = (sx * cos - sy * sin) / scale + info.width / 2;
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
    if (!at) return null;
    if (!info.rgba) return [255, 255, 255];
    const i = (at[1] * info.width + at[0]) * 4;
    return info.rgba[i + 3] > 16 ? [info.rgba[i], info.rgba[i + 1], info.rgba[i + 2]] : null;
  };
  const boxOf = (sprite, info = infoOf(sprite)) => {
    const scale = sprite.size / 100;
    const angle = radians(sprite.direction - 90);
    const hw = (info.width * scale) / 2;
    const hh = (info.height * scale) / 2;
    const cos = Math.abs(Math.cos(angle));
    const sin = Math.abs(Math.sin(angle));
    const rx = hw * cos + hh * sin;
    const ry = hw * sin + hh * cos;
    return { left: sprite.x - rx, right: sprite.x + rx, bottom: sprite.y - ry, top: sprite.y + ry };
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
  const backdropColorAt = (px, py) => {
    const picture = backdrops[backdrop]?.picture;
    const info = picture ? pictures.info(picture) : null;
    if (!info?.rgba) return [255, 255, 255];
    const u = Math.floor(((px + width / 2) / width) * info.width);
    const v = Math.floor(((height / 2 - py) / height) * info.height);
    if (u < 0 || v < 0 || u >= info.width || v >= info.height) return [255, 255, 255];
    const i = (v * info.width + u) * 4;
    return [info.rgba[i], info.rgba[i + 1], info.rgba[i + 2]];
  };
  const underneath = (px, py, except) => {
    for (let at = order.length - 1; at >= 0; at -= 1) {
      const sprite = sprites.get(order[at]);
      if (!sprite || sprite === except || !sprite.shown) continue;
      const color = colorAt(sprite, infoOf(sprite), px, py);
      if (color) return color;
    }
    return backdropColorAt(px, py);
  };

  const touching = (name, otherName) => {
    const sprite = spriteOf(name);
    if (!sprite || !sprite.shown) return false;
    const info = infoOf(sprite);
    const other = fold(otherName);
    if (other === "edge") {
      const box = boxOf(sprite, info);
      return box.left <= -width / 2 || box.right >= width / 2 || box.bottom <= -height / 2 || box.top >= height / 2;
    }
    if (other === "mouse") return opaqueAt(sprite, info, mouse.x, mouse.y);
    const target = spriteOf(otherName);
    if (!target || target === sprite || !target.shown) return false;
    const targetInfo = infoOf(target);
    const a = boxOf(sprite, info);
    const b = boxOf(target, targetInfo);
    const box = { left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), bottom: Math.max(a.bottom, b.bottom), top: Math.min(a.top, b.top) };
    return samplesOver(box, (x, y) => opaqueAt(sprite, info, x, y) && opaqueAt(target, targetInfo, x, y));
  };
  const touchingColor = (name, colorText) => {
    const sprite = spriteOf(name);
    const wanted = hexColor(colorText);
    if (!sprite || !sprite.shown || !wanted) return false;
    const info = infoOf(sprite);
    return samplesOver(boxOf(sprite, info), (x, y) => {
      if (!opaqueAt(sprite, info, x, y)) return false;
      const color = underneath(x, y, sprite);
      return Math.abs(color[0] - wanted[0]) <= 8 && Math.abs(color[1] - wanted[1]) <= 8 && Math.abs(color[2] - wanted[2]) <= 8;
    });
  };
  const pointOf = (name) => {
    if (fold(name) === "mouse") return { x: mouse.x, y: mouse.y };
    const sprite = spriteOf(name);
    return sprite ? { x: sprite.x, y: sprite.y } : null;
  };

  // --- reads ---------------------------------------------------------------------

  const stageReader = {
    has: (op) => STAGE_VALUES.has(op) || Boolean(outside.reader?.has(op)),
    read: (op, args) => {
      if (!STAGE_VALUES.has(op)) return outside.reader ? outside.reader.read(op, args) : null;
      const sprite = args.sprite !== undefined ? spriteOf(args.sprite) : null;
      switch (op) {
        case "spriteX": return sprite ? sprite.x : 0;
        case "spriteY": return sprite ? sprite.y : 0;
        case "spriteSize": return sprite ? sprite.size : 0;
        case "spriteDirection": return sprite ? sprite.direction : 0;
        case "spriteCostume": return sprite ? clean(costumeOf(sprite)?.name, 60) : "";
        case "spriteShown": return Boolean(sprite?.shown);
        case "spriteExists": return Boolean(sprite);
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
        case "backdropName": return clean(backdrops[backdrop]?.name, 60);
        default: return null;
      }
    },
  };

  // --- what the scripts do -------------------------------------------------------------

  const queue = (type, payload) => {
    if (queued.length < 400) queued.push({ type, payload });
  };
  const toFront = (sprite) => {
    if (order[order.length - 1] === sprite.name) return;
    labour(order.length);
    order = [...order.filter((name) => name !== sprite.name), sprite.name];
  };
  const act = (op, args) => {
    if (op === "message") {
      onMessage(clean(args.text, 600));
      return;
    }
    if (op === "broadcast") return queue("message_received", { message: clean(args.message, 200) });
    if (op === "sendToGame") {
      if (toGameThisFrame >= MAX_TO_GAME_PER_FRAME) return;
      toGameThisFrame += 1;
      onToGame(clean(args.text, 600));
      return;
    }
    if (op === "resetTimer") {
      timerFrom = clock;
      return;
    }
    if (op === "setBackdrop") {
      const at = backdrops.findIndex((entry) => fold(entry.name) === fold(args.backdrop));
      if (at >= 0) backdrop = at;
      return;
    }
    if (op === "showText") {
      const label = clean(args.label, 60);
      if (!label || (!texts.has(label) && texts.size >= MAX_STAGE_TEXTS)) return;
      texts.set(label, { label, text: clean(args.text, 200), x: clamp(finite(args.x), -width, width), y: clamp(finite(args.y), -height, height) });
      return;
    }
    if (op === "hideText") {
      texts.delete(clean(args.label, 60));
      return;
    }
    const sprite = spriteOf(args.sprite);
    if (!sprite) return;
    switch (op) {
      case "goTo":
        sprite.x = clamp(finite(args.x), -10000, 10000);
        sprite.y = clamp(finite(args.y), -10000, 10000);
        break;
      case "moveBy":
        sprite.x = clamp(sprite.x + finite(args.x), -10000, 10000);
        sprite.y = clamp(sprite.y + finite(args.y), -10000, 10000);
        break;
      case "moveSteps": {
        const steps = finite(args.steps);
        sprite.x = clamp(sprite.x + steps * Math.sin(radians(sprite.direction)), -10000, 10000);
        sprite.y = clamp(sprite.y + steps * Math.cos(radians(sprite.direction)), -10000, 10000);
        break;
      }
      case "pointIn": sprite.direction = normalDirection(args.direction); break;
      case "turn": sprite.direction = normalDirection(sprite.direction + finite(args.degrees)); break;
      case "pointTowards": {
        const target = pointOf(args.other);
        if (target && (target.x !== sprite.x || target.y !== sprite.y)) sprite.direction = normalDirection((Math.atan2(target.x - sprite.x, target.y - sprite.y) * 180) / Math.PI);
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
      case "show": sprite.shown = true; break;
      case "hide": sprite.shown = false; break;
      case "goToFront": toFront(sprite); break;
      case "say": sprite.say = clean(args.text, 200); break;
      case "cloneSprite": {
        const name = clean(args.name, 60);
        if (!name || spriteOf(name) || sprites.size >= MAX_STAGE_SPRITES) break;
        const copy = { ...sprite, name, clone: true, original: sprite.original, say: "" };
        addSprite(copy);
        // Just under the sprite it was copied from, as Scratch puts a clone.
        labour(order.length);
        const at = order.indexOf(sprite.name);
        order = [...order.slice(0, at), name, ...order.slice(at)];
        queue("clone_started", { sprite: name, original: sprite.name });
        break;
      }
      case "deleteSprite":
        if (!sprite.clone) break;
        removeSprite(sprite);
        labour(order.length);
        order = order.filter((name) => name !== sprite.name);
        break;
      default:
        break;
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
      game: outside.context.game ?? {},
      player: outside.context.player ?? "",
      reader: stageReader,
      vars: { get: (name) => own.get(name) },
      progress: () => 0,
      random,
      clock,
      frame,
      spend: () => {
        perRun();
        frameSpend();
      },
    };
  };

  const run = (record) => {
    const entry = record.entry;
    let after = null;
    const env = envFor(entry, record.thread.payload);
    try {
      after = paidBy(env.spend, () => runThread(entry.program, record.thread, env, effectsFor(entry)));
    } catch (error) {
      if (!(error instanceof StepBudgetError)) throw error;
      note(`${entry.key}: a script ran past its budget and was stopped.`);
      after = null;
    }
    record.thread = after;
  };

  const hats = (type) => {
    const out = [];
    for (const entry of entries) entry.program.scripts.forEach((script, index) => { if (script.when.trigger === type) out.push({ entry, index, script }); });
    return out;
  };
  // A trigger heard: its scripts start, from hat `from` on. → the hat it
  // stopped at when the frame had no more room (the rest wait for the next
  // frame), or -1 when every one was heard.
  const fire = (event, from = 0) => {
    const all = hats(event.type);
    for (let at = from; at < all.length; at += 1) {
      const { entry, index, script } = all[at];
      if (!roomToRun()) return at;
      if (script.when.filter) {
        let passes = false;
        const env = envFor(entry, event.payload);
        try {
          passes = paidBy(env.spend, () => truthy(script.when.filter, env));
        } catch (error) {
          if (!(error instanceof StepBudgetError)) throw error;
        }
        if (!passes) continue;
      }
      const same = threads.filter((record) => record.entry === entry && record.script === index);
      // A message starts its scripts again; a clone starts one of its own; anything else waits for the one running.
      if (event.type === "message_received") threads = threads.filter((record) => !same.includes(record));
      else if (event.type !== "clone_started" && same.length) continue;
      if (threads.length >= MAX_STAGE_THREADS) continue;
      const record = { entry, script: index, thread: startThread(index, event.type, event.payload) };
      threads.push(record);
      run(record);
    }
    threads = threads.filter((record) => record.thread);
    return -1;
  };

  const reset = () => {
    sprites = new Map();
    byFold = new Map();
    order = [];
    originals.slice(0, MAX_STAGE_SPRITES).forEach((raw, layer) => {
      const sprite = freshSprite(raw, layer);
      if (!sprites.has(sprite.name)) {
        addSprite(sprite);
        order.push(sprite.name);
      }
    });
    texts = new Map();
    backdrop = 0;
    threads = [];
    vars = new Map();
    clock = 0;
    frame = 0;
    timerFrom = 0;
    queued = [];
    carried = [];
    keysDown.clear();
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

  return {
    width,
    height,
    // The green flag: everything as the mod made it, and its "when green flag" scripts.
    start() {
      reset();
      running = true;
      beginFrame();
      toGameThisFrame = 0;
      readWorld();
      try {
        queued = [{ type: "green_flag", payload: {} }];
        drain();
      } catch (error) {
        if (!(error instanceof StepBudgetError)) throw error;
        note("The stage's first frame ran past its budget.");
      }
    },
    stop() {
      running = false;
      threads = [];
      queued = [];
      carried = [];
    },
    running: () => running,
    // One frame. `input`: { seconds, keysDown: [key], pressed: [key], clicks: [{ x, y }], mouse: { x, y, down } }.
    tick(input = {}) {
      if (!running) return;
      clock += clamp(finite(input.seconds, 1 / 30), 0, 0.25);
      frame += 1;
      beginFrame();
      toGameThisFrame = 0;
      readWorld();
      keysDown.clear();
      for (const key of input.keysDown ?? []) keysDown.add(keyName(key));
      if (isRecord(input.mouse)) {
        mouse.x = clamp(finite(input.mouse.x), -width, width);
        mouse.y = clamp(finite(input.mouse.y), -height, height);
        mouse.down = input.mouse.down === true;
      }
      try {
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
          if (!record.thread?.wait) continue;
          if (!roomToRun()) {
            record.deferred = true;
            continue;
          }
          record.deferred = false;
          const env = envFor(record.entry, record.thread.payload);
          let outcome = "wait";
          try {
            outcome = paidBy(env.spend, () => reviewWait(record.entry.program, record.thread, env));
          } catch (error) {
            if (!(error instanceof StepBudgetError)) throw error;
            note(`${record.entry.key}: a script's wait ran past its budget and the script was stopped.`);
            record.thread = null;
            continue;
          }
          if (outcome === "wait") continue;
          releaseWait(record.entry.program, record.thread, outcome);
          run(record);
        }
        threads = threads.filter((record) => record.thread);
        for (const key of input.pressed ?? []) queue("key_pressed", { key: keyName(key) });
        for (const click of input.clicks ?? []) {
          const x = finite(click.x);
          const y = finite(click.y);
          const hit = [...order].reverse().map((name) => sprites.get(name)).find((sprite) => sprite?.shown && opaqueAt(sprite, infoOf(sprite), x, y));
          queue(hit ? "sprite_clicked" : "stage_clicked", hit ? { sprite: hit.name, x, y } : { x, y });
        }
        drain();
        if (!carried.length) {
          queue("frame", { frame, seconds: clamp(finite(input.seconds, 1 / 30), 0, 0.25) });
          drain();
          // A frame's own trigger comes again next frame: it is never carried.
          carried = carried.filter((entry) => (entry.event ?? entry).type !== "frame");
        }
      } catch (error) {
        if (!(error instanceof StepBudgetError)) throw error;
        note(`Frame ${frame} ran past its budget: the rest of it was skipped.`);
      }
    },
    // The mod's game side sent the stage a message (sendToStage).
    receive(text) {
      if (running) queue("game_message", { text: clean(text, 600) });
    },
    // What the window draws, bottom to top.
    snapshot() {
      return {
        width,
        height,
        frame,
        backdrop: backdrops[backdrop] ? { name: clean(backdrops[backdrop].name, 60), picture: backdrops[backdrop].picture } : null,
        sprites: order.map((name) => sprites.get(name)).filter(Boolean).map((sprite) => ({
          name: sprite.name,
          picture: costumeOf(sprite)?.picture ?? "",
          costume: clean(costumeOf(sprite)?.name, 60),
          x: sprite.x,
          y: sprite.y,
          size: sprite.size,
          direction: sprite.direction,
          shown: sprite.shown,
          say: sprite.say,
          clone: sprite.clone,
        })),
        texts: [...texts.values()],
      };
    },
    variables: (key) => Object.fromEntries(vars.get(key) ?? []),
    threadCount: () => threads.length,
    log: () => [...log],
  };
};

// What a picture holds, for a stage that has no browser to look (tests): every
// pixel opaque, of the size given.
export const solidPictures = (sizes) => ({ info: (picture) => sizes[picture] ?? null });

export { evaluate as evaluateStageValue };
