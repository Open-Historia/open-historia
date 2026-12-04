/*! Open Historia — the language reference, made from the language's own tables © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What a writer of programs needs to know, for one kind (an achievement, a
// scripted event, a mod): the text form's grammar, every trigger with its
// details, every value and action with its arguments, the budgets, and (for
// the AI builder) the scenario's own names. Made from the tables every other
// part of the language reads (vocabulary.js; the words of the blocks,
// Editor/achievements/blockDefinitions.js), so the AI builder's prompt, the
// docs (docs/language-reference.md, written by
// scripts/build-language-reference.mjs and held to it by a test) and the game
// never drift apart.
//
// The reference is for the model and the developer docs: it is English and
// never shown in the interface (the blocks have their own translated words).
//
// Pure, and loads in plain Node.

// i18n-ignore: the reference is the model's and the docs', never shown in the interface.
import { ALL_TRIGGERS, KINDS, STATEMENT_OPS, VALUE_OPS } from "./vocabulary.js";
import { CALLABLE_STATEMENTS, CALLABLE_VALUES, RESERVED_WORDS, triggerWords } from "./text.js";
import { BLOCK_TEXT, FIELD_TEXT, TRIGGER_TEXT } from "../../Editor/achievements/blockDefinitions.js";

const SLOT = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const label = (entry) => String(entry?.blockLabel ?? entry?.layout ?? "").replace(SLOT, (_whole, name) => name);

// i18n-ignore: the model's words.
const KIND_INTROS = Object.freeze({
  achievement: "An ACHIEVEMENT program watches the game and unlocks when the player has done something. It may only read the world and its own variables, count progress, show a short toast, and unlock(). It never changes the world.",
  event: "A SCRIPTED EVENT program belongs to one scripted event of the scenario. It decides WHEN the event happens (happen()) and what the engine then does to the world, through the actions below. The AI is told what happened and narrates it; the AI never decides whether the event happens. Effects of one run land together when the run ends, so a value read after an action in the same run still sees the world as it was before.",
  mod: "A MOD program runs in every game that uses the mod. It may read the world, keep variables and the mod's own figures (modStat, setModStat, changeModStat, shown in the country panel), answer its panel buttons, talk to the player, and change the world through the actions below. A mod whose programs use any action that changes the world means the games using it earn none of the game's own achievements. Effects of one run land together when the run ends. It may also open the mod's stage (openStage), send it messages (sendToStage, heard there as 'game message'), hear the stage (when stage message) and the mod's buttons on the game's interface (when interface button), and show, hide or relabel those buttons.",
  stage: "A STAGE program runs the mod's stage: a window of sprites, frame by frame, like Scratch. x goes right and y up, 0 0 is the middle; a direction is a compass bearing (90 is right). It moves, turns, sizes, shows and hides sprites, changes their costumes, makes clones (cloneSprite, heard as \"clone started\"), writes text, broadcasts messages, and reads keys (keyDown), the mouse, collisions (touching, touchingColor) and the timer. forever { } and repeat until <condition> { } take one round a frame; wait <number> seconds waits on the stage's clock. It may read the world but never changes it: sendToGame(text) tells the mod's game side, whose programs may.",
});

// i18n-ignore: the model's words.
const GRAMMAR = `TEXT FORM (a small scripting language with a JavaScript feel; nothing else is accepted):
  // a comment (kept)
  var name = 0            (a number; also "text", true/false, or [] for a list of names)
  profile var name = 0    (achievements only: kept across every game on this device)
  when <trigger words> [<"date">] [(<details>)] [if <condition>] { <steps> }
    e.g. when war ended (war) if war.result == "won" { ... }
         when date reached "1914-06-28" { ... }
    (details) names what the trigger carries: war.result, war.winners. Without it, write trigger.result.
STEPS:
  if <condition> { ... } else if <condition> { ... } else { ... }
  repeat <number> { ... }
  forever { ... }        repeat until <condition> { ... }        wait <number> seconds     (a stage's only: one round a frame)
  wait until <condition>                        wait until <condition> for <number> days
  wait <number> days
  wait for <trigger words> [<"date">] [(<details>)] [if <condition>] [within <number> days] [otherwise { ... }]
  hold <condition> for <number> days [otherwise { ... }]     (if it stops being true, the otherwise block runs and the script ends)
  stop
  name = <value>     name += <number>     name -= <number>     list.add(<text>)     list.clear()
  <action>(<arguments>)                         (the actions are listed below)
VALUES:
  numbers 3 2.5 -4, "text in double quotes", true, false, player (the player's country), none (an empty slot)
  + - * /   == != < <= > >=   and or not   "Spain" in war.losers   x is "won"   x is not "won"   ( )
  details.field    list.has(<text>)    list.size    <value>(<arguments>)  e.g. regionCount(player)
  Arguments are positional, in the order listed below; trailing optional ones may be left out.
RULES:
  Countries, regions, figures and events are written by their NAMES, exactly as listed below, in "quotes". Never invent ids.
  Compare words only with ==, against the exact closed words a trigger or value gives (never by guessing at meaning).
  A variable whose name is not a plain word is written in back quotes: \`wars won\`. Reserved words: ${RESERVED_WORDS.join(" ")}.`;

const typeText = (spec) => {
  if (spec.pick === "country") return "country";
  if (spec.pick === "region") return "region";
  if (spec.pick === "date") return "date";
  if (spec.pick) return `${spec.pick} name`;
  return spec.type === "bool" ? "yes/no" : spec.type;
};
const argsText = (spec) => Object.entries(spec.args).map(([name, argSpec]) => `${name}: ${typeText(argSpec)}${argSpec.optional ? "?" : ""}`).join(", ");

// One whole program of each kind, as a model should write one (the tests check
// that each reads and passes the checker).
// i18n-ignore: the model's examples.
export const KIND_EXAMPLES = Object.freeze({
  achievement: `// Win three wars against the largest country of the map.
var wins = 0

when war ended (war) if war.result == "won" and largestCountry() in war.losers {
  wins += 1
  progress += 1
  if wins >= 3 {
    unlock()
  }
}`,
  event: `// The crisis: a war, then the player chooses.
when date reached "1914-06-28" {
  happen("The archduke is shot")
  startWar("Austria-Hungary", "Serbia", "The July Crisis")
  ask("Russia's ministers ask what to do.", "Mobilise", "Stand aside")
  if answer() == "Mobilise" {
    startWar("Russia", "Austria-Hungary")
    changeStat("Russia", "stability", -5)
  } else {
    changeRelation("Russia", "Serbia", -20)
    message("Russia stands aside.")
  }
}`,
  mod: `// Faith: every country's faith rises in peace and falls in war.
when game start {
  tellAi("Countries with high Faith (this mod's figure) are harder to destabilise.")
}

when turn (time) {
  if atWar(player) {
    changeModStat(player, "Faith", -2)
  } else {
    changeModStat(player, "Faith", 1)
  }
  if modStat(player, "Faith") >= 80 {
    notice("A devout people", "Your people's faith is strong.")
  }
}

when panel button (press) if press.button == "Pray" {
  changeModStat(player, "Faith", 5)
  changeStat(player, "stability", 1)
}`,
  stage: `// A square that runs and jumps on the ground; reaching the flag tells the game.
var vy = 0

when green flag {
  goTo("Player", -200, 0)
  forever {
    vy -= 1
    moveBy("Player", 0, vy)
    if touching("Player", "Ground") {
      moveBy("Player", 0, 0 - vy)
      vy = 0
      if keyDown("up") {
        vy = 14
      }
    }
    if keyDown("right") {
      moveBy("Player", 5, 0)
    }
    if keyDown("left") {
      moveBy("Player", -5, 0)
    }
    if touching("Player", "Flag") {
      say("Player", "Made it!")
      sendToGame("level done")
      stop
    }
  }
}`,
});

// The closed words a picker takes, for the reference (the ledgers' own).
// i18n-ignore: the engine's closed words.
const CLOSED_WORDS = Object.freeze({
  warResult: ["won", "lost", "draw", "none"],
  playerRole: ["attacker", "defender", "none"],
  treatyEnd: ["ended", "expired", "suspended"],
  polityEnd: ["dissolved", "landless"],
  puppetStatus: ["installed", "released", "annexed", "revolted"],
  puppetKind: ["protectorate", "satellite", "client"],
  spyChange: ["deployed", "discovered", "turned", "exposed", "recalled", "dead"],
  spyStatus: ["any", "active", "discovered", "turned", "exposed", "recalled", "dead"],
  treatyAnswer: ["signed", "declined", "withdrawn", "lapsed"],
  peaceAnswer: ["accepted", "declined", "lapsed"],
  relationStatus: ["any", "friendly", "cordial", "neutral", "cautious", "strained", "hostile", "rival", "unknown"],
  projectStatus: ["any", "open", "complete", "failed", "cancelled", "planning", "active", "stalled", "paused"],
  eventImportance: ["minor", "major"],
  treatyType: ["any", "alliance", "mutual_defense", "guarantee", "non_aggression", "friendship_consultation", "trade_economic",
    "military_cooperation", "military_access", "neutrality", "peace_settlement", "other"],
  structureFamily: ["any", "settlement", "military", "resource", "infrastructure", "industry-science", "diplomatic", "landmark"],
  unitType: ["any", "infantry", "armor", "air", "naval", "artillery", "garrison"],
});

// The reference of one kind. `names`: the scenario's (and the mod's) own names,
// for the AI builder: { countries, regions, stats, unitTypes, scriptedEvents,
// modStats, panels, panelButtons, groups } — each a list of names (never ids).
// `most` caps each list of names.
export const languageReference = (kind = "achievement", { names = null, most = 400 } = {}) => {
  const vocabulary = KINDS[kind] ?? KINDS.achievement;
  const lines = [];
  lines.push(`LANGUAGE REFERENCE — ${kind.toUpperCase()} PROGRAMS`);
  lines.push(KIND_INTROS[vocabulary.kind]);
  lines.push("");
  lines.push(GRAMMAR);
  if (vocabulary.variableScopes.length === 1) lines.push("  (profile var is not allowed here: variables are kept for the game only.)");
  lines.push("");
  lines.push("TRIGGERS (when <words> / wait for <words>), each with its details:");
  for (const trigger of Object.keys(ALL_TRIGGERS)) {
    if (!vocabulary.triggers.has(trigger)) continue;
    const spec = ALL_TRIGGERS[trigger];
    const fields = Object.entries(spec.fields).map(([name, field]) => `${name} (${field.pick && CLOSED_WORDS[field.pick] ? CLOSED_WORDS[field.pick].join("|") : typeText(field)})`).join(", ");
    const words = triggerWords(trigger) + (spec.date ? " \"YYYY-MM-DD\"" : "");
    lines.push(`  ${words} — ${String(TRIGGER_TEXT[trigger]?.hatLabel ?? "").replace(SLOT, "the date")}${spec.targeted ? " (only this program hears it)" : ""}. Details: ${fields || "none"}`);
  }
  lines.push("");
  lines.push("VALUES (read the world; usable in conditions and arguments):");
  for (const op of CALLABLE_VALUES) {
    if (!vocabulary.values.has(op)) continue;
    const spec = VALUE_OPS[op];
    lines.push(`  ${op}(${argsText(spec)}) → ${spec.returns}: ${label(BLOCK_TEXT[op])}`);
  }
  lines.push("");
  lines.push("ACTIONS (steps written as calls):");
  for (const op of CALLABLE_STATEMENTS) {
    if (!vocabulary.statements.has(op)) continue;
    const spec = STATEMENT_OPS[op];
    const args = spec.message ? "\"text\"" : argsText(spec);
    const note = spec.writes ? " [changes the world]" : spec.wait ? " [the script waits for the answer]" : "";
    lines.push(`  ${op}(${args}): ${label(BLOCK_TEXT[op])}${note}`);
  }
  lines.push("");
  lines.push("CLOSED WORDS (compare details and pass arguments with exactly these):");
  for (const [pick, words] of Object.entries(CLOSED_WORDS)) lines.push(`  ${pick}: ${words.join(", ")}`);
  lines.push(`  stat (figure): reputation, intelligence, warWeariness, warResources, stability, and the sheet's own paths such as economy.gdp, military.land, population.total, indices.<name>`);
  lines.push("");
  lines.push(`EXAMPLE:
${KIND_EXAMPLES[vocabulary.kind]}`);
  lines.push("");
  const limits = vocabulary.limits;
  lines.push(`BUDGET: at most ${limits.scripts} scripts, ${limits.variables} variables, ${limits.nodes} values and steps in all, nesting ${limits.depth} deep; texts at most ${limits.text} letters; a script runs at most ${limits.steps} steps at a time. A program past its budget is refused whole.`);
  if (names) {
    const list = (title, values) => {
      const clean = [...new Set((Array.isArray(values) ? values : []).map((value) => String(value ?? "").trim()).filter(Boolean))];
      if (!clean.length) return;
      const shown = clean.slice(0, most).map((value) => JSON.stringify(value)).join(", ");
      lines.push(`  ${title}: ${shown}${clean.length > most ? ` (and ${clean.length - most} more)` : ""}`);
    };
    lines.push("");
    lines.push("THIS SCENARIO'S NAMES (use exactly these):");
    list("countries", names.countries);
    list("regions", names.regions);
    list("groups", names.groups);
    list("figures (stat)", names.stats);
    list("unit types", names.unitTypes);
    if (vocabulary.kind !== "achievement") list("scripted events", names.scriptedEvents);
    if (vocabulary.kind === "mod") {
      list("this mod's figures (modStat)", names.modStats);
      list("this mod's panels", names.panels);
      list("this mod's panel buttons", names.panelButtons);
    }
    if (vocabulary.kind === "event") list("this event's outcomes", names.outcomes);
  }
  return lines.join("\n");
};

// The whole reference, every kind, for the developer docs.
export const languageReferenceDocument = () => {
  const parts = ["# The language reference", "", "Written by `scripts/build-language-reference.mjs` from the language's own tables (`src/runtime/language/`); the AI builder's prompt is made from the same function. Do not edit by hand: run the script.", ""];
  for (const kind of Object.keys(KINDS)) {
    parts.push(`## ${kind[0].toUpperCase()}${kind.slice(1)} programs`, "", "```text", languageReference(kind), "```", "");
  }
  return parts.join("\n");
};
