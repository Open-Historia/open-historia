/*! Open Historia — budget, trade and spending checks. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { modernDayFinanceView as view, advanceModernDayFinance } from "./modernDayFinance.js";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { addGameDays } from "./gameDates.js";
import { intelligenceOf, serviceOutlook, ratedIntelligenceOf, signalClarity, detectionChance, operationSuccessChance } from "./spycraft.js";
import { securityProvision, accrueSecurity } from "./securityFunding.js";
import { policyFor, policyStamp, validPolicy, previewPolicy } from "./budgetPolicy.js";
import { previewSanctions } from "./modernDayTrade.js";
import { supplyDecision } from "./supplyDecisions.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const owner = "Portugal", source = read("world"), scenarioId = "default";
const game = { ...read("game"), country: owner };
const day = game.gameDate;
const seeded = normalizeWorldState(seedOpeningEconomy(source, source, null, game, scenarioId));
const original = policyFor(seeded, owner), t = k => k;
const total = parts => Object.values(parts).reduce((a, n) => a + BigInt(n), 0n);
const apply = (world, proposal, other = {}) => supplyDecision({ game, world, events: [] },
  { type: "budget", actor: owner, target: owner, sector: proposal, review: policyStamp(world, owner, proposal),
    revision: 0, ...other }, scenarioId, t, t);
const nextDay = (world, start) => advanceDailyEconomy({ world, baseWorld: world, game: { ...game, gameDate: start },
  scenarioId, fromDate: start, toDate: addGameDays(start, 1) });

test("all 202 monthly ledgers reconcile to the cent including interest and all armed services", () => {
  for (const country of Object.keys(seeded.countryStats)) {
    const ledger = view(seeded, country);
    const { spending, income, military } = ledger.allocation;
    assert.equal(total(spending) + BigInt(ledger.interestMinor), BigInt(ledger.expenditureMinor), country);
    assert.equal(total(income), BigInt(ledger.revenueMinor), country);
    assert.equal(total(military), BigInt(spending.defence), country);
    assert.equal(total(income) - total(spending) - BigInt(ledger.interestMinor), BigInt(ledger.balanceMinor));
  }
});

test("a confirmed policy updates the next payment once, carries over after loading and is reversible", () => {
  const plan = { ...original, defence: 160, business: 110, science: 135, income: 120, schools: 135 };
  const draft = previewPolicy(seeded, owner, plan);
  const done = apply(seeded, plan);
  const old = view(seeded, owner), next = view(done.world, owner);
  assert.deepEqual(next, view(draft, owner));
  assert.equal(next.cashMinor, old.cashMinor);
  assert.ok(next.revenueMinor > old.revenueMinor);
  assert.ok(next.expenditureMinor > old.expenditureMinor);
  assert.ok(next.allocation.forces.readiness > 1);
  assert.deepEqual(done.event.audience, [owner]);
  assert.equal(apply(done.world, plan), null);
  const reversed = apply(done.world, original);
  assert.deepEqual(view(reversed.world, owner), old);
  assert.deepEqual(reversed.world.countryStats[owner], seeded.countryStats[owner]);
  const saved = normalizeWorldState(JSON.parse(JSON.stringify(done.world)));
  const tomorrow = nextDay(saved, day);
  assert.equal(view(tomorrow, owner).lastBalanceMinor, next.dailyBalanceMinor);
  assert.deepEqual(policyFor(tomorrow, owner), plan);
  const month = advanceModernDayFinance({ world: saved, fromDate: day, toDate: addGameDays(day, 30) });
  assert.deepEqual(policyFor(month, owner), plan);
  assert.ok(Math.abs(Number(view(month, owner).lastBalanceMinor) - next.balanceMinor) <= 2);
});

test("stale, invalid or foreign policy changes and out-of-range values are refused", () => {
  const plan = { ...original, works: 150 };
  assert.equal(validPolicy({ ...original, works: 0 }), false);
  assert.equal(apply(seeded, { ...plan, other: 150 }), null);
  assert.equal(apply(seeded, { ...plan, health: NaN }), null);
  assert.equal(apply(seeded, plan, { revision: 1 }), null);
  assert.equal(apply(seeded, plan, { target: "Spain" }), null);
  const state = apply(seeded, { ...plan, defence: 140 }).world;
  assert.equal(apply(state, plan, { review: policyStamp(seeded, owner, plan) }), null);
});

test("mobilisation and war change real payments and demobilisation removes the wartime premium", () => {
  const unit = { owner, strength: 100, kind: "infantry", state: "ready" };
  const baseline = { ...seeded, forces: { formations: [unit] } };
  const saved = apply(baseline, { ...original, health: 105 }).world;
  const larger = { ...saved, forces: { formations: [unit, unit] } };
  const fighting = { ...larger, wars: [{ id: "w", status: "active", sideA: [owner], sideB: ["Spain"] }] };
  const a = view(saved, owner), b = view(larger, owner), c = view(fighting, owner);
  assert.ok(a.dailyBalanceMinor > b.dailyBalanceMinor && b.dailyBalanceMinor > c.dailyBalanceMinor);
  assert.ok(c.allocation.forces.war > 0);
  assert.equal(c.allocation.forces.personnel, 20000);
  assert.equal(view({ ...fighting, wars: [] }, owner).dailyBalanceMinor, b.dailyBalanceMinor);
});

test("a larger market has greater leverage and a more independent buyer loses fewer customs receipts", () => {
  function control(seller, buyer, independence) {
    const world = structuredClone(seeded);
    world.countryStats["United States"].economy.gdp = seller;
    world.countryStats[owner].economy.gdp = buyer;
    world.countryStats[owner].indices.economicIndependence = independence;
    return previewSanctions(world, "United States", owner, "all", day);
  }
  const small = control(2e10, 5e11, 0), large = control(2e13, 5e11, 0);
  const protectedBuyer = control(2e13, 5e11, 90);
  assert.ok(small.after.pressure < large.after.pressure);
  assert.ok(control(2e13, 2e13, 0).after.pressure > large.after.pressure);
  assert.ok(view(large.world, owner).allocation.lostCustomsMinor > view(protectedBuyer.world, owner).allocation.lostCustomsMinor);
  assert.equal(view(control(2e13, 5e11, 100).world, owner).allocation.lostCustomsMinor, 0);
});

test("security funds the service on paid days only, equally across clocks, jumps and reloads", () => {
  const opening = { ...seeded, intelligence: { [owner]: 60, Spain: 43 } };
  const raised = { ...original, security: 160 };
  const start = apply(opening, raised).world;
  const forecast = serviceOutlook(start, owner, 160);
  assert.equal(intelligenceOf(start, owner), 60);
  assert.equal(forecast, 76);
  const spend = (world, day, span) => advanceModernDayFinance({
    world, game, fromDate: day, toDate: addGameDays(day, span),
  });
  const first = spend(start, day, 1);
  assert.equal(securityProvision(first, owner), 102);
  assert.equal(intelligenceOf(first, owner), 61);
  const half = spend(start, day, 15);
  assert.equal(securityProvision(half, owner), 130);
  const paid = spend(start, day, 30);
  let live = start;
  for (let n = 0; n < 30; n++) {
    live = nextDay(live, addGameDays(day, n));
    if (n === 14) {
      live = normalizeWorldState(JSON.parse(JSON.stringify(live)));
      assert.equal(securityProvision(live, owner), 130);
    }
  }
  for (const w of [paid, live]) {
    const score = intelligenceOf(w, owner);
    assert.equal(intelligenceOf(w, "PORTUGAL"), score);
    assert.equal(score, forecast);
    assert.equal(ratedIntelligenceOf(w, owner), 60);
    assert.equal(intelligenceOf(w, "Spain"), 43);
    assert.deepEqual(w.intelligence, opening.intelligence);
    assert.ok(signalClarity(score, 43) > signalClarity(60, 43));
    assert.ok(detectionChance(score, 43) > detectionChance(60, 43));
    assert.ok(operationSuccessChance("recruit", score, 43) > operationSuccessChance("recruit", 60, 43));
    const reset = previewPolicy(w, owner, original);
    assert.equal(intelligenceOf(reset, owner), forecast);
    const ordinary = spend(reset, addGameDays(day, 30), 30);
    assert.equal(intelligenceOf(ordinary, owner), 60);
    assert.ok(!ordinary.modernDayFinance.byPolity[owner].securityFunding);
  }
  const lower = spend(previewPolicy(paid, owner, { ...original, security: 50 }), addGameDays(day, 30), 90);
  assert.equal(intelligenceOf(lower, owner), 42);
  assert.equal(intelligenceOf({ ...lower, builtInMap: "author" }, owner), 60);
  assert.equal(intelligenceOf({ ...lower, startingStatBaselines: {} }, owner), 60);
  assert.equal(intelligenceOf({ ...lower, intelligence: { [owner]: 0 } }, owner), 0);
  assert.equal(intelligenceOf({ ...paid, intelligence: { [owner]: 95 } }, owner), 100);
  assert.equal(accrueSecurity([1, 150], Infinity, 4), undefined);
  assert.equal(accrueSecurity(Array(30).fill("90"), -1, 6), undefined);
});
