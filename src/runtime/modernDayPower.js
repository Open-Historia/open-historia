/*! Open Historia — power tiers for the built-in economy. AGPL-3.0-or-later (see LICENSE). */
import { withNuclearPolicy } from "./nuclearPolicy.js";
import { tradeEnabled } from "./modernDayTrade.js";
import { refreshPowerStatus } from "./powerStatus.js";

// The built-in scenario already has the comparative figures the political
// director needs. Use the same scoring function as a generated world. An
// authored ledger, including a partial one, belongs to its own scenario.
export function needsPowerBaseline(world, game, scenarioId) {
  if (!game?.gameDate || game.humanCountries?.length || !tradeEnabled(world, { game, scenarioId })) return false;
  const existing = world.powerStatus?.byPolity ?? world.powerStatus ?? {};
  if (Object.keys(existing).some(key => key !== "schemaVersion")) return false;
  const countries = Object.entries(world.countryStats ?? {}).filter(([key, sheet]) =>
    (world.polityOverrides?.[key]?.status ?? "active") === "active" && !sheet?.customStats &&
    sheet?.economy?.gdp > 0 && sheet?.population?.total > 0);
  return countries.length >= 3;
}

export function withPowerBaseline(world, game, scenarioId) {
  if (!needsPowerBaseline(world, game, scenarioId)) return world;
  const { powerStatus } = refreshPowerStatus(world, { date: game.gameDate, round: game.round, immediate: true });
  return Object.keys(powerStatus.byPolity).length ? { ...world, powerStatus } : world;
}

export function withOpeningLedgers(world, game, scenarioId, tags = {}) {
  const opening = withNuclearPolicy(world, game, scenarioId, tags);
  return withPowerBaseline(opening, game, scenarioId);
}
