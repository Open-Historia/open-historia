/*! Open Historia — defence policy and the native military engine. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { defenceBudget } from "../../runtime/defenceBudget.js";
import { previewSanctions, RESERVE_DAY, tradeMarkets } from "../../runtime/modernDayTrade.js";
import { settleReserves } from "../../runtime/strategicReserves.js";
import { forcesInput } from "./forcesTurn.js";
import { clockTurn, rehearseTurn, releaseClockRun, settingFrom } from "./forcesTurnCore.js";
import { clockDayResult } from "./continuousForces.js";

const start = "2016-01-01";
const build = defence => {
  const wars = [war("Portugal", "Spain", { startedDate: start })];
  const kit = worldOf({ layout: ["AAABBB", "AAABBB"], legend: { A: "Portugal", B: "Spain" }, step: .2, wars });
  const units = [0, 1].map(row => kit.stand("Portugal", row, 2, { east: .3, mode: "attack" }));
  kit.stand("Spain", 1, 3, { east: -.3, mode: "defend" });
  kit.order({ owner: "Portugal", kind: "take", units: units.map(u => u.id), regions: [kit.id(1, 3)] });
  const world = {
    builtInMap: "modern-day-world-2026-10-v1", forces: kit.forces, wars, fortifications: [], unitTypes: [],
    countryStats: {}, modernDayFinance: { policy: { Portugal: { defence } } },
  };
  const game = { country: "Portugal", startDate: start, gameDate: start, round: 1 };
  const front = { baseOwners: kit.map.owners, map: { key: "kit", cities: [] } };
  return { world, game, players: ["Portugal"], front, atlas: kit.atlas, days: 2, campaignId: "a" };
};
const ratings = (args, owner = "Portugal") => {
  const input = forcesInput({ ...settingFrom(args), world: args.world, fromDate: start });
  return [input.qualityOf(owner), input.seaWorthOf(owner), input.airOf(owner)];
};

test("the three arms receive their own appropriation once, only in single-player Modern Day", () => {
  const args = build(200);
  const neutral = [1, 1, 1];
  assert.deepEqual(ratings(args), [1.2, 1.2, 1.2]);
  assert.deepEqual(ratings(args, "Spain"), neutral);
  assert.deepEqual(ratings(build(50)), [.75, .75, .75]);
  assert.deepEqual(ratings({ ...args, players: ["Portugal", "Spain"] }), neutral);
  assert.deepEqual(ratings({ ...args, game: { ...args.game, scenarioId: "mod" } }), neutral);
  assert.deepEqual(ratings({ ...args, game: { ...args.game, startDate: "1936-01-01" } }), neutral);
  assert.deepEqual(ratings({ ...args, world: { ...args.world, builtInMap: "other" } }), neutral);
  assert.deepEqual(ratings(build(201)), neutral);
});

test("in a native two-day battle, maintenance cuts change losses without granting extra formations", async () => {
  const fight = async rate => (await rehearseTurn(build(rate))).result;
  const cut = await fight(50), funded = await fight(200);
  assert.ok(cut.battles.length && funded.battles.length);
  const strength = (r, id) => r.forces.formations.find(unit => unit.id === id).strength;
  assert.ok(strength(cut, "f1") < strength(funded, "f1"));
  assert.ok(strength(cut, "f3") > strength(funded, "f3"));
  assert.equal(cut.forces.formations.length, funded.forces.formations.length);
});

test("the clock keeps its run through daily accounting and replans after a defence change", async t => {
  const args = build(150), state = {};
  t.after(() => releaseClockRun(state));
  const day = async () => {
    const reply = await clockTurn(args, state);
    const settled = clockDayResult({ ...args, ...reply });
    args.game.gameDate = settled.toDate;
    args.world = settled.world;
    return reply.resumed;
  };
  assert.equal(await day(), false);
  args.world.modernDayFinance.byPolity = { Portugal: { flowMinor: -100 } };
  assert.equal(await day(), true);
  args.world.modernDayFinance.policy.Portugal.defence = 80;
  assert.equal(await day(), false);
});

const fuelShortage = (funding = 100) => {
  const args = build(funding);
  args.world.countryStats = {
    Portugal: { economy: { gdp: 1e11 }, indices: { energyAutonomy: 0, economicIndependence: 0 } },
    "United States": { economy: { gdp: 2e13 } },
  };
  args.world.modernDayTrade = { sanctions: [{ from: "United States", target: "Portugal", sector: "energy", date: start }] };
  return args;
};

test("the sanctions review, spending preview and all three services agree on supply after reserves", () => {
  const args = fuelShortage(200);
  const uncovered = ratings(args);
  const view = defenceBudget(args.world, "Portugal", 200);
  const lift = previewSanctions(args.world, "United States", "Portugal", "none", start);
  assert.deepEqual(uncovered, [view.services.land, view.services.navy, view.services.air]);
  assert.deepEqual(view.loss, lift.before.readinessLoss);
  assert.ok(uncovered[2] < uncovered[0] && uncovered[0] < 1.2);
  assert.deepEqual(ratings({ ...args, world: lift.world }), [1.2, 1.2, 1.2]);
  assert.deepEqual(ratings({ ...args, players: ["Portugal", "Spain"] }), [1, 1, 1]);
  args.world.modernDayTrade.reserves = { Portugal: { date: start, units: { energy: RESERVE_DAY } } };
  assert.deepEqual(ratings(args), [1.2, 1.2, 1.2]);
  assert.equal(defenceBudget(args.world, "Portugal", 200).total, view.total, "the payroll is still due");
  args.world.modernDayTrade.reserves.Portugal.hold = true;
  assert.deepEqual(ratings(args), uncovered);
  args.world.countryStats.Portugal.indices.economicIndependence = 100;
  assert.deepEqual(ratings(args), [1.2, 1.2, 1.2]);
});

test("a march continues through exhaustion and replenishment of a strategic reserve", async t => {
  const args = fuelShortage(), state = {};
  t.after(() => releaseClockRun(state));
  const draw = tradeMarkets(args.world).get("Portugal").rows.energy.need;
  args.world.modernDayTrade.reserves = { Portugal: { date: start, units: { energy: draw * 2 } } };
  const day = async () => {
    const reply = await clockTurn(args, state);
    const settled = clockDayResult({ ...args, ...reply });
    args.world = settleReserves(settled.world, args.world, args.game.gameDate, settled.toDate, args.game, k => k, k => k).world;
    args.game.gameDate = settled.toDate;
    return reply.resumed;
  };
  assert.equal(await day(), false);
  assert.equal(args.world.modernDayTrade.reserves.Portugal.units.energy, draw);
  assert.equal(await day(), true);
  assert.ok(ratings(args)[0] < 1);
  assert.equal(await day(), true);
  args.world.modernDayTrade.reserves.Portugal.units.energy = draw * 2;
  assert.equal(await day(), true);
  assert.equal(ratings(args)[0], 1);
});

test("a blockade alone keeps its own military penalty without a second trade penalty", () => {
  const args = fuelShortage();
  args.world.modernDayTrade = {};
  args.world.blockades = [{ country: "Portugal", pressure: .85 }];
  assert.ok(tradeMarkets(args.world).get("Portugal").shortage > 0);
  assert.deepEqual(ratings(args), [1, 1, 1]);
});
