/*! Open Historia — the player's War Room as seen by their advisor, AGPL-3.0-or-later. */
import { isActiveFeatureEnabled } from "../../runtime/gameFeatures.js";
import { eraSettingOf, warSettingsOf } from "../../runtime/warSettings.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { armsOf } from "../../runtime/unitTypeSets.js";
import { FULL_STRENGTH, MEN_PER_FORMATION } from "../../runtime/forces/constants.js";
import { armySizeOf } from "../../runtime/forces/muster.js";
import { reserveLeft } from "../../runtime/forces/ops.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { fieldableTypes, troopTypesOf } from "../../runtime/forces/troopTypes.js";
import { armiesOf, kindCounts, modeCounts, ordersOf, ownFormations } from "../GameUI/forcesRoomData.js";
import { frontWorldReaders } from "./frontTurn.js";
import { menOfPeople } from "./forcesTurn.js";
import { airOn, forcesOn, naviesOn } from "./frontsGate.js";

// Use the very same readers as forcesTurnCore.settingFrom and the same limits as
// forcesRoom.jsx. These figures don't need the map. In particular, never use a
// cached view from a different game or from a date the player hasn't seen yet.
export const advisorCallupLimits = ({ world, game, player = game?.country, forces = normalizeForces(world?.forces) }) => {
  const era = eraOf(game?.gameDate, eraSettingOf(world));
  if (!nameKey(player)) return { fieldable: 0, men: 0, era, reserve: 0 };
  const readers = frontWorldReaders(world, { groups: isActiveFeatureEnabled("groups") });
  const settings = warSettingsOf(world);
  const fieldable = armySizeOf(readers.strengthOf(player));
  const men = menOfPeople(readers, { military: settings.mechanics.military === true, share: settings.manpowerShare })(player);
  return { fieldable, men, era, reserve: reserveLeft(forces, player, fieldable, { men, era }) };
};

const list = (value) => Array.isArray(value) ? value : [];
const quoted = (name) => JSON.stringify(name);
const active = (order) => order?.state === "standing" || order?.state === "under-way";

// Cards resolve a name against the full roster, including entries past the
// display limit. Flag collisions even when the second occurrence is omitted.
const labelsOf = (rows) => {
  const keyOf = (name) => name.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
  const seen = new Set();
  const duplicates = new Set();
  for (const { name } of rows) {
    if (!name) continue;
    const key = keyOf(name);
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return (name) => !name ? "(unnamed)" : quoted(name) + (duplicates.has(keyOf(name)) ? " (ambiguous)" : "");
};

// Count the whole roster first. Limit only the breakdowns and name lists, keep
// complete names for a card to reference, and always say what has been omitted.
const describe = (rows, entry, budget = 360) => {
  const shown = [];
  let left = budget;
  for (const row of rows) {
    const text = entry(row);
    if (shown.length === 15 || text.length > left) break;
    shown.push(text);
    left -= text.length + 2;
  }
  if (rows.length > shown.length) shown.push(`+${rows.length - shown.length} more`);
  return shown.join(", ") || "none";
};

const counts = (rows, read) => {
  const byKind = new Map();
  for (const row of rows) {
    const kind = read(row);
    byKind.set(kind, (byKind.get(kind) || 0) + 1);
  }
  return describe([...byKind].sort((a, b) => b[1] - a[1]), ([kind, count]) => `${kind} ${count}`);
};

const armLine = (label, rows, types, orderOf) => {
  const orders = rows.map(orderOf).filter(active);
  const mix = counts(rows, (row) => types.has(row.unitType) ? quoted(types.get(row.unitType)) : row.kind);
  return `${label}: ${rows.length} (${mix}). Active assignments: ${orders.length}` +
    (orders.length ? ` (${counts(orders, (order) => order.kind)})` : "") + ".";
};

// An air unit awaiting placement or transfer to the engine is a separate map
// record. A story vessel isn't a fleet. No other country's positions, plans,
// names, or orders belong here, even if a single-player save contains them.
const mapUnits = (world, owner, air, navy) => {
  const own = list(world?.units).filter((unit) => nameKey(unit?.ownerCode) === owner);
  const aircraft = air ? own.filter((unit) => unit.type === "air") : [];
  const vessels = navy ? own.filter((unit) => unit.type === "naval" && unit.storyVessel) : [];
  if (!aircraft.length && !vessels.length) return "";
  const ids = new Set([...aircraft, ...vessels].map((unit) => unit.id));
  const orders = list(world.pendingUnitOrders).filter((entry) => ids.has(entry?.unitId));
  return [
    "Separate map records (exclude from War Room totals):",
    aircraft.length && `air units ${aircraft.length} (${counts(aircraft, (unit) => unit.status)})`,
    vessels.length && `story vessels ${vessels.length}`,
    orders.length && `active map orders ${orders.length} (${counts(orders, (order) => order.kind)})`,
  ].filter(Boolean).join(" ");
};

// Called only for the player's advisor and with that turn's already-visible
// world. The packed rows in a save must go through normalizeForces first.
export const describeAdvisorForces = ({
  world, game, player = game?.country, enabled = forcesOn(world), air = airOn(), navy = naviesOn(),
}) => {
  const owner = nameKey(player);
  if (!owner) return "No player selected. Own force counts unavailable.";
  const map = mapUnits(world, owner, air, navy);
  const forces = enabled ? normalizeForces(world?.forces) : null;
  if (!forces || !forces.formations.length && !forces.fleets.length && !forces.wings.length &&
      !forces.callups.length && !forces.mustered.length) {
    return ["War Room roster unavailable. Do not infer zero forces.", map].filter(Boolean).join("\n");
  }
  const mine = (entry) => nameKey(entry.owner) === owner;
  const land = ownFormations(forces, player);
  const { armies, loose } = armiesOf(forces, player);
  const { standing } = ordersOf(forces, player);
  const covered = standing.reduce((total, entry) => total + entry.count, 0);
  const { era, reserve } = advisorCallupLimits({ world, game, player, forces });
  const strength = land.reduce((total, entry) => total + entry.strength, 0);
  const personnel = Math.round(land.reduce((sum, entry) => sum + entry.strength / FULL_STRENGTH * MEN_PER_FORMATION[era], 0) / 1000) * 1000;
  const free = land.filter((entry) => !entry.army && !entry.order);
  const unordered = land.filter((entry) => !entry.order).length;
  const named = land.filter((entry) => entry.name);
  const unitLabel = labelsOf(named);
  const armyLabel = labelsOf(armies);
  const types = troopTypesOf(world.unitTypes);
  const callable = fieldableTypes(types, player);
  const coming = forces.callups.filter(mine).reduce((total, entry) => total + entry.want - entry.raised, 0);
  const armTypes = new Map(armsOf(world, { era, date: game?.gameDate }).unitTypes.map((type) => [type.id, type.name]));
  const lines = [
    `Own War Room. Land formations: ${land.length}, approx. ${personnel} personnel, mean strength ${land.length ? Math.round(strength / land.length) : 0}%.`,
    `Composition: ${describe(kindCounts(land, types), (entry) => `${entry.kind}${entry.name ? " " + quoted(entry.name) : ""} ${entry.count}`)}.`,
    `Modes: ${describe(modeCounts(land), (entry) => `${entry.mode} ${entry.count}`)}. States: ${counts(land, (entry) => entry.state)}.`,
    `Army groups: ${armies.length}. Without army: ${loose.count}. Without order: ${unordered}. Free (neither): ${free.length} (${counts(free, (entry) => entry.kind)}).`,
    `Active land orders: ${standing.length} covering ${covered} formations` +
      (standing.length ? ` (${counts(standing, (entry) => `${entry.kind}/${entry.state}`)})` : "") + ".",
    `Call-up: ${coming} formations still arriving. Reserve available for additional call-up: ${reserve} formations.`,
    `Eligible custom call-up types: ${describe(callable, (type) => quoted(type.name), 640)}.`,
    navy && armLine("Fleets", forces.fleets.filter(mine), armTypes, (entry) => entry.order),
    air && armLine("Air wings", forces.wings.filter(mine), armTypes, (entry) => entry.mission),
    map,
    armies.length && `Armies (members, strength, main mode, active orders, general): ${describe(armies, (army) =>
      `${armyLabel(army.name)} [${army.count}, ${army.strength}%, ${army.mode}, ${army.orders.length}, ${army.general ? quoted(army.general) : "none"}]`, 1050)}.`,
    named.length && `Named formations: ${describe(named, (unit) =>
      `${unitLabel(unit.name)} [${unit.kind}${unit.army ? ", grouped" : ""}${unit.order ? ", ordered" : ""}]`, 1050)}.`,
  ];
  return lines.filter(Boolean).join("\n");
};
