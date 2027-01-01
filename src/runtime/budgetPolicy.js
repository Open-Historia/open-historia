/*! Open Historia — Modern Day annual allocations. AGPL-3.0-or-later. */
import { previewProjectLimit, projectLimit, validProjectLimit } from "./projectAllowance.js";
import { bankFor, previewBank, validBank } from "./monetaryPolicy.js";
import { SECURITY_MIN, SECURITY_MAX } from "./securityFunding.js";
import { previewStaffing, staffingFor, validStaffing } from "./factoryEmployment.js";
import { hiringFor, previewHiring, validHiring } from "./workforce.js";
import { taxBase } from "./domesticMarket.js";
import { defenceBudget } from "./defenceBudget.js";

// A setting scales one part of the country's existing budget. A value of
// 100 always means the original provision, never a 100% tax rate.
export const policyLines = {
  income: ["Personal income tax", 65, 145, .32],
  payroll: ["Employer contributions", 50, 160, .08],
  business: ["Corporate tax", 60, 150, .19],
  sales: ["Consumption tax", 60, 140, .30],
  customs: ["Customs duties", 0, 200, .06],
  health: ["Healthcare", 50, 180, .17],
  schools: ["Education", 50, 180, .14],
  welfare: ["Social protection", 50, 180, .28],
  works: ["Infrastructure", 25, 200, .12],
  science: ["Industry and science", 25, 200, .08],
  security: ["Security", SECURITY_MIN, SECURITY_MAX, .08],
  administration: ["Government", 60, 130, .13],
  defence: ["Military spending", 50, 200, 0],
  wages: ["Minimum wage", 75, 150, 0],
};
export const receipts = ["income", "payroll", "business", "sales", "customs"];
export const civil = ["health", "schools", "welfare", "works", "science", "security", "administration"];
const keys = Object.keys(policyLines);
const normalize = (key, value) => {
  const [, min, max] = policyLines[key];
  return Number.isInteger(value) && value >= min && value <= max ? value : 100;
};
export const policyFor = (world, country) => {
  const current = world.modernDayFinance?.policy?.[country];
  return Object.fromEntries(keys.map(k => [k, normalize(k, current?.[k])]));
};
export const validPolicy = value => value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(k => value[k] === normalize(k, value[k]));
const round = n => Number(n.toFixed(6));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const portion = (cents, ratio) => (cents * BigInt(Math.round(ratio * 1e6)) + 500000n) / 1000000n;
const shares = (p, key) => (p[key] - 100) / 100;

// Annual rate offsets and a one-time change in confidence. Only changes
// from the previously implemented package are applied on confirmation.
export function policyEffects(p) {
  const f = k => shares(p, k);
  const taxes = 1.7 * f("income") + 2.2 * f("business") + 1.5 * f("sales") + .45 * f("customs") + 1.15 * f("payroll");
  const investment = .78 * f("science") + .66 * f("works") + .55 * f("schools") + .34 * f("health");
  // Moderate wage gains lift demand. A sharp increase in the wage floor
  // raises employers' costs faster than the extra sales cover them.
  const hiringCost = Math.max(0, f("wages") - .1) ** 2;
  const demand = .36 * f("wages") + .45 * f("welfare") + .25 * f("defence") + .12 * f("security") + .16 * f("administration");
  return {
    gdpGrowth: round(investment + demand - taxes - 1.9 * hiringCost),
    inflation: round(1.3 * f("wages") + 2.8 * f("sales") + 1.15 * f("customs") + 1.3 * demand + .6 * f("works") - .2 * f("science")),
    unemployment: round(.6 * taxes - .65 * investment - demand + 3 * hiringCost),
    stability: Math.round(5 * f("wages") + 7 * f("health") + 4 * f("schools") + 9 * f("welfare") + 4 * f("security")
      + 4 * f("administration") - 10 * f("income") - 8 * f("sales") - 2 * f("customs")),
  };
}

export function previewPolicy(world, country, plan) {
  const sheet = world.countryStats?.[country];
  if (!sheet || !validPolicy(plan)) return null;
  const old = world.modernDayFinance || {};
  const applied = old.policyEffects?.[country];
  const target = policyEffects(plan);
  const next = { ...sheet, economy: { ...sheet.economy } }, actual = {};
  for (const [k, [lo, hi]] of Object.entries({ gdpGrowth: [-99, 100], inflation: [-100, 1000], unemployment: [0, 100], stability: [0, 100] })) {
    const row = k === "stability" ? next : next.economy;
    if (!Number.isFinite(row[k])) continue;
    const before = row[k];
    const prior = Number.isFinite(applied?.[k]) ? applied[k] : 0;
    row[k] = round(clamp(before + target[k] - prior, lo, hi));
    actual[k] = round(prior + row[k] - before);
  }
  return {
    ...world, countryStats: { ...world.countryStats, [country]: next },
    modernDayFinance: { ...old, version: 1, policy: { ...old.policy, [country]: { ...plan } },
      policyEffects: { ...old.policyEffects, [country]: actual } },
  };
}

// A closed trade route reduces receipts at customs. Revenue outside the
// four adjustable categories remains in the accounts. Defence replaces its
// share of primary spending, so the baseline is never charged twice.
export function allocateBudget({ world, country, gdp, originalRevenue, originalSpending, index, market = world.modernDayFinance?.byPolity?.[country]?.market }) {
  const p = policyFor(world, country);
  const forces = defenceBudget(world, country, p.defence, index);
  const trade = world.modernDayTrade?.effects?.[country];
  // Older saves only recorded the growth impact.
  const salesLost = clamp(trade?.customsLoss ?? -(trade?.gdpGrowth || 0) / 25, 0, .9);
  let revenue = originalRevenue, unallocated = originalRevenue, marketRevenue = 0n;
  const income = {}, spending = {}, military = {};
  for (const k of receipts) {
    const standard = portion(originalRevenue, policyLines[k][3]);
    unallocated -= standard;
    const levy = portion(standard, p[k] / 100 * (k === "customs" ? 1 - salesLost : 1));
    income[k] = portion(levy, taxBase(market,k));
    marketRevenue += income[k] - levy;
    revenue += income[k] - standard;
  }
  // The trade book carries annual dollars at a tax index of 100. Scale
  // to the chosen rate and cents. Limit exposure for small entrepôts.
  const exposure = portion(income.business, .35);
  const assessment = Number.isSafeInteger(trade?.tradeTax) ? BigInt(trade.tradeTax) * BigInt(p.business) : 0n;
  const tradeTax = assessment > exposure ? exposure : assessment < -exposure ? -exposure : assessment;
  income.business += tradeTax;
  revenue += tradeTax;
  income.other = unallocated;
  const baseline = BigInt(Math.round(gdp * forces.baseline));
  const provision = baseline > originalSpending ? originalSpending : baseline;
  const civilian = originalSpending - provision;
  let ordinary = 0n, left = civilian;
  for (const k of civil) {
    const share = portion(civilian, policyLines[k][3]);
    const standard = k === "administration" || share > left ? left : share;
    left -= standard;
    spending[k] = portion(standard, p[k] / 100);
    ordinary += spending[k];
  }
  // Existing provision is bounded by the initial budget. Extra forces,
  // operations or war can still increase spending beyond that provision.
  const cost = provision + BigInt(Math.round(gdp * forces.delta));
  spending.defence = cost < 0n ? 0n : cost;
  ordinary += spending.defence;
  let remainder = spending.defence;
  for (const k of ["land", "navy", "air", "operations", "war", "nuclear"]) {
    const line = forces.total > 0 ? portion(spending.defence, forces[k] / forces.total) : 0n;
    military[k] = line > remainder ? remainder : line;
    remainder -= military[k];
  }
  military.land += remainder;
  const due = portion(portion(portion(originalRevenue, .06), p.customs / 100), taxBase(market,"customs"));
  return { revenue, ordinary, income, spending, military, forces, policy:p, marketRevenue, tradeTax, lostCustoms: due - income.customs };
}

// Split a rounded monthly total in proportion to the exact annual lines.
// Carry the remainder so visible cents always reconcile, even in tiny states.
export function monthlyAllocation(lines, total) {
  const sum = Object.values(lines).reduce((a, b) => a + b, 0n);
  let running = 0n, before = 0n;
  return Object.fromEntries(Object.entries(lines).map(([k, value]) => {
    running += value;
    const cumulative = sum > 0n ? (running * total + sum / 2n) / sum : 0n;
    const cents = cumulative - before;
    before = cumulative;
    return [k, String(cents)];
  }));
}

export function policyStamp(world, country, plan) {
  return JSON.stringify([country, policyFor(world, country), keys.map(k => plan?.[k])]);
}

// A single confirmation can change both taxes and the central bank.
// A rate-only decision must never round or reapply the country's figures.
export function previewEconomySettings(world, country, plan, bank, limit = projectLimit(world, country), hiring = hiringFor(world, country),
  staffing = staffingFor(world, country)) {
  if (!validPolicy(plan) || !validBank(bank) || !validHiring(hiring) || !validStaffing(staffing) || (limit !== undefined && !validProjectLimit(limit))) return null;
  const before = policyFor(world, country);
  const fiscal = keys.some(k => before[k] !== plan[k]) ? previewPolicy(world, country, plan) : world;
  if (!fiscal) return null;
  const draft = previewProjectLimit(previewBank(fiscal, country, bank), country, limit);
  return draft && previewStaffing(previewHiring(draft, country, hiring), country, staffing);
}

export function economyStamp(world, country, date, plan, bank, book, limit = projectLimit(world, country), hiring = hiringFor(world, country),
  staffing = staffingFor(world, country)) {
  const prior = bankFor(world, country);
  return JSON.stringify([date, policyStamp(world, country, plan), prior.rate, prior.automatic, bank?.rate, bank?.automatic,
    projectLimit(world, country), limit, book?.allocation?.projectMinor, book?.dailyBalanceMinor, book?.cashMinor,
    book?.annualRate, book?.interestMinor, book?.balanceMinor, book?.bank?.average, book?.bank?.projection?.inflation,
    book?.repayment?.enabled, book?.repayment?.percent, hiringFor(world, country), hiring,
    book?.workforce?.current, book?.workforce?.projection, book?.workforce?.staffing,
    staffingFor(world, country), staffing?.civil, staffing?.military, staffing?.docks]);
}
