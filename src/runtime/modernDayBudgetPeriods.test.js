/*! Open Historia — changes inside a fiscal period. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { patchRevenueBalance } from "../Game/GameUI/countryEditorStats.js";
import { policyFor, previewPolicy } from "./budgetPolicy.js";
import { advanceModernDayFinance, budgetBalanceFromRevenue, modernDayFinanceView } from "./modernDayFinance.js";

const owner = "Portugal", start = "2016-01-01", finish = "2016-01-31";
const fixture = () => ({
  builtInMap: "modern-day-world-2026-10-v1",
  countryStats: {
    Portugal: { economy: { gdp: 360e9, publicDebt: 0, budgetBalance: 2, inflation: 1, gdpGrowth: 2, unemployment: 5 }, stability: 80 },
  },
});
const war = (custom = {}) => ({
  id: "first", sideA: [owner], sideB: ["Spain"], status: "active", startedDate: start, ...custom,
});
const skip = (world, wars, fromDate = start, toDate = finish) => advanceModernDayFinance({
  world: { ...world, wars }, before: world, fromDate, toDate,
});
const cash = world => BigInt(modernDayFinanceView(world, owner).cashMinor);

test("a dated declaration or peace in a skip charges only the days of war", () => {
  const opening = fixture();
  const peaceful = cash(skip(opening, []));
  const allMonth = peaceful - cash(skip(opening, [war()]));
  assert.ok(allMonth > 0n);
  const lastDay = skip(opening, [war({ startedDate: "2016-01-30" })]);
  assert.equal(30n * (peaceful - cash(lastDay)), allMonth);
  const before = { ...opening, wars: [war()] };
  for (const [status, date] of [["ended", "endedDate"], ["ceasefire", "lastUpdatedDate"]]) {
    const untilMidmonth = skip(before, [war({ status, [date]: "2016-01-16" })]);
    assert.equal(2n * (peaceful - cash(untilMidmonth)), allMonth);
    assert.equal(peaceful, cash(skip(before, [war({ status, [date]: start })])));
  }
});

test("overlapping wars pay one surcharge and a late ally pays only from entry", () => {
  const opening = fixture();
  const ended = war({ status: "ended", startedDate: "2016-01-06", endedDate: "2016-01-21" });
  const fighting = war({ id: "second", startedDate: "2016-01-12" });
  const expected = cash(skip(opening, [war({ startedDate: "2016-01-06" })]));
  assert.equal(cash(skip(opening, [fighting, ended])), expected);
  const partner = war({ sideA: ["France"] });
  const both = war({ sideA: ["France", owner], lastUpdatedDate: "2016-01-06" });
  assert.equal(cash(skip({ ...opening, wars: [partner] }, [both])), expected);
  const left = war({ sideA: ["France"], lastUpdatedDate: "2016-01-06" });
  const together = war({ sideA: ["France", owner] });
  const untilExit = skip({ ...opening, wars: [together] }, [left]);
  assert.equal(cash(untilExit), cash(skip(opening, [war({ status: "ended", endedDate: "2016-01-06" })])));
});

test("war costs agree across a quarter, a partial prior posting and a reload", () => {
  const opening = fixture();
  const active = war({ startedDate: "2016-03-26" });
  const ended = { ...active, status: "ended", endedDate: "2016-04-06" };
  const last = "2016-05-01";
  const single = skip(opening, [ended], start, last);
  const previous = skip(opening, [active], start, "2016-04-02");
  const second = skip(JSON.parse(JSON.stringify(previous)), [ended], start, last);
  assert.equal(cash(single), cash(second));
  assert.equal(single.modernDayFinance.byPolity.Portugal.carry, second.modernDayFinance.byPolity.Portugal.carry);
  assert.equal(skip(second, [ended], start, last).modernDayFinance, second.modernDayFinance);
});

test("revenue balance edits use the active spending and tax rates without compounding previous edits", () => {
  const base = fixture();
  Object.assign(base.countryStats.Portugal.economy, { gdp: 280e9, publicDebt: 131.18, budgetBalance: -1.943 });
  const world = previewPolicy(base, owner, { ...policyFor(base, owner), health: 180, business: 145, works: 40, defence: 160 });
  world.wars = [war()];
  for (const target of [4, -10, 0, 87, 4]) {
    const patch = { economy: { budgetBalance: target } };
    patchRevenueBalance(world, owner, start, patch);
    Object.assign(world.countryStats.Portugal.economy, patch.economy);
    const shown = modernDayFinanceView(world, owner, start);
    assert.ok(Math.abs(shown.balancePercent - target) < .0001);
    assert.equal(budgetBalanceFromRevenue(shown, shown.balancePercent), shown.budgetBalance);
  }
});

test("the balance editor cannot spend less than zero or silently exceed its native bounds", () => {
  const opening = fixture();
  const free = modernDayFinanceView(opening, owner, start);
  assert.throws(() => budgetBalanceFromRevenue(free, 101), /Invalid budget balance/);
  assert.ok(Number.isFinite(budgetBalanceFromRevenue(free, 100)));
  opening.wars = [war()];
  const mobilised = modernDayFinanceView(opening, owner, start);
  for (const target of [100, 99.99999]) {
    assert.throws(() => budgetBalanceFromRevenue(mobilised, target), /Invalid budget balance/);
  }
});
