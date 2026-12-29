/*! Open Historia — Modern Day Treasury and debt regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { normalizeWorldState, applyCountryStatPatchToWorld, advanceProjectsInWorld } from "./gameState.js";
import { seedOpeningEconomy, previewEconomy } from "./modernDayEconomy.js";
import { advanceModernDayFinance, modernDayFinanceView as view, modernDayFinanceEvents as events,
  budgetBalanceFromRevenue, movePublicFunds, writeModernDayCash } from "./modernDayFinance.js";
import { nationalTreasuryView } from "./nationalTreasuryView.js";
import { bookProjectFinance, financeReviewStamp, financeSourceText } from "./projectFinanceWorld.js";
import { normalizeProjectPlan } from "./projectEngine.js";
import { addGameDays } from "./gameDates.js";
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

test("insolvency produces one default, reduces only the sovereign residual and later announces recovery", () => {
  const world = local();
  applyCountryStatPatchToWorld(world, owner, { economy: { publicDebt: 500, budgetBalance: -10 } });
  const before = view(world, owner);
  const next = saveAndReload(day(world));
  const crisis = view(next, owner);
  assert.equal(crisis.risk, "default");
  assert.ok(crisis.debtMinor < before.debtMinor);
  assert.ok(next.countryStats.Portugal.stability < world.countryStats.Portugal.stability);
  assert.ok(next.countryStats.Portugal.economy.gdpGrowth < world.countryStats.Portugal.economy.gdpGrowth);
  assert.ok(next.countryStats.Portugal.economy.inflation > world.countryStats.Portugal.economy.inflation);
  assert.equal(next.internationalReputation.Portugal, next.countryStats.Portugal.indices.internationalReputation);
  assert.deepEqual(events(next, second), [{ type: "default", country: owner, date: second }]);
  let current = next;
  for (let i = 1; i < 90; i++) {
    current = post(current, addGameDays(first, i));
    assert.deepEqual(events(current, addGameDays(second, i)), []);
    assert.equal(view(current, owner).defaulted, true);
  }
  const recovered = saveAndReload(post(current, addGameDays(first, 90)));
  assert.equal(view(recovered, owner).defaulted, false);
  assert.deepEqual(events(recovered, "2016-04-01"), [{ type: "recovery", country: owner, date: "2016-04-01" }]);
  assert.equal(events(recovered, "2016-04-01", first).length, 2);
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
