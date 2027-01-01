/*! Open Historia — monetary policy and fiscal confirmations. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { advanceModernDayFinance as settle, modernDayFinanceView as view } from "./modernDayFinance.js";
import { bankFor, openingRate, estimatedRate, previewBank, validBank, accruePolicy, reviewBank } from "./monetaryPolicy.js";
import { openingPolicyRates, discountEstimates } from "./openingPolicyRates.js";
import { economyStamp, policyFor, previewEconomySettings } from "./budgetPolicy.js";
import { financeNews } from "./financeNews.js";
import { supplyDecision } from "./supplyDecisions.js";
import { projectLimit } from "./projectAllowance.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const owner = "Portugal", source = read("world"), scenario = "default";
const game = { ...read("game"), country: owner };
const first = game.gameDate, review = "2016-04-01", split = "2016-03-01";
const seeded = normalizeWorldState(seedOpeningEconomy(source, source, null, game, scenario));
const reload = value => normalizeWorldState(JSON.parse(JSON.stringify(value)));
const bank = (rate, automatic = false) => ({ rate, automatic });
const advance = (world, fromDate, toDate) => settle({ world, fromDate, toDate, game });
const report = world => financeNews(world, first, review, game, k => k).filter(e => e.id.startsWith("bank-"));

test("the full starting map has stable policy rates and marks estimates separately", () => {
  assert.equal(Object.keys(openingPolicyRates).length, 107);
  assert.equal(Object.keys(discountEstimates).length, 37);
  assert.equal(openingRate("Russia"), 11);
  assert.equal(openingRate("Belarus"), 25);
  assert.equal(openingRate("Kazakhstan"), 16);
  assert.equal(openingRate("Ukraine"), 22);
  assert.equal(openingRate("United States"), .375);
  assert.equal(openingRate("Portugal"), .05);
  assert.equal(openingRate("Denmark"), -.75);
  const owners = Object.keys(seeded.countryStats);
  assert.equal(owners.length, 202);
  for (const country of owners) {
    const value = bankFor(seeded, country);
    assert.ok(validBank(value), country);
    const book = view(seeded, country, first);
    assert.equal(book.bank.rate, value.rate, country);
    assert.equal(estimatedRate(country, value), !Object.hasOwn(openingPolicyRates, country));
    assert.equal(book.bank.average, value.rate, country);
    assert.ok(Number.isFinite(book.bank.projection.inflation), country);
  }
  for (const invalid of [-10.01, 35.01, .1234, Infinity, NaN, "1", null]) assert.equal(validBank(bank(invalid)), false);
  assert.equal(validBank(bank(35, 1)), false);
  assert.equal(validBank({ ...bank(1), interest: 0 }), false);
  assert.deepEqual(bankFor({ modernDayFinance: { banks: { Portugal: bank(99) } } }, owner), bank(.05));
});

test("a rate affects debt service immediately and reversing it never compounds the spread", () => {
  const opening = advance(seeded, first, split);
  const book = view(opening, owner, split);
  const higher = previewBank(opening, owner, bank(1.3));
  const next = view(reload(higher), owner, split);
  assert.equal(Math.round(next.annualRate * 100) - Math.round(book.annualRate * 100), 41);
  assert.ok(BigInt(next.interestMinor) > BigInt(book.interestMinor));
  assert.equal(next.cashMinor, book.cashMinor);
  assert.equal(next.debtMinor, book.debtMinor);
  assert.equal(higher.countryStats, opening.countryStats);
  const reverted = previewBank(higher, owner, bank(.05));
  assert.deepEqual(view(reverted, owner, split), book);
  const subsequent = advance(higher, split, "2016-03-02");
  assert.equal(view(subsequent, owner).annualRate, next.annualRate);
  assert.equal(view(previewBank(subsequent, owner, bank(.05)), owner).annualRate, book.annualRate);
  // A pre-upgrade risk quote has no separate baseRateBps field.
  const legacy = structuredClone(opening);
  delete legacy.modernDayFinance.byPolity[owner].baseRateBps;
  assert.equal(view(previewBank(legacy, owner, bank(1.3)), owner, split).annualRate, next.annualRate);
  assert.equal(view(previewBank(opening, owner, bank(-10)), owner, split).annualRate, .5);
});

test("mid-quarter changes retain every prior day through reload and agree with the forecast", () => {
  const same = advance(seeded, first, split);
  const changed = previewBank(reload(same), owner, bank(4.05));
  const outlook = view(changed, owner, split).bank;
  assert.equal(outlook.average, Number(((60 * .05 + 31 * 4.05) / 91).toFixed(6)));
  assert.equal(changed.countryStats[owner].economy.inflation, seeded.countryStats[owner].economy.inflation);
  const after = advance(changed, split, review);
  const steady = advance(same, split, review);
  const updated = after.countryStats[owner].economy;
  const before = steady.countryStats[owner].economy;
  assert.ok(updated.inflation < before.inflation);
  assert.ok(updated.gdpGrowth < before.gdpGrowth);
  assert.ok(updated.unemployment > before.unemployment);
  for (const key of ["inflation", "gdpGrowth", "unemployment"]) assert.equal(updated[key], outlook.projection[key]);
  assert.equal(after.modernDayFinance.byPolity[owner].accrued, undefined);
  assert.deepEqual(advance(after, split, review), after);
  const carried = accruePolicy(accruePolicy(undefined, .375, 60), -.75, 31);
  assert.deepEqual(carried, { days: 91, points: -750 });
  assert.equal(reviewBank(before, bank(2), carried, review, 5).average, -.008242);
});

test("quarterly decisions are optional for a player, automatic abroad and private on the news wire", () => {
  const fixed = advance(seeded, first, review);
  assert.deepEqual(bankFor(fixed, owner), bank(.05));
  assert.deepEqual(report(fixed), []);
  assert.notEqual(bankFor(fixed, "Spain").rate, openingRate("Spain"));
  const source = previewBank(seeded, owner, bank(20, true));
  const auto = advance(source, first, review);
  const forecast = view(source, owner, first).bank.automaticRate;
  assert.ok(forecast < 18);
  assert.deepEqual(bankFor(auto, owner), bank(forecast, true));
  const notices = report(auto);
  assert.equal(notices.length, 1);
  assert.deepEqual(notices[0].audience, [owner]);
  assert.equal(notices[0].date, review);
  const year = advance(source, first, "2017-01-01");
  const parts = advance(reload(advance(auto, review, "2016-07-01")), "2016-07-01", "2017-01-01");
  assert.equal(bankFor(year, owner).automatic, true);
  assert.deepEqual(bankFor(parts, owner), bankFor(year, owner));
  assert.equal(year.countryStats[owner].economy.inflation, parts.countryStats[owner].economy.inflation);
  assert.deepEqual(financeNews(auto, review, "2016-04-02", game, s => s).filter(e => e.id.startsWith("bank-")), []);
});

test("one reviewed change saves the rate, taxes and project ceiling together, with no transfer or stale replay", () => {
  const budget = { ...policyFor(seeded, owner), sales: 105 };
  const proposal = bank(2.5, true);
  const sector = { budget, bank: proposal, limit: 123000 };
  const request = { actor: owner, target: owner, type: "economy", sector, revision: 0,
    review: economyStamp(seeded, owner, first, budget, proposal, view(seeded, owner, first), sector.limit) };
  const submit = (world, patch = {}, session = game) => supplyDecision({ world, game: session, events: [] },
    { ...request, ...patch }, scenario, k => k, k => k);
  const saved = submit(seeded);
  assert.ok(saved);
  assert.deepEqual(saved.event.audience, [owner]);
  const world = reload(saved.world);
  assert.deepEqual(bankFor(world, owner), proposal);
  assert.deepEqual(policyFor(world, owner), budget);
  assert.equal(projectLimit(world, owner), sector.limit);
  assert.equal(projectLimit(world, "Spain"), null);
  assert.equal(view(world, owner).cashMinor, view(seeded, owner).cashMinor);
  assert.equal(view(world, owner).debtMinor, view(seeded, owner).debtMinor);
  assert.deepEqual(view(world, owner), view(previewEconomySettings(seeded, owner, budget, proposal, sector.limit), owner));
  assert.equal(submit(world), null);
  assert.equal(submit(previewBank(seeded, owner, bank(3))), null);
  assert.equal(submit(seeded, { target: "Spain" }), null);
  assert.equal(submit(seeded, {}, { ...game, gameDate: split }), null);
  for (const bad of [{ limit: null }, { limit: -1 }, { bank: bank(49) }, { grant: true }]) {
    assert.equal(submit(seeded, { sector: { ...sector, ...bad } }), null);
  }
});

test("the bank can reach the same economic target in one review from either extreme", () => {
  const aim = (rate, inflation, gdpGrowth = 2, unemployment = 5, burden = 5) =>
    reviewBank({ inflation, gdpGrowth, unemployment }, bank(rate, true), { days: 0, points: 0 }, review, burden).automaticRate;
  assert.equal(aim(-10, 2), 2.5);
  assert.equal(aim(35, 2), 2.5);
  assert.ok(aim(0, 25) > 20);
  assert.ok(aim(35, -4) < 0);
  assert.ok(aim(0, 10, -5, 15, 50) < aim(0, 10));
  for (const inflation of [-100, 0, 5, 1000]) assert.ok(validBank(bank(aim(0, inflation), true)));
});
