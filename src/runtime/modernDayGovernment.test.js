/*! Open Historia — Modern Day government opening tests, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { seedOpeningEconomy, isEstimatedIndicator } from "./modernDayEconomy.js";
import { normalizeWorldState } from "./gameState.js";
import { nationalTreasuryView } from "./nationalTreasuryView.js";
import { buildPublicPoliticalView } from "./politicalKnowledge.js";
import { buildPoliticalLandscapeViews } from "./politicalPresentation.js";
import { assessPoliticalLegislativeCoverage } from "./politicalLegislature.js";
import { publicOpeningRoster } from "./modernDayPolitics.js";
import { partiesCompiled } from "./politicalLandscapeFold.js";

const read = asset => JSON.parse(readFileSync(new URL("../../server/seed/default/" + asset + ".json", import.meta.url), "utf8"));
const game = read("game");
const source = read("world");
const start = world => seedOpeningEconomy(world, world, null, game, "default");
const opened = start(source);
const world = normalizeWorldState(JSON.parse(JSON.stringify(opened)));

test("all starting economies have the full set of rates, with explicit estimates for missing observations", () => {
  const estimates = { gdpGrowth: 0, inflation: 0, unemployment: 0, annualPopulationGrowth: 0 };
  for (const [country, sheet] of Object.entries(world.countryStats)) {
    for (const key of Object.keys(estimates)) {
      const rate = key === "annualPopulationGrowth" ? sheet.population.annualGrowthRate : sheet.economy[key];
      assert.ok(Number.isFinite(rate), country + " " + key);
      if (isEstimatedIndicator(country, key, rate)) estimates[key]++;
    }
  }
  assert.deepEqual(estimates, { gdpGrowth: 13, inflation: 20, unemployment: 23, annualPopulationGrowth: 9 });
});

test("election references fit the chamber and non-party countries display influence without fake polling", () => {
  assert.equal(source.politicalActors, undefined);
  const registry = world.politicalActors.byPolity;
  assert.equal(Object.keys(registry).length, 202);
  let elections = 0;
  for (const country of Object.keys(source.polityOverrides)) {
    const actor = registry[country];
    const view = buildPublicPoliticalView(world, country);
    const views = buildPoliticalLandscapeViews(view);
    assert.ok(views[views.defaultView]?.entries?.length, country);
    assert.ok(partiesCompiled(actor), country);
    if (!actor.openingPolitics.estimated) {
      elections++;
      assert.ok(actor.openingPolitics.election < game.startDate);
      assert.notEqual(assessPoliticalLegislativeCoverage(actor).status, "overallocated", country);
      assert.equal(view.parties.length, actor.parties.length);
      assert.equal(view.government.legislatureSeats, actor.government.legislatureSeats);
    }
  }
  assert.equal(elections, 156);
  const russia = registry.Russia;
  assert.equal(russia.government.legislatureSeats, 450);
  assert.equal(russia.parties.find(row => row.ruling).seats, 238);
  assert.equal(assessPoliticalLegislativeCoverage(russia).recorded, 450);
  assert.equal(registry.Portugal.parties.find(row => row.ruling).seats, 86);
  assert.equal(registry.China.parties[0].support, undefined);
  assert.equal(registry["Saudi Arabia"].parties.length, 0);
  assert.equal(registry.Thailand.politicalSystem.representation, "military_factions");
  assert.ok(registry.Belize.openingPolitics.estimated);
  assert.ok(registry.Belize.parties.every(row => row.seats == null));
});

test("starting cash uses the sign of each budget, is non-settling and stays private", () => {
  assert.equal(source.nationalTreasury, undefined);
  const treasury = world.nationalTreasury;
  assert.equal(treasury.accounts.length, 202);
  assert.equal(treasury.settlement, undefined);
  let positive = 0;
  for (const [owner, { economy }] of Object.entries(world.countryStats)) {
    const view = nationalTreasuryView(world, { ...game, country: owner });
    assert.equal(view.status, "opening", owner);
    assert.equal(view.liquidCashMinor, economy.budgetBalance > 0 ? 10000 : 0, owner);
    if (view.liquidCashMinor > 0) positive++;
    assert.equal(view.monthlyCashFlows, null);
  }
  assert.ok(positive > 0 && positive < 202);
  const local = { ...game, country: "Portugal" };
  assert.equal(nationalTreasuryView(world, local, { target: "Spain" }).status, "unavailable");
  assert.equal(nationalTreasuryView(world, local, { shared: true }).status, "unavailable");
});

test("authored money, explicit zero, pre-existing governments and nonmonetary settings survive", () => {
  const { accounts } = world.nationalTreasury;
  const authored = [
    { ...accounts.find(a => a.liquidCashMinor > 0), liquidCashMinor: 0 },
    { ...accounts.find(a => !a.liquidCashMinor), liquidCashMinor: 1221555 },
  ];
  const existing = { government: { legislatureSeats: 119 }, parties: [{ name: "Existing", seats: 35 }] };
  const mixed = start({ ...source, nationalTreasury: { ...world.nationalTreasury, accounts: authored },
    politicalActors: { byPolity: { Portugal: existing } } });
  assert.equal(mixed.nationalTreasury.accounts.length, 202);
  assert.deepEqual(mixed.nationalTreasury.accounts.slice(0, 2), authored);
  assert.equal(mixed.politicalActors.byPolity.Portugal, existing);
  assert.equal(start({ ...source, projectFundingMode: "nonmonetary" }).nationalTreasury, undefined);
  assert.equal(start(mixed), mixed);
});

test("the legacy roster preview is read-only and respects existing public and private records", () => {
  const opening = publicOpeningRoster(source, "Russia", null, true);
  assert.equal(opening.profile.government.legislatureSeats, 450);
  assert.equal(opening.openingPolitics.year, "2011");
  assert.equal(opening.profile.parties.length, 4);
  assert.equal(source.politicalActors, undefined);
  assert.equal(publicOpeningRoster(source, "Russia", null, false).profile, null);
  const partlyKnown = { ...world, politicalActors: { byPolity: { Russia: { government: {}, privateGoal: "private" } } } };
  const existing = buildPublicPoliticalView(partlyKnown, "Russia");
  assert.deepEqual(publicOpeningRoster(partlyKnown, "Russia", existing, true), { profile: existing, openingPolitics: null });
  assert.equal(existing.privateGoal, undefined);
});
