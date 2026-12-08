import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyEventImpactsToWorld, applyCountryStatPatchToWorld, normalizeEvents, normalizeWorldState } from "./gameState.js";
import { normalizeCountryStatSheet, COUNTRY_STATS_EVENT_RESCALE_LIMIT } from "./countryStats.js";
import { advanceCountryStatsInterval } from "./countryStatsProgression.js";
import { allocateCanonicalTurnEventIds } from "./eventIdentity.js";
import { resolveStatAssessmentEvidence, normalizeStatAssessmentReceipts, statAssessmentContext } from "./statAssessmentReceipts.js";

const start = "2026-01-01", date = "2026-07-01", end = "2027-01-01", round = 2;
const sheet = () => normalizeCountryStatSheet({
  territorialComponents: [{ geography: "Province A", group: "core", population: 1000000, gdpPerCapita: 10000 }],
  economy: { gdpGrowth: 5, inflation: 2 }, population: { annualGrowthRate: 1 },
  customStats: { loyalty: 70 },
});
const world = () => ({
  countryStats: { Aland: sheet(), Borduria: sheet() },
  polityOverrides: { Aland: { code: "Aland", name: "Aland", aliases: ["Old Aland"] }, Borduria: { code: "Borduria", name: "Borduria" } },
});
const event = (stats, extras = {}) => ({
  id: "temporary", date, title: "Dated policy change", description: "A recorded event changes national readings.",
  impacts: { polityChanges: [{ code: "Aland", stats }] }, ...extras,
});
const allocate = (...events) => allocateCanonicalTurnEventIds({ newEvents: events, round }).events;
const apply = (before, events, options = {}) => applyEventImpactsToWorld({
  world: before, events, motion: { originDate: start, statsToDate: end, round },
  recordDatedStatEffects: true, ...options,
}).world;

test("G5H: accepted dated patch records actual pre/post-merge readings, not elapsed growth or proposals", () => {
  const before = world();
  const pre = advanceCountryStatsInterval(before.countryStats, { fromDate: start, toDate: date }).countryStats.Aland;
  const events = allocate(event({ economy: { gdp: 8_000_000_000, inflation: 4 }, population: { annualGrowthRate: 1.234567 } }));
  const after = apply(before, events);
  const rows = after.countryStats.Aland.statAssessmentReceipts;
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.kind, "dated-event");
  assert.equal(row.date, date);
  assert.equal(row.round, round);
  assert.equal(row.shownCount, 1);
  assert.equal(row.evidenceRefs[0].id, events[0].id);
  const byMetric = Object.fromEntries(row.changes.map(c => [c.metric, c]));
  const expectedWorld = normalizeWorldState({ ...before, countryStats: { ...before.countryStats, Aland: pre } });
  const expected = applyCountryStatPatchToWorld(expectedWorld, "Aland", events[0].impacts.polityChanges[0].stats, { maxAggregateRescale: COUNTRY_STATS_EVENT_RESCALE_LIMIT, allowPerCapitaRescale: false });
  assert.equal(byMetric["economy.gdp"].before, pre.economy.gdp);
  assert.equal(byMetric["economy.gdp"].after, expected.economy.gdp);
  assert.notEqual(byMetric["economy.gdp"].after, after.countryStats.Aland.economy.gdp);
  assert.deepEqual(byMetric["economy.inflation"], { metric: "economy.inflation", before: 2, after: 4 });
  assert.equal(byMetric["population.annualGrowthRate"].after, 1.2346);
  assert.equal(byMetric["population.total"], undefined);
  assert.equal(after.countryStats.Borduria.statAssessmentReceipts, undefined);
  assert.equal(before.countryStats.Aland.statAssessmentReceipts, undefined);
  assert.ok(after.countryStats.Aland.continuity.accountedEventIds.includes(events[0].id));
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(after))).countryStats.Aland.statAssessmentReceipts, rows);
  assert.deepEqual(resolveStatAssessmentEvidence(row, normalizeEvents(events)), [{ id: events[0].id, title: events[0].title, date }]);
  assert.deepEqual(resolveStatAssessmentEvidence(row, normalizeEvents([{ ...events[0], impacts: { polityChanges: [{ code: "Aland", stats: { economy: { inflation: 9 } } }] } }])), []);
  const restored = normalizeWorldState(JSON.parse(JSON.stringify(before)));
  assert.deepEqual(apply(restored, events).countryStats.Aland.statAssessmentReceipts, rows);
});

test("G5H: only opted-in chronological public canonical event effects receive receipts", () => {
  const before = world(), [e] = allocate(event({ economy: { inflation: 4 } }));
  for (const [events, options] of [
    [[e], { recordDatedStatEffects: false }],
    [[e], { motion: null }],
    [[e], { motion: { originDate: start, statsToDate: end, round: 3 } }],
    [[e], { boardOnlyEventIds: [e.id] }],
    [[{ ...e, audience: ["Aland"] }], {}],
    [[{ ...e, id: "legacy" }], {}],
    [[e, { ...e }], {}],
    [[e, ...allocate(event({}, { date: "2026-02-01" }))], {}],
    [[e], { motion: { originDate: start, statsToDate: "2026-03-01", round } }],
  ]) {
    const after = apply(before, events, options);
    assert.equal(after.countryStats.Aland.statAssessmentReceipts, undefined);
    assert.equal(after.countryStats.Aland.economy.inflation, 4, "Existing event authority is not modified");
  }
});

test("G5H: distinct accepted patches on one source use sequential identities; no-op patches and reputation mirrors do not synthesize receipts", () => {
  const events = allocate(event({}, { impacts: { polityChanges: [
    { code: "Old Aland", stats: { customStats: { loyalty: 71 } } },
    { code: "Aland", stats: { economy: { inflation: 4 } } },
    { code: "Aland", stats: { economy: { inflation: 4 } } },
    { code: "Borduria", reputation: 55 },
  ] } }));
  const after = apply(world(), events);
  const rows = after.countryStats.Aland.statAssessmentReceipts;
  assert.deepEqual(rows.map(r => [r.id, r.changes]), [
    ["stat-assessment-v1:1", [{ metric: "customStats.loyalty", before: 70, after: 71 }]],
    ["stat-assessment-v1:2", [{ metric: "economy.inflation", before: 2, after: 4 }]],
  ]);
  assert.equal(after.countryStats["Old Aland"], undefined);
  assert.equal(after.countryStats.Borduria.statAssessmentReceipts, undefined);
  assert.ok(rows.every(r => r.evidenceRefs[0].id === events[0].id));
  for (const bad of [
    { ...rows[0], shownCount: 0, evidenceRefs: [] },
    { ...rows[0], round: 3 },
    { ...rows[0], date: "2026-07-02" },
    { ...rows[0], evidenceRefs: [{ ...rows[0].evidenceRefs[0], id: "legacy" }] },
  ]) assert.throws(() => normalizeStatAssessmentReceipts([bad]), /assessment receipt/i);
});

test("G5H: source links survive stored normalization and additional Board operations, not changed effect payloads or visibility", () => {
  const events = normalizeEvents(allocate(event({ economy: { inflation: 4, unemployment: 5 } })));
  const row = apply(world(), events).countryStats.Aland.statAssessmentReceipts[0];
  const stored = normalizeEvents(JSON.parse(JSON.stringify(events)));
  stored[0].impacts.projectOps.push({ op: "note", id: "unrelated" });
  assert.equal(resolveStatAssessmentEvidence(row, stored).length, 1);
  const reordered = structuredClone(stored);
  reordered[0].impacts.polityChanges[0].stats.economy = { unemployment: 5, inflation: 4 };
  assert.equal(resolveStatAssessmentEvidence(row, reordered).length, 1);
  for (const candidate of [
    [],
    [stored[0], stored[0]],
    [{ ...stored[0], title: "Edited title" }],
    [{ ...stored[0], audience: ["Aland"] }],
    [{ ...stored[0], impacts: { polityChanges: {} } }],
  ]) assert.deepEqual(resolveStatAssessmentEvidence(row, candidate), []);
  assert.deepEqual(resolveStatAssessmentEvidence(row, stored, new Set([stored[0].id])), []);
});

test("G5H: old assessment receipts remain byte-equivalent beside a dated effect and through a legal rename", () => {
  const before = normalizeWorldState(world());
  applyCountryStatPatchToWorld(before, "Aland", { customStats: { loyalty: 71 } }, {
    assessmentContext: statAssessmentContext("manual-custom", [], []), date: start, round: 1,
  });
  const prior = JSON.stringify(before.countryStats.Aland.statAssessmentReceipts[0]);
  const events = allocate(event({}, { impacts: { polityChanges: [
    { code: "Aland", operation: "rename", name: "New Aland" },
    { code: "New Aland", stats: { economy: { inflation: 4 } } },
  ] } }));
  const after = apply(before, events);
  assert.equal(after.countryStats.Aland, undefined);
  const rows = after.countryStats["New Aland"].statAssessmentReceipts;
  assert.equal(rows.length, 2);
  assert.equal(JSON.stringify(rows[0]), prior);
  assert.equal(rows[1].kind, "dated-event");
  assert.equal(rows[1].id, "stat-assessment-v1:2");
  assert.equal(resolveStatAssessmentEvidence(rows[1], normalizeEvents(events)).length, 1);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(after))).countryStats["New Aland"].statAssessmentReceipts, rows);
});

test("G5H: only the accepted solo jump/auto caller opts in; the canonical commit owns both events and World", () => {
  const gameplay = readFileSync(new URL("../Game/AI/gameplay.js", import.meta.url), "utf8");
  const applyIndex = gameplay.indexOf("const impactMerge = applyEventImpactsToWorld({");
  const allocationIndex = gameplay.lastIndexOf("allocateCanonicalTurnEventIds({", applyIndex);
  const commitIndex = gameplay.indexOf("await writeCanonicalTurnState({", applyIndex);
  assert.ok(allocationIndex >= 0 && allocationIndex < applyIndex && applyIndex < commitIndex);
  const accepted = gameplay.slice(applyIndex, applyIndex + 700);
  assert.match(accepted, /events: freshEvents,/);
  assert.ok(accepted.includes('recordDatedStatEffects: ["jump", "auto"].includes(result.mode) && !inSharedGame() && !hostingSharedGame()'));
  assert.equal((gameplay.match(/recordDatedStatEffects:/g) ?? []).length, 1);
  const commit = gameplay.slice(commitIndex, commitIndex + 360);
  assert.match(commit, /events: nextEvents,/);
  assert.match(commit, /world: nextWorld,/);
});
