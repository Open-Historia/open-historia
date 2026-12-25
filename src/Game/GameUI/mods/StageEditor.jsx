/*! Open Historia — the mod editor's Sprites, laid out as Scratch lays out a project © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Use the Scratch builder UI layout ... default UI elements and buttons should
// be treated the same way as any other sprite ... replacing icons and sprites
// should just be as simple as switching the old sprite image for a new one"
// (the owner, 2026-12-07).
//
//   Left        the chosen sprite's Code, Costumes and Sounds, as three tabs.
//   Top right   the stage: the game's screen scaled down, with its own buttons
//               where the game puts them and the mod's sprites where they
//               start. Drag any of them. The flag runs the sprites right there.
//   Under it    the chosen sprite's name, x, y, shown or hidden, size and
//               direction, and every sprite as a tile: the mod's own and the
//               game's own, in one list. Beside them, the screen itself (the
//               scripts of no sprite), where Scratch has its Stage.
//
// One of the game's own buttons is a sprite like any other. Its first costume
// is the look the game gave it ("original"); a picture added to it is its next
// costume, and the costume chosen is the one it starts in. Untouched, it is not
// in the mod at all, and works as it always has.
//
// A picture a player adds is redrawn by a canvas and kept as the PNG the
// canvas makes (at most 1024 pixels a side): whatever the file was, the mod
// keeps only pixels. A sound is kept as the file it was, when its bytes are an
// MP3, WAV or Ogg sound.

import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { checkProgram } from "../../../runtime/language/check.js";
import { MOD_LIMITS, RESERVED_SPRITE_NAMES, modPictureOf, modSoundOf } from "../../../runtime/language/mods.js";
import { ANCHORS, DEFAULT_PART_PROGRAM, GAME_LOOK, MAX_ALTITUDE_KM, anchorPoint, boardMap, mapPlace, partCostumes, startCostume } from "../../../runtime/language/stageEngine.js";
import { UI_PARTS, boardLayout, isReservedPart, noteBoardOpened, uiPart } from "../../../runtime/ui/uiParts.js";
import { readShippedLooks } from "../../../runtime/ui/partLooks.js";
import PartLook from "../programs/PartLook.jsx";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { acceptFor } from "../../../runtime/fileAccept.js";
import ColorPicker from "../../../runtime/ColorPicker.jsx";
import { renameInStage } from "../../../runtime/language/stageRenames.js";
import { createEditorMemory, partsWith } from "./stageEdits.js";

const ProgramEditor = lazy(() => import("../../../Editor/language/ProgramEditor.jsx"));
const ModSprites = lazy(() => import("../programs/SpriteLayer.jsx").then((module) => ({ default: module.ModSprites })));

const ACCENT = "#2bc1f3";
const LINE = "rgba(255,255,255,0.12)";
const pane = { background: "rgba(255,255,255,0.03)", border: `1px solid ${LINE}`, borderRadius: "12px" };
const input = { background: "rgba(255,255,255,0.04)", border: `1px solid ${LINE}`, borderRadius: "999px", boxSizing: "border-box", color: "#f8fafc", fontFamily: "inherit", fontSize: "0.8rem", minHeight: "2.1rem", outline: "none", padding: "0.3rem 0.75rem", width: "100%" };
const label = { color: "rgba(255,255,255,0.7)", fontSize: "0.72rem", fontWeight: 700, whiteSpace: "nowrap" };
const hint = { color: "rgba(255,255,255,0.55)", fontSize: "0.72rem", lineHeight: 1.5 };
const button = { alignItems: "center", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "10px", color: "#f4f4f5", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.76rem", fontWeight: 650, gap: "0.35rem", justifyContent: "center", minHeight: "2.1rem", padding: "0 0.7rem" };
const accentButton = { ...button, background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.5)", color: "#e6f7fe" };
const dangerButton = { ...button, background: "rgba(127,29,29,0.34)", borderColor: "rgba(248,113,113,0.28)", color: "#fecaca" };
const title = { color: "#fff", fontSize: "0.92rem", fontWeight: 800 };
const iconButton = { ...button, minHeight: "2.1rem", padding: 0, width: "2.3rem" };
// What a picture is shown on.
const CHECKS = { background: "#1b1b1f" };

const ANCHOR_TEXT = Object.freeze({ center: "The middle", "top-left": "Top left", top: "Top", "top-right": "Top right", left: "Left", right: "Right", "bottom-left": "Bottom left", bottom: "Bottom", "bottom-right": "Bottom right" });
// What "Stays by" offers beside the screen's corners and edges: on the map, by latitude and longitude.
const ON_THE_MAP = "map";
const SCREEN_GROUP = "The game's screen";
const GROUPS = Object.freeze([...new Set(UI_PARTS.map((part) => part.group))]);

export const blankStage = () => ({ sprites: [], parts: [], programs: [] });
const EMPTY_PROGRAM = Object.freeze({ format: "oh-stage-program", version: 1, variables: [], scripts: [] });
const freeName = (taken, stem) => {
  const lower = new Set(taken.map((name) => String(name).toLowerCase()));
  if (!lower.has(stem.toLowerCase())) return stem;
  for (let index = 2; index < 500; index += 1) if (!lower.has(`${stem} ${index}`.toLowerCase())) return `${stem} ${index}`;
  return `${stem} ${Date.now().toString(36)}`;
};

// --- pictures and sounds ---------------------------------------------------------

const loadImage = (source) => new Promise((resolve, reject) => {
  const image = new globalThis.Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error("That file is not a picture the game can read (PNG, JPEG, GIF or WebP)."));
  image.src = source;
});
// A picture as the PNG a canvas makes of it, at most `most` pixels a side, mirrored when asked.
const redrawAsPng = async (source, { most = 1024, flip = "" } = {}) => {
  const image = await loadImage(source);
  const scale = Math.min(1, most / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round((image.naturalWidth || 1) * scale));
  canvas.height = Math.max(1, Math.round((image.naturalHeight || 1) * scale));
  const context = canvas.getContext("2d");
  if (flip === "across") context.setTransform(-1, 0, 0, 1, canvas.width, 0);
  if (flip === "down") context.setTransform(1, 0, 0, -1, 0, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL("image/png");
  if (!modPictureOf(png)) throw new Error("That picture is too large.");
  return png;
};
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
const stemOf = (file, fallback) => file.name.replace(/\.[^.]+$/, "").slice(0, 40) || fallback;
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

// --- small drawings ----------------------------------------------------------------

const Glyph = ({ d, fill = "none", size = 16 }) => (
  <svg aria-hidden="true" fill={fill} height={size} stroke={fill === "none" ? "currentColor" : "none"} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width={size}>
    <path d={d} />
  </svg>
);
const FLAG = "M5 21V4m0 1c4-2.5 7 2.500 11 0v9c-4 2.500-7-2.500-11 0";
const EYE = "M2 12s3.600-6.500 10-6.500S22 12 22 12s-3.600 6.500-10 6.500S2 12 2 12zm10 2.800a2.800 2.800 0 1 0 0-5.600 2.800 2.800 0 0 0 0 5.600z";
const EYE_OFF = "M3 3l18 18M10.600 6.100A9.700 9.700 0 0 1 12 6c6.400 0 10 6 10 6a17 17 0 0 1-3.200 3.800M6.300 7.700A16.600 16.600 0 0 0 2 12s3.600 6 10 6a9.600 9.600 0 0 0 3.700-.700";
const TRASH = "M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13";
const PLAY = "M7 4.500v15l12-7.500z";

// The game's own look of a part, drawn as its place on the screen: a plate with its name.
const GameLook = ({ name, style }) => (
  <div data-no-translate="" style={{ alignItems: "center", background: "rgba(40,40,46,0.92)", border: "1px dashed rgba(255,255,255,0.3)", borderRadius: "8px", boxSizing: "border-box", color: "rgba(255,255,255,0.75)", display: "flex", fontSize: "0.6rem", justifyContent: "center", lineHeight: 1.15, overflow: "hidden", padding: "0.15rem", textAlign: "center", ...style }}>
    {shortName(name).replace(/ button$/, "")}
  </div>
);
// A sprite's picture in a square: its costume, or a game part as the game shows it.
const Thumb = ({ picture, name, look = null, size = 48 }) => (
  picture
    ? <img alt="" draggable={false} src={picture} style={{ height: size, objectFit: "contain", width: size }} />
    : look
      ? <PartLook fit={{ height: size, width: size }} look={look} />
      : <GameLook name={name} style={{ height: size * 0.72, width: size }} />
);

// A number typed as text: kept as it is typed ("-", "1." and "" are on their way to a number), handed
// on only as a finite number the field takes (`accept`), and back to the kept value once it is left.
const NumberField = ({ value, onCommit, accept = () => true, ...rest }) => {
  const [typed, setTyped] = useState(null);
  return (
    <input
      {...rest}
      inputMode="decimal"
      onBlur={() => setTyped(null)}
      onChange={(event) => {
        const raw = event.target.value;
        setTyped(raw);
        const next = Number(raw);
        if (raw.trim() !== "" && Number.isFinite(next) && accept(next)) onCommit(next);
      }}
      type="text"
      value={typed ?? String(value)}
    />
  );
};

// A name typed in a box: kept as it is typed, handed on only when the mod can keep it (`problemOf`
// says why not, in a line under the box), and back to the kept name once the box is left.
const NameField = ({ value, onCommit, problemOf, boxStyle, ...rest }) => {
  const [typed, setTyped] = useState(null);
  const problem = typed === null ? "" : problemOf(typed);
  return (
    <span style={{ display: "grid", gap: "0.2rem", minWidth: 0, ...boxStyle }}>
      <input
        {...rest}
        aria-invalid={problem ? true : undefined}
        onBlur={() => setTyped(null)}
        onChange={(event) => {
          setTyped(event.target.value);
          if (!problemOf(event.target.value)) onCommit(event.target.value);
        }}
        value={typed ?? value}
      />
      {problem ? <span role="alert" style={{ ...hint, color: "#fca5a5", whiteSpace: "normal" }}>{problem}</span> : null}
    </span>
  );
};
const PART_NAMES = new Set(UI_PARTS.map((part) => part.name.toLowerCase()));
// Why a name cannot be kept ("" when it can): `others` are the names it must differ from, in any case.
const nameProblem = (name, others, { sprite = false, sound = false } = {}) => {
  const wanted = String(name ?? "").trim().toLowerCase();
  if (!wanted) return "A name cannot be empty.";
  if (sprite && RESERVED_SPRITE_NAMES.has(wanted)) return "A sprite cannot be named edge, mouse, myself or random: the scripts already use those words.";
  if (!sound && PART_NAMES.has(wanted)) return "That is the name of one of the game's own buttons.";
  if (others.some((other) => String(other ?? "").trim().toLowerCase() === wanted)) return sprite ? "Another sprite already has that name." : sound ? "Another sound of this sprite already has that name." : "Another costume of this sprite already has that name.";
  return "";
};

// A sprite's name without the menu it is in ("Diplomacy: send" is "send" among Diplomacy's).
const shortName = (name) => String(name).replace(/^[^:]{1,24}: /, "");

// --- the stage's rows, read alike ---------------------------------------------------

// The names a sprite's scripts' menus offer: the mod's sprites, the game's buttons, costumes, sounds.
export const stageNames = (stage, scenarioNames = {}) => ({
  ...scenarioNames,
  sprites: [...(stage?.sprites ?? []).map((sprite) => sprite.name), ...UI_PARTS.map((part) => part.name)],
  costumes: [...new Set([...((stage?.parts ?? []).length ? [GAME_LOOK] : []), ...[...(stage?.sprites ?? []), ...(stage?.parts ?? [])].flatMap((sprite) => (sprite.costumes ?? []).map((costume) => costume.name))])],
  sounds: [...new Set([...(stage?.sprites ?? []), ...(stage?.parts ?? [])].flatMap((sprite) => (sprite.sounds ?? []).map((sound) => sound.name)))],
});

// The stage as the flag runs it: every script as the checker reads it (one that does not read yet is left out).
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

// A sprite's costumes as its tabs and its tile show them, and the one it starts in.
const costumesOf = (entry) => (entry.kind === "part" ? partCostumes(entry.row) : entry.row?.costumes ?? []);
const startOf = (entry) => startCostume(entry.row?.costume, costumesOf(entry).length);
const pictureOf = (entry) => costumesOf(entry)[startOf(entry)]?.picture ?? "";
// The middle of a part's place on the board, in the sprites' measure.
const homeOf = (box, layout) => ({ x: box[0] + box[2] / 2 - layout.width / 2, y: layout.height / 2 - (box[1] + box[3] / 2) });

// --- the stage ------------------------------------------------------------------------

const Board = ({ mod, stage, layout, selected, shownGroup, onSelect, onMoveSprite, onMovePart, trying, onLog, tall }) => {
  const boxRef = useRef(null);
  const drag = useRef(null);
  // While the sprites run: a press on one of the game's buttons drawn here is that button's click, as in a game.
  const clickSink = useRef(null);
  const [moved, setMoved] = useState([]);
  const [width, setWidth] = useState(0);
  const scale = width ? width / layout.width : 0.4;
  const preview = useMemo(() => (trying ? { id: mod.id || "mod", name: mod.name, stage: playable(stage) } : null), [trying, mod.id, mod.name, stage]);
  // The editor has no map: the world is laid flat over the board, for the sprites on the map.
  const flatMap = useMemo(() => boardMap({ width: layout.width, height: layout.height }), [layout.width, layout.height]);
  useEffect(() => {
    const node = boxRef.current;
    if (!node) return undefined;
    const measure = () => setWidth(node.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const watcher = new ResizeObserver(measure);
    watcher.observe(node);
    return () => watcher.disconnect();
  }, []);
  const kept = new Map((stage.parts ?? []).map((part) => [part.part, part]));
  const running = new Map(moved.map((part) => [part.part, part]));
  // The mark of being chosen, as wide on the board as two pixels of the page.
  const chosenStyle = { outline: `${2 / scale}px solid ${ACCENT}` };
  const unchosenStyle = { outline: "none" };
  const partsForEngine = useMemo(() => ({
    rect: (id) => {
      const part = layout.parts.find((entry) => entry.id === id);
      return part ? { ...homeOf(part.box, layout), width: part.box[2], height: part.box[3] } : null;
    },
    press: (id) => onLog(`${uiPart(id)?.name ?? id}: does its normal job.`),
  }), [layout, onLog]);

  const startDrag = (kind, key, start) => (event) => {
    if (trying) return;
    event.preventDefault();
    event.stopPropagation();
    // The board follows the pointer for the drag, wherever it goes meanwhile.
    boxRef.current?.setPointerCapture?.(event.pointerId);
    onSelect({ kind, key });
    drag.current = { kind, key, fromX: event.clientX, fromY: event.clientY, start };
  };
  const onDrag = (event) => {
    const now = drag.current;
    if (!now) return;
    const dx = Math.round((event.clientX - now.fromX) / scale);
    const dy = Math.round((event.clientY - now.fromY) / scale);
    if (!dx && !dy) return;
    if (now.kind === "sprite") onMoveSprite(now.key, now.start.x + dx, now.start.y - dy);
    else onMovePart(now.key, now.start.x + dx, now.start.y - dy);
  };
  const endDrag = () => {
    drag.current = null;
  };
  // A press on one of the game's buttons while the sprites run: its click, where it was pressed (0 0 the middle, y up).
  const pressPart = (id) => (event) => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box || !scale) return;
    clickSink.current?.({ part: id, x: (event.clientX - box.left) / scale - layout.width / 2, y: layout.height / 2 - (event.clientY - box.top) / scale });
  };
  // The board shows one of the game's screens at a time: the main screen, or the menu being worked on.
  // Of a screen the game has shown, only what it showed is drawn in place: the rest has no place yet, and is in the list.
  const known = layout.parts.some((part) => part.group === shownGroup && part.seen);
  const onBoard = (part) => (part.group === shownGroup && (part.seen || !known)) || kept.has(part.id) || (selected?.kind === "part" && selected.key === part.id);

  return (
    <div
      aria-label="The game's screen, scaled down"
      /* While the sprites run the pointer is not captured: they follow it, and its letting go, themselves. */
      onPointerDown={() => {
        if (trying) boxRef.current?.querySelector("[tabindex]")?.focus();
      }}
      onPointerLeave={endDrag}
      onPointerMove={onDrag}
      onPointerUp={endDrag}
      ref={boxRef}
      role="group"
      style={{ aspectRatio: `${layout.width} / ${layout.height}`, background: "#101014", border: `1px solid ${LINE}`, borderRadius: "10px", margin: "0 auto", maxWidth: tall ? `calc(46vh * ${layout.width / layout.height})` : "100%", overflow: "hidden", position: "relative", touchAction: "none", width: "100%" }}
    >
      <div style={{ height: layout.height, left: 0, position: "absolute", top: 0, transform: `scale(${scale})`, transformOrigin: "0 0", width: layout.width }}>
        {/* The game's own buttons, where the game puts them. */}
        {layout.parts.filter(onBoard).map((part) => {
          const row = kept.get(part.id) ?? null;
          const now = trying ? running.get(part.id) : null;
          const state = now ?? row;
          if (trying && state?.shown === false) return null;
          const chosen = selected?.kind === "part" && selected.key === part.id;
          const picture = now ? now.picture : pictureOf({ kind: "part", row });
          // Re-dressed: the mod's picture fills the part's box.
          const dressStyle = picture ? { background: `url("${picture}") center / 100% 100% no-repeat` } : { background: "rgba(40,40,46,0.92)" };
          return (
            <div
              data-no-translate=""
              key={part.id}
              data-oh-board-part={part.id}
              onPointerDown={trying ? pressPart(part.id) : startDrag("part", part.id, { x: row?.x ?? 0, y: row?.y ?? 0 })}
              style={{
                alignItems: "center",
                ...dressStyle,
                borderColor: chosen ? ACCENT : "rgba(255,255,255,0.28)",
                borderStyle: chosen ? "solid" : "dashed",
                borderWidth: picture && !chosen ? 0 : 1 / scale,
                borderRadius: 10,
                boxSizing: "border-box",
                color: "rgba(255,255,255,0.75)",
                cursor: trying ? "default" : "grab",
                display: "flex",
                fontSize: Math.max(11, 9 / scale),
                height: part.box[3],
                justifyContent: "center",
                left: part.box[0] + (state?.x ?? 0),
                lineHeight: 1.1,
                opacity: state?.shown === false ? 0.3 : 1,
                overflow: "hidden",
                padding: 2,
                position: "absolute",
                textAlign: "center",
                top: part.box[1] - (state?.y ?? 0),
                transform: `rotate(${(state?.direction ?? 90) - 90}deg) scale(${(state?.size ?? 100) / 100})`,
                width: part.box[2],
                // Drawn as the game draws it: nothing of the board's own over it but the mark of being chosen.
                ...(part.look && !picture ? { background: "none", borderWidth: 0, display: "block", ...(chosen ? chosenStyle : unchosenStyle), overflow: "visible", padding: 0 } : {}),
              }}
              title={part.name}
            >
              {picture ? "" : part.look ? <PartLook look={part.look} tint={now?.tint ?? ""} /> : part.name.replace(/ button$/, "").replace(/^[^:]+: /, "")}
            </div>
          );
        })}
        {/* The mod's sprites: where they start, or running. */}
        {trying && preview ? (
          <Suspense fallback={null}>
            <ModSprites clickSink={clickSink} keysFrom="self" live={false} mod={preview} onLog={(lines) => onLog(lines.at(-1) ?? "")} onMessage={(text) => onLog(`Message: ${text}`)} onParts={(_id, parts) => setMoved(parts)} onToGame={(text) => onLog(`To the mod's programs: ${text}`)} onToMods={(text) => onLog(`To the other mods: ${text}`)} map={flatMap} parts={partsForEngine} screen={{ width: layout.width, height: layout.height }} />
          </Suspense>
        ) : (stage.sprites ?? []).map((sprite, index) => {
          // One on the map is shown where the flat world puts its place; another, from its anchor.
          const onMap = mapPlace(sprite.map);
          const spot = onMap ? flatMap.project(onMap.lat, onMap.lon) : null;
          const at = spot ? { x: spot.x - sprite.x, y: spot.y - sprite.y } : anchorPoint(sprite.anchor, layout.width, layout.height);
          const chosen = selected?.kind === "sprite" && selected.key === index;
          const picture = pictureOf({ kind: "sprite", row: sprite });
          return (
            <div
              key={`${sprite.name}-${index}`}
              onPointerDown={startDrag("sprite", index, spot ? { x: spot.x, y: spot.y } : { x: sprite.x, y: sprite.y })}
              style={{ cursor: "grab", left: layout.width / 2 + at.x + sprite.x, opacity: sprite.shown === false ? 0.35 : 1, ...(chosen ? chosenStyle : unchosenStyle), position: "absolute", top: layout.height / 2 - (at.y + sprite.y), transform: `translate(-50%, -50%) rotate(${(sprite.direction ?? 90) - 90}deg) scale(${(sprite.size ?? 100) / 100})` }}
              title={sprite.name}
            >
              {picture ? <img alt={sprite.name} draggable={false} src={picture} style={{ display: "block" }} /> : <GameLook name="?" style={{ height: 48, width: 48 }} />}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// --- the Costumes tab ----------------------------------------------------------------

const sideList = { alignContent: "start", background: "rgba(0,0,0,0.22)", borderRight: `1px solid ${LINE}`, display: "grid", gap: "0.5rem", justifyItems: "center", overflowY: "auto", padding: "0.6rem 0.45rem" };
const sideTile = (on) => ({ background: on ? "rgba(43,193,243,0.14)" : "rgba(255,255,255,0.04)", border: `2px solid ${on ? ACCENT : "rgba(255,255,255,0.12)"}`, borderRadius: "10px", boxSizing: "border-box", color: "#f4f4f5", cursor: "pointer", display: "grid", fontFamily: "inherit", gap: "0.2rem", justifyItems: "center", padding: "0.3rem 0.2rem 0", position: "relative", width: "5.4rem" });
const tileName = (on) => ({ background: on ? ACCENT : "transparent", borderRadius: "0 0 7px 7px", boxSizing: "border-box", color: on ? "#06222c" : "rgba(255,255,255,0.8)", fontSize: "0.64rem", fontWeight: 700, overflow: "hidden", padding: "0.15rem 0.25rem", textAlign: "center", textOverflow: "ellipsis", whiteSpace: "nowrap", width: "calc(100% + 0.4rem)" });
const removeDot = { alignItems: "center", background: ACCENT, border: "2px solid #17171a", borderRadius: "999px", color: "#06222c", cursor: "pointer", display: "flex", height: "1.5rem", justifyContent: "center", padding: 0, position: "absolute", right: "-0.5rem", top: "-0.5rem", width: "1.5rem" };

const CostumesTab = ({ entry, onChange, onProblem, height, isMobile }) => {
  const fileRef = useRef(null);
  const replacing = useRef(false);
  const [colour, setColour] = useState(ACCENT);
  const [sizes, setSizes] = useState({});
  // A picture made a moment later (flipped, read from a file) is written to the costumes as they are
  // then, not as they were when it began; and to nothing once another sprite is chosen.
  const latest = useRef({ entry, onChange });
  useEffect(() => {
    latest.current = { entry, onChange };
  });
  const alive = useRef(true);
  useEffect(() => () => {
    alive.current = false;
  }, []);
  const list = costumesOf(entry);
  const current = startOf(entry);
  const chosen = list[current] ?? null;
  // The game's own look is a part's first costume: it is not one of the mod's pictures.
  const lead = entry.kind === "part" ? 1 : 0;
  const fixed = (index) => index < lead;
  const full = list.length - lead >= MOD_LIMITS.costumes;
  const rowsNow = () => costumesOf(latest.current.entry);
  const write = (next, at) => latest.current.onChange({ costumes: next.slice(lead), costume: Math.min(Math.max(at, 0), Math.max(next.length - 1, 0)) + 1 });
  const add = (picture, stem) => {
    if (!alive.current) return;
    const rows = rowsNow();
    if (rows.length - lead >= MOD_LIMITS.costumes) return;
    write([...rows, { name: freeName(rows.map((row) => row.name), stem), picture }], rows.length);
  };
  // In place of the costume `was` ({ name, picture }), wherever it stands now; a new costume when it is
  // gone, or when there was none to replace (the game's own look).
  const swap = (picture, was, stem) => {
    if (!alive.current) return;
    const rows = rowsNow();
    const at = was ? rows.findIndex((row, index) => !fixed(index) && row.name === was.name && row.picture === was.picture) : -1;
    if (at >= 0) write(rows.map((row, index) => (index === at ? { ...row, picture } : row)), at);
    else add(picture, stem);
  };
  const replaceable = chosen && !fixed(current) ? chosen : null;
  const flip = (way) => {
    const was = replaceable;
    if (was?.picture) void redrawAsPng(was.picture, { flip: way }).then((picture) => swap(picture, was, was.name), (error) => onProblem(error.message));
  };
  useEffect(() => {
    let alive = true;
    for (const row of list) {
      if (!row.picture || sizes[row.picture]) continue;
      void loadImage(row.picture).then((image) => alive && setSizes((before) => ({ ...before, [row.picture]: `${image.naturalWidth} x ${image.naturalHeight}` })), () => {});
    }
    return () => {
      alive = false;
    };
  }, [list, sizes]);
  return (
    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "6.6rem minmax(0, 1fr)", height: isMobile ? "auto" : height, minHeight: 0 }}>
      <div style={{ ...sideList, ...(isMobile ? { borderBottom: `1px solid ${LINE}`, borderRight: "none", display: "flex", overflowX: "auto" } : {}) }}>
        {list.map((row, index) => (
          <div key={`${row.name}-${index}`} style={{ flex: "0 0 auto", position: "relative" }}>
            <button aria-label={`Costume ${index + 1}: ${row.name}`} aria-pressed={index === current} onClick={() => write(list, index)} style={sideTile(index === current)} type="button">
              <span style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.6rem", fontWeight: 700, left: "0.3rem", position: "absolute", top: "0.15rem" }}>{index + 1}</span>
              <Thumb look={entry.look} name={entry.name} picture={row.picture} />
              <span data-no-translate="" style={tileName(index === current)}>{row.name}</span>
            </button>
            {index === current && !fixed(index) && list.length - lead > (entry.kind === "part" ? 0 : 1) ? (
              <button aria-label={`Delete the costume ${row.name}`} onClick={() => write(list.filter((_, at) => at !== index), index - 1)} style={removeDot} type="button"><Glyph d={TRASH} size={12} /></button>
            ) : null}
          </div>
        ))}
      </div>
      <div style={{ display: "grid", gap: "0.6rem", gridTemplateRows: "auto auto minmax(0, 1fr)", minHeight: 0, padding: "0.7rem" }}>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          <span style={label}>Costume</span>
          <NameField aria-label="The costume's name" boxStyle={{ maxWidth: "11rem" }} data-no-translate="" disabled={!chosen || fixed(current)} key={current} maxLength={MOD_LIMITS.partName} onCommit={(name) => write(list.map((row, at) => (at === current ? { ...row, name } : row)), current)} problemOf={(name) => nameProblem(name, list.filter((_, at) => at !== current).map((row) => row.name))} style={{ ...input, opacity: fixed(current) ? 0.6 : 1 }} value={chosen?.name ?? ""} />
          <button onClick={() => { replacing.current = true; fileRef.current?.click(); }} style={accentButton} type="button">Replace the picture…</button>
          <button disabled={!chosen?.picture} onClick={() => flip("across")} style={button} type="button">Flip across</button>
          <button disabled={!chosen?.picture} onClick={() => flip("down")} style={button} type="button">Flip down</button>
        </div>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          <span style={label}>New costume</span>
          <button disabled={full} onClick={() => { replacing.current = false; fileRef.current?.click(); }} style={button} type="button">From a picture…</button>
          <button disabled={full} onClick={() => add(shapePicture("button", colour), "button")} style={button} type="button">Rounded button</button>
          <button disabled={full} onClick={() => add(shapePicture("square", colour), "square")} style={button} type="button">Square</button>
          <button disabled={full} onClick={() => add(shapePicture("circle", colour), "circle")} style={button} type="button">Circle</button>
          <ColorPicker aria-label="The shapes' colour" onChange={(next) => setColour(next)} style={{ background: "transparent", border: "none", height: "2rem", padding: 0, width: "2.4rem" }} value={colour} />
        </div>
        <div style={{ ...CHECKS, alignItems: "center", border: `1px solid ${LINE}`, borderRadius: "10px", display: "flex", flexDirection: "column", gap: "0.5rem", justifyContent: "center", minHeight: isMobile ? "14rem" : 0, overflow: "hidden", padding: "1rem" }}>
          {chosen?.picture
            ? <img alt={chosen.name} src={chosen.picture} style={{ maxHeight: "100%", maxWidth: "100%", minHeight: 0, objectFit: "contain" }} />
            : chosen
              ? <>{entry.look ? <PartLook fit={{ height: 260, most: 2, width: 520 }} look={entry.look} style={{ maxWidth: "100%" }} /> : <GameLook name={entry.name} style={{ fontSize: "0.9rem", height: "5rem", width: "11rem" }} />}<div style={{ ...hint, textAlign: "center" }}>The look the game gives it. Replace the picture to give it one of yours.</div></>
              : <div style={hint}>No costume yet.</div>}
          {chosen?.picture && sizes[chosen.picture] ? <div data-no-translate="" style={hint}>{sizes[chosen.picture]}</div> : null}
        </div>
      </div>
      <input
        accept={acceptFor("image/png,image/jpeg,image/gif,image/webp")}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          const was = replacing.current ? replaceable : null;
          const replace = replacing.current;
          if (file) void fileAsPicture(file).then((picture) => (replace ? swap(picture, was, stemOf(file, "costume")) : add(picture, stemOf(file, "costume"))), (error) => onProblem(error.message));
        }}
        ref={fileRef}
        type="file"
      />
    </div>
  );
};

// --- the Sounds tab ------------------------------------------------------------------

// A sound's shape: how loud it is along its length, as 160 heights from 0 to 1, and how long it lasts.
const shapeOfSound = async (sound) => {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Context) return null;
  const context = new Context();
  try {
    const bytes = await (await fetch(sound)).arrayBuffer();
    const audio = await context.decodeAudioData(bytes);
    const data = audio.getChannelData(0);
    const span = Math.max(1, Math.floor(data.length / 160));
    const heights = [];
    for (let at = 0; at < 160; at += 1) {
      let most = 0;
      for (let index = at * span; index < Math.min(data.length, (at + 1) * span); index += Math.max(1, Math.floor(span / 64))) most = Math.max(most, Math.abs(data[index]));
      heights.push(most);
    }
    return { heights, seconds: audio.duration };
  } catch {
    return null;
  } finally {
    void context.close?.();
  }
};

const SoundsTab = ({ entry, onChange, onProblem, height, isMobile }) => {
  const fileRef = useRef(null);
  const playing = useRef(null);
  const [at, setAt] = useState(0);
  const [shapes, setShapes] = useState({});
  const list = useMemo(() => entry.row?.sounds ?? [], [entry.row]);
  // A sound read from a file a moment later joins the sounds as they are then (and none once another sprite is chosen).
  const latest = useRef({ list, onChange });
  useEffect(() => {
    latest.current = { list, onChange };
  });
  const alive = useRef(true);
  useEffect(() => () => {
    alive.current = false;
  }, []);
  const current = Math.min(at, Math.max(list.length - 1, 0));
  const chosen = list[current] ?? null;
  const shape = chosen ? shapes[chosen.sound] : null;
  useEffect(() => {
    let alive = true;
    for (const row of list) {
      if (shapes[row.sound] !== undefined) continue;
      void shapeOfSound(row.sound).then((made) => alive && setShapes((before) => ({ ...before, [row.sound]: made })));
    }
    return () => {
      alive = false;
    };
  }, [list, shapes]);
  useEffect(() => () => playing.current?.pause(), []);
  const play = () => {
    playing.current?.pause();
    if (!chosen) return;
    playing.current = new Audio(chosen.sound);
    void playing.current.play().catch(() => {});
  };
  const outline = shape
    ? `M0 50 ${shape.heights.map((value, index) => `L${(index / 159) * 320} ${50 - Math.min(1, value) * 46}`).join(" ")} L320 50 ${[...shape.heights].reverse().map((value, index) => `L${((159 - index) / 159) * 320} ${50 + Math.min(1, value) * 46}`).join(" ")} Z`
    : "";
  return (
    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "6.6rem minmax(0, 1fr)", height: isMobile ? "auto" : height, minHeight: 0 }}>
      <div style={{ ...sideList, ...(isMobile ? { borderBottom: `1px solid ${LINE}`, borderRight: "none", display: "flex", overflowX: "auto" } : {}) }}>
        {list.map((row, index) => (
          <div key={`${row.name}-${index}`} style={{ flex: "0 0 auto", position: "relative" }}>
            <button aria-label={`Sound ${index + 1}: ${row.name}`} aria-pressed={index === current} onClick={() => setAt(index)} style={sideTile(index === current)} type="button">
              <span style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.6rem", fontWeight: 700, left: "0.3rem", position: "absolute", top: "0.15rem" }}>{index + 1}</span>
              <span style={{ alignItems: "center", color: index === current ? ACCENT : "rgba(255,255,255,0.7)", display: "flex", height: "3rem", justifyContent: "center" }}><Glyph d="M4 10v4h4l5 4V6L8 10H4zm12.500-1.500a5 5 0 0 1 0 7M19 6a9 9 0 0 1 0 12" size={26} /></span>
              <span data-no-translate="" style={tileName(index === current)}>{row.name}</span>
            </button>
            {index === current ? (
              <button aria-label={`Delete the sound ${row.name}`} onClick={() => { onChange({ sounds: list.filter((_, place) => place !== index) }); setAt(Math.max(0, index - 1)); }} style={removeDot} type="button"><Glyph d={TRASH} size={12} /></button>
            ) : null}
          </div>
        ))}
        <button disabled={list.length >= MOD_LIMITS.sounds} onClick={() => fileRef.current?.click()} style={{ ...accentButton, flex: "0 0 auto", width: "5.4rem" }} type="button">Add…</button>
      </div>
      <div style={{ alignContent: "start", display: "grid", gap: "0.7rem", padding: "0.7rem" }}>
        {chosen ? (
          <>
            <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
              <span style={label}>Sound</span>
              <NameField aria-label="The sound's name" boxStyle={{ maxWidth: "12rem" }} data-no-translate="" key={current} maxLength={MOD_LIMITS.partName} onCommit={(name) => onChange({ sounds: list.map((row, place) => (place === current ? { ...row, name } : row)) }, { pick: "sound", from: chosen.name, to: name })} problemOf={(name) => nameProblem(name, list.filter((_, place) => place !== current).map((row) => row.name), { sound: true })} style={input} value={chosen.name} />
              {shape ? <span data-no-translate="" style={hint}>{`${shape.seconds.toFixed(2)} s`}</span> : null}
            </div>
            <div style={{ background: "rgba(43,193,243,0.07)", border: "1px solid rgba(43,193,243,0.3)", borderRadius: "10px", height: isMobile ? "8rem" : "13rem", overflow: "hidden" }}>
              {outline ? <svg aria-hidden="true" height="100%" preserveAspectRatio="none" viewBox="0 0 320 100" width="100%"><path d={outline} fill="rgba(43,193,243,0.45)" stroke={ACCENT} strokeWidth="0.6" vectorEffect="non-scaling-stroke" /></svg> : null}
            </div>
            <div><button aria-label={`Play ${chosen.name}`} onClick={play} style={{ ...accentButton, borderRadius: "999px", height: "2.8rem", padding: 0, width: "2.8rem" }} type="button"><Glyph d={PLAY} fill="currentColor" size={18} /></button></div>
          </>
        ) : <div style={hint}>No sounds yet. Add an MP3, WAV or Ogg file, and the sprite's scripts can play it.</div>}
      </div>
      <input
        accept={acceptFor("audio/mpeg,audio/wav,audio/ogg,.mp3,.wav,.ogg")}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            void fileAsSound(file).then((sound) => {
              if (!alive.current) return;
              const rows = latest.current.list;
              if (rows.length >= MOD_LIMITS.sounds) return;
              latest.current.onChange({ sounds: [...rows, { name: freeName(rows.map((row) => row.name), stemOf(file, "sound")), sound }] });
              setAt(rows.length);
            }, (error) => onProblem(error.message));
          }
        }}
        ref={fileRef}
        type="file"
      />
    </div>
  );
};

// --- the whole tab --------------------------------------------------------------------

const tabStyle = (on) => ({ alignItems: "center", background: on ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.02)", border: `1px solid ${LINE}`, borderBottom: "none", borderRadius: "12px 12px 0 0", color: on ? ACCENT : "rgba(255,255,255,0.65)", cursor: "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.8rem", fontWeight: 700, gap: "0.35rem", marginRight: "-1px", minHeight: "2.3rem", padding: "0 1rem" });
const spriteTile = (on) => ({ ...sideTile(on), width: "4.9rem" });
const numberBox = { ...input, padding: "0.3rem 0.5rem", textAlign: "center", width: "4.4rem" };

// `memory`: the mod editor's (stageEdits.js createEditorMemory), kept while it is open, so the drafts
// of the sprites' scripts outlive a switch to another section of the mod.
export const StageSection = ({ mod, set, scenarioNames, memory = null }) => {
  const isMobile = useIsMobile();
  const stage = mod.stage ?? null;
  // The look the game ships with, for what this device's own game has not shown yet.
  const [shipped, setShipped] = useState(null);
  useEffect(() => {
    // From now on this device's games note where their buttons stand and how they look, for this board.
    noteBoardOpened();
    let alive = true;
    void import("../../../runtime/ui/defaultPartLooks.json").then((module) => alive && setShipped(readShippedLooks(module.default)), () => {});
    return () => {
      alive = false;
    };
  }, []);
  const layout = useMemo(() => boardLayout(shipped), [shipped]);
  const placed = useMemo(() => new Map(layout.parts.map((part) => [part.id, part])), [layout]);
  const [selected, setSelected] = useState({ kind: "sprite", key: 0 });
  const [tab, setTab] = useState("code");
  const [group, setGroup] = useState(SCREEN_GROUP);
  const [find, setFind] = useState("");
  const [trying, setTrying] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [problem, setProblem] = useState("");
  const [log, setLog] = useState([]);
  const names = useMemo(() => stageNames(stage, scenarioNames), [stage, scenarioNames]);
  // Each sprite's editors are its own: a key that stays with the sprite whatever its place in the list
  // (kept here, never in the mod), and a count for each game part put back as the game made it, so an
  // editor never shows one sprite's scripts and writes them into another's.
  // (Kept in the mod editor's memory: see `memory`. Text of the Code tab that does not read yet, by
  // editor, is kept there too while another sprite, tab or section is open.)
  const ownMemory = useRef(null);
  if (!memory && !ownMemory.current) ownMemory.current = createEditorMemory();
  const kept = memory ?? ownMemory.current;
  if (!stage) {
    return (
      <div style={{ ...pane, display: "grid", gap: "0.6rem", justifyItems: "start", padding: "0.85rem" }}>
        <div style={title}>Sprites on the game's screen</div>
        <div style={hint}>A mod can put sprites of its own on the game's screen: pictures with scripts. A button is a sprite; a menu is a sprite a button shows; a mini-game is sprites that move. Every button and menu of the game is a sprite too: move it, hide it, change its picture or change what it does.</div>
        <button onClick={() => { kept.forgetStage(); set({ stage: blankStage() }); }} style={accentButton} type="button">Give this mod sprites</button>
      </div>
    );
  }
  // A change of the stage; `renamed` ({ pick, from, to }): a sprite or a sound renamed, which every
  // script that names it follows (stageRenames.js).
  const setStage = (patch, renamed = null) => {
    const next = { ...stage, ...patch };
    set({ stage: renamed ? renameInStage(next, renamed.pick, renamed.from, renamed.to) : next });
  };
  const sprites = stage.sprites ?? [];
  const parts = stage.parts ?? [];
  const freshId = () => {
    kept.lastId += 1;
    return kept.lastId;
  };
  // The sprites changed other than here (another mod opened, a file read): every one is an editor anew.
  if (kept.spriteIds.length !== sprites.length) kept.spriteIds = sprites.map(() => freshId());
  // (The keys of the drafts of this board start "stage:", so taking the sprites away forgets them all.)
  const editorKey = (row) => (row.kind === "sprite" ? `stage:sprite-${kept.spriteIds[row.key]}` : row.kind === "part" ? `stage:part-${row.key}-${kept.partVersions.get(row.key) ?? 0}` : "stage:screen");
  const draftOf = (key) => kept.draftOf(key);
  const setSprite = (index, patch, renamed = null) => setStage({ sprites: sprites.map((row, at) => (at === index ? { ...row, ...patch } : row)) }, renamed);
  // A game button the mod has not touched yet becomes one of its parts when first changed: only when
  // the change makes it differ from the game's own (stageEdits.js partsWith).
  const setPart = (id, patch, renamed = null) => {
    const next = partsWith(parts, id, patch);
    if (next !== parts || renamed) setStage({ parts: next }, renamed);
  };

  // Every sprite, read alike: the mod's own, then the game's.
  const spriteEntry = (row, index) => ({ kind: "sprite", key: index, name: row.name, row });
  const partEntry = (part) => ({ kind: "part", key: part.id, name: part.name, group: part.group, box: placed.get(part.id)?.box ?? part.box, look: placed.get(part.id)?.look ?? null, row: parts.find((row) => row.part === part.id) ?? null });
  const entry = selected.kind === "sprite"
    ? (sprites[selected.key] ? spriteEntry(sprites[selected.key], selected.key) : null)
    : selected.kind === "part" && uiPart(selected.key) ? partEntry(uiPart(selected.key)) : null;
  const change = (patch, renamed = null) => {
    if (!entry) return;
    if (entry.kind === "sprite") setSprite(entry.key, patch, renamed);
    else setPart(entry.key, patch, renamed);
  };
  const wanted = find.trim().toLowerCase();
  const found = [
    ...sprites.map(spriteEntry),
    ...UI_PARTS.filter((part) => (wanted ? true : part.group === group || parts.some((row) => row.part === part.id))).map(partEntry),
  ].filter((row) => !wanted || row.name.toLowerCase().includes(wanted));
  const listed = found.slice(0, 240);
  const more = found.length - listed.length;
  const isChosen = (row) => selected.kind === row.kind && selected.key === row.key;
  const pick = (row) => setSelected({ kind: row.kind, key: row.key });

  // Where the chosen sprite is on the board (0 0 the middle, y up), whatever it is measured from.
  const origin = !entry ? { x: 0, y: 0 } : entry.kind === "sprite" ? anchorPoint(entry.row.anchor, layout.width, layout.height) : homeOf(entry.box, layout);
  const value = (key, fallback) => entry?.row?.[key] ?? fallback;
  const shown = value("shown", true) !== false;
  const number = (key, from = 0) => (next) => change({ [key]: next - from });
  // The chosen sprite's place on the map, or null for one of the screen (one of the game's own never is).
  const onMap = entry?.kind === "sprite" ? mapPlace(entry.row.map) : null;
  const place = (key, low, high) => (next) => change({ map: { ...onMap, [key]: Math.max(low, Math.min(high, next)) } });
  const stayBy = (next) => {
    if (next === ON_THE_MAP) {
      // Onto the map where it stands on the board (the world laid flat over it).
      const at = boardMap({ width: layout.width, height: layout.height }).unproject(origin.x + entry.row.x, origin.y + entry.row.y);
      change({ map: { lat: Math.round((at?.lat ?? 0) * 100) / 100, lon: Math.round((at?.lon ?? 0) * 100) / 100, altitude: 0 } });
      return;
    }
    const to = anchorPoint(next, layout.width, layout.height);
    // Off the map it stays where the board showed it.
    const from = onMap ? boardMap({ width: layout.width, height: layout.height }).project(onMap.lat, onMap.lon) : { x: origin.x + entry.row.x, y: origin.y + entry.row.y };
    const { map: _left, ...rest } = entry.row;
    setSprite(entry.key, { ...rest, map: undefined, anchor: next, x: Math.round(from.x - to.x), y: Math.round(from.y - to.y) });
  };

  const addSprite = () => {
    const name = freeName([...sprites.map((row) => row.name), ...UI_PARTS.map((part) => part.name)], "Sprite");
    kept.spriteIds = [...kept.spriteIds, freshId()];
    setStage({ sprites: [...sprites, { name, anchor: "center", x: 0, y: 0, size: 100, direction: 90, shown: true, costumes: [{ name: "button", picture: shapePicture("button", ACCENT) }], costume: 1, sounds: [], program: EMPTY_PROGRAM }] });
    setSelected({ kind: "sprite", key: sprites.length });
  };
  const remove = (row) => {
    kept.drafts.delete(editorKey(row));
    if (row.kind === "sprite") {
      kept.spriteIds = kept.spriteIds.filter((_, at) => at !== row.key);
      setStage({ sprites: sprites.filter((_, at) => at !== row.key) });
      setSelected({ kind: "sprite", key: Math.max(0, row.key - 1) });
    } else {
      // Put back as the game made it: its editor opens on the game's own script again.
      kept.partVersions.set(row.key, (kept.partVersions.get(row.key) ?? 0) + 1);
      setStage({ parts: parts.filter((kept) => kept.part !== row.key) });
    }
  };
  const screenProgram = stage.programs?.[0] ?? null;
  const note = (line) => line && setLog((rows) => [...rows.slice(-5), line]);
  const height = "max(30rem, calc(100vh - 17rem))";
  const onScreen = selected.kind === "screen";

  const tabs = (
    <div role="tablist" aria-label="The parts of a sprite" style={{ display: "flex", paddingLeft: "0.4rem" }}>
      <button aria-selected={tab === "code" || onScreen} onClick={() => setTab("code")} role="tab" style={tabStyle(tab === "code" || onScreen)} type="button">Code</button>
      <button aria-selected={tab === "costumes" && !onScreen} disabled={onScreen || !entry} onClick={() => setTab("costumes")} role="tab" style={{ ...tabStyle(tab === "costumes" && !onScreen), opacity: onScreen || !entry ? 0.45 : 1 }} type="button">Costumes</button>
      <button aria-selected={tab === "sounds" && !onScreen} disabled={onScreen || !entry} onClick={() => setTab("sounds")} role="tab" style={{ ...tabStyle(tab === "sounds" && !onScreen), opacity: onScreen || !entry ? 0.45 : 1 }} type="button">Sounds</button>
    </div>
  );

  const work = (
    <div style={{ ...pane, borderRadius: "0 12px 12px 12px", minWidth: 0, overflow: "hidden" }}>
      {onScreen ? (
        <div style={{ padding: "0.6rem" }}>
          <div style={{ ...hint, marginBottom: "0.5rem" }}>The screen's own scripts belong to no sprite: they hear every trigger, and name the sprites they move.</div>
          <Suspense fallback={<div style={hint}>Opening the editor…</div>}>
            <ProgramEditor draft={draftOf("stage:screen")} height={height} key="stage:screen" kind="stage" names={names} onChange={(report) => setStage({ programs: [{ id: screenProgram?.id ?? "screen", name: screenProgram?.name ?? "Screen", program: report.program }] })} program={screenProgram?.program ?? EMPTY_PROGRAM} />
          </Suspense>
        </div>
      ) : !entry ? (
        <div style={{ ...hint, padding: "1.2rem" }}>Add a sprite, or choose one of the game's own, to give it scripts, costumes and sounds.</div>
      ) : tab === "costumes" ? (
        <CostumesTab entry={entry} height={height} isMobile={isMobile} key={editorKey(entry)} onChange={change} onProblem={setProblem} />
      ) : tab === "sounds" ? (
        <SoundsTab entry={entry} height={height} isMobile={isMobile} key={editorKey(entry)} onChange={change} onProblem={setProblem} />
      ) : (
        <div style={{ padding: "0.6rem" }}>
          <Suspense fallback={<div style={hint}>Opening the editor…</div>}>
            <ProgramEditor draft={draftOf(editorKey(entry))} height={height} key={editorKey(entry)} kind="stage" names={names} onChange={(report) => change({ program: report.program })} program={entry.row?.program ?? (entry.kind === "part" ? DEFAULT_PART_PROGRAM : EMPTY_PROGRAM)} />
          </Suspense>
        </div>
      )}
    </div>
  );

  const stagePane = (
    <div style={{ display: "grid", gap: "0.4rem" }}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.4rem" }}>
        <button aria-label="Run the sprites" aria-pressed={trying} onClick={() => { setLog([]); setTrying(true); setRunKey((key) => key + 1); }} style={{ ...iconButton, ...(trying ? { background: "rgba(43,193,243,0.16)", borderColor: "rgba(43,193,243,0.5)" } : {}), color: ACCENT }} title="Run the sprites" type="button"><Glyph d={FLAG} size={18} /></button>
        <button aria-label="Stop" disabled={!trying} onClick={() => setTrying(false)} style={{ ...iconButton, color: "#f87171", opacity: trying ? 1 : 0.45 }} title="Stop" type="button"><Glyph d="M8 3h8l5 5v8l-5 5H8l-5-5V8z" fill="currentColor" size={16} /></button>
        <span style={{ ...hint, minWidth: 0 }}>{trying ? "Running: click the stage, then use the keys." : layout.measured ? "Drag anything to where it starts." : "Drag anything to where it starts. Open a game once and this shows your own game's layout."}</span>
      </div>
      <Board
        key={trying ? `run-${runKey}` : "edit"}
        layout={layout}
        mod={mod}
        onLog={note}
        onMovePart={(id, x, y) => setPart(id, { x, y })}
        onMoveSprite={(index, x, y) => {
          // One on the map is dragged across the flat world: its latitude and longitude change.
          const onMap = mapPlace(sprites[index]?.map);
          const half = { x: layout.width / 2, y: layout.height / 2 };
          if (!onMap) setSprite(index, { x, y });
          else setSprite(index, { map: { ...onMap, lat: Math.round(Math.max(-90, Math.min(90, (y / half.y) * 90)) * 100) / 100, lon: Math.round(Math.max(-180, Math.min(180, (x / half.x) * 180)) * 100) / 100 } });
        }}
        onSelect={setSelected}
        selected={selected}
        shownGroup={entry?.kind === "part" ? entry.group : group}
        stage={stage}
        tall={isMobile}
        trying={trying}
      />
      {log.length ? <ul aria-live="polite" style={{ ...hint, margin: 0, paddingLeft: "1.1rem" }}>{log.map((row, index) => <li data-no-translate="" key={`${index}-${row}`}>{row}</li>)}</ul> : null}
    </div>
  );

  const spritePane = (
    <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "minmax(0, 1fr) 4.6rem" }}>
      <div style={{ ...pane, minWidth: 0 }}>
        <div style={{ alignItems: "center", borderBottom: `1px solid ${LINE}`, display: "flex", flexWrap: "wrap", gap: "0.45rem 0.6rem", padding: "0.6rem" }}>
          <label style={{ alignItems: "center", display: "flex", flex: "1 1 11rem", gap: "0.4rem", minWidth: 0 }}>
            <span style={label}>Sprite</span>
            <NameField boxStyle={{ flex: 1 }} data-no-translate="" disabled={entry?.kind !== "sprite"} key={entry ? editorKey(entry) : "none"} maxLength={MOD_LIMITS.partName} onCommit={(name) => change({ name }, entry?.kind === "sprite" ? { pick: "sprite", from: entry.name, to: name } : null)} problemOf={(name) => nameProblem(name, sprites.filter((_, at) => !(entry?.kind === "sprite" && at === entry.key)).map((row) => row.name), { sprite: true })} style={{ ...input, opacity: entry ? 1 : 0.5 }} value={entry?.name ?? ""} />
          </label>
          {onMap ? (
            <>
              <label style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}><span style={label}>Latitude</span><NumberField onCommit={place("lat", -90, 90)} style={numberBox} value={onMap.lat} /></label>
              <label style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}><span style={label}>Longitude</span><NumberField onCommit={place("lon", -180, 180)} style={numberBox} value={onMap.lon} /></label>
              <label style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}><span style={label}>Altitude (km)</span><NumberField accept={(next) => next >= 0} onCommit={place("altitude", 0, MAX_ALTITUDE_KM)} style={numberBox} value={onMap.altitude} /></label>
            </>
          ) : (
            <>
              <label style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}><span style={label}>x</span><NumberField disabled={!entry} onCommit={number("x", origin.x)} style={numberBox} value={Math.round(origin.x + value("x", 0))} /></label>
              <label style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}><span style={label}>y</span><NumberField disabled={!entry} onCommit={number("y", origin.y)} style={numberBox} value={Math.round(origin.y + value("y", 0))} /></label>
            </>
          )}
          <div style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}>
            <span style={label}>Show</span>
            <span style={{ display: "inline-flex" }}>
              <button aria-label="Shown at first" aria-pressed={shown} disabled={!entry} onClick={() => change({ shown: true })} style={{ ...iconButton, borderRadius: "10px 0 0 10px", color: shown ? ACCENT : "rgba(255,255,255,0.5)", ...(shown ? { background: "rgba(43,193,243,0.16)" } : {}) }} title="Shown at first" type="button"><Glyph d={EYE} /></button>
              <button aria-label="Hidden at first" aria-pressed={!shown} disabled={!entry} onClick={() => change({ shown: false })} style={{ ...iconButton, borderLeft: "none", borderRadius: "0 10px 10px 0", color: shown ? "rgba(255,255,255,0.5)" : ACCENT, ...(shown ? {} : { background: "rgba(43,193,243,0.16)" }) }} title="Hidden at first" type="button"><Glyph d={EYE_OFF} /></button>
            </span>
          </div>
          <label style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}><span style={label}>Size</span><NumberField accept={(next) => next > 0} disabled={!entry} onCommit={(next) => change({ size: next })} style={numberBox} value={value("size", 100)} /></label>
          <label style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}><span style={label}>Direction</span><NumberField disabled={!entry} onCommit={(next) => change({ direction: next })} style={numberBox} value={value("direction", 90)} /></label>
          {entry?.kind === "sprite" ? (
            <label style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}>
              <span style={label}>Stays by</span>
              <select onChange={(event) => stayBy(event.target.value)} style={{ ...input, width: "8.2rem" }} value={onMap ? ON_THE_MAP : entry.row.anchor || "center"}>
                {ANCHORS.map((anchor) => <option key={anchor} value={anchor}>{ANCHOR_TEXT[anchor]}</option>)}
                <option value={ON_THE_MAP}>On the map</option>
              </select>
            </label>
          ) : null}
          {onMap ? <div style={{ ...hint, flex: "1 1 100%" }}>On the map: it goes with the game's map, flat or globe. Here the world is laid flat over the stage, and what scripts draw on the map shows only in a game.</div> : null}
          {entry?.kind === "part" && isReservedPart(entry.key) ? <div style={{ ...hint, flex: "1 1 100%" }}>This is the player's way out of the game: a mod cannot hide, move, re-dress or reprogram it, and no sprite covers it.</div> : null}
        </div>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem", padding: "0.5rem 0.6rem 0" }}>
          <input aria-label="Find a sprite" onChange={(event) => setFind(event.target.value)} placeholder="Find a sprite" style={{ ...input, flex: "1 1 8rem", width: "auto" }} value={find} />
          <select aria-label="Which of the game's sprites to list" onChange={(event) => setGroup(event.target.value)} style={{ ...input, flex: "1 1 9rem", width: "auto" }} value={group}>
            {GROUPS.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
        <div style={{ alignContent: "start", display: "flex", flexWrap: "wrap", gap: "0.7rem 0.55rem", maxHeight: isMobile ? "15rem" : "max(11rem, calc(100vh - 44rem))", overflowY: "auto", padding: "0.8rem 0.7rem" }}>
          {listed.map((row) => (
            <div key={`${row.kind}-${row.key}`} style={{ position: "relative" }}>
              <button aria-pressed={isChosen(row)} onClick={() => pick(row)} style={spriteTile(isChosen(row))} title={row.name} type="button">
                <Thumb look={row.look} name={shortName(row.name)} picture={pictureOf(row)} />
                <span data-no-translate="" style={tileName(isChosen(row))}>{shortName(row.name)}</span>
              </button>
              {isChosen(row) && (row.kind === "sprite" || row.row) ? (
                <button aria-label={row.kind === "sprite" ? `Delete the sprite ${row.name}` : `Put ${row.name} back as the game made it`} onClick={() => remove(row)} style={removeDot} title={row.kind === "sprite" ? "Delete" : "Put it back as the game made it"} type="button"><Glyph d={TRASH} size={12} /></button>
              ) : null}
              {row.kind === "part" && row.row && !isChosen(row) ? <span aria-hidden="true" style={{ background: ACCENT, borderRadius: "999px", height: "0.5rem", position: "absolute", right: "0.3rem", top: "0.3rem", width: "0.5rem" }} /> : null}
            </div>
          ))}
          <button disabled={sprites.length >= MOD_LIMITS.sprites} onClick={addSprite} style={{ ...accentButton, borderRadius: "10px", height: "4.6rem", width: "4.9rem" }} type="button">Add a sprite</button>
          {more > 0 ? <div style={{ ...hint, flex: "1 1 100%" }}>{`${more} more — narrow the search`}</div> : null}
        </div>
      </div>
      <button aria-pressed={onScreen} onClick={() => setSelected({ kind: "screen", key: 0 })} style={{ ...pane, alignContent: "start", background: onScreen ? "rgba(43,193,243,0.14)" : pane.background, borderColor: onScreen ? ACCENT : LINE, color: "#f4f4f5", cursor: "pointer", display: "grid", fontFamily: "inherit", gap: "0.4rem", justifyItems: "center", padding: "0.6rem 0.3rem" }} title="The screen's own scripts" type="button">
        <span style={{ fontSize: "0.72rem", fontWeight: 700 }}>Screen</span>
        <span style={{ background: "#101014", border: `2px solid ${onScreen ? ACCENT : LINE}`, borderRadius: "6px", height: "2.1rem", width: "3.4rem" }} />
        <span style={{ ...hint, fontSize: "0.62rem", lineHeight: 1.25 }}>Scripts of no sprite</span>
      </button>
    </div>
  );

  return (
    <div style={{ display: "grid", gap: "0.6rem" }}>
      {problem ? <div role="alert" style={{ ...hint, color: "#fca5a5" }}>{problem}</div> : null}
      {isMobile ? (
        <>
          {stagePane}
          {spritePane}
          <div>{tabs}{work}</div>
        </>
      ) : (
        <div style={{ alignItems: "start", display: "grid", gap: "0.7rem", gridTemplateColumns: "minmax(0, 1.55fr) minmax(19rem, 1fr)" }}>
          <div style={{ minWidth: 0 }}>{tabs}{work}</div>
          <div style={{ display: "grid", gap: "0.6rem", minWidth: 0 }}>{stagePane}{spritePane}</div>
        </div>
      )}
      <div>
        <button onClick={() => { if (window.confirm("Take this mod's sprites away, with their pictures, sounds and scripts, and put the game's buttons back?")) { kept.forgetStage(); set({ stage: null }); } }} style={dangerButton} type="button">Take the sprites away</button>
      </div>
    </div>
  );
};
