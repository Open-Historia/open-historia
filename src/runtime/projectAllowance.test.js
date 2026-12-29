/*! Open Historia — shared project budget and commitments. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { advanceProjectsInWorld, normalizeWorldState } from "./gameState.js";
import { normalizeProjectPlan, ownerMeans, projectFundingProjection, tickProjects } from "./projectEngine.js";
import { previewProjectLimit, dailyProjectLimit, projectLimit, validProjectLimit } from "./projectAllowance.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { advanceModernDayFinance, modernDayFinanceView as view, writeModernDayCash } from "./modernDayFinance.js";
import { addGameDays } from "./gameDates.js";
import { governmentFinanceSummary } from "./governmentFinanceView.js";
import { bankFor } from "./monetaryPolicy.js";
import { economyStamp, policyFor } from "./budgetPolicy.js";
import { quoteExpansion } from "./productionProgram.js";
import { supplyDecision } from "./supplyDecisions.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const owner = "Portugal", source = read("world");
const game = { ...read("game"), country: owner };
const first = game.gameDate;
const seeded = normalizeWorldState(seedOpeningEconomy(source, source, null, game, "default"));
const day = n => addGameDays(first, n);
const project = (id, monthlyCost, extra = {}) => ({ id, name: "Program " + id, ownerCode: owner, status: "active",
  funding: "normal", progress: 0, spent: 0, plan: normalizeProjectPlan({ durationDays: 365, monthlyCost }), ...extra });
const base = { ...seeded, projects: [project("r", 80e6), project("s", 160e6, { ownerCode: "" }), project("w", 60e6)] };
const reload = obj => normalizeWorldState(JSON.parse(JSON.stringify(obj)));
const fund = (world, limit) => previewProjectLimit(world, owner, limit);
const projection = world => projectFundingProjection(world, owner, world.projects, owner, first);
const tick = (world, n, start = 0) => tickProjects({ world, projects: world.projects, host: owner,
  fromDate: day(start), toDate: day(start + n), auditPayments: true, treasury: world.nationalTreasury });
const total = payments => payments.reduce((sum, p) => sum + p.paidMinor, 0);

test("only assessed Modern Day accounts have optional limits, including explicit zero after load", () => {
  for (const country of Object.keys(seeded.countryStats)) assert.equal(projectLimit(seeded, country), null, country);
  const none = ownerMeans(base, owner, base.projects, owner);
  assert.equal(none.unlimited, true);
  assert.equal(none.assessed, true);
  assert.equal(none.budget, null);
  const frozen = reload(fund(base, 0));
  assert.equal(projectLimit(frozen, owner), 0);
  assert.equal(projectLimit(frozen, "Spain"), null);
  assert.equal(projectLimit(reload(fund(frozen, null)), owner), null);
  assert.equal(projectLimit(base, owner), null);
  for (const value of [-1, 1.1, "1000", false, {}, undefined, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(validProjectLimit(value), false);
    assert.equal(fund(base, value), null);
  }
  for (const extra of [{ builtInMap: "another" }, { nationalTreasury: undefined }, { projectFundingMode: "nonmonetary" },
    { startingStatBaselines: {} }, { customStatGrowthRules: [{}] },
    { nationalTreasury: { ...base.nationalTreasury, settlement: true } }]) {
    const world = { ...base, ...extra };
    assert.equal(projectLimit(world, owner), undefined);
    assert.equal(fund(world, 10), null);
    assert.equal(ownerMeans(world, owner, world.projects, owner).adjustable, undefined);
  }
});

test("removing the old cap restores funding to starved work, while a zero ceiling stops paid work", () => {
  const high = { ...base, projects: Array.from({ length: 10 }, (_, i) =>
    project("p" + i, 80e6, i ? {} : { status: "stalled", stallReason: "funds" })) };
  const means = ownerMeans(high, owner, high.projects, owner);
  assert.ok(means.committed > means.reference);
  const full = tick(high, 30);
  assert.equal(total(full.payments), 80_000_000_000);
  assert.ok(full.projects.every(p => p.status === "active" && p.progress > 0));
  const held = tick(fund(high, 0), 30);
  assert.equal(held.payments.length, 0);
  assert.ok(held.projects.every(p => p.status === "stalled" && p.progress === 0 && p.spent === 0));
  const resumed = tick(fund({ ...high, projects: held.projects }, null), 1, 30);
  assert.ok(resumed.projects.every(p => p.status === "active" && p.progress > 0));
  assert.equal(high.projects[0].status, "stalled");
});

test("a 30-day ceiling is distributed in cents across calendar months, leap day, skips and saves", () => {
  for (const amount of [0, 1, 29, 30, 59, 123456789, 12_000_000_001]) {
    const plan = fund(base, amount);
    for (const offset of [0, 15, 47, 337]) {
      const days = Array.from({ length: 30 }, (_, i) => dailyProjectLimit(amount, day(offset + i + 1)));
      assert.equal(days.reduce((n, d) => n + d, 0n), BigInt(amount));
      const batch = tick(plan, 30, offset);
      assert.ok(total(batch.payments) <= amount);
      for (const [i, cap] of days.entries()) {
        const paid = total(batch.payments.filter(row => row.date === day(offset + i + 1)));
        assert.ok(BigInt(paid) <= cap);
      }
    }
  }
  const plan = fund(base, 12000000000);
  const head = tick(plan, 9);
  const tail = tick(reload({ ...plan, projects: head.projects }), 21, 9);
  const all = tick(plan, 30);
  assert.equal(total(head.payments) + total(tail.payments), total(all.payments));
  assert.deepEqual(tail.projects.map(p => p.spent), all.projects.map(p => p.spent));
  assert.ok(all.projects.every(p => p.paidShare === .4));
  const full = projection(base).scheduled, limited = projection(plan).scheduled;
  assert.equal(full.government, 300e6);
  assert.equal(limited.government, 120e6);
  assert.ok(limited.finishes.get("w") > full.finishes.get("w"));
  assert.equal(projection(fund(base, 0)).scheduled.finishes.get("w"), "");
  assert.equal(governmentFinanceSummary(plan, game).projectCommitments, limited.government);
  assert.equal(governmentFinanceSummary(base, game).unlimitedProjectBudget, true);
});

test("funding priorities and an individual authorization are still binding with and without a national ceiling", () => {
  const plan = normalizeProjectPlan({ durationDays: 365, monthlyCost: 1e6, monthlyCeilingMinor: 9000000 });
  const world = { ...base, projects: [project("rail", 1e6, { plan, funding: "high" }), project("port", 1e6)] };
  const full = tick(world, 1);
  assert.equal(full.payments.find(p => p.projectId === "rail").paidMinor, 300000);
  const partial = tick(fund(world, 4500000), 1);
  assert.deepEqual(partial.payments.map(p => [p.projectId, p.paidMinor]), [["rail", 150000]]);
  assert.ok(partial.projects[0].progress > 0);
  assert.equal(partial.projects[1].progress, 0);
});

test("unassigned projects belong to the host only and every daily debit reconciles with the treasury forecast", () => {
  const current = structuredClone(base);
  writeModernDayCash(current, owner, 0, first);
  const other = view(current, "Spain", first, undefined, owner);
  assert.deepEqual(other.allocation.lines, []);
  assert.equal(other.allocation.projectMinor, 0);
  for (const limit of [null, 0, 14000000000]) {
    const world = fund(current, limit);
    const book = view(world, owner, first);
    assert.equal(book.allocation.lines.length, limit === 0 ? 0 : 3);
    const { world: next, projectSpending } = advanceProjectsInWorld({ baseWorld: world, world, host: owner, fromDate: first, toDate: day(1), round: 2 });
    const updated = advanceModernDayFinance({ world: next, before: world, game, fromDate: first, toDate: day(1), projectSpending });
    const actual = view(reload(updated), owner, day(1));
    assert.equal(actual.posting.projectMinor, book.allocation.dailyProjectMinor);
    assert.equal(actual.posting.balanceMinor, book.dailyBalanceMinor);
    assert.equal(actual.posting.borrowedMinor, book.dailyBorrowingMinor);
    assert.equal(actual.posting.cashChangeMinor, book.dailyCashChangeMinor);
    assert.equal(actual.cashMinor, book.cashMinor + book.dailyCashChangeMinor);
  }
});

const budget = (world, budgetBalance) => {
  const local = world.countryStats[owner];
  return { ...world, countryStats: { ...world.countryStats,
    [owner]: { ...local, economy: { ...local.economy, budgetBalance } } } };
};
const setLimit = (world, limit, changes = {}) => {
  const sector = { budget: { ...policyFor(world, owner), ...changes }, bank: bankFor(world, owner), limit };
  const review = economyStamp(world, owner, first, sector.budget, sector.bank, view(world, owner, first), limit);
  return supplyDecision({ world, game, events: [] }, { actor: owner, target: owner, sector, revision: 0,
    type: "economy", review }, "default", k => k, k => k);
};

test("a surplus rule survives saves and follows taxes, construction, deficits and recovery without new borrowing", () => {
  const source = budget(structuredClone(base), .9);
  writeModernDayCash(source, owner, 0, first);
  const automatic = reload(setLimit(source, "surplus").world);
  assert.equal(projectLimit(automatic, owner), "surplus");
  const fees = view(automatic, owner, first).allocation;
  assert.ok(fees.dailySurplusMinor > 0);
  assert.equal(fees.dailySurplusMinor, fees.dailyProjectMinor);
  assert.equal(fees.surplusMinor, total(tick(automatic, 30).payments));
  assert.equal(projection(automatic).budget, fees.surplusMinor / 100);
  assert.equal(ownerMeans(automatic, owner, automatic.projects, owner).automatic, true);
  assert.equal(view(automatic, owner).dailyBorrowingMinor, 0);
  const construction = quoteExpansion(automatic, owner, first, "energy").world;
  const planned = view(construction, owner).allocation;
  assert.equal(planned.dailySurplusMinor, Math.max(0, fees.dailySurplusMinor - planned.dailyConstructionMinor));
  assert.equal(planned.dailyProjectMinor, planned.dailySurplusMinor);
  assert.equal(planned.projectMinor, total(tick(construction, 30).payments));
  const squeeze = setLimit(automatic, "surplus", { sales: 65 }).world;
  assert.equal(total(tick(squeeze, 30).payments), 0);
  const restored = setLimit(squeeze, "surplus", { sales: 105 }).world;
  assert.ok(view(restored, owner).allocation.dailySurplusMinor > fees.dailySurplusMinor);
  const inRed = budget(automatic, -4);
  const stalled = tick(inRed, 30).projects;
  assert.ok(stalled.every(p => p.status === "stalled"));
  const recovery = tick(reload({ ...automatic, projects: stalled }), 1, 30);
  assert.ok(recovery.projects.every(p => p.status === "active" && p.spent > 0 && p.progress > 0));
  assert.equal(recovery.outcomes.filter(event => event.type === "resume").length, 3);
});

test("removing a freeze previews the funded board without paying it or releasing manual holds", () => {
  const zero = fund(base, 0);
  const stopped = reload({ ...zero, projects: [...tick(zero, 31).projects,
    project("stay", 1e6, { funding: "none", status: "paused" }),
    project("foreign", 1e6, { ownerCode: "Spain", status: "stalled", stallReason: "funds" })] });
  for (const limit of [null, 100000000]) {
    const next = reload(setLimit(stopped, limit).world);
    assert.ok(next.projects.slice(0, 3).every(p => p.status === "active" && !p.starvedDays && !p.spent && !p.progress));
    assert.deepEqual(next.projects.slice(3), stopped.projects.slice(3));
    assert.equal(view(stopped, owner).cashMinor, view(next, owner).cashMinor);
    const paid = tick(next, 1);
    assert.ok(paid.projects.slice(0, 3).every(p => p.progress > 0 && p.spent > 0));
    assert.equal(paid.payments.filter(p => p.owner === owner).length, 3);
    assert.equal(paid.projects[3].spent, 0);
  }
  assert.ok(stopped.projects.slice(0, 3).every(p => p.status === "stalled"));
});

test("tiny part-payments keep their progress across midnight and reloads", () => {
  const plan = fund({ ...base, projects: [project("metro", 1e9)] }, 10000000);
  const all = tick(plan, 30);
  let split = plan;
  for (let i = 0; i < 30; i++) split = reload({ ...split, projects: tick(split, 1, i).projects });
  assert.ok(split.projects[0].progress > 0 && split.projects[0].paidShare > 0);
  assert.equal(split.projects[0].progress, all.projects[0].progress);
  assert.equal(split.projects[0].spent, all.projects[0].spent);
  assert.equal(split.projects[0].status, "active");
});
