/*! Open Historia — single-player formation editor. AGPL-3.0-or-later. */
import { BASE_WORKS_MOST, FORMATIONS_MOST, FORMATIONS_PER_OWNER_MOST, FULL_STRENGTH, LAND_KINDS, MEN_PER_FORMATION } from "./constants.js";
import { MODES, formationRecord, formationRow, modeOf, normalizeForces, withFormation } from "./state.js";
import { fieldableTypes, troopTypesOf } from "./troopTypes.js";
import { armsOf } from "../unitTypeSets.js";
import { eraOf } from "../unitMotion.js";
import { eraSettingOf } from "../warSettings.js";

export const CHANGED = "The formation changed. Choose it again.";
export const TURN = "Finish the current turn before editing divisions.";
export const SOLO = "The army editor is available in single player only.";
export const LOCKED = "Only unassigned, idle divisions can be copied or removed.";
export const INVALID = "Check the name, numbers and ranges.";
const fail = message => { throw new Error(message); };
const era = (world, game) => eraOf(game?.gameDate || game?.startDate, eraSettingOf(world));
export const personnel = (world, game, strength) => Math.round(strength * MEN_PER_FORMATION[era(world, game)] / FULL_STRENGTH);

export const armyTypes = (world, game, owner) => {
  const { unitTypes } = armsOf(world, { era: era(world, game), date: game?.gameDate || "" });
  const allowed = world?.allowedUnitTypes;
  const kinds = LAND_KINDS.filter(kind => !allowed?.length || allowed.includes(kind));
  return [
    ...kinds.map(kind => ({ id: kind, kind, unitType: "" })),
    ...fieldableTypes(troopTypesOf(unitTypes), owner).filter(type => kinds.includes(type.base))
      .map(type => ({ id: "type:" + type.id, kind: type.base, unitType: type.id, name: type.name })),
  ];
};

export const armyFields = row => ({
  name: row.name, type: row.unitType ? "type:" + row.unitType : row.kind, mode: modeOf(row),
  strength: String(row.strength), stock: String(row.stock), fatigue: String(Math.round(row.tired * 1000) / 10), works: String(row.works),
});

const numeric = (input, min, max, digits = 2) => {
  const value = typeof input === "number" ? String(input) : typeof input === "string" ? input.trim().replace(",", ".") : "";
  if (!/^\d+(?:\.\d+)?$/u.test(value) || (value.split(".")[1]?.length ?? 0) > digits
      || !(Number(value) >= min && Number(value) <= max)) fail(INVALID);
  return Number(value);
};

const assetsLocked = (forces, row) => Boolean(row.order || row.state !== "ready" || row.beach || row.pocket
  || forces.drops.some(d => d.units.includes(row.id))
  || forces.parts.some(p => p.units?.includes(row.id) || p.when?.units?.includes(row.id))
  || forces.orders.some(o => ["standing", "under-way"].includes(o.state) && o.units.includes(row.id)));

const same = (left, right) => JSON.stringify(formationRow(left)) === JSON.stringify(formationRow(right));

export const reviewArmyChange = (world, game, { before, fields, op = "edit" } = {}) => {
  if (!game?.country || game.humanCountries?.length) fail(SOLO);
  if (world?.activeInteractive) fail(TURN);
  const forces = normalizeForces(world?.forces);
  const current = forces.formations.find(row => row.id === before?.id);
  if (!current || !same(current, before) || !["edit", "copy", "remove"].includes(op)) fail(CHANGED);
  const count = forces.formations.filter(row => row.owner === current.owner).length;
  const bound = assetsLocked(forces, current);
  if (op !== "edit" && (bound || current.army)) fail(LOCKED);
  if (op === "remove") {
    if (count < 2) fail("Keep at least one division to continue editing this country.");
    // Do not rewrite any past movement or referenced formation.
    if (forces.tracks?.t?.[current.id] || forces.orders.some(o => o.units.includes(current.id))
        || (forces.strikes || []).some(strike => strike.units?.includes(current.id))) fail(LOCKED);
    return { op, before: current, after: null, count, nextCount: count - 1 };
  }

  if (op === "copy" && (forces.formations.length >= FORMATIONS_MOST || count >= FORMATIONS_PER_OWNER_MOST
    || !Number.isSafeInteger(forces.next + 1))) fail("The formation limit has been reached.");
  if (!fields || typeof fields.name !== "string" || fields.name.length > 80 || !MODES.includes(fields.mode)) fail(INVALID);
  const changedType = fields.type !== armyFields(current).type;
  if (bound && (changedType || fields.mode !== modeOf(current))) fail("Type and mode are locked while this division is busy.");
  const type = changedType || op === "copy"
    ? armyTypes(world, game, current.owner).find(entry => entry.id === fields.type)
    : current;
  if (!type) fail("This division type is unavailable.");
  // Only accept the editable attributes. The map, ownership, assignment and
  // command history come exclusively from the latest stored formation.
  const after = formationRecord({
    ...current,
    name: fields.name, kind: type.kind, unitType: type.unitType, mode: fields.mode,
    strength: numeric(fields.strength, 0.01, FULL_STRENGTH), stock: numeric(fields.stock, 0, 60),
    tired: numeric(fields.fatigue, 0, 100, 1) / 100, works: numeric(fields.works, 0, BASE_WORKS_MOST),
  });
  if (!after) fail(INVALID);
  if (op === "edit" && same(current, after)) fail("No changes yet.");
  return { op, before: current, after, count, nextCount: op === "copy" ? count + 1 : count };
};

// Re-run every check inside the marked world write. This is a direct scenario
// edit, so no regular call-up, demobilization credit or orders are generated.
export const applyArmyChange = (world, game, request, confirmed = false) => {
  const { op, before, after, count } = reviewArmyChange(world, game, request);
  if (op !== "edit" && (confirmed !== true || count !== request.expectedCount)) fail(CHANGED);
  const forces = normalizeForces(world.forces);
  if (op === "copy") {
    const [next, added] = withFormation(forces, after);
    if (!added || forces.formations.some(row => row.id === added.id)) fail(CHANGED);
    return { ...world, forces: next };
  }
  const formations = op === "remove" ? forces.formations.filter(row => row.id !== before.id)
    : forces.formations.map(row => row.id === before.id ? after : row);
  return { ...world, forces: normalizeForces({ ...forces, formations }) };
};
