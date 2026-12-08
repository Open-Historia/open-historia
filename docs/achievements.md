# Achievements

Two kinds of achievement, one system:

- **Global achievements**, the game's own: over a hundred, in `src/runtime/achievements/globalAchievements.js`, for every scenario.
- **Scenario achievements**, made by a scenario's author with blocks in the Workshop's **Achievements** tab and kept in the scenario's world (`world.achievements`).

Both are the same thing: an id, a title, a description, a category, an icon, a hidden flag, an optional progress bar, and a **program** in one JSON format that the engine reads. The block editor writes that format; the game's own achievements are written in it by hand (`build.js`). Whatever the blocks can say, the game's own can say, and the other way round.

Achievements make **no AI request**, never change the world, and are deterministic: the same world and the same changes always do the same thing.

Since 2026-12-03 the program format is the **achievement kind of one shared language** that
scripted events and mods speak too ([modding.md](modding.md)): its tables are in
`src/runtime/language/vocabulary.js`, its checker in `language/check.js` (`validateProgram` is
`checkProgram(raw, { kind: "achievement" })`, and an old program checks to exactly what it did, so
saved progress and waiting scripts carry on). Every achievement can be edited as blocks **or as
text** (`language/text.js`; the Workshop uses `Editor/language/ProgramEditor.jsx`), and written from
the author's words with **Describe it** (`language/aiBuilder.js`: one request, at most one repair).
A comment is a `note` statement (a grey block); a script's comment rides on its hat.

A game using a **mod that changes the world** earns only its scenario's achievements: the mod's mark
goes through the cheat mark's door (`cheatMark.js markAchievementsVoid("mod", { mod })`) into
`world.globalAchievementsVoid` and the achievements file's `globalVoid`, and `session.js` runs the
scenario's achievements alone from then on.

## Files

| File | What it is |
|---|---|
| `src/runtime/achievements/programFormat.js` | The program format: `VALUE_OPS`, `STATEMENT_OPS`, `LIMITS`, `validateProgram`, `programHash`. |
| `src/runtime/achievements/triggers.js` | Every trigger and the typed fields it carries. |
| `src/runtime/achievements/worldFacts.js` | `buildFacts` (a reading of the world) and `diffFacts` (two readings compared): **the one place triggers come from**. |
| `src/runtime/achievements/reads.js` | The answers to a program's questions about the world (`regionCount`, `atWar`, …). |
| `src/runtime/achievements/interpreter.js` | Values, threads, waits; the step budget. |
| `src/runtime/achievements/engine.js` | Indexes programs by trigger, runs a batch, keeps per-game state and profile progress. |
| `src/runtime/achievements/session.js` | One game's achievements from reading to reading: eligibility, `game_start`, checkpoints and undo. Pure. |
| `src/runtime/achievements/runtime.js` | The page's side: subscribes to the runtime store, reads and writes the files, raises the toast. |
| `src/runtime/achievements/definitions.js` | An achievement's shape, categories, icons, `normalizeScenarioAchievements`, the keys. |
| `src/runtime/achievements/globalAchievements.js` | The game's own achievements. |
| `src/runtime/achievements/eligibility.js`, `cheatMark.js` | Which games earn achievements, and the one door every cheat goes through. |
| `src/runtime/achievements/profileStore.js`, `server/achievementProfile.js` | The player's profile in the page, and its shape and merge (shared by the server and the web store). |
| `src/runtime/achievements/build.js` | Makers of program nodes, for the game's own achievements and the tests. |
| `src/Game/GameUI/achievements/` | The Achievements screen, the panel over a game, the unlock toast, the icon set. |
| `src/Editor/achievements/` | The block editor: Blockly block definitions, theme, the Blockly JSON ↔ program converter. |
| `src/Game/GameUI/ScenarioAchievementsPanel.jsx` | The Workshop's Achievements tab. |

## The program format

```
program   { format: "oh-achievement-program", version: 1,
            variables: [{ name, scope: "game" | "profile", type: "number" | "text" | "bool" | "set", initial }],
            scripts:   [{ when: { trigger, date?, filter? }, do: [statement] }] }
statement { op, ...arguments }     STATEMENT_OPS
value     { op, ...arguments }     VALUE_OPS
```

Every node is an object whose `op` is one of a closed table. Nothing is ever `eval`ed or turned into a function. `validateProgram` checks a program against the tables and the budget before anything runs, and returns it normalised (unknown keys dropped) or not at all:

- types: a slot that wants a yes/no takes only a yes/no value; a field must be one the script's triggers give; variables must be declared, with set operations only on sets;
- the budget (`LIMITS`): 16 scripts, 600 nodes, 24 levels deep, 24 variables, texts of 200 characters, `repeat` counted at most 1,000 times, 5,000 steps per run of a script, sets of 500 members, waits of at most 100,000 days.

**Values.** Literals (`num`, `text`, `bool`); the game (`player`, `date`, `year`, `daysPlayed`, `yearsPlayed`, `round`, `difficulty`, `scenarioName`, `sharedGame`); the trigger's details (`field`); variables and progress (`var`, `progress`, `setHas`, `setSize`); arithmetic (`+ - * /`, `min`, `max`, `abs`, `roundOff`); comparison (`= != < <= > >=`); logic (`and`, `or`, `not`); lists (`contains`, `length`, `item`); dates (`dateAfter`); and the world (`regionCount`, `regionShare`, `regionTotal`, `regionRank`, `largestCountry`, `regionOwner`, `ownsRegion`, `polityExists`, `polityCount`, `stat`, `relation`, `relationStatus`, `relationCount`, `treatyInForce`, `treatyCount`, `puppetCount`, `overlordOf`, `atWar`, `warCount`, `everAtWar`, `warsWon`, `warsLost`, `unitCount`, `structureCount`, `spyCount`, `projectCount`, `groupExists`, `isGroup`, `groupCount`, `groupRegions`, `achievementsUnlocked`, `achievementUnlocked`).

`=` compares numbers as numbers and anything else as a **name**, case, accents and spacing aside (`server/nameKey.js sameName`). Every text a program can compare is a structured name or a closed word: a country or region as the map spells it, a treaty type, a war's result. No value reads meaning out of prose, and there is no block that could (the owner's rule: no keywording anywhere).

**Statements.** `unlock`; `setProgress`, `addProgress`; `setVar`, `changeVar`, `addToSet`, `clearSet`; `toast` (a scenario author's short message); `if` (`then`, `else`); `repeat` (`do`); and the waits:

| Wait | Carries on when | Otherwise |
|---|---|---|
| `waitFor` trigger (+ filter, + `within` days) | that trigger fires and its filter holds | the days run out: its `timeout` statements run and the script ends |
| `waitUntil` cond | the condition is true at a reading | |
| `waitHeld` cond, days | the condition has been true at every reading for that many days | a false reading starts the count again |
| `waitDays` days | that many game days have passed | |
| `hold` cond, days | the condition stayed true at every reading for that many days | it was false once: its `broken` statements run and the script ends |
| `stop` | | the script ends |

A script that starts is a **thread**: a stack of statement lists and positions (plus a repeat's count), what it waits for, and the details of the trigger that moved it last. A thread is plain JSON and is kept in the game's save, so "win a war, then sign a peace within 30 days, then hold 5 regions for a year" survives closing the game between the steps. One script runs at most once at a time: a trigger that fires while its thread waits starts nothing. A program changed since its threads were saved (its `programHash` differs) starts afresh and keeps its progress; it, and a program the save has never run (one an update added), hears `game_start` (with `fresh: false`) the next time the game is opened, so a script that starts on it waits again. The programs the save already ran do not hear it again.

## Triggers, and where they come from

There is no hook in any writer of the world. After each write, the page reads the game's documents through the one store every screen reads them from (`runtimeStore.js`), and `worldFacts.js` compares the reading with the last one, ledger by ledger. Whatever wrote the change (a time skip, the war engine, the projects clock, the player's own orders), the same change is the same trigger.

| Trigger | Fields | Read from |
|---|---|---|
| `game_start` | fresh, scenario, fromCommunity | the first time a game is watched, and for a program new to the game or changed since, the next time it is (session.js) |
| `turn` | days, fromDate, toDate, round | `game.gameDate`, `game.round` |
| `date_reached` (its own `date`) | fromDate, toDate | a turn crossing the date (engine.js) |
| `event_applied` | importance, tags, notable, involvesPlayer, warRelated | new ids in `events` |
| `war_started`, `war_joined`, `war_ceasefire` | war, sides, enemies, allies, playerRole, involvesPlayer | `world.wars` |
| `war_ended` | result (won, lost, draw, none), winners, losers, dissolved, days, … | `world.wars`, once `outcome` is recorded (`warEndings.js`) |
| `region_changed`, `region_gained`, `region_lost` | region, from, to | each region's owner: the catalog and `regionOwnershipOverrides` |
| `polity_founded`, `polity_dissolved` | country, reason (dissolved, landless), by | owners, `polityOverrides[].status` |
| `puppet_changed` | overlord, puppet, kind, change | `world.puppets` |
| `treaty_signed`, `treaty_ended` | type, parties, others, guarantor, how, broken, withGroup | `world.agreements` |
| `treaty_offer_answered`, `peace_offer_answered` | from, to, type, answer | `world.treatyOffers`, `world.peaceOffers` |
| `relation_changed` | other, a, b, fromScore, toScore, fromStatus, toStatus | `world.relations` |
| `project_started`, `project_completed`, `project_failed` | owner, isPlayer, cancelled | `world.projects` |
| `structure_built`, `structure_lost` | owner, family | `world.markers` |
| `unit_created`, `unit_destroyed` | owner, unitType, enemyOfPlayer | `world.units` |
| `spy_changed` | owner, target, change | `world.spies` |
| `stat_changed` | country, stat, before, after, delta | the stat sheets, and the game's own figures: reputation, intelligence, war weariness, war resources |
| `player_country_changed` | from, to | `game.country` |
| `group_formed`, `group_ended` | group, foughtPlayer | `world.groups` |
| `message_sent` | to, group | the player's messages in `chat` |
| `achievement_unlocked` | achievement, global | an unlock in the same batch (engine.js) |

`diffFacts` emits at most 500 triggers of each kind per comparison (1,500 of `region_changed`, `region_gained`, `region_lost` and `stat_changed`: `TRIGGER_CAPS`), so a flood of one kind never pushes out another, in a fixed order (time, map, countries, wars, treaties, relations, puppets, projects, structures, forces, spies, figures, groups, events, messages), so a thread waiting for a treaty can hear the treaty signed in the same turn its war ended.

## The engine

`createAchievementEngine` keeps a map from each trigger to the scripts that start on it, and a map of the threads waiting for each trigger, so a trigger costs only the programs listening for it; nothing scans every program on every tick. A batch fires each trigger at the threads waiting for it and then at the scripts it starts; after the batch, every other waiting thread (`waitUntil`, `waitHeld`, `waitDays`, `hold`, a `waitFor` deadline) is looked at once. An unlocked achievement leaves the index. A thread past its step budget is stopped and reported (`overBudget`); nothing else is affected.

## Storage

| What | Where | Why there |
|---|---|---|
| A scenario's achievements | `world.achievements` `{ format: "oh-scenario-achievements", version: 1, list }` | The world travels with the scenario: bundles, the hub, a new game (`TEMPLATE_WORLD_OVERRIDE_KEYS`). Read strictly by `normalizeScenarioAchievements`: a bad or over-budget achievement is left out with its reason, the rest run, and a scenario made before achievements has none. |
| A game's progress | `storage/achievements.json` (`JSON_URLS.achievements`, a runtime-only asset in both stores) `{ version, owner, programs: { key: { hash, vars, progress, threads, done, shares? } }, startedAt, checkpoints, void? }` | Its own file, written only through the canonical write queue (`mutateAchievementsState`), so no turn writer can overwrite it from an older copy. Kept out of the restore points; it carries the last 12 rounds' states itself (`checkpoints`), and a turn undone puts back the one for the round the world returned to: at `oh:rolled-back`, or at the first reading whose clock went back, whichever comes first (that reading is never run as a turn). `shares` is this game's part of the progress and variables kept across games, so it goes back with the rest; `owner` is the game's id (a copied save brings no shares). It goes with a game's export. |
| The player's achievements | desktop: `server/data/achievements.json` (`GET/PUT /api/achievements`); web and Android: IndexedDB `achievements-profile` (`src/runtime/web/settingsStore.js`) | Beside the settings, so updates never touch it. A write is merged, never put in place: unlocks stay (the earliest is kept), numbers and progress keep the higher value, sets keep every member (`mergeAchievementProfiles`). What each game adds to a counter or variable kept across games is its own share (`shares: { [game]: { rev, progress, vars } }`), written whole by that game; the newer share of a game is kept, so an undone turn takes back what it added, and two games in two tabs add up. A counter is the old value plus every game's share (`profileProgress`, `profileVariable`). The save-move to https and the Android app's id move carry it. |

Keys: `global:<id>` for the game's own, `scenario:<scenario id>:<id>` for a scenario's. Progress has a scope: `game` (in the game's file) or `profile` (counted across games). Variables have the same two scopes.

## Two rulings

The owner, 2026-12-01:

1. **Multiplayer has no achievements at all.** A shared game never loads or runs an achievement program: the game shell does not start the runtime while `sharedGameRole()` or `inSharedGame()` says so, the session refuses a save that is or was a shared game (`isSharedGameSave`: other people's countries in `game.humanCountries`, or `world.seatBoards` / `world.seatsHeld`), and the in-game entry and the toast are not shown. The main menu's Achievements page still shows the profile.
2. **Cheats mean no achievements.** The first change made to a game's world outside the simulation marks the game for good (`eligibility.js`): it evaluates nothing and unlocks nothing from then on, and the in-game screen says so. What it unlocked before stays unlocked. Every way to make such a change goes through one door, `cheatMark.js markAchievementsVoid`:
   - the Cheats panel takes **every** writer it uses (`writeWorldState`, `mutateWorldState`, `writeEventsState`, `writeGameData`, `writeJson`, `applyGameMasterPreview`) from `markingWriters`, so every tool, the GM Console, the Event Editor, the reminders and the panel's turn roll-back mark the game when their write lands, and a tool added later does too;
   - the Force Manager's hand edits (`updateUnitAdmin`, which `placeUnitAdmin` calls);
   - the game editor, when it moves the player's country or the date;
   - a save changed by the cheats before achievements existed, read from its own records (`gmChanges`, `gmAudit`, `simulationReminders`).

   The mark is written to the world and to the game's achievements file (which no restore point holds). The AI debug console only reads; it changes nothing.

`eligibility.test.js` pins the door: it fails if the Cheats panel imports any writer it does not route through `markingWriters`.

## The block editor

Blockly (Apache-2.0), installed as a dependency at an exact version and bundled; nothing is loaded from a CDN. The editor is a lazy chunk (`src/Editor/achievements/AchievementBlockEditor.jsx`), loaded with the Workshop's Achievements tab. Blockly's own JSON is never stored: the editor loads the program as blocks and saves the blocks back as the program (`astBlocks.js`), and only blocks under a trigger count.

- One block per value op and statement op, and a hat block per trigger with an optional **only if** condition. A picker argument (a country, a region, a stat, a unit type, a treaty type, a status…) is a value input holding a shadow menu filled from the scenario's own data, so any value block can take its place. Menus show names, never ids; a saved value the menu no longer offers is kept and shown.
- Styled grey, the accent `#2bc1f3`, category colours with no purple and no gradients; it works with touch (drag, pinch, zoom controls).
- Block words are interface text: each is a `{{slot}}` template in the extractor's catalog, translated through the packs, then mapped onto Blockly's `%1 %2`. The Blockly area is `data-no-translate` so the page's translator never edits its SVG.

The Workshop tab (`ScenarioAchievementsPanel.jsx`) lists the scenario's achievements (add, edit, duplicate, delete; name, description, icon, hidden, progress), shows the editor for the one selected, lists problems in plain words, and has a **Test** helper that runs the program from a fresh state against the scenario's world for a trigger the author fills in. A scenario's own text is shown as written (`data-no-translate`).

## Adding a global achievement

1. Add it to `GLOBAL_ACHIEVEMENTS` with `build.js`: a new, never reused `id`, a `title` and `description` (they are interface text: the i18n extractor reads them, so translate them into the packs), a category from `ACHIEVEMENT_CATEGORIES`, an icon from `ACHIEVEMENT_ICONS`.
2. Use only what works in any scenario: shares and ranks of the map rather than region counts, the game's own figures rather than a scenario's stat sheet, no country, region or scenario names.
3. Add its campaign to `globalAchievements.test.js`: the test fails for an achievement with no simulation that unlocks it.
4. If the language cannot say it, extend it: a value op in `VALUE_OPS` and `reads.js`, a block for it in the editor, and its tests.

## Tests

| Test | Pins |
|---|---|
| `programFormat.test.js` | what the format accepts and every way it refuses a program |
| `definitions.test.js` | an achievement's shape; a scenario's record, old and new, read strictly |
| `worldFacts.test.js` | every trigger diffFacts makes, with its fields |
| `engine.test.js` | every trigger starting its script, sequences, every wait, timers, variables and sets, progress, bounded loops and the step budget, determinism, state round trips, every read |
| `globalAchievements.test.js` | every global achievement parses, validates, names nothing of a scenario, and unlocks in a campaign of its own |
| `session.test.js` | game_start once, a waiting script across sessions, old saves and scenarios, scenario achievements, undo, both rulings |
| `eligibility.test.js` | both rulings, and the one door every cheat goes through |
| `server/achievementProfile.test.js` | the profile's shape and merge |
| `src/Editor/achievements/*.test.js` | the block editor: every op round-trips program → blocks → program, and through a headless Blockly |
