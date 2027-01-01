/*! Open Historia — one national account after a complete union. AGPL-3.0-or-later. */
import { joinCycles, joinIndicators } from "./businessCycle.js";
import { inheritTradeRules } from "./tradeRules.js";
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { resourceFigures } from "../../server/modernDayResourcesData.js";
import { withDerivedWholeGdpPerCapita } from "../../server/nationalStatNumbers.js";
import { basisOf } from "./industryProduct.js";
import { inheritInvestments, investedCapacity } from "./investmentBook.js";
import { demandFor, memberVolume, newConsumers } from "./resourceDemand.js";
import { plantState } from "./factoryLine.js";
import { openingName, priorEconomies } from "./modernDayNames.js";
import { inheritReparations } from "./peacePayments.js";
import { domesticBase, priceTrade, rebuilding, sectors, stockUnits, withTradeRates } from "./modernDayTrade.js";
import { isCanonicalGameDate } from "./gameDates.js";
import { marketKeys, marketLevels } from "./domesticMarket.js";
import { jobChange, labourPool, placementRate } from "./workforce.js";
import { clamp, fiscalOpening, fiscalUnion, principal, review } from "./operatingBudget.js";
import { managedPublicAccount, openingAccountId } from "./projectAllowance.js";

const cents = n => n > Number.MAX_SAFE_INTEGER ? String(n) : Number(n);
const validCash = n => (Number.isSafeInteger(n) && n >= 0) || (typeof n === "string" && /^(0|[1-9]\d{0,29})$/.test(n));
const rounded = n => Math.round(n * 1e6) / 1e6;
const mean = (x, y, a, b) => rounded(x + (y - x) * b / (a + b));
const combined = (row, host, source, value) => {
  const next = { ...row };
  delete next[source];
  if (value === undefined) delete next[host];
  else next[host] = value;
  return next;
};

function books(world, name, sheet) {
  const home = openingName(world, name);
  const fiscal = world.modernDayFinance;
  const old = fiscal?.byPolity?.[name];
  const account = world.nationalTreasury?.accounts?.find(a => a?.owner === name);
  if (!Object.hasOwn(openingFigures, home) || !managedPublicAccount(account) ||
      account.source.id !== openingAccountId + home || !validCash(account.liquidCashMinor) ||
      !isCanonicalGameDate(account.cashAsOfDate) || (old && (old.date !== account.cashAsOfDate ||
        (old.otherMinor != null && !validCash(old.otherMinor)))) ||
      !Number.isFinite(sheet.economy.publicDebt) || sheet.economy.publicDebt < 0 ||
      !Number.isFinite(sheet.economy.budgetBalance)) return null;
  const project = world.projectFinanceDebt?.find(row => row.owner === name);
  const debt = principal(sheet, old, project);
  const plant = old?.manufacturing ?? basisOf(world, name)?.base;
  if (!Number.isSafeInteger(plant) || plant < 0) return null;
  const opening = fiscalOpening(world, name);
  const embedded = review(sheet, opening, debt, account.cashAsOfDate, old, 0).includedDebt;
  // Strip the two governments' previous rates. Price the new trading
  // partners after closing the old market, and keep only the heir's policy.
  const rates = withTradeRates(sheet, world.modernDayTrade?.effects?.[name], {}).sheet;
  const policy = fiscal?.policyEffects?.[name];
  const neutral = withTradeRates(rates, policy, {}).sheet;
  const reference = old?.defenceReference ?? fiscal?.reference?.[name];
  const workers = labourPool(world, name, sheet, { personnel: 0 })?.people;
  return { name, home, old, opening, account, debt, project, plant, embedded, sheet: neutral, policy,
    reference: Number.isFinite(reference) && reference > 0 ? reference : 0, workers,
    members: [home, ...priorEconomies(world, name)], gdp: sheet.economy.gdp, people: sheet.population.total };
}

const perWorker = (a, b, x, y) => mean(x, y, a.workers || a.people, b.workers || b.people);

// Keep year-to-date improvements in both markets. A tax reform or a
// quarterly review should apply only the difference to the new baseline.
function joinedMarket(a, b, mix) {
  const x = a.old?.market, y = b.old?.market;
  if (!x && !y) return undefined;
  const market = {};
  const byJobs = (u, v) => perWorker(a, b, u, v);
  const cycle = joinCycles(x, y, mix, byJobs);
  if (cycle) market.cycle = cycle;
  if (x?.levels || y?.levels) {
    const earlier = marketLevels(x), later = marketLevels(y);
    market.levels = Object.fromEntries(marketKeys.map(key => [key, mix(earlier[key], later[key])]));
  }
  if (x?.effects || y?.effects) {
    const effects = { stability: x?.effects?.stability ?? 0 };
    for (const k of ["gdpGrowth", "inflation", "unemployment"]) {
      const first = x?.effects?.[k] || 0, second = y?.effects?.[k] || 0;
      effects[k] = k === "unemployment" ? perWorker(a, b, first, second) : mix(first, second);
    }
    market.effects = effects;
  }
  const placements = perWorker(a, b, placementRate(x), placementRate(y));
  if (placements) market.placements = placements;
  if (x?.shifts || y?.shifts) {
    const shift = k => Math.round(1000 * perWorker(a, b, jobChange(x, k), jobChange(y, k)));
    market.shifts = { farm: shift("farm"), industry: shift("industry") };
  }
  // Employment policy is now the heir's. Use the same days and hiring
  // calendar, incorporating earlier activity on both sides where aligned.
  const left = x?.pending, right = y?.pending;
  if (left) {
    market.pending = { ...left };
    const indicators = left.days === right?.days && joinIndicators(left, right, mix, byJobs);
    if (indicators) market.pending.cycle = indicators;
    if (left.days === right?.days && (left.vacancies || right.vacancies)) {
      market.pending.vacancies = Math.round(perWorker(a, b, left.vacancies ?? 0, right.vacancies ?? 0));
    }
    if (left.days === right?.days) for (const k of marketKeys) {
      if (Number.isSafeInteger(left[k]) && Number.isSafeInteger(right[k])) market.pending[k] = Math.round(mix(left[k], right[k]));
    }
  }
  return market;
}

function nationalSheet(a, b, publicDebt, mix) {
  const x = a.sheet, y = b.sheet;
  const sum = k => (x.continuity?.[k] ?? 0) + (y.continuity?.[k] ?? 0);
  const people = sum("populationRemainder");
  const population = { ...x.population, total: a.people + b.people + Math.round(people) };
  if (Number.isFinite(x.population.annualGrowthRate) && Number.isFinite(y.population.annualGrowthRate)) {
    population.annualGrowthRate = mean(x.population.annualGrowthRate, y.population.annualGrowthRate, a.people, b.people);
  }
  const economy = { ...x.economy, publicDebt, gdp: a.gdp + b.gdp };
  for (const k of ["budgetBalance", "gdpGrowth", "inflation", "unemployment"]) {
    if (!Number.isFinite(x.economy[k]) || !Number.isFinite(y.economy[k])) continue;
    economy[k] = k === "unemployment" ? perWorker(a, b, x.economy[k], y.economy[k])
      : mix(x.economy[k], y.economy[k]);
  }
  const continuity = { ...x.continuity, progressionBlocked: false,
    populationRemainder: people - Math.round(people), gdpRemainder: sum("gdpRemainder") };
  return withDerivedWholeGdpPerCapita({ ...x, economy, population, continuity });
}

// Merge the original quantities. One nation's day of fuel or food is
// only a fraction of a day in a union. GDP is not an energy measure.
function supplies(world, host, source, date, sheet, mix) {
  const trade = { ...world.modernDayTrade, version: 1 };
  const stock = trade.reserves?.[host], former = trade.reserves?.[source];
  const production = {}, capacity = {}, ventures = {}, units = {}, basis = {};
  const consumers = (stock || former) && newConsumers(world);
  const a = consumers && demandFor(world, host, consumers).volumes;
  const b = consumers && demandFor(world, source, consumers).volumes;
  const indices = { ...sheet.indices };
  for (const key of Object.keys(sectors)) {
    const combine = (x, y) => mean(x, y, memberVolume(world, host, key), memberVolume(world, source, key));
    production[key] = combine(domesticBase(world, host, key), domesticBase(world, source, key));
    const index = key === "food" ? "foodAutonomy" : key === "energy" ? "energyAutonomy" : "";
    if (index && Number.isFinite(indices[index])) indices[index] = Math.min(100, production[key]);
    const added = combine(trade.capacity?.[host]?.[key] ?? 0, trade.capacity?.[source]?.[key] ?? 0);
    if (added > 0) capacity[key] = added;
    const additional = combine(investedCapacity(trade, host, key), investedCapacity(trade, source, key));
    if (additional > 0) ventures[key] = additional;
    if (!consumers) continue;
    // Factories can make current fuel use differ from the 2016 baseline.
    // The combined population can also change the demand per factory.
    basis[key] = a[key] + b[key];
    const total = stockUnits(stock, key, { demand: a[key] }) * a[key] +
      stockUnits(former, key, { demand: b[key] }) * b[key];
    const amount = Math.round(total / basis[key]);
    if (amount > 0) units[key] = amount;
  }
  if (stock || former) trade.reserves = combined(trade.reserves, host, source, {
    ...stock, units, basis, date, revision: (stock?.revision ?? 0) + 1,
  });
  if (trade.ventures) trade.ventures = combined(trade.ventures, host, source, ventures);
  if (trade.capacity) trade.capacity = combined(trade.capacity, host, source, capacity);
  if (trade.reconstruction) {
    const damage = 10 * Math.round(mix(rebuilding(trade, host), rebuilding(trade, source)) / 10);
    trade.reconstruction = combined(trade.reconstruction, host, source, damage || undefined);
  }
  if (trade.industry?.[source]) {
    const mine = plantState(trade.industry[host]), old = plantState(trade.industry[source]);
    const gear = mine.gear + old.gear, vehicles = mine.vehicles + old.vehicles;
    if (gear > 1e10 || vehicles > 1e10) return null;
    // Leave completed buildings with their original receipts. factoryRegions
    // already awards each one to the controller of its own district.
    trade.industry = { ...trade.industry,
      [host]: { ...trade.industry[host], gear, vehicles, revision: mine.revision + 1 },
      [source]: { ...trade.industry[source], gear: 0, vehicles: 0, builds: [] } };
  }
  // Old procurement orders do not authorise future charges to the heir.
  for (const key of ["projects", "queues", "effects", "routes"]) {
    if (trade[key]) trade[key] = combined(trade[key], host, source, key === "effects" ? undefined : trade[key][host]);
  }
  return { production, trade, indices };
}

// Called only with proven title and a single successor. Never round a
// principal to a displayed percentage, then use it to reconstruct cash.
export function joinAccounts(world, host, source, incoming, date) {
  const a = books(world, host, world.countryStats[host]), b = books(world, source, incoming);
  if (!a || !b || b.project || a.account.cashAsOfDate !== b.account.cashAsOfDate || a.account.cashAsOfDate > date) return null;
  const members = [...a.members, ...b.members];
  if (members.some(name => !Object.hasOwn(resourceFigures, name)) || new Set(members).size !== members.length) return null;
  const gdp = a.gdp + b.gdp, manufacturing = a.plant + b.plant;
  const mix = (x, y) => mean(x, y, a.gdp, b.gdp);
  const cash = BigInt(a.account.liquidCashMinor) + BigInt(b.account.liquidCashMinor);
  const principal = a.debt.residual + b.debt.residual, total = principal + a.debt.loans;
  const ceiling = BigInt(gdp) * 1000n, excess = total > ceiling ? total - ceiling : 0n;
  if (!Number.isSafeInteger(gdp) || !Number.isSafeInteger(manufacturing) ||
      !validCash(cents(cash)) || !validCash(cents(excess)) || (excess && a.project)) return null;
  const publicDebt = Math.min(1000, Number(total - excess) / gdp);
  const { sheet, applied } = withTradeRates(nationalSheet(a, b, publicDebt, mix), {}, a.policy);
  if (!Number.isSafeInteger(sheet.population.total) || Math.abs(sheet.continuity.gdpRemainder) > 1e9) return null;
  const accounted = a.account.cashAsOfDate;
  const market = world.countryStats[source] ? world : { ...world, countryStats: { ...world.countryStats, [source]: incoming } };
  const supply = supplies(market, host, source, accounted, sheet, mix);
  if (!supply) return null;
  const obligations = inheritReparations(world, a, b);
  if (!obligations) return null;
  const finance = { ...world.modernDayFinance, version: 1 };
  if (obligations.payments) finance.peacePayments = obligations.payments;
  const estimated = [...new Set(members.flatMap(name => resourceFigures[name].estimated))];
  const fiscal = fiscalUnion(a.opening, b.opening, mix);
  finance.unions = combined(finance.unions, host, source, { members: members.slice(1), estimated, production: supply.production, fiscal });
  if (finance.policyEffects) finance.policyEffects = combined(finance.policyEffects, host, source,
    a.policy && { ...applied, stability: a.policy.stability ?? 0 });
  for (const key of ["policy", "banks", "hiring", "staffing", "projectLimits", "repayments", "reference"]) {
    if (finance[key]?.[source] !== undefined) finance[key] = combined(finance[key], host, source, finance[key][host]);
  }
  const debt = { residual: principal, loans: a.debt.loans };
  const pricing = review(sheet, fiscalOpening({ ...world, modernDayFinance: finance }, host), debt, accounted, null, 0);
  const local = joinedMarket(a, b, mix);
  const next = {
    fromDate: accounted, flowMinor: 0, borrowedMinor: 0, reliefMinor: 0, ...a.old,
    ...pricing, date: accounted, gdp, publicDebt, budgetBalance: sheet.economy.budgetBalance,
    includedDebt: clamp(mix(a.embedded, b.embedded), 0, publicDebt),
    ...(local && { market: local }), ...(a.reference + b.reference && { defenceReference: a.reference + b.reference }),
    manufacturing, tradeGdp: gdp, carry: (a.old?.carry ?? 0) + (b.old?.carry ?? 0), reprice: true,
  };
  if (a.old?.materialDemand || b.old?.materialDemand) next.materialDemand = mix(a.old?.materialDemand || 1, b.old?.materialDemand || 1);
  if (excess) next.excessMinor = cents(excess);
  else delete next.excessMinor;
  const otherMinor = cents(principal - excess);
  if (!a.project) next.otherMinor = otherMinor;
  else delete next.otherMinor;
  finance.byPolity = combined(finance.byPolity, host, source, next);
  const accounts = world.nationalTreasury.accounts.filter(row => row.owner !== source).map(row =>
    row.owner === host ? { ...row, liquidCashMinor: cents(cash) } : row);
  return { ...world, reparations: obligations.reparations, countryStats: combined(world.countryStats, host, source, { ...sheet, indices: supply.indices }),
    nationalTreasury: { ...world.nationalTreasury, accounts },
    ...(a.project && { projectFinanceDebt: world.projectFinanceDebt.map(row => row === a.project ? { owner: host, otherMinor } : row) }),
    modernDayFinance: finance, modernDayTrade: inheritTradeRules(inheritInvestments(supply.trade, source, host), source, host) };
}

// A union can be signed inside a skip, before its operating accounts
// close. Follow the succession in the opening payment calendar as well:
// otherwise the former government's claims freeze, and the next day
// reads a receipt still addressed to a government that no longer exists.
// Only the opening contracts run through the interval. Closing-day offers
// and transfers arranged during the skip must not be billed retroactively.
export function paymentOpening(before, posted, date) {
  if (!before?.reparations?.length || !posted.modernDayFinance?.unions || before === posted) return before;
  let opening = before;
  for (const [host, union] of Object.entries(posted.modernDayFinance.unions)) {
    const original = priorEconomies(before, host);
    if (!Array.isArray(union?.members) || union.members.length <= original.length) continue;
    const former = new Set(union.members.filter(name => !original.includes(name)));
    for (const { owner } of before.nationalTreasury?.accounts ?? []) {
      if (host === owner || !former.has(openingName(before, owner)) ||
          posted.polityOverrides?.[owner]?.status !== "dissolved" || !opening.countryStats?.[owner]) continue;
      const next = joinAccounts(opening, host, owner, opening.countryStats[owner], date);
      if (!next) {
        // A transfer can precede this snapshot (for example during
        // recovery of a previously frozen ledger). Never reintroduce
        // retired accounts into a recognized union.
        const existing = new Set(before.reparations.map(row => row.id));
        return { ...posted, reparations: (posted.reparations ?? []).filter(row => existing.has(row.id)) };
      }
      opening = next;
    }
  }
  // The merged economy has different customers and suppliers. Value
  // their profit at the same opening prices as continuous settlement.
  return opening === before ? opening : priceTrade(opening);
}
