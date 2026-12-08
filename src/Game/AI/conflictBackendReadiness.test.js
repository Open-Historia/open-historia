import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readConflictBackends, conflictBackendsRequest } from "./conflictBackends.js";

const canonical = { Borduria: 80_000_000 };
const calibration = {
  canonicalPopulationByName: canonical,
  comparableBackends: [{ population: 70_000_000, gdp: 200_000_000_000 }, { population: 40_000_000, gdp: 120_000_000_000 }],
};

test("P1E: an established national headcount cannot be silently rebased by a first GDP assessment", () => {
  const rejected = [];
  const read = readConflictBackends({
    countries: [{ country: "Borduria", population: 1_000_000, gdp: 220_000_000_000, publicDebt: 40 }],
  }, ["Borduria"], {
    calibration,
    onReject: (failure) => rejected.push(failure),
  });
  assert.deepEqual(read, []);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason, /canonical population/i);
});

test("P1E: unchanged canonical population permits GDP-first enrichment, with unit checks applied", () => {
  const read = readConflictBackends({
    countries: [{ country: "Borduria", population: 80_000_000, gdp: 220_000_000_000, budgetBalance: -3 }],
  }, ["Borduria"], { calibration });
  assert.equal(read.length, 1);
  assert.equal(read[0].backend.gdp, 220_000_000_000);
  const rejected = [];
  const tiny = readConflictBackends({
    countries: [{ country: "Borduria", population: 80_000_000, gdp: 2, budgetBalance: -3 }],
  }, ["Borduria"], { calibration, onReject: (failure) => rejected.push(failure) });
  assert.deepEqual(tiny, []);
  assert.match(rejected[0].reason, /implausibly small/);
});

test("P1E: request tells provider to preserve canonical population on GDP-only readiness requests", () => {
  const prompt = conflictBackendsRequest({
    date: "1912-08-01",
    countries: [{ name: "Borduria", canonicalPopulation: 80_000_000 }],
  });
  assert.match(prompt.userMessage, /canonical country population is 80000000/i);
  assert.match(prompt.systemPrompt, /keep its canonical population unchanged/i);
});

test("P1E: background callback gates against stale campaign and rechecks both readiness and source sheet before writing", () => {
  const body = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  const start = body.indexOf("export const ensureConflictBackends =");
  const scope = body.slice(start, body.indexOf("export const ensureMilitaryFigures =", start));
  assert.match(scope, /hasConflictStatsBackend\(sheetOf\(world, name\), fundingMode\)/);
  assert.match(scope, /hasConflictStatsBackend\(latest\.countryStats\?\.\[key\], fundingMode\)/);
  assert.match(scope, /canonicalPopulationByName:/);
  assert.match(scope, /missingConflictBackendPatch\(latest\.countryStats\?\.\[key\], backend\)/);
  assert.match(scope, /activeCampaignId\(\) !== campaign/);
  assert.match(scope, /JSON\.stringify\(.*countryStats/);
  assert.match(scope, /projectFundingMode\(world\)/);
});


test("P1E: a requested economy-only country is not simultaneously marked already complete, and source custom values are protected", () => {
  const body = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  const start = body.indexOf("export const ensureConflictBackends =");
  const scope = body.slice(start, body.indexOf("export const ensureMilitaryFigures =", start));
  assert.match(scope, /const wantedCanonical = new Set\(wanted\.map/);
  assert.match(scope, /known: Object\.entries\(world\.countryStats \|\| \{\}\)[\s\S]*?filter\(\(\[name\]\) => !wantedCanonical\.has\(name\.toLowerCase\(\)\)\)/);
  assert.match(scope, /const authoredValues = definition\.custom && canonicalPopulation >= 1/);
  assert.match(scope, /const values = definition\.custom && !hasCanonicalPopulation && customStats/);
  assert.match(scope, /normalizeString\(liveGame\?\.gameDate \|\| liveGame\?\.startDate\) !== currentDate/);
});
