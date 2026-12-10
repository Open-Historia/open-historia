/*! Open Historia - explicit review of a custom sheet's unresolved native territorial backend. */
import { aggregateTerritorialEconomy, appendCountryStatHistorySample, hasPendingNativeTerritory, COUNTRY_STATS_POPULATION_CALIBRATION_VERSION, normalizeCountryStatSheet, normalizeStatsTerritorialMembership, normalizeTerritorialComponents } from "./countryStats.js";
import { applyCountryStatPatchToWorld } from "./gameState.js";
import { isGameDate } from "./gameDates.js";
import { initialStatsBackendCalibrationError } from "./statsBackendCalibration.js";
import { validateNativeEconomicCalibration } from "./countryStatsCalibration.js";
import { statAssessmentContext } from "./statAssessmentReceipts.js";
import { reconcileNativeTerritory } from "./nativeStatsTerritorialReconciliation.js";
import { normalizeNativeScopeReview } from "./nativeStatsScopeReview.js";
import { reservedNativeRegionsOf, unallocatedNativeRegionIds } from "./nativeStatsUnallocatedTerritory.js";
import { sha256HexPure } from "./sha256.js";

const record = value => value && typeof value === "object" && !Array.isArray(value);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const positive = n => typeof n === "number" && Number.isFinite(n) && n > 0;
const fold = value => String(value ?? "").trim().toLowerCase();
const own = (o,k) => Object.hasOwn(o ?? {},k);
const snapshot = sheet => normalizeCountryStatSheet(sheet);
const CONTINUITY_KEYS = new Set(["assessedDate","assessedRound","stateFingerprint","territorialFingerprint","populationCalibrationVersion","accountedEventIds","semanticSplitComponents"]);
const MODES = new Set(["historical_start","counterfactual_start","campaign_reconstruction"]);

// A repair is an explicit option, never a new automatic reassessment trigger.
// Established unheld ledgers, intentionally landless actors and population-
// only scenarios are outside this operation. Held ledgers need a real rebase.
export const nativeStatsCalibrationEligible = (sheet,definition) => Boolean(definition?.custom)
  && Boolean(sheet) && sheet.territorialScope !== "nonterritorial"
  && (sheet.continuity?.progressionBlocked === true || hasPendingNativeTerritory(sheet) || !sheet.territorialComponents?.length)
  && positive(sheet.population?.total) && positive(sheet.economy?.gdp);

// Solo foreign repair is limited to an actual native geographical hold; it
// cannot become a general-purpose calibration of any foreign economy.
export const nativeStatsCalibrationIntent = (sheet, requested) => {
  const established = Boolean(aggregateTerritorialEconomy(sheet?.territorialComponents));
  const intent = requested ?? (established ? "reconcile" : "reconstruct");
  if(hasPendingNativeTerritory(sheet)&&intent!=="reconcile")throw new Error("Unassessed territory requires scope-only reconciliation.");
  if (established ? !["reconcile","revalue"].includes(intent) : intent!=="reconstruct") {
    throw new Error("Native calibration intent does not match the existing economic ledger.");
  }
  return intent;
};
export const nativeStatsCalibrationAllowed = (sheet,definition,{own=false,shared=false,intent}={}) => {
  if (shared || !nativeStatsCalibrationEligible(sheet,definition)) return false;
  try {
    return nativeStatsCalibrationIntent(sheet,intent)==="revalue" ? own
      : own || sheet.continuity?.progressionBlocked === true;
  } catch { return false; }
};

const readings = sheet => ({
  gdp: sheet.economy.gdp,
  population: sheet.population.total,
  publicDebt: sheet.economy.publicDebt ?? null,
  budgetBalance: sheet.economy.budgetBalance ?? null,
});

const estimatePatch = (basis,estimate) => {
  const territory = basis.territory;
  if (!record(territory) || !["legal","de_facto_state"].includes(territory.mode) || !territory.fingerprint
    || !Array.isArray(territory.plan) || !territory.plan.length) throw new Error("A mapped territorial basis is required for native calibration.");
  if (!record(estimate) || !Array.isArray(estimate.components)) throw new Error("Native calibration requires exact component estimates.");
  const components = normalizeTerritorialComponents(estimate.components);
  if (!same(components,estimate.components)) throw new Error("Native calibration components are not canonical.");
  const actual = components.map(row=>fold(row.geography)).sort();
  const planned = territory.plan.map(row=>fold(row.geography)).sort();
  if (new Set(planned).size !== planned.length || !same(actual,planned)) throw new Error("Native calibration does not match the current territorial plan.");
  const pop = estimate.populationCalibration, econ = estimate.economicCalibration;
  if (!record(pop) || !MODES.has(pop.mode) || !String(pop.historyAuthorityCutoff ?? "").trim() || !String(pop.basis ?? "").trim()) throw new Error("Native calibration requires population evidence.");
  const error = validateNativeEconomicCalibration({ calibration:econ,populationCalibration:pop,components,eligibleEvidenceIds:basis.economicEvidenceIds,currentDate:basis.date });
  if (error) throw new Error(error);
  const aggregate = aggregateTerritorialEconomy(components);
  const scale = initialStatsBackendCalibrationError({population:aggregate?.population,gdp:aggregate?.gdp});
  if (scale) throw new Error(scale);
  const continuity = estimate.continuity;
  if (!record(continuity) || Object.keys(continuity).some(key=>!CONTINUITY_KEYS.has(key))
    || continuity.assessedDate!==basis.date || continuity.assessedRound!==basis.round
    || continuity.territorialFingerprint!==territory.fingerprint || !continuity.stateFingerprint
    || !Number.isSafeInteger(continuity.populationCalibrationVersion) || continuity.populationCalibrationVersion!==COUNTRY_STATS_POPULATION_CALIBRATION_VERSION
    || !Array.isArray(continuity.accountedEventIds)) throw new Error("Invalid native calibration checkpoint.");
  return {territorialScope:"mapped",territorialComponents:components};
};

const applyEstimate = (world,basis,estimate,intent,accounting) => {
  const {country,date,round}=basis;
  const prior=snapshot(world.countryStats[country]);
  const patch=intent==="reconcile"
    ? {territorialScope:"mapped",territorialComponents:accounting.components}
    : estimatePatch(basis,estimate);
  const membership=normalizeStatsTerritorialMembership(basis.territory.membership);
  if(basis.territory.membership!==undefined && (!membership?.length
      || !same(membership.map(r=>fold(r.geography)).sort(),patch.territorialComponents.map(r=>fold(r.geography)).sort()))) {
    throw new Error("Native calibration membership does not match the component plan.");
  }
  const continuity=intent==="reconcile" ? {
    assessedDate:date,assessedRound:round,territorialFingerprint:basis.territory.fingerprint,
    ...(prior.continuity?.populationCalibrationVersion?{populationCalibrationVersion:prior.continuity.populationCalibrationVersion}:{}),
    ...(prior.continuity?.stateFingerprint?{stateFingerprint:prior.continuity.stateFingerprint}:{}),
    accountedEventIds:prior.continuity?.accountedEventIds ?? [],
    // Reconciliation changes scope, not which economic evidence was assessed.
    semanticSplitComponents:(prior.continuity?.semanticSplitComponents ?? []).filter(row=>
      accounting.components.some(component=>same(component,prior.territorialComponents.find(old=>fold(old.geography)===fold(row.geography))))
      && accounting.components.some(component=>fold(component.geography)===fold(row.geography))),
  } : estimate.continuity;
  const sourceMembership=intent==="reconcile"?accounting.membership:membership;
  const reviewedScope=intent==="reconcile"?normalizeNativeScopeReview(prior,basis.scopeReview):undefined;
  const scopeProvenance=reviewedScope?{
    date,round,source:reviewedScope.source,
    digest:sha256HexPure(JSON.stringify([basis.sourceDigest,basis.territory.fingerprint,reviewedScope])),
    additionSources:reviewedScope.additions.map(row=>({regionIds:row.regionIds,source:row.source})),
  }:undefined;
  // Work on a private mutation copy. Finance-aware merge keeps exact booked
  // principal and residual amounts; no cash, project or custom field is edited.
  const next={...world,countryStats:{...world.countryStats}};
  const sheet=applyCountryStatPatchToWorld(next,country,patch,{
    replaceComponents:true,allowPerCapitaRescale:false,nativeTerritorialCompletion:intent==="reconcile",
    continuity:{...continuity,...(sourceMembership?{territorialMembership:sourceMembership}:{}),
      ...(scopeProvenance?{territorialScopeReview:scopeProvenance}:{})},
    assessmentContext:statAssessmentContext(intent==="revalue"?"manual-native-revaluation":intent==="reconcile"?"manual-native-reconciliation":"manual-native-calibration",[],[]),date,round,
  });
  if (!sheet) throw new Error("Native calibration target is no longer an active polity.");
  next.countryStatsHistory=appendCountryStatHistorySample(world.countryStatsHistory,country,sheet,{date,round});
  return next;
};

export const previewNativeStatsCalibration = ({world,basis,estimate}={}) => {
  if (!record(basis) || !isGameDate(basis.date) || !Number.isSafeInteger(basis.round) || basis.round<0
    || typeof basis.country!=="string" || !basis.country || !/^[0-9a-f]{64}$/.test(basis.sourceDigest??"")
    || !Array.isArray(basis.economicEvidenceIds) || !own(world?.countryStats,basis.country)) throw new Error("A current campaign calibration basis is required.");
  const reserved=unallocatedNativeRegionIds(world);
  if(reservedNativeRegionsOf(world,basis.country).length||basis.territory?.membership?.some(row=>row.regionIds.some(id=>reserved.has(id))))
    throw new Error("Native calibration cannot replace an indivisible unallocated stock.");
  const prior=snapshot(world.countryStats[basis.country]);
  if (!nativeStatsCalibrationEligible(prior,basis.definition)) throw new Error("The native backend is not eligible for this calibration.");
  const intent=nativeStatsCalibrationIntent(prior,basis.intent);
  if(intent==="reconcile" && estimate!==undefined) throw new Error("Territorial reconciliation cannot authorize an economic revaluation.");
  if(intent!=="reconcile" && basis.scopeReview!==undefined)throw new Error("Territorial scope review cannot authorize an economic revaluation.");
  const accounting=intent==="reconcile"?reconcileNativeTerritory(world,basis,prior):null;
  const next=applyEstimate(world,basis,estimate,intent,accounting);
  const revised=next.countryStats[basis.country];
  return {basis:structuredClone(basis),intent,...(estimate!==undefined?{estimate:structuredClone(estimate)}:{}),
    ...(accounting?{accounting}:{}),expectedPrevious:prior,expectedNext:revised,before:readings(prior),after:readings(revised)};
};

export const applyReviewedNativeStatsCalibration = ({world,basis,review,approved,revaluationApproved=false}={}) => {
  if (approved!==true) throw new Error("Native calibration requires explicit approval.");
  if (!review || !same(basis,review.basis) || !same(snapshot(world?.countryStats?.[basis?.country]),review.expectedPrevious)) throw new Error("The campaign or native calibration basis changed. Review it again.");
  const fresh=previewNativeStatsCalibration({world,basis,estimate:review.estimate});
  if (!same(fresh,review)) throw new Error("The native calibration review changed. Review it again.");
  if(fresh.intent==="revalue" && revaluationApproved!==true) throw new Error("Economic revaluation requires separate explicit approval.");
  return applyEstimate(world,basis,review.estimate,fresh.intent,fresh.accounting);
};
