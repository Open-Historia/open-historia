/*! Open Historia — Modern Day public finances, AGPL-3.0-or-later (see LICENSE). */
import { allocateBudget, civil, monthlyAllocation, policyFor, policyLines } from "./budgetPolicy.js";
import { managedPublicAccount, openingAccountId, projectLimit } from "./projectAllowance.js";
import { projectCashPlan } from "./projectEngine.js";
import { constructionCharge, constructionForecast, productionSchedule } from "./constructionBilling.js";
import { accruePolicy, bankFor, bankOutlook, policySpread, reviewBank } from "./monetaryPolicy.js";
import { humanCountriesOf } from "./humanPolities.js";
import { defenceIndex } from "./defenceBudget.js";
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { addGameDays, addGameMonths, compareGameDates, diffGameDays, formatGameDate, isCanonicalGameDate, parseGameDate } from "./gameDates.js";
import { NATIONAL_TREASURY_UNIT, NATIONAL_TREASURY_VERSION, normalizeNationalTreasury } from "./nationalTreasury.js";

// Rates are annual. Like national Treasury receipts, a fiscal month is 30
// days, with twelve months per year. Cash is held in one place only, the
// native account. Principal is independent of the GDP denominator.
const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
const serialize = n => n > maxSafe || n < -maxSafe ? n.toString() : Number(n);
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const minimum = (a, b) => a < b ? a : b;
const positive = n => n > 0n ? n : 0n;
const signed = (a, b) => a < 0n ? -((-a + b / 2n) / b) : (a + b / 2n) / b;
// GDP in dollars * percent = annual cents. Avoid unsafe floating-point
// arithmetic when a large economy owes more than 2^53 cents.
const shareOfGdp = (gdp, percent) => signed(BigInt(gdp) * BigInt(Math.round(percent * 1e6)), 1000000n);
const maxCash = 10n ** 30n - 1n;
export { managedPublicAccount };
const supportedWorld = world => world?.builtInMap === "modern-day-world-2026-10-v1"
  && world.projectFundingMode !== "nonmonetary" && !world.nationalTreasury?.settlement
  && !world.startingStatBaselines && !world.customStatGrowthRules?.length;
const supportedSheet = sheet => sheet && !sheet.customStats && !sheet.continuity?.progressionBlocked
  && Number.isSafeInteger(sheet.economy?.gdp) && sheet.economy.gdp > 0
  && Number.isFinite(sheet.economy.publicDebt) && sheet.economy.publicDebt >= 0
  && Number.isFinite(sheet.economy.budgetBalance);

const openingAccount = (owner, sheet, date) => ({
  owner, cashAsOfDate: date, liquidCashMinor: sheet.economy.budgetBalance > 0 ? 10000 : 0,
  source: { kind: "scenario", id: openingAccountId + owner },
});
const accountsOf = world => world.nationalTreasury ?? {
  version: NATIONAL_TREASURY_VERSION, accountingUnit: NATIONAL_TREASURY_UNIT, accounts: [],
};
const nextQuarter = date => {
  const { year, month } = parseGameDate(date);
  return addGameMonths(formatGameDate({ year, month: 1 + 3 * Math.floor((month - 1) / 3), day: 1 }), 3);
};

// The source budget already includes net interest. Calibrate once to the
// primary minus overall balance, then charge actual interest on residual
// outstanding principal. Project debt has its own exact coupon and receipts.
function referenceRate(opening) {
  const { publicDebt, budgetBalance } = opening.native;
  const expense = opening.primaryBalance - budgetBalance;
  return expense > 0 && publicDebt > 0 ? clamp(100 * expense / publicDebt, 0.5, 15) : 3;
}

function principal(sheet, last, projectDebt) {
  const { gdp, publicDebt } = sheet.economy;
  const unchanged = last && publicDebt === last.publicDebt;
  // A loan draw has already established the residual in projectFinanceDebt.
  // Never reconstruct it from the aggregate ratio or charge its principal twice.
  if (projectDebt) {
    const residual = BigInt(projectDebt.otherMinor);
    const total = BigInt(Math.round(gdp * publicDebt));
    return { residual, loans: positive(total - residual) };
  }
  return { residual: unchanged && last.otherMinor != null ? BigInt(last.otherMinor) : shareOfGdp(gdp, publicDebt), loans: 0n };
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

function annualBudget(sheet, opening, debt, pricing, world, country, index) {
  const { gdp, budgetBalance } = sheet.economy;
  const referencePrincipal = shareOfGdp(gdp, pricing.includedDebt);
  const embedded = signed(referencePrincipal * BigInt(Math.round(referenceRate(opening) * 100)), 10000n);
  const interest = signed(debt.residual * BigInt(pricing.rateBps), 10000n);
  const primary = shareOfGdp(gdp, budgetBalance) + embedded;
  const base = shareOfGdp(gdp, opening.revenue);
  // A deliberately extreme surplus in the editor must never create
  // negative ordinary spending or a nonpositive revenue denominator.
  const originalRevenue = primary > base ? primary : base || 1n;
  const allocation = allocateBudget({ world, country, index, gdp, originalRevenue, originalSpending: originalRevenue - primary });
  const balance = allocation.revenue - allocation.ordinary - interest;
  const burden = Number(interest) * 100 / Number(allocation.revenue);
  return { ...allocation, interest, balance, burden, originalRevenue, embedded };
}

// Keep the unpaid fraction of a cent through day boundaries. A negative
// numerator has a negative remainder and carries through a sign reversal.
const accrue = (annual, days, carry = 0) => {
  const numerator = annual * BigInt(days) + BigInt(carry);
  return { cents: numerator / 360n, carry: Number(numerator % 360n) };
};

const status = (burden, defaulted) => defaulted ? "default" : burden >= 40 ? "high" : burden >= 20 ? "elevated" : "low";

export function modernDayFinanceView(world, country, gameDate = null, index = undefined, host = country) {
  const sheet = world?.countryStats?.[country];
  const opening = openingFigures[country];
  if (!supportedWorld(world) || !opening || !supportedSheet(sheet) || !Object.hasOwn(openingFigures, country)) return null;
  const last = world.modernDayFinance?.byPolity?.[country];
  const date = gameDate || last?.date || sheet.continuity?.lastProgressedDate || "2016-01-01";
  if (!isCanonicalGameDate(date)) return null;
  const account = accountsOf(world).accounts.find(row => row.owner === country) ?? openingAccount(country, sheet, date);
  if (!managedPublicAccount(account)) return null;
  const debt = principal(sheet, last, world.projectFinanceDebt?.find(row => row.owner === country));
  const bank = bankFor(world, country);
  const spread = policySpread(country, bank);
  const pricing = review(sheet, opening, debt, date, last, spread);
  const budget = annualBudget(sheet, opening, debt, pricing, world, country, index);
  const revenue = signed(budget.revenue, 12n);
  const ordinary = signed(budget.ordinary, 12n);
  const interest = signed(budget.interest, 12n);
  const outlays = monthlyAllocation(budget.spending, ordinary);
  const schedule = productionSchedule(world, country);
  const construction = constructionForecast(schedule, date);
  const tomorrow = constructionForecast(schedule, date, 1);
  const projects = projectCashPlan(world, country, date, host);
  if (!projects) return null;
  const monthlyProjects = projects.month + projects.service;
  const commitments = construction + monthlyProjects;
  const operating = accrue(budget.balance, 1, last?.carry).cents;
  const daily = operating - tomorrow - projects.day - projects.dailyService;
  const borrowing = positive(-daily - BigInt(account.liquidCashMinor));
  // An explicit balance edit reprices the debt immediately. Keep the
  // coefficients for the editor independent of rounded monthly amounts.
  const quoted = last ? review(sheet, opening, debt, date, { ...last, reprice: true }, spread) : pricing;
  const policy = policyFor(world, country);
  const balanceBasis = {
    baseRevenue: opening.revenue,
    receipts: Number(budget.revenue) / Number(budget.originalRevenue),
    civilian: civil.reduce((sum, k) => sum + policyLines[k][3] * policy[k] / 100, 0),
    commitments: Number(12n * commitments) / sheet.economy.gdp,
    embedded: Number(budget.embedded) / sheet.economy.gdp,
    interest: Number(debt.residual) / sheet.economy.gdp * quoted.rateBps / 10000,
  };
  return {
    cashMinor: account.liquidCashMinor, canEditCash: true, debtMinor: serialize(debt.residual + debt.loans),
    sovereignMinor: serialize(debt.residual),
    posting: last && (last.fromDate || last.projectMinor || last.constructionMinor) ? {
      date: last.date, from: last.fromDate ?? null, projectMinor: last.projectMinor ?? 0,
      constructionMinor: last.constructionMinor ?? 0, borrowedMinor: last.borrowedMinor,
      balanceMinor: last.flowMinor, cashChangeMinor: serialize(BigInt(last.flowMinor) + BigInt(last.borrowedMinor)),
    } : null,
    allocation: {
      projectLimit: projectLimit(world, country),
      operatingMinor: serialize(operating), projectMinor: serialize(projects.month), dailyProjectMinor: serialize(projects.day),
      serviceMinor: serialize(projects.service), dailyServiceMinor: serialize(projects.dailyService), lines: projects.lines,
      income: monthlyAllocation(budget.income, revenue), spending: outlays,
      military: monthlyAllocation(budget.military, BigInt(outlays.defence)), forces: budget.forces,
      constructionMinor: serialize(construction), dailyConstructionMinor: serialize(tomorrow),
      lostCustomsMinor: serialize(signed(budget.lostCustoms, 12n)), recentProjectMinor: last?.projectMinor ?? 0,
    },
    revenueMinor: serialize(revenue), ordinaryExpenditureMinor: serialize(ordinary + commitments),
    expenditureMinor: serialize(ordinary + commitments + interest), interestMinor: serialize(interest),
    balanceMinor: serialize(revenue - ordinary - commitments - interest), dailyBalanceMinor: serialize(daily),
    lastCashChangeMinor: last ? serialize(BigInt(last.flowMinor) + BigInt(last.borrowedMinor)) : null,
    lastBorrowingMinor: last?.borrowedMinor ?? null, lastBalanceMinor: last?.flowMinor ?? null,
    dailyCashChangeMinor: serialize(daily + borrowing), dailyBorrowingMinor: serialize(borrowing),
    balancePercent: Number(budget.balance - 12n * commitments) * 100 / Number(budget.revenue),
    revenuePercentOfGDP: Number(budget.revenue) / sheet.economy.gdp,
    budgetBalance: sheet.economy.budgetBalance, balanceBasis,
    bank: bankOutlook(country, bank, sheet.economy, date, pricing.nextReviewDate, budget.burden, last),
    debtServicePercent: budget.burden, annualRate: pricing.rateBps / 100,
    nextReviewDate: pricing.nextReviewDate, reviewDate: pricing.reviewDate, estimatedRevenue: Boolean(opening.estimatedRevenue),
    risk: status(budget.burden, last?.defaulted), defaulted: Boolean(last?.defaulted),
    defaultDate: last?.defaultDate ?? null,
    recoveryDate: last?.defaulted ? addGameDays(last.defaultDate, 90) : last?.recoveryDate ?? null,
  };
}

// The native patch API and old saves keep their % GDP field. Only a
// deliberate editor change translates the displayed share of revenue.
export function budgetBalanceFromRevenue(view, signedRevenuePercent) {
  if (!view || !Number.isFinite(signedRevenuePercent) || signedRevenuePercent > 100) throw new Error("Invalid budget balance");
  if (signedRevenuePercent === view.balancePercent) return view.budgetBalance;
  // Reverse the same allocation as the ledger. Civilian spending changes
  // with the sliders; below the defence provision only defence remains.
  // Very large surpluses can also lift the original revenue floor.
  const { baseRevenue, receipts, civilian, embedded, interest } = view.balanceBasis;
  const { baseline, delta } = view.allocation.forces;
  const remaining = receipts * (1 - signedRevenuePercent / 100);
  const fixed = interest + (view.balanceBasis.commitments ?? 0);
  const ordinary = remaining * baseRevenue - fixed;
  const floor = Math.max(0, delta);
  let primary;
  if (ordinary < floor) {
    if (remaining <= 0) throw new Error("Invalid budget balance");
    primary = (floor + fixed) / remaining;
  } else if (ordinary < baseline + delta) {
    primary = baseRevenue - (ordinary - delta);
  } else {
    primary = baseRevenue - baseline - (ordinary - baseline - delta) / civilian;
  }
  const native = Number((primary - embedded).toFixed(6));
  if (!Number.isFinite(native) || Math.abs(native) > 1000) throw new Error("Invalid budget balance");
  return native;
}

export function writeModernDayCash(world, country, valueMinor, gameDate) {
  if (!modernDayFinanceView(world, country, gameDate)?.canEditCash || !isCanonicalGameDate(gameDate)) {
    throw new Error("This treasury cannot be edited.");
  }
  const treasury = accountsOf(world);
  const accounts = [...treasury.accounts];
  const i = accounts.findIndex(row => row.owner === country);
  const account = accounts[i] ?? openingAccount(country, world.countryStats[country], gameDate);
  accounts[i < 0 ? accounts.length : i] = { ...account, cashAsOfDate: gameDate, liquidCashMinor: valueMinor };
  world.nationalTreasury = normalizeNationalTreasury({ ...treasury, accounts });
  return true;
}

// Only discretionary purchases and early sovereign repayments go
// through this path. Project contracts retain their own principal.
// Keep the original primary balance and the current quarter's coupon:
// lowering the historical interest allowance would erase the saving.
export function movePublicFunds(world, country, date, cashChange, debtChange = 0n) {
  if (typeof cashChange !== "bigint" || typeof debtChange !== "bigint" || !isCanonicalGameDate(date)) return null;
  if (cashChange >= 0n || (debtChange !== 0n && debtChange !== cashChange)) return null;
  const before = modernDayFinanceView(world, country, date);
  const old = world.modernDayFinance;
  const last = old?.byPolity?.[country];
  const account = accountsOf(world).accounts.find(row => row.owner === country);
  if (!before?.canEditCash || (world.polityOverrides?.[country]?.status ?? "active") !== "active"
      || (last && compareGameDates(last.date, date) > 0) || (account && compareGameDates(account.cashAsOfDate, date) > 0)) return null;
  const cash = BigInt(before.cashMinor) + cashChange;
  if (cash < 0n || cash > maxCash) return null;
  const draft = { ...world };
  if (cashChange) writeModernDayCash(draft, country, serialize(cash), date);
  if (!debtChange) return draft;
  const sheet = world.countryStats[country];
  const { gdp, budgetBalance } = sheet.economy;
  const contract = world.projectFinanceDebt?.find(row => row.owner === country);
  const debt = principal(sheet, last, contract);
  const outstanding = debt.residual + debtChange;
  const total = outstanding + debt.loans;
  if (outstanding < 0n || total > BigInt(gdp) * 1000n) return null;
  const publicDebt = Number(total) / gdp;
  const pricing = review(sheet, openingFigures[country], debt, date, last, policySpread(country, bankFor(world, country)));
  const next = { ...sheet, economy: { ...sheet.economy, publicDebt } };
  const entry = {
    carry: 0, flowMinor: 0, borrowedMinor: 0, reliefMinor: 0, defaulted: false,
    ...last, ...pricing, date, publicDebt, gdp, budgetBalance,
  };
  delete entry.reprice;
  if (contract) {
    draft.projectFinanceDebt = world.projectFinanceDebt.map(row => row === contract
      ? { ...row, otherMinor: serialize(outstanding) } : row);
    delete entry.otherMinor;
  } else entry.otherMinor = serialize(outstanding);
  draft.countryStats = { ...world.countryStats, [country]: next };
  draft.modernDayFinance = { ...old, version: 1, byPolity: { ...old?.byPolity, [country]: entry } };
  return draft;
}

export function modernDayFinanceEvents(world, date, fromDate = null) {
  const within = day => day && (fromDate ? compareGameDates(day, fromDate) > 0 && compareGameDates(day, date) <= 0 : day === date);
  const events = [];
  for (const [country, state] of Object.entries(world?.modernDayFinance?.byPolity ?? {})) {
    if (within(state.defaultDate)) events.push({ country, type: "default", date: state.defaultDate });
    if (within(state.recoveryDate)) events.push({ country, type: "recovery", date: state.recoveryDate });
  }
  return events.sort((a, b) => compareGameDates(a.date, b.date));
}

// The Projects clock already separates principal financed by a draw
// from costs paid out of the ordinary budget. Only the latter and actual
// service receipts can reduce uncommitted cash.
const projectCharges = (spending, from, to) => {
  const sums = new Map();
  if (spending?.fromDate !== from || spending.toDate !== to || spending.accountingUnit !== NATIONAL_TREASURY_UNIT) return sums;
  const add = (owner, amount) => sums.set(owner, (sums.get(owner) ?? 0n) + amount);
  for (const row of spending.projectCosts) add(row.owner, BigInt(row.ordinaryMinor));
  for (const row of spending.debtService) add(row.owner, BigInt(row.interestMinor) + BigInt(row.principalMinor));
  return sums;
};

function effects(sheet, crisis) {
  const reputation = sheet.indices?.internationalReputation ?? 50;
  return {
    ...sheet,
    stability: clamp((sheet.stability ?? 50) + (crisis ? -12 : 3), 0, 100),
    indices: { ...sheet.indices, internationalReputation: clamp(reputation + (crisis ? -15 : 3), 0, 100) },
    economy: crisis ? {
      ...sheet.economy,
      gdpGrowth: clamp((sheet.economy.gdpGrowth ?? 2) - 4, -99, 100),
      inflation: clamp((sheet.economy.inflation ?? 2) + 6, -100, 1000),
    } : sheet.economy,
  };
}

function settle({ world, country, index, sheet, opening, debt, account, from, to, projectCost, construction, last, openingSheet, bank, automatic }) {
  const spending = projectCost + construction;
  const pricing = review(openingSheet, opening, debt, from, last, policySpread(country, bank));
  const budget = annualBudget(openingSheet, opening, debt, pricing, world, country, index);
  const days = diffGameDays(from, to);
  const net = accrue(budget.balance, days, last?.carry);
  const openingCash = BigInt(account.liquidCashMinor);
  const available = openingCash + net.cents - spending;
  const borrowed = positive(-available);
  const cash = positive(available);
  if (cash > maxCash) throw new Error("Treasury: cash exceeds the supported account range.");
  let outstanding = debt.residual + borrowed;
  let defaultDate = last?.defaultDate ?? null;
  let recoveryDate = last?.recoveryDate ?? null;
  let defaulted = Boolean(last?.defaulted);
  let changed = sheet;
  // Only unsecured sovereign borrowing can be restructured. A distressed
  // borrower remains in default for at least 90 days. External contract
  // principal, project repayments and the Treasury journal stay intact.
  const ceiling = positive(BigInt(sheet.economy.gdp) * 1000n - debt.loans);
  const insolvent = (borrowed > 0n && budget.burden >= 55) || outstanding > ceiling;
  if (!defaulted && insolvent) {
    defaulted = true;
    defaultDate = to;
    recoveryDate = null;
    changed = effects(sheet, true);
    // Size relief so the surviving claim can be serviced at the current
    // coupon using at most one quarter of annual revenue.
    outstanding = minimum(outstanding * 65n / 100n, budget.revenue * 2500n / BigInt(pricing.rateBps));
  } else if (defaulted && !insolvent && budget.burden <= 35 && diffGameDays(defaultDate, to) >= 90) {
    defaulted = false;
    recoveryDate = to;
    changed = effects(sheet, false);
  }
  const closingDebt = minimum(outstanding, ceiling);
  const publicDebt = Number(closingDebt + debt.loans) / changed.economy.gdp;
  const accrued = accruePolicy(last?.accrued, bank.rate, days);
  const quarter = to === pricing.nextReviewDate
    ? reviewBank(changed.economy, bank, accrued, to, budget.burden, last?.effects) : null;
  const decision = quarter && automatic && bank.rate !== quarter.automaticRate
    ? { date: to, from: bank.rate, to: quarter.automaticRate } : null;
  const state = {
    ...((decision ?? last?.rateDecision) && { rateDecision: decision ?? last.rateDecision }),
    ...(quarter ? { effects: quarter.effects } : { accrued, ...(last?.effects && { effects: last.effects }) }),
    ...pricing, fromDate: from, date: to, publicDebt, gdp: changed.economy.gdp, budgetBalance: changed.economy.budgetBalance,
    defenceReference: budget.forces.reference,
    ...(projectCost ? { projectMinor: serialize(projectCost) } : {}),
    ...(construction ? { constructionMinor: serialize(construction) } : {}),
    carry: net.carry, defaulted, defaultDate, recoveryDate,
    ...(changed !== sheet && { reprice: true }),
    // Compact, dated last posting. Reconcile cash and principal without
    // storing a second running balance or appending 202 records each day.
    flowMinor: serialize(net.cents - spending), borrowedMinor: serialize(borrowed),
    reliefMinor: serialize(debt.residual + borrowed - closingDebt),
  };
  return {
    sheet: { ...changed, economy: { ...(quarter?.economy ?? changed.economy), publicDebt } },
    bank: decision ? { ...bank, rate: decision.to } : bank,
    account: { ...account, liquidCashMinor: serialize(cash), cashAsOfDate: to },
    state, residual: closingDebt,
  };
}

// A skip supplies the opening and closing war ledgers. Reconstruct only
// the dates that change a country's wartime costs. Overlapping wars pay
// one mobilisation charge, and a ceasefire stops it just like peace.
function wartimePeriods(index, before, world, from, to) {
  const prior = new Map((before?.wars ?? []).filter(w => w.id).map(w => [w.id, w]));
  const members = war => new Set([...(war?.sideA ?? []), ...(war?.sideB ?? [])].map(index.keyOf));
  const active = war => war && (war.status ?? "active") === "active";
  const periods = new Map();
  const add = (key, start, end) => {
    if (compareGameDates(start, from) < 0) start = from;
    if (compareGameDates(end, to) > 0) end = to;
    if (compareGameDates(start, end) >= 0) return;
    if (!periods.has(key)) periods.set(key, []);
    periods.get(key).push({ start, end });
  };
  for (const war of world.wars ?? []) {
    const old = prior.get(war.id);
    const start = isCanonicalGameDate(war.startedDate) ? war.startedDate : from;
    const change = isCanonicalGameDate(war.lastUpdatedDate) ? war.lastUpdatedDate : start;
    const end = isCanonicalGameDate(war.endedDate) ? war.endedDate : change;
    const now = members(war);
    const then = active(old) ? members(old) : new Set();
    if (active(war)) {
      for (const key of now) add(key, old && !then.has(key) ? change : start, to);
      for (const key of then) if (!now.has(key)) add(key, from, change);
    } else if (active(old)) {
      for (const key of then) add(key, from, end);
    } else if (!old && isCanonicalGameDate(war.startedDate)) {
      // A war can both start and end within this single skip.
      for (const key of now) add(key, start, end);
    }
  }
  for (const [key, spans] of periods) {
    const merged = [];
    for (const span of spans.sort((a, b) => compareGameDates(a.start, b.start))) {
      const last = merged.at(-1);
      if (!last || compareGameDates(last.end, span.start) < 0) merged.push(span);
      else if (compareGameDates(span.end, last.end) > 0) last.end = span.end;
    }
    periods.set(key, merged);
  }
  return periods;
}

// A single stock Treasury writer runs after the project engine. It does
// not participate in authored settlement, reviewed accounts, or custom
// scenarios. The caller has already checked the scenario ID and start date.
export function advanceModernDayFinance({ world, before, game, fromDate, toDate, projectSpending, advanced,
  constructionSource = before ?? world }) {
  if (!supportedWorld(world) || !isCanonicalGameDate(fromDate) || !isCanonicalGameDate(toDate)
    || !(diffGameDays(fromDate, toDate) > 0)) return world;
  const treasury = accountsOf(world);
  const accounts = new Map(treasury.accounts.map(row => [row.owner, row]));
  const projectDebt = new Map((world.projectFinanceDebt ?? []).map(row => [row.owner, row]));
  const byPolity = { ...world.modernDayFinance?.byPolity };
  let banks = world.modernDayFinance?.banks;
  const players = new Set(humanCountriesOf(game));
  const stats = { ...world.countryStats };
  const index = defenceIndex(world);
  const calendar = !advanced && diffGameDays(fromDate, toDate) > 1
    ? wartimePeriods(index, before, world, fromDate, toDate) : null;
  const expenses = projectCharges(projectSpending, fromDate, toDate);
  const reputation = { ...world.internationalReputation };
  let changed = false, reputationChanged = false;
  for (const country of advanced ?? Object.keys(stats)) {
    const opening = openingFigures[country];
    let sheet = stats[country];
    if (!opening || !supportedSheet(sheet) || (world.polityOverrides?.[country]?.status ?? "active") !== "active") continue;
    let last = byPolity[country];
    if (last && compareGameDates(last.date, toDate) >= 0) continue;
    let account = accounts.get(country) ?? openingAccount(country, sheet, fromDate);
    if (!managedPublicAccount(account) || compareGameDates(account.cashAsOfDate, toDate) >= 0) continue;
    let from = last && compareGameDates(last.date, fromDate) > 0 ? last.date : fromDate;
    if (compareGameDates(account.cashAsOfDate, from) > 0) from = account.cashAsOfDate;
    // Delivery has already moved finished orders to history in the
    // closing world. Use the opening schedule, including its final day.
    const schedule = productionSchedule(constructionSource, country).filter(row => row.billing === "daily");
    const project = projectDebt.get(country);
    // On the continuous clock the opening sheet includes the accepted
    // events but precedes automatic GDP growth. Use it for this day's flow.
    const prior = before?.countryStats?.[country];
    let openingSheet = advanced && supportedSheet(prior) ? prior : sheet;
    let debt = principal(openingSheet, last, project);
    let bank = bankFor(world, country);
    const automatic = bank.automatic || (players.size > 0 && !players.has(country));
    // On regular skips split only at rate reviews and changes of war
    // status. The continuous clock already has the day's active ledger.
    const key = index.keyOf(country);
    const spans = calendar?.get(key) ?? [];
    let cursor = 0;
    while (compareGameDates(from, toDate) < 0) {
      const quarter = last && compareGameDates(last.nextReviewDate, from) > 0 ? last.nextReviewDate : nextQuarter(from);
      if (!quarter || compareGameDates(quarter, from) <= 0) throw new Error("Invalid fiscal quarter.");
      let to = compareGameDates(quarter, toDate) < 0 ? quarter : toDate;
      let periodIndex = index;
      if (calendar) {
        while (spans[cursor] && compareGameDates(spans[cursor].end, from) <= 0) cursor++;
        const span = spans[cursor];
        const fighting = Boolean(span && compareGameDates(span.start, from) <= 0);
        const boundary = fighting ? span.end : span?.start;
        if (boundary && compareGameDates(boundary, to) < 0) to = boundary;
        if (fighting !== index.war.has(key)) periodIndex = { ...index, war: new Set(fighting ? [key] : []) };
      }
      for (const row of schedule) {
        if (compareGameDates(row.due, from) > 0 && compareGameDates(row.due, to) < 0) to = row.due;
      }
      const construction = constructionCharge(schedule, from, to);
      const projectCost = to === toDate ? expenses.get(country) ?? 0n : 0n;
      const result = settle({ world, country, index: periodIndex, sheet, opening, debt, account,
        from, to, projectCost, construction, last, openingSheet, bank, automatic });
      if (result.bank !== bank) {
        bank = result.bank;
        if (banks === world.modernDayFinance?.banks) banks = { ...banks };
        banks[country] = bank;
      }
      if (sheet.indices !== result.sheet.indices) {
        reputation[country] = result.sheet.indices.internationalReputation;
        reputationChanged = true;
      }
      sheet = result.sheet;
      openingSheet = sheet;
      account = result.account;
      debt = { ...debt, residual: result.residual };
      last = result.state;
      from = to;
    }
    if (project) projectDebt.set(country, { ...project, otherMinor: serialize(debt.residual) });
    else last.otherMinor = serialize(debt.residual);
    byPolity[country] = last;
    accounts.set(country, account);
    stats[country] = sheet;
    changed = true;
  }
  if (!changed) return world;
  return {
    ...world, countryStats: stats, modernDayFinance: { ...world.modernDayFinance, version: 1, byPolity, ...(banks && { banks }) },
    nationalTreasury: { ...treasury, accounts: [...accounts.values()] },
    ...(reputationChanged && { internationalReputation: reputation }),
    ...(projectDebt.size && { projectFinanceDebt: [...projectDebt.values()] }),
  };
}
