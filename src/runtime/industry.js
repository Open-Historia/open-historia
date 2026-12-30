/*! Open Historia — Modern Day industry, common to the treasury, map and factories. AGPL-3.0-or-later. */
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { openingWorkforce } from "../../server/modernDayWorkforceData.js";
import { outputFactor } from "./workforce.js";
import { openingName } from "./modernDayNames.js";
import { managedPublicAccount, supportedSheet, supportedWorld } from "./projectAllowance.js";
import { checkpoints, intervalWorld } from "./supplyCalendar.js";
import { dailySurplus, inputMarkets, stockUnits, tradeEnabled } from "./modernDayTrade.js";
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { nameKey } from "./forces/parties.js";
import { equipmentFor, materials, plantState, queueWork, SHIFT, unitWork } from "./factoryLine.js";
import { mixTypesOf, troopTypeOf } from "./forces/troopTypes.js";
import { makeupOf } from "./forces/muster.js";

const list = value => Array.isArray(value) ? value : [];
const scales = new Map();

// Estimated starting capacity, not real factory counts. GDP and industrial
// employment determine the opening scale. Further sites must be built,
// and a change of government or this quarter's GDP cannot mint new ones.
export function startingPlants(name) {
  if (scales.has(name)) return scales.get(name);
  if (!Object.hasOwn(openingFigures, name) || !Object.hasOwn(openingWorkforce, name)) return null;
  const jobs = openingWorkforce[name];
  const output = openingFigures[name].native.gdp / 1e9;
  const industry = jobs.people * jobs.industry / 1e5;
  const economy = .7 * Math.pow(output, .60) + .3 * Math.pow(industry / 9000, .56);
  const civil = Math.max(1, Math.round(.40 * economy));
  const military = Math.max(1, Math.round(.22 * economy));
  const docks = Math.max(0, Math.round(.085 * economy));
  const base = Object.freeze({ civil, military, docks, scale: civil + military + docks,
    utilisation: Math.min(1, Math.max(.08, economy / 4)) });
  scales.set(name, base);
  return base;
}

export function productionSite(world, owner, market, { air = true, port = true, account } = {}) {
  const base = startingPlants(openingName(world, owner));
  const sheet = world.countryStats?.[owner];
  if (!market || !base || !supportedWorld(world) || !supportedSheet(sheet) ||
    (account && !managedPublicAccount(account))) return null;
  const trade = world.modernDayTrade;
  const reserve = trade?.reserves?.[owner];
  const supplies = {};
  const frame = marketConditions(world, owner, market, base);
  for (const k of materials) supplies[k] = { ...frame.rows[k], stored: stockUnits(reserve, k) };
  return { owner, state: plantState(trade?.industry?.[owner]), base, speed: frame.speed, supplies,
    hold: Boolean(reserve?.hold), port, air };
}

function marketConditions(world, owner, market, base) {
  const rows = {};
  for (const k of materials) {
    const row = market.rows[k];
    rows[k] = { need: row.need, gap: row.gap, surplus: dailySurplus(row) };
  }
  const mill = market.rows.industry;
  const damage = Math.min(100, Math.max(0, mill.reconstruction || 0));
  rows.industry.mill = { capacity: mill.capacity, imports: mill.imports, missing: mill.inputGap, damage };
  const output = outputFactor(world.modernDayFinance?.byPolity?.[owner]?.market, "industry");
  const speed = Math.round(SHIFT * base.utilisation * output * (1 - damage / 100));
  return { rows, speed };
}

// Reuse the supply ledger's boundaries. A project finishing on the 12th
// starts supplying factories on the 13th. Only changed inputs enter the
// worker's checkpoint. Opening inventories are never restored by a change.
export function planMarkets(sites, world, from, until, closing = world, refresh = false) {
  if (!sites.length || !until || (!refresh && diffGameDays(from, until) <= 1)) return;
  const dates = checkpoints(world, closing, from, until);
  if (refresh) dates.unshift(from);
  const owners = sites.map(site => site.owner);
  let frame = world;
  for (const date of dates) {
    if (date === until) break;
    if (date !== from) frame = intervalWorld(frame, closing, date);
    const markets = inputMarkets(frame, owners);
    for (const site of sites) {
      const market = markets.get(site.owner);
      if (!market) continue;
      const next = marketConditions(frame, site.owner, market, site.base);
      const prior = site.changes?.at(-1);
      const previous = prior?.rows ?? site.supplies;
      const same = materials.every(k => next.rows[k].gap === previous[k].gap && next.rows[k].surplus === previous[k].surplus);
      if (same && next.speed === (prior?.speed ?? site.speed) &&
          JSON.stringify(previous.industry.mill) === JSON.stringify(next.rows.industry.mill)) continue;
      (site.changes ??= []).push({ date, ...next });
    }
  }
}

export function copySite(site) {
  const { state, supplies } = site;
  return { ...site,
    state: { ...state, builds: state.builds.map(row => ({ ...row })) },
    supplies: Object.fromEntries(materials.map(k => [k, { ...supplies[k] }])),
  };
}

export const industrialCampaign = (world, game) => list(game?.humanCountries).length <= 1 &&
  tradeEnabled(world, { game, scenarioId: game?.scenarioId ?? "default" });

export const emptyDemand = () => ({ gear: 0, vehicles: 0, divisions: 0 });
export function demandFor(demand, kind, count) {
  if (!(count > 0)) return;
  const kit = equipmentFor(kind);
  demand.gear += Math.ceil(kit.gear * count - 1e-8);
  demand.vehicles += Math.ceil(kit.vehicles * count - 1e-8);
}

export function callupNeeds(demand, batch, era, mix, types) {
  const count = batch.want - batch.raised;
  if (!(count > 0)) return;
  demand.divisions += count;
  const named = batch.unitType && troopTypeOf(types, batch.unitType);
  if (named) return demandFor(demand, named.base, count);
  const makeup = makeupOf(batch.want, era, mix, mixTypesOf(types, batch.owner));
  for (let i = batch.raised; i < makeup.length; i++) demandFor(demand, makeup[i].kind, 1);
}

// Legacy orders earned a day of progress each elapsed day. Import that
// time only once, including a zero if nothing can be made this morning.
export function startWork(row, date) {
  if (!Number.isSafeInteger(row.work)) {
    const elapsed = isCanonicalGameDate(row.since) ? Math.max(0, diffGameDays(row.since, date)) : 0;
    row.work = Math.min(unitWork(row), elapsed * SHIFT);
  } else row.work = Math.min(unitWork(row), queueWork(row));
}

// Preserve the dates of actual production during a skip without saving a
// new copy of every order every day. Repeated days share one statement.
export function recordOutput(site, date, receipt) {
  const { cost, used, work, completed } = receipt;
  site.changed = true;
  if (!cost) return;
  const bills = site.bills ??= [];
  const previous = bills.at(-1);
  if (!completed.length && previous && !previous.completed && previous.cost === cost &&
      materials.every(k => previous.used[k] === used[k]) &&
      ["civil", "gear", "vehicles", "air", "sea"].every(k => previous.work[k] === work[k]) &&
      addGameDays(previous.end, 1) === date) previous.end = date;
  else bills.push({ date, end: date, cost, used, work, ...(completed.length && { completed }) });
}

// A completed hull may wait for a port. Record the date it enters
// service, which need not be the day of its final construction bill.
export function deliveredUnit(site, date, service, type) {
  if (!site) return;
  site.changed = true;
  const entries = site.deliveries ??= [];
  const previous = entries.at(-1);
  if (previous?.date === date && previous.service === service && previous.type === type) previous.count++;
  else entries.push({ date, service, type, count: 1 });
}

export function postedIndustry(world, results) {
  if (!results?.length) return world;
  const industry = { ...world.modernDayTrade?.industry };
  for (const { owner, state, bills, deliveries, port, air } of results) {
    if (!Object.hasOwn(world.countryStats ?? {}, owner)) continue;
    industry[owner] = { ...state, port, ...(air === false && { air: false }), ...(bills?.length && { bills }), ...(deliveries?.length && { deliveries }) };
  }
  return { ...world, modernDayTrade: { ...world.modernDayTrade, version: 1, industry } };
}

export function productionBill(ledger, country, from, to) {
  const bills = ledger?.industry?.[country]?.bills;
  let total = 0n;
  for (const bill of list(bills)) {
    if (!Number.isSafeInteger(bill?.cost) || bill.cost <= 0 ||
        compareGameDates(bill.end, from) <= 0 || compareGameDates(bill.date, to) > 0) continue;
    const days = Math.min(diffGameDays(from, to), diffGameDays(from, bill.end),
      diffGameDays(bill.date, to) + 1, diffGameDays(bill.date, bill.end) + 1);
    if (days > 0) total += BigInt(days) * BigInt(bill.cost);
  }
  return total;
}

export function pendingForces(forces, owner) {
  const key = nameKey(owner);
  const own = row => nameKey(row?.owner) === key;
  return { air: list(forces?.hangars).filter(own), sea: list(forces?.yards).filter(own), land: list(forces?.callups).filter(own) };
}
