/*! Open Historia — forces: a scenario's own troop types, as formations of the engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "make there still be custom troop types, and make it so they have customizable area of land they can take" (the
// owner, 2026-11-29).
//
// A scenario names unit types of its own (runtime/unitTypes.js, world.unitTypes). Those whose base is a kind of the
// land army (constants.js LAND_KINDS) are troop types: a formation can be of one (state.js `unitType`, kept by the
// type's id), and is then of the type's base kind, with the type's figures:
//
//   attack, toughness, speed   against an ordinary formation of its kind, as a unit of the type has them
//                              everywhere (combat.js attackOf and defenceOf, march.js)
//   ground                     how broad a strip of ground it takes as it goes forward, against an ordinary
//                              formation's (taking.js: its brush); 0 takes none
//
// A formation of no type of the scenario's has ORDINARY's: exactly 1 each, so a world with no types fights as it
// always did, to the last bit.
//
// Where a formation is raised of a type: a call-up that names one (run.js callUp, ops.js `callup`, the story's raise:
// storyOrders.js), and a country's army as a whole wherever the scenario gives the type a share of its fielders'
// armies (muster.js makeupOf). Whoever may not field a type (unitTypes.js mayFieldUnitType) raises none of it.
//
// Pure, and runs in bare node.

import { findUnitType, isLandUnitType, mayFieldUnitType, normalizeUnitTypes, unitTypeFigure, unitTypeGround, SPEED_MOST } from "../unitTypes.js";

const list = (value) => (Array.isArray(value) ? value : []);

// What a formation of no type of the scenario's is, against an ordinary one of its kind.
export const ORDINARY_TROOP = Object.freeze({ attack: 1, toughness: 1, speed: 1, ground: 1 });

// The scenario's troop types: its unit types of a land kind, as a world keeps them.
export const troopTypesOf = (unitTypes) => normalizeUnitTypes(unitTypes).filter(isLandUnitType);

// One of the troop types by what a formation, an order or a person names it by (its id, or its name as anyone writes
// it); null for none of them.
export const troopTypeOf = (types, ref) => (ref ? findUnitType(types, ref) : null);

// A type's figures, read through their bounds.
export const troopFigures = (type) => (type
  ? { attack: unitTypeFigure(type.attack), toughness: unitTypeFigure(type.toughness), speed: unitTypeFigure(type.speed, SPEED_MOST), ground: unitTypeGround(type.ground) }
  : ORDINARY_TROOP);

// The troop types a country may field.
export const fieldableTypes = (types, owner) => list(types).filter((type) => mayFieldUnitType(type, owner));

// Those of them its armies are partly raised as, without being named (each with a share of them): its own mix.
export const mixTypesOf = (types, owner) => fieldableTypes(types, owner).filter((type) => Number(type.share) > 0);

// A type's name, for what a player or the model reads; "" for a formation of none (it is then called by its kind).
export const troopTypeName = (types, ref) => troopTypeOf(types, ref)?.name ?? "";
