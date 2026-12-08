# Modding, scripted events and the one safe language

Achievements, scripted events and mods are all **programs in one safe language**: plain JSON read by
the engine, never run as code (no `eval`, no `Function`, nothing a file could smuggle in). Each kind
of program may use its own part of the language and is held to its own budget. Every program can be
edited as **blocks** or as **text**, switched at any time with nothing lost, and written from the
player's words with **Describe it**.

The player's side is in the wiki: [Modding](../wiki/tools/modding.md) and
[Achievements](../wiki/play/achievements.md). The full, generated list of every word of the language
is [language-reference.md](language-reference.md). The achievements' own system is
[achievements.md](achievements.md).

## The owner's rulings (2026-12-03)

1. One safe game language, no real JavaScript; per-kind vocabularies and budgets. An achievement only
   reads and unlocks; an event and a mod may change the world, only through the engine's own doors.
2. Two equal views: blocks and text, switched at any time; text parses to the same program and prints
   back from it, keeping comments; a text parse error blocks switching to blocks.
3. A mod that can change the world makes the game ineligible for **global** achievements, permanently,
   through the cheat mark's door with a reason naming the mod. Decided statically from the mod's
   programs. Display-only mods do not block. A scenario's own achievements still count.
4. "Describe it": one request to the player's own AI connection for the program in the text form,
   at most one repair with the exact errors, nothing saved automatically.
5. Mods export and import as files, publish to the hub, and in multiplayer the host's mods run on the
   host; joining players see the list before they join; no key is ever sent.

Added the same day:

6. Two kinds of mod, one language and one runtime. **Scenario mods** are part of a scenario, made in
   the Workshop's **Mods** tab, kept in its world and shipped with it; **general mods** apply to any
   game using them. When both use the same trigger, the scenario's run first, then the general ones
   in load order. A game records both, with versions.
7. The **Community** tab browses **Scenarios**, **Flags** and **Mods** behind one switcher. The hub's
   general mods are found, installed and updated there; the Modding tab manages and makes them.
9. "A lot of freedom": a mod may have a **stage** (sprites run frame by frame, as in a sprite-and-blocks project,
   so that even a game like Appel could be built on top of a game) and **buttons and menus on the game's
   screen**. Still one safe language, never code.
8. No SVG is shared anywhere: a flag from the flag creator goes to the hub as a flag file (its design
   as checked data, and a PNG), see [flag-creator.md](flag-creator.md#sharing-a-flag).

## Files

| File | What it is |
|---|---|
| `src/runtime/language/vocabulary.js` | Every value (`VALUE_OPS`) and statement (`STATEMENT_OPS`), the triggers beyond the world's (`EXTRA_TRIGGERS`), the kinds (`KINDS`: vocabulary, trigger set, variable scopes, budget), `WRITE_OPS`. |
| `src/runtime/language/check.js` | `checkProgram(raw, { kind })`: the one checker. An old achievement program checks to exactly what it did before (keys and their order), so saved waiting scripts carry on. |
| `src/runtime/language/text.js` | The text form: `tokenize`, `parseProgramText` (with node ranges for inline errors, `locateProblem`), `printProgramText`. |
| `src/runtime/language/reference.js` | `languageReference(kind, { names })`: the reference made from the tables and the blocks' words, with a worked example per kind. The AI builder's prompt and `docs/language-reference.md` (`scripts/build-language-reference.mjs`, held by a test) both come from it. |
| `src/runtime/language/problems.js` | The checker's problems in words, for every editor and the repair request. |
| `src/runtime/language/actions.js` | `applyProgramActions`: each action through its engine door. |
| `src/runtime/language/programEngine.js` | Runs events' and mods' programs: seeded chance, questions, targeted triggers; state kept in the world. |
| `src/runtime/language/programReader.js` | The achievements' reads plus `happened`, `rulesHold`, `modStat`. |
| `src/runtime/language/programSession.js` | One game's programs from reading to reading (pure): what runs, what triggers it, one plan per batch, the cascade bound; `checkSaveMods`. |
| `src/runtime/language/programRuntime.js` | The page's side: the runtime store, never while a turn is resolving, one world write, the mod mark, messages and questions. |
| `src/runtime/language/ledgers.js` | `world.modStats` (a mod's own figures) and `world.programLog` (what programs made happen, for the next skip). |
| `src/runtime/language/eventPrograms.js` | A scripted event's simple form written out as the program it is ("Open as blocks"), and back. |
| `src/runtime/language/mods.js` | What a mod is: `normalizeMod`, `modWorldChanges`, `modSaveRecord`, `aiRulesOfMods`, `blankMod`. |
| `src/runtime/language/writes.js` | `programWrites`: the static ruling. |
| `src/runtime/language/aiBuilder.js` | Describe it's contract: `describeProgram({ kind, request, names, current, callModel })`. |
| `src/runtime/mods/modStore.js`, `server/modLibrary.js` | The device's mod library (desktop data folder `mods.json`; web/Android IndexedDB row `mods-library`), and its shape. |
| `src/runtime/mods/communityMods.js`, `hub-templates/mod.yml` | Mods as files (`.ohmod.json`) and on the hub (label `mod`). |
| `src/runtime/mods/activeGameMods.js` | The open game's mods (AI rules, figures, panels). |
| `src/Game/AI/programHappenings.js` | What the AI is told: the program log of the round, and the mods' AI rules. |
| `src/Editor/language/ProgramEditor.jsx` | Blocks ⇄ Text and Describe it, for every kind. |
| `src/Editor/language/ProgramTextEditor.jsx` | CodeMirror 6 (pinned, bundled, chunk `vendor-codemirror`): highlighting, completion, inline errors. |
| `src/Editor/language/DescribeDialog.jsx` | Describe it's dialog. |
| `src/Editor/language/programTest.js` | The Test of a mod or an event against a scenario's world (a copy). |
| `src/Editor/achievements/*` | The blocks, for every kind (`toolboxDefinition(t, { kind })`). |
| `src/Game/GameUI/mods/` | The Modding tab, the mod editor, the new game's mod list. |
| `src/runtime/language/scenarioMods.js` | A scenario's own mods: `world.scenarioMods` (`{ format: "oh-scenario-mods", version: 1, list }`), `normalizeScenarioMods`, `scenarioModsForGame` (ids prefixed `scenario--`), `scenarioModRecords`. |
| `src/Game/GameUI/ScenarioModsPanel.jsx` | The Workshop's Mods tab (the "Rules and AI" group, beside Achievements). |
| `src/Game/GameUI/community/` | The Community tab: `CommunityScreen.jsx` (the switcher, `runtime/communityView.js`), `CommunityFlags.jsx`, `CommunityMods.jsx`; Scenarios is `communityHub.jsx`, unchanged. |
| `src/Game/GameUI/programs/` | In the game: messages, notices, questions, the mods' panels, the save check, the mods' figures in the country panel. |

## The program

```
program   { format, version: 1, note?,
            variables: [{ name, scope, type, initial, note? }],
            scripts:   [{ when: { trigger, date?, filter?, as? }, note?, do: [statement] }] }
```

`format` names the kind: `oh-achievement-program`, `oh-event-program`, `oh-mod-program`. `note` keys
are comments (a script's comment rides on its hat block as a Blockly comment; a comment line inside a
list is a `note` statement, a grey block). `as` is the name the text form gives a trigger's details
(`when war started (war)`); the engine never reads either.

## Kinds

| | Achievement | Scripted event | Mod |
|---|---|---|---|
| Reads the world | yes | yes | yes |
| `unlock`, progress | yes | | |
| Profile variables | yes | | |
| `chance`, `random`, `join`, `answer` | | yes | yes |
| `happened`; `rulesHold` | | yes; yes | yes; |
| `modStat`, `setModStat`, `changeModStat` | | | yes |
| Actions on the world | | yes | yes |
| `happen` (this event happens) | | yes | |
| Extra triggers | | `scripted_event`, `called` | `scripted_event`, `panel_button` |
| Budget (nodes / scripts / variables) | 600 / 16 / 24 | 1200 / 24 / 32 | 4000 / 64 / 64 |

`achievement_unlocked` is an achievement's alone: what one device unlocked cannot move a world.

## The text form

```
// A comment, kept.
var wins = 0                      // number, "text", true/false, or [] (a list of names)
profile var total = 0             // achievements only

when war ended (war) if war.result == "won" and "Spain" in war.losers {
  wins += 1
  if wins >= 3 { unlock() } else if wins == 2 { toast("One more.") }
}

when date reached "1914-06-28" {
  happen("The archduke is shot")
  ask("Mobilise?", "Yes", "No")
  if answer() == "Yes" { startWar("Russia", "Austria-Hungary") }
  wait for treaty signed (deal) if deal.type == "peace_settlement" within 365 days otherwise {
    changeStat(player, "stability", -5)
  }
}
```

Steps: `if/else if/else`, `repeat n {}`, `wait until c [for n days]`, `wait n days`,
`wait for <trigger> [date] [(name)] [if c] [within n days] [otherwise {}]`,
`hold c for n days [otherwise {}]`, `stop`, `x = v`, `x += n`, `x -= n`, `list.add(v)`,
`list.clear()`, `progress = v`, `progress += v`, and actions as calls. Values: numbers, `"text"`,
`true`, `false`, `player`, `none` (an empty slot), `== != < <= > >=`, `is`, `is not`, `in`,
`and or not`, `+ - * /`, `details.field`, `list.has(v)`, `list.size`, and values as calls.
Arguments are positional in the order the vocabulary lists them. A name that is not a plain word is
written in back quotes.

**Guarantees, held by tests:** every program prints and reads back as itself
(`text.test.js`: the game's own achievements, every op of every kind, random trees of the signs),
every comment survives, and blocks ⇄ text ⇄ program agree for every block of every kind in Blockly
itself (`Editor/achievements/languageBlocks.test.js`). An empty slot from the blocks is written
`none` and read back empty, so an unfinished program survives the switch.

## Actions and their doors

| Action | Door |
|---|---|
| `changeStat`, `setStat` | `applyCountryStatPatchToWorld` (a sheet); `withReputation` (standing). GDP and population change in percent. Held to what the figure can be, not to the AI's caps: an author's number is the author's. |
| `moveRegion` | `applyEventImpactsToWorld` region transfers (a name the map gives several regions moves them all). |
| `addUnits` | `applyEventImpactsToWorld` unit spawns, at most 6 at once, in the named region or beside the country's own. |
| `dissolveCountry` | `dissolvePolity`. |
| `startWar`, `endWar` | `applyWarUpdates`; `recordWarEndings` for who lost. |
| `signTreaty`, `endTreaty` | an agreement settled by `settleAgreementStarts` / `settleAgreementEnds`. |
| `changeRelation` | `withRelationShift`. |
| `happen`, `addEvent` | a history event (events' write queue) and `world.programLog`; `happen` carries out the impacts the author attached in the simple form, through the event door. |
| `tellAi` | `world.programLog` (the next skip is told). |
| `callEvent` | a `called` trigger for the event named. |
| `setModStat`, `changeModStat` | `world.modStats`. |
| `toast`, `message`, `notice`, `ask` | words and questions for the player. |

A refused action (a country or region nobody has, a figure the sheet lacks) comes back with its
reason and the rest go on: a program never breaks a turn.

## When programs run

Event and mod programs run **after the world is written**, from the same comparison of readings the
achievements use (`worldFacts.js diffFacts`), so a war started by any hand is the same war. The
runtime waits for the simulation to be idle (`isSimulationBusy`), carries out one batch of actions in
**one** `mutateWorldState` write with the engine's state (`world.programState`), and appends their
history events. The next time skip is told what happened (`programHappenings.js`); the AI never
decides whether it happens. A program's own changes are triggers too, but a run of changes nobody
else made stops after `CASCADE_MOST` writes until time passes again.

`world.programState` is in the world, so a turn undone undoes it too (`oh:rolled-back`). Chance is a
seeded generator kept in that state: the same game rolls the same.

### Scripted events

An event decided by a program has `trigger.mode: "program"` and a `program`. `server/gameFeatures.js`
keeps the program as data (size-capped, never read by the server) and `worldDirectionOf` gives such
events apart (`programEvents`), so the time skip's dated planner never takes them and every dated
event behaves as before. "Open as blocks" writes the simple form out as its program
(`eventPrograms.js`); "Back to the simple form" drops the program and keeps the conditions. A program
event happens once the skip that reached it has landed; the next skip is told.

## Mods and achievements

`modWorldChanges(mod)` reads the programs: any `WRITE_OPS` step anywhere (reached or not), or any AI
rule, makes the mod a world-changer. When a game using one opens, `programRuntime.js` calls
`markAchievementsVoid("mod", { mod })`: the mark (`world.globalAchievementsVoid`, and `globalVoid` in
the achievements file) ends the game's own achievements and keeps its scenario's
(`eligibility.js globalVoidMarkOf`, `session.js`). The cheats' mark still ends everything.

## Stages and interfaces

A stage is a fourth kind of program, `stage` (format `oh-stage-program`, budget `STAGE_LIMITS`: 128
scripts, 8000 nodes, 20,000 steps a run), and a mod's optional `stage` and `interface`
(`language/mods.js`):

```text
stage:     { width, height, backdrops: [{ name, picture }],
             sprites: [{ name, x, y, size, direction, shown, costumes: [{ name, picture }] }],
             programs: [{ id, name, program }] }          at most 64 sprites, 24 costumes each, 16 backdrops
interface: { buttons: [{ id, label, icon, menu, opens: "stage" | "", shown }], menus: [{ id, label, icon }] }
```

A picture is a PNG, JPEG, GIF or WebP data URL whose bytes say so (`modPictureOf`); the editor redraws
every picture a player adds through a canvas into a PNG. Never an SVG. A mod file may be 8 MB with its
pictures (the hub checks every picture in it).

`language/stageEngine.js` runs a stage in plain Node: `start()` (the green flag), `tick({ seconds,
keysDown, pressed, clicks, mouse })` once a frame, `receive(text)`, `snapshot()` for the window to
draw. Coordinates are the usual sprite stage's (0 0 the middle, y up, direction 90 is right). The interpreter gained
`forever`, `repeat until` (one round a frame: a wait of kind `frame`) and `wait N seconds` (kind
`seconds`, on the stage's clock). Triggers: green flag, frame, key pressed, sprite clicked, stage
clicked, message received, clone started, game message. Senses: `touching` (opaque pixels sampled
over the overlap; `"edge"`, `"mouse"`), `touchingColor` (what is drawn under the sprite, within 8 a
channel), `keyDown`, the mouse, `timer`. Clones are named copies (`cloneSprite`, `deleteSprite`).
Budgets: per run of a script, 120,000 steps a frame, 300 sprites, 600 threads, 64 texts; a script past
its budget is stopped and the stage goes on. `stageEngine.test.js` plays a platformer start to flag.

A stage reads the world (`programRuntime.js stageWorldContext`) and never writes it: it has no writing
action, and `sendToGame(text)` is heard by the mod's game side as `when stage message`, whose programs
may act. The game side has `openStage`, `closeStage`, `sendToStage` (heard as `when game message`),
`showButton`, `hideButton`, `setButtonLabel`: display actions, which do not touch the achievements
ruling. They reach the page as `PROGRAM_UI_EVENT`; `programs/ModInterface.jsx` puts the buttons and
menus beside the Mods button (`when interface button`) and opens the stage in a window
(`programs/StageView.jsx`: a canvas at 30 frames a second, keys, mouse, touch keys on a phone). In a
shared game a mod runs on the host, so its buttons and stage are the host's. The mod editor's Stage tab
(`mods/StageEditor.jsx`) has Try it, sprites, costumes, backdrops and the stage's programs; its
Interface tab the buttons and menus.

## Scenario mods

A scenario keeps its mods in its world, beside its achievements: `world.scenarioMods` is
`{ format: "oh-scenario-mods", version: 1, list: [mod] }`, written by the Workshop's Save
(`scenarioModsRecord`), at most 12. They travel wherever the world does: bundles, exports, the hub.
A scenario made before mods has no key, and loads as ever. Read strictly (`normalizeScenarioMods`):
a newer format version, a broken mod or a duplicate id is left out with its reasons, the rest kept.

Every game started from the scenario runs them through the same runtime, under ids of their own
(`scenario--<id>`, so a general mod of the same id is apart), **before** the general mods
(`programRuntime.js`: `[...scenarioModsForGame(world.scenarioMods), ...gameModsFrom(game.mods)]`),
and records them in `game.json` `scenarioMods`. The achievements ruling is the same: a scenario mod
that changes the world is named in the Mods tab, on the new game's last step (`NewGameMods.jsx`),
and in a shared game's lobby, and the game earns only the scenario's own achievements. In
multiplayer `world.scenarioMods` is host-only (`projection.js`); the lobby lists their names first,
`fromScenario: true`.

## Saves

A new game records its mods in `game.json` `mods` (`modSaveRecord`: id, name, version, fingerprint,
whether it changes the world), and its scenario's in `scenarioMods`. An old game has none. When a game opens, its records are checked
against the installed mods (`checkSaveMods`): a missing mod is left out, a changed one runs as
installed now, and the player is told.

## Multiplayer

The host's engine window (`multiplayer/host/engineMain.js`) runs the programs; questions take their
first answer there. The `lobby` message carries `mods` (name, version, whether it changes the world)
so every player sees them before taking a seat. `programState` and `programLog` are the host's alone
in every view; `modStats` is public (`projection.js`). The public lobby listing does not carry mods:
its schema is the lobby servers' and changing it needs a server deploy.

## The Community tab

`CommunityScreen.jsx` heads the tab with a segmented switcher (`role="tablist"`, arrow keys, the
accent on the open tab, the whole width on a phone) and remembers the open view on the device
(`communityView.js`; `setCommunityView("mods")` is how the Modding tab's **Find mods** opens it).

- **Scenarios**: `communityHub.jsx`, as it was.
- **Flags**: the hub's flag posts (`communityFlags.js fetchCommunityFlags`, packs from scenarios left
  to the flag menus). **Use** reads the open game's world and calls `setPolityFlag` for its played
  country, the flag menu's door, and keeps the picture in My flags. **Edit a copy** opens a flag
  file's design in the flag creator. **Design and publish** opens the creator; what it saves becomes
  a draft (its design and a PNG) to name, use, or publish as a flag file.
- **Mods**: `communityMods.js`, search and sort, Install / Update / Install again by the installed
  version.

## The hub

A mod post is an issue labelled `mod` made from `hub-templates/mod.yml`. The hub's workflow (the
hub repo, branch `feature/mods-on-hub`) checks the file (JSON, `format: "oh-mod"`, at most 2 MB,
the hub's content rules) and copies it into the `mods-1` release; the game lists a post only once
that copy exists and installs only that copy, read strictly again.

## Describe it

`describeProgram` sends **one** request through the player's own connection (`callAI`, task key
`programBuilder`) with the kind's reference and the scenario's names (names only), reads and checks
the answer, and sends **at most one** repair with the exact errors at their lines. The dialog names
the connection and model first, and the result opens as blocks to Save or discard. Tests use a fake
connection that counts (`aiBuilder.test.js`); no test calls a model.

## Tests

`src/runtime/language/*.test.js` (text, reference, actions, engine, session, mods, events, AI
builder), `src/Editor/achievements/languageBlocks.test.js` (Blockly round trips for every kind),
`src/Editor/language/programTest.test.js`, `server/gameFeatures.test.js` (program events),
`src/runtime/achievements/session.test.js` (the mod mark), `src/multiplayer/host/gameHost.test.js`
(the lobby's mods).
