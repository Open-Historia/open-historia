/*! Open Historia — the military clock, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { transferCommand, takingCommand } from "../../runtime/commandTransfer.js";
import { addGameDays } from "../../runtime/gameDates.js";
import { answerTurn } from "./forcesTurnWorkerCore.js";
import { rehearseTurn } from "./forcesTurnCore.js";
import { clockDayResult, forecastClockDay, releaseClockForces } from "./continuousForces.js";

const start = "1941-06-22";
const make = () => {
  const wars = [war("Aland", "Borduria", { startedDate: start })];
  const kit = worldOf({ layout: ["AAABBB", "AAABBB"], legend: { A: "Aland", B: "Borduria" }, wars });
  const units = [kit.stand("Aland", 0, 1), kit.stand("Aland", 1, 2)];
  kit.stand("Borduria", 1, 3);
  kit.order({ owner: "Aland", kind: "take", units: units.map(unit => unit.id), regions: [kit.id(1, 3)] });
  const world = { forces: kit.forces, wars, fortifications: [], unitTypes: [], countryStats: {} };
  const game = { country: "Aland", gameDate: start, round: 1 };
  const front = { baseOwners: kit.map.owners, map: { key: "kit", cities: [] } };
  return { kit, args: { game, world, campaignId: "a", players: ["Aland"], mapKey: "kit", front } };
};

const worker = ({ kit, args }) => {
  const state = { atlases: new Map([["kit", kit.atlas]]), aborted: new Set() };
  const request = async (input = args) => {
    let reply;
    await answerTurn({ kind: "clock", id: 2, key: "kit", args: structuredClone(input) },
      { state, post: msg => { reply = structuredClone(msg); } });
    assert.equal(reply.kind, "done", reply.error);
    return reply.value;
  };
  return { request, state, release: () => answerTurn({ kind: "releaseClock" }, { state }) };
};

test("a military day moves the actual formations and the worker continues exactly once", async t => {
  const setup = make();
  const { request, state, release } = worker(setup);
  t.after(release);
  const { args, kit } = setup;
  const before = JSON.stringify(args.world);
  const first = await request();
  const initial = clockDayResult({ ...args, ...first });
  assert.equal(first.resumed, false);
  assert.equal(initial.toDate, addGameDays(start, 1));
  assert.equal(initial.world.forces.clock, 1);
  assert.equal(JSON.stringify(args.world), before);
  const next = { ...args, world: initial.world, game: { ...args.game, gameDate: initial.toDate } };
  next.world.warWeariness = [{ country: "Aland", value: 10 }];
  next.world.warResources = [{ country: "Aland", value: 52 }];
  const second = await request(next);
  assert.equal(second.resumed, true);
  assert.equal(second.result.days, 1);
  assert.equal(second.result.fromDate, initial.toDate);
  assert.equal(second.result.forces.clock, 2);
  assert.ok(second.result.battles.every(battle => battle.days === 1));
  const together = await rehearseTurn({ ...args, days: 2, atlas: kit.atlas });
  assert.deepEqual(second.result.forces.formations, together.result.forces.formations);
  assert.notDeepEqual(first.result.forces.formations, second.result.forces.formations);
  await release();
  assert.equal(state.clock, null);
});

test("changes on pause invalidate the running army before another day is taken", async t => {
  for (const change of [
    next => { next.world.forces.orders = []; },
    next => { next.world.wars = []; },
    next => { next.world.regionOwnershipOverrides = { other: "New" }; },
    next => { next.campaignId = "different"; },
    next => { next.game.gameDate = "1941-07-04"; },
  ]) {
    const setup = make();
    const { request, release } = worker(setup);
    t.after(release);
    const first = clockDayResult({ ...setup.args, ...await request() });
    const next = { ...setup.args, world: first.world, game: { ...setup.args.game, gameDate: first.toDate } };
    change(next);
    assert.equal((await request(next)).resumed, false);
    await release();
  }
});

test("a daily treaty payment does not reset a front, but a change of access does", async t => {
  const setup = make();
  const { request, release } = worker(setup);
  t.after(release);
  const { args } = setup;
  args.world.agreements = [{ id: "supply", status: "active", carryDays: 2 }];
  const first = clockDayResult({ ...args, ...await request() });
  const next = { ...args, world: first.world, game: { ...args.game, gameDate: first.toDate } };
  next.world.agreements = [{ id: "supply", status: "active", carryDays: 3 }];
  const second = await request(next);
  assert.equal(second.resumed, true);
  const after = clockDayResult({ ...next, ...second });
  after.world.agreements = [];
  assert.equal((await request({ ...args, world: after.world, game: { ...args.game, gameDate: after.toDate } })).resumed, false);
});

test("capture applies battlefield control while retaining title, reports and a pure input", async t => {
  const setup = make();
  const { request, release } = worker(setup);
  t.after(release);
  const { result } = await request();
  const regionId = setup.kit.id(1, 3);
  const { world, game } = setup.args;
  world.regionOwnershipOverrides = { [regionId]: "Borduria" };
  world.countryStats.Aland = { population: { total: 10000 } };
  result.manpower = [{ name: "Aland", drawn: 100, returned: 30 }];
  result.losses = [{ owner: "Aland", men: 12 }];
  result.flips = [{ day: 0, date: start, regionId, name: "East", from: "Borduria", to: "Aland", kind: "control" }];
  const old = JSON.stringify(world);
  const day = clockDayResult({ world, game, result });
  assert.equal(day.world.regionOwnershipOverrides[regionId], "Aland");
  assert.equal(day.world.regionSovereigntyOverrides[regionId], "Borduria");
  assert.equal(day.world.countryStats.Aland.population.total, 10000);
  assert.deepEqual(day.world.serviceRoll, [{ owner: "Aland", lost: 12 }]);
  assert.ok(day.events.some(event => event.source === "front" && event.impacts.regionControlOps?.length));
  assert.equal(JSON.stringify(world), old);
  assert.throws(() => clockDayResult({ world: day.world, game, result }), /one day/);
});

test("a day under blockade affects the economy only for the blockaded side", async t => {
  const setup = make();
  const { request, release } = worker(setup);
  t.after(release);
  const { result } = await request();
  const { world, game } = setup.args;
  const gdp = 1000000000;
  world.countryStats.Aland = { economy: { gdp } };
  world.countryStats.Borduria = { economy: { gdp } };
  result.seas = { battles: [], blockades: [{ country: "Borduria", pressure: 1 }] };
  const day = clockDayResult({ world, game, result });
  assert.equal(day.world.countryStats.Aland.economy.gdp, gdp);
  assert.ok(day.world.countryStats.Borduria.economy.gdp < gdp);
  assert.equal(world.countryStats.Borduria.economy.gdp, gdp);
});

test("offline, disabled and cancelled runs never touch the map or modify the world", async () => {
  const { args } = make();
  const loadRegions = () => assert.fail("unexpected map request");
  const skipped = await forecastClockDay({ ...args, loadRegions });
  assert.equal(skipped.enabled, false);
  assert.equal(skipped.world, args.world);
  await assert.rejects(forecastClockDay({ ...args, loadRegions, signal: AbortSignal.abort() }), { name: "AbortError" });
  await assert.rejects(forecastClockDay({ ...args, loadRegions, game: { ...args.game, humanCountries: ["Aland", "Borduria"] } }), /solo/);
  releaseClockForces();
});

test("the clock releases its live run every thirty days, even without a manual stop", async t => {
  const setup = make();
  const { request, release, state } = worker(setup);
  t.after(release);
  const { args } = setup;
  args.world.wars = [];
  args.world.forces.orders = [];
  const original = args.world.forces.clock;
  for (let day = 0; day < 31; day++) {
    const forecast = await request();
    assert.equal(forecast.resumed, day > 0 && day < 30, "day " + day);
    const applied = clockDayResult({ ...args, ...forecast });
    assert.equal(applied.world.forces.clock, original + day + 1);
    args.world = applied.world;
    args.game.gameDate = applied.toDate;
    if (day === 29) assert.equal(state.clock, null);
  }
});

test("the clock replaces a player's plan on handover, then drops only land command on a manual order", async t => {
  const setup = make();
  const { request, release } = worker(setup);
  const { args, kit } = setup;
  t.after(release);
  const won = transferCommand(args, { war: true });
  const initial = await request({ ...args, ...won });
  const moved = clockDayResult({ ...args, ...won, ...initial });
  const ours = moved.world.forces.orders.filter(row => row.owner === "Aland");
  assert.ok(ours.some(row => row.by === "staff" && row.state !== "stopped"));
  assert.ok(ours.every(row => row.by !== "player" || row.state === "stopped"));
  const unit = moved.world.forces.formations.find(row => row.owner === "Aland");
  kit.forces = moved.world.forces;
  const manual = kit.order({ owner: unit.owner, units: [unit.id], kind: "hold", by: "player" });
  const take = takingCommand(won.game, ["land"]);
  const second = await request({ ...args, world: { ...moved.world, forces: kit.forces }, game: { ...take.game, gameDate: moved.toDate } });
  assert.equal(second.resumed, false);
  assert.equal(second.result.forces.formations.find(row => row.id === unit.id).order, manual.id);
});
