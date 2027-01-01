/*! Open Historia — one shared civilian register per industrial snapshot. AGPL-3.0-or-later. */
import { defenceIndex } from "./defenceBudget.js";
import { labourPool, employment } from "./workforce.js";
import { staffingBasis, staffingFor } from "./factoryEmployment.js";

const rolls = new WeakMap();

// The payroll and the budget use the very same enlistment and loss roll.
// Omit the repricing of military supplies when reading just the headcount.
export function payrollPool(world, country, sheet = world.countryStats?.[country]) {
  if (!sheet) return null;
  let index = rolls.get(world);
  if (!index) {
    index = defenceIndex(world, { shortages: false });
    rolls.set(world, index);
  }
  return labourPool(world, country, sheet, {
    personnel: index.roster.get(index.keyOf(country))?.personnel ?? 0,
    unavailable: index.unavailable(country),
  });
}

// Pass only the inputs needed by the daily worker. A recruitment campaign
// can change the labour supply during a skip without changing tax policy.
export function payroll(world, owner, market) {
  const basis = staffingBasis(world, owner);
  const pool = basis && payrollPool(world, owner);
  if (!pool) return null;
  const { unemployment } = world.countryStats[owner].economy;
  const changes = { ...(market?.shifts && { shifts: market.shifts }),
    ...(market?.placements && { placements: market.placements }) };
  const available = employment(pool, { unemployment }, changes).industry;
  return { basis, available, priority: staffingFor(world, owner), pool, unemployment, changes };
}
