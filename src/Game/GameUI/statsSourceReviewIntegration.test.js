import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const stats = read("./stats.jsx");
const country = read("../../runtime/countryStats.js");
const worker = read("../AI/countryStatsWorker.js");
const queue = read("../../runtime/gameState.js");

test("P1B: solo National UI offers an explicit two-stage source decision, never a background migration", () => {
  assert.match(stats, /const sourceReview = useMemo\(\(\) => \{/);
  assert.match(stats, /previewNationalStatsSourceReconciliation\(/);
  assert.match(stats, /data-oh-stat-source-review/);
  assert.match(stats, /sourceReview\.canApply/);
  assert.match(stats, /Review and choose native source/);
  assert.match(stats, /Keep native values and archive legacy values/);
  assert.match(stats, /onClick=\{applySourceReview\}/);
  assert.match(stats, /onClick=\{\(\) => setSourceReviewAction\(\{ target: "", step: "", busy: false, error: "" \}\)\}/);
});

test("P1B: active multiplayer and time skips cannot run a manual source review", () => {
  const apply = stats.slice(stats.indexOf("const applySourceReview = async"), stats.indexOf("const refreshMenuStep ="));
  assert.match(apply, /if \(!sourceReview\?\.canApply \|\| sharedGame \|\| isSimulationBusy\(\)/);
  assert.match(apply, /if \(isSimulationBusy\(\)\) throw new Error/);
  assert.match(stats, /sharedGame \? \(/);
  assert.match(stats, /Source migration is unavailable inside shared games/);
  assert.match(stats, /disabled=\{Boolean\(activeSourceReviewAction\?\.busy\) \|\| isSimulationBusy\(\)\}/);
});

test("P1B: commit operates inside the canonical generation write queue, never from a stale world snapshot", () => {
  const apply = stats.slice(stats.indexOf("const applySourceReview = async"), stats.indexOf("const refreshMenuStep ="));
  assert.match(apply, /await mutateWorldState\(async \(world\) => \{/);
  assert.match(apply, /readGameData\(\{ force: true \}\)/);
  assert.match(apply, /loadStatSheetDefinition\(\{ force: true \}\)/);
  assert.match(apply, /applyNationalStatsSourceReviewToWorld\(world, sourceReview, definition, KEEP_NATIVE_DECISION, \{ projectHost: currentGame.country, shared: isSharedMultiplayerSession\(\), unseen: unseenEvents\.unseenFor\(world\)\.size > 0 \}\)/);
  assert.match(apply, /readWorldStateView\(\{ force: true \}\)/);
  assert.match(queue, /export const mutateWorldState = \(mutator, options\) => mutateRuntimeDocument\("world", mutator, options\)/);
  assert.match(queue, /const current = await document\.read\(\)/);
  assert.match(queue, /return document\.write\(next, writeOptions\)/);
});

test("P1B: both normalizers preserve source archive, including the worker's merge path", () => {
  assert.match(country, /const sourceArchive = normalizeStatSourceReconciliations\(value\.statSourceReconciliations\)/);
  assert.match(country, /out\.statSourceReconciliations = sourceArchive/);
  assert.match(worker, /const mergedSheet = mergeCountryStatPatch\(/);
  assert.match(worker, /const nextSheet = appendStatAssessmentReceipt\([^;]*, mergedSheet,/);
  assert.match(worker, /world\.countryStats\[country\] = nextSheet/);
});

test("P1B: historical trend summaries honor bound native source as the chart and dots already do", () => {
  assert.match(stats, /historyMetricChange\(visibleSamples, metric\.key, metric\.stat\)/);
  assert.match(stats, /historyMetricPath\(validSamples, metric\.key, xFor, yFor, metric\.stat\)/);
  assert.match(stats, /historyMetricValue\(sample, metric\.key, metric\.stat\)/);
});

test("P1B: archived values remain accessible as read-only human-facing evidence after approval", () => {
  assert.match(stats, /data-oh-stat-source-archive/);
  assert.match(stats, /sheet\.statSourceReconciliations\.map\(\(entry\) => \(/);
  assert.match(stats, /entry\.legacyValue\.toLocaleString\(\)/);
  assert.match(stats, /entry\.nativeValueAtReview\.toLocaleString\(\)/);
  assert.match(stats, /storeSheet\(savedCacheKey, savedEntry\)/);
});


test("P1B/P1C: campaign identity is captured with the preview and re-validated before, inside, and after the canonical write", () => {
  const preview = stats.slice(stats.indexOf("const sourceReview = useMemo("), stats.indexOf("const activeSourceReviewAction ="));
  assert.match(preview, /const gameId = String\(activeGameId \|\| ""\)/);
  assert.match(preview, /const gameUrl = String\(JSON_URLS\.game \|\| ""\)/);
  assert.match(preview, /player\.gameKey === gameId/);
  assert.match(preview, /canApply: review\.canApply && campaignReady/);
  const apply = stats.slice(stats.indexOf("const applySourceReview = async"), stats.indexOf("const refreshMenuStep ="));
  assert.match(apply, /assertNationalStatsReviewCampaign\(sourceReview, \{/);
  assert.match(apply, /activeGameId: getLibraryState\(\)\?\.activeGameId/);
  assert.match(apply, /activeGameUrl: JSON_URLS\.game/);
  assert.ok((apply.match(/assertReviewedCampaign\(\);/g) ?? []).length >= 4,
    "re-check before queue, inside queue, after scenario load, and after world readback");
});

test("G5M: Advanced custom metric descriptors retain the native binding supplied to all history readers", () => {
  const customBranch = stats.slice(stats.indexOf("const advancedMetricGroupsFor ="), stats.indexOf("const AdvancedLineChart ="));
  assert.match(customBranch, /metrics: section\.stats\.filter\(stat => !\["treasuryCash", "intelligenceService", "militaryPower", "militaryReadiness"\]\.includes\(stat\.nativeMetric\)\)\.map\(\(stat\) => \(\{\s*key: stat\.key,\s*stat,/);
});

test("source conflicts offer direct navigation in both authored and legacy layouts, not automatic approval",()=>{
  const custom=stats.slice(stats.indexOf("const CustomStatsSheet ="),stats.indexOf("const CustomStatsSheet =")+18000);
  assert.match(custom,/status === "review-required"[\s\S]*?onClick=\{onReviewSource\}>Review statistic source/);
  assert.equal((custom.match(/sourceStateNote\(reading\.status\)/g)||[]).length,2);
  assert.match(stats,/onReviewSource=\{sourceReview && state\.status === "ready" \? openSourceReview : null\}/);
  const open=stats.slice(stats.indexOf("const openSourceReview ="),stats.indexOf("const applySourceReview ="));
  assert.match(open,/setSourceReviewFocus\(sourceReviewScope\)/);
  assert.match(open,/setAdvancedOpen\(true\)/);
  assert.match(open,/sourceReviewFocus === sourceReviewScope && sourceReviewRegion\.current/);
  assert.match(open,/scrollIntoView/);
  assert.match(open,/focus\(\{ preventScroll: true \}\)/);
  assert.doesNotMatch(open,/applySourceReview\(|mutateWorldState|step: "confirm"/);
  assert.match(stats,/ref=\{sourceReviewRegion\} tabIndex=\{-1\} data-oh-stat-source-review/);
});
