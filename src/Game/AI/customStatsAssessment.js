/*! Open Historia - scoped custom Stats assessment authority. AGPL-3.0-or-later. */
import { CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS, CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS, DEFAULT_STAT_INDEX_KEYS, MAX_STAT_INDICES, NATIONAL_NATIVE_METRICS, nativeStatOwnerMetric, flattenStatSheetRows, normalizeCustomStatValues, readCustomStatNumber, statSheetKeys } from "../../runtime/statIndexDefinitions.js";
import { readCompositionValue, sameCustomStatValue, assertCompositionPatch, compositionContractDescription, compositionDenominatorDescription, compositionHasDenominator } from "../../runtime/statIndexDefinitions.js";
import { resolveNationalStatReading } from "../../runtime/statsMetricBindings.js";
import { STATS_BACKEND_BOUNDS, STATS_BACKEND_KEYS, statsBackendFieldsOf, statsBackendPatch } from "../../runtime/statsBackend.js";
import { initialStatsBackendCalibrationError } from "../../runtime/statsBackendCalibration.js";
import { readStatMetricEvidence } from "../../runtime/statAssessmentReceipts.js";
import { decodeMetricEvidenceTransport } from "./statAssessmentTransport.js";

const record = value => value && typeof value === "object" && !Array.isArray(value);
// An explicitly bound, applicable assessment-owned reading is part of a
// living territorial polity's baseline. Nonmonetary worlds need no invented
// monetary readings, and projections and separately owned metrics never gain
// assessment authority. Unbound optional metrics remain optional.
const requiresBoundBaseline = (key, metric, needsGdp) =>
  metric.kind === "index" || key === "annualPopulationGrowth" || needsGdp;

// Decode a lossless provider representation only at the AI boundary.
// A fixed category map must contain exactly the authored IDs and valid
// integer basis points. Never fill missing categories or normalize totals.
// Persisted readings still require the canonical tagged object.
export const decodeFixedCompositionTransport=(customStats,definition)=>{
  if(!record(customStats))return customStats;
  let result=customStats;
  for(const row of flattenStatSheetRows(definition)){
    if(row.kind!=="composition"||row.composition.mode==="dynamic"||!Object.hasOwn(customStats,row.key))continue;
    const raw=customStats[row.key];
    if(!record(raw)||readCompositionValue(raw,row.composition))continue;
    const decoded=readCompositionValue({kind:"composition",shares:raw},row.composition);
    if(!decoded)continue;
    if(result===customStats)result={...customStats};
    result[row.key]=decoded;
  }
  return result;
};
export function decodeTaskFixedCompositions(taskKey,payload,definition){
  const decode=target=>{
    if(record(target)&&Object.hasOwn(target,"customStats"))target.customStats=decodeFixedCompositionTransport(target.customStats,definition);
  };
  if(!record(payload))return;
  if(taskKey==="countryStatSheet")decode(payload);
  if(taskKey==="gameMaster"&&Array.isArray(payload.countryStatPatches))for(const row of payload.countryStatPatches)decode(row?.patch);
  if(Array.isArray(payload.events))for(const event of payload.events){
    const changes=event?.impacts?.polityChanges;
    if(Array.isArray(changes))for(const row of changes)decode(row?.stats);
  }
}

// Native readiness and evidence-based reassessment are separate permissions.
// A missing baseline must never authorize rerolling already accepted values.
export const buildCustomStatsAssessment = ({ previous, definition, decision, fundingMode = "gdp-proxy", growthRules = [], compositionRegistry = {}, requireBoundNativeReadings = false } = {}) => {
  const previousValues = normalizeCustomStatValues(previous?.customStats, definition, { partial: true });
  const definitions=flattenStatSheetRows(definition);
  const compositionConflicts=definitions.filter(row=>!row.nativeMetric&&Object.hasOwn(previous?.customStats??{},row.key)&&
    (row.kind==="composition"?!readCompositionValue(previous.customStats[row.key],row.composition):readCompositionValue(previous.customStats[row.key])!==null)).map(row=>row.key);
  // Do not let a missing-normalized reading imply permission to replace a
  // previously recorded distribution under a different category/type contract.
  const previousBackend = statsBackendFieldsOf(previous);
  const requiredCustomKeys = statSheetKeys(definition).filter(key => !Object.hasOwn(previousValues, key)&&!compositionConflicts.includes(key));
  const nonmonetary = fundingMode === "nonmonetary";
  // Nonmonetary project funding does not override an explicit creator choice
  // to display a native monetary metric; no inference from labels or prose.
  const bound = new Set(definitions.flatMap(row=>[nativeStatOwnerMetric(row.nativeMetric),row.kind==="composition"?nativeStatOwnerMetric(row.composition.totalMetric):null]));
  const needsGdp = !nonmonetary || ["gdp", "gdpPerCapita", "gdpGrowth", "publicDebt", "budgetBalance"].some(key => bound.has(key));
  const nativeRequired = needsGdp ? ["population", "gdp"] : ["population"];
  const requiredBackendKeys = nativeRequired.filter(key => !Object.hasOwn(previousBackend, key));
  const refresh = ["changed-canonical-evidence", "authorized-hard-audit"].includes(decision?.reason);
  // A nonmonetary scenario does not need an invented dollar economy. Its
  // existing assessed monetary fields may still be updated on actual evidence.
  const partialTerritory=Boolean(previous?.continuity?.territorialPendingRegionIds?.length);
  const applicable = (needsGdp ? STATS_BACKEND_KEYS : STATS_BACKEND_KEYS.filter(key => key === "population" || Object.hasOwn(previousBackend, key)))
    .filter(key=>!partialTerritory||!["population","gdp"].includes(key));
  const backendKeys = requiredBackendKeys.length ? applicable.filter(key => !Object.hasOwn(previousBackend, key)) : refresh ? [...applicable] : [];
  const growthTargets = growthRules.map(rule => rule.targetKey).filter(key => statSheetKeys(definition).includes(key));
  const growthDriverBounds = Object.fromEntries(growthRules
    .filter(rule => Number.isFinite(rule.rateMinimum) && Number.isFinite(rule.rateMaximum))
    .map(rule => [rule.rateKey, [rule.rateMinimum, rule.rateMaximum]]));
  // The native clock already advanced existing linked stocks. Ordinary
  // assessments may change drivers, not re-estimate the stock a second time.
  const customKeys = refresh ? statSheetKeys(definition).filter(key => decision?.reason === "authorized-hard-audit" || !growthTargets.includes(key) || requiredCustomKeys.includes(key)).filter(key=>!compositionConflicts.includes(key)) : requiredCustomKeys;
  const attempted = new Set(previous?.continuity?.customNativeAssessmentKeys ?? []);
  const boundRows = flattenStatSheetRows(definition).filter(row => CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS.includes(nativeStatOwnerMetric(row.nativeMetric)));
  const blocked = new Set(boundRows.filter(row => resolveNationalStatReading(row, previous).status === "review-required").map(row => nativeStatOwnerMetric(row.nativeMetric)));
  const optional = [...new Set(boundRows.map(row => nativeStatOwnerMetric(row.nativeMetric)))].filter(key => !blocked.has(key));
  const priorIndexKeys = previous?.indexKeys ?? DEFAULT_STAT_INDEX_KEYS;
  const availableIndexKeys = [...priorIndexKeys];
  const previousNativeReadings = {};
  const nativeReadingKeys = [];
  const requiredNativeReadingKeys = [];
  const optionalAttemptKeys = [];
  for (const key of optional) {
    const metric = NATIONAL_NATIVE_METRICS[key];
    const current = metric.path.reduce((node, part) => node?.[part], previous);
    const known = typeof current === "number" && Number.isFinite(current);
    if (known) previousNativeReadings[key] = current;
    const requiredMissing = !known && requireBoundNativeReadings && requiresBoundBaseline(key, metric, needsGdp);
    const repair = !known && (!attempted.has(key) || requiredMissing);
    const mayAssess = repair || (refresh && (!requiredBackendKeys.length || !known));
    if (!mayAssess || (partialTerritory&&["population","totalPopulation","gdp","gdpPerCapita"].includes(key))) continue;
    if (metric.path[0] === "indices" && !availableIndexKeys.includes(key)) {
      // Preserve existing explicit index contracts. Extend only for an explicitly
      // bound metric, without displacing an existing key or exceeding its cap.
      if (availableIndexKeys.length >= MAX_STAT_INDICES || availableIndexKeys.some(other => other.toLowerCase() === key.toLowerCase())) continue;
      availableIndexKeys.push(key);
    }
    if (CUSTOM_NATIVE_ADDITIONAL_METRIC_KEYS.includes(key)) {
      nativeReadingKeys.push(key);
      if (requiredMissing) requiredNativeReadingKeys.push(key);
    }
    else {
      if (!backendKeys.includes(key)) backendKeys.push(key);
      if (requiredMissing && !requiredBackendKeys.includes(key)) requiredBackendKeys.push(key);
    }
    if (!known) optionalAttemptKeys.push(key);
  }
  return {
    previousValues, previousBackend, customKeys, requiredCustomKeys, backendKeys, requiredBackendKeys,
    ...(compositionConflicts.length?{compositionConflicts}:{}),
    ...(definitions.some(row=>row.kind==="composition"&&customKeys.includes(row.key))?{compositionTargets:definitions.filter(row=>row.kind==="composition"&&customKeys.includes(row.key)).map(row=>row.key)}:{}),
    ...(definitions.some(row=>row.kind==="composition"&&row.composition.mode==="dynamic"&&customKeys.includes(row.key))?{dynamicCompositionTargets:definitions.filter(row=>row.kind==="composition"&&row.composition.mode==="dynamic"&&customKeys.includes(row.key)).map(row=>({key:row.key,contract:compositionContractDescription(row.composition),knownCategories:compositionRegistry[row.key]??[]}))}:{}),
    ...(definitions.some(row=>row.kind==="composition"&&compositionHasDenominator(row.composition)&&customKeys.includes(row.key))?{compositionDenominators:definitions.filter(row=>row.kind==="composition"&&compositionHasDenominator(row.composition)&&customKeys.includes(row.key)).map(row=>row.key+":"+compositionDenominatorDescription(row.composition)+" Keep period, scope and units consistent; amounts are derived, not authored.")}:{}),
    previousNativeReadings, nativeReadingKeys, requiredNativeReadingKeys, optionalAttemptKeys, priorIndexKeys,
    ...(growthTargets.length ? { growthTargets } : {}),
    ...(Object.keys(growthDriverBounds).length ? { growthDriverBounds } : {}),
    needsStats: Boolean(customKeys.length || backendKeys.length || nativeReadingKeys.length),
  };
};

// Use the same missing-only plan at the display readiness and AI boundaries.
// Explicit hard audits may still use their existing broader authority.
export const planBoundNativeBaselineRepair = options => {
  if (!options.requireBoundNativeReadings) return null;
  const plan = buildCustomStatsAssessment({ ...options, decision: { reason: "incomplete-baseline" } });
  return plan.requiredNativeReadingKeys.length || plan.requiredBackendKeys.some(key => key === "budgetBalance" || key === "publicDebt") ? plan : null;
};

// Record assessment coverage, never manufacture a value for an omitted optional
// reading. Only called by the native writer after the assessment is accepted.
export const customNativeAssessmentContinuity = (plan, previous) => {
  if (!plan.optionalAttemptKeys?.length) return {};
  return { customNativeAssessmentKeys: [...new Set([...(previous?.continuity?.customNativeAssessmentKeys ?? []), ...plan.optionalAttemptKeys])].sort() };
};

// Use the actual writable assessment fields as provider-facing identifiers.
// Canonical receipts still use storage paths. Legacy aliases never expand
// the scope of the assessment and are accepted only when unambiguous.
const assessmentEvidenceFields = plan => [
  ...plan.backendKeys.map(key=>({root:"backend",key,native:key==="population"?"totalPopulation":key,known:Object.hasOwn(plan.previousBackend,key)})),
  ...(plan.nativeReadingKeys??[]).map(key=>({root:"nativeReadings",key,native:key,known:Object.hasOwn(plan.previousNativeReadings??{},key)})),
  ...plan.customKeys.map(key=>({root:"customStats",key,known:Object.hasOwn(plan.previousValues,key)})),
].map(field=>{
  const path=field.native?NATIONAL_NATIVE_METRICS[field.native].path:["customStats",field.key];
  return {...field,path,canonical:path.join("."),transport:field.root+"."+field.key};
});
const assessmentEvidenceResolver = plan => {
  const fields=assessmentEvidenceFields(plan);
  const aliases=new Map();
  for(const field of fields){
    const names=[field.transport,field.key];
    if(field.native){
      names.push(field.native);
      if(field.path.length===2)names.push(field.path[0]+"."+field.key);
    }
    for(const name of names){
      if(!aliases.has(name))aliases.set(name,new Set());
      aliases.get(name).add(field.canonical);
    }
  }
  return id=>{
    if(fields.some(field=>field.canonical===id))return id;
    const candidates=aliases.get(id);
    return candidates?.size===1?[...candidates][0]:null;
  };
};
export const describeCustomMetricEvidence = plan => {
  const established=assessmentEvidenceFields(plan).filter(field=>field.known).map(field=>field.transport);
  return established.length
    ?"Optional metricEvidence: cite only changed established fields using these exact assessment identifiers: "+established.join(", ")+". Each row: metric and events (numbered shown lines, e.g. [1]). Omit unsupported or unchanged citations."
    :"No established writable readings to cite; omit metricEvidence.";
};

export const describeCustomStatsAssessment = plan => [
  "STAT ASSESSMENT AUTHORITY (native contract; omitted values remain unchanged):",
  "Independent custom fields allowed: " + (plan.customKeys.join(", ") || "none") + ". Required missing: " + (plan.requiredCustomKeys.join(", ") || "none") + ".",
  "Hidden backend fields allowed: " + (plan.backendKeys.join(", ") || "none") + ". Required missing: " + (plan.requiredBackendKeys.join(", ") || "none") + ".",
  ...(plan.nativeReadingKeys?.length ? [
    "Authorized nativeReadings keys: " + plan.nativeReadingKeys.join(", ") + ". Use these canonical metric IDs, not presentation aliases. Known values: " + JSON.stringify(plan.previousNativeReadings),
    ...(plan.requiredNativeReadingKeys?.length ? ["Required missing native baseline readings: " + plan.requiredNativeReadingKeys.join(", ") + ". Estimate these applicable scenario-bound readings from current campaign conditions and era-appropriate knowledge; an estimate is not an observed historical measurement."] : []),
    "Other native readings are optional and evidence-supported. Growth rates are annual percentages. Omission leaves an optional unknown field unknown; zero means a real assessed zero.",
  ] : []),
  ...(plan.growthTargets?.length ? ["Native elapsed-time stock targets: " + plan.growthTargets.join(", ") + ". The clock has already applied elapsed compound growth. Only missing baselines or explicitly authorized hard audits may replace these targets in this assessment; exceptional absolute changes belong to dated events."] : []),
  ...(Object.keys(plan.growthDriverBounds ?? {}).length ? ["Frozen campaign growth-driver bounds: " + JSON.stringify(plan.growthDriverBounds) + ". These continue to apply even if the scenario display definition is edited."] : []),
  ...(plan.compositionConflicts?.length?["Existing category/type conflicts require explicit author review and must not be overwritten: "+plan.compositionConflicts.join(", ")]:[]),
  ...(plan.compositionTargets?.some(key=>!plan.dynamicCompositionTargets?.some(row=>row.key===key))?["Fixed composition targets: "+plan.compositionTargets.filter(key=>!plan.dynamicCompositionTargets?.some(row=>row.key===key)).join(", ")+". Complete atomic objects with kind=composition and shares keyed by the exact authored IDs; integers summing to 10000 basis points (100 = 1%). Include every category, including zero. Omit unchanged distributions."]:[]),
  ...(plan.dynamicCompositionTargets??[]).map(row=>row.key+": "+row.contract+" Omit unchanged distributions."+(row.knownCategories?.length?" Known category names in this campaign (reuse when relevant, not required membership): "+JSON.stringify(row.knownCategories)+".":"")),
  ...(plan.compositionDenominators??[]),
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
    ["nativeReadings", plan.nativeReadingKeys ?? [], plan.requiredNativeReadingKeys ?? []],
  ]) {
    const raw = payload[key];
    if (raw !== undefined && !allowed.length) return fail(key + " is not authorized for this assessment.");
    if (raw !== undefined && !record(raw)) return fail(key + " must be an object.");
    const extra = Object.keys(raw ?? {}).filter(name => !allowed.includes(name));
    if (extra.length) return fail(key + " has unauthorized field(s): " + extra.join(", "));
    const missing = required.filter(name => !Object.hasOwn(raw ?? {}, name));
    if (missing.length) return fail(key + " missing required field(s): " + missing.join(", "));
  }
  const customInput=decodeFixedCompositionTransport(payload.customStats,definition);
  const custom = normalizeCustomStatValues(customInput, definition, { partial: true });
  const rows = new Map(flattenStatSheetRows(definition).map(row => [row.key, row]));
  for (const [key, raw] of Object.entries(customInput ?? {})) {
    const n = readCustomStatNumber(raw), row = rows.get(key);
    if(row?.kind==="composition"){
      if(!readCompositionValue(raw,row.composition)){
        const shares=record(raw?.shares)?raw.shares:row.composition.mode!=="dynamic"&&record(raw)&&!Object.hasOwn(raw,"kind")?raw:null;
        let issue="invalid composition envelope or categories";
        if(shares){
          const entries=Object.entries(shares);
          const expected=row.composition.categories?.map(c=>c.key);
          const missing=expected?.filter(id=>!Object.hasOwn(shares,id))??[];
          const unknown=expected?entries.filter(([id])=>!expected.includes(id)).length:0;
          if(missing.length||unknown)issue="missing authored category IDs: "+(missing.join(", ")||"none")+"; unexpected category count: "+unknown;
          else if(entries.some(([,v])=>!Number.isInteger(v)||v<0||v>10000))issue="shares must be integers between 0 and 10000";
          else {const total=entries.reduce((sum,[,v])=>sum+v,0);if(total!==10000)issue="shares total "+total+" instead of 10000";}
        }
        return fail("customStats."+key+" violates its composition contract ("+issue+"): "+compositionContractDescription(row.composition));
      }
      try{assertCompositionPatch(plan.previousValues,{[key]:raw});}catch(error){return fail(error.message);}
      continue;
    }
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
  const changedCustom = Object.fromEntries(Object.entries(custom).filter(([key, value]) => !sameCustomStatValue(plan.previousValues[key],value)));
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
  const citations = readStatMetricEvidence(decodeMetricEvidenceTransport(payload.metricEvidence), patch, before, evidence, assessmentEvidenceResolver(plan));
  if (citations.error) return fail(citations.error);
  return { error: "", patch, ...(citations.metricEvidence === undefined ? {} : { metricEvidence: citations.metricEvidence }) };
};
