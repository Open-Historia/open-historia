/*! Open Historia — the list_flags lookup © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// list_flags: the flags a country's flagOf may name (runtime/aiFlags.js), each
// by its exact name with what it looks like (runtime/flagDescription.js), for a
// task that may change a flag: the time skip and the Game Master's command. A
// lookup function beside the others (lookupTools.js), added as similar_events
// is (withFlagLookup), and answered from the same list flagOf is read against
// (flagCatalog), so every name it gives is one flagOf takes.
//
// Paged, and filtered by part of a name, by a colour the flag shows, or by
// where the flag comes from, so a lookup never hands back hundreds of flags.

import { FLAG_SOURCES, flagCatalog } from "../../runtime/aiFlags.js";
import { FLAG_COLOUR_NAMES, describeFlagValue } from "../../runtime/flagDescription.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";

const clean = (value) => String(value ?? "").trim();
const fold = (value) => clean(value).toLowerCase();

export const FLAG_LOOKUP_FUNCTION = "list_flags";
export const FLAG_LOOKUP_PAGE = 25;

export const FLAG_LOOKUP_TOOL = Object.freeze({
  name: FLAG_LOOKUP_FUNCTION,
  description:
    "The flags a country's flagOf may name, each by its EXACT name with what it looks like: the flag each country "
    + "flies in this game, the built-in flags and the player's saved flags. Filter by part of a name or a colour; paged.",
  schema: {
    type: "object",
    description: "Which flags.",
    properties: {
      name: { type: "string", description: "Optional: part of the name." },
      colour: { type: "string", description: "Optional: a colour it shows (red, navy, green, yellow...)." },
      source: { type: "string", description: "Optional: country, built-in or saved." },
      offset: { type: "integer", description: "First to return (default 0)." },
    },
    required: [],
    additionalProperties: false,
  },
});

// The other words for the colours a flag is said in (flagDescription.js FLAG_COLOURS).
const COLOUR_WORDS = new Map([
  ...FLAG_COLOUR_NAMES.map((name) => [name, name]),
  ["gray", "grey"], ["gold", "yellow"], ["golden", "yellow"], ["crimson", "red"], ["scarlet", "red"],
  ["dark red", "maroon"], ["burgundy", "maroon"], ["sky blue", "light blue"], ["azure", "light blue"],
  ["dark blue", "navy"], ["navy blue", "navy"], ["violet", "purple"], ["olive", "dark green"],
]);

/**
 * The answer to list_flags: `{ total, offset, flags: [{ name, from, looks }], next? }`,
 * or `{ error }`. `catalog`: flagCatalog's list; `describe(value)`: a flag's
 * `{ colours, text }` or null.
 */
export const answerFlagLookup = async (args, { catalog, describe = (value) => describeFlagValue(value, { src: bundledFlagUrl }) } = {}) => {
  const a = args && typeof args === "object" ? args : {};
  const source = fold(a.source);
  if (source && !FLAG_SOURCES.includes(source)) return { error: `source is one of: ${FLAG_SOURCES.join(", ")}.` };
  const colourWord = fold(a.colour);
  const colour = colourWord ? COLOUR_WORDS.get(colourWord) : "";
  if (colourWord && !colour) return { error: `No such colour. The colours are: ${FLAG_COLOUR_NAMES.join(", ")}.` };
  const part = fold(a.name);
  let rows = (Array.isArray(catalog) ? catalog : [])
    .filter((entry) => (!source || entry.source === source) && (!part || fold(entry.name).includes(part)));
  const looks = new Map();
  const lookOf = async (entry) => {
    if (!looks.has(entry)) looks.set(entry, await Promise.resolve(describe(entry.value)).catch(() => null));
    return looks.get(entry);
  };
  if (colour) {
    const kept = [];
    for (const entry of rows) if ((await lookOf(entry))?.colours?.includes(colour)) kept.push(entry);
    rows = kept;
  }
  const offset = Math.max(0, Math.min(rows.length, Math.floor(Number(a.offset)) || 0));
  const page = rows.slice(offset, offset + FLAG_LOOKUP_PAGE);
  const flags = [];
  for (const entry of page) {
    const look = await lookOf(entry);
    flags.push({ name: entry.name, from: entry.source, ...(look?.text ? { looks: look.text } : {}) });
  }
  return {
    total: rows.length,
    offset,
    flags,
    ...(offset + FLAG_LOOKUP_PAGE < rows.length ? { next: offset + FLAG_LOOKUP_PAGE } : {}),
  };
};

/**
 * `lookups` with list_flags added, answered from `read()`:
 * `{ world, flags, saved }` as the game holds them now. Unchanged when there
 * are no lookups (they are off) or nothing to read them from.
 */
export const withFlagLookup = (lookups, read) => {
  if (!lookups || typeof read !== "function") return lookups;
  const execute = lookups.execute;
  let catalog = null;
  return {
    ...lookups,
    tools: [...(Array.isArray(lookups.tools) ? lookups.tools : []), FLAG_LOOKUP_TOOL],
    execute: async (name, args) => {
      if (clean(name) !== FLAG_LOOKUP_FUNCTION) return execute(name, args);
      catalog ??= Promise.resolve(read()).then((source) => flagCatalog(source ?? {}));
      return answerFlagLookup(args ?? {}, { catalog: await catalog.catch(() => []) });
    },
  };
};

/** Whether `lookups` offers list_flags (a prompt without it names the saved flags itself). */
export const offersFlagLookup = (lookups) => (Array.isArray(lookups?.tools) ? lookups.tools : []).some((tool) => tool?.name === FLAG_LOOKUP_FUNCTION);
