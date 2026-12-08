/*! Open Historia — the mod editor's Stage and Interface © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "The mod creation places should have a Scratch sort of thing where you can
// actually test the mod interaction stuff in a window. You should be able to
// add sprites and stuff" (the owner, 2026-12-03).
//
//   Stage       Try it (the stage, played right here: StageView.jsx), the
//               sprites and their costumes, the backdrops, and the stage's
//               programs (as blocks or as text, kind "stage").
//   Interface   the mod's buttons and menus on the game's screen.
//
// A picture a player adds is drawn once into a canvas and kept as the PNG the
// canvas makes of it (at most 1024 pixels a side): whatever the file was, the
// mod keeps only pixels (language/mods.js modPictureOf). Quick shapes (a
// square, a circle) are drawn the same way, for trying things without a file.

import React, { Suspense, lazy, useMemo, useRef, useState } from "react";
import { ACHIEVEMENT_ICONS } from "../../../runtime/achievements/definitions.js";
import { checkProgram } from "../../../runtime/language/check.js";
import { MOD_LIMITS, modPictureOf } from "../../../runtime/language/mods.js";
import { useIsMobile } from "../../../runtime/useIsMobile.js";
import { acceptFor } from "../../../runtime/fileAccept.js";
import ColorPicker from "../../../runtime/ColorPicker.jsx";
import { AchievementIcon } from "../achievements/achievementIcons.jsx";

const ProgramEditor = lazy(() => import("../../../Editor/language/ProgramEditor.jsx"));
const StageView = lazy(() => import("../programs/StageView.jsx"));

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

const Field = ({ name, children }) => (
  <label style={{ display: "block" }}>
    <span style={label}>{name}</span>
    {children}
  </label>
);

export const blankStage = () => ({ width: 480, height: 360, backdrops: [], sprites: [], programs: [{ id: "stage", name: "Stage", program: { format: "oh-stage-program", version: 1, variables: [], scripts: [] } }] });
const freeName = (taken, stem) => {
  const lower = new Set(taken.map((name) => String(name).toLowerCase()));
  if (!lower.has(stem.toLowerCase())) return stem;
  for (let index = 2; index < 500; index += 1) if (!lower.has(`${stem} ${index}`.toLowerCase())) return `${stem} ${index}`;
  return `${stem} ${Date.now().toString(36)}`;
};
const freeId = (taken, stem) => {
  for (let index = 1; index < 200; index += 1) if (!taken.includes(`${stem}-${index}`)) return `${stem}-${index}`;
  return `${stem}-${Date.now().toString(36)}`;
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
const fileAsPicture = (file) => new Promise((resolve, reject) => {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file?.type ?? "")) {
    reject(new Error("Pictures can be PNG, JPEG, GIF or WebP files."));
    return;
  }
  const reader = new FileReader();
  reader.onload = () => redrawAsPng(String(reader.result)).then(resolve, reject);
  reader.onerror = () => reject(new Error("That file could not be read."));
  reader.readAsDataURL(file);
});
// A square or a circle of one colour.
const shapePicture = (shape, colour, size = 64) => {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  context.fillStyle = colour;
  if (shape === "circle") {
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
    context.fill();
  } else context.fillRect(0, 0, size, size);
  return canvas.toDataURL("image/png");
};

// A row of pictures (a sprite's costumes, the backdrops): add from a file or a shape, rename, take away.
const Pictures = ({ list, onChange, most, noun, onProblem }) => {
  const fileRef = useRef(null);
  const [colour, setColour] = useState("#2bc1f3");
  const add = (picture, stem) => onChange([...list, { name: freeName(list.map((entry) => entry.name), stem), picture }]);
  return (
    <div style={{ display: "grid", gap: "0.5rem" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        {list.map((entry, index) => (
          <div key={`${entry.name}-${index}`} style={{ alignItems: "center", display: "grid", gap: "0.3rem", justifyItems: "center", width: "6.2rem" }}>
            <div style={thumb}><img alt="" src={entry.picture} style={{ maxHeight: "100%", maxWidth: "100%" }} /></div>
            <input aria-label={`The name of ${noun} ${index + 1}`} data-no-translate="" maxLength={MOD_LIMITS.partName} onChange={(event) => onChange(list.map((row, at) => (at === index ? { ...row, name: event.target.value } : row)))} style={{ ...input, fontSize: "0.72rem", minHeight: "1.9rem", padding: "0.2rem 0.4rem" }} value={entry.name} />
            <button aria-label={`Take away ${entry.name}`} onClick={() => onChange(list.filter((_, at) => at !== index))} style={{ ...button, fontSize: "0.68rem", minHeight: "1.7rem", padding: "0 0.5rem" }} type="button">Remove</button>
          </div>
        ))}
      </div>
      <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
        <button disabled={list.length >= most} onClick={() => fileRef.current?.click()} style={button} type="button">Add a picture…</button>
        <button disabled={list.length >= most} onClick={() => add(shapePicture("square", colour), "square")} style={button} type="button">Add a square</button>
        <button disabled={list.length >= most} onClick={() => add(shapePicture("circle", colour), "circle")} style={button} type="button">Add a circle</button>
        <ColorPicker aria-label="The shapes' colour" onChange={(next) => setColour(next)} style={{ background: "transparent", border: "none", height: "2rem", width: "2.4rem" }} value={colour} />
      </div>
      <input
        accept={acceptFor("image/png,image/jpeg,image/gif,image/webp")}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void fileAsPicture(file).then((picture) => add(picture, file.name.replace(/\.[^.]+$/, "").slice(0, 40) || noun), (error) => onProblem(error.message));
        }}
        ref={fileRef}
        type="file"
      />
    </div>
  );
};

// The names a stage program's menus offer.
export const stageNames = (stage, scenarioNames = {}) => ({
  ...scenarioNames,
  sprites: (stage?.sprites ?? []).map((sprite) => sprite.name),
  costumes: [...new Set((stage?.sprites ?? []).flatMap((sprite) => (sprite.costumes ?? []).map((costume) => costume.name)))],
  backdrops: (stage?.backdrops ?? []).map((entry) => entry.name),
});

// The stage the Try it plays: its programs as the checker reads them (one that does not read yet is left out).
const playableStage = (stage) => ({
  ...stage,
  programs: (stage.programs ?? []).map((entry) => ({ ...entry, checked: checkProgram(entry.program, { kind: "stage" }) }))
    .filter((entry) => entry.checked.ok).map((entry) => ({ id: entry.id, name: entry.name, program: entry.checked.program })),
});

export const StageSection = ({ mod, set, scenarioNames }) => {
  const isMobile = useIsMobile();
  const stage = mod.stage ?? null;
  const [spriteAt, setSpriteAt] = useState(0);
  const [programId, setProgramId] = useState(stage?.programs?.[0]?.id ?? "");
  const [problem, setProblem] = useState("");
  const [log, setLog] = useState([]);
  const [run, setRun] = useState(0);
  const names = useMemo(() => stageNames(stage, scenarioNames), [stage, scenarioNames]);
  const preview = useMemo(() => (stage ? { name: mod.name, icon: mod.icon, stage: playableStage(stage) } : null), [stage, mod.name, mod.icon]);
  if (!stage) {
    return (
      <div style={{ ...card, display: "grid", gap: "0.6rem", justifyItems: "start" }}>
        <div style={title}>A stage of this mod's own</div>
        <div style={hint}>A stage is a window of sprites the mod plays frame by frame: moving pictures, keys and the mouse, collisions, clones and messages. The game opens it from a button or from a program, and it can tell the mod's programs what happened.</div>
        <button onClick={() => set({ stage: blankStage() })} style={accentButton} type="button">Give this mod a stage</button>
      </div>
    );
  }
  const setStage = (patch) => set({ stage: { ...stage, ...patch } });
  const sprite = stage.sprites[spriteAt] ?? null;
  const setSprite = (patch) => setStage({ sprites: stage.sprites.map((entry, at) => (at === spriteAt ? { ...entry, ...patch } : entry)) });
  const program = stage.programs.find((entry) => entry.id === programId) ?? stage.programs[0] ?? null;
  const number = (key) => (event) => setSprite({ [key]: Number(event.target.value) || 0 });

  return (
    <div style={{ display: "grid", gap: "0.8rem" }}>
      <div style={{ ...card, display: "grid", gap: "0.5rem" }}>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "space-between" }}>
          <div style={title}>Try it</div>
          <button onClick={() => { setLog([]); setRun((count) => count + 1); }} style={button} type="button">Load the changes</button>
        </div>
        <div style={hint}>The stage as it is now: press ▶ to start it, click it, and use the keys. What it would tell the game is listed under it.</div>
        <Suspense fallback={<div style={hint}>Opening the stage…</div>}>
          <StageView autoStart={false} key={run} maxHeight={isMobile ? "45vh" : "26rem"} mod={preview} onMessage={(text) => setLog((rows) => [...rows.slice(-7), `Message: ${text}`])} onToGame={(text) => setLog((rows) => [...rows.slice(-7), `To the game: ${text}`])} />
        </Suspense>
        {log.length ? <ul aria-live="polite" style={{ ...hint, margin: 0, paddingLeft: "1.1rem" }}>{log.map((row, index) => <li data-no-translate="" key={`${index}-${row}`}>{row}</li>)}</ul> : null}
      </div>

      <div style={{ ...card, display: "grid", gap: "0.6rem" }}>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem", justifyContent: "space-between" }}>
          <div style={title}>Sprites</div>
          <button
            disabled={stage.sprites.length >= MOD_LIMITS.sprites}
            onClick={() => {
              const name = freeName(stage.sprites.map((entry) => entry.name), "Sprite");
              setStage({ sprites: [...stage.sprites, { name, x: 0, y: 0, size: 100, direction: 90, shown: true, costumes: [{ name: "square", picture: shapePicture("square", ACCENT) }] }] });
              setSpriteAt(stage.sprites.length);
            }}
            style={accentButton}
            type="button"
          >
            Add a sprite
          </button>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          {stage.sprites.map((entry, at) => (
            <button aria-pressed={at === spriteAt} data-no-translate="" key={`${entry.name}-${at}`} onClick={() => setSpriteAt(at)} style={{ ...(at === spriteAt ? accentButton : button), paddingLeft: "0.35rem" }} type="button">
              {entry.costumes?.[0]?.picture ? <img alt="" src={entry.costumes[0].picture} style={{ height: "1.5rem", objectFit: "contain", width: "1.5rem" }} /> : null}
              {entry.name}
            </button>
          ))}
        </div>
        {sprite ? (
          <div style={{ display: "grid", gap: "0.6rem" }}>
            <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: isMobile ? "1fr 1fr" : "2fr repeat(4, 1fr) auto" }}>
              <Field name="Name"><input data-no-translate="" maxLength={MOD_LIMITS.partName} onChange={(event) => setSprite({ name: event.target.value })} style={input} value={sprite.name} /></Field>
              <Field name="x"><input onChange={number("x")} style={input} type="number" value={sprite.x} /></Field>
              <Field name="y"><input onChange={number("y")} style={input} type="number" value={sprite.y} /></Field>
              <Field name="Size %"><input onChange={number("size")} style={input} type="number" value={sprite.size} /></Field>
              <Field name="Direction"><input onChange={number("direction")} style={input} type="number" value={sprite.direction} /></Field>
              <label style={{ ...hint, alignItems: "center", alignSelf: "end", display: "flex", gap: "0.35rem", minHeight: "2.3rem" }}>
                <input checked={sprite.shown !== false} onChange={(event) => setSprite({ shown: event.target.checked })} style={{ accentColor: ACCENT }} type="checkbox" />
                Shown
              </label>
            </div>
            <div>
              <span style={label}>Costumes</span>
              <Pictures list={sprite.costumes ?? []} most={MOD_LIMITS.costumes} noun="costume" onChange={(costumes) => setSprite({ costumes })} onProblem={setProblem} />
            </div>
            <div>
              <button onClick={() => { setStage({ sprites: stage.sprites.filter((_, at) => at !== spriteAt) }); setSpriteAt(0); }} style={dangerButton} type="button">Delete this sprite</button>
            </div>
          </div>
        ) : <div style={hint}>No sprites yet.</div>}
      </div>

      <div style={{ ...card, display: "grid", gap: "0.6rem" }}>
        <div style={title}>Backdrops and size</div>
        <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(2, minmax(0, 9rem))" }}>
          <Field name="Width"><input onChange={(event) => setStage({ width: Number(event.target.value) || 480 })} style={input} type="number" value={stage.width} /></Field>
          <Field name="Height"><input onChange={(event) => setStage({ height: Number(event.target.value) || 360 })} style={input} type="number" value={stage.height} /></Field>
        </div>
        <Pictures list={stage.backdrops} most={MOD_LIMITS.backdrops} noun="backdrop" onChange={(backdrops) => setStage({ backdrops })} onProblem={setProblem} />
      </div>
      {problem ? <div role="alert" style={{ ...hint, color: "#fca5a5" }}>{problem}</div> : null}

      <div style={{ display: "grid", gap: "0.6rem" }}>
        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          <span style={{ ...title, marginRight: "0.3rem" }}>Stage programs</span>
          {stage.programs.map((entry) => (
            <button data-no-translate="" key={entry.id} onClick={() => setProgramId(entry.id)} style={entry.id === program?.id ? accentButton : button} type="button">{entry.name}</button>
          ))}
          <button
            disabled={stage.programs.length >= MOD_LIMITS.stagePrograms}
            onClick={() => {
              const id = freeId(stage.programs.map((entry) => entry.id), "stage");
              setStage({ programs: [...stage.programs, { id, name: `Stage ${stage.programs.length + 1}`, program: { format: "oh-stage-program", version: 1, variables: [], scripts: [] } }] });
              setProgramId(id);
            }}
            style={button}
            type="button"
          >
            Add a program
          </button>
        </div>
        {program ? (
          <div style={{ ...card, display: "grid", gap: "0.6rem" }}>
            <div style={{ alignItems: "end", display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
              <div style={{ flex: "1 1 14rem" }}>
                <Field name="Program name"><input data-no-translate="" maxLength={MOD_LIMITS.programName} onChange={(event) => setStage({ programs: stage.programs.map((entry) => (entry.id === program.id ? { ...entry, name: event.target.value } : entry)) })} style={input} value={program.name} /></Field>
              </div>
              <button disabled={stage.programs.length <= 1} onClick={() => { setStage({ programs: stage.programs.filter((entry) => entry.id !== program.id) }); setProgramId(""); }} style={dangerButton} type="button">Delete this program</button>
            </div>
            <Suspense fallback={<div style={hint}>Opening the editor…</div>}>
              <ProgramEditor
                height={isMobile ? "60vh" : "32rem"}
                key={program.id}
                kind="stage"
                names={names}
                onChange={(report) => setStage({ programs: stage.programs.map((entry) => (entry.id === program.id ? { ...entry, program: report.program } : entry)) })}
                program={program.program}
              />
            </Suspense>
          </div>
        ) : null}
      </div>
      <div>
        <button onClick={() => { if (window.confirm("Take this mod's stage away, with its sprites and programs?")) set({ stage: null }); }} style={dangerButton} type="button">Take the stage away</button>
      </div>
    </div>
  );
};

export const InterfaceSection = ({ mod, set }) => {
  const isMobile = useIsMobile();
  const face = mod.interface ?? { buttons: [], menus: [] };
  const setFace = (patch) => set({ interface: { ...face, ...patch } });
  const setButton = (index, patch) => setFace({ buttons: face.buttons.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) });
  const setMenu = (index, patch) => setFace({ menus: face.menus.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) });
  const iconPicker = (value, onPick, name) => (
    <select aria-label={name} onChange={(event) => onPick(event.target.value)} style={input} value={value || "gear"}>
      {ACHIEVEMENT_ICONS.map((icon) => <option key={icon} value={icon}>{icon}</option>)}
    </select>
  );
  return (
    <div style={{ display: "grid", gap: "0.8rem" }}>
      <div style={{ ...card, display: "grid", gap: "0.5rem" }}>
        <div style={title}>Buttons on the game's screen</div>
        <div style={hint}>Each button shows on the game's screen while a game uses this mod. Pressing one runs the mod's "when this mod's button on the game's screen is pressed" scripts, and one set to open the stage opens it. A button in a menu shows inside that menu. The mod's programs can show, hide and relabel them.</div>
        {face.buttons.map((entry, index) => (
          <div key={`${entry.id}-${index}`} style={{ alignItems: "end", display: "grid", gap: "0.45rem", gridTemplateColumns: isMobile ? "1fr 1fr" : "2fr 1.2fr 1.2fr 1.2fr auto auto" }}>
            <Field name="Label"><input data-no-translate="" maxLength={MOD_LIMITS.buttonLabel} onChange={(event) => setButton(index, { label: event.target.value })} style={input} value={entry.label} /></Field>
            <Field name="Icon">{iconPicker(entry.icon, (icon) => setButton(index, { icon }), "Icon")}</Field>
            <Field name="In a menu">
              <select onChange={(event) => setButton(index, { menu: event.target.value })} style={input} value={entry.menu || ""}>
                <option value="">On its own</option>
                {face.menus.map((menu) => <option data-no-translate="" key={menu.id} value={menu.id}>{menu.label}</option>)}
              </select>
            </Field>
            <Field name="Pressing it">
              <select onChange={(event) => setButton(index, { opens: event.target.value })} style={input} value={entry.opens || ""}>
                <option value="">Tells the mod</option>
                <option disabled={!mod.stage} value="stage">Opens the stage too</option>
              </select>
            </Field>
            <label style={{ ...hint, alignItems: "center", display: "flex", gap: "0.35rem", minHeight: "2.3rem" }}>
              <input checked={entry.shown !== false} onChange={(event) => setButton(index, { shown: event.target.checked })} style={{ accentColor: ACCENT }} type="checkbox" />
              Shown at first
            </label>
            <button aria-label={`Remove the button ${entry.label}`} onClick={() => setFace({ buttons: face.buttons.filter((_, at) => at !== index) })} style={dangerButton} type="button">Remove</button>
          </div>
        ))}
        <div>
          <button
            disabled={face.buttons.length >= MOD_LIMITS.buttons}
            onClick={() => setFace({ buttons: [...face.buttons, { id: freeId(face.buttons.map((entry) => entry.id), "button"), label: `Button ${face.buttons.length + 1}`, icon: mod.icon || "gear", menu: "", opens: mod.stage && !face.buttons.length ? "stage" : "", shown: true }] })}
            style={accentButton}
            type="button"
          >
            Add a button
          </button>
        </div>
      </div>
      <div style={{ ...card, display: "grid", gap: "0.5rem" }}>
        <div style={title}>Menus</div>
        <div style={hint}>A menu is one button on the game's screen that opens a list of the mod's buttons.</div>
        {face.menus.map((entry, index) => (
          <div key={`${entry.id}-${index}`} style={{ alignItems: "end", display: "grid", gap: "0.45rem", gridTemplateColumns: isMobile ? "1fr 1fr" : "2fr 1.2fr auto" }}>
            <Field name="Label"><input data-no-translate="" maxLength={MOD_LIMITS.buttonLabel} onChange={(event) => setMenu(index, { label: event.target.value })} style={input} value={entry.label} /></Field>
            <Field name="Icon">{iconPicker(entry.icon, (icon) => setMenu(index, { icon }), "Icon")}</Field>
            <button onClick={() => setFace({ menus: face.menus.filter((_, at) => at !== index), buttons: face.buttons.map((button) => (button.menu === entry.id ? { ...button, menu: "" } : button)) })} style={dangerButton} type="button">Remove</button>
          </div>
        ))}
        <div>
          <button disabled={face.menus.length >= MOD_LIMITS.menus} onClick={() => setFace({ menus: [...face.menus, { id: freeId(face.menus.map((entry) => entry.id), "menu"), label: `Menu ${face.menus.length + 1}`, icon: mod.icon || "gear" }] })} style={button} type="button">Add a menu</button>
        </div>
      </div>
      {face.buttons.length ? (
        <div style={{ ...card, display: "grid", gap: "0.5rem" }}>
          <div style={title}>How they look in a game</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            {face.buttons.filter((entry) => !entry.menu && entry.shown !== false).map((entry) => (
              <span data-no-translate="" key={entry.id} style={{ ...button, cursor: "default" }}><span style={{ color: ACCENT, display: "inline-flex" }}><AchievementIcon name={entry.icon || "gear"} size={15} /></span>{entry.label}</span>
            ))}
            {face.menus.filter((menu) => face.buttons.some((entry) => entry.menu === menu.id)).map((menu) => (
              <span data-no-translate="" key={menu.id} style={{ ...button, cursor: "default" }}><span style={{ color: ACCENT, display: "inline-flex" }}><AchievementIcon name={menu.icon || "gear"} size={15} /></span>{menu.label} ▾</span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
