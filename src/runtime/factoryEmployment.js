/*! Open Historia — industrial employment in Modern Day. AGPL-3.0-or-later. */
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { openingService } from "../../server/modernDayServiceData.js";
import { openingWorkforce } from "../../server/modernDayWorkforceData.js";
import { manufacturingShare, plantKinds } from "./factoryAtlas.js";
import { openingName, priorEconomies } from "./modernDayNames.js";

export const normalStaffing = Object.freeze({ civil: 5, military: 5, docks: 5 });
export const validStaffing = value => Boolean(value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === plantKinds.length && plantKinds.every(k =>
    Object.hasOwn(value, k) && Number.isInteger(value[k]) && value[k] >= 1 && value[k] <= 10));
export const sameStaffing = (a, b) => plantKinds.every(k => a[k] === b[k]);
export function staffingFor(world, owner) {
  const values = world?.modernDayFinance?.staffing?.[owner];
  return validStaffing(values) ? values : normalStaffing;
}
export function previewStaffing(world, owner, values) {
  if (!validStaffing(values)) return null;
  if (sameStaffing(staffingFor(world, owner), values)) return world;
  const staffing = { ...world.modernDayFinance?.staffing };
  if (sameStaffing(values, normalStaffing)) delete staffing[owner];
  else staffing[owner] = { ...values };
  return { ...world, modernDayFinance: { ...world.modernDayFinance, version: 1, staffing } };
}

// The opening counters represent industrial districts of very different
// sizes. Use their value at opening prices, including only the operating
// share in divided regions. Neither inflation nor a GDP edit creates jobs.
// Ten percent of the original industry payroll can cover new shifts while
// still working elsewhere in industry. This is a scenario assumption.
const reference = new Map();
function original(home) {
  if (reference.has(home)) return reference.get(home);
  const population = openingWorkforce[home];
  const base = openingFigures[home]?.native;
  const weight = manufacturingShare(home);
  if (!weight || !population || !base) return null;
  // GDP at the start of 2016 already includes each country's regular
  // forces. Only further deployments take staff off the opening lines.
  const seeking = Math.round(population.people * (base.unemployment ?? 5) / 100);
  const civilian = Math.max(0, population.people - seeking - openingService[home]);
  const jobs = Math.round(civilian * population.industry / 100000 * .90);
  const value = Math.round(base.gdp * weight.value);
  if (!(jobs > 0) || !(value > 0)) return null;
  const result = Object.freeze({ jobs, value });
  reference.set(home, result);
  return result;
}

export function staffingBasis(world, country) {
  let basis = original(openingName(world, country));
  if (!basis) return null;
  for (const home of priorEconomies(world, country)) {
    const member = original(home);
    if (!member) return null;
    basis = { jobs: basis.jobs + member.jobs, value: basis.value + member.value };
  }
  return basis;
}

// A finite count of people for the register and a continuous ratio for
// national output. A one-person rounding must never make GDP fall when
// the last shift on a new plant is paid for.
export function positions(basis, product) {
  if (!basis || !(product > 0) || !Number.isFinite(product)) return 0;
  return Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, Math.round(product * (basis.jobs / basis.value))));
}

export function staffedValue(basis, available, product) {
  if (!basis || !Number.isSafeInteger(available) || !(product > 0)) return product;
  return Math.min(product, Math.max(0, available) * (basis.value / basis.jobs));
}

// Hiring and layoffs take time. Accrue a target in thousandths of a
// percentage point of the labour force. Only the next review may hire
// from the unemployment roll. The rest of the openings need transfers.
export function employmentTarget(basis, product, pool) {
  if (!basis || !pool?.available || !Number.isFinite(product)) return 0;
  const gap = positions(basis, product) - basis.jobs;
  const share = Math.min(6, basis.jobs * 50 / pool.available);
  const target = 55 * gap / pool.available;
  return Math.round(1000 * Math.max(-share, Math.min(share, target)));
}

// A fully staffed branch returns spare applicants to the other branches.
// Round by largest remainder with stable ties. No workers can be paid by
// two employers, including when there is only one applicant.
function apportion(count, weights) {
  const total = weights.reduce((sum, n) => sum + n, 0);
  if (!total || !count) return [0, 0, 0];
  const quotas = weights.map(weight => count * (weight / total));
  const result = quotas.map(Math.floor);
  const order = [0, 1, 2].filter(i => weights[i] > 0).sort((a, b) =>
    (quotas[b] - result[b]) - (quotas[a] - result[a]));
  const remainder = count - result.reduce((sum, n) => sum + n, 0);
  for (let i = 0; i < remainder; i++) result[order[i % order.length]]++;
  return result;
}

export function factoryStaffing(labour, product, capacity) {
  if (!labour?.basis || !Number.isSafeInteger(labour.available) || labour.available < 0) return null;
  const { basis, available } = labour;
  const priority = validStaffing(labour.priority) ? labour.priority : normalStaffing;
  const weights = plantKinds.map(k => capacity[k] > 0 ? capacity[k] : 0);
  const required = weights.some(Boolean) ? positions(basis, product) : 0;
  const jobs = apportion(required, weights);
  const filled = Math.min(available, required);
  const hired = filled === required ? jobs : [0, 0, 0];
  let left = filled === required ? 0 : filled;
  while (left > 0) {
    const shares = plantKinds.map((k, i) => (jobs[i] - hired[i]) * priority[k]);
    const offered = apportion(left, shares);
    for (const [i, share] of offered.entries()) {
      const accepted = Math.min(share, jobs[i] - hired[i]);
      left -= accepted;
      hired[i] += accepted;
    }
  }
  const lines = {};
  plantKinds.forEach((key, i) => {
    lines[key] = { required: jobs[i], filled: hired[i], priority: priority[key],
      ratio: jobs[i] ? hired[i] / jobs[i] : !weights[i] || !required ? 1 : filled / required };
  });
  return { available, required, filled, vacant: required - filled, spare: available - filled, lines };
}
