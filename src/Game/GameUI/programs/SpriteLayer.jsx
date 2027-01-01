/*! Open Historia — the mods' sprites on the game's screen © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The page's side of language/stageEngine.js (the owner, 2026-12-04): a mod's
// sprites are drawn over the game's own screen, where the mod put them, and
// the game's own buttons a mod changed are moved, hidden, re-dressed and
// reprogrammed where they stand (runtime/ui/uiParts.js). There is no window
// of their own: a menu or a mini-game is sprites a script shows.
//
// Each mod with sprites has an engine. Some 30 times a second the engines are
// handed the keys held, the pointer and the clicks, and what they say is
// drawn: the sprites as pictures (raster only), their speech, the texts, the
// question a script asks, the sounds it plays. A click on a sprite's picture
// is the sprite's; one on a see-through part of it goes on to the game under
// it. A click on a game button a mod gave scripts goes to the mod's script,
// whose doNormalJob presses the button for real. Nothing a mod carries runs
// as code here.
//
// The sprites take no pointer of their own (pointer-events: none): whether the
// pointer is on one is asked of the engines, by its opaque pixels
// (runtime/ui/spriteHits.js). Where a sprite is see-through, everything passes
// to the game under it: a click, a drag of the map, the wheel, a scroll, hover
// and a right click. Where it is opaque, the topmost sprite there (of whichever
// mod) takes the press, and the game never hears it.
//
// A sprite attached to another (attachTo, scrollWith) comes with the box it is
// cut to (`clip`): it is drawn inside a box of that place and size that hides
// what spills out, its speech bubble too. A mod's message to the other mods
// (sendToMods) is handed to every other mod's sprites here, and to their game
// sides through programRuntime.js; nothing new goes over the network.
//
// A sprite ON THE MAP (goToPlace) is placed by the map (runtime/ui/mapBridge.js:
// where its latitude, longitude and altitude are on the screen, and whether
// the globe hides it), and is drawn in a box inside the map's own, so it lies
// over the map and under the game's panels. Between the engine's frames it is
// placed again whenever the map moves, so it does not lag a pan. A mod's
// strikes in flight are drawn there too (a head with a short trail along the
// great circle, lifted in the middle on the globe, then a ring where it
// lands), and its drawings are handed to the map (Game/Map/ModMapLayers.jsx).
// The editor's stage has no map: the world is laid flat over its board
// (stageEngine.js boardMap), so a mod's scripts run there all the same.
//
// The player's way out of the game (the game menu and the leave-the-game
// button: uiParts.js RESERVED_PART_IDS) is never changed, pressed or covered by
// a mod: those parts are drawn above this layer, and a press on a mod's sprite
// or on a part a mod moved, where one of them lies, goes to it
// (guardReservedParts). One mod moves the map's camera at most twice a second,
// never while the player has the map in hand nor for a few seconds after
// their last touch of it, and never over a move the game began (mapBridge.js).
//
// With no mod that has sprites or changes a button, this draws nothing and
// leaves the game's style alone. One thing runs in every game: on a device
// whose player has opened the mod editor's sprites board, while the page is
// idle, every few seconds, where the game's buttons stand and how they look is
// noted for that board (uiParts.js rememberLayout), and written only when it
// changed. On any other device nothing is noted.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { alongGreatCircle, createStageEngine, greatCircleKm, keyName, stageReadsWorld } from "../../../runtime/language/stageEngine.js";
import { useActiveGameMods } from "../../../runtime/mods/activeGameMods.js";
import { PROGRAM_MESSAGE_EVENT, PROGRAM_UI_EVENT, sendStageMessageToGame, sendStageMessageToMods, stagePlaceOf, stageWorldContext } from "../../../runtime/language/programRuntime.js";
import { ACHIEVEMENT_UNLOCKED_EVENT } from "../../../runtime/achievements/events.js";
import { MOD_LAYER_ATTRIBUTE, applyParts, boardWasOpened, guardReservedParts, handedOn, partRect, pressPart, rememberLayout, reservedAt, watchPartClicks, whenIdle } from "../../../runtime/ui/uiParts.js";
import { SPRITE_UI_ATTRIBUTE, holdPointerForSprites, registerSpriteHits, spriteOwnerAt } from "../../../runtime/ui/spriteHits.js";
import { wipeOldLooks } from "../../../runtime/ui/partLooks.js";
import { createMapBridge, mapSpriteHost, setModDrawings, subscribeMapClicks, subscribeMapMoves, subscribeModMap } from "../../../runtime/ui/mapBridge.js";
import { motionReduced } from "../../../runtime/motion.js";
import { subscribeUiTheme, uiThemeForMods } from "../../../runtime/uiTheme.js";
import { ModQuestion } from "./ModQuestion.jsx";

const STEP = 1 / 30;
const MOST_DECODED_PIXELS = 4_000_000;
// How often the sprites read the world afresh.
const WORLD_READ_MS = 500;
const LAYER_Z = 66;

// Every picture, decoded once: picture -> { width, height, rgba }.
export const decodePictures = async (pictures) => {
  const out = new Map();
  await Promise.all([...new Set(pictures.filter(Boolean))].map((picture) => new Promise((resolve) => {
    const image = new globalThis.Image();
    image.onload = () => {
      const width = image.naturalWidth || 1;
      const height = image.naturalHeight || 1;
      let rgba = null;
      if (width * height <= MOST_DECODED_PIXELS) {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d", { willReadFrequently: true });
          context.drawImage(image, 0, 0);
          rgba = context.getImageData(0, 0, width, height).data;
        } catch {
          rgba = null;
        }
      }
      out.set(picture, { width, height, rgba });
      resolve();
    };
    image.onerror = () => resolve();
    image.src = picture;
  })));
  return out;
};

export const picturesOfStage = (stage) => [...(stage?.sprites ?? []), ...(stage?.parts ?? [])].flatMap((sprite) => (sprite.costumes ?? []).map((costume) => costume.picture));

// The sounds of a stage, ready to play: play(sound, volume), stop(), volume(v), duration(sound).
export const createSoundBox = (stage) => {
  const durations = new Map();
  const playing = new Set();
  let loudness = 1;
  for (const sound of [...(stage?.sprites ?? []), ...(stage?.parts ?? [])].flatMap((sprite) => (sprite.sounds ?? []).map((entry) => entry.sound))) {
    if (durations.has(sound) || typeof Audio === "undefined") continue;
    durations.set(sound, 0);
    const probe = new Audio();
    probe.preload = "metadata";
    probe.onloadedmetadata = () => durations.set(sound, Number.isFinite(probe.duration) ? probe.duration : 0);
    probe.src = sound;
  }
  return {
    duration: (sound) => durations.get(sound) ?? 0,
    play(sound, volume) {
      if (typeof Audio === "undefined" || playing.size >= 16) return;
      loudness = Math.max(0, Math.min(1, volume / 100));
      const audio = new Audio(sound);
      audio.volume = loudness;
      playing.add(audio);
      audio.onended = () => playing.delete(audio);
      void audio.play().catch(() => playing.delete(audio));
    },
    volume(volume) {
      loudness = Math.max(0, Math.min(1, volume / 100));
      for (const audio of playing) audio.volume = loudness;
    },
    stop() {
      for (const audio of playing) audio.pause();
      playing.clear();
    },
  };
};

const typing = (target) => Boolean(target?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true'], .cm-editor"));

// One sprite as the page draws it.
// A tinted sprite is its picture multiplied by the colour, cut to the picture's own outline
// (white becomes the colour, shades keep their shading, what was see-through stays so).
// `shift`: the corner of the box it is drawn in (a sprite cut to a box is drawn inside that box).
const SpriteImage = ({ sprite, width, height, layer, info = null, shift = NO_SHIFT }) => (sprite.tint && info ? (
  <div
    data-oh-sprite={sprite.name}
    style={{
      backgroundBlendMode: "multiply",
      backgroundColor: sprite.tint,
      backgroundImage: `url("${sprite.picture}")`,
      backgroundSize: "100% 100%",
      filter: sprite.brightness ? `brightness(${Math.max(0, 100 + sprite.brightness)}%)` : undefined,
      height: info.height,
      left: width / 2 + sprite.x - shift.left,
      maskImage: `url("${sprite.picture}")`,
      maskSize: "100% 100%",
      opacity: (100 - sprite.ghost) / 100,
      pointerEvents: "none",
      position: "absolute",
      top: height / 2 - sprite.y - shift.top,
      transform: `translate(-50%, -50%) rotate(${sprite.angle}deg) scale(${(sprite.mirrored ? -1 : 1) * (sprite.size / 100)}, ${sprite.size / 100})`,
      userSelect: "none",
      WebkitMaskImage: `url("${sprite.picture}")`,
      WebkitMaskSize: "100% 100%",
      width: info.width,
      zIndex: layer,
    }}
  />
) : (
  <img
    alt=""
    data-oh-sprite={sprite.name}
    draggable={false}
    src={sprite.picture}
    style={{
      filter: sprite.brightness ? `brightness(${Math.max(0, 100 + sprite.brightness)}%)` : undefined,
      left: width / 2 + sprite.x - shift.left,
      opacity: (100 - sprite.ghost) / 100,
      pointerEvents: "none",
      position: "absolute",
      top: height / 2 - sprite.y - shift.top,
      transform: `translate(-50%, -50%) rotate(${sprite.angle}deg) scale(${(sprite.mirrored ? -1 : 1) * (sprite.size / 100)}, ${sprite.size / 100})`,
      userSelect: "none",
      zIndex: layer,
    }}
  />
));

const NO_SHIFT = Object.freeze({ left: 0, top: 0 });
// The box an attached sprite is cut to, on the page: { left, top, width, height } in pixels of the
// sprites' own box. (The engine gives its middle and size, y up.)
export const clipFrame = (clip, width, height) => ({
  left: width / 2 + clip.x - clip.width / 2,
  top: height / 2 - clip.y - clip.height / 2,
  width: Math.max(0, clip.width),
  height: Math.max(0, clip.height),
});
// What is drawn of a sprite cut to a box: only what lies inside the box.
const Clipped = ({ clip, width, height, layer, children }) => {
  if (!clip) return children(NO_SHIFT);
  const frame = clipFrame(clip, width, height);
  return (
    <div style={{ height: frame.height, left: frame.left, overflow: "hidden", pointerEvents: "none", position: "absolute", top: frame.top, width: frame.width, zIndex: layer }}>
      {children(frame)}
    </div>
  );
};

// A strike in flight: its head and the trail behind it, then the ring where it landed. `project`
// places a latitude, a longitude and an altitude on the screen; `globe`: the flight is lifted off the ground.
const TRAIL = 9;
export const strikeMarks = (strike, project, globe) => {
  const marks = [];
  const km = greatCircleKm(strike.from, strike.to);
  // How high the middle of the flight is, on a globe: a sixth of the way's length, 1500 km at most.
  const peak = globe ? Math.min(1500, km / 6) : 0;
  if (strike.blast === null) {
    for (let at = 0; at <= TRAIL; at += 1) {
      const share = strike.share - at * 0.014;
      if (share < 0) break;
      const place = alongGreatCircle(strike.from, strike.to, share);
      const spot = project(place.lat, place.lon, Math.sin(Math.PI * share) * peak);
      if (spot && spot.visible !== false) marks.push({ key: `${strike.id}-${at}`, x: spot.x, y: spot.y, size: at === 0 ? 9 : Math.max(2, 6 - at * 0.5), opacity: at === 0 ? 1 : 0.7 * (1 - at / (TRAIL + 1)), ring: false });
    }
  } else {
    const spot = project(strike.to.lat, strike.to.lon, 0);
    if (spot && spot.visible !== false) marks.push({ key: `${strike.id}-blast`, x: spot.x, y: spot.y, size: 12 + 52 * strike.blast, opacity: 1 - strike.blast, ring: true });
  }
  return marks.map((mark) => ({ ...mark, colour: strike.colour }));
};
const StrikeMark = ({ mark, width, height, shift }) => (
  <div
    data-oh-strike=""
    style={{
      background: mark.ring ? "transparent" : mark.colour,
      border: mark.ring ? `2px solid ${mark.colour}` : "none",
      borderRadius: "999px",
      boxShadow: mark.ring ? "none" : "0 0 0 1px rgba(0,0,0,0.55)",
      boxSizing: "border-box",
      height: mark.size,
      left: width / 2 + mark.x - shift.left,
      opacity: mark.opacity,
      pointerEvents: "none",
      position: "absolute",
      top: height / 2 - mark.y - shift.top,
      transform: "translate(-50%, -50%)",
      width: mark.size,
      zIndex: 8999,
    }}
  />
);

const bubble = { background: "#ffffff", border: "1.5px solid #5a5a62", borderRadius: "9px", color: "#111114", fontSize: "0.8rem", fontWeight: 600, maxWidth: "14rem", padding: "0.3rem 0.55rem", pointerEvents: "none", position: "absolute", transform: "translate(-50%, -100%)", zIndex: 9000 };

/**
 * The sprites of one mod, run and drawn. Props: mod (read by normalizeMod);
 * `screen` { width, height } (the box they live in: the window in a game, the
 * board in the editor); `parts` (the game's buttons: { rect, press }, or null);
 * `live` (reads the world, sends to the game: a game is open); `onLog(lines)`;
 * `onToGame(text)`, `onMessage(text)`; `keysFrom` ("window" or "self");
 * `map` (the map the sprites may stand on: stageEngine.js `map`, or null);
 * `mapHost()` (the box of the page the sprites on the map are drawn in, or
 * null to draw them with the rest); `onDrawings(modId, drawings)`.
 */
export const ModSprites = ({ mod, layerOrder = 0, screen, parts = null, live = true, onToGame = null, onMessage = null, onToMods = null, onParts = null, onLog = null, keysFrom = "window", inbox = null, clickSink = null, map = null, mapHost = null, onDrawings = null }) => {
  const stage = mod?.stage ?? null;
  const [decoded, setDecoded] = useState(null);
  const [shot, setShot] = useState(null);
  const [asking, setAsking] = useState(null);
  const engineRef = useRef(null);
  const boxRef = useRef(null);
  const input = useRef({ keysDown: new Set(), pressed: [], clicks: [], mouse: { x: 0, y: 0, down: false } });
  const pictures = useMemo(() => picturesOfStage(stage), [stage]);
  const callbacks = useRef({});
  callbacks.current = { onToGame, onMessage, onToMods, onParts, onLog, parts, map, onDrawings };
  // The map came or went: the box its sprites are drawn in is asked for again.
  const [, setMapSeen] = useState(0);
  useEffect(() => (mapHost ? subscribeModMap(() => setMapSeen((count) => count + 1)) : undefined), [mapHost]);
  const mapMoved = useRef(false);
  // Clicks from outside (on one of the game's buttons) are handed in here.
  useEffect(() => {
    if (!clickSink) return undefined;
    clickSink.current = (click) => input.current.clicks.push(click);
    return () => {
      clickSink.current = null;
    };
  }, [clickSink]);

  useEffect(() => {
    let alive = true;
    setDecoded(null);
    void decodePictures(pictures).then((map) => alive && setDecoded(map));
    return () => {
      alive = false;
    };
  }, [pictures]);

  // The engine, from the green flag on.
  useEffect(() => {
    if (!stage || !decoded) return undefined;
    const sounds = createSoundBox(stage);
    // The world as it is now, asked again every WORLD_READ_MS; never by sprites
    // whose scripts read nothing of it (its facts are a pass over every region).
    const readsWorld = stageReadsWorld(stage);
    let seen = null;
    let seenAt = 0;
    const world = () => {
      if (!live || !readsWorld) return null;
      const now = Date.now();
      if (!seen || now - seenAt >= WORLD_READ_MS) {
        seen = stageWorldContext(mod.id);
        seenAt = now;
      }
      return seen;
    };
    const engine = createStageEngine({
      stage,
      width: screen.width,
      height: screen.height,
      pictures: { info: (picture) => decoded.get(picture) ?? null },
      parts: { rect: (id) => callbacks.current.parts?.rect(id) ?? null, press: (id) => callbacks.current.parts?.press(id) },
      reader: () => world()?.reader ?? null,
      context: () => ({ player: world()?.player ?? "", game: world()?.game ?? {} }),
      sounds,
      theme: () => uiThemeForMods(),
      // The page's clock: a frame that has taken long lets the rest wait for the next.
      now: () => performance.now(),
      map: {
        project: (lat, lon, altitude) => callbacks.current.map?.project(lat, lon, altitude) ?? null,
        unproject: (x, y) => callbacks.current.map?.unproject(x, y) ?? null,
        camera: () => callbacks.current.map?.camera() ?? null,
        placeOf: (kind, name) => callbacks.current.map?.placeOf(kind, name) ?? null,
        // (Who asks: one mod's moves of the camera are spaced, whatever the others do.)
        flyTo: (lat, lon, zoom) => callbacks.current.map?.flyTo(lat, lon, zoom, mod.id) ?? 0,
        lookAt: (lat, lon) => callbacks.current.map?.lookAt(lat, lon, mod.id),
      },
      onSound: (event) => (event.action === "play" ? sounds.play(event.sound, event.volume) : event.action === "stop" ? sounds.stop() : sounds.volume(event.volume)),
      onToGame: (text) => (callbacks.current.onToGame ? callbacks.current.onToGame(text) : live && sendStageMessageToGame(mod.id, text)),
      onToMods: (text) => callbacks.current.onToMods?.(text),
      onMessage: (text) => (callbacks.current.onMessage ? callbacks.current.onMessage(text) : window.dispatchEvent(new CustomEvent(PROGRAM_MESSAGE_EVENT, { detail: { kind: "toast", title: "", text, source: { kind: "mod", name: mod.name } } }))),
    });
    engineRef.current = engine;
    engine.start();
    let frame = 0;
    let last = performance.now();
    let owed = 0;
    let before = "";
    let drawn = "[]";
    let logged = 0;
    const loop = (now) => {
      owed = Math.min(owed + (now - last) / 1000, STEP * 3);
      last = now;
      let ticked = false;
      while (owed >= STEP) {
        owed -= STEP;
        ticked = true;
        const held = input.current;
        engine.tick({ seconds: STEP, keysDown: [...held.keysDown], pressed: held.pressed.splice(0), clicks: held.clicks.splice(0), mouse: held.mouse });
      }
      // (The map moved between two frames: what stands on it is placed again, so it does not lag a pan.)
      if (ticked || mapMoved.current) {
        mapMoved.current = false;
        const next = engine.snapshot();
        const text = JSON.stringify([next.sprites, next.texts, next.parts, next.strikes]);
        if (text !== before) {
          before = text;
          setShot(next);
          if (ticked) callbacks.current.onParts?.(mod.id, next.parts);
        }
        const drawings = JSON.stringify(next.drawings);
        if (drawings !== drawn) {
          drawn = drawings;
          callbacks.current.onDrawings?.(mod.id, next.drawings);
        }
      }
      if (ticked) {
        const ask = engine.asking();
        setAsking((current) => (current?.id === ask?.id ? current : ask));
        const lines = engine.log();
        if (lines.length !== logged) {
          logged = lines.length;
          callbacks.current.onLog?.(lines);
        }
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    // From the mod's own game side (a text alone), or from another mod (with its name).
    const stopInbox = inbox?.subscribe?.((text, from) => (from === undefined ? engine.receive(text) : engine.hear("mod_message", { from, text })));
    const onUnlocked = (event) => live && event.detail?.id && engine.hear("achievement_unlocked", { achievement: String(event.detail.id), global: event.detail.scenario !== true });
    window.addEventListener(ACHIEVEMENT_UNLOCKED_EVENT, onUnlocked);
    // The player put on another theme: sprites that dress to it hear so.
    const stopTheme = subscribeUiTheme(() => engine.hear("theme_changed", {}));
    // The map moved, or was clicked (the game's own answer to the click goes on beside this).
    const stopMoves = live ? subscribeMapMoves(() => { mapMoved.current = true; }) : null;
    const stopClicks = live ? subscribeMapClicks((click) => engine.hear("map_clicked", click)) : null;
    return () => {
      stopTheme();
      stopMoves?.();
      stopClicks?.();
      callbacks.current.onDrawings?.(mod.id, []);
      cancelAnimationFrame(frame);
      window.removeEventListener(ACHIEVEMENT_UNLOCKED_EVENT, onUnlocked);
      stopInbox?.();
      engine.stop();
      sounds.stop();
      engineRef.current = null;
      callbacks.current.onParts?.(mod.id, []);
    };
    // The screen's size is followed below, without starting over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, decoded, live, mod?.id]);

  useEffect(() => {
    engineRef.current?.resize(screen.width, screen.height);
  }, [screen.width, screen.height]);

  // In a game: whether a point of the page is on one of these sprites' opaque pixels.
  useEffect(() => {
    if (!stage || !live || keysFrom !== "window") return undefined;
    return registerSpriteHits(mod.id, layerOrder, (clientX, clientY) => {
      const engine = engineRef.current;
      const box = boxRef.current?.getBoundingClientRect();
      if (!engine || !box || !box.width) return false;
      const scale = screen.width / box.width;
      return Boolean(engine.hitAt((clientX - box.left) * scale - screen.width / 2, screen.height / 2 - (clientY - box.top) * scale));
    });
  }, [stage, live, keysFrom, mod?.id, layerOrder, screen.width, screen.height]);

  // The keys, the pointer and the clicks.
  useEffect(() => {
    if (!stage) return undefined;
    const target = keysFrom === "window" ? window : boxRef.current;
    if (!target) return undefined;
    const point = (event) => {
      const box = keysFrom === "window" ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight } : boxRef.current.getBoundingClientRect();
      const scale = screen.width / box.width;
      return { x: (event.clientX - box.left) * scale - screen.width / 2, y: screen.height / 2 - (event.clientY - box.top) * scale };
    };
    const onKey = (down) => (event) => {
      if (typing(event.target)) return;
      const key = keyName(event.key);
      if (down) {
        if (!event.repeat) input.current.pressed.push(key);
        input.current.keysDown.add(key);
      } else input.current.keysDown.delete(key);
    };
    const keyDown = onKey(true);
    const keyUp = onKey(false);
    const move = (event) => { input.current.mouse = { ...point(event), down: input.current.mouse.down }; };
    const down = (event) => {
      // A click the page handed on (to what lies under a see-through sprite) was counted when it was made.
      if (handedOn(event)) return;
      // A press in a script's question box is the box's.
      if (event.target?.closest?.(`[${SPRITE_UI_ATTRIBUTE}]`)) return;
      const at = point(event);
      input.current.mouse = { ...at, down: true };
      // A press where the player's way out of the game lies is the game's, never a sprite's.
      if (live && reservedAt(event.clientX, event.clientY)) return;
      // In a game, the topmost opaque sprite at the point, of whichever mod, takes the press: when it
      // is another mod's, this mod's sprites do not hear it.
      const owner = live && keysFrom === "window" ? spriteOwnerAt(event.clientX, event.clientY) : "";
      if (owner) {
        if (owner === mod.id) input.current.clicks.push(at);
        return;
      }
      // A click on one of the game's buttons a mod gave scripts comes through watchPartClicks instead (on the
      // editor's stage, through the board's stand-in for the button: StageEditor.jsx Board).
      if (!event.target?.closest?.("[data-oh-part], [data-oh-board-part]")) input.current.clicks.push(at);
    };
    const blur = () => input.current.keysDown.clear();
    target.addEventListener("keydown", keyDown);
    target.addEventListener("keyup", keyUp);
    // The pointer is followed over the whole box the sprites live in (their own layer takes no
    // pointer), in the capture phase: a move over a sprite is kept from the game, not from them.
    const area = keysFrom === "window" ? window : boxRef.current.parentElement ?? target;
    area.addEventListener("pointermove", move, true);
    area.addEventListener("pointerdown", down, true);
    // Let go anywhere (off the box, or taken by something else): the mouse is up.
    const letGo = (event) => {
      input.current.mouse = { ...(event.clientX === undefined ? input.current.mouse : point(event)), down: false };
    };
    window.addEventListener("pointerup", letGo, true);
    window.addEventListener("pointercancel", letGo, true);
    window.addEventListener("blur", blur);
    return () => {
      target.removeEventListener("keydown", keyDown);
      target.removeEventListener("keyup", keyUp);
      area.removeEventListener("pointermove", move, true);
      area.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", letGo, true);
      window.removeEventListener("pointercancel", letGo, true);
      window.removeEventListener("blur", blur);
    };
  }, [stage, keysFrom, screen.width, screen.height, live, mod?.id]);

  if (!stage) return null;
  const sprites = shot?.sprites ?? [];
  // Those on the map are drawn in the map's own box (in a game), with the strikes.
  const host = mapHost?.() ?? null;
  const hostBox = host?.getBoundingClientRect() ?? null;
  const hostShift = hostBox ? { left: hostBox.left, top: hostBox.top } : NO_SHIFT;
  const onTheMap = (sprite) => Boolean(host && sprite.map);
  const strikes = shot?.strikes ?? [];
  const globe = strikes.length ? map?.camera()?.globe === true : false;
  const marks = strikes.flatMap((strike) => strikeMarks(strike, (lat, lon, altitude) => map?.project(lat, lon, altitude) ?? null, globe));
  const sayOf = (sprite, shift) => {
    const info = decoded?.get(sprite.picture);
    return <div data-no-translate="" style={{ ...bubble, left: screen.width / 2 + sprite.x - shift.left, top: screen.height / 2 - sprite.y - ((info?.height ?? 0) * sprite.size) / 200 - 6 - shift.top }}>{sprite.say}</div>;
  };
  const mapLayer = (
    <>
      {sprites.map((sprite, layer) => (onTheMap(sprite) && sprite.shown && sprite.picture ? <SpriteImage height={screen.height} info={decoded?.get(sprite.picture)} key={sprite.name} layer={layer + 1} shift={hostShift} sprite={sprite} width={screen.width} /> : null))}
      {sprites.filter((sprite) => onTheMap(sprite) && sprite.shown && sprite.say).map((sprite) => <React.Fragment key={`say-${sprite.name}`}>{sayOf(sprite, hostShift)}</React.Fragment>)}
      {marks.map((mark) => <StrikeMark height={screen.height} key={mark.key} mark={mark} shift={hostShift} width={screen.width} />)}
    </>
  );
  return (
    <div {...{ [MOD_LAYER_ATTRIBUTE]: "" }} ref={boxRef} style={{ inset: 0, outline: "none", overflow: "hidden", pointerEvents: "none", position: "absolute" }} tabIndex={keysFrom === "self" ? 0 : undefined}>
      {host ? createPortal(mapLayer, host) : marks.map((mark) => <StrikeMark height={screen.height} key={mark.key} mark={mark} shift={NO_SHIFT} width={screen.width} />)}
      {sprites.map((sprite, layer) => (!onTheMap(sprite) && sprite.shown && sprite.picture ? (
        <Clipped clip={sprite.clip} height={screen.height} key={sprite.name} layer={layer + 1} width={screen.width}>
          {(shift) => <SpriteImage height={screen.height} info={decoded?.get(sprite.picture)} layer={layer + 1} shift={shift} sprite={sprite} width={screen.width} />}
        </Clipped>
      ) : null))}
      {sprites.filter((sprite) => !onTheMap(sprite) && sprite.shown && sprite.say).map((sprite) => {
        const info = decoded?.get(sprite.picture);
        return (
          <Clipped clip={sprite.clip} height={screen.height} key={`say-${sprite.name}`} layer={bubble.zIndex} width={screen.width}>
            {(shift) => <div data-no-translate="" style={{ ...bubble, left: screen.width / 2 + sprite.x - shift.left, top: screen.height / 2 - sprite.y - ((info?.height ?? 0) * sprite.size) / 200 - 6 - shift.top }}>{sprite.say}</div>}
          </Clipped>
        );
      })}
      {(shot?.texts ?? []).map((entry) => (
        <div data-no-translate="" key={`text-${entry.label}`} style={{ color: "#ffffff", fontSize: "1rem", fontWeight: 750, left: screen.width / 2 + entry.x, pointerEvents: "none", position: "absolute", textShadow: "0 0 3px rgba(0,0,0,0.9), 0 1px 2px rgba(0,0,0,0.9)", top: screen.height / 2 - entry.y, transform: "translate(-50%, -50%)", whiteSpace: "nowrap", zIndex: 9001 }}>{entry.text}</div>
      ))}
      {asking ? (
        <ModQuestion
          key={asking.id}
          id={`oh-sprite-ask-${mod.id}`}
          modName={mod.name}
          onAnswer={(text) => {
            engineRef.current?.answer(text);
            setAsking(null);
          }}
          question={asking.question}
        />
      ) : null}
    </div>
  );
};

// In a game: every mod's sprites over the screen, and the game's buttons as the mods changed them.
const SpriteLayer = ({ hidden = false }) => {
  const mods = useActiveGameMods();
  const withSprites = useMemo(() => mods.filter((mod) => mod.stage && (mod.stage.sprites?.length || mod.stage.parts?.length || mod.stage.programs?.length)), [mods]);
  const [screen, setScreen] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const changed = useRef(new Map());
  useEffect(() => {
    if (hidden) for (const mod of withSprites) setModDrawings(mod.id, []);
  }, [hidden, withSprites]);
  const inboxes = useRef(new Map());
  const engines = useRef(new Map());

  useEffect(() => {
    const resize = () => setScreen({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", resize);
    // Looks noted before typed words were left out go, unread.
    wipeOldLooks();
    // The editor's board learns where this player's game puts its buttons: only on a device whose
    // player has opened that board, and only while the page is idle.
    let callOff = null;
    const noting = setInterval(() => {
      if (callOff || !boardWasOpened()) return;
      callOff = whenIdle(() => {
        callOff = null;
        rememberLayout();
      });
    }, 4000);
    return () => {
      window.removeEventListener("resize", resize);
      clearInterval(noting);
      callOff?.();
    };
  }, []);

  // What the mods' game sides tell their sprites.
  useEffect(() => {
    const onUi = (event) => {
      if (event.detail?.action === "sendToStage") inboxes.current.get(event.detail.modId)?.forEach((listener) => listener(event.detail.text));
      // A mod's game side told the other mods something: every other mod's sprites hear it.
      if (event.detail?.action === "modMessage") {
        for (const [modId, listeners] of inboxes.current) if (modId !== event.detail.modId) listeners.forEach((listener) => listener(event.detail.text, String(event.detail.from ?? "")));
      }
    };
    window.addEventListener(PROGRAM_UI_EVENT, onUi);
    return () => window.removeEventListener(PROGRAM_UI_EVENT, onUi);
  }, []);

  // Clicks on the game's buttons the mods gave scripts.
  const scripted = useMemo(() => withSprites.flatMap((mod) => (mod.stage.parts ?? []).filter((part) => part.program).map((part) => ({ modId: mod.id, part: part.part }))), [withSprites]);
  useEffect(() => {
    if (hidden || !scripted.length) return undefined;
    return watchPartClicks(scripted.map((entry) => entry.part), (id, at) => {
      for (const entry of scripted) if (entry.part === id) engines.current.get(entry.modId)?.({ part: id, ...at });
    });
  }, [scripted, hidden]);

  useEffect(() => () => applyParts([]), []);
  // The player's way out is never covered by what a mod put on the page.
  useEffect(() => (hidden || !withSprites.length ? undefined : guardReservedParts()), [hidden, withSprites]);
  // The pointer is the sprites' only where one is opaque (spriteHits.js).
  useEffect(() => (hidden || !withSprites.length ? undefined : holdPointerForSprites(window)), [hidden, withSprites]);
  useEffect(() => {
    if (!withSprites.length) applyParts([]);
  }, [withSprites]);

  if (hidden || !withSprites.length) return null;
  const onParts = (modId, parts) => {
    changed.current.set(modId, parts);
    // Later mods in the order have the last word on a button two of them change.
    const merged = new Map();
    for (const mod of withSprites) for (const part of changed.current.get(mod.id) ?? []) merged.set(part.part, part);
    applyParts([...merged.values()]);
  };
  // A mod's sprites told the other mods something: their sprites hear it here, their game sides through the runtime.
  const onToMods = (mod, text) => {
    for (const [modId, listeners] of inboxes.current) if (modId !== mod.id) listeners.forEach((listener) => listener(text, String(mod.name ?? "")));
    sendStageMessageToMods(mod.id, text);
  };
  return (
    <div style={{ inset: 0, pointerEvents: "none", position: "fixed", zIndex: LAYER_Z }}>
      {withSprites.map((mod, order) => (
        <GameModSprites engines={engines} inboxes={inboxes} key={mod.id} layerOrder={order} mod={mod} onParts={onParts} onToMods={onToMods} screen={screen} />
      ))}
    </div>
  );
};

const PAGE_PARTS = { rect: partRect, press: pressPart };
// The game's map, as every mod's sprites are told of it.
const GAME_MAP = createMapBridge({ placeOf: stagePlaceOf, reduceMotion: () => motionReduced("camera") });
// One mod's sprites in the game: its inbox from its game side, its clicks on the game's buttons, achievements heard.
const GameModSprites = ({ mod, layerOrder, screen, onParts, onToMods, inboxes, engines }) => {
  const sink = useRef(null);
  const inbox = useMemo(() => {
    const listeners = new Set();
    return { listeners, subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)) };
  }, []);
  useEffect(() => {
    const boxes = inboxes.current;
    const all = engines.current;
    boxes.set(mod.id, inbox.listeners);
    all.set(mod.id, (click) => sink.current?.(click));
    return () => {
      boxes.delete(mod.id);
      all.delete(mod.id);
    };
  }, [mod.id, inbox, inboxes, engines]);
  return <ModSprites clickSink={sink} inbox={inbox} layerOrder={layerOrder} map={GAME_MAP} mapHost={mapSpriteHost} mod={mod} onDrawings={setModDrawings} onParts={onParts} onToMods={(text) => onToMods(mod, text)} parts={PAGE_PARTS} screen={screen} />;
};

export default SpriteLayer;
