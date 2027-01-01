/*! Open Historia — the domestic economy between fiscal reviews. AGPL-3.0-or-later. */

import { accumulateCycle, phaseOf, quarterCycle } from "./businessCycle.js";
import { accumulateHiring, jobChange, placementRate, recruitWorkers } from "./workforce.js";

// Indices describe changes since the campaign's initial conditions (100).
// They are simulation parameters, not additional historical measurements.
// Keep only one quarter of weighted inputs, not a series per country/day.
const speeds = { demand: .6, labour: .24, logistics: .21, technology: .14, investment: .45, collection: .38 };
export const marketKeys = Object.keys(speeds);
const bound = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const round = x => Math.round(x * 1e6) / 1e6;
const safe = (x, fallback = 0) => Number.isFinite(x) ? x : fallback;
const level = (market, key) => bound(safe(market?.levels?.[key],100),60,140);
export const marketLevels = market => Object.fromEntries(marketKeys.map(key => [key, level(market,key)]));
const gap = (market,key) => level(market,key) - 100;

// Collection is common to all taxes. A shift in the real tax base only
// affects its own line. Import losses are already deducted at customs.
export function taxBase(market, key) {
  if (!market?.levels) return 1;
  const collection = gap(market,"collection");
  const base = key === "income" || key === "payroll" ? .42 * gap(market,"labour") + .12 * gap(market,"demand")
    : key === "business" ? .5 * gap(market,"investment") + .2 * gap(market,"technology")
      : key === "sales" ? .65 * gap(market,"demand") : .28 * gap(market,"logistics");
  const activity = key === "sales" ? 1.4 * jobChange(market,"services")
    : key === "business" ? .75 * jobChange(market,"industry") : 0;
  const sales = key === "business" || key === "sales" ? phaseOf(market).sales : 0;
  return bound(1 + (.56 * collection + base + activity + sales) / 100, .68, 1.25);
}

// Civil engineering, available workers and technical know-how affect actual
// progress at the same funded share. The cost of a day remains as agreed.
export function worksCapacity(market) {
  return round(bound(1 + (.4 * gap(market,"logistics") + .26 * gap(market,"labour") +
    .19 * gap(market,"technology") + 1.5 * jobChange(market,"industry") + phaseOf(market).projects) / 100, .75, 1.22));
}

function targets({ policy:p, sheet, forces, pool, trade, rateChange, burden, defaulted }) {
  const scale = key => (safe(p[key],100) - 100) / 100;
  const income = scale("income"), business = scale("business"), sales = scale("sales");
  const customs = scale("customs"), payroll = scale("payroll"), wages = scale("wages");
  const { economy } = sheet;
  const jobs = bound(safe(economy.unemployment,5)-5, -4, 25);
  const prices = bound(safe(economy.inflation,2)-2, -3, 25);
  const tight = bound(rateChange - .22 * prices, -6, 12);
  const turmoil = bound((48 - safe(sheet.stability,50)) / 48, 0, 1);
  const supplies = bound(-safe(trade?.gdpGrowth) / 12, 0, 1);
  const risk = bound((burden - 15) / 45, 0, 1) + (defaulted ? .65 : 0);
  // The starting level of skills already reflects the peacetime force.
  // New call-ups and replacements remove experienced civilian workers.
  const mobilised = pool?.people ? bound((pool.serving + pool.unavailable - (pool.standing ?? 0)) / pool.people * 100, 0, 30)
    : sheet.population?.total > 0 ? bound(forces.personnel / sheet.population.total * 100 - 1.5, 0, 10) : 0;
  const war = forces.atWar ? 1 : 0;
  // Very large wage rises boost spending but make new hiring dearer.
  // An excessive tax burden also shifts some activity out of the tax base.
  const hiring = Math.max(0, wages) ** 2 * 18 + 5 * payroll;
  const avoidance = Math.max(0, income) + Math.max(0, sales) + Math.max(0, business);
  return {
    demand: 16*wages + 11*scale("welfare") - 19*income - 14*sales - 3*customs - .55*jobs - .4*prices - .32*tight - 3*war,
    labour: 12*scale("health") + 15*scale("schools") + 3*scale("welfare") - hiring - (pool ? .85 : 1.5)*mobilised - .42*jobs - 5*war,
    logistics: 23*scale("works") + 4*scale("administration") - 9*supplies - 8*war,
    technology: 23*scale("science") + 9*scale("schools") + 3*scale("defence") - 5*supplies - 4*business,
    investment: 9*scale("works") + 7*scale("science") - 22*business - 5*customs - 7*payroll - 6*wages -
      1.1*tight - 10*risk - 9*turmoil - 8*war - 7*supplies,
    collection: 28*scale("administration") + 11*scale("security") - 6*avoidance - 12*turmoil - 4*war,
  };
}

function addDays(market, conditions, days) {
  const prior = market?.pending;
  const valid = Number.isInteger(prior?.days) && prior.days > 0 && prior.days + days <= 92 &&
    marketKeys.every(k => Number.isSafeInteger(prior[k]) && Math.abs(prior[k]) <= 40000 * prior.days);
  const values = targets(conditions);
  const next = { days:days + (valid ? prior.days : 0) };
  const hiring = accumulateHiring(conditions.pool, valid && prior, days);
  if (hiring) next.hiring = hiring;
  const cycle = accumulateCycle(valid && prior, conditions, days);
  if (cycle) next.cycle = cycle;
  const previous = valid && Number.isSafeInteger(prior.vacancies) &&
    Math.abs(prior.vacancies) <= 6000 * prior.days ? prior.vacancies : 0;
  const vacancies = previous + days * bound(safe(conditions.vacancies), -6000, 6000);
  if (vacancies) next.vacancies = vacancies;
  const points = value => Math.round(bound(value,-40,40) * 1000);
  for (const k of marketKeys) next[k] = (valid ? prior[k] : 0) + days * points(values[k]);
  // Only investment responds to the interest burden. Preserve the same
  // per-day rounding as the clock when borrowing lifts it above 15%.
  const burdens = conditions.burdens;
  if (burdens?.at(-1) > 15) {
    next.investment = valid ? prior.investment : 0;
    for (const burden of burdens) next.investment += points(targets({ ...conditions, burden }).investment);
  }
  return next;
}

function develop(market, pending) {
  const levels = {};
  for (const k of marketKeys) {
    const target = 100 + pending[k] / (1000 * pending.days);
    const pace = 1 - (1 - speeds[k]) ** (pending.days / 90);
    levels[k] = round(level(market,k) + (target - level(market,k)) * pace);
  }
  return levels;
}

function outcomes(levels, shifts, phase) {
  const farm = jobChange({ shifts }, "farm"), industry = jobChange({ shifts }, "industry");
  const { demand:d, labour:l, investment:i, technology:t, logistics:r, collection:c } =
    Object.fromEntries(marketKeys.map(k => [k, levels[k]-100]));
  return {
    gdpGrowth: bound(.028*d + .043*l + .046*i + .049*t + .035*r + .07*industry, -7, 5),
    inflation: bound(.05*d - .021*l - .034*r - .017*t - .14*farm + phase.prices, -3, 4),
    unemployment: bound(-.025*d - .048*i - .028*l - .015*r + phase.jobs, -3, 6),
    stability: Math.round(bound(.24*d + .15*l + .11*c + phase.stability, -12, 10)),
  };
}

const limits = { gdpGrowth:[-99.99,100], inflation:[-100,1000], unemployment:[0,100], stability:[0,100] };
export function advanceMarket(market, conditions, days, bankEconomy) {
  const pending = addDays(market,conditions,days);
  if (!bankEconomy) return { market: { ...market, pending } };
  const levels = develop(market,pending);
  const shifts = recruitWorkers(conditions.pool, market, pending);
  const cycle = quarterCycle(market, pending, levels, conditions.review);
  const goal = outcomes(levels, shifts, phaseOf({ cycle }));
  const effects = {}, economy = { ...bankEconomy };
  let stability = conditions.sheet.stability;
  // Apply differences only. A persistent tax or a strong workforce changes
  // a rate once, rather than adding the same number every quarter.
  for (const [k,[lo,hi]] of Object.entries(limits)) {
    const current = k === "stability" ? stability : economy[k];
    if (!Number.isFinite(current)) continue;
    const former = bound(safe(market?.effects?.[k]),-12,12);
    const value = round(bound(current + goal[k] - former,lo,hi));
    effects[k] = round(former + value - current);
    if (k === "stability") stability = value;
    else economy[k] = value;
  }
  // New factories hire over time. A lost site releases its workforce
  // through the same review. Carry only the part that was actually posted,
  // so reaching full employment cannot create a future phantom layoff.
  const prior = placementRate(market);
  let placements = prior;
  if ((prior || pending.vacancies) && conditions.pool && Number.isFinite(economy.unemployment)) {
    const target = (pending.vacancies ?? 0) / (1000 * pending.days);
    const pace = 1 - .55 ** (pending.days / 90);
    const gap = target - prior;
    const change = Math.abs(gap) < .00001 ? gap : gap * pace;
    const rate = round(bound(economy.unemployment - change, 0, 100));
    placements = bound(round(prior + economy.unemployment - rate), -6, 6);
    economy.unemployment = rate;
  }
  return { market:{ levels, effects, ...(shifts && { shifts }),
    ...(placements && { placements }), ...(cycle && { cycle }) }, economy, stability };
}
