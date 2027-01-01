/*! Open Historia — Modern Day public finances, AGPL-3.0-or-later (see LICENSE). */
import { investmentIncome } from "./investmentBook.js";
import { investmentForecast } from "./investmentCalendar.js";
import { emergencyControl, priceTrade, withTradeRates } from "./modernDayTrade.js";
import { openingName } from "./modernDayNames.js";
import { dailyRepayment, repaymentPolicy } from "./debtRepayment.js";
import { emptyPayment, peaceObligations } from "./peacePayments.js";
import { paymentOpening } from "./unionEconomy.js";
import { accrueSecurity } from "./securityFunding.js";
import { civil, monthlyAllocation, policyLines } from "./budgetPolicy.js";
import { managedPublicAccount, openingAccountId, projectLimit } from "./projectAllowance.js";
import { projectCashPlan } from "./projectEngine.js";
import { factoryEstimate } from "./industryForecast.js";
import { employmentTarget, factoryStaffing } from "./factoryEmployment.js";
import { industrialJobs, postProduction, productionCalendar } from "./industryProduct.js";
import { productionBill } from "./industry.js";
import { constructionCharge, constructionForecast, productionSchedule } from "./constructionBilling.js";
import { labourPool, employment } from "./workforce.js";
import { cycleOf } from "./businessCycle.js";
import { advanceMarket, marketLevels, worksCapacity } from "./domesticMarket.js";
import { accruePolicy, bankFor, bankOutlook, openingRate, policySpread, reviewBank } from "./monetaryPolicy.js";
import { humanCountriesOf } from "./humanPolities.js";
import { defenceIndex } from "./defenceBudget.js";
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { addGameDays, addGameMonths, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { accrue, accrueOperatingBalance, annualBudget, clamp, fiscalOpening, nextQuarter, paymentCalendar, positive, principal, review, signed, supportedSheet, supportedWorld } from "./operatingBudget.js";
import { NATIONAL_TREASURY_UNIT, NATIONAL_TREASURY_VERSION, normalizeNationalTreasury } from "./nationalTreasury.js";

// Rates are annual. Like national Treasury receipts, a fiscal month is 30
// days, with twelve months per year. Cash is held in one place only, the
// native account. Principal is independent of the GDP denominator.
const minimum = (a, b) => a < b ? a : b;
const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
const serialize = n => n > maxSafe || n < -maxSafe ? n.toString() : Number(n);
const maxCash = 10n ** 30n - 1n;
export { managedPublicAccount };
const openingAccount = (owner, sheet, date) => ({
  owner, cashAsOfDate: date, liquidCashMinor: sheet.economy.budgetBalance > 0 ? 10000 : 0,
  source: { kind: "scenario", id: openingAccountId + owner },
});
const accountsOf = world => world.nationalTreasury ?? {
  version: NATIONAL_TREASURY_VERSION, accountingUnit: NATIONAL_TREASURY_UNIT, accounts: [],
};
function localConditions(world, country, sheet, budget, bank, defaulted) {
  return { sheet, pool: labourPool(world, country, sheet, budget.forces), policy: budget.policy, forces: budget.forces, burden: budget.burden, defaulted,
    rateChange: bank.rate - openingRate(openingName(world, country)), trade: world.modernDayTrade?.effects?.[country] };
}

// Full calendar year from the first missed payment, not a financial
// 360-day accrual period. Feb 29 reaches Feb 28 the following year.
export function debtGrace(state, date) {
  const start = state?.distressDate;
  if (state?.defaulted || !isCanonicalGameDate(start) || !isCanonicalGameDate(date) || compareGameDates(start, date) > 0) return null;
  const deadline = addGameMonths(start, 12);
  if (!deadline) return null;
  const duration = diffGameDays(start, deadline);
  return { start, deadline, duration, remaining: Math.max(0, diffGameDays(date, deadline)) };
}

const debtCeiling = (gdp, loans) => positive(BigInt(gdp) * 1000n - loans);
const inDistress = (budget, borrowing, principal, ceiling) =>
  (borrowing > 0n && budget.interest * 100n >= 55n * budget.revenue) || principal > ceiling;

function fiscalPosting(last) {
  if (!last || !(last.fromDate || last.projectMinor || last.constructionMinor)) return null;
  const balance = BigInt(last.flowMinor) - BigInt(last.capitalReturnedMinor ?? 0);
  const operating = balance + BigInt(last.paidMinor ?? 0) + BigInt(last.projectMinor ?? 0) +
    BigInt(last.constructionMinor ?? 0) + BigInt(last.productionMinor ?? 0) -
    BigInt(last.receivedMinor ?? 0) - BigInt(last.investmentIncomeMinor ?? 0);
  return {
    date: last.date, from: last.fromDate ?? null, operatingMinor: serialize(operating), projectMinor: last.projectMinor ?? 0,
    paymentsInMinor: last.receivedMinor ?? 0, paymentsOutMinor: last.paidMinor ?? 0,
    constructionMinor: last.constructionMinor ?? 0, borrowedMinor: last.borrowedMinor,
    ...(last.productionMinor && { productionMinor: last.productionMinor }),
    investmentIncomeMinor: last.investmentIncomeMinor ?? 0, capitalReturnedMinor: last.capitalReturnedMinor ?? 0,
    balanceMinor: serialize(balance), repaidMinor: last.repaidMinor ?? 0,
    cashChangeMinor: serialize(BigInt(last.flowMinor) + BigInt(last.borrowedMinor) - BigInt(last.repaidMinor ?? 0)),
  };
}

export function modernDayFinanceView(world, country, gameDate = null, index = undefined, host = country) {
  const sheet = world?.countryStats?.[country];
  const opening = fiscalOpening(world, country);
  if (!supportedWorld(world) || !opening || !supportedSheet(sheet) || !Object.hasOwn(openingFigures, openingName(world, country))) return null;
  const last = world.modernDayFinance?.byPolity?.[country];
  const date = gameDate || last?.date || sheet.continuity?.lastProgressedDate || "2016-01-01";
  if (!isCanonicalGameDate(date)) return null;
  const account = accountsOf(world).accounts.find(row => row.owner === country) ?? openingAccount(country, sheet, date);
  if (!managedPublicAccount(account)) return null;
  const debt = principal(sheet, last, world.projectFinanceDebt?.find(row => row.owner === country));
  const bank = bankFor(world, country);
  const spread = policySpread(openingName(world, country), bank);
  const pricing = review(sheet, opening, debt, date, last, spread);
  const budget = annualBudget(sheet, opening, debt, pricing, world, country, index);
  const taxRevenue = signed(budget.revenue, 12n);
  const ordinary = signed(budget.ordinary, 12n);
  const outlays = monthlyAllocation(budget.spending, ordinary);
  const schedule = productionSchedule(world, country);
  const construction = constructionForecast(schedule, date);
  const tomorrow = constructionForecast(schedule, date, 1);
  const orders = factoryEstimate(world, country, date);
  const production = orders?.costs;
  const dayProduction = production?.get(addGameDays(date, 1)) ?? 0n;
  const monthProduction = production ? [...production.values()].reduce((a, b) => a + b, 0n) : 0n;
  const projects = projectCashPlan(world, country, date, host);
  if (!projects) return null;
  const monthlyProjects = projects.month + projects.service;
  const peace = paymentCalendar(world, date, index, { focus: country });
  let first = emptyPayment();
  const instalments = [];
  if (peace) {
    for (let day = 1; day <= 30; day++) {
      const due = addGameDays(date, day);
      const payments = peace.step(due, new Map([[country, projects.serviceByDate?.get(due) ?? 0n]]));
      const row = payments.get(country);
      if (day === 1 && row) first = row;
      if (row) instalments[day - 1] = row.paid - row.received;
    }
  }
  const treaty = peace?.totals.get(country) ?? emptyPayment();
  const obligations = peaceObligations(world, country);
  const overdue = direction => serialize(obligations.reduce((total, row) =>
    total + (row.direction === direction ? BigInt(row.arrearsMinor) : 0n), 0n));
  const through = addGameDays(date, 30);
  const receipts = investmentForecast(world, country, date, through);
  const distributions = [];
  let profit = 0n, returned = 0n;
  if (receipts) for (const [due, row] of receipts) {
    profit += row.revenue;
    returned += row.principal;
    distributions.push({ date: due, incomeMinor: serialize(row.revenue), capitalMinor: serialize(row.principal) });
  }
  const transfer = receipts?.get(addGameDays(date, 1));
  const dayProfit = transfer?.revenue ?? 0n, dayCapital = transfer?.principal ?? 0n;
  const inflows = treaty.received + profit;
  const revenue = taxRevenue + inflows;
  const commitments = construction + monthProduction + monthlyProjects + treaty.paid;
  const operating = accrue(budget.balance, 1, last?.carry).cents;
  const daily = operating + first.received + dayProfit - first.paid - tomorrow - dayProduction - projects.day - projects.dailyService;
  const borrowing = positive(-daily - dayCapital - BigInt(account.liquidCashMinor));
  const repayment = repaymentPolicy(world, country);
  const automatic = dailyRepayment(repayment, debt.residual, daily, last?.repaymentCarry).paid;
  // The monthly spending figure includes tomorrow's bill only once.
  // Use its real due date when projecting interest. A construction loan
  // is never charged before cash has actually run out.
  let plan;
  if (commitments || inflows || returned || (repayment.enabled && debt.residual > 0n)) {
    const bills = [], capital = [];
    let prior = date;
    for (let day = 0; day < 30; day++) {
      const due = addGameDays(prior, 1);
      if (!due) return null;
      const payment = receipts?.get(due);
      if (payment?.principal) capital[day] = payment.principal;
      bills.push(constructionCharge(schedule, prior, due) + (production?.get(due) ?? 0n) + (projects.costByDate?.get(due) ?? 0n)
        + (projects.serviceByDate?.get(due) ?? 0n) + (instalments[day] ?? 0n) - (payment?.revenue ?? 0n));
      prior = due;
    }
    plan = { bills, capital, repayment, credit: last?.repaymentCarry };
  }
  const cash = BigInt(account.liquidCashMinor);
  const projection = accrueOperatingBalance(budget, 30, last?.carry, debt.residual, pricing.rateBps, cash, plan);
  const interest = projection.interest ?? signed(budget.interest, 12n);
  const projectedBalance = revenue - ordinary - commitments - interest;
  const posting = fiscalPosting(last);
  const lastChange = posting?.cashChangeMinor ?? (last && serialize(BigInt(last.flowMinor) + BigInt(last.borrowedMinor) - BigInt(last.repaidMinor ?? 0)));
  // Daily fiscal carry, rather than a sum of rounded monthly budget lines,
  // determines the actual change of cash. Principal is a capital flow.
  const cashBalance = projection.cents + inflows - commitments;
  const borrowed = projection.borrowed ?? 0n, repaid = projection.repaid ?? 0n;
  // An explicit balance edit reprices the debt immediately. Keep the
  // coefficients for the editor independent of rounded monthly amounts.
  const quoted = last ? review(sheet, opening, debt, date, { ...last, reprice: true }, spread) : pricing;
  const policy = budget.policy;
  const days = diffGameDays(date, pricing.nextReviewDate);
  const local = localConditions(world, country, sheet, budget, bank, last?.defaulted);
  local.review = pricing.nextReviewDate;
  const jobs = local.pool && industrialJobs(world, country, sheet);
  if (jobs) local.vacancies = employmentTarget(jobs.basis, jobs.product, local.pool);
  // Use known commitments and the operating ledger for interest up
  // to the next review, without changing today's recorded principal.
  if (!last?.defaulted && !last?.distressDate && (plan || budget.balance < 0n)) {
    local.burdens = accrueOperatingBalance(budget, days, last?.carry, debt.residual, pricing.rateBps, cash, plan).burdens;
  }
  const outlook = bankOutlook(openingName(world, country), bank, sheet.economy, date, pricing.nextReviewDate,
    local.burdens?.at(-1) ?? budget.burden, last);
  const forecast = advanceMarket(last?.market, local, days, outlook.projection);
  const currentJobs = employment(local.pool, sheet.economy, last?.market);
  const futureJobs = employment(local.pool, forecast.economy, forecast.market);
  const staffing = staff => factoryStaffing({ ...jobs, available: staff.industry }, jobs.product, jobs.capacity);
  const later = annualBudget(sheet, opening, debt, pricing, world, country, index, forecast.market);
  const balanceBasis = {
    baseRevenue: opening.revenue,
    receipts: Number(budget.revenue + 12n * inflows) / Number(budget.originalRevenue),
    civilian: civil.reduce((sum, k) => sum + policyLines[k][3] * policy[k] / 100, 0),
    commitments: Number(12n * commitments) / sheet.economy.gdp,
    embedded: Number(budget.embedded) / sheet.economy.gdp,
    interest: Number(debt.residual) / sheet.economy.gdp * quoted.rateBps / 10000,
  };
  return {
    cashMinor: account.liquidCashMinor, canEditCash: true, debtMinor: serialize(debt.residual + debt.loans),
    sovereignMinor: serialize(debt.residual), repayment, dailyRepaymentMinor: serialize(automatic),
    posting,
    cashProjection: {
      through, balanceMinor: serialize(cashBalance), capitalReturnedMinor: serialize(returned),
      borrowedMinor: serialize(borrowed), repaidMinor: serialize(repaid), distributions,
      ...(projection.firstBorrowDay && { firstBorrowDate: addGameDays(date, projection.firstBorrowDay) }),
      closingMinor: serialize(cash + cashBalance + returned + borrowed - repaid),
    },
    allocation: {
      projectLimit: projectLimit(world, country),
      ...(projects.surplus !== undefined && { surplusMinor: serialize(projects.surplus),
        dailySurplusMinor: serialize(projects.dailySurplus) }),
      operatingMinor: serialize(operating), projectMinor: serialize(projects.month), dailyProjectMinor: serialize(projects.day),
      serviceMinor: serialize(projects.service), dailyServiceMinor: serialize(projects.dailyService), lines: projects.lines,
      income: monthlyAllocation(budget.income, taxRevenue), spending: outlays,
      paymentsInMinor: serialize(treaty.received), paymentsOutMinor: serialize(treaty.paid),
      investmentIncomeMinor: serialize(profit), dayInvestmentIncomeMinor: serialize(dayProfit), dayCapitalReturnedMinor: serialize(dayCapital),
      dayInMinor: serialize(first.received), dayOutMinor: serialize(first.paid),
      overdueInMinor: overdue("receivable"), overdueOutMinor: overdue("payable"),
      military: monthlyAllocation(budget.military, BigInt(outlays.defence)), forces: budget.forces,
      constructionMinor: serialize(construction), dailyConstructionMinor: serialize(tomorrow),
      ...(orders?.plan && { factoryPlan: orders.plan }),
      ...(monthProduction > 0n && { productionMinor: serialize(monthProduction), dailyProductionMinor: serialize(dayProduction) }),
      ...(budget.tradeTax && { tradeTaxMinor: serialize(signed(budget.tradeTax, 12n)) }),
      lostCustomsMinor: serialize(signed(budget.lostCustoms, 12n)), recentProjectMinor: last?.projectMinor ?? 0,
    },
    revenueMinor: serialize(revenue), ordinaryExpenditureMinor: serialize(ordinary + commitments),
    expenditureMinor: serialize(ordinary + commitments + interest), interestMinor: serialize(interest),
    balanceMinor: serialize(projectedBalance), dailyBalanceMinor: serialize(daily),
    forecastBalancePercent: Number(projectedBalance) * 100 / Math.max(1, Number(revenue)),
    lastCashChangeMinor: lastChange ?? null,
    lastBorrowingMinor: last?.borrowedMinor ?? null, lastBalanceMinor: posting?.balanceMinor ?? last?.flowMinor ?? null,
    dailyCashChangeMinor: serialize(daily + dayCapital + borrowing - automatic), dailyBorrowingMinor: serialize(borrowing),
    balancePercent: Number(budget.balance + 12n * (inflows - commitments)) * 100 /
      Number(budget.revenue + 12n * inflows),
    revenuePercentOfGDP: Number(budget.revenue + 12n * inflows) / sheet.economy.gdp,
    budgetBalance: sheet.economy.budgetBalance, balanceBasis,
    bank: { ...outlook, projection: forecast.economy },
    ...(local.pool && { workforce: {
      current: currentJobs, projection: futureJobs,
      ...(jobs && { staffing: staffing(currentJobs), projectedStaffing: staffing(futureJobs) }),
    } }),
    market: {
      ...(local.pool && { cycle: cycleOf(last?.market), projectedCycle: cycleOf(forecast.market) }),
      current: marketLevels(last?.market), projection: forecast.market.levels, stability: forecast.stability,
      capacity: worksCapacity(last?.market), nextCapacity: worksCapacity(forecast.market),
      monthlyImpactMinor: serialize(signed(budget.marketRevenue, 12n)),
      nextImpactMinor: serialize(signed(later.marketRevenue, 12n)),
    },
    debtServicePercent: budget.burden, annualRate: pricing.rateBps / 100,
    nextReviewDate: pricing.nextReviewDate, reviewDate: pricing.reviewDate, estimatedRevenue: Boolean(opening.estimatedRevenue),
    debtRatio: Number(debt.residual + debt.loans) / sheet.economy.gdp,
    grace: debtGrace(last, date),
    willStabilize: Boolean(last?.distressDate && !last.defaulted &&
      !inDistress(budget, borrowing, debt.residual + borrowing - automatic, debtCeiling(sheet.economy.gdp, debt.loans))),
    defaulted: Boolean(last?.defaulted),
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
  if (outstanding < 0n) return null;
  const recorded = minimum(outstanding, debtCeiling(gdp, debt.loans));
  const publicDebt = Number(recorded + debt.loans) / gdp;
  const pricing = review(sheet, fiscalOpening(world, country), debt, date, last, policySpread(openingName(world, country), bankFor(world, country)));
  const next = { ...sheet, economy: { ...sheet.economy, publicDebt } };
  const entry = {
    carry: 0, flowMinor: 0, borrowedMinor: 0, reliefMinor: 0, defaulted: false,
    ...last, ...pricing, date, publicDebt, gdp, budgetBalance,
  };
  delete entry.reprice;
  if (outstanding > recorded) entry.excessMinor = serialize(outstanding - recorded);
  else delete entry.excessMinor;
  if (contract) {
    draft.projectFinanceDebt = world.projectFinanceDebt.map(row => row === contract
      ? { ...row, otherMinor: serialize(recorded) } : row);
    delete entry.otherMinor;
  } else entry.otherMinor = serialize(recorded);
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

// Retain the dates of mandatory loan servicing during a multi-day skip.
// These amounts already appear in projectCharges and are not debited again.
function projectServiceByDay(before, after, spending, from, to) {
  const byDay = new Map();
  if (!spending?.debtService?.length || spending.fromDate !== from || spending.toDate !== to ||
      spending.accountingUnit !== NATIONAL_TREASURY_UNIT) return byDay;
  const add = (day, owner, amount) => {
    if (!byDay.has(day)) byDay.set(day, new Map());
    const row = byDay.get(day);
    row.set(owner, (row.get(owner) ?? 0n) + amount);
  };
  const receipts = after.projectFinance?.receipts ?? [];
  const borrowers = new Map(receipts.filter(r => r.type === "authorize").map(r => [r.facilityId, r.borrower]));
  const due = new Map(spending.debtService.map(r => [r.owner, BigInt(r.interestMinor) + BigInt(r.principalMinor)]));
  for (const row of receipts.slice(before?.projectFinance?.receipts?.length ?? 0)) {
    if (row.type !== "service" || row.date <= from || row.date > to) continue;
    const owner = borrowers.get(row.facilityId);
    const amount = BigInt(row.interestMinor) + BigInt(row.principalMinor);
    if (!due.has(owner) || amount > due.get(owner)) continue;
    add(row.date, owner, amount);
    due.set(owner, due.get(owner) - amount);
  }
  for (const [owner, amount] of due) if (amount) add(to, owner, amount);
  return byDay;
}

// Spending totals are authoritative. Day-level receipts locate the
// payments inside a skip, including a country's first day without cash.
// Old receipts without a date retain the previous end-of-turn posting.
function datedFlows(totals, services, projects, from, to) {
  const ledger = new Map(), remaining = new Map(totals);
  const account = name => {
    if (!ledger.has(name)) ledger.set(name, new Map());
    return ledger.get(name);
  };
  const charge = (date, name, amount) => {
    if (!isCanonicalGameDate(date) || date <= from || date > to || amount <= 0n || amount > (remaining.get(name) ?? 0n)) return;
    const days = account(name);
    const row = days.get(date) ?? { cost: 0n };
    row.cost += amount;
    days.set(date, row);
    remaining.set(name, remaining.get(name) - amount);
  };
  for (const [date, byCountry] of services) for (const [name, cost] of byCountry) charge(date, name, cost);
  for (const row of projects ?? []) charge(row.date, row.owner, BigInt(row.paidMinor) - BigInt(row.loanFundedMinor));
  for (const [name, cost] of remaining) if (cost > 0n) charge(to, name, cost);
  return {
    add(date, payments) {
      for (const [name, payment] of payments) {
        const days = account(name);
        days.set(date, { ...days.get(date), payment });
      }
    },
    period(name, start, end) {
      const days = ledger.get(name);
      if (!days) return {};
      if (diffGameDays(start, end) === 1) return days.get(end) ?? {};
      let cost = 0n, payment;
      for (const [date, row] of days) {
        if (date <= start || date > end) continue;
        cost += row.cost ?? 0n;
        if (row.payment) {
          payment ??= emptyPayment();
          payment.paid += row.payment.paid;
          payment.received += row.payment.received;
          if (date === end) payment.arrears += row.payment.arrears;
        }
      }
      return { cost, payment };
    },
  };
}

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

function settle({ world, country, index, sheet, opening, debt, account, from, to, projectCost, construction, production, last, openingSheet, bank, automatic, payment, investment, plantPlan }) {
  const spending = projectCost + construction + production + (payment ? payment.paid - payment.received : 0n) -
    (investment ? investment.revenue + investment.principal : 0n);
  const pricing = review(openingSheet, opening, debt, from, last, policySpread(openingName(world, country), bank));
  const budget = annualBudget(openingSheet, opening, debt, pricing, world, country, index, last?.market);
  const days = diffGameDays(from, to);
  const openingCash = BigInt(account.liquidCashMinor);
  const policy = repaymentPolicy(world, country);
  const net = accrueOperatingBalance(budget, days, last?.carry, debt.residual, pricing.rateBps, openingCash);
  const available = openingCash + net.cents - spending;
  const borrowed = positive(-available);
  const repayment = dailyRepayment(policy, debt.residual, net.cents - spending - (investment?.principal || 0n), last?.repaymentCarry);
  const cash = positive(available) - repayment.paid;
  if (cash > maxCash) throw new Error("Treasury: cash exceeds the supported account range.");
  let outstanding = debt.residual + borrowed - repayment.paid;
  let defaultDate = last?.defaultDate ?? null;
  let recoveryDate = last?.recoveryDate ?? null;
  let defaulted = Boolean(last?.defaulted);
  let changed = sheet;
  // Only unsecured sovereign borrowing can be restructured. A distressed
  // borrower remains in default for at least 90 days. External contract
  // principal, project repayments and the Treasury journal stay intact.
  const ceiling = debtCeiling(sheet.economy.gdp, debt.loans);
  if (days > 1) {
    // Healthy accounts keep their existing quarterly batches. Only a
    // country that can reach a threshold must post day by day. A late
    // receipt cannot erase a missed payment earlier in the interval.
    const shortfall = positive(projectCost + construction + production + (payment?.paid ?? 0n) + positive(-net.cents) - openingCash);
    // Receipts cannot finance work retroactively. A dated payment
    // can bring forward or defer a loan, so replay those accounts only.
    if (shortfall && (payment || projectCost || construction || production || policy.enabled)) return null;
    const upper = debt.residual + shortfall;
    if (defaulted || last?.distressDate || upper > ceiling ||
        (shortfall && signed(upper * BigInt(pricing.rateBps), 10000n) * 100n >= 55n * budget.revenue)) return null;
  }
  const insolvent = inDistress(budget, borrowed, outstanding, ceiling);
  const grace = debtGrace(last, from);
  const distressDate = !defaulted && insolvent ? grace?.start ?? to : null;
  const resolvedDate = grace && !insolvent ? to : last?.resolvedDate;
  if (!defaulted && insolvent && grace && compareGameDates(to, grace.deadline) >= 0) {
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
  const accrued = accruePolicy(last?.accrued, bank.rate, days);
  const quarter = to === pricing.nextReviewDate
    ? reviewBank(changed.economy, bank, accrued, to, net.burdens?.at(-1) ?? budget.burden, last?.effects) : null;
  const local = localConditions(world, country, openingSheet, budget, bank, last?.defaulted);
  local.review = pricing.nextReviewDate;
  local.burdens = net.burdens;
  // A line paid for today opens tomorrow. Credit the jobs only from
  // the first morning on which its workers can take a shift.
  if (plantPlan) local.vacancies = employmentTarget(plantPlan.workforce, plantPlan.value(from), local.pool);
  const market = advanceMarket(last?.market, local, days, quarter?.economy);
  const industrialWorkers = plantPlan && employment(local.pool, market.economy ?? changed.economy, market.market)?.industry;
  const posted = postProduction(plantPlan, world, country, changed, last, market.market, to, industrialWorkers);
  changed = posted.sheet;
  const closingDebt = minimum(outstanding, debtCeiling(changed.economy.gdp, debt.loans));
  const excess = positive(outstanding - closingDebt);
  const publicDebt = Number(closingDebt + debt.loans) / changed.economy.gdp;
  const decision = quarter && automatic && bank.rate !== quarter.automaticRate
    ? { date: to, from: bank.rate, to: quarter.automaticRate } : null;
  // Use the district book for this review date, never the closing map
  // of a longer skip. A change in the price of an input is not a new
  // production line. Core demand persists even if all plants are lost.
  const materialDemand = quarter && plantPlan?.base > 0
    ? Math.min(20, .25 + .75 * (plantPlan.value(to) + plantPlan.bonus(to)) / plantPlan.base) : last?.materialDemand;
  const securityFunding = accrueSecurity(last?.securityFunding, budget.policy.security, days);
  const state = {
    ...(Number.isFinite(materialDemand) && materialDemand !== 1 && { materialDemand }),
    ...(securityFunding && { securityFunding }),
    ...(payment && { paidMinor: serialize(payment.paid), receivedMinor: serialize(payment.received),
      arrearsMinor: serialize(payment.arrears) }),
    market: market.market,
    ...(posted.manufacturing != null && { manufacturing: posted.manufacturing }),
    // Supply contracts are sized at the start of the fiscal quarter.
    // Rebuilding a mill changes GDP at once, not the cargoes already
    // booked this quarter. Direct GDP edits still establish a new base.
    ...(plantPlan && { tradeGdp: quarter ? posted.tradeGdp ?? changed.economy.gdp :
      last?.gdp === openingSheet.economy.gdp && last?.tradeGdp ? last.tradeGdp : openingSheet.economy.gdp }),
    ...((decision ?? last?.rateDecision) && { rateDecision: decision ?? last.rateDecision }),
    ...(quarter ? { effects: quarter.effects } : { accrued, ...(last?.effects && { effects: last.effects }) }),
    ...pricing, fromDate: from, date: to, publicDebt, gdp: changed.economy.gdp, budgetBalance: changed.economy.budgetBalance,
    defenceReference: budget.forces.reference,
    ...(projectCost ? { projectMinor: serialize(projectCost) } : {}),
    ...(construction ? { constructionMinor: serialize(construction) } : {}),
    ...(production ? { productionMinor: serialize(production) } : {}),
    ...(investment?.revenue && { investmentIncomeMinor: serialize(investment.revenue) }),
    ...(investment?.principal && { capitalReturnedMinor: serialize(investment.principal) }),
    carry: net.carry, defaulted, defaultDate, recoveryDate,
    ...(distressDate && !defaulted && { distressDate }),
    ...(resolvedDate && { resolvedDate }),
    ...(excess && { excessMinor: serialize(excess) }),
    ...(changed !== sheet && { reprice: true }),
    // Compact, dated last posting. Reconcile cash and principal without
    // storing a second running balance or appending 202 records each day.
    flowMinor: serialize(net.cents - spending), borrowedMinor: serialize(borrowed),
    ...(repayment.paid && { repaidMinor: serialize(repayment.paid) }),
    ...(repayment.carry && { repaymentCarry: repayment.carry }),
    reliefMinor: serialize(debt.residual + borrowed - repayment.paid - outstanding),
  };
  return {
    sheet: { ...changed, ...(Number.isFinite(market.stability) && {
      stability: clamp(changed.stability + market.stability - openingSheet.stability, 0, 100),
    }), economy: { ...changed.economy, ...market.economy, gdp: changed.economy.gdp,
      ...(changed.economy.gdpPerCapita != null && { gdpPerCapita: changed.economy.gdpPerCapita }), publicDebt } },
    bank: decision ? { ...bank, rate: decision.to } : bank,
    account: { ...account, liquidCashMinor: serialize(cash), cashAsOfDate: to },
    state, residual: outstanding,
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
export function advanceModernDayFinance({ world, before, game, fromDate, toDate, projectSpending, dailyProjects, advanced,
  constructionSource = before ?? world, supplyInterval, projection }) {
  if (!supportedWorld(world) || !isCanonicalGameDate(fromDate) || !isCanonicalGameDate(toDate)
    || !(diffGameDays(fromDate, toDate) > 0)) return world;
  const treasury = accountsOf(world);
  const accounts = new Map(treasury.accounts.map(row => [row.owner, row]));
  const projectDebt = new Map((world.projectFinanceDebt ?? []).map(row => [row.owner, row]));
  const byPolity = world.modernDayFinance?.byPolity ?? {};
  const players = new Set(humanCountriesOf(game));
  const stats = world.countryStats ?? {};
  const index = defenceIndex(world);
  const calendar = !advanced && (diffGameDays(fromDate, toDate) > 1 || before?.wars?.some(war => war.ceasefireUntil))
    ? wartimePeriods(index, before, world, fromDate, toDate) : null;
  // A skip closes markets before posting its budget. Charge lost customs
  // through the last affected day even when it lands after sanctions expire.
  // Continuous days already post from their opening market, before repricing.
  const restrictions = new Map();
  if (!advanced && !supplyInterval && Array.isArray(before?.modernDayTrade?.sanctions)) {
    for (const row of before.modernDayTrade.sanctions) {
      if (emergencyControl(row) && compareGameDates(row.until, fromDate) > 0 &&
          compareGameDates(row.until, toDate) <= 0 && before.modernDayTrade.effects?.[row.target]) {
        restrictions.set(row.target, row.until);
      }
    }
  }
  const expenses = projectCharges(projectSpending, fromDate, toDate);
  const peace = paymentCalendar(paymentOpening(before, world, fromDate) ?? world, fromDate, index, {
    posted: world,
    eligible: name => (!advanced || advanced.includes(name)) && supportedSheet(stats[name]) &&
      Object.hasOwn(openingFigures, openingName(world, name)) && (world.polityOverrides?.[name]?.status ?? "active") === "active" &&
      (!byPolity[name] || compareGameDates(byPolity[name].date, fromDate) <= 0) &&
      managedPublicAccount(accounts.get(name)) && compareGameDates(accounts.get(name).cashAsOfDate, fromDate) <= 0,
  });
  const service = projectServiceByDay(before, world, projectSpending, fromDate, toDate);
  const flows = datedFlows(expenses, service, dailyProjects, fromDate, toDate);
  if (peace) {
    const days = diffGameDays(fromDate, toDate);
    for (let d = 1; d <= days; d++) {
      const date = addGameDays(fromDate, d);
      flows.add(date, peace.step(date, service.get(date)));
    }
  }
  // The cash calendar is shared by the entire skip. Finish the same
  // quarter for every country before repricing inputs, imports and customs
  // for the next one. Otherwise trade can depend on roster iteration order.
  const plants = productionCalendar(world, constructionSource, game, fromDate, toDate);
  const context = { before, advanced, constructionSource, index, calendar, restrictions, plants,
    accounts, projectDebt, players, flows, projection, income: investmentIncome(world, fromDate, toDate) };
  let start = fromDate, settled = world;
  while (compareGameDates(start,toDate) < 0) {
    const quarter = advanced ? toDate : nextQuarter(start);
    if (!quarter || compareGameDates(quarter, start) <= 0) throw new Error("Invalid fiscal quarter.");
    const limit = compareGameDates(quarter,toDate) < 0 ? quarter : toDate;
    // The opening prices last until the first exhausted stock, completion
    // or change of trade access. Keep the same debt and payment calendar.
    const interval = supplyInterval?.(settled, start, limit);
    const end = interval?.end ?? limit;
    if (interval?.income !== undefined) context.income = interval.income;
    if (compareGameDates(end,start) <= 0 || compareGameDates(end,limit) > 0) throw new Error("Invalid supply interval.");
    const prior = settled;
    settled = settleAccounts(interval?.priced ?? settled, start, end, context);
    if (end === toDate) break;
    // A replay of an already posted quarter must not reprice yesterday's
    // goods using tomorrow's employment or export sales.
    if (!interval && settled !== prior && (settled.modernDayTrade || settled.wars?.length || settled.blockades?.length)) {
      settled = priceTrade(settled);
    }
    start = end;
  }
  return peace && settled !== world ? peace.close(settled) : settled;
}

function settleAccounts(world, fromDate, toDate, context) {
  const { before, advanced, constructionSource, index, calendar, restrictions,
    accounts, projectDebt, players, flows } = context;
  const treasury = accountsOf(world);
  const byPolity = { ...world.modernDayFinance?.byPolity };
  let banks = world.modernDayFinance?.banks;
  const stats = { ...world.countryStats };
  const restricted = restrictions.size ? { ...world, modernDayTrade: {
    ...world.modernDayTrade, effects: before.modernDayTrade.effects,
  } } : null;
  const reputation = { ...world.internationalReputation };
  let changed = false, reputationChanged = false;
  for (const country of advanced ?? Object.keys(stats)) {
    const opening = fiscalOpening(world, country);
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
    const plantPlan = context.plants?.(country, sheet);
    const income = context.income?.get(country);
    const schedule = productionSchedule(constructionSource, country).filter(row => row.billing === "daily");
    const project = projectDebt.get(country);
    // On the continuous clock the opening sheet includes the accepted
    // events but precedes automatic GDP growth. Use it for this day's flow.
    const expiry = restrictions.get(country);
    const closingRates = world.modernDayTrade?.effects?.[country];
    let temporaryRates;
    if (expiry && compareGameDates(from, expiry) < 0) {
      const earlier = withTradeRates(sheet, closingRates, restricted.modernDayTrade.effects[country]);
      sheet = earlier.sheet;
      temporaryRates = earlier.applied;
    }
    const prior = before?.countryStats?.[country];
    let openingSheet = advanced && supportedSheet(prior) ? prior : sheet;
    let debt = principal(openingSheet, last, project);
    let bank = bankFor(world, country);
    const automatic = bank.automatic || (players.size > 0 && !players.has(country));
    // On regular skips split only at rate reviews and changes of war
    // status. The continuous clock already has the day's active ledger.
    const key = index.keyOf(country);
    const spans = calendar?.get(key) ?? [];
    const trend = context.projection?.country === country ? context.projection : null;
    let cursor = 0, daily = !!trend || (repaymentPolicy(world, country).enabled && debt.residual > 0n);
    while (compareGameDates(from, toDate) < 0) {
      const quarter = last && compareGameDates(last.nextReviewDate, from) > 0 ? last.nextReviewDate : nextQuarter(from);
      if (!quarter || compareGameDates(quarter, from) <= 0) throw new Error("Invalid fiscal quarter.");
      let to = compareGameDates(quarter, toDate) < 0 ? quarter : toDate;
      const embargo = expiry && compareGameDates(from, expiry) < 0;
      if (embargo && compareGameDates(expiry, to) < 0) to = expiry;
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
      if (daily || last?.distressDate || last?.defaulted) to = addGameDays(from, 1);
      else if (plantPlan && !advanced) to = plantPlan.boundary(from, to, addGameDays(from, 1), world, last, openingSheet);
      if (income) for (const day of income.keys()) {
        if (day > from && day <= to) {
          const prior = addGameDays(day, -1);
          to = prior > from ? prior : day;
        }
      }
      const construction = constructionCharge(schedule, from, to);
      const production = productionBill(world.modernDayTrade, country, from, to);
      const { cost: projectCost = 0n, payment } = flows.period(country, from, to);
      // In an unpublished clock forecast the opening rates earn today's
      // cash. The closing rates and population carry into the next day.
      const closing = trend ? trend.advance(world, sheet, last?.market, from, to) : sheet;
      const result = settle({ world: embargo ? restricted : world, country, index: periodIndex, sheet:closing, opening, debt, account,
        from, to, projectCost, construction, production, last, openingSheet, bank, automatic, payment,
        investment: income?.get(to), plantPlan });
      if (!result) {
        daily = true;
        continue;
      }
      if (result.bank !== bank) {
        bank = result.bank;
        if (banks === world.modernDayFinance?.banks) banks = { ...banks };
        banks[country] = bank;
      }
      if (sheet.indices !== result.sheet.indices) {
        reputation[country] = result.sheet.indices.internationalReputation;
        reputationChanged = true;
      }
      sheet = temporaryRates && (to === expiry || to === toDate)
        ? withTradeRates(result.sheet, temporaryRates, closingRates).sheet : result.sheet;
      openingSheet = sheet;
      account = result.account;
      debt = { ...debt, residual: result.residual };
      last = result.state;
      from = to;
    }
    const recorded = serialize(debt.residual - BigInt(last.excessMinor ?? 0));
    if (project) projectDebt.set(country, { ...project, otherMinor: recorded });
    else last.otherMinor = recorded;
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
