/*! Open Historia — the mod editor's Sprites: the game's screen as a board © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "What I want the stage to be is just a place where the background is the
// in-game UI with the buttons scaled down, so you can drag and position
// sprites where they are supposed to initially be ... make the buttons using
// sprites ... mods treat the main in-game buttons like sprites that can be
// moved around, edited and programmed" (the owner, 2026-12-04).
//
//   The board    the game's screen, scaled down: its own buttons where the
//                game puts them (as this player's game last had them, when one
//                was open on this device), and the mod's sprites where they
//                start. Drag either. Try it runs the sprites right there.
//   A sprite     its name, where it starts (from a corner, an edge or the
//                middle), size, direction, shown or hidden; its costumes
//                (pictures, as in Scratch); its sounds; its own scripts, as
//                blocks or text.
//   A game button  moved from its place, sized, hidden, re-dressed with a
//                picture of the mod's, and its scripts: by default "when this
//                sprite is clicked, it does its normal job".
//
// A picture a player adds is redrawn by a canvas and kept as the PNG the
// canvas makes (at most 1024 pixels a side): whatever the file was, the mod
// keeps only pixels. A sound is kept as the file it was, when its bytes are an
// MP3, WAV or Ogg sound.

import React, { Suspense, lazy, useMemo, useRef, useState } from "react";
import { checkProgram } from "../../../runtime/language/check.js";
import { MOD_LIMITS, modPictureOf, modSoundOf } from "../../../runtime/language/mods.js";
import { ANCHORS, DEFAULT_PART_PROGRAM, anchorPoint } from "../../../runtime/language/stageEngine.js";
import { UI_PARTS, boardLayout, uiPart } from "../../../runtime/ui/uiParts.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { acceptFor } from "../../../runtime/fileAccept.js";

const ProgramEditor = lazy(() => import("../../../Editor/language/ProgramEditor.jsx"));
const ModSprites = lazy(() => import("../programs/SpriteLayer.jsx").then((module) => ({ default: module.ModSprites })));

const ACCENT = "#2bc1f3";
const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", padding: "0.85rem" };
const input = { background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "10px", boxSizing: "border-box", color: "#f8fafc", fontFamily: "inherit", fontSize: "0.82rem", minHeight: "2.3rem", outline: "none", padding: "0.45rem 0.6rem", width: "100%" };
const label = { color: "rgba(255,255,255,0.58)", display: "block", fontSize: "0.63rem", fontWeight: 700, letterSpacing: "0.05em", marginBottom: "0.3rem", textTransform: "uppercase" };
const hint = { color: "rgba(255,255,255,0.55)", fontSize: "0.72rem", lineHeight: 1.5 };
const button = { alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "10px", color: "#f4f4f5", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.78rem", fontWeight: 650, gap: "0.35rem", justifyContent: "center", minHeight: "2.2rem", padding: "0 0.75rem" };
const accentButton = { ...button, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.5)", color: "#e6f7fe" };
const dangerButton = { ...button, background: "rgba(127,29,29,0.34)", borderColor: "rgba(248,113,113,0.28)", color: "#fecaca" };
const title = { color: "#fff", fontSize: "0.92rem", fontWeight: 800 };
const thumb = { alignItems: "center", background: "#26262a", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "8px", display: "flex", height: "3rem", justifyContent: "center", overflow: "hidden", width: "3rem" };

const ANCHOR_TEXT = Object.freeze({ center: "The middle", "top-left": "Top left", top: "Top", "top-right": "Top right", left: "Left", right: "Right", "bottom-left": "Bottom left", bottom: "Bottom", "bottom-right": "Bottom right" });

const Field = ({ name, children }) => (
  <label style={{ display: "block" }}>
    <span style={label}>{name}</span>
    {children}
  </label>
);

export const blankStage = () => ({ sprites: [], parts: [], programs: [] });
const EMPTY_PROGRAM = Object.freeze({ format: "oh-stage-program", version: 1, variables: [], scripts: [] });
const freeName = (taken, stem) => {
  const lower = new Set(taken.map((name) => String(name).toLowerCase()));
  if (!lower.has(stem.toLowerCase())) return stem;
  for (let index = 2; index < 500; index += 1) if (!lower.has(`${stem} ${index}`.toLowerCase())) return `${stem} ${index}`;
  return `${stem} ${Date.now().toString(36)}`;
};

// A picture as the PNG a canvas makes of it, at most `most` pixels a side.
const redrawAsPng = (source, most = 1024) => new Promise((resolve, reject) => {
  const image = new globalThis.Image();
  image.onload = () => {
    const scale = Math.min(1, most / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((image.naturalWidth || 1) * scale));
    canvas.height = Math.max(1, Math.round((image.naturalHeight || 1) * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (modPictureOf(png)) resolve(png);
    else reject(new Error("That picture is too large."));
  };
  image.onerror = () => reject(new Error("That file is not a picture the game can read (PNG, JPEG, GIF or WebP)."));
  image.src = source;
});
const fileAsDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error("That file could not be read."));
  reader.readAsDataURL(file);
});
const fileAsPicture = async (file) => {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file?.type ?? "")) throw new Error("Pictures can be PNG, JPEG, GIF or WebP files.");
  return redrawAsPng(await fileAsDataUrl(file));
};
const fileAsSound = async (file) => {
  const kind = /mpeg|mp3/.test(file?.type ?? "") ? "mpeg" : /wav/.test(file?.type ?? "") ? "wav" : /ogg/.test(file?.type ?? "") ? "ogg" : "";
  if (!kind) throw new Error("Sounds can be MP3, WAV or Ogg files.");
  const sound = modSoundOf((await fileAsDataUrl(file)).replace(/^data:[^;,]*/, `data:audio/${kind}`));
  if (!sound) throw new Error("That sound is too large, or is not the kind of sound its name says.");
  return sound;
};
// A square, a circle or a rounded button of one colour.
const shapePicture = (shape, colour) => {
  const [width, height] = shape === "button" ? [140, 48] : [64, 64];
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.fillStyle = colour;
  context.beginPath();
  if (shape === "circle") context.arc(width / 2, height / 2, width / 2 - 1, 0, Math.PI * 2);
  else if (shape === "button") context.roundRect(0, 0, width, height, 12);
  else context.rect(0, 0, width, height);
  context.fill();
  return canvas.toDataURL("image/png");
};

// A sprite's costumes: add from a file or a shape, rename, reorder by taking away.
const Costumes = ({ list, onChange, onProblem }) => {
  const fileRef = useRef(null);
  const [colour, setColour] = useState(ACCENT);
  const full = list.length >= MOD_LIMITS.costumes;
  const add = (picture, stem) => onChange([...list, { name: freeName(list.map((entry) => entry.name), stem), picture }]);
  return (
    <div style={{ display: "grid", gap: "0.5rem" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        {list.map((entry, index) => (
          <div key={`${entry.name}-${index}`} style={{ display: "grid", gap: "0.3rem", justifyItems: "center", width: "6.2rem" }}>
            <div style={thumb}><img alt="" src={entry.picture} style={{ maxHeight: "100%", maxWidth: "100%" }} /></div>
            <input aria-label={`The name of costume ${index + 1}`} data-no-translate="" maxLength={MOD_LIMITS.partName} onChange={(event) => onChange(list.map((row, at) => (at === index ? { ...row, name: event.target.value } : row)))} style={{ ...input, fontSize: "0.72rem", minHeight: "1.9rem", padding: "0.2rem 0.4rem" }} value={entry.name} />
            <button aria-label={`Take away the costume ${entry.name}`} onClick={() => onChange(list.filter((_, at) => at !== index))} style={{ ...button, fontSize: "0.68rem", minHeight: "1.7rem", padding: "0 0.5rem" }} type="button">Remove</button>
          </div>
        ))}
      </div>
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
        <button disabled={full} onClick={() => fileRef.current?.click()} style={button} type="button">Add a picture…</button>
        <button disabled={full} onClick={() => add(shapePicture("button", colour), "button")} style={button} type="button">Add a button shape</button>
        <button disabled={full} onClick={() => add(shapePicture("square", colour), "square")} style={button} type="button">Add a square</button>
        <button disabled={full} onClick={() => add(shapePicture("circle", colour), "circle")} style={button} type="button">Add a circle</button>
        <input aria-label="The shapes' colour" onChange={(event) => setColour(event.target.value)} style={{ background: "transparent", border: "none", height: "2rem", width: "2.4rem" }} type="color" value={colour} />
      </div>
      <input
        accept={acceptFor("image/png,image/jpeg,image/gif,image/webp")}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void fileAsPicture(file).then((picture) => add(picture, file.name.replace(/\.[^.]+$/, "").slice(0, 40) || "costume"), (error) => onProblem(error.message));
        }}
        ref={fileRef}
        type="file"
      />
    </div>
  );
};

// A sprite's sounds: add from a file, name, hear, take away.
const Sounds = ({ list, onChange, onProblem }) => {
  const fileRef = useRef(null);
  return (
    <div style={{ display: "grid", gap: "0.4rem" }}>
      {list.map((entry, index) => (
        <div key={`${entry.name}-${index}`} style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          <input aria-label={`The name of sound ${index + 1}`} data-no-translate="" maxLength={MOD_LIMITS.partName} onChange={(event) => onChange(list.map((row, at) => (at === index ? { ...row, name: event.target.value } : row)))} style={{ ...input, maxWidth: "12rem" }} value={entry.name} />
          <button aria-label={`Play ${entry.name}`} onClick={() => void new Audio(entry.sound).play().catch(() => {})} style={button} type="button">▶</button>
          <button onClick={() => onChange(list.filter((_, at) => at !== index))} style={button} type="button">Remove</button>
        </div>
      ))}
      <div>
        <button disabled={list.length >= MOD_LIMITS.sounds} onClick={() => fileRef.current?.click()} style={button} type="button">Add a sound…</button>
      </div>
      <input
        accept={acceptFor("audio/mpeg,audio/wav,audio/ogg,.mp3,.wav,.ogg")}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void fileAsSound(file).then((sound) => onChange([...list, { name: freeName(list.map((entry) => entry.name), file.name.replace(/\.[^.]+$/, "").slice(0, 40) || "sound"), sound }]), (error) => onProblem(error.message));
        }}
        ref={fileRef}
        type="file"
      />
    </div>
  );
};

// The names a sprite's scripts' menus offer: the mod's sprites, the game's buttons, costumes, sounds.
export const stageNames = (stage, scenarioNames = {}) => ({
  ...scenarioNames,
  sprites: [...(stage?.sprites ?? []).map((sprite) => sprite.name), ...UI_PARTS.map((part) => part.name)],
  costumes: [...new Set([...(stage?.sprites ?? []), ...(stage?.parts ?? [])].flatMap((sprite) => (sprite.costumes ?? []).map((costume) => costume.name)))],
  sounds: [...new Set([...(stage?.sprites ?? []), ...(stage?.parts ?? [])].flatMap((sprite) => (sprite.sounds ?? []).map((sound) => sound.name)))],
});

// The stage as Try it runs it: every script as the checker reads it (one that does not read yet is left out).
const playable = (stage) => {
  const read = (program) => {
    const checked = program ? checkProgram(program, { kind: "stage" }) : null;
    return checked?.ok ? checked.program : null;
  };
  const withScripts = (row) => {
    const program = read(row.program);
    const { program: _dropped, ...rest } = row;
    return program ? { ...rest, program } : rest;
  };
  return {
    sprites: (stage.sprites ?? []).filter((sprite) => sprite.costumes?.length).map(withScripts),
    parts: (stage.parts ?? []).map((part) => withScripts({ ...part, name: uiPart(part.part)?.name ?? part.part })),
    programs: (stage.programs ?? []).map((entry) => ({ ...entry, program: read(entry.program) })).filter((entry) => entry.program),
  };
};

// The game's screen, scaled down: its buttons, and the mod's sprites where they start.
const Board = ({ mod, stage, layout, selected, onSelect, onMoveSprite, onMovePart, trying, onLog, isMobile }) => {
  const boxRef = useRef(null);
  const drag = useRef(null);
  const [moved, setMoved] = useState([]);
  const [width, setWidth] = useState(0);
  const scale = width ? width / layout.width : 0.5;
  const preview = useMemo(() => (trying ? { id: mod.id || "mod", name: mod.name, stage: playable(stage) } : null), [trying, mod.id, mod.name, stage]);
  const measure = (node) => {
    boxRef.current = node;
    if (node && Math.abs(node.clientWidth - width) > 1) setWidth(node.clientWidth);
  };
  const offsets = new Map((trying ? moved : (stage.parts ?? []).map((part) => ({ ...part, shown: part.shown !== false }))).map((part) => [part.part, part]));
  const boxOf = (part) => {
    const change = offsets.get(part.id);
    return { left: part.box[0] + (change?.x ?? 0), top: part.box[1] - (change?.y ?? 0), width: part.box[2], height: part.box[3], size: (change?.size ?? 100) / 100, hidden: change?.shown === false, picture: trying ? change?.picture : (stage.parts ?? []).find((entry) => entry.part === part.id)?.costumes?.[0]?.picture };
  };
  const partsForEngine = useMemo(() => ({
    rect: (id) => {
      const part = layout.parts.find((entry) => entry.id === id);
      return part ? { x: part.box[0] + part.box[2] / 2 - layout.width / 2, y: layout.height / 2 - (part.box[1] + part.box[3] / 2), width: part.box[2], height: part.box[3] } : null;
    },
    press: (id) => onLog(`${uiPart(id)?.name ?? id}: does its normal job.`),
  }), [layout, onLog]);

  const startDrag = (kind, key, start) => (event) => {
    if (trying) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    onSelect({ kind, key });
    drag.current = { kind, key, fromX: event.clientX, fromY: event.clientY, start };
  };
  const onDrag = (event) => {
    const now = drag.current;
    if (!now) return;
    const dx = Math.round((event.clientX - now.fromX) / scale);
    const dy = Math.round((event.clientY - now.fromY) / scale);
    if (now.kind === "sprite") onMoveSprite(now.key, now.start.x + dx, now.start.y - dy);
    else onMovePart(now.key, now.start.x + dx, now.start.y - dy);
  };
  const endDrag = () => {
    drag.current = null;
  };

  return (
    <div
      aria-label="The game's screen, scaled down"
      onPointerDown={() => { if (trying) boxRef.current?.querySelector("[tabindex]")?.focus(); }}
      onPointerMove={onDrag}
      onPointerUp={endDrag}
      ref={measure}
      style={{ aspectRatio: `${layout.width} / ${layout.height}`, background: "#101014", border: "1px solid rgba(255,255,255,0.16)", borderRadius: "10px", margin: "0 auto", overflow: "hidden", position: "relative", touchAction: "none", width: `min(100%, calc(${isMobile ? "50vh" : "32rem"} * ${layout.width / layout.height}))` }}
    >
      <div style={{ height: layout.height, left: 0, position: "absolute", top: 0, transform: `scale(${scale})`, transformOrigin: "0 0", width: layout.width }}>
        {/* The game's own buttons, where the game puts them. */}
        {layout.parts.filter((part) => part.group === "The game's screen" || offsets.has(part.id) || (selected?.kind === "part" && selected.key === part.id)).map((part) => {
          const box = boxOf(part);
          if (box.hidden && trying) return null;
          const chosen = selected?.kind === "part" && selected.key === part.id;
          const change = (stage.parts ?? []).find((entry) => entry.part === part.id);
          return (
            <div
              data-no-translate=""
              key={part.id}
              onPointerDown={startDrag("part", part.id, { x: change?.x ?? 0, y: change?.y ?? 0 })}
              style={{
                alignItems: "center",
                background: box.picture ? `url("${box.picture}") center / 100% 100% no-repeat` : "rgba(40,40,46,0.92)",
                border: `${1 / scale}px ${offsets.has(part.id) ? "solid" : "dashed"} ${chosen ? ACCENT : "rgba(255,255,255,0.28)"}`,
                borderRadius: 10,
                boxSizing: "border-box",
                color: "rgba(255,255,255,0.75)",
                cursor: trying ? "default" : "grab",
                display: "flex",
                fontSize: Math.max(11, 11 / scale * 0.8),
                height: box.height,
                justifyContent: "center",
                left: box.left,
                lineHeight: 1.1,
                opacity: box.hidden ? 0.3 : 1,
                overflow: "hidden",
                padding: 2,
                position: "absolute",
                textAlign: "center",
                top: box.top,
                transform: `scale(${box.size})`,
                width: box.width,
              }}
              title={part.name}
            >
              {box.picture ? "" : part.name.replace(/ button$/, "")}
            </div>
          );
        })}
        {/* The mod's sprites: where they start, or running. */}
        {trying && preview ? (
          <Suspense fallback={null}>
            <ModSprites keysFrom="self" live={false} mod={preview} onLog={(lines) => onLog(lines.at(-1) ?? "")} onMessage={(text) => onLog(`Message: ${text}`)} onParts={(_id, parts) => setMoved(parts)} onToGame={(text) => onLog(`To the mod's programs: ${text}`)} parts={partsForEngine} screen={{ width: layout.width, height: layout.height }} />
          </Suspense>
        ) : (stage.sprites ?? []).map((sprite, index) => {
          const at = anchorPoint(sprite.anchor, layout.width, layout.height);
          const chosen = selected?.kind === "sprite" && selected.key === index;
          const picture = sprite.costumes?.[0]?.picture;
          return (
            <div
              key={`${sprite.name}-${index}`}
              onPointerDown={startDrag("sprite", index, { x: sprite.x, y: sprite.y })}
              style={{ cursor: "grab", left: layout.width / 2 + at.x + sprite.x, opacity: sprite.shown === false ? 0.35 : 1, outline: chosen ? `${2 / scale}px solid ${ACCENT}` : "none", position: "absolute", top: layout.height / 2 - (at.y + sprite.y), transform: `translate(-50%, -50%) rotate(${(sprite.direction ?? 90) - 90}deg) scale(${(sprite.size ?? 100) / 100})` }}
              title={sprite.name}
            >
              {picture ? <img alt={sprite.name} draggable={false} src={picture} style={{ display: "block" }} /> : <div style={{ ...thumb, color: "#fff" }}>?</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const StageSection = ({ mod, set, scenarioNames }) => {
  const isMobile = useIsMobile();
  const stage = mod.stage ?? null;
  const layout = useMemo(() => boardLayout(), []);
  const [selected, setSelected] = useState({ kind: "sprite", key: 0 });
  const [trying, setTrying] = useState(false);
  const [problem, setProblem] = useState("");
  const [log, setLog] = useState([]);
  const names = useMemo(() => stageNames(stage, scenarioNames), [stage, scenarioNames]);
  if (!stage) {
    return (
      <div style={{ ...card, display: "grid", gap: "0.6rem", justifyItems: "start" }}>
        <div style={title}>Sprites on the game's screen</div>
        <div style={hint}>A mod can put sprites of its own on the game's screen: pictures with scripts, like a Scratch project. A button is a sprite; a menu is a sprite a button shows; a mini-game is sprites that move. A mod can also move, hide, re-dress and reprogram the game's own buttons.</div>
        <button onClick={() => set({ stage: blankStage() })} style={accentButton} type="button">Give this mod sprites</button>
      </div>
    );
  }
  const setStage = (patch) => set({ stage: { ...stage, ...patch } });
  const sprites = stage.sprites ?? [];
  const parts = stage.parts ?? [];
  const sprite = selected.kind === "sprite" ? sprites[selected.key] ?? null : null;
  const part = selected.kind === "part" ? parts.find((entry) => entry.part === selected.key) ?? null : null;
  const setSprite = (index, patch) => setStage({ sprites: sprites.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) });
  // A game button the mod has not touched yet becomes one of its parts when first changed.
  const setPart = (id, patch) => {
    const has = parts.some((entry) => entry.part === id);
    setStage({ parts: has ? parts.map((entry) => (entry.part === id ? { ...entry, ...patch } : entry)) : [...parts, { part: id, x: 0, y: 0, size: 100, shown: true, costumes: [], program: DEFAULT_PART_PROGRAM, ...patch }] });
  };
  const number = (apply, key) => (event) => apply({ [key]: Number(event.target.value) || 0 });
  const screenProgram = stage.programs?.[0] ?? null;
  const note = (line) => line && setLog((rows) => [...rows.slice(-7), line]);

  return (
    <div style={{ display: "grid", gap: "0.8rem" }}>
      <div style={{ ...card, display: "grid", gap: "0.5rem" }}>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "space-between" }}>
          <div style={title}>The game's screen</div>
          <button aria-pressed={trying} onClick={() => { setLog([]); setTrying(!trying); }} style={trying ? accentButton : button} type="button">{trying ? "■ Stop" : "▶ Try it"}</button>
        </div>
        <div style={hint}>
          {trying
            ? "The sprites are running: click the board, then use the keys. What a script would tell the game is listed under it."
            : "Drag a sprite to where it starts. Drag one of the game's buttons to move it. Dashed boxes are the game's own buttons, as the game puts them."}
          {" "}
          {layout.measured ? null : <span>Open a game once and this board shows your own game's layout.</span>}
        </div>
        <Board
          isMobile={isMobile}
          layout={layout}
          mod={mod}
          onLog={note}
          onMovePart={(id, x, y) => setPart(id, { x, y })}
          onMoveSprite={(index, x, y) => setSprite(index, { x, y })}
          onSelect={setSelected}
          selected={selected}
          stage={stage}
          trying={trying}
        />
        {log.length ? <ul aria-live="polite" style={{ ...hint, margin: 0, paddingLeft: "1.1rem" }}>{log.map((row, index) => <li data-no-translate="" key={`${index}-${row}`}>{row}</li>)}</ul> : null}
      </div>

      <div style={{ ...card, display: "grid", gap: "0.6rem" }}>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          <span style={{ ...title, marginRight: "0.3rem" }}>Sprites</span>
          {sprites.map((entry, at) => (
            <button aria-pressed={selected.kind === "sprite" && selected.key === at} data-no-translate="" key={`${entry.name}-${at}`} onClick={() => setSelected({ kind: "sprite", key: at })} style={{ ...(selected.kind === "sprite" && selected.key === at ? accentButton : button), paddingLeft: "0.35rem" }} type="button">
              {entry.costumes?.[0]?.picture ? <img alt="" src={entry.costumes[0].picture} style={{ height: "1.5rem", objectFit: "contain", width: "1.5rem" }} /> : null}
              {entry.name}
            </button>
          ))}
          <button
            disabled={sprites.length >= MOD_LIMITS.sprites}
            onClick={() => {
              const name = freeName([...sprites.map((entry) => entry.name), ...UI_PARTS.map((entry) => entry.name)], "Sprite");
              setStage({ sprites: [...sprites, { name, anchor: "center", x: 0, y: 0, size: 100, direction: 90, shown: true, costumes: [{ name: "button", picture: shapePicture("button", ACCENT) }], sounds: [], program: EMPTY_PROGRAM }] });
              setSelected({ kind: "sprite", key: sprites.length });
            }}
            style={accentButton}
            type="button"
          >
            Add a sprite
          </button>
        </div>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          <span style={{ ...hint, color: "#e4e4e7" }}>The game's buttons:</span>
          <select aria-label="One of the game's buttons" onChange={(event) => event.target.value && setSelected({ kind: "part", key: event.target.value })} style={{ ...input, maxWidth: "20rem" }} value={selected.kind === "part" ? selected.key : ""}>
            <option value="">Choose a button to change…</option>
            {[...new Set(UI_PARTS.map((entry) => entry.group))].map((group) => (
              <optgroup key={group} label={group}>
                {UI_PARTS.filter((entry) => entry.group === group).map((entry) => <option key={entry.id} value={entry.id}>{`${entry.name}${parts.some((changed) => changed.part === entry.id) ? " (changed)" : ""}`}</option>)}
              </optgroup>
            ))}
          </select>
          <button aria-pressed={selected.kind === "screen"} onClick={() => setSelected({ kind: "screen", key: 0 })} style={selected.kind === "screen" ? accentButton : button} type="button">Scripts of no sprite</button>
        </div>
      </div>
      {problem ? <div role="alert" style={{ ...hint, color: "#fca5a5" }}>{problem}</div> : null}

      {sprite ? (
        <div style={{ ...card, display: "grid", gap: "0.7rem" }}>
          <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: isMobile ? "1fr 1fr" : "2fr 1.4fr repeat(4, 1fr) auto" }}>
            <Field name="Name"><input data-no-translate="" maxLength={MOD_LIMITS.partName} onChange={(event) => setSprite(selected.key, { name: event.target.value })} style={input} value={sprite.name} /></Field>
            <Field name="Measured from">
              <select onChange={(event) => setSprite(selected.key, { anchor: event.target.value })} style={input} value={sprite.anchor || "center"}>
                {ANCHORS.map((anchor) => <option key={anchor} value={anchor}>{ANCHOR_TEXT[anchor]}</option>)}
              </select>
            </Field>
            <Field name="x"><input onChange={number((patch) => setSprite(selected.key, patch), "x")} style={input} type="number" value={sprite.x} /></Field>
            <Field name="y"><input onChange={number((patch) => setSprite(selected.key, patch), "y")} style={input} type="number" value={sprite.y} /></Field>
            <Field name="Size %"><input onChange={number((patch) => setSprite(selected.key, patch), "size")} style={input} type="number" value={sprite.size} /></Field>
            <Field name="Direction"><input onChange={number((patch) => setSprite(selected.key, patch), "direction")} style={input} type="number" value={sprite.direction} /></Field>
            <label style={{ ...hint, alignItems: "center", alignSelf: "end", display: "flex", gap: "0.35rem", minHeight: "2.3rem" }}>
              <input checked={sprite.shown !== false} onChange={(event) => setSprite(selected.key, { shown: event.target.checked })} style={{ accentColor: ACCENT }} type="checkbox" />
              Shown at first
            </label>
          </div>
          <div style={hint}>A sprite measured from a corner or an edge stays by it on every size of screen.</div>
          <div><span style={label}>Costumes</span><Costumes list={sprite.costumes ?? []} onChange={(costumes) => setSprite(selected.key, { costumes })} onProblem={setProblem} /></div>
          <div><span style={label}>Sounds</span><Sounds list={sprite.sounds ?? []} onChange={(sounds) => setSprite(selected.key, { sounds })} onProblem={setProblem} /></div>
          <div>
            <span style={label}>This sprite's scripts</span>
            <Suspense fallback={<div style={hint}>Opening the editor…</div>}>
              <ProgramEditor height={isMobile ? "60vh" : "30rem"} key={`sprite-${selected.key}`} kind="stage" names={names} onChange={(report) => setSprite(selected.key, { program: report.program })} program={sprite.program ?? EMPTY_PROGRAM} />
            </Suspense>
          </div>
          <div><button onClick={() => { setStage({ sprites: sprites.filter((_, at) => at !== selected.key) }); setSelected({ kind: "sprite", key: 0 }); }} style={dangerButton} type="button">Delete this sprite</button></div>
        </div>
      ) : null}

      {selected.kind === "part" && uiPart(selected.key) ? (
        <div style={{ ...card, display: "grid", gap: "0.7rem" }}>
          <div style={title}>{uiPart(selected.key).name}</div>
          <div style={hint}>One of the game's own buttons. Move it, size it, hide it, give it a picture of your own, or change what it does. Left alone, it works as it always has.</div>
          <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(3, minmax(0, 8rem)) auto" }}>
            <Field name="Moved right"><input onChange={number((patch) => setPart(selected.key, patch), "x")} style={input} type="number" value={part?.x ?? 0} /></Field>
            <Field name="Moved up"><input onChange={number((patch) => setPart(selected.key, patch), "y")} style={input} type="number" value={part?.y ?? 0} /></Field>
            <Field name="Size %"><input onChange={number((patch) => setPart(selected.key, patch), "size")} style={input} type="number" value={part?.size ?? 100} /></Field>
            <label style={{ ...hint, alignItems: "center", alignSelf: "end", display: "flex", gap: "0.35rem", minHeight: "2.3rem" }}>
              <input checked={part?.shown !== false} onChange={(event) => setPart(selected.key, { shown: event.target.checked })} style={{ accentColor: ACCENT }} type="checkbox" />
              Shown at first
            </label>
          </div>
          <div><span style={label}>Its look (a picture of yours in its place)</span><Costumes list={part?.costumes ?? []} onChange={(costumes) => setPart(selected.key, { costumes })} onProblem={setProblem} /></div>
          <div><span style={label}>Sounds</span><Sounds list={part?.sounds ?? []} onChange={(sounds) => setPart(selected.key, { sounds })} onProblem={setProblem} /></div>
          <div>
            <span style={label}>Its scripts</span>
            <Suspense fallback={<div style={hint}>Opening the editor…</div>}>
              <ProgramEditor height={isMobile ? "60vh" : "26rem"} key={`part-${selected.key}`} kind="stage" names={names} onChange={(report) => setPart(selected.key, { program: report.program })} program={part?.program ?? DEFAULT_PART_PROGRAM} />
            </Suspense>
          </div>
          {part ? <div><button onClick={() => setStage({ parts: parts.filter((entry) => entry.part !== selected.key) })} style={dangerButton} type="button">Put it back as the game made it</button></div> : null}
        </div>
      ) : null}

      {selected.kind === "screen" ? (
        <div style={{ ...card, display: "grid", gap: "0.6rem" }}>
          <div style={title}>Scripts of no sprite</div>
          <div style={hint}>Scripts that belong to the whole screen: they hear every trigger, and name the sprites they move.</div>
          <Suspense fallback={<div style={hint}>Opening the editor…</div>}>
            <ProgramEditor height={isMobile ? "60vh" : "30rem"} key="screen" kind="stage" names={names} onChange={(report) => setStage({ programs: [{ id: screenProgram?.id ?? "screen", name: screenProgram?.name ?? "Screen", program: report.program }] })} program={screenProgram?.program ?? EMPTY_PROGRAM} />
          </Suspense>
        </div>
      ) : null}

      <div>
        <button onClick={() => { if (window.confirm("Take this mod's sprites away, with their pictures, sounds and scripts, and put the game's buttons back?")) set({ stage: null }); }} style={dangerButton} type="button">Take the sprites away</button>
      </div>
    </div>
  );
};
