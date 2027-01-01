/*! Open Historia — market changes between industrial shifts. AGPL-3.0-or-later. */
import { addGameDays, diffGameDays } from "./gameDates.js";
import { checkpoints, intervalWorld } from "./supplyCalendar.js";
import { roomForStock, storeBalances } from "./stockBalances.js";
import { dailySurplus, priceTrade, sectors, stockUnits, tradeMarkets } from "./modernDayTrade.js";
import { factoryDay, openShift } from "./factoryLine.js";
import { factoryArea } from "./factoryAtlas.js";
import { activateUpgrade, commissionPlant, fitted, plantGain, upgradeKind } from "./factoryUpgrades.js";
import { openPlants, recordMarkets } from "./industry.js";

const resources = Object.keys(sectors);

// Only jobs that can change tomorrow's market need a private rehearsal.
// No financial value or bill from this projection is ever posted.
function shifts(world, markets, from, desk) {
  const active = new Map();
  for (const [owner, market] of markets) {
    const row = desk(world, owner, from, { market, activeOnly: true });
    if (row?.site.state.pace) active.set(owner, row);
  }
  return active;
}

// Factories consume their inputs after ordinary customers. The last
// partially covered day is a separate market, just as on the supply ledger.
function stockDays(world, markets, days) {
  for (const [owner, stock] of Object.entries(world.modernDayTrade?.reserves ?? {})) {
    const rows = markets.get(owner)?.rows;
    if (!rows || stock?.hold) continue;
    for (const key of resources) {
      const draw = rows[key].draw;
      if (draw) days = Math.min(days, Math.floor(stockUnits(stock, key, rows[key]) / draw));
    }
  }
  return days;
}

function balances(world, markets, active, days) {
  const reserves = { ...world.modernDayTrade?.reserves };
  for (const [owner, market] of markets) {
    const old = reserves[owner];
    const site = active.get(owner)?.site;
    let units;
    for (const k of resources) {
      const row = market.rows[k];
      const stored = stockUnits(old, k, row);
      const change = row.draw ? -row.draw : dailySurplus(row);
      const amount = site?.supplies[k]?.stored ?? stored + Math.min(roomForStock(stored), days * change);
      if (amount === stored) continue;
      units ??= {};
      units[k] = amount;
    }
    const balance = storeBalances(old, market.rows, units);
    if (balance !== old) reserves[owner] = balance;
  }
  return reserves;
}

function deliveries(active, date, days) {
  const opened = [];
  if (!active.size) return { days, opened };
  for (let day = 0; day < days; day++) {
    const today = addGameDays(date, day);
    let exhausted = false;
    for (const [owner, { site, demand, wings, ships }] of active) {
      openShift(site, today);
      const release = !site.hold && Object.values(site.supplies).filter(row => !row.protected && row.need && row.stored);
      const bill = factoryDay(site, demand, wings, ships);
      openPlants(site, bill);
      if (release && release.some(row => row.stored < row.need)) exhausted = true;
      for (const [i, kind] of bill.completed.entries()) {
        opened.push({ owner: bill.recipients?.[i] || owner, kind, region: bill.builtAt?.[i], transfer: Boolean(bill.recipients?.[i]) });
      }
    }
    if (exhausted || opened.length) return { days: day + 1, opened };
  }
  return { days, opened };
}

function commission(world, active, opened) {
  const industry = { ...world.modernDayTrade?.industry };
  for (const { owner, kind, region, transfer } of opened) {
    const row = { ...industry[owner] };
    commissionPlant(row, region, kind);
    industry[owner] = row;
    const recipient = transfer && active.get(owner)?.site;
    if (recipient) {
      const refit = upgradeKind(kind);
      if (refit) activateUpgrade(recipient, refit);
      else {
        recipient.state[kind]++;
        if (recipient.access && region) {
          const gain = plantGain(factoryArea(region), kind);
          recipient.equipment = fitted(recipient.equipment, kind, gain);
          recipient.product += gain;
        }
      }
    }
  }
  return industry;
}

// A site opened at close starts buying energy on the following morning.
// Reprice all buyers together only on dates with a change, never for a
// separate factory, country or idle day. The caller supplies one quarter.
export function planMarkets(sites, world, from, until, closing = world, refresh, responseDays, desk, opening) {
  if (!sites.length || !until) return;
  const dates = checkpoints(world, closing, from, until, responseDays);
  const building = Object.values(world.modernDayTrade?.industry ?? {}).some(row => row?.builds?.length);
  const stored = Object.values(world.modernDayTrade?.reserves ?? {}).some(row => row?.units && !row.hold);
  if (!refresh && (diffGameDays(from, until) <= 1 || (!building && !stored && dates.length === 1))) return;
  let frame = world, date = from, index = 0;
  let markets = opening ?? tradeMarkets(frame);
  if (refresh) recordMarkets(sites, frame, date, markets);
  if (diffGameDays(from, until) <= 1) return;
  const active = shifts(world, markets, from, desk);
  while (date !== until) {
    const available = stockDays(frame, markets, diffGameDays(date, dates[index]));
    const { days, opened } = deliveries(active, date, available);
    if (days <= 0) throw new Error("Invalid factory interval.");
    date = addGameDays(date, days);
    if (date === until) break;
    const reserves = balances(frame, markets, active, days);
    if (date === dates[index]) {
      frame = intervalWorld(frame, closing, date, responseDays);
      index++;
    }
    const industry = opened.length && commission(frame, active, opened);
    frame = { ...frame, modernDayTrade: { ...frame.modernDayTrade, reserves, ...(industry && { industry }) } };
    markets = tradeMarkets(frame);
    frame = priceTrade(frame, markets);
    recordMarkets(sites, frame, date, markets);
    recordMarkets([...active.values()].map(row => row.site), frame, date, markets);
  }
}
