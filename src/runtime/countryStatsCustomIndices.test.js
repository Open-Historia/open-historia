import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCountryStatHistorySample,
  finalizeCountryStatSheet,
  isCompleteCustomCountryStatSheet,
  mergeCountryStatPatch,
  normalizeCountryStatHistorySample,
  normalizeCountryStatIndices,
} from "./countryStats.js";

test("legacy strategic-index normalization remains open to scenario-defined keys", () => {
  assert.deepEqual(
    normalizeCountryStatIndices(
      { timber: 73.6, goldAccess: 32, "bad key": 50, tooHigh: 120 },
      { allowedKeys: ["timber", "goldAccess", "tooHigh"] },
    ),
    { timber: 74, goldAccess: 32, tooHigh: 100 },
  );
});

test("full custom Stats values survive normalize/merge/finalize", () => {
  const merged = mergeCountryStatPatch(null, {
    customStats: { timber: 72, silver: 4210.5, grainYield: 18600 },
  });
  const finalized = finalizeCountryStatSheet(merged);

  assert.deepEqual(finalized.customStats, { timber: 72, silver: 4210.5, grainYield: 18600 });
  assert.equal(isCompleteCustomCountryStatSheet(finalized, ["timber", "silver", "grainYield"]), true);
  assert.equal(isCompleteCustomCountryStatSheet(finalized, ["timber", "silver", "grainYield", "ships"]), false);
});

test("partial custom patches update named values without erasing the rest", () => {
  const base = finalizeCountryStatSheet({ customStats: { timber: 72, silver: 4210.5, ships: 18 } });
  const merged = mergeCountryStatPatch(base, { customStats: { timber: 81, ships: 20 } });
  assert.deepEqual(merged.customStats, { timber: 81, silver: 4210.5, ships: 20 });
});

test("custom Stats travel through campaign history samples", () => {
  const sample = buildCountryStatHistorySample(
    { customStats: { timber: 72, silver: 4210.5 } },
    { date: "1000-06-01", round: 3 },
  );
  assert.deepEqual(sample.customStats, { timber: 72, silver: 4210.5 });
  assert.deepEqual(normalizeCountryStatHistorySample(sample).customStats, { timber: 72, silver: 4210.5 });
});


test("optional annual demographic growth is archived in compact history without inventing rates in older saves", () => {
  const current = buildCountryStatHistorySample({
    population: { total: 1_000_000, annualGrowthRate: -0.75 },
    economy: { gdp: 11_000_000_000, gdpGrowth: 2.5 },
  }, { date: "2026-04-01", round: 4 });
  assert.equal(current.population, 1_000_000);
  assert.equal(current.annualPopulationGrowth, -0.75);
  assert.equal(current.gdpGrowth, 2.5);
  const serialized = JSON.parse(JSON.stringify(current));
  assert.equal(normalizeCountryStatHistorySample(serialized).annualPopulationGrowth, -0.75);

  const zero = normalizeCountryStatHistorySample({
    date: "2026-04-01", population: 1_000_000, annualPopulationGrowth: 0,
  });
  assert.equal(zero.annualPopulationGrowth, 0, "known zero is not the same as an absent annual trend");
  const older = normalizeCountryStatHistorySample({ date: "2025-01-01", round: 1, population: 950_000 });
  assert.equal(Object.hasOwn(older, "annualPopulationGrowth"), false,
    "loading an old time series cannot synthesize a population growth observation");
  const impossible = normalizeCountryStatHistorySample({
    date: "2025-01-01", round: 1, population: 950_000, annualPopulationGrowth: 60,
  });
  assert.equal(Object.hasOwn(impossible, "annualPopulationGrowth"), false,
    "history must refuse annual growth outside the native demographic range");
});
