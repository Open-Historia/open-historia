/*! Open Historia — a mod's stage on screen © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The window a mod's stage plays in (language/stageEngine.js runs it): in a
// game, opened by the mod (programs/ModInterface.jsx), and in the mod editor's
// Try it, where its author plays it as a Scratch user plays a project.
//
// The engine says where everything is; this draws it on a canvas some 30
// times a second and hands it the keyboard and the mouse. Pictures are raster
// pictures only (language/mods.js modPictureOf), decoded once into pixels the
// engine reads for its collisions and colours. Nothing a mod carries runs as
// code here: the canvas draws pictures and words.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createStageEngine, keyName, stageReadsWorld } from "../../../runtime/language/stageEngine.js";
import { useTouchPrimary } from "../../../runtime/mobileUi.js";

const ACCENT = "#2bc1f3";
const STEP = 1 / 30;
const MOST_DECODED_PIXELS = 4_000_000;
// How often the stage asks again what the world is (reading it is a walk over the whole world).
const WORLD_READ_MS = 500;

const button = { alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "9px", color: "#f4f4f5", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.78rem", fontWeight: 700, gap: "0.35rem", justifyContent: "center", minHeight: "2.1rem", padding: "0 0.7rem" };

// Every picture of a stage, decoded: picture -> { width, height, rgba, image }.
const decodePictures = async (pictures) => {
  const out = new Map();
  await Promise.all([...new Set(pictures.filter(Boolean))].map((picture) => new Promise((resolve) => {
    const image = new globalThis.Image();
    image.onload = () => {
      const width = image.naturalWidth || 1;
      const height = image.naturalHeight || 1;
      // A picture larger than a stage ever needs is not drawn at all (language/mods.js refuses one as well).
      if (width * height > MOST_DECODED_PIXELS) {
        resolve();
        return;
      }
      let rgba = null;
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
      out.set(picture, { width, height, rgba, image });
      resolve();
    };
    image.onerror = () => resolve();
    image.src = picture;
  })));
  return out;
};

const picturesOf = (stage) => [
  ...(stage?.backdrops ?? []).map((entry) => entry.picture),
  ...(stage?.sprites ?? []).flatMap((sprite) => (sprite.costumes ?? []).map((costume) => costume.picture)),
];

const drawBubble = (context, text, x, y) => {
  context.font = "600 13px system-ui, sans-serif";
  const width = Math.min(220, context.measureText(text).width + 16);
  const left = Math.max(2, Math.min(x - width / 2, context.canvas.width - width - 2));
  const top = Math.max(2, y - 34);
  context.fillStyle = "#ffffff";
  context.strokeStyle = "#5a5a62";
  context.lineWidth = 1.5;
  context.beginPath();
  context.roundRect(left, top, width, 26, 8);
  context.fill();
  context.stroke();
  context.fillStyle = "#111114";
  context.textBaseline = "middle";
  context.fillText(text, left + 8, top + 13, width - 16);
};

const draw = (context, snapshot, decoded) => {
  const { width, height } = snapshot;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  const backdrop = snapshot.backdrop ? decoded.get(snapshot.backdrop.picture) : null;
  if (backdrop?.image) context.drawImage(backdrop.image, 0, 0, width, height);
  const bubbles = [];
  for (const sprite of snapshot.sprites) {
    if (!sprite.shown) continue;
    const picture = decoded.get(sprite.picture);
    if (!picture?.image) continue;
    const scale = sprite.size / 100;
    context.save();
    context.translate(width / 2 + sprite.x, height / 2 - sprite.y);
    context.rotate(((sprite.direction - 90) * Math.PI) / 180);
    context.scale(scale, scale);
    context.drawImage(picture.image, -picture.width / 2, -picture.height / 2);
    context.restore();
    if (sprite.say) bubbles.push([sprite.say, width / 2 + sprite.x, height / 2 - sprite.y - (picture.height * scale) / 2]);
  }
  for (const entry of snapshot.texts) {
    context.font = "700 16px system-ui, sans-serif";
    context.textBaseline = "middle";
    context.textAlign = "center";
    context.lineWidth = 3;
    context.strokeStyle = "rgba(0,0,0,0.6)";
    context.strokeText(entry.text, width / 2 + entry.x, height / 2 - entry.y);
    context.fillStyle = "#ffffff";
    context.fillText(entry.text, width / 2 + entry.x, height / 2 - entry.y);
    context.textAlign = "start";
  }
  for (const bubble of bubbles) drawBubble(context, ...bubble);
};

/**
 * Props: mod (read by normalizeMod, with a stage); autoStart; context() =>
 * { player, game, reader } (the world it reads) or null; onToGame(text);
 * onMessage(text); inbox: { subscribe(listener(text)) } (the game side's
 * sendToStage); maxHeight (CSS).
 */
// On a touch screen, the keys a stage most often listens for, as buttons held down.
const TOUCH_KEYS = [["left", "◀"], ["up", "▲"], ["down", "▼"], ["right", "▶"], ["space", "␣"]];
const TouchKeys = ({ input }) => (
  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", justifyContent: "center" }}>
    {TOUCH_KEYS.map(([key, label]) => (
      <button
        aria-label={key}
        key={key}
        onPointerCancel={() => input.current.keysDown.delete(key)}
        onPointerDown={(event) => {
          event.preventDefault();
          input.current.pressed.push(key);
          input.current.keysDown.add(key);
        }}
        onPointerLeave={() => input.current.keysDown.delete(key)}
        onPointerUp={() => input.current.keysDown.delete(key)}
        style={{ ...button, minHeight: "2.8rem", minWidth: key === "space" ? "6rem" : "2.8rem", touchAction: "none", userSelect: "none" }}
        type="button"
      >
        {label}
      </button>
    ))}
  </div>
);

const StageView = ({ mod, autoStart = true, context = null, onToGame = () => {}, onMessage = () => {}, inbox = null, maxHeight = "70vh" }) => {
  const touch = useTouchPrimary();
  const canvasRef = useRef(null);
  const frameRef = useRef(null);
  const engineRef = useRef(null);
  const input = useRef({ keysDown: new Set(), pressed: [], clicks: [], mouse: { x: 0, y: 0, down: false } });
  const [decoded, setDecoded] = useState(null);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState("");
  const stage = mod?.stage ?? null;
  const pictures = useMemo(() => picturesOf(stage), [stage]);
  const callbacks = useRef({ onToGame, onMessage, context });
  callbacks.current = { onToGame, onMessage, context };

  useEffect(() => {
    let alive = true;
    setDecoded(null);
    void decodePictures(pictures).then((map) => alive && setDecoded(map));
    return () => {
      alive = false;
    };
  }, [pictures]);

  const start = () => {
    if (!stage || !decoded) return;
    // The world as it is now, asked again every WORLD_READ_MS while the stage
    // plays; never by a stage whose programs read nothing of it.
    const readsWorld = stageReadsWorld(stage);
    let seen = null;
    let seenAt = -Infinity;
    const live = () => {
      if (!readsWorld) return null;
      const now = performance.now();
      if (now - seenAt >= WORLD_READ_MS) {
        seen = callbacks.current.context?.() ?? null;
        seenAt = now;
      }
      return seen;
    };
    try {
      engineRef.current = createStageEngine({
        stage,
        programs: (stage.programs ?? []).map((entry) => ({ key: entry.id, program: entry.program })),
        pictures: { info: (picture) => decoded.get(picture) ?? null },
        reader: () => live()?.reader ?? null,
        context: () => ({ player: live()?.player ?? "", game: live()?.game ?? {} }),
        // The page's clock: a frame that has taken long lets the rest wait for the next.
        now: () => performance.now(),
        onToGame: (text) => callbacks.current.onToGame(text),
        onMessage: (text) => callbacks.current.onMessage(text),
      });
      engineRef.current.start();
      setProblem("");
      setRunning(true);
      canvasRef.current?.focus();
    } catch (error) {
      setProblem(String(error?.message || error));
      setRunning(false);
    }
  };
  const stop = () => {
    engineRef.current?.stop();
    setRunning(false);
  };

  useEffect(() => {
    if (decoded && autoStart) start();
    return () => engineRef.current?.stop();
    // Started once its pictures are ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decoded]);

  useEffect(() => inbox?.subscribe?.((text) => engineRef.current?.receive(text)), [inbox]);

  // The frames: the engine at a steady 30 a second, drawn as often as the screen asks.
  useEffect(() => {
    if (!running || !decoded) return undefined;
    let last = performance.now();
    let owed = 0;
    const loop = (now) => {
      const engine = engineRef.current;
      const canvas = canvasRef.current;
      if (!engine || !canvas) return;
      owed = Math.min(owed + (now - last) / 1000, STEP * 3);
      last = now;
      while (owed >= STEP) {
        owed -= STEP;
        const held = input.current;
        engine.tick({ seconds: STEP, keysDown: [...held.keysDown], pressed: held.pressed.splice(0), clicks: held.clicks.splice(0), mouse: held.mouse });
      }
      draw(canvas.getContext("2d"), engine.snapshot(), decoded);
      if (!engine.running()) {
        setRunning(false);
        return;
      }
      frameRef.current = requestAnimationFrame(loop);
    };
    frameRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frameRef.current);
  }, [running, decoded]);

  // The first frame drawn even when stopped.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !decoded || running) return;
    const engine = engineRef.current;
    if (engine) draw(canvas.getContext("2d"), engine.snapshot(), decoded);
    else {
      const preview = createStageEngine({ stage, programs: [], pictures: { info: (picture) => decoded.get(picture) ?? null } });
      preview.start();
      draw(canvas.getContext("2d"), preview.snapshot(), decoded);
    }
  }, [decoded, running, stage]);

  if (!stage) return null;
  const width = Math.round(stage.width || 480);
  const height = Math.round(stage.height || 360);
  const pointAt = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - rect.left) / rect.width) * width - width / 2, y: height / 2 - ((event.clientY - rect.top) / rect.height) * height };
  };
  const onKey = (down) => (event) => {
    const key = keyName(event.key);
    if (["space", "up", "down", "left", "right"].includes(key)) event.preventDefault();
    if (down) {
      if (!event.repeat) input.current.pressed.push(key);
      input.current.keysDown.add(key);
    } else input.current.keysDown.delete(key);
  };

  return (
    <div style={{ display: "grid", gap: "0.45rem", justifyItems: "center", width: "100%" }}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.4rem", justifyContent: "space-between", width: "100%" }}>
        <div style={{ display: "flex", gap: "0.35rem" }}>
          <button aria-label="Start" disabled={!decoded} onClick={start} style={{ ...button, color: ACCENT }} title="Start" type="button">▶</button>
          <button aria-label="Stop" disabled={!running} onClick={stop} style={button} title="Stop" type="button">■</button>
        </div>
        <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.7rem" }}>{decoded ? (running ? "Click the stage, then use the keys." : "Stopped") : "Loading pictures…"}</span>
      </div>
      <canvas
        aria-label={`The stage of ${mod.name}`}
        height={height}
        onBlur={() => input.current.keysDown.clear()}
        onKeyDown={onKey(true)}
        onKeyUp={onKey(false)}
        onPointerDown={(event) => {
          event.currentTarget.focus();
          const at = pointAt(event);
          input.current.mouse = { ...at, down: true };
          input.current.clicks.push(at);
        }}
        onPointerMove={(event) => { input.current.mouse = { ...pointAt(event), down: input.current.mouse.down }; }}
        onPointerUp={(event) => { input.current.mouse = { ...pointAt(event), down: false }; }}
        ref={canvasRef}
        role="img"
        style={{ aspectRatio: `${width} / ${height}`, background: "#ffffff", border: "1px solid rgba(255,255,255,0.16)", borderRadius: "10px", maxHeight, maxWidth: "100%", outline: "none", touchAction: "none", width: `min(100%, calc(${maxHeight} * ${width / height}))` }}
        tabIndex={0}
        width={width}
      />
      {touch ? <TouchKeys input={input} /> : null}
      {problem ? <div role="alert" style={{ color: "#fca5a5", fontSize: "0.74rem" }}>{problem}</div> : null}
    </div>
  );
};

export default StageView;
