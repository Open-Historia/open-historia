# The forces engine replaces battlefields

The owner, over 2026-10 and 2026-11, on the war as it was fought on battlefields: "the dynamic border should change as a direct result of the path the troops take", "make sure all troops move independantly and dynamically", "get rid of the old units system that existed in parallel to warfronts" (2026-11-29), and, once it was built apart: "add all the existing stuff to public alpha and commit there from now on" (2026-12-08).

Until then a war was fought on a **battlefield**: a sheet of cells cut out of the map for two sides (`runtime/fronts/`), with a second list of units on the world map beside it (`world.units`), a war at sea of its own (`runtime/naval/engine.js`) and the story marching units by its words (`AI/storyMarch.js`). The four did not agree with each other, and none of them could say who held the half of a region.

## What stands in its place

One engine, `runtime/forces/`, and one record, `world.forces` ([World State](../world-state.md), §2e-quinquies):

- **Every army is formations on the world map.** There are no battlefields and no cells. A formation has a mode (at ease, stationed, defending, attacking, conquering) and may be under an order; only a conquering formation takes ground.
- **Ground is painted where troops walk** and is kept after a peace: a region can be held in parts, told everywhere in whole percentages (`runtime/dividedRegions.js`, the one reader).
- **Fleets and air wings are fought by the same run** (`forces/naval.js`, `forces/air.js`): fleets, shipyards, landings and blockades at sea; wings over the fighting.
- **Countries nobody plays are led by a trained commander** (`forces/planner.js`, `plannerPolicy.js`): the network alone, with no plan tried on a copy of the war at play time.
- **The story directs, the engine carries out**: an event's `forces` lines (`runtime/forceOrders.js`) and its hand-overs of land are made to happen by the run.
- **A time skip is still one request.** The period is fought before the story is asked (the forecast) and again where the story changed it; neither asks the model anything.

## What was removed, and stays removed

- The old list of land units and fleets beside the fronts (a scenario now places its forces as `world.startingForces`, in its author's terms, made the engine's own once by `forces/begin.js`; an old scenario's units are moved into them by the Workshop and the designer). `world.units` holds air wings and a story's ship only (`gameState.js isWorldUnit`); a land unit or a fleet written there is kept apart as `world.formerUnits` for the engine to carry over when the game's forces begin.
- `runtime/naval/engine.js`, `admiral.js` and `fleetOps.js` (the old war at sea), `AI/navalPrompt.js` and `AI/storyMarch.js`. `runtime/naval/blockade.js` and `record.js` remain: the forces run uses their rules and records.
- The play-time search of plans, the discs of commanded water on the map, and the old order language for battlefields in a game the forces engine fights.

`runtime/fronts/` is still in the tree for one reason: **a game already played on battlefields**. `AI/frontsGate.js onOldBattlefields(world)` is true for a world with battlefields and no formations, and such a game goes on being fought on them until its player moves it in the war room (Move its armies: `gameplay.js maybeBeginForces({ move: true })`), which is asked for and never done behind his back. The move carries its battlefields, its land units and its fleets over once (`forces/begin.js`, `forces/oldGround.js`) and lets them go (`AI/forcesApply.js withTurnForces`); it cannot be played on the old engine again. A game not played yet, and one with only the old list of units, is given its forces when it is entered. Nothing new is built on battlefields.

## What the rest of the game must hold to

Anything that counts, lists, raises or removes a country's troops reads and writes `world.forces`, not `world.units`:

- a mod's or a scripted event's raised units are formations (`runtime/language/actions.js addUnits`; in a game still on battlefields they join `formerUnits`, and are carried over with the rest), and an achievement's unit counts take formations and fleets in (`runtime/achievements/worldFacts.js`);
- a group or a polity that ends takes its formations, fleets and call-ups with it (`gameState.js dissolveGroup`, `dissolvePolity`);
- a shared game sends every formation and only a player's own orders (`forces/state.js forcesForViewer`), and keeps `formerUnits` on the host (`multiplayer/host/projection.js`);
- sync and exports carry the world whole, so `world.forces` goes with a save as it is.
