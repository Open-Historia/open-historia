import test from "node:test";
import assert from "node:assert/strict";
import { normalizeStatSheetDefinition } from "./statIndexDefinitions.js";
import { boundPlanForOwner, describeProjectStatTargets, projectOpsContainPlan } from "./projectEngine.js";
import { resolveNationalStatReading } from "./statsMetricBindings.js";
import { advanceProjectsInWorld, applyProjectOutcomesToWorld, applyEventImpactsToWorld, applyProjectOpsToWorld, normalizeWorldState } from "./gameState.js";
import { seatPlanOf } from "../multiplayer/host/seatProjects.js";
import { applyBoardCarriers } from "../Game/AI/boardPassApply.js";

const row = (key, kind, nativeMetric) => ({ key, label: key, kind, ...(nativeMetric ? { nativeMetric } : {}) });
const definition = normalizeStatSheetDefinition({ version: 2, sections: [{ key: "economy", label: "Economy", stats: [
  row("output", "currency", "gdp"),
  row("gdpGrowthPerMonth", "percentage", "gdpGrowthMonthly"),
  row("industryShare", "percentage"),
  row("gdp", "currency"),
] }] });
const sheet = { stability: 50, economy: { gdp: 1e10, gdpGrowth: 2, publicDebt: 0, budgetBalance: 0 },
  customStats: { output: 1e10, gdpGrowthPerMonth: .4, industryShare: 30, gdp: 1e9 } };
const stat = (stat, change) => ({ type: "stat", stat, change });
const plan = (...effects) => ({ durationDays: 365, monthlyCost: 1000, effects });
const invalid = plan(stat("economy.gdpGrowth", 1), stat("customStats.gdpGrowthPerMonth", .1));
const valid = plan(stat("economy.gdpGrowth", 1), stat("customStats.industryShare", 2), stat("customStats.gdp", 1e6));
const create = (p, ownerCode = "France") => ({ op: "create", name: "Industrial programme", ownerCode, plan: p });

test("explicit native projections cannot be a second writable Project benefit target", () => {
  assert.throws(() => boundPlanForOwner(invalid, sheet, { statDefinition: definition }), /gdpGrowthPerMonth.*economy.gdpGrowth/);
  assert.throws(() => boundPlanForOwner(plan(stat("customStats.output", 1e6)), sheet, { statDefinition: definition }), /output.*economy.gdp/);
  assert.throws(() => boundPlanForOwner(plan(stat("customStats.invented", 1)), sheet, { statDefinition: definition }), /independently authored/);
  assert.throws(() => boundPlanForOwner({ ...valid, ongoing: true, yields: invalid.effects }, sheet, { statDefinition: definition }), /gdpGrowthPerMonth/);
  const accepted = boundPlanForOwner(valid, sheet, { statDefinition: definition });
  assert.deepEqual(accepted.effects.map(e => e.stat), ["economy.gdpGrowth", "customStats.industryShare", "customStats.gdp"]);
  assert.equal(boundPlanForOwner(invalid, sheet).effects.length, 2, "legacy context is not silently reinterpreted");
});

test("player and adviser plan acceptance share the explicit native target guard", () => {
  const world = normalizeWorldState({ countryStats: { France: sheet } });
  const before = structuredClone(world);
  for (const actor of ["player", "ai"]) {
    assert.throws(() => applyProjectOpsToWorld({ actor, playerCountry: "France", world, ops: [create(invalid)], statDefinition: definition }), /gdpGrowthPerMonth/);
    const result = applyProjectOpsToWorld({ actor, playerCountry: "France", world, ops: [create(valid)], statDefinition: definition });
    assert.equal(result.world.projects.length, 1);
    assert.deepEqual(result.world.projects[0].plan.effects.map(e => e.stat), valid.effects.map(e => e.stat));
  }
  assert.deepEqual(world, before);
});

test("NPC event and folded board carriers use the same target contract", () => {
  const world = normalizeWorldState({ countryStats: { France: sheet } });
  const event = { id: "e1", date: "2026-02-01", title: "Industrial programme", description: "", impacts: { projectOps: [create(invalid)] } };
  assert.throws(() => applyEventImpactsToWorld({ world, events: [event], statDefinition: definition }), /gdpGrowthPerMonth/);
  const carrier = { onTimeline: true, eventIndex: 0, stampsActivity: true, ops: [create(invalid)] };
  assert.throws(() => applyBoardCarriers({ world, visibleEvents: [event], carriers: [carrier], statDefinition: definition }), /gdpGrowthPerMonth/);
  assert.equal(world.projects.length, 0);
});

test("shared host must reject a second writer before pricing or filtering its plan", () => {
  const world = { countryStats: { France: sheet } };
  assert.throws(() => seatPlanOf(invalid, { owner: "France", world, statDefinition: definition }), /gdpGrowthPerMonth/);
  assert.deepEqual(seatPlanOf(valid, { owner: "France", world, statDefinition: definition }).effects.map(e => e.stat), valid.effects.map(e => e.stat));
});


test("planner context describes native annual authority and independent creator units", () => {
  const context = describeProjectStatTargets(definition);
  assert.match(context, /gdpGrowthPerMonth: economy\.gdpGrowth \(annual percentage points; monthly display only\)/);
  assert.match(context, /customStats\.industryShare = industryShare \(percentage; additive units\)/);
  assert.doesNotMatch(context, /customStats\.gdpGrowthPerMonth/);
  assert.equal(projectOpsContainPlan([create(valid)]), true);
  assert.equal(projectOpsContainPlan([{ op: "update", patch: { plan: valid } }]), true);
  assert.equal(projectOpsContainPlan([{ op: "create", project: { plan: valid } }]), true);
  assert.equal(projectOpsContainPlan([{ op: "update", patch: { status: "paused" } }]), false);
});

test("completed canonical annual benefit drives monthly display once, alongside independent custom effects", () => {
  const cleanSheet = { ...sheet, customStats: { industryShare: 30, gdp: 1e9 } };
  const original = normalizeWorldState({ countryStats: { France: cleanSheet } });
  const { world } = applyProjectOpsToWorld({ actor: "player", playerCountry: "France", world: original,
    date: "2026-01-01", round: 1, ops: [create({ ...valid, durationDays: 14 })], statDefinition: definition });
  const advanced = advanceProjectsInWorld({ baseWorld: world, world, fromDate: "2026-01-01", toDate: "2026-02-01", host: "France", round: 2 });
  const released = applyProjectOutcomesToWorld({ world: advanced.world, outcomes: advanced.outcomes, date: "2026-02-01", round: 2, host: "France" });
  const after = released.world.countryStats.France;
  assert.equal(after.economy.gdpGrowth, 3);
  assert.equal(after.customStats.industryShare, 32);
  assert.equal(after.customStats.gdp, 1.001e9);
  assert.equal(Object.hasOwn(after.customStats, "gdpGrowthPerMonth"), false);
  const monthly = resolveNationalStatReading(definition.sections[0].stats[1], after);
  assert.equal(monthly.status, "ready");
  assert.ok(Math.abs(monthly.value - Math.expm1(Math.log1p(.03) / 12) * 100) < 1e-10);
  const replay = applyProjectOutcomesToWorld({ world: released.world, outcomes: advanced.outcomes, host: "France" });
  assert.equal(replay.applied.length, 0);
  assert.deepEqual(replay.world.countryStats.France, after);
});
