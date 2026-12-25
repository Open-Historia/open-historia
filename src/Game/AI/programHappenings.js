/*! Open Historia — what the AI is told of scripted events' and mods' programs © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "The AI is told what happened so it narrates the event. It never decides
// whether the event fires" (the owner, 2026-12-03). A scripted event decided by
// its program, or a mod, changes the world through the engine's own doors
// (runtime/language/actions.js) between time skips, and writes what it made
// happen into the world's program log (runtime/language/ledgers.js). The next
// time skip is told those entries as done, to write what follows from them.
//
// A mod's AI rules (runtime/language/mods.js) are its author's words added to
// the AI's instructions, held to a size (AI_RULES_PER_GAME), marked as the
// mods' and placed with the scenario's own rules, for every task that writes
// the world or speaks for a polity.
//
// Pure, and loads in plain Node.

// i18n-ignore: the model's words.
export const PROGRAM_HAPPENINGS_HEADING = "[ALREADY HAPPENED — made to happen by the scenario's scripted events and the game's mods since the last turn, and applied by the engine]";
// i18n-ignore: the model's words.
export const MOD_RULES_HEADING = "[RULES OF THIS GAME'S MODS — added by the mods the player chose for this game]";

const clean = (value, most = 600) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();

// `entries`: language/ledgers.js programLogForRound(world, round).
export const buildProgramHappeningsBlock = (entries) => {
  const events = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.kind === "event" && (entry.title || entry.text));
  const notes = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.kind === "note" && entry.text);
  if (!events.length && !notes.length) return "";
  const lines = [PROGRAM_HAPPENINGS_HEADING];
  // i18n-ignore: the model's words.
  if (events.length) lines.push("These events have happened, exactly as written. Do not write them again; write what follows from them, and let the world react:");
  for (const entry of events) lines.push(`- ${clean(entry.date, 40)}: ${clean(entry.title, 160)}${entry.text ? ` — ${clean(entry.text)}` : ""}`);
  // i18n-ignore: the model's words.
  if (notes.length) lines.push("Take these into account in this period:");
  for (const entry of notes) lines.push(`- ${clean(entry.text)}`);
  return lines.join("\n");
};

// `rules`: language/mods.js aiRulesOfMods(mods).
export const buildModRulesBlock = (rules) => {
  const kept = (Array.isArray(rules) ? rules : []).filter((rule) => clean(rule?.text));
  if (!kept.length) return "";
  // i18n-ignore: the model's words.
  return [MOD_RULES_HEADING, "Follow these as rules of this game, beneath the scenario's own priority rules:", ...kept.map((rule) => `- ${clean(rule.text)} (${clean(rule.mod, 80)})`)].join("\n");
};
