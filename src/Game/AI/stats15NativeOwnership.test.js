import test from "node:test";
import assert from "node:assert/strict";

import {
  flattenStatSheetRows,
  normalizeCustomStatValues,
  normalizeStatSheetDefinition,
  serializeStatSheet,
  statSheetKeys,
} from "../../runtime/statIndexDefinitions.js";
import {
  assertNoLegacyNativeStatCopies,
  resolveNationalStatReading,
} from "../../runtime/statsMetricBindings.js";
import { isCompleteCustomCountryStatSheet } from "../../runtime/countryStats.js";
import { getGameplayToolForCustomStatSheet } from "./gameplaySchemas.js";
import { statsRefreshRequest } from "./statsRefresh.js";
import { rankingValue, rankingMetricsFor } from "../GameUI/countryRanking.js";
import { historyMetricValue, historyMetricPath } from "../GameUI/statsHistoricalTracking.js";
import { formatCustomStatValue, customGdpSourceCurrency } from "../GameUI/customStatFormatting.js";

const make = (rows) => normalizeStatSheetDefinition({
  version: 2,
  sections: [{ key: "national", label: "National", stats: rows }],
});

test("Stats v1.5: creator-authored mixed bindings persist, but only independent values enter the AI contract", () => {
  const definition = make([
    { key: "publicOutput", label: "National output", kind: "currency", nativeMetric: "gdp" },
    { key: "socialCohesion", label: "Cohesion", kind: "index" },
  ]);
  const saved = serializeStatSheet(definition);
  assert.equal(saved.sections[0].stats[0].nativeMetric, "gdp");
  assert.deepEqual(statSheetKeys(saved), ["socialCohesion"]);
  assert.deepEqual(normalizeCustomStatValues({ publicOutput: 4, socialCohesion: 58 }, saved), { socialCohesion: 58 });

  const tool = getGameplayToolForCustomStatSheet("countryStatSheet", flattenStatSheetRows(saved), { custom: true });
  assert.deepEqual(Object.keys(tool.schema.properties.customStats.properties), ["socialCohesion"]);
  assert.deepEqual(tool.schema.properties.customStats.required, ["socialCohesion"]);
  assert.deepEqual(tool.schema.required, ["customStats", "backend"]);
});

test("Stats v1.5: native-only custom presentations use backend-only AI transport", () => {
  const definition = make([
    { key: "renamedGdp", label: "Output", kind: "currency", nativeMetric: "gdp" },
    { key: "people", label: "People", kind: "number", nativeMetric: "totalPopulation" },
  ]);
  assert.deepEqual(statSheetKeys(definition), []);
  const tool = getGameplayToolForCustomStatSheet("countryStatSheet", flattenStatSheetRows(definition), { custom: true });
  assert.deepEqual(Object.keys(tool.schema.properties), ["backend"]);
  assert.deepEqual(tool.schema.required, ["backend"]);
  assert.equal(isCompleteCustomCountryStatSheet({ population: { total: 2_000_000 }, economy: { gdp: 5e9 } }, []), true);
  assert.equal(isCompleteCustomCountryStatSheet({ economy: { gdp: 5e9 } }, []), false);
});

test("Stats v1.5: bound legacy GDP, including N024 Brazil 1981, must not be silently promoted or hidden", () => {
  const definition = make([
    { key: "gdp", label: "GDP", kind: "currency", nativeMetric: "gdp" },
    { key: "cohesion", label: "Cohesion", kind: "index" },
  ]);
  const country = { economy: { gdp: 150_000 }, population: { total: 120_000_000 }, customStats: { gdp: 580_000_000_000, cohesion: 50 } };
  const original = structuredClone(country);
  assert.equal(resolveNationalStatReading(definition.sections[0].stats[0], country).status, "review-required");
  assert.throws(() => assertNoLegacyNativeStatCopies(definition, country), /review its migration/i);
  assert.deepEqual(country, original, "no mutation or invented unit conversions");
});

test("Stats v1.5: a native-only custom GM schema never invents customStats keys", () => {
  const definition = make([{ key: "output", label: "Output", kind: "currency", nativeMetric: "gdp" }]);
  const tool = getGameplayToolForCustomStatSheet("gameMaster", flattenStatSheetRows(definition), { custom: true });
  assert.match(tool.schema.properties.countryStatPatchesJson.description, /NO independently AI-authored customStats/);
  assert.match(tool.schema.properties.eventsJson.description, /No independently writable customStats/);
});


test("Stats v1.5: country rankings read the native GDP and refuse legacy duplicates", () => {
  const definition = make([
    { key: "outputInDinars", label: "Output", kind: "currency", nativeMetric: "gdp" },
    { key: "cohesion", label: "Cohesion", kind: "index" },
  ]);
  const metric = rankingMetricsFor({ definition, rows: flattenStatSheetRows(definition) })
    .find((candidate) => candidate.key === "custom:outputInDinars");
  const clean = { countryStats: { Poland: { economy: { gdp: 8e11 }, population: { total: 30e6 }, customStats: { cohesion: 70 } } } };
  assert.equal(rankingValue(metric, clean, "Poland"), 8e11);
  const conflicted = structuredClone(clean);
  conflicted.countryStats.Poland.customStats.gdp = 123;
  assert.equal(rankingValue(metric, conflicted, "Poland"), null, "conflicting legacy GDP is not ranked");
});

test("Stats v1.5: historical native bindings use actual stored native samples, never an old custom shadow", () => {
  const metric = { key: "output", kind: "currency", nativeMetric: "gdp" };
  const samples = [
    { date: "2026-01-01", gdp: 100_000, customStats: { cohesion: 48 } },
    { date: "2026-02-01", gdp: 110_000, customStats: { cohesion: 49 } },
  ];
  assert.equal(historyMetricValue(samples[0], metric.key, metric), 100_000);
  assert.equal(historyMetricValue(samples[1], metric.key, metric), 110_000);
  assert.equal(historyMetricPath(samples, metric.key, (_, i) => i || 0, (value) => value, metric).startsWith("M"), true);
  const conflicted = { ...samples[1], customStats: { gdp: 580_000, cohesion: 49 } };
  assert.equal(historyMetricValue(conflicted, metric.key, metric), null);
  assert.equal(historyMetricPath([samples[0], conflicted], metric.key, () => 1, () => 2, metric).includes("L"), false);
});

test("Stats v1.5: a renamed native GDP card still uses the backend USD source instead of a legacy prefix", () => {
  const stat = { key: "nationalIncome", kind: "currency", nativeMetric: "gdp", prefix: "€", decimals: 0 };
  assert.equal(customGdpSourceCurrency(stat), "USD");
  assert.match(formatCustomStatValue(stat, 1000), /^\$/);
});


test("Stats v1.5: the dedicated background refresh does not become standard Stats on native-only custom sheets", () => {
  const prompt = statsRefreshRequest({
    date: "2026-04-01",
    sheet: { description: "Output is READ-ONLY native:gdp", keys: [] },
    countries: [{ name: "France", since: "2026-01-01", values: {}, backend: { population: 40e6, gdp: 1e12 }, evidence: "A canonical accepted factory event." }],
  });
  assert.deepEqual(prompt.asked, ["France"]);
  assert.match(prompt.systemPrompt, /NO independently writable customStats/);
  assert.match(prompt.systemPrompt, /backend/);
  assert.doesNotMatch(prompt.systemPrompt, /"stability":0/);
  assert.doesNotMatch(prompt.systemPrompt, /"customStats":\{/);
});
