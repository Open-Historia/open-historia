/*! Open Historia — a sprite or a sound renamed, and every script that names it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A mod's scripts name its sprites and sounds as plain texts (goTo("Player", ...),
// playSound("jump")). When the author renames one in the editor, every script of
// the stage that names it by its old name names it by its new one, as Scratch
// does, so a rename never leaves a script pointing at nothing.
//
// Only a name written as a text where the block takes a sprite (or a sound) is
// changed: a name the script works out as it runs (a join, a variable) is not.
// Names are compared in any case, as the engine finds them.
//
// Pure, and loads in plain Node.

import { STATEMENT_OPS, VALUE_OPS } from "./vocabulary.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const fold = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
const MOST_DEPTH = 200;

// A program with every text that names `from` where a `pick` ("sprite" or "sound") is taken made `to`.
// → the program (the same object when nothing named it).
export const renameInProgram = (program, pick, from, to) => {
  const wanted = fold(from);
  if (!wanted || !isRecord(program)) return program;
  let changed = false;
  const walk = (node, depth) => {
    if (depth > MOST_DEPTH) return node;
    if (Array.isArray(node)) {
      let any = false;
      const out = node.map((item) => {
        const next = walk(item, depth + 1);
        if (next !== item) any = true;
        return next;
      });
      return any ? out : node;
    }
    if (!isRecord(node)) return node;
    const spec = typeof node.op === "string" ? (Object.hasOwn(STATEMENT_OPS, node.op) ? STATEMENT_OPS[node.op] : Object.hasOwn(VALUE_OPS, node.op) ? VALUE_OPS[node.op] : null) : null;
    let out = node;
    for (const [key, value] of Object.entries(node)) {
      let next;
      const argSpec = spec?.args?.[key];
      if (argSpec?.pick === pick && isRecord(value) && value.op === "text" && fold(value.value) === wanted) next = { ...value, value: to };
      else next = walk(value, depth + 1);
      if (next !== value) {
        if (out === node) out = { ...node };
        out[key] = next;
      }
    }
    if (out !== node) changed = true;
    return out;
  };
  const next = walk(program, 0);
  return changed ? next : program;
};

const programsOf = (stage) => [
  ...(stage?.sprites ?? []).map((row) => row.program),
  ...(stage?.parts ?? []).map((row) => row.program),
  ...(stage?.programs ?? []).map((row) => row.program),
];

// The stage with every script that names `from` (a "sprite" or a "sound") naming `to`. A sound is
// renamed in the scripts only when no other sound of the stage keeps the old name (a script may
// mean that one). → the stage (the same object when nothing named it).
export const renameInStage = (stage, pick, from, to) => {
  if (!isRecord(stage) || fold(from) === fold(to) || !fold(to)) return stage;
  if (pick === "sound") {
    const left = [...(stage.sprites ?? []), ...(stage.parts ?? [])].flatMap((row) => row.sounds ?? []).filter((sound) => fold(sound?.name) === fold(from));
    if (left.length) return stage;
  }
  if (!programsOf(stage).some((program) => program && renameInProgram(program, pick, from, to) !== program)) return stage;
  const follow = (row) => (row?.program ? { ...row, program: renameInProgram(row.program, pick, from, to) } : row);
  return {
    ...stage,
    ...(stage.sprites ? { sprites: stage.sprites.map(follow) } : {}),
    ...(stage.parts ? { parts: stage.parts.map(follow) } : {}),
    ...(stage.programs ? { programs: stage.programs.map(follow) } : {}),
  };
};
