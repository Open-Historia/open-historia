/*! Open Historia - native validation of a shared guest's first Stats reading. AGPL-3.0-or-later. */
import { appendCountryStatHistorySample, COUNTRY_STATS_SCHEMA_VERSION, isCompleteCountryStatSheet, isCompleteCustomCountryStatSheet, mergeCountryStatPatch, normalizeCountryStatSheet } from "../../runtime/countryStats.js";
import { NATIONAL_NATIVE_METRICS, statSheetKeys } from "../../runtime/statIndexDefinitions.js";
import { projectFundingMode } from "../../runtime/projectEngine.js";
import { applyCountryStatPatchToWorld } from "../../runtime/gameState.js";
import { hasConflictStatsBackend, STATS_BACKEND_KEYS } from "../../runtime/statsBackend.js";
import { buildCustomStatsAssessment, customNativeAssessmentContinuity, readCustomStatsAssessment } from "./customStatsAssessment.js";
import { validateGameplayPayload } from "./gameplaySchemas.js";
import { sharedStatSheetClaimMatches } from "../../runtime/sharedStatSheetClaim.js";

const record = value => value && typeof value === "object" && !Array.isArray(value);
const keys = value => Object.keys(value ?? {}).sort();
const exact = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const canonical = value => Array.isArray(value) ? value.map(canonical) : record(value)
  ? Object.fromEntries(keys(value).map(key => [key,canonical(value[key])])) : value;
const same = (a,b) => exact(canonical(a),canonical(b));
const read = (value,path) => path.reduce((node,key) => node && Object.hasOwn(node,key) ? node[key] : undefined,value);
const fail = error => ({error,patch:null,continuity:null});
const fold = value => String(value ?? "").trim().toLowerCase();

// The guest acknowledges the date, round and exact native evidence checkpoint
// it assessed; it never authors host progression or receipt metadata.

export const readSharedStatSheet = (sheet,clock,basis,{comparableBackends=[]}={}) => {
  if (!basis || !sharedStatSheetClaimMatches(clock,basis) || !record(sheet)) return fail("The delegated Stats reading does not match the current host evidence checkpoint.");
  const {definition,indexRows,territory,visibleContinuity,fundingMode,authoritativePopulation}=basis;
  if (!definition || !record(visibleContinuity)) return fail("The host has no authoritative Stats basis.");
  if (definition.custom) {
    // Reconstruct the same scoped initial payload the native guest validator
    // accepted. No duplicate modern fields or fabricated display aliases.
    const plan=buildCustomStatsAssessment({previous:null,definition,decision:{reason:"incomplete-baseline"},fundingMode});
    const backend=Object.fromEntries(STATS_BACKEND_KEYS.map(key=>[key,read(sheet,key==="population"?["population","total"]:["economy",key])]).filter(([,value])=>value!==undefined));
    const nativeReadings=Object.fromEntries(plan.nativeReadingKeys.map(key=>[key,read(sheet,NATIONAL_NATIVE_METRICS[key].path)]).filter(([,value])=>value!==undefined));
    const payload={
      ...(Object.hasOwn(sheet,"customStats")?{customStats:sheet.customStats}:{}),
      ...(Object.keys(backend).length?{backend}:{}),
      ...(Object.keys(nativeReadings).length?{nativeReadings}:{}),
    };
    const reading=readCustomStatsAssessment(payload,plan,definition,{authoritativePopulation,comparableBackends});
    if (reading.error) return fail(reading.error);
    const canonicalSheet=mergeCountryStatPatch(null,reading.patch);
    if (!same(sheet,canonicalSheet)) return fail("The delegated custom Stats sheet contains unauthorized, inconsistent or noncanonical readings.");
    return {error:"",patch:reading.patch,continuity:{...visibleContinuity,...customNativeAssessmentContinuity(plan,null)}};
  }
  if (!territory || !Array.isArray(territory.plan) || !Array.isArray(indexRows)
      || sheet.statsSchemaVersion!==COUNTRY_STATS_SCHEMA_VERSION || Object.hasOwn(sheet,"continuity")) return fail("The delegated standard Stats sheet has invalid native metadata.");
  const {indexKeys,...statFields}=sheet;
  const expected=indexRows.map(row=>row.key).sort();
  if (!expected.length || !exact(keys(sheet.indices),expected)
      || (indexKeys!==undefined && (!Array.isArray(indexKeys)||!exact([...indexKeys].sort(),expected)))) return fail("The delegated Stats sheet does not match the scenario index contract.");
  const result=validateGameplayPayload("countryStatSheet",statFields);
  if (!result.valid) return fail(result.error);
  // The native sheet, as generated, is already finalized. A guest cannot
  // rely on normalization to clamp invalid fields or erase duplicate rows.
  const normalized=normalizeCountryStatSheet(sheet,{indexKeys:expected});
  if (!isCompleteCountryStatSheet(normalized) || !same(sheet,normalized)
      || (normalized.population?.total!==undefined && !Number.isSafeInteger(normalized.population.total))) return fail("The delegated Stats sheet is not a complete canonical reading.");
  const scope=territory.mode==="nonterritorial"?"nonterritorial":"mapped";
  if (territory.mode==="none" || normalized.territorialScope!==scope) return fail("The delegated Stats sheet does not match the host's territorial scope.");
  const actual=normalized.territorialComponents.map(row=>fold(row.geography)).sort();
  const planned=territory.plan.map(row=>fold(row.geography)).sort();
  if (scope==="mapped" && (!planned.length || !exact(actual,planned))) return fail("The delegated Stats sheet does not match the host's exact territorial geography.");
  // Components own aggregate population and GDP; do not rescale them through
  // redundant derived aggregate fields when the canonical writer merges them.
  const patch={...normalized};
  if (patch.territorialComponents.length) {
    const {total:_total,coreIntegrated:_core,otherTerritories:_other,...population}=patch.population??{};
    const {gdp:_gdp,gdpPerCapita:_pc,coreGdpPerCapita:_corePc,otherGdpPerCapita:_otherPc,...economy}=patch.economy??{};
    patch.population=population;patch.economy=economy;
  }
  return {error:"",patch,continuity:visibleContinuity};
};

// Shared readiness includes the native backend even for a presentation-only
// custom layout. A complete-looking sheet may still require host repair.
export const completeSharedStatSheetOf = (world, name, definition) => {
  const sheet = normalizeCountryStatSheet(world?.countryStats?.[name]);
  const complete = definition.custom
    ? isCompleteCustomCountryStatSheet(sheet, statSheetKeys(definition))
      && !buildCustomStatsAssessment({ previous: sheet, definition, fundingMode: projectFundingMode(world) }).requiredBackendKeys.length
      && hasConflictStatsBackend(sheet, projectFundingMode(world))
    : isCompleteCountryStatSheet(sheet);
  return complete ? sheet : null;
};

// Called only on the host's private mutation copy, inside its canonical
// write fence. The same real mutation seam is exercised by Node integration
// tests. No guest path can overwrite an established partial ledger.
export const applySharedStatSheetToWorld = (world, basis, reading, hasPrior) => {
  const {name,date,round,definition}=basis;
  if (completeSharedStatSheetOf(world,name,definition)) return null;
  if (typeof hasPrior!=="function" || hasPrior(world,name)) throw new Error("The Stats reading is no longer current. Ask again; no figures were written.");
  if (!reading || reading.error || !record(reading.patch) || !record(reading.continuity)) throw new Error("Invalid delegated Stats reading.");
  const next = applyCountryStatPatchToWorld(world,name,reading.patch,{
    ...(definition.custom?{}:{replaceComponents:true}),
    allowPerCapitaRescale:false,continuity:reading.continuity,
  });
  if (!completeSharedStatSheetOf(world,name,definition)) throw new Error("The delegated reading did not establish a complete native baseline.");
  world.countryStatsHistory=appendCountryStatHistorySample(world.countryStatsHistory,name,next,{date,round});
  return next;
};
