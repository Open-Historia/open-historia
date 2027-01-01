/*! Open Historia — the player's live accounts for the national advisor. AGPL-3.0-or-later. */
import { industryDesk } from "./industryForecast.js";
import { capacityOf, lots } from "./factoryLine.js";
import { budgetOutlook } from "./budgetOutlook.js";
import { buildOwnerAliasMap, createOwnerResolver, toCountryName } from "./ownerNames.js";
import { modernDayFinanceView, managedPublicAccount } from "./modernDayFinance.js";
import { economicDisplayMinorValue, formatEconomicDisplayMinor } from "./economicDisplayCurrency.js";
import { isModernDayEconomy } from "./modernDayEconomy.js";
import { SURPLUS_LIMIT } from "./projectAllowance.js";
import { policyFor } from "./budgetPolicy.js";
import { businessPhases } from "./businessCycle.js";
import { hiringOptions } from "./workforce.js";
import { addGameDays, compareGameDates } from "./gameDates.js";
import { isSharedGame } from "./humanPolities.js";

const percent = n => Number(n.toFixed(3));
const scale = new Intl.NumberFormat("en", { notation:"compact", compactDisplay:"long", maximumSignificantDigits:4 });

// Match the precision in Country. Spell out the scale to keep a rounded
// figure such as 1.712 billion distinct from 1.712 million in replies.
// Formatting never changes the settlement, payment or archived amount.
function conversationAmount(value, currency) {
  const cents = economicDisplayMinorValue(value, currency);
  if (cents === null) return "—";
  const magnitude = cents < 0n ? -cents : cents;
  if (magnitude < 10000000n) return formatEconomicDisplayMinor(value, currency);
  return (cents < 0n ? "-" : "") + scale.format((magnitude + 50n) / 100n) + " " + currency;
}

// Called only after the Treasury view's owner, visibility and time checks.
// These accounts settle by day without authored monthlyCashFlows. Giving
// the advisor that empty field used to hide the very numbers in Country.
export function modernDayBudgetBrief(world, game, history, compact = false, continuous = false) {
  const { owner, displayCurrency } = history;
  if (isSharedGame(game) || !isModernDayEconomy(world, { game, scenarioId:game.scenarioId ?? "default" })) return "";
  const resolve = createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  if (!owner || owner !== resolve(toCountryName(game.country)) || world.activeInteractive) return "";
  const account = world.nationalTreasury?.accounts?.find(a => a.owner === owner);
  if (!managedPublicAccount(account) || compareGameDates(account.cashAsOfDate,game.gameDate) > 0) return "";
  const book = budgetOutlook(world,owner,game.gameDate,modernDayFinanceView(world,owner,game.gameDate),{ continuous });
  if (!book || book.cashMinor !== account.liquidCashMinor) return "";
  const { allocation:a, bank, market, workforce, posting, cashProjection:plan } = book;
  const money = n => compact ? conversationAmount(n,displayCurrency) : formatEconomicDisplayMinor(n,displayCurrency);
  const optionalCosts = obj => Object.fromEntries(Object.entries(obj).filter(([,n]) => Number(n)).map(([k,n]) => [k,money(n)]));
  const controls = policyFor(world,owner);
  const adjusted = Object.fromEntries(Object.entries(controls).filter(([,n]) => n !== 100));
  const openJobs = workforce?.current;
  const staffing = workforce?.staffing;
  const limit = a.projectLimit;
  const resources = row => ({
    demandCoveredPercent:percent(row.coverage*100),
    unmetDemandPercent:percent((1-row.coverage)*100),
    competitivenessPercent:percent(row.competitiveness*100),
    readinessPercent:percent(row.readiness*100),
    demandCoveredBySectorPercent:Object.fromEntries(Object.entries(row.bySector).map(([k,n])=>[k,percent(100*n)])),
  });
  const factory = industryDesk(world,owner,game.gameDate,{ activeOnly:true });
  const state = factory?.site.state;
  const record = {
    owner, date:game.gameDate, displayCurrency,
    ...(factory && { production:{
      ...capacityOf(factory.site), activityPercent:state.pace, aircraftSharePercent:state.airShare,
      factoriesUnderConstruction:state.builds.length, aircraftOnOrder:factory.wings.length, shipsOnOrder:factory.ships.length,
      divisionsWaiting:factory.demand.divisions,
      gear:Math.floor(state.gear/lots.gear), vehicles:Math.floor(state.vehicles/lots.vehicles),
      gearRequired:Math.ceil(factory.demand.gear/lots.gear), vehiclesRequired:Math.ceil(factory.demand.vehicles/lots.vehicles),
    } }),
    displayed:{ cash:money(book.cashMinor), publicDebt:money(book.debtMinor),
      revenuePer30Days:money(book.revenueMinor), totalSpendingPer30Days:money(book.expenditureMinor),
      balancePer30Days:money(book.balanceMinor), balancePercentOfRevenue:percent(book.forecastBalancePercent ?? book.balancePercent) },
    forecastNext30Days:{ through:plan.through, closingCash:money(plan.closingMinor),
      ...optionalCosts({ investmentIncome:a.investmentIncomeMinor, capitalReturned:plan.capitalReturnedMinor,
        borrowing:plan.borrowedMinor, repayment:plan.repaidMinor }),
      ...(plan.firstBorrowDate && { firstBorrowDate:plan.firstBorrowDate }) },
    forecastNextDay:{
      date:addGameDays(game.gameDate,1),
      closingCash:money(String(BigInt(book.cashMinor) + BigInt(book.dailyCashChangeMinor))),
      operatingAfterInterest:money(a.operatingMinor),
      ...optionalCosts({ investmentIncome:a.dayInvestmentIncomeMinor, capitalReturned:a.dayCapitalReturnedMinor,
        reparationsIn:a.dayInMinor, reparationsOut:a.dayOutMinor,
        projects:a.dailyProjectMinor, projectLoans:a.dailyServiceMinor, construction:a.dailyConstructionMinor, factoryOrders:a.dailyProductionMinor }),
      netBeforeFinancing:money(book.dailyBalanceMinor), borrowing:money(book.dailyBorrowingMinor),
      repayment:money(book.dailyRepaymentMinor), changeInCash:money(book.dailyCashChangeMinor),
    },
    ...(posting && { lastPosting:{ from:posting.from, through:posting.date, netBeforeFinancing:money(posting.balanceMinor),
      ...optionalCosts({ investmentIncome:posting.investmentIncomeMinor, capitalReturned:posting.capitalReturnedMinor }),
      borrowed:money(posting.borrowedMinor), repaid:money(posting.repaidMinor), changeInCash:money(posting.cashChangeMinor) } }),
    includedInSpendingPer30Days:{ defence:money(a.spending.defence), interest:money(book.interestMinor),
      ...optionalCosts({ projects:a.projectMinor, construction:a.constructionMinor, factoryOrders:a.productionMinor, projectLoans:a.serviceMinor, reparations:a.paymentsOutMinor }) },
    ...(a.factoryPlan && { forecastFactoryOrdersNext30Days:Object.fromEntries(Object.entries(a.factoryPlan)
      .map(([k,row]) => [({ air:"wings",sea:"ships",gear:"fieldEquipment" })[k] || k,
        { delivered:row.delivered, spendingIncludingPartialWork:money(row.costMinor) }])) }),
    debt:{ interestPercent:book.annualRate, automaticRepaymentPercentOfSurplus:book.repayment.enabled ? book.repayment.percent : 0,
      ...(book.grace && { deadline:book.grace.deadline }), ...(book.defaulted && { defaultDate:book.defaultDate }) },
    policyRatePercent:bank.rate, automaticRate:bank.automatic,
    ordinaryProjectLimit:limit === null ? "unlimited" : limit === SURPLUS_LIMIT ? "daily surplus" : limit === undefined ? undefined : money(limit),
    adjustedBudgetPercentOfBaseline:adjusted,
    ...(openJobs && { workforce:{ ...(openJobs.estimated && { estimated:true }),
      people:openJobs.people, civiliansAtWork:openJobs.working, seeking:openJobs.seeking,
      army:openJobs.serving, unavailable:openJobs.unavailable, hiring:hiringOptions[openJobs.hiring],
      agriculture:openJobs.farm, industry:openJobs.industry, services:openJobs.services } }),
    ...(staffing?.vacant && { factoryVacancies:staffing.vacant, staffByBranch:Object.fromEntries(
      Object.entries(staffing.lines).filter(([,line])=>line.required).map(([k,line])=>[k,{
        workers:line.filled, jobs:line.required, priority:line.priority, staffedPercent:percent(100*line.ratio),
      }])) }),
    ...(market.cycle && { economicCycle:businessPhases[market.cycle.stage].label }),
    ...(book.supplies && { supplyToday:resources(book.supplies.current) }),
    quarterlyForecast:{ date:book.nextReviewDate, monthlyTaxEffect:money(market.nextImpactMinor),
      ...(market.projectedCycle && { economicCycle:businessPhases[market.projectedCycle.stage].label }),
      ...(continuous && { policyRatePercent:bank.automatic ? bank.automaticRate : bank.rate,
        gdpGrowthPercent:bank.projection.gdpGrowth, inflationPercent:bank.projection.inflation,
        unemploymentPercent:bank.projection.unemployment, stability:market.stability,
        seeking:workforce?.projection.seeking, factoryVacancies:workforce?.projectedStaffing?.vacant }),
      projectSpeedPercent:percent(100*market.nextCapacity),
      ...(book.supplies && { ...resources(book.supplies.projection),
        ...(book.supplies.runsOut && { firstReserveExhaustion: { date:book.supplies.runsOut, goods:book.supplies.goods } }) }),
      ...(workforce && { productivityIndexBase100: { food:percent(workforce.projection.foodOutput*100),
        industry:percent(workforce.projection.industrialOutput*100) } }) },
    ...(history.facilities.length && { financing:history.displayed.financing, facilities:history.facilities,
      omittedFacilities:history.omittedFacilities, financingRecords:history.recentFinancingRecords }),
    ...(history.treasury.reparationObligations && { reparations:history.treasury.reparationObligations }),
  };
  return [
    "[Own-government finances - Country / Economy]",
    "Use these current accounts for cash, debt and budget balance (% of revenue). The statistics sheet can show a different fiscal basis. Money uses the displayed currency. Facility fields ending in Minor use their recorded units.",
    "Quote each requested amount with currency and period. For income and spending give both totals before the net balance. The 30-day forecast includes listed costs. Net before financing is income LESS expenses, never total spending. For tomorrow's treasury quote closingCash directly. Borrowing and repayments are already included in changeInCash. Never subtract the net deficit from cash again. Keep the given precision, currency and zero values. Translate units such as million and billion into the player's language. Never expand rounded amounts into long integers. Only the last posting records completed flows. Borrowing alone does not mean default.",
    "In Economy settings, the player sets taxes, spending, the central bank rate, project limits and Workforce hiring priority. At quarterly reviews hiring moves existing workers between farming (food), industry (output and projects) and services (consumption taxes). A priority costs the other sectors workers. Industry does not itself increase consumption tax. Report only effects stated here. Mobilisation takes workers from civilian jobs.",
    ...(staffing?.vacant ? ["A higher factory staffing priority (1 to 10) directs scarce industrial workers to that branch. Other employers may slow down. Hiring into industry takes effect at quarterly reviews."] : []),
    ...(book.supplies ? [
      "Use supplyToday for the current situation. The quarterly forecast is the expected result without intervention, including automatic stock use. The economy updates as time passes. When asked what changes, compare current and forecast values. An exhausted reserve is only one stockpile. Supplies still arrive. The productivity index is output per unit of capacity relative to the starting date, never coverage of demand. For actual shortages use demandCoveredBySectorPercent. Unmet demand means a shortage even if readiness is high. Readiness is a separate defence funding and supply factor, not a measure of stock or combat results. Never invent causes or assurances. Answer only what was asked. Do not add recommendations to factual answers.",
    ] : []),
    "Give advice in the player's language. Explain relevant entries without quoting field names. These controls need player confirmation. Never claim to change them or propose a duplicate bookkeeping order.",
    JSON.stringify(record),
  ].join("\n");
}
