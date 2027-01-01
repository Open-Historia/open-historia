/*! Open Historia — Modern Day's starting economy, AGPL-3.0-or-later (see LICENSE). */
import { seedModernDayGovernment } from "./modernDayGovernment.js";
import { openingFigures } from "./modernDayEconomyData.js";
import { withDerivedWholeGdpPerCapita } from "./nationalStatNumbers.js";
import { normalizeBaselineDefinition, seedScenarioStatBaselines } from "./scenarioStatBaselines.js";

const start = "2016-01-01";
const names = Object.keys(openingFigures);
const regionCount = names.reduce((total, key) => total + openingFigures[key].regions, 0);
export const isModernDayEconomy = (world, { game, scenarioId, custom }) => !custom && scenarioId === "default"
  && world?.builtInMap === "modern-day-world-2026-10-v1" && game?.startDate === start;

// Only use the opening map's data on the opening roster. In particular, a
// copy of the map in the editor is not the shipped Modern Day scenario.
const originalMap = (world, { allowBorderChanges = false } = {}) => {
  const polities = world.polityOverrides ?? {};
  if (Object.keys(polities).length !== names.length || Object.keys(world.customRegions ?? {}).length) return false;
  const owners = Object.values(world.regionOwnershipOverrides ?? {});
  if (owners.length !== regionCount) return false;
  const counts = new Map();
  for (const owner of owners) {
    if (!Object.hasOwn(openingFigures, owner)) return false;
    counts.set(owner, (counts.get(owner) ?? 0) + 1);
  }
  return names.every(name => {
    const polity = polities[name];
    const { mapPopulation, regions } = openingFigures[name];
    return polity?.name === name && polity.status === "active"
      && (polity.population ?? null) === mapPopulation
      && (allowBorderChanges || (counts.get(name) ?? 0) === regions);
  });
};

// A trust score is a campaign rule. Agreements use 50 as their neutral
// starting point. Existing diplomatic changes and explicit zeros take precedence.
const neutralReputation = 50;
const recorded = values => Object.fromEntries(Object.entries(values ?? {}).filter(([, value]) => value != null));
const metricKey = key => key === "stability" ? "nationalStability" : key;
export const isEstimatedIndicator = (key, metric, value) =>
  Boolean(openingFigures[key]?.estimates?.includes(metricKey(metric))) && isOpeningReading(key, metric, value);

export const needsOpeningIndicators = sheet => sheet?.stability == null
  || sheet.indices?.internationalReputation == null || sheet.economy?.publicDebt == null
  || sheet.economy?.budgetBalance == null || sheet.economy?.inflation == null
  || sheet.economy?.unemployment == null || sheet.economy?.gdpGrowth == null
  || sheet.population?.annualGrowthRate == null;

function withIndicators(world, key, sheet) {
  if (!sheet || !needsOpeningIndicators(sheet) || sheet.customStats || sheet?.continuity?.progressionBlocked
    || Array.isArray(sheet?.territorialComponents) || sheet?.territorialScope) return sheet;
  const { nationalStability, publicDebt, budgetBalance, inflation, unemployment, gdpGrowth, annualPopulationGrowth } = openingFigures[key].native;
  return {
    ...sheet,
    stability: sheet.stability ?? nationalStability,
    indices: { ...sheet.indices, internationalReputation: sheet.indices?.internationalReputation
      ?? world.internationalReputation?.[key] ?? neutralReputation },
    population: { ...sheet.population, annualGrowthRate: sheet.population?.annualGrowthRate ?? annualPopulationGrowth },
    economy: { ...sheet.economy, publicDebt: sheet.economy?.publicDebt ?? publicDebt,
      gdpGrowth: sheet.economy?.gdpGrowth ?? gdpGrowth, inflation: sheet.economy?.inflation ?? inflation,
      unemployment: sheet.economy?.unemployment ?? unemployment,
      budgetBalance: sheet.economy?.budgetBalance ?? budgetBalance },
  };
}

// Called on a fresh scenario copy only. Authored baselines, existing sheets,
// custom definitions and other scenarios keep the ordinary seeding path.
export function seedOpeningEconomy(freshWorld, sourceWorld, definition, game, scenarioId) {
  const source = sourceWorld;
  if (isModernDayEconomy(source, { game, scenarioId }) && game.gameDate === start
    && !normalizeBaselineDefinition(definition).custom && !source.startingStatBaselines
    && !Object.keys(source.countryStats ?? {}).length && !Object.keys(freshWorld.countryStats ?? {}).length
    && originalMap(source)) {
    const startingStatBaselines = Object.fromEntries(names.map(name => [name, { native: openingFigures[name].native }]));
    const seeded = seedScenarioStatBaselines(freshWorld, { ...source, startingStatBaselines }, definition);
    const countryStats = Object.fromEntries(names.map(key => [key, withIndicators(seeded, key, seeded.countryStats[key])]));
    return seedModernDayGovernment({ ...seeded, countryStats }, start);
  }
  return seedScenarioStatBaselines(freshWorld, source, definition);
}

// A starting record is deliberately only a few readings. Never present it
// as a complete national assessment or replace a campaign's later readings.
export function openingEconomySheet(world, key, context) {
  if (!isModernDayEconomy(world, context) || !Object.hasOwn(openingFigures, key)) return null;
  const sheet = world.countryStats?.[key];
  if (!sheet || Array.isArray(sheet.territorialComponents) || !(sheet.economy?.gdp > 0)) return null;
  const { native, estimated, estimatedPopulation } = openingFigures[key];
  const simulated = Boolean(sheet.continuity?.lastProgressedDate);
  if (!simulated && sheet.economy.gdp !== native.gdp) return null;
  return { sheet, simulated, estimated: Boolean(estimated), estimatedPopulation: Boolean(estimatedPopulation) };
}

// A mixed ranking may include a fresh value for one indicator and a
// starting value for another. Only label the latter as a starting figure.
export const isOpeningReading = (key, metric, value) => {
  const native = openingFigures[key]?.native;
  if (!native || value == null) return false;
  if (metric === "population") return native.totalPopulation === value;
  if (metric === "gdpPerCapita") return Math.round(native.gdp / native.totalPopulation * 100) / 100 === value;
  if (metric === "reputation") return value === neutralReputation;
  return native[metricKey(metric)] === value;
};

// Read-only projection for older saves. Only accepting a new clock day
// can start previously missing markets. Loading and ranking never write.
export function rankingEconomy(world, context) {
  const opening = new Set();
  const estimated = new Set();
  const estimatedPopulation = new Set();
  const simulated = new Set();
  if (!isModernDayEconomy(world, context)) return { world, opening, estimated, estimatedPopulation, simulated };
  const stats = world.countryStats ?? {};
  // Once turns have elapsed, changes of owner are ordinary play. Still
  // require the shipped map, roster and region count for the projection.
  const { round, gameDate } = context.game;
  const allowBorderChanges = Number.isInteger(round) && round > 0
    && /^\d{4}-\d{2}-\d{2}$/.test(gameDate) && Date.parse(gameDate) > Date.parse(start);
  const legacy = !world.startingStatBaselines && originalMap(world, { allowBorderChanges });
  let projected = stats;
  for (const key of names) {
    const previous = stats[key];
    const { native, estimated: approximate } = openingFigures[key];
    const preview = openingEconomySheet(world, key, context);
    if ((preview || legacy) && previous?.population?.total > 0 && previous.economy?.gdp > 0) {
      const completed = withIndicators(world, key, previous);
      if (completed !== previous) {
        if (projected === stats) projected = { ...stats };
        projected[key] = completed;
      }
    }
    if (!preview) {
      if (!legacy || Array.isArray(previous?.territorialComponents) || previous?.continuity?.progressionBlocked
        || previous?.customStats || previous?.territorialScope || previous?.economy?.gdp != null
        || previous?.economy?.gdpPerCapita != null) continue;
      const { totalPopulation, annualPopulationGrowth, nationalStability, ...economy } = native;
      if (projected === stats) projected = { ...stats };
      projected[key] = withIndicators(world, key, withDerivedWholeGdpPerCapita({
        stability: nationalStability, ...previous,
        population: { total: totalPopulation,
          ...(annualPopulationGrowth != null ? { annualGrowthRate: annualPopulationGrowth } : {}),
          ...recorded(previous?.population) },
        economy: { ...economy, ...recorded(previous?.economy) },
      }));
    }
    if (preview?.simulated) simulated.add(key);
    else opening.add(key);
    if (openingFigures[key].estimatedPopulation && (preview || previous?.population?.total == null)) estimatedPopulation.add(key);
    if (approximate) estimated.add(key);
  }
  return { world: projected === stats ? world : { ...world, countryStats: projected }, opening, estimated, estimatedPopulation, simulated };
}

// The economy pane can also show the same read-only projection as the
// ranking for a pre-upgrade save, without triggering a full assessment.
export function previewEconomy(world, key, context) {
  if (!isModernDayEconomy(world, context) || !Object.hasOwn(openingFigures, key)) return null;
  const current = openingEconomySheet(world, key, context);
  if (current && !needsOpeningIndicators(current.sheet)) return current;
  const projected = rankingEconomy(world, context).world;
  const opening = openingEconomySheet(projected, key, context);
  if (opening) return opening;
  const sheet = projected.countryStats?.[key];
  // A changed aggregate, including a day-zero editor correction, remains
  // authoritative. Falling through here used to request an assessment and
  // surface an earlier device-cache copy of the country after reopening.
  if (!sheet?.economy?.gdp || !sheet?.population?.total || sheet.customStats
    || sheet.continuity?.progressionBlocked || sheet.territorialScope || Array.isArray(sheet.territorialComponents)) return null;
  return { sheet, simulated: true };
}
