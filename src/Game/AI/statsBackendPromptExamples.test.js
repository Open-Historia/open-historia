import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conflictBackendsRequest } from "./conflictBackends.js";
import { statsRefreshRequest } from "./statsRefresh.js";
import { getGameplayToolForCustomStatSheet } from "./gameplaySchemas.js";
import { statsBackendPatch } from "../../runtime/statsBackend.js";

const exampleAfter = (prompt, phrase) => {
  const found = prompt.split(phrase);
  assert.equal(found.length, 2, `Expected exactly one ${phrase} marker`);
  const match = /^\s*(\{[^\n]+\})/.exec(found[1]);
  assert.ok(match, "Prompt must offer a complete illustrative JSON object");
  return JSON.parse(match[1]);
};
const goodInitialBackendExample = (backend) => {
  assert.ok(backend && typeof backend === "object", "Example must show numeric backend");
  assert.ok(Number.isFinite(backend.population) && backend.population >= 1, "Example's population may not be invalid zero");
  assert.ok(Number.isFinite(backend.gdp) && backend.gdp > 0, "Example's annual GDP may not be zero");
  assert.ok(backend.gdp / backend.population >= 0.01, "Example must not teach GDP in unscaled billions");
};

test("P1D: conflict-country AI example illustrates full absolute 2026-USD GDP, not GDP=0", () => {
  for (const withCustom of [false, true]) {
    const { systemPrompt } = conflictBackendsRequest({
      date: "1912-01-01", countries: [{ name: "Borduria" }],
      ...(withCustom ? { sheet: { keys: ["grain"], description: "Annual harvest" } } : {}),
    });
    const example = exampleAfter(systemPrompt, "Return exactly one JSON object and no markdown:");
    assert.equal(example.countries.length, 1);
    goodInitialBackendExample(example.countries[0]);
    if (withCustom) assert.ok(Object.hasOwn(example.countries[0].customStats, "grain"));
    else assert.equal(example.countries[0].customStats, undefined);
    assert.match(systemPrompt, /2026 USD/);
  }
});

test("P1D: background refresh examples do not teach numeric GDP=0 for initial or updated hidden backends", () => {
  for (const keys of [[], ["grain"]]) {
    const { systemPrompt } = statsRefreshRequest({
      date: "1912-07-01",
      sheet: { keys, description: "Scenario custom sheet" },
      countries: [{ name: "Borduria", backend: null, values: { grain: 50 }, evidence: "A change occurred." }],
    });
    const example = exampleAfter(systemPrompt, "Return exactly one JSON object and nothing else:");
    for (const update of example.updates) {
      if (update.backend?.gdp !== undefined) assert.ok(update.backend.gdp > 0, "A GDP example may not be zero");
      if (update.backend?.population !== undefined) assert.ok(update.backend.population >= 1);
      if (keys.length) assert.ok(Object.hasOwn(update.customStats ?? {}, "grain"));
      else assert.equal(update.customStats, undefined);
    }
    assert.match(systemPrompt, /constant 2026 USD/);
  }
});

test("P1D: standard territorial refresh does not instruct weak AI to propose GDP=0 or population=0", () => {
  const { systemPrompt } = statsRefreshRequest({
    date: "1912-07-01", sheet: null, indexKeys: ["sovereignty"],
    countries: [{ name: "Borduria", values: {}, evidence: "A change occurred." }],
  });
  const example = exampleAfter(systemPrompt, "Return exactly one JSON object and nothing else:");
  for (const update of example.updates) {
    assert.notEqual(update.economy?.gdp, 0);
    assert.notEqual(update.population?.total, 0);
  }
});

test("P1D: creator GM tool's optional backend description never offers zero GDP as a valid correction", () => {
  const tool = getGameplayToolForCustomStatSheet("gameMaster", [{ key: "grain", label: "Grain", kind: "number" }], { custom: true });
  const candidate = JSON.stringify(tool);
  assert.doesNotMatch(candidate, /\\\"gdp\\\":0/);
  assert.match(candidate, /2026 USD/);
});

test("P1D: a no-conflict custom-sheet National panel has no migration banner during game switching", () => {
  const ui = readFileSync(new URL("../GameUI/stats.jsx", import.meta.url), "utf8");
  const preview = ui.slice(ui.indexOf("const sourceReview = useMemo("), ui.indexOf("const activeSourceReviewAction ="));
  assert.match(preview, /if \(!review\.entries\.length && !review\.blockers\.length\) return null;/);
});


test("P1D: GDP-only background refresh uses the existing partial transaction writer and preserves the population", () => {
  const singleField = { gdp: 30_000_000_000 };
  assert.deepEqual(statsBackendPatch(singleField), {}, "a full backend must still require population");
  assert.deepEqual(statsBackendPatch(singleField, { partial: true }), { economy: { gdp: 30_000_000_000 } });
  const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  const refresh = source.slice(source.indexOf("export const refreshStaleStatSheets ="), source.indexOf("export const assessPoliticalLandscape ="));
  assert.match(refresh, /const prepared = prepareScopedCountryAssessment\(candidate, \{ targets: \[name\], customAssessment: assessment \}\);/);
  assert.match(refresh, /const reading = readCustomStatsAssessment\(prepared\.payload, assessment, definition,/,
    "the refresh must apply the same scoped patch validator as manual reading");
  assert.match(refresh, /if \(reading\.error\) \{[\s\S]*?continue;/);
  assert.match(refresh, /assessmentPatch = reading\.patch/);
  const assessment = readFileSync(new URL("./customStatsAssessment.js", import.meta.url), "utf8");
  assert.match(assessment, /initialStatsBackendCalibrationError\(/);
  assert.match(assessment, /statsBackendPatch\(changedBackend, \{ partial: true \}\)/);
});
