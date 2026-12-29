/*! Open Historia — Modern Day's starting economy tests, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openingEconomySheet, isOpeningReading, isEstimatedIndicator, previewEconomy, rankingEconomy, seedOpeningEconomy } from "./modernDayEconomy.js";
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { isCompleteCountryStatSheet, normalizeCountryStatSheet } from "./countryStats.js";
import { defaultCustomStatSheetDefinition } from "./statIndexDefinitions.js";
import { buildRanking, rankingMetricsFor } from "../Game/GameUI/countryRanking.js";
import { buildHistoricalTrackingCandidateRows } from "../Game/GameUI/statsHistoricalTracking.js";

const read = asset => JSON.parse(readFileSync(new URL("../../server/seed/default/" + asset + ".json", import.meta.url), "utf8"));
const game = read("game");
const context = { game, scenarioId: "default" };
const seed = (source, options = {}) => seedOpeningEconomy(source, source, options.definition ?? null,
  options.game ?? game, options.scenarioId ?? "default");

test("Modern Day supplies offline economic readings for every playable polity without inventing full sheets", () => {
  const source = read("world");
  const world = seed(source);
  assert.equal(source.countryStats, undefined);
  assert.equal(world.startingStatBaselines, undefined);
  assert.equal(Object.keys(world.countryStats).length, 202);
  for (const [key, sheet] of Object.entries(world.countryStats)) {
    assert.equal(isCompleteCountryStatSheet(sheet), false);
    assert.ok(sheet.economy.gdp > 0 && sheet.population.total > 0, key);
    assert.equal(sheet.population.total, openingFigures[key].native.totalPopulation, key);
    assert.equal(sheet.economy.gdpPerCapita, Math.round(sheet.economy.gdp / sheet.population.total * 100) / 100, key);
    assert.deepEqual(normalizeCountryStatSheet(sheet).economy, sheet.economy);
    assert.equal(openingEconomySheet(world, key, context).sheet, sheet);
  }
  assert.equal(world.countryStats["United States"].economy.gdp, 25483988229827);
  assert.equal(world.countryStats.Russia.economy.gdpGrowth, 0.194);
  assert.equal(world.countryStats.Afghanistan.economy.inflation, 4.384);
  const projected = rankingEconomy(world, context);
  assert.equal(projected.world, world);
  assert.equal(projected.opening.size, 202);
  assert.equal(projected.estimated.size, 12);
  assert.equal(projected.estimated.has("South Sudan"), true);
  assert.equal(projected.estimatedPopulation.size, 9);
  assert.equal(projected.estimatedPopulation.has("North Korea"), false);
  assert.equal(world.countryStats["United States"].population.total, 324353340);
  assert.equal(world.countryStats["United States"].population.annualGrowthRate, 0.7856);
  assert.equal(world.countryStats["United States"].economy.publicDebt, 107.405);
  assert.equal(world.countryStats["United States"].economy.budgetBalance, -4.356);
  assert.equal(projected.estimated.has("Taiwan"), true);
  assert.equal(projected.estimated.has("Portugal"), false);
  assert.equal(seed(world), world);
});

test("all ranked countries and sparse rate coverage are available without assessments", () => {
  const world = seed(read("world"));
  const countries = buildHistoricalTrackingCandidateRows({ world, playerCountry: "Portugal" }).rows;
  assert.equal(countries.length, 202);
  const metrics = rankingMetricsFor({ world });
  const readings = {
    gdp: [202, 46], gdpPerCapita: [202, 40], gdpGrowth: [189, 134], inflation: [182, 126],
    unemployment: [179, 41], publicDebt: [202, 7], budgetBalance: [202, 80], stability: [202, 24], reputation: [202, 1],
  };
  for (const [key, [count, portugalRank]] of Object.entries(readings)) {
    const metric = metrics.find(m => m.key === key);
    const { rows, total } = buildRanking({ world, countries, metric });
    assert.equal(total, 202);
    assert.equal(rows.length, count, key);
    assert.equal(rows.find(row => row.key === "Portugal")?.rank, portugalRank, key);
  }
  assert.equal(world.countryStats.Portugal.economy.publicDebt, 131.18);
  assert.equal(world.countryStats.Portugal.economy.budgetBalance, -1.943);
  assert.equal(world.countryStats.Portugal.stability, 82);
  assert.equal(world.countryStats.Portugal.indices.internationalReputation, 50);
});

test("other scenarios, changed dates, edited maps and custom sheets stay in control of their own data", () => {
  const world = read("world");
  for (const options of [{ scenarioId: "blank" }, { scenarioId: "copy" }, { definition: defaultCustomStatSheetDefinition() },
    { game: { ...game, startDate: "2016-01-02" } }, { game: { ...game, gameDate: "2016-01-02" } }]) {
    assert.equal(seed(world, options), world);
  }
  for (const modified of [
    { ...world, builtInMap: "other" },
    { ...world, regionOwnershipOverrides: { ...world.regionOwnershipOverrides, "MNG.18_1": "Russia" } },
    { ...world, polityOverrides: { ...world.polityOverrides, Portugal: { ...world.polityOverrides.Portugal, population: 200 } } },
  ]) {
    assert.equal(seed(modified), modified);
    assert.equal(rankingEconomy(modified, context).world, modified);
  }
  for (const options of [{ custom: true }, { scenarioId: "copy" }, { game: { ...game, startDate: "1945-01-01" } }]) {
    assert.equal(rankingEconomy(world, { ...context, ...options }).world, world);
  }
  const authored = { ...world, startingStatBaselines: { Portugal: { native: { gdp: 5, totalPopulation: 2 } } } };
  assert.deepEqual(seed(authored).countryStats, { Portugal: { population: { total: 2 }, economy: { gdp: 5, gdpPerCapita: 2.5 } } });
});

test("legacy ranking is a read-only projection and leaves campaign sheets and territorial totals alone", () => {
  const source = read("world");
  source.countryStats = {
    Portugal: { economy: { gdp: 54000, gdpPerCapita: 54 } },
    Taiwan: { territorialComponents: [{ id: "local" }] },
    Spain: { stability: 0, economy: { inflation: 0 } },
  };
  const before = structuredClone(source);
  const { world, estimated, opening } = rankingEconomy(source, { ...context, game: { ...game, gameDate: "2016-03-03" } });
  assert.equal(world.countryStats.Portugal, source.countryStats.Portugal);
  assert.equal(world.countryStats.Taiwan, source.countryStats.Taiwan);
  assert.equal(estimated.has("Taiwan"), false);
  assert.equal(opening.has("Portugal"), false);
  assert.equal(world.countryStats.Spain.stability, 0);
  assert.equal(world.countryStats.Spain.economy.inflation, 0);
  assert.equal(isOpeningReading("Spain", "inflation", 0), false);
  assert.equal(isOpeningReading("Spain", "gdp", world.countryStats.Spain.economy.gdp), true);
  assert.equal(isOpeningReading("Spain", "publicDebt", null), false);
  assert.ok(world.countryStats.Spain.economy.gdp > 0);
  assert.deepEqual(source, before);
  assert.equal(openingEconomySheet(source, "Spain", context), null);
  const changed = seed(read("world"));
  changed.countryStats.Taiwan.economy.gdp++;
  assert.equal(rankingEconomy(changed, context).estimated.has("Taiwan"), false);
  assert.equal(openingEconomySheet(changed, "Taiwan", context), null);
});

test("later Modern Day turns can use opening rankings after borders move without reseeding the game", () => {
  const world = read("world");
  world.regionOwnershipOverrides["MNG.18_1"] = "Russia";
  world.countryStats = { Russia: { economy: { gdp: 411, gdpPerCapita: 3 } } };
  const before = structuredClone(world);
  const later = { ...context, game: { ...game, round: 12, gameDate: "2016-04-01" } };
  const result = rankingEconomy(world, later);
  assert.equal(result.opening.size, 201);
  assert.equal(result.world.countryStats.Russia, world.countryStats.Russia);
  assert.ok(result.world.countryStats.Mongolia.economy.gdp > 0);
  assert.equal(openingEconomySheet(world, "Mongolia", later), null);
  assert.deepEqual(world, before);
  assert.equal(seed(world, later), world);
});

test("a changed border alone cannot enable legacy projection on a modified or unstarted scenario", () => {
  const world = read("world");
  world.regionOwnershipOverrides["MNG.18_1"] = "Russia";
  const advanced = { ...game, round: 12, gameDate: "2016-04-01" };
  for (const current of [{ ...advanced, round: 0 }, { ...advanced, gameDate: game.startDate },
    { ...advanced, gameDate: "2015-12-30" }, { ...advanced, gameDate: "unavailable" }]) {
    assert.equal(rankingEconomy(world, { ...context, game: current }).world, world);
  }
  for (const options of [{ scenarioId: "copy" }, { custom: true }]) {
    assert.equal(rankingEconomy(world, { ...context, game: advanced, ...options }).world, world);
  }
  delete world.regionOwnershipOverrides["MNG.18_1"];
  assert.equal(rankingEconomy(world, { ...context, game: advanced }).world, world);
});

test("national indicators open in every country and distinguish public readings from estimates", () => {
  const world = seed(read("world"));
  const estimates = { publicDebt: 0, budgetBalance: 0, stability: 0 };
  for (const key of Object.keys(world.polityOverrides)) {
    const { sheet } = previewEconomy(world, key, context);
    assert.equal(sheet.indices.internationalReputation, 50);
    const normalized = normalizeCountryStatSheet(sheet);
    assert.equal(normalized.indices.internationalReputation, 50);
    for (const metric of Object.keys(estimates)) {
      const value = metric === "stability" ? normalized.stability : normalized.economy[metric];
      assert.ok(Number.isFinite(value), key + " " + metric);
      assert.ok(isOpeningReading(key, metric, value));
      if (isEstimatedIndicator(key, metric, value)) estimates[metric]++;
    }
  }
  assert.deepEqual(estimates, { publicDebt: 15, budgetBalance: 13, stability: 8 });
  assert.equal(world.countryStats.Taiwan.stability, 83);
  assert.equal(isEstimatedIndicator("Taiwan", "stability", 83), false);
  assert.equal(isEstimatedIndicator("Taiwan", "publicDebt", world.countryStats.Taiwan.economy.publicDebt), true);
  assert.equal(isEstimatedIndicator("Taiwan", "publicDebt", 0), false);
});

test("old running sheets fill explicit nulls without overwriting zeroes, campaign changes or the diplomatic ledger", () => {
  const world = seed(read("world"));
  const later = { ...context, game: { ...game, round: 7, gameDate: "2016-04-04" } };
  world.internationalReputation = { Spain: 33 };
  for (const sheet of Object.values(world.countryStats)) {
    sheet.continuity = { lastProgressedDate: later.game.gameDate };
    sheet.economy.publicDebt = null;
    sheet.economy.budgetBalance = null;
    sheet.indices.internationalReputation = null;
    sheet.stability = null;
  }
  const portugal = world.countryStats.Portugal;
  portugal.stability = 0;
  portugal.indices.internationalReputation = 0;
  Object.assign(portugal.economy, { gdp: 1000000000, publicDebt: 0, budgetBalance: 0 });
  const before = structuredClone(world);
  const projection = rankingEconomy(world, later).world;
  assert.equal(projection.countryStats.Portugal, portugal);
  const spain = previewEconomy(world, "Spain", later).sheet;
  assert.equal(spain.indices.internationalReputation, 33);
  assert.ok(Number.isFinite(spain.economy.publicDebt));
  assert.ok(Number.isFinite(spain.economy.budgetBalance));
  assert.ok(Number.isFinite(spain.stability));
  assert.deepEqual(projection.countryStats.Spain, spain);
  const countries = buildHistoricalTrackingCandidateRows({ world, playerCountry: "Spain" }).rows;
  for (const metric of rankingMetricsFor({ world: projection }).filter(m =>
    ["publicDebt", "budgetBalance", "stability", "reputation"].includes(m.key))) {
    const { rows } = buildRanking({ world: projection, countries, metric });
    assert.equal(rows.length, 202);
    assert.equal(rows.find(row => row.key === "Portugal").value, 0);
  }
  assert.deepEqual(world, before);
});
