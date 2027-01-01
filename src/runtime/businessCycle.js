/*! Open Historia — quarterly business conditions in Modern Day. AGPL-3.0-or-later. */
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";

// Scenario parameters. Industry, projects and sales are percentage points
// of their base indices. Prices and jobs are points on the annual rates.
// A boom can run into bottlenecks, especially on new building projects.
export const businessPhases = {
  slump:      { label: "Deep recession", industry: -4, projects: -6, sales: -3, prices: -.6, jobs: .55, stability: -3 },
  recession:  { label: "Recession",      industry: -2, projects: -3, sales: -1.5, prices: -.3, jobs: .24, stability: -2 },
  flat:       { label: "Stagnation",     industry: -.5, projects: -1, sales: -.5, prices: -.1, jobs: .08, stability: -1 },
  steady:     { label: "Steady growth",  industry: 0, projects: 0, sales: 0, prices: 0, jobs: 0, stability: 0 },
  expansion:  { label: "Expansion",      industry: 1.5, projects: 2, sales: 1.25, prices: .25, jobs: -.18, stability: 1 },
  overheating:{ label: "Overheating",    industry: .5, projects: -2, sales: 1.75, prices: .85, jobs: -.1, stability: -1 },
};

const fields = ["growth", "inflation", "unemployment", "disruption"];
const bound = (x, min, max) => Math.min(max, Math.max(min, x));
const round = value => Math.round(value * 1000) / 1000;
const valid = key => typeof key === "string" && Object.hasOwn(businessPhases, key);
export function cycleOf(market) {
  const x = market?.cycle;
  return x && valid(x.stage) && isCanonicalGameDate(x.date) && Number.isFinite(x.score) &&
    Math.abs(x.score) <= 12 && fields.every(k => Number.isFinite(x[k]) && Math.abs(x[k]) <= 1000)
    ? x : null;
}

export const phaseOf = market => businessPhases[cycleOf(market)?.stage ?? "steady"];

// Retain day-weighted readings rather than sampling midnight on review
// day. A save from an earlier version may cover only part of the quarter.
export function accumulateCycle(previous, conditions, days) {
  const { sheet, forces, trade, defaulted, review } = conditions;
  if (!isCanonicalGameDate(review) || !conditions.pool) return null;
  const { gdpGrowth: growth, inflation, unemployment } = sheet.economy;
  if (![growth, inflation, unemployment].every(Number.isFinite)) return null;
  const loss = Number.isFinite(trade?.industrialLoss) ? bound(trade.industrialLoss, 0, 1) : 0;
  const disruption = (forces.atWar ? .75 : 0) + (defaulted ? 2 : 0) + 2.5 * loss;
  const values = { growth, inflation, unemployment, disruption };
  const old = previous?.cycle;
  const keep = Number.isInteger(old?.days) && old.days > 0 && old.days <= previous.days &&
    fields.every(k => Number.isSafeInteger(old[k]) && Math.abs(old[k]) <= 1000000 * old.days);
  const next = { days: days + (keep ? old.days : 0) };
  for (const k of fields) next[k] = (keep ? old[k] : 0) + Math.round(1000 * bound(values[k], -1000, 1000)) * days;
  return next;
}

// A small dead band avoids a switch back and forth at each threshold.
// High growth alone does not mean that an economy is overheating.
function stageOf(score, inflation, previous) {
  const margin = key => previous === key ? .2 : 0;
  if (score < -4 + margin("slump")) return "slump";
  if (score < -.5 + margin("recession")) return "recession";
  if (score < 1 - margin("steady") + margin("flat")) return "flat";
  if (score >= 4.5 - margin("overheating") && inflation >= (previous === "overheating" ? 4.25 : 5)) return "overheating";
  return score >= 4 - margin("expansion") ? "expansion" : "steady";
}

export function quarterCycle(market, pending, levels, date) {
  const measure = pending.cycle;
  if (!Number.isInteger(measure?.days) || measure.days <= 0 || measure.days > 92 ||
      !fields.every(k => Number.isSafeInteger(measure[k])) || !isCanonicalGameDate(date)) return null;
  const last = cycleOf(market);
  if (last && compareGameDates(last.date, date) >= 0) return last;
  const averages = Object.fromEntries(fields.map(k => [k, round(measure[k] / (measure.days * 1000))]));
  const { growth, inflation, unemployment, disruption } = averages;
  // Compare joblessness to the country's own previous quarter. Real GDP
  // growth already excludes inflation, so only exceptional price pressure
  // is a further drag on investment. Retain part of the previous trend.
  const hiring = last ? bound(1.5 * (last.unemployment - unemployment), -1.5, 1.5) : 0;
  const demand = .06 * (levels.demand - 100) + .05 * (levels.investment - 100);
  const pressure = bound((inflation - 7) * .15, 0, 3) + bound((-inflation - 1) * .25, 0, 2);
  const signal = bound(growth + demand + hiring - pressure - disruption, -12, 12);
  // A first reading on an existing save may represent only a day.
  // Phase in the signal over its first month, starting near steady growth.
  const share = (last ? .62 : 1) * Math.min(1, measure.days / 30);
  const score = round(share * signal + (1 - share) * (last?.score ?? 2));
  const stage = stageOf(score, inflation, last?.stage);
  const history = last && Array.isArray(last.history) ? last.history.slice(-6).filter(row =>
    Array.isArray(row) && valid(row[1]) && isCanonicalGameDate(row[0]) && compareGameDates(row[0], last.date) < 0) : [];
  if (last) history.push([last.date, last.stage]);
  return { date, stage, score, ...averages, ...(history.length && { history }) };
}

// A successor inherits the two economies, not two versions of the same
// quarterly modifier. Keep the public history with the continuing state.
export function joinCycles(first, second, mix, byJobs) {
  const a = cycleOf(first), b = cycleOf(second);
  if (!a || !b || a.date !== b.date) return a ?? b;
  const average = key => round((key === "unemployment" ? byJobs : mix)(a[key], b[key]));
  const score = average("score");
  const values = Object.fromEntries(fields.map(k => [k, average(k)]));
  return { ...a, ...values, score, stage: stageOf(score, values.inflation) };
}

export function joinIndicators(a, b, mix, byJobs) {
  if (!a?.cycle || !b?.cycle || a.cycle.days !== b.cycle.days) return a?.cycle;
  const values = { days: a.cycle.days };
  for (const key of fields) {
    if (![a.cycle[key], b.cycle[key]].every(Number.isSafeInteger)) return;
    values[key] = Math.round((key === "unemployment" ? byJobs : mix)(a.cycle[key], b.cycle[key]));
  }
  return values;
}
