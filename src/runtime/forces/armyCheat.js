/*! Open Historia — single-player division and army editor. AGPL-3.0-or-later. */
import { receiveDrafts } from "./reinforcement.js";
import { inheritOrders } from "./armyCommand.js";
import { atWarWith } from "./ops.js";
import { BASE_WORKS_MOST, FORMATIONS_MOST, FORMATIONS_PER_OWNER_MOST, FULL_STRENGTH, LAND_KINDS, MEN_PER_FORMATION } from "./constants.js";
import { MODES, formationRecord, formationRow, modeOf, normalizeForces, withArmy, withFormation } from "./state.js";
import { fieldableTypes, troopTypesOf } from "./troopTypes.js";
import { armsOf } from "../unitTypeSets.js";
import { eraOf } from "../unitMotion.js";
import { eraSettingOf } from "../warSettings.js";

export const CHANGED = "The formation changed. Choose it again.";
export const TURN = "Finish the current turn before editing divisions.";
export const SOLO = "The army editor is available in single player only.";
export const LOCKED = "Only unassigned, idle divisions can be copied or removed.";
export const INVALID = "Check the name, numbers and ranges.";
export const ARMY_CHANGED = "The army roster changed. Reset to load the latest assignments.";
export const ARMY_TURN = "Finish the current turn before editing armies.";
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

// Bulk edits name just the fields the player filled in. Use the same
// validation as a single-division edit, even for an army on the move.
const conditionKeys = ["strength", "stock", "fatigue", "works"];
function divisionCondition(fields, partial = false) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields) ||
      (partial && Object.keys(fields).some(key => !conditionKeys.includes(key)))) fail(INVALID);
  const patch = {};
  for (const key of conditionKeys) {
    if (partial && (!Object.hasOwn(fields, key) || fields[key] === "")) continue;
    if (key === "strength") patch.strength = numeric(fields[key], 0.01, FULL_STRENGTH);
    if (key === "stock") {
      patch.stock = numeric(fields[key], 0, 60);
      if (patch.stock > 0) patch.dry = 0;
    }
    if (key === "fatigue") patch.tired = Math.round(numeric(fields[key], 0, 100, 1) * 10) / 1000;
    if (key === "works") patch.works = numeric(fields[key], 0, BASE_WORKS_MOST);
  }
  return patch;
}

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
    ...divisionCondition(fields),
  });
  if (!after) fail(INVALID);
  if (op === "edit" && same(current, after)) fail("No changes yet.");
  return { op, before: current, after, count, nextCount: op === "copy" ? count + 1 : count };
};

// Re-run every check inside the marked world write. This is a direct scenario
// edit. A copy can join a standing army order, without a new call-up or credit.
export const applyArmyChange = (world, game, request, confirmed = false) => {
  const { op, before, after, count } = reviewArmyChange(world, game, request);
  if (op !== "edit" && (confirmed !== true || count !== request.expectedCount)) fail(CHANGED);
  const forces = normalizeForces(world.forces);
  if (op === "copy") {
    const [next, added] = withFormation(forces, after, { date: game.gameDate, atWar: atWarWith(world.wars, after.owner) });
    if (!added || forces.formations.some(row => row.id === added.id)) fail(CHANGED);
    return { ...world, forces: next };
  }
  const formations = op === "remove" ? forces.formations.filter(row => row.id !== before.id)
    : forces.formations.map(row => row.id === before.id ? after : row);
  return { ...world, forces: normalizeForces({ ...forces, formations }) };
};

// Roster edits and explicitly chosen condition values use the latest
// formations. Movement, orders and untouched fields may change in between.
const rosterKey = (forces, owner) => JSON.stringify([
  forces.armies.filter(a => a.owner === owner).map(a => [a.id, a.name, a.general, !!a.reinforce]),
  forces.formations.filter(f => f.owner === owner).map(f => [f.id, f.army]),
]);

export function armyRosterDraft(forces, owner, army = "") {
  const current = forces.armies.find(a => a.owner === owner && a.id === army);
  if (army && !current) fail(ARMY_CHANGED);
  return {
    owner, army, before: rosterKey(forces, owner),
    name: current?.name || "", general: current?.general || "", reinforce: !!current?.reinforce,
    units: army ? forces.formations.filter(f => f.owner === owner && f.army === army).map(f => f.id) : [],
  };
}

const armyText = value => {
  if (typeof value !== "string" || value.length > 80) fail(INVALID);
  return value.trim().replace(/\s+/gu, " ");
};

export function reviewArmyRoster(world, game, request = {}) {
  if (!game?.country || game.humanCountries?.length) fail(SOLO);
  if (world?.activeInteractive) fail(ARMY_TURN);
  const forces = normalizeForces(world?.forces);
  const { owner, army, units, before, disband = false } = request;
  const current = forces.armies.find(a => a.id === army && a.owner === owner);
  if (!owner || typeof owner !== "string" || typeof army !== "string" || typeof disband !== "boolean"
    || ((army || disband) && !current) || before !== rosterKey(forces, owner)) fail(ARMY_CHANGED);
  const ownIds = new Set(forces.armies.filter(a => a.owner === owner).map(a => a.id));
  // Do not repair a damaged cross-country reference by silently commandeering
  // another country's troops or removing their army.
  if (forces.formations.some(f => f.army && ownIds.has(f.army) !== (f.owner === owner))) fail(ARMY_CHANGED);
  const members = forces.formations.filter(f => f.owner === owner);
  if (!members.length || !Array.isArray(units)) fail(ARMY_CHANGED);
  const picked = new Set(disband ? [] : units);
  const selected = members.filter(f => picked.has(f.id));
  if (!disband && (picked.size !== units.length || selected.length !== picked.size)) fail(ARMY_CHANGED);
  if (!disband && !picked.size) fail(army ? "Select at least one division or disband the army."
    : "Select at least one division to create an army.");
  const name = disband ? current.name : armyText(request.name);
  const general = disband ? current.general : armyText(request.general);
  const reinforce = disband ? false : request.reinforce;
  if (typeof reinforce !== "boolean") fail(INVALID);
  const joining = selected.filter(f => !army || f.army !== army).length;
  const leaving = army ? members.filter(f => f.army === army && !picked.has(f.id)).length : 0;
  const patch = disband || request.condition === undefined ? {} : divisionCondition(request.condition, true);
  const keys = Object.keys(patch);
  const adjusted = new Set(selected.filter(row => keys.some(k => row[k] !== patch[k])).map(f => f.id));
  if (current && !joining && !leaving && !adjusted.size && name === current.name && general === current.general
    && reinforce === !!current.reinforce) fail("No changes yet.");

  // The same army IDs and formation rows are used by the War Room. An
  // existing army command follows a transfer without disturbing personal orders.
  const context = { date: game.gameDate, atWar: atWarWith(world.wars, owner) };
  let edited = forces;
  let target = army;
  if (!army) {
    if (!Number.isSafeInteger(forces.next + 1)) fail("The army limit has been reached.");
    const [next, created] = withArmy(forces, { owner, name, general, units }, context);
    if (!created) fail("The army limit has been reached.");
    edited = next;
    target = created.id;
  }
  const formations = edited.formations.map(f => {
    if (f.owner !== owner) return f;
    if (picked.has(f.id)) {
      if (adjusted.has(f.id)) return { ...f, army: target, ...patch };
      return f.army === target ? f : { ...f, army: target };
    }
    return army && f.army === army ? { ...f, army: "" } : f;
  });
  const occupied = new Set(formations.map(f => f.army));
  const closing = forces.armies.filter(a => a.owner === owner && !occupied.has(a.id));
  const previous = reinforce && forces.armies.find(a => a.owner === owner && a.id !== target && a.reinforce);
  const armies = edited.armies.filter(a => occupied.has(a.id)).map(a => {
    if (a.id === target) return { ...a, name, general, reinforce };
    return a.id === previous?.id ? { ...a, reinforce: false } : a;
  });
  const result = { ...edited, armies, formations };
  if (army && joining) inheritOrders(forces, result, picked, context);
  const updated = reinforce && !current?.reinforce
    ? receiveDrafts(result, armies.find(a => a.id === target), context) : result;
  const extra = updated === result ? 0 : updated.formations.filter((f, index) =>
    f.army === target && formations[index].army !== target).length;
  return { target: disband ? "" : target, joining: joining + extra, leaving, adjusted: adjusted.size, closing, previous, forces: updated };
}

export function applyArmyRoster(world, game, request, confirmed = false) {
  const update = reviewArmyRoster(world, game, request);
  if (update.closing.length && confirmed !== true) fail(ARMY_CHANGED);
  return { ...world, forces: normalizeForces(update.forces) };
}
