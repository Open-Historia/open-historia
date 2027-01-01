/*! Open Historia — Modern Day opening tiers. AGPL-3.0-or-later (see LICENSE). */
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { withPowerBaseline } from "./modernDayPower.js";
import { powerDecisionProfileForPolity, powerTierForPolity, refreshPowerStatusForTurn } from "./powerStatus.js";

const read = asset => JSON.parse(readFileSync(new URL("../../server/seed/default/" + asset + ".json", import.meta.url), "utf8"));
const game = read("game");
const source = read("world");
const seeded = normalizeWorldState(seedOpeningEconomy(source, source, null, game, "default"));

test("the 2016 opening gives every economy a native tier, also used in diplomatic decisions", () => {
  const opening = withPowerBaseline(seeded, game, "default");
  assert.notEqual(opening, seeded);
  assert.equal(opening.countryStats, seeded.countryStats);
  assert.equal(opening.politicalActors, seeded.politicalActors);
  assert.equal(opening.nationalTreasury, seeded.nationalTreasury);
  const saved = normalizeWorldState(JSON.parse(JSON.stringify(opening)));
  const records = saved.powerStatus.byPolity;
  assert.equal(Object.keys(records).length, Object.keys(seeded.countryStats).length);
  for (const country of Object.keys(seeded.countryStats)) {
    assert.ok(Number.isFinite(records[country].score), country);
    assert.equal(powerDecisionProfileForPolity(saved, country).tier, records[country].tier);
  }
  assert.equal(powerTierForPolity(saved, "United States"), "major-power");
  assert.equal(powerTierForPolity(saved, "Malta"), "minor-power");
  assert.equal(withPowerBaseline(saved, game, "default"), saved);
});

test("reopening, a change in rank and two actual rounds are distinct", () => {
  const opening = withPowerBaseline(seeded, game, "default");
  const us = opening.countryStats["United States"];
  const reduced = { ...opening, countryStats: { ...opening.countryStats, "United States": {
    ...us, economy: { ...us.economy, gdp: 100 }, population: { ...us.population, total: 100 },
  } } };
  const once = refreshPowerStatusForTurn(reduced, { date: "2016-01-31", round: 2 });
  const again = refreshPowerStatusForTurn(once, { date: "2016-01-31", round: 2 });
  assert.equal(powerTierForPolity(once, "United States"), "major-power");
  assert.equal(again.powerStatus.byPolity["United States"].candidateRounds, 1);
  const twice = refreshPowerStatusForTurn(again, { date: "2016-03-01", round: 3 });
  assert.equal(powerTierForPolity(twice, "United States"), "minor-power");
  const imported = withPowerBaseline({ ...reduced, powerStatus: {} }, game, "default");
  assert.equal(powerTierForPolity(imported, "United States"), "minor-power");
});

test("unrelated worlds, shared play, custom sheets and partial authored records stay intact", () => {
  for (const world of [
    source, { ...seeded, startingStatBaselines: {} }, { ...seeded, projectFundingMode: "nonmonetary" },
    { ...seeded, powerStatus: { byPolity: { Malta: { tier: "regional-power", basis: "authored" } } } },
    { ...seeded, powerStatus: { Malta: "regional-power" } },
  ]) assert.equal(withPowerBaseline(world, game, "default"), world);
  assert.equal(withPowerBaseline(seeded, game, "other"), seeded);
  assert.equal(withPowerBaseline(seeded, { ...game, humanCountries: ["Malta", "Italy"] }, "default"), seeded);
});
