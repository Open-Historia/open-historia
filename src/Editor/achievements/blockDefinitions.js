/*! Open Historia — the achievement blocks © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The blocks a scenario's author builds an achievement from in the Workshop,
// Scratch-like: a trigger hat ("when a war ends") with the statements stacked
// under it, values that snap into slots ("regions held by [the player]"), and
// menus filled from the scenario itself (its countries, regions, figures, unit
// types, groups).
//
// Every block is one node of the achievement program format
// (runtime/achievements/programFormat.js), and the blocks are made FROM that
// format's tables: a value op is a reporter, a statement op a stacking block, a
// trigger a hat, and a text argument the format gives a picker (`pick`) is a
// slot holding a shadow menu block, which any reporter can replace. What the
// editor saves is the program (astBlocks.js), never Blockly's own JSON.
//
// The words on the blocks are in BLOCK_TEXT, TRIGGER_TEXT, FIELD_TEXT and
// OPTION_TEXT below, under keys the language extractor reads, each a sentence
// with {{slots}}; the editor translates them through the shipped packs when it
// defines the blocks (defineAchievementBlocks `translate`), so a language
// can put the slots where it needs them. The workspace itself is marked
// data-no-translate: the page's translator never touches Blockly's drawing.
//
// Blockly is handed in (defineAchievementBlocks(Blockly)), never imported
// here, so this file loads in plain Node for the tests and the game's main
// bundle never carries Blockly.

import { ALL_TRIGGERS as TRIGGERS, ALL_TRIGGER_IDS as TRIGGER_IDS, KINDS, STATEMENT_OPS, VALUE_OPS } from "../../runtime/language/vocabulary.js";
import { GAME_FIGURES } from "../../runtime/achievements/worldFacts.js";
import { UNIT_TYPES } from "../../runtime/unitTypes.js";
import { EVENT_TAG_ENUM } from "../../runtime/eventTags.js";
import { DIFFICULTY_LEVELS } from "../../runtime/difficulty.js";
import { BLOCK_FAMILIES, blockStyleName } from "./blocklyTheme.js";

// Every detail any trigger gives (and a question's answer), in order of first appearance.
export const ALL_FIELDS = Object.freeze([...new Set([...TRIGGER_IDS.flatMap((id) => Object.keys(TRIGGERS[id].fields)), "choice", "question"])]);

// --- Names of the blocks ----------------------------------------------------------

const SAFE_OP_NAMES = Object.freeze({
  "+": "add", "-": "subtract", "*": "multiply", "/": "divide",
  "=": "equals", "!=": "differs", "<": "less", "<=": "atMost", ">": "greater", ">=": "atLeast",
});
export const valueBlockType = (op) => `oh_v_${SAFE_OP_NAMES[op] ?? op}`;
export const statementBlockType = (op) => `oh_s_${op}`;
export const hatBlockType = (trigger) => `oh_when_${trigger}`;
export const pickBlockType = (pick) => `oh_pick_${pick}`;
// "if" with an otherwise, and the four shapes of "wait for": with or without
// a time limit, for a trigger or for a date.
export const IF_ELSE_BLOCK = "oh_s_if_else";
export const WAIT_FOR_BLOCKS = Object.freeze({
  plain: "oh_s_waitFor",
  within: "oh_s_waitFor_within",
  date: "oh_s_waitFor_date",
  dateWithin: "oh_s_waitFor_date_within",
});

// The menu values that are no text of their own.
export const PLAYER_VALUE = "@player";
export const ANY_VALUE = "@any";

// What each value type connects to (Blockly's own type names).
// i18n-ignore: Blockly's connection types, never shown.
export const CHECKS = Object.freeze({ number: "Number", text: "String", bool: "Boolean", list: "Array", any: null });

// --- The words -----------------------------------------------------------------

// Each block's words: `blockLabel` (read by the language extractor, and
// translated) or `layout` (symbols only, never translated). {{name}} is an
// argument's slot, a named field's menu, or a literal's own field ({{value}}).
export const BLOCK_TEXT = Object.freeze({
  num: { layout: "{{value}}" },
  text: { layout: "{{value}}" },
  bool: { layout: "{{value}}" },
  player: { blockLabel: "the player's country" },
  field: { blockLabel: "trigger's {{name}}" },
  var: { layout: "{{name}}" },
  progress: { blockLabel: "progress" },
  date: { blockLabel: "the date" },
  year: { blockLabel: "the year" },
  daysPlayed: { blockLabel: "days played" },
  yearsPlayed: { blockLabel: "years played" },
  round: { blockLabel: "the turn number" },
  difficulty: { blockLabel: "the difficulty" },
  scenarioName: { blockLabel: "the scenario's name" },
  sharedGame: { blockLabel: "a shared game" },
  "+": { layout: "{{a}} + {{b}}" },
  "-": { layout: "{{a}} − {{b}}" },
  "*": { layout: "{{a}} × {{b}}" },
  "/": { layout: "{{a}} ÷ {{b}}" },
  min: { blockLabel: "the smaller of {{a}} and {{b}}" },
  max: { blockLabel: "the larger of {{a}} and {{b}}" },
  abs: { blockLabel: "{{a}} without its sign" },
  roundOff: { blockLabel: "{{a}} rounded" },
  "=": { layout: "{{a}} = {{b}}" },
  "!=": { layout: "{{a}} ≠ {{b}}" },
  "<": { layout: "{{a}} < {{b}}" },
  "<=": { layout: "{{a}} ≤ {{b}}" },
  ">": { layout: "{{a}} > {{b}}" },
  ">=": { layout: "{{a}} ≥ {{b}}" },
  and: { blockLabel: "{{a}} and {{b}}" },
  or: { blockLabel: "{{a}} or {{b}}" },
  not: { blockLabel: "not {{a}}" },
  contains: { blockLabel: "{{list}} includes {{item}}" },
  length: { blockLabel: "how many in {{list}}" },
  item: { blockLabel: "name {{index}} of {{list}}" },
  setHas: { blockLabel: "{{name}} includes {{item}}" },
  setSize: { blockLabel: "how many in {{name}}" },
  dateAfter: { blockLabel: "{{a}} is after {{b}}" },
  regionCount: { blockLabel: "regions held by {{country}}" },
  regionShare: { blockLabel: "percent of the map held by {{country}}" },
  regionTotal: { blockLabel: "regions on the map" },
  regionRank: { blockLabel: "size rank of {{country}}" },
  largestCountry: { blockLabel: "the largest country" },
  regionOwner: { blockLabel: "holder of {{region}}" },
  ownsRegion: { blockLabel: "{{country}} holds {{region}}" },
  polityExists: { blockLabel: "{{country}} exists" },
  polityCount: { blockLabel: "number of countries" },
  stat: { blockLabel: "{{stat}} of {{country}}" },
  relation: { blockLabel: "relations between {{a}} and {{b}}" },
  relationStatus: { blockLabel: "relationship between {{a}} and {{b}}" },
  relationCount: { blockLabel: "countries {{country}} is {{status}} with" },
  treatyInForce: { blockLabel: "{{type}} in force between {{a}} and {{b}}" },
  treatyCount: { blockLabel: "{{type}} treaties of {{country}}" },
  puppetCount: { blockLabel: "puppets of {{country}}" },
  overlordOf: { blockLabel: "overlord of {{country}}" },
  atWar: { blockLabel: "{{a}} is at war with {{b}}" },
  warCount: { blockLabel: "wars {{country}} is fighting" },
  everAtWar: { blockLabel: "{{a}} has fought {{b}}" },
  warsWon: { blockLabel: "wars won by {{country}}" },
  warsLost: { blockLabel: "wars lost by {{country}}" },
  unitCount: { blockLabel: "{{unitType}} units of {{country}}" },
  structureCount: { blockLabel: "{{family}} structures of {{country}}" },
  spyCount: { blockLabel: "{{status}} spies of {{country}}" },
  projectCount: { blockLabel: "{{status}} projects of {{country}}" },
  groupExists: { blockLabel: "the group {{group}} exists" },
  isGroup: { blockLabel: "{{country}} is a group" },
  groupCount: { blockLabel: "number of groups" },
  groupRegions: { blockLabel: "regions controlled by {{group}}" },
  achievementsUnlocked: { blockLabel: "achievements unlocked" },
  achievementUnlocked: { blockLabel: "the achievement {{achievement}} is unlocked" },
  // A scripted event's and a mod's values.
  chance: { blockLabel: "chance of {{percent}} percent" },
  random: { blockLabel: "a random number from {{min}} to {{max}}" },
  join: { blockLabel: "{{a}} joined with {{b}}" },
  answer: { blockLabel: "the player's answer" },
  happened: { blockLabel: "the event {{event}} has happened" },
  rulesHold: { blockLabel: "this event's conditions hold" },
  modStat: { blockLabel: "{{stat}} of {{country}} (this mod's)" },
  treasury: { blockLabel: "cash in the Treasury of {{country}} (millions)" },
  revenue: { blockLabel: "revenue of {{country}} per 30 days (millions)" },
  spending: { blockLabel: "ordinary spending of {{country}} per 30 days (millions)" },
  revenueLine: { blockLabel: "the revenue line {{line}} of {{country}} (millions)" },
  spendingLine: { blockLabel: "the spending line {{line}} of {{country}} (millions)" },
  debt: { blockLabel: "what {{country}} owes on its loans (millions)" },
  loanCount: { blockLabel: "loans {{country}} owes on" },
  loanInterest: { blockLabel: "interest on the loans of {{country}} (percent a year)" },
  arrears: { blockLabel: "what {{country}} has left unpaid (millions)" },
  statementCount: { blockLabel: "public statements made by {{country}}" },
  // A stage's values.
  spriteX: { blockLabel: "x of {{sprite}}" },
  spriteY: { blockLabel: "y of {{sprite}}" },
  spriteSize: { blockLabel: "size of {{sprite}}" },
  spriteDirection: { blockLabel: "direction of {{sprite}}" },
  spriteCostume: { blockLabel: "costume of {{sprite}}" },
  spriteShown: { blockLabel: "{{sprite}} is shown" },
  spriteExists: { blockLabel: "{{sprite}} exists" },
  touching: { blockLabel: "{{sprite}} touches {{other}}" },
  touchingColor: { blockLabel: "{{sprite}} touches the colour {{color}}" },
  distanceTo: { blockLabel: "distance from {{sprite}} to {{other}}" },
  keyDown: { blockLabel: "key {{key}} is held" },
  mouseX: { blockLabel: "mouse x" },
  mouseY: { blockLabel: "mouse y" },
  mouseDown: { blockLabel: "the mouse is down" },
  timer: { blockLabel: "timer" },
  costumeNumber: { blockLabel: "costume number of {{sprite}}" },
  volume: { blockLabel: "the volume" },
  param: { blockLabel: "my block's input {{name}}" },
  screenWidth: { blockLabel: "the screen's width" },
  themeColor: { blockLabel: "the theme's {{colour}} colour" },
  themeName: { blockLabel: "the theme's name" },
  attachedTo: { blockLabel: "what {{sprite}} is attached to" },
  screenHeight: { blockLabel: "the screen's height" },
  typedAnswer: { blockLabel: "what the player typed" },
  spriteLatitude: { blockLabel: "latitude of {{sprite}}" },
  spriteLongitude: { blockLabel: "longitude of {{sprite}}" },
  spriteAltitude: { blockLabel: "altitude of {{sprite}} in km" },
  onMap: { blockLabel: "{{sprite}} is on the map" },
  distanceKm: { blockLabel: "km from {{sprite}} to {{other}}" },
  mapIsGlobe: { blockLabel: "the map is a globe" },
  mapZoom: { blockLabel: "the map's zoom" },
  mapLatitude: { blockLabel: "latitude the map looks at" },
  mapLongitude: { blockLabel: "longitude the map looks at" },
  mouseLatitude: { blockLabel: "mouse latitude" },
  mouseLongitude: { blockLabel: "mouse longitude" },
  mod: { blockLabel: "{{a}} mod {{b}}" },
  power: { blockLabel: "{{a}} to the power {{b}}" },
  sqrt: { blockLabel: "square root of {{a}}" },
  floor: { blockLabel: "{{a}} rounded down" },
  ceiling: { blockLabel: "{{a}} rounded up" },
  sin: { blockLabel: "sin of {{a}}" },
  cos: { blockLabel: "cos of {{a}}" },
  tan: { blockLabel: "tan of {{a}}" },
  ln: { blockLabel: "ln of {{a}}" },
  letterOf: { blockLabel: "letter {{index}} of {{text}}" },
  textLength: { blockLabel: "length of {{text}}" },
  textContains: { blockLabel: "{{text}} contains {{part}}" },
  // Statements.
  unlock: { blockLabel: "unlock this achievement" },
  setProgress: { blockLabel: "set progress to {{value}}" },
  addProgress: { blockLabel: "add {{value}} to progress" },
  setVar: { blockLabel: "set {{name}} to {{value}}" },
  changeVar: { blockLabel: "change {{name}} by {{by}}" },
  addToSet: { blockLabel: "add {{item}} to {{name}}" },
  clearSet: { blockLabel: "empty {{name}}" },
  toast: { blockLabel: "show the message {{text}}" },
  if: { blockLabel: "if {{cond}} then" },
  repeat: { blockLabel: "repeat {{times}} times" },
  waitUntil: { blockLabel: "wait until {{cond}}" },
  waitHeld: { blockLabel: "wait until {{cond}} has held for {{days}} days" },
  waitDays: { blockLabel: "wait {{days}} days" },
  waitFor: { blockLabel: "wait for {{trigger}}" },
  waitForWithin: { blockLabel: "wait for {{trigger}} within {{within}} days" },
  waitForDate: { blockLabel: "wait for the date {{date}}" },
  waitForDateWithin: { blockLabel: "wait for the date {{date}} within {{within}} days" },
  hold: { blockLabel: "keep {{cond}} true for {{days}} days" },
  stop: { blockLabel: "stop this script" },
  note: { blockLabel: "note: {{text}}" },
  // What a scripted event or a mod does.
  message: { blockLabel: "show the message {{text}}" },
  notice: { blockLabel: "show a notice titled {{title}} saying {{text}}" },
  happen: { blockLabel: "this event happens, with the outcome {{outcome}}" },
  callEvent: { blockLabel: "call the event {{event}}" },
  addEvent: { blockLabel: "write an event into the history titled {{title}} saying {{text}}" },
  tellAi: { blockLabel: "tell the AI {{text}}" },
  ask: { blockLabel: "ask the player {{question}} with the answers {{a}} {{b}} {{c}} {{d}}" },
  changeStat: { blockLabel: "change {{stat}} of {{country}} by {{by}}" },
  setStat: { blockLabel: "set {{stat}} of {{country}} to {{to}}" },
  moveRegion: { blockLabel: "give {{region}} to {{to}}" },
  dissolveCountry: { blockLabel: "dissolve {{country}}, its land to {{heir}}" },
  startWar: { blockLabel: "{{attacker}} goes to war with {{defender}}, named {{name}}" },
  endWar: { blockLabel: "end the war between {{a}} and {{b}}, lost by {{loser}}" },
  signTreaty: { blockLabel: "{{a}} and {{b}} sign {{type}}" },
  endTreaty: { blockLabel: "end {{type}} between {{a}} and {{b}}" },
  changeRelation: { blockLabel: "change relations between {{a}} and {{b}} by {{by}}" },
  addUnits: { blockLabel: "raise {{count}} {{unitType}} units for {{country}} in {{region}}" },
  setModStat: { blockLabel: "set this mod's {{stat}} of {{country}} to {{to}}" },
  changeModStat: { blockLabel: "change this mod's {{stat}} of {{country}} by {{by}}" },
  sendToStage: { blockLabel: "tell this mod's sprites {{text}}" },
  sendToMods: { blockLabel: "tell the other mods {{text}}" },
  // A stage's.
  goTo: { blockLabel: "move {{sprite}} to x {{x}} y {{y}}" },
  moveBy: { blockLabel: "move {{sprite}} by x {{x}} y {{y}}" },
  moveSteps: { blockLabel: "move {{sprite}} {{steps}} steps" },
  pointIn: { blockLabel: "point {{sprite}} in direction {{direction}}" },
  turn: { blockLabel: "turn {{sprite}} by {{degrees}} degrees" },
  pointTowards: { blockLabel: "point {{sprite}} towards {{other}}" },
  setCostume: { blockLabel: "dress {{sprite}} in the costume {{costume}}" },
  nextCostume: { blockLabel: "next costume of {{sprite}}" },
  setSpriteSize: { blockLabel: "set the size of {{sprite}} to {{size}} percent" },
  changeSpriteSize: { blockLabel: "change the size of {{sprite}} by {{by}}" },
  show: { blockLabel: "show {{sprite}}" },
  hide: { blockLabel: "hide {{sprite}}" },
  goToFront: { blockLabel: "bring {{sprite}} to the front" },
  say: { blockLabel: "{{sprite}} says {{text}}" },
  showText: { blockLabel: "write {{text}} as {{label}} at x {{x}} y {{y}}" },
  hideText: { blockLabel: "rub out {{label}}" },
  broadcast: { blockLabel: "broadcast {{message}}" },
  cloneSprite: { blockLabel: "copy {{sprite}} as {{name}}" },
  deleteSprite: { blockLabel: "take away the copy {{sprite}}" },
  resetTimer: { blockLabel: "reset the timer" },
  setX: { blockLabel: "set x of {{sprite}} to {{x}}" },
  setY: { blockLabel: "set y of {{sprite}} to {{y}}" },
  changeX: { blockLabel: "change x of {{sprite}} by {{by}}" },
  changeY: { blockLabel: "change y of {{sprite}} by {{by}}" },
  goToSprite: { blockLabel: "move {{sprite}} to {{other}}" },
  glide: { blockLabel: "glide {{sprite}} for {{seconds}} seconds to x {{x}} y {{y}}" },
  bounceOnEdge: { blockLabel: "if {{sprite}} is on the edge, bounce" },
  setRotationStyle: { blockLabel: "set how {{sprite}} turns to {{style}}" },
  sayFor: { blockLabel: "{{sprite}} says {{text}} for {{seconds}} seconds" },
  setEffect: { blockLabel: "set the {{effect}} effect of {{sprite}} to {{to}}" },
  changeEffect: { blockLabel: "change the {{effect}} effect of {{sprite}} by {{by}}" },
  clearEffects: { blockLabel: "clear the effects of {{sprite}}" },
  setColor: { blockLabel: "set the colour of {{sprite}} to {{colour}}" },
  clearColor: { blockLabel: "clear the colour of {{sprite}}" },
  attachTo: { blockLabel: "attach {{sprite}} to {{to}}" },
  scrollWith: { blockLabel: "attach {{sprite}} to {{to}} and scroll with it" },
  detach: { blockLabel: "detach {{sprite}}" },
  goToBack: { blockLabel: "send {{sprite}} to the back" },
  changeLayer: { blockLabel: "move {{sprite}} forward {{by}} layers" },
  cloneMyself: { blockLabel: "make a copy of myself" },
  broadcastAndWait: { blockLabel: "broadcast {{message}} and wait" },
  askAndWait: { blockLabel: "ask {{question}} and wait" },
  stopAll: { blockLabel: "stop every script" },
  stopOtherScripts: { blockLabel: "stop this sprite's other scripts" },
  doNormalJob: { blockLabel: "{{sprite}} does its normal job" },
  sendToGame: { blockLabel: "tell the game {{text}}" },
  waitSeconds: { blockLabel: "wait {{seconds}} seconds" },
  forever: { blockLabel: "forever" },
  repeatUntil: { blockLabel: "repeat until {{cond}}" },
  // A stage's, on the map.
  goToPlace: { blockLabel: "put {{sprite}} on the map at latitude {{lat}} longitude {{lon}}" },
  setAltitude: { blockLabel: "set the altitude of {{sprite}} to {{km}} km" },
  changeLongitude: { blockLabel: "change the longitude of {{sprite}} by {{by}}" },
  changeLatitude: { blockLabel: "change the latitude of {{sprite}} by {{by}}" },
  goToCountry: { blockLabel: "put {{sprite}} on the map at {{country}}" },
  goToRegion: { blockLabel: "put {{sprite}} on the map at the region {{region}}" },
  leaveMap: { blockLabel: "take {{sprite}} off the map" },
  pointTowardsPlace: { blockLabel: "point {{sprite}} towards latitude {{lat}} longitude {{lon}}" },
  flyTo: { blockLabel: "fly the map to latitude {{lat}} longitude {{lon}} zoom {{zoom}}" },
  lookAt: { blockLabel: "look at latitude {{lat}} longitude {{lon}}" },
  drawLine: { blockLabel: "draw the line {{name}} from latitude {{lat1}} longitude {{lon1}} to latitude {{lat2}} longitude {{lon2}} in {{colour}} width {{width}}" },
  drawCircle: { blockLabel: "draw the circle {{name}} at latitude {{lat}} longitude {{lon}} of {{km}} km in {{colour}}" },
  paintRegion: { blockLabel: "paint the region {{region}} {{colour}}" },
  paintCountry: { blockLabel: "paint {{country}} {{colour}}" },
  eraseDrawing: { blockLabel: "rub out the drawing {{name}}" },
  eraseAllDrawings: { blockLabel: "rub out every drawing" },
  strike: { blockLabel: "fly a strike from latitude {{fromLat}} longitude {{fromLon}} to latitude {{toLat}} longitude {{toLon}} in {{seconds}} seconds in {{colour}}" },
  damageUnitsNear: { blockLabel: "units within {{km}} km of latitude {{lat}} longitude {{lon}} lose {{by}} strength" },
  strikeForces: { blockLabel: "strike the {{hits}} of {{target}} for {{by}} strength, by {{striker}}, in {{days}} days" },
  // Blocks of the author's own.
  define: { blockLabel: "define the block {{name}} with the inputs {{params}}" },
  runBlock: { blockLabel: "run my block {{name}} with {{a}} {{b}} {{c}} {{d}}" },
  playSound: { blockLabel: "start the sound {{sound}}" },
  playSoundUntilDone: { blockLabel: "play the sound {{sound}} until it ends" },
  stopAllSounds: { blockLabel: "stop every sound" },
  setVolume: { blockLabel: "set the volume to {{to}} percent" },
  changeVolume: { blockLabel: "change the volume by {{by}}" },
  // The second lines.
  onlyIf: { blockLabel: "only if {{filter}}" },
  otherwise: { blockLabel: "otherwise" },
  ifBroken: { blockLabel: "if it breaks" },
  timedOut: { blockLabel: "if the days run out" },
});

// Each trigger: its hat's words, and how a "wait for" menu names it.
export const TRIGGER_TEXT = Object.freeze({
  game_start: { hatLabel: "when the game begins", optionLabel: "the game to begin" },
  turn: { hatLabel: "when time passes", optionLabel: "time to pass" },
  date_reached: { hatLabel: "when the date reaches {{date}}", optionLabel: "a date" },
  event_applied: { hatLabel: "when an event happens", optionLabel: "an event" },
  war_started: { hatLabel: "when a war starts", optionLabel: "a war to start" },
  war_joined: { hatLabel: "when a country joins a war", optionLabel: "a country to join a war" },
  war_ceasefire: { hatLabel: "when a war goes to ceasefire", optionLabel: "a ceasefire" },
  war_ended: { hatLabel: "when a war ends", optionLabel: "a war to end" },
  region_changed: { hatLabel: "when a region changes hands", optionLabel: "a region to change hands" },
  region_gained: { hatLabel: "when the player gains a region", optionLabel: "the player to gain a region" },
  region_lost: { hatLabel: "when the player loses a region", optionLabel: "the player to lose a region" },
  polity_founded: { hatLabel: "when a country is founded", optionLabel: "a country to be founded" },
  polity_dissolved: { hatLabel: "when a country falls", optionLabel: "a country to fall" },
  puppet_changed: { hatLabel: "when a puppet arrangement changes", optionLabel: "a puppet arrangement to change" },
  treaty_signed: { hatLabel: "when a treaty is signed", optionLabel: "a treaty to be signed" },
  treaty_ended: { hatLabel: "when a treaty ends", optionLabel: "a treaty to end" },
  treaty_offer_answered: { hatLabel: "when a treaty offer is answered", optionLabel: "a treaty offer to be answered" },
  peace_offer_answered: { hatLabel: "when a peace offer is answered", optionLabel: "a peace offer to be answered" },
  relation_changed: { hatLabel: "when relations change", optionLabel: "relations to change" },
  project_started: { hatLabel: "when a project starts", optionLabel: "a project to start" },
  project_completed: { hatLabel: "when a project is completed", optionLabel: "a project to be completed" },
  project_failed: { hatLabel: "when a project fails", optionLabel: "a project to fail" },
  structure_built: { hatLabel: "when a structure is built", optionLabel: "a structure to be built" },
  structure_lost: { hatLabel: "when a structure is lost", optionLabel: "a structure to be lost" },
  unit_created: { hatLabel: "when a unit is raised", optionLabel: "a unit to be raised" },
  unit_destroyed: { hatLabel: "when a unit is destroyed", optionLabel: "a unit to be destroyed" },
  spy_changed: { hatLabel: "when a spy's status changes", optionLabel: "a spy's status to change" },
  stat_changed: { hatLabel: "when a figure changes", optionLabel: "a figure to change" },
  player_country_changed: { hatLabel: "when the player's country changes", optionLabel: "the player's country to change" },
  group_formed: { hatLabel: "when a group forms", optionLabel: "a group to form" },
  group_ended: { hatLabel: "when a group ends", optionLabel: "a group to end" },
  message_sent: { hatLabel: "when the player sends a message", optionLabel: "the player to send a message" },
  statement_made: { hatLabel: "when a public statement is made", optionLabel: "a public statement to be made" },
  loan_taken: { hatLabel: "when a loan is taken", optionLabel: "a loan to be taken" },
  achievement_unlocked: { hatLabel: "when an achievement is unlocked", optionLabel: "an achievement to be unlocked" },
  scripted_event: { hatLabel: "when a scripted event happens", optionLabel: "a scripted event to happen" },
  called: { hatLabel: "when this event is called", optionLabel: "this event to be called" },
  panel_button: { hatLabel: "when a button of this mod is pressed", optionLabel: "a button to be pressed" },
  stage_message: { hatLabel: "when this mod's sprites send a message", optionLabel: "the sprites to send a message" },
  mod_message: { hatLabel: "when another mod sends a message", optionLabel: "another mod to send a message" },
  sprite_appeared: { hatLabel: "when a sprite appears", optionLabel: "a sprite to appear" },
  sprite_gone: { hatLabel: "when a sprite goes away", optionLabel: "a sprite to go away" },
  green_flag: { hatLabel: "when the game opens", optionLabel: "the game to open" },
  theme_changed: { hatLabel: "when the theme changes", optionLabel: "the theme to change" },
  map_clicked: { hatLabel: "when the map is clicked", optionLabel: "the map to be clicked" },
  this_sprite_clicked: { hatLabel: "when this sprite is clicked", optionLabel: "this sprite to be clicked" },
  frame: { hatLabel: "every frame", optionLabel: "the next frame" },
  key_pressed: { hatLabel: "when a key is pressed", optionLabel: "a key to be pressed" },
  sprite_clicked: { hatLabel: "when a sprite is clicked", optionLabel: "a sprite to be clicked" },
  stage_clicked: { hatLabel: "when the screen is clicked", optionLabel: "the screen to be clicked" },
  message_received: { hatLabel: "when a broadcast is heard", optionLabel: "a broadcast" },
  clone_started: { hatLabel: "when a copy starts", optionLabel: "a copy to start" },
  game_message: { hatLabel: "when the game sends a message", optionLabel: "the game to send a message" },
});

// How the "trigger's …" menu names each detail a trigger carries.
export const FIELD_TEXT = Object.freeze({
  fresh: { optionLabel: "new game" },
  scenario: { optionLabel: "scenario" },
  fromCommunity: { optionLabel: "from the community" },
  days: { optionLabel: "days" },
  fromDate: { optionLabel: "date before" },
  toDate: { optionLabel: "date after" },
  round: { optionLabel: "turn number" },
  importance: { optionLabel: "importance" },
  tags: { optionLabel: "categories" },
  notable: { optionLabel: "notable" },
  involvesPlayer: { optionLabel: "involves the player" },
  warRelated: { optionLabel: "part of a war" },
  war: { optionLabel: "war" },
  sideA: { optionLabel: "side that began it" },
  sideB: { optionLabel: "side it was begun against" },
  enemies: { optionLabel: "the player's enemies" },
  allies: { optionLabel: "the player's allies" },
  playerRole: { optionLabel: "the player's role" },
  country: { optionLabel: "country" },
  isPlayer: { optionLabel: "is the player" },
  result: { optionLabel: "result for the player" },
  winners: { optionLabel: "winners" },
  losers: { optionLabel: "losers" },
  dissolved: { optionLabel: "dissolved countries" },
  region: { optionLabel: "region" },
  from: { optionLabel: "from" },
  to: { optionLabel: "to" },
  renamed: { optionLabel: "renamed" },
  reason: { optionLabel: "how it fell" },
  by: { optionLabel: "taken by" },
  overlord: { optionLabel: "overlord" },
  puppet: { optionLabel: "puppet" },
  kind: { optionLabel: "kind" },
  change: { optionLabel: "change" },
  type: { optionLabel: "type" },
  parties: { optionLabel: "parties" },
  others: { optionLabel: "other parties" },
  guarantor: { optionLabel: "guarantor" },
  withGroup: { optionLabel: "with a group" },
  how: { optionLabel: "how it ended" },
  broken: { optionLabel: "broken by war" },
  answer: { optionLabel: "answer" },
  other: { optionLabel: "other country" },
  a: { optionLabel: "first country" },
  b: { optionLabel: "second country" },
  fromScore: { optionLabel: "score before" },
  toScore: { optionLabel: "score after" },
  fromStatus: { optionLabel: "relationship before" },
  toStatus: { optionLabel: "relationship after" },
  owner: { optionLabel: "owner" },
  cancelled: { optionLabel: "cancelled" },
  family: { optionLabel: "family" },
  unitType: { optionLabel: "unit type" },
  enemyOfPlayer: { optionLabel: "an enemy of the player" },
  target: { optionLabel: "target" },
  ownedByPlayer: { optionLabel: "the player's own" },
  targetsPlayer: { optionLabel: "aimed at the player" },
  stat: { optionLabel: "figure" },
  before: { optionLabel: "value before" },
  after: { optionLabel: "value after" },
  delta: { optionLabel: "change in value" },
  group: { optionLabel: "group" },
  foughtPlayer: { optionLabel: "fought the player" },
  achievement: { optionLabel: "achievement" },
  global: { optionLabel: "the game's own" },
  event: { optionLabel: "event" },
  outcome: { optionLabel: "outcome" },
  byProgram: { optionLabel: "made to happen by a program" },
  caller: { optionLabel: "calling event" },
  panel: { optionLabel: "panel" },
  button: { optionLabel: "button" },
  choice: { optionLabel: "the player's answer" },
  question: { optionLabel: "question" },
  lat: { optionLabel: "latitude" },
  lon: { optionLabel: "longitude" },
  audience: { optionLabel: "audience" },
  amount: { optionLabel: "amount (millions)" },
  interest: { optionLabel: "interest (percent a year)" },
  years: { optionLabel: "years to repay" },
  fromMarket: { optionLabel: "from a capital market" },
  lender: { optionLabel: "lender" },
});

// The closed words of the game's ledgers, as the menus show them. `value` is
// what the engine compares (triggers.js, the ledgers' own words).
// Written out as objects, so the language extractor reads each optionLabel.
const ANY_OPTION = Object.freeze({ value: "any", optionLabel: "any" });
export const OPTION_TEXT = Object.freeze({
  warResult: [{ value: "won", optionLabel: "won" }, { value: "lost", optionLabel: "lost" }, { value: "draw", optionLabel: "a draw" }, { value: "none", optionLabel: "not involved" }],
  playerRole: [{ value: "attacker", optionLabel: "began it" }, { value: "defender", optionLabel: "was attacked" }, { value: "none", optionLabel: "not involved" }],
  treatyEnd: [{ value: "ended", optionLabel: "ended" }, { value: "expired", optionLabel: "expired" }, { value: "suspended", optionLabel: "suspended" }],
  polityEnd: [{ value: "dissolved", optionLabel: "dissolved" }, { value: "landless", optionLabel: "lost all its land" }],
  puppetStatus: [{ value: "installed", optionLabel: "installed" }, { value: "released", optionLabel: "released" }, { value: "annexed", optionLabel: "annexed" }, { value: "revolted", optionLabel: "revolted" }],
  puppetKind: [{ value: "protectorate", optionLabel: "protectorate" }, { value: "satellite", optionLabel: "satellite" }, { value: "client", optionLabel: "client" }],
  spyChange: [{ value: "deployed", optionLabel: "deployed" }, { value: "discovered", optionLabel: "discovered" }, { value: "turned", optionLabel: "turned" }, { value: "exposed", optionLabel: "exposed" }, { value: "recalled", optionLabel: "recalled" }, { value: "dead", optionLabel: "dead" }],
  spyStatus: [ANY_OPTION, { value: "active", optionLabel: "active" }, { value: "discovered", optionLabel: "discovered" }, { value: "turned", optionLabel: "turned" }, { value: "exposed", optionLabel: "exposed" }, { value: "recalled", optionLabel: "recalled" }, { value: "dead", optionLabel: "dead" }],
  treatyAnswer: [{ value: "signed", optionLabel: "signed" }, { value: "declined", optionLabel: "declined" }, { value: "withdrawn", optionLabel: "withdrawn" }, { value: "lapsed", optionLabel: "lapsed" }],
  peaceAnswer: [{ value: "accepted", optionLabel: "accepted" }, { value: "declined", optionLabel: "declined" }, { value: "lapsed", optionLabel: "lapsed" }],
  relationStatus: [ANY_OPTION, { value: "friendly", optionLabel: "friendly" }, { value: "cordial", optionLabel: "cordial" }, { value: "neutral", optionLabel: "neutral" }, { value: "cautious", optionLabel: "cautious" }, { value: "strained", optionLabel: "strained" }, { value: "hostile", optionLabel: "hostile" }, { value: "rival", optionLabel: "rival" }, { value: "unknown", optionLabel: "unknown" }],
  projectStatus: [ANY_OPTION, { value: "open", optionLabel: "under way" }, { value: "complete", optionLabel: "complete" }, { value: "failed", optionLabel: "failed" }, { value: "cancelled", optionLabel: "cancelled" }, { value: "planning", optionLabel: "planning" }, { value: "active", optionLabel: "active" }, { value: "stalled", optionLabel: "stalled" }, { value: "paused", optionLabel: "paused" }],
  eventImportance: [{ value: "minor", optionLabel: "minor" }, { value: "major", optionLabel: "major" }],
  // Who a public statement is made to (runtime/publicCommunications.js PUBLIC_AUDIENCES).
  // What a strike hits (runtime/forces/strikeOrders.js STRIKE_HITS).
  strikeHits: [{ value: "armies", optionLabel: "armies" }, { value: "fleets", optionLabel: "fleets" }, { value: "both", optionLabel: "armies and fleets" }],
  statementAudience: [{ value: "domestic", optionLabel: "its own people" }, { value: "foreign-public", optionLabel: "another country's people" },
    { value: "worldwide", optionLabel: "the whole world" }, { value: "institution", optionLabel: "an institution" }],
  // What kind of loan was taken (achievements/worldFacts.js facts.loans `kind`).
  loanKind: [{ value: "market", optionLabel: "from the market" }, { value: "recorded", optionLabel: "from the historical record" }, { value: "project", optionLabel: "to finance projects" }],
  // The treaty types (Game/AI/nativeDiplomaticDirector.js AGREEMENT_TYPE_VALUES; the test holds them alike).
  treatyType: [ANY_OPTION, { value: "alliance", optionLabel: "alliance" }, { value: "mutual_defense", optionLabel: "mutual defence" }, { value: "guarantee", optionLabel: "guarantee" },
    { value: "non_aggression", optionLabel: "non-aggression pact" }, { value: "friendship_consultation", optionLabel: "friendship and consultation" },
    { value: "trade_economic", optionLabel: "trade agreement" }, { value: "military_cooperation", optionLabel: "military cooperation" },
    { value: "military_access", optionLabel: "military access" }, { value: "neutrality", optionLabel: "neutrality" }, { value: "peace_settlement", optionLabel: "peace settlement" },
    { value: "other", optionLabel: "other treaty" }, { value: "truce", optionLabel: "truce" }, { value: "protection", optionLabel: "protection" }, { value: "sponsorship", optionLabel: "sponsorship" },
    { value: "safe_passage", optionLabel: "safe passage" }, { value: "smuggling", optionLabel: "smuggling" }, { value: "amnesty", optionLabel: "amnesty" },
    { value: "hostage_exchange", optionLabel: "hostage exchange" }, { value: "recognition", optionLabel: "recognition" }, { value: "crackdown", optionLabel: "crackdown" }],
  structureFamily: [ANY_OPTION, { value: "settlement", optionLabel: "settlement" }, { value: "military", optionLabel: "military" }, { value: "resource", optionLabel: "resource" },
    { value: "infrastructure", optionLabel: "infrastructure" }, { value: "industry-science", optionLabel: "industry and science" }, { value: "diplomatic", optionLabel: "diplomatic" }, { value: "landmark", optionLabel: "landmark" }],
  unitType: [ANY_OPTION, { value: "infantry", optionLabel: "infantry" }, { value: "armor", optionLabel: "armour" }, { value: "air", optionLabel: "air" }, { value: "naval", optionLabel: "naval" }, { value: "artillery", optionLabel: "artillery" }, { value: "garrison", optionLabel: "garrison" }],
  gameFigure: [{ value: "reputation", optionLabel: "international reputation" }, { value: "intelligence", optionLabel: "intelligence service" }, { value: "warWeariness", optionLabel: "war weariness" }, { value: "warResources", optionLabel: "war resources" }],
  literal: [{ value: "TRUE", optionLabel: "yes" }, { value: "FALSE", optionLabel: "no" }],
  special: [{ value: PLAYER_VALUE, optionLabel: "the player" }, { value: ANY_VALUE, optionLabel: "anyone" }],
  // An optional region left empty: the country's own land (language/actions.js addUnits).
  ownLand: [{ value: ANY_VALUE, optionLabel: "their own land" }],
  placeholder: [{ value: "", optionLabel: "(choose)" }],
  // The keys a stage hears ("any": whichever).
  key: [
    { value: "space", optionLabel: "the space bar" }, { value: "up", optionLabel: "up arrow" }, { value: "down", optionLabel: "down arrow" },
    { value: "left", optionLabel: "left arrow" }, { value: "right", optionLabel: "right arrow" }, { value: "enter", optionLabel: "the Enter key" },
    { value: "any", optionLabel: "any key" },
    ..."abcdefghijklmnopqrstuvwxyz0123456789".split("").map((key) => ({ value: key, optionLabel: key })),
  ],
  // Besides the mod's sprites and the game's buttons: the sprite whose script it is, the screen's edge, the pointer, anywhere.
  spriteFirst: [{ value: "myself", optionLabel: "this sprite" }],
  spriteExtra: [{ value: "edge", optionLabel: "the edge" }, { value: "mouse", optionLabel: "the mouse pointer" }, { value: "random", optionLabel: "a random place" }],
  rotationStyle: [{ value: "all around", optionLabel: "all around" }, { value: "left-right", optionLabel: "left and right" }, { value: "don't rotate", optionLabel: "not at all" }],
  effect: [{ value: "ghost", optionLabel: "ghost" }, { value: "brightness", optionLabel: "brightness" }],
  themeColor: [{ value: "accent", optionLabel: "accent" }, { value: "background", optionLabel: "background" }, { value: "surface", optionLabel: "surface" }, { value: "text", optionLabel: "text" }],
});

// The editor's own few words.
export const EDITOR_TEXT = Object.freeze({
  search: { blockLabel: "Search…" },
  noVariables: { optionLabel: "(no variables yet)" },
});

// The words of the variable form and the toolbox, which the panel shows.
export const TOOLBOX_TEXT = Object.freeze({
  triggers: { categoryLabel: "Triggers" },
  logic: { categoryLabel: "Conditions" },
  math: { categoryLabel: "Numbers" },
  game: { categoryLabel: "The game" },
  map: { categoryLabel: "The map" },
  war: { categoryLabel: "War" },
  diplomacy: { categoryLabel: "Diplomacy" },
  figures: { categoryLabel: "Figures" },
  forces: { categoryLabel: "Forces, spies and projects" },
  values: { categoryLabel: "Names and words" },
  variables: { categoryLabel: "Variables and progress" },
  control: { categoryLabel: "Waits and control" },
  actions: { categoryLabel: "Actions" },
  messages: { categoryLabel: "Messages and questions" },
  motion: { categoryLabel: "Motion" },
  looks: { categoryLabel: "Looks" },
  sensing: { categoryLabel: "Sensing" },
  onMap: { categoryLabel: "On the map" },
  sound: { categoryLabel: "Sound" },
  myBlocks: { categoryLabel: "My blocks" },
});

// --- Which family colours each block --------------------------------------------

const FAMILY_OF_VALUE = Object.freeze({
  num: "math", text: "values", bool: "logic", player: "game", field: "trigger", var: "variables", progress: "variables",
  date: "game", year: "game", daysPlayed: "game", yearsPlayed: "game", round: "game", difficulty: "game", scenarioName: "game",
  sharedGame: "game", "+": "math", "-": "math", "*": "math", "/": "math", min: "math", max: "math", abs: "math", roundOff: "math",
  "=": "logic", "!=": "logic", "<": "logic", "<=": "logic", ">": "logic", ">=": "logic", and: "logic", or: "logic", not: "logic",
  contains: "logic", length: "math", item: "values", setHas: "variables", setSize: "variables", dateAfter: "logic",
  regionCount: "map", regionShare: "map", regionTotal: "map", regionRank: "map", largestCountry: "map", regionOwner: "map",
  ownsRegion: "map", polityExists: "map", polityCount: "map", stat: "figures", relation: "diplomacy", relationStatus: "diplomacy",
  relationCount: "diplomacy", treatyInForce: "diplomacy", treatyCount: "diplomacy", puppetCount: "diplomacy", overlordOf: "diplomacy",
  atWar: "war", warCount: "war", everAtWar: "war", warsWon: "war", warsLost: "war", unitCount: "forces", structureCount: "forces",
  spyCount: "forces", projectCount: "forces", groupExists: "forces", isGroup: "forces", groupCount: "forces", groupRegions: "forces",
  achievementsUnlocked: "game", achievementUnlocked: "game",
  chance: "math", random: "math", join: "values", answer: "game", happened: "game", rulesHold: "game", modStat: "figures",
  treasury: "figures", revenue: "figures", spending: "figures", revenueLine: "figures", spendingLine: "figures", debt: "figures",
  loanCount: "figures", loanInterest: "figures", arrears: "figures", statementCount: "diplomacy",
  spriteX: "motion", spriteY: "motion", spriteDirection: "motion", distanceTo: "sensing",
  spriteSize: "looks", spriteCostume: "looks", spriteShown: "looks", spriteExists: "looks",
  touching: "sensing", touchingColor: "sensing", keyDown: "sensing", mouseX: "sensing", mouseY: "sensing", mouseDown: "sensing", timer: "sensing",
  volume: "sound", param: "myBlocks", costumeNumber: "looks", screenWidth: "sensing", screenHeight: "sensing", themeColor: "looks", themeName: "looks", attachedTo: "motion", typedAnswer: "sensing",
  mod: "math", power: "math", sqrt: "math", floor: "math", ceiling: "math", sin: "math", cos: "math", tan: "math", ln: "math",
  letterOf: "values", textLength: "math", textContains: "logic",
  spriteLatitude: "onMap", spriteLongitude: "onMap", spriteAltitude: "onMap", onMap: "onMap", distanceKm: "onMap", mapIsGlobe: "onMap",
  mapZoom: "onMap", mapLatitude: "onMap", mapLongitude: "onMap", mouseLatitude: "onMap", mouseLongitude: "onMap",
});
const FAMILY_OF_STATEMENT = Object.freeze({
  unlock: "actions", setProgress: "variables", addProgress: "variables", setVar: "variables", changeVar: "variables",
  addToSet: "variables", clearSet: "variables", toast: "actions", if: "control", repeat: "control", waitUntil: "control",
  waitHeld: "control", waitDays: "control", waitFor: "control", hold: "control", stop: "control",
  note: "notes", message: "messages", notice: "messages", ask: "messages", tellAi: "messages",
  happen: "actions", callEvent: "actions", addEvent: "actions", changeStat: "actions", setStat: "actions",
  moveRegion: "actions", dissolveCountry: "actions", startWar: "actions", endWar: "actions", signTreaty: "actions",
  endTreaty: "actions", changeRelation: "actions", addUnits: "actions", setModStat: "figures", changeModStat: "figures",
  sendToStage: "messages", sendToMods: "messages", runBlock: "myBlocks",
  attachTo: "motion", scrollWith: "motion", detach: "motion",
  playSound: "sound", playSoundUntilDone: "sound", stopAllSounds: "sound", setVolume: "sound", changeVolume: "sound",
  setX: "motion", setY: "motion", changeX: "motion", changeY: "motion", goToSprite: "motion", glide: "motion", bounceOnEdge: "motion", setRotationStyle: "motion",
  sayFor: "looks", setEffect: "looks", changeEffect: "looks", clearEffects: "looks", setColor: "looks", clearColor: "looks", goToBack: "looks", changeLayer: "looks",
  cloneMyself: "control", broadcastAndWait: "control", askAndWait: "sensing", stopAll: "control", stopOtherScripts: "control", doNormalJob: "actions",
  goTo: "motion", moveBy: "motion", moveSteps: "motion", pointIn: "motion", turn: "motion", pointTowards: "motion",
  setCostume: "looks", nextCostume: "looks", setSpriteSize: "looks", changeSpriteSize: "looks", show: "looks", hide: "looks",
  goToFront: "looks", say: "looks", showText: "looks", hideText: "looks",
  broadcast: "control", cloneSprite: "control", deleteSprite: "control", resetTimer: "sensing", sendToGame: "messages",
  waitSeconds: "control", forever: "control", repeatUntil: "control",
  goToPlace: "onMap", setAltitude: "onMap", changeLongitude: "onMap", changeLatitude: "onMap", goToCountry: "onMap", goToRegion: "onMap",
  leaveMap: "onMap", pointTowardsPlace: "onMap", flyTo: "onMap", lookAt: "onMap", drawLine: "onMap", drawCircle: "onMap",
  paintRegion: "onMap", paintCountry: "onMap", eraseDrawing: "onMap", eraseAllDrawings: "onMap", strike: "onMap", damageUnitsNear: "actions", strikeForces: "actions",
});
export const familyOfValue = (op) => FAMILY_OF_VALUE[op] ?? "values";
export const familyOfStatement = (op) => FAMILY_OF_STATEMENT[op] ?? "control";

// --- What the menus offer ---------------------------------------------------------

// The scenario's own data, set by the editor before it opens (setPickerData):
// names as the map spells them, never ids.
//   countries  [name]       regions  [name]       groups  [name]
//   stats      [{ value, label }] the sheet's paths (the game's own figures are added)
//   unitTypes  [{ value, label }] the scenario's own types (value: the type's id, label: its name)
//   achievements [{ value, label }] variables [name]
//   scriptedEvents [name]  the scenario's scripted events, by their titles
//   modStats [{ value, label }] panels [name] panelButtons [name]   a mod's own
//   sprites costumes backdrops buttons [name]   a mod's stage and interface
// The countries a picker offers, from a scenario's country options ({ code,
// name }, newGameWorld.js buildScenarioCountryOptions): by the name the game's
// facts compare against (a renamed polity's name), never the key it is kept
// under. A program that already names a key keeps it (pickerOptions `current`).
export const countryPickerNames = (options) => [...new Set((Array.isArray(options) ? options : [])
  .map((option) => String(option?.name || option?.code || "").trim())
  .filter(Boolean))];

const EMPTY_PICKER_DATA = Object.freeze({ kind: "achievement", countries: [], regions: [], groups: [], stats: [], unitTypes: [], achievements: [], variables: [], scriptedEvents: [], modStats: [], panels: [], panelButtons: [], sprites: [], costumes: [], sounds: [] });
let pickerData = EMPTY_PICKER_DATA;
export const setPickerData = (data = {}) => {
  const names = (value) => [...new Set((Array.isArray(value) ? value : []).map((entry) => String(entry ?? "").trim()).filter(Boolean))];
  const rows = (value) => (Array.isArray(value) ? value : [])
    .map((entry) => (typeof entry === "string" ? { value: entry, label: entry } : { value: String(entry?.value ?? ""), label: String(entry?.label ?? entry?.value ?? "") }))
    .filter((entry) => entry.value);
  pickerData = {
    kind: KINDS[data.kind] ? data.kind : "achievement",
    countries: names(data.countries).sort((a, b) => a.localeCompare(b)),
    regions: names(data.regions).sort((a, b) => a.localeCompare(b)),
    groups: names(data.groups).sort((a, b) => a.localeCompare(b)),
    stats: rows(data.stats),
    unitTypes: rows(data.unitTypes),
    achievements: rows(data.achievements),
    variables: names(data.variables),
    scriptedEvents: names(data.scriptedEvents),
    modStats: rows(data.modStats),
    panels: names(data.panels),
    panelButtons: names(data.panelButtons),
    sprites: names(data.sprites),
    costumes: names(data.costumes),
    sounds: names(data.sounds),
  };
};
export const getPickerData = () => pickerData;

let translateText = (text) => text;

// The menu of a picker: [[label, value]], never empty. `current` is the value
// the field holds, kept in the menu when the scenario no longer offers it.
export const pickerOptions = (pick, { optional = false, current = "" } = {}) => {
  const t = (text) => translateText(text);
  const enumOptions = (rows) => rows.map((row) => [t(row.optionLabel), row.value]);
  let out;
  switch (pick) {
    case "country":
      out = [[t(OPTION_TEXT.special[0].optionLabel), PLAYER_VALUE], ...(optional ? [[t(OPTION_TEXT.special[1].optionLabel), ANY_VALUE]] : []), ...pickerData.countries.map((name) => [name, name])];
      break;
    case "region":
      out = [...(optional ? enumOptions(OPTION_TEXT.ownLand) : []), ...pickerData.regions.map((name) => [name, name])];
      break;
    case "group":
      out = pickerData.groups.map((name) => [name, name]);
      break;
    case "stat":
      out = [...enumOptions(OPTION_TEXT.gameFigure), ...pickerData.stats.filter((row) => !GAME_FIGURES.includes(row.value)).map((row) => [row.label, row.value])];
      break;
    case "unitType":
      out = [...enumOptions(OPTION_TEXT.unitType), ...pickerData.unitTypes.filter((row) => !UNIT_TYPES.includes(row.value)).map((row) => [row.label, row.value])];
      break;
    case "achievement":
      out = pickerData.achievements.map((row) => [row.label, row.value]);
      break;
    case "scriptedEvent":
      out = pickerData.scriptedEvents.map((name) => [name, name]);
      break;
    case "modStat":
      out = pickerData.modStats.map((row) => [row.label, row.value]);
      break;
    case "panel":
      out = pickerData.panels.map((name) => [name, name]);
      break;
    case "panelButton":
      out = pickerData.panelButtons.map((name) => [name, name]);
      break;
    case "sprite":
      out = [...enumOptions(OPTION_TEXT.spriteFirst), ...pickerData.sprites.map((name) => [name, name]), ...enumOptions(OPTION_TEXT.spriteExtra)];
      break;
    case "costume":
      out = pickerData.costumes.map((name) => [name, name]);
      break;
    case "sound":
      out = pickerData.sounds.map((name) => [name, name]);
      break;

    case "difficulty":
      out = DIFFICULTY_LEVELS.map((level) => [t(level.label), level.id]);
      break;
    case "eventTag":
      out = EVENT_TAG_ENUM.map((tag) => [t(tag), tag]);
      break;
    default:
      out = OPTION_TEXT[pick] ? enumOptions(OPTION_TEXT[pick]) : [];
      break;
  }
  if (current && !out.some(([, value]) => value === current)) {
    out = [...out, [current === PLAYER_VALUE ? t(OPTION_TEXT.special[0].optionLabel) : current === ANY_VALUE ? t(OPTION_TEXT.special[1].optionLabel) : current, current]];
  }
  if (!out.length) out = enumOptions(OPTION_TEXT.placeholder);
  return out;
};

// The default a fresh picker holds.
export const pickerDefault = (pick, { optional = false } = {}) => {
  if (pick === "country") return optional ? ANY_VALUE : PLAYER_VALUE;
  if (pick === "date") return "";
  const options = pickerOptions(pick, { optional });
  return options[0]?.[1] ?? "";
};

// Field names and variables offered in the "trigger's …" and variable menus.
export const fieldOptions = (current = "") => {
  const out = ALL_FIELDS.map((name) => [translateText(FIELD_TEXT[name]?.optionLabel ?? name), name]);
  if (current && !out.some(([, value]) => value === current)) out.push([current, current]);
  return out;
};
export const variableOptions = (current = "") => {
  const out = pickerData.variables.map((name) => [name, name]);
  if (current && !out.some(([, value]) => value === current)) out.push([current, current]);
  return out.length ? out : [[translateText(EDITOR_TEXT.noVariables.optionLabel), ""]];
};
export const triggerOptions = (current = "", { dates = false } = {}) => {
  const heard = KINDS[pickerData.kind]?.triggers ?? KINDS.achievement.triggers;
  const out = TRIGGER_IDS.filter((id) => heard.has(id) && !TRIGGERS[id].targeted && (dates ? id === "date_reached" : id !== "date_reached"))
    .map((id) => [translateText(TRIGGER_TEXT[id]?.optionLabel ?? id), id]);
  if (current && !out.some(([, value]) => value === current)) out.push([current, current]);
  return out;
};

// --- Messages: {{slots}} to Blockly's %1, %2 … ----------------------------------

const SLOT = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

// A label's text, translated with its slots kept: each slot is handed back to
// the pack's pattern as itself, so a language may move it.
export const translatedTemplate = (text, translate = translateText) => {
  const slots = [...String(text).matchAll(SLOT)].map((match) => match[1]);
  const params = Object.fromEntries(slots.map((slot) => [slot, `{{${slot}}}`]));
  const out = String(translate(text, params) ?? text);
  // A translation that lost a slot is no use: the English, which has them all.
  const kept = new Set([...out.matchAll(SLOT)].map((match) => match[1]));
  return slots.every((slot) => kept.has(slot)) ? out : text;
};

// Blockly's message and args for a template whose slots name `args`
// ({ slotName: argJson }): slots in the order the language wrote them.
export const blocklyMessage = (template, args) => {
  const order = [];
  const message = String(template).replace(SLOT, (_whole, name) => {
    if (!args[name]) return "";
    order.push(name);
    return `%${order.length}`;
  }).replace(/\s+/g, " ").trim();
  // A slot the template forgot still gets its place, at the end.
  let full = message;
  for (const name of Object.keys(args)) {
    if (order.includes(name)) continue;
    order.push(name);
    full = `${full} %${order.length}`;
  }
  return { message: full, args: order.map((name) => args[name]) };
};

const labelOf = (entry) => entry?.blockLabel ?? entry?.layout ?? "";
const textOf = (entry) => (entry?.blockLabel ? translatedTemplate(entry.blockLabel) : entry?.layout ?? "");

// --- The block JSON ---------------------------------------------------------------

const valueArg = (name, spec) => ({ type: "input_value", name: name.toUpperCase(), ...(CHECKS[spec.type] ? { check: CHECKS[spec.type] } : {}) });
const pickerField = (pick, optional = false) => ({ type: "field_oh_picker", name: "VALUE", pick, optional, value: pickerDefault(pick, { optional }) });

// The block for one value op.
const valueBlockJson = (op) => {
  const spec = VALUE_OPS[op];
  const args = {};
  if (spec.literal === "number") args.value = { type: "field_number", name: "VALUE", value: 0 };
  if (spec.literal === "text") args.value = { type: "field_input", name: "VALUE", text: "" };
  if (spec.literal === "bool") args.value = { type: "field_oh_choice", name: "VALUE", choice: "literal", value: "TRUE" };
  if (spec.named === "field") args.name = { type: "field_oh_choice", name: "NAME", choice: "field", value: ALL_FIELDS[0] };
  if (spec.named === "variable") args.name = { type: "field_oh_choice", name: "NAME", choice: "variable", value: "" };
  // An input of a block of the author's own, by its name.
  if (spec.named === "param") args.name = { type: "field_input", name: "NAME", text: "input" };
  for (const [name, argSpec] of Object.entries(spec.args)) args[name] = valueArg(name, argSpec);
  const { message, args: ordered } = blocklyMessage(textOf(BLOCK_TEXT[op]) || op, args);
  return {
    type: valueBlockType(op),
    message0: message,
    args0: ordered,
    output: CHECKS[spec.returns],
    inputsInline: true,
    style: blockStyleName(familyOfValue(op)),
  };
};

const statementBlockJson = (type, op, lines, extra = {}) => {
  const json = { type, previousStatement: null, nextStatement: null, style: blockStyleName(familyOfStatement(op)), inputsInline: true, ...extra };
  lines.forEach((line, index) => {
    const { message, args } = blocklyMessage(line.template, line.args ?? {});
    json[`message${index}`] = message;
    json[`args${index}`] = args;
  });
  // "stop" takes a block under it: steps after a stop never run, but a
  // program's text may hold them, and the blocks must show whatever the text
  // holds (switching between the two loses nothing).
  return json;
};

const statementInput = (name) => ({ type: "input_statement", name });

const statementBlocksJson = () => {
  const out = [];
  for (const [op, spec] of Object.entries(STATEMENT_OPS)) {
    const args = {};
    if (spec.named === "variable") args.name = { type: "field_oh_choice", name: "NAME", choice: "variable", value: "" };
    // A block of the author's own, by its name.
    if (spec.named === "block") args.name = { type: "field_input", name: "NAME", text: "myBlock" };
    if (spec.message || spec.noteText) args.text = { type: "field_input", name: "TEXT", text: "" };
    for (const [name, argSpec] of Object.entries(spec.args)) args[name] = valueArg(name, argSpec);
    if (op === "if") {
      // "if … then" with its body under the line, and the same with an otherwise.
      const plain = statementBlockJson(statementBlockType("if"), "if", [{ template: textOf(BLOCK_TEXT.if), args }]);
      Object.assign(plain, { message1: "%1", args1: [statementInput("THEN")] });
      const withElse = statementBlockJson(IF_ELSE_BLOCK, "if", [{ template: textOf(BLOCK_TEXT.if), args }]);
      Object.assign(withElse, {
        message1: "%1", args1: [statementInput("THEN")],
        message2: textOf(BLOCK_TEXT.otherwise), args2: [],
        message3: "%1", args3: [statementInput("ELSE")],
      });
      out.push(plain, withElse);
      continue;
    }
    if (op === "waitFor") {
      const filterLine = { template: textOf(BLOCK_TEXT.onlyIf), args: { filter: { type: "input_value", name: "FILTER", check: "Boolean" } } };
      const trigger = { type: "field_oh_choice", name: "TRIGGER", choice: "trigger", value: "war_ended" };
      const date = { type: "field_input", name: "DATE", text: "" };
      const within = valueArg("within", { type: "number" });
      const shapes = [
        [WAIT_FOR_BLOCKS.plain, BLOCK_TEXT.waitFor, { trigger }, false],
        [WAIT_FOR_BLOCKS.within, BLOCK_TEXT.waitForWithin, { trigger, within }, true],
        [WAIT_FOR_BLOCKS.date, BLOCK_TEXT.waitForDate, { date }, false],
        [WAIT_FOR_BLOCKS.dateWithin, BLOCK_TEXT.waitForDateWithin, { date, within }, true],
      ];
      for (const [type, text, lineArgs, timed] of shapes) {
        const lines = [{ template: textOf(text), args: lineArgs }, filterLine];
        const json = statementBlockJson(type, "waitFor", lines);
        if (timed) Object.assign(json, { message2: textOf(BLOCK_TEXT.timedOut), args2: [], message3: "%1", args3: [statementInput("TIMEOUT")] });
        out.push(json);
      }
      continue;
    }
    const json = statementBlockJson(statementBlockType(op), op, [{ template: textOf(BLOCK_TEXT[op]) || op, args }]);
    if (op === "repeat" || op === "forever" || op === "repeatUntil") Object.assign(json, { message1: "%1", args1: [statementInput("DO")] });
    if (op === "hold") Object.assign(json, { message1: textOf(BLOCK_TEXT.ifBroken), args1: [], message2: "%1", args2: [statementInput("BROKEN")] });
    out.push(json);
  }
  return out;
};

const hatBlocksJson = () => TRIGGER_IDS.map((trigger) => {
  const hat = TRIGGER_TEXT[trigger]?.hatLabel ? translatedTemplate(TRIGGER_TEXT[trigger].hatLabel) : trigger;
  const first = blocklyMessage(hat, TRIGGERS[trigger].date ? { date: { type: "field_input", name: "DATE", text: "" } } : {});
  const second = blocklyMessage(textOf(BLOCK_TEXT.onlyIf), { filter: { type: "input_value", name: "FILTER", check: "Boolean" } });
  return {
    type: hatBlockType(trigger),
    message0: first.message,
    args0: first.args,
    message1: second.message,
    args1: second.args,
    nextStatement: null,
    inputsInline: true,
    style: blockStyleName("trigger"),
  };
});

// "Make a block": the hat that defines a block of the author's own, its name
// and its inputs' names (up to four, with commas between), its steps under it.
export const DEFINE_BLOCK = "oh_define";
const defineBlockJson = () => {
  const { message, args } = blocklyMessage(textOf(BLOCK_TEXT.define), {
    name: { type: "field_input", name: "NAME", text: "myBlock" },
    params: { type: "field_input", name: "PARAMS", text: "" },
  });
  return { type: DEFINE_BLOCK, message0: message, args0: args, nextStatement: null, inputsInline: true, style: blockStyleName("myBlocks") };
};

// Every picker kind any argument of the format names, plus the event tags.
export const PICKER_KINDS = Object.freeze([...new Set([
  ...Object.values(VALUE_OPS).flatMap((spec) => Object.values(spec.args).map((argSpec) => argSpec.pick).filter(Boolean)),
  ...Object.values(STATEMENT_OPS).flatMap((spec) => Object.values(spec.args).map((argSpec) => argSpec.pick).filter(Boolean)),
  "warResult", "playerRole", "treatyEnd", "polityEnd", "puppetStatus", "puppetKind", "spyChange", "treatyAnswer",
  "peaceAnswer", "eventImportance", "eventTag", "relationStatus", "treatyType", "structureFamily", "unitType", "difficulty",
])]);

const pickerBlocksJson = () => PICKER_KINDS.map((pick) => ({
  type: pickBlockType(pick),
  message0: "%1",
  args0: [pick === "date" ? { type: "field_input", name: "VALUE", text: "" } : pickerField(pick)],
  output: "String",
  style: blockStyleName("values"),
}));

// A block of several lines ("wait for … within … days", "only if …", "if the
// days run out") keeps each line its own row: its inputs are inline, which
// would otherwise run every line into one. A line that ends in a statement
// input breaks already.
const withRowBreaks = (json) => {
  const lines = Object.keys(json).filter((key) => /^message\d+$/.test(key)).length;
  if (lines < 2) return json;
  const out = { ...json };
  for (let index = 0; index < lines - 1; index += 1) {
    const args = [...(out[`args${index}`] ?? [])];
    if (args.at(-1)?.type === "input_statement") continue;
    args.push({ type: "input_end_row", name: `ROW_${index}` });
    out[`message${index}`] = `${out[`message${index}`]} %${args.length}`.trim();
    out[`args${index}`] = args;
  }
  return out;
};

// Every block type this file defines.
export const allBlockJson = () => [
  ...Object.keys(VALUE_OPS).map(valueBlockJson),
  ...statementBlocksJson(),
  ...hatBlocksJson(),
  defineBlockJson(),
  ...pickerBlocksJson(),
].map(withRowBreaks);

// --- Registering them with Blockly -------------------------------------------------

const registeredWith = new WeakSet();

// The menu fields: a picker (a scenario's names and the ledgers' words) and a
// choice (the trigger, field, variable and yes/no menus). Both keep a value
// the menu no longer offers, and show it, rather than dropping it to the first
// option: a scenario whose map changed must never lose what its achievements
// were written about.
const fieldClasses = (Blockly) => {
  class KeepingDropdown extends Blockly.FieldDropdown {
    doClassValidation_(value) {
      return typeof value === "string" ? value : null;
    }
    getText_() {
      const value = this.getValue();
      const found = this.getOptions(false).find(([, option]) => option === value);
      return found ? (typeof found[0] === "string" ? found[0] : value) : value;
    }
    // A long menu (a world's countries or regions) opens as a list with a
    // search box above it; a short one is Blockly's own menu.
    showEditor_(event) {
      const options = this.getOptions(false);
      if (options.length <= 24 || typeof document === "undefined") {
        super.showEditor_(event);
        return;
      }
      const { DropDownDiv } = Blockly;
      DropDownDiv.clearContent();
      const content = DropDownDiv.getContentDiv();
      const box = document.createElement("div");
      box.className = "oh-ach-search";
      box.setAttribute("data-no-translate", "");
      Object.assign(box.style, { display: "flex", flexDirection: "column", gap: "6px", maxHeight: "18rem", padding: "6px", width: "15rem" });
      const input = document.createElement("input");
      input.type = "search";
      input.placeholder = translateText(EDITOR_TEXT.search.blockLabel);
      input.setAttribute("aria-label", translateText(EDITOR_TEXT.search.blockLabel));
      Object.assign(input.style, { background: "#111113", border: "1px solid rgba(255,255,255,0.18)", borderRadius: "8px", color: "#f4f4f5", font: "inherit", padding: "8px 10px" });
      const list = document.createElement("div");
      Object.assign(list.style, { display: "flex", flexDirection: "column", overflowY: "auto" });
      const render = () => {
        const query = input.value.trim().toLocaleLowerCase();
        list.replaceChildren();
        for (const [label, value] of options.filter(([text]) => !query || String(text).toLocaleLowerCase().includes(query)).slice(0, 300)) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = String(label);
          Object.assign(button.style, {
            background: value === this.getValue() ? "rgba(0,0,0,0.42)" : "transparent",
            border: "none", borderRadius: "6px", color: "#f4f4f5", cursor: "pointer", font: "inherit",
            minHeight: "36px", padding: "6px 10px", textAlign: "left",
          });
          button.addEventListener("click", () => {
            this.setValue(value);
            DropDownDiv.hideIfOwner(this, true);
          });
          list.append(button);
        }
      };
      input.addEventListener("input", render);
      render();
      box.append(input, list);
      content.append(box);
      DropDownDiv.setColour("#232327", "rgba(255,255,255,0.18)");
      DropDownDiv.showPositionedByField(this, () => {});
      setTimeout(() => input.focus(), 0);
    }
  }
  class FieldPicker extends KeepingDropdown {
    static fromJson(options) {
      const pick = options.pick;
      const optional = options.optional === true;
      const field = new FieldPicker(function generate() {
        return pickerOptions(pick, { optional, current: this.getValue?.() ?? "" });
      }, undefined, options);
      field.pick = pick;
      field.optional = optional;
      field.setValue(options.value ?? pickerDefault(pick, { optional }));
      return field;
    }
  }
  class FieldChoice extends KeepingDropdown {
    static fromJson(options) {
      const choice = options.choice;
      const field = new FieldChoice(function generate() {
        const current = this.getValue?.() ?? "";
        if (choice === "trigger") return triggerOptions(current);
        if (choice === "field") return fieldOptions(current);
        if (choice === "variable") return variableOptions(current);
        return OPTION_TEXT.literal.map((row) => [translateText(row.optionLabel), row.value]);
      }, undefined, options);
      field.choice = choice;
      field.setValue(options.value ?? "");
      return field;
    }
  }
  return { FieldPicker, FieldChoice };
};

// Defines every block with Blockly (once per Blockly module and language).
// `translate(text, params)` is the game's (runtime/translator.js uiString).
export const defineAchievementBlocks = (Blockly, { translate = null } = {}) => {
  if (typeof translate === "function") translateText = translate;
  if (!registeredWith.has(Blockly)) {
    const { FieldPicker, FieldChoice } = fieldClasses(Blockly);
    const has = (name) => Blockly.registry.hasItem(Blockly.registry.Type.FIELD, name);
    if (!has("field_oh_picker")) Blockly.fieldRegistry.register("field_oh_picker", FieldPicker);
    if (!has("field_oh_choice")) Blockly.fieldRegistry.register("field_oh_choice", FieldChoice);
    registeredWith.add(Blockly);
  }
  // Defined again for a new language: the words are part of each block's definition.
  for (const json of allBlockJson()) delete Blockly.Blocks[json.type];
  Blockly.common.defineBlocksWithJsonArray(allBlockJson());
  return allBlockJson().map((json) => json.type);
};

// The words a block shows in English, for the panel's plain-text summary of
// a program and for the tests.
export const blockLabel = (key) => labelOf(BLOCK_TEXT[key]);
export const BLOCK_FAMILY_NAMES = Object.freeze(Object.keys(BLOCK_FAMILIES));
