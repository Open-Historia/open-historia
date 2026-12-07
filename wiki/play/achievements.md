Open Historia keeps track of what you achieve. There are two kinds of achievement:

* **Global achievements** belong to the game itself. There are over a hundred, and every one of
  them works in any scenario: the built-in Modern Day map, a community scenario, or one you made.
  None of them names a country or a place; map goals count shares of the map, so a small hand-drawn
  world is as fair as the whole Earth.
* **Scenario achievements** belong to one scenario. Its author made them in the Workshop, and they
  travel with the scenario wherever it goes, the community hub included.

<p class="beta-note"><b>New on the alpha channel.</b> Achievements arrive on the beta build when it
next updates.</p>

## Seeing your achievements

Open **Achievements** from the rail of the main menu, or while you play from the game menu:
**☰ → Game → Achievements**. The screen has two tabs:

* **Global**: the game's own, filtered by category (first steps, war and conquest, diplomacy,
  standing, projects, espionage, groups, survival, time, territory, scenario variety, challenge and
  secret).
* **This scenario**: the open game's scenario. In the main menu it shows the scenario of your last
  game, as you last saw it.

Each card shows whether it is unlocked and on which day, and a progress bar for the ones that take
longer ("win 10 wars"). The bar at the top says how much of the whole you have done. A **hidden**
achievement shows as **???** until you unlock it.

When you unlock one, a card drops in at the top of the screen. Tap it to open the Achievements
screen.

## How they are earned

Achievements watch the world, not the words. When a time skip lands, a war starts, a treaty is
signed, a region changes hands or a project is finished, the game compares the world before and
after and checks the achievements that care about that change. It does not matter what caused it:
a time skip, your own orders, a peace you negotiated or the war engine.

* Some count **within one game** ("in one game, gain a quarter of the map").
* Some count **across all your games** ("win 10 wars", "play 10 different scenarios").
* Achievements make **no AI requests**. They cost nothing from your key.

Your unlocked achievements are kept with your settings, not inside a save, so updates, deleted
games and new installs of the same profile keep them. Progress inside a game is kept in that game's
save, and undoing a turn puts it back as it was.

## When a game stops earning them

**Cheats.** The first time anything in the [Cheats panel](/wiki/cheats/) changes a game's world
(the GM Console, the Event Editor, a border redrawn by hand, a unit moved or repaired, a reminder,
a turn rolled back from the panel), or the game editor moves your country or the date, that game
stops earning achievements for good. The Achievements screen says so. Everything you unlocked
before stays unlocked.

**Shared games.** A shared (multiplayer) game earns no achievements at all, and the game menu does
not offer them there.

**Mods that change the world.** A game started with a [mod](/wiki/modding/) that changes the world
(any of its programs changes figures, the map, wars, treaties, units or the history, or it adds AI
rules) earns only its scenario's achievements, never the game's own, for good. A mod that only shows
things leaves every achievement as it was.

## Making achievements for your scenario

In the scenario editor, open the **Achievements** tab (under *Rules and AI*). For each achievement
give a **name**, a line saying **what it asks**, an **icon** from the game's set, whether it is
**hidden**, and optionally a **progress target**.

Its rule is built from **blocks**, like Scratch: drag them from the toolbox and snap them
together.

* **Triggers** start a rule: *when a war ends*, *when a region is gained*, *when a treaty is signed*,
  *when time passes*, *when the date reaches…* and more. Each can carry a condition.
* **Conditions and values** read the world by name: how many regions a country holds, whether two
  countries are at war, a treaty in force, a relation, a figure, the year, the difficulty.
* **Waits** let a rule run over many turns: *wait for* another trigger (optionally within a number
  of days), *wait until* a condition, *keep a condition true for* some days or the rule fails.
* **Actions** unlock the achievement, move its progress bar, keep counts and lists, or show a short
  message.

For example: *when a war ends and we won → wait for a peace treaty within 30 days → keep 5 regions
for 365 days → unlock*.

Every rule can also be written as **text**: switch between **Blocks** and **Text** at any time, and
nothing is lost, comments included. **Describe it** writes a rule from your words with one request
to your own AI (two if the first answer needs fixing), and opens it as blocks for you to save or
discard. The same language writes [mods](/wiki/modding/) and scripted events.

Use **Test** to try a rule against your scenario before you share it. A rule that breaks the format
or is too large is refused, with the reason, and never runs; players' games load the rest as usual.

## Tiers

A scenario's achievement can be a **tier** of another: it stays closed until the earlier one is
unlocked, then opens as the next, harder one, marked **Tier 2**, **Tier 3** and so on. In the
Workshop, an achievement's **Opens after** chooses the one before it.
