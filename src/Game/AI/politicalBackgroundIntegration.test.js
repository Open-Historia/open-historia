import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const gameplay = await readFile(new URL("./gameplay.js", import.meta.url), "utf8");
const background = await readFile(new URL("../../runtime/politicalBackground.js", import.meta.url), "utf8");

test("latest Beta applies native PWv2 background motion after settled turn impacts and before Stats history snapshot", () => {
  // (After the history fold; the Stats refresh that also came before it went on 2026-11-07.)
  const settled = gameplay.indexOf("nextWorld = applySkipHistoryFold({");
  const politics = gameplay.indexOf("const political = await advancePoliticalBackgroundSimulation({");
  const statsHistory = gameplay.indexOf("nextWorld = captureCountryStatsHistory(nextWorld, {", politics);
  assert.ok(settled > 0);
  assert.ok(politics > settled, "political background must see settled impacts");
  assert.ok(statsHistory > politics, "Stats history must snapshot the world after native political evolution");
  assert.match(gameplay.slice(politics, statsHistory), /previousWorld: baseWorld,/);
  assert.match(gameplay.slice(politics, statsHistory), /events: dedupeEventLog\(nextEvents\),/);
  assert.match(gameplay.slice(politics, statsHistory), /regionCatalog: primedPoliticalCatalog\?\.length/);
  assert.doesNotMatch(gameplay.slice(politics, statsHistory), /await (?:loadRegionCatalog|loadScenarioRegionCatalog|ensureStatsRegionCatalog)\(/);
});

test("political background is CPU-only and preserves canonical state if its worker is unavailable", () => {
  assert.doesNotMatch(background, /callAI|runJsonTask|requestBudget/);
  assert.match(background, /reason:\s*computed\.reason \|\| "background-worker-skipped"/);
  assert.match(background, /world:\s*inputWorld/);
});
