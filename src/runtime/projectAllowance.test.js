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
