// A different day or round is not new economic evidence. Native progression
// owns date movement; AI Refresh only reassesses changed canonical evidence.
const establishedBasisMatches = ({
  forceReassess = false,
  rebuildNumericBaseline = false,
  previousComplete = false,
  territorialCoverageMatches = false,
  previousStateFingerprint = "",
  previousTerritorialFingerprint = "",
  territorialFingerprint = "",
  progressionBlocked = false,
  indexContractMatches = true,
} = {}) => Boolean(
  !forceReassess &&
  !rebuildNumericBaseline &&
  !progressionBlocked &&
  indexContractMatches &&
  previousComplete &&
  territorialCoverageMatches &&
  previousStateFingerprint &&
  previousTerritorialFingerprint === territorialFingerprint
);

export const mayReuseCountryStatsAssessment = (basis = {}) =>
  establishedBasisMatches(basis) && (basis.unaccountedEconomicEvents ?? 0) === 0;

// The normal assessment has authority over changed national readings, not a
// replacement of regional estimates. Preserve the full route for actual native
// reconstruction, incomplete ledgers, pending semantic splits and guest bootstrap.
export const mayScopeStandardStatsAssessment = (basis = {}) =>
  establishedBasisMatches(basis) && !basis.needsComponentSplit && !basis.sharedGuestCommit
  && basis.indexContractMatches === true && basis.unaccountedEconomicEvents > 0;
