import test from "node:test";
import assert from "node:assert/strict";
import { mergeCountryStatPatch, normalizeCountryStatSheet, finalizeCountryStatSheet } from "./countryStats.js";
import { normalizeWorldState, applyCountryStatPatchToWorld } from "./gameState.js";
import { advanceCountryStatsInterval } from "./countryStatsProgression.js";
import { appendStatAssessmentReceipt, statAssessmentContext, normalizeStatAssessmentReceipts, MAX_STAT_ASSESSMENT_RECEIPTS, statAssessmentEventDigest, resolveStatAssessmentEvidence, visibleStatAssessmentReceipts } from "./statAssessmentReceipts.js";

const ref = id => ({ id, digest: statAssessmentEventDigest({ id }) });
const receipt = {
  version: 1, id: "stat-assessment-v1:1", date: "2026-01-08", round: 2,
  kind: "manual-custom", shownCount: 1, evidenceRefs: [ref("event-1")],
  changes: [{ metric: "customStats.loyalty", before: 70, after: 72 }],
};
const base = () => normalizeCountryStatSheet({
  territorialComponents: [{ geography: "Germany", group: "core", population: 83_000_000, gdpPerCapita: 60000 }],
  population: { annualGrowthRate: 1.5 }, economy: { gdpGrowth: 2, publicDebt: 40, budgetBalance: 0 },
  customStats: { loyalty: 72 }, continuity: { assessedDate: "2026-01-08", assessedRound: 2 },
  statAssessmentReceipts: [receipt],
});
test("G5F: native assessment receipts survive normalized canonical reads, ordinary patches and world round trips", () => {
  const sheet = base();
  assert.deepEqual(sheet.statAssessmentReceipts, [receipt]);
  assert.deepEqual(finalizeCountryStatSheet(sheet).statAssessmentReceipts, [receipt]);
  assert.deepEqual(mergeCountryStatPatch(sheet, { customStats: { loyalty: 75 } }).statAssessmentReceipts, [receipt]);
  const world = normalizeWorldState(JSON.parse(JSON.stringify({ countryStats: { Germany: sheet } })));
  assert.deepEqual(world.countryStats.Germany.statAssessmentReceipts, [receipt]);
});
test("G5F: model-shaped patches cannot inject or erase the native assessment receipt list", () => {
  const sheet = base();
  const forged = { ...receipt, id: "stat-assessment-v1:2", changes: [{ metric: "customStats.loyalty", before: 72, after: 99 }] };
  assert.deepEqual(mergeCountryStatPatch(sheet, { customStats: { loyalty: 73 }, statAssessmentReceipts: [forged] }).statAssessmentReceipts, [receipt]);
  assert.deepEqual(mergeCountryStatPatch(sheet, { statAssessmentReceipts: [] }).statAssessmentReceipts, [receipt]);
  assert.equal(mergeCountryStatPatch(null, { statAssessmentReceipts: [forged] }).statAssessmentReceipts, undefined);
});
test("G5F: malformed receipt metadata is refused, not normalized to fabricated history", () => {
  for (const bad of [
    { ...receipt, date: " 2026-01-08" },
    { ...receipt, evidenceRefs: [ref("event-1"), ref("event-1")], shownCount: 2 },
    { ...receipt, changes: [{ metric: "customStats.loyalty", before: 72, after: 72 }] },
    { ...receipt, changes: [{ metric: "customStats.loyalty", before: null, after: "72" }] },
    { ...receipt, changes: [{ metric: "economy.gdpPerCapita", before: 1, after: 2 }] },
  ]) assert.throws(() => normalizeCountryStatSheet({ ...base(), statAssessmentReceipts: [bad] }), /assessment receipt/i);
});
test("G5F: ordinary native world mutation and progression preserve receipts without inventing new ones", () => {
  const world = normalizeWorldState({ countryStats: { Germany: base() } });
  const next = applyCountryStatPatchToWorld(world, "Germany", { economy: { inflation: 3 } });
  assert.deepEqual(next.statAssessmentReceipts, [receipt]);
  const advanced = advanceCountryStatsInterval({ Germany: next }, { fromDate: "2026-01-08", toDate: "2026-02-08" });
  assert.deepEqual(advanced.advanced, ["Germany"]);
  assert.deepEqual(advanced.countryStats.Germany.statAssessmentReceipts, [receipt]);
});

test("G5F: accepted native deltas, not raw proposals, are recorded at the canonical World mutation", () => {
  const previous = base();
  const world = normalizeWorldState({ countryStats: { Germany: previous } });
  const context = statAssessmentContext("manual-custom", [{ id: "event-2" }], [{ id: "event-2" }]);
  const next = applyCountryStatPatchToWorld(world, "Germany", {
    customStats: { loyalty: 73, unknownBefore: 0 },
    population: { annualGrowthRate: 1.234567 },
    economy: { publicDebt: 40 },
  }, { assessmentContext: context, date: "2026-01-08", round: 2 });
  assert.deepEqual(next.statAssessmentReceipts[1], {
    version: 1, id: "stat-assessment-v1:2", date: "2026-01-08", round: 2,
    kind: "manual-custom", shownCount: 1, evidenceRefs: [ref("event-2")],
    changes: [
      { metric: "population.annualGrowthRate", before: 1.5, after: 1.2346 },
      { metric: "customStats.loyalty", before: 72, after: 73 },
      { metric: "customStats.unknownBefore", before: null, after: 0 },
    ],
  });
  assert.equal(world.countryStats.Germany, next);
  const unchanged = applyCountryStatPatchToWorld(world, "Germany", { customStats: { loyalty: 73 } }, {
    assessmentContext: context, date: "2026-01-08", round: 2,
  });
  assert.deepEqual(unchanged.statAssessmentReceipts, next.statAssessmentReceipts);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(world))).countryStats.Germany.statAssessmentReceipts, next.statAssessmentReceipts);
  const restored = normalizeWorldState({ countryStats: { Germany: previous } });
  assert.deepEqual(restored.countryStats.Germany.statAssessmentReceipts, [receipt]);
});
test("G5F: only unique exact canonical evidence links are retained; unavailable references remain explicit", () => {
  const long = "x".repeat(513);
  const shown = [{ id: "one" }, { id: "ambiguous" }, { id: "absent" }, { id: long }, { id: "two" }];
  const all = [{ id: "two" }, { id: "ambiguous" }, { id: "ambiguous" }, { id: "one" }, { id: long }, { id: "not-shown" }];
  assert.deepEqual(statAssessmentContext("manual-standard", shown, all), {
    kind: "manual-standard", shownCount: 5, evidenceRefs: [ref("one"), ref("two")],
  });
  assert.throws(() => statAssessmentContext("invented", [], []), /assessment receipt/i);
  assert.throws(() => statAssessmentContext("manual-standard", Array(13).fill({ id: "one" }), all), /assessment receipt/i);
});
test("G5F: retention evicts complete old batches and never reuses same-date identities", () => {
  let current = base();
  for (let i = 0; i < 24; i++) {
    const next = mergeCountryStatPatch(current, { customStats: { loyalty: 73 + i } });
    current = appendStatAssessmentReceipt(current, next, statAssessmentContext("manual-custom", [], []), {
      date: "2026-01-08", round: 2,
    });
  }
  assert.equal(current.statAssessmentReceipts.length, MAX_STAT_ASSESSMENT_RECEIPTS);
  assert.equal(current.statAssessmentReceipts[0].id, "stat-assessment-v1:10");
  assert.equal(current.statAssessmentReceipts.at(-1).id, "stat-assessment-v1:25");
  assert.deepEqual(normalizeStatAssessmentReceipts(JSON.parse(JSON.stringify(current.statAssessmentReceipts))), current.statAssessmentReceipts);
  assert.throws(() => normalizeStatAssessmentReceipts([receipt, { ...receipt, id: "stat-assessment-v1:3" }]), /assessment receipt/i);
  assert.throws(() => normalizeStatAssessmentReceipts([receipt, receipt]), /assessment receipt/i);
});
test("G5F: byte-growth bound evicts entire batches, not the selected metrics of a batch", () => {
  const longIds = Array.from({ length: 12 }, (_, i) => ({ id: "x".repeat(500) + i }));
  const context = statAssessmentContext("manual-custom", longIds, longIds);
  let current = base();
  for (let i = 0; i < 16; i++) {
    const values = Object.fromEntries(Array.from({ length: 59 }, (_, j) => ["Metric" + j, i + j]));
    current = appendStatAssessmentReceipt(current, mergeCountryStatPatch(current, { customStats: values }), context, {
      date: "2026-01-08", round: 2,
    });
  }
  assert.ok(current.statAssessmentReceipts.length < MAX_STAT_ASSESSMENT_RECEIPTS);
  assert.ok(JSON.stringify(current.statAssessmentReceipts).length <= 32768);
  assert.equal(current.statAssessmentReceipts.at(-1).id, "stat-assessment-v1:17");
  assert.equal(current.statAssessmentReceipts.at(-1).changes.length, 59);
  assert.equal(current.statAssessmentReceipts.at(-1).evidenceRefs.length, 12);
});


test("G5F: a source link resolves only the exact unchanged, visible event", () => {
  const source = { id: "one", date: "2026-01-08", title: "Development", description: "Actual recorded evidence." };
  const context = statAssessmentContext("manual-standard", [source], [source]);
  assert.deepEqual(resolveStatAssessmentEvidence(context, [source]), [{ id: source.id, title: source.title, date: source.date }]);
  assert.deepEqual(resolveStatAssessmentEvidence(context, [{ ...source, description: "Edited later." }]), []);
  assert.deepEqual(resolveStatAssessmentEvidence(context, [source, source]), []);
  assert.deepEqual(resolveStatAssessmentEvidence(context, [source], new Set([source.id])), []);
  assert.deepEqual(resolveStatAssessmentEvidence(context, []), []);
});

test("G5F: custom receipt presentation respects explicit bindings and hidden keys", () => {
  const sheet = { ...base(), customStats: { loyalty: 72, intelligenceService: 44, gdp: 10 }, statAssessmentReceipts: [{ ...receipt, changes: [
    ...receipt.changes, { metric: "economy.gdp", before: 1, after: 2 },
    { metric: "customStats.intelligenceService", before: 42, after: 44 },
    { metric: "economy.inflation", before: 1, after: 2 },
  ] }] };
  const definition = { custom: true, sections: [{ stats: [
    { key: "loyalty", kind: "index" }, { key: "intelligenceService", kind: "index" },
    { key: "output", nativeMetric: "gdp", kind: "currency" },
  ] }] };
  assert.deepEqual(visibleStatAssessmentReceipts(sheet, definition, ["intelligenceService"])[0].changes.map(c => c.metric), ["customStats.loyalty"]);
  delete sheet.customStats.gdp;
  assert.deepEqual(visibleStatAssessmentReceipts(sheet, definition, ["intelligenceService"])[0].changes.map(c => c.metric), ["customStats.loyalty", "economy.gdp"]);
  assert.equal(sheet.statAssessmentReceipts[0].changes.length, 4);
  assert.equal(visibleStatAssessmentReceipts(sheet, { custom: false })[0].changes.length, 4);
});

test("G5M monthly alias exposes the canonical annual receipt exactly once; no derived receipt is written",()=>{
 const canonical={...receipt,changes:[{metric:"economy.gdpGrowth",before:2,after:4}]};
 const sheet={...base(),economy:{gdpGrowth:4},statAssessmentReceipts:[canonical]};
 const monthly={key:"monthly",nativeMetric:"gdpGrowthMonthly",kind:"percentage"};
 const definition={custom:true,sections:[{stats:[monthly]}]};
 assert.deepEqual(visibleStatAssessmentReceipts(sheet,definition),[canonical]);
 const both={custom:true,sections:[{stats:[monthly,{key:"annual",nativeMetric:"gdpGrowth",kind:"percentage"}]}]};
 assert.deepEqual(visibleStatAssessmentReceipts(sheet,both),[canonical]);
 assert.deepEqual(visibleStatAssessmentReceipts({...sheet,customStats:{monthly:.4}},definition),[]);
 assert.deepEqual(visibleStatAssessmentReceipts(sheet,definition,["monthly"]),[]);
 assert.deepEqual(sheet.statAssessmentReceipts,[canonical]);
});
