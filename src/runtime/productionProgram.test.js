/*! Open Historia — domestic construction and sovereign borrowing. AGPL-3.0-or-later (see LICENSE). */
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "./gameState.js";
import { addGameDays } from "./gameDates.js";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { constructionCharge, constructionReceipt } from "./constructionBilling.js";
import { advanceModernDayFinance, budgetBalanceFromRevenue, modernDayFinanceView, writeModernDayCash } from "./modernDayFinance.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { governmentFinanceSummary } from "./governmentFinanceView.js";
import { settleSupplyPeriod } from "./strategicReserves.js";
import { tradeMarkets } from "./modernDayTrade.js";
import { supplyDecision } from "./supplyDecisions.js";
import { finishSupplyProjects, productionPlan, productionQueue, productionSchedule, quoteExpansion,
  quoteQueueChange, quoteRepayment, repaymentRoom } from "./productionProgram.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const owner = "Portugal", game = { ...read("game"), country: owner };
const first = game.gameDate, day = n => addGameDays(first, n);
const text = k => k;
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const reload = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
const book = world => modernDayFinanceView(world, owner);
const quote = (world, key = "energy") => quoteExpansion(world, owner, first, key);
const decide = (world, type, sector, review, extra = {}) => supplyDecision({ world, game, events: [] },
  { type, actor: owner, target: owner, sector, review, revision: 0, ...extra }, "default", text, text);
const start = (world, key = "energy") => {
  const offer = quote(world, key);
  return decide(world, "expand", key, offer.review).world;
};
const advance = (world, n) => finishSupplyProjects(world, day(n), game, text, text);
const withCash = amount => {
  const copy = { ...origin };
  writeModernDayCash(copy, owner, amount, first);
  return copy;
};

const jump = (world, n, from = 0, projectSpending) => advanceModernDayFinance({
  world: advance(world, n).world, before: world, fromDate: day(from), toDate: day(n), projectSpending,
});

test("construction locks 0.25% GDP and daily charges enter the treasury without up-front borrowing", () => {
  const before = withCash(10001);
  const old = structuredClone(before);
  const a = book(before);
  const offer = quote(before);
  const issued = start(before);
  const reloaded = reload(issued);
  const b = book(reloaded);
  assert.deepEqual(before, old);
  assert.equal(offer.cost, Math.round(before.countryStats[owner].economy.gdp * .25));
  assert.equal(offer.dailyMinor, Math.floor(offer.cost / 90));
  assert.equal(b.cashMinor, a.cashMinor);
  assert.equal(b.debtMinor, a.debtMinor);
  // No principal or coupon is charged on approval. The forecast does
  // include interest once the next thirty instalments require borrowing.
  assert.equal(b.debtServicePercent, a.debtServicePercent);
  assert.equal(b.annualRate, a.annualRate);
  assert.equal(b.allocation.constructionMinor, Math.floor(offer.cost / 3));
  const extraInterest = b.interestMinor - a.interestMinor;
  assert.ok(extraInterest > 0);
  assert.equal(b.balanceMinor, a.balanceMinor - b.allocation.constructionMinor - extraInterest);
  assert.equal(b.forecastBalancePercent, b.balanceMinor * 100 / b.revenueMinor);
  const closed = book(jump(reloaded, 30));
  assert.ok(Math.abs(closed.debtMinor - b.debtMinor + b.cashMinor + b.balanceMinor) <= 2);
  assert.equal(b.dailyBalanceMinor, a.dailyBalanceMinor - offer.dailyMinor);
  assert.equal(b.dailyBorrowingMinor, -b.dailyBalanceMinor - b.cashMinor);
  const firstDay = jump(reloaded, 1);
  assert.equal(book(firstDay).debtMinor, b.debtMinor + b.dailyBorrowingMinor);
  assert.equal(book(firstDay).cashMinor, 0);
  assert.equal(book(firstDay).lastBalanceMinor, b.dailyBalanceMinor);
  assert.equal(book(firstDay).allocation.recentProjectMinor, 0);
  assert.equal(firstDay.modernDayFinance.byPolity[owner].constructionMinor, offer.dailyMinor);
  assert.equal(jump(firstDay, 1), firstDay);
  assert.equal(jump(firstDay, 1, 1), firstDay);
  const adjusted = structuredClone(reloaded);
  adjusted.countryStats[owner].economy.budgetBalance = budgetBalanceFromRevenue(b, -6);
  assert.ok(Math.abs(book(adjusted).balancePercent + 6) < .00001);
});

test("the reviewed price and effects cannot cross countries, dates, changed funds or a different sector", () => {
  const offer = quote(origin);
  const enough = withCash(offer.cost);
  assert.equal(decide(enough, "expand", "energy", offer.review), null);
  assert.equal(decide(origin, "expand", "food", offer.review), null);
  for (const bad of [{ actor: "Spain" }, { target: "Spain" }, { revision: 1 }])
    assert.equal(decide(origin, "expand", "energy", offer.review, bad), null);
  const later = { ...game, gameDate: day(1) };
  assert.equal(supplyDecision({ world: origin, game: later, events: [] }, { actor: owner, target: owner, type: "expand",
    sector: "energy", review: offer.review, revision: 0 }, "default", text, text), null);
  const changed = structuredClone(origin);
  changed.countryStats[owner].economy.gdp += 1000;
  assert.equal(decide(changed, "expand", "energy", offer.review), null);
  changed.countryStats[owner].continuity = { progressionBlocked: true };
  assert.equal(quote(changed), null);
  assert.equal(quoteExpansion(origin, owner, first, "__proto__"), null);
});

test("four jobs keep exact deadlines through reorder, skip, clock and repeated settlement", () => {
  const initial = withCash(1000000000000);
  let live = initial;
  for (const key of ["energy", "food", "metals", "energy"]) {
    const offer = quote(live, key);
    const next = reload(start(live, key));
    assert.equal(decide(next, "expand", key, offer.review), null);
    live = next;
  }
  assert.equal(quote(live), null);
  assert.equal(productionPlan(live, owner, first).available.length, 0);
  const paid = book(live);
  assert.equal(paid.debtMinor, book(initial).debtMinor);
  assert.equal(paid.cashMinor, book(initial).cashMinor);
  const schedule = productionSchedule(live, owner);
  assert.deepEqual(schedule.map(row => row.due), [90, 180, 270, 360].map(day));
  const move = quoteQueueChange(live, owner, first, schedule[2].serial, "up");
  assert.ok(move);
  const reordered = reload(decide(live, "up", schedule[2].serial, move.review).world);
  assert.deepEqual(productionSchedule(reordered, owner).map(row => row.key), ["energy", "metals", "food", "energy"]);
  assert.equal(decide(reordered, "up", schedule[2].serial, move.review), null);
  assert.equal(quoteQueueChange(live, owner, first, schedule[0].serial, "cancel"), null);
  const crossing = reload(advance(reordered, 190).world);
  assert.equal(productionSchedule(crossing, owner)[0].key, "food");
  assert.equal(productionSchedule(crossing, owner)[0].due, day(270));
  const done = advance(reordered, 380);
  assert.deepEqual(done.reports.map(r => r.date), [90, 180, 270, 360].map(day));
  assert.equal(new Set(done.reports.map(r => r.id)).size, 4);
  assert.deepEqual(advance(crossing, 380).world.modernDayTrade, done.world.modernDayTrade);
  let daily = reordered;
  for (let i = 1; i <= 380; i++) daily = advance(daily, i).world;
  assert.deepEqual(daily.modernDayTrade, done.world.modernDayTrade);
  assert.equal(done.world.modernDayTrade.capacity[owner].energy, 20);
  assert.equal(advance(done.world, 381).world, done.world);
  assert.equal(book(done.world).cashMinor, paid.cashMinor);
  const scheduleAfter = productionSchedule(reordered, owner);
  const expected = BigInt(4 * quote(initial).cost);
  assert.equal(constructionCharge(scheduleAfter, first, day(380)), expected);
  assert.equal(constructionCharge(scheduleAfter, day(90), day(91)), BigInt(quote(initial).dailyMinor));
  assert.equal(constructionCharge(scheduleAfter, day(360), day(380)), 0n);
  const high = 1000000000000000;
  const funded = reload(reordered);
  writeModernDayCash(funded, owner, high, first);
  const settle = (before, from, until, constructionSource = before) => settleSupplyPeriod({
    world: advance(before, until).world, before, game, constructionSource, fromDate: day(from), toDate: day(until),
  }, text, text).world;
  // Compare identical production and trading conditions. Leaving all four
  // plants unbuilt would change the market price and the tax base as well.
  const posted = settle(funded, 0, 380);
  const grant = settle(funded, 0, 380, withCash(high));
  const split = settle(reload(settle(funded, 0, 190)), 190, 380);
  assert.equal(book(grant).cashMinor - book(posted).cashMinor, Number(expected));
  assert.equal(book(split).cashMinor, book(posted).cashMinor);
  assert.deepEqual(split.modernDayTrade.reserves, posted.modernDayTrade.reserves);
});

test("removing a future project has no cash or debt effect and cannot delete an active job", () => {
  const cost = quote(origin).cost;
  const current = start(withCash(cost + 901));
  const queued = reload(start(current, "food"));
  const [row] = productionQueue(queued, owner);
  const cancel = quoteQueueChange(queued, owner, first, row.serial, "cancel");
  assert.equal(book(queued).cashMinor, cost + 901);
  const reversed = reload(decide(queued, "cancel", row.serial, cancel.review).world);
  assert.deepEqual(productionQueue(reversed, owner), []);
  for (const k of ["cashMinor", "debtMinor", "interestMinor", "balanceMinor"]) assert.equal(book(current)[k], book(reversed)[k], k);
  assert.equal(decide(reversed, "cancel", row.serial, cancel.review), null);
  assert.equal(decide(start(reversed, "food"), "cancel", row.serial, cancel.review), null);
  assert.equal(quoteQueueChange(advance(queued, 90).world, owner, day(90), row.serial, "cancel"), null);
});

test("early repayment changes only sovereign principal, keeps interest savings and leaves construction intact", () => {
  const initial = withCash(10000000000);
  const plan = quoteRepayment(initial, owner, first, 25);
  assert.equal(plan.amount, "2500000000");
  assert.equal(quoteRepayment(initial, owner, first, 115), null);
  const paid = reload(decide(initial, "repay", 25, plan.review).world);
  assert.equal(BigInt(book(paid).debtMinor), BigInt(book(initial).debtMinor) - BigInt(plan.amount));
  assert.equal(book(paid).cashMinor, 7500000000);
  assert.ok(book(paid).balanceMinor > book(initial).balanceMinor);
  assert.equal(decide(paid, "repay", 25, plan.review), null);
  const backed = start(start(origin), "food");
  const [row] = productionQueue(backed, owner);
  const before = book(backed);
  writeModernDayCash(backed, owner, String(BigInt(before.debtMinor) * 2n), first);
  assert.equal(repaymentRoom(book(backed)), BigInt(before.debtMinor));
  const retired = quoteRepayment(backed, owner, first, 100).world;
  assert.equal(book(retired).debtMinor, 0);
  assert.equal(book(retired).allocation.constructionMinor, before.allocation.constructionMinor);
  const cancelled = quoteQueueChange(retired, owner, first, row.serial, "cancel").world;
  assert.equal(book(cancelled).debtMinor, 0);
  assert.equal(book(cancelled).interestMinor, 0);
});

test("an older active project accepts a booking without recharging it or promising excess capacity", () => {
  const world = withCash(2000000000000);
  world.modernDayTrade = { projects: { Portugal: { key: "industry", due: day(15) } } };
  const market = tradeMarkets(world).get(owner);
  assert.ok(market.rows.industry.imports < 10);
  assert.equal(quote(world, "industry"), null);
  const next = start(world);
  assert.equal(book(next).cashMinor, book(world).cashMinor);
  assert.equal(book(next).allocation.dailyConstructionMinor, 0);
  assert.equal(book(next).allocation.constructionMinor, Math.floor(quote(world).cost * 15 / 90));
  assert.equal(book(jump(world, 105)).cashMinor - book(jump(next, 105)).cashMinor, quote(world).cost);
  assert.equal(productionSchedule(next, owner)[1].due, day(105));
  assert.deepEqual(advance(next, 105).world.modernDayTrade.capacity[owner], { industry: 10, energy: 10 });
});

test("the 90 actual clock days charge exactly the locked amount, including the last cent on delivery", () => {
  const funded = withCash(1000000000000000);
  let live = start(funded);
  const [row] = productionSchedule(live, owner);
  let paid = 0;
  for (let i = 1; i <= 91; i++) {
    const startView = modernDayFinanceView(live, owner, day(i - 1));
    const quote = constructionReceipt(row, day(i - 1));
    assert.equal(startView.allocation.dailyConstructionMinor, quote.dailyMinor);
    assert.equal(quote.paidMinor, paid);
    const delivered = advance(live, i);
    const world = advanceDailyEconomy({
      world: delivered.world, baseWorld: live, game: { ...game, gameDate: day(i - 1), round: i },
      scenarioId: "default", fromDate: day(i - 1), toDate: day(i), round: i + 1,
    });
    const posting = world.modernDayFinance.byPolity[owner];
    assert.equal(posting.date, day(i));
    assert.equal(posting.constructionMinor ?? 0, quote.dailyMinor);
    assert.equal(delivered.reports.length, Number(i === 90));
    if (i <= 90) assert.ok(quote.dailyMinor > 0);
    paid += quote.dailyMinor;
    live = i === 46 || i === 89 ? reload(world) : world;
  }
  assert.equal(paid, row.cost);
  assert.notEqual(live.countryStats[owner].economy.gdp, funded.countryStats[owner].economy.gdp);
  assert.equal(live.modernDayTrade.completed[owner][0].cost, paid);
  assert.equal(book(live).allocation.constructionMinor, 0);
  assert.equal(live.modernDayTrade.capacity[owner].energy, 10);
});

test("construction and ordinary project spending settle together without double billing", () => {
  const before = withCash(1000000000000000);
  const ordered = start(before);
  const charges = { fromDate: first, toDate: day(90), accountingUnit: before.nationalTreasury.accountingUnit,
    projectCosts: [{ owner, ordinaryMinor: 13001 }], debtService: [{ owner, interestMinor: 12, principalMinor: 321 }] };
  const clean = jump(before, 90);
  const posted = jump(ordered, 90, 0, charges);
  assert.equal(book(clean).cashMinor - book(posted).cashMinor, quote(before).cost + 13334);
  assert.equal(posted.modernDayFinance.byPolity[owner].projectMinor, 13334);
  assert.equal(book(posted).allocation.recentProjectMinor, 13334);
  assert.equal(posted.modernDayFinance.byPolity[owner].constructionMinor, quote(before).cost);
  const replay = advanceModernDayFinance({ world: reload(posted), before: ordered, fromDate: first, toDate: day(90), projectSpending: charges });
  assert.equal(book(replay).cashMinor, book(posted).cashMinor);
});

test("old receipts are never charged, including prepaid orders with a recorded cost", () => {
  const before = withCash(1000000000000000);
  const old = { ...before, modernDayTrade: { projects: { Portugal: { key: "energy", due: day(5), cost: 450000 } } } };
  assert.equal(book(old).dailyBalanceMinor, book(before).dailyBalanceMinor);
  assert.equal(book(jump(old, 100)).cashMinor, book(jump(before, 100)).cashMinor);
  assert.equal(jump(old, 5).modernDayTrade.completed[owner][0].cost, 450000);
});

test("an expansion reviewed from compact divisional rows is valid on the live roster after a debt repayment", () => {
  const funded = withCash(250000000000);
  funded.forces = { v: 1, seated: 1, next: 3, formations: [
    ["f1", owner, "infantry", -8, 41, 96, 7, .1, 0],
    ["f2", owner, "armor", -8, 42, 75, 4, .2, 0],
  ] };
  const draft = quoteRepayment(funded, owner, first, 10).world;
  const compact = JSON.parse(JSON.stringify(draft));
  const live = normalizeWorldState(compact);
  const review = quote(compact);
  assert.equal(quote(live).review, review.review);
  assert.equal(book(live).allocation.forces.personnel, 17100);
  const result = decide(live, "expand", "energy", review.review);
  assert.equal(result.world.modernDayTrade.projects[owner].cost, review.cost);
  assert.equal(book(result.world).cashMinor, book(draft).cashMinor);
});

test("the project board and government summary count only the coming 30 days, including a handover", () => {
  const funded = withCash(1e14);
  const started = start(funded);
  const next = start(started, "food");
  const baseline = governmentFinanceSummary(funded, game);
  for (const [source, days] of [[started, 0], [started, 83], [started, 90], [next, 83], [next, 90], [next, 165]]) {
    const current = days ? jump(source, days) : source;
    const date = day(days);
    const forecast = modernDayFinanceView(current, owner, date).allocation.constructionMinor / 100;
    const summary = governmentFinanceSummary(current, { ...game, gameDate: date });
    assert.equal(summary.projectCommitments, baseline.projectCommitments + forecast);
    assert.equal(summary.governmentProjectCommitments, baseline.governmentProjectCommitments + forecast);
    assert.equal(summary.constructionCommitments ?? 0, forecast);
    const without = { ...current, modernDayTrade: { ...current.modernDayTrade, projects: {}, queues: {} } };
    const separate = governmentFinanceSummary(without, { ...game, gameDate: date });
    assert.equal(summary.projectCapacity, separate.projectCapacity);
    assert.equal(summary.financedProjectCommitments, 0);
    if (source === started && days === 83) assert.equal(forecast, Math.ceil(quote(funded).cost * 7 / 90) / 100);
    if (source === started && days === 90) assert.equal(forecast, 0);
  }
});

test("fixed debt payments cap at cash and sovereign principal, independently of percentage options", () => {
  const full = withCash(30_000_000_000_000);
  const large = quoteRepayment(full, owner, first, "hundredBillion");
  assert.equal(large.amount, "10000000000000");
  assert.notEqual(large.amount, quoteRepayment(full, owner, first, 100).amount);
  assert.equal(decide(full, "repay", "billion", large.review), null);
  const after = reload(decide(full, "repay", "hundredBillion", large.review).world);
  assert.equal(decide(after, "repay", "hundredBillion", large.review), null);
  assert.equal(BigInt(book(full).sovereignMinor) - BigInt(book(after).sovereignMinor), 10_000_000_000_000n);
  assert.equal(quoteRepayment(after, owner, first, "billion").amount, "100000000000");
  const tiny = withCash(501);
  assert.equal(quoteRepayment(tiny, owner, first, "billion").amount, "501");
  assert.equal(quoteRepayment(tiny, owner, first, "hundredBillion").after.cashMinor, 0);
  assert.equal(quoteRepayment(withCash(0), owner, first, "billion"), null);
  for (const bad of ["100", 1, "toString", ["billion"], {}, -1]) assert.equal(quoteRepayment(full, owner, first, bad), null);
  const toPay = BigInt(book(after).sovereignMinor) - 147n;
  writeModernDayCash(after, owner, String(toPay), first);
  const almost = quoteRepayment(after, owner, first, 100).world;
  writeModernDayCash(almost, owner, "900000000000", first);
  const receipt = quoteRepayment(almost, owner, first, "hundredBillion");
  assert.equal(receipt.amount, "147");
  assert.equal(receipt.after.sovereignMinor, 0);
  assert.equal(BigInt(receipt.after.cashMinor), 900000000000n - 147n);
  assert.equal(quoteRepayment(receipt.world, owner, first, "billion"), null);
});
