/*! Open Historia — Modern Day industry, common to the treasury, map and factories. AGPL-3.0-or-later. */
import { factoryRegions, localIndustry } from "./factoryRegions.js";
import { externalPlant } from "./factoryReceipts.js";
import { factoryArea, plantKinds, startingPlants } from "./factoryAtlas.js";
import { activateUpgrade, commissionPlant, fitted, plantGain, upgradeKind } from "./factoryUpgrades.js";
import { manufacturingDelays } from "./industrialGoods.js";
import { policyFor } from "./budgetPolicy.js";
import { outputFactor } from "./workforce.js";
import { payroll } from "./factoryPayroll.js";
import { openingName, priorEconomies } from "./modernDayNames.js";
import { managedPublicAccount, supportedSheet, supportedWorld } from "./projectAllowance.js";
import { dailySurplus, stockUnits, tradeEnabled } from "./modernDayTrade.js";
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { nameKey } from "./forces/parties.js";
import { equipmentFor, materials, queueWork, SHIFT, unitWork } from "./factoryLine.js";
import { mixTypesOf, troopTypeOf } from "./forces/troopTypes.js";
import { makeupOf } from "./forces/muster.js";

const list = value => Array.isArray(value) ? value : [];
export { startingPlants };

// localIndustry has already counted the actual factories on the map.
// Combine only the daily supply scale and utilisation of the former sites.
function industrialBase(world, owner) {
  const base = startingPlants(openingName(world, owner));
  const members = priorEconomies(world, owner);
  if (!base || !members.length) return base;
  let scale = base.scale, running = base.utilisation * scale;
  for (const member of members) {
    const other = startingPlants(member);
    if (!other) return null;
    scale += other.scale;
    running += other.utilisation * other.scale;
  }
  return { ...base, scale, utilisation: running / scale };
}

export function productionSite(world, owner, market, { air = true, port = true, navy = port, hostPorts, account } = {}) {
  const base = industrialBase(world, owner);
  const sheet = world.countryStats?.[owner];
  if (!market || !base || !supportedWorld(world) || !supportedSheet(sheet) ||
    (account && !managedPublicAccount(account))) return null;
  const trade = world.modernDayTrade;
  const reserve = trade?.reserves?.[owner];
  const supplies = {};
  const frame = marketConditions(world, owner, market, base);
  for (const k of materials) {
    supplies[k] = { ...frame.rows[k], stored: stockUnits(reserve, k, frame.rows[k]) };
    if (reserve?.protected?.[k] === true) supplies[k].protected = true;
  }
  const local = localIndustry(world, owner);
  const hosts = local.access?.hosts;
  return { owner, ...local, base, ...(local.access && frame.labour && { labour: frame.labour }),
    speed: frame.speed, business: frame.business, supplies, delays: frame.delays,
    ...(hosts && { hostPorts: navy ? hostPorts ?? hosts : [] }),
    hold: Boolean(reserve?.hold), port, air };
}

function marketConditions(world, owner, market, base) {
  const rows = {};
  for (const k of materials) {
    const row = market.rows[k];
    rows[k] = { demand: row.demand, need: row.need, gap: row.gap, surplus: dailySurplus(row) };
  }
  const mill = market.rows.industry;
  const damage = Math.min(100, Math.max(0, mill.reconstruction || 0));
  rows.industry.mill = { capacity: mill.capacity, imports: mill.imports, exported: mill.exported, missing: mill.inputGap, damage };
  const domestic = world.modernDayFinance?.byPolity?.[owner]?.market;
  const output = outputFactor(domestic, "industry");
  const speed = Math.round(SHIFT * base.utilisation * output * (1 - damage / 100));
  return { rows, speed, labour: payroll(world, owner, domestic), business: policyFor(world, owner).business, delays: manufacturingDelays(market.goods) };
}

// Only changed inputs enter the worker. A new shipment can alter the
// labour supply without changing the amount of fuel in this country.
export function recordMarkets(sites, frame, date, markets) {
  for (const site of sites) {
    const market = markets.get(site.owner);
    if (!market) continue;
    const next = marketConditions(frame, site.owner, market, site.base);
    const prior = site.changes?.at(-1);
    const previous = prior?.rows ?? site.supplies;
    // The projected stock account has paid for all previous shifts.
    // Carry its physical balance into the new day's units exactly once.
    for (const k of materials) {
      if (next.rows[k].demand !== previous[k].demand) {
        next.rows[k].stored = stockUnits(frame.modernDayTrade?.reserves?.[site.owner], k, next.rows[k]);
      }
    }
    const same = materials.every(k => next.rows[k].stored === undefined && next.rows[k].gap === previous[k].gap &&
      next.rows[k].surplus === previous[k].surplus);
    if (same && JSON.stringify(next.labour) === JSON.stringify(prior ? prior.labour : site.labour) &&
        JSON.stringify(next.delays) === JSON.stringify(prior ? prior.delays : site.delays) &&
        next.business === (prior?.business ?? site.business) && next.speed === (prior?.speed ?? site.speed) &&
        JSON.stringify(previous.industry.mill) === JSON.stringify(next.rows.industry.mill)) continue;
    (site.changes ??= []).push({ date, ...next });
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

// Estimates need the new jobs on the same shift as a posted run. Only
// a run with a settlement date writes the product history.
export function openPlants(site, receipt, date) {
  if (!site.access || (!receipt.opened && !receipt.upgraded)) return;
  let next = site.equipment;
  for (const [i, kind] of receipt.completed.entries()) {
    if (!receipt.builtAt?.[i] || receipt.recipients?.[i]) continue;
    const area = factoryArea(receipt.builtAt[i]);
    if (area) next = fitted(next, kind, plantGain(area, kind));
  }
  const amount = site.product + (receipt.opened ?? 0);
  const bonus = (site.bonus ?? 0) + (receipt.upgraded ?? 0);
  if (date) recordProduct(site, date, amount, bonus, next);
  else {
    site.product = amount;
    site.equipment = next;
    if (bonus) site.bonus = bonus;
  }
}

// Preserve the dates of actual production during a skip without saving a
// new copy of every order every day. Repeated days share one statement.
export function recordOutput(site, date, receipt) {
  const { cost, used, work, completed } = receipt;
  openPlants(site, receipt, date);
  site.changed = true;
  if (!cost) return;
  const bills = site.bills ??= [];
  const previous = bills.at(-1);
  if (!completed.length && previous && !previous.completed && previous.cost === cost &&
      materials.every(k => previous.used[k] === used[k]) &&
      ["civil", "gear", "vehicles", "air", "sea"].every(k => previous.work[k] === work[k]) &&
      addGameDays(previous.end, 1) === date) previous.end = date;
  else bills.push({ date, end: date, cost, used, work, ...(completed.length && { completed }),
    ...(receipt.builtAt && { builtAt: receipt.builtAt }), ...(receipt.recipients && { recipients: receipt.recipients }) });
}

// A shift opens a plant at close. The next morning may change its
// operator again on the very same date. Keep only the final reading.
export function recordProduct(site, date, amount, bonus = site.bonus ?? 0, equipment = site.equipment) {
  const value = Math.max(0, Math.round(amount));
  const extra = Math.max(0, Math.round(bonus));
  const prior = Math.round(site.product), oldBonus = Math.round(site.bonus ?? 0);
  const previous = site.equipment;
  site.product = amount;
  if (equipment) site.equipment = equipment;
  if (bonus || site.bonus) site.bonus = bonus;
  if (prior === value && extra === oldBonus && (!extra || previous === equipment ||
      plantKinds.every(k => previous?.capacity[k] === equipment?.capacity[k] &&
        previous?.payroll?.[k] === equipment?.payroll?.[k] &&
        previous?.upgraded?.[k] === equipment?.upgraded?.[k] && previous?.gains?.[k] === equipment?.gains?.[k]))) return;
  site.changed = true;
  const before = addGameDays(date, -1);
  const entry = (d, base, gain, stock) => stock ? [d, base, gain, stock] : gain ? [d, base, gain] : [d, base];
  const changes = site.productionDates ??= [entry(before, prior, oldBonus, previous)];
  if (changes.at(-1)?.[0] === date) changes.pop();
  changes.push(entry(date, value, extra, equipment));
}

// Each host receives its own physical location, capacity and productive
// value. No extra cost, inventory or export claim is posted to the host.
export function grantFinishedPlants(sites, receipt, date) {
  for (const [i, host] of receipt.recipients.entries()) {
    if (!host) continue;
    const site = sites.get(nameKey(host));
    const kind = receipt.completed[i], region = receipt.builtAt[i];
    site.state.revision++;
    commissionPlant(site.state, region, kind);
    const refit = upgradeKind(kind);
    const gain = plantGain(factoryArea(region), kind);
    const next = fitted(site.equipment, kind, gain);
    if (refit) {
      activateUpgrade(site, refit);
      recordProduct(site, date, site.product, (site.bonus ?? 0) + gain, next);
    } else recordProduct(site, date, site.product + gain, site.bonus, next);
    site.changed = true;
  }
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
  for (const { owner, state, bills, deliveries, productionDates, productionThrough, port, air } of results) {
    if (!Object.hasOwn(world.countryStats ?? {}, owner)) continue;
    industry[owner] = { ...state, port, ...(productionDates?.length && { productionDates, productionThrough: productionThrough ?? productionDates.at(-1)[0] }), ...(air === false && { air: false }), ...(bills?.length && { bills }), ...(deliveries?.length && { deliveries }) };
  }
  const next = { ...world, modernDayTrade: { ...world.modernDayTrade, version: 1, industry } };
  if (!results.some(site => site.handoffs)) return next;
  const book = factoryRegions(next);
  if (!book) return next;
  const received = { ...industry };
  for (const site of results) {
    for (const bill of site.handoffs ?? []) {
      for (const [i, host] of bill.recipients.entries()) {
        if (!host || !Object.hasOwn(world.countryStats ?? {}, host)) continue;
        const row = { host, kind: bill.completed[i], region: bill.builtAt[i] };
        const prior = received[host] === industry[host] ? null : received[host];
        const entry = externalPlant(book, received, row, bill.date, site.productionThrough, prior);
        if (entry) received[host] = entry;
      }
    }
  }
  return { ...next, modernDayTrade: { ...next.modernDayTrade, industry: received } };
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
