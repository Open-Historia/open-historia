/*! Open Historia — a mod as a file: the one reader © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A mod travels as one JSON file. This is how one is read, everywhere one is:
// the Modding tab's Import, a scenario's mods, a mod taken from the community
// hub, and the hub's own gate, which runs this same file (a copy the hub keeps,
// scripts/hub-readers/README.md) so that it releases a mod only if the game
// will install it, and refuses none the game would take.
//
// Pure: it imports only the language's reader (language/mods.js), which is
// import-free of anything a browser has. Keep it so: the hub runs it in Node.

import { MOD_FORMAT, normalizeMod } from "../language/mods.js";

// The most characters a mod file may be before it is even parsed. The mod's
// own limit is on the mod written compactly (language/mods.js MOD_LIMITS
// .fileBytes, 8 million); a file is the same mod indented, which is longer.
export const MOD_FILE_MOST_CHARS = 24_000_000;

/** A mod file read: its text checked as a mod. → { ok, mod?, problems } */
export const readModFileText = (text) => {
  const source = String(text ?? "");
  if (source.length > MOD_FILE_MOST_CHARS) return { ok: false, problems: [{ path: [], code: "mod-too-large" }] };
  let raw;
  try {
    raw = JSON.parse(source);
  } catch {
    return { ok: false, problems: [{ path: [], code: "not-a-mod" }] };
  }
  if (raw?.format !== MOD_FORMAT) return { ok: false, problems: [{ path: ["format"], code: "not-a-mod" }] };
  return normalizeMod(raw);
};
