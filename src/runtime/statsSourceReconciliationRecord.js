/*! Open Historia — lossless national Stats source-ownership review records. */
import { isGameDate } from "./gameDates.js";
import { NATIONAL_NATIVE_METRICS, STAT_INDEX_KEY_PATTERN, projectNativeStatValue } from "./statIndexDefinitions.js";

export const STAT_SOURCE_RECONCILIATION_VERSION = 1;
export const MAX_STAT_SOURCE_RECONCILIATIONS = 120;
export const KEEP_NATIVE_DECISION = "retain-native-and-archive-legacy";

const record = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const matchesMonthlyProjection = entry => {
  const projected = projectNativeStatValue(entry.nativeMetric, entry.nativeAnnualGrowthAtReview);
  // Persist the exact original readings; tolerate only floating-point library
  // rounding differences between browser engines when reopening the archive.
  return projected !== null && Math.abs(projected - entry.nativeValueAtReview)
    <= 16 * Number.EPSILON * Math.max(1, Math.abs(projected));
};

/**
 * Canonical, lossless archival records. Never silently truncate, coerce,
 * coalesce or drop malformed migration evidence: doing so would make the
 * author's original values disappear on save/reload or Undo.
 */
export const normalizeStatSourceReconciliations = (value) => {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new Error("National Stats reconciliation archive must be an array.");
  if (value.length > MAX_STAT_SOURCE_RECONCILIATIONS) {
    throw new Error("National Stats reconciliation archive exceeds its fixed safe capacity.");
  }
  const ids = new Set();
  const result = [];
  for (const entry of value) {
    if (!record(entry) || entry.version !== STAT_SOURCE_RECONCILIATION_VERSION
        || entry.decision !== KEEP_NATIVE_DECISION
        || typeof entry.id !== "string" || !/^[A-Za-z0-9:._-]{1,180}$/.test(entry.id)
        || ids.has(entry.id)
        || typeof entry.country !== "string" || !entry.country.trim() || entry.country.length > 160
        || typeof entry.legacyKey !== "string" || !STAT_INDEX_KEY_PATTERN.test(entry.legacyKey)
        || typeof entry.cardKey !== "string" || !STAT_INDEX_KEY_PATTERN.test(entry.cardKey)
        || typeof entry.nativeMetric !== "string" || !Object.hasOwn(NATIONAL_NATIVE_METRICS, entry.nativeMetric)
        || (NATIONAL_NATIVE_METRICS[entry.nativeMetric].presentationOnly && !["intelligenceService", "militaryPower", "militaryReadiness", "treasuryCash"].includes(entry.nativeMetric))
        || (["intelligenceService", "militaryReadiness"].includes(entry.nativeMetric) && (!Number.isInteger(entry.nativeValueAtReview) || entry.nativeValueAtReview < 0 || entry.nativeValueAtReview > 100))
        || (entry.nativeMetric === "militaryPower" && entry.nativeValueAtReview < 0)
        || !finite(entry.legacyValue)
        || (entry.nativeMetric === "treasuryCash" ? Object.hasOwn(entry, "nativeValueAtReview") : !finite(entry.nativeValueAtReview))
        || Object.hasOwn(entry, "nativeCashMinorAtReview") || Object.hasOwn(entry, "nativeCashSourceAtReview")
        || (entry.nativeMetric === "gdpGrowthMonthly"
          ? !matchesMonthlyProjection(entry)
          : Object.hasOwn(entry, "nativeAnnualGrowthAtReview"))
        || !isGameDate(entry.date)
        || !Number.isSafeInteger(entry.round) || entry.round < 0
    ) {
      throw new Error("Malformed national Stats reconciliation archive record; refusing to discard evidence.");
    }
    ids.add(entry.id);
    result.push({
      version: STAT_SOURCE_RECONCILIATION_VERSION,
      id: entry.id,
      country: entry.country.trim(),
      cardKey: entry.cardKey,
      legacyKey: entry.legacyKey,
      nativeMetric: entry.nativeMetric,
      legacyValue: entry.legacyValue,
      ...(entry.nativeMetric === "treasuryCash" ? {} : { nativeValueAtReview: entry.nativeValueAtReview }),
      ...(entry.nativeMetric === "gdpGrowthMonthly" ? { nativeAnnualGrowthAtReview: entry.nativeAnnualGrowthAtReview } : {}),
      date: entry.date,
      round: entry.round,
      decision: KEEP_NATIVE_DECISION,
    });
  }
  return result.length ? result : undefined;
};
