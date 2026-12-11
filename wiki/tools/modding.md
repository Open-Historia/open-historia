Mods add rules, figures, panels and events to every game you start with them turned on. They are
written in the game's own small language, as **blocks** or as **text**: never as code, so a mod
can never run anything on your device. The same language writes scenario
[achievements](/wiki/achievements/) and scripted events.

<p class="beta-note"><b>New on the alpha channel.</b> Mods arrive on the beta build when it next
updates.</p>

## The Modding tab

Open **Modding** from the rail of the main menu. It lists every mod on this device. Each card shows
the mod's icon, name, version, author and description, and a switch to turn it **on** or **off**.
The arrows put mods in order: mods run in that order. A badge says whether the mod **changes the
world** or only shows and counts (see below).

**New mod** opens the mod editor on a fresh mod; **Import a mod file** installs a `.ohmod.json`
file someone sent you. **Find mods in the Community tab** opens the **Mods** of the
[Community tab](/wiki/community-hub/), where mods other players shared are installed and updated.

## Sprites, buttons and menus of its own

A mod can put **sprites** on the game's own screen: pictures with their own scripts, played
frame by frame. In the mod editor, **Sprites** is laid out as a sprite project: on the left are the chosen sprite's
**Code**, **Costumes** and **Sounds**. On the right is the stage: the game's screen scaled down, with
the game's own buttons where the game puts them. Under it are the chosen sprite's name, x, y, show,
size and direction, and every sprite as a tile. **Add a sprite**, give it costumes (your own PNG,
JPEG, GIF or WebP pictures, or quick shapes) and sounds (MP3, WAV or Ogg), drag it to where it
starts, and write its scripts in blocks or text. The **flag** runs the sprites right on the stage.

A button is a sprite: "when this sprite is clicked" can show another sprite, which is how a menu or a
mini-game appears. A sprite only takes the mouse where its picture is solid: through its
see-through parts you click, drag, scroll and point at the game underneath as if it were not there.
When a sprite asks a question, the box says which mod is asking, and it never takes your keyboard:
click into it to answer. Sprites move, glide, turn, bounce, change costume, copy themselves, say things,
play sounds, ask a question, and check keys, the mouse, what they touch and a timer. A sprite can
read the game, but changes nothing itself: **tell the game** sends the mod a message, and the mod's
programs may change the world from it.

**Everything of the game is a sprite too.** Every button, window, list and text box of the main screen
and of Diplomacy, Actions, Projects, Government Finances, the Treasury, Rostra, the Advisor (its
questions, public statements and autopilot menu too), the time skip, events, the country panel with
its statistics, politics and charts, Campaign Lore, Cheats and the game
menu is a tile in the same list as your own sprites: pick the screen or menu from the list above the
tiles, or find one by name. Move it, size it, turn it, hide it or change its scripts like any sprite.
To change its look, open **Costumes** and **Replace the picture**: its first costume, "original", is
the look the game gave it, and the costume you leave chosen is the one it starts in. Its script
starts as "when this sprite is clicked, it does its normal job", so anything you leave alone works as
it always has. Any script can make a button do its normal job by itself, without the player clicking
it, once a frame at most. (The War Room is not included. The game menu and the Exit Game button can be read and
attached to, but never changed.)

In the editor, the game's buttons and menus are drawn exactly as your game shows them. The game notes
how each one looks while you play, so a menu you have opened in a game appears in the editor as it
really is; until then the editor shows the game's usual look for it.

**Themes.** The game's own buttons and menus follow your theme as always. Your sprites can too:
"the theme's accent colour" (also background, surface and text) gives the colour of the theme that is
on, "set the colour of this sprite to …" tints the sprite with it, and "when the theme changes" runs
when the player picks another theme.

**Attach a sprite to a panel.** "attach this sprite to …" makes a sprite follow another sprite or one
of the game's own menus: it moves with it, hides when it is closed, and never shows outside its
edges. That is how a mod adds its own tab and page to a menu such as the country panel: place the
sprites where you want them while the menu is open, attach them, and they stay there. "attach … and
scroll with it" also moves the sprite when the menu's list is scrolled, and "detach" lets it go.
"when a sprite appears" and "when a sprite goes away" run when a sprite is shown or hidden, or when
one of the game's menus opens or closes. For a menu of the game, name it in the block itself (pick
it from the list) so the game knows to watch it.

**Mods can talk to each other.** "tell the other mods …" sends a short text to every other mod in
the game, and "when another mod sends a message" hears it, with the sending mod's name. A message
changes nothing by itself, so it does not affect achievements.

**Sprites on the map.** A sprite can stand on the map instead of the screen. In the sprite's
**Stays by** list choose **On the map** and give it a latitude, a longitude and an altitude in
kilometres, or use the blocks in **On the map**: "put … on the map at latitude … longitude …", "put
… on the map at" a country or a region, "set the altitude of … to … km", "change the longitude of …
by …". It then moves with the map as you pan, zoom and turn it, on the flat map and on the globe. On
the globe it hides when it goes behind the Earth, and its altitude lifts it off the ground. The
height is drawn eased towards a ceiling of about 1,600 km: a low orbit is drawn at about its true
height, every higher one a little higher than the one below it, none above that ceiling, so every
orbit stays in view; scripts still read the true altitude. So a satellite is three blocks: put it on the map, set its altitude to 20000, and forever change its
longitude by 2. On the flat map altitude shows nothing. "take … off the map" makes it a sprite of
the screen again. The editor has no map, so there the world is laid flat over the stage.

**Clicks and the camera.** "when the map is clicked" runs with the latitude and longitude of the
click and the names of the country and region there (empty over the sea); the game still answers
the click as usual. "fly the map to …" moves your view there and the script waits until it
arrives; "look at …" jumps there at once. The map stays yours: a mod moves it at most twice a
second, never while you are moving it, nor for 4 seconds after you last touched it, and never in
the middle of a move the game makes itself (such as a search's "go to").

**Drawing on the map.** "draw the line …" and "draw the circle …" put a line or a circle on the map
under a name; draw it again under the same name to change it. "paint the region …" and "paint …"
(a country) tint land in a colour. Colours are written like `#2BC1F3`. "rub out the drawing …"
takes one away by its name (a painted region or country by its own name), and "rub out every
drawing" takes them all. Drawings are only a picture: painting a region never changes who owns it,
so it does not affect achievements.

**Strikes.** "fly a strike from … to … in … seconds" sends a bright dot with a trail across the
map and leaves a ring where it lands; the script waits until it lands. What the strike does is up
to your mod: the usual way is "tell the game …" right after it, and in the mod's own program "when
this mod's sprites send a message" with actions such as "units within … km of latitude …
longitude … lose … strength" (found under **Actions**: air wings there lose it at once, and a wing
left with no strength is destroyed; the armies and fleets there are struck when time next passes),
"strike the … of … for … strength, by …, in … days" (the armies, the fleets or both of a unit, a
region or a country; write "unit: …", "region: …" or "country: …" when a name is more than one of
them; the country striking, if you name one, never hits its own), a change of a figure, or an
event. A strike on armies and fleets follows the war's own rules: an army dug in loses half, one
worn down breaks and falls back, and a fleet worn to nothing sinks. At most 24 strikes wait at once.
Those actions change the world, so they count for achievements like any other.

**Copy and paste.** Select a block and press Ctrl+C (Cmd+C on a Mac) to copy it with everything
inside and under it, Ctrl+X to cut, and Ctrl+V to paste. The same is in the right-click menu (Copy
and Cut on a block, Paste on the empty space), and the **Copy** and **Paste** buttons above the
blocks do it on a phone. You can paste into another script, another sprite, another program or
another mod, even after closing the game. Blocks that a kind of program cannot use (a sprite's
blocks in an achievement) are not pasted, and the editor says so.

**Make a block**: in any program of an event, a mod or a sprite, the **My blocks** menu has a "define
the block" hat. Give the block a name and inputs, put steps under it, and use "run my block" wherever
you need them. **Save to my blocks** keeps it on this device for your other programs.

Mods can also react to achievements: "when an achievement is unlocked", and "the achievement … is
unlocked".

## Mods in scenarios

A scenario can come with mods of its own. In the Workshop, a scenario's **Mods** tab (in **Rules and
AI**, beside **Achievements**) lists them: **Add a mod** makes one, **Import a mod file** adds one,
and **Edit** opens it in the mod editor. Save the scenario to keep them.

They travel with the scenario wherever it goes, the community hub included, and run in every game
started from it, before the mods you turned on yourself. The new game's last step lists them, marked
as the scenario's. If one of them changes the world, games of that scenario earn only its own
achievements, and both the Mods tab and the new game say so.

## Starting a game with mods

When you start a new game, the last step (the difficulty) lists the mods that will apply: the
scenario's own first, then the ones turned on now, in their order. The game keeps that list in its save. Turning a mod off later does not
change games already made; they keep their own.

When you open a game and one of its mods is missing on this device, or is not the copy the game was
made with, the game says so and carries on: without the missing one, and with the copy installed now.

## What a mod can do

* **Its own figures**: a number for every country, such as *Faith* or *Prestige*, with a starting
  value and bounds. They show in the [country panel](/wiki/statistics/) under the mod's name.
* **AI rules**: sentences added to the AI's instructions in every game using the mod, as rules of
  that game. At most 8 rules and 2,000 letters a mod; all the mods of one game together add at most
  4,000.
* **Panels**: a **Mods** button in the game opens them. A panel shows words, the player's figures of
  the mod, counts its programs keep, and **buttons** that run the mod.
* **Programs**: what the mod does. A program starts on a **trigger** (time passing, a war starting, a
  treaty signed, a region changing hands, a button pressed, a date…), reads the world, waits, rolls
  chances, asks the player questions, shows messages, and can change the world: figures, regions,
  wars, treaties, relations and units, an event written into the history, a line the AI is told.
* **Government finances**: a program can read your government's books as the Government Finances
  page shows them: the cash in the Treasury, revenue and ordinary spending per 30 days, a line of the
  budget by its name, what you owe on loans, how many loans and their interest, and what is left
  unpaid. Money is in millions of 2026 US dollars. Only your own country's books can be read, as only
  yours are shown to you, and none in a shared game; a sprite reads them only once the newest time
  skip's events have all been shown. "when a loan is taken" runs for a loan from the market, a loan
  from the historical record and a loan that finances projects, and says which kind it is. "when a
  public statement is made" runs once the statement is final, when the next time skip takes it in:
  until then you can still withdraw it, and a withdrawn statement is never heard or counted. A
  program can count the public statements a country has made.
* **Statistics**: the figures of a scenario's own statistics sheet are in the figure menu by their
  names.

Everything a program does to the world goes through the same rules the game uses for its own
changes. The AI is told what happened and writes what follows; it never decides whether it happens.
A program that would run forever is stopped at its budget, and a mod that cannot be read is refused
with its reasons and never runs: a mod can never break a turn.

## Mods and achievements

A mod that **changes the world** (any program that changes figures, the map, wars, treaties, units
or the history, or any AI rule) means a game using it earns **only its scenario's achievements**,
never the game's own, for good. The Modding tab and the new-game step say so before you start. A
mod that only shows things (messages, notices, questions, panels, its own figures and counts) leaves
every achievement as it was.

## Writing a program

Every program can be edited as **Blocks** or as **Text**, and you can switch at any time. Nothing is
lost either way: comments you write in the text are kept as notes in the blocks.

The text view is a small scripting language:

```
// Faith rises in peace and falls in war.
when turn (time) {
  if atWar(player) {
    changeModStat(player, "Faith", -2)
  } else {
    changeModStat(player, "Faith", 1)
  }
}

when panel button (press) if press.button == "Pray" {
  changeModStat(player, "Faith", 5)
}
```

It colours what you write, offers the scenario's countries, regions and events by name as you type,
and marks a mistake where it is, in plain words. Text with a mistake keeps the blocks closed until
it is fixed.

**Test** runs the mod against one of your scenarios: fire a trigger, press its buttons, answer its
questions and move time on, and see what it did and why anything was refused. Nothing in the
scenario changes.

## Describe it

**Describe it** writes a program from your words: "every country has a Faith figure that rises in
peace". It sends **one request** to your own AI connection, or two if the first answer needs fixing,
and shows which connection and model will answer before anything is sent. The result opens as
blocks for you to check: **Save** it or discard it. Nothing is kept on its own. **Change it with
words** sends your current program with the change you ask for, and gives the whole program back.

## Sharing mods

* **Save as a file** saves the mod as a `.ohmod.json` file to send anyone.
* **Publish to the community** saves the file and opens the hub's form, with the mod's details
  filled in: drag the file in and post. The hub checks the file before anyone can install it.

## Mods in shared games

In a shared game the **host's** mods run, on the host's device, for the whole
game. Every player sees the list of mods in the lobby before taking a seat. Nothing of a mod's
programs, and no key, is ever sent to other players. A question a mod asks is answered with its
first answer there.
