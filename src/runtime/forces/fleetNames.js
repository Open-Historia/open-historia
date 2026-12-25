/*! Open Historia — forces: what fleets are called © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A fleet is called by its own name, else by the name its scenario gives its type of ship (runtime/unitTypes.js):
// "War galley", "Carrier group", whatever the designer wrote. Nothing is called by its age, for nothing is read off a
// date; and no word a story or a player writes is matched against a list of ship words: a type is found by its whole
// name among the scenario's types (unitTypes.js findUnitType), or it is none.
//
// Pure; it imports nothing.

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// What a fleet of no type the scenario has is called, by its role (the staff's hint: fleets.js).
const ROLE_NAMES = Object.freeze({ capital: "capital ships", escort: "escorts", submarine: "submarines", carrier: "carriers", transport: "transports", minelayer: "minelayers" });
export const seaRoleName = (role) => ROLE_NAMES[role] ?? "ships";

// What a fleet's ships are called: its type's name, as the scenario wrote it; else its role's.
//   types   the scenario's unit types (an old save's carried-over set among them: runtime/unitTypeSets.js armsOf)
export const fleetTypeName = (types, fleet) => {
  const id = clean(fleet?.unitType);
  const type = id ? (Array.isArray(types) ? types : []).find((entry) => entry?.id === id) : null;
  return clean(type?.name) || seaRoleName(fleet?.kind);
};
