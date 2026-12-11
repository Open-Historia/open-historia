/*! Open Historia — the forces a scenario's author places for its first day © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What a scenario begins with of each country's armed forces, as its author placed them (the Workshop's War workspace,
// Forces tab; the Advanced Scenario Designer's Military page, Order of battle). Kept with the scenario's world as
// `startingForces`, in the author's terms, never the war engine's own record (world.forces): the engine reads it once,
// when a game made from the scenario first finds its forces (runtime/forces/begin.js beginForces), and the game lets
// it go once its forces are written (Game/AI/forcesApply.js withTurnForces).
//
//   startingForces = {
//     formations  [{ id, owner, kind, unitType, name, strength, lng, lat, mode, works, army }]
//     armies      [{ id, owner, name, general }]
//     fleets      [{ id, owner, unitType, name, strength, lng, lat, at, patrol }]
//     wings       [{ id, owner, unitType, name, strength, lng, lat, carrier, grounded }]
//   }
//
//   formation   a land formation where it stands. `kind` infantry, armor, artillery or garrison (the base of its
//               `unitType`, one of the scenario's own land types, where it names one). `mode` what it is doing from
//               the first day: ease (at ease), station (holding a base) or defend (holding its ground). `works` how
//               deep it is dug in, 0 (not at all) to WORKS_MOST (a base); `army` the id of one of its owner's armies
//   army        formations a general commands together: its name and its general's
//   fleet       `at` "sea" (where it was placed) or "port" (in its country's harbour nearest there); `patrol` a fleet
//               at sea patrols where it lies
//   wing        at its country's airfield nearest where it was placed, or aboard a carrier: `carrier` the id of one of
//               its owner's fleets here. `grounded` kept on the ground
//
// EXACTLY AS PLACED (the owner, 2026-12-09): a country with any placed unit of an arm (land, sea, air) begins with
// only what was placed for that arm. Nothing of it is raised for it at home, and no front tops it up.
//
// A row may carry what an old starting unit said of itself and nothing reads (`composition`, `note`: hidden, kept so that
// a scenario round-trips as it was written).
//
// Ids are the author's, kept as written, and only ever compared with each other (an army's formations, a carrier's
// wings): never shown. Owners are names, compared without regard to case or spacing.
//
// Import-free but for the unit types: the Workshop, the designer, the stores and the engine read it alike.

import { findUnitType } from "./unitTypes.js";

export const STARTING_MODES = Object.freeze(["ease", "station", "defend"]);
export const FLEET_PLACES = Object.freeze(["sea", "port"]);
export const STARTING_LAND_KINDS = Object.freeze(["infantry", "armor", "artillery", "garrison"]);
// How deep a formation is dug in: the war engine's own measure (runtime/forces/constants.js BASE_WORKS_MOST: a base;
// FIELD_WORKS_MOST field works).
export const WORKS_MOST = 3;
export const DIG_LEVELS = Object.freeze([0, 1, 2, 3]);
export const STARTING_FORCES_MOST = Object.freeze({ formations: 4000, armies: 600, fleets: 1000, wings: 2000 });
export const STARTING_NAME_MOST = 80;
const ID_MOST = 60;

const list = (value) => (Array.isArray(value) ? value : []);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
export const ownerKey = (value) => clean(value).toLowerCase();

// What nothing reads, kept as written where there is any.
const keptOf = (raw) => {
  const composition = clean(raw?.composition, 240);
  const note = clean(raw?.note, 240);
  return { ...(composition ? { composition } : {}), ...(note ? { note } : {}) };
};

const pointOf = (entry) => {
  const lng = Number(entry?.lng);
  const lat = Number(entry?.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90) return null;
  const wrapped = lng > 180 || lng < -180 ? ((((lng + 180) % 360) + 360) % 360) - 180 : lng;
  return [wrapped, lat];
};
const strengthOf = (value) => {
  const n = Number(value ?? 100);
  if (!Number.isFinite(n)) return 100;
  return Math.max(0, Math.min(100, Math.round(n)));
};

// One list's rows read through `read`, each id once (an id missing or taken is given one of its own), at most `most`.
const rowsOf = (value, read, most, mark) => {
  const out = [];
  const seen = new Set();
  let serial = 0;
  for (const raw of list(value)) {
    if (out.length >= most) break;
    const row = read(raw);
    if (!row) continue;
    let id = clean(raw?.id, ID_MOST);
    while (!id || seen.has(id)) id = `${mark}-${(serial += 1)}`;
    seen.add(id);
    out.push({ id, ...row });
  }
  return out;
};

// The scenario's type a row names, where it is of the arm the row is (`bases`); null where it names none or one of
// another arm, or one the scenario has not got.
const typeOf = (types, ref, bases) => {
  const type = clean(ref) ? findUnitType(list(types), clean(ref)) : null;
  return type && bases.includes(type.base) ? type : null;
};

const formationOf = (types, draft = false) => (raw) => {
  if (!isRecord(raw)) return null;
  const owner = clean(raw.owner);
  const at = pointOf(raw);
  const strength = strengthOf(raw.strength);
  if ((!owner && !draft) || !at || !(strength > 0)) return null;
  const type = typeOf(types, raw.unitType, STARTING_LAND_KINDS);
  const kind = type ? type.base : STARTING_LAND_KINDS.includes(clean(raw.kind).toLowerCase()) ? clean(raw.kind).toLowerCase() : "infantry";
  const mode = STARTING_MODES.includes(clean(raw.mode).toLowerCase()) ? clean(raw.mode).toLowerCase() : "ease";
  const works = Math.max(0, Math.min(WORKS_MOST, Math.round((Number(raw.works) || 0) * 2) / 2));
  return {
    owner,
    kind,
    unitType: type ? type.id : "",
    name: clean(raw.name, STARTING_NAME_MOST),
    strength,
    lng: at[0],
    lat: at[1],
    mode,
    works,
    army: clean(raw.army, ID_MOST),
    ...keptOf(raw),
  };
};

const armyOf = (draft = false) => (raw) => {
  if (!isRecord(raw)) return null;
  const owner = clean(raw.owner);
  if (!owner && !draft) return null;
  return { owner, name: clean(raw.name, STARTING_NAME_MOST), general: clean(raw.general, STARTING_NAME_MOST) };
};

const fleetOf = (types, draft = false) => (raw) => {
  if (!isRecord(raw)) return null;
  const owner = clean(raw.owner);
  const at = pointOf(raw);
  const strength = strengthOf(raw.strength);
  if ((!owner && !draft) || !at || !(strength > 0)) return null;
  const type = typeOf(types, raw.unitType, ["naval"]);
  const place = FLEET_PLACES.includes(clean(raw.at).toLowerCase()) ? clean(raw.at).toLowerCase() : "sea";
  return { owner, unitType: type ? type.id : "", name: clean(raw.name, STARTING_NAME_MOST), strength, lng: at[0], lat: at[1], at: place, patrol: place === "sea" && raw.patrol === true, ...keptOf(raw) };
};

const wingOf = (types, draft = false) => (raw) => {
  if (!isRecord(raw)) return null;
  const owner = clean(raw.owner);
  const at = pointOf(raw);
  const strength = strengthOf(raw.strength);
  if ((!owner && !draft) || !at || !(strength > 0)) return null;
  const type = typeOf(types, raw.unitType, ["air"]);
  return { owner, unitType: type ? type.id : "", name: clean(raw.name, STARTING_NAME_MOST), strength, lng: at[0], lat: at[1], carrier: clean(raw.carrier, ID_MOST), grounded: raw.grounded === true, ...keptOf(raw) };
};

// A scenario's starting forces read through their bounds; null where it places none at all.
//   types   the scenario's unit types (runtime/unitTypes.js normalizeUnitTypes): a row naming one of another arm's, or
//           one it has not got, is of its arm's ordinary kind (as runtime/unitTypes.js withUnitTypesApplied has it of a
//           unit). Where none are given, every type a row names is dropped, so callers that know them pass them
//   keepTypes   true: a type the scenario has not got is kept as named (the Workshop, which may not hold the types)
//   draft       true: a row whose owner is still to be chosen is kept (an editor's, while its author fills it in)
// An army and a carrier are referred to only by rows of their own owner: a reference to anything else is let go.
export const normalizeStartingForces = (value, { types = [], keepTypes = false, draft = false } = {}) => {
  if (!isRecord(value)) return null;
  const known = keepTypes ? null : list(types);
  const keep = (read) => (raw) => {
    const row = read(raw);
    if (row && keepTypes && clean(raw?.unitType) && !row.unitType) row.unitType = clean(raw.unitType, ID_MOST);
    return row;
  };
  const formations = rowsOf(value.formations, keep(formationOf(known ?? [], draft)), STARTING_FORCES_MOST.formations, "f");
  const armies = rowsOf(value.armies, armyOf(draft), STARTING_FORCES_MOST.armies, "a");
  const fleets = rowsOf(value.fleets, keep(fleetOf(known ?? [], draft)), STARTING_FORCES_MOST.fleets, "s");
  const wings = rowsOf(value.wings, keep(wingOf(known ?? [], draft)), STARTING_FORCES_MOST.wings, "w");
  const armyOwner = new Map(armies.map((army) => [army.id, ownerKey(army.owner)]));
  const fleetOwner = new Map(fleets.map((fleet) => [fleet.id, ownerKey(fleet.owner)]));
  for (const formation of formations) if (formation.army && armyOwner.get(formation.army) !== ownerKey(formation.owner)) formation.army = "";
  for (const wing of wings) if (wing.carrier && fleetOwner.get(wing.carrier) !== ownerKey(wing.owner)) wing.carrier = "";
  if (formations.length + armies.length + fleets.length + wings.length === 0) return null;
  return { formations, armies, fleets, wings };
};

export const emptyStartingForces = () => ({ formations: [], armies: [], fleets: [], wings: [] });

// The starting forces as an editor holds them: always the four lists (an empty scenario's empty).
export const startingForcesDraft = (value, options) => normalizeStartingForces(value, options) ?? emptyStartingForces();

// Who placed anything of each arm: { land, sea, air }, Sets of owner keys (ownerKey). Such a country begins with only
// what it placed of that arm (EXACTLY AS PLACED, above).
export const armsPlacedBy = (value) => {
  const all = isRecord(value) ? value : {};
  const owners = (rows) => new Set(list(rows).map((row) => ownerKey(row?.owner)).filter(Boolean));
  return { land: owners(all.formations), sea: owners(all.fleets), air: owners(all.wings) };
};

// The starting forces with a country's name changed in every row (a polity renamed: server/polityRename.js keeps its
// own copy of this, as server/ never imports src/), or its rows let go where `to` is "" (a polity removed).
export const startingForcesRenamed = (value, from, to) => {
  if (!isRecord(value)) return value;
  const key = ownerKey(from);
  const named = clean(to);
  let changed = false;
  const lists = {};
  for (const field of ["formations", "armies", "fleets", "wings"]) {
    lists[field] = [];
    for (const row of list(value[field])) {
      if (ownerKey(row?.owner) !== key) {
        lists[field].push(row);
        continue;
      }
      changed = true;
      if (named) lists[field].push({ ...row, owner: named });
    }
  }
  return changed ? { ...value, ...lists } : value;
};
