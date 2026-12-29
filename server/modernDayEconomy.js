/*! Open Historia — Modern Day's starting economy, AGPL-3.0-or-later (see LICENSE). */
import { openingFigures } from "./modernDayEconomyData.js";
import { withDerivedWholeGdpPerCapita } from "./nationalStatNumbers.js";
import { normalizeBaselineDefinition, seedScenarioStatBaselines } from "./scenarioStatBaselines.js";

const start = "2016-01-01";
const names = Object.keys(openingFigures);
const regionCount = names.reduce((total, key) => total + openingFigures[key].regions, 0);
const standard = (world, { game, scenarioId, custom }) => !custom && scenarioId === "default"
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
    const { native, regions } = openingFigures[name];
    return polity?.name === name && polity.status === "active"
      && (polity.population ?? null) === (name === "Nagorno-Karabakh" ? null : native.totalPopulation)
      && (allowBorderChanges || (counts.get(name) ?? 0) === regions);
  });
};

// Called on a fresh scenario copy only. Authored baselines, existing sheets,
// custom definitions and other scenarios keep the ordinary seeding path.
export function seedOpeningEconomy(freshWorld, sourceWorld, definition, game, scenarioId) {
  let source = sourceWorld;
  if (standard(source, { game, scenarioId }) && game.gameDate === start
    && !normalizeBaselineDefinition(definition).custom && !source.startingStatBaselines
    && !Object.keys(source.countryStats ?? {}).length && !Object.keys(freshWorld.countryStats ?? {}).length
    && originalMap(source)) {
    const startingStatBaselines = Object.fromEntries(names.map(name => [name, { native: openingFigures[name].native }]));
    source = { ...source, startingStatBaselines };
  }
  return seedScenarioStatBaselines(freshWorld, source, definition);
}

// A starting record is deliberately only a few readings. Never present it
// as a complete national assessment or replace a campaign's later readings.
export function openingEconomySheet(world, key, context) {
  if (!standard(world, context) || !Object.hasOwn(openingFigures, key)) return null;
  const sheet = world.countryStats?.[key];
  if (!sheet || sheet.territorialComponents?.length || sheet.economy?.gdp !== openingFigures[key].native.gdp) return null;
  return { sheet, estimated: Boolean(openingFigures[key].estimated) };
}

// A mixed ranking may include a fresh value for one indicator and a
// starting value for another. Only label the latter as a starting figure.
export const isOpeningReading = (key, metric, value) => {
  const native = openingFigures[key]?.native;
  if (!native || value == null) return false;
  if (metric === "population") return native.totalPopulation === value;
  if (metric === "gdpPerCapita") return Math.round(native.gdp / native.totalPopulation * 100) / 100 === value;
  return native[metric] === value;
};

// Earlier saves have no starter records. The projection belongs only to the
// ranking: no save migration, writes, background assessments or military input.
export function rankingEconomy(world, context) {
  const opening = new Set();
  const estimated = new Set();
  if (!standard(world, context)) return { world, opening, estimated };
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
    if (!openingEconomySheet(world, key, context)) {
      if (!legacy || previous?.territorialComponents?.length || previous?.economy?.gdp != null
        || previous?.economy?.gdpPerCapita != null) continue;
      const { totalPopulation, ...economy } = native;
      if (projected === stats) projected = { ...stats };
      projected[key] = withDerivedWholeGdpPerCapita({
        ...previous,
        population: { total: totalPopulation, ...previous?.population },
        economy: { ...economy, ...previous?.economy },
      });
    }
    opening.add(key);
    if (approximate) estimated.add(key);
  }
  return { world: projected === stats ? world : { ...world, countryStats: projected }, opening, estimated };
}
