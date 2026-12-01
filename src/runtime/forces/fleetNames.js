/*! Open Historia — forces: what fleets are called © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The kinds of ship a fleet is (fleets.js) as the player, the model and the story say them: by the name each has in
// its age, and from any of its names back to the kind. Pure; it imports nothing, so that what reads the story's lines
// (runtime/forceOrders.js) need load nothing more.

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// What each kind is called in an age: what the player and the model read, never the kind itself.
const KIND_NAMES = Object.freeze({
  battleline: ["war galleys", "ships of the line", "battleships", "a carrier group"],
  escorts: ["light galleys", "frigates", "cruisers and destroyers", "destroyers and frigates"],
  submarines: ["submarines", "submarines", "submarines", "submarines"],
  transports: ["transports", "transports", "troopships", "amphibious ships"],
});
export const fleetKindName = (kind, era = 2) => KIND_NAMES[kind]?.[Math.max(0, Math.min(3, Math.round(Number(era) || 0)))] ?? "ships";
// A kind as the story or a player says it: its own name, any age's name of it, or the plain words for it (never an
// aim of a fleet line, runtime/forceOrders.js: "escort" is what a fleet does, "escorts" what it is).
const KIND_WORDS = Object.freeze({
  battleline: ["battleline", "battle line", "battle fleet", "battleships", "battleship", "ships of the line", "carrier", "carriers", "carrier group", "war galleys", "capital ships"],
  escorts: ["escorts", "cruisers", "destroyers", "frigates", "cruisers and destroyers", "destroyers and frigates", "light galleys", "corvettes"],
  submarines: ["submarines", "submarine", "u-boats", "u-boat", "subs"],
  transports: ["transports", "transport", "troopships", "troopship", "amphibious ships", "landing ships"],
});
const WORD_KIND = new Map(Object.entries(KIND_WORDS).flatMap(([kind, words]) => words.map((word) => [word, kind])));
export const fleetKindNamed = (value) => WORD_KIND.get(clean(value).toLowerCase()) ?? "";
