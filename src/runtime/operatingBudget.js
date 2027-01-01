/*! Open Historia — operating balance before discretionary projects. AGPL-3.0-or-later. */
import { dailyRepayment } from "./debtRepayment.js";
import { investmentForecast } from "./investmentCalendar.js";
import { openingName } from "./modernDayNames.js";
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { peaceCalendar } from "./peacePayments.js";
import { allocateBudget } from "./budgetPolicy.js";
import { addGameMonths, compareGameDates, formatGameDate, isCanonicalGameDate, parseGameDate } from "./gameDates.js";
import { supportedSheet, supportedWorld } from "./projectAllowance.js";
import { expenseCalendar } from "./industryForecast.js";
import { constructionCharge, productionSchedule } from "./constructionBilling.js";
import { bankFor, policySpread } from "./monetaryPolicy.js";

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const positive = n => n > 0n ? n : 0n;
const signed = (a, b) => a < 0n ? -((-a + b / 2n) / b) : (a + b / 2n) / b;
// GDP in dollars * percent = annual cents. Avoid unsafe floating-point
// arithmetic when a large economy owes more than 2^53 cents.
const shareOfGdp = (gdp, percent) => signed(BigInt(gdp) * BigInt(Math.round(percent * 1e6)), 1000000n);
const nextQuarter = date => {
  const { year, month } = parseGameDate(date);
  return addGameMonths(formatGameDate({ year, month: 1 + 3 * Math.floor((month - 1) / 3), day: 1 }), 3);
};

// The source budget already includes net interest. Calibrate once to the
// primary minus overall balance, then charge actual interest on residual
// outstanding principal. Project debt has its own exact coupon and receipts.
function referenceRate(opening) {
  if (Number.isFinite(opening.unionRate)) return opening.unionRate;
  const { publicDebt, budgetBalance } = opening.native;
  const expense = opening.primaryBalance - budgetBalance;
  return expense > 0 && publicDebt > 0 ? clamp(100 * expense / publicDebt, 0.5, 15) : 3;
}

// A union starts from both tax bases. Preserve the debt and inflation
// benchmarks of the combined economy across its next reviews and renames.
// The successor still chooses its own taxes, spending and bank rate.
export function fiscalOpening(world, country) {
  const opening = openingFigures[openingName(world, country)];
  const basis = world?.modernDayFinance?.unions?.[country]?.fiscal;
  if (!opening || !basis) return opening;
  const { revenue, trade, publicDebt, inflation, unionRate, estimatedRevenue } = basis;
  if (![revenue, trade, publicDebt, inflation, unionRate].every(Number.isFinite) ||
      revenue <= 0 || revenue > 100 || publicDebt <= 0 || publicDebt > 1000 ||
      trade < 0 || trade > 200 || inflation < -100 || inflation > 1000 || unionRate < .5 || unionRate > 15) return opening;
  return { ...opening, revenue, trade, unionRate, estimatedRevenue: Boolean(estimatedRevenue),
    native: { ...opening.native, publicDebt, inflation } };
}

export function fiscalUnion(a, b, mix) {
  const publicDebt = mix(a.native.publicDebt, b.native.publicDebt);
  const coupon = mix(a.native.publicDebt * referenceRate(a), b.native.publicDebt * referenceRate(b));
  return { publicDebt, unionRate: clamp(coupon / publicDebt, .5, 15),
    revenue: mix(a.revenue, b.revenue), estimatedRevenue: Boolean(a.estimatedRevenue || b.estimatedRevenue),
    inflation: mix(a.native.inflation, b.native.inflation), trade: mix(Math.min(200, a.trade ?? 60), Math.min(200, b.trade ?? 60)) };
}

function principal(sheet, last, projectDebt) {
  const { gdp, publicDebt } = sheet.economy;
  const unchanged = last && publicDebt === last.publicDebt;
  // The native aggregate field tops out at 1,000% of GDP. The uncovered
  // principal is still owed (and bears interest) during the grace year.
  // An explicit replacement of the debt ratio supplies a new principal.
  const excess = (unchanged || projectDebt) && /^[1-9][0-9]{0,29}$/.test(last?.excessMinor)
    ? BigInt(last.excessMinor) : 0n;
  // A loan draw has already established the residual in projectFinanceDebt.
  // Never reconstruct it from the aggregate ratio or charge its principal twice.
  if (projectDebt) {
    const residual = BigInt(projectDebt.otherMinor);
    const total = BigInt(Math.round(gdp * publicDebt));
    return { residual: residual + excess, loans: positive(total - residual) };
  }
  return { residual: unchanged && last.otherMinor != null ? BigInt(last.otherMinor) + excess : shareOfGdp(gdp, publicDebt), loans: 0n };
}

function review(sheet, opening, debt, date, last, spread) {
  // Keep the risk component separate so a manual decision changes interest
  // immediately without rebasing the historical allowance or stacking rates.
  const priced = baseRateBps => ({ baseRateBps, rateBps: clamp(baseRateBps + spread, 50, 2000) });
  const { gdp, publicDebt, budgetBalance, inflation } = sheet.economy;
  // Rate changes from organic daily growth wait for the next quarter.
  // Direct edits to principal or budget take effect on the next reading.
  if (last && compareGameDates(last.nextReviewDate, date) > 0 && last.publicDebt === publicDebt
    && last.budgetBalance === budgetBalance && last.gdp === gdp && !last.reprice) {
    return { reviewDate: last.reviewDate, nextReviewDate: last.nextReviewDate, ...priced(last.baseRateBps ?? last.rateBps), includedDebt: last.includedDebt };
  }
  const debtRise = Math.max(0, Number(debt.residual + debt.loans) / gdp - opening.native.publicDebt);
  const inflationRise = Math.max(0, (inflation ?? 0) - opening.native.inflation);
  // Fix the historical interest allowance before borrowing. Recalculating
  // it from every new balance would cancel interest on new borrowing.
  const includedDebt = last?.publicDebt === publicDebt ? last.includedDebt
    : Math.min(opening.native.publicDebt, Number(debt.residual) / gdp);
  const rate = referenceRate(opening) + debtRise * 0.045 + 0.12 * inflationRise;
  return { reviewDate: date, nextReviewDate: nextQuarter(date), includedDebt, ...priced(Math.round(clamp(rate, 0.5, 20) * 100)) };
}

const coupon = (principal, rateBps) => signed(principal * BigInt(rateBps), 10000n);
const interestShare = (interest, revenue) => Number(interest) * 100 / Number(revenue);

function annualBudget(sheet, opening, debt, pricing, world, country, index, market) {
  const { gdp, budgetBalance } = sheet.economy;
  const referencePrincipal = shareOfGdp(gdp, pricing.includedDebt);
  const embedded = signed(referencePrincipal * BigInt(Math.round(referenceRate(opening) * 100)), 10000n);
  const interest = coupon(debt.residual, pricing.rateBps);
  const primary = shareOfGdp(gdp, budgetBalance) + embedded;
  const base = shareOfGdp(gdp, opening.revenue);
  // A deliberately extreme surplus in the editor must never create
  // negative ordinary spending or a nonpositive revenue denominator.
  const originalRevenue = primary > base ? primary : base || 1n;
  const allocation = allocateBudget({ world, country, index, gdp, originalRevenue, originalSpending: originalRevenue - primary, market });
  const balance = allocation.revenue - allocation.ordinary - interest;
  const burden = interestShare(interest, allocation.revenue);
  return { ...allocation, interest, balance, burden, originalRevenue, embedded };
}

// Keep the unpaid fraction of a cent through day boundaries. A negative
// numerator has a negative remainder and carries through a sign reversal.
const accrue = (annual, days, carry = 0) => {
  const numerator = annual * BigInt(days) + BigInt(carry);
  return { cents: numerator / 360n, carry: Number(numerator % 360n) };
};

// The rate stays fixed until review, the principal does not. A deficit
// exhausts cash first. Interest starts on the day AFTER the new loan.
// Only this small ledger needs a daily entry, not all taxes, forces, trade
// and production. The forecast can also supply dated bills and repayments.
function accrueOperatingBalance(budget, days, carry, debt, rateBps, cash, plan) {
  const ordinary = accrue(budget.balance, days, carry);
  if (days <= 1 || days > 92 || (!plan && ordinary.cents >= -cash)) return ordinary;
  const beforeInterest = budget.balance + budget.interest;
  let cents = 0n, coupons = 0n, credit = plan?.credit;
  let borrowed = 0n, repaid = 0n, firstBorrowDay;
  const burdens = [];
  for (let day = 0; day < days; day++) {
    const interest = coupon(debt, rateBps);
    coupons += interest;
    burdens.push(interestShare(interest, budget.revenue));
    const flow = accrue(beforeInterest - interest, 1, carry);
    cents += flow.cents;
    carry = flow.carry;
    const available = flow.cents - (plan?.bills?.[day] ?? 0n);
    if (plan?.repayment.enabled) {
      const payment = dailyRepayment(plan.repayment, debt, available, credit);
      repaid += payment.paid;
      debt -= payment.paid;
      cash -= payment.paid;
      credit = payment.carry;
    }
    // A return of capital can prevent a loan but is never a surplus
    // available for automatic repayment.
    cash += available + (plan?.capital?.[day] ?? 0n);
    if (cash < 0n) {
      firstBorrowDay ??= day + 1;
      borrowed -= cash;
      debt -= cash;
      cash = 0n;
    }
  }
  return { cents, carry, burdens, interest: signed(coupons, 360n), borrowed, repaid, firstBorrowDay };
}

export { accrue, accrueOperatingBalance, annualBudget, clamp, nextQuarter, positive, principal, review, signed, supportedSheet, supportedWorld };

// A day of projects can use its operating surplus only once. Use the same
// income, interest, upkeep, construction schedule and fractional cents as
// the treasury. A skip holds the opening conditions until the next review.
// A new accepted day always starts from the actual accounts again.
function operatingCalendar(world, country, start, index, posted) {
  const opening = fiscalOpening(world, country), sheet = world.countryStats?.[country];
  if (!supportedWorld(world) || !opening || !supportedSheet(sheet) || !isCanonicalGameDate(start)) return () => 0n;
  const last = world.modernDayFinance?.byPolity?.[country];
  const debt = principal(sheet, last, world.projectFinanceDebt?.find(row => row.owner === country));
  const spread = policySpread(openingName(world, country), bankFor(world, country));
  const schedule = productionSchedule(world, country);
  const expense = expenseCalendar(world, country, start, posted);
  let from = start, carry = last?.carry ?? 0, pricing, balance;
  return date => {
    if (!pricing || compareGameDates(from, pricing.nextReviewDate) >= 0) {
      pricing = review(sheet, opening, debt, from, last, spread);
      balance = annualBudget(sheet, opening, debt, pricing, world, country, index).balance;
    }
    const income = accrue(balance, 1, carry);
    const available = income.cents - constructionCharge(schedule, from, date) - expense(date);
    carry = income.carry;
    from = date;
    return available;
  };
}

export const paymentCalendar = (world, start, index, options = {}) => peaceCalendar(world, start, {
  ...options, flowFor: name => operatingCalendar(world, name, start, index, options.posted),
});

export function surplusCalendar(world, country, start, through, index) {
  // A dated dividend can fund work on the day it is earned. A sale or
  // return of the original stake cannot raise a surplus-based allowance.
  const receipts = investmentForecast(world, country, start, through);
  const ordinary = operatingCalendar(world, country, start, index);
  const transfers = paymentCalendar(world, start, index, { focus: country });
  return (date, service = 0n) => {
    const day = transfers?.step(date, new Map([[country, service]])).get(country);
    const change = day ? day.received - day.paid : 0n;
    return positive(ordinary(date) - service + change + (receipts?.get(date)?.revenue ?? 0n));
  };
}
