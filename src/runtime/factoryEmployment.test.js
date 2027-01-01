/*! Open Historia — jobs, actual factory shifts and their settlement. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openingService } from "../../server/modernDayServiceData.js";
import { FULL_STRENGTH, MEN_PER_FORMATION } from "./forces/constants.js";
import { normalizeWorldState } from "./gameState.js";
import { addGameDays } from "./gameDates.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { renamedGovernment } from "./modernDayNames.js";
import { tradeMarkets } from "./modernDayTrade.js";
import { modernDayFinanceView } from "./modernDayFinance.js";
import { settleSupplyPeriod } from "./strategicReserves.js";
import { budgetInputs, budgetOutlook } from "./budgetOutlook.js";
import { supplyDecision } from "./supplyDecisions.js";
import { economyStamp, policyFor, previewEconomySettings } from "./budgetPolicy.js";
import { bankFor } from "./monetaryPolicy.js";
import { projectLimit } from "./projectAllowance.js";
import { defenceIndex } from "./defenceBudget.js";
import { factoryStaffing, normalStaffing, previewStaffing, staffingFor, validStaffing, staffedValue } from "./factoryEmployment.js";
import { remainingPayroll } from "./workforce.js";
import { emptyDemand, postedIndustry, productionSite } from "./industry.js";
import { industryDesk, forecastProduction, industryInputs } from "./industryForecast.js";
import { factoryDay, plantWork } from "./factoryLine.js";
import { plantKinds, availableSlots } from "./factoryAtlas.js";
import { factoryRegions } from "./factoryRegions.js";
import { industryProduct } from "./industryProduct.js";
import { deliverStores, openFactories } from "./forces/production.js";
import { nameKey } from "./forces/parties.js";

const owner = "Portugal", start = "2016-01-01";
const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), gameDate: start, country: owner };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const day = n => addGameDays(start, n);
const plain = key => key;
const reload = value => normalizeWorldState(JSON.parse(JSON.stringify(value)));
const view = (world, date = start) => modernDayFinanceView(world, owner, date);
const siteOf = world => industryDesk(world, owner, start).site;
const adjust = (world, unemployment, country = owner) => {
  const prior = world.countryStats[country];
  return { ...world, countryStats: { ...world.countryStats,
    [country]: { ...prior, economy: { ...prior.economy, unemployment } } } };
};
const order = (world, state) => ({ ...world, modernDayTrade: { ...world.modernDayTrade,
  version: 1, industry: { [owner]: state } } });
const focus = { civil: 10, military: 1, docks: 1 };

function check(staff) {
  const lines = Object.values(staff.lines);
  assert.equal(staff.filled + staff.spare, staff.available);
  assert.equal(staff.filled + staff.vacant, staff.required);
  assert.equal(lines.reduce((sum, line) => sum + line.filled, 0), staff.filled);
  assert.equal(lines.reduce((sum, line) => sum + line.required, 0), staff.required);
  for (const line of lines) {
    assert.ok(Number.isSafeInteger(line.filled) && line.filled >= 0);
    assert.ok(Number.isSafeInteger(line.required) && line.required >= line.filled);
    assert.ok(line.ratio >= 0 && line.ratio <= 1);
  }
}

test("all opening countries have matching job registers and idle branches spend and produce nothing", () => {
  const size = MEN_PER_FORMATION[3];
  const formations = Object.entries(openingService).flatMap(([owner, men]) =>
    Array.from({ length: Math.ceil(men / size) }, (_, i) =>
      ({ owner, strength: FULL_STRENGTH * Math.min(1, (men - i * size) / size) })));
  const seated = { ...origin, forces: { formations } };
  const markets = tradeMarkets(seated);
  assert.equal(markets.size, 202);
  const index = defenceIndex(seated);
  for (const [country, market] of markets) {
    const site = productionSite(seated, country, market);
    const book = modernDayFinanceView(seated, country, start, index);
    assert.equal(book.workforce.current.serving, openingService[country], country);
    const receipt = factoryDay(site, { ...emptyDemand(), gear: 10000000 });
    assert.deepEqual(book.workforce.staffing, receipt.staffing, country);
    check(receipt.staffing);
    assert.equal(receipt.staffing.vacant, 0, country);
    const stopped = productionSite(adjust(origin, 100, country), country, market);
    const bill = factoryDay(stopped, { ...emptyDemand(), gear: 10000000 });
    check(bill.staffing);
    assert.equal(bill.staffing.filled, 0, country);
    assert.equal(bill.cost, 0, country);
    assert.deepEqual(bill.work, {}, country);
    assert.deepEqual(bill.used, { energy: 0, industry: 0, metals: 0 }, country);
  }
});

test("weighted staffing redistributes excess offers and preserves even the last person", () => {
  const basis = { value: 100, jobs: 100 };
  for (const product of [0, 1, 2, 30, 101, 200000]) {
    for (const available of [0, 1, 2, 25, 30, 77, 1000000]) {
      for (const civil of [0, .35, 1, 200]) {
        const staff = factoryStaffing({ basis, available, priority: focus }, product, { civil, military: 10, docks: 3 });
        check(staff);
        assert.equal(staff.filled, Math.min(available, product));
        if (!civil) assert.equal(staff.lines.civil.filled, 0);
      }
    }
  }
  const short = factoryStaffing({ basis, available: 20, priority: focus }, 30, { civil: 1, military: 1, docks: 1 });
  assert.deepEqual(plantKinds.map(k => short.lines[k].filled), [10, 5, 5]);
  assert.equal(staffedValue(basis, 20, 100), 20);
  assert.equal(staffedValue(basis, 20, 101), 20);
});

test("a budget priority requires a fresh review and stays with the same government across a rename", () => {
  const budget = policyFor(origin, owner), bank = bankFor(origin, owner), limit = projectLimit(origin, owner);
  const sector = { budget, bank, limit, hiring: "balanced", staffing: focus };
  const review = economyStamp(origin, owner, start, budget, bank, view(origin), limit, "balanced", focus);
  const request = { type: "economy", actor: owner, target: owner, revision: 0, sector, review };
  const apply = (world, values = request) => supplyDecision({ world, game, events: [] }, values, "default", plain, plain);
  const result = apply(origin);
  assert.deepEqual(result.event.audience, [owner]);
  assert.match(result.event.description, /Civilian factories/);
  assert.equal(result.world.nationalTreasury, origin.nationalTreasury);
  assert.deepEqual(staffingFor(origin, owner), normalStaffing);
  const next = reload(result.world);
  assert.deepEqual(staffingFor(next, owner), focus);
  assert.deepEqual(staffingFor(renamedGovernment(next, owner, "West"), "West"), focus);
  assert.equal(apply(next), null);
  assert.equal(apply(adjust(origin, 78)), null);
  assert.equal(apply(origin, { ...request, target: "Spain" }), null);
  for (const staffing of [null, 1, [], {}, { ...focus, civil: 0 }, { ...focus, military: 11 },
    { ...focus, docks: .5 }, { ...focus, other: 2 }, { ...focus, docks: "1" }]) {
    assert.equal(validStaffing(staffing), false);
    assert.equal(previewEconomySettings(origin, owner, budget, bank, limit, "balanced", staffing), null);
    assert.equal(apply(origin, { ...request, sector: { ...sector, staffing } }), null);
  }
  const reset = previewStaffing(next, owner, normalStaffing);
  assert.equal(reset.modernDayFinance.staffing[owner], undefined);
});

test("priorities affect actual shifts in construction, ground equipment, aviation and shipbuilding", () => {
  const opening = order(origin, { spareGear: 90000, builds: [{ kind: "military" }] });
  const shift = (world, priority) => {
    const site = siteOf(previewStaffing(world, owner, priority));
    return factoryDay(site, emptyDemand(), [{ days: 16 }], [{ days: 16 }]);
  };
  assert.deepEqual(shift(opening, focus).work, shift(opening, normalStaffing).work);
  const scarce = adjust(opening, 69);
  const balanced = shift(scarce, normalStaffing);
  assert.ok(balanced.staffing.vacant > 0);
  for (const [k, key] of Object.entries({ civil: "civil", military: "gear", docks: "sea" })) {
    const priority = { ...normalStaffing, [k]: 10 };
    const next = shift(scarce, priority);
    assert.ok(next.work[key] > balanced.work[key], k);
    if (k === "military") assert.ok(next.work.air > balanced.work.air);
    else assert.ok(next.work.gear < balanced.work.gear);
    assert.equal(next.staffing.filled, balanced.staffing.filled);
    assert.deepEqual(next.staffing, view(previewStaffing(scarce, owner, priority)).workforce.staffing);
  }
  const stopped = shift(adjust(opening, 100), focus);
  assert.deepEqual(stopped.work, {});
  assert.equal(stopped.cost, 0);
  assert.equal(stopped.building.lines[0].work, 0);
});

test("enrolment, replacements and losses use the service roll on the following shift only", () => {
  const before = order(adjust(origin, 39), { spareGear: 90000 });
  const site = siteOf(before);
  const key = nameKey(owner);
  const enlisted = 500000, lost = 20000;
  const applied = { ...before, forces: { formations: Array.from({ length: 48 }, () => ({ owner, strength: 100 })) },
    serviceRoll: [{ owner, lost }] };
  const expected = siteOf(applied);
  assert.ok(expected.labour.available < site.labour.available);
  assert.equal(remainingPayroll(site.labour, enlisted, lost).available, expected.labour.available);
  const run = { factories: openFactories([{ ...site, port: false }]), day: 0, dateOf: day, era: 3,
    atlas: { regions: [] }, drawn: new Map(), losses: new Map(), troops: [], hangars: [], yards: [], callups: [] };
  deliverStores(run);
  const output = run.factories.get(key);
  const first = output.bills[0].work.gear;
  assert.equal(first, factoryDay(site, emptyDemand()).work.gear);
  run.drawn.set(key, { men: enlisted });
  run.losses.set(key, { strength: lost / 100 });
  run.day++;
  deliverStores(run);
  const second = output.bills[1].work.gear;
  assert.ok(second < first);
  assert.equal(second, factoryDay(expected, emptyDemand()).work.gear);
  run.day++;
  deliverStores(run);
  assert.equal(output.bills.length, 2);
  assert.equal(output.bills[1].end, day(3));
});

function settle(before, from, until) {
  const desk = industryDesk(before, owner, day(from));
  const result = forecastProduction(desk, until - from);
  const projected = postedIndustry(before, [result.site]);
  const { world } = settleSupplyPeriod({ world: projected, before, game: { ...game, gameDate: day(from) },
    fromDate: day(from), toDate: day(until) }, plain, plain);
  return { world, costs: result.costs };
}

test("a completed district recruits at review and a staffed output ceiling never destroys booked growth", () => {
  const area = [...factoryRegions(origin).areas.values()].find(row => row.title === owner && row.secure && availableSlots(row));
  const queue = [{ kind: "civil", region: area.id, work: plantWork("civil") - 1 }];
  const ordinary = order(adjust(origin, 50), { builds: queue, spareGear: 90000 });
  const output = industryProduct(ordinary, owner);
  assert.ok(output.idle > 0);
  assert.equal(output.expansion(area, "civil"), 0);
  const expected = budgetOutlook(ordinary, owner, start, view(ordinary));
  const first = settle(ordinary, 0, 1).world;
  const initial = view(ordinary).workforce.staffing;
  assert.ok(view(first, day(1)).workforce.staffing.required > initial.required);
  assert.equal(first.modernDayFinance.byPolity[owner].market.placements, undefined);
  const quarter = settle(ordinary, 0, 91).world;
  const booked = view(quarter, day(91));
  assert.ok(quarter.modernDayFinance.byPolity[owner].market.placements > 0);
  assert.deepEqual(expected.workforce.projectedStaffing, booked.workforce.staffing);
  assert.deepEqual(expected.workforce.projection, booked.workforce.current);
  assert.ok(expected.workforce.projectedStaffing.required > initial.required);
});

test("the market reprices on the actual commissioning day through saves, a review and a skip", () => {
  const area = [...factoryRegions(origin).areas.values()].find(row => row.title === owner && row.secure && availableSlots(row) >= 2);
  const builds = ["civil", "military"].map(kind => ({ kind, region: area.id, work: plantWork(kind) - 70 }));
  const opening = order(adjust(origin, 43), { builds, spareGear: 90000, spareVehicles: 90000 });
  const snapshot = JSON.stringify(opening);
  const end = 101;
  const full = settle(opening, 0, end);
  const inputs = industryInputs(opening, game, [owner], true, true, { fromDate: start, toDate: day(end) });
  const duties = inputs.find(row => row.owner === owner);
  assert.ok(duties.changes.some(change => change.date === day(1) && change.labour.available !== duties.labour.available));
  let now = opening, prior = 0;
  for (const until of [1, 2, 4, 20, 90, 91, 92, end]) {
    const part = settle(now, prior, until);
    for (let i = prior + 1; i <= until; i++) assert.equal(part.costs.get(day(i)), full.costs.get(day(i)), day(i));
    prior = until;
    now = reload(part.world);
  }
  const actual = view(now, day(end)), planned = view(full.world, day(end));
  assert.equal(actual.cashMinor, planned.cashMinor);
  assert.equal(actual.debtMinor, planned.debtMinor);
  assert.deepEqual(actual.workforce, planned.workforce);
  assert.deepEqual(now.countryStats[owner].economy, full.world.countryStats[owner].economy);
  assert.equal(snapshot, JSON.stringify(opening));
});

test("live sliders and a closed budget give the same hiring, unemployment and branch assignments", () => {
  const opening = adjust(origin,35);
  const base = view(opening);
  const original = JSON.stringify(base);
  for (const hire of ["balanced","industry","services","farm"]) {
    const policy = { ...policyFor(opening, owner), business:140, wages:105 };
    const bank = { rate:3, automatic:false };
    const draft = previewEconomySettings(opening,owner,policy,bank,undefined, hire,focus);
    const instant = budgetInputs(opening,draft,owner,base);
    const quoted = view(draft);
    assert.deepEqual(instant.workforce.current,quoted.workforce.current);
    assert.deepEqual(instant.workforce.staffing,quoted.workforce.staffing);
    assert.equal(instant.bank.rate,quoted.bank.rate);
    assert.equal(instant.bank.automatic,quoted.bank.automatic);
  }
  assert.equal(JSON.stringify(base),original);
});
