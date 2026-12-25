/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// The forces a scenario's author places for its first day (runtime/startingForces.js), as the Workshop's document
// holds and edits them (the War workspace's Forces tab: StartingForcesPanel.jsx, StartingForcePopup.jsx):
//
//   doc.startingForces   { formations, armies, fleets, wings }, always the four lists
//
// Each placed row is drawn on the map with the Unit tool's layer (OlMap.jsx `units`), as a unit of its arm's kind:
// a formation of its own kind, a fleet "naval", a wing "air". Placing, moving and deleting are steps on the map's undo
// stack; the rows' fields are edited as they are typed, like a city's.
//
// Every edit keeps the references whole: a formation's army and a wing's carrier are always one of its own owner's,
// and go when that army or fleet goes, or the row changes hands.
//
// Pure, and runs in bare node.

import { STARTING_LAND_KINDS, emptyStartingForces, normalizeStartingForces, ownerKey } from "../runtime/startingForces.js";
import { withUnitsMigrated } from "../runtime/startingForcesMigration.js";

export const STARTING_ARMS = Object.freeze([
  { id: "formation", list: "formations", label: "Formation" },
  { id: "fleet", list: "fleets", label: "Fleet" },
  { id: "wing", list: "wings", label: "Wing" },
]);
const LISTS = Object.freeze({ formation: "formations", fleet: "fleets", wing: "wings" });
const PLACED_LISTS = Object.freeze(["formations", "fleets", "wings"]);

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

export const listOfArm = (arm) => LISTS[arm] ?? "formations";
export const armOfList = (name) => STARTING_ARMS.find((entry) => entry.list === name)?.id ?? "formation";

// The document's starting forces, always the four lists, as they were written (a type the Workshop does not know kept,
// and a row whose owner is still to be chosen).
export const startingForcesOf = (doc) => normalizeStartingForces(doc?.startingForces, { keepTypes: true, draft: true }) ?? emptyStartingForces();

// The document's starting forces as they stand, the four lists always there: what the editor edits, field by field
// as it is typed (read through their bounds only as the document is opened and as the game is handed them).
export const startingForcesLists = (value) => ({
  formations: list(value?.formations),
  armies: list(value?.armies),
  fleets: list(value?.fleets),
  wings: list(value?.wings),
});

// The starting forces with every placed row moved (`move`: rows => rows, as projectionConvert.js moveUnits moves them).
export const withPlacesMoved = (forces, move) => {
  const lists = startingForcesLists(forces);
  return { ...lists, formations: move(lists.formations), fleets: move(lists.fleets), wings: move(lists.wings) };
};

// What a scenario's world places, as the Workshop opens it: its starting forces, with any old list of starting units
// moved into them (runtime/startingForcesMigration.js), and the units that stay the world's own. { startingForces, units }
export const startingForcesForWorkshop = ({ units = [], startingForces = null, formerUnits = [], unitTypes = null } = {}) => {
  const known = Array.isArray(unitTypes);
  const { world } = withUnitsMigrated({ units, startingForces, formerUnits, ...(known ? { unitTypes } : {}) }, { keepTypes: !known });
  return { startingForces: normalizeStartingForces(world.startingForces, { keepTypes: true, draft: true }) ?? emptyStartingForces(), units: list(world.units) };
};

// The placed rows as the map draws them: [{ id, name, type, ownerCode, lng, lat, strength, unitType, list }].
export const startingForcesOnMap = (forces) => {
  const out = [];
  for (const row of list(forces?.formations)) out.push({ id: row.id, name: row.name, type: STARTING_LAND_KINDS.includes(row.kind) ? row.kind : "infantry", ownerCode: row.owner, lng: row.lng, lat: row.lat, strength: row.strength, unitType: row.unitType, list: "formations" });
  for (const row of list(forces?.fleets)) out.push({ id: row.id, name: row.name, type: "naval", ownerCode: row.owner, lng: row.lng, lat: row.lat, strength: row.strength, unitType: row.unitType, list: "fleets" });
  for (const row of list(forces?.wings)) out.push({ id: row.id, name: row.name, type: "air", ownerCode: row.owner, lng: row.lng, lat: row.lat, strength: row.strength, unitType: row.unitType, list: "wings" });
  return out;
};

// Which list a placed row is in, and the row: { list, row }, or null.
export const findPlaced = (forces, id) => {
  for (const name of PLACED_LISTS) {
    const row = list(forces?.[name]).find((entry) => entry.id === id);
    if (row) return { list: name, row };
  }
  return null;
};

// An id no row of the starting forces has.
export const freshPlacedId = (forces, stem, newId = null) => {
  const taken = new Set([...PLACED_LISTS, "armies"].flatMap((name) => list(forces?.[name]).map((row) => row.id)));
  if (typeof newId === "function") {
    let id = newId(stem);
    while (taken.has(id)) id = newId(stem);
    return id;
  }
  let serial = taken.size + 1;
  while (taken.has(`${stem}-${serial}`)) serial += 1;
  return `${stem}-${serial}`;
};

// A new row of an arm, placed at a point, of the owner of the region under it.
export const newPlacedRow = (arm, { id, lng, lat, owner = "" }) => {
  const base = { id, owner: clean(owner), name: "", strength: 100, lng, lat, unitType: "" };
  if (arm === "fleet") return { ...base, at: "sea", patrol: false };
  if (arm === "wing") return { ...base, carrier: "", grounded: false };
  return { ...base, kind: "infantry", mode: "ease", works: 0, army: "" };
};

// The starting forces with a placed row added.
export const withPlacedRow = (forces, arm, row) => ({ ...forces, [listOfArm(arm)]: [...list(forces?.[listOfArm(arm)]), row] });

// The starting forces with a placed row's fields changed, its references kept whole: a row that changes hands leaves
// its army and its carrier; a carrier or army of another owner is never taken; a formation's kind that its type is not
// leaves the type.
export const withPlacedPatch = (forces, id, patch) => {
  const found = findPlaced(forces, id);
  if (!found) return forces;
  const next = { ...found.row, ...patch };
  if (Object.hasOwn(patch, "owner") && ownerKey(patch.owner) !== ownerKey(found.row.owner)) {
    if (found.list === "formations") next.army = "";
    if (found.list === "wings") next.carrier = "";
  }
  if (found.list === "formations" && next.army && !list(forces.armies).some((army) => army.id === next.army && ownerKey(army.owner) === ownerKey(next.owner))) next.army = "";
  if (found.list === "wings" && next.carrier && !list(forces.fleets).some((fleet) => fleet.id === next.carrier && ownerKey(fleet.owner) === ownerKey(next.owner))) next.carrier = "";
  if (found.list === "fleets" && next.at === "port") next.patrol = false;
  let out = { ...forces, [found.list]: forces[found.list].map((row) => (row.id === id ? next : row)) };
  // (A fleet that changes hands takes no other owner's wings with it.)
  if (found.list === "fleets" && Object.hasOwn(patch, "owner") && ownerKey(patch.owner) !== ownerKey(found.row.owner)) {
    out = { ...out, wings: out.wings.map((wing) => (wing.carrier === id ? { ...wing, carrier: "" } : wing)) };
  }
  return out;
};

// The starting forces without a placed row (or an army: `armies`), and without anything referring to it.
export const withoutPlaced = (forces, id) => {
  const next = { ...forces };
  for (const name of [...PLACED_LISTS, "armies"]) next[name] = list(forces?.[name]).filter((row) => row.id !== id);
  next.formations = next.formations.map((row) => (row.army === id ? { ...row, army: "" } : row));
  next.wings = next.wings.map((row) => (row.carrier === id ? { ...row, carrier: "" } : row));
  return next;
};

// The starting forces with an army made, of a country's: [forces, army].
export const withNewArmy = (forces, { id, owner, name = "", general = "" }) => {
  const army = { id, owner: clean(owner), name: clean(name), general: clean(general) };
  return [{ ...forces, armies: [...list(forces?.armies), army] }, army];
};

// The starting forces with an army's name or general changed.
export const withArmyPatch = (forces, id, patch) => ({
  ...forces,
  armies: list(forces?.armies).map((army) => (army.id === id ? { ...army, ...(Object.hasOwn(patch, "name") ? { name: patch.name } : {}), ...(Object.hasOwn(patch, "general") ? { general: patch.general } : {}) } : army)),
});

// Each country's count of what it places: [{ owner, formations, fleets, wings, armies }], the most first.
export const placedByCountry = (forces) => {
  const rows = new Map();
  const of = (owner) => {
    const key = ownerKey(owner);
    if (!rows.has(key)) rows.set(key, { owner: clean(owner), formations: 0, fleets: 0, wings: 0, armies: 0 });
    return rows.get(key);
  };
  for (const name of [...PLACED_LISTS, "armies"]) for (const row of list(forces?.[name])) if (ownerKey(row.owner)) of(row.owner)[name] += 1;
  const size = (row) => row.formations + row.fleets + row.wings;
  return [...rows.values()].sort((one, other) => size(other) - size(one) || (ownerKey(one.owner) < ownerKey(other.owner) ? -1 : 1));
};

// An undo step for one edit of the starting forces made by `edit` (forces => forces): the edit made at once, undone by
// putting back the forces it was made over, redone by making it again over what then stands. null where it changed
// nothing.
export const startingForcesStep = (current, setForces, edit) => {
  const before = current;
  const after = edit(current);
  if (after === before) return null;
  setForces(after);
  return { undo: () => setForces(before), redo: () => setForces(after) };
};
