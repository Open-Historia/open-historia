# The war at sea and in the air

The forces engine (`src/runtime/forces/`) fights three arms together: the army (formations), the navy (fleets) and
the air force (wings). This page describes how the sea and air arms work. The land war is described in the engine's
own file headers (`run.js`, `taking.js`, `ground.js`).

## Types, not eras

Nothing about ships or aircraft is read from the game's date. What a scenario has, and what each thing can do, comes
from the scenario's unit types (`world.unitTypes`, normalised by `src/runtime/unitTypes.js`). A type with base
`naval` is a ship type, and a fleet is made of one. A type with base `air` is an aircraft type, and a wing is made of
one. A scenario can have galleys and F-22s together if its designer wants them. A scenario can hold up to 96 types.

| Field | Applies to | Meaning |
| --- | --- | --- |
| `role` | sea, air | A hint for the staff only. Sea roles: `capital`, `escort`, `submarine`, `carrier`, `transport`, `minelayer`. Air roles: `fighter`, `bomber`, `strike`, `patrol`, `transport`, `scout`. |
| `pace` | sea | Kilometres sailed in a day. |
| `range` | sea, air | For air: how far from its base a wing acts in a day. For sea: how far from a harbour its side holds the fleet may go: no course that takes it farther is sailed (going home always is), and its staff sends it nowhere farther. 0 means anywhere. |
| `weapons` | all | Up to 3, one per target kind: `{ hits, power, reach }`. `hits` is one of `ships`, `submarines`, `aircraft`, `troops`, `bases`. `power` is how hard it hits (1 is an ordinary warship's guns). `reach` is in km; an aircraft's weapon acts wherever it flies. |
| `sees` | all | `{ ships, submarines, aircraft }`: the distance in km at which it finds each kind. |
| `seen` | sea, air | `low` means it is found from half as far. `hidden` means only something that sees submarines can find it: a hidden ship or aircraft is fought, and fired on, only by what finds it so (no shore battery fires on a hidden aircraft). |
| `basing` | sea, air | `harbour` (sea default), `airfield` (air default), `deck` (aboard a carrier of its side), or `anywhere` on its own ground: an aircraft type based anywhere needs no airfield, is moved to the very place it is sent on its side's ground, and when its ground is taken goes to its side's nearest. |
| `carries` | sea, air | `{ what: "troops" | "aircraft", count }`. |
| `days` | sea, air | Days to build one. |
| `share` | sea, air | The share of a country's navy or air force raised of this type. |

A land type can carry weapons too. A garrison type with a weapon that hits ships is a coastal battery. One with a
weapon that hits aircraft is flak or a SAM site. One whose ship weapon has a long reach is a shore missile battery.

Merchant shipping is not a type. It is a scenario setting (`warSettings.shipping`: `{ km, lift, feeds }`) that
carries troops where no transport is assigned, and carries supplies into ports.

## Default sets

These are starting points. A new scenario's designer picks one as the scenario is made, or "No navy or air force"
(`NewScenarioArms.jsx`, `unitTypeSets.js withArmsChosen`), and can add another in the Advanced Designer's unit
library ("Start from a set", `DesignerUnitTypes.jsx`), then edits it like any other types: a type of the sea or the
air shows its role, pace, range, basing, build days, weapons, sight and what it carries there (`ScenarioUnitTypes.jsx
UnitTypeArms`; a land type's ground and share: `UnitTypeLand`). Nothing in the game reads a set, or the date, again after its
types are written in (`src/runtime/unitTypeSets.js`). The built-in Modern Day scenario (`server/seed/default`) carries
the missile age's types and shipping.

A ship or an aircraft goes at its own type's pace (`pace` for ships, `range` for aircraft), and troops carried by sea
at the scenario's merchant shipping's (`warSettings.shipping.km`). `unitMotion.js` has no tables by era.

| Set | Sea | Air | Ashore |
| --- | --- | --- | --- |
| Oar and ram | war galley, light galley, transport galley | none | harbour chain and engines |
| Sail and shot | ship of the line, frigate, troop transport | none | coastal battery |
| Steam and steel | battleship, cruisers and destroyers, submarine, troopship, minelayer | fighter, bomber and scout squadrons | coastal battery, anti-aircraft guns |
| Carrier age | carrier, battleship, destroyers, submarine, landing ships, minelayer | fighter wing, carrier air group (deck), heavy bombers, patrol aircraft, transport aircraft | coastal battery, flak |
| Missile age | carrier group, missile cruisers and destroyers, frigates, attack submarine, amphibious ships, minelayer | multirole fighters, carrier air wing (deck), strategic bombers, maritime patrol, airlift, early warning | shore missile battery, SAMs |
| Near future | carrier group, arsenal ship, stealth destroyers, drone submarines, amphibious ships, minelaying drones | stealth fighters, stealth bombers, strike drones, patrol drones, airlift | hypersonic shore battery, long-range air defence |

A new scenario with no sea or air types has no navy and no air force until its designer picks a set. An old save
gets a **carried-over** set written into it once (`carriedOverSet`). It contains the same figures the save was already
fighting with, so the save fights as it did before the change. That is tested battle for battle at commit 34e2f84b1.

## The one rule

A can hurt B when all of these hold:

- A has a weapon that hits B's kind.
- B is within that weapon's reach. For an aircraft, B must also be within range of the wing's base.
- A's side has found B (the sight table).
- The weather lets A act.
- Anything flying in gets past the defender's fighters and anti-aircraft fire first.

Reach is measured with the engine's own distance function (`globe.js kmBetween`). It is never drawn on the map.

## The day

These are the sea and air steps, in their place among the land steps of `run.js`:

1. The story's and players' orders of the day.
2. Ships whose build days are done put to sea (`naval.js launchFleets`). Aircraft whose build days are done are ready at their airfield (`airWar.js launchWings`).
3. **Sight table** (`sight.js seeDay`). Each country at war finds enemy ships and aircraft within its `sees` distances. Finders are its fleets, its wings (from their base, and from where they flew the day before), its shore batteries (out to their gun reach), and its coast (40 km off every harbour it holds, for ships plain to see). A side shares what it finds.
4. **Sea control table** (`naval.js commandSea`, `seaHeld`, `laneHeld`). A side holds the water at a place when the enemy warships whose `sees.ships` covers that place do not outweigh its own there. A lane is held only if every place along it is held. This table decides which coasts are open to supply, and whether a staff sends troops across the sea.
5. **Joint staff** (`jointStaff.js`), for countries nobody plays, every 5 days and on the morning a war changes. It takes one reading of the war (sea share, lanes held, coast exposed, lift against troops waiting, enemy and own landings, air share, sky over the front, bases exposed, air defence, reach compared) and chooses a sea posture (keep, harbour, battle, blockade, cover, bombard) and an air posture (keep, sky, support, bases, shipping, conserve). It then gives each fleet and wing an order, within its THEATRE: no farther than 1500 km from its own harbours, its troops at sea or fighting, and its laden transports, and only by a way at sea no longer than 2.5 times the straight one (plus 500 km), so a navy never roams an ocean where it has no enemy, lane or coast to cover, nor sails round a continent to a coast on another sea. That way is measured from each fleet's own port on the water it is on (its home port, or its country's harbour on that water nearest it), and a fleet with nothing to do patrols there: a navy on two seas is commanded as two, and never sent to the harbour nearest its capital on another sea. A blockade's station is off the blockaded country's harbour nearest the fleet that it reaches that way, on its own water. Orders given by players or by the story stand until they finish.
6. **Air tasking** (`airWar.js airMorning`). A wing that is ready, and whose mission's place is within its range and allowed by the weather, is aloft over that place for the day. Each side's air weight is weighed over the region and the regions next to it. The side holding the sky gives its army close support (`airPunch`, `airGuard`) and slows the enemy's march (`airLegs`).
7. Lines, supply and tasks. Troops ashore that nothing reaches by land are fed over the beach, at half a day's supply, while their side holds the water off it (`naval.js supplyOverBeach`).
8. Movement. Fleets sail, troops march, airlifted troops fly. An airlift takes up only formations within range of a
   transport wing's base, to a place within its range, as many as the wing carries; the wing flies the sortie and is
   worn by it, and troops bound where the weather grounds aircraft wait. Where the scenario's Wars feature switches
   transport by air off, nobody is flown: a player's drop, the story's airlift and a staff's are refused alike (run input
   `airTransport`, the one gate in `air.js airlift`).
9. **Air missions** (`airWar.js airMissions`). Fighters fight fighters, then anti-aircraft fire from ships and shore batteries, then bombs fall on troops, on airfields (their wings lose readiness), on harbours (the ships in them), or on a fleet the side has found. Troops afloat or flying are caught (`air.js interceptCarried`) only by wings aloft against shipping, hunting or holding the sky, or ready and idle at their base (which then fly a sortie), that find them by the sight table's rule, within range, in weather they fly in.
10. **Sea and shore fire** (`fires.js seaFires`). Fleets ordered to bombard shell enemy troops and bases within their gun reach, at a place an enemy holds: a bombardment of a place nobody it is at war with holds (at peace, after its war ended, a third country's) fires nothing, draws nothing, and is over. Enemy shore batteries, and the harbour defences of any country that can field a battery, fire on ships their side has found. Sea battles (`naval.js fightAtSea`) happen only between fleets that have found each other. The side whose weapons reach farther fires first and gets the `STANDOFF` bonus. A side that nobody found takes no losses.
11. Land combat, which feels the air support and the shelling of that day.
11a. **Mines** (`mines.js mineDay`). A minelayer that has reached the place it was sent to lays a field 40 km long
    along the last of its way. An enemy ship whose day's way (the course it sailed that day, leg by leg, measured exactly against the field, however fast it went) passes within 10 km of a field strikes it and loses up to
    12 strength (less for a tough ship); an enemy escort within 30 km sweeps it instead. A field struck or swept to
    nothing is gone. Only its layer sees a field.
12. Landings and airborne drops come ashore. A transport lands on the beach of the landing region nearest it that the
    sea leads to from where it is (never the region's lake shore when it is on the ocean). One whose landing cannot go
    on turns back: it makes for its port on its own water and puts those aboard ashore there, or on its side's
    nearest coast. Troops are never left aboard for good. A landing's bombardment and air cover (orders carrying `landing`) wait
    until the day before its laden transports reach the beach, or its troops fly in (`naval.js landingDue`), and go on
    while they stand ashore.
13. Ground is taken. Airfields and harbours on taken ground change hands with it.
14. **Evening**. Ships worn to nothing sink. A fleet whose harbour was taken moves to its side's nearest harbour, and is lost if it is lying in port with nowhere to go. Wings that flew lose readiness and wings on the ground recover it. A wing whose airfield was taken, or whose carrier sank, moves to its side's nearest airfield, and is lost if there is none. Blockades are tallied.

Every attack that happened (a strike, support or interdiction flown by a country at war, a bombardment, a battery
shot) is kept as a **path**; a patrol or a scout flight only where it met the enemy in the sky. Routine flights, a
wing moving base, an airlift and a fleet sailing draw none, and nothing is drawn at peace:
`{ d, k, o, v, f, t, r, n, p }` (day, kind, owner, victim, from, to, result, count, place name). A run keeps at most
1200 paths. Paths sharing a day, base and target are merged. Trial copies and rehearsals keep no paths.

## What is kept

| `world.forces` key | Meaning |
| --- | --- |
| `fleets` | `{ id, owner, kind (role), unitType, name, lng, lat, strength, port, refit, cargo, order, state }`. Fleet orders: sail, patrol, blockade, attack, escort, transport, port, hunt, `bombard` (shell a place from the water off it), `home` (make the harbour nearest a place its home port). |
| `wings` | `{ id, owner, kind (role), unitType, name, base, deck, strength, ready, mission }`. Missions: `patrol` (hold the sky), `support`, `strike`, `interdict`, `ships`, `hunt`, `scout`, `grounded`. A mission with `once` lasts one day. |
| `navies`, `airs` | The countries that have already been given a peacetime navy or air force. |
| `yards`, `hangars` | Ships and aircraft being built. |
| `drops` | Airborne drops a player ordered, flown on the next run's first morning. |
| `paths` | The last run's fire, used by the map and the replay. A path's `w` lists the countries that found what fired it. |
| `mines` | Minefields `{ id, owner, a, b, strength, since }`, each a stretch of water from `a` to `b`. |
| `sightings` | For each country, the ids of hidden enemy fleets (submarines) its side found in the last run. |

Multiplayer (`state.js forcesForViewer`): another country's fleet orders and cargo, its wing missions and readiness,
and its yards, hangars, drops and minefields are hidden. An enemy submarine is shown only to a side that found it
(`sightings`). A path is shown only to the side that fired it, the side it hit, and a side that found what fired it.

## Harbours

A coast counts as a harbour only where it opens on real water: there must be clear water with sea room within 12 km
offshore, out of the ice. A gap in a hand-drawn map, or a sliver between two regions, is not water. A designer's mark
(`seaMarks`) can override this either way. Lakes and closed seas are real water, and each body of water is its own
sea: a fleet on a lake never leaves it. A navy is based on the water where its country has the most coast and its
biggest ports, not simply the harbour nearest its capital.

Which water joins which is worked out once for each map, from the shoreline itself (`waters.js`), and is the same
whoever asks and in whatever order:

- The shoreline is every free edge of the map's regions that has water beyond it. A border two regions draw with
  different points, or a border drawn twice with a sliver between (another region's land within 1.5 km beyond it), is
  land; so is a shape's seam along the date line. Where a shore runs into the ice, the edge of the ice is the shore.
- A skeleton of places 50 m off the shoreline follows every channel the map draws, however narrow: the Bosporus, and
  the Dardanelles, which lie inside one region (Çanakkale).
- Each island is joined to the first shore due north of it over open water, so every shore of one water is joined and
  no two waters are.
- Harbours and the open sea's own places are joined to the places they have open water to. A WATER is what that net
  joins (`sealanes.js waterOf`). Every way by sea is found on the same net, so a way exists exactly between places on
  one water.
- "Open water" is exact: a course crosses no shore along its whole length, from the very place a fleet lies (no lane
  is let through land, at its ends or anywhere). A leg along the skeleton keeps 50 m off the shore, so it crosses land
  only where the drawing leaves less water than that.

On the Modern Day map this takes about 2 s the first time a fleet's way is asked for, and is kept with the map's atlas.
The Persian Gulf opens on the ocean by Hormuz, the Black Sea by the Bosporus and the Dardanelles, and the Caspian is a
water of its own.

A fleet sent to a place ashore (a coast clicked in the war room) makes for the water nearest it on the water it is on.

Airfields are the towns a country holds unless the designer says otherwise: `warSettings.airfields` adds a field
where there is no town (`{ lng, lat, name }`) or takes a town's away (`{ lng, lat, off: true }`, within 25 km).

In the map editor's war panel, the "Sea and air" tab places and removes harbours and airfields, marks water navigable
or not, and the Forces tab puts a placed wing aboard one of its owner's carriers by name (`world.startingForces` wing
`carrier`: it goes aboard the fleet that carrier becomes, `begin.js fleetsFromUnits`, `airForces.js wingsFromUnits`; an old
scenario's air unit on a ship's `deck` the same way, its ship found among the old list's, `formerUnits`), and puts a placed
fleet in port (its country's harbour nearest where it was put) or at sea, on patrol or not.
Fleets in the list of units start in the harbour nearest them, and wings at the airfield nearest them.

## Map

`src/Game/Map/SeaAirMarks.jsx` and `seaAirFeatures.js` draw:

- Each harbour and airfield in use, as a small square in its holder's colour.
- Fleets in harbour, as one stacked counter on the harbour.
- Wings, as a counter at their airfield or carrier. Wings are never drawn over their target.
- Minefields, to their layer only, as short dashes along the field.
- Every path, as a line from the ship or base to the target, with an arrowhead and a small mark showing the result. A path appears on its own day when the turn is replayed, then fades over 4 days.

No range, radius or orbit is drawn. While a wing's mission is being placed in the war room, the line from its base to
the pointer is accent blue where the wing can reach and grey and dashed where it cannot.

## War room

- **Fleets plate**: Patrol, Seek battle, Hunt convoys, Bombard, Put into port, Change home, Call off, blockade a country, escort, Land troops (with bombardment and air cover keys), and Shipyards.
- **Wings plate**: the missions each wing's weapons allow, Stand down, Call off, Change base, Go aboard a carrier, Airborne (drop the picked formations with a fighter escort), and Factories.

These map to ops in `ops.js`: `fleet`, `landing` (with `at`, `bombard`, `cover`), `build`, `wing`, `rebase`,
`buildwing` and `airborne`.

## Story lines

`runtime/forceOrders.js`. One request per skip; places are given by name, never by id.

- `fleet~Country~n~place~aim~type`. Aims: patrol, blockade, attack, escort, port, build, hunt, `bombard`. The type is given by its scenario name.
- `air~Country~n~place~aim~type`. Aims: patrol, support, strike, interdict, ships, hunt, scout, grounded, `base` (move to the nearest airfield).
- `raise~Country~n~place~type`. A sea type lays down ships and an air type lays down aircraft.
- `land~` and `airlift~` are unchanged.
- An event's strikes by aircraft are flown by the country's nearest wing that can reach the target (`air.js storyBomb`),
  on that day only: the mission (`once`) is done that evening and the wing goes back to its staff.

## Removed

The sea and air era tables are gone: fleet pace, contact range, command range, transport lift, build days, navy mix,
sealift, port feeds, shipping lift, ship names by era, submarines from 1850, air reach, air blast, airlift by year,
and the 1945 flak rule. So are `fleetKindNamed`, which matched composition text and so counted as keyword matching.
Also removed:

- Command discs and `seaResult.command`.
- The orbit rings and their timer.
- The strike-radius circle.
- The air arms (synthetic wings from troop counts).
- `skyDay`, `skiesFrom`, `wearWings` and `airStaff`.
- `admiralty.js`, which is folded into `jointStaff.js`.
- The war-room air strike system (`runtime/fronts/airStrike.js`, `airStrikeOps.js`, the Aircraft plate).

The land era tables are unchanged.
