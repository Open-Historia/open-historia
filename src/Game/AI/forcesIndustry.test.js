/*! Open Historia — factory deliveries through the campaign's own force engine. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { worldOf } from "../../runtime/forces/testKit.js";
import { formationRecord, normalizeForces } from "../../runtime/forces/state.js";
import { applyForcesOp } from "../../runtime/forces/ops.js";
import { createForcesRun } from "../../runtime/forces/run.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { WINGS_MOST } from "../../runtime/forces/wings.js";
import { FLEETS_MOST } from "../../runtime/forces/constants.js";
import { localTheatres, restrictInput, runTheatres } from "../../runtime/forces/theatres.js";
import { nextDailyPopulation } from "../../runtime/countryStatsProgression.js";
import { addGameDays } from "../../runtime/gameDates.js";
import { industryInputs } from "../../runtime/industryForecast.js";
import { productionBill } from "../../runtime/industry.js";
import { plantWork, priceOf, equipmentFor } from "../../runtime/factoryLine.js";
import { applyTurn, clockTurn, forecastTurn, forgetForecast, releaseClockRun } from "./forcesTurnCore.js";
import { clockDayResult } from "./continuousForces.js";

// The fixture has enough civilian plants to fill one regional crew.
const dailyWork = 12 * 1000;
const owner = "Russia", date = "2016-01-01", day = n => addGameDays(date, n);
const game = { country: owner, gameDate: date, startDate: date, round: 1 };
const unitTypes = JSON.parse(readFileSync(new URL("../../../server/seed/default/world.json", import.meta.url))).unitTypes;
const sheet = { economy: { gdp: 1e12, publicDebt: 20, budgetBalance: 0 }, population: { total: 1e8 } };
function build(state = {}) {
  const kit = worldOf({ layout: ["AA~~~~~~~~BB", "AA~~~~~~~~BB", "AA~~~~~~~~BB"], era: 3, legend: { A: owner, B: "Spain" }, step: 1 });
  const city = { name: "Port", lng: kit.place(1,1)[0], lat: kit.place(1,1)[1], population: 500000, capital: true };
  kit.stand(owner, 1, 0);
  const world = {
    builtInMap: "modern-day-world-2026-10-v1", unitTypes, countryStats: { [owner]: sheet, Spain: sheet },
    // These are the only two countries in this fixture. Give their mills
    // sufficient domestic capacity to supply the delivery tests.
    modernDayTrade: { version: 1, industry: { [owner]: state }, capacity: { [owner]: { industry: 40 } } },
    wars: [], fortifications: [],
    forces: { ...kit.forces, mustered: [owner, "Spain"], navies: [owner, "Spain"], airs: [owner, "Spain"] },
  };
  const front = { baseOwners: kit.map.owners, map: { key: "port", cities: [city] } };
  const input = more => kit.input({ arms: false, unitTypes, forces: world.forces, navies: true, air: true,
    cities: [city], date, dateOf: day, players: [owner], industry: industryInputs(world, game, [owner], true, true), ...more });
  return { kit, input, args: { world, game: { ...game }, players: [owner], campaignId: "industry", mapKey: "port", atlas: kit.atlas,
    front, navies: true, air: true } };
}
const act = (forces, op, at = date) => {
  const result = applyForcesOp(forces, op, { player: owner, date: at, fieldable: 20, era: 3, unitTypes, separateBatches: true });
  assert.ifError(result.error);
  return result.forces;
};
const daily = async (args, state) => {
  const reply = await clockTurn(args, state);
  const settled = clockDayResult({ ...args, ...reply });
  args.game.gameDate = settled.toDate;
  args.world = settled.world;
  return reply;
};

test("a call-up cannot use another batch's training date and needs both kinds of equipment", () => {
  const { args, input } = build({ pace: 0 });
  const first = act(args.world.forces, { op: "callup", count: 1 });
  const second = act(first, { op: "callup", count: 1 }, day(7));
  assert.deepEqual(second.callups.map(c => c.since), [date, day(7)]);
  const run = createForcesRun(input({ forces: first, musterOf: null }));
  try {
    run.step();
    assert.equal(run.result().forces.callups[0].raised, 0);
    const site = run.factories.get(nameKey(owner));
    assert.equal(site.state.gear, 0);
    site.state.pace = 100;
    run.step();
    const result = run.result();
    assert.equal(result.forces.callups.length, 0);
    assert.equal(result.forces.formations.length, 2);
    assert.equal(site.state.gear, 0);
    assert.equal(site.state.vehicles, 0);
    const kit = equipmentFor("infantry");
    assert.equal(result.production[0].bills[0].cost, priceOf("gear", kit.gear) + priceOf("vehicles", kit.vehicles));
  } finally { run.release(); }
});

test("incomplete hulls and aircraft survive reload and checkpoint, then enter the real fleet and air roster once", () => {
  const { input, args } = build();
  let forces = act(args.world.forces, { op: "build", kind: "frigates", count: 1 });
  forces = act(forces, { op: "buildwing", kind: "multirole-fighter-wing", count: 1 });
  const run = createForcesRun(input({ forces }));
  try {
    run.step();
    const one = normalizeForces(JSON.parse(JSON.stringify(run.result().forces)));
    assert.equal(one.hangars[0].work, 3000);
    assert.equal(one.yards[0].work, 3000);
    assert.equal(one.wings.length + one.fleets.length, 0);
    const checkpoint = run.checkpoint();
    const other = createForcesRun(input({ forces }), checkpoint);
    try {
      for (let i = 1; i < 80; i++) {
        other.step();
        run.step();
      }
      const result = run.result();
      assert.equal(result.forces.wings.length, 1);
      assert.equal(result.forces.fleets.length, 1);
      assert.equal(result.forces.wings[0].unitType, "multirole-fighter-wing");
      assert.equal(result.forces.fleets[0].unitType, "frigates");
      assert.equal(result.forces.hangars.length + result.forces.yards.length, 0);
      assert.deepEqual(result.production, other.result().production);
      const cost = result.production[0].bills[0].cost;
      assert.equal(cost, priceOf("sea",3000) + priceOf("air",3000));
      assert.equal(result.production[0].bills.length, 1);
      assert.equal(result.production[0].bills[0].end, day(80));
      run.step();
      const last = run.result();
      assert.equal(last.forces.wings.length + last.forces.fleets.length, 2);
      assert.equal(last.production[0].bills.at(-1).end, day(80));
    } finally { other.release(); }
  } finally { run.release(); }
});

test("the clock takes its orders and paid stores from the accepted save, including a change on pause", async t => {
  const { args } = build({ builds: [{ kind: "military", work: plantWork("military") - 2 * dailyWork }] });
  const state = {};
  t.after(() => releaseClockRun(state));
  const opening = JSON.stringify(args.world);
  const rehearsal = await clockTurn(args, state);
  assert.equal(JSON.stringify(args.world), opening, "a stopped clock never charges");
  assert.ok(rehearsal.result.production);
  assert.equal((await daily(args, state)).resumed, false);
  const first = args.world.modernDayTrade.industry[owner];
  assert.equal(first.builds[0].work, plantWork("military") - dailyWork);
  first.pace = 0;
  assert.equal((await daily(args, state)).resumed, true);
  assert.equal(args.world.modernDayTrade.industry[owner].builds[0].work, first.builds[0].work);
  assert.equal(productionBill(args.world.modernDayTrade, owner, day(1), day(2)), 0n);
  args.world.modernDayTrade.industry[owner].pace = 100;
  const last = await daily(args, state);
  assert.ok(last.resumed);
  assert.equal(args.world.modernDayTrade.industry[owner].military, 1);
  assert.equal(productionBill(args.world.modernDayTrade, owner, day(2), day(3)), BigInt(priceOf("civil", dailyWork)));
});

test("a skip with a forecast buys exactly as much as a fresh run, each theatre billing its own countries", async t => {
  const { args, input } = build({ spareGear: 900, builds: [{ kind: "civil", work: 0 }] });
  const local = restrictInput(input(), { keys: [nameKey(owner)] });
  assert.deepEqual(local.industry.map(row => row.owner), [owner]);
  const turn = { ...args, toDate: day(10), requestedDays: 10 };
  forgetForecast();
  t.after(forgetForecast);
  await forecastTurn(turn);
  const resumed = await applyTurn({ ...turn, round: 2 });
  forgetForecast();
  const fresh = await applyTurn({ ...turn, round: 2 });
  assert.ok(fresh.result.production);
  assert.deepEqual(resumed.result.production, fresh.result.production);
  const industry = fresh.result.production[0];
  assert.equal(industry.state.gear, 90000);
  assert.equal(industry.state.builds[0].work, 10 * dailyWork);
  assert.equal(args.world.modernDayTrade.industry[owner].builds[0].work, 0);
});

test("replacements can draw idle stores after the morning shift, without buying the same stock twice", () => {
  const opening = { gear: 10000, vehicles: 5000 };
  const { input } = build(opening);
  const run = createForcesRun(input({ recordTracks: true }));
  try {
    // At morning roll call the division is complete. It suffers losses
    // later in the day, after deliveries and before the evening issue.
    const visit = run.tracker.day;
    run.tracker.day = current => {
      visit.call(run.tracker, current);
      current.troops[0].strength = 90;
    };
    run.step();
    const [order] = run.result().production;
    assert.ok(order.state.gear < opening.gear && order.state.vehicles < opening.vehicles);
    assert.ok(run.troops[0].strength > 90);
    assert.equal(order.bills, undefined);
  } finally { run.release(); }
});

test("construction follows the unit type even if a story promises a one-day delivery", () => {
  const { input } = build({ builds: [{ kind: "civil", work: 0 }] });
  const run = createForcesRun(input({}));
  try {
    assert.equal(run.layDown(owner, 1, { kind: "frigates", days: 0 }), 1);
    assert.equal(run.layDownWings(owner, 1, { type: "multirole-fighter-wing", days: 0 }), 1);
    run.step();
    const today = run.result();
    assert.equal(today.forces.hangars[0].days, 240);
    assert.equal(today.forces.yards[0].days, 240);
    assert.equal(today.forces.wings.length + today.forces.fleets.length, 0);
    run.step();
    const tomorrow = run.result();
    assert.equal(today.production[0].state.builds[0].work, dailyWork);
    assert.equal(tomorrow.production[0].state.builds[0].work, 2 * dailyWork);
    assert.equal(today.production[0].bills[0].end, day(1));
    assert.equal(tomorrow.production[0].bills[0].end, day(2));
  } finally { run.release(); }
});

test("a full production queue cannot discard a newly approved contract", () => {
  const { args } = build();
  for (const [field, op, kind] of [["yards","build","frigates"], ["hangars","buildwing","multirole-fighter-wing"]]) {
    const order = { op, kind, count: 1 };
    const first = act(args.world.forces, order);
    const full = { ...first, [field]: Array.from({ length: 599 }, () => first[field][0]) };
    const accepted = act(full, order);
    assert.equal(accepted[field].length, 600);
    const second = applyForcesOp(full, { ...order, count: 2 }, { player: owner, date, unitTypes, era: 3 });
    assert.ok(second.error);
    assert.equal(full[field].length, 599);
  }
});

test("a save using the former army scale adjusts its call-up claim once and preserves the paid equipment on reload", async t => {
  const { args } = build();
  args.world.forces = { ...args.world.forces, perPoint: 6 };
  const state = {};
  t.after(() => releaseClockRun(state));
  await daily(args, state);
  const sum = () => args.world.forces.formations.filter(row => formationRecord(row)?.owner === owner).length +
    args.world.forces.callups.filter(row => row.owner === owner).reduce((total, row) => total + row.want - row.raised, 0);
  const first = args.world.modernDayTrade.industry[owner];
  assert.ok(first.bills[0].cost > 0);
  const count = sum();
  assert.ok(count > 1);
  assert.equal(args.world.forces.perPoint, 24);
  releaseClockRun(state);
  args.world = JSON.parse(JSON.stringify(args.world));
  await daily(args, state);
  assert.equal(sum(), count);
  assert.equal(args.world.modernDayTrade.industry[owner].bills[0].date, day(2));
});

test("losing a port suspends a paid hull until the first day a harbour is held again", () => {
  const { args, input } = build();
  const order = act(args.world.forces, { op: "build", kind: "frigates", count: 1 });
  const forces = { ...order, yards: [{ ...order.yards[0], work: 240000 }] };
  const run = createForcesRun(input({ forces }));
  try {
    const home = run.atlas.regions.map((r, i) => i).filter(i => run.holders.holder(i) === owner);
    assert.ok(home.length > 0);
    for (const i of home) run.holders.setLand(i, "Spain");
    run.step();
    const waiting = run.result();
    assert.equal(waiting.production[0].port, false);
    assert.equal(waiting.forces.yards[0].work, 240000);
    assert.equal(waiting.forces.fleets.length, 0);
    assert.equal(waiting.production[0].deliveries, undefined);
    for (const i of home) run.holders.setLand(i, owner);
    run.step();
    const done = run.result();
    assert.equal(done.forces.fleets.length, 1);
    assert.equal(done.forces.yards.length, 0);
    assert.equal(done.production[0].bills, undefined);
    assert.deepEqual(done.production[0].deliveries, [{ date: day(2), service: "sea", type: "frigates", count: 1 }]);
  } finally { run.release(); }
});

test("in-progress orders started before factories keep their elapsed time only once through a pause and a save", () => {
  const { args, input } = build({ pace: 0 });
  const forces = act(args.world.forces, { op: "buildwing", kind: "multirole-fighter-wing", count: 1 }, "2015-12-01");
  const paused = createForcesRun(input({ forces }));
  let copy;
  try {
    paused.step();
    copy = JSON.parse(JSON.stringify(paused.result().forces));
    assert.equal(copy.hangars[0].work, 31000);
    assert.equal(paused.result().production[0].bills, undefined);
  } finally { paused.release(); }
  const continued = createForcesRun(input({ forces: copy, date: day(1), dateOf: n => day(n + 1) }));
  try {
    continued.step();
    assert.equal(continued.result().forces.hangars[0].work, 31000);
    continued.factories.get(nameKey(owner)).state.pace = 100;
    continued.step();
    assert.equal(continued.result().forces.hangars[0].work, 34000);
    assert.equal(continued.result().production[0].bills[0].cost, priceOf("air", 3000));
  } finally { continued.release(); }
});

test("daily population growth keeps factory shifts and staff in place, an edited census replans", async t => {
  const { args } = build({ builds: [{ kind: "civil", work: 0 }] });
  const state = {};
  t.after(() => releaseClockRun(state));
  const stats = { ...sheet, population: { ...sheet.population, annualGrowthRate: 3 }, continuity: { populationRemainder: .44 } };
  args.world.countryStats[owner] = stats;
  await daily(args, state);
  const total = nextDailyPopulation(stats);
  assert.ok(total > stats.population.total);
  const adjust = total => {
    args.world.countryStats[owner] = { ...stats, population: { ...stats.population, total },
      continuity: { lastProgressedDate: args.game.gameDate } };
  };
  adjust(total);
  assert.equal((await daily(args, state)).resumed, true);
  adjust(total + 1000000);
  assert.equal((await daily(args, state)).resumed, false);
  assert.equal(args.world.modernDayTrade.industry[owner].builds[0].work, 3 * dailyWork);
});

test("a live replacement order costs the same as the two-decimal roster after a save", () => {
  const { input } = build();
  const run = createForcesRun(input());
  try {
    const troop = run.troops[0];
    troop.strength = 98.9966;
    const saved = formationRecord(troop);
    assert.equal(saved.strength, 99);
    const kit = equipmentFor(troop.kind);
    run.step();
    const [order] = run.result().production;
    assert.equal(order.bills[0].cost, priceOf("gear", kit.gear / 100) + priceOf("vehicles", kit.vehicles / 100));
  } finally { run.release(); }
});

test("a full roster cannot accept new orders that would be discarded on deployment", () => {
  const { args, kit } = build();
  const base = kit.place(1,1);
  for (const [field, most, op, kind] of [["fleets", FLEETS_MOST, "build", "frigates"], ["wings", WINGS_MOST, "buildwing", "multirole-fighter-wing"]]) {
    const row = field === "wings" ? { base, kind: "fighter" } : { lng: base[0], lat: base[1], kind: "escort" };
    const forces = { ...args.world.forces, [field]: Array.from({ length: most - 1 }, (_, i) =>
      ({ owner, id: "example" + i, unitType: kind, ...row })) };
    assert.equal(normalizeForces(forces)[field].length, most - 1);
    const order = { op, kind, count: 1 };
    const one = act(forces, order);
    assert.ok(applyForcesOp(one, order, { player: owner, date, unitTypes, era: 3 }).error);
  }
});

test("distant factories compete for the last wing slot, the other paid wing waits without being charged", async () => {
  const { args } = build();
  const kit = worldOf({ layout: ["AA~~~~~~~~BB", "AA~~~~~~~~BB"], era: 3, legend: { A: owner, B: "Spain" }, step: 10, west: -65, north: 8 });
  const bases = [kit.place(1, 0), kit.place(1, 11)], countries = [owner, "Spain"];
  kit.stand(owner, 1, 0);
  kit.stand("Spain", 1, 11);
  const cities = bases.map(([lng, lat], index) => ({ name: countries[index], lng, lat, population: 500000, capital: true }));
  const unitType = "multirole-fighter-wing";
  const wings = Array.from({ length: WINGS_MOST - 1 }, (_, i) =>
    ({ owner: countries[i % 2], id: "kept" + i, base: bases[i % 2], kind: "fighter", unitType }));
  const hangars = countries.map((owner, i) => ({ owner, since: date, days: 240, work: 240000, near: bases[i], unitType }));
  const input = () => kit.input({ arms: false, cities, days: 1, air: true, dateOf: day, date, players: countries,
    unitTypes: unitTypes.filter(row => row.id === unitType),
    forces: { ...kit.forces, wings, hangars, airs: countries, mustered: countries },
    industry: industryInputs(args.world, game, [owner], true, false) });
  let jobs = 0;
  const attempts = await runTheatres({ input: input(), busy: countries, least: 1,
    execute: (job, options) => { if (!job.rest) jobs++; return localTheatres(input)(job, options); } });
  assert.equal(jobs, 2);
  assert.equal(attempts.whole, true);
  const run = createForcesRun(input());
  try {
    run.step();
    const first = run.result();
    assert.equal(first.forces.wings.length, WINGS_MOST);
    assert.equal(first.forces.hangars.length, 1);
    assert.equal(first.forces.hangars[0].work, 240000);
    assert.ok(first.production.every(row => !row.bills));
    run.wings[0].gone = true;
    run.step();
    const delivered = run.result();
    assert.equal(delivered.forces.wings.length, WINGS_MOST);
    assert.equal(delivered.forces.hangars.length, 0);
    assert.equal(delivered.production.flatMap(row => row.deliveries ?? []).length, 2);
    assert.ok(delivered.production.every(row => !row.bills));
  } finally { run.release(); }
});
