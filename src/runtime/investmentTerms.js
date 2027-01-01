/*! Open Historia — investment offers, margins and operating risk. AGPL-3.0-or-later. */
import { constructionReceipt, validSupplyProject } from "./constructionBilling.js";
import { factoryRegions, openArea } from "./factoryRegions.js";
import { priceOf, plantWork, buildingDays } from "./factoryLine.js";
import { addGameDays, addGameMonths, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { activeTradePact, closedTradeRoutes, sanctionsOf, tradingCountry, tradeMarkets } from "./modernDayTrade.js";
import { investedCapacity, invested, investmentAmount, investmentLimit, investmentRows,
  investmentTermsValid, negotiating } from "./investmentBook.js";
import { LIVE_WAR_STATUSES, warSideOf } from "./warRecord.js";
import { modernDayFinanceView } from "./modernDayFinance.js";

const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const rate = { energy: 7, food: 5, metals: 8, industry: 9, civil: 8 };
const numeric = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const shared = (a, b, x, y) => (a === x && b === y) || (a === y && b === x);
export const exportStake = row => row.stake * (100 - row.tax) / 100;
export const exitPrice = row => invested(row) && row.opened ? Math.floor(row.equity * .85) : 0;
const government = (world, country) => world.modernDayFinance?.byPolity?.[country];

export const investmentSite = (world, host, region) => {
  const site = factoryRegions(world)?.areas.get(region);
  return site?.secure && site.title === host ? site : null;
};

export function investmentBarrier(world, row) {
  const { investor, host, sector } = row;
  if (!tradingCountry(world, host) || !tradingCountry(world, investor)) return "Country unavailable";
  if (closedTradeRoutes(world).get(host)?.has(investor)) return "At war";
  const controls = sanctionsOf(world);
  if (controls.some(s => shared(s.from, s.target, host, investor) &&
      (s.sector === "all" || s.sector === sector || (sector === "civil" && s.sector === "industry")))) return "Sanctions";
  if (row.kind === "civil" && !investmentSite(world, host, row.region)) return "Site unavailable";
  if (government(world, host)?.defaulted) return "Sovereign default";
  return "";
}

function partnerProject(world, row, date) {
  const current = world.modernDayTrade?.projects?.[row.host];
  if (!validSupplyProject(current) || row.investor === row.host || current.billing !== "daily" ||
      !Number.isSafeInteger(current.serial) || current.due <= date) return null;
  const { remainingMinor } = constructionReceipt(current, date);
  const principal = Math.floor(remainingMinor * row.lots / 10);
  return { principal, serial: current.serial, sector: current.key, due: current.due, remainingMinor };
}

// Recurring income is earned by the business. The host collects tax on
// profit, then shareholders split the remainder. Under full foreign
// ownership the local government receives precisely the tax.
export function investmentYield(world, row, market) {
  const { investor, host, sector, stake, tax } = row;
  const sheet = world.countryStats[host];
  const economy = sheet.economy;
  const financial = government(world, host);
  const wartime = (world.wars ?? []).some(war => LIVE_WAR_STATUSES.has(war?.status) && warSideOf(war, host));
  const price = sector === "civil" ? 1 : clamp(market.rows[sector].priceIndex / 100, .45, 1.65);
  const stability = numeric(sheet.stability, 50);
  const strain = Math.max(0, numeric(economy.inflation) - 6) * .32 +
    Math.max(0, -numeric(economy.gdpGrowth)) * .7 + Math.max(0, 60 - stability) * .18 +
    market.shortage * .35 + (financial?.distressDate ? 12 : 0) + (wartime ? 8 : 0);
  const margin = rate[sector] * price * market.competitiveness / 100;
  const annual = Math.round(clamp(margin + clamp(numeric(economy.gdpGrowth) * .16, -2, 2) - strain, -40, 20) * 100);
  const capital = row.equity ?? row.principal;
  const result = Number(BigInt(capital) * BigInt(annual) / 120000n);
  const gross = Math.max(0, result);
  const levy = Number(BigInt(gross) * BigInt(tax) / 100n);
  const dividend = Number(BigInt(gross - levy) * BigInt(stake) / 100n);
  const partner = gross - levy - dividend;
  return { annual, gross, levy, dividend, partner, loss: Math.min(capital, Math.max(0, -result)), wartime,
    netRate: annual > 0 && investor !== host ? annual * exportStake(row) / 100 : annual };
}

// The receiving government considers its own after-tax share, shortages,
// public treaty ties and the diplomatic relationship. An unfavourable
// split can be negotiated without creating an investment or moving cash.
export function answerInvestment(world, row, market) {
  const { investor, host, sector } = row;
  if (investor === host) return { status: "domestic" };
  const ties = (world.agreements ?? []).some(a => activeTradePact(a) && a.parties.includes(investor) && a.parties.includes(host));
  const relation = (world.relations ?? []).find(r => shared(r.a, r.b, investor, host));
  const trust = clamp(numeric(relation?.score), -100, 100);
  if (trust <= -60 && !ties) return { status: "declined", reason: "Diplomatic relations" };
  const needed = sector === "civil" ? 4 : Math.min(12, market.rows[sector].imports * .15);
  const minimum = clamp(Math.ceil(24 - trust * .10 - needed - (ties ? 5 : 0) +
    (row.years >= 5 ? 2 : 0) - (row.kind === "partner" ? 5 : 0)), 6, 40);
  if (100 - exportStake(row) >= minimum) return { status: "offer" };
  const tax = Math.max(row.tax, Math.ceil(100 - (100 - minimum) * 100 / row.stake));
  return { status: "counter", tax, reason: "Host share of profit" };
}

export function availableProject(world, host, date) {
  return partnerProject(world, { host, lots: 10 }, date);
}

export function investmentPreview(world, investor, date, proposal, options = {}) {
  if (!isCanonicalGameDate(date) || !investmentTermsValid(proposal) || !tradingCountry(world, investor)) return null;
  const { host, kind, lots, years, stake, tax, region } = proposal;
  const domestic = investor === host;
  if (!tradingCountry(world, host) || (domestic && (stake !== 100 || tax !== 0 || kind === "partner")) ||
      (kind === "civil" && lots !== 1)) return null;
  const other = investmentRows(world).filter(r => r.id !== options.replacing);
  if (other.filter(r => (invested(r) || negotiating(r)) && r.investor === investor).length >= investmentLimit) return null;
  const gdp = world.countryStats[host].economy.gdp;
  const row = { investor, host, kind, region, lots, years, stake, tax, sector: kind, created: date };
  const site = kind === "civil" && investmentSite(world, host, region);
  if (kind === "civil") {
    if (!openArea(site, host, "civil") || (world.modernDayTrade?.industry?.[host]?.civil ?? 0) >= 10000) return null;
    row.principal = priceOf("civil", plantWork("civil"));
    row.due = addGameDays(date, buildingDays.civil);
  } else if (kind === "partner") {
    const project = partnerProject(world, row, date);
    if (!project || other.some(r => r.kind === kind && r.host === host && r.serial === project.serial && (invested(r) || negotiating(r)))) return null;
    Object.assign(row, project);
  } else {
    row.principal = Math.round(gdp * lots / 20);
    const pending = other.filter(r => r.host === host && r.kind === kind && !r.opened && (invested(r) || negotiating(r)))
      .reduce((sum, r) => sum + r.lots * 2, 0);
    if (investedCapacity(world.modernDayTrade, host, kind) + pending + lots * 2 > 50) return null;
    row.due = addGameDays(date, 90);
  }
  const lock = options.lock;
  if (lock) {
    if (lock.host !== host || lock.investor !== investor || lock.kind !== kind || lock.sector !== row.sector ||
        (kind === "partner" && lock.serial !== row.serial)) return null;
    // The agreed price is valid for one month. A partly built public
    // project can take at most its remaining bill, quoted again on signing.
    row.principal = kind === "partner" ? Math.min(row.remainingMinor, lock.principal) : lock.principal;
  }
  if (!investmentAmount(row.principal) || !row.principal || !row.due) return null;
  const ministry = modernDayFinanceView(world, investor, date);
  if (!ministry?.canEditCash || ministry.defaulted) return null;
  const barrier = investmentBarrier(world, row);
  const market = options.market ?? tradeMarkets(world).get(host);
  if (!market) return null;
  const estimate = investmentYield(world, row, market);
  const answer = answerInvestment(world, row, market);
  const revision = world.modernDayTrade?.investments?.revision ?? 0;
  const funded = BigInt(ministry.cashMinor) >= BigInt(row.principal);
  const review = JSON.stringify([revision, row, answer, barrier, estimate, ministry.cashMinor, options.replacing]);
  return { row, review, answer, barrier, estimate, funded, days: diffGameDays(date, row.due),
    maturity: addGameMonths(row.due, years * 12) };
}
