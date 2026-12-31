/*! Open Historia — a signed peace and the following fiscal day. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeWorldState } from "./gameState.js";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { modernDayFinanceView } from "./modernDayFinance.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { tradeMarkets } from "./modernDayTrade.js";
import { resumePeaceEconomy } from "./peaceEconomy.js";
import { makePeace } from "../Game/AI/warAndPeace.js";
import { diplomacyPatch } from "../Game/AI/diplomacyReports.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), country: "Portugal", round: 4 };
const seed = read("world"), scenarioId = "default";
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, scenarioId));
const catalog = Object.entries(seed.regionOwnershipOverrides).map(([id, bakedOwner]) => ({ id, name: id, bakedOwner }));
const [a, b] = catalog.filter(r => r.bakedOwner === "Spain").map(r => r.id);
const war = { id: "settlement", sideA: ["Portugal", "France"], sideB: ["Spain"], status: "active", startedDate: game.gameDate };
const armed = { ...origin, wars: [war],
  regionOwnershipOverrides: { ...origin.regionOwnershipOverrides, [a]: "Portugal", [b]: "France" },
  regionSovereigntyOverrides: { [a]: "Spain", [b]: "Spain" },
};
const before = advanceDailyEconomy({ world: armed, baseWorld: armed, scenarioId, game,
  fromDate: game.gameDate, toDate: "2016-01-02", round: game.round });
const now = { ...game, gameDate: "2016-01-02" };
const sign = (terms, source = before) => makePeace(source, {
  warId: war.id, date: now.gameDate, round: game.round, from: "Spain", to: "Portugal", players: ["Portugal"],
  terms, regions: catalog,
});
const signed = sign({ territory: "as held" });
const review = (w, options = {}) => resumePeaceEconomy(w, { catalog, game: now, scenarioId, ...options });
const parties = ["Portugal", "France", "Spain"];

test("a coalition settlement keeps all three aggregate economies, even after reloading an old peace", () => {
  const panel = diplomacyPatch({ game: now, world: before, events: [] }, signed, scenarioId, s => s, s => s, catalog);
  const old = normalizeWorldState(JSON.parse(JSON.stringify(signed)));
  for (const result of [panel.world, review(old)]) {
    assert.equal(tradeMarkets(result).size, 202);
    for (const country of parties) {
      const current = result.countryStats[country], prior = before.countryStats[country];
      assert.equal(signed.countryStats[country].continuity.progressionBlocked, true);
      assert.equal(current.continuity.progressionBlocked, false);
      assert.equal(current.population.total, prior.population.total);
      assert.equal(current.economy.gdp, prior.economy.gdp);
      assert.equal(current.economy.publicDebt, prior.economy.publicDebt);
      assert.equal(current.continuity.gdpRemainder, prior.continuity.gdpRemainder);
      assert.equal(current.territorialComponents, undefined);
      assert.ok(modernDayFinanceView(result, country, now.gameDate));
    }
    assert.deepEqual(result.nationalTreasury, before.nationalTreasury);
    assert.deepEqual(result.projects, before.projects);
    assert.equal(review(result), result);
    const next = advanceDailyEconomy({ world: result, baseWorld: result, scenarioId, game: now,
      fromDate: now.gameDate, toDate: "2016-01-03", round: now.round });
    for (const name of parties) assert.equal(next.modernDayFinance.byPolity[name].date, "2016-01-03");
  }
});

test("incomplete evidence, assessed land, custom and shared games keep their territorial hold", () => {
  const change = patch => ({ ...signed, countryStats: { ...signed.countryStats, Spain: { ...signed.countryStats.Spain, ...patch } } });
  for (const w of [
    change({ territorialComponents: [] }), change({ customStats: { value: 2 } }),
    change({ continuity: { ...signed.countryStats.Spain.continuity, territorialMembership: [] } }),
    change({ continuity: { ...signed.countryStats.Spain.continuity, lastProgressedDate: game.gameDate } }),
    { ...signed, startingStatBaselines: {} }, { ...signed, wars: [war] }, { ...signed, peaceTreaties: [] },
    { ...signed, polityOverrides: { ...signed.polityOverrides, Spain: { status: "dissolved" } } },
    { ...signed, regionOwnershipOverrides: { ...signed.regionOwnershipOverrides, [b]: "Italy" } },
    { ...signed, regionSovereigntyOverrides: { [a]: "Spain", [b]: "Spain" } },
  ]) assert.equal(review(w), w);
  for (const options of [{ game: { ...now, humanCountries: ["Spain", "Portugal"] } }, { scenarioId: "copy" },
    { catalog: catalog.slice(1) }, { catalog: catalog.map(r => r.id === b ? { ...r, bakedOwner: "Italy" } : r) },
    { before: signed }]) assert.equal(review(signed, options), signed);
});

test("two settlements sharing an ally can close in either order on the same turn", () => {
  const other = { ...war, id: "another", sideA: ["France"], sideB: ["Italy"] };
  const id = catalog.find(r => r.bakedOwner === "Italy").id;
  const opening = { ...before, wars: [...before.wars, other],
    regionOwnershipOverrides: { ...before.regionOwnershipOverrides, [id]: "France" },
    regionSovereigntyOverrides: { ...before.regionSovereigntyOverrides, [id]: "Italy" } };
  const first = w => sign({ territory: "as held" }, w);
  const second = w => makePeace(w, { warId: other.id, from: "Italy", to: "France", date: now.gameDate,
    round: now.round, players: ["Portugal"], terms: { territory: "as held" }, regions: catalog });
  for (const w of [first(second(opening)), second(first(opening))]) {
    assert.equal(w.peaceTreaties.length, 2);
    assert.equal(w.regionOwnershipOverrides[id], "France");
    const reload = normalizeWorldState(JSON.parse(JSON.stringify(w)));
    for (const result of [review(w, { before: opening }), review(reload)]) {
      assert.equal(tradeMarkets(result).size, 202);
      for (const country of [...parties, "Italy"]) {
        assert.equal(result.countryStats[country].continuity.progressionBlocked, false, country);
      }
      assert.equal(review(result), result);
    }
    const missing = { ...w, peaceTreaties: w.peaceTreaties.slice(1) };
    assert.equal(review(missing, { before: opening }), missing);
    const stale = { ...w, countryStats: { ...w.countryStats, Italy: { ...w.countryStats.Italy,
      continuity: { ...w.countryStats.Italy.continuity, lastProgressedDate: game.gameDate } } } };
    assert.equal(review(stale), stale);
  }
});

test("a named transfer can share a budget with another agreement without releasing an unrelated hold", () => {
  const other = { ...war, id: "another", sideA: ["France"], sideB: ["Italy"] };
  const id = catalog.find(r => r.bakedOwner === "Italy").id;
  const opening = { ...before, wars: [...before.wars, other] };
  const both = makePeace(sign({ territory: "as held" }, opening), {
    warId: other.id, from: "Italy", to: "France", date: now.gameDate, round: now.round,
    players: ["Portugal"], terms: { territory: "restored", cessions: [{ region: id, to: "France" }] }, regions: catalog,
  });
  assert.equal(both.peaceTreaties.length, 2);
  assert.equal(both.regionOwnershipOverrides[id], "France");
  assert.equal(review(both), both, "the named transfer needs a before-image");
  const extra = catalog.find(r => r.bakedOwner === "Germany").id;
  const unproved = { ...both, regionOwnershipOverrides: { ...both.regionOwnershipOverrides, [extra]: "Poland" },
    countryStats: { ...both.countryStats } };
  for (const country of ["Germany", "Poland"]) {
    const sheet = both.countryStats[country];
    unproved.countryStats[country] = { ...sheet, continuity: { ...sheet.continuity, progressionBlocked: true } };
  }
  const ready = review(unproved, { before: opening });
  for (const country of [...parties, "Italy"]) assert.equal(ready.countryStats[country].continuity.progressionBlocked, false, country);
  for (const country of ["Germany", "Poland"]) assert.equal(ready.countryStats[country], unproved.countryStats[country]);
  const connected = { ...unproved, regionOwnershipOverrides: { ...unproved.regionOwnershipOverrides, [extra]: "France" } };
  assert.equal(review(connected, { before: opening }), connected);
});
