import test from "node:test";
import assert from "node:assert/strict";

import { normalizeCountryStatSheet, mergeCountryStatPatch } from "./countryStats.js";
import { normalizeWorldState } from "./gameState.js";
import { normalizeStatSheetDefinition } from "./statIndexDefinitions.js";
import { resolveNationalStatReading } from "./statsMetricBindings.js";
import {
  applyReviewedNationalStatsSourceReconciliation,
  applyNationalStatsSourceReviewToWorld,
  assertNationalStatsReviewCampaign,
  previewNationalStatsSourceReconciliation,
} from "./statsSourceReconciliation.js";
import {
  KEEP_NATIVE_DECISION, MAX_STAT_SOURCE_RECONCILIATIONS,
} from "./statsSourceReconciliationRecord.js";

const date = "1912-01-01";
const country = "German Empire";
const definitionOf = (...stats) => normalizeStatSheetDefinition({
  version: 2, sections: [{ key: "economic", label: "Economy", stats }],
});
const bound = (key, nativeMetric, kind = "currency") => ({ key, label: key, kind, nativeMetric });
const unbound = (key, kind = "index") => ({ key, label: key, kind });
const definition = definitionOf(bound("gdp", "gdp"), unbound("loyalty"));
const territory = (people = 1_000_000, perCapita = 10_000) => ({
  geography: "Core", group: "core", population: people, gdpPerCapita: perCapita,
});
const mapped = (customStats = { gdp: 11_000_000_000, loyalty: 70 }) => normalizeCountryStatSheet({
  territorialComponents: [territory()],
  economy: { gdpGrowth: 2, inflation: 2, publicDebt: 40 },
  customStats,
  continuity: { assessedDate: date, assessedRound: 1 },
});
const preview = (sheet, defined = definition, options = {}) =>
  previewNationalStatsSourceReconciliation({ definition: defined, country, sheet, date, round: 1, ...options });
const apply = (review, sheet, defined = definition) =>
  applyReviewedNationalStatsSourceReconciliation({
    review, sheet, currentDefinition: defined, approval: KEEP_NATIVE_DECISION,
  });

test("P1B: a mapped country archives the old custom GDP verbatim, retains territorial GDP, and preserves independent stats", () => {
  const source = mapped();
  const before = structuredClone(source);
  const review = preview(source);
  assert.equal(review.canApply, true);
  assert.deepEqual(review.entries.map((item) => [item.legacyKey, item.legacyValue, item.nativeValueAtReview]),
    [["gdp", 11_000_000_000, 10_000_000_000]]);
  assert.equal(resolveNationalStatReading(definition.sections[0].stats[0], source).status, "review-required");

  const reconciled = apply(review, source);
  assert.deepEqual(source, before, "review/apply must not mutate the original sheet");
  assert.equal(reconciled.economy.gdp, 10_000_000_000);
  assert.deepEqual(reconciled.territorialComponents, source.territorialComponents);
  assert.deepEqual(reconciled.customStats, { loyalty: 70 });
  assert.equal(reconciled.statSourceReconciliations.length, 1);
  assert.deepEqual(
    Object.values(reconciled.statSourceReconciliations[0])
      .filter((item) => typeof item === "number").includes(11_000_000_000), true,
  );
  assert.equal(resolveNationalStatReading(definition.sections[0].stats[0], reconciled).value, 10_000_000_000);
  const normalizedAgain = normalizeCountryStatSheet(JSON.parse(JSON.stringify(reconciled)));
  assert.deepEqual(normalizedAgain, reconciled, "archive survives save/load normalization without content loss");
  const patched = mergeCountryStatPatch(reconciled, { customStats: { loyalty: 72 } });
  assert.equal(patched.statSourceReconciliations[0].legacyValue, 11_000_000_000,
    "normal AI country mutation may not discard historic source evidence");
  assert.equal(patched.customStats.loyalty, 72);
});

test("P1B: N024 Brazil 1981 must NOT accept a legacy hidden GDP 150000 as a proven territorial baseline", () => {
  const brazil = { economy: { gdp: 150000 }, population: { total: 120_000_000 }, customStats: { gdp: 580_000_000_000, loyalty: 40 } };
  const original = structuredClone(brazil);
  const review = preview(brazil, definition, { country: "Brazil", date: "1981-01-01" });
  assert.equal(review.canApply, false);
  assert.match(review.blockers.join(" "), /territorial component baseline/);
  assert.throws(() => apply(review, brazil), /unblocked/);
  assert.deepEqual(brazil, original);
});

test("P1B: the 1912 Germany custom stability discrepancy stays visible until approval, then is archived", () => {
  const germany = { stability: 75, customStats: { nationalStability: 70, loyalty: 55 } };
  const def = definitionOf(bound("nationalStability", "nationalStability", "index"), unbound("loyalty"));
  const review = preview(germany, def);
  assert.equal(review.entries[0].legacyValue, 70);
  const accepted = apply(review, germany, def);
  assert.equal(accepted.stability, 75);
  assert.equal(accepted.statSourceReconciliations[0].legacyValue, 70);
  assert.deepEqual(accepted.customStats, { loyalty: 55 });
});

test("P1B: a card with a renamed display key archives both legacy aliases rather than hiding one", () => {
  const def = definitionOf(bound("nationalIncome", "gdp"), unbound("loyalty"));
  const source = mapped({ nationalIncome: 8e9, gdp: 9e9, loyalty: 70 });
  const review = preview(source, def);
  assert.equal(review.canApply, true);
  assert.deepEqual(review.entries.map((v) => v.legacyKey), ["nationalIncome", "gdp"]);
  const accepted = apply(review, source, def);
  assert.equal(accepted.statSourceReconciliations.length, 2);
  assert.deepEqual(accepted.statSourceReconciliations.map((v) => v.legacyValue), [8e9, 9e9]);
  assert.deepEqual(accepted.customStats, { loyalty: 70 });
  assert.equal(accepted.economy.gdp, 10e9);
});

test("P1B: an active independent custom:gdp blocks migrating another card's native:gdp binding", () => {
  const def = definitionOf(bound("output", "gdp"), unbound("gdp", "currency"));
  const source = mapped({ gdp: 9e9 });
  const review = preview(source, def);
  assert.equal(review.canApply, false);
  assert.match(review.blockers.join(" "), /independently authored scenario metric/);
  assert.deepEqual(source.customStats, { gdp: 9e9 });
  assert.throws(() => apply(review, source, def));
});

test("P1B: stale country, new game date and changed definition fail closed before touching canonical state", () => {
  const source = mapped();
  const review = preview(source);
  assert.throws(() => apply(review, { ...source, economy: { ...source.economy, gdpGrowth: 4 } }), /changed since/);
  assert.throws(() => apply(review, source, definitionOf(bound("gdp", "gdp"), unbound("other"))), /definition changed/);
  assert.throws(() => applyReviewedNationalStatsSourceReconciliation({ review, sheet: source,
    currentDefinition: definition, approval: "adopt-custom-as-native" }), /explicit/);
  assert.throws(() => applyReviewedNationalStatsSourceReconciliation({ review, sheet: source,
    currentDefinition: definition }), /explicit/);
});

test("P1B: one queued world transaction changes only the country sheet and appends a historical sample", () => {
  const source = mapped();
  const review = preview(source);
  const world = { countryStats: { [country]: source, France: mapped({ loyalty: 40 }) }, countryStatsHistory: {},
    wars: [{ id: "war1" }], projects: [{ id: "project1" }] };
  const original = structuredClone(world);
  const next = applyNationalStatsSourceReviewToWorld(world, review, definition, KEEP_NATIVE_DECISION);
  assert.deepEqual(world, original);
  assert.deepEqual(next.wars, world.wars);
  assert.deepEqual(next.projects, world.projects);
  assert.deepEqual(next.countryStats.France, world.countryStats.France);
  assert.equal(next.countryStats[country].statSourceReconciliations[0].legacyValue, 11e9);
  assert.ok(next.countryStatsHistory[country].length > 0);
  assert.throws(() => applyNationalStatsSourceReviewToWorld(next, review, definition, KEEP_NATIVE_DECISION), /changed since/);
  const reloaded = normalizeWorldState(JSON.parse(JSON.stringify(next)));
  assert.equal(reloaded.countryStats[country].statSourceReconciliations[0].legacyValue, 11e9);
  const undone = normalizeWorldState(JSON.parse(JSON.stringify(original)));
  assert.equal(undone.countryStats[country].statSourceReconciliations, undefined,
    "Undo-style restoration restores the old pre-decision state, without changing the original save");
});

test("P1B: numeric equality still requires explicit approval, and a second approval cannot replay old values", () => {
  const sheet = mapped({ gdp: 10e9, loyalty: 40 });
  const review = preview(sheet);
  assert.equal(review.canApply, true);
  const result = apply(review, sheet);
  assert.equal(result.statSourceReconciliations[0].legacyValue, 10e9);
  const duplicate = preview(result);
  assert.equal(duplicate.canApply, false);
  assert.deepEqual(duplicate.entries, []);
  assert.throws(() => apply(review, result), /changed since/);
});

test("P1B: corrupted archival records and a full archive refuse changes, never truncate evidence", () => {
  const sheet = mapped();
  assert.throws(() => normalizeCountryStatSheet({ ...sheet,
    statSourceReconciliations: [{ id: "x", legacyValue: 12 }] }), /Malformed national Stats reconciliation/);
  const review = preview(sheet);
  const archiveItem = { version: 1, id: "old", country, cardKey: "gdp", legacyKey: "gdp",
    nativeMetric: "gdp", legacyValue: 8e9, nativeValueAtReview: 10e9, date, round: 1,
    decision: KEEP_NATIVE_DECISION };
  const full = { ...sheet, statSourceReconciliations: Array.from({ length: MAX_STAT_SOURCE_RECONCILIATIONS },
    (_, index) => ({ ...archiveItem, id: "existing:" + index })) };
  const complete = preview(full);
  assert.equal(complete.canApply, false);
  assert.match(complete.blockers.join(" "), /archive is full/);
  assert.throws(() => apply(review, full), /changed since/);
});


test("P1B/P1C: identical country, date and sheet across two campaigns can never authorize a cross-save source mutation", () => {
  const sameSheet = mapped();
  const first = preview(sameSheet);
  const second = preview(sameSheet);
  assert.equal(first.expectedSheetSnapshot, second.expectedSheetSnapshot);
  assert.equal(first.date, second.date);
  const reviewed = { ...first, gameId: "game-A", gameUrl: "/api/runtime/json/game?active=game-A" };
  assert.doesNotThrow(() => assertNationalStatsReviewCampaign(reviewed, {
    activeGameId: "game-A", activeGameUrl: reviewed.gameUrl,
  }));
  assert.throws(() => assertNationalStatsReviewCampaign(reviewed, {
    activeGameId: "game-B", activeGameUrl: reviewed.gameUrl,
  }), /active campaign changed/);
  assert.throws(() => assertNationalStatsReviewCampaign(reviewed, {
    activeGameId: "game-A", activeGameUrl: "/api/runtime/json/game?active=game-B",
  }), /active campaign changed/);
  assert.throws(() => assertNationalStatsReviewCampaign({ ...reviewed, gameId: "" }, {
    activeGameId: "game-A", activeGameUrl: reviewed.gameUrl,
  }), /active campaign changed/);
});

test("G5M explicit monthly review archives original value and records annual source without promoting it",()=>{
 const definition=definitionOf(bound("gdpGrowthPerMonth","gdpGrowthMonthly","percentage"),unbound("loyalty"));
 const source=mapped({gdpGrowthPerMonth:.4,loyalty:70});
 const review=preview(source,definition);
 assert.equal(review.canApply,true);
 assert.equal(review.entries[0].legacyValue,.4);
 assert.equal(review.entries[0].nativeAnnualGrowthAtReview,2);
 assert.equal(review.entries[0].nativeValueAtReview,Math.expm1(Math.log1p(.02)/12)*100);
 const next=apply(review,source,definition);
 assert.equal(next.economy.gdpGrowth,2);
 assert.deepEqual(next.customStats,{loyalty:70});
 assert.equal(next.statSourceReconciliations[0].nativeAnnualGrowthAtReview,2);
 assert.deepEqual(normalizeCountryStatSheet(JSON.parse(JSON.stringify(next))),next);
 assert.equal(resolveNationalStatReading(definition.sections[0].stats[0],next).value,review.entries[0].nativeValueAtReview);
 const bad=structuredClone(next);bad.statSourceReconciliations[0].nativeAnnualGrowthAtReview=99;
 assert.throws(()=>normalizeCountryStatSheet(bad),/reconciliation archive/);
 assert.equal(preview({...source,economy:{...source.economy,gdpGrowth:undefined}},definition).canApply,false);
 assert.throws(()=>apply(review,{...source,economy:{...source.economy,gdpGrowth:3}},definition),/changed since the review/);
});

test("G5M approval cannot delete a legacy rate or stock used by a frozen campaign rule",()=>{
 const definition=definitionOf(bound("gdpGrowthPerMonth","gdpGrowthMonthly","percentage"),unbound("loyalty"));
 const sheet=mapped({gdpGrowthPerMonth:.4,loyalty:70});
 const growthRules=[{targetKey:"output",rateKey:"gdpGrowthPerMonth",period:"month"}];
 const review=preview(sheet,definition);
 assert.equal(review.canApply,true);
 const blocked=preview(sheet,definition,{growthRules});
 assert.equal(blocked.canApply,false);
 assert.match(blocked.blockers.join(" "),/frozen compound growth contract/);
 const world={countryStats:{[country]:sheet},customStatGrowthRules:growthRules};
 const original=structuredClone(world);
 assert.throws(()=>applyNationalStatsSourceReviewToWorld(world,review,definition,KEEP_NATIVE_DECISION),/no longer valid/);
 assert.deepEqual(world,original);
});

test("active Project benefit dependencies block archival at preview and queued approval", () => {
  const def = definitionOf(bound("gdpGrowthPerMonth", "gdpGrowthMonthly", "percentage"), unbound("loyalty"));
  const sheet = mapped({ gdpGrowthPerMonth: .4, loyalty: 70 });
  const review = preview(sheet, def);
  assert.equal(review.canApply, true);
  const effect = { type: "stat", stat: "customStats.gdpGrowthPerMonth", change: .1 };
  const project = { id: "p1", name: "Growth programme", ownerCode: country, status: "active",
    plan: { durationDays: 365, monthlyCost: 1, effects: [effect] } };
  const world = { countryStats: { [country]: sheet }, projects: [project] };
  const before = structuredClone(world);
  const blocked = preview(sheet, def, { projectWorld: world, projectHost: country });
  assert.equal(blocked.canApply, false);
  assert.match(blocked.blockers.join(" "), /Project.*benefit/);
  assert.throws(() => applyNationalStatsSourceReviewToWorld(world, review, def, KEEP_NATIVE_DECISION, { projectHost: country }), /no longer valid/);
  assert.deepEqual(world, before);

  for (const status of ["planning", "paused", "stalled"]) {
    const other = { ...world, projects: [{ ...project, status }] };
    assert.equal(preview(sheet, def, { projectWorld: other, projectHost: country }).canApply, false, status);
  }
  for (const status of ["complete", "cancelled", "failed"]) {
    const other = { ...world, projects: [{ ...project, status }] };
    assert.equal(preview(sheet, def, { projectWorld: other, projectHost: country }).canApply, true, status);
  }
  const programme = { ...project, effectsAppliedAt: date, established: true,
    plan: { ...project.plan, ongoing: true, effects: [effect], yields: [effect] } };
  assert.equal(preview(sheet, def, { projectWorld: { ...world, projects: [programme] } }).canApply, false);
  assert.equal(preview(sheet, def, { projectWorld: { ...world, projects: [{ ...programme, plan: { ...programme.plan, yields: [] } }] } }).canApply, true);
});

test("Project source dependencies follow target polity, canonical aliases and blank host ownership", () => {
  const effect = { type: "stat", stat: "customStats.gdp", change: 1e8 };
  const project = { id: "p", ownerCode: "France", status: "active", plan: { effects: [effect] } };
  const sheet = mapped();
  const world = { countryStats: { [country]: sheet }, polityOverrides: {
    [country]: { code: country, name: "Imperial Germany" },
  }, projects: [project] };
  const can = (p, host = country) => preview(sheet, definition, { projectWorld: { ...world, projects: [{ ...p, plan: { durationDays: 365, monthlyCost: 1, ...p.plan } }] }, projectHost: host }).canApply;
  assert.equal(can(project), true, "foreign-owned self effect is unrelated");
  assert.equal(can({ ...project, plan: { effects: [{ ...effect, country: "Imperial Germany" }] } }), false);
  assert.equal(can({ ...project, ownerCode: "" }), false);
  assert.equal(can({ ...project, ownerCode: "" }, "France"), true);
  assert.equal(can({ ...project, ownerCode: "" }, ""), false, "unresolved blank owner fails closed");
  assert.equal(can({ ...project, ownerCode: country, believedBy: "France" }), true, "belief is not real work");
  assert.equal(can({ ...project, ownerCode: country, plan: { effects: [{ ...effect, stat: "economy.gdp" }] } }), true, "native effect does not depend on legacy storage");
});

test("Treasury recovery archives only legacy cash, compares exact current private cents and preserves the ledger", () => {
  const def = definitionOf(bound("nationalTreasury", "treasuryCash"), unbound("loyalty"));
  const source = normalizeCountryStatSheet({ customStats: { nationalTreasury: 123, loyalty: 70 } });
  const world = normalizeWorldState({ countryStats: { [country]: source }, nationalTreasury: {
    version: 1, accountingUnit: "USD_2026_CENTS", accounts: [{
      owner: country, cashAsOfDate: date, liquidCashMinor: "90071992547409931234",
      source: { kind: "scenario", id: "scenario:cash" },
    }],
  } });
  const original = structuredClone(world);
  const review = preview(source, def, { projectWorld: world, projectHost: country });
  assert.equal(review.canApply, true);
  assert.equal(review.entries[0].nativeCashMinorAtReview, "90071992547409931234");
  for (const options of [{ shared: true }, { unseen: true }, { projectHost: "France" }, { date: "1912-01-02" }, { projectWorld: { ...world, activeInteractive: {} } }]) {
    const blocked = preview(source, def, { projectWorld: world, projectHost: country, ...options });
    assert.equal(blocked.canApply, false);
    assert.deepEqual(blocked.entries, []);
  }
  const changed = structuredClone(world);
  changed.nationalTreasury.accounts[0].liquidCashMinor = "90071992547409931235";
  assert.throws(() => applyNationalStatsSourceReviewToWorld(changed, review, def, KEEP_NATIVE_DECISION, { projectHost: country }), /no longer valid/);
  assert.throws(() => applyNationalStatsSourceReviewToWorld(world, review, def, KEEP_NATIVE_DECISION, { projectHost: country, unseen: true }), /no longer valid/);
  const next = applyNationalStatsSourceReviewToWorld(world, review, def, KEEP_NATIVE_DECISION, { projectHost: country });
  assert.deepEqual(world, original);
  assert.deepEqual(next.nationalTreasury, world.nationalTreasury);
  assert.deepEqual(next.countryStats[country].customStats, { loyalty: 70 });
  const archive = next.countryStats[country].statSourceReconciliations[0];
  assert.equal(archive.legacyValue, 123);
  assert.equal(archive.nativeMetric, "treasuryCash");
  assert.equal(Object.hasOwn(archive, "nativeValueAtReview"), false);
  assert.equal(Object.hasOwn(archive, "nativeCashMinorAtReview"), false);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).countryStats[country].statSourceReconciliations, [archive]);
  assert.throws(() => normalizeCountryStatSheet({ ...source, statSourceReconciliations: [{ ...archive, nativeValueAtReview: 123 }] }), /Malformed/);
});
