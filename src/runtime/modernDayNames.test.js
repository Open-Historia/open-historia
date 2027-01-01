/*! Open Historia — continuity of the public accounts. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { applyEventImpactsToWorld, normalizeWorldState } from "./gameState.js";
import { addGameDays } from "./gameDates.js";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { advanceModernDayFinance, modernDayFinanceView, writeModernDayCash } from "./modernDayFinance.js";
import { governmentPeriod, openingName } from "./modernDayNames.js";
import { modernReparationIds } from "./peacePayments.js";
import { reparationsOf } from "./peaceTerms.js";
import { sanctionsOf, tradeMarkets } from "./modernDayTrade.js";
import { deterrentOf, withNuclearPolicy } from "./nuclearPolicy.js";
import { emptyForces, normalizeForces } from "./forces/state.js";
import { withFrontManpower } from "../Game/AI/frontApply.js";
import { bankFor } from "./monetaryPolicy.js";

const read = name => JSON.parse(readFileSync(new URL("../../server/seed/default/" + name + ".json", import.meta.url), "utf8"));
const owner = "France", other = "Portugal", newName = "French Republic";
const game = { ...read("game"), country: owner };
const first = game.gameDate, second = addGameDays(first, 1), third = addGameDays(first, 2);
const source = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(source, source, null, game, "default"));
const reload = value => normalizeWorldState(JSON.parse(JSON.stringify(value)));
const rename = (world, code = owner, name = newName) => applyEventImpactsToWorld({ world, events: [
  { date: second, title: "New name", description: "The country adopts a new name.", impacts: { polityChanges: [{ code, name }] } },
] });
const account = (world, name) => world.nationalTreasury.accounts.find(row => row.owner === name);
const cash = (world, name) => account(world, name).liquidCashMinor;
function campaign() {
  const names = [owner, other, "Spain"];
  const keep = field => Object.fromEntries(names.map(name => [name, origin[field][name]]));
  const result = structuredClone({ builtInMap: origin.builtInMap, countryStats: keep("countryStats"),
    polityOverrides: keep("polityOverrides"),
    nationalTreasury: { ...origin.nationalTreasury, accounts: origin.nationalTreasury.accounts.filter(a => names.includes(a.owner)) },
    modernDayTrade: { capacity: { [owner]: { energy: 10 } }, reconstruction: { [owner]: 20 },
      projects: { [owner]: { key: "industry", due: addGameDays(first, 90), serial: 1, billing: "daily", cost: 90000 } },
      sanctions: [{ from: other, target: owner, sector: "industry", date: first }],
      reportedClosures: { [owner]: ["Spain"], Spain: [owner] } },
    borderWatch: [{ actor: owner, neighbor: other, date: first }],
    reparations: reparationsOf({ reparations: { payer: owner, receiver: other, share: .01, years: 2 } },
      { date: first, warId: "previous" }),
  });
  writeModernDayCash(result, owner, 100000000000000, first);
  return advanceModernDayFinance({ world: result, before: result, fromDate: first, toDate: second, game });
}

test("a rename keeps active divisions, recruits, both war ledgers and the public deterrent", () => {
  const before = withNuclearPolicy({ ...campaign(),
    wars: [{ id: "w", startedDate: first, sideA: [owner], sideB: ["Spain"], status: "active" }],
    forcesWarLog: { w: { sides: [[owner], ["Spain"]], opened: first, lost: [543, 127] } },
    forces: { ...emptyForces(), formations: [{ owner, id: "c1", strength: 70, lng: 1, lat: 1 }],
      callups: [{ owner, want: 4, raised: 1 }] }, serviceRoll: [{ owner, lost: 987 }],
  }, game, "default");
  const after = reload(rename(withFrontManpower(before, { forces: before.forces, losses: [{ owner, men: 60 }] })).world);
  const forces = normalizeForces(after.forces);
  assert.equal(forces.formations[0].owner, newName);
  assert.equal(forces.callups[0].owner, newName);
  assert.equal(forces.callups[0].raised, 1);
  assert.deepEqual(after.serviceRoll, [{ owner: newName, lost: 1047 }]);
  assert.equal(after.countryStats[newName].population.total, before.countryStats[owner].population.total);
  assert.equal(after.wars[0].sideA[0], newName);
  assert.equal(after.forcesWarLog.w.sides[0][0], newName);
  assert.deepEqual(after.forcesWarLog.w.lost, [543, 127]);
  assert.equal(deterrentOf(after, newName).reserve, 5);
  assert.equal(after.borderWatch[0].actor, newName);
});

test("a change of name during a skip cannot skip a payment, reset an account or cancel a sanction", () => {
  const before = campaign(), { world, renamedPolities } = rename(before);
  const player = { ...game, country: newName };
  for (const w of [world, reload(world)]) {
    assert.equal(openingName(w, newName), owner);
    assert.deepEqual(account(w, newName).source, account(before, owner).source);
    assert.equal(cash(w, newName), cash(before, owner));
    assert.equal(account(w, owner), undefined);
    assert.deepEqual(bankFor(w, newName), bankFor(before, owner));
    assert.equal(w.modernDayFinance.byPolity[newName].date, second);
    assert.ok(modernDayFinanceView(w, newName, second));
    assert.deepEqual(modernReparationIds(w), [before.reparations[0].id]);
    assert.equal(sanctionsOf(w)[0].target, newName);
    assert.deepEqual(w.modernDayTrade.reportedClosures, { [newName]: ["Spain"], Spain: [newName] });
    assert.equal(tradeMarkets(w).get(newName).rows.industry.reconstruction, 20);
  }
  const bills = { projectSpending: { accountingUnit: before.nationalTreasury.accountingUnit,
    fromDate: second, toDate: third, projectCosts: [{ owner, ordinaryMinor: 1200 }], debtService: [] },
    dailyProjects: [{ owner, date: third, paidMinor: 1200, loanFundedMinor: 0 }] };
  const expected = advanceModernDayFinance({ world: before, before, game, fromDate: second, toDate: third, ...bills });
  const actual = advanceModernDayFinance({ world, ...governmentPeriod(before, renamedPolities, bills),
    fromDate: second, toDate: third, game: player });
  assert.equal(cash(actual, newName), cash(expected, owner));
  assert.equal(cash(actual, other), cash(expected, other));
  assert.deepEqual(actual.modernDayFinance.peacePayments, expected.modernDayFinance.peacePayments);
  assert.equal(actual.reparations[0].paidDays, 2);
  assert.equal(bills.dailyProjects[0].owner, owner);
  const again = reload(rename(actual, newName, "Republic of France").world);
  const next = advanceDailyEconomy({ world: again, baseWorld: again,
    game: { ...game, country: "Republic of France", gameDate: third }, scenarioId: "default",
    fromDate: third, toDate: addGameDays(third, 1) });
  assert.equal(next.modernDayFinance.byPolity["Republic of France"].date, addGameDays(third, 1));
  assert.equal(next.reparations[0].paidDays, 3);
});

test("older ledgers follow the verified source at load, but an unrelated alias cannot copy the market", () => {
  const previous = campaign(), { world } = rename(previous);
  const old = { ...world, modernDayFinance: previous.modernDayFinance, modernDayTrade: previous.modernDayTrade };
  const recovered = reload(old);
  assert.equal(recovered.modernDayFinance.byPolity[newName].date, second);
  assert.deepEqual(recovered.modernDayTrade.projects, world.modernDayTrade.projects);
  assert.equal(sanctionsOf(recovered)[0].target, newName);
  const unrelated = { ...world, nationalTreasury: previous.nationalTreasury };
  assert.equal(openingName(unrelated, newName), newName);
  assert.equal(tradeMarkets(unrelated).has(newName), false);
  assert.equal(modernDayFinanceView(unrelated, newName), null);
  assert.equal(old.modernDayTrade.sanctions[0].target, owner);
});
