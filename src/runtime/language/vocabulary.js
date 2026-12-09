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
//                 plus the mod's own figures (custom stats) and panel buttons,
//                 its buttons and menus on the game's interface, and its stage.
//   stage         a mod's stage (the owner, 2026-12-03: "a ton of freedom ...
//                 theoretically possible to create Appel on top of a game"): a
//                 window of sprites run frame by frame, with the keyboard and
//                 the mouse, collisions, clones, timers and messages. It reads
//                 the world and never writes it: it sends the mod's game side
//                 a message (sendToGame), whose programs may. A mod and its
//                 sprites may also send the game's other mods a text
//                 (sendToMods), which changes nothing by itself.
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

export const PROGRAM_KINDS = Object.freeze(["achievement", "event", "mod", "stage"]);
export const PROGRAM_VERSION = 1;
export const KIND_FORMATS = Object.freeze({
  achievement: "oh-achievement-program",
  event: "oh-event-program",
  mod: "oh-mod-program",
  stage: "oh-stage-program",
});

// An achievement's budget (unchanged since achievements shipped: a scenario's
// file that breaks one is refused, not trimmed).
// Blocks of an author's own in one program, and the inputs of one.
export const MAX_OWN_BLOCKS = 32;
export const MAX_BLOCK_PARAMS = 4;
export const BLOCK_ARG_NAMES = Object.freeze(["a", "b", "c", "d"]);
// The words the text form (language/text.js) gives a meaning of its own: a variable or a name with
// one of these is written in `back quotes`, and a block of the author's own, or one of its inputs,
// is never named one (check.js), so every checked program prints and reads back. Kept here, where
// the checker and the text form both read them.
export const RESERVED_WORDS = Object.freeze([
  "when", "if", "else", "repeat", "wait", "until", "for", "days", "within", "otherwise", "hold", "stop",
  "var", "profile", "and", "or", "not", "in", "is", "true", "false", "player", "progress", "none", "trigger", "define",
]);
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
// A stage runs every frame: more scripts and steps, the steps counted per run
// of a script and per frame (language/stageEngine.js).
export const STAGE_LIMITS = Object.freeze({ ...LIMITS, nodes: 8000, scripts: 128, variables: 128, depth: 28, steps: 20000, setSize: 2000 });

export const VALUE_TYPES = Object.freeze(["number", "text", "bool", "list", "any"]);
export const VARIABLE_TYPES = Object.freeze(["number", "text", "bool", "set"]);
export const VARIABLE_SCOPES = Object.freeze(["game", "profile"]);

// What a picker in the block editor offers for a text argument. The engine
// reads the value as text; the editor uses it to choose the menu.
export const PICKS = Object.freeze([
  "country", "region", "stat", "unitType", "treatyType", "relationStatus", "spyStatus",
  "projectStatus", "structureFamily", "difficulty", "group", "achievement", "warResult",
  "eventTag", "eventImportance", "puppetStatus", "puppetKind", "treatyAnswer", "peaceAnswer",
  "spyChange", "treatyEnd", "playerRole", "polityEnd", "date", "statementAudience", "strikeHits", "loanKind",
  // The events, mods and their words.
  "scriptedEvent", "modStat", "panel", "panelButton",
  // A mod's stage and interface: its sprites (and "edge", "mouse"), their
  // costumes, its backdrops, the keyboard's keys, colours, its buttons.
  "sprite", "costume", "key", "rotationStyle", "effect", "sound",
]);

const arg = (type, extra = {}) => Object.freeze({ type, ...extra });
const NUM = arg("number");
const TXT = arg("text");
const BOOL = arg("bool");
const ANY = arg("any");
const COUNTRY = arg("text", { pick: "country" });
const OPTIONAL_COUNTRY = arg("text", { pick: "country", optional: true });
const OPTIONAL_TXT = arg("text", { optional: true });
const SPRITE = arg("text", { pick: "sprite" });
const STAGE_ONLY = Object.freeze(["stage"]);
const MOD_ONLY = Object.freeze(["mod"]);
const MODS_AND_STAGES = Object.freeze(["mod", "stage"]);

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
const EVENTS_MODS_AND_STAGES = Object.freeze(["event", "mod", "stage"]);
export const EXTRA_VALUE_OPS = Object.freeze({
  // Chance, rolled by the engine from the game's own seed: the same game makes
  // the same rolls, so a turn undone and played again rolls the same.
  chance: { args: { percent: NUM }, returns: "bool", kinds: EVENTS_MODS_AND_STAGES },
  random: { args: { min: NUM, max: NUM }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  // Two values as one text ("War with " joined with a name).
  join: { args: { a: ANY, b: ANY }, returns: "text", kinds: EVENTS_MODS_AND_STAGES },
  // The answer the player gave to this script's last question (ask).
  answer: { args: {}, returns: "text", kinds: EVENTS_AND_MODS },
  // Whether a scripted event of this scenario has happened in this game.
  happened: { args: { event: arg("text", { pick: "scriptedEvent" }) }, returns: "bool", kinds: EVENTS_AND_MODS },
  // Whether this event's own conditions (the ones its simple form lists) hold now.
  rulesHold: { args: {}, returns: "bool", kinds: Object.freeze(["event"]) },
  // A figure of the mod's own, for a country (the mod's custom stats).
  modStat: { args: { country: COUNTRY, stat: arg("text", { pick: "modStat" }) }, returns: "number", kinds: Object.freeze(["mod"]) },
  // Government finances, as the player's Government Finances page shows them (language/financeReads.js):
  // the player's own country's only (the game shows no other's), none where the game keeps no books.
  // Money in millions of 2026 US dollars; revenue, spending and budget lines per 30 days.
  treasury: { args: { country: COUNTRY }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  revenue: { args: { country: COUNTRY }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  spending: { args: { country: COUNTRY }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  // A line of its assessed budget, by the name the budget gives it.
  revenueLine: { args: { country: COUNTRY, line: TXT }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  spendingLine: { args: { country: COUNTRY, line: TXT }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  // What it still owes on its loans, how many it owes on, what they cost a year (percent), and what is
  // left unpaid (ordinary bills and loan payments overdue).
  debt: { args: { country: COUNTRY }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  loanCount: { args: { country: COUNTRY }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  loanInterest: { args: { country: COUNTRY }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  arrears: { args: { country: COUNTRY }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  // The public statements a government has made in this game.
  statementCount: { args: { country: COUNTRY }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  // --- A stage's (x to the right, y up, 0 0 the middle; directions as a compass: 90 is right) ---
  spriteX: { args: { sprite: SPRITE }, returns: "number", kinds: STAGE_ONLY },
  spriteY: { args: { sprite: SPRITE }, returns: "number", kinds: STAGE_ONLY },
  spriteSize: { args: { sprite: SPRITE }, returns: "number", kinds: STAGE_ONLY },
  spriteDirection: { args: { sprite: SPRITE }, returns: "number", kinds: STAGE_ONLY },
  spriteCostume: { args: { sprite: SPRITE }, returns: "text", kinds: STAGE_ONLY },
  spriteShown: { args: { sprite: SPRITE }, returns: "bool", kinds: STAGE_ONLY },
  spriteExists: { args: { sprite: SPRITE }, returns: "bool", kinds: STAGE_ONLY },
  // Whether two sprites' pictures overlap (their opaque pixels); `other` may
  // be "edge" (the stage's edge) or "mouse" (the pointer).
  touching: { args: { sprite: SPRITE, other: SPRITE }, returns: "bool", kinds: STAGE_ONLY },
  // Whether a sprite's opaque pixels lie on a colour (#rrggbb) of what is drawn under it.
  touchingColor: { args: { sprite: SPRITE, color: TXT }, returns: "bool", kinds: STAGE_ONLY },
  distanceTo: { args: { sprite: SPRITE, other: SPRITE }, returns: "number", kinds: STAGE_ONLY },
  keyDown: { args: { key: arg("text", { pick: "key" }) }, returns: "bool", kinds: STAGE_ONLY },
  mouseX: { args: {}, returns: "number", kinds: STAGE_ONLY },
  mouseY: { args: {}, returns: "number", kinds: STAGE_ONLY },
  mouseDown: { args: {}, returns: "bool", kinds: STAGE_ONLY },
  // Seconds since the stage started, or since resetTimer().
  timer: { args: {}, returns: "number", kinds: STAGE_ONLY },
  costumeNumber: { args: { sprite: SPRITE }, returns: "number", kinds: STAGE_ONLY },
  // How loud the sprites' sounds play, from 0 to 100.
  volume: { args: {}, returns: "number", kinds: STAGE_ONLY },
  // An input of the block of the author's own that this step is in ("make a block").
  param: { args: {}, returns: "any", named: "param", kinds: EVENTS_MODS_AND_STAGES },
  // The width and height of the game's screen, in the sprites' own measure.
  screenWidth: { args: {}, returns: "number", kinds: STAGE_ONLY },
  screenHeight: { args: {}, returns: "number", kinds: STAGE_ONLY },
  // The colours of the theme the player has on ("accent", "background", "surface" or "text"), as
  // "#RRGGBB", and the theme's name: so a sprite can dress to match (setColor).
  themeColor: { args: { colour: arg("text", { pick: "themeColor" }) }, returns: "text", kinds: STAGE_ONLY },
  themeName: { args: {}, returns: "text", kinds: STAGE_ONLY },
  // The name of what a sprite is attached to (attachTo, scrollWith), or "" for a sprite that follows nothing.
  attachedTo: { args: { sprite: SPRITE }, returns: "text", kinds: STAGE_ONLY },
  // --- A sprite on the map (a place by latitude and longitude, north and east positive, and a height
  // above the ground in kilometres) ---
  // Where a sprite is on the map; one on the screen reads the place under it (0 where there is none).
  spriteLatitude: { args: { sprite: SPRITE }, returns: "number", kinds: STAGE_ONLY },
  spriteLongitude: { args: { sprite: SPRITE }, returns: "number", kinds: STAGE_ONLY },
  spriteAltitude: { args: { sprite: SPRITE }, returns: "number", kinds: STAGE_ONLY },
  // Whether the sprite is on the map (goToPlace) and not on the screen.
  onMap: { args: { sprite: SPRITE }, returns: "bool", kinds: STAGE_ONLY },
  // Kilometres between two sprites' places, the short way round the Earth; `other` may be "mouse".
  distanceKm: { args: { sprite: SPRITE, other: SPRITE }, returns: "number", kinds: STAGE_ONLY },
  // The map as the player sees it now: a globe or flat, how far in, and the place in its middle.
  mapIsGlobe: { args: {}, returns: "bool", kinds: STAGE_ONLY },
  mapZoom: { args: {}, returns: "number", kinds: STAGE_ONLY },
  mapLatitude: { args: {}, returns: "number", kinds: STAGE_ONLY },
  mapLongitude: { args: {}, returns: "number", kinds: STAGE_ONLY },
  // The place under the pointer (0 off the map).
  mouseLatitude: { args: {}, returns: "number", kinds: STAGE_ONLY },
  mouseLongitude: { args: {}, returns: "number", kinds: STAGE_ONLY },
  // What the player typed for the last askAndWait.
  typedAnswer: { args: {}, returns: "text", kinds: STAGE_ONLY },
  // More arithmetic and text, as Scratch has them.
  mod: { args: { a: NUM, b: NUM }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  power: { args: { a: NUM, b: NUM }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  sqrt: { args: { a: NUM }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  floor: { args: { a: NUM }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  ceiling: { args: { a: NUM }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  sin: { args: { a: NUM }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  cos: { args: { a: NUM }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  tan: { args: { a: NUM }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  ln: { args: { a: NUM }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  letterOf: { args: { index: NUM, text: TXT }, returns: "text", kinds: EVENTS_MODS_AND_STAGES },
  textLength: { args: { text: TXT }, returns: "number", kinds: EVENTS_MODS_AND_STAGES },
  textContains: { args: { text: TXT, part: TXT }, returns: "bool", kinds: EVENTS_MODS_AND_STAGES },
});

// Statements. `writes`: it changes the world (language/writes.js). `wait`: the
// script stops there until the player answers. Every action goes through one
// of the engine's own doors (language/actions.js); none writes a field itself.
export const EXTRA_STATEMENT_OPS = Object.freeze({
  // A comment, kept with the program: it does nothing.
  note: { args: {}, lists: [], noteText: true, kinds: Object.freeze(["achievement", "event", "mod", "stage"]) },
  // A message to the player, worked out as the script runs.
  message: { args: { text: TXT }, lists: [], kinds: EVENTS_MODS_AND_STAGES },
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
  // Every air wing within `km` of a place (500 at most; the twelve nearest) loses `by` points of its
  // strength (1 to 100); one left with none is destroyed. The armies and fleets within `km` are
  // struck as time next passes, through the forces engine's own door (forces/strikeOrders.js): the
  // same strength off each army (half for one dug in), and off each fleet over its toughness. What a
  // mod's strike does where it lands.
  damageUnitsNear: { args: { lat: NUM, lon: NUM, km: NUM, by: NUM }, lists: [], kinds: MOD_ONLY, writes: true },
  // A strike on armies, fleets or both (`hits`) as time next passes (`days` later, 0 to 30): by a
  // unit's name, a region's or a country's ("unit: X", "region: X", "country: X" where a name is
  // several), of `by` strength (1 to 100), struck by a country whose own are spared, or by nobody.
  // At most 24 wait at once.
  strikeForces: { args: { target: TXT, hits: arg("text", { pick: "strikeHits" }), by: NUM, striker: OPTIONAL_COUNTRY, days: arg("number", { optional: true }) }, lists: [], kinds: MOD_ONLY, writes: true },
  // The mod's own figures: shown in the country panel, read by nothing else.
  setModStat: { args: { country: COUNTRY, stat: arg("text", { pick: "modStat" }), to: NUM }, lists: [], kinds: Object.freeze(["mod"]) },
  changeModStat: { args: { country: COUNTRY, stat: arg("text", { pick: "modStat" }), by: NUM }, lists: [], kinds: Object.freeze(["mod"]) },
  // A message the mod's sprites hear ("when game message").
  sendToStage: { args: { text: TXT }, lists: [], kinds: MOD_ONLY },
  // A text every OTHER mod of the game hears ("when mod message"), on its game side and in its
  // sprites; never the sender. It only carries text: it changes nothing by itself.
  sendToMods: { args: { text: TXT }, lists: [], kinds: MODS_AND_STAGES },
  // A block of the author's own ("make a block": the program's \`blocks\`), run with up to four inputs.
  runBlock: { args: { a: arg("any", { optional: true }), b: arg("any", { optional: true }), c: arg("any", { optional: true }), d: arg("any", { optional: true }) }, lists: [], kinds: EVENTS_MODS_AND_STAGES, named: "block" },
  // --- A stage's ---
  goTo: { args: { sprite: SPRITE, x: NUM, y: NUM }, lists: [], kinds: STAGE_ONLY },
  moveBy: { args: { sprite: SPRITE, x: NUM, y: NUM }, lists: [], kinds: STAGE_ONLY },
  moveSteps: { args: { sprite: SPRITE, steps: NUM }, lists: [], kinds: STAGE_ONLY },
  pointIn: { args: { sprite: SPRITE, direction: NUM }, lists: [], kinds: STAGE_ONLY },
  turn: { args: { sprite: SPRITE, degrees: NUM }, lists: [], kinds: STAGE_ONLY },
  pointTowards: { args: { sprite: SPRITE, other: SPRITE }, lists: [], kinds: STAGE_ONLY },
  setCostume: { args: { sprite: SPRITE, costume: arg("text", { pick: "costume" }) }, lists: [], kinds: STAGE_ONLY },
  nextCostume: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  // (Not "setSize": that reads a set variable's size.)
  setSpriteSize: { args: { sprite: SPRITE, size: NUM }, lists: [], kinds: STAGE_ONLY },
  changeSpriteSize: { args: { sprite: SPRITE, by: NUM }, lists: [], kinds: STAGE_ONLY },
  show: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  hide: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  goToFront: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  // A speech bubble over the sprite ("" takes it away).
  say: { args: { sprite: SPRITE, text: TXT }, lists: [], kinds: STAGE_ONLY },
  // Words on the stage itself, kept under a label (a score, a title), until hideText.
  showText: { args: { label: TXT, text: TXT, x: NUM, y: NUM }, lists: [], kinds: STAGE_ONLY },
  hideText: { args: { label: TXT }, lists: [], kinds: STAGE_ONLY },
  // Every "when message received" script of the stage runs.
  broadcast: { args: { message: TXT }, lists: [], kinds: STAGE_ONLY },
  // A copy of a sprite under a new name, which "when clone started" scripts hear.
  cloneSprite: { args: { sprite: SPRITE, name: TXT }, lists: [], kinds: STAGE_ONLY },
  // A copy taken away (a sprite of the mod's own stays).
  deleteSprite: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  resetTimer: { args: {}, lists: [], kinds: STAGE_ONLY },
  setX: { args: { sprite: SPRITE, x: NUM }, lists: [], kinds: STAGE_ONLY },
  setY: { args: { sprite: SPRITE, y: NUM }, lists: [], kinds: STAGE_ONLY },
  changeX: { args: { sprite: SPRITE, by: NUM }, lists: [], kinds: STAGE_ONLY },
  changeY: { args: { sprite: SPRITE, by: NUM }, lists: [], kinds: STAGE_ONLY },
  // To another sprite, "mouse", or "random" (anywhere on the screen).
  goToSprite: { args: { sprite: SPRITE, other: SPRITE }, lists: [], kinds: STAGE_ONLY },
  // Over some seconds, a little each frame; the script waits until it arrives.
  glide: { args: { sprite: SPRITE, seconds: NUM, x: NUM, y: NUM }, lists: [], kinds: STAGE_ONLY, wait: true },
  bounceOnEdge: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  // "all around", "left-right" or "don't rotate".
  setRotationStyle: { args: { sprite: SPRITE, style: arg("text", { pick: "rotationStyle" }) }, lists: [], kinds: STAGE_ONLY },
  sayFor: { args: { sprite: SPRITE, text: TXT, seconds: NUM }, lists: [], kinds: STAGE_ONLY, wait: true },
  // "ghost" (see-through) or "brightness", each from 0 to 100 (brightness from -100).
  setEffect: { args: { sprite: SPRITE, effect: arg("text", { pick: "effect" }), to: NUM }, lists: [], kinds: STAGE_ONLY },
  changeEffect: { args: { sprite: SPRITE, effect: arg("text", { pick: "effect" }), by: NUM }, lists: [], kinds: STAGE_ONLY },
  clearEffects: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  // The sprite's picture tinted with a colour ("#RRGGBB", as themeColor gives): white becomes the
  // colour, shades keep their shading. One of the game's own takes it as its ground. clearColor undoes it.
  setColor: { args: { sprite: SPRITE, colour: TXT }, lists: [], kinds: STAGE_ONLY },
  clearColor: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  // The sprite follows `to` (a sprite, or one of the game's own parts by its name) from the place it
  // has now: it moves with it, is drawn only while it is on the screen, and is cut to its box.
  attachTo: { args: { sprite: SPRITE, to: SPRITE }, lists: [], kinds: STAGE_ONLY },
  // As attachTo, and the sprite also moves as the game part `to` is scrolled.
  scrollWith: { args: { sprite: SPRITE, to: SPRITE }, lists: [], kinds: STAGE_ONLY },
  // The sprite follows nothing any more, and stays where it is on the screen.
  detach: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  goToBack: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  changeLayer: { args: { sprite: SPRITE, by: NUM }, lists: [], kinds: STAGE_ONLY },
  // A copy of the sprite whose script this is, under a name the game gives it.
  cloneMyself: { args: {}, lists: [], kinds: STAGE_ONLY },
  // The broadcast's scripts run, and this one waits until they have all ended.
  broadcastAndWait: { args: { message: TXT }, lists: [], kinds: STAGE_ONLY, wait: true },
  // A box for the player to type in; typedAnswer() then reads it.
  askAndWait: { args: { question: TXT }, lists: [], kinds: STAGE_ONLY, wait: true },
  stopAll: { args: {}, lists: [], kinds: STAGE_ONLY },
  stopOtherScripts: { args: {}, lists: [], kinds: STAGE_ONLY },
  // Sounds (a sprite's own, by name): started and left playing, or played to their end.
  playSound: { args: { sound: arg("text", { pick: "sound" }) }, lists: [], kinds: STAGE_ONLY },
  playSoundUntilDone: { args: { sound: arg("text", { pick: "sound" }) }, lists: [], kinds: STAGE_ONLY, wait: true },
  stopAllSounds: { args: {}, lists: [], kinds: STAGE_ONLY },
  setVolume: { args: { to: NUM }, lists: [], kinds: STAGE_ONLY },
  changeVolume: { args: { by: NUM }, lists: [], kinds: STAGE_ONLY },
  // --- A sprite on the map: it pans, zooms and turns with the map, flat or globe; on the globe it is
  // not drawn behind the Earth, and its altitude lifts it off the ground. ---
  goToPlace: { args: { sprite: SPRITE, lat: NUM, lon: NUM }, lists: [], kinds: STAGE_ONLY },
  // Kilometres above the ground (0 to 400000). A sprite on the screen is put on the map where it is.
  setAltitude: { args: { sprite: SPRITE, km: NUM }, lists: [], kinds: STAGE_ONLY },
  // Degrees east (round the world and on) and north (held at the poles).
  changeLongitude: { args: { sprite: SPRITE, by: NUM }, lists: [], kinds: STAGE_ONLY },
  changeLatitude: { args: { sprite: SPRITE, by: NUM }, lists: [], kinds: STAGE_ONLY },
  // To where the map writes a country's name, or to a region's middle.
  goToCountry: { args: { sprite: SPRITE, country: COUNTRY }, lists: [], kinds: STAGE_ONLY },
  goToRegion: { args: { sprite: SPRITE, region: arg("text", { pick: "region" }) }, lists: [], kinds: STAGE_ONLY },
  // Back to a sprite of the screen, where it now appears.
  leaveMap: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  pointTowardsPlace: { args: { sprite: SPRITE, lat: NUM, lon: NUM }, lists: [], kinds: STAGE_ONLY },
  // The player's view of the map: flown there (the script waits until it arrives, five seconds at
  // most), or put there at once.
  flyTo: { args: { lat: NUM, lon: NUM, zoom: NUM }, lists: [], kinds: STAGE_ONLY, wait: true },
  lookAt: { args: { lat: NUM, lon: NUM }, lists: [], kinds: STAGE_ONLY },
  // Drawings on the map, each under a name (drawn again under its name, it is replaced). Colours are
  // "#RRGGBB". They change nothing of the world: a painted region is tinted, never given away.
  drawLine: { args: { name: TXT, lat1: NUM, lon1: NUM, lat2: NUM, lon2: NUM, colour: TXT, width: NUM }, lists: [], kinds: STAGE_ONLY },
  drawCircle: { args: { name: TXT, lat: NUM, lon: NUM, km: NUM, colour: TXT }, lists: [], kinds: STAGE_ONLY },
  paintRegion: { args: { region: arg("text", { pick: "region" }), colour: TXT }, lists: [], kinds: STAGE_ONLY },
  paintCountry: { args: { country: COUNTRY, colour: TXT }, lists: [], kinds: STAGE_ONLY },
  // A drawing by its name; a painted region or country by its own name.
  eraseDrawing: { args: { name: TXT }, lists: [], kinds: STAGE_ONLY },
  eraseAllDrawings: { args: {}, lists: [], kinds: STAGE_ONLY },
  // A strike flown across the map from one place to another, with a blast where it lands. The script
  // waits until it lands (0.2 to 20 seconds); what it does there is the mod's own (sendToGame).
  strike: { args: { fromLat: NUM, fromLon: NUM, toLat: NUM, toLon: NUM, seconds: NUM, colour: TXT }, lists: [], kinds: STAGE_ONLY, wait: true },
  // One of the game's own buttons does what it always does (its default script is just this).
  doNormalJob: { args: { sprite: SPRITE }, lists: [], kinds: STAGE_ONLY },
  // A message the mod's game side hears ("when stage message"): its programs may change the world.
  sendToGame: { args: { text: TXT }, lists: [], kinds: STAGE_ONLY },
  // Waits in a stage pass in seconds and frames, not in game days.
  waitSeconds: { args: { seconds: NUM }, lists: [], kinds: STAGE_ONLY, wait: true },
  // Its steps again and again, one round a frame, until the stage stops.
  forever: { args: {}, lists: ["do"], kinds: STAGE_ONLY, wait: true },
  // Its steps one round a frame until `cond` holds.
  repeatUntil: { args: { cond: BOOL }, lists: ["do"], kinds: STAGE_ONLY, wait: true },
});

// Every value and statement the language has.
export const VALUE_OPS = Object.freeze({ ...BASE_VALUE_OPS, ...EXTRA_VALUE_OPS });
export const STATEMENT_OPS = Object.freeze({ ...BASE_STATEMENT_OPS, ...EXTRA_STATEMENT_OPS });
// The statements after which a script is waiting.
export const WAIT_OPS = Object.freeze(new Set(["waitUntil", "waitHeld", "waitDays", "waitFor", "hold", "ask", "waitSeconds", "forever", "repeatUntil", "glide", "sayFor", "broadcastAndWait", "askAndWait", "playSoundUntilDone", "flyTo", "strike"]));
// The statements that change the world.
export const WRITE_OPS = Object.freeze(new Set(Object.entries(STATEMENT_OPS).filter(([, spec]) => spec.writes).map(([op]) => op)));
// The statements a scripted event or mod may use to talk to the player, which change nothing.
export const DISPLAY_OPS = Object.freeze(new Set(["toast", "message", "notice", "setModStat", "changeModStat", "note",
  "sendToStage", "sendToMods"]));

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
  // The mod's stage sent its game side a message (sendToGame): only that mod hears it.
  stage_message: { fields: { text: tf("text") }, targeted: true },
  // Another mod of the game sent a text (sendToMods): its name, and the text. Never the mod's own.
  mod_message: { fields: { from: tf("text"), text: tf("text") } },
  // --- A stage's ---
  // The stage started (its green flag).
  green_flag: { fields: {} },
  // The player put on another theme, or changed a colour of their own one.
  theme_changed: { fields: {} },
  // Every frame (some 30 a second): how many so far, and the seconds since the last.
  frame: { fields: { frame: tf("number"), seconds: tf("number") } },
  key_pressed: { fields: { key: tf("text", "key") } },
  sprite_clicked: { fields: { sprite: tf("text", "sprite"), x: tf("number"), y: tf("number") } },
  // The sprite whose script this is was clicked (a game button's default script starts here).
  this_sprite_clicked: { fields: { x: tf("number"), y: tf("number") } },
  stage_clicked: { fields: { x: tf("number"), y: tf("number") } },
  message_received: { fields: { message: tf("text") } },
  clone_started: { fields: { sprite: tf("text", "sprite"), original: tf("text", "sprite") } },
  // A sprite, or one of the game's own parts the stage names, came onto the screen or left it.
  sprite_appeared: { fields: { sprite: tf("text", "sprite") } },
  sprite_gone: { fields: { sprite: tf("text", "sprite") } },
  // The player clicked the map (and no sprite): the place, and the country and region there by
  // their names ("" over the sea). The game's own answer to the click goes on as ever.
  map_clicked: { fields: { lat: tf("number"), lon: tf("number"), country: tf("text", "country"), region: tf("text", "region") } },
  // The mod's game side sent the stage a message (sendToStage).
  game_message: { fields: { text: tf("text") } },
});
// The triggers only a stage hears.
export const STAGE_TRIGGERS = Object.freeze(["green_flag", "frame", "key_pressed", "sprite_clicked", "this_sprite_clicked", "stage_clicked", "message_received", "clone_started", "game_message", "theme_changed", "sprite_appeared", "sprite_gone", "map_clicked"]);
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
    // A mod reads the device's achievements too ("if the achievement is unlocked, something happens": the owner, 2026-12-07).
    values: [...Object.keys(BASE_VALUE_OPS).filter((op) => op !== "progress"), ...kindOf(EXTRA_VALUE_OPS, "mod")],
    statements: [...Object.keys(BASE_STATEMENT_OPS).filter((op) => !ACHIEVEMENT_ONLY_STATEMENTS.has(op)), ...kindOf(EXTRA_STATEMENT_OPS, "mod")],
    triggers: [...WORLD_TRIGGERS_FOR_ACTS, "achievement_unlocked", "scripted_event", "panel_button", "stage_message", "mod_message"],
    variableScopes: ["game"],
    limits: MOD_LIMITS,
  }),
  stage: freezeKind({
    kind: "stage",
    format: KIND_FORMATS.stage,
    values: [...Object.keys(BASE_VALUE_OPS).filter((op) => op !== "progress"), ...kindOf(EXTRA_VALUE_OPS, "stage")],
    // A stage's own flow: its waits are seconds and frames, never game days.
    statements: [...Object.keys(BASE_STATEMENT_OPS).filter((op) => !ACHIEVEMENT_ONLY_STATEMENTS.has(op) && !["waitHeld", "waitDays", "waitFor", "hold"].includes(op)), ...kindOf(EXTRA_STATEMENT_OPS, "stage")],
    triggers: [...STAGE_TRIGGERS, "achievement_unlocked", "mod_message"],
    variableScopes: ["game"],
    limits: STAGE_LIMITS,
  }),
});

export const isProgramKind = (value) => typeof value === "string" && Object.prototype.hasOwnProperty.call(KINDS, value);
export const vocabularyOf = (kind) => KINDS[kind] ?? KINDS.achievement;
// The kind a format names, or "" for none.
export const kindOfFormat = (format) => PROGRAM_KINDS.find((kind) => KIND_FORMATS[kind] === format) ?? "";
