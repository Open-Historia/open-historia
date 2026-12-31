/*! Open Historia — Modern Day employment and changes of occupation. AGPL-3.0-or-later. */
import { openingWorkforce } from "../../server/modernDayWorkforceData.js";
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { openingName, priorEconomies } from "./modernDayNames.js";

export const hiringOptions = { balanced: "Balanced", farm: "Agriculture", industry: "Industry", services: "Services" };
export const jobSectors = ["farm", "industry", "services"];
export const validHiring = value => typeof value === "string" && Object.hasOwn(hiringOptions, value);
export function hiringFor(world, name) {
  const value = world?.modernDayFinance?.hiring?.[name];
  return validHiring(value) ? value : "balanced";
}
export function previewHiring(world, name, value) {
  if (!validHiring(value)) return null;
  if (value === hiringFor(world, name)) return world;
  const hiring = { ...world.modernDayFinance?.hiring };
  if (value === "balanced") delete hiring[name];
  else hiring[name] = value;
  return { ...world, modernDayFinance: { ...world.modernDayFinance, version: 1, hiring } };
}

const total = 100000;
const clamp = (x, max) => Math.min(max, Math.max(0, x));
const count = x => Number.isFinite(x) ? Math.max(0, Math.round(x)) : 0;

// Use the combined census after unification. Weight the sector shares by
// workers, not by territory. The last sector takes the rounding remainder.
function census(world, country, name) {
  const members = priorEconomies(world, country);
  const own = openingWorkforce[name], totalPopulation = openingFigures[name].native.totalPopulation;
  if (!members.length) return { base: own, totalPopulation };
  let workers = 0, population = 0, farming = 0, mills = 0;
  for (const home of [name, ...members]) {
    const row = openingWorkforce[home];
    if (!Object.hasOwn(openingWorkforce, home)) return { base: own, totalPopulation };
    workers += row.people;
    population += openingFigures[home].native.totalPopulation;
    farming += row.farm * row.people;
    mills += row.industry * row.people;
  }
  const farm = Math.round(farming / workers);
  const industry = Math.min(total - farm, Math.round(mills / workers));
  return { base: { people: workers, farm, industry, services: total - farm - industry }, totalPopulation: population };
}

// The census includes soldiers. A call-up in the queue is still at work.
// Service losses include missing and captured personnel. Keep them out of
// both payrolls, without subtracting them from the population a second time.
export function labourPool(world, country, sheet, forces) {
  const name = openingName(world, country);
  const population = sheet.population?.total;
  if (!Object.hasOwn(openingWorkforce, name) || !Number.isSafeInteger(population) || population < 1) return null;
  const { base, totalPopulation } = census(world, country, name);
  const people = Math.min(population, Math.round(population / totalPopulation * base.people));
  const serving = Math.min(people, count(forces.personnel));
  const unavailable = Math.min(people - serving, count(forces.unavailable));
  const available = people - unavailable;
  const hiring = hiringFor(world, country);
  return { base, people, serving, unavailable, available, hiring };
}

// Fractions of the civilian workforce are kept in thousandths of a percentage
// point. Two signed changes suffice. Every job added must leave another sector.
function mix(base, shifts) {
  const farm = base.farm + (shifts?.farm ?? 0);
  const industry = base.industry + (shifts?.industry ?? 0);
  const services = total - farm - industry;
  if (!Number.isSafeInteger(farm) || !Number.isSafeInteger(industry) ||
      farm < 0 || industry < 0 || services < 0 || jobSectors.some(k => Math.abs(shifts?.[k] ?? 0) > 4000)) return base;
  return { farm, industry, services };
}

// Partial quarters count. Switching the policy just before a review must
// neither overwrite past days nor train a quarter's worth of people.
export function accumulateHiring(pool, previous, days) {
  if (!pool) return null;
  const old = previous?.hiring;
  const valid = old && jobSectors.every(k => Number.isSafeInteger(old[k]) && old[k] >= 0)
    && old.farm + old.industry + old.services <= previous.days;
  if (!valid && pool.hiring === "balanced") return null;
  const next = valid ? { ...old } : { farm: 0, industry: 0, services: 0 };
  if (pool.hiring !== "balanced") next[pool.hiring] += days;
  return next;
}

export function recruitWorkers(pool, market, pending) {
  if (!pool || (!pending.hiring && !market?.shifts)) return null;
  const base = pool.base;
  const current = mix(base, market?.shifts);
  const target = { farm: 0, industry: 0 };
  for (const k of jobSectors) {
    const active = pending.hiring?.[k] || 0;
    if (!active) continue;
    const rest = total - base[k];
    const added = Math.min(4000, .25 * base[k], .1 * rest) * active / pending.days;
    for (const field of ["farm", "industry"]) {
      target[field] += field === k ? added : -added * base[field] / rest;
    }
  }
  const pace = 1 - .55 ** (pending.days / 90);
  const shift = k => {
    const now = current[k] - base[k];
    const gap = target[k] - now;
    return Math.abs(gap) <= 1 ? Math.round(target[k]) : Math.round(now + pace * gap);
  };
  const farm = shift("farm"), industry = shift("industry");
  return farm || industry ? { farm, industry } : null;
}

// Difference in percentage points since the campaign opened.
export function jobChange(market, key) {
  const { farm = 0, industry = 0 } = market?.shifts ?? {};
  if (![farm, industry].every(x => Number.isSafeInteger(x) && Math.abs(x) <= 4000) || Math.abs(farm + industry) > 4001) return 0;
  return (key === "farm" ? farm : key === "industry" ? industry : -farm - industry) / 1000;
}

// Existing technology, workforce and distribution indices describe the
// output possible with the same plant. Never spend construction capacity.
export function outputFactor(market, sector) {
  if (!market?.levels) return 1;
  const skill = key => Number.isFinite(market.levels[key]) ? clamp(market.levels[key] - 60, 80) - 40 : 0;
  const focus = jobChange(market, sector === "food" ? "farm" : "industry");
  const jobs = sector === "industry" || sector === "food" ? 2.5 * focus : 1.25 * focus;
  const productivity = .48 * skill("labour") + .23 * skill("technology") + .12 * skill("logistics");
  return Math.round((60 + clamp(40 + productivity + jobs, 70)) * 10000) / 1000000;
}

export function employment(pool, economy, market) {
  if (!pool) return null;
  const { base, people, serving, unavailable, available, hiring } = pool;
  const rate = Number.isFinite(economy.unemployment) ? clamp(economy.unemployment, 100) : 5;
  const seeking = Math.min(available - serving, Math.round(available * rate / 100));
  const working = available - serving - seeking;
  const shares = mix(base, market?.shifts);
  // Round cumulative shares so a worker is never lost to three roundings.
  const farm = Math.round(working * (shares.farm / total));
  const industry = Math.round(working * ((shares.farm + shares.industry) / total)) - farm;
  return { people, unavailable, serving, working, seeking, hiring, estimated: Boolean(base.estimated),
    farm, industry, services: working - farm - industry,
    foodOutput: outputFactor(market, "food"), industrialOutput: outputFactor(market, "industry"),
    extraction: outputFactor(market, "metals") };
}
