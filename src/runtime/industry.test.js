/*! Open Historia — industrial capacity, costs and real deliveries. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { addGameDays } from "./gameDates.js";
import { RESERVE_DAY, tradeMarkets } from "./modernDayTrade.js";
import { modernDayFinanceView } from "./modernDayFinance.js";
import { settleSupplyPeriod } from "./strategicReserves.js";
import { openingName } from "./modernDayNames.js";
import { equipmentFor, canEquip, equip, factoryDay, materialBalance, openShift, plantWork, priceOf, SHIFT } from "./factoryLine.js";
import { deliveredUnit, emptyDemand, postedIndustry, productionBill, productionSite, startingPlants } from "./industry.js";
import { productionOrder } from "./industryOrders.js";
import { supplyDecision, settleSupply } from "./supplyDecisions.js";
import { normalizeForces } from "./forces/state.js";
import { forecastProduction, industryDesk, industryInputs } from "./industryForecast.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const owner = "Russia";
const game = { ...read("game"), country: owner };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const day = n => addGameDays(game.gameDate, n);
const t = s => s;
const reload = value => normalizeWorldState(JSON.parse(JSON.stringify(value)));
const withWork = (state, world = origin) => ({ ...world, modernDayTrade: { ...world.modernDayTrade, version: 1, industry: { [owner]: state } } });
const open = state => {
  const world = withWork(state);
  return productionSite(world, owner, tradeMarkets(world).get(owner));
};
const close = (before, from, to) => {
  const schedule = forecastProduction(industryDesk(before, owner, day(from)), to - from);
  const world = postedIndustry(before, [schedule.site]);
  const result = settleSupplyPeriod({ world, before, game, fromDate: day(from), toDate: day(to) }, t, t);
  return result.world;
};

test("all opening countries have finite campaign capacity, without enrolling a custom or shared game", () => {
  const active = industryInputs(origin, game, [owner], true, true);
  assert.equal(active.length, 202);
  for (const { owner: country, base } of active) {
    assert.ok(base.civil >= 1 && base.military >= 1 && base.docks >= 0);
    assert.deepEqual(base, startingPlants(openingName(origin, country)));
  }
  assert.ok(startingPlants("United States").military > startingPlants("Portugal").military);
  assert.equal(industryInputs(origin, { ...game, scenarioId: "copy" }, [], true, true), null);
  assert.equal(industryInputs(origin, game, [owner, "Spain"], true, true), null);
  assert.equal(industryInputs({ ...origin, projectFundingMode: "nonmonetary" }, game, [owner], true, true), null);
  assert.equal(startingPlants("__proto__"), null);
});

test("factory time, payment and materials are finite and shared, including the final part of a shift", () => {
  const site = open({ builds: [{ kind: "military", work: plantWork("military") - 50 }] });
  site.base = { ...site.base, military: 2, docks: 1 };
  const wings = [{ days: 16, work: 0 }, { days: 16, work: 0 }];
  const ships = [{ days: 10, work: 0 }];
  const report = factoryDay(site, equipmentFor("infantry"), wings, ships);
  assert.deepEqual(report.completed, ["military"]);
  assert.equal(site.state.military, 1);
  assert.equal(report.work.civil, 50);
  assert.equal(report.work.gear + report.work.vehicles, SHIFT);
  assert.equal(report.work.air, SHIFT);
  assert.equal(report.work.sea, SHIFT);
  assert.equal(wings[1].work, 0);
  assert.equal(report.cost, Object.entries(report.work).reduce((sum, [k, steps]) => sum + priceOf(k, steps), 0));
  assert.ok(Object.values(report.used).every(value => value > 0));
  site.state.airShare = 0;
  const next = factoryDay(site, equipmentFor("armor"), wings, ships);
  assert.equal(next.work.gear + next.work.vehicles, 3 * SHIFT);
  assert.equal(wings[0].work, SHIFT);
  site.state.pace = 0;
  assert.equal(factoryDay(site, equipmentFor("armor"), wings, ships).cost, 0);
  assert.equal(ships[0].work, 2 * SHIFT);
});

test("a missing material pauses progress without charging or erasing an order, stock orders cannot spend a held reserve", () => {
  const site = open({ builds: [{ kind: "civil", work: 32000 }] });
  site.supplies.metals = { need: RESERVE_DAY, stored: 0, surplus: 0 };
  const receipt = factoryDay(site, emptyDemand());
  assert.deepEqual(receipt.limited, ["metals"]);
  assert.equal(receipt.cost, 0);
  assert.equal(site.state.builds[0].work, 32000);
  site.supplies.metals.stored = RESERVE_DAY;
  site.hold = true;
  assert.equal(factoryDay(site, emptyDemand()).cost, 0);
  assert.equal(site.supplies.metals.stored, RESERVE_DAY);
  site.hold = false;
  assert.ok(factoryDay(site, emptyDemand()).cost > 0);
  assert.equal(site.supplies.metals.stored, 0);
  assert.equal(site.state.builds[0].work, 44000);
  assert.equal(materialBalance("industry", { need: 0, surplus: 5000 }, 25000, false, 115000).change, -10000);
});

test("issuing a division and restoring battle damage never exceed the paid stores", () => {
  const stock = { ...equipmentFor("infantry") };
  assert.equal(canEquip(stock, "armor"), false);
  assert.ok(canEquip(stock, "infantry"));
  assert.equal(equip(stock, "infantry", .5), .5);
  assert.equal(canEquip(stock, "infantry"), false);
  assert.equal(equip(stock, "infantry", .9), .5);
  assert.deepEqual(stock, { gear: 0, vehicles: 0 });
  assert.equal(equip(stock, "infantry", .1), 0);
});

test("two remaining shifts are forecast and paid only once across a save, a three-day jump and three clock days", () => {
  const before = reload(withWork({ builds: [{ kind: "civil", work: plantWork("civil") - 13000 }] }));
  const idle = withWork({});
  const original = JSON.stringify(before);
  const book = modernDayFinanceView(before, owner, day(0));
  const baseline = modernDayFinanceView(idle, owner, day(0));
  const cost = priceOf("civil", 13000);
  assert.equal(Number(book.allocation.productionMinor), cost);
  assert.equal(Number(book.allocation.dailyProductionMinor), priceOf("civil", 12000));
  assert.equal(baseline.ordinaryExpenditureMinor + cost, book.ordinaryExpenditureMinor);
  assert.ok(book.interestMinor > baseline.interestMinor, "the opening deficit also finances new orders");
  const skip = reload(close(before, 0, 3));
  assert.equal(JSON.stringify(before), original);
  assert.equal(productionBill(skip.modernDayTrade, owner, day(0), day(3)), BigInt(cost));
  assert.equal(productionBill(skip.modernDayTrade, owner, day(1), day(2)), BigInt(priceOf("civil", 1000)));
  const one = reload(close(before, 0, 1));
  assert.equal(one.modernDayTrade.industry[owner].builds[0].work, plantWork("civil") - 1000);
  const two = reload(close(one, 1, 2));
  const clock = reload(close(two, 2, 3));
  const get = w => modernDayFinanceView(w, owner, day(3));
  assert.equal(get(clock).cashMinor, get(skip).cashMinor);
  assert.equal(get(clock).debtMinor, get(skip).debtMinor);
  const without = close(idle, 0, 3);
  assert.ok(get(clock).debtMinor > get(without).debtMinor + cost, "including interest on the first two payments");
  assert.deepEqual(clock.modernDayTrade.reserves[owner].units, skip.modernDayTrade.reserves[owner].units);
  assert.ok(clock.modernDayTrade.reserves[owner].units.metals < without.modernDayTrade.reserves[owner].units.metals);
  assert.equal(clock.modernDayTrade.industry[owner].civil, 1);
  assert.deepEqual(clock.modernDayTrade.industry[owner].builds, []);
  assert.equal(get(clock).allocation.productionMinor ?? 0, 0);
  const replay = settleSupplyPeriod({ world: skip, before, game, fromDate: day(0), toDate: day(3) }, t, t).world;
  assert.equal(get(replay).cashMinor, get(skip).cashMinor);
  assert.deepEqual(replay.modernDayTrade.reserves[owner].units, skip.modernDayTrade.reserves[owner].units);
});

test("new division orders use the last vehicles before a large reserve and the preview leaves the desk unchanged", () => {
  const kit = equipmentFor("infantry");
  const desk = industryDesk(withWork({ gear: kit.gear, vehicles: kit.vehicles - 5, spareGear: 90000 }), owner, day(0));
  desk.demand = { ...kit, divisions: 1 };
  const copy = JSON.stringify(desk);
  const two = forecastProduction(desk, 2);
  assert.equal(two.first.work.vehicles, 5);
  assert.equal(two.equipped, 1);
  assert.equal(two.stocked, null);
  assert.equal(JSON.stringify(desk), copy);
  assert.deepEqual(forecastProduction(desk, 2), two);
});

const service = { enabled: true, port: true, air: true };
const decide = (world, sector, access = service, quote = productionOrder(world, owner, day(0), sector, access)) => {
  const request = { actor: owner, revision: 0, target: owner, type: "industry", sector, review: quote?.review };
  return supplyDecision({ world, game, events: [] }, request, "default", t, t, access);
};

test("a reviewed order survives a save and is private, stale orders cannot charge, reorder or cancel the next job", () => {
  const orders = { ...withWork({}), forces: normalizeForces({ v: 1, formations: [] }) };
  const request = { op: "order", group: "sea", kind: "frigates", count: 2 };
  const quote = productionOrder(orders, owner, day(0), request, service);
  assert.ok(quote);
  const answer = decide(orders, request, service, quote);
  assert.deepEqual(answer.event.audience, [owner]);
  assert.equal(answer.world.forces.yards.length, 2);
  assert.equal(answer.world.nationalTreasury, orders.nationalTreasury);
  assert.equal(quote.cost, priceOf("sea", 2 * 240 * SHIFT));
  assert.equal(decide(orders, { ...request, count: 1 }, service, quote), null);
  assert.equal(decide(orders, request, { ...service, port: false }, quote), null);
  assert.equal(decide(answer.world, request, service, quote), null);
  const loaded = reload(answer.world);
  const other = { ...loaded, forces: { ...loaded.forces,
    yards: [{ ...loaded.forces.yards[0], work: 160 }, { ...loaded.forces.yards[1], owner: "Spain", work: 10 }, loaded.forces.yards[1]] } };
  const cancel = { group: "sea", op: "cancel", at: 1 };
  const before = productionOrder(other, owner, day(0), cancel, service);
  const moved = decide(other, { ...cancel, op: "up" }).world;
  assert.deepEqual(moved.forces.yards.map(r => [r.owner, r.work]), [[owner, undefined], ["Spain", 10], [owner, 160]]);
  assert.equal(decide(moved, cancel, service, before), null);
  const removed = decide(moved, cancel).world;
  assert.deepEqual(removed.forces.yards.map(r => r.owner), [owner, "Spain"]);
  assert.deepEqual(removed.nationalTreasury, other.nationalTreasury);
});

test("construction, settings, progress and an unavailable harbour use the same local queue rules", () => {
  const old = withWork({ builds: [{ kind: "military", work: 176 }, { kind: "docks", work: 80000 }] });
  const landlocked = { ...service, port: false };
  const quote = sector => productionOrder(old, owner, day(0), sector, landlocked);
  const order = { op: "build", kind: "civil", count: 1 };
  assert.equal(quote({ ...order, kind: "docks" }), null);
  for (const kind of [["civil"], "__proto__", null]) assert.equal(quote({ ...order, kind }), null);
  for (const count of [NaN, -1, 0, 0.1, 19, "1"]) assert.equal(quote({ ...order, count }), null);
  for (const group of [["sea"], "__proto__", null]) assert.equal(quote({ op: "up", group, at: 1 }), null);
  const next = decide(old, order, landlocked).world;
  const switchOff = { op: "settings", pace: 0, spareGear: 50, spareVehicles: 10, airShare: 25 };
  const idle = decide(next, switchOff, landlocked).world;
  assert.equal(decide(idle, switchOff, landlocked), null);
  const result = forecastProduction(industryDesk(idle, owner, day(0), landlocked), 10);
  assert.equal(result.total, 0n);
  assert.deepEqual(result.lines.map(row => row.next), [176, 80000, 0]);
  const active = decide(idle, { ...switchOff, pace: 50 }, landlocked).world;
  const resumed = forecastProduction(industryDesk(active, owner, day(0), landlocked), 1);
  assert.deepEqual(resumed.lines.map(row => row.next), [6176, 80000, 6000]);
  assert.ok(resumed.total > 0n);
});

function scheduleFor(before, country, start, days) {
  const local = { ...game, country, gameDate: day(start) };
  const desk = industryDesk(before, country, day(start));
  const order = forecastProduction(desk, days);
  const production = postedIndustry(before, [order.site]);
  const finished = settleSupply(production, day(start + days), local, t, t, day(start));
  const result = settleSupplyPeriod({ world: finished.world, before, game: local, fromDate: day(start), toDate: day(start + days) }, t, t);
  return { world: result.world, order, reports: finished.reports };
}

test("a jump ends a temporary import block on the same day as the clock, without billing for idle days", () => {
  const country = "Portugal";
  const before = { ...origin, countryStats: { ...origin.countryStats, [country]: { ...origin.countryStats[country],
    indices: { ...origin.countryStats[country].indices, economicIndependence: 0, energyAutonomy: 0 } } },
    modernDayTrade: { version: 1, industry: { [country]: { builds: [{ kind: "military", work: 0 }] } },
      sanctions: [{ target: country, from: "Russia", date: day(0), sector: "energy", origin: "nuclear-crisis", until: day(2) }] } };
  const total = scheduleFor(before, country, 0, 5);
  // Losing the main fuel supplier also idles the mills that make components.
  assert.deepEqual(total.order.first.limited, ["energy", "industry"]);
  assert.equal(total.order.first.cost, 0);
  assert.equal(total.order.site.bills[0].date, day(3));
  assert.equal(total.order.site.bills[0].end, day(5));
  let today = before, cost = 0n;
  for (let i = 0; i < 5; i++) {
    const next = scheduleFor(today, country, i, 1);
    cost += next.order.total;
    today = reload(next.world);
  }
  assert.equal(total.order.total, cost);
  assert.deepEqual(total.world.modernDayTrade.industry[country].builds, today.modernDayTrade.industry[country].builds);
  assert.deepEqual(total.world.modernDayTrade.reserves?.[country]?.units, today.modernDayTrade.reserves?.[country]?.units);
  const values = w => modernDayFinanceView(w, country, day(5));
  assert.equal(values(total.world).cashMinor, values(today).cashMinor);
  assert.equal(values(total.world).debtMinor, values(today).debtMinor);
});

test("factory demand uses diminishing energy reserves and restoration of industry on their exact dates", () => {
  const country = "Portugal";
  const before = { ...origin, blockades: [{ country, pressure: .40 }],
    modernDayTrade: { version: 1, industry: { [country]: { builds: [{ kind: "civil", work: 0 }], spareGear: 90 } },
      reconstruction: { [country]: 10 }, projects: { [country]: { key: "industry", due: day(1) } },
      reserves: { [country]: { date: day(0), units: { energy: 810000, metals: 1540000, industry: 1400000 } } } } };
  const total = scheduleFor(before, country, 0, 6);
  assert.ok(total.order.total > 0n);
  assert.ok(total.order.costs.has(day(2)));
  assert.equal(total.order.costs.has(day(6)), false);
  let today = before;
  for (let i = 0; i < 6; i++) {
    const next = scheduleFor(today, country, i, 1);
    assert.equal(next.order.total, total.order.costs.get(day(i + 1)) ?? 0n, "shift " + (i + 1));
    today = reload(next.world);
  }
  const plants = w => w.modernDayTrade.industry[country];
  assert.deepEqual(plants(total.world).builds, plants(today).builds);
  assert.equal(plants(total.world).gear, plants(today).gear);
  assert.deepEqual(total.world.modernDayTrade.reserves[country].units, today.modernDayTrade.reserves[country].units);
});

test("completed orders give one private report covering only the current period", () => {
  const before = withWork({ builds: [{ kind: "military", work: plantWork("military") - 100 }] });
  const result = forecastProduction(industryDesk(before, owner, day(0)), 4);
  deliveredUnit(result.site, day(2), "air", "multirole-fighter-wing");
  deliveredUnit(result.site, day(2), "air", "multirole-fighter-wing");
  deliveredUnit(result.site, day(4), "sea", "frigates");
  const built = postedIndustry(before, [result.site]);
  const check = (world, country, from, to) => settleSupply(world, day(to), { ...game, country }, t, t, day(from)).reports
    .filter(row => row.title === "Factory deliveries");
  const report = check(built, owner, 0, 4);
  assert.equal(report.length, 1);
  assert.deepEqual(report[0].audience, [owner]);
  assert.match(report[0].description, /Military factory × 1/);
  assert.match(report[0].description, /Multirole fighter wing × 2/);
  assert.match(report[0].description, /Frigates × 1/);
  assert.equal(check(built, "Spain", 0, 4).length, 0);
  assert.equal(check(built, owner, 4, 5).length, 0);
});

test("pausing one contract frees its capacity, keeps paid progress through a save and never changes neighbouring orders", () => {
  const opening = { ...withWork({ builds: [{ kind: "military", work: 9000 }, { kind: "civil", work: 1000 }] }),
    forces: normalizeForces({ v: 1, formations: [] }) };
  const pilots = decide(opening, { op: "order", group: "air", kind: "multirole-fighter-wing", count: 2 }).world;
  const naval = decide(pilots, { op: "order", group: "sea", kind: "frigates", count: 2 }).world;
  let world = { ...naval, forces: { ...naval.forces, yards: [{ ...naval.forces.yards[0], work: 13000 }, naval.forces.yards[1]] } };
  for (const group of ["sea", "air", "civil"]) {
    const order = { op: "pause", group, at: 0 };
    const quote = productionOrder(world, owner, day(0), order, service);
    const paused = decide(world, order, service, quote).world;
    assert.equal(decide(paused, order, service, quote), null);
    world = reload(paused);
  }
  assert.equal(world.forces.hangars[0].work, 0);
  assert.equal(world.forces.yards[0].work, 13000);
  const out = forecastProduction(industryDesk(world, owner, day(0)), 120);
  for (const i of [0, 2, 4]) {
    assert.equal(out.lines[i].next, out.lines[i].initial);
    assert.equal(out.lines[i].finish, null);
    assert.ok(out.lines[i + 1].finish > 0);
  }
  assert.equal(out.costs.get(day(1)), BigInt(priceOf("civil",12000) + priceOf("air",3000) + priceOf("sea",3000)));
  const resumed = decide(world, { group: "sea", op: "resume", at: 0 }).world;
  assert.equal(resumed.forces.yards[0].paused, undefined);
  const after = forecastProduction(industryDesk(resumed, owner, day(0)), 1);
  assert.equal(after.lines[4].next, 16000);
  assert.equal(after.lines[5].next, 3000);
  assert.equal(after.lines[0].next, 9000);
  assert.equal(after.lines[2].next, 0);
});

test("a disabled air service keeps an old contract idle in the budget as well as in the factories", () => {
  const opening = { ...withWork({}), forces: normalizeForces({ v: 1, formations: [] }) };
  const pilots = decide(opening, { op: "order", group: "air", kind: "multirole-fighter-wing", count: 1 }).world;
  const disabled = { ...service, air: false };
  const order = { op: "settings", pace: 75, airShare: 50, spareGear: 0, spareVehicles: 0 };
  const paused = decide(pilots, order, disabled).world;
  const cost = w => BigInt(modernDayFinanceView(w, owner, day(0)).allocation.dailyProductionMinor ?? 0);
  assert.ok(cost(pilots) > 0n);
  assert.equal(cost(paused), 0n);
  const closed = postedIndustry(paused, [forecastProduction(industryDesk(paused, owner, day(0)), 1).site]);
  assert.equal(cost(reload(closed)), 0n);
  const live = forecastProduction(industryDesk(closed, owner, day(0), service), 1);
  assert.ok(live.first.cost > 0);
  assert.equal(cost(postedIndustry(closed, [live.site])), BigInt(live.first.cost));
});

test("factory work and stores cross fiscal reviews on the same dates as a saved campaign", () => {
  // Provide local components in this isolated one-country economy.
  const supplied = withWork({ spareGear: 90000, spareVehicles: 40000, builds: [{ kind: "military" }] });
  const opening = { ...supplied, modernDayTrade: { ...supplied.modernDayTrade, capacity: { [owner]: { industry: 30 } } },
    countryStats: { [owner]: origin.countryStats[owner] },
    modernDayFinance: { version: 1, hiring: { [owner]: "industry" } } };
  const initial = JSON.stringify(opening);
  const end = 187;
  const full = scheduleFor(opening, owner, 0, end);
  const period = { fromDate: day(0), toDate: day(end) };
  const [site] = industryInputs(opening, game, [owner], true, true, period);
  // The new plant starts buying inputs before the two fiscal reviews.
  const due = full.order.site.bills.find(bill => bill.completed?.includes("military")).date;
  assert.equal(due, day(20));
  assert.deepEqual(site.changes.map(row => row.date), [due, day(91), day(182)]);
  const speed = site.speed;
  for (let i = 0; i < end; i++) {
    openShift(site, day(i));
    if (i < 91) assert.equal(site.speed, speed);
    if (i === 91) assert.ok(site.speed > speed);
    const shift = factoryDay(site, emptyDemand());
    assert.equal(BigInt(shift.cost), full.order.costs.get(day(i + 1)), "worker day " + i);
  }
  let world = opening;
  for (const [from, to] of [[0, 90], [90, 91], [91, 92], [92, 182], [182, end]]) {
    const next = scheduleFor(world, owner, from, to - from);
    for (const [date, amount] of next.order.costs) assert.equal(amount, full.order.costs.get(date), date);
    world = reload(next.world);
  }
  for (const snapshot of [full.world, world]) {
    const state = snapshot.modernDayTrade.industry[owner];
    for (const k of ["gear", "vehicles", "military"]) assert.equal(state[k], site.state[k], k);
  }
  assert.deepEqual(world.modernDayTrade.reserves?.[owner]?.units, full.world.modernDayTrade.reserves?.[owner]?.units);
  const book = w => modernDayFinanceView(w, owner, day(end));
  assert.equal(book(world).cashMinor, book(full.world).cashMinor);
  assert.equal(book(world).debtMinor, book(full.world).debtMinor);
  assert.equal(JSON.stringify(opening), initial);
});

test("budget deliveries include only finished orders and the cost of every paid step in the same 30 days", () => {
  const opening = { ...withWork({ builds:[
    { kind:"military", work:7000 }, { kind:"civil", work:plantWork("civil") - 500 },
    { kind:"docks", work:0, paused:true },
  ], spareGear:20000, spareVehicles:12000 }),
    forces:normalizeForces({ v:1, formations:[] }) };
  const pilots = decide(opening,{ op:"order", group:"air", kind:"multirole-fighter-wing", count:2 }).world;
  const fleet = decide(pilots,{ op:"order", group:"sea", kind:"frigates", count:2 }).world;
  const changed = reload(fleet);
  changed.forces.yards[0].work = changed.forces.yards[0].days * SHIFT - 3;
  const before = JSON.stringify(changed);
  const desk = industryDesk(changed,owner,day(0));
  const run = forecastProduction(desk,30);
  const { allocation } = modernDayFinanceView(changed,owner,day(0));
  const { factoryPlan:plan } = allocation;
  assert.equal(BigInt(allocation.productionMinor),run.total);
  assert.equal(Object.values(plan).reduce((sum,row) => sum + BigInt(row.costMinor),0n),run.total);
  assert.deepEqual(plan.docks,{ delivered:0,costMinor:0 });
  assert.equal(plan.civil.delivered,1);
  assert.equal(plan.civil.costMinor,priceOf("civil",500));
  assert.equal(plan.sea.delivered,run.ships.filter(r => r.work >= r.days*SHIFT).length);
  assert.equal(plan.air.delivered,run.wings.filter(r => r.work >= r.days*SHIFT).length);
  assert.ok(plan.sea.delivered >= 1);
  assert.equal(plan.gear.delivered,Math.floor(run.site.state.gear/100));
  assert.equal(plan.vehicles.delivered,Math.floor(run.site.state.vehicles/500));
  assert.equal(JSON.stringify(changed),before);
  const stalled = reload(changed);
  stalled.modernDayTrade.industry[owner].pace = 0;
  const held = modernDayFinanceView(stalled,owner,day(0)).allocation;
  assert.equal(held.productionMinor,undefined);
  assert.ok(Object.values(held.factoryPlan).every(row => !row.delivered && !row.costMinor));
  assert.equal(modernDayFinanceView(origin,owner,day(0)).allocation.factoryPlan,undefined);
});

test("partial lots survive a save and the next delivery counts the last paid step exactly once", () => {
  const opening = withWork({ gear:99, vehicles:499, spareGear:1, spareVehicles:1 });
  const first = modernDayFinanceView(opening,owner,day(0)).allocation;
  assert.deepEqual(first.factoryPlan.gear,{ costMinor:priceOf("gear",1), delivered:1 });
  assert.deepEqual(first.factoryPlan.vehicles,{ costMinor:priceOf("vehicles",1), delivered:1 });
  const run = forecastProduction(industryDesk(opening,owner,day(0)),30);
  const closed = reload(postedIndustry(opening,[run.site]));
  const later = modernDayFinanceView(closed,owner,day(30)).allocation;
  assert.equal(later.productionMinor,undefined);
  assert.equal(later.factoryPlan,undefined);
});
