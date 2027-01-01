/*! Open Historia — strategic supplies in Modern Day. AGPL-3.0-or-later (see LICENSE). */
import { reserveOffers, reserveShipments, sellToReserves } from "./reserveOffers.js";
import { reserveHeld, roomForStock, storeBalances } from "./stockBalances.js";
import { investmentPostings } from "./investmentCalendar.js";
import { stockPrice } from "./commodityMarket.js";
import { materialBalance, materials } from "./factoryLine.js";
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { advanceModernDayFinance, movePublicFunds, modernDayFinanceView } from "./modernDayFinance.js";
import { dailySurplus, priceTrade, RESERVE_DAY, RESERVE_LIMIT, sectors, stockUnits, tradeMarkets } from "./modernDayTrade.js";
import { checkpoints, intervalWorld } from "./supplyCalendar.js";

const keys = Object.keys(sectors);
// Only output left after meeting home demand can enter storage. Imports,
// installed but idle factories and supplies already drawn never refill it.
export { dailySurplus };
export function stockValue(world, country, key, amount, current) {
  const row = current ?? tradeMarkets(world).get(country)?.rows[key];
  return row ? stockPrice(key, row, amount / (365 * RESERVE_DAY)) : 0;
}

// The last draw can be a fraction of a shift. Date the stockout at the
// close of that day, the same midnight as the depletion report.
export function stockOutlook(account, row, key, date, factoryUse = 0) {
  const held = reserveHeld(account, key);
  const amount = stockUnits(account, key, row);
  const surplus = dailySurplus(row);
  const change = factoryUse > 0 && materials.includes(key)
    ? materialBalance(key, { need: row.need, surplus }, amount, held, factoryUse).change
    : !held && amount && row.need ? -Math.min(amount, row.need) : Math.min(roomForStock(amount), surplus);
  const days = change < 0 ? Math.ceil(amount / -change) : 0;
  const empty = days && days <= 3650 && isCanonicalGameDate(date) ? addGameDays(date, days) : null;
  const volume = row.demand * amount / (365 * RESERVE_DAY);
  return { amount, volume, change, held, empty };
}

export function stockQuote(world, country, date, key, days, markets) {
  if (!Object.hasOwn(sectors, key) || ![7, 30, "max"].includes(days) || !isCanonicalGameDate(date)) return null;
  if (!(markets instanceof Map)) markets = tradeMarkets(world);
  const row = markets.get(country)?.rows[key];
  const book = row && modernDayFinanceView(world, country, date);
  if (!book) return null;
  const account = world.modernDayTrade?.reserves?.[country];
  if (account && (!isCanonicalGameDate(account.date) || compareGameDates(account.date, date) > 0)) return null;
  const stored = stockUnits(account, key, row);
  const offers = reserveOffers(world, markets, country, key, date);
  if (!offers) return null;
  const limit = Math.min(offers.available, roomForStock(stored));
  const added = days === "max" ? limit : Math.min(days * RESERVE_DAY, roomForStock(stored));
  if (added <= 0 || added > limit) return null;
  const lots = reserveShipments(offers, added);
  if (!lots) return null;
  const cost = Math.max(1, stockValue(world, country, key, added, row));
  const review = JSON.stringify([country, date, key, days, cost, stored, added, row.demand, account?.revision ?? 0,
    book.cashMinor, offers.buyer, lots]);
  return { stored, added, days, limit, cost, review, buyer: offers.buyer, lots, demand: row.demand, funded: BigInt(book.cashMinor) >= BigInt(cost) };
}

const save = (world, country, account) => {
  const trade = world.modernDayTrade;
  return { ...world, modernDayTrade: { ...trade, version: 1, reserves: { ...trade?.reserves, [country]: account } } };
};

export function releaseStamp(world, country, date) {
  const row = world.modernDayTrade?.reserves?.[country];
  return JSON.stringify([country, date, row?.revision, row?.hold, row?.units, row?.basis, row?.protected]);
}

export function reserveDecision(world, country, date, request, t) {
  const { type, sector, review } = request;
  const old = world.modernDayTrade?.reserves?.[country];
  const account = { ...old, date, revision: (old?.revision ?? 0) + 1 };
  const draft = type === "stock" && stockQuote(world, country, date, sector?.key, sector?.days);
  if (type === "stock") {
    if (!draft?.funded || draft.review !== review) return null;
    const paid = movePublicFunds(world, country, date, -BigInt(draft.cost));
    if (!paid) return null;
    const next = storeBalances(account, { [sector.key]: draft }, { [sector.key]: draft.stored + draft.added });
    return { world: save(sellToReserves(paid, date, sector.key, draft), country, next), title: t("Strategic reserves"),
      description: t(sectors[sector.key]) + " · " + t("{{value}} days", { value: (draft.stored + draft.added) / RESERVE_DAY }) };
  }
  if ((old && (!isCanonicalGameDate(old.date) || compareGameDates(old.date, date) > 0)) ||
      review !== releaseStamp(world, country, date) || !tradeMarkets(world).has(country)) return null;
  if (type === "protectStock") {
    const key = sector?.key, protect = sector?.protect;
    if (!keys.includes(key) || typeof protect !== "boolean" || (old?.protected?.[key] === true) === protect) return null;
    const locked = keys.filter(k => k === key ? protect : old?.protected?.[k] === true);
    if (locked.length) account.protected = Object.fromEntries(locked.map(k => [k, true]));
    else delete account.protected;
    return { world: priceTrade(save(world, country, account)), title: t("Strategic reserves"),
      description: t(sectors[key]) + " · " + t("Protect this reserve") + " · " + t(protect ? "On" : "Off") };
  }
  if (type !== "release" || typeof sector !== "boolean" || Boolean(old?.hold) !== sector) return null;
  account.hold = !sector;
  return { world: priceTrade(save(world, country, account)), title: t("Strategic reserves"),
    description: t("Automatic release") + " · " + t(sector ? "On" : "Off") };
}

// Spend the factory's inputs once, on the dates on which it worked.
// A busy factory can empty a reserve sooner than ordinary consumers.
// Return the first such date so unrelated countries still settle in bulk.
function factoryStock(rows, account, bills, cursor, days) {
  const change = {};
  for (const k of materials) {
    const row = rows[k];
    const flow = { need: row.need, surplus: dailySurplus(row) };
    const opening = stockUnits(account, k, row);
    let stored = opening, elapsed = 0;
    for (let i = 0; i <= bills.length && elapsed < days; i++) {
      const row = bills[i];
      const first = row ? Math.max(0, diffGameDays(cursor, row.date) - 1) : days;
      const end = row ? Math.min(days, diffGameDays(cursor, row.end)) : days;
      if (end <= elapsed) continue;
      const advance = (to, used) => {
        if (to <= elapsed) return;
        const { change: perDay, draw } = materialBalance(k, flow, stored, reserveHeld(account, k), used);
        if (draw && perDay < 0) {
          const covered = Math.floor((stored - draw) / -perDay) + 1;
          days = Math.min(days, elapsed + covered);
        }
        const until = Math.min(to, days);
        stored = Math.max(0, Math.min(Math.max(RESERVE_LIMIT, stored), stored + perDay * (until - elapsed)));
        elapsed = until;
      };
      advance(first, 0);
      if (row) advance(end, row.used[k]);
    }
    change[k] = stored - opening;
  }
  return { change, days };
}

// One calendar for continuous days and skips. The opening market cushions
// the whole interval. Stop before a partial last day so the missing inputs
// change downstream production, jobs and prices on their actual dates.
function stockCalendar(world, opening, from, date, game, t, nameOf, responseDays) {
  const reports = [];
  const reserves = { ...world.modernDayTrade?.reserves };
  const owners = Object.keys(opening.countryStats ?? {}).filter(country => {
    const account = reserves[country];
    return (!account || (isCanonicalGameDate(account.date) && compareGameDates(account.date, date) < 0))
      && (world.polityOverrides?.[country]?.status ?? "active") === "active";
  });
  const dates = checkpoints(opening, world, from, date, responseDays);
  const production = new Map(Object.entries(world.modernDayTrade?.industry ?? {})
    .filter(([, row]) => Array.isArray(row.bills) && row.bills.some(b => compareGameDates(b.end, from) > 0))
    .map(([owner, row]) => [owner, row.bills]));
  const jumping = diffGameDays(from, date) > 1;
  const portfolio = investmentPostings(opening, world, from, date, game, responseDays);
  let cursor = from, frame = opening, reprice = false, posted = false, checkpoint = 0;
  const advance = (limit, financial) => {
    if (jumping && (cursor === from || cursor === dates[checkpoint])) {
      frame = intervalWorld(frame, world, cursor, responseDays);
      if (cursor === dates[checkpoint]) checkpoint++;
    }
    const until = compareGameDates(limit, dates[checkpoint]) < 0 ? limit : dates[checkpoint];
    const markets = tradeMarkets({ ...frame,
      ...(financial && { modernDayFinance: financial.modernDayFinance }),
      modernDayTrade: { ...frame.modernDayTrade, reserves },
    }, undefined, cursor === from ? frame : financial ?? frame);
    let days = diffGameDays(cursor, until);
    for (const country of owners) {
      const account = reserves[country];
      const rows = markets.get(country)?.rows;
      if (!rows || !account || compareGameDates(account.date, cursor) > 0) continue;
      for (const k of keys) {
        const draw = rows[k].draw;
        if (draw) days = Math.min(days, Math.floor(stockUnits(account, k, rows[k]) / draw));
      }
    }
    for (const [country, bills] of production) {
      const rows = markets.get(country)?.rows;
      const account = reserves[country];
      if (!rows || !account || compareGameDates(account.date, cursor) > 0 || !materials.some(k => rows[k].draw)) continue;
      days = factoryStock(rows, account, bills, cursor, days).days;
    }
    const next = addGameDays(cursor, days);
    for (const country of owners) {
      const old = reserves[country];
      const rows = markets.get(country)?.rows;
      if (!rows || (old && compareGameDates(old.date, cursor) > 0)) continue;
      let units;
      const factories = production.get(country);
      const supplies = factories && factoryStock(rows, old, factories, cursor, days).change;
      const empty = [];
      for (const k of keys) {
        const draw = rows[k].draw;
        const stored = stockUnits(old, k, rows[k]);
        const change = supplies?.[k] ?? (draw ? -draw * days : Math.min(roomForStock(stored), dailySurplus(rows[k]) * days));
        if (!change) continue;
        units ??= {};
        units[k] = stored + change;
        if (draw && units[k] < rows[k].need) reprice = true;
        if (change < 0 && !units[k] && country === game.country) empty.push(t(sectors[k]));
      }
      // Also mark intervals with unchanged stocks. A replay of this skip
      // must not draw or refill them a second time at an earlier checkpoint.
      const balance = storeBalances(old, rows, units);
      if (balance === old && (!old || old.hold)) continue;
      reserves[country] = { ...balance, date: next };
      posted = true;
      if (empty.length) reports.push({ id: "reserves-empty-" + next + "-" + country, date: next, round: game.round,
        title: nameOf(country) + " · " + t("Reserves depleted"), description: empty.join(" · "),
        kind: "world", source: "clock", playerRelated: country === game.country, audience: [country], concerns: [country] });
    }
    cursor = next;
    return markets;
  };

  function supplyInterval(financial, start, limit) {
    if (start !== cursor) throw new Error("Supply calendar out of sync.");
    const markets = advance(limit, financial);
    // A closing ledger may no longer list every original trading country.
    for (const country of markets.keys()) if (!financial.countryStats?.[country]) markets.delete(country);
    const priced = priceTrade(financial, markets);
    const result = { priced, end: cursor };
    if (portfolio) result.income = portfolio.post({ ...priced, modernDayTrade: { ...priced.modernDayTrade, reserves } }, start, cursor);
    return result;
  }

  function close(financial) {
    while (owners.length && compareGameDates(cursor, date) < 0) advance(date);
    const settled = financial && portfolio ? portfolio.close(financial) : financial ?? world;
    const traded = settled.modernDayTrade?.spot;
    const expired = traded && isCanonicalGameDate(traded.date) && compareGameDates(traded.date, date) < 0;
    let updated = settled;
    if (posted || expired) {
      const ledger = { ...settled.modernDayTrade, version: 1, ...(posted && { reserves }) };
      if (expired) delete ledger.spot;
      updated = { ...settled, modernDayTrade: ledger };
    }
    return { world: financial || reprice ? priceTrade(updated) : updated, reports };
  }
  return { supplyInterval, close };
}

export function settleReserves(world, opening, from, date, game, t, nameOf, responseDays) {
  if (!(diffGameDays(from, date) > 0)) return { world, reports: [] };
  return stockCalendar(world, opening, from, date, game, t, nameOf, responseDays).close();
}

export function settleSupplyPeriod(period, t, nameOf) {
  const { world, before, game, fromDate, toDate } = period;
  if (!(diffGameDays(fromDate, toDate) > 0)) return { world, reports: [] };
  const calendar = stockCalendar(world, before ?? world, fromDate, toDate, game, t, nameOf, period.responseDays);
  const accounted = advanceModernDayFinance({ ...period, supplyInterval: calendar.supplyInterval });
  return calendar.close(accounted);
}
