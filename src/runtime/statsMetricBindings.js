/*! Open Historia - read-only, single-owner national Statistics presentation bindings. */
import { NATIONAL_NATIVE_METRICS, normalizeStatSheetDefinition, projectNativeStatValue, readCompositionValue, compositionDenominatorStat, compositionHasDenominator } from "./statIndexDefinitions.js";

const own = (object, key) => Object.prototype.hasOwnProperty.call(object ?? {}, key);
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const nativeAt = (sheet, path) => path.reduce((object, segment) => object?.[segment], sheet);

/**
 * A presentation definition is not a list of writable customStats fields.
 * An explicit native card has an existing canonical owner, even when its
 * display key is entirely different from the native metric's identity.
 * Legacy definitions (no nativeMetric) retain the exact prior key list.
 */
export const nationalStatsAuthoringContract = (definitionInput) => {
  const definition = normalizeStatSheetDefinition(definitionInput, { fallbackStandard: false });
  if (!definition.custom) return { custom: false, customKeys: [], boundRows: [] };
  const rows = definition.sections.flatMap((section) => section.stats);
  return {
    custom: true,
    customKeys: rows.filter((stat) => !stat.nativeMetric).map((stat) => stat.key),
    boundRows: rows.filter((stat) => stat.nativeMetric).map((stat) => ({ key: stat.key, nativeMetric: stat.nativeMetric })),
  };
};

/**
 * The only safe automatic transition is one with no old value for the bound
 * card key. Even equal values are still two independently writable ledgers:
 * the author must review them through a future explicit migration operation.
 * No normalization/deletion/selection is performed here.
 */
export const assertNoLegacyNativeStatCopies = (definitionInput, sheet) => {
  const { boundRows } = nationalStatsAuthoringContract(definitionInput);
  // A renamed widget key must not hide a surviving legacy customStats.gdp
  // alongside native economy.gdp. Check both the presentation key and the
  // explicit source identity. Neither check assumes numerical equivalence.
  const conflict = boundRows.map((row) => ({
    ...row, legacyKey: [row.key, row.nativeMetric].find((key) => own(sheet?.customStats, key)),
  })).find((row) => row.legacyKey);
  if (conflict) {
    throw new Error(`Custom statistic ${conflict.legacyKey} has an existing independent value; review its migration to native ${conflict.nativeMetric} before enabling this binding.`);
  }
};

/**
 * Resolves one existing countryStats reading for a presentation row.
 * A declared native binding never falls back to a potentially conflicting
 * customStats entry. Even equal legacy readings need author review before
 * the new presentation can be activated. This function changes no state.
 */
export const resolveNationalStatReading = (stat, sheet, context = {}) => {
  const key = typeof stat?.key === "string" ? stat.key : "";
  if (!key) return { source: "invalid", status: "invalid-definition", value: null };
  if (!stat.nativeMetric) {
    const value = sheet?.customStats?.[key];
    if(stat.kind==="composition"){
      const reading=readCompositionValue(value,stat.composition);
      return {source:"custom",status:reading?"ready":own(sheet?.customStats,key)?"review-required":"unavailable",value:reading};
    }
    return { source: "custom", status: finite(value) ? "ready" : "unavailable", value: finite(value) ? value : null };
  }
  const native = NATIONAL_NATIVE_METRICS[stat.nativeMetric];
  if (!native || native.kind !== stat.kind) {
    return { source: "invalid", status: "invalid-definition", value: null };
  }
  if (own(sheet?.customStats, key) || own(sheet?.customStats, stat.nativeMetric)) {
    return { source: "native", status: "review-required", value: null };
  }
  if (stat.nativeMetric === "intelligenceService") {
    if (!own(context, "intelligence")) return { source: "native", status: "context-required", value: null };
    const value = context.intelligence;
    const ready = Number.isInteger(value) && value >= 0 && value <= 100;
    return { source: "native", status: ready ? "ready" : "unavailable", value: ready ? value : null };
  }
  if (stat.nativeMetric === "militaryReadiness") {
    if (!own(context, "militaryReadiness")) return { source: "native", status: "context-required", value: null };
    const value = context.militaryReadiness;
    const ready = Number.isInteger(value) && value >= 0 && value <= 100;
    return { source: "native", status: ready ? "ready" : "unavailable", value: ready ? value : null };
  }
  if (stat.nativeMetric === "militaryPower") {
    if (!own(context, "militaryPower")) return { source: "native", status: "context-required", value: null };
    const value = context.militaryPower;
    const ready = finite(value) && value >= 0;
    return { source: "native", status: ready ? "ready" : "unavailable", value: ready ? value : null };
  }
  if (native.presentationOnly) return { source: "native", status: "context-required", value: null };
  const value = projectNativeStatValue(stat.nativeMetric, nativeAt(sheet, native.path));
  return { source: "native", status: finite(value) ? "ready" : "unavailable", value: finite(value) ? value : null };
};

/** Display readiness is not the same as native economic/demographic readiness. */
export const nationalStatsPresentationCoverage = (definitionInput, sheet, context = {}) => {
  const definition = normalizeStatSheetDefinition(definitionInput, { fallbackStandard: false });
  if (!definition.custom) return { ready: false, rows: [] };
  const rows = definition.sections.flatMap((section) => section.stats.map((stat) => ({
    key: stat.key,
    nativeMetric: stat.nativeMetric ?? null,
    ...resolveNationalStatReading(stat, sheet, context),
  })));
  return { ready: rows.length > 0 && rows.every((row) => row.status === "ready"), rows };
};


/**
 * History snapshots use a flat, dated representation rather than a full
 * countryStatSheet. The same strict source and legacy-review rules apply:
 * a native-bound card must never chart its old independent custom duplicate.
 */
export const resolveNationalStatHistoryReading = (stat, sample) => {
  const key = typeof stat?.key === "string" ? stat.key : "";
  if (!key) return { source: "invalid", status: "invalid-definition", value: null };
  if (!stat.nativeMetric) {
    const value = sample?.customStats?.[key];
    if(stat.kind==="composition"){
      const reading=readCompositionValue(value,stat.composition);
      return {source:"custom",status:reading?"ready":own(sample?.customStats,key)?"review-required":"unavailable",value:reading};
    }
    return { source: "custom", status: finite(value) ? "ready" : "unavailable", value: finite(value) ? value : null };
  }
  const native = NATIONAL_NATIVE_METRICS[stat.nativeMetric];
  if (!native || native.kind !== stat.kind) {
    return { source: "invalid", status: "invalid-definition", value: null };
  }
  if (own(sample?.customStats, key) || own(sample?.customStats, stat.nativeMetric)) {
    return { source: "native", status: "review-required", value: null };
  }
  if (native.presentationOnly) return { source: "native", status: "unavailable", value: null };
  const [root, field] = native.path;
  // Historical samples are intentionally flat. Each population binding must
  // declare its own history key: a new annual-rate card must NEVER read the
  // historical population COUNT by accident.
  const raw = root === "economy" ? sample?.[field]
    : root === "population" ? (native.historyKey ? sample?.[native.historyKey] : undefined)
      : root === "indices" ? sample?.indices?.[field] ?? sample?.[field]
        : sample?.[root];
  const value = projectNativeStatValue(stat.nativeMetric, raw);
  return { source: "native", status: finite(value) ? "ready" : "unavailable", value: finite(value) ? value : null };
};

// Read the original total at the same polity/snapshot, never infer from a
// label or duplicate alias. Direct native totals do not replace custom cards.
export const resolveCompositionDenominator=(stat,rows,sheet)=>{
  if(!compositionHasDenominator(stat?.composition))return null;
  const source=compositionDenominatorStat(stat.composition,rows);
  if(!source)return {status:"invalid-definition",stat:null,value:null};
  const reading=source.nativeMetric?
    {status:"ready",value:projectNativeStatValue(source.nativeMetric,nativeAt(sheet,NATIONAL_NATIVE_METRICS[source.nativeMetric].path))}:
    resolveNationalStatReading(source,sheet);
  const value=reading.value;
  return {stat:source,status:reading.status==="ready"&&finite(value)&&value>=0?"ready":"unavailable",value:reading.status==="ready"&&finite(value)&&value>=0?value:null};
};
