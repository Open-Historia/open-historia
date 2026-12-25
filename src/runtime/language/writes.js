/*! Open Historia — whether a program changes the world, read from the program itself © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "A mod that can change the world makes the game ineligible for global
// achievements permanently ... Decide this statically from the mod's
// programs: does any write action appear? Display-only or notify-only mods do
// not block" (the owner, 2026-12-03).
//
// So the ruling is read off the programs, never off what they happened to do
// in a game: a mod is a world-changer when any of its programs holds a step
// that writes (vocabulary.js WRITE_OPS: a figure, the map, a war, a treaty,
// units, a country dissolved, an event written or called, a line told to the
// AI), wherever it stands, reached or not. AI rules (text the mod adds to the
// AI's prompts) change how the AI writes the world, so they count too. What
// only shows (messages, notices, questions, panels, the mod's own figures,
// variables, comments) does not.
//
// Pure, and loads in plain Node.

import { STATEMENT_OPS, WRITE_OPS } from "./vocabulary.js";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// Every write step of a program (checked or not), each op once, in order of appearance: in its
// scripts and in the blocks of its own (a script runs them; a block nobody runs counts all the same).
export const programWrites = (program) => {
  const found = new Set();
  const walk = (list) => {
    if (!Array.isArray(list)) return;
    for (const node of list) {
      if (!isRecord(node)) continue;
      if (WRITE_OPS.has(node.op)) found.add(node.op);
      for (const name of STATEMENT_OPS[node.op]?.lists ?? []) walk(node[name]);
    }
  };
  for (const script of Array.isArray(program?.scripts) ? program.scripts : []) walk(script?.do);
  for (const block of Array.isArray(program?.blocks) ? program.blocks : []) walk(block?.do);
  return [...found];
};
