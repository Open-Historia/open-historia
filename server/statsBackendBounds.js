// Existing native backend bounds, shared by provider schemas and strict assessment readers.
export const STATS_BACKEND_BOUNDS = Object.freeze({
  population: Object.freeze([1, 2e10]),
  gdp: Object.freeze([1, 1e18]),
  budgetBalance: Object.freeze([-100, 100]),
  publicDebt: Object.freeze([0, 1000]),
});
