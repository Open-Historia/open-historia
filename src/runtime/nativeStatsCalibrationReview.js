/*! Open Historia - explicit review of a custom sheet's unresolved native territorial backend. */
import { aggregateTerritorialEconomy, appendCountryStatHistorySample, COUNTRY_STATS_POPULATION_CALIBRATION_VERSION, normalizeCountryStatSheet, normalizeTerritorialComponents } from "./countryStats.js";
import { applyCountryStatPatchToWorld } from "./gameState.js";
import { isGameDate } from "./gameDates.js";
import { initialStatsBackendCalibrationError } from "./statsBackendCalibration.js";
import { validateNativeEconomicCalibration } from "./countryStatsCalibration.js";
import { statAssessmentContext } from "./statAssessmentReceipts.js";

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
  && (sheet.continuity?.progressionBlocked === true || !sheet.territorialComponents?.length)
  && positive(sheet.population?.total) && positive(sheet.economy?.gdp);

// Solo foreign repair is limited to an actual native geographical hold; it
// cannot become a general-purpose calibration of any foreign economy.
export const nativeStatsCalibrationAllowed = (sheet,definition,{own=false,shared=false}={}) =>
  !shared && nativeStatsCalibrationEligible(sheet,definition)
  && (own || sheet.continuity?.progressionBlocked === true);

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

const applyEstimate = (world,basis,estimate) => {
  const {country,date,round}=basis;
  const patch=estimatePatch(basis,estimate);
  // Work on a private mutation copy. Finance-aware merge keeps exact booked
  // principal and residual amounts; no cash, project or custom field is edited.
  const next={...world,countryStats:{...world.countryStats}};
  const sheet=applyCountryStatPatchToWorld(next,country,patch,{
    replaceComponents:true,allowPerCapitaRescale:false,continuity:estimate.continuity,
    assessmentContext:statAssessmentContext("manual-native-calibration",[],[]),date,round,
  });
  if (!sheet) throw new Error("Native calibration target is no longer an active polity.");
  next.countryStatsHistory=appendCountryStatHistorySample(world.countryStatsHistory,country,sheet,{date,round});
  return next;
};

export const previewNativeStatsCalibration = ({world,basis,estimate}={}) => {
  if (!record(basis) || !isGameDate(basis.date) || !Number.isSafeInteger(basis.round) || basis.round<0
    || typeof basis.country!=="string" || !basis.country || !/^[0-9a-f]{64}$/.test(basis.sourceDigest??"")
    || !Array.isArray(basis.economicEvidenceIds) || !own(world?.countryStats,basis.country)) throw new Error("A current campaign calibration basis is required.");
  const prior=snapshot(world.countryStats[basis.country]);
  if (!nativeStatsCalibrationEligible(prior,basis.definition)) throw new Error("The native backend is not eligible for this calibration.");
  const next=applyEstimate(world,basis,estimate);
  const revised=next.countryStats[basis.country];
  return {basis:structuredClone(basis),estimate:structuredClone(estimate),expectedPrevious:prior,expectedNext:revised,before:readings(prior),after:readings(revised)};
};

export const applyReviewedNativeStatsCalibration = ({world,basis,review,approved}={}) => {
  if (approved!==true) throw new Error("Native calibration requires explicit approval.");
  if (!review || !same(basis,review.basis) || !same(snapshot(world?.countryStats?.[basis?.country]),review.expectedPrevious)) throw new Error("The campaign or native calibration basis changed. Review it again.");
  const fresh=previewNativeStatsCalibration({world,basis,estimate:review.estimate});
  if (!same(fresh,review)) throw new Error("The native calibration review changed. Review it again.");
  return applyEstimate(world,basis,review.estimate);
};
