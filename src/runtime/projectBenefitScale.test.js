import test from "node:test";
import assert from "node:assert/strict";
import {
  CAPACITY_MOST, COST_SHARE_OF_BUDGET_MOST, DAYS_PER_MONTH, STAT_BOUNDS,
  monthlyProjectBudget, normalizeProjectEffect, normalizeProjectPlan,
  planWorth, pricePlanForOwner, tickProjects,
} from "./projectEngine.js";
import { applyProjectOpsToWorld, applyEventImpactsToWorld, applyProjectOutcomesToWorld, normalizeWorldState } from "./gameState.js";
import { seatPlanOf } from "../multiplayer/host/seatProjects.js";

const owner = "France";
const sheet = { stability: 80, economy: { gdp: 1.2e12, gdpGrowth: 4, publicDebt: 0, budgetBalance: 0 },
  customStats: { output: 1e8 } };
const world = normalizeWorldState({ countryStats: { [owner]: sheet } });
const effect = (stat, change, country) => ({ type: "stat", stat, change, ...(country ? { country } : {}) });
const plan = (change, extra = {}) => ({ benefitVersion: 2, durationDays: 14, monthlyCost: 0,
  effects: [effect("economy.gdp", change)], ...extra });
const intake = (p, base = world, actor = "player") => applyProjectOpsToWorld({
  actor, playerCountry: owner, world: base, date: "2026-01-01", round: 1,
  ops: [{ op: "create", ownerCode: owner, name: "Industrial programme", plan: p }],
}).world;
const price = (p, options = {}) => pricePlanForOwner(p, sheet, { owner, ...options });
const budget = monthlyProjectBudget(sheet);

test("versioned Project completion effects survive normalization above the treaty/legacy cap", () => {
  assert.equal(normalizeProjectEffect(effect("economy.gdp", 12)).change, STAT_BOUNDS.percentGdp.once);
  assert.equal(normalizeProjectPlan({ ...plan(12), benefitVersion: undefined }).effects[0].change, 3);
  const scaled = normalizeProjectPlan(plan(12));
  assert.equal(scaled.benefitVersion, 2);
  assert.equal(scaled.effects[0].change, 12);
  assert.deepEqual(normalizeProjectPlan(scaled), scaled);
  assert.equal(normalizeProjectPlan(plan(500)).effects[0].change, 15);
  assert.equal(normalizeProjectPlan(plan(12, { ongoing: true, yields: [effect("economy.gdp", 2)] })).yields[0].change, .25);
});

test("larger effects carry proportionate minimum commitments, not free benefit inflation", () => {
  const small = price(plan(3));
  const large = price(plan(12));
  assert.equal(planWorth(small, sheet).once, 1);
  assert.equal(planWorth(large, sheet).once, 4);
  assert.ok(large.durationDays > small.durationDays);
  for (const p of [small, large]) {
    assert.ok(p.monthlyCost <= budget * COST_SHARE_OF_BUDGET_MOST);
    assert.ok(p.monthlyCost * p.durationDays / DAYS_PER_MONTH / CAPACITY_MOST >= planWorth(p, sheet).once * budget - .01);
    assert.deepEqual(price(p), p, "same world reacceptance is idempotent");
  }
  const actual = intake(plan(12)).projects[0].plan;
  assert.deepEqual(actual, large);
  assert.deepEqual(intake(plan(12), world, "ai").projects[0].plan, large);
  assert.deepEqual(seatPlanOf(plan(12), { owner, world }), large);
  const event = { id: "e1", title: "Programme", date: "2026-01-01", impacts: { projectOps: [
    { op: "create", ownerCode: owner, name: "Industrial programme", plan: plan(12) },
  ] } };
  assert.deepEqual(applyEventImpactsToWorld({ world, events: [event] }).world.projects[0].plan, large);
});

test("priced completion settles the expanded approved benefit once; legacy saves stay legacy", () => {
  const accepted = intake(plan(12));
  const project = accepted.projects[0];
  const tick = tickProjects({ projects: [{ ...project, funding: "high" }], world: accepted,
    fromDate: "2026-01-01", toDate: "2028-01-01", host: owner, round: 2 });
  assert.equal(tick.projects[0].status, "complete");
  assert.ok(tick.projects[0].spent >= 4 * budget - .01);
  const landed = applyProjectOutcomesToWorld({ world: { ...accepted, projects: tick.projects }, outcomes: tick.outcomes, host: owner });
  assert.ok(Math.abs(landed.world.countryStats[owner].economy.gdp - 1.344e12) < .001);
  assert.ok(Math.abs(landed.applied[0].effect.change - 12) < 1e-10);
  assert.equal(applyProjectOutcomesToWorld({ world: landed.world, outcomes: tick.outcomes, host: owner }).applied.length, 0);
  const old = normalizeWorldState({ ...world, projects: [{ ...project, plan: { ...project.plan, benefitVersion: undefined,
    durationDays: 30, monthlyCost: 1, effects: [effect("economy.gdp", 3)] } }] });
  assert.equal(old.projects[0].plan.durationDays, 30);
  assert.equal(old.projects[0].plan.monthlyCost, 1);
  assert.equal(old.projects[0].plan.benefitVersion, undefined);
});

test("unassessed monetary means cannot fund expanded benefits for free; nonmonetary plans use time", () => {
  assert.throws(() => pricePlanForOwner(plan(12), null, { owner }), /assessed|baseline/i);
  const nonmonetary = pricePlanForOwner(plan(12, { effects: [effect("stability", 20)] }), { stability: 50 },
    { owner, fundingMode: "nonmonetary" });
  assert.equal(nonmonetary.monthlyCost, 0);
  assert.ok(nonmonetary.durationDays >= 150);
  assert.throws(() => price(plan(12, { effects: [effect("customStats.unknown", 1)] })), /baseline/i);
});

test("explicit self aliases cannot multiply expanded stat ceilings; foreign custom costs use their own baseline", () => {
  const duplicate = price(plan(12, { effects: [effect("economy.gdp", 12), effect("economy.gdp", 12, "FRANCE")] }));
  assert.equal(duplicate.effects.length, 1);
  assert.equal(duplicate.effects[0].change, 15);
  const foreign = price(plan(12, { effects: [effect("customStats.output", 2e6, "Italy")] }),
    { sheetFor: () => ({ customStats: { output: 1e7 } }) });
  assert.equal(planWorth(foreign, sheet, { sheetFor: () => ({ customStats: { output: 1e7 } }) }).once, 4);
});

test("recurring benefits retain old bounds and cannot evade monthly price by choosing low funding", () => {
  const p = price(plan(0, { ongoing: true, effects: [], yields: [effect("stability", .5)] }));
  assert.equal(p.yields[0].change, .5);
  assert.ok(p.monthlyCost * .5 >= budget * (.5 / 8) - .01);
});


test("a reviewed draft cannot silently change price, duration or statistical terms at acceptance", () => {
  const draft = { ...price(plan(12)), plannedAt: "2026-01-01" };
  const op = { op: "create", ownerCode: owner, name: "Reviewed programme", plan: draft };
  const apply = (base, proposed = op) => applyProjectOpsToWorld({
    actor: "player", playerCountry: owner, world: base, ops: [proposed],
    reviewedPlan: true, date: "2026-01-01", round: 1,
  }).world;
  assert.deepEqual(apply(world).projects[0].plan, draft);
  const changed = normalizeWorldState({ ...world, countryStats: { [owner]: { ...sheet,
    economy: { ...sheet.economy, gdp: sheet.economy.gdp * 2 } } } });
  const before = structuredClone(changed);
  assert.throws(() => apply(changed), /Review a new plan/);
  assert.throws(() => seatPlanOf(draft, { owner, world: changed }), /Review a new plan/);
  assert.deepEqual(changed, before);
  const custom = { ...price(plan(12, { durationDays: 1000, monthlyCost: budget * .4,
    effects: [effect("customStats.output", 2e7)] })), plannedAt: "2026-01-01" };
  const smallerTarget = normalizeWorldState({ ...world, countryStats: { [owner]: { ...sheet,
    customStats: { output: 1e7 } } } });
  assert.throws(() => apply(smallerTarget, { ...op, plan: custom }), /Review a new plan/);
});

test("an unknown explicit benefit contract cannot silently become a legacy plan", () => {
  assert.throws(() => normalizeProjectPlan(plan(12, { benefitVersion: 3 })), /Unsupported Project benefit contract/);
  assert.equal(normalizeProjectPlan(plan(12, { benefitVersion: null })).effects[0].change, 3);
});
