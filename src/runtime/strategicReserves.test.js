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
import { dailySurplus, releaseStamp, settleReserves, stockOutlook, stockQuote, stockValue } from "./strategicReserves.js";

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

test("a larger industrial base shortens cover without creating fuel or changing the price basis", () => {
  const funded = purchase(origin);
  const fuel = market(funded).rows.energy;
  const more = reload({ ...funded, modernDayTrade: { ...funded.modernDayTrade, industry: { [owner]: { civil: 8 } } } });
  const current = market(more).rows.energy;
  const amount = stockUnits(account(more), "energy", current);
  assert.ok(current.demand > fuel.demand);
  assert.ok(amount < 7 * RESERVE_DAY);
  const delta = 7 * RESERVE_DAY * fuel.demand - amount * current.demand;
  assert.ok(Math.abs(delta) <= current.demand, "same TWh within one stock unit");
  const extra = stockQuote(more, owner, first, "energy", 30);
  assert.equal(extra.stored, amount);
  assert.equal(extra.added, 30 * RESERVE_DAY - amount);
  const returned = reload({ ...more, modernDayTrade: { ...more.modernDayTrade, industry: {} } });
  assert.equal(stockUnits(account(returned), "energy", market(returned).rows.energy), 7 * RESERVE_DAY);
});

test("lower demand keeps the excess above a full store until it is drawn", () => {
  const larger = { ...origin, modernDayTrade: { ...origin.modernDayTrade, industry: { [owner]: { civil: 8 } } } };
  const full = purchase(larger, "energy", 30);
  const smaller = reload({ ...full, modernDayTrade: { ...full.modernDayTrade, industry: {} } });
  const stored = w => stockUnits(account(w), "energy", market(w).rows.energy);
  const amount = stored(smaller);
  assert.ok(amount > 30 * RESERVE_DAY);
  assert.equal(stockQuote(smaller, owner, first, "energy", 7), null);
  const kept = elapsed(smaller, 4).world;
  assert.equal(stored(kept), amount);
  const blocked = close(kept);
  const draw = market(blocked).rows.energy.need;
  assert.ok(draw > 0);
  assert.equal(stored(elapsed(blocked, 6, blocked, 4).world), amount - 2 * draw);
});

test("protect one reserve before buying, and let the others cover shortages independently", () => {
  const change = (w, key, protect) => decide(w, "protectStock", { key, protect }, releaseStamp(w, owner, first));
  const order = change(origin, "energy", true);
  assert.deepEqual(order.event.audience, [owner]);
  assert.equal(account(origin), undefined);
  const initial = reload(order.world);
  assert.equal(change(initial, "energy", true), null);
  assert.equal(change(initial, "__proto__", true), null);
  assert.equal(change(initial, "food", 1), null);
  assert.equal(decide(initial, "protectStock", { key: "energy", protect: false }, releaseStamp(origin, owner, first)), null);
  const blocked = close(purchase(purchase(initial), "metals"));
  const gap = market(blocked).rows;
  assert.equal(gap.energy.shortage, 81);
  assert.equal(gap.energy.draw, 0);
  assert.ok(gap.metals.draw > 0);
  const held = release(blocked, false).world;
  assert.equal(market(held).rows.metals.draw, 0);
  const resumed = release(reload(held), true).world;
  assert.equal(market(resumed).rows.energy.draw, 0);
  assert.equal(market(resumed).rows.metals.draw, gap.metals.draw);
  const end = elapsed(resumed, 15).world;
  assert.equal(account(end).units.energy, 7 * RESERVE_DAY);
  assert.ok(account(end).units.metals < 7 * RESERVE_DAY);
  const unlocked = change(resumed, "energy", false).world;
  assert.equal(account(unlocked).protected, undefined);
  assert.equal(market(unlocked).rows.energy.shortage, 0);
  assert.equal(elapsed(unlocked, 15).reports.filter(r => r.description.includes("Energy")).length, 1);
});

test("old stocks inherit the loaded demand once and survive a later factory closure", () => {
  const legacy = { ...origin, modernDayTrade: { version: 1, industry: { [owner]: { military: 9 } },
    reserves: { [owner]: { date: first, hold: true, units: { energy: 7 * RESERVE_DAY } } } } };
  const migrated = reload(legacy);
  const row = market(migrated).rows.energy;
  assert.equal(account(legacy).basis, undefined);
  assert.equal(account(migrated).basis.energy, row.demand);
  const smaller = reload({ ...migrated, modernDayTrade: { ...migrated.modernDayTrade, industry: {} } });
  assert.equal(account(smaller).basis.energy, row.demand);
  assert.ok(stockUnits(account(smaller), "energy", market(smaller).rows.energy) > 7 * RESERVE_DAY);
  assert.deepEqual(reload(smaller).modernDayTrade, smaller.modernDayTrade);
});

test("the depletion estimate marks the same midnight as the final partial draw", () => {
  const opening = close(purchase(origin));
  const shot = w => stockOutlook(account(w), market(w).rows.energy, "energy", first);
  const fuel = shot(opening);
  assert.equal(fuel.empty, day(9));
  assert.equal(fuel.change, -810000);
  near(fuel.volume, market(opening).rows.energy.demand * 7 / 365);
  const projected = elapsed(opening, 10);
  assert.equal(projected.reports[0].date, fuel.empty);
  assert.equal(shot(projected.world).empty, null);
  assert.equal(shot(projected.world).change, 0);
  const guarded = shot(release(opening, false).world);
  assert.equal(guarded.empty, null);
  assert.equal(guarded.change, 0);
  const supplies = { units: { energy: 7 * RESERVE_DAY } };
  const flow = { demand: 100, need: 0, domestic: 100 };
  const factory = stockOutlook(supplies, flow, "energy", first, 260000);
  assert.equal(factory.change, -200000);
  assert.equal(factory.empty, day(35));
  const paused = stockOutlook({ ...supplies, protected: { energy: true } }, flow, "energy", first, 260000);
  assert.equal(paused.change, 0);
  assert.equal(paused.empty, null);
});
