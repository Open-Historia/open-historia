/*! Open Historia — continuous Modern Day economies. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { normalizeCountryStatSheet } from "./countryStats.js";
import { normalizeWorldState, advanceProjectsInWorld } from "./gameState.js";
import { openingEconomySheet, rankingEconomy, seedOpeningEconomy } from "./modernDayEconomy.js";

const read = asset => JSON.parse(readFileSync(new URL("../../server/seed/default/" + asset + ".json", import.meta.url), "utf8"));
const game = read("game");
const context = { game, scenarioId: "default", fromDate: game.gameDate, toDate: "2016-01-02", round: 1 };
const tick = (world, options) => advanceDailyEconomy({ ...context, world, baseWorld: world, ...options });
const source = read("world");
const seeded = normalizeWorldState(seedOpeningEconomy(source, source, null, game, "default"));

test("a clock day advances all markets once, persists the cursor and keeps the offline preview", () => {
  const { world } = advanceProjectsInWorld({ ...context, baseWorld: seeded, world: seeded, host: game.country });
  const before = structuredClone(world);
  const next = tick(world);
  assert.deepEqual(world, before);
  assert.deepEqual(tick(world), next);
  assert.equal(tick(next), next);
  const saved = normalizeWorldState(JSON.parse(JSON.stringify(next)));
  const ranking = rankingEconomy(saved, context);
  assert.equal(ranking.simulated.size, 202);
  assert.equal(ranking.opening.size, 0);
  assert.equal(ranking.estimated.size, 12);
  for (const [key, sheet] of Object.entries(saved.countryStats)) {
    assert.equal(sheet.continuity.lastProgressedDate, context.toDate, key);
    assert.notEqual(sheet.economy.gdp, seeded.countryStats[key].economy.gdp, key);
    assert.equal(sheet.economy.gdpPerCapita, Math.round(sheet.economy.gdp / sheet.population.total * 100) / 100, key);
    assert.equal(openingEconomySheet(saved, key, context).simulated, true, key);
  }
  assert.ok(saved.countryStats.India.population.total > seeded.countryStats.India.population.total);
  assert.equal(seeded.countryStats.Taiwan.economy.inflation, 0.6);
  assert.ok(saved.countryStats.Taiwan.economy.inflation > seeded.countryStats.Taiwan.economy.inflation);
  assert.equal(saved.countryStatsHistory, undefined);
});

const country = () => ({ economy: { gdp: 1000000000, gdpGrowth: 2, inflation: 2, unemployment: 5 }, population: { total: 1000000 } });
const fixture = {
  builtInMap: seeded.builtInMap,
  countryStats: { A: country(), B: country(), C: country(), D: country() },
  regionOwnershipOverrides: { first: "A", second: "A", third: "B" },
};
test("fighting, weariness, lost regions, blockades and trade transmit different shocks, peace lets output recover", () => {
  const war = { ...fixture, wars: [{ status: "active", sideA: ["A"], sideB: ["B"] }],
    agreements: [{ type: "trade_economic", status: "active", parties: ["A", "C"] }] };
  const damage = { ...war, warWeariness: [{ country: "A", value: 80 }],
    regionOwnershipOverrides: { ...fixture.regionOwnershipOverrides, second: "B" },
    regionSovereigntyOverrides: { second: "A" }, blockades: [{ country: "A", pressure: 1 }] };
  const { A, B, C, D } = tick(damage).countryStats;
  assert.ok(A.economy.gdp < B.economy.gdp);
  assert.ok(A.economy.inflation > B.economy.inflation);
  assert.ok(A.economy.unemployment > B.economy.unemployment);
  assert.ok(C.economy.gdp < D.economy.gdp);
  assert.ok(D.economy.gdp < tick(fixture).countryStats.D.economy.gdp);
  const unblocked = tick({ ...damage, blockades: [] }).countryStats.A;
  assert.equal(A.economy.gdp, unblocked.economy.gdp);
  assert.ok(A.economy.inflation > unblocked.economy.inflation);
  const peace = tick({ ...fixture, countryStats: { A }, wars: [{ ...war.wars[0], status: "ended" }] },
    { fromDate: context.toDate, toDate: "2016-01-03", game: { ...game, gameDate: context.toDate } });
  assert.ok(peace.countryStats.A.economy.gdpGrowth > A.economy.gdpGrowth);
  assert.ok(peace.countryStats.A.economy.inflation < A.economy.inflation);
});

test("project output is preserved, its positive effect reaches trading partners and no event is reapplied", () => {
  const funded = structuredClone(fixture);
  funded.countryStats.A.economy.gdp *= 1.2;
  const result = tick(funded, { baseWorld: fixture });
  assert.equal(result.countryStats.A.economy.gdp, tick(funded).countryStats.A.economy.gdp);
  assert.ok(result.countryStats.D.economy.gdpGrowth > 2);
});

test("custom scenarios, time skips, frozen sheets and dissolved countries keep their current state", () => {
  for (const opt of [{ scenarioId: "copy" }, { custom: true }, { toDate: "2016-02-01" },
    { fromDate: "2017-01-01" }, { game: { ...game, startDate: "2017-01-01" } }]) assert.equal(tick(fixture, opt), fixture);
  const protectedWorld = { ...fixture, polityOverrides: { D: { status: "dissolved" } }, countryStats: {
    A: { ...country(), continuity: { progressionBlocked: true } }, B: { ...country(), territorialComponents: [] },
    C: { ...country(), customStats: { oil: 7 } }, D: country(),
  } };
  assert.equal(tick(protectedWorld), protectedWorld);
});

test("a running legacy scenario can start unassessed markets without resetting its existing readings or boundaries", () => {
  const before = { ...source, countryStats: {
    Portugal: { ...country(), stability: 80 },
    Spain: { economy: { inflation: 0 }, population: { total: 3000000 } },
    Germany: normalizeCountryStatSheet({ territorialComponents: [
      { geography: "Core", group: "core", population: 100000, gdpPerCapita: 15000 },
    ], economy: { gdpGrowth: 3 } }),
    Italy: { territorialComponents: [], territorialScope: "mapped" },
  } };
  const after = tick(before, { game: { ...game, round: 7, gameDate: "2016-01-31" },
    fromDate: "2016-01-31", toDate: "2016-02-01", round: 8 });
  assert.ok(after.countryStats.France.economy.gdp > 1e12);
  assert.ok(after.countryStats.Portugal.economy.gdp < 1.01e9);
  assert.equal(after.countryStats.Portugal.stability, 80);
  assert.ok(after.countryStats.Spain.economy.inflation < 0.01);
  assert.ok(after.countryStats.Spain.population.total < 3010000);
  assert.equal(after.countryStats.Italy, before.countryStats.Italy);
  assert.equal(after.countryStats.Germany.territorialComponents[0].geography, "Core");
  assert.deepEqual(Object.keys(after.countryStatsHistory), [game.country]);
  assert.equal(after.countryStatsHistory[game.country][0].date, "2016-02-01");
  assert.equal(after.countryStatsHistory[game.country][0].round, 8);
  assert.equal(after.countryStatsHistory[game.country][0].gdp, after.countryStats[game.country].economy.gdp);
  assert.equal(before.countryStats.France, undefined);
});

test("war suspends the extra bilateral shock of an old trade pact without suspending its other partners", () => {
  const closed = { ...fixture, wars: [{ id: "ab", status: "active", sideA: ["A"], sideB: ["B"] }], warWeariness: [{ country: "A", value: 80 }] };
  const partner = { type: "trade_economic", status: "active", parties: ["A", "B"] };
  const growth = (country, pact, world = closed) => tick({ ...world, agreements: pact ? [pact] : [] }).countryStats[country].economy.gdpGrowth;
  assert.equal(growth("B", partner), growth("B"));
  assert.equal(growth("A", partner), growth("A"));
  const joint = { ...partner, parties: ["A", "B", "C"] };
  assert.ok(growth("C", joint) < growth("C"));
  assert.equal(growth("C", { ...joint, secret: true }), growth("C"));
  const peace = { ...closed, wars: [{ ...closed.wars[0], status: "ended" }] };
  assert.ok(growth("B", partner, peace) < growth("B", null, peace));
});
