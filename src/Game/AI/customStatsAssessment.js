/*! Open Historia - scoped custom Stats assessment authority. AGPL-3.0-or-later. */
import { CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS, CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS, DEFAULT_STAT_INDEX_KEYS, MAX_STAT_INDICES, NATIONAL_NATIVE_METRICS, nativeStatOwnerMetric, flattenStatSheetRows, normalizeCustomStatValues, readCustomStatNumber, statSheetKeys } from "../../runtime/statIndexDefinitions.js";
import { resolveNationalStatReading } from "../../runtime/statsMetricBindings.js";
import { STATS_BACKEND_BOUNDS, STATS_BACKEND_KEYS, statsBackendFieldsOf, statsBackendPatch } from "../../runtime/statsBackend.js";
import { initialStatsBackendCalibrationError } from "../../runtime/statsBackendCalibration.js";
import { readStatMetricEvidence } from "../../runtime/statAssessmentReceipts.js";

const record = value => value && typeof value === "object" && !Array.isArray(value);

// Native readiness and evidence-based reassessment are separate permissions.
// A missing baseline must never authorize rerolling already accepted values.
export const buildCustomStatsAssessment = ({ previous, definition, decision, fundingMode = "gdp-proxy", growthRules = [] } = {}) => {
  const previousValues = normalizeCustomStatValues(previous?.customStats, definition, { partial: true });
  const previousBackend = statsBackendFieldsOf(previous);
  const requiredCustomKeys = statSheetKeys(definition).filter(key => !Object.hasOwn(previousValues, key));
  const nonmonetary = fundingMode === "nonmonetary";
  // Nonmonetary project funding does not override an explicit creator choice
  // to display a native monetary metric; no inference from labels or prose.
  const bound = new Set(flattenStatSheetRows(definition).map(row => nativeStatOwnerMetric(row.nativeMetric)));
  const needsGdp = !nonmonetary || ["gdp", "gdpPerCapita", "gdpGrowth", "publicDebt", "budgetBalance"].some(key => bound.has(key));
  const nativeRequired = needsGdp ? ["population", "gdp"] : ["population"];
  const requiredBackendKeys = nativeRequired.filter(key => !Object.hasOwn(previousBackend, key));
  const refresh = ["changed-canonical-evidence", "authorized-hard-audit"].includes(decision?.reason);
  // A nonmonetary scenario does not need an invented dollar economy. Its
  // existing assessed monetary fields may still be updated on actual evidence.
  const applicable = needsGdp ? STATS_BACKEND_KEYS : STATS_BACKEND_KEYS.filter(key => key === "population" || Object.hasOwn(previousBackend, key));
  const backendKeys = requiredBackendKeys.length ? applicable.filter(key => !Object.hasOwn(previousBackend, key)) : refresh ? [...applicable] : [];
  const growthTargets = growthRules.map(rule => rule.targetKey).filter(key => statSheetKeys(definition).includes(key));
  const growthDriverBounds = Object.fromEntries(growthRules
    .filter(rule => Number.isFinite(rule.rateMinimum) && Number.isFinite(rule.rateMaximum))
    .map(rule => [rule.rateKey, [rule.rateMinimum, rule.rateMaximum]]));
  // The native clock already advanced existing linked stocks. Ordinary
  // assessments may change drivers, not re-estimate the stock a second time.
  const customKeys = refresh ? statSheetKeys(definition).filter(key => decision?.reason === "authorized-hard-audit" || !growthTargets.includes(key) || requiredCustomKeys.includes(key)) : requiredCustomKeys;
  const attempted = new Set(previous?.continuity?.customNativeAssessmentKeys ?? []);
  const boundRows = flattenStatSheetRows(definition).filter(row => CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS.includes(nativeStatOwnerMetric(row.nativeMetric)));
  const blocked = new Set(boundRows.filter(row => resolveNationalStatReading(row, previous).status === "review-required").map(row => nativeStatOwnerMetric(row.nativeMetric)));
  const optional = [...new Set(boundRows.map(row => nativeStatOwnerMetric(row.nativeMetric)))].filter(key => !blocked.has(key));
  const priorIndexKeys = previous?.indexKeys ?? DEFAULT_STAT_INDEX_KEYS;
  const availableIndexKeys = [...priorIndexKeys];
  const previousNativeReadings = {};
  const nativeReadingKeys = [];
  const optionalAttemptKeys = [];
  for (const key of optional) {
    const metric = NATIONAL_NATIVE_METRICS[key];
    const current = metric.path.reduce((node, part) => node?.[part], previous);
    const known = typeof current === "number" && Number.isFinite(current);
    if (known) previousNativeReadings[key] = current;
    const repair = !known && !attempted.has(key);
    const mayAssess = repair || (refresh && (!requiredBackendKeys.length || !known));
    if (!mayAssess) continue;
    if (metric.path[0] === "indices" && !availableIndexKeys.includes(key)) {
      // Preserve existing explicit index contracts. Extend only for an explicitly
      // bound metric, without displacing an existing key or exceeding its cap.
      if (availableIndexKeys.length >= MAX_STAT_INDICES || availableIndexKeys.some(other => other.toLowerCase() === key.toLowerCase())) continue;
      availableIndexKeys.push(key);
    }
    if (CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS.includes(key)) nativeReadingKeys.push(key);
    else if (!backendKeys.includes(key)) backendKeys.push(key);
    if (!known) optionalAttemptKeys.push(key);
  }
  return {
    previousValues, previousBackend, customKeys, requiredCustomKeys, backendKeys, requiredBackendKeys,
    previousNativeReadings, nativeReadingKeys, optionalAttemptKeys, priorIndexKeys,
    ...(growthTargets.length ? { growthTargets } : {}),
    ...(Object.keys(growthDriverBounds).length ? { growthDriverBounds } : {}),
    needsStats: Boolean(customKeys.length || backendKeys.length || nativeReadingKeys.length),
  };
};

// Record assessment coverage, never manufacture a value for an omitted optional
// reading. Only called by the native writer after the assessment is accepted.
export const customNativeAssessmentContinuity = (plan, previous) => {
  if (!plan.optionalAttemptKeys?.length) return {};
  return { customNativeAssessmentKeys: [...new Set([...(previous?.continuity?.customNativeAssessmentKeys ?? []), ...plan.optionalAttemptKeys])].sort() };
};

export const describeCustomStatsAssessment = plan => [
  "STAT ASSESSMENT AUTHORITY (native contract; omitted values remain unchanged):",
  "Independent custom fields allowed: " + (plan.customKeys.join(", ") || "none") + ". Required missing: " + (plan.requiredCustomKeys.join(", ") || "none") + ".",
  "Hidden backend fields allowed: " + (plan.backendKeys.join(", ") || "none") + ". Required missing: " + (plan.requiredBackendKeys.join(", ") || "none") + ".",
  ...(plan.nativeReadingKeys?.length ? [
    "Optional nativeReadings keys: " + plan.nativeReadingKeys.join(", ") + ". Use these canonical metric IDs, not presentation aliases. Known values: " + JSON.stringify(plan.previousNativeReadings),
    "Only supply evidence-supported native readings. Growth rates are annual percentages. Omission leaves an unknown field unknown; zero means a real assessed zero.",
  ] : []),
  ...(plan.growthTargets?.length ? ["Native elapsed-time stock targets: " + plan.growthTargets.join(", ") + ". The clock has already applied elapsed compound growth. Only missing baselines or explicitly authorized hard audits may replace these targets in this assessment; exceptional absolute changes belong to dated events."] : []),
  ...(Object.keys(plan.growthDriverBounds ?? {}).length ? ["Frozen campaign growth-driver bounds: " + JSON.stringify(plan.growthDriverBounds) + ". These continue to apply even if the scenario display definition is edited."] : []),
  "Fill required missing readings; otherwise return only materially changed authorized fields supported by new evidence. Do not repeat old values to fill a sheet.",
].join("\n");

// The same pure validator/patch builder serves tool-based manual assessment and
// the JSON batch refresh. Neither accepts unrequested keys or coerced zeroes.
export const readCustomStatsAssessment = (payload, plan, definition, {
  authoritativePopulation = null, comparableBackends = [], allowIntelligence = false, evidence = [],
} = {}) => {
  const fail = error => ({ error, patch: null });
  if (!record(payload)) return fail("Stats assessment must be an object.");
  const rootKeys = ["customStats", "backend", "nativeReadings", ...(evidence.length ? ["metricEvidence"] : []), ...(allowIntelligence ? ["intelligenceService"] : [])];
  const unknown = Object.keys(payload).filter(key => !rootKeys.includes(key));
  if (unknown.length) return fail("Unexpected Stats assessment field(s): " + unknown.join(", "));
  for (const [key, allowed, required] of [
    ["customStats", plan.customKeys, plan.requiredCustomKeys],
    ["backend", plan.backendKeys, plan.requiredBackendKeys],
    ["nativeReadings", plan.nativeReadingKeys ?? [], []],
  ]) {
    const raw = payload[key];
    if (raw !== undefined && !allowed.length) return fail(key + " is not authorized for this assessment.");
    if (raw !== undefined && !record(raw)) return fail(key + " must be an object.");
    const extra = Object.keys(raw ?? {}).filter(name => !allowed.includes(name));
    if (extra.length) return fail(key + " has unauthorized field(s): " + extra.join(", "));
    const missing = required.filter(name => !Object.hasOwn(raw ?? {}, name));
    if (missing.length) return fail(key + " missing required field(s): " + missing.join(", "));
  }
  const custom = normalizeCustomStatValues(payload.customStats, definition, { partial: true });
  const rows = new Map(flattenStatSheetRows(definition).map(row => [row.key, row]));
  for (const [key, raw] of Object.entries(payload.customStats ?? {})) {
    const n = readCustomStatNumber(raw), row = rows.get(key);
    if (n === null || !row || !Object.hasOwn(custom, key)) return fail("customStats." + key + " is not a valid number.");
    if (Number.isFinite(row.minimum) && n < row.minimum || Number.isFinite(row.maximum) && n > row.maximum) return fail("customStats." + key + " is outside its scenario range.");
    const frozenBounds = Object.hasOwn(plan.growthDriverBounds ?? {}, key) ? plan.growthDriverBounds[key] : null;
    if (frozenBounds && (n < frozenBounds[0] || n > frozenBounds[1] || custom[key] < frozenBounds[0] || custom[key] > frozenBounds[1])) return fail("customStats." + key + " is outside its frozen campaign growth range.");
  }
  const proposed = {};
  for (const [key, raw] of Object.entries(payload.backend ?? {})) {
    const n = readCustomStatNumber(raw);
    const [least, most] = STATS_BACKEND_BOUNDS[key];
    if (n === null || n < least || n > most) return fail("backend." + key + " is outside its native numeric range.");
    proposed[key] = n;
  }
  // Validate NEW GDP against the actual retained or proposed population.
  // An established GDP (even a suspect legacy value) is not recalibrated here.
  const prior = plan.previousBackend;
  if (!Object.hasOwn(prior, "gdp") && Object.hasOwn(proposed, "gdp")) {
    const error = initialStatsBackendCalibrationError({ population: proposed.population ?? prior.population, gdp: proposed.gdp }, {
      authoritativePopulation: Object.hasOwn(prior, "population") ? null : authoritativePopulation,
      comparableBackends,
    });
    if (error) return fail(error);
  } else if (!Object.hasOwn(prior, "population") && Object.hasOwn(proposed, "population")) {
    const error = initialStatsBackendCalibrationError({ population: proposed.population }, { authoritativePopulation, allowPopulationOnly: true });
    if (error) return fail(error);
  }
  // A provider may repeat a known reading. This is not a new baseline and
  // must not reset native fractional progression carries on a no-op.
  const changedCustom = Object.fromEntries(Object.entries(custom).filter(([key, value]) => plan.previousValues[key] !== value));
  const changedBackend = Object.fromEntries(Object.entries(proposed).filter(([key, value]) => prior[key] !== (key === "population" ? Math.round(value) : value)
    || key === "gdp" && Object.hasOwn(proposed, "population") && Math.round(proposed.population) !== prior.population));
  const patch = { ...(Object.keys(changedCustom).length ? { customStats: changedCustom } : {}), ...statsBackendPatch(changedBackend, { partial: true }) };
  const indexKeys = [...(plan.priorIndexKeys ?? DEFAULT_STAT_INDEX_KEYS)];
  for (const [key, raw] of Object.entries(payload.nativeReadings ?? {})) {
    const metric = NATIONAL_NATIVE_METRICS[key];
    const n = readCustomStatNumber(raw);
    if (!metric || !CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS.includes(key) || n === null || n < metric.minimum || n > metric.maximum) return fail("nativeReadings." + key + " is outside its native numeric range.");
    const value = metric.kind === "index" ? Math.round(n) : key === "annualPopulationGrowth" ? Math.round(n * 10000) / 10000 : n;
    if (plan.previousNativeReadings?.[key] === value) continue;
    const [root, field] = metric.path;
    if (field) patch[root] = { ...(patch[root] ?? {}), [field]: value };
    else patch[root] = value;
    if (root === "indices" && !indexKeys.includes(key)) indexKeys.push(key);
  }
  if (indexKeys.length > MAX_STAT_INDICES) return fail("Native index contract capacity exceeded.");
  if (indexKeys.length !== (plan.priorIndexKeys ?? DEFAULT_STAT_INDEX_KEYS).length) patch.indexKeys = indexKeys;
  const before = { ...statsBackendPatch(prior, { partial: true }), customStats: plan.previousValues };
  for (const [key, value] of Object.entries(plan.previousNativeReadings ?? {})) {
    const [root, field] = NATIONAL_NATIVE_METRICS[key].path;
    if (field) before[root] = { ...(before[root] ?? {}), [field]: value };
    else before[root] = value;
  }
  const citations = readStatMetricEvidence(payload.metricEvidence, patch, before, evidence);
  if (citations.error) return fail(citations.error);
  return { error: "", patch, ...(citations.metricEvidence === undefined ? {} : { metricEvidence: citations.metricEvidence }) };
};
