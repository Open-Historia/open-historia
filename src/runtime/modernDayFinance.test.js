/*! Open Historia — Modern Day Treasury and debt regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { normalizeWorldState, applyCountryStatPatchToWorld, advanceProjectsInWorld } from "./gameState.js";
import { seedOpeningEconomy, previewEconomy } from "./modernDayEconomy.js";
import { financeNews } from "./financeNews.js";
import { advanceModernDayFinance, debtGrace, modernDayFinanceView as view, modernDayFinanceEvents as events,
  budgetBalanceFromRevenue, movePublicFunds, writeModernDayCash } from "./modernDayFinance.js";
import { nationalTreasuryView } from "./nationalTreasuryView.js";
import { bookProjectFinance, financeReviewStamp, financeSourceText } from "./projectFinanceWorld.js";
import { normalizeProjectPlan } from "./projectEngine.js";
import { addGameDays } from "./gameDates.js";
import { previewBank } from "./monetaryPolicy.js";
import { changesBetween, clockPatch, dayPlan } from "./continuousDay.js";

const read = key => JSON.parse(readFileSync(new URL("../../server/seed/default/" + key + ".json", import.meta.url), "utf8"));
const source = read("world");
const game = { ...read("game"), country: "Portugal" };
const scenarioId = "default";
const first = game.gameDate;
const second = addGameDays(first, 1);
const seeded = normalizeWorldState(seedOpeningEconomy(source, source, null, game, scenarioId));
const local = (owner = "Portugal") => structuredClone({
  builtInMap: seeded.builtInMap, polityOverrides: { [owner]: seeded.polityOverrides[owner] },
  countryStats: { [owner]: seeded.countryStats[owner] },
  // These cash-only fixtures have no trading partners or import shocks.
  modernDayTrade: { version: 1, capacity: { [owner]: { energy: 90, metals: 40, food: 50, industry: 20 } } },
  nationalTreasury: { ...seeded.nationalTreasury, accounts: seeded.nationalTreasury.accounts.filter(row => row.owner === owner) },
});
const saveAndReload = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
const day = (world, date = first) => advanceDailyEconomy({
  world, baseWorld: world, game: { ...game, gameDate: date }, scenarioId, fromDate: date, toDate: addGameDays(date, 1),
});
const post = (world, fromDate = first, toDate = addGameDays(fromDate, 1), projectSpending) =>
  advanceModernDayFinance({ world, fromDate, toDate, projectSpending });
const owner = "Portugal";

test("opening net balances include the existing coupon exactly once and use revenue as display denominator", () => {
  let estimated = 0;
  const next = day(seeded);
  assert.equal(Object.keys(next.modernDayFinance.byPolity).length, 202);
  assert.equal(next.nationalTreasury.accounts.length, 202);
  for (const [country, sheet] of Object.entries(seeded.countryStats)) {
    const current = view(seeded, country);
    if (current.estimatedRevenue) estimated++;
    const after = view(next, country);
    assert.ok(current.revenueMinor > 0 && current.interestMinor >= 0);
    assert.equal(current.balanceMinor, current.revenueMinor - current.expenditureMinor);
    assert.equal(current.expenditureMinor, current.ordinaryExpenditureMinor + current.interestMinor);
    assert.ok(Math.abs(current.balancePercent - sheet.economy.budgetBalance * 100 / current.revenuePercentOfGDP) < 0.0001, country);
    assert.equal(budgetBalanceFromRevenue(current, current.balancePercent), sheet.economy.budgetBalance);
    assert.equal(BigInt(after.debtMinor), BigInt(current.debtMinor) + BigInt(current.dailyBorrowingMinor), country);
    assert.equal(after.cashMinor, current.cashMinor + current.dailyCashChangeMinor);
    assert.equal(after.lastBalanceMinor, current.dailyBalanceMinor);
  }
  assert.equal(estimated, 59);
  assert.deepEqual(events(next, second), []);
  assert.equal(view(seeded, owner).annualRate, 2.97);
  assert.equal(seeded.modernDayFinance, undefined);
});

test("a deficit consumes cash first, borrows only the shortfall and charges new interest on the next day", () => {
  const world = local();
  const prior = view(world, owner);
  writeModernDayCash(world, owner, -prior.dailyBalanceMinor - 77, first);
  const next = post(world);
  const closing = view(next, owner);
  assert.equal(closing.cashMinor, 0);
  assert.equal(closing.debtMinor, prior.debtMinor + 77);
  assert.equal(closing.lastBorrowingMinor, 77);
  const outstanding = post(next, second);
  assert.ok(view(outstanding, owner).interestMinor > prior.interestMinor);
  assert.ok(view(outstanding, owner).balanceMinor < prior.balanceMinor);
  assert.equal(post(next), next);
  assert.deepEqual(view(saveAndReload(next), owner), closing);
});

test("a skip books interest on new borrowing from the next day and preserves the quarter's labour and bank outlook", () => {
  for (const publicDebt of [0, 115, 180]) {
    const start = previewBank(local(), owner, { rate: 1, automatic: true });
    Object.assign(start.countryStats[owner].economy, { publicDebt, budgetBalance: -5.23 });
    const daily = -BigInt(view(start, owner).dailyBalanceMinor);
    assert.ok(daily > 0n);
    writeModernDayCash(start, owner, Number(3n * daily + 7n), first);
    const outlook = view(start, owner, first);
    const until = outlook.nextReviewDate;
    const skip = post(start, first, until);
    let clock = start;
    for (let from = first; from < until; from = addGameDays(from, 1)) {
      clock = post(clock, from);
      if (from === "2016-02-28") clock = saveAndReload(clock);
    }
    const a = view(skip, owner, until), b = view(clock, owner, until);
    assert.ok(b.debtMinor > outlook.debtMinor);
    assert.equal(a.debtMinor, b.debtMinor);
    assert.equal(a.cashMinor, b.cashMinor);
    assert.equal(a.interestMinor, b.interestMinor);
    assert.equal(skip.modernDayFinance.byPolity[owner].carry, clock.modernDayFinance.byPolity[owner].carry);
    assert.deepEqual(skip.countryStats, clock.countryStats);
    assert.deepEqual(a.market.current, b.market.current);
    assert.deepEqual(outlook.market.projection, b.market.current);
    assert.deepEqual(outlook.workforce.projection, b.workforce.current);
    assert.equal(outlook.bank.automaticRate, b.bank.rate);
    assert.equal(outlook.bank.projection.inflation, clock.countryStats[owner].economy.inflation);
  }
});

test("signed daily surplus enters the spendable account, including exact balances above the safe Number range", () => {
  const world = local("Germany");
  const amount = "9007199254740993";
  writeModernDayCash(world, "Germany", amount, first);
  const forecast = view(world, "Germany");
  const next = saveAndReload(day(world));
  const balance = view(next, "Germany");
  assert.ok(forecast.dailyBalanceMinor > 0);
  assert.equal(BigInt(balance.cashMinor), BigInt(amount) + BigInt(forecast.dailyBalanceMinor));
  assert.equal(balance.debtMinor, forecast.debtMinor);
  assert.equal(nationalTreasuryView(next, { country: "Germany", gameDate: second }).liquidCashMinor, balance.cashMinor);
  assert.throws(() => writeModernDayCash(next, "Germany", -1, second));
  assert.equal(view(next, "Germany").cashMinor, balance.cashMinor);
});

test("a stale day cannot replace editor data, and changed day-zero GDP survives reopening with the same readings", () => {
  const world = local();
  const pending = day(world);
  const base = { world, game, events: [], colors: {} };
  const draft = { base, plan: dayPlan(game, world), world: pending, events: [], colors: {}, changes: changesBetween(world, pending) };
  const live = structuredClone(base);
  writeModernDayCash(live.world, owner, 0, first);
  const patch = { economy: { gdp: 1000000000, publicDebt: 0, inflation: 0, unemployment: 0, budgetBalance: 0 },
    stability: 0, indices: { internationalReputation: 0 } };
  applyCountryStatPatchToWorld(live.world, owner, patch);
  assert.deepEqual(clockPatch(live, draft), { retry: true });
  const persisted = saveAndReload(live.world);
  const preview = previewEconomy(persisted, owner, { game, scenarioId });
  assert.equal(preview.simulated, true);
  assert.equal(preview.sheet, persisted.countryStats[owner]);
  assert.equal(preview.sheet.economy.gdp, 1000000000);
  assert.equal(preview.sheet.indices.internationalReputation, 0);
  const opening = view(persisted, owner);
  assert.equal(opening.debtMinor, 0);
  assert.equal(opening.interestMinor, 0);
  assert.equal(opening.balanceMinor, 0);
  const next = day(persisted);
  assert.equal(view(next, owner).cashMinor, 0);
  assert.equal(next.countryStats[owner].stability, 0);
  assert.equal(next.countryStats[owner].economy.publicDebt, 0);
  const edited = budgetBalanceFromRevenue(view(next, owner), 8.5);
  applyCountryStatPatchToWorld(next, owner, { economy: { budgetBalance: edited, publicDebt: 37 } });
  assert.ok(Math.abs(view(next, owner).balancePercent - 8.5) < 0.0001);
  assert.ok(view(next, owner).debtMinor > 0);
  const changed = day(next, second);
  assert.ok(view(changed, owner).cashMinor > 0);
  assert.equal(view(changed, owner).debtMinor, view(next, owner).debtMinor);
});

const stressed = () => {
  const world = local();
  applyCountryStatPatchToWorld(world, owner, { economy: { publicDebt: 500, budgetBalance: -10 } });
  return world;
};

test("a full calendar year precedes restructuring and ninety more days precede recovery", () => {
  const world = stressed();
  const next = saveAndReload(day(world));
  const firstView = view(next, owner);
  const due = "2017-01-02";
  assert.deepEqual(firstView.grace, { start: second, deadline: due, duration: 366, remaining: 366 });
  assert.equal(firstView.defaulted, false);
  assert.deepEqual(events(next, second), []);
  const report = (w, a, b, player = owner) => financeNews(w, a, b, { ...game, country: player }, key => key)
    .filter(r => !r.id.startsWith("bank-"));
  const [warning] = report(next, first, second);
  assert.deepEqual(warning.audience, [owner]);
  assert.ok(warning.description.includes(due));
  assert.deepEqual(report(next, first, second, "France"), []);
  const penultimate = saveAndReload(post(next, second, "2017-01-01"));
  assert.equal(view(penultimate, owner).grace.remaining, 1);
  assert.equal(view(penultimate, owner).defaulted, false);
  const failed = saveAndReload(post(penultimate, "2017-01-01", due));
  const crisis = view(failed, owner);
  assert.equal(crisis.defaulted, true);
  assert.equal(crisis.grace, null);
  assert.ok(crisis.debtMinor < view(penultimate, owner).debtMinor);
  assert.ok(failed.countryStats.Portugal.stability < penultimate.countryStats.Portugal.stability);
  assert.ok(failed.countryStats.Portugal.economy.gdpGrowth < penultimate.countryStats.Portugal.economy.gdpGrowth);
  assert.ok(failed.countryStats.Portugal.economy.inflation > penultimate.countryStats.Portugal.economy.inflation);
  assert.equal(failed.internationalReputation.Portugal, failed.countryStats.Portugal.indices.internationalReputation);
  assert.deepEqual(events(failed, due), [{ type: "default", country: owner, date: due }]);
  assert.equal(post(failed, second, due), failed);
  const still = post(failed, due, addGameDays(due, 89));
  assert.equal(view(still, owner).defaulted, true);
  const restored = addGameDays(due, 90);
  const recovered = saveAndReload(post(still, addGameDays(due, 89), restored));
  assert.equal(view(recovered, owner).defaulted, false);
  assert.deepEqual(events(recovered, restored), [{ type: "recovery", country: owner, date: restored }]);
  assert.equal(events(recovered, restored, first).length, 2);
  const jumped = post(next, second, restored);
  assert.deepEqual(events(jumped, restored, first), events(recovered, restored, first));
  assert.equal(view(jumped, owner).debtMinor, view(recovered, owner).debtMinor);
});

test("a rescue cancels the deadline on settlement and another crisis starts a fresh year", () => {
  const world = post(stressed());
  assert.equal(view(world, owner).willStabilize, false);
  assert.deepEqual(debtGrace({ distressDate: "2016-02-29" }, "2016-03-01"),
    { start: "2016-02-29", deadline: "2017-02-28", duration: 365, remaining: 364 });
  const third = addGameDays(second, 1);
  const funds = -BigInt(view(world, owner).dailyBalanceMinor);
  writeModernDayCash(world, owner, Number(funds), second);
  assert.equal(view(world, owner).willStabilize, true);
  const covered = post(world, second, third);
  assert.equal(view(covered, owner).grace, null);
  const [news] = financeNews(covered, second, third, game, key => key);
  assert.equal(news.title, "Default averted");
  assert.deepEqual(news.audience, [owner]);
  const again = post(covered, third);
  assert.equal(view(again, owner).grace.start, addGameDays(third, 1));
  assert.deepEqual(events(again, addGameDays(third, 1), first), []);
});

test("a skip starts the countdown on the first unfunded day and keeps debt above the native percentage range", () => {
  const world = stressed();
  writeModernDayCash(world, owner, Number(-3n * BigInt(view(world, owner).dailyBalanceMinor) + 10n), first);
  const jump = post(world, first, "2016-01-20");
  assert.equal(view(jump, owner).grace.start, addGameDays(first, 4));
  const over = stressed();
  applyCountryStatPatchToWorld(over, owner, { economy: { publicDebt: 1000 } });
  const before = view(over, owner);
  const dayOne = saveAndReload(post(over));
  const after = view(dayOne, owner);
  assert.equal(dayOne.countryStats.Portugal.economy.publicDebt, 1000);
  assert.equal(dayOne.modernDayFinance.byPolity.Portugal.reliefMinor, 0);
  assert.equal(BigInt(after.debtMinor), BigInt(before.debtMinor) + BigInt(before.dailyBorrowingMinor));
  assert.ok(after.debtRatio > 1000 && after.grace && !after.defaulted);
  writeModernDayCash(dayOne, owner, 500, second);
  const part = movePublicFunds(dayOne, owner, second, -500n, -500n);
  assert.equal(BigInt(view(part, owner).debtMinor), BigInt(after.debtMinor) - 500n);
  const closed = post(part, second, after.grace.deadline);
  assert.ok(view(closed, owner).defaulted);
  assert.ok(closed.modernDayFinance.byPolity.Portugal.reliefMinor > 0);
});

test("quarterly pricing holds between reviews, split skips carry cents and frozen, custom or settled accounts stay untouched", () => {
  const germany = local("Germany");
  const dayOne = post(germany);
  const mid = post(dayOne, second, "2016-03-01");
  const reviewed = post(mid, "2016-03-01", "2016-04-02");
  assert.equal(view(mid, "Germany").reviewDate, first);
  assert.equal(view(reviewed, "Germany").reviewDate, "2016-04-01");
  assert.equal(view(reviewed, "Germany").nextReviewDate, "2016-07-01");
  const combined = post(germany, first, "2016-04-02");
  assert.equal(view(combined, "Germany").cashMinor, view(reviewed, "Germany").cashMinor);
  for (const protectedWorld of [
    { ...germany, builtInMap: "another-map" },
    { ...germany, projectFundingMode: "nonmonetary" },
    { ...germany, nationalTreasury: { ...germany.nationalTreasury, settlement: { version: 1, receipts: [] } } },
    { ...germany, countryStats: { Germany: { ...germany.countryStats.Germany, customStats: { oil: 3 } } } },
    { ...germany, countryStats: { Germany: { ...germany.countryStats.Germany, continuity: { progressionBlocked: true } } } },
  ]) {
    assert.equal(post(protectedWorld), protectedWorld);
    assert.equal(view(protectedWorld, "Germany"), null);
    assert.throws(() => writeModernDayCash(protectedWorld, "Germany", 1, first));
  }
  const authored = local("Germany");
  authored.nationalTreasury.accounts[0].source.id = "authored";
  assert.equal(post(authored), authored);
});

test("loan-financed project expenses do not debit the budget twice, actual service is paid once, and principal survives replay", () => {
  const world = local();
  world.polityOverrides.France = seeded.polityOverrides.France;
  world.projects = [{ id: "rail", name: "Railway", ownerCode: owner, status: "stalled", stallReason: "funds", funding: "low",
    progress: 0, spent: 0, plan: normalizeProjectPlan({ durationDays: 365, monthlyCost: 4500000 }) }];
  const event = { id: "signed", title: "Loan agreed", date: first, description: "France funds railway work.",
    playerRelated: true, agency: { principal: owner } };
  const reference = { sourceId: event.id, expectedSource: financeSourceText(event), confirmed: true };
  const book = (current, command) => bookProjectFinance({ world: current, game, events: [event], command: { ...command, ...reference },
    expected: financeReviewStamp(current, game) });
  const signed = book(saveAndReload(world), { type: "authorize", projectIds: ["rail"], lenderId: "France", currency: "USD",
    minorDigits: 2, originalLimitMinor: 200000000, limitMinor: 200000000, equivalenceBasis: "Synthetic approved test amount",
    annualRateBps: 400, maturity: "2016-01-10" });
  const funded = book(signed, { type: "draw", facilityId: signed.projectFinance.receipts[0].facilityId, projectId: "rail",
    supplierId: "Supplier A", originalMinor: 100000000, amountMinor: 100000000, debtTreatment: "additional" });
  // Early repayment changes only sovereign principal. The separate
  // project contract retains its full claim and payment schedule.
  const before = view(funded, owner, first);
  const principal = BigInt(before.sovereignMinor);
  const ready = structuredClone(funded);
  writeModernDayCash(ready, owner, (principal + 100n).toString(), first);
  assert.equal(movePublicFunds(ready, owner, first, -principal - 1n, -principal - 1n), null);
  const retired = saveAndReload(movePublicFunds(ready, owner, first, -principal, -principal));
  assert.deepEqual(retired.projectFinance, funded.projectFinance);
  assert.equal(BigInt(retired.projectFinanceDebt[0].otherMinor), 0n);
  assert.equal(BigInt(view(retired, owner, first).debtMinor), BigInt(before.debtMinor) - principal);
  const ticked = advanceProjectsInWorld({ baseWorld: funded, world: funded, fromDate: first, toDate: second, host: owner });
  const charges = ticked.projectSpending;
  // The forecast must be taken on the opening board, before its loan
  // ledger has been advanced through the very day being forecast.
  const net = before.allocation.operatingMinor;
  const ordinary = charges.projectCosts.reduce((n, r) => n + r.ordinaryMinor, 0);
  const service = charges.debtService.reduce((n, r) => n + r.interestMinor + r.principalMinor, 0);
  assert.equal(before.allocation.dailyProjectMinor, ordinary);
  assert.equal(before.allocation.dailyServiceMinor, service);
  assert.equal(before.dailyBalanceMinor, net - ordinary - service);
  const updated = post(ticked.world, first, second, charges);
  const saved = saveAndReload(updated);
  assert.equal(view(saved, owner).lastBalanceMinor, net - ordinary - service);
  assert.equal(saved.projectFinanceDebt[0].otherMinor, funded.projectFinanceDebt[0].otherMinor - net + ordinary + service);
  assert.deepEqual(saved.projectFinance, ticked.world.projectFinance);
  assert.equal(saved.countryStats.Portugal.economy.publicDebt, updated.countryStats.Portugal.economy.publicDebt);
});

test("automatic repayment spends only the remaining daily surplus and preserves ordinary accounts on reload", async () => {
  const { supplyDecision } = await import("./supplyDecisions.js");
  const { repaymentReview, dailyRepayment, repaymentPolicy } = await import("./debtRepayment.js");
  const world = local();
  const pass = x => x;
  const start = repaymentPolicy(world, owner);
  assert.deepEqual(start, { enabled: false, percent: 30 });
  const enable = { ...start, enabled: true };
  const propose = (w, rule, review = repaymentReview(owner, start, rule), target = owner) => supplyDecision(
    { world: w, game, events: [] }, { actor: owner, target, type: "repaymentPolicy", sector: rule, revision: 0, review }, scenarioId, pass, pass);
  for (const bad of [0, -1, 0.5, 101, "10"]) assert.equal(propose(world, { ...enable, percent: bad }), null);
  assert.equal(propose(world, enable, "mismatch"), null);
  assert.equal(propose(world, enable, undefined, "Spain"), null);
  assert.equal(propose(world, { ...enable, enabled: "yes" }), null);
  const accepted = propose(world, enable);
  assert.deepEqual(accepted.event.audience, [owner]);
  assert.equal(propose(accepted.world, { ...enable, percent: 70 }), null);
  const live = saveAndReload(accepted.world);
  assert.equal(view(live, owner).dailyRepaymentMinor, 0);
  writeModernDayCash(live, owner, 10_000_000_000, first);
  const deficit = post(live);
  assert.equal(view(deficit, owner).posting.repaidMinor, 0);
  assert.equal(view(deficit, owner).debtMinor, view(live, owner).debtMinor);
  applyCountryStatPatchToWorld(live, owner, { economy: { budgetBalance: 5 } });
  const atStart = view(live, owner);
  assert.equal(BigInt(atStart.dailyRepaymentMinor), BigInt(atStart.dailyBalanceMinor) * 30n / 100n);
  assert.ok(atStart.dailyRepaymentMinor > 0);
  const w = saveAndReload(post(live));
  const results = view(w, owner);
  assert.equal(atStart.dailyRepaymentMinor, results.posting.repaidMinor);
  assert.equal(results.debtMinor, atStart.debtMinor - atStart.dailyRepaymentMinor);
  assert.equal(results.cashMinor, atStart.cashMinor + atStart.dailyCashChangeMinor);
  assert.equal(results.posting.cashChangeMinor, results.cashMinor - atStart.cashMinor);
  assert.ok(results.interestMinor < atStart.interestMinor);
  const charges = { fromDate: first, toDate: second, accountingUnit: live.nationalTreasury.accountingUnit,
    projectCosts: [{ owner, ordinaryMinor: 13001 }], debtService: [{ owner, interestMinor: 12, principalMinor: 321 }] };
  const paid = view(post(live, first, second, charges), owner);
  assert.equal(BigInt(paid.posting.repaidMinor), (BigInt(atStart.dailyBalanceMinor) - 13_334n) * 30n / 100n);
  assert.equal(paid.posting.borrowedMinor, 0);
  assert.equal(dailyRepayment(enable, 5n, 100000n).paid, 5n);
  assert.equal(dailyRepayment(enable, 0n, 100000n).paid, 0n);
  let frac, total = 0n;
  for (let i = 0; i < 10; i++) {
    const due = dailyRepayment(enable, 100n, 1n, frac);
    total += due.paid;
    frac = due.carry;
  }
  assert.equal(total, 3n);
  const changed = { enabled: true, percent: 100 };
  const updated = propose(live, changed, repaymentReview(owner, enable, changed)).world;
  assert.equal(view(updated, owner).dailyCashChangeMinor, 0);
  const off = propose(updated, start, repaymentReview(owner, changed, start)).world;
  assert.equal(view(off, owner).dailyRepaymentMinor, 0);
  const leap = post(live, first, addGameDays(first, 91));
  let days = live;
  for (let i = 0; i < 91; i++) days = post(days, addGameDays(first, i));
  assert.equal(view(leap, owner).cashMinor, view(days, owner).cashMinor);
  assert.equal(view(leap, owner).debtMinor, view(days, owner).debtMinor);
  assert.equal(view(leap, owner).interestMinor, view(days, owner).interestMinor);
});

test("the 30-day treasury plan dates the first loan and accounts for daily interest and repayments", () => {
  for (const [budgetBalance, auto] of [[-5, false], [5, true], [5, false]]) {
    let world = local();
    applyCountryStatPatchToWorld(world, owner, { economy: { budgetBalance } });
    if (auto) world.modernDayFinance = { ...world.modernDayFinance, version: 1,
      repayments: { [owner]: { enabled: true, percent: 30 } } };
    const daily = view(world, owner, first).dailyBalanceMinor;
    // Enough to cover the first eight days of a deficit with a little to spare.
    writeModernDayCash(world, owner, Math.ceil(Math.abs(daily) * 8.5), first);
    const opening = view(world, owner, first);
    const plan = opening.cashProjection;
    const through = addGameDays(first, 30);
    assert.equal(plan.through, through);
    assert.equal(plan.firstBorrowDate, budgetBalance < 0 ? addGameDays(first, 9) : undefined);
    assert.equal(plan.borrowedMinor > 0, budgetBalance < 0);
    assert.equal(plan.repaidMinor > 0, auto);
    let net = 0, borrow = 0, repay = 0;
    for (let i = 0; i < 30; i++) {
      world = post(world, addGameDays(first, i), addGameDays(first, i + 1));
      if (i === 14) world = saveAndReload(world);
      const { posting } = view(world, owner, addGameDays(first, i + 1));
      net += posting.balanceMinor;
      borrow += posting.borrowedMinor;
      repay += posting.repaidMinor;
    }
    const closed = view(world, owner, through);
    assert.equal(plan.balanceMinor, net);
    assert.equal(plan.borrowedMinor, borrow);
    assert.equal(plan.repaidMinor, repay);
    assert.equal(plan.closingMinor, opening.cashMinor + net + borrow - repay);
    assert.equal(plan.closingMinor, closed.cashMinor);
    assert.equal(closed.debtMinor, opening.debtMinor + borrow - repay);
  }
});
