/*! Open Historia — the achievement program format © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An achievement is a small program the game runs as it watches a campaign:
// "when a war ends, if we won, add one to the progress". The game's own
// achievements (more than a hundred: globalAchievements.js) and every
// scenario's own (made with blocks in the Workshop) are written in this one
// format, so whatever the blocks can say, the game's own achievements can say
// too, and the other way round.
//
// The format is the achievement KIND of the game's one safe language
// (runtime/language/: its words in vocabulary.js, its checker in check.js),
// which scripted events and mods speak too, each with words of its own. This
// file is the achievements' view of it, and every name it always had.
//
// A program is plain JSON, read by the engine (interpreter.js) and never run as
// code: no eval, no Function, nothing a file could smuggle in. Every node is an
// object with an `op` from the closed tables, and every program is held to a
// budget (how many nodes, how deep, how many loops and steps) before it is
// run. Reading a program never changes the world: an achievement only watches.
//
//   program   { format: "oh-achievement-program", version: 1,
//               variables: [{ name, scope: "game" | "profile", type, initial }],
//               scripts: [{ when: { trigger, date?, filter? }, do: [statement] }] }
//   statement { op, ...its arguments }        (STATEMENT_OPS)
//   value     { op, ...its arguments }        (VALUE_OPS)
//
// A script starts when its trigger fires (triggers.js; "date_reached" also
// names its `date`) and its `filter`, a yes/no value read against that
// trigger's details, is true. Its statements then run until they finish, or
// until one waits (for an event, for a condition, for days to pass); a waiting
// script is kept in the save and carries on in a later turn. One script runs at
// most once at a time: a trigger that fires while it waits starts nothing.
//
// Pure, and loads in plain Node.

import { TRIGGER_IDS } from "./triggers.js";
import {
  BASE_STATEMENT_OPS,
  BASE_VALUE_OPS,
  KIND_FORMATS,
  LIMITS,
  PICKS,
  PROGRAM_VERSION,
  STATEMENT_OPS as ALL_STATEMENT_OPS,
  VALUE_TYPES,
  VARIABLE_SCOPES,
  VARIABLE_TYPES,
  WAIT_OPS,
} from "../language/vocabulary.js";
import { checkProgram, isDateText, isVariableName, programHash, programTriggers } from "../language/check.js";

export const PROGRAM_FORMAT = KIND_FORMATS.achievement;
export { LIMITS, PICKS, PROGRAM_VERSION, VALUE_TYPES, VARIABLE_SCOPES, VARIABLE_TYPES, WAIT_OPS };
export { isDateText, isVariableName, programHash, programTriggers };

// An achievement's values (it reads the world and its own progress) and its
// statements (it counts and unlocks; a comment is kept with its program).
export const VALUE_OPS = BASE_VALUE_OPS;
export const STATEMENT_OPS = Object.freeze({ ...BASE_STATEMENT_OPS, note: ALL_STATEMENT_OPS.note });

export const VALUE_OP_NAMES = Object.freeze(Object.keys(VALUE_OPS));
export const STATEMENT_OP_NAMES = Object.freeze(Object.keys(STATEMENT_OPS));

// Checks an achievement's program (language/check.js checkProgram, kind "achievement").
//   → { ok, program, problems: [{ path, code, detail? }], nodes }
export const validateProgram = (raw, { limits = LIMITS } = {}) => checkProgram(raw, { kind: "achievement", limits });

export { TRIGGER_IDS };
