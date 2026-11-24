/*! Open Historia — initial hidden Stats backend coherence, not an economy simulator. */

// GDP uses the existing native ledger's constant 2026-USD nominal-output
// convention. The author/source population is meaningful only at the exact
// campaign start, not decades later after alternate-history demographic shifts.
// Never fix a bad AI output by silently multiplying GDP by a billion.
export const STATS_BACKEND_ACCOUNTING_UNIT = "constant-2026-USD";

const valueNumber = (value) => {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const positivePerHead = (backend) => {
  const population = valueNumber(backend?.population);
  const gdp = valueNumber(backend?.gdp);
  return population > 0 && gdp > 0 ? gdp / population : null;
};

/**
 * Return a targeted retry/error for an AI-created initial hidden backend.
 * Never applied retroactively to a saved world or accepted event transaction.
 *
 * This is deliberately conservative. A tiny polity can have tiny GDP; an
 * economy that has suffered a *canonical* collapse keeps its existing record.
 * Evidence-backed first readings for large populations must use the same
 * nominal 2026-USD currency as native Projects/countryStats.
 *
 * Unknown peer scales cannot be fabricated; a no-reference initial assessment
 * remains an estimate and may require later author review.
 */
export const initialStatsBackendCalibrationError = (candidate, {
  authoritativePopulation = null,
  comparableBackends = [],
  allowPopulationOnly = false,
} = {}) => {
  const population = valueNumber(candidate?.population);
  const gdp = valueNumber(candidate?.gdp);
  if (!(population >= 1) || !Number.isSafeInteger(Math.round(population)) || population > 2e10) {
    return "Initial hidden Stats backend requires a finite, positive population count at most 20 billion.";
  }
  if ((!(gdp > 0) || gdp > 1e18)
      && !(allowPopulationOnly && candidate?.gdp === undefined)) {
    return "Initial hidden Stats backend requires a finite positive annual GDP in constant 2026 USD, not a missing or abbreviated number.";
  }
  const authored = valueNumber(authoritativePopulation);
  if (authored >= 1) {
    const deviation = Math.abs(population - authored) / authored;
    if (deviation > 0.05) {
      return `Initial population ${population} conflicts with scenario-authored population ${authored}. At game start, use the scenario's canonical population, not an ungrounded estimate.`;
    }
  }
  if (gdp === null && allowPopulationOnly && candidate?.gdp === undefined) return "";
  // A whole economy for at least 100,000 living inhabitants cannot plausibly
  // consist of less than one US cent of annual nominal output per inhabitant.
  // This catches 4-USD nation GDP and "GDP in billions" submitted as 4 without
  // imposing a GDP minimum on tiny/historical/fantasy polities.
  if (population >= 100_000 && gdp / population < 0.01) {
    return "Initial national GDP is implausibly small relative to its population in constant 2026 USD. Return the full absolute annual amount (e.g. 4000000000, not 4 meaning four billion) or explicitly leave this backend unassessed.";
  }
  const references = (Array.isArray(comparableBackends) ? comparableBackends : [])
    .map(positivePerHead).filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  if (references.length >= 2) {
    const index = Math.floor(references.length / 2);
    const typical = references.length % 2 ? references[index] : (references[index - 1] + references[index]) / 2;
    const ratio = Math.max(typical / (gdp / population), (gdp / population) / typical);
    if (ratio > 1_000_000) {
      return "Initial GDP per capita differs by more than a millionfold from established in-game Stats backends. Verify the constant-2026-USD unit and full absolute number; do not overwrite native canon with an incompatible monetary scale.";
    }
  }
  return "";
};

/**
 * Only for incremental AI updates that might be establishing a GDP baseline
 * for the FIRST time. An existing canonical GDP is never recalibrated by this
 * guard, even if it looks odd by real-world standards. Where GDP is new but
 * population was already canonical, use that established headcount to inspect
 * the proposed full national output (no rate or unit scaling is ever applied).
 */
export const initialHiddenBackendUpdateError = (
  update,
  previousSheet,
  { authoritativePopulation = null, comparableBackends = [] } = {},
) => {
  if (!update || typeof update !== "object" || Array.isArray(update)) return "";
  if (valueNumber(previousSheet?.economy?.gdp) > 0) return "";
  if (update.gdp === undefined && update.population === undefined) return "";
  const previousPopulation = valueNumber(previousSheet?.population?.total);
  const candidate = {
    population: update.population ?? previousPopulation,
    ...(update.gdp !== undefined ? { gdp: update.gdp } : {}),
  };
  return initialStatsBackendCalibrationError(candidate, {
    authoritativePopulation,
    comparableBackends,
    allowPopulationOnly: update.gdp === undefined,
  });
};
