/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// What a test fight (testFight.js) may be asked, for the page that asks it (TryItPanels.jsx,
// Game/GameUI/DesignerTryIt.jsx): light, so that the page never loads the forces engine for it (that is loaded in the
// worker only).

import { troopTypesOf } from "../runtime/forces/troopTypes.js";
import { LAND_KINDS } from "../runtime/forces/constants.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// The most formations a side, and days, a test fight takes.
export const FIGHT_FORMATIONS_MOST = 60;
export const FIGHT_DAYS_MOST = 365;
// How deep the defenders may be dug in: none, a scrape, field works, a base's works (forces/constants.js works scale).
export const FIGHT_WORKS = Object.freeze([0, 1, 2, 3]);

// The kinds of troops a test fight may put in the field: the scenario's own troop types ({ type: id, name, kind }),
// and an ordinary formation of each kind of the land army ({ kind }).
export const fightTroopsOf = (unitTypes) => [
  ...troopTypesOf(unitTypes).map((type) => ({ type: type.id, name: clean(type.name), kind: type.base })),
  ...LAND_KINDS.map((kind) => ({ kind })),
];
