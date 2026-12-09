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
| `src/runtime/language/programReader.js` | The achievements' reads plus `happened`, `rulesHold`, `modStat`, the finances' and `statementCount`. |
| `src/runtime/language/financeReads.js` | Government finances as the player's page shows them (`nationalTreasuryView`, the loans' `projectFinanceSnapshot`): `treasury`, `revenue`, `spending`, `revenueLine`, `spendingLine`, `debt`, `loanCount`, `loanInterest`, `arrears`. |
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
| Finances (`treasury` … `arrears`), `statementCount` | | yes | yes (and its sprites) |
| Actions on the world | | yes | yes |
| `happen` (this event happens) | | yes | |
| Extra triggers | | `scripted_event`, `called` | `scripted_event`, `panel_button` |
| Budget (nodes / scripts / variables) | 600 / 16 / 24 | 1200 / 24 / 32 | 4000 / 64 / 64 |

`achievement_unlocked` is an achievement's alone: what one device unlocked cannot move a world.

### What alpha's new systems give the language (2026-12-08)

- **Government finances** (`financeReads.js`), read through `nationalTreasuryView` and the loans'
  `projectFinanceSnapshot`, exactly as the Government Finances page and the Treasury card show them:
  `treasury(country)` (cash), `revenue`, `spending` (ordinary, per 30 days), `revenueLine(country,
  line)` and `spendingLine` (a line of the reviewed budget, by its name), `debt` (principal still
  owed on loans), `loanCount`, `loanInterest` (percent a year, each loan by what is owed on it) and
  `arrears` (ordinary bills unpaid plus loan payments overdue). Money in millions of 2026 US dollars
  (the ledger's cents, to the hundredth). Only the player's own country: the game shows no other
  government's books (classified on the card) and none in a shared game, so another country's, a
  game without money and a Treasury not opened yet read none (null), as a figure a sheet lacks
  does. A shared game passes `shared` to `nationalTreasuryView` (the session's `game.shared`, set by
  the host engine's runtime), so every finance read is none there. The sprites' reads also pass the
  Treasury card's and the Projects panel's check (`financeHidden`: the newest skip's events not all
  shown yet, `unseenEvents`): none until the reveal is done, then the books as the card shows them.
  A game side's programs run once a turn has landed, before its reveal, as for everything else they
  read of that turn; they are not given that check (their finance reads would be none on every
  turn). `stat(country, "economy.publicDebt")` was already there.
- **Public statements** are events the game writes with `source: "player-publication"`
  (`publicCommunications.js`); `worldFacts.js` keeps them as `facts.statements` by record (who, the
  audience, to whom by name), never their words, and only once each is final: the player may withdraw
  a statement until the next time skip takes it in (`canCancelPublicStatement`: made on the game's
  date and still pending), and a withdrawn one leaves the history (`planPublicCancellation`). So a
  statement is heard and counted only once a skip has taken it in (`worldFacts.js` mirrors the
  pending rule; a test holds it to `canCancelPublicStatement`): `statementCount(country)` never drops,
  and the world trigger `statement_made` (`country`, `audience`: domestic | foreign-public | worldwide |
  institution, `to`, `isPlayer`) fires once for each, never for one withdrawn.
- **Loans**: `facts.loans` from `world.projectFinance` (an `authorize` receipt per agreement), and the
  world trigger `loan_taken` (`country`, `amount` in millions, `interest`, `years`, `fromMarket`,
  `kind`, `lender` by name, `isPlayer`). `kind` is one of three: `market` (borrowed from the domestic
  or international market), `recorded` (a loan of the historical record, with its `contractDate`;
  repaid from the Treasury, from a market or a government) and `project` (a government or an
  institution financing projects, repaid from their allowance). `years` runs from the contract's date
  for a recorded loan (a 1900 to 1930 loan booked in 1912 is 30), from the booking otherwise.
- **Statistics V1.5**: a scenario's own statistics are `customStats.<key>` paths `stat` already read;
  the mod editor's figure menu now lists them by the names the scenario's sheet gives them
  (`statPathsOf`), as the Workshop's achievements did. A breakdown (a composition, shares of a
  whole) is not a number and is not read.
- **No new writes**: borrowing, recording a loan, a budget review and a public statement each need the
  player's own confirmation on their page, and Campaign Lore only reads and exports the record. No
  program may do them in the player's place.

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

## Sprites on the game's screen

The owner's model (2026-12-04, replacing the stage window of the day before): a mod's sprites live on
the game's own screen; each has its own scripts; a button or a menu is a sprite; and the game's own
buttons are sprites a mod may move, hide, re-dress and reprogram. Nothing opens "a stage".

```text
stage: { sprites:  [{ name, anchor, x, y, size, direction, shown,
                      costumes: [{ name, picture }], costume, sounds: [{ name, sound }], program? }],
         parts:    [{ part, x, y, size, direction, shown, costumes, costume, sounds, program? }],   the game's own, changed
         programs: [{ id, name, program }] }                                    scripts of no sprite
```

- **The language**: kind `stage` (`oh-stage-program`). In a sprite's own program `"myself"` is that
  sprite. Triggers: green flag (the game opened), frame, key pressed, sprite clicked, **this sprite
  clicked**, stage clicked, message received, clone started, game message, achievement unlocked.
  The usual sprite steps: go to, set/change x and y, glide, go to a sprite / the mouse / a random place, move
  steps, point, turn, bounce on edge, rotation style; costumes, size, show, hide, say (for seconds),
  ghost and brightness, layers; broadcast (and wait), copy of myself, delete this copy, ask and wait,
  stop all / other scripts; sounds (start, play until done, stop all, volume); keys, mouse, touching,
  touching a colour (of the sprites under it), timer; `mod`, `power`, `sqrt`, `floor`, `ceiling`,
  `sin`, `cos`, `tan`, `ln`, `letterOf`, `textLength`, `textContains`.
- **Make a block** (events, mods, sprites): a program's `blocks: [{ name, params, do }]`, written
  `define hop(times, height) { ... }`, run as `hop(3, 20)` (`runBlock`), its inputs read by name
  (`param`). At most 32, four inputs each, 48 deep. An input never has the name of one of the
  program's variables (`input-is-variable`): the text form reads a bare name inside the block as its
  input, so a round trip would turn a read of the variable into a read of the input; refusing the
  clash keeps the text form as it is. A block's steps may read the fields of the triggers they wait
  for (`wait for mod message (m) if m.text == word`), as a script's do; the filter reads the block's
  inputs. `runtime/language/myBlocks.js` keeps blocks on the device ("My blocks", the program
  editor's bar) and puts one into another program (an input named as one of its variables takes a
  free name; in the text view the block's definition is written at the end of the text as it
  stands, `textWithMyBlock`, never printed over it).
- **Coordinates**: the real screen, 0 0 its middle, y up, one unit a CSS pixel. A sprite starts at its
  `anchor` (a corner, an edge or the middle) plus `x`, `y`, so it sits right on every screen.
- **The game's buttons** (`runtime/ui/uiParts.js`): each carries `data-oh-part` where the game draws
  it (940 of them, 2026-12-08: "every button, and thing inside of menus ... fully sprites": the main
  screen and every window, header, tab, button, text box, list and repeated row of Diplomacy,
  Intelligence, Institutions, Actions, Projects, Rostra, the Advisor, the time skip, events, the country
  panel and cards, forces, interactive events and the game menu; then, the same day, "integrate
  everything new into the modding fully": alpha's Government Finances page, the Treasury card and its
  reviews and budget, the laid-out statistics sheet, its what-changed history and the economic baseline
  reviews, the politics page and parliament, the charts window's panes, the new-project page and
  spending limits, the advisor's questions, autopilot menu, request kinds and public statements,
  Campaign Lore, the Cheats window (its frame by name, its tools' buttons, fields, lists and fold-outs
  by kind), the events' index, reading modes and earlier events, Rostra comments and the interactive
  event's transcript; a repeated row shares one id per kind; the War Room and the forces engine's
  panels are left out; the forces list now sits in the Cheats window, with no close of its own). A part is a sprite like any other: its first costume (`original`)
  is the look the game gave it, the mod's pictures come after, and `costume` (counted from 1) is the
  one it starts in, as for a sprite. A mod's `parts` entry moves one from where the game puts it
  (`x`, `y`), sizes, turns, hides or re-dresses it (one style sheet, `applyParts`; empty with no mod;
  a re-dressed window keeps the parts inside it), and may give it
  scripts: a click then goes to the script (`watchPartClicks`), whose `doNormalJob("myself")` presses
  the button for real. The default script is exactly that, so an untouched button is untouched code.
  Only parts of the list (`UI_PARTS`) are ever written into the style sheet or looked up on the page.
- **The player's way out is reserved** (`RESERVED_PART_IDS`: the game menu button, its drop-down,
  window and settings, every part of the "Game menu" group, the leave-the-game button and the bar it
  sits in). A mod stays valid when it names one, and its sprites may read where it is and attach to
  it, but what they say of it is ignored: it is never hidden, moved, sized, turned, faded,
  re-dressed or given scripts (`modMayChange`, used by `applyParts` and `watchPartClicks`; a part
  that holds one on the page is left alone too), and `doNormalJob` never presses it. It is never
  covered: those parts are drawn above the sprites' layer (z 9996 and up against 66), and a press on
  a mod's sprite (`data-oh-mod-layer`) or on a part a mod moved, where one of them lies, goes to it
  (`guardReservedParts`, on the window in the capture phase, so it hears a press before any listener
  of the document; and `watchPartClicks` lets a click through wherever one of those parts lies under
  the point, whatever was added first). The editor says so in one line when such a part is chosen.
  The map's camera: one mod moves it (`lookAt`, `flyTo`) at most once every `CAMERA_GAP_MS` (500 ms);
  no mod moves it while the player has the map in hand (a drag, a wheel, a pinch or a turn, until the
  map stands still), nor for `PLAYER_QUIET_MS` (4 seconds) after the player's last input on the map
  (a press, a wheel turn, a move of theirs, the glide after a fling; counted from that input, not from
  the map standing still), nor while a move the game itself began is under way (`movestart` with no
  page event and no `MOD_CAMERA` mark, until `moveend`: a search's go to): `mapBridge.js`. A move
  refused is nothing, and `flyTo` then waits no time. So a script that looks somewhere every frame
  cannot hold the map.
- **The engine** (`language/stageEngine.js`, plain Node): `start`, `tick({ seconds, keysDown, pressed,
  clicks, mouse })`, `receive`, `hear`, `asking`/`answer`, `hitAt`, `snapshot` (`sprites`, `parts`,
  `texts`). A question whose script is gone (stop all, stop other scripts, its copy deleted) is
  closed. An unnamed copy is "<original> copy <n>", the original's name cut first so the number always
  survives the 60-letter limit, a taken name passing to the next number, each try paid for. Budgets: a script's run; 60,000 steps a frame (`FRAME_STEPS`; 120,000 took 44 to 60 ms of
  a frame's 33), and a frame that has run past `FRAME_MS` (12 ms by the page's clock, `now`) lets the
  rest wait for the next, stopping none; collisions paid for by their pixels (every point sampled,
  whether or not it lies inside the box an attached sprite is cut to, and every sprite looked under
  for a colour) and a change of the sprites' order by the sprites it passes (nothing when a sprite
  is in front already); deferred busy frames. Within one look (a touching or colour test, the
  clicks, a hit test, a snapshot, who is on the screen) nothing moves, so each sprite's place, the
  box it is cut to and whether it is on the screen are worked out once (`steady`); outside a look a
  chain of attached sprites is walked once a level, never once a coordinate. `stopAll` ends the
  frame's round: the rest of its trigger's scripts and what was queued do not start. A game
  button's `doNormalJob` presses it whenever a script asks, with or without a click or key of the
  player's ("mods should be able to do this", the owner, 2026-12-08: the rule that waited for the
  player's gesture is gone), each button once a frame at most, so a loop presses the time skip once
  a frame and never thousands of times; the player's way out is never pressed (`uiParts.js`
  `pressPart`). A sprite, a game part's sprite, a sprite's copies and a sound are each found by name through
  a map kept as sprites come and go (two map reads, hit or miss), never by a pass over the sprites. A
  sprite cannot be named `edge`, `mouse`, `myself` or `random` (`reserved-sprite-name`). It reads the
  world and never writes it: `sendToGame` reaches the mod's game side; sprites whose scripts read
  nothing of the world (`stageReadsWorld`) are never handed it, and the world they are handed is read
  again only once a document has changed (`programRuntime.js` `stageContext`).
- **The page** (`programs/SpriteLayer.jsx`): sprites as pictures over the game with no pointer of
  their own (`pointer-events: none`); whether the pointer is on one is asked of the engines by its
  opaque pixels (`runtime/ui/spriteHits.js`: `registerSpriteHits`, `spriteOwnerAt`,
  `holdPointerForSprites` on the window in the capture phase). Through a see-through pixel
  everything reaches the game as if the sprite were not there: a click, a drag of the map, the wheel,
  a scroll, hover and a right click. On an opaque pixel the topmost sprite there, of whichever mod
  (mods are drawn in their order), takes the press and all of it until it is let go (the click and
  the double click after it among it: the map never zooms under a sprite), and the wheel and hover
  over it; the other mods' sprites do not hear it. Each pointer's press is its own (by `pointerId`:
  a pen on a sprite and a finger panning the map at once). A drag the player began off the sprites
  carries on over them; the player's way out is always the game's. What the page hands on itself
  (`uiParts.js handedOn`: a click passed through a see-through sprite, or a mod's `doNormalJob`
  pressing a button, `pressPart`) is never held, whatever the player is pressing; nor is a click made
  by the keyboard (`detail` 0), which is checked on the element it was made on, never at its point
  (0, 0). One movement's events (`pointermove`, `mousemove`, `pointerover`, `mouseover`) ask the
  sprites once (`spriteOwnerAt` keeps its answer at a point for a frame), and the page what of the
  way out lies there only where a sprite is. Sounds through `Audio`; the ask
  box (`ModQuestion.jsx`), which names the asking mod and never takes the keyboard (the player
  clicks into it: a mod cannot steal what the player is typing elsewhere, nor pass for the game);
  `rememberLayout` (where this device's game puts its buttons,
  for the editor's board: only on a device whose player has opened the Sprites tab, `noteBoardOpened`,
  only while the page is idle, `requestIdleCallback`, every four seconds, and written only when it
  changed; on any other device a game with no mod pays nothing for it).
- **The editor** (`mods/StageEditor.jsx`, the Sprites tab), laid out as a sprite-and-blocks project is
  (the owner, 2026-12-07): Code, Costumes and Sounds as tabs on the left for the chosen sprite; the
  stage top right (the game's screen scaled down, one screen or menu of the game at a time, everything
  dragged into place, the flag runs it there); under it the chosen sprite's name, x, y, show, size and
  direction, and every sprite as a tile, the mod's and the game's in one list (found by name or by
  menu); beside them the Screen, for scripts of no sprite. No panel is special to the game's parts.
  Text of a Code tab that does not read yet is kept in the mod editor's memory (`stageEdits.js`
  `createEditorMemory`, held by `ModEditor.jsx`), so it outlives a switch of sprite, tab or section
  (the Programs section's editors keep theirs there too); "Take the sprites away" and "Give this mod
  sprites" forget the board's. A game button nobody changed becomes one of the mod's parts only by a
  change that makes it differ from the game's own (`partsWith`): opening its editor, or clicking its
  only costume, adds nothing; and the text editor's first reading is never handed on as a change.
  Sounds are named as costumes are (empty or two alike refused in the box; `bad-sound-name`,
  `duplicate-sound` in the mod), and renaming a sprite or a sound renames it in every script that
  names it as a text (`stageRenames.js`).
- **The parts' real looks** (`runtime/ui/partLooks.js`, drawn by `programs/PartLook.jsx`; the owner,
  2026-12-07: "the default sprites be the same as the ones in game ... the exact same opacity and
  everything"). Nothing of the game is drawn a second time: while a game is open each part on the
  screen is noted as what the browser computed for it (every box inside it with its place, colours,
  borders, corners, shadow, opacity and lettering; its words, pictures and icon shapes; a part inside
  it left out), a few each four seconds, only on the screen and once it has stopped moving or fading,
  kept on the device per theme (`oh:ui-part-looks:2`, 300 KB at most, the largest notes dropped first;
  the first version's key is wiped unread, since it could hold typed words). What the player typed is
  never noted: a text box is noted with its placeholder or nothing, a password box with nothing.
  `readLook` lets through only boxes, words, raster pictures (by their bytes, or a raster file of
  this site), the game's own bundled flags (`/flags/<code>.svg`, the one SVG it draws, as the game
  itself does everywhere; no other SVG), plain icon shapes, and as a background one gradient and
  nothing else (no `url(`, `image-set`, `image(`, `cross-fade`, `element(` or backslash anywhere). The stage, the tiles and a part's `original` costume draw that
  note. `runtime/ui/defaultPartLooks.json` is the same note made from a real game (default theme,
  1280 by 720) and shipped, for what this device has not shown yet; a part in neither is a plate
  with its name. Blurred glass is noted too, but in the editor it has the stage behind it, not the map.
- **Themes**: `themeColor("accent" | "background" | "surface" | "text")` and `themeName()` read the
  theme the player has on (`uiThemeForMods`); `setColor(sprite, "#RRGGBB")` tints a sprite (its
  picture multiplied by the colour within its own outline; one of the game's own takes it as its
  ground) and `clearColor` undoes it; the trigger `theme changed` fires when the player changes theme.
  The game's own parts follow the theme by themselves: they are the game's elements.
- **Attached sprites** (the owner, 2026-12-08: a mod's own tab and page inside the country panel,
  without placing them every frame). `attachTo(sprite, to)` makes a sprite follow `to`, one of the
  stage's sprites or one of the game's parts by its name: its x and y are kept as an offset from
  `to`'s middle (the offset it has when attached), it is not drawn while `to` is off the screen (a
  part with no box; a sprite hidden, deleted or itself following something that is away), and the
  page cuts it to `to`'s box, so a page inside a panel never spills out of it. `scrollWith(sprite,
  to)` is the same and also moves the sprite as the part `to` is scrolled (`partRect` gives each
  part's `scrollX` and `scrollY`; the scroll at the moment of attaching is the zero). `detach`
  undoes both and leaves the sprite where it is on the screen; `attachedTo(sprite)` reads the name
  ("" for none). Positions, collisions, colour tests and clicks all use the followed place and the
  cut box. Chains go eight deep and a ring is refused. One of the game's own parts is not attached:
  it already sits in its panel. `snapshot()` gives each sprite its place on the screen and
  `clip: { x, y, width, height } | null` (the box's middle and size, in the sprites' measure), which
  `SpriteLayer.jsx` draws as a box that hides what is outside it (speech bubbles too).
- **Coming and going**: the triggers `sprite appeared` and `sprite gone` (field `sprite`, a name)
  fire when a sprite of the mod is shown or hidden, a copy is made or taken away, or one of the
  game's parts comes onto the screen or leaves it (its box is there one frame and not the next).
  Work per frame is bounded: the parts watched are those in the mod's `stage.parts` and those a
  script names as a plain text anywhere in the stage's programs (walked once when the stage starts,
  `WATCHED_PARTS` at most). A part whose name is only worked out as the script runs is not watched.
  What is on the screen when the stage starts counts as already there. Scripts choose with
  `when sprite appeared (s) if s.sprite == "Country: window"`.
- **Messages between mods**: `sendToMods(text)` (a mod's programs and its sprites) is heard by every
  OTHER mod of the game as `mod message`, with `from` (the sending mod's name) and `text`, on its
  game side and in its sprites; never by the sender. It carries text only, so it is no change of the
  world (`modWorldChanges` does not count it). Bounds: the text is 600 characters; a mod's game side
  sends at most `MOST_MOD_MESSAGES_PER_BATCH` (40) a batch, every round together, and the rest are refused
  ("too-many-messages", logged with the other refusals); its sprites send at most 40 a frame and the
  stage's log says the rest were dropped. A message is heard in the batch's NEXT round, never in the
  round that sent it, so mods answering each other stop after `CASCADE_ROUNDS`; sprites hear one in
  their next frame. Routing: game side to game sides as a trigger of the same batch
  (`actions.js`), game side to sprites through `PROGRAM_UI_EVENT` (`action: "modMessage"`), sprites
  to sprites on the page (`SpriteLayer.jsx`) and to game sides through `sendStageMessageToMods`
  (queued per sender like `stage_message`). In a shared game the mod programs run on the host as
  before; nothing new goes over the network. A shared game's sprites run on no seat: its programs'
  runtime runs on the host's engine window alone, which draws nothing, and the game's pages (the
  host's screen and every guest's) never start it, so they have no active mods and draw no sprites,
  and no sprite's `sendToGame` or `sendToMods` reaches a game side once per seat (`sharedSeats.test.js`).
- **Copy and paste of blocks** (`Editor/achievements/blockClipboard.js`; the owner, 2026-12-08): Ctrl
  or Cmd with C, X and V in the block editor, Copy and Cut in a block's menu, Paste in the
  workspace's, and Copy and Paste buttons beside Tidy up. A copy is the block with everything inside
  and under it, as Blockly's JSON, kept in `localStorage` (`oh:block-clipboard`, 400 KB at most), so
  it survives another sprite, program or mod being opened and the game being closed. A paste is
  checked first: every block must be one the target program's kind may use, or it is refused whole
  with a line saying why. Blockly's own copy shortcuts are unregistered so only one answers.
- **Sprites on the map** (the owner, 2026-12-08: "would it be possible to get it so people can mod
  with the map too? ... satellites orbiting the earth?"). A sprite may be on the map in place of the
  screen: `map: { lat, lon, altitude }` in the mod's file (held to -90..90, -180..180 and
  0..`MAX_ALTITUDE_KM`; absent, it is a sprite of the screen exactly as before), or `goToPlace`,
  `goToCountry` (where the map writes the country's name, else a region of its own), `goToRegion`
  (the region's middle), `setAltitude` (kilometres above the ground), `changeLongitude` (round the
  world and on), `changeLatitude` (held at the poles), `leaveMap`, `pointTowardsPlace`. Read with
  `spriteLatitude`, `spriteLongitude`, `spriteAltitude`, `onMap`, `distanceKm` (great circle),
  `mapIsGlobe`, `mapZoom`, `mapLatitude`, `mapLongitude`, `mouseLatitude`, `mouseLongitude`.
  The engine stays pure: the page hands it a `map` as it hands it `parts` (`project(lat, lon,
  altitudeKm)` → `{ x, y, visible }`, `unproject`, `camera`, `placeOf`, `flyTo`, `lookAt`), and a
  map sprite's screen place is asked of it once a look (every frame, every snapshot, every hit
  test), so touching, clicks, `distanceTo` and sprites attached to it go on in the screen's measure
  unchanged; where the page says it is not visible it is not drawn and not hit. The screen's own
  moves (`goTo`, `glide`, `moveSteps`) carry a map sprite to the place under that point of the
  screen, on the ground. A game part is never on the map. The page's side is
  `runtime/ui/mapBridge.js` (the header says how the globe is worked out: the ground's place is
  MapLibre's own, the altitude is a model of its camera, a place is hidden when the line from the
  camera to it passes through the Earth; a sphere, no roll) and `Game/Map/ModMapLayers.jsx`, which
  hands the map in. Map sprites are drawn in a box inside the map's own, so they lie under the
  game's panels, and are placed again whenever the map moves. Altitude is DRAWN eased
  (`drawnAltitudeKm`: true height eased towards a ceiling of a quarter of the Earth's radius, order
  kept), because MapLibre's camera is close (about 7,500 km up at zoom 3.5): drawn true, any orbit
  above that would be behind the camera. Scripts read the true altitude. On the flat map altitude
  shows nothing, and a sprite keeps its size at every zoom.
- **The map clicked, and the camera**: the trigger `map clicked` (`lat`, `lon`, `country`, `region`:
  names, "" over the sea) is a second listener on the map's click beside the game's own, which goes
  on as ever. `flyTo(lat, lon, zoom)` flies the player's view and is a host wait (the page says
  how long, `MAX_FLY_SECONDS` at most; none with Reduce motion); `lookAt` puts it there at once.
  Both move this player's view only, and the globe's idle spin waits after them as after the
  player's own move (`MOD_CAMERA` in the move's events, `Game/Map/GlobeEffects.jsx`).
- **Drawings on the map**: `drawLine`, `drawCircle`, `paintRegion`, `paintCountry`, `eraseDrawing`,
  `eraseAllDrawings`. The engine keeps them by name (`snapshot().drawings`; `MAX_DRAWN_SHAPES` 200
  lines and circles, `MAX_PAINTED` 400 regions and countries, the log noting the rest once) and they
  go when the stage stops. Colours are `colourOf`'s "#RRGGBB" and nothing else. The map draws every
  mod's lines and circles from one GeoJSON source (`mod-drawings-source`; lines densified along
  the great circle) and tints painted regions on the regions' own sources by id
  (`mod-paint-far`, `mod-paint-stock`, `mod-paint`, all in `mapLayerOrder.js`). A painted country
  is the regions it holds now. It is a picture: `modWorldChanges` does not count it.
- **Strikes** are a mod's own: `strike(fromLat, fromLon, toLat, toLon, seconds, colour)` flies a head
  with a short trail along the great circle (lifted in the middle on the globe) and leaves a ring
  where it lands; it is a host wait (0.2 to 20 seconds, `MAX_STRIKES` 40 in flight, the rest not
  flown and the script carrying straight on). What it does is whatever the script does next,
  usually `sendToGame`, for the mod's game side to answer with the world-changing actions. One was
  added for it: `damageUnitsNear(lat, lon, km, by)` (a mod's programs only; `writes: true`; its
  block reads "units within … lose … strength"), which takes `by` points of strength off the up
  to twelve nearest air wings within `km` (500 at most) at once, through the event door's own
  `strength` op (a wing left with none is destroyed), and strikes the armies and fleets within `km`
  as time next passes. And `strikeForces(target, hits, by, striker, days)` (the same; its block reads
  "strike the … of … for … strength, by …, in … days") strikes the armies, the fleets or both
  (`hits`, the pick `strikeHits`) of a unit by its name, of a region or of a country (`unit: X`,
  `region: X`, `country: X` where a plain name is several; a plain name is a unit's first, then a
  region's, then a country's), `days` (0 to 30) after time next begins to pass, struck by a country
  whose own are spared, or by nobody.
- **Strikes on armies and fleets** go through the forces engine's own door, as data
  (`forces/strikeOrders.js`, where the order's format is written). Armies and fleets are the forces
  engine's (`world.units` holds only air wings, `gameState.js` `isWorldUnit`) and change only inside
  its run. Its one door for a strike from outside the countries' own forces had been the story's
  (`forces/air.js` `storyBomb`), a closure `Game/AI/forcesTurn.js` called inside the run on an
  event's day: fire from outside was not part of the run's data. Now a STRIKE ORDER is: the action
  writes `{ by, ref, hits, power, day, place? | at, km? | of? | units? }` into `world.forces.strikes`
  through `queueStrike` (read through its bounds: `STRIKES_MOST` 24 waiting at once, power 1 to
  100, `km` to 500, `day` to 30, units to 12; refused as `not-an-order`, `too-many-strikes`, or
  `no-units` where nothing there answers to it), and the next run carries it out on its day, each
  morning straight after the day's moments (`forces/strikeFire.js fireStrikes`, called by
  `forces/run.js`), by the engine's own rules: an army loses the power off its strength through
  `run.lose` (half dug in or in a line, `airWar.js SHELTERED`; worn to nothing it is destroyed or
  made prisoner), one worn below `BREAK_AT` breaks and falls back (`combat.js refugeOf`), and a
  fleet loses the power over its toughness and goes down in the evening when worn to nothing
  (`naval.js fleetEvening`). The run's log tells each (`{ k: "strike", by, ref, armies, fleets }`).
  The story's strikes by aircraft go through the same door (`fly`: flown by the striker's wings,
  `storyBomb`), each in its moment's turn among the day's moments as it always was
  (`strikeFire.js strikeNow`); a place the map has not got is flown nowhere and told nowhere. Each
  order is carried out alone: one that throws fails that order only, never the period's war. No
  chance is drawn: the same forces and orders give the same result on every machine (the host of a
  shared game runs mods and the turn), and with no orders the run does nothing more. A theatre's run
  (`forces/theatres.js restrictInput`) is given every waiting order whole (`waitingStrikes`, not cut
  to its own units as its forces are read) and hits its own countries with it; every theatre leaves
  the same ones waiting, kept once, and each strike is told once in the log with every theatre's
  count together (`strikesToldOnce`). A refusal is the action's (`no-such-kind`, `no-change`,
  `no-country`, `no-target`, and the door's). Nothing of the War Room is touched.
- These are not the game's own strikes (`Game/Map/StrikeLayers.jsx`, what an
  event told of), which a mod cannot make.
- The editor has no map: a map sprite is shown, dragged and run on the world laid flat over the
  stage (`boardMap`), "Stays by" offers **On the map**, and drawings show only in a game.
- Pictures are PNG, JPEG, GIF or WebP by their bytes; sounds MP3, WAV or Ogg by theirs. Never SVG.
- A mod may read the device's achievements (`achievementUnlocked`, `achievementsUnlocked`) and hear
  `achievement unlocked`.

Not done yet: a map sprite sized by the zoom or the altitude; a strike that is one of the game's own
strikes (missiles, aircraft); a country's capital as a place (goToCountry goes to its name on the
map); drawings on the editor's stage; pen drawing, video sensing, text-to-speech and music/instrument blocks;
removing one item from a list variable; the War Room button and the panels' lesser buttons as parts;
a phone's country button (it is the date bar's name there).

## Achievement tiers

A scenario achievement may name another of the same list as `after`: it is closed (its program does
not run, the Achievements screen does not list it) until that one is unlocked, and opens from the
next batch (`achievements/engine.js opened`). The Workshop's editor has "Opens after"; the screen
shows "Tier N". A tier must name an achievement kept in the list, and no chain of tiers may lead back
to itself (`normalizeScenarioAchievements`: `tier-unknown`, `tier-ring`, shown in the editor); a
tier after a refused one is refused too. A tier hears `game start` once, when it opens: open from the
start of a game (the one before it unlocked in an earlier game) it hears that game's own; opened
during the game, the engine hands it one as it opens (marked `started` in its state), so a tier's
script that starts on the game start begins when the tier does.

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
