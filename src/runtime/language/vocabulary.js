/*! Open Historia — the game's one safe language: its words © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "One safe game language, no real JavaScript" (the owner, 2026-12-03). An
// achievement, a scripted event and a mod are all programs in ONE language:
// plain JSON nodes read by the engine (runtime/achievements/interpreter.js),
// never run as code. Each KIND of program may use its own part of the
// language and is held to its own budget:
//
//   achievement   only reads the world, and unlocks (or counts progress).
//   event         a scenario's scripted event: reads the world, and may change
//                 it through the engine's own doors (language/actions.js),
//                 happen, ask the player, call other events.
//   mod           what a player installs for every game: an event's words,
//                 plus the mod's own figures (custom stats) and panel buttons.
//
// This file holds the words: every value (VALUE_OPS) and statement
// (STATEMENT_OPS) of the language, the triggers beyond the world's own
// (EXTRA_TRIGGERS), and which kind may use which (KINDS). The checker
// (language/check.js), the text form (language/text.js), the block editor and
// the language reference (language/reference.js, read by the AI builder and
// the docs) are all made from these tables, so none of them can drift.
//
// Every argument names its type ({ type, pick?, optional? }); `pick` names the
// menu the block editor offers for it (the scenario's own names). A statement
// with `writes: true` changes the world: a mod using one is no longer
// display-only, and a game running it earns none of the game's own
// achievements (language/writes.js).
//
// Pure, and loads in plain Node.

import { TRIGGERS } from "../achievements/triggers.js";

export const PROGRAM_KINDS = Object.freeze(["achievement", "event", "mod"]);
export const PROGRAM_VERSION = 1;
export const KIND_FORMATS = Object.freeze({
  achievement: "oh-achievement-program",
  event: "oh-event-program",
  mod: "oh-mod-program",
});

// An achievement's budget (unchanged since achievements shipped: a scenario's
// file that breaks one is refused, not trimmed).
export const LIMITS = Object.freeze({
  scripts: 16,
  nodes: 600,
  depth: 24,
  variables: 24,
  text: 200,
  toast: 160,
  // repeat's count is held to this, whatever the value says at the time.
  repeat: 1000,
  // Statements and values evaluated in one run of one script before it is stopped.
  steps: 5000,
  // Days a wait may name (some 270 years).
  days: 100000,
  // Members of one set variable.
  setSize: 500,
  // A comment on a script, a variable or the program (its lines together).
  note: 2000,
  // One comment line in a list of statements.
  noteLine: 300,
});
// An event may do more (it acts), a mod more again (it is a whole game's rules).
export const EVENT_LIMITS = Object.freeze({ ...LIMITS, nodes: 1200, scripts: 24, variables: 32 });
export const MOD_LIMITS = Object.freeze({ ...LIMITS, nodes: 4000, scripts: 64, variables: 64, depth: 28 });

export const VALUE_TYPES = Object.freeze(["number", "text", "bool", "list", "any"]);
export const VARIABLE_TYPES = Object.freeze(["number", "text", "bool", "set"]);
export const VARIABLE_SCOPES = Object.freeze(["game", "profile"]);

// What a picker in the block editor offers for a text argument. The engine
// reads the value as text; the editor uses it to choose the menu.
export const PICKS = Object.freeze([
  "country", "region", "stat", "unitType", "treatyType", "relationStatus", "spyStatus",
  "projectStatus", "structureFamily", "difficulty", "group", "achievement", "warResult",
  "eventTag", "eventImportance", "puppetStatus", "puppetKind", "treatyAnswer", "peaceAnswer",
  "spyChange", "treatyEnd", "playerRole", "polityEnd", "date",
  // The events, mods and their words.
  "scriptedEvent", "modStat", "panel", "panelButton",
]);

const arg = (type, extra = {}) => Object.freeze({ type, ...extra });
const NUM = arg("number");
const TXT = arg("text");
const BOOL = arg("bool");
const ANY = arg("any");
const COUNTRY = arg("text", { pick: "country" });
const OPTIONAL_COUNTRY = arg("text", { pick: "country", optional: true });
const OPTIONAL_TXT = arg("text", { optional: true });

// --- The values the language began with (an achievement's) -----------------------

export const BASE_VALUE_OPS = Object.freeze({
  // Literals.
  num: { args: {}, returns: "number", literal: "number" },
  text: { args: {}, returns: "text", literal: "text" },
  bool: { args: {}, returns: "bool", literal: "bool" },
  // The game.
  player: { args: {}, returns: "text" },
  field: { args: {}, returns: "any", named: "field" },
  var: { args: {}, returns: "any", named: "variable" },
  progress: { args: {}, returns: "number" },
  date: { args: {}, returns: "text" },
  year: { args: {}, returns: "number" },
  daysPlayed: { args: {}, returns: "number" },
  yearsPlayed: { args: {}, returns: "number" },
  round: { args: {}, returns: "number" },
  difficulty: { args: {}, returns: "text" },
  scenarioName: { args: {}, returns: "text" },
  sharedGame: { args: {}, returns: "bool" },
  // Arithmetic.
  "+": { args: { a: NUM, b: NUM }, returns: "number" },
  "-": { args: { a: NUM, b: NUM }, returns: "number" },
  "*": { args: { a: NUM, b: NUM }, returns: "number" },
  "/": { args: { a: NUM, b: NUM }, returns: "number" },
  min: { args: { a: NUM, b: NUM }, returns: "number" },
  max: { args: { a: NUM, b: NUM }, returns: "number" },
  abs: { args: { a: NUM }, returns: "number" },
  // Rounds to a whole number ("round" is the game's turn, above).
  roundOff: { args: { a: NUM }, returns: "number" },
  // Comparison. "=" and "≠" compare numbers as numbers and anything else as a
  // name, case and spacing aside (server/nameKey.js sameName): the game's own
  // names and closed words, never what a sentence means.
  "=": { args: { a: ANY, b: ANY }, returns: "bool" },
  "!=": { args: { a: ANY, b: ANY }, returns: "bool" },
  "<": { args: { a: NUM, b: NUM }, returns: "bool" },
  "<=": { args: { a: NUM, b: NUM }, returns: "bool" },
  ">": { args: { a: NUM, b: NUM }, returns: "bool" },
  ">=": { args: { a: NUM, b: NUM }, returns: "bool" },
  // Logic.
  and: { args: { a: BOOL, b: BOOL }, returns: "bool" },
  or: { args: { a: BOOL, b: BOOL }, returns: "bool" },
  not: { args: { a: BOOL }, returns: "bool" },
  // Lists (a trigger's lists of names: a war's sides, a treaty's parties).
  contains: { args: { list: arg("list"), item: COUNTRY }, returns: "bool" },
  length: { args: { list: arg("list") }, returns: "number" },
  // The list's item at a place, counted from 1 ("" past its end).
  item: { args: { list: arg("list"), index: NUM }, returns: "text" },
  // Set variables.
  setHas: { args: { item: TXT }, returns: "bool", named: "variable" },
  setSize: { args: {}, returns: "number", named: "variable" },
  // Dates (game dates, BC included).
  dateAfter: { args: { a: arg("text", { pick: "date" }), b: arg("text", { pick: "date" }) }, returns: "bool" },
  // The map.
  regionCount: { args: { country: COUNTRY }, returns: "number" },
  regionShare: { args: { country: COUNTRY }, returns: "number" },
  regionTotal: { args: {}, returns: "number" },
  regionRank: { args: { country: COUNTRY }, returns: "number" },
  largestCountry: { args: {}, returns: "text" },
  regionOwner: { args: { region: arg("text", { pick: "region" }) }, returns: "text" },
  ownsRegion: { args: { country: COUNTRY, region: arg("text", { pick: "region" }) }, returns: "bool" },
  polityExists: { args: { country: COUNTRY }, returns: "bool" },
  polityCount: { args: {}, returns: "number" },
  // Figures.
  stat: { args: { country: COUNTRY, stat: arg("text", { pick: "stat" }) }, returns: "number" },
  // Diplomacy.
  relation: { args: { a: COUNTRY, b: COUNTRY }, returns: "number" },
  relationStatus: { args: { a: COUNTRY, b: COUNTRY }, returns: "text" },
  relationCount: { args: { country: COUNTRY, status: arg("text", { pick: "relationStatus" }) }, returns: "number" },
  treatyInForce: { args: { type: arg("text", { pick: "treatyType" }), a: COUNTRY, b: OPTIONAL_COUNTRY }, returns: "bool" },
  treatyCount: { args: { country: COUNTRY, type: arg("text", { pick: "treatyType" }) }, returns: "number" },
  puppetCount: { args: { country: COUNTRY }, returns: "number" },
  overlordOf: { args: { country: COUNTRY }, returns: "text" },
  // War.
  atWar: { args: { a: COUNTRY, b: OPTIONAL_COUNTRY }, returns: "bool" },
  warCount: { args: { country: COUNTRY }, returns: "number" },
  everAtWar: { args: { a: COUNTRY, b: COUNTRY }, returns: "bool" },
  warsWon: { args: { country: COUNTRY }, returns: "number" },
  warsLost: { args: { country: COUNTRY }, returns: "number" },
  // Forces, structures, spies, projects, groups.
  unitCount: { args: { country: COUNTRY, unitType: arg("text", { pick: "unitType" }) }, returns: "number" },
  structureCount: { args: { country: COUNTRY, family: arg("text", { pick: "structureFamily" }) }, returns: "number" },
  spyCount: { args: { country: COUNTRY, status: arg("text", { pick: "spyStatus" }) }, returns: "number" },
  projectCount: { args: { country: COUNTRY, status: arg("text", { pick: "projectStatus" }) }, returns: "number" },
  groupExists: { args: { group: arg("text", { pick: "group" }) }, returns: "bool" },
  isGroup: { args: { country: COUNTRY }, returns: "bool" },
  groupCount: { args: {}, returns: "number" },
  groupRegions: { args: { group: arg("text", { pick: "group" }) }, returns: "number" },
  // Achievements (this device's).
  achievementsUnlocked: { args: {}, returns: "number" },
  achievementUnlocked: { args: { achievement: arg("text", { pick: "achievement" }) }, returns: "bool" },
});

export const BASE_STATEMENT_OPS = Object.freeze({
  unlock: { args: {}, lists: [] },
  setProgress: { args: { value: NUM }, lists: [] },
  addProgress: { args: { value: NUM }, lists: [] },
  setVar: { args: { value: ANY }, lists: [], named: "variable" },
  changeVar: { args: { by: NUM }, lists: [], named: "variable" },
  addToSet: { args: { item: TXT }, lists: [], named: "variable" },
  clearSet: { args: {}, lists: [], named: "variable" },
  toast: { args: {}, lists: [], message: true },
  if: { args: { cond: BOOL }, lists: ["then", "else"] },
  repeat: { args: { times: NUM }, lists: ["do"] },
  // Waits: the script stops here and carries on in a later turn.
  waitUntil: { args: { cond: BOOL }, lists: [] },
  // Until `cond` has been true for `days` in a row; a false reading starts the count again.
  waitHeld: { args: { cond: BOOL, days: NUM }, lists: [] },
  waitDays: { args: { days: NUM }, lists: [] },
  // Until `trigger` fires (and `filter` holds); with `within` days, the `timeout`
  // statements run instead if the days pass first, and the script ends.
  waitFor: { args: { within: arg("number", { optional: true }) }, lists: ["timeout"], trigger: true },
  // `cond` must stay true for `days`; if it is ever false, `broken` runs and the script ends.
  hold: { args: { cond: BOOL, days: NUM }, lists: ["broken"] },
  stop: { args: {}, lists: [] },
});

// --- What the language gained for events and mods --------------------------------

// Values. `kinds` is who may read each.
const EVENTS_AND_MODS = Object.freeze(["event", "mod"]);
export const EXTRA_VALUE_OPS = Object.freeze({
  // Chance, rolled by the engine from the game's own seed: the same game makes
  // the same rolls, so a turn undone and played again rolls the same.
  chance: { args: { percent: NUM }, returns: "bool", kinds: EVENTS_AND_MODS },
  random: { args: { min: NUM, max: NUM }, returns: "number", kinds: EVENTS_AND_MODS },
  // Two values as one text ("War with " joined with a name).
  join: { args: { a: ANY, b: ANY }, returns: "text", kinds: EVENTS_AND_MODS },
  // The answer the player gave to this script's last question (ask).
  answer: { args: {}, returns: "text", kinds: EVENTS_AND_MODS },
  // Whether a scripted event of this scenario has happened in this game.
  happened: { args: { event: arg("text", { pick: "scriptedEvent" }) }, returns: "bool", kinds: EVENTS_AND_MODS },
  // Whether this event's own conditions (the ones its simple form lists) hold now.
  rulesHold: { args: {}, returns: "bool", kinds: Object.freeze(["event"]) },
  // A figure of the mod's own, for a country (the mod's custom stats).
  modStat: { args: { country: COUNTRY, stat: arg("text", { pick: "modStat" }) }, returns: "number", kinds: Object.freeze(["mod"]) },
});

// Statements. `writes`: it changes the world (language/writes.js). `wait`: the
// script stops there until the player answers. Every action goes through one
// of the engine's own doors (language/actions.js); none writes a field itself.
export const EXTRA_STATEMENT_OPS = Object.freeze({
  // A comment, kept with the program: it does nothing.
  note: { args: {}, lists: [], noteText: true, kinds: Object.freeze(["achievement", "event", "mod"]) },
  // A message to the player, worked out as the script runs.
  message: { args: { text: TXT }, lists: [], kinds: EVENTS_AND_MODS },
  // A notice with a title, which the player closes.
  notice: { args: { title: TXT, text: TXT }, lists: [], kinds: EVENTS_AND_MODS },
  // This scripted event happens now (with one of its outcomes, by name): it is
  // written into the history, and the AI is told it happened, to write what follows.
  happen: { args: { outcome: OPTIONAL_TXT }, lists: [], kinds: Object.freeze(["event"]), writes: true },
  // Another scripted event of the scenario is called: its "when called" scripts run.
  callEvent: { args: { event: arg("text", { pick: "scriptedEvent" }) }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  // An event of the program's own written into the history (the AI narrates what follows).
  addEvent: { args: { title: TXT, text: TXT }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  // A line the AI reads in its next turn: what it must take into account.
  tellAi: { args: { text: TXT }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  // A question to the player, with two to four answers. The script waits for the
  // answer; answer() then reads it.
  ask: { args: { question: TXT, a: TXT, b: TXT, c: OPTIONAL_TXT, d: OPTIONAL_TXT }, lists: [], kinds: EVENTS_AND_MODS, wait: true },
  // Figures.
  changeStat: { args: { country: COUNTRY, stat: arg("text", { pick: "stat" }), by: NUM }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  setStat: { args: { country: COUNTRY, stat: arg("text", { pick: "stat" }), to: NUM }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  // The map.
  moveRegion: { args: { region: arg("text", { pick: "region" }), to: COUNTRY }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  dissolveCountry: { args: { country: COUNTRY, heir: OPTIONAL_COUNTRY }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  // War and peace.
  startWar: { args: { attacker: COUNTRY, defender: COUNTRY, name: OPTIONAL_TXT }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  endWar: { args: { a: COUNTRY, b: COUNTRY, loser: OPTIONAL_COUNTRY }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  // Diplomacy.
  signTreaty: { args: { type: arg("text", { pick: "treatyType" }), a: COUNTRY, b: COUNTRY }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  endTreaty: { args: { type: arg("text", { pick: "treatyType" }), a: COUNTRY, b: COUNTRY }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  changeRelation: { args: { a: COUNTRY, b: COUNTRY, by: NUM }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  // Forces.
  addUnits: { args: { country: COUNTRY, unitType: arg("text", { pick: "unitType" }), count: NUM, region: arg("text", { pick: "region", optional: true }) }, lists: [], kinds: EVENTS_AND_MODS, writes: true },
  // The mod's own figures: shown in the country panel, read by nothing else.
  setModStat: { args: { country: COUNTRY, stat: arg("text", { pick: "modStat" }), to: NUM }, lists: [], kinds: Object.freeze(["mod"]) },
  changeModStat: { args: { country: COUNTRY, stat: arg("text", { pick: "modStat" }), by: NUM }, lists: [], kinds: Object.freeze(["mod"]) },
});

// Every value and statement the language has.
export const VALUE_OPS = Object.freeze({ ...BASE_VALUE_OPS, ...EXTRA_VALUE_OPS });
export const STATEMENT_OPS = Object.freeze({ ...BASE_STATEMENT_OPS, ...EXTRA_STATEMENT_OPS });
// The statements after which a script is waiting.
export const WAIT_OPS = Object.freeze(new Set(["waitUntil", "waitHeld", "waitDays", "waitFor", "hold", "ask"]));
// The statements that change the world.
export const WRITE_OPS = Object.freeze(new Set(Object.entries(STATEMENT_OPS).filter(([, spec]) => spec.writes).map(([op]) => op)));
// The statements a scripted event or mod may use to talk to the player, which change nothing.
export const DISPLAY_OPS = Object.freeze(new Set(["toast", "message", "notice", "setModStat", "changeModStat", "note"]));

// --- Triggers beyond the world's own -----------------------------------------------

const tf = (type, pick = "") => Object.freeze(pick ? { type, pick } : { type });
export const EXTRA_TRIGGERS = Object.freeze({
  // A scripted event happened: one of the scenario's (its date and rules came
  // true, or its program made it happen).
  scripted_event: { fields: { event: tf("text", "scriptedEvent"), outcome: tf("text"), byProgram: tf("bool") } },
  // This event was called by another (callEvent): only the called event hears it.
  called: { fields: { caller: tf("text", "scriptedEvent") }, targeted: true },
  // A button on one of the mod's panels was pressed: only that mod hears it.
  panel_button: { fields: { panel: tf("text", "panel"), button: tf("text", "panelButton") }, targeted: true },
});
export const ALL_TRIGGERS = Object.freeze({ ...TRIGGERS, ...EXTRA_TRIGGERS });
export const ALL_TRIGGER_IDS = Object.freeze(Object.keys(ALL_TRIGGERS));
export const triggerFieldType = (trigger, name) => ALL_TRIGGERS[trigger]?.fields?.[name]?.type ?? "any";

// --- The kinds ---------------------------------------------------------------------

const ACHIEVEMENT_STATEMENTS = [...Object.keys(BASE_STATEMENT_OPS), "note"];
// What only an achievement does, or reads.
const ACHIEVEMENT_ONLY_STATEMENTS = new Set(["unlock", "setProgress", "addProgress"]);
const ACHIEVEMENT_ONLY_VALUES = new Set(["progress", "achievementsUnlocked", "achievementUnlocked"]);
// The world's triggers an event or a mod hears: all but this device's own achievements.
const WORLD_TRIGGERS_FOR_ACTS = Object.keys(TRIGGERS).filter((id) => id !== "achievement_unlocked");

const kindOf = (ops, kind) => Object.entries(ops).filter(([, spec]) => !spec.kinds || spec.kinds.includes(kind)).map(([op]) => op);

const freezeKind = (kind) => Object.freeze({
  ...kind,
  values: Object.freeze(new Set(kind.values)),
  statements: Object.freeze(new Set(kind.statements)),
  triggers: Object.freeze(new Set(kind.triggers)),
  variableScopes: Object.freeze([...kind.variableScopes]),
});

export const KINDS = Object.freeze({
  achievement: freezeKind({
    kind: "achievement",
    format: KIND_FORMATS.achievement,
    values: Object.keys(BASE_VALUE_OPS),
    statements: ACHIEVEMENT_STATEMENTS,
    triggers: Object.keys(TRIGGERS),
    variableScopes: VARIABLE_SCOPES,
    limits: LIMITS,
  }),
  event: freezeKind({
    kind: "event",
    format: KIND_FORMATS.event,
    values: [...Object.keys(BASE_VALUE_OPS).filter((op) => !ACHIEVEMENT_ONLY_VALUES.has(op)), ...kindOf(EXTRA_VALUE_OPS, "event")],
    statements: [...Object.keys(BASE_STATEMENT_OPS).filter((op) => !ACHIEVEMENT_ONLY_STATEMENTS.has(op)), ...kindOf(EXTRA_STATEMENT_OPS, "event")],
    triggers: [...WORLD_TRIGGERS_FOR_ACTS, "scripted_event", "called"],
    // An event's variables are its game's: what one device remembers cannot move a world.
    variableScopes: ["game"],
    limits: EVENT_LIMITS,
  }),
  mod: freezeKind({
    kind: "mod",
    format: KIND_FORMATS.mod,
    values: [...Object.keys(BASE_VALUE_OPS).filter((op) => !ACHIEVEMENT_ONLY_VALUES.has(op)), ...kindOf(EXTRA_VALUE_OPS, "mod")],
    statements: [...Object.keys(BASE_STATEMENT_OPS).filter((op) => !ACHIEVEMENT_ONLY_STATEMENTS.has(op)), ...kindOf(EXTRA_STATEMENT_OPS, "mod")],
    triggers: [...WORLD_TRIGGERS_FOR_ACTS, "scripted_event", "panel_button"],
    variableScopes: ["game"],
    limits: MOD_LIMITS,
  }),
});

export const isProgramKind = (value) => typeof value === "string" && Object.prototype.hasOwnProperty.call(KINDS, value);
export const vocabularyOf = (kind) => KINDS[kind] ?? KINDS.achievement;
// The kind a format names, or "" for none.
export const kindOfFormat = (format) => PROGRAM_KINDS.find((kind) => KIND_FORMATS[kind] === format) ?? "";
