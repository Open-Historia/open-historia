/*! Open Historia — the mod editor's memory and the edits of its sprites board © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the mod editor keeps while it is open (Game/GameUI/mods/ModEditor.jsx),
// whichever of its sections is shown: the text of each program editor that
// does not read yet (a draft), and the keys that tie each sprite's editors to
// it. A section closed and opened again finds its drafts as it left them; the
// sprites taken away take their drafts with them, so a stage given again
// starts clean.
//
// And how a change to one of the game's own buttons reaches the mod: a button
// the mod has not touched becomes one of its parts only when the change makes
// it differ from the game's own (a click on its only costume, its editor
// opened on its own script, change nothing).
//
// Pure, and loads in plain Node.

import { checkProgram } from "../../../runtime/language/check.js";
import { DEFAULT_PART_PROGRAM } from "../../../runtime/language/stageEngine.js";

// The editor's memory: drafts by editor key, and the sprites' editor keys.
export const createEditorMemory = () => {
  const memory = {
    drafts: new Map(),
    spriteIds: [],
    lastId: 0,
    partVersions: new Map(),
    // Where one editor keeps its draft ({ get(), set(state) }: ProgramEditor's `draft`).
    draftOf: (key) => ({
      get: () => memory.drafts.get(key) ?? null,
      set: (state) => (state ? memory.drafts.set(key, state) : memory.drafts.delete(key)),
    }),
    // Everything of the sprites board, forgotten: its sprites were taken away.
    forgetStage: () => {
      for (const key of [...memory.drafts.keys()]) if (key.startsWith("stage:")) memory.drafts.delete(key);
      memory.spriteIds = [];
      memory.partVersions = new Map();
    },
  };
  return memory;
};

// A game button as the game makes it, as a part of a mod.
export const untouchedPart = (id) => ({ part: id, x: 0, y: 0, size: 100, direction: 90, shown: true, costumes: [], costume: 1, sounds: [], program: DEFAULT_PART_PROGRAM });

const programKey = (program) => {
  const checked = checkProgram(program, { kind: "stage" });
  return JSON.stringify(checked.ok ? checked.program : program ?? null);
};
const same = (key, a, b) => (key === "program" ? programKey(a) === programKey(b) : JSON.stringify(a ?? null) === JSON.stringify(b ?? null));

// The mod's parts with `patch` made to the game button `id`: the same list when the button is not
// one of them yet and the patch leaves it as the game makes it.
export const partsWith = (parts, id, patch) => {
  const list = Array.isArray(parts) ? parts : [];
  if (list.some((row) => row.part === id)) return list.map((row) => (row.part === id ? { ...row, ...patch } : row));
  const base = untouchedPart(id);
  if (Object.entries(patch ?? {}).every(([key, value]) => same(key, value, base[key]))) return list;
  return [...list, { ...base, ...patch }];
};
