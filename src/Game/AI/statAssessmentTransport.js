/*! Open Historia - lossless Stats assessment transport compatibility. */
import { MAX_STAT_METRIC_EVIDENCE } from "../../runtime/statAssessmentReceipts.js";
import { STATS_BACKEND_KEYS } from "../../runtime/statsBackend.js";
import { CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS } from "../../runtime/statIndexDefinitions.js";

// A provider can spell an exact numbered citation as "metric: [1, 2]".
// Decode that representation only; the original strict reader still checks
// every identifier, ordinal, bound, uniqueness and changed-reading condition.
export const decodeMetricEvidenceTransport = raw => {
  if (!Array.isArray(raw) || raw.length > MAX_STAT_METRIC_EVIDENCE) return raw;
  return raw.map(row => {
    if (typeof row !== "string" || row.length > 2048) return row;
    const match = /^([A-Za-z0-9_.-]+):\s*(\[[0-9,\s]*\])$/.exec(row);
    if (!match) return row;
    try { return { metric: match[1], events: JSON.parse(match[2]) }; }
    catch { return row; }
  });
};

const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// Recover the flat form of an explicitly authorized custom assessment. The
// native owners remain separate. A partial cluster containing a key that can
// also name a native owner is ambiguous; only the full explicitly requested
// custom field set with a distinct custom identifier establishes its shape.
// Never move a field into backend/nativeReadings or fill a missing baseline.
export const decodeFlatCustomAssessment = (payload, plan, { allowIntelligence = false } = {}) => {
  if (!record(payload) || !Array.isArray(plan?.customKeys) || !plan.customKeys.length
      || Object.hasOwn(payload, "customStats")) return payload;
  const authorized = new Set(plan.customKeys);
  const metadata = new Set(["backend", "nativeReadings", "metricEvidence"]);
  if (allowIntelligence && record(payload.intelligenceService)) metadata.add("intelligenceService");
  const fields = Object.keys(payload).filter(key => !metadata.has(key));
  if (!fields.length || fields.some(key => !authorized.has(key)
      || key === "patch" || key === "countryStatSheet")) return payload;
  const nativeNames = new Set([...STATS_BACKEND_KEYS, ...CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS]);
  if (allowIntelligence) nativeNames.add("intelligenceService");
  if (fields.some(key => nativeNames.has(key))
      && (fields.length !== authorized.size || !fields.some(key => !nativeNames.has(key)))) return payload;
  const customStats = Object.fromEntries(fields.map(key => [key, payload[key]]));
  return { ...Object.fromEntries(Object.entries(payload).filter(([key]) => metadata.has(key))), customStats };
};
