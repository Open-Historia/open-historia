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
  mod: "A MOD program runs in every game that uses the mod. It may read the world, keep variables and the mod's own figures (modStat, setModStat, changeModStat, shown in the country panel), answer its panel buttons, talk to the player, and change the world through the actions below. A mod whose programs use any action that changes the world means the games using it earn none of the game's own achievements. Effects of one run land together when the run ends. It may also send the mod's sprites a message (sendToStage, heard there as 'game message') and hear them (when stage message). sendToMods(text) sends a text to every OTHER mod of the game, which hear it as 'when mod message (m)' with m.from (the sending mod's name) and m.text; it changes nothing by itself. For what a strike of the mod's sprites does where it lands: damageUnitsNear(lat, lon, km, by) takes strength off every air wing near a place at once, and the armies and fleets near it are struck as time next passes, by the war's own rules (an army dug in loses half; one worn down breaks and falls back; a fleet worn to nothing goes down). strikeForces(target, hits, by, striker, days) strikes the armies, the fleets or both (hits: armies|fleets|both) of a unit by its name, of a region or of a country (\"unit: X\", \"region: X\" or \"country: X\" where a name is several), for by strength (1 to 100), struck by a country whose own are spared (or by nobody), days after time next begins to pass (0 to 30); at most 24 strikes wait at once, and one at nothing that is there is refused.",
  stage: "A SPRITE program runs a mod's sprites on the game's own screen, frame by frame. Each sprite has its own program; in it \"myself\" is that sprite. x goes right and y up, 0 0 is the middle of the screen, one unit a pixel; a direction is a compass bearing (90 is right). It moves, turns, sizes, shows and hides sprites, changes their costumes and effects, makes copies (cloneMyself, heard as \"clone started\"), writes text, broadcasts messages, and reads keys (keyDown), the mouse, collisions (touching, touchingColor) and the timer. forever { } and repeat until <condition> { } take one round a frame; wait <number> seconds waits on its own clock. A button or a menu is a sprite: when this sprite clicked { show(\"Menu\") }. The game's own buttons are sprites too, by their names (\"Diplomacy button\"): they can be moved, hidden, sized, re-dressed, and given scripts; doNormalJob(\"myself\") makes one do what it always does, in a frame the player clicked or pressed a key in (once a frame). The game menu, its button and the Exit Game button are the player's: they cannot be changed, given scripts, pressed or covered. A sprite takes the pointer only where it is opaque: through its see-through parts the player clicks, drags, scrolls and hovers the game under it as if it were not there, and where two mods' sprites lie one over the other the top one is clicked. askAndWait shows its question in a box that names the mod and never takes the keyboard: the player clicks into it to answer. It may read the world but never changes it: sendToGame(text) tells the mod's game side, whose programs may. To put a mod's own page inside one of the game's panels: attachTo(\"myself\", \"Country: contents\") makes the sprite follow that sprite or game part from the place it has now (it moves with it, is drawn only while it is on the screen, and is cut to its box); scrollWith does the same and also follows the part's scrolling; detach undoes it. 'when sprite appeared (s)' and 'when sprite gone (s)' fire when a sprite, or a game part named in the scripts as a plain text, comes onto the screen or leaves it (s.sprite is its name). sendToMods(text) tells the game's other mods ('when mod message (m)': m.from, m.text). A sprite may be ON THE MAP in place of the screen: goToPlace(\"myself\", lat, lon) (north and east positive), goToCountry, goToRegion, setAltitude(\"myself\", km) (kilometres above the ground). It then pans, zooms and turns with the map, flat or globe; on the globe it is hidden behind the Earth and its altitude lifts it off the ground, so a satellite is: when green flag { goToPlace(\"myself\", 0, 0) setAltitude(\"myself\", 20000) forever { changeLongitude(\"myself\", 2) } }. On the flat map altitude shows nothing. leaveMap puts it back on the screen. 'when map clicked (c)' gives c.lat, c.lon, c.country, c.region (names, \"\" over the sea). flyTo(lat, lon, zoom) flies the player's view (the script waits), lookAt puts it there at once; a mod moves the view at most twice a second, never while the player is moving the map nor for 4 seconds after the player last touched it, and never cuts off a move the game itself makes (a search's go to). drawLine, drawCircle, paintRegion and paintCountry draw on the map under a name (colours are \"#RRGGBB\"; a painted region is tinted, never given away); eraseDrawing(name) and eraseAllDrawings rub them out. strike(fromLat, fromLon, toLat, toLon, seconds, colour) flies a strike across the map and the script waits until it lands: what it does there is the mod's own, e.g. sendToGame(\"hit 48 16\") for the mod's game side to answer.",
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
  stage: `// A button of the mod's own: clicked, it opens or closes a menu (another sprite).
var open = false

when green flag {
  hide("Menu")
}

when this sprite clicked {
  if open {
    hide("Menu")
    open = false
  } else {
    show("Menu")
    goToFront("Menu")
    open = true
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
  statementAudience: ["domestic", "foreign-public", "worldwide", "institution"],
  strikeHits: ["armies", "fleets", "both"],
  loanKind: ["market", "recorded", "project"],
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
  lines.push(`  stat (figure): reputation, intelligence, warWeariness, warResources, stability, and the sheet's own paths such as economy.gdp, military.land, population.total, indices.<name>, and a scenario's own statistics as customStats.<name>`);
  if (vocabulary.values.has("treasury")) lines.push("  Money (treasury, revenue, spending, revenueLine, spendingLine, debt, arrears) is in millions of 2026 US dollars, revenue, spending and budget lines per 30 days; loanInterest is a percentage a year. They read the player's own country's books only (the game shows no other's): another country's are none, and so is every one in a shared game, and on a sprite while the newest time skip's events are still being shown (as the Treasury card hides them). A loan taken's kind is market (borrowed from a market), recorded (a loan of the historical record: its years count from its contract) or project (a lender financing projects). A statement made is heard once it is final, taken in by a time skip: until then the player may withdraw it, and one withdrawn is never heard or counted.");
  lines.push("");
  lines.push(`EXAMPLE:
${KIND_EXAMPLES[vocabulary.kind]}`);
  lines.push("");
  const limits = vocabulary.limits;
  lines.push(`BUDGET: at most ${limits.scripts} scripts, ${limits.variables} variables, ${limits.nodes} values and steps in all, nesting ${limits.depth} deep; texts at most ${limits.text} letters; a script runs at most ${limits.steps} steps at a time. A program past its budget is refused whole.`);
  if (names) {
    // A name, or a menu's row ({ value, label }: a figure's path and the name the sheet gives it), as the program writes it.
    const shownOf = (value) => {
      if (!value || typeof value !== "object") {
        const name = String(value ?? "").trim();
        return name ? JSON.stringify(name) : "";
      }
      const written = String(value.value ?? "").trim() || String(value.label ?? "").trim();
      const label = String(value.label ?? "").trim();
      if (!written) return "";
      return label && label !== written ? `${JSON.stringify(written)} (${label})` : JSON.stringify(written);
    };
    const list = (title, values) => {
      const clean = [...new Set((Array.isArray(values) ? values : []).map(shownOf).filter(Boolean))];
      if (!clean.length) return;
      const shown = clean.slice(0, most).join(", ");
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
