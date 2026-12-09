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
//   - messages to the other mods of the game (sendToMods / "when mod message");
//   - the map: a sprite may be ON THE MAP (goToPlace), at a latitude, a longitude
//     and an altitude in kilometres, in place of a spot on the screen. Where
//     that is on the screen is asked of the page every frame (`map.project`),
//     so it pans, zooms and turns with the map, and touching, clicks,
//     distances and attaching go on in the screen's measure as for any
//     sprite; where the page says it is not to be seen (behind the globe) it
//     is not drawn and not hit. The engine also keeps the mod's drawings on
//     the map (lines, circles, tinted regions and countries: names and
//     numbers, which the page draws) and its strikes in flight, and asks the
//     page to move the camera. None of it changes the world.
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
// Statements and values in one frame, every script together: what a desktop
// runs in well under a frame's 33 ms (120,000 took 44 to 60 ms).
export const FRAME_STEPS = 60000;
// How long a frame's scripts may have run, by the page's clock, for another
// to start in it (the page runs up to three frames a screen refresh).
export const FRAME_MS = 12;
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
// The map: how high a sprite may be (past the Moon), the shapes and tints one mod draws, its strikes in flight.
export const MAX_ALTITUDE_KM = 400000;
export const MAX_DRAWN_SHAPES = 200;
export const MAX_PAINTED = 400;
export const MAX_STRIKES = 40;
// How long a strike's blast stays after it lands, and the longest the camera flies, in seconds.
export const STRIKE_BLAST_SECONDS = 0.7;
export const MAX_FLY_SECONDS = 5;
export const EARTH_KM = 6371;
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
// A direction in degrees as Scratch keeps one: -180 (exclusive) to 180, 90 is right; 270 is -90.
export const normalDirection = (degrees) => {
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
  "touching", "touchingColor", "distanceTo", "keyDown", "mouseX", "mouseY", "mouseDown", "timer", "screenWidth", "screenHeight", "typedAnswer", "volume", "themeColor", "themeName", "attachedTo",
  "spriteLatitude", "spriteLongitude", "spriteAltitude", "onMap", "distanceKm", "mapIsGlobe", "mapZoom", "mapLatitude", "mapLongitude", "mouseLatitude", "mouseLongitude"]);

// A latitude held to the poles, a longitude brought round to -180..180.
export const normalLatitude = (value) => clamp(finite(value), -90, 90);
export const normalLongitude = (value) => {
  if (finite(value) >= -180 && finite(value) <= 180) return finite(value);
  const lon = ((finite(value) + 180) % 360 + 360) % 360 - 180;
  return lon === -180 && finite(value) > 0 ? 180 : lon;
};
// Kilometres between two places, the short way round the Earth.
export const greatCircleKm = (a, b) => {
  const lat1 = radians(a.lat);
  const lat2 = radians(b.lat);
  const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(radians(b.lon - a.lon) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
};
// The compass bearing a great circle sets out on from `a` towards `b` (0 north, 90 east).
export const bearingTo = (a, b) => {
  const lat1 = radians(a.lat);
  const lat2 = radians(b.lat);
  const dLon = radians(b.lon - a.lon);
  return normalDirection((Math.atan2(Math.sin(dLon) * Math.cos(lat2), Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon)) * 180) / Math.PI);
};
// The place a share of the way along the great circle from `a` to `b`.
export const alongGreatCircle = (a, b, share) => {
  const lat1 = radians(a.lat);
  const lon1 = radians(a.lon);
  const lat2 = radians(b.lat);
  const lon2 = radians(b.lon);
  const angle = greatCircleKm(a, b) / EARTH_KM;
  if (angle < 1e-9) return { lat: a.lat, lon: a.lon };
  const p = Math.sin((1 - share) * angle) / Math.sin(angle);
  const q = Math.sin(share * angle) / Math.sin(angle);
  const x = p * Math.cos(lat1) * Math.cos(lon1) + q * Math.cos(lat2) * Math.cos(lon2);
  const y = p * Math.cos(lat1) * Math.sin(lon1) + q * Math.cos(lat2) * Math.sin(lon2);
  const z = p * Math.sin(lat1) + q * Math.sin(lat2);
  return { lat: (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI, lon: (Math.atan2(y, x) * 180) / Math.PI };
};
// Where a sprite starts on the map, as a mod's file gives it ({ lat, lon, altitude }), or null.
export const mapPlace = (value) => (isRecord(value) && Number.isFinite(Number(value.lat)) && Number.isFinite(Number(value.lon))
  ? { lat: normalLatitude(value.lat), lon: normalLongitude(value.lon), altitude: clamp(finite(value.altitude), 0, MAX_ALTITUDE_KM) }
  : null);

// The values that read nothing outside the program: its own variables, the
// trigger's details and a block's inputs, arithmetic, comparison, logic, lists,
// chance and text.
const LOCAL_VALUES = new Set(["num", "text", "bool", "field", "var", "param", "progress", "+", "-", "*", "/", "min", "max", "abs", "roundOff",
  "mod", "power", "sqrt", "floor", "ceiling", "sin", "cos", "tan", "ln",
  "=", "!=", "<", "<=", ">", ">=", "and", "or", "not", "contains", "length", "item", "setHas", "setSize", "dateAfter", "chance",
  "random", "join", "letterOf", "textLength", "textContains"]);
const STAGE_KIND_VALUES = new Set(KINDS.stage.values);
// Whether any of a mod's sprite scripts reads a value of the world (a figure,
// the player's country, the date): every value the language has that is
// neither the sprites' own nor the program's. Sprites that read none are never
// handed the world, whose facts cost a pass over every region to build.
export const stageReadsWorld = (stage) => {
  const worldly = (node, depth) => {
    if (depth > 64 || !node || typeof node !== "object") return false;
    if (Array.isArray(node)) return node.some((entry) => worldly(entry, depth + 1));
    if (typeof node.op === "string" && STAGE_KIND_VALUES.has(node.op) && !LOCAL_VALUES.has(node.op) && !STAGE_VALUES.has(node.op)) return true;
    return Object.values(node).some((entry) => worldly(entry, depth + 1));
  };
  const rows = [...(Array.isArray(stage?.programs) ? stage.programs : []), ...(Array.isArray(stage?.sprites) ? stage.sprites : []), ...(Array.isArray(stage?.parts) ? stage.parts : [])];
  return rows.some((entry) => worldly(entry?.program?.scripts, 0) || worldly(entry?.program?.blocks, 0));
};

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
 * `map`: the game's map, or null where there is none: { project(lat, lon, altitudeKm) =>
 * { x, y, visible } | null (in the sprites' measure), unproject(x, y) => { lat, lon } | null,
 * camera() => { lat, lon, zoom, globe }, placeOf(kind, name) => { lat, lon } | null (kind "country"
 * or "region"), flyTo(lat, lon, zoom) => the seconds it will take, lookAt(lat, lon) }.
 */
// `now`: the page's clock in milliseconds (the page hands in performance.now), or null for none.
export const createStageEngine = ({ stage = {}, programs = null, pictures = { info: () => null }, parts = null, reader = null, context = {}, sounds = null, theme = null, map = null, onSound = () => {}, random = Math.random, now = null, width: firstWidth = STAGE_WIDTH, height: firstHeight = STAGE_HEIGHT, onToGame = () => {}, onMessage = () => {}, onToMods = () => {} } = {}) => {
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
  // Each sprite's name by its name in small letters ("ball" finds "Ball").
  let byFold = new Map();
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
  // The player's gesture: whether the player clicked or pressed a key this frame. A game's own
  // button is pressed (doNormalJob) only in such a frame, as a browser lets a page do what costs the
  // player something only on their gesture, and each button at most once a frame: a script that
  // presses the time skip forever presses it never, not thousands of times.
  let gesture = false;
  let pressedThisFrame = new Set();
  let refusalNoted = false;
  // "Stop all" ran in this frame: no more of its triggers start anything.
  let halted = false;
  let current = null;
  // Where the game's parts are, asked once a frame while a frame runs.
  let rects = null;
  // What was on the screen at the last look: name -> true.
  let onScreenBefore = new Map();
  let cloneCount = 0;
  let volume = 100;
  // Every sprite's sounds by name in small letters, the first sprite's first
  // (made at the start: a copy has its original's sounds, so they never change).
  let soundsByFold = new Map();
  // A sound by its name: the script's own sprite's first, then any sprite's, without a look at the others.
  const soundOf = (name) => {
    const wanted = fold(name);
    const mine = current?.owner ? sprites.get(current.owner) : null;
    const found = (mine?.sounds ?? []).find((entry) => fold(entry.name) === wanted);
    return found ? found.sound : soundsByFold.get(wanted) ?? "";
  };
  // The map: a stamp that changes whenever the sprites' places on the screen are to be asked again,
  // the mod's drawings by name, its strikes in flight.
  let stamp = 0;
  let drawings = new Map();
  let strikes = [];
  let camera = null;
  const overNoted = new Set();
  const noteOnce = (key, line) => {
    if (overNoted.has(key)) return;
    overNoted.add(key);
    note(line);
  };
  const askMap = (work, fallback = null) => {
    if (!map) return fallback;
    try {
      return work(map) ?? fallback;
    } catch {
      return fallback;
    }
  };
  const cameraNow = () => {
    if (!camera) {
      const seenCamera = askMap((page) => page.camera?.(), null);
      camera = { lat: normalLatitude(seenCamera?.lat), lon: normalLongitude(seenCamera?.lon), zoom: clamp(finite(seenCamera?.zoom), 0, 30), globe: seenCamera?.globe === true };
    }
    return camera;
  };
  // The place under a point of the screen, or null where the map is not.
  const placeAt = (x, y) => {
    const at = askMap((page) => page.unproject?.(x, y), null);
    return at && Number.isFinite(Number(at.lat)) && Number.isFinite(Number(at.lon)) ? { lat: normalLatitude(at.lat), lon: normalLongitude(at.lon) } : null;
  };
  // Where a sprite on the map is on the screen now, and whether it is to be seen: asked once a look.
  const spotOf = (sprite) => {
    if (sprite.spotAt === stamp && sprite.spot) return sprite.spot;
    const at = askMap((page) => page.project?.(sprite.map.lat, sprite.map.lon, sprite.map.altitude), null);
    const known = at && Number.isFinite(Number(at.x)) && Number.isFinite(Number(at.y));
    // Where the page cannot say, it stays where it was last, unseen.
    sprite.spot = known
      ? { x: clamp(Number(at.x), -20000, 20000), y: clamp(Number(at.y), -20000, 20000), visible: at.visible !== false }
      : { x: sprite.spot?.x ?? 0, y: sprite.spot?.y ?? 0, visible: false };
    sprite.spotAt = stamp;
    return sprite.spot;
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
    if (fold(wanted) === MYSELF) return current?.owner ? sprites.get(current.owner) ?? null : null;
    return sprites.get(wanted) ?? sprites.get(byFold.get(wanted.toLocaleLowerCase())) ?? null;
  };
  // A game part's sprite by the part, and each sprite's copies by its name, kept as sprites come and go.
  let byPart = new Map();
  let clonesOf = new Map();
  const addSprite = (sprite) => {
    sprites.set(sprite.name, sprite);
    const folded = fold(sprite.name);
    if (!byFold.has(folded)) byFold.set(folded, sprite.name);
    if (sprite.part && !byPart.has(sprite.part)) byPart.set(sprite.part, sprite);
    if (sprite.clone) {
      if (!clonesOf.has(sprite.original)) clonesOf.set(sprite.original, new Set());
      clonesOf.get(sprite.original).add(sprite.name);
    }
  };
  const removeSprite = (sprite) => {
    sprites.delete(sprite.name);
    const folded = fold(sprite.name);
    if (byFold.get(folded) === sprite.name) byFold.delete(folded);
    if (sprite.clone) clonesOf.get(sprite.original)?.delete(sprite.name);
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
      // On the map: { lat, lon, altitude }, or null for a sprite of the screen.
      map: mapPlace(raw.map),
      spot: null,
      spotAt: -1,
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

  // A look at the sprites (a sense, a click, a hit test, a snapshot, who is on the screen): nothing
  // moves while it lasts, so where each sprite is, the box it is cut to and whether it is on the
  // screen are worked out once a look for it (a chain of attached sprites is walked once, not once
  // a pixel). Outside a look each is worked out afresh, a level of a chain once.
  let held = null;
  const steady = (work) => {
    if (held) return work();
    held = new Map();
    try {
      return work();
    } finally {
      held = null;
    }
  };
  const heldOf = (sprite) => {
    if (!held) return null;
    let row = held.get(sprite);
    if (!row) {
      row = {};
      held.set(sprite, row);
    }
    return row;
  };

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
      const listed = byPart.get(follow.part);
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
      if (!target.sprite.part || home) {
        const there = posOf(target.sprite, depth + 1);
        at = { x: there.x, y: there.y };
      }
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
  // Where a sprite is on the screen ({ x, y }): its own place, its part's, its spot on the map, or
  // (attached) what it follows plus its offset, each level of a chain asked once.
  const posOf = (sprite, depth = 0) => {
    const row = heldOf(sprite);
    if (row?.at) return row.at;
    let at;
    if (sprite.map) {
      const spot = spotOf(sprite);
      at = { x: spot.x, y: spot.y };
    } else if (sprite.part) {
      const home = homeOf(sprite);
      at = { x: (home?.x ?? 0) + sprite.dx, y: (home?.y ?? 0) + sprite.dy };
    } else if (sprite.follow) {
      const anchor = anchorOf(sprite, depth);
      at = { x: anchor.x + sprite.x, y: anchor.y + sprite.y };
    } else at = { x: sprite.x, y: sprite.y };
    if (row) row.at = at;
    return at;
  };
  const xOf = (sprite, depth = 0) => posOf(sprite, depth).x;
  const yOf = (sprite, depth = 0) => posOf(sprite, depth).y;
  const present = (sprite) => Boolean(sprite) && (!sprite.part || Boolean(homeOf(sprite)));
  // On the screen: there, shown, and (attached) what it follows on the screen too.
  const onScreen = (sprite, depth = 0) => {
    const row = sprite ? heldOf(sprite) : null;
    if (row && row.on !== undefined) return row.on;
    let on;
    if (!present(sprite) || !sprite.shown) on = false;
    // One on the map: where the map shows its place (not behind the globe).
    else if (sprite.map) on = spotOf(sprite).visible;
    else if (!sprite.follow) on = true;
    else if (depth >= FOLLOW_DEPTH) on = false;
    else {
      const target = followed(sprite);
      on = target?.sprite ? onScreen(target.sprite, depth + 1) : Boolean(target?.part) && Boolean(rectOf(target.part));
    }
    if (row) row.on = on;
    return on;
  };
  const place = (sprite, x, y) => {
    const nx = clamp(finite(x), -20000, 20000);
    const ny = clamp(finite(y), -20000, 20000);
    if (sprite.map) {
      // A sprite on the map moved in the screen's measure goes to the place under that point (the
      // ground's: its altitude stays); where the map is not, it stays.
      const at = placeAt(nx, ny);
      if (at) putOnMap(sprite, at.lat, at.lon, sprite.map.altitude);
    } else if (sprite.part) {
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
  const putOnMap = (sprite, lat, lon, altitude) => {
    sprite.map = { lat: normalLatitude(lat), lon: normalLongitude(lon), altitude: clamp(finite(altitude), 0, MAX_ALTITUDE_KM) };
    sprite.follow = null;
    sprite.spotAt = -1;
  };
  // A sprite's place on the map: its own, or (one of the screen) the place under it; null where there is none.
  const placeOfSprite = (sprite) => {
    if (!present(sprite)) return null;
    if (sprite.map) return sprite.map;
    const at = placeAt(xOf(sprite), yOf(sprite));
    return at ? { ...at, altitude: 0 } : null;
  };
  const placeNamed = (name) => {
    if (fold(name) === "mouse") return placeAt(mouse.x, mouse.y);
    return placeOfSprite(spriteOf(name));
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
  // (Paid for by who asks: solidAt, a pixel each.)
  const opaqueAt = (sprite, info, px, py) => {
    const at = pixelAt(sprite, info, px, py);
    if (!at) return false;
    if (!info.rgba) return true;
    return info.rgba[(at[1] * info.width + at[0]) * 4 + 3] > 16;
  };
  // (Paid for by who asks: underneath, a sprite each.)
  const colorAt = (sprite, info, px, py) => {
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
    const row = heldOf(sprite);
    if (row && row.clip !== undefined) return row.clip;
    const target = followed(sprite);
    let box = null;
    if (target?.sprite) {
      if (!present(target.sprite)) return null;
      const own = boxOf(target.sprite);
      const outer = clipOf(target.sprite, depth + 1);
      box = outer ? { left: Math.max(own.left, outer.left), right: Math.min(own.right, outer.right), bottom: Math.max(own.bottom, outer.bottom), top: Math.min(own.top, outer.top) } : own;
    } else if (target?.part) {
      const home = rectOf(target.part);
      box = home ? { left: home.x - home.width / 2, right: home.x + home.width / 2, bottom: home.y - home.height / 2, top: home.y + home.height / 2 } : null;
    }
    if (row) row.clip = box;
    return box;
  };
  const insideClip = (sprite, px, py) => {
    const clip = clipOf(sprite);
    return !clip || (px >= clip.left && px <= clip.right && py >= clip.bottom && py <= clip.top);
  };
  // The sprite's opaque pixel at a point of the screen, where it is drawn (not cut away). Every
  // point looked at is paid for, whether or not it lies inside the box the sprite is cut to.
  const solidAt = (sprite, info, px, py) => {
    look();
    return insideClip(sprite, px, py) && opaqueAt(sprite, info, px, py);
  };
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
  // Every sprite looked at is paid for, before anything is asked of it.
  const underneath = (px, py, except) => {
    for (let at = order.length - 1; at >= 0; at -= 1) {
      look();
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
        case "touching": return steady(() => touching(args.sprite, args.other));
        case "touchingColor": return steady(() => touchingColor(args.sprite, args.color));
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
        case "spriteLatitude": return placeOfSprite(sprite)?.lat ?? 0;
        case "spriteLongitude": return placeOfSprite(sprite)?.lon ?? 0;
        case "spriteAltitude": return sprite?.map?.altitude ?? 0;
        case "onMap": return Boolean(sprite?.map);
        case "distanceKm": {
          const a = placeNamed(args.sprite);
          const b = placeNamed(args.other);
          return a && b ? greatCircleKm(a, b) : 0;
        }
        case "mapIsGlobe": return cameraNow().globe;
        case "mapZoom": return cameraNow().zoom;
        case "mapLatitude": return cameraNow().lat;
        case "mapLongitude": return cameraNow().lon;
        case "mouseLatitude": return placeAt(mouse.x, mouse.y)?.lat ?? 0;
        case "mouseLongitude": return placeAt(mouse.x, mouse.y)?.lon ?? 0;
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
      // "<original> copy <n>": the original's name is cut before the counter
      // goes on, so the counter always survives, and a name taken (a sprite
      // the mod named so) passes to the next number, each try paid for. A
      // free name turns up within as many tries as there are sprites.
      for (let tries = 0; tries <= MAX_STAGE_SPRITES && (!name || spriteOf(name)); tries += 1) {
        cloneCount += 1;
        const counter = ` copy ${cloneCount}`;
        name = `${clean(sprite.original, 60 - counter.length)}${counter}`;
        labour(PIXELS_PER_STEP);
      }
    }
    if (!name || spriteOf(name)) return;
    addSprite({ ...sprite, name, clone: true, original: sprite.original, say: "", follow: sprite.follow ? { ...sprite.follow } : null, map: sprite.map ? { ...sprite.map } : null, spot: null, spotAt: -1 });
    // Just under the sprite it was copied from, as Scratch puts a clone.
    labour(order.length);
    const at = order.indexOf(sprite.name);
    order = [...order.slice(0, at), name, ...order.slice(at)];
    queue("clone_started", { sprite: name, original: sprite.name }, name);
  };
  // To the front or the back: nothing when it is there already, else paid for by the sprites it passes.
  const toFront = (sprite) => {
    if (order[order.length - 1] === sprite.name) return;
    labour(order.length);
    order = [...order.filter((name) => name !== sprite.name), sprite.name];
  };
  const toBack = (sprite) => {
    if (order[0] === sprite.name) return;
    labour(order.length);
    order = [sprite.name, ...order.filter((name) => name !== sprite.name)];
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
        carried = [];
        halted = true;
        return "stop";
      // The player's view of the map, put somewhere at once.
      case "lookAt":
        askMap((page) => page.lookAt?.(normalLatitude(args.lat), normalLongitude(args.lon)));
        camera = null;
        return undefined;
      // Drawings on the map, by name: the page draws what snapshot() lists.
      case "drawLine":
      case "drawCircle": {
        const name = clean(args.name, 60);
        const colour = colourOf(args.colour);
        if (!name || !colour) return undefined;
        const key = `shape:${fold(name)}`;
        if (!drawings.has(key) && [...drawings.keys()].filter((entry) => entry.startsWith("shape:")).length >= MAX_DRAWN_SHAPES) {
          noteOnce("shapes", `${current?.entry?.key ?? "A script"}: more than ${MAX_DRAWN_SHAPES} drawings on the map: the rest were not drawn.`);
          return undefined;
        }
        drawings.set(key, op === "drawLine"
          ? { name, kind: "line", from: { lat: normalLatitude(args.lat1), lon: normalLongitude(args.lon1) }, to: { lat: normalLatitude(args.lat2), lon: normalLongitude(args.lon2) }, colour, width: clamp(finite(args.width, 2), 1, 20) }
          : { name, kind: "circle", at: { lat: normalLatitude(args.lat), lon: normalLongitude(args.lon) }, km: clamp(finite(args.km), 1, 20000), colour });
        return undefined;
      }
      case "paintRegion":
      case "paintCountry": {
        const kind = op === "paintRegion" ? "region" : "country";
        const name = clean(kind === "region" ? args.region : args.country, 120);
        const colour = colourOf(args.colour);
        if (!name || !colour) return undefined;
        const key = `${kind}:${fold(name)}`;
        if (!drawings.has(key) && [...drawings.keys()].filter((entry) => !entry.startsWith("shape:")).length >= MAX_PAINTED) {
          noteOnce("painted", `${current?.entry?.key ?? "A script"}: more than ${MAX_PAINTED} regions and countries painted: the rest were not painted.`);
          return undefined;
        }
        drawings.set(key, { name, kind, colour });
        return undefined;
      }
      case "eraseDrawing": {
        const name = fold(clean(args.name, 120));
        for (const key of [`shape:${name}`, `region:${name}`, `country:${name}`]) drawings.delete(key);
        return undefined;
      }
      case "eraseAllDrawings": drawings = new Map(); return undefined;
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
      // --- on the map (one of the game's own parts never is) ---
      case "goToPlace":
        if (!sprite.part) putOnMap(sprite, args.lat, args.lon, sprite.map?.altitude ?? 0);
        break;
      case "goToCountry":
      case "goToRegion": {
        if (sprite.part) break;
        const kind = op === "goToCountry" ? "country" : "region";
        const at = askMap((page) => page.placeOf?.(kind, clean(kind === "country" ? args.country : args.region, 120)), null);
        if (at && Number.isFinite(Number(at.lat)) && Number.isFinite(Number(at.lon))) putOnMap(sprite, at.lat, at.lon, sprite.map?.altitude ?? 0);
        break;
      }
      case "setAltitude": {
        if (sprite.part) break;
        // One of the screen is put on the map where it is, if the map is under it.
        const at = sprite.map ?? placeOfSprite(sprite);
        if (at) putOnMap(sprite, at.lat, at.lon, args.km);
        break;
      }
      case "changeLongitude":
        if (sprite.map) putOnMap(sprite, sprite.map.lat, sprite.map.lon + finite(args.by), sprite.map.altitude);
        break;
      case "changeLatitude":
        if (sprite.map) putOnMap(sprite, sprite.map.lat + finite(args.by), sprite.map.lon, sprite.map.altitude);
        break;
      case "leaveMap": {
        if (!sprite.map) break;
        const spot = spotOf(sprite);
        sprite.map = null;
        sprite.x = spot.x;
        sprite.y = spot.y;
        break;
      }
      case "pointTowardsPlace": {
        const to = { lat: normalLatitude(args.lat), lon: normalLongitude(args.lon) };
        // As the screen shows the two; where it cannot (the place is off the map's face), the bearing the way sets out on.
        const target = askMap((page) => page.project?.(to.lat, to.lon, 0), null);
        const x = xOf(sprite);
        const y = yOf(sprite);
        const seenBoth = target && target.visible !== false && Number.isFinite(Number(target.x)) && Number.isFinite(Number(target.y)) && (!sprite.map || spotOf(sprite).visible);
        if (seenBoth && (Number(target.x) !== x || Number(target.y) !== y)) sprite.direction = normalDirection((Math.atan2(Number(target.x) - x, Number(target.y) - y) * 180) / Math.PI);
        else if (!seenBoth) {
          const from = placeOfSprite(sprite);
          if (from && greatCircleKm(from, to) > 0.001) sprite.direction = bearingTo(from, to);
        }
        break;
      }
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
        if (!sprite.part) toFront(sprite);
        break;
      case "goToBack":
        if (!sprite.part) toBack(sprite);
        break;
      case "changeLayer": {
        if (sprite.part || !Math.round(finite(args.by))) break;
        labour(order.length);
        const rest = order.filter((name) => name !== sprite.name);
        const to = clamp(order.indexOf(sprite.name) + Math.round(finite(args.by)), 0, rest.length);
        order = [...rest.slice(0, to), sprite.name, ...rest.slice(to)];
        break;
      }
      case "say": sprite.say = clean(args.text, 200); break;
      case "cloneSprite": cloneOf(sprite, clean(args.name, 60) || ""); break;
      case "deleteSprite":
        if (!sprite.clone) break;
        removeSprite(sprite);
        labour(order.length);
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
        // One on the map comes off it, where it appears, to follow.
        if (sprite.map) {
          const spot = spotOf(sprite);
          sprite.map = null;
          sprite.x = spot.x;
          sprite.y = spot.y;
        }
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
      // One of the game's own buttons does what it always does: only on the player's gesture, once a frame.
      case "doNormalJob":
        if (!sprite.part || pressedThisFrame.has(sprite.part)) break;
        if (!gesture) {
          if (!refusalNoted) note(`${current?.entry?.key ?? "A script"}: a game button does its job only in a frame the player clicked or pressed a key in: "${sprite.name}" was not pressed.`);
          refusalNoted = true;
          break;
        }
        pressedThisFrame.add(sprite.part);
        parts?.press?.(sprite.part);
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
      // The camera flown somewhere: the page says how long it takes.
      case "flyTo": {
        const seconds = clamp(finite(askMap((page) => page.flyTo?.(normalLatitude(args.lat), normalLongitude(args.lon), clamp(finite(args.zoom, 3), 0, 22)), 0)), 0, MAX_FLY_SECONDS);
        camera = null;
        return seconds > 0 ? { on: "clock", until: clock + seconds } : null;
      }
      // A strike in flight: the page draws it, the script goes on when it lands.
      case "strike": {
        if (strikes.filter((entry) => clock < entry.until).length >= MAX_STRIKES) {
          noteOnce("strikes", `${current?.entry?.key ?? "A script"}: more than ${MAX_STRIKES} strikes in flight: the rest were not flown.`);
          return null;
        }
        const seconds = clamp(finite(args.seconds, 2), 0.2, 20);
        strikes.push({
          id,
          from: { lat: normalLatitude(args.fromLat), lon: normalLongitude(args.fromLon) },
          to: { lat: normalLatitude(args.toLat), lon: normalLongitude(args.toLon) },
          colour: colourOf(args.colour) || "#FFFFFF",
          start: clock,
          until: clock + seconds,
        });
        return { on: "clock", until: clock + seconds };
      }
      case "askAndWait":
        if (asks.length >= 8) return null;
        asks.push({ id, question: clean(args.question, 200), owner: current?.owner ?? "" });
        return { on: "ask", ask: id };
      default:
        return null;
    }
  };
  // The questions still asked: those a script still waits on. A script
  // stopped (stop all, stop other scripts, its clone deleted, a message
  // starting it again) leaves no question open behind it.
  const closeOrphanedAsks = () => {
    if (!asks.length) return;
    const waited = new Set(threads.map((record) => (record.thread?.wait?.kind === "host" && record.thread.wait.on === "ask" ? record.thread.wait.ask : null)).filter((id) => id !== null));
    asks = asks.filter((ask) => waited.has(ask.id));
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
    const clones = [...(clonesOf.get(entry.owner) ?? [])];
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
      // "Stop all": the rest of the trigger's scripts do not start.
      if (halted) break;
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
    byFold = new Map();
    byPart = new Map();
    clonesOf = new Map();
    order = [];
    for (const raw of originals.slice(0, MAX_STAGE_SPRITES)) {
      const sprite = freshSprite(raw);
      if (!sprites.has(sprite.name)) {
        addSprite(sprite);
        order.push(sprite.name);
      }
    }
    for (const raw of partRows.slice(0, MAX_STAGE_SPRITES)) {
      const sprite = freshPart(raw);
      if (!sprites.has(sprite.name)) addSprite(sprite);
    }
    soundsByFold = new Map();
    for (const sprite of sprites.values()) {
      for (const entry of sprite.sounds ?? []) if (!soundsByFold.has(fold(entry.name))) soundsByFold.set(fold(entry.name), entry.sound);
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
    drawings = new Map();
    strikes = [];
    camera = null;
    stamp += 1;
    overNoted.clear();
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
  const lookAround = () => steady(() => {
    const there = new Map();
    for (const sprite of sprites.values()) if (onScreen(sprite)) there.set(sprite.name, true);
    for (const id of watchedParts) {
      const name = uiPart(id)?.name;
      if (name && !there.has(name) && rectOf(id)) there.set(name, true);
    }
    return there;
  });
  // Who came and who went since the last look: their triggers, queued.
  const watchComings = () => {
    const there = lookAround();
    for (const name of onScreenBefore.keys()) if (!there.has(name)) queue("sprite_gone", { sprite: name });
    for (const name of there.keys()) if (!onScreenBefore.has(name)) queue("sprite_appeared", { sprite: name });
    onScreenBefore = there;
  };

  // The triggers queued, a few rounds deep. What a full frame could not hear
  // is carried to the next (a frame's own "frame" trigger comes again anyway).
  // "Stop all" ends the round with it: nothing queued or carried is heard.
  const drain = () => {
    for (let round = 0; round < MESSAGE_ROUNDS && queued.length; round += 1) {
      const heard = queued;
      queued = [];
      for (let at = 0; at < heard.length; at += 1) {
        if (halted) {
          queued = [];
          carried = [];
          return;
        }
        const stoppedAt = fire(heard[at].event ?? heard[at], heard[at].from ?? 0);
        if (stoppedAt < 0) continue;
        carried = [...carried, { event: heard[at].event ?? heard[at], from: stoppedAt }, ...heard.slice(at + 1), ...queued].slice(0, 400);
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
      beginFrame();
      toGameThisFrame = 0;
      toModsThisFrame = 0;
      gesture = false;
      pressedThisFrame = new Set();
      refusalNoted = false;
      halted = false;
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
      // What it drew on the map goes with it.
      drawings = new Map();
      strikes = [];
    },
    running: () => running,
    // One frame. `input`: { seconds, keysDown: [key], pressed: [key], clicks: [{ x, y }], mouse: { x, y, down } }.
    tick(input = {}) {
      if (!running) return;
      clock += clamp(finite(input.seconds, 1 / 30), 0, 0.25);
      frame += 1;
      beginFrame();
      toGameThisFrame = 0;
      toModsThisFrame = 0;
      // The player clicked or pressed a key in this frame (a click on a sprite, the screen or a game button).
      gesture = (Array.isArray(input.clicks) && input.clicks.length > 0) || (Array.isArray(input.pressed) && input.pressed.length > 0);
      pressedThisFrame = new Set();
      refusalNoted = false;
      halted = false;
      rects = new Map();
      // The map may have moved: every place on it is asked again.
      stamp += 1;
      camera = null;
      strikes = strikes.filter((entry) => clock < entry.until + STRIKE_BLAST_SECONDS);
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
            ? byPart.get(click.part)
            : steady(() => [...order].reverse().map((name) => sprites.get(name)).find((sprite) => sprite && onScreen(sprite) && solidAt(sprite, infoOf(sprite), x, y)));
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
      // The player clicked the map, and no sprite: where, and whose it is by name.
      if (type === "map_clicked" && Number.isFinite(Number(payload?.lat)) && Number.isFinite(Number(payload?.lon))) {
        queue(type, { lat: normalLatitude(payload.lat), lon: normalLongitude(payload.lon), country: clean(payload.country, 120), region: clean(payload.region, 120) });
      }
      // Another mod of the game sent its message (sendToMods): heard in the next frame.
      if (type === "mod_message") queue(type, { from: clean(payload?.from, 80), text: clean(payload?.text, 600) });
    },
    // The question the player is asked now ({ id, question }), and their answer to it.
    asking: () => {
      closeOrphanedAsks();
      return asks[0] ? { id: asks[0].id, question: asks[0].question } : null;
    },
    answer(text) {
      closeOrphanedAsks();
      const ask = asks.shift();
      if (!ask) return;
      typed = clean(text, 200);
      answeredAsks.add(ask.id);
    },
    // Whether a sprite (of the mod's own) is under this point: the page lets the click through otherwise.
    hitAt(x, y) {
      stamp += 1;
      const hit = steady(() => [...order].reverse().map((name) => sprites.get(name)).find((sprite) => sprite && onScreen(sprite) && solidAt(sprite, infoOf(sprite), x, y)));
      return hit ? hit.name : "";
    },
    // What the page draws: the mod's sprites bottom to top, the parts as they now stand, the texts.
    snapshot() {
      // (The map may have moved since the frame: the places on it are asked again.)
      stamp += 1;
      return steady(() => ({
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
          shown: sprite.follow || sprite.map ? onScreen(sprite) : sprite.shown,
          // One on the map: its place there (the page may ask the map again between frames), or null.
          map: sprite.map ? { lat: sprite.map.lat, lon: sprite.map.lon, altitude: sprite.map.altitude } : null,
          // Whether the mod shows it at all (one on the map may be shown and yet behind the globe).
          wanted: sprite.shown,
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
        // What the mod drew on the map: lines, circles, tinted regions and countries (by their names).
        drawings: [...drawings.values()],
        // Its strikes: how far each has flown (0 to 1), and after landing how far its blast has spread (0 to 1).
        strikes: strikes.map((entry) => ({
          id: entry.id,
          from: entry.from,
          to: entry.to,
          colour: entry.colour,
          share: clamp((clock - entry.start) / (entry.until - entry.start), 0, 1),
          blast: clock >= entry.until ? clamp((clock - entry.until) / STRIKE_BLAST_SECONDS, 0, 1) : null,
        })),
      }));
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

// A map for an engine with none to ask: the whole world laid flat over a board of this size
// (longitude across, latitude up; never a globe, altitude shows nothing). The editor's stage runs a
// mod's sprites on it, and tests do.
export const boardMap = ({ width = STAGE_WIDTH, height = STAGE_HEIGHT, places = {} } = {}) => ({
  project: (lat, lon) => ({ x: (normalLongitude(lon) / 180) * (width / 2), y: (normalLatitude(lat) / 90) * (height / 2), visible: true }),
  unproject: (x, y) => (Math.abs(x) <= width / 2 && Math.abs(y) <= height / 2 ? { lat: (y / (height / 2)) * 90, lon: (x / (width / 2)) * 180 } : null),
  camera: () => ({ lat: 0, lon: 0, zoom: 1, globe: false }),
  placeOf: (kind, name) => places[`${kind}:${String(name ?? "").trim().toLocaleLowerCase()}`] ?? null,
  flyTo: () => 0,
  lookAt: () => {},
});
