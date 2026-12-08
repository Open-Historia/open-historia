import { parseStatNumber, normalizeCustomCountryStats, normalizeCountryStatIndices, normalizeIndexKeys, normalizePercent, normalizeSignedPercent, withDerivedWholeGdpPerCapita } from "../../server/nationalStatNumbers.js";
export { parseStatNumber, normalizeCustomCountryStats, normalizeCountryStatIndices };
import { normalizeCapitalMap, mergeCapitalMap } from "./capitalSeats.js";
import { astronomicalYear, compareGameDates, isGameDate, parseGameDate } from "./gameDates.js";
import { STATS_BACKEND_FIELD, statsBackendPatch } from "./statsBackend.js";
import { normalizeMilitaryStats } from "./militaryStats.js";
import { NATIONAL_NATIVE_METRICS, nativeStatOwnerMetric, CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS, DEFAULT_STAT_INDEX_KEYS, DEFAULT_STAT_INDEX_ROWS, MAX_STAT_INDICES, STAT_INDEX_KEY_PATTERN } from "./statIndexDefinitions.js";
import { normalizeStatSourceReconciliations } from "./statsSourceReconciliationRecord.js";
import { normalizeStatAssessmentReceipts } from "./statAssessmentReceipts.js";
import { normalizeCustomGrowthAnchors, resetChangedCustomGrowthAnchors } from "./customStatGrowth.js";
import { resolveCompositionDenominator, resolveNationalStatReading } from "./statsMetricBindings.js";
import { formatEconomicDisplayValue, normalizeEconomicDisplayCurrency } from "./economicDisplayCurrency.js";
import { readCompositionValue, assertCompositionPatch, describeComposition, compositionAmounts, compositionCategories, normalizeCustomStatValues, statSheetKeys } from "./statIndexDefinitions.js";

/*! Open Historia — native persistent country statistics and economic aggregation. */

export const COUNTRY_STATS_SCHEMA_VERSION = 1;
export const COUNTRY_STATS_POPULATION_CALIBRATION_VERSION = 2;
export const COUNTRY_STATS_HISTORY_VERSION = 1;
export const COUNTRY_STATS_HISTORY_MAX_SAMPLES = 1200;
// (2: historical tracking is ON unless the player has turned it off. A setting
// stored under 1 with no interval was nobody's choice: it was the default of
// its day, and it reads as today's.)
export const COUNTRY_STATS_TRACKING_VERSION = 2;
// "Historical tracking on for player by default set to 6 months."
export const COUNTRY_STATS_TRACKING_DEFAULT_MONTHS = 6;
export const COUNTRY_STATS_TRACKING_MAX_POLITIES = 8;
export const COUNTRY_STATS_TRACKING_INTERVALS = Object.freeze([0, 3, 6, 12, 24]);
// How far one event's stats patch may move a polity's GDP or GDP per head
// (mergeCountryStatPatch maxAggregateRescale): tenfold up or down.
export const COUNTRY_STATS_EVENT_RESCALE_LIMIT = 10;

export const COUNTRY_STATS_COMPONENT_GROUPS = Object.freeze([
  "core",
  "integrated",
  "overseas/dependent",
]);
export const COUNTRY_STATS_TERRITORIAL_SCOPES = Object.freeze([
  "mapped",
  "nonterritorial",
]);

const COMPONENT_GROUP_SET = new Set(COUNTRY_STATS_COMPONENT_GROUPS);
const TERRITORIAL_SCOPE_SET = new Set(COUNTRY_STATS_TERRITORIAL_SCOPES);
const INDEX_KEYS = DEFAULT_STAT_INDEX_KEYS;
const ECONOMY_NUMERIC_KEYS = Object.freeze([
  "gdp",
  "gdpPerCapita",
  "coreGdpPerCapita",
  "otherGdpPerCapita",
  "gdpGrowth",
  "inflation",
  "unemployment",
  "publicDebt",
  "budgetBalance",
]);

const clean = (value) => String(value ?? "").trim();
// Structured tool calls sometimes double-escape line breaks within a row-based
// string field. Decode ONLY line separators; keep each row's strict native
// identity, bucket count, numeric and percentage validation unchanged.
export const normalizeStatsTransportRows = (value) =>
  clean(value).replace(/\\r\\n|\\n|\\r/g, "\n");
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finite = (value) => Number.isFinite(Number(value));

const uniqueTrackingPolities = (values, playerCountry = "", intervalMonths = 0) => {
  const out = [];
  const seen = new Set();
  const add = (value) => {
    const key = clean(value);
    const token = key.toLocaleLowerCase();
    if (!key || seen.has(token)) return;
    seen.add(token);
    out.push(key);
  };

  if (Number(intervalMonths) > 0) add(playerCountry);
  if (Array.isArray(values)) values.forEach(add);
  return out.slice(0, COUNTRY_STATS_TRACKING_MAX_POLITIES);
};

export const normalizeCountryStatsTracking = (
  value,
  { playerCountry = "" } = {},
) => {
  const input = value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
  const storedInterval = Math.max(0, Math.trunc(Number(input.intervalMonths) || 0));
  // What the player chose: an interval, or Off said under the version that
  // has a default to turn off. Anything else is the default.
  const chosen = storedInterval > 0
    || (Object.prototype.hasOwnProperty.call(input, "intervalMonths") && Math.trunc(Number(input.trackingVersion) || 0) >= COUNTRY_STATS_TRACKING_VERSION);
  const rawInterval = chosen ? storedInterval : COUNTRY_STATS_TRACKING_DEFAULT_MONTHS;
  const intervalMonths = COUNTRY_STATS_TRACKING_INTERVALS.includes(rawInterval)
    ? rawInterval
    : 0;
  const trackedPolities = uniqueTrackingPolities(
    input.trackedPolities,
    playerCountry,
    intervalMonths,
  );
  const trackedKeys = new Set(trackedPolities.map((item) => item.toLocaleLowerCase()));
  const lastAutoRefreshByPolity = {};
  if (input.lastAutoRefreshByPolity && typeof input.lastAutoRefreshByPolity === "object" && !Array.isArray(input.lastAutoRefreshByPolity)) {
    for (const [polity, date] of Object.entries(input.lastAutoRefreshByPolity)) {
      const key = clean(polity);
      const when = clean(date);
      if (!key || !isGameDate(when)) continue;
      if (!trackedKeys.has(key.toLocaleLowerCase())) continue;
      lastAutoRefreshByPolity[key] = when;
    }
  }

  const pendingBaselinePolities = uniqueTrackingPolities(
    input.pendingBaselinePolities,
    "",
    0,
  ).filter((item) => trackedKeys.has(item.toLocaleLowerCase()));

  return {
    trackingVersion: COUNTRY_STATS_TRACKING_VERSION,
    intervalMonths,
    trackedPolities,
    lastAutoRefreshByPolity,
    pendingBaselinePolities,
    lastBatchDate: isGameDate(clean(input.lastBatchDate))
      ? clean(input.lastBatchDate)
      : "",
  };
};

export const countryStatsTrackingMonthsElapsed = (fromDate, toDate) => {
  const from = parseGameDate(fromDate);
  const to = parseGameDate(toDate);
  if (!from || !to) return 0;
  // Astronomical years, so a span across 1 BC / AD 1 has no phantom year.
  let months = (astronomicalYear(to.year) - astronomicalYear(from.year)) * 12 + (to.month - from.month);
  if (to.day < from.day) months -= 1;
  return Math.max(0, months);
};

const componentKey = (value) => clean(value).toLocaleLowerCase();

export const normalizeTerritorialComponents = (value) => {
  if (!Array.isArray(value)) return [];

  const byKey = new Map();

  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;

    const geography = clean(item.geography);
    const group = clean(item.group).toLowerCase();
    const population = parseStatNumber(item.population);
    const gdpPerCapita = parseStatNumber(item.gdpPerCapita);

    if (!geography || !COMPONENT_GROUP_SET.has(group)) continue;
    if (!Number.isFinite(population) || population < 0) continue;
    if (!Number.isFinite(gdpPerCapita) || gdpPerCapita <= 0) continue;

    const normalized = {
      geography,
      group,
      population: Math.round(population),
      gdpPerCapita: Math.round(gdpPerCapita * 100) / 100,
    };

    // A generated sheet should contain one row per geography. If a provider
    // accidentally duplicates one, the latest row wins deterministically.
    byKey.set(componentKey(geography), normalized);
  }

  // The live map is authoritative and can legitimately assign hundreds of
  // provinces/components to one polity. Never truncate this ledger: doing so
  // silently deletes population/GDP from every component beyond the cap.
  return [...byKey.values()];
};

export const aggregateTerritorialEconomy = (componentsInput) => {
  const components = normalizeTerritorialComponents(componentsInput);
  if (!components.length) return null;

  let population = 0;
  let gdp = 0;
  let corePopulation = 0;
  let otherPopulation = 0;
  let coreGdp = 0;
  let otherGdp = 0;

  for (const component of components) {
    const componentGdp = component.population * component.gdpPerCapita;
    population += component.population;
    gdp += componentGdp;

    if (component.group === "overseas/dependent") {
      otherPopulation += component.population;
      otherGdp += componentGdp;
    } else {
      corePopulation += component.population;
      coreGdp += componentGdp;
    }
  }

  if (!(population > 0) || !(gdp > 0)) return null;

  return {
    population: Math.round(population),
    gdp,
    gdpPerCapita: gdp / population,
    corePopulation: Math.round(corePopulation),
    otherPopulation: Math.round(otherPopulation),
    coreGdp,
    otherGdp,
    coreGdpPerCapita: corePopulation > 0 ? coreGdp / corePopulation : null,
    otherGdpPerCapita: otherPopulation > 0 ? otherGdp / otherPopulation : null,
  };
};

const normalizeBreakdown = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = ["agriculture", "industry", "services"].map((key) => normalizePercent(value[key]));
  if (raw.some((number) => number == null)) return undefined;

  const total = raw.reduce((sum, number) => sum + number, 0);
  if (!(total > 0)) return undefined;

  // Normalize to exactly 100 so a GM edit such as 20/40/39 cannot poison the
  // canonical sheet. Largest-remainder rounding keeps the result deterministic.
  const scaled = raw.map((number) => (number / total) * 100);
  const floors = scaled.map((number) => Math.floor(number));
  let remainder = 100 - floors.reduce((sum, number) => sum + number, 0);
  const order = scaled
    .map((number, index) => ({ index, fraction: number - floors[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; i < order.length && remainder > 0; i += 1, remainder -= 1) {
    floors[order[i].index] += 1;
  }

  return {
    agriculture: floors[0],
    industry: floors[1],
    services: floors[2],
  };
};

const normalizeEconomy = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out = {};

  for (const key of ECONOMY_NUMERIC_KEYS) {
    let normalized = null;
    // Inflation is signed: deflation is a real reading (the GM schema allows
    // -1000..1000). Public debt cannot go below zero.
    if (["gdpGrowth", "budgetBalance", "inflation"].includes(key)) normalized = normalizeSignedPercent(value[key]);
    else if (key === "unemployment") normalized = normalizePercent(value[key]);
    else if (key === "publicDebt") {
      const parsed = parseStatNumber(value[key]);
      normalized = parsed == null ? null : clamp(parsed, 0, 1000);
    } else normalized = parseStatNumber(value[key]);

    if (normalized != null && Number.isFinite(normalized)) out[key] = normalized;
  }

  const currency = clean(value.currency);
  if (currency) out.currency = currency;

  return Object.keys(out).length ? out : undefined;
};

const normalizePopulation = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out = {};
  for (const key of ["total", "coreIntegrated", "otherTerritories"]) {
    const number = parseStatNumber(value[key]);
    if (Number.isFinite(number) && number >= 0) out[key] = Math.round(number);
  }
  const annualGrowthRate = parseStatNumber(value.annualGrowthRate);
  if (Number.isFinite(annualGrowthRate) && annualGrowthRate >= -20 && annualGrowthRate <= 20) {
    out.annualGrowthRate = Math.round(annualGrowthRate * 10000) / 10000;
  }
  return Object.keys(out).length ? out : undefined;
};


// Exact scope of a native assessed component. Reject ambiguous identities as a
// whole; a partial list must never be treated as proof of the old territory.
export const normalizeStatsTerritorialMembership = value => {
  if (!Array.isArray(value)) return undefined;
  const keys = new Set(), ids = new Set(), rows = [];
  for (const row of value) {
    const geography = clean(row?.geography), key = componentKey(geography);
    if (!geography || keys.has(key) || !Array.isArray(row.regionIds) || !row.regionIds.length) return undefined;
    const regionIds = [];
    for (const id of row.regionIds) {
      if (typeof id !== "string" || !id || id.trim() !== id || ids.has(id)) return undefined;
      ids.add(id);regionIds.push(id);
    }
    keys.add(key);rows.push({geography,regionIds:regionIds.sort()});
  }
  return rows;
};

// Unassessed regions have identity, but no fabricated economic component.
export const hasPendingNativeTerritory = sheet => Boolean(sheet?.continuity?.territorialPendingRegionIds?.length);

const normalizePendingNativeTerritory = (value,membership) => {
  if(!Array.isArray(value)||value.some(id=>typeof id!=="string"||!id||id.trim()!==id)||new Set(value).size!==value.length)return null;
  if(!value.length)return [];
  if(!membership?.length)return null;
  const known=new Set(membership.flatMap(row=>row.regionIds));
  return value.some(id=>known.has(id))?null:[...value].sort();
};

const MAX_ACCOUNTED_ECONOMIC_EVENTS = 64;
const MAX_SEMANTIC_SPLIT_COMPONENTS = 64;

export const normalizeCountryStatContinuity = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;

  const out = {};
  const assessedDate = clean(value.assessedDate);
  const stateFingerprint = clean(value.stateFingerprint);
  const territorialFingerprint = clean(value.territorialFingerprint);
  const assessedRound = Number(value.assessedRound);
  const populationCalibrationVersion = Number(value.populationCalibrationVersion);
  const lastProgressedDate = clean(value.lastProgressedDate);
  const populationRemainder = Number(value.populationRemainder);
  const gdpRemainder = Number(value.gdpRemainder);

  if (assessedDate) out.assessedDate = assessedDate;
  if (lastProgressedDate) out.lastProgressedDate = lastProgressedDate;
  if (Number.isFinite(populationRemainder) && Math.abs(populationRemainder) <= 0.5) out.populationRemainder = populationRemainder;
  if (Number.isFinite(gdpRemainder) && Math.abs(gdpRemainder) <= 1e9) out.gdpRemainder = gdpRemainder;
  if (typeof value.progressionBlocked === "boolean") out.progressionBlocked = value.progressionBlocked;
  if (Number.isFinite(assessedRound) && assessedRound >= 0) {
    out.assessedRound = Math.trunc(assessedRound);
  }
  if (stateFingerprint) out.stateFingerprint = stateFingerprint;
  if (value.customGrowthAnchors !== undefined) out.customGrowthAnchors = normalizeCustomGrowthAnchors(value.customGrowthAnchors);
  // Independent causal checkpoint for scenario-defined custom values; never
  // overwrite the standard economic/territorial state fingerprint.
  const customStatFingerprint = clean(value.customStatFingerprint).slice(0, 128);
  if (customStatFingerprint) out.customStatFingerprint = customStatFingerprint;
  if (Array.isArray(value.customStatEvidenceIds)) {
    out.customStatEvidenceIds = [...new Set(value.customStatEvidenceIds.map((id) => clean(id).slice(0, 160)).filter(Boolean))].slice(-96);
  }
  if (Array.isArray(value.customNativeAssessmentKeys)) {
    const keys = [...new Set(value.customNativeAssessmentKeys.filter(key => CUSTOM_NATIVE_OPTIONAL_METRIC_KEYS.includes(key)))].sort();
    if (keys.length) out.customNativeAssessmentKeys = keys;
  }
  if (territorialFingerprint) out.territorialFingerprint = territorialFingerprint;
  if (value.territorialMembership !== undefined) {
    // An explicitly invalid/empty replacement cannot resurrect older evidence
    // through mergeCountryStatContinuity.
    out.territorialMembership = normalizeStatsTerritorialMembership(value.territorialMembership) ?? [];
  }
  if(value.territorialPendingRegionIds!==undefined){
    const pending=normalizePendingNativeTerritory(value.territorialPendingRegionIds,out.territorialMembership);
    if(pending===null){
      out.progressionBlocked=true;
      out.territorialPendingRegionIds=[];
    }else out.territorialPendingRegionIds=pending;
  }
  if(value.territorialScopeReview!==undefined){
    const review=value.territorialScopeReview;
    const validText=text=>typeof text==="string"&&text.trim()&&text.length<=1200;
    if(!review || !validText(review.source) || !/^[0-9a-f]{64}$/.test(review.digest??"")
      || !isGameDate(review.date) || !Number.isSafeInteger(review.round) || review.round<0
      || !Array.isArray(review.additionSources)
      || review.additionSources.some(row=>!validText(row?.source)||!Array.isArray(row.regionIds)
        || !row.regionIds.length||row.regionIds.some(id=>typeof id!=="string"||!id||id.trim()!==id))){
      throw new Error("Malformed native territorial scope review provenance.");
    }
    const ids=review.additionSources.flatMap(row=>row.regionIds);
    if(new Set(ids).size!==ids.length)throw new Error("Malformed native territorial scope review provenance.");
    out.territorialScopeReview={date:review.date,round:review.round,source:review.source,digest:review.digest,
      additionSources:review.additionSources.map(row=>({regionIds:[...row.regionIds].sort(),source:row.source}))};
  }
  if (Number.isInteger(populationCalibrationVersion) && populationCalibrationVersion > 0) {
    out.populationCalibrationVersion = populationCalibrationVersion;
  }

  const accountedEventIds = [...new Set(
    (Array.isArray(value.accountedEventIds) ? value.accountedEventIds : [])
      .map(clean)
      .filter(Boolean),
  )].slice(-MAX_ACCOUNTED_ECONOMIC_EVENTS);

  if (accountedEventIds.length) out.accountedEventIds = accountedEventIds;

  // Components whose share of their macro bucket the model set in a per-component
  // split (see decodeTerritorialComponentSplit), with how many map regions the
  // component had then. Anything not listed still holds a native weight estimate,
  // and a listed one whose holding has since grown or shrunk is a different slice:
  // both are asked for a real split at their next assessment. Kept when empty: an
  // empty list replaces an older one when sheets are merged.
  if (Array.isArray(value.semanticSplitComponents)) {
    const byGeography = new Map();
    for (const entry of value.semanticSplitComponents) {
      const geography = clean(entry?.geography);
      const regions = Number(entry?.regions);
      if (!geography || !Number.isInteger(regions) || regions < 0) continue;
      if (!byGeography.has(componentKey(geography))) byGeography.set(componentKey(geography), { geography, regions });
    }
    out.semanticSplitComponents = [...byGeography.values()].slice(0, MAX_SEMANTIC_SPLIT_COMPONENTS);
  }

  return Object.keys(out).length ? out : undefined;
};

const mergeCountryStatContinuity = (...values) => {
  let out = {};
  let eventIds = [];

  for (const value of values) {
    const normalized = normalizeCountryStatContinuity(value);
    if (!normalized) continue;
    eventIds = [...eventIds, ...(normalized.accountedEventIds || [])];
    out = { ...out, ...normalized };
  }

  eventIds = [...new Set(eventIds.map(clean).filter(Boolean))]
    .slice(-MAX_ACCOUNTED_ECONOMIC_EVENTS);

  if (eventIds.length) out.accountedEventIds = eventIds;
  else delete out.accountedEventIds;

  return Object.keys(out).length ? out : undefined;
};

const copyTextField = (source, target, key) => {
  const text = clean(source?.[key]);
  if (text) target[key] = text;
};

export const normalizeCountryStatSheet = (value, { indexKeys: expectedIndexKeys } = {}) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const out = {};
  for (const key of ["capital", "continent", "government", "leader"]) {
    copyTextField(value, out, key);
  }

  const capitalMap=normalizeCapitalMap(value.capitalMap);
  if(out.capital&&capitalMap)out.capitalMap=capitalMap;
  const stability = normalizePercent(value.stability);
  if (stability != null) out.stability = Math.round(stability);

  const customStats = normalizeCustomCountryStats(value.customStats);
  if (customStats) out.customStats = customStats;
  // Keep the exact legacy readings when a creator explicitly selects a native
  // source; the active customStats entries are archived, not thrown away.
  const sourceArchive = normalizeStatSourceReconciliations(value.statSourceReconciliations);
  if (sourceArchive) out.statSourceReconciliations = sourceArchive;
  const assessmentReceipts = normalizeStatAssessmentReceipts(value.statAssessmentReceipts);
  if (assessmentReceipts) out.statAssessmentReceipts = assessmentReceipts;

  const indexKeys = normalizeIndexKeys(value.indexKeys);
  const indices = normalizeCountryStatIndices(value.indices, { allowedKeys: normalizeIndexKeys(expectedIndexKeys) || indexKeys || INDEX_KEYS });
  if (indices) out.indices = indices;
  if (indexKeys) out.indexKeys = indexKeys;

  const economy = normalizeEconomy(value.economy);
  if (economy) out.economy = economy;

  const population = normalizePopulation(value.population);
  if (population) out.population = population;

  const breakdown = normalizeBreakdown(value.gdpBreakdown);
  if (breakdown) out.gdpBreakdown = breakdown;

  const territorialScope = clean(value.territorialScope).toLowerCase();
  if (TERRITORIAL_SCOPE_SET.has(territorialScope)) out.territorialScope = territorialScope;

  const hasExplicitComponents = Array.isArray(value.territorialComponents);
  const components = normalizeTerritorialComponents(value.territorialComponents);
  if (components.length || hasExplicitComponents) out.territorialComponents = components;

  const continuity = normalizeCountryStatContinuity(value.continuity);
  if (continuity) out.continuity = continuity;

  // Its military figures in the backend (militaryStats.js): what a war is fought with.
  const military = normalizeMilitaryStats(value.military);
  if (military) out.military = military;

  const declaredVersion = Number(value.statsSchemaVersion);
  out.statsSchemaVersion = Number.isInteger(declaredVersion) && declaredVersion > 0
    ? declaredVersion
    : components.length || territorialScope === "nonterritorial"
      ? COUNTRY_STATS_SCHEMA_VERSION
      : 0;

  // If the component ledger exists, it is the arithmetic authority regardless
  // of whatever total numbers an old save or model wrote beside it.
  if (components.length) return finalizeCountryStatSheet(out, { indexKeys: expectedIndexKeys });
  if(out.continuity?.territorialPendingRegionIds?.length)out.continuity.progressionBlocked=true;

  return withDerivedWholeGdpPerCapita(out);
};

// A first national baseline and a first military rating can run concurrently.
// Their writers share a sheet, but only the military writer owns these ratings.
// Accept a strictly additive military-only difference, and only if the
// assessment does not write those new fields. All other differences (including
// a population estimate made by the military task) still invalidate the basis.
// The caller must hold the Stats write lock and pass the exact live snapshot
// to the canonical persistence compare-and-swap, not the pre-assessment sheet.
export const firstStatAssessmentBasisMatches = (previous, live, patch, { allowMilitaryInitialization = false } = {}) => {
  const same = (a,b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  if (same(previous,live)) return true;
  if (!allowMilitaryInitialization || !live?.military || !patch || typeof patch !== "object" || Array.isArray(patch)) return false;
  const before = previous?.military ?? {};
  const after = live.military;
  if (!Object.keys(after).some(key => !Object.hasOwn(before,key))) return false;
  if (Object.entries(before).some(([key,value]) => !Object.hasOwn(after,key) || !same(value,after[key]))) return false;
  // A reconstructed sheet may carry existing military values unchanged; it
  // has no authority over newly initialized fields or changed old ratings.
  if (Object.hasOwn(patch,"military")) {
    if (!patch.military || typeof patch.military !== "object" || Array.isArray(patch.military)) return false;
    if (Object.entries(patch.military).some(([key,value]) => !Object.hasOwn(before,key) || !same(value,before[key]))) return false;
  }
  const {military:ignoredBefore,...beforeRest} = previous ?? {};
  const {military:ignoredAfter,...afterRest} = live;
  // Normalizing a newly-created military-only sheet assigns version zero;
  // there was no economic/territorial sheet before that initialization.
  if (previous == null) return same(afterRest,{statsSchemaVersion:0});
  return same(beforeRest,afterRest);
};

export const finalizeCountryStatSheet = (value, { indexKeys: expectedIndexKeys } = {}) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;

  // Start with normalized legacy-compatible fields without recursively invoking
  // ourselves when a component ledger is already present.
  const out = {};
  for (const key of ["capital", "continent", "government", "leader"]) copyTextField(value, out, key);

  const capitalMap=normalizeCapitalMap(value.capitalMap);
  if(out.capital&&capitalMap)out.capitalMap=capitalMap;
  const stability = normalizePercent(value.stability);
  if (stability != null) out.stability = Math.round(stability);

  const customStats = normalizeCustomCountryStats(value.customStats);
  if (customStats) out.customStats = customStats;
  // Keep the exact legacy readings when a creator explicitly selects a native
  // source; the active customStats entries are archived, not thrown away.
  const sourceArchive = normalizeStatSourceReconciliations(value.statSourceReconciliations);
  if (sourceArchive) out.statSourceReconciliations = sourceArchive;
  const assessmentReceipts = normalizeStatAssessmentReceipts(value.statAssessmentReceipts);
  if (assessmentReceipts) out.statAssessmentReceipts = assessmentReceipts;

  const indexKeys = normalizeIndexKeys(value.indexKeys);
  const indices = normalizeCountryStatIndices(value.indices, { allowedKeys: normalizeIndexKeys(expectedIndexKeys) || indexKeys || INDEX_KEYS });
  if (indices) out.indices = indices;
  if (indexKeys) out.indexKeys = indexKeys;

  const breakdown = normalizeBreakdown(value.gdpBreakdown);
  if (breakdown) out.gdpBreakdown = breakdown;

  const territorialScope = clean(value.territorialScope).toLowerCase();
  if (TERRITORIAL_SCOPE_SET.has(territorialScope)) out.territorialScope = territorialScope;

  const economy = normalizeEconomy(value.economy) || {};
  const hasExplicitComponents = Array.isArray(value.territorialComponents);
  const components = normalizeTerritorialComponents(value.territorialComponents);
  const aggregate = aggregateTerritorialEconomy(components);
  const continuity = normalizeCountryStatContinuity(value.continuity);
  if(continuity?.territorialPendingRegionIds?.length){
    const known=continuity.territorialMembership??[];
    if(!aggregate||!continuity.territorialFingerprint||known.length!==components.length
      ||known.some(row=>!components.some(c=>componentKey(c.geography)===componentKey(row.geography))))
      continuity.progressionBlocked=true;
  }

  if (components.length || hasExplicitComponents) out.territorialComponents = components;
  if (continuity) out.continuity = continuity;
  const military = normalizeMilitaryStats(value.military);
  if (military) out.military = military;

  if (aggregate) {
    out.population = {
      total: aggregate.population,
      coreIntegrated: aggregate.corePopulation,
      otherTerritories: aggregate.otherPopulation,
      ...(normalizePopulation(value.population)?.annualGrowthRate !== undefined
        ? { annualGrowthRate: normalizePopulation(value.population).annualGrowthRate }
        : {}),
    };

    out.economy = {
      ...economy,
      gdp: Math.round(aggregate.gdp),
      gdpPerCapita: Math.round(aggregate.gdpPerCapita * 100) / 100,
      ...(aggregate.coreGdpPerCapita == null
        ? {}
        : { coreGdpPerCapita: Math.round(aggregate.coreGdpPerCapita * 100) / 100 }),
      ...(aggregate.otherGdpPerCapita == null
        ? {}
        : { otherGdpPerCapita: Math.round(aggregate.otherGdpPerCapita * 100) / 100 }),
    };
    out.statsSchemaVersion = COUNTRY_STATS_SCHEMA_VERSION;
  } else {
    const population = normalizePopulation(value.population);
    if (population) out.population = population;
    if (Object.keys(economy).length) out.economy = economy;
    const declaredVersion = Number(value.statsSchemaVersion);
    out.statsSchemaVersion = Number.isInteger(declaredVersion) && declaredVersion > 0
      ? declaredVersion
      : territorialScope === "nonterritorial"
        ? COUNTRY_STATS_SCHEMA_VERSION
        : 0;
  }

  return withDerivedWholeGdpPerCapita(out);
};

const scaleComponentPopulation = (components, predicate, targetPopulation) => {
  const current = components
    .filter(predicate)
    .reduce((sum, component) => sum + component.population, 0);
  if (!(current > 0) || !(targetPopulation >= 0)) return components;
  const ratio = targetPopulation / current;
  return components.map((component) => (
    predicate(component)
      ? { ...component, population: Math.max(0, Math.round(component.population * ratio)) }
      : component
  ));
};

// Scales the selected component rows so their populations sum to exactly the
// target. expandTerritorialMacroEstimates uses it to share each macro bucket's
// population estimate out over that bucket's live-map components, in the
// proportions it gives them, so map granularity cannot make a 300-province
// empire gain or lose tens of millions. The exact integer target is conserved
// with largest-remainder rounding.
const scaleComponentPopulationExact = (components, predicate, targetPopulation) => {
  const target = Math.max(0, Math.round(Number(targetPopulation) || 0));
  const selected = components
    .map((component, index) => ({ component, index }))
    .filter(({ component }) => predicate(component));

  if (!selected.length) {
    return target === 0
      ? { components, error: "" }
      : { components, error: `its population estimate of ${target} has no component rows to go to.` };
  }

  const current = selected.reduce((sum, { component }) => sum + component.population, 0);
  if (!(current > 0)) {
    return target === 0
      ? {
          components: components.map((component) => (predicate(component) ? { ...component, population: 0 } : component)),
          error: "",
        }
      : { components, error: `its population estimate of ${target} cannot be shared out because its components' provisional populations sum to zero.` };
  }

  const ratio = target / current;
  const scaled = selected.map(({ component, index }) => {
    const exact = component.population * ratio;
    const floor = Math.max(0, Math.floor(exact));
    return { index, floor, fraction: exact - floor };
  });

  let remainder = target - scaled.reduce((sum, entry) => sum + entry.floor, 0);
  if (remainder > 0) {
    scaled.sort((a, b) => b.fraction - a.fraction || a.index - b.index);
    for (let cursor = 0; cursor < scaled.length && remainder > 0; cursor += 1, remainder -= 1) {
      scaled[cursor].floor += 1;
    }
  } else if (remainder < 0) {
    // Floating-point edge case: remove units from the smallest fractional rows
    // without allowing any component population to go negative.
    scaled.sort((a, b) => a.fraction - b.fraction || b.index - a.index);
    for (let cursor = 0; cursor < scaled.length && remainder < 0; cursor += 1) {
      if (scaled[cursor].floor <= 0) continue;
      scaled[cursor].floor -= 1;
      remainder += 1;
    }
  }

  const populations = new Map(scaled.map((entry) => [entry.index, entry.floor]));
  return {
    components: components.map((component, index) => (
      populations.has(index)
        ? { ...component, population: populations.get(index) }
        : component
    )),
    error: "",
  };
};


// The per-component split: how a macro bucket's population divides between its
// components, and each component's own group and productivity.
//
// Without it, expandTerritorialMacroEstimates shares a bucket out by native
// weight, which on the built-in maps is region count: Russia holding Crimea gave
// Crimea 16/341 of the national total, ~3x its real population, and every
// component inherited the bucket's group and GDP per head — Puerto Rico at US
// mainland productivity. The ledger exists so a transfer moves a plausible
// population with the territory, and reassessments reuse each component's prior
// share, so a bad first split is locked into the campaign.
//
// So for polities with few components the model splits the bucket semantically
// ONCE (bootstrap, hard audit, or a component that has never had a real split),
// and this validates and normalizes that split deterministically. A bucket whose
// rows do not validate falls back to the native weights and is not recorded as
// split, so it is asked again next time.
//
// Transport rows: componentId~sharePercent~group~gdpPerCapita, where sharePercent
// is the component's share of ITS bucket's population.
export const COMPONENT_SPLIT_SHARE_TOLERANCE = 10;

const parseSharePercent = (value) => {
  const text = clean(value).replace(/%$/, "").replace(/,/g, "");
  if (!/^[-+]?\d+(?:\.\d+)?$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};

export const decodeTerritorialComponentSplit = (text, splitBuckets = []) => {
  const buckets = (Array.isArray(splitBuckets) ? splitBuckets : [])
    .map((bucket) => ({
      index: Math.trunc(Number(bucket?.index)),
      members: (Array.isArray(bucket?.members) ? bucket.members : [])
        .map((member) => ({ componentId: clean(member?.componentId).toUpperCase(), geography: clean(member?.geography) }))
        .filter((member) => member.componentId && member.geography),
    }))
    .filter((bucket) => Number.isInteger(bucket.index) && bucket.members.length > 0);

  const rows = new Map();
  const duplicated = new Set();
  for (const rawLine of normalizeStatsTransportRows(text).split(/\r?\n/)) {
    const parts = rawLine.trim().split("~").map((part) => part.trim());
    if (parts.length !== 4) continue;
    const componentId = parts[0].replace(/^\[|\]$/g, "").toUpperCase();
    if (rows.has(componentId)) duplicated.add(componentId);
    rows.set(componentId, {
      share: parseSharePercent(parts[1]),
      group: parts[2].toLowerCase(),
      gdpPerCapita: parseStatNumber(parts[3]),
    });
  }

  const splits = new Map();
  const rejected = [];
  for (const bucket of buckets) {
    const reject = (reason) => rejected.push({ index: bucket.index, reason });
    const missing = bucket.members.filter((member) => !rows.has(member.componentId)).map((member) => member.componentId);
    if (missing.length) {
      reject(`no row for ${missing.join(", ")}`);
      continue;
    }
    const doubled = bucket.members.filter((member) => duplicated.has(member.componentId)).map((member) => member.componentId);
    if (doubled.length) {
      reject(`more than one row for ${doubled.join(", ")}`);
      continue;
    }
    const invalid = bucket.members.find((member) => {
      const row = rows.get(member.componentId);
      return row.share === null || row.share < 0
        || !COMPONENT_GROUP_SET.has(row.group)
        || !Number.isFinite(row.gdpPerCapita) || !(row.gdpPerCapita > 0);
    });
    if (invalid) {
      reject(`the row for ${invalid.componentId} needs a share of 0 or more, a group of ${COUNTRY_STATS_COMPONENT_GROUPS.join(" | ")}, and a positive gdpPerCapita`);
      continue;
    }
    const total = bucket.members.reduce((sum, member) => sum + rows.get(member.componentId).share, 0);
    if (Math.abs(total - 100) > COMPONENT_SPLIT_SHARE_TOLERANCE) {
      reject(`its shares sum to ${Math.round(total * 10) / 10}, not 100`);
      continue;
    }
    // Normalized to exactly 1: the bucket's macro row still sets the total.
    splits.set(bucket.index, bucket.members.map((member) => {
      const row = rows.get(member.componentId);
      return {
        geography: member.geography,
        share: row.share / total,
        group: row.group,
        gdpPerCapita: Math.round(row.gdpPerCapita * 100) / 100,
      };
    }));
  }

  return { splits, rejected };
};

// 8B.2.18: the model now estimates a bounded set of regional macro buckets,
// never one row per map province. Native code expands those macro estimates back
// into the complete live-map component ledger so territorial transfers remain
// precise without making AI latency scale with map granularity.

const COUNTRY_STATS_CALIBRATION_MODES = new Set([
  "historical_start",
  "counterfactual_start",
  "campaign_reconstruction",
]);

// Population calibration metadata is audit provenance, not the numeric source of
// truth. Fresh/hard-audit Stats calls already require economicCalibration for the
// same baseline. Some providers occasionally omit the optional populationCalibration
// object even after returning complete regional macro estimates. In that narrow case,
// recover the shared scenario-causality frontier from economicCalibration instead of
// throwing away an otherwise-valid territorial ledger and paying for another AI retry.
//
// An explicitly supplied populationCalibration is never overwritten. If the economic
// provenance is absent or malformed, this returns the original value so the caller can
// still fail closed with the existing validation error.
export const resolveCountryStatsPopulationCalibration = (populationCalibration, economicCalibration) => {
  if (populationCalibration !== undefined && populationCalibration !== null) {
    return { calibration: populationCalibration, synthesized: false };
  }
  if (!economicCalibration || typeof economicCalibration !== "object" || Array.isArray(economicCalibration)) {
    return { calibration: populationCalibration, synthesized: false };
  }

  const mode = clean(economicCalibration.mode);
  const historyAuthorityCutoff = clean(economicCalibration.historyAuthorityCutoff);
  if (!COUNTRY_STATS_CALIBRATION_MODES.has(mode) || !historyAuthorityCutoff) {
    return { calibration: populationCalibration, synthesized: false };
  }

  return {
    calibration: {
      mode,
      historyAuthorityCutoff,
      basis:
        "Native regional macro estimates over the authoritative live Stats footprint; " +
        "scenario-causality frontier aligned to economicCalibration for the same baseline.",
    },
    synthesized: true,
  };
};

export const normalizeCountryStatsMacroEstimate = (value) => {
  const index = Math.trunc(Number(value?.index));
  const group = clean(value?.group).toLowerCase();
  const population = parseStatNumber(value?.population);
  const gdpPerCapita = parseStatNumber(value?.gdpPerCapita);
  if (!Number.isInteger(index) || index < 1) return null;
  if (!COMPONENT_GROUP_SET.has(group)) return null;
  if (!Number.isFinite(population) || population < 0) return null;
  if (!Number.isFinite(gdpPerCapita) || gdpPerCapita < 0) return null;
  if (population > 0 && gdpPerCapita <= 0) return null;
  return {
    index,
    group,
    population: Math.round(population),
    // Uninhabited territory has no meaningful GDP/capita. The persistent
    // component schema requires a positive numeric placeholder, but population
    // zero means this sentinel contributes exactly zero GDP.
    gdpPerCapita: population === 0
      ? 1
      : Math.round(gdpPerCapita * 100) / 100,
  };
};

export const expandTerritorialMacroEstimates = (
  macroPlanInput,
  macroEstimatesInput,
  {
    previousComponents: previousComponentsInput = [],
    componentSplits = null,
    // Components whose stored values came from an earlier split (continuity
    // semanticSplitComponents): they keep their own group, as they keep their own
    // productivity, instead of taking the bucket's.
    splitGeographies = [],
  } = {},
) => {
  const macroPlan = Array.isArray(macroPlanInput) ? macroPlanInput : [];
  const estimates = Array.isArray(macroEstimatesInput) ? macroEstimatesInput : [];
  if (!macroPlan.length) {
    return { components: [], error: "regional Stats expansion requires at least one native macro bucket." };
  }

  const estimateByIndex = new Map();
  for (const estimate of estimates) {
    const normalized = normalizeCountryStatsMacroEstimate(estimate);
    if (!normalized || estimateByIndex.has(normalized.index)) continue;
    estimateByIndex.set(normalized.index, normalized);
  }

  const previousByGeography = new Map(
    normalizeTerritorialComponents(previousComponentsInput)
      .map((component) => [componentKey(component.geography), component]),
  );
  const storedSplit = new Set((Array.isArray(splitGeographies) ? splitGeographies : []).map(componentKey));
  const output = [];
  const diagnostics = [];
  const seen = new Set();

  for (const bucket of macroPlan) {
    const index = Math.trunc(Number(bucket?.index));
    const estimate = estimateByIndex.get(index);
    const members = Array.isArray(bucket?.members) ? bucket.members : [];
    if (!estimate) {
      return { components: [], error: `regional Stats estimate is missing macro bucket ${index || "?"}.` };
    }
    if (!members.length) {
      return { components: [], error: `native macro bucket ${index || "?"} has no territorial members.` };
    }

    const memberRows = [];
    let priorProxyNumerator = 0;
    let priorProxyDenominator = 0;
    for (const member of members) {
      const geography = clean(member?.geography);
      const key = componentKey(geography);
      if (!geography || seen.has(key)) {
        return { components: [], error: `native macro plan contains a blank or duplicate geography in bucket ${index}.` };
      }
      seen.add(key);
      const prior = previousByGeography.get(key);
      const heuristicWeight = Math.max(0.05, Number(member?.weight) || 1);
      if (prior && Number(prior.population) > 0) {
        priorProxyNumerator += Number(prior.population);
        priorProxyDenominator += heuristicWeight;
      }
      memberRows.push({ geography, prior, heuristicWeight });
    }

    const proxyScale = priorProxyNumerator > 0 && priorProxyDenominator > 0
      ? priorProxyNumerator / priorProxyDenominator
      : 1;
    // A validated per-component split (decodeTerritorialComponentSplit) replaces
    // both the weights and any prior proportions for this bucket: it is the
    // semantic split the ledger was missing. Its shares are exact fractions of the
    // bucket, and each component keeps its own group and relative productivity.
    const split = componentSplits instanceof Map ? componentSplits.get(index) : null;
    const splitByGeography = Array.isArray(split) && split.length === memberRows.length
      ? new Map(split.map((entry) => [componentKey(entry.geography), entry]))
      : null;
    const useSplit = Boolean(splitByGeography && memberRows.every(({ geography }) => splitByGeography.has(componentKey(geography))));
    const provisional = memberRows.map(({ geography, prior, heuristicWeight }) => {
      if (useSplit) {
        const entry = splitByGeography.get(componentKey(geography));
        return {
          geography,
          group: entry.group,
          population: Math.max(1, Math.round(entry.share * estimate.population)),
          gdpPerCapita: entry.gdpPerCapita,
        };
      }
      const hasPrior = Boolean(prior && Number(prior.population) > 0);
      return {
        geography,
        group: hasPrior && storedSplit.has(componentKey(geography)) ? prior.group : estimate.group,
        population: Math.max(1, Math.round(hasPrior ? Number(prior.population) : heuristicWeight * proxyScale)),
        gdpPerCapita: prior && Number(prior.gdpPerCapita) > 0
          ? Number(prior.gdpPerCapita)
          : estimate.gdpPerCapita,
      };
    });

    const scaled = scaleComponentPopulationExact(provisional, () => true, estimate.population);
    if (scaled.error) return { components: [], error: `macro bucket ${index}: ${scaled.error}` };

    // Preserve local productivity differences from an existing campaign ledger,
    // but move the bucket's weighted mean toward the newly assessed macro value.
    const beforeEconomy = aggregateTerritorialEconomy(scaled.components);
    const currentPc = Number(beforeEconomy?.gdpPerCapita);
    const pcRatio = Number.isFinite(currentPc) && currentPc > 0
      ? estimate.gdpPerCapita / currentPc
      : 1;
    const finalBucket = scaled.components.map((component) => ({
      ...component,
      gdpPerCapita: component.population === 0 ? component.gdpPerCapita : Math.max(0.01, Math.round(component.gdpPerCapita * pcRatio * 100) / 100),
    }));

    output.push(...finalBucket);
    diagnostics.push({
      index,
      memberCount: finalBucket.length,
      population: estimate.population,
      gdpPerCapita: estimate.gdpPerCapita,
      group: estimate.group,
      split: useSplit,
    });
  }

  return {
    components: normalizeTerritorialComponents(output),
    error: "",
    diagnostics,
  };
};

const scaleComponentProductivity = (components, predicate, ratio) => {
  if (!Number.isFinite(ratio) || !(ratio > 0)) return components;
  return components.map((component) => (
    predicate(component) && component.population !== 0
      ? { ...component, gdpPerCapita: Math.max(0.01, Math.round(component.gdpPerCapita * ratio * 100) / 100) }
      : component
  ));
};

const mergeComponentsByGeography = (base, patch) => {
  const out = new Map(normalizeTerritorialComponents(base).map((component) => [componentKey(component.geography), component]));
  for (const component of normalizeTerritorialComponents(patch)) {
    out.set(componentKey(component.geography), component);
  }
  // Preserve the complete live territorial ledger. A fixed component cap makes
  // aggregate population/GDP depend on map granularity rather than ownership.
  return [...out.values()];
};

// SINGLE MUTATION BOUNDARY for normal simulation, the future expanded GM,
// editor/repair tools, and scripted events. It accepts legacy string values,
// applies explicit component edits when supplied, and then recomputes every
// derived population/GDP value from the component ledger.
export const mergeCountryStatPatch = (
  baseValue,
  patchValue,
  { replaceComponents = false, continuity = null, maxAggregateRescale = 0, allowPerCapitaRescale = true, nativeCapitalMap,
    nativeTerritorialCompletion = false, allowAssessedTerritorialStockChange = false, protectUnallocatedTerritory = false } = {},
) => {
  const base = normalizeCountryStatSheet(baseValue) || {};
  const written = patchValue && typeof patchValue === "object" && !Array.isArray(patchValue)
    ? patchValue
    : {};
  // A patch may carry the backend layer as one object (statsBackend.js): it is
  // the standard fields it stands for, and a field the patch also names itself
  // is the patch's.
  const backend = written[STATS_BACKEND_FIELD] ? statsBackendPatch(written[STATS_BACKEND_FIELD], { partial: true }) : {};
  let patch = Object.keys(backend).length === 0 ? written : {
    ...written,
    ...(backend.population ? { population: { ...backend.population, ...(written.population && typeof written.population === "object" ? written.population : {}) } } : {}),
    ...(backend.economy ? { economy: { ...backend.economy, ...(written.economy && typeof written.economy === "object" ? written.economy : {}) } } : {}),
  };

  const pending=hasPendingNativeTerritory(base)||protectUnallocatedTerritory;
  if(pending&&!nativeTerritorialCompletion){
    // Full regeneration cannot reinterpret a known partial ledger as a
    // complete country. Only the reviewed native accounting path can add
    // values or explicitly dispose of the missing geographic coverage.
    if(Array.isArray(patch.territorialComponents)||patch.territorialScope!==undefined){
      if(replaceComponents)throw new Error("Unassessed territorial coverage requires native reconciliation.");
      // Old accepted event journals may contain more than today's event schema.
      // Refuse the unsafe geographic change, not the independent event effects.
      patch={...patch};
      delete patch.territorialComponents;
      delete patch.territorialScope;
      console.warn("[stats] Unscoped territorial replacement refused; accounted components retained.");
    }
    if(!allowAssessedTerritorialStockChange){
      // A whole-country estimate is not a reading for the assessed subset.
      // Keep independent rate/metadata changes; native earned effects may
      // expressly target the accounted stock instead.
      patch={...patch};
      for(const [group,keys] of [["population",["total","coreIntegrated","otherTerritories"]],
        ["economy",["gdp","gdpPerCapita","coreGdpPerCapita","otherGdpPerCapita"]]]){
        if(!patch[group]||typeof patch[group]!=="object")continue;
        patch[group]={...patch[group]};
        for(const key of keys){
          if(Object.hasOwn(patch[group],key)&&patch[group][key]!==base[group]?.[key])
            console.warn("[stats] Whole-country "+group+"."+key+" estimate refused while territorial coverage is incomplete.");
          delete patch[group][key];
        }
      }
    }
  }

  const merged = {
    ...base,
    ...Object.fromEntries(
      ["capital", "continent", "government", "leader"]
        .map((key) => [key, clean(patch[key])])
        .filter(([, value]) => value),
    ),
  };

  const capitalMap=mergeCapitalMap(base,patch,{nativeCapitalMap,replaceComponents});
  if(replaceComponents&&base.capitalMap?.current&&nativeCapitalMap===undefined)merged.capital=base.capital;
  if(capitalMap)merged.capitalMap=capitalMap;
  else delete merged.capitalMap;

  // The elapsed custom clock is native-only. A provider/guest sheet or a
  // general Stats patch cannot supply or replace its numerical anchors.
  const withoutNativeClockInputs = value => {
    if (!value) return value;
    const copy = {...value};
    delete copy.customGrowthAnchors;
    delete copy.territorialPendingRegionIds;
    if(pending&&!nativeTerritorialCompletion){
      for(const key of ["territorialFingerprint","territorialMembership","territorialScopeReview",
        "semanticSplitComponents","progressionBlocked","lastProgressedDate","populationRemainder","gdpRemainder"])delete copy[key];
    }
    return copy;
  };
  const mergedContinuity = mergeCountryStatContinuity(
    base.continuity,
    withoutNativeClockInputs(patch.continuity),
    withoutNativeClockInputs(continuity),
  );
  if (mergedContinuity) merged.continuity = mergedContinuity;
  if(pending&&nativeTerritorialCompletion){
    if(!replaceComponents||!Array.isArray(patch.territorialComponents)||!continuity?.territorialMembership?.length||!continuity.territorialFingerprint)
      throw new Error("Native territorial completion requires the validated complete mapped ledger.");
    merged.continuity.territorialPendingRegionIds=[];
  }

  const stability = normalizePercent(patch.stability);
  if (stability != null) merged.stability = Math.round(stability);

  assertCompositionPatch(base.customStats,patch.customStats);
  const customStatsPatch = normalizeCustomCountryStats(patch.customStats);
  if (customStatsPatch) {
    merged.customStats = {
      ...(base.customStats || {}),
      ...customStatsPatch,
    };
    if (merged.continuity?.customGrowthAnchors) merged.continuity = resetChangedCustomGrowthAnchors(merged.continuity, base.customStats, customStatsPatch);
  }

  // Its military figures in the backend (militaryStats.js), field by field over what it had.
  const militaryPatch = normalizeMilitaryStats(patch.military);
  if (militaryPatch) merged.military = { ...(base.military || {}), ...militaryPatch };

  // Full native Stats generation attaches the scenario's exact index key list.
  // Preserve that metadata on first persistence so completeness checks do not
  // silently fall back to the stock modern six for custom-era scenarios. It also
  // scopes the patch normalizer: ordinary/default sheets still reject stray keys.
  const patchIndexKeys = normalizeIndexKeys(patch.indexKeys);
  const expectedIndexKeys = patchIndexKeys || normalizeIndexKeys(base.indexKeys) || INDEX_KEYS;
  if (patch.indices && typeof patch.indices === "object" && !Array.isArray(patch.indices)) {
    merged.indices = {
      ...(base.indices || {}),
      ...(normalizeCountryStatIndices(patch.indices, { allowedKeys: expectedIndexKeys }) || {}),
    };
  }
  if (patchIndexKeys) merged.indexKeys = patchIndexKeys;

  if (patch.gdpBreakdown && typeof patch.gdpBreakdown === "object" && !Array.isArray(patch.gdpBreakdown)) {
    merged.gdpBreakdown = normalizeBreakdown({
      ...(base.gdpBreakdown || {}),
      ...patch.gdpBreakdown,
    }) || base.gdpBreakdown;
  }

  const economyPatch = normalizeEconomy(patch.economy) || {};
  if (!allowPerCapitaRescale) {
    // The generator has no authority to persist a derived per-capita figure,
    // even on a legacy sheet without enough numbers to recompute it yet.
    delete economyPatch.gdpPerCapita;
    delete economyPatch.coreGdpPerCapita;
    delete economyPatch.otherGdpPerCapita;
  }
  merged.economy = {
    ...(base.economy || {}),
    ...economyPatch,
  };

  // Preserve the explicit territorial accounting contract through the single
  // mutation boundary. This matters for valid landless/non-territorial actors:
  // `territorialComponents: []` is meaningful canonical state, not the same as
  // an omitted/unknown ledger. A mapped polity can still fail closed later if
  // its explicit replacement ledger is empty.
  const patchTerritorialScope = clean(patch.territorialScope).toLowerCase();
  if (TERRITORIAL_SCOPE_SET.has(patchTerritorialScope)) {
    merged.territorialScope = patchTerritorialScope;
  }

  const baseHasExplicitComponents = Array.isArray(base.territorialComponents);
  const patchHasExplicitComponents = Array.isArray(patch.territorialComponents);
  let preserveExplicitComponentLedger = baseHasExplicitComponents;

  let components = normalizeTerritorialComponents(base.territorialComponents);
  if (patchHasExplicitComponents) {
    components = replaceComponents
      ? normalizeTerritorialComponents(patch.territorialComponents)
      : mergeComponentsByGeography(components, patch.territorialComponents);
    if (replaceComponents) preserveExplicitComponentLedger = true;
  }

  // Aggregate population edits are supported for GM/editor convenience. The
  // component ledger remains source-of-truth, so aggregate targets scale the
  // appropriate component populations rather than creating contradictory totals.
  const populationPatch = normalizePopulation(patch.population);
  // A deliberate numeric baseline correction replaces the fractional carry
  // from earlier automatic settlement. Rate-only edits do not reset it.
  if (merged.continuity) {
    const replacesPopulation = patchHasExplicitComponents
      || [populationPatch?.total, populationPatch?.coreIntegrated, populationPatch?.otherTerritories]
        .some((value) => Number.isFinite(value));
    const replacesGdp = patchHasExplicitComponents || Number.isFinite(economyPatch.gdp);
    if (replacesPopulation) delete merged.continuity.populationRemainder;
    if (replacesGdp) delete merged.continuity.gdpRemainder;
    // An authoritative map-backed reassessment lifts a territory-change hold.
    // Restart prospectively from the actual assessment date, never compound the
    // old economy over the period when its province ledger was out of date.
    const assessed = mergeCountryStatContinuity(patch.continuity, continuity)?.assessedDate;
    if (replaceComponents && patchHasExplicitComponents && assessed) {
      merged.continuity.progressionBlocked = false;
      merged.continuity.lastProgressedDate = assessed;
      const scope = mergeCountryStatContinuity(patch.continuity, continuity)?.territorialMembership;
      if (scope === undefined) delete merged.continuity.territorialMembership;
    }
  }
  if (components.length && populationPatch) {
    // The optional national demographic rate is part of the saved sheet, not
    // a substitute for changing the component populations.
    if (populationPatch.annualGrowthRate !== undefined) {
      merged.population = { ...(base.population || {}), annualGrowthRate: populationPatch.annualGrowthRate };
    }
    const corePredicate = (component) => component.group !== "overseas/dependent";
    const otherPredicate = (component) => component.group === "overseas/dependent";

    if (finite(populationPatch.coreIntegrated)) {
      components = scaleComponentPopulation(components, corePredicate, populationPatch.coreIntegrated);
    }
    if (finite(populationPatch.otherTerritories)) {
      components = scaleComponentPopulation(components, otherPredicate, populationPatch.otherTerritories);
    }
    if (
      finite(populationPatch.total) &&
      !finite(populationPatch.coreIntegrated) &&
      !finite(populationPatch.otherTerritories)
    ) {
      components = scaleComponentPopulation(components, () => true, populationPatch.total);
    }
  } else if (populationPatch) {
    merged.population = {
      ...(base.population || {}),
      ...populationPatch,
    };
  }

  if (components.length && patch.economy && typeof patch.economy === "object" && !Array.isArray(patch.economy)) {
    const before = aggregateTerritorialEconomy(components);
    // `maxAggregateRescale`: a target that would multiply or divide the ledger's
    // current value by more than this is ignored. An event's figure is prose the
    // model wrote ("€3.1tn"); one misread must not rescale every component of a
    // polity to a GDP per head of 1. Exact GM and editor corrections pass none.
    const plausible = (requested, current) => {
      if (!Number.isFinite(requested) || !(requested > 0)) return null;
      const limit = Number(maxAggregateRescale);
      if (!(limit > 1) || !(Number(current) > 0)) return requested;
      const ratio = requested / Number(current);
      return ratio > limit || ratio < 1 / limit ? null : requested;
    };
    const requestedGdp = plausible(parseStatNumber(patch.economy.gdp), before?.gdp);
    // AI-generated event readings may contain GDP-per-capita guesses, but they
    // are not independent economic mutations. GDP/population or an explicit
    // component change is the authority; only deliberate author/GM corrections
    // may target per-capita to rescale component productivity.
    const requestedWholePc = allowPerCapitaRescale
      ? plausible(parseStatNumber(patch.economy.gdpPerCapita), before?.gdpPerCapita)
      : null;
    const requestedCorePc = allowPerCapitaRescale
      ? plausible(parseStatNumber(patch.economy.coreGdpPerCapita), before?.coreGdpPerCapita)
      : null;
    const requestedOtherPc = allowPerCapitaRescale
      ? plausible(parseStatNumber(patch.economy.otherGdpPerCapita), before?.otherGdpPerCapita)
      : null;

    // Total GDP is the strongest aggregate authority. If both GDP and GDP/capita
    // are supplied inconsistently, GDP wins and per-capita is recomputed.
    if (before && Number.isFinite(requestedGdp) && requestedGdp > 0) {
      components = scaleComponentProductivity(components, () => true, requestedGdp / before.gdp);
    } else if (before && Number.isFinite(requestedWholePc) && requestedWholePc > 0) {
      components = scaleComponentProductivity(components, () => true, requestedWholePc / before.gdpPerCapita);
    } else {
      if (before && Number.isFinite(requestedCorePc) && requestedCorePc > 0 && before.coreGdpPerCapita > 0) {
        components = scaleComponentProductivity(
          components,
          (component) => component.group !== "overseas/dependent",
          requestedCorePc / before.coreGdpPerCapita,
        );
      }
      const afterCore = aggregateTerritorialEconomy(components);
      if (
        afterCore &&
        Number.isFinite(requestedOtherPc) &&
        requestedOtherPc > 0 &&
        afterCore.otherGdpPerCapita > 0
      ) {
        components = scaleComponentProductivity(
          components,
          (component) => component.group === "overseas/dependent",
          requestedOtherPc / afterCore.otherGdpPerCapita,
        );
      }
    }
  }

  if (components.length || preserveExplicitComponentLedger) {
    merged.territorialComponents = components;
  }

  return finalizeCountryStatSheet(merged);
};

// Initial standard assessment supplies missing geography/metadata. Existing
// partial native readings (including scenario seeds) are not a new estimate.
// Once components exist, ordinary component continuity owns all further changes.
export function completeNativeStatBaseline(previousValue,candidateValue){
 const previous=normalizeCountryStatSheet(previousValue),candidate=finalizeCountryStatSheet(candidateValue);
 if(!previous||!candidate||previous.territorialComponents?.length||isCompleteCountryStatSheet(previous))return candidate;
 const patch={};
 for(const [id,metric] of Object.entries(NATIONAL_NATIVE_METRICS)){
  if(!metric.path||nativeStatOwnerMetric(id)!==id||id==="gdpPerCapita")continue;
  const [family,key]=metric.path;
  const value=key===undefined?previous[family]:previous[family]?.[key];
  if(typeof value!=="number"||!Number.isFinite(value))continue;
  if(key===undefined)patch[family]=value;else (patch[family]??={})[key]=value;
 }
 if(!Object.keys(patch).length)return candidate;
 // Use the native exact population allocator (not independent aggregate
 // fields). Retain generated geographical proportions.
 let base=candidate;
 if(candidate.territorialComponents?.length&&patch.population?.total!==undefined){
  const scaled=scaleComponentPopulationExact(candidate.territorialComponents,()=>true,patch.population.total);
  if(scaled.error)throw Error("Cannot complete authored population: "+scaled.error);
  base=finalizeCountryStatSheet({...candidate,territorialComponents:scaled.components});
  if(base.population?.total!==patch.population.total)throw Error("Authored population could not be preserved.");
  delete patch.population.total;
 }
 const next=mergeCountryStatPatch(base,patch,{allowPerCapitaRescale:false});
 // The standard component ledger represents GDP with per-capita precision
 // (cents). Reject anything beyond the representable rounding error.
 const expected=patch.economy?.gdp;
 if(expected!==undefined){
  const tolerance=next.territorialComponents?.length?(next.population?.total??0)*0.005+1:0;
  if(!Number.isFinite(next.economy?.gdp)||Math.abs(next.economy.gdp-expected)>tolerance)throw Error("Authored GDP cannot be represented by the territorial ledger.");
 }
 for(const [family,values] of Object.entries(patch)){
  if(typeof values==="number"){if(next[family]!==values)throw Error("Authored native reading could not be preserved: "+family);continue;}
  for(const [key,value] of Object.entries(values)){
   if(family==="economy"&&key==="gdp")continue;
   if(next[family]?.[key]!==value)throw Error("Authored native reading could not be preserved: "+family+"."+key);
  }
 }
 return next;
}

// ---------------------------------------------------------------------------
// Compact persistent Stats history
// ---------------------------------------------------------------------------
// countryStats is the canonical CURRENT sheet. countryStatsHistory is a compact
// numeric time series for charts only: no territorial component ledgers, no prose,
// no duplicated economic logic. One sample is cheap enough to keep for long games.
const HISTORY_INDEX_KEYS = Object.freeze([
  "sovereignty",
  "foodAutonomy",
  "energyAutonomy",
  "economicIndependence",
  "internalSecurity",
  "internationalReputation",
]);

const HISTORY_ECONOMY_KEYS = Object.freeze([
  "gdp",
  "gdpPerCapita",
  "gdpGrowth",
  "inflation",
  "unemployment",
  "publicDebt",
  "budgetBalance",
]);

const HISTORY_BREAKDOWN_KEYS = Object.freeze([
  "agriculture",
  "industry",
  "services",
]);

const normalizeHistoryDate = (value) => {
  const text = clean(value);
  return isGameDate(text) ? text : "";
};

const historyNumber = (value) => {
  const number = parseStatNumber(value);
  return Number.isFinite(number) ? number : null;
};

export const normalizeCountryStatHistorySample = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const date = normalizeHistoryDate(value.date);
  if (!date) return null;

  const out = {
    date,
    historyVersion: COUNTRY_STATS_HISTORY_VERSION,
  };
  const round = Number(value.round);
  if (Number.isFinite(round) && round >= 0) out.round = Math.trunc(round);

  const copyNumber = (key, source = value) => {
    const number = historyNumber(source?.[key]);
    if (number != null) out[key] = number;
  };

  copyNumber("stability");
  for (const key of HISTORY_INDEX_KEYS) copyNumber(key);
  const indices = normalizeCountryStatIndices(value.indices, { allowedKeys: null });
  if (indices) out.indices = indices;
  copyNumber("population");
  copyNumber("corePopulation");
  copyNumber("otherPopulation");
  // This is the optional annual *rate*, not the population count. Old
  // snapshots without a rate remain unknown; invalid imported rates are
  // rejected, never clamped into a plausible historical trend.
  const annualPopulationGrowth = historyNumber(value.annualPopulationGrowth);
  if (annualPopulationGrowth !== null && annualPopulationGrowth >= -20 && annualPopulationGrowth <= 20) {
    out.annualPopulationGrowth = annualPopulationGrowth;
  }
  for (const key of HISTORY_ECONOMY_KEYS) copyNumber(key);
  for (const key of HISTORY_BREAKDOWN_KEYS) copyNumber(key);
  const customStats = normalizeCustomCountryStats(value.customStats);
  if (customStats) out.customStats = customStats;

  return Object.keys(out).length > 3 ? out : null;
};

export const buildCountryStatHistorySample = (sheetInput, { date = "", round = 0 } = {}) => {
  const sheet = finalizeCountryStatSheet(sheetInput);
  if (!sheet || typeof sheet !== "object" || Array.isArray(sheet)) return null;

  const sampleDate = normalizeHistoryDate(date || sheet?.continuity?.assessedDate);
  if (!sampleDate) return null;

  return normalizeCountryStatHistorySample({
    date: sampleDate,
    round,
    stability: sheet.stability,
    indices: sheet.indices,
    sovereignty: sheet.indices?.sovereignty,
    foodAutonomy: sheet.indices?.foodAutonomy,
    energyAutonomy: sheet.indices?.energyAutonomy,
    economicIndependence: sheet.indices?.economicIndependence,
    internalSecurity: sheet.indices?.internalSecurity,
    internationalReputation: sheet.indices?.internationalReputation,
    population: sheet.population?.total,
    corePopulation: sheet.population?.coreIntegrated,
    otherPopulation: sheet.population?.otherTerritories,
    annualPopulationGrowth: sheet.population?.annualGrowthRate,
    gdp: sheet.economy?.gdp,
    gdpPerCapita: sheet.economy?.gdpPerCapita,
    gdpGrowth: sheet.economy?.gdpGrowth,
    inflation: sheet.economy?.inflation,
    unemployment: sheet.economy?.unemployment,
    publicDebt: sheet.economy?.publicDebt,
    budgetBalance: sheet.economy?.budgetBalance,
    agriculture: sheet.gdpBreakdown?.agriculture,
    industry: sheet.gdpBreakdown?.industry,
    services: sheet.gdpBreakdown?.services,
    customStats: sheet.customStats,
  });
};

const compareHistorySamples = (a, b) =>
  compareGameDates(a.date, b.date) || Number(a.round || 0) - Number(b.round || 0);

const normalizeHistorySeries = (value) => {
  if (!Array.isArray(value)) return [];
  const byDate = new Map();
  for (const item of value) {
    const sample = normalizeCountryStatHistorySample(item);
    if (sample) byDate.set(sample.date, sample); // latest source wins deterministically
  }
  return [...byDate.values()]
    .sort(compareHistorySamples)
    .slice(-COUNTRY_STATS_HISTORY_MAX_SAMPLES);
};

const canonicalizeForHash = (value) => {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalizeForHash);
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalizeForHash(value[key])]));
};

// What a sample measured, without when: two samples that agree here are the
// same reading. Canonicalize nested key order so customStats/indices insertion
// order never defeats deduplication.
const historySampleValues = (sample) => {
  const { date: _date, round: _round, historyVersion: _version, ...values } = sample;
  return JSON.stringify(canonicalizeForHash(values));
};

// One normalized sample into one normalized, sorted series. A sample on a date
// the series already has replaces it (a same-day refresh or GM edit). A sample
// that reads exactly like the one before it is not a new measurement and is not
// kept: a sheet nobody reassessed would otherwise add a copy every turn, and the
// charts would show each copy as a fresh data point.
const appendHistorySample = (series, sample) => {
  const sameDate = series.findIndex((entry) => entry.date === sample.date);
  if (sameDate >= 0) {
    const next = [...series];
    next[sameDate] = sample;
    return next;
  }
  const previous = series.filter((entry) => compareGameDates(entry.date, sample.date) < 0).at(-1);
  if (previous && historySampleValues(previous) === historySampleValues(sample)) return series;
  const last = series.at(-1);
  const next = !last || compareHistorySamples(last, sample) < 0
    ? [...series, sample]
    : [...series, sample].sort(compareHistorySamples);
  return next.slice(-COUNTRY_STATS_HISTORY_MAX_SAMPLES);
};

const buildHistorySample = (sheetOrSample, options) =>
  normalizeCountryStatHistorySample(sheetOrSample) ||
  buildCountryStatHistorySample(sheetOrSample, options);

export const normalizeCountryStatsHistory = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const [polity, samples] of Object.entries(value)) {
    const key = clean(polity);
    if (!key) continue;
    const normalized = normalizeHistorySeries(samples);
    if (normalized.length) out[key] = normalized;
  }
  return out;
};

export const appendCountryStatHistorySample = (
  historyInput,
  polity,
  sheetOrSample,
  { date = "", round = 0 } = {},
) => {
  const key = clean(polity);
  if (!key) return normalizeCountryStatsHistory(historyInput);

  const history = normalizeCountryStatsHistory(historyInput);
  const sample = buildHistorySample(sheetOrSample, { date, round });
  if (!sample) return history;

  history[key] = appendHistorySample(history[key] || [], sample);
  return history;
};

// The series to draw for one polity: its stored samples, then the current sheet
// at the current date when that is newer than the last stored one. Stored history
// keeps only readings that changed, so without this point a sheet unchanged for
// years would end its line at the last change. For display only; never stored.
export const withCurrentCountryStatSample = (seriesInput, sheet, { date = "", round = 0 } = {}) => {
  const series = normalizeHistorySeries(seriesInput);
  const current = buildCountryStatHistorySample(sheet, { date, round });
  const last = series.at(-1);
  if (!current || (last && compareGameDates(last.date, current.date) >= 0)) return series;
  return [...series, current];
};

// Merged series keep one sample per reading too: a sample that reads like the
// one before it is dropped, as appendHistorySample would. Otherwise samples
// recovered from rollback snapshots (one per turn) put back the unchanged
// copies the stored history no longer keeps.
const withoutRepeatedReadings = (series) => series.filter((sample, index) =>
  index === 0 || historySampleValues(series[index - 1]) !== historySampleValues(sample));

export const mergeCountryStatsHistory = (...values) => {
  let out = {};
  for (const value of values) {
    const normalized = normalizeCountryStatsHistory(value);
    for (const [polity, samples] of Object.entries(normalized)) {
      out[polity] = withoutRepeatedReadings(normalizeHistorySeries([...(out[polity] || []), ...samples]));
    }
  }
  return out;
};

// Capture every sheet that CURRENTLY exists. This does not generate missing Stats
// and therefore adds no AI work to a turn. Repeated dates replace the prior sample,
// which makes same-day refreshes and GM edits deterministic rather than duplicative,
// and a sheet that reads as it did at its last sample adds nothing. The history is
// normalized once for the whole world, not once per polity.
export const captureCountryStatsHistory = (worldInput, { date = "", round = 0 } = {}) => {
  if (!worldInput || typeof worldInput !== "object" || Array.isArray(worldInput)) return worldInput;
  const countryStats = worldInput.countryStats && typeof worldInput.countryStats === "object"
    ? worldInput.countryStats
    : {};
  const history = normalizeCountryStatsHistory(worldInput.countryStatsHistory);

  for (const [polity, sheet] of Object.entries(countryStats)) {
    const key = clean(polity);
    const sample = key ? buildHistorySample(sheet, { date, round }) : null;
    if (sample) history[key] = appendHistorySample(history[key] || [], sample);
  }

  return {
    ...worldInput,
    countryStatsHistory: history,
  };
};

export const isCompleteCountryStatSheet = (value) => {
  const sheet = finalizeCountryStatSheet(value);
  if (!sheet || sheet.statsSchemaVersion !== COUNTRY_STATS_SCHEMA_VERSION) return false;
  if (!["capital", "continent", "government", "leader"].every((key) => clean(sheet[key]))) return false;
  if (!Number.isFinite(Number(sheet.stability))) return false;
  const expectedIndexKeys = normalizeIndexKeys(sheet.indexKeys) || INDEX_KEYS;
  if (!expectedIndexKeys.length || !expectedIndexKeys.every((key) => Number.isFinite(Number(sheet.indices?.[key])))) return false;
  if (!Array.isArray(sheet.territorialComponents)) return false;
  const nonterritorial = sheet.territorialScope === "nonterritorial";
  if (!nonterritorial && sheet.territorialComponents.length < 1) return false;
  if (!nonterritorial && !(Number(sheet.population?.total) > 0)) return false;
  if (!nonterritorial && (!(Number(sheet.economy?.gdp) > 0) || !(Number(sheet.economy?.gdpPerCapita) > 0))) return false;
  if (!["gdpGrowth", "inflation", "unemployment", "publicDebt", "budgetBalance"].every(
    (key) => Number.isFinite(Number(sheet.economy?.[key])),
  )) return false;
  if (!clean(sheet.economy?.currency)) return false;
  const breakdown = sheet.gdpBreakdown;
  if (!breakdown || breakdown.agriculture + breakdown.industry + breakdown.services !== 100) return false;
  return true;
};

export const isCompleteCustomCountryStatSheet = (value, expectedKeys = []) => {
  const sheet = normalizeCountryStatSheet(value);
  if (!sheet) return false;
  const definition=!Array.isArray(expectedKeys)&&expectedKeys?.custom?expectedKeys:null;
  const keys = (definition?statSheetKeys(definition):Array.isArray(expectedKeys)?expectedKeys:[]).map(clean).filter(Boolean);
  // An explicitly native-only custom presentation has no independent custom
  // numbers to complete. It is ready only once its hidden native backend exists.
  if (!keys.length) return Number.isSafeInteger(sheet.population?.total) && sheet.population.total >= 1;
  if (!sheet.customStats) return false;
  if(definition){const values=normalizeCustomStatValues(sheet.customStats,definition,{partial:true});return keys.every(key=>Object.hasOwn(values,key));}
  return keys.every((key) => Number.isFinite(sheet.customStats?.[key]) || readCompositionValue(sheet.customStats?.[key])!==null);
};

// Whether a tracked polity's sheet is complete enough for the periodic refresh
// to carry it: every one of the scenario's own values for a custom sheet
// (`customKeys`), the whole standard sheet otherwise. A polity without one is
// skipped until its first reading. The scheduler (gameplay.js) and the tracking
// panel (stats.jsx) both ask this, so the panel says what the scheduler does —
// it used to call any sheet at all "Stats ready".
export const isTrackedStatSheetReady = (value, customKeys = null) => {
  const sheet = normalizeCountryStatSheet(value);
  if (!sheet) return false;
  return Array.isArray(customKeys) ? isCompleteCustomCountryStatSheet(sheet, customKeys) : isCompleteCountryStatSheet(sheet);
};

export const buildEconomicConditionSummary = (value) => {
  const sheet = finalizeCountryStatSheet(value);
  if (!sheet || !sheet.economy) return "No canonical economic stat sheet is available yet.";

  const economy = sheet.economy;
  const growth = Number(economy.gdpGrowth);
  const inflation = Number(economy.inflation);
  const unemployment = Number(economy.unemployment);
  const debt = Number(economy.publicDebt);
  const balance = Number(economy.budgetBalance);
  const clauses = [];

  if (Number.isFinite(growth)) {
    clauses.push(growth <= -5 ? "severe contraction" : growth < -1 ? "economic contraction" : growth >= 5 ? "rapid growth" : growth > 1 ? "positive growth" : "near-stagnant growth");
  }
  if (Number.isFinite(inflation)) {
    if (inflation >= 20) clauses.push("very high inflation");
    else if (inflation >= 8) clauses.push("elevated inflation");
    else if (inflation < 0) clauses.push("deflation");
    else if (inflation <= 3) clauses.push("contained inflation");
  }
  if (Number.isFinite(unemployment)) {
    if (unemployment >= 15) clauses.push("very high unemployment");
    else if (unemployment >= 8) clauses.push("high unemployment");
  }
  if (Number.isFinite(debt)) {
    if (debt >= 120) clauses.push("very heavy public debt");
    else if (debt >= 80) clauses.push("high public debt");
  }
  if (Number.isFinite(balance)) {
    if (balance <= -10) clauses.push("extreme fiscal deficit");
    else if (balance <= -5) clauses.push("large fiscal deficit");
    else if (balance >= 3) clauses.push("strong fiscal surplus");
  }

  const position = clauses.length ? clauses.join(", ") : "broadly moderate recorded conditions";
  return `${position}. Economic stress constrains the cost and financing of major programs; it does not make them impossible. Extraordinary spending may require borrowing, taxation, cuts elsewhere, foreign finance, or acceptance of inflation/debt consequences.`;
};


const compactEconomicNumber = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  const abs = Math.abs(number);
  if (abs >= 1e12) return `${Math.round((number / 1e12) * 10) / 10}T`;
  if (abs >= 1e9) return `${Math.round((number / 1e9) * 10) / 10}B`;
  if (abs >= 1e6) return `${Math.round((number / 1e6) * 10) / 10}M`;
  if (abs >= 1e3) return `${Math.round((number / 1e3) * 10) / 10}K`;
  return `${Math.round(number * 10) / 10}`;
};

// `conditions: false` leaves off the plain-words reading and the note on what
// economic stress means for programmes, for a list of several powers.
export const buildCompactEconomicContext = (value, { name = "", conditions = true } = {}) => {
  const sheet = finalizeCountryStatSheet(value);
  if (!sheet || !sheet.economy) return "";

  const economy = sheet.economy;
  const breakdown = sheet.gdpBreakdown || {};
  const indices = sheet.indices || {};
  const fields = [
    Number.isFinite(Number(economy.gdp)) ? `GDP-eq $${compactEconomicNumber(economy.gdp)}` : "",
    Number.isFinite(Number(economy.gdpGrowth)) ? `growth ${Number(economy.gdpGrowth)}%` : "",
    Number.isFinite(Number(economy.inflation)) ? `inflation ${Number(economy.inflation)}%` : "",
    Number.isFinite(Number(economy.unemployment)) ? `unemployment ${Number(economy.unemployment)}%` : "",
    Number.isFinite(Number(economy.publicDebt)) ? `debt ${Number(economy.publicDebt)}% GDP` : "",
    Number.isFinite(Number(economy.budgetBalance)) ? `budget ${Number(economy.budgetBalance)}% GDP` : "",
    Number.isFinite(Number(breakdown.industry)) ? `industry ${Number(breakdown.industry)}%` : "",
    Number.isFinite(Number(indices.foodAutonomy)) ? `food autonomy ${Number(indices.foodAutonomy)}/100` : "",
    Number.isFinite(Number(indices.energyAutonomy)) ? `energy autonomy ${Number(indices.energyAutonomy)}/100` : "",
    Number.isFinite(Number(indices.economicIndependence)) ? `economic independence ${Number(indices.economicIndependence)}/100` : "",
  ].filter(Boolean);

  if (!fields.length) return "";
  const prefix = clean(name);
  return `${prefix ? `${prefix}: ` : ""}${fields.join("; ")}.${conditions ? ` ${buildEconomicConditionSummary(sheet)}` : ""}`;
};

const formatStatFigure = (value, { decimals = 1 } = {}) => {
  const factor = 10 ** decimals;
  return (Math.round(Number(value) * factor) / factor).toLocaleString("en-US");
};

const formatSignedPercent = (value) => `${Number(value) > 0 ? "+" : ""}${formatStatFigure(value)}%`;

// The player's own sheet, line for line as the Stats panel shows it, for the
// advisor. Without it the advisor was told to "extrapolate" statistics from
// history and did: a player looking at 47% food autonomy was assured it was
// "over 80%". `definition` is the scenario's stats definition
// (statsSheet.js); a custom sheet's values ride in customStats under its own
// labels. `intelligence` is the service rating the panel shows beside it.
// The recorded samples behind the panel's Advanced statistics, newest last, so
// "show me our energy over time" charts the record rather than a guess.
const describeStatsTrend = (samples, { limit = 6 } = {}) => {
  const series = normalizeHistorySeries(samples).slice(-Math.max(0, limit));
  if (series.length < 2) return "";
  const fields = [
    ["stability", "stability", (v) => `${Math.round(v)}`],
    ["foodAutonomy", "food", (v) => `${Math.round(v)}%`],
    ["energyAutonomy", "energy", (v) => `${Math.round(v)}%`],
    ["gdp", "GDP", (v) => `$${compactEconomicNumber(v)}`],
    ["gdpGrowth", "growth", (v) => formatSignedPercent(v)],
    ["inflation", "inflation", (v) => `${formatStatFigure(v)}%`],
    ["unemployment", "unemployment", (v) => `${formatStatFigure(v)}%`],
    ["population", "population", (v) => compactEconomicNumber(v)],
  ];
  return series.map((sample) => {
    const shown = fields
      .filter(([key]) => sample[key] != null && finite(sample[key]))
      .map(([key, label, format]) => `${label} ${format(Number(sample[key]))}`);
    return shown.length ? `  ${sample.date}: ${shown.join(", ")}` : "";
  }).filter(Boolean).join("\n");
};

export const describeCountryStatsForAdvisor = (value, { name = "", definition = null, intelligence = null, militaryPower = undefined, militaryReadiness = null, history = null, displayCurrency = "USD" } = {}) => {
  const sheet = finalizeCountryStatSheet(value);
  if (!sheet || typeof sheet !== "object") return "";
  const lines = [];
  const identity = [
    sheet.government ? `government ${sheet.government}` : "",
    sheet.leader ? `leader ${sheet.leader}` : "",
    sheet.capital ? `capital ${sheet.capital}` : "",
  ].filter(Boolean);
  if (identity.length) lines.push(`Government: ${identity.join("; ")}`);
  if (finite(sheet.stability)) lines.push(`National stability: ${Math.round(sheet.stability)}/100`);
  const hasExplicitIntelligence = definition?.custom && definition.sections?.some(section => section.stats?.some(stat => stat.nativeMetric === "intelligenceService"));
  if (!hasExplicitIntelligence && intelligence != null && finite(intelligence)) lines.push(`Intelligence service: ${Math.round(Number(intelligence))}/100`);
  const hasExplicitPower = definition?.custom && definition.sections?.some(section => section.stats?.some(stat => stat.nativeMetric === "militaryPower"));
  if (!hasExplicitPower && militaryPower !== undefined) lines.push("Military power: " + (typeof militaryPower === "number" && Number.isFinite(militaryPower) && militaryPower >= 0 ? formatStatFigure(militaryPower,{decimals:1}) + " (equivalent thousands of ordinary soldiers)" : "not assessed; do not invent a rating"));

  if (definition?.custom && Array.isArray(definition.sections)) {
    const allRows=definition.sections.flatMap(section=>section.stats??[]);
    for (const section of definition.sections) {
      const rows = (section.stats || [])
        .map((stat) => {
          const resolved=resolveNationalStatReading(stat,sheet,{intelligence,militaryPower,militaryReadiness});
          if(resolved.status==="context-required")return stat.label+" (see own-government financial context, if available)";
          if(resolved.status!=="ready")return stat.label+" ("+(resolved.status==="review-required"?"source review required; do not quote a conflicting reading":"not assessed")+")";
          if(stat.kind==="composition"){
            const reading=resolved.value,denominator=resolveCompositionDenominator(stat,allRows,sheet);
            if(!denominator)return stat.label+" "+describeComposition(reading,stat.composition);
            if(denominator.status!=="ready")return stat.label+" "+describeComposition(reading,stat.composition)+" (denominator unavailable; do not invent amounts)";
            const source=denominator.stat,amounts=compositionAmounts(reading,denominator.value,source.decimals);
            const unit=source.nativeMetric==="gdp"?"2026 USD":source.suffix||"";
            const format=n=>(source.nativeMetric==="gdp"?"":source.prefix||"")+formatStatFigure(n,{decimals:source.decimals??0})+(unit?" "+unit:"");
            return stat.label+" ("+source.label+": "+format(denominator.value)+"): "+compositionCategories(reading,stat.composition).map(c=>c.label+" "+reading.shares[c.key]/100+"%"+(amounts?" ("+format(amounts[c.key])+")":"")).join(", ");
          }
          const figure = formatStatFigure(resolved.value, { decimals: stat.decimals ?? 0 });
          const nativeGdp=stat.nativeMetric==="gdp"||stat.nativeMetric==="gdpPerCapita";
          const shown = stat.nativeMetric === "militaryPower" ? figure+" (equivalent thousands of ordinary soldiers)"
            : stat.kind === "index" ? figure+"/100"
            : stat.kind === "percentage" ? figure+"%"+(stat.nativeMetric==="gdpGrowthMonthly"?"/month (effective)": ["gdpGrowth","annualPopulationGrowth"].includes(stat.nativeMetric)?"/year":"")
              : nativeGdp ? "$"+figure+" (2026 USD)" : (stat.prefix||"")+figure+(stat.suffix?" "+stat.suffix:"");
          return `${stat.label} ${shown}`;
        });
      if (rows.length) lines.push(`${section.label}: ${rows.join("; ")}`);
    }
  } else if (sheet.indices) {
    const rows = DEFAULT_STAT_INDEX_ROWS
      .filter((row) => finite(sheet.indices[row.key]))
      .map((row) => `${row.label} ${Math.round(sheet.indices[row.key])}%`);
    if (rows.length) lines.push(`Strategic indices (0-100%): ${rows.join("; ")}`);
  }

  if (finite(sheet.population?.total)) lines.push(`Total population: ${compactEconomicNumber(sheet.population.total)}`);
  if (finite(sheet.population?.annualGrowthRate)) lines.push("Annual population growth: "+formatSignedPercent(sheet.population.annualGrowthRate)+"/year");

  const economy = sheet.economy || {};
  const economic = [
    finite(economy.gdp) ? `GDP $${compactEconomicNumber(economy.gdp)} (2026-USD equivalent)` : "",
    finite(economy.gdpGrowth) ? `growth ${formatSignedPercent(economy.gdpGrowth)}` : "",
    finite(economy.gdpPerCapita) ? `GDP per capita $${formatStatFigure(economy.gdpPerCapita, { decimals: 0 })}` : "",
    finite(economy.inflation) ? `inflation ${formatStatFigure(economy.inflation)}%` : "",
    finite(economy.unemployment) ? `unemployment ${formatStatFigure(economy.unemployment)}%` : "",
    finite(economy.publicDebt) ? `public debt ${formatStatFigure(economy.publicDebt)}% of GDP` : "",
    finite(economy.budgetBalance) ? `budget balance ${formatSignedPercent(economy.budgetBalance)} of GDP` : "",
    economy.currency ? `domestic currency ${economy.currency}` : "",
  ].filter(Boolean);
  if (economic.length) lines.push(`Economy: ${economic.join("; ")}`);
  const currency=normalizeEconomicDisplayCurrency(displayCurrency);
  if(currency!=="USD"){
    const equivalents=[finite(economy.gdp)?"GDP "+formatEconomicDisplayValue(economy.gdp,currency,{compact:false}):"",
      finite(economy.gdpPerCapita)?"GDP per capita "+formatEconomicDisplayValue(economy.gdpPerCapita,currency,{compact:false}):""].filter(Boolean);
    if(equivalents.length)lines.push("Player display currency ("+currency+", 2026 equivalent): "+equivalents.join("; "));
  }

  const breakdown = sheet.gdpBreakdown || {};
  const shares = ["agriculture", "industry", "services"]
    .filter((key) => finite(breakdown[key]))
    .map((key) => `${key} ${formatStatFigure(breakdown[key])}%`);
  if (shares.length) lines.push(`GDP breakdown: ${shares.join(", ")}`);

  if (!lines.length) return "";
  const trend = describeStatsTrend(history);
  if (trend) lines.push(`Recorded trend (oldest first; use these for any chart over time):\n${trend}`);
  const who = clean(name) || "the player's polity";
  return `[Official National Statistics — ${who}]
These are the government's own current figures for ${who}: exactly what the player sees on their statistics sheet. They are authoritative and override any instruction above to estimate, extrapolate or give ranges for these statistics. Whenever the player asks about any of them, quote these figures; never replace them with historical estimates, never contradict them, and never tell the player they are mistaken about them. If anything you said earlier in this conversation disagrees with them, these figures are right and you should correct yourself. For a statistic not listed here, you may still estimate, but say it is an estimate.
${lines.map((line) => `- ${line}`).join("\n")}`;
};

const ratioOutside = (value, reference, lower, upper) => {
  if (!(Number(reference) > 0) || !(Number(value) >= 0)) return false;
  const ratio = Number(value) / Number(reference);
  return ratio < lower || ratio > upper;
};

const evidenceMentionsGeography = (evidenceText, geography) => {
  const evidence = clean(evidenceText).toLocaleLowerCase();
  const target = clean(geography).toLocaleLowerCase();
  if (!evidence || !target || target.length < 4) return false;
  return evidence.includes(target);
};

// Conservative native continuity guard for on-demand reassessments. It is NOT a
// macroeconomic simulator: it only prevents a fresh model call from silently
// re-baselining surviving components or macro indicators without enough elapsed
// time / supplied campaign evidence. Territory changes are handled structurally
// by the native component plan and therefore bypass this guard for changed rows.
export const guardCountryStatContinuity = (
  previousValue,
  candidateValue,
  {
    elapsedYears = 0,
    evidenceText = "",
    territoryChanged = false,
    // Components whose values THIS assessment set by a per-component split. That
    // split is their first real value, not a re-roll: holding it to the band
    // around a region-count estimate would restore the very number it replaces.
    freshlySplitGeographies = [],
  } = {},
) => {
  const previous = finalizeCountryStatSheet(previousValue);
  const candidate = finalizeCountryStatSheet(candidateValue);
  if (!previous || !candidate) return { sheet: candidate, restored: [] };

  const previousComponents = new Map(
    normalizeTerritorialComponents(previous.territorialComponents)
      .map((component) => [componentKey(component.geography), component]),
  );
  const restored = [];
  const years = Math.max(0, Number(elapsedYears) || 0);
  const genericEvidence = Boolean(clean(evidenceText));
  const freshlySplit = new Set((Array.isArray(freshlySplitGeographies) ? freshlySplitGeographies : []).map(componentKey));

  let components = normalizeTerritorialComponents(candidate.territorialComponents)
    .map((component) => {
      const prior = previousComponents.get(componentKey(component.geography));
      if (!prior || freshlySplit.has(componentKey(component.geography))) return component;

      const specificEvidence = evidenceMentionsGeography(evidenceText, component.geography);
      // Longer spans naturally permit larger cumulative demographic/productivity
      // changes. Fresh explicit evidence widens the band, and a legal-territory
      // change widens it further because the SAME base-geography bucket may now
      // cover a different subset of regions. Surviving matched components are still
      // guarded rather than globally unlocked by one annexation elsewhere.
      const territorialMultiplier = territoryChanged ? 1.6 : 1;
      const populationSwing = Math.min(1.25, 0.5 + years * 0.03) * (genericEvidence ? 1.2 : 1) * territorialMultiplier;
      const productivitySwing = Math.min(1.75, 0.5 + years * 0.05) * (genericEvidence ? 1.25 : 1) * territorialMultiplier;
      const popLower = 1 / (1 + populationSwing);
      const popUpper = 1 + populationSwing;
      const pcLower = 1 / (1 + productivitySwing);
      const pcUpper = 1 + productivitySwing;

      const next = { ...component };

      if (
        ratioOutside(component.population, prior.population, popLower, popUpper) &&
        !specificEvidence
      ) {
        restored.push({
          geography: component.geography,
          field: "population",
          attempted: component.population,
          restored: prior.population,
        });
        next.population = prior.population;
      }

      const extremePc = ratioOutside(component.gdpPerCapita, prior.gdpPerCapita, 0.5, 2);
      if (
        (
          ratioOutside(component.gdpPerCapita, prior.gdpPerCapita, pcLower, pcUpper) ||
          extremePc
        ) &&
        !specificEvidence
      ) {
        restored.push({
          geography: component.geography,
          field: "gdpPerCapita",
          attempted: component.gdpPerCapita,
          restored: prior.gdpPerCapita,
        });
        next.gdpPerCapita = prior.gdpPerCapita;
      }

      return next;
    });

  let guarded = finalizeCountryStatSheet({
    ...candidate,
    territorialComponents: components,
  });

  // With no new economic evidence, a short-span refresh should not randomly
  // re-roll macro rates by double-digit percentage points. These are absolute
  // indicators, not deltas.
  if (!genericEvidence && years <= 2 && previous.economy && guarded?.economy) {
    const thresholds = {
      gdpGrowth: 8,
      inflation: 10,
      unemployment: 8,
      publicDebt: 25,
      budgetBalance: 8,
    };
    const economy = { ...guarded.economy };
    for (const [field, threshold] of Object.entries(thresholds)) {
      const before = Number(previous.economy[field]);
      const after = Number(guarded.economy[field]);
      if (!Number.isFinite(before) || !Number.isFinite(after)) continue;
      if (Math.abs(after - before) <= threshold) continue;
      restored.push({ geography: "whole polity", field, attempted: after, restored: before });
      economy[field] = before;
    }
    guarded = finalizeCountryStatSheet({ ...guarded, economy });
  }

  return { sheet: guarded, restored };
};
