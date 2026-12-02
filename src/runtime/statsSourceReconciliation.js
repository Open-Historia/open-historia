/*! Open Historia — explicitly approved, lossless migration of national Stats display ownership. */
import { isGameDate } from "./gameDates.js";
import { nationalTreasuryView } from "./nationalTreasuryView.js";
import { normalizeNationalTreasury } from "./nationalTreasury.js";
import { ratedIntelligenceOf } from "./spycraft.js";
import { militaryPower } from "./militaryPower.js";
import { militaryReadinessOf } from "./militaryStats.js";
import { normalizeCountryStatSheet, appendCountryStatHistorySample } from "./countryStats.js";
import { NATIONAL_NATIVE_METRICS, normalizeStatSheetDefinition, projectNativeStatValue } from "./statIndexDefinitions.js";
import { nationalStatsAuthoringContract, assertNoLegacyNativeStatCopies } from "./statsMetricBindings.js";
import { isProjectOpen, isBelief } from "./projects.js";
import { normalizeProjectPlan, projectFundingMode } from "./projectEngine.js";
import { buildOwnerAliasMap, createOwnerResolver, ownerIdentityKey } from "./ownerNames.js";
import {
  KEEP_NATIVE_DECISION,
  MAX_STAT_SOURCE_RECONCILIATIONS,
  STAT_SOURCE_RECONCILIATION_VERSION,
} from "./statsSourceReconciliationRecord.js";

const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj ?? {}, key);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const snapshot = (sheet) => JSON.stringify(normalizeCountryStatSheet(sheet));
const nativeValue = (sheet, id) => NATIONAL_NATIVE_METRICS[id].path?.reduce((obj, part) => obj?.[part], sheet);

// Only the current, fully revealed, private national cash source may be
// retained. The review holds the exact minor amount transiently; the Stats
// archive must never become another store of the private cash balance.
const treasuryReviewEvidence = ({ world, country, host, date, shared, unseen }) => {
  if (!world || !host || shared || unseen || world.activeInteractive || projectFundingMode(world) !== "gdp-proxy") return null;
  const resolveOwner = createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
  if (resolveOwner(country) !== resolveOwner(host)) return null;
  const nationalTreasury = normalizeNationalTreasury(world.nationalTreasury, { resolveOwner, projectFinance: world.projectFinance });
  if (!nationalTreasury) return null;
  const view = nationalTreasuryView({ ...world, nationalTreasury }, { country: host, gameDate: date }, { target: country, shared });
  if (!["opening", "settled"].includes(view.status) || view.asOfDate !== date) return null;
  return { nativeCashMinorAtReview: String(view.liquidCashMinor), nativeCashSourceAtReview: view.source };
};

// Existing contracts may target an independent reading in additive units.
// Archiving that source cannot silently convert their approved benefits into
// native effects (GDP uses relative percent; monthly growth is a projection).
const liveProjectStatKeys = (world, country, host) => {
  const keys = new Set();
  const resolve = createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
  const reviewed = ownerIdentityKey(resolve(country));
  for (const project of Array.isArray(world?.projects) ? world.projects : []) {
    if (!isProjectOpen(project) || isBelief(project) || !project?.plan) continue;
    const plan = normalizeProjectPlan(project.plan);
    if (!plan) continue;
    const remaining = [
      ...(project.effectsAppliedAt ? [] : plan.effects),
      ...(plan.ongoing ? plan.yields || [] : []),
    ];
    for (const effect of remaining) {
      if (effect.type !== "stat" || !effect.stat.startsWith("customStats.")) continue;
      const target = ownerIdentityKey(resolve(effect.country || project.ownerCode || host));
      // A blank legacy owner means the game host; without that identity we
      // cannot certify that removing the reading is safe.
      if (!target || target === reviewed) keys.add(effect.stat.slice("customStats.".length));
    }
  }
  return keys;
};

/**
 * Read-only preview. A game's countryStats are NOT the scenario's stats.json
 * definition. This review is for one canonical campaign polity only.
 * No decision is inferred from equal, rounded, or converted amounts.
 */
export const previewNationalStatsSourceReconciliation = ({
  definition: sourceDefinition, country, sheet: sourceSheet, date, round, growthRules = [], projectWorld = null, projectHost = "", shared = false, unseen = false,
} = {}) => {
  if (typeof country !== "string" || !country.trim() || country.length > 160
      || !isGameDate(date) || !Number.isSafeInteger(round) || round < 0) {
    throw new Error("Stats source review requires a stable country identity, game date and round.");
  }
  const definition = normalizeStatSheetDefinition(sourceDefinition, { fallbackStandard: false });
  if (!definition.custom) throw new Error("Only a scenario's custom Stats sheet can have source binding conflicts.");
  const sheet = normalizeCountryStatSheet(sourceSheet);
  if (!sheet) throw new Error("The canonical country Stats sheet does not exist.");
  const contract = nationalStatsAuthoringContract(definition);
  const independent = new Set(contract.customKeys);
  const frozenGrowthKeys = new Set(growthRules.flatMap(rule => [rule.targetKey, rule.rateKey]));
  const projectStatKeys = liveProjectStatKeys(projectWorld, country, projectHost);
  const reviewKeys = new Map();
  const blockers = [];
  const warnings = [];

  for (const { key: cardKey, nativeMetric } of contract.boundRows) {
    for (const legacyKey of new Set([cardKey, nativeMetric])) {
      if (!own(sheet.customStats, legacyKey)) continue;
      const old = reviewKeys.get(legacyKey);
      if (old && old.nativeMetric !== nativeMetric) {
        blockers.push(`Legacy key ${legacyKey} is referenced by incompatible native sources.`);
        continue;
      }
      if (frozenGrowthKeys.has(legacyKey)) {
        blockers.push(`Legacy key ${legacyKey} is required by this campaign's frozen compound growth contract. The rule cannot be migrated by a source review.`);
        continue;
      }
      if (projectStatKeys.has(legacyKey)) {
        blockers.push(`Legacy key ${legacyKey} is required by an active Project benefit. Resolve that Project's existing plan before archiving its source.`);
        continue;
      }
      if (independent.has(legacyKey)) {
        blockers.push(`Legacy key ${legacyKey} still belongs to an independently authored scenario metric. Redefine that metric before migration.`);
        continue;
      }
      if (nativeMetric === "treasuryCash") {
        const evidence = treasuryReviewEvidence({ world: projectWorld, country, host: projectHost, date, shared, unseen });
        if (!evidence || !finite(sheet.customStats[legacyKey])) {
          blockers.push("Native source treasuryCash has no authoritative value for " + country + ".");
          continue;
        }
        if (!old) reviewKeys.set(legacyKey, { legacyKey, cardKey, nativeMetric, legacyValue: sheet.customStats[legacyKey], ...evidence });
        continue;
      }
      const rawNative = nativeMetric === "intelligenceService" ? ratedIntelligenceOf(projectWorld, country)
        : nativeMetric === "militaryReadiness" ? militaryReadinessOf(projectWorld, country)
        : nativeMetric === "militaryPower" ? militaryPower(projectWorld, country)
          : nativeValue(sheet, nativeMetric);
      const currentNative = projectNativeStatValue(nativeMetric, rawNative);
      if (!finite(currentNative) || (nativeMetric === "militaryPower" && currentNative < 0)) {
        blockers.push(`Native source ${nativeMetric} has no authoritative value for ${country}.`);
        continue;
      }
      // Numeric GDP/population in mapped nations derive from the component
      // ledger. An isolated hidden backend cannot be promoted to a trusted
      // native economic baseline just by clicking "retain native".
      if (["gdp", "gdpPerCapita", "totalPopulation"].includes(nativeMetric)
          && sheet.territorialScope !== "nonterritorial"
          && (!Array.isArray(sheet.territorialComponents) || sheet.territorialComponents.length === 0)) {
        blockers.push(`Native ${nativeMetric} lacks a mapped territorial component baseline. Calibrate the native source before choosing it.`);
        continue;
      }
      const legacyValue = sheet.customStats[legacyKey];
      if (!finite(legacyValue)) {
        blockers.push(`Legacy source ${legacyKey} is not a finite canonical measurement.`);
        continue;
      }
      if (currentNative !== legacyValue) {
        const larger = Math.max(Math.abs(currentNative), Math.abs(legacyValue));
        const smaller = Math.min(Math.abs(currentNative), Math.abs(legacyValue));
        if (larger > 0 && (smaller === 0 || larger / smaller > 100)) {
          warnings.push(`Large discrepancy: ${legacyKey}=${legacyValue}, native ${nativeMetric}=${currentNative}. No numeric conversion will be inferred.`);
        }
      }
      if (!old) reviewKeys.set(legacyKey, { legacyKey, cardKey, nativeMetric, legacyValue, nativeValueAtReview: currentNative,
        ...(nativeMetric === "gdpGrowthMonthly" ? { nativeAnnualGrowthAtReview: rawNative } : {}) });
    }
  }

  const entries = [...reviewKeys.values()];
  if (entries.length && (sheet.statSourceReconciliations?.length ?? 0) + entries.length > MAX_STAT_SOURCE_RECONCILIATIONS) {
    blockers.push("The lossless national Stats source archive is full; refusing to drop older readings.");
  }
  return {
    version: STAT_SOURCE_RECONCILIATION_VERSION,
    country: country.trim(), date, round,
    definition,
    expectedSheetSnapshot: snapshot(sheet),
    entries, blockers: [...new Set(blockers)], warnings: [...new Set(warnings)],
    canApply: entries.length > 0 && blockers.length === 0,
  };
};

/**
 * Only explicit keep-native approval is supported. "Adopt custom as native"
 * requires an independent map-aware economic recalibration; applying that here
 * would overwrite authoritative territorial GDP/population.
 */
export const applyReviewedNationalStatsSourceReconciliation = ({
  review, sheet: currentSheet, currentDefinition, approval, growthRules = [], projectWorld = null, projectHost = "", shared = false, unseen = false,
} = {}) => {
  if (approval !== KEEP_NATIVE_DECISION) {
    throw new Error("Stats migration needs explicit retain-native-and-archive-legacy approval.");
  }
  if (!review || review.version !== STAT_SOURCE_RECONCILIATION_VERSION || !review.canApply || !review.entries?.length) {
    throw new Error("No approved and unblocked national Stats source review.");
  }
  const normalized = normalizeCountryStatSheet(currentSheet);
  if (!normalized || snapshot(normalized) !== review.expectedSheetSnapshot) {
    throw new Error("Country Stats changed since the review; refresh and approve a new preview.");
  }
  const refreshedDefinition = normalizeStatSheetDefinition(currentDefinition, { fallbackStandard: false });
  if (JSON.stringify(refreshedDefinition) !== JSON.stringify(review.definition)) {
    throw new Error("The scenario Statistics definition changed since the review; re-open the review.");
  }
  const fresh = previewNationalStatsSourceReconciliation({
    definition: refreshedDefinition, country: review.country, sheet: normalized, date: review.date, round: review.round, growthRules, projectWorld, projectHost, shared, unseen,
  });
  if (!fresh.canApply || JSON.stringify(fresh.entries) !== JSON.stringify(review.entries)) {
    throw new Error("The source review is no longer valid; no change was saved.");
  }
  const previousArchive = normalized.statSourceReconciliations || [];
  const archivalRecords = fresh.entries.map((entry, index) => ({
    version: STAT_SOURCE_RECONCILIATION_VERSION,
    id: `nsr1:${review.date}:${review.round}:${entry.nativeMetric}:${entry.legacyKey}:${previousArchive.length + index}`,
    country: review.country, cardKey: entry.cardKey, legacyKey: entry.legacyKey,
    nativeMetric: entry.nativeMetric, legacyValue: entry.legacyValue,
    ...(entry.nativeMetric === "treasuryCash" ? {} : { nativeValueAtReview: entry.nativeValueAtReview }),
    ...(entry.nativeMetric === "gdpGrowthMonthly" ? { nativeAnnualGrowthAtReview: entry.nativeAnnualGrowthAtReview } : {}),
    date: review.date, round: review.round, decision: KEEP_NATIVE_DECISION,
  }));
  const nextCustom = { ...(normalized.customStats || {}) };
  for (const entry of fresh.entries) delete nextCustom[entry.legacyKey];
  const next = normalizeCountryStatSheet({
    ...normalized,
    ...(Object.keys(nextCustom).length ? { customStats: nextCustom } : { customStats: undefined }),
    statSourceReconciliations: [...previousArchive, ...archivalRecords],
  });
  assertNoLegacyNativeStatCopies(refreshedDefinition, next);
  if ((next.statSourceReconciliations?.length ?? 0) !== previousArchive.length + archivalRecords.length) {
    throw new Error("Lossless source migration failed archive-integrity validation.");
  }
  return next;
};

/**
 * Pure world-level transaction for the existing queued mutateWorldState seam.
 * Never operate on a name lookup, unknown country, or stale preview. Preserve
 * every other world field and country unchanged, including historical samples.
 */
export const applyNationalStatsSourceReviewToWorld = (world, review, currentDefinition, approval, { projectHost = "", shared = false, unseen = false } = {}) => {
  if (!world || !own(world.countryStats, review?.country)) {
    throw new Error("The reviewed country no longer exists at its stable campaign identity.");
  }
  const revisedSheet = applyReviewedNationalStatsSourceReconciliation({
    review, sheet: world.countryStats[review.country], currentDefinition, approval,
    growthRules: world.customStatGrowthRules ?? [], projectWorld: world, projectHost, shared, unseen,
  });
  return {
    ...world,
    countryStats: { ...world.countryStats, [review.country]: revisedSheet },
    countryStatsHistory: appendCountryStatHistorySample(
      world.countryStatsHistory, review.country, revisedSheet, { date: review.date, round: review.round },
    ),
  };
};

/**
 * A country, date and identical data snapshot do NOT identify the campaign:
 * fresh games created from one scenario often start with identical countries
 * and figures. This invariant belongs to the source approval boundary, not
 * to React and not to a heuristic using the country display name.
 */
export const assertNationalStatsReviewCampaign = (review, {
  activeGameId = "",
  activeGameUrl = "",
} = {}) => {
  const reviewedId = String(review?.gameId || "");
  const reviewedUrl = String(review?.gameUrl || "");
  if (!reviewedId || !reviewedUrl
      || reviewedId !== String(activeGameId || "")
      || reviewedUrl !== String(activeGameUrl || "")) {
    throw new Error("The active campaign changed since this source review. Reopen its Statistics before approving.");
  }
};
