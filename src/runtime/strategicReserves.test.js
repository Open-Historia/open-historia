/*! Open Historia — coverage, industrial inputs and strategic stocks. AGPL-3.0-or-later (see LICENSE). */
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "./gameState.js";
import { addGameDays } from "./gameDates.js";
import { modernDayFinanceView, writeModernDayCash } from "./modernDayFinance.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { priceTrade, previewSanctions, RESERVE_DAY, stockUnits, tradeMarkets } from "./modernDayTrade.js";
import { supplyDecision } from "./supplyDecisions.js";
import { finishSupplyProjects } from "./productionProgram.js";
import { dailySurplus, releaseStamp, settleReserves, stockQuote, stockValue } from "./strategicReserves.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const owner = "Portugal", game = { ...read("game"), country: owner };
const first = game.gameDate, day = n => addGameDays(first, n);
const t = k => k;
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
writeModernDayCash(origin, owner, 9000000000000, first);
const account = world => world.modernDayTrade?.reserves?.[owner];
const market = world => tradeMarkets(world).get(owner);
const treasury = world => modernDayFinanceView(world, owner, first);
const decide = (world, type, sector, review, extra = {}) => supplyDecision({ world, game, events: [] },
  { type, actor: owner, target: owner, sector, review, revision: 0, ...extra }, "default", t, t);
const purchase = (world, key = "energy", days = 7) =>
  decide(world, "stock", { key, days }, stockQuote(world, owner, first, key, days).review).world;
const release = (world, auto) => decide(world, "release", auto, releaseStamp(world, owner, first));
const close = world => ({ ...world, blockades: [{ country: owner, pressure: 1 }] });
const elapsed = (opening, n, final = opening, start = 0) => settleReserves(final, opening, day(start), day(n), game, t, t);
const reload = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + " " + b);

test("a confirmed stock purchase is a single cash entry, capped at 30 days and never funded with credit", () => {
  const opening = structuredClone(origin);
  const review = stockQuote(origin, owner, first, "energy", 7);
  const world = reload(purchase(origin));
  assert.deepEqual(origin, opening);
  assert.equal(treasury(origin).cashMinor - treasury(world).cashMinor, review.cost);
  assert.equal(stockUnits(account(world), "energy"), 7 * RESERVE_DAY);
  assert.equal(decide(world, "stock", { key: "energy", days: 7 }, review.review), null);
  assert.equal(decide(origin, "stock", { key: "food", days: 7 }, review.review), null);
  assert.equal(decide(origin, "stock", { key: "energy", days: 7 }, review.review, { revision: 2 }), null);
  const next = stockQuote(world, owner, first, "energy", 30);
  assert.equal(next.added, 23 * RESERVE_DAY);
  const topped = purchase(world, "energy", 30);
  assert.equal(stockQuote(topped, owner, first, "energy", 7), null);
  assert.equal(stockQuote(origin, owner, first, "energy", 500), null);
  assert.equal(stockQuote(origin, owner, first, "__proto__", 7), null);
  assert.equal(stockQuote(close(origin), owner, first, "energy", 7), null);
  const poor = { ...origin };
  writeModernDayCash(poor, owner, 0, first);
  const cost = stockQuote(poor, owner, first, "energy", 7);
  assert.ok(!cost.funded);
  assert.equal(decide(poor, "stock", { key: "energy", days: 7 }, cost.review), null);
});

test("energy and metal disruptions idle industry. Finished goods cannot retroactively replace missing inputs", () => {
  const buffered = purchase(purchase(origin), "metals");
  const severe = market(close(origin));
  assert.ok(severe.rows.industry.domestic < 92);
  near(severe.rows.industry.domestic, 92 * (1 - .35 * .81 - .20 * .29));
  assert.equal(severe.rows.industry.delivered, 0);
  const supplied = market(close(buffered));
  near(supplied.rows.industry.domestic, 92);
  near(supplied.rows.industry.shortage, 8);
  assert.equal(supplied.rows.energy.delivered, 0);
  assert.equal(supplied.rows.energy.covered, 81);
  assert.ok(supplied.competitiveness > severe.competitiveness);
  for (const w of [buffered, close(buffered), close(origin)]) {
    for (const m of tradeMarkets(w).values()) for (const r of Object.values(m.rows)) {
      near(Math.min(r.domestic, 100) + r.delivered + r.covered + r.shortage, 100);
      assert.ok(r.gap >= 0 && r.draw >= 0 && r.covered >= 0 && r.shortage >= 0);
    }
  }
});

test("a stock cushions sanctions without reopening trade, restoring customs receipts or changing independence", () => {
  const embargo = world => previewSanctions(world, "United States", owner, "energy", first);
  const unprotected = embargo(origin);
  const buffered = embargo(purchase(origin));
  assert.equal(buffered.after.pressure, unprotected.after.pressure);
  assert.equal(buffered.after.rows.energy.delivered, unprotected.after.rows.energy.delivered);
  assert.equal(buffered.after.independence, unprotected.after.independence);
  assert.equal(buffered.after.shortage, 0);
  assert.equal(buffered.after.effects.gdpGrowth, 0);
  assert.ok(treasury(buffered.world).allocation.lostCustomsMinor > 0);
  assert.equal(treasury(buffered.world).allocation.lostCustomsMinor, treasury(unprotected.world).allocation.lostCustomsMinor);
  assert.equal(stockQuote(buffered.world, owner, first, "energy", 7), null);
  assert.deepEqual(priceTrade(buffered.world), buffered.world);
});

test("holding a stock suspends automatic use, and switching back restores cover without duplicating an order", () => {
  const w = close(purchase(origin));
  const held = release(w, false).world;
  assert.equal(release(held, false), null);
  assert.equal(market(held).rows.energy.shortage, 81);
  const preserved = elapsed(held, 100).world;
  assert.deepEqual(account(preserved), account(held));
  assert.ok(stockUnits(preserved.modernDayTrade.reserves.Russia, "energy") > 0);
  const open = release(held, true).world;
  assert.equal(market(open).rows.energy.shortage, 0);
  const end = elapsed(open, 8);
  assert.equal(account(end.world).units.energy, 520000);
  near(market(end.world).rows.energy.shortage, 29);
  assert.equal(end.reports.length, 0);
  const next = elapsed(end.world, 9);
  assert.equal(account(next.world).units.energy, 0);
  assert.equal(next.reports.length, 1);
  assert.equal(next.reports[0].date, day(9));
  assert.equal(elapsed(next.world, 10).reports.length, 0);
  assert.equal(treasury(next.world).cashMinor, treasury(w).cashMinor);
});

test("a long skip spends identical stocks to daily use across two openings and a partial day", () => {
  const w = close(purchase(purchase(purchase(origin), "metals", 30), "industry", 30));
  w.modernDayTrade.projects = { [owner]: { key: "energy", due: day(5) } };
  w.modernDayTrade.queues = { [owner]: [{ key: "industry", serial: 8, cost: 123 }] };
  const finish = (world, n) => finishSupplyProjects(world, day(n), game, t, t).world;
  const skip = elapsed(w, 130, finish(w, 130));
  let live = w;
  const reports = [];
  for (let i = 1; i <= 130; ++i) {
    const next = elapsed(live, i, finish(live, i), i - 1);
    reports.push(...next.reports);
    live = next.world;
  }
  assert.deepEqual(account(skip.world).units, account(live).units);
  assert.deepEqual(skip.reports, reports);
  const duplicate = elapsed(skip.world, 130);
  assert.deepEqual(duplicate.world, skip.world);
  assert.equal(duplicate.reports.length, 0);
  const after = elapsed(w, 6, finish(w, 6)).world;
  assert.equal(account(after).units.energy, (7 - 5 * .81 - .71).toFixed(2) * RESERVE_DAY);
  assert.deepEqual(elapsed(after, 6).world, after);
});

test("a short war entirely inside one jump draws only during the closed days, with no free supplies", () => {
  const w = purchase(origin, "energy", 30);
  const war = { id: "short", status: "active", startedDate: day(7), sideA: [owner], sideB: ["United States"] };
  const closing = { ...w, wars: [{ ...war, status: "ended", endedDate: day(16) }] };
  const spent = elapsed(w, 40, closing);
  const daily = market({ ...w, wars: [war] }).rows.energy.draw;
  assert.ok(daily > 0);
  assert.equal(stockUnits(account(spent.world), "energy"), 30 * RESERVE_DAY - daily * 9);
  assert.equal(market(spent.world).rows.energy.covered, 0);
});

test("domestic surplus enters storage even with an empty treasury and no prior stock account", () => {
  const opening = structuredClone(origin);
  writeModernDayCash(opening, owner, 0, first);
  opening.modernDayTrade = { ...opening.modernDayTrade, capacity: { [owner]: { energy: 100, food: 53, metals: 62 } } };
  const { energy, metals, food } = market(opening).rows;
  const perDay = dailySurplus(energy);
  assert.ok(perDay > 0 && energy.exported > 0);
  near(perDay + energy.exported * 10000, 190000);
  assert.ok(dailySurplus(food) > 0 && dailySurplus(metals) > 0);
  assert.equal(stockUnits(account(opening), "energy"), 0);
  const next = reload(elapsed(opening, 7).world);
  assert.equal(stockUnits(account(next), "energy"), perDay * 7);
  assert.equal(stockUnits(account(next), "food"), dailySurplus(food) * 7);
  assert.equal(stockUnits(account(next), "metals"), dailySurplus(metals) * 7);
  assert.equal(stockUnits(account(next), "industry"), 0);
  assert.equal(treasury(next).cashMinor, 0);
  assert.ok(stockValue(next, owner, "energy", perDay * 7) > 0);
  assert.equal(stockValue(next, owner, "energy", 0), 0);
  assert.ok(market(opening).rows.industry.delivered > 0);
  assert.equal(dailySurplus({ domestic: 100, delivered: 99 }), 0);
  assert.equal(dailySurplus({ domestic: 99, capacity: 130, draw: RESERVE_DAY }), 0);
  assert.deepEqual(account(elapsed(opening, 7, next).world), account(next));
  assert.equal(stockUnits(account(elapsed(opening, 365).world), "energy"), Math.min(30 * RESERVE_DAY, perDay * 365));
  const local = { ...opening, countryStats: { [owner]: opening.countryStats[owner] } };
  assert.equal(dailySurplus(market(local).rows.energy), 190000);
  assert.equal(stockUnits(account(elapsed(local, 365).world), "energy"), 30 * RESERVE_DAY);
});

test("holding only stops withdrawals. A daily clock, a skip and a reload fill identical reserves", () => {
  const opening = release(purchase(origin), false).world;
  opening.modernDayTrade.capacity = { [owner]: { energy: 100, industry: 45 } };
  const batch = elapsed(opening, 12).world;
  let clock = opening;
  for (let i = 0; i < 12; i++) clock = elapsed(clock, i + 1, clock, i).world;
  const half = reload(elapsed(opening, 6).world);
  const split = elapsed(half, 12, half, 6).world;
  assert.equal(account(clock).hold, true);
  assert.equal(stockUnits(account(clock), "energy"), 7 * RESERVE_DAY + 12 * dailySurplus(market(opening).rows.energy));
  assert.deepEqual(account(batch), account(clock));
  assert.deepEqual(account(split), account(clock));
  assert.equal(treasury(batch).cashMinor, treasury(opening).cashMinor);
});
