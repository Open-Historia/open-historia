/*! Open Historia — the one door a flag is drawn through © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// A flag value is whatever a save, a scenario file, a map document or another
// player wrote. Nothing that draws a flag reads one of those: it reads what
// this door hands out.
//
//   drawableFlag(value)    one value as it may be drawn, or null
//   drawableFlags(map)     a map of them, holding only what may be drawn
//   storableFlags(map)     a map as it may be kept (a document opened from a file)
//   bundledFlagUrl(value)  (runtime/countryFlags.js) what an <img> is given: the
//                          door again, and a built-in flag as the file that shipped
//
// What may be drawn (server/flagSvg.js flagValueForDisplay): a picture held as a
// data: URL; an SVG data: URL, cleaned again to the flag SVG policy; the address
// of a built-in flag, which is drawn from the copy the game ships. Nothing
// else: no other address is ever loaded for a flag, whoever wrote it.
//
// The game's flags reach every panel through getNationFlags (runtime/assets.js)
// and the Workshop's through useMapDocument (Editor/useMapDocument.js); both
// hand out drawableFlags, and resolvePolityFlag (runtime/polityFlags.js) passes
// what it finds through drawableFlag. Every <img> that shows a flag is given
// bundledFlagUrl of it (bundledFlags.test.js fails for one that is not), which
// goes through this door itself, so a value that skipped everything above is
// still not drawn as it was written. src/runtime/flagDoor.test.js fails when a
// component reads a flag any other way.

import { flagValueForDisplay, flagValueForStorage } from "../../server/flagSvg.js";

// The last few hundred answers, by value: a flag is asked for on every render
// of everything that shows it, and a value can be hundreds of kilobytes.
const answers = new Map();
const ANSWERS_MAX = 600;

/** A flag value as it may be drawn, or null. */
export const drawableFlag = (value) => {
  if (typeof value !== "string" || !value) return null;
  if (answers.has(value)) return answers.get(value);
  const shown = flagValueForDisplay(value);
  answers.set(value, shown);
  if (answers.size > ANSWERS_MAX) answers.delete(answers.keys().next().value);
  return shown;
};

const drawable = new WeakMap();
const made = new WeakSet();

/**
 * A map of flags holding only what may be drawn, each as it may be drawn.
 * Frozen, and the same object for the same map, so a panel that compares the
 * map it was given sees no change where there is none.
 */
export const drawableFlags = (flags) => {
  if (!flags || typeof flags !== "object" || Array.isArray(flags)) return EMPTY;
  if (made.has(flags)) return flags;
  const held = drawable.get(flags);
  if (held) return held;
  const out = {};
  for (const [key, value] of Object.entries(flags)) {
    const shown = drawableFlag(value);
    if (shown) out[key] = shown;
  }
  Object.freeze(out);
  made.add(out);
  drawable.set(flags, out);
  return out;
};

const EMPTY = Object.freeze({});
made.add(EMPTY);

/** The map came from drawableFlags. */
export const isDrawableFlags = (flags) => made.has(flags);

/**
 * A map of flags as it may be kept: each value as flagValueForStorage makes it
 * (an SVG cleaned, a picture or a built-in flag's address as it is), without
 * those it refuses. `refused`, when given, collects their keys.
 */
export const storableFlags = (flags, refused = null) => {
  const out = {};
  if (!flags || typeof flags !== "object" || Array.isArray(flags)) return out;
  for (const [key, value] of Object.entries(flags)) {
    if (typeof value !== "string" || !value.trim()) continue;
    try {
      const kept = flagValueForStorage(value);
      if (kept) out[key] = kept;
    } catch {
      refused?.push(key);
    }
  }
  return out;
};
