/*! Open Historia — a scenario's old list of starting units moved into its starting forces © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A scenario written before its forces were placed as starting forces (runtime/startingForces.js) kept them as units
// of the world's own list (world.units: infantry, armour, artillery and garrisons, ships, air units), and a game made
// from it carries those over once, as the war engine's formations, fleets and wings (runtime/forces/begin.js, through
// gameState.js formerUnits for the land units and ships). Opened in the Workshop or the designer, such a scenario has
// them moved into its starting forces, each kept as it was read and in the order it was listed, so that a game made
// from it begins with the same forces as before (startingForcesMigration.test.js proves it on the engine itself):
//
//   a land unit   a formation of its kind and type, at ease and not dug in, in no army
//   a ship        a fleet at sea where it lay, patrolling where it was patrolling
//   an air unit   a wing, aboard the ship it was put on (`deck`) where that is one of its owner's, else at the airfield
//                 nearest it; kept on the ground where it was grounded
//
// What stays the world's own (a ship the story turns on) is left in its list. A unit's composition and note, read by
// nothing in the war engine, are kept on its row as they were (hidden); its other orders are not.

import { normalizeUnits, withoutTwinsOfPlayerUnits, worldUnitsOf } from "./gameState.js";
import { normalizeUnitTypes, withUnitTypesApplied } from "./unitTypes.js";
import { STARTING_LAND_KINDS, emptyStartingForces, normalizeStartingForces } from "./startingForces.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// Old units as starting forces: { startingForces, units } (`units` those that stay the world's own: its story ships;
// `startingForces` null where none moved). Read as a game reads them (gameState.js normalizeWorldState: each unit
// normalized, its type applied, the land units and ships kept apart in the order the engine carries them over).
//   former      an older list kept apart already (world.formerUnits)
//   unitTypes   the scenario's own unit types
//   keepTypes   true where they are not known (a Workshop document of its own): each unit's type is kept as named
export const startingForcesFromUnits = (units, { former = [], unitTypes = [], keepTypes = false } = {}) => {
  const types = normalizeUnitTypes(unitTypes);
  const read = withoutTwinsOfPlayerUnits(normalizeUnits(units));
  const [kept, carried] = worldUnitsOf(keepTypes ? read : withUnitTypesApplied(read, types), former);
  const out = emptyStartingForces();
  // (What nothing reads of each, as it was written: the list kept apart keeps no note.)
  const said = new Map([...list(former), ...read].map((unit) => [unit?.id, unit]));
  for (const unit of carried) {
    const own = said.get(unit.id) ?? unit;
    const base = { id: unit.id, owner: unit.ownerCode, unitType: clean(unit.unitType), name: clean(unit.name), strength: unit.strength, lng: unit.lng, lat: unit.lat, composition: own.composition, note: own.note };
    if (STARTING_LAND_KINDS.includes(unit.type)) out.formations.push({ ...base, kind: unit.type, mode: "ease", works: 0, army: "" });
    else if (unit.type === "naval") out.fleets.push({ ...base, at: "sea", patrol: clean(unit.posture) === "patrol" });
  }
  const stay = [];
  for (const unit of kept) {
    if (unit.type !== "air" || unit.storyVessel === true) {
      stay.push(unit);
      continue;
    }
    out.wings.push({ id: unit.id, owner: unit.ownerCode, unitType: clean(unit.unitType), name: clean(unit.name), strength: unit.strength, lng: unit.lng, lat: unit.lat, carrier: clean(unit.deck), grounded: clean(unit.mission) === "grounded", composition: unit.composition, note: unit.note });
  }
  return { startingForces: normalizeStartingForces(out, keepTypes ? { keepTypes: true } : { types }), units: stay };
};

// A scenario's world with any old list of starting units moved into its starting forces (appended to those it places
// already), and that list left with only what stays the world's own: { world, moved } (`moved` how many moved; the
// same world where none). For the Workshop and the designer, which edit starting forces only.
//   keepTypes   as startingForcesFromUnits
export const withUnitsMigrated = (world, { keepTypes = false } = {}) => {
  const units = list(world?.units);
  const former = list(world?.formerUnits);
  if (units.length === 0 && former.length === 0) return { world, moved: 0 };
  const { startingForces, units: stay } = startingForcesFromUnits(units, { former, unitTypes: world?.unitTypes, keepTypes });
  if (!startingForces) return { world, moved: 0 };
  const types = normalizeUnitTypes(world?.unitTypes);
  const had = normalizeStartingForces(world?.startingForces, { types, keepTypes: true });
  const joined = had ? Object.fromEntries(Object.keys(startingForces).map((field) => [field, [...had[field], ...startingForces[field]]])) : startingForces;
  const moved = startingForces.formations.length + startingForces.fleets.length + startingForces.wings.length;
  const { formerUnits: _former, ...rest } = world;
  return { world: { ...rest, units: stay, startingForces: normalizeStartingForces(joined, { types, keepTypes: true }) }, moved };
};
