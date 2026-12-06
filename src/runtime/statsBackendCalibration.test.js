import test from "node:test";
import assert from "node:assert/strict";
import {
  initialHiddenBackendUpdateError,
  initialStatsBackendCalibrationError,
  STATS_BACKEND_ACCOUNTING_UNIT,
} from "./statsBackendCalibration.js";
import { readStatsBackend, statsBackendOf } from "./statsBackend.js";
import { STATS_BACKEND_SCHEMA } from "../Game/AI/gameplaySchemas.js";
import { readConflictBackends } from "../Game/AI/conflictBackends.js";
import { buildWarFiguresBlock, readWarFigures } from "../Game/AI/warFiguresPrompt.js";
import { populationFigureOf } from "./populationFigure.js";
import { readFileSync } from "node:fs";

const france = { population: 40_000_000, gdp: 1_000_000_000_000 };
const germany = { population: 60_000_000, gdp: 1_500_000_000_000 };

test("P1C: backend native accounting units match the standard country Stats GDP", () => {
  assert.equal(STATS_BACKEND_ACCOUNTING_UNIT, "constant-2026-USD");
  assert.match(STATS_BACKEND_SCHEMA.properties.gdp.description, /2026-USD/);
  assert.doesNotMatch(STATS_BACKEND_SCHEMA.properties.gdp.description, /any unit/);
});

test("P1C: weak provider's GDP of four for eighty million people is rejected without mutating it", () => {
  const payload = { population: 80_000_000, gdp: 4, budgetBalance: -3, publicDebt: 50 };
  const before = structuredClone(payload);
  assert.match(initialStatsBackendCalibrationError(payload), /implausibly small/);
  assert.deepEqual(payload, before);
  // Legacy read contracts remain unchanged; this ONLY guards newly accepted AI baselines.
  assert.equal(readStatsBackend(payload).gdp, 4);
});

test("P1C: a legitimately tiny, fictional/nonmonetary polity is NOT subjected to an invented national GDP floor", () => {
  assert.equal(initialStatsBackendCalibrationError({ population: 20, gdp: 4 }), "");
  assert.equal(initialStatsBackendCalibrationError({ population: 200, gdp: 0.01 }), "");
  assert.equal(initialStatsBackendCalibrationError({ population: 10_000, gdp: 50 }), "");
});

test("P1C: canonical scenario author population wins at the exact scenario start", () => {
  assert.match(initialStatsBackendCalibrationError({ population: 20, gdp: 1e9 },
    { authoritativePopulation: 80_000_000 }), /scenario-authored population/);
  assert.equal(initialStatsBackendCalibrationError({ population: 79_000_000, gdp: 1e11 },
    { authoritativePopulation: 80_000_000 }), "");
  assert.equal(initialStatsBackendCalibrationError({ population: 50, gdp: 100 },
    { authoritativePopulation: null }), "");
});

test("P1C: explicit canonical source anchors do not invent arbitrary country GDP if valid", () => {
  assert.equal(initialStatsBackendCalibrationError({ population: 80_000_000, gdp: 580_000_000_000 },
    { authoritativePopulation: 80_000_000, comparableBackends: [france, germany] }), "");
});

test("P1C: reference countries expose incompatible million/billion GDP shorthand at first reading", () => {
  const answer = { population: 80_000_000, gdp: 150_000 };
  assert.match(initialStatsBackendCalibrationError(answer,
    { comparableBackends: [france, germany] }), /2026 USD|millionfold/);
  assert.equal(initialStatsBackendCalibrationError({ population: 2_000_000, gdp: 200_000_000 },
    { comparableBackends: [france] }), "", "one peer does not establish a reliable economic scale");
});

test("P1C: outlier detection is symmetric but does not substitute arbitrary GDP estimates", () => {
  const extreme = { population: 500_000, gdp: 5e17 };
  assert.match(initialStatsBackendCalibrationError(extreme,
    { comparableBackends: [france, germany] }), /millionfold/);
  assert.equal(initialStatsBackendCalibrationError({ population: 500_000, gdp: 500_000 },
    { comparableBackends: [] }), "", "lack of peers is unknown rather than inventing a new GDP");
});

test("P1C: missing/negative/malformed first-read values fail closed instead of becoming an invented zero", () => {
  assert.match(initialStatsBackendCalibrationError({ population: 0, gdp: 1e9 }), /population/);
  assert.match(initialStatsBackendCalibrationError({ population: 8e6, gdp: null }), /annual GDP/);
  assert.match(initialStatsBackendCalibrationError({ population: 8e6, gdp: 0 }), /annual GDP/);
  assert.match(initialStatsBackendCalibrationError({ population: 8e6, gdp: Infinity }), /annual GDP/);
});

test("P1C: first-reading guard cannot retroactively change accepted canonical country sheets", () => {
  const persisted = { population: { total: 80_000_000 }, economy: { gdp: 4 }, customStats: { grain: 80 } };
  const before = structuredClone(persisted);
  assert.equal(statsBackendOf(persisted).gdp, 4);
  initialStatsBackendCalibrationError({ population: 80_000_000, gdp: 4 });
  assert.deepEqual(persisted, before, "the calibration helper is pure; legacy saved values require author review");
});


test("P1C: grouped scenario population is parsed as an actual author input, not NaN", () => {
  assert.equal(populationFigureOf({ population: "80,000,000" }), 80_000_000);
  assert.equal(populationFigureOf({ population: "20" }), 20);
  assert.equal(populationFigureOf({ population: "80 million" }), 0, "do not guess prose");
});

test("P1C: conflict-side first reading discards implausible GDP without deleting another country's valid estimate", () => {
  const candidates = { countries: [
    { country: "Brazil", population: 80_000_000, gdp: 4, budgetBalance: -2, publicDebt: 40 },
    { country: "Italy", population: 60_000_000, gdp: 900_000_000_000, budgetBalance: -2, publicDebt: 40 },
  ] };
  const rejected = [];
  const list = readConflictBackends(candidates, ["Brazil", "Italy"], {
    calibration: { comparableBackends: [france, germany] },
    onReject: (v) => rejected.push(v),
  });
  assert.deepEqual(list.map((item) => item.name), ["Italy"]);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].country, "Brazil");
  assert.match(rejected[0].reason, /GDP/);
  // Legacy direct readers (used for non-initial contexts) remain unchanged.
  assert.deepEqual(readConflictBackends(candidates, ["Brazil"]).map((item) => item.backend.gdp), [4]);
});

test("P1C: first conflict estimate respects author population at campaign start", () => {
  const values = { countries: [{ country: "Brazil", population: 20, gdp: 50, budgetBalance: 0, publicDebt: 0 }] };
  const rejects = [];
  const read = readConflictBackends(values, ["Brazil"], {
    calibration: { authoritativePopulationByName: { Brazil: 80_000_000 } },
    onReject: (v) => rejects.push(v),
  });
  assert.deepEqual(read, []);
  assert.match(rejects[0].reason, /scenario-authored population/);
});

test("P1C: source wiring uses first-reading canonical evidence, not a destructive after-the-fact multiplier", () => {
  const source = readFileSync(new URL("../Game/AI/gameplay.js", import.meta.url), "utf8");
  const custom = source.slice(source.indexOf("const generateScenarioCustomStatSheet = async"), source.indexOf("// Structured national stat sheet"));
  assert.match(custom, /const assessmentInputs = \{ previous, definition, fundingMode: projectFundingMode\(worldAtStart\)/);
  assert.match(custom, /const baselineRepair = !forceReassess \? planBoundNativeBaselineRepair\(assessmentInputs\) : null;/);
  assert.match(custom, /const assessment = baselineRepair \|\| buildCustomStatsAssessment\(\{ \.\.\.assessmentInputs, decision \}\);/);
  assert.match(custom, /statsCustomAssessment: assessment, statsCustomAssessmentOptions: assessmentOptions/);
  assert.match(source, /readCustomStatsAssessment\(parsed, customAssessment, statSheetDefinition, customAssessmentOptions\)\.error/);
  assert.match(custom, /currentDate === startDate \? \(statsBackendOf\(worldAtStart\?\.countryStats\?\.\[statCode\]\)\?\.population \?\? populationFigureOf/);
  const validator = readFileSync(new URL("../Game/AI/customStatsAssessment.js", import.meta.url), "utf8");
  assert.match(validator, /initialStatsBackendCalibrationError\(\{ population: proposed\.population \?\? prior\.population, gdp: proposed\.gdp \}/);
  const conflicts = source.slice(source.indexOf("export const ensureConflictBackends"), source.indexOf("// The figures of the countries the game needs"));
  assert.match(conflicts, /readConflictBackends\(response\?\.toolInput \?\? extractJsonPayload\(rawText\), asked, \{/);
  assert.match(conflicts, /onReject: \(failure\) => rejectedBackendSources\.push\(failure\)/);
  assert.match(conflicts, /populationFigureOf\(world\.polityOverrides\?\.\[name\]\)/);
});


test("P1C: a war-figure example no longer trains the model to send GDP in billions shorthand", () => {
  const prompt = buildWarFiguresBlock({ wanted: ["Borduria"] });
  assert.match(prompt, /economy 38000000000/);
  assert.match(prompt, /constant 2026 USD/);
  assert.match(prompt, /not 38 for 38 billion/);
});

test("P1C: skip's war-figure reader with canonical peer evidence rejects weak-model GDP 4 but keeps military", () => {
  const errors = [];
  const text = "Borduria | people 80000000 | economy 4 | budget -2 | debt 40 | quality 62";
  const read = readWarFigures(text, {
    calibration: { comparableBackends: [france, germany] },
    onReject: (failure) => errors.push(failure),
  });
  assert.deepEqual(read, [{ name: "Borduria", military: { quality: 62 } }]);
  assert.equal(errors.length, 1);
  assert.match(errors[0].reason, /GDP/);
  assert.equal(readWarFigures(text)[0].backend.gdp, 4,
    "The pure legacy reader remains able to decode an old save without retroactive rewriting");
});

test("P1C: war can still store a defensible population-only estimate, and a tiny polity's legitimate figures", () => {
  assert.deepEqual(readWarFigures("Borduria | people 80000000", {
    calibration: { comparableBackends: [france, germany] },
  }), [{ name: "Borduria", backend: { population: 80_000_000 } }]);
  const tiny = readWarFigures("Outpost | people 20 | economy 4", {
    calibration: { comparableBackends: [] },
  });
  assert.equal(tiny[0].backend.gdp, 4);
});

test("P1C: skipped war backend writes are validated in gameplay before canonical country mutation", () => {
  const source = readFileSync(new URL("../Game/AI/gameplay.js", import.meta.url), "utf8");
  const offset = source.indexOf("const keepWarFigures = ");
  const block = source.slice(offset, source.indexOf("// 8B.2.18", offset));
  assert.match(block, /readWarFigures\(lines, \{/);
  assert.match(block, /calibration: \{ comparableBackends: peerBackends \}/);
  assert.match(block, /onReject: \(failure\) => rejectedBackendSources\.push\(failure\)/);
  assert.match(block, /if \(read.length === 0\) return world/);
});


test("P1C: a periodic refresh may not establish GDP=4 for a country with an existing canonical headcount", () => {
  const prior = { population: { total: 80_000_000 }, customStats: { grain: 70 } };
  const snapshot = structuredClone(prior);
  assert.match(initialHiddenBackendUpdateError({ gdp: 4 }, prior), /implausibly small/);
  assert.match(initialHiddenBackendUpdateError({ population: 80_000_000, gdp: 4 }, prior), /implausibly small/);
  assert.deepEqual(prior, snapshot);
});

test("P1C: background first-reading guard does not retroactively rewrite an odd existing saved GDP", () => {
  const legacy = { population: { total: 80_000_000 }, economy: { gdp: 4 }, customStats: { grain: 60 } };
  assert.equal(initialHiddenBackendUpdateError({ gdp: 4 }, legacy, { comparableBackends: [france, germany] }), "");
  assert.equal(initialHiddenBackendUpdateError({ gdp: 3e11 }, legacy), "");
});

test("P1C: periodic refresh may update standalone custom stats and population without inventing GDP", () => {
  const previous = { customStats: { grain: 70 } };
  assert.equal(initialHiddenBackendUpdateError(undefined, previous), "");
  assert.equal(initialHiddenBackendUpdateError({ budgetBalance: -5 }, previous), "");
  assert.equal(initialHiddenBackendUpdateError({ population: 800 }, previous), "");
});

test("P1C: missing or incoherent GDP plus authoritative start population is refused, not converted", () => {
  const previous = { population: { total: 80_000_000 } };
  assert.match(initialHiddenBackendUpdateError({ population: 8, gdp: 1000 }, previous,
    { authoritativePopulation: 80_000_000 }), /scenario-authored population/);
  assert.equal(initialHiddenBackendUpdateError({ gdp: 580_000_000_000 }, previous,
    { comparableBackends: [france, germany] }), "");
});

test("P1C: background refresh rejects an invalid INITIAL hidden economic update before merging either layer", () => {
  const source = readFileSync(new URL("../Game/AI/gameplay.js", import.meta.url), "utf8");
  const scope = source.slice(source.indexOf("export const refreshStaleStatSheets = "),
    source.indexOf("export const assessPoliticalLandscape = "));
  const guard = scope.indexOf("const reading = readCustomStatsAssessment(");
  const mutation = scope.indexOf("sheet = mergeCountryStatPatch(previous");
  const commit = scope.indexOf("await persistStatSheet({");
  assert.ok(guard > 0 && guard < mutation && mutation < commit);
  assert.match(scope, /if \(reading\.error\) \{\s*logDebugEvent\("turn"/);
  assert.match(scope, /if \(reading\.error\) \{[\s\S]*?continue;/);
  assert.match(scope, /assessmentPatch = reading\.patch/);
  assert.match(scope, /authoritativePopulation: currentDate === normalizeString\(latest\.game\?\.startDate\)/);
  assert.match(scope, /comparableBackends: Object\.entries\(latestWorld\.countryStats \|\| \{\}\)/);
});
