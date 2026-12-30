/*! Open Historia — strategic supplies in Modern Day. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { advanceModernDayFinance, movePublicFunds, modernDayFinanceView } from "./modernDayFinance.js";
import { emergencyControl, expireCrisisControls, priceTrade, RESERVE_DAY, RESERVE_LIMIT, sectors, stockUnits, tradeMarkets } from "./modernDayTrade.js";
import { finishSupplyProjects, productionSchedule } from "./productionProgram.js";
import { LIVE_WAR_STATUSES } from "./warRecord.js";

const keys = Object.keys(sectors);
// Game assumptions: the cost of a year's supply, expressed in GDP points.
const annualCost = { energy: 4, food: 5, metals: 2, industry: 6 };

// Only output left after meeting home demand can enter storage. Imports,
// installed but idle factories and supplies already drawn never refill it.
export const dailySurplus = row => Math.floor(Math.max(0, (row.domestic - 100) * RESERVE_DAY / 100) + 1e-8);
export const stockValue = (world, country, key, amount) =>
  Math.round(world.countryStats[country].economy.gdp * annualCost[key] * amount / (360 * RESERVE_DAY));

export function stockQuote(world, country, date, key, days, market) {
  if (!Object.hasOwn(sectors, key) || ![7, 30].includes(days) || !isCanonicalGameDate(date)) return null;
  const row = (market ?? tradeMarkets(world).get(country))?.rows[key];
  const book = row && modernDayFinanceView(world, country, date);
  if (!book) return null;
  const account = world.modernDayTrade?.reserves?.[country];
  if (account && (!isCanonicalGameDate(account.date) || compareGameDates(account.date, date) > 0)) return null;
  const stored = stockUnits(account, key);
  const added = Math.min(days * RESERVE_DAY, RESERVE_LIMIT - stored);
  if (added <= 0 || row.need) return null;
  const cost = Math.max(1, stockValue(world, country, key, added));
  const review = JSON.stringify([country, date, key, days, cost, stored, added, account?.revision ?? 0, book.cashMinor]);
  return { stored, added, cost, review, funded: BigInt(book.cashMinor) >= BigInt(cost) };
}

const save = (world, country, account) => {
  const trade = world.modernDayTrade;
  return { ...world, modernDayTrade: { ...trade, version: 1, reserves: { ...trade?.reserves, [country]: account } } };
};

export function releaseStamp(world, country, date) {
  const row = world.modernDayTrade?.reserves?.[country];
  return JSON.stringify([country, date, row?.revision, row?.hold, row?.units]);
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
    account.units = { ...old?.units, [sector.key]: draft.stored + draft.added };
    return { world: save(paid, country, account), title: t("Strategic reserves"),
      description: t(sectors[sector.key]) + " · " + t("{{value}} days", { value: (draft.stored + draft.added) / RESERVE_DAY }) };
  }
  if (type !== "release" || !old || !isCanonicalGameDate(old.date) || compareGameDates(old.date, date) > 0 ||
      !keys.some(key => stockUnits(old, key)) || typeof sector !== "boolean" || Boolean(old.hold) !== sector ||
      review !== releaseStamp(world, country, date) || !tradeMarkets(world).has(country)) return null;
  account.hold = !sector;
  return { world: priceTrade(save(world, country, account)), title: t("Strategic reserves"),
    description: t("Automatic release") + " · " + t(sector ? "On" : "Off") };
}

// A skip can pass several completions or the start and end of an embargo
// caused by a war. Only dated changes are projected back into the interval.
function checkpoints(opening, closing, from, date) {
  const days = new Set([date]);
  const include = d => {
    if (isCanonicalGameDate(d) && compareGameDates(d, from) > 0 && compareGameDates(d, date) < 0) days.add(d);
  };
  if (diffGameDays(from, date) > 1) {
    for (const country of Object.keys(opening.modernDayTrade?.projects ?? {})) {
      for (const row of productionSchedule(opening, country)) include(row.due);
    }
    for (const war of closing.wars ?? []) {
      include(war.startedDate);
      include(war.endedDate);
      include(war.lastUpdatedDate);
    }
  }
  for (const row of opening.modernDayTrade?.sanctions ?? []) {
    if (emergencyControl(row)) include(row.until);
  }
  for (const stock of Object.values(opening.modernDayTrade?.reserves ?? {})) include(stock?.date);
  return [...days].sort(compareGameDates);
}

function intervalWorld(world, closing, cursor) {
  const due = d => isCanonicalGameDate(d) && compareGameDates(d, cursor) <= 0;
  const wars = new Map((world.wars ?? []).filter(war => war.id).map(war => [war.id, war]));
  for (const war of closing.wars ?? []) {
    if (!war.id) continue;
    const old = wars.get(war.id);
    const live = LIVE_WAR_STATUSES.has(war.status);
    if (!live && due(war.endedDate ?? war.lastUpdatedDate)) wars.delete(war.id);
    else if ((!old && due(war.startedDate)) || (old && due(war.lastUpdatedDate))) {
      wars.set(war.id, live ? war : { ...war, status: "active" });
    }
  }
  const elapsed = finishSupplyProjects(world, cursor, {}, k => k, k => k);
  return { ...expireCrisisControls(elapsed.world, cursor).world, wars: [...wars.values(), ...(world.wars ?? []).filter(w => !w.id)] };
}

// One calendar for continuous days and skips. The opening market cushions
// the whole interval. Stop before a partial last day so the missing inputs
// change downstream production, jobs and prices on their actual dates.
function stockCalendar(world, opening, from, date, game, t, nameOf) {
  const reports = [];
  const reserves = { ...world.modernDayTrade?.reserves };
  const owners = Object.keys(opening.countryStats ?? {}).filter(country => {
    const account = reserves[country];
    return (!account || (isCanonicalGameDate(account.date) && compareGameDates(account.date, date) < 0))
      && (world.polityOverrides?.[country]?.status ?? "active") === "active";
  });
  const dates = checkpoints(opening, world, from, date);
  const jumping = diffGameDays(from, date) > 1;
  let cursor = from, frame = opening, reprice = false, posted = false, checkpoint = 0;
  const advance = (limit, financial) => {
    if (jumping && (cursor === from || cursor === dates[checkpoint])) {
      frame = intervalWorld(frame, world, cursor);
      if (cursor === dates[checkpoint]) checkpoint++;
    }
    const until = compareGameDates(limit, dates[checkpoint]) < 0 ? limit : dates[checkpoint];
    const markets = tradeMarkets({ ...frame,
      ...(financial && { modernDayFinance: financial.modernDayFinance }),
      modernDayTrade: { ...frame.modernDayTrade, reserves },
    });
    let days = diffGameDays(cursor, until);
    for (const country of owners) {
      const account = reserves[country];
      const rows = markets.get(country)?.rows;
      if (!rows || !account || compareGameDates(account.date, cursor) > 0) continue;
      for (const k of keys) {
        const draw = rows[k].draw;
        if (draw) days = Math.min(days, Math.floor(stockUnits(account, k) / draw));
      }
    }
    const next = addGameDays(cursor, days);
    for (const country of owners) {
      const old = reserves[country];
      const rows = markets.get(country)?.rows;
      if (!rows || (old && compareGameDates(old.date, cursor) > 0)) continue;
      let units;
      const empty = [];
      for (const k of keys) {
        const draw = rows[k].draw;
        const stored = stockUnits(old, k);
        const change = draw ? -draw * days : Math.min(RESERVE_LIMIT - stored, dailySurplus(rows[k]) * days);
        if (!change) continue;
        units ??= { ...old?.units };
        units[k] = stored + change;
        if (draw && units[k] < rows[k].need) reprice = true;
        if (draw && !units[k] && country === game.country) empty.push(t(sectors[k]));
      }
      // Also mark intervals with unchanged stocks. A replay of this skip
      // must not draw or refill them a second time at an earlier checkpoint.
      if (!units && (!old || old.hold)) continue;
      reserves[country] = { ...old, date: next, units: units ?? old.units };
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
    return { priced: priceTrade(financial, markets), end: cursor };
  }

  function close(financial) {
    while (owners.length && compareGameDates(cursor, date) < 0) advance(date);
    const settled = financial ?? world;
    const updated = posted ? { ...settled, modernDayTrade: { ...settled.modernDayTrade, version: 1, reserves } } : settled;
    return { world: financial || reprice ? priceTrade(updated) : updated, reports };
  }
  return { supplyInterval, close };
}

export function settleReserves(world, opening, from, date, game, t, nameOf) {
  if (!(diffGameDays(from, date) > 0)) return { world, reports: [] };
  return stockCalendar(world, opening, from, date, game, t, nameOf).close();
}

export function settleSupplyPeriod(period, t, nameOf) {
  const { world, before, game, fromDate, toDate } = period;
  if (!(diffGameDays(fromDate, toDate) > 0)) return { world, reports: [] };
  const calendar = stockCalendar(world, before ?? world, fromDate, toDate, game, t, nameOf);
  const accounted = advanceModernDayFinance({ ...period, supplyInterval: calendar.supplyInterval });
  return calendar.close(accounted);
}
