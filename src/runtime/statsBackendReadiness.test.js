import test from "node:test";
import assert from "node:assert/strict";
import { mergeCountryStatPatch } from "./countryStats.js";
import {
  hasStatsBackend,
  hasConflictStatsBackend,
  missingConflictBackendPatch,
  statsBackendOf,
  conflictSheetTargets,
} from "./statsBackend.js";

const peopleOnly = () => mergeCountryStatPatch(null, {
  population: { total: 80_000_000 },
  economy: { publicDebt: 35 },
  customStats: { grain: 70, legions: 12 },
  continuity: { assessedDate: "1912-01-01", assessedRound: 1 },
});
const proposed = { population: 81_000_000, gdp: 220_000_000_000, budgetBalance: -3, publicDebt: 60 };

test("P1E: war manpower and monetary economic readiness have independent predicates", () => {
  const current = peopleOnly();
  assert.equal(hasStatsBackend(current), true, "population alone still enables manpower");
  assert.equal(hasConflictStatsBackend(current, "nonmonetary"), true);
  assert.equal(hasConflictStatsBackend(current, "gdp-proxy"), false);
  assert.equal(hasConflictStatsBackend(mergeCountryStatPatch(current, { economy: { gdp: 220_000_000_000 } }), "gdp-proxy"), true);
  assert.equal(hasConflictStatsBackend({ economy: { gdp: 220_000_000_000 } }, "gdp-proxy"), false, "GDP cannot replace unknown manpower");
});

test("P1E: monetary conflicts request an economic baseline only when it is absent", () => {
  const front = { status: "active", sides: [["Aland"], ["Borduria"]] };
  const build = (mode) => ({ battlefields: [front], groups: {}, countryStats: {
    Aland: { population: { total: 5_000_000 }, economy: { gdp: 90_000_000_000 } },
    Borduria: peopleOnly(),
  }, ...(mode ? { projectFundingMode: mode } : {}) });
  assert.deepEqual(conflictSheetTargets(build("gdp-proxy"), ["Aland"]), ["Borduria"]);
  assert.deepEqual(conflictSheetTargets(build("nonmonetary"), ["Aland"]), []);
  assert.deepEqual(conflictSheetTargets(build(), ["Aland"]), ["Borduria"], "unset mode defaults to the GDP-proxy monetary contract");
});

test("P1E: enrichment of a partial backend is strictly missing-fields-only, including budget zero", () => {
  const current = peopleOnly();
  const before = structuredClone(current);
  const patch = missingConflictBackendPatch(current, proposed);
  assert.deepEqual(patch, { economy: { gdp: 220_000_000_000, budgetBalance: -3 } });
  const after = mergeCountryStatPatch(current, patch);
  assert.equal(statsBackendOf(after).population, 80_000_000, "AI may not rebase the established headcount");
  assert.equal(statsBackendOf(after).gdp, 220_000_000_000);
  assert.equal(statsBackendOf(after).publicDebt, 35, "existing debt is canonical");
  assert.deepEqual(after.customStats, { grain: 70, legions: 12 });
  assert.deepEqual(current, before, "the old sheet must not be mutated");
  const withZero = mergeCountryStatPatch(current, { economy: { budgetBalance: 0 } });
  assert.deepEqual(missingConflictBackendPatch(withZero, proposed), { economy: { gdp: 220_000_000_000 } },
    "explicit zero is an authored figure, not a missing value");
});

test("P1E: unassessed backend retains the historical full-backend patch contract", () => {
  assert.deepEqual(missingConflictBackendPatch(null, proposed), {
    population: { total: 81_000_000 },
    economy: { gdp: 220_000_000_000, budgetBalance: -3, publicDebt: 60 },
  });
  assert.deepEqual(missingConflictBackendPatch(mergeCountryStatPatch(peopleOnly(), {
    economy: { gdp: 300_000_000_000, budgetBalance: 2 },
  }), proposed), {}, "already established backend has nothing missing when all four figures exist");
});
