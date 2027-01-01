/*! Open Historia — construction lines and daily input costs. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { constructionLines, constructionPool, SITE_LIMIT } from "./construction.js";
import { factoryAreas, availableSlots } from "./factoryAtlas.js";
import { capacityOf, factoryDay, materials, plantState, plantWork, priceOf } from "./factoryLine.js";
import { factoryRegions } from "./factoryRegions.js";
import { productionOrder, industryDecision, constructionAt, queuePlacement } from "./industryOrders.js";
import { industryDesk, estimateProduction, forecastLimit, forecastProduction } from "./industryForecast.js";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";

const plant = (region, kind = "civil", work = 0) => ({ kind, region: factoryAreas("Russia")[region.charCodeAt(0) - 97].id, work });
const day = site => factoryDay(site, { gear: 0, vehicles: 0 });
const setup = (builds, business = 60) => ({
  base: { civil: 24, military: 9, docks: 6, scale: 39 },
  state: { ...plantState({}), builds }, port: true, speed: 1000, business,
  supplies: Object.fromEntries(materials.map(k => [k, { stored: 0, need: 0, surplus: 0 }])),
});

test("construction follows the corporate tax index and current available civil plant", () => {
  assert.deepEqual(constructionPool(24, 60), { business: 60, available: 24, withheld: 0 });
  assert.equal(constructionPool(24, 100).available, 20);
  assert.equal(constructionPool(24, 150).available, 14);
  assert.equal(constructionPool(1, 150).available, 1);
  assert.equal(constructionPool(.4, 150).available, .4);
  const site = setup([plant("a"), plant("b"), plant("c")]);
  assert.deepEqual(day(site).building.lines.map(l => l.assigned), [12, 12, 0]);
  site.business = 150;
  assert.deepEqual(day(site).building.lines.map(l => l.assigned), [12, 2, 0]);
  site.access = { civil: -18 };
  assert.deepEqual(day(site).building.lines.map(l => l.assigned), [4, 0, 0]);
  site.access = { civil: -24 };
  const lost = day(site);
  assert.equal(lost.cost, 0);
  assert.equal(lost.building.lines[0].reason, "waiting");
});

test("seven identical buildings share 12 factories in sequence; other types get separate lines even in the same region", () => {
  const jobs = Array.from({ length: 7 }, () => plant("a"));
  const site = setup([...jobs, plant("a", "military"), plant("a", "docks")]);
  const first = day(site);
  assert.equal(first.building.lines.length, 3);
  assert.deepEqual(first.building.lines[0].positions, [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(site.state.builds.map(row => row.work), [12000, 0, 0, 0, 0, 0, 0, 12000, 0]);
  assert.equal(first.cost, priceOf("civil", 24000));
  const finished = [];
  for (let d = 2; d <= 105; d++) {
    const bill = day(site);
    if (bill.completed.includes("civil")) finished.push(d);
  }
  assert.deepEqual(finished, [15, 30, 45, 60, 75, 90, 105]);
  assert.equal(site.state.civil, 7);
  assert.equal(site.state.military, 1);
  assert.equal(site.state.docks, 1);
});

test("a material bottleneck charges only earned work and cannot start another plant before the first opens", () => {
  const site = setup([plant("a", "civil", plantWork("civil") - 7000), plant("a")]);
  site.supplies.industry.need = 90000;
  const receipt = day(site);
  assert.deepEqual(receipt.limited, ["industry"]);
  assert.equal(receipt.building.lines[0].done, 4333);
  assert.equal(receipt.cost, priceOf("civil", 4333));
  assert.equal(site.state.builds[1].work, 0);
  site.supplies.industry.need = 0;
  assert.equal(day(site).completed.length, 1);
  assert.equal(site.state.builds[0].work, 9333);
});

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const owner = "Russia", game = { ...read("game"), country: owner };
const seed = read("world");
const access = { enabled: true, port: true, air: true };
const t = s => s;
const order = (world, row) => productionOrder(world, owner, game.gameDate, row, access);
const roundtrip = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
const ledger = world => world.modernDayTrade.industry[owner];
const start = () => roundtrip(seedOpeningEconomy(seed, seed, null, game, "default"));

test("the real map permits an arbitrarily long queue subject to slots, with group controls and a stable save", () => {
  let world = start();
  const original = world;
  const plans = [...factoryRegions(world).areas.values()].filter(a => a.title === owner && a.secure && availableSlots(a) > 1).slice(0, 35);
  let count = 0;
  for (const area of plans) {
    const { order: build } = constructionAt(area, "civil", { control: true, fill: true });
    world = order(world, build).world;
    count += build.count;
    assert.equal(order(world, { ...build, count: 1 }), null);
  }
  assert.ok(count > 40);
  world = roundtrip(world);
  assert.equal(ledger(world).builds.length, count);
  for (const area of plans) assert.equal(availableSlots(factoryRegions(world).areas.get(area.id)), 0);
  const first = { group: "civil", at: 0, line: true };
  const pause = { ...first, op: "pause" };
  const review = order(world, pause).review;
  const paused = order(world, pause).world;
  const n = availableSlots(plans[0]);
  assert.ok(ledger(paused).builds.slice(0, n).every(r => r.paused));
  assert.ok(ledger(paused).builds.slice(n).every(r => !r.paused));
  const moved = order(paused, { ...first, op: "down" }).world;
  assert.equal(ledger(moved).builds[0].region, plans[1].id);
  assert.equal(industryDecision(moved, owner, game.gameDate, { sector: pause, review }, access, t, t), null);
  const cancelled = order(moved, { ...first, op: "cancel" }).world;
  assert.equal(availableSlots(factoryRegions(cancelled).areas.get(plans[1].id)), availableSlots(plans[1]));
  const resumed = order(cancelled, { ...first, op: "resume" }).world;
  assert.ok(ledger(resumed).builds.every(r => !r.paused));
  assert.equal(constructionLines(ledger(resumed).builds).length, plans.length - 1);
  assert.equal(availableSlots(factoryRegions(original).areas.get(plans[0].id)), n);
  const taxed = { ...resumed, modernDayFinance: { ...resumed.modernDayFinance, policy: { [owner]: { business: 150 } } } };
  const desk = industryDesk(taxed, owner, game.gameDate, access);
  const run = forecastProduction(desk, 30);
  assert.equal(run.first.building.business, 150);
  assert.equal(run.first.building.available, constructionPool(capacityOf(desk.site).civil, 150).available);
  assert.equal(run.first.building.lines[0].assigned, SITE_LIMIT);
  assert.ok(run.lines[0].finish > 0);
  assert.ok(run.lines.at(-1).next === 0);
});

test("partial deliveries finish the last step on each line and never overdraw a common input", () => {
  const close = () => plant("a", "civil", plantWork("civil") - 1);
  const site = setup([close(), plant("b")]);
  site.supplies.industry.need = 90000;
  site.delays = { civil: { idle: 5 }, air: { idle: 50 }, sea: { idle: 90 } };
  site.air = true;
  const wing = { days: 120, work: 119999 }, ship = { days: 160, work: 159999 };
  const receipt = factoryDay(site, { gear: 0, vehicles: 0 }, [wing], [ship]);
  assert.deepEqual(receipt.completed, ["civil"]);
  assert.equal(wing.work, 120000);
  assert.equal(ship.work, 160000);
  assert.ok(site.state.builds[0].work > 0);
  for (const k of materials) assert.ok(receipt.used[k] <= receipt.available[k]);
  assert.equal(receipt.cost, priceOf("civil", site.state.builds[0].work + 1) + priceOf("air", 1) + priceOf("sea", 1));
  for (const blocked of ["industry", "steel", "minuscule"]) {
    const stopped = setup([close()]);
    if (blocked === "steel") stopped.delays = { civil: { idle: 100 } };
    else stopped.supplies.industry.need = blocked === "industry" ? 100000 : 99999;
    assert.equal(day(stopped).cost, 0);
    assert.equal(stopped.state.builds[0].work, plantWork("civil") - 1);
  }
});

test("long tooltips follow current shifts without running a world forecast or mutating the queue", () => {
  const site = setup([...Array.from({ length: 7 }, () => plant("a")), plant("a", "military"), plant("b", "docks")]);
  const input = {
    site, date: "2016-01-01", demand: { gear: 0, vehicles: 0 },
    ships: [{ days: 65, work: 60000 }], wings: [{ days: 70, work: 0 }],
  };
  site.air = true;
  const before = JSON.stringify(input);
  const projected = estimateProduction({ ...input, schedule: () => assert.fail("no global projection for a tooltip") }, forecastLimit(input));
  const actual = forecastProduction(input, 120);
  assert.deepEqual(projected.lines, actual.lines);
  assert.deepEqual(projected.first, actual.first);
  assert.deepEqual(projected.lines.slice(0, 7).map(line => line.finish), [15,30,45,60,75,90,105]);
  assert.equal(JSON.stringify(input), before);
  assert.equal(projected.first.building.lines[0].done, 12000);
  assert.ok(actual.total > 0n);
});

test("quick placements retain the in-flight quote, host, type, priority and slot ceiling", () => {
  const tap = { op: "build", kind: "civil", count: 1, region: "one" };
  const started = queuePlacement([], tap, "", 4);
  const once = queuePlacement(started, tap, "", 4);
  let jobs = once;
  for (let i = 0; i < 10; i++) jobs = queuePlacement(jobs, tap, "", 4);
  assert.equal(once[1].count, 1);
  assert.equal(jobs[0], started[0]);
  assert.deepEqual(jobs.map(x => x.count), [1, 4]);
  jobs = queuePlacement(jobs, { ...tap, kind: "docks" }, "", 3);
  jobs = queuePlacement(jobs, tap, "Host", 3);
  jobs = queuePlacement(jobs, { ...tap, count: 3 }, "Host", 3);
  jobs = queuePlacement(jobs, { ...tap, region: "two" }, "Host", 6);
  assert.deepEqual(jobs.map(x => x.count), [1, 4, 1, 3, 1]);
  assert.equal(jobs[2].kind, "docks");
  assert.equal(jobs[3].host, "Host");
  assert.equal(jobs[4].region, "two");
});

test("extending a paused line cannot restart billing, and moving it to either end keeps the other priorities", () => {
  let world = start();
  const sites = [...factoryRegions(world).areas.values()].filter(a => a.title === owner && a.secure && availableSlots(a) > 2).slice(0, 5);
  const target = sites[1].id;
  const job = region => ({ op: "build", kind: "civil", count: 1, region });
  const control = (op, at) => ({ op, at, group: "civil", line: true, edge: true });
  for (const a of sites) world = order(world, job(a.id)).world;
  world = order(world, control("pause", 1)).world;
  world = order(world, job(target)).world;
  const queued = ledger(world).builds.filter(r => r.region === target);
  assert.equal(queued.length, 2);
  assert.ok(queued.every(r => r.paused));
  const later = order(world, control("down", 1)).world;
  const remaining = sites.map(s => s.id).filter(id => id !== target);
  const list = state => ledger(state).builds.map(r => r.region);
  assert.deepEqual(list(later), [...remaining, target, target]);
  const earlier = order(later, control("up", remaining.length)).world;
  assert.deepEqual(list(earlier), [target, target, ...remaining]);
  const preview = estimateProduction(industryDesk(earlier, owner, game.gameDate, access), 30);
  assert.equal(preview.first.building.lines[0].done, 0);
  assert.equal(preview.lines[1].finish, null);
  assert.equal(order(earlier, control("up", 0)), null);
});
