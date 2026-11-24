/*! Open Historia - scoped custom Stats assessment authority. AGPL-3.0-or-later. */
import { flattenStatSheetRows, normalizeCustomStatValues, readCustomStatNumber, statSheetKeys } from "../../runtime/statIndexDefinitions.js";
import { STATS_BACKEND_BOUNDS, STATS_BACKEND_KEYS, statsBackendFieldsOf, statsBackendPatch } from "../../runtime/statsBackend.js";
import { initialStatsBackendCalibrationError } from "../../runtime/statsBackendCalibration.js";

const record = value => value && typeof value === "object" && !Array.isArray(value);

// Native readiness and evidence-based reassessment are separate permissions.
// A missing baseline must never authorize rerolling already accepted values.
export const buildCustomStatsAssessment = ({ previous, definition, decision, fundingMode = "gdp-proxy" } = {}) => {
  const previousValues = normalizeCustomStatValues(previous?.customStats, definition, { partial: true });
  const previousBackend = statsBackendFieldsOf(previous);
  const requiredCustomKeys = statSheetKeys(definition).filter(key => !Object.hasOwn(previousValues, key));
  const nonmonetary = fundingMode === "nonmonetary";
  // Nonmonetary project funding does not override an explicit creator choice
  // to display a native monetary metric; no inference from labels or prose.
  const bound = new Set(flattenStatSheetRows(definition).map(row => row.nativeMetric));
  const needsGdp = !nonmonetary || ["gdp", "gdpPerCapita", "publicDebt", "budgetBalance"].some(key => bound.has(key));
  const nativeRequired = needsGdp ? ["population", "gdp"] : ["population"];
  const requiredBackendKeys = nativeRequired.filter(key => !Object.hasOwn(previousBackend, key));
  const refresh = ["changed-canonical-evidence", "authorized-hard-audit"].includes(decision?.reason);
  // A nonmonetary scenario does not need an invented dollar economy. Its
  // existing assessed monetary fields may still be updated on actual evidence.
  const applicable = needsGdp ? STATS_BACKEND_KEYS : STATS_BACKEND_KEYS.filter(key => key === "population" || Object.hasOwn(previousBackend, key));
  const backendKeys = requiredBackendKeys.length ? applicable.filter(key => !Object.hasOwn(previousBackend, key)) : refresh ? applicable : [];
  const customKeys = refresh ? statSheetKeys(definition) : requiredCustomKeys;
  return {
    previousValues, previousBackend, customKeys, requiredCustomKeys, backendKeys, requiredBackendKeys,
    needsStats: Boolean(customKeys.length || backendKeys.length),
  };
};

export const describeCustomStatsAssessment = plan => [
  "STAT ASSESSMENT AUTHORITY (native contract; omitted values remain unchanged):",
  "Independent custom fields allowed: " + (plan.customKeys.join(", ") || "none") + ". Required missing: " + (plan.requiredCustomKeys.join(", ") || "none") + ".",
  "Hidden backend fields allowed: " + (plan.backendKeys.join(", ") || "none") + ". Required missing: " + (plan.requiredBackendKeys.join(", ") || "none") + ".",
  "Fill required missing readings; otherwise return only materially changed authorized fields supported by new evidence. Do not repeat old values to fill a sheet.",
].join("\n");

// The same pure validator/patch builder serves tool-based manual assessment and
// the JSON batch refresh. Neither accepts unrequested keys or coerced zeroes.
export const readCustomStatsAssessment = (payload, plan, definition, {
  authoritativePopulation = null, comparableBackends = [], allowIntelligence = false,
} = {}) => {
  const fail = error => ({ error, patch: null });
  if (!record(payload)) return fail("Stats assessment must be an object.");
  const rootKeys = ["customStats", "backend", ...(allowIntelligence ? ["intelligenceService"] : [])];
  const unknown = Object.keys(payload).filter(key => !rootKeys.includes(key));
  if (unknown.length) return fail("Unexpected Stats assessment field(s): " + unknown.join(", "));
  for (const [key, allowed, required] of [
    ["customStats", plan.customKeys, plan.requiredCustomKeys],
    ["backend", plan.backendKeys, plan.requiredBackendKeys],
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
  return { error: "", patch: { ...(Object.keys(changedCustom).length ? { customStats: changedCustom } : {}), ...statsBackendPatch(changedBackend, { partial: true }) } };
};
